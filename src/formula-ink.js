"use strict";

// Some journals put every expression in its own clipped form and draw the
// symbols missing from the font as paths. Reconstruct only fully accounted
// forms. The same tree supplies LaTeX and the typeset MathML in the PDF.
var FulltextFormulaInk = (() => {
  const rectInside = ([l,t,r,b],frame,pad) =>
    l>=frame[0]-pad && t>=frame[1]-pad && r<=frame[2]+pad && b<=frame[3]+pad;
  const symbols = {ε:"varepsilon",α:"alpha",ν:"nu",μ:"mu",π:"pi",λ:"lambda",δ:"delta",
    β:"beta",σ:"sigma",Δ:"Delta",Γ:"Gamma",ω:"omega",ρ:"rho",θ:"theta",γ:"gamma",η:"eta"};
  const operators = /^[=+,−/|()[\]]$/u;
  const functions = ["arctan","arcsin","arccos","tanh","cosh","sinh","sin","cos","tan","log","exp","ln"];
  const binary = /^[+=−/]$/;
  function node([c,x,t,r,b],ink) {
    return {c:c==="-"?"−":c==="µ"?"μ":c,x,t,r,b,m:(x+r)/2,y:(t+b)/2,h:b-t,ink};
  }
  function findFrame(eq,ink) {
    if(!eq.number || !ink?.frames?.length || !ink.marks || ink.overflow || !eq.lines?.length ||
       eq.lines.some(l=>!l.glyphBoxes?.length || l.ocr || l.rotation || l.tableCell))return;
    const em=eq.size, glyphs=eq.lines.flatMap(l=>l.glyphBoxes).filter(g=>String(g[0]).trim());
    if(glyphs.length<4 || glyphs.length>160 || !glyphs.some(g=>g[0]==="=") || !(em>=5 && em<=24))return;
    const rects=ink.frames.filter(f=>f[3]-f[1]<4.5*em && f[2]-f[0]>=2*em &&
      glyphs.every(g=>rectInside(g.slice(1),f,em*.18)) &&
      Math.min(...glyphs.map(g=>g[1]))-f[0]<em*1.5 && f[2]-Math.max(...glyphs.map(g=>g[3]))<em*1.5);
    if(!rects.length)return;
    const rect=rects.sort((a,b)=>(a[2]-a[0])*(a[3]-a[1])-(b[2]-b[0])*(b[3]-b[1]))[0];
    const marks=ink.marks.filter(v=>rectInside(v.slice(1),rect,.15));
    return {rect,marks,glyphs,em};
  }

  // TeX can print an entire radical with font glyphs, outside any form.
  // Pair the hook with a continuous run of overline pieces and measure
  // its end. Neither the PDF text order nor the OCR token order defines
  // where a square root stops.
  function fontRadicals(eq,ink) {
    if(!eq.number || !eq.eqRect || !ink?.roofs?.length || ink.overflow ||
       !eq.lines?.length || eq.lines.some(l=>!l.glyphBoxes?.length || l.ocr || l.rotation ||
         l.tableCell || l.bitmapRects?.length || l.ruleRects?.length))return;
    const rect=eq.nativeRect || eq.eqRect, [l,t,r,b]=rect;
    const sizes=eq.lines.map(v=>v.size||eq.size).sort((a,b)=>a-b);
    const em=sizes[Math.floor(sizes.length/2)];
    if(!(em>=5 && em<=24) || b-t>em*3.1)return;
    const raw=eq.lines.flatMap(v=>v.glyphBoxes).filter(g=>String(g[0]).trim());
    const hooks=raw.filter(g=>g[0]==="√").sort((a,b)=>a[1]-b[1]);
    if(!hooks.length || hooks.length>8 || raw.length>160 ||
       raw.filter(g=>g[0]==="=").length!==1)return;
    const glyphs=raw.filter(g=>!/^[√\u0305\u203e\u00af]$/u.test(g[0]));
    if(glyphs.some(g=>!rectInside(g.slice(1),rect,.2)) ||
       ink.marks?.some(([,x,y,X,Y])=>x<r && X>l && y<b && Y>t))return;
    const pieces=ink.roofs.filter(([x,y,X])=>x>=l-.3 && X<=r+.3*em && y>=t && y<=b)
      .sort((a,b)=>a[0]-b[0]);
    const used=new Set(), marks=[];
    for(const [,x,y,X,Y] of hooks) {
      const run=pieces.filter(p=>!used.has(p) && p[0]>=X-em*.12 && p[1]>=y && p[1]<=Y+.15);
      if(!run.length || Math.abs(run[0][0]-X)>.12*em)return;
      let end=X;
      for(const p of run) {
        if(p[0]>end+.045*em || Math.abs(p[1]-run[0][1])>.06*em)break;
        if(!(p[2]>p[0]) || p[2]-p[0]>em*1.5)return;
        end=Math.max(end,p[2]);
        used.add(p);
      }
      // Reject a boundary that slices a letter or leaves a piece unowned.
      const inside=glyphs.filter(g=>g[1]>=X-.1*em && (g[1]+g[3])/2<=end+.12);
      if(!inside.length || !inside.some(g=>g[4]-g[2]>.78*em) ||
          Math.abs(Math.max(...inside.map(g=>g[3]))-end)>.34*em ||
          glyphs.some(g=>g[1]<end-em*.09 && g[3]>end+em*.09))return;
      marks.push(["sqrt",x,y,end,Math.max(...inside.map(g=>g[4]))]);
    }
    if(used.size!==pieces.length)return;
    // Missing operators often show up as a gap of one em in a PDF
    // subset. Never silently close that gap.
    let right=l;
    for(const g of [...glyphs,...hooks].sort((a,b)=>a[1]-b[1])){
      if(g[1]-right>em*.77)return;
      right=Math.max(right,g[3]);
    }
    return {rect,glyphs,marks,em,fontRadicals:true};
  }

  // Split on the actual horizontal rule, not on the order of the drawing
  // instructions. The PDF can emit every denominator and all indices last.
  function row(items,em,depth=0) {
    if(!items.length || depth>7)return;
    const terms=[];
    const rest=items.slice().sort((a,b)=>a.x-b.x || b.r-a.r);
    while(rest.length) {
      const it=rest.shift();
      if(it.c==="frac" || it.c==="sqrt") {
        let n=0;
        while(n<rest.length && rest[n].m<=it.r+.12)n++;
        const group=rest.splice(0,n);
        if(!group.length || group.some(g=>g.r>it.r+em*.24))return;
        if(it.c==="frac"){
          const upper=group.filter(g=>g.y<it.y), lower=group.filter(g=>g.y>=it.y);
          if(upper.some(g=>g.y>it.y-em*.18) || lower.some(g=>g.y<it.y+em*.18))return;
          it.num=row(upper,em,depth+1);it.den=row(lower,em,depth+1);
          if(!it.num||!it.den)return;
        }else{
          // The inner overbar can extend over the following plus sign.
          // A dangling operator has to belong to its parent expression.
          if(binary.test(group.at(-1).c) && rest.length && group.at(-1).r>it.r-em*.35)
            rest.unshift(group.pop());
          if(group.some(g=>g.y<it.t || g.y>it.b+em*.16))return;
          it.rad=row(group,em,depth+1);
          if(!it.rad)return;
        }
      }
      terms.push(it);
    }
    const full=terms.filter(g=>!g.ink && g.h>=em*.80);
    if(!full.length)return;
    const axis=full.map(g=>g.y).sort((a,b)=>a-b)[Math.floor(full.length/2)];
    if(full.some(g=>Math.abs(g.y-axis)>em*.20))return;
    const out=[];
    for(const it of terms){
      const dy=(it.y-axis)/em;
      if(it.ink && (it.c==="′" || it.c==="″")){
        if(!out.length || !/^[A-Za-zα-ωΑ-Ω]$/.test(out.at(-1).c) ||
            out.at(-1).sup || dy>-.08)return;
        out.at(-1).sup=it.c==="′"?"′":"″";
        continue;
      }
      if((!it.ink && it.h<em*.80) || (it.ink && it.c==="−" && it.r-it.x<em*.50 && dy<-.16)){
        if(!out.length || Math.abs(dy)<.11 || Math.abs(dy)>.68 || /[=+−/(]/.test(out.at(-1).c))return;
        const key=dy>0?"sub":"sup", a=out.at(-1);
        if(!/^[A-Za-z0-9/−]$/.test(it.c) || a[key]?.includes("′") || a[key]?.includes("″"))return;
        a[key]=(a[key]||"")+it.c;
      }else{
        if(it.ink && !it.rad && !it.num && Math.abs(dy)>.28)return;
        out.push(it);
      }
    }
    if(!out.length || binary.test(out.at(-1).c) || /^[=+/]$/.test(out[0].c))return;
    const stack=[];
    for(const it of out) {
      if(it.c==="("||it.c==="[")stack.push(it.c);
      if(it.c===")" && stack.pop()!=="(" || it.c==="]" && stack.pop()!=="[")return;
      if((it.sub && /[−/]$/.test(it.sub)) || (it.sup && /[−/]$/.test(it.sup)))return;
      if(it.sub && (it.sup==="′" || it.sup==="″"))return;
    }
    if(stack.length || out.filter(it=>it.c==="|").length%2)return;
    for(let i=0;i<out.length;i++){
      const fn=functions.find(f=>i+f.length<=out.length && [...f].every((c,k)=>
        out[i+k].c===c && (k===f.length-1 || !out[i+k].sup && !out[i+k].sub)));
      if(!fn)continue;
      const last=out[i+fn.length-1];
      out.splice(i,fn.length,{c:fn,fn:true,sub:last.sub,sup:last.sup});
    }
    return out;
  }

  // The alphabet is restricted at input. Do not put arbitrary strings
  // from an OCR service or a PDF in the MathML markup.
  function format(terms,printed=false,level=0,small=false) {
    let tex="",xml="";
    const index=s=>'<mtext><span class="eq-index">'+s+'</span></mtext>';
    const bars=terms.flatMap((t,i)=>t.c==="|"?[i]:[]);
    const tallBars=bars.length===2 && terms.slice(bars[0]+1,bars[1]).some(t=>t.num);
    let leftBar=true;
    for(const t of terms){
      const c=t.c;
      let a,b;
      if(t.num){
        const n=format(t.num,printed,level+1,printed && level>0);
        const d=format(t.den,printed,level+1,printed && level>0);
        a="\\frac{"+n.tex+"}{"+d.tex+"}";
        // Give the vinculum in a denominator its own clearance from the
        // fraction bar, even when both are less than one screen pixel.
        const den=t.den.some(g=>g.rad)?'<mpadded height="+0.13em">'+d.xml+'</mpadded>':d.xml;
        b="<mfrac>"+n.xml+den+"</mfrac>";
      }else if(t.rad){
        const rad=format(t.rad,printed,level);
        a="\\sqrt{"+rad.tex+"}";
        // Gecko maps stretched radical/bar variants to U+FFFD on PDF
        // export. Regular text retains Unicode when the formula is copied.
        const height=t.rad.some(g=>g.rad)?"outer":t.rad.some(g=>g.sup)?"tall":t.rad.some(g=>g.sub)?"lower":"short";
        const body=height==="outer"?'<mpadded height="+0.09em">'+rad.xml+'</mpadded>':rad.xml;
        b='<mrow><mtext><span class="eq-root '+height+'">√</span></mtext><mrow class="eq-over">'+body+'</mrow></mrow>';
      }else if(c==="′" || c==="″"){
        a=c==="′"?"\\prime":"\\prime\\prime";b='<mtext>'+c+'</mtext>';
      }else if(t.fn && c==="Log"){
        a="\\operatorname{Log}";b='<mi mathvariant="normal">Log</mi>';
      }else if(t.unit){
        a="\\,\\mathrm{"+c+"}";b='<mspace width=".17em"/><mtext>'+c+'</mtext>';
      }else if(t.fn){
        a="\\"+c+" ";b='<mi mathvariant="normal">'+c+'</mi>';
      }else if(c==="|"){
        a=tallBars?(leftBar?"\\left|":"\\right|"):"|";
        leftBar=!leftBar;
        b=tallBars?'<mtext><span class="eq-fence">|</span></mtext>':'<mtext>|</mtext>';
      }else if(operators.test(c)){
        a=c==="−"?"-":c;
        b='<mo stretchy="false">'+c+'</mo>';
      }else{
        a=symbols[c]?"\\"+symbols[c]+" ":c;
        b=/^[0-9.]$/.test(c)?"<mn>"+c+"</mn>":'<mi mathvariant="normal">'+c+'</mi>';
      }
      if(printed && !t.num && !t.rad && !t.unit) {
        // Gecko's script-style math glyph variants may look right but
        // have no Unicode mapping in print output. Use actual text for
        // these leaves while keeping MathML positioning and rule layout.
        const fence=t.fence;
        if(small || level>1 || fence || /^[′″]$/.test(c))
          b='<mtext><span'+(fence?' class="eq-tall"':'')+'>'+c+'</span></mtext>';
        // A subscript must have exactly one base node, including any
        // function spacing. Extra siblings displace Log's base index.
        if(t.fn)b='<mrow><mspace width=".1em"/><mtext>'+c+'</mtext><mspace width=".08em"/></mrow>';
      }
      if(Array.isArray(t.sub)||Array.isArray(t.sup)) {
        const tag=t.sub && t.sup?"msubsup":t.sub?"msub":"msup";
        let children="";
        for(const [sign,seq] of [["_",t.sub],["^",t.sup]])if(seq) {
          const part=format(seq,true,level+1,true);
          a+=sign+"{"+part.tex+"}";
          children+=part.xml;
        }
        b="<"+tag+">"+b+children+"</"+tag+">";
      }else if(t.sup==="′"||t.sup==="″") {
        a+=t.sup==="″"?"^{\\prime\\prime}":"^{\\prime}";
        b+='<mtext>'+t.sup+'</mtext>';
      }else if(t.sub || t.sup) {
        const tag=t.sub && t.sup?"msubsup":t.sub?"msub":"msup";
        if(t.sub)a+="_{"+t.sub.replace(/−/g,"-")+"}";
        if(t.sup)a+="^{"+t.sup.replace(/−/g,"-")+"}";
        b="<"+tag+">"+b+(t.sub?index(t.sub):"")+(t.sup?index(t.sup):"")+"</"+tag+">";
      }
      tex+=a;xml+=b;
    }
    return {tex:tex.replace(/ (?=[^A-Za-z]|$)/g,""),xml:(small?'<mrow class="eq-small">':"<mrow>")+xml+"</mrow>"};
  }

  function read(eq,ink) {
    const form=fontRadicals(eq,ink) || findFrame(eq,ink);
    if(!form)return;
    const {rect,marks,glyphs,em}=form;
    if(marks.length>128 || marks.some(g=>g[0]==="?") ||
       glyphs.some(g=>typeof g[0]!=="string" || g[0].length!==1))return {rect};
    // Another recognizer may have seen a symbol for which the PDF did
    // not supply a supported drawing operation. Avoid a lossy overwrite.
    const hints=String(eq.ppLatex||"");
    if((hints.match(/\\sqrt\b/g)||[]).length>marks.filter(g=>g[0]==="sqrt").length ||
       (hints.match(/\\[cdt]?frac\b/g)||[]).length>marks.filter(g=>g[0]==="frac").length+
         (form.fontRadicals?glyphs.filter(g=>g[0]==="/").length:0))return {rect};
    const all=glyphs.map(g=>node(g,false)).concat(marks.map(g=>node(g,true)));
    if(all.some(({c})=>!Object.hasOwn(symbols,c) && !operators.test(c) && !/^(?:[A-Za-z0-9.′″]|sqrt|frac)$/.test(c)))return {rect};
    if(/\\pi\b/.test(hints) && !all.some(t=>t.c==="π"))return {rect};
    const tree=row(all,em);
    if(!tree || !tree.some(t=>t.c==="="))return {rect};
    return typeset(tree,{rect},false);
  }
  function typeset(tree,box,printed) {
    const ir=globalThis.FulltextMathDocument;
    const doc=ir?.terms(tree,printed?"baseline":"geometry");
    if(doc?.unresolved)return;
    const {tex,xml}=format(doc?ir.operands(doc):tree,printed);
    const result={...box,latex:tex,math:'<math xmlns="http://www.w3.org/1998/Math/MathML" display="inline" displaystyle="true">'+xml+'</math>'};
    return doc?ir.bind(result,doc):result;
  }
  // A PDF can paint a numerator after the next equation's number, or
  // paint the two indices at identical x positions. Work in physical
  // coordinates, partition by bars first and infer a baseline per row.
  const centerIn=(x,y,r,p=.15)=>x>=r[0]-p && x<=r[2]+p && y>=r[1]-p && y<=r[3]+p;
  function printNode([ch,x,base,r,em]) {
    const c=ch==="'"?"′":ch==="µ"?"μ":ch==="-"?"−":ch;
    return {c,x,r,m:(x+r)/2,base,em,y:base-em*.3};
  }
  function strokeNodes(marks,em) {
    const out=[], parts=marks.filter(([c])=>/^[\[\]](?:top|bottom)$/.test(c));
    for(const [c,x,t,r,b] of marks) {
      if(c==="?")return;
      if(c.endsWith("top")) {
        const halves=parts.filter(([s,l,u,v,d])=>s===c[0]+"bottom" &&
          Math.abs(l-x)+Math.abs(r-v)<em*.06 && u>t && u<=b+.12 && d>b &&
          Math.abs((b-t)-(d-u))<em*.14);
        if(halves.length!==1)return;
        parts.splice(parts.indexOf(halves[0]),1);
        out.push({...node([c[0],x,t,r,halves[0][4]],true),fence:true});
      }else if(!c.endsWith("bottom")){
        const it=node([c,x,t,r,b],true);
        // Greek letters with and without ascenders have different
        // x-heights. Their bottom edges share the text baseline.
        if(/[δεπ]/.test(c)) {
          it.em=it.h/(c==="δ"?.72:.49);
          it.base=b-.06;
        }
        out.push(it);
      }
    }
    if(parts.some(([c])=>c.endsWith("bottom")))return;
    return out;
  }

  function baselineRow(items,depth=0) {
    if(depth>7 || !items.length)return;
    const rest=items.slice(),groups=[];
    // Consume the longest horizontal rule first. A nested fraction or
    // a radical is a child of this rule, even if it starts at the same x.
    const bars=items.filter(g=>g.c==="frac"||g.c==="sqrt")
      .sort((a,b)=>(b.r-b.x)-(a.r-a.x));
    for(const bar of bars) {
      if(!rest.includes(bar))continue;
      const group=[];
      for(let i=rest.length-1;i>=0;i--) {
        const it=rest[i];
        if(it===bar)rest.splice(i,1);
        else if(it.m>=bar.x-.1 && it.m<=bar.r+.1) {
          if(it.x<bar.x-.9 || it.r>bar.r+.9)return;
          group.push(...rest.splice(i,1));
        }
      }
      if(bar.c==="frac") {
        if(group.some(it=>Math.abs(it.y-bar.y)<.45))return;
        bar.num=baselineRow(group.filter(it=>it.y<bar.y),depth+1);
        bar.den=baselineRow(group.filter(it=>it.y>bar.y),depth+1);
        if(!bar.num || !bar.den)return;
      }else{
        if(group.some(it=>it.y<bar.t || it.y>bar.b))return;
        bar.rad=baselineRow(group,depth+1);
        if(!bar.rad)return;
      }
      groups.push(bar);
    }
    const terms=rest.concat(groups).sort((a,b)=>a.x-b.x||a.y-b.y);
    const letters=terms.filter(g=>g.em && !/^[()[\]′″]$/.test(g.c));
    if(!letters.length)return;
    const max=Math.max(...letters.map(g=>g.em));
    const large=letters.filter(g=>g.em>=max*.79).sort((a,b)=>a.base-b.base);
    const axis=large[Math.floor((large.length-1)/2)].base;
    const em=large.filter(g=>Math.abs(g.base-axis)<max*.07)
      .sort((a,b)=>a.em-b.em)[0].em;
    const out=[];
    let right=-Infinity;
    for(const it of terms){
      const dy=(it.base-axis)/em, prime=it.c==="′"||it.c==="″";
      // A hole as wide as a missing operator must not silently turn a
      // sum into a product. Nested rows and fractions have their own gaps.
      if(it.x>right+em*.78 && out.length)return;
      right=Math.max(it.r,right);
      if(prime || (it.em<em*.97 && Math.abs(dy)>.095)) {
        const prev=out.at(-1);
        if(!prev || /^[=+−/(,;\[]$/.test(prev.c) || Math.abs(dy)>.95 || prime && dy>=0)return;
        (prev[dy>0?"lower":"upper"]??=[]).push(it);
      }else{
        if(it.em>em*1.35 && /^[()[\]]$/.test(it.c))it.fence=true;
        if(it.em && Math.abs(dy)>.15 && !it.fence)return;
        if(it.ink && !it.em && Math.abs(it.y-axis+em*.26)>em*.25)return;
        out.push(it);
      }
    }
    if(!out.length || binary.test(out.at(-1).c) || /^[=+/]$/.test(out[0].c))return;
    const stack=[];
    for(const it of out) {
      if(it.c==="(" || it.c==="[")stack.push(it.c);
      if(it.c===")" && stack.pop()!=="(" || it.c==="]" && stack.pop()!=="[")return;
      if(it.lower && it.upper && Math.abs(it.lower[0].x-it.upper[0].x)>em*.45)return;
      for(const [key,side] of [["sub",it.lower],["sup",it.upper]])if(side) {
        if(side.length===1 && /^[′″]$/.test(side[0].c))it[key]=side;
        else {
          it[key]=baselineRow(side,depth+1);
          if(!it[key])return;
        }
      }
    }
    if(stack.length || out.filter(it=>it.c==="|").length%2 ||
       out.some((g,i)=>binary.test(g.c) && binary.test(out[i+1]?.c)))return;
    for(let i=0;i<out.length;i++) {
      const word=[...functions,"Log","dB"].find(f=>[...f].every((c,k)=>
        out[i+k]?.c===c && (k===f.length-1 || !out[i+k].sub && !out[i+k].sup)));
      if(!word || word==="dB" && !out.slice(i+2).every(g=>/^[.;,]$/.test(g.c)))continue;
      const last=out[i+word.length-1];
      out.splice(i,word.length,{c:word,unit:word==="dB",fn:word!=="dB",sub:last.sub,sup:last.sup});
    }
    return out;
  }

  // Reconnect a run of tiny bitmap glyphs with the few characters that
  // survived in the text layer. Never extrapolate a missing glyph from
  // the equation number, the subject of the article or a nearby formula.
  function bitmapRow(ink,rect,tag,em) {
    let [l,t,r,b]=rect;
    const near=ink.bitmaps.filter(([,x,y,X,Y])=>X<=tag[0] && Y>=t && y<=b && Y-y<1.6*em);
    if(near.length<4 || near.length>160)return;
    let more=true;
    while(more) {
      more=false;
      for(const [,x,,X] of near)if(x<r+.45*em && X>l-.45*em && (x<l || X>r)) {
        l=Math.min(l,x);r=Math.max(r,X);more=true;
      }
    }
    const bits=near.filter(([,x,,X])=>x>=l && X<=r);
    if(!bits.some(([c])=>c==="=") || bits.some(([c])=>c==="?"))return;
    const text=ink.print.filter(([,x,y,X])=>centerIn((x+X)/2,y,[l,t,r,b])).map(printNode);
    if(!text.length || text.some(g=>Math.abs(g.base-text[0].base)>.1*em))return;
    const base=text[0].base;
    for(const [c,x,y,X,Y] of bits) {
      const script=/^\d$/.test(c) && Y-y<em*.56 && Math.abs(Y-base)>.14*em;
      if(!script && c!=="g" && c!=="|" && Math.abs(Y-base)>em*.24)return;
      text.push(printNode([c,x,script?Y:base,X,script?em*.7:em]));
      t=Math.min(t,y); b=Math.max(b,Y);
    }
    text.sort((a,b)=>a.x-b.x);
    if(text.some((g,i)=>i && (g.x<text[i-1].r-.12*em || g.x>text[i-1].r+.41*em)))return;
    return {rect:[l,t,r,b],text};
  }

  function recover(eq,ink) {
    if(!ink?.print?.length || !Array.isArray(ink.frames) || !Array.isArray(ink.marks) ||
       ink.overflow || ink.printOverflow || !eq.number ||
       !eq.numberRect || !eq.eqRect || !eq.lines.length ||
       eq.lines.some(l=>l.ocr || l.rotation || l.tableCell))return;
    const tag=eq.numberRect, mid=(tag[1]+tag[3])/2;
    let rect=eq.eqRect.slice(),em=eq.size;
    if(!(em>=5 && em<=24))return;
    const frames=ink.frames.filter(f=>f[1]<=mid && f[3]>=mid-em*1.6 &&
      f[2]<=tag[2]+em*.25 && f[3]-f[1]<5*em && f[2]-f[0]>2*em &&
      f[0]<rect[2] && f[2]>rect[0] && f[1]<rect[3] && f[3]>rect[1] &&
      ink.marks.some(g=>g[0]==="frac" && rectInside(g.slice(1),f,.2)));
    if(frames.length>1)return;
    if(frames.length)rect=frames[0].slice();
    const bits=!frames.length && ink.bitmaps?.length && bitmapRow(ink,rect,tag,em);
    if(bits)rect=bits.rect;
    const text=bits?bits.text:ink.print.filter(([,x,y,r,h])=>
      centerIn((x+r)/2,y-h*.3,rect) && !centerIn((x+r)/2,y-h*.3,tag)).map(printNode);
    if(text.length<4 || text.length>180)return;
    const anchor=text.find(g=>g.c==="=");
    if(!anchor || anchor.em<5 || anchor.em>24)return;
    em=anchor.em;
    const marks=ink.marks.filter(([,x,y,r,b])=>centerIn((x+r)/2,(y+b)/2,rect));
    if(marks.length>128 || marks.some(m=>!rectInside(m.slice(1),rect,.55)))return;
    if(!bits && !frames.length) {
      // In an unframed display demand a pair of superposed indices plus
      // a fraction or a second level of chemical indices.
      if(!text.some(a=>a.em<.83*em && a.base<anchor.base-em*.2 && text.some(b=>
        b.em<.83*em && b.base>anchor.base+em*.1 && Math.abs(a.x-b.x)<em*.1)))return;
      if(!marks.some(([c])=>c==="frac") && !text.some(g=>g.em<em*.6))return;
    }
    const strokes=strokeNodes(marks,em);
    if(!strokes)return;
    const all=text.concat(strokes);
    if(all.some(({c})=>!Object.hasOwn(symbols,c) && !operators.test(c) &&
         !/^(?:[A-Za-z0-9.;′″]|sqrt|frac)$/.test(c)))return;
    const tree=baselineRow(all);
    if(!tree || !tree.some(g=>g.c==="=") || tree.some(g=>g.c==="=" && (g.sub || g.sup)))return;
    if(/[A-Za-z]{5,}/.test(tree.map(g=>g.c.length===1?g.c:" ").join("")))return;
    rect[0]=Math.min(rect[0],...text.map(g=>g.x));
    rect[2]=Math.max(rect[2],...text.map(g=>g.r));
    return typeset(tree,{rect,em},true);
  }

  return {read,recover};
})();
