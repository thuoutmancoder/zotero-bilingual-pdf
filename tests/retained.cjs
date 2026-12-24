"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const PDFLib=require("../src/vendor/pdf-lib.min.js");
const {PDFName,PDFDocument}=PDFLib;
const ctx=vm.createContext({PDFLib,TextEncoder});
for(const f of ["fonts","inline-math","text","reading","layout","math-art","table-art","native","destinations"])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",f+".js"),"utf8"),ctx);
const {FulltextReading:R,FulltextNative:{_test:N},FulltextDestinations:D}=ctx;

test("footer page selection does not depend on a table mask or intercept numeric data",()=>{
  const folio=(text,center=300,y=757)=>({text,size:8,rect:[center-6,y,center+6,y+7],glyphBoxes:[["2"]]});
  const keep=(a, ...others)=>N.isFolio(a,{width:600,height:800,lines:[a,...others]});
  assert.ok(keep(folio("429")));
  assert.ok(keep(folio("07")));
  assert.ok(keep(folio("e04286 (17 of 22)",230)));
  assert.ok(keep(folio("2105553 (2 of 24)")));
  assert.ok(keep(folio("1",556),{...folio("Reports",75),identifier:true}));
  assert.ok(keep(folio("21934"),folio("DOI: 10.1000/abc",504)));
  for(const row of [folio("8",320,450),folio("110",80,751),folio("1",557),
    folio("0"),folio("e04286 (23 of 22)"),folio("(2)"),folio("[7]"),folio("3.5"),
    {...folio("8"),ocr:true},{...folio("9"),equation:true},{...folio("99"),rotation:90}])
    assert.equal(keep(row),false,row.text);
  assert.equal(keep(folio("102"),folio("100",180),folio("104",420)),false);
});

test("a real, well-placed operator between numbers can have two word spaces",()=>{
  const row=[{c:"7",rect:[5,7,10,14],baseline:42},{c:"1",rect:[22,7,27,14],baseline:42}];
  const allowed=(op,skip=new Map(),y=42)=>R.spacedBinary(row,skip,[13.1,y],[18.3,y],op,9);
  assert.ok(allowed("×") && allowed("∼"));
  assert.ok(!allowed("×",new Map([[0,false]])));
  assert.ok(!allowed("×",new Map(),39));
  assert.ok(!allowed(" "));
  row[1].c="x";
  assert.ok(!allowed("×"));
  row[0].c=")";row[0].baseline=38.1;
  row[1].c="G";
  assert.ok(allowed("−"));
  assert.ok(!allowed("×"));
  row[0].baseline=34;
  assert.ok(!allowed("−"));
});

test("state and equilibrium indices are restored only with an exact parallel within the same block",()=>{
  const prefix="(p<sub>CO(g)</sub>/p<sub>CO2(g)";
  const first=prefix+")</sub>eq",second=prefix+"</sub>)<sub>eq</sub>";
  assert.equal(R.repeatedIndex(first),first);
  assert.equal(R.repeatedIndex(first+" and "+second),second+" and "+second);
  const other=first+" and "+second.replace("CO2","H2O");
  assert.equal(R.repeatedIndex(other),other);
});

test("selection changes verified symbol slots, leaving ordinary letters alone",()=>{
  const line={text:"R (Ω) − ε′",size:7,glyphBoxes:[..."R(Ω)−ε′"].map((c,i)=>[c,i*4])};
  const rec=[..."R(X)\u0002e0"].map((txt,i)=>({txt,x:i*4,family:"ABCDEF+AdvP4C4E74"}));
  assert.equal(N.retainedGlyphs(line,rec).map(g=>g.as||g.txt).join(""),"R(Ω)−ε′");
  assert.ok(!rec.some(g=>g.as));
  assert.ok(!N.retainedGlyphs(line,rec.slice(1)));
  assert.ok(!N.retainedGlyphs(line,rec.map((g,i)=>i===2?{...g,x:g.x-1}:g)));
  assert.ok(!N.retainedGlyphs(line,rec.map(g=>({...g,family:"Body"}))));
  assert.ok(!N.retainedGlyphs({...line,text:"R (Ω) ÷ ε′"},rec));
  const letters=[{x:3,txt:"L"},{x:6,txt:"u"},{x:5,txt:"\u0308"},{x:8,txt:","}];
  assert.equal(N.retainedGlyphs({text:"Lu,\u0308",size:8},letters),letters);
});

