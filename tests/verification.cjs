"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
function load(){
  const context=vm.createContext({TextEncoder,URL,
    Cu:{cloneInto:obj=>structuredClone(obj),waiveXrays:v=>v},
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})},
    Zotero:{Prefs:{get:()=>undefined},Promise:{delay:ms=>new Promise(f=>setTimeout(f,ms))}}});
  for(const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","inline-math","text","reading","document-ai","verification","layout","flow","scheduler",
    "native","integrity","scholarly","proof","editorial","translation","composition"]){
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),context,{filename:name+".js"});
  }
  return context;
}
const ctx=load();
const {FulltextVerification:V,FulltextText:T,PDFLayout:L,FulltextNative:N}=ctx;
const {candidate,angle,complete,preserved,missingLayer}=V._test;
const line=(text,y=20,w=200,x=40)=>({text,rect:[x,y,x+w,y+9],size:10,paragraphEnd:false});
const block=(...lines)=>({lines,text:lines.map(l=>l.text).join(" "),rect:lines[0].rect,size:10});
const face=(s,fontName)=>Array.from(s,c=>({c,fontName}));
const opaque="ABCDEF+AdvOT12dead34+e0",roman="AHOPPW+AdvOTfedcba65+e1";
const lead="3.2. Synthesis of copper films.";
function heading(name=opaque,body=roman,offset=lead.length){
  const s=lead+" The next sentence describes a procedure.";
  const l=line(s);
  V.capture(l,[...face(s.slice(0,offset),name),...face(s.slice(offset),body)]);
  return block(l);
}
test("A numbered run-in heading ends at the font change, leaving the next sentence regular",()=>{
  for(const head of [opaque,"MyFont-Bold"]){
    const hint=V.runIn(heading(head));
    assert.equal(hint.section,"3.2");
    const first="3.2. 铜膜的合成。";
    const runs=T.emphasis(first+"接下来讨论合成过程。",hint);
    assert.equal(runs.length,1);
    assert.equal(runs[0].start,0);
    assert.equal(runs[0].end,first.length);
    assert.equal(runs[0].bold,true);
    for(const s of ["3.20. 错误编号。正文。","4.2. 错误编号。正文。","编号消失。正文。"])
      assert.equal(T.emphasis(s,hint).length,0);
  }
});
test("A run-in heading across an end-of-line hyphen can have different glyph subsets",()=>{
  const a=line("2.4. Preparation of multi-"),b=line("layer FeO. An oxide was deposited.",32);
  V.capture(a,face(a.text,opaque));
  V.capture(b,[...face("layer FeO.","OTPPDF+AdvOT12dead34+e1"),...face(" An oxide was deposited.",roman)]);
  const group=block(a,b);
  group.text="2.4. Preparation of multilayer FeO. An oxide was deposited.";
  assert.equal(V.runIn(group).section,"2.4");
  b.ocr=true;
  assert.equal(V.runIn(group),undefined);
});
test("Numbers on their own and a font change inside prose cannot authorize bold type",()=>{
  for(const b of [heading(opaque,opaque),heading("Normal","Times"),heading("BoldItalic"),
    heading(opaque,roman,lead.length-2),heading(opaque,roman,lead.length+4),block(line("3.2. Other text."))])
    assert.equal(V.runIn(b),undefined);
  const b=heading();
  b.lines[0].leadStyle={role:"caption"};
  assert.equal(V.runIn(b),undefined);
});
const tail=()=>[line("The measured peak value was"),line("~184 ± 2 Am<sup>2</sup>/kg.",32,65)];
test("A detached quantity must satisfy both a physical and a grammatical boundary",()=>{
  const [a,b]=tail();
  for(const text of ["≈184 ± 2 Am²/kg.","460–640 °C","23 wt.%","500 K","4.2 GHz","21 mT","-1.1 dB"]){
    assert.equal(candidate(a,{...b,text}),"quantity",text);
  }
  for(const patch of [{rotation:90},{ocr:true},{identifier:true},{tableCell:true},{noExpand:true},
    {size:4},{rect:[352,31,405,42]},{rect:[40,65,97,75]},{rect:[40,31,270,41]},
    {text:"(14)"},{text:"3x+2 = 42"},{text:"1.3 Results"},{text:"184 ± 2"}])
    assert.equal(candidate(a,{...b,...patch}),undefined);
  for(const text of ["The spectrum was.","We compared materials","Figure 4."]){
    assert.equal(candidate({...a,text},b),undefined);
  }
});
test("References, table cells, and a nearby equation number keep a short row independent",()=>{
  for(const kind of ["ref","table","formula"]){
    const [a,b]=tail(),g=[block(a),block(b)];
    V.recover(g,new Set(kind==="table"?[b]:[]),new Set(kind==="ref"?[a]:[]),
      kind==="formula"?[line("(8)",32,17,259)]:[]);
    assert.equal(g.length,2);
    assert.equal(b.recovered,undefined);
  }
});
test("Join high-confidence tails exactly once, keeping the next paragraph separate",()=>{
  const samples=[
    ["The measured peak value was","~184 ± 2 Am<sup>2</sup>/kg.","quantity"],
    ["Two metallic phases were BCC-","Fe(Co).","compound"],
    ["3.1 The surface structure of","Fe@SiO<sub>2</sub>","material"],
    ["The value can be obtained from","Eq. (23) as","reference"]];
  for(const [prefix,last,k] of samples){
    const a=line(prefix),b=line(last,32,75),other=block(line("The next paragraph.",48));
    b.equation=true;
    const groups=[block(a),block(b),other];
    for(let i=0;i<2;i++)V.recover(groups,new Set(),new Set(),[]);
    assert.equal(groups.length,2,k);
    assert.equal(groups[0].text,prefix+(k==="compound"?"":" ")+last);
    assert.equal(groups[0].rect[3],41);
    assert.equal(groups[1],other);
    assert.equal(b.equation,false);
    assert.equal(b.recovered,k);
    assert.equal(b.proseTail,true);
  }
  assert.equal(candidate(line("The phases include BCC-"),line("Qq(Zz).",32,32)),undefined);
});
test("Restore a result only into an empty predicate, never substitute a number already translated",()=>{
  const [a,b]=tail(),s=a.text+" "+b.text;b.recovered="quantity";
  const draft="所测峰值为";
  assert.equal(complete(s,draft,b),"所测峰值约为184 ± 2 Am<sup>2</sup>/kg。");
  for(const t of ["所测峰值为218。","所测峰值为184。","测量已经完成。","The measured peak value was",
    "所测峰值为184 ± 2 Am²/kg。"])assert.equal(complete(s,t,b),t);
  assert.equal(complete(s+" Further details",draft,b),draft);
  for(const value of ["值约为184 ± 2 A·m²/kg。","结果为184±2 Am<sup>2</sup> kg−1。"])
    assert.equal(preserved(b,value),true,value);
  for(const value of ["峰值为1184±2 Am²/kg","184±2 Am²/kg2","184 ± 3 Am²/kg","184 ± 2 Am/kg"])
    assert.equal(preserved(b,value),false,value);
});
test("Only a unique alloy stem or ellipsis can be completed",()=>{
  const l={text:"Fe(Co).",recoveredStem:"BCC-",recovered:"compound"},s="The second phase was BCC-Fe(Co).";
  assert.equal(complete(s,"BCC-Fe之外还有BCC-相",l),"BCC-Fe之外还有BCC-Fe(Co)相");
  for(const t of ["存在BCC-和BCC-相","存在BCC-Fe(Ni)相","已存在BCC-Fe(Co)相"])assert.equal(complete(s,t,l),t);
  assert.equal(preserved(l,"FCC-Fe(Co)相也可见"),false);
  const b={text:"350–500 <sup>°</sup>C",recovered:"quantity"};
  const p="The metal was annealed at "+b.text;
  assert.equal(complete(p,"金属在……退火。",b),"金属在350–500 °C退火。");
  assert.equal(complete(p,"金属在……退火……",b),"金属在……退火……");
  assert.equal(preserved(b,"温度为350 至 500 ℃"),true);
});
test("An equation reference must identify the exact target, including any suffix",()=>{
  const l={recovered:"reference",text:"Eq. (7) as"};
  for(const v of ["根据式（7）","由式7给出"])assert.equal(preserved(l,v),true);
  for(const v of ["见式70","见式7b","通过该式","(17)"])assert.equal(preserved(l,v),false);
});

function chevron(symbol,w=40,h=48){
  const buf=new Uint8ClampedArray(w*h*4);
  for(let y=10;y<38;y++){
    const center=Math.round(5+Math.abs(2*(y-10)/27-1)*(w-11));
    for(let x=center-1;x<=center+1;x++){
      const i=4*(y*w+(symbol==="<"?x:w-x-1));
      buf[i+3]=255;
    }
  }
  return buf;
}
test("A strict outline test distinguishes chevrons from stems, loops and incomplete crops",()=>{
  for(const c of ["<",">"])assert.equal(angle(chevron(c),40,48),c);
  for(const [w,h] of [[0,48],[8,48],[40,6],[1000,20],[40,200],[40,47]])
    assert.equal(angle(chevron("<"),w,h),undefined);
  const mark=chevron("<");
  for(let y=0;y<48;y++)mark[4*(40*y+9)+3]=255;
  assert.equal(angle(mark,40,48),undefined);
  const broken=chevron(">");
  broken.fill(0,40*4*20,40*4*26);
  assert.equal(angle(broken,40,48),undefined);
});
function canvasFixture(symbol){
  const canvas={getContext:()=>({getImageData:(_x,_y,w,h)=>({data:chevron(symbol,w,h)})})};
  const win={Object,document:{createElement:()=>canvas}};
  let rendered=0;
  const page={render(params){assert.equal(params.annotationMode,0);rendered++;return {promise:Promise.resolve()};}};
  const glyph=(c,fontName,x)=>({c,u:c,fontName,fontSize:10,baseline:42,rect:[x,32,x+10,44]});
  const g=glyph("b","SymbolSubset",0),gs=[g,glyph("3","Body",11)];
  return {canvas,gs,g,glyph,rendered:()=>rendered,run:()=>V.relations(gs,page,win,{transform:[]},r=>r)};
}
test("Greek capitals and extensible braces follow the subset's glyph names",()=>{
  const decode=fontName=>L._test.legacyGlyph({c:"H",fontName}).c;
  assert.equal(decode("ABCDEF+AdvPSMP13"),"Θ");
  assert.equal(decode("ABCDEF+AdvPSMP10"),"H");
  assert.equal(decode("Body"),"H");
  for(const [id,value] of [["/C8","{"],["/C9","}"]]){
    assert.equal(L._test.extensionShape("ABCDEF+AdvP4C4E46",id),value);
    assert.equal(L._test.extensionShape("Body",id),undefined);
  }
});
test("a nu in a wavelength product requires converging ink, matching context and an isolated font",async()=>{
  async function verify(mode) {
    let count=0;
    function paint(w,h){
      const data=new Uint8ClampedArray(w*h*4);
      for(let y=Math.round(h*.23);y<=Math.round(h*.78);y++){
        const u=(y-h*.23)/(h*.55);
        const right=mode==="n"?.88:.94-.71*u;
        for(let x=0;x<w;x++)if(Math.abs(x/w-.2)<.075 || Math.abs(x/w-right)<.075)
          data[4*(w*y+x)+3]=255;
      }
      return {data};
    }
    const canvas={getContext:()=>({getImageData:(_x,_y,w,h)=>paint(w,h)})};
    const win={Object,document:{createElement:()=>canvas}};
    const page={render(){count++;return {promise:Promise.resolve()};}};
    const g=x=>({c:"n",fontSize:10,fontName:"Isolated",baseline:20,rect:[x,12,x+5,22]});
    const body=g(30),eq=g(45),other={...g(60),fontName:"Body"};
    const chars=[...face(mode==="context"?"volume":"frequency","Body"),body,eq,other];
    const print=[["λ",40,20,45,10,0,108],["n",45,20,50,10,1,110]];
    if(mode==="mixed")print.push(["a",69,20,74,10,1,97]);
    if(mode==="offset")print[0][2]+=3;
    await V.relations(chars,page,win,{transform:[]},v=>v,{faces:["Pi","Isolated"],print});
    const c=mode==="match"?"ν":"n";
    assert.equal(count,mode==="match"||mode==="n"?1:0);
    assert.equal(body.c,c);assert.equal(eq.c,c);assert.equal(print[1][0],c);
    assert.equal(other.c,"n");assert.equal(print[1][6],110);
  }
  for(const m of ["match","n","context","mixed","offset"])await verify(m);
});
test("A wrong b or N may change only with matching visual evidence and a separate symbol font",async()=>{
  const f=canvasFixture("<");
  await f.run();
  assert.equal(f.rendered(),1);
  assert.equal(f.g.c,"<");
  assert.equal(f.g.u,"<");
  assert.equal(f.canvas.width,0);
  const gt=canvasFixture(">");
  gt.g.c="N";await gt.run();assert.equal(gt.g.c,">");
  const wrong=canvasFixture(">");
  await wrong.run();assert.equal(wrong.g.c,"b");
  const ordinary=canvasFixture("<");
  ordinary.gs.push(ordinary.glyph("A","SymbolSubset",21));
  await ordinary.run();
  assert.equal(ordinary.rendered(),0);
  assert.equal(ordinary.g.c,"b");
  const sub=canvasFixture("<");
  sub.gs[1].baseline+=4;
  await sub.run();assert.equal(sub.rendered(),0);
});
test("Native accents keep their source font and painted coordinates, even when drawn before a letter",()=>{
  const fix=N._test.retainedGlyphs;
  const records=[{txt:"´",x:11.1,family:"Marks",code:1},{txt:"e",x:11,family:"Book",code:42}];
  const paired=fix(line("é"),records);
  assert.equal(paired[0],records[1]);
  assert.equal(paired[1].as,"\u0301");
  assert.equal(paired[1].x,11.1);
  assert.equal(paired[1].family,"Marks");
  assert.equal(paired[1].code,1);
  assert.equal(records[0].as,undefined);
  const ghost={txt:"\x13",x:11.12,family:"ABCDEF+AdvP4C4E59"};
  const vowel={...line("e"),glyphBoxes:[["e",11,20,15,29]]};
  const result=fix(vowel,[ghost,records[1]]);
  assert.equal(result[1].as,"\u0301");
  assert.equal(fix({...vowel,glyphBoxes:[]},[ghost,records[1]])?.some(g=>g.as),undefined);
  assert.equal(fix(vowel,[{...ghost,x:20},records[1]])?.some(g=>g.as),undefined);
  assert.equal(fix(vowel,[{...ghost,family:"Body"},records[1]])?.some(g=>g.as),undefined);
  assert.equal(fix(line("€2"),[{txt:"€",x:9,family:"Book"},{txt:"2",x:15}])[0].as,undefined);
});
test("A temperature in a table keeps the exact original degree glyph and gains copyable text",()=>{
  const fix=N._test.retainedGlyphs;
  for(const [family,txt,code,unit] of [["ABCDEF+CMSY6","◦","02","C"],["GHIJKL+AdvMT_SY","\x0e","0e","K"]]){
    const cell={...line("5°"+unit),tableCell:true,glyphBoxes:[["5",12],["°",17],[unit,20]]};
    const before={txt:"5",x:12,family:"Body"},mark={txt,x:17,family,code},after={txt:unit,x:20,family:"Body"};
    const records=[before,mark,after];
    const corrected=fix(cell,records);
    assert.deepEqual({...corrected[1]},{...mark,as:"°"});
    assert.equal(mark.as,undefined);
    assert.equal(fix({...cell,tableCell:false},records),undefined);
    assert.equal(fix({...cell,text:"5°X",glyphBoxes:[["5",12],["°",17],["X",20]]},[before,mark,{...after,txt:"X"}]),undefined);
    for(const other of [{x:19},{family:"Text"},{code:"03"}])
      assert.equal(fix(cell,[before,{...mark,...other},after]),undefined);
  }
});
test("Thin metadata outlines require unchanged page units, opaque paint and a matching stroke",()=>{
  const st={textRenderingMode:2,lineWidth:.17,strokeAlpha:1,fillAlpha:1,strokeColor:"#000000",fillColor:"#000000"};
  const ctx={getTransform:()=>({a:2.5,b:0,c:0,d:-2.5}),lineCap:"butt",lineJoin:"miter",miterLimit:10,getLineDash:()=>[]};
  const width=(extra={},canvas={},form=false,scale=2.5)=>
    N._test.retainedStroke({...st,...extra},{...ctx,...canvas},scale,[1,0,0,-1,0,800],form);
  assert.deepEqual({...width()},{width:.17,cap:0,join:0,limit:10});
  assert.deepEqual({...width({lineWidth:.283},{lineCap:"round",lineJoin:"round"})},
    {width:.283,cap:1,join:1,limit:10});
  for(const alt of [{lineWidth:0},{lineWidth:.35},{lineWidth:NaN},{strokeColor:"#ff0000"},
    {fillAlpha:.5},{strokeAlpha:0},{font:{isType3Font:true}},{textRenderingMode:6}])
    assert.equal(width(alt),undefined);
  assert.equal(width({},{lineJoin:"unknown"}),undefined);
  assert.equal(width({},{lineCap:"unknown"}),undefined);
  assert.equal(width({},{miterLimit:NaN}),undefined);
  assert.equal(width({},{getLineDash:()=>[1,3]}),undefined);
  assert.equal(width({},{},true),undefined);
  assert.equal(width({},{},false,2),undefined);
});
test("A source outline never leaks to the next glyph or to a selection-only overlay",()=>{
  const stream=[],paint=N._test.setTextPaint;
  const symbol={stroke:{width:.17,cap:1,join:1,limit:10},color:"0 0 0"};
  let mode=paint(stream,symbol,0);
  mode=paint(stream,{},mode);
  mode=paint(stream,{...symbol,selectionOnly:true},mode);
  mode=paint(stream,{},mode);
  assert.equal(mode,0);
  assert.deepEqual(stream,["2 Tr","0.17 w","1 J","1 j","10 M","[] 0 d","0 0 0 RG","0 Tr","3 Tr","0 Tr"]);
});
test("A labelled composition series keeps the source unit at its own value, including a bare percentage",()=>{
  const match=V._test.compositionUnits;
  const src="(Ni 2p: 8.00 at.%, Fe 2p: 11.00 at.% and O 1s: 81.00%)";
  const zh="样品（Ni 2p：8.00 at.%，Fe 2p：11.00 at.%和O1s：81.00 at.%）。";
  assert.equal(match(src,zh),zh.replace("81.00 at.%","81.00%"));
  assert.equal(match("Ni: 20 wt.%, Zn: 30 wt.%, C: 50 wt.%","分析为Ni: 20 wt.%, Zn: 30 wt.%, C: 50%"),
    "分析为Ni: 20 wt.%, Zn: 30 wt.%, C: 50 wt.%");
  for(const changed of [zh.replace("O1s","O2s"),zh.replace("81.00","80.99"),zh.replace("11.00","11"),
    zh.replace("81.00 at.%","81.00 wt.%"),zh.replace("8.00 at.%","8.00%"),zh.replace("Fe 2p","Ni 2p")])
    assert.equal(match(src,changed),changed);
  assert.equal(match(src.replace("81.00%","81.00 wt.%"),zh),zh);
  assert.equal(match("Ni: 50%, Fe: 50 at.%","含Ni: 50 at.%, Fe: 50 at.%"),"含Ni: 50 at.%, Fe: 50 at.%");
});
test("An encoded dash is scoped to its known subset",()=>{
  const encoded="\ue0d5",read=fontName=>L.legacyGlyph({fontName,c:encoded}).c;
  assert.equal(read("ABCDEF+AdvOTd3e08a55+e0"),"—");
  for(const font of ["Body","AdvOTd3e08a55+e1","AdvOT11112222+e0"])
    assert.equal(read(font),encoded);
});
const box=(text,x=20,y=20)=>({boxRect:[x,y,x+180,y+24],style:"font-size:10pt;line-height:1.12;",text});
const item=(text,x=20,y=30)=>({x,y,text});
test("Readback counts repetitions, normalizes superscripts and skips preserved artwork",()=>{
  const boxes=[box("温度温度12 ℃"),box("能量为28 m<sup>2</sup>",250),{...box("公式"),rawHTML:"<math/>"}];
  const full=[item("温度温度12 ℃"),item("能量为28 m²",250)];
  assert.equal(missingLayer(boxes,full).length,0);
  assert.deepEqual([...missingLayer(boxes,[item("温度12 ℃"),full[1]])],[0]);
  assert.deepEqual([...missingLayer(boxes,[full[0],item("能量为2 m²",250)])],[1]);
  assert.equal(missingLayer([box("  ")] ,[]).length,0);
});
function audit(lang="zh-CN",editor){
  const [a,b]=tail(),orig=block(a,b);b.recovered="quantity";
  const group={parts:[{number:0,index:0,block:orig}],text:orig.text,owner:0};
  const pages=[{layout:{lines:[a,b],blocks:[orig]}}],quality={},records=[];
  const flow={groups:[group],owned:[[group]]};
  const v=V.begin(pages,flow,quality,editor??{layout:(...r)=>records.push(r)},lang);
  return {v,orig,group,flow,quality,records};
}
test("Translation preflight runs before review, and a conflicting result produces one localized item",()=>{
  const {v,quality,records}=audit();
  const good=v.prepare(0,["峰值为"]);
  assert.ok(good[0].includes("184"));
  v.translate(0,good);
  assert.equal(quality.verification.repairs,1);
  assert.equal(quality.verification.flags,0);
  assert.equal(records.shift()[2],"joined");
  for(let i=0;i<2;i++)v.translate(0,["峰值为187 Am²/kg。"]);
  assert.equal(quality.verification.flags,1);
  assert.equal(records.length,1);
  assert.deepEqual(records[0].slice(0,3),[1,1,"value"]);
  assert.match(records[0][3],/32 pt.*40 pt.*184/);
  const other=audit("de-DE");
  assert.equal(other.v.prepare(0,["峰值为"])[0],"峰值为");
});
test("Placement matches block identity, preserves valid seam blanks and checks the section number",()=>{
  const {orig,v,records}=audit();
  orig.leadStyle=V.runIn(heading());
  const assign=(s,target)=>v.placement(0,[s],{replacements:[{block:orig,placed:{text:target}}]});
  const good="3.2. 铜膜的合成。采用该方法。";
  assign(good,good);assert.equal(records.length,0);
  assign(good,"铜膜");assert.equal(records.at(-1)[2],"placement");
  assign("3.3. 错误编号。这是正文。","3.3. 错误编号。这是正文。");assert.equal(records.at(-1)[2],"heading");
  orig.flowGroup={parts:[{},{}]};
  const count=records.length;assign("","");assert.equal(records.length,count);
});
test("Session review includes the original page, the problem and its location without network access",()=>{
  const {flow}=audit(),quality={};
  const e=ctx.FulltextEditorial.begin(flow,{langto:"zh-CN",documentTitle:"Synthetic"},quality,{mode:"local"});
  e.layout(17,4,"printed","位于测试区域");
  e.finish();
  const latest=ctx.FulltextEditorial.ui.history()[0];
  assert.ok(latest.summary.includes("17"));
  assert.equal(latest.items[0].page,17);
  assert.equal(latest.items[0].block,4);
  assert.ok(latest.items[0].issues[0].includes("打印"));
  assert.equal(latest.items[0].source,"位于测试区域");
  ctx.FulltextEditorial.ui.clear();
});

function printFixture(values){
  const a=audit();
  const boxes=[box("测得的电压为31伏"),box("应保留不动的段落",240)];
  const full=boxes.map(b=>item(b.text,b.boxRect[0]));
  const pages={ok:full,bad:full.slice(1),worse:full.slice(0,1),
    clash:[placed("测得的电压",20,30,10,50),placed("为31伏",44,33,10,35),full[1]]};
  const logs=[],requests=[],released=[];
  const win={pdfjsLib:{getDocument(config){
    requests.push(config);
    const key=values[config.data[0]];
    return {promise:key==="error" ? Promise.reject(new Error("parser")) : Promise.resolve({
      numPages:key==="extra"?2:1,getPage:async()=>({view:[0,0,612,792],getTextContent:async()=>({
        items:pages[key].map(i=>({transform:[10,0,0,10,i.x,792-i.y],str:i.text,width:i.width,height:i.height}))})})
    }),destroy:async()=>released.push(key)};
  }}};
  const render=async out=>{
    const id=logs.length;logs.push(out);
    return {pdf:"page"+id,bytes:new Uint8Array([id])};
  };
  return {...a,pages,boxes,requests,logs,released,print:(check=()=>{},rects)=>a.v.print(0,boxes,win,render,check,rects)};
}
test("A healthy localized page is read once, using a private copy without network fetch or eval",async()=>{
  const f=printFixture(["ok"]);
  assert.equal(await f.print(),"page0");
  assert.equal(f.logs.length,1);
  assert.deepEqual(f.released,["ok"]);
  const cfg=f.requests[0];
  assert.equal(cfg.isEvalSupported,false);
  assert.equal(cfg.useWorkerFetch,false);
  assert.equal(cfg.disableAutoFetch,true);
  assert.equal(f.quality.verification.readPages,1);
  assert.equal(f.records.length,0);
});
test("A localized retry changes only the failed box and only after a whole-page check",async()=>{
  const f=printFixture(["bad","ok"]);
  assert.equal(await f.print(),"page1");
  assert.deepEqual(f.released,["bad","ok"]);
  assert.equal(f.logs[1][1],f.logs[0][1]);
  assert.equal(f.logs[1][0].text,f.logs[0][0].text);
  assert.match(f.logs[1][0].style,/font-size:9\.600pt/);
  assert.match(f.logs[0][0].style,/font-size:10pt/);
  assert.equal(f.quality.verification.reprints,1);
  assert.equal(f.records[0][2],"reprinted");
  assert.equal(f.quality.verification.flags,0);
});
test("A second loss or retry failure retains the original and flags the first location",async()=>{
  for(const outcome of ["bad","worse","error"]){
    const f=printFixture(["bad",outcome]);
    assert.equal(await f.print(),"page0");
    assert.equal(f.logs.length,2);
    assert.equal(f.released.length,2);
    assert.deepEqual(f.records[0].slice(0,3),[1,1,"printed"]);
    assert.match(f.records[0][3],/电压/);
  }
});
test("An inaccessible PDF parser degrades explicitly and is isolated per job",async()=>{
  const f=printFixture(["error","extra","error"]);
  for(let i=0;i<3;i++)assert.equal(await f.print(),"page"+i);
  assert.equal(f.requests.length,2);
  assert.equal(f.quality.verification.unread,3);
  assert.equal(f.records[0][2],"unread");
  assert.deepEqual(f.released,["error","extra"]);
  const next=printFixture(["ok"]);
  assert.equal(await next.print(),"page0");assert.equal(next.records.length,0);
});
test("Cancellation is never swallowed as a failed readback",async()=>{
  const f=printFixture(["error"]);
  await assert.rejects(f.print(()=>{throw new Error("cancelled by user");}),/cancelled by user/);
  assert.equal(f.logs.length,0);
  assert.equal(f.records.length,0);
  let i=0;
  await assert.rejects(f.print(()=>{if(++i>4)throw new Error("cancelled during read");}),/cancelled during read/);
  assert.equal(f.records.length,0);
});


test("Source spacing separates repeated elements from a protected core and shell",()=>{
  const edit=(s,t)=>ctx.FulltextScholarly.edit(s,t).text;
  const part="Co@Al<sub>2</sub>O<sub>3</sub>";
  const original="A porous Co "+part+" structure.";
  const before="多孔Co"+part+"结构。";
  assert.equal(edit(original,before),"多孔Co "+part+"结构。");
  assert.equal(edit("Carbon C C@Ag was observed.","检测到CC@Ag。"),"检测到C C@Ag。");
  for(const source of [original.replace("Co Co","CoCo"),original+original,original+" Co"+part+".",
    original.replace("Co Co","Zn Co"),original.replace("Al","Zz"),"See https://test.invalid and "+original])
    assert.equal(edit(source,before),before);
  for(const unchanged of [before+before,"样品ZCo"+part+"分类。","材料Co"+part+"a。","样品Co@Al。"])
    assert.equal(edit(original,unchanged),unchanged);
  assert.equal(edit("Deposit Zz Zz@Ag.","样品ZzZz@Ag。"),"样品ZzZz@Ag。");
});

