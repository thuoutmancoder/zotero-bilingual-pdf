/* global FulltextRecognition, FulltextText */
"use strict";

// Map the local parser's detections to unrotated page coordinates.
// The worker provides geometry and OCR evidence, never drawing instructions.
var FulltextAI = (() => {
  const area = r => Math.max(0,r[2]-r[0])*Math.max(0,r[3]-r[1]);
  const overlap = (a,b) => FulltextRecognition.intersection(a,b);
  const isBody = r => /^(?:text|abstract|content|paragraph)$/.test(r?.role);
  const title = r => /^(?:title|doc_title|paragraph_title|section_title|heading)$/.test(r?.role);
  const math = r => /^(?:formula|formula_number|equation|isolate_formula|display_formula|interline_equation)$/.test(r?.role);
  const words = s => FulltextText.plain(s).toLowerCase().match(/[a-z]{3,}/g)||[];
  const boundedRows=(items,limit)=>Array.isArray(items)?items.slice(0,limit):[];
  function regions(items,layout) {
    const {width:w,height:h}=layout;
    const result=[];
    for (const item of boundedRows(items,250)) {
      if(!item || typeof item!=="object")continue;
      const {box,role,score}=item;
      if (!Array.isArray(box)||box.length!==4||!box.every(v=>Number.isFinite(v)&&v>=0&&v<=1)||
          !Number.isFinite(score)||score<.38||score>1||typeof role!=="string") continue;
      const rect=[box[0]*w,box[1]*h,box[2]*w,box[3]*h];
      if (area(rect)<4) continue;
      result.push({role, score, rect});
    }
    return result;
  }

  // A locator can find a display whose extracted text is only a few
  // disconnected glyphs. Check its independent page geometry before any
  // formula parser runs. Never trust the locator to supply the symbols.
  function visualDisplay(layout,lines,match,v){
    const {rect:r}=v,refs=layout.capture?.references;
    if(v.score<.8 || r[3]-r[1]>Math.min(136,layout.height*.25) || r[2]-r[0]>.92*layout.width)return;
    const protectedLine=l=>l.identifier || l.ocr || l.keepInk || l.rotation || l.tableCell ||
      l.ruledCell || l.nomenclature || l.reference || refs?.has?.(l) || layout.refLines?.includes?.(l) ||
      /^(?:fig(?:ure)?\.?|table|scheme|plate)\s+(?:S?\d+|[IVX]+)/i.test(l.text) ||
      words(l.text).length>=3 || FulltextText.plain(l.text).length>92;
    if(match.some(protectedLine) || lines.some(l=>l.rect && overlap(r,l.rect)>.18*area(l.rect) &&
        !match.includes(l) && (protectedLine(l) || words(l.text).length)))return;
    const tag=lines.filter(l=>l.rect && !protectedLine(l) && l.size>3 &&
      l.rect[0]>r[0]+Math.min(.72*(r[2]-r[0]),l.size*6) &&
      l.rect[0]>=r[2]-3*l.size && l.rect[0]-r[0]<layout.width*.54 &&
      (l.rect[1]+l.rect[3])/2>=r[1]-l.size*.5 && (l.rect[1]+l.rect[3])/2<=r[3]+l.size*.8 &&
      globalThis.FulltextScience?.tagInfo?.(l.text)?.square===false);
    if(tag.length!==1)return;
    const payload=match.filter(l=>l!==tag[0]);
    if(!payload.length || payload.length>96 || payload.some(l=>l.rect[2]>tag[0].rect[0]+.5))return;
    const em=Math.max(tag[0].size,...payload.map(l=>l.size)),ink=layout.mathInk||{};
    const small=payload.filter(l=>l.size<.86*em && l.size>.35*em &&
      l.rect[2]-l.rect[0]<em*5 && words(l.text).length<2);
    const glyphs=payload.flatMap(l=>l.glyphBoxes||[]);
    const short=payload.filter(l=>l.rect[2]-l.rect[0]<=em*3.5 && FulltextText.plain(l.text).trim().length<=5);
    const tiered=(items,y,x,right)=>items.some(a=>items.some(b=>a!==b && y(b)-y(a)>.35*em &&
      y(b)-y(a)<2.45*em && Math.min(right(a),right(b))>Math.max(x(a),x(b))+.025*em));
    const stacked=tiered(short,l=>(l.rect[1]+l.rect[3])/2,l=>l.rect[0],l=>l.rect[2]) ||
      glyphs.length>=3 && glyphs.length<=120 && tiered(glyphs,g=>(g[2]+g[4])/2,g=>g[1],g=>g[3]);
    const rule=(ink.rules||[]).some(([left,y,right,w])=>left>=r[0]-.2 && right<=r[2]+.2 &&
      y>r[1] && y<r[3] && right-left>em*.8 && w>0 && w<em*.18 &&
      [1,-1].every(dir=>payload.some(l=>l.rect[0]<right && l.rect[2]>left &&
        dir*((l.rect[1]+l.rect[3])/2-y)>.2*em)));
    if(rule && stacked || stacked && small.length>=2 && short.length>=3 ||
        small.length>=3 && short.length>=5 && payload.some(l=>l.size>.9*em))
      return {proof:rule?"fraction":"indices",rows:payload.length};
  }

  // Reconcile optional visual localization with the original printed rows.
  // Text, links and executable content never enter through this channel.
  function attachVision(layout) {
    if(!layout)return;
    const {width:w,height:h}=layout;
    const lines=layout.capture?.lines || layout.lines || [],accepted=[];
    for(const v of boundedRows(layout.visionRegions,250)){
      const r=v?.rect,role=v?.role;
      if(v?.source!=="vision" || !/^(?:paragraph|caption|heading|formula|inline|table|figure)$/.test(role) ||
         !Array.isArray(r) || r.length!==4 || !r.every(Number.isFinite) || r[0]<0 || r[1]<0 ||
         r[2]>w || r[3]>h || area(r)<3 || !Number.isFinite(v.score) || v.score<.55 || v.score>1)continue;
      const match=lines.filter(l=>l?.rect && !l.rotation && !l.identifier && area(l.rect)>0 &&
        overlap(l.rect,r)>=(role==="inline" ? .54*Math.min(area(r),area(l.rect)):.72*area(l.rect)));
      if(!match.length)continue;
      // A printed equality can itself be an axis label or a table cell.
      // Keep the same exclusion zone for an already recognized equation
      // as for a new location suggested entirely by the visual detector.
      if((role==="formula" || role==="inline") && (match.some(l=>l.tableCell || l.ruledCell ||
          l.keepInk || l.nomenclature || l.reference || layout.capture?.references?.has?.(l) ||
          layout.refLines?.includes?.(l)) || (layout.regions||[]).some(q=>q.rect && q.source!=="vision" &&
          q.score>=.5 && /^(?:table|figure|chart|image|picture|reference|header|footer)$/i.test(q.role) &&
          overlap(r,q.rect)>.18*Math.min(area(r),area(q.rect)))))continue;
      if(role==="formula" && (layout.regions||[]).some(q=>q.rect && q.source!=="vision" &&
          q.score>=.5 && /^(?:footnote|caption)$/i.test(q.role) &&
          overlap(r,q.rect)>.18*Math.min(area(r),area(q.rect))))continue;
      const physical=role==="formula" && visualDisplay(layout,lines,match,v);
      if(role==="formula" && (!physical && !match.some(l=>l.equation || FulltextText.isEquation(l.text) ||
         FulltextText.compactDisplay?.(l.text,true) && /[=≈≤≥→∑√∫]/u.test(l.text)) ||
         match.some(l=>!l.equation && words(l.text).length>=4)))continue;
      if(role==="heading" && !match.some(l=>l.bold || l.printBold ||
         /^(?:\d+(?:\.\d+)*\.?\s+[A-Z]\p{L}*|abstract|introduction|conclusions?|references)\b/iu.test(FulltextText.plain(l.text))))continue;
      if(role==="caption" && !match.some(l=>l.leadStyle?.role==="caption" ||
         /^(?:fig(?:ure)?\.?|table|scheme|plate)\s+(?:S?\d+|[IVX]+)[.:|]/i.test(FulltextText.plain(l.text))))continue;
      const item={role,source:"vision",rect:[...r],score:v.score,id:
        Number.isSafeInteger(v.id) || typeof v.id==="string" && /^[\w-]{1,64}$/.test(v.id)?v.id:accepted.length};
      if(physical)item.physical=physical;
      if(/^(?:start|middle|end|none)$/.test(v.continuation))item.continuation=v.continuation;
      if(accepted.some(q=>q.role===role && overlap(q.rect,r)>.96*Math.max(area(r),area(q.rect))))continue;
      accepted.push(item);
      for(const l of match){
        if(role==="paragraph" || role==="caption" || role==="heading"){
          if(!l.vision || l.vision.score<item.score)l.vision=item;
        }else if(physical)l.visionFormula=item;
        else if(role==="inline" && !l.equation)(l.inlineHints??=[]).push(item);
      }
    }
    layout.visionRegions=accepted;
    const prior=(layout.regions||[]).filter(x=>x.source!=="vision");
    // Artwork-only hypotheses cannot erase or classify native body text.
    layout.regions=prior.concat(accepted.filter(v=>isBody(v) || title(v) || math(v)));
    return accepted;
  }

  // A plot can repeat a ratio that is already typeset in the body or
  // caption. Treat the printed subscripts as the authority. In particular
  // never infer an operator or a missing element from an OCR guess.
  function printedRatios(layout) {
    const ratios=new Set(), {lines=[],references}=layout.capture||{};
    const ratio=/\b([A-Za-z])<sub>([A-Za-z0-9()]{1,18})<\/sub>\s*[/∕]\s*\1<sub>([A-Za-z0-9()]{1,18})<\/sub>/g;
    for(const l of lines) {
      if(l.identifier||l.ocr||references?.has(l))continue;
      for(const [s] of l.text.matchAll(ratio)){
        const text=FulltextText.plain(s).replace(/\s+/g,"").replace("∕","/");
        if(text.length>=8)ratios.add(text);
        if(ratios.size>=16)return ratios;
      }
    }
    return ratios;
  }

  function plotLabels(layout,rows) {
    const ratios=[...printedRatios(layout)];
    if(!ratios.length)return [];
    const result=[], lines=layout.capture.lines;
    const fold=s=>s.normalize("NFKC").replace(/\s/g,"").replace(/∕/g,"/")
      .replace(/(?<=\d)O(?=\(|$)/g,"0").replace(/(^|[(\/])P/g,"$1p");
    for(const row of rows) {
      if(!row.keepInk || row.conf<70 || row.text.length>75)continue;
      const text=row.text.normalize("NFKC").replace(/\s/g,"").replace(/∕/g,"/");
      if(!text.includes("/"))continue;
      const match=ratios.filter(s=>fold(text).includes(fold(s)));
      if(match.length!==1)continue;
      const canonical=match[0], pos=fold(text).indexOf(fold(canonical));
      if((pos && text[pos-1]!=="(") ||
          (/[A-Za-z0-9]/.test(text[pos+canonical.length]||"") && !canonical.endsWith(")")))continue;
      const [l,t,r,b]=row.rect, step=(r-l)/text.length;
      const rect=[l+step*pos,t,l+step*(pos+canonical.length),b];
      if(lines.some(o=>o.rect && overlap(o.rect,rect)>.1*area(rect)) ||
          result.some(o=>overlap(o.rect,rect)>.3*area(rect)))continue;
      result.push({rect,text:canonical});
      if(result.length>=32)break;
    }
    return result;
  }

  function needsStructure(layout,options) {
    if(options.mode==="native") return false;
    if(options.mode==="full" || FulltextRecognition.inspect(layout,options)) return true;
    const {lines=[],references}=layout.capture||{};
    // A ratio in a diagram caption can also be printed as a bitmap label.
    if(printedRatios(layout).size) return true;
    if(!options.verify) return false;
    // A caption with a chemical subscript alone doesn't require a second read.
    return lines.some(l=>!l.identifier&&!references?.has(l)&&
      ((l.equation&&/[=≈∝√∫]/.test(l.text)) || /[α-ωΑ-Ω][′″]<sub>|<sup>[’′']|10\s*<sup>[−-]\d+<\/sup>\s*[–—-]|sp<sup>[23]<\/sup>/.test(l.text)));
  }

  // Short display formulas can look like headings at the detector's 480px
  // resolution. Only supply a crop when the native fragments agree with
  // a separate equation number on their right, without intervening prose.
  function equationBoxes(layout) {
    const {width:w,height:h}=layout;
    const {lines=[],references}=layout.capture||{};
    const eqNumRE=/^\(\d{1,3}[a-z]?\)$/i;
    const numbers=[];
    const used=new Set();
    for(const l of lines){
      const pt=FulltextText.plain(l.text||"").trim();
      if(!references?.has(l) && l.rect[0]>w*.34 && eqNumRE.test(pt)){
        numbers.push(l);
        used.add(l);
      }
    }
    for(const first of lines){
      if(used.has(first) || references?.has(first) || first.rect[0]<=w*.34 || first.rect[2]-first.rect[0]>(first.size||9)*3) continue;
      const cluster=lines.filter(l=>!used.has(l)&&!references?.has(l)&&l.rect[0]>w*.34&&
        l.rect[2]-l.rect[0]<=(first.size||9)*3&&Math.abs(l.rect[1]-first.rect[1])<=(first.size||9)*.5&&
        Math.abs(l.rect[0]-first.rect[0])<=(first.size||9)*4);
      if(cluster.length>=2&&cluster.length<=4){
        let joined="";
        if(cluster.every(l=>Array.isArray(l.glyphBoxes)&&l.glyphBoxes.length)){
          joined=cluster.flatMap(l=>l.glyphBoxes).filter(g=>String(g[0]??"").trim())
            .sort((a,b)=>((a[1]+a[3])-(b[1]+b[3]))/2).map(g=>String(g[0]).trim()).join("");
        }
        if(!eqNumRE.test(joined)){
          const ord=[...cluster].sort((a,b)=>a.rect[0]-b.rect[0]);
          const p0=FulltextText.plain(ord[0].text||"").replace(/\s+/g,"");
          const p1=ord.length===2?FulltextText.plain(ord[1].text||"").replace(/\s+/g,""):"";
          joined=p0==="()"&&/^\d{1,3}[a-z]?$/i.test(p1)?`(${p1})`:ord.map(l=>FulltextText.plain(l.text||"").trim()).join("");
        }
        if(eqNumRE.test(joined)){
          cluster.forEach(l=>used.add(l));
          numbers.push({
            text:joined,
            rect:[Math.min(...cluster.map(l=>l.rect[0])),Math.min(...cluster.map(l=>l.rect[1])),
              Math.max(...cluster.map(l=>l.rect[2])),Math.max(...cluster.map(l=>l.rect[3]))]
          });
        }
      }
    }
    const proseLines=lines.filter(l=>!used.has(l)&&!references?.has(l)&&!l.equation&&words(l.text).length>=3);
    const leftColLines=proseLines.filter(l=>l.rect[2]<=w*.52);
    const rightColLines=proseLines.filter(l=>l.rect[0]>=w*.48);
    const isTwoCol=leftColLines.length>=2&&rightColLines.length>=2;
    const leftColX=leftColLines.length?Math.min(...leftColLines.map(l=>l.rect[0])):w*.05;
    const rightColX=rightColLines.length?Math.min(...rightColLines.map(l=>l.rect[0])):w*.5;
    const out=[];
    for(const number of numbers.slice(0,32)){
      const [x,t,,b]=number.rect, y=(t+b)/2, em=b-t;
      if(em<3||em>28)continue;
      const colMinX=isTwoCol&&x>=w*.55?w*.48:0;
      const group=lines.filter(l=>!used.has(l)&&!references?.has(l)&&
        (l.equation || words(l.text).length<=1)&&
        l.rect[2]<x && l.rect[0]>=colMinX && l.rect[0]>x-w*.92 && Math.abs((l.rect[1]+l.rect[3])/2-y)<em*2.2);
      if(!group.some(l=>/[=≈∝]/.test(l.text)))continue;
      let minX=Math.min(...group.map(l=>l.rect[0]));
      const minY=Math.min(...group.map(l=>l.rect[1]));
      const maxX=Math.max(...group.map(l=>l.rect[2]));
      const maxY=Math.max(...group.map(l=>l.rect[3]));
      const leftmost=group.reduce((best,l)=>l.rect[0]<best.rect[0]?l:best,group[0]);
      if(/^[=≈≃∝]/.test(FulltextText.plain(leftmost.text||"").trim())){
        const targetColX=isTwoCol&&x>=w*.55?rightColX:leftColX;
        if(minX>targetColX){
          minX=Math.max(targetColX,minX-Math.max(em*3.5,24));
        }
      }
      const rect=[minX-2,minY-1,maxX+2,maxY+1];
      if(rect[2]-rect[0]<em*2 || rect[3]-rect[1]>em*5.5 || lines.some(l=>!l.equation&&
          words(l.text).length>=3 && overlap(l.rect,rect)>.2*area(l.rect))) continue;
      out.push(rect.map((v,i)=>Math.round(100000*Math.min(1,Math.max(0,v/(i%2?h:w))))/100000));
    }
    return out;
  }

  function attachStructure(layout,parsed,stats) {
    // Only normalized coordinates and bounded plain strings cross this
    // boundary. The model's LaTeX is evidence for the original image region,
    // never HTML, executable content or a replacement for printed equations.
    const rectFor=box=>{
      if(!Array.isArray(box)||box.length!==4||!box.every(n=>Number.isFinite(n)&&n>=0&&n<=1)) return;
      const rect=box.map((n,i)=>n*(i%2?layout.height:layout.width));
      if(area(rect)>1) return rect;
    };
    const rows=[],formulas=[],order=[];
    for(const item of boundedRows(parsed?.order,240)){
      const rect=rectFor(item?.[0]);
      if(rect && typeof item[1]==="string" && /^[a-z_]{1,32}$/.test(item[1])) order.push({rect,role:item[1]});
    }
    for(const item of boundedRows(parsed?.formulas,60)){
      const rect=rectFor(item?.[0]), latex=item?.[1];
      if(!rect || typeof latex!=="string" || !latex.trim() || latex.length>2500) continue;
      if(formulas.some(f=>overlap(f,rect)>.85*Math.min(area(f),area(rect)))) continue;
      formulas.push(rect);
      // Recognition success does not imply that the layout score was 1.
      // Link to an existing detector window using coordinates, not order.
      const detection=layout.regions.find(r=>math(r) && overlap(r.rect,rect)>.90*Math.max(area(r.rect),area(rect)));
      const score=detection?.score;
      layout.regions.push({rect,role:"formula",source:"structure",score:score??.58,
        measuredScore:Number.isFinite(score),latex:latex.trim()});
    }
    for(const item of boundedRows(parsed?.rows,700)){
      const rect=rectFor(item?.[0]),conf=item?.[1],s=item?.[2];
      if(!rect||!Number.isFinite(conf)||conf<.40||conf>1||typeof s!=="string"||!s.trim()||
        s.length>800||/[\x00-\x1f\ufffd]|⟦ZFM|<\/?\s*[a-z]+[^>]*>/i.test(s))continue;
      if(formulas.some(f=>overlap(f,rect)>.33*area(rect)))continue;
      const text=FulltextRecognition.normalize(s);
      const paraID=order.findIndex(r=>overlap(r.rect,rect)>.66*area(rect));
      const region=regionFor({rect,size:rect[3]-rect[1]},layout.regions);
      const protectedRole=r=>r && (math(r) || /^(?:image|chart|table|reference|header|footer|number|seal)$/.test(r.role));
      const keepInk=!!(protectedRole(region)&&region.score>=.53 || protectedRole(order[paraID]));
      rows.push({text,rect,conf:conf*100,words:text.split(/\s+/).map(t=>({text:t,conf:conf*100})),
        size:Math.min(46,Math.max(4,(rect[3]-rect[1])*1.07)),paraID,ocr:true,keepInk,paragraphEnd:true,
        bold:false,italic:false,identifier:false,equation:FulltextText.isEquation(text)});
    }
    layout.figureLabels=plotLabels(layout,rows);
    layout.structure={rows,formulas};
    stats.ppPages++;stats.ppRows+=rows.length;stats.ppFormulas+=formulas.length;
  }

  // Layout OCR blanks formula rectangles before running its ordinary text
  // recognizer. On a scan a small oxide in a sentence may be classified as
  // a display and leave a hole. Re-read a two-line strip of the original
  // pixels, never the blanked image or an invisible text layer.
  function scanGaps(layout) {
    const {rows,formulas}=layout.structure||{};
    if(!rows?.length || !formulas?.length)return [];
    const cy=r=>(r[1]+r[3])/2, plans=[];
    const text=rows.filter(a=>!a.keepInk && !a.equation && a.conf>=68 &&
      !/[=@∫∑√→⇌|]/.test(a.text));
    const used=new Set();
    for(const box of formulas) {
      const [x,t,r,b]=box, em=b-t;
      if(em<4 || em>24 || r-x>Math.min(em*13,.33*layout.width) || r-x<.7*em ||
         !layout.regions.some(z=>isBody(z) && z.score>.5 && overlap(box,z.rect)>.42*area(box)))continue;
      const parts=text.filter(a=>{
        const [l,y,R,B]=a.rect;
        const gap=Math.max(x-R,l-r);
        return !used.has(a) && Math.abs(cy(a.rect)-cy(box))<em*.39 &&
          gap>-.5*em && gap<.92*em && B-y>em*.59 && B-y<1.65*em;
      }).sort((a,b)=>a.rect[0]-b.rect[0]);
      if(!parts.length || parts.length>2 || !parts.some(a=>words(a.text).length>=2) ||
        parts.length===2 && parts[0].paraID>=0 && parts[1].paraID>=0 && parts[0].paraID!==parts[1].paraID)continue;
      const merged=[Math.min(x,parts[0].rect[0]),Math.min(t,...parts.map(a=>a.rect[1])),
        Math.max(r,parts.at(-1).rect[2]),Math.max(b,...parts.map(a=>a.rect[3]))];
      if(rows.some(z=>!parts.includes(z) && overlap(z.rect,merged)>.36*area(z.rect)))continue;
      // Include a neighboring baseline so the detector sees full letters
      // even at a ragged edge. Keep the crop inside this column.
      const neighbor=text.filter(a=>{
        const dy=Math.abs(cy(a.rect)-cy(box));
        return dy>.75*em && dy<1.65*em && a.rect[0]<merged[2]-em*3 &&
          a.rect[2]>merged[0]+em*3 && words(a.text).length>=3 &&
          Math.abs(a.rect[0]-merged[0])<3.6*em;
      }).sort((a,b)=>Number(cy(a.rect)<t)-Number(cy(b.rect)<t))[0];
      if(!neighbor)continue;
      const y=cy(neighbor.rect), step=Math.abs(y-cy(box));
      const rect=[Math.max(0,merged[0]-em*.34),Math.max(0,Math.min(y,cy(box))-.55*step),
        Math.min(layout.width,merged[2]+em*.34),Math.min(layout.height,Math.max(y,cy(box))+.55*step)];
      plans.push({box,rect,merged,parts});
      parts.forEach(a=>used.add(a));
      if(plans.length===10)break;
    }
    return plans;
  }

  function fillGap(layout,plan,parsed) {
    const {box,rect,merged,parts}=plan;
    if(!parsed?.rows?.length || !parts.every(p=>layout.structure.rows.includes(p)))return false;
    const [x,y,r,b]=rect, fragment={width:r-x,height:b-y,regions:[]};
    attachStructure(fragment,parsed,{ppPages:0,ppRows:0,ppFormulas:0});
    // A zero mistaken for a letter in the conjunction "or" is an
    // unreliable anchor. Do not generalize 0/O substitutions to formulas.
    const key=t=>t.normalize("NFKC").replace(/\b0r\b/g,"or").toLowerCase().replace(/[^\p{L}0-9]/gu,"");
    // Only use these equivalences to compare two OCR readings. They do
    // not authorize replacing one chemical element or number with another.
    const compare=t=>key(t.replace(/(^|[\s(])x[-–](?=[A-Z][a-z]?[0-9₀-₉])/gu,"$1α-"))
      .replace(/(\d)[o0]z/g,"$1o3");
    const close=(a,b)=>{
      if(a===b)return true;
      let k=0;
      while(k<Math.min(a.length,b.length) && a[k]===b[k])k++;
      return a.slice(k+1)===b.slice(k+1) || a.slice(k+1)===b.slice(k) || a.slice(k)===b.slice(k+1);
    };
    const left=parts.find(a=>a.rect[0]<box[0]), right=parts.find(a=>a.rect[2]>box[2]);
    const candidates=fragment.structure.rows.filter(a=>{
      if(a.conf<86 || /[<>@∫∑√→⇌|]/.test(a.text))return false;
      const printed=a.rect.map((c,i)=>c+(i%2?y:x));
      if(overlap(printed,box)<area(box)*.57 || overlap(printed,merged)<area(merged)*.54 ||
         printed[3]-printed[1]>(merged[3]-merged[1])*1.55)return false;
      const value=key(a.text), start=key(left?.text||""), end=key(right?.text||"");
      const extra=value.length-start.length-end.length;
      // Require matching words in the same order on both sides and
      // fresh evidence in the gap. Never invent a formula from context.
      if(extra<1 || extra>(box[2]-box[0])/(box[3]-box[1])*4+4)return false;
      if(a.text.includes("=")){
        // For a linear equation require agreement between both local
        // engines, including the operator. E.g. an OCR "o" over a
        // variable may be a superscript circle in the formula reading.
        if(!left || !right || !value.startsWith(start) || !value.endsWith(end))return false;
        const printed=layout.regions.find(z=>z.rect===box && z.source==="structure")?.latex || "";
        const formula=printed.replace(/\\(?:mathbf|mathrm|mathit)\b/g,"").replace(/\\Delta\b/g,"Δ")
          .replace(/\^\{\\circ\}/g,"°").replace(/[{} \s]|\\[;,!]/g,"").replace(/[.,;]$/,"");
        const found=a.text.match(/[∆ΔA-Za-z]\w*[°º]?\s*=\s*[\dA-Za-z]+(?:\s*[+−-]\s*[\dA-Za-z]+){0,3}/);
        if(!found || !/^[ΔA-Za-z]\w*°?=[\dA-Za-z]+(?:[+−-][\dA-Za-z]+){0,3}$/.test(formula) ||
           formula.replace(/°/g,"o")!==found[0].replace(/\s/g,"").replace(/∆/g,"Δ").replace(/[º°]/g,"o"))return false;
        a.text=a.text.replace(found[0],formula);
        a.words=a.text.split(/\s+/).map(text=>({text,conf:a.conf}));
        return true;
      }
      if(a.equation)return false;
      if(!value.startsWith(start) || !value.endsWith(end)){
        const reading=compare(a.text);
        if(!left || !right || start.length+end.length<24 || a.conf<91 ||
           ![start.length-1,start.length,start.length+1].some(n=>close(reading.slice(0,n),compare(left.text))) ||
           ![end.length-1,end.length,end.length+1].some(n=>close(reading.slice(reading.length-n),compare(right.text))))return false;
        a.needsConfirmation=true;
      }
      return /[A-Zα-ωΑ-Ω]/u.test(a.text) && /[0-9₀-₉]/.test(a.text) &&
        /[a-zα-ω]/u.test(value.slice(start.length,value.length-end.length));
    });
    if(candidates.length!==1)return false;
    let hit=candidates[0];
    if(hit.needsConfirmation){
      if(!plan.previous){plan.previous=hit;return false;}
      if(compare(hit.text)!==compare(plan.previous.text))return false;
      const score=z=>z.conf-8*(z.text.match(/[0-9₀-₉]Oz\b/g)||[]).length-
        (left?.text.startsWith("α-") && !z.text.startsWith("α-") ? 12:0);
      if(score(plan.previous)>score(hit))hit=plan.previous;
    }
    let text=hit.text;
    // A re-read may restore the missing compound but misread the
    // adjacent phase prefix. Keep the original clear alpha at the
    // margin when the formula following it agrees in both readings.
    if(left?.text.startsWith("α-") && left.conf>=90 && /^x[-–]/.test(text) &&
        compare(text).startsWith(compare(left.text)))text="α-"+text.slice(2);
    const row={...parts[0],text,conf:hit.conf,rect:merged,
      words:text.split(/\s+/).map(text=>({text,conf:hit.conf})),
      size:1.07*(merged[3]-merged[1]),scanRecovered:true};
    layout.structure.rows=layout.structure.rows.filter(a=>!parts.includes(a)).concat(row);
    layout.structure.formulas=layout.structure.formulas.filter(f=>f!==box);
    layout.regions=layout.regions.filter(f=>!math(f) || overlap(f.rect,box)<area(f.rect)*.72);
    return true;
  }

  // Narrow Roman numerals and lowered digits blur at page resolution.
  // A changed label needs two independent crops of the printed line
  // and an unchanged surrounding text. Never renumber by page order.
  const romanCaption=/^([Tt]able|[Pp]late|[Ff]igure|TABLE|PLATE|FIGURE)\s+([IVX]{1,6})(?:\.\s*|:\s*|\s+)([A-Z][A-Za-z -]{5,})/;
  const oxideSlip=/(?<![\p{L}\d])([A-Z][a-z]?)(?:Oz\b|zO(?:[₁-₉1-9][A-Z]?)?\b)/gu;
  // A lowered numeral can be reported as a comma at the right edge
  // of an empirical formula. Limit the search to an unambiguous string
  // of chemical elements, before a word we can verify on the same row.
  function trailingIndex(text) {
    const found=[...text.matchAll(/(?<![\p{L}₀-₉0-9])((?:[A-Z][a-z]?[₁-₉1-9]?){1,5}(?:O|S|Se|Te|N|P|F|Cl|Br)),\s+([a-z]{4,})\b/gu)];
    if(found.length!==1 || !/[₁-₉]/.test(found[0][1]) ||
       !found[0][1].match(/[A-Z][a-z]?/g)?.every(FulltextText.isElementSymbol) ||
       /\b(?:variable|stoichiometr\w*|vacanc\w*|[xyz])\b/i.test(text))return;
    return found[0];
  }

  function scanLabels(layout){
    const plans=[];
    for(const row of layout.structure?.rows||[]){
      if(row.keepInk || row.equation || row.conf<82 || row.text.length<15)continue;
      const title=romanCaption.exec(row.text);
      const match=!title && [...row.text.matchAll(oxideSlip)];
      const lost=!title && trailingIndex(row.text);
      const ref=!title && /\b(Tab[lt]e)\s+([Il]{1,5})\b/.exec(row.text);
      const roman=ref && (ref[1]!=="Table" || ref[2].includes("l")) && ref;
      const keys=/^f[iIl]g(?:ure)?\b/i.test(row.text)&&!title&&row.text.normalize("NFKC");
      const logIndex=keys && (/\blog\s+(p[A-Z][a-z]?):\s+vs\.\s+log\s+(p[A-Z][a-z]?)[1-9]\b/.exec(keys) ||
        /\blog\s+(p[A-Z][a-z]?)[1-9]\s+vs\.\s+(?:log\s+)?(p[A-Z][a-z]?):(?=\s)/.exec(keys));
      const phase=!title && /\ba[-–]([A-Z][a-z]?)[1-9₁-₉]O[1-9₁-₉]\b/u.exec(row.text.normalize("NFKC"));
      const thin=!title && /^(?:f[iIl]g(?:ure)?|table|scheme)\b/i.test(row.text) &&
        /(?<![\p{L}\d])([A-Z][a-z])([A-Z])([₁-₉])(?![\p{L}\d])/u.exec(row.text);
      if(!title && !lost && !roman && !logIndex && !(phase && FulltextText.isElementSymbol(phase[1])) &&
          !(thin && FulltextText.isElementSymbol(thin[1]) && FulltextText.isElementSymbol(thin[2])) &&
          (match.length!==1 || !FulltextText.isElementSymbol(match[0][1]) ||
          /\b(?:variable|stoichiometr\w*|vacanc\w*|[xyz])\b/i.test(row.text)))continue;
      const [x,y,r,b]=row.rect, h=b-y;
      if(h<4 || h>27 || r-x<6*h)continue;
      const rect=[Math.max(0,x-.38*h),Math.max(0,y-.2*h),
        Math.min(layout.width,r+.38*h,x+(title?15:65)*h),Math.min(layout.height,b+.2*h)];
      const plan={row,rect,title,phase,thin,token:match?.[0],lost,roman,logIndex};
      const local=(point,left,above,below)=>[
        Math.max(0,x+Math.max(0,point/row.text.length-left)*(r-x)-.12*h), Math.max(0,y-h*above),
        Math.min(layout.width,r+.18*h),Math.min(layout.height,b+h*below)];
      if(lost){
        const u=lost.index/row.text.length;
        // Change both the cut and the context. Agreement at the same
        // resolution on the same crop does not count twice.
        const crop=(shift,above,below)=>[
          Math.max(0,x+(r-x)*Math.max(0,u-shift)-.11*h),Math.max(0,y-above*h),
          Math.min(layout.width,r+.22*h),Math.min(layout.height,b+below*h)];
        const boxes=[crop(1,.83,1),crop(.30,.09,.01),crop(.18,.36,.2),
          crop(.31,.09,.01),crop(.26,.12,.14)];
        // At 360 dpi, clipped rectangles with the same pixel bounds
        // provide the same evidence even if their coordinates differ.
        plan.crops=[...new Map(boxes.map(r=>[r.map(v=>Math.round(v*5)).join(),r])).values()];
        if(lost[1].match(/[A-Z]/g).length===2){
          const wide=(left,margin)=>[Math.max(0,x+left*(r-x)-.3*h),Math.max(0,y-margin*h),
            Math.min(layout.width,r+.35*h),Math.min(layout.height,b+margin*h)];
          const a=wide(0,.22),broad=wide(Math.max(0,u-.25),.23);
          plan.trials=[[360,a],[320,broad],[300,a],[400,broad],[360,broad],[300,local(lost.index,.21,.26,.24)]];
        }else plan.extra=[300,local(lost.index+lost[1].length-4,.21,.26,.24)];
      }else if(logIndex){
        plan.second=logIndex[0].endsWith(":");
        const position=row.text.indexOf(logIndex[plan.second?2:1]+":",logIndex.index);
        if(position<0 || !FulltextText.isElementSymbol(logIndex[1].slice(1)) ||
            !FulltextText.isElementSymbol(logIndex[2].slice(1)))continue;
        const nearby=local(position,.3,.2,.14),small=local(position,.35,.04,.02);
        plan.trials=[[320,nearby],[400,nearby],[400,small],[380,local(position,.45,.4,.24)]];
      }
      plans.push(plan);
      if(plans.length===4)break;
    }
    return plans;
  }

  function confirmLabel(plan,parsed){
    const {row,title,token,phase,thin,lost,roman,logIndex}=plan;
    if(!parsed?.rows?.length)return false;
    // A crop does not have a header, footer or table region of its
    // own. Keep the whole-page region decision and read only the
    // bounded plain transcript. No crop text is inserted wholesale.
    if(!Array.isArray(parsed.rows) || parsed.rows.length>8)return false;
    // Some scans lose the cross stroke in a lower-case e. Accept
    // that single confusion in a long anchor, never in the formula.
    const anchors=lost ? [lost[2]] : [];
    if(lost && /^e[a-z]{6,}$/.test(lost[2]))anchors.push("c"+lost[2].slice(1));
    const candidates=parsed.rows.filter(p=>Array.isArray(p) &&
      Array.isArray(p[0]) && p[0].length===4 && p[0].every(v=>Number.isFinite(v) && v>=0 && v<=1) &&
      Number.isFinite(p[1]) && p[1]>=.88 && p[1]<=1 && typeof p[2]==="string" && p[2].length<=800 &&
      !/[\x00-\x1f\ufffd<>⟦⟧]/.test(p[2]) && p[0][0]<.21 && p[0][2]-p[0][0]>.36 &&
      (lost ? p[0][3]-p[0][1]>.18 && p[0][1]<.66 && p[0][3]>.34 &&
        anchors.some(word=>p[2].includes(word)) : p[0][3]-p[0][1]>.33));
    if(candidates.length!==1)return false;
    const text=FulltextRecognition.normalize(candidates[0][2]);
    let update;
    if(lost){
      const marker=lost[1].normalize("NFKC");
      const other=text.normalize("NFKC");
      const first=other.indexOf(marker);
      if(first<0 || first!==other.lastIndexOf(marker))return false;
      const k=first+marker.length, digit=other[k];
      if(!/^[1-9]$/.test(digit) || !anchors.some(word=>other.slice(k+1).startsWith(" "+word) &&
          !/[a-z]/i.test(other[k+2+word.length]||"")))return false;
      if(marker.match(/[A-Z]/g).length===2 && text[k]!=="₀₁₂₃₄₅₆₇₈₉"[Number(digit)])return false;
      const end=lost.index+lost[1].length;
      update=row.text.slice(0,end)+"₀₁₂₃₄₅₆₇₈₉"[Number(digit)]+row.text.slice(end+1);
    }else if(logIndex){
      const m=plan.second ? /\blog\s+(p[A-Z][a-z]?)[1-9₁-₉]\s+vs\.\s+(?:log\s+)?(p[A-Z][a-z]?)([₁-₉])/u.exec(text) :
        /\blog\s+(p[A-Z][a-z]?)([₁-₉])\s+vs\.\s+log\s+(p[A-Z][a-z]?)/u.exec(text);
      if(!m || m[1]!==logIndex[1] || m[plan.second?2:3]!==logIndex[2])return false;
      const term=m[plan.second?2:1],start=row.text.indexOf(term+":",logIndex.index);
      if(start<0)return false;
      const i=start+term.length;
      update=row.text.slice(0,i)+m[plan.second?3:2]+row.text.slice(i+1);
    }else if(roman){
      // Roman I and lowercase l are indistinguishable in many scans.
      // Keep the count from the crop. Require two matching readings of
      // the same token, with the surrounding words on both sides.
      const source=row.text.normalize("NFKC"),crop=text.normalize("NFKC");
      const token=/\bTable\s+(I[Il]{0,2}|IV)\b/.exec(crop);
      if(!token || Math.abs(roman[2].length-token[1].length)>1)return false;
      const i=source.indexOf(roman[0]),j=token.index;
      if(i<0 || source.slice(Math.max(0,i-11),i)!==crop.slice(Math.max(0,j-11),j) ||
          source.slice(i+roman[0].length,i+roman[0].length+10)!==crop.slice(j+token[0].length,j+token[0].length+10))return false;
      update=row.text.replace(roman[0],"Table "+token[1].replace(/l/g,"I"));
    }else if(title){
      const m=romanCaption.exec(text);
      if(!m || m[1]!==title[1] || m[3].slice(0,6)!==title[3].slice(0,6))return false;
      if(m[2]===title[2])return true;
      if(!/^X{0,2}(?:IX|IV|V?I{0,3})$/.test(m[2]) ||
          Math.abs(m[2].length-title[2].length)>2)return false;
      update=row.text.replace(/^(\S+\s+)[IVX]+/,(_,label)=>label+m[2]);
    }else if(phase){
      // Recover a printed Greek letter only from the same compound
      // at the same location. Amorphous 'a-' is a legitimate prefix.
      const i=phase.index;
      const after=row.text.slice(0,i)+"α"+row.text.slice(i+1);
      if(!/^[a]$/.test(row.text[i]) ||
         after.normalize("NFKC").slice(0,i+phase[0].length+5)!==text.normalize("NFKC").slice(0,i+phase[0].length+5))return false;
      update=after;
    }else if(thin){
      // A caption can lose a tiny subscript. Both crops must show
      // that actual lowered digit and all its immediate neighbors.
      const i=thin.index+thin[1].length;
      if(!/[₁-₉]/.test(text[i]||""))return false;
      update=row.text.slice(0,i)+text[i]+row.text.slice(i);
      if(text.slice(Math.max(i-13,0),i+15).normalize("NFKC")!==
          update.slice(Math.max(i-13,0),i+15).normalize("NFKC"))return false;
    }else{
      if(!token)return false;
      const normal=s=>s.normalize("NFKC").replace(/[–—−]/g,"-").replace(/\s/g,"");
      const z=token.index+token[0].indexOf("z",token[1].length);
      const prefix=normal(row.text.slice(0,z)),suffix=normal(row.text.slice(z+1));
      const word=normal(text);
      if(!word.startsWith(prefix) || !word.slice(prefix.length+1).startsWith(suffix.slice(0,14)))return false;
      const n=word[prefix.length];
      if(!/^[1-9]$/.test(n))return false;
      const subscript="₀₁₂₃₄₅₆₇₈₉"[Number(n)];
      if(text.replace(/\s/g,"")[prefix.length]!==subscript && !/[₁-₉]/.test(token[0]))return false;
      update=row.text.slice(0,z)+subscript+row.text.slice(z+1);
    }
    if(!plan.candidate){plan.candidate=update;return false;}
    if(update!==plan.candidate){plan.conflict=true;return false;}
    if(plan.conflict)return false;
    row.text=update;
    row.words=update.split(/\s+/).map(text=>({text,conf:row.conf}));
    return true;
  }

  // A plot legend sometimes forms a small stack of English labels even when
  // the detector misses the chart. Reject repeated, narrow label groups.
  // Do this only for extra OCR blocks, never for the PDF's own paragraphs.
  function legend(block,pageWidth) {
    if (block.lines.length<2 || block.rect[2]-block.rect[0]>pageWidth*.20) return false;
    const labels=block.lines.map(l=>l.text.toLowerCase().replace(/^[\s+−–—-]+/g,"").trim());
    return labels.every(l=>l.length<36 && words(l).length<=4 && !/[.!?。]$/.test(l)) &&
      new Set(labels).size<=Math.floor(labels.length*.67);
  }

  function checkStructure(lines,rows,stats) {
    for(const line of lines){
      if(line.identifier||line.equation||!/<su[bp]>|[α-ω]/u.test(line.text))continue;
      const row=FulltextRecognition.align(line,rows);
      if(!row || row.keepInk || row.conf<78)continue;
      const normalize=s=>FulltextText.plain(s).replace(/\s/g,"").replace(/[−–]/g,"-");
      // Accept an exact second reading as confirmation, not a reason to
      // discard the original coordinates, Greek primes or script levels.
      if(normalize(line.text)===normalize(row.text)) stats.ppChecked++;
    }
  }

  function regionFor(line,regions) {
    const a=area(line.rect);
    if (!a) return;
    let best,rank=0;
    for (const r of regions) {
      const [l,t,x,y]=r.rect;
      const pad=Math.min(2,line.size*.18);
      const cover=overlap(line.rect,[l-pad,t-pad,x+pad,y+pad])/a;
      if (cover<.73 || r.score<.48 && cover<.90) continue;
      const score=cover+.2*r.score+.08*a/Math.max(area(r.rect),a)+
        (r.source==="vision" && r.score>=.78 && cover>=.85 && !line.equation ? .055:0);
      if (score>rank) { best=r;rank=score; }
    }
    return best;
  }

  function mark(lines,regions,stats) {
    if (!regions?.length) return false;
    let changed=lines.some(l=>l.vision || /^(?:nomenclature|notation|list of (?:symbols|abbreviations))\b/iu.test(l.text));
    for (const line of lines) {
      const region=line.visionFormula && regions.includes(line.visionFormula)?line.visionFormula:regionFor(line,regions);
      if (!region || line.identifier) continue;
      if (math(region) && region.score>=.58 && words(line.text).length<4 &&
          (line.equation || line.ocr || line.visionFormula===region && region.physical ||
          FulltextText.compactDisplay?.(line.text,true) ||
          /[=±≈∑√∫∏δεμωαβγπλσ×<>]/u.test(FulltextText.plain(line.text)) &&
          (FulltextText.isEquation(line.text) || !words(line.text).length))) {
        if (!line.equation) changed=true;
        line.equation=true;
        stats.protected++;
      } else if (isBody(region)||title(region)) {
        line.ai=region;
        changed=true;
        stats.matched++;
      } else if (line.ocr && region.score>=.62 &&
          /^(?:image|chart|picture|figure|seal|table|reference|footer|header|formula|equation|page_number)$/.test(region.role)) {
        line.keepInk=true;
      }
    }
    return changed;
  }

  function boundary(a,b) {
    if (!a.ai || !b.ai || a.ai===b.ai || Math.min(a.ai.score,b.ai.score)<.55) return false;
    if (title(a.ai) || title(b.ai)) return true;
    // Comparing the bottom of a visual tile with the top of a native
    // paragraph is not evidence for two different paragraphs. Check if
    // that same local paragraph independently owns both lines. A real
    // end marker, indentation, short line or section change still wins.
    if((a.ai.source==="vision")!==(b.ai.source==="vision") && isBody(a.ai) && isBody(b.ai) &&
       a.rect && b.rect && !a.paragraphEnd && !a.bold && !b.bold && !a.italic && !b.italic){
      const local=a.ai.source==="vision"?b.ai:a.ai,em=a.size;
      if(local.score>=.68 && Math.abs(a.size-b.size)<.08*em &&
         b.rect[1]-a.rect[1]>.65*em && b.rect[1]-a.rect[3]<.65*em &&
         b.rect[0]-a.rect[0]<.32*em && a.rect[0]-b.rect[0]<2.8*em &&
         Math.abs(local.rect[2]-a.rect[2])<em && [a,b].every(l=>area(l.rect)>0 &&
           overlap(l.rect,local.rect)>=.76*area(l.rect)))return false;
    }
    // Do not break a running sentence merely because a detector tiled it.
    return /[.!?。！？:]\s*$/.test(a.text) && Math.abs(a.ai.rect[3]-b.ai.rect[1])<a.size*2.5;
  }

  // A figure may mix an image, paths and selectable labels. Translating
  // only the selectable pieces can cover the paths and leave its axes in
  // different languages. Require a compact cluster or a printed axis.
  // Detectors sometimes return a whole column as an image, so an image
  // box alone must never hide prose or a caption.
  // A model may stop at the axis line, or give the second panel a
  // lower score than the first. Verify a printed scale before treating
  // a short line outside a confident chart as part of its artwork.
  function printedScale(lines,[x,y,r,b]){
    const ticks=[],number=/^[+−-]?(?:\d+(?:\.\d+)?|\.\d+)$/u;
    for(const l of lines){
      if(!l?.rect || l.ocr || l.tableCell || l.identifier || l.rotation)continue;
      const [u,t,v,d]=l.rect;
      if(u<x-4 || t<y-4 || v>r+4 || d>b+4 || !(l.size>0))continue;
      const s=FulltextText.plain(l.text).trim().split(/\s+/);
      if(!s.every(w=>number.test(w)))continue;
      if(s.length>=4 && v-u>=l.size*7){
        const ids=s.map(w=>Number(w.replace("−","-")));
        if(ids.every((a,i)=>!i||a>ids[i-1]) || ids.every((a,i)=>!i||a<ids[i-1]))return true;
      }else if(s.length===1 && ticks.length<100)
        ticks.push([u,(u+v)/2,v,(t+d)/2,l.size,Number(s[0].replace("−","-"))]);
    }
    // Three different values, aligned through left, centre or right
    // and monotone in the transverse direction. A row of list numbers
    // without a chart label cannot by itself suppress prose.
    if(ticks.length<3)return false;
    for(const [i,base] of ticks.entries()){
      const em=base[4];
      for(const axis of [3,0,1,2]){
        const across=axis===3?1:3;
        const band=ticks.slice(i).filter(a=>Math.abs(a[axis]-base[axis])<em*.45 && Math.abs(a[4]-em)<em*.18)
          .sort((a,b)=>a[across]-b[across]);
        for(let j=2;j<band.length;j++){
          const a=band[j-2],b=band[j-1],c=band[j];
          if(b[across]-a[across]>em && c[across]-b[across]>em && (b[5]-a[5])*(c[5]-b[5])>0)return true;
        }
      }
    }
    return false;
  }

  // In a table drawn over a micrograph, the outermost point label
  // can sit just outside the detected image. Require a matching peer,
  // the same baseline and corresponding decimal cells underneath it.
  function edgeLegend(block,lines,rect) {
    const [x,y,r,b]=rect,[l,t,u,d]=block.rect,em=block.size;
    if(block.rotation || block.lines?.length!==1 || !(em>0) || t<y || d>b || l<x-5*em || u>r+5*em ||
       !(l<r && u>x) || u-l>em*10)return false;
    const name=FulltextText.plain(block.text).trim().match(/^([A-Za-z]{2,10})\s+([A-Z]|\d{1,2})$/u);
    if(!name)return false;
    const near=lines.filter(k=>k.rect && !k.identifier && !k.rotation && !k.ocr && Math.abs(k.size-em)<em*.18 &&
      k.rect[1]>=t-em*.35 && k.rect[3]<=Math.min(b+em,d+em*17));
    const peer=near.find(k=>Math.abs(k.rect[1]-t)<em*.35 && k.rect[0]>=x && k.rect[2]<=r &&
      (k.rect[2]<l-em || k.rect[0]>u+em) && Math.abs(k.rect[0]-l)<em*16 &&
      k.text.startsWith(name[1]+" ") && k.text!==name[0] && / (?:[A-Z]|\d{1,2})$/.test(k.text));
    if(!peer)return false;
    const columns=[l,peer.rect[0]];
    return columns.every(z=>{
      const heights=[];
      for(const k of near)if(k.rect[1]>d && k.glyphBoxes && /\d\.\d/.test(k.text) &&
          k.glyphBoxes.some(([c,a])=>/\d/.test(c) && Math.abs(a-z)<em*1.6) &&
          heights.every(h=>Math.abs(h-k.rect[1])>em))heights.push(k.rect[1]);
      return heights.length>=2;
    });
  }

  function keepPlotInk(layout) {
    const {width,height,blocks,regions}=layout;
    const retained=new Set(), repeated=new Map(), selectable=new Map();
    const caption=/^(?:fig(?:ure)?s?\.?|table|scheme|plate|algorithm)\s*(?:S?\d+|[IVX]+)\b/i;
    const panel=/^\([a-z]\)\s/i;
    const axis=/(?:\b(?:k?Hz|MHz|GHz|dB|Oe|emu|deg(?:ree)?s?|[km]?A\/m|a\.\s*u)\b|[([]\s*(?:Ω|T|K|°?C|％|%|[mμ]?H|mm|a\.\s*u\.?)\s*[)\]]|^temperature\s+T\s*\(.\)$)/i;
    const compact=b=>b.lines?.length && !b.lines.some(l=>!l || l.ai) && b.lines.every(l=>
      words(l.text).length<=6 && FulltextText.plain(l.text).length<=80) &&
      (b.lines.length<=2 || b.lines.every(l=>words(l.text).length<=3));
    for (const {role,rect,score} of regions) {
      if (!/^(?:image|figure|chart|picture)$/.test(role) || score<.5) continue;
      const fullPanel=area(rect)>width*height*.44;
      if(fullPanel && role!=="chart")continue;
      const [x,y,r,d]=rect;
      const padded=[x-4,y-4,r+4,d+4];
      const inside=blocks.filter(b=>area(b.rect)>0 && overlap(b.rect,padded)>.85*area(b.rect) &&
        !caption.test(b.text));
      if (inside.some(b=>!b.rotation && (!compact(b) && words(b.text).length>=7 ||
          words(b.text).length>=4 && /[.!?。！？]\s*$/.test(b.text)))) continue;
      const labels=inside.filter(b=>{
        const s=FulltextText.plain(b.text).trim();
        return compact(b) && !/[.!?。！？:]\s*$/.test(s) &&
          !/^(?:abstract|keywords?|introduction|conclusions?|results|acknowledg(?:e)?ments?|references|author contributions|additional information)\b/i.test(s) &&
          (b.rotation || b.rect[2]-b.rect[0]<width*.32 || panel.test(s));
      });
      const chart=labels.some(b=>b.rotation || axis.test(FulltextText.plain(b.text)));
      const cluster=labels.length>=2 && labels.some(a=>labels.some(b=>
        Math.abs(b.rect[0]-a.rect[0])>Math.max(a.size,b.size)*2.5 ||
        a!==b && panel.test(a.text) && panel.test(b.text)));
      // Require both axis evidence and a distributed set of compact
      // labels before accepting a chart that fills most of a page.
      if(fullPanel && (!chart || !cluster || labels.length<5 ||
         !labels.some(b=>b.rotation) && labels.filter(b=>axis.test(FulltextText.plain(b.text))).length<2))continue;
      for (const b of labels) {
        if (chart || cluster) retained.add(b);
        // Identical labels can occur once in each of several panels.
        const prev=repeated.get(b.text);
        if (prev && prev!==b && !overlap(prev.rect,b.rect)) {
          retained.add(prev);
          retained.add(b);
        }
        repeated.set(b.text,b);
      }
    }
    // Keep a verified plot scale even when the detector cropped the
    // title under its x-axis. Never let a faint image vote remove text.
    if(layout.lines?.length)for(const {role,rect,score} of regions){
      const chart=role==="chart";
      if(!chart && !/^(?:image|picture|figure)$/.test(role) ||
         !(score>=(chart ? .4 : .65)) || area(rect)>width*height*.48)continue;
      const [x,y,r,d]=rect;
      const nearby=blocks.filter(b=>!retained.has(b) && b.rect && compact(b) &&
        b.rect[1]>=y-4 && b.rect[3]<=d+Math.min(11,b.size*1.5) &&
        b.rect[0]>=x-Math.min(16,b.size*5) && b.rect[2]<=r+Math.min(16,b.size*5) &&
        !caption.test(b.text) && !b.lines.some(l=>l.identifier||l.ocr||l.equation) &&
        !/[!?。！？:]\s*$/.test(b.text));
      // Abbreviated axis titles can be too short to become translation
      // blocks. Keep their original glyphs only beside a verified scale.
      const short=chart ? layout.lines.filter(l=>l.rect && !l.ocr && !l.rotation && !l.ai &&
        !l.identifier && !l.equation && !l.tableCell && l.glyphBoxes?.length &&
        l.rect[0]>=x-3 && l.rect[2]<=r+3 && l.rect[1]>d-l.size*3 && l.rect[3]<=d+l.size*1.4 &&
        axis.test(l.text) && /^[A-Za-z][A-Za-z .-]{0,31}\s*[([][\p{L}°/%.Ωμ]{1,9}[)\]]$/u.test(l.text)) : [];
      if(!nearby.length && !short.length)continue;
      if(!chart){
        for(const item of nearby)if(edgeLegend(item,layout.lines,rect))retained.add(item);
        continue;
      }
      if(!printedScale(layout.lines,rect))continue;
      for(const line of short)selectable.set(line,undefined);
      for(const item of nearby){
        const s=FulltextText.plain(item.text).trim();
        if(s.length>64 || /[.;]$/.test(s) || panel.test(s))continue;
        const [l,t,q,v]=item.rect;
        const axisTitle=(item.rotation || axis.test(s) || /^(?:time|temperature)\s*[/∕]/i.test(s)) &&
          l>=x-6 && q<=r+6 && words(s).length<=6;
        const keys=item.lines.map(k=>FulltextText.plain(k.text).match(/^([a-z]{2,10})\s+([a-z]|\d{1,2})$/iu));
        const legend=keys.length>=2 && keys.every(k=>k && k[1]===keys[0][1]) &&
          new Set(keys.map(k=>k[2])).size===keys.length && l>=x && q<=r && v<d;
        const below=t>=d-item.size*.7 && Math.abs(l+q-x-r)<(r-x)*.27 &&
          v<=d+item.size*1.35 && q-l<(r-x)*.7 && item.lines.length===1 &&
          /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2}$/u.test(s) &&
          layout.lines.some(line=>line!==item.lines[0] && line.rect &&
            Math.abs(line.rect[1]-t)<(d-y)*1.4 && line.text===s);
        if(axisTitle || legend || below)retained.add(item);
      }
    }
    // These original lines stay out of translation. Retain the local
    // frame before removing a vertical label from the list of blocks.
    if(retained.size)layout.blocks=blocks.filter(b=>!retained.has(b));
    for(const b of retained)for(const line of b.lines)
      if(!b.rotation || b.inlineFrame)selectable.set(line,b.inlineFrame);
    if(selectable.size)layout.plotText=Array.from(selectable,([line,local])=>({line,local}));
  }

  // Two side-by-side photographs can have labels on exactly the same
  // baseline. PDF text extraction can return one long line. A gap is not
  // sufficient: require a distinct detected image under each part and
  // agreement between the printed glyphs and every word to be split.
  function splitPanelLabels(layout) {
    const {lines,blocks,regions}=layout;
    if(!lines?.length || !blocks?.length)return;
    const panels=regions.filter(r=>/^(image|picture|figure)$/.test(r.role) && r.score>=.38 && area(r.rect)>0)
      .map(r=>r.rect);
    if(panels.length<2)return;
    const parts=new Map(),active=new Set(lines);
    for(const block of blocks){
      if(block.rotation || block.printBox || block.lines?.length!==1 || !block.box || block.leadStyle ||
         block.ai || block.firstIndent || block.keywordRow || block.inlineFrame)continue;
      const line=block.lines[0],em=block.size,boxes=line?.glyphBoxes;
      if(!line || !boxes?.length || !(em>0) || line.ai || line.identifier || line.equation || line.tableCell ||
         line.ocr || line.rotation || line.shadowOf || line.bitmapRects?.length || line.ruleRects?.length ||
         line.probes?.length || line.leadStyle || line.initialRect || line.mathExtOnly || line.text!==block.text ||
         line.text.length>192 || /[<>.!?;:。]|^(?:fig(?:ure)?|table|scheme|plate|eq)\b/iu.test(line.text) ||
         !active.has(line) || !boxes.some((g,i)=>i && g[1]-boxes[i-1][3]>=1.05*em))continue;
      const spans=[];
      let at=0,begin=0,start=0,prior;
      for(let i=0;i<boxes.length;i++){
        const g=boxes[i],from=at;
        while(at<line.text.length && /\s/u.test(line.text[at]))at++;
        if(!g[0] || !line.text.startsWith(g[0],at) || i && g[1]<boxes[i-1][1]){at=-1;break;}
        if(i && g[1]-boxes[i-1][3]>=1.05*em){
          if(at===from){at=-1;break;}
          spans.push([start,i,begin,from]);
          start=i;begin=at;
        }
        at+=g[0].length;
      }
      if(at!==line.text.length || spans.length<1 || spans.length>4)continue;
      spans.push([start,boxes.length,begin,at]);
      const pieces=[];
      for(const [lo,hi,a,b]of spans){
        const text=line.text.slice(a,b).trim(),glyphBoxes=boxes.slice(lo,hi);
        const count=words(text).length;
        if(!count || count>6 ||
           /\b(the|and|or|was|were|are|is|which|that|where|because|while)\b/i.test(text) ||
           /[,−+\-=/]$/u.test(text))break;
        const left=glyphBoxes[0][1],right=glyphBoxes.at(-1)[3],top=line.rect[1],bottom=line.rect[3];
        const rect=[left,top,right,bottom];
        // Reject an enclosing parent figure, a caption outside the
        // picture, a tall text column, and overlapping detector twins.
        const panel=panels.filter(([x,t,r,d])=>r-x>=4*em && d-t>=3*em &&
          left>=x-.2*em && right<=r+.2*em && left-x<=2.5*em && r-right<=4*em &&
          top>=t && bottom<=d && Math.min(top-t,d-bottom)<2*em)
          .sort((a,b)=>area(a)-area(b))[0];
        if(!panel || prior && (panel[0]<prior[2]-.15*em ||
           Math.abs(panel[1]-prior[1])>em || Math.abs(panel[3]-prior[3])>em))break;
        const row={...line,text,rect,glyphBoxes,creditInk:glyphBoxes.map(g=>g[0]).join(""),
          paragraphEnd:true,noExpand:true};
        const box=[left,block.box[1],Math.min(right+em,block.box[2],panel[2]),block.box[3]];
        if(box[2]<right-.2*em)break;
        pieces.push({...block,text,rect,box,lines:[row],panelLabel:true});
        prior=panel;
      }
      if(pieces.length===spans.length)parts.set(line,pieces);
    }
    if(!parts.size)return;
    layout.lines=lines.flatMap(l=>parts.get(l)?.map(p=>p.lines[0])||[l]);
    layout.blocks=blocks.flatMap(b=>b.lines?.length===1 && parts.get(b.lines[0]) || [b]);
  }

  function finish(layout,stats) {
    if (!layout.regions?.length) return;
    keepPlotInk(layout);
    splitPanelLabels(layout);
    const assigned=new Set();
    for (const block of layout.blocks) {
      const region=block.lines[0]?.ai;
      if (!region || block.rotation || block.lines.some(line=>line.ai!==region)) continue;
      block.ai=region;
      assigned.add(region);
    }
    stats.paragraphs+=assigned.size;
    layout.aiArtwork=layout.regions.filter(r=>/^(?:image|figure|chart|table|picture)$/.test(r.role) &&
      r.score>=.53 && area(r.rect)>layout.width*layout.height*.035).map(r=>r.rect);
    // Equation placement happens after OCR and cross-page planning. Keep
    // geometry and local formula candidates, without retaining OCR payloads.
    layout.equationRegions=layout.regions.filter(r=>math(r) ||
      /^(?:image|figure|chart|table|picture|caption|reference|header|footer|page_number)$/.test(r.role))
      .map(({role,rect,latex,witness,score,measuredScore})=>({role,rect,latex,
        ...(witness ? {witness} : {}),
        ...(measuredScore!==false && Number.isFinite(score) ? {score} : {})}));
    delete layout.regions;
  }

  return {isBody, title, regions, attachVision, mark, boundary, finish,
    needsStructure,attachStructure,checkStructure,equationBoxes,legend,scanGaps,fillGap,
    scanLabels,confirmLabel};
})();
