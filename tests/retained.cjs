"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const PDFLib=require("../src/vendor/pdf-lib.min.js");
const {PDFName,PDFDocument}=PDFLib;
const ctx=vm.createContext({PDFLib,TextEncoder});
for(const f of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","inline-math","text","reading","layout","math-art","table-art","native","destinations"])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",f+".js"),"utf8"),ctx);
const {FulltextReading:R,FulltextNative:{_test:N},FulltextDestinations:D}=ctx;

test("only an exact, isolated single-line numbered title can reuse its original text layer",async()=>{
  const doc=await PDFDocument.create(),p=doc.addPage([400,650]);
  const line={text:"2.4. HRTEM",rect:[20,97,70,107],size:10,glyphBoxes:[..."2.4.HRTEM"].map((c,i)=>[c,20+i*5,97,25+i*5,107])};
  const target={text:line.text,ai:{role:"paragraph_title"},lines:[line]};
  function tryPlan({row=line,block=target,results=[line.text],others=[],removed=[],extra={}}={}){
    const layout={width:400,height:650,blocks:[{...block,lines:[row]}],lines:[row,...others],...extra};
    return ctx.FulltextNative.plan(p,layout,removed,results);
  }
  const ok=tryPlan();
  assert.ok(ok?.capture);
  assert.equal(ok.fallback.length,0);
  for(const config of [
    {results:["2.4. 透射电镜"]},{results:[]},{block:{...target,ai:{role:"text"}}},
    {row:{...line,ocr:true}},{row:{...line,equation:true}},{row:{...line,glyphBoxes:[]}},
    {others:[{rect:[68,89,90,99]}]},
    {extra:{displayBands:[{fullRect:[68,89,90,99]}]}},
    {extra:{figureLabels:[{rect:[68,89,90,99]}]}},
    {removed:[{box:[80,93,90,109],printBox:[69,93,90,109]}]}
  ])assert.equal(tryPlan(config),null);
});

test("only identical isolated panel labels, keyword abbreviations and running journal headers are selectable",async()=>{
  const doc=await PDFDocument.create(),p=doc.addPage([400,650]);
  function prepare(text,role,{row={},block={},reply=text,y=25,extra={},removed=[]}={}){
    const glyphBoxes=Array.from(text.replace(/\s+/g,""),(c,i)=>[c,20+i*5,y,25+i*5,y+9]);
    const rect=[20,y,glyphBoxes.at(-1)[3],y+9];
    const line={text,size:9,rect,glyphBoxes,...row};
    const node={lines:[line],text,rect,keywordRow:role==="keyword",...block};
    const layout={width:400,height:650,blocks:[node],lines:[line],
      equationRegions:[{role,rect:[16,20,250,70]}],...extra};
    return ctx.FulltextNative.plan(p,layout,removed,[reply]);
  }
  for(const [text,role] of [
    ["(b) CrNi","chart"],["eV","image"],["A. XRD","keyword"],["AlNiCo","keyword"],
    ["ACTA","header"],["ACTA (2020) 42:100–110","header"],["J. Phys., 5 [3] 21–24 (1998)","header"]
  ]){
    const valid=prepare(text,role);
    assert.ok(valid?.capture);
    assert.equal(valid.fallback.length,0);
    assert.equal(prepare(text,"text"),null);
    for(const bad of [
      {reply:"译文"},{row:{ocr:true}},{extra:{scanned:true}},{block:{flowGroup:{parts:[{},{}]}}},
      {removed:[{box:[21,25,28,30]}]},{extra:{figureLabels:[{rect:[21,25,28,30]}]}}
    ])assert.equal(prepare(text,role,bad),null);
  }
  for(const [text,role] of [
    ["The resulting value","image"],["Theorem","header"],["A. Investigation","keyword"],["ZzNi","keyword"],["Steel","keyword"],
    ["Fig. 2","chart"],["10.1234/example","header"]
  ])assert.equal(prepare(text,role),null);
  assert.equal(prepare("ACTA","header",{y:105,extra:{equationRegions:[{role:"header",rect:[1,95,200,125]}]}}),null);
});

test("the original title glyphs remain selectable without repainting or a second fallback layer",async()=>{
  const doc=await PDFDocument.create(),p=doc.addPage([400,650]);
  const font=doc.context.register(doc.context.obj({Type:"Font",Subtype:"Type1",BaseFont:"ABCDEF+Italic"}));
  p.node.newFontDictionary("F",font);
  const transform=[1,0,0,-1,0,650];
  const math={point:([a,b,c,d,e,f],x,y)=>[a*x+c*y+e,b*x+d*y+f],inverse:()=>transform,
    multiply:(m,n)=>[0,2,4].flatMap(i=>math.point(i===4?m:[...m.slice(0,4),0,0],n[i],n[i+1]))};
  const glyphBoxes=[..."2.4.MoSi2"].map((c,i)=>[c,20+i*5,97,25+i*5,107]);
  glyphBoxes.at(-1)[2]=101;
  const line={text:"2.4. MoSi<sub>2</sub>",rect:[20,97,65,107],size:10,glyphBoxes};
  const block={text:line.text,ai:{role:"paragraph_title"},lines:[line]};
  const layout={width:400,height:650,blocks:[block],lines:[line],transform};
  for(const mode of ["ok","shift","wrong","missing","duplicate","unknown"]){
    const change=ctx.FulltextNative.plan(p,layout,[],[line.text]);
    for(const [i,[c,x]] of glyphBoxes.entries()){
      if(i===1 && mode==="missing")continue;
      const small=i===glyphBoxes.length-1,base=small?106:104;
      const current={font:{name:mode==="unknown"?"ZXYABC+Missing":"ABCDEF+Italic"},
        textRenderingMode:0,fontDirection:1,fillAlpha:1,fillColor:"#000000",
        textMatrix:[1,0,0,1,x+(mode==="shift"?.7:0),650-base],fontSize:small?7:10,
        fontMatrix:[.001,0,0,.001,0,0],x:0,y:0,textHScale:1,textRise:0,charSpacing:0,wordSpacing:0};
      const gfx={current,contentVisible:true,ctx:{getTransform:()=>({a:1,b:0,c:0,d:-1,e:0,f:650})}};
      const g={unicode:mode==="wrong" && small?"3":c,originalCharCode:c.charCodeAt(0),width:500};
      change.capture(gfx,[g],{scale:1},math);
      if(mode==="duplicate" && i===1)change.capture(gfx,[g],{scale:1},math);
    }
    const dest=doc.addPage([400,650]);
    change.restore({drawImage:()=>assert.fail("overpaint")},{},1);
    assert.equal(change.fallback.length,0);
    change.write(doc,dest);
    if(mode!=="ok"){assert.ok(!dest.node.Contents());continue;}
    const stream=Buffer.from(PDFLib.decodePDFRawStream(dest.node.Contents().lookup(0)).decode()).toString();
    assert.equal((stream.match(/ Tj/g)||[]).length,glyphBoxes.length);
    assert.ok(stream.includes("3 Tr") && stream.includes(" 7 Tf") && stream.includes("60 544 Tm <32> Tj"));
  }
});

