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
  "document-ai", "layout", "flow", "math-art", "table-art",
  "bitmap-math", "printed-math", "composition", "native",
  "destinations", "links"
]) {
  vm.runInContext(fs.readFileSync(path.join(srcDir, name + ".js"), "utf8"), ctx);
}

const box = (text, x, y, w = 200, size = 10, extra = {}) => ({
  text,
  rect: [x, y, x + w, y + size],
  box: [x, y, x + w, y + size],
  size,
  bold: false,
  italic: false,
  paragraphEnd: false,
  ...extra
});

test("v4.0.5 Pillar 1: scientific quantities and alloy lists are not display equations", () => {
  const T = ctx.FulltextText;
  assert.equal(T.isEquation("1 × 10<sup>−14</sup> atm."), false);
  assert.equal(T.isEquation("5 × 10<sup>−3</sup> Pa,"), false);
  assert.equal(T.isEquation("(Co<sub>70</sub>Cr<sub>15</sub>Fe<sub>7.5</sub>Ni<sub>7.5</sub>), M4 (Co<sub>55</sub>Cr<sub>30</sub>Fe<sub>7.5</sub>Ni<sub>7.5</sub>)"), false);
  assert.equal(T.isEquation("E = mc<sup>2</sup>"), true);
});

test("v4.0.5 Pillar 2: native unfinished continuity outranks noisy modelBreak", () => {
  const P = ctx.FulltextParagraphs;
  const a = box("Surface analysis of phosphated powder was performed using", 40, 100, 220, 8, {
    ai: { role: "text", score: 0.9 }
  });
  const b = box("scanning electron microscopy and energy dispersive spectroscopy.", 40, 111, 220, 8, {
    ai: { role: "text", score: 0.9 }
  });
  const dec = P.lineBoundary(a, b, {
    native: true,
    explicit: false,
    modelBreak: true,
    complete: false,
    indent: false,
    short: false
  });
  assert.equal(dec.join, true);
  assert.equal(dec.reason, "native");
});

test("v4.0.5 Pillar 3: seamTail allows short completing tail and citation tail", () => {
  const F = ctx.FulltextFlow;
  const line = (text, x, y, w = 220, size = 8) => box(text, x, y, w, size);
  const b1 = box("The phosphate film grew steadily across the entire powder surface during treatment and", 40, 700, 220, 8, {
    lines: [line("The phosphate film grew steadily across the", 40, 700, 220, 8), line("entire powder surface during treatment and", 40, 710, 220, 8)]
  });
  const b2 = box("the formed phosphate film on the surface gradually", 40, 720, 220, 8, {
    lines: [line("the formed phosphate film", 40, 720, 220, 8), line("on the surface gradually", 40, 730, 220, 8)]
  });
  const tail = box("thickened.", 300, 60, 50, 8, { lines: [line("thickened.", 300, 60, 50, 8)] });
  const r2 = box("This is the next complete paragraph describing the microstructure with plenty of text.", 300, 75, 220, 8, {
    lines: [line("This is the next complete paragraph describing", 300, 75, 220, 8), line("the microstructure with plenty of text.", 300, 85, 220, 8)]
  });
  const blocks = [b1, b2, tail, r2];
  const pages = [{ number: 1, texts: blocks.map(b => b.text), layout: { width: 600, height: 800, blocks, lines: [], refLines: [] } }];
  const plan = F.plan(pages);
  assert.ok(plan.groups.some(g => g.text.includes("gradually") && g.text.includes("thickened.")));
});

