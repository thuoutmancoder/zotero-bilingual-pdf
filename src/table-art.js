/* global FulltextMathArt */
"use strict";

// Passive table cells are never sent to the translation service. A path
// inside one of these cells may encode a symbol that is absent from PDF
// text extraction. Restore it at the source coordinates with its original
// outline and a separate Unicode character. No generated approximation.
var FulltextTableArt=(()=>{
  const fmt=n=>Number(n.toFixed(5)).toString();
  function match(g,line,near) {
    const {x,t,r,b,c}=g,em=line.size,boxes=line.glyphBoxes;
    if(!(em>=3 && em<36) || !boxes?.length || r-x>em*1.35 || b-t>em*1.4 ||
       t<line.rect[1]-em*.28 || b>line.rect[3]+em*.24)return;
    const inText=boxes.find(([ch,l,y,R,B])=>ch===c && Math.abs(l-x)<.16 && Math.abs(R-r)<.16 &&
      Math.abs(y-t)<.16 && Math.abs(B-b)<.16);
    if(inText && line.bitmapRects?.some(([l,y,R,B])=>Math.abs(x-l)<.16 && Math.abs(t-y)<.16 &&
       Math.abs(r-R)<.16 && Math.abs(b-B)<.16))return "slot";
    // Only accept a matched pair wrapped around a single variable.
    if(c==="⟨" || c==="⟩"){
      const left=c==="⟨";
      const base=boxes.find(([ch,l,,R])=>/^[A-Za-zα-ωΑ-Ω]$/u.test(ch) &&
        Math.abs(left?l-r:x-R)<.22*em);
      if(base && b-t>.56*em && near.some(h=>h.c===(left?"⟩":"⟨") &&
         Math.abs(h.t-t)+Math.abs(h.b-b)<.25 &&
         Math.abs(left?h.x-base[3]:base[1]-h.r)<.22*em))return "pair";
    }
    if(c==="\u0303" && b-t<em*.27 && boxes.some(([ch,l,y,R])=>
       /^[A-Za-zα-ωΑ-Ω]$/u.test(ch) && (x+r)/2>=l && (x+r)/2<=R &&
       b<y+.15*em && b>=y-.30*em))return "accent";
    if(/^\p{Script=Greek}$/u.test(c) && b-t>em*.32 &&
       Math.abs(x-boxes.at(-1)[3])<em*.18 && /(?:ln|log|sin|cos|tan)\s*$/.test(line.text))return "operand";
  }
  function isolated(clean,scale,g) {
    const x=Math.floor(g.x*scale)-2,y=Math.floor(g.t*scale)-2;
    const w=Math.ceil(g.r*scale)+2-x,h=Math.ceil(g.b*scale)+2-y;
    if(x<0 || y<0 || x+w>clean.width || y+h>clean.height || w*h>18000)return;
    const data=clean.getContext("2d").getImageData(x,y,w,h).data;
    let dark=0;
    for(let k=0;k<w*h;k++){
      const j=4*k;
      if(Math.min(data[j],data[j+1],data[j+2])>=253)continue;
      if(k<w || k>=w*(h-1) || k%w===0 || k%w===w-1 ||
         Math.max(data[j],data[j+1],data[j+2])-Math.min(data[j],data[j+1],data[j+2])>3)return;
      if(data[j]<208)dark++;
    }
    if(dark>=2 && dark<w*h*.72)return [x+1,y+1,w-2,h-2];
  }
  // Some affiliation numbers are isolated one-bit images. Keep the
  // original mask as a selectable glyph, so the adjacent institution
  // can keep its own font. Do not interpret decorative images as text.
  function affiliationMark(g,line) {
    const first=line.glyphBoxes?.[0];
    return line.identifier && !line.tableCell && line.bitmapRects?.length===1 &&
      first?.[0]===g.c && line.glyphBoxes.length>5 && g.b-g.t<line.size*.78 &&
      g.b<=line.rect[1]+line.size*.72 && g.r<=line.glyphBoxes[1][1]+.15 &&
      match(g,line,[])==="slot";
  }
  function prepare(doc,layout,rows,clean,scale,cmap){
    const shapes=[...(layout.mathInk?.tableGlyphs||[])];
    if(rows.some(({line})=>line.identifier && line.bitmapRects?.length===1)){
      for(const [c,x,t,r,b,mask]of layout.mathInk?.bitmaps||[]){
        if(!mask || !/^\d$/.test(c))continue;
        const g={c,x,t,r,b,mask};
        if(rows.some(({line})=>affiliationMark(g,line)))shapes.push(g);
      }
    }
    const result=new Map();
    if(!shapes?.length || shapes.length>120 || !layout.transform?.every(Number.isFinite))return result;
    const [a,b,c,d,e,f]=layout.transform,det=a*d-b*c;
    if(Math.abs(det)<1e-7)return result;
    const symbols=[],items=[];
    for(const g of shapes){
      const near=rows.filter(({line,display})=>!display && !line.ocr &&
        (g.mask?affiliationMark(g,line):line.tableCell) &&
        line.rect[0]-9<=g.x && line.rect[2]+9>=g.r && line.rect[1]-3<=g.t && line.rect[3]+3>=g.b);
      const hits=near.map(({line})=>({line,kind:match(g,line,shapes)})).filter(v=>v.kind);
      if(hits.length!==1)continue;
      const {line,kind}=hits[0],bounds=isolated(clean,scale,g);
      if(!bounds)continue;
      // A table may also contain an overlaid diagram or shaded legend.
      // Never clear a stroke that another identified symbol uses.
      if(shapes.some(o=>o!==g && Math.min(g.r,o.r)-Math.max(g.x,o.x)>-.15 &&
          Math.min(g.b,o.b)-Math.max(g.t,o.t)>-.15))continue;
      const em=g.mask?(g.b-g.t)*1.35:line.size,x=g.x,y=kind==="accent"?g.b+em*.73:g.b-(kind==="pair"?em*.18:0);
      symbols.push({...g,em,y,advance:g.r-x,parts:[g]});
      items.push({line,kind,bounds,x,em,txt:g.c,
        tm:[d/det,-b/det,c/det,-a/det,(d*(x-e)-c*(y-f))/det,(a*(y-f)-b*(x-e))/det].map(fmt).join(" ")});
    }
    if(!symbols.length)return result;
    const face={ref:FulltextMathArt.font(doc,symbols,cmap),wide:false};
    if(!face.ref)return result;
    for(const [i,item]of items.entries()){
      const {line,kind,bounds,x,txt,em,tm}=item;
      if(!result.has(line))result.set(line,{slots:[],extra:[],clear:[]});
      const group=result.get(line);
      group[kind==="slot"?"slots":"extra"].push({face,x,txt,tm,color:"0 0 0",
        size:fmt(em),code:(i+1).toString(16).padStart(2,"0")});
      group.clear.push(bounds);
    }
    for(const [line,group]of result){
      if(group.slots.length!==(line.bitmapRects?.length||0) ||
         group.extra.filter(g=>g.txt==="⟨").length!==group.extra.filter(g=>g.txt==="⟩").length)result.delete(line);
    }
    return result;
  }
  return {prepare,_test:{match,isolated,affiliationMark}};
})();
