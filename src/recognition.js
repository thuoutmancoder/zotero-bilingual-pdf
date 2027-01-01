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
    if (row.equation || row.conf<55 || row.size>42 || s.length<3 || /https?:\/\/|www\.|@\w|\bdoi\b/i.test(s)) return false;
    if (/[<>]/.test(s) && (!row.scanBody || /[<>]/.test(s.replace(/(\S)\s+[<>](?:\s+|$)/g,"$1 "))))return false;
    if(row.scanRecovered && row.conf>=86 && ws.length>=3)return true;
    if (row.scanBody && row.conf>=78 && (ws.length>=1 || row.scanUnitTail))return true;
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
      !r.identifier && !isProse(r) && (/^[a-z]{2,16}(?:\s+[a-z]{2,16})?$/i.test(r.text) ||
        /^[a-z]{3,16}\.$/.test(r.text) && rows.some(l=>l!==r && l.ai===r.ai && l.paraID===r.paraID &&
          l.conf>=86 && !l.identifier && !l.keepInk && !l.equation && words(l.text).length>=5 &&
          /[A-Za-z]$/.test(l.text) && Math.abs(r.rect[0]-l.rect[0])<height(r.rect) &&
          Math.abs(l.rect[3]-r.rect[1])<height(r.rect)*.4)));
    if (!short.length) return rows;
    const used = new Set();
    const merged = rows.map(r => {
      if (!r.ai || r.keepInk || r.equation || r.identifier || !isProse(r) || words(r.text).length < 4) return r;
      const [x,y,right,bottom] = r.rect;
      const matches = short.filter(p => {
        if (used.has(p) || p.ai !== r.ai || p.paraID !== r.paraID) return false;
        if(p.text.endsWith(".") && !/^[A-Z][a-z]/.test(r.text))return false;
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

  const centerY=r=>(r[1]+r[3])/2;
  const scanCaption=/^(?:f[iIl]g(?:ure)?s?\.?|table|plate|scheme)\s*(?:[IVX]+|\d+[a-z]?)(?=[\s.,:)]|$)/i;

  // On scans we have ink boxes, not baselines. Adjacent rows with tall
  // ascenders can overlap by 20-30%. Compare the centers before suppressing
  // duplicates, then give the shared strip to both lines' common boundary.
  function scanRows(rows,regions,w,h) {
    const data=rows.map(l=>({...l,rect:l.rect.slice()})).sort((a,b)=>centerY(a.rect)-centerY(b.rect) || a.rect[0]-b.rect[0]);
    const metadata=(regions||[]).filter(z=>/^(?:header|footer|aside_text|number)$/.test(z.role));
    const note=(regions||[]).filter(z=>z.role==="footnote" && data.some(l=>
      intersection(z.rect,l.rect)>width(l.rect)*height(l.rect)*.4 &&
      /(?:^©|\b(?:university|department|present address|corresponding author)\b|@\w)/i.test(l.text)));
    const dup=new Set();
    for(const [i,a] of data.entries()){
      if(dup.has(a))continue;
      const u=a.rect, em=height(u);
      if(metadata.some(z=>intersection(z.rect,u)>.32*width(u)*em) ||
          note.some(z=>intersection(z.rect,u)>.5*width(u)*em) ||
          u[1]<.45*h && /^(?:received\s+(?:\d|[A-Z][a-z]+ \d)|(?:department|faculty|school|institute) of |(?:reprints|photocopying) |©)/i.test(a.text) ||
          u[1]<.21*h && data.some(b=>b!==a && /^\d{1,5}$/.test(b.text) &&
             Math.abs(centerY(b.rect)-centerY(u))<em*.44 && (b.rect[2]<u[0] || b.rect[0]>u[2])))
        a.keepInk=true;
      if(u[1]<.45*h && /^(?:[A-Z]\.\s*){1,3}[A-Z]/.test(a.text) &&
          data.slice(i+1,i+3).some(b=>/^(?:department|faculty|school|institute|received|university)\b/i.test(b.text)))
        a.keepInk=true;
      if(a.keepInk)continue;
      for(let j=i+1;j<data.length;j++){
        const b=data[j], v=b.rect, dy=centerY(v)-centerY(u);
        if(dy>em*1.6)break;
        if(dup.has(b) || b.keepInk || v[1]>=u[3] || Math.min(u[2],v[2])-Math.max(u[0],v[0])<Math.min(width(u),width(v))*.55)continue;
        if(dy<.32*Math.min(em,height(v)) && a.text===b.text){dup.add(b);continue;}
        if(dy<.55*Math.max(em,height(v)) || Math.min(em,height(v))<.58*Math.max(em,height(v)))continue;
        const mid=(u[3]+v[1])/2;
        u[3]=mid;v[1]=mid;
      }
    }
    const clean=data.filter(l=>!dup.has(l));
    for(const l of clean){
      if(l.keepInk||l.equation||l.conf<78)continue;
      if(/^F[Il]GU\s?RE\s+(?:[IVX]+|\d+)\b/.test(l.text))
        l.text=l.text.replace(/^F[Il]GU\s?RE/,"FIGURE");
      const [x,y,r]=l.rect,em=height(l.rect);
      const same=clean.filter(b=>!b.keepInk && !b.equation && b.conf>=78 &&
        (l.ai && l.ai===b.ai || l.paraID>=0 && l.paraID===b.paraID) &&
        Math.min(r,b.rect[2])-Math.max(x,b.rect[0])>Math.min(width(l.rect),width(b.rect))*.48 &&
        Math.abs(height(b.rect)-em)<em*.55);
      const body=same.some(b=>b.text.length>27 && words(b.text).length>=4 ||
        scanCaption.test(b.text) && b.text.length>13);
      const tail=clean.some(b=>!b.keepInk && !b.equation && b.conf>=78 && b.text.length>28 &&
        /[a-z][-‐]$/.test(b.text) && /^[a-z]{2,12}[.,;:]?$/.test(l.text) &&
        Math.abs(b.rect[0]-x)<em*1.5 && y>=b.rect[3]-.1 && y-b.rect[3]<em*.6);
      if(body && (same.length>1 || words(l.text).length>=5) && !/[=∑√∫→]|^[A-Z]\.\s*[A-Z]\./.test(l.text) ||
          tail || scanCaption.test(l.text) && words(l.text).length>=2)l.scanBody=true;
      if(same.length>1 && body)l.size=median(same.map(b=>height(b.rect)))*1.07;
      // A short range at the end of a sentence (e.g. 20–80 K.) may
      // contain no word of two letters. Require both the preceding
      // sentence fragment and the same OCR paragraph, never an axis.
      if(l.scanBody && l.conf>=90 && /^\d+(?:\.\d+)?\s*(?:[-–−]\s*\d+(?:\.\d+)?)?\s*(?:°[CF]|℃|K|[kMG]?Hz|[mnμ]?m|[km]?s|eV|[kM]?Pa|%)\.$/.test(l.text) &&
         same.some(b=>b!==l && b.rect[3]<=y+.1 && y-b.rect[3]<.5*em &&
           Math.abs(b.rect[0]-x)<em && /[a-z:,]$/.test(b.text) && b.text.length>30))
        l.scanUnitTail=true;
      if(l.ai?.role==="paragraph_title" && l.ai.score>=.65 && l.text.length<105 && !scanCaption.test(l.text))
        l.scanHeading=true;

    }
    // A scan can yield separate prose fragments on both sides of an
    // untranscribed inline formula. Never put either one in a box that
    // spans the formula. A short operator between the formulae stays on
    // the paper. This is intentionally separate from inline text math.
    const formula=(regions||[]).filter(r=>r.role==="formula" && r.score>=.5 && r.rect);
    for(const l of clean){
      if(!l.scanBody || l.keepInk || l.equation || l.identifier)continue;
      const [a,y,b,z]=l.rect,em=height(l.rect);
      const band=formula.filter(({rect:r})=>Math.min(z,r[3])-Math.max(y,r[1])>em*.58 &&
        width(r)>em && height(r)<2.2*em);
      const left=band.filter(({rect:r})=>Math.abs(r[2]-a)<em*.5 && r[0]<a-em);
      const right=band.filter(({rect:r})=>Math.abs(r[0]-b)<em*.5 && r[2]>b+em);
      if(!left.length && !right.length)continue;
      if(left.length && right.length && width(l.rect)<em*2.5){
        l.keepInk=true;
        continue;
      }
      l.noExpand=true;
      // Overlapping detectors can both claim the formula's last pixels.
      // Only shorten the OCR box, without ever extending an erase region.
      // Leave a narrow reserve for a terminal delimiter or radical
      // outside a detector's box. Do not trim a distant neighbouring word.
      if(left.length)l.rect[0]=Math.max(a,...left.map(r=>r.rect[2]+.16*em));
      if(right.length)l.rect[2]=Math.min(b,...right.map(r=>r.rect[0]-.16*em));
      if(width(l.rect)<.7*em)l.keepInk=true;
    }
    return clean;
  }

  // Missing lines in scans have no row to protect. A one-line gap
  // between aligned lines of one verified paragraph merits a bounded
  // second read. Keep the gap out of both boxes even if that read fails.
  function scanGaps(rows,regions,w,h,protectedRects=[]){
    const out=[];
    const prose=l=>l.ocr && l.scanBody && !l.keepInk && !l.noExpand && !l.equation && !l.identifier &&
      l.conf>=84 && l.paraID>=0 && /^(?:text|abstract|paragraph|content)$/.test(l.ai?.role) &&
      l.size>=5 && l.size<=30 && width(l.rect)>=l.size*14 && words(l.text).length>=5;
    const list=rows.filter(prose).sort((a,b)=>a.rect[1]-b.rect[1]);
    for(let i=0;i+1<list.length;i++){
      const a=list[i],r=a.rect;
      for(let j=i+1;j<list.length;j++){
        const b=list[j],s=b.rect,em=Math.max(a.size,b.size),dy=s[1]-r[3];
        if(dy>1.35*a.size)break;
        if(a.paraID!==b.paraID || dy<.56*em || dy>1.16*em || Math.min(a.size,b.size)<.8*em ||
           Math.abs(r[0]-s[0])>em || Math.abs(r[2]-s[2])>em*1.5 || /[.!?][”"')]?$/.test(a.text))continue;
        const box=[Math.max(0,Math.min(r[0],s[0])-.27*em),r[3],
          Math.min(w,Math.max(r[2],s[2])+.27*em),s[1]];
        if(rows.some(t=>t!==a && t!==b && intersection(t.rect,box)>0))continue;
        a.scanStop=true;
        b.scanStart=true;
        if(!protectedRects.some(r=>intersection(r,box)>0) &&
           !(regions||[]).some(v=>/^(?:formula|table|figure|image|chart)$/.test(v.role) &&
           v.rect && intersection(v.rect,box)>0)){
          const crop=[box[0],Math.max(0,box[1]-.06*em),box[2],Math.min(h,box[3]+.06*em)];
          out.push({a,b,box,crop,em});
        }
        break;
      }
    }
    return out;
  }
  function scanGapLine({a,b,box,em},found){
    if(found.length!==1)return;
    const l=found[0],t=l.text;
    if(!l.ocr || l.equation || l.identifier || l.keepInk || l.conf<87 || words(t).length<5 ||
       !isProse(l) || !/^[a-z]/.test(t) || /[^\p{L}\s.,;:()'’"“”‐–-]/u.test(t) ||
       l.words.some(q=>q.conf<65) || t===a.text || t===b.text ||
       Math.abs(l.rect[0]-box[0])>1.3*em || Math.abs(l.rect[2]-box[2])>1.3*em ||
       height(l.rect)<.54*height(box) || Math.abs(centerY(l.rect)-centerY(box))>.25*em)return;
    const rect=[Math.max(box[0],l.rect[0]-.18*em),box[1],Math.min(box[2],l.rect[2]+.18*em),box[3]];
    delete a.scanStop;
    delete b.scanStart;
    return {...l,rect,paraID:a.paraID,ai:a.ai,size:a.size,scanBody:true,scanRecovered:true,paragraphEnd:false};
  }

  // Small, raised reference numbers on a scan are liable to be read
  // as a decimal or a letter. Locate the printed groups independently
  // of the OCR digits. Reject baseline numbers and a second possible hit.
  function raisedCandidate(row){
    if(!row?.ocr || !(row.conf>=76) || row.keepInk || row.equation ||
       !row.text || row.text.length>168 || !row.rect || height(row.rect)>26 || height(row.rect)<5)return;
    const matches=[...row.text.matchAll(/(\b[ec]t al\.|\))([1-9ilmIu][\dilmIu]*(?:[.,][\dilmIu]{1,4}){0,6})(?=$|[.,;:\x20])/g)];
    if(matches.length!==1)return;
    const m=matches[0],list=m[1]===")";
    if(list && (!/[\dilmIu]+(?:[.,][\dilmIu]+){2,}/.test(m[2]) ||
       row.text.slice(m.index+m[0].length).trim()!==".") || m[2].length>21)return;
    const a=m.index+m[1].length;
    return {raw:m[2],part:m[0],list,center:(a+m[2].length/2)/row.text.length};
  }

  // A shared ink profile for small raised numbers and lowered letters.
  function inkProfile(frame,pixels){
    const {width:w,height:h}=frame;
    if(!(w>=2*h && w<=6400 && h>=24 && h<=220) || pixels?.length!==4*w*h)return;
    const strokes=[];
    // Occasionally the top of a line box touches the preceding row.
    for(let x=0;x<w;x++){
      let top=h,bottom=-1;
      for(let y=Math.floor(.18*h);y<h;y++){
        const j=(y*w+x)*4;
        if(pixels[j+3]<150 || pixels[j]+pixels[j+1]+pixels[j+2]>385)continue;
        top=Math.min(top,y);bottom=y;
      }
      if(bottom<0)continue;
      const s=strokes.at(-1);
      if(s && s.r===x){s.r++;s.t=Math.min(s.t,top);s.b=Math.max(s.b,bottom);}
      else strokes.push({x,r:x+1,t:top,b:bottom});
    }
    const body=strokes.filter(s=>s.b>=h*.65 && s.b-s.t>=.24*h);
    if(body.length<3)return;
    const base=median(body.map(s=>s.b));
    return {strokes,base,w,h};
  }
  function inkSample(pixels,w,x,r,top,bottom,cols=24) {
    const em=bottom-top+1,rows=cols===24?12:6,shape=new Array(cols*rows).fill(0),counts=shape.slice();
    for(let y=top;y<=bottom;y++)for(let i=x;i<r;i++){
      const p=(y*w+i)*4,k=Math.floor(rows*(y-top)/em)*cols+Math.floor(cols*(i-x)/(r-x));
      shape[k]+=pixels[p+3]<150 ? 255 : (pixels[p]+pixels[p+1]+pixels[p+2])/3;
      counts[k]++;
    }
    return shape.map((v,i)=>counts[i]?Math.round(v/counts[i]):255);
  }
  function inkDistance(a,b){
    if(!a?.length || a.length!==b?.length)return Infinity;
    return Math.sqrt(a.reduce((total,v,i)=>total+(v-b[i])**2,0)/a.length)/255;
  }

  // Match a pair of subscripts on a scanned log plot by geometry.
  // Both members must sit beside a tall base and dip below its line.
  function indexPair(row){
    if(!row?.ocr || !(row.conf>=86) || row.keepInk || row.equation ||
       !scanCaption.test(row.text) || row.text.length>168 || !row.rect ||
       height(row.rect)>26 || height(row.rect)<5)return;
    const text=row.text;
    const m=/\blog ([ah])([a-zA-Z,]) vs\. log \1([a-zA-Z])(?=[\s,、.])/.exec(text);
    if(m){
      const system=/\b[A-Z][a-z]?(?:[-–][A-Z][a-z]?){1,4}\b/.exec(text.slice(0,m.index));
      const atoms=system?.[0].split(/[-–]/);
      if(!atoms?.every(FulltextText.isElementSymbol) || !atoms.includes(m[3].toUpperCase()) ||
         m[2]!=="," && !atoms.includes(m[2].toUpperCase()))return;
      return {part:m[0],left:m[2].toUpperCase(),right:m[3].toUpperCase(),prefix:m[1],atoms,
        pos:(m.index+5)/text.length};
    }
    const p=/\blog (p[A-Z][a-z]?)([1-9₁-₉]) vs\. (?:log )?\1:(?=\s+[a-z])/.exec(text);
    if(p && FulltextText.isElementSymbol(p[1].slice(1)))return {part:p[0],pressure:p[1],
      printed:p[2],digit:p[2].normalize("NFKC"),pos:(p.index+4+p[1].length)/text.length};
  }
  function loweredInk(pair,frame,pixels){
    const profile=pair && inkProfile(frame,pixels);
    if(!profile)return;
    const {w,h,strokes}=profile;
    const found=[];
    for(let i=1;i<strokes.length;i++){
      const s=strokes[i],before=strokes[i-1],em=before.b-before.t+1;
      if(em<h*.34 || em>h*.74 || s.x-before.r>em*.28 || s.b-before.b<.14*em ||
         s.b-before.b>.45*em || s.b-s.t<em*.38 || s.b-s.t>em*.72 ||
         s.t-before.t<.4*em || s.r-s.x<em*.14)continue;
      let r=s.r,top=s.t,b=s.b;
      const n=strokes[i+1];
      if(n && n.x-r<em*.14 && Math.abs(n.t-top)<em*.16 && Math.abs(n.b-b)<em*.14){
        r=n.r;top=Math.min(top,n.t);b=Math.max(b,n.b);
      }
      if(r-s.x>em*.84 || r-s.x<em*.22)continue;
      found.push({pos:s.x/w,em,shape:inkSample(pixels,w,s.x,r,top,b,5)});
    }
    const pairs=[];
    for(const a of found)for(const b of found){
      const sep=(b.pos-a.pos)*w/a.em;
      if(Math.abs(a.pos-pair.pos)<.09 && Math.abs(a.em-b.em)<.25*a.em &&
          sep>2.9 && sep<8.4)pairs.push([a,b]);
    }
    if(pairs.length!==1)return;
    const [a,b]=pairs[0];
    if(pair.pressure && inkDistance(a.shape,b.shape)>.31)return;
    return {...pair,shape:a.shape};
  }
  function indexEdits(entries,pressures,edits){
    const samples=entries.flatMap(({block,original})=>block.lines.flatMap(line=>{
      const hint=line.lowered;
      if(!hint || !line.text.includes(hint.part) || !original.includes(hint.part) ||
         original.indexOf(hint.part)!==original.lastIndexOf(hint.part))return [];
      return [{block,hint}];
    }));
    for(const {block,hint:h} of samples){
      let value;
      if(h.pressure){
        if(!pressures.has(h.pressure+h.digit))continue;
        const label=h.pressure+"<sub>"+h.digit+"</sub>";
        value=h.part.replace(h.pressure+h.printed,label)
          .replace(h.pressure+":",label);
      }else{
        const peers=samples.map(v=>v.hint).filter(s=>s!==h && !s.pressure && s.left!=="," &&
          s.right===h.right && s.prefix===h.prefix && h.atoms.includes(s.left));
        if(peers.length<2 || peers.some(s=>s.left!==peers[0].left))continue;
        const left=peers[0].left;
        if(h.left!==left){
          if(h.left!=="," || !h.shape?.length)continue;
          const near=peers.filter(s=>inkDistance(h.shape,s.shape)<.35);
          if(near.length<2){
            // A tiny italic stroke can land either side of a sample
            // cell. Require another close match and a stable consensus.
            if(!near.length || peers.length<3 || peers.some(s=>s.shape?.length!==h.shape.length))continue;
            const mean=h.shape.map((_,i)=>peers.reduce((n,s)=>n+s.shape[i],0)/peers.length);
            if(inkDistance(h.shape,mean)>.34)continue;
          }
        }
        const label=v=>"log "+h.prefix+"<sub>"+v+"</sub>";
        value=label(left)+" vs. "+label(h.right);
      }
      if(!edits.has(block))edits.set(block,[]);
      edits.get(block).push([h.part,value]);
    }
  }

  function raisedGroups(token,frame,pixels){
    const ink=token && inkProfile(frame,pixels);
    if(!ink)return;
    const {w,h,base,strokes}=ink;
    const runs=[];
    let current;
    for(const s of strokes){
      if(s.b<.35*base)continue;
      if(s.b>base-.135*h || s.b<base-.49*h){current=null;continue;}
      if(!current || s.x-current.at(-1).r>.18*h){current=[];runs.push(current);}
      current.push(s);
    }
    const found=[];
    for(const run of runs){
      const x=run[0].x,r=run.at(-1).r;
      if(Math.abs((x+r)/2/w-token.center)>.115 || r-x<h*.08)continue;
      const top=Math.min(...run.map(s=>s.t)),bottom=Math.max(...run.map(s=>s.b)),em=bottom-top+1;
      if(em<h*.18 || em>h*.43)continue;
      const groups=[[]];
      for(const s of run){
        if(s.t>top+.56*em && s.r-s.x<.42*em)groups.push([]);
        else groups.at(-1).push(s);
      }
      if(groups.length>7 || token.list && groups.length<3 || groups.some(g=>!g.length))continue;
      const widths=groups.map(g=>(g.at(-1).r-g[0].x)/em);
      if(widths.some(n=>n<.11 || n>2.25))continue;
      const shape=widths.length===2 ? inkSample(pixels,w,x,r,top,bottom) : undefined;
      found.push({x,r,top,bottom,widths,shape});
    }
    if(found.length===1)return found[0];
  }

  // Only recover a number supported by the printed widths. The full
  // line may have lost digits, but none of its visible digits may move.
  function raisedReading(raw,group,text){
    if(!/^[1-9]\d{0,2}(?:[.,][1-9]\d{0,2}){0,6}$/.test(text))return;
    const parts=text.split(/[.,]/);
    if(parts.length!==group.widths.length)return;
    for(const [i,p]of parts.entries()){
      const w=group.widths[i];
      if(i && +p<=+parts[i-1])return;
      if(p.length===1 ? w>.82 || p==="1" && w>.54 :
          p.length===2 ? w<.73 || w>1.51 : w<1.31 || w>2.23)return;
    }
    const digits=parts.join("");
    let pos=0;
    for(const d of raw.replace(/\D/g,"")){
      pos=digits.indexOf(d,pos)+1;
      if(!pos)return;
    }
    return parts.join(",");
  }
  function confirmRaised(probe,parsed,dpi){
    if(probe.hit || probe.conflict || parsed?.rows?.length!==1)return false;
    const row=parsed.rows[0];
    if(!Array.isArray(row))return false;
    const [rect,conf,value]=row;
    if(!(conf>=.85 && conf<=1 && Number.isFinite(conf)) ||
       !Array.isArray(rect) || rect.length!==4 || !rect.every(x=>Number.isFinite(x)&&x>=0&&x<=1) ||
       rect[0]>.38 || rect[1]>.42 || rect[2]<.62 || rect[3]<.58 ||
       typeof value!=="string" || value.length>23)return false;
    const answer=raisedReading(probe.raw,probe,value);
    if(!answer)return false;
    if(!probe.first){probe.first=answer;probe.dpi=dpi;return false;}
    if(answer!==probe.first){probe.conflict=true;return false;}
    if(dpi===probe.dpi)return false;
    probe.hit=answer;
    return true;
  }

  // For an incomplete OCR line require the same preceding author, two
  // independently resolved occurrences in this paper and similar ink.
  // No borrowing across authors or transferring a number to prose.
  function scanCitations(entries){
    const found=[],known=new Map(),edits=new Map();
    for(const {block,original} of entries){
      for(const line of block.lines){
        const probe=line.raised;
        if(!probe || probe.conflict)continue;
        const {part,hit}=probe;
        const pos=original.indexOf(part);
        if(pos<0 || !line.text.includes(part) || /[a-zA-Z0-9]/.test(original[pos+part.length]||""))continue;
        if(pos!==original.lastIndexOf(part)){
          const occ=original.split(part).length-1;
          if(!hit || block.lines.filter(l=>l.raised?.part===part && l.raised.hit===hit).length!==occ)continue;
        }
        const author=part[0]!==")" &&
          /(?:^|\s)([A-Z][a-z]{2,20}) $/.exec(original.slice(0,pos))?.[1];
        found.push({block,probe,author});
        if(!hit || !author || probe.widths.length<2)continue;
        if(!known.has(author))known.set(author,[]);
        known.get(author).push(probe);
      }
    }
    for(const {block,probe,author} of found){
      let {hit,part,raw}=probe;
      if(!hit && !probe.first && author && probe.widths.length===2 && probe.shape){
        const matches=(known.get(author)||[]).filter(p=>p.widths.length===2 &&
          raisedReading(raw,probe,p.hit) && inkDistance(p.shape,probe.shape)<.34);
        if(matches.length>=2 && matches.every(p=>p.hit===matches[0].hit) &&
            matches.some(p=>inkDistance(p.shape,probe.shape)<.30))hit=matches[0].hit;
      }
      if(!hit || !raisedReading(raw,probe,hit))continue;
      if(!edits.has(block))edits.set(block,[]);
      edits.get(block).push([part,(part[0]===")"?")":"et al.")+"<sup>"+hit+"</sup>"]);
    }
    return edits;
  }

  // Check possible lost ligatures against the bundled word recognizer.
  // It sees the same pixels independently and has per-word confidence.
  // Neither an entire line nor a numerical value can be replaced here.
  const possibleLigature=/\b(?:f(?:ake|akes|ow|ows|owability|eld|elds|uid|uids|ux|lm|lms|bers?|ne)|[a-z]{1,5}f(?:inity|cient|ciency|usion|erence|erent)|f\s+(?:elds?|lms?|ow|ake))\b/i;
  function needsWordCheck(row){
    return !row.keepInk && !row.equation && row.ocr && row.conf>=80 && row.text.length>22 &&
      (possibleLigature.test(row.text) || /\b[A-Za-z][a-z]{1,16}c(?:[mn][a-z]{1,12}|[a-z]?|h)\b/.test(row.text) ||
       /\b[A-Z][a-z]{3,18} ct al\.|\bcl[a-z]{2,12}c[a-z]+\b/.test(row.text) ||
       /\ba[-–][A-Z][a-z]?[1-9₁-₉]O/.test(row.text));
  }
  function checkWords(rows,alternate){
    let n=0;
    const tokens=s=>[...s.matchAll(/[A-Za-z]+/g)];
    for(const row of rows){
      if(!needsWordCheck(row))continue;
      const other=align(row,alternate);
      if(!other || !other.words?.length)continue;
      const label=row.text.match(/\ba[-–]([A-Z][a-z]?)[1-9₁-₉]O/);
      if(label && /[α«][-–]/.test(other.text) && other.text.includes("-"+label[1]))
        row.phaseCheck=label[1];
      if(other.conf<83)continue;
      const a=tokens(row.text),b=tokens(other.text);
      // A faint cross stroke may turn e into c. Save a candidate only
      // when two neighbours and the independently recognized word agree.
      // The document-level pass supplies a second, lexical check.
      for(let i=0;i<a.length;i++){
        const src=a[i][0];
        if(!/^[A-Za-z][a-z]{4,18}$/.test(src) || !src.includes("c"))continue;
        const ends=i===0 || i+1===a.length;
        const choices=b.filter(([t],j)=>{
          if(t===src || t.length!==src.length ||
             ![...src].every((q,k)=>q===t[k] || q==="c" && t[k]==="e"))return false;
          const near=k=>{
            if(!a[i+k] || !b[j+k])return false;
            const v=a[i+k][0],other=b[j+k][0];
            return v===other || v==="ct" && other==="et" && a[i+k+1]?.[0]==="al";
          };
          if(ends ? !near(i?-1:1) || !near(i?-2:2) : !near(-1) || !near(1))return false;
          return other.words.some(w=>w.conf>=87 && w.text.replace(/[^a-zA-Z]/g,"")===t);
        });
        if(choices.length===1)(row.scanWords??=[]).push([src,choices[0][0]]);
      }
      const changes=[];
      for(let i=1;i<a.length-1;i++){
        const cur=a[i],joined=cur[0]==="f" && i+2<a.length && /^\s+$/.test(
          row.text.slice(cur.index+1,a[i+1].index));
        const end=joined?i+1:i, word=cur[0]+(joined?a[end][0]:"");
        if(!possibleLigature.test(word) || !/^[a-z]{3,18}$/.test(word))continue;
        const choices=b.filter((t,j)=>j && j+1<b.length && b[j-1][0]===a[i-1][0] &&
          b[j+1][0]===a[end+1][0] && /^[a-z]+$/.test(t[0]) && t[0].length===word.length+1 &&
          t[0].replace(/f[fil]/,"f")===word &&
          other.words.some(u=>u.conf>=93 && u.text.replace(/[^a-zA-Z]/g,"")===t[0]));
        if(choices.length===1){
          changes.push([cur.index,a[end].index+a[end][0].length,choices[0][0]]);
          i=end;
        }
      }
      if(!changes.length)continue;
      for(const [i,j,t] of changes.reverse())row.text=row.text.slice(0,i)+t+row.text.slice(j);
      row.words=row.text.split(/\s+/).map(text=>({text,conf:row.conf}));
      n+=changes.length;
    }
    return n;
  }

  // Collect support within this document, never across files or from a
  // translated string. Scanners can mix baseline and subscript digits
  // within one formula. Require evidence of a lowered digit before
  // inferring the script style of the same plain-text sequence.
  function scanVocabulary(pages) {
    const entries=[],seen=new Map(),ambiguous=new Set();
    // Repeated, case-sensitive empirical formulas. Do not infer a
    // chemical identity from the paper's topic or a translated word.
    const compounds=new Map(),pairs=new Map(),phases=new Map(),kelvin=new Map();
    const vocab=new Map(),pressures=new Set();
    let amorphous=false;
    const compound=/(?<![\p{L}\d₀-₉])(?:[A-Z][a-z]?[1-9₁-₉]?){2,6}(?![\p{L}\d₀-₉])/gu;
    const pair=/\b(c[a-z]{4,17})\b/g;
    const oxide=/(?<![\p{L}\d₀-₉])([A-Z][a-z]?)([1-9₁-₉])O([1-9₁-₉])(?![\p{L}\d₀-₉])/gu;
    const plain=s=>s.normalize("NFKC");
    for(const page of pages){
      for(const [index,block] of (page.layout?.blocks||[]).entries()){
        if(!block.lines?.length || !block.lines.every(l=>l.ocr) || page.texts[index]!==block.text)continue;
        entries.push({page,block,index});
        if(/\b(?:amorphous|glassy|non[- ]?crystalline)\b/i.test(block.text))amorphous=true;
        for(const line of block.lines){
          if(!(line.conf>=86))continue;
          for(const w of new Set(line.text.match(/\b[A-Za-z][a-z]{4,18}\b/g)||[]))
            vocab.set(w,(vocab.get(w)||0)+1);
          for(const [,atom,digit]of line.text.matchAll(/\b(?:log |vs\. |and )(p[A-Z][a-z]?)([₁-₉])(?![\p{L}₀-₉0-9])/gu))
            if(FulltextText.isElementSymbol(atom.slice(1)))pressures.add(atom+plain(digit));
          if(line.conf>=90)for(const [,n]of line.text.matchAll(/\b(1\d{3})\s*K\b/g)){
            const support=kelvin.get(n)||new Set();
            support.add(line);
            kelvin.set(n,support);
          }
          for(const [,c]of plain(line.text).matchAll(/α[-–]([A-Z][a-z]?[1-9]O[1-9])\b/g))
            phases.set(c,(phases.get(c)||0)+1);
          for(const [value]of line.text.matchAll(compound)){
            if(!/[1-9₁-₉]/.test(value) ||
                !value.match(/[A-Z][a-z]?/g)?.every(FulltextText.isElementSymbol))continue;
            const key=plain(value),hit=compounds.get(key)||{sub:false,lines:new Set()};
            hit.sub||=/[₁-₉]/.test(value);
            hit.lines.add(line);compounds.set(key,hit);
          }
          for(const m of line.text.matchAll(/\b([A-Za-z]{3,18}) (?=[a-z]{4,18}\b)/g)){
            const key=m[0].toLowerCase()+line.text.slice(m.index+m[0].length).match(/^[a-z]+/)[0];
            pairs.set(key,(pairs.get(key)||0)+1);
          }
          for(const [s,atom,k,n] of line.text.matchAll(oxide)){
            if(!FulltextText.isElementSymbol(atom) && atom!=="M")continue;
            const key=atom+plain(k)+"O", v=seen.get(key) || {n:plain(n),lines:new Set(),subscript:false};
            if(v.n!==plain(n))ambiguous.add(key);
            v.lines.add(line);
            if(/[₁-₉]/.test(s))v.subscript=true;
            seen.set(key,v);
          }
        }
      }
    }
    const script=(a,k,n)=>a+"<sub>"+plain(k)+"</sub>O<sub>"+plain(n)+"</sub>";
    let corrected=0;
    for(const item of entries){
      const {block}=item;
      let t=block.text;
      for(const line of block.lines)for(const [source,value] of line.scanWords||[]){
        if(vocab.get(source)!==1 || !(vocab.get(value)>=2) || t.indexOf(source)!==t.lastIndexOf(source))continue;
        const changed=t.replace(new RegExp("\\b"+source+"\\b"),value);
        if(changed!==t){corrected++;t=changed;}
      }
      item.original=t;
    }
    const edits=scanCitations(entries);
    indexEdits(entries,pressures,edits);
    for(const {page,block,index,original} of entries){
      const s=block.text;
      let t=original;
      for(const [part,raised] of edits.get(block)||[]){
        t=t.replace(part,raised);corrected++;
      }
      // Apply only a subscript that also occurs explicitly on this
      // pressure variable. Do not infer a different chemical symbol.
      t=t.replace(/\blog p[A-Z][a-z]?[1-9₁-₉]\s+(?:vs\.|and)\s+(?:log )?p[A-Z][a-z]?[1-9₁-₉](?![\p{L}₀-₉0-9])/gu,
        pair=>pair.replace(/(p[A-Z][a-z]?)([1-9₁-₉])/g,(term,p,d)=>
          pressures.has(plain(term))?p+"<sub>"+plain(d)+"</sub>":term));
      // A rare lower-case OCR spelling with a missing horizontal
      // stroke may have a unique frequent counterpart after the same
      // word. Exclude proper nouns, tokens with digits and acronyms.
      t=t.replace(pair,(raw,w,i)=>{
        const p=t.slice(Math.max(0,i-20),i).match(/\b([A-Za-z]{3,18}) $/)?.[1];
        if(!p)return raw;
        const k=p.toLowerCase()+" "+w,other=p.toLowerCase()+" e"+w.slice(1);
        if(pairs.get(k)!==1 || !(pairs.get(other)>=4))return raw;
        corrected++;
        return "e"+w.slice(1);
      });
      if(!/\b(?:variable|stoichiometr\w*|deficien\w*|vacanc\w*|[xyz])\b/i.test(s) && !/O[xy]\b/.test(s))
        t=t.replace(/(?<![\p{L}\d₀-₉])([A-Z][a-z]?)zO([1-9₁-₉z])([A-Z][a-z]?)?(?![\p{L}\d₀-₉])/gu,(raw,a,n,tail="")=>{
          const hits=[...compounds].filter(([k,v])=>v.sub && k.startsWith(a) &&
            new RegExp("^"+a+"[1-9]O"+(n==="z"?"[1-9]":plain(n))+tail+"$").test(k));
          if(hits.length!==1 || hits[0][1].lines.size<(n==="z"?6:4))return raw;
          corrected++;
          return hits[0][0].replace(/\d/g,d=>"<sub>"+d+"</sub>");
        });
      if(!amorphous && block.lines.some(l=>l.phaseCheck))
        t=t.replace(/\ba[-–](([A-Z][a-z]?)[1-9₁-₉]O[1-9₁-₉])(?![\p{L}\d])/gu,(v,c,atom)=>{
          if(!(phases.get(plain(c))>=5) || !block.lines.some(l=>l.phaseCheck===atom && l.text.includes(v)))return v;
          corrected++;
          return "α"+v.slice(1);
        });
      t=t.replace(compound,raw=>{
        const hit=compounds.get(plain(raw));
        if(!hit || !hit.sub || hit.lines.size<2 && !/[₁-₉]/.test(raw))return raw;
        return plain(raw).replace(/\d/g,d=>"<sub>"+d+"</sub>");
      });
      t=t.replace(oxide,(raw,a,k,n)=>{
        const v=seen.get(a+plain(k)+"O");
        return v?.subscript && (v.lines.size>=2 || /[₁-₉]/.test(raw)) ? script(a,k,n) : raw;
      });
      // A lowercase z resembles a lowered 3 on old scans. Exclude
      // variable stoichiometry, ambiguous counts and isolated guesses.
      if(!/\b(?:variable|stoichiometr\w*|deficien\w*|vacanc\w*|[xyz])\b/i.test(s) && !/O[xy]\b/.test(s))
        t=t.replace(/(?<![\p{L}\d₀-₉])([A-Z][a-z]?)([1-9₁-₉])[O0]z(?![\p{L}\d₀-₉])/gu,(raw,a,k)=>{
          const key=a+plain(k)+"O",v=seen.get(key);
          if(!v?.subscript || v.n!=="3" || v.lines.size<4 || ambiguous.has(key))return raw;
          corrected++;
          return script(a,k,"3");
        });
      // In a numeric temperature slot, a one-pixel stem may become
      // an I, l or vertical bar. Require separate, clear occurrences in
      // this paper. Do not infer units or change a valid three-digit value.
      if(block.lines.every(l=>l.conf>=82)){
        t=t.replace(/\b(at|to|above|below|and|from|between)\s+([Il|])(\d{3})(?=\s*K\b)/gi,
          (raw,prefix,stem,rest)=>{
            if(!/^[Il|]$/.test(stem) || !(kelvin.get("1"+rest)?.size>=2))return raw;
            corrected++;
            return prefix+" 1"+rest;
          });
        // A decimal coefficient and a multiplication sign distinguish
        // scientific notation from temperatures and ordinary ranges.
        t=t.replace(/(\b\d(?:\.\d+)?\s*×\s*10)[−-](\d{1,2})(?![\da-zA-Z]|[.,]\d|[-–−]\d)/g,
          (raw,base,exponent)=>base+"<sup>−"+exponent+"</sup>");
      }
      t=t.replace(/([∆Δ][A-Z])°(?=\s*=\s*[A-Z])/g,"$1<sup>°</sup>")
        .replace(/\b1\s*(?::\s*10[–−-]\d{1,2}\s*){3,}(?:to\s+10[–−-]\d{1,2})?(?!\d)/g,
          series=>series.replace(/10[–−-](\d+)/g,"10<sup>−$1</sup>"));
      if(t!==s)page.texts[index]=block.text=t;
    }
    return corrected;
  }

  // A complete bibliography is intentionally retained as source ink.
  // A reference label by itself cannot excuse a missed paragraph.
  function scanReferences(rows,regions) {
    const ref=(regions||[]).filter(r=>r.role==="reference" && r.score>=.75);
    if(!ref.length)return false;
    const numbers=[];
    for(const l of rows){
      const inside=ref.some(r=>intersection(l.rect,r.rect)>=.70*width(l.rect)*height(l.rect));
      if(!inside){
        if(/^\d{1,5}$/.test(l.text) && ref.every(r=>l.rect[3]<=r.rect[1] || l.rect[1]>=r.rect[3]))continue;
        if(!l.keepInk || l.text.length>65 || words(l.text).length>8)return false;
        continue;
      }
      if(!l.keepInk)return false;
      const match=l.text.match(/^(?:\[(\d{1,3})\]|(\d{1,3})\.)(?:\s|$)/);
      if(match && l.conf>=90)numbers.push(Number(match[1]||match[2]));
    }
    return numbers.some((n,i)=>numbers[i+1]===n+1 && numbers[i+2]===n+2 && numbers[i+3]===n+3);
  }

  function safeScanBox(block,keep) {
    if(block.lines?.[0]?.scanStart)block.box[1]=Math.max(block.box[1],block.rect[1]);
    if(block.lines?.at(-1)?.scanStop)block.box[3]=Math.min(block.box[3],block.rect[3]);
    for(const rect of keep) {
      if (!intersection(block.box,rect)) continue;
      if (rect[3]<=block.rect[1]+.25) block.box[1]=Math.max(block.box[1],rect[3]);
      else if (rect[1]>=block.rect[3]-.25) block.box[3]=Math.min(block.box[3],rect[1]);
      else if (intersection(block.rect,rect)>1) return false;
    }
    return block.box[3]-block.box[1]>3;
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
      // Old figure captions can leave a short, flush-left final
      // clause in a new or unassigned OCR region. A capitalized
      // table header or the beginning of a new figure is not a tail.
      if(r.ocr && n.ocr && !r.equation && !n.equation && !r.keepInk && !n.keepInk &&
          !r.identifier && !n.identifier && !r.scanHeading && !n.scanHeading &&
          r.conf>=88 && n.conf>=86 && dy>=-.16*size && dy<=size*.46 &&
          Math.min(r.size,n.size)>=size*.58 && r.text.length>=36 &&
          /^(?:fig(?:ure)?s?\.?|plate|scheme)\s*(?:[IVX]+|\d+)/i.test(r.text) &&
          !/[.!?;:]$/.test(r.text) && /^(?:[a-z]{2,}\b)/.test(n.text) &&
          Math.abs(r.rect[0]-n.rect[0])<size && width(n.rect)<width(r.rect)*.84 &&
          (r.paraID>=0 && r.paraID===n.paraID ||
           n.paraID===-1 && !n.ai && /\b(?:the|data|using|from|with|of|for|in|and)$/.test(r.text) &&
           /^(?:the|data|in|of|from|at|with|for|measured|calculated|obtained|shown)\b/.test(n.text))){
        n.scanWrap=true;
        if(n.size<r.size*.64)n.size=r.size*.75;
      }
      if(r.ocr && n.ocr && !r.equation && !n.equation && !r.identifier && !n.identifier &&
          r.conf>=84 && n.conf>=84 && dy>=-.12*size && dy<=size*.82 &&
          Math.min(r.size,n.size)>=size*.64 && r.rect[0]<n.rect[2] && n.rect[0]<r.rect[2]){
        const same=r.paraID>=0 && r.paraID===n.paraID || r.ai && r.ai===n.ai;
        const caption=scanCaption.test(r.text) && !scanCaption.test(n.text) && same &&
          (r.text.length>15 || /^(?:table|figure) (?:\d+|[IVX]+)\.?$/i.test(r.text)) &&
          Math.abs(r.rect[0]+r.rect[2]-n.rect[0]-n.rect[2])<size*2.5;
        if(!same && r.paraID===-1 && !r.ai && n.scanBody && r.text.length<90 &&
            !scanCaption.test(r.text) && /^[A-Z][A-Za-z -]+[a-z]$/.test(r.text) &&
            words(r.text).filter(w=>/^[A-Z]/.test(w)).length>=3 &&
            /^[A-Z][a-z]/.test(n.text) && Math.abs(r.rect[0]-n.rect[0])<size)
          r.scanHeading=true;
        if(r.scanHeading || n.scanHeading)continue;
        if(caption || same && dy<size*.57 && Math.abs(r.rect[0]-n.rect[0])<size*1.8 &&
           !/[.!?]$/.test(r.text) && (n.scanUnitTail || n.scanBody && /^[a-z]/.test(n.text)))
          n.scanWrap=true;
      }
      if (dy< -size*.25 || dy>size*1.06 || Math.abs(r.rect[0]-n.rect[0])>size*2 ||
          Math.min(r.size,n.size)<size*.71 || r.text.length<20) continue;
      // Do not propagate a tall ink box from one paragraph to the next.
      if (!(r.ocr && n.ocr && r.paraID>=0 && n.paraID!==r.paraID))r.size=n.size=size;
      if (!/[.!?。！？:]$/.test(r.text) || dy<size*.65 && r.paraID===n.paraID) r.paragraphEnd=false;
      if (n.scanBody && /\b[a-z]{2,}[-‐]$/.test(r.text) && /^[a-z]{2}/.test(n.text) &&
          !/\b(?:well|high|long|low|non|pre|self|time|two|three|room|temperature|water|solid|liquid|iron)[-‐]$/.test(r.text))
        r.dehyphenate=true;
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

  return { rows, inspect, repair, available, align, priority, probeAt, inkSymbol, isProse, intersection, normalize,
    readingOrder, mergeScanPrefixes, scanRows, scanGaps, scanGapLine, scanReferences, safeScanBox, scanVocabulary, needsWordCheck, checkWords,
    raisedCandidate, raisedGroups, raisedReading, confirmRaised, indexPair, loweredInk };
})();