test("a retained axis uses its real orientation once and never paints the chart",async()=>{
  const doc=await PDFDocument.create(),page=doc.addPage([400,650]);
  page.node.newFontDictionary("F",doc.context.register(doc.context.obj({Type:"Font",Subtype:"Type1",BaseFont:"ABCDEF+Roman"})));
  const transform=[1,0,0,-1,0,650];
  const math={point:([a,b,c,d,e,f],x,y)=>[a*x+c*y+e,b*x+d*y+f],inverse:()=>transform,
    multiply:(m,n)=>[0,2,4].flatMap(i=>math.point(i===4?m:[...m.slice(0,4),0,0],n[i],n[i+1]))};
  const glyphBoxes=[..."H(Oe)"].map((c,i)=>[c,20+i*5,97,25+i*5,107]);
  for(const [local,rect,matrix] of [
    [undefined,[20,97,45,107],x=>[1,0,0,1,x,546]],
    [[0,1,-1,0,650,0],[97,605,107,630],x=>[0,1,-1,0,104,x]],
    [[0,-1,1,0,0,400],[293,20,303,45],x=>[0,-1,1,0,296,650-x]]
  ]){
    const line={text:"H (Oe)",size:10,rect,glyphBoxes};
    const layout={width:400,height:650,transform,plotText:[{line,local},{line,local}]};
    for(const bad of [{ocr:true},{equation:true},{bitmapRects:[rect]}])
      assert.equal(ctx.FulltextNative.plan(page,{...layout,plotText:[{line:{...line,...bad},local}]},[]),null);
    for(const extra of [{scanned:true},{blocks:[{rect}]},{figureLabels:[{rect}]},{displayBands:[{eqRect:rect}]}])
      assert.equal(ctx.FulltextNative.plan(page,{...layout,...extra},[]),null);
    assert.equal(ctx.FulltextNative.plan(page,layout,[{box:rect}]),null);
    for(const mode of ["ok","missing","wrong","duplicate"]){
      const plan=ctx.FulltextNative.plan(page,layout,[]);
      for(const [c,x] of glyphBoxes){
        if(mode==="missing" && c==="O")continue;
        const current={font:{name:"ABCDEF+Roman"},textRenderingMode:0,fontDirection:1,
          fillAlpha:1,fillColor:"#000000",textMatrix:matrix(x),fontMatrix:[.001,0,0,.001,0,0],
          fontSize:10,x:0,y:0,textHScale:1,textRise:0,charSpacing:0,wordSpacing:0};
        const gfx={current,contentVisible:true,ctx:{getTransform:()=>({a:1,b:0,c:0,d:-1,e:0,f:650})}};
        const glyph={unicode:mode==="wrong" && c==="O"?"Q":c,originalCharCode:c.charCodeAt(0),width:500};
        plan.capture(gfx,[glyph],{scale:1},math);
        if(mode==="duplicate" && c==="O")plan.capture(gfx,[glyph],{scale:1},math);
      }
      const dest=doc.addPage([400,650]);
      plan.restore({drawImage:()=>assert.fail("chart overpaint")},{},1);
      assert.equal(plan.fallback.length,0);
      plan.write(doc,dest);
      if(mode!=="ok"){assert.ok(!dest.node.Contents());continue;}
      const stream=Buffer.from(PDFLib.decodePDFRawStream(dest.node.Contents().lookup(0)).decode()).toString();
      assert.equal((stream.match(/ Tj/g)||[]).length,glyphBoxes.length);
      assert.ok(stream.includes("3 Tr") && stream.includes(matrix(20).join(" ")+" Tm <48> Tj"));
    }
  }
});

