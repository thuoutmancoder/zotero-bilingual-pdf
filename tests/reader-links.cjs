const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const PDFLib = require("../src/vendor/pdf-lib.min.js");

function api() {
  const code = ["science","math-document","scientific-spans","text", "comparison", "reader-links"].map(name =>
    fs.readFileSync(path.join(__dirname, "../src", name + ".js"), "utf8")).join("\n");
  const Cu = { waiveXrays: x => x, exportFunction: f => f, cloneInto: x => x };
  return vm.runInThisContext("((Cu,PDFLib)=>{" + code + "\nreturn FulltextReaderLinks;})")(Cu,PDFLib);
}
const { falseCitation, filterPage } = api()._test;
const glyph = (c, x, y=20, size=8, face="Serif", box=[x,y,x+4,y+size]) =>
  ({c, rect:[x,y,x+4,y+size], inlineRect:box, fontSize:size, fontName:face});
const guess = (rect, index=4, text="4. ConclusionsWe observed") =>
  ({type:"citation", position:{pageIndex:8,rects:[rect]}, references:[{index,text}]});
const native = (rect, type="internal-link") =>
  ({type, source:"annotation", position:{pageIndex:8,rects:[rect]},destinationPosition:{pageIndex:9}});

test("original inferred hit areas follow a cropped page through both orders without importing text, URLs or new targets",async()=>{
  const guard=api(),{decode,originalHit}=guard._test;
  const doc=await PDFLib.PDFDocument.create(),page=doc.addPage([600,720]);
  page.setCropBox(20,40,500,660);
  const pairs=[{original:2,translation:1}];
  const source={type:"internal-link",source:"matched",position:{pageIndex:0,rects:[[70,90,84,103]]},
    word:"secret title",url:"https://example.invalid/not-used"};
  const payload=await guard.capture({pdf:{},sourceView:{_processedPageOverlays:{0:[source]}}},[page]);
  assert.ok(payload && !/secret|https|title/.test(payload));
  const key=PDFLib.PDFName.of("ZBPDFOriginalHints");
  guard.write(doc,payload);
  const get=()=>doc.getInfoDict().lookup(key)?.decodeText();
  const at=(i,x,y)=>({...source,position:{pageIndex:i,rects:[[x,y,x+14,y+13]]}});
  const dual=decode(get(),pairs,2);
  assert.equal(originalHit(at(1,70,90),dual),true);
  assert.equal(originalHit(at(1,70,99),dual),false);
  assert.equal(originalHit(at(0,70,99),dual),undefined);
  assert.equal(originalHit({...at(1,8,9),source:"annotation"},dual),undefined);
  for(const side of ["L","R"]){
    guard.layout(doc,side);
    const hints=decode(get(),null,1);
    const x=side==="L"?50:564;
    assert.equal(originalHit(at(0,x,50),hints),true);
    assert.equal(originalHit(at(0,x+10,50),hints),false);
    assert.equal(originalHit(at(0,614-x,50),hints),undefined);
  }
  guard.layout(doc,"D");
  assert.equal(originalHit(at(1,70,90),decode(get(),pairs,2)),true);
  guard.layout(doc,null);
  assert.equal(get(),undefined);
  for(const bad of ["1D[]","1D[[0,0,0,0]]","1D[[0,0,5,1,2]]","1D[","1D[[1,2,3,4,null]]","1D"+"#".repeat(32000)])
    assert.equal(decode(bad,pairs,2),undefined);
});

test("sparse reader scans include pages with no guesses and exclude links introduced by pairing",async()=>{
  const guard=api(),{decode,originalHit}=guard._test;
  const doc=await PDFLib.PDFDocument.create(),pages=[doc.addPage([320,450]),doc.addPage([320,450])];
  const parsed={...native([20,40,90,48],"external-link"),source:"parsed",url:"https://doi.org/10.0000/paper"};
  const at=(pageIndex,r=[20,40,90,48])=>({...parsed,position:{pageIndex,rects:[r]}});
  const payload=await guard.capture({sourceView:{_processedPageOverlays:{1:[at(1)]}}},pages);
  assert.doesNotMatch(payload,/doi|paper/);
  const hints=decode("1L"+payload,null,2);
  assert.equal(originalHit(at(0),hints),false);
  assert.equal(originalHit(at(1),hints),true);
  assert.equal(originalHit(at(1,[20,38.3,90,48]),hints),true);
  assert.equal(originalHit(at(1,[20,34,90,48]),hints),false);
  assert.equal(originalHit(at(1,[20,40,150,48]),hints),false);
  assert.equal(originalHit(at(1,[354,40,424,48]),hints),undefined);
  assert.equal(originalHit({...at(0),source:"annotation"},hints),undefined);
  const page=filterPage({chars:[glyph("x",50)],overlays:[at(0)]},{parsedLinks:[at(0)]},new WeakMap(),null,0,{},hints);
  assert.equal(page.overlays.length,0);
  assert.equal(decode("1L[[0,0,300,400,6,50,10,70,25]]",null,1),undefined);
});

test("rejecting a new reader match reveals the real URL or PDF link, without changing the original scan",()=>{
  const hints={mode:"L",pageData:new Map([[8,[0,0,300,400,3,60,44,200,80]]])};
  const link={...native([7,11,58,20]),source:"matched"};
  const parsed={...native([15,11,50,20],"external-link"),source:"parsed",url:"https://doi.org/10.0000/test"};
  const real=native([7,11,15,20]);
  const old=[link], chars=[glyph("X",10)];
  assert.deepEqual(filterPage({chars,overlays:old},{parsedLinks:[parsed]},new WeakMap(),null,8,{},hints).overlays,[parsed]);
  assert.deepEqual(filterPage({chars,overlays:old},{overlays:[real]},new WeakMap(),null,8,{},hints).overlays,[real]);
  assert.deepEqual(filterPage({chars,overlays:[real,parsed]},null,new WeakMap(),null,8,{},hints).overlays,[real,parsed]);
  assert.deepEqual(old,[link]);
});

