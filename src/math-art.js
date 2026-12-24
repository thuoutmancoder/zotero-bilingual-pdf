/* global PDFLib */
"use strict";

// A journal may mix encoded type, drawn symbols and raster masks inside
// one expression. Group only identified, geometrically consistent pieces.
// Each group produces one semantic token and its original visible outline.
var FulltextMathArt=(()=>{

  const fmt=n=>Number(n.toFixed(5)).toString();
  function decode(paths,em) {
    if(!paths.length)return {art:[],terms:[]};
    if(!Number.isFinite(em) || em<3 || paths.length>160 || paths.some(g=>!g.pen))return;
    const used=new Set(),art=[],terms=[];
    function make(c,parts,base,size,right) {
      const x=Math.min(...parts.map(g=>g.x)),r=Math.max(...parts.map(g=>g.r));
      const t=Math.min(...parts.map(g=>g.t)),b=Math.max(...parts.map(g=>g.b));
      for(const g of parts)used.add(g);
      art.push({c,x,t,r,b,y:base,em:size,advance:(right||r)-x,parts});
      terms.push({c,x,r:right||r,y:base,em:size,ext:/[(){}|[\]]/.test(c),artIndex:art.length-1});
    }
    function root(parts,knee) {
      const {x,t}=parts[0],r=Math.max(...parts.map(g=>g.r));
      const top=Math.min(...parts.map(g=>g.t));
      if(!(knee>x && knee<r && top<=t))return false;
      make("√",parts,top,em,knee);
      terms.push({c:"\u0305",x:knee,r,y:top,em});
      return true;
    }
    for(const g of paths) {
      const {c,x,t,r,b}=g;
      if(c==="sqrt") {
        const [p,m]=g.pen;
        if(!root([g],p[10]*m[0]+m[4]))return;
      }else if(c==="start") {
        const down=paths.find(h=>h.c==="down" && Math.abs(h.t-t)<.22 && Math.abs(h.x-r)<.7);
        const up=down && paths.find(h=>h.c==="up" && Math.abs(h.b-down.b)<.22 && Math.abs(h.x-down.r)<.7);
        const cap=up && paths.find(h=>h.c==="cap" && Math.abs(h.t-up.t)<.22 && Math.abs(h.x-up.r)<.7);
        if(!cap || !root([g,down,up,cap],up.r))return;
      }else if(/^[{}]top$/.test(c)){
        // A brace has two equal curls and a separate waist that overlaps
        // their vertical stems. Never infer a brace from a lone curl.
        const low=paths.find(h=>!used.has(h) && h.c===c[0]+"bottom" &&
          Math.abs(h.x-x)<.2 && Math.abs(h.r-r)<.2 && Math.abs(h.t-b)<.35 &&
          Math.abs((h.b-h.t)-(b-t))<.35);
        if(!low)return;
        const waist=paths.find(h=>!used.has(h) && h.c===c[0]+"waist" &&
          h.t>t && h.t<b && h.b>low.t && h.b<low.b && Math.abs(h.t+h.b-b-low.t)<.5 &&
          (c[0]==="{" ? h.x<x && h.r>x && h.r<r : h.r>r && h.x<r && h.x>x));
        if(!waist)return;
        make(c[0],[g,waist,low],(t+low.b)/2+em*.26,em);
      }else if(/^[()[\]]top$/.test(c)) {
        const left=c[0]==="(" || c[0]==="[";
        const low=paths.find(h=>h.c===c[0]+"bottom" && Math.abs(h.x-x)<.24 &&
          h.t>t && h.b>b && h.t-b<em*1.2 && !used.has(h));
        if(!low)return;
        const parts=[g,low];
        if(c[0]==="("||c[0]===")") {
          const stem=paths.find(h=>h.c==="stem" && Math.abs(left?h.x-x:h.r-r)<.23 &&
            h.t>=t && h.t<=b+.18 && h.b>=low.t-.18 && h.b<low.b && !used.has(h));
          if(!stem)return;
          parts.push(stem);
        }
        make(c[0],parts,(t+low.b)/2+em*.27,em);
      }
    }
    for(const g of paths) {
      if(used.has(g))continue;
      const {c,t,b}=g;
      if(c==="dash"){
        // A short rectangular stroke also occurs in plots and fractions.
        // Only take it as subtraction between two printed Greek terms,
        // immediately after a raised prime, with both terms on one row.
        const before=paths.find(h=>/^[′″]$/.test(h.c) && g.x-h.r>-.05*em &&
          g.x-h.r<.25*em && t-h.b>.07*em && t-h.b<.38*em);
        const row=paths.filter(h=>/^[α-ω]$/.test(h.c) && h.t<t && h.b>b &&
          Math.abs((h.b+h.t-b-t)/2)<em*.21);
        if(!before || !row.some(h=>Math.abs(before.x-h.r)<em*.21) ||
            !row.some(h=>Math.abs(h.x-g.r)<em*.18))return;
        make("−",[g],(t+b)/2+em*.26,em);
      }
      else if(c==="tilde")make("\u0303",[g],b+em*.86,em);
      else if(/^[|−↑↓]$/.test(c))make(c,[g],(t+b)/2+em*.26,em);
      else if(/^[′″]$/.test(c))make(c,[g],b,em*.65);
      else if(c==="μ" || c==="ξ"){
        // The lower stroke crosses the writing baseline. Scaling the
        // offset with the letter also works for a subscript in tan δ.
        const size=Math.min(em*1.06,(b-t)/(c==="μ"?.65:.89));
        make(c,[g],b-.2*size,size);
      }else if(/^[εσνπδαλβΔτ∞]$/.test(c)){
        const full=(c==="δ"||c==="λ"||c==="Δ"||c==="β")?.72:.48;
        const size=Math.min(em*1.06,(b-t)/full);
        make(c,[g],b,size);
      }else return;
    }
    // A lone half or a one-sided delimiter cannot be replayed.
    if(used.size!==paths.length || art.filter(g=>g.c==="|").length%2)return;
    for(const [left,right] of ["()","[]","{}"])if(art.filter(g=>g.c===left).length!==
        art.filter(g=>g.c===right).length)return;
    return {terms,art};
  }

  // Rebuild a glyph in an isolated, uncoloured Type 3 font. Input is
  // restricted to numeric path commands recorded from the page renderer.
  // A dedicated Unicode map keeps drawn Greek letters selectable.
  function contour(part,g) {
    const [path,m,even]=part.pen;
    if(!Array.isArray(path) || path.length>420 || m.length!==6 || !m.every(Number.isFinite) ||
        !path.every(Number.isFinite))throw Error("Invalid contour");
    const d=1000/g.em;
    const output=[];
    let i=0,x=0,y=0;
    function xy(){
      const u=path[i++],v=path[i++];
      const X=u*m[0]+v*m[2]+m[4],Y=u*m[1]+v*m[3]+m[5];
      if(!(Math.abs(X-part.x)<400 && Math.abs(Y-part.t)<120))throw Error("Invalid point");
      return [(X-g.x)*d,(g.y-Y)*d];
    }
    while(i<path.length){
      const op=path[i++];
      if(op===4){output.push("h");continue;}
      let pts=xy();
      if(op===2)pts.push(...xy(),...xy());
      else if(op===3) {
        const [a,b]=pts,[u,v]=xy();
        pts=[(x+2*a)/3,(y+2*b)/3,(u+2*a)/3,(v+2*b)/3,u,v];
      }else if(op!==0 && op!==1)throw Error("Invalid contour operator");
      x=pts.at(-2);y=pts.at(-1);
      output.push(pts.map(fmt).join(" ")+([" m"," l"," c"," c"][op]));
    }
    output.push(even?"f*":"f");
    return output.join("\n");
  }
  function font(doc,art,cmap) {
    if(!art?.length || art.length>240)return;
    const chars={},images={},widths=[],diff=[1],box=[0,0,0,0],codes=new Map();
    for(let i=0;i<art.length;i++) {
      const g=art[i],key="g"+(i+1);
      if(!(g.em>0 && g.advance>0 && g.r>g.x && g.b>g.t && g.c.length===1))throw Error("Invalid symbol");
      const d=1000/g.em,width=g.advance*d;
      const bbox=[-1,Math.floor((g.y-g.b)*d)-1,Math.ceil((g.r-g.x)*d)+1,Math.ceil((g.y-g.t)*d)+1];
      for(let j=0;j<4;j++)box[j]=(j<2?Math.min:Math.max)(box[j],bbox[j]);
      const commands=[];
      if(g.mask) {
        const [w,h,samples]=g.mask;
        if(!Number.isInteger(w) || !Number.isInteger(h) || w<1 || h<1 || w>128 || h>320 ||
            samples?.length!==Math.ceil(w/8)*h)throw Error("Invalid mask");
        images[key]=doc.context.register(doc.context.flateStream(Uint8Array.from(samples),{
          Type:"XObject",Subtype:"Image",Width:w,Height:h,ImageMask:true,BitsPerComponent:1,Decode:[1,0]}));
        commands.push("q "+[(g.r-g.x)*d,0,0,(g.b-g.t)*d,0,(g.y-g.b)*d].map(fmt).join(" ")+
          " cm /"+key+" Do Q");
      } else for(const p of g.parts)commands.push(contour(p,g));
      const stream=[[width,0,...bbox].map(fmt).join(" ")+" d1",...commands,""].join("\n");
      chars[key]=doc.context.register(doc.context.flateStream(stream));
      widths.push(width);diff.push(key);
      codes.set((i+1).toString(16).padStart(2,"0"),g.c);
    }
    const font=doc.context.obj({Type:"Font",Subtype:"Type3",FontMatrix:[.001,0,0,.001,0,0],
      FontBBox:box,Encoding:{Type:"Encoding",Differences:diff},CharProcs:chars,Resources:{XObject:images},
      FirstChar:1,LastChar:art.length,Widths:widths,ToUnicode:cmap(doc,false,codes)});
    return doc.context.register(font);
  }
  return {decode,font};
})();
