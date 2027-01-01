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
  function formFaces(source,variants,identityForms) {
    const name=PDFLib.PDFName.of, seen=new Set(), byName=new Map();
    function visit(res,depth) {
      if(!res || seen.has(res))return;
      if(depth>10 || seen.size>128)throw Error("Complex form resources");
      seen.add(res);
      for(const [key,ref] of res.lookup(name("Font"))?.entries()||[]){
        const dict=res.lookup(name("Font")).lookup(key);
        const font=dict.lookup(name("BaseFont"))?.decodeText?.();
        if(!font)continue;
        if(!hasSubsetTag(font)){
          if(variants && baseFont.test(font)){
            if(!variants.has(font))variants.set(font,new Map());
            variants.get(font).set(String(ref),ref);
          }
          // A cover sheet can use fully embedded CID fonts. Footers can
          // instead use the unmodified Latin standard fonts. Both must be
          // unique inside a Form and are restricted to retained identifiers.
          if(identityForms){
            const has=identityForms.has(font);
            const unique=depth>0 && ref instanceof PDFLib.PDFRef &&
              (!has || String(identityForms.get(font)?.ref)===String(ref));
            if(unique && /^(?:Helvetica|Courier)(?:-(?:Bold|Oblique|BoldOblique))?$|^Times-(?:Roman|Bold|Italic|BoldItalic)$/.test(font) &&
                String(dict.get(name("Subtype")))==="/Type1" && String(dict.get(name("Encoding")))==="/WinAnsiEncoding" &&
                !["Widths","FontDescriptor","ToUnicode","FirstChar","LastChar"].some(k=>dict.has(name(k)))){
              identityForms.set(font,{ref,wide:false,standard:true});
              continue;
            }
            const accept=unique &&
              String(dict.get(name("Subtype")))==="/Type0" &&
              String(dict.get(name("Encoding")))==="/Identity-H" &&
              dict.get(name("ToUnicode")) instanceof PDFLib.PDFRef;
            const children=accept && dict.lookup(name("DescendantFonts"));
            const child=children?.size?.()===1 && children.lookup(0);
            const desc=child && child.lookup(name("FontDescriptor"));
            identityForms.set(font,desc && ["FontFile2","FontFile3"].some(k=>desc.get(name(k)) instanceof PDFLib.PDFRef) ?
              {ref,wide:true} : null);
          }
          continue;
        }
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
    try {visit(source.node.Resources(),0);} catch {byName.clear();identityForms?.clear();variants?.clear();}
    return byName;
  }
  // In legacy TeX bylines an affiliation index or its separator can
  // come from a separate bitmap font. The renderer calls all of these
  // fonts "Type3". Bind only a unique matching program, never a bare
  // name or a code inferred from the surrounding author's spelling.
  function affiliationSlots(source) {
    const slots=new Map(),name=PDFLib.PDFName.of;
    try {
      const fonts=source.node.Resources()?.lookup(name("Font"));
      for(const [key,ref]of fonts?.entries()||[]){
        const font=fonts.lookup(key);
        if(String(font?.get(name("Subtype")))!=="/Type3")continue;
        if(!(ref instanceof PDFLib.PDFRef))return new Map();
        const fm=font.lookup(name("FontMatrix")).asArray().map(n=>n.asNumber());
        if(fm.length!==6 || !(fm[0]>0) || fm[0]!==fm[3] || fm[1] || fm[2] || fm[4] || fm[5])continue;
        const procs=font.lookup(name("CharProcs"));
        const first=font.lookup(name("FirstChar")).asNumber(), widths=font.lookup(name("Widths"));
        const diff=font.lookup(name("Encoding")).lookup(name("Differences")).asArray();
        const face={ref,wide:false,affiliation:true};
        let code=-1;
        for(const entry of diff){
          if(entry instanceof PDFLib.PDFNumber){code=entry.asNumber();continue;}
          if(code<0)return new Map();
          const k=code++,i=k-first;
          if(!((k>=48 && k<=57) || k===44 || k===59) || i<0 || i>=widths.size())continue;
          const id=[k,fm[0],widths.lookup(i).asNumber()].join("/");
          slots.set(id,!slots.has(id) && String(entry)==="/"+k &&
            procs.get(entry) instanceof PDFLib.PDFRef ? face : null);
        }
      }
    }catch{return new Map();}
    return slots;
  }
  const fmt=n=>Number(n.toFixed(5)).toString();
  // A whole reference page can be copied without rendering it. Repair
  // search in a *private* copy of the affected Type 1 resources as well.
  // Only flatten small, explicit, single-byte UCS-2 maps. Never discard a
  // range, inherited mapping or multi-codepoint substitution we cannot read.
  function simpleUnicode(stream) {
    if(!stream || stream.dict?.has(PDFLib.PDFName.of("UseCMap")) ||
        !(stream.getContentsSize()<=65536))return;
    const bytes=PDFLib.decodePDFRawStream(stream).getBytes(32769);
    if(!bytes.length || bytes.length>32768)return;
    const s=String.fromCharCode(...bytes).replace(/%[^\r\n]*/g,"");
    if(/usecmap|begincid|beginnotdef/i.test(s))return;
    const pieces=s.split(/\b(?:begincodespacerange|endcodespacerange|endcmap)\b/);
    if(pieces.length!==4 || !/^\s*<[0-9a-f]{2}>\s*<[0-9a-f]{2}>\s*$/i.test(pieces[1]))return;
    const map=new Map();
    const tokens=pieces[2].replace(/[<>]/g," $& ").trim().split(/\s+/);
    let i=0;
    function field(size) {
      if(tokens[i++]!=="<")return NaN;
      const h=tokens[i++];
      if(h?.length!==size || !/^[0-9a-f]+$/i.test(h) || tokens[i++]!==">")return NaN;
      return parseInt(h,16);
    }
    while(i<tokens.length){
      const count=Number(tokens[i++]),kind=tokens[i++];
      if(!Number.isInteger(count) || count<1 || count>256 ||
          (kind!=="beginbfchar" && kind!=="beginbfrange"))return;
      for(let j=0;j<count;j++){
        const a=field(2),b=kind==="beginbfchar"?a:field(2),u=field(4);
        if(!(a<=b && u>=0 && u+b-a<=65535) || u<=0xdfff && u+b-a>=0xd800)return;
        for(let slot=a;slot<=b;slot++){
          if(map.has(slot))return;
          map.set(slot,String.fromCharCode(u+slot-a));
        }
      }
      if(tokens[i++]!=="end"+kind.slice(5))return;
    }
    if(map.size)return map;
  }
  function legacyCopyMap(font) {
    const key=PDFLib.PDFName.of;
    if(String(font.get(key("Subtype")))!=="/Type1")return;
    const family=stripSubset(font.lookup(key("BaseFont"))?.decodeText?.());
    const symbol=/^AdvP(?:i[12]|SMP\d+|S?[\da-f]{5,6})$/i.test(family);
    if(!symbol && !/^(?:AdvTimes(?:-[ib])?|AdvTTR|AdvT377|AdvPSSym|AdvOT[\da-f]{8}(?:\.[BI]+)?\+e[01])$/i.test(family))return;
    // Require an embedded program and consistent physical metrics.
    const descriptor=font.lookup(key("FontDescriptor"));
    if(!descriptor || !["FontFile","FontFile3"].some(k=>descriptor.get(key(k)) instanceof PDFLib.PDFRef))return;
    const first=font.lookup(key("FirstChar"))?.asNumber(),last=font.lookup(key("LastChar"))?.asNumber();
    const widths=font.lookup(key("Widths"));
    if(!(first>=0 && last>=first && last<=255 && Number.isInteger(first) && Number.isInteger(last) &&
        widths instanceof PDFLib.PDFArray && widths.size()===last-first+1))return;
    const width=i=>i>=first && i<=last ? widths.lookup(i-first).asNumber()/1000 : 0;
    const enc=font.lookup(key("Encoding")),unicode=font.lookup(key("ToUnicode"));
    if((symbol || family==="AdvPSSym") && !unicode && String(enc)==="/WinAnsiEncoding"){
      const map=new Map();
      let changed=false;
      for(let i=Math.max(first,32);i<=last;i++){
        if(!(width(i)>0))continue;
        // The high WinAnsi positions 127-159 are not Latin-1. A partial
        // replacement would lose the other symbols on a reference page.
        if(i>=127 && i<160)return;
        const c=String.fromCharCode(i);
        const value=PDFLayout.legacyGlyph({fontName:family,c}).c;
        if(value!==c)changed=true;
        map.set(i,value);
      }
      if(changed)return map;
      return;
    }
    const slots=PDFLayout.encodingOf(font)?.entries;
    if(!slots?.size || slots.size>256)return;
    if(family.startsWith("AdvTimes")){
      // Some CFF subsets name glyphs C65, C66, ... . A numerical name
      // alone says nothing. Check the encoding and characteristic advances
      // for ff, ffi and fi before accepting the standard text slots.
      if(unicode || enc.has(key("BaseEncoding")) || slots.size!==1 || slots.get(128)!=="/C128" ||
          ![128,129,174].every(i=>PDFLayout.legacyBodySlot(family,i,width(i))))return;
      const map=new Map();
      for(let i=first;i<=last;i++){
        const advance=width(i);
        if(!(advance>0))continue;
        if(i>=32 && i<=126)map.set(i,String.fromCharCode(i));
        else {
          const c=PDFLayout.legacyBodySlot(family,i,advance);
          if(c)map.set(i,c);
          else if(i===208 && advance===1)map.set(i,"—");
        }
      }
      return map;
    }
    // A missing operator can be the only undisclosed slot in an
    // otherwise valid map. A Differences index is not a character code
    // shared between publications. Decode the glyph name of this font.
    const known=PDFLayout.subsetUnicode(font,true);
    if(!unicode){
      if(known?.size===slots.size && !enc.has(key("BaseEncoding")) &&
          [...known.keys()].every(i=>width(i)>0))return known;
      return;
    }
    const map=simpleUnicode(unicode);
    if(!map)return;
    let changed=false;
    for(const [i,name]of slots){
      if(!(width(i)>0))continue;
      if(!map.has(i) && known?.has(i)){
        const recovered=known.get(i);
        if(family==="AdvTTR" && !((name==="/C252" && recovered==="ü") ||
           (name==="/C23" && recovered==="©" && Math.abs(width(i)-.802)<.006)))continue;
        map.set(i,recovered);
        changed=true;
      }else if(symbol){
        // Some legacy symbol CMaps explicitly repeat their Latin slot.
        // Require agreement of glyph name, byte and prior mapping before
        // consulting the same face-specific table used during reading.
        const c=map.get(i);
        const named=({"/braceleft":"{","/asciitilde":"~","/exclamdown":"¡"})[name]
          || (/^\/[A-Za-z]$/.test(name) && name[1]);
        if(!c || c!==named || c.charCodeAt(0)!==i)continue;
        const value=PDFLayout.legacyGlyph({fontName:family,c}).c;
        if(value!==c){map.set(i,value);changed=true;}
      }else if(family.startsWith("AdvOT")){
        const from=map.get(i);
        if(!from || !/^[\ue000-\uf8ff]$/.test(from) ||
            name.toLowerCase()!=="/uni"+from.charCodeAt(0).toString(16))continue;
        const value=PDFLayout.legacyGlyph({fontName:family,c:from}).c;
        if(value!==from){map.set(i,value);changed=true;}
      }
    }
    if(changed)return map;
  }
  const legacyFaces=new WeakMap();
  function legacyRef(doc,face,used) {
    const source=doc.context.lookup(face.ref);
    if(!(source instanceof PDFLib.PDFDict))return;
    if(!legacyFaces.has(source)){
      const map=legacyCopyMap(source);
      legacyFaces.set(source,map?{map}:null);
    }
    const entry=legacyFaces.get(source);
    if(!entry || used && [...used].some(i=>!entry.map.has(i)))return;
    if(!entry.ref){
      const slots=new Map(Array.from(entry.map,([slot,c])=>[slot.toString(16).padStart(2,"0"),c]));
      entry.ref=mappedFace(doc,face,slots);
    }
    return entry.ref;
  }
  function referenceResources(source) {
    const key=PDFLib.PDFName.of,doc=source.doc,original=source.node.Resources();
    // Scanned and re-imposed papers can wrap an entire reference page
    // in several Form XObjects. Copy only paths to repaired resources,
    // sharing the original compressed bytes. Bound malformed graphs and
    // never mutate objects also referenced by the source page.
    const memo=new Map();
    let remaining=192;
    function visit(res,depth) {
      if(!(res instanceof PDFLib.PDFDict) || depth>6)return res;
      let changed;
      for(const type of ["Font","XObject"]){
        const group=res.lookup(key(type));
        if(!(group instanceof PDFLib.PDFDict))continue;
        let copy;
        for(const [k,ref]of group.entries()){
          let next;
          if(type==="Font")next=legacyRef(doc,{ref,wide:false});
          else {
            const form=doc.context.lookup(ref);
            if(!(form instanceof PDFLib.PDFRawStream) ||
               String(form.dict.get(key("Subtype")))!=="/Form")continue;
            if(!memo.has(form)){
              if(remaining--<=0)break;
              memo.set(form,null);
              const base=form.dict.lookup(key("Resources"));
              const child=visit(base,depth+1);
              if(base!==child){
                const dict=form.dict.clone(doc.context);
                dict.set(key("Resources"),child);
                memo.set(form,doc.context.register(PDFLib.PDFRawStream.of(dict,form.getContents())));
              }
            }
            next=memo.get(form);
          }
          if(!next)continue;
          copy??=group.clone(doc.context);
          copy.set(k,next);
        }
        if(copy){
          changed??=res.clone(doc.context);
          changed.set(key(type),copy);
        }
      }
      return changed || res;
    }
    try { return visit(original,0); }
    catch { return original; }
  }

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
      if(!entry)return legacyRef(doc,face,used) || face.ref;
      if([...used].some(code=>!entry.map.has(code)))return face.ref;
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
  // assignment for this particular ASCII character. A display number
  // can also use the same digit and parenthesis slots in MacRoman.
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
        }else if(String(encoding)!=="/WinAnsiEncoding" &&
            !(String(encoding)==="/MacRomanEncoding" && /^[()0-9]$/.test(g.c)))return;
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
  const macMarks=new Map([[208,"–"],[209,"—"],[210,"“"],[211,"”"],[212,"‘"],[213,"’"],[222,"fi"],[223,"fl"]]);
  const namedLigatures=new Map([["/fi","fi"],["/fl","fl"]]);
  function retainedSlot(doc,variants,code,text,advance) {
    if(!variants || variants.size<2 || variants.size>12 || code<0 || code>255 ||
       !text || !(advance>0) || !Number.isFinite(advance))return;
    const name=PDFLib.PDFName.of;
    let descriptor,encoding,first,identical=true,eligible=0;
    const explicit=[];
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
        if(!id && (String(base)==="/WinAnsiEncoding" || String(base)==="/MacRomanEncoding")){
          const marks=String(base)==="/WinAnsiEncoding"?ansiMarks:macMarks;
          const expected=code>=33 && code<=126 ? String.fromCharCode(code) : marks.get(code);
          if(expected && expected===text.normalize("NFKC"))explicit.push(ref);
        }
        first??=ref;
      }
    } catch {return;}
    if(first && identical)return {ref:first,wide:false};
    if(eligible && explicit.length===eligible)return {ref:explicit[0],wide:false};
  }

  // Separate equation forms may each embed their own byte-for-byte
  // copy of a Type 1 subset. Prove equivalence without decompressing a
  // program, trusting its name, or applying this to ordinary page text.
  function identicalSubset(doc,variants) {
    if(!variants || variants.size<2 || variants.size>12)return;
    const {PDFName,PDFNumber,PDFArray,PDFDict,PDFRawStream,PDFRef}=PDFLib;
    const name=PDFName.of;
    const simple=v=>v instanceof PDFName || v instanceof PDFNumber || v instanceof PDFRef;
    function fields(d,omit=[]){
      if(!(d instanceof PDFDict) || d.keys().length>32)return;
      const list=[];
      for(const [key,value] of d.entries()){
        if(omit.includes(key))continue;
        if(!simple(value) && !(value instanceof PDFArray && value.size()<=512 &&
            value.asArray().every(simple)))return;
        list.push([String(key),String(value)]);
      }
      return JSON.stringify(list);
    }
    let first;
    try{
      for(const ref of variants.values()){
        const d=doc.context.lookup(ref);
        if(String(d.get(name("Subtype")))!=="/Type1")return;
        const desc=d.lookup(name("FontDescriptor")),enc=d.lookup(name("Encoding"));
        const file=desc.lookup(name("FontFile"));
        if(!(file instanceof PDFRawStream) || file.getContentsSize()>131072)return;
        const bytes=file.getContents();
        const keys=[fields(d,[name("FontDescriptor"),name("Encoding")]),fields(desc,[name("FontFile")]),
          enc instanceof PDFName?String(enc):fields(enc),fields(file.dict)];
        if(!bytes.length || !keys.every(Boolean))return;
        if(first && (keys.some((v,i)=>v!==first.keys[i]) || bytes.length!==first.bytes.length ||
            !bytes.every((b,i)=>b===first.bytes[i])))return;
        first??={keys,bytes,ref};
      }
    }catch{return;}
    return first && {ref:first.ref,wide:false};
  }

  // Some publishers use two dictionaries for the same unembedded
  // standard Type 1 face. An untouched byte then refers to exactly the
  // same built-in glyph. Collect the union of *all* differences first,
  // including form resources, and decline any non-standard candidate.
  const baseFont=/^(?:(?:Helvetica|Courier)(?:-(?:Bold|Oblique|BoldOblique))?|Times-(?:Roman|Italic|Bold|BoldItalic)|Symbol)$/;
  function baseSlots(doc,variants,family) {
    if(!baseFont.test(family) || !variants || variants.size<2 || variants.size>12)return;
    const {PDFRef,PDFName,PDFDict,PDFArray,PDFNumber}=PDFLib,name=PDFName.of;
    let face;
    const excluded=new Set();
    try{
      for(const ref of variants.values()){
        if(!(ref instanceof PDFRef))return;
        const f=doc.context.lookup(ref);
        if(!(f instanceof PDFDict) || String(f.get(name("Subtype")))!=="/Type1" ||
           f.lookup(name("BaseFont"))?.decodeText?.()!==family ||
           ["FontDescriptor","Widths","FirstChar","LastChar","ToUnicode","FontMatrix","CharProcs"].some(k=>f.has(name(k))))return;
        face??={ref,wide:false,standard:true};
        if(!f.has(name("Encoding")))continue;
        const enc=f.lookup(name("Encoding"));
        if(!(enc instanceof PDFDict) || enc.has(name("BaseEncoding")))return;
        const diff=enc.lookup(name("Differences"));
        if(!(diff instanceof PDFArray) || diff.size()>512)return;
        let code=-1;
        for(const item of diff.asArray()){
          if(item instanceof PDFNumber){
            code=item.asNumber();
            if(!Number.isInteger(code) || code<0 || code>255)return;
          }else{
            if(!(item instanceof PDFName) || code<0 || code>255)return;
            excluded.add(code++);
          }
        }
      }
    }catch{return;}
    return code=>Number.isInteger(code) && code>=32 && code<=255 && !excluded.has(code)?face:undefined;
  }
  function commonBase(doc,variants,cache,family,code){
    if(!baseFont.test(family))return;
    if(!cache.has(family))cache.set(family,baseSlots(doc,variants.get(family),family));
    return cache.get(family)?.(code);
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
    const checked=new Set(),standards=new Map();
    for(const band of bands) {
      const {impression}=band;
      const records=[],fonts=new Map(),bars=new Map();
      let failed=false;
      for(const g of impression.glyphs) {
        if(nested.get(g.face)===null && !checked.has(g.face)){
          checked.add(g.face);
          const same=identicalSubset(doc,variants.get(g.face));
          if(same)nested.set(g.face,same);
        }
        const face=hasSubsetTag(g.face)?
          (nested.get(g.face) || nested.has(g.face) && sharedSlot(doc,variants.get(g.face),g)):
          resolveFace(direct,g.face) || commonBase(doc,variants,standards,g.face,g.code);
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
      // A watermark between the expression and its number belongs to the
      // page. Add the proven reading once in PDF invisible text mode. Do
      // not redraw either the glyphs or the fraction rules in this case.
      const selectionOnly=!!impression.selectionOnly;
      if(selectionOnly && (!band.physicalLatex || art.length))continue;
      const entry={rules:impression.rules,art,latex:band.physicalLatex||band.latex||"",selectionOnly};
      entry.paint=page=>{
        if(entry.keepSource)return;
        for(const font of fonts.values())font.name=page.node.newFontDictionary("Equation",font.ref);
        const stream=["q",inv+" cm",entry.latex?"/Formula << /Alt <feff"+hexText(entry.latex)+"> >> BDC":"/Formula BMC"];
        if(!selectionOnly && entry.vectorRules) {
          stream.push("0 g");
          for(const {x,y,r,w} of entry.rules)stream.push([x,y-w/2,r-x,w].map(fmt).join(" ")+" re f");
        }
        stream.push((selectionOnly?"BT 3":"BT 0")+" Tr 0 Tc 0 Tw 100 Tz 0 Ts");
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
          if(g.clip){
            const [x,y,r,b]=g.clip;
            stream.push("ET q "+[x,y,r-x,b-y].map(fmt).join(" ")+" re W n BT");
          }
          stream.push(fmt(g.k??1)+" 0 "+fmt(g.shear||0)+" -1 "+fmt(g.x)+" "+fmt(g.y)+" Tm <"+slot+"> Tj");
          if(g.clip)stream.push("ET Q BT");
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
             l.ocr || l.rotation || l.tableCell || (l.identifier && !l.inlineKept) || !l.glyphBoxes?.length))continue;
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
  // A spacing accent may be painted before or after a letter. Match it
  // to the nearest overprinted letter, not to the previous text slot.
  // All matrices and codes stay intact, including those in a second
  // font. Order just the two absolute paint commands for copy/paste.
  function accentedRun(line,records,text,mapped=false) {
    if(!(line.size>0))return;
    const marks={"\u0060":"\u0300","´":"\u0301","ˆ":"\u0302","˜":"\u0303","˘":"\u0306",
      "˙":"\u0307","¨":"\u0308","˚":"\u030a","˝":"\u030b","ˇ":"\u030c","¸":"\u0327","˛":"\u0328"};
    const matched=new Map(),hidden=new Set(),skip=new Set();
    for(const [i,g] of records.entries()){
      const accent=stripSubset(g.family || "")==="AdvP4C4E59";
      const lost=accent && g.txt==="\x13";
      const tilde=accent && g.txt==="~";
      const value=lost ? "\u0301" : accent && g.txt==="€" ? "\u0308" : tilde ? "\u0303" : marks[g.txt];
      if(!value)continue;
      // Metal type replaces i with a dotless stem under the acute. The
      // stem is narrower and its accent can start further to the left.
      const stem=b=>lost && b.txt==="ı" && g.x<=b.x && b.x-g.x<.14*line.size;
      const candidates=[records[i-1],records[i+1]].filter(b=>b && /^\p{L}$/u.test(b.txt) &&
        (!tilde || /^[nN]$/.test(b.txt)) && (stem(b) || Math.abs(g.x-b.x)<line.size*(accent?.081:.18) &&
        (b.txt+value).normalize("NFC").length===1));
      if(candidates.length!==1 || matched.has(candidates[0]))return;
      const base=candidates[0];
      if(lost){
        // The control byte is absent from some reader extractions.
        // Confirm the underlying vowel at the same source coordinate.
        if(!/^[aeiouAEIOUı]$/.test(base.txt) || !line.glyphBoxes?.some(([c,x])=>
          c===base.txt && Math.abs(x-base.x)<.22))return;
        hidden.add(base);
      }
      skip.add(g);
      matched.set(base,{...g,as:value});
    }
    if(!matched.size)return;
    const arranged=[],proof=[];
    for(const g of records){
      if(skip.has(g))continue;
      if(arranged.length && g.x<arranged.at(-1).x-line.size*.45)return;
      arranged.push(hidden.has(g) && g.txt==="ı" ? {...g,as:"i"} : g);
      proof.push(mapped ? g.as || g.txt : g.txt);
      if(matched.has(g)){
        arranged.push(matched.get(g));
        if(!hidden.has(g))proof.push(matched.get(g).as);
      }
    }
    // Extraction can put a combining mark on the wrong letter. Require
    // identical base text, and identical inventories of all visible marks.
    const key=s=>{
      const u=plain(s.replace(/[\u0060ˆˇ˙˜]/gu,c=>marks[c])).normalize("NFKD").replace(/\s/gu,"");
      return u.replace(/\p{M}/gu,"")+"\0"+(u.match(/\p{M}/gu)||[]).sort().join("");
    };
    if(key(proof.join(""))===key(text))return arranged;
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
    if(/[\x13€\u0060ˆ˜~ˇ˙¸˛˘˝¨´˚]/u.test(source)){
      const paired=accentedRun(line,records,text);
      if(paired)return paired;
    }
    if(/[\p{M}ˇˆ˙¨´˚¸˛˘˝]/u.test(source)){
      // A combining accent is often printed to the left of the base's
      // origin or the following comma. Do not reorder these operators.
      const parts=s=>{
        const t=plain(s).normalize("NFKD").replace(/\s/gu,"");
        return [t.replace(/\p{M}/gu,""),(t.match(/\p{M}/gu)||[]).sort().join("")];
      };
      const [a,marks]=parts(source),[b,expected]=parts(text);
      if(a===b && marks===expected && records.every((g,i)=>!i || g.x>=records[i-1].x-line.size*.85)){
        // A spacing cedilla may be drawn over the preceding letter after
        // that letter has advanced. Keep the original glyph coordinates
        // and font. Only its extracted Unicode is a combining character.
        if(!/[¨´˚¸˛˘˝]/u.test(source) || !/\p{M}/u.test(line.text.normalize("NFD")))return records;
        const accents={"¨":"\u0308","´":"\u0301","˚":"\u030a","¸":"\u0327",
          "˛":"\u0328","˘":"\u0306","˝":"\u030b"};
        return records.map((g,i)=>i && Object.hasOwn(accents,g.txt) && /^\p{L}$/u.test(records[i-1].txt) ?
          {...g,as:accents[g.txt]} : g);
      }
    }
    if(plain(painted)===text)return glyphs;
    // A clipped caption below a table can just graze the last row.
    // Use its vertical separation only if the cell is otherwise an
    // exact match, including each independently observed glyph origin.
    if(line.tableCell && line.rect && line.size>0 && line.glyphBoxes?.length>=3 &&
        records.length>line.glyphBoxes.length){
      const bottom=line.rect[3];
      const cell=glyphs.filter(g=>g.baseline<=bottom);
      if(cell.length===line.glyphBoxes.length && plain(cell.map(g=>g.txt).join(""))===text &&
          cell.every((g,i)=>g.family===cell[0].family &&
            Math.abs(g.baseline-cell[0].baseline)<.1 &&
            g.baseline>line.rect[1]+line.size*.4 && g.baseline<bottom-line.size*.1 &&
            g.txt===line.glyphBoxes[i][0] && Math.abs(g.x-line.glyphBoxes[i][1])<.2) &&
          glyphs.every(g=>g.baseline<=bottom ||
            g.baseline>bottom+line.size*.22 && g.family!==cell[0].family))return cell;
    }
    // Match the complete independently extracted line before replaying
    // a legacy symbol (range dash, dagger, plus sign or ligature). Keep
    // the original font and glyph code. Only its copied Unicode changes.
    if(typeof PDFLayout!=="undefined" && PDFLayout.legacyGlyph){
      const corrected=glyphs.map(g=>{
        const c=g.hint || (g.txt==="◦" && stripSubset(g.family)==="MTSY" ? "°" :
          PDFLayout.legacyGlyph({fontName:g.family,c:g.txt}).c);
        return c===g.txt || !c ? g : {...g,as:c};
      });
      if(plain(corrected.map(g=>g.as||g.txt).join(""))===text)return corrected;
      // A single row may contain both a separately painted ring (Å)
      // and a legacy minus slot. Check their combined reading only
      // when every printed origin also agrees with the reader.
      if(line.tableCell && /[˚´¨ˇ]/u.test(source) && corrected.some(g=>g.as && g.as!==g.txt) &&
         line.glyphBoxes?.length===corrected.length && corrected.every((g,i)=>
           Math.abs(g.x-line.glyphBoxes[i][1])<Math.min(.72,line.size*.10))){
        const paired=accentedRun(line,corrected,text,true);
        if(paired)return paired;
      }
      // The reader can drop a control-coded asterisk between two
      // affiliation marks. It must be printed in the exact named slot
      // and the rest of the independently read byline must match.
      if(line.identifier && /<sup>[^<]*,<\/sup>\s*,/.test(line.text) &&
         line.glyphBoxes?.length+1===corrected.length){
        const k=corrected.findIndex(g=>g.hint==="*" && stripSubset(g.family)==="AdvMacms" &&
          (/^[\x01-\x1f]$/.test(g.txt) || g.txt==="*" && g.as==="*" && /^(?:0[1-9a-f]|1[\da-f])$/i.test(g.code)));
        if(k>0 && corrected[k-1].txt==="," && corrected[k+1]?.txt===","){
          const others=corrected.filter((_,i)=>i!==k);
          if(others.every((g,i)=>Math.abs(g.x-line.glyphBoxes[i][1])<.6) &&
              plain(others.map(g=>g.as||g.txt).join(""))===text)return corrected;
        }
      }
    }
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
    if(!slots || slots.length!==glyphs.length)return;
    if(line.tableCell && slots.every(s=>Number.isFinite(s[1]) && Number.isFinite(s[2]) && Number.isFinite(s[4])) &&
       glyphs.every(g=>Number.isFinite(g.baseline))){
      const compactText=text.replace(/\s+/gu,"");
      const slotText=plain(slots.map(s=>s[0]).join("")).replace(/\s+/gu,"");
      const recText=plain(records.map(g=>g.as||g.txt).join("")).replace(/\s+/gu,"");
      if(slotText===compactText || recText===compactText){
        const taken=new Set(),ordered=[];
        const tol=Math.min(.72,Math.max(.45,line.size*.10));
        for(const [c,sx,sy0,,sy1] of slots){
          const hits=glyphs.filter(g=>!taken.has(g) && plain(g.as||g.txt)===plain(c) &&
            Math.abs(g.x-sx)<=tol && g.baseline>=sy0-.35 && g.baseline<=sy1+.35);
          if(hits.length!==1){ordered.length=0;break;}
          taken.add(hits[0]);
          ordered.push(hits[0]);
        }
        if(ordered.length===slots.length)return recText===compactText ? records : ordered;
      }
    }
    if(plain(slots.map(s=>s[0]).join(""))!==text)return;
    const corrections=[];
    for(let i=0;i<slots.length;i++) {
      const [c,x]=slots[i],g=glyphs[i];
      if(!Number.isFinite(x) || Math.abs(x-g.x)>Math.min(.72,line.size*.10))return;
      if(plain(g.txt)===plain(c))continue;
      // Some table fonts draw the degree sign in a circle or control
      // slot. Keep its original ink. Require both the observed encoding
      // and a temperature unit in the independently decoded cell.
      if(line.tableCell && c==="°" && /^[CFK]$/.test(slots[i+1]?.[0]) &&
          ((g.txt==="◦" && /^CMSY\d+$/.test(stripSubset(g.family)) && parseInt(g.code,16)===2) ||
           (g.txt==="\x0e" && stripSubset(g.family)==="AdvMT_SY" && parseInt(g.code,16)===14))){
        corrections.push([i,c]);
        continue;
      }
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
  // Some symbol fonts omit a glyph from both the decoded string and
  // the searchable layer. Matching two such strings cannot prove that
  // erasing the line is safe. Search inside otherwise empty word gaps
  // for connected ink present only in the full render. Keep the source
  // appearance and add selection only if the gap contains unexplained ink.
  function occupiedGap(full,base,w,h,x0,scale,line,edges,y0=0) {
    if(!line.identifier || !(line.size>0) || !line.glyphBoxes?.length)return false;
    const em=line.size*scale;
    const pad=Math.max(1,Math.ceil(.072*em)), minWidth=Math.max(2,.09*em);
    const gaps=line.glyphBoxes.filter(g=>g[0]?.trim() && g[3]>g[1]).sort((a,b)=>a[1]-b[1]);
    const different=(i,j)=>{
      const n=(i+j*w)*4;
      return Math.abs(full[n]-base[n])>48 || Math.abs(full[n+1]-base[n+1])>48 ||
        Math.abs(full[n+2]-base[n+2])>48;
    };
    let end=edges[0],last;
    for(const slot of gaps){
      const [,x,,r]=slot, previous=last;
      last=slot;
      const l=Math.max(edges[0],Math.ceil(end+pad));
      const right=Math.min(edges[2],Math.floor(x*scale-x0-pad));
      end=Math.max(end,r*scale-x0);
      if(right-l<minWidth)continue;
      // The ascender of an italic f can reach into the following word
      // space. Exempt only the narrow top stroke that connects all the
      // way back to that glyph. A separate star or accent still blocks.
      const top = previous?.[0]==="f" ? previous[2]*scale-y0 : -Infinity;
      const edge = previous?.[3]*scale-x0;
      let join = top + em*.27 >= edges[1] && previous[3] > previous[1];
      const joined = i => {
        for(let j=Math.max(edges[1],Math.floor(top-em*.2));j<Math.min(edges[3],top+em*.27);j++)
          if(different(i,j))return true;
        return false;
      };
      if(join)for(let i=Math.max(0,Math.floor(edge)-1);i<l && join;i++)join=joined(i);
      let ink=0,columns=0;
      for(let i=l;i<right;i++){
        if(join)join=i<edge+.27*em && joined(i);
        let count=0;
        for(let j=edges[1];j<edges[3] && j<h;j++){
          if(join && j>=top-em*.2 && j<top+em*.27)continue;
          if(different(i,j))count++;
        }
        if(count){columns++;ink+=count;}
        else columns=ink=0;
        if(columns>=minWidth && ink>=Math.max(5,em*em*.012))return true;
      }
    }
    return false;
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
    if(!edges || occupiedGap(a,c,w,h,x0,scale,line,edges,y0))return null;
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

  // Some publishers emphasize just the country prefix or a volume
  // number with a thin outline. A missing glyph would disqualify the
  // entire line. Only replay an opaque matching stroke when its width
  // is already in page units. A scaled Form needs its original paint.
  function retainedStroke(st,ctx,scale,transform,inForm) {
    if(st.textRenderingMode!==2 || inForm || st.font?.isType3Font ||
       st.fillAlpha!==1 || st.strokeAlpha!==1 || st.fillColor!==st.strokeColor ||
       !Number.isFinite(st.lineWidth) || st.lineWidth<=0 || st.lineWidth>.30 ||
       !(scale>0) || !transform || ctx.getLineDash?.().length)return;
    const cap=["butt","round","square"].indexOf(ctx.lineCap);
    const join=["miter","round","bevel"].indexOf(ctx.lineJoin);
    const limit=ctx.miterLimit;
    if(cap<0 || join<0 || !Number.isFinite(limit) || limit<1 || limit>1000)return;
    const m=ctx.getTransform();
    if([m.a,m.b,m.c,m.d].every((v,i)=>Math.abs(v/scale-transform[i])<1e-5))
      return {width:st.lineWidth,cap,join,limit};
  }
  function setTextPaint(stream,g,mode) {
    const next=g.selectionOnly?3:g.stroke?2:0;
    if(next!==mode)stream.push(next+" Tr");
    if(next===2){
      const {width,cap,join,limit}=g.stroke;
      stream.push(fmt(width)+" w",cap+" J",join+" j",fmt(limit)+" M","[] 0 d",g.color+" RG");
    }
    return next;
  }
  // Some mastheads print a normal font and then trace each letter with
  // separate paths. A raster outline behind a vector glyph looks hollow.
  // Match a whole uppercase row, including every counter and its paint.
  function outlinedCaps(line,glyphs,paths,clean,scale) {
    const boxes=line.glyphBoxes;
    if(!paths?.length || !boxes || boxes.length<4 || glyphs.length!==boxes.length ||
        paths.length<boxes.length || paths.length>4*boxes.length)return;
    const {width,color,cap,join,limit}=paths[0],em=line.size;
    if(!(width>.01 && width<em*.096 && cap>=0 && join>=0 && limit>=1 && limit<=1000) || glyphs.some((g,i)=>
        g.stroke || g.color!==color || g.txt!==boxes[i][0] || Math.abs(g.x-boxes[i][1])>.12*em))return;
    const matched=new Set();
    for(const p of paths){
      if(p.color!==color || p.width!==width || p.cap!==cap || p.join!==join || p.limit!==limit)return;
      const [l,t,r,b]=p.box;
      const index=boxes.findIndex(([,x,y,X,Y])=>l>=x-.06*em && r<=X+.06*em && t>=y-.14*em && b<=Y+.04*em);
      if(index<0)return;
      if(b-t>.54*em && r-l>(boxes[index][3]-boxes[index][1])*.28)matched.add(index);
    }
    if(matched.size!==boxes.length)return;
    const pad=1+width*scale/2;
    const x=Math.floor(Math.min(...paths.map(p=>p.box[0]))*scale-pad);
    const y=Math.floor(Math.min(...paths.map(p=>p.box[1]))*scale-pad);
    const w=Math.ceil(Math.max(...paths.map(p=>p.box[2]))*scale+pad)-x;
    const h=Math.ceil(Math.max(...paths.map(p=>p.box[3]))*scale+pad)-y;
    if(x<0 || y<0 || w<=0 || h<=0 || w*h>120000 || x+w>clean.width || y+h>clean.height)return;
    const pixels=clean.getContext("2d").getImageData(x,y,w,h).data;
    // Disallow tinted backgrounds, rules or unrelated artwork. Only the
    // verified contours may occupy this otherwise white rectangle.
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const k=(j*w+i)*4;
      if(pixels[k]>252 && pixels[k+1]>252 && pixels[k+2]>252 && pixels[k+3]===255)continue;
      if(!paths.some(({box:[l,t,r,b]})=>i+x>=l*scale-pad && i+x<=r*scale+pad &&
          j+y>=t*scale-pad && j+y<=b*scale+pad))return;
    }
    return {bounds:[x,y,w,h],stroke:{width,cap,join,limit}};
  }
  // Keep table rows in the PDF reader's local reading frame. Mixed
  // pages can also contain horizontal cells at the same local origin.
  // Only the visible layer and the clipping test use page coordinates.
  function addRow(bins,row){
    const [,t,,b]=row.line.rect;
    for(let i=Math.floor((t-2)/12);i<=Math.floor((b+2)/12);i++){
      if(!bins.has(i))bins.set(i,[]);
      bins.get(i).push(row);
    }
  }
  function sideTables(layout,covered){
    const frames=[];
    for(const {local,cells} of layout.tableFrames||[]){
      const rows=[],bins=new Map();
      for(const {line,box} of cells){
        if(!line.tableCell || line.ocr || line.shadowOf || !line.glyphBoxes?.length ||
           !(line.size>0) || !box?.every(Number.isFinite))continue;
        const [l,t,r,b]=box;
        if(r<=l || b<=t || covered.some(([x,y,z,w])=>
            Math.min(z,r)-Math.max(x,l)>.35 && Math.min(w,b)-Math.max(y,t)>.35))continue;
        const row={line,box,glyphs:[]};
        addRow(bins,row);
        rows.push(row);
      }
      if(rows.length)frames.push({local,bins,rows});
    }
    return frames;
  }
  // Two adjacent rows often touch at a ring above A or an ion
  // subscript. Verify the table as a unit. Every pixel which would
  // disappear on the text-free canvas must be explained by a matched
  // glyph. Rules, shading and diagrams remain on both canvases.
  function sideInkBounds(local,rows,ctx,clean,scale){
    let l=clean.width,t=clean.height,r=0,b=0,pad=2;
    for(const {box,line} of rows){
      l=Math.min(l,box[0]*scale); t=Math.min(t,box[1]*scale);
      r=Math.max(r,box[2]*scale); b=Math.max(b,box[3]*scale);
      pad=Math.max(pad,Math.ceil(line.size*scale*.31)+1);
    }
    const x=Math.floor(l)-pad,y=Math.floor(t)-pad;
    const w=Math.ceil(r)+pad-x,h=Math.ceil(b)+pad-y;
    if(x<0 || y<0 || w<=0 || h<=0 || x+w>clean.width || y+h>clean.height ||
       w*h>1800000)return;
    const mask=new Uint8Array(w*h);
    const [a,b1,c,d,e,f]=local;
    // Quarter turns are orthogonal. The transpose maps an extracted
    // local glyph box back to the screen after subtracting the offset.
    const point=(u,v)=>[(a*(u-e)+b1*(v-f))*scale-x,(c*(u-e)+d*(v-f))*scale-y];
    let work=0;
    for(const {line} of rows){
      const margin=Math.max(1,line.size*scale*.21);
      for(const [ch,u,v,U,V]of line.glyphBoxes){
        if(!ch?.trim())continue;
        const [x1,y1]=point(u,v),[x2,y2]=point(U,V);
        const i=Math.floor(Math.min(x1,x2)-margin),j=Math.floor(Math.min(y1,y2)-margin);
        const I=Math.ceil(Math.max(x1,x2)+margin),J=Math.ceil(Math.max(y1,y2)+margin);
        if(!(i>=0 && j>=0 && I<=w && J<=h) || (work+=(I-i)*(J-j))>6000000)return;
        for(let m=j;m<J;m++)mask.fill(1,m*w+i,m*w+I);
      }
    }
    const full=ctx.getImageData(x,y,w,h).data;
    const base=clean.getContext("2d").getImageData(x,y,w,h).data;
    let ink=0;
    for(let i=0;i<mask.length;i++){
      const k=4*i;
      if(Math.abs(full[k]-base[k])<=3 && Math.abs(full[k+1]-base[k+1])<=3 &&
         Math.abs(full[k+2]-base[k+2])<=3)continue;
      if(!mask[i] || i<w || i>=w*(h-1) || !((i+1)%w) || !(i%w))return;
      ink++;
    }
    if(ink>rows.length)return [x,y,w,h];
  }
  function keepSideTables(frames,ctx,clean,scale,kept){
    for(const {local,rows} of frames){
      const pending=[];
      let exact=true;
      for(const {line,glyphs:records} of rows){
        const glyphs=retainedGlyphs(line,records);
        if(!glyphs)continue;
        const slots=line.glyphBoxes.filter(g=>g[0]?.trim());
        exact &&= slots.length===glyphs.length && glyphs.every((g,i)=>
          Math.abs(g.x-slots[i][1])<.68 && g.baseline>=slots[i][2]-.35 &&
          g.baseline<=slots[i][4]+.35 && !g.face.codes && !g.stroke);
        pending.push(glyphs);
      }
      const bounds=exact && pending.length===rows.length && sideInkBounds(local,rows,ctx,clean,scale);
      if(bounds)ctx.drawImage(clean,...bounds,...bounds);
      for(const glyphs of pending){
        if(!bounds)for(const g of glyphs)g.selectionOnly=true;
        kept.push(glyphs);
      }
    }
  }
  // Retained headings and labels already have visible ink. Add native
  // selection only for an exact single-line response, isolated from every
  // replacement and every other selection layer.
  function unchangedHeadings(layout,blocks,results,references) {
    const out=new Set();
    if(!Array.isArray(results))return out;
    for(const [i,block] of (layout.blocks||[]).entries()){
      if(block.text!==results[i] || block.lines?.length!==1 || block.rotation ||
         block.flowGroup?.parts?.length>1 || layout.scanned)continue;
      const line=block.lines[0];
      if(!line?.rect || line.text!==block.text || line.rotation || line.ocr || line.shadowOf ||
         line.equation || line.tableCell || line.identifier || line.bitmapRects?.length ||
         references.has(line) || layout.displayLines?.has(line) || !(line.size>0) ||
         !line.glyphBoxes?.length || line.glyphBoxes.length>36)continue;
      const title=FulltextText.plain(line.text).trim();
      const [l,t,r,b]=line.rect;
      const inside=pattern=>layout.equationRegions?.some(({role,rect})=>pattern.test(role) &&
        rect && rect[0]*2<l+r && rect[2]*2>l+r && rect[1]*2<t+b && rect[3]*2>t+b);
      const numbered=block.ai?.role==="paragraph_title" &&
        /^[1-9]\d{0,2}(?:\.\d{1,2}){1,4}\.?[ \t]+[A-Z][A-Za-z0-9]{1,23}$/u.test(title);
      const symbols=block.keywordRow && line.text.replace(/<sub>(?:[xyz]|\d{1,2})<\/sub>$/u,"");
      const keyword=block.keywordRow && (/^[A-Z]\.\s+[A-Z][A-Z0-9-]{1,12}$/u.test(title) ||
        /^(?:[A-Z][a-z]?){2,12}$/u.test(symbols) && /[a-z]/u.test(symbols) &&
        symbols.match(/[A-Z][a-z]?/gu).every(FulltextText.isElementSymbol));
      const label=/^(?:\([a-zA-Z0-9]\)\s*)?[A-Za-z][A-Za-z0-9]{1,11}$/u.test(title) &&
        inside(/^(?:image|figure|chart|picture)$/);
      const journal=b<layout.height*.12 && inside(/^header$/) &&
        (/^[A-Z]{3,12}$/u.test(title) ||
         /^[A-Z][A-Za-z.,\d \t()[\]:–-]+$/u.test(title) && /\((?:19|20)\d{2}\)/u.test(title) &&
          /\d+\s*[–-]\s*\d+/u.test(title));
      if(!(numbered || keyword || label || journal))continue;
      if(!(l>=0 && t>=0 && l<r && t<b && r<=layout.width && b<=layout.height))continue;
      const touches=box=>box && box[0]<r+.5 && box[2]>l-.5 && box[1]<b+.5 && box[3]>t-.5;
      if(blocks.some(z=>touches(z.printBox) || touches(z.box) || touches(z.rect) || touches(z.eraseRect)) ||
         layout.lines?.some(other=>other!==line && touches(other.rect)) ||
         layout.displayBands?.some(z=>touches(z.fullRect||z.eqRect)) ||
         layout.figureLabels?.some(z=>touches(z.rect)))continue;
      out.add(line);
    }
    return out;
  }

  // An angle glyph can be emitted after the rest of an axis title.
  // Require its own native one-glyph line inside the measured gap.
  function axisAngle(line,lines) {
    const title=/^(\d{1,2})\s+\((?:deg\.?|degrees?|°)\)$/iu.exec(line.text);
    if(!title || !lines)return line;
    const boxes=line.glyphBoxes.filter(g=>g[0]?.trim()),n=title[1].length;
    if(boxes[n]?.[0]!=="(" || boxes.slice(0,n).map(g=>g[0]).join("")!==title[1])return line;
    const left=boxes[n-1],right=boxes[n];
    const pieces=lines.filter(l=>l.text==="θ" && l.glyphBoxes?.length===1 &&
      !l.ocr && !l.identifier && !l.tableCell && !l.shadowOf && !l.rotation && !l.bitmapRects?.length &&
      Math.abs(l.size-line.size)<.1*line.size && l.glyphBoxes.every(([ch,x,t,r,b])=>
        ch==="θ" && x>=left[3]-.25 && r>x && r<=right[1]+.25 &&
        Math.abs(t+b-left[2]-left[4])<line.size*.28));
    if(pieces.length!==1)return line;
    boxes.splice(n,0,pieces[0].glyphBoxes[0]);
    return {...line,text:title[1]+"θ"+line.text.slice(n),glyphBoxes:boxes};
  }

  // A retained plot stays in the page image. Let the normal native glyph
  // matcher add selection only, never the HTML fallback or a second image.
  // Rotated line boxes are in page coordinates but their glyphs are local.
  function plotSelections(layout,blocks,rows,bins,frames) {
    const plots=[],neighbors=new Map();
    if(layout.scanned || !layout.plotText?.length)return plots;
    const occupied=[...rows.map(r=>r.line.rect),...frames.flatMap(f=>f.rows.map(r=>r.box)),
      ...(layout.figureLabels||[]).map(l=>l.rect),
      ...(layout.displayBands||[]).map(v=>v.fullRect||v.eqRect),
      ...blocks.flatMap(v=>[v.printBox,v.box,v.rect,v.eraseRect,...(v.lines||[]).map(l=>l.rect)]),
      ...(layout.blocks||[]).map(v=>v.rect)].filter(Boolean);
    for(const {line,local} of layout.plotText){
      if(!line?.rect || !line.text || !line.glyphBoxes?.length || !(line.size>0) ||
         line.ocr || line.identifier || line.tableCell || line.equation || line.shadowOf ||
         line.bitmapRects?.length || line.glyphBoxes.length>96)continue;
      const [l,t,r,b]=line.rect;
      if(!(l>=0 && t>=0 && r>l && b>t && r<=layout.width && b<=layout.height) ||
         occupied.some(box=>{
           const [x,y,u,v]=box,h=Math.min(v,b)-Math.max(t,y);
           if(Math.min(u,r)-Math.max(l,x)<=.25 || h<=.25)return false;
           // Letter boxes on tightly spaced, aligned legend rows can
           // share a sliver of leading. Never relax any other exclusion.
           const prior=neighbors.get(box);
           return !prior || local || prior.text===line.text || Math.abs(x-l)>.5 ||
             Math.abs(prior.size-line.size)>.2 || h>Math.min(1,.16*(b-t),.16*(v-y));
         }))continue;
      let index=bins,rect=line.rect;
      if(local){
        const [a,h,c,d,e,f]=local;
        if(local.length!==6 || a || d || Math.abs(h)!==1 || c!==-h ||
           e!==(h>0?layout.height:0) || f!==(h<0?layout.width:0))continue;
        rect=[Math.min(c*t,c*b)+e,Math.min(h*l,h*r)+f,Math.max(c*t,c*b)+e,Math.max(h*l,h*r)+f];
        let frame=frames.find(a=>a.local.every((v,i)=>v===local[i]));
        if(!frame)frames.push(frame={local,bins:new Map(),rows:[]});
        index=frame.bins;
      }
      const row={line:{...(local ? line : axisAngle(line,layout.lines)),rect},plot:true,glyphs:[]};
      addRow(index,row);
      occupied.push(line.rect);
      if(!local)neighbors.set(line.rect,line);
      plots.push(row);
    }
    return plots;
  }

  // Page resources can name an Identity-H parent while the renderer
  // reports the subset in its single descendant. This alias is valid
  // only for a hidden plot label, never a paragraph or a painted glyph.
  function plotFaces(source,faces) {
    const out=new Map(),key=PDFLib.PDFName.of;
    try {
      const fonts=source.node.Resources()?.lookup(key("Font"));
      for(const [id,ref] of fonts?.entries()||[]){
        const font=fonts.lookup(id);
        if(String(font.get(key("Subtype")))!=="/Type0")continue;
        const children=font.lookup(key("DescendantFonts"));
        const child=children?.size?.()===1 && children.lookup(0);
        const alias=child && child.lookup(key("BaseFont"))?.decodeText?.();
        if(!hasSubsetTag(alias))continue;
        const desc=child.lookup(key("FontDescriptor"));
        const match=ref instanceof PDFLib.PDFRef && !faces.has(alias) &&
          String(font.get(key("Encoding")))==="/Identity-H" &&
          font.lookup(key("BaseFont"))?.decodeText?.()===stripSubset(alias)+"-Identity-H" &&
          font.lookup(key("ToUnicode")) instanceof PDFLib.PDFRawStream &&
          desc?.lookup(key("FontName"))?.decodeText?.()===alias &&
          ["FontFile2","FontFile3"].some(k=>desc.lookup(key(k)) instanceof PDFLib.PDFRawStream) &&
          (!out.has(alias) || out.get(alias)?.ref===ref);
        out.set(alias,match ? {ref,wide:true,plotAlias:true} : null);
      }
    }catch{out.clear();}
    return out;
  }

  const axisName=/^([A-Za-z]{3,}(?:[ \t]+[A-Za-z]+)*)[ \t]+(?:\([^()[\]]{1,16}\)|\[[^()[\]]{1,16}\])$/u;
  // The unit can contain an independently raised character or an
  // unresolvable font. Isolate its delimiters before considering just
  // the complete name. Never infer the missing unit or alter the image.
  function plotPrefix(line,records,slots) {
    const match=axisName.exec(line.text);
    if(!match)return;
    const prefix=plain(match[1]),n=prefix.length;
    // A raised degree circle can be drawn as a path in an otherwise
    // empty slot. A bare C or F would misstate a temperature label.
    const gap=slots.length===records.length && /^Temperature\s+\(\s+[CF]\)$/iu.test(line.text) &&
      slots[n+1]?.[1]-slots[n]?.[3]>=.25*line.size;
    if(!gap && Math.abs(slots.length-records.length)!==1)return;
    const ordered=records.slice().sort((a,b)=>a.x-b.x);
    const open=ordered[n],close=ordered.at(-1);
    const aligned=(g,s)=>g && s && g.txt===s[0] && !g.as && !g.face.wide && Math.abs(g.x-s[1])<.45 &&
      g.baseline>s[2] && g.baseline<=s[4]+.2;
    if(slots.length<n+3 || !/^[([]$/u.test(open?.txt) || slots.map(s=>s[0]).join("")!==line.text.replace(/\s+/gu,"") ||
       !aligned(open,slots[n]) || !aligned(close,slots.at(-1)) ||
       slots[n-1][3]+.5>=open.x || open.x+.9>=close.x ||
       ordered.slice(n+1,-1).some(g=>g.x<=open.x+.45 || g.x>=close.x-.45))return;
    return {prefix,glyphs:ordered.slice(0,n),slots:slots.slice(0,n)};
  }

  // The reader normalizes a few scientific glyphs before assigning
  // boxes. Match only the corresponding encoded forms from showText.
  // Keep the ordinary script, geometry and complete-line checks below.
  function plotSymbols(line,records) {
    const slots=line.glyphBoxes.filter(g=>g[0]?.trim());
    if(slots.length>=3 && records.length===2*slots.length){
      // A complete label may be painted twice. Collapse only two
      // strictly identical copies of every glyph, never a partial run.
      const pairs=records.slice().sort((a,b)=>a.x-b.x);
      const single=pairs.filter((_,i)=>i%2===0);
      if(single.every((a,i)=>{
        const b=pairs[2*i+1];
        return !a.stroke && !b.stroke && a.face.ref===b.face.ref && a.family===b.family &&
          a.x===b.x && a.baseline===b.baseline && a.tm===b.tm && a.size===b.size &&
          a.color===b.color && a.code===b.code && a.txt===b.txt && a.as===b.as;
      }))return {slots,glyphs:single};
      return;
    }
    if(records.length!==slots.length || /^Temperature\s+\(\s+[CF]\)$/iu.test(line.text))
      return plotPrefix(line,records,slots);
    const raw=slots.map(g=>g[0]).join("");
    const label=FulltextText.plain(line.text).replace(/\s+/gu,"");
    const marks=/^[με](’’|[’”]):/u.exec(raw)?.[1];
    const prime=marks && label===raw[0]+(marks==="’"?"′":"″")+raw.slice(1+marks.length);
    if(!prime && raw!==label)return;
    const glyphs=records.slice().sort((a,b)=>a.x-b.x);
    let changed=false;
    for(let i=0;i<glyphs.length;i++){
      const g=glyphs[i],ch=slots[i][0];
      if(g.as)continue;
      const mapped=!g.face.wide || g.face.plotAlias;
      if(mapped && prime && i>0 && i<=marks.length && g.txt===ch){
        const mark=marks.length===2?"′":label[1];
        slots[i]=[mark,...slots[i].slice(1)];
        glyphs[i]={...g,txt:mark,as:mark};
      }else if(mapped && g.txt==="µ" && ch==="μ"){
        glyphs[i]={...g,txt:ch,as:ch};
      }else if(g.txt==="℃" && ch==="°C"){
        // Preserve the original single-code font mapping, including the
        // check for unmapped Identity-H below.
        glyphs[i]={...g,txt:ch};
      }else continue;
      changed=true;
    }
    if(changed)return {glyphs,slots};
  }

  function plan(source,layout,blocks,results) {
    const references=new Set(layout.refLines||[]);
    const headings=unchangedHeadings(layout,blocks,results,references);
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
      if(line.shadowOf)continue;
      if(!(display || headings.has(line) || line.identifier || line.tableCell || references.has(line) || badges.has(line) || isFolio(line,layout) ||
        (layout.equationRegions||[]).some(o=>o.role==="table" && l>=o.rect[0]-1 && r<=o.rect[2]+1 && t>=o.rect[1]-1 && b<=o.rect[3]+1)))continue;
      if(covered.some(([x,y,z,w])=>Math.min(z,r)-Math.max(x,l)>1 && Math.min(w,b)-Math.max(y,t)>(b-t)*.35))continue;
      const row={line,display,heading:headings.has(line),glyphs:[]};rows.push(row);
      addRow(bins,row);
    }
    // The HTML fallback for references flattens fractions and indices.
    // Never use it as a second text layer on a display equation.
    const fallback=rows.filter(r=>!r.display && !r.heading && !badges.has(r.line)).map(r=>r.line);
    const frames=sideTables(layout,covered);
    const captureFrames=frames.slice();
    const plots=plotSelections(layout,blocks,rows,bins,captureFrames);
    if(!rows.length && !frames.length && !plots.length)return null;
    let faces,plotAliases;
    try {faces=faceMap(source);} catch {return {fallback};}
    const kept=[];
    const headers = rows.filter(({line})=>line.identifier && line.rect[3]<layout.height*.22 &&
      line.glyphBoxes?.length>=4 && /^[A-Z]{4,45}$/.test(plain(line.text)));
    const outlines=new Map();
    if(headers.length)capture.outline=(gfx,args,scale)=>{
      try {
        const st=gfx.current,ctx=gfx.ctx,rect=args[2];
        if(gfx.groupLevel || !gfx.contentVisible || !rect || rect.length!==4 ||
           !(args[1]?.[0]?.length>=12) || st.strokeAlpha!==1 || !/^#[\da-f]{6}$/i.test(st.strokeColor) ||
           !(st.lineWidth>0 && st.lineWidth<1.6))return;
        const m=ctx.getTransform();
        if([m.a,m.b,m.c,m.d].some((v,i)=>Math.abs(v/scale-layout.transform[i])>1e-5) ||
            m.a<=0 || m.d>=0 || m.b || m.c || ctx.getLineDash?.().length)return;
        const box=[(m.a*rect[0]+m.e)/scale,(m.d*rect[3]+m.f)/scale,
          (m.a*rect[2]+m.e)/scale,(m.d*rect[1]+m.f)/scale];
        for(const {line} of headers){
          const [l,t,r,b]=line.rect;
          if(box[0]<l-.5 || box[2]>r+.5 || box[1]<t-line.size*.14 || box[3]>b+.4)continue;
          if(!outlines.has(line))outlines.set(line,[]);
          const list=outlines.get(line);
          if(list.length<=4*line.glyphBoxes.length)list.push({box,width:st.lineWidth,
            color:st.strokeColor.slice(1).match(/../g).map(x=>fmt(parseInt(x,16)/255)).join(" "),
            cap:["butt","round","square"].indexOf(ctx.lineCap),
            join:["miter","round","bevel"].indexOf(ctx.lineJoin),limit:ctx.miterLimit});
        }
      }catch{/* Leave unsupported paint in the page background. */}
    };
    const areas=nativeDisplays(layout,covered);
    const stats={eligible:areas.length,replayed:0};
    let fail=false,nested,bitmap,markers;
    const identityForms=new Map();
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
    const variants=new Map(),common=new Map(),slotNames=new Map(),standards=new Map();
    function retainedHint(face,font,code,text) {
      if(face.wide || face.codes || !source.doc || !PDFLayout.subsetUnicode ||
           !/^(?:Adv(?:Macms|MacMthSyN|P4C4E59|P4C4E74|P4C4E46|PSSym|T377|TTR)|MathematicalPi-(?:One|Three)|Universal-(?:GreekwithMathPi|NewswithCommPi))$/.test(stripSubset(font)))return;
      if(!slotNames.has(face.ref)){
        const dict=source.doc.context.lookup(face.ref);
        slotNames.set(face.ref,PDFLayout.subsetUnicode(dict,true));
      }
      const ch=slotNames.get(face.ref)?.get(code);
      if(ch && ch!==text)return ch;
    }
    // For repeated Type 1 names resolve only encoding-invariant slots.
    // A page may legitimately use two incompatible subsets of a font.
    function alternate(font,code,unicode,advance){
      if(!source.doc || !Number.isInteger(code) ||
         !hasSubsetTag(font.name) && !baseFont.test(font.name))return;
      nested??=formFaces(source,variants,identityForms);
      if(!variants.has(font.name))return;
      if(baseFont.test(font.name))return commonBase(source.doc,variants,standards,font.name,code);
      const key=font.name+"\0"+code+"\0"+unicode+"\0"+advance;
      if(!common.has(key)){
        const refs=variants.get(font.name);
        common.set(key,sharedSlot(source.doc,refs,{code,c:unicode,x:0,r:advance*1000,k:1,em:1000}) ||
          retainedSlot(source.doc,refs,code,unicode,advance) || identicalSubset(source.doc,refs));
      }
      return common.get(key);
    }
    function capture(gfx,items,viewport,math,inForm=false) {
      if(fail || !gfx || !gfx.contentVisible)return;
      try {
        const st=gfx.current, f=st.font;
        if(!f || st.textRenderingMode===3)return;
        const stroke=st.textRenderingMode===2 &&
          retainedStroke(st,gfx.ctx,viewport.scale,layout.transform,inForm);
        // A fill-and-stroke operator still describes a single glyph.
        // The extra symbols below are eligible for invisible labels only.
        const labelOnly=plots.length && !stroke && st.textRenderingMode===2 && !f.isType3Font &&
          (inForm || hasSubsetTag(f.name) && stripSubset(f.name)==="Symbol") &&
          st.fillAlpha===1 && st.strokeAlpha===1 && st.fillColor===st.strokeColor &&
          st.lineWidth>0 && st.lineWidth<=(inForm ? .30 : .35) && !gfx.ctx.getLineDash?.().length;
        const eligible=!gfx.groupLevel && !f.vertical && (st.textRenderingMode===0 || stroke || labelOnly) &&
          st.fontDirection===1 && st.fillAlpha>=.99 && /^#[\da-f]{6}$/i.test(st.fillColor);
        const direct=eligible && (!inForm && f.isType3Font ? bitmapFace() :
          inForm ? (nested??=formFaces(source,variants,identityForms)).get(f.name) : resolveFace(faces,f.name));
        const embedded=eligible && inForm && !direct && identityForms.get(f.name);
        const marker=eligible && !inForm && f.isType3Font && !direct;
        if(!direct && !areas.length && !embedded && !marker &&
           !(eligible && (hasSubsetTag(f.name) || baseFont.test(f.name))))return;
        const {multiply,inverse,point}=math;
        const m=gfx.ctx.getTransform();
        // PDF.js uses null for an identity text matrix before the first
        // explicit Tm. One such operator must not disable the whole page.
        const screen=multiply([1/viewport.scale,0,0,1/viewport.scale,0,0],
          multiply([m.a,m.b,m.c,m.d,m.e,m.f],st.textMatrix || [1,0,0,1,0,0]));
        // Retain the real PDF text matrix for output. Rotate only the
        // coordinates used to compare a glyph with its table cell.
        const user=multiply(inverse(layout.transform),screen);
        const [a,b,c,d]=user;
        let view=screen,index=bins;
        if(Math.abs(screen[1])+Math.abs(screen[2])>.01 || screen[0]<=0 || screen[3]>=0){
          for(const frame of captureFrames){
            const local=multiply(frame.local,screen);
            if(Math.abs(local[1])+Math.abs(local[2])<=.01 && local[0]>0 && local[3]<0){
              view=local;index=frame.bins;break;
            }
          }
          if(view===screen)return;
        }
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
          const bearing=inForm ? Math.max(.5,Math.min(1.25,.15*h)*viewport.scale) : .5;
          if(!gfx.groupLevel && clip){
            const [sx,sy]=view===screen ? [x,y] : point(screen,xx,dy);
            if(sx*viewport.scale<clip[0]-bearing || sx*viewport.scale>=clip[2]+.5 ||
               sy*viewport.scale<clip[1]-.5 || sy*viewport.scale>=clip[3]+.5)continue;
          }
          const area=view===screen && areas.find(({rect:[l,t,r,b]})=>x>=l && x<r && mid>=t && mid<b);
          const candidates=index.get(Math.floor(mid/12));
          const contains=({line:{rect:[l,t,r,b]}})=>x>=l-.65 && x<r+.1 && mid>=t-.4 && mid<=b+.4;
          const matchesSlot=r=>r.line.glyphBoxes?.some(([ch,gx0,gy0,gx1,gy1])=>
            Math.abs(gx0-x)<.68 && y>=gy0-.45 && y<=gy1+.7 &&
            (!g.unicode?.trim() || ch===g.unicode || PDFLayout.legacyGlyph?.({fontName:f.name,c:g.unicode})?.c===ch));
          const row=candidates?.find(r=>!badges.has(r.line) && contains(r) && matchesSlot(r)) ||
            candidates?.find(r=>!badges.has(r.line) && contains(r)) || candidates?.find(contains);
          if(!row && !area)continue;
          if(labelOnly && (!row?.plot || !direct || area || !inForm && st.lineWidth>h*.05)){
            if(area)area.unsafe=true;
            continue;
          }
          if(stroke && (!direct || area || row.display ||
              !(row.plot || row.line.identifier || references.has(row.line)))){
            if(area)area.unsafe=true;
            continue;
          }
          let face=direct || eligible && row?.plot && !inForm && hasSubsetTag(f.name) &&
            (plotAliases??=plotFaces(source,faces)).get(f.name) ||
            eligible && alternate(f,g.originalCharCode,g.unicode||"",g.width*st.fontMatrix[0]);
          if(!face && !area && row?.line.identifier && !row.display){
            if(embedded)face=embedded;
            else if(marker && /^[0-9,;]$/.test(g.unicode) && g.originalCharCode===g.unicode.charCodeAt(0))
              face=(markers??=affiliationSlots(source)).get([g.originalCharCode,st.fontMatrix[0],g.width].join("/"));
          }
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
          // Supply only the verified slot's copy text. A cloned ToUnicode
          // map preserves the original subset, glyph and advance in tables.
          const ligature=!face.codes && !face.wide && (
            PDFLayout.legacyBodySlot?.(f.name,g.originalCharCode,g.width*st.fontMatrix[0]) ||
            (g.originalCharCode===35 || g.originalCharCode===49) &&
              PDFLayout.publisherMark?.(stripSubset(f.name),g.originalCharCode,g.width*st.fontMatrix[0],g.unicode));
          const txt=face.codes ? face.codes.get(g.originalCharCode) : ligature ||
            (PDFLayout.texMinus(f.name,g.originalCharCode) ? "−" : g.unicode);
          if(face.codes && (!row?.line.tableCell || !txt))continue;
          const record={x,face,txt,family:f.name,size:fmt(st.fontSize),color,
            tm:mat.map(fmt).join(" "),code:g.originalCharCode.toString(16).padStart(face.wide?4:2,"0")};
          if(stroke)record.stroke=stroke;
          if(face.codes || ligature || face.affiliation)record.as=txt;
          else if(row){
            const mark=row.line.legendMarks?.find(m=>m.fontName===f.name && m.code===g.originalCharCode && Math.abs(m.x-x)<.2);
            record.hint=mark?.c || retainedHint(face,f.name,g.originalCharCode,txt);
          }
          if(row?.line.tableCell || row?.heading || row?.plot)record.baseline=y;
          if(area)area.glyphs.push({...record,mid,h,advance:step*view[0]*st.textHScale});
          if(row?.line.identifier && record.hint==="*" && stripSubset(f.name)==="AdvMacms"){
            record.txt=record.as=record.hint;
            record.advance=step*view[0]*st.textHScale;
          }
          if(row?.line.identifier && record.hint==="\u0301" && stripSubset(f.name)==="AdvP4C4E59")
            record.txt="\x13";
          if(row && record.txt?.trim() && (!/[\uFFFD\uE000-\uF8FF]/.test(record.txt) ||
              PDFLayout.legacyGlyph && PDFLayout.legacyGlyph({fontName:f.name,c:txt}).c!==txt))row.glyphs.push(record);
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
      const select = (line,glyphs) => {
        // A line has exactly one selection layer, including lines whose
        // visible pixels must remain in the background.
        kept.push(glyphs);
        const index=fallback.indexOf(line);
        if(index!==-1)fallback.splice(index,1);
      };
      for(const {line,display,heading,plot,glyphs:records} of rows.concat(plots)){
        const art=table.get(line);
        if(done.has(line) || line.ocr || line.bitmapRects?.length && !art)continue;
        const marks=plot && plotSymbols(line,records);
        const expected=marks?.prefix ? {...line,text:marks.prefix,glyphBoxes:marks.slots} : line;
        let glyphs=retainedGlyphs(expected,marks?.glyphs || (art?.slots.length ? [...records,...art.slots] : records));
        if(!glyphs)continue;
        if(art?.extra.length)glyphs=glyphs.concat(art.extra).sort((a,b)=>a.x-b.x);
        // Classify unknown slots after independent line reconciliation.
        // A verified fi, fl or ft ligature can now use the original vector
        // glyph just like the lines before and after it.
        const keepInk=line.identifier && glyphs.some(g=>
          (!g.txt || /[\uFFFD\uE000-\uF8FF\x00-\x1f]/.test(g.txt)) && !g.hint && !g.as);
        if(heading || plot){
          // Reject even a single missing, shifted or conflicting glyph.
          // A failed check leaves exactly the original background.
          const slots=marks?.slots || line.glyphBoxes.filter(g=>g[0]?.trim());
          if(glyphs.length!==slots.length || glyphs.some((g,i)=>{
            const [ch,x,t,,b]=slots[i];
            return g.txt!==ch || g.as && g.as!==ch || !(Math.abs(g.x-x)<.45 &&
              g.baseline>t && g.baseline<=b+.2);
          }))continue;
          // A CID is not a Unicode value. Two passes through the same
          // unmapped Identity-H font can agree on the same spurious text.
          const unmapped=g=>g.face.wide && !g.as &&
            !(source.doc?.context.lookup(g.face.ref)?.lookup?.(PDFLib.PDFName.of("ToUnicode")) instanceof PDFLib.PDFRawStream);
          if(glyphs.some(unmapped)){
            // Preserve an independently readable axis name, never half a
            // unit, expression or heading. All ink stays on the background.
            const name=plot && axisName.exec(line.text);
            if(!name)continue;
            const word=plain(name[1]);
            glyphs=glyphs.slice(0,word.length);
            if(glyphs.some(unmapped) || glyphs.map(g=>g.txt).join("")!==word)continue;
          }
        }
        if(heading || plot || display || keepInk || line.preserveInk){
          // Keep the visible ink intact, including non-text bars and
          // adjacent scripts. Use original glyph codes for selection.
          for(const g of glyphs)g.selectionOnly=true;
          select(line,glyphs);
          continue;
        }
        // A Base-14 font may use different outlines on another OS. Keep
        // the source ink, but use the exact Form positions for selection.
        let shape=line;
        if(line.identifier && line.glyphBoxes?.length){
          // The affiliation star was proved by its original font slot,
          // the adjacent commas and the rest of the byline above.
          const extra=glyphs.filter(g=>g.as==="*" && g.hint==="*" && g.advance>0 && g.advance<line.size);
          const badge=Array.from(badges).find(b=>line.rect[0]>b.rect[0] && line.rect[0]<b.rect[2] &&
            line.rect[1]>=b.rect[1]-1 && line.rect[3]<=b.rect[3]+1);
          if(extra.length || badge){
            const boxes=line.glyphBoxes.slice();
            for(const g of extra)boxes.push(["*",g.x,line.rect[1],g.x+g.advance,line.rect[3]]);
            if(badge)boxes.push([badge.text,...badge.rect]);
            shape={...line,glyphBoxes:boxes};
          }
        }
        const bounds=glyphs.some(g=>g.face.standard) ? null : retainedBounds(ctx,clean,scale,shape);
        const outlined=bounds && outlines.has(line) && outlinedCaps(line,glyphs,outlines.get(line),clean,scale);
        pending.set(line,{bounds:outlined?.bounds || bounds,glyphs,stroke:outlined?.stroke});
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
      for(const [line,{glyphs,bounds,stroke}]of order){
        if(bounds && stroke){
          ctx.save();
          ctx.fillStyle="#ffffff";
          ctx.fillRect(...bounds);
          ctx.restore();
          for(const g of glyphs)g.stroke=stroke;
        }
        else if(bounds)ctx.drawImage(clean,...bounds,...bounds);
        else for(const g of glyphs)g.selectionOnly=true;
        select(line,glyphs);
      }
      keepSideTables(frames,ctx,clean,scale,kept);
      if(table.size){
        ctx.save();
        ctx.fillStyle="#ffffff";
        for(const [line,art]of table)if(pending.get(line)?.bounds){
          for(const box of art.clear)ctx.fillRect(...box);
        }
        ctx.restore();
      }
      if(table.standalone?.glyphs.length){
        ctx.save();
        ctx.fillStyle="#ffffff";
        for(const box of table.standalone.clear)ctx.fillRect(...box);
        ctx.restore();
        kept.push(table.standalone.glyphs);
      }
    }
    function write(doc,page){
      if(!kept.length)return;
      const names=new Map(),raw=["q BT 0 Tr 0 Tc 0 Tw 100 Tz 0 Ts"];
      const used=new Map();
      for(const row of kept)for(const g of row){
        if(g.as)continue;
        if(!used.has(g.face))used.set(g.face,new Set());
        used.get(g.face).add(parseInt(g.code,16));
      }
      const symbols=new Map();
      let lastFont,lastColor,mode=0;
      for(const row of kept)for(const g of row){
        mode=setTextPaint(raw,g,mode);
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
  return {plan,referenceResources,prepareDisplays,writeLabels,_test:{simpleUnicode,legacyCopyMap,isFolio,sideInkBounds,retainedGlyphs,retainedSlot,sharedSlot,baseSlots,identicalSubset,faceMap,formFaces,affiliationSlots,resolveFace,hasSubsetTag,cleanName,stripSubset,nativeDisplays,canReplay,inkEdges,occupiedGap,retainedStroke,outlinedCaps,setTextPaint}};
})();