test("legacy spread detection requires the paired form geometry and dividing rule",async()=>{
  const {legacySpread}=api()._test;
  const OPS={paintFormXObjectBegin:21,paintFormXObjectEnd:22,transform:10,constructPath:15};
  const ops={fnArray:[10,21,21,22,22,10,21,22,15],
    argsArray:[[1,0,0,1,0,0],null,null,null,null,[1,0,0,1,414,0]]};
  const pdf={numPages:1,getPage:async()=>({view:[0,0,814,590],getOperatorList:async()=>ops})};
  const check=title=>legacySpread({_item:{isPDFAttachment:()=>true,getField:()=>title}},pdf,{pdfjsLib:{OPS}});
  assert.equal(await check("Side by side · Paper"),true);
  assert.equal(await check("Unrelated landscape"),false);
  ops.argsArray[5][4]=411;
  assert.equal(await check("左右并排 · 文献"),false);
  ops.argsArray[5][4]=414;ops.fnArray.pop();
  assert.equal(await check("左右并排 · 文献"),false);
});

test("only inferred DOI self-links within a page pair are removed",()=>{
  const twins=new Map([[8,9],[9,8]]), original=new WeakMap();
  const chars=Array.from("Article data. See DOI:10.1234/test.56",(c,i)=>glyph(c,5+i*4));
  const match={...native([5,18,185,30]),source:"matched"};
  const real=native([93,19,155,29],"external-link");
  const filter=link=>filterPage({chars,overlays:[link]}, {overlays:[real]}, original,twins).overlays;
  assert.deepEqual(filter(match),[real]);
  assert.deepEqual(filter({...match,destinationPosition:{pageIndex:8}}),[real]);
  for(const l of [{...match,source:"annotation"},{...match,type:"external-link"},
    {...match,destinationPosition:{pageIndex:7}},{...match,position:{pageIndex:8,rects:[[5,18,60,30]]}}])
    assert.deepEqual(filter(l),[l]);
  assert.deepEqual(filterPage({chars,overlays:[match]},null,original).overlays,[match]);
});
test("a suppressed footnote DOI can reuse a same-page target on the identifier alone",()=>{
  const twins=new Map([[8,9],[9,8]]), original=new WeakMap();
  const prefix="Details. DOI:",doi="10.1234/t-56";
  const chars=Array.from(prefix+doi+".",(c,i)=>glyph(c,5+i*4));
  const match={...native([5,18,185,30]),source:"matched"};
  const parsed={source:"parsed",type:"external-link",url:"https://doi.org/10.1234%2Ft-56",
    position:{pageIndex:8,rects:[[27,60,90,70]]}};
  const filter=anchor=>filterPage({chars,overlays:[match,anchor]},null,original,twins,8,{}).overlays;
  const [other,restored]=filter(parsed);
  assert.equal(other,parsed);
  assert.equal(restored.url,parsed.url);
  assert.deepEqual(restored.position,{pageIndex:8,rects:[[5+4*prefix.length,20,5+4*(prefix.length+doi.length),28]]});
  for(const url of ["https://doi.org/10.1234%2Ft-560","https://other.example/10.1234/t-56","https://doi.org/%"])
    assert.equal(filter({...parsed,url}).length,1);
  chars.at(-3).rect=[5,7,9,15];
  assert.equal(filter(parsed).length,1);
});
test("legacy reader needs two distinct printed DOIs plus a native resolver before reusing a hidden target",()=>{
  const twins=new Map([[8,9],[9,8]]), doi="10.1234/abc";
  const text=y=>Array.from(doi,(c,i)=>glyph(c,5+i*4,y));
  const guessAt=y=>({...native([4,y,52,y+9]),source:"matched"});
  const target={...native([149,93,196,100],"external-link"),url:"http://dx.doi.org/10.1234/abc"};
  function check(matches,link,hints){
    return filterPage({chars:[...text(20),...text(70)],overlays:[...matches,link]},null,
      new WeakMap(),twins,8,{},hints).overlays;
  }
  const m=[guessAt(20),guessAt(70)];
  const restored=check(m,target);
  assert.equal(restored.length,3);
  assert.equal(restored[0],target);
  assert.ok(restored.slice(1).every(o=>o.source==="parsed" && o.url===target.url));
  assert.deepEqual(check([m[0]],target),[target]);
  assert.deepEqual(check([m[0],m[0]],target),[target]);
  for(const url of ["https://doi.org/10.1234/abc2","http://elsewhere.test/"+doi,"https://doi.org/"+doi+"?redirect=x"])
    assert.equal(check(m,{...target,url}).length,1);
  const hints={mode:"D",pageData:new Map([[8,[0,0,300,400]]])};
  assert.deepEqual(check(m,target,hints),[target]);
});
test("the reader matcher cannot use a chemical subscript as a cross-reference number",()=>{
  const {chemicalLabel}=api()._test;
  for (const text of ["Mg(OH)2","Al(NO3)3","(Fe0.2Ni0.8)95(Al1/3Si2/3)","浓度为Fe1−xCox(x=0.3)"]) {
    assert.ok(chemicalLabel(text),text);
  }
  for (const text of ["(Fig.2)","Table1(a)","Eq.(4)","Figure2(x=0.7)","(Part)4","(ABC)2"])
    assert.equal(chemicalLabel(text),false,text);
  const hints={mode:"L",pageData:new Map([[0,[0,0,150,200]],[2,[0,0,150,200]]])};
  const panels=new Map([[0,0],[2,2]]);
  const chars=Array.from("Mg(OH)2",(c,i)=>glyph(c,184+4*i));
  const match={type:"internal-link",source:"matched",sortIndex:"00000|000000|00000",
    position:{pageIndex:0,rects:[[184,20,212,28]]},destinationPosition:{pageIndex:2,rects:[[188,40,213,48]]}};
  const actual={...match,source:"annotation"};
  const filter=(list,h)=>filterPage({chars,overlays:list},null,new WeakMap(),panels,0,{},h).overlays;
  assert.deepEqual(filter([match,actual],hints),[actual]);
  assert.deepEqual(filter([match],null),[]);
  const existing={mode:"R",pageData:new Map([[0,[0,0,150,200,1,80,80,192,112]]])};
  assert.deepEqual(filter([match],existing),[match]);
});
test("a matched year or instrument cannot bridge languages, genuine figure and equation references stay active",()=>{
  const twins=new Map([[8,9],[9,8],[10,11],[11,10]]);
  function check(text,to=11){
    const chars=Array.from(text,(c,i)=>glyph(c,5+4*i));
    const link={...native([5,20,250,28]),source:"matched",destinationPosition:{pageIndex:to}};
    return filterPage({chars,overlays:[link]},null,new WeakMap(),twins,8,{}).overlays.length;
  }
  for(const label of ["Table2","Fig.8(a)","Equation(4)","Ref.2","图3"]) assert.equal(check(label),1,label);
  assert.equal(check("Instrument7408"),0);
  assert.equal(check("Journal,2025,",10),0);
  assert.equal(check("Project2025",10),1);
});
function fraction(variable="π", n="4") {
  const rect=[30,14,34,28.3];
  const chars=[glyph("=",10,15), glyph(n,30,20,8,"STIX-Regular",rect),glyph(variable,34,20),
    glyph("2",31,14,5),glyph("+",36,13)];
  const link=guess(rect,Number(n),n==="2"?"2.4 mm in length":"4. 结论实验表明");
  return {chars,link};
}

