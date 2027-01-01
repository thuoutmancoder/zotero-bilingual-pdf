const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const PDFLib = require("../src/vendor/pdf-lib.min.js");

const scripts = ["paragraphs","line-breaker","vision","comparison", "fulltext", "spread"].map(name =>
  readFileSync(path.join(__dirname, "../src", name + ".js"), "utf8"));
const { FulltextComparison, FulltextSpread, FulltextPDF } = vm.runInThisContext(
  "(PDFLib => {" + scripts.join("\n") + "\nreturn { FulltextComparison, FulltextSpread, FulltextPDF }; })"
)(PDFLib);
const json = value => JSON.parse(JSON.stringify(value));

test("comparison recognizes the translation page labels and their original supplements", () => {
  assert.deepEqual(json(FulltextComparison.pairsForLabels(["iv", "译 1", "v", "译 2", "补 2–1", "补 2–2", "补 1"])), [
    { original: 1, translation: 2 }, { original: 3, translation: 4 },
    { original: 3, translation: 5, supplement: true }, { original: 3, translation: 6, supplement: true },
    { original: 1, translation: 7, supplement: true }
  ]);
  for (const labels of [null, [], ["1", "2"], ["1", "译 1", "3"], ["1", "译 1", "补 2"], ["1", "译 2"]]) {
    assert.equal(FulltextComparison.pairsForLabels(labels), null);
  }
});

test("PDF re-import checks the complete sequence of labels, not a name or a single page",async()=>{
  const {PDFName,PDFHexString,PDFDocument}=PDFLib;
  async function paired(labels){
    const doc=await PDFDocument.create(),nums=[];
    for (const [index,label] of labels.entries()) {
      doc.addPage([120,180]);
      if(label!=null)nums.push(index,doc.context.obj(label ? {P:PDFHexString.fromText(label)} : {S:"D"}));
    }
    doc.catalog.set(PDFName.of("PageLabels"),doc.context.obj({Nums:nums}));
    return FulltextPDF.pageLabels(await PDFDocument.load(await doc.save())).isPaired();
  }
  assert.equal(await paired(["","译 1","","译 2","补 1"]),true);
  assert.equal(await paired(["Translation 1","","Translation 2",""]),true);
  for(const list of [["","译 1",null,null],["译 1","译 2"],["","译 1","","译 5"],["Figure 2",null,null]]){
    assert.equal(await paired(list),false);
  }
});
test("parallel PDF exports rotated and cropped pages with transformed ink and working links", async () => {
  const { PDFDocument, PDFName, PDFArray, PDFDict, PDFHexString, degrees } = PDFLib;
  const doc = await PDFDocument.create();
  const left = doc.addPage([200, 300]), right = doc.addPage([180, 260]);
  left.setCropBox(10, 20, 180, 260);
  left.setRotation(degrees(90));
  const n = key => PDFName.of(key);
  left.node.set(n("UserUnit"), doc.context.obj(1.25));
  left.drawText("Original text", { x: 25, y: 80 });
  right.drawText("Translated text", { x: 25, y: 80 });
  const nms = doc.context.obj({
    Names: [PDFHexString.fromText("right"), [right.ref, n("XYZ"), 20, 240, null]]
  });
  doc.catalog.set(n("Names"), doc.context.obj({ Dests: nms }));
  const annotation = attrs => left.node.addAnnot(doc.context.register(doc.context.obj(attrs)));
  annotation({ Type: "Annot", Subtype: "Ink", Rect: [30, 40, 100, 70], InkList: [[30, 40, 100, 70]] });
  annotation({ Type: "Annot", Subtype: "Link", Rect: [30, 40, 100, 70], Dest: [right.ref, n("XYZ"), 20, 240, null] });
  doc.catalog.set(n("PageLabels"), doc.context.obj({
    Nums: [0, { P: PDFHexString.fromText("iv") }, 1, { P: PDFHexString.fromText("译 1") }]
  }));
  await FulltextSpread.compose(doc, FulltextComparison.pairsForLabels(["iv", "译 1"]));
  const saved = await PDFDocument.load(await doc.save());
  assert.equal(saved.getPageCount(), 1);
  const page = saved.getPage(0);
  assert.deepEqual(page.getSize(), { width: 519, height: 260 });
  assert.equal(page.getRotation().angle, 0);
  const annots = page.node.lookup(n("Annots"), PDFArray);
  assert.equal(annots.size(), 2);
  const ink = annots.lookup(0, PDFDict), link = annots.lookup(1, PDFDict);
  const values = array => Array.from(array.asArray(), value => value.asNumber());
  assert.deepEqual(values(ink.lookup(n("Rect"), PDFArray)), [25, 147.5, 62.5, 235]);
  assert.deepEqual(values(ink.lookup(n("InkList"), PDFArray).lookup(0, PDFArray)), [25, 235, 62.5, 147.5]);
  const dest = link.lookup(n("Dest"), PDFArray);
  assert.equal(dest.get(0), page.ref);
  assert.equal(dest.get(1).asString(), "/XYZ");
  assert.deepEqual(Array.from(dest.asArray().slice(2, 4), value => value.asNumber()), [359, 240]);
  const named = saved.catalog.lookup(n("Names"), PDFDict).lookup(n("Dests"), PDFDict)
    .lookup(n("Names"), PDFArray).lookup(1, PDFArray);
  assert.equal(named.get(0), page.ref);
  assert.deepEqual(Array.from(named.asArray().slice(2, 4), value => value.asNumber()), [359, 240]);
  const labels = saved.catalog.lookup(n("PageLabels"), PDFDict).lookup(n("Nums"), PDFArray);
  assert.equal(labels.lookup(1, PDFDict).lookup(n("P"), PDFHexString).decodeText(), "iv");

  await FulltextSpread.restore(saved);
  const restored = await PDFDocument.load(await saved.save());
  const original = restored.getPage(0), translation = restored.getPage(1);
  assert.equal(original.getRotation().angle, 90);
  assert.deepEqual(original.getCropBox(), {x:10,y:20,width:180,height:260});
  assert.equal(original.node.lookup(n("UserUnit")).asNumber(), 1.25);
  assert.deepEqual(translation.getSize(), {width:180,height:260});
  const marks = original.node.lookup(n("Annots"),PDFArray);
  assert.deepEqual(values(marks.lookup(0).lookup(n("Rect"))),[30,40,100,70]);
  assert.deepEqual(values(marks.lookup(0).lookup(n("InkList")).lookup(0)),[30,40,100,70]);
  const target = marks.lookup(1).lookup(n("Dest"));
  assert.equal(target.get(0),translation.ref);
  assert.deepEqual(target.asArray().slice(2,4).map(v => v.asNumber()),[20,240]);
  const namedTarget = restored.catalog.lookup(n("Names")).lookup(n("Dests")).lookup(n("Names")).lookup(1);
  assert.equal(namedTarget.get(0),translation.ref);
  assert.deepEqual(namedTarget.asArray().slice(2,4).map(v => v.asNumber()),[20,240]);
});