function proofFrames(outcome="repaired") {
  const f=printFixture(["broken",outcome]);
  const first=f.boxes[0],heading="取样时间为5秒。样品的平均电导率",tail="17.3 S/m。";
  first.text=heading+"约为"+tail;
  const mark=first.text.indexOf("5秒"),at=first.text.indexOf("约为");
  first.style+="--zb-words:4;--zb-join:"+mark+","+(mark+2)+";";
  first.leadStyle=T.placementHint(null,first.style);
  first.styledSpans=[{start:0,end:2,linkKey:"a"}];
  const other=f.pages.ok[1];
  const rows=(left,right,w=161,end=61)=>[
    placed(left,20,29,10,w),placed(right,20,40,10,end),other
  ];
  f.pages.broken=rows(heading+"约","为"+tail,171);
  f.pages.repaired=rows(heading,"约为"+tail);
  f.pages.sameLine=[placed(heading+"约",20,29,10,163),placed("为",183,29.01,10,10),
                    placed(tail,20,40,10,57),other];
  f.pages.incomplete=f.pages.repaired.slice(0,2);
  f.pages.newGap=rows(heading,"约为"+tail,92);
  f.pages.overflow=rows(heading,"约为"+tail,161,200);
  f.pages.badNumber=rows(heading,"约为18.3 S/m。");
  f.pages.orphan=rows(heading,"约为"+tail,164,18);
  return {...f,first,mark,at};
}
test("A real printed seam preserves the previously fitted unit, style and local links",async()=>{
  const f=proofFrames();
  assert.equal(await f.print(undefined,pdf=>{
    assert.equal(pdf,"page1");
    return new Map([["a",[[20,21,38,30]]]]);
  }),"page1");
  assert.equal(f.logs.length,2);
  const [a,b]=f.logs[1];
  assert.equal(b,f.boxes[1]);
  assert.equal(a.styledSpans,f.first.styledSpans);
  assert.equal(a.text,f.first.text);
  assert.match(a.style,/font-size:10pt;line-height:1.12;/);
  assert.equal((a.style.match(/--zb-join:/g)||[]).length,1);
  assert.deepEqual([...a.leadStyle.wrapPlan.join],[f.mark,f.mark+2,f.at,f.at+2]);
  assert.deepEqual([...f.first.leadStyle.wrapPlan.join],[f.mark,f.mark+2]);
  const parts=Array.from(T.presentation(a.text,a.leadStyle));
  for(const word of ["5秒","约为"])
    assert.ok(parts.some(q=>q.math && q.pieces.map(p=>p.text).join("").includes(word)));
  assert.equal(f.quality.verification.measurementBoxes,1);
  assert.equal(f.records.length,0);
});
test("Keep the first page when the second print loses a mark or shifts a link outside the box",async()=>{
  for(const regions of [undefined,new Map(),new Map([["a",[[300,23,322,30]]]]),
      new Map([["a",[[20,21,38,30],[21,90,45,101]]]]),new Map([["a",[[22,21,22,31]]]])]){
    const f=proofFrames();
    assert.equal(await f.print(undefined,()=>regions),"page0");
    assert.equal(f.logs.length,2);
    assert.equal(f.records.length,0);
  }
  const wide=proofFrames();
  wide.pages.repaired[0].text=wide.pages.repaired[0].text.replace("5","５");
  assert.equal(await wide.print(undefined,()=>new Map([["a",[[20,21,38,30]]]])),"page0");
  const f=proofFrames();
  f.pages.repaired[1].text=f.pages.repaired[1].text.replace("。","");
  assert.equal(await f.print(undefined,()=>new Map([["a",[[20,21,38,30]]]])),"page0");
  assert.equal(f.logs.length,2);
});
test("The print verifier reads the two real baselines, not adjacent text items",async()=>{
  const f=proofFrames();
  f.pages.broken=f.pages.sameLine;
  assert.equal(await f.print(),"page0");
  assert.equal(f.logs.length,1);
  const g=proofFrames();
  g.pages.broken=g.pages.repaired;
  assert.equal(await g.print(),"page0");
  assert.equal(g.logs.length,1);
});
test("A failed cosmetic trial cannot replace a sound page and does not trigger a third print",async()=>{
  for(const reason of ["newGap","overflow","incomplete","badNumber","orphan","broken","error","extra"]){
    const f=proofFrames(reason);
    assert.equal(await f.print(),"page0",reason);
    assert.equal(f.logs.length,2);
    assert.equal(f.released.length,2);
    assert.equal(f.records.length,0);
    assert.equal(f.quality.verification.measurementBoxes,undefined);
  }
});
test("Do not infer a word lock from doubtful box ownership, figure labels or partial text",()=>{
  const f=proofFrames(),{repairMeasurements}=V._test;
  const attempt=(b,items=f.pages.broken)=>repairMeasurements([b],items);
  assert.ok(attempt(f.first));
  for(const extra of [{rawHTML:"equation"},{leadStyle:{role:"title"}},{leadStyle:{credits:true}},
    {style:f.first.style+"transform:rotate(90deg);"},{style:f.first.style+"--zb-free:2;"},
    {text:"其他文字"+f.first.text},{text:f.first.text.replace("17.3","17.2")}]){
    assert.equal(attempt({...f.first,...extra}),undefined);
  }
  const [a,b]=f.pages.broken;
  for(const v of [{x:251},{y:50},{tilted:true}])
    assert.equal(attempt(f.first,[a,{...b,...v}]),undefined);
  assert.equal(attempt(f.first,[a,a,b]),undefined);
});
test("A complete extra line needs real bottom space and a substantial ending",()=>{
  const f=proofFrames(),{repairMeasurements}=V._test;
  const alt=(h)=>repairMeasurements([{...f.first,boxRect:[20,20,200,20+h]}],f.pages.broken);
  const three=[placed("取样时间为5秒。样品的",20,29,10,160),placed("平均电导率约为",20,40,10,163),
    placed("17.3 S/m。",20,51,10,53)];
  assert.equal(alt(39).improved(three),true);
  assert.equal(alt(32).improved(three),false);
  assert.equal(alt(39).improved(three.map((x,i)=>i===2?{...x,width:33}:x)),false);
});
test("Moving a printed qualifier must not leave only an end citation",()=>{
  const a="读数与材料的名义厚度接近，约",b="为38 μm",c="[12,16]。";
  const first=[placed(a,20,30,10,161),placed(b+c,20,42,10,76)];
  const fix=V._test.repairMeasurements([box(a+b+c)],first);
  assert.equal(fix.improved([placed(a+b,20,30,10,177),placed(c,20,42,10,47)]),false);
  assert.equal(fix.improved([placed(a+"为",20,30,10,170),placed("38 μm"+c,20,42,10,68)]),true);
});
test("Repeated quantities, subscripts and actual UTF-16 offsets survive a column-sized print",()=>{
  const title="🧪试样Fe<sub>2</sub>O<sub>3</sub>的流量",s=title+"降至3 L/s，随后升至4 L/s。";
  const b={...box(s),boxRect:[20,20,200,75]};
  const items=[placed("🧪试样Fe2O3的流量降",20,31,10,160),placed("至3 L/s，随后升",20,44,10,170),placed("至4 L/s。",20,57,10,58)];
  const fix=V._test.repairMeasurements([b],items);
  assert.deepEqual([...fix.trial[0].leadStyle.wrapPlan.join],
    [s.indexOf("降至"),s.indexOf("降至")+2,s.indexOf("升至"),s.indexOf("升至")+2]);
  assert.equal(fix.trial[0].text,s);
  const ok=[placed("🧪试样Fe2O3的流量",20,31,10,151),placed("降至3 L/s，随后",20,44,10,167),placed("升至4 L/s。",20,57,10,70)];
  assert.equal(fix.improved(ok),true);
  assert.equal(fix.improved(items),false);
});
test("User cancellation during a typographic trial is propagated",async()=>{
  const f=proofFrames();
  await assert.rejects(f.print(()=>{if(f.logs.length===2)throw Error("cancelled before second read");}),/cancelled before second read/);
  assert.equal(f.logs.length,2);
  assert.equal(f.records.length,0);
});

function ring(w,h,style="ring"){
  const data=new Uint8ClampedArray(4*w*h);
  const y0=h*(style==="low"?.63:.22),x0=w*.5;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const dy=(y-y0)/(h*.112),dx=(x-x0)/(h*.112);
    const d=dx*dx+dy*dy;
    if((d<1 && (style==="filled" || d>.24) && (style!=="open" || dx<.4 || dy<-.22 || dy>.22)) ||
       (style==="six" && x===Math.floor(x0) && dy<=-1 && dy>-1.67))data[4*(y*w+x)+3]=255;
  }
  return data;
}
test("A degree needs an elevated ring with a clear center and ink around its entire circumference",()=>{
  const check=style=>V._test.degreeRing(ring(42,100,style),42,100);
  assert.equal(check("ring"),true);
  for(const kind of ["filled","low","open","six"])assert.equal(check(kind),false,kind);
  assert.equal(V._test.degreeRing([],42,100),false);
});
test("A number next to C or F is not by itself proof of a degree sign",async()=>{
  async function observe(mode){
    const base={fontName:"Body",fontSize:10,baseline:50};
    const chars=[{...base,c:"5",rect:[5,47,10,56]},
      {...base,c:"6",u:"6",rect:[10,50,15,55],fontName:"Symbols"},
      {...base,c:"C",rect:[15,47,22,56]}];
    if(mode==="no mark")chars.splice(1,1);
    if(mode==="digit")chars[1].fontName="Body";
    if(mode==="element")chars.push({...base,c:"o",rect:[22,47,28,56]});
    if(mode==="distant")chars[2].rect=[88,47,94,56];
    const canvas={getContext:()=>({getImageData:(_x,_y,w,h)=>({data:ring(w,h,mode)})})};
    const w={Object,document:{createElement:()=>canvas}};
    await V.relations(chars,{render:()=>({promise:Promise.resolve()})},w,{transform:[]},r=>r);
    return chars.map(c=>c.c).join("");
  }
  assert.equal(await observe("ring"),"5°C");
  assert.equal(await observe("no mark"),"5C");
  for(const mode of ["six","low","digit","distant"])assert.equal(await observe(mode),"56C",mode);
  assert.equal(await observe("element"),"56Co");
});
test("Coverage detects a missed prose line but excludes nearby corrected copies, table rows and references",()=>{
  const l=line("The pressure was measured during the entire cooling process.");
  const r=line("The structural changes were recorded throughout the experiment.",42);
  const t={...line("The main observations are listed below in the following section.",63),tableCell:true};
  const m=line("The curves were recorded in the range of interest.",84);
  const other={...l,text:"A normalization of the original line."};
  assert.equal(V._test.uncovered(l,[block(other)]),false);
  const pages=[{layout:{lines:[l,r,t,m],refLines:[r],blocks:[block(other)]}}];
  const quality={};
  V.begin(pages,{owned:[[]]},quality,null,"zh-CN");
  assert.deepEqual([...quality.layoutReview],[1]);
  assert.equal(quality.verification.flags,1);
});
test("Recombining a cross-page sentence checks both the text and script positions",()=>{
  const f=audit(),r="实验采用H<sub>2</sub>O。",g={text:"A sentence",parts:[
    {text:"A ",number:0,index:1,block:block(line("A "))},
    {text:"sentence",number:1,index:0,block:block(line("sentence"))}]};
  const intact=["",r],incorrect=["实验采用","H2O。"];
  assert.ok(V._test.sameRuns(r,intact));
  assert.ok(!V._test.sameRuns(r,incorrect));
  assert.deepEqual(f.v.distribution(g,r,intact,()=>assert.fail("no retry expected")),intact);
  assert.deepEqual(f.v.distribution(g,r,incorrect,()=>intact),intact);
  const fallback=f.v.distribution(g,r,["少字",""],()=>incorrect,b=>b===g.parts[0].block);
  assert.deepEqual([...fallback],[r,""]);
  assert.equal(f.quality.verification.repairs,2);
  const original=f.v.distribution(g,r,incorrect,()=>incorrect,()=>false);
  assert.deepEqual([...original],["A ","sentence"]);
  assert.deepEqual(f.records.map(v=>[v[0],v[2]]),[[1,"seam"],[2,"seam"]]);
});
test("Link relocation receives the checked fragments, even when the second page starts first",async()=>{
  const text="We tested the alloy in the chamber.";
  const a={text:"We tested ",number:0,index:0,block:block(line("We tested ")),part:0};
  const b={text:"the alloy in the chamber.",number:1,index:0,block:block(line("the alloy in the chamber.")),part:1};
  const g={text,owner:0,parts:[a,b]};a.group=b.group=g;
  const flow={groups:[g],owned:[[g],[]],fragments:[[a],[b]]};
  let logged="";
  const task=ctx.FulltextFlow.translator(flow,async texts=>texts.map(()=>"对样品进行了测试。"),
    ()=>true,(_,texts)=>{logged=texts.join("/")},(source,reply,proposed)=>{
      assert.equal(source,g);
      assert.equal(proposed.join(""),reply);
      return ["",reply];
    });
  const job={check(){}};
  const [second,first]=await Promise.all([task(1,job),task(0,job)]);
  assert.equal(first[0],"");
  assert.equal(second[0],"对样品进行了测试。");
  assert.equal(logged,"/对样品进行了测试。");
});

function captionSample(head,rest,captionFace="Label",detailFace="Other"){
  const l=line(head+(rest?" "+rest:""));
  V.capture(l,[...face(head,captionFace),...face(rest,detailFace)]);
  return block(l);
}
test("Caption style follows a label, a caption title, or the entire caption as separate cases",()=>{
  const pairs=[
    ["Figure 5.","Microscope images of the films.","图5. 显微图像。","图5."],
    ["Figure 5 | Microscope images.","More details for each panel.","图5 | 显微图像。各分图的说明。","图5 | 显微图像。"],
    ["Figure 5 | The chemical structure of the oxide.","","图5 | 氧化物的化学结构。","图5 | 氧化物的化学结构。"]
  ];
  for(const [head,tail,zh,label] of pairs){
    const b=captionSample(head,tail);
    const cue=V._test.captionCue(b);
    assert.ok(cue,head);
    const style={role:"caption",bold:true,captionNumber:cue.number,entire:cue.entire,opening:cue.opening};
    const spans=T.emphasis(zh,style);
    assert.equal(spans.length,1,zh);
    assert.equal(zh.slice(0,spans[0].end),label);
    assert.equal(T.emphasis(zh.replace("5","51"),style).length,0);
  }
  for(const [head,tail] of [["Figure 6","shows the result."],["Table 2","lists samples."],["3.5.","An experiment."]])
    assert.equal(V._test.captionCue(captionSample(head,tail)),undefined);
});
test("sideways table captions use their own frame and preserve the original extent of bold text",async()=>{
  const local=[0,1,-1,0,650,0], cells=[1,2,3];
  const label=captionSample("Table II.","The grain size distribution.","AdvTimes-b","AdvTimes");
  const all=captionSample("Table 6 Mechanical properties of new alloys.","","Subset-B");
  const body=captionSample("Table 6 lists properties of these alloys.","","Subset-B");
  const optical=captionSample("Table 7 Magnetic properties of alloys.","","Unlabelled");
  const rotated=[label,all,body,optical];
  for(const b of rotated)Object.assign(b,{rotation:270,inlineFrame:local});
  const s="Within this laboratory experiment the reference is measured in a second compartment.";
  const a=line(s);
  V.capture(a,face(s,"Regular"));
  const blocks=[...rotated,block(a,a,a,a)];
  const cache=new Map([["Unlabelled/l",.146],["Regular/l",.091]]);
  const check=tableFrames=>V.captions({page:{},win:{},blocks,tableFrames},cache,()=>{});
  await check([{local:[...local],cells},{local,cells:cells.slice(0,2)}]);
  assert.ok(rotated.every(b=>!b.leadStyle));
  await check([{local,cells}]);
  assert.equal(label.leadStyle.captionNumber,"II");
  assert.equal(label.leadStyle.entire,false);
  assert.equal(all.leadStyle.entire,true);
  assert.equal(optical.leadStyle.entire,true);
  assert.equal(body.leadStyle,undefined);
});
test("Ordinary letters and noisy contours cannot authorize a bold caption",()=>{
  function sample(width,slash=false){
    const data=new Uint8ClampedArray(32*104*4);
    for(let y=17;y<79;y++)for(let x=5;x<5+width;x++){
      if(slash && y>38 && y<63 && x===9)continue;
      data[4*(32*y+x)+3]=255;
    }
    return V._test.stroke(data,32,104,100);
  }
  assert.equal(sample(8),.08);
  assert.equal(sample(13),.13);
  assert.equal(sample(14,true),undefined);
  assert.equal(sample(1),undefined);
  assert.equal(sample(27),undefined);
});
test("Optical caption evidence is scoped to the document and does not promote body text",async()=>{
  const l=captionSample("Figure 7.","Measurements of the whole specimen.");
  const s="Within this experiment the reference is measured in a second compartment.";
  const a=line(s);
  V.capture(a,face(s,"Other"));
  const p=block(a,a,a,a);
  const cache=new Map([["Label/i",.148],["Other/i",.09]]);
  await V.captions({page:{},win:{},blocks:[l,p]},cache,()=>{});
  assert.ok(l.leadStyle.bold);
  assert.equal(l.leadStyle.entire,false);
  assert.equal(p.leadStyle,undefined);
  const different=captionSample("Figure 7.","Measurements after heating.");
  await V.captions({page:{},win:{},blocks:[different,p]},new Map([["Label/i",.107],["Other/i",.104]]),()=>{});
  assert.equal(different.leadStyle,undefined);
  const labelled=captionSample("Table 4.","The pressure data.","MetaMedium","MetaNormal");
  await V.captions({page:{},win:{},blocks:[labelled]},new Map(),()=>{});
  assert.equal(labelled.leadStyle.bold,true);
  const noncaption=captionSample("Table 4","reports the values.","MetaMedium","MetaNormal");
  await V.captions({page:{},win:{},blocks:[noncaption]},new Map(),()=>{});
  assert.equal(noncaption.leadStyle,undefined);
});
test("Printed order, signs, degree units and repeated boxes matter in English as well as Chinese",()=>{
  const f=(text,read)=>[...missingLayer([box(text)],[item(read)])];
  for(const [a,b] of [["峰值为1234","峰值为1243"],["250 °C","250 C"],["100.5 ± 1 K","100.5 1 K"],
    ["Voltage 10 mV","Voltage 10 V"],["磁感应为−15 T","磁感应为15 T"],["x < 0.5","x > 0.5"]])
    assert.deepEqual(f(a,b),[0],a);
  for(const [a,b] of [["−25dB","-25dB"],["温度为30 ℃","温度为30°C"],["Fe<sub>3</sub>O<sub>4</sub>","Fe₃O₄"]])
    assert.deepEqual(f(a,b),[]);
  assert.deepEqual([...missingLayer([box("30 K"),box("30 K",250)],[item("30 K")])],[1]);
});
test("Rotated labels do not cause false horizontal-overflow warnings",()=>{
  const b=box("Stress (MPa)");
  const x={...item(b.text),width:215,height:9};
  assert.deepEqual([...missingLayer([b],[x])],[0]);
  assert.deepEqual([...missingLayer([{...b,style:"transform:rotate(-90deg)"}],[x])],[]);
});
test("Successful local corrections and outstanding questions stay separate in the review log",()=>{
  const {flow}=audit(),quality={verification:{readPages:9,joined:5,reprints:1,recovered:2}};
  const log=ctx.FulltextEditorial.begin(flow,{langto:"zh-CN",documentTitle:"Example"},quality,{mode:"local"});
  log.layout(2,1,"joined","30 K",true);
  log.layout(5,2,"reprinted","Test",true);
  log.layout(8,1,"placement","Screen");
  log.finish();
  const [record]=ctx.FulltextEditorial.ui.history();
  assert.equal(record.items[0].page,8);
  assert.equal(record.items[0].issues.length,1);
  assert.equal(record.items[1].issues.length,0);
  assert.match(record.summary,/第 8 页的 1 处/);
  assert.match(record.summary,/回读译文页 9/);
  assert.match(record.summary,/重排后通过的页数 1/);
  ctx.FulltextEditorial.ui.clear();
});

function findings(){
  return [line("4. Conclusions",60),line("The strengths of the different alloys were measured.",75),
    line("(1) The original alloy was softer than the other samples.",103),
    line("(2) The samples were stable throughout the experiment.",116),
    line("(3) The same trends were observed in all measurements.",129),
    line("(4) The measured field was progressively increased.",142),
    line("(5) The alloy can be used in rotating machines.",155)];
}
test("An earlier numbered conclusion cannot borrow authors, years or its successor from the bibliography",()=>{
  const pre=findings(),section=line("References",241);
  const refs=Array.from({length:8},(_,i)=>line((i+1)+". Doe, A. Sample journal 201"+i+".",261+i*12));
  const nonrefs=[...pre,line("Author contributions: A.B. and C.D. prepared the samples.",190),
    line("Writing: A.B., C.D., G.H.",202),line("Funding: 2024.",214),section];
  const out=L.referenceLines([...nonrefs,...refs],600,780);
  for(const r of nonrefs)assert.equal(out.kept.has(r),false,r.text);
  for(const r of refs)assert.equal(out.kept.has(r),true,r.text);
  assert.equal(out.continuation.number,9);
  assert.equal(V._test.suspectReferences(refs),undefined);
});
test("The second column of a bibliography may start higher than its heading",()=>{
  const section=line("References",420),a=line("[1] A. Example, 2020.",441),
    b=line("[2] B. Example, 2021.",455),c=line("[3] C. Example, 2022.",61,225,328),
    d=line("[4] D. Example, 2023.",75,225,328);
  const prior=line("1. Introduction",54);
  const {kept}=L.referenceLines([prior,section,a,b,c,d],600,780);
  for(const r of [a,b,c,d])assert.equal(kept.has(r),true,r.text);
  assert.equal(kept.has(prior),false);
});
test("Unheaded lists of findings stop before contributor initials and funding dates",()=>{
  const list=findings();
  const {kept}=L.referenceLines([...list,line("Author contributions: X.Y. and A.B.",210),
    line("C.D. and Y.Z. were responsible for editing.",224),line("Funded in 2022 and 2023.",238)],600,780);
  for(const l of list)assert.equal(kept.has(l),false);
});
test("An independent check can still flag an entire section incorrectly excluded as bibliography",()=>{
  const lines=findings(),calls=[];
  const q={};
  const layout={lines,refLines:lines,blocks:[]};
  V.begin([{layout}],{owned:[[]]},q,{layout:(...xs)=>calls.push(xs)},"zh-CN");
  assert.equal(q.verification.flags,1);
  assert.equal(calls[0][2],"references");
  assert.match(calls[0][3],/Conclusions/);
  assert.equal(V._test.suspectReferences(lines.slice(2)),lines[2]);
  assert.equal(V._test.suspectReferences([line("Conclusion"),line("A. Author, B. Author. J. Phys. 2018, 32, 2.",38)]),undefined);
});

const placed=(text,x,y,h,w)=>({text,x,y,height:h,width:w});
test("two independent source passages restore only the missing chemical indices in a caption",()=>{
  const {documentedCompounds,materialScripts}=V._test;
  const a="SiO<sub>2</sub>",b="Ti<sub>3</sub>SiC<sub>2</sub>";
  const groups=[{text:"We deposited "+a+"/Si with "+b+"."},{text:b+" and "+a+" were compared."}];
  const source="Fig. 5. (a) SiO2/Si and (b) Ti3SiC<sub>2</sub>.";
  const zh="图5. (a) SiO2/Si 和 (b) Ti3SiC<sub>2</sub>，见[16]。";
  const expected="图5. (a) "+a+"/Si 和 (b) "+b+"，见[16]。";
  const index=documentedCompounds(groups);
  assert.equal(index.size,2);
  assert.equal(materialScripts(index,source,zh),expected);
  assert.equal(materialScripts(index,source,expected),expected);
  assert.equal(T.plain(expected),T.plain(zh));
  const g={text:source,parts:[]},before=JSON.stringify(groups),quality={};
  const run=V.begin([],{groups:[g,...groups],owned:[[g]]},quality,null,"zh-CN");
  assert.equal(run.translate(0,[zh])[0],expected);
  assert.equal(quality.verification.scriptRepairs,1);
  assert.equal(JSON.stringify(groups),before);
  assert.equal(g.text,source);
  assert.equal(V.begin([],{groups,owned:[[g]]},{},null,"fr").translate(0,[zh])[0],zh);
  assert.equal(V.begin([],{groups:[g],owned:[[g]]},{},null,"zh").translate(0,[zh])[0],zh);
});
test("ambiguous formula support, charges, identifiers and outer scripts never authorize a correction",()=>{
  const {documentedCompounds,materialScripts}=V._test;
  const good="MnO<sub>2</sub>",src="The tetragonal MnO2 structure.",draft="四方MnO2结构。";
  const a={text:good+" particles."},b={text:"We prepared "+good+"."};
  const list=[a,b];
  const yes=documentedCompounds(list);
  assert.equal(materialScripts(yes,src,draft),"四方"+good+"结构。");
  for(const evidence of [[a],[a,a],[a,{...a}],list.concat({text:"MnO<sup>2</sup>."}),
      [{text:"MnO2."},{text:"MnO2 particles."}],[a,{text:"https://example.org/"+good}]]){
    const index=documentedCompounds(evidence);
    assert.equal(materialScripts(index,src,draft),draft);
  }
  for(const t of ["MnO2a","aMnO2","MnO2.5","MnO2+","MnO2−","MnO2-","MnO<sup>2</sup>",
     "N<sub>M(MnO2)</sub>","https://example.org/MnO2","10.1000/MnO2","MnO2与MnO2"]){
    const v="参见"+t+"。";assert.equal(materialScripts(yes,src,v),v,t);
  }
  assert.equal(materialScripts(yes,"Only MnO was present.",draft),draft);
  for(const s of ["N5224A","FSCF6","S8","SiC1","PSN1","MnO28","MnO2x","O2","Ti3","XxO2","Fe20Cr7Al"])
    assert.equal(T.isIndexedCompound(s),false,s);
});
test("melting indices retain both printed levels, including inner positions after parentheses",()=>{
  const render=s=>[...T.presentation(s)].flatMap(q=>q.pieces);
  const ti="T<sub>M(TiO2)</sub>",al="T<sub>M(Al2O3)</sub>";
  for(const [v,want] of [[ti,"2"],[al,"23"],["T<sub>m(SiO2)</sub>","2"],
     ["T<sub>M(S1)</sub>",""],["T<sub>M(CO2)</sub>",""],["T<sub>M(PN1)</sub>",""],
     ["V<sub>H2</sub>",""],["ρ<sub>Fe3O4</sub>",""],["T<sub>M(Al2O3-4)</sub>",""]]){
    const parts=render(v);
    assert.equal(parts.map(p=>p.text).join(""),T.plain(v));
    assert.equal(parts.filter(p=>p.style.includes("55%")).map(p=>p.text).join(""),want);
  }
  const sample=(h,y)=>[placed("T",5,10,10,5),placed("M(TiO",10,12,7.2,15),placed("2",25,y,h,4),placed(")",29,12,7.2,2)];
  const a=V._test.checkScripts(ti,sample(5.5,13.4));assert.equal(a.checked,2);assert.equal(a.wrong,0);
  assert.equal(V._test.checkScripts(ti,sample(7.2,12)).wrong,1);
});


test("a visibly lowered digit can be restored in one caption without changing the provider text",()=>{
  const source="Fig. 2. SiO2/Si was compared with ZrO2.",word="图2. SiO2/Si 和 ZrO2。";
  const render=(dy,size,opts={})=>{
    const pos=source.indexOf("2/"),line={text:source,size:9};
    const gs=Array.from(source,(c,i)=>({
      c,size:i===pos?size:9,baselineY:10+(i===pos?dy:0),box:[5*i+(i===pos?(opts.gap||0):0),2,5*i+5,12],
      fontName:"Body",spaceAfter:i===pos-1 && opts.space,scriptBase:i===pos && opts.baseline
    }));
    V.capture(line,gs);
    assert.equal(line.text,source);
    const parts=[{block:{lines:[line]}}];
    const index=new Map();
    const result=V._test.materialScripts(index,source,word,parts);
    assert.equal(index.size,0);
    assert.equal(V._test.materialScripts(index,source,word,[{block:{lines:[{...line}]}}]),word);
    assert.equal(T.plain(result),word);
    return result;
  };
  assert.equal(render(.5,6),"图2. SiO<sub>2</sub>/Si 和 ZrO2。");
  for(const args of [[.5,8],[.5,9],[.2,6],[-.5,6],[0,6],[.5,6,{gap:2.5}],[.5,6,{space:true}],[.5,6,{baseline:true}]])
    assert.equal(render(...args),word);
});

test("a gas index on pressure has two measurable script levels even without an explicit phase",()=>{
  const value="p<sub>O2</sub>";
  const render=s=>[...T.presentation(s)].flatMap(part=>part.pieces);
  for(const expr of [value,"P<sub>CO2</sub>","氧分压p<sub>O2</sub>。","p<sub>H2O(g)</sub>"]){
    const a=render(expr);
    assert.equal(a.map(p=>p.text).join(""),T.plain(expr));
    assert.ok(a.some(p=>p.text==="2" && p.style.includes("font-size:55%")));
  }
  for(const expr of ["V<sub>O2</sub>","p<sub>H12</sub>","p<sub>1/2</sub>","P<sub>2</sub>","p<sub>c</sub>"])
    assert.ok(!render(expr).some(p=>p.style.includes("font-size:55%")));
  const print=(y,h)=>[placed("p",20,33,10,5),placed("O",25,35,7.2,5),placed("2",30,y,h,3)];
  const proof=V._test.checkScripts(value,print(36,5.5));
  assert.equal(proof.checked,2);assert.equal(proof.wrong,0);
  assert.equal(V._test.checkScripts(value,print(35,7.2)).wrong,1);
  assert.equal(V._test.checkScripts(value,[placed("p",20,33,10,5),placed("O2",25,35,7.2,8)]).wrong,1);
});
test("The geometric check distinguishes a lowered index from a flattened or raised index",()=>{
  const b=box("Al<sub>2</sub>O<sub>3</sub>");
  const pdf=(y,h)=>[placed("Al",20,33,10,9),placed("2",29,y,h,4),placed("O",33,33,10,6),placed("3",39,35,7.2,4)];
  const info={};
  assert.deepEqual([...missingLayer([b],pdf(35,7.2),info)],[]);
  assert.equal(info.scripts,2);
  for(const [y,h] of [[33,7.2],[33,10],[30,7.2],[35,10]]){
    const scan={};
    assert.deepEqual([...missingLayer([b],pdf(y,h),scan)],[0]);
    assert.ok(scan.misplaced.has(0));
  }
  assert.deepEqual([...missingLayer([b],[placed("Al₂O₃",20,33,10,25)])],[]);
});
test("The superscript of a measurement must rise above its unit, including on a wrapped line",()=>{
  const b=box("42 A m<sup>2</sup>/kg");
  const pdf=y=>[placed("42 A",20,25,10,20),placed("m",20,38,10,9),placed("2",29,y,7.2,4),placed("/kg",33,38,10,13)];
  assert.deepEqual([...missingLayer([b],pdf(35.25))],[]);
  assert.deepEqual([...missingLayer([b],pdf(40))],[0]);
  assert.deepEqual([...missingLayer([b],[placed("42 Am2/kg",20,33,10,43)])],[0]);
  const other=pdf(35.25);other[2].y=22;
  assert.equal(V._test.checkScripts(b.text,other).checked,0);
});
test("Decimal points survive extraction regardless of item breaks and caption whitespace",()=>{
  const b=box("图2. 60 wt %，磁感应强度为1.5 T");
  const items=[item("图2."),item(" "),item("60 wt %，磁感应强度为1"),item("."),item("5 T")];
  assert.deepEqual([...missingLayer([b],items)],[]);
  assert.deepEqual([...missingLayer([b],items.filter(q=>q.text!=="."))],[0]);
  const q={text:"25.0 K",recovered:"quantity"};
  assert.equal(preserved(q,"温度为−25 K"),false);
  assert.equal(preserved(q,"温度为25 K"),true);
});
test("Sources with stale symbol marks are recoverable without inventing service output",()=>{
  const {v,orig}=audit();
  const drafts=["峰值约为。"];
  const fixed=v.prepare(0,drafts);
  assert.equal(drafts[0],"峰值约为。");
  assert.equal(fixed[0],"峰值约为184 ± 2 Am<sup>2</sup>/kg。");
  assert.equal(v.prepare(0,fixed)[0],fixed[0]);
  assert.equal(orig.lines[1].text,"~184 ± 2 Am<sup>2</sup>/kg.");
});

test("a reference after a technical result cannot become part of an exponent",()=>{
  const separate=V._test.separateCitations;
  for(const [source,stem,ref] of [
    ["The permittivity is lower than ten.","介电常数低于10","5"],
    ["The value is 10 kJ mol<sup>−1</sup>.","结果为10 kJ mol<sup>−1</sup>","30"],
    ["The sample contains Al<sub>2</sub>O<sub>3</sub>.","试样含Al<sub>2</sub>O<sub>3</sub>","22"],
    ["The coefficient is chosen as 0.5.","系数为0.5","14,15"],
    ["The width is 2 μm.","宽度为2 μm","4c,20,24"]
  ]){
    const marker="<sup>"+ref+"</sup>";
    const expected=stem+"。"+marker+"下句。",en=source+marker+" Next.";
    assert.equal(separate(en,stem+marker+"。下句。"),expected);
    assert.equal(T.cleanPunctuation(expected),expected);
    assert.equal(separate(en,expected),expected);
    assert.equal(T.plain(expected),T.plain(T.displayParts(expected).map(p=>p.text).join("")));
  }
  assert.equal(T.cleanPunctuation("保持。<sup>19</sup>"),"保持<sup>19</sup>。");
});
test("separating citations needs one-to-one source evidence and keeps actual powers",()=>{
  const separate=V._test.separateCitations;
  for(const [a,b] of [
    ["It reached 10<sup>5</sup>.","达到10<sup>5</sup>。"],
    ["The area is 2 m<sup>2</sup>.","面积为2 m<sup>2</sup>。"],
    ["10<sup>5</sup>.<sup>5</sup>","达到10<sup>5</sup>。"],
    ["Ten.<sup>5</sup>","达到10<sup>5</sup>。又见<sup>5</sup>。"],
    ["It is 10.<sup>15</sup>","达到10<sup>5</sup>。"],
    ["It is 10.<sup>5</sup>","达到10<sup>[5]</sup>。"],
    ["The temperature was 10.","温度为10<sup>°</sup>C。"]
  ])assert.equal(separate(a,b),b);
});
test("list citations stay distinguishable after a translated conjunction",()=>{
  const en="Fields of 500,<sup>41</sup> and 130 Oe.";
  const zh="场强为500<sup>41</sup>和130 Oe。";
  const expected="场强为500<sup>[41]</sup>和130 Oe。";
  assert.equal(V._test.separateCitations(en,zh),expected);
  assert.equal(V._test.separateCitations(en,expected),expected);
  const a="At 300,<sup>6</sup> 400,<sup>9</sup> and 500 K,<sup>10</sup> the area is 2 m<sup>2</sup>.";
  const b="在300、<sup>6</sup>400<sup>9</sup>和500 K<sup>10</sup>，面积为2 m<sup>2</sup>。";
  const c="在300<sup>[6]</sup>、400<sup>[9]</sup>和500 K<sup>[10]</sup>，面积为2 m<sup>2</sup>。";
  assert.equal(V._test.separateCitations(a,b),c);
  assert.equal(V._test.separateCitations(a,c),c);
});
test("the final group pass also checks restored translations and leaves other languages alone",()=>{
  const q={},flow={owned:[[{text:"Below ten.<sup>5</sup>",parts:[]}]]};
  const zh="低于10<sup>5</sup>。";
  assert.equal(V.begin([],flow,q,null,"zh-CN").translate(0,[zh])[0],"低于10。<sup>5</sup>");
  assert.equal(q.verification.citationGroups,1);
  assert.equal(V.begin([],flow,{},null,"fr").translate(0,[zh])[0],zh);
});