test("a raised numerator followed by a Greek variable remains math even over another digit",()=>{
  for (const [variable,n] of [["π","4"],["μ","4"],["π","2"],["ε","9"]]) {
    const {chars,link}=fraction(variable,n);
    assert.equal(falseCitation(link,chars),true);
    link.references[0].text="["+n+"] C. Example et al., 2022";
    assert.equal(falseCitation(link,chars),true);
    // Same rect, but only the lower row's digit is a possible candidate.
    link.references[0].index=2;
    link.references[0].text="2.4 mm of material";
    assert.equal(falseCitation(link,chars),n==="2");
  }
});

test("ordinary raised citations, bracketed citations, ranges, explicit links and nonnumeric references survive",()=>{
  const {chars,link}=fraction(), box=link.position.rects[0];
  for(const other of [native(box), native(box,"external-link"), {...link,source:"annotation"},
      {...link,type:"reference"}, {...link,references:[...link.references,{index:8}]},
      {...link,references:[{text:"Author, 2001"}]},guess([30,14,NaN,28]),
      {...link,position:{rects:[box,box]}}]) assert.equal(falseCitation(other,chars),false);
  const ordinary=[glyph("e",26,15,9),glyph("4",30,20,8,"Serif",box),glyph(".",34,15,9)];
  assert.equal(falseCitation(guess(box,4,"4. Z. Author, An article"),ordinary),false);
  assert.equal(falseCitation(guess(box,4,"[4] Z. Author, An article"),ordinary),false);
  for(const [a,b] of [["[","]"],["［","］"],["【","】"]]) {
    assert.equal(falseCitation(link,[glyph(a,26),chars[1],glyph(b,34)]),false);
  }
  assert.equal(falseCitation(guess([26,20,38,28],4,"4. Z. Author"),
    [glyph("(",26),glyph("4",30),glyph(")",34)]),false);
  assert.equal(falseCitation(link,[]),false);
});

test("superscript ionic charges and negative unit exponents are not numeric references",()=>{
  const r=[30,14,34,28], num=glyph("2",30,20,8,"Serif",r);
  const link=guess(r,2,"[2] X. Author");
  for (const sign of ["+","−","þ"]) {
    assert.equal(falseCitation(link,[glyph("N",22,15),glyph("i",26,15),num,glyph(sign,34)]),true);
    assert.equal(falseCitation(link,[glyph("N",22),glyph("i",26),num,glyph(sign,34)]),false);
  }
  assert.equal(falseCitation(link,[glyph("c",18,15),glyph("m",22,15),glyph("−",26),num]),true);
  assert.equal(falseCitation(link,[glyph("c",18,15),glyph("m",22,15),glyph("−",1),num]),false);
  assert.equal(falseCitation(link,[glyph("F",14),glyph("i",18),glyph("g",22),glyph("-",26),num]),false);
});

test("reader filtering keeps raw guesses immutable and restores a hidden native hit only once",()=>{
  const {chars,link}=fraction(), rect=link.position.rects[0];
  const actual=native(rect), other=native([0,0,5,5]), normal=guess([6,6,10,12],6,"[6] Author");
  const links=Object.freeze([normal,link,other]), originals=new WeakMap();
  const basic={overlays:[actual,other,native([1,1,3,4])]};
  const page=filterPage({chars,overlays:links},basic,originals);
  assert.deepEqual(page.overlays,[normal,other,actual]);
  assert.equal(originals.get(page.overlays),links);
  assert.equal(links[1],link);
  const twin=native(rect);
  const again=filterPage({chars,overlays:[link,twin]},basic,originals);
  assert.deepEqual(again.overlays,[twin]);
  const prev=page.overlays;
  assert.equal(filterPage(page,basic,originals).overlays,prev);
});

function mockView(labels,modern=false) {
  const {chars,link}=fraction();
  const scan=Object.freeze([link,native([2,2,4,4])]);
  const page=()=>({chars,overlays:scan});
  const view={_pdfPages:{8:page()},initializedPromise:Promise.resolve(),
    _iframeWindow:{PDFViewerApplication:{pdfDocument:{getPageLabels:async()=>labels}}}};
  const method=modern?"_composePage":"_mergeProcessedPageData";
  const owner=modern?(view._documentData={}):view;
  function original(index,basic) {
    assert.equal(this,owner);assert.equal(index,8);
    if (basic.fail) throw Error("real reader error");
    return basic.result || page();
  }
  Object.setPrototypeOf(owner,{[method]:original});
  return {view,owner,method,original,scan};
}

