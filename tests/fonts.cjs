const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const config = new Map();
const src = name => readFileSync(path.join(__dirname, "../src", name + ".js"), "utf8");
const ctx = vm.createContext({
  pref(name, value) { config.set(name.slice("extensions.zotero.".length), value); },
  Zotero: { Prefs: { get: name => config.get(name) } }
});
for (const name of ["science","math-document","scientific-spans","prefs", "fonts", "inline-math", "text", "output"]) vm.runInContext(src(name), ctx);
const { FulltextFonts: fonts, FulltextText: text, FulltextOutput: output } = ctx;

test("default fonts, supported pairs and snapshots are independent of provider settings", () => {
  const initial = output.settings();
  assert.equal(initial.fontStyle, fonts.style("SimSun", "Times New Roman"));
  for (const zh of fonts.chinese.keys()) for (const en of fonts.english.keys()) {
    const style = fonts.style(zh, en);
    assert.ok(style.startsWith('font-family:"' + en + '"'));
    assert.ok(style.includes('--sfb-cjk:"' + zh + '"'));
  }
  config.set("bilingualPDF.fontChinese", "FangSong");
  config.set("bilingualPDF.fontEnglish", "Microsoft YaHei");
  assert.equal(output.settings().fontStyle, fonts.style("FangSong", "Microsoft YaHei"));
  assert.equal(initial.fontStyle, fonts.style());
  assert.equal(fonts.style("invalid","</style><img>"),fonts.style());
});

test("Chinese, Latin, Greek, formula digits and variation selectors retain their original text", () => {
  const input = "磁性（FeSiCr）μ′ = 4.62 emu g−1。𠀀\u{E0100}颗粒";
  const spans = Array.from(fonts.segments(input));
  assert.equal(spans.map(p=>p.text).join(""),input);
  assert.equal(spans.filter(p=>p.style).map(p=>p.text).join(""), "磁性（）。𠀀\u{E0100}颗粒");
  assert.equal(spans.filter(p=>!p.style).map(p=>p.text).join(""), "FeSiCrμ′ = 4.62 emu g−1");
  const formula = "饱和磁化强度 M<sub>s</sub> 为 182.2 emu g<sup>−1</sup>。";
  assert.equal(text.normalize(formula), formula);
  assert.ok(!text.maskFormulas(formula).input.includes("font-family"));
  const html = text.html(formula);
  assert.match(html, /<sub style="[^"]*vertical-align:-0.25em[^"]*">s<\/sub>/);
  assert.match(html, /<sup style="[^"]*vertical-align:0.38em[^"]*">−1<\/sup>/);
  assert.equal(html.replace(/<[^>]+>/g,""),text.plain(formula));
  assert.ok(text.html("中文<img src='bad'>").includes("&lt;img"));
});

test("measured and printed runs are identical and only formula groups trigger wrapping rules", () => {
  const doc = {
    createTextNode(value) { return { markup: value }; },
    createElementNS(_ns, tag) {
      return { ownerDocument: doc, children: [], style: {}, appendChild(node) { this.children.push(node); },
        get markup() {
          const content = this.textContent || this.children.map(c=>c.markup).join("");
          return tag ? '<' + tag + ' style="' + this.style.cssText + '">' + content + '</' + tag + '>' : content;
        }
      };
    }
  };
  for (const [value, math] of [["双栏论文。",false], ["饱和磁化强度 M<sub>s</sub> 为 182.2 emu g<sup>−1</sup>。",true],
      ["English text",false],["数值 5.5 × 10<sup>18</sup> s<sup>−1</sup>。",true],
      ["振幅 A<sub>1</sub> = √(rA<sub>0</sub><sup>2</sup>)。",true],
      ["自由能 ΔG<sup>0</sup> = G<sub>MO2(s)</sub><sup>0</sup>。",true]]) {
    const probe = doc.createElementNS("", "");
    assert.equal(text.setContents(probe, value), math, value);
    assert.equal(probe.markup, text.html(value));
  }
});