test("a variable and its measurement are reordered together only when supported by the English pair",()=>{
  const symbol="RL<sub>min</sub>";
  const en="A has a "+symbol+" value of −17 dB at 13 GHz, B has a "+symbol+" value of −47.6 dB at 3.17 GHz.<sup>26</sup>";
  const s="A在13 GHz时−17 dB值为"+symbol+"，B在3.17 GHz时−47.6 dB值为"+symbol+"<sup>26</sup>。";
  const expected="A在13 GHz时的"+symbol+"值为−17 dB，B在3.17 GHz时的"+symbol+"值为−47.6 dB<sup>26</sup>。";
  const edit=(a,b)=>ctx.FulltextScholarly.edit(a,b).text;
  assert.equal(edit(en,s),expected);
  assert.equal(edit(en,expected),expected);
  for(const value of ["17 dB","−17 T","−1.7 dB","−17 dB·m"]){
    const q="样品在13 GHz时"+value+"值为"+symbol+"。";
    assert.equal(edit(en,q),q);
  }
  assert.equal(edit("A has a P value of 12 MPa.","测得12 MPa值为P。"),"测得P值为12 MPa。");
  assert.equal(edit("A has a P value of 12 MPa.","测得12 MPa值为B。"),"测得12 MPa值为B。");
});

test("a numberless axis can recover a split unit from its exact parenthesized source",()=>{
  const edit=(a,b)=>ctx.FulltextScholarly.edit(a,b).text;
  for(const [source,draft,expected] of [
    ["Magnetization (emu/g)","磁化强度(em u/g)","磁化强度(emu/g)"],
    ["Frequency (GHz)","频率（G Hz）","频率（GHz）"],
    ["Volume (cm<sup>3</sup>)","体积（c m<sup>3</sup>）","体积（cm<sup>3</sup>）"],
    ["Field (kOe) and time (ms)","磁场(k Oe)和时间(m s)","磁场(kOe)和时间(ms)"]
  ]){
    assert.equal(edit(source,draft),expected);
    assert.equal(edit(source,expected),expected);
  }
});
test("units with a different case, product, prefix, index or no source match stay unchanged",()=>{
  const edit=(a,b)=>ctx.FulltextScholarly.edit(a,b).text;
  for(const [source,draft] of [
    ["Position times time (m s)","位置乘以时间(m s)"],
    ["Intervals (ms) and products (m s)","乘积(m s)"],
    ["Products (m s) and intervals (ms)","乘积(m s)"],
    ["Amplitude (mV)","振幅(M V)"],
    ["Time (s)","时间(m s)"],
    ["Magnetization (emu/g)","磁化强度(em u/kg)"],
    ["Volume (cm<sup>3</sup>)","面积(c m<sup>2</sup>)"],
    ["Frequency in GHz","频率（G Hz）"],
    ["Doped material (CoO)","材料(Co O)"]
  ])assert.equal(edit(source,draft),draft);
});

test("Matching a recovered script requires its actual base and preserves case and repeated symbols",()=>{
  const fix=V._test.termScripts;
  const src="The ceramic fibres (ABs) and AB<sub>S</sub> give ε<sub>r</sub> = ε′ − jε″.";
  const bad="纤维（<sup>ABs</sup>）及<sup>ABS</sup>满足（<sup>εr=ε′−jε″</sup>）。";
  const expected="纤维（ABs）及AB<sub>S</sub>满足（ε<sub>r</sub> = ε′ − jε″）。";
  assert.equal(fix(src,bad),expected);
  assert.equal(fix(src,expected),expected);
  for(const other of ["值 H<sup>ABS</sup>。","材料<sup>XYZ</sup>。","两个<sup>ABs</sup>及<sup>ABs</sup>。"])
    assert.equal(fix(src,other),other);
  const genuine="The signal P<sup>ABS</sup> in ABS was strong.";
  assert.equal(fix(genuine,"记为<sup>ABS</sup>。"),"记为<sup>ABS</sup>。");
});
test("A radical over a ratio needs a unique source grouping, including the order of its operands",()=>{
  const fix=V._test.termScripts;
  const term="(η ∝ √(μ<sub>r</sub>/ε<sub>r</sub>))";
  const src="The impedance "+term+" is low.";
  const bad="阻抗<sup>(η∝</sup>√<sup>μ</sup><sub>r</sub><sup>/ε</sup><sub>r</sub><sup>)</sup>很低。";
  assert.equal(fix(src,bad),"阻抗"+term+"很低。");
  const report={},other=src.replace("μ","ε");
  assert.equal(fix(other,bad,report),bad);
  assert.equal(report.ambiguous,true);
});
test("A conjunction on the index baseline is translated between like variables and kept out of masks",()=>{
  const s="where τ<sub>0</sub>, ε<sub>s,</sub> <sub>and</sub> ε<sub>∞</sub> are constants.";
  assert.match(T.maskFormulas(s).input,/⟧, and ⟦ZFM/);
  const t="其中τ<sub>0</sub>、ε<sub>s,and</sub>、ε<sub>∞</sub>为常数。";
  const fixed="其中τ<sub>0</sub>、ε<sub>s</sub>、ε<sub>∞</sub>为常数。";
  assert.equal(V._test.listScripts(s,t),fixed);
  assert.equal(V._test.listScripts(s,fixed),fixed);
  assert.equal(V._test.listScripts(s.replace("ε<sub>∞","μ<sub>∞"),t),t);
  const real="A<sub>and</sub> and B<sub>or</sub> are labels.";
  assert.equal(T.joinIndexFragments(real),real);
});
test("A sentence-ending reference is separated from a fractional exponent only on the original base",()=>{
  const fix=V._test.scriptBoundaries;
  const x="(b/c)<sup>2/3</sup>",src="We obtained "+x+" under strain.<sup>17</sup>";
  const t="得到(b/c)<sup>2/317</sup>。";
  assert.equal(fix(src,t),"得到"+x+"。<sup>17</sup>");
  for(const other of [src.replace("b/c","c/b"),src.replace(".<sup>"," x<sup>"),src.replace("17","19"),
    src+" Also (b/c)<sup>2/317</sup>.",src+" Elsewhere.<sup>17</sup>",src+" Also "+x])
    assert.equal(fix(other,t),t);
  assert.equal(fix(src,t+"引文<sup>17</sup>。"),t+"引文<sup>17</sup>。");
});
test("a punctuation repair consumes the entire original reference list including separately raised joins",()=>{
  const fix=V._test.scriptBoundaries;
  const sup=x=>"<sup>"+x+"</sup>";
  for(const [begin,parts,join,out] of [
    [".",["3,5,11","–","16,24,37"],"。","3,5,11–16,24,37"],
    ["!",["4,16","−19,23","–","25"],"！","4,16–19,23–25"],
    ["?",["8,19–","22,36–","38"],"？","8,19–22,36–38"],
    [",",["1,7–","12"],"","1,7–12"],
    [",",["5","–9,12,18,21–23"],"","5–9,12,18,21–23"],
    ["",["7,9,13","–15,21–","23"],"","7,9,13–15,21–23"]
  ]){
    const source="Other authors"+begin+parts.map(sup).join(" ")+" followed.";
    const word=begin===","?"原文，":"原文";
    const draft=word+sup(parts[0])+join+" "+parts.slice(1).map(sup).join(" ")+" 随后";
    const expected=word+join+sup(out)+" 随后";
    assert.equal(fix(source,draft),expected);
    assert.equal(fix(source,expected),expected);
  }
});
test("an ambiguous, inconsistent or descending superscript chain is not a citation repair",()=>{
  const fix=V._test.scriptBoundaries;
  const x="<sup>3,6</sup> <sup>–</sup> <sup>9,15</sup>";
  const src="Authors."+x,zh="作者"+x.replace("</sup>","</sup>。");
  for(const [a,b] of [
    [src+" More."+x,zh],[src+" More.<sup>3,6–9,15</sup>",zh],[src,zh+"其他"+zh],
    [src.replace("6","8"),zh],[src.replace("–",""),zh],[src.replace(".","?"),zh],
    [src,zh.replace("9","7")],[src,zh.replace("。","！")],[src,zh+"。"],
    [src,zh.replace("–","3")],[src.replace("6","26"),zh.replace("6","26")],
    [src.replace("6","1 6"),zh.replace("6","1 6")],
    ["Term 10"+x,zh],["Valence."+x+"Fe",zh],
    ["It is 10<sup>3</sup>–10<sup>6</sup> Hz.","频率为10<sup>3</sup>–10<sup>6</sup> Hz。"],
    ["Units m<sup>2</sup> <sup>−5</sup>.","面积m<sup>2</sup> <sup>−5</sup>。"],
    ["Ions <sup>18</sup>O<sup>−</sup>, <sup>27</sup>Al.","离子<sup>18</sup>O<sup>−</sup>、<sup>27</sup>Al。"],
    ["The field,<sup>8</sup> <sup>13</sup> is shown.","场，<sup>8</sup> <sup>13</sup>所示。"]
  ])assert.equal(fix(a,b),b,a);
});
test("untouched original text and raised numbers next to translated values are not merged",()=>{
  const fix=V._test.scriptBoundaries;
  const range="<sup>2</sup> <sup>−5</sup>";
  const en="Reactions."+range;
  for(const draft of [en,"Studies."+range,"测得10"+range+" Hz。","条件是m"+range+"。","符号X<sub>A</sub>"+range])
    assert.equal(fix(en,draft),draft);
});
test("clause punctuation around a raised reference retains exactly one necessary separator",()=>{
  const fix=V._test.separateCitations;
  for(const [en,zh,expected] of [
    ["These crystals,<sup>8</sup> which form a film","晶体、<sup>8</sup>，形成膜","晶体<sup>8</sup>，形成膜"],
    ["It was 3 dB,<sup>4</sup> whereas","为3 dB、<sup>4</sup>，而","为3 dB，<sup>4</sup>而"],
    ["It was J/m<sup>3</sup>,<sup>18</sup> so","为J/m<sup>3</sup>，<sup>18</sup>，因此","为J/m<sup>3</sup>，<sup>18</sup>因此"],
    ["The equation:<sup>12,14</sup> where","下式：<sup>12,14</sup>，其中","下式：<sup>12,14</sup>其中"],
    ["It was Al<sub>2</sub>O<sub>3</sub>,<sup>9</sup> which","为Al<sub>2</sub>O<sub>3</sub>、<sup>9</sup>，它","为Al<sub>2</sub>O<sub>3</sub>，<sup>9</sup>它"]
  ]){
    assert.equal(fix(en,zh),expected);
    assert.equal(fix(en,expected),expected);
  }
});
test("a separator around a power or a repeated reference needs unique evidence",()=>{
  const fix=V._test.separateCitations;
  const id="<sup>8</sup>",zh="小球、"+id+"，形成膜";
  for(const [en,draft] of [
    ["X"+id+" is raised.",zh],["Particles,"+id+", form a film",zh],
    ["Particles,"+id+" and crystals,"+id+" form a film",zh],["Particles,"+id+" form a film",zh+zh],
    ["Particles,"+id+" form a film","小球、"+id+"形成膜"],
    ["A value:"+id+" followed by","数值："+id+"，其中"],
    ["The equation:"+id+" where","下式："+id+"，然而"]
  ])assert.equal(fix(en,draft),draft);
});
test("A broken reference range must appear together in the source before moving its punctuation",()=>{
  const fix=V._test.scriptBoundaries;
  const a="Evidence.<sup>2</sup> <sup>−5</sup>",b="依据<sup>2</sup>。 <sup>−5</sup>";
  assert.equal(fix(a,b),"依据。<sup>2–5</sup>");
  assert.equal(fix(a.replace("−5","−6"),b),b);
  assert.equal(fix(a.replace(".",""),b),b);
  assert.equal(fix("A<sup>2</sup> and B<sup>−5</sup>",b),b);
});

test("Separated numbered headings terminate wrapping only with a strong physical break",()=>{
  const last={...line("2.3. Synthesis of the magnetic films"),printBold:true,paragraphEnd:true};
  const first=line("A suitable copper solution was prepared.",39,300,45);
  assert.ok(V.sectionBreak(block(last),first));
  const above={...line("3.5 Comparison of",8),bold:true};
  assert.ok(V.sectionBreak(block(above,{...last,text:"several oxide films"}),first));
  for (const delta of [{printBold:false},{italic:true},{paragraphEnd:false},{ocr:true},{tableCell:true},
    {text:"2.3 GHz at room temperature"},{text:"3.4. Measurement of"},{text:"3.6. Field modula-"}])
    assert.equal(V.sectionBreak(block({...last,...delta}),first),false);
  for (const delta of [{text:"and the following experiments."},{bold:true},{leadStyle:{}},
    {size:6},{rect:[40,31,320,40]},{rect:[305,39,570,48]}])
    assert.equal(V.sectionBreak(block(last),{...first,...delta}),false);
});
test("Unnumbered wrapped headings require a measured transition into the body",()=>{
  const make=(start,end,offset=end.length)=>{
    const a={...line(start),printBold:true}, b=line(end+" The first product was washed.",32);
    V.capture(a,face(start,"Lab-Bold"));
    V.capture(b,[...face(b.text.slice(0,offset),"Lab-Bold"),...face(b.text.slice(offset),"Lab-Roman")]);
    return block(a,b);
  };
  const lead=V.runIn(make("Preparation of carbon","nanotube samples."));
  assert.ok(lead.wrapped && lead.bold && !lead.section);
  const title="碳纳米管样品的制备。";
  assert.equal(T.emphasis(title+"洗涤第一种产物。",lead)[0].end,title.length);
  for(const b of [make("Figure 2 Illustration of","nanotube samples."),
    make("Preparation of carbon","nanotube samples.",7),make("Preparation","stage."),
    make("Reaction of copper.","Crystallization.")])assert.equal(V.runIn(b),undefined);
});
test("Prose touching a Greek variable or absolute value stays on the translator side of the boundary",()=>{
  for(const [a,start] of [
    ["whereε<sub>0</sub> is the permittivity.","where "],
    ["They give the|Z<sub>in</sub>/Z<sub>0</sub>|values of the coating.","They give the "],
    ["Fe<sub>x</sub>particles–epoxy composites","⟦ZFM0⟧ particles"]]){
    const m=T.maskFormulas(a);
    assert.ok(m.input.startsWith(start),m.input);
    assert.equal(m.original,a);
    if(a.includes("values"))assert.ok(m.input.includes(" values "));
  }
  assert.ok(!T.maskFormulas("somewhereε<sub>1</sub>").input.includes("where "));
});
test("Source-anchored corrections recover only the same untranslated prose in a Chinese reply",()=>{
  const edit=(a,b,custom)=>ctx.FulltextScholarly.edit(a,b,{custom:new Map(custom)}).text;
  const z="|Z<sub>in</sub>/Z<sub>0</sub>|",e="ε<sub>0</sub>";
  assert.equal(edit("where"+e+" is constant.","其中where"+e+"为常数。"),"其中"+e+"为常数。");
  assert.equal(edit("Compare the"+z+"values of iron.","比较铁的the"+z+"values。"),"比较铁的"+z+"值。");
  assert.equal(edit("A nanocluster@carbon@Ni coating.","制备nanocluster@碳@Ni涂层。"),"制备纳米团簇@碳@Ni涂层。");
  assert.equal(edit("NC@carbon samples.","NC@carbon样品。",[["carbon","碳层"]]),"NC@碳层样品。");
  assert.equal(edit("A sigma (σ) phase forms.","形成sigma（σ）相。"),"形成σ相。");
  assert.equal(edit("The alloy β-brass.","合金β-brass。"),"合金β-黄铜。");
  assert.equal(edit("Fe<sub>x</sub>particles–epoxy films.","Fe<sub>x</sub>particles–环氧薄膜。"),
    "Fe<sub>x</sub>颗粒–环氧薄膜。");
  assert.equal(edit("An extrapolation of the experimental data.","与数据的 extrapolation 一致。"),"与数据的外推结果一致。");
  assert.equal(edit("Extrapolation of susceptibility data suggests a trend.","数据的 Extrapolation 表明该趋势。"),"数据的外推结果表明该趋势。");
  for(const b of ["检验sigma相。","其中where"+e+"为常数。","测量NC@carbon样品。","与数据的 extrapolation 一致。"])
    assert.equal(edit("A different statement.",b),b);
  assert.equal(edit("Reply to NC@carbon.org about NC@carbon samples.","联系NC@carbon.org。"),"联系NC@carbon.org。");
});

test("Scientific lists protect each operand and leave the conjunction for translation",()=>{
  const x="tan δ<sub>e</sub> = ε″/ε′",y="tan δ<sub>m</sub> = μ″/μ′";
  const src="The losses are "+x+" and "+y+".",m=T.maskFormulas(src);
  assert.equal(m.input,"The losses are ⟦ZFM0⟧ and ⟦ZFM1⟧.");
  assert.equal(m.restore(m.input,m.input),src);
  assert.equal(T.maskFormulas("The relationship betweentan δ<sub>e</sub> and tan δ<sub>m</sub>.").input,
    "The relationship between ⟦ZFM0⟧ and ⟦ZFM1⟧.");
  assert.equal(T.maskFormulas("An α<sub>1</sub>phase and the parameterε′.").input,
    "An ⟦ZFM0⟧ phase and the parameter ⟦ZFM1⟧.");
  assert.equal(T.maskFormulas("D<sup>6</sup>-law").input,"⟦ZFM0⟧-law");
  assert.match(T.maskFormulas("The orbital configurations are -3d<sup>5</sup> and -3d<sup>8</sup>.").input,
    /are ⟦ZFM0⟧ and ⟦ZFM1⟧/);
  assert.equal(T.maskFormulas("calculated as ∼0.3T<sub>S</sub>").input,"calculated as ⟦ZFM0⟧");
  assert.match(T.maskFormulas("α- or β-MnO<sub>2</sub> in air.").input,/⟦ZFM0⟧- or ⟦ZFM1⟧/);
  const z="|Z<sub>in</sub>/Z<sub>0</sub>|";
  assert.equal(T.maskFormulas("The ratio("+z+") and "+z+"is 1.").input,
    "The ratio (⟦ZFM0⟧) and ⟦ZFM1⟧ is 1.");
  for (const s of ["60 min (a)","90 min [4]","2.5 min [2–6]"])assert.equal(T.maskFormulas(s).input,s);
  assert.match(T.maskFormulas("min[x + 1]").input,/⟦ZFM/);
});
test("a restored material name keeps element case and glossary choices after a sentence break",()=>{
  const S=ctx.FulltextScholarly;
  const x="@Fe<sub>3</sub>O<sub>4</sub>";
  const src="Graphene"+x+" (graphene"+x+" NC) was prepared.";
  const value="制备了Graphene"+x+"（Graphene"+x+" NC）。";
  const translated=S.edit(src,value).text;
  assert.equal(translated,value.replaceAll("Graphene","石墨烯"));
  assert.equal(S.edit(src,value,S.dictionary([],[["graphene","单层石墨烯"]])).text,
    value.replaceAll("Graphene","单层石墨烯"));
  assert.equal(S.edit("Carbon"+x+" was synthesized.","Carbon"+x+"的制备。").text,"碳"+x+"的制备。");
  assert.equal(S.edit(src,"联系Graphene@example.com。").text,"联系Graphene@example.com。");
  assert.equal(S.edit(src,"样品A-Graphene"+x+"。").text,"样品A-Graphene"+x+"。");
  assert.equal(S.edit("Pure graphene was studied.",value).text,value);
});
test("Local Chinese proof checks mathematical operands and leaves unrelated names alone",()=>{
  const edit=(a,b)=>ctx.FulltextScholarly.edit(a,b).text;
  const x="tan δ<sub>e</sub> = ε″/ε′",y="tan δ<sub>m</sub> = μ″/μ′";
  const sample="The two tangents are "+x+" and "+y+".";
  assert.equal(edit(sample,"二者为"+x+" and "+y+"。"),"二者为"+x+"和"+y+"。");
  const al="Al<sub>2</sub>O<sub>3</sub>",fe="Fe<sub>2</sub>O<sub>3</sub>";
  assert.equal(edit(al+"- or "+fe+"-based ceramics.",al+"- or"+fe+"基陶瓷。"),al+"或"+fe+"基陶瓷。");
  assert.equal(edit("α- and β-MnO<sub>2</sub>","α- and β-MnO<sub>2</sub>纳米棒"),"α和β-MnO<sub>2</sub>纳米棒");
  const states="-3d<sup>5</sup> 4s<sup>2</sup> and -3d<sup>8</sup>";
  assert.equal(edit("The orbital configurations are "+states+".","其构型分别为are "+states+"。"),
    "其构型分别为"+states.replace(" and ","和")+"。");
  assert.equal(edit("Follow the D<sup>6</sup>-law.","符合D<sup>6</sup>-law。"),"符合D<sup>6</sup>定律。");
  assert.equal(edit("Bulk α-iron materials.","块体α-iron材料。"),"块体α-铁材料。");
  assert.equal(edit("The ratio |Z/Z0|is 1.","比值|Z/Z0|is等于1。"),"比值|Z/Z0|等于1。");
  for (const z of ["机构Institute of Standards and Technology。","样品"+x+" and tan δ<sub>1</sub>。",
    "其值为are "+states+"。","数据w<sub>A or B</sub>等。","其余D<sup>7</sup>-law。"])assert.equal(edit(sample,z),z);
});

test("Readback catches overlapping words even when text and order are complete",async()=>{
  const f=printFixture(["clash","ok"]);
  assert.equal(await f.print(),"page1");
  assert.equal(f.logs[0][1],f.logs[1][1]);
  assert.equal(f.quality.verification.reprints,1);
  const g=printFixture(["clash","clash"]);
  assert.equal(await g.print(),"page0");
  assert.equal(g.records[0][2],"overlap");
  assert.equal(g.quality.verification.flags,1);
  const info={};
  assert.deepEqual([...missingLayer([box("第一段"),box("第二段",40)],
    [placed("第一段",20,30,10,30),placed("第二段",42,31,10,30)],info)],[0,1]);
  assert.deepEqual([...info.overlap],[0,1]);
});
test("a complete last line below the planned rectangle belongs to the previous paragraph",()=>{
  const blocks=[box("引言部分测量最低浓度。"),box("另一个段落",20,44)];
  const lines=[placed("引言部分测量",20,31,10,60),placed("最低浓度。",20,53,10,50),placed("另一个段落",31,53,10,50)];
  const info={};
  assert.deepEqual([...missingLayer(blocks,lines,info)],[0]);
  assert.deepEqual([...info.spill],[0]);
  assert.deepEqual([...info.overlap],[0]);
  assert.deepEqual([...missingLayer(blocks,[lines[0],{...lines[1],y:42},lines[2]])],[]);
  assert.deepEqual([...missingLayer([box("引言部分测量"),blocks[1]],lines)],[]);
  assert.deepEqual([...missingLayer([{...blocks[0],style:"font-size:10pt;transform:rotate(90deg);"},blocks[1]],lines)],[]);
});

test("a short last line of small Chinese type outside its frame is checked at the actual font size",()=>{
  const b={boxRect:[32,344,284,408],style:"font-size:7.84pt;line-height:1.45;",text:"采用差示扫描量热法测量相变温度。"};
  const head=placed("采用差示扫描量热法测量",32,399,8,88);
  const last=placed("相变温度。",32,410.5,8,40);
  const info={};
  assert.deepEqual([...missingLayer([b],[head,last],info)],[0]);
  assert.deepEqual([...info.spill],[0]);
  for(const diff of [{height:5},{tilted:true},{y:409.5}])
    assert.deepEqual([...missingLayer([b],[head,{...last,...diff}])],[]);
  assert.deepEqual([...missingLayer([{...b,text:head.text}],[head,last])],[]);
});

test("The intersection check excludes preserved content and normal writing geometry",()=>{
  const main=placed("厚度",20,30,10,20),tail=placed("数据",24,30,10,20);
  for(const delta of [{x:39},{y:40},{height:7},{tilted:true}])
    assert.deepEqual([...missingLayer([box("厚度数据")],[main,{...tail,...delta}])],[]);
  assert.deepEqual([...missingLayer([box("厚度")],[main,tail])],[]);
  assert.deepEqual([...missingLayer([{...box("厚度数据"),style:"transform:rotate(90deg)"}],[main,tail])],[]);
  assert.deepEqual([...missingLayer([box("厚度")],[main,{...main,x:20.08}])],[]);
  assert.deepEqual([...missingLayer([box("厚度")],[main,placed("Page header",24,31,10,64)])],[]);
  assert.deepEqual([...missingLayer([box("厚度")],[main,placed("X",22,31,9,10)])],[]);
});

// The same reference pair occurs twice, including a separate physical line
// at the top of a new column/page. It must not borrow a page-sized box.
function citationExample(kind="column"){
  const crossing=kind==="page",local=kind==="wrap";
  const left=crossing?315:40,right=kind==="column"?315:40;
  const a=line("We compared the structures of the film [3,8].",700,245,left);
  const b=line("The second result agrees with measurements on the alloy",712,245,left);
  const c=line("[3,8].",local?724:64,26,right);
  const d=line("An independent experiment was performed to test",local?736:76,230,right+15);
  const e=line("the influence of heat on another material.",local?748:88,210,right);
  const paragraph=(x,y,L)=>({...block(x,y),rect:[L,x.rect[1],L+245,y.rect[3]]});
  const host=paragraph(a,b,left),later=paragraph(d,e,right);
  const page=(blocks,lines)=>({texts:blocks.map(b=>b.text),layout:{width:600,height:800,blocks,lines,refLines:[]}});
  const pages=crossing?[page([host],[a,b]),page([later],[c,d,e])]:[page([host,later],[a,b,c,d,e])];
  return {pages,host,tail:c,later};
}
test("local verification also finds a missing short line in an otherwise complete AI paragraph",()=>{
  const ai={rect:[34,84,299,146],score:.87,role:"text"};
  const a={...line("The consequence of this treatment was discussed by Smith",92),ai,paragraphEnd:false};
  const l={...line("et al.<sup>9</sup>",104,39),equation:true,ai};
  const b={...line("It is important to distinguish two mechanisms.",116),ai};
  const blocks=[block(a),block(b)],owners=new Map([[a,blocks[0]],[b,blocks[1]]]);
  const gap=(tail=l,extra=[])=>V._test.bodyGap([a,tail,b],1,owners,[...blocks,...extra]);
  assert.equal(gap(),true);
  assert.equal(gap({...l,text:"fluorides, e.g."}),true);
  assert.equal(gap({...l,text:"a<sub>2</sub> + b<sub>2</sub> in"}),true);
  assert.equal(gap({...l,text:"nanoparticles.",tableCell:true}),true);
  for(const props of [{ruledCell:true},{text:"a<sub>2</sub> = 1."},{text:"a → b in"},
      {ai:{...ai,role:"table"}},{ai:{...ai,score:.2}},{ai:{...ai,rect:[34,105,299,146]}},
      {mathFontRatio:.51},{identifier:true},{text:"in"}, {text:"3.5 eV"}])
    assert.equal(gap({...l,...props}),false,JSON.stringify(props));
  assert.equal(gap(l,[block({...l})]),false);
  assert.equal(V._test.bodyGap([a,l,b],1,new Map(),blocks),false);
});

test("definition boundaries require a clause and an unambiguous matching variable",()=>{
  const F=ctx.FulltextFlow;
  function run(value,vars){
    const parts=[undefined,...vars].map((definition,i)=>({definition,text:"x".repeat(i?62:38),block:block(line("body"))}));
    return [...F.distribute({parts,text:parts.map(p=>p.text).join(" ")},value,()=>true)];
  }
  for(const text of [
    "可根据公式中f的数值估算频率。由实验验证其稳定性。",
    "第一步的化学式中f只代表局部因子。第二行才是变量定义。",
    "由下式得到，其中f′为修正后的频率，f为原始频率。",
    "由下式得到，其中f<sup>′</sup>为修正后的频率，f为原始频率。",
    "由下式得到，其中f²是频率的平方，f为原始频率。"
  ])assert.deepEqual(run(text,["f"]),run(text,[undefined]));
  const same="在低频区，可按下式计算，其中f是频率。另一种表达式有类似含义。余量用于校正。";
  assert.deepEqual(run(same,["f","f"]),run(same,[undefined,undefined]));
  const p="按公式计算：<sup>8–11</sup>",q="其中Z<sub>1</sub>为输入阻抗。";
  assert.deepEqual(run(p+q,["Z1"]),[p,q]);
  const chunks=["由第一式给出，","其中f为频率。再据下式计算，","其中C为常数。"];
  assert.deepEqual(run(chunks.join(""),["f","C"]),chunks);
  assert.deepEqual(run(chunks.join(""),["C","f"]),run(chunks.join(""),[undefined,undefined]));
});

test("balancing keeps mixed-language references in their original frame",()=>{
  for(const b of ["如Fig. 3所示。","参见Table 2。","由Eq. (4)得到。","实验结果见（文献作者，2021）。"]){
    const a="第一种材料较薄。",c="试样的成分相同。",original=[a+b,c];
    const parts=original.map(s=>({text:"x".repeat(s.length),block:block(line("body"))}));
    let calls=0;
    const placed=ctx.FulltextFlow.distribute({parts,text:parts.map(p=>p.text).join(" ")},original.join(""),(box,s)=>{
      calls++;
      return s===a+b ? .88 : 1;
    });
    assert.deepEqual([...placed],original);
    assert.equal(calls,2);
  }
});

test("a displayed equation keeps its lead above and its matching variable definition below",()=>{
  const F=ctx.FulltextFlow;
  function sample(y=90,x=40){
    const intro=block(line("The energy is given by the following equation [13]",20));
    const def={...block(line("where Z<sub>in</sub> represents the impedance",110)),wrapContinuation:true};
    const eq={...line("(1)",y,16,x),equation:true};
    const layout={width:580,height:750,lines:[...intro.lines,eq,...def.lines],blocks:[intro,def],refLines:[]};
    return F.plan([{texts:layout.blocks.map(b=>b.text),layout}]).groups[0];
  }
  const intro="能量由下式给出[13]，",tail="其中Z<sub>in</sub>为输入阻抗，其中C为常数。";
  const g=sample(),text=intro+tail,free=()=>true;
  assert.equal(g.parts[1].definition,"Zin");
  assert.equal(g.parts[1].block.flowDefinition,true);
  assert.equal(g.text,sample(300).text);
  assert.deepEqual([...F.distribute(g,text,free)],[intro,tail]);
  for(const moved of [sample(300),sample(90,325)]){
    assert.equal(moved.parts[1].definition,undefined);
    assert.equal(moved.parts[1].block.flowDefinition,undefined);
    assert.notDeepEqual([...F.distribute(moved,text,free)],[intro,tail]);
  }
  for(const value of [text.replace("其中C","其中Z<sub>in</sub>"),text.replace("<sub>in</sub>","inc")]){
    assert.deepEqual([...F.distribute(g,value,free)],[...F.distribute(sample(300),value,free)]);
  }
  const fits=(b,s)=>s!==intro;
  assert.deepEqual([...F.distribute(g,text,fits)],[...F.distribute(sample(300),text,fits)]);
});

test("a definition that cannot fit leaves room to retry whole sentences",()=>{
  const parts=Array.from({length:6},()=>({text:"x".repeat(10),block:block(line("body"))}));
  const value="材料较薄。吸收更强。其中f为频率。对比可知。复合稳定。温度不变。结果一致。曲线平滑。";
  const group={parts,text:parts.map(p=>p.text).join(" ")};
  let calls=0;
  const fit=(_,s)=>{calls++;return s.length<=10;};
  const ordinary=[...ctx.FulltextFlow.distribute(group,value,fit)];
  assert.ok(ordinary.every(p=>p && p.length<=10));
  const initial=calls;
  parts[5].definition="f";
  assert.deepEqual([...ctx.FulltextFlow.distribute(group,value,fit)],ordinary);
  assert.ok(calls-initial<=initial+2*parts.length);
});