for(const modern of [false,true]) {
  test("Zotero "+(modern?11:10)+" filters cached and newly composed pages only on paired files, including split changes",async()=>{
    const guard=api();
    const events=new Map();
    let onSplit;
    const host={document:{body:{}},addEventListener:(k,v)=>events.set(k,v),removeEventListener:k=>events.delete(k),
      MutationObserver:class {constructor(f){onSplit=f;} observe(){} disconnect(){onSplit=null;}}};
    const reader={type:"pdf",_iframeWindow:host,_internalReader:{}};
    const internal=reader._internalReader;
    const control=mockView(["1","2"],modern);
    internal._primaryView=control.view;
    await guard.watch(reader);
    assert.equal(control.owner[control.method],control.original);
    assert.equal(events.size,0);
    const labels=["1","译 1","2","译 2"];
    const a=mockView(labels,modern), b=mockView(labels,modern);
    internal._primaryView=a.view;
    await Promise.all([guard.watch(reader),guard.watch(reader)]);
    assert.notEqual(a.owner[a.method],a.original);
    assert.equal(a.view._pdfPages[8].overlays.length,1);
    assert.equal(a.owner[a.method](8,{}).overlays[0],a.scan[1]);
    assert.equal(a.scan.length,2);
    assert.throws(()=>a.owner[a.method](8,{fail:true}),/real reader error/);
    const unknown={chars:[null],overlays:[a.scan[0]]};
    assert.equal(a.owner[a.method](8,{result:unknown}),unknown);
    internal._secondaryView=b.view;
    onSplit();
    assert.equal(b.owner[b.method](8,{}).overlays.length,1);
    internal._secondaryView=null;
    onSplit();
    assert.equal(b.owner[b.method],b.original);
    assert.equal(b.view._pdfPages[8].overlays,b.scan);
    if(modern) events.get("unload")();
    guard.close();
    assert.equal(a.owner[a.method],a.original);
    assert.equal(a.view._pdfPages[8].overlays,a.scan);
    assert.equal(events.size,0);
    assert.equal(onSplit,null);
  });
}

test("a renamed spread must match the original page size before a private marker can affect its overlays",async()=>{
  for (const right of [406,414]) {
    const guard=api(), a=mockView(null), pdf=a.view._iframeWindow.PDFViewerApplication.pdfDocument;
    Object.assign(pdf,{numPages:1,getPage:async()=>({view:[0,0,right,400]}),
      getMetadata:async()=>({info:{Custom:{ZBPDFOriginalHints:"1L[[0,0,200,400]]"}}})});
    const host={document:{body:{}},addEventListener(){},removeEventListener(){},
      MutationObserver:class {observe(){} disconnect(){}}};
    const reader={type:"pdf",_iframeWindow:host,_internalReader:{_primaryView:a.view}};
    await guard.watch(reader);
    assert.equal(a.owner[a.method]!==a.original,right===414);
    guard.close();
    assert.equal(a.owner[a.method],a.original);
  }
});

test("closing the adapter never removes another listener's method",()=>{
  const {view,owner,method}=mockView(null);
  const stop=api()._test.protect(view,{});
  const later=()=>{};
  owner[method]=later;
  stop();
  assert.equal(owner[method],later);
});

// Reference targets depend on the entire document, even when the original
// hit rectangles have not changed. Use a second view of the original pages.
function referenceKit() {
  const code = ["science","math-document","scientific-spans","paragraphs","line-breaker","vision","text","comparison","scheduler","destinations","links","reference-view","reader-links","fulltext","spread"]
    .map(n => fs.readFileSync(path.join(__dirname,"../src",n+".js"),"utf8")).join("\n");
  const Cu = { waiveXrays:x=>x, exportFunction:f=>f, cloneInto:x=>structuredClone(x) };
  const ChromeUtils = { importESModule:() => ({setTimeout,clearTimeout}) };
  return vm.runInThisContext("((Cu,PDFLib,ChromeUtils)=>{" + code +
    "\nreturn {D:FulltextDestinations,H:FulltextLinks,S:FulltextSpread,P:FulltextPDF,A:FulltextReaderLinks._test,V:FulltextReferenceView,R:FulltextReaderLinks}})")(Cu,PDFLib,ChromeUtils);
}
test("a grouped self-link needs every entry and an independently wrong target",()=>{
  const {D}=referenceKit();
  assert.deepEqual(D.numbers("[1, 3，5–7; 10]"),[1,3,5,6,7,10]);
  for(const invalid of ["1","[1","[0]","[4,3]","[1,1]","[2–5,5]","[3,]","[2-1]","[1-99]","[1] more","Eq. [2]"])
    assert.equal(D.numbers(invalid),undefined);
  const idx=new Map([1,2,3,4,5].map(i=>["bib:"+i,{pageRef:"end",pdfY:90-i*15}]));
  const hits=[{name:"bib1",anchor:"[1,2]",pageRef:"first"},{name:"ref3",anchor:"[3–5]",pageRef:"second"}];
  const check=()=>D._test.repairs(idx,hits);
  assert.deepEqual([...check().keys()],["bib1","ref3"]);
  assert.equal(check().get("ref3"),idx.get("bib:3"));
  hits[1].pageRef="end";assert.equal(check().size,0);hits[1].pageRef="second";
  for(const token of ["[1,2]","[3-4","[3-6]","[3"]) {
    hits[1].anchor=token;assert.equal(check().size,0);
  }
  hits[1].anchor="[3–5]";idx.set("bib:4",null);assert.equal(check().size,0);
});

