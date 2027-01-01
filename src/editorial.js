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
  // An uppercase I is a real letter (and an element). A single spelling
  // or a similar-looking glyph can never authorize a change. Look for
  // independent descriptions of the solution and the reagent list in
  // this paper. An acronym definition or user term takes precedence.
  function chlorideEvidence(groups,dict) {
    const salts=new Map(), exclusions=new Set();
    const competing=/\b(?:human[-– ]computer|interface|interaction|confidence intervals?|iodide|iodine|isotope|sample code|acronym)\b/i;
    const medium=/\b(?:acids?|electrolytes?|corrosion|corrosive|saline|chlorides?|molality|solutions?|media|medium)\b/i;
    const coReagent=(context,name)=>Array.from(context.matchAll(/\b(?:NaCl|HCl|KCl|H2SO4|HNO3|NaOH|KOH)\b/g))
      .some(m=>m[0]!==name);
    for(const {text} of groups) {
      if(!/(?:H|Na|K)C[lI]/.test(text))continue;
      const s=plain(text).normalize("NFKC");
      for(const m of s.matchAll(/\b(H|Na|K)C([lI])\b/g)){
        const name=m[1]+"Cl";
        if(m[2]==="I"){
          if(competing.test(s) || s[m.index-1]==="(" && s[m.index+name.length]===")")exclusions.add(name);
          continue;
        }
        const e=salts.get(name)||{count:0,solutions:new Set(),listed:false};
        e.count++;
        const near=s.slice(Math.max(0,m.index-100),m.index+100);
        if(medium.test(near) && !competing.test(near)){
          e.solutions.add(s);
          if(coReagent(near,name))e.listed=true;
        }
        salts.set(name,e);
      }
    }
    return passage=>{
      if(!/\b(?:H|Na|K)CI\b/.test(passage) || competing.test(passage))return {};
      const s=passage.normalize("NFKC");
      if(!medium.test(s) && !/\b(?:H2SO4|NaCl|HCl)\b/.test(s))return {};
      const hits=[...s.matchAll(/\b(H|Na|K)CI\b/g)].filter(m=>salts.get(m[1]+"Cl")?.count>=2);
      if(!hits.length)return {};
      const m=hits[0], name=m[1]+"Cl", evidence=salts.get(name);
      const near=s.slice(Math.max(0,m.index-70),m.index+70);
      const confirmed=hits.length===1 && evidence.count>=3 && evidence.solutions.size>=2 &&
        evidence.listed && !exclusions.has(name) && !dict.custom.has(m[0]) && !dict.custom.has(name) &&
        !/https?:|www\.|@|doi:|[⇌→↔]/i.test(s) && medium.test(near) &&
        (/^\s+(?:acid\s+)?solutions?\b/i.test(s.slice(m.index+name.length)) || coReagent(near,name));
      return {mixedSalt:m[0],chloride:confirmed ? name : undefined};
    };
  }
  function correctChloride(meta,value) {
    if(!meta.chloride || !/溶液|腐蚀|电解液|介质/u.test(value) || /https?:|www\.|@|doi:|[⇌→↔]/i.test(value))return value;
    const found=[...value.matchAll(/\b(?:Na|H|K)CI\b/g)].filter(m=>m[0]===meta.mixedSalt);
    if(found.length!==1)return value;
    const {index}=found[0],tail=index+meta.mixedSalt.length;
    if(/[./_﹣-]/.test(value[index-1]||"") || /^[\d/_-]|^<su[bp]>/.test(value.slice(tail)))return value;
    if(!/(?:溶液|腐蚀|电解液|介质)/u.test(value.slice(Math.max(0,index-40),tail+40)))return value;
    return value.slice(0,index)+meta.chloride+value.slice(tail);
  }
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
    const salt=chlorideEvidence(flow.groups,dict);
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
      // Some journals visibly print a ringed letter between two bonded
      // groups. Report the source ambiguity, never infer a bond order.
      const oddBond=/(?:CH|NH)(?:å|a\u030a)(?:CH|NH)/u.exec(s)?.[0];
      const description={...salt(s),oddBond,title:title===g,caption,bio,cross,abstract,problem,titleKey:keys(titleSource),materials,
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
    const relativeConflict=issues.includes("source") && FulltextScholarly.relativePair?.(source)?.conflict;
    const uncertain=meta.mixedSalt || meta.oddBond;
    const direction=issues.includes("sourceTrend") && FulltextScholarly.sourceTrend(source);
    const open=issues.includes("sourceRatio") && FulltextText.openQuotient(source);
    if(open && final.includes(open.term))at=final.indexOf(open.term);
    if(direction){
      const anchor=final.indexOf(direction.first);
      if(anchor>=0)at=anchor;
    }
    const first=direction ? direction.index : open ? open.index : uncertain ? source.indexOf(uncertain) : issues.includes("source") ? source.search(/(?:[με]\s*(?:<sub>r<\/sub>|r)\s+and\s+[με])|permeability\s*[(εϵ]|permittivity\s*[(μ]|c(?:ae|e)sium|permittivity and effective/i) : -1;
    const warning=relativeConflict ? "请核对原文中 μᵣ、εᵣ 与物理量的列举顺序" :
      meta.mixedSalt ? "原文混用 Cl 和 CI，请核对氯元素符号" :
      meta.oddBond ? "原文分子式中出现 å，请核对相邻原子之间的连接符" : labels.source;
    return {page,end:meta.end,block,role:meta.problem,status,edits,issues:issues.map(k=>k==="source" ? warning : labels[k]),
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
      if (q.layout?.length) msg+="Check " + q.layout.length + " layout items (pp. " + pages(q.layout) + ") in the review log. ";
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
    if (q.layout?.length) {
      const pages=[...new Set(q.layout)].sort((a,b)=>a-b);
      msg+="请核对第 "+pages.slice(0,6).join("、")+(pages.length>6?" 等":"")+
        " 页的 "+q.layout.length+" 处排版或数值，位置见「双语全文翻译 → 校订记录」。";
    }
    if (q.pending) {
      const p=[...new Set(q.pages)].sort((a,b)=>a-b);
      msg+="请核对第 "+p.slice(0,6).join("、")+(p.length>6?" 等":"")+" 页的 "+q.pending+" 段，见「双语全文翻译 → 校订记录」。";
    }
    return msg;
  }
  function verificationSummary(v) {
    if(!v)return "";
    const en=!!globalThis.FulltextLocale?.en;
    const fields=[
      [v.readPages,"回读译文页","Printed pages checked"],
      [v.joined,"核对拼接段落","Joined passages checked"],
      [v.scripts,"核对上下标位置","Script positions checked"],
      [v.notation,"核对科学符号","Scientific symbols checked"],
      [v.inkLines,"核对译文背景的行数","Lines checked for stray strokes"],
      [v.links,"核对译文链接位置","Printed links checked"],
      [v.recovered,"并回原段的短行","Rejoined short lines"],
      [v.citationGroups,"已分隔引文上标的段落","Passages with citation separators restored"],
      [v.repairs,"本地修正","Local repairs"],
      [v.reprints,"重排后通过的页数","Pages verified on retry"],
      [v.unread,"未回读页数","Pages not verified"]
    ];
    const parts=fields.filter(([n])=>n>0).map(([n,zh,english])=>(en?english:zh)+" "+n);
    return parts.length ? parts.join(" · ")+(en?".":"。") : "";
  }
  // A bounded structural log for the local review panel. Do not include
  // text, image coordinates returned by an external service, model IDs,
  // URLs or service errors. Only known decision classes and counts.
  function decisions(quality,flow,displayStats){
    const records=[];
    const en=!!globalThis.FulltextLocale?.en;
    const report=(z,e,n)=>{
      if(Number.isSafeInteger(n)&&n>0)records.push({name:en?e:z,n});
    };
    const s=quality.scientific||{},v=quality.vision;
    report("原样保护的行内片段","Inline spans kept verbatim",s.protect);
    report("保留排印并送译的行内片段","Inline style retained during translation",s.format);
    report("索引或上下标","Indexed quantities",s.reasons?.index);
    report("按原符号保留的表达式","Expressions preserved by notation",s.reasons?.notation);
    report("星号后剥离的正文单词","Prose separated from trailing stars",s.terminalStar);
    report("有未决结构的行内片段","Inline spans with unresolved structure",s.unresolved);
    report("切点落在字形或标记内部","Candidates inside glyphs or tags",s.boundary);
    report("分段文字不守恒，已回退","Partitions rejected for changed text",s.partitionMismatch);
    if(v){
      report("提交的页面缩略图","Page thumbnails sent",v.submitted);
      report("视觉定位后转本地处理的页数","Pages using local fallback",v.fallback);
      report("原页确认的视觉区域","Visually proposed regions with source support",v.verified);
      report("用印刷式号定位的公式","Displays aligned to a printed number",v.anchored);
      report("视觉和原文共同支持的行内片段","Inline spans with visual and source support",s.alignedVision);
      report("视觉框未对齐原文字形","Visual candidates without a glyph match",s.unaligned);
      report("视觉框与文字或原有公式冲突","Visual candidates conflicting with words or math",(s.conflict||0)+(s.visionBoundary||0));
      report("未找到相符式号或字形","Rejected equation anchors",v.invalid?.anchor);
      report("超出页面边界的坐标","Out-of-range coordinates",v.invalid?.range);
      report("当前模型输出格式无效的页数","Malformed visual responses",v.reasons?.format);
    }
    report("已输出的独立公式","Display equations written",displayStats?.written);
    report("保留原貌的独立公式候选","Display candidates kept in source form",displayStats?.kept);
    report("被否决的读数存在结构或符号冲突","Candidates rejected for notation or structure",displayStats?.conflict);
    report("被否决的读数缺少证据","Candidates lacking independent evidence",displayStats?.evidence);
    report("被否决的区域与其他内容相交","Rejected regions overlapping other ink",displayStats?.overlap);
    report("未能安全放入原位的读数","Candidates failing placement checks",displayStats?.placement);
    report("复核的跨框接缝","Cross-frame joins checked",flow.groups?.reduce((n,g)=>n+(g.distribution?.joins?.length||0),0));
    report("使用应急字号重排的跨框段落","Multi-frame paragraphs using compact type",
      flow.groups?.filter(g=>g.distribution?.emergency).length);
    report("已拒绝的接缝候选","Rejected paragraph joins",flow.decisions?.filter(d=>d.selected===false).length);
    return records;
  }
  function collectDisplayStats(stats,bands,checks){
    const inc=name=>stats[name]=(stats[name]||0)+1;
    for(const check of checks)inc(check.ok?"written":"kept");
    for(const b of bands||[])for(const {reason}of b.rejections||[]){
      if(/^(?:structure-conflict|attachment|symbols|missing-.+|content-ratio|invalid-latex)$/u.test(reason))inc("conflict");
      else if(/^(?:foreign-ink|mixed-region|overlap|unsafe-region)$/u.test(reason))inc("overlap");
      else if(reason==="placement")inc("placement");
      else inc("evidence");
    }
  }
  function remember(name,stats,records,verification,details) {
    // Bound both memory and UI work. Prioritize outstanding questions.
    records.sort((a,b)=>Number(!!b.issues.length)-Number(!!a.issues.length)||a.page-b.page||a.block-b.block);
    const report=[summary(stats).trim(),verificationSummary(verification)].filter(Boolean).join(" ");
    history.unshift({name:name.slice(0,140),time:new Date().toLocaleTimeString(),summary:report||"未发现需要提示的项目。",
      diagnostics:details,items:records.slice(0,120),more:Math.max(0,records.length-120)});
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
        let final=correctChloride(meta,local.text), status="";
        if(final!==local.text){
          edits.push("依据同文溶液名称核对氯元素符号");
          status=globalThis.FulltextLocale?.en ?
            "Source "+meta.mixedSalt+" was rendered as "+meta.chloride+" in the translation. Verify the reagent in the source." :
            "原稿为 "+meta.mixedSalt+"，译文按同文中的溶液名称写作 "+meta.chloride+"。请核对试剂名称。";
        }
        let issues=FulltextProof.inspect(source,final,meta);
        stats.checked++;
        const conflict=issues.some(c=>c==="source" || c==="sourceTrend" || c==="sourceRatio" || c==="bond" || c==="valueOrder" || c==="coefficient");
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
    const formulaIssues={
      "source-open-square":"原稿中有左方括号，未找到对应的右方括号",
      "source-open-round":"原稿中有左圆括号，未找到对应的右圆括号",
      "no-reading":"未能取得可核对的公式文本",
      "invalid-latex":"公式括号或排版指令不完整",
      "no-witness":"图片中的公式缺少第二次识别确认",
      "missing-percent":"公式可能缺少变量、运算符或数值",
      "missing-relation":"公式可能缺少变量、运算符或数值",
      "missing-variables":"公式可能缺少变量、运算符或数值",
      "content-ratio":"公式可能缺少变量、运算符或数值",
      "glyph-mismatch":"符号或上下标位置与原稿不一致",
      "clipped":"公式边界或字符间隙需要核对",
      "partial":"公式边界或字符间隙需要核对",
      "glyph-gap":"公式边界或字符间隙需要核对",
      "foreign-ink":"公式区域与邻近文字交叠",
      "mixed-region":"公式区域与邻近文字交叠",
      "near-text":"公式区域与邻近文字交叠",
      "ambiguous-index":"上下标对应的字符不明确",
      "complex":"分式、根号或多行结构未能核实",
      "structure-conflict":"分式、根号或多行结构未能核实",
      "placement":"公式未能安全放入原位置"
    };
    const displayStats={};
    function displays(page,checks,bands) {
      collectDisplayStats(displayStats,bands,checks);
      for(const [i,c] of checks.entries()) {
        const note=c.ok && chargeNote(c.printed);
        if(c.ok && !note && !c.review)continue;
        const issues=note ? ["原文电荷符号不一致"] :
          [...new Set((c.reasons||[]).map(r=>formulaIssues[r]).filter(Boolean))];
        if(!issues.length)issues.push("未能确认完整识别");
        (stats.displays??=[]).push(page);
        records.push({page,end:page,block:i+1,display:true,role:"独立公式"+(c.label?" "+c.label:""),
          source:c.position,issues,edits:[],
          status:note || (c.reasons?.some(r=>r.startsWith("source-open-")) ?
            "已按原稿保留公式，未补写括号。请在引用前核对原文。" :
            c.review && !c.ok ? "已保留原稿中的公式，请对照原文核对。" :
            "请对照原稿核对该处的上下标、符号及可复制性。")});
      }
    }
    function layout(page,block,key,source,resolved=false){
      const reasons={sourceSign:"原文两处的数值大小相同，正负号不同",
        sourceComposition:"同一成分在原文中有一处下标多一位小数，已保留原值",
        sourceDash:"原式等号后的行末短横可能是断行符，请核对负号与下标",
        orphan:"短行可能没有并入正文",value:"数值或符号未能核实",heading:"小标题的加粗范围未能核实",
        glyph:"字符编码不明确，请对照原稿字形",notation:"科学符号可能遗漏或变化，请对照原稿",
        residual:"译文背景可能留有原文短横线，请核对公式或上下标",inkUnread:"未完成译文背景检查",
        placement:"译文未完整放入原区域",echo:"正文仍为英文",printed:"打印文本与排版内容不符",
        unread:"未完成打印回读",seam:"跨栏或跨页内容不完整，已保留原文",uncovered:"正文行未进入翻译区域",
        references:"参考文献区可能包含正文",scripts:"打印后上下标的位置或字号异常",
        title:"标题中间有一行未送译，请与原文核对",
        link:"未能确认译文链接的文字或点击位置",
        overlap:"打印后有两段文字可能重叠",ownership:"请核对公式或缩写的上下标归属"};
      if(!resolved)(stats.layout??=[]).push(page);
      const accepted=key==="reprinted" ? "局部重排后整页回读通过。" :
        key==="ownership" ? "已对照原文修正上下标或引文的归属。" : "已将短行并回原段并核对译文。";
      const review=key==="sourceSign" ? "请对照两处实验条件，确认引用时应采用的符号。" : "请在原文页的相应位置核对译文。";
      records.push({page,end:page,block,display:true,role:key==="sourceSign" || key==="sourceComposition" || key==="sourceDash" ? "原文数值核对" : "版面核对",source,
        issues:resolved?[]:[reasons[key]],edits:[],status:resolved?accepted:review});
    }
    return {page,displays,layout,finish:()=>remember(doc.name,stats,records,quality.verification,decisions(quality,flow,displayStats))};
  }
  return {begin,summary,ui:{history:()=>history.slice(),clear:()=>{history.length=0;}},
    _test:{decisions,collectDisplayStats,documentMeta,splitForRepair,candidate,eligibleSource,prioritySlots,sameDraft}};
})();
