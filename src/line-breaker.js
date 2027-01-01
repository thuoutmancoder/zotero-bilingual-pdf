/* global FulltextText */
"use strict";

// Use the same rendered runs as the link mapper. Offsets include any
// parentheses hidden by a radical, but never HTML tags or inserted breaks.
// Distances returned to flow and placement are in PDF points.
var FulltextLineBreaker = (() => {
  const limit=4096;
  function minSize(size,emergency=false) {
    return Math.min(size,Math.max(5.5,size*(emergency ? .68 : .86)));
  }

  function acceptPlacement(block,style,emergency=false) {
    if(!style)return false;
    const size=block.size,placed=Number(style.match(/font-size:\s*([\d.]+)pt/)?.[1]);
    if(!(size>0))return 1;
    return placed+1e-6>=minSize(size,emergency) && placed/size;
  }

  function frame(block,size=block.size,leading=block.leading) {
    const [x,y,r,b]=block.printBox || block.box;
    const vertical=!!(block.rotation%180),width=vertical ? b-y : r-x,height=vertical ? r-x : b-y;
    const centered=block.leadStyle?.role==="title" && block.leadStyle.centered;
    const indent=centered ? 0 : Math.max(0,Math.min(width-block.size,
      (block.firstIndent || 0)-(block.rotation ? 0 : x-(block.rect?.[0]??x))));
    const rows=size>0 && leading>0 ? Math.max(0,Math.floor((height+.12)/(size*leading))) : 0;
    return {width,height,indent,size,leading,rows,capacity:Math.max(0,rows*width-indent),minSize:minSize(block.size)};
  }

  const release=style=>style.replace(/--zb-lines:[\d,]+;(?:white-space:pre;)?/g,"");
  const plain=p=>p.skip ? "\ufffc".repeat(p.skip) : p.items ? p.items.map(plain).join("") : p.text;
  const script=p=>p.tag==="sub" || p.tag==="sup";
  const locked=p=>!!(p.skip || p.items || script(p));
  let graphemes;
  function* clusters(s) {
    if(/[\p{M}\u200d\u{10000}-\u{10ffff}]/u.test(s)){
      if(typeof Intl.Segmenter==="function"){
        graphemes ||= new Intl.Segmenter(undefined,{granularity:"grapheme"});
        for(const g of graphemes.segment(s))yield g.segment;
      }else for(const m of s.matchAll(/.\p{M}*(?:\u200d.\p{M}*)*/gu))yield m[0];
    }else yield* s;
  }

  // Mathematical groups, grid scripts and citation fragments are already
  // identified by the presentation pass. Do not reinterpret their markup.
  // ICU supplies soft CJK word boundaries, including across a font change.
  function units(text,hint) {
    const parts=FulltextText.arrangedParts(text,hint);
    const list=[];
    let end=0;
    function push(value,kind,explicit=false) {
      if(!value)return;
      const start=end;
      end+=value.length;
      const last=list.at(-1);
      if(!explicit && last && (kind==="latin" || kind==="digits" || kind==="space") && last.kind===kind){
        last.end=end;
        last.text+=value;
      }else list.push({text:value,start,end,kind,penalty:0,explicit});
    }
    for(const part of parts){
      if(part.math && !part.free){
        push(part.pieces.map(plain).join(""),"atom",!!part.breakBefore);
        continue;
      }
      let explicit=!!part.breakBefore;
      for(const piece of part.pieces) {
        if(locked(piece))push(plain(piece),script(piece) ? "script" : "atom",explicit);
        else for(const s of clusters(piece.text)){
          const kind=piece.style?.includes("word-break:break-all;") ? "address" :
            /^\p{Script=Han}/u.test(s) ? "han" :
            /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/u.test(s) ? "latin" :
            /^\p{Nd}/u.test(s) ? "digits" : /^[ \t]/.test(s) ? "space" : "other";
          push(s,kind,explicit);
          explicit=false;
        }
        explicit=false;
      }
    }
    const raw=list.map(u=>u.text).join("");
    const spans=FulltextText.proseRanges(raw);
    const hard=new Set();
    for(const m of FulltextText.quantityWords(raw)){
      for(let k=m.index+1;k<m.index+m[0].length;k++)hard.add(k);
    }
    let index=0;
    for(let i=0;i<list.length-1;i++){
      const u=list[i],v=list[i+1],at=u.end;
      const before=raw[at-1],after=raw[at];
      while(index<spans.length && spans[index][1]<=at)index++;
      const inside=index<spans.length && spans[index][0]<at;
      // Never orphan an opening mark, a closing mark, a script or an
      // unbreakable space. A long raised reference list has explicit
      // separators from presentation() which are safe to use.
      if(v.kind==="space" || v.kind==="script" || hard.has(at) ||
          /[(（[【「『“‘〈《{〔\u00a0\u202f\u2060\u200d]/u.test(before) ||
          /[，、。；：？！）)\]】」』”’〉》}〕…,.!?;:%％°℃‰′″\p{M}\u00a0\u202f\u2060\u200d]/u.test(after) ||
          !v.explicit && v.kind!=="address" && (
            /[0-9A-Za-z]/.test(before) && /[0-9A-Za-z]/.test(after) ||
            /[α-ωΑ-ΩA-Za-z]/.test(before) && /[–−]/.test(after) && /[α-ωΑ-ΩA-Za-z]/.test(raw[at+1]) ||
            /[–−]/.test(before) && /[α-ωΑ-ΩA-Za-z]/.test(after) && /[α-ωΑ-ΩA-Za-z]/.test(raw[at-2]) ||
            /[.\-+−±×∼≈<>≤≥=]/.test(before) && /\d/.test(after) ||
            /\d/.test(before) && /[–−\-/]/.test(after) && /\d/.test(raw[at+1]) ||
            /[A-Za-z]/.test(before) && /['’\-]/.test(after) && /[A-Za-z]/.test(raw[at+1]) ||
            /['’]/.test(before) && /[A-Za-z]/.test(after) && /[A-Za-z]/.test(raw[at-2]) ||
            after==="[" && /\d/.test(raw[at+1])))
        u.penalty=Infinity;
      else if(inside)u.penalty=70;
      else if(u.kind==="han" && v.kind==="han" && /[。！？；]/u.test(raw[at-2]))u.penalty=18;
      else if(u.kind==="address" && v.kind==="address")u.penalty=/[./=&#%-]/.test(before) ? 4 : 14;
      else if(before==="-" && /[A-Za-z]/.test(after))u.penalty=9;
      else if(v.explicit || u.kind==="space" || /[，、。；：！？]/u.test(before))u.penalty=0;
      else if(u.kind==="han" && v.kind==="han")u.penalty=1;
      else u.penalty=2;
    }
    return list;
  }

  // Apply every break or none. Preserve the exact original styles and
  // nested groups; inserting a br must not consume a link offset.
  function apply(parts,cuts) {
    if(!Array.isArray(cuts) || !cuts.length || cuts.length>limit ||
       cuts.some((c,i)=>!Number.isInteger(c) || c<1 || i && c<=cuts[i-1]))return parts;
    const out=[];
    let offset=0,k=0;
    for(const part of parts){
      let current={...part,pieces:[]};
      for(const piece of part.pieces){
        const s=plain(piece),end=offset+s.length;
        let from=0;
        while(cuts[k]<end){
          const j=cuts[k++]-offset;
          if(j<0 || (j || current.pieces.length) && part.math && !part.free ||
             j && locked(piece) || /[\udc00-\udfff\u200d]/.test(s[j]) ||
             /^\p{M}/u.test(s.slice(j,j+2)) || s[j-1]==="\u200d")return parts;
          if(j)current.pieces.push({...piece,text:s.slice(from,j)});
          if(current.pieces.length)out.push(current);
          current={...part,lineBefore:true,pieces:[]};
          from=j;
        }
        current.pieces.push(from ? {...piece,text:s.slice(from)} : piece);
        offset=end;
      }
      out.push(current);
    }
    return k===cuts.length ? out : parts;
  }

  // One browser layout at the actual font and weight. Differences of
  // adjacent start positions include shaping, inline grids and margins.
  // A range per potential break avoids one layout pass per candidate line.
  function measure(probe,text,hint,style,box) {
    if(!probe.ownerDocument?.createRange || !FulltextText.arrangedParts ||
       !box || !(box.width>0 && box.size>0 && box.leading>0) ||
       !text || text.length>limit*2 || /[\r\n\t\u0590-\u08ff\u202a-\u202e\u2066-\u2069]/u.test(text))return null;
    const list=units(text,hint);
    if(!list.length || list.length>limit)return null;
    const segments=[];
    probe.style.cssText=style+"font-size:"+box.size+"pt;line-height:"+box.leading+
      ";text-indent:0;width:max-content;white-space:pre;--formula-wrap:nowrap;";
    FulltextText.setContents(probe,text,hint,null,segments);
    const bounds=probe.getBoundingClientRect();
    // Mixed fallback faces and stacked indices can raise a single line's
    // ink envelope. Reject a second row here; enforce the exact height
    // on the recomposed probe instead of guessing from this wide run.
    if(!(bounds.width>0 && Number.isFinite(bounds.left) &&
         bounds.height*.75<=box.size*(box.leading+.4)))return null;
    try {
      const range=probe.ownerDocument.createRange();
      let j=0,x=bounds.left;
      for(let i=1;i<=list.length;i++){
        let next=bounds.right;
        if(i<list.length){
          const k=list[i].start;
          while(j<segments.length && segments[j].end<=k)j++;
          const seg=segments[j];
          if(!seg || seg.start>=list[i].end)return null;
          const index=Math.max(0,k-seg.start);
          range.setStart(seg.node,index);
          range.setEnd(seg.node,index+1);
          next=range.getBoundingClientRect().left;
        }
        if(!(next>=x && next<=bounds.right+.2))return null;
        list[i-1].width=(next-x)*.75;
        x=next;
      }
    } catch {
      // A detached range or an unsupported glyph box leaves the
      // browser's ordinary fitting path available to this paragraph.
      return null;
    }
    return {...box,units:list,advance:bounds.width*.75};
  }

  // Shortest path through legal line ends. Keep the number of lines
  // minimal, then distribute slack, avoid word-internal breaks, and keep
  // a readable final line. The last row does not pay for unused space.
  function shortest({units:list,width,size,indent=0},wholeWords) {
    const n=list.length;
    if(!n || n>limit || !(width>0 && size>0) || list.some(u=>!(u.width>=0)))return null;
    const costs=new Float64Array(n+1).fill(Infinity);
    const count=new Uint16Array(n+1),prev=new Uint16Array(n+1);
    costs[0]=0;
    let budget=250000;
    for(let i=0;i<n;i++){
      if(!Number.isFinite(costs[i]) || i && list[i].kind==="space")continue;
      const available=width-(i===0 ? indent : 0);
      let used=0;
      for(let j=i+1;j<=n;j++){
        if(--budget<0)return null;
        const u=list[j-1];
        used+=u.width;
        if(used>available+.01)break;
        if(!Number.isFinite(u.penalty) || wholeWords && u.penalty>=70 || j===1 && u.kind==="space" ||
           used<=0 || costs[j]!==Infinity && count[j]<count[i]+1)continue;
        const gap=(available-used)/size;
        const loss=j<n ? gap*gap + 5*Math.max(0,gap-3.3)**2 + u.penalty :
          i===0 ? 0 : 3*Math.max(0,Math.min(5,width/size*.23)-used/size)**2;
        const score=costs[i]+loss;
        if(count[j]===count[i]+1 && costs[j]<=score)continue;
        prev[j]=i;
        count[j]=count[i]+1;
        costs[j]=score;
      }
    }
    if(!Number.isFinite(costs[n]))return null;
    const ends=[],widths=[];
    let broken=0;
    for(let i=n;i>0;i=prev[i]){
      ends.push(list[i-1].end);
      if(list[i-1].penalty>=70)broken++;
      let advance=prev[i]===0 ? indent : 0;
      for(let k=prev[i];k<i;k++)advance+=list[k].width;
      widths.push(advance);
    }
    const tail=widths.shift();
    const gap=widths.length ? width-Math.min(...widths) : 0;
    return {ends:ends.reverse(),cost:costs[n],broken,gap,tail};
  }

  function optimize(box) {
    const first=shortest(box,false);
    if(!first?.broken || first.ends.length>=box.rows)return first;
    const next=shortest(box,true);
    return next && next.ends.length<=first.ends.length+1 && next.ends.length<=box.rows &&
      next.gap<=Math.max(first.gap,4.5*box.size) && next.tail>=Math.min(first.tail,3.5*box.size) &&
      next.cost<first.cost ? next : first;
  }

  // Only examine spacing when a protected atom has displaced several
  // characters. The advance estimate is used for choosing a trial, never
  // to approve it. The caller verifies the actual styled lines in the DOM.
  function choose(box,maxRows) {
    const first=optimize(box);
    if(!first || first.ends.length<=1 || first.ends.length>maxRows ||
       !first.broken && first.gap<3.45*box.size || box.units.length>1000)return first;
    let best=first;
    for(const spacing of [.008,.016,.024,.032]){
      const units=box.units.map(u=>({...u,width:u.width+Array.from(u.text).length*spacing*box.size}));
      const candidate=optimize({...box,units});
      if(!candidate || candidate.broken>best.broken ||
         candidate.ends.length>Math.min(first.ends.length+1,maxRows) ||
         candidate.tail<Math.min(first.tail,3.5*box.size) ||
         candidate.gap>Math.max(first.gap,3.5*box.size) ||
         candidate.broken===best.broken && candidate.gap>=best.gap-.24*box.size)continue;
      best={...candidate,spacing};
      if(!best.broken && best.gap<3.3*box.size)break;
    }
    return best;
  }

  // Composition slices by code point. Only expose prefix candidates
  // shared by the semantic cutter and this actual presentation. A
  // normalization that changed offsets is not evidence of a safe cut.
  function previewEnds(text,hint) {
    const base=FulltextText.prefixEnds(text);
    if(!base.length || text.length>2*limit)return base;
    const list=units(text,hint),raw=FulltextText.plain(text);
    if(list.map(u=>u.text).join("")!==raw)return base;
    const allowed=new Set();
    let index=0;
    for(const u of list){
      index+=Array.from(u.text).length;
      if(u.penalty<70 || raw[u.end]===" ")allowed.add(index);
    }
    return base.filter(n=>allowed.has(n));
  }

  return {minSize,acceptPlacement,frame,release,units,measure,optimize,choose,apply,previewEnds};
})();