function citationBook(V,mode="D",first=false) {
  const {pairs,hints}=sampleRoute(mode,first);
  const entry=i=>({index:i,text:"["+i+"] Author",chars:[{c:"A"}],
    position:{pageIndex:1,rects:[[48,250-i*18,150,262-i*18]]}});
  const scan=[{overlays: [[1,2],[3]].map((ids,j)=>({type:"citation",
      position:{pageIndex:0,rects:[[30,40+j*30,50,48+j*30]]},references:ids.map(entry)}))}];
  const records=[1,3].map((number,j)=>({number,i:0,rect:[30,40+j*30,50,48+j*30],self:true}));
  const rows=V._test.project(scan,hints,()=>true,o=>o.type==="citation"?2:0);
  const get=()=>V._test.numbered(rows,records,hints,pairs);
  return {get,records,rows,book:get()};
}
for(const [mode,first] of [["D",false],["D",true],["L",false],["R",true]]) {
  test("bibliography previews follow the bracket's actual location on both sides "+mode+" "+first,()=>{
    const {V}=referenceKit(),{book,records,get}=citationBook(V,mode,first);
    assert.equal(book.refs.size,3);
    records[1].self=false;
    assert.equal(get(),undefined);
    for(const translated of [false,true]){
      const horizontal=mode!=="D",right=horizontal && (translated===(mode==="L"));
      const source=horizontal?0:Number(translated!==first);
      const x=horizontal?(right?234:20):(translated?118:30),y=translated?114:horizontal?20:40;
      const chars=Array.from("[1,2]",(c,i)=>glyph(c,x+4*i,y));
      const rect=[x,y,x+20,y+8],old=[native(rect)],originals=new WeakMap();
      const page=V.relink({chars,overlays:old},source,book,originals,{});
      assert.equal(originals.get(page.overlays),old);
      assert.equal(old[0].type,"internal-link");
      const [hit]=page.overlays;
      assert.equal(hit.type,"citation");
      assert.deepEqual(hit.position,{pageIndex:source,rects:[rect]});
      assert.deepEqual(hit.references.map(r=>r.index),[1,2]);
      for(const r of hit.references){
        assert.equal(r.position.pageIndex,source+(horizontal?1:2));
        assert.equal(r.position.rects[0][0],horizontal?(right?292:18):48);
      }
      const link=native(rect,"external-link"),other=[link];
      assert.equal(V.relink({chars,overlays:other},source,book,originals,{}).overlays,other);
    }
  });
}
test("missing repetitions need raised brackets and corroboration, with no links on matrix indices or exponents",()=>{
  const {V}=referenceKit(),{book}=citationBook(V);
  const draw=(s,y,list=[])=>V.relink({overlays:list,chars:[glyph("m",16,40,10),
    ...Array.from(s,(c,i)=>glyph(c,20+4*i,y,7))]},0,book,new WeakMap(),{}).overlays;
  assert.equal(draw("[3]",44)[0].references[0].index,3);
  assert.equal(draw("[3]",40).length,0);
  assert.equal(draw("[3]",35).length,0);
  assert.equal(draw("[1,3]",44).length,0);
  const fake={...guess([10,20,120,100],2,"2 f x"),type:"reference"};
  fake.references[0].position={pageIndex:0,rects:[[10,20,120,100]]};
  assert.equal(draw("2",44,[fake]).length,0);
  fake.references[0].text="[2] Source";
  assert.equal(draw("2",44,[fake])[0],fake);
});
function sampleRoute(mode="D",first=false) {
  const pairs = [1,3].map(n => first ? {original:n+1,translation:n} : {original:n,translation:n+1});
  const hints = {mode, pageData:new Map([
    [mode==="D"?pairs[0].original-1:0,[10,20,200,300,2,120,160,152,184]],
    [mode==="D"?pairs[1].original-1:1,[30,40,260,400]]
  ])};
  const entry = i => ({index:i, text:"Source "+i, chars:[{c:"A",italic:true,spaceAfter:true},{c:"B"}],
    position:{pageIndex:1,rects:[[45,70-i,145,80-i]]}});
  const citation = {type:"citation",position:{pageIndex:0,rects:[[30,40,38,46]]},references:[entry(1),entry(2)]};
  return {pairs,hints,citation,scan:[{overlays:[citation]}]};
}

