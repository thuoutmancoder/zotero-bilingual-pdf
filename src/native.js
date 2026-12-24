/* global PDFLib, FulltextText, PDFLayout, FulltextMathArt, FulltextTableArt */
"use strict";

// Keep bibliographic text and grid contents selectable in an overlay PDF.
// Only use codes reported by the PDF renderer, and the same font object in
// the source PDF. Never copy a whole clipped page (it leaks the original
// body text into search, selection and copy/paste).
var FulltextNative = (() => {
  const plain = t => FulltextText.plain(t).normalize("NFKC").replace(/[\s\u00ad\u200b-\u200f]/gu,"");
  const hasSubsetTag = s => /^(?:[A-Z]{6}\+|[A-Z][a-z]{5}[A-Z][a-z]{5})/.test(s || "");
  const cleanName = s => String(s || "").replace(/[ _,-]/g,"");
  const stripSubset = s => String(s || "").replace(/^[A-Z]{6}\+/,"").replace(/^(?:[A-Z][a-z]{5})+(?=[A-Z])/,"");
  function faceMap(source) {
    const map=new Map(), keys=new Map();
    const name=PDFLib.PDFName.of;
    const fonts=source.node.Resources()?.lookup(name("Font"));
    if (!(fonts instanceof PDFLib.PDFDict)) return map;
    for(const [key,ref] of fonts.entries()){
      const dict=fonts.lookup(key);
      if(!(dict instanceof PDFLib.PDFDict))continue;
      const face=dict.lookup(name("BaseFont"))?.decodeText?.();
      const type=String(dict.get(name("Subtype")));
      if(!face || !/^(?:\/TrueType|\/Type1|\/Type0|\/MMType1)$/.test(type))continue;
      const wide=type==="/Type0";
      if(wide && String(dict.get(name("Encoding")))!=="/Identity-H")continue;
      const item={ref,wide};
      const ids=new Set([face,cleanName(face)]);
      for(const id of ids) {
        if(keys.has(id)&&keys.get(id)!==String(ref))map.set(id,null);
        else {keys.set(id,String(ref));map.set(id,item);}
      }
      // Subset fonts carry custom glyph encodings; never allow an unprefixed
      // family lookup (or a different subset prefix from a Form XObject) to
      // collide with this font's Ref.
      if(hasSubsetTag(face)) {
        const bare=cleanName(stripSubset(face));
        keys.set(bare,"__subset__");
        map.set(bare,null);
      }
    }
    return map;
  }
  function resolveFace(faces,fontName) {
    if(!faces || !fontName)return null;
    const exact=faces.get(fontName);
    if(exact)return exact;
    const cleaned=faces.get(cleanName(fontName));
    if(cleaned)return cleaned;
    return null;
  }
  // Only resolve an embedded form's font if its entire subset name is
  // unique on this page. A bare family name is not an encoding.
  function formFaces(source,variants) {
    const name=PDFLib.PDFName.of, seen=new Set(), byName=new Map();
    function visit(res,depth) {
      if(!res || seen.has(res))return;
      if(depth>10 || seen.size>128)throw Error("Complex form resources");
      seen.add(res);
      for(const [key,ref] of res.lookup(name("Font"))?.entries()||[]){
        const dict=res.lookup(name("Font")).lookup(key);
        const font=dict.lookup(name("BaseFont"))?.decodeText?.();
        if(!font || !hasSubsetTag(font))continue;
        const type=String(dict.get(name("Subtype")));
        const wide=type==="/Type0";
        const ok=ref instanceof PDFLib.PDFRef && /^(?:\/TrueType|\/Type1|\/Type0|\/MMType1)$/.test(type) &&
          (!wide || String(dict.get(name("Encoding")))==="/Identity-H");
        // For an Identity-H parent the renderer can report the exact
        // descendant name, including additional independent subset tags.
        // This is a dictionary relationship, never a family-name guess.
        const names=new Set([font]);
        if(wide && ok){
          const child=dict.lookup(name("DescendantFonts"));
          const alias=child?.size?.()===1 && child.lookup(0)?.lookup(name("BaseFont"))?.decodeText?.();
          if(alias && hasSubsetTag(alias))names.add(alias);
        }
        for(const id of names){
          if(variants && ok){
            if(!variants.has(id))variants.set(id,new Map());
            variants.get(id).set(String(ref),ref);
          }
          if(!ok || (byName.has(id) && String(byName.get(id)?.ref)!==String(ref)))byName.set(id,null);
          else byName.set(id,{ref,wide});
        }
      }
      const objects=res.lookup(name("XObject"));
      for(const key of objects?.keys()||[]){
        const dict=objects.lookup(key)?.dict;
        if(String(dict?.get(name("Subtype")))==="/Form")visit(dict.lookup(name("Resources")),depth+1);
      }
    }
    try {visit(source.node.Resources(),0);} catch {byName.clear();}
    return byName;
  }
  const fmt=n=>Number(n.toFixed(5)).toString();
  // A recovered PDF text layer needs its own ToUnicode mapping. Mutating
  // a shared font would also change copying from the original or a second
  // document. Only assign a clone to a verified set of single-byte glyphs.
  const unicodeFonts=new WeakMap();
  function copyableFont(doc,face,used) {
    if(face.wide || !used.size || typeof PDFLayout==="undefined")return face.ref;
    try {
      const src=doc.context.lookup(face.ref);
      if(!(src instanceof PDFLib.PDFDict))return face.ref;
      if(!unicodeFonts.has(src)){
        const map=PDFLayout.subsetUnicode(src);
        unicodeFonts.set(src,map?{map}:null);
      }
      const entry=unicodeFonts.get(src);
      if(!entry || [...used].some(code=>!entry.map.has(code)))return face.ref;
      if(entry.ref)return entry.ref;
      const hex=(v,n)=>"<"+v.toString(16).padStart(n,"0")+">";
      const cmap=["/CIDInit /ProcSet findresource begin","12 dict begin","begincmap",
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
        "/CMapName /BilingualSymbols def","/CMapType 2 def",
        "1 begincodespacerange","<00> <ff>","endcodespacerange",entry.map.size+" beginbfchar",
        ...Array.from(entry.map,([code,ch])=>hex(code,2)+" "+hex(ch.charCodeAt(0),4)),
        "endbfchar","endcmap","CMapName currentdict /CMap defineresource pop","end","end",""];
      const font=src.clone(doc.context);
      font.set(PDFLib.PDFName.of("ToUnicode"),doc.context.register(doc.context.flateStream(cmap.join("\n"))));
      return entry.ref=doc.context.register(font);
    }catch{return face.ref;}
  }

  // Each equation is committed atomically. Resolve every original font
  // and character code before the background is changed. The glyphs
  // never depend on platform fonts or the browser's synthetic italics.
  const hexText=s=>Array.from(s.split(""),c=>c.charCodeAt(0).toString(16).padStart(4,"0")).join("");
  function characterMap(doc,wide,map) {
    const entries=Array.from(map,([slot,ch])=>"<"+slot+"> <"+hexText(ch)+">");
    const lines=["/CIDInit /ProcSet findresource begin","12 dict begin","begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /BilingualEquation def","/CMapType 2 def","1 begincodespacerange",
      wide?"<0000> <ffff>":"<00> <ff>","endcodespacerange"];
    for(let i=0;i<entries.length;i+=100) {
      const run=entries.slice(i,i+100);
      lines.push(run.length+" beginbfchar",...run,"endbfchar");
    }
    lines.push("endcmap","CMapName currentdict /CMap defineresource pop","end","end","");
    return doc.context.register(doc.context.flateStream(lines.join("\n")));
  }
  function mappedFace(doc,face,map) {
    const source=doc.context.lookup(face.ref);
    if(!(source instanceof PDFLib.PDFDict))throw Error("Missing equation subset");
    const clone=source.clone(doc.context);
    clone.set(PDFLib.PDFName.of("ToUnicode"),characterMap(doc,face.wide,map));
    return doc.context.register(clone);
  }
  // Some files reference one subset with several encodings. Never
  // choose one by name alone. A slot is interchangeable only when every
  // candidate uses the same font program, width and unmodified WinAnsi
  // assignment for this particular ASCII character.
  function sharedSlot(doc,variants,g) {
    if(!variants || variants.size<2 || variants.size>12 || g.code<33 ||
       g.code>126 || g.code!==g.c.charCodeAt(0))return;
    const name=PDFLib.PDFName.of;
    let first,descriptor;
    try{
      for(const ref of variants.values()) {
        const d=doc.context.lookup(ref),desc=d.get(name("FontDescriptor"));
        if(!(desc instanceof PDFLib.PDFRef) || descriptor && String(desc)!==descriptor ||
            String(d.get(name("Subtype")))!=="/Type1")return;
        descriptor=String(desc);
        const encoding=d.lookup(name("Encoding"));
        if(encoding instanceof PDFLib.PDFDict) {
          if(String(encoding.get(name("BaseEncoding")))!=="/WinAnsiEncoding")return;
          let slot=-1;
          for(const item of encoding.lookup(name("Differences"))?.asArray()||[]) {
            if(item instanceof PDFLib.PDFNumber)slot=item.asNumber();
            else if(slot<0 || slot++===g.code)return;
          }
        }else if(String(encoding)!=="/WinAnsiEncoding")return;
        const index=g.code-d.lookup(name("FirstChar")).asNumber();
        const width=d.lookup(name("Widths")).lookup(index).asNumber();
        if(!(width>0 && Math.abs(g.r-g.x-g.k*g.em*width/1000)<.025))return;
        first??={ref,wide:false};
      }
    }catch{return;}
    return first;
  }
  // Bibliographies also contain ligatures and typographic punctuation.
  // A duplicate resource name is safe only for identical font programs,
  // metrics and encodings, or a uniquely identified named character.
  const ansiMarks=new Map([[145,"‘"],[146,"’"],[147,"“"],[148,"”"],[150,"–"],[151,"—"]]);
  const namedLigatures=new Map([["/fi","fi"],["/fl","fl"]]);
  function retainedSlot(doc,variants,code,text,advance) {
    if(!variants || variants.size<2 || variants.size>12 || code<0 || code>255 ||
       !text || !(advance>0) || !Number.isFinite(advance))return;
    const name=PDFLib.PDFName.of;
    let descriptor,encoding,first,identical=true,eligible=0;
    const expected=ansiMarks.get(code),explicit=[];
    try {
      for(const ref of variants.values()) {
        const f=doc.context.lookup(ref),desc=f.get(name("FontDescriptor"));
        if(!(desc instanceof PDFLib.PDFRef) || descriptor && String(desc)!==descriptor ||
            String(f.get(name("Subtype")))!=="/Type1")return;
        descriptor=String(desc);
        const raw=f.get(name("Encoding"));
        if(!(raw instanceof PDFLib.PDFRef || raw instanceof PDFLib.PDFName))return;
        if(encoding && encoding!==String(raw))identical=false;
        encoding=String(raw);
        const i=code-f.lookup(name("FirstChar")).asNumber();
        const words=f.lookup(name("Widths"));
        if(i<0 || i>=words.size()){identical=false;continue;}
        const width=words.lookup(i).asNumber();
        // Unused width slots are often padded with the width of a
        // space. They cannot be the source of this printed character.
        if(!(width>0 && Math.abs(width-advance*1000)<.025)){identical=false;continue;}
        eligible++;
        const enc=f.lookup(name("Encoding"));
        let id,base=enc;
        if(enc instanceof PDFLib.PDFDict){
          base=enc.get(name("BaseEncoding"));
          let k=-1;
          for(const it of enc.lookup(name("Differences"))?.asArray()||[]){
            if(it instanceof PDFLib.PDFNumber)k=it.asNumber();
            else if(k<0)return;
            else if(k++===code)id=String(it);
          }
        }
        if(id && namedLigatures.get(id)===text.normalize("NFKC"))explicit.push(ref);
        if(!id && String(base)==="/WinAnsiEncoding" && expected===text)explicit.push(ref);
        first??=ref;
      }
    } catch {return;}
    if(first && identical)return {ref:first,wide:false};
    if(eligible && explicit.length===eligible)return {ref:explicit[0],wide:false};
  }

  function prepareDisplays(doc,source,layout) {
    const entries=new Map();
    const bands=(layout.displayBands||[]).filter(b=>b.impression);
    if(!bands.length || !layout.transform?.every(Number.isFinite))return entries;
    const [a,b,c,d,e,f]=layout.transform, det=a*d-b*c;
    if(Math.abs(det)<1e-7)return entries;
    const inv=[d,-b,-c,a,c*f-d*e,b*e-a*f].map(n=>fmt(n/det)).join(" ");
    let direct, nested;
    const variants=new Map();
    try {direct=faceMap(source); nested=formFaces(source,variants);}catch{return entries;}
    for(const band of bands) {
      const {impression}=band;
      const records=[],fonts=new Map(),bars=new Map();
      let failed=false;
      for(const g of impression.glyphs) {
        const face=hasSubsetTag(g.face)?
          (nested.get(g.face) || nested.has(g.face) && sharedSlot(doc,variants.get(g.face),g)):
          resolveFace(direct,g.face);
        if(!(face?.ref instanceof PDFLib.PDFRef) || g.code>(face.wide?65535:255)){failed=true;break;}
        let ch=g.copy;
        if(g.ext && ch==="|") {
          // A tall delimiter is frequently assembled from 3–5 repeated
          // pieces. Show every piece and copy one logical delimiter.
          const id=Math.round(g.x*10);
          if(bars.has(id))ch="\u200b";
          bars.set(id,true);
        }
        const id=String(face.ref)+(ch==="\u200b"?"/part":"");
        const slot=g.code.toString(16).padStart(face.wide?4:2,"0");
        if(!fonts.has(id))fonts.set(id,{face,codes:new Map()});
        const font=fonts.get(id);
        if(font.codes.has(slot) && font.codes.get(slot)!==ch){failed=true;break;}
        font.codes.set(slot,ch);
        records.push({g,font,slot});
      }
      if(failed)continue;
      const art=impression.art||[];
      let extra;
      try{
        for(const font of fonts.values())font.ref=mappedFace(doc,font.face,font.codes);
        if(art.length){
          extra=FulltextMathArt.font(doc,art,characterMap);
          if(!extra)continue;
        }
      }catch{continue;}
      const entry={rules:impression.rules,art,latex:band.physicalLatex||band.latex||""};
      entry.paint=page=>{
        if(entry.keepSource)return;
        for(const font of fonts.values())font.name=page.node.newFontDictionary("Equation",font.ref);
        const stream=["q",inv+" cm",entry.latex?"/Formula << /Alt <feff"+hexText(entry.latex)+"> >> BDC":"/Formula BMC"];
        if(entry.vectorRules) {
          stream.push("0 g");
          for(const {x,y,r,w} of entry.rules)stream.push([x,y-w/2,r-x,w].map(fmt).join(" ")+" re f");
        }
        stream.push("BT 0 Tr 0 Tc 0 Tw 100 Tz 0 Ts");
        const ordered=records.slice();
        if(extra) {
          const font={name:page.node.newFontDictionary("EquationOutlines",extra)};
          for(const [i,g] of art.entries())ordered.push({g,font,slot:(i+1).toString(16).padStart(2,"0")});
        }
        // A partially decoded expression must keep its source ordering.
        // Fully decoded bodies precede the separately printed number.
        if(ordered.some(v=>v.g.order!==undefined)) {
          ordered.sort((a,b)=>(a.g.order??Infinity)-(b.g.order??Infinity));
        }
        let prev="",prevColor=null;
        for(const {g,font,slot} of ordered) {
          const key=font.name+" "+fmt(g.em);
          if(key!==prev)stream.push((prev=key)+" Tf");
          if(g.color!==prevColor) {
            prevColor=g.color;
            stream.push(g.color?g.color.slice(1).match(/../g).map(v=>fmt(parseInt(v,16)/255)).join(" ")+" rg":"0 g");
          }
          stream.push(fmt(g.k??1)+" 0 0 -1 "+fmt(g.x)+" "+fmt(g.y)+" Tm <"+slot+"> Tj");
        }
        stream.push("ET EMC Q","");
        page.node.addContentStream(doc.context.register(doc.context.flateStream(stream.join("\n"))));
      };
      entries.set(impression,entry);
    }
    return entries;
  }
  function nativeDisplays(layout,covered) {
    const areas=[], groups=[];
    const hit=([l,t,r,b],[x,y,X,Y])=>Math.min(r,X)-Math.max(l,x)>.1 && Math.min(b,Y)-Math.max(t,y)>.1;
    for(const band of layout.displayBands||[]){
      for(const [rect,lines] of [[band.fragmented?band.eqRect:band.nativeRect||band.eqRect,band.lines],[band.numberRect,band.numberLines]]){
        if(!rect || !lines?.length || lines.some(l=>!layout.displayLines?.has(l) ||
             l.ocr || l.rotation || l.tableCell || l.identifier || !l.glyphBoxes?.length))continue;
        let bounds=rect, members=lines.slice();
        // A denominator or the upper half of a fraction may have been
        // assigned to the adjacent band. Replay overlapping displays as
        // one region, never erase one half in isolation.
        for(let i=groups.length-1;i>=0;i--) {
          const prev=groups[i];
          if(!hit(bounds,prev.rect))continue;
          const [x,y,X,Y]=prev.rect;
          bounds=[Math.min(x,bounds[0]),Math.min(y,bounds[1]),Math.max(X,bounds[2]),Math.max(Y,bounds[3])];
          members.push(...prev.lines);
          groups.splice(i,1);
        }
        groups.push({rect:bounds,lines:members,size:band.size||9});
      }
    }
    for(const {rect,lines,size} of groups){
      const [x,y,X,Y]=rect;
      if(X-x<2 || Y-y<2 || Y-y>105)continue;
      const pad=Math.min(4.5,size*.46);
      const area=[Math.max(.1,x-pad),Math.max(.1,y-pad),
        Math.min(layout.width-.1,X+pad),Math.min(layout.height-.1,Y+pad)];
      const obstacles=[...covered,...layout.lines.filter(l=>l.rect && !lines.includes(l)).map(l=>l.rect)];
      for(const ob of obstacles) {
        if(!hit(area,ob))continue;
        if(ob[3]<=y)area[1]=Math.max(area[1],ob[3]+.32);
        else if(ob[1]>=Y)area[3]=Math.min(area[3],ob[1]-.32);
        else if(ob[2]<=x)area[0]=Math.max(area[0],ob[2]+.32);
        else if(ob[0]>=X)area[2]=Math.min(area[2],ob[0]-.32);
      }
      if(area[0]>x || area[1]>y || area[2]<X || area[3]<Y || obstacles.some(r=>hit(area,r)))continue;
      areas.push({rect:area,lines,glyphs:[]});
    }
    return areas.filter(a=>!areas.some(b=>a!==b && hit(a.rect,b.rect)));
  }

  // A formula can have many overlapping rows, split subset fonts and
  // out-of-order scripts. Validate the whole region against the source
  // glyph positions, not a flattened line of Unicode. Never clear a region
  // with a missing glyph or with text crossing its perimeter.
  function canReplay(area,ctx,clean,scale) {
    if(area.unsafe || !area.glyphs.length || area.glyphs.length>400)return false;
    const glyphs=area.glyphs;
    const expected=area.lines.flatMap(l=>l.glyphBoxes).filter(g=>String(g[0]).trim());
    if(expected.length<2 || expected.length>400)return false;
    for(const [ch,l,t,r,b] of expected){
      if(!glyphs.some(g=>g.x>=l-1 && g.x<=r+(ch==="\u0305"?2:.5) && g.mid>=t-1.2 && g.mid<=b+1.2 &&
          (Math.abs(g.x-l)<1.2 || g.txt===ch)))return false;
    }
    const [l,t,r,b]=area.rect;
    const x=Math.floor(l*scale), y=Math.floor(t*scale);
    const w=Math.ceil(r*scale)-x,h=Math.ceil(b*scale)-y;
    if(w*h>550000 || w<4 || h<4)return false;
    const full=ctx.getImageData(x,y,w,h).data;
    const base=clean.getContext("2d").getImageData(x,y,w,h).data;
    // The no-text render contains the original paths and images. Ignore
    // unchanged pixels, including fraction bars and diagram strokes.
    let ink=0;
    const mask=new Uint8Array(w*h);
    for(const g of glyphs){
      const u=Math.max(0,Math.floor((g.x-.4*g.h)*scale)-x);
      const v=Math.max(0,Math.floor((g.mid-1.1*g.h)*scale)-y);
      const U=Math.min(w,Math.ceil((g.x+g.advance+.4*g.h)*scale)-x);
      const V=Math.min(h,Math.ceil((g.mid+1.35*g.h)*scale)-y);
      if(u>=U || v>=V)return false;
      for(let i=v;i<V;i++)mask.fill(1,i*w+u,i*w+U);
    }
    for(let k=0;k<mask.length;k++){
      const j=k*4;
      if(Math.max(Math.abs(full[j]-base[j]),Math.abs(full[j+1]-base[j+1]),Math.abs(full[j+2]-base[j+2]))<12)continue;
      if(!mask[k] || k<w || k>=w*(h-1) || k%w===0 || k%w===w-1)return false;
      ink++;
    }
    return ink>glyphs.length && [x,y,w,h];
  }
  // The page text and the display operator stream are independent.
  // Only reconcile different character codes when every glyph has the
  // same origin and the layout reader decoded a supported symbol there.
  // The slot is retained: changing the Unicode table affects copying only.
  function retainedGlyphs(line,records) {
    if(!records.length)return;
    const text=plain(line.text),glyphs=records.slice().sort((a,b)=>a.x-b.x);
    const source=records.map(g=>g.txt).join("");
    const painted=glyphs.map(g=>g.txt).join("");
    if(/[\p{M}ˇˆ˙¨´]/u.test(source)){
      // A combining accent is often printed to the left of the base's
      // origin or the following comma. Do not reorder these operators.
      const parts=s=>{
        const t=plain(s).normalize("NFKD").replace(/\s/gu,"");
        return [t.replace(/\p{M}/gu,""),(t.match(/\p{M}/gu)||[]).sort().join("")];
      };
      const [a,marks]=parts(source),[b,expected]=parts(text);
      if(a===b && marks===expected && records.every((g,i)=>!i || g.x>=records[i-1].x-line.size*.85)){
        if(!/[¨´]/u.test(source) || !/\p{M}/u.test(line.text))return records;
        return records.map((g,i)=>i && /^[¨´]$/u.test(g.txt) && /^\p{L}$/u.test(records[i-1].txt) ?
          {...g,as:g.txt==="¨"?"\u0308":"\u0301"} : g);
      }
    }
    if(plain(painted)===text)return glyphs;
    // An apostrophe printed immediately after a Greek quantity may be
    // one of two separate prime strokes. Require an exact normalized
    // match against the independent reading layer, including both slots.
    if(/[α-ωΑ-Ω]['’]/u.test(painted) &&
       plain(painted).replace(/([α-ωΑ-Ω])(['’]{1,3})/gu,(_,a,b)=>a+"′".repeat(b.length))===text){
      let greek=false;
      return glyphs.map(g=>{
        if(greek && /^['’]$/u.test(g.txt))return {...g,as:"′"};
        greek=/[α-ωΑ-Ω]$/u.test(g.txt);
        return g;
      });
    }
    const slots=line.glyphBoxes?.filter(g=>g[0]?.trim());
    if(!slots || slots.length!==glyphs.length || plain(slots.map(s=>s[0]).join(""))!==text)return;
    const corrections=[];
    for(let i=0;i<slots.length;i++) {
      const [c,x]=slots[i],g=glyphs[i];
      if(!Number.isFinite(x) || Math.abs(x-g.x)>Math.min(.72,line.size*.10))return;
      if(plain(g.txt)===plain(c))continue;
      // Never convert a word, digit or private-use slot by geometric
      // proximity alone. Limit corrections to known symbol encodings.
      const legacy=/(?:^|\+)(?:AdvP(?:4C4E|SSym|SMP)|AdvMacMth|AdvPi|Symbol|STIX)/i.test(g.family);
      if(!legacy || !/^[′″°−·×±⋅Ωα-ω≈≥≤’©□]$/u.test(c) || g.txt.length!==1)return;
      corrections.push([i,c]);
    }
    for(const [i,c]of corrections)glyphs[i]={...glyphs[i],as:c};
    return glyphs;
  }

  // The typographic ascender is not a crop boundary. A ring above A,
  // parentheses, italic bearings and small capitals can all extend over
  // it. Track connected ink by comparing two renders of the same page.
  // Rules, images and shading are present in both and must never grow
  // the erase box. Stop at a clean scanline, even inside the padding.
  function inkEdges(full,base,w,h,inner,confirmed=false) {
    let [l,t,r,b]=inner;
    function ink(k){
      const i=k*4;
      return Math.abs(full[i]-base[i])>3 || Math.abs(full[i+1]-base[i+1])>3 ||
        Math.abs(full[i+2]-base[i+2])>3;
    }
    function row(y){
      for(let i=y*w+l,e=y*w+r;i<e;i++)if(ink(i))return true;
      return false;
    }
    function col(x){
      for(let i=t*w+x,e=b*w+x;i<e;i+=w)if(ink(i))return true;
      return false;
    }
    if(row(t))while(t>0 && row(t-1))t--;
    if(row(b-1))while(b<h && row(b))b++;
    if(col(l))while(l>0 && col(l-1))l--;
    if(col(r-1))while(r<w && col(r))r++;
    // Without a clean separation, keep the source pixels and print a
    // searchable layer only. Two rows may share the same line of ink.
    if(!l && inner[0] || !t && inner[1] || r===w && inner[2]<w || b===h && inner[3]<h){
      if(!confirmed)return null;
      // For a verified entire row, retain its original edge next to a
      // densely set adjacent row. Only expand the other, clear sides.
      if(!l)l=inner[0];
      if(!t)t=inner[1];
      if(r===w)r=inner[2];
      if(b===h)b=inner[3];
    }
    return [l,t,r,b];
  }
  function retainedBounds(ctx,clean,scale,line) {
    const [l,t,r,b]=line.rect;
    const x=Math.max(0,Math.floor((l-.25)*scale)), y=Math.max(0,Math.floor((t-.16)*scale));
    const X=Math.min(clean.width,Math.ceil((r+.25)*scale)),Y=Math.min(clean.height,Math.ceil((b+.12)*scale));
    if(X<=x || Y<=y)return null;
    const pad=Math.max(2,Math.ceil(Math.min(2.2,(line.size||7)*.33)*scale));
    const x0=Math.max(0,x-pad),y0=Math.max(0,y-pad);
    const w=Math.min(clean.width,X+pad)-x0,h=Math.min(clean.height,Y+pad)-y0;
    if(w*h>500000)return null;
    const a=ctx.getImageData(x0,y0,w,h).data;
    const c=clean.getContext("2d").getImageData(x0,y0,w,h).data;
    const edges=inkEdges(a,c,w,h,[x-x0,y-y0,X-x0,Y-y0],true);
    if(!edges)return null;
    return [x0+edges[0],y0+edges[1],edges[2]-edges[0],edges[3]-edges[1]];
  }

  // Page numbers sometimes land inside a wide table detection. Keep
  // them eligible for original-font selection independently of that box.
  // This runs only at print time, after all translation decisions. Avoid
  // scale ticks, reference numbers, and unlabelled rows of numeric data.
  function isFolio(line,layout) {
    if(!line.rect || line.ocr || line.rotation || line.equation || !line.glyphBoxes?.length ||
       !(layout.height>0 && layout.width>0 && line.size>0))return false;
    const [x,y,X,Y]=line.rect;
    if(y<layout.height*.93 || Y>layout.height+.5 || X<=x || Y<=y)return false;
    const center=(x+X)/(2*layout.width);
    const text=line.text?.trim() || "";
    // An article number followed by the physical page and total.
    const label=/^(?:[a-z]?\d{3,10}\s*)?\((\d{1,5})\s+of\s+(\d{1,5})\)$/i.exec(text);
    if(label)return center>.28 && center<.72 && +label[1]>0 && +label[1]<=+label[2];
    if(!/^\d{1,6}$/.test(text) || !Number(text) || X-x>line.size*4 ||
       Math.abs(center-.5)>.035 && center>.10 && center<.90)return false;
    let hasPublication=false;
    for(const other of layout.lines||[]) {
      if(other===line || !other.rect || other.rotation || !other.text?.trim() ||
         Math.abs(other.rect[1]+other.rect[3]-y-Y)>line.size*1.6)continue;
      if(!other.identifier && !/\bdoi\b|copyright|©|\.(?:com|org)\b/i.test(other.text))return false;
      hasPublication=true;
    }
    return hasPublication || Math.abs(center-.5)<=.035;
  }

  function plan(source,layout,blocks) {
    const references=new Set(layout.refLines||[]);
    const covered=blocks.flatMap(b=>b.lines?.length?b.lines.map(l=>l.rect):[b.eraseRect||b.box]).filter(Boolean);
    const rows=[], bins=new Map();
    // A small letter set in reverse can use a second glyph underneath
    // instead of a filled circle. Reproduce this glyph before the letter.
    const badges=new Set((layout.lines||[]).filter(line=>{
      if(!line.mathExtOnly || !line.rect || !/^[*†‡●]$/u.test(line.text))return false;
      const [x,y,X,Y]=line.rect;
      return (layout.lines||[]).some(l=>l.identifier && l.rect && l.rect[0]>x && l.rect[0]<X &&
        l.rect[1]>=y-1 && l.rect[3]<=Y+1 && l.size>line.size*.35);
    }));
    for(const line of new Set([...(layout.lines||[]),...references])) {
      if(!line.rect || !line.text || line.rotation)continue;
      const [l,t,r,b]=line.rect;
      const display=!!layout.displayLines?.has(line);
      if(!(display || line.identifier || line.tableCell || references.has(line) || badges.has(line) || isFolio(line,layout) ||
        (layout.equationRegions||[]).some(o=>o.role==="table" && l>=o.rect[0]-1 && r<=o.rect[2]+1 && t>=o.rect[1]-1 && b<=o.rect[3]+1)))continue;
      if(covered.some(([x,y,z,w])=>Math.min(z,r)-Math.max(x,l)>1 && Math.min(w,b)-Math.max(y,t)>(b-t)*.35))continue;
      const row={line,display,glyphs:[]};rows.push(row);
      for(let i=Math.floor((t-2)/12);i<=Math.floor((b+2)/12);i++){
        if(!bins.has(i))bins.set(i,[]);
        bins.get(i).push(row);
      }
    }
    // The HTML fallback for references flattens fractions and indices.
    // Never use it as a second text layer on a display equation.
    const fallback=rows.filter(r=>!r.display && !badges.has(r.line)).map(r=>r.line);
    if(!rows.length)return null;
    let faces;
    try {faces=faceMap(source);} catch {return {fallback};}
    const kept=[];
    const areas=nativeDisplays(layout,covered);
    const stats={eligible:areas.length,replayed:0};
    let fail=false,nested,bitmap;
    function bitmapFace(){
      // Only use one unambiguous Type 3 resource whose charproc was
      // identified by the same bitmap decoder as the reading layer.
      if(bitmap!==undefined)return bitmap;
      const name=PDFLib.PDFName.of,fonts=source.node.Resources()?.lookup(name("Font"));
      const refs=new Set();
      for(const [key,ref]of fonts?.entries()||[]){
        if(String(fonts.lookup(key)?.get(name("Subtype")))==="/Type3")refs.add(ref);
      }
      const [ref]=refs;
      const codes=refs.size===1 && ref instanceof PDFLib.PDFRef && PDFLayout.type3Codes(source);
      return bitmap=codes?.size ? {ref,codes,wide:false} : null;
    }
    const variants=new Map(),common=new Map();
    // For repeated Type 1 names resolve only encoding-invariant slots.
    // A page may legitimately use two incompatible subsets of a font.
    function alternate(font,code,unicode,advance){
      if(!hasSubsetTag(font.name) || !source.doc || !Number.isInteger(code))return;
      nested??=formFaces(source,variants);
      if(!variants.has(font.name))return;
      const key=font.name+"\0"+code+"\0"+unicode+"\0"+advance;
      if(!common.has(key)){
        const refs=variants.get(font.name);
        common.set(key,sharedSlot(source.doc,refs,{code,c:unicode,x:0,r:advance*1000,k:1,em:1000}) ||
          retainedSlot(source.doc,refs,code,unicode,advance));
      }
      return common.get(key);
    }
    function capture(gfx,items,viewport,math,inForm=false) {
      if(fail || !gfx || !gfx.contentVisible)return;
      try {
        const st=gfx.current, f=st.font;
        if(!f || st.textRenderingMode===3)return;
        const eligible=!gfx.groupLevel && !f.vertical && st.textRenderingMode===0 &&
          st.fontDirection===1 && st.fillAlpha>=.99 && /^#[\da-f]{6}$/i.test(st.fillColor);
        const direct=eligible && (!inForm && f.isType3Font ? bitmapFace() :
          inForm ? (nested??=formFaces(source,variants)).get(f.name) : resolveFace(faces,f.name));
        if(!direct && !areas.length && !(eligible && hasSubsetTag(f.name)))return;
        const {multiply,inverse,point}=math;
        const m=gfx.ctx.getTransform();
        // PDF.js uses null for an identity text matrix before the first
        // explicit Tm. One such operator must not disable the whole page.
        const view=multiply([1/viewport.scale,0,0,1/viewport.scale,0,0],
          multiply([m.a,m.b,m.c,m.d,m.e,m.f],st.textMatrix || [1,0,0,1,0,0]));
        const user=multiply(inverse(layout.transform),view);
        const [a,b,c,d]=user;
        if(Math.abs(view[1])+Math.abs(view[2])>.01 || view[0]<=0 || view[3]>=0)return;
        const h=st.fontSize*(-view[3]),dy=st.y+st.textRise;
        const color=eligible && st.fillColor.slice(1).match(/../g).map(x=>fmt(parseInt(x,16)/255)).join(" ");
        let delta=0;
        for(const g of items){
          if(typeof g==="number"){delta-=g*st.fontSize/1000;continue;}
          const xx=st.x+delta*st.textHScale, [x,y]=point(view,xx,dy), mid=y-h*.33;
          const step=g.width*st.fontSize*st.fontMatrix[0];
          delta+=step+st.charSpacing+(g.isSpace?st.wordSpacing:0);
          if(g.isSpace && !g.unicode?.trim() && g.originalCharCode===32)continue;
          // A publisher may leave an earlier typesetting layer outside
          // a Form or path clip. Replaying its text without that clip
          // paints two equations and sometimes an adjacent sentence.
          const clip=st.clipBox;
          // Italic side bearings can place an origin a quarter point
          // outside a narrow formula Form. The whole row still has to
          // match, including the exact font and glyph sequence.
          const bearing=inForm ? Math.max(.5,.3*viewport.scale) : .5;
          if(!gfx.groupLevel && clip && (x*viewport.scale<clip[0]-bearing || x*viewport.scale>=clip[2]+.5 ||
              y*viewport.scale<clip[1]-.5 || y*viewport.scale>=clip[3]+.5))continue;
          const area=areas.find(({rect:[l,t,r,b]})=>x>=l && x<r && mid>=t && mid<b);
          const candidates=bins.get(Math.floor(mid/12));
          const contains=({line:{rect:[l,t,r,b]}})=>x>=l-.65 && x<r+.1 && mid>=t-.4 && mid<=b+.4;
          const row=candidates?.find(r=>!badges.has(r.line) && contains(r)) || candidates?.find(contains);
          if(!row && !area)continue;
          const face=direct || eligible && alternate(f,g.originalCharCode,g.unicode||"",g.width*st.fontMatrix[0]);
          if(!face || !Number.isInteger(g.originalCharCode) || g.originalCharCode<0 ||
             g.originalCharCode>(face.wide?65535:255)){
            if(area)area.unsafe=true;
            continue;
          }
          const mat=[a*st.textHScale,b*st.textHScale,c,d,...point(user,xx,dy)];
          if(!mat.every(Number.isFinite) || !(st.fontSize>0 && st.fontSize<10000)){
            if(area)area.unsafe=true;
            continue;
          }
          const txt=face.codes ? face.codes.get(g.originalCharCode) :
            PDFLayout.texMinus(f.name,g.originalCharCode) ? "−" : g.unicode;
          if(face.codes && (!row?.line.tableCell || !txt))continue;
          const record={x,face,txt,family:f.name,size:fmt(st.fontSize),color,
            tm:mat.map(fmt).join(" "),code:g.originalCharCode.toString(16).padStart(face.wide?4:2,"0")};
          if(face.codes)record.as=txt;
          if(area)area.glyphs.push({...record,mid,h,advance:step*view[0]*st.textHScale});
          if(row && txt?.trim() && !/[\uFFFD\uE000-\uF8FF]/.test(txt))row.glyphs.push(record);
        }
      } catch {fail=true;}
    }
    function restore(ctx,clean,scale) {
      if(fail)return;
      const done=new Set();
      for(const area of areas){
        const bounds=canReplay(area,ctx,clean,scale);
        if(!bounds)continue;
        ctx.drawImage(clean,...bounds,...bounds);
        kept.push(area.glyphs);
        for(const line of area.lines)done.add(line);
        stats.replayed++;
      }
      const pending=new Map();
      let table=new Map();
      if(typeof FulltextTableArt!=="undefined"){
        try{table=FulltextTableArt.prepare(source.doc,layout,rows,clean,scale,characterMap);}
        catch{/* Unsupported contours stay in the original render. */}
      }
      const foreign=(layout.lines||[]).filter(l=>l.rect && !done.has(l) && !covered.includes(l.rect));
      for(const {line,display,glyphs:records} of rows){
        const art=table.get(line);
        if(done.has(line) || line.ocr || line.bitmapRects?.length && !art)continue;
        let glyphs=retainedGlyphs(line,art?.slots.length ? [...records,...art.slots] : records);
        if(!glyphs)continue;
        if(art?.extra.length)glyphs=glyphs.concat(art.extra).sort((a,b)=>a.x-b.x);
        if(display){
          // Keep the visible ink intact, including non-text bars and
          // adjacent scripts. Use original glyph codes for selection.
          for(const g of glyphs)g.selectionOnly=true;
          kept.push(glyphs);
          continue;
        }
        pending.set(line,{bounds:retainedBounds(ctx,clean,scale,line),glyphs});
      }
      // An identifier can be overprinted in white on a coloured glyph,
      // e.g. the supporting information symbol. Clearing only the white
      // letter punches a hole through that glyph. Resolve overlapping
      // rows as a group before modifying any pixels.
      const blocked=foreign.filter(l=>!pending.get(l)?.bounds);
      for(const other of blocked){
        const [l,t,r,b]=other.rect;
        for(const [line,p]of pending){
          if(!p.bounds)continue;
          const [x,y,w,h]=p.bounds;
          const overlap=Math.min(y+h,b*scale)-Math.max(y,t*scale);
          if(Math.min(x+w,r*scale)-Math.max(x,l*scale)<scale*.45 ||
             overlap<Math.max(scale*.75,Math.min(h,(b-t)*scale)*.61))continue;
          p.bounds=null;
          blocked.push(line);
        }
      }
      const order=Array.from(pending);
      if(badges.size)order.sort(([a],[b])=>Number(badges.has(b))-Number(badges.has(a)));
      for(const [line,{glyphs,bounds}]of order){
        if(bounds)ctx.drawImage(clean,...bounds,...bounds);
        else for(const g of glyphs)g.selectionOnly=true;
        kept.push(glyphs);
        const index=fallback.indexOf(line);
        if(index!==-1)fallback.splice(index,1);
      }
      if(table.size){
        ctx.save();
        ctx.fillStyle="#ffffff";
        for(const [line,art]of table)if(pending.get(line)?.bounds){
          for(const box of art.clear)ctx.fillRect(...box);
        }
        ctx.restore();
      }
    }
    function write(doc,page){
      if(!kept.length)return;
      const names=new Map(),raw=["q BT 0 Tr 0 Tc 0 Tw 100 Tz 0 Ts"];
      const used=new Map();
      for(const row of kept)for(const g of row){
        if(!used.has(g.face))used.set(g.face,new Set());
        used.get(g.face).add(parseInt(g.code,16));
      }
      const symbols=new Map();
      let lastFont,lastColor,mode=0;
      for(const row of kept)for(const g of row){
        if(mode!==(g.selectionOnly?3:0))raw.push((mode=g.selectionOnly?3:0)+" Tr");
        let id;
        if(g.as){
          // Keep even context-dependent mappings local to the matching
          // code. A quoteright in prose can share a slot with a prime.
          const key=String(g.face.ref)+"/"+g.code+"/"+g.as;
          if(!symbols.has(key))symbols.set(key,page.node.newFontDictionary("OriginalSymbol",
            mappedFace(doc,g.face,new Map([[g.code,g.as]]))));
          id=symbols.get(key);
        }else{
          if(!names.has(g.face))names.set(g.face,page.node.newFontDictionary("Original",
            copyableFont(doc,g.face,used.get(g.face))));
          id=names.get(g.face);
        }
        const font=id+" "+g.size;
        if(font!==lastFont)raw.push((lastFont=font)+" Tf");
        if(g.color!==lastColor)raw.push((lastColor=g.color)+" rg");
        raw.push(g.tm+" Tm <"+g.code+"> Tj");
      }
      raw.push("0 Tr ET Q");
      page.node.addContentStream(doc.context.register(doc.context.flateStream(raw.join("\n")+"\n")));
    }
    return {fallback,capture,restore,write,stats};
  }
  // PDF text rendering mode 3 adds a selection layer without redrawing
  // labels on top of a curve. The only input is verified ASCII notation.
  const labelFonts=new WeakMap();
  async function writeLabels(doc,page,layout,blocks) {
    if(!layout.figureLabels?.length)return;
    const labels=layout.figureLabels.filter(({rect:[l,t,r,b],text})=>
      /^[A-Za-z0-9()]+\/[A-Za-z0-9()]+$/.test(text) && r>l && b>t &&
      !blocks.some(block=>{
        const [x,y,z,w]=block.box||block.rect||[];
        return Math.min(z,r)>Math.max(x,l) && Math.min(w,b)>Math.max(y,t);
      }));
    if(!labels.length)return;
    const [a,b,c,d,e,f]=layout.transform,det=a*d-b*c;
    if(!Number.isFinite(det)||Math.abs(det)<1e-8)return;
    if(!labelFonts.has(doc))labelFonts.set(doc,doc.embedFont(PDFLib.StandardFonts.Helvetica));
    const font=await labelFonts.get(doc);
    const key=page.node.newFontDictionary("PlotLabel",font.ref);
    const stream=["q BT 3 Tr 0 Tc 0 Tw 100 Tz 0 Ts "+key+" 1 Tf"];
    for(const {text,rect:[l,t,r,bt]} of labels){
      const sx=(r-l)/font.widthOfTextAtSize(text,1),sy=Math.min(bt-t,1.35*sx);
      const y=(t+bt)/2+.29*sy;
      const m=[d*sx,-b*sx,c*sy,-a*sy,d*(l-e)-c*(y-f),a*(y-f)-b*(l-e)];
      stream.push(m.map(v=>fmt(v/det)).join(" ")+" Tm "+font.encodeText(text)+" Tj");
    }
    stream.push("ET Q");
    page.node.addContentStream(doc.context.register(doc.context.flateStream(stream.join("\n")+"\n")));
  }
  return {plan,prepareDisplays,writeLabels,_test:{isFolio,retainedGlyphs,retainedSlot,sharedSlot,faceMap,formFaces,resolveFace,hasSubsetTag,cleanName,stripSubset,nativeDisplays,canReplay,inkEdges}};
})();