test("v4.0.5 Pillar 3b: cross-page citationTail works around float captions/tables (Paper 3 [22].)", () => {
  const F = ctx.FulltextFlow;
  const line = (text, x, y, w = 250, size = 8, extra = {}) => box(text, x, y, w, size, extra);
  const p1Lead = line("The polarizability of the powder is also reduced, thereby reducing the complex permittivity", 306, 482, 254, 8, {
    rect: [306, 482, 560, 500],
    lines: [
      line("The polarizability of the powder is also reduced,", 306, 482, 254, 8),
      line("thereby reducing the complex permittivity", 306, 492, 254, 8)
    ]
  });
  const p1Cap = line("Fig. 3. TEM images of FeSiCr@PFOTMS composites.", 165, 732, 268, 7.2, {
    lines: [line("Fig. 3. TEM images of FeSiCr@PFOTMS composites.", 165, 732, 268, 7.2)]
  });
  const p2Table = line("Table 1 Surface atomic percentages from XPS.", 37, 420, 228, 7.2, {
    lines: [line("Table 1 Surface atomic percentages from XPS.", 37, 420, 228, 7.2)]
  });
  const p2Cell = line("Atomic% Si2p C1s O1s Fe2p", 43, 434, 220, 7.2, { tableCell: true });
  const citeLine = line("[22].", 37, 508, 20, 8, { paragraphEnd: true });
  const p2Body = line("The curves of the real part of permittivity and imaginary part of permittivity are shown in Fig. 5.", 37, 518, 254, 8, {
    rect: [37, 518, 291, 536],
    lines: [
      line("The curves of the real part of permittivity and", 37, 518, 254, 8),
      line("imaginary part of permittivity are shown in Fig. 5.", 37, 528, 254, 8)
    ]
  });
  p1Cap.flowCaption = true;
  p2Table.flowCaption = true;
  const p1Blocks = [p1Lead, p1Cap];
  const p2Blocks = [p2Table, p2Body];
  const pages = [
    { number: 1, texts: p1Blocks.map(b => b.text), layout: { width: 595, height: 794, blocks: p1Blocks, lines: [...p1Lead.lines, ...p1Cap.lines], refLines: [] } },
    { number: 2, texts: p2Blocks.map(b => b.text), layout: { width: 595, height: 794, blocks: p2Blocks, lines: [...p2Table.lines, p2Cell, citeLine, ...p2Body.lines], refLines: [] } }
  ];
  const plan = F.plan(pages);
  assert.ok(plan.fragments.flat().some(f => f.block?.citationTail), "expected citationTail for [22].");
  assert.ok(plan.groups.some(g => g.text.includes("reducing the complex permittivity") && g.text.includes("[22].")));
});

test("v4.0.5 Pillar 2b: bulletTab preserves hanging tab stop on dash bullets and placementHint parses it", () => {
  const T = ctx.FulltextText;
  const L = ctx.PDFLayout;
  const g0 = ["-", 167.1, 553, 170.4, 563];
  const g1 = ["T", 188.3, 553, 194.2, 563];
  const row = {
    text: "- The alloy oxidation and chromia layer formation increased.",
    rect: [167.1, 553, 449.3, 563],
    size: 9.96,
    bold: false,
    italic: false,
    paragraphEnd: true,
    glyphBoxes: [g0, g1]
  };
  const groups = L.groupsForPage([row], 595, 842, new Set());
  assert.equal(groups[0].bulletTab, 21.2);
  const hint = T.placementHint(null, "padding-left:21.2pt;text-indent:-21.2pt;--zb-bullet:212;");
  assert.equal(hint.wrapPlan.bullet, 21.2);
});

test("v4.0.5 Pillar 4: XPS orbitals, chemical ions, and spaced/grouped panel labels stay upright", () => {
  const M = ctx.FulltextInlineMath;
  const styleText = (s, math = false) => M.stylePieces([{ text: s, style: "" }], { hasHan: true, math });
  const isItalic = (pieces, needle) => pieces.some(p => p.text === needle && (p.style || "").includes("italic"));

  assert.equal(isItalic(styleText("Fe2p和Cr2p光谱分析", false), "p"), false);
  assert.equal(isItalic(styleText("如图4 b和图5 a、b所示", false), "b"), false);
  assert.equal(isItalic(styleText("如图6 c所示", false), "c"), false);
  assert.equal(isItalic(styleText("SEM图像(a,b)显示", false), "a"), false);
  assert.equal(isItalic(styleText("SEM图像(a,b)显示", false), "b"), false);

  const ion = M.stylePieces([
    { text: "H", style: "" },
    { text: "+", tag: "sup", style: "" },
    { text: "离子浓度升高", style: "" }
  ], { hasHan: true, math: true });
  assert.equal(isItalic(ion, "H"), false);

  const xps = M.stylePieces([
    { text: "Cu 2p", style: "" },
    { text: "3/2", tag: "sub", style: "" },
    { text: "结合能", style: "" }
  ], { hasHan: true, math: true });
  assert.equal(isItalic(xps, "p"), false);
});

test("v4.0.5 Pillar 5: MathTime caron=beta and truncated SMP math code recovery", () => {
  const L = ctx.PDFLayout;
  assert.equal(L._test.decodeGlyphName("/caron", "OPJENO+OnemtmiguAAAA"), "β");
  assert.equal(L._test.legacyGlyph({ fontName: "OPJENO+OnemtmiguAAAA", c: "ˇ", u: "ˇ" }).c, "β");
  // 0xD6E5 is U+1D6E5 (MATHEMATICAL ITALIC CAPITAL DELTA) truncated to 16 bits.
  assert.equal(L._test.legacyGlyph({ fontName: "STIXMath-Italic", c: "\uD6E5", u: "\uD6E5" }).c, "Δ");
});

