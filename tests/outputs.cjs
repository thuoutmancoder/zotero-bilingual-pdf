const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const PDFLib = require("../src/vendor/pdf-lib.min.js");
const code = file => fs.readFileSync(path.join(__dirname, "../src", file), "utf8");
const names = ["fonts", "comparison", "columns", "slices", "fulltext", "spread", "output"];
const scripts = names.map(name => code(name + ".js")).join("\n");
const load = vm.runInThisContext("((PDFLib, Zotero, IOUtils, PathUtils) => {" + scripts +
  "\nreturn { FulltextComparison, FulltextColumns, FulltextOutput, FulltextSlices }; })");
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
      assert.ok(pane.includes('id="sfb-choose-structure"'));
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
