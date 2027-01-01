/* global FulltextText */
"use strict";

// One logical paragraph can own several physical rectangles. Keep the printed
// lines intact. Evidence, ownership and translation results are document local.
var FulltextParagraphs = (() => {
  const plain = value => FulltextText.plain(value || "").trim();
  const clamp = n => Math.min(1,Math.max(0,n));
  const rounded = n => Math.round(n*1000)/1000;
  const body = role => /^(?:text|abstract|paragraph|content)$/.test(role);
  const title = role => /^(?:title|paragraph_title|doc_title|heading|section_title)$/.test(role);
  const index = f => [f.number,f.index];
  const key = f => f.number+":"+f.index;
  const width = r => r?.[2]-r?.[0];
  const sentenceEnd = s => /[.!?。！？][)"'”’\]]*$/u.test(s);

  // A model may label the short tail of a complete sentence as a heading.
  // The label alone is insufficient to override typographic evidence.
  function predicate(block) {
    if(!block || block.bold || block.italic || block.rotation || block.leadStyle ||
        block.lines?.length!==1 || block.lines[0]?.printBold)return false;
    const s=plain(block.text);
    return sentenceEnd(s) && /^(?:is|are|was|were|has|have|can|could|will|would|may|should|does|do)\s+\p{Ll}/u.test(s) &&
      (s.match(/\p{L}{2,}/gu)||[]).length>=5 && !/[=:]/u.test(s);
  }

  // A hanging numbered heading is sometimes split into separate PDF
  // paragraphs. The title region must fit the complete two- or three-line
  // run, including the final short line. Its font need not be bold.
  function hangingTitle(a,b,next) {
    const region=a?.ai,r=region?.rect,em=a?.size;
    if(region?.role!=="paragraph_title" || !r || !(region.score>=.5) || !a.paragraphEnd ||
       !(em>0) || a.equation || a.reference || a.tableCell || a.identifier || a.rotation ||
       Math.abs(a.rect[0]-r[0])>.6*em || Math.abs(a.rect[1]-r[1])>.7*em ||
       width(a.rect)<.78*width(r) || width(a.rect)<8*em)return false;
    const lead=plain(a.text);
    if(!/^\d{1,2}(?:\.\d{1,2}){0,4}\.?\s+\p{Lu}/u.test(lead) ||
       /[.!?:;]$/.test(lead) || (lead.match(/\p{L}{2,}/gu)||[]).length<3)return false;
    const indent=b.rect[0]-a.rect[0];
    if(indent<em*.5 || indent>em*2.6)return false;
    const run=b.paragraphEnd?[b]:[b,next];
    let prior=a;
    for(const line of run){
      if(!line || line.ai!==region || line.equation || line.identifier || line.tableCell ||
         line.rotation || line.reference || line.bold!==a.bold || line.italic!==a.italic ||
         !!line.printBold!==!!a.printBold || Math.abs(line.size/em-1)>.045 ||
         Math.abs(line.rect[0]-b.rect[0])>.35*em || line.rect[2]>r[2]+.55*em ||
         line.rect[1]-prior.rect[3]>.65*em || line.rect[1]-prior.rect[1]<.75*em)return false;
      const text=plain(line.text);
      if(!/^\p{L}[\p{L}\p{M}\p{N}\s,()‐‑–-]+$/u.test(text) ||
         /^(?:[IVX]+\b|abstract|references|bibliography|introduction|keywords?|acknowledg(?:e)?ments?)\b/i.test(text))return false;
      prior=line;
    }
    return prior.paragraphEnd && Math.abs(prior.rect[3]-r[3])<=.6*em &&
      width(prior.rect)<.78*width(a.rect);
  }

  function barrier(block) {
    if(!block)return "missing-block";
    if(block.rotation)return "rotation";
    if(block.identifier || block.keepInk || block.panelLabel || block.creditLine)return "retained";
    if(block.tableCell || block.reference || block.equation || block.isEquationBlock)return "protected";
    if(block.lines?.some(l=>l.identifier || l.keepInk || l.tableCell || l.ruledCell || l.equation && !l.proseTail ||
        l.reference || l.contentsEntry || l.nomenclature || l.nomenclatureDef))return "protected-line";
    return "";
  }

  // Estimate a manuscript's line advance from native rows on this page.
  // A single wide gap, a small detector tile, and a column of line numbers
  // are not paragraph evidence. This profile never relaxes normal layouts.
  function manuscript(lines,pageWidth,cells,refs,regions,rules){
    if(!(pageWidth>0) || lines.length<6)return;
    const open=l=>!!l && !l.ocr && !l.rotation && !l.identifier && !l.noExpand &&
      !l.equation && !l.tableCell && !l.ruledCell && !l.nomenclature && !l.contentsEntry &&
      !l.frameEquation && !l.keepInk && !l.reference && !l.panelLabel &&
      !cells.has(l) && !refs.has(l);
    const ordinary=l=>open(l) && !l.bold && !l.italic && (!l.ai || body(l.ai.role));
    const anchors=lines.filter(l=>ordinary(l) && width(l.rect)>=pageWidth*.43 && l.size>4 &&
      (plain(l.text).match(/\p{L}{2,}/gu)||[]).length>=4);
    if(anchors.length<5)return;
    const median=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)];
    const em=median(anchors.map(l=>l.size));
    const lane=anchors.filter(l=>Math.abs(l.size/em-1)<.06);
    if(lane.length<5)return;
    const captions=lane.every(l=>/^(?:fig(?:ure)?|table|scheme|plate)\.?\s*\d+[.:]/i.test(plain(l.text)));
    const x=median(lane.map(l=>l.rect[0]));
    const edges=lane.map(l=>l.rect[2]).sort((a,b)=>a-b);
    const right=edges[Math.floor(edges.length*(captions?.75:.5))];
    if(right-x<.52*pageWidth || lane.filter(l=>Math.abs(l.rect[0]-x)<.45*em &&
       Math.abs(l.rect[2]-right)<em).length<(captions?3:4))return;
    const aligned=l=>ordinary(l) && Math.abs(l.size/em-1)<.06 && l.rect[0]>=x-.45*em &&
       l.rect[0]<x+3.3*em && l.rect[2]<=right+em && width(l.rect)>em;
    const gaps=[];
    for(let i=1;i<lines.length;i++){
      const a=lines[i-1],b=lines[i];
      if(aligned(a) && aligned(b))gaps.push((b.rect[1]-a.rect[1])/em);
    }
    if(gaps.length<4)return;
    const advance=median(gaps);
    if(!(advance>=2.25 && advance<=3.6) ||
       gaps.filter(g=>Math.abs(g-advance)<.23).length<Math.max(4,gaps.length*.68))return;
    const label=s=>/^(?:\(?\d{1,3}[.)]\s+|[•●▪]|\[\d{1,3}\]\s+[A-Z]|(?:fig(?:ure)?|table|scheme|plate)\.?\s*\d+[.:]|abstract\b|key\s*words?\b)/i.test(s);
    const obstacles=(regions||[]).filter(r=>r.rect &&
      /^(?:table|figure|image|picture|chart|formula|reference|paragraph_title)$/.test(r.role)).map(r=>r.rect);
    function continues(a,b){
      if(!open(a) || !open(b) || Math.abs((b.rect[1]-a.rect[1])/em-advance)>.26 ||
          Math.abs(b.rect[0]-x)>.4*em || Math.abs(a.rect[2]-right)>em ||
          Math.abs(a.size/b.size-1)>.055 || a.bold!==b.bold || a.italic!==b.italic)return false;
      const top=a.rect[3],bottom=b.rect[1];
      if(obstacles.some(r=>r[0]<right && r[2]>x && r[1]<bottom && r[3]>top) ||
         rules?.some(([l,y,r])=>y>top && y<bottom && Math.min(right,r)-Math.max(x,l)>em*4))return false;
      const s=plain(a.text),t=plain(b.text);
      const range=!a.paragraphEnd && /\b\d+(?:\.\d+)?\s+to$/i.test(s) && /^\d{1,3}\.\s+\p{Lu}/u.test(t);
      if(!s || !t || label(t) && !range || /^(?:key\s*words?|index terms?)\b/i.test(s))return false;
      if(a.ai?.role==="doc_title" && a.bold && b.bold && !a.paragraphEnd &&
         (!b.ai || b.ai===a.ai) && !sentenceEnd(s) && /^\p{Ll}/u.test(t))return true;
      if(!aligned(a) || !aligned(b) || width(a.rect)<pageWidth*.4)return false;
      if(!a.paragraphEnd)return true;
      if(sentenceEnd(s) || /[:;]$/.test(s))return false;
      // Some writers reset the PDF paragraph at an inline math run.
      // Require continuation grammar or the same detected prose region.
      return /^\p{Ll}/u.test(t) && (a.ai && a.ai===b.ai || /[,‐-]$/.test(s) ||
        /(?:\b(?:a|an|the|by|of|for|from|on|and|or|in|to|with|at)|\([a-z]\))$/i.test(s) ||
        !!a.inlineStack);
    }
    return {x,right,em,advance,ordinary,continues};
  }

  function profile(block,role="body") {
    if(!block)return {role:"unplaced",confidence:1,barrier:"missing-block",votes:[]};
    const veto=barrier(block),votes=[];
    const add=(source,role,weight)=>{if(weight>0)votes.push({source,role,weight:rounded(clamp(weight))});};
    add("native",role,role==="body" ? .56:.83);
    if(veto)add("ink","retained",1);
    if(block.leadStyle?.role==="caption" || block.flowCaption)add("label","caption",.96);
    if(block.leadStyle?.role==="title")add("face","heading",.98);
    if(block.keywordRow)add("layout","keywords",.98);
    if(block.citationTail)add("citation","citation",.98);
    const vision=block.vision || block.lines?.[0]?.vision;
    if(vision && vision.score>=.7 && (block.vision || block.lines.every(l=>l.vision===vision))){
      if(vision.role==="paragraph" && role==="body")add("vision","body",vision.score);
      if(vision.role==="caption" && role==="caption")add("vision","caption",vision.score);
      if(vision.role==="heading" && role==="heading")add("vision","heading",vision.score);
    }
    const lines=block.lines||[];
    const first=lines[0]?.ai;
    // Never equate similarly numbered regions on different pages. Even if
    // their role agrees, distinct tiles do not prove common ownership.
    const regions=new Map();
    for(const line of lines)if(line.ai)regions.set(line.ai,(regions.get(line.ai)||0)+1);
    if(block.ai && !regions.size)regions.set(block.ai,lines.length||1);
    for(const [r,count]of regions){
      const kind=body(r.role)?"body":title(r.role)?"heading":undefined;
      if(kind)add("model",kind,.85*r.score*count/Math.max(1,lines.length));
    }
    if(predicate(block))add("predicate","body",.99);
    if(lines.length>=2 && !block.bold && plain(block.text).length>=100)add("line-run","body",.52);
    const ranks=new Map();
    for(const v of votes)ranks.set(v.role,1-(1-(ranks.get(v.role)||0))*(1-v.weight));
    const [winner,second]=[...ranks].sort((a,b)=>b[1]-a[1]);
    return {role:veto?"retained":winner[0],confidence:veto?1:rounded(winner[1]*(1-.28*(second?.[1]||0))),
      barrier:veto, votes,regionCount:regions.size,oneRegion:!!first && regions.size===1 && regions.get(first)===lines.length};
  }

  // Markup and ruling lines are hard constraints. PDF paragraph flags and
  // detector tiles are fallible. Aligned, unfinished runs can outvote either,
  // but no score can join a heading, a table cell or a new numbered entry.
  function lineBoundary(a,b,e) {
    if(!a || !b || e.blocked)return {join:false,confidence:1,reason:"barrier"};
    const left=plain(a.text),right=plain(b.text),em=b.size;
    const region=a.ai && b.ai, same=region && a.ai===b.ai;
    const sameBody=same && body(a.ai.role) && a.ai.score>=.72;
    const distinct=region && !same && Math.min(a.ai.score,b.ai.score)>=.55;
    const labelled=distinct && (title(a.ai.role)||title(b.ai.role));
    const open=!e.complete && !sentenceEnd(left);
    const aligned=(Math.abs(a.rect[0]-b.rect[0])<.5*em || !!e.firstLineIndent) && Math.abs(a.size/em-1)<.08 &&
      b.rect[1]>a.rect[1]+.62*em && b.rect[1]<a.rect[3]+.68*em;
    const continued=open && /^(?:\p{Ll}|\p{Script=Greek}|[−+±]?\d)/u.test(right);
    const conflictingHeading=labelled && !e.explicit && !continued;
    if(conflictingHeading)return {join:false,confidence:.94,reason:"heading"};
    const visual=a.vision && a.vision===b.vision && a.vision.role==="paragraph" && a.vision.score>=.78;
    // Pillar 2: Native typographic continuity on an unfinished body sentence
    // outranks a noisy detector box boundary when font, size, weight, leading
    // and margin all match and the line is not a short tail or new list/caption.
    const nativeContinuity=e.native && open && aligned && !e.short &&
      a.bold===b.bold && a.italic===b.italic && !a.noExpand && !b.noExpand &&
      !/^(?:[•●▪]|[(\[]?\d+[.)]\s|(?:fig(?:ure)?|table|scheme|plate)\.?\s*\d+[.:])/iu.test(right);
    const modelBreak=e.modelBreak && !nativeContinuity;
    const evidence=[e.native ? .64:.13,e.explicit ? .28:0,sameBody ? .15:0,continued ? .16:0,
      aligned ? .09:0,modelBreak ? -.35:0,e.complete && a.paragraphEnd ? -.18:0,visual ? .19:0];
    // Preserve independent hard boundaries even when a detector box spans
    // several paragraphs and an ordinary sentence starts in lower case.
    const rescue=(sameBody || visual) && aligned && continued && !e.indent && !e.short && !modelBreak &&
      !a.bold && !b.bold && !a.italic && !b.italic && !a.noExpand && !b.noExpand &&
      width(a.rect)>=em*13 && !/^(?:[•●▪]|[(\[]?\d+[.)]\s)/.test(right);
    const score=clamp(evidence.reduce((n,t)=>n+t,0));
    const join=e.explicit || e.native && !modelBreak || rescue && score>=.52;
    return {join,confidence:rounded(join?score:1-score),reason:join?
      (e.explicit?"printed":e.native?"native":"continuation"):(modelBreak?"region":"paragraph")};
  }

  const support={wrap:1,citation:.995,display:.965,reference:.95,front:.87,figure:.91,
    detector:.78,lane:.79,small:.71,columns:.74,pages:.75,short:.76,abbreviation:.94,
    credit:.94,tail:.92,adjacent:.86};
  function localize(fragments,pages) {
    for(const [i,row]of fragments.entries()) {
      const layout=pages[i]?.layout,regions=layout?.visionRegions;
      if(!Array.isArray(regions))continue;
      for(const {block:b}of row){
        if(!b?.rect || barrier(b))continue;
        const [x,y,r,h]=b.rect,area=(r-x)*(h-y);
        if(!(area>0))continue;
        let best,rank=0;
        for(const v of regions.slice(0,250)){
          if(v?.source!=="vision" || !Number.isFinite(v.score) || v.score<.68 || v.score>1 ||
             !Array.isArray(v.rect) || v.rect.length!==4 || !v.rect.every(Number.isFinite) ||
             !/^(?:paragraph|heading|caption)$/.test(v.role))continue;
          const [a,t,c,d]=v.rect;
          if(a<0 || t<0 || c>layout.width || d>layout.height || c-a>width(b.rect)*2.4)continue;
          const covered=Math.max(0,Math.min(r,c)-Math.max(a,x))*Math.max(0,Math.min(h,d)-Math.max(t,y))/area;
          const value=covered*v.score;
          if(covered>.78 && value>rank){rank=value;best=v;}
        }
        if(best)b.vision=best;
      }
    }
  }

  function graph(fragments,classify) {
    const rows=fragments.flat(),nodes=new Set(rows),edges=new Map();
    for(const f of rows)f.evidence=profile(f.block,classify?.(f.block));
    function propose(source){
      if(!Object.hasOwn(support,source))throw new Error("Unknown paragraph evidence.");
      return (left,right,kind,skippedPages=[],ai=false)=>{
        if(!nodes.has(left) || !nodes.has(right))throw new Error("Unowned paragraph endpoint.");
        const pair=key(left)+">"+key(right);
        let e=edges.get(pair);
        if(!e){
          e={left,right,kind,skippedPages,ai:false,sources:[],weight:0};
          edges.set(pair,e);
        }
        if(!e.sources.includes(source))e.sources.push(source);
        if(support[source]>e.weight){
          e.weight=support[source];e.kind=kind;e.skippedPages=skippedPages;
        }
        if(ai)e.ai=true;
      };
    }
    function rank(e){
      const {left:l,right:r,sources}=e;
      const a=l.block,b=r.block;
      const stop=reason=>{e.confidence=0;e.reason=reason;};
      if(l===r || r.number<l.number)return stop("direction");
      if(l.evidence.barrier || r.evidence.barrier)return stop(l.evidence.barrier||r.evidence.barrier);
      if(sources.includes("wrap") && (r.number!==l.number || r.index!==l.index+1))return stop("wrap-order");
      if(sources.includes("wrap") || sources.includes("citation")){
        e.confidence=e.weight;return;
      }
      const s=plain(l.text),t=plain(r.text);
      if((a.keywordRow || b.keywordRow) && e.kind!=="caption")return stop("keywords");
      if(r.evidence.role==="heading" && (b.bold || b.leadStyle?.role==="title") &&
          !sources.includes("reference"))return stop("heading");
      if(l.evidence.role==="citation" || r.evidence.role==="citation")return stop("citation");
      const correct=Number.isFinite(a.size/b.size) && Math.abs(a.size/b.size-1)<.045;
      const spelling=a.lines?.at(-1)?.dehyphenate || /[-‐‑\u00ad]$/u.test(s);
      const grammar=/^[\p{Ll}\p{Script=Han}]/u.test(t) && !sentenceEnd(s);
      const compatible=body(a.ai?.role) && body(b.ai?.role);
      const aligned=width(a.rect)>0 && Math.abs(width(a.rect)/width(b.rect)-1)<.08;
      const geometric=correct && aligned && a.italic===b.italic;
      const model=compatible ? .05*Math.min(a.ai.score||0,b.ai.score||0):0;
      const visual=geometric && (grammar || spelling) && a.vision?.role==="paragraph" &&
        b.vision?.role==="paragraph" && /^(?:start|middle)$/.test(a.vision.continuation) &&
        /^(?:middle|end)$/.test(b.vision.continuation) && Math.min(a.vision.score,b.vision.score)>=.75;
      const score=e.weight+.035*(sources.length-1)+(geometric ? .028:0)+(spelling ? .085:grammar ? .025:0)+
        model-(e.skippedPages.length ? .026:0)+(visual ? .115:0);
      if(visual)e.sources.push("vision");
      e.confidence=rounded(Math.min(.985,score));
    }
    function resolve(join){
      const proposals=[...edges.values()],next=new Map(),previous=new Map(),seams=[],decisions=[];
      for(const e of proposals)rank(e);
      // Collect all admissible edges first. Competing columns no longer win
      // because a recognizer happened to execute before another recognizer.
      const order=proposals.slice().sort((x,y)=>y.confidence-x.confidence ||
        y.sources.length-x.sources.length || x.left.number-y.left.number || x.left.index-y.left.index ||
        x.right.number-y.right.number || x.right.index-y.right.index);
      for(const e of order){
        const {left:l,right:r}=e;
        if(e.reason)continue;
        if(next.has(l) || previous.has(r)){e.reason="competition";continue;}
        for(let f=r;f;f=next.get(f))if(f===l){e.reason="cycle";break;}
        if(e.reason)continue;
        next.set(l,r);previous.set(r,l);
      }
      const joined=new Map();
      for(const e of proposals) {
        const {kind,left,right,ai,skippedPages,confidence,sources,reason}=e;
        const item={kind,from:index(left),to:index(right),...(ai?{ai:true}:{}),
          ...(skippedPages.length?{skippedPages}: {})};
        const entry={...item,confidence,sources:[...sources].sort(),selected:!reason,reason:reason||"chosen"};
        decisions.push(entry);
        if(reason)continue;
        joined.set(left,entry);
        if(!sources.includes("wrap"))seams.push(item);
      }
      const groups=[],owned=fragments.map(()=>[]),assigned=new Set();
      for(const f of rows){
        if(previous.has(f))continue;
        const parts=[],links=[];
        for(let p=f;p;p=next.get(p)){
          if(assigned.has(p))throw new Error("Duplicate paragraph fragment.");
          assigned.add(p);parts.push(p);
          if(joined.has(p))links.push(joined.get(p));
        }
        const confidence=links.reduce((n,s)=>Math.min(n,s.confidence),1);
        const group={id:groups.length,parts,text:join(parts),owner:f.number,role:f.evidence.role,
          confidence:rounded(Math.min(f.evidence.confidence,confidence)),seams:links};
        groups.push(group);owned[group.owner].push(group);
        for(const [part,p]of parts.entries()){
          p.group=group;p.part=part;
          if(part && p.definition)p.block.flowDefinition=true;
        }
      }
      if(assigned.size!==rows.length)throw new Error("Missing paragraph fragment.");
      return {fragments,groups,paragraphs:groups,owned,seams,decisions};
    }
    return {propose,resolve};
  }

  const sameRuns=(text,pieces)=>{
    // Comparing raw strings would miss a dropped script, and reject two
    // adjacent runs when their tags are correctly closed at a frame edge.
    const runs=value=>FulltextText.runs(value).flatMap(r=>Array.from(r.text,c=>[c,r.kind]));
    const want=runs(text),got=pieces.flatMap(runs);
    return got.length===want.length && got.every(([c,k],i)=>c===want[i][0] && k===want[i][1]);
  };

  // Extend the shared protected span set only for frame boundaries. A long
  // reference can wrap within a printed line but cannot lose its introducer
  // or be stranded on another page. Offsets in this module are code points.
  function protect(text,raw,offsets,blocked){
    const pattern=/(?:\[[0-9０-９][\d０-９,\s，、;；–—−-]{0,110}\]|(?:图|表|式|图表|图式|方案|[Ff]igs?\.?|[Tt]ables?|[Ee]qs?\.?)\s*[(（]?[Ss]?\d{1,5}(?:[a-z]|\s*[(（][a-z][)）])?[)）]?)/gu;
    for(const m of raw.matchAll(pattern)){
      const start=offsets.get(m.index),end=offsets.get(m.index+m[0].length);
      for(let i=start+1;i<end;i++)blocked.add(i);
      if(m[0][0]==="[" && start && !/[。！？.!?]\s*$/u.test(raw.slice(0,m.index)))blocked.add(start);
    }
    let at=0,prev="";
    for(const c of raw){
      if(at && (/^[\p{M}\u200d]/u.test(c) || prev==="\u200d" ||
          /[(（【\[“「《]$/u.test(prev) || /^[、。，；：！？）】\]”」》,;:?!]/u.test(c)))blocked.add(at);
      prev=c;at++;
    }
    return blocked;
  }

  // Width evidence from the actual font, including atomic expressions and
  // their scripts. A layout frame has an integral number of lines, not an
  // estimated share of the source language's character count.
  function frames(parts,result,offsets,typesetter,emergency){
    if(!typesetter?.measureParagraph || parts.length>32 || parts.length<2 ||
       parts.some(p=>!p.block || p.block.rotation || p.block.citationTail || !p.block.size ||
         p.block.keywordRow || p.block.beforeEquation || p.definition || p.block.bold ||
         p.block.leadStyle && p.block.leadStyle.role!=="lead"))return;
    const blocks=parts.map(p=>p.block),size=Math.min(...blocks.map(b=>b.size));
    if(blocks.some(b=>b.size>size*1.06))return;
    const measure=b=>{
      try{return typesetter.measureParagraph(b,result,size,b.leading);}
      catch(_){return null;}
    };
    const meter=measure(blocks[0]);
    if(!meter?.units?.length || meter.units.length>4096 || !(meter.advance>0))return;
    const positions=new Map([[0,0]]),breaks=new Map();
    let prior=0,advance=0;
    for(const u of meter.units){
      if(!Number.isFinite(u.width) || u.width<0 || u.start!==prior || !(u.end>u.start) || !offsets.has(u.end))return;
      advance+=u.width;
      const i=offsets.get(u.end);
      positions.set(i,advance);
      if(Number.isFinite(u.penalty))breaks.set(i,u.penalty);
      prior=u.end;
    }
    if(prior!==FulltextText.plain(result).length || !(advance>0))return;
    const frame=globalThis.FulltextLineBreaker?.frame;
    const boxes=blocks.map((b,i)=>{
      if(i===0)return meter;
      if(frame && (b.box||b.printBox))return frame(b,size,b.leading);
      return measure(b);
    });
    if(boxes.some(v=>!(v?.width>0 && v.height>0 && Number.isFinite(v.capacity) && v.capacity>=0)))return;
    const cap=boxes.map(v=>v.capacity);
    if(!cap.some(Boolean))return;
    const rows=boxes.map((b,i)=>{
      const lower=globalThis.FulltextLineBreaker?.minSize;
      const floor=emergency && lower ? lower(blocks[i].size,true) :
        b.minSize || lower?.(blocks[i].size) || blocks[i].size*.86;
      const low=frame && (blocks[i].box||blocks[i].printBox) ? frame(blocks[i],floor,blocks[i].leading):b;
      return {width:b.width,rows:b.rows,capacity:cap[i],indent:b.indent||0,minSize:floor,
        minRows:low.rows,minIndent:low.indent||0};
    });
    return {size,advance,positions,breaks,rows,units:meter.units};
  }

  // Return the longest prefix that fits each successive line without
  // splitting an atomic unit. This is only a proposal. The browser still
  // has to lay out every piece before a path is accepted.
  function reach(profile,row,start,factor){
    let i=start;
    const lines=factor<1?row.minRows:row.rows,indent=factor<1?row.minIndent:row.indent;
    for(let line=0;line<lines;line++){
      const budget=(row.width-(line===0?indent:0))/factor;
      const origin=profile.positions.get(i);
      let end=i;
      for(let j=profile.indices.get(i);j<profile.units.length;j++){
        const k=profile.ends[j];
        if(profile.positions.get(k)-origin>budget+.01)break;
        if(profile.breaks.has(k))end=k;
      }
      if(i===end)return i;
      i=end;
      if(i===profile.ends.at(-1))return i;
    }
    return i;
  }

  function continuous(group,result,guides,boundaries,fits,typesetter){
    const {parts}=group;
    if(!fits || !typesetter?.measureParagraph || !guides || guides.pins.size)return;
    const {offsets,stops,blocked}=guides,count=stops.at(-1),n=parts.length;
    const p=frames(parts,result,offsets,typesetter,fits.emergency===true);
    if(!p)return;
    const {positions,breaks,rows}=p;
    p.ends=[...positions.keys()].slice(1);p.indices=new Map([...positions.keys()].map((v,k)=>[v,k]));
    const sentence=new Set(stops),allowed=new Map();
    for(const c of boundaries.concat(stops.map(index=>({index,penalty:0})))){
      if(!positions.has(c.index) || blocked.has(c.index) && c.index>0 && c.index<count ||
          !breaks.has(c.index) && c.index>0 && c.index<count)continue;
      allowed.set(c.index,Math.max(c.penalty,breaks.get(c.index)||0));
    }
    if(!allowed.has(count))return;
    const ends=[...allowed.keys()].sort((a,b)=>a-b);
    const suffix=[...rows.map(v=>v.capacity),0];
    for(let i=n-1;i>=0;i--)suffix[i]+=suffix[i+1];
    // Use bounded best paths through successive frame edges. A single
    // overfull middle frame may require moving BOTH of its neighbours.
    const answer=new Map(),cache=new Map();
    const reachOf=(i,start,factor)=>{
      const k=i+":"+start+":"+factor;
      if(!cache.has(k))cache.set(k,reach(p,rows[i],start,factor));
      return cache.get(k);
    };
    function propose(all){
      let paths=[{cuts:[0],cost:0,broken:0}];
      for(let i=0;i<n;i++){
        const best=new Map();
        for(const path of paths){
          const from=path.cuts.at(-1),a=positions.get(from);
          const expect=(p.advance-a)*rows[i].capacity/Math.max(1,suffix[i]);
          const full=reachOf(i,from,1),low=reachOf(i,from,rows[i].minSize/p.size);
          const options=i===n-1?[count]:all?ends:stops;
          for(const end of options){
            if(end<from || !allowed.has(end))continue;
            const used=positions.get(end)-a,rate=used/Math.max(1,rows[i].capacity);
            const split=Number(!sentence.has(end) && end!==from);
            const distance=Math.abs(used-expect)/Math.max(p.size*4,rows[i].width);
            const over=end>low ? 22+Math.max(0,rate-1)*10 : end>full ? 3+Math.max(0,rate-1)*4:0;
            const empty=from===end && rows[i].capacity>0?3:0;
            const cost=path.cost+distance+over+empty+split*(6+allowed.get(end));
            const step={cost,broken:path.broken+split,cuts:[...path.cuts,end]};
            const prior=best.get(end);
            if(!prior || prior.cost>cost)best.set(end,step);
            if(i===n-1)answer.set(step.cuts.join(":"),step);
          }
        }
        paths=[...best.values()].sort((a,b)=>a.cost-b.cost || a.broken-b.broken).slice(0,12);
        if(!paths.length)return;
      }
    }
    let tests=0;
    const max=Math.min(88,26+n*5);
    for(const partial of [false,true]){
      propose(partial);
      const ordered=[...answer.values()].sort((a,b)=>a.broken-b.broken || a.cost-b.cost);
      answer.clear();
      for(const {cuts,broken}of ordered){
        if(tests>=max || !partial && tests>=Math.ceil(max/2))break;
        const pieces=[];let valid=true;
        for(let i=0;i<n;i++){
          const value=FulltextText.slice(result,cuts[i],cuts[i+1]);pieces.push(value);
          if(value && (++tests>max || !fits(parts[i].block,value))){valid=false;break;}
        }
        if(!valid || !sameRuns(result,pieces))continue;
        group.capacity={strategy:broken?"phrase":"sentence",rows,tests,broken,cuts};
        return pieces;
      }
    }
  }

  function verify(group,result,pieces,fits,typesetter){
    const {parts}=group;
    if(parts.length!==pieces?.length)
      return group.distribution={intact:false,joins:[],boxes:[],ok:false,sharedSize:null};
    if(parts.length===1){
      const intact=pieces[0]===result || pieces[0]===parts[0].text;
      // Single-frame size is measured by normal typesetting, not a second
      // speculative browser pass over every paragraph in the document.
      return group.distribution={intact,joins:[],boxes:[{occupied:!!pieces[0],fit:null,scale:null}],
        ok:intact,sharedSize:null};
    }
    const echo=parts.length===pieces.length && pieces.every((s,i)=>s===parts[i].text);
    const citation=!!parts.at(-1).block?.citationTail && !!pieces.at(-1) && pieces.at(-1)===parts.at(-1).text &&
      sameRuns(result,pieces.slice(0,-1));
    const intact=echo || sameRuns(result,pieces) || citation;
    const raw=FulltextText.plain(result),offsets=new Map([[0,0]]);
    let cp=0,utf=0;
    for(const c of raw){utf+=c.length;offsets.set(utf,++cp);}
    const blocked=protect(result,raw,offsets,FulltextText.protectedCuts(result,raw));
    const boxes=parts.map(({block},i)=>{
      const value=pieces[i],retained=citation && i===parts.length-1;
      const scale=(!value || echo || retained)?1:block && fits?.(block,value);
      return {fit:!!scale,occupied:!!value,scale:typeof scale==="number"?scale:null,...(retained?{retained:true}:{})};
    });
    let end=0;
    const joins=parts.slice(0,-1).map((part,i)=>{
      end+=FulltextText.length(pieces[i]);
      const caption=parts.length===2 && i===0 && !!group.captionBoundary && pieces[0]===group.captionBoundary &&
        !!parts[1]?.block?.wrapContinuation;
      return {at:end,safe:echo || caption || !blocked.has(end),fit:boxes[i].fit && boxes[i+1].fit,
        ...(caption?{reason:"caption-label"}:{})};
    });
    const ok=intact && joins.every(j=>j.safe && j.fit);
    const emergency=fits?.emergency===true;
    const report={intact,boxes,joins,ok,sharedSize:null,
      ...(citation?{retainedCitation:true}:{}),...(emergency && ok?{emergency:true}:{})};
    group.distribution=report;
    for(const part of parts)if(part.block?.flowSize)delete part.block.flowSize;
    if(!ok || echo || !typesetter?.place || citation || boxes.some(v=>v.scale===null) ||
        parts.some(p=>!p.block || !p.block.size || p.block.rotation || p.block.leadStyle || p.block.beforeEquation ||
          p.block.bold || p.block.citationTail || p.definition))return report;
    const use=parts.flatMap((p,i)=>boxes[i].occupied?[i]:[]);
    if(use.length<2)return report;
    const sizes=use.map(i=>parts[i].block.size),common=Math.min(...use.map(i=>parts[i].block.size*boxes[i].scale));
    const minSize=globalThis.FulltextLineBreaker?.minSize || (s=>s*.86);
    if(Math.max(...sizes)>Math.min(...sizes)*1.06 || !sizes.every(n=>common+1e-6>=minSize(n,emergency)))return report;
    for(const i of use){
      let style;
      try{style=typesetter.place(parts[i].block,pieces[i],{size:common,minimum:common});}
      catch(_){return report;}
      const measured=Number(typeof style==="string" && style.match(/font-size:\s*([\d.]+)pt/)?.[1]);
      if(!(Math.abs(measured-common)<.002))return report;
    }
    for(const i of use)parts[i].block.flowSize=common;
    report.sharedSize=common;
    return report;
  }

  return {predicate,hangingTitle,manuscript,barrier,profile,lineBoundary,localize,graph,continuous,verify,protect};
})();
