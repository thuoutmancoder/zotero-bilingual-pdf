/* global FulltextMathArt, FulltextBitmapMath */
"use strict";

// Retain two independent descriptions of a born-digital display.
// The impression uses only visible, encoded PDF glyphs and verified rules.
// The expression uses their two-dimensional relationships. An uncertain
// reading must never determine the shape, weight or position of a glyph.
var FulltextPrintedMath = (() => {
  const inside = ([l,t,r,b],x,y,gap=.42) => x>=l-gap && y>=t-gap && x<=r+gap && y<=b+gap;
  const overlap = ([l,t,r,b],[x,y,X,Y]) => Math.max(0, Math.min(r,X)-Math.max(l,x)) *
    Math.max(0, Math.min(b,Y)-Math.max(t,y));
  const byX = (a,b) => a.x-b.x || a.y-b.y;
  const mx = g => (g.x+g.r)/2;
  const my = g => g.y-g.em*.30;
  const fam = name => String(name || "").replace(/^[A-Z]{6}\+/,"");
  const brackets = new Map([[0,"("],[1,")"],[2,"["],[3,"]"],[8,"{"],[9,"}"],
    [16,"("],[17,")"],[18,"("],[19,")"],[104,"["],[105,"]"]]);
  function symbol(c,raw,font,code) {
    if(c==="?") {
      if(/^(?:CMEX\d+|TeX_CM_Maths_Extension)$/i.test(font)) {
        if(code===12)return "|";
        if(code>=112 && code<=115)return "√";
        if(brackets.has(code))return brackets.get(code);
      }
      if(font==="AdvP4C4E46" && code>=2 && code<=5)return code%2?")":"(";
      if(!/^[∑∫√∣|⃒/()[\]{}\u0303\u0305\u203e\u00af]$/u.test(raw))return "";
      c=raw;
    }
    if(font==="AdvminionSymbols" && code===1 && c==="\x01")return "=";
    if(font==="AdvP4C4E51" && c===";")return ",";
    if(/^[’ʹ']$/.test(c))return "′";
    if(/^["˝]$/.test(c))return "″";
    if(/^[⃒∣]$/.test(c))return "|";
    if(/^[\u0305\u203e\u00af]$/.test(c))return "\u0305";
    return ({µ:"μ","∕":"/","⋅":"·","∙":"·","—":"−"})[c] || c;
  }
  function glyph(g,ink) {
    const [s,x,y,r,em,id,code,k,raw,color]=g;
    const face=ink.faces[id];
    if(!face || !(r>x && em>=2 && em<=36 && k>=.2 && k<=5) ||
      ![x,y,r,em,k].every(Number.isFinite) || !Number.isInteger(code) || code<0 || code>65535 ||
      (color && !/^#[0-9a-f]{6}$/i.test(color)))return null;
    const c=symbol(s,raw,fam(face),code);
    if(!c || c.length!==1 || /[\x00-\x1f\x7f-\x9f\uFFFD\uE000-\uF8FF]/.test(c))return null;
    return {c,x,y,r,em,face,code,k,color,ext:s==="?",copy:c==="\u0305"?"\u200b":c};
  }
  function rulesFor(ink,rect) {
    const rules=[], paths=[];
    for(const [x,y,r,w] of ink.rules||[]) {
      if(inside(rect,(x+r)/2,y,1.5))rules.push({x,r,y,w});
    }
    for(let j=0;j<(ink.marks?.length||0);j++){
      const [c,x,t,r,b]=ink.marks[j],pen=ink.outlines?.[j];
      const y=(t+b)/2, w=b-t;
      if(!inside(rect,(x+r)/2,y,1.5))continue;
      const isolatedCap=c==="cap" && !ink.marks.some(([s,a,z,A])=>s==="up" &&
        Math.abs(z-t)<.22 && Math.abs(A-x)<.7);
      if(c==="frac" || isolatedCap || (c==="?" && w>0 && w<1 && r-x>Math.max(3.5,w*10)))rules.push({x,r,y,w});
      else paths.push({c,x,t,r,b,pen});
    }
    return {rules,paths};
  }
  // In a tight column the tag can be appended to the last run of a
  // display. Split only a real, separately spaced tag at the margin,
  // with a mathematical operator nearby, never "see Equation (2)".
  function splitTags(lines,references,width) {
    const result=[];
    for(const l of lines) {
      const m=l.text?.match(/\s+(\(\d+[a-z]?\))\s*$/i);
      if(!m || references.has(l) || l.identifier || !l.glyphBoxes ||
          !l.rect || l.rect[2]<width*.36 || l.rect[2]>width*.55 && l.rect[2]<width*.81 ||
          /[a-z]{5}/.test(l.text.replace(/<[^>]*>/g,"")) ||
          !/[∑=+√≈≜⇌→−α-ω]/.test(l.text)) {result.push(l);continue;}
      const text=l.text.slice(0,m.index).trimEnd();
      const g=l.glyphBoxes.filter(v=>v[0]?.trim());
      const tag=g.slice(-m[1].length),body=g.slice(0,-tag.length);
      if(!body.length || tag.map(v=>v[0]).join("")!==m[1] ||
          tag[0][1]-body.at(-1)[3]<l.size*.72 ||
          !lines.some(a=>a.rect && a.rect[0]<tag[0][1] && a.rect[0]>tag[0][1]-width*.5 &&
            Math.abs(a.rect[1]-l.rect[1])<l.size*2.25 && /[=≈≜⇌→]/.test(a.text))) {
        result.push(l);continue;
      }
      const half=(glyphBoxes,text)=>({...l,glyphBoxes,text,equation:true,
        rect:[Math.min(...glyphBoxes.map(g=>g[1])),Math.min(...glyphBoxes.map(g=>g[2])),
              Math.max(...glyphBoxes.map(g=>g[3])),Math.max(...glyphBoxes.map(g=>g[4]))]});
      result.push(half(body,text),half(tag,m[1]));
    }
    return result;
  }

  function impression(eq,layout) {
    const ink=layout.mathInk;
    if(!ink?.print?.length || !ink.faces || ink.printOverflow || ink.overflow ||
       !eq.lines?.length || !eq.eraseRect || (eq.lines||[]).some(l=>l.rotation||l.ocr))return;
    const rect=eq.fullRect, [l,t,r,b]=rect;
    const [left,top,right,bottom]=eq.eraseRect;
    if(left>l+.2 || right<r-.2 || top>t+.65 || bottom<b-.65 || b-t>108)return;
    // A line extractor may split an equation at a legacy punctuation
    // font. Reclaim a whole internal fragment only when it isn't owned
    // by a body paragraph, a table, the margin, or another display.
    const own=new Set([...eq.lines,...(eq.numberLines||[])]);
    const extra=[];
    for(const line of layout.lines||[]) {
      if(own.has(line) || !line.rect || overlap(line.rect,eq.eraseRect)<1)continue;
      const [a,z,A,Z]=line.rect;
      if(!line.glyphBoxes?.some(([,x,y,X,Y])=>inside(eq.eraseRect,(x+X)/2,(y+Y)/2,0)))continue;
      if(line.rotation || line.ocr || line.identifier || line.tableCell ||
         a<l-.5 || A>r+.5 || z<t-.5 || Z>b+.5 ||
         layout.refLines?.includes(line) || layout.blocks?.some(q=>q.lines?.includes(line)) ||
         !/[=≈≫≤≥]/.test(line.text) || /[a-z]{6}/.test(line.text))return;
      extra.push(line);
    }
    const body=[], tag=[];
    for(const g of ink.print) {
      const [,x,y,X,em]=g, cx=(x+X)/2;
      // The baseline of an extensible delimiter or a roof is at its
      // top edge, unlike the baseline of a letter beside it.
      const barPiece=g[0]==="?" && g[6]===12 &&
        /^(?:CMEX\d+|TeX_CM_Maths_Extension)$/i.test(fam(ink.faces[g[5]]));
      const cy=barPiece ? y+em*.3 : g[0]==="?" || g[0]==="√" ? y : y-em*.3;
      if(!inside(rect,cx,cy)) {
        // An unassigned glyph would be erased with this region.
        if(inside(eq.eraseRect,cx,cy,-.15))return;
        continue;
      }
      const s=glyph(g,ink);
      if(!s)return;
      (eq.numberRect && inside(eq.numberRect,cx,cy)?tag:body).push(s);
    }
    // A cropped subset may omit a superscript at the right edge. Never
    // accept a plausible but truncated expression in that situation.
    for(const line of own)for(const [c,x,y,X,Y] of line.glyphBoxes||[]){
      if(!/^[0-9]$/.test(c))continue;
      if(![...body,...tag].some(g=>g.c===c && Math.abs(g.x-x)<g.em*.33 &&
         g.y>=y-.22*g.em && g.y<=Y+.32*g.em))return;
    }
    const anchor=body.find(g=>/[=≈≜≤≥→⇌↔]/.test(g.c));
    if(body.length<3 || body.length>384 || tag.sort(byX).map(g=>g.c).join("")!==(eq.number||"") ||
       !anchor || eq.numberRect && body.some(g=>mx(g)>eq.numberRect[0] && my(g)>=eq.numberRect[1]-.5))return;
    const {rules,paths}=rulesFor(ink,rect);
    if(paths.some(g=>g.x<left-.1||g.t<top-.1||g.r>right+.1||g.b>bottom+.1) || rules.some(z=>!(z.w>0 && z.w<=1.4 && z.r>z.x && z.x>=left && z.r<=right)))return;
    if(ink.bitmaps?.some(m=>overlap(m.rect||m.slice(1,5),rect)>1))return;
    const art=paths.length?(typeof FulltextMathArt!=="undefined" && FulltextMathArt.decode(paths,anchor.em)):
      {art:[],terms:[]};
    if(!art)return;
    const glyphs=[...body,...tag];
    for(const line of own)for(const [c,x,y,X,Y] of line.glyphBoxes||[]){
      if(!c?.trim() || X<=x+.1)continue;
      const printed=glyphs.some(g=>x<g.r+.1 && X>g.x-.1 && Math.abs(g.x-x)<g.em*.33 &&
        g.y>=y-.33*g.em && g.y<=Y+.33*g.em);
      if(!printed && !art.art.some(g=>x<g.r-.25 && X>g.x+.25 && Y>g.t && y<g.b))return;
    }
    // Identical text emitted twice in a publisher's obsolete layer
    // cannot be distinguished safely by plain text comparison.
    const seen=new Set();
    for(const g of body) {
      const key=[g.c, Math.round(g.x*20),Math.round(g.y*20)].join("/");
      if(seen.has(key))return;
      seen.add(key);
    }
    return {glyphs:[...body,...tag],body:[...body,...art.terms],rules,extra,rect,art:art.art};
  }
  function project(eq,layout) {
    if(eq.numberRect && layout.mathInk?.bitmaps?.length && typeof FulltextBitmapMath!=="undefined") {
      const run=FulltextBitmapMath.read(eq,layout,{rulesFor,glyph,expression});
      if(run)return run;
    }
    let page=impression(eq,layout);
    if(!page && !eq.numberRect && eq.eraseRect && eq.fullRect) {
      // A mathematical definition can sit between "where" and the
      // following sentence. Both text fragments have independent boxes.
      // Restrict ownership to the intervening, complete math cells.
      const [l,t,r,b]=eq.eraseRect, [x,y,X,Y]=eq.fullRect;
      const nearby=(layout.blocks||[]).filter(z=>z.rect && z.rect[1]<Y && z.rect[3]>y);
      if(l>x+2 && r<X-2 && r-l>4*eq.size &&
          nearby.some(z=>Math.abs(l-z.rect[2])<1.25) && nearby.some(z=>Math.abs(r-z.rect[0])<1.25)) {
        const owned=new Set(eq.lines);
        const lines=eq.lines.map(q=>({...q,glyphBoxes:(q.glyphBoxes||[]).filter(([,a,u,A,U])=>
          inside(eq.eraseRect,(a+A)/2,(u+U)/2,0))}));
        const rect=[l,Math.max(t,y),r,Math.min(b,Y)];
        page=impression({...eq,fullRect:rect,lines},{...layout,lines:layout.lines.filter(q=>!owned.has(q))});
      }
    }
    if(!page)return;
    const order=[];
    page.latex=expression(page.body,page.rules,false,order);
    if(page.latex) {
      const hooks=[];
      for(const [i,g] of order.entries()) {
        const glyph=Number.isInteger(g.artIndex)?page.art[g.artIndex]:g;
        glyph.order=i;
        if(glyph.c==="√" && glyph.ext) {
          if(hooks.some(h=>Math.abs(h.x-glyph.x)<.15 && Math.abs(h.r-glyph.r)<.15 &&
              glyph.y>h.y && glyph.y-h.y<glyph.em*3.5))glyph.copy="\u200b";
          else hooks.push(glyph);
        }
      }
    }
    return page;
  }

  const commands={
    α:"alpha",β:"beta",γ:"gamma",δ:"delta",ε:"varepsilon",ϵ:"epsilon",ζ:"zeta",η:"eta",θ:"theta",
    κ:"kappa",λ:"lambda",μ:"mu",ν:"nu",ξ:"xi",π:"pi",ρ:"rho",σ:"sigma",τ:"tau",υ:"upsilon",
    φ:"phi",χ:"chi",ψ:"psi",ω:"omega",Γ:"Gamma",Δ:"Delta",Θ:"Theta",Λ:"Lambda",Σ:"Sigma",Ω:"Omega",
    "×":"times","·":"cdot","•":"bullet","±":"pm","∞":"infty","≃":"simeq","≈":"approx","≜":"triangleq",
    "≥":"geq","≤":"leq","≠":"ne","≫":"gg","≪":"ll","→":"to","⇌":"rightleftharpoons","↔":"leftrightarrow","⋯":"cdots","′":"prime","∑":"sum"
  };
  const prime=c=>/^[′″]$/.test(c);
  const ext=g=>g.ext && /^[(){}[\]|/∑]$/.test(g.c);
  const byY=(a,b)=>a.y-b.y || a.x-b.x;
  function atom(c) {
    if(commands[c])return "\\"+commands[c]+" ";
    if(c==="″")return "\\prime\\prime ";
    if(c==="−")return "-";
    if(c==="{" || c==="}" || c==="%")return "\\"+c;
    if(/^[A-Za-z0-9.,;:=+\-/<>()\[\]|]$/.test(c))return c;
    return null;
  }
  const compact=s=>s.replace(/ +(?=[^A-Za-z]|$)/g,"").trim();
  // Keep a root's roof attached to its own hook before classifying
  // horizontal rules. A roof and a fraction often share both end points.
  function operators(body,rules) {
    const roofs=[];
    for(const g of body.filter(g=>g.c==="\u0305").sort(byY)) {
      const p=roofs.find(p=>Math.abs(p.y-g.y)<.2 && g.x<=p.r+.45 && g.r>=p.x-.45);
      if(p){p.r=Math.max(g.r,p.r);p.x=Math.min(p.x,g.x);p.pieces.push(g);}
      else roofs.push({x:g.x,y:g.y,r:g.r,roof:true,pieces:[g]});
    }
    const spans=[...roofs,...rules.map(r=>({...r}))];
    const roots=[];
    for(const g of body.filter(g=>g.c==="√").sort(byY)) {
      // Tall Computer Modern radicals use multiple pieces in one column.
      const upper=roots.find(({hook:h})=>Math.abs(h.x-g.x)<.15 && Math.abs(h.r-g.r)<.15 &&
        g.y>h.y && g.y-h.y<g.em*3.5);
      if(upper) {
        (upper.pieces??=[]).push(g);
        continue;
      }
      const p=spans.filter(z=>!z.hook && Math.abs(z.x-g.r)<g.em*.32 && Math.abs(z.y-g.y)<g.em*.23)
        .sort((a,b)=>Math.abs(a.x-g.r)+Math.abs(a.y-g.y)-Math.abs(b.x-g.r)-Math.abs(b.y-g.y))[0];
      if(!p)return;
      p.hook=g;
      roots.push(p);
    }
    if(spans.some(s=>s.roof && !s.hook))return;
    // Resolve accents and sums by horizontal overlap before sorting
    // scripts. A summation's upper bound can precede the operator in
    // the file, while its lower bound can be several text runs later.
    const row=body.filter(g=>!/[√\u0305]/u.test(g.c)).map(g=>({...g,pieces:[g]}));
    const used=new Set();
    for(const g of row) {
      if(g.c==="⎛" || g.c==="⎞") {
        const lower=row.find(o=>o.c===(g.c==="⎛"?"⎝":"⎠") && Math.abs(o.x-g.x)<.1 &&
          o.y>g.y && o.y-g.y<g.em*1.5);
        if(!lower)return;
        g.c=g.c==="⎛"?"(":")";g.ext=true;used.add(lower);
        g.pieces.push(...lower.pieces);
      }else if(g.c==="\u0303") {
        const base=row.filter(p=>p!==g && !p.accent && !ext(p) && /[A-Za-zα-ω]/.test(p.c) &&
          mx(p)>g.x-.3 && mx(p)<g.r+.55 && Math.abs(p.y-g.y)<.28*g.em)
          .sort((a,b)=>Math.abs(mx(a)-mx(g))-Math.abs(mx(b)-mx(g)))[0];
        if(!base)return;
        base.accent="tilde";base.pieces.push(...g.pieces);used.add(g);
      }else if(g.c==="∑") {
        const bounds=row.filter(p=>p!==g && p.em<g.em*.88 && mx(p)>g.x && mx(p)<g.r &&
          p.y>=g.y-g.em*1.1 && p.y<=g.y+g.em*2.6);
        g.low=bounds.filter(b=>b.y>g.y+g.em*.25);
        g.high=bounds.filter(b=>!g.low.includes(b));
        for(const b of bounds)used.add(b);
      }else if(g.c==="|" && g.ext) {
        const head=row.filter(p=>p.ext && p.c==="|" && p.y<g.y && Math.abs(p.x-g.x)<.1).sort(byY)[0];
        if(head) {head.pieces.push(...g.pieces);used.add(g);}
      }
    }
    return {row:row.filter(g=>!used.has(g)),spans};
  }

  function majorRow(row) {
    // Oversized parentheses surrounding small fractions are deliberately
    // taller than the surrounding type. Their baseline is not the text row.
    const simple=row.filter(g=>!g.tex && !ext(g) && !prime(g.c) && !/^[()[\]{}|]$/.test(g.c));
    if(!simple.length)return;
    const max=Math.max(...simple.map(g=>g.em));
    const main=simple.filter(g=>g.em>=max*.803);
    // Count support in a baseline neighbourhood, tolerating fractions
    // of a point of optical offset between Latin and Symbol fonts.
    let best=main[0],score=0;
    for(const g of main) {
      const votes=main.reduce((s,h)=>s+(Math.abs(g.y-h.y)<max*.09?1:0),0) +
        (/[=≈→≜]/.test(g.c)?1.2:/[a-zA-Z0-9α-ω]/.test(g.c)?.2:0) +
        (max<7 && main.length<=3 && g.em===max?.15:0);
      if(votes>score){score=votes;best=g;}
    }
    const base=main.filter(h=>Math.abs(best.y-h.y)<max*.09).sort(byY);
    return {em:base.map(h=>h.em).sort((a,b)=>a-b)[Math.floor((base.length-1)/2)],y:base[Math.floor(base.length/2)].y};
  }

  // Collect the physical pieces of each parsed node in logical order.
  // This order is independent of paint coordinates and of the order in
  // which a producer emitted the page's font subsets or image masks.
  function part(row,spans,depth=0,order) {
    if(!row.length || depth>10)return;
    if(!spans.length)return linear(row,depth,order);
    const width=s=>s.r-(s.hook?.x??s.x);
    // A numerator can be one radical the full width of the fraction.
    // A few rounding units must not make the radical its own parent.
    // If the fraction encloses the hook, the fraction is the outer node.
    const owns=(a,b)=>!a.hook && b.hook && a.x<=b.hook.x+.12 && a.r>=b.r-.12;
    spans.sort((a,b)=>owns(a,b)?-1:owns(b,a)?1:width(b)-width(a) || a.y-b.y);
    const [span,...others]=spans;
    const inSpan=x=>x>=span.x-.12 && x<=span.r+.12;
    const inner=others.filter(s=>inSpan((s.x+s.r)/2));
    if(inner.some(z=>z.x<span.x-.55 || z.r>span.r+.55))return;
    const within=row.filter(g=>inSpan(mx(g)));
    if(!within.length)return;
    const rest=others.filter(s=>!inner.includes(s));
    let tex;
    const pieces=[];
    if(span.hook) {
      // A long radical rule can cover the next binary sign but none
      // of its operand. A radicand must not end in a dangling operator.
      const last=within.reduce((a,b)=>a.r>b.r?a:b);
      if(/^[+−×]$/.test(last.c) && !inner.some(s=>s.r>last.x) &&
          row.some(g=>g.x>=last.r-.15 && mx(g)>span.r && Math.abs(g.y-last.y)<last.em*.25)) {
        within.splice(within.indexOf(last),1);
      }
      if(within.some(g=>!g.tex && !ext(g) && g.y<span.y-.5))return;
      pieces.push(span.hook,...(span.pieces||[]));
      const radicand=part(within,inner,depth+1,pieces);
      if(!radicand || /[=+/-]$/.test(radicand))return;
      tex="\\sqrt{"+radicand+"}";
    }else{
      const above=within.filter(g=>(ext(g)?g.y+.14*g.em:my(g))<span.y);
      const below=within.filter(g=>!above.includes(g));
      if(!above.length && below.length===1 && !inner.length && Math.abs(span.y-below[0].y)<below[0].em*.95){
        const term=atom(below[0].c);
        if(!term)return;
        pieces.push(...below[0].pieces);
        tex="\\bar{"+term.trim()+"}";
      }else{
        const num=part(above,inner.filter(s=>s.y<span.y),depth+1,pieces);
        const den=part(below,inner.filter(s=>s.y>=span.y),depth+1,pieces);
        if(!num || !den)return;
        tex="\\frac{"+num+"}{"+den+"}";
      }
    }
    const other=row.filter(g=>!within.includes(g));
    other.push({x:span.hook?.x??span.x,r:span.r,tex,c:"",y:span.y,em:0,pieces});
    // Sibling fractions do not introduce a deeper level of nesting.
    return part(other,rest,depth,order);
  }
  function script(nodes,depth) {
    const text=nodes.map(g=>g.c).join("");
    if(/^[a-z]{4,}−[a-z]{3,}$/i.test(text))return "\\text{"+text.replace(/−/g,"-")+"}";
    if(/^[A-Za-z]{2,}$/.test(text) && nodes.every(g=>!/(?:Ital|[-,]I$|Maths_Italic)/i.test(g.face)))return "\\mathrm{"+text+"}";
    return linear(nodes,depth+1);
  }
  function linear(row,depth,order) {
    if(!row.length || depth>10)return;
    row.sort(byX);
    const base=majorRow(row);
    const lane=(g,i)=>{
      if(g.tex || ext(g) || !base || g.c==="∑")return "";
      if(prime(g.c) && (!depth || g.em<base.em*.9 || Math.abs(g.y-base.y)>.12*g.em ||
         row.some(s=>/[α-ωA-Za-z]/.test(s.c))))return "sup";
      const dy=g.y-base.y;
      if(/^[()[\]{}|]$/.test(g.c) && g.em>base.em*1.1)return "";
      if(g.em<base.em*.866 && Math.abs(dy)>.091*base.em)return dy>0?"sub":"sup";
      // Many print systems impose a minimum script size. In a nested
      // numerator the subscript then differs by only a fraction of a point.
      const prev=row[i-1];
      if(base.em<7 && g.em<base.em*.965 && dy>base.em*.13 && dy<base.em*.34 &&
          /^[a-zα-ω]$/.test(g.c) && /^[A-Za-zα-ω]$/.test(prev?.c||"") &&
          Math.abs(prev.y-base.y)<.09*base.em && g.x-prev.r<base.em*.22)return "sub";
      if(Math.abs(dy)>.42*base.em)return "ambiguous";
      return "";
    };
    const lanes=row.map(lane);
    // The sign of a negative power can be typeset in full-size Symbol
    // at the raised digit's height. A same-height subtraction stays inline.
    if(base)for(let i=1;i+1<row.length;i++){
      const g=row[i],digit=row[i+1];
      if(!lanes[i] && !lanes[i-1] && lanes[i+1]==="sup" && /^[−+-]$/.test(g.c) &&
        /^[0-9]$/.test(digit.c) && g.y<base.y-base.em*.17 &&
        Math.abs(digit.y-g.y)<base.em*.15 && digit.x-g.r<base.em*.25)lanes[i]="sup";
    }
    const terms=[];
    for(let i=0;i<row.length;i++) {
      const g=row[i];
      let side=lanes[i];
      // Some journals set the intervening minus on the preceding
      // index's baseline. A following main term ends that index.
      if(side==="sub" && g.c==="," && /\d/.test(row[i-1]?.c) && !lanes[i+1] &&
         /[a-z]/.test(row[i+1]?.c||""))side="";
      if(side && /^[−+]$/.test(g.c) && i>0 && i+1<row.length && !lanes[i+1] &&
         lanes[i-1]===side && /[a-zA-Zα-ω]/.test(row[i+1].c))side="";
      if(side) {
        const prev=terms.at(-1);
        if(!prev || side==="ambiguous" || /^(?:=|\+|-|−|,|\/)$/.test(prev.c))return;
        prev[side].push(g);
      } else {
        const tex=g.tex || atom(g.c);
        if(!tex)return;
        terms.push({tex:g.accent?"\\"+g.accent+"{"+tex.trim()+"}":tex,c:g.c,sub:g.low||[],sup:g.high||[],pieces:g.pieces});
      }
    }
    if(order)for(const term of terms) {
      order.push(...term.pieces);
      for(const sub of [term.sub,term.sup])for(const g of [...sub].sort(byX))order.push(...g.pieces);
    }
    let result="";
    for(let i=0;i<terms.length;i++) {
      let term=terms[i],s=term.tex;
      const label=terms.slice(i,i+32).map(t=>t.sub.length||t.sup.length?"#":t.c||"#").join("").match(/^[A-Za-z][a-z]{5,}/)?.[0];
      if(label && !/^(?:sinh|cosh|tanh|sin|cos|tan|exp|log|ln|lg)/.test(label)) {
        s="\\mathrm{"+label+"}";i+=label.length-1;term=terms[i];
      } else if(/^[a-z]$/.test(term.c)){
        const word=terms.slice(i,i+5).map(t=>t.c||"#").join("").match(/^(?:sinh|cosh|tanh|sin|cos|tan|exp|log|ln|lg|and)/)?.[0];
        if(word && terms.slice(i,i+word.length-1).every(t=>!t.sub.length&&!t.sup.length)) {
          s=word==="and"?"\\quad\\text{and}\\quad ":word==="lg"?"\\operatorname{lg} ":"\\"+word+" ";
          i+=word.length-1;
          term=terms[i];
        }
      }
      if(term.c==="<" && terms[i+1]?.c==="<"){s="\\ll ";i++;}
      if(term.c==="." && terms[i+1]?.c==="." && terms[i+2]?.c==="."){s="\\ldots ";i+=2;}
      if(term.sub.length) {
        const sub=script(term.sub,depth);
        if(!sub)return;
        s+="_{"+sub+"}";
      }
      if(term.sup.length) {
        const sup=script(term.sup,depth);
        if(!sup)return;
        s+="^{"+sup+"}";
      }
      result+=s;
    }
    return compact(result);
  }
  function expression(body,rules,continuation=false,order) {
    if(!body.length || body.length>384 || rules.length>40)return "";
    const op=operators(body,rules);
    if(!op || op.spans.length>40)return "";
    const relations=op.row.filter(g=>/[=≈≜→⇌↔]/.test(g.c)).sort(byY);
    if(!relations.length && !continuation)return "";
    // A shared tag may cover two equations aligned on successive
    // baselines. Never merge stacked numerators into a second equation.
    const cuts=[];
    for(let i=1;i<relations.length;i++) {
      const a=relations[i-1],b=relations[i];
      if(b.y-a.y>Math.max(a.em,b.em)*1.72)cuts.push((my(a)+my(b))/2);
    }
    if(cuts.length>3)return "";
    const index=y=>cuts.filter(z=>y>z).length;
    const lines=[];
    for(let i=0;i<=cuts.length;i++) {
      const line=part(op.row.filter(g=>index(my(g))===i),op.spans.filter(z=>index(z.y)===i),0,order);
      if(!line || !continuation && /^[=+/]/.test(line) || /[=+/-]$/.test(line))return "";
      const stack=[];
      for(const c of line) {
        if(c==="(" || c==="[")stack.push(c);
        if((c===")" && stack.pop()!=="(") || (c==="]" && stack.pop()!=="["))return "";
      }
      // A single divider inside a pair of parentheses is a relation,
      // not an unmatched absolute-value sign. Keep that printed symbol.
      const resolved=line.replace(/\(([^()|]+)\|([^()|]+)\)/g,"($1\\mid $2)");
      if(stack.length || (resolved.match(/\|/g)||[]).length%2)return "";
      lines.push(resolved);
    }
    // In some PDFs both the parenthesised ratio and the equivalent
    // single variable are raised above the base of two successive logs.
    // Preserve the printed appearance. In the semantic export put the
    // arguments after each base, retaining genuine powers inside them.
    if(lines.length===1) {
      return lines[0].replace(/(\\log_\{\d+\})\^\{(\([^()]*\/[^()]*\))\}(=\d*\\log_\{\d+\})\^\{([a-zA-Z])\}/g,
        "$1$2$3 $4");
    }
    return "\\begin{aligned}"+lines.join("\\\\")+"\\end{aligned}";
  }
  return {project,splitTags,_test:{impression,expression,symbol}};
})();
