/* global PDFLib */
"use strict";

// A journal may mix encoded type, drawn symbols and raster masks inside
// one expression. Group only identified, geometrically consistent pieces.
// Each group produces one semantic token and its original visible outline.
var FulltextMathArt=(()=>{

  const fmt=n=>Number(n.toFixed(5)).toString();
  // A glyph drawn as an unlabelled path can be read only with a contour
  // match. Work in the path's local coordinate system, independent of PDF
  // points, column placement, page rotation and the enclosing form matrix.
  const contours=new Map([
    [41,[["≤",0.81,[20,5,20,6,5,12,20,18,20,20,0,12,0,12,20,5,20,0,20,2,0,2,0,0]],["≥",0.81,[20,12,20,12,0,20,0,18,15,12,0,6,0,5,20,12,20,0,20,2,0,2,0,0]]]],
    [50,[["≪",1.59,[20,0,20,2,10,10,20,20,7,10,7,10,13,0,13,2,3,10,13,20,0,10,0,10]]]],
    [78,[["→",2.03,[20,10,14,20,13,19,16,14,15,12,0,12,0,8,15,8,16,6,13,1,14,0,20,10]]]],
    [156,[["⇆",1.14,[20,14,5,15,7,20,0,15,7,10,4,13,20,5,14,10,15,6,0,4,15,3,14,0]]]],
    [178,[["∼",2.56,[19,20,18,11,15,7,11,14,3,17,0,7,1,0,2,9,7,11,12,3,17,3,20,14]]]],
    [222,[["γ",0.7,[20,20,15,18,10,12,8,11,9,16,2,19,1,17,6,17,6,8,2,3,6,2,8,8]]]],
    [245,[["∂",0.56,[12,14,1,8,11,1,19,8,19,17,13,20,11,18,17,12,15,5,7,2,2,4,4,9]]]],
    [252,[["ρ",0.72,[5,9,7,7,14,7,20,15,17,20,7,18,0,0,4,5,7,14,14,18,18,16,16,10]]]],
    [256,[["θ",0.61,[20,13,17,20,4,16,0,3,12,1,20,13,4,3,3,9,11,3,15,17,18,13,5,14]]]],
    [262,[["∫",0.64,[18,19,19,17,20,18,13,18,8,10,5,2,2,1,2,3,2,0,8,3,12,14,17,19]]]],
    [299,[["Ω",1.04,[19,0,18,3,14,2,19,12,10,20,1,12,6,2,1,4,9,0,4,9,8,18,15,6]]]],
    [356,[["≈",1.32,[19,20,15,14,3,19,1,10,7,16,17,12,19,9,15,3,3,8,1,0,7,5,17,2]]]],
    [382,[["∞",1.83,[20,10,15,20,9,17,2,18,3,1,17,1,12,13,18,14,17,3,9,8,3,4,2,16]]]]
  ]);
  const known=n=>contours.has(n);
  const vector=q=>Array.isArray(q)||ArrayBuffer.isView(q)&&typeof q.every==="function";
  function outline(path,bounds) {
    const entries=contours.get(path?.length);
    if(!entries||!vector(bounds)||bounds.length!==4||!bounds.every(Number.isFinite)||
       !vector(path)||!path.every(Number.isFinite))return;
    const [l,b,r,t]=bounds,w=r-l,h=t-b;
    if(!(w>0&&h>0))return;
    const points=[];
    for(let i=0;i<path.length;) {
      const op=path[i++];
      if(op===4)continue;
      const step=[2,2,6,4][op];
      if(!step||i+step>path.length)return;
      i+=step;
      points.push([(path[i-2]-l)/w,(path[i-1]-b)/h]);
    }
    if(!points.length)return;
    return entries.find(([,ratio,pattern])=>Math.abs(w/h-ratio)<.055 &&
      pattern.every((x,i)=>Math.abs(points[Math.floor((i>>1)*points.length*2/pattern.length)][i%2]*20-x)<1))?.[0];
  }
  // Accept disjoint move/line pairs only. Store the pen's two diameters
  // in page units, so a nonuniformly scaled round pen stays elliptical.
  function collect(ink,path,m,clip,width,cap) {
    const wx=width*m[0],wy=width*m[3],style=["butt","round","square"].indexOf(cap);
    if(!(wx>=.05 && wy>=.05 && wx<=2.4 && wy<=2.4) || style<0 ||
        path.length%6 || path.length>96)return;
    const strokes=[];
    for(let i=0;i<path.length;i+=6){
      if(path[i]!==0 || path[i+3]!==1)return;
      const x=path[i+1]*m[0]+m[4], y=path[i+2]*m[3]+m[5];
      const r=path[i+4]*m[0]+m[4], b=path[i+5]*m[3]+m[5];
      if(!(x>=clip[0] && x<r && r<=clip[2] && r-x<=260 && Math.abs(y-b)<=72 &&
           Math.min(y,b)>=clip[1] && Math.max(y,b)<=clip[3]))return;
      strokes.push([x,y,r,b,wx,wy,style]);
    }
    const all=ink.strokes??=[];
    if(all.length+strokes.length>768){ink.penOverflow=true;all.length=0;return;}
    all.push(...strokes);
  }

  // In this family of editors a radical is a four-stroke figure. Prove
  // each join and the pen change at its downstroke. Every other stroke
  // in the display must be a possible fraction bar. The equation parser
  // then has to account for every token and every bar.
  function strokeRoots(strokes,rect,em){
    const [l,t,r,b]=rect;
    const lines=strokes.filter(([x,y,X,Y])=>X>l && x<r && Math.max(y,Y)>t-.15 && Math.min(y,Y)<b+.15);
    if(lines.length<4 || lines.length>64 || !(em>=4 && em<=40) ||
       lines.some(([x,y,X,Y])=>x<l-.2 || X>r+.2 || Math.min(y,Y)<t-.2 || Math.max(y,Y)>b+.2))return;
    const art=[],terms=[],rules=[],used=new Set();
    const adjacent=(a,z)=>Math.hypot(a[2]-z[0],a[3]-z[1])<Math.min(.7,.065*em);
    for(const start of lines){
      const [x,y,A,a,wx,wy]=start;
      if(!(y-a>.015*em && y-a<.26*em && A-x>.07*em && A-x<.5*em))continue;
      const down=lines.filter(v=>adjacent(start,v) && v[3]-v[1]>.24*em &&
        v[2]-v[0]<.55*em && v[5]>wy*1.25 && v[5]<wy*2.7);
      if(down.length!==1)return;
      const up=lines.filter(v=>adjacent(down[0],v) && v[1]-v[3]>.65*em &&
        v[2]-v[0]<.8*em && v[3]<a-.32*em && Math.abs(v[5]-wy)<.08);
      if(up.length!==1)return;
      const bars=lines.filter(v=>adjacent(up[0],v) && Math.abs(v[1]-v[3])<.05 &&
        v[2]-v[0]>em*.32 && Math.abs(v[5]-wy)<.08);
      if(bars.length!==1)return;
      const group=[start,down[0],up[0],bars[0]], [knee,top,end]=bars[0];
      if(group.some(v=>used.has(v) || v[6]!==start[6] ||
          Math.abs(v[4]/v[5]-wx/wy)>.025))return;
      for(const v of group)used.add(v);
      const left=x-wx/2;
      terms.push({c:"√",x:left,r:knee,y:top,em,artIndex:art.length},
        {c:"\u0305",x:knee,r:end,y:top,em});
      art.push({c:"√",x:left,y:top,t:top-wy/2,r:end+wx/2,b:down[0][3]+down[0][5]/2,
        em,advance:knee-left,strokes:group});
    }
    if(!art.length)return;
    for(const v of lines)if(!used.has(v)){
      const [x,y,X,Y,,w]=v;
      if(Math.abs(Y-y)>.05 || X-x<em*.38 || w>1.4)return;
      rules.push({x,r:X,y,w});
    }
    return {art,terms,rules};
  }

  // Unknown outlines have no independent glyph name to cross-check. Require
  // the path itself to justify its footprint before it can supplement an
  // index, join a fence or be replayed without a Unicode assignment.
  function boundedPen(g) {
    if(!Array.isArray(g.pen))return false;
    const [p,m]=g.pen,{x,t,r,b}=g;
    if(!Array.isArray(p)||p.length<10||p.length>512||p[0]!==0||
       !vector(m)||m.length!==6||!m.every(Number.isFinite)||!p.every(Number.isFinite)||
       !(Math.abs(m[0]*m[3]-m[1]*m[2])>1e-14)||
       ![x,t,r,b].every(Number.isFinite)||!(r>x&&b>t))return false;
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,active=false,count=0;
    for(let i=0;i<p.length;) {
      const op=p[i++];
      if(op===4) {
        if(!active||count<3)return false;
        active=false;
        continue;
      }
      const size=[2,2,6,4][op];
      if(!size||i+size>p.length||op!==0&&!active)return false;
      if(op===0) {
        if(active)return false;
        active=true;count=0;
      }
      for(let end=i+size;i<end;i+=2) {
        const X=p[i]*m[0]+p[i+1]*m[2]+m[4],Y=p[i]*m[1]+p[i+1]*m[3]+m[5];
        // Curve controls may overshoot the advertised ink; endpoints may not.
        const gap=i+2===end ? .14:Math.max(b-t,r-x);
        if(!(X>=x-gap && X<=r+gap && Y>=t-gap && Y<=b+gap))return false;
        left=Math.min(left,X);right=Math.max(right,X);
        top=Math.min(top,Y);bottom=Math.max(bottom,Y);
        count++;
      }
    }
    return !active && left<=x+.14 && right>=r-.14 && top<=t+.14 && bottom>=b-.14;
  }
  function decode(paths,em,{body=[],framed=false}={}) {
    if(!Array.isArray(paths))return;
    if(!paths.length)return {art:[],terms:[]};
    if(!Number.isFinite(em) || em<3 || paths.length>160 || paths.some(g=>!g?.pen||g.c==="?"&&!boundedPen(g)))return;
    const used=new Set(),art=[],terms=[];
    const ir=globalThis.FulltextMathDocument;
    // A small raised slash is not in the text font. A closed, consistently
    // inclined quadrilateral between two raised digits identifies a solidus.
    function solidus(g) {
      const [p,m]=g.pen,{x,t,r,b}=g;
      if(p?.length!==13 || p[0]!==0 || p[3]!==1 || p[6]!==1 || p[9]!==1 || p[12]!==4 ||
         !(b-t>em*.4 && b-t<em*1.1 && (r-x)/(b-t)>.18 && (r-x)/(b-t)<.38))return;
      const pts=[1,4,7,10].map(i=>[p[i]*m[0]+p[i+1]*m[2]+m[4],p[i]*m[1]+p[i+1]*m[3]+m[5]]);
      const top=pts.filter(v=>Math.abs(v[1]-t)<.08),bottom=pts.filter(v=>Math.abs(v[1]-b)<.08);
      if(top.length!==2 || bottom.length!==2 ||
         Math.min(...top.map(v=>v[0]))-Math.max(...bottom.map(v=>v[0]))<(r-x)*.52)return;
      const left=body.filter(p=>/^\d$/.test(p.c) && p.r<=x+.28*em && x-p.r<.25*em &&
        p.em<em*.85 && p.y>t && p.y<b);
      const right=body.filter(p=>/^\d$/.test(p.c) && Math.abs(p.x-r)<.28*em &&
        p.em<em*.85 && p.y>t && p.y<b+.13*em);
      if(left.length===1 && right.length===1 && Math.abs(left[0].em-right[0].em)<.12*em)
        return {y:(left[0].y+right[0].y)*.5,size:left[0].em};
    }
    function smallMinus(g) {
      const w=g.r-g.x,cy=(g.t+g.b)/2;
      if(!(w>.29*em&&w<.48*em&&g.b-g.t<w*.15))return;
      const flanking=side=>body.filter(p=>/^[A-Za-z0-9]$/.test(p.c) && p.em<.83*em &&
        Math.abs(p.em-w/.596)<.08*em && Math.abs(p.y-p.em*.26-cy)<.08*em &&
        Math.abs(side?p.r-g.x:p.x-g.r)<.18*em);
      const a=flanking(true),b=flanking(false);
      return a.length===1&&b.length===1&&Math.abs(a[0].y-b[0].y)<.08*em?a[0]:null;
    }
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
        // A system of equations uses one stretched left brace. Prove
        // both curls, one waist and *all* intervening stems, including
        // the joins, before permitting a one-sided delimiter.
        if(c==="{top"&&framed&&body.filter(p=>p.c==="=").length>=3) {
          const ends=paths.filter(p=>p.c==="{bottom"&&Math.abs(p.x-x)<.12&&
            Math.abs(p.r-r)<.12&&p.t>b+em*2&&Math.abs((p.b-p.t)-(b-t))<.25);
          const middle=paths.filter(p=>p.c==="{waist"&&p.x<x&&p.r>x&&p.r<r);
          if(ends.length===1&&middle.length===1) {
            const low=ends[0],mid=middle[0];
            const stems=paths.filter(p=>/^(?:\?|stem)$/.test(p.c)&&p.pen[0]?.length===16&&
              Math.abs(p.x-x)<.09&&Math.abs(p.r-mid.r)<.09&&p.t>t&&p.b<low.b&&p.b-p.t>em*.5);
            const parts=[g,...stems,mid,low].sort((u,v)=>u.t-v.t);
            if(stems.length<2||stems.length>30||Math.abs(mid.t+mid.b-t-low.b)>.25||
               parts.some((p,i)=>used.has(p)||i&&(p.t>parts[i-1].b+.08||
                 p.t<parts[i-1].b-em*.23)))return;
            make("{",parts,(t+low.b)/2,em);
            terms.at(-1).caseFence=true;
            continue;
          }
        }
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
        // Long square brackets can use the same vertical extender as
        // parentheses. Require a unique stroke attached to both ends.
        const stems=paths.filter(h=>h.c==="stem" && Math.abs(left?h.x-x:h.r-r)<.23 &&
          h.t>=t && h.t<=b+.18 && h.b>=low.t-.18 && h.b<low.b && !used.has(h));
        if(stems.length>1 || !stems.length && (c[0]==="(" || c[0]===")" || low.t>b+.2))return;
        parts.push(...stems);
        make(c[0],parts,(t+low.b)/2+em*.27,em);
      }
    }
    for(const g of paths) {
      if(used.has(g))continue;
      const {c,t,b}=g;
      const dash=/^(?:−|\?|dash)$/.test(c)&&g.pen[0]?.length===16&&smallMinus(g);
      const slash=/^[?/]$/.test(c)&&solidus(g);
      if(dash)make("−",[g],dash.y,dash.em);
      else if(slash)make("/",[g],slash.y,slash.size);
      else if(c==="dash"){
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
      else if(/^[|−↑↓≤≥≪⇆→≈∼]$/.test(c))make(c,[g],(t+b)/2+em*.26,em);
      else if(c==="∫")make(c,[g],(t+b)/2+em*.26,em);
      else if(c==="γ" || c==="ρ"){
        const size=Math.min(em*1.06,(b-t)/.685);
        make(c,[g],b-size*.215,size);
      }
      else if(/^[′″]$/.test(c))make(c,[g],b,em*.65);
      else if(c==="μ" || c==="ξ"){
        // The lower stroke crosses the writing baseline. Scaling the
        // offset with the letter also works for a subscript in tan δ.
        const size=Math.min(em*1.06,(b-t)/(c==="μ"?.65:.89));
        make(c,[g],b-.2*size,size);
      }else if(/^[εσνπδαλβΔτω∞rΩθ∂]$/.test(c)){
        const full=/^[δλΔβΩθ∂]$/.test(c)?.72:.48;
        const size=Math.min(em*1.06,(b-t)/full);
        make(c,[g],b,size);
      }else if(c==="?"&&framed && ir && g.r-g.x<em*1.7 &&
        g.b-g.t<em*2.3 && g.b>g.t && g.r>g.x) {
        // No Unicode guess for a bounded but unrecognized stroke. It owns
        // its original pen and no semantic text. Other characters remain
        // selectable. Use only under a source frame with an independent tag.
        make("\u200b",[g],b,em);
      }else return;
    }
    // A lone half or a one-sided delimiter cannot be replayed.
    if(used.size!==paths.length || art.filter(g=>g.c==="|").length%2)return;
    for(const [left,right] of ["()","[]","{}"])if(terms.filter(g=>g.c===left&&!g.caseFence).length!==
        art.filter(g=>g.c===right).length)return;
    const evidence=ir?.material(terms,"outline");
    if(evidence?.unresolved&&!framed)return;
    const result={terms,art};
    return ir?ir.bind(result,evidence):result;
  }

  // Rebuild a glyph in an isolated, uncoloured Type 3 font. Input is
  // restricted to numeric path commands recorded from the page renderer.
  // A dedicated Unicode map keeps drawn Greek letters selectable.
  function contour(part,g) {
    const [path,m,even]=part.pen;
    if(!Array.isArray(path) || path.length>512 || m.length!==6 || !m.every(Number.isFinite) ||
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
      if(g.strokes){
        if(g.c!=="√" || g.strokes.length!==4)throw Error("Invalid radical");
        for(const line of g.strokes){
          const [x,y,X,Y,wx,wy,cap]=line;
          if(line.length!==7 || !line.every(Number.isFinite) || ![0,1,2].includes(cap) ||
             !(wx>=.05 && wy>=.05 && wx<=2.4 && wy<=2.4 && x>=g.x && X<=g.r &&
               Math.min(y,Y)>=g.t-.1 && Math.max(y,Y)<=g.b+.1))throw Error("Invalid stroke");
          commands.push("q "+[wx*d,0,0,wy*d,(x-g.x)*d,(g.y-y)*d].map(fmt).join(" ")+
            " cm 1 w "+cap+" J 0 0 m "+[(X-x)/wx,(y-Y)/wy].map(fmt).join(" ")+" l S Q");
        }
      }else if(g.mask) {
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
  return {decode,font,collect,strokeRoots,outline,known};
})();