test("unmapped two-byte plot units preserve only the complete independently encoded label",async()=>{
  const doc=await PDFDocument.create(),page=doc.addPage([400,650]),c=doc.context;
  const cmap=c.register(c.flateStream("1 beginbfchar\n<425D> <2103>\nendbfchar"));
  const face=(name,rest)=>page.node.newFontDictionary(name,c.register(c.obj({Type:"Font",BaseFont:name,...rest})));
  face("Roman",{Subtype:"Type1"});
  face("Broken",{Subtype:"Type0",Encoding:"Identity-H"});
  face("Known",{Subtype:"Type0",Encoding:"Identity-H",ToUnicode:cmap});
  const transform=[1,0,0,-1,0,650];
  const math={point:([a,b,c,d,e,f],x,y)=>[a*x+c*y+e,b*x+d*y+f],inverse:()=>transform,
    multiply:(m,n)=>[0,2,4].flatMap(i=>math.point(i===4?m:[...m.slice(0,4),0,0],n[i],n[i+1]))};
  for(const [text,target,expected] of [
    ["Temperature T (\u425d)","\u425d","TemperatureT"],
    ["Pressure [\u425d]","\u425d","Pressure"],
    ["Temperature T (℃)","℃","TemperatureT(℃)"],
    ["Temperature T (\u425d)","T",""],["A(\u425d)B","\u425d",""],["3.4. NiAl","A",""]
  ]){
    const heading=text.startsWith("3."),glyphBoxes=[...text.replace(/\s/g,"")].map((ch,i)=>[ch,20+i*5,97,25+i*5,107]);
    const line={text,rect:[20,97,glyphBoxes.at(-1)[3],107],size:10,glyphBoxes};
    const layout={width:400,height:650,transform,...(heading?
      {blocks:[{text,lines:[line],ai:{role:"paragraph_title"}}],lines:[line]}:{plotText:[{line}]})};
    const plan=ctx.FulltextNative.plan(page,layout,[],[text]);
    for(const [ch,x] of glyphBoxes){
      const name=ch==="℃"?"Known":ch===target || ch==="\u425d"?"Broken":"Roman";
      const current={font:{name},textRenderingMode:0,fontDirection:1,fillAlpha:1,fillColor:"#000000",
        textMatrix:[1,0,0,1,x,546],fontMatrix:[.001,0,0,.001,0,0],fontSize:10,x:0,y:0,
        textHScale:1,textRise:0,charSpacing:0,wordSpacing:0};
      const gfx={current,contentVisible:true,ctx:{getTransform:()=>({a:1,b:0,c:0,d:-1,e:0,f:650})}};
      const code=ch==="℃"?0x425d:ch.charCodeAt(0);
      plan.capture(gfx,[{unicode:ch,originalCharCode:code,width:500}],{scale:1},math);
    }
    const dest=doc.addPage([400,650]);
    plan.restore({drawImage:()=>assert.fail("overpaint")},{},1);
    assert.equal(plan.fallback.length,0);
    plan.write(doc,dest);
    if(!expected){assert.ok(!dest.node.Contents());continue;}
    const data=Buffer.from(PDFLib.decodePDFRawStream(dest.node.Contents().lookup(0)).decode()).toString();
    assert.ok(data.includes("3 Tr"));
    assert.deepEqual(Array.from(data.matchAll(/<([0-9a-f]+)> Tj/ig),m=>parseInt(m[1],16)),
      [...expected].map(ch=>ch==="℃"?0x425d:ch.charCodeAt(0)));
  }
});