for (const [mode,first] of [["D",false],["D",true],["L",false],["R",true]]) {
  test("reference view uses the target page's trim and panel order, "+mode+" first="+first,()=>{
    const {A,V}=referenceKit();
    const {pairs,hints,citation,scan}=sampleRoute(mode,first),before=structuredClone(citation);
    const result=V._test.project(scan,hints,A.originalHit,A.inferred);
    const [hit]=result.get(mode==="D"?pairs[0].original-1:0);
    assert.equal(A.originalHit(hit,hints),true);
    assert.equal(hit.references.length,2);
    assert.equal(hit.references[0].position.pageIndex,mode==="D"?pairs[1].original-1:1);
    assert.deepEqual(hit.position.rects[0],mode==="D"?[30,40,38,46]:
      mode==="R"?[234,20,242,26]:[20,20,28,26]);
    assert.deepEqual(hit.references[0].position.rects[0],mode==="D"?[45,69,145,79]:
      mode==="R"?[289,29,389,39]:[15,29,115,39]);
    assert.equal(hit.references[1].chars[0].italic,true);
    assert.deepEqual(citation,before);
  });
}
test("a reference continued on the next leaf cannot point into its intervening translation",()=>{
  const {A,V}=referenceKit();
  for(const mode of ["D","L"]){
    const {hints,scan,citation}=sampleRoute(mode);
    const ref=citation.references[0];
    ref.position={pageIndex:0,rects:[[18,30,100,38]],nextPageRects:[[50,400,110,412]]};
    const newRef=V._test.project(scan,hints,A.originalHit,A.inferred).get(0)[0].references[0];
    assert.deepEqual(newRef.position.nextPageRects,mode==="D"?undefined:[[20,360,80,372]]);
    assert.equal(newRef.chars.length,2);
  }
});
test("a decimal paragraph cannot replace two references at the same position, even after a late string-key merge",()=>{
  const {A,V}=referenceKit(),{hints,citation,scan}=sampleRoute();
  const wrong={...citation,references:[{text:"1.72 mL",index:1,position:{pageIndex:0,rects:[[5,4,25,8]]}}]};
  const overlays=Object.freeze([wrong]),original=()=>({chars:[glyph("1",30)],overlays});
  for(const modern of [true,false]){
    const owner={},view={_pdfPages:{0:original()}};
    const key=modern?"_composePage":"_mergeProcessedPageData";
    if(modern){view._documentData=owner;owner[key]=original;}
    else view[key]=original;
    const state={},stop=A.protect(view,{},new Map(),hints,state);
    state.scan=V._test.project(scan,hints,A.originalHit,A.inferred);
    stop.refresh();stop.refresh();
    const later=(modern?owner:view)[key]("0",{});
    for(const page of [view._pdfPages[0],later]){
      assert.equal(page.overlays.length,1);
      assert.deepEqual(page.overlays[0].references.map(r=>r.index),[1,2]);
      assert.equal(page.overlays[0].references[0].position.pageIndex,2);
    }
    stop();
    assert.equal(view._pdfPages[0].overlays,overlays);
    assert.equal(overlays[0].references[0].text,"1.72 mL");
  }
});
test("reconciling a scan respects native actions, translated overlays, and deliberately absent targets",()=>{
  const {A,V}=referenceKit(),{hints,citation,scan}=sampleRoute();
  const wrapped = {...citation,source:"annotation",type:"internal-link"};
  const right = {...citation,position:{pageIndex:0,rects:[[250,40,258,46]]}};
  const old=Object.freeze([wrapped,citation,right]),originals=new WeakMap();
  const page={chars:[glyph("1",30)],overlays:old};
  A.reconcile(page,V._test.project(scan,hints,A.originalHit,A.inferred).get(0),originals,{});
  assert.deepEqual(page.overlays,[wrapped,right]);
  assert.equal(originals.get(page.overlays),old);
  citation.references[1].position.pageIndex=77;
  assert.equal(V._test.project(scan,hints,A.originalHit,A.inferred).size,0);
  assert.equal(V._test.project([],hints,A.originalHit,A.inferred).size,0);
});
test("the source-only detector may recover internal matches across reader versions, never an address from metadata",()=>{
  const {A,V}=referenceKit(),{hints,citation}=sampleRoute();
  const hit={type:"internal-link",source:"matched",position:citation.position,destinationPosition:citation.references[0].position};
  const url={type:"external-link",source:"parsed",position:citation.position,url:"https://example.invalid/paper"};
  const only=V._test.project([{overlays:[hit,url]}],hints,A.originalHit,A.inferred);
  assert.equal(only.get(0).length,1);
  assert.equal(only.get(0)[0].destinationPosition.pageIndex,2);
  assert.ok(!JSON.stringify(only.get(0)).includes("example.invalid"));
  hints.pageData.get(0)[4]=3;
  assert.equal(V._test.project([{overlays:[url]}],hints,A.originalHit,A.inferred).get(0)[0].url,url.url);
  url.url="file:///ignored";
  assert.equal(V._test.project([{overlays:[url]}],hints,A.originalHit,A.inferred).size,0);
});
test("a temporary original-only PDF has the two source contents and leaves all bilingual bytes untouched",async()=>{
  const {P,S}=referenceKit(),{pairs}=sampleRoute();
  for(const mode of ["D","L","R"]){
    const doc=await PDFLib.PDFDocument.create();
    const plain=[];
    for(let i=0;i<2;i++){
      const page=doc.addPage([220,330]);page.setCropBox(10,20,200,300);
      page.drawText("Source "+i);
      const other=doc.addPage([220,330]);other.setCropBox(10,20,200,300);
      other.drawText("Translation "+i);
      const stream=page.node.Contents().lookup(0);
      plain.push(Buffer.from(stream.getUnencodedContents()));
    }
    const labels=P.pageLabels(doc);
    for(let i=0;i<2;i++){
      labels.original(i*2,i*2);labels.translation(i+1,i*2+1,1);
    }
    labels.finish();
    if(mode!=="D")await S.compose(doc,pairs,()=>{},{kind:"spread",first:mode==="R"});
    const input=await doc.save(),before=Buffer.from(input);
    const output=await S.originalView(input,mode==="D"?pairs:null);
    const clean=await PDFLib.PDFDocument.load(output);
    assert.equal(clean.getPageCount(),2);
    for(const [i,p]of clean.getPages().entries()){
      const raw=p.node.Contents(),stream=raw instanceof PDFLib.PDFArray?raw.lookup(0):raw;
      const contents=Buffer.from(PDFLib.decodePDFRawStream(stream).decode());
      assert.deepEqual(contents,plain[i]);
      assert.deepEqual(p.getCropBox(),{x:10,y:20,width:200,height:300});
    }
    assert.deepEqual(Buffer.from(input),before);
    await assert.rejects(S.originalView(input,mode==="D"?pairs:null,()=>{throw Error("stopped")}),/stopped/);
  }
});

// Exercise the scan queue and cleanup without a live reader or HTTP access.
function queueProbe(kit, onRead = async () => {}) {
  const {A, S, V}=kit, {scan,pairs,hints}=sampleRoute();
  const events=[], host={};
  let notify;
  const started=new Promise(resolve=>{notify=resolve;});
  S.originalView = async (bytes, given, check) => {
    assert.deepEqual(given, pairs);
    check();
    return bytes;
  };
  const original={
    numPages:2, getPage:async i=>({rotate:0,view:i===1?[10,20,210,320]:[30,40,290,440]}),
    async getProcessedData(){events.push("begin");notify();await onRead();events.push("complete");return {pages:scan};}
  };
  const options={pairs,hints,host,
    pdf:{numPages:4,getData:async()=>new Uint8Array([1,2,3]),getDownloadInfo:async()=>({length:3})},
    load(){events.push("load");},allowed:A.originalHit,classify:A.inferred,ready(m){
      assert.equal(m.get(0)[0].references.length,2);
      events.push("ready");
    },
    win:{pdfjsLib:{getDocument(opts){
      assert.ok(opts.data instanceof Uint8Array);
      assert.ok(opts.disableStream && opts.disableAutoFetch);
      assert.equal(opts.isEvalSupported,false);
      assert.equal(opts.useWorkerFetch,false);
      assert.ok(!("url" in opts));
      return {promise:Promise.resolve(original),destroy(){events.push("destroy");}};
    }}}
  };
  return {options, original, events, started, start:()=>V.start(options)};
}

