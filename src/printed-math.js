/* global FulltextMathArt, FulltextBitmapMath, FulltextText */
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
    // Standard Symbol's two extensible parentheses. A loose character
    // in a text font (e.g. ÷) is never a delimiter.
    if(font==="SymbolMT" && code===c?.charCodeAt(0) && /^[æçèö÷ø]$/.test(c))
      return "⎛⎜⎝⎞⎟⎠"["æçèö÷ø".indexOf(c)];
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
        if(code===48 && raw==="0")return "⎛";
        if(code===49 && raw==="1")return "⎞";
        if(code>=50 && code<=53 && raw===String.fromCharCode(code))return "⎡⎤⎣⎦"[code-50];
        if(code>=64 && code<=67 && raw===String.fromCharCode(code))return "⎝⎠⎜⎟"[code-64];
        if(code===104 && raw==="h")return "[";
        if(code===105 && raw==="i")return "]";
        if(code>=2 && code<=5)return code%2?")":"(";
      }
      if(!/^[∑∫√∣|⃒/()[\]{}\u0303\u0305\u203e\u00af]$/u.test(raw))return "";
      c=raw;
    }
    if(font==="AdvminionSymbols" && code===1 && c==="\x01")return "=";
    if(font==="AdvTT432ab7ab" && code===89 && c==="Y")return "→";
    if(font==="EuclidSymbol" && code===156 && c==="å")return "∑";
    if(font==="AdvPS3F4C13" && code===68 && c==="D")return "Δ";
    if(font==="Symbol" && code===68 && c==="∆")return "Δ";
    // The horizontal stroke in a composite h-bar is an independent PDF
    // slot. This is not a semantic character until a matching h is proved.
    if(font==="AdvP4C4E59" && code===2 && c==="\x16")return "\u0335";
    if(/^[０-９＋－＝．]$/u.test(c))return c.normalize("NFKC");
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
    return {c,x,y,r,em,face,code,k,color,shear,clip,ext:s==="?",copy,
      ...(s==="\u20d6" && raw==="\ufffd"?{shaftCandidate:true}:{}),
      ...(/^[０-９＋－＝．]$/u.test(s)?{wide:true}:{})};
  }
  // Keeping unknown outlines for inspection must not reclassify a tiny
  // rectangular fraction bar as a lost symbol. Prove its four corners and
  // path order first. Bounds alone admit an italic minus or a curved mark.
  function filledRule(pen,x,t,r,b) {
    const [p,m]=pen;
    if(!Array.isArray(p) || p.length!==13 || p[0]!==0 || p[3]!==1 ||
       p[6]!==1 || p[9]!==1 || p[12]!==4 || !Array.isArray(m) || m.length!==6 ||
       !p.every(Number.isFinite) || !m.every(Number.isFinite) || !m[0] || !m[3] || m[1] || m[2])return false;
    const corners=[];
    for(const i of [1,4,7,10]){
      const a=p[i]*m[0]+m[4],z=p[i+1]*m[3]+m[5];
      if(Math.min(Math.abs(a-x),Math.abs(a-r))>.006 || Math.min(Math.abs(z-t),Math.abs(z-b))>.006)return false;
      corners.push(Number(a>(x+r)/2)+2*Number(z>(t+b)/2));
    }
    return new Set(corners).size===4 && corners.every((v,i)=>(v^corners[(i+1)%4])!==3);
  }
  function rulesFor(ink,rect) {
    const rules=[], paths=[];
    for(const [x,y,r,w] of ink.rules||[]) {
      if(inside(rect,(x+r)/2,y,1.5))rules.push({x,r,y,w});
    }
    for(let j=0;j<(ink.marks?.length||0);j++){
      let [c,x,t,r,b]=ink.marks[j];
      const pen=ink.outlines?.[j];
      const y=(t+b)/2, w=b-t;
      if(!inside(rect,(x+r)/2,y,1.5))continue;
      if(c==="?" && pen && typeof FulltextMathArt!=="undefined" && FulltextMathArt.outline) {
        const [path,m]=pen;
        if(m?.length===6 && m[0]>0 && m[3]<0 && !m[1] && !m[2]) {
          const bounds=[(x-m[4])/m[0],(b-m[5])/m[3],(r-m[4])/m[0],(t-m[5])/m[3]];
          c=FulltextMathArt.outline(path,bounds)||c;
        }
      }
      const isolatedCap=c==="cap" && !ink.marks.some(([s,a,z,A])=>s==="up" &&
        Math.abs(z-t)<.22 && Math.abs(A-x)<.7);
      // A one-digit stacked fraction is often narrower than four
      // points. A bar alone is just as likely to be a minus sign.
      const short=(c==="bar" || c==="?" && r-x>Math.max(1.5,5*w) && r-x<=3.5 &&
        (!pen || filledRule(pen,x,t,r,b))) && w>0 && w<.7 &&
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
      const m=l.text?.match(/\s+(?:<sup>(\(\d+[a-z]?\))<\/sup>|(\((?:Eq\.?\s*)?\d+[a-z]?\)))\s*$/i);
      if(!m || references.has(l) || l.identifier || !l.glyphBoxes ||
          !l.rect || l.rect[2]<width*.36 || l.rect[2]>width*.55 && l.rect[2]<width*.81 ||
          /[a-z]{5}/.test(l.text.replace(/<[^>]*>/g,""))) {result.push(l);continue;}
      const text=l.text.slice(0,m.index).trimEnd();
      const fragment=/^(?:[a-zA-Z]\s*[)\]|]|[;,]|<sub>\d{1,2}<\/sub>)$/.test(text);
      if(!fragment && !/[∑=+√≈≜⇌→−α-ω]/.test(text)){result.push(l);continue;}
      const g=l.glyphBoxes.filter(v=>v[0]?.trim());
      const label=m[1]||m[2], printed=label.replace(/\s/g,"");
      const tag=g.slice(-printed.length),body=g.slice(0,-tag.length);
      const tagSize=Math.max(...tag.map(v=>v[4]-v[2]));
      const em=m[1]?Math.min(l.size,tagSize*1.18):l.size;
      // A full reaction can end at the margin with only a narrow
      // space before its tag. Require a complete reaction across both
      // rows, a preceding arrow, and a separately printed numeric tag.
      const lead=result.at(-1);
      const wrapped=typeof FulltextText!=="undefined" && FulltextText.isChemicalReaction &&
        lead?.rect && !lead.identifier && !references.has(lead) &&
        ![lead,l].some(a=>a.tableCell || a.ocr || a.rotation || a.ruledCell) &&
        /[→⇌↔]\s*$/.test(lead.text) && !/[→⇌↔]/.test(text) &&
        Math.abs(lead.size-em)<em*.14 && l.rect[1]>lead.rect[1]+em*.65 &&
        l.rect[1]-lead.rect[3]<em*.8 && Math.abs(lead.rect[0]-l.rect[0])<em*6 &&
        lead.rect[2]>l.rect[0] && FulltextText.isChemicalReaction(lead.text+
          text.replace(/\s*\([ΔD]G\s*=\s*[^()]{3,72}\)\s*$/u,""));
      if(!body.length || tag.map(v=>v[0]).join("")!==printed || !(em>0) ||
          tag[0][1]-Math.max(...body.map(v=>v[3]))<em*(wrapped ? .055:.72) ||
          !lines.some(a=>a.rect && a.rect[0]<tag[0][1] && a.rect[0]>tag[0][1]-width*.5 &&
            Math.abs(a.rect[1]-l.rect[1])<em*(fragment?1.55:2.25) && /[=≈≜⇌→]/.test(a.text) &&
            (!fragment || !a.identifier && !references.has(a) && a.rect[0]<l.rect[0] &&
             !/[a-z]{5}/.test(a.text.replace(/<[^>]*>/g,""))))) {
        result.push(l);continue;
      }
      const half=(glyphBoxes,text)=>({...l,glyphBoxes,text,equation:true,
        rect:[Math.min(...glyphBoxes.map(g=>g[1])),Math.min(...glyphBoxes.map(g=>g[2])),
              Math.max(...glyphBoxes.map(g=>g[3])),Math.max(...glyphBoxes.map(g=>g[4]))]});
      if(wrapped)lead.equation=true;
      result.push(half(body,text),{...half(tag,label),size:em});
    }
    return result;
  }

  // Extension fonts put the origin of a tall bracket at the roof. It
  // can lie just ABOVE both the extracted line and its erase rectangle.
  // Never reprint its interior without the sides. A neighbouring display
  // can use the same font, so require a nearby body baseline at its side.
  function crossingDelimiter(eq,ink) {
    if(!ink?.print?.length || !eq.eraseRect || !eq.fullRect)return false;
    const [l,t,r,b]=eq.fullRect,[left,top,right]=eq.eraseRect;
    return ink.print.some(([c,x,y,X,d,id,code,,raw])=>{
      if(c!=="?" || y>=t-.42 || y<top-1.2*d || x>=right || X<=left || !(d>0))return false;
      const f=symbol(c,raw,fam(ink.faces?.[id]),code);
      if(!/^[()[\]{}∫∑√]$/u.test(f))return false;
      return ink.print.some(([v,a,u,A,e])=>v!=="?" && a<r && A>l && u>y+.5*d && u<y+2*d &&
        u-e*.3>=t-.42 && u-e*.3<=b && Math.max(a-X,x-A)<d*.9);
    });
  }

  // Printed page-wide diagonal notices can cross the expression itself.
  // Recognize only a coherent sequence of large vector shapes, extending
  // well beyond the display. A single unexplained symbol is not evidence.
  function diagonalNotice(paths,ink,layout,d) {
    if(!paths.length || paths.length>8 || !paths.every(p=>p.c==="?" && !p.pen &&
       p.r-p.x>1.65*d && p.b-p.t>1.65*d) || !(layout.width>0 && layout.height>0))return false;
    const mid=p=>(p.t+p.b)/2;
    const origin=paths[0],s=origin.b-origin.t;
    const points=[];
    for(const [i,[c,x,t,r,b]] of (ink.marks||[]).entries()) {
      if(c==="?" && !ink.outlines?.[i] && b-t>.55*s && b-t<1.7*s && r-x>.5*s && r-x<1.8*s) {
        points.push({x,t,r,b});
        if(points.length>96)return false;
      }
    }
    if(points.length<8)return false;
    points.sort(byX);
    for(const edge of points) {
      if(Math.abs(mx(edge)-mx(origin))<layout.width*.20)continue;
      const slope=(mid(edge)-mid(origin))/(mx(edge)-mx(origin));
      if(Math.abs(slope)<.48 || Math.abs(slope)>1.65)continue;
      const fits=p=>Math.abs(mid(p)-mid(origin)-slope*(mx(p)-mx(origin)))<.39*s;
      if(!paths.every(fits))continue;
      const line=points.filter(fits),length=mx(line.at(-1))-mx(line[0]);
      if(line.length>=8 && length>layout.width*.36 && length*Math.abs(slope)>layout.height*.19 &&
         line.every((p,i)=>!i || mx(p)-mx(line[i-1])>.22*s && mx(p)-mx(line[i-1])<1.65*s))return true;
    }
    return false;
  }

  function impression(eq,layout) {
    const ink=layout.mathInk;
    if(!ink?.print?.length || !ink.faces || ink.printOverflow || ink.overflow ||
       !eq.lines?.length || !eq.eraseRect || (eq.lines||[]).some(l=>l.rotation||l.ocr))return;
    const rect=eq.fullRect, [l,t,r,b]=rect;
    const [left,top,right,bottom]=eq.eraseRect;
    if(left>l+.2 || right<r-.2 || top>t+.65 || bottom<b-.65 || b-t>108 ||
       crossingDelimiter(eq,ink))return;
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
      if(line.rotation || line.ocr || (line.identifier && !line.inlineKept) || (line.tableCell && !index && !cell) ||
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
      // A full-width document can contain a fraction whose divider
      // was not captured as a rule. Do not redraw an incomplete stack.
      if(s.wide)requireExpression=true;
      (eq.numberRect && inside(eq.numberRect,cx,cy)?tag:body).push(s);
    }
    for(const bar of body.filter(g=>g.c==="\u0335")) {
      const near=body.filter(g=>g.c==="h" && !g.stroke && fam(g.face)==="AdvTimes-i" && g.code===104 &&
        Math.abs(g.y-bar.y)<.02*g.em && Math.abs(g.em-bar.em)<.025*g.em &&
        Math.abs(g.x-bar.x)<.06*g.em && Math.abs(g.r-bar.r)<.06*g.em &&
        Math.abs((g.r-g.x)/g.em/g.k-.5)<.03 && Math.abs((bar.r-bar.x)/bar.em/bar.k-.5)<.03);
      if(near.length!==1)return;
      const [base]=near;
      base.stroke=bar;
      base.copy="ℏ";
      bar.copy="\u200b";
    }
    // A cropped subset may omit a superscript at the right edge. Never
    // accept a plausible but truncated expression in that situation.
    for(const line of own)for(const [c,x,y,X,Y] of line.glyphBoxes||[]){
      if(!/^[0-9]$/.test(c))continue;
      if(eq.inkFrame && eq.lines.includes(line) && (line.glyphBoxes||[]).length===1) {
        // The text extractor can read the digit slot of a neighbouring
        // font instead of the relation in this font. Only the exact
        // encoded operator can overrule such a single isolated glyph.
        const slot=body.filter(g=>Math.abs(g.x-x)<g.em*.015 && g.y>=y && g.y<=Y);
        if(slot.length===1 && /^[=<>]$/.test(slot[0].c) &&
           slot[0].code===slot[0].c.charCodeAt(0) && slot[0].em>=.91*eq.size &&
           body.some(g=>g.r<slot[0].x)&&body.some(g=>g.x>slot[0].r))continue;
      }
      if(![...body,...tag].some(g=>(g.c===c || raisedDigit(g.c)===c ||
         g.ext && fam(g.face)==="AdvP4C4E46" && /[⎛⎝⎞⎠⎡⎣⎤⎦]/.test(g.c) && g.code===c.charCodeAt(0)) &&
         Math.abs(g.x-x)<g.em*.33 &&
         g.y>=y-.22*g.em && g.y<=Y+.32*g.em))return;
    }
    // A numbered product can contain repeated single-argument factors
    // with no equality sign. Preserve the literal intervening symbol:
    // in particular a printed alpha is not proof of proportionality.
    const factors=eq.numberRect && eq.lines.length===1 && body.length>=10 && body.length<=80 &&
      /<sub>/.test(eq.lines[0].text) && !/[=≈≜≫≤≥<>∝→⇌↔]/.test(eq.lines[0].text.replace(/<\/?su[bp]>/g,"")) &&
      !/[A-Za-z]{5}/.test(eq.lines[0].text.replace(/<\/?su[bp]>/g," ")) &&
      /\(([A-Za-zα-ω])\).+\(\1\)/.test(body.slice().sort(byX).map(g=>g.c).join(""));
    const {rules,paths}=rulesFor(ink,rect);
    // A sloping watermark can pass through a wide gap before a detached
    // label. Accept only unclassified, large shapes clear of every slot,
    // both reading zones and the rules. Never erase this area. A complete
    // printed expression is still mandatory for the selection layer.
    let selectionOnly=false;
    if(paths.length && eq.eqRect && eq.numberRect && !eq.fragmented && outsideTables) {
      const end=eq.eqRect[2],start=eq.numberRect[0],pad=.65*eq.size;
      const inGap=(x,X)=>x>end+pad && X<start-pad;
      const clear=start-end>6*eq.size && paths.every(p=>p.c==="?" && !p.pen && inGap(p.x,p.r) &&
          p.r-p.x>1.5*eq.size && p.b-p.t>1.5*eq.size) &&
         body.every(g=>g.r<end+pad*.4) && tag.every(g=>g.x>start-pad*.4) &&
         rules.every(z=>z.r<end+pad*.4) &&
         !ink.marks.some(([,x,y,X,Y])=>X-x>eq.size && Y-y>eq.size && !inGap(x,X) &&
           overlap([x,y,X,Y],rect)>.1);
      if(clear || diagonalNotice(paths,ink,layout,eq.size)) {
        selectionOnly=true;
        paths.length=0;
        requireExpression=true;
      }
    }
    const anchor=body.find(g=>/[=≈≜≫≪≤≥∝→⇆⇌↔]/.test(g.c)) || (factors && body.find(g=>g.c==="(")) ||
      (eq.number && body.filter(g=>/[<>]/.test(g.c)).length===1 &&
        body.find(g=>/[<>]/.test(g.c) && body.some(a=>a.r<g.x) && body.some(a=>a.x>g.r))) ||
      (eq.numberRect && paths.some(g=>g.pen && /^[≈≪≤≥→⇆]$/.test(g.c) &&
        body.some(h=>h.r<g.x) && body.some(h=>h.x>g.r)) && {em:eq.size});
    if(body.length<3 || body.length>384 || tag.sort(byX).map(g=>g.c).join("")!==(eq.number||"").replace(/\s/g,"") ||
       !anchor || eq.numberRect && body.some(g=>mx(g)>eq.numberRect[0] && my(g)>=eq.numberRect[1]-.5))return;
    if(paths.some(g=>g.x<left-.1||g.t<top-.1||g.r>right+.1||g.b>bottom+.1) || rules.some(z=>!(z.w>0 && z.w<=1.4 && z.r>z.x && z.x>=left && z.r<=right)))return;
    if(ink.bitmaps?.some(m=>overlap(m.rect||m.slice(1,5),rect)>1))return;
    const pen=!selectionOnly && eq.numberRect && outsideTables && !paths.length && !rules.length &&
      ink.strokes?.length && !ink.penOverflow && typeof FulltextMathArt!=="undefined" &&
      FulltextMathArt.strokeRoots(ink.strokes,rect,anchor.em);
    if(pen){
      requireExpression=true;
      rules.push(...pen.rules);
    }
    const art=pen || (paths.length?(typeof FulltextMathArt!=="undefined" && FulltextMathArt.decode(paths,anchor.em,{body,framed:!!eq.inkFrame})):
      {art:[],terms:[]});
    if(!art)return;
    const glyphs=[...body,...tag];
    // A PDF line reader can accumulate advances from a different subset.
    // Reconcile a compact index only if both ends are anchored to one
    // independently printed run, with an exact slot count and no numeral
    // or sign discrepancy. Never omit an unassigned trailing character.
    function indexRun(line) {
      const cells=(line.glyphBoxes||[]).filter(v=>v[0]?.trim?.());
      if(!eq.inkFrame||cells.length<2||cells.length>24||line.size>eq.size*.84||
         cells.some(g=>/\d|[−+=]/.test(g[0])))return false;
      const [l,t,r,b]=line.rect,d=line.size;
      const row=body.filter(g=>g.y>=t-.1*d&&g.y<=b+.1*d&&g.x>=l-.43*d&&g.x<=r+.28*d&&
        Math.abs(g.em-d)<d*.1).sort(byX);
      return row.length===cells.length && row.every((g,i)=>/^[A-Za-z]$/.test(g.c)&&g.code===g.c.charCodeAt(0)&&
        Math.abs(g.y-row[0].y)<d*.1 && Math.abs(g.x-cells[i][1])<d*.98) &&
        Math.abs(row[0].x-l)<d*.32 && Math.abs(row.at(-1).r-r)<d*.64;
    }
    for(const line of requireExpression?[...own,...extra]:own)for(const [c,x,y,X,Y] of line.glyphBoxes||[]){
      if(!c?.trim() || X<=x+.1)continue;
      const printed=glyphs.some(g=>x<g.r+.1 && X>g.x-.1 && Math.abs(g.x-x)<g.em*.33 &&
        g.y>=y-.33*g.em && g.y<=Y+.33*g.em);
      if(!printed && !art.art.some(g=>x<g.r-.25 && X>g.x+.25 && Y>g.t && y<g.b) && !indexRun(line))return;
    }
    // Identical text emitted twice in a publisher's obsolete layer
    // cannot be distinguished safely by plain text comparison.
    const seen=new Set();
    for(const g of body) {
      const key=[g.c, Math.round(g.x*20),Math.round(g.y*20)].join("/");
      if(seen.has(key))return;
      seen.add(key);
    }
    const page={glyphs,body:[...body,...art.terms],rules,extra,rect,art:art.art,requireExpression:requireExpression||!!factors,factors:!!factors};
    if(selectionOnly)page.selectionOnly=true;
    const ir=globalThis.FulltextMathDocument;
    if(ir)ir.bind(page,ir.material(page.body));
    return page;
  }
  // Leave the glyphs, reading order and clickable rectangle alone. In
  // the copyable expression, omit a terminal citation only if its digits,
  // bounds and named bibliography destination independently agree.
  function separateReference(tex,order,links) {
    if(!tex || !links?.length || !tex.includes("="))return tex;
    const match=/\[(\d{1,4})\][.,;]?$/.exec(tex);
    if(!match || !/[A-Za-z0-9)}]$/.test(tex.slice(0,match.index)))return tex;
    const suffix=order.slice(-match[0].length);
    if(suffix.map(g=>g.c).join("")!==match[0])return tex;
    const label=suffix.slice(0,match[1].length+2),prev=order[order.length-suffix.length-1];
    const [start]=label,em=start.em;
    if(!prev || !(em>0) || start.x-prev.r<em*.1 || start.x-prev.r>em ||
       label.some(g=>Math.abs(g.y-start.y)>em*.13 || Math.abs(g.em-em)>.12*em))return tex;
    const hit=links.some(({number,rect})=>number===Number(match[1]) &&
      Math.abs(rect[0]-start.x)<.43*em && Math.abs(rect[2]-label.at(-1).r)<.43*em &&
      label.every(g=>inside(rect,mx(g),my(g))) && !inside(rect,mx(prev),my(prev),0));
    return hit ? tex.slice(0,match.index) : tex;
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
    // Bounded unrecognized outlines stay in the source font at the exact
    // original position. Do not create a partial or invented accessibility
    // string for the whole formula.
    if(page.mathDocument?.unresolved)return eq.inkFrame&&!page.requireExpression?page:undefined;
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
      if(order.mathDocument) {
        const ir=globalThis.FulltextMathDocument;
        ir.bind(order,ir.sequence([ir.fragment(base.trim(),"native"),order.mathDocument]));
      }
      order.push(...note);
    }else {
      const source={};
      page.latex=expression(page.body,page.rules,page.factors,order,source);
      if(!page.latex && eq.numberRect && !source.line && !page.art.length) {
        const recovered=continuedRows(page.body,page.rules);
        if(recovered){
          order.length=0;
          order.push(...recovered.order);
          if(recovered.structure)globalThis.FulltextMathDocument.bind(order,recovered.structure);
          page.latex=recovered.latex;
        }
      }
      // A publisher can actually print an unmatched opening delimiter.
      // Retain the exact slots, including their order for selection. This
      // alternative is for native painting only, never a guessed correction.
      if(!page.latex && source.line && eq.numberRect && !page.requireExpression && !page.art?.length)
        page.verbatim=literalFence(source.line,page.body,order);
    }
    if(!page.latex && (page.requireExpression ||
        page.body.some(g=>fam(g.face)==="AdvP4C4E46" && /[⎡⎣⎤⎦]/.test(g.c)) ||
        page.body.some(g=>/^(?:Mathematica2|SymbolMT)$/.test(fam(g.face)) && /[⎛-⎦]/.test(g.c))))return;
    if(page.latex || page.verbatim) {
      // Certify that every original physical token is represented once
      // before changing selection order or attaching an alternative text.
      if(globalThis.FulltextMathDocument&&!globalThis.FulltextMathDocument.placement(page.body,order))return;
      if(order.mathDocument)Object.defineProperty(page,"structure",{value:order.mathDocument});
      if(page.latex)page.latex=separateReference(page.latex,order,layout.formulaCitations);
      const hooks=[];
      for(const [i,g] of order.entries()) {
        const glyph=Number.isInteger(g.artIndex)?page.art[g.artIndex]:g;
        glyph.order=i;
        if(glyph.shaft || glyph.continuation)glyph.copy="\u200b";
        if(glyph.tildeAccent)glyph.copy="\u0303";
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
    "∂":"partial","∇":"nabla","ℏ":"hbar","∅":"varnothing","ο":"omicron","⇆":"leftrightarrows",
    "…":"ldots","ϕ":"varphi","↑":"uparrow","↓":"downarrow","∝":"propto",
    α:"alpha",β:"beta",γ:"gamma",δ:"delta",ε:"varepsilon",ϵ:"epsilon",ζ:"zeta",η:"eta",θ:"theta",
    κ:"kappa",λ:"lambda",μ:"mu",ν:"nu",ξ:"xi",π:"pi",ρ:"rho",σ:"sigma",τ:"tau",υ:"upsilon",
    φ:"phi",χ:"chi",ψ:"psi",ω:"omega",Γ:"Gamma",Δ:"Delta",Θ:"Theta",Λ:"Lambda",Σ:"Sigma",Ω:"Omega",
    "×":"times","∗":"ast","·":"cdot","•":"bullet","±":"pm","∞":"infty","∼":"sim","≃":"simeq","≈":"approx","≜":"triangleq",
    "≥":"geq","≤":"leq","≠":"ne","≫":"gg","≪":"ll","→":"to","⇌":"rightleftharpoons","↔":"leftrightarrow","⋯":"cdots","′":"prime","∑":"sum"
  };
  const prime=c=>/^[′″]$/.test(c);
  // PDF.js may normalize the extracted digit, while the PDF font
  // paints e.g. ² at the ordinary baseline. Preserve its encoded glyph.
  const raisedDigit=c=>/^[⁰¹²³⁴⁵⁶⁷⁸⁹]$/.test(c)?c.normalize("NFKC"):"";
  const ext=g=>g.ext && /^[(){}[\]|/∑∫]$/.test(g.c);
  const byY=(a,b)=>a.y-b.y || a.x-b.x;
  function atom(c) {
    if(commands[c])return "\\"+commands[c]+" ";
    if(c==="″")return "\\prime\\prime ";
    if(c==="−" || c==="–")return "-";
    if(c==="{" || c==="}" || c==="%")return "\\"+c;
    if(/^[A-Za-z0-9.,;:=+*\-/<>()\[\]|]$/.test(c))return c;
    return null;
  }
  const compact=s=>s.replace(/\\text\{[^{}]*\}| +(?=[^A-Za-z]|$)/g,q=>q[0]==="\\"?q:"").trim();
  // A solution label inside a reaction is prose in the original roman
  // font. Keep its measured word gaps and apostrophe, not a string of
  // multiplied variables. Only an actual arrow enables this grouping.
  function reactionLabels(row,used) {
    if(!row.some(g=>g.c==="⇆" || g.c==="⇌"))return;
    const ordered=[...row].sort(byX);
    const merge=(parts,tex)=>{
      const [head,...rest]=parts;
      head.label=tex;
      head.r=parts.at(-1).r;
      for(const g of rest){head.pieces.push(...g.pieces);used.add(g);}
    };
    const word=ordered.map(g=>g.c).join("").match(/^[a-z]{3,16}(?=[A-Z])/)?.[0];
    if(word && ordered[word.length].x-ordered[word.length-1].r>.15*ordered[0].em &&
       ordered.slice(0,word.length).every(g=>Math.abs(g.y-ordered[0].y)<.05*g.em&&
         !/Italic/i.test(g.face)))merge(ordered.slice(0,word.length),"\\text{"+word+"}\\,");
    for(let i=0;i<ordered.length-1;i++) {
      if(ordered[i].c!=="(")continue;
      const run=[],em=ordered[i].em;
      let s="",j=i+1;
      for(;j<ordered.length && j<i+90;j++) {
        const g=ordered[j];
        if(!/^[a-zA-Z0-9.%,′]$/.test(g.c)||used.has(g)||/Italic/i.test(g.face)||
          g.c!=="′" && (Math.abs(g.y-ordered[i].y)>.09*em||Math.abs(g.em-em)>.1*em))break;
        if(run.length&&g.x-run.at(-1).r>.15*em)s+=" ";
        s+=g.c==="%"?"\\%":g.c;run.push(g);
      }
      if(ordered[j]?.c===")"&&/[a-z]{2} [a-z]{2}/.test(s)){
        merge(run,"\\text{"+s+"}");
        i=j;
      }
    }
  }
  // STIX extension fonts may assemble each norm bar from a column of
  // duplicate slots. Require both complete sides before collapsing them
  // for selection, leaving every painted piece in its original position.
  function normPieces(row,used) {
    const pieces=row.filter(g=>g.c==="‖" && /STIXMathExtensions(?:-Regular)?$/.test(g.face));
    if(!pieces.length)return true;
    const bars=[];
    for(const g of pieces.sort(byX)) {
      const column=bars.find(a=>Math.abs(a[0].x-g.x)<.02*g.em);
      if(column)column.push(g);
      else bars.push([g]);
    }
    if(bars.length!==2 || bars[0].length!==bars[1].length ||
       bars[0].length<2 || bars[0].length>10)return false;
    const left=bars[0][0],right=bars[1][0],d=left.em;
    if(right.x-left.r<.45*d || !row.some(g=>g.x>left.x && g.r<right.r &&
       /^[A-Za-zα-ωΑ-Ω]$/u.test(g.c) && Math.abs(g.y-(left.y+bars[0].at(-1).y)/2)<d*.3))return false;
    for(const column of bars) {
      column.sort(byY);
      const first=column[0];
      if(column.some((p,i)=>p.face!==left.face || p.code!==left.code || used.has(p) ||
        Math.abs(p.y-bars[0][i].y)>d*.035 || Math.abs(p.em-d)>d*.04 ||
        Math.abs(p.r-first.r)>d*.03 || i && Math.abs(p.y-column[i-1].y-.55*d)>.08*d))return false;
    }
    for(const [first,...tail] of bars) {
      first.tex="\\Vert ";
      first.y=(first.y+tail.at(-1).y)/2;
      for(const p of tail){
        p.pieces[0].continuation=true;
        first.pieces.push(...p.pieces);used.add(p);
      }
    }
    return true;
  }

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
    // Resolve accents and sums by horizontal overlap before sorting
    // scripts. A summation's upper bound can precede the operator in
    // the file, while its lower bound can be several text runs later.
    const row=body.filter(g=>!/[√\u0305]/u.test(g.c)).map(g=>({...g,pieces:[g]}));
    const used=new Set();
    reactionLabels(row,used);
    if(!normPieces(row,used))return;
    for(const g of row) {
      if(g.stroke) {
        const bar=row.find(v=>v.pieces[0]===g.stroke);
        if(!bar || used.has(bar))return;
        g.pieces.push(g.stroke);g.c="ℏ";used.add(bar);
      }
      // A free-standing tilde between variables remains an operator.
      // A measured accent needs one and only one overlapping nucleus.
      if(g.c==="~" && g.code===126) {
        const base=row.filter(p=>!used.has(p) && /^[A-Za-zα-ωΑ-Ω]$/u.test(p.c) &&
          !p.accent && !p.tex && p.em>g.em*.89 && p.em<g.em*1.11 &&
          p.y-g.y>.20*g.em && p.y-g.y<.52*g.em && Math.abs(mx(p)-mx(g))<.27*g.em &&
          Math.min(g.r,p.r)-Math.max(p.x,g.x)>.6*(g.r-g.x));
        if(base.length!==1)return;
        base[0].accent="tilde";base[0].pieces.push(...g.pieces);
        g.pieces[0].tildeAccent=true;
        used.add(g);
      }
      if(g.c==="\u20d7" && /STIXMath-Italic$/.test(g.face)) {
        const d=g.em;
        const bases=row.filter(p=>!p.accent && !p.tex && /^[A-Za-zΑ-Ωα-ω]$/u.test(p.c) &&
          Math.abs(p.r-g.r)<.08*d && p.y-g.y>.12*d && p.y-g.y<.48*d && Math.abs(p.em-d)<.1*d);
        if(bases.length!==1)return;
        const [base]=bases;
        const shaft=row.filter(p=>p.shaftCandidate && p.face===g.face && !used.has(p) &&
          Math.abs(p.y-g.y)<.025*d && Math.abs(p.em-d)<.025*d && p.x>=base.x-.1*d && p.x<g.x &&
          p.r-p.x<.35*d).sort(byX);
        if(!shaft.length || shaft.length>6 || Math.abs(shaft[0].x-base.x)>.11*d ||
           shaft.at(-1).r<g.x-.02*d || shaft.at(-1).r>g.r ||
           shaft.some((p,i)=>i && Math.abs(p.x-shaft[i-1].r)>.035*d))return;
        base.accent="vec";
        for(const p of shaft){p.pieces[0].shaft=true;base.pieces.push(...p.pieces);used.add(p);}
        base.pieces.push(...g.pieces);used.add(g);
      }
    }
    // A short STIX macron is a variable accent, not a radical roof.
    // Some publishers centre it on a two-letter measured quantity. In
    // that case require the same tight pair again across the equality
    // and a better centre match than either single-letter candidate.
    for(const s of roofs.filter(p=>!p.hook)) {
      const mark=s.pieces[0],d=mark.em;
      if(s.pieces.length!==1 || fam(mark.face)!=="STIXGeneral-Regular" || mark.code!==175 ||
          s.r-s.x<.23*d || s.r-s.x>.62*d)return;
      const close=row.filter(p=>!p.tex && !used.has(p) && /^[A-Za-zα-ω]$/.test(p.c) &&
        p.y-s.y>.1*d && p.y-s.y<.35*d && Math.abs(p.em-d)<.1*d &&
        Math.abs(mx(p)-mx(s))<d*.52).sort(byX);
      if(!close.length || close.length>2)return;
      let base=close.reduce((a,b)=>Math.abs(mx(a)-mx(s))<Math.abs(mx(b)-mx(s))?a:b);
      const dist=Math.abs(mx(base)-mx(s));
      if(close.length===2) {
        const [a,b]=close;
        if(a.face===b.face && Math.abs(a.r-b.x)<.12*d && Math.abs(a.y-b.y)<.04*d &&
          Math.abs((a.x+b.r)/2-mx(s))<Math.min(.095*d,dist*.7) &&
          row.some(p=>p.c==="=" && p.x>b.r && Math.abs(p.y-a.y)<.1*d &&
            row.some(q=>q.x>p.r && q.c===a.c && q.face===a.face && Math.abs(q.y-a.y)<.1*d &&
              row.some(r=>r!==q && r.c===b.c && r.face===b.face &&
                Math.abs(r.x-q.r)<.12*d && Math.abs(r.y-q.y)<.04*d)))) {
          base=b;base.tex="\\bar{"+a.c+b.c+"}";
          base.pieces.unshift(...a.pieces);used.add(a);
        }
      }
      if(!base.tex) {
        if(dist>.06*d || close.some(p=>p!==base && Math.abs(mx(p)-mx(s))<=dist+.03*d))return;
        base.accent="bar";
      }
      base.pieces.push(mark);
      spans.splice(spans.indexOf(s),1);
    }
    // An extended reaction arrow can be printed as overlapping minus
    // signs and an arrowhead. Only combine it with an aligned, complete
    // condition. Keep the source glyphs for painting.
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
      const below=row.filter(s=>s.em<d*.84 && mx(s)>=start && mx(s)<=g.r &&
        s.y-g.y>d*.35 && s.y-g.y<d*1.35).sort(byX);
      const centered=nodes=>nodes.length && Math.abs(nodes[0].x+nodes.at(-1).r-start-g.r)<.64*d &&
        nodes.every(p=>!used.has(p) && p.x>start-.33*d && p.r<g.r+.33*d);
      if(!centered(label) || below.length && !centered(below))return;
      // Reagent additions above a shaft, losses below it. A smaller
      // lowered digit belongs to the reagent on its own baseline.
      const condition=(nodes,sign)=>{
        const plain=nodes.map(s=>s.c).join("");
        if(!/^[+−-][A-Z][A-Za-z0-9]{0,11}(?:,[+−-][A-Z][A-Za-z0-9]{0,11}){0,3}$/.test(plain) ||
            !plain.split(",").every(s=>sign.test(s)) ||
            nodes.some(s=>Math.abs(s.y-nodes[0].y)>.12*d &&
              !(/\d/.test(s.c) && s.em<nodes[0].em*.87 && s.y>nodes[0].y && s.y-nodes[0].y<.36*d)))return;
        const tex=linear(nodes,0);
        if(tex && !tex.includes("^"))return tex.replace(/[A-Za-z]+/g,t=>"\\mathrm{"+t+"}");
      };
      let upper,lower;
      if(match && label.every(s=>s.c==="°" || Math.abs(s.y-label[0].y)<=.1*d))
        upper=(match[1]?atom(match[1]).trim()+" ":"")+match[2]+
          (match[3].startsWith("°")?"^{\\circ}":"")+"\\mathrm{"+match[3].at(-1)+"}";
      else upper=condition(label,/^\+/);
      if(below.length)lower=condition(below,/^[−-]/);
      if(!upper || below.length && !lower)return;
      g.tex="\\overset{"+upper+"}{\\longrightarrow}";
      if(lower)g.tex="\\underset{"+lower+"}{"+g.tex+"}";
      g.x=start;
      g.pieces=[...label,...below,...chain,g].flatMap(v=>v.pieces);
      for(const s of [...chain,...label,...below])used.add(s);
      for(const s of chain)s.pieces[0].shaft=true;
    }
    for(const g of row) {
      if(/^[⎛⎞⎡⎤]$/.test(g.c)) {
        const assembled=/^(?:Mathematica2|SymbolMT|AdvP4C4E46)$/.test(fam(g.face)),stix=/^STIX(?:TwoMath|Size\w+Sym)/.test(fam(g.face));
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
          if(fam(g.face)==="SymbolMT" && [...pieces,lower].some((p,j)=>
              Math.abs(p.r-g.r)>.1 || p.y-(pieces[j-1]||g).y>1.06*g.em))return;
          for(const m of pieces){used.add(m);g.pieces.push(...m.pieces);}
          if(pieces.length || fam(g.face)!=="AdvP4C4E46")g.y=(g.y+lower.y)/2;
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
      }else if(g.c==="_" && g.code===95 && g.em>0 && row.some(p=>p.c==="⇆")) {
        // A separately painted underscore can be an element's underline
        // in a reaction. Require one centered, same-size Latin nucleus.
        const bases=row.filter(p=>!p.accent&&/^[A-Z]$/.test(p.c)&&p.x<g.x&&p.r>g.r&&
          Math.abs(mx(p)-mx(g))<g.em*.08&&Math.abs(p.em-g.em)<g.em*.05&&
          g.y>=p.y&&g.y<p.y+g.em*.12);
        if(bases.length!==1)return;
        bases[0].accent="underline";bases[0].pieces.push(...g.pieces);used.add(g);
      }else if(g.c==="_" && g.code===95 && fam(g.face)==="AdvP4C4E59" && g.em>0 &&
                Math.abs((g.r-g.x)/(g.em*g.k)-.27)<.005) {
        // An overlay accent can use exactly the same baseline as its
        // base. This face prints a raised dot in its narrow '_' slot.
        const bases=row.filter(p=>!p.accent && /^[A-Za-zα-ω]$/.test(p.c) &&
          Math.abs(mx(g)-mx(p))<p.em*.095 && p.x<g.x && p.r>g.r &&
          Math.abs(p.y-g.y)<p.em*.1 && Math.abs(p.em-g.em)<p.em*.1);
        if(bases.length!==1)return;
        bases[0].accent="dot";bases[0].pieces.push(...g.pieces);used.add(g);
      }else if(g.c==="\u0303") {
        const base=row.filter(p=>p!==g && !p.accent && !ext(p) && /[A-Za-zα-ω]/.test(p.c) &&
          mx(p)>g.x-.3 && mx(p)<g.r+.55 && Math.abs(p.y-g.y)<.28*g.em)
          .sort((a,b)=>Math.abs(mx(a)-mx(g))-Math.abs(mx(b)-mx(g)))[0];
        if(!base)return;
        base.accent="tilde";base.pieces.push(...g.pieces);used.add(g);
      }else if(g.c==="∫" && !g.ext) {
        // A display-size integral may use a normal baseline and centre
        // both limits on the stem. Keep nested indices with their letter.
        const d=g.em,near=row.filter(p=>p!==g && !used.has(p) && !ext(p) &&
          p.em<.48*d && Math.abs(mx(p)-mx(g))<.37*d);
        const high=near.filter(p=>g.y-p.y>.78*d && g.y-p.y<1.25*d).sort(byX);
        const low=near.filter(p=>p.y-g.y>.31*d && p.y-g.y<.76*d).sort(byX);
        if(high.length && low.length && high.length+low.length===near.length &&
           row.some(p=>p.c==="=" && g.x>p.r && g.x-p.r<d && p.em<d*.8) &&
           [high,low].every(a=>a.length<=4 && /^[A-Za-z][A-Za-z0-9]{0,3}$/.test(a.map(p=>p.c).join("")) &&
             Math.abs(a[0].x+a.at(-1).r-g.x-g.r)<.24*d &&
             a.slice(1).every((p,i)=>p.em<a[0].em*.86 && p.y>a[0].y && p.y-a[0].y<.25*d &&
               Math.abs(p.x-a[i].r)<.16*d))) {
          g.low=low;g.high=high;g.ext=true;
          for(const b of near)used.add(b);
        }
      }else if(g.c==="∫" && g.ext) {
        // In an extension font the integral's text origin is at its
        // top. Its two limits sit to the right, offset in opposite
        // directions by the sloping stem. Require two separate rows.
        const limits=row.filter(p=>p!==g && !used.has(p) && !ext(p) &&
          p.em<g.em*.87 && mx(p)>g.x && mx(p)<g.r+g.em*1.49 &&
          p.y>g.y-g.em*.45 && p.y<g.y+g.em*2.7);
        const hi=limits.filter(p=>p.y<g.y+g.em*.64).sort(byX);
        const lo=limits.filter(p=>p.y>g.y+g.em*1.84).sort(byX);
        // A variable can carry both its index and its sign at a limit.
        // Reconcile matching base/index pairs, never an isolated sign.
        if(limits.length===6 && hi.length===3 && lo.length===3 &&
           hi[0].c===lo[0].c && hi[1].c===lo[1].c && hi[2].c==="+" && /^[-−]$/.test(lo[2].c) &&
           [hi,lo].every(([v,n,s])=>/^[A-Za-z]$/.test(v.c) && /^\d$/.test(n.c) &&
              n.em<v.em*.85 && s.em<v.em*.85 && Math.abs(n.x-v.r)<.13*g.em &&
              Math.abs(s.x-n.x)<.24*g.em && n.y-v.y>.1*g.em && n.y-v.y<.39*g.em &&
              v.y-s.y>.16*g.em && v.y-s.y<.43*g.em)){
          g.low=lo;g.high=hi;
          for(const b of limits)used.add(b);
          continue;
        }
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
        // The initial index and the digit can extend beyond both ends
        // of a narrow sum. Only an already centred equals sign can claim
        // that baseline, and only a complete, symmetric assignment.
        const sign=g.low.find(b=>b.c==="=");
        if(sign && sign.y-g.y>.5*g.em && sign.y-g.y<1.5*g.em) {
          const lower=row.filter(p=>!used.has(p) && Math.abs(p.em-sign.em)<.12*g.em &&
            Math.abs(p.y-sign.y)<.08*g.em && mx(p)>g.x-.72*g.em && mx(p)<g.r+.72*g.em).sort(byX);
          if(/^[A-Za-z]=[0-9]{1,2}$/.test(lower.map(g=>g.c).join("")) &&
             g.low.every(p=>lower.includes(p)) && Math.abs(lower[0].x+lower.at(-1).r-g.x-g.r)<g.em*.28 &&
             lower.every((p,i)=>!i || Math.abs(p.x-lower[i-1].r)<g.em*.31))g.low=lower;
        }
        for(const b of [...g.high,...g.low])used.add(b);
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
    // The limits of a large sum have already been assigned. Let its
    // operands, rather than the operator, define the baseline.
    const simple=row.filter(g=>!g.tex && !ext(g) && !prime(g.c) &&
      !/^[()[\]{}|]$/.test(g.c) && !(g.c==="∑" && (g.low?.length || g.high?.length)));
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
  function part(row,spans,depth=0,order,structure) {
    if(!row.length || depth>10)return;
    if(!spans.length)return linear(row,depth,order,structure);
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
    // A small fractional exponent and a lower index can occupy the
    // very same x interval. The lowest glyph is part of the base, not
    // a second denominator, only when all three baselines agree.
    let pairedIndex;
    if(!span.hook && !inner.length && within.length===3 && within.every(g=>g.em>0)){
      const [n,d,sub]=within.slice().sort((a,b)=>a.y-b.y);
      const bases=row.filter(g=>!within.includes(g) && g.em>0 && /^[A-Za-zα-ωΑ-Ω]$/u.test(g.c) &&
        Math.abs(g.r-span.x)<g.em*.28 && span.r-span.x<g.em*.7 &&
        sub.y-g.y>g.em*.1 && sub.y-g.y<g.em*.43 &&
        sub.em<g.em*.88 && sub.em>g.em*.48 && Math.abs(sub.x-span.x)<g.em*.19 &&
        n.em<g.em*.72 && d.em<g.em*.72 && Math.abs(n.em-d.em)<g.em*.09 &&
        n.y<span.y && span.y<d.y && g.y-d.y>g.em*.10 && g.y-span.y>g.em*.5);
      if(bases.length===1 && /^[0-9a-zA-Z]$/.test(n.c) && /^[0-9a-zA-Z]$/.test(d.c) &&
          /^[0-9a-zA-Zα-ω]$/u.test(sub.c) && d.y-n.y<=1.65*n.em){
        pairedIndex=sub;
        within.splice(within.indexOf(sub),1);
      }
    }
    const rest=others.filter(s=>!inner.includes(s));
    let tex,branch;
    const ir=globalThis.FulltextMathDocument;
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
      const captured={};
      const radicand=part(within,inner,depth+1,pieces,captured);
      if(!radicand || /[=+/-]$/.test(radicand))return;
      if(ir)branch=ir.radical(captured.root);
      tex=branch?ir.emit(branch):"\\sqrt{"+radicand+"}";
    }else{
      const above=within.filter(g=>(ext(g)?g.y+.14*g.em:my(g))<span.y);
      const below=within.filter(g=>!above.includes(g));
      if(!above.length && below.length===1 && !inner.length && Math.abs(span.y-below[0].y)<below[0].em*.95){
        const term=atom(below[0].c);
        if(!term)return;
        pieces.push(...below[0].pieces);
        if(ir)branch=ir.accent("bar",ir.printed(term.trim(),pieces));
        tex=branch?ir.emit(branch):"\\bar{"+term.trim()+"}";
      }else{
        const n={},d={};
        const num=part(above,inner.filter(s=>s.y<span.y),depth+1,pieces,n);
        const den=part(below,inner.filter(s=>s.y>=span.y),depth+1,pieces,d);
        if(!num || !den)return;
        if(ir)branch=ir.fraction(n.root,d.root);
        tex=branch?ir.emit(branch):"\\frac{"+num+"}{"+den+"}";
      }
    }
    const other=row.filter(g=>!within.includes(g));
    const fraction=tex.startsWith("\\frac{") && within.every(g=>g.em>0) ?
      {size:Math.max(...within.map(g=>g.em)),bottom:Math.max(...within.map(g=>g.y))} : null;
    other.push({x:span.hook?.x??span.x,r:span.r,tex,c:"",y:span.y,em:0,pieces,fraction,pairedIndex,branch});
    // Sibling fractions do not introduce a deeper level of nesting.
    return part(other,rest,depth,order,structure);
  }
  function isotopeIndex(term){
    if(term.c!=="I" || term.sup.length!==1 || !/^[+−-]$/.test(term.sup[0].c))return;
    const sub=term.sub,match=/^(\d{1,3})([A-Z][a-z]?)$/.exec(sub.map(g=>g.c).join(""));
    if(!match)return;
    const atom=sub[match[1].length],digits=sub.slice(0,match[1].length);
    if(!digits.every((g,i)=>g.em<atom.em*.92 && g.em>atom.em*.55 &&
      atom.y-g.y>atom.em*.17 && atom.y-g.y<atom.em*.56 && (!i || Math.abs(g.x-digits[i-1].r)<atom.em*.1)) ||
      Math.abs(atom.x-digits.at(-1).r)>atom.em*.3 || Math.abs(sub.at(-1).y-atom.y)>.1*atom.em)return;
    return "{}^{"+match[1]+"}\\mathrm{"+match[2]+"}";
  }
  function script(nodes,depth,structure) {
    const text=nodes.map(g=>g.c).join("");
    if(/^[A-Za-z]\*$/.test(text)&&nodes[0].em<7&&nodes[0].y-nodes[1].y>nodes[0].em*.3&&
       nodes[0].y-nodes[1].y<nodes[0].em*.62&&nodes[1].em<nodes[0].em*.95 &&
       Math.abs(nodes[1].x-nodes[0].r)<.24*nodes[0].em)return text[0]+"^{*}";
    if(/^\d\/\d$/.test(text)&&Number.isInteger(nodes[1].artIndex)&&
        nodes[0].y<nodes[2].y && Math.abs(nodes[0].em-nodes[2].em)<.12*nodes[0].em)return text;
    if(nodes.every(g=>raisedDigit(g.c)))return text.normalize("NFKC");
    if(text==="°")return "\\circ";
    if(/^[′″]{1,2}[−+-]?\d{1,3}$/.test(text))return compact(nodes.map(g=>atom(g.c)).join(""));
    // Some journals use a raised decimal point in the exponent itself.
    if(/^[+−-]?\d{1,3}\.\d{1,6}$/.test(text)){
      const n=nodes.find(g=>/^\d$/.test(g.c));
      if(nodes.every(g=>Math.abs(g.em-n.em)<n.em*.14 &&
         Math.abs(g.y-n.y)<n.em*(g.c==="."?.53:.15)))return text.replace("−","-");
    }
    if(/^[a-z]{4,}−[a-z]{3,}$/i.test(text))return "\\text{"+text.replace(/−/g,"-")+"}";
    if(/^[A-Za-z]{2,}$/.test(text) && nodes.every(g=>!/(?:Ital|[-,]I$|Maths_Italic)/i.test(g.face) &&
       !(g.em<nodes[0].em*.86 && Math.abs(g.y-nodes[0].y)>.13*nodes[0].em)))return "\\mathrm{"+text+"}";
    return linear(nodes,depth+1,undefined,structure);
  }
  function linear(row,depth,order,structure) {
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
        const anchor=row[i-(sign || i>=2 && g.pairedIndex===row[i-1]?2:1)];
        if(/^[a-zA-Zα-ωΑ-Ω0-9)]$/u.test(anchor.c) && Math.abs(anchor.y-base.y)<base.em*.12)return "sup";
        // Extension fonts put the origin of a tall delimiter at its top.
        // A matching pair around a base-level fraction is a valid anchor
        // even when neither parenthesis sits on the main baseline.
        const left=({")":"(","]":"[","}":"{"})[anchor.c];
        const j=i-(sign?2:1);
        if(left && ext(anchor) && j>=2 && row[j-2].c===left && ext(row[j-2]) &&
           Math.abs(row[j-2].y-anchor.y)<base.em*.12 &&
           row[j-1].fraction && Math.abs(row[j-1].y-base.y)<base.em*.5 &&
           g.x>anchor.x && g.x-anchor.r>-.35*base.em)return "sup";
      }
      if(g.tex || ext(g) || !base || g.c==="∑")return "";
      if(raisedDigit(g.c))return "sup";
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
      const side=globalThis.FulltextMathDocument?.lane(g.c,g.em/base.em,dy/base.em)??
        (g.em<base.em*.866 && Math.abs(dy)>.091*base.em?dy>0?"sub":"sup":"");
      if(side)return side;
      // Many print systems impose a minimum script size. In a nested
      // numerator the subscript then differs by only a fraction of a point.
      const prev=row[i-1];
      // An equation with a full-width relation can use two one-em
      // glyphs even for Latin variables. Require the measured advances,
      // adjacent origins and a following operator, not just a small font.
      if(g.em<.65*base.em && /^[A-Z]$/.test(prev?.c||"") &&
         (g.wide && /^\d$/.test(g.c) || prev.face===g.face && /^[A-Z]$/.test(g.c)) &&
         Math.abs(prev.y-base.y)<.04*base.em && Math.abs(prev.em-base.em)<.05*base.em &&
         [g,prev].every(v=>Math.abs((v.r-v.x)/v.em-1)<.04) &&
         Math.abs(g.x-prev.r)<.1*base.em && /^[=+−·-]$/.test(row[i+1]?.c||"") &&
         row.some(v=>v.wide && v.c==="=") &&
         globalThis.FulltextScience?.script({c:g.c,ratio:g.em/base.em,offset:dy/base.em,
           dx:(g.x-prev.r)/base.em,attached:true,fixedAdvance:true})==="sub")return "sub";
      // CJK fonts often report a whole em for a proportional letter. A
      // half-size lowered digit with a positive advance after that letter
      // can sit inside its reported box. Use the shared attached-index
      // test only with an unambiguous letter/digit pair.
      if(g.wide && /^\d$/.test(g.c) && /^[A-Za-z]$/.test(prev?.c||"") &&
         prev.face===g.face && Math.abs(prev.em-base.em)<.05*base.em &&
         Math.abs(prev.y-base.y)<.04*base.em && g.x-prev.x>=.48*base.em &&
         g.em<base.em*.72 && dy>0 && dy<base.em*.23 &&
         globalThis.FulltextScience?.script({c:g.c,ratio:g.em/base.em,offset:dy/base.em,
           dx:Math.max(0,g.x-prev.r)/base.em,attached:true})==="sub")return "sub";
      // The centre of a tiny, outlined infinity sign may be below
      // x-height even though its lower edge meets the variable's baseline.
      if(g.c==="∞" && Number.isInteger(g.artIndex) && g.em<base.em*.68 &&
         dy>=-.04*base.em && dy<.35*base.em && /^[A-Za-zα-ω]$/.test(prev?.c||"") &&
         Math.abs(prev.y-base.y)<.1*base.em && Math.abs(g.x-prev.r)<.18*base.em)return "sub";
      if(base.em<7 && g.em<base.em*.965 && dy>base.em*.13 && dy<base.em*.34 &&
          (/^[a-zα-ω]$/.test(g.c) || /^[A-Z]$/.test(g.c) && Number.isInteger(prev?.artIndex)) &&
          /^[A-Za-zα-ω]$/.test(prev?.c||"") &&
          Math.abs(prev.y-base.y)<.09*base.em && g.x-prev.r<base.em*.22)return "sub";
      if(Math.abs(dy)>.42*base.em)return "ambiguous";
      return "";
    };
    const lanes=globalThis.FulltextMathDocument?.smallRow(row,depth)||row.map(lane);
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
      // A raised mass number *before* a charged atom has no base of
      // its own. Give it an empty TeX nucleus, never the opening bracket
      // or plus sign of an isotope ratio. A lone exponent is insufficient.
      if(side==="sup" && base && /^\d$/.test(g.c) && (!i || /^[+[(]$/.test(row[i-1].c))) {
        let j=i;
        while(j<row.length && lanes[j]==="sup" && /^\d$/.test(row[j].c))j++;
        const element=row[j],last=/^[a-z]$/.test(row[j+1]?.c||"") && !lanes[j+1]?j+1:j;
        if(j-i<=3 && !lanes[j] && /^[A-Z]$/.test(element?.c||"") &&
          Math.abs(element.x-row[j-1].r)<.38*base.em && lanes[last+1]==="sup" &&
          /^[−+-]$/.test(row[last+1].c) && row.slice(i,j).every((p,k)=>
            Math.abs(p.y-g.y)<.09*base.em && (!k || Math.abs(p.x-row[i+k-1].r)<.13*base.em)))
          terms.push({tex:"{}",c:"",sub:[],sup:[],pieces:[]});
      }
      if(side) {
        const prev=terms.at(-1);
        if(!prev || side==="ambiguous" || /^(?:=|\+|-|−|,|\/)$/.test(prev.c))return;
        prev[side].push(g);
      } else {
        const unit=g.c==="C" && row[i-1]?.c==="°";
        const tex=g.tex || g.label || (unit?"\\mathrm{C}":atom(g.c));
        if(!tex)return;
        terms.push({tex:g.accent?"\\"+g.accent+"{"+tex.trim()+"}":tex,c:g.c,sub:g.low||[],sup:g.high||[],pieces:g.pieces,branch:g.branch});
      }
    }
    if(order)for(const term of terms) {
      order.push(...term.pieces);
      for(const sub of [term.sub,term.sup])for(const g of [...sub].sort(byX))order.push(...g.pieces);
    }
    const ir=globalThis.FulltextMathDocument,children=[];
    let result="";
    for(let i=0;i<terms.length;i++) {
      const begin=i;
      let term=terms[i],s=term.tex;
      const label=terms.slice(i,i+32).map(t=>t.sub.length||t.sup.length?"#":t.c||"#").join("").match(/^[A-Za-z][a-z]{5,}/)?.[0];
      if(label && !/^(?:sinh|cosh|tanh|sin|cos|tan|exp|log|ln|lg)/.test(label)) {
        s="\\mathrm{"+label+"}";i+=label.length-1;term=terms[i];
      } else if(/^[a-z]$/.test(term.c)){
        const word=terms.slice(i,i+5).map(t=>t.c||"#").join("").match(/^(?:sinh|cosh|tanh|sin|cos|tan|exp|log|ln|lg|and)/)?.[0];
        if(term.c==="f" && terms[i+1]?.c==="o" && terms[i+2]?.c==="r" && i>0 &&
           terms[i+4]?.c==="=" && terms.slice(0,i).some(t=>t.c==="=") &&
           terms.slice(i,i+4).every(t=>!t.sub.length && !t.sup.length && t.pieces.length===1 && /^[A-Za-z]$/.test(t.c))) {
          const [f,o,r,v]=terms.slice(i,i+4).map(t=>t.pieces[0]);
          if(f.face===o.face && o.face===r.face && v.face!==r.face &&
             Math.abs(o.x-f.r)<.10*f.em && Math.abs(r.x-o.r)<.10*f.em && v.x-r.r>.14*f.em &&
             f.x-terms[i-1].pieces.at(-1)?.r>f.em*.5){s="\\quad\\text{for}\\quad ";i+=2;term=terms[i];}
        }
        if(term.c==="o" && terms[i+1]?.c==="r" && i>0 && terms[i+2] && i+3<terms.length &&
           terms[i+3].c===")" && terms.slice(0,i).some(t=>t.c==="=") &&
           terms.slice(i-1,i+3).every(t=>!t.sub.length && !t.sup.length && t.pieces.length===1 && /^[A-Za-z]$/.test(t.c))) {
          const [a,o,r,b]=terms.slice(i-1,i+3).map(t=>t.pieces[0]);
          if(o.face===r.face && a.face===b.face && a.face!==r.face && Math.abs(r.x-o.r)<.05*o.em &&
             o.x-a.r>.16*o.em && b.x-r.r>.16*o.em){s="\\quad\\text{or}\\quad ";term=terms[++i];}
        }
        if(word && terms.slice(i,i+word.length-1).every(t=>!t.sub.length&&!t.sup.length)) {
          s=word==="and"?"\\quad\\text{and}\\quad ":word==="lg"?"\\operatorname{lg} ":"\\"+word+" ";
          i+=word.length-1;
          term=terms[i];
        }
      }
      if(term.c==="<" && terms[i+1]?.c==="<"){s="\\ll ";i++;}
      if(term.c==="." && terms[i+1]?.c==="." && terms[i+2]?.c==="."){s="\\ldots ";i+=2;}
      const lower={},upper={};
      const sub=term.sub.length && (isotopeIndex(term)||script(term.sub,depth,lower));
      const sup=term.sup.length && script(term.sup,depth,upper);
      if(term.sub.length && !sub || term.sup.length && !sup)return;
      if(ir) {
        const pieces=begin===i?term.pieces:terms.slice(begin,i+1).flatMap(t=>t.pieces||[]);
        const nucleus=ir.printed(s,pieces,term.branch);
        children.push(ir.scripts(nucleus,sub&&ir.printed(sub,term.sub,lower.root),sup&&ir.printed(sup,term.sup,upper.root)));
      }else result+=s+(sub?"_{"+sub+"}":"")+(sup?"^{"+sup+"}":"");
    }
    if(ir) {
      const tree=ir.sequence(children);
      if(structure)structure.root=tree;
      if(!depth&&order)ir.bind(order,order.mathDocument?ir.sequence([order.mathDocument,tree]):tree);
      result=ir.emit(tree);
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
  // The top and bottom pieces of extensible brackets are sometimes
  // exposed as digits. Resolve a numeric array only if the two pairs
  // enclose the same complete grid. Never supply a zero in a blank cell.
  function numericMatrix(body,order){
    const sides="⎡⎣⎤⎦";
    const caps=[...sides].map(c=>body.find(g=>g.c===c));
    if(caps.some(g=>!g) || body.filter(g=>sides.includes(g.c)).length!==4)return "";
    const [a,b,c,d]=caps,em=a.em;
    if(caps.some(g=>g.face!==a.face || Math.abs(g.em-em)>.12*em) ||
       Math.abs(a.x-b.x)>.17*em || Math.abs(c.x-d.x)>.17*em ||
       Math.abs(a.y-c.y)>.21*em || Math.abs(b.y-d.y)>.21*em ||
       b.y-a.y<.85*em || c.x-a.r<1.85*em)return "";
    const head=body.filter(g=>g.r<=a.x+.05*em).sort(byX);
    if(head.length!==2 || !/^[A-Za-zΑ-ω]$/.test(head[0].c) || head[1].c!=="=" ||
       Math.abs(head[0].y-head[1].y)>.23*em || !atom(head[0].c))return "";
    const terms=body.filter(g=>g.x>=a.r-.08*em && g.r<=c.x+.08*em).sort(byY);
    if(terms.length+6!==body.length || terms.some(g=>!/^[0-9.+−-]$/.test(g.c) ||
       Math.abs(g.em-em)>.24*em))return "";
    const rows=[];
    for(const g of terms){
      if(!rows.length || g.y-rows.at(-1)[0].y>.27*em)rows.push([]);
      rows.at(-1).push(g);
    }
    if(rows.length<2 || rows.length>6 || rows[0][0].y<a.y ||
       rows.at(-1)[0].y>b.y+2*em ||
       Math.abs((rows.at(-1)[0].y+rows[0][0].y)/2-head[1].y)>.3*em)return "";
    let centers;
    const values=[],ir=globalThis.FulltextMathDocument,rowsIR=[];
    for(const [i,row] of rows.entries()){
      const dy=i && row[0].y-rows[i-1][0].y;
      if(i && (dy<em*.8 || dy>em*2.2))return "";
      const cells=[];
      for(const g of row.sort(byX)){
        const last=cells.at(-1)?.at(-1);
        if(last && g.x<last.r-.15*em)return "";
        if(!last || g.x-last.r>.47*em)cells.push([]);
        cells.at(-1).push(g);
      }
      if(cells.length<2 || cells.length>6 || centers && centers.length!==cells.length)return "";
      const axis=cells.map(cell=>(cell[0].x+cell.at(-1).r)/2);
      if(centers && axis.some((x,j)=>Math.abs(x-centers[j])>.35*em))return "";
      centers??=axis;
      const fields=cells.map(cell=>cell.map(g=>g.c).join("").replace("−","-"));
      if(fields.some(v=>!/^[-+]?\d+(?:\.\d+)?$/.test(v)))return "";
      values.push(fields.join("&"));
      if(ir)rowsIR.push(ir.row(cells.map((cell,i)=>ir.printed(fields[i],cell))));
    }
    order?.push(...head,a,b,...rows.flat(),c,d);
    if(ir) {
      const tree=ir.sequence([ir.printed(atom(head[0].c),[head[0]]),ir.printed("=",[head[1]]),
        ir.printed(null,[a,b,c,d],ir.table(rowsIR,"bmatrix"))]);
      if(order)ir.bind(order,tree);
      return ir.emit(tree);
    }
    return atom(head[0].c)+"=\\begin{bmatrix}"+values.join("\\\\")+"\\end{bmatrix}";
  }

  // Isolate one genuinely printed left bracket as a single LaTeX glyph
  // with an invisible right delimiter. Do not guess the extent of a group.
  // Require complete coverage of a numbered single row and agreement
  // between the delimiter sequence and the ordered original glyphs.
  function literalFence(line,body,order) {
    const seen=new Set(order);
    if(!line || !order || order.length!==body.length || seen.size!==body.length ||
        !body.every(g=>seen.has(g)) || /[|⎛-⎦]|\\(?:left|right|begin|end)\b/.test(line) ||
        (line.match(/=/g)||[]).length!==1 || !/^[^=]+=[^=]+$/.test(line))return;
    const printed=order.map(g=>g.c).join("").replace(/[^()[\]]/g,"");
    if(!printed || printed!==line.replace(/[^()[\]]/g,""))return;
    const stack=[],pairs={")":"(","]":"[","}":"{"};
    for(let i=0;i<line.length;i++){
      const c=line[i];
      if("([{".includes(c))stack.push(i);
      else if(pairs[c] && line[stack.pop()]!==pairs[c])return;
    }
    if(stack.length!==1 || stack[0]<=line.indexOf("="))return;
    const i=stack[0],delimiter=line[i],tail=line.slice(i+1);
    if(!"([".includes(delimiter) || !/[A-Za-z0-9α-ωΑ-Ω]/u.test(tail) ||
        /[=+*/^_-]\s*[.,;]?$/.test(tail))return;
    const latex=line.slice(0,i)+"\\left"+delimiter+"\\right."+tail;
    return {latex,reason:delimiter==="["?"source-open-square":"source-open-round"};
  }

  // Last resort for a labelled display only. Split on an observed row
  // break, parse both sides separately, and keep the same slot ledger as
  // a single-line expression. An incomplete row never gains a reading.
  function continuedRows(body,rules) {
    const ir=globalThis.FulltextMathDocument;
    if(!ir || body.length>384 || body.length<9 || rules.length>40)return;
    const signs=body.filter(g=>g.c==="=").sort(byY);
    if(!signs.length)return;
    const [a]=signs,d=a.em;
    function read(row,bars=[],open=false) {
      const order=[],tex=expression(row,bars,open,order);
      if(!tex || !order.mathDocument || !ir.placement(row,order) || /\\begin\b/.test(tex))return;
      return {tex,order,node:order.mathDocument};
    }
    // An indented plus followed by a bounded sum and a fraction on
    // the lower line cannot be a superscript on the preceding operand.
    if(signs.length===1 && rules.length && body.some(g=>g.c==="∑" && g.y>a.y+d*.7)) {
      const top=body.filter(g=>g.y<a.y+d*.32),rest=body.filter(g=>g.y>=a.y+d*.32);
      if(!top.length || !rest.length)return;
      const lead=rest.reduce((x,y)=>x.x<y.x?x:y);
      if(lead.c!=="+" || Math.abs(lead.em-d)>.12*d || lead.y-a.y<1.35*d ||
         lead.y-a.y>3*d || top.some(g=>Math.abs(g.y-a.y)>.46*d || g.ext) ||
         rest.some(g=>g.y<=a.y+d*.42) || rules.some(r=>r.y<a.y+d*.68) ||
         !rest.some(g=>g.c==="∑" && g.x>lead.x && g.x<lead.x+5*d) ||
         Math.abs(lead.x-a.x)>5*d)return;
      const first=read(top),second=read(rest,rules,true);
      if(!first?.tex.includes("=") || !second?.tex.startsWith("+") ||
         !second.tex.includes("\\sum") || !second.tex.includes("\\frac"))return;
      return {latex:first.tex+second.tex,order:[...first.order,...second.order],
        structure:ir.sequence([first.node,second.node])};
    }
    // A domain written to the right of two aligned rows shares neither
    // baseline. Prove an isolated upright "for" and a complete assignment.
    if(rules.length || signs.length<3 || signs.length>9 || !(signs.length%2))return;
    const last=signs.at(-1),middle=signs[(signs.length-1)/2];
    if(last.y-a.y<1.1*d || last.y-a.y>3.4*d || middle.x<Math.max(a.x,last.x)+2*d ||
       Math.abs(middle.y-(a.y+last.y)/2)>.23*d)return;
    const tail=body.filter(g=>Math.abs(g.y-middle.y)<.11*d && Math.abs(g.em-d)<.13*d).sort(byX);
    if(!/^for[A-Za-z]=\d{1,3}(?:,\d{1,3}){1,5}$/.test(tail.map(g=>g.c).join("")) ||
       !tail.slice(0,3).every(g=>g.face===tail[0].face) || tail[3].x-tail[2].r<.14*d)return;
    const terms=body.filter(g=>!tail.includes(g));
    if(terms.some(g=>g.r>tail[0].x-.62*d || Math.abs(g.y-middle.y)<.055*d))return;
    const top=terms.filter(g=>g.y<middle.y),bottom=terms.filter(g=>g.y>middle.y);
    const upper=top.filter(g=>g.c==="=").sort(byX),lower=bottom.filter(g=>g.c==="=").sort(byX);
    if(!upper.length || upper.length!==lower.length ||
       upper.some((g,i)=>Math.abs(g.x-lower[i].x)>.98*d ||
         Math.abs(g.y-a.y)>.1*d || Math.abs(lower[i].y-last.y)>.1*d))return;
    const first=read(top),second=read(bottom),suffix=read(tail.slice(3));
    if(!first || !second || !suffix)return;
    const tag="\\quad\\text{for}\\quad ";
    return {latex:"\\begin{aligned}"+first.tex+"\\\\"+second.tex+"\\end{aligned}"+tag+suffix.tex,
      order:[...first.order,...second.order,...tail.slice(0,3),...suffix.order],
      structure:ir.sequence([ir.table([first.node,second.node],"aligned"),ir.printed(tag,tail.slice(0,3)),suffix.node])};
  }

  function expression(body,rules,continuation=false,order,source) {
    const brace=body.find(g=>g.caseFence);
    if(brace) {
      // A physical spanning brace has already been proved continuous.
      // Every row needs its own relation. Never concatenate a numerator
      // with the preceding boundary condition.
      const rest=body.filter(g=>g!==brace);
      const rows=[];
      for(const g of rest.filter(g=>g.c==="=").sort(byY)) {
        const y=g.y-.27*g.em;
        if(!rows.length || y-rows.at(-1)>brace.em*1.25)rows.push(y);
        else if(y-rows.at(-1)>.13*brace.em)return "";
      }
      if(rows.length<3||rows.length>12||rest.some(g=>g.x<brace.r-.4))return "";
      const slot=y=>rows.slice(1).filter((v,i)=>y>(v+rows[i])/2).length;
      const lines=[],placed=[brace],rowsIR=[];
      for(const i of rows.keys()) {
        const line=rest.filter(g=>slot(my(g))===i),bars=rules.filter(q=>slot(q.y)===i);
        const orderRow=[];
        const value=expression(line,bars,false,orderRow);
        if(!value||!value.includes("=")||value.includes("\\begin"))return "";
        placed.push(...orderRow);
        if(orderRow.mathDocument)rowsIR.push(orderRow.mathDocument);
        lines.push(value);
      }
      if(placed.length!==body.length)return "";
      order?.push(...placed);
      if(rowsIR.length===lines.length&&order)
        globalThis.FulltextMathDocument.bind(order,globalThis.FulltextMathDocument.table(rowsIR,"cases"));
      return "\\begin{cases}"+lines.join("\\\\")+"\\end{cases}";
    }
    if(!body.length || body.length>384 || rules.length>40)return "";
    if(body.some(g=>fam(g.face)==="AdvP4C4E46" && /[⎡⎣⎤⎦]/.test(g.c)))
      return rules.length || continuation?"":numericMatrix(body,order);
    // An integral identity can wrap before the equals sign. Splitting
    // horizontal spans first would put the second numerator under the
    // first radical. Require two drawn integrals, a leading equality on
    // the lower line and a real gap clear of every glyph and rule.
    if(!continuation) {
      const integrals=body.filter(g=>g.c==="∫"&&Number.isInteger(g.artIndex)).sort(byY);
      const signs=body.filter(g=>g.c==="=");
      if(integrals.length===2 && signs.length===1) {
        const [a,b]=integrals,d=a.em,sign=signs[0],mid=(a.y+b.y)/2-d*.27;
        if(b.y-a.y>d*2 && b.y-a.y<d*5 && Math.abs(a.em-b.em)<d*.08 &&
           Math.abs(sign.y-b.y)<d*.17 && sign.x<b.x && sign.x>=a.x-d &&
           body.every(g=>Math.abs(my(g)-mid)>.16*d) &&
           rules.every(q=>Math.abs(q.y-mid)>.2*d)) {
          const upper=body.filter(g=>my(g)<mid),lower=body.filter(g=>my(g)>mid);
          const sub=[];
          if(upper.every(g=>g.x>=a.x-.14*d) && lower.every(g=>g.x>=sign.x-.14*d)) {
            const lhs=expression(upper,rules.filter(q=>q.y<mid),true,sub);
            const rhs=expression(lower,rules.filter(q=>q.y>mid),true,sub);
            if(lhs?.startsWith("\\int")&&rhs?.startsWith("=\\int")&&sub.length===body.length) {
              order?.push(...sub);
              if(order&&sub.mathDocument)globalThis.FulltextMathDocument.bind(order,sub.mathDocument);
              return lhs+rhs;
            }
          }
        }
      }
    }
    const op=operators(body,rules);
    if(!op || op.spans.length>40)return "";
    const relations=op.row.filter(g=>/[=≈≜≫≪≤≥∝→⇆⇌↔]/.test(g.c)).sort(byY);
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
    // A single reaction may wrap after its first product. Keep all
    // atoms in visual order. An '=' inside a reactant can be a bond.
    // Require a full-size leading plus and a separate product baseline,
    // with no rules or equation numbers between the rows.
    const arrows=relations.filter(g=>g.c==="→" || g.c==="⇌");
    if(!continuation && !op.spans.length && arrows.length===1){
      const arrow=arrows[0],d=arrow.em;
      const main=op.row.filter(g=>g.y<arrow.y+.85*d).sort(byX);
      const rest=op.row.filter(g=>g.y>=arrow.y+.85*d).sort(byX);
      const plus=rest[0];
      // A phase-labelled reaction may also wrap immediately after
      // its arrow. Require two clean rows of chemical species. A signed
      // energy in parentheses belongs to the products, not another row.
      if(plus && main.at(-1)===arrow && relations.length<=2 &&
          plus.y>arrow.y+1.1*d && plus.y<arrow.y+2.4*d &&
          plus.x>=main[0].x-d && plus.x<arrow.r && Math.abs(plus.em-d)<d*.14 &&
          main.every(g=>Math.abs(g.y-arrow.y)<.55*d) &&
          rest.every(g=>Math.abs(g.y-plus.y)<.55*d)) {
        const phase=/^(?:\d*(?:[A-Z][a-z]?\d*)+\((?:g|s|l|aq)\)\+)*\d*(?:[A-Z][a-z]?\d*)+\((?:g|s|l|aq)\)$/;
        const reactants=main.slice(0,-1).map(g=>g.c).join("");
        const products=rest.map(g=>g.c).join("").replace(/\(Δ[A-Z]=[+−-]?\d+(?:\.\d+)?k?Jmol[−-]1(?:at\d+(?:\.\d+)?K)?\)$/,"");
        if(!phase.test(reactants) || !phase.test(products))return "";
        const a=part(main,[],0,order),b=part(rest,[],0,order);
        if(!a || !b || !/\\(?:to|rightleftharpoons)$/.test(a) || !balanced(a+b))return "";
        return a+(/^[A-Za-z]/.test(b)?" ":"")+b.replace(/(\(\\Delta [A-Z]=[+-]?[\d.]+)(k?J)mol\^\{-1\}(?:at([\d.]+)K)?\)$/,
          (_,value,unit,temp)=>"\\quad"+value+"\\,\\mathrm{"+unit+"}\\,\\mathrm{mol}^{-1}"+
            (temp?"\\text{ at }"+temp+"\\,\\mathrm{K}":"")+")");
      }
      if(plus?.c==="+" && plus.y>arrow.y+1.15*d && plus.y<arrow.y+2.6*d &&
         main.length>5 && rest.length>=3 && plus.x>=main[0].x-d && plus.x<arrow.r &&
         rest.at(-1).r<main.at(-1).r+2*d && Math.abs(plus.em-d)<d*.14 &&
         main.some(g=>g.x>arrow.x && /[A-Z]/.test(g.c)) &&
         main.every(g=>Math.abs(g.y-arrow.y)<.62*d) &&
         rest.every(g=>Math.abs(g.y-plus.y)<.5*d && /^[A-Za-z0-9,+.()\[\]−-]$/.test(g.c)) &&
         rest.some(g=>/[A-Z]/.test(g.c))){
        const a=part(main,[],0,order),b=part(rest,[],0,order);
        if(!a || !b || /[=+/-]$/.test(a) || !/^\+[A-Z0-9(]/.test(b) ||
            /[=+/-]$/.test(b) || !balanced(a) || !balanced(b))return "";
        return a+b;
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
      const aligned=i>0 && line?.startsWith("=") && relations.length===cuts.length+1 &&
        Math.abs(relations[i].x-relations[i-1].x)<.6*relations[i].em &&
        /(?:=|\\approx\b)/.test(lines.at(-1)) && !/^[=+/-]/.test(line.slice(1));
      if(!line || !continuation && /^[=+/]/.test(line) && !aligned && !(productWrap && i===1 && line[0]==="+") ||
         /[=+/-]$/.test(line))return "";
      if(!balanced(line)){
        if(source && !continuation && !cuts.length)source.line=line;
        return "";
      }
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
  return {project,splitTags,crossingDelimiter,_test:{impression,expression,symbol,literalFence,rulesFor}};
})();
