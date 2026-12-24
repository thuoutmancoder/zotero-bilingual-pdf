/* global FulltextScholarly, FulltextProof, FulltextText */
"use strict";

// Run once on each WHOLE translated flow group, before the typesetter
// assigns sentences to their final columns. Only a small, local history
// of completed documents is shared between the add-on and its settings.
var FulltextEditorial = (() => {
  const history=[];
  const labels=FulltextProof.labels;
  const modes=new Set(["local","repair","openai","ollama"]);
  const keys = FulltextScholarly.key;
  const plain = v => FulltextText.plain(v).replace(/\s+/g," ").trim();
  function documentMeta(flow,options,glossary) {
    const front = flow.owned[0] || [];
    const key=keys(options.documentTitle||"");
    const title = (key.length>16 && front.find(g=>keys(g.text)===key)) ||
      front.find(g=>g.parts[0]?.block?.leadStyle?.role==="title" && g.text.length>22) ||
      front.filter(g=>g.text.length>28 && g.text.length<460 && !/[.。]$/.test(g.text) &&
        !/^\s*(?:Fig|Table|Article|Received|Available|Keywords|Abstract|https?:)/i.test(g.text))
        .sort((a,b)=>(b.parts[0]?.block?.size||0)-(a.parts[0]?.block?.size||0))[0];
    const titleSource=title?.text || options.documentTitle || "";
    const materials=(plain(titleSource).normalize("NFKC").replace(/[−–—]/g,"-")
      .match(/(?:[A-Z][a-z]?\d{1,3}){2,}(?=\/|[A-Z]|\s|$)/g)||[]).filter(t=>t.length>=7);
    const dict=FulltextScholarly.dictionary(flow.groups,glossary);
    // Detect the abstract once, using the transition to section 1. In
    // many journals three or four long introduction paragraphs also
    // appear on page one. They must not consume the abstract quota.
    const intro=front.findIndex(g=>/^(?:(?:1|I)\.?\s+)?(?:introduction|experimental(?: section)?|materials and methods|results and discussion)\b/i.test(plain(g.text)));
    const before=front.slice(0,intro===-1?front.length:intro);
    const abstractLabel=before.findIndex(g=>/^abstract(?:[.:\s—–-]|$)/i.test(plain(g.text)));
    const candidates=before.slice(abstractLabel<0?Math.max(0,before.indexOf(title)+1):abstractLabel);
    let summary=candidates.find(g=>{
      const value=plain(g.text);
      return value.length>=(abstractLabel<0?300:90) && !/^(?:fig(?:ure)?|table|scheme|keywords|article info|received|available online)\b/i.test(value)
        && !/\[\d/.test(value) && !FulltextProof.biography(value);
    });
    // A wide abstract box may be ordered after the two main columns.
    // Its bottom must be physically above the first section and overlap
    // that section horizontally, not an adjacent continuation column.
    if (!summary && intro>=0) {
      const section=front[intro].parts[0]?.block?.rect;
      const top=title?.parts[0]?.block?.rect?.[3] || 0;
      if (section) summary=front.find(g=>{
        const b=g.parts[0]?.block?.rect;
        return b && b[1]>=top && b[3]<section[1] && b[0]<section[2] && b[2]>section[0]
          && g.parts.length===1 && g.text.length>=300 && !/\[\d|https?:|@/.test(g.text);
      });
    }
    const descriptions=new WeakMap();
    function describe(g) {
      if (descriptions.has(g)) return descriptions.get(g);
      const s=plain(g.text);
      const bio=FulltextProof.biography(s);
      const caption=/^(?:Fig(?:ure)?|Table|Scheme)\.?\s*S?\d+/i.test(s) &&
        !/^(?:Fig(?:ure)?|Table|Scheme)\.?\s*S?\d+(?:\(?[a-z]\)?)?\s+(?:shows?|reveals?|indicates?|gives?|displays?|illustrates?|describes?|presents?|compares?|depicts?|demonstrates?|summari[sz]es?|lists?|provides?|is|was)\b/i.test(s);
      const cross=g.parts.length>1;
      const abstract=summary===g;
      const problem=title===g?"论文标题":bio?"作者简介":caption?"图注或表题":abstract?"摘要":
        cross?"跨栏或跨页连续段":"正文";
      const description={title:title===g,caption,bio,cross,abstract,problem,titleKey:keys(titleSource),materials,
        custom:dict.custom,end:(g.parts.at(-1)?.number??g.owner)+1};
      descriptions.set(g,description);
      return description;
    }
    return {name:options.documentTitle || plain(titleSource) || "PDF",dict,describe};
  }

  // Re-submit only the source, in shorter units at sentence boundaries.
  // Never send an editing prompt or a Chinese draft to a sentence engine.
  function splitForRepair(mask) {
    const input=mask.input;
    if (!input.trim()) return [];
    const segments=FulltextText.split(input, Math.min(900,Math.max(280,Math.ceil(input.length*.55))));
    return segments;
  }
  function candidate(text,source,dict) {
    if (typeof text!=="string" || !text.trim() || !FulltextProof.safeMarkup(text) || text.length>32000) return;
    const restored=FulltextText.restore(source,FulltextText.normalize(text.trim()));
    return FulltextScholarly.edit(source,restored,dict).text;
  }
  // A script restored to its initial form can still differ only by
  // bracket width or minus glyph. Keep the original layout here too.
  function sameDraft(a,b) {
    const cosmetic=s=>s.replace(/（/g,"(").replace(/）/g,")").replace(/−/g,"-");
    return a===b || cosmetic(a)===cosmetic(b);
  }
  function excerpt(text,offset=0) {
    let start=Math.max(0,offset-100);
    if (start>0 && /[\uDC00-\uDFFF]/.test(text[start])) start--;
    if (text.length<=440) return text;
    return (start?"…":"")+text.slice(start,start+440)+(start+440<text.length?"…":"");
  }
  function entry(page,block,meta,source,initial,final,edits,issues,status) {
    let at=0;
    if (initial!==final) while (at<initial.length && initial[at]===final[at]) at++;
    else if (issues.some(c=>c==="tail" || c==="year" || c==="bio" || c==="scope")) at=Math.max(0,final.length-300);
    const first=issues.includes("source") ? source.search(/permeability\s*[(εϵ]|permittivity\s*[(μ]|c(?:ae|e)sium|permittivity and effective/i) : -1;
    return {page,end:meta.end,block,role:meta.problem,status,edits,issues:issues.map(k=>labels[k]),
      source:excerpt(source,first>=0?first:Math.floor(source.length*at/Math.max(1,initial.length))),
      initial:excerpt(initial,at),final:excerpt(final,at)};
  }
  function summary(q) {
    if (!q) return "";
    let msg="";
    if (globalThis.FulltextLocale?.en) {
      const pages = xs => {
        const values = [...new Set(xs)].sort((a,b)=>a-b);
        return values.slice(0,6).join(", ") + (values.length > 6 ? "…" : "");
      };
      if (q.changed) msg+="Segments edited " + q.changed + ". ";
      if (q.calls) msg+="Extra requests " + q.calls + " · Accepted " + q.accepted + ". ";
      if (q.unavailable) msg+="Review model unavailable. Used local checks. ";
      if (q.paused) msg+="Additional review paused. First translation kept. ";
      if (q.skipped) msg+="Review budget reached. Remaining checks ran locally. ";
      if (q.displays?.length) msg+="Check " + q.displays.length + " equations (pp. " + pages(q.displays) + ") in the review log. ";
      if (q.pending) msg+="Check " + q.pending + " segments (pp. " + pages(q.pages) + ") in the review log. ";
      return msg;
    }
    if (q.changed) msg+="校订 "+q.changed+" 段。";
    if (q.calls) msg+="追加请求 "+q.calls+" 次，采用 "+q.accepted+" 段。";
    if (q.unavailable) msg+="未找到所选校订模型配置，已使用本地校订。";
    if (q.paused) msg+="追加校订已暂停，保留初译。";
    if (q.skipped) msg+="部分段落受请求上限限制，仅做本地校订。";
    if (q.displays?.length) {
      const pages=[...new Set(q.displays)].sort((a,b)=>a-b);
      msg+="请核对第 "+pages.slice(0,6).join("、")+(pages.length>6?" 等":"")+
        " 页的 "+q.displays.length+" 处公式，见「双语全文翻译 → 校订记录」。";
    }
    if (q.pending) {
      const p=[...new Set(q.pages)].sort((a,b)=>a-b);
      msg+="请核对第 "+p.slice(0,6).join("、")+(p.length>6?" 等":"")+" 页的 "+q.pending+" 段，见「双语全文翻译 → 校订记录」。";
    }
    return msg;
  }
  function remember(name,stats,records) {
    // Bound both memory and UI work. Prioritize outstanding questions.
    records.sort((a,b)=>Number(!!b.issues.length)-Number(!!a.issues.length)||a.page-b.page||a.block-b.block);
    history.unshift({name:name.slice(0,140),time:new Date().toLocaleTimeString(),summary:summary(stats)||"未发现需要提示的项目。",
      items:records.slice(0,120),more:Math.max(0,records.length-120)});
    if (history.length>24) history.length=24;
  }
  const eligibleSource = source => source.length>=10 && source.length<=7000 &&
    /[A-Za-z]{3,}/.test(source) && !/https?:\/\/|www\.|\b\S+@\S+\.[a-z]{2,}\b|\p{Script=Han}/iu.test(source);
  function prioritySlots(flow,doc,limit) {
    const byRole=[[],[],[]];
    for (const g of flow.groups) {
      if (!eligibleSource(g.text)) continue;
      const m=doc.describe(g);
      const tier=m.title?0:m.bio?1:m.abstract?2:-1;
      if (tier>=0) byRole[tier].push(g);
    }
    return new Set(byRole.flat().slice(0,limit));
  }
  function begin(flow,options,quality,settings) {
    if (!FulltextScholarly.target(options.langto)) return;
    settings ??= { mode: "local" };
    if (!modes.has(settings.mode)) return;
    const doc=documentMeta(flow,options,settings.glossary||[]);
    const limit=Number.isInteger(settings.limit)?Math.min(500,Math.max(1,settings.limit)):30;
    const model=settings.mode==="openai" || settings.mode==="ollama";
    // A long first section may exhaust every request before a biography
    // is reached. Earmark one per priority block across the complete flow.
    const priority=model && settings.review ? prioritySlots(flow,doc,limit) : new Set();
    const stats=quality.editorial={changed:0,pending:0,pages:[],calls:0,accepted:0,declined:0,checked:0};
    const records=[];
    if (model && !settings.review) stats.unavailable=true;
    let sequence=Promise.resolve(), failures=0;
    // Serialize extra requests per document. They still share the ordinary
    // HTTP pool and cancellation/timeout mechanism. Never tie up a primary
    // slot while waiting for another page or the previous review.
    function enqueue(work) {
      const step=sequence.then(work);
      sequence=step.catch(()=>{});
      return step;
    }
    async function supplement({group,source,draft,mask,meta,issues},tools) {
      priority.delete(group);
      if (stats.paused || stats.unavailable) return {status:"已保留初译"};
      const chunks=model?[source]:splitForRepair(mask);
      if (!chunks.length || stats.calls+chunks.length+priority.size>limit) {
        stats.skipped=true;
        return {status:priority.size?"已为标题、摘要或作者简介预留名额":"已达请求上限"};
      }
      const results=[];
      for (const chunk of chunks) {
        tools.check();
        if (stats.paused) return {status:"已保留初译"};
        stats.calls++;
        let raw;
        try {
          raw=await tools.request(model ? settings.review : null, chunk, model ? {
            source,draft,section:meta.problem,concerns:issues.map(k=>labels[k])
          } : null,settings.mode);
        } catch { tools.check(); }
        tools.check();
        if (raw?.status!=="success" || typeof raw.result!=="string" || !raw.result.trim()) {
          if (raw?.stop || ++failures>=2) stats.paused=true;
          return {status:"接口未返回有效结果"};
        }
        failures=0;
        let result=raw.result.trim();
        if (result.length>32000) { stats.declined++; return {status:"候选长度异常，保留初译"}; }
        if (!model) {
          result=FulltextText.restore(chunk,FulltextText.normalize(result));
          if (mask.restore) result=mask.restore(chunk,result);
          if (!result || !FulltextProof.safeMarkup(result)) return {status:"公式标记未通过核对"};
        }
        results.push(result);
      }
      const merged=results.join(" ");
      // The reviewer may echo the already typeset draft. Restoring
      // scripts a second time would fold full-width punctuation around
      // symbols and falsely count an unchanged passage as a correction.
      const output=merged===draft.trim() ? draft : candidate(merged,source,doc.dict);
      const unchanged=output && sameDraft(output,draft);
      if (!output || unchanged || !FulltextProof.accept(source,draft,output,meta,!!issues.length)) {
        stats.declined++;
        return {status:unchanged?"复核无变化":"候选未通过核对"};
      }
      stats.accepted++;
      return {output,status:model?"已采用模型校订":"已采用补译"};
    }

    async function page(number,sources,drafts,masks,tools) {
      const outputs=drafts.slice();
      for (let index=0;index<drafts.length;index++) {
        tools.check();
        const source=sources[index], initial=drafts[index], mask=masks[index];
        const group=flow.owned[number-1]?.[index];
        if (!group || group.text!==source || /\p{Script=Han}/u.test(source) ||
            mask.keep && !FulltextScholarly.heading(source,doc.dict)) { if (group) priority.delete(group); continue; }
        const meta=doc.describe(group);
        const local=FulltextScholarly.edit(source,initial,doc.dict);
        const edits=local.changes.slice();
        let final=local.text, status="";
        let issues=FulltextProof.inspect(source,final,meta);
        stats.checked++;
        const conflict=issues.some(c=>c==="source" || c==="bond");
        const focus=meta.title || meta.bio || meta.abstract || meta.cross || meta.caption;
        const eligible=!conflict && !mask.keep && eligibleSource(source);
        if (!eligible) priority.delete(group);
        if (eligible && ((settings.mode==="repair" && issues.length) ||
             (model && (issues.length || focus || settings.all)))) {
          tools.progress();
          let result;
          try {
            result=await enqueue(()=>supplement({group,source,draft:final,mask,meta,issues},tools));
          } catch {
            // A failed optional pass cannot invalidate the primary response.
            // Re-check cancellation first. Never log key-bearing errors here.
            tools.check();
            stats.paused=true;
            result={status:"校订结果无法解析，已保留初译"};
          }
          tools.check();
          status=result.status;
          if (result.output) {
            final=result.output;
            edits.push(status);
            issues=FulltextProof.inspect(source,final,meta);
          }
        }
        if (issues.length) {
          stats.pending++;
          if (!stats.pages.includes(number)) stats.pages.push(number);
        }
        if (final!==initial) stats.changed++;
        if (edits.length || issues.length || status) {
          records.push(entry(number,index+1,meta,source,initial,final,edits,issues,status));
        }
        outputs[index]=final;
      }
      return outputs;
    }
    const chargeNote=FulltextScholarly.chargeConcordance(flow.groups);
    function displays(page,checks) {
      for(const [i,c] of checks.entries()) {
        const note=c.ok && chargeNote(c.printed);
        if(c.ok && !note)continue;
        (stats.displays??=[]).push(page);
        records.push({page,end:page,block:i+1,display:true,role:"独立公式"+(c.label?" "+c.label:""),
          source:c.position,issues:[note?"原文电荷符号不一致":"未能确认完整识别"],edits:[],
          status:note || "请对照原稿核对该处的上下标、符号及可复制性。"});
      }
    }
    return {page,displays,finish:()=>remember(doc.name,stats,records)};
  }
  return {begin,summary,ui:{history:()=>history.slice(),clear:()=>{history.length=0;}},
    _test:{documentMeta,splitForRepair,candidate,eligibleSource,prioritySlots,sameDraft}};
})();