test("the extra scan has one worker across documents and skips a queued reader that closes",async()=>{
  const kit=referenceKit();
  let next;
  const gate=new Promise(resolve=>{next=resolve;});
  const a=queueProbe(kit,()=>gate), b=queueProbe(kit), c=queueProbe(kit);
  const first=a.start(), gone=b.start(), last=c.start();
  gone.cancel();
  await Promise.race([a.started,first.done]);
  assert.deepEqual(c.events,[]);
  next();
  await Promise.all([first.done,gone.done,last.done]);
  assert.deepEqual(a.events,["load","begin","complete","ready","destroy"]);
  assert.deepEqual(b.events,[]);
  assert.deepEqual(c.events,a.events);
});

test("closing a tab cancels the temporary reader and a late scan never updates the view",async()=>{
  let resume;
  const gate=new Promise(r=>{resume=r});
  const a=queueProbe(referenceKit(),()=>gate);
  const job=a.start();
  await Promise.race([a.started,job.done]);
  job.cancel();
  job.cancel();
  resume();
  await job.done;
  assert.deepEqual(a.events,["load","begin","destroy","complete"]);
});
test("a failed scan, changed page count or changed crop leaves the current reader alone",async()=>{
  const kit=referenceKit();
  for(const reason of ["pages","crop","failure"]){
    const a=queueProbe(kit,async()=>{throw Error("unsupported")});
    if(reason==="pages")a.original.numPages=3;
    if(reason==="crop")a.original.getPage=async()=>({view:[0,0,210,320]});
    await a.start().done;
    assert.deepEqual(a.events,reason==="failure"?["load","begin","destroy"]:["load","destroy"]);
  }
});
test("large documents, missing scans and incomplete geometry cannot trigger the extra detector",async()=>{
  const kit=referenceKit(), a=queueProbe(kit);
  a.options.pdf.getDownloadInfo=async()=>({length:48*1024*1024+1});
  a.options.pdf.getData=async()=>{a.events.push("read")};
  await a.start().done;
  assert.deepEqual(a.events,[]);
  a.options.hints.pageData.delete(1);
  a.options.hints.pageData.delete(2);
  assert.equal(a.start(),undefined);
  a.options.hints=undefined;
  assert.equal(a.start(),undefined);
  const s=kit.V._test.supported;
  assert.equal(s({pageData:new Map([[0,[0,0,100,100]]])},null,1),false);
  const pages=new Map(Array.from({length:101},(_,i)=>[i,[0,0,100,100,1,2,3,4,5]]));
  assert.equal(s({pageData:pages},null,101),false);
});

test("the modern preview reuses the reader's complete link table without starting a second worker",async()=>{
  const {R,A}=referenceKit(), {citation}=sampleRoute();
  const doc=await PDFLib.PDFDocument.create(),pages=[doc.addPage(),doc.addPage()];
  let calls=0;
  const reader={pdf:{getLegacyLinks(){calls++;throw Error("unexpected");}},
    sourceView:{_documentData:{_links:{0:{overlays:[citation]}}}}};
  const result=await R.capture(reader,pages);
  assert.equal(calls,0);
  assert.equal(result,A.encode([{overlays:[citation]}],pages));
  assert.doesNotMatch(result,/Source/);
});

test("an unavailable detector gets a final nonblocking cache check before saving",async()=>{
  const {R,A}=referenceKit(), {citation}=sampleRoute();
  const doc=await PDFLib.PDFDocument.create(),pages=[doc.addPage(),doc.addPage()];
  let calls=0;
  const reader={pdf:{async getProcessedData(){calls++;throw Error("late");}},
    sourceView:{_processedPageOverlays:{}}};
  const payload=await R.capture(reader,pages);
  assert.equal(payload,null);
  reader.sourceView._processedPageOverlays[0]=[citation];
  R.write(doc,payload,"D",reader,pages);
  const raw=doc.getInfoDict().lookup(PDFLib.PDFName.of("ZBPDFOriginalHints")).decodeText();
  assert.equal(calls,1);
  assert.equal(raw,"1D"+A.encode([[citation]],pages));
});

test("a failed scan is distinguishable from an empty scan and survives layout conversion",async()=>{
  const {R,A,V}=referenceKit(), {pairs,citation}=sampleRoute();
  const doc=await PDFLib.PDFDocument.create(),pages=[doc.addPage(),doc.addPage()];
  const field=PDFLib.PDFName.of("ZBPDFOriginalHints");
  const value=()=>doc.getInfoDict().lookup(field)?.decodeText();
  R.write(doc,null,"D",{},pages);
  for(const mode of ["D","L","R","D"]){
    R.layout(doc,mode);
    assert.equal(value(),"2"+mode+A.encode({},pages));
    const h=A.decode(value(),mode==="D"?pairs:null,mode==="D"?4:2);
    assert.ok(h.deferred);
    assert.equal(A.originalHit(citation,h,0),undefined);
    assert.ok(V._test.supported(h,mode==="D"?pairs:null,mode==="D"?4:2));
  }
  R.layout(doc,null);
  assert.equal(value(),undefined);
  R.write(doc,A.encode({},pages),"D",{},pages);
  const known=A.decode(value(),pairs,4);
  assert.equal(A.originalHit(citation,known,0),false);
  assert.equal(V._test.supported(known,pairs,4),false);
  assert.equal(A.decode("2D"+A.encode([[citation]],pages),pairs,4),undefined);
  assert.equal(A.decode("2L"+JSON.stringify(Array(101).fill([0,0,10,10])),null,101),undefined);
});