test("a mixed MacRoman and WinAnsi tag shares only unchanged digits and parentheses",async()=>{
  const doc=await PDFDocument.create(),c=doc.context;
  const reg=o=>c.register(c.obj(o));
  const desc=reg({Type:"FontDescriptor",FontName:"ABCDEF+Roman"});
  const font=(Encoding,FirstChar,width=500,FontDescriptor=desc)=>reg({
    Type:"Font",Subtype:"Type1",FirstChar,LastChar:FirstChar,Widths:[width],Encoding,FontDescriptor});
  const shared=(v,encoding="MacRomanEncoding",width,descriptor)=>{
    const code=v.charCodeAt(0),w=font("WinAnsiEncoding",code),m=font(encoding,code,width,descriptor);
    return N.sharedSlot(doc,new Set([w,m]),{c:v,code,x:10,r:15,k:1,em:10});
  };
  for(const a of "(0123456789)")assert.ok(shared(a));
  assert.ok(!shared("x") && !shared("5","MacRomanEncoding",520));
  assert.ok(!shared("5","StandardEncoding"));
  assert.ok(!shared("5","MacRomanEncoding",500,reg({Type:"FontDescriptor"})));
  assert.ok(!shared("5",reg({BaseEncoding:"WinAnsiEncoding",Differences:[53,"six"]})));
});
test("copied equation fonts need identical programs, encodings, widths and descriptors",async()=>{
  const doc=await PDFDocument.create(),c=doc.context;
  const reg=s=>c.register(c.obj(s));
  function font({byte=17,width=560,ascent=750,code="plus",length=12}={}){
    const file=c.register(c.stream(Uint8Array.of(9,8,byte,6),{Length1:length}));
    const desc=reg({Type:"FontDescriptor",FontFile:file,Ascent:ascent,Flags:4,FontName:"ABCXYZ+Math"});
    const enc=reg({Type:"Encoding",BaseEncoding:"MacRomanEncoding",Differences:[43,code]});
    return reg({Type:"Font",Subtype:"Type1",BaseFont:"ABCXYZ+Math",FirstChar:43,LastChar:43,
      Widths:[width],Encoding:enc,FontDescriptor:desc});
  }
  const a=font(),b=font();
  const same=(...refs)=>N.identicalSubset(doc,new Set(refs))?.ref;
  assert.equal(same(a,b),a);
  for(const changed of [{byte:18},{width:555},{code:"minus"},{ascent:751},{length:13}]){
    assert.equal(same(a,b,font(changed)),undefined);
  }
  assert.equal(same(a,reg({Subtype:"Type1"})),undefined);
});

test("variant fonts must agree on the width, descriptor and encoding",async()=>{
  const doc=await PDFDocument.create(),c=doc.context;
  function dict(o){return c.register(c.obj(o));}
  const desc=dict({Type:"FontDescriptor"});
  const resource=(encoding,width=500,descriptor=desc,first=150)=>dict({
    Type:"Font",Subtype:"Type1",BaseFont:"AAAAAA+Sub",FontDescriptor:descriptor,
    FirstChar:first,LastChar:first,Widths:[width],Encoding:encoding
  });
  const w=PDFName.of("WinAnsiEncoding"),e=dict({BaseEncoding:"WinAnsiEncoding",Differences:[29,"minus","fi","fl"]});
  const use=(a,b,code=150,s="–",u=.5)=>N.retainedSlot(doc,new Set([a,b]),code,s,u)?.ref;
  const first=resource(w),second=resource(e);
  assert.equal(use(first,second),first);
  assert.equal(use(first,resource(e,400)),first);
  assert.equal(use(first,resource(e,400),150,"–",.777),undefined);
  assert.equal(use(first,resource(e,500,dict({}))),undefined);
  assert.equal(use(first,resource(dict({BaseEncoding:"WinAnsiEncoding",Differences:[150,"bullet"]}))),undefined);
  const lf=resource(e,500,desc,31);
  assert.equal(use(first,lf,31,"ﬂ"),lf);
  assert.equal(use(first,lf,31,"ff"),undefined);
  const narrow=resource(e,500,desc,100);
  assert.equal(use(narrow,resource(e,500,desc,100),100,"d"),narrow);
  const m=PDFName.of("MacRomanEncoding");
  const mac=resource(m,500,desc,100);
  assert.equal(use(narrow,mac,100,"d"),narrow);
  assert.equal(use(narrow,mac,100,"a"),undefined);
  assert.equal(use(narrow,resource(m,500,dict({}),100),100,"d"),undefined);
  const dash=resource(m,500,desc,208);
  assert.equal(use(first,dash,208,"–"),dash);
  assert.equal(use(resource(w,500,desc,208),dash,208,"–"),undefined);
  assert.equal(use(first,dash,208,"—"),undefined);
  const lig=resource(m,500,desc,222);
  assert.equal(use(resource(w,400,desc,222),lig,222,"ﬁ"),lig);
});

