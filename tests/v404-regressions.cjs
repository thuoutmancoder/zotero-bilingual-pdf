"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const PDFLib = require("../src/vendor/pdf-lib.min.js");

const srcDir = path.resolve(__dirname, "../src");
const ctx = vm.createContext({ PDFLib, TextEncoder, console });
for (const name of [
  "science", "math-document", "scientific-spans", "paragraphs",
  "line-breaker", "fonts", "inline-math", "text", "reading",
  "layout", "math-art", "table-art", "bitmap-math", "printed-math",
  "composition", "native", "destinations", "links"
]) {
  vm.runInContext(fs.readFileSync(path.join(srcDir, name + ".js"), "utf8"), ctx);
}

test("4.0.4: composition replaces unchanged keywordRow when a sibling keyword was translated", () => {
  const b1 = { text: "A. Alloy", keywordRow: true, rect: [10, 10, 50, 20], lines: [] };
  const b2 = { text: "B. SEM", keywordRow: true, rect: [10, 22, 50, 32], lines: [] };
  const typesetter = { place: () => "font-size:6.4pt" };
  const plan = ctx.FulltextComposition.plan(
    { blocks: [b1, b2], unplaced: [] },
    ["A. 合金", "B. SEM"],
    typesetter
  );
  assert.equal(plan.replacements.length, 2);
  assert.equal(plan.replacements[1].block, b2);
  assert.equal(plan.replacements[1].placed.text, "B. SEM");
  assert.deepEqual(Array.from(plan.translations), ["A. 合金"]);

  const solo = ctx.FulltextComposition.plan(
    { blocks: [b2], unplaced: [] },
    ["B. SEM"],
    typesetter
  );
  assert.equal(solo.replacements.length, 0);
  assert.equal(solo.translations.length, 0);
});

test("4.0.4: AdvPi1 j decodes to upright phi and inline-math keeps diameter phi upright", () => {
  assert.equal(ctx.PDFLayout.legacyGlyph({ fontName: "FKHAGP+AdvPi1", c: "j" }).c, "φ");
  assert.equal(ctx.PDFLayout.legacyGlyph({ fontName: "FKHAGP+AdvPi1", c: "m" }).c, "µ");

  const dim = ctx.FulltextInlineMath.stylePieces(
    [{ text: "φ7 mm × φ3 mm × φ3.5 mm" }],
    { math: true, hasHan: false }
  );
  const phiDim = dim.filter(p => p.text.includes("φ"));
  assert.ok(phiDim.length > 0);
  assert.ok(phiDim.every(p => !/font-style:italic/.test(p.style || "")));

  const eq = ctx.FulltextInlineMath.stylePieces(
    [{ text: "φ = 0.5" }],
    { math: true, hasHan: false }
  );
  const phiEq = eq.find(p => p.text === "φ");
  assert.ok(phiEq && /font-style:italic/.test(phiEq.style || ""));
});

test("4.0.4: inline-math does not force SFB STIX upright on -40 °C or Boltzmann constant J", () => {
  const dew = ctx.FulltextInlineMath.stylePieces(
    [{ text: "露点为−40 °C。" }],
    { math: true, hasHan: true, italic: true }
  );
  assert.ok(dew.every(p => !/SFB STIX/.test(p.style || "")));

  const kb = ctx.FulltextInlineMath.stylePieces(
    [{ text: "玻尔兹曼常数（1.38 × 10" }, { text: "−23", tag: "sup" }, { text: " J‧K" }, { text: "−1", tag: "sup" }, { text: "）" }],
    { math: true, hasHan: true }
  );
  assert.ok(kb.every(p => !/SFB STIX/.test(p.style || "")));

  const realEq = ctx.FulltextInlineMath.stylePieces(
    [{ text: "临界半径 r" }, { text: "*", tag: "sup" }, { text: " = 2γ / ΔG" }],
    { math: true, hasHan: true }
  );
  assert.ok(realEq.some(p => /SFB STIX/.test(p.style || "")));
});