test("one adjacent sentence can avoid a shrunken frame without sacrificing a full-size neighbour",()=>{
  const F=ctx.FulltextFlow;
  function trial({reverse=false,firstScale=.88,otherScale=1,alternative=1,bad=false,reference=false,legacy=false}={}){
    const a="实验完成。",b=reference?"图1显示。":"温度不变。",c="材料稳定。";
    const original=reverse?[a,b+c]:[a+b,c],prefer=reverse?[a+b,c]:[a,b+c];
    const p=original.map(s=>({text:"x".repeat(2*s.length),block:block(line("body"))}));
    if(bad)p[0].block.beforeEquation=true;
    const g={parts:p,text:p.map(z=>z.text).join(" ")};
    let calls=0;
    const placed=F.distribute(g,a+b+c,(box,s)=>{
      calls++;
      if(legacy)return true;
      const i=box===p[0].block ? 0 : 1;
      return s===original[i] ? i===Number(reverse)?firstScale:otherScale : alternative;
    });
    assert.equal(placed.join(""),a+b+c);
    assert.ok(calls<=4);
    return {out:[...placed],calls,original,prefer};
  }
  for(const reverse of [false,true]){
    const t=trial({reverse});
    assert.deepEqual(t.out,t.prefer);
    assert.equal(t.calls,4);
  }
  for(const opt of [{alternative:0},{alternative:.9},{alternative:.98},{bad:true},{firstScale:.95},{otherScale:.94},{reference:true},{legacy:true}]){
    const t=trial(opt);
    assert.deepEqual(t.out,t.original);
    if(!Object.hasOwn(opt,"alternative"))assert.equal(t.calls,2);
  }
});


test("a list boundary can precede a complete institution split at of in the source",()=>{
  const F=ctx.FulltextFlow;
  const parts=["Supported by the Regional Science Foundation (Grant 123456), National Academy",
    "of Science (Grant 456789) and Research Council (Grant 678912)."].map(text=>({text,block:block(line(text))}));
  const group={parts,text:parts.map(p=>p.text).join(" ")};
  const a="本研究获区域科学基金（项目编号123456）、",b="国家科学院（项目编号456789）及研究理事会（项目编号678912）的资助。";
  const v=F.distribute(group,a+b,(box,t)=>t.length<=b.length);
  assert.deepEqual([...v],[a,b]);
});

test("paired scientific samples can retain the source break without changing script positions",()=>{
  const F=ctx.FulltextFlow;
  const parts=["In this comparison the loss of the first base material (a) and",
    "oxide nanosheets (b) was measured."].map(text=>({text,block:block(line(text))}));
  const group={parts,text:parts.map(p=>p.text).join(" ")};
  const a="比较了基体（a）和",b="金属氧化物SiO<sub>2</sub>纳米片阵列（b）的介电损耗。";
  const fits=(box,t)=>T.length(t)<=T.length(b);
  assert.deepEqual([...F.distribute(group,a+b,fits)],[a,b]);
  const low=(box,t)=>!fits(box,t)?false:t===b ? .88 : 1;
  assert.notDeepEqual([...F.distribute(group,a+b,low)],[a,b]);
  const unpaired=b.replace("（b）","（c）");
  assert.notDeepEqual([...F.distribute(group,a+unpaired,fits)],[a,unpaired]);
});

test("A citation by itself on the next line, column or page follows the complete sentence",()=>{
  for(const kind of ["column","page","wrap"]){
    const {pages,host,tail}=citationExample(kind);
    const f=ctx.FulltextFlow.plan(pages),g=f.groups[0];
    assert.equal(g.parts.length,2,kind);
    assert.equal(g.text,host.text+" "+tail.text);
    assert.equal(g.parts[1].block.citationTail.kind,kind);
    assert.deepEqual([...g.parts[1].block.rect],tail.rect);
    assert.equal(host.rect[3],721);
    const translated="我们比较了薄膜结构[3,8]。第二个结果与合金的测量值相符[3,8]。";
    assert.deepEqual([...ctx.FulltextFlow.distribute(g,translated,()=>true)],[translated,""]);
    assert.deepEqual([...ctx.FulltextFlow.distribute(g,g.text)],[host.text,tail.text]);
    assert.equal(ctx.FulltextFlow.plan(pages).groups[0].text,g.text);
  }
});
test("Citation-only recovery requires independent evidence of geometry and incomplete prose",()=>{
  for(const change of [
    ({tail})=>tail.tableCell=true,({tail})=>tail.equation=true,({tail})=>tail.ocr=true,
    ({tail})=>tail.text="[5]",({tail})=>tail.text="(5).",({tail})=>tail.text="[5] Table",
    ({tail})=>tail.ai={role:"display_formula"},({tail})=>tail.size=6,
    ({tail,pages})=>pages[0].layout.refLines.push(tail),
    ({tail,pages})=>pages[0].layout.displayLines=new Set([tail]),
    ({host})=>host.lines.at(-1).text+=".",({host})=>host.lines.at(-1).rect[2]-=85,
    ({later})=>later.rect[1]+=60,({pages})=>pages[0].layout.lines.splice(2,0,line("Table 3.",733))
  ]){
    const q=citationExample();
    change(q);
    const f=ctx.FulltextFlow.plan(q.pages);
    assert.ok(!f.fragments.flat().some(p=>p.block?.citationTail),change.toString());
  }
  const q=citationExample("page");
  q.pages[0].layout.lines.push(line("Next source line",725,220,315));
  assert.ok(!ctx.FulltextFlow.plan(q.pages).fragments.flat().some(p=>p.block?.citationTail));
});
test("Only the missing repeated sentence-final citation can be restored without a new request",()=>{
  const {pages}=citationExample(),flow=ctx.FulltextFlow.plan(pages);
  const quality={},v=V.begin(pages,flow,quality,null,"zh-CN");
  const pair="起点[3,8]。终点。",intact="起点[3,8]。终点[3,8]。";
  const apply=x=>v.prepare(0,flow.owned[0].map((g,i)=>i?g.text:x))[0];
  assert.equal(apply(pair),intact);
  assert.equal(apply(intact),intact);
  for(const q of ["起点[3,7]。终点。","起点[3,8]。终点[13]。","没有任何引文。"])assert.equal(apply(q),q);
  assert.equal(quality.verification.repairs,1);
  const wrong="起点[3,7]。终点。";
  assert.deepEqual([...v.distribution(flow.groups[0],wrong,[wrong,""])],[wrong,"[3,8]."]);
  assert.deepEqual(quality.layoutReview?.map(Number).join(","),"1");
});
vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src/links.js"),"utf8"),ctx,{filename:"links.js"});
const citationTools=ctx.FulltextLinks._test;
function targetPage(lines,blocks=[],regions=[]){
  return {layout:{lines,blocks,equationRegions:regions,transform:[1,0,0,-1,0,800]}};
}
function targets(...pages){
  return citationTools.buildMediaTargets(pages,pages.map((_,i)=>({ref:"p"+i})));
}
test("A wrapped reference cannot hijack a table caption later in the same column",()=>{
  const first=line("The measured polarization parameters are summarized in",100);
  const mention=line("Table 2. No appearance of passivation was observed.",112);
  const title=line("Table 2. Polarization parameters in salt solution.",350);
  const page=targetPage([first,mention,title],[block(first,mention),block(title)],
    [{role:"table",rect:[40,370,249,498]}]);
  const dest=targets(page).get("table:2");
  assert.equal(dest.pdfY,462);
  assert.equal(dest.pageRef,"p0");
  // A citation to a supplement without the figure has no place to jump.
  mention.text="Figure S4. A new series was prepared.";
  assert.equal(targets(page).has("fig:s4"),false);
});
test("Only the caption is indexed when an earlier paragraph starts with the same label",()=>{
  const mention=line("Figure 6. The loss below the threshold corresponds to",94);
  const sentence=line("a narrow band in this measurement.",105);
  const fig=line("FIG. 6. Frequency dependence of reflection losses.",315);
  const first=block(mention,sentence);
  first.ai={role:"text"};
  const dest=targets(targetPage([mention,sentence],[first]),
    targetPage([fig],[block(fig)],[{role:"image",rect:[30,38,255,309]}])).get("fig:6");
  assert.equal(dest.pageRef,"p1");
  assert.equal(dest.pdfY,497);
});
test("Verb phrases, including adverbs, are mentions, while an unpunctuated caption remains a target",()=>{
  const a=line("Fig. 8 also shows a difference in the particles.",33);
  const b=line("Figure 8 displays the results after milling.",85);
  const title=line("Figure 8 Micrographs of the alloy",431);
  assert.equal(targets(targetPage([a,b],[block(a),block(b)])).size,0);
  for(const l of [a,b])assert.equal(citationTools.isCaptionBlock(l.text),false);
  assert.equal(citationTools.isCaptionBlock("Fig. 8b describes these changes."),false);
  const dest=targets(targetPage([a,b],[block(a),block(b)]),targetPage([title],[block(title)]));
  assert.equal(dest.get("fig:8").pageRef,"p1");
});
test("Ignore cell labels, margin identifiers and continuation headings when choosing a media target",()=>{
  const tab=line("Table I",161),later=line("Table I (continued)",69);
  const cell={...line("Table I. Reagent",57),tableCell:true};
  const id={...line("Table I. Footer",75),identifier:true};
  const p=targetPage([cell,id,tab],[block(tab)]);
  const more=block(later);more.leadStyle={role:"caption"};
  const set=targets(p,targetPage([later],[more],[{role:"table",rect:[40,84,240,550]}]));
  assert.equal(set.get("table:1").pdfY,651);
  assert.equal(set.get("table:i"),set.get("table:1"));
});
test("A block with a translated or split title still recognizes the printed source label",()=>{
  const cap=line("Figure 4. Glucose uptake",604),intro=line("Figure 4 describes the uptake rate.",63);
  const copy=structuredClone(cap);const b=block(copy);
  b.leadStyle={role:"caption",bold:true};
  const p=targetPage([intro,cap],[block(intro),b]);
  assert.equal(targets(p).get("fig:4").pdfY,208);
  assert.equal(citationTools.isCaptionBlock("Figure 4. Glucose uptake"),true);
  assert.equal(targets(targetPage([line("Table shows the control.",100)])).size,0);
});

test("A parenthesized equation cannot use a bibliographic or exponent anchor",()=>{
  const t="幂次为10<sup>5</sup>。据报道[5,8]，用式（5）估算。";
  const hit=citationTools.matchLinkInTranslation("(5)",t,[]);
  assert.equal(T.plain(t).slice(hit.start,hit.end),"（5）");
  assert.equal(citationTools.matchLinkInTranslation("(5)","尺寸10<sup>5</sup>。参见[5,8]。"),null);
  assert.equal(citationTools.matchLinkInTranslation("(5)","见式（15）和[5]。"),null);
  const mark=citationTools.matchLinkInTranslation("5",t,[[hit.start,hit.end]]);
  assert.equal(mark.start,T.plain(t).indexOf("[5")+1);
});
test("Tight publisher annotations and mixed linked ranges preserve the assigned numbers",()=>{
  for(const raw of ["[7]).","[7]t","[7]. I","[7]。"]){
    const q="参见[7]。",m=citationTools.matchLinkInTranslation(raw,q);
    assert.equal(q.slice(m.start,m.end),"[7]");
  }
  assert.equal(citationTools.matchLinkInTranslation("[7]text","参见[7]。"),null);
  const q="参见[2, 5–7, 11]。",m=citationTools.matchLinkInTranslation("5-7",q);
  assert.equal(q.slice(m.start,m.end),"5–7");
  const next=citationTools.matchLinkInTranslation("11",q,[[m.start,m.end]]);
  assert.equal(q.slice(next.start,next.end),"11");
  assert.equal(citationTools.matchLinkInTranslation("5-7","数值范围为5–7及[2,15–7,11]。"),null);
  assert.equal(citationTools.matchLinkInTranslation("5-7",q,[[m.start,m.end]]),null);
});
test("Split annotation spans need an actual dash in their physical gap",()=>{
  const read=(text,skip=4)=>{
    const glyphBoxes=[...text].map((g,i)=>[g,i*5,10,i*5+5,19]);
    const left={dispRect:[0,10,skip*5,19],cy:14.5},right={dispRect:[skip*5+5,10,text.length*5,19],cy:14.5};
    return citationTools.splitRange(left,right,{size:9,lines:[{glyphBoxes,size:9,rect:[0,10,text.length*5,19]}]},[]);
  };
  assert.equal(read("[3,7–10]"),"[3,7–10]");
  assert.equal(read("[3,7 10]"),undefined);
  assert.equal(read("[3,7X10]"),undefined);
  assert.equal(read("[3]–[3]",3),undefined);
});
test("A named display target needs a labelled equation, never the same number in the bibliography",()=>{
  const H=citationTools, sig="G:S:journal15-disp-0003";
  const s="由文献[3]、指数10<sup>3</sup>和公式（3）得到，见图3。";
  const match=(label,value,signature)=>H.matchLinkInTranslation(label,value,[],"",signature);
  const hit=match("3",s,sig);
  assert.equal(T.plain(s).slice(hit.start,hit.end),"公式（3）");
  for(const z of ["[3]、图3和样品(3)","电压为3 V，见文献[3]。","第（3）组使用式（30）","式（<sup>3</sup>）"])
    assert.equal(match("3",z,sig),null);
  assert.equal(match("3","式(3)和式(4)","D:/sample-disp-0004"),null);
  const r="见文献[3]。由公式(1)–(3)得到结果。";
  const end=match("3",r,sig);
  assert.equal(r.slice(end.start,end.end),"(3)");
  assert.equal(match("– (3)",r,"D:S:deqn3").start,end.start);
  assert.equal(match("– (3)","样品(3)以及式(3)","D:S:deqn3"),null);
  const moved=H.distributeCitations([{number:1},{number:2}],["文献[3]",r],[{text:"3",from:0,signature:sig}]);
  assert.equal(moved.length,1);
  assert.equal(moved[0].to,1);
  assert.equal(moved[0].range.start,end.start);
});
test("Bare panel lists need a matching internal figure destination",()=>{
  const H=citationTools,s="另见[6]及图6a,b和图6c–f。",sig="D:S:journal15-fig-0006";
  for(const [label,expected] of [["6a,b.","图6a,b"],["6c–f","图6c–f"]]) {
    const info=H.identifyAnchor({text:label},sig);
    const hit=H.matchLinkInTranslation(info.text,s,[],info.prevWord,sig);
    assert.equal(s.slice(hit.start,hit.end),expected);
    assert.equal(H.matchLinkInTranslation(info.text,"文献[6]、式（6）和图6h。",[],info.prevWord,sig),null);
  }
  for(const other of ["U:S:https://example.invalid/journal15-fig-0006","D:S:journal15-fig-0016","D:S:journal15-bib-0006"])
    assert.equal(H.identifyAnchor({text:"6a,b."},other).text,"6a,b.");
});
test("Use printed labels for schemes, reaction steps, panels, and values with identical digits",()=>{
  const H=citationTools;
  const ref=(s,num,sig,prevWord="")=>{
    const a=H.identifyAnchor({text:num,prevWord},sig),m=H.matchLinkInTranslation(a.text,s,[],a.prevWord);
    return m&&T.plain(s).slice(m.start,m.end);
  };
  const s="指数10<sup>3</sup>，式（3）、图3(a)、图3(b)、文献[3]、方案3和反应3。";
  assert.equal(ref(s,"3","G:S:mk:eq3"),"式（3）");
  assert.equal(ref(s,"3(b)","D:S:lf0015"),"图3(b)");
  assert.equal(ref(s,"3(c)","D:S:lf0015"),null);
  assert.equal(ref(s,"3","D:S:lb0015"),"3");
  assert.equal(ref(s,"3","D:S:mk:sch3"),"方案3");
  assert.equal(ref(s,"3","G:S:mk:eq3","reaction"),"反应3");
  assert.equal(ref(s,"(3).","D:S:eq3"),"式（3）");
  assert.equal(ref("由式（23）得到","3","G:S:eq3"),null);
  assert.equal(ref("表2与图2","2","D:S:tbl55"),"表2");
  assert.equal(ref("图9B–D","D","G:S:F9"),"D");
  assert.equal(ref("某材料<sup>a</sup>","a","D:S:fn3"),"a");
  assert.equal(ref("X<sup>a</sup>或Y<sup>a</sup>","a","D:S:fn3"),null);
  assert.equal(ref("参见补充图S12","Supplementary Figure S12","D:S:s34"),"补充图S12");
  assert.equal(ref("详细结果参见支持信息","Supporting Information","D:S:notes"),"支持信息");
  assert.equal(ref("式 (3)和式(4)","(3) and (4)","D:S:eq3"),"式 (3)和式(4)");
  assert.equal(ref("式 (3)和式(5)","(3) and (4)","D:S:eq3"),null);
});
test("The printer must supply clickable rectangles over the correct paragraph",()=>{
  const src=block(line("As shown in Figure 6.")),rep={block:src,placed:{text:"如图6所示。"}};
  const plan={pendingByRep:new Map([[rep,[{linkKey:"P0",range:{start:1,end:3}}]]])};
  for(const [given,placed,ok]of [[[[43,20,58,30]],1,true],[[[340,20,358,30]],1,false],
    [[[43,20,58,30]],0,false],[[[43,20,58,30],[0,0,0,0]],1,false],[[],1,false]]){
    const quality={},v=V.begin([{layout:{blocks:[src],lines:src.lines}}],{},quality,null,"zh-CN");
    v.links(0,plan,new Map([["P0",given]]),placed);
    assert.equal(quality.verification.links,ok?1:0);
    assert.equal(quality.verification.flags,ok?0:1);
  }
});
test("A real GoTo action follows a translated figure across the page boundary just once",async()=>{
  const P=ctx.PDFLib=require("../src/vendor/pdf-lib.min.js");
  const pdf=await P.PDFDocument.create(),originals=[pdf.addPage(),pdf.addPage()];
  const target=pdf.addPage(),twin=pdf.addPage(),name=P.PDFName.of;
  const a=block(line("For the resulting material see")),b=block(line("Figure 6. A new sentence begins."));
  b.lines[0].glyphBoxes=Array.from(b.text,(ch,i)=>[ch,40+5*i,20,45+5*i,29]);
  const ann=pdf.context.obj({Subtype:"Link",Rect:[40,20,80,29],A:{S:"GoTo",D:[target.ref,"Fit"]}});
  originals[1].node.addAnnot(pdf.context.register(ann));
  const pages=[a,b].map(block=>({layout:{blocks:[block],lines:block.lines,transform:[1,0,0,1,0,0]}}));
  const info=ctx.FulltextLinks.buildValidDestinations(pdf);
  const group={parts:[a,b].map((block,number)=>({number,index:0,text:block.text,block}))};
  const texts=["所得材料见图6。","下一句。"];
  ctx.FulltextLinks.flowCitations(pages,originals,info)(group,texts);
  const plans=pages.map(({layout},i)=>ctx.FulltextLinks.planPageLinks(pdf,originals[i],twin,layout,
    [{block:layout.blocks[0],placed:{style:"font-size:9pt",text:texts[i]}}],null,info));
  assert.deepEqual(plans.map(p=>p.pendingByRep.size),[1,0]);
  assert.deepEqual(plans.map(p=>p.linkIssues.length),[0,0]);
  const q=[...plans[0].pendingByRep.values()][0][0];
  assert.equal(texts[0].slice(q.range.start,q.range.end),"图6");
  vm.runInContext("var printedFixture=new Map()",ctx);
  ctx.printedFixture.set(q.linkKey,[[56,20,71,29]]);
  const summary=ctx.FulltextLinks.applyPageLinks(pdf,originals[0],twin,pages[0].layout,plans[0],null,ctx.printedFixture);
  assert.equal(summary.relocated,1);
  const placed=twin.node.lookup(name("Annots")).lookup(0);
  assert.equal(placed.lookup(name("A")).lookup(name("D")).get(0),target.ref);
  assert.equal(originals[1].node.lookup(name("Annots")).lookup(0),ann);
  assert.equal(ann.has(name("NM")),false);
  assert.equal(ann.lookup(name("Rect")).get(0).asNumber(),40);
});
test("An unresolved printed citation is reported with source coordinates, never placed on a measurement",async()=>{
  const P=ctx.PDFLib=require("../src/vendor/pdf-lib.min.js");
  const pdf=await P.PDFDocument.create(),src=pdf.addPage(),dest=pdf.addPage(),copy=pdf.addPage();
  const b=block(line("Earlier work [57]."));
  b.lines[0].glyphBoxes=Array.from(b.text,(ch,i)=>[ch,40+5*i,20,45+5*i,29]);
  src.node.addAnnot(pdf.context.register(pdf.context.obj({Subtype:"Link",Rect:[105,20,125,29],Dest:[dest.ref,"Fit"]})));
  const layout={blocks:[b],lines:b.lines,transform:[1,0,0,1,0,0]};
  const plan=ctx.FulltextLinks.planPageLinks(pdf,src,copy,layout,
    [{block:b,placed:{style:"font-size:10pt",text:"厚度为57 nm。"}}],null,ctx.FulltextLinks.buildValidDestinations(pdf));
  assert.equal(plan.pendingByRep.size,0);
  assert.equal(plan.linkIssues.length,1);
  const quality={},report=[];
  V.begin([{layout}],{},quality,{layout:(...fields)=>report.push(fields)},"zh-CN").links(0,plan,null,0);
  assert.equal(report[0][2],"link");
  assert.match(report[0][3],/105 pt.*\[57\]/);
});

test("A three-line title keeps an ambiguous and-phrase between two matching title lines",()=>{
  const a=Object.assign(line("Thermal Properties of Solid Carbon",95,376),{size:17,bold:true});
  const b=Object.assign(line("Interfacial Deposition and Dynamic Attenuation",114,404),{size:17,bold:true});
  const c=Object.assign(line("Wave Absorption",133,145),{size:17,bold:true});
  const d=Object.assign(line("John River and Thomas Hill",158,225),{size:12});
  L.markPublicationIdentifiers([a,b,c,d],760);
  assert.equal(b.identifier,false);
  assert.equal(d.identifier,true);
  const titles=L.groupsForPage([a,b,c,d],570,760,new Set());
  assert.equal(titles.length,1);
  assert.equal(titles[0].text,[a,b,c].map(l=>l.text).join(" "));
});
test("Consistent centred title lines outweigh a detector split before a closing prepositional phrase",()=>{
  const t=["Response of a Magnetic Thin Film","and Its Thermal Stability","at Elevated Temperature"].map((s,i)=>{
    const w=[288,168,218][i];
    const l=line(s,60+21*i,w,(600-w)/2);
    return Object.assign(l,{bold:true,size:14,paragraphEnd:true,rect:[l.rect[0],l.rect[1],l.rect[2],l.rect[1]+13]});
  });
  t[0].ai=t[1].ai={role:"doc_title",score:.8};
  t[2].ai={role:"text",score:.62};
  L.markPublicationIdentifiers(t,800);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src/document-ai.js"),"utf8"),ctx);
  const b=L.groupsForPage(t,600,800,new Set());
  assert.equal(b.length,1);
  assert.equal(b[0].text,t.map(l=>l.text).join(" "));
});
test("A genuine contact line is not absorbed even between similar large centred headings",()=>{
  const t=["Review of Metallic Systems","Anna Gonzales<sup>1</sup> and Steven Fitzgerald<sup>2</sup>","Department of Materials"]
    .map((s,i)=>Object.assign(line(s,48+18*i,314),{size:16,bold:true}));
  L.markPublicationIdentifiers(t,780);
  assert.equal(t[1].identifier,true);
  assert.equal(t[2].titlePredecessor,undefined);
});
test("Masthead detection needs independent physical evidence for a short logo",()=>{
  const word=()=>Object.assign(line("alloys",48,80),{size:22,bold:true});
  const name=word(),unrelated=word(),c=word();
  L.markPublicationIdentifiers([name,line("https://journal.example/journal/alloys",744)],800);
  L.markPublicationIdentifiers([unrelated,line("https://journal.example/journal/coatings",744)],800);
  L.markPublicationIdentifiers([c],800);
  assert.ok(name.identifier);
  assert.ok(!unrelated.identifier && !c.identifier);
  const small=line("ALLOYS",50,57,46),front=word();
  front.rect[3]=66;
  L.markPublicationIdentifiers([small,front],800);
  assert.equal(small.shadowOf,front);
  assert.equal(front.preserveInk,true);
});
test("Icon-encoded navigation, stacked toolbars and two imprint styles stay native",()=>{
  const nav=[line("Dynamic Article LinksC<",13,115,410),line("View Journal",96,48,455),
   line("View",201,26,400),line("Online",211,34,396),line("Export",201,34,441),line("Citation",211,38,439)];
  const mast=[line("Contents lists available at SciVerse ScienceDirect",56,280,100),
   line("Engineering",76,120,186),line("journal homepage: journal.example",100,230,120)];
  const journal=[line("JOURNAL OF",14,60,462),line("NOVEL",25,60,462),line("M A T E R I A L S",36,60,462),
    line("Journal of Novel Materials",52,100,430),line("New Publications E142 (2020) 25–39",82)];
  const body=[line("Online",176),line("Dynamic Article Links",342),line("Journal of",393)];
  L.markPublicationIdentifiers([...nav,...mast,...journal,...body],800);
  assert.ok([...nav,...mast,...journal.slice(0,3),journal[4]].every(l=>l.identifier));
  assert.ok(body.every(l=>!l.identifier));
});
test("Only an overprinted stray period is removed from a title, not an author's mark",()=>{
  const word="Materials and Methods in Materials Research";
  for(const [x,expected]of [[40,word],[46,"<sup>.</sup>"+word]]){
    const t=Object.assign(line("<sup>.</sup>"+word,82,276),{size:14,
      glyphBoxes:[[".",40,82,43,87],["M",x,84,x+10,95]]});
    L.markPublicationIdentifiers([t],800);
    assert.equal(t.text,expected);
    assert.equal(t.glyphBoxes.length,x===40?1:2);
  }
});

test("In a wrapped DOI the clickable text is the full identifier, never its year",()=>{
  const {matchLinkInTranslation:match}=ctx.FulltextLinks._test;
  const doi="10.1234/materials.2018.103-2",url="https://doi.org/"+doi;
  for(const [a,piece] of [["doi:"+doi,doi],[doi+".",doi],[doi.slice(0,-1)+" 2",doi],
      ["https:// doi.org/"+doi+".",url],[url.replace("doi.","doi. "),url]]){
    const text="发表于2018年，详见 "+piece+"。";
    const m=match(a,text,[],"","U:S:"+url);
    assert.equal(text.slice(m.start,m.end),piece);
    assert.equal(match(a,"发表于2018年。",[],"","U:S:"+url),null);
    assert.equal(match(a,text,[[m.start,m.end]],"","U:S:"+url),null);
  }
  const old="https://doi. org/"+doi;
  assert.equal(ctx.FulltextScholarly._test.links("Available at "+old+".","可查阅 "+old+"。"),"可查阅 "+url+"。");
});
test("Resolver line wrapping is independent of numerical measurements on the same line",()=>{
  const url="https://doi.org/10.1234/alloy.2023.00816",wrapped=url.replace("doi.","doi. \n");
  const source="Conductivity was 2.67 mS. See "+wrapped+".";
  const value="电导率为 2.67 mS。见 "+url+"。";
  const check=ctx.FulltextProof.inspect;
  assert.equal(ctx.FulltextIntegrity.missingDecimals(source,value),false);
  assert.deepEqual([...check(source,value)],[]);
  assert.deepEqual([...check(source,value.replace(url,wrapped))],[]);
  assert.deepEqual([...check(source,value.replace("2.67","2.76"))],["quantity"]);
  assert.equal(ctx.FulltextIntegrity.missingDecimals(source,value.replace("2.67","2.76")),true);
  assert.deepEqual([...check(source,value.replace(".00816",".00817"))],["doi"]);
  assert.deepEqual([...check(source,value.replace(url,""))],["doi"]);
  assert.deepEqual([...check(source+" See "+url+".",value)],["doi"]);
});
test("Joining a DOI may not truncate its suffix or invent a new URL",()=>{
  const u="https://dx.doi.org/10.2345/abc.01234",wrapped=u.replace("doi.","doi. ");
  assert.equal(T.joinDOIResolver("见 "+wrapped+"。",u+"."),"见 "+u+"。");
  for(const source of [u+".more",u+"/1",u+"#S2",u+"?part=2",u+"9","different"]){
    assert.equal(T.joinDOIResolver(wrapped,source),wrapped);
  }
  assert.equal(T.joinDOIResolver("https://doi. org/10.123/demo"),"https://doi. org/10.123/demo");
  assert.equal(T.joinDOIResolver("https://doi. org/other"),"https://doi. org/other");
  assert.equal(T.joinDOIResolver("see doi. org/10.1234/demo"),"see doi. org/10.1234/demo");
  assert.equal(ctx.FulltextProof.accept("Original "+wrapped,"详见 "+wrapped+"。","详见 "+u+"9。"),false);
});
test("A split URL must have the original target and both token boundaries",()=>{
  const {matchLinkInTranslation:match}=ctx.FulltextLinks._test;
  const u="https://example.org",label="https: //example.org";
  for(const text of [u+".invalid",u+"2",u+"/info",u+"?secret",u+"#part",u+":443","a"+u,"no link"]){
    assert.equal(match(label,text,[],"","U:S:"+u),null,text);
  }
  assert.equal(match(label,u,[],"","U:S:"+u+"/other"),null);
  assert.equal(match("https://example.org/ a",u+"/a"),null);
  const p="详见"+u+"网站",range=match(label,p,[],"","U:S:"+u);
  assert.equal(p.slice(range.start,range.end),u);
  assert.equal(match("Test Press website","Test Press网站或Test Press网站",[],"","U:S:"+u),null);
  assert.equal(match("Test Press website","Test Press网站",[],"","U:S:mailto:a@example.org"),null);
  assert.ok(match("Test Press website","Test Press网站",[],"","U:S:"+u));
});
test("All glyphs of a multi-line title must share the original web action, with no author spill",async()=>{
  const P=ctx.PDFLib=require("../src/vendor/pdf-lib.min.js"),pdf=await P.PDFDocument.create();
  const first=pdf.addPage(),twin=pdf.addPage(),url="https://example.org/paper/2020";
  const lines=["Functional properties of","structured nanocrystals"].map((s,i)=>{
    const l=line(s,50+14*i,5*s.length);
    l.size=13;l.glyphBoxes=Array.from(s,(c,x)=>[c,40+5*x,l.rect[1],45+5*x,l.rect[3]]);
    return l;
  });
  const b={...block(...lines),size:13,rect:[40,50,lines[0].rect[2],73]};
  const label="结构化纳米晶的功能特性";
  const entries=lines.map(l=>({dispRect:l.rect,sig:"U:S:"+url,valid:true}));
  const {linkedTitle:eligible}=ctx.FulltextLinks._test;
  assert.equal(eligible(b,entries,700),true);
  for(const other of [{sig:"U:S:https://example.org/other"},{valid:false},
    {dispRect:[40,64,108,73]},{dispRect:[40,64,180,137]}]){
    assert.equal(eligible(b,[entries[0],{...entries[1],...other}],700),false);
  }
  for(const changed of [{flowGroup:{parts:[{},{}]}},{rotation:90},{isEquationBlock:true},
    {tableCell:true},{lines:[{...lines[0],glyphBoxes:undefined},lines[1]]}]){
    assert.equal(eligible({...b,...changed},entries,700),false);
  }
  assert.equal(eligible(b,entries.map(e=>({...e,sig:"U:S:file:///test"})),700),false);
  for(const l of lines)first.node.addAnnot(pdf.context.register(pdf.context.obj({
    Subtype:"Link",Rect:l.rect,A:{S:"URI",URI:P.PDFString.of(url)}})));
  const rep={block:b,placed:{style:"font-size:13pt",text:label}};
  const plan=ctx.FulltextLinks.planPageLinks(pdf,first,twin,{blocks:[b],lines,height:700,transform:[1,0,0,1,0,0]},
    [rep],null,ctx.FulltextLinks.buildValidDestinations(pdf));
  assert.equal(plan.staleNames.size,2);
  assert.equal(plan.pendingByRep.get(rep).length,1);
  const [{range,isCitationOrMedia}]=plan.pendingByRep.get(rep);
  assert.equal(label.slice(range.start,range.end),label);
  assert.equal(isCitationOrMedia,false);
});