test("axis aliases, close legend rows and a fill-stroked Form stay hidden and unambiguous",async()=>{
  const doc=await PDFDocument.create(),c=doc.context,p=doc.addPage([400,650]);
  const font=name=>c.register(c.obj({Type:"Font",Subtype:"Type1",BaseFont:name}));
  const source=font("ABCDEF+Roman"),symbol=font("ABCXYZ+Symbol");
  const form=c.register(c.stream("q Q",{Subtype:"Form",Resources:{Font:{S:symbol}}}));
  p.node.set(PDFName.of("Resources"),c.obj({Font:{R:source},XObject:{Chart:form}}));
  const transform=[1,0,0,-1,0,650];
  const math={point:([a,b,c,d,e,f],x,y)=>[a*x+c*y+e,b*x+d*y+f],inverse:()=>transform,
    multiply:(m,n)=>[0,2,4].flatMap(i=>math.point(i===4?m:[...m.slice(0,4),0,0],n[i],n[i+1]))};
  function run(inputs,extra={}){
    const plotText=inputs.map(({text,boxes=[...text],y=100})=>({line:{text,size:10,rect:[20,y,20+boxes.length*5,y+10],
      glyphBoxes:boxes.map((ch,i)=>[ch,20+i*5,y,25+i*5,y+10])}}));
    const layout={width:400,height:650,transform,plotText,...extra};
    const plan=ctx.FulltextNative.plan(p,layout,[]);
    if(!plan)return [];
    for(const {text,raw=text,y=100,stroke,shift=0,name:custom,repeat}of inputs){
      for(const [i,ch]of [...raw].entries()){
        const name=custom || (stroke?"ABCXYZ+Symbol":"ABCDEF+Roman");
        const current={font:{name},textRenderingMode:stroke?2:0,fontDirection:1,fillAlpha:1,fillColor:"#000000",
          strokeAlpha:1,strokeColor:"#000000",lineWidth:.16,...stroke,
          textMatrix:[1,0,0,1,20+i*5+shift,650-y-7],fontMatrix:[.001,0,0,.001,0,0],fontSize:10,
          x:0,y:0,textHScale:1,textRise:0,charSpacing:0,wordSpacing:0};
        const gfx={current,contentVisible:true,ctx:{getTransform:()=>({a:1,b:0,c:0,d:-1,e:0,f:650}),getLineDash:()=>[]}};
        const code={"µ":181,"’":146,"”":148,"℃":84,"θ":3}[ch]??ch.charCodeAt(0);
        plan.capture(gfx,[{unicode:ch,originalCharCode:code,width:500}],{scale:1},math,!!stroke && !custom);
        if(repeat){
          if(repeat==="offset" && i===2)current.textMatrix[4]+=.01;
          plan.capture(gfx,[{unicode:ch,originalCharCode:code,width:500}],{scale:1},math,!!stroke && !custom);
        }
      }
    }
    const dest=doc.addPage([400,650]);
    plan.restore({drawImage:()=>assert.fail("unexpected plot paint")},{},1);
    assert.equal(plan.fallback.length,0);
    plan.write(doc,dest);
    if(!dest.node.Contents())return [];
    const data=Buffer.from(PDFLib.decodePDFRawStream(dest.node.Contents().lookup(0)).decode()).toString();
    assert.ok(data.includes("3 Tr")&&!data.includes("2 Tr"));
    return Array.from(data.matchAll(/<([0-9a-f]+)> Tj/ig),m=>parseInt(m[1],16));
  }
  for(const [mark,raw,code]of [["′","’",146],["″","”",148]]){
    const row={text:"μ"+mark+":A",boxes:["μ",raw,":","A"],raw:"µ"+raw+":A"};
    assert.deepEqual(run([row]),[181,code,58,65]);
    for(const change of [{shift:.8},{raw:"µ"+raw+":B"},{text:"μ"+mark+":B"},{raw:"u"+raw+":A"}])
      assert.deepEqual(run([{...row,...change}]),[]);
  }
  assert.deepEqual(run([{text:"μm",raw:"µm"}]),[181,109]);
  assert.deepEqual(run([{text:"5°C",raw:"5℃",boxes:["5","°C"]}]),[53,84]);
  assert.deepEqual(run([{text:"5°C",raw:"50C"}]),[]);
  assert.deepEqual(run([{text:"O′:A",raw:"O’:A",boxes:[..."O’:A"]}]),[]);
  assert.deepEqual(run([{text:"θ",stroke:{}}]),[3]);
  for(const stroke of [{strokeAlpha:.6},{lineWidth:1},{strokeColor:"#808080"},{textRenderingMode:1}])
    assert.deepEqual(run([{text:"θ",stroke}]),[]);
  assert.deepEqual(run([{text:"A"},{text:"B",y:109}]),[65,66]);
  assert.deepEqual(run([{text:"A"},{text:"B",y:108}]),[65]);
  assert.deepEqual(run([{text:"A"},{text:"A",y:109}]),[65]);
  assert.deepEqual(run([{text:"B",y:109}],{figureLabels:[{rect:[20,100,25,110]}]}),[]);
  const rate=[82,97,116,101];
  assert.deepEqual(run([{text:"Rate (g)",raw:"Rate ( )"}]),rate);
  assert.deepEqual(run([{text:"Rate ( C)",raw:"Rate (0C)"}]),rate);
  for(const raw of ["Ra e (g)","Late ( )","Rate (g ","Rate  g)","Rate    ","Rate0(g)"])
    assert.deepEqual(run([{text:"Rate (g)",raw}]),[]);
  assert.deepEqual(run([{text:"A (g)",raw:"A ( )"}]),[]);
  assert.deepEqual(run([{text:"Coil",repeat:true}]),[67,111,105,108]);
  assert.deepEqual(run([{text:"Coil",repeat:"offset"}]),[]);
  const temp={text:"Temperature ( C)"};
  assert.deepEqual(run([temp]),Array.from("Temperature",c=>c.charCodeAt(0)));
  const unsigned={text:"2 (degree)",raw:"2θ(degree)"};
  const theta={text:"θ",size:10,rect:[25,100,30,110],glyphBoxes:[["θ",25,100,30,110]]};
  assert.deepEqual(run([unsigned],{lines:[theta]}),[50,3,40,100,101,103,114,101,101,41]);
  for(const lines of [[],[theta,theta],[{...theta,ocr:true}],[{...theta,size:7}],
      [{...theta,glyphBoxes:[["θ",34,100,39,110]]}]])
    assert.deepEqual(run([unsigned],{lines}),[]);
  // Page fonts can expose their exact, embedded descendant names.
  const alias="ABCFGH+Chart",data=c.register(c.stream("embedded"));
  const registered=(opts={})=>c.register(c.obj({Type:"Font",Subtype:"Type0",BaseFont:"Chart-Identity-H",
    Encoding:"Identity-H",ToUnicode:data,DescendantFonts:[{Subtype:"CIDFontType0",BaseFont:alias,
      FontDescriptor:{FontName:alias,FontFile3:data}}],...opts}));
  const set=(fields)=>p.node.set(PDFName.of("Resources"),c.obj({Font:{R:source,...fields}}));
  const label={name:alias,text:"μ″:A",raw:"µ’’:A",boxes:[..."μ’’:A"]};
  const ref=registered();
  set({A:ref});
  assert.deepEqual(run([label]),[181,146,146,58,65]);
  for(const opts of [{ToUnicode:null},{BaseFont:"Other-Identity-H"},{Encoding:"Identity-V"},
      {DescendantFonts:[{BaseFont:alias,FontDescriptor:{FontName:"Other",FontFile3:data}}]},
      {DescendantFonts:[{BaseFont:alias,FontDescriptor:{FontName:alias}}]}]){
    set({A:registered(opts)});
    assert.deepEqual(run([label]),[]);
  }
  set({A:ref,B:registered()});
  assert.deepEqual(run([label]),[]);
  set({D:symbol});
  const direct={text:"μm",raw:"µm",name:"ABCXYZ+Symbol",stroke:{lineWidth:.304}};
  assert.deepEqual(run([direct]),[181,109]);
  for(const stroke of [{lineWidth:1},{strokeAlpha:0},{textRenderingMode:1}])
    assert.deepEqual(run([{...direct,stroke}]),[]);
  assert.ok(!c.lookup(source).has(PDFName.of("ToUnicode")));
});