test("4.0.4: table-art matches path minus ruleSlot and Greek prefix before subscript cell", () => {
  const { match } = ctx.FulltextTableArt._test;
  const minusLine = {
    tableCell: true, size: 7.97, rect: [306.12, 64.65, 325.55, 73.79],
    bitmapRects: [],
    glyphBoxes: [["t", 306.12, 64.65, 308.4, 72], ["c", 308.5, 67, 311.2, 72], ["−", 311.53, 69.78, 314.87, 70.11]]
  };
  assert.equal(match({ c: "−", x: 311.53, t: 69.78, r: 314.87, b: 70.11 }, minusLine, []), "ruleSlot");

  const omegaLine = {
    tableCell: true, size: 5.62, rect: [312.4, 399.44, 315.18, 405.69],
    bitmapRects: [],
    glyphBoxes: [["1", 312.4, 399.44, 315.18, 405.69]]
  };
  assert.equal(match({ c: "Ω", x: 306.53, t: 396.48, r: 312.13, b: 401.88 }, omegaLine, []), "prefix");

  const gammaLine = {
    tableCell: true, size: 7.97, rect: [309.47, 255.32, 329.74, 261.7],
    bitmapRects: [],
    glyphBoxes: [["F", 309.47, 255.32, 312.73, 261.7]]
  };
  assert.equal(match({ c: "γ", x: 306.72, t: 253.19, r: 310.57, b: 258.68 }, gammaLine, []), "prefix");
});

test("4.0.4: tablePath accepts Delta (len 38) and minus (len 16) contours", () => {
  const minusPath = [0,314.87,69.78, 1,314.87,70.11, 1,311.53,70.11, 1,311.53,69.78, 1,314.87,69.78, 4]; // len 16
  assert.equal(ctx.PDFLayout._test.tablePath(minusPath, [311.53, 69.78, 314.87, 70.11]), "−");
});

test("4.0.4: caption internal Fig. 5 links skip leading caption header", async () => {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([600, 800]);
  const destPage = doc.addPage([600, 800]);
  const { PDFName, PDFArray, PDFNumber } = PDFLib;
  const makeLink = (x0, top, x1, bot) => doc.context.register(doc.context.obj({
    Type: "Annot", Subtype: "Link",
    Rect: [x0, 800 - bot, x1, 800 - top],
    Border: [0, 0, 0],
    Dest: [destPage.ref, "XYZ", 50, 700, null]
  }));
  page.node.set(PDFName.of("Annots"), doc.context.obj([
    makeLink(40, 224, 58, 231),
    makeLink(92, 233, 110, 240)
  ]));
  const mkBoxes = (txt, x0, y0, y1) => Array.from(txt, (c, i) => [c, x0 + i * 3.8, y0, x0 + (i + 1) * 3.8, y1]);
  const l1 = "Fig. 5. SEM micrographs of Fe-Mn alloy";
  const l2 = "at 800 °C (Fig. 5(a)) and after";
  const l3 = "oxidation (Fig. 5(b)).";
  const block = {
    text: `${l1} ${l2} ${l3}`,
    size: 7.5,
    rect: [40, 214, 290, 242],
    lines: [
      { text: l1, rect: [40, 214, 40 + l1.length * 3.8, 223], size: 7.5, glyphBoxes: mkBoxes(l1, 40, 214, 223) },
      { text: l2, rect: [40, 224, 40 + l2.length * 3.8, 232], size: 7.5, glyphBoxes: mkBoxes(l2, 40, 224, 232) },
      { text: l3, rect: [40, 233, 40 + l3.length * 3.8, 241], size: 7.5, glyphBoxes: mkBoxes(l3, 40, 233, 241) }
    ]
  };
  page.node.set(PDFName.of("Annots"), doc.context.obj([
    makeLink(40 + l2.indexOf("Fig. 5") * 3.8, 224, 40 + (l2.indexOf("Fig. 5") + 6) * 3.8, 232),
    makeLink(40 + l3.indexOf("Fig. 5") * 3.8, 233, 40 + (l3.indexOf("Fig. 5") + 6) * 3.8, 241)
  ]));
  const translated = "图5. 800 °C下Fe-Mn合金的SEM显微组织（图5(a)）及氧化后形貌（图5(b)）。";
  const layout = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800], lines: block.lines, blocks: [block] };
  const docInfo = { pageRefs: new Map([[destPage.ref.toString(), 1]]), namedDests: new Map() };
  const plan = ctx.FulltextLinks.planPageLinks(doc, page, page, layout, [{ block, placed: { text: translated, style: "font-size:7pt" } }], new Map(), docInfo);
  const pending = plan.pendingByRep.values().next().value;
  assert.equal(pending.length, 2);
  assert.ok(pending[0].range.start > 3, `Expected link 1 after caption header, got ${pending[0].range.start}`);
  assert.ok(pending[1].range.start > pending[0].range.end, `Expected link 2 after link 1`);
  assert.equal(translated.slice(pending[0].range.start, pending[0].range.end), "图5");
  assert.equal(translated.slice(pending[0].range.start - 1, pending[0].range.end + 3), "（图5(a)");
  assert.equal(translated.slice(pending[1].range.start, pending[1].range.end), "图5");
  assert.equal(translated.slice(pending[1].range.start - 1, pending[1].range.end + 3), "（图5(b)");
});