test("numeric Type 3 affiliation indices require a unique matrix, slot, program and width",async()=>{
  const doc=await PDFDocument.create(),c=doc.context,p=doc.addPage();
  const reg=o=>c.register(c.obj(o)),mask=c.register(c.stream("q Q"));
  const font=(factor,code=49,id="49")=>reg({Type:"Font",Subtype:"Type3",
    FontMatrix:[factor,0,0,factor,0,0],FirstChar:code,Widths:[26],
    Encoding:{Differences:[code,id]},CharProcs:{[id]:mask}});
  const one=font(.02);
  const slots=other=>{
    p.node.set(PDFName.of("Resources"),c.obj({Font:{A:one,B:other}}));
    return N.affiliationSlots(p);
  };
  const keys=slots(font(.03));
  assert.equal(keys.get("49/0.02/26")?.ref,one);
  assert.ok(!keys.get("49/0.02/25"));
  assert.ok(!slots(font(.02)).get("49/0.02/26"));
  assert.ok(!slots(font(.02,50,"glyph")).get("50/0.02/26"));
  assert.ok(!slots(font(.02,97,"97")).get("97/0.02/26"));
});
test("a Form cover can retain a fully embedded CID face only with a unique exact name",async()=>{
  const doc=await PDFDocument.create(),p=doc.addPage(),c=doc.context;
  const reg=o=>c.register(c.obj(o)),raw=c.register(c.stream("program"));
  const font=(options={})=>reg({Type:"Font",Subtype:"Type0",Encoding:"Identity-H",BaseFont:"CoverFace",
    ToUnicode:raw,DescendantFonts:[{FontDescriptor:{FontFile2:raw}}],...options});
  const first=font();
  const check=(inner,outer={})=>{
    const form=c.register(c.stream("q Q",{Subtype:"Form",Resources:{Font:inner}}));
    p.node.set(PDFName.of("Resources"),c.obj({Font:outer,XObject:{Cover:form}}));
    const names=new Map(),subsets=N.formFaces(p,new Map(),names);
    assert.ok(!subsets.has("CoverFace"));
    assert.ok(!names.has("coverface"));
    return names.get("CoverFace")?.ref;
  };
  assert.equal(check({A:first}),first);
  assert.equal(check({A:first,B:first}),first);
  assert.equal(check({A:first,B:font()}),undefined);
  assert.equal(check({A:first},{B:font()}),undefined);
  assert.equal(check({A:font({ToUnicode:null})}),undefined);
  assert.equal(check({A:font({Encoding:"Identity-V"})}),undefined);
  assert.equal(check({A:font({DescendantFonts:[{}]})}),undefined);
});
test("a descendant subset name resolves only through its own Identity-H parent",async()=>{
  const d=await PDFDocument.create(),p=d.addPage([275,345]),c=d.context;
  const alias="PQRZJD+AbcdefTghjyuTest";
  const font=()=>c.register(c.obj({Type:"Font",BaseFont:"PQRZJD+TghjyuTest",Subtype:"Type0",
    Encoding:"Identity-H",DescendantFonts:[{BaseFont:alias,Subtype:"CIDFontType2"}]}));
  const f=font();
  p.node.set(PDFName.of("Resources"),c.obj({Font:{F:f}}));
  assert.equal(N.formFaces(p).get(alias).ref,f);
  assert.equal(N.formFaces(p).has("Test"),false);
  p.node.set(PDFName.of("Resources"),c.obj({Font:{F:f,G:font()}}));
  assert.equal(N.formFaces(p).get(alias),null);
});