test("A supplemental figure split across a boundary inherits only a verified shared web action",async()=>{
  const P=ctx.PDFLib=require("../src/vendor/pdf-lib.min.js");
  for(const samePage of [true,false])for(const shared of [true,false]){
    const pdf=await P.PDFDocument.create(),sources=[pdf.addPage(),pdf.addPage()];
    const parts=["As seen in Figure","S2 above."].map((text,i)=>{
      const l=line(text,20+20*i,text.length*5);
      l.glyphBoxes=Array.from(text,(c,x)=>[c,40+5*x,l.rect[1],45+5*x,l.rect[3]]);
      return {text,block:block(l),number:samePage?0:i};
    });
    const pages=sources.map((s,i)=>({layout:{transform:[1,0,0,1,0,0],
      lines:parts.filter(p=>p.number===i).flatMap(p=>p.block.lines)}}));
    for(const [i,p]of parts.entries()){
      const url="https://example.org/appendix"+(i && !shared?2:1);
      const a=p.block.lines[0].rect;
      const rect=[i?40:a[2]-30,a[1],i?50:a[2],a[3]];
      sources[p.number].node.addAnnot(pdf.context.register(pdf.context.obj({Subtype:"Link",Rect:rect,
        A:{S:"URI",URI:P.PDFString.of(url)}})));
    }
    const result=["如图S2所示。",""];
    ctx.FulltextLinks.flowCitations(pages,sources,ctx.FulltextLinks.buildValidDestinations(pdf))({parts},result);
    const first=parts[0].block;
    assert.equal(first.movedCitations?.length||0,shared?1:0);
    assert.equal(parts[1].block.outboundCitations?.size||0,shared?1:0);
    if(shared){
      const {range}=first.movedCitations[0];
      assert.equal(result[0].slice(range.start,range.end),"图S2");
    }
  }
});

test("A verified raised star fits only a visible letter-to-separator slot",()=>{
  const prop={start:[46,104.5],end:[51,104.5],operator:"*",em:10,fontName:"ABCDEF+AdvMacms"};
  const sample=[{c:"e",fontSize:10,rect:[41,98,46,108],baseline:100},
    {c:",",fontSize:10,rect:[51,98,54,108],baseline:100}];
  const out=new Map();
  assert.equal(L._test.bylineStar(sample,new Map(),out,prop),true);
  assert.equal(out.get(0).c,"*");
  assert.equal(out.get(0).baseline,104.5);
  assert.equal(L._test.bylineStar(sample,new Map(),out,prop),false);
  for(const args of [{operator:"+"},{start:[46,100.5]},{fontName:"AdvTimes"},{end:[56,104]}])
    assert.equal(L._test.bylineStar(sample,new Map(),new Map(),{...prop,...args}),false);
  assert.equal(L._test.bylineStar(sample,new Map([[1,false]]),new Map(),prop),false);
  assert.equal(L._test.bylineStar([sample[0],{...sample[1],c:"n"}],new Map(),new Map(),prop),false);
});
test("An acute over a dotless stem is copied as an accented vowel without changing either glyph",()=>{
  const face="ABCDEF+AdvP4C4E59";
  const records=[{x:40,family:"Text",txt:"r"},{x:42.92,family:face,txt:"\x13",code:"02"},
    {x:44,family:"Text",txt:"ı",code:"b4"},{x:47,family:"Text",txt:"n"}];
  const l={size:10,text:"rın",identifier:true,glyphBoxes:[["r",40],["ı",44],["n",47]]};
  const res=N._test.retainedGlyphs(l,records);
  assert.equal(res.map(g=>g.as || g.txt).join("").normalize("NFC"),"rín");
  assert.equal(res[1].code,"b4");
  assert.equal(res[2].code,"02");
  assert.equal(records[2].as,undefined);
  assert.equal(N._test.retainedGlyphs({...l,glyphBoxes:[["ı",47]]},records),undefined);
  assert.equal(N._test.retainedGlyphs(l,records.map((g,i)=>i===1?{...g,x:42}:g)),undefined);
});

test("A gap inside a detected document title is reported even if its line was labelled metadata",()=>{
  for(const [same,mark,n]of [[true,"Layered Structures",1],[true,"Anna River<sup>1</sup>",0],[false,"Layered Structures",0]]){
    const region={role:"doc_title",rect:[38,30,288,98],score:.83};
    const lines=["Imaging Thin Films on",mark,"in a Magnetic Field"].map((t,i)=>line(t,36+15*i,185));
    lines[1].identifier=true;
    const a={...block(lines[0]),ai:region},b={...block(lines[2]),ai:{...region,rect:same?[...region.rect]:[35,27,288,83]}};
    const info={},entries=[];
    V.begin([{layout:{lines,blocks:[a,b]}}],{},info,{layout:(...args)=>entries.push(args)},"zh-CN");
    assert.equal(entries.length,n);
    if(n)assert.equal(entries[0][2],"title");
  }
});
test("Ink not covered by any author glyph is protected even when the decoded strings match",()=>{
  const w=82,h=20,base=new Uint8Array(4*w*h).fill(255),ink=new Uint8Array(base);
  const gap=()=>N._test.occupiedGap(ink,base,w,h,0,2,{size:10,identifier:true,
    glyphBoxes:[["e",3,0,10,9],[",",17,1,20,10]]},[6,0,40,20]);
  assert.equal(gap(),false);
  ink.fill(0,4*(4*w+24),4*(4*w+25));
  assert.equal(gap(),false);
  for(const y of [4,5,6])ink.fill(0,4*(y*w+24),4*(y*w+29));
  assert.equal(gap(),true);
  base.set(ink);
  assert.equal(gap(),false);
});

test("Only a continuous italic f overhang can extend into a gap in the author line",()=>{
  const w=80,h=24,base=new Uint8Array(4*w*h).fill(255);
  const covered=(letter,start,y=3)=>{
    const ink=new Uint8Array(base);
    for(let j=y;j<y+3;j++)ink.fill(0,4*(j*w+start),4*(j*w+25));
    return N._test.occupiedGap(ink,base,w,h,0,2,{size:10,identifier:true,
      glyphBoxes:[[letter,3,1,10,10],["I",17,1,20,10]]},[6,0,40,22]);
  };
  assert.equal(covered("f",18),false);
  assert.equal(covered("f",22),true);
  assert.equal(covered("f",18,11),true);
  assert.equal(covered("e",18),true);
});
test("A separate printed outline needs every letter, identical paint and a clear background",()=>{
  const boxes=Array.from("TEST",(c,i)=>[c,5+10*i,10,10+10*i,18]);
  const glyphs=boxes.map(([txt,x])=>({txt,x,color:"0 0 0"}));
  const styles=boxes.map(([,x])=>({box:[x,10,x+5,18],width:.4,cap:0,join:0,limit:10,color:"0 0 0"}));
  const canvas={width:100,height:100,getContext:()=>({getImageData:(x,y,w,h)=>{
    const data=new Uint8Array(4*w*h).fill(255);
    if(canvas.mark)data[4*((14-y)*w+canvas.mark-x)]=0;
    return {data};
  }})};
  const check=(p=styles)=>N._test.outlinedCaps({glyphBoxes:boxes,size:10},glyphs,p,canvas,1);
  canvas.mark=6;
  assert.equal(check().stroke.width,.4);
  assert.equal(check(styles.slice(1)),undefined);
  assert.equal(check([...styles.slice(0,3),styles[0]]),undefined);
  assert.equal(check([{...styles[0],color:"1 0 0"},...styles.slice(1)]),undefined);
  canvas.mark=13;
  assert.equal(check(),undefined);
});

async function simpleFace(family,first,widths,encoding,cmap){
  const P=ctx.PDFLib=require("../src/vendor/pdf-lib.min.js"),doc=await P.PDFDocument.create();
  const page=doc.addPage(),c=doc.context,n=P.PDFName.of;
  const descriptor=c.obj({FontFile3:c.register(c.flateStream("test fixture"))});
  const dict=c.obj({Type:"Font",Subtype:"Type1",BaseFont:family,Encoding:encoding,
    FirstChar:first,LastChar:first+widths.length-1,Widths:widths,FontDescriptor:descriptor});
  if(cmap)dict.set(n("ToUnicode"),c.register(c.flateStream(cmap)));
  const ref=c.register(dict),fonts=c.obj({F0:ref}),original=c.obj({Font:c.register(fonts)});
  page.node.set(n("Resources"),original);
  return {page,c,dict,n,ref,fonts,original};
}
test("Missing text maps are recovered only for a matching embedded legacy text encoding",async()=>{
  const widths=Array(209-33).fill(500);
  for(const [index,w]of [[128,604],[129,822],[174,552],[208,1000]])widths[index-33]=w;
  const {page,c,dict,n,ref,fonts,original}=await simpleFace("EXAMPL+AdvTimes-i",33,widths,{Differences:[128,"C128"]});
  const resources=N.referenceResources(page),second=N.referenceResources(page);
  assert.notEqual(resources,original);
  const changed=resources.lookup(n("Font"));
  assert.notEqual(changed,fonts);
  assert.notEqual(changed.get(n("F0")),ref);
  assert.equal(changed.get(n("F0")),second.lookup(n("Font")).get(n("F0")));
  assert.equal(page.node.Resources(),original);
  assert.equal(fonts.get(n("F0")),ref);
  assert.equal(dict.has(n("ToUnicode")),false);
  const twin=changed.lookup(n("F0"));
  assert.equal(twin.get(n("FontDescriptor")),dict.get(n("FontDescriptor")));
  assert.equal(twin.lookup(n("Widths")),dict.lookup(n("Widths")));
  const data=ctx.PDFLib.decodePDFRawStream(twin.lookup(n("ToUnicode"))).getBytes();
  const s=Buffer.from(data).toString("ascii");
  for(const p of ["<41> <0041>","<61> <0061>","<81> <006600660069>","<ae> <00660069>","<d0> <2014>"])assert.ok(s.includes(p),p);
  assert.equal(N._test.legacyCopyMap(dict).has(127),false);
  dict.set(n("Encoding"),c.obj({Differences:[65,"beta",128,"C128"]}));
  assert.equal(N._test.legacyCopyMap(dict),undefined);
  dict.set(n("Encoding"),c.obj({Differences:[128,"C128"]}));
  dict.lookup(n("Widths")).set(128-33,c.obj(320));
  assert.equal(N._test.legacyCopyMap(dict),undefined);
  dict.lookup(n("Widths")).set(128-33,c.obj(604));
  dict.set(n("ToUnicode"),c.register(c.flateStream("existing map")));
  assert.equal(N._test.legacyCopyMap(dict),undefined);
});
test("Reference accents and private ligatures preserve existing character ranges",async()=>{
  const header="begincmap 1 begincodespacerange <25> <e7> endcodespacerange\n";
  const s=header+"1 beginbfchar <45> <0045> endbfchar\n1 beginbfrange <41><44><0041> endbfrange endcmap";
  const {dict,c,n}=await simpleFace("AdvTTR",2,Array(72).fill(552),{Differences:[4,"C252",65,"A","B","C","D","E"]},s);
  assert.deepEqual(Array.from(N._test.legacyCopyMap(dict),([i,c])=>[i,c]),[[69,"E"],[65,"A"],[66,"B"],[67,"C"],[68,"D"],[4,"ü"]]);
  for(const value of [s.replace("1 beginbfchar","2 beginbfchar"),s.replace("0045","00450046"),
    s.replace("<0041>","[<0041><0042><0043><0044>]"),s.replace("<45>","<41>"),s.replace("1 beginbfchar","/Previous usecmap 1 beginbfchar")]){
    dict.set(n("ToUnicode"),c.register(c.flateStream(value)));
    assert.equal(N._test.legacyCopyMap(dict),undefined);
  }
  const body="begincmap 1 begincodespacerange<01><03>endcodespacerange 2 beginbfchar <01><E103> <03><E104> endbfchar endcmap";
  const lig=await simpleFace("DEMOAA+AdvOTaabbccdd+e1",1,[604,0,604],{Differences:[1,"uniE103",3,"uniE104"]},body);
  assert.deepEqual(Array.from(N._test.legacyCopyMap(lig.dict),([i,c])=>[i,c]),[[1,"fi"],[3,"fl"]]);
  lig.dict.set(n("Encoding"),lig.c.obj({Differences:[1,"uniE104",3,"uniE103"]}));
  assert.equal(N.referenceResources(lig.page),lig.original);
});
test("Greek slots on an untouched reference page stay specific to the original font",async()=>{
  const {dict,c,n}=await simpleFace("ABCDEF+AdvPi1",97,[600,0,0,0,0,0,580],"WinAnsiEncoding");
  assert.deepEqual(Array.from(N._test.legacyCopyMap(dict),([i,c])=>[i,c]),[[97,"α"],[103,"γ"]]);
  dict.set(n("BaseFont"),n("ABCDEF+AdvPSMP13"));
  dict.lookup(n("Widths")).set(2,c.obj(600));
  assert.deepEqual(Array.from(N._test.legacyCopyMap(dict),([i,c])=>[i,c]),[[97,"α"],[99,"γ"],[103,"g"]]);
  dict.set(n("BaseFont"),n("ABCDEF+Times"));
  assert.equal(N._test.legacyCopyMap(dict),undefined);
  dict.set(n("BaseFont"),n("AdvPi1"));
  dict.set(n("Encoding"),c.obj({Differences:[97,"a"]}));
  assert.equal(N._test.legacyCopyMap(dict),undefined);
});
test("Only unique, unmodified standard Latin Form fonts qualify for precise footer selection",async()=>{
  const P=ctx.PDFLib=require("../src/vendor/pdf-lib.min.js"),doc=await P.PDFDocument.create();
  const c=doc.context,n=P.PDFName.of,page=doc.addPage();
  const font=c.obj({Type:"Font",Subtype:"Type1",Encoding:"WinAnsiEncoding",BaseFont:"Helvetica"}),ref=c.register(font);
  const fonts=c.obj({F1:ref}),form=c.flateStream("",{Subtype:"Form",Resources:{Font:fonts}});
  page.node.set(n("Resources"),c.obj({XObject:{A:c.register(form)}}));
  function check(){
    const ids=new Map();
    assert.equal(N._test.formFaces(page,new Map(),ids).has("Helvetica"),false);
    return ids.get("Helvetica");
  }
  assert.equal(check().standard,true);
  assert.equal(check().ref,ref);
  font.set(n("Widths"),c.obj([620]));
  assert.equal(check(),null);
  font.delete(n("Widths"));
  font.set(n("Encoding"),n("MacRomanEncoding"));
  assert.equal(check(),null);
  font.set(n("Encoding"),n("WinAnsiEncoding"));
  fonts.set(n("F2"),c.register(font.clone(c)));
  assert.equal(check(),null);
});

test("Page ranges and operators in references use the same legacy slots as in translated prose",async()=>{
  const range=await simpleFace("SUBSET+AdvPS44A44B",101,[750],"WinAnsiEncoding");
  assert.equal(N._test.legacyCopyMap(range.dict).get(101),"–");
  const mixed=await simpleFace("SUBSET+AdvP40798",122,[620,700,0,0,770],
    {Differences:[122,"z","braceleft",126,"asciitilde"]},
    "begincmap 1 begincodespacerange <7a> <7e> endcodespacerange 1 beginbfrange <7a><7b><007a> endbfrange 1 beginbfchar <7e><2248> endbfchar endcmap");
  const map=N._test.legacyCopyMap(mixed.dict);
  assert.deepEqual([...map.values()],["+","−","≈"]);
  mixed.dict.set(mixed.n("Encoding"),mixed.c.obj({Differences:[122,"a","bar"]}));
  assert.equal(N._test.legacyCopyMap(mixed.dict),undefined);
  mixed.dict.set(mixed.n("BaseFont"),mixed.n("SUBSET+AdvP11111"));
  mixed.dict.set(mixed.n("Encoding"),mixed.n("WinAnsiEncoding"));
  mixed.dict.delete(mixed.n("ToUnicode"));
  assert.equal(N._test.legacyCopyMap(mixed.dict),undefined);
});

test("Missing operators and degrees in a partial symbol CMap are restored by glyph name",async()=>{
  const {dict,c,n}=await simpleFace("ABCDEF+AdvP4C4E74",1,Array(106).fill(770),
    {Differences:[1,"C0",3,"C14",106,"j"]},
    "begincmap 1 begincodespacerange <6a><6a> endcodespacerange 1 beginbfchar <6a><007C> endbfchar endcmap");
  const map=N._test.legacyCopyMap(dict);
  assert.equal(map.get(1),"−");
  assert.equal(map.get(3),"°");
  assert.equal(map.get(106),"|");
  assert.equal(map.has(2),false);
  dict.delete(n("ToUnicode"));
  dict.set(n("BaseFont"),n("ABCDEF+AdvPSSym"));
  dict.set(n("Encoding"),c.obj({Differences:[21,"C176","C211"]}));
  assert.deepEqual([...N._test.legacyCopyMap(dict).values()],["°","©"]);
  dict.set(n("Encoding"),c.obj({Differences:[21,"C176","mystery"]}));
  assert.equal(N._test.legacyCopyMap(dict),undefined);
});
test("publisher scientific codes stay within the printed symbol face",()=>{
  for(const [fontName,c,value] of [
    ["AdvPSMP10","g","η"],["AdvPSMP13","/","ϕ"],["AdvPSSym","D","Δ"],
    ["AdvP4721B4","k","κ"],["AdvP3F4C13","k","κ"],["AdvP3F4C13","D","Δ"],
    ["AdvPS3FDD77","w","∼"],["AdvPS3FDD77","+","°"],["AdvPS4C0356","C","⟨"],
    ["AdvPS4C0356","D","⟩"],["AdvPSMP1","Æ","·"],["AdvP4C4E74","/","∝"]
  ]){
    assert.equal(L.legacyGlyph({fontName:"ABCDEF+"+fontName,c}).c,value);
    assert.equal(L.legacyGlyph({fontName:"ABCDEF+Regular",c}).c,c);
  }
  assert.equal(L.legacyGlyph({fontName:"AdvPi2",c:"g"}).c,"γ");
  assert.equal(L.legacyGlyph({fontName:"AdvPSMP10",c:"k"}).c,"λ");
  assert.equal(L._test.decodeGlyphName("/slash","AdvP4C4E74"),"∝");
  assert.equal(L._test.decodeGlyphName("/slash","Ordinary"),undefined);
  assert.equal(L._test.decodeGlyphName("/AE","AdvPSMP1"),"·");
});
test("a bond, exponent minus or inequality needs its true advance and slot",()=>{
  for(const [font,c,k,em,out] of [["AdvP0023","\\",92,.895,"−"],["AdvP0023","f",102,.635,"="],
      ["AdvPSSym","‡",130,.552,"≥"],["AdvPSMSAM10","+",43,.781,"≑"],["AdvPS.MH4","2",50,.833,"−"]]){
    assert.equal(L.publisherMark(font,k,em,c),out);
    assert.equal(L.publisherMark(font,k+1,em,c),undefined);
    assert.equal(L.publisherMark(font,k,em+.12,c),undefined);
    assert.equal(L.publisherMark("Body",k,em,c),undefined);
  }
});
test("a variable mean and angstrom need two different overprinted accents",()=>{
  const run=(chars,marks)=>L._test.digitBars(chars,marks,[1,0,0,-1,0,100]);
  const base={c:"r",fontName:"ABCDEF+AdvSPSMI",fontSize:10,rect:[30.45,73,34.35,82],baseline:77};
  const mark=[30,23,35,10,"/C22"];
  const letter={...base};run([letter],[mark]);
  assert.equal(letter.c,"r\u0305");
  const ring=[30,20,37.8,10,"/C23",1.04];
  const unit={...base,c:"A",fontName:"Body",rect:[30.4,73,37.1,82]};
  run([unit],[ring]);
  assert.equal(unit.c,"Å");
  for(const [c,adjust,bars] of [["r",{fontName:"Roman"},[mark]],["r",{},[mark,mark]],["r",{},[ring]],
      ["A",{rect:unit.rect},[mark]],["A",{rect:unit.rect},[[30,23,37.5,10,"/C23"]]]]){
    const candidate={...base,c,...adjust};run([candidate],bars);assert.equal(candidate.c,c);
  }
});
test("spacing diaeresis follows the letter beneath it whichever was extracted first",()=>{
  const g=(c,x,w)=>({c,size:10,baselineY:10,rect:[x,2,x+w,12]});
  const a=g("a",7,5),mark=g(" \u0308",7.85,3.3);
  for(const pair of [[a,mark],[mark,a]]){
    const out=L._test.lineText([g("t",3,4),...pair,g("s",12,4)]);
    assert.equal(out.text,"täs");
  }
});
test("space inferred before a preprinted accent depends on the base letters",()=>{
  const g=(c,x,w,spaceAfter=false)=>({c,size:10,baselineY:10,rect:[x,2,x+w,12],spaceAfter});
  const run=(a,b,mark,gap=0)=>L._test.lineText([
    g(a,1,7,true),g(" "+mark,9+gap,3),g(b,8+gap,5),g("s",13+gap,4)
  ]).text;
  assert.equal(run("M","o","\u0308"),"Mös");
  assert.equal(run("G","o","\u0301"),"Gós");
  assert.equal(run("L","u","\u0308",.12),"Lüs");
  assert.equal(run("L","u","\u0308",2.1),"L üs");
  assert.equal(run("a","e","\u0301",2.8),"a és");
  assert.equal(run("t","ε","\u0307"),"t ε̇s");
});
test("An ordinary footnote or hash is not a publisher's copyright or registered mark",()=>{
  const read=(fontName,c,w)=>L.publisherMark(N._test.stripSubset(fontName),c.charCodeAt(0),w/10,c) || c;
  assert.equal(L.publisherMark("AdvPi3",35,1,"1"),undefined);
  for(const c of ["1","#"]){
    assert.equal(read("ABCDEF+Times",c,10),c);
    assert.equal(read("ABCDEF+AdvPi3",c,5),c);
  }
  assert.equal(read("ABCDEF+AdvPi3","1",10),"®");
  assert.equal(read("ABCDEF+AdvPi3","#",10),"©");
});
test("A two-line publisher imprint sharing the abstract baseline does not swallow prose",()=>{
  const phrase="The second measurement confirmed this finding.";
  const label="© 2011 Elsevier";
  const make=(text,y)=>({...line(text,y),glyphBoxes:Array.from(text.replace(/\s/g,""),(c,i)=>[c,40+4*i,y,44+4*i,y+9])});
  for(const tail of ["Science Ltd. All rights reserved.","Science B.V. All rights reserved.","Science and engineering applications were evaluated."]){
    const a=make(phrase+" "+label,260),b=make(tail,271),c=make("More samples were examined.",283);
    const lines=[a,b,c];
    L.markPublicationIdentifiers(lines,800);
    assert.equal(lines[0].text,phrase);
    assert.ok(!lines[0].identifier);
    assert.equal(lines[1].text,label);
    assert.ok(lines[1].identifier);
    assert.equal(!!b.identifier,tail.includes("All rights"));
    assert.ok(!c.identifier);
  }
});

test("A reused nested Form can have a private copy map without touching the shared source or image",async()=>{
  const {page,c,dict,n,ref,original}=await simpleFace("ABCDEF+AdvP40798",122,[1000,1000],
    {Differences:[122,"z","braceleft"]},
    "begincmap 1 begincodespacerange <7a> <7b> endcodespacerange 1 beginbfrange <7a><7b><007a> endbfrange endcmap");
  const nested=c.flateStream("BT /F0 9 Tf (z) Tj ET",{Subtype:"Form",Resources:original});
  const nestedRef=c.register(nested),picture=c.register(c.flateStream("fixture",{Subtype:"Image"}));
  const wrapper=c.flateStream("/X Do",{Subtype:"Form",Resources:{XObject:{X:nestedRef,Y:nestedRef,I:picture}}});
  const top=c.obj({XObject:{W:c.register(wrapper)}});
  page.node.set(n("Resources"),top);
  const res=N.referenceResources(page);
  assert.notEqual(res,top);
  const wrap=res.lookup(n("XObject")).lookup(n("W"));
  assert.notEqual(wrap,wrapper);
  assert.equal(wrap.getContents(),wrapper.getContents());
  const xo=wrap.dict.lookup(n("Resources")).lookup(n("XObject"));
  assert.equal(xo.get(n("X")),xo.get(n("Y")));
  assert.notEqual(xo.get(n("X")),nestedRef);
  assert.equal(xo.get(n("I")),picture);
  const tail=xo.lookup(n("X")).dict.lookup(n("Resources")).lookup(n("Font")).lookup(n("F0"));
  assert.equal(N._test.simpleUnicode(tail.lookup(n("ToUnicode"))).get(122),"+");
  assert.equal(page.node.Resources(),top);
  assert.equal(original.lookup(n("Font")).get(n("F0")),ref);
  assert.equal(N._test.simpleUnicode(dict.lookup(n("ToUnicode"))).get(122),"z");
  const loop=c.flateStream("",{Subtype:"Form"});
  const cyclic=c.obj({XObject:{L:c.register(loop)}});
  loop.dict.set(n("Resources"),cyclic);
  page.node.set(n("Resources"),cyclic);
  assert.equal(N.referenceResources(page),cyclic);
});
test("Legacy scientific symbols must be decoded only in the matching font",async()=>{
  for(const [face,pair] of [["AdvPSSym","ª©"],["AdvP7DED","9′"],["AdvP7CAC","H®"],
    ["AdvP7CAC","R→"],["AdvP43B38B","WΦ"],["AdvP4383EF","eε"],["AdvGRTI","dδ"],
    ["AdvGRTU","aα"],["AdvP435818","I∥"],["ESSTIXFive","e–"],["Symbol","\uf6d9©"]]){
    const [c,v]=pair;
    assert.equal(L.legacyGlyph({fontName:"ZZZZZZ+"+face,c}).c,v,face);
    assert.equal(L.legacyGlyph({fontName:"Body",c}).c,c);
  }
  const a=await simpleFace("ABCDEF+AdvPSSym",170,[791],"WinAnsiEncoding");
  assert.equal(N._test.legacyCopyMap(a.dict).get(170),"©");
  const b=await simpleFace("ABCDEF+AdvPSSym",159,Array(12).fill(791),"WinAnsiEncoding");
  assert.equal(N._test.legacyCopyMap(b.dict),undefined);
});
test("A visual overbar must be uniquely paired to an aligned digit, even on a flipped viewport",()=>{
  const make=()=>({fontSize:10,rect:[30,75,35,85],baseline:77,c:"3"});
  const run=(chars,marks)=>L._test.digitBars(chars,marks,[1,0,0,-1,0,100]);
  const bar=[30.8,20.5,35.8,10],digit=make();
  run([digit],[bar]);
  assert.equal(digit.c,"3\u0305");
  for(const marks of [[bar,bar],[[28,20,33,10]],[[30,16,35,10]],[[30,20,44,10]],Array(33).fill(bar)]){
    const d=make();
    run([d],marks);
    assert.equal(d.c,"3");
  }
  const repeated=[make(),make()];
  run(repeated,[bar]);
  assert.deepEqual(repeated.map(g=>g.c),["3","3"]);
  const m=T.maskFormulas("A Pm3\u0305m phase.");
  assert.equal(m.input,"A ⟦ZFM0⟧ phase.");
  assert.equal(m.finish(m.input),"A Pm3\u0305m phase.");
});
test("Parallel planes and crystal directions stay intact and keep a following citation separate",()=>{
  const a="(0001)<sub>α</sub>∥(111)<sub>γ</sub>",b="[1–100]<sub>α</sub>∥[−110]<sub>γ</sub>";
  const m=T.maskFormulas(a+" and "+b+"<sup>17</sup>");
  assert.equal(m.input,"⟦ZFM0⟧ and ⟦ZFM1⟧⟦ZFM2⟧");
  assert.equal(m.finish(m.input.replace(" and ","和")),a+"和"+b+"<sup>17</sup>");
  assert.equal(T.maskFormulas("a ∥ b").input,"a ∥ b");
});
test("Printed tilde and adjacent base letter must physically overlap to form one accented character",()=>{
  const base={fontName:"Text",c:"n",fontSize:9,rect:[40,50,44.5,59]};
  const mark={...base,fontName:"ABCDEF+AdvP4C4E59",c:"~",rect:[40.56,49.8,45.06,58.8]};
  for(const pair of [[base,mark],[mark,base]]){
    const result=L._test.joinedSymbols(pair);
    assert.equal(result.length,1);
    assert.equal(result[0].c,"ñ");
    assert.equal(result[0].fontName,"Text");
  }
  assert.equal(L._test.joinedSymbols([base,{...mark,rect:[45,50,49.5,59]}]).length,2);
  assert.equal(L._test.joinedSymbols([base,{...mark,fontName:"Text"}]).length,2);
  const records=[{x:40,family:"Text",txt:"n"},{x:40.56,family:mark.fontName,txt:"~"},{x:45,family:"Text",txt:"o"}];
  const res=N._test.retainedGlyphs({size:9,text:"ño",identifier:true},records);
  assert.equal(res.map(g=>g.as || g.txt).join("").normalize("NFC"),"ño");
});
test("Only an oval with two detached and aligned dots permits an umlaut repair",()=>{
  function check(dots,open=false,fill=false){
    const w=50,h=110,rgba=new Uint8Array(4*w*h).fill(255);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const r=Math.hypot(x-25,y-62);
      if((r<=21 && (fill || r>=16) && (!open || x<36 || Math.abs(y-62)>9)) ||
          dots.some(([a,b])=>Math.hypot(x-a,y-b)<=4.5)){
        rgba.fill(0,4*(y*w+x),4*(y*w+x)+3);
      }
    }
    return V._test.umlautO(rgba,w,h);
  }
  const pair=[[16,30],[34,30]];
  assert.equal(check(pair),true);
  assert.equal(check(pair,true),false);
  assert.equal(check(pair,false,true),false);
  assert.equal(check([[25,30]]),false);
  assert.equal(check([[15,30],[35,37]]),false);
  assert.equal(check([]),false);
  assert.equal(V._test.umlautO([],50,110),false);
});
test("An overloaded brace must only become a double prime after its matching real component",()=>{
  const line=(s,font)=>L._test.lineText(Array.from(s,(c,i)=>({c,baselineY:10,size:10,
    rect:[5*i,2,5*i+5,12],fontName:c==="}" || c==="–"?font:"Body"}))).text;
  assert.equal(line("ε′+iε})","AdvP4C4E59"),"ε′+iε″)");
  assert.equal(line("ε′+iε})","Normal"),"ε′+iε})");
  assert.equal(line("ε′+iμ})","AdvP4C4E59"),"ε′+iμ})");
  assert.equal(line("Fe-–Co","ESSTIXFive"),"Fe–Co");
  assert.equal(line("Fe-–Co","Body"),"Fe-–Co");
});

test("Local print verification catches high-impact signs even when all alphanumerics survive",()=>{
  const check=(actual,desired)=>{
    const box={text:desired,boxRect:[0,0,150,20]};
    return V._test.missingLayer([box],[{text:actual,x:3,y:12,width:100,height:10}]).length;
  };
  for(const [desired,actual]of [["Pm3\u0305m","Pm3m"],["μ″","μ′"],["γ→α","γα"],["ε′","ε"],
    ["(111)∥(100)","(111)(100)"],["[12]","12"],["γ≈3","γ3"],["Fe@SiO2","FeSiO2"],["|Z|","Z"]]){
    assert.equal(check(actual,desired),1,desired);
    assert.equal(check(desired,desired),0,desired);
  }
  assert.equal(check("μ′′","μ″"),0);
  assert.equal(check("η∝√μr/εr","η∝√(μr/εr)"),0);
  assert.equal(check("η∝√μrεr","η∝√(μr/εr)"),1);
  assert.equal(check("η∝μr/εr","η∝√(μr/εr)"),1);
  assert.equal(check("√ρ/πμ0μrf","√(ρ/(πμ0μrf))"),1);
});
test("Repeated dash before alloy content is never conflated with a negative temperature",()=>{
  const read=s=>L._test.lineText(Array.from(s,(c,i)=>({c,size:10,baselineY:10,
    rect:[5*i,1,5*i+5,11],fontName:c==="–"?"ESSTIXFive":"Body"}))).text;
  assert.equal(read("Cu-–5 wt.%"),"Cu–5 wt.%");
  assert.equal(read("Zz-–5 wt.%"),"Zz-–5 wt.%");
  assert.equal(read("Cu-–5 °C"),"Cu-–5 °C");
});

