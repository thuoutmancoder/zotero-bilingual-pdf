const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const PDFLib = require("../src/vendor/pdf-lib.min.js");
const code = file => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");
const names = ["paragraphs","line-breaker","vision","fonts", "comparison", "columns", "slices", "fulltext", "spread", "output"];
const scripts = names.map(name => code(name + ".js")).join("\n");
const load = vm.runInThisContext("((PDFLib, Zotero, IOUtils, PathUtils) => {" + scripts +
  "\nreturn { FulltextComparison, FulltextColumns, FulltextOutput, FulltextSlices, FulltextSpread, FulltextPDF }; })");
const defaults = new Map();
vm.runInNewContext(code("prefs.js"), { pref: (k, v) => defaults.set(k.replace("extensions.zotero.bilingualPDF.", ""), v) });
const keys = ["Dual", "Mono", "Spread", "ColumnMono", "ColumnDual", "ColumnSpread"];
const all = Object.fromEntries(keys.map(k => ["save" + k, true]));
function env(overrides = {}, extra = {}) {
  const prefs = new Map([...defaults, ...Object.entries(overrides)]);
  const Zotero = { Prefs: { get: k => prefs.get(k.slice("bilingualPDF.".length)) },
    debug() {}, logError() {}, File: { getValidFileName: s => s }, ...extra };
  return { prefs, ...load(PDFLib, Zotero, { write: async () => {} }, path) };
}
const { FulltextComparison: comparison, FulltextColumns: cols, FulltextOutput: out } = env(all);
const n = key => PDFLib.PDFName.of(key);
const pairs = comparison.pairsForLabels(["iv", "译 1", "v", "译 2", "补 1–1", "补 1–2"]);
const plan = () => new Map([[1, [{top:0, bottom:0.2, split:false},{top:0.2,bottom:1,split:true}]]]);
const plain = async () => {
  const doc = await PDFLib.PDFDocument.create();
  const pages = Array.from({length:6}, (_,i) => {
    const p = doc.addPage([400, 600]);
    p.drawText("Top" + i, { x:160, y:560, size:10 });
    p.drawText("West" + i, { x:20, y:230, size:10 });
    p.drawText("East" + i, { x:240, y:230, size:10 });
    return p;
  });
  for (const p of pages.slice(0,2)) p.node.addAnnot(doc.context.register(doc.context.obj({
    Type:"Annot", Subtype:"Link", Rect:[240,225,270,244], Dest:[pages[2].ref,n("XYZ"),10,245,null]
  })));
  const string = s => PDFLib.PDFHexString.fromText(s);
  doc.catalog.set(n("PageLabels"), doc.context.obj({Nums:[0,{P:string("iv")},1,{P:string("译 1")},
    2,{P:string("v")},3,{P:string("译 2")},4,{P:string("补 1–"),S:"D"}]}));
  return doc.save();
};
async function render(bytes, key, first=false) {
  const type = out.settings().formats.find(f => f.key === key);
  return PDFLib.PDFDocument.load(await out.render(bytes, pairs, type, first, plan(), () => {}));
}
function label(doc,i) {
  const nums=doc.catalog.lookup(n("PageLabels")).lookup(n("Nums"));
  for(let j=0;j<nums.size();j+=2) {
    if(nums.lookup(j).asNumber()===i) return nums.lookup(j+1).lookup(n("P")).decodeText();
  }
}
test("six save/open settings are paired and all are bound to real preferences", () => {
  const pane=code("preferences.xhtml");
  for(const field of defaults.keys()) {
    if (field==="structureWorker") {
      assert.ok(code("ai-service.js").includes('Prefs.set("bilingualPDF.'+field+'",path)'));
      assert.ok(pane.includes('id="sfb-choose-folder"') && !pane.includes('id="sfb-choose-structure"'));
      continue;
    }
    if (field==="provider") {
      // Service changes are committed together with a credential profile.
      assert.ok(code("providers.js").includes('set("' + field + '"'));
      continue;
    }
    assert.equal(pane.split('preference="extensions.zotero.bilingualPDF.'+field+'"').length,2,field);
  }
  const config=env().FulltextOutput.settings();
  assert.deepEqual(config.formats.map(f=>[f.key,f.open]),[["Dual",true]]);
  assert.equal(config.compare,true);
  assert.equal(config.first,false);
  assert.deepEqual(out.settings().formats.map(f=>f.key),keys);
});
test("no-output cancels early, auto-open is not a save switch, settings are snapshotted",()=>{
  const {FulltextOutput: plugin,prefs}=env({saveDual:false,openMono:true});
  assert.throws(()=>plugin.settings(), /至少勾选/);
  prefs.set("saveMono",true);
  const frozen=plugin.settings();
  prefs.set("openMono",false);
  assert.deepEqual(frozen.formats.map(f=>[f.key,f.open]), [["Mono",true]]);
  assert.equal(plugin.settings().formats[0].open,false);
  assert.deepEqual(plugin.settings(true).formats.map(f=>f.key), ["Spread"]);
  assert.deepEqual(plugin.settings("Dual").formats.map(f=>[f.key,f.open]), [["Dual",true]]);
});
test("recognition handles translation first and rejects malformed pairs or mono pages",()=>{
  assert.deepEqual(comparison.pairsForLabels(["译 1","iv","译 2","v","补 2–1"]),[
    {original:2,translation:1},{original:4,translation:3},{original:4,translation:5,supplement:true}
  ]);
  for(const bad of [["译 1","译 2"],["译 1","iv","v","译 2"],["译 1","iv","补 3"],["译 1"]])
    assert.equal(comparison.pairsForLabels(bad),null);
});
test("an interrupted import does not discard the other selected files",async()=>{
  const imported=[];
  const {FulltextOutput: plugin}=env({saveMono:true,saveSpread:true},{Attachments:{async importFromFile(options) {
    if(options.file.endsWith("Mono.pdf")) throw Error("bad import");
    imported.push(options);
    return {id:imported.length};
  }}});
  const job={check(){},report(){}};
  const result=await plugin.save({libraryID:123,attachmentFilename:"doc.pdf",getCollections:()=>[3]},job,
    "temp",await plain(),pairs,plugin.settings(),{});
  assert.deepEqual(result.saved.map(o=>o.key),["Dual","Spread"]);
  assert.deepEqual(result.failed.map(o=>o.type.key),["Mono"]);
  assert.equal(result.attachment.id,1);
  assert.deepEqual(imported.map(o=>[o.collections,o.libraryID,o.fileBaseName]),[[[3],123,"doc - 双语"],[[3],123,"doc - 左右并排"]]);
});
test("safe strips cover all ink, protect wide regions and keep non-column pages intact",()=>{
  const rows=new Uint8Array(1000);
  rows.fill(7,30,115);rows.fill(3,145,530);rows.fill(7,550,780);rows.fill(3,810,950);
  const cuts=cols.bands(rows);
  assert.deepEqual(cuts.map(c=>c.split),[false,true,false,true]);
  assert.equal(cuts[0].top,0);
  assert.equal(cuts.at(-1).bottom,1);
  assert.ok(cuts.every((c,i)=> !i || c.top===cuts[i-1].bottom));
  cols.protect(rows,[70,120,340,970],500);
  assert.equal(cols.bands(rows), null);
  assert.equal(cols.bands(new Uint8Array(800).fill(1)),null);
  assert.equal(cols.bands(new Uint8Array(800).fill(7)),null);
});
for (const first of [false,true]) {
  test("all six page counts, label order, supplement mapping, link destinations and geometry; translation first="+first,async()=>{
    const bytes=await plain();
    for(const k of keys) {
      const doc=await render(bytes,k,first);
      const mono=k.endsWith("Mono"),spread=k.endsWith("Spread"),dual=k.endsWith("Dual"),col=k.startsWith("Column");
      assert.equal(doc.getPageCount(),dual ? 6 : 4,k);
      assert.equal(label(doc,0),dual && first ? "译 1":"iv", k);
      if(dual) assert.equal(label(doc,1),first?"iv":"译 1");
      assert.equal(label(doc,dual ? 4:2),"补 1–",k);
      const p=doc.getPage(0),width=col?220:400;
      assert.equal(p.getWidth(),spread ? width*2+14 : width,k);
      const annots=p.node.lookup(n("Annots"));
      assert.equal(annots.size(),spread?2:1);
      const link=annots.lookup(0);
      const dest=link.lookup(n("Dest"));
      assert.equal(dest.get(0),doc.getPage(dual ? (first ? 3 : 2) : 1).ref,k);
      const rect=link.lookup(n("Rect")).asArray().map(v=>v.asNumber());
      if(col) assert.ok(Math.abs(rect[0]-50)<.01 && Math.abs(rect[1]-225)<.01,k+" "+rect);
      if(mono) {
        const pageObjects=doc.context.enumerateIndirectObjects().filter(([,v])=>v instanceof PDFLib.PDFPageLeaf);
        assert.equal(pageObjects.length,4,"unreferenced original PDF pages should not be retained");
      }
    }
  });
}
test("single column text is included exactly once across clipping regions",async()=>{
  const doc=await render(await plain(),"ColumnMono");
  const forms = doc.getPage(0).node.Resources().lookup(n("XObject"));
  const regions=forms.entries().map(([,ref])=>PDFLib.arrayAsString(PDFLib.decodePDFRawStream(doc.context.lookup(ref)).decode()));
  assert.equal(regions.length,3);
  for(const [i,text] of ["Top1","West1","East1"].entries()) {
    const hex=Buffer.from(text).toString("hex").toUpperCase();
    assert.equal(regions.filter(s=>s.includes(hex)).length,1,text);
    assert.ok(regions[i].includes(hex),text);
  }
});
test("invalid page counts and cancellation stop before serialization",async()=>{
  const bytes=await plain();
  const type=out.settings().formats.find(t=>t.key==="Spread");
  await assert.rejects(out.render(bytes,pairs.slice(0,2),type,false,null,()=>{}),/页数已变化/);
  await assert.rejects(out.render(bytes,pairs,type,false,null,()=>{throw Error("cancelled");}),/cancelled/);
});
test("a Zotero ink annotation crossing a column boundary keeps both full pages intact",async()=>{
  const src=await PDFLib.PDFDocument.load(await plain());
  src.getPage(0).node.addAnnot(src.context.register(src.context.obj({
    Type:"Annot", Subtype:"Ink", Rect:[185,100,218,142], InkList:[[185,100,218,142]]
  })));
  const result=await render(await src.save(),"ColumnDual");
  assert.deepEqual(result.getPage(0).getSize(),{width:400,height:600});
  assert.equal(result.getPage(1).getWidth(),400);
  assert.equal(result.getPage(0).node.lookup(n("Annots")).size(),2);
  assert.equal(result.getPage(2).getWidth(),400);
});