test("rotated tables may replace only pixels covered by the original glyphs",()=>{
  const frame=[0,1,-1,0,650,0];
  const rows=[{box:[97,576,107,630],line:{size:10,
    glyphBoxes:[["A",20,97,25,107],["B",69,97,74,107]]}}];
  const canvas=points=>({getImageData(x,y,w,h){
    const data=new Uint8ClampedArray(w*h*4);
    for(const [u,v] of points)data[((v-y)*w+u-x)*4]=255;
    return {data};
  }});
  const clean={width:300,height:800,getContext:()=>canvas([[99,601]])};
  const glyphs=[[102,627],[102,579]];
  const probe=points=>N.sideInkBounds(frame,rows,canvas([[99,601],...points]),clean,1);
  assert.deepEqual(Array.from(probe(glyphs)),[92,571,20,64]);
  assert.equal(probe([]),undefined);
  assert.equal(probe([...glyphs,[102,600]]),undefined);
  assert.equal(probe([...glyphs,[111,571]]),undefined);
  assert.equal(N.sideInkBounds(frame,rows,canvas(glyphs),{...clean,width:108},1),undefined);
});

test("formula evidence uses only resolved, internal bibliography targets and keeps source annotations unchanged",async()=>{
  const doc=await PDFDocument.create(),page=doc.addPage([400,500]),ref=doc.addPage([400,500]);
  const str=PDFLib.PDFString.of;
  const ann=fields=>doc.context.obj({Subtype:"Link",Rect:[18,330,33,339],...fields});
  const list=doc.context.obj([ann({Dest:str("bm_bib32")}),
    ann({A:{S:"GoTo",D:str("cite.ref17")}}),ann({A:{S:"GoToR",D:str("bib52")}}),
    ann({Dest:str("bib404")}),ann({Dest:str("fig20")}),ann({Dest:str("index8")})]);
  page.node.set(PDFName.of("Annots"),list);
  const before=String(list);
  const layout={transform:[1,0,0,-1,0,500],lines:[{}],mathInk:{print:[[]]}};
  const dest=doc.context.obj([ref.ref,"Fit"]);
  const namedDests=new Map(["bm_bib32","cite.ref17","bib52","fig20","index8"].map(q=>[q,dest]));
  const helpers={readRect:a=>a.lookup(PDFName.of("Rect")).asArray().map(v=>v.asNumber()),
    pdfToDisplayRect:([x,y,r,b])=>[x,500-b,r,500-y]};
  for(let i=0;i<2;i++){
    assert.equal(D.inspect([{layout},{}],[page,ref],{namedDests},helpers).size,0);
    assert.deepEqual(Array.from(layout.formulaCitations,r=>r.number),[32,17]);
    assert.deepEqual(Array.from(layout.formulaCitations[0].rect),[18,161,33,170]);
    assert.equal(String(list),before);
  }
});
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