function verifyPassage(left,right,draft,lang="zh-CN"){
  const part=(s,p)=>({number:p,index:2,block:{text:s,lines:[{text:s,rect:[50,60,120,70]}]}});
  const group={parts:[part(left,0),part(right,1)],text:left+" "+right};
  const quality={},log=[];
  const check=V.begin([],{owned:[[group]]},quality,{layout:(...r)=>log.push(r)},lang);
  const [printed]=check.translate(0,[draft]);
  return {printed,log,stats:quality.verification};
}
test("separated prime glyphs do not change the count of gamma phases",()=>{
  const left="In the γ matrix, γ ′ and",right="γ′ phases appear.";
  assert.equal(verifyPassage(left,right,"γ基体内出现γ′和γ′相。").stats.flags,0);
  assert.equal(verifyPassage(left,right,"γ基体内出现γ和γ′相。").stats.flags,1);
  assert.equal(verifyPassage(left,right,"γ基体内出现γ″和γ′相。").stats.flags,1);
});
test("prime marks belong to the base on either side of the printed index",()=>{
  const a="We measured ε<sub>p</sub><sup>’’</sup> and ε″<sub>c</sub>";
  const b="as well as μ<sub>r</sub>″.";
  const zh="依次测量了ε″<sub>p</sub>、ε<sub>c</sub><sup>′′</sup>和μ″<sub>r</sub>。";
  assert.equal(verifyPassage(a,b,zh).stats.flags,0);
  assert.equal(verifyPassage(a,b,zh.replace("μ″","μ′")).stats.flags,1);
  assert.equal(verifyPassage(a,b,zh.replace("′′","′")).stats.flags,1);
  assert.ok(ctx.FulltextProof.inspect(a+" "+b,zh.replace(">p<",">q<")).includes("prime"));
});
test("a locally expanded equality counts exactly once in words and once in symbols",()=>{
  const a="For Gibbs free energy, ΔG equals ΔH minus T·ΔS";
  const b="(namely ΔG = ΔH-T × ΔS).";
  const zh=ctx.FulltextScholarly.edit(a+" "+b,"ΔG等于ΔH减去T·ΔS，即ΔG = ΔH-T × ΔS。").text;
  assert.match(zh,/吉布斯/);
  assert.equal(verifyPassage(a,b,zh).stats.flags,0);
  assert.equal(verifyPassage(a,b,zh.replace("焓变","熵变")).stats.flags,1);
  assert.equal(verifyPassage(a,b,zh.replace("ΔH","H")).stats.flags,1);
  assert.equal(verifyPassage(a,b,zh.replace(/[−-]/,"+")).stats.flags,1);
  assert.equal(verifyPassage(a,b+" ΔG is positive.",zh).stats.flags,1);
});
test("a new media link requires the same kind and number in the source flow, including ranges",async()=>{
  const P=ctx.PDFLib=require("../src/vendor/pdf-lib.min.js");
  const pdf=await P.PDFDocument.create(),src=pdf.addPage(),copy=pdf.addPage();
  const links=ctx.FulltextLinks, media=links._test.citedMedia;
  const check=(s,v)=>assert.deepEqual([...media(s)],v,s);
  check("As in Figs. 2a,b, 4–6 and S8, see Table IV.",["fig:2","fig:4","fig:5","fig:6","fig:s8","table:4"]);
  check("Figure 2<sup>7</sup>, Scheme 5; Fig. 8(a–c) and 10.",["fig:2","scheme:5","fig:8","fig:10"]);
  check("Figs. S2–4 and Tables I, II and IV.",["fig:s2","fig:s3","fig:s4","table:1","table:2","table:4"]);
  check("Figure 4, 3.5 GHz and 2 h. Fig. 7 and 300 K.",["fig:4","fig:7"]);
  check("Stable in 5 h. Configure 8 samples.",[]);
  const targets=new Map(["fig:5","fig:2","table:2","table:5"].map(key=>[key,{pageRef:src.ref,key}]));
  const synth=(s,t,joined)=>{
    const b=block(line(s));
    if(joined)b.flowGroup={text:joined};
    const rep={block:b,placed:{text:t,style:"font-size:9pt"}};
    const plan=links.planPageLinks(pdf,src,copy,{lines:b.lines},[rep],targets,null);
    return Array.from(plan.synthByRep.get(rep)||[],q=>q.target.key);
  };
  assert.deepEqual(synth("The range was 1–18 GHz.","测量频带为1–18 GHz，见图5。"),[]);
  assert.deepEqual(synth("Fig. 2 shows the results.","结果见图5和表2。"),[]);
  assert.deepEqual(synth("The samples are described in","如图5和表2所示。","The samples are described in Fig. 5 and Table 2."),["fig:5","table:2"]);
  assert.deepEqual(synth("Table 5 includes these times.","其中代表5 h。"),[]);
});
test("an unsupported notation aside is excluded from prose and retained in the local edit history",async()=>{
  const a="A network analyzer was used to measure the permeability (ε) and permittivity (μ) of the samples.";
  const b="用网络分析仪测量样品的介电常数（ε）和磁导率（μ），符号沿用图5的定义。";
  const group={text:a,owner:0,parts:[{number:0,index:0,block:block(line(a))}]};
  const ed=ctx.FulltextEditorial.begin({groups:[group],owned:[[group]]},{langto:"zh-CN"},{},{mode:"local"});
  const [t]=await ed.page(1,[a],[b],[{keep:false}],{check(){}});
  ed.finish();
  assert.equal(t,b.replace("，符号沿用图5的定义",""));
  const rec=ctx.FulltextEditorial.ui.history()[0].items[0];
  assert.match(rec.initial,/图5/);
  assert.doesNotMatch(rec.final,/图5/);
  assert.ok(rec.edits.some(v=>v.includes("图表")));
  const edit=s=>ctx.FulltextScholarly.edit(s,b).text;
  for(const tail of [" See Fig. 5."," Symbols as in Figure5."," Notation as defined in the previous section."])
    assert.equal(edit(a+tail),b);
  assert.equal(ctx.FulltextScholarly.edit(a,"结果与图5的结论相符。").text,"结果与图5的结论相符。");
});
test("Local scientific review compares the joined group and locates a missing symbol in the next column",()=>{
  const a="A phase shows ε′ and ε″",b="during the γ → α transition in Pm3\u0305m.";
  const ok=verifyPassage(a,b,"Pm3\u0305m 的 γ→α 转变中出现 ε' 和 ε″。");
  assert.equal(ok.stats.flags,0);
  assert.equal(ok.stats.notation,4);
  for(const [en,zh,label] of [[b,"在 Pm3m 的 γ→α 转变中出现 ε′ 和 ε″。","3\u0305"],
      [b,"在 Pm3\u0305m 的 α→γ 转变中出现 ε′ 和 ε″。","γ→α"],
      ["for [110]∥[001]","ε′ 与 ε″ 的 [110] 和 [001]。","∥"]]){
    const bad=verifyPassage(a,en,zh);
    assert.equal(bad.printed,zh);
    assert.equal(bad.stats.flags,1);
    assert.deepEqual(bad.log[0].slice(0,3),[2,3,"notation"]);
    assert.ok(bad.log[0][3].includes(label));
    assert.ok(bad.log[0][3].includes("60 pt"));
  }
  assert.equal(verifyPassage(a,b,"Pm3\u0305m 的 γ→α 转变中出现 ε′ 和 ε′。").stats.flags,1);
  assert.equal(verifyPassage("λ and λ","are parameters.","λ 为参数。").stats.flags,1);
  assert.equal(verifyPassage("visible","διάγραμμα","un schéma visible","fr").stats.flags,0);
});
test("An unmapped or replacement character prompts a local check, never an invented replacement",()=>{
  for(const glyph of ["\uFFFD","\uE444","\u{F0300}","\x04"]){
    const a=verifyPassage("Density","is 5"+glyph+" at 70 K.","密度为5。");
    assert.equal(a.printed,"密度为5。");
    assert.deepEqual(a.log[0].slice(0,3),[2,3,"glyph"]);
    assert.ok(a.log[0][3].includes(glyph.codePointAt(0).toString(16).toUpperCase().padStart(4,"0")));
  }
  assert.equal(verifyPassage("A test","in text.","测试\uFFFD").stats.flags,1);
  assert.equal(verifyPassage("A test","in text.","测试文本。").stats.flags,0);
});
test("Frequency sweeps use curve terminology with optical contexts and personal glossaries respected",()=>{
  const en="Figure 2 | The complex permeability spectra of alloy films vs frequency.";
  const zh="图2 | 薄膜复磁导率随频率变化的光谱。";
  const edit=(a,b,words=[])=>ctx.FulltextScholarly.edit(a,b,{custom:new Map(words)}).text;
  assert.equal(edit(en,zh),zh.replace("光谱","曲线"));
  assert.equal(edit(en.replace("complex","Raman and complex"),zh),zh);
  assert.equal(edit(en.replace("frequency","temperature"),zh),zh);
  assert.equal(edit(en,zh,[["spectra","光谱"]]),zh);
  assert.equal(edit("Figure 1. Absorption spectra vs. frequency.",zh),zh);
});

test("Inline activation fractions consume only a bar backed by the exact printed term",()=>{
  const energy="−132.4±5.3",R=ctx.FulltextReading;
  const text="exp(("+energy+")/RT kJ/mol)";
  const top=Array.from(energy,(c,i)=>[c,50+4*i,20,54+4*i,26]);
  const lower=[["R",66,27,70,33],["T",70,27,74,33]];
  const glyphBoxes=[...top,...lower];
  const l={...line(text),rect:[32,20,158,33],inlineStack:true,glyphBoxes};
  const check=(patch={},x=50)=>{
    const a={...l,...patch},ink={marks:[["frac",x,25.8,90,26.1],["frac",50,34.8,90,35.2]]};
    for(let i=0;i<2;i++)R.inlineFractions([a],ink,true);
    return a.ruleRects?.length||0;
  };
  assert.equal(check(),1);
  assert.equal(check({},49.05),0);
  for(const patch of [{inlineStack:false},{identifier:true},{tableCell:true},{text:text.replace("4±","6±")},
      {text:text.replace("RT","RTT")},{glyphBoxes:[...top,...lower.slice(0,1)]},
      {glyphBoxes:[...glyphBoxes,["X",56,24,62,28]]},{text:text.slice(4)}])assert.equal(check(patch),0);
});

test("The separator between an exponential denominator and its unit survives masking",()=>{
  for(const unit of ["kJ/mol","KJ/mol","J/mol"]){
    const s="exp((−299±6)/RT "+unit+")";
    const m=T.maskFormulas("using "+s+" for the calculation");
    assert.equal(m.input,"using ⟦ZFM0⟧ for the calculation");
    assert.equal(m.finish("采用⟦ZFM0⟧计算。"),"采用"+s+"计算。");
    const tight=T.maskFormulas(s.replace("RT ","RT"));
    assert.equal(tight.finish(tight.input),s.replace("RT ","RT"));
  }
  const exp=T.maskFormulas("exp( −2 / RT )");
  assert.equal(exp.finish(exp.input),"exp(−2/RT)");
});

test("A space-group digit inherits an overline only from an aligned bar in crystallographic prose",()=>{
  function run(s,move=0,extra={},stroke=false){
    const glyphBoxes=Array.from(s.replace(/\s/g,""),(c,i)=>[c,40+i*5,20,45+i*5,29]);
    const x=glyphBoxes.find(g=>/\d/.test(g[0]))[1]+move;
    const l={...line(s),glyphBoxes,...extra};
    const marks=stroke?[]:[["frac",x,18.4,x+5,18.7]];
    for(let i=0;i<2;i++)ctx.FulltextReading.inlineAccents([l],marks,stroke?[[x,18.55,x+5,.3]]:[]);
    return l;
  }
  for(const op of ["Fm3m","Im3m","P4n","F d 3 m"]){
    const s="The space group "+op+" was determined.";
    for(const stroke of [false,true]){
      const l=run(s,0,{},stroke);
      assert.equal(l.text,s.replace(/\d/,"$&\u0305"));
      assert.equal(l.accentRects.length,1);
      const m=T.maskFormulas(l.text);
      assert.equal(m.input,"The space group ⟦ZFM0⟧ was determined.");
      assert.equal(m.finish(m.input),l.text);
    }
    assert.equal(run(s,1).text,s);
    assert.equal(run(s,0,{tableCell:true}).text,s);
  }
  for(const s of ["The batch label Fm3m","The space group was C3H","The space group label Fm7m"])
    assert.equal(run(s).text,s);
});

test("A printed underline must sit under a raised prose citation, not a power or a table edge",()=>{
  const text="Test.<sup>12</sup> More";
  const glyphBoxes=Array.from("Test.12More",(c,i)=>i===5||i===6?
    [c,65+3*(i-5),17,68+3*(i-5),23]:[c,40+5*i,20,45+5*i,29]);
  function check(extra={},rect=[65,22.3,71,22.8]){
    const l={...line(text),rect:[40,17,93,29],glyphBoxes,...extra};
    for(let i=0;i<2;i++)ctx.FulltextReading.inlineAccents([l],[["?",...rect]]);
    assert.equal(l.text,extra.text||text);
    return l.ruleRects?.length||0;
  }
  assert.equal(check(),1);
  for(const extra of [{text:text.replace(".","")},{text:text.replace("12","13")},{identifier:true},{tableCell:true},
    {glyphBoxes:glyphBoxes.map(g=>g[0]==="2"?["2",68,20,71,29]:g)}])assert.equal(check(extra),0);
  for(const rect of [[65,28,71,28.4],[65,22.3,78,22.8],[65,20,71,20.3]])assert.equal(check({},rect),0);
});

test("Subscripting a primed symbol with a suffix needs an actual stroke spanning the lowered gap",()=>{
  const text="Peak f<sub>ε</sub>″ <sub>min</sub> rises";
  const prefix=Array.from("Peakf",(c,i)=>[c,40+5*i,20,45+5*i,30]);
  const sub=[["ε",65,23.6,70,30.6],["′",70,23,72,28],["′",72,23,74,28]];
  const tail=Array.from("min",(c,i)=>[c,77+4*i,23.6,81+4*i,30.6]);
  const end=Array.from("rises",(c,i)=>[c,93+5*i,20,98+5*i,30]);
  const glyphBoxes=[...prefix,...sub,...tail,...end];
  const stroke=[74.9,28.6,77,.35];
  const run=(patch={},rules=[stroke])=>{
    const l={...line(text),rect:[40,20,119,31],glyphBoxes,...patch};
    for(let i=0;i<2;i++)ctx.FulltextReading.inlineAccents([l],[],rules);
    return l;
  };
  const a=run();
  assert.equal(a.text,"Peak f<sub>ε″_min</sub> rises");
  assert.equal(a.ruleRects.length,1);
  const m=T.maskFormulas(a.text);
  assert.equal(m.input,"Peak ⟦ZFM0⟧ rises");
  assert.equal(m.finish(m.input),a.text);
  for(const p of [{identifier:true},{tableCell:true},{rotation:90},{equation:true},
    {glyphBoxes:glyphBoxes.map(g=>g[0]==="m"?["m",77,20,81,30]:g)},
    {glyphBoxes:[...glyphBoxes.slice(0,-1)]}])assert.equal(run(p).text,text);
  for(const rules of [[],[stroke,stroke],[[74.9,30.95,77,.35]],[[73,28.6,77,.35]],[[74.9,28.6,81,.35]]])
    assert.equal(run({},rules).text,text);
});

test("A prime in the printed layer must match the exact superscript stroke count",()=>{
  const source="O’Brien reported V<sub>Cu</sub><sup>’’</sup> at 80 °C";
  assert.equal(T.printedPlain(source),"O’Brien reported VCu′′ at 80 °C");
  assert.equal(T.printedPlain("CO<sub>'</sub> and D<sup>4'</sup>"),"CO' and D4'");
  const test=marks=>Array.from(missingLayer([{boxRect:[4,0,400,23],text:source}],
    [{text:"O’Brien reported V",x:8,y:12,width:80,height:10},
     {text:"Cu",x:88,y:14,width:9,height:7},
     {text:marks,x:88,y:8,width:5,height:7},
     {text:" at 80 °C",x:98,y:12,width:39,height:10}]));
  assert.deepEqual(test("′′"),[]);
  assert.deepEqual(test("″"),[]);
  for(const marks of ["","′","‴"])assert.deepEqual(test(marks),[0]);
});

test("A repeated centred byline needs matching institutions and nearby postal addresses",()=>{
  function pair(person="Hana Tanaka"){
    return ["P. Young and K. Kang","Institute of Physics, Eastern University,","Hiroshima 739-8524, Japan",
      person,"Department of Materials, New University, Kyoto 602-8566, Japan"].map((text,i)=>{
      const w=[150,240,150,92,350][i];
      return {...line(text,[148,162,173,197,211][i],w,300-w/2),size:i===0||i===3?10:9,identifier:i!==3};
    });
  }
  const valid=rows=>ctx.FulltextReading.repeatedByline(rows,3,800);
  assert.ok(valid(pair()));
  assert.ok(valid(pair("Ming-Yu Chen")));
  assert.ok(!valid(pair("Experimental Results")));
  for(const [i,value]of [[0,{identifier:false}],[3,{rect:[144,197,236,206]}],[3,{equation:true}],
     [3,{size:9}],[3,{tableCell:true}],[4,{text:"Our study included 2016 participants."}],
     [1,{text:"Earlier work was confirmed."}],[2,{text:"Part of this work"}]]){
    const rows=pair();Object.assign(rows[i],value);assert.ok(!valid(rows));
  }
  const sample=pair();
  L.markPublicationIdentifiers(sample,800);
  assert.ok(sample[3].identifier);
});

test("A publisher logo must be supported by the issue, its host or a DOI on the next line",()=>{
  const small=(text,y,x=55,w=180)=>({...line(text,y,w,x),size:8});
  const logo={...line("SocietyOnline",75,110,90),size:16};
  const upper=small("NANOSCIENCE",30);
  const lines=[upper,small("Nanoscience 52 (2013) 230104 (5pp)",40),
    small("Available online at www.societyonline.org",60),logo,
    small("DOI 10.0000/issue-123",110),small("XYZ Press",120),
    small("Physica X 238 (2008) 120–128",140),small("J. Appl. Sci. 67, 1501–1512 (1998)",150),
    small("https://doi.org/10.0000/jas.1512",161),small("PACS: 75.50.Kj; 84.40. −x",370)];
  L.markPublicationIdentifiers(lines,800);
  for(const i of [0,1,3,5,6,7,9])assert.ok(lines[i].identifier,lines[i].text);
  const unrelated=[small("NANOSCIENCE",30),{...logo,identifier:false},small("XYZ Press",123),
    small("PACS: we studied the coefficients in 75.50.Kj",372),small("Journal of State 13 (1998) 11–19",500)];
  L.markPublicationIdentifiers(unrelated,800);
  for(const l of unrelated)assert.ok(!l.identifier,l.text);
});

test("A grant split across three lines needs both funding prose and a complete grant number",()=>{
  const grant=(last="Research Foundation (XY20251).")=>[
    line("This work was supported by the National",42,232),
    {...line("Education Commission and Science Development",54,234),identifier:true},
    line(last,66,232)
  ];
  for(const patch of [{},{rotation:90},{text:"Department of Chemistry, State College"}]){
    const rows=grant();
    Object.assign(rows[1],patch);
    L.markPublicationIdentifiers(rows,790);
    assert.equal(!!rows[1].identifier,!!Object.keys(patch).length);
  }
  const rows=grant("Department of Science, City University.");
  L.markPublicationIdentifiers(rows,790);
  assert.ok(rows[1].identifier);
});

test("Only contiguous funding sentences can reclaim several consecutive address-like lines",()=>{
  for(const option of ["valid","notes","address","nogrant","gap","mail"]){
    const rows=[line(option==="notes"?"Notes":"Acknowledgements",20),
      line("This work was funded by the Science Foundation",40,224),
      line(option==="nogrant"?"and by the":"(Award AB202503) and the",52,225),
      {...line("Department of Chemistry, City University",64,220),identifier:true},
      {...line("and the National Research Center.",76,212),identifier:true}];
    if(option==="address")rows[3].text="Corresponding author, University";
    if(option==="mail")rows[4].text="author@example.org.";
    if(option==="gap")rows[4].rect[1]+=30;
    L.markPublicationIdentifiers(rows,790);
    for(const i of [3,4])assert.equal(!!rows[i].identifier,option!=="valid",option);
  }
  assert.equal(T.chemicalDash("project 107-2221-E-011-","MY3."),true);
  assert.equal(T.chemicalDash("normal sub-","section"),false);
});

test("A double prime split by a lowered digit still requires the same reference index in both rows",()=>{
  const text="Changes |ε″−ε″<sub>275K</sub>|/ε″<sub>275K</sub> were compared.";
  const raised="|εʹʹ−εʹ2ʹ75K|",lower="εʹ2ʹ75K";
  const glyphs=(s,x,y)=>Array.from(s,(c,i)=>[c,x+3*i,y,x+3*i+3,y+5]);
  const check=(b=lower,term=text)=>{
    const l={...line(term),rect:[21,20,180,35],inlineStack:true,
      glyphBoxes:[...glyphs(raised,62,21),...glyphs(b,71,28)]};
    const ink={marks:[["frac",62,26.8,62+raised.length*3,27.1]]};
    ctx.FulltextReading.inlineFractions([l],ink,true);
    return l.ruleRects?.length||0;
  };
  assert.equal(check(),1);
  assert.equal(check(lower.replace("7","8")),0);
  assert.equal(check(lower.replace("ʹ","")),0);
  assert.equal(check(lower,text.replace("ε″","ε′")),0);
  assert.equal(check(lower,text.replace(/K/g,"A")),0);
});

function testRaster(paint=()=>false){
  const copies=[],fills=[];
  return {canvas:{width:800,height:440},copies,fills,
    drawImage(...args){copies.push(args);},
    fillRect(...args){fills.push([this.fillStyle,...args]);},
    getImageData(left,top,width,height){
      const data=new Uint8ClampedArray(width*height*4).fill(255);
      for(let j=0;j<height;j++)for(let i=0;i<width;i++){
        const pixel=paint(left+i,top+j);
        if(pixel)data.set(pixel,(j*width+i)*4);
      }
      return {data};
    }};
}

test("the same byte can be a ratio, equality, or ordinary digit in three embedded fonts",()=>{
  const g=(fontName,w)=>L._test.legacyGlyph({c:"5",fontName,rect:[20,10,20+w,20],fontSize:10}).c;
  assert.equal(L.publisherMark("AdvP3F0CD3",53,.552,"5"),"∶");
  assert.equal(L.publisherMark("AdvP3F0CD3",53,.833,"5"),undefined);
  assert.equal(L.publisherMark("AdvP3F0CD3",54,.552,"5"),undefined);
  assert.equal(g("ABCDEF+AaabcdAdvP3F0CD3",5.52),"∶");
  assert.equal(g("ABCDEF+AdvP414BFB",8.33),"=");
  assert.equal(g("Sans",5.52),"5");
  for(const expr of ["3.5∶1∶100","w<sub>C</sub> = 8∶3∶100","7∶2"]){
    const mask=T.maskFormulas("Our ratio was "+expr+" before mixing.");
    assert.equal(mask.input,"Our ratio was ⟦ZFM0⟧ before mixing.");
    assert.equal(mask.restore("⟦ZFM0⟧","⟦ZFM0⟧"),expr);
  }
  assert.equal(T.maskFormulas("At 8:30:00.").input,"At 8:30:00.");
});

test("the complete base and bracket exponent travel together without swallowing a citation",()=>{
  for(const s of ["D<sub>cr</sub> = πS[J/Ka<sub>0</sub>]<sup>1/2</sup>",
        "x = a[b/c]<sup>2</sup>","z = 2a[H/(J+K)]<sup>−1/2</sup>"]){
    const mask=T.maskFormulas("A value of "+s+" was measured [30].");
    assert.equal(mask.input,"A value of ⟦ZFM0⟧ was measured [30].",s);
    assert.equal(mask.restore("⟦ZFM0⟧","⟦ZFM0⟧"),s);
  }
  for(const bad of ["[30]","[2–4]","[3/5]","[a//b]","[a/(b]","[a/(b)]<sup>1/0</sup>","[before/after]"]){
    const text="The expression x = a"+bad+(bad.endsWith(">")?"":"<sup>1/2</sup>")+" was used.";
    assert.ok(T.maskFormulas(text).input.includes("["),bad);
  }
});

test("a validated formula list and all matching ratio terms use a single reversible mask",()=>{
  const examples=[
    "HNO<sub>3</sub>: H<sub>2</sub>SO<sub>4</sub> = 1∶3",
    "HNO₃: H₂SO₄ = 1∶3","Na: K: Li = 20:70:10","Fe: Co = 2.5:1",
    "w<sub>A(or</sub> <sub>B)</sub>:w<sub>C</sub>:w<sub>D</sub> = 8∶3∶100",
  ];
  for(const s of examples){
    const mask=T.maskFormulas("We mixed ("+s+", v/v) before testing.");
    assert.equal(mask.input,"We mixed (⟦ZFM0⟧, v/v) before testing.",s);
    assert.equal(mask.restore("⟦ZFM0⟧","⟦ZFM0⟧"),s);
  }
  for(const s of ["Time: Start = 8:30:00","Fe: Co: Ni = 30:40","Foo: Na = 1:2",
      "Fe: Co = 1:2:3","Table 12: Analysis = 1:10","The time was 8:30:00."])
    assert.equal(T.maskFormulas(s).input,s);
});

test("a hanging numbered sequence after a page continuation survives missing layout boxes",()=>{
  const parts=["The previous section reported a reduction of","approximately 13.6 vol.%.",
    "4. Scattering was visible around the center","of the second coupon after polishing.",
    "5. Surface texture provided additional contrast","in the thin film at room temperature."];
  function runs(change=()=>{}) {
    const ls=parts.map((s,i)=>line(s,90+11*i,i===2||i===4?251:234,i===2||i===4?32:49));
    change(ls);
    return Array.from(L.groupsForPage(ls,581,810,new Set(),[]),g=>g.text);
  }
  const grouped=runs();
  assert.match(grouped[0],/vol\.%\.$/u);
  assert.ok(grouped.some(t=>t.startsWith("4. Scattering")));
  assert.ok(grouped.some(t=>t.startsWith("5. Surface")));
  const one={role:"text",score:.81,rect:[30,80,291,172]};
  assert.deepEqual(runs(a=>a.forEach(l=>{l.ai=one;})),grouped);
  for(const f of [a=>a[4].text="7. A separate observation.",a=>a[4].rect[0]+=11,
    a=>a[3].rect[0]-=12,a=>a[1].text="at a level of",a=>a[2].text="4.6 mg in the envelope."]){
    assert.ok(!runs(f).some(t=>t.startsWith("4. Scattering")),String(f));
  }
});
test("matching lines in a dash list stay separate while one minus and wrapped prose stay whole",()=>{
  const group=(a,b)=>L.groupsForPage([line(a,50,223,31),line(b,61,223,31)],540,760,new Set(),[]);
  for(const mark of ["-","–","•"]){
    const a=mark+" alloy powder – expansion index A = 23,";
    const b=mark+" oxide coating – expansion index B = 18.";
    assert.deepEqual(Array.from(group(a,b),r=>r.text),[a,b]);
  }
  assert.equal(group("The coefficient at this temperature is","- 1.24 times the earlier value.").length,1);
  assert.equal(group("- hot pressed alloy samples with strength of","100 MPa at ambient conditions.").length,1);
});
test("a one-row grid in an image retains its multi-level labels but not the figure legend",()=>{
  function grid(edit=()=>{}){
    const cells=[20,65,95,125,155,185],marks=[];
    for(const y of [40,55,70])for(const x of y===40?[20,65,185]:cells)
      marks.push(["?",x,y,x+.4,y+14.6]);
    for(const [i,x]of cells.slice(1).entries())marks.push(["?",cells[i]+.4,84.2,x,84.6]);
    const values={...line("1.5 2.5 3.5 4.5",73,108,71),
      glyphBoxes:cells.slice(1,-1).map((x,i)=>[String(i+1),x+8,73,x+11,82])};
    const lines=[line("Alloy",48,28,23),line("Concentrations (wt.%)",42,80,79),
      line("Ni Co Al O",58,107,72),line("S7",73,14,26),values];
    const caption=line("Fig. 4. Results of the analysis.",92,166,21);
    const adjacent=line("The other column remains legible.",55,162,310);
    edit(lines,marks,values);
    ctx.FulltextReading.ruledLists([...lines,caption,adjacent],540,{marks});
    assert.ok(!caption.ruledCell && !adjacent.ruledCell);
    return lines.filter(l=>l.ruledCell).length;
  }
  assert.equal(grid(),5);
  assert.equal(grid((l,m)=>m.pop()),0);
  assert.equal(grid((l,m)=>{m[3][1]+=8;m[3][3]+=8;}),0);
  assert.equal(grid((l,m,v)=>v.glyphBoxes.splice(2)),0);
  assert.equal(grid((l,m,v)=>v.glyphBoxes.forEach(g=>{g[1]=72;g[3]=74;})),0);
  assert.equal(grid((l,m,v)=>v.ocr=true),0);
  assert.equal(grid(l=>l[1].text="Table 2. An illustrated procedure"),0);
});

test("a multi-level header is corroborated by its own partial rule and two aligned numeric rows",()=>{
  function inspect(top,change=()=>{}){
    const cap=line("TABLE I. Experimental data.",22,220,30);
    const head=line("Sample composition (wt.%)",46,128,146);
    const stub=line("Phase",top?46:65,39,53);
    const rows=[["Co","Cr","Fe"],["12","23","65"],["5","58","37"]].map((labels,i)=>
      labels.map((s,j)=>line(s,65+i*15,16,142+j*60)));
    const rule=[110,top?42:58,310];
    const sample={cap,head,stub,rows,rule};
    change(sample);
    const lines=[...(top?[]:[cap]),head,...(sample.stub?[stub]:[]),...rows.flat()];
    ctx.FulltextReading.ruledLists(lines,500,top?{marks:[["?",rule[0],rule[1],rule[2],rule[1]+.4]]}:{rules:[rule]});
    assert.ok(!cap.ruledCell);
    return !!head.ruledCell;
  }
  for(const top of [false,true]){
    assert.ok(inspect(top));
    for(const fn of [v=>v.stub=null, v=>v.rows.pop(),v=>v.rows[0].pop(),
        v=>v.rule[2]+=35,v=>v.head.text="Table II. Results",v=>v.head.text="The samples changed.",
        v=>v.rows[1].forEach(k=>k.text="Al"),v=>v.rows[2].forEach(k=>{k.rect[0]+=21;k.rect[2]+=21;}),
        v=>v.head.ocr=true,v=>v.head.rotation=90,v=>v.head.ruledCaption=true,
        v=>v.head.identifier=true,v=>v.head.equation=true]){
      assert.equal(inspect(top,fn),false,String(fn));
    }
  }
});