test("a deferred scan restores internal targets without constructing an external address",async()=>{
  const kit=referenceKit(),{A}=kit, p=queueProbe(kit);
  const {citation}=sampleRoute();
  p.options.hints=A.decode("2D[[10,20,200,300],[30,40,260,400]]",p.options.pairs,4);
  const external={type:"external-link",source:"parsed",url:"https://example.com/test",
    position:{pageIndex:0,rects:[[30,50,40,60]]}};
  p.original.getProcessedData=async()=>({pages:{0:{overlays:[citation,external]}}});
  let restored;
  p.options.ready=(scan,pages)=>{
    const hits=scan.get(0);
    assert.equal(hits.length,1);
    assert.equal(hits[0].references[0].position.pageIndex,2);
    restored=A.recover(p.options.hints,pages);
  };
  await p.start().done;
  assert.ok(restored);
  assert.equal(A.originalHit(citation,restored,0),true);
  assert.equal(A.originalHit(external,restored,0),true);
  assert.equal(A.originalHit({...citation,position:{pageIndex:0,rects:[[80,70,90,80]]}},restored,0),false);
  assert.deepEqual(p.options.hints.pageData.get(0),[10,20,200,300]);
  assert.equal(A.recover(p.options.hints,{}),undefined);
  assert.equal(A.recover(p.options.hints,{0:{}}),undefined);
  assert.equal(A.recover(restored,{0:{overlays:[]}}),undefined);
});

test("an interrupted recovery keeps the displayed reader and its uncertain hits untouched",async()=>{
  const kit=referenceKit(),p=queueProbe(kit,async()=>{throw Error("offline");});
  p.options.hints=kit.A.decode("2D[[10,20,200,300],[30,40,260,400]]",p.options.pairs,4);
  await p.start().done;
  assert.deepEqual(p.events,["load","begin","destroy"]);
  assert.equal(kit.A.originalHit(sampleRoute().citation,p.options.hints,0),undefined);
});

test("Zotero 11 stores parsed DOI regions separately from its citation table",async()=>{
  const kit=referenceKit(),{R,A}=kit,{citation}=sampleRoute();
  const doc=await PDFLib.PDFDocument.create(),pages=[doc.addPage(),doc.addPage()];
  const doi={source:"parsed",type:"external-link",url:"https://doi.org/10.0000/testing",
    position:{pageIndex:1,rects:[[44,50,166,60]]}};
  const visited=[],links={0:{overlays:[citation]}};
  const reader={win:{},sourceView:{_documentData:{_links:links}},pdf:{numPages:2,
    getLegacyLinks(){throw Error("must reuse preview links");},
    async getPageDataWithLinks({pageIndex}){
      visited.push(pageIndex);
      return {chars:[{c:"private"}],parsedLinks:pageIndex?[doi]:[]};
    }
  }};
  const payload=await R.capture(reader,pages);
  assert.equal(payload,A.encode([[citation],[doi]],pages));
  assert.deepEqual(visited,[0,1]);
  assert.deepEqual(Object.keys(links),["0"]);
  assert.doesNotMatch(payload,/testing|private|https/);
});

test("a late Zotero 11 scan keeps a real DOI while dropping a false footnote link",async()=>{
  const kit=referenceKit(),{A}=kit,p=queueProbe(kit),{citation}=sampleRoute();
  const doi={source:"parsed",type:"external-link",url:"https://doi.org/10.0000/testing",
    position:{pageIndex:0,rects:[[44,50,166,60]]}};
  const fake={source:"matched",type:"internal-link",position:{pageIndex:0,rects:[[17,45,190,61]]},
    destinationPosition:{pageIndex:1,rects:[[24,30,40,45]]}};
  const hints=p.options.hints=A.decode("2D[[10,20,200,300],[30,40,260,400]]",p.options.pairs,4);
  p.original.getLegacyLinks=async()=>({0:{overlays:[citation]}});
  p.original.getPageDataWithLinks=async({pageIndex})=>pageIndex?{}:{parsedLinks:[doi]};
  let filtered;
  p.options.ready=(scan,raw)=>{
    const confirmed=A.recover(hints,raw);
    assert.equal(A.originalHit(doi,confirmed,0),true);
    const page=A.filterPage({chars:[glyph("a",47)],overlays:[fake]},
      {parsedLinks:[doi]},new WeakMap(),null,0,{},confirmed);
    filtered=A.reconcile(page,scan.get(0),new WeakMap(),{});
  };
  await p.start().done;
  assert.deepEqual(filtered.overlays.map(x=>x.type),["external-link","citation"]);
  assert.equal(filtered.overlays[0],doi);
});

test("a missing URL page and cancellation cannot become a partial allow-list",async()=>{
  const {V}=referenceKit(),calls=[];
  const pdf={numPages:3,async getPageDataWithLinks({pageIndex}){
    calls.push(pageIndex);
    return pageIndex===1?null:{parsedLinks:[]};
  }};
  assert.equal(await V.withParsedLinks(pdf,{}, {},()=>{}),undefined);
  assert.deepEqual(calls,[0,1]);
  await assert.rejects(V.withParsedLinks(pdf,{}, {},()=>{throw Error("stop");}),/stop/);
  assert.deepEqual(calls,[0,1]);
});

test("journal home pages without a scheme keep their original hit area, never a new action",async()=>{
  const {V,A}=referenceKit();
  const link={type:"external-link",source:"parsed",url:"www.example.org/issue",
    position:{pageIndex:0,rects:[[12,50,104,62]]}};
  const pdf={numPages:1,async getPageDataWithLinks(){return {parsedLinks:[link]};}};
  const raw=await V.withParsedLinks(pdf,{}, {},()=>{});
  assert.equal(raw[0].overlays[0].url,undefined);
  assert.equal(link.url,"www.example.org/issue");
  const hints=A.recover(A.decode("2L[[0,0,200,300]]",null,1),raw);
  assert.equal(A.originalHit(link,hints,0),true);
  assert.equal(V._test.project(raw,hints,A.originalHit,A.inferred).size,0);
  const page=A.filterPage({chars:[],overlays:[link]},null,new WeakMap(),null,0,{},hints);
  assert.equal(page.overlays[0],link);
});