const { FulltextSpread: spreads, FulltextPDF: pages } = env(all);
const { pagePrinter } = env(all, { File: { pathToFileURI: p => "file:///" + encodeURIComponent(p) } }).FulltextPDF._test;
test("the printer preserves light text over dark artwork without recoloring ordinary text",()=>{
  const fg=pages._test.foreground;
  assert.equal(fg({}),"color:#161616;");
  assert.equal(fg({color:"rgb(12,44,56)"}),"color:rgb(12,44,56);");
  assert.equal(fg({color:"rgb(229,241,253)",reverseInk:true}),"color:rgb(229,241,253);print-color-adjust:exact;");
  assert.equal(fg({color:"#ffffff"}),"color:#ffffff;print-color-adjust:exact;");
});

test("the local printer drops late pages, recovers with a fresh frame and reuses a good frame",async()=>{
  const opened=[], destroyed=[], printed=[];
  let count=0;
  const printer=pagePrinter(()=>{
    const id=++count;
    return {
      async load(path) {
        opened.push([id,path]);
        this.currentURI={spec:"file:///"+encodeURIComponent(id===2?"上页":path)};
        return id!==1;
      },
      async waitForDocument(){},
      browsingContext:{print(){printed.push(id);}},
      destroy(){destroyed.push(id);}
    };
  });
  for(const path of ["页 3","页 4"]) (await printer.open(path,path,()=>{})).print();
  assert.deepEqual(opened,[[1,"页 3"],[2,"页 3"],[3,"页 3"],[3,"页 4"]]);
  assert.deepEqual(printed,[3,3]);
  assert.deepEqual(destroyed,[1,2]);
  printer.destroy();printer.destroy();
  assert.deepEqual(destroyed,[1,2,3]);
});
test("local page recovery stops after three attempts or on cancellation",async()=>{
  let attempts=0,disposed=0;
  const lost=Error("actor destroyed");
  const printer=pagePrinter(()=>({
    async load(){if(++attempts===1)throw lost;return true;},
    async waitForDocument(){throw lost;},
    destroy(){disposed++;}
  }));
  await assert.rejects(printer.open("page",7,()=>{}),e=>e.cause===lost && e.message.includes("7"));
  assert.equal(attempts,3);assert.equal(disposed,3);
  await assert.rejects(printer.open("page",8,()=>{if(attempts>3)throw Error("cancelled");}),/cancelled/);
  assert.equal(attempts,4);assert.equal(disposed,4);
  printer.destroy();
  assert.equal(disposed,4);
});
test("the auxiliary index of a linearized PDF preserves its catalog, publisher information and document ID",()=>{
  const c=PDFLib.PDFContext.create(), Root=c.register(c.obj({Type:"Catalog"}));
  const Info=c.register(c.obj({Author:PDFLib.PDFString.of("Publisher")}));
  const ID=c.obj([PDFLib.PDFString.of("first"),PDFLib.PDFString.of("revision")]);
  const index=extra=>PDFLib.PDFXRefStreamParser.forStream(c.stream(Uint8Array.of(0,0,0,0),
    {Type:"XRef",Index:[0,1],W:[1,2,1],Size:16,...extra})).parseIntoContext();
  index({Root,Info,ID});
  index({});
  assert.deepEqual(c.trailerInfo,{Root,Info,ID,Encrypt:undefined});
  index({Info:null});
  assert.equal(c.trailerInfo.Info,undefined);
  index({Root,Info,ID});
  const next=c.register(c.obj({Type:"Catalog"}));
  index({Root:next});
  assert.equal(c.trailerInfo.Root,next);
  assert.equal(c.trailerInfo.Info,undefined);
  assert.equal(c.trailerInfo.ID,undefined);
});
test("mixed-case escapes in a publisher dictionary round-trip exactly once, including literal number signs",async()=>{
  const doc=await PDFLib.PDFDocument.create();doc.addPage();
  const parser=PDFLib.PDFObjectParser.forBytes(Buffer.from("<</CrossMarkDomains#5b1#5D(publisher.test)/Code#23ef(raw)>>"));
  const info=parser.parseObject();
  doc.context.trailerInfo.Info=doc.context.register(info);
  const after=await PDFLib.PDFDocument.load(await doc.save(),{updateMetadata:false});
  const fields=after.getInfoDict();
  assert.equal(fields.lookup(n("CrossMarkDomains[1]")).decodeText(),"publisher.test");
  assert.equal(fields.lookup(n("Code#23ef")).decodeText(),"raw");
  assert.deepEqual(fields.keys().map(k=>k.decodeText()),["CrossMarkDomains[1]","Code#ef"]);
});