test("a ring and a legacy minus in the same table row need every matching origin",()=>{
  const records=[..."12x(100A˚)"].map((txt,i)=>({x:4*i,code:"g"+i,txt,family:i===1?"AdvP7DA6":"Roman"}));
  records[8].x=records[7].x+1.2;
  const row={tableCell:true,size:8,text:"1−x (100 Å)",glyphBoxes:records.map((g,i)=>[i===1?"−":g.txt,g.x])};
  const fit=N.retainedGlyphs(row,records);
  assert.equal(fit.map(g=>g.as||g.txt).join("").normalize("NFC"),"1−x(100Å)");
  assert.deepEqual(Array.from(fit,g=>g.code),records.map(g=>g.code));
  for(const tweak of [g=>g[1].family="Roman",g=>g[7].x+=1,g=>g[5].txt="2",g=>g.pop()]){
    const attempt=records.map(g=>({...g}));
    tweak(attempt);
    assert.ok(!N.retainedGlyphs(row,attempt));
  }
});
test("rotated table selection uses the source glyph matrix and the display clip in both directions",async()=>{
  const doc=await PDFDocument.create(),p=doc.addPage([400,650]);
  const font=doc.context.register(doc.context.obj({Type:"Font",Subtype:"Type1",BaseFont:"ABCDEF+Roman"}));
  p.node.newFontDictionary("F",font);
  const transform=[1,0,0,-1,0,650];
  const math={point:([a,b,c,d,e,f],x,y)=>[a*x+c*y+e,b*x+d*y+f],
    inverse:m=>{assert.deepEqual(m,transform);return m;},
    multiply:(m,n)=>[0,2,4].flatMap((i)=>
      math.point(i===4?m:[...m.slice(0,4),0,0],n[i],n[i+1]))};
  const atom={text:"AB",rect:[20,97,30,107],size:10,tableCell:true,
    glyphBoxes:[["A",20,97,25,107],["B",25,97,30,107]]};
  const left=[[0,1,-1,0,650,0],[97,620,107,630],[0,1,-1,0,105,20]];
  const right=[[0,-1,1,0,0,400],[293,20,303,30],[0,-1,1,0,295,630]];
  for(const [local,box,textMatrix] of [left,right]){
    const layout={transform,tableFrames:[{local,cells:[{line:atom,box}]}]};
    assert.equal(ctx.FulltextNative.plan(p,layout,[{box}]),null);
    for(const skip of [false,true]){
      const change=ctx.FulltextNative.plan(p,layout,[]);
      assert.equal(change.fallback.length,0);
      const current={font:{name:"ABCDEF+Roman"},textRenderingMode:0,fontDirection:1,fillAlpha:1,fillColor:"#000000",
        textMatrix,fontSize:10,fontMatrix:[.001,0,0,.001,0,0],x:0,y:0,textHScale:1,textRise:0,
        charSpacing:0,wordSpacing:0,clipBox:skip?[0,0,30,120]:box.map((x,i)=>x+(i<2?-1:1))};
      const gfx={current,contentVisible:true,ctx:{getTransform:()=>({a:1,b:0,c:0,d:-1,e:0,f:650})}};
      const chars=["A","B"].map(unicode=>({unicode,originalCharCode:unicode.charCodeAt(0),width:500}));
      change.capture(gfx,chars,{scale:1},math);
      const draws=[];
      const blank=(x,y,w,h)=>({data:new Uint8ClampedArray(w*h*4)});
      const paper={width:400,height:650,getContext:()=>({getImageData:blank}),drawImage:(...a)=>draws.push(a),
        getImageData:(x,y,w,h)=>{
          const out=blank(x,y,w,h);
          out.data.fill(255,4*(Math.floor(h/2)*w+Math.floor(w/2)),4*(Math.floor(h/2)*w+Math.floor(w/2)+3));
          return out;
        }};
      const dest=doc.addPage([400,650]);
      change.restore(paper,paper,1);
      change.write(doc,dest);
      if(skip){assert.equal(draws.length,0);assert.ok(!dest.node.Contents());continue;}
      assert.equal(draws.length,1);
      const raw=dest.node.Contents().lookup(0);
      const stream=Buffer.from(PDFLib.decodePDFRawStream(raw).decode()).toString();
      assert.ok(stream.includes(textMatrix.join(" ")+" Tm <41> Tj"),stream);
      assert.equal((stream.match(/ Tj/g)||[]).length,2);
      assert.ok(!stream.includes("3 Tr"));
    }
  }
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

test("shared Type 1 faces keep only codes with the same built-in meaning in every resource",async()=>{
  const doc=await PDFDocument.create(), c=doc.context, reg=data=>c.register(c.obj(data));
  const font=(opts={})=>reg({Type:"Font",Subtype:"Type1",BaseFont:"Times-Roman",...opts});
  const a=font(), b=font({Encoding:reg({Differences:[39,"quotesingle","parenleft",128,"eacute"]})});
  const slot=N.baseSlots(doc,new Set([a,b,font({Encoding:reg({Differences:[65,"Delta"]})})]),"Times-Roman");
  assert.equal(slot(67).ref,a);
  assert.ok(slot(67).standard && !slot(67).wide);
  for(const code of [31,39,40,65,128,256,NaN,45.5])assert.equal(slot(code),undefined);
  for(const opts of [{Encoding:"WinAnsiEncoding"},{Encoding:reg({BaseEncoding:"MacRomanEncoding",Differences:[66,"AE"]})},
      {Encoding:reg({Differences:["missingCode"]})},{Widths:[600]},{FontDescriptor:reg({})},{ToUnicode:reg({})},
      {BaseFont:"Times-Bold"},{Subtype:"TrueType"}]) {
    assert.equal(N.baseSlots(doc,new Set([a,b,font(opts)]),"Times-Roman"),undefined);
  }
  const symbol=font({BaseFont:"Symbol"}), other=font({BaseFont:"Symbol",Encoding:reg({Differences:[240,"apple"]})});
  const greek=N.baseSlots(doc,new Set([symbol,other]),"Symbol");
  assert.equal(greek(176).ref,symbol);
  assert.equal(greek(240),undefined);
  assert.equal(N.baseSlots(doc,new Set([a,b]),"TimesNewRoman"),undefined);
});

test("Type 1 Pi control operators require a named Difference and its matching advance",async()=>{
  const doc=await PDFDocument.create(),L=ctx.PDFLayout,c=doc.context;
  const greek="Universal-GreekwithMathPi",news="Universal-NewswithCommPi";
  function subset(family,names,widths,start=1,extra={}){
    const f=c.obj({Type:"Font",Subtype:"Type1",BaseFont:"ABCDEF+"+family,
      FirstChar:start,LastChar:start+names.length-1,Widths:widths,
      Encoding:{Type:"Encoding",Differences:[start,...names]},...extra});
    return f;
  }
  // Renumbered and reordered control bytes, independent of any paper.
  const math=subset(greek,["H11003","H11001","H11022","H11002","H11021","H11011"],Array(6).fill(833),11);
  const punctuation=subset(news,["H18528","H18554"],[222,889]);
  c.register(math);c.register(punctuation);
  const maps=L._test.fontGlyphCodes(doc),symbols=maps.get("ABCDEF+"+greek).codes;
  assert.equal(Array.from(symbols.values()).join(""),"×+>−<∼");
  assert.equal(symbols.get(14),"−");
  assert.equal(L.subsetUnicode(math).get(14),"−");
  assert.equal(maps.get("ABCDEF+"+news).codes.get(1),"·");
  assert.equal(L.subsetUnicode(punctuation,true).get(1),"·");
  assert.equal(L.subsetUnicode(punctuation),undefined);
  for(const f of [
    subset(greek,["H11002"],[667]),subset(greek,["H11002"],[833],50),
    subset(news,["H11002"],[833]),subset(greek,["H18528"],[222]),
    subset(greek,["H11002"],[833],3,{ToUnicode:"existing"}),
    subset(greek,["H11002"],[833],3,{Subtype:"TrueType"}),
    subset(greek,["H11002"],[],3),subset(news,["H18528"],[889])
  ]) assert.equal(L.subsetUnicode(f,true),undefined);
});

test("a control-coded raised minus remains in the exponent during a translation round trip",()=>{
  const Q=ctx.PDFLayout._test,T=ctx.FulltextText;
  const glyph=(c,x,right,superior=false)=>{
    const baseline=superior?23.75:20,fontSize=superior?6.2:9;
    return {c,u:c,fontSize,fontName:"Times-Roman",baseline,rotation:0,
      rect:[x,baseline-fontSize*.2,right,baseline+fontSize*.7]};
  };
  const chars=[glyph("1",1,5.5),glyph(".",5.5,7.75),glyph("4",7.75,12.25),
    glyph("1",23.65,28.15),glyph("0",28.15,32.65),glyph("1",38.48,41.98,true),
    {...glyph("1",41.98,45.48,true),spaceAfter:true},glyph("g",47.46,51.96),
    glyph("2",51.96,55.46,true),glyph("/",55.46,57.96),glyph("c",57.96,61.96),
    glyph("m",61.96,68.96),glyph("4",68.96,72.46,true),glyph("s",74.46,77.96)];
  const marks=[
    {start:[14.18,20],end:[21.68,20],em:9,operator:"×",fontName:"Universal-GreekwithMathPi"},
    {start:[32.65,23.75],end:[38.48,23.75],em:6.2,operator:"−",fontName:"Universal-GreekwithMathPi"},
    {start:[72.46,20],end:[74.46,20],em:9,operator:"·",fontName:"Universal-NewswithCommPi"}];
  Q.insertPrintedRuns(chars,marks);
  Q.insertPrintedRuns(chars,marks);
  const {text}=Q.lineText(chars.map(g=>({...g,box:g.rect,size:g.fontSize,baselineY:50-g.baseline})));
  assert.equal(text,"1.4 × 10<sup>−11</sup> g<sup>2</sup>/cm<sup>4</sup>·s");
  const mask=T.maskFormulas("The rate is "+text+".");
  assert.equal(mask.input,"The rate is ⟦ZFM0⟧.");
  assert.equal(mask.restore(mask.input,"速率为⟦ZFM0⟧。"),"速率为"+text+"。");
});

test("only explicit Adv inequality names with an unrepresented control code restore a bound",async()=>{
  const doc=await PDFDocument.create(),Q=ctx.PDFLayout._test,c=doc.context;
  const face="ABCDEF+AdvP4C4E74",ordinary="ABCDEF+Times-Roman";
  for(const font of [face,ordinary]){
    c.register(c.obj({Type:"Font",Subtype:"Type1",BaseFont:font,FirstChar:3,LastChar:5,
      Widths:[770,770,770],Encoding:{Type:"Encoding",Differences:[3,"C0","C21","C20"]}}));
  }
  const codes=Q.fontGlyphCodes(doc);
  const read=(font,originalCharCode,unicode,width=770)=>
    Q.advComparison(codes.get(font)?.comparisons,{originalCharCode,unicode,width});
  assert.equal(read(face,4,"\x04"),"≥");
  assert.equal(read(face,5,"\ufffd"),"≤");
  assert.equal(read(face,4,"A"),undefined);
  assert.equal(read(face,4,"\x04",500),undefined);
  assert.equal(read(face,3,"\x03"),undefined);
  assert.equal(read(ordinary,4,"\x04"),undefined);
  assert.equal(read(face,undefined,"\x04"),undefined);
});

test("a separated approximation sign accepts a lowered variable index, not adjacent prose",()=>{
  const chars=[{c:"E",rect:[212.51,0,217.49,8],baseline:73.63,fontSize:7.04},
    {c:"1",rect:[230.17,0,235.15,10],baseline:75.28,fontSize:9.96}];
  const probe=()=>R.spacedBinary(chars,new Map(),[219.97,75.28],[227.64,75.28],"∼",9.96);
  assert.equal(probe(),true);
  chars[0].baseline=75.28;
  assert.equal(probe(),false);
  chars[0].baseline=76.93;
  assert.equal(probe(),false);
  chars[0].baseline=73.63;chars[1].c="C";
  assert.equal(probe(),false);
});

test("a paired extension bracket holds the fractional exponent on the same line",()=>{
  const Q=ctx.PDFLayout._test;
  const glyph=(c,x,w=4,size=8,baseline=20)=>({c,u:c,rect:[x,baseline-1.6,x+w,baseline+5.8],fontName:"Times-Roman",
    fontSize:size,rotation:0,baseline,mathFont:false});
  const chars=[glyph("D",10),glyph("=",14),glyph("π",18),{...glyph("S",22),spaceAfter:true},
    glyph("J",29.4),glyph("/",33.4,3),glyph("K",36.4),glyph("a",40.4),
    {...glyph("0",44.4,3.3,5.6,18.6),paragraphBreakAfter:true,lineBreakAfter:true},
    glyph("1",51.5,3,5.6,24.53),glyph("/",54.5,3,5.6,24.53),
    {...glyph("2",57.5,3,5.6,24.53),spaceAfter:true},
    glyph("f",63),glyph("o",67),glyph("r",71)];
  const marks=[{c:"[",x:26.1,r:29.4},{c:"]",x:48.15,r:51.45}].map(m=>({
    ...m,y:26.46,em:8,fontName:"ABCDEF+AdvP4C4E46"}));
  const run=()=>Q.linesForPage(chars,[1,0,0,-1,0,80],1);
  assert.equal(run().length,2);
  for(const edit of [
    (a,b)=>b.pop(),(a,b)=>{b[1].fontName="another";},
    (a,b)=>{b[1].x-=2;},(a,b)=>{b[1].y+=1;},
    a=>{a[5].c="x";},a=>{a[9].baseline=20;},a=>{a[1].c="t";},
    a=>{a.splice(4,0,glyph("[",26.1,3.3));}
  ]){
    const a=structuredClone(chars),b=structuredClone(marks);
    edit(a,b);const initial=structuredClone(a);
    Q.bracketedPowers(a,b);
    assert.deepEqual(a,initial);
  }
  Q.bracketedPowers(chars,marks);
  Q.bracketedPowers(chars,marks);
  const result=run();
  assert.equal(result.length,1);
  assert.equal(result[0].text,"D=πS[J/Ka<sub>0</sub>]<sup>1/2</sup> for");
  assert.equal(result[0].glyphBoxes.filter(g=>/[[\]]/.test(g[0])).length,2);
});

test("a verified multi-line figure legend keeps the original shape-to-temperature pairs",async()=>{
  const L=ctx.PDFLayout,Q=L._test,doc=await PDFDocument.create(),c=doc.context;
  const fonts=[
    ["msam10",["diamondsolid","squaresolid","square"],[666,777,777]],
    ["MTSY",["circlecopyrt"],[1000]],
    ["MathematicalPi-Six",["H17033"],[833]]
  ];
  for(const [f,names,widths] of fonts)c.register(c.obj({Type:"Font",Subtype:"Type1",BaseFont:"ABCDEF+"+f,
    FirstChar:2,LastChar:names.length+1,Widths:widths,Encoding:{Type:"Encoding",Differences:[2,...names]}}));
  const maps=Q.fontGlyphCodes(doc);
  assert.equal(Q.legendKey("Ordinary","/diamondsolid"),undefined);
  assert.equal(Q.legendKey("MTSY","/openbullet"),undefined);
  const title="Fig. 7. Heat treatment:",marks=[];
  const row=(y,s,tokens)=>{
    const boxes=[];
    let x=15,text="";
    const add=c=>{text+=c;if(c!==" ")boxes.push([c,x,y-5,x+3,y+1]);x+=3;};
    for(const ch of s)add(ch);
    for(const [f,code,t]of tokens){
      const fontName="ABCDEF+"+f,[ch,w]=maps.get(fontName).legends.get(code);
      const left=x+1,r=left+6*w/1000;
      marks.push({x:left,r,y,c:ch,em:6,fontName,code});
      if(ch==="○"){text+="©";boxes.push(["©",left,y-5,r,y+1]);}
      x=r+1;for(const ch of t)add(ch);
    }
    return {size:6,text,rect:[boxes[0][1],y-5,x,y+1],glyphBoxes:boxes};
  };
  const source=[row(50,title,[["msam10",2,"–350°C;"],["MTSY",2,"–420°C;"]]),
    row(58,"",[["MathematicalPi-Six",2,"–500°C;"],["msam10",3,"–610°C;"],["msam10",4,"–700°C."]])];
  for(const edit of [
    (a,b)=>b.pop(),(a,b)=>{b[0].x+=5;b[0].r+=5;},(a,b)=>{b[2].y+=5;},
    a=>{a[0].text=a[0].text.replace("Fig.","Ref.");},a=>{a[1].identifier=true;},
    a=>{a[0].glyphBoxes.at(-2)[0]="A";},(a,b)=>{for(const m of b)m.c="○";}
  ]){
    const a=structuredClone(source),b=structuredClone(marks);
    edit(a,b);const prior=structuredClone(a);
    Q.preserveLegendKeys(a,b);
    assert.deepEqual(a,prior);
  }
  Q.preserveLegendKeys(source,marks);
  assert.equal(source[0].text,title);assert.equal(source[0].identifier,false);
  assert.equal(source[1].text,"♦–350°C;○–420°C;");
  assert.equal(source[2].text,"●–500°C;■–610°C;□–700°C.");
  assert.ok(source[0].rect[2]<source[1].rect[0]);
  for(const line of source.slice(1)){
    assert.ok(line.identifier && line.preserveInk && line.noExpand);
    const records=line.glyphBoxes.map(([ch,x])=>{
      const m=line.legendMarks.find(q=>q.x===x);
      return m?{x,family:m.fontName,txt:ch==="○"?"©":String.fromCharCode(m.code),hint:m.c}:
        {x,family:ch==="°"?"MTSY":"Roman",txt:ch==="°"?"◦":ch};
    });
    const kept=N.retainedGlyphs(line,records);
    assert.equal(kept.map(g=>g.as||g.txt).join(""),line.text);
  }
});

test("paired raised reference marks require the same acronym on a smaller note underneath",()=>{
  const Q=ctx.PDFLayout._test;
  const glyph=(c,x,baseline,fontSize)=>({c,u:c,baseline,fontSize,rotation:0,fontName:"Times",
    rect:[x,baseline-fontSize*.22,x+fontSize*.5,baseline+fontSize*.66]});
  const make=()=>({
    chars:[glyph("A",10,70,10),glyph("B",15,70,10),glyph("C",20,70,10),glyph(")",28.5,70,10),
      glyph("A",12.8,30,8),glyph("B",16.8,30,8),glyph("C",20.8,30,8)],
    marks:[{x:25,r:28.5,y:74,em:7,fontName:"AdvPSMP1"},{x:10,r:12.8,y:33.2,em:5.6,fontName:"AdvPSMP1"}]
  });
  for(const edit of [
    (a,b)=>b.pop(),(a,b)=>b.push({...b[0]}),(a,b)=>{b[1].fontName="another";},
    (a,b)=>{b[0].y=70;},a=>{a[4].c="X";},a=>{a[2].c="c";},a=>{a[3].c="x";},
    a=>{for(const g of a.slice(4))g.baseline=85;}
  ]){
    const {chars,marks}=make();
    edit(chars,marks);const prior=structuredClone(chars);
    Q.pairedNoteMarks(chars,marks);assert.deepEqual(chars,prior);
  }
  const {chars,marks}=make();
  Q.pairedNoteMarks(chars,marks);Q.pairedNoteMarks(chars,marks);
  assert.equal(chars.map(g=>g.c).join(""),"ABC†)†ABC");
});

test("the same C160 label and width in a different embedded face do not identify a dagger",async()=>{
  const doc=await PDFDocument.create(),C=doc.context;
  for(const stream of [C.stream(new Uint8Array(8099),{Subtype:"Type1C"}),
      C.flateStream(new Uint8Array(8105),{Subtype:"Type1C"}),
      C.stream(new Uint8Array(8099),{Subtype:"OpenType"})]){
    const f=C.obj({Type:"Font",BaseFont:"AdvPSMP1",Subtype:"Type1",FirstChar:1,LastChar:1,Widths:[500],
      FontDescriptor:{FontFile3:stream},Encoding:{Type:"Encoding",Differences:[1,"C160"]}});
    C.register(f);
    assert.equal(ctx.PDFLayout._test.fontGlyphCodes(doc).get("AdvPSMP1")?.dagger,undefined);
  }
});