test("malformed optional link hints never prevent printing",async()=>{
  const d=await PDFDocument.create(),a=d.addPage([222,330]),b=d.addPage([222,330]),c=d.context;
  a.node.set(PDFName.of("Annots"),c.obj(123));
  b.node.set(PDFName.of("Annots"),c.obj(["bad",{Subtype:"Link",Dest:PDFLib.PDFString.of("bib5")}]));
  const pages=[1,2].map(()=>({layout:{transform:[1,0,0,1,0,0],lines:[{text:"[2] Sample"}]}}));
  assert.equal(D.inspect(pages,[a,b],{namedDests:new Map([["bib5",{}]])},{}).size,0);
});

test("charges require a raised sign after an element and carry its line break",()=>{
  const visible=new Map(),entry={start:[21,54],end:[25.2,54],operator:"−",em:6,fontName:"ABCDEF+AdvP4C4E74"};
  function pair(symbol="O"){
    return [{c:symbol,fontSize:9,baseline:50,rect:[11,48,17,57]},
      {c:"2",fontSize:6,baseline:54,rect:[17,53,21,58],lineBreakAfter:true,paragraphBreakAfter:true}];
  }
  const row=pair(),map=new Map();
  assert.ok(R.attachCharge(row,visible,map,entry));
  assert.equal(map.get(1).c,"−");assert.ok(map.get(1).lineBreakAfter && map.get(1).paragraphBreakAfter);
  assert.ok(!row[1].lineBreakAfter && !row[1].paragraphBreakAfter);
  assert.ok(!R.attachCharge(pair("o"),visible,new Map(),entry));
  assert.ok(!R.attachCharge(pair(),visible,new Map(),{...entry,fontName:"Body"}));
  assert.ok(!R.attachCharge(pair(),visible,new Map(),{...entry,start:[21,50]}));
  assert.ok(!R.attachCharge(pair(),new Map([[1,false]]),new Map(),entry));
  const sub=pair();sub[1].baseline=48;
  assert.ok(R.attachCharge(sub,visible,new Map(),entry));
  const next=pair().concat({c:"−",rect:[21,53,24,57],baseline:54});
  assert.ok(!R.attachCharge(next,visible,new Map(),entry));
});

test("control-coded glyphs are interpreted in their own font before checking the operands",()=>{
  const L=ctx.PDFLayout._test;
  assert.equal(L.decodeGlyphName("/2206","ABCDEF+LucidaSansUnicode22"),"Δ");
  assert.notEqual(L.decodeGlyphName("/2206","Garamond"),"Δ");
  const row=[{c:"Þ",fontName:"ABCDEF+AdvP4C4E74",rect:[11,12,13,18],baseline:15.2},
    {c:"G",fontName:"Body",rect:[25,15,30,24],baseline:19}];
  const ok=()=>R.spacedBinary(row,new Map(),[16,19],[23,19],"−",9,g=>L.legacyGlyph(g).c);
  assert.ok(ok());
  row[0].fontName="Other";assert.ok(!ok());
  row[0].c="h";row[0].baseline=19;row[1].c="4";
  assert.ok(R.spacedBinary(row,new Map(),[16,19],[23,19],"×",9));
});

test("a wrapped subpanel range keeps the entire printed dash on the previous row",()=>{
  const entry={start:[220,208],end:[222,208],em:8,fontName:"TeX_CM_Maths_Symbols"};
  function pair(a,b){
    return [...a,...b].map((c,i)=>{
      const first=i<a.length,x=first?220+4*(i-a.length):32+(i-a.length)*4,y=first?208:198;
      return {c,baseline:y,rect:[x,y-2,x+4,y+6],lineBreakAfter:i===a.length-1};
    });
  }
  const r=pair("(1)","(3)"),m=new Map(),v=new Map();
  assert.ok(R.wrappedRange(r,v,m,entry));
  assert.ok(m.get(2).rect[2]>226 && m.get(2).lineBreakAfter && !r[2].lineBreakAfter);
  assert.ok(R.wrappedRange(pair("(a)","(h)"),v,new Map(),entry));
  assert.ok(!R.wrappedRange(pair("(a)","and"),v,new Map(),entry));
  assert.ok(!R.wrappedRange(pair("(SAMPLE)","(h)"),v,new Map(),entry));
  assert.ok(!R.wrappedRange(pair("(a)","(h)"),v,new Map(),{...entry,start:[230,208]}));
});

