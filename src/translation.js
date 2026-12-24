/* global Zotero, Services, FulltextText, FulltextScheduler, FulltextIntegrity */
"use strict";

var FulltextTranslation = (() => {
  const english = !!globalThis.FulltextLocale?.en;
  const services = new Map();
  const maxRetries = 5;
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
        await consume(result, i, { check });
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
      wait = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
    }
    // Do not park the entire document queue behind an hour-long provider
    // cooldown, or retry earlier than its advertised reset.
    if (wait > 300000) return null;
    return { limited, delay: Math.max(1000 * 2 ** Math.min(attempt, 4), Number.isFinite(wait) ? wait : 0) };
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
  function restoreConnectors(source, text, langto) {
    if (!/^zh(?:-|$)/i.test(langto || "") || /\p{Script=Han}/u.test(source)) return text;
    // The Greek prefix is protected, but the phase name is prose. Leave a
    // provider's own translation or glossary wording intact.
    if (/\p{Script=Han}/u.test(text)) {
      const traditional = /^zh-(TW|HK|Hant)/i.test(langto);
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
    const masks = texts.map(text => {
      const label = FulltextText.label(text, options.langto);
      if (label !== undefined) return { input: text, keep: true, label };
      if (FulltextText.isEquation(text) || FulltextText.isSymbolLabel(text)) return { input: text, keep: true };
      return FulltextText.maskFormulas(text);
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
      const paused=()=>service.resumeAt>Date.now() || service.probe && service.probe!==token;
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
          service.serialUntil = service.resumeAt + 3000;
          service.probe ||= token;
          progress(english ? `Provider returned the source. Waiting for retry ${attempt + 1} / ${maxRetries}…` :
            `翻译接口返回原文（疑似限流或服务异常），等待后重试 ${attempt + 1} / ${maxRetries} 次…`);
          return null;
        }
        failure = new Error(english ? `Page ${number}, paragraph ${block + 1}. The provider still returned the source after ${maxRetries} retries. Check the target language and test the connection. For rate limits try 2–4 total requests at a time.` :
          `第 ${number} 页第 ${block + 1} 段翻译接口持续返回原文。已重试 ${maxRetries} 次。请在「设置 → 双语全文翻译」核对目标语言并测试连接。若接口限流，请将请求总上限降至 2–4。`);
        throw failure;
      }
      const retry = retryInfo(task, attempt);
      if (retry && attempt < maxRetries) {
        service.resumeAt = Math.max(service.resumeAt, Date.now() + retry.delay);
        service.serialUntil = service.resumeAt + 3000;
        service.probe ||= token;
        const reason = retry.limited ? "翻译接口限流" : "翻译服务暂时未响应或请求失败";
        progress(english ? `${retry.limited ? "Rate limit reached" : "Service unavailable"}. Waiting for retry ${attempt + 1} / ${maxRetries}…` :
          `${reason}，等待后重试 ${attempt + 1} / ${maxRetries} 次…`);
        return null;
      }
      const code = Number(task?.status || task?.response?.status);
      if (english) {
        const reason = retry ? (retry.limited ? "Rate limit persists." : "Service unavailable.") +
          " Stopped after " + maxRetries + " retries." :
          (code === 429 || code === 529 ? "Service requested a long wait. Try again later." :
            (code >= 400 && code <= 599 ? "HTTP " + code + ". " : "") +
            "Check your provider settings and quota, then test the connection.");
        failure = new Error("Translation failed on page " + number + ", paragraph " + (block + 1) + ". " + reason);
        throw failure;
      }
      const detail = retry ? (retry.limited ? "翻译接口持续限流，" : "翻译服务未能恢复，") +
        `已重试 ${maxRetries} 次，已停止翻译。` :
        (code === 429 || code === 529 ? "服务要求长时间等待，请稍后再试。" :
          (code >= 400 && code <= 599 ? "服务返回 " + code + "。" : "") +
          "请在「设置 → 双语全文翻译」检查服务配置和额度，并测试连接。");
      failure = new Error(`第 ${number} 页第 ${block + 1} 段翻译失败。${detail}`);
      throw failure;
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
      const translated = await requestWithRetry(text, block);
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
          const sensitive = pieces.filter(p => p.math && /[′″‴√∝≈=\p{Script=Greek}]|[−-]\s*\d|[A-Za-z]<su[bp]>|\[\d/u.test(p.text));
          const canonical = s => s.replace(/\s+/gu, "").replace(/[–-]/g,"−");
          let remaining = canonical(fallback);
          if (sensitive.every(part => {
            const expected = canonical(part.text);
            if (!remaining.includes(expected)) return false;
            remaining = remaining.replace(expected, "\0");
            return true;
          })) return FulltextText.cleanPunctuation(fallback);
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
    if (typeof api.translateBatch === "function") {
      const batchable = [];
      for (const req of requests) {
        if (req.mask.keep || FulltextText.label(req.text, options.langto) !== undefined) {
          pendingRequests.push(req);
        } else {
          batchable.push(req);
        }
      }
      if (batchable.length >= 2) {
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
        const batchResults = await processLimited(batches,limit,check,async batch => {
          check();
          const payload = batch.map((r, id) => ({ id, text: r.text }));
          let res;
          const token={};
          try {
            res=await attemptCall(token,register=>api.translateBatch(payload,options,register));
          } catch (e) {
            check();
            res = e;
          } finally {
            if(service.probe===token)service.probe=null;
          }
          check();
          if (res?.status !== "success") {
            const retry = retryInfo(res, 0);
            if (retry?.limited) {
              service.resumeAt = Math.max(service.resumeAt, Date.now() + retry.delay);
              service.serialUntil = service.resumeAt + 3000;
              progress("批量接口限流，等待后逐段重试…");
            }
          }
          const map = res?.status === "success" ? parseBatchJson(res.result, payload.map(p => p.id)) : null;
          return { batch, map };
        });
        for (const { batch, map } of batchResults) {
          for (let k = 0; k < batch.length; k++) {
            const req = batch[k];
            const raw = map?.get(k);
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
              parts[req.block][req.index] = accepted;
              done++;
              if (job.quality) job.quality.batchHits++;
            } else {
              pendingRequests.push(req);
              if (job.quality) job.quality.fallbackBlocks++;
            }
          }
        }
        if (done) progress(english ? `Batch · ${done} / ${requests.length} segments translated…` : `已批量翻译 ${done} / ${requests.length} 个文本片段…`);
      } else {
        pendingRequests.push(...batchable);
      }
    } else {
      pendingRequests.push(...requests);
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
        parts[request.block][request.index] = result;
        done++;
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
      if (gate.resumeAt>Date.now() || gate.probe) return {stop:true};
      let reply;
      try {
        reply=await FulltextScheduler.request(()=>{
          if (gate.resumeAt>Date.now() || gate.probe) return {stop:true};
          return FulltextScheduler.bounded(register=>reviewer ? reviewer(passage,register) :
            api.translate(text,{...options,documentTitle:"",reviewRequest:true},register),FulltextScheduler.timeout(),check);
        },check,options.itemID);
      } catch (err) { check(); reply=err; }
      check();
      if (reply?.status==="success" && typeof reply.result==="string" && reply.result.trim() &&
          !isInlineErrorText(text,reply.result) && !isUntranslatedEcho(text,reply.result,options.langto)) return reply;
      const retry=retryInfo(reply,0);
      if (retry?.limited) {
        gate.resumeAt=Math.max(gate.resumeAt,Date.now()+retry.delay);
        gate.serialUntil=gate.resumeAt+3000;
      }
      return {stop:!!(reply?.stop || !retry || retry.limited || !reply?.status)};
    }
    const output=job.editor ? await job.editor.page(number,texts,drafts,masks,{
      check,request:optionalReview,progress:()=>progress("正在核对译文…")
    }) : drafts;
    check();
    for (const [index,result] of output.entries()) {
      if (masks[index].keep) continue;
      if (missingReferences(texts[index],result)) review("referenceReview");
      if (job.editor && missingDecimals(texts[index],result)) review("numericReview");
    }
    return output;
  }

  return { page, pages, close, _test: { isUntranslatedEcho, isInlineErrorText, restoreConnectors, missingDecimals } };
})();