test("local marks never substitute the exported page, synthesize a link or mutate a shared annotation array",async()=>{
  const doc=await PDFLib.PDFDocument.create(),original=doc.addPage([300,400]),other=doc.addPage([300,400]);
  const body=doc.context.register(doc.context.flateStream("1 2 m 5 5 l S\n"));
  original.node.set(n("Contents"),body);
  const link=doc.context.register(doc.context.obj({Type:"Annot",Subtype:"Link",Rect:[5,6,10,20],
    Dest:[other.ref,n("XYZ"),10,20,null]}));
  const list=doc.context.obj([link]);
  for(const p of [original,other])p.node.set(n("Annots"),list);
  const exportDoc=await PDFLib.PDFDocument.create(),e=exportDoc.addPage([300,400]);
  exportDoc.addPage([300,400]);
  e.drawText("This rewritten content must never be used");
  const ctx=exportDoc.context, key=PDFLib.PDFString.of("NOTE23");
  const marker=ctx.obj({Type:"Annot",Subtype:"Highlight",Rect:[8,10,70,18],"Zotero:Key":key,P:e.ref,
    AP:{N:ctx.register(ctx.flateStream("q Q",{Type:"XObject",Subtype:"Form",BBox:[0,0,62,8]}))}});
  const ref=ctx.register(marker);
  const popup=ctx.register(ctx.obj({Type:"Annot",Subtype:"Popup",Rect:[10,10,55,33],Parent:ref,P:e.ref}));
  marker.set(n("Popup"),popup);
  for(const r of [ref,popup,ctx.register(ctx.obj({Subtype:"Link",Rect:[1,1,4,4],"Zotero:Key":key})),
    ctx.register(ctx.obj({Subtype:"Text",Rect:[1,1,4,4],NM:PDFLib.PDFString.of("Zotero-OTHER")}))])e.node.addAnnot(r);
  assert.equal(pages._test.appendLocalMarks(doc,exportDoc,new Set(["NOTE23"])),1);
  assert.equal(original.node.get(n("Contents")),body);
  assert.equal(original.node.Annots().size(),3);
  assert.equal(original.node.Annots().get(0),link);
  assert.equal(other.node.Annots().size(),1);
  const note=original.node.Annots().lookup(1);
  assert.equal(note.get(n("P")),original.ref);
  assert.equal(note.lookup(n("Popup")).lookup(n("Parent")),note);
  assert.ok(note.lookup(n("AP")).lookup(n("N")) instanceof PDFLib.PDFStream);
  assert.equal(doc.context.enumerateIndirectObjects().filter(([,o])=>o instanceof PDFLib.PDFPageLeaf).length,2);
  assert.throws(()=>pages._test.appendLocalMarks(doc,exportDoc,new Set(["UNKNOWN"])),/批注/);
  assert.equal(original.node.Annots().size(),3);
});

