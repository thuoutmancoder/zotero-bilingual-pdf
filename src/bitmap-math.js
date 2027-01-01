"use strict";

// In older journals the entire mathematical alphabet may be a sequence
// of independent one-bit image masks. The number and sometimes a unit
// are still text. Never infer a missing symbol from the tag or subject.
var FulltextBitmapMath=(()=>{
  const inside=(g,t,b)=>g[2]>=t-.1 && g[4]<=b+.1;
  function isolate(layout,tag) {
    const k=layout.mathInk, em=tag.size, box=tag.rect;
    if(!k?.bitmaps?.length || !k.print?.length || !(em>=5 && em<22))return;
    const right=box[0],left=right>layout.width*.57?layout.width*.48:0;
    let t=box[1]-em*5,b=box[3]+em*1.75;
    for(const line of layout.lines||[]) {
      const q=line.rect;
      if(!q || q[0]<left || q[0]>=right || q[2]-q[0]<em*.6 || line.equation)continue;
      if(q[3]<box[1])t=Math.max(t,q[3]+.32);
      if(q[1]>box[3])b=Math.min(b,q[1]-.32);
    }
    const bits=k.bitmaps.filter(g=>g[1]>=left && (g[3]<right ||
      g[3]<box[2]+.5 && g[4]<box[1]-.5) && inside(g,t,b));
    if(bits.length<5 || bits.length>160 || !bits.some(g=>g[0]==="=") ||
       bits.some(g=>g[0]==="?" || !g[5]))return;
    const rect=[Math.min(...bits.map(g=>g[1])),Math.min(...bits.map(g=>g[2])),
      Math.max(...bits.map(g=>g[3])),Math.max(...bits.map(g=>g[4]))];
    if(rect[3]-rect[1]>em*6 || rect[3]<box[1]-em || rect[1]>box[3] ||
       rect[2]-rect[0]<em*2 || rect[2]-rect[0]>layout.width*.58)return;
    const u=[rect[0],Math.min(rect[1],box[1]),box[2],Math.max(rect[3],box[3])];
    if((layout.blocks||[]).some(q=>q.rect && q.rect[0]<u[2] && q.rect[2]>u[0] &&
         q.rect[1]<u[3] && q.rect[3]>u[1]))return;
    return {bits,rect,fullRect:u,em};
  }

  function measure([c,x,t,r,b,mask],em) {
    // Recover baseline and size from the ink of descenders, x-height
    // letters, raised primes, and small capitals in a separate pass.
    const w=r-x,h=b-t;
    const small=/^\d$/.test(c)?h<em*.55:/^[inruμgmsc]$/.test(c)?h<em*(/[ig]/.test(c)?.56:.379):
      /^[′″]$/.test(c) || c==="−" && w<.6*em;
    const size=small?.7*em:em;
    const tall=(c==="("||c===")") && h>em*1.3;
    let y=b;
    if(c==="√")y=t;
    else if(/^[=−+×|()]$/.test(c))y=(t+b)/2+.253*size;
    else if(/^[γβμjfg]$/.test(c) && h>size*.56)y=b-.2*size;
    return {c,x,y,r,t,b,mask,em:size,advance:w,ext:tall};
  }

  function read(eq,layout,api) {
    const k=layout.mathInk;
    const run=eq.bitmapRegion || isolate(layout,{size:eq.size,rect:eq.numberRect});
    if(!run)return;
    const {bits,em,fullRect:[l,t,r,b]}=run;
    const [left,top,right,bottom]=eq.eraseRect;
    if(left>l+.1 || top>t+.1 || right<r-.1 || bottom<b-.1)return;
    const mark=api.rulesFor(k,[l,t,r,b]);
    if(mark.paths.length)return;
    const glyphs=[],unit=[],tag=[];
    for(const p of k.print) {
      const [,x,y,X,h]=p;
      if((x+X)/2<l || (x+X)/2>r+.25 || y-.3*h<t || y-.3*h>b)continue;
      const g=api.glyph(p,k);
      if(!g)return;
      glyphs.push(g);
      if(x>=eq.numberRect[0]-.3)tag.push(g);else unit.push(g);
    }
    if(tag.sort((a,b)=>a.x-b.x).map(g=>g.c).join("")!==eq.number ||
       (unit.length && !/^[a-zA-Z]{1,4}$/.test(unit.map(g=>g.c).join(""))))return;
    const art=bits.map(g=>measure(g,em)).sort((a,b)=>a.t-b.t || a.x-b.x);
    // One typeface uses the decimal point mask again at the math
    // axis for multiplication. Its height relative to the operands
    // distinguishes the two even though the bitmap bytes are identical.
    for(const g of art){
      if(g.c!==".")continue;
      const operand=h=>h.em===em && /^[A-Za-zα-ωΑ-Ω]$/u.test(h.c) &&
        Math.abs(h.y-(g.t+g.b)/2-.25*em)<em*.09;
      if(art.some(h=>operand(h) && h.r<=g.x && g.x-h.r<=em) &&
         art.some(h=>operand(h) && h.x>=g.r && h.x-g.r<=em)){
        g.c="·";g.y=(g.b+g.t)/2+.25*em;
      }
    }
    // Locate a real inter-line gap in the image masks. Keep both sides
    // of each fraction together even if the numerator is a single digit.
    const ir=globalThis.FulltextMathDocument,items=[...art,...unit],slots=ir?.material(items,"bitmap");
    if(slots?.unresolved)return;
    const rows=[[]];let end=-Infinity;
    for(const g of art) {
      const prev=rows.at(-1);
      if(g.t-end>em*.21 && prev.some(h=>h.c==="=") &&
         art.some(h=>h.t>=g.t && h.t<g.t+em*1.4 && /[=×]/.test(h.c)))rows.push([]);
      rows.at(-1).push(g);
      end=Math.max(end,g.b);
    }
    if(rows.length>2 || rows.length===2 && unit.length)return;
    let source="";
    const order=[];
    for(let i=0;i<rows.length;i++){
      const band=rows[i],a=Math.min(...band.map(g=>g.t)),z=Math.max(...band.map(g=>g.b));
      const rules=mark.rules.filter(p=>p.y>=a-.25 && p.y<=z+.25);
      const text=api.expression([...band,...unit],rules,i>0,order);
      if(!text || i && !/^(?:=|\\times|[+-])/.test(text))return;
      source+=text;
    }
    if(ir&&!ir.placement(items,order))return;
    for(const [i,g] of order.entries())g.order=i;
    const result={glyphs,art,extra:[],rules:mark.rules,rect:run.fullRect,latex:source,bitmap:true};
    if(order.mathDocument)Object.defineProperty(result,"structure",{value:order.mathDocument});
    return slots?ir.bind(result,slots):result;
  }
  return {isolate,read};
})();