test("retained text clears the stroke overhang without consuming adjacent ink or a rule",()=>{
  const w=15,h=15,a=new Uint8Array(w*h*4),b=a.slice();
  function ink(x,y,arr=a){arr[4*(y*w+x)+1]=122;}
  for(let x=0;x<w;x++){ink(x,3);ink(x,3,b);}
  for(let y=4;y<10;y++)ink(7,y);
  ink(6,4);ink(5,4);ink(4,4);ink(3,4);ink(7,2);
  const edges=()=>N.inkEdges(a,b,w,h,[4,6,11,11]);
  assert.deepEqual(Array.from(edges()),[3,4,11,11]);
  for(let x=10;x<w;x++)ink(x,8);
  assert.equal(edges(),null);
});

test("a prime after a material variable does not remap a prose apostrophe",()=>{
  const rec=[..."A’sμ’’"].map((txt,x)=>({txt,x}));
  const out=N.retainedGlyphs({text:"A’s μ″",size:8},rec);
  assert.equal(out.map(g=>g.as||g.txt).join(""),"A’sμ′′");
  assert.ok(!N.retainedGlyphs({text:"A’s μ′",size:8},rec));
});
test("a one-bit byline number must match the isolated superscript before the institution",()=>{
  const {affiliationMark}=ctx.FulltextTableArt._test;
  const g={c:"2",x:20,t:70,r:23,b:74};
  const row={size:9,rect:[20,70,140,80],identifier:true,bitmapRects:[[20,70,23,74]],
    glyphBoxes:[["2",20,70,23,74],...[..."School"].map((s,i)=>[s,24+4*i,72,28+4*i,80])]};
  assert.ok(affiliationMark(g,row));
  assert.ok(!affiliationMark({...g,c:"3"},row));
  assert.ok(!affiliationMark({...g,t:72},row));
  assert.ok(!affiliationMark(g,{...row,identifier:false}));
  assert.ok(!affiliationMark(g,{...row,bitmapRects:[]}));
  assert.ok(!affiliationMark(g,{...row,tableCell:true}));
});
test("only paired table brackets and geometrically aligned accents become vector glyphs",()=>{
  const A=ctx.FulltextTableArt._test;
  const line={rect:[20,15,25,22],size:7,text:"d",glyphBoxes:[["d",20,15,25,22]]};
  const a={c:"⟨",x:17,r:19.9,t:15,b:21},b={c:"⟩",x:25.2,r:28,t:15,b:21};
  assert.equal(A.match(a,line,[a,b]),"pair");
  assert.equal(A.match(b,line,[a,b]),"pair");
  assert.equal(A.match(a,line,[a]),undefined);
  assert.equal(A.match(a,line,[a,{...b,t:15.6}]),undefined);
  assert.equal(A.match({c:"\u0303",x:21,r:23,t:13.5,b:14.6},line,[]),"accent");
  assert.equal(A.match({c:"\u0303",x:27,r:28,t:13.5,b:14.6},line,[]),undefined);
  assert.equal(A.match({c:"σ",x:25.1,r:28,t:17,b:21},line,[]),undefined);
  assert.equal(A.match({c:"σ",x:25.1,r:28,t:17,b:21},{...line,text:"ln"},[]),"operand");
});
test("a coloured legend, rule through a glyph, or unseparated edge disables vector erasure",()=>{
  const A=ctx.FulltextTableArt._test,g={x:5,r:9,t:8,b:11},k=2;
  const w=12,h=10,data=new Uint8Array(w*h*4).fill(255);
  const canvas={width:99,height:99,getContext:()=>({getImageData:()=>({data})})};
  const isolate=()=>A.isolated(canvas,k,g);
  assert.ok(!isolate());
  for(let y=3;y<=5;y++)data.fill(0,4*(w*y+4),4*(w*y+5)-1);
  assert.ok(isolate());
  data[0]=0;assert.ok(!isolate());
  data[0]=255;data[(w*3+4)*4]=100;assert.ok(!isolate());
});
