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
  function regions(items,layout) {
    const {width:w,height:h}=layout;
    const result=[];
    for (const item of items.slice(0,250)) {
      const {box,role,score}=item;
      if (!Array.isArray(box)||box.length!==4||!box.every(v=>Number.isFinite(v)&&v>=0&&v<=1)||
          !Number.isFinite(score)||score<.38||score>1||typeof role!=="string") continue;
      const rect=[box[0]*w,box[1]*h,box[2]*w,box[3]*h];
      if (area(rect)<4) continue;
      result.push({role, score, rect});
    }
    return result;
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
    for(const item of (parsed.order||[]).slice(0,240)){
      const rect=rectFor(item?.[0]);
      if(rect && typeof item[1]==="string" && /^[a-z_]{1,32}$/.test(item[1])) order.push({rect,role:item[1]});
    }
    for(const item of (parsed.formulas||[]).slice(0,60)){
      const rect=rectFor(item?.[0]), latex=item?.[1];
      if(!rect || typeof latex!=="string" || !latex.trim() || latex.length>2500) continue;
      if(formulas.some(f=>overlap(f,rect)>.85*Math.min(area(f),area(rect)))) continue;
      formulas.push(rect);
      layout.regions.push({rect,role:"formula",source:"structure",score:1,latex:latex.trim()});
    }
    for(const item of parsed.rows.slice(0,700)){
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
      const score=cover+.2*r.score+.08*a/Math.max(area(r.rect),a);
      if (score>rank) { best=r;rank=score; }
    }
    return best;
  }

  function mark(lines,regions,stats) {
    if (!regions?.length) return false;
    let changed=false;
    for (const line of lines) {
      const region=regionFor(line,regions);
      if (!region || line.identifier) continue;
      if (math(region) && region.score>=.58 && words(line.text).length<4 &&
          (line.equation || /[=±≈∑√∫∏δεμωαβγπλσ×<>]/u.test(line.text) || line.ocr)) {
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
    // Do not break a running sentence merely because a detector tiled it.
    return /[.!?。！？:]\s*$/.test(a.text) && Math.abs(a.ai.rect[3]-b.ai.rect[1])<a.size*2.5;
  }

  // A figure may mix an image, paths and selectable labels. Translating
  // only the selectable pieces can cover the paths and leave its axes in
  // different languages. Require a compact cluster or a printed axis.
  // Detectors sometimes return a whole column as an image, so an image
  // box alone must never hide prose or a caption.
  function keepPlotInk(layout) {
    const {width,height,blocks,regions}=layout;
    const retained=new Set(), repeated=new Map();
    const caption=/^(?:fig(?:ure)?s?\.?|table|scheme|plate|algorithm)\s*(?:S?\d+|[IVX]+)\b/i;
    const panel=/^\([a-z]\)\s/i;
    const axis=/(?:\b(?:k?Hz|MHz|GHz|dB|Oe|emu|deg(?:ree)?s?|[km]?A\/m|a\.\s*u)\b|[([]\s*(?:Ω|T|K|°?C|％|%|[mμ]?H|mm|a\.\s*u\.?)\s*[)\]]|^temperature\s+T\s*\(.\)$)/i;
    const compact=b=>b.lines?.length && !b.lines.some(l=>l.ai) && b.lines.every(l=>
      words(l.text).length<=6 && FulltextText.plain(l.text).length<=80) &&
      (b.lines.length<=2 || b.lines.every(l=>words(l.text).length<=3));
    for (const {role,rect,score} of regions) {
      if (!/^(?:image|figure|chart|picture)$/.test(role) || score<.5 ||
          area(rect)>width*height*.44) continue;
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
    if (retained.size) layout.blocks=blocks.filter(b=>!retained.has(b));
  }

  function finish(layout,stats) {
    if (!layout.regions?.length) return;
    keepPlotInk(layout);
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
      .map(({role,rect,latex})=>({role,rect,latex}));
    delete layout.regions;
  }

  return {isBody, title, regions, mark, boundary, finish,
    needsStructure,attachStructure,checkStructure,equationBoxes,legend};
})();
