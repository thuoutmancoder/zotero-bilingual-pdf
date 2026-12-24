/* global FulltextText */
// OCR is evidence for a line of the PDF, never a replacement for its
// reading order, equation renderer or reference detector.
"use strict";

var FulltextRecognition = (() => {
  const bad = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\ue000-\uf8ff]|\(cid:\s*\d+\)/iu;
  const suspectLoss = /(?<![\d.−–+-])2\d{1,2}(?:\.\d+)?\s*dB\b/u;
  const words = s => s.match(/[a-zA-Z]{2,}/g) || [];
  const power = /\b(?:cm|mm|nm|m|g|kg|mol|L|s|K|Hz|Oe|emu)\s*<sup>2[123]<\/sup>/u;
  const hydrate = /[A-Z][a-z]?(?:<sub>\d+<\/sub>|\d+)\?\d*H(?:<sub>2<\/sub>|2)O/u;
  const equality = /\b[a-z]\s+5\s+[a-z]\s+5\s*[a-z]\b/u;
  const median = xs => xs.slice().sort((a,b)=>a-b)[Math.floor(xs.length/2)];
  const width = r => r[2]-r[0], height = r => r[3]-r[1];
  const intersection = (a,b) => Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0])) *
    Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
  const priority = t => bad.test(t) ? 3 : suspectLoss.test(t) ? 2 :
    power.test(t) || hydrate.test(t) || equality.test(t) || /\b[em]<sup>00?<\/sup>/u.test(t) ? 1 : 0;

  function probeAt(text,index) {
    const before=text.slice(0,index), after=text.slice(index);
    if (after[0]==="2") return (suspectLoss.test(text) && /^2\d{1,2}(?:\.\d+)?\s*dB\b/.test(after) &&
      !/[\d.−–+-]$/.test(before)) || (power.test(text) && /<sup>$/.test(before) && /^2[123]<\/sup>/.test(after));
    if (after[0]==="5") return equality.test(text) && /[a-z]\s+$/.test(before) && /^5\s*[a-z]/.test(after);
    return hydrate.test(text) && /^\?\d*H/.test(after);
  }

  // Inspect the visible ink of a suspicious glyph. No font whitelist or
  // OCR confidence score alone may convert a real 210 into -10.
  function inkSymbol(probe,frame,rgba) {
    const {width:w,height:h,x,y,scale}=frame;
    const [l,t,r,b]=probe.box;
    const x0=Math.max(0,Math.round((l-x)*scale)), y0=Math.max(0,Math.round((t-y)*scale));
    const x1=Math.min(w,Math.round((r-x)*scale)), y1=Math.min(h,Math.round((b-y)*scale));
    const W=x1-x0,H=y1-y0;
    if (W<5 || H<7 || W*H>240000) return;
    const bands=[];
    let last=-2, ink=0;
    for (let j=0;j<H;j++) {
      let left=W,right=-1,n=0;
      for (let i=0;i<W;i++) {
        const k=((y0+j)*w+x0+i)*4;
        if (rgba[k]+rgba[k+1]+rgba[k+2]<510) { left=Math.min(left,i);right=i;n++; }
      }
      if (!n) continue;
      ink+=n;
      if (last!==j-1) bands.push({top:j,bottom:j,widest:0,left,right});
      const z=bands.at(-1);
      z.bottom=j; z.widest=Math.max(z.widest,n); z.left=Math.min(z.left,left);z.right=Math.max(z.right,right);
      last=j;
    }
    if (!ink || bands.length>2) return;
    const z=bands[0], span=z.right-z.left+1, tall=z.bottom-z.top+1;
    const bar=a=>a.widest>=W*.53 && a.bottom-a.top+1<=(a.right-a.left+1)*.32 &&
      a.top>=H*.10 && a.bottom<=H*.85;
    if (probe.c==="2" && bands.length===1 && bar(z)) return "−";
    if (probe.c==="5" && bands.length===2 && bands.every(bar)) return "=";
    if (probe.c==="?" && bands.length===1 && tall<=H*.32 && span<=W*.75 && tall>=2 &&
        span/tall>=.55 && span/tall<=1.7 && z.top>H*.17 && z.bottom<H*.78) return "·";
  }

  // Units and relation signs are only changed when the visible value is
  // corroborated. A large number alone is never proof of a negative sign.
  function repair(original, row, shapes=[]) {
    let text=original;
    for (const {offset,c,value} of shapes) {
      if (value && text[offset]===c) text=text.slice(0,offset)+value+text.slice(offset+1);
    }
    if (!row) return text;
    const seen=row.text;
    if (!shapes.some(p=>p.c==="2") && suspectLoss.test(text)) {
      const native = [...text.matchAll(/(?<![\d.−–+-])(2\d{1,2}(?:\.\d+)?)\s*dB\b/gu)];
      const im = [...seen.matchAll(/(?:^|[^\d.])([—−–-])\s*(\d{1,2}(?:\.\d+)?)\s*dB\b/gu)];
      if (native.length===1 && im.length===1 && native[0][1].slice(1)===im[0][2] &&
          (text.match(/dB\b/g)||[]).length===1 && (seen.match(/dB\b/g)||[]).length===1) {
        const p=native[0].index;
        text=text.slice(0,p)+"−"+text.slice(p+1);
      }
    }
    // Preserve structured scripts. For a damaged English word require the
    // intact letters at both ends, a unique match and reliable OCR.
    if (bad.test(text)) {
      text=text.replace(/[A-Za-z]*(?:[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\ue000-\uf8ff]|\(cid:\s*\d+\))+[A-Za-z]*/giu, token => {
        const first=token.match(/^[a-z]+/i)?.[0]||"", last=token.match(/[a-z]+$/i)?.[0]||"";
        if (!first || !last || first.length+last.length<4) return token;
        const options=row.words.filter(w=> w.conf>=75 && /^[a-z]+$/i.test(w.text) &&
          w.text.startsWith(first) && w.text.endsWith(last) &&
          w.text.length>=first.length+last.length && w.text.length<=first.length+last.length+4);
        return options.length===1 ? options[0].text : token;
      });
    }
    if (bad.test(text) && !/<su[bp]>|\d|[=α-ωΑ-Ω′″∑√]/u.test(text.replace(/\(cid:\s*\d+\)/giu,"")) &&
        row.conf>=86 && words(seen).length>=4 && !/[<>=\d]/.test(seen)) {
      const tokens=words(text).filter(w=>w.length>3);
      if (tokens.length<2 || tokens.filter(w=>seen.includes(w)).length>=tokens.length*.7) text=seen;
    }
    return text;
  }

  function inspect(layout, options) {
    if (options.mode==="native") return;
    const lines=layout.capture?.lines||[];
    const count=lines.reduce((sum,l)=>sum+FulltextText.plain(l.text).replace(/\s/g,"").length,0);
    const scan=!layout.hasText || (!lines.length && !layout.blocks.length && !layout.unplaced.length) ||
      (layout.capture?.hasRaster && count<140);
    const broken=lines.filter(l=>!l.identifier && !l.equation && !layout.capture.references?.has(l) &&
      (bad.test(l.text) || (options.verify && priority(l.text))));
    if (options.mode==="full" || scan || broken.length>5) return {full:true,scan,broken};
    if (broken.length) return {full:false,scan:false,broken};
  }

  function normalize(text) {
    return text.replace(/[—–-]\s*(?=\d+(?:\.\d+)?\s*dB\b)/gu, "−")
      .replace(/\s+([,.;?!])/g,"$1").replace(/\s+/g," ").trim();
  }

  // TSV level 5 carries actual ink coordinates. Split gaps before joining
  // words so that sidebar text cannot flow into an abstract on the same y.
  function rows(tsv, frame) {
    const {x,y,scale}=frame;
    const result=[];
    let run=[], lineID="", paraID="";
    function flush(){
      if(!run.length)return;
      const rect=[Math.min(...run.map(w=>w.r[0])),Math.min(...run.map(w=>w.r[1])),
        Math.max(...run.map(w=>w.r[2])),Math.max(...run.map(w=>w.r[3]))];
      const size=Math.max(4,Math.min(46,height(rect)*1.1,median(run.map(w=>height(w.r)))*1.34));
      const text=normalize(run.map(w=>w.text).join(" "));
      const conf=run.reduce((s,w)=>s+w.conf,0)/run.length;
      result.push({rect,size,text,conf,words:run,paraID,ocr:true,
        bold:false,italic:false,identifier:false,equation:false,paragraphEnd:false});
      run=[];
    }
    for (const entry of tsv.split(/\r?\n/)) {
      if (!entry.startsWith("5\t")) continue;
      const f=entry.split("\t");
      if (f.length<12) continue;
      const [l,t,w,h,conf]=f.slice(6,11).map(Number);
      const text=f[11].trim();
      if (!text || ![l,t,w,h,conf].every(Number.isFinite) || w<=0 || h<=0 ||
          l<0 || t<0 || l+w>frame.width+1 || t+h>frame.height+1) continue;
      const r=[x+l/scale,y+t/scale,x+(l+w)/scale,y+(t+h)/scale];
      const id=f.slice(1,5).join("/");
      if (run.length && (id!==lineID || run.length>=350 ||
          r[0]-run.at(-1).r[2]>Math.max(13,Math.max(height(r),height(run.at(-1).r))*1.7))) flush();
      lineID=id; paraID=f.slice(1,4).join("/");
      run.push({text,conf,r});
    }
    flush();
    for (let i=0;i<result.length;i++) {
      const row=result[i], next=result[i+1];
      row.paragraphEnd=!next || row.paraID!==next.paraID;
      const num=words(row.text).length;
      row.equation=FulltextText.isEquation(row.text) || num<3 && /[=∑√∫≈]|^[(\[]?\d+[.)\]]?$/.test(row.text);
    }
    return result;
  }

  function align(line, candidates) {
    const rect=line.rect;
    let best,score=.42;
    for(const r of candidates){
      const area=intersection(r.rect,rect);
      const ratio=area/Math.max(1,width(rect)*height(rect),width(r.rect)*height(r.rect));
      if (ratio>score && r.conf>=50) { best=r; score=ratio; }
    }
    return best;
  }

  function isProse(row) {
    const s=row.text, ws=words(s);
    if (row.equation || row.conf<55 || row.size>42 || s.length<3 || /[<>]|https?:\/\/|www\.|@\w|\bdoi\b/i.test(s)) return false;
    if (ws.length>=3 && ws.some(w=>w.length>=4) &&
        ws.join("").length / s.replace(/\s+/g,"").length>.48) return true;
    return row.conf>=82 && (/^(abstract|introduction|discussion|results|methods|conclusions?|references|acknowledg[e]?ments?)\b/i.test(s)
      || ws.length===2 && ws.join("").length>=10);
  }

  // The local OCR can split off a word or two at the start of a scanned
  // line. Left alone they would be treated as protected ink, causing the
  // entire paragraph touching them to be dropped. Require two readings of
  // the same paragraph geometry and a long, unambiguous prose continuation.
  function mergeScanPrefixes(rows) {
    const short = rows.filter(r => r.ai && r.paraID >= 0 && r.conf >= 80 &&
      /^(text|abstract|paragraph|content)$/.test(r.ai.role) && !r.keepInk && !r.equation &&
      !r.identifier && !isProse(r) && /^[a-z]{2,16}(?:\s+[a-z]{2,16})?$/i.test(r.text));
    if (!short.length) return rows;
    const used = new Set();
    const merged = rows.map(r => {
      if (!r.ai || r.keepInk || r.equation || r.identifier || !isProse(r) || words(r.text).length < 4) return r;
      const [x,y,right,bottom] = r.rect;
      const matches = short.filter(p => {
        if (used.has(p) || p.ai !== r.ai || p.paraID !== r.paraID) return false;
        const gap = x - p.rect[2], h = Math.min(height(p.rect),height(r.rect));
        return x > p.rect[0]+h && gap >= -h*.7 && gap <= h*.4 &&
          Math.min(bottom,p.rect[3])-Math.max(y,p.rect[1]) > .75*h;
      });
      if (matches.length !== 1) return r;
      const p = matches[0];
      used.add(p);
      let rest = r.text;
      // When the boxes overlap, a final glyph may be in both transcripts.
      if (p.rect[2]-x > height(p.rect)*.35 && /^[a-z]\s/.test(rest) && p.text.endsWith(rest[0]))
        rest = rest.slice(2);
      const text = p.text+" "+rest;
      const conf = Math.min(p.conf,r.conf);
      return {...r,text,conf,words:text.split(/\s+/).map(text=>({text,conf})),
        rect:[p.rect[0],Math.min(y,p.rect[1]),right,Math.max(bottom,p.rect[3])]};
    });
    return merged.filter(r=>!used.has(r));
  }

  // AUTO segmentation can alternate left and right lines at the same y.
  // Only separate a band into columns if both sides actually have text
  // on overlapping rows. A full-width title starts the next band.
  function readingOrder(lines,pageWidth) {
    const output=[], band=[];
    const byY=(a,b)=>a.rect[1]-b.rect[1]||a.rect[0]-b.rect[0];
    function flush() {
      const left=band.filter(l=>l.rect[0]<pageWidth*.46);
      const right=band.filter(l=>l.rect[0]>=pageWidth*.46);
      if (left.length>=2 && right.length>=2 &&
          Math.max(...left.map(l=>l.rect[2]))<Math.min(...right.map(l=>l.rect[0])) &&
          left[0].rect[1]<right.at(-1).rect[3] && right[0].rect[1]<left.at(-1).rect[3]) {
        output.push(...left,...right);
      } else output.push(...band);
      band.length=0;
    }
    for (const line of lines.slice().sort(byY)) {
      if (line.rect[0]<pageWidth*.46 && line.rect[2]>pageWidth*.535) {
        flush(); output.push(line);
      } else band.push(line);
    }
    flush();
    // OCR boxes measure actual ink. A line with no descenders would
    // otherwise look like a different font and split a sentence.
    for (let i=0;i<output.length;i++) {
      const r=output[i], n=output[i+1];
      if (!n) break;
      const size=Math.max(r.size,n.size), dy=n.rect[1]-r.rect[3];
      if (dy< -size*.25 || dy>size*1.06 || Math.abs(r.rect[0]-n.rect[0])>size*2 ||
          Math.min(r.size,n.size)<size*.71 || r.text.length<20) continue;
      r.size=n.size=size;
      if (!/[.!?。！？:]$/.test(r.text) || dy<size*.65 && r.paraID===n.paraID) r.paragraphEnd=false;
    }
    return output;
  }

  function available(rows, protectedRects) {
    // Only add well-supported prose. Preserve display equations, axes,
    // dense image labels and table numbers as original pixels.
    const result=[];
    for(const row of rows){
      if (row.keepInk || !isProse(row)) continue;
      if (protectedRects.some(r=>intersection(row.rect,r)>0)) continue;
      if (result.some(old=>intersection(row.rect,old.rect)>0.2*width(row.rect)*height(row.rect))) continue;
      result.push(row);
    }
    return result;
  }

  return { rows, inspect, repair, available, align, priority, probeAt, inkSymbol, isProse, intersection, normalize, readingOrder, mergeScanPrefixes };
})();
