const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function api() {
  const code = ["comparison", "reader-links"].map(name =>
    fs.readFileSync(path.join(__dirname, "../src", name + ".js"), "utf8")).join("\n");
  const Cu = { waiveXrays: x => x, exportFunction: f => f, cloneInto: x => x };
  return vm.runInThisContext("(Cu=>{" + code + "\nreturn FulltextReaderLinks;})")(Cu);
}
const { falseCitation, filterPage } = api()._test;
const glyph = (c, x, y=20, size=8, face="Serif", box=[x,y,x+4,y+size]) =>
  ({c, rect:[x,y,x+4,y+size], inlineRect:box, fontSize:size, fontName:face});
const guess = (rect, index=4, text="4. ConclusionsWe observed") =>
  ({type:"citation", position:{pageIndex:8,rects:[rect]}, references:[{index,text}]});
const native = (rect, type="internal-link") =>
  ({type, source:"annotation", position:{pageIndex:8,rects:[rect]},destinationPosition:{pageIndex:9}});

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

test("closing the adapter never removes another listener's method",()=>{
  const {view,owner,method}=mockView(null);
  const stop=api()._test.protect(view,{});
  const later=()=>{};
  owner[method]=later;
  stop();
  assert.equal(owner[method],later);
});
