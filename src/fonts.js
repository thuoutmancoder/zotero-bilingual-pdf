"use strict";

// Shared by the preferences preview, the typesetter and the PDF printer.
// Only catalog entries can reach inline CSS, even if a preference was edited by hand.
var FulltextFonts = (() => {
  const chinese = new Map([
    ["SimSun", "宋体"], ["Microsoft YaHei", "微软雅黑"], ["FangSong", "仿宋"],
    ["KaiTi", "楷体"], ["SimHei", "黑体"], ["DengXian", "等线"],
    ["Songti SC", "宋体-简"], ["PingFang SC", "苹方-简"], ["Kaiti SC", "楷体-简"],
    ["STFangsong", "华文仿宋"], ["Heiti SC", "黑体-简"],
    ["Noto Serif SC", "Noto Serif SC"], ["Noto Sans SC", "Noto Sans SC"],
    ["Noto Serif CJK SC", "思源宋体（Noto）"], ["Noto Sans CJK SC", "思源黑体（Noto）"]
  ]);
  const english = new Map([
    ["Times New Roman", "Times New Roman"], ["Arial", "Arial"], ["Microsoft YaHei", "微软雅黑"],
    ["Calibri", "Calibri"], ["Cambria", "Cambria"], ["Georgia", "Georgia"],
    ["Segoe UI", "Segoe UI"], ["Verdana", "Verdana"], ["Times", "Times"],
    ["Helvetica Neue", "Helvetica Neue"], ["Helvetica", "Helvetica"], ["Palatino", "Palatino"],
    ["Avenir Next", "Avenir Next"], ["PingFang SC", "苹方-简"]
  ]);
  const serif = new Set(["SimSun", "FangSong", "KaiTi", "Noto Serif SC", "Times New Roman", "Cambria", "Georgia",
    "Songti SC", "STFangsong", "Kaiti SC", "Noto Serif CJK SC", "Times", "Palatino"]);
  const alternate = new Map([
    ["SimSun", "Songti SC"], ["FangSong", "STFangsong"], ["KaiTi", "Kaiti SC"],
    ["Times New Roman", "Times"], ["Arial", "Helvetica"], ["Microsoft YaHei","PingFang SC"],
    ["Songti SC","SimSun"], ["PingFang SC","Microsoft YaHei"], ["Kaiti SC","KaiTi"],
    ["STFangsong","FangSong"], ["Heiti SC","SimHei"]
  ]);

  function stack(font, cjk) {
    const roman = serif.has(font);
    const names = [font, alternate.get(font)];
    if (cjk) {
      if (roman) names.push("SimSun", "Songti SC", "Noto Serif SC", "Noto Serif CJK SC");
      names.push("Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Noto Sans CJK SC");
    } else {
      if (roman) names.push("Times New Roman", "Times", "Liberation Serif");
      else names.push("Arial", "Helvetica", "Liberation Sans");
      names.push("Cambria Math", "STIX Two Math", "STIXGeneral", "Segoe UI Symbol", "Apple Symbols");
    }
    return [...new Set(names.filter(Boolean))];
  }
  function family(font, cjk) {
    const roman = serif.has(font);
    return stack(font,cjk).map(name => '"' + name + '"').join(",") +
      (roman ? ",serif" : ",sans-serif");
  }

  function style(zh, en) {
    if (!chinese.has(zh)) zh = "SimSun";
    if (!english.has(en)) en = "Times New Roman";
    // Gecko's PDF printer can silently drop synthetic bold (notably
    // SimSun and FangSong). Use a static bold font for labels. Some
    // variable fonts are outlined by Gecko and then cannot be selected.
    const strong=/^(?:Microsoft YaHei|DengXian|Songti SC|PingFang SC|Kaiti SC|Heiti SC|Noto (?:Serif|Sans)(?: CJK)? SC)$/.test(zh) ? family(zh,true) :
      zh === "STFangsong" ? family("Songti SC",true) :
      '"Microsoft YaHei","DengXian","PingFang SC","Noto Sans CJK SC","Noto Sans SC","SimHei",sans-serif';
    return "font-family:" + family(en, false) + ";--sfb-cjk:" + family(zh, true) +
      ";--sfb-strong:" + strong + ";";
  }

  // A single fallback list cannot select Chinese independently when the
  // English font also contains Han glyphs (e.g. Microsoft YaHei).
  const cjkStyle = "font-family:var(--sfb-cjk,inherit);";
  const cjkRun = /((?:[\p{Script=Han}\p{Script=Bopomofo}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6“”‘’…][\uFE00-\uFE0F\u{E0100}-\u{E01EF}]*)+)/u;
  function* segments(value) {
    for (const [index, text] of value.split(cjkRun).entries()) {
      if (text) yield { text, style: index % 2 ? cjkStyle : "" };
    }
  }

  // Local family enumeration never leaves the preferences pane. Restrict
  // what is displayed to the catalog. Use font aliases for localized Macs.
  const aliases = {
    "Songti SC":["宋体-简","宋体-简体","宋体 简"], "PingFang SC":["苹方-简","苹方 简"],
    "Kaiti SC":["楷体-简","楷体 简"], STFangsong:["华文仿宋"],
    "Heiti SC":["黑体-简"], SimSun:["宋体"], FangSong:["仿宋"], KaiTi:["楷体"],
    "Microsoft YaHei":["微软雅黑"], DengXian:["等线"], SimHei:["黑体"]
  };
  function catalog(installed) {
    const known = new Set(Array.from(installed || [], n=>n.toLowerCase()));
    const has = n => [n,...(aliases[n]||[])].some(x=>known.has(x.toLowerCase()));
    const resolve = (font,cjk) => stack(font,cjk).find(has);
    return { has, resolve };
  }

  return { chinese, english, style, segments, catalog };
})();