for (const first of [false,true]) test("original button identity, inverted FitR, transparency and encoded page survive both layouts "+first,async()=>{
  const doc=await PDFLib.PDFDocument.create(),raw=doc.addPage([300,400]),twin=doc.addPage([300,400]);
  const ctx=doc.context;
  const stream=ctx.flateStream("1 2 m 5 5 l S\n"),original=Buffer.from(stream.getContents());
  raw.node.set(n("Contents"),ctx.register(stream));
  raw.node.set(n("Group"),ctx.obj({S:"Transparency",CS:"DeviceRGB",I:true}));
  const action=ctx.obj({S:"URI",URI:PDFLib.PDFString.of("https://example.org/update")});
  const widget=ctx.register(ctx.obj({Type:"Annot",Subtype:"Widget",FT:"Btn",Rect:[5,10,55,20],P:raw.ref,
    T:PDFLib.PDFString.of("Publication updates"),Ff:65536,A:action}));
  doc.catalog.set(n("AcroForm"),ctx.obj({Fields:[widget]}));
  const anchor=ctx.register(ctx.obj({Subtype:"Link",Rect:[20,220,50,230],Dest:[raw.ref,n("FitR"),15,390,279,8]}));
  raw.node.set(n("Annots"),ctx.obj([widget,anchor]));
  twin.drawText("Translation");
  const labels=pages.pageLabels(doc);
  labels.original(0,0); labels.translation(1,1,1); labels.finish();
  const wide=await renderWithPairs(doc,[{original:1,translation:2}],"Spread",first);
  function verify(document,shift) {
    const page=document.getPage(0),marks=page.node.Annots();
    assert.equal(marks.size(),2);
    assert.equal(marks.lookup(0),document.catalog.lookup(n("AcroForm")).lookup(n("Fields")).lookup(0));
    assert.equal(marks.lookup(0).get(n("P")),page.ref);
    assert.equal(marks.lookup(0).lookup(n("A")).lookup(n("URI")).decodeText(),"https://example.org/update");
    assert.deepEqual(marks.lookup(0).lookup(n("Rect")).asArray().map(x=>x.asNumber()),[5+shift,10,55+shift,20]);
    const dest=marks.lookup(1).lookup(n("Dest"));
    assert.equal(dest.get(0),page.ref);
    assert.deepEqual(dest.asArray().slice(2).map(x=>x.asNumber()),[15+shift,390,279+shift,8]);
  }
  verify(wide,first?314:0);
  const panels=wide.getPage(0).node.Resources().lookup(n("XObject"));
  const form=panels.lookup(panels.keys()[first?1:0]);
  assert.equal(String(form.dict.lookup(n("Group")).lookup(n("S"))),"/Transparency");
  assert.deepEqual(Buffer.from(form.getContents()),original);
  await spreads.restore(wide,false);
  const restored=await reload(wide);
  verify(restored,0);
  assert.equal(String(restored.getPage(0).node.lookup(n("Group")).lookup(n("S"))),"/Transparency");
  assert.deepEqual(Buffer.from(restored.getPage(0).node.Contents().getContents()),original);
});
test("a wide page preserves the exact logical byte sequence across compressed and plain source streams",async()=>{
  const doc=await PDFLib.PDFDocument.create(),page=doc.addPage([320,450]),ctx=doc.context;
  const parts=["q BT /F1 12 Tf (Fe","Co) T","j ET Q\n"];
  const font=await doc.embedFont("Helvetica");
  const resources=ctx.register(ctx.obj({Font:{F1:font.ref}}));
  page.node.set(n("Resources"),resources);
  page.node.set(n("Contents"),ctx.obj(parts.map((s,i)=>ctx.register(i===1?ctx.stream(s):ctx.flateStream(s)))));
  doc.addPage([320,450]).drawText("Translation");
  const labels=pages.pageLabels(doc);
  labels.original(0,0); labels.translation(1,1,1); labels.finish();
  const wide=await renderWithPairs(await reload(doc),[{original:1,translation:2}],"Spread",false);
  const objects=wide.getPage(0).node.Resources().lookup(n("XObject"));
  const form=objects.lookup(objects.keys()[0]);
  assert.equal(form.dict.get(n("Resources")).toString(),resources.toString());
  assert.equal(PDFLib.arrayAsString(PDFLib.decodePDFRawStream(form).decode()),parts.join(""));
  await spreads.restore(wide,false);
  assert.equal(contents((await reload(wide)).getPage(0)),parts.join(""));
});
const reload = async doc => PDFLib.PDFDocument.load(await doc.save({updateFieldAppearances:false}));
function contents(page) {
  const src = page.node.Contents();
  const parts = src instanceof PDFLib.PDFArray ? src.asArray().map((_,i)=>src.lookup(i)) : [src];
  return parts.map(stream=>PDFLib.arrayAsString(PDFLib.decodePDFRawStream(stream).decode())).join("\n");
}
for (const inputFirst of [false,true]) for (const outputFirst of [false,true]) {
  test("standalone spread -> paired pages, supplements, links and no hidden second panel " + inputFirst+"/"+outputFirst,async()=>{
    const wide=await render(await plain(),"Spread",inputFirst);
    const {pairs:actual,columns}=await spreads.restore(wide,outputFirst);
    assert.equal(columns,false);
    const file=await reload(wide);
    const rows=pages.pageLabels(file);
    assert.equal(file.getPageCount(),6);
    assert.equal(rows.isPaired(),true);
    assert.equal(rows.prefix(4),"补 1–1");
    assert.equal(rows.prefix(5),"补 1–2");
    assert.equal(label(file,0),outputFirst ? "译 1" : "iv");
    assert.equal(label(file,1),outputFirst ? "iv" : "译 1");
    assert.deepEqual(actual,comparison.pairsForLabels(Array.from({length:6},(_,i)=>rows.prefix(i))));
    for(const [i,page] of file.getPages().entries()){
      assert.deepEqual(page.getSize(),{width:400,height:600});
      const index=i<4 && outputFirst ? i^1 : i;
      const body=contents(page);
      for(let j=0;j<6;j++)assert.equal(body.includes(Buffer.from("West"+j).toString("hex").toUpperCase()),j===index);
      if(i<2) {
        const link=page.node.lookup(n("Annots")).lookup(0);
        assert.equal(link.get(n("P")),page.ref);
        assert.equal(link.lookup(n("Dest")).get(0),file.getPage(actual[1].original-1).ref);
        assert.deepEqual(link.lookup(n("Rect")).asArray().map(x=>x.asNumber()),[240,225,270,244]);
      }
    }
    const again=await renderWithPairs(file,actual,"Spread",!inputFirst);
    await spreads.restore(again,false);
    const last=await reload(again);
    assert.equal(last.getPageCount(),6);
    assert.ok(!contents(last.getPage(1)).includes("Panel-"));
    assert.ok(pages.pageLabels(last).isPaired());
  });
}
async function renderWithPairs(doc,actual,key,first) {
  const type=out.settings().formats.find(f=>f.key===key);
  return PDFLib.PDFDocument.load(await out.render(await doc.save(),actual,type,first,null,()=>{}));
}
test("column spread restores only each side's strips and keeps the upright page below them",async()=>{
  const doc=await render(await plain(),"ColumnSpread",true);
  const result=await spreads.restore(doc,false);
  assert.equal(result.columns,true);
  const file=await reload(doc);
  assert.equal(file.getPage(0).getWidth(),220);
  assert.equal(file.getPage(1).getHeight(),file.getPage(0).getHeight());
  assert.equal(file.getPage(2).getWidth(),400);
  for(const i of [0,1]){
    const page=file.getPage(i);
    const forms=page.node.Resources().lookup(n("XObject")).entries().map(([,ref])=>
      PDFLib.arrayAsString(PDFLib.decodePDFRawStream(file.context.lookup(ref)).decode()));
    assert.equal(forms.length,3);
    for(const part of ["Top","West","East"]) for(const j of [0,1]){
      const hex=Buffer.from(part+j).toString("hex").toUpperCase();
      assert.equal(forms.filter(f=>f.includes(hex)).length,Number(i===j));
    }
    assert.equal(page.node.lookup(n("Annots")).size(),1);
  }
});
test("legacy translation-first spread uses the translated XObject even with identical final references",async()=>{
  const original=await PDFLib.PDFDocument.load(await plain());
  const layer=original.context.formXObject([], {BBox:[0,0,1,1]});
  original.getPage(1).node.newXObject("Translation",original.context.register(layer));
  const doc=await render(await original.save(),"Spread",true);
  for(const page of doc.getPages())page.node.delete(n("ZBPDFSpread"));
  await spreads.restore(doc,false);
  const after=await reload(doc);
  assert.ok(contents(after.getPage(0)).includes(Buffer.from("Top0").toString("hex").toUpperCase()));
  assert.ok(contents(after.getPage(3)).includes(Buffer.from("Top3").toString("hex").toUpperCase()));
});
test("null horizontal destinations follow their panel without changing shared outline targets",async()=>{
  const doc=await render(await plain(),"Spread");
  const d=doc.context.obj([doc.getPage(1).ref,n("XYZ"),null,260,null]);
  const shared=doc.context.register(d);
  const first=doc.getPage(0);
  const annots=first.node.lookup(n("Annots"));
  annots.lookup(0).set(n("Dest"),shared);
  const right=annots.lookup(1);
  right.delete(n("Dest"));
  right.set(n("A"),doc.context.obj({S:"GoTo",D:shared}));
  doc.catalog.set(n("OpenAction"),shared);
  await spreads.restore(doc,true);
  const file=await reload(doc);
  const link=i=>file.getPage(i).node.lookup(n("Annots")).lookup(0);
  const translated=link(0).lookup(n("A")).lookup(n("D"));
  assert.equal(translated.get(0),file.getPage(2).ref);
  assert.equal(String(translated.get(2)),"null");
  assert.equal(link(1).lookup(n("Dest")).get(0),file.getPage(3).ref);
  assert.equal(file.catalog.lookup(n("OpenAction")).get(0),file.getPage(3).ref);
});
test("cross-divider marks and altered or unrelated wide pages fail before import",async()=>{
  const doc=await render(await plain(),"Spread");
  doc.getPage(0).node.addAnnot(doc.context.register(doc.context.obj({Subtype:"Ink",Rect:[380,35,441,55]})));
  await assert.rejects(spreads.restore(await reload(doc)),/批注横跨/);
  const unrelated=await PDFLib.PDFDocument.create();
  unrelated.addPage([814,600]).drawText("two columns");
  await assert.rejects(spreads.restore(await reload(unrelated)),/无法安全拆分/);
  const changed=await render(await plain(),"Spread");
  changed.getPage(1).drawText("added artwork");
  await assert.rejects(spreads.restore(await reload(changed)),/无法安全拆分/);
  const crop=await render(await plain(),"Spread");
  crop.getPage(0).setCropBox(40,0,774,600);
  await assert.rejects(spreads.restore(crop),/无法安全拆分/);
  const cancel=await render(await plain(),"Spread");
  await assert.rejects(spreads.restore(cancel,false,()=>{throw Error("cancelled");}),/cancelled/);
});
test("a stale supplement label never removes a distinct original",async()=>{
  const doc=await render(await plain(),"Spread");
  const nums=doc.catalog.lookup(n("PageLabels")).lookup(n("Nums"));
  nums.lookup(3).set(n("P"), PDFLib.PDFHexString.fromText("补 1"));
  nums.lookup(3).delete(n("S"));
  await assert.rejects(spreads.restore(doc),/无法安全拆分/);
});
test("an older paired PDF used as a source retains all panels with usable new page labels",async()=>{
  const doc=await render(await plain(),"Spread");
  const nums=doc.catalog.lookup(n("PageLabels")).lookup(n("Nums"));
  ["1","译 1","2","译 2"].forEach((s,i)=>{
    const row=nums.lookup(2*i+1);
    row.set(n("P"),PDFLib.PDFHexString.fromText(s));
    row.delete(n("S"));
  });
  for(const p of doc.getPages())p.node.delete(n("ZBPDFSpread"));
  assert.ok(pages.pageLabels(doc).isPaired());
  const {pairs:restored}=await spreads.restore(doc,false);
  assert.equal(doc.getPageCount(),8);
  assert.equal(restored.length,4);
  assert.ok(restored.every(p=>!p.supplement));
  assert.ok(pages.pageLabels(await reload(doc)).isPaired());
});
test("an empty original page stays empty, even when the translation is on the left",async()=>{
  const doc=await PDFLib.PDFDocument.create();
  doc.addPage([400,600]);
  doc.addPage([400,600]).drawText("only one layer");
  const tags=pages.pageLabels(doc);
  tags.original(0,0);tags.translation(1,1,1);tags.finish();
  const wide=await renderWithPairs(doc,[{original:1,translation:2}],"Spread",true);
  await spreads.restore(wide,false);
  const restored=await reload(wide);
  assert.equal(restored.getPageCount(),2);
  assert.equal(restored.getPage(0).node.Contents(),undefined);
  assert.equal(restored.getPage(0).getWidth(),400);
  assert.ok(contents(restored.getPage(1)).includes(Buffer.from("only one layer").toString("hex").toUpperCase()));
});