test("v4.0.5 Pillar 6: Further reading heading and Disclaimer/Publisher's Note endsSection", () => {
  const T = ctx.FulltextText;
  assert.equal(T.isReferencesHeading("Further reading"), true);
  assert.equal(T.isReferencesHeading("Additional reading"), true);

  const L = ctx.PDFLayout;
  const refHead = box("References", 40, 100, 80, 10, { lines: [] });
  const r1 = box("[1] A. Smith, J. Alloys Compd. 2020, 1, 100.", 40, 120, 260, 8);
  const r2 = box("[2] B. Jones, Acta Mater. 2021, 2, 200.", 40, 132, 260, 8);
  const disc = box("Disclaimer/Publisher’s Note: The statements, opinions and data contained in all publications are solely those of the individual author(s).", 40, 160, 500, 8);
  const sec = L.referenceLines([refHead, r1, r2, disc], 600, 800);
  assert.equal(sec.kept.has(r1), true);
  assert.equal(sec.kept.has(r2), true);
  assert.equal(sec.kept.has(disc), false);
});

test("v4.0.5 exp24: open-paren cross-page continuation (Paper 5 Bruker -> AXS)", () => {
  const F = ctx.FulltextFlow;
  const line = (text, x, y, w = 390, size = 10, extra = {}) => box(text, x, y, w, size, extra);
  const p1 = line("XRD was performed using Cu-Kα radiation (15-90°, 3 s, 0.015°/step, Advance D8, Bruker", 166, 740, 390, 10, {
    rect: [166, 740, 556, 765],
    lines: [
      line("XRD was performed using Cu-Kα radiation (15-90°, 3 s,", 166, 740, 390, 10, { lines: [] }),
      line("0.015°/step, Advance D8, Bruker", 166, 755, 390, 10, { lines: [] })
    ]
  });
  const p2 = line("AXS, Karlsruhe, Germany). Rietveld refinements were performed using Topas version 6.", 166, 98, 390, 10, {
    rect: [166, 98, 556, 123],
    lines: [
      line("AXS, Karlsruhe, Germany). Rietveld refinements", 166, 98, 390, 10, { lines: [] }),
      line("were performed using Topas version 6.", 166, 113, 390, 10, { lines: [] })
    ]
  });
  const pages = [
    { number: 1, texts: [p1.text], layout: { width: 595, height: 842, blocks: [p1], lines: p1.lines, refLines: [] } },
    { number: 2, texts: [p2.text], layout: { width: 595, height: 842, blocks: [p2], lines: p2.lines, refLines: [] } }
  ];
  const plan = F.plan(pages);
  assert.ok(plan.groups.some(g => g.text.includes("Advance D8, Bruker") && g.text.includes("AXS, Karlsruhe, Germany)")));
});

test("v4.0.5 exp24: line-start ΔG0 + subscript prose join (Paper 8 P3)", () => {
  const R = ctx.FulltextReading;
  const a = { text: "ΔG<sup>0</sup>", rect: [305.8, 112.6, 322.5, 123.6], size: 10, paragraphEnd: true };
  const b = { text: "<sub>H2,oxidation</sub> is the standard Gibbs free energy change for the", rect: [319.0, 114.5, 544.2, 127.2], size: 10, paragraphEnd: false };
  const out = R.framedRows([a, b], { frames: [] }, 595);
  assert.equal(out.length, 1);
  assert.ok(out[0].text.includes("ΔG<sup>0</sup><sub>H2,oxidation</sub> is the standard Gibbs"), "got: " + out[0].text);
});

test("v4.0.5 exp24: inline bold instrument line stays in body paragraph (Paper 2 P2)", () => {
  const L = ctx.PDFLayout;
  const rows = [
    { text: "The surface analysis of phosphated powder were characterized by", rect: [49.6, 243.8, 288.7, 252.6], size: 7.97, bold: false, italic: false, paragraphEnd: false },
    { text: "scanning electron microscopy and energy dispersive analyzer", rect: [37.6, 254.2, 288.7, 263.1], size: 7.97, bold: false, italic: false, paragraphEnd: false },
    { text: "(SEM&EDS, JSM-6380LV/GENESIS 2000). The phosphating film on", rect: [37.6, 264.7, 288.7, 273.5], size: 7.97, bold: true, italic: false, paragraphEnd: false },
    { text: "the surface of FeSiCr powder was investigated by Fourier Transform", rect: [37.6, 275.2, 288.7, 284.0], size: 7.97, bold: false, italic: false, paragraphEnd: false }
  ];
  const groups = L.groupsForPage(rows, 595, 794, new Set());
  assert.equal(groups.length, 1);
  assert.equal(groups[0].bold, false);
});