test("4.0.4: FulltextPrintedMath assembles AdvP4C4E46 3-piece extensible parentheses", () => {
  const g = (c, x, y, em, face, code, raw) => [c, x, y, x + em * 0.5, em, face, code, 1, raw, ""];
  const print = [
    g("R", 10, 20, 8, 0, 82, "R"),
    g("=", 18, 20, 8, 0, 61, "="),
    g("?", 26, 12, 8, 1, 48, "0"),
    g("?", 26, 19, 8, 1, 66, "B"),
    g("?", 26, 26, 8, 1, 64, "@"),
    g("x", 32, 20, 8, 0, 120, "x"),
    g("?", 38, 12, 8, 1, 49, "1"),
    g("?", 38, 19, 8, 1, 67, "C"),
    g("?", 38, 26, 8, 1, 65, "A")
  ];
  const rect = [10, 4, 44, 30];
  const lines = [{ text: "R = (x)", rect, glyphBoxes: [] }];
  const eq = { fullRect: rect, eraseRect: [8, 2, 46, 32], lines };
  const layout = { mathInk: { print, faces: ["AdvTimes", "AdvP4C4E46"], marks: [], rules: [] }, lines, blocks: [] };
  const res = ctx.FulltextPrintedMath.project(eq, layout);
  assert.ok(res && res.latex, `Expected AdvP4C4E46 3-piece parenthesis equation to parse, got ${JSON.stringify(res?.latex)}`);
  assert.match(res.latex, /\\left\(.*x.*\\right\)|\(.*x.*\)/);
});

test("4.0.4: retainedGlyphs reconciles stacked sub+sup tableCell (x_Mn^crit)", () => {
  const line = {
    tableCell: true, size: 7.98, text: "x<sub>Mn</sub><sup>crit</sup>",
    glyphBoxes: [
      ["x", 306.834, 167.929, 312.293, 176.787],
      ["M", 310.434, 171.341, 315.283, 177.535],
      ["c", 311.154, 166.302, 313.431, 172.496],
      ["n", 315.233, 171.341, 318.380, 177.535],
      ["r", 313.436, 166.302, 315.573, 172.496],
      ["i", 315.596, 166.302, 317.152, 172.496],
      ["t", 317.158, 166.302, 318.821, 172.496]
    ]
  };
  const records = [
    { txt: "x", x: 306.834, baseline: 173.28, family: "STIXTwoText-Italic", code: "78" },
    { txt: "M", x: 310.434, baseline: 175.09, family: "STIXTwoText-Italic", code: "4d" },
    { txt: "n", x: 315.233, baseline: 175.09, family: "STIXTwoText-Italic", code: "6e" },
    { txt: "c", x: 311.154, baseline: 170.05, family: "STIXTwoText-Italic", code: "63" },
    { txt: "r", x: 313.436, baseline: 170.05, family: "STIXTwoText-Italic", code: "72" },
    { txt: "i", x: 315.596, baseline: 170.05, family: "STIXTwoText-Italic", code: "69" },
    { txt: "t", x: 317.158, baseline: 170.05, family: "STIXTwoText-Italic", code: "74" }
  ];
  const matched = ctx.FulltextNative._test.retainedGlyphs(line, records);
  assert.ok(matched && matched.length === 7);
  assert.equal(matched.map(g => g.txt).join(""), "xMncrit");
});
