/* global Zotero, Services, FulltextText, FulltextScheduler, FulltextIntegrity */
"use strict";

var FulltextTranslation = (() => {
  const english = !!globalThis.FulltextLocale?.en;
  const services = new Map();
  const maxRetries = 5;
  // A bounded, volatile checkpoint. Never write a paper or a provider
  // credential to preferences, logs, the PDF, or the Zotero database.
  const paused = new Map();
  let savedChars = 0;
  function remove(id) {
    const old = paused.get(id);
    if (!old) return;
    paused.delete(id);
    savedChars -= old.chars;
    old.cancel?.();
  }
  function discard(profile) {
    for (const [id, old] of paused) if (!profile || old.profile === profile) remove(id);
  }
  function begin(api, options) {
    const { itemID, service, langfrom, langto, documentTitle } = options;
    if (!itemID || !api.profile || api.profile.invalid) return;
    const id = JSON.stringify([itemID, service, langfrom, langto, documentTitle]);
    const old = paused.get(id);
    remove(id);
    const entry = old?.profile === api.profile && old.until > Date.now() ? old :
      { profile: api.profile, parts: new Map(), chars: 0 };
    return {
      get: key => entry.parts.get(key),
      save(key, value) {
        if (entry.parts.has(key) || !value || entry.chars + key.length + value.length > 500000) return;
        entry.parts.set(key, value);
        entry.chars += key.length + value.length;
      },
      finish(error) {
        if (!error?.retryable || !entry.chars || entry.profile.invalid) return;
        remove(id);
        while (paused.size && (paused.size >= 32 || savedChars + entry.chars > 3000000)) {
          remove(paused.keys().next().value);
        }
        const ttl = 60 * 60 * 1000;
        entry.until = Date.now() + ttl;
        paused.set(id, entry);
        savedChars += entry.chars;
        const timers = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
        const timer = timers.setTimeout(() => { if (paused.get(id) === entry) remove(id); }, ttl);
        timer?.unref?.();
        entry.cancel = () => timers.clearTimeout(timer);
        error.message += english ? " Retry this PDF within one hour without closing Zotero to reuse completed segments." :
          " 保持 Zotero 运行，在一小时内重新翻译此附件可复用已完成的片段。";
      }
    };
  }
  const connectionJobs = new Map();
  const connectionPreferences = [
    "network.http.max-persistent-connections-per-server",
    "network.http.max-persistent-connections-per-proxy"
  ].map(name => ({ name }));

  function updateConnections() {
    // Gecko supports up to 255 persistent connections for a server or proxy.
    const capacity = Math.min(FulltextScheduler.limit(), [...connectionJobs.values()].reduce((sum, n) => sum + n, 0));
    const defaults = Services.prefs.getDefaultBranch("");
    for (const pref of connectionPreferences) {
      if (Services.prefs.prefIsLocked(pref.name)) continue;
      const current = defaults.getIntPref(pref.name);
      if (connectionJobs.size) {
        if (pref.written === undefined || current !== pref.written) pref.original = current;
        const wanted = Math.max(pref.original, capacity);
        if (wanted !== current) defaults.setIntPref(pref.name, wanted);
        pref.written = wanted;
      } else {
        if (pref.written !== undefined && current === pref.written && current !== pref.original) {
          defaults.setIntPref(pref.name, pref.original);
        }
        delete pref.original;
        delete pref.written;
      }
    }
  }

  function close() {
    discard();
    services.clear();
    connectionJobs.clear();
    updateConnections();
  }

  function concurrency() {
    const value = Zotero.Prefs.get("bilingualPDF.maxConcurrentRequests");
    return Number.isInteger(value) ? Math.min(100, Math.max(1, value)) : 3;
  }

  async function pages(total, job, prepare, consume) {
    const value = Zotero.Prefs.get("bilingualPDF.maxConcurrentPages");
    const limit = Number.isInteger(value) ? Math.min(10, Math.max(1, value)) : 10;
    const maxConcurrentRequests = concurrency();
    const pending = new Map();
    const connectionJob = {};
    let failure, translated = 0, translatedPages = 0, rendered = 0;
    function check() {
      job.check();
      if (failure) throw failure;
    }
    function fail(error) {
      failure ??= error;
    }
    function report(message) {
      check();
      job.report(english ? `Pages translated ${translatedPages} / ${total} · ${message}` : `已翻译 ${translatedPages} / ${total} 页，${message}`,
        Math.min(93, 5 + (80 * translated + 8 * rendered) / total));
    }
    function start(index) {
      let fraction = 0;
      const pageJob = {
        maxConcurrentRequests, check, fail, meter:job.meter,
        report(message, progress) {
          check();
          const next = Math.min(1, Math.max(fraction, progress));
          translated += next - fraction;
          fraction = next;
          report(message);
        }
      };
      const task = (async () => {
        check();
        const result = await prepare(index, pageJob);
        check();
        translatedPages++;
        pageJob.report(english ? `Page ${index + 1} translated…` : `第 ${index + 1} 页翻译完成…`, 1);
        return result;
      })();
      // A later page can fail while an earlier page is still being printed.
      // Record its failure immediately and handle the rejection until it is awaited.
      task.catch(fail);
      pending.set(index, task);
    }
    try {
      check();
      connectionJobs.set(connectionJob, Math.min(FulltextScheduler.limit(), Math.min(limit, total) * maxConcurrentRequests));
      // Default-branch changes are process-local. Existing user overrides still apply.
      updateConnections();
      for (let i = 0; i < Math.min(limit, total); i++) start(i);
      for (let i = 0; i < total; i++) {
        check();
        const result = await pending.get(i);
        check();
        await consume(result, i, { check, owner: job.owner });
        check();
        pending.delete(i);
        rendered++;
        report(english ? `Pages typeset ${rendered} / ${total}…` : `已排版 ${rendered} / ${total} 页…`);
        if (i + limit < total) start(i + limit);
      }
    } catch (error) {
      fail(error);
      throw failure;
    } finally {
      // Keep at most 'limit' pages buffered and finish active calls before cleanup.
      await Promise.allSettled(pending.values());
      if (connectionJobs.delete(connectionJob)) updateConnections();
    }
  }

  // The API normally returns a failed task with a provider-specific error string.
  // Some versions throw an HTTP exception. Never surface either raw diagnostic.
  function retryInfo(error, attempt) {
    const xhr = error?.xmlhttp;
    const message = String(error?.result ?? error?.message ?? error ?? "");
    const code = Number(xhr?.status || error?.response?.status || error?.status) ||
      Number(message.match(/(?:\bstatus(?:\s+code)?|\bhttp(?:\/\d(?:\.\d)?)?|request error|^|\n)\s*[:=]?\s*(\d{3})\b/i)?.[1]);
    const limited = code === 429 || code === 529 ||
      (!code && /too many requests|rate[ -]?limit(?:ed| exceeded)?|请求过于频繁|请求频率过高/i.test(message));
    // Do not repeat requests that need a different key, quota or configuration.
    // Missing/empty responses, transport errors and temporary server failures
    // can recover without restarting the PDF or discarding successful chunks.
    if ((code >= 400 && code < 500 && ![408, 425, 429].includes(code)) ||
        /quota (?:exceeded|exhausted)|insufficient (?:quota|balance|credits)|invalid (?:api[ -]?key|token)|unauthori[sz]ed|authentication (?:failed|required)|not configured|is not implemented|(?:额度|配额|余额)(?:已)?(?:不足|耗尽|用尽)|密钥无效|未配置/i.test(message)) return null;
    let after;
    try {
      after = xhr?.getResponseHeader?.("Retry-After") ?? error?.response?.headers?.get?.("Retry-After");
    } catch { /* Headers may be unavailable after a transport failure. */ }
    let wait = 0;
    if (after != null) {
      const value=String(after).trim();
      wait = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
    }
    // Do not park the entire document queue behind an hour-long provider
    // cooldown, or retry earlier than its advertised reset.
    const throttled = limited || (code === 503 && wait > 0);
    return { limited: throttled, long: wait > 300000,
      delay: Math.max((throttled ? 2000 : 1000) * 2 ** Math.min(attempt, 4), Number.isFinite(wait) ? wait : 0) };
  }

  const inlineErrorRE = /^(?:too many requests|rate[ -]?limit(?:ed| exceeded)?|quota (?:exceeded|exhausted)|insufficient (?:quota|balance|credits)|invalid (?:api[ -]?key|token)|unauthori[sz]ed|authentication (?:failed|required)|service unavailable|internal server error|bad gateway|gateway timeout|请求过于频繁|请求频率过高|额度(?:已)?(?:不足|耗尽|用尽)|余额(?:不足|用尽)|密钥无效)/i;

  function isInlineErrorText(source, result) {
    const cleanRes = FulltextText.plain(result).trim();
    if (!inlineErrorRE.test(cleanRes)) return false;
    const cleanSrc = FulltextText.plain(source).trim();
    return !inlineErrorRE.test(cleanSrc);
  }

  const proseSignalRE = /\b(?:the|and|for|with|from|into|that|this|these|are|was|were|been|have|has|can|may|will|such|thus|however|moreover|between|through|during|calculated|matching|shown|measured|obtained|observed|using|following|equation|equations|absorber|absorption|sample|samples|reflection|loss|value|values|material|materials|which|where|when|while)\b/i;

  // Some providers leave a sentence connector in English in otherwise
  // fluent Chinese. Limit repairs to a source word followed by Chinese
  // prose, never a paper title, citation, equation or quoted term.
  const connectors = { consequently:"因此", therefore:"因此", however:"然而", moreover:"此外",
    furthermore:"此外", nevertheless:"尽管如此", meanwhile:"与此同时", conversely:"反之" };
  // When a translated caption begins with a measurement, the number
  // can run into its label ("图920 wt%"). Only separate an exact source
  // label and a quantity independently attested in the caption body.
  function separateQuantity(source,text) {
    const lead=source.match(/^\s*(fig(?:ure)?\.?|table)\s*(S?\d{1,4})(?:[.:|]?\s+)(?!shows?\b|presents?\b|lists?\b|illustrates?\b)/i);
    const local=text.match(/^(\s*[图圖表]\s*)(S?\d+(?:\.\d+){0,2})/i);
    if (!lead || !local || /^table/i.test(lead[1])!==local[1].includes("表") ||
        !local[2].startsWith(lead[2])) return text;
    const suffix=local[2].slice(lead[2].length);
    if (!suffix) return text;
    const number=suffix.replace(/^\./,"");
    if (!/^\d+(?:\.\d+)?$/.test(number)) return text;
    const rest=text.slice(local[0].length);
    const unit=/^\s*((?:wt|vol|at)\.?\s*%|%|[μµnmck]?m|[kMG]?Hz|dB|K|°\s*C|MPa|GPa|Oe|kOe)(?![A-Za-z])/i.exec(rest);
    if (!unit) return text;
    const token=unit[1].replace(/\s+/g,"").replace(".","").replace("µ","μ").toLowerCase();
    const body=FulltextText.plain(source.slice(lead[0].length)).replace(/µ/g,"μ")
      .replace(/(wt|vol|at)\.?\s*%/gi,"$1%").toLowerCase();
    const pattern=new RegExp("(?<![.\\d])"+number.replace(".","\\.")+"\\s*"+token+"(?![a-z])");
    if (!pattern.test(body)) return text;
    return local[1]+lead[2]+(suffix.startsWith(".")?". ":" ")+number+rest;
  }
  function sampleSeparators(source, text) {
    // A label split over two printed lines may also lose its hyphen in
    // translation. Require exactly one spelling in the source, at least
    // two element-like parts and identical case, digits and order.
    if(!/[A-Za-z][-‐‑]\d/.test(source))return text;
    const labels=/(?<![A-Za-z0-9_@·‐‑-])(?:[A-Z][a-z]?){1,6}(?:[-‐‑]?\d{1,4}(?:[A-Z][a-z]?){0,3}){1,4}(?![A-Za-z0-9_@·‐‑-]|\.\d)/gu;
    const key=s=>s.replace(/[-‐‑]/g,"");
    const known=new Map();
    for(const [s] of source.matchAll(labels)){
      if(!/[A-Z].*[A-Z]/.test(s) || !/[a-z]/.test(s))continue;
      const k=key(s);
      known.set(k,known.has(k) && known.get(k)!==s ? null : s);
    }
    return text.replace(labels,s=>{
      const original=known.get(key(s));
      if(!original || s.length>=original.length)return s;
      const without=o=>o.replace(/[‐‑]/g,"-");
      const pieces=without(original).split("-");
      const compact=without(s);
      let pos=0;
      for(const part of pieces){
        if(pos && compact[pos]==="-")pos++;
        if(!compact.startsWith(part,pos))return s;
        pos+=part.length;
      }
      return original;
    });
  }
  function restoreConnectors(source, text, langto) {
    // After all placeholders resolve, a provider can still have duplicated
    // one delimiter. Leave literal mathematical brackets and paired text alone.
    if (/[⟦⟧]/u.test(text) && !/[⟦⟧]/u.test(source)) {
      const stack = [], orphan = new Set();
      for (const match of text.matchAll(/[⟦⟧]/gu)) {
        if (match[0] === "⟦") stack.push(match.index);
        else if (stack.length) stack.pop();
        else orphan.add(match.index);
      }
      for (const pos of stack) orphan.add(pos);
      if (orphan.size) text = text.replace(/[⟦⟧]/gu, (value,i) => orphan.has(i) ? "" : value);
    }
    if (!/^zh(?:-|$)/i.test(langto || "") || /\p{Script=Han}/u.test(source)) return text;
    // The Greek prefix is protected, but the phase name is prose. Leave a
    // provider's own translation or glossary wording intact.
    if (/\p{Script=Han}/u.test(text)) {
      const traditional = /^zh-(TW|HK|Hant)/i.test(langto);
      // A misaligned batch can copy a neighbouring subsection's heading.
      // Preserve the provider's wording when the section ID already agrees.
      const heading=source.match(/^(\d{1,2}(?:\.\d+)*)(\.?)\s+Experimental section\.?$/i);
      const translatedID=text.match(/^(\d{1,2}(?:\.\d+)*)(?:[.、]?\s*[\p{Script=Han}])/u);
      if (heading && translatedID && heading[1]!==translatedID[1])
        return heading[1]+heading[2]+(traditional ? " 實驗部分" : " 实验部分");
      text=sampleSeparators(source,separateQuantity(source,text));
      text = text.replace(/([α-ωΑ-Ω][′″]?)-([ma][a-z]+)\b/gu, (whole, prefix, term) => {
        if (!source.includes(whole)) return whole;
        if (term === "martensite") return prefix + (traditional ? "-馬氏體" : "-马氏体");
        if (term === "austenite") return prefix + (traditional ? "-奧氏體" : "-奥氏体");
        if (term === "matrix") return prefix + (traditional ? "-基體" : "-基体");
        return whole;
      })
      // Inside a protected core-shell formula the service only sees a
      // placeholder. Resolve a spelled-out material prefix in Chinese prose,
      // never a standalone sample label, a contact address or a trade name.
      .replace(/(?<![A-Za-z0-9_.-])graphene@(?=(?:[A-Z][a-z]?){1,3}<sub>\d+<\/sub>)/gu,
        term=>source.includes(term) ? "石墨烯@" : term)
      .replace(/(?:^|(?<=[\u4e00-\u9fffA-Za-z0-9）)（(\[［【，；：、。！？>]))\s*\bEqs?\.\s*(\(\d+[a-z]?\)(?:\s*[–—−-]\s*\(\d+[a-z]?\))*)/g, "式 $1")
      .replace(/(?:^|(?<=[\u4e00-\u9fffA-Za-z0-9）)（(\[［【，；：、。！？>]))\s*\bFigs?\.\s*(S?\d+[a-z]?(?:\s*[–—−-]\s*\d*[a-z])?)/gi, traditional ? "圖 $1" : "图 $1")
      .replace(/((?:图|圖|式)\s*(?:S?\d+\s*)?\([\da-z]{1,6}\))\s*[–—−-]\s*(?=\([\da-z]{1,6}\))/giu,"$1–")
      .replace(/(?<=经)\s*\bRefs?\.\s*(?=\[?\d)/gi, traditional ? "參考文獻 " : "参考文献 ")
      .replace(/([。！？])(\s*<sup>(?:\[\d[\d,\s–—−-]*\]|\d+(?:[,，–—−-]\s*\d+)*)<\/sup>)/gu,
        (_, punct, sup) => sup.trim() + punct);
    }
    return text.replace(/(^|[。！？；]\s*)([a-z]{6,14})[,，]\s*(?=\p{Script=Han})/giu,
      (original, prefix, word) => {
        const key = word.toLowerCase();
        if (!Object.hasOwn(connectors,key) || !new RegExp("\\b"+key+"\\s*,","i").test(source)) return original;
        return prefix + connectors[key] + "，";
      });
  }

  function isUntranslatedEcho(source, result, langto) {
    if (!/^zh(?:-|$)/i.test(langto || "")) return false;
    const stripMeta = value => FulltextText.withoutEmail(FulltextText.plain(value))
      .replace(/⟦ZFM\d+⟧/g, " ")
      .replace(/https?:\/\/\S+|doi\s*:?\s*10\.\S+/gi, " ")
      .trim();
    const src = stripMeta(source);
    const res = stripMeta(result);
    if (!src) return false;
    if (/[\u4e00-\u9fff]/.test(src)) return false;
    const norm = v => v.toLowerCase().replace(/\s+/g, " ").trim();
    const srcWords = src.match(/\b[a-z]{3,}\b/g) || [];
    const srcWordSet = new Set(src.toLowerCase().match(/\b[a-z]{3,}\b/g) || []);
    if (/[\u4e00-\u9fff]/.test(res)) {
      // Detect partial untranslated English prose sentences inside a mixed Chinese/English response.
      for (const seg of res.split(/[\u4e00-\u9fff。！？；，：（）]+/)) {
        const segWords = seg.match(/\b[a-z]{3,}\b/g) || [];
        if (segWords.length < 6) continue;
        const signals = segWords.filter(w => proseSignalRE.test(w)).length;
        if (signals < 2) continue;
        let matched = 0;
        for (const w of segWords) {
          if (srcWordSet.has(w.toLowerCase())) matched++;
        }
        if (matched / segWords.length >= 0.75) return true;
      }
      return false;
    }
    if (srcWords.length < 4) {
      const anyWords = src.match(/\b[A-Za-z]{2,}\b/g) || [];
      // A provider can echo the right formula, yet erase every word
      // around it. Exclude bare expressions, labels and lists of terms.
      if (anyWords.length >= 2 && /\b[A-Za-z][a-z]{3,}\b/.test(src) &&
          FulltextText.hasPhantomMarker(result) && !/\p{L}/u.test(FulltextText.stripPhantomMarkers(res))) return true;
      if (anyWords.length >= 2 && norm(src) === norm(res) && proseSignalRE.test(src)) return true;
      return false;
    }
    // The service may echo only formula placeholders and drop all prose.
    if (/⟦ZFM\d+⟧/.test(result) && !/\p{L}/u.test(res)) return true;
    if (norm(src) === norm(res)) return true;
    const resWordSet = new Set(res.toLowerCase().match(/\b[a-z]{3,}\b/g) || []);
    let matched = 0;
    for (const w of srcWords) {
      if (resWordSet.has(w)) matched++;
    }
    return matched / srcWords.length >= 0.7;
  }

  function parseBatchJson(raw, expectedIds) {
    if (typeof raw !== "string" || !raw.trim()) return null;
    const clean = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    let parsed;
    try { parsed = JSON.parse(clean); } catch { return null; }
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.translations) ? parsed.translations : null;
    if (!list) return null;
    const allowed = new Set(expectedIds);
    const map = new Map();
    const ambiguous = new Set();
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.id !== "number" && !(typeof entry.id === "string" && /^\d+$/.test(entry.id))) continue;
      const id = Number(entry.id);
      if (!Number.isInteger(id) || !allowed.has(id) || typeof entry.text !== "string") continue;
      if (map.has(id)) ambiguous.add(id);
      map.set(id, entry.text);
    }
    for (const id of ambiguous) map.delete(id);
    return map.size ? map : null;
  }

  const { missingReferences, missingDecimals, improbableFragment, suspiciousBatchPair } = FulltextIntegrity;

  // One queue per page. A batch occupies one slot just like a single
  // request. The scheduler outside this queue enforces the total limit
  // across all pages and all documents.
  async function processLimited(items,limit,check,work) {
    let cursor=0,failed;
    const results=new Array(items.length);
    async function worker(){
      try{
        while(!failed && cursor<items.length){
          check();
          const i=cursor++;
          results[i]=await work(items[i],i);
        }
      }catch(error){failed??=error;}
    }
    await Promise.all(Array.from({length:Math.min(limit,items.length)},worker));
    if(failed)throw failed;
    return results;
  }

  async function page(api, options, texts, number, total, job) {
    const stats=job.quality ? (job.quality.scientific??={}) : undefined;
    const masks = texts.map((text,index) => {
      const label = FulltextText.label(text, options.langto);
      if (label !== undefined) return { input: text, keep: true, label };
      if (FulltextText.isEquation(text) || FulltextText.isSymbolLabel(text)) return { input: text, keep: true };
      const group=job.groups?.[index];
      const hints=group?.text===text ? group.inlineEvidence : undefined;
      return FulltextText.maskFormulas(text,{hints,stats});
    });
    const parts = masks.map(mask => mask.keep ? [mask.input] : FulltextText.split(mask.input));
    const requests = parts.flatMap((group, block) => group.map((text, index) => ({ text, block, index, mask: masks[block] })));
    const limit = Math.max(1, Math.min(FulltextScheduler.limit(),
      Number.isInteger(job.maxConcurrentRequests) ? job.maxConcurrentRequests : concurrency()));
    const key = options.service || "";
    if (!services.has(key)) {
      services.set(key, { resumeAt: 0, serialUntil: 0, probe: null });
    }
    const service = services.get(key);
    let done = 0, failure;
    function stop(message, retryable) {
      failure = new Error(message);
      if (retryable) failure.retryable = true;
      job.fail?.(failure);
      throw failure;
    }
    function check() {
      job.check();
      if (failure) throw failure;
    }
    function progress(message) {
      job.report(english ? `Page ${number} / ${total} · ${globalThis.FulltextLocale.t(message)}` : `第 ${number} / ${total} 页，${message}`, done / requests.length);
    }
    // A cooling provider must not occupy the HTTP slots needed by a
    // different provider. Recheck immediately after admission, since
    // a peer can receive a rate-limit response while we are queued.
    async function attemptCall(token,start) {
      const later={};
      const paused=()=>{
        if (service.stopUntil > Date.now()) stop(english ?
          "The provider is still on cooldown. Try again later." : "服务仍在限流等待期，请稍后再试。", true);
        return service.resumeAt > Date.now() || service.probe && service.probe!==token;
      };
      for(;;){
        check();
        while(paused()){
          await Zotero.Promise.delay(Math.min(250,Math.max(60,service.resumeAt-Date.now())));
          check();
        }
        const response=await FulltextScheduler.request(()=>{
          if(paused())return later;
          if(Date.now()<service.serialUntil)service.probe=token;
          return FulltextScheduler.bounded(start,FulltextScheduler.timeout(),check);
        },check,options.itemID);
        if(response!==later)return response;
      }
    }
    async function request({ text, block }, attempt, token, scope) {
      let task;
      try {
        task = await attemptCall(token,register=>api.translate(text,attempt ? {...scope,retryAttempt:true} : scope,register));
      } catch (error) {
        task = error;
      }
      check();
      let echoed = false;
      if (task?.status === "success" && typeof task.result === "string" && task.result.trim()) {
        const result = FulltextText.normalize(task.result.trim());
        if (FulltextText.plain(result).trim()) {
          if (isInlineErrorText(text, result)) {
            task = { status: "error", result };
          } else if (isUntranslatedEcho(text, result, options.langto)) {
            echoed = true;
          } else {
            return result;
          }
        }
      }
      if (echoed) {
        if (attempt < maxRetries) {
          service.resumeAt = Math.max(service.resumeAt, Date.now() + 1500 * 2 ** Math.min(attempt, 3));
          service.serialUntil = Math.max(service.serialUntil, service.resumeAt + 3000);
          service.probe ||= token;
          progress(english ? `Provider returned the source. Waiting for retry ${attempt + 1} / ${maxRetries}…` :
            `翻译接口原样返回了这段文字，等待后重试 ${attempt + 1} / ${maxRetries} 次…`);
          return null;
        }
        failure = new Error(english ? `Page ${number}, paragraph ${block + 1}. The provider still returned the source after ${maxRetries} retries. Check the target language and test the connection.` :
          `第 ${number} 页第 ${block + 1} 段翻译接口持续返回原文。已重试 ${maxRetries} 次。请在「设置 → 双语全文翻译」核对目标语言并测试连接。`);
        failure.retryable = true;
        throw failure;
      }
      return failedCall(task, attempt, token, block);
    }
    function failedCall(task, attempt, token, block) {
      const retry = retryInfo(task, attempt);
      if (retry) {
        service.resumeAt = Math.max(service.resumeAt, Date.now() + retry.delay);
        service.serialUntil = Math.max(service.serialUntil, service.resumeAt + (retry.limited ? 30000 : 3000));
        if (retry.long || (retry.limited && attempt >= maxRetries)) {
          service.stopUntil = Math.max(service.resumeAt, Date.now() + 60000);
          service.serialUntil = Math.max(service.serialUntil, service.stopUntil + 30000);
        }
      }
      if (retry && !retry.long && attempt < maxRetries) {
        service.probe ||= token;
        const reason = retry.limited ? "翻译接口限流" : "翻译服务暂时未响应或请求失败";
        progress(english ? `${retry.limited ? "Rate limit reached" : "Service unavailable"}. Waiting for retry ${attempt + 1} / ${maxRetries}…` :
          `${reason}，等待后重试 ${attempt + 1} / ${maxRetries} 次…`);
        return null;
      }
      const code = Number(task?.status || task?.response?.status);
      if (english) {
        const reason = retry && !retry.long ? (retry.limited ? "Rate limit persists." : "Service unavailable.") +
          " Stopped after " + maxRetries + " retries." :
          (retry?.long ? "Service requested a long wait. Try again later." :
            (code >= 400 && code <= 599 ? "HTTP " + code + ". " : "") +
            "Check your provider settings and quota, then test the connection.");
        stop("Translation failed on page " + number + ", paragraph " + (block + 1) + ". " + reason, !!retry);
      }
      const detail = retry && !retry.long ? (retry.limited ? "翻译接口持续限流，" : "翻译服务未能恢复，") +
        `已重试 ${maxRetries} 次，已停止翻译。` :
        (retry?.long ? "服务要求长时间等待，请稍后再试。" :
          (code >= 400 && code <= 599 ? "服务返回 " + code + "。" : "") +
          "请在「设置 → 双语全文翻译」检查服务配置和额度，并测试连接。");
      stop(`第 ${number} 页第 ${block + 1} 段翻译失败。${detail}`, !!retry);
    }

    function review(kind) {
      if (!job.quality) return;
      const pages = job.quality[kind] ??= [];
      if (!pages.includes(number)) pages.push(number);
    }

    async function requestWithRetry(text, block, fragment = false) {
      const token = {};
      try {
        // One request may translate just "to the" or "in" between symbols.
        // Never let such requests inherit a scientific title as input prose.
        let scope = fragment || options.documentTitle && text.length < 28
          ? { ...options, documentTitle: "", fragment } : options;
        let result, repeated = false;
        for (let attempt = 0; result == null; attempt++) {
          check();
          result = await request({ text, block }, attempt, token, scope);
          if (result && (options.documentTitle || fragment || repeated) &&
              improbableFragment(text, result, options.langto)) {
            if (repeated || attempt >= maxRetries) {
              review("fragmentReview");
              return text;
            }
            repeated = true;
            scope = { ...options, documentTitle: "", fragment: true };
            result = null;
          }
        }
        return FulltextText.restore(text, result);
      } finally {
        if (service.probe === token) service.probe = null;
      }
    }

    async function translate({ text, block, mask }) {
      if (mask.keep) return mask.label ?? text;
      const label = FulltextText.label(text, options.langto);
      if (label !== undefined) return label;
      let translated = await requestWithRetry(text, block);
      if(missingReferences(text,translated)){
        const guard=FulltextIntegrity.citationGuard(text);
        // This last, optional repair uses the shared throttle. Keep the
        // draft and its review warning if the provider is unavailable,
        // reorders the references, or breaks a measurement or a formula.
        if(guard){
          const reply=await optionalReview(null,guard.input,null,"references");
          if(reply?.status==="success"){
            const recovered=guard.restore(FulltextText.normalize(reply.result.trim()));
            if(recovered && !suspiciousBatchPair(text,recovered,options.langto)){
              const fixed=FulltextText.restore(text,recovered);
              if(!mask.restore || mask.restore(text,fixed)!==null)translated=fixed;
            }
          }
        }
      }
      if (!mask.restore) {
        let out = translated;
        if (FulltextText.hasPhantomMarker(out)) {
          const retry = await requestWithRetry(text, block);
          out = FulltextText.hasPhantomMarker(retry) ? FulltextText.stripPhantomMarkers(retry) : retry;
        }
        return FulltextText.cleanPunctuation(out);
      }
      const restored = mask.restore(text, translated);
      if (restored !== null) return FulltextText.cleanPunctuation(restored);
      // Fallback 1: A provider that drops/alters placeholders still translates
      // fluent prose when given the unmasked sentence intact. Re-translate the
      // unmasked chunk as one unit and restore scientific scripts from source.
      const pieces = mask.pieces(text);
      const unmasked = pieces.map(part => part.text).join("");
      if (unmasked && unmasked !== text) {
        const whole = await requestWithRetry(unmasked, block);
        const fallback = FulltextText.restore(unmasked, whole);
        if (!FulltextText.hasPhantomMarker(fallback)) {
          // A fluent response may have silently dropped a minus or rendered
          // two distinct primed variables as the same symbol. Check every
          // occurrence before accepting the unprotected response.
          if (FulltextText.faithfulFallback(pieces,fallback))return FulltextText.cleanPunctuation(fallback);
        }
      }
      // Fallback 2: keep original expressions and translate the prose only.
      const parts = [];
      for (const part of pieces) {
        if (part.math || !/\p{L}/u.test(FulltextText.plain(part.text))) {
          parts.push(part.text);
          continue;
        }
        const leading = part.text.match(/^\s*/)[0], trailing = part.text.match(/\s*$/)[0];
        const seg = FulltextText.stripPhantomMarkers(await requestWithRetry(part.text.trim(), block, true));
        parts.push(leading + seg + trailing);
      }
      return FulltextText.cleanPunctuation(parts.join(""));
    }

    const pendingRequests = [];
    const batchable = [];
    function complete(req, result) {
      parts[req.block][req.index] = result;
      if (req.key && result !== req.text) job.checkpoint.save(req.key, result);
      done++;
    }
    function fromBatch(req, raw) {
      let accepted = null;
      if (typeof raw === "string" && raw.trim()) {
        const normalized = FulltextText.normalize(raw.trim());
        if (FulltextText.plain(normalized).trim() &&
            !suspiciousBatchPair(req.text, normalized, options.langto) &&
            !missingDecimals(req.text,normalized) &&
            !isInlineErrorText(req.text, normalized) &&
            !isUntranslatedEcho(req.text, normalized, options.langto)) {
          const restored = FulltextText.restore(req.text, normalized);
          if (!req.mask.restore) {
            if (!FulltextText.hasPhantomMarker(restored)) accepted = FulltextText.cleanPunctuation(restored);
          } else {
            const unmasked = req.mask.restore(req.text, restored);
            if (unmasked !== null && !FulltextText.hasPhantomMarker(unmasked)) {
              accepted = FulltextText.cleanPunctuation(unmasked);
            }
          }
        }
      }
      if (accepted !== null) {
        complete(req, accepted);
        if (job.quality) job.quality.batchHits++;
      } else {
        pendingRequests.push(req);
        if (job.quality) job.quality.fallbackBlocks++;
      }
    }
    async function sendBatch(batch) {
      const token = {};
      try {
        // A busy provider needs fewer requests. Never turn one failed
        // transport call into up to fourteen independent retries.
        for (let attempt = 0; ; attempt++) {
          check();
          const payload = batch.map((r, id) => ({ id, text: r.text }));
          let res;
          try {
            const opts = attempt ? { ...options, retryAttempt: true } : options;
            res = await attemptCall(token, register => api.translateBatch(payload, opts, register));
          } catch (error) {
            check();
            res = error;
          }
          check();
          if (res?.status === "success" && !isInlineErrorText("", String(res.result ?? ""))) {
            const map = parseBatchJson(res.result, payload.map(p => p.id));
            const again = [];
            for (const [k, req] of batch.entries()) {
              const raw = map?.get(k);
              if (raw && isInlineErrorText(req.text, raw)) {
                again.push(req);
                res = { status: "error", result: raw };
              } else {
                fromBatch(req, raw);
              }
            }
            if (!again.length) return;
            batch = again;
          } else if (res?.status === 413 || res?.status === 422 || res?.status === "truncated") {
            // Batch too large or unsupported structure. Only these format
            // failures and individual invalid entries may fall back to singles.
            for (const req of batch) fromBatch(req);
            return;
          }
          failedCall(res, attempt, token, batch[0].block);
        }
      } finally {
        if (service.probe === token) service.probe = null;
      }
    }
    for (const req of requests) {
      if (req.mask.keep || FulltextText.label(req.text, options.langto) !== undefined) {
        pendingRequests.push(req);
        continue;
      }
      if (job.checkpoint) {
        // Different original formulas can mask to the very same input.
        req.key = JSON.stringify([number, req.block, req.index, texts[req.block], req.text]);
        const cached = job.checkpoint.get(req.key);
        if (cached !== undefined) {
          parts[req.block][req.index] = cached;
          done++;
          if (job.quality) job.quality.resumed = (job.quality.resumed || 0) + 1;
          continue;
        }
      }
      batchable.push(req);
    }
    if (typeof api.translateBatch === "function" && batchable.length >= 2) {
      const encoder = new TextEncoder();
      const batches = [];
      let cur = [], bytes = 0;
      for (const req of batchable) {
        const sz = encoder.encode(req.text).length;
        if (cur.length && (cur.length >= 14 || bytes + sz > 5500)) {
          batches.push(cur);
          cur = [];
          bytes = 0;
        }
        cur.push(req);
        bytes += sz;
      }
      if (cur.length) batches.push(cur);
      await processLimited(batches,limit,check,sendBatch);
      if (done) progress(english ? `Batch · ${done} / ${requests.length} segments translated…` : `已批量翻译 ${done} / ${requests.length} 个文本片段…`);
    } else {
      pendingRequests.push(...batchable);
    }

    async function single(request) {
      try {
        const result = await translate(request);
        check();
        if(job.quality && !job.editor && !request.mask.keep && missingDecimals(request.text,result)) {
          // Retain the translation. Flag an unmatched value for review
          // rather than inventing a position for it in the target prose.
          review("numericReview");
        }
        complete(request, result);
        progress(english ? `${done} / ${requests.length} segments translated…` : `已翻译 ${done} / ${requests.length} 个文本片段…`);
      } catch (error) {
        failure ??= error;
        job.fail?.(failure);
        throw failure;
      }
    }
    check();
    if (pendingRequests.length) progress(english ? `Translating ${requests.length} segments…` : `正在翻译 ${requests.length} 个文本片段…`);
    // Each worker owns one outstanding request. Drain in-flight calls on failure
    // or cancellation before disposing the document. Write back only by input index.
    await processLimited(pendingRequests,limit,check,single);
    check();
    const drafts = parts.map((group, index) => {
      const joined = group.join(" ");
      const restored = masks[index].finish ? masks[index].finish(joined) : joined;
      return masks[index].keep ? restored : restoreConnectors(texts[index],restored,options.langto);
    });
    // Extra review is optional, has no network retries and shares the
    // original scheduler. A throttle pauses review; it cannot discard a
    // successfully translated paper, or immediately reissue more work.
    async function optionalReview(reviewer,text,passage,mode) {
      const id=reviewer?"builtin-"+mode:key;
      if (!services.has(id)) services.set(id,{resumeAt:0,serialUntil:0,probe:null});
      const gate=services.get(id);
      const cooling=()=>gate.resumeAt>Date.now() || gate.stopUntil>Date.now() ||
        gate.serialUntil>Date.now() || !!gate.probe;
      if (cooling()) return {stop:true};
      let reply;
      try {
        reply=await FulltextScheduler.request(()=>{
          if (cooling()) return {stop:true};
          return FulltextScheduler.bounded(register=>reviewer ? reviewer(passage,register) :
            api.translate(text,mode==="references" ?
              {...options,documentTitle:text.length<28?"":options.documentTitle,retryAttempt:true} :
              {...options,documentTitle:"",reviewRequest:true},register),FulltextScheduler.timeout(),check);
        },check,options.itemID);
      } catch (err) { check(); reply=err; }
      check();
      if (reply?.status==="success" && typeof reply.result==="string" && reply.result.trim() &&
          !isInlineErrorText(text,reply.result) && !isUntranslatedEcho(text,reply.result,options.langto)) return reply;
      const retry=retryInfo(reply,0);
      if (retry?.limited) {
        gate.resumeAt=Math.max(gate.resumeAt,Date.now()+retry.delay);
        gate.serialUntil=Math.max(gate.serialUntil,gate.resumeAt+30000);
        if(retry.long)gate.stopUntil=gate.resumeAt;
      }
      return {stop:!!(reply?.stop || !retry || retry.limited || !reply?.status)};
    }
    const prepared=job.verification?.prepare(number-1,drafts) ?? drafts;
    const output=job.editor ? await job.editor.page(number,texts,prepared,masks,{
      check,request:optionalReview,progress:()=>progress("正在核对译文…")
    }) : prepared;
    check();
    for (const [index,result] of output.entries()) {
      if (masks[index].keep) continue;
      if (missingReferences(texts[index],result)) review("referenceReview");
      if (job.editor && missingDecimals(texts[index],result)) review("numericReview");
    }
    return output;
  }

  return { page, pages, begin, discard, close, _test: { isUntranslatedEcho, isInlineErrorText, restoreConnectors, missingDecimals } };
})();
