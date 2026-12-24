/* global FulltextText */
"use strict";

// Decide whether a text-like fragment is part of a paragraph before
// paragraph grouping, equation detection, or translation can consume it.
var FulltextReading = (() => {
  const plain=s=>FulltextText.plain(s).trim();
  const bounds=(a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
  const locked=(line,cells,refs)=>!line || line.rotation || line.ocr || line.identifier ||
    line.tableCell || cells.has(line) || refs.has(line);
  // A journal may paint a large symbol and a smaller centred letter
  // separately, then place a heading on the same baseline. The letter
  // belongs to the icon. Keep both its ink and its backing glyph intact.
  function afterBadge(line,prev,cells,refs) {
    if(!prev || locked(line,cells,refs) || !/^[*●■◆★✱]$/u.test(plain(prev.text)) ||
       !/^[A-Z]\s+[A-Z][a-z]{2,}/.test(line.text) || !line.glyphBoxes?.length)return line;
    const [initial,first,...tail]=line.glyphBoxes;
    const [x,y,r,b]=prev.rect;
    if(!first || initial[0]!==line.text[0] || initial[1]<x || initial[3]>r ||
       initial[2]<y || initial[4]>b || initial[4]-initial[2]>.86*line.size ||
       first[1]<r+.12*line.size || first[1]-initial[3]<.5*line.size ||
       first[2]>b || first[4]<y || r-x>line.size*2)return line;
    return {...line,text:line.text.replace(/^[A-Z]\s+/,""),
      rect:[first[1],...line.rect.slice(1)],glyphBoxes:[first,...tail]};
  }
  // Typesetters sometimes place an entire logarithm argument over its
  // base. Reading that upper row as a single superscript flattens pairs
  // of indices drawn at the same x. Recover their *local* baselines and
  // write the parenthesized argument after the log base, as one formula.
  function stackedLog(line,cells,refs) {
    if(!line.text.includes("<sup>(") || !line.glyphBoxes?.length || locked(line,cells,refs))return line;
    const pattern=/(?<![A-Za-z])log\s*<sub>(\d{1,3})<\/sub>\s*<sup>\(([A-Za-zα-ωΑ-Ω]\d{2,6})\/([A-Za-zα-ωΑ-Ω]\d{2,6})\)<\/sup>/giu;
    const cellsOf=line.glyphBoxes;
    const text=line.text.replace(pattern,(original,base,a,b)=>{
      const token="("+a+"/"+b+")";
      const hits=[];
      for(let i=0;i+token.length<=cellsOf.length;i++){
        if(cellsOf[i][0]!=="(")continue;
        const g=cellsOf.slice(i,i+token.length);
        if(g.map(c=>c[0]).join("")===token)hits.push(g);
      }
      if(hits.length!==1)return original;
      const g=hits[0],size=line.size;
      const term=row=>{
        const [letter,...digits]=row;
        const middle=box=>(box[2]+box[4])/2;
        const moved=digits.map(box=>({box,dy:(middle(box)-middle(letter))/size}));
        const high=moved.filter(c=>c.dy<-.12 && c.dy>-.58).map(c=>c.box);
        const low=moved.filter(c=>c.dy>.09 && c.dy<.5).map(c=>c.box);
        if(!high.length || !low.length || high.length+low.length!==digits.length ||
           Math.abs(high[0][1]-low[0][1])>.14*size ||
           Math.abs(letter[3]-low[0][1])>.25*size)return;
        for(const band of [high,low]){
          if(band.some((c,j)=>Math.abs(middle(c)-middle(band[0]))>.09*size ||
             (j && Math.abs(c[1]-band[j-1][3])>.16*size)))return;
        }
        const digitsOf=band=>band.map(c=>c[0]).join("");
        return letter[0]+"<sub>"+digitsOf(low)+"</sub><sup>"+digitsOf(high)+"</sup>";
      };
      const numerator=term(g.slice(1,1+a.length));
      const denominator=term(g.slice(2+a.length,-1));
      return numerator && denominator
        ? "log<sub>"+base+"</sub>("+numerator+"/"+denominator+")" : original;
    });
    return text===line.text ? line : {...line,text};
  }

  function reunite(parts,text){
    const first=parts[0],last=parts.at(-1);
    return {...first,text,rect:parts.map(l=>l.rect).reduce(bounds),
      paragraphEnd:last.paragraphEnd,dehyphenate:last.dehyphenate,
      equation:false,inlineStack:true,proseTail:true,
      glyphBoxes:parts.flatMap(l=>l.glyphBoxes||[]),
      bitmapRects:parts.flatMap(l=>l.bitmapRects||[]),ruleRects:parts.flatMap(l=>l.ruleRects||[])};
  }

  // Older TeX PDFs draw a radical as a hook plus several identical
  // extension glyphs. Verify the roof and *all* operands geometrically.
  // A literal "ffi" ligature, or a freestanding radical, is not enough.
  function inlineRoot(lines,i,cells,refs){
    const a=lines[i],em=a.size;
    if(!a.glyphBoxes?.length || !/[a-z]{3,}\s/.test(plain(a.text)))return;
    const roof=/(?:ffi){2,}$/;
    const integrated=roof.test(a.text);
    const component=integrated && /\b(?:Re|Im)\s*(?:ffi){2,}$/.test(a.text);
    if(!component && !/[=≈]/.test(a.text))return;
    const head=integrated?a:lines[i+1];
    if(!head || !roof.test(head.text))return;
    const bar=head.glyphBoxes?.filter(g=>g[0]==="ffi");
    if(!bar || bar.length<2 || !integrated && !/^(?:ffi)+$/.test(head.text))return;
    const x=bar[0][1],end=bar.at(-1)[3],top=bar[0][2];
    if(bar.some((g,j)=>Math.abs(g[2]-top)>em*.16 || j && Math.abs(g[1]-bar[j-1][3])>em*.25))return;
    for(const stacked of [false,true]){
      const j=i+(integrated?1:2),num=lines[j],den=stacked?lines[j+1]:null;
      const k=j+(stacked?2:1),hook=lines[k],b=lines[k+1];
      if(!b || !/^[pqr√]$/.test(hook.text) || !(/^[.,;:)]/.test(b.text) || component && /^[a-z]{3,}\b/.test(b.text)) ||
         !/[a-z]{3,}/i.test(plain(b.text)) || Math.abs(hook.rect[1]-top)>.22*em ||
         Math.abs(hook.rect[2]-x)>.25*em || Math.abs(end-b.rect[0])>(component ? .8 : .45)*em ||
         Math.abs(a.rect[3]-b.rect[3])>em*.62)continue;
      const parts=lines.slice(i,k+2),base=a.glyphBoxes.filter(g=>g[0]!=="ffi").at(-1);
      if(!base || Math.abs(base[3]-hook.rect[0])>(component ? .9 : .45)*em ||
         parts.some(l=>locked(l,cells,refs) || !l.glyphBoxes?.length))continue;
      const operands=stacked?[num,den]:[num];
      if(operands.some(l=>l.rect[0]<x-em*.27 || l.rect[2]>end+em*.27 ||
          l.rect[1]<top+em*.18 || l.rect[3]>top+em*3.4 || !/^[\p{L}\d′″+−·×^().\s-]+$/u.test(plain(l.text)) ||
          /[a-z]{4,}/.test(plain(l.text))))continue;
      if(stacked && (den.rect[1]-num.rect[1]<em*.58 || den.rect[1]-num.rect[3]>em*.6 ||
          Math.abs(num.rect[0]+num.rect[2]-den.rect[0]-den.rect[2])>em*.7))continue;
      const arg=stacked?num.text+"/("+den.text+")":num.text;
      const prefix=a.text.replace(roof,"").trimEnd();
      return {line:reunite(parts,prefix+"√("+arg+")"+(/^[a-z]/.test(b.text)?" ":"")+b.text),end:k+1};
    }
  }

  // Some justified lines are split at every large space. Only bridge
  // uniform gaps across a prose list containing a subscripted compound.
  function spacedList(lines,i,cells,refs){
    const a=lines[i],em=a.size;
    if(!/^[a-z]{3,}$/.test(a.text) || locked(a,cells,refs))return;
    const parts=[a];let gap;
    for(let j=i+1;j<lines.length && j<i+10;j++){
      const b=lines[j],dx=b.rect[0]-parts.at(-1).rect[2];
      if(locked(b,cells,refs) || Math.abs(b.size-em)>.1*em ||
         Math.abs(b.rect[1]-a.rect[1])>.22*em || Math.abs(b.rect[3]-a.rect[3])>.3*em ||
         dx<1.1*em || dx>4.2*em || gap!=null && Math.abs(dx-gap)>.2*em ||
         !/^(?:[a-z]{2,}\.?|[A-Za-z\d().,]+)$/.test(plain(b.text)))break;
      gap??=dx;parts.push(b);
    }
    if(parts.length<4 || !/^(?:and|or)$/.test(parts.at(-1).text) ||
       !parts.some(l=>(l.text.match(/<sub>/g)||[]).length>=3))return;
    const tail=lines[i+parts.length];
    if(locked(tail,cells,refs) || Math.abs(tail.rect[0]-a.rect[0])>em ||
       Math.abs(tail.rect[1]-a.rect[3])>em*.55 || !/<sub>/.test(tail.text) ||
       !/^[A-Za-z\d().,]+\.$/.test(plain(tail.text)))return;
    const line=reunite(parts,parts.map(l=>l.text).join(" "));
    line.paragraphEnd=false;tail.equation=false;tail.proseTail=true;
    return {line,end:i+parts.length-1};
  }

  // A fraction in an exponential can be emitted in two orders: an
  // independent denominator line, or a low run between two high ones.
  // Recover it only when the complete numerator is over the denominator.
  function exponential(line,lower) {
    if (!line.glyphBoxes?.length) return;
    const match=line.text.match(/\bexp\s*\(\s*((?:<\/?su[bp]>|[\d.−±+RT\s-])+)$/);
    if (!match || !match[1].includes("<sup>")) return;
    const raw=plain(match[1]).replace(/\s/g,""), em=line.size;
    const all=line.glyphBoxes.slice(-raw.length);
    // Reader coordinates can arrive in baseline order even when the
    // markup interleaves the centered denominator with the numerator.
    const printed=all.map(g=>g[0]).join("");
    if(printed!==raw && (lower || !raw.includes("RT") || !printed.includes("RT") ||
        printed.replace("RT","")!==raw.replace("RT","")))return;
    const den=lower?.glyphBoxes || all.filter(g=>/^[RT]$/.test(g[0]));
    const num=all.filter(g=>!den.includes(g)).sort((a,b)=>a[1]-b[1]);
    if(den.map(g=>g[0]).join("")!=="RT" || num.length<2 ||
        num.length+den.length!==raw.length+(lower?2:0))return;
    const x0=num[0][1],x1=num.at(-1)[3],mid=(den[0][1]+den[1][3])/2;
    const y=g=>(g[2]+g[4])/2;
    const baseline=y(den[0]);
    if(den[0][1]<x0-em*.1 || den[1][3]>x1+em*.1 || Math.abs(mid-(x0+x1)/2)>em*.55 ||
        Math.abs(y(den[1])-baseline)>em*.2 || num.some((g,j)=>baseline-y(g)<em*.32 ||
        baseline-y(g)>em*1.65 || j && g[1]-num[j-1][3]>em*.24))return;
    const value=num.map(g=>g[0]).join("");
    if(!/^[−+-]?\d+(?:\.\d+)?(?:±\d+(?:\.\d+)?)?$/.test(value))return;
    const prefix=line.text.slice(0,match.index);
    return prefix+"exp("+(value.includes("±")?"("+value+")":value)+"/RT";
  }

  // The reader can end a line at a stacked fraction, then start the
  // "next line" inside the first one. Join only where the denominator
  // physically sits below the numerator and the text returns to prose.
  // Some PDFs paint the comparison and star, both bases, and the two
  // subscripts in four separate runs. Resolve only a *repeated* symbol,
  // with one index below each base and prose on the very same baseline.
  function pairedThreshold(lines,i,cells,refs) {
    const op=lines[i];
    if(!/^[≤≥<>][*∗]$/.test(op.text))return;
    const parts=lines.slice(i,i+4);
    if(parts.length!==4 || parts.some(l=>locked(l,cells,refs) || !l.glyphBoxes?.length))return;
    const [,bases,low,tail]=parts, em=bases.size;
    const base=/^([A-Za-zα-ωΑ-Ω])\1$/u.exec(bases.text)?.[1];
    const sub=/^<sub>([a-zA-Z]{1,6})<\/sub>\s*((?:and|or|when|while|with)\s+.+)$/u.exec(tail.text);
    if(!base || !sub || sub[1]!==plain(low.text) || low.size>=em*.9 ||
        Math.abs(em-tail.size)>em*.13 || !/[a-z]{4}/.test(sub[2]) ||
        bases.glyphBoxes.length!==2 || op.glyphBoxes.length!==2)return;
    const [a,b]=bases.glyphBoxes,[sign,star]=op.glyphBoxes;
    const first=low.glyphBoxes[0],second=tail.glyphBoxes[0];
    if(!(a[3]<sign[1] && low.rect[2]<=sign[1]+em*.2 && sign[3]<=b[1]+em*.2 &&
        Math.abs(a[2]-b[2])<em*.2 && Math.abs(a[2]-sign[2])<em*.45 &&
        Math.abs(a[3]-first[1])<em*.4 && Math.abs(b[3]-second[1])<em*.4 &&
        Math.abs(star[1]-second[1])<em*.4 && first[2]-a[2]>em*.2 && first[2]-a[2]<em &&
        Math.abs(first[2]-second[2])<em*.2 && second[2]-star[2]>em*.3 && second[2]-star[2]<em*1.25))return;
    const term=base+"<sub>"+sub[1]+"</sub>";
    return {end:i+3,line:{...reunite(parts,term+" "+sign[0]+" "+term+"<sup>"+star[0]+"</sup> "+sub[2]),
      size:em,mathExtOnly:false,ai:tail.ai||bases.ai}};
  }

  function joinStacks(lines,cells,refs) {
    const merged=[];
    const variable=s=>s.replace(/[\u02b9′]/g,"′").replace(/([α-ωΑ-Ω])′(\d)′(?=\d)/gu,"$1″$2")
      .replace(/′′/g,"″").replace(/([α-ωΑ-Ω][′″])(\d+(?:\.\d+)?\s*[A-Za-z]+)/gu,"$1<sub>$2</sub>");
    for (let i=lines.length-1;i>=0;i--) {
      const l=lines[i],next=lines[i+1];
      if(!l.text.includes("exp") || locked(l,cells,refs))continue;
      const separate=next && plain(next.text)==="RT" && !locked(next,cells,refs);
      const tail=separate?lines[i+2]:next;
      if(locked(tail,cells,refs) || !/^(?:[km]?J\s*\/\s*mol\s*)?\)/i.test(plain(tail.text)))continue;
      const same=Math.abs(tail.rect[3]-l.rect[3])<l.size*.65 && Math.abs(tail.rect[0]-l.rect[2])<l.size*.75;
      const wrapped=tail.rect[1]>l.rect[1] && tail.rect[1]-l.rect[3]<l.size &&
        Math.abs(tail.rect[0]-l.rect[0])<l.size*2;
      if(!same && !wrapped)continue;
      const value=exponential(l,separate?next:null);
      if(!value)continue;
      const n=(separate?2:1)+(same?1:0);
      const text=same ? value+(/^\)/.test(tail.text)?"":" ")+tail.text : value;
      lines.splice(i,n,reunite(lines.slice(i,i+n),text));
    }
    for(let i=0;i<lines.length;i++){
      const bundle=inlineRoot(lines,i,cells,refs) || spacedList(lines,i,cells,refs) ||
        pairedThreshold(lines,i,cells,refs);
      if(bundle){merged.push(bundle.line);i=bundle.end;continue;}
      const b=lines[i];
      const a=merged.at(-1),em=a?.size;
      // A citation printed just after a subscript may occupy a separate
      // high text run. Require another raised reference in the same list
      // and a return to prose on the next physical line.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) && !locked(lines[i+1],cells,refs) &&
         !a.equation && /^\d{1,3}[a-z]?$/.test(b.text) && b.size>em*.4 && b.size<em*.82 &&
         /<\/sub>$/.test(a.text) && /<sup>[\d,–-]+<\/sup>/.test(a.text) &&
         Math.abs(b.rect[0]-a.rect[2])<em*.18 && b.rect[3]<a.rect[3]-em*.22 &&
         Math.abs(b.rect[1]-a.rect[1])<em*.35 && /^[a-z]{2,}\b/.test(lines[i+1].text) &&
         Math.abs(lines[i+1].rect[0]-a.rect[0])<em && lines[i+1].rect[1]>a.rect[1]+em*.6 &&
         lines[i+1].rect[1]-a.rect[3]<em*.75){
        merged[merged.length-1]={...reunite([a,b],a.text+"<sup>"+b.text+"</sup>"),paragraphEnd:false};
        continue;
      }
      // A single Greek base may be classified as a display if the reader
      // breaks before its raised prime. Reattach only a contiguous prose
      // run on the same baseline, never an adjacent plot or table cell.
      if (!locked(a,cells,refs) && !locked(b,cells,refs) &&
          /^[α-ωΑ-Ω]$/u.test(a.text) && /^[′″‴ʹʺ]/u.test(b.text) && /[a-z]{3,}/.test(plain(b.text)) &&
          Math.abs(a.rect[2]-b.rect[0])<.15*em && Math.abs(a.rect[3]-b.rect[3])<.24*em &&
          Math.abs(b.size-em)<.14*em) {
        merged[merged.length-1]=reunite([a,b],a.text+b.text);
        continue;
      }
      // A superscript citation can start a separate PDF text run in a
      // list of chemical formulas. Reattach it only on the same baseline.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) && /<\/sub>$/.test(a.text) &&
          /<sup>[\d,–-]+<\/sup>/.test(a.text) && /^(?:[A-Z][a-z]?|[([])/.test(a.text) &&
          /^<sup>[\d,–-]+<\/sup>[),; ]/.test(b.text) && /[a-z]{4,}/.test(plain(b.text)) &&
          Math.abs(a.rect[2]-b.rect[0])<.32*em && Math.abs(a.rect[3]-b.rect[3])<.28*em &&
          Math.abs(b.size-em)<.12*em){
        merged[merged.length-1]=reunite([a,b],a.text+b.text);
        continue;
      }
      // Publishers may paint a high index first, then jump back to
      // add a low index. This can repeat within a single prose line.
      const upper=a?.text.match(/[A-Za-zα-ωΑ-Ω] ?<sup>([↑↓±∗*]|[a-z]{1,5}|[α-ωΑ-Ω]|\d{1,2})<\/sup>$/u);
      const lower=upper && b.text.match(/^(<sub>[A-Za-zα-ωΑ-Ω\d+/−-]{1,12}<\/sub>)(?=[\s,.);:—–]|(?:is|was|are|were)\b|$)/u);
      if (!locked(a,cells,refs) && !locked(b,cells,refs) && Math.abs(em-b.size)<em*.12 &&
          lower && !(a.equation && b.equation && !/[a-z]{3}/.test((a.text+b.text).replace(/<su[bp]>.*?<\/su[bp]>/g,""))) &&
          (/[a-z]{2,}/.test(plain(a.text)+" "+plain(b.text)) ||
            /\[\d+\]\s+(?:or|and)\b/.test(b.text))) {
        const hi=a.glyphBoxes?.at(-upper[1].length),lo=b.glyphBoxes?.[0];
        if (hi && lo && Math.abs(hi[1]-lo[1])<em*.5 && lo[2]-hi[2]>em*.25 && lo[2]-hi[2]<em*1.3 &&
            b.rect[0]>a.rect[0] && b.rect[2]>=a.rect[2]-em*.2) {
          const rest=b.text.slice(lower[1].length);
          const text=/^[↑↓±∗*]$/u.test(upper[1]) ? a.text+b.text :
            a.text.slice(0,upper.index+1)+lower[1]+a.text.slice(upper.index+1).trimStart()+
            (/^(?:is|was|are|were)\b/.test(rest)?" ":"")+rest;
          merged[merged.length-1]={...a,text,rect:bounds(a.rect,b.rect),
            paragraphEnd:/[.?!]$/.test(plain(b.text)),dehyphenate:b.dehyphenate,equation:false,
            proseTail:true,inlineStack:true,glyphBoxes:a.glyphBoxes.concat(b.glyphBoxes),
            bitmapRects:[...(a.bitmapRects||[]),...(b.bitmapRects||[])],
            ruleRects:[...(a.ruleRects||[]),...(b.ruleRects||[])]};
          continue;
        }
      }
      if(locked(a,cells,refs) || locked(b,cells,refs) || !a.glyphBoxes?.length || !b.glyphBoxes?.length ||
         Math.abs(em-b.size)>em*.12 || Math.abs(a.rect[3]-b.rect[3])>em*.65 ||
         b.rect[0]<a.rect[0]+em || b.rect[0]>a.rect[2]+em*.3 || b.rect[2]<a.rect[2]+em ||
         !/<su[bp]>/.test(a.text) || !/^<su[bp]>/.test(b.text)) {merged.push(b);continue;}
      let text;
      const top=a.text.match(/=\s*(\|?\s*(?:<sup>[^<]{1,36}<\/sup>[\s′″ʹ]*){1,3}\|?)$/u);
      const bottom=b.text.match(/^<sub>([^<]{1,20})<\/sub>([′″ʹ]*)\s*(\)\s*.*)$/u);
      if(top && bottom && /\b[a-z]{2,}\b/i.test(plain(a.text)) && /[a-z]{2,}/i.test(bottom[3])){
        const num=plain(top[1]).replace(/\s/g,""),den=bottom[1]+bottom[2];
        const base=den[0];
        const g=a.glyphBoxes.slice(-Array.from(num.replace(/″/g,"′′")).length), h=b.glyphBoxes[0];
        const y=v=>(v[2]+v[4])/2;
        if(/^[α-ωΑ-Ωa-zA-Z][′″ʹ\dA-Za-z.]*$/u.test(den) && num.includes(base) &&
           /^[|α-ωΑ-Ωa-zA-Z\d.′″ʹ−+-]+$/u.test(num) && g.length &&
           h[1]>=g[0][1]-em*.18 && h[1]<a.rect[2] && y(h)-Math.min(...g.map(y))>em*.34 &&
           y(h)-Math.min(...g.map(y))<em*1.8) {
          const numerator=variable(num);
          text=a.text.slice(0,top.index)+"= "+(!num.startsWith("|") && /[−+-]/.test(num) ? "("+numerator+")" : numerator)+
            "/"+variable(den)+bottom[3];
        }
      } else if(/[A-Za-zα-ωΑ-Ω]<sub>[\p{L}\d]{1,6}<\/sub>$/u.test(a.text) &&
                /^<sup>[\p{L}\d]{1,6}<\/sup>\s*(?:\[[\d,– -]+\]|[.,;]|\s+[a-z]{2,})/u.test(b.text) &&
                /[a-z]{3,}/.test(plain(a.text)+" "+plain(b.text))){
        const low=a.glyphBoxes.at(-1),high=b.glyphBoxes[0];
        if(Math.abs(high[1]-low[1])<em*.5 && low[2]-high[2]>em*.25)text=a.text+b.text;
      }
      if(!text){merged.push(b);continue;}
      merged[merged.length-1]={...a,text,rect:bounds(a.rect,b.rect),paragraphEnd:b.paragraphEnd,
        dehyphenate:b.dehyphenate,equation:false,proseTail:true,inlineStack:true,
        glyphBoxes:a.glyphBoxes.concat(b.glyphBoxes),
        bitmapRects:[...(a.bitmapRects||[]),...(b.bitmapRects||[])],
        ruleRects:[...(a.ruleRects||[]),...(b.ruleRects||[])]};
    }
    // Keep the identities of layout.lines and block.lines in sync. Later
    // display detection must not reclaim the two original text fragments.
    if(merged.length!==lines.length)lines.splice(0,lines.length,...merged);
  }

  function inlineRows(lines,cells,refs) {
    const result=[];
    for(let i=0;i<lines.length;i++) {
      const a=stackedLog(afterBadge(lines[i],lines[i-1],cells,refs),cells,refs), b=lines[i+1];
      // A justified column may separate an acronym and its raised
      // citation from the remaining words on the very same baseline.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) &&
          /^\([A-Z][A-Z0-9-]{1,9}\)[,;]?<sup>\d[\d,–— −-]{0,30}<\/sup>$/.test(a.text) &&
          /^[a-z]{2,}\s+[a-z]{3}/.test(b.text) &&
          Math.abs(a.size/b.size-1)<.06 && Math.abs(a.rect[3]-b.rect[3])<a.size*.19 &&
          b.rect[0]>=a.rect[2] && b.rect[0]-a.rect[2]<a.size*2.45) {
        const row=reunite([a,b],a.text+" "+b.text);
        row.inlineCitation=true;
        result.push(row);i++;continue;
      }
      // A high radical or its overline can terminate the PDF's line
      // prematurely. Only reconnect a single accented radicand if the
      // next fragment shares the baseline and continues its argument.
      const match=a.text.match(/√[\u0305\u203e]+([\u0303\u0304]?)([α-ωΑ-Ωa-zA-Z])[\u0305\u203e]*$/u);
      if(!match || locked(a,cells,refs) || locked(b,cells,refs) || !a.glyphBoxes || !b.glyphBoxes ||
         !/\b[a-z]{4,}\s/i.test(a.text) || !/^\([α-ωΑ-Ωa-zA-Z]\)/u.test(b.text) ||
         !/[a-z]{4,}/.test(b.text) || Math.abs(a.rect[3]-b.rect[3])>a.size*.22 ||
         Math.abs(a.rect[2]-b.rect[0])>a.size*.18 || Math.abs(a.size-b.size)>a.size*.06) {
        result.push(a);continue;
      }
      const text=a.text.slice(0,match.index)+"√"+match[2]+match[1]+b.text;
      result.push({...a,text,rect:bounds(a.rect,b.rect),paragraphEnd:b.paragraphEnd,
        dehyphenate:b.dehyphenate,glyphBoxes:a.glyphBoxes.concat(b.glyphBoxes),
        bitmapRects:[...(a.bitmapRects||[]),...(b.bitmapRects||[])],
        ruleRects:[...(a.ruleRects||[]),...(b.ruleRects||[])],equation:false});
      i++;
    }
    return result;
  }

  function scientificTails(lines,cells,refs,numbers) {
    const open=l=>!locked(l,cells,refs) && !l.mathExtOnly;
    const neighbor=(a,b)=>open(a) && open(b) && Math.abs(a.size-b.size)<a.size*.12 &&
      Math.abs(a.rect[0]-b.rect[0])<a.size*1.85 &&
      b.rect[1]-a.rect[1]>a.size*.48 && b.rect[1]-a.rect[3]<a.size*.9;
    const atom=/(?:[A-Z][a-z]?<sub>\d+(?:\.\d+)?<\/sub>)/g;
    const many=s=>(s.match(atom)||[]).length>=2;
    const endsInAtom=s=>/[A-Z][a-z]?<sub>\d+(?:\.\d+)?<\/sub>[-‐\u00ad;,]?$/.test(s);
    const startsInAtom=s=>/^[A-Z][a-z]?<sub>\d+(?:\.\d+)?<\/sub>/.test(s);
    for(const [i,l] of lines.entries()){
      if(!open(l))continue;
      const a=lines[i-1],b=lines[i+1],t=plain(l.text),em=l.size;
      if(numbers.some(n=>n.rect[0]>l.rect[0] &&
          n.rect[0]-l.rect[2]<30*em && Math.abs(n.rect[1]-l.rect[1])<em*.85))continue;
      // A short line just above a display is often the end of a
      // paragraph or caption. Require an open sentence in the same
      // column, except for a passive phrase introducing an equation.
      const attached=neighbor(a,l) && !a.equation && !/[.?!]$/.test(plain(a.text));
      const titleRange=attached && (a.ai?.role==="doc_title" && l.ai?.role==="doc_title" ||
        em>12 && a.rect[2]-a.rect[0]>em*18) &&
        /^(?:at|in|from|between)\s+[−+-]?\d+(?:\.\d+)?\s*(?:–|−|-|to|and)\s*\d+(?:\.\d+)?\s*(?:°[CF]|K|[kMG]?Hz|dB|nm|[µμm]?m|%)$/u.test(t);
      if(titleRange){
        l.equation=false;l.proseTail=true;l.titleContinuation=true;a.paragraphEnd=false;
        continue;
      }
      const passive=/^(?:can\s+|may\s+)?be\s+(?:re)?(?:written|expressed|defined|obtained|calculated|given|represented)\s+as[:：]?$/i.test(t);
      const lead=attached && /[a-z]{3}/i.test(plain(a.text)) && (
        /^(?:[a-z]{3,}\s+){0,3}[a-z]{3,}(?:\s+(?:[A-Zα-ω]|\[[\d, –−-]+\]))?[,.:]?(?:\d{1,3}(?:,\d{1,3})*)?$/u.test(t) ||
        /^\((?:fig(?:ure)?|eq(?:uation)?)\.?\s*\d+[a-z]?\)\s+(?:as|by|in|is)[:,]?$/i.test(t) ||
        /^\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\s*[GMk]?Hz\s+at\s+[a-z]\s*=\s*\d+(?:\.\d+)?\s*[µμmn]?m\.$/u.test(t) ||
        many(l.text) && /^(?:by|of|with|\([a-z]\))\s+(?:[A-Z][a-z]?\d*|[·. ])+\.$/.test(t));
      if(passive || lead && (l.equation || b?.equation || numbers.some(n=>n.rect[1]>=l.rect[1] &&
           n.rect[1]-l.rect[3]<em*4 && n.rect[0]>l.rect[2] && n.rect[0]-l.rect[2]<em*34))){
        l.equation=false;l.proseTail=true;
        if(passive)l.displayLead=true;
        if(attached)a.paragraphEnd=false;
        continue;
      }
      if(!l.equation || /[=→⇌↔∑√∫]/u.test(t))continue;
      // A range before a numbered display can be the final object of
      // a sentence on the previous page. Keep it out of the display.
      if(/^[+−-]?\d+(?:\.\d+)?\s*(K|°[CF]|[kMG]?Hz|dB|nm|[µμm]?m|%)\s*[–—−-]\s*[+−-]?\d+(?:\.\d+)?\s*\1\.$/u.test(t) &&
         numbers.some(n=>n.rect[0]>l.rect[2] && n.rect[1]>l.rect[3] && n.rect[1]-l.rect[3]<em*3)){
        l.equation=false;l.proseTail=true;l.edgeQuantity=true;l.paragraphEnd=true;
        continue;
      }
      if(!attached)continue;
      const continues=endsInAtom(a.text) && startsInAtom(l.text);
      const chain=continues && (many(l.text) && /[,;<>≤≥]/.test(t) &&
        (many(a.text) || /[a-z]{3}/.test(plain(a.text))) && neighbor(l,b) &&
        (startsInAtom(b.text) || /^(?:and|or|were|are|was|is)\b/i.test(plain(b.text))) ||
        a.proseTail && /^[A-Z][a-z]?\d+(?:\.\d+)?[.;,]$/.test(t));
      const unit=/^(?:of|at|to|from)\s*[−+-]?\d+(?:\.\d+)?\s*(?:°[CF]|K|[kMG]?Hz|[µμmn]?m|dB|[mk]?V|[mk]?A)(?:\s*\/\s*(?:min|s|h|g|m))?\.$/u.test(t) &&
        /\b[a-z]{3,}\b/i.test(plain(a.text));
      const wordAndSymbol=/^[a-z]{4,}\s+[α-ωΑ-Ω][′″]?\s*\.$/u.test(t) && /\b(?:the|a|an|of|with|for|in)$/i.test(plain(a.text));
      // Preserve a terminal atom printed on a separate baseline, including
      // the slash or alloy dash at the end of the preceding line. Both
      // sides must look like chemistry and share the same prose margin.
      const material=/(?:^|[\s,(])(?:[A-Z][a-z]?\d*[-‐–−/]){1,6}$/u.test(plain(a.text)) &&
        /^(?:[A-Z][a-z]?(?:<sub>\d+(?:\.\d+)?<\/sub>)?){1,6}\.(?:<sup>[\d,–-]+[a-z]?<\/sup>)?$/.test(l.text) &&
        !a.bold && !l.bold && a.rect[2]-a.rect[0]>em*14;
      if(material)l.continuesCompound=true;
      const cited=/^(?:[A-Z][a-z]?){2,5}\.<sup>[\d,–-]+<\/sup>$/.test(l.text) &&
        /\b(?:in|of|on|with|and|the)$/.test(plain(a.text));
      const measured=/^\(\d+(?:\.\d+)?\s*(?:emu|[mk]?A|[mk]?V|[mk]?J|[µμm]?mol)\s*(?:g|kg|m|cm|mol)\s*[−-]\d\)\.$/u.test(t) ||
        /^\([A-ZΑ-Ωα-ω](?:out|ext)\s*:\s*\d+(?:\.\d+)?\s*[µμm]?m,\s*[A-ZΑ-Ωα-ω](?:in|int)\s*:\s*\d+(?:\.\d+)?\s*[µμm]?m\)\.$/u.test(t);
      const panelList=/^(?:\([a-z]\d?[–-][a-z]\d?\)\s*[^;()]{1,30};\s*)+\([a-z]\d?[–-][a-z]\d?\)\s*[^;()]{1,30}\.$/u.test(t) &&
        /\([a-z]\d?[–-][a-z]\d?\)/.test(plain(a.text));
      if(chain || unit || wordAndSymbol || cited || measured || panelList || material){
        l.equation=false;l.proseTail=true;
        if(cited || measured || panelList || material)a.paragraphEnd=false;
        if(chain){
          a.paragraphEnd=false;
          l.continuesCompound=!/[;,]$/.test(a.text);
          if(/[-‐\u00ad]$/.test(a.text))a.wrapAtom=true;
          if(/[-‐\u00ad]$/.test(l.text) && startsInAtom(b?.text||""))l.wrapAtom=true;
          if(!/[.;]$/.test(t))l.paragraphEnd=false;
        }
      }
    }
  }

  // A publisher can paint the words, operators and indices of a display
  // in separate text objects. Translating just the words then erases its
  // signs. Require a right-hand number AND independent operators occupying
  // the same row, not merely chemical terms in a nearby paragraph.
  function protectSplitDisplays(lines,cells,references,numbers) {
    if (!numbers.length) return;
    const ops=lines.filter(l=>!locked(l,cells,references) &&
      /^(?:[A-Za-zα-ωΑ-Ω]\s*)?[=≈⇌→+−](?:\s*[+−])?$/u.test(plain(l.text)));
    if (ops.length<2) return;
    for(const line of lines) {
      if(line.equation || line.proseTail || locked(line,cells,references) || !line.rect) continue;
      const [x,t,r,b]=line.rect, em=line.size, s=plain(line.text);
      if(!(em>0 && r-x>em*6 && b-t<em*2.1) || s.length>145 || /[.:;!?]$/.test(s) ||
          !/\([A-Z1-9]/u.test(s) || /^\s*(?:fig(?:ure)?|table|scheme)\b/i.test(s))continue;
      const percentages=(s.match(/\b(?:wt|at|vol)\.?\s*%/gi)||[]).length>=2;
      const chemistry=!/[a-z]{2}/.test(s) && (s.match(/[A-Z][a-z]?/g)||[]).length>=4;
      if(!(percentages||chemistry) || !numbers.some(n=>n.rect[0]>=r-em && n.rect[0]<=r+em*11 &&
          n.rect[1]<=b+em*1.65 && n.rect[3]>=t-em*.8))continue;
      const hits=ops.filter(o=>o!==line && o.rect[0]>=x-em*.12 && o.rect[2]<=r+em*.12 &&
        Math.min(b,o.rect[3])-Math.max(t,o.rect[1])>em*.3);
      if(hits.some(a=>/[=≈⇌→]/u.test(a.text) &&
          hits.some(c=>Math.abs(c.rect[0]-a.rect[0])>em && /[+−]/u.test(c.text)))) {
        line.equation=true;
        line.splitDisplay=true;
      }
    }
  }

  function resolveProse(lines,cells,references,equationNumbers) {
    scientificTails(lines,cells,references,equationNumbers);
    // A line containing only a reagent list is not a display when it
    // ends in a comma and the next line completes the same list.
    for(let i=0;i<lines.length-1;i++){
      const a=lines[i], b=lines[i+1];
      if(!a.equation || b.equation || locked(a,cells,references) || locked(b,cells,references) ||
         !/<sub>/.test(a.text) || !/<sub>/.test(b.text) || !/[,;]\s*$/.test(a.text) ||
         !/\b(?:and|or|were|was|are|is)\s+[a-z]{3,}/i.test(plain(b.text)) ||
         /[=→⇌↔∑√∫]/u.test(a.text) || Math.abs(a.size-b.size)>a.size*.1 ||
         Math.abs(a.rect[2]-b.rect[2])>a.size*1.5 || Math.abs(a.rect[0]-b.rect[0])>a.size*2 ||
         b.rect[1]<a.rect[1]+a.size*.6 || b.rect[1]-a.rect[3]>a.size*.75 ||
         equationNumbers.some(v=>Math.abs(v.rect[1]-a.rect[1])<a.size*1.5))continue;
      a.equation=false;
      a.paragraphEnd=false;
    }
    // Unnumbered chemistry lists and short formula tails can complete a
    // sentence. Require a matching column and a grammatical neighbour.
    for (const [i,l] of lines.entries()) {
      const a=lines[i-1],b=lines[i+1];
      const isSubCont=/^<sub>/.test(l.text) || (/<sub>/.test(l.text) && /[<>]/.test(FulltextText.plain(l.text)) && !/[=∑√∫]/u.test(FulltextText.plain(l.text)));
      const sizeMin=isSubCont?.62:.85, sizeMax=isSubCont?1.35:1.15;
      if (!l.equation || l.identifier || cells.has(l) || references.has(l) || !a || a.equation ||
          a.identifier || cells.has(a) || references.has(a) || Math.abs(a.rect[0]-l.rect[0])>l.size*1.8 ||
          l.rect[1]<a.rect[1]+l.size*.45 || l.rect[1]-a.rect[3]>l.size*.95 ||
          l.size/a.size<sizeMin || l.size/a.size>sizeMax ||
          equationNumbers.some(n=>Math.abs((n.rect[1]+n.rect[3])-(l.rect[1]+l.rect[3]))<l.size*2.4)) continue;
      const prev=FulltextText.plain(a.text), text=FulltextText.plain(l.text);
      const list=/[:：]$/.test(prev) && /[<>≈≃]\s*$/.test(text) && /(?:°C|wt%|@)/.test(text) &&
        b && Math.abs(b.rect[0]-l.rect[0])<l.size && /[a-z]{4}/.test(b.text);
      const tail=(/\b(?:obtain the|controlling|as high as|up to|of|yielding|at|form(?:ing)?|produc(?:e|es|ing)|generat(?:e|es|ing)|prepar(?:e|ed|ing)|synthesiz(?:e|ed|ing))\s*$/i.test(prev) ||
        /^at\s+[−-]?\d+\s*°[CF]\.$/i.test(text)) &&
        /^[\p{L}\d]/u.test(text) && /\.\s*$/.test(text) && !/[=∑√∫]/u.test(text);
      const wrappedSub=!/[.!?。！？:][”"'’）)\]]*$/.test(prev) && (
        (/^<sub>/.test(l.text) && /<\/sub>\s*$/.test(a.text)) ||
        (/<sub>/.test(l.text) && /[<>]/.test(text) && !/[=∑√∫]/u.test(text) && /\.\s*$/.test(text)));
      // A short chemical at a full-width line end is often the last
      // object of a preposition. The following Eq. reference is prose.
      const object=/\b(?:in|with(?:\s+the)?|of|by|from|to|into|via|on|as)\s*$/i.test(prev) &&
        /<sub>/.test(l.text) && /^[A-Z][A-Za-z0-9()@.·+−–\-\/ ]{1,52}(?:\s+(?:by|in|from|using)\s+Eqs?\.\s*\(\d+[a-z]?\))?\.$/u.test(text);
      const order=/\b(?:order|sequence|ranking)\s+of\s*$/i.test(prev) && /[<>]/.test(text) &&
        /<sub>/.test(l.text) && b && /[<>]/.test(FulltextText.plain(b.text)) &&
        ![b,a].some(v=>v.identifier||references.has(v)||cells.has(v)) &&
        Math.abs(l.rect[0]-b.rect[0])<l.size && b.rect[1]-l.rect[3]<l.size;
      // Parenthesized measured values can occupy a whole line. A second
      // assignment on the next line is still part of the same sentence.
      // Require aligned margins and units on BOTH sides of the soft break.
      const values=/^\(\s*[A-Za-zα-ωΑ-Ω]<sub>/u.test(l.text) && /[,;]$/.test(text) &&
        !/[.?!:]$/.test(prev) && !locked(b,cells,references) && !b.equation &&
        Math.abs(a.rect[0]-l.rect[0])<l.size*.65 && Math.abs(b.rect[0]-l.rect[0])<l.size*.65 &&
        Math.abs(l.rect[2]-b.rect[2])<l.size*1.6 && Math.abs(b.size-l.size)<l.size*.1 &&
        b.rect[1]>l.rect[1]+l.size*.65 && b.rect[1]-l.rect[3]<l.size*.6 &&
        /^[A-Za-zα-ωΑ-Ω]<sub>/u.test(b.text) && /\b(?:is|are|as|for|and|or|were)\b/i.test(plain(b.text)) &&
        [text,plain(b.text)].every(s=>/[=≈]\s*[-−+]?\d+(?:\.\d+)?\s*[a-zA-ZµμΩ°%]+/u.test(s)) &&
        (text.match(/[=≈]/g)||[]).length>=2;
      if(list || tail || wrappedSub || object || order || values) {l.equation=false;l.proseTail=true;}
    }
  }
  // Journal sidebars often place each keyword on its own physical
  // line with no punctuation. Preserve each item's box, but allow it
  // the same usable width as the longest entry in this list.
  function keywordRows(lines,width,cells,refs) {
    const rows=new Map();
    for(let i=0;i<lines.length;i++) {
      const title=lines[i];
      if(!/^key\s*words?\s*[:：]?$/i.test(plain(title.text)) || locked(title,cells,refs))continue;
      const entries=[title];
      for(const l of lines.slice(i+1,i+17)) {
        const prev=entries.at(-1),size=title.size;
        if(locked(l,cells,refs) || l.equation || Math.abs(l.size-size)>size*.12 ||
           Math.abs(l.rect[0]-title.rect[0])>size*.54 || l.rect[2]-l.rect[0]>width*.34 ||
           l.rect[1]-prev.rect[1]<size*.84 || l.rect[1]-prev.rect[3]>size*.9 ||
           /[,;:。；，：\-‐–]$|^(?:abstract|introduction|references)\b/i.test(plain(l.text)))break;
        entries.push(l);
      }
      if(entries.length<4)continue;
      const right=Math.max(...entries.map(l=>l.rect[2]));
      if(lines.some(l=>!entries.includes(l) && l.rect[0]<right && l.rect[2]>title.rect[0] &&
         l.rect[1]<entries.at(-1).rect[3]-.3 && l.rect[3]>title.rect[1]+.3))continue;
      for(const l of entries)rows.set(l,right);
    }
    return rows;
  }
  // A decimal followed by an SI unit can look exactly like a numbered
  // section to a heading detector. Require the unit's right boundary.
  function startsMeasurement(text) {
    return /^\d+\.\d+\s*(?:[fpnumμµkMGT]?(?:Hz|Pa|W|J|V|A|T|N|m|g|s|Ω|F|H|K)|[kKMGT]?HZ|Oe|dB|[kKM]?eV|emu|mol|M(?=\s+[A-Z][a-z]?[A-Z\d])|°[CF]|(?:wt|at|vol)\.?\s*%|%)(?!\p{L})/u.test(text);
  }
  // Inspect the start of a *physical* line before its fonts disappear.
  // A run-in label and its body can share one baseline and even one word
  // across a line break. Retain a compact hint, never send font tags.
  function leadStyle(glyphs,text) {
    if(!glyphs?.length)return;
    const strong=g=>g.bold || /bold|demi|black/i.test(g.fontName) || boldSubset.test(g.fontName);
    const slant=g=>g.italic || /italic|oblique/i.test(g.fontName);
    const first=glyphs[0];
    // A subset can have a purely opaque name and no weight flag. Accept
    // contrast for a numbered subsection or an exact caption label
    // terminating at a font change. A reference such as "Figure 8 shows"
    // must not turn into a caption.
    const s=plain(text);
    const numbered=/^\d+(?:\.\d+)+\.\s+[A-Z]/.test(s);
    const caption=s.match(/^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+[a-z]?|[IVX]+)[.:|](?=\s)/i);
    const contrast=(numbered || !!caption) && !strong(first) && !slant(first) &&
      /(?:^|\+)Adv(?:OT|TT)[\da-f]{8}$/i.test(first.fontName);
    const bold=strong(first) || contrast;
    if(!bold && !slant(first))return;
    const style=contrast ? g=>g.fontName===first.fontName : bold ? strong : slant;
    const split=glyphs.findIndex(g=>!style(g) && /\S/u.test(g.c));
    if(split<2 || split>115)return;
    const prefix=glyphs.slice(0,split).map(g=>g.c).join("").replace(/\s/g,"").normalize("NFKC");
    if(contrast){
      if(!glyphs[split]?.fontName)return;
      if(caption){
        if(prefix!==caption[0].replace(/\s/g,"") ||
           !/(?:^|\+)Adv(?:OT|TT)[\da-f]{8}(?:\+[\da-f]{2,4})?$/i.test(glyphs[split].fontName))return;
      }else if(!/[a-z]{3}\.$/.test(prefix) || !/^[A-Z]/.test(glyphs[split].c))return;
    }
    const merged=s.replace(/\s/g,"").normalize("NFKC");
    if(!merged.startsWith(prefix) || merged.length<=prefix.length+1)return;
    let role;
    if(/^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+[a-z]?|[IVX]+)\b/i.test(s) && prefix.length<20)
      role="caption";
    else if(bold && /^(?:supplementary(?:information|materials?)|supportinginformation)$/i.test(prefix))role="support";
    else if(/[.:：。]$/.test(prefix) && /\p{Ll}{2}/u.test(prefix) &&
      !/^(?:e\.g\.|i\.e\.|et al\.|vs\.|eq\.)$/i.test(prefix))role="lead";
    else if(bold && /^[\p{Lu}][\p{L}'’.-]+\s+[\p{Lu}][\p{L}'’.-]+(?:\s+[\p{Lu}][\p{L}'’.-]+)?\s+(?:is|was|has|joined|earned|obtained|received|graduated|completed)\b/u.test(s))
      role="name";
    if(role)return {role,bold,italic:!bold || slant(first),count:prefix.length,colon:/[:：]$/.test(prefix)};
  }

  // Balanced wrapping belongs to stand-alone headings, not the rest
  // of a paragraph beginning with a numbered run-in head.
  // A ligature or dash can be stored in a separate encoding of the
  // same subset. +fb / +20 denotes that encoding, not another weight.
  const boldSubset=/(?:Adv(?:OT|TT)[\da-f]{8}\.B|AdvGulliv-B|-(?:BC|BdC|BdCn|BdCond))(?:\+[\da-f]{2,4})?$/i;
  function strongFace(glyphs) {
    return glyphs.length>0 && glyphs.every(g=>boldSubset.test(g.fontName) ||
      /(?:bold|demi|black)(?:italic|oblique|MT|PS)?(?:\+[\da-f]{2,4})?$/i.test(g.fontName));
  }

  // Opaque subset names carry no weight information. Use them only as
  // equality keys within the same page, never as a database of publishers.
  function subsetKey(glyphs,panels=[]) {
    const code=s=>s?.match(/(?:^|\+)(Adv(?:OT|TT)[\da-f]{8})(?:\+[\da-f]{2,4})?$/i)?.[1];
    const g=glyphs.find(g=>/[A-Za-z]/.test(g.c));
    if(!g || !code(g.fontName))return;
    // Ignore panel letters when determining the surrounding caption's
    // face. The letter can use the heading face, even in "(B,C)".
    const name=new Map();
    let body;
    for(let i=0;i<glyphs.length;i++){
      const {c,fontName}=glyphs[i];
      if(!/[A-Za-z]/.test(c))continue;
      if(!name.has(fontName))name.set(fontName,code(fontName));
      const key=name.get(fontName);
      if(!key)return;
      if(/^[A-Za-z]$/.test(c) && /^[,(]$/.test(glyphs[i-1]?.c) &&
          /^[,)]$/.test(glyphs[i+1]?.c)){
        panels.push([key,c]);continue;
      }
      if(body && body!==key)return;
      body=key;
    }
    return body;
  }
  function printedLabels(blocks,allLines) {
    const face=b=>b?.lines?.[0]?.subsetKey;
    if(!blocks.some(face))return;
    const body=new Set(),titles=new Set(),labels=new Map();
    const cap=/^(?:FIG(?:URE)?\.?|TABLE)\s+(?:S?\d{1,4}[A-Z]?|[IVX]{1,5})[.:]?$/;
    const heading=/^(?:\d{1,2}\.\s+)?[A-Z][A-Z ,&-]{4,52}$/;
    const short=/^(?:Notes|Supporting Information|Supplementary (?:Data|Material|Information))$/;
    const badges=allLines.filter(l=>/^■$/.test(l.text));
    for(const b of blocks){
      if(b.lines.length>1){
        for(const l of b.lines)if(l.subsetKey && /[a-z]{3,}\s+[a-z]{3,}/.test(l.text))body.add(l.subsetKey);
        continue;
      }
      const key=face(b);
      if(!key || b.italic || b.leadStyle || b.keywordRow || b.rotation)continue;
      const s=b.text.trim(),[x,y,,Y]=b.rect;
      if(heading.test(s) && (/^\d{1,2}\.\s+/.test(s) ||
          badges.some(l=>l.rect[2]<=x && x-l.rect[2]<b.size*1.4 && l.rect[1]<Y && l.rect[3]>y)))titles.add(key);
      if(/^(?:KEYWORDS|OPEN ACCESS|EDITED BY|REVIEWED BY|SPECIALTY SECTION|COPYRIGHT|CORRESPONDENCE)$/.test(s))
        labels.set(key,(labels.get(key)||0)+1);
    }
    for(const [i,b]of blocks.entries()){
      const f=face(b);
      if(!f || b.lines.length!==1 || b.italic || b.leadStyle || b.keywordRow || b.rotation || body.has(f))continue;
      const t=b.text.trim(),next=blocks[i+1];
      if(cap.test(t) && next?.wrapContinuation && face(next) && face(next)!==f){
        b.lines[0].printBold=true;
        const panels=next.lines.flatMap(l=>l.subsetPanels||[]).filter(p=>p[0]===f).map(p=>p[1]).join("");
        if(panels && !next.leadStyle)next.leadStyle={role:"panels",panels};
      }else if((titles.has(f) && (heading.test(t) || short.test(t))) ||
          (labels.get(f)>=3 && /^\*?[A-Z][A-Z ]{4,30}$/.test(t)))b.lines[0].printBold=true;
    }
  }

  // A subset may draw /degree as a raised, control-coded glyph omitted
  // by the reader. There must be real, decoded ink before the unit. A
  // bare C (charge rate, carbon or sample label) never implies a degree.
  function degreeUnit(chars,visibility,before,{start,end,fontName,em},after) {
    if(!(em>0) || end[0]<=start[0] || end[0]-start[0]>1.25*em)return false;
    for(const [i,g] of chars.entries()){
      if(g.rotation || g.diagonal || !g.rect || !Number.isFinite(g.baseline) ||
         !/^[CF]$/.test(g.c) || visibility.get(i)===false || before.has(i))continue;
      const size=g.fontSize,dy=start[1]-g.baseline;
      if(!(size>0) || em<size*.4 || em>size*1.1 || dy<-.08*size || dy>.82*size ||
         Math.abs(g.rect[0]-end[0])>size*.22)continue;
      const prev=chars[i-1];
      if(prev && /[°º˚]/u.test(prev.c) && prev.rect && Math.abs(prev.rect[0]-start[0])<size*.35)return true;
      before.set(i,{c:"°",u:"°",fontName,fontSize:size,baseline:g.baseline,rotation:0,
        rect:[start[0],g.rect[1],end[0],g.rect[3]],scriptBase:true});
      return true;
    }
    // An angle, unlike a temperature, has no following C/F. A raised
    // degree glyph still needs an adjacent digit at the normal baseline.
    if (!after) return false;
    for (const [i,g] of chars.entries()) {
      if (!g.rect || g.diagonal || g.rotation || !/^\d$/.test(g.c) ||
          visibility.get(i)===false || after.has(i) || !Number.isFinite(g.baseline)) continue;
      const size=g.fontSize, rise=(start[1]-g.baseline)/size;
      if (!(size>0 && em>=size*.42 && em<size*.93 && rise>.18 && rise<.72) ||
          Math.abs(start[0]-g.rect[2])>size*.12) continue;
      const next=chars[i+1];
      if (next?.rect && next.rect[0]<end[0]+size*.1 && next.rect[0]>start[0]-size*.1 &&
          Math.abs(next.baseline-start[1])<size*.66 && /[°º˚℃℉]/u.test(next.c)) return true;
      after.set(i,{c:"°",u:"°",fontName,fontSize:size,rotation:0,baseline:g.baseline,
        rect:[start[0],g.rect[1],end[0],g.rect[3]],scriptBase:true,
        spaceAfter:next?.rect ? next.rect[0]-end[0]>size*.16 : g.spaceAfter,
        lineBreakAfter:g.lineBreakAfter,paragraphBreakAfter:g.paragraphBreakAfter});
      g.spaceAfter=g.lineBreakAfter=g.paragraphBreakAfter=false;
      return true;
    }
    return false;
  }

  function soloByline(title,author,address,height) {
    if(!title?.rect || title.identifier || title.equation || title.tableCell ||
       author.equation || author.tableCell || address.rect[1]>height*.45 ||
       author.size<address.size*1.09 || author.size>address.size*1.95 ||
       title.size<author.size*1.08 || title.rect[3]>author.rect[1] ||
       author.rect[1]-title.rect[3]>author.size*2.5 ||
       address.rect[1]<author.rect[3] || address.rect[1]-author.rect[3]>author.size*1.7 ||
       Math.abs(address.rect[0]-author.rect[0])>author.size*2.4)return false;
    const name=plain(author.text).trim();
    return /^\p{Lu}[\p{L}’'-]+ (?:\p{Lu}\.? |[\p{Lu}][\p{L}’'-]+ )?\p{Lu}[\p{L}’'-]+$/u.test(name) &&
      !/\b(?:Abstract|Keywords?|Article|Research|Review|Supporting|Correspondence)\b/i.test(name);
  }

  // A raised sign after a chemical species has no following baseline
  // character. Use the original sign position and the nearest atom, even
  // when the last character in the text stream is itself a subscript.
  function attachCharge(chars,visibility,after,{start,end,em,operator,fontName}){
    if(operator!=="−" || !(em>=2 && em<32) || !/^(?:[A-Z]{6}\+)?(?:TeX_CM_Maths_Symbols|AdvP4C4E74|AdvMacMthSyN)$/.test(fontName))return false;
    let prior=-1,best=.18;
    for(let i=0;i<chars.length;i++){
      const g=chars[i];
      if(!g.rect || g.rotation || g.diagonal || visibility.get(i)===false ||
          !Number.isFinite(g.baseline) || !/^[A-Za-z0-9]$/.test(g.c))continue;
      const dx=Math.abs(start[0]-g.rect[2])/em,dy=(start[1]-g.baseline)/em;
      if(dx>=best || dy<-.1 || dy>1.16)continue;
      best=dx;prior=i;
    }
    if(prior<0 || after.has(prior))return false;
    const p=chars[prior];
    let base;
    for(let j=prior;j>=Math.max(0,prior-4);j--){
      const g=chars[j];
      if(!g.rect || visibility.get(j)===false || g.rotation || g.diagonal ||
          !/^[A-Za-z0-9]$/.test(g.c) || !Number.isFinite(g.baseline) ||
          j<prior && (g.lineBreakAfter || chars[j+1].rect[0]-g.rect[2]>em*.27 ||
              start[0]-g.rect[2]>em*2.6))break;
      if(!/^[A-Z]$/.test(g.c))continue;
      const rise=(start[1]-g.baseline)/g.fontSize;
      if(em>g.fontSize*.46 && em<g.fontSize*.87 && rise>.11 && rise<.68)base=g;
      break;
    }
    if(!base)return false;
    const next=chars[prior+1];
    if(next?.rect && Math.abs(next.baseline-start[1])<em*.32 &&
       next.rect[0]<end[0]+em*.3 && next.rect[2]>start[0]-.1)return false;
    const right=Math.max(end[0],start[0]+em*.58);
    const sign={c:operator,u:operator,fontName,mathFont:true,fontSize:em,rotation:0,
      rect:[start[0],start[1]-em*.21,right,start[1]+em*.76],baseline:start[1],
      spaceAfter:p.spaceAfter && !/^[,.;:)\]]$/.test(next?.c||""),
      lineBreakAfter:p.lineBreakAfter,paragraphBreakAfter:p.paragraphBreakAfter};
    p.spaceAfter=p.lineBreakAfter=p.paragraphBreakAfter=false;
    after.set(prior,sign);
    return true;
  }

  // In two-column papers the dash between subpanels or equation numbers
  // can be the last printed glyph on a line. In TeX symbol subsets its
  // byte may have no text counterpart and a nominal advance of 0.25 em.
  // Recover both the text and its painted width only with paired labels.
  function wrappedRange(chars,visibility,after,{start,end,em,fontName}){
    if(!(em>2 && em<=30))return false;
    for(let i=2;i<chars.length;i++){
      const p=chars[i];
      if(p.c!==")" || p.rotation || p.diagonal || !p.rect || visibility.get(i)===false ||
         !Number.isFinite(p.baseline) || Math.abs(p.baseline-start[1])>.45 ||
         Math.abs(p.rect[2]-start[0])>.23*em || after.has(i))continue;
      const tail=chars.slice(Math.max(0,i-5),i+1).map(g=>g.c).join("");
      if(!/\((?:[a-z]|\d{1,3}[a-z]?)\)$/i.test(tail))continue;
      let j=i+1;
      while(j<chars.length && j<=i+3 && (!chars[j].c?.trim() || visibility.get(j)===false))j++;
      const next=chars[j];
      if(!next?.rect || next.c!=="(" || next.rotation || next.diagonal ||
         !Number.isFinite(next.baseline) || next.rect[0]>start[0]-em ||
         p.baseline-next.baseline<.68*em || p.baseline-next.baseline>2.6*em ||
         !/^\((?:[a-z]|\d{1,3}[a-z]?)\)/i.test(chars.slice(j,j+6).map(g=>g.c).join("")))continue;
      const advance=Math.max(end[0]-start[0],em*.77);
      if(advance>em*1.18)continue;
      after.set(i,{c:"−",u:"−",fontName,mathFont:true,fontSize:em,rotation:0,
        rect:[start[0],p.rect[1],start[0]+advance,p.rect[3]],baseline:start[1],
        spaceAfter:false,lineBreakAfter:true,paragraphBreakAfter:p.paragraphBreakAfter});
      p.spaceAfter=p.lineBreakAfter=p.paragraphBreakAfter=false;
      return true;
    }
    return false;
  }

  // A minus can be the last printed character in a column. It may
  // survive only in the operator list, after a raised prime and before
  // the imaginary component. Never infer a missing sign from a gap.
  function primeOperator(chars,visibility,after,{start,end,operator,em,fontName},decode) {
    if(!/^[+−]$/u.test(operator) || !(em>2 && em<=32) ||
       end[0]-start[0]<em*.3 || end[0]-start[0]>em*1.25)return false;
    for(let i=1;i+1<chars.length;i++){
      const prime=chars[i],prev=chars[i-1],next=chars[i+1];
      if(!prime.rect || Math.abs(prime.rect[2]-start[0])>em*.8 || !/^[′″]$/u.test(decode(prime,i)) ||
         !/^[ij]$/.test(decode(next,i+1)) || after.has(i) || !next.rect || !prev.rect ||
         Math.abs(prev.rect[2]-prime.rect[0])>em*.25)continue;
      const indexed=i>=2 && /^[a-z]$/.test(decode(prev,i-1)) && prev.fontSize<em*.85 &&
        start[1]-prev.baseline>em*.08 && start[1]-prev.baseline<em*.46;
      const j=i-(indexed?2:1),base=chars[j];
      if(!base.rect || !/^[α-ωΑ-ΩA-Za-z]$/u.test(decode(base,j)) ||
         indexed && Math.abs(base.rect[2]-prev.rect[0])>em*.25 ||
         !chars.slice(j,i+2).every((g,k)=>!g.rotation && !g.diagonal &&
           Number.isFinite(g.baseline) && visibility.get(j+k)!==false) ||
         Math.abs(base.baseline-start[1])>.45 || Math.abs(prime.baseline-start[1])>.6*em)continue;
      const wrap=base.baseline-next.baseline>em*.7 && base.baseline-next.baseline<em*2.4 &&
        next.rect[0]<start[0]-em*2;
      if(!wrap && (Math.abs(next.baseline-start[1])>.45 || Math.abs(next.rect[0]-end[0])>em*.74))continue;
      after.set(i,{c:operator,u:operator,fontName,mathFont:true,fontSize:em,rotation:0,
        rect:[start[0],base.rect[1],end[0],base.rect[3]],baseline:start[1],
        spaceAfter:false,lineBreakAfter:wrap,paragraphBreakAfter:false});
      prime.spaceAfter=prime.lineBreakAfter=prime.paragraphBreakAfter=false;
      return true;
    }
    return false;
  }

  function spacedBinary(chars,visibility,start,end,operator,em,decode=g=>g.c) {
    if(!/^[×∼−+±]$/u.test(operator) || !(em>0 && em<=80))return false;
    // A printed operator needs a matching operand on both sides.
    // The left operand can finish in a subscript, e.g. a gas state.
    // Whitespace alone cannot imply a sign or a power of ten.
    const pad=Math.min(7,Math.max(2.4,em*.65));
    let left=false,right=false;
    for(let i=0;i<chars.length;i++){
      const g=chars[i];
      if(g.rotation || g.diagonal || !g.rect || !Number.isFinite(g.baseline) ||
          visibility.get(i)===false)continue;
      const before=start[0]-g.rect[2],after=g.rect[0]-end[0];
      const dy=Math.abs(g.baseline-start[1]);
      const signed=operator==="−" || operator==="+";
      if(before>=-.3 && before<pad && dy<=(signed ? em*.49 : .45)){
        const c=decode(g,i);
        if(/^\d$/.test(c) || operator!=="∼" && /^[)\]]$/.test(c) ||
            signed && /^[A-Zα-ωΑ-Ω]$/u.test(c) || operator==="×" && /^[a-z]$/.test(c))left=true;
      }
      if(after>=-.3 && after<pad && dy<=.45){
        const c=decode(g,i);
        if(/^\d$/.test(c) || signed && /^[A-Zα-ωΑ-Ω]$/u.test(c))right=true;
      }
      if(left && right)return true;
    }
    return false;
  }

  // Some PDFs print the outer parenthesis at the height of a chemical
  // state and the equilibrium index on the ordinary baseline. Restore
  // the style only if an exact parallel example exists in this paragraph.
  function repeatedIndex(text) {
    if(text.includes("</sub>*<sub>"))text=text.replace(
      /([a-zA-ZΑ-Ωα-ω])<sub>([a-z]{1,4})<\/sub>\*<sub>([a-z]{1,4})<\/sub>/gu,
      (raw,base,left,right)=>{
        const term=base+"<sub>"+left+right+"</sub>";
        return text.includes(term) ? term+"<sup>*</sup>" : raw;
      });
    if(!text.includes("))</sub>"))return text;
    const ratios=/(\([pP]<sub>[A-Z][A-Za-z0-9]{0,20}\((?:g|s|l|aq)\)<\/sub>\s*\/\s*[pP]<sub>[A-Z][A-Za-z0-9]{0,20}\((?:g|s|l|aq)\))\)<\/sub>([a-z]{1,5})\b/gu;
    return text.replace(ratios,(raw,ratio,index)=>{
      const proper=ratio+"</sub>)<sub>"+index+"</sub>";
      return text.includes(proper) ? proper : raw;
    });
  }

  function titleStyle(block) {
    const rows=block.lines;
    if(!(block.size>=11) || rows.length<2 || rows.length>4 || block.rotation ||
        block.leadStyle || rows.some(l=>l.identifier || l.equation || l.tableCell || l.keywordRow ||
          Math.abs(l.size/block.size-1)>.11))return;
    const title=plain(block.text);
    if(title.length>360 || /[.?!]\s+[A-Z][a-z]{2}|^(?:fig(?:ure)?\.?|table|scheme)\s*\d/i.test(
        title.replace(/^\d+(?:\.\d+)*\.\s+/,"")))return;
    const [x,,r]=block.rect;
    const centered=rows.some(l=>l.rect[0]-x>block.size*.85) &&
      rows.every(l=>Math.abs(l.rect[0]+l.rect[2]-x-r)<block.size*.86);
    return {role:"title",centered};
  }

  function boldPanels(glyphs){
    let letters="";
    for(let i=1;i<glyphs.length-1;i++){
      const g=glyphs[i];
      if(/^[a-z]$/i.test(g.c) && glyphs[i-1].c==="(" && glyphs[i+1].c===")" &&
          (g.bold || /bold|demi|black/i.test(g.fontName)))letters+=g.c;
    }
    return letters;
  }

  // Years and a university are normal in an author biography. In contrast
  // to an affiliation, the paragraph starts with a subject and a verb.
  function biographies(lines) {
    const result=new Set();
    // Membership dates often sit between a name and its verb. The
    // qualification itself sometimes wraps to the following baseline.
    const starts=/^(?:(?:Dr|Prof)\.?\s+)?\p{Lu}[\p{L}.’'-]+(?:\s+\p{Lu}[\p{L}.’'-]+){1,3}(?:\s+\((?:[A-Z]{1,3}['’]\d{2}[-–—]?){1,6}\))?\s+(?:is|was|has|joined|earned|obtained|received|graduated|completed)\b/u;
    const evidence=/\b(?:[BM]\.\s*(?:Sc?|Eng|A)\b|Ph\.?\s*D|professor|research(?:er)?|university|academy|fellow|postdoctoral|doctorate|student|degrees?|institute|was born (?:in|on|at))\b/i;
    const adjacent=(first,prev,next)=>Math.abs(next.rect[0]-first.rect[0])<=first.size*1.8 &&
      next.rect[1]-prev.rect[1]>=first.size*.6 && next.rect[1]-prev.rect[3]<=first.size*.75 &&
      Math.abs(next.size-first.size)<=first.size*.14;
    for(let i=0;i<lines.length;i++){
      const l=lines[i], first=plain(l.text);
      if(!starts.test(first) || FulltextText.withoutEmail(first)!==first)continue;
      const following=lines[i+1];
      if(!evidence.test(first) && !(following && !/[.!?]$/.test(first) &&
          adjacent(l,l,following) && evidence.test(plain(following.text))))continue;
      result.add(l);
      for(let j=i+1;j<lines.length && j<i+96;j++) {
        const prev=lines[j-1],next=lines[j],s=plain(next.text);
        if(!adjacent(l,prev,next) || starts.test(s) ||
            prev.paragraphEnd && /[.!?]$/.test(plain(prev.text)) && prev.rect[2]<l.rect[2]-l.size*4 &&
            !/^(?:(?:Mr|Ms|Dr|Prof)\. |(?:He|She|His|Her|They|Their)\b|(?:From|Since|In|Prior to) (?:19|20)\d\d\b)/.test(s) ||
            /^(?:abstract|keywords?|references|©|correspond(?:ence|ing author)|e-?mail|[*†‡]|https?:|acknowledg(?:e)?ments?|appendix\b|publisher['’]s note|author contributions?|\[\d+\]\s+[A-Z]\.)/i.test(s) ||
            FulltextText.withoutEmail(s)!==s)break;
        result.add(next);
      }
    }
    return result;
  }

  // Some producers paint a scientific quantity in three operations:
  // prose + mantissa + units, the power of ten, and the unit exponent.
  // Use their *printed* positions. A separate minus needs its own ink
  // evidence. A cropped or unknown mark must not silently flip a sign.
  function mergePowers(lines,marks) {
    if(!marks || lines.length<3)return lines;
    const out=[];
    for(let i=0;i<lines.length;i++){
      const a=lines[i], b=lines[i+1], c=lines[i+2];
      out.push(a);
      if(!c || !a.glyphBoxes?.length || !b.glyphBoxes?.length || !c.glyphBoxes?.length ||
          [a,b,c].some(l=>l.identifier || l.ocr || l.rotation || l.tableCell) ||
          !/^[−+-]?\d{1,3}$/.test(b.text))continue;
      const q=a.text.match(/^(.{10,}?\b\d+(?:\.\d+)?\s*[×x]\s*10)\s+([A-Za-zµμ]{1,4}(?:\s+[A-Za-zµμ]{1,4})?)$/u);
      const power=c.text.match(/^<sup>([−+-]?\d{1,2})<\/sup>([.,;:]?)$/);
      if(!q || !power)continue;
      const u=q[2].replace(/\s/g,"");
      const boxes=a.glyphBoxes, split=boxes.length-u.length, zero=boxes[split-1];
      if(!zero || zero[0]!=="0" || boxes.slice(split).map(g=>g[0]).join("")!==u)continue;
      const em=a.size,x=a.rect[2], last=c.glyphBoxes[0];
      if(b.size>=.87*em || b.size<.4*em || b.rect[0]<zero[3]-.21*em ||
         b.rect[0]>zero[3]+.36*em || b.rect[2]>boxes[split][1]+.12*em ||
         a.rect[3]-b.rect[3]<em*.15 || a.rect[3]-b.rect[3]>em*.8 ||
         Math.abs(b.rect[1]-last[2])>em*.12 || Math.abs(b.rect[3]-last[4])>em*.12 ||
         c.rect[0]<x-.1*em || c.rect[0]>x+em*.9)continue;
      const mid=(b.rect[1]+b.rect[3])/2;
      const signs=marks.filter(([,l,t,r,d])=>l>=x-em*.13 && r<c.rect[0]+em*.13 &&
        Math.abs((t+d)/2-mid)<em*.22);
      if(signs.length>1 || signs.some(([ch,l,t,r,d])=>ch!=="−" || d-t>em*.14 ||
            r-l<em*.2 || r-l>em*.8) || signs.length && /^[−+-]/.test(power[1]) ||
          !signs.length && c.rect[0]-x>em*.2)continue;
      const sign=signs.length?"−":"";
      const text=q[1].replace(/\s*[×x]\s*10$/u," × 10")+"<sup>"+b.text+"</sup> "+q[2]+
        "<sup>"+sign+power[1]+"</sup>"+power[2];
      out[out.length-1]={...a,text,equation:false,paragraphEnd:c.paragraphEnd,
        rect:bounds(bounds(a.rect,b.rect),c.rect),dehyphenate:c.dehyphenate,
        glyphBoxes:[...boxes.slice(0,split),...b.glyphBoxes,...boxes.slice(split),...signs,...c.glyphBoxes],
        ruleRects:[a,b,c].flatMap(l=>l.ruleRects||[]).concat(signs.map(g=>g.slice(1))),
        bitmapRects:[a,b,c].flatMap(l=>l.bitmapRects||[])};
      i+=2;
    }
    return out;
  }

  // Only merge same-column prose with a full previous baseline. A list
  // marker, a panel letter or journal flush-left abbreviation need not
  // introduce a paragraph. Do not cross a real indent or a new caption.
  // Some journals have neither an indent nor a paragraph flag between
  // disclosures. A new printed label after a URL or a complete statement
  // is still a separate paragraph. Names in a contributor list are not.
  function noticeStart(previous, line) {
    if (!previous || !line.leadStyle?.bold) return false;
    if (line.leadStyle.role==="support") return true;
    if (line.leadStyle.role!=="lead" || !line.leadStyle.colon) return false;
    const end=plain(previous.text).trim();
    if (/https?:\/\/\S+$/i.test(end)) return true;
    return /[.?!]$/.test(end) &&
      /^(?:competing (?:financial )?interests?|conflicts? of interest|informed consent statement|institutional review board statement|ethics (?:statement|approval)|author contributions?|data availability(?: statement)?|funding|acknowledg(?:e)?ments?)\s*:/i.test(plain(line.text).trim());
  }

  // Contributor labels can start mid-line, span two rows and include
  // lowercase particles. Retain only the bold ink, with a boundary at
  // every regular run. A line without a bold ending or colon cannot
  // contribute to a wrapped name.
  function creditInk(glyphs) {
    const strong=g=>g.bold || /bold|demi|black/i.test(g.fontName) || boldSubset.test(g.fontName);
    if(!glyphs.length || !(strong(glyphs.at(-1)) || glyphs.some(g=>g.c===":" && strong(g))))return "";
    let ink="";
    for(const g of glyphs){
      if(!g.c.trim())continue;
      if(strong(g))ink+=g.c;
      else if(!ink.endsWith("|"))ink+="|";
    }
    return ink.includes(":") || !ink.endsWith("|") ? ink.normalize("NFKC") : "";
  }

  function printedContributors(lines,text) {
    if(!lines.some(l=>l.creditInk?.includes(":")))return [];
    const s=plain(text);
    const ink=lines.map(l=>l.creditInk||"|").join("");
    const names=[];
    for(const m of s.matchAll(/(?:^|[.;]\s+)((?:\p{L}[\p{L}’.'-]*\s+){1,4}\p{Lu}[\p{L}.’'-]+):/gu)){
      const key=m[1].replace(/\s/g,"").normalize("NFKC");
      if(key.length<=64 && ink.includes(key+":"))names.push(key);
    }
    return names;
  }

  function creditLabels(lines) {
    let known=0;
    for(const [i,l] of lines.entries()) {
      if (!l.leadStyle?.bold || !l.leadStyle?.colon) continue;
      const full=/^(?:\p{Lu}[\p{L}.’'-]*\s+){1,4}\p{Lu}[\p{L}.’'-]+[：:]/u;
      const s=plain(l.text).trim();
      // A family name may start the next line after the first name.
      const prior=i && plain(lines[i-1].text).trim().match(/[.;]\s+(\p{Lu}[\p{L}.’'-]*)$/u);
      if (full.test(s) || known && prior && full.test(prior[1]+" "+s))known++;
      if(known>=2)return true;
    }
    return false;
  }

  function softBreak(block,line,following) {
    const prev=block?.lines.at(-1);
    if(!prev || line.identifier || prev.identifier || prev.equation || line.equation ||
        line.tableCell || prev.tableCell || prev.noExpand || line.noExpand ||
        line.leadStyle?.role==="lead" || line.leadStyle?.role==="caption")return false;
    const em=line.size,[x,y,r]=line.rect, [l,t,R,b]=prev.rect;
    if(y-t<em*.55 || y-b>em*.68 || Math.abs(em/prev.size-1)>.15 ||
       Math.abs(l-x)>em*3.4 || x>block.rect[0]+em*.6 || R-l<em*11 || R<block.rect[2]-em*2.4)return false;
    const start=plain(line.text),end=plain(prev.text),first=plain(block.lines[0].text);
    const caption=/^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+[a-z]?|[IVX]+)(?:[.:|]|\s+\|)/i;
    if(caption.test(start) || /^(?:abstract|keywords?|acknowledg(e)?ments?|references|introduction|conclusions?)\b/i.test(start))return false;
    const full=Math.abs(r-R)<em*2.3;
    if (prev.inlineCitation && line.inlineCitation && full && Math.abs(l-x)<em*.35) return true;
    if(caption.test(first) && Math.abs(x-block.rect[0])<em*.72 && y-b<em*.58 &&
       (/^(?:\(?[a-z]\)\s+|(?:copyright|reproduced|adapted|reprinted|with permission)\b)/i.test(start) ||
         /^(?:\([a-zA-Z]{2,6}\))/.test(start) || !/[.?!:]$/.test(end) && /^[a-z]/.test(start)))return true;
    if(/^\(?1\)\s+/.test(start) && /\b(?:following|advantages?|characteristics?|reasons?|aspects?|steps?|features?)\b/i.test(end) &&
       full && /\b2\)\s/.test(start+" "+(following?.text||"")))return true;
    // In a CRediT statement several bold names may dominate the last
    // physical row. Keep the final author's duties with the name even
    // when the row is mostly bold and the previous glyph was a colon.
    if(block.lines[0].leadStyle?.colon && block.lines[0].leadStyle.bold &&
        Math.abs(l-x)<em*.42 && y-b<em*.55 && /[.;]\s+(?:\p{L}[\p{L}.’'-]*\s+){1,4}\p{Lu}[\p{L}.’'-]+:$/u.test(end) &&
        /^(?:writing|supervision|project administration|investigation|resources|validation|software|conceptualization|data curation|visualization|formal analysis|funding acquisition|methodology)\b/i.test(start))return true;
    if(block.lines[0].leadStyle?.role==="lead" && block.lines.length>=2 &&
        /^(?:Finally|Then|Next|Subsequently),\s/i.test(start) && Math.abs(l-x)<em*.35 && y-b<em*.4)return true;
    if(/[.!?。！？:]([\]”"')]+)?$/.test(end) && !/\(\w+\.\s*%[)]$/.test(end))return false;
    if(/\w[-‐\u00ad]$/.test(end) && /^[a-z]/.test(start))return true;
    if(/^\(([A-Za-z]{2,6}|\d{3})\)(?:\s|[.,;])/.test(start) ||
       /\([^()]{1,72}$/.test(plain(block.text)) && /^[\w]{1,5}\)/.test(start))return true;
    if(block.lines.length===1 && l-x>em*.64 && full &&
       /[a-z]{3}/.test(end) && (/^[a-z0-9(]/.test(start) ||
          /(?:\/|\b(?:using|containing|of|with|and|from|by))$/.test(end) &&
          /^(?:[A-Z][a-z]?\d*[A-Z]|[A-Z][a-z]?\s+[A-Z][α-ω])/.test(start)))return true;
    if(full && /\b(?:eqn?s?\.?|formula|law|expression|inequality|relation|equations?)$/i.test(end) &&
       /^\(\d+[a-z]?\)\s+[a-z]{2,}/.test(start))return true;
    return false;
  }
  // A one-line enumerated heading can be much shorter in the source
  // language than in the translation (particularly an abbreviation).
  // Require confirmation by the next body paragraph. Stop well before
  // another column or any retained text sharing the heading's baseline.
  function labelRight(block,groups,lines) {
    const [x,y,r,b]=block.box, em=block.size;
    if (block.lines.length!==1 || block.lines[0].noExpand || block.lines[0].identifier ||
        block.lines[0].tableCell || block.lines[0].equation || !(em>0) || r-x>=16*em ||
        !/^(?:\(?[IVXLCDMivxlcdm]{1,6}\)|[A-Za-z]\)|\(\d+\))\s+\S.{0,54}[.:]$/u.test(plain(block.text))) return r;
    const next=groups.find(g=>g!==block && g.lines.length>=2 && g.rect[1]>=b-em*.3 &&
      g.rect[1]<=b+em && !g.lines[0].identifier && !g.lines[0].equation && !g.lines[0].tableCell &&
      Math.abs(g.lines[0].rect[0]-x)<em*1.85 && Math.abs(g.size-em)<em*.2 && g.rect[2]>x+em*14);
    if(!next)return r;
    let right=Math.min(next.box[2],x+em*18);
    for(const line of lines){
      if(line===block.lines[0] || line.rect[1]>=b || line.rect[3]<=y || line.rect[2]<=r)continue;
      if(line.rect[0]<r)return r;
      right=Math.min(right,line.rect[0]-em*.65);
    }
    return Math.max(r,right);
  }

  // A macron may be a thin filled path or a TeX stroke. Keep strokes
  // separate from letter accents: an underline on the preceding row can
  // look like a negative index. Require the printed width of one digit
  // inside a crystallographic tuple as well as local scientific context.
  // In prose a small fraction can arrive as simultaneous super- and
  // subscripts, often in denominator-first order. Insist on a physical
  // rule, two centred rows and an exact match to both encoded runs.
  function inlineFractions(lines,ink,roots=false) {
    if(!ink || ink.overflow)return;
    let bars;
    for(const line of lines) {
      if(line.equation || line.rotation || line.ocr || line.identifier || line.tableCell ||
          !line.glyphBoxes?.length)continue;
      const pair=/<(sup|sub)>([A-Za-zα-ωΑ-Ω0-9]{1,6})<\/\1>\s*<(?!\1)(su[bp])>([A-Za-zα-ωΑ-Ω0-9]{1,6})<\/\3>/gu;
      if(roots ? !(line.inlineStack && /√\(.+\/\(/.test(line.text)) :
          !line.text.includes("<sup>") || !line.text.includes("<sub>") || !/[a-z]{3}/i.test(plain(line.text)))continue;
      const pairs=roots?[]:[...line.text.matchAll(pair)];
      if(!roots && !pairs.length)continue;
      bars??=[...(ink.marks||[]).filter(([s])=>/^(?:frac|cap|bar)$/.test(s)).map(v=>v.slice(1)),
        ...(ink.rules||[]).map(([l,y,r,w])=>[l,y-w/2,r,y+w/2])];
      const em=line.size,[x,t,X,B]=line.rect;
      for(const bar of bars) {
        const [l,y,r,b]=bar,w=r-l,mid=(y+b)/2;
        if(w<2 || w>em*(roots?6:2.6) || b<=y || b-y>.9 || w<(b-y)*7 ||
            l<x-.2 || r>X+.2 || y<t+.18*em || b>B-.18*em)continue;
        const near=line.glyphBoxes.filter(([c,a,,A])=>c.trim() && (a+A)/2>=l && (a+A)/2<=r);
        const row=dir=>near.filter(([c,,u,,v])=>c!=="ffi" && dir*((u+v)/2-mid)>em*.1).sort((a,b)=>a[1]-b[1]);
        const top=row(-1),low=row(1);
        if(![top,low].every(q=>q.length && q[0][1]>=l-em*.1 && q.at(-1)[3]<=r+em*.1 &&
            Math.abs(q[0][1]+q.at(-1)[3]-l-r)<em*.35))continue;
        if(roots){
          // The stack was linearised by inlineRoot. Its printed bar
          // remains in the text-free page, unlike the encoded roof.
          const caps=near.filter(g=>g[0]==="ffi" && g[4]<y);
          if(caps.length<2 || Math.abs(caps[0][1]-l)>.35 || Math.abs(caps.at(-1)[3]-r)>.35)continue;
        }else{
          if(top.length+low.length!==near.length ||
              near.some(g=>g[4]-g[2]>em*.92 || !/^[A-Za-zα-ωΑ-Ω0-9]$/u.test(g[0])))continue;
          const a=top.map(g=>g[0]).join(""),d=low.map(g=>g[0]).join("");
          const matches=pairs.filter(m=>m[1]==="sup" ? m[2]===a && m[4]===d : m[2]===d && m[4]===a);
          if(matches.length!==1 || !line.text.includes(matches[0][0]))continue;
          line.text=line.text.replace(matches[0][0],a+"/"+d);
        }
        (line.ruleRects??=[]).push(bar);
      }
    }
  }

  function inlineAccents(lines,marks,rules) {
    if(!marks?.length && !rules?.length)return;
    const bars=(marks||[]).filter(([kind,l,t,r,b])=>["frac","cap","bar"].includes(kind) &&
      r-l>2 && r-l<16 && b-t>0 && b-t<.85 && (r-l)>9*(b-t));
    for(const [x,y,r,w] of rules||[])if(r-x>2 && r-x<16 && w>0 && w<.85 && r-x>9*w)
      bars.push(["stroke",x,y-w/2,r,y+w/2]);
    if(!bars.length)return;
    for(const line of lines){
      const boxes=line.glyphBoxes, em=line.size;
      if(line.equation || line.rotation || line.ocr || line.identifier || line.tableCell ||
          !boxes?.length || !/[a-z]{3}/i.test(plain(line.text)) || /√|∑|∫/u.test(line.text))continue;
      const indices=/\b(?:crystal\w*|lattice|planes?|facets?|Miller|indices|directions?|axis|axes|diffraction|reflections?|orientation|fringes?)\b/i.test(line.text);
      const within=bars.filter(([kind,x,y,r])=>(indices || kind!=="stroke") &&
        y>line.rect[1]-(indices ? em*.26 : .2) && y<line.rect[1]+em*.68 &&
        x>=line.rect[0]-.2 && r<=line.rect[2]+.2);
      if(!within.length)continue;
      const raw=boxes.filter(g=>g[0].trim());
      if(raw.some(g=>g[0].length!==1) ||
         plain(line.text).replace(/\s/g,"")!==raw.map(g=>g[0]).join(""))continue;
      const index=new Map(), digits=new Set();
      if(indices)for(const m of raw.map(g=>g[0]).join("").matchAll(/\(\d{3,4}\)|\[\d{3,4}\]|\{\d{3,4}\}|⟨\d{3,4}⟩/gu))
        for(let j=1;j<m[0].length-1;j++)digits.add(m.index+j);
      for(let i=0;i<raw.length;i++){
        const [ch,l,t,r,b]=raw[i];
        const digit=digits.has(i);
        if((!digit && !/^[α-ωΑ-ΩA-Za-z]$/u.test(ch)) || b-t<em*.78 || b-t>em*1.33 ||
            raw[i+1]?.[0]==="\u0305")continue;
        const hit=within.filter(([kind,x,y,X,Y])=>(digit || kind!=="stroke") &&
          Math.abs(x-l)<em*.034 && Math.abs(X-r)<em*.034 &&
          y>=t-em*(digit ? .24 : .01) && Y<t+em*(digit ? .14 : .21));
        if(hit.length===1)index.set(i,hit[0].slice(1));
      }
      if(!index.size)continue;
      let pos=0;
      line.text=line.text.replace(/<\/?su[bp]>|\S/gu,c=>{
        if(c.length>1)return c;
        const bar=index.get(pos++);
        if(!bar)return c;
        (line.accentRects??=[]).push(bar);
        return c+"\u0305";
      });
    }
  }

  // A character's font box may overlap the adjacent line even when the
  // printed ink does not. Stop the padded erase rectangle at the seam
  // with retained material, e.g. dates immediately above a copyright row.
  function erasureBounds(layout,blocks){
    const replaced=new Set(blocks.flatMap(b=>b.lines||[]));
    const byRow=new Map();
    for(const row of layout.lines||[]){
      if(replaced.has(row) || !row.rect || row.rotation || row.ocr || !row.text)continue;
      const [l,t,r,b]=row.rect;
      if(!(r>l && b>t && b-t<100))continue;
      for(let j=Math.floor((t-4)/20);j<=Math.floor((b+4)/20);j++){
        if(!byRow.has(j))byRow.set(j,[]);
        byRow.get(j).push(row.rect);
      }
    }
    return line=>{
      const [l,t,r,b]=line.rect,em=line.size,pad=Math.max(.65,em*.10);
      let top=t-pad,bottom=b+pad;
      if(!line.ocr && !line.rotation && em>0){
        for(let j=Math.floor(top/20);j<=Math.floor(bottom/20);j++){
          for(const [x,y,X,Y] of byRow.get(j)||[]){
            if(X<=l-pad || x>=r+pad)continue;
            const cross=Math.min(em*.26,(Y-y)*.32);
            if(y>=b-cross && y<bottom)bottom=Math.min(bottom,(b+y)*.5);
            if(Y<=t+cross && Y>top)top=Math.max(top,(t+Y)*.5);
          }
        }
      }
      return [l-pad,top,r+pad,bottom];
    };
  }
  // A table of applications can be just one column, entirely words.
  // Require the printed pair of rules, a table caption immediately above
  // them and rows aligned to the left rule. Never protect the caption.
  function ruledLists(lines,width,ink) {
    if(!ink || !lines.some(l=>/^table\s+(?:S?\d+|[IVX]+)\b/i.test(l.text)))return;
    const bars=(ink.rules||[]).filter(([x,,r])=>r-x>=width*.24);
    for(const [,x,y,r,b] of ink.marks||[])if(r-x>=width*.24 && b-y<=1.25)
      bars.push([x,(y+b)/2,r]);
    if(bars.length<2 || bars.length>160)return;
    bars.sort((a,b)=>a[1]-b[1]);
    for(const title of lines){
      const name=plain(title.text),em=title.size;
      if(!/^Table\s+(?:S?\d+|[IVX]+)\b[.:|]?(?:\s+[A-Z(]|$)/i.test(name) ||
          title.rotation || title.identifier || title.ocr || title.equation ||
          !em || /\b(?:shows?|lists?|reports?|gives?|presents?|contains?)\b/i.test(name))continue;
      const top=bars.find(([x,y,r])=>Math.abs(x-title.rect[0])<em && r>=title.rect[2]-em &&
        y>title.rect[3] && y-title.rect[3]<em*3.7);
      if(!top)continue;
      const [left,y,right]=top,w=right-left;
      const end=bars.find(([l,t,r])=>t>y+em*1.6 && Math.abs(l-left)<em*.4 && Math.abs(r-right)<em*.4);
      if(!end || end[1]-y<em*3 || end[1]-y>em*50)continue;
      const inside=l=>l.rect[0]>=left-em*.5 && l.rect[2]<=right+em*.5 && !l.rotation;
      if(/^Table\s+(?:S?\d+|[IVX]+)[.:]?$/i.test(name) &&
         !lines.some(l=>inside(l) && l.rect[1]>title.rect[1]+em*.6 && l.rect[3]<=y &&
           /[a-z]{3}/i.test(l.text)))continue;
      const rows=lines.filter(l=>inside(l) && (l.rect[1]+l.rect[3])/2>y &&
        (l.rect[1]+l.rect[3])/2<end[1]).sort((a,b)=>a.rect[1]-b.rect[1]);
      if(rows.length<3 || rows[0].rect[1]-y>em*1.7 || end[1]-rows.at(-1).rect[3]>em*1.7 ||
          rows.some((l,i)=>l.identifier || l.size>em*1.13 || l.rect[0]>left+em*2.4 ||
            i && (l.rect[1]-rows[i-1].rect[1]<em*.55 || l.rect[1]-rows[i-1].rect[3]>em*2) ||
            /^(?:table|fig(?:ure)?\.?|scheme|plate)\s*[0-9IVX]/i.test(l.text)) ||
          rows.filter(l=>l.rect[2]-left<w*.87 && !/[.?!]$/.test(plain(l.text))).length<rows.length*.72)continue;
      for(const l of rows)l.ruledCell=true;
    }
  }

  return {ruledLists,inlineRows,inlineFractions,joinStacks,protectSplitDisplays,resolveProse,keywordRows,startsMeasurement,leadStyle,biographies,mergePowers,primeOperator,
    noticeStart,creditInk,printedContributors,creditLabels,softBreak,boldPanels,labelRight,inlineAccents,erasureBounds,titleStyle,strongFace,subsetKey,printedLabels,soloByline,degreeUnit,attachCharge,spacedBinary,wrappedRange,repeatedIndex};
})();