test("Both physical fraction rules are removed after a prime ratio was linearized before stack joining",()=>{
  const row=(x,c,n,top)=>[[c,x+1,top,x+3,top+4],
    ...Array.from({length:n},(_,i)=>["’",x+3+i,top-.4,x+4+i,top+2.2])];
  const frac=(x,c)=>[["(",x-3,23,x,30],...row(x,c,2,21),...row(x+.5,c,1,28),[")",x+6,23,x+9,30]];
  const sample={...line("Loss terms (ε″/ε′) and (μ″/μ′) are related.",20,167),rect:[40,20,207,33],
    glyphBoxes:[...frac(54,"ε"),...frac(91,"μ")]};
  const ink={marks:[["frac",54,26,60,26.34],["frac",91,26,97,26.34],["frac",132,26,187,26.34]]};
  const run=(extra={},marks=ink)=>{
    const l={...sample,...extra};
    const dest=testRaster(),paper=testRaster((x,y)=>y===65&&[15,15,15,255]);
    L._test.finishDecorations(dest,paper,2.5,[l],marks);
    return dest.fills;
  };
  for(const stack of [false,true]){
    const fills=run({inlineStack:stack});
    assert.equal(fills.length,2);
    for(const [i,[,x,y,w,h]] of fills.entries()){
      const [,left,t,right,b]=ink.marks[i];
      assert.ok(x<=left*2.5 && x+w>=right*2.5 && y<=t*2.5 && y+h>=b*2.5);
      assert.ok(w<=18 && h<=4);
    }
  }
  assert.equal(run({text:sample.text.replace("μ″","μ′")}).length,1);
  assert.equal(run({text:sample.text.replace("μ″","ε″").replace("ε′","ε″")}).length,0);
  assert.equal(run({text:"Losses (ε′ and μ′) were measured."}).length,0);
  assert.equal(run({glyphBoxes:sample.glyphBoxes.slice(0,3)}).length,0);
  assert.equal(run({glyphBoxes:sample.glyphBoxes.filter(g=>g[0]!==")")}).length,0);
  assert.equal(run({},{}).length,0);
  for(const f of [{equation:true},{tableCell:true},{identifier:true},{rotation:90},{ocr:true}])
    assert.equal(run(f).length,0);
});

test("A detached accent requires a single, centred difference from the vector-only image",()=>{
  const m=[50,32,56,10],ink=[55,55,55,255];
  function copies(paint,back){
    const dest=testRaster(paint),paper=testRaster(back);
    L._test.clearDetachedBar(dest,paper,2.5,m);
    for(const [image,x,y,w,h,X,Y,W,H] of dest.copies){
      assert.equal(image,paper.canvas);assert.deepEqual([x,y,w,h],[X,Y,W,H]);
      assert.ok(y>60&&y+h<72&&h<=5);
    }
    return dest.copies.length;
  }
  const short=(x,y)=>x>=126&&x<=138&&y===65&&ink;
  assert.equal(copies(short),1);
  assert.equal(copies(short,short),0);
  assert.equal(copies((x,y)=>x<132&&y===65&&ink),0);
  assert.equal(copies((x,y)=>x>=126&&x<=138&&y>=64&&y<70&&ink),0);
  assert.equal(copies((x,y)=>x>=126&&x<=138&&(y===63||y===67)&&ink),0);
  assert.equal(copies(()=>false),0);
});

test("Repainting the last overlapping text rectangle must leave both matched rules cleared",()=>{
  const paper=testRaster((x,y)=> y===64 ? [40,40,40,255] : [244,242,239,255]);
  const lines=[{...line("One"),ruleRects:[[57,25.6,68,25.95]]},
    {...line("Two"),accentRects:[[81,26,86,26.3]]},line("Plain table edge")];
  const dest=testRaster();
  L._test.finishDecorations(dest,paper,2.5,lines,null);
  assert.equal(dest.fills.length,2);
  for(const [i,[color,x,y,w,h]] of dest.fills.entries()){
    assert.equal(color,"rgb(244,242,239)");
    const [l,t,r,b]=i?lines[1].accentRects[0]:lines[0].ruleRects[0];
    assert.ok(x<=l*2.5 && y<=t*2.5 && x+w>=r*2.5 && y+h>=b*2.5);
    assert.ok(w<(r-l)*2.5+4&&h<6);
  }
});

test("Visual review checks an isolated operator independently, with no automatic erase on ambiguous ink",()=>{
  const detect=V._test.residualRules;
  const l={...line("The ratio ε″/ε′ is close to unity.",20,118),rect:[40,20,158,33],
    glyphBoxes:[["ε",60,20,66,25],["ε",60,28,66,33]]};
  const paper=testRaster((x,y)=>x>=145&&x<170&&y===66&&[71,121,180,255]);
  const hits=detect(l,paper,2.5);
  assert.equal(hits.length,1);
  assert.deepEqual(Array.from(hits[0]),[58,26.4,68,26.8]);
  assert.equal(detect(l,testRaster(),2.5).length,0);
  const thick=testRaster((x,y)=>x>=145&&x<170&&y>=63&&y<70&&[8,8,8,255]);
  assert.equal(detect(l,thick,2.5).length,0);
  const faint=testRaster((x,y)=>x>=145&&x<170&&y===66&&[0,0,0,55]);
  assert.equal(detect(l,faint,2.5).length,0);
  for(const e of [{identifier:true},{rotation:90},{tableCell:true},{equation:true},{ocr:true},
     {text:"The figure is plotted here."},{glyphBoxes:[["x",119,19,124,27]]}])
    assert.ok(!detect({...l,...e},paper,2.5)?.length);
  const quality={},flags=[],editor={layout(...a){flags.push(a);}};
  const audit=V.begin([],{},quality,editor,"zh-CN");
  audit.background(3,[block(l),block(l),{...block(l),imprint:true}],paper,2.5);
  assert.equal(quality.verification.inkLines,1);
  assert.equal(quality.verification.flags,1);
  assert.deepEqual(flags[0].slice(0,3),[4,1,"residual"]);
  assert.ok(flags[0][3].includes("58 pt"));
  assert.equal(paper.fills.length+paper.copies.length,0);
  audit.background(4,[block(l)],{...paper,getImageData(){throw Error("read denied");}},2.5);
  assert.deepEqual(flags[1].slice(0,3),[5,1,"inkUnread"]);
});

test("technical prose can reclaim a connector echoed by a provider without altering the variables",()=>{
  const edit=(s,t,custom=[])=>ctx.FulltextScholarly.edit(s,t,{custom:new Map(custom)}).text;
  assert.equal(edit("between α- and β-phases","αand β相之间"),"α和β相之间");
  assert.equal(edit("between α- and β-phases","αand β相之间",[["and","与"]]),"α与β相之间");
  assert.equal(edit("between α- and β-phases","αand δ相之间"),"αand δ相之间");
  assert.equal(edit("from γ′-to the γ-phase","从γ′-to被置换至γ相。"),"从γ′相被置换至γ相。");
  assert.equal(edit("The γ′-to specimen.","从γ′-to被置换至γ相。"),"从γ′-to被置换至γ相。");
  assert.equal(edit("at the high-ε′ end","在high-ε′端"),"在高ε′端");
  assert.equal(edit("at the low-ε″ end","在high-ε′端"),"在high-ε′端");
  const atom="<sup>18</sup>O<sub>2</sub>";
  assert.equal(edit("Use "+atom+"-enriched oxygen.","采用"+atom+"enriched氧气。"),"采用富含"+atom+"的氧气。");
  assert.equal(edit("Use oxygen.","采用"+atom+"enriched氧气。"),"采用"+atom+"enriched氧气。");
  assert.equal(edit("at the high-ε′ end","高介电常数一侧"),"高介电常数一侧");
});

test("only a matching source construction licenses smoothing duplicated Chinese wording",()=>{
  const edit=(s,t,custom=[])=>ctx.FulltextScholarly.edit(s,t,{custom:new Map(custom)}).text;
  assert.equal(edit("ARTICLE INFO","文章信息摘要"),"文章信息");
  assert.equal(edit("Article info and abstract","文章信息摘要"),"文章信息摘要");
  assert.equal(edit("article info","文章信息摘要",[["article info","文献信息"]]),"文献信息");
  assert.equal(edit("In this study the effect was investigated.","本研究研究了这一效应。"),"本文研究了这一效应。");
  assert.equal(edit("We studied methods.","本研究研究了研究方法。"),"本研究研究了研究方法。");
  assert.equal(edit("by martensitic transformation","通过马氏体转变转变为α相。"),"经马氏体转变形成α相。");
  assert.equal(edit("alloy design of Ni-base superalloys","镍基高温合金合金设计"),"镍基高温合金的设计");
  assert.equal(edit("Materials research on repeated layers.","研究研究方法。"),"研究研究方法。");
});

test("only a verified duplicate comma may disappear below a numbered display",()=>{
  const a=block(line("According to the equation,<sup>7</sup>",50));
  const b=block(line(", it follows that the force increases.",95));
  a.box=a.rect;b.box=b.rect;
  function flag(last,src=b,first="根据方程，<sup>7</sup>"){
    const layout={blocks:[a,src],displayBands:[{number:"(2)",eqRect:[75,67,145,89]}]},q={};
    const v=V.begin([{layout}],{},q,null,"zh-CN");
    v.placement(0,["根据方程，<sup>7</sup>","，可知力增大。"],{replacements:[
      {block:a,placed:{text:first}},{block:src,placed:{text:last}}]});
    return q.verification.flags;
  }
  assert.equal(flag("可知力增大。"),0);
  assert.ok(flag("可知力大。"));
  assert.ok(flag("可知力增大。",{...b,text:"the force increases."}));
  assert.ok(flag("可知力增大。",b,"根据方程，<sup>8</sup>"));
});

test("a full stop restored above a display must be conserved by both actual placements",()=>{
  const a={text:"The change"},b={text:"was found. Next sample."};
  function flags(first,second){
    const layout={blocks:[a,b],displayBands:[{physicalLatex:"(A+B=C)"}]},q={};
    const v=V.begin([{layout}],{},q,null,"zh-CN");
    v.placement(0,["发现了变化","。后续试样。"],{replacements:[
      {block:a,placed:{text:first}},{block:b,placed:{text:second}}]});
    return q.verification.flags;
  }
  assert.equal(flags("发现了变化。","后续试样。"),0);
  assert.ok(flags("发现了变化","后续试样。"));
  assert.ok(flags("发现了变化。","。后续试样。"));
  assert.ok(flags("发现了变。","后续试样。"));
  assert.ok(flags("发现了变化。","后续。"));
});

test("a phase former is not a temporal contrast between two experimental samples",()=>{
  const edit=(s,t,custom=[])=>ctx.FulltextScholarly.edit(s,t,{custom:new Map(custom)}).text;
  const s="The γ′ former elements raise the solvus temperature.";
  const t="γ′前一种元素提高了固溶温度。";
  assert.equal(edit(s,t),"γ′相形成元素提高了固溶温度。");
  assert.equal(edit(s,t,[["γ′ former elements","γ′相形成组元"]]),"γ′相形成组元提高了固溶温度。");
  assert.equal(edit("The former elements in the γ′ sample were measured.",t),t);
  assert.equal(edit("The γ former elements are present.",t),t);
  assert.equal(edit(s,"γ′形成元素提高了固溶温度。"),"γ′形成元素提高了固溶温度。");
});

test("an unusual printed bond glyph raises a source warning without inferring a different bond",()=>{
  const check=notation=>{
    const src="Samples with a polymer unit "+notation+" were studied.";
    const groups=[{text:src,owner:0,parts:[{number:0,block:{text:src}}]}];
    const meta=ctx.FulltextEditorial._test.documentMeta({owned:[groups],groups},{},[]).describe(groups[0]);
    return ctx.FulltextProof.inspect(src,"研究了含该聚合物单元的样品。",meta).includes("source");
  };
  assert.ok(check("SiNH(CHåCH<sub>2</sub>)"));
  assert.ok(check("SiNH(CHa\u030aCH<sub>2</sub>)"));
  for(const s of ["SiNH(CH=CH<sub>2</sub>)","5 Å","chår","Ångström","NHC–NHC"])assert.ok(!check(s),s);
});

test("a printed I conflicting with repeated Cl is marked in chemical contexts and never silently replaced",()=>{
  const inspect=(src,other)=>{
    const groups=[src,...other].map(text=>({text,owner:0,parts:[{number:0,block:{text}}]}));
    const meta=ctx.FulltextEditorial._test.documentMeta({owned:[groups],groups},{},[]).describe(groups[0]);
    return ctx.FulltextProof.inspect(src,"试样通过了腐蚀测试。",meta).includes("source");
  };
  const refs=["In HCl the reaction is rapid.","In the other test HCl was used."];
  assert.ok(inspect("The test was performed in HCI acid solution.",refs));
  assert.ok(!inspect("The test was performed in HCI acid solution.",refs.slice(1)));
  assert.ok(!inspect("The human-computer interaction (HCI) solution is shown.",refs));
  assert.ok(!inspect("The corrosion test used NaCI solution.",refs));
  const draft="在HCI酸溶液中进行了试验。";
  assert.equal(ctx.FulltextScholarly.edit("The test was performed in HCI acid solution.",draft).text,draft);
});
test("chloride correction needs repeated independent solution evidence and keeps the exact source spelling in review",async()=>{
  const evidence=["A NaCl and HCl solution was used for corrosion testing.",
    "These two acid media contained 3% NaCl and 5% HCl.",
    "The corrosion rate in HCl was higher than in NaCl."];
  async function trial(a,b,refs=evidence,glossary=[]){
    const groups=[a,...refs].map(text=>({text,owner:0,parts:[{number:0,index:0,block:block(line(text))}]}));
    const ed=ctx.FulltextEditorial.begin({owned:[[groups[0]]],groups},{langto:"zh-CN"},{},{mode:"local",glossary});
    const [text]=await ed.page(1,[a],[b],[{keep:false}],{check(){}});
    ed.finish();
    return {text,first:ctx.FulltextEditorial.ui.history()[0].items[0]};
  }
  const a="Tests were repeated in HCI acid solution.",b="在HCI酸溶液中重复测试。";
  const r=await trial(a,b);
  assert.equal(r.text,b.replace("HCI","HCl"));
  assert.ok(r.first.issues.length);
  assert.match(r.first.source,/HCI/);
  assert.match(r.first.status,/HCl/);
  assert.equal((await trial("The corrosion tests used NaCI, HCl and a dilute acid.","在NaCI、HCl和稀酸中进行腐蚀试验。")).text,
    "在NaCl、HCl和稀酸中进行腐蚀试验。");
  for(const refs of [evidence.slice(1),Array(4).fill(evidence[0]),[...evidence,"The human-computer interaction (HCI) model."]])
    assert.equal((await trial(a,b,refs)).text,b);
  assert.equal((await trial(a,b,evidence,[["HCI","自定义"]])).text,b);
  for(const value of ["编号HCI-1的溶液。","HCI界面。","溶液HCI<sub>2</sub>。","另见https://example.org/HCI溶液。"])
    assert.equal((await trial(a,value)).text,value);
});

test("scheme references use the caption namespace even when Figure 1 is also present",()=>{
  const {edit,dictionary}=ctx.FulltextScholarly;
  const doc=dictionary([{text:"Scheme 1. Reaction sequence."},{text:"Fig. 1. Spectra."}]);
  assert.equal(edit("As shown in Scheme 1.","如图1所示。",doc).text,"如图式1所示。");
  assert.equal(edit("Scheme 1. Reaction sequence.","方案1. 反应步骤。",doc).text,"图式1. 反应步骤。");
  assert.equal(edit("As shown in Scheme 1.","Scheme 1所示。",doc).text,"图式1所示。");
  assert.equal(edit("As shown in Scheme 1.","图1所示。",dictionary([])).text,"图1所示。");
  assert.equal(edit("Scheme 1 and Fig. 1.","方案1和图1。",doc).text,"图式1和图1。");
  assert.equal(edit("Scheme 1 and Fig. 1.","图1和图1。",doc).text,"图1和图1。");
  assert.equal(edit("Scheme 1.","如图11所示。",doc).text,"如图11所示。");
  assert.equal(edit("Scheme 1.","方案1。",dictionary([{text:"Scheme 1. Reaction."}],[["Scheme","方案"]])).text,"方案1。");
});

test("indices on each side of a closing bracket are checked against independent baselines",()=>{
  const check=V._test.checkScripts;
  for(const [l,r]of [["(",")"],["（","）"]]){
    const src="含Fe<sub>3</sub>"+l+"PO4"+r+"<sub>2</sub>。";
    const glyphs=[placed("含Fe",0,23,10,18),placed("3",18,25,7,4),
      placed(l+"PO",22,23,10,15),placed("4",37,25,7,4),placed(r,41,23,10,4),
      placed("2",45,25,7,4),placed("。",49,23,10,10)];
    for(const formula of [src,src.replace("PO4","PO<sub>4</sub>")]){
      const correct=check(formula,glyphs);
      assert.equal(correct.checked,3);
      assert.equal(correct.wrong,0);
      for(const i of [1,3,5]){
        const bad=glyphs.map((s,j)=>j===i?{...s,y:23,height:10}:s);
        assert.equal(check(formula,bad).wrong,1);
      }
    }
    assert.equal(T.plain(T.compositionNumbers(src)),T.plain(src));
  }
});

function columnFixture() {
  const lines=[];
  function paragraph(x,y,widths) {
    const body="The particles in the composite were characterized by diffraction.";
    const members=widths.map((w,i)=>line(body,y+i*12,w,x));
    lines.push(...members);
    const right=x+Math.max(...widths),bottom=y+12*members.length-3;
    return {box:[x,y-1,right+.5,bottom+2],rect:[x,y,right,bottom],
      text:members.map(l=>l.text).join(" "),size:10,leading:1.15,lines:members};
  }
  return {width:600,height:800,lines,blocks:[paragraph(40,27,[240,241,170]),
    paragraph(40,92,[206]),paragraph(40,135,[240,240,130])]};
}
test("a detected column margin needs independent rows in two body paragraphs",()=>{
  const f=columnFixture(),block=f.blocks[1];
  const [{box,strip}]=V._test.columnCandidates(f);
  assert.deepEqual(Array.from(box),[40,91,280,103]);
  assert.ok(strip[0]>=block.rect[2] && strip[2]>box[2]);
  assert.ok(!block.printBox);
  for(const change of [
    f=>f.blocks.splice(2,1),
    f=>f.blocks[2].rect[0]+=65,
    f=>f.blocks[1].text="3.2. Synthesis of powdered particles.",
    f=>f.blocks[1].text="Morphology and crystalline structure",
    f=>f.blocks[1].ai={role:"paragraph_title"},
    f=>f.blocks[1].lines[0].tableCell=true,
    f=>f.blocks[1].lines[0].ocr=true,
    f=>f.blocks[1].rotation=90,
    f=>f.blocks[1].box[2]-=5,
    f=>f.blocks[1].leadStyle={role:"caption"},
    f=>f.lines.push(line("x",95,3,258)),
    f=>f.figureLabels=[{rect:[253,96,264,98]}],
    f=>f.regions=[{role:"image",rect:[255,95,274,103]}],
    f=>f.equationRegions=[{role:"formula",rect:[251,90,274,99]}],
    f=>f.refLines=[line("11",96,6,252)]
  ]){
    const layout=columnFixture();change(layout);
    assert.equal(V._test.columnCandidates(layout).length,0,String(change));
  }
});
test("a white strip extends only the printable target, never the ink or the source link box",async()=>{
  for(const mode of ["white","rule","transparent","failed"]){
    const layout=columnFixture(),block=layout.blocks[1],before=structuredClone(block);
    const canvas={getContext(){return {getImageData(x,y,w,h){
      const data=new Uint8ClampedArray(w*h*4).fill(255);
      if(mode==="rule")data[17]=60;
      if(mode==="transparent")data[19]=0;
      return {data};
    }}}};
    layout.win={document:{createElement:()=>canvas},Object};
    layout.page={getViewport:()=>({}),render(params){
      assert.equal(params.annotationMode,0);
      if(mode==="failed")throw new Error("unreadable");
      return {promise:Promise.resolve(),cancel(){}};
    }};
    await V.columnSpace(layout,()=>{});
    assert.equal(block.printBox?.[2],mode==="white"?280:undefined,mode);
    const {printBox,...source}=block;
    assert.deepEqual(source,before);
    assert.equal(canvas.width,0);
    assert.equal(canvas.height,0);
  }
});
test("strict comparisons bind variable operands but leave samples, elements and prose alone",()=>{
  for(const s of ["x < y","x>y","0.05 < p < 1","x ≪ y","n ≫ 2","r<sub>0</sub><r","α<β"]){
    const text="We found "+s+" for this material.";
    const m=T.maskFormulas(text);
    assert.equal(T.isEquation(s),true,s);
    assert.equal(T.isEquation(text),false,s);
    assert.equal(m.input,"We found ⟦ZFM0⟧ for this material.",s);
    assert.equal(m.finish(m.input),text,s);
  }
  for(const s of ["Fe>Co","A > B","FCC < BCC","in < out","values < 10 wt%","x >> y","x >"]){
    assert.equal(T.isEquation(s),false,s);
    assert.equal(T.maskFormulas(s).input,s,s);
  }
});
test("explicit Unicode letters and signs keep the side and run of every index",()=>{
  for(const [s,expected] of [["μᵣ","μ<sub>r</sub>"],["e⁻ᵏᵗ","e<sup>−kt</sup>"],
      ["αₙ₊₁","α<sub>n+1</sub>"],["Kᵦ²","K<sub>β</sub><sup>2</sup>"],
      ["μᵣ′","μ<sub>r</sub>′"],["xᵀy","x<sup>T</sup>y"],["CO₂","CO<sub>2</sub>"]]){
    assert.equal(T.explicitIndices(s),expected);
    assert.equal(T.explicitIndices(expected),expected);
    for(const c of Array.from(s).filter(c=>c!==c.normalize("NFKC") && c!=="′"))
      assert.equal(T.scriptKind(c,.7,.2),"");
  }
  assert.equal(T.explicitIndices("10 nm · 45 ℃; Å, Å, x′, λ"),"10 nm · 45 ℃; Å, Å, x′, λ");
});
test("a signed unit exponent belongs to its complete measurement before and after transport",()=>{
  for(const q of ["2–10 MJ m⁻³","3.5 × 10<sup>−5</sup> mol L<sup>−1</sup>",
       "5.0 mg mL<sup>−1</sup>","0.1 μmol L⁻¹","300 MJ/m³","100 mA h g⁻¹"]){
    const source="We used "+q+" for comparison.";
    const m=T.maskFormulas(source);
    assert.equal(m.input,"We used ⟦ZFM0⟧ for comparison.",q);
    assert.equal(m.finish(m.input),source,q);
  }
  assert.equal(T.maskFormulas("L is the length of the specimen.").input,"L is the length of the specimen.");
});

test("a source without word spaces keeps the flow unit separate from each full gas or precursor",()=>{
  const gases=["N<sub>2</sub>","H<sub>2</sub>","C<sub>2</sub>H<sub>5</sub>OH","CO₂"];
  for(const [i,gas] of gases.entries()){
    const rate=["0.1 L/min","0.3 L/min","0.05 L/min","200 sccm"][i];
    const m=T.maskFormulas("We used "+rate+gas+" for treatment.");
    assert.equal(m.input,"We used "+rate+" ⟦ZFM0⟧ for treatment.");
    assert.equal(m.finish(m.input),"We used "+rate+" "+gas+" for treatment.");
    const parts=T.formulaParts(rate+" "+gas);
    assert.deepEqual(Array.from(parts.filter(p=>p.math),p=>p.text),[rate,gas]);
  }
  const literal="For this term, 3 L/minimum was printed.";
  assert.equal(T.maskFormulas(literal).input,literal);
});
test("numeric uncertainty, scale and complete units are a single reversible fact",()=>{
  for(const expr of ["(15.7 ± 1.2) × 10⁻³ mol L⁻¹","（15.7 ± 1.2） × 10<sup>−3</sup> mol L<sup>−1</sup>",
      "(0.2 ± 0.1) J/g","(6.60 ±0.70) × 10<sup>−2</sup>"]){
    const m=T.maskFormulas("A value of "+expr+" was found.");
    assert.equal(m.input,"A value of ⟦ZFM0⟧ was found.",expr);
    assert.equal(m.restore(m.input,"测得⟦ZFM0⟧。"),"测得"+expr+"。",expr);
    assert.equal(m.restore(m.input,"测得15.7。"),null);
  }
});

test("bare bounds travel with their scalar, without swallowing a following duration or an intermediate interval",()=>{
  const source="After <100 1 h cycles the value is ≥8, between 6.87 and 8 or in the range ≤6.87.";
  const mask=T.maskFormulas(source);
  assert.equal(mask.input,"After ⟦ZFM0⟧ 1 h cycles the value is ⟦ZFM1⟧, between 6.87 and 8 or in the range ⟦ZFM2⟧.");
  assert.equal(mask.restore(mask.input,mask.input),source);
  assert.equal(mask.restore(mask.input,"经过⟦ZFM0⟧次循环，数值为8或⟦ZFM2⟧。"),null);
  const list=mask.pieces(mask.input);
  assert.equal(T.faithfulFallback(list,"经过<100次循环，数值≥8、介于6.87和8之间或≤6.87。"),true);
  for(const bad of ["经过100次循环，数值≥8或≤6.87。","经过<1000次循环，数值≥8或≤6.87。",
    "经过<100次循环，数值≥8或≥6.87。","经过<100次循环，数值≥8.1或≤6.87。"]){
    assert.equal(T.faithfulFallback(list,bad),false,bad);
  }
});

test("the terms in a parenthesized verbal sum can translate independently of the printed sign",()=>{
  for(const sign of ["+","−"]){
    const p=T.maskFormulas("The change (initial mass "+sign+" final mass) was measured.");
    assert.equal(p.input,"The change (initial mass ⟦ZFM0⟧ final mass) was measured.");
    assert.equal(p.restore(p.input,"测得变化（初始质量⟦ZFM0⟧最终质量）。"),"测得变化（初始质量"+sign+"最终质量）。");
    assert.equal(T.faithfulFallback(p.pieces(p.input),"测得变化（初始质量减去最终质量）。"),false);
  }
  for(const s of ["The sequence is A > B > C.","The sample was cooled to <10,000 K.",
    "The alloy has <111> and <100> directions.","The comparison is <1.0e-5 or 1.20.",
    "The plant is (high-pressure and high-temperature).","The test was done at 1 ∼ 2 GHz."])
    assert.equal(T.maskFormulas(s).input,s,s);
});

test("an explicit ratio threshold and its inverse survive separate placeholders",()=>{
  const s="The Y:S ratios are <1, Hf:C ratios >1 except for the last alloy (i.e., Y:S > 1).";
  const m=T.maskFormulas(s);
  assert.equal(m.input,"The Y:S ratios are ⟦ZFM0⟧, Hf:C ratios ⟦ZFM1⟧ except for the last alloy (i.e., ⟦ZFM2⟧).");
  const x="Y:S比值⟦ZFM0⟧，Hf:C比值⟦ZFM1⟧，最后一种合金（即⟦ZFM2⟧）除外。";
  assert.equal(m.restore(m.input,x),"Y:S比值<1，Hf:C比值>1，最后一种合金（即Y:S > 1）除外。");
  assert.equal(m.restore(m.input,x.replace("⟦ZFM0⟧","⟦ZFM1⟧")),null);
});

test("only a unique full measurement can restore a missing comparison in a translated sentence",()=>{
  const fix=V._test.restoreRelations;
  const cases=[
    ["The first channel was below 5 nm, the next one ≥10 nm.","第一组小于5 nm，第二组更宽（10 nm）。","第一组小于5 nm，第二组更宽（≥10 nm）。"],
    ["At >25 000 h and at 3500 h.","第二组为3500 h，第一组寿命为25 000 h。","第二组为3500 h，第一组寿命超过25 000 h。"],
    ["At <100 ppm and 100 ppma.","含量为100 ppma，另一个为100 ppm。","含量为100 ppma，另一个小于100 ppm。"],
    ["Ni (γ<sub>SFE</sub> ∼150 mJ m <sup>−2</sup>) and Cu ∼80 mJ m<sup>−2</sup>.",
      "纯Ni（γ<sub>SFE</sub> 150 mJ m<sup>−2</sup>），铜约为∼80 mJ m<sup>−2</sup>。",
      "纯Ni（γ<sub>SFE</sub> ∼150 mJ m<sup>−2</sup>），铜约为80 mJ m<sup>−2</sup>。"],
    ["Coupons were ∼15 mm across, ∼300 –500 ppma.","直径为15 mm，含量（300–500 ppma）。","直径约为15 mm，含量（∼300–500 ppma）。"],
    ["After >600 μm and 125 μm.","延伸600 μm，另一处仅为125 μm。","延伸超过600 μm，另一处仅为125 μm。"],
    ["A dose of ∼10 at.% oxygen.","含量为10 at.%。","含量约为10 at.%。"],
    ["Y (<100 ppm) in addition to 500 ppm Hf and ∼50 ppm Zr.",
      "含500 ppm Hf和50 ppm Zr，钇为100 ppm。","含500 ppm Hf和约50 ppm Zr，钇小于100 ppm。"]
  ];
  for(const [s,t,u]of cases){
    assert.equal(fix(s,t),u,s);
    assert.equal(fix(s,u),u,"repeat "+s);
  }
});

test("relations cannot guess through duplicate values, HTML, qualifiers, ranges, changed units or signs",()=>{
  const fix=V._test.restoreRelations;
  for(const [s,t] of [
    ["R<sub>1</sub>10 nm","长度为10 nm。"],["The energy is 20 ∼ 30 eV.","第二个值为30 eV。"],
    ["The second was <10 nm and the first was 10 nm.","宽度为10 nm。"],
    ["The size is >10 nm.","首次为10 nm，第二次为10 nm。"],
    ["Time >9000 h.","寿命为9000 h以上。"],["Time >9000 h.","寿命不超过9000 h。"],
    ["The thickness <10 nm.","厚度低于10 nm。"],["At ≥10 nm.","厚度为≤10 nm。"],
    ["At ≥10 nm.","厚度至少为10 nm。"],["Added <100 ppm.","含量为100 ppma。"],
    ["Added <100 ppma.","含量为100 ppm。"],["At ∼20 μm and ∼1 μm.","尺寸分别约为20 μm和1 μm。"],
    ["At ≤5 g/cm<sup>2</sup>.","质量为5 g/cm<sup>3</sup>。"],
    ["At ∼10 nm.","宽度为110 nm。"],["At >9000 h.","At 9000 h."],
    ["The length >10 mm.","原始数值为−10 mm。"],["At >50 ppm.","另一种为150 ppm。"],
    ["<span title='dose ∼50 ppm Zr'>test</span>","剂量为50 ppm Zr。"],
    ["Samples with Y (<100 ppm) and ∼50 ppm Zr.","钇含量低于100 ppm，另一组为50 ppm Hf。"]
  ])assert.equal(fix(s,t),t,s+" "+t);
});

test("a variable-only alloy and a long catalogue cannot break or slow the review pass",()=>{
  const fix=V._test.restoreRelations;
  const draft="Fe-xAl-yCr和Fe15Al-2Ti合金的比较。";
  assert.equal(fix("The Fe-xAl-yCr and Fe-15Al-2Ti alloys were compared.",draft),
    "Fe-xAl-yCr和Fe-15Al-2Ti合金的比较。");
  const rows=Array.from({length:90},(_,i)=>"Fe-"+(i+1)+"Al-2Ti").join(", ");
  const crowded="测量了"+rows.replace("Fe-15Al","Fe15Al")+"合金。";
  assert.equal(fix("The "+rows+" alloys.",crowded),crowded);
});
test("one printed alloy dash survives a lost separator or a balanced variable subtraction",()=>{
  const fix=V._test.restoreRelations;
  for(const [source,draft,expected] of [
    ["Mn-(8-y)Ti-7Mo-yX","Mn-(8-y)Ti-7MoyX","Mn-(8-y)Ti-7Mo-yX"],
    ["Mn-8Ti-(7-y)Mo-yX","Mn-8Ti-(7y)Mo-yX","Mn-8Ti-(7-y)Mo-yX"],
    ["Ni-12Al-(15−z)Mo-zX","Ni-12Al-（15z）Mo-zX","Ni-12Al-（15−z）Mo-zX"],
    ["Ni–13.2Cr–4W–5Ti","Ni–13.2Cr4W–5Ti","Ni–13.2Cr–4W–5Ti"]
  ]){
    const a="The "+source+" alloy was measured.",b="检验了"+draft+"合金。";
    assert.equal(fix(a,b),"检验了"+expected+"合金。");
    assert.equal(fix(a,fix(a,b)),fix(a,b));
  }
  const src="We tested Ni-12.5Cr-9Mo specimens. Ni-12.5Cr-9Mo samples were also prepared.";
  const out="测试Ni-12.5Cr-9Mo样品。制备Ni12.5Cr-9Mo材料。";
  assert.equal(fix(src,out),out.replace("Ni12","Ni-12"));
});

