"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const OPS=Object.fromEntries(("save restore paintFormXObjectBegin paintFormXObjectEnd beginAnnotation "+
  "endAnnotation setTextRenderingMode setGState paintImageXObject paintImageMaskXObject "+
  "paintInlineImageXObject paintImageXObjectRepeat showText showSpacedText nextLineShowText").split(" ").map((k,i)=>[k,i+1]));
const scope=vm.createContext({Cu:{waiveXrays:t=>t},FulltextScheduler:{bounded:f=>f()}});
vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/scan-evidence.js"),"utf8"),scope);
const {imageOnly,_test:{classify}}=scope.FulltextScanEvidence;
const ops=(...a)=>({fnArray:a.map(([k])=>OPS[k]),argsArray:a.map(([,v])=>v)});
const picture=["paintImageXObject",["t",600,800]];
const show=s=>["showText",[[...s].map(unicode=>({unicode}))]];
const mode=n=>["setTextRenderingMode",[n]];
const scan=ops(picture),visible=ops(show("Live text")),hidden=ops(picture,mode(3),show("Hidden body. ".repeat(1400)));
const page=(...a)=>classify(ops(...a),OPS);
const fixture=(pages,visit=()=>{})=>({win:{pdfjsLib:{OPS}},pageCount:pages.length,
  pdf:{async getPage(i){visit(i);return {async getOperatorList(){return pages[i-1];}};}}});
const testDoc=(...pages)=>imageOnly(fixture(pages),()=>{});

test("single-image pages, hidden text, and tiled invisible OCR are scans",async()=>{
  assert.equal(page(picture),"scan");
  assert.equal(classify(hidden,OPS),"scan");
  assert.equal(page(...Array(23).fill(["paintImageXObject",["strip",1800,110]]),
    mode(3),show("Invisible"),mode(0),mode(7),show("Clip")),"scan");
  assert.equal(page(picture,["setGState",[[["ca",0]]]],show("Unprinted letters")),"scan");
  assert.equal(page(["paintImageMaskXObject"],["beginAnnotation"],show("Comment"),["endAnnotation"]),"scan");
  assert.equal(page(["paintInlineImageXObject"],show("  43  ")),"scan");
  assert.equal(await testDoc(scan,ops(),hidden,scan),true);
});
test("mixed files stop the preflight as soon as printed text is found",async()=>{
  const calls=[];
  assert.equal(await imageOnly(fixture([scan,visible,hidden],k=>calls.push(k)),()=>{}),false);
  assert.deepEqual(calls,[1,2]);
  assert.equal(await testDoc(visible,scan),false);
  assert.equal(await testDoc(hidden,scan,visible),false);
  assert.equal(await testDoc(scan,ops(picture,show("Even a short caption counts."))),false);
  for(const n of [0,1,2,4,5,6])assert.equal(page(picture,mode(n),show("A")),"text");
  assert.equal(page(["save"],mode(3),show("Invisible"),["restore"],picture,show("正文")),"text");
  assert.equal(page(picture,mode(2),["setGState",[[["ca",0]]]],show("Outline")),"text");
  assert.equal(page(["paintFormXObjectBegin"],picture,mode(7),["paintFormXObjectEnd"],show("Body")),"text");
});
test("publisher download overlays do not turn a raster article into a text PDF",async()=>{
  const cover=ops(show("To cite this article. Please scroll down for article"));
  const marked=ops(picture,show("Downloaded by [Library] at 14:12 21 May 2007"));
  assert.equal(await testDoc(cover,marked,hidden),true);
  assert.equal(await testDoc(cover,marked,visible),false);
  assert.equal(await testDoc(cover),false);
  assert.equal(await testDoc(ops(picture,show("Downloaded from a repository at the start of our measurements."))),false);
  assert.equal(await testDoc(ops(show("Abstract. To cite this article. Please scroll down for article")),scan),false);
});
test("unknown glyphs, empty files and reader faults take the regular path; cancellation propagates",async()=>{
  assert.equal(await testDoc(ops(),ops()),false);
  assert.equal(await testDoc(),false);
  assert.equal(await testDoc(scan,ops(picture,["showText",[[{fontChar:"a"}]]])),false);
  assert.equal(await testDoc(scan,ops(["restore"])),false);
  assert.equal(await imageOnly(fixture([scan],()=>{throw Error("viewer closed");}),()=>{}),false);
  let stopped=false;
  await assert.rejects(imageOnly(fixture([scan],()=>stopped=true),()=>{if(stopped)throw Error("cancelled");}),/cancelled/);
});

test("the image-only notice wins over setup and disabled outputs before credentials, OCR or temp files",async()=>{
  const doc={catalog:{lookupMaybe(){}},context:{obj:v=>v},getPages:()=>[{}],getPageCount:()=>1};
  let closed=0,extra=0;
  const unexpected=()=>{extra++;throw Error("premature service or file access");};
  const reader={...fixture([hidden]),close(){closed++;}};
  const ctx=vm.createContext({Cu:{waiveXrays:t=>t},FulltextScheduler:{bounded:f=>f()},
    PDFLib:{PDFDocument:{load:async()=>doc},PDFName:{of:x=>x}},IOUtils:{read:async()=>new Uint8Array()},
    PDFLayout:{openSource:async()=>reader},FulltextProviders:{connect:unexpected,proofSettings:unexpected},
    Zotero:{getTempDirectory:unexpected,Libraries:{get:unexpected}},FulltextOCR:{prepare:unexpected}});
  for(const f of ["paragraphs","line-breaker","vision","scan-evidence","fulltext"])
    vm.runInContext(fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8"),ctx);
  const job={check(){},report(){}},item={getFilePathAsync:async()=>"scan.pdf"};
  for(const settings of [{selection:{inactive:true}}, {selection:{check:unexpected}}, {outputError:Error("no formats")},{}]){
    const answer=await ctx.FulltextPDF.create(item,job,settings);
    assert.equal(answer.skipped,"image-only");assert.equal(answer.saved.length,0);
    assert.equal(job.releasePreview,undefined);
  }
  assert.equal(closed,4);
  assert.equal(extra,0);
  Object.assign(reader,fixture([visible]));
  const result=await ctx.FulltextPDF.create(item,job,{selection:{inactive:true}});
  assert.equal(result.skipped,"setup");
  await assert.rejects(ctx.FulltextPDF.create(item,job,{outputError:Error("no formats")}),/no formats/);
  assert.equal(closed,6);assert.equal(extra,0);
});

test("a long scan can release decoded page images and a later live page stays usable",async()=>{
  const released=[];
  const reader={win:{pdfjsLib:{OPS}},pageCount:202,pdf:{async getPage(i){
    if(i>1)assert.equal(released.at(-1),i-1);
    return {async getOperatorList(){return i===201?visible:scan;},cleanup(){
      released.push(i);
      if(i===5)throw Error("still drawing");
    }};
  }}};
  assert.equal(await imageOnly(reader,()=>{}),false);
  assert.equal(released.length,200);
  assert.equal(released.at(-1),200);
});
