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
  const fam = name => String(name || "").replace(/^[A-Z]{6}\+/,"")
    .replace(/^[A-Za-z]{6}(?=AdvP4C4E46$)/,"");
  const brackets = new Map([[0,"("],[1,")"],[2,"["],[3,"]"],[8,"{"],[9,"}"],
    [16,"("],[17,")"],[18,"("],[19,")"],[26,"{"],[27,"}"],[104,"["],[105,"]"]]);
  function symbol(c,raw,font,code) {
    // Mathematica's extensible parentheses are encoded in ASCII slots.
    // Accept only that exact font and code. The parts must still assemble
    // into an unambiguous pair before we can replay the equation.
    if(font==="Mathematica2" && code===c?.charCodeAt(0)){
      const part=({i:"⎛",j:"⎜",k:"⎝",y:"⎞",z:"⎟","{":"⎠",
        Ä:"⎡",Å:"⎢",Ç:"⎣",É:"⎤",Ñ:"⎥",Ö:"⎦"})[c];
      if(part)return part;
    }
    if(c==="?") {
      // A recognized subset name takes precedence over the encoded
      // slot. In particular slot 2 can represent a piece of | or [.
      if(/^[|()[\]{}√/∑∫]$/.test(raw) && /^(?:AdvP4C4E46|AdvMT_EX|CMEX\d*|MTEX|TeX_CM_Maths_Extension)$/i.test(font))return raw;
      if(/^(?:CMEX\d+|TeX_CM_Maths_Extension)$/i.test(font)) {
        if(/^[⎛⎝⎞⎠]$/.test(raw))return raw;
        if(code===12)return "|";
        if(code>=112 && code<=115)return "√";
        if(brackets.has(code))return brackets.get(code);
      }
      if(font==="AdvP4C4E46") {
        // The subset can put a radical extender in the same byte slot
        // as a large parenthesis. Its raw ligature and a matching
        // radical hook are both required before accepting a roof.
        if(raw==="ﬃ")return "\u0305";
        if(code>=112 && code<=115 && /^[pqrs]$/.test(raw))return "√";
        if(code===104 && raw==="h")return "[";
        if(code===105 && raw==="i")return "]";
        if(code>=2 && code<=5)return code%2?")":"(";
      }
      if(!/^[∑∫√∣|⃒/()[\]{}\u0303\u0305\u203e\u00af]$/u.test(raw))return "";
      c=raw;
    }
    if(font==="AdvminionSymbols" && code===1 && c==="\x01")return "=";
    if(/^(?:AdvP4C4E51|AdvMacMthIt|AdvMT_MI)$/.test(font) && c===";")return ",";
    if(c==="（" || c==="）")return c==="（"?"(":")";
    if(/^[’ʹ']$/.test(c))return "′";
    if(/^["˝]$/.test(c))return "″";
    if(/^[⃒∣]$/.test(c))return "|";
    if(/^[\u0305\u203e\u00af]$/.test(c))return "\u0305";
    return ({µ:"μ","∕":"/","⋅":"·","∙":"·","—":"−"})[c] || c;
  }
  function glyph(g,ink) {
    const [s,x,y,r,em,id,code,k,raw,color,shear=0,clip]=g;
    const face=ink.faces[id];
    if(!face || !(r>x && em>=2 && em<=36 && k>=.2 && k<=5) ||
       ![x,y,r,em,k,shear].every(Number.isFinite) || Math.abs(shear)>.36 ||
       clip && (!Array.isArray(clip) || clip.length!==4 || !clip.every(Number.isFinite) ||
         clip[0]>=r || clip[0]>=clip[2] || clip[1]>=clip[3]) ||
       !Number.isInteger(code) || code<0 || code>65535 ||
      (color && !/^#[0-9a-f]{6}$/i.test(color)))return null;
    const c=symbol(s,raw,fam(face),code);
    if(!c || c.length!==1 || /[\x00-\x1f\x7f-\x9f\uFFFD\uE000-\uF8FF]/.test(c))return null;
    const copy=/^[⎜⎟⎝⎠⎢⎣⎥⎦\u0305]$/.test(c)?"\u200b":
      ({"⎛":"(", "⎞":")", "⎡":"[", "⎤":"]"})[c]||c;
    return {c,x,y,r,em,face,code,k,color,shear,clip,ext:s==="?",copy};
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
      // A one-digit stacked fraction is often narrower than four
      // points. A bar alone is just as likely to be a minus sign.
      const short=c==="bar" && w>0 && w<.7 &&
        [-1,1].every(dir=>ink.print?.some(([s,l,base,R,em])=>
          /^[A-Za-zα-ω0-9]$/.test(s) && em<=8 && em>=3 && R-l<=r-x+.45 &&
          Math.abs(l+R-x-r)<.7 && (base-em*.3-y)*dir>em*.17 && (base-em*.3-y)*dir<em*.88));
      if(c==="frac" || short || isolatedCap || (c==="?" && w>0 && w<1 && r-x>Math.max(3.5,w*10)))rules.push({x,r,y,w});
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
      // A tall delimiter can inflate the font size for an entire line.
      // The adjacent tag then looks like an exponent to the line reader.
      const m=l.text?.match(/\s+(?:<sup>(\(\d+[a-z]?\))<\/sup>|(\(\d+[a-z]?\)))\s*$/i);
      if(!m || references.has(l) || l.identifier || !l.glyphBoxes ||
          !l.rect || l.rect[2]<width*.36 || l.rect[2]>width*.55 && l.rect[2]<width*.81 ||
          /[a-z]{5}/.test(l.text.replace(/<[^>]*>/g,""))) {result.push(l);continue;}
      const text=l.text.slice(0,m.index).trimEnd();
      const fragment=/^(?:[a-zA-Z]\s*[)\]|]|[;,]|<sub>\d{1,2}<\/sub>)$/.test(text);
      if(!fragment && !/[∑=+√≈≜⇌→−α-ω]/.test(text)){result.push(l);continue;}
      const g=l.glyphBoxes.filter(v=>v[0]?.trim());
      const label=m[1]||m[2], tag=g.slice(-label.length),body=g.slice(0,-tag.length);
      const tagSize=Math.max(...tag.map(v=>v[4]-v[2]));
      const em=m[1]?Math.min(l.size,tagSize*1.18):l.size;
      if(!body.length || tag.map(v=>v[0]).join("")!==label || !(em>0) ||
          tag[0][1]-Math.max(...body.map(v=>v[3]))<em*.72 ||
          !lines.some(a=>a.rect && a.rect[0]<tag[0][1] && a.rect[0]>tag[0][1]-width*.5 &&
            Math.abs(a.rect[1]-l.rect[1])<em*(fragment?1.55:2.25) && /[=≈≜⇌→]/.test(a.text) &&
            (!fragment || !a.identifier && !references.has(a) && a.rect[0]<l.rect[0] &&
             !/[a-z]{5}/.test(a.text.replace(/<[^>]*>/g,""))))) {
        result.push(l);continue;
      }
      const half=(glyphBoxes,text)=>({...l,glyphBoxes,text,equation:true,
        rect:[Math.min(...glyphBoxes.map(g=>g[1])),Math.min(...glyphBoxes.map(g=>g[2])),
              Math.max(...glyphBoxes.map(g=>g[3])),Math.max(...glyphBoxes.map(g=>g[4]))]});
      result.push(half(body,text),{...half(tag,label),size:em});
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
    const regions=layout.equationRegions||layout.regions||[];
    const outsideTables=!regions.some(q=>q.role==="table" && q.rect && overlap(q.rect,rect)>0);
    // Repeated Greek symbols converted to outlines leave aligned columns of
    // isolated operators in the text layer. A table heuristic can own these
    // cells. Require an independent formula box, ink and a complete parse.
    let mixed;
    const drawnFormula=()=>mixed??=(outsideTables && eq.numberRect && eq.eqRect &&
      regions.some(q=>q.role==="formula" && q.rect &&
        overlap(q.rect,eq.eqRect)>.8*(eq.eqRect[2]-eq.eqRect[0])*(eq.eqRect[3]-eq.eqRect[1])) &&
      ink.marks?.filter(([s,x,y,X,Y],i)=>/^[α-ω]$/.test(s) && ink.outlines?.[i] &&
        inside(eq.eqRect,(x+X)/2,(y+Y)/2,0)).length>=3 &&
      ink.print.some(([s,x,y,X])=>s==="=" && inside(eq.eqRect,(x+X)/2,y)));
    const extra=[];
    let requireExpression=false;
    for(const line of layout.lines||[]) {
      if(own.has(line) || !line.rect || overlap(line.rect,eq.eraseRect)<1)continue;
      const [a,z,A,Z]=line.rect;
      if(!line.glyphBoxes?.some(([,x,y,X,Y])=>inside(eq.eraseRect,(x+X)/2,(y+Y)/2,0)))continue;
      // A short stack of superscripts may itself look like a table.
      // Only recover small, otherwise unowned indexes inside a numbered,
      // independently located formula, outside every actual table.
      const index=eq.numberRect && line.size<=eq.size*.8 && A-a<eq.size*1.4 &&
        /^(?:[−+]|[0-9]{1,3}|[a-z]{1,2})$/.test(line.text) &&
        regions.some(q=>q.role==="formula" && q.rect &&
          inside(q.rect,(a+A)/2,(z+Z)/2,0) && overlap(q.rect,eq.eqRect||rect)>.75*(A-a)*(Z-z)) &&
        outsideTables;
      const extender=/^(?:kj{1,10}|\{z{1,10})$/.test(line.text) &&
        ink.print.some(([,x,y,X,,id])=>fam(ink.faces[id])==="Mathematica2" &&
          inside(line.rect,(x+X)/2,y) && inside(eq.eqRect||rect,(x+X)/2,y));
      const cell=line.tableCell && (extender || /^[a-zA-Z0-9()=+−-]{1,3}$/.test(line.text)) &&
        drawnFormula() && inside(eq.eqRect,(a+A)/2,(z+Z)/2);
      if(line.rotation || line.ocr || line.identifier || (line.tableCell && !index && !cell) ||
         a<l-.5 || A>r+.5 || z<t-.5 || Z>b+(cell && extender?eq.size*.45:.5) ||
         layout.refLines?.includes(line) || layout.blocks?.some(q=>q.lines?.includes(line)) ||
         (!index && !cell && !/[=≈≫≤≥]/.test(line.text)) || /[a-z]{6}/.test(line.text))return;
      if(cell && !index)requireExpression=true;
      extra.push(line);
    }
    const body=[], tag=[];
    for(const g of ink.print) {
      const [,x,y,X,em]=g, cx=(x+X)/2;
      // The baseline of an extensible delimiter or a roof is at its
      // top edge, unlike the baseline of a letter beside it.
      const barPiece=g[0]==="?" && symbol(g[0],g[8],fam(ink.faces[g[5]]),g[6])==="|";
      const cy=barPiece ? y+em*.3 : g[0]==="?" || g[0]==="√" ? y : y-em*.3;
      // The page's text box can start at the integral sign, to the
      // right of a multi-piece modulus bar. Require a known slot, the
      // touching edge, and enough room inside the actual erase window.
      const edgeBar=barPiece && x>=left && x<l && X>=l-.1 && l-x<em*.45 &&
        cy>t && cy<b && X<=right;
      if(!edgeBar && !inside(rect,cx,cy)) {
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
    // A numbered product can contain repeated single-argument factors
    // with no equality sign. Preserve the literal intervening symbol:
    // in particular a printed alpha is not proof of proportionality.
    const factors=eq.numberRect && eq.lines.length===1 && body.length>=10 && body.length<=80 &&
      /<sub>/.test(eq.lines[0].text) && !/[=≈≜≫≤≥<>∝→⇌↔]/.test(eq.lines[0].text.replace(/<\/?su[bp]>/g,"")) &&
      !/[A-Za-z]{5}/.test(eq.lines[0].text.replace(/<\/?su[bp]>/g," ")) &&
      /\(([A-Za-zα-ω])\).+\(\1\)/.test(body.slice().sort(byX).map(g=>g.c).join(""));
    const anchor=body.find(g=>/[=≈≜≫≤≥∝→⇌↔]/.test(g.c)) || (factors && body.find(g=>g.c==="(")) ||
      (eq.number && body.filter(g=>/[<>]/.test(g.c)).length===1 &&
        body.find(g=>/[<>]/.test(g.c) && body.some(a=>a.r<g.x) && body.some(a=>a.x>g.r)));
    if(body.length<3 || body.length>384 || tag.sort(byX).map(g=>g.c).join("")!==(eq.number||"") ||
       !anchor || eq.numberRect && body.some(g=>mx(g)>eq.numberRect[0] && my(g)>=eq.numberRect[1]-.5))return;
    const {rules,paths}=rulesFor(ink,rect);
    if(paths.some(g=>g.x<left-.1||g.t<top-.1||g.r>right+.1||g.b>bottom+.1) || rules.some(z=>!(z.w>0 && z.w<=1.4 && z.r>z.x && z.x>=left && z.r<=right)))return;
    if(ink.bitmaps?.some(m=>overlap(m.rect||m.slice(1,5),rect)>1))return;
    const art=paths.length?(typeof FulltextMathArt!=="undefined" && FulltextMathArt.decode(paths,anchor.em)):
      {art:[],terms:[]};
    if(!art)return;
    const glyphs=[...body,...tag];
    for(const line of requireExpression?[...own,...extra]:own)for(const [c,x,y,X,Y] of line.glyphBoxes||[]){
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
    return {glyphs,body:[...body,...art.terms],rules,extra,rect,art:art.art,requireExpression:requireExpression||!!factors,factors:!!factors};
  }
  function project(eq,layout) {
    if(layout.mathInk?.zones && !layout.mathInk.zones.some(([a,b])=>
        eq.eraseRect && eq.eraseRect[1]>=a && eq.eraseRect[3]<=b))return;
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
    if(eq.leadingVariable && eq.trailingCitation){
      const base=atom(eq.leadingVariable),row=page.body.slice().sort(byX);
      const note=row.splice(-1-eq.trailingCitation.length);
      // The raised reference follows a full stop, not the denominator.
      // Paint it in its original position but exclude it from the power.
      if(!base || row[0]?.c!=="=" || note.map(g=>g.c).join("")!=="."+eq.trailingCitation ||
          note.slice(1).some(g=>g.em>=note[0].em*.86 || g.y>=note[0].y-.1*note[0].em))return;
      const rhs=expression(row,page.rules,true,order);
      if(!rhs.startsWith("=") || !rhs.includes("\\sqrt") || order.length!==row.length)return;
      page.latex=base.trim()+rhs;
      order.push(...note);
    }else page.latex=expression(page.body,page.rules,page.factors,order);
    if(!page.latex && (page.requireExpression ||
        page.body.some(g=>fam(g.face)==="Mathematica2" && /[⎛-⎦]/.test(g.c))))return;
    if(page.latex) {
      const hooks=[];
      for(const [i,g] of order.entries()) {
        const glyph=Number.isInteger(g.artIndex)?page.art[g.artIndex]:g;
        glyph.order=i;
        if(glyph.shaft)glyph.copy="\u200b";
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
    "⊥":"perp","∥":"parallel","⟨":"langle","⟩":"rangle","∫":"int",
    "…":"ldots","ϕ":"varphi","↑":"uparrow","↓":"downarrow","∝":"propto",
    α:"alpha",β:"beta",γ:"gamma",δ:"delta",ε:"varepsilon",ϵ:"epsilon",ζ:"zeta",η:"eta",θ:"theta",
    κ:"kappa",λ:"lambda",μ:"mu",ν:"nu",ξ:"xi",π:"pi",ρ:"rho",σ:"sigma",τ:"tau",υ:"upsilon",
    φ:"phi",χ:"chi",ψ:"psi",ω:"omega",Γ:"Gamma",Δ:"Delta",Θ:"Theta",Λ:"Lambda",Σ:"Sigma",Ω:"Omega",
    "×":"times","·":"cdot","•":"bullet","±":"pm","∞":"infty","∼":"sim","≃":"simeq","≈":"approx","≜":"triangleq",
    "≥":"geq","≤":"leq","≠":"ne","≫":"gg","≪":"ll","→":"to","⇌":"rightleftharpoons","↔":"leftrightarrow","⋯":"cdots","′":"prime","∑":"sum"
  };
  const prime=c=>/^[′″]$/.test(c);
  const ext=g=>g.ext && /^[(){}[\]|/∑∫]$/.test(g.c);
  const byY=(a,b)=>a.y-b.y || a.x-b.x;
  function atom(c) {
    if(commands[c])return "\\"+commands[c]+" ";
    if(c==="″")return "\\prime\\prime ";
    if(c==="−" || c==="–")return "-";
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
      const raised=!g.ext && /^(?:MTSY-ACS|Symbol)$/.test(fam(g.face));
      const p=spans.filter(z=>!z.hook && Math.abs(z.x-g.r)<g.em*.32 &&
          (Math.abs(z.y-g.y)<g.em*.23 || raised && Math.abs(z.x-g.r)<.42 &&
            g.y-z.y>g.em*.73 && g.y-z.y<g.em*1.01))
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
    // An extended reaction arrow can be printed as overlapping minus
    // signs and an arrowhead. Only combine it with an aligned, complete
    // temperature condition. Keep the source glyphs for painting.
    for(const g of row.filter(s=>s.c==="→")){
      const d=g.em;
      const shaft=row.filter(s=>s.c==="−" && s.x<g.x && g.x-s.x<d*9 &&
        Math.abs(g.y-s.y)<d*.08 && Math.abs(s.em-d)<d*.1).sort(byX);
      const chain=[];
      let start=g.x;
      for(const m of shaft.reverse()){
        if(m.r<start+.05*d || m.x>start-.3*d || used.has(m))break;
        start=m.x;chain.unshift(m);
      }
      if(chain.length<2)continue;
      const label=row.filter(s=>s.em<d*.84 && mx(s)>=start && mx(s)<=g.r &&
        g.y-s.y>d*.35 && g.y-s.y<d*1.35).sort(byX);
      const match=label.map(s=>s.c).join("").match(/^([<>≤≥]?)(\d{1,4})(°[CF]|K)$/u);
      if(!match || label.some(s=>used.has(s)) || Math.abs(label[0].x+label.at(-1).r-start-g.r)>.6*d ||
          label.some(s=>s.c!=="°" && Math.abs(s.y-label[0].y)>.1*d))return;
      g.tex="\\overset{"+(match[1]?atom(match[1]).trim()+" ":"")+match[2]+
        (match[3].startsWith("°")?"^{\\circ}":"")+"\\mathrm{"+match[3].at(-1)+"}}{\\longrightarrow}";
      g.x=start;
      g.pieces=[...label,...chain,g].flatMap(v=>v.pieces);
      for(const s of [...chain,...label])used.add(s);
      for(const s of chain)s.pieces[0].shaft=true;
    }
    for(const g of row) {
      if(/^[⎛⎞⎡⎤]$/.test(g.c)) {
        const assembled=fam(g.face)==="Mathematica2",stix=/^STIX(?:TwoMath|Size\w+Sym)/.test(fam(g.face));
        const [middle,end,simple]=({"⎛":"⎜⎝(","⎞":"⎟⎠)","⎡":"⎢⎣[","⎤":"⎥⎦]"})[g.c];
        const lower=row.find(o=>o.c===end && Math.abs(o.x-g.x)<.1 &&
          o.y>g.y && o.y-g.y<g.em*(assembled || stix?3.5:1.85) && Math.abs(o.em-g.em)<g.em*.04 &&
          !used.has(o) && (!(assembled || stix) || o.face===g.face));
        if(!lower)return;
        if(assembled || stix) {
          // STIX may stretch only the middle piece. Its baseline and
          // advance, rather than its point size, locate the matching stem.
          const pieces=row.filter(p=>p.c===middle && p.face===g.face &&
            Math.abs(p.x-g.x)<.1 && p.y>g.y && p.y<lower.y &&
            (stix?Math.abs(p.r-g.r)<.1:Math.abs(p.em-g.em)<g.em*.04)).sort(byY);
          if(pieces.length>10 || pieces.some(p=>used.has(p)) ||
              !pieces.length && lower.y-g.y>1.85*g.em)return;
          for(const m of pieces){used.add(m);g.pieces.push(...m.pieces);}
          g.y=(g.y+lower.y)/2;
        }
        g.c=simple;g.ext=true;used.add(lower);
        g.pieces.push(...lower.pieces);
      }else if(g.c==="." && g.em>0) {
        // A time derivative may be painted as a full-size stop directly
        // over its variable. A decimal point to the side is not an accent.
        const bases=row.filter(p=>!p.accent && /^[A-Za-zα-ω]$/.test(p.c) &&
          mx(g)>=p.x && mx(g)<=p.r && Math.abs(mx(g)-mx(p))<p.em*.16 &&
          p.y-g.y>p.em*.46 && p.y-g.y<p.em*.86 && Math.abs(p.em-g.em)<p.em*.16);
        if(bases.length===1 && !row.some(p=>p!==g && Math.abs(p.y-g.y)<g.em*.1 &&
            Math.abs(mx(p)-mx(g))<g.em*1.1 && /^\d$/.test(p.c))){
          bases[0].accent="dot";bases[0].pieces.push(...g.pieces);used.add(g);
        }
      }else if(g.c==="\u0303") {
        const base=row.filter(p=>p!==g && !p.accent && !ext(p) && /[A-Za-zα-ω]/.test(p.c) &&
          mx(p)>g.x-.3 && mx(p)<g.r+.55 && Math.abs(p.y-g.y)<.28*g.em)
          .sort((a,b)=>Math.abs(mx(a)-mx(g))-Math.abs(mx(b)-mx(g)))[0];
        if(!base)return;
        base.accent="tilde";base.pieces.push(...g.pieces);used.add(g);
      }else if(g.c==="∫" && g.ext) {
        // In an extension font the integral's text origin is at its
        // top. Its two limits sit to the right, offset in opposite
        // directions by the sloping stem. Require two separate rows.
        const bounds=row.filter(p=>p!==g && !used.has(p) && !ext(p) &&
          p.em<g.em*.87 && mx(p)>g.x && mx(p)<g.r+g.em*1.17 &&
          p.y>g.y-g.em*.45 && p.y<g.y+g.em*2.7);
        g.low=bounds.filter(p=>p.y>g.y+g.em*1.84).sort(byX);
        g.high=bounds.filter(p=>p.y<g.y+g.em*.64).sort(byX);
        if(!g.low.length || !g.high.length || bounds.length!==g.low.length+g.high.length ||
           ![g.low,g.high].every(list=>list.length<5 && list.every((p,i)=>
             Math.abs(p.y-list[0].y)<g.em*.12 && /^[0-9a-zA-Z∞+−-]$/.test(p.c) &&
             (!i || p.x-list[i-1].r<g.em*.27))))return;
        for(const b of bounds)used.add(b);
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
    // Gather a centered condition ("x → ∞") under the operator as a
    // whole before assigning individual letter scripts by x coordinate.
    for(const g of row.filter(p=>p.c==="l" && !used.has(p))){
      const letters=row.filter(p=>!used.has(p) && p.x>=g.x && p.x<g.x+g.em*2 &&
        Math.abs(p.y-g.y)<g.em*.06 && Math.abs(p.em-g.em)<g.em*.1).sort(byX).slice(0,3);
      if(letters.map(p=>p.c).join("")!=="lim" ||
         letters.some((p,i)=>i && Math.abs(p.x-letters[i-1].r)>g.em*.18))continue;
      const last=letters[2],low=row.filter(p=>!used.has(p) && p.y-g.y>g.em*.3 &&
        p.y-g.y<g.em*1.2 && p.em<g.em*.87 && mx(p)>=g.x-g.em*.3 &&
        mx(p)<=last.r+g.em*.3).sort(byX);
      if(!/^[A-Za-zα-ω]→[+−-]?(?:∞|[A-Za-zα-ω]|\d{1,3})$/.test(low.map(p=>p.c).join("")) ||
         low.some(p=>Math.abs(p.y-low[0].y)>g.em*.14) ||
         Math.abs(low[0].x+low.at(-1).r-g.x-last.r)>g.em*.67)continue;
      g.tex="\\lim";g.low=low;g.r=last.r;
      for(const p of letters.slice(1)){g.pieces.push(...p.pieces);used.add(p);}
      for(const p of low)used.add(p);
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
    const fraction=tex.startsWith("\\frac{") && within.every(g=>g.em>0) ?
      {size:Math.max(...within.map(g=>g.em)),bottom:Math.max(...within.map(g=>g.y))} : null;
    other.push({x:span.hook?.x??span.x,r:span.r,tex,c:"",y:span.y,em:0,pieces,fraction});
    // Sibling fractions do not introduce a deeper level of nesting.
    return part(other,rest,depth,order);
  }
  function script(nodes,depth) {
    const text=nodes.map(g=>g.c).join("");
    if(text==="°")return "\\circ";
    if(/^[′″]{1,2}[−+-]?\d{1,3}$/.test(text))return compact(nodes.map(g=>atom(g.c)).join(""));
    // Some journals use a raised decimal point in the exponent itself.
    if(/^[+−-]?\d{1,3}\.\d{1,6}$/.test(text)){
      const n=nodes.find(g=>/^\d$/.test(g.c));
      if(nodes.every(g=>Math.abs(g.em-n.em)<n.em*.14 &&
         Math.abs(g.y-n.y)<n.em*(g.c==="."?.53:.15)))return text.replace("−","-");
    }
    if(/^[a-z]{4,}−[a-z]{3,}$/i.test(text))return "\\text{"+text.replace(/−/g,"-")+"}";
    if(/^[A-Za-z]{2,}$/.test(text) && nodes.every(g=>!/(?:Ital|[-,]I$|Maths_Italic)/i.test(g.face)))return "\\mathrm{"+text+"}";
    return linear(nodes,depth+1);
  }
  function linear(row,depth,order) {
    if(!row.length || depth>10)return;
    row.sort(byX);
    const base=majorRow(row);
    const lane=(g,i)=>{
      // A small stacked fraction can itself be an exponent. Its rule
      // and even the denominator sit above the preceding base letter.
      if(g.fraction && base && i && g.fraction.size<base.em*.76 && base.y-g.y>base.em*.45 &&
         g.fraction.bottom<base.y+base.em*.025 && g.x-row[i-1].r<base.em*.62){
        const sign=i>=2 && /^[−+-]$/.test(row[i-1].c) && row[i-1].em<base.em*.86 &&
          row[i-1].y<base.y-base.em*.2 && Math.abs(row[i-1].y-g.y)<base.em*.33;
        const anchor=row[i-(sign?2:1)];
        if(/^[a-zA-Zα-ωΑ-Ω0-9)]$/u.test(anchor.c) && Math.abs(anchor.y-base.y)<base.em*.12)return "sup";
      }
      if(g.tex || ext(g) || !base || g.c==="∑")return "";
      if(g.c==="°" && i && /^\d$/.test(row[i-1].c))return "sup";
      if(prime(g.c) && (!depth || g.em<base.em*.9 || Math.abs(g.y-base.y)>.12*g.em ||
         row.some(s=>/[α-ωA-Za-z]/.test(s.c))))return "sup";
      const dy=g.y-base.y;
      // A charge drawn as a short horizontal outline has no font size
      // of its own. Require it to be raised immediately after a letter,
      // with a following operator separating it from the next species.
      if(g.c==="−" && Number.isInteger(g.artIndex) && dy<-.26*base.em &&
          dy>-.55*base.em && g.r-g.x<.48*base.em && /^[A-Za-z)]$/.test(row[i-1]?.c||"") &&
          Math.abs(row[i-1].y-base.y)<.1*base.em && Math.abs(g.x-row[i-1].r)<.26*base.em &&
          /^[+=→⇌]$/.test(row[i+1]?.c||""))return "sup";
      // Small parentheses centered optically on full-size material
      // enclose a main expression, even with a slight baseline shift.
      if(/^[()[\]{}|]$/.test(g.c) && (g.em>base.em*1.1 ||
         g.em>=base.em*.72 && Math.abs(dy)<base.em*.14))return "";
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
      if(!lanes[i] && (!lanes[i-1] || prime(row[i-1].c) && lanes[i-1]==="sup") &&
        lanes[i+1]==="sup" && /^[−+-]$/.test(g.c) &&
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
        const unit=g.c==="C" && row[i-1]?.c==="°";
        const tex=g.tex || (unit?"\\mathrm{C}":atom(g.c));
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
  function balanced(text){
    const stack=[];
    for(const c of text) {
      if(c==="(" || c==="[" || c==="{")stack.push(c);
      if((c===")" && stack.pop()!=="(") || (c==="]" && stack.pop()!=="[") ||
          (c==="}" && stack.pop()!=="{"))return false;
    }
    return !stack.length;
  }
  function expression(body,rules,continuation=false,order) {
    if(!body.length || body.length>384 || rules.length>40)return "";
    const op=operators(body,rules);
    if(!op || op.spans.length>40)return "";
    const relations=op.row.filter(g=>/[=≈≜≫≤≥∝→⇌↔]/.test(g.c)).sort(byY);
    if(!relations.length && op.row.filter(g=>/[<>]/.test(g.c)).length===1)
      relations.push(op.row.find(g=>/[<>]/.test(g.c)));
    if(!relations.length && !continuation)return "";
    // An equality spanning two close baselines can end row one at
    // the right margin. Split on the actual equal signs, not a guessed
    // line height. Reject stacked numerators or an unbalanced result.
    if(!continuation && !op.spans.length && relations.length>=2 && relations.every(g=>g.c==="=")){
      const a=relations[0],b=relations.at(-1),em=a.em;
      if(b.y-a.y>em*.96 && b.y-a.y<em*1.72 && Math.abs(b.em-em)<em*.08){
        const upper=op.row.filter(g=>g.y<a.y+em*.38).sort(byX);
        const lower=op.row.filter(g=>g.y>=a.y+em*.38).sort(byX);
        if(upper.at(-1)?.c==="=" && upper.length>4 && lower.length>3 && lower[0].c!=="=" &&
            Math.abs(upper[0].x-lower[0].x)<.5*em && lower.at(-1).r<upper.at(-1).r-2*em &&
            lower.every(g=>Math.abs(g.y-b.y)<em*.64) && upper.every(g=>Math.abs(g.y-a.y)<em*.64)){
          const lead=part(upper,[],0,order),tail=part(lower,[],0,order);
          if(!lead || !tail || !/[^=+/-]=$/.test(lead) || /[=+/-]$/.test(tail) ||
              /^[=+/]/.test(lead) || !tail.includes("="))return "";
          return balanced(lead+tail) && !((lead+tail).match(/\|/g)?.length%2)?lead+tail:"";
        }
      }
    }
    // Reactions sometimes put the equals sign and all products on the
    // next line. Never split a fraction or a row without a reaction arrow.
    if(!continuation && relations.length===1 && relations[0].c==="=" && !op.spans.length &&
       op.row.some(g=>g.c==="↑" || g.c==="↓")){
      const eq=relations[0], d=eq.em;
      const reagents=op.row.filter(g=>g.y<eq.y-d*.85).sort(byX);
      const product=op.row.filter(g=>g.y>=eq.y-d*.85).sort(byX);
      if(reagents.length>=4 && reagents.some(g=>g.c==="+") && product[0]===eq &&
         reagents.every(g=>g.y>eq.y-2.55*d) && product.every(g=>g.y<eq.y+.62*d) &&
         Math.abs(eq.x-reagents[0].x)<2*d && reagents.at(-1).r>eq.r+3*d) {
        const lhs=part(reagents,[],0,order),rhs=part(product,[],0,order);
        if(!lhs || !rhs || /[=+/-]$/.test(lhs) || !/^=.+[^=+/-]$/.test(rhs))return "";
        return lhs+rhs;
      }
    }
    // A shared tag may cover two equations aligned on successive
    // baselines. Never merge stacked numerators into a second equation.
    const cuts=[];
    // Some long products continue below a completed fraction. A radical
    // on the new row can overlap the numerator horizontally. Split only
    // at open vertical space with a leading multiplication sign, a new
    // radical and no further relation.
    let productWrap=false;
    if(relations.length===1 && !continuation){
      const eq=relations[0],em=eq.em;
      const times=op.row.filter(g=>(g.c==="×" || g.c==="+") && g.y-eq.y>em*2.25 &&
        g.x>=eq.x-em*2.1 && g.x<eq.r+em*2.5);
      if(times.length===1) {
        const g=times[0];
        const root=op.spans.find(s=>s.hook && s.hook.x>=g.r-em*.35 &&
          s.hook.x<g.r+em && s.y>eq.y+em*.78 && s.y<g.y);
        if(root && op.spans.some(s=>!s.hook && Math.abs(s.y-eq.y)<em*.55)){
          const cut=root.y-em*.26;
          if(op.row.every(p=>my(p)<cut-em*.15 || my(p)>cut && p.x>=g.x-.3) &&
             op.spans.every(s=>Math.abs(s.y-cut)>em*.18)){
            cuts.push(cut);productWrap=true;
          }
        }
      }
    }
    for(let i=1;i<relations.length;i++) {
      const a=relations[i-1],b=relations[i];
      if(b.y-a.y>Math.max(a.em,b.em)*1.72)cuts.push((my(a)+my(b))/2);
    }
    if(cuts.length>3)return "";
    const index=y=>cuts.filter(z=>y>z).length;
    const lines=[];
    for(let i=0;i<=cuts.length;i++) {
      const line=part(op.row.filter(g=>index(my(g))===i),op.spans.filter(z=>index(z.y)===i),0,order);
      if(!line || !continuation && /^[=+/]/.test(line) && !(productWrap && i===1 && line[0]==="+") ||
         /[=+/-]$/.test(line))return "";
      if(!balanced(line))return "";
      // A single divider inside a pair of parentheses is a relation,
      // not an unmatched absolute-value sign. Keep that printed symbol.
      const resolved=line.replace(/\(([^()|]+)\|([^()|]+)\)/g,"($1\\mid $2)");
      if((resolved.match(/\|/g)||[]).length%2)return "";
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
    if(productWrap && lines.length===2 && /^(?:\\times|\+)/.test(lines[1]))return lines.join("");
    return "\\begin{aligned}"+lines.join("\\\\")+"\\end{aligned}";
  }
  return {project,splitTags,_test:{impression,expression,symbol}};
})();