test("alloy repair declines competing spellings, identifiers, operators and incomplete evidence",()=>{
  const fix=V._test.restoreRelations;
  for(const [a,b] of [
    ["Fe–Al","FeAl"],["Fe-3d","Fe3d"],["A-3B-4C","A3B-4C"],["Ni-12Cr-9Zz","Ni12Cr-9Zz"],
    ["Ni-12Cr-9Mo","Ni12Cr9Mo"],["Ni-12Cr-9Mo","Ni12Cr-8Mo"],["Ni-12Cr-9Mo","Ni+12Cr-9Mo"],
    ["Ni-12Cr-9Mo","Ni<sub>12</sub>Cr-9Mo"],["Ni-12Cr-9Mo","Ni12Cr-9Mo@C"],
    ["Ni-12Cr-9Mo=0","Ni12Cr-9Mo=0"],["Ni-12Cr-9Mo","Ni12Cr-9Mo + x"],
    ["Ni-12Cr-9Mo and Ni12Cr-9Mo","Ni12Cr-9Mo、Ni12Cr-9Mo"],
    ["Ni-12Cr-9Mo and Ni12Cr9Mo","Ni12Cr-9Mo、Ni12Cr9Mo"],
    ["Ni-12Cr-9Mo and Ni-12Cr-9Mo","Ni12Cr-9Mo"],["Ni-12Cr-9Mo","Ni12Cr-9Mo、Ni12Cr-9Mo"],
    ["Ni-12Cr-9Mo and Ni-10Al-3Cu","Ni12Cr-9Mo、Ni10Al-3Cu"],
    ["Mn-8Ti-(7-y)Mo-xX","Mn-8Ti-(7y)Mo-xX"],["Ni-12Al-(10-x)Ti","Ni-12Al-(10x)Ti"],
    ["Mn-8Ti-(7-y)Mo-yX","Mn-8Ti-(7+y)Mo-yX"],["Mn-8Ti-(7-y)Mo-yX","Mn-8Ti-(7x)Mo-yX"]
  ]){
    const out="研究了"+b+"合金。";
    assert.equal(fix("The "+a+" alloy was measured.",out),out,a);
  }
  assert.equal(fix("Solve Ni-12Cr-9Mo.","计算Ni12Cr-9Mo。"),"计算Ni12Cr-9Mo。");
});

test("a complete ordered orbital list can restore one missing peer separator only",()=>{
  const fix=V._test.restoreRelations;
  const source="Fe-3d, Co-3d, and O-2p orbitals.",out="由Fe3d、Co-3d和O-2p轨道贡献。";
  const result=out.replace("Fe3d","Fe-3d");
  assert.equal(fix(source,out),result);
  assert.equal(fix(source,result),result);
  assert.equal(fix("Ce–4f, Ti–3d and N–2p orbitals.","来自Ce–4f、Ti3d及N–2p轨道。"),"来自Ce–4f、Ti–3d及N–2p轨道。");
  for(const [a,b] of [
    ["Fe-3d orbital.","Fe3d轨道。"],["Fe-3d and Co-3d orbitals.","Fe3d和Co-3d轨道。"],
    ["Fe3d states. "+source,out],[source,"Fe3d也用于对照。"+out],
    ["Zn 3d, "+source,out],[source+source,out],[source,out+out],
    [source.replace("Fe-3d","Fe3d"),out],[source.replace("O-2p","O–2p"),out],
    [source,out.replace("Co-3d","Co3d")],[source,out.replace("Fe3d","Fe+3d")],
    [source,out.replace("Fe3d、Co-3d","Co-3d、Fe3d")],[source,out.replace("Fe3d","Fe<sup>3d</sup>")],
    [source,out.replace("O-2p","O-2s")],[source,out.replace("轨道","样品")],
    [source.replace("Fe-3d","Fe-2d"),out.replace("Fe3d","Fe2d")],
    [source.replace("Fe-3d","Zz-3d"),out.replace("Fe3d","Zz3d")],
    ["Ni-8Cr-5Mo alloys. "+source,"Ni8Cr-5Mo合金。"+out]
  ])assert.equal(fix(a,b),b,a);
});

test("alloy additions require identical identities, amounts, multiplicities and literal signs",()=>{
  const fix=V._test.restoreRelations;
  const s="FeCrAl + 0.08% Y was prepared. FeCrAl + 0.08% Y was studied.";
  assert.equal(fix(s,"制备FeCrAl 0.08% Y，研究FeCrAl 0.08% Y。"),"制备FeCrAl + 0.08% Y，研究FeCrAl + 0.08% Y。");
  for(const t of ["制备含0.08% Y的FeCrAl。","制备FeCrAl 0.08% Y。","制备FeCrAl 0.08% Y，研究FeCrAl 0.08% Hf。"])
    assert.equal(fix(s,t),t);
  for(const [a,b]of [
    ["FeNi + 1.0% Cr","制备FeNi 1.0% Cu。"],["FeNi + 1.0% Cr","制备FeNi 1.0 Cr。"],
    ["FeNi + 1.0% Cr and FeNi 1.0% Cr","FeNi 1.0% Cr和FeNi 1.0% Cr。"],
    ["ABCD + 1.0% Cr","制备ABCD 1.0% Cr。"]
  ])assert.equal(fix(a,b),b);
});

test("comparison checking does not upgrade formatting, a negative condition or a verbal limit",()=>{
  const fix=V._test.restoreRelations;
  for(const s of ["<b>10 min</b>","<i>10 min</i>","It was not >10 min.","Never >10 min.",
    "A setting of 5 min∼10 min.","A setting of 5 min ∼ 10 min.","The duration >10 min / day.",
    "Duration >10 min +/- 2 min","Time >10 min (± 0.5 min)","A weight >10 min to 15 min."])
    assert.equal(fix(s,"用时为10 min。"),"用时为10 min。",s);
  const source="Time >10 min.";
  for(const t of ["用时不应为10 min。","用时未曾为10 min。","用时不超过（10 min）。","用时低于：10 min。",
    "上限为10 min。","时间设为10 min。","时间恰为10 min。","加热时间为10 min或更长。",
    "时间约为10 min或以上。","用时为10 min（含）以上。","用时为10 min至15 min。",
    "用时为10 min ± 1 min。","记作10 min。","时间为10 min / day。"])
    assert.equal(fix(source,t),t,t);
  for(const [v,w] of [["10 m s⁻¹","10 ms⁻¹"],["10 m A","10 mA"],["10 m/s","10 m"],["10 MPa","10 mPa"]])
    assert.equal(fix("Result >"+v+".","读数为"+w+"。"),"读数为"+w+"。",v);
});

test("scalar operands may contain grouped digits but never cut off an exponent, range or ratio",()=>{
  for(const v of ["12 345","12,345","0.003"]){
    const source="Y:S > "+v+".",m=T.maskFormulas(source);
    assert.equal(m.input,"⟦ZFM0⟧.");
    assert.equal(m.restore(m.input,m.input),source);
  }
  for(const s of ["Y:S ≥ 1–2.","Y:S<1:10.","Y:S > 1/2.","Y:S > 2.5e−3.","Y:S > 3 × 10⁻³."])
    assert.ok(!/^⟦ZFM\d+⟧[.:/–e ]/u.test(T.maskFormulas(s).input),s);
});

test("a joined ampere and square metre need a reciprocal mass to form one magnetic reading",()=>{
  const measured=["18.3 Am<sup>2</sup>/kg","17 ± 2 Am<sup>2</sup>/kg","26 (±0.2) Am<sup>2</sup>/kg"];
  const encodings=["24（±0.1）Am²/kg","80–90 Am² kg⁻¹","0.19 mAm²/g","2 Am^2/kg","22 Am²·kg⁻¹"];
  for(const v of [...measured,...encodings]){
    const source="The value was "+v+".",m=T.maskFormulas(source);
    assert.equal(m.input,"The value was ⟦ZFM0⟧.",v);
    assert.equal(m.restore(m.input,m.input),source,v);
    assert.deepEqual(Array.from(T.measurementTerms(source),p=>p[0]),[v],v);
  }
  for(const other of ["8 Am","8 Am²","8 Am<sup>2</sup>O","8 Am<sup>3+</sup>/kg",
                      "8 Am²/kgf","8 Am² kg","8 Am<sub>2</sub>O<sub>3</sub>","8 Am²/K"]){
    const src="We found "+other+".";
    assert.ok(!Array.from(T.measurementTerms(src)).length,other);
    assert.ok(T.maskFormulas(src).input.includes("8 "),other);
  }
  const multi="At 25 K the moment was 18 (±0.5) Am²/kg, including an error estimate.";
  const view=T.maskFormulas(multi);
  assert.ok(view.pieces(view.input).some(p=>p.math && p.text==="18 (±0.5) Am²/kg"));
  assert.equal(view.restore(view.input,view.input.replace("⟦ZFM0⟧","")),null);
});

test("repeated compound units and unbroken numerals cannot trigger an ambiguous scan",()=>{
  for(const s of ["10 A/m","2.0 kA/m","4 A m<sup>−1</sup>","19.3 mJ m<sup>−2</sup>"]){
    const words=Array.from(T.measurementTerms("The field was >"+s+"."),m=>m[0]);
    assert.deepEqual(words,[s]);
  }
  const malformed="the field is <10 "+"A/m/".repeat(28)+"A/mmx";
  assert.equal(Array.from(T.measurementTerms(malformed)).length,0);
  const number="9".repeat(7000);
  assert.equal(T.maskFormulas(number).input,number);
  const phrase="For this mode x·sin θ and z/cos β have separate coefficients.";
  const mask=T.maskFormulas(phrase);
  assert.equal(mask.restore(mask.input,mask.input),phrase);
});


test("one higher-precision alloy index is reviewable with two independent source witnesses",()=>{
  const alloy="Al<sub>42.5</sub>Mg<sub>22.5</sub>Ni<sub>20</sub>Zn<sub>15</sub>";
  const unusual=alloy.replace("42.5","42.57");
  const a=extrema("We examined "+alloy+" alloy.",0),b=extrema("The "+alloy+" film.",1);
  const c=extrema(unusual+" was cast.",3,6);
  const groups=[a,b,c],source=JSON.stringify(groups),flow={groups,owned:[[a],[b],[],[c]]};
  const q={},editor=ctx.FulltextEditorial.begin(flow,{langto:"zh-CN"},q,{mode:"local"});
  V.begin([],flow,q,editor,"zh-CN");
  editor.finish();
  assert.equal(q.verification.flags,1);
  const note=ctx.FulltextEditorial.ui.history()[0].items[0];
  assert.equal(note.role,"原文数值核对");
  assert.match(note.source,/第 1 页 Al 42\.5 \/ 第 4 页 Al 42\.57/u);
  assert.equal(note.page,4);
  assert.equal(note.block,7);
  assert.equal(note.edits.length,0);
  assert.equal(JSON.stringify(groups),source);
  assert.equal(V._test.compositionConflicts(groups,true)[0].line.text,"p. 1 Al 42.5 / p. 4 Al 42.57");
});
test("composition review ignores series, rounding, coincident copies and ambiguous match locations",()=>{
  const alloy="Al<sub>42.5</sub>Mg<sub>22.5</sub>Ni<sub>20</sub>Zn<sub>15</sub>";
  const variant=alloy.replace("42.5","42.52");
  const a=extrema(alloy,0),b=extrema(alloy,1),c=extrema(variant,2);
  const quiet=(...groups)=>assert.equal(V._test.compositionConflicts(groups,false).length,0);
  quiet(a,c);quiet(a,a,c);quiet(a,extrema(alloy,0,3),c);quiet(a,b,c,extrema(variant,3));
  for(const n of ["42.50","42.2","42.62","42.512","42.52x"])
    quiet(a,b,extrema(alloy.replace("42.5",n),2));
  for(const [needle,value] of [["Al","Xx"],["Mg","Al"],["20","19"],["Zn",""],["<sub>15","<sub>0"]])
    quiet(...[alloy,alloy,variant].map((s,i)=>extrema(s.replace(needle,value),i)));
  for(const n of ["-B","C<sub>1</sub>","<sup>+</sup>","+"])
    quiet(a,b,extrema(variant+n,2));
  for(const key of ["ocr","rotation","tableCell","equation"]){
    const v=extrema(variant,2);
    v.parts[0].block.lines[0][key]=true;
    quiet(a,b,v);
  }
});

function extrema(text,number,index=0) {
  return {text,owner:number,parts:[{number,index,block:block(line(text))}]};
}
test("a short discretionary dash at an equation break is reviewable without replacing a printed symbol",()=>{
  function report(above,below,flags={}){
    const first={...line(above,20,235),dehyphenate:true,...flags};
    const second=line(below,32,213);
    const part=block(first,second),g={text:part.text,parts:[{number:2,index:0,block:part}]};
    const flow={groups:[g],owned:[[],[],[g]]},q={};
    const before=JSON.stringify(flow);
    const editor=ctx.FulltextEditorial.begin(flow,{langto:"zh-CN"},q,{mode:"local"});
    V.begin([],flow,q,editor,"zh-CN");
    editor.finish();
    assert.equal(JSON.stringify(flow),before);
    return q.verification.flags;
  }
  const head="The change is ΔH<sub>x</sub> = -",tail="H<sub>max</sub> − ΔH<sub>min</sub>.";
  assert.equal(report(head,tail),1);
  const item=ctx.FulltextEditorial.ui.history()[0].items[0];
  assert.match(item.issues[0],/行末短横/);
  assert.match(item.source,/ΔHx = - ↵ Hmax − ΔHmin/);
  assert.equal(item.page,3);
  assert.deepEqual([...item.edits],[]);
  for(const [a,b,f] of [[head,tail,{dehyphenate:false}],[head,tail,{tableCell:true}],
      ["The data were pro-",tail],[head,"10 dB was measured."],
      ["The number S = −",tail],[head,tail,{equation:true}]])
    assert.equal(report(a,b,f),0);
});

test("a sign disagreement in two source extrema is reported with both locations and leaves both statements intact",()=>{
  const a=extrema("The maximum reflection loss was −17.29 dB at 12.45 GHz for a thickness of 4 mm.",0);
  const b=extrema("The peak value of reﬂection loss reaches 17.29 dB at 12.45 GHz for 4 mm.",2,4);
  const groups=[a,b],quality={},flow={owned:[[a],[],[b]],groups};
  const before=JSON.stringify(groups),editor=ctx.FulltextEditorial.begin(flow,{langto:"zh-CN"},quality,{mode:"local"});
  V.begin([],flow,quality,editor,"zh-CN");
  editor.finish();
  assert.equal(JSON.stringify(groups),before);
  assert.equal(quality.verification.flags,1);
  const item=ctx.FulltextEditorial.ui.history()[0].items[0];
  assert.equal(item.role,"原文数值核对");
  assert.equal(item.page,3);
  assert.equal(item.block,5);
  assert.match(item.source,/第 1 页 −17\.29 dB \/ 第 3 页 17\.29 dB/u);
  assert.equal(item.edits.length,0);
  assert.match(item.issues[0],/正负号/u);
  const notes=V._test.signConflicts([a,b],true);
  assert.equal(notes[0].line.text,"p. 1 −17.29 dB / p. 3 17.29 dB");
  const fallback={};
  V.begin([],flow,fallback,null,"en");
  assert.deepEqual(Array.from(fallback.layoutReview),[3]);
});

test("an extrema review requires a common condition, compatible units and one independent printed line per value",()=>{
  const a=extrema("The maximum reflection loss was -17.29 dB at 12.45 GHz for a thickness of 4 mm.",0);
  const b="The maximum reflection loss was 17.29 dB at 12.45 GHz for a thickness of 4 mm.";
  const find=(s,...others)=>V._test.signConflicts([a,extrema(s,0,2),...others],false);
  assert.equal(find(b).length,1);
  for(const [term,repl] of [
    ["17.29","−17.29"],["17.29","− 17.29"],["17.29","17.28"],["12.45","−12.45"],["dB","GHz"],["maximum","minimum"],
    ["reflection","absorption"],["12.45","14.45"],["4 mm","2 mm"],
    ["17.29 dB","17.29 dB to 19 dB"],["was","changed by"],["was","ranged from"],
    [" at 12.45 GHz for a thickness of 4 mm",""],[" at 12.45 GHz"," at −12.45 GHz for another sample at 7 mm"],
    [" at 12.45 GHz",". A thickness of 4 mm was used"]
  ]) assert.equal(find(b.replace(term,repl)).length,0,repl);
  assert.equal(find(b,extrema(b,1)).length,0);
  for(const extra of [{text:b.replace("17.29","117.29")},{text:a.text},{text:"17.29"},{tableCell:true},{equation:true}]){
    const other=extrema(b,1);
    Object.assign(other.parts[0].block.lines[0],extra);
    assert.equal(V._test.signConflicts([a,other]).length,0);
  }
});

function indexFixture(outcome="",index="2"){
  const a=audit(),logs=[],sheets=[],closed=[];
  const boxes=[{...box("测得CO<sub>"+index+"</sub>含量。"),boxRect:[20,20,200,60],
      styledSpans:[{start:0,end:2,linkKey:"a"}]},
    {text:"这些样品的磁导率均有提高。",boxRect:[20,60,200,95],
      style:"position:absolute;top:60pt;font-size:10pt;line-height:1.4;"}];
  const first=[placed("测得CO",20,60.8,10,40),placed(index,60,62.6,7.2,4),placed("含量。",64,60.8,10,30),
    placed("这些样品的磁导率",27,70.4,10,80),placed("均有提高。",20,84.4,10,50)];
  const trial=first.map((q,i)=>({...q,y:q.y+(i>=3?1:0)}));
  const layers=[first,trial];
  const canvas={getContext:()=>({getImageData:()=>({data:canvas.data})})};
  const win={Object,document:{createElement:()=>canvas},pdfjsLib:{getDocument:config=>{
    const n=config.data[0];
    return {destroy:async()=>closed.push(n),promise:Promise.resolve({numPages:1,getPage:async()=>({
      view:[0,0,612,792],getTextContent:async()=>({items:layers[n].map(q=>({
        transform:[10,0,0,10,q.x,792-q.y],str:q.text,width:q.width,height:q.height}))}),
      getViewport:v=>v,render({transform:[s,,,,tx,ty]}){
        sheets.push(n);
        if(outcome==="noCanvas")throw Error("no local image");
        const w=canvas.width,h=canvas.height,p=canvas.data=new Uint8ClampedArray(4*w*h).fill(255);
        const dot=(x,y)=>p.fill(0,4*(y*w+x),4*(y*w+x)+3);
        const x=Math.round(s*61+tx),y=Math.round(s*62.6+ty);
        for(let j=-7;j<=7;j++){
          if(n && outcome==="emptyTrial")continue;
          if((n!==0 && outcome!=="stillTouching" || outcome==="clear") && j>=0 && j<4)continue;
          dot(x+(outcome==="offset" && j>0?7:0),y+j);
        }
        if(outcome==="line")dot(x,Math.round(72.9*s+ty));
        return {promise:Promise.resolve()};
      }
    })})};
  }}};
  const render=async out=>{
    const id=logs.length;logs.push(out);
    return {pdf:id?"new":"old",bytes:new Uint8Array([id])};
  };
  function links(pdf){
    if(pdf==="new" && outcome==="missing")return new Map();
    const x=pdf==="new" && outcome==="link"?25:20;
    return new Map([["a",[[x,49,36,58]]]]);
  }
  return {...a,boxes,first,trial,logs,sheets,closed,print:(check=()=>{})=>a.v.print(0,boxes,win,render,check,links)};
}
test("Two adjacent paragraphs can separate a touching final subscript while leaving all other ink fixed",async()=>{
  for(const index of ["2","x","β"]){
    const f=indexFixture("",index);
    assert.equal(await f.print(),"new");
    assert.deepEqual(f.sheets,[0,1]);assert.deepEqual(f.closed,[0,1]);
    assert.equal(f.logs.length,2);assert.equal(f.logs[1][0],f.boxes[0]);
    assert.equal(f.logs[1][1].style,f.boxes[1].style.replace("top:60pt","top:61pt"));
    assert.equal(f.logs[1][1].text,f.boxes[1].text);assert.equal(f.logs[1][1].boxRect,f.boxes[1].boxRect);
    assert.equal(f.quality.verification.clearances,1);assert.equal(f.quality.verification.flags,0);
  }
});
test("An index near another paragraph needs facing ink and room for all rows",async()=>{
  for(const name of ["clear","offset","line","noCanvas"]){
    const f=indexFixture(name);
    assert.equal(await f.print(),"old",name);assert.equal(f.logs.length,1,name);
    assert.equal(f.quality.verification.flags,0);
  }
});
test("No second print after a nonmatching, occupied, styled, shifted or unowned seam",()=>{
  const edits=[
    f=>f.boxes[0].text="测得CO2含量。",f=>f.boxes[0].text="测得CO<sup>2</sup>含量。",
    f=>f.boxes[0].text="测得CO<sub>2</sub>结果。",f=>f.first[1].text="3",f=>f.first[1].height=10,
    f=>f.first[1].y=60.8,f=>f.first[3].y=72,f=>f.first[3].x=90,
    f=>f.first[4].y=92,f=>f.first[4].y=80,f=>f.boxes[1].boxRect[0]=40,
    f=>f.boxes[1].style+="transform:rotate(90deg);",f=>f.boxes[1].leadStyle={role:"caption"},
    f=>f.boxes[1].styledSpans=[{linkKey:"q"}],f=>f.boxes[1].rawHTML="<math/>",
    f=>f.boxes[1].link={id:"cite"},f=>f.boxes[1].anchor="url",
    f=>f.first.push(placed("额外行",33,91,9,27)),
    f=>f.boxes.push({rawHTML:"<math/>",boxRect:[165,88,180,96]})
  ];
  for(const edit of edits){
    const f=indexFixture();edit(f);
    assert.equal(V._test.indexClearance(f.boxes,f.first),undefined,String(edit));
  }
  const f=indexFixture(),rect=[25,70,126,89];
  for(const layout of [{blocks:[{rect,link:"figure"}]},{blocks:[{rect,lines:[{anchor:"row"}]}]},
      {figureLabels:[{rect}]},{displayBands:[{fullRect:rect}]},{refLines:[{rect}]}])
    assert.equal(V._test.indexClearance(f.boxes,f.first,layout),undefined);
  const plan=V._test.indexClearance(f.boxes,f.first);
  assert.equal(plan.sameLinks("a","b",()=>new Map([["a",[rect]]])),false);
  assert.equal(plan.sameLinks("a","b",()=>new Map()),false);
});
test("Ambiguous trial ink, missing links and any drift outside the translated paragraph keep the original print",async()=>{
  for(const name of ["stillTouching","missing","link","emptyTrial"]){
    const f=indexFixture(name);
    assert.equal(await f.print(),"old",name);assert.equal(f.logs.length,2,name);
  }
  for(const edit of [r=>r[0].y+=.1,r=>r[1].height-=.1,r=>r[2].width+=.1,r=>r[3].x-=1,
    r=>r[4].y+=.25,r=>r[3].text+="，",r=>r.splice(2,1),r=>r.push(placed("补",26,90,10,10))]){
    const f=indexFixture();edit(f.trial);
    assert.equal(await f.print(),"old",String(edit));assert.equal(f.logs.length,2);
  }
  const f=indexFixture();
  await assert.rejects(f.print(()=>{if(f.logs.length>1)throw Error("cancel trial");}),/cancel trial/);
  assert.equal(f.logs.length,2);
});

function printedEndingCase(after="repaired"){
  const f=printFixture(["broken",after]),first=f.boxes[0];
  const before="多次重复实验后样品电阻明显降",afterWord="（图3a）。",right="低"+afterWord;
  first.text=before+right;
  first.style+="--zb-words:4;--formula-wrap:nowrap;";
  first.leadStyle=T.placementHint(null,first.style);
  const other=f.pages.ok[1];
  const pair=(a,b,left=140,end=60,y=40)=>[placed(a,20,29,10,left),placed(b,20,y,10,end),other];
  f.pages.broken=pair(before,right);
  f.pages.repaired=pair(before+"低",afterWord,150,50);
  f.pages.short=pair(before+"低",afterWord,150,30);
  f.pages.small=pair(before+"低",afterWord,143,50);
  f.pages.overflow=pair(before+"低",afterWord,150,220);
  f.pages.displaced=pair(before+"低",afterWord,150,50,41);
  f.pages.mark=pair(before+"低","（图3a）！",150,50);
  f.pages.reworded=pair(before+"低","（图5a）。",150,50);
  f.pages.partial=pair(before+"低（图","3a）。",180,40);
  return {...f,first};
}
test("A split seen only in the actual printed ending can use a safe break before a figure label",async()=>{
  const f=printedEndingCase();
  const spans=[{start:f.first.text.indexOf("3"),end:f.first.text.indexOf("3")+2,linkKey:"figure"}];
  f.first.styledSpans=spans;
  assert.equal(await f.print(undefined,()=>new Map([["figure",[[39,31,50,41]]]])),"page1");
  const [a,b]=f.logs[1];
  assert.equal(a.style,f.first.style+"--zb-seam:1;");
  assert.equal(a.leadStyle.wrapPlan.seam,1);
  assert.equal(a.styledSpans,spans);
  assert.equal(a.text,f.first.text);
  assert.equal(a.boxRect,f.first.boxRect);
  assert.equal(b,f.boxes[1]);
  assert.equal(f.logs.length,2);
  assert.equal(f.records.length,0);
});
test("A cosmetic line break cannot hide a changed symbol, short tail, shifted row or missing clickable target",async()=>{
  for(const which of ["broken","short","small","overflow","displaced","mark","reworded","partial","error"]){
    const f=printedEndingCase(which);
    assert.equal(await f.print(),"page0",which);
    assert.equal(f.logs.length,2,which);
  }
  const f=printedEndingCase();
  f.first.styledSpans=[{start:0,end:2,linkKey:"bad"}];
  assert.equal(await f.print(undefined,()=>new Map()),"page0");
  assert.equal(f.logs.length,2);
});
test("Keep ordinary endings, locked measurements and previous edits out of optional retries",async()=>{
  for(const edit of [
    f=>{f.first.leadStyle.role="title";},
    f=>{f.first.leadStyle.credits=true;},
    f=>{f.first.style+="--zb-join:2,4;";},
    f=>{f.first.style+="--zb-tail:2;";},
    f=>{f.first.style+="--zb-seam:1;";},
    f=>{f.first.style+="--zb-split:0;";},
    f=>{f.first.style+="transform:rotate(90deg);";},
    f=>{f.pages.broken[0].width+=18;},
    f=>{f.pages.broken[1].width=40;}
  ]){
    const f=printedEndingCase();
    edit(f);
    assert.equal(await f.print(),"page0",String(edit));
    assert.equal(f.logs.length,1,String(edit));
  }
});

test("Compare the actual digit carrying each crystal index sign even when digits repeat",()=>{
  const a="The diffraction experiment resolved several planes",b="including (11\u03040) and {1\u030410}.";
  const good="衍射实验确定了几个晶面，包括（11\u03050）和{1\u030410}。";
  const shifted=good.replace("11\u03050","1\u030510");
  assert.equal(verifyPassage(a,b,good).stats.flags,0);
  const problem=verifyPassage(a,b,shifted);
  assert.equal(problem.printed,shifted);
  assert.equal(problem.stats.flags,1);
  assert.deepEqual(problem.log[0].slice(0,3),[2,3,"notation"]);
  const signature=s=>[...ctx.FulltextProof._test.signature(s).miller];
  assert.deepEqual(signature(good),signature(b));
  assert.notDeepEqual(signature(shifted),signature(good));
  const out=box("衍射晶面(11\u03040)间距");
  const missing=s=>[...missingLayer([out],[placed(s,20,31,10,92)])];
  assert.deepEqual(missing(out.text),[]);
  assert.deepEqual(missing("衍射晶面(110)间距"),[0]);
  assert.deepEqual(missing("衍射晶面(1\u030410)间距"),[0]);
});

test("Local editing recovers unique crystal signs from the source and declines ambiguous replacements",()=>{
  const edit=(src,zh)=>ctx.FulltextScholarly.edit(src,zh).text;
  const a="The diffraction spots of the (2\u030411) plane agree with space group Pm3\u0305m.";
  assert.equal(edit(a,"晶面(211)与空间群Pm3m相符。"),"晶面(2\u030411)与空间群Pm3\u0305m相符。");
  for(const [original,draft]of [
    [a+" A (21\u03041) plane was also measured.","两个晶面分别为(211)和(21\u03041)。"],
    [a+" The (211) plane has a different spacing.","晶面为(211)。"],
    [a,"该样品同时显示(211)和(211)。"],[a,"指定晶面为(21\u03041)。"],
    ["Use the entry (2\u030411) in the table.","应使用表中编号为(211)的条目。"],
    ["Crystal direction [2\u030411].","参阅文献[211]。"]
  ])assert.equal(edit(original,draft),draft);
  const frames="比较[2\u0304 1 1]、〈1\u030410〉、{2\u030411}及空间群Pm3\u0304 m。";
  for(const q of T.barredIndices(frames)){
    assert.equal(frames.slice(q.start,q.end),q.text);
    const cuts=T.protectedCuts(frames);
    for(let j=q.start+1;j<q.end;j++)assert.ok(cuts.has(j));
  }
  assert.equal(T.barredIndices(frames).length,4);
  for(const bad of ["1\u0304 h","(11\u0304)","(12\u03041]","(1234\u03045)","(2\u0304\n11)","Fm3\u0304mX"])
    assert.equal(T.barredIndices(bad).length,0,bad);
});

function citationSpacingCase(){
  const left="介质均匀，测得的介电",right="常数[28]。",tail="重新测量时结果一致。";
  const b=box(left+right+tail);
  b.style+="--zb-words:4;--formula-wrap:nowrap;";
  b.leadStyle=T.placementHint(null,b.style);
  const start=left.length+3;
  b.styledSpans=[{start,end:start+2,linkKey:"c"}];
  const old=[placed(left,20,29,10,135),placed(right+tail,20,40,10,148)];
  const next=[placed(left+right,20,29,10,179),placed(tail,20,40,10,101)];
  return {b,old,next};
}
test("A verified split beside a short citation can use only the preceding full-width comma",()=>{
  const {b,old,next}=citationSpacingCase();
  const fix=V._test.repairMeasurements([b],old,true);
  assert.ok(fix?.improved(next) && fix.sameInk(next));
  const trial=fix.trial[0];
  assert.equal(trial.leadStyle.tightComma,b.text.indexOf("，"));
  assert.equal(trial.text,b.text);
  assert.equal(trial.styledSpans,b.styledSpans);
  assert.equal(trial.style,b.style);
  const html=T.html(trial.text,trial.leadStyle);
  assert.equal(html.replace(/<[^>]+>/gu,""),b.text);
  assert.equal((html.match(/margin-right:-\.28em/g)||[]).length,1);
  assert.doesNotMatch(T.html(b.text,b.leadStyle),/margin-right:-\.28em/);
  assert.equal(fix.improved(old),false);
  assert.equal(fix.improved([{...next[0],width:183},next[1]]),false);
  assert.equal(fix.improved([next[0],{...next[1],text:"改写了原文。"}]),false);
  assert.equal(fix.linked(null,()=>new Map()),false);
  assert.equal(fix.linked(null,()=>new Map([["c",[[175,22,183,30]]]])),true);
});
test("A normal break, ambiguous mapping or linked punctuation vetoes a citation retry",()=>{
  for(const edit of [
    ({b})=>{b.styledSpans=[{start:4,end:5,linkKey:"comma"}];},
    ({b})=>{b.leadStyle.role="caption";},
    ({b})=>{b.leadStyle.wrapPlan.words=1;},
    ({old})=>{old[0].width=153;},
    ({old})=>{old[1].text=old[1].text.replace("28","88");},
    ({b,old})=>{b.text=b.text.replace("介电","部分");old[0].text=old[0].text.replace("介电","部分");},
    ({b,old})=>{b.text=b.text.replace("，",",");old[0].text=old[0].text.replace("，",",");}
  ]){
    const f=citationSpacingCase();edit(f);
    assert.equal(V._test.repairMeasurements([f.b],f.old,true),undefined,String(edit));
  }
});
