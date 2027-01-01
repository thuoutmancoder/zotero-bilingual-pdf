/* global Zotero, Cu, FulltextText, FulltextTypesetter, FulltextReading, FulltextVerification, FulltextScheduler, FulltextPrintedMath, FulltextMathArt, PDFLib */
// Use the same positioned characters and graphics renderer as Zotero's PDF viewer.
"use strict";

var PDFLayout = (() => {
  const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const union = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  const bound = (value, low, high) => Math.max(low, Math.min(high, value));

  function displayRect(rect, transform) {
    const [x0, y0, x1, y1] = rect;
    const corners = [[x0, y0], [x0, y1], [x1, y0], [x1, y1]].map(p => point(transform, ...p));
    return [Math.min(...corners.map(p => p[0])), Math.min(...corners.map(p => p[1])),
      Math.max(...corners.map(p => p[0])), Math.max(...corners.map(p => p[1]))];
  }

  function multiply(a, b) {
    return [
      a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
      a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
      a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
    ];
  }

  function point(matrix, x, y) {
    return [matrix[0] * x + matrix[2] * y + matrix[4],
      matrix[1] * x + matrix[3] * y + matrix[5]];
  }

  function inverse([a, b, c, d, e, f]) {
    const det = a * d - b * c;
    return [d, -b, -c, a, c * f - d * e, b * e - a * f].map(value => value / det);
  }

  // In these legacy fonts the text layer exposes the byte slot instead of
  // the printed symbol. Match the exact font family and its original Unicode
  // value so ordinary digits and already-decoded symbols stay intact.
  const fontFamilyName = name => (name || "").replace(/^[A-Z]{6}\+/, "")
    // Some publisher PDFs prepend a second six-letter subset tag without
    // a plus sign. Only strip it in front of a known Adv or Euclid math font namespace.
    .replace(/^[A-Za-z]{6}(?=Adv(?:P[0-9A-F]{4,}|PS[0-9A-F]{4,}|OT[\da-f]{8}|TT[\da-f]{8}|MacMth|Tir_symb|PSSym|PSMP|Pi\d)|Euclid(?:Symbol|Math))/, "");
  const isMathExtFont = name => /^(?:CMEX\d*|MTEX|STIXMathExtensions|TeX_CM_Maths_Extension|AdvP4C4E46|AdvMT_EX|AdvMacMthEx)/i.test(fontFamilyName(name));
  const isMathFont = name => /^(?:CMSY\d*|CMMI\d*|CMEX\d*|MTSY\w*|MTMI\w*|MTEX\w*|STIXMath|PazoMath|TeX_CM_Maths|EuclidSymbol|EuclidMath|AdvMacMth|AdvP4C4E74|AdvP4C4E51|AdvP4C4E46|AdvPi\d|AdvEls-ent|AdvPSSym|AdvPSMP|AdvTir_symb|MATHG|CambriaMath)/i.test(fontFamilyName(name));
  const isAdvMathFont = name => /^Adv(?:MacMth|P4C4E|Pi\d|Els-ent|PSSym|PSMP|Tir_symb)/i.test(fontFamilyName(name));
  // MathTime italic fonts sometimes identify Greek letters by their
  // original TeX slot names. Their PDF byte offsets vary for each subset.
  const mathTimeItalic = name => /^(?:One)?mtmigu[A-Z]{0,6}$/i.test(fontFamilyName(name));
  const mathTimeNames = { "/SYN":"μ", "/DC1":"η", "/ESC":"σ", "/EM":"π", "/CR":"γ",
    "/NAK":"λ", "/DC2":"θ", "/CAN":"ξ", "/Gamma1":"Γ", "/NUL":"Γ", "/phi1":"φ",
    "/ogonek":"α", "/dotlessi":"δ", "/caron":"β", "/breve":"ε" };
  // Pillar 5: Recover SMP Mathematical Alphanumeric Symbols (U+1D400..U+1D7FF)
  // truncated to 16 bits (U+D400..U+D7FF) by buggy publisher /ToUnicode CMaps.
  const isMathLikeFont = name => isMathFont(name) || /(?:Math|STIX|Cambria|Euclid|CMMI|CMSY|MTMI|MTSY|Pazo)/i.test(fontFamilyName(name));
  function recoverTruncatedMathCode(family, str) {
    if (!str || str.length !== 1 || !isMathLikeFont(family)) return str;
    const cp = str.charCodeAt(0);
    if (cp >= 0xd400 && cp <= 0xd7ff) return String.fromCodePoint(cp + 0x10000).normalize("NFKC");
    return str;
  }
  // These Type 1 faces name their glyphs independently of the code
  // assigned in each subset. Unknown names are intentionally left alone.
  const piBrackets = {"/H20849":"(", "/H20850":")", "/H20851":"[", "/H20852":"]",
    "/H20853":"{", "/H20854":"}"};
  const piNames = {
    "MATHG-1A": {"/H9251":"α","/H9252":"β","/H9253":"γ","/H9258":"θ","/H9262":"μ","/H9266":"π"},
    "MathematicalPi-Three": {...piBrackets, "/H11011":"∼","/H20873":"(","/H20874":")"},
    "Universal-GreekwithMathPi": {...piBrackets,"/H20858":"∑"},
    "Universal-NewswithCommPi": {"/H11032":"′", "/H11033":"″"},
    "MathematicalPi-One": {"/H9251":"α", "/H9253":"γ", "/H9254":"δ", "/H9255":"ε",
      "/H9261":"λ", "/H9262":"μ", "/H9263":"ν", "/H9268":"σ", "/H9271":"υ",
      "/H9004":"Δ", "/H9024":"Ω", "/H11001":"+", "/H11002":"−", "/H11003":"×",
      "/H11005":"=", "/H11006":"±", "/H11021":"<", "/H11022":">"}
  };

  // In the TeX symbol layout 0x30 is a prime and 0x31 is infinity.
  // Two adjacent prime glyphs make a double prime, not the next slot.
  const mthSyNMap = { "0": "′", "1": "∞", "¼": "=", "ð": "(", "Þ": ")", "þ": "+", "!": "→", j: "|", h: "⟨", i: "⟩", "½": "[", p:"√" };
  const mthItMap = { ":": ".", ";": ",", "=": "/", "\x0f": "ε" };
  const pi2Map = { a: "α", b: "β", g: "γ", d: "δ", e: "ε", z: "ζ", h: "η", q: "θ", y: "θ", t: "τ", i: "ι", k: "κ", l: "λ", m: "μ", n: "ν", x: "ξ", p: "π", r: "ρ", s: "σ", u: "υ", f: "φ", c: "χ", j: "φ", w: "χ", o: "ω", D: "Δ", G: "Γ", L: "Λ", P: "Π", S: "Σ", F: "Φ", O: "Ω" };
  const pi1Map = { m: "µ", a: "α", p: "π", D: "Δ", g: "γ", b: "β", d: "δ", e: "ε", j: "φ", s: "σ", w: "ω", O: "Ω" };
  const psmpMap = { l: "μ", D: "Δ", X: "Ω", a: "α", b: "β", c: "γ", d: "δ", e: "ε", h: "θ", p: "π", q: "ρ", s: "σ", w: "ω" };
  // A distinct publisher encoding. These are glyph slots, not the
  // keyboard transliterations used by the Symbol or AdvPi fonts.
  const advGreek = { "3":"ε", "4":"φ", a:"α", b:"β", d:"δ", f:"ϕ", g:"γ", h:"η", j:"ψ", l:"λ",
    m:"μ", p:"π", q:"θ", r:"ρ", s:"σ", u:"ω", F:"Φ", Q:"Θ", U:"Ω" };
  const symbolMap = { "®": "→", D: "Δ", a: "α", b: "β", g: "γ", d: "δ", e: "ε", l: "λ", m: "μ", p: "π", r: "ρ", s: "σ", t: "τ", q: "θ", f: "φ", w: "ω", W: "Ω", F: "Φ" };

  const legacySymbols = {
    // The italic Symbol face carries Greek variables. The companion
    // Minion/Times italic runs in the same equation carry Latin variables.
    "EuclidSymbol-Italic": { ...symbolMap, x:"ξ", z:"ζ", h:"η", i:"ι", k:"κ", n:"ν", c:"χ", y:"ψ" },
    EuclidSymbol: { "¢":"′", "\uf0a2":"′", "\uf0b2":"″", "\uf0b1":"±", "-":"−" },
    AdvPi2: { ...pi2Map, "?":"→" },
    "AdvMPi-One": { "2":"−" },
    AdvPi1: { ...pi1Map, "4":">", "6":"×", "8":"°", "’":"′", "{":"†" },
    AdvPi3: { "5":"≪" },
    AdvGRTI: {m:"μ",e:"ε",d:"δ"},
    AdvGRTU: {p:"π",a:"α"},
    AdvMacMthSyN: mthSyNMap,
    AdvMT_SY: mthSyNMap,
    AdvMT_MI: { ...mthItMap, '"': "ε" },
    AdvP4C4E74: { ...mthSyNMap, '"': "↑", "#":"↓", "/":"∝" },
    AdvTT432ab7ab: { Y:"→" },
    AdvT377: { "ß":"©" },
    AdvMacMthIt: mthItMap,
    AdvP4C4E51: mthItMap,
    // The same byte can denote a digit in body type, an operator in one
    // subset, or a prime in another. Never remap digits based on text alone.
    AdvP43B38B: { a:"α", b:"β", c:"γ", d:"δ", e:"ε", l:"λ", m:"μ", p:"π", r:"ρ", s:"σ", W:"Φ" },
    // WinAnsi-encoded Greek and dash faces. In body fonts the same e
    // can be a letter or an exponent, so decode before joining runs.
    AdvP4721B4: { ...advGreek,k:"κ" },
    AdvPS4721B4: advGreek,
    AdvPS4731B1: { N:"∞", f:"∝" },
    AdvP3F4C13: { ...advGreek,k:"κ",D:"Δ" },
    AdvPS3F4C13: { ...advGreek,D:"Δ",c:"χ",G:"Γ" },
    MathematicalPiOneOblique: { a:"α", b:"β", g:"γ", m:"μ" },
    AdvPS44A44B: { e: "–", d:"—", "$":"·", "]":"=" },
    AdvPS7DA6: { "#":"≤", "$":"≥" },
    AdvPS3FDD77: { z:"≈", w:"∼", "+":"°", ".":"…" },
    AdvPS4C0356: { C:"⟨", D:"⟩" },
    AdvPS40C6FB: { "/":"→", "4":"↔", "Y":"↓", "[":"↑" },
    AdvPS480274: { O:"Δ" },
    AdvPS4BD310: { a:"α", b:"β" },
    AdvP414BFB: { "5": "=", "2": "−", "1": "+" },
    AdvP7DA6: { "9": "′", "0": "″", "?": "·", "2":"−", "5":"=", ",":"<", ".":">", ">":"≥" },
    AdvP7DB7: { ",": "∼" },
    AdvP7DED: { "9":"′", "2":"−" },
    AdvP7CAC: { H:"®", R:"→" },
    AdvP435818: { I:"∥" },
    AdvP3EAA99: { D:"Δ", V:"Ω", W:"Φ", a:"α", b:"β", c:"γ", d:"δ", e:"ε", h:"θ", l:"λ", m:"μ", p:"π", "*":"∗" },
    AdvP3ECA66: { m:"μ" },
    AdvP40798: { "~": "=", "{": "−", z: "+", "¡":"±" },
    AdvP42A1B7: { "!":"©" },
    AdvP42B8DE: { "=":"⇌" },
    AdvP4353FA: { "(":"≤" },
    AdvP4383EF: { a:"α", c:"γ", e:"ε", l:"λ", m:"μ", s:"σ" },
    AdvP4980C: { v:"<", w:">" },
    AdvP3F0CD3: { "0":"°", "5":"=" },
    AdvP43A417: { a:"α", b:"β", c:"γ", d:"δ", e:"ε", m:"μ" },
    AdvP44E6F4: { u:"°", m:"⟩", n:"⟨", y:"∼" },
    AdvP4BCB5F: { m:"μ" },
    AdvP4C4E3A: { "¡":"−" },
    AdvP697C: { m:"μ","«":"↔" },
    AdvP80516: { V:"©" },
    AdvP80675: { "6":"±" },
    // This AMS subset prints a slanted less-than-or-equal in byte 54.
    // The same byte in a neighbouring body font is an ordinary six.
    AdvPSMSAM10: { "6":"≤" },
    // This italic face uses TeX's Greek alphabet order. Its r and s
    // slots are conductivity and relaxation time in typical equations.
    AdvPSMP10: { ...psmpMap, g:"η", k:"λ", m:"ν", n:"ξ", r:"σ", s:"τ", U:"Φ", x:"ω" },
    AdvPSMP11: { l:"μ" },
    AdvPSMP12: { h:"θ" },
    // Upright Greek capitals. H is a theta, including when superscripted
    // on a thermodynamic quantity. The italic MP10 slots are different.
    AdvPSMP13: { ...psmpMap, H:"Θ", "/":"ϕ" },
    AdvPSMP1: { "Æ":"·" },
    AdvPSMPi6: { h: "□" },
    AdvPSSym: { "¢": "′", "ﬁ": "→", "ª":"©", D:"Δ" },
    ESSTIXFive: { e:"–" },
    AdvTir_symb: { "9":"×", B:"≤" },
    // These chemistry faces use Latin slots for bonds, operators and
    // Greek letters. Preserve ordinary English and alloy labels elsewhere.
    ChemBats2: { ")":"=", R:"α", V:"v", j:"−" },
    AdvChemBats2: { "3":"·", R:"α", F:"σ" },
    ChemBats: { s:"−" },
    "AdvEls-Ent1": { "-":"→", m:"↑" },
    "AdvEls-ent2": { "/":"⟨", S:"⟩", "9":"|" },
    "AdvEls-ent3": { r:"©" },
    "AdvEls-ent4": { r:"≤", p:"≤", o:"<" },
    "AdvEls-ent5": { "1":"°", u:"′", p:"∝", N:"∞", X:"≥", b:"≫", y:"…" },
    "AdvEls-ent6": { Q:"=" },
    "AdvEls-ent7": { E:"≈", B:"∼" },
    SymbolMT: symbolMap,
    Symbol: symbolMap
  };

  // Old Type 1 AdvTimes subsets use a StandardEncoding byte with a
  // MacRoman text layer. Verify the *printed advance* too: a genuine
  // AE, slashed O, A-ring or plus-minus is not a ligature or a dash.
  const advTimesSlots={128:["ff",.604],129:["ffi",.822],130:["ffl",.822],
    174:["fi",.552],175:["fl",.552],177:["–",.5]};
  function legacyBodySlot(name,code,advance) {
    if(!Object.hasOwn(advTimesSlots,code) || !/^AdvTimes(?:-[ib])?$/.test(fontFamilyName(name)))return;
    const [text,width]=advTimesSlots[code];
    if(Math.abs(advance-width)<.012)return text;
  }
  // Use the advance in the font program, not the height of the read
  // character box. The latter can be reduced for a raised mark.
  function publisherMark(family,code,advance,text) {
    // These Identity-H fonts use the fullwidth G for a hyphen and a
    // private glyph for a full stop. The ordinary Latin G has a different
    // CID and remains a letter even in the middle of a name.
    if((family==="E-BZ" || family==="E-HZ") && Math.abs(advance-1)<.001){
      const period=family==="E-BZ"?4272:4246;
      if(code===period && text==="\u{1001B0}")return ".";
      if(code===period+1 && text==="Ｇ")return "-";
      if(family==="E-BZ" && code===2774 && text==="\u{100170}")return "·";
    }
    // These slots can also occur as real text. Require the exact
    // embedded symbol face, encoded byte and horizontal advance.
    if(family==="AdvP0023") {
      if(code===92 && text==="\\" && Math.abs(advance-.895)<.006)return "−";
      if(code===102 && text==="f" && Math.abs(advance-.635)<.006)return "=";
    }
    if(family==="AdvPS.MH4" && code===50 && text==="2" && Math.abs(advance-.833)<.006)return "−";
    // Two legacy fonts map the byte '5' to different operators. An
    // AdvP3F0CD3 ratio has a .552 em advance, not the .833 em equals
    // sign from AdvP414BFB. Use the embedded metric in both reading paths.
    if(family==="AdvP3F0CD3" && code===53 && text==="5" && Math.abs(advance-.552)<.006)return "∶";
    if(family==="AdvPSMSAM10" && code===43 && text==="+" && Math.abs(advance-.781)<.006)return "≑";
    if(family==="AdvPSSym" && code===183 && text==="·" && Math.abs(advance-.552)<.006)return "×";
    if(family==="AdvPSMP11" && code===99 && text==="c" && Math.abs(advance-.5)<.006)return "γ";
    if(family==="AdvTA42" && code===110 && text==="n" && Math.abs(advance-.604)<.003)return "*";
    if(family==="AdvEls-ent5" && code===90 && text==="Z" && Math.abs(advance-.979)<.003)return "≥";
    if(family==="AdvPSMPE2" && code===111 && text==="o" && Math.abs(advance-.5)<.003)return "∂";
    if(family==="AdvPSMP13" && Math.abs(advance-.666)<.003) {
      if(code===114 && text==="r")return "σ";
      if(code===120 && text==="x")return "ω";
    }
    if(family==="Universal-NewswithCommPi" && code===122 && text==="z" && Math.abs(advance-.222)<.005)return "·";
    if(family==="AdvPSSym" && code===130 && text==="‡" && Math.abs(advance-.552)<.006)return "≥";
    if(family!=="AdvPi3" || !(Math.abs(advance-1)<.006))return;
    if(code===35 && text==="#")return "©";
    if(code===49 && text==="1")return "®";
  }
  function legacyGlyph(glyph) {
    const family = fontFamilyName(glyph.fontName);
    const font = legacySymbols[family];
    const key = glyph.u || glyph.c;
    // Pillar 5: Recover truncated 16-bit Mathematical Alphanumeric Symbols in math/STIX fonts.
    const recovered = recoverTruncatedMathCode(family, key);
    if (recovered && recovered !== key) {
      return { ...glyph, c: recovered, u: recovered };
    }
    // In MathTime these glyphs report Latin/diacritic names in Differences,
    // and in other fonts they can be genuine Turkish/Polish letters or accents.
    if(mathTimeItalic(family) && (key==="ı" || key==="˛" || key.trim()==="\u0328" || key==="ˇ" || key==="\u02c7")){
      const c=key==="ı" ? "δ" : (key==="ˇ" || key==="\u02c7") ? "β" : "α";
      return {...glyph,c,u:c};
    }
    if (key==="\uf0a0" && /^AdvTT[\da-f]{8}\+f0$/i.test(family))
      return {...glyph,c:" ",u:" "};
    if((family==="Symbol" || family==="SymbolMT") && key==="\uf6d9")
      return {...glyph,c:"©",u:"©"};
    if(glyph.rect && !glyph.rotation && /^(?:AdvPSMP11|AdvPSSym|AdvP3F0CD3|Universal-NewswithCommPi)$/.test(family)){
      const advance=(glyph.rect[2]-glyph.rect[0])/glyph.fontSize;
      const c=publisherMark(family,key?.charCodeAt(0),advance,key);
      if(c)return {...glyph,c,u:c};
    }
    if(family.startsWith("AdvTimes") && glyph.rect && !glyph.rotation){
      const advance=(glyph.rect[2]-glyph.rect[0])/glyph.fontSize;
      const code=({"Æ":174,"Ø":175,"Å":129,"Ç":130,"±":177})[glyph.c?.normalize("NFC")];
      const decoded=legacyBodySlot(family,code,advance);
      if(decoded)return {...glyph,c:decoded,u:decoded};
    }
    if (/^AdvOT[\da-f]{8}(?:\.[BI]+)?\+e[01]$/i.test(family)) {
      const expansion=family.endsWith("+e1") ? ({"\ue103":"fi","\ue104":"fl"})[key] :
        key==="\ue09d" ? "ft" : family==="AdvOTd3e08a55+e0" ? ({"\ue0c8":"=","\ue0d5":"—"})[key] : undefined;
      if(typeof expansion==="string")return {...glyph,c:expansion,u:expansion};
    }
    if (!font || !Object.hasOwn(font, key)) return glyph;
    // For Symbol/SymbolMT, only replace ASCII Latin/punctuation bytes if ToUnicode didn't already decode them.
    if ((family === "Symbol" || family === "SymbolMT") && glyph.u && glyph.u !== glyph.c && /[\p{Script=Greek}→]/u.test(glyph.u)) {
      return glyph;
    }
    const c = font[key];
    return { ...glyph, c, u: c };
  }

  // A long double arrow is made from two interlocking one-em arrow
  // halves. The same publisher also overprints an accent on a letter.
  // Ordinary paired parentheses, currency and text from other faces
  // must survive verbatim, even between two chemical formulae.
  function joinedSymbols(chars) {
    let out,at=0;
    for(let i=0;i+1<chars.length;i++){
      const a=chars[i],b=chars[i+1];
      // Some Elsevier subsets draw a double bond at the closing-bracket
      // slot. Require the one-em symbol between adjacent element letters
      // on the same baseline. A closing bracket in a complex stays intact.
      if(a.c==="]" && fontFamilyName(a.fontName)==="ESSTIXFive" && a.rect && !a.rotation &&
         a.fontSize>0 && Math.abs((a.rect[2]-a.rect[0])/a.fontSize-1)<.025){
        const prev=chars[i-1],em=a.fontSize;
        if([prev,b].every(g=>g?.rect && !g.rotation && /^[BCNOSP]$/.test(g.c) &&
           Math.abs(g.fontSize-em)<.08*em && Math.abs(g.rect[1]-a.rect[1])<.1*em) &&
           Math.abs(prev.rect[2]-a.rect[0])<.09*em && Math.abs(a.rect[2]-b.rect[0])<.09*em &&
           !prev.lineBreakAfter && !prev.paragraphBreakAfter && !a.lineBreakAfter && !a.paragraphBreakAfter){
          out??=[];
          for(let j=at;j<i;j++)out.push(chars[j]);
          out.push({...a,c:"=",u:"="});
          at=i+1;
          continue;
        }
      }
      if((a.c!=="(" && a.c!=="€" && !/^[Nn~]$/.test(a.c)) || !a.rect || !b.rect || a.rotation || b.rotation ||
         !(a.fontSize>0) || a.paragraphBreakAfter || a.lineBreakAfter)continue;
      const em=a.fontSize,[x,y,X,Y]=a.rect,[u,v,U,V]=b.rect;
      if(Math.abs(y-v)>.12*em || Math.abs(Y-V)>.12*em || Math.abs(b.fontSize-em)>.08*em)continue;
      let c;
      if(a.c==="(" && b.c===")" && a.fontName===b.fontName && fontFamilyName(a.fontName)==="AdvP4C4E74" &&
         Math.abs((X-x)/em-1)<.04 && Math.abs((U-u)/em-1)<.04 && (X-u)>.15*em && (X-u)<.35*em)c="⇔";
      if(a.c==="€" && fontFamilyName(a.fontName)==="AdvP4C4E59" && /^[aeiouAEIOU]$/.test(b.c) &&
         Math.abs(x-u)<em*.06 && Math.abs(X-U)<em*.06)c=(b.c+"\u0308").normalize("NFC");
      if((a.c==="~" && /^[nN]$/.test(b.c) || b.c==="~" && /^[nN]$/.test(a.c)) &&
         fontFamilyName((a.c==="~"?a:b).fontName)==="AdvP4C4E59" &&
         Math.abs(x-u)<em*.1 && Math.abs(X-U)<em*.1)c=((a.c==="~"?b:a).c+"\u0303").normalize("NFC");
      if(!c)continue;
      out??=[];
      for(let j=at;j<i;j++)out.push(chars[j]);
      out.push({...b,c,u:c,fontName:b.c==="~"?a.fontName:b.fontName,
        rect:[Math.min(x,u),Math.min(y,v),Math.max(X,U),Math.max(Y,V)]});
      at=i+2;
      i++;
    }
    return out ? out.concat(chars.slice(at)) : chars;
  }

  function decodeGlyphName(name, family) {
    const base=fontFamilyName(family);
    // A glyph name in an Encoding Differences array can be a legacy
    // position, not its modern Unicode value. Apply the same subset rules
    // here and in the reader, before a generic name overrides the symbol.
    if(base==="ChemBats2" && name==="/parenright")return "=";
    if(Object.hasOwn(piNames,base) && Object.hasOwn(piNames[base],name))return piNames[base][name];
    if(base==="TimesTenGreek-Inclined-ACS" && name==="/betatwo")return "β";
    if(base==="AdvminionSymbols" && name==="/equals")return "=";
    if(base==="AdvminionMathEx" && name==="/slashbig")return "/";
    if(base==="AdvMT_MI" && name==="/C26")return "ρ";
    if(base==="AdvP4C4E74" && name==="/C25")return "≈";
    if(base==="AdvTTR" && name==="/C148")return "×";
    if(/^AdvTimes(?:-[ib])?$/.test(base) && name==="/C128")return "ff";
    if(base==="MTMI" && name==="/Phi1")return "Φ";
    if(base==="MTMI" && name==="/Omega1")return "Ω";
    if(base==="MTSY-ACS" && name==="/radical1")return "√";
    if(base==="AdvMacMthSyN" && name==="/C25")return "≈";
    if(base==="AdvMacms" && name==="/C3")return "*";
    if(base==="AdvT377" && name==="/C223")return "©";
    // The symbol and italic faces of the same math family assign
    // different meanings to /C15, /equal and the letter p.
    if(/^(?:AdvMT_SY|AdvMacMthSyN|AdvP4C4E74)$/.test(base)){
      if(name==="/onehalf")return "[";
      if(name==="/C138")return "]";
      if(name==="/p")return "√";
    }
    if(/^(?:AdvMacMthIt|AdvP4C4E51|AdvMT_MI)$/.test(base)){
      if(name==="/C15")return "ε";
      if(name==="/equal")return "/";
      if(name==="/semicolon")return ",";
    }
    // The suffix selects a Unicode block. Only use the mathematical
    // increment from an explicitly identified glyph in this subset.
    if(base==="LucidaSansUnicode22" && name==="/2206")return "Δ";
    if(base==="AdvP4C4E74" && name==="/C29")return "≫";
    if(base==="AdvP4C4E74" && name==="/C3")return "∗";
    if(base==="AdvP4C4E74" && name==="/C6")return "±";
    if(base==="AdvMT_MI"){
      const mathItalic={"/C18":"θ","/C21":"λ","/C22":"μ","/C25":"π","/quotedbl":"ε"};
      if(Object.hasOwn(mathItalic,name))return mathItalic[name];
    }
    if(base==="AdvMT_SY" && name==="/C1")return "·";
    if(base==="AdvP4C4E74" && name==="/slash")return "∝";
    if(base==="AdvPSMP1" && name==="/AE")return "·";
    if(base==="AdvPSMP1" && name==="/C213")return "’";
    if(base==="AdvPSMP1" && name==="/C212")return "‘";
    if(base==="AdvPSSym" && name==="/C210")return "®";
    if (mathTimeItalic(family) && Object.hasOwn(mathTimeNames,name)) return mathTimeNames[name];
    const uMatch = name.match(/^\/u([0-9A-Fa-f]{4,6})(?:\.\w+)?$/);
    const uniMatch = name.match(/^\/uni([0-9A-Fa-f]{4})(?:\.\w+)?$/);
    if (uMatch || uniMatch) {
      const cp = parseInt((uMatch || uniMatch)[1], 16);
      if (cp > 0 && cp <= 0x10ffff) {
        const c=String.fromCodePoint(cp);
        if(cp>=0xe000 && cp<=0xf8ff)return legacyGlyph({fontName:family,c}).c;
        return uMatch ? c.normalize("NFKC") : c;
      }
    }
    const advOnly = { "/C1": "·", "/C15": "•", "/onequarter": "=", "/eth": "(", "/Thorn": ")", "/thorn": "+", "/exclam": "→" };
    if ((isAdvMathFont(family) || base==="AdvMT_SY") && Object.hasOwn(advOnly, name)) return advOnly[name];
    const named = {
      "/C0": "−", "/C2": "×", "/C3": "±", "/C14": "°", "/C24": "∼", "/C138": "−", "/C176": "°", "/C211": "©",
      "/H9251": "α", "/H9262": "μ", "/H9253": "γ", "/Delta1": "Δ", "/NAK": "α",
      "/minus": "−", "/multiply": "×", "/plusminus": "±", "/equal": "=", "/plus": "+",
      "/parenleft": "(", "/parenright": ")", "/degree": "°", "/alpha": "α", "/beta": "β",
      "/gamma": "γ", "/delta": "δ", "/epsilon": "ε", "/mu": "μ", "/pi": "π", "/rho": "ρ",
      "/sigma": "σ", "/theta": "θ", "/omega": "ω", "/Delta": "Δ", "/Omega": "Ω",
      "/eta": "η", "/proportional":"∝", "/radical":"√",
      "/approxequal": "≈", "/similar": "∼", "/lessequal": "≤", "/greaterequal": "≥",
      "/arrowright": "→", "/asteriskmath": "∗", "/circlecopyrt": "©", "/openbullet": "°"
    };
    return named[name];
  }

  // A Type 1 subset without a PDF Encoding can define the slots in the
  // clear font header. Only read literal assignments in the encoding array.
  // No PostScript evaluation, and never infer a glyph from a digit alone.
  function piEncodingEntries(header) {
    const prefix=header.slice(0,32768).split(/\b(?:currentfile|eexec)\b/,1)[0];
    const body=prefix.split(/\/Encoding\s+256\s+array\b/,2)[1]?.split(/\b(?:def|readonly)\b/,1)[0];
    const slots=new Map();
    if (!body) return slots;
    for (const m of body.replace(/%[^\r\n]*/g,"").matchAll(/\bdup\s+(\d{1,3})\s+\/([A-Za-z0-9_.]{1,48})\s+put\b/g)) {
      const code=Number(m[1]);
      if (code>255 || slots.has(code)) return new Map();
      slots.set(code,"/"+m[2]);
    }
    return slots;
  }
  function embeddedPiEncoding(font,family) {
    if (!Object.hasOwn(piNames,fontFamilyName(family))) return;
    const key=PDFLib.PDFName.of;
    if (String(font.get(key("Subtype")))!=="/Type1" || font.has(key("ToUnicode"))) return;
    try {
      const descriptor=font.lookup(key("FontDescriptor"));
      const stream=descriptor?.lookup(key("FontFile"));
      const length=stream?.dict?.lookup(key("Length1"))?.asNumber?.();
      if (!(length>0 && length<=32768) || !(stream.getContentsSize()<=512000)) return;
      const bytes=PDFLib.decodePDFRawStream(stream).getBytes(length);
      const entries=piEncodingEntries(String.fromCharCode(...bytes));
      if (entries.size) return {family,entries};
    } catch (_) { /* Damaged or unsupported font, keep the reader's text. */ }
  }

  // A subset can renumber the same glyph in each PDF. Inspect Encoding
  // Differences across all math/symbol fonts rather than hardcoding one family.
  function encodingOf(font) {
    const { PDFName, PDFNumber, PDFDict, PDFArray } = PDFLib;
    if(!(font instanceof PDFDict))return;
    const family=String(font.get(PDFName.of("BaseFont"))||"").slice(1);
    const enc=font.lookup(PDFName.of("Encoding"));
    if (!enc && family) return embeddedPiEncoding(font,family);
    const list=enc instanceof PDFDict && enc.lookup(PDFName.of("Differences"));
    if(!family || !(list instanceof PDFArray))return;
    const entries=new Map();
    let code=0;
    for(let i=0;i<list.size();i++){
      const entry=list.lookup(i);
      if(entry instanceof PDFNumber)code=entry.asNumber();
      else entries.set(code++,String(entry));
    }
    return {family,entries};
  }

  // These outlines are components of tall delimiters, not standalone
  // text characters. A subset may assign /C12 to any byte, and PDF.js
  // can decode that byte as whitespace. Keep the physical slot separately.
  function extensionShape(family,name) {
    const base=fontFamilyName(family);
    if(/^(?:[A-Za-z]{6})?STIXMathExtensions(?:-Regular)?$/.test(base)){
      if(name==="/uni2016.x")return "‖";
      const side=/^\/paren(left|right)\.s[12]$/.exec(name);
      if(side)return side[1]==="left"?"(":")";
    }
    if(/^(?:AdvP4C4E46|AdvMT_EX)$/.test(base)){
      // In these extension subsets /space is the left half of a
      // delimiter pair, even when the reader trimmed the glyph.
      if(base==="AdvP4C4E46"){
        const large={"/space":"(","/exclam":")","/quotedbl":"[","/numbersign":"]",
          "/C8":"{","/C9":"}","/C26":"{","/C27":"}","/period":"/","/X":"∑","/Z":"∫"};
        if(large[name])return large[name];
      }
      if(name==="/C12")return "|";
      if(/^\/C(?:0|16|18)$/.test(name))return "(";
      if(/^\/C(?:1|17|19)$/.test(name))return ")";
      if(/^\/(?:C2|C20|h)$/.test(name))return "[";
      if(/^\/(?:C3|C21|i)$/.test(name))return "]";
    }
    if(/^(?:CMEX\d*|MTEX|TeX_CM_Maths_Extension)$/i.test(base)){
      if(name==="/vextendsingle")return "|";
      if(/^\/radicalbigg?$/i.test(name))return "√";
      const a=name.match(/^\/(paren|bracket)(left|right)bigg?$/i);
      if(a)return (a[1].toLowerCase()==="paren"?"()":"[]")[Number(a[2].toLowerCase()==="right")];
    }
  }

  // Type 1 Pi subsets can move operators into non-printing bytes. Read the
  // named Difference and the declared advance together. The same byte can
  // print a multiplication sign, a dot or something unrelated in other
  // fonts. Leave visible codes, existing Unicode maps and unknown slots alone.
  const universalMathControl = {
    "/H11001":"+", "/H11002":"−", "/H11003":"×", "/H11011":"∼",
    "/H11021":"<", "/H11022":">"
  };
  function universalControl(font,family,code,name) {
    if (!Number.isInteger(code) || code<1 || code>31) return;
    const base=fontFamilyName(family);
    const dot=base==="Universal-NewswithCommPi" && name==="/H18528";
    if (!dot && !(base==="Universal-GreekwithMathPi" && Object.hasOwn(universalMathControl,name))) return;
    const key=PDFLib.PDFName.of;
    if (String(font.get(key("Subtype")))!=="/Type1" || font.has(key("ToUnicode")) ||
        !(font.lookup(key("Encoding")) instanceof PDFLib.PDFDict)) return;
    const first=font.lookup(key("FirstChar"))?.asNumber?.(), widths=font.lookup(key("Widths"));
    if (!Number.isInteger(first) || first<0 || code<first ||
        !(widths instanceof PDFLib.PDFArray) || code-first>=widths.size()) return;
    const width=widths.lookup(code-first)?.asNumber?.();
    if (Math.abs(width-(dot?222:833))<=1) return dot ? "·" : universalMathControl[name];
  }

  // The TeX /C20 and /C21 slots are square brackets in some faces.
  // Only AdvP4C4E74 registers them here. Its partial ToUnicode map may
  // cover printable slots but leave the two inequalities unrepresented.
  function advComparison(names,glyph) {
    const code=glyph.originalCharCode;
    if (!names?.has(code) || !Number.isInteger(code) || code<1 || code>31 ||
        !/^[\x00-\x1f\ufffd]$/.test(glyph.unicode) || !(Math.abs(glyph.width-770)<=1)) return;
    const name=names.get(code);
    return name==="/C20" ? "≤" : name==="/C21" ? "≥" : undefined;
  }

  // Preserve the printed legend keys of a figure. The same MTSY slot
  // can be labelled "circlecopyrt" although the legend shows an open
  // circle. Do not reinterpret a copyright sign outside a verified series.
  function legendKey(family,name) {
    if(family==="msam10"){
      if(name==="/diamondsolid")return ["♦",666];
      if(name==="/squaresolid")return ["■",777];
      if(name==="/square")return ["□",777];
    }
    if(family==="MathematicalPi-Six" && name==="/H17033")return ["●",833];
    if(family==="MTSY" && name==="/circlecopyrt")return ["○",1000];
  }

  function preserveLegendKeys(lines,marks) {
    if(!marks || marks.length<2 || marks.length>96)return;
    const piece=(l,text,glyphBoxes,keys)=>({...l,text,glyphBoxes,
      rect:glyphBoxes.map(g=>g.slice(1,5)).reduce(union),identifier:!!keys,
      paragraphEnd:true,noExpand:true,equation:false,...(keys?{legendMarks:keys,preserveInk:true}:{})});
    function dataRow(l,boxes,left) {
      if(!boxes?.length || !l?.rect || !(l.size>0) || l.ocr || l.rotation || l.identifier)return;
      const em=l.size;
      const keys=marks.filter(m=>m.x>=left && m.r<=l.rect[2] && Math.abs(m.em-em)<em*.11 &&
        m.y>=l.rect[1] && m.y<=l.rect[3]+em*.08).sort((a,b)=>a.x-b.x);
      if(!keys.length || keys.length>12)return;
      const keep=boxes.filter(([c,x])=>!keys.some(m=>Math.abs(x-m.x)<em*.06 && /^[♦○●■□©\u20dd\ufffd]$/u.test(c)));
      const dashes=keep.filter(g=>/^[–−—-]$/.test(g[0]));
      if(keys.length!==dashes.length || !keys.every((m,j)=>{
        const k=keep.indexOf(dashes[j]);
        return m.r>m.x && dashes[j][1]-m.r>=-em*.05 && dashes[j][1]-m.r<=em*.48 &&
          (k===0 || keep[k-1][0]===";" && m.x>=keep[k-1][3]-em*.05);
      }))return;
      const text=keep.map(g=>g[0]).join("");
      if(!/^(?:[–−—-]\d{1,5}(?:\.\d+)?(?:°[CF]|K)[;.])+$/.test(text))return;
      const all=keep.concat(keys.map(m=>[m.c,m.x,m.y-em*.84,m.r,m.y+em*.26])).sort((a,b)=>a[1]-b[1]);
      return piece(l,all.map(g=>g[0]).join(""),all,keys);
    }
    for(let i=0;i<lines.length;i++) {
      const l=lines[i],boxes=l.glyphBoxes;
      if(!boxes?.length || !/^Fig(?:ure)?\.?\s*S?\d+[a-z]?[.:\s]/i.test(l.text))continue;
      const colon=boxes.map(g=>g[0]).lastIndexOf(":"),end=l.text.lastIndexOf(":");
      if(colon<8 || end<8 || !/[a-z]{4}/i.test(l.text.slice(0,end)))continue;
      const head=boxes.slice(0,colon+1);
      if(head.map(g=>g[0]).join("")!==FulltextText.plain(l.text.slice(0,end+1)).replace(/\s/g,""))continue;
      const first=dataRow(l,boxes.slice(colon+1),head.at(-1)[3]+l.size*.06);
      if(!first)continue;
      const rows=[first];
      while(rows.length<4 && rows.at(-1).text.endsWith(";")) {
        const next=lines[i+rows.length],tail=rows.at(-1);
        if(!next?.rect || Math.abs(next.size-l.size)>l.size*.12 ||
          Math.abs(next.rect[0]-l.rect[0])>l.size*1.6 ||
          next.rect[1]<tail.rect[3]-l.size*.35 || next.rect[1]>tail.rect[3]+l.size)break;
        const row=dataRow(next,next.glyphBoxes,l.rect[0]-l.size*.3);
        if(!row)break;
        rows.push(row);
      }
      const colors=new Set(rows.flatMap(row=>row.legendMarks.map(m=>m.c)));
      if(colors.size<2 || !rows.at(-1).text.endsWith("."))continue;
      lines.splice(i,rows.length,piece(l,l.text.slice(0,end+1),head),...rows);
      i+=rows.length;
    }
  }

  // C160 is only a private slot name. Accept the single dagger after
  // checking a known full CFF program (incl. glyph 81), not its PDF code.
  function knownDaggerFont(font) {
    const key=PDFLib.PDFName.of;
    if(String(font.get(key("Subtype")))!=="/Type1" || font.has(key("ToUnicode")))return false;
    try{
      const stream=font.lookup(key("FontDescriptor"))?.lookup(key("FontFile3"));
      if(String(stream?.dict?.get(key("Subtype")))!=="/Type1C" ||
          !(stream.getContentsSize()<=16384))return false;
      const bytes=PDFLib.decodePDFRawStream(stream).getBytes(8100);
      if(bytes.length!==8099)return false;
      let hash=2166136261;
      for(const b of bytes)hash=Math.imul(hash^b,16777619);
      return (hash>>>0)===0x321d5b5e;
    }catch{ return false; }
  }

  // A legacy font can omit both the raised marker after an acronym and
  // its twin at the start of the corresponding note. Require both printed
  // positions, the same word, the same font and a smaller note below it.
  function pairedNoteMarks(chars,marks) {
    if(!marks || marks.length<2 || marks.length>40)return;
    const occurrences=[];
    const upright=g=>g?.rect && !g.rotation && !g.diagonal && Number.isFinite(g.baseline) && g.fontSize>0;
    for(let i=0;i<chars.length;i++) {
      const a=chars[i];
      if(!upright(a) || !/^[A-Z]$/.test(a.c))continue;
      const unit=a.fontSize,same=h=>upright(h) && Math.abs(h.baseline-a.baseline)<unit*.08 &&
        Math.abs(h.fontSize-unit)<unit*.1;
      const close=(g,h)=>same(g) && same(h) && Math.abs(g.rect[2]-h.rect[0])<unit*.12;
      const prev=chars[i-1];
      if(close(prev,a) && /^\p{L}$/u.test(prev.c))continue;
      let j=i;
      while(j-i<12 && close(chars[j],chars[j+1]) && /^[A-Z]$/.test(chars[j+1].c))j++;
      const z=chars[j],next=chars[j+1];
      if(j===i || close(z,next) && /^[\p{L}\d]$/u.test(next.c))continue;
      const word=chars.slice(i,j+1).map(g=>g.c).join("");
      for(const m of marks){
        if(m.em<unit*.55 || m.em>unit*.83 || m.y-a.baseline<unit*.2 || m.y-a.baseline>unit*.65)continue;
        const head=Math.abs(m.r-a.rect[0])<=unit*.08 && !same(prev);
        const tail=Math.abs(m.x-z.rect[2])<=unit*.08 && same(next) &&
          /^[),;.]$/.test(next.c) && Math.abs(next.rect[0]-m.r)<=unit*.08;
        if(head!==!!tail)occurrences.push({word,unit,m,head,pos:head?i:j+1});
      }
    }
    const edits=[];
    for(const word of new Set(occurrences.map(v=>v.word))){
      const group=occurrences.filter(v=>v.word===word);
      const head=group.find(v=>v.head),tail=group.find(v=>!v.head);
      if(group.length!==2 || !head || !tail || head.unit>tail.unit*.92 ||
          head.m.fontName!==tail.m.fontName || head.m.y+tail.unit>tail.m.y ||
          group.some(v=>occurrences.filter(t=>t.m===v.m).length!==1))continue;
      edits.push(head,tail);
    }
    for(const {m:{x,y,r,fontName,em},head,pos} of edits.sort((a,b)=>b.pos-a.pos)){
      if(!head)chars[pos-1].spaceAfter=false;
      chars.splice(pos,0,{c:"†",u:"†",fontName,fontSize:em,baseline:y,rotation:0,
        rect:[x,y-em*.24,r,y+em*.74]});
    }
  }

  function fontGlyphCodes(document) {
    const maps = new Map();
    if (!document) return maps;
    let noteFaces=0;
    const name=PDFLib.PDFName.of;
    for (const [, font] of document.context.enumerateIndirectObjects()) {
      if(font instanceof PDFLib.PDFDict && font.get(name("BaseFont"))===name("AdvPSMP1"))noteFaces++;
      const encoding=encodingOf(font);
      if(!encoding)continue;
      const {family,entries}=encoding;
      const codes = new Map(), shapes = new Map(), bars=new Map(), comparisons=new Map(), legends=new Map();
      let dagger;
      for (const [code,name] of entries) {
        if(name==="/C160" && family==="AdvPSMP1" && code>0 && code<32 &&
            knownDaggerFont(font))dagger=code;
        const mark=legendKey(fontFamilyName(family),name);
        if(mark)legends.set(code,mark);
        if((name==="/C20" || name==="/C21") && fontFamilyName(family)==="AdvP4C4E74")comparisons.set(code,name);
        if((name==="/C22" || name==="/C23") && fontFamilyName(family)==="AdvP4C4E59")bars.set(code,name);
        const shape=extensionShape(family,name);
        if(shape)shapes.set(code,shape);
        const decoded=decodeGlyphName(name,family) ?? universalControl(font,family,code,name);
        if(decoded)codes.set(code,decoded);
      }
      if (codes.size || shapes.size || bars.size || comparisons.size || legends.size || dagger) maps.set(family, {codes,shapes,bars,comparisons,legends,dagger});
    }
    if(noteFaces>1 && maps.has("AdvPSMP1"))delete maps.get("AdvPSMP1").dagger;
    return maps;
  }

  // Only issue a replacement Unicode table for a known simple symbol
  // subset with an explicit meaning for every listed glyph. Differences
  // slots (including 2 and 3) can change between two papers.
  // TeX-CM symbol fonts can start their ToUnicode array at 01. The
  // omitted glyph 00 is the minus sign. Both the layout reader and the
  // native overlay must agree, even if PDF.js reports NUL in this slot.
  function texMinus(name,code) {
    return code===0 && fontFamilyName(name)==="TeX_CM_Maths_Symbols";
  }
  function subsetUnicode(font,perGlyph=false) {
    const baseName=String(font.get(PDFLib.PDFName.of("BaseFont"))||"").slice(1);
    if(texMinus(baseName,0))return new Map([[0,"−"]]);
    const enc=encodingOf(font);
    if(!enc)return;
    const family=fontFamilyName(enc.family);
    if(!Object.hasOwn(piNames,family) && !/^(?:AdvP4C4E74|AdvP4C4E46|AdvPSSym|AdvPS_SSYB|AdvPSMP1)$/.test(family) &&
        !(perGlyph && /^(?:AdvMacms|AdvMacMthSyN|AdvT377|AdvTTR|AdvP4C4E59)$/.test(family)))return;
    const extra=family==="AdvP4C4E46"?{"/C18":"(","/C19":")","/C0":"(","/C1":")",
      "/C8":"{","/C9":"}","/C26":"{","/C27":"}"}:
      family==="AdvP4C4E74"?{"/zero":"′","/one":"∞","/j":"|"}:
      family==="AdvPSSym"?{"/fi":"→","/cent":"′"}:
      family==="AdvTTR"?{"/C252":"ü","/C23":"©"}:family==="AdvP4C4E59"?{"/C19":"\u0301"}:{};
    const result=new Map();
    for(const [code,name] of enc.entries){
      const ch=extra[name] || decodeGlyphName(name,family) || universalControl(font,family,code,name);
      if(code<0 || code>255 || !Number.isInteger(code))return;
      // For single slots the native writer additionally checks the
      // complete retained row. A whole-font CMap must remain complete.
      if(perGlyph && !ch)continue;
      if(ch?.length!==1)return;
      result.set(code,ch);
    }
    if(result.size && result.size<=90)return result;
  }

  // Type 3 does not assign a universal meaning to "0", byte 22, etc.
  // Identify a few legacy TeX glyph programs by their decoded outlines,
  // scoped to the fonts used on this page. Never remap normal text fonts.
  const type3Alphabet = new Map([
    [0x2e78aed9, "μ"], [0xffe4e49b, "ε"], [0x4ad45d92, "j"],
    [0xd29be80d, "r"], [0x49ffe361, "="], [0xc030ec2f, "′"], [0xdcd99ff1, "−"],
    [0x19f17c97, "∼"]
  ]);
  // Some TeX Type 3 fonts paint a solid one-bit rectangle for minus.
  // Check the ink, its side bearings and its height above the baseline,
  // not a particular character code, bitmap resolution or stream hash.
  function bitmapMinus(bytes) {
    if(bytes.length<48 || bytes.length>2048)return false;
    const s=String.fromCharCode(...bytes);
    const box=/^\s*(\d+)\s+0\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+d1\s+q\s+([\d.]+)\s+0\s+0\s+([\d.]+)\s+(-?[\d.]+)\s+([\d.]+)\s+cm\s+BI\s+/.exec(s);
    if(!box)return false;
    const [,advance,x,y,r,b,w,h,tx,ty]=box.map(Number);
    if(!(advance>0 && w>=14 && w<=192 && h>=1 && h<=12 &&
      w>=h*7 && w<=h*25 && w>=advance*.60 && w<=advance*.9 &&
      x>=0 && r<=advance && Math.abs(x+r-advance)<=advance*.12 &&
      y>=advance*.19 && b<=advance*.52 && Math.abs(tx-x)<1.1 && Math.abs(ty-y)<1.1 &&
      Math.abs(r-x-w)<=1 && Math.abs(b-y-h)<=1))return false;
    const body=s.slice(box[0].length);
    const header=/^\/W\s+(\d+)\s+\/H\s+(\d+)\s+\/BPC\s+1\s+\/IM\s+true\s+ID(?:\r\n|\s)/.exec(body);
    if(!header || +header[1]!==w || +header[2]!==h || w%1 || h%1)return false;
    const row=Math.ceil(w/8),offset=header[0].length;
    if(!/^\s+EI\s+Q\s*$/.test(body.slice(offset+row*h)))return false;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      if(body.charCodeAt(offset+j*row+(i>>3)) & (128>>(i%8)))return false;
    }
    return true;
  }
  function type3Codes(source) {
    const codes = new Map(), excluded = new Set();
    const key = name => PDFLib.PDFName.of(name);
    try {
      const fonts = source.node.Resources()?.lookup(key("Font"));
      for (const name of fonts?.keys() || []) {
        const font = fonts.lookup(name);
        if (String(font?.get(key("Subtype"))) !== "/Type3") continue;
        const glyphs = font.lookup(key("CharProcs"));
        for (const glyph of glyphs?.keys() || []) {
          if (!/^\/\d{1,3}$/.test(String(glyph))) continue;
          const code = Number(String(glyph).slice(1));
          const stream = glyphs.lookup(glyph);
          if (!stream?.contents || stream.contents.length > 512) continue;
          const data = PDFLib.decodePDFRawStream(stream).decode();
          let hash = 2166136261;
          for (const byte of data) hash = Math.imul(hash ^ byte, 16777619);
          const c = type3Alphabet.get(hash >>> 0) || (bitmapMinus(data) ? "−" : undefined);
          if (!c || (codes.has(code) && codes.get(code) !== c)) excluded.add(code);
          else codes.set(code, c);
        }
      }
    } catch { return new Map(); }
    for (const code of excluded) codes.delete(code);
    return codes;
  }

  function baselineOrigin(glyph) {
    if (!Number.isFinite(glyph.baseline)) return null;
    switch (glyph.rotation) {
      case 0: return [glyph.rect[0], glyph.baseline];
      case 90: return [glyph.baseline, glyph.rect[1]];
      case 180: return [glyph.rect[2], glyph.baseline];
      case 270: return [glyph.baseline, glyph.rect[3]];
      default: return null;
    }
  }

  // In older typeset PDFs a single Greek letter or prime may be a CCITT
  // image mask. Match the decoded, 1-bit glyph (dimensions and all pixels),
  // never the resource ID, article or width alone. Unknown images stay put.
  const bitmapAlphabet = new Map([
    ["56x66-fa2139ee", "μ"], ["40x46-24d0df45", "ε"], ["24x37-27d197b1", "′"],
    ["48x74-962c115e", "δ"], ["56x46-a77eb684", "α"], ["64x93-3929aafe", "β"],
    ["56x66-c837379d", "γ"], ["56x73-f0b5e355", "λ"], ["40x46-d9c5146d", "c"],
    ["56x94-8bd7782c", "f"], ["32x66-6d7d0885", "t"], ["48x90-679a0ef8", "j"],
    ["64x71-14540cae", "Γ"], ["72x71-35ebc8d5", "Z"], ["40x31-3ea942b5", "r"],
    ["32x31-393d7aa2", "e"], ["40x31-52e279e4", "n"], ["16x50-d0e0ce7b", "i"],
    ["48x47-fd640b1a", "a"], ["56x45-21b1c5c3", "n"], ["32x65-c0025d33", "t"],
    ["48x69-22129205", "0"], ["16x11-cdc400ee", "."], ["48x69-cd50d5de", "8"],
    ["72x24-1e052e25", "∼"], ["40x68-858aaacf", "1"], ["48x69-c22b95dd", "4"],
    ["48x68-c41cc552", "2"], ["48x71-6d9e89c", "7"], ["48x69-67a28fa3", "3"],
    ["40x49-1eb3ae5d", "0"], ["32x48-73aa4f8", "1"], ["32x48-35e445e8", "2"], ["40x103-cdd3e076", "/"],
    // The italic u has an entrance stroke and no descender. Keep the
    // taller Greek mu in its own slot even beside the same delta.
    ["48x31-b5c14b6f", "u"], ["32x32-4b2b8945", "°"], ["64x5-afcfd740", "−"],
    ["72x69-2de0757e", "+"], ["72x27-bc1e8b65", "="], ["56x51-2ffd06dc", "×"],
    ["24x103-e6fc543b", "("], ["24x103-97c068cb", ")"], ["16x31-cd9b63ac", ","],
    ["32x31-95bd7315", "″"], ["80x72-a836953", "R"], ["56x45-3e276fd5", "π"],
    ["32x49-21284ccd", "5"], ["40x45-378012fe", "ε"], ["48x69-fcfd1a81", "5"],
    ["40x49-fdfbba53", "3"], ["40x45-3652a538", "g"], ["72x31-324456ab", "m"],
    ["24x49-5c9ed601", "i"], ["104x71-7fb61dd7", "M"], ["32x31-e661768d", "s"],
    ["48x73-a9e58a1e", "d"], ["64x46-d3ecba9e", "ω"], ["56x45-6e6b2939", "σ"],
    ["88x71-b46e88c4", "H"], ["88x71-d6aa9579", "N"], ["64x72-f1dbf28", "J"],
    ["32x31-d3cf814", "c"], ["40x50-56b5d4e6", "7"], ["40x49-29dd865b", "8"],
    ["80x45-7765b80", "m"], ["48x69-9a5f64a5", "6"], ["40x74-c82ff3ab", "θ"],
    ["64x93-8fef1504", "ψ"]
  ]);

  function resolvePdfObj(page, win, id) {
    if (page.objs.has(id)) {
      try { return Cu.waiveXrays(page.objs.get(id)); } catch { return null; }
    }
    if (typeof page.objs.get !== "function") return null;
    return new Promise(resolve => {
      let settled = false;
      const timer = win.setTimeout(() => {
        if (!settled) { settled = true; resolve(null); }
      }, 1500);
      try {
        page.objs.get(id, obj => {
          if (!settled) {
            settled = true;
            win.clearTimeout(timer);
            try { resolve(Cu.waiveXrays(obj)); } catch { resolve(null); }
          }
        });
      } catch {
        if (!settled) {
          settled = true;
          win.clearTimeout(timer);
          resolve(null);
        }
      }
    });
  }

  // Glyphs useful inside a display, but ambiguous beside a prose line.
  const displayBitmaps = new Map([
    ["64x71-6b53cc97","L"], ["48x47-2df3c20d","o"], ["48x67-603a25fc","g"],
    ["32x48-73aa4f8","1"], ["8x103-be04b928","|"],
    ["96x249-6fb8fbdf","√"], ["96x125-2cd0a610","√"], ["88x104-65a219e2","√"],
    ["96x187-1176c5a4","√"], ["56x72-822309e8","h"],
    ["56x247-6f343f90","("], ["56x247-a07a695e",")"], ["48x4-ecb236e9","−"]
  ]);
  async function bitmapLetters(page, win, list) {
    const ops = win.pdfjsLib.OPS;
    if (!list.fnArray.includes(ops.paintImageMaskXObject)) return [];
    const memo = new Map(), stack = [], letters = [];
    let maskBytes=0;
    const canvas = win.document.createElement("canvas");
    let matrix = [1, 0, 0, 1, 0, 0];
    try {
      for (const [index, op] of list.fnArray.entries()) {
        const args = list.argsArray[index];
        if (op === ops.save || op === ops.paintFormXObjectBegin) {
          stack.push(matrix);
          if (op === ops.paintFormXObjectBegin && args[0]) matrix = multiply(matrix, args[0]);
        } else if (op === ops.restore || op === ops.paintFormXObjectEnd) {
          matrix = stack.pop() || matrix;
        } else if (op === ops.transform) matrix = multiply(matrix, args);
        else if (op === ops.paintImageMaskXObject) {
          const { data, width, height } = args[0];
          if (width > 128 || height > 320 || typeof data !== "string" ||
              matrix[0] <= 0 || matrix[0] > 18 || matrix[3] <= 0 || matrix[3] > 32 ||
              Math.abs(matrix[1]) + Math.abs(matrix[2]) > 0.02) continue;
          if (!memo.has(data)) {
            memo.set(data, {c:"?",displayOnly:true});
            const image = await resolvePdfObj(page, win, data);
            if (!image?.bitmap) continue;
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(image.bitmap, 0, 0);
            const pixels = ctx.getImageData(0, 0, width, height).data;
            let hash = 2166136261;
            for (let j = 3; j < pixels.length; j += 4) hash = Math.imul(hash ^ (pixels[j] > 127 ? 1 : 0), 16777619);
            const key=width + "x" + height + "-" + (hash >>> 0).toString(16);
            const c=bitmapAlphabet.get(key) || displayBitmaps.get(key);
            if(c) {
              let mask;
              // Record the original one-bit image, not a downsampled
              // screenshot or a substitute shape from a desktop font.
              if(maskBytes<262144 && width%8===0) {
                const samples=new Uint8Array(width*height/8);
                for(let j=0;j<width*height;j++)if(pixels[j*4+3]>127)samples[j>>3]|=128>>(j%8);
                mask=[width,height,Array.from(samples)];
                maskBytes+=samples.length;
              }
              memo.set(data,{c,mask,displayOnly:!bitmapAlphabet.has(key)});
            }
          }
          const hit = memo.get(data);
          if (hit) letters.push({ ...hit, rect: displayRect([0, 0, 1, 1], matrix) });
        }
      }
    } catch (error) {
      Zotero.debug("Bilingual PDF: " + error);
    } finally {
      canvas.width = canvas.height = 0;
    }
    return letters;
  }

  function inlineBitmapsPass(chars, letters) {
    const slots = new Map();
    const remaining = [];
    for (const item of letters) {
      const { c, rect } = item;
      const [x, y, right, top] = rect;
      let slot, base, distance = Infinity;
      for (const [i, g] of chars.entries()) {
        if (g.rotation || g.diagonal || !g.rect || !Number.isFinite(g.baseline) || g.fontSize < 5) continue;
        // Keep the original text baseline when growing a run of
        // bitmap glyphs. A subscript must not lower the next operand.
        const h = g.bitmapEm ?? g.fontSize;
        const offset = ((y + top) / 2 - (g.bitmapBaseline ?? g.baseline)) / h;
        if (offset < -0.23 || offset > 0.96) continue;
        const gap = Math.max(g.rect[0] - right, x - g.rect[2]);
        if (gap < -0.7 || gap > 1.15 * h) continue;
        const d = gap + h * Math.abs(offset - 0.34);
        if (d < distance) {
          distance = d;
          slot = g.rect[0] >= right - 0.7 ? i : i + 1;
          base = g;
        }
      }
      if (!base) {
        remaining.push(item);
        continue;
      }
      if (!slots.has(slot)) slots.set(slot, []);
      const baseline=base.bitmapBaseline ?? base.baseline, em=base.bitmapEm ?? base.fontSize;
      const lower = (y + top) / 2 < baseline + em * 0.11 && /^[reinumgsc\dμ]$/.test(c);
      slots.get(slot).push({ c, rect, bitmap: true, mathFont: true, rotation: 0,
        bitmapBaseline:baseline,bitmapEm:em,baseline:baseline-(lower ? em*.21 : 0),
        fontSize:em*(lower ? .7 : 1) });
    }
    if (!slots.size) return { chars, remaining };
    const out = [];
    for (let i = 0; i <= chars.length; i++) {
      const group = slots.get(i);
      if (group) {
        group.sort((a,b) => a.rect[0] - b.rect[0]);
        const prev = out.at(-1), next = chars[i];
        const last = group.at(-1);
        if (prev && prev.rect[2] <= group[0].rect[0] + 1 && Math.abs(prev.baseline - group[0].baseline) < prev.fontSize * 0.45) {
          last.lineBreakAfter = prev.lineBreakAfter;
          last.paragraphBreakAfter = prev.paragraphBreakAfter;
          prev.lineBreakAfter = prev.paragraphBreakAfter = false;
          prev.spaceAfter = group[0].rect[0] - prev.rect[2] > 0.8;
        }
        last.spaceAfter = !!next && next.rect[0] - last.rect[2] > 0.8;
        out.push(...group);
      }
      if (i < chars.length) out.push(chars[i]);
    }
    return { chars: out, remaining };
  }

  function inlineBitmaps(chars, letters) {
    if (!letters.length) return chars;
    let cur = chars, rem = letters;
    for (let pass = 0; pass < 8 && rem.length; pass++) {
      const res = inlineBitmapsPass(cur, rem);
      if (res.remaining.length === rem.length) break;
      cur = res.chars;
      rem = res.remaining;
    }
    return cur;
  }

  // Some embedded math fonts are outlined paths, not text or bitmaps. Match
  // their contour, never guess a letter from whitespace or a bounding box.
  // Each signature records path length, aspect ratio and eight normalized
  // end points. A horizontal bar alone is deliberately insufficient.
  const outlines = new Map([
    [252, ["σ",1.1,[20,20,2,17,3,1,15,11,13,17,20,19,12,8,2,12]]],
    [241, ["σ",1.2,[20,20,1,12,5,0,14,9,13,15,20,19,11,8,3,6]]],
    [186, ["≈",1.5,[20,18,9,19,5,15,16,11,20,8,9,8,5,4,16,1]]],
    [286, ["ε",.7,[7,11,12,17,10,20,0,5,11,0,16,5,5,4,13,11]]],
    [279, ["ε",.7,[7,11,12,17,9,20,2,12,7,0,20,3,13,3,4,6]]],
    [332, ["δ",.6,[19,18,5,16,2,10,8,0,13,14,13,18,16,4,2,5]]],
    [336, ["δ",.6,[20,18,9,20,10,13,0,3,18,8,8,17,18,16,7,2]]],
    [313, ["π",1.3,[20,20,3,17,3,8,3,0,8,17,12,0,13,5,16,17]]],
    [234, ["π",1.2,[20,19,1,15,7,14,3,4,6,4,13,14,20,3,15,13]]],
    [196, ["λ",.7,[15,16,12,20,13,15,13,13,0,1,7,4,13,11,20,3]]],
    [398, ["β",.6,[20,17,2,8,6,6,18,9,19,16,8,16,11,14,13,13]]],
    [306, ["α",1.1,[14,14,2,16,10,4,18,2,14,6,17,20,2,6,12,13]]],
    [35, ["Δ",.9,[10,20,0,1,0,0,20,1,11,20,10,20,3,2,10,16]]],
    [16, ["−",8.4,[20,0,20,0,20,20,20,20,0,20,0,0,0,0,20,0]]]
  ]);
  function outlineChar(path, bounds) {
    const sig = outlines.get(path?.length);
    return sig && matchesOutline(path, bounds, sig) ? sig[0] :
      globalThis.FulltextMathArt?.outline?.(path,bounds);
  }
  // These pointed brackets and the tilde accent are only meaningful
  // with a matching base in a table. Keep them out of ordinary prose.
  const tablePaths=[
    ["⟨",.306,[20,20,16,20,0,10,0,10,16,0,20,0,5,10,20,20]],
    ["⟩",.282,[15,10,0,0,4,0,20,10,20,10,4,20,0,20,15,10]],
    ["\u0303",2.544,[19,20,15,11,11,16,6,19,1,0,7,7,11,3,20,20]],
    ["Δ",.91,[20,0,20,1,10,20,0,1,20,0,16,2,9,16,10,16]],
    ["−",10.09,[20,0,20,0,20,20,20,20,0,20,0,0,0,0,20,0]],
    ["−",9.63,[20,0,20,0,20,20,20,20,0,20,0,0,0,0,20,0]]
  ];
  function tablePath(path,bounds){
    if(path?.length===16 || path?.length===25 || path?.length===38 || path?.length===94){
      const mark=tablePaths.find(sig=>matchesOutline(path,bounds,sig));
      if(mark)return mark[0];
    }
    const c=outlineChar(path,bounds);
    return c && /^(?:\p{Script=Greek}|−)$/u.test(c) ? c : undefined;
  }
  function matchesOutline(path, bounds, sig) {
    if (bounds?.length !== 4) return false;
    const [l,b,r,t] = bounds;
    if (!(r>l && t>b) || Math.abs((r-l)/(t-b)-sig[1]) > .09) return;
    const pts = [];
    for (let i=0; i<path.length;) {
      const cmd = path[i++];
      if (cmd === 4) continue;
      const step = [2,2,6,4][cmd];
      if (!step || i+step > path.length) return;
      i += step;
      pts.push([(path[i-2]-l)/(r-l), (path[i-1]-b)/(t-b)]);
    }
    return pts.length && sig[2].every((v,i) =>
      Math.abs(pts[Math.floor((i>>1)*pts.length/8)][i%2]*20-v)<1);
  }

  // These signatures are only evidence inside a tightly clipped display
  // equation. Do not introduce primes or minus signs into running prose.
  const displayOutlines = new Map([
    [38, [["Δ",.91,[20,0,20,1,10,20,0,1,20,0,16,2,9,16,10,16]]]],
    [57, [["r",.53,[20,19,13,20,6,20,0,20,6,0,6,10,13,17,18,16]]]],
    [123, [["τ",.86,[8,5,14,0,18,3,11,8,20,19,9,20,2,16,9,17]]]],
    [188, [["τ",.95,[5,3,14,4,9,5,9,9,17,17,20,20,0,15,5,17]]]],
    [283, [["∞",1.76,[20,10,12,17,8,19,0,10,10,7,19,2,12,9,5,4]]]],
    [353, [["ω",1.20,[10,6,10,15,7,5,8,20,2,1,9,4,19,18,18,15]]]],
    [16, [
      ["−",10.09,[20,0,20,0,20,20,20,20,0,20,0,0,0,0,20,0]],
      ["−",9.63,[20,0,20,0,20,20,20,20,0,20,0,0,0,0,20,0]]]],
    [34, [["′",0.54,[0,1,0,1,4,0,18,14,20,17,15,20,9,16,0,1]]]],
    [48, [["′",0.5,[0,1,3,0,18,15,20,18,16,20,13,19,11,18,10,17]]]],
    [68, [
      ["″",1.06,[0,1,2,0,10,17,4,16,10,1,12,0,20,17,14,16]],
      ["″",1,[10,1,11,0,20,18,15,17,0,1,1,0,10,18,5,17]]]],
    [78, [
      ["τ",0.96,[20,20,9,20,0,13,10,17,8,0,15,6,9,6,19,17]],
      ["↓",0.49,[19,6,14,4,11,5,9,20,7,4,1,6,10,0,20,6]],
      ["↑",0.49,[20,14,10,20,0,14,6,16,9,15,11,0,13,16,19,14]]]],
    [86, [["{top",0.26,[6,0,6,11,11,18,20,19,16,20,7,18,1,13,0,0]],
      ["{bottom",0.26,[0,20,0,10,3,4,11,1,20,0,16,1,8,5,6,20]],
      ["}top",0.26,[20,0,20,10,17,16,9,19,0,20,4,19,12,15,14,0]]]],
    [100, [["}bottom",0.26,[14,20,13,6,9,2,3,1,0,0,9,1,17,4,20,10]]]],
    [140, [["{waist",0.14,[0,10,12,8,20,0,16,9,6,10,19,12,12,20,9,11]],
      ["}waist",0.13,[20,10,9,12,0,20,4,11,13,10,1,8,8,0,11,9]]]],
    [101, [["σ",1.19,[20,20,6,18,0,6,16,11,14,15,19,17,13,11,3,5]]]],
    [110, [["λ",0.63,[20,4,15,5,13,20,12,18,14,13,4,0,13,4,15,0]]]],
    [135, [["α",1.16,[20,19,15,15,0,7,15,0,16,3,20,19,12,10,3,6]]]],
    [150, [["π",1.2,[20,20,2,14,4,7,3,1,9,17,10,4,13,4,14,13]]]],
    [154, [["ε",0.85,[17,5,4,5,16,11,12,12,15,19,18,14,3,14,8,0]]]],
    [160, [["μ",0.82,[19,10,17,10,12,11,7,11,0,0,4,3,7,6,13,7]]]],
    [194, [["ν",0.96,[7,0,19,12,17,20,15,12,7,3,9,15,6,20,6,11]]]],
    [200, [["∞",1.84,[20,10,5,20,0,14,15,0,12,15,16,2,9,7,1,12]]]],
    [211, [["δ",0.65,[20,18,8,18,10,13,19,8,8,17,16,18,20,18,7,1]]]],
    [231, [["ξ",0.48,[13,20,8,13,14,3,8,0,2,8,17,12,9,13,18,19]]]]
  ]);
  const curvedFences = [
    ["(top",.31,[19,20,10,17,1,10,0,6,5,0,7,10,9,14,20,20]],
    ["(bottom",.31,[20,0,14,3,7,10,5,13,0,20,1,10,4,6,19,0]],
    [")top",.31,[0,20,6,17,13,10,15,7,20,0,19,10,16,14,1,20]],
    [")bottom",.31,[1,0,10,3,19,10,20,14,15,20,13,10,11,6,0,0]]
  ];
  const segmentedRoots = [
    ["start",1.5,[0,5,0,5,17,20,17,20,20,15,20,15,3,0,3,0]],
    ["down",.57,[0,20,0,20,17,0,17,0,20,0,20,0,3,20,3,20]],
    ["up",.23,[0,0,0,0,17,20,17,20,20,20,20,20,3,0,3,0]]
  ];
  function mathPath(path,bounds,rect) {
    const w=rect[2]-rect[0], h=rect[3]-rect[1];
    if(path.length===72 && h>w*2.5 && h<w*4)
      return curvedFences.find(s=>matchesOutline(path,bounds,s))?.[0] || "?";
    if(path.length===94 && matchesOutline(path,bounds,["tilde",2.92,[18,20,15,11,11,15,6,19,2,0,7,7,11,2,20,20]]))
      return "tilde";
    if(path.length===16 && w<1.4 && h>3*w && matchesOutline(path,bounds,
        ["stem",w/h,[20,0,20,0,20,20,20,20,0,20,0,0,0,0,20,0]]))return "stem";
    if(path.length===16 && w>=1.4 && w<=3.4 && h<.85 && matchesOutline(path,bounds,
        ["dash",4.15,[20,0,20,0,20,20,20,20,0,20,0,0,0,0,20,0]]))return "dash";
    if(path.length===13 && w<3 && h<16) {
      const root=segmentedRoots.find(s=>matchesOutline(path,bounds,s));
      if(root)return root[0];
    }
    // Stretchable square brackets consist of two overlapping L polygons.
    // Require six straight edges and the cap/stem proportions. We only
    // use these if the opposite half can be paired in the same form.
    if(path.length===22 && path[0]===0 && path[21]===4 && h>w*2.5 && h<w*9 &&
       path[1]===path[19] && path[2]===path[20]) {
      const [l,t,r,b]=bounds;
      let stem,cap;
      for(let i=3;i<21;i+=3){
        const dx=Math.abs(path[i+1]-path[i-2]), dy=Math.abs(path[i+2]-path[i-1]);
        if(path[i]!==1 || (dx===0)===(dy===0))return "?";
        if(dx>(r-l)*.99)cap=path[i+2];
        if(dy>(b-t)*.99)stem=path[i+1];
      }
      const xs=[...new Set([1,4,7,10,13,16].map(i=>path[i]))].sort((a,b)=>a-b);
      const ys=[...new Set([2,5,8,11,14,17].map(i=>path[i]))].sort((a,b)=>a-b);
      if(xs.length===3 && ys.length===3 && (stem===l||stem===r) && (cap===t||cap===b) &&
         Math.abs(xs[1]-stem)<.48*(r-l) && Math.abs(ys[1]-cap)<.12*(b-t))
        return (stem===l?"[":"]")+(cap===b?"top":"bottom");
    }
    // PDF fill closes an open subpath. Both encodings below describe
    // the same four, axis-aligned corners of the rule.
    if((path.length===12 || path.length===13 && path[12]===4) &&
        path[0]===0 && path[3]===1 && path[6]===1 && path[9]===1 &&
        path[2]===path[5] && path[4]===path[7] && path[8]===path[11] && path[1]===path[10]) {
      if(h<=1.3 && w>=4 && w>h*13) return "frac";
      if(w<=1.3 && h>=4 && h>w*8) return "|";
      if(h<=.75 && w>4 && w>h*9 && w<12)return "cap";
      if(h<=.65 && w>2 && w<=4 && w>h*8)return "bar";
    }
    // The two sides of the vinculum, the descending hook and the rising
    // stroke are one filled polygon. Its width varies with the radicand.
    if((path.length===33 || path.length===34 && path[33]===4) && path[0]===0 && h>4 && w>h*.55 &&
        path[11]===path[14] && path[13]===path[16] && path[17]===path[20] &&
        path[1]<path[4] && path[4]<path[7] && path[7]<path[10] && path[10]<path[13] &&
        path[8]<path[2] && path[2]<path[5] && path[5]<path[11] && path[23]<path[8] &&
        path[11]>path[17] && path[11]-path[17]<(bounds[3]-bounds[1])*.12) return "sqrt";
    return outlineChar(path,bounds) ||
      displayOutlines.get(path.length)?.find(s=>matchesOutline(path,bounds,s))?.[0] || "?";
  }

  // Some typesetters draw the division slash between f(A) and f(B)
  // as a thin filled quadrilateral. Its absence in the text layer does
  // not authorize inferring an operator from the gap alone.
  function quotientSlash(path, bounds) {
    if(!(path?.length===12 || path?.length===13 && path[12]===4) ||
       path[0]!==0 || path[3]!==1 || path[6]!==1 || path[9]!==1 ||
       path[2]!==path[5] || path[8]!==path[11] || path[2]<=path[8])return false;
    const h=path[2]-path[8], nib=path[4]-path[1], run=path[1]-path[10];
    return nib>.032*h && nib<.085*h && run>.38*h && run<.56*h &&
      Math.abs(path[7]-path[10]-nib)<.003*h &&
      [path[10],path[8],path[4],path[2]].every((x,i)=>Math.abs(bounds?.[i]-x)<.003*h);
  }
  function quotientSlot(row,index,em){
    const mark=row[index],left=row[index-1],right=row[index+1];
    if(!left || !right || mark.fontSize!==em)return false;
    const [x,y,r,t]=mark.rect;
    if(t-y<.76*em || t-y>.94*em || r-x<.36*em || r-x>.63*em ||
       x-left.rect[2]<0 || x-left.rect[2]>.21*em || right.rect[0]-r<0 || right.rect[0]-r>.21*em)return false;
    const before=row.slice(Math.max(0,index-7),index).map(g=>g.c).join("");
    const after=row.slice(index+1,index+8).map(g=>g.c).join("");
    const a=before.match(/([A-Za-zα-ωΑ-Ω])\([A-Za-zα-ωΑ-Ω]{1,4}\)$/u), b=after.match(/^([A-Za-zα-ωΑ-Ω])\([A-Za-zα-ωΑ-Ω]{1,4}\)/u);
    return !!a && !!b && a[1]===b[1] &&
      row.slice(index-a[0].length,index+1+b[0].length).every((g,k,seq)=>
        Math.abs(g.fontSize-em)<.1*em && Math.abs(g.baseline-mark.baseline)<.09*em &&
        (!k || g.rect[0]-seq[k-1].rect[2]<.22*em));
  }

  // Subscripts may be emitted at the very end of a run, e.g. H K/μ,
  // c, 0, s. Reorder only the connected prose row with a known outline.
  function inlineOutlines(chars, shapes) {
    if (!shapes.length) return chars;
    const rows = new Map();
    for (const {c, rect} of shapes) {
      const [x,y,r,t] = rect, mid=(y+t)/2;
      let anchor, best=Infinity;
      for (let i=0; i<chars.length; i++) {
        const g=chars[i], em=g.fontSize;
        if (g.diagonal || g.rotation || !g.rect || !Number.isFinite(g.baseline) || !(em>=5)) continue;
        const dy = (mid-g.baseline)/em;
        const gap = Math.max(x-g.rect[2],g.rect[0]-r);
        if (gap<-.25*em || gap>1.35*em || dy<.05 || dy>.52 || t-y>em*.92) continue;
        const score = Math.abs(dy-.27)*2 + Math.max(0,gap)/em;
        if (score<best) {best=score;anchor=i;}
      }
      if (anchor===undefined) continue;
      const a=chars[anchor];
      const base=chars.slice(Math.max(0,anchor-12),anchor+13).filter(g=>!g.diagonal && !g.rotation &&
        g.rect && g.fontSize>=a.fontSize && g.fontSize<1.6*a.fontSize &&
        Math.abs(g.baseline-a.baseline)<a.fontSize*.68 &&
        Math.abs(g.rect[0]-x)<a.fontSize*10).sort((g,h)=>h.fontSize-g.fontSize)[0] || a;
      const em=base.fontSize;
      const near = g => g?.rect && !g.rotation && !g.diagonal &&
        Math.abs(g.baseline-base.baseline)<em*.55 && g.fontSize>=em*.45 && g.fontSize<em*1.29 &&
        g.rect[2] >= x-65*em && g.rect[0] <= r+65*em;
      let left=anchor, right=anchor;
      while (near(chars[left-1]) && anchor-left<220 &&
        (chars[left].rect[0]-chars[left-1].rect[2]<em*1.7 || chars[left-1].fontSize<em*.89)) left--;
      let far=chars[right].rect[2];
      while (near(chars[right+1]) && right-left<220 &&
        (chars[right+1].rect[0]-far<em*1.7 || chars[right].fontSize<em*.89)) {
        far=Math.max(far,chars[++right].rect[2]);
      }
      if (right-left < 4 || right-left > 220) continue;
      const row=chars.slice(left,right+1);
      if (!/[a-z]{3}/.test(row.map(g=>g.c).join(""))) continue;
      if (row.some(g=>Math.min(g.rect[2],r)-Math.max(g.rect[0],x)>(r-x)*.52)) continue;
      if (!rows.has(left)) rows.set(left,{right,row,em,extra:[]});
      const group=rows.get(left);
      if (right===group.right && !group.extra.some(g=>Math.abs(g.rect[0]-x)<.2))
        group.extra.push({c,rect,bitmap:true,mathFont:true,rotation:0,fontSize:a.fontSize,baseline:a.baseline});
    }
    const out=chars.slice();
    let next=chars.length;
    for (const [left,{right,row,em,extra}] of [...rows].sort((a,b)=>b[0]-a[0])) {
      if (right>=next) continue;
      const tail=row.at(-1);
      const all=row.concat(extra).sort((a,b)=>a.rect[0]-b.rect[0]);
      if (all.some((g,i)=>i && g.rect[0]-all[i-1].rect[2]>em*1.65)) continue;
      const valid = all.filter((g,i)=>!extra.includes(g) || (g.c==="/" ? quotientSlot(all,i,em) : g.c!=="−" ||
        (/\d$/.test(all[i-1]?.c||"") && /^\d/.test(all[i+1]?.c||"") &&
         extra.some(s=>s.c!=="−" && s.c!=="/"))));
      if (valid.length===row.length) continue;
      const merged = valid.map((g,i)=>{
        const following=valid[i+1], last=!following;
        const changed=extra.includes(g)||extra.includes(following)||g.lineBreakAfter||g.paragraphBreakAfter;
        const gap=last ? 0 : following.rect[0]-g.rect[2];
        const join=!last && (gap<em*.11 || (following.fontSize<em*.89 && gap<em*.19) ||
          (gap<em*.3 && (g.c==="/" || following.c==="/" || following.c===",")));
        return {...g,lineBreakAfter:last && tail.lineBreakAfter,paragraphBreakAfter:last && tail.paragraphBreakAfter,
          spaceAfter: last ? tail.spaceAfter : !join && (changed ? gap > em*.16 : g.spaceAfter)};
      });
      out.splice(left,row.length,...merged);
      next=left;
    }
    return out;
  }

  // Plots can contain thousands of points far from the equations. Once
  // the formula anchors are known, discard only unclassified paths well
  // outside them. Keep the original per-page ceiling in the stored plan.
  function compactPlotMarks(ink,tags){
    if(ink.marks.length<=2048)return true;
    if(!tags.length || tags.length>100 || ink.marks.length>6144)return false;
    const zones=tags.map(({rect:r})=>[r[1]-112,r[3]+112]);
    const marks=[],outlines={};
    for(const [index,mark] of ink.marks.entries()){
      const [kind,,t,,b]=mark;
      if(kind==="?" && !zones.some(([lo,hi])=>t<=hi && b>=lo))continue;
      if(marks.length===2048)return false;
      if(ink.outlines[index])outlines[marks.length]=ink.outlines[index];
      marks.push(mark);
    }
    Object.assign(ink,{marks,outlines,zones});
    return true;
  }

  // A corresponding-author symbol can have no text-layer item at all.
  // Its origin is above the name baseline. Require an explicit asterisk
  // engraving and an exact slot between a letter and a byline separator.
  function bylineStar(chars,visibility,after,{start,end,fontName,operator,em}) {
    if(operator!=="*" || fontFamilyName(fontName)!=="AdvMacms" ||
        !(em>=4 && em<=26 && end[0]-start[0]>.18*em && end[0]-start[0]<.9*em))return false;
    for(let i=0;i<chars.length-1;i++){
      const a=chars[i];
      if(!a.rect || a.rotation || a.diagonal || visibility.get(i)===false ||
         !/^\p{L}$/u.test(a.c) || !Number.isFinite(a.baseline) ||
         Math.abs(a.rect[2]-start[0])>.12*em || after.has(i) ||
         start[1]-a.baseline<.20*em || start[1]-a.baseline>.72*em)continue;
      let j=i+1;
      while(j<i+4 && j<chars.length && /^\s+$/.test(chars[j].c))j++;
      const b=chars[j];
      if(!b?.rect || b.rotation || b.diagonal || visibility.get(j)===false ||
          !/^[,;]$/.test(b.c) || !Number.isFinite(b.baseline) ||
          Math.abs(b.rect[0]-end[0])>.12*em || Math.abs(b.baseline-a.baseline)>em*.10)continue;
      after.set(i,{c:"*",u:"*",fontName,fontSize:Math.min(em*.72,a.fontSize*.78),
        rotation:0,baseline:start[1],rect:[start[0],start[1]-.14*em,end[0],start[1]+.58*em]});
      return true;
    }
    return false;
  }

  // TeX prints bars and rings as separate marks. Use the decoded slot
  // and horizontal advance as well as the position. A crystallographic
  // bar sits above a digit, but an italic mean-value bar may be painted
  // on the same baseline as its letter. Ambiguous matches stay untouched.
  function digitBars(chars,marks,transform) {
    if(!marks.length || marks.length>32)return;
    const bases=chars.filter(g=>!g.diagonal && !g.rotation && /^[0-9A-Za-z]$/.test(g.c) &&
      g.rect && g.fontSize>0 && Number.isFinite(g.baseline));
    const used=new Map();
    for(const [x,y,r,em,slot,scale=1,code]of marks){
      const ring=slot==="/C23";
      // Horizontal text scaling belongs to the slot's advance only.
      if(!(em>=3 && em<=30 && scale>=.82 && scale<=1.18 &&
          Math.abs((r-x)/(em*scale)-(ring ? .75 : .5))<.015))continue;
      const hits=bases.filter(g=>{
        const [left,base]=point(transform,g.rect[0],g.baseline);
        const width=(g.rect[2]-g.rect[0])/em;
        if(Math.abs(g.fontSize/em-1)>=.18)return false;
        if(ring)return g.c==="A" && width>.56 && width<.81 &&
          Math.abs(left+.5*width*em-(x+r)/2)<.08*em && base-y>.20*em && base-y<.42*em;
        // The stroked h is printed as two superimposed half-em slots.
        // A genuine overbar above an italic h has a different baseline.
        if(slot==="/C22" && code===2 && g.c==="h" && fontFamilyName(g.fontName)==="AdvTimes-i")
          return Math.abs(width/scale-.5)<.004 && Math.abs((r-x)/(em*scale)-.5)<.004 &&
            Math.abs(g.fontSize/em-1)<.015 && Math.abs(left-x)<.06*em && Math.abs(base-y)<.01*em;
        if(slot==="/C22" && /^[a-zA-Z]$/.test(g.c) && /^(?:AdvSPSMI|AdvPSSPSMI|AdvP4C4E51)$/.test(fontFamilyName(g.fontName)))
          return Math.abs(left+.5*width*em-(x+r)/2)<.08*em && width>.26 && width<.69 &&
            Math.abs(base-y)<.08*em;
        return /^\d$/.test(g.c) && Math.abs(left-x)<.14*em && width>.38 && width<.65 &&
          base-y>.12*em && base-y<.42*em;
      });
      if(hits.length===1)used.set(hits[0],used.has(hits[0])?null:[x,y,r,em,slot]);
    }
    for(const [g,mark]of used)if(mark){
      if(mark[4]==="/C23")g.c=g.u="Å";
      else {
        g.c=g.u=g.c==="h" && fontFamilyName(g.fontName)==="AdvTimes-i"?"ℏ":g.c+"\u0305";
        g.detachedBar=mark.slice(0,4);
      }
    }
  }
  // Process-black CMYK strokes can be converted to dark grey. A horizontal
  // line in a twice-flipped form then misses both the normal page path and
  // the pure-black radical collector. Record only one fully visible stroke.
  function flippedRule(path,m,clip,state){
    if(path?.length!==6 || path[0]!==0 || path[3]!==1 || !m ||
       !(m[0]>0 && m[3]>0 && Math.abs(m[1])+Math.abs(m[2])<.0001) ||
       !/^#[\da-f]{6}$/i.test(state.strokeColor) || state.strokeColor==="#000000" ||
       !(state.strokeAlpha>=.99))return;
    const rgb=state.strokeColor.slice(1).match(/../g).map(s=>parseInt(s,16));
    if(Math.max(...rgb)>65 || Math.max(...rgb)-Math.min(...rgb)>14)return;
    const x=m[4]+path[1]*m[0],y=m[5]+path[2]*m[3],r=m[4]+path[4]*m[0],b=m[5]+path[5]*m[3];
    const w=state.lineWidth*m[3];
    if(w>=.05 && w<=1.4 && r-x>=1.6 && r-x<=260 && r-x>6*w && Math.abs(b-y)<.05 &&
       x>=clip[0]-.05 && r<=clip[2]+.05 && y>=clip[1] && y<=clip[3])return [x,(y+b)/2,r,w];
  }
  async function visibleChars(page, win, viewport, chars, operatorCodes, type3) {
    const OPS = win.pdfjsLib.OPS;
    const inspection = Cu.waiveXrays(await page.getOperatorList());
    // A scanned page can carry a hidden, stale OCR text layer. On pages
    // with large raster images verify which lines actually draw any ink.
    const hasRaster = inspection.fnArray.some((op,i) => {
      const args = inspection.argsArray[i];
      return op === OPS.paintImageXObject && args?.[1] * args?.[2] >= 300000 ||
        op === OPS.paintInlineImageXObject && args?.[0]?.width * args?.[0]?.height >= 300000;
    });
    const allLetters = await bitmapLetters(page, win, inspection);
    const letters = allLetters.filter(l=>!l.displayOnly);
    const bitmaps=allLetters.map(l=>[l.c,...displayRect(l.rect,viewport.transform),l.mask]);
    const hasClip = inspection.fnArray.some(op =>
      op === OPS.paintFormXObjectBegin || op === OPS.beginGroup || op === OPS.clip || op === OPS.eoClip);
    const hasLegacyMath = chars.some(glyph => {
      const family = fontFamilyName(glyph.fontName);
      return operatorCodes.has(glyph.fontName) || isMathFont(glyph.fontName) ||
        family.startsWith("AdvGulliver") || Object.hasOwn(legacySymbols, family);
    });
    if (!hasClip && !hasLegacyMath && !operatorCodes.size && !type3.size && !bitmaps.length) {
      return { chars: inlineBitmaps(joinedSymbols(chars.map(g => ({ ...legacyGlyph(g), mathExt: isMathExtFont(g.fontName), mathFont: isMathFont(g.fontName) }))), letters), hasClip: false, hasRaster };
    }
    const candidates = new Map();
    const byUnicode = new Map();
    for (const [index, glyph] of chars.entries()) {
      if (glyph.diagonal) continue;
      const origin = baselineOrigin(glyph);
      if (!origin) continue;
      const pt = point(viewport.transform, ...origin);
      const uNorm = (glyph.u || glyph.c).normalize("NFKC");
      const key = glyph.fontName + "\0" + uNorm;
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push({ index, origin: pt });
      if (!byUnicode.has(uNorm)) byUnicode.set(uNorm, []);
      byUnicode.get(uNorm).push({ index, origin: pt });
    }
    const visibility = new Map(), decoded = new Map(), recovered = [], rules=[], shapes=[], bars=[], brackets=[], notes=[];
    const mathInk={frames:[],marks:[],roofs:[],print:[],bitmaps,faces:[],rules:[],outlines:{}};
    let outlineBytes=0;
    const faceIDs=new Map();
    const pageFromDisplay = inverse(viewport.transform);
    const canvas = win.document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    // Execute PDF graphics state and clipping without painting a second visible page.
    context.beginPath();
    context.rect(0, 0, 0, 0);
    context.clip();
    const stack = [];
    let ctm = Array.from(viewport.transform);
    let clip = [0, 0, viewport.width, viewport.height];
    let task;
    const params = new win.Object();
    params.canvas = canvas;
    params.canvasContext = context;
    params.viewport = viewport;
    // Background reader tabs do not reliably receive animation frames.
    params.intent = "print";
    params.annotationMode = 0;
    params.operationsFilter = Cu.exportFunction(index => {
      const render = task._internalRenderTask;
      const list = render.operatorList;
      const op = list.fnArray[index], args = list.argsArray[index];
      const graphics = render.gfx;
      // A single opaque sample stretched by the graphics transform is
      // sometimes the only printed roof or fraction line in a display.
      // Do not promote an ordinary image or a clipped stencil to a rule.
      if(op===OPS.paintSolidColorImageMask && graphics.contentVisible && graphics.current.fillAlpha>=.99 &&
          mathInk.rules.length<1024 && Math.abs(ctm[1])+Math.abs(ctm[2])<.002){
        const [l,t,r,b]=displayRect([0,0,1,1],ctm);
        if(r-l>=2 && r-l<viewport.width*.64 && b-t>=.09 && b-t<=1.4 && r-l>(b-t)*6 &&
            l>=clip[0]-.05 && t>=clip[1]-.05 && r<=clip[2]+.05 && b<=clip[3]+.05)
          mathInk.rules.push([l,(t+b)/2,r,b-t]);
      }
      // A form's clipping rectangle is often more accurate than an OCR
      // box. Keep small geometric records only, never page drawing programs.
      // A second vertical flip in an embedded equation turns the local
      // y-axis down. Such editors group several independent pen strokes
      // (including the previous fraction bar) into one drawing operation.
      if(op===OPS.constructPath && args?.[0]===OPS.stroke && ctm[3]>0 &&
          graphics.contentVisible && !mathInk.overflow && mathInk.rules.length<1024){
        const rule=flippedRule(args[1]?.[0],ctm,clip,graphics.current);
        if(rule && !graphics.ctx.getLineDash().length)mathInk.rules.push(rule);
      }
      if(op===OPS.constructPath && args?.[0]===OPS.stroke && ctm[0]>0 && ctm[3]>0 &&
          Math.abs(ctm[1])+Math.abs(ctm[2])<.0001 && graphics.contentVisible &&
          !mathInk.penOverflow && typeof FulltextMathArt!=="undefined" &&
          graphics.current.strokeColor==="#000000" && graphics.current.strokeAlpha>=.99){
        const path=args[1]?.[0];
        if(path?.length && path.length<=96 && !(path.length%6) && !graphics.ctx.getLineDash().length){
          FulltextMathArt.collect(mathInk,path,ctm,clip,graphics.current.lineWidth,graphics.ctx.lineCap);
        }
      }
      if(op===OPS.constructPath && args[2]?.length===4 && graphics.contentVisible && args[1]?.[0] &&
          ctm[0]>0 && ctm[3]<0 && Math.abs(ctm[1])+Math.abs(ctm[2])<.02 && !mathInk.overflow) {
        const path=args[1][0], rect=displayRect(args[2],ctm);
        const w=rect[2]-rect[0], h=rect[3]-rect[1];
        // Straight stroked bars have a zero-area bounding box. Capture
        // their two endpoints and pen width before the filled-path test.
        if(args[0]===OPS.stroke && path.length===6 && path[0]===0 && path[3]===1 &&
            w>=1.6 && w<viewport.width*.64 && h<.075 && rect[0]>=clip[0]-.2 && rect[2]<=clip[2]+.2 &&
            rect[1]>=clip[1]-.2 && rect[3]<=clip[3]+.2){
          const thickness=Math.abs((graphics.current.lineWidth||.4)*ctm[3]);
          if (mathInk.rules.length<1024 && thickness>0 && thickness<=1.4)
            mathInk.rules.push([rect[0],(rect[1]+rect[3])/2,rect[2],thickness]);
        }
        if(w>0 && h>0 && h<=(args[0]===OPS.endPath ? 104:72) && w<viewport.width*.96 && rect[0]>=clip[0]-.8 && rect[2]<=clip[2]+.8 &&
            rect[1]>=clip[1]-.8 && rect[3]<=clip[3]+.8) {
          if(args[0]===OPS.endPath && path.length===13 && w>=16 && h>=5) mathInk.frames.push(rect);
          else if(args[0]===OPS.fill || args[0]===OPS.eoFill || args[0]===OPS.stroke) {
            const kind=args[0]===OPS.stroke ? "?" : mathPath(path,args[2],rect);
            // Some one-digit fractions use a thin filled rectangle rather
            // than a stroke. Require separately verified stacked digits below.
            if (kind==="bar" && rules.length<350 && graphics.current.fillAlpha>=.99) {
              const y=(rect[1]+rect[3])/2;
              const a=point(pageFromDisplay,rect[0],y), b=point(pageFromDisplay,rect[2],y);
              if(Math.abs(a[1]-b[1])<.08 && b[0]>a[0]) rules.push([a[0],a[1],b[0],"digit"]);
            }
            if(args[0]!==OPS.stroke && w<16 && h<16 && outlineBytes<512000 &&
               graphics.current.fillAlpha>=.99 && graphics.current.fillColor==="#000000"){
              if(shapes.length<180 && pageFromDisplay && quotientSlash(path,args[2]) &&
                 rect[0]>=clip[0] && rect[1]>=clip[1] && rect[2]<=clip[2] && rect[3]<=clip[3])
                shapes.push({c:"/",rect:displayRect(rect,pageFromDisplay)});
              const c=tablePath(path,args[2]);
              if(c && (mathInk.tableGlyphs?.length||0)<120){
                (mathInk.tableGlyphs??=[]).push({c,x:rect[0],t:rect[1],r:rect[2],b:rect[3],
                  pen:[Array.from(path),ctm.slice(),args[0]===OPS.eoFill]});
                outlineBytes+=path.length*8;
              }
            }
            // Keep bounded, numeric contours only. Never include source
            // content streams, browser objects or arbitrary PDF operators.
            const glyphPath=kind==="?" && (args[0]===OPS.fill || args[0]===OPS.eoFill) &&
              w<=16 && h<=16 && path.length<=512;
            if((glyphPath || kind!=="?" && kind!=="frac" && path.length<=420) &&
                outlineBytes+path.length*8<=512000 &&
                graphics.current.fillAlpha>=.99 && /^#0{6}$/.test(graphics.current.fillColor)) {
              mathInk.outlines[mathInk.marks.length]=[Array.from(path),ctm.slice(),args[0]===OPS.eoFill];
              outlineBytes+=path.length*8;
            }
            mathInk.marks.push([kind,...rect]);
          }
          if(mathInk.marks.length>6144 || mathInk.frames.length>256)mathInk.overflow=true;
        }
      }
      if (op===OPS.constructPath && (args?.[0]===OPS.fill || args?.[0]===OPS.eoFill) &&
          shapes.length<180 && graphics.contentVisible &&
          (outlines.has(args[1]?.[0]?.length) || globalThis.FulltextMathArt?.known?.(args[1]?.[0]?.length))) {
        const m=multiply(pageFromDisplay,ctm);
        if (m[0]>0 && m[3]>0 && Math.abs(m[1])+Math.abs(m[2])<.02 && args[2]?.length===4) {
          const rect=displayRect(args[2],m), visible=displayRect(args[2],ctm);
          if (rect[2]-rect[0]<14 && rect[3]-rect[1]<14 && visible[0]>=clip[0]-.3 && visible[2]<=clip[2]+.3 &&
              visible[1]>=clip[1]-.3 && visible[3]<=clip[3]+.3) {
            const c=outlineChar(args[1][0],args[2]);
            if (c) shapes.push({c,rect});
          }
        }
      }
      if (op===OPS.constructPath && args?.[0]===OPS.stroke && rules.length<350 && graphics.contentVisible) {
        const coords=args[1]?.[0];
        // Only straight, single-segment paths. Do not infer a fraction
        // bar from a curve, glyph outline, table border or bounding box.
        if (coords?.length===6 && coords[0]===0 && coords[3]===1) {
          const m=multiply(pageFromDisplay,ctm);
          const a=point(m,coords[1],coords[2]),b=point(m,coords[4],coords[5]);
          const span=Math.abs(b[0]-a[0]);
          if (Math.abs(a[1]-b[1])<.08 && span>1.2 && span<130)
            rules.push([Math.min(a[0],b[0]),a[1],Math.max(a[0],b[0])]);
        }
      }
      if (op === OPS.save) {
        stack.push({ ctm: ctm.slice(), clip: clip.slice() });
      } else if (op === OPS.transform) {
        ctm = multiply(ctm, args);
      } else if (op === OPS.paintFormXObjectBegin) {
        stack.push({ ctm: ctm.slice(), clip: clip.slice() });
        if (args[0]) ctm = multiply(ctm, args[0]);
        if (args[1]) {
          const bbox = displayRect(args[1], ctm);
          clip = [Math.max(clip[0], bbox[0]), Math.max(clip[1], bbox[1]),
            Math.min(clip[2], bbox[2]), Math.min(clip[3], bbox[3])];
        }
      } else if (op === OPS.beginGroup) {
        stack.push({ ctm: ctm.slice(), clip: clip.slice() });
        const group = args[0];
        if (group?.bbox) {
          const gCtm = group.matrix ? multiply(ctm, group.matrix) : ctm;
          const bbox = displayRect(group.bbox, gCtm);
          clip = [Math.max(clip[0], bbox[0]), Math.max(clip[1], bbox[1]),
            Math.min(clip[2], bbox[2]), Math.min(clip[3], bbox[3])];
        }
      } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd || op === OPS.endGroup) {
        const prev = stack.pop();
        if (prev) { ctm = prev.ctm; clip = prev.clip; }
        else { ctm = Array.from(viewport.transform); clip = [0, 0, viewport.width, viewport.height]; }
      } else if (op === OPS.showText) {
        const state = graphics.current, font = state.font;
        if (!font || font.vertical) return true;
        const matrix = state.textMatrix ? multiply(ctm, state.textMatrix) : ctm;
        const pathClip = state.clipBox;
        // Inside an isolated beginGroup scratch canvas, state.clipBox uses scratch coordinates.
        const bounds = !graphics.groupLevel && pathClip
          ? [Math.max(clip[0], pathClip[0]), Math.max(clip[1], pathClip[1]),
             Math.min(clip[2], pathClip[2]), Math.min(clip[3], pathClip[3])]
          : clip;
        const isInvisible = !graphics.contentVisible || state.textRenderingMode === 3;
        let advance = 0;
        for (const glyph of args[0]) {
          if (typeof glyph === "number") {
            advance -= glyph * state.fontSize / 1000;
            continue;
          }
          const textX = state.x + advance * state.textHScale * state.fontDirection;
          const textY = state.y + state.textRise;
          const origin = point(matrix, textX, textY);
          const glyphWidth = glyph.width * state.fontSize * state.fontMatrix[0];
          // A TeX radical can have a row of combining overlines at the
          // radical's baseline. Text extraction coalesces them into a few
          // zero-width marks, so save each printed advance before it does.
          if (!isInvisible && !mathInk.overflow && /^[\u0305\u203e\u00af]$/u.test(glyph.unicode) &&
              origin[0]>=bounds[0]-.2 && origin[0]<bounds[2] && origin[1]>=bounds[1] && origin[1]<bounds[3]) {
            const end=point(matrix,textX+glyphWidth*state.textHScale*state.fontDirection,textY);
            if(end[0]>origin[0] && Math.abs(end[1]-origin[1])<.1 && end[0]<=bounds[2]+.2){
              if(mathInk.roofs.length<2048)mathInk.roofs.push([origin[0],origin[1],end[0]]);
              else mathInk.overflow=true;
            }
          }
          const subset = operatorCodes.get(font.name);
          const shape = subset?.shapes.get(glyph.originalCharCode);
          const codes = subset?.codes;
          const family = fontFamilyName(font.name);
          const bitmapCode = font.isType3Font ? type3.get(glyph.originalCharCode) : undefined;
          // For this math italic family the glyph named "equal" draws a
          // slash. Use the subset's meaning before generic glyph names.
          const mapped = family === "AdvP4C4E51" && glyph.unicode === "=" ? "/" :
            (family === "AdvPSSym" && (glyph.unicode === "ﬁ" || glyph.originalCharCode === 174) ? "→" :
             publisherMark(family,glyph.originalCharCode,glyph.width*state.fontMatrix[0],glyph.unicode));
          // Some AdvMT_SY subsets omit slot 14 from Differences. Its
          // half-em control glyph is a degree, not a printable digit.
          const degreeSlot=family==="AdvMT_SY" && glyph.originalCharCode===14 &&
            Math.abs(glyph.width-500)<2 && /^[\x0e\ufffd]?$/.test(glyph.unicode);
          const operator = bitmapCode ?? mapped ?? codes?.get(glyph.originalCharCode) ??
            advComparison(subset?.comparisons,glyph) ??
            (degreeSlot ? "°" : undefined) ??
            (((family === "AdvMacMthSyN" || family === "AdvP4C4E74") && glyph.originalCharCode === 2 && glyph.unicode === "\x02") ||
             texMinus(font.name,glyph.originalCharCode) ? "−" : undefined);
          const uNorm = recoverTruncatedMathCode(family, glyph.unicode).normalize("NFKC");
          // The origin of a vertical delimiter may lie just outside
          // the form, while its entire central stem is inside the clip.
          // In the CM extension encoding the form-feed slot prints a
          // vertical delimiter segment. It is neither a space nor a page
          // break. Other text fonts must continue to ignore whitespace.
          const barPiece=shape==="|" || !shape && /^(?:CMEX\d+|TeX_CM_Maths_Extension)$/i.test(family) && glyph.originalCharCode===12;
          const visibleBar=(barPiece || /^[|∣]$/.test(glyph.unicode)) &&
            origin[0]+.45*matrix[0]*glyphWidth*state.textHScale>=bounds[0];
          // A form can clip a fraction of the side bearing of the first
          // italic variable or delimiter. Replay only the visible slice.
          const inset=bounds[0]-origin[0];
          const clippedStart=inset>.5 && (shape==="‖" || inset<=1 && /^[A-Za-z(]$/.test(glyph.unicode)) &&
            inset<.34*matrix[0]*glyphWidth*state.textHScale && bounds.every(Number.isFinite);
          // In MathTime the named /CR glyph prints gamma. PDF.js may
          // still return an actual carriage return in the Unicode field.
          // Apply only a confirmed subset mapping, never a generic CR.
          const mappedLetter=(mathTimeItalic(family) || family==="MathematicalPi-One") &&
            /^[Α-Ωα-ω]$/.test(operator || "");
          // A verified private-font dagger can arrive from the reader as
          // NBSP. Keep it for the paired-position test, never as plain text.
          const noteSlot=subset?.dagger && glyph.originalCharCode===subset.dagger &&
            Math.abs(glyph.width-500)<=1 && /^[\x00-\x1f\u00a0\ufffd]$/.test(glyph.unicode);
          if(!isInvisible && (glyph.unicode.trim() || barPiece || shape || mappedLetter || noteSlot) && !mathInk.overflow &&
              (inset<=.5 || visibleBar || clippedStart) && origin[0]<bounds[2] &&
              origin[1]>=bounds[1] && origin[1]<bounds[3]+.5) {
            const end=point(matrix,textX+glyphWidth*state.textHScale*state.fontDirection,textY);
            const em=state.fontSize*Math.abs(matrix[3]);
            if(end[0]>origin[0] && Math.abs(end[1]-origin[1])<.1 && em>=2 && em<=36) {
              // An extension-font parenthesis may actually be part of
              // a brace. Leave its interpretation to the native renderer.
              const c=shape==="‖"?"‖":isMathExtFont(family) || shape && /STIXMathExtensions/.test(family)?"?":
                operator || legacyGlyph({c:glyph.unicode,fontName:family}).c;
              if(mathInk.print.length<12000) {
                // Preserve the subset ID and original encoded slot. Do
                // not retain font objects or the reader in a page plan.
                if(!faceIDs.has(font.name)){
                  faceIDs.set(font.name,mathInk.faces.length);
                  mathInk.faces.push(font.name);
                }
                const slot=state.textRenderingMode===0 && state.fontDirection===1 && state.fillAlpha>=.99 &&
                  /^#[\da-f]{6}$/i.test(state.fillColor) && !graphics.groupLevel &&
                  Math.abs(matrix[1])<.01 && matrix[0]>0 && matrix[3]<0 &&
                  Math.abs(matrix[2])<=-.36*matrix[3];
                const wide=matrix[0]*state.textHScale/-matrix[3];
                if(slot && pageFromDisplay && family==="AdvP4C4E46" && (shape==="[" || shape==="]") &&
                    Math.abs(glyph.width-406)<=1 && brackets.length<96){
                  const [x,y]=point(pageFromDisplay,...origin),[r,v]=point(pageFromDisplay,...end);
                  if(r>x && Math.abs(v-y)<.1)brackets.push({x,y,r,c:shape,fontName:font.name,em:em*Math.abs(pageFromDisplay[3])});
                }
                if(slot && pageFromDisplay && noteSlot && notes.length<41){
                  const [x,y]=point(pageFromDisplay,...origin),[r,v]=point(pageFromDisplay,...end);
                  if(r>x && Math.abs(v-y)<.1)notes.push({x,y,r,fontName:font.name,em:em*Math.abs(pageFromDisplay[3])});
                }
                const legend=slot && subset?.legends?.get(glyph.originalCharCode);
                if(legend && Math.abs(glyph.width-legend[1])<=1 && (mathInk.legendMarks?.length||0)<97)
                  (mathInk.legendMarks??=[]).push({x:origin[0],y:origin[1],r:end[0],em,c:legend[0],
                    fontName:font.name,code:glyph.originalCharCode});
                if(slot && subset?.bars?.has(glyph.originalCharCode) && bars.length<33)
                  bars.push([origin[0],origin[1],end[0],em,subset.bars.get(glyph.originalCharCode),wide,glyph.originalCharCode]);
                const record=[c,origin[0],origin[1],end[0],em,faceIDs.get(font.name),
                  glyph.originalCharCode,slot?wide:0,shape || (glyph.unicode===c?"":glyph.unicode),
                  state.fillColor==="#000000"?"":String(state.fillColor)];
                // Preserve synthetic italics. A rotated, mirrored or
                // transparent run must still reject the entire replay.
                if(slot && (matrix[2] || clippedStart))record.push(matrix[2]/-matrix[3]);
                if(slot && clippedStart)record.push(Array.from(bounds));
                mathInk.print.push(record);
              }
              else mathInk.printOverflow=true;
            }
          }
          const key = font.name + "\0" + uNorm;
          let matched = [];
          for (const candidate of candidates.get(key) || []) {
            if (Math.hypot(origin[0] - candidate.origin[0], origin[1] - candidate.origin[1]) <= 0.8) {
              matched.push(candidate);
            }
          }
          if (!matched.length) {
            for (const candidate of byUnicode.get(uNorm) || []) {
              if (Math.hypot(origin[0] - candidate.origin[0], origin[1] - candidate.origin[1]) <= 0.45) {
                matched.push(candidate);
              }
            }
          }
          const found = matched.length > 0;
          for (const candidate of matched) {
            if (operator) decoded.set(candidate.index, operator);
            const box = displayRect(chars[candidate.index].rect, viewport.transform);
            const visible = !isInvisible && box[0] < bounds[2] && box[2] > bounds[0] &&
              box[1] < bounds[3] && box[3] > bounds[1];
            visibility.set(candidate.index, visibility.get(candidate.index) || visible);
          }
          // Control-coded operators are usually absent from the text layer.
          if (operator && !found && !isInvisible &&
              origin[0] >= bounds[0] && origin[0] < bounds[2] && origin[1] >= bounds[1] && origin[1] < bounds[3]) {
            const start = point(pageFromDisplay, ...origin);
            const end = point(pageFromDisplay, ...point(matrix,
              textX + glyphWidth * state.textHScale * state.fontDirection, textY));
            if (Math.abs(end[1] - start[1]) < 0.25 && end[0] > start[0]) {
              const em=state.fontSize*Math.hypot(...multiply(pageFromDisplay,matrix).slice(2,4));
              recovered.push({start,end,fontName:font.name,operator,bitmapCode,em});
            }
          }
          advance += glyphWidth + state.charSpacing +
            (glyph.isSpace ? state.wordSpacing : 0);
        }
      }
      return true;
    }, win);
    try {
      task = Cu.waiveXrays(page.render(params));
      await task.promise;
      // Anchor a recovered operator to the nearest glyph on the same baseline.
      const insertions = new Map();
      const postInsertions = new Map();
      const missingRuns = [];
      const piRuns = recovered.some(g=>Object.hasOwn(piNames,fontFamilyName(g.fontName)) &&
        !/^[αγμ]$/u.test(g.operator));
      for (const { start, end, fontName, operator, bitmapCode,em } of recovered) {
        // A literal closing bracket can end a line, or be followed by a
        // word space. Recover its printed slot using the left digit as an
        // anchor. insertPrintedRuns also rejects overlapping visible ink.
        if (operator==="]" && /^(?:AdvP4C4E74|AdvMacMthSyN|AdvMT_SY)$/.test(fontFamilyName(fontName)) ||
            piRuns && Object.hasOwn(piNames,fontFamilyName(fontName)) ||
            operator==="ff" && /^AdvTimes(?:-[ib])?$/.test(fontFamilyName(fontName))) {
          missingRuns.push({start,end,fontName,operator,em});
          continue;
        }
        if(operator==="*" && bylineStar(chars,visibility,postInsertions,{start,end,fontName,operator,em}))continue;
        if(operator==="°" && FulltextReading.degreeUnit(chars,visibility,insertions,{start,end,fontName,em},postInsertions))continue;
        if(FulltextReading.attachCharge(chars,visibility,postInsertions,{start,end,fontName,operator,em}))continue;
        if(!bitmapCode && FulltextReading.primeOperator(chars,visibility,postInsertions,
            {start,end,fontName,operator,em},(g,i)=>decoded.get(i) || legacyGlyph(g).c))continue;
        const spacedBinary=FulltextReading.spacedBinary(chars,visibility,start,end,operator,em,
          (g,i)=>decoded.get(i) || legacyGlyph(g).c);
        if (bitmapCode && !spacedBinary) {
          // Missing control-coded bases are often adjacent only to a
          // subscript or a raised prime. Locate them by their x position.
          const next = chars.findIndex(g => !g.rotation && g.fontName === "Type3" &&
            Math.abs(g.baseline - start[1]) < 4.5 && g.rect[0] >= start[0] - 0.6 &&
            g.rect[0] < end[0] + 6);
          if (next >= 0 && chars[next].rect[0] > start[0] + 0.7) {
            insertions.set(next,{c:operator, fontName:"Type3",fontSize:8,rotation:0,
              baseline:start[1], rect:[start[0],start[1]-1.5,end[0],start[1]+6],mathFont:true});
          }
          // Keep the original, looser Type 3 positioning for a complex
          // expression such as ε′−jε″. A signed measurement can instead
          // put the minus in Type 3 and the digits in a normal text font.
          if(next>=0 || operator!=="−")continue;
        }
        if (/^\p{Script=Greek}$/u.test(operator) && em>1 && em<=120) {
          insertGreek(chars,visibility,insertions,postInsertions,{start,end,fontName,operator,em},
            (g,i)=>decoded.get(i) || legacyGlyph(g).c);
          continue;
        }
        // Some TeX archives give the control-code minus a 0.25-em advance
        // although the printed symbol and its side bearings fill an em.
        const texMinus = operator === "−" && fontFamilyName(fontName) === "TeX_CM_Maths_Symbols";
        // A comparison in justified prose has an ordinary word space
        // on each side. The previous fixed 1.8 pt tolerance dropped it.
        const spacedRelation=spacedBinary || /^[≪≫≤≥≈]$/u.test(operator) ||
          operator==="=" && fontFamilyName(fontName)==="AdvminionSymbols";
        let nearest = texMinus ? Math.min(12, (end[0] - start[0]) * 4.85) :
          spacedRelation ? Math.min(8,em*.74) : 1.8, index = -1, present = false;
        for (const [i, glyph] of chars.entries()) {
          if (glyph.rotation || glyph.diagonal || !Number.isFinite(glyph.baseline) || visibility.get(i) === false ||
              Math.abs(glyph.baseline - start[1]) > 0.45) continue;
          if ((glyph.c === operator || (operator === "−" && glyph.c === "-")) &&
              Math.abs(glyph.rect[0] - start[0]) < 0.45) { present = true; break; }
          const distance = Math.abs(glyph.rect[0] - end[0]);
          if((bitmapCode || spacedBinary && /^[×∼±]$/u.test(operator)) && !/^\d/.test(glyph.c))continue;
          if(spacedRelation && glyph.rect[0]<end[0]-.1)continue;
          if (distance >= nearest || (texMinus && glyph.rect[0] < start[0]) ||
              !/^[\p{L}\p{N}([]/u.test(glyph.c) && !(texMinus && glyph.c==="+")) continue;
          nearest = distance;
          index = i;
        }
        if (present) continue;
        if (index >= 0 && !insertions.has(index)) {
          const next = chars[index];
          insertions.set(index, { c: operator, u: operator, fontName, baseline: start[1], rotation: 0,
            fontSize: next.fontSize, rect: [start[0], next.rect[1], end[0], next.rect[3]],
            mathExt: isMathExtFont(fontName), mathFont: isMathFont(fontName) });
        } else if(index<0 && texMinus) {
          FulltextReading.wrappedRange(chars,visibility,postInsertions,{start,end,fontName,em});
        } else if (index<0 && /^[−×·≈]$/.test(operator) &&
            /^(?:AdvMT_SY|AdvP4C4E74|AdvMacMthSyN|AdvTTR)$/.test(fontFamilyName(fontName))) {
          // A split dimension can end a printed line with a multiplication
          // sign. Match it to the left operand when no right anchor exists.
          missingRuns.push({start,end,fontName,operator,em});
        } else if (/^[′″‴°]$/.test(operator)) {
          let prevNearest = 1.8, prevIdx = -1;
          for (const [i, glyph] of chars.entries()) {
            if (glyph.rotation || glyph.diagonal || !Number.isFinite(glyph.baseline) || visibility.get(i) === false ||
                Math.abs(glyph.baseline - start[1]) > 0.45) continue;
            const d = Math.abs(start[0] - glyph.rect[2]);
            if (d < prevNearest) { prevNearest = d; prevIdx = i; }
          }
          if (prevIdx >= 0 && !postInsertions.has(prevIdx)) {
            const prevG = chars[prevIdx];
            postInsertions.set(prevIdx, { c: operator, u: operator, fontName, baseline: start[1], rotation: 0,
              fontSize: prevG.fontSize, rect: [start[0], prevG.rect[1], end[0], prevG.rect[3]],
              mathExt: isMathExtFont(fontName), mathFont: isMathFont(fontName) });
          }
        }
      }
      // The reader can use the wrong subset for a whole run, so pair
      // original glyphs before inserting any missing operators. Keep their
      // original extraction offsets intact for annotation mapping.
      const aligned=new Map();
      if(pageFromDisplay && viewport.transform[0]>0 && viewport.transform[3]<0 &&
          Math.abs(viewport.transform[1])+Math.abs(viewport.transform[2])<.0001 &&
          mathInk.faces.length>1){
        const records=[];
        for(const [i,g]of chars.entries()){
          if(g.rotation || g.diagonal || !g.rect || !Number.isFinite(g.baseline) || !g.fontName ||
              visibility.get(i)===false)continue;
          const [x,y]=point(viewport.transform,g.rect[0],g.baseline);
          const [r]=point(viewport.transform,g.rect[2],g.baseline);
          records.push({x,y,r,em:g.fontSize*viewport.transform[0],c:g.c,name:fontFamilyName(g.fontName),i});
        }
        for(const [{i},v]of FulltextReading.printedRuns(records,mathInk)){
          if(decoded.has(i) && decoded.get(i)!==v[0])continue;
          const [x]=point(pageFromDisplay,v[1],v[2]),[r]=point(pageFromDisplay,v[3],v[2]);
          aligned.set(i,{x,r,c:v[0],fontName:mathInk.faces[v[5]]});
        }
      }
      // Preserve unmatched characters, including unusual fonts and OCR text.
      const out = chars.flatMap((glyph, index) => {
        if (visibility.get(index) === false) return [];
        const slot = decoded.get(index);
        // ToUnicode may faithfully repeat the private slot. Apply the
        // font-specific mapping in that case as on the non-canvas path.
        const operator = slot && !(slot===glyph.c && /^[\ue000-\uf8ff]$/u.test(slot)) ? slot : null;
        const normalized = operator
          ? { ...glyph, c: operator, u: operator, mathExt: isMathExtFont(glyph.fontName), mathFont: isMathFont(glyph.fontName) }
          : { ...legacyGlyph(glyph), mathExt: isMathExtFont(glyph.fontName), mathFont: isMathFont(glyph.fontName) };
        if(aligned.has(index)){
          const {x,r,c,fontName}=aligned.get(index);
          Object.assign(normalized,{c,u:c,fontName,verifiedPrint:true,
            rect:[x,glyph.rect[1],r,glyph.rect[3]],mathFont:isMathFont(fontName)});
        }
        const res = [];
        if (insertions.has(index)) res.push(insertions.get(index));
        res.push(normalized);
        if (postInsertions.has(index)) res.push(postInsertions.get(index));
        return res;
      });
      if (missingRuns.length) insertPrintedRuns(out,missingRuns);
      if(bars.length)digitBars(out,bars,viewport.transform);
      if (type3.size) {
        for (const [i, g] of out.entries()) {
          if (g.fontName !== "Type3") continue;
          g.c = type3.get(g.c.codePointAt(0)) || g.c;
          if (!["ε","μ","′","−","=","j","r"].includes(g.c)) continue;
          const before = out[i - 1], after = out[i + 1];
          const base = before?.fontSize > 5 ? before.fontSize : after?.fontSize > 5 ? after.fontSize : 8;
          g.fontSize = g.c === "r" ? base * 0.68 : g.c === "′" ? base * 0.65 : base;
          g.mathFont = true;
          if (after?.fontName === "Type3" && after.rect[0] - g.rect[2] < base * 1.7 &&
              Math.abs(after.baseline - g.baseline) < base * 0.7) g.paragraphBreakAfter = g.lineBreakAfter = false;
        }
      }
      if(notes.length>1)pairedNoteMarks(out,notes);
      if (brackets.length>1)bracketedPowers(out,brackets);
      // A repaired script may now precede the first letter of the next
      // word. Restore that order only when it completes a verified run.
      for(let j=2;j<out.length;j++){
        const a=out[j-2],b=out[j-1],c=out[j];
        if(!c.verifiedPrint || !a.verifiedPrint || b.verifiedPrint || a.fontName!==c.fontName ||
           b.rotation || !b.rect || b.lineBreakAfter || b.paragraphBreakAfter ||
           !Number.isFinite(b.baseline) || Math.abs(a.baseline-c.baseline)>.08 ||
           c.fontSize>.85*b.fontSize || Math.abs(a.rect[2]-c.rect[0])>.12*c.fontSize ||
           b.rect[0]-c.rect[2]<.08*b.fontSize || b.rect[0]-c.rect[2]>.72*b.fontSize ||
           Math.abs(c.baseline-b.baseline)>.62*b.fontSize)continue;
        out[j-1]=c;out[j]=b;c.spaceAfter=true;
      }
      const printed=inlineOutlines(inlineBitmaps(joinedSymbols(out),letters),shapes);
      const roots=!mathInk.overflow && pageFromDisplay ? mathInk.marks.filter(m=>m[0]==="sqrt")
        .map(m=>displayRect(m.slice(1),pageFromDisplay)) : [];
      return { chars: inlineMath(inlineFragments(printed,roots),rules), hasClip, hasRaster,
        mathInk: !mathInk.overflow ? mathInk : undefined };
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  // The text reader can omit a whole sequence of Pi symbols, such as
  // the brackets in a hydrate or both primes in a loss tangent. Insert
  // each printed run next to a real baseline or a lowered index. A Map
  // with a single operator per neighbour would lose adjacent delimiters.
  function insertPrintedRuns(chars,missing) {
    const runs=[];
    for (const g of missing) {
      if (!(g.em>1 && g.em<=120 && g.end[0]>g.start[0])) continue;
      const last=runs.at(-1)?.at(-1);
      if (last && Math.abs(g.start[1]-last.start[1])<=g.em*.13 &&
          Math.abs(g.start[0]-last.end[0])<=g.em*.2) runs.at(-1).push(g);
      else runs.push([g]);
    }
    for (const run of runs) {
      const {start,em}=run[0], {end}=run.at(-1);
      let left=-1,right=-1,before=.68,after=.68,conflict=false;
      for (let i=0;i<chars.length;i++) {
        const g=chars[i];
        if (g.rotation || g.diagonal || !g.rect || !Number.isFinite(g.baseline)) continue;
        const dy=Math.abs(g.baseline-start[1])/em;
        const script=g.fontSize<em*.9 && g.fontSize>=em*.4;
        if (dy > (script ? .52 : .15)) continue;
        const a=(start[0]-g.rect[2])/em, b=(g.rect[0]-end[0])/em;
        if (a<-.14 && b<-.14 && dy<.13 && g.c?.trim()) { conflict=true;break; }
        if (a>=-.13 && Math.abs(a)+dy*.3<before) { left=i;before=Math.abs(a)+dy*.3; }
        if (b>=-.13 && Math.abs(b)+dy*.3<after) { right=i;after=Math.abs(b)+dy*.3; }
      }
      if (conflict || left<0 && right<0 || (left<0 || right<0) && Math.min(before,after)>.65) continue;
      const op=run[0].operator;
      if (op==="]" && (left<0 || before>.18 || !/[\d\p{L})]/u.test(chars[left].c))) continue;
      if (op==="ff" && !/^[a-zA-Z]$/.test(chars[left]?.c||"") && !/^[a-z]$/.test(chars[right]?.c||"")) continue;
      if (/^[−×·≈]$/.test(op) && (right<0 || left<0) &&
          !/[\dα-ωΑ-Ω)\]′″]/u.test((chars[left]?.c||"")+(chars[right]?.c||"")) &&
          !(op==="×" && /[a-z]/.test(chars[left]?.c||""))) continue;
      const index=left>=0 && before<=after ? left+1 : right;
      const prev=left>=0 && left===index-1 && chars[left], next=right===index && chars[right];
      const symbols=run.map(({start:[x,y],end:[r],operator:c,em,fontName})=>({
        c,u:c,fontName,fontSize:em,rotation:0,baseline:y,
        rect:[x,y-em*.2,r,y+em*.75],mathFont:c!=="ff"
      }));
      const tail=symbols.at(-1);
      if (prev) {
        if (!next) {
          tail.spaceAfter=prev.spaceAfter;
          tail.paragraphBreakAfter=prev.paragraphBreakAfter;
          tail.lineBreakAfter=prev.lineBreakAfter;
        }
        prev.lineBreakAfter=prev.paragraphBreakAfter=false;
        prev.spaceAfter=start[0]-prev.rect[2]>em*.16;
      }
      if (next) tail.spaceAfter=next.rect[0]-end[0]>em*.16;
      chars.splice(index,0,...symbols);
    }
  }

  function insertGreek(chars,visible,before,after,{start,end,fontName,operator,em},read=g=>g.c) {
    // A control glyph missing in getPageData() can be followed immediately
    // by a prime or a subscript rather than a character on the baseline.
    let next=-1,prev=-1,best=Infinity,back=Infinity,base=-1;
    for (const [i,g] of chars.entries()) {
      if (g.rotation || g.diagonal || !g.rect || visible.get(i)===false || !Number.isFinite(g.baseline)) continue;
      const dy=Math.abs(g.baseline-start[1])/em;
      if (dy>.58) continue;
      if (Math.abs(g.rect[0]-start[0])<.4 && dy<.09 && /[\p{Script=Greek}µ]/u.test(g.c)) return;
      const gap=(g.rect[0]-end[0])/em,trail=(start[0]-g.rect[2])/em;
      // The omitted glyph may itself be a subscript. Require a larger
      // Greek base touching its left edge. A following normal-size word
      // is not the anchor, even if it starts at the same vertical offset.
      const drop=(g.baseline-start[1])/g.fontSize;
      if (em>=g.fontSize*.5 && em<g.fontSize*.89 && drop>=.1 && drop<=.4 &&
          Math.abs(trail)<.1 && /^[\p{Script=Greek}µ]$/u.test(read(g,i))) base=i;
      const script=g.fontSize<em*.9 && g.fontSize>em*.4;
      if (dy>(script ? .58 : .16)) continue;
      const score=Math.abs(gap)+dy*.4;
      if (gap>=-.15 && gap<(script ? .32 : .76) && score<best) { best=score;next=i; }
      if (trail>=-.12 && trail<.65 && Math.abs(trail)+dy<back) { back=Math.abs(trail)+dy;prev=i; }
    }
    const symbol={c:operator,u:operator,fontName,fontSize:em,rotation:0,baseline:start[1],
      rect:[start[0],start[1]-em*.22,end[0],start[1]+em*.76],mathFont:true};
    if (base>=0) {
      if (after.has(base)) return;
      prev=base; next=-1;
    }
    if (next>=0 && !before.has(next)) {
      const right=chars[next];
      symbol.spaceAfter=right.rect[0]-end[0]>em*.16 && right.fontSize>=em*.9;
      before.set(next,symbol);
      if (prev===next-1 && prev>=0 && !chars[prev].lineBreakAfter && !chars[prev].paragraphBreakAfter &&
          !/[)\]]/.test(chars[prev].c) && start[0]-chars[prev].rect[2]<em*.11) chars[prev].spaceAfter=false;
    } else if (next<0 && prev>=0 && !after.has(prev)) {
      const g=chars[prev];
      symbol.paragraphBreakAfter=g.paragraphBreakAfter;
      symbol.lineBreakAfter=g.lineBreakAfter;
      symbol.spaceAfter=g.spaceAfter;
      g.lineBreakAfter=g.paragraphBreakAfter=false;
      g.spaceAfter=start[0]-g.rect[2]>em*.16;
      after.set(prev,symbol);
    }
  }

  // Extension brackets can be printed after their argument, with their
  // origin near the top of the surrounding glyphs. The reader may omit
  // both and break the row between the argument and its exponent.
  function bracketedPowers(chars,marks) {
    for(let i=0;i+1<marks.length;i++) {
      const a=marks[i],b=marks[i+1],em=a.em;
      if(a.c!=="[" || b.c!=="]" || a.fontName!==b.fontName ||
          !(em>1 && em<=80 && Math.abs(b.em-em)<em*.04 && Math.abs(a.y-b.y)<em*.08 &&
            b.x-a.r>em*.3 && b.x-a.r<em*14))continue;
      const valid=g=>g?.rect && !g.rotation && !g.diagonal && Number.isFinite(g.baseline);
      const left=chars.findIndex(g=>valid(g) && Math.abs(g.rect[2]-a.x)<em*.12 &&
        /^[A-Za-zα-ωΑ-Ω\d]$/u.test(g.c) && Math.abs(g.fontSize-em)<em*.16 &&
        a.y-g.baseline>em*.57 && a.y-g.baseline<em*.99);
      if(left<0 || !chars.slice(Math.max(0,left-12),left).some(g=>valid(g) && g.c==="=" &&
          g.rect[2]<chars[left].rect[0] && chars[left].rect[0]-g.rect[2]<em*6 &&
          Math.abs(g.baseline-chars[left].baseline)<em*.14))continue;
      const base=chars[left].baseline;
      let j=left+1,x=a.r;
      for(;j<chars.length && j<=left+32;j++) {
        const g=chars[j];
        if(!valid(g) || Math.abs(x-g.rect[0])>em*.18 || !(g.rect[2]>g.rect[0]) ||
            Math.abs(g.baseline-base)>em*.5 || g.rect[2]>b.x+em*.13 ||
            !/^[A-Za-zα-ωΑ-Ω\d/∕+−×·.-]$/u.test(g.c))break;
        x=g.rect[2];
      }
      const arg=chars.slice(left+1,j),power=chars[j];
      if(arg.length<3 || Math.abs(x-b.x)>em*.13 || !arg.some(g=>/^[/∕+−×·-]$/.test(g.c)) ||
          !valid(power) || !/^\d$/.test(power.c) || Math.abs(power.rect[0]-b.r)>em*.12 ||
          !(power.fontSize>em*.45 && power.fontSize<em*.86 &&
            power.baseline-base>em*.16 && power.baseline-base<em*.74))continue;
      const bracket=({x,r,c,fontName})=>({c,u:c,fontName,fontSize:em,baseline:base,
        rotation:0,mathFont:true,rect:[x,base-em*.36,r,base+em*.91]});
      chars.splice(j,0,bracket(b));
      chars.splice(left+1,0,bracket(a));
      for(const g of [chars[left],arg.at(-1)])g.lineBreakAfter=g.paragraphBreakAfter=g.spaceAfter=false;
      i++;
    }
  }

  // Some producers draw an inline expression by font: operators, then
  // variables, then all indexes. Reader breaks between those passes are
  // not paragraph boundaries. Recover only a small, single-baseline run
  // between real words. Never sort a column, a whole line or a fraction.
  function inlineFragments(chars,roots=[]) {
    const horizontal=g=>g?.rect && !(g.rotation || g.diagonal) && g.fontSize>0 && Number.isFinite(g.baseline);
    const variable=g=>horizontal(g) && !g.mathFont && /^[a-zA-Zﬀ-ﬆ]$/u.test(g.c);
    const word=(a,b,em)=>variable(a) && variable(b) && !a.spaceAfter &&
      a.fontSize>=.88*em && b.fontSize>=.88*em && Math.abs(a.baseline-b.baseline)<em*.12 &&
      Math.abs(b.rect[0]-a.rect[2])<em*.17;
    const mid=g=>(g.rect[0]+g.rect[2])/2;
    const ordered=chars.slice();
    for(let i=1;i+2<ordered.length;i++){
      const a=ordered[i],b=ordered[i+1];
      if(!horizontal(a) || !horizontal(b) || b.rect[0]>=a.rect[0]-.22*a.fontSize ||
         Math.abs(a.baseline-b.baseline)>.78*Math.max(a.fontSize,b.fontSize))continue;
      const anchor=ordered.slice(Math.max(0,i-10),i+4).find(g=>horizontal(g) && g.mathFont &&
        g.fontSize>=.94*Math.max(a.fontSize,b.fontSize) && Math.abs(a.baseline-g.baseline)<.54*g.fontSize &&
        /^[α-ωΑ-Ω′″=±]$/u.test(g.c));
      if(!anchor)continue;
      const em=anchor.fontSize, base=anchor.baseline;
      const fits=g=>horizontal(g) && g.fontSize>=.48*em && g.fontSize<=1.14*em &&
        Math.abs(g.baseline-base)<em*(g.fontSize<.89*em ? .56:.16) &&
        /^[α-ωΑ-Ωa-zA-Z\d′″()+−=±/×·.∣|-]$/u.test(g.c);
      if(!fits(a)||!fits(b))continue;
      let lo=i,hi=i+1;
      while(lo>0 && i-lo<36 && fits(ordered[lo-1]) && !word(ordered[lo-2],ordered[lo-1],em))lo--;
      while(hi+1<ordered.length && hi-i<36 && fits(ordered[hi+1]) && !word(ordered[hi+1],ordered[hi+2],em))hi++;
      const left=ordered[lo-1],right=ordered[hi+1];
      const lead=word(ordered[lo-2],left,em) || horizontal(left) && /^[,;:]$/.test(left.c) &&
        word(ordered[lo-3],ordered[lo-2],em) && Math.abs(left.rect[0]-ordered[lo-2].rect[2])<.36*em;
      if(hi-lo>=36 || !lead || !word(right,ordered[hi+2],em) ||
         Math.abs(left.baseline-base)>em*.13 || Math.abs(right.baseline-base)>em*.13)continue;
      const run=ordered.slice(lo,hi+1).sort((g,h)=>mid(g)-mid(h));
      const first=run[0], tail=run.at(-1);
      if(!run.includes(anchor) || !run.some(g=>g.fontSize<.89*em && Math.abs(g.baseline-base)>em*.1) ||
         first.rect[0]<left.rect[2]-.15*em || first.rect[0]>left.rect[2]+1.28*em ||
         right.rect[0]<tail.rect[2]-.15*em || right.rect[0]>tail.rect[2]+.9*em ||
         run.some((g,j)=>j && (g.rect[0]-run[j-1].rect[2]>.72*em ||
           g.rect[0]-run[j-1].rect[2]<-.23*em || mid(g)-mid(run[j-1])<.07*em)))continue;
      ordered[lo-1]={...left,lineBreakAfter:false,paragraphBreakAfter:false,spaceAfter:true};
      for(const [j,g] of run.entries()){
        const h=run[j+1];
        ordered[lo+j]={...g,lineBreakAfter:false,paragraphBreakAfter:false,ignorable:false,
          spaceAfter:!h || h.rect[0]-g.rect[2]>.22*em && h.fontSize>=.89*em && /[=±]/.test(g.c+h.c[0])};
      }
      i=hi;
    }
    // A single filled path can draw both the hook and the roof, with
    // no Unicode radical. Its exact span delimits the radicand and the
    // decoration to remove only if the surrounding prose is replaced.
    if(!roots.length || roots.length>96)return ordered;
    for(const box of roots){
      const [x,y,r,t]=box,h=t-y;
      if(h<3 || r-x<h*.6 || r-x>h*9)continue;
      let lo=-1,hi=-1;
      for(let j=0;j<ordered.length;j++){
        const g=ordered[j];
        if(!horizontal(g) || mid(g)<x || mid(g)>r || g.baseline<y-h*.12 || g.baseline>t)continue;
        if(lo<0)lo=j;
        hi=j;
      }
      if(lo<1 || hi-lo>32 || hi+1>=ordered.length)continue;
      const left=ordered[lo-1],right=ordered[hi+1];
      if(!horizontal(left) || !horizontal(right))continue;
      const em=left.fontSize,base=left.baseline;
      if(h<.74*em || h>1.65*em || t-base<em*.5 || t-base>em*1.38 ||
         Math.abs(right.baseline-base)>.22*em || Math.abs(right.fontSize-em)>.18*em ||
         x-left.rect[2]<-.14*em || x-left.rect[2]>.8*em ||
         right.rect[0]-r<-.16*em || right.rect[0]-r>.85*em)continue;
      const prose=ordered.slice(Math.max(0,lo-32),hi+32).map(g=>
        variable(g) && Math.abs(g.baseline-base)<em*.14 && g.fontSize>=.89*em ? g.c : " ").join("");
      if(!/[A-Za-z]{3}/.test(prose))continue;
      const items=ordered.slice(lo,hi+1);
      if(!items.every((g,j)=>horizontal(g) && g.fontSize>=.46*em && g.fontSize<=1.13*em &&
          Math.abs(g.baseline-base)<em*(g.fontSize<.89*em ? .58:.2) &&
          g.rect[0]>=x+.15*em && g.rect[2]<=r+.13*em && (!j || mid(g)>mid(items[j-1])) &&
          /^[A-Za-zα-ωΑ-Ωµ\d′″()∣|+·/×−.-]$/u.test(g.c)) ||
         items[0].rect[0]>x+1.3*em || r-items.at(-1).rect[2]>.38*em)continue;
      const arg=lineText(items.map(g=>({...g,c:g.c==="∣"?"|":g.c,
        box:g.rect,size:g.fontSize,baselineY:-g.baseline,spaceAfter:false}))).text.replace(/\s/g,"");
      if(!arg || (arg.match(/\|/g)||[]).length%2 || /[a-z]{4}/.test(FulltextText.plain(arg)))continue;
      const c="√("+arg+")";
      const rect=items.reduce((v,g)=>union(v,g.rect),box);
      ordered[lo-1]={...left,lineBreakAfter:false,paragraphBreakAfter:false,
        spaceAfter:left.spaceAfter || x-left.rect[2]>.1*em};
      ordered.splice(lo,items.length,{c,u:c,fontName:items[0].fontName,mathFont:true,fontSize:em,baseline:base,
        rect,rule:box,rotation:0,spaceAfter:!/^[-,.;:)]$/.test(right.c) && right.rect[0]-r>.07*em});
    }
    return ordered;
  }

  // Work in original PDF coordinates before line segmentation. A display
  // equation stays in the source when it has no surrounding sentence.
  function inlineMath(chars,rules) {
    const resetBreak=g=>({...g,lineBreakAfter:false,paragraphBreakAfter:false,spaceAfter:false});
    const isNear=(g,base,limit)=>g?.rect && !g.rotation && !g.diagonal && Math.abs(g.baseline-base.baseline)<limit;
    const isScript=(g,base)=>g && g.fontSize>=base.fontSize*.42 && g.fontSize<base.fontSize*.89;
    const atoms=chars.slice();
    for (let i=1;i+1<atoms.length;i++) {
      const a=atoms[i-1],g=atoms[i],b=atoms[i+1];
      if (!a.rect || !b.rect || !g.rect || a.rotation || a.diagonal || g.rotation || g.diagonal) continue;
      const em=a.fontSize;
      // K subscript 1 and superscript 4 can be emitted top-to-bottom
      // with a spurious paragraph break in the middle of the pair.
      if (/^[A-Za-zα-ωΑ-Ω]$/u.test(a.c) && /^[0-9]$/.test(g.c) && /^[0-9]$/.test(b.c) &&
          isScript(g,a) && isScript(b,a) && g.baseline-a.baseline>em*.1 && a.baseline-b.baseline>em*.1 &&
          isNear(g,a,em*.59) && isNear(b,a,em*.59) &&
          Math.abs(g.rect[0]-a.rect[2])<em*.3 && Math.abs(b.rect[0]-g.rect[0])<em*.27 &&
          isNear(atoms[i+2],a,em*.18) && Math.abs(atoms[i+2].rect[0]-Math.max(b.rect[2],g.rect[2]))<em*.45) {
        atoms[i]=resetBreak(b);
        atoms[i+1]={...resetBreak(g),spaceAfter:atoms[i+2].rect[0]-Math.max(b.rect[2],g.rect[2])>em*.18};
        continue;
      }
      if (g.c==="." && mathTimeItalic(g.fontName) && /^[A-Z(]$/.test(b.c) &&
          /[A-Za-z0-9]/.test(a.c) && isNear(b,g,g.fontSize*.2) &&
          Math.abs(b.rect[0]-g.rect[2])<g.fontSize*.18 && Math.abs(g.rect[0]-a.rect[2])<g.fontSize*.35) {
        atoms[i-1]={...a,spaceAfter:false};
        atoms[i]={...g,c:"·",spaceAfter:false};
      }
    }
    if (!rules.length) return atoms;
    const piece=gs=>lineText(gs.map(g=>({...g,box:g.rect,size:g.fontSize,baselineY:-g.baseline}))).text
      .replace(/\s+/g,"");
    const out=[];
    for (let i=0;i<atoms.length;i++) {
      const g=atoms[i],base=out.at(-1);
      // Pillar 5: Inline chemical double bond (C=O, O–C=O, C=C, C=N) drawn as two
      // parallel horizontal vector rules between adjacent element letters.
      if (base?.rect && g.rect && !base.rotation && !base.diagonal && !g.rotation && !g.diagonal &&
          /^[CNOSP]$/.test(base.c) && /^[CNOSP]$/.test(g.c) &&
          Math.abs(base.baseline - g.baseline) < base.fontSize * 0.14) {
        const em = base.fontSize, gapL = base.rect[2], gapR = g.rect[0], gapW = gapR - gapL;
        if (gapW >= em * 0.18 && gapW <= em * 1.35) {
          const yLo = base.baseline + em * 0.10, yHi = base.baseline + em * 0.72;
          const pair = rules.filter(([lx, ry, rx, kind]) =>
            kind !== "digit" && ry >= yLo && ry <= yHi &&
            rx - lx >= em * 0.16 && rx - lx <= gapW + em * 0.25 &&
            lx >= gapL - em * 0.20 && rx <= gapR + em * 0.20);
          if (pair.length >= 2) {
            pair.sort((u, v) => u[1] - v[1]);
            let matched;
            for (let p = 0; p + 1 < pair.length; p++) {
              const r1 = pair[p], r2 = pair[p + 1];
              const dy = Math.abs(r2[1] - r1[1]);
              if (dy >= em * 0.06 && dy <= em * 0.45 &&
                  Math.abs(r1[0] - r2[0]) <= em * 0.22 &&
                  Math.abs(r1[2] - r2[2]) <= em * 0.22) {
                matched = [r1, r2];
                break;
              }
            }
            if (matched) {
              const [r1, r2] = matched;
              const rx0 = Math.min(r1[0], r2[0]), rx1 = Math.max(r1[2], r2[2]);
              const ry0 = Math.min(r1[1], r2[1]) - em * 0.08, ry1 = Math.max(r1[1], r2[1]) + em * 0.08;
              out[out.length - 1] = { ...resetBreak(base), spaceAfter: false };
              out.push({
                ...resetBreak(g), c: "=", u: "=",
                rect: [rx0, ry0, rx1, ry1], baseline: base.baseline, fontSize: em,
                mathExt: false, mathFont: true, spaceAfter: false,
                rule: [rx0, ry0, rx1, ry1]
              });
              out.push(g);
              continue;
            }
          }
        }
      }
      const radical=g.c==="√";
      // Inline 1/3 and 2/3 may follow a word or end a printed line. Both
      // digits must straddle a short rule at the same x. Do not flatten
      // coincident subscripts and superscripts of a variable without a rule.
      const other=atoms[i+1];
      if (base?.rect && g.rect && other?.rect && !base.rotation && !base.diagonal &&
          /^\d$/.test(g.c) && /^\d$/.test(other.c) && isScript(g,base) && isScript(other,base)) {
        const em=base.fontSize, y0=base.baseline;
        const [num,den]=g.baseline>other.baseline ? [g,other] : [other,g];
        const x=Math.min(g.rect[0],other.rect[0]), right=Math.max(g.rect[2],other.rect[2]);
        const gap=x-base.rect[2], after=atoms[i+2];
        if (den.c!=="0" && gap>=-.06*em && gap<em &&
            isNear(num,base,em*.79) && isNear(den,base,em*.55) &&
            num.baseline-den.baseline>em*.50 && Math.abs(g.rect[0]-other.rect[0])<em*.13 &&
            Math.abs(g.fontSize-other.fontSize)<em*.1 && right-x<em*.64 &&
            (/[=≈≃≤≥+−]/.test(base.c) ||
              (gap>em*.15 && /[A-Za-z]{2}$/.test(out.slice(-2).map(t=>t.c).join(""))))) {
          const rule=rules.find(([l,y,r])=>y>y0+em*.06 && y<y0+em*.48 &&
            y<num.baseline && y>den.baseline && Math.abs(l-x)<em*.11 && Math.abs(r-right)<em*.14);
          const follows=isNear(after,base,em*.24) && after.rect[0]>=right-em*.08 && after.rect[0]-right<em;
          const lineEnd=!after || after.rect && after.rect[0]<x-em && !isNear(after,base,em*.5);
          if (rule && (follows || lineEnd)) {
            const [l,y,r]=rule, c=num.c+"∕"+den.c;
            out[out.length-1]={...resetBreak(base),spaceAfter:gap>em*.15};
            out.push({...resetBreak(g),c,u:c,rect:union(g.rect,other.rect),baseline:y0,fontSize:em,
              lineBreakAfter:!follows,paragraphBreakAfter:!follows && !!other.paragraphBreakAfter,
              spaceAfter:!!follows && after.rect[0]-right>em*.16,
              mathExt:false,mathFont:true,rule:[l,y-em*.09,r,y+em*.09]});
            i++;
            continue;
          }
        }
      }
      if (!base?.rect || !g.rect || base.rotation || base.diagonal || g.rotation || g.diagonal ||
          !(radical || (isScript(g,base) && /[=≈≃≤≥+−]/.test(base.c)))) {
        out.push(g);continue;
      }
      const em=base.fontSize,baseline=base.baseline;
      const preceding=out.slice(-85);
      if (!/[A-Za-z]{3}/.test(preceding.filter(h=>isNear(h,base,em*.14) &&
          h.rect[0]<base.rect[2] && h.rect[0]>base.rect[2]-em*45).map(h=>h.c).join(""))) {
        out.push(g);continue;
      }
      let combined;
      for (const [x,y,right,digitsOnly] of rules) {
        if (digitsOnly) continue;
        if (right-x>em*9 || right-x<em*.45 || y<baseline+em*.06 || y>baseline+em*1.65) continue;
        if (radical ? Math.abs(g.rect[2]-x)>em*.22 || y<baseline+em*.5 :
            g.rect[0]<x-em*.1 || g.rect[0]>right-em*.1 || g.baseline<=y || y>baseline+em*.48) continue;
        const items=[];
        let end=i+(radical?1:0);
        for (;end<atoms.length && items.length<24;end++) {
          const t=atoms[end];
          if (!isNear(t,base,em*.95) || t.rect[0]<x-em*.12 || t.rect[2]>right+em*.12 ||
              !/^[A-Za-zα-ωΑ-Ωµ0-9′″()·+∕/−\u0300-\u036f-]+$/u.test(t.c)) break;
          items.push(t);
        }
        const after=atoms[end];
        if (!items.length || !isNear(after,base,em*.23) || after.rect[0]<right-em*.10 ||
            after.rect[0]-right>em*1.3 || after.fontSize<em*.9) continue;
        let text;
        if (radical) {
          if (items.some(t=>t.baseline>y || Math.abs(t.baseline-baseline)>em*.45)) continue;
          text="√("+piece(items)+")";
        } else {
          const top=items.filter(t=>t.baseline>y),bottom=items.filter(t=>t.baseline<y);
          if (!top.length || !bottom.length || top.length+bottom.length!==items.length ||
              !items.every(t=>isScript(t,base)) ||
              Math.abs(top[0].baseline-bottom[0].baseline)<em*.52 ||
              top[0].rect[0]>=bottom.at(-1).rect[2] || bottom[0].rect[0]>=top.at(-1).rect[2]) continue;
          const group=s=>s.length>1 && /[+−-]/.test(FulltextText.plain(s))?"("+s+")":s;
          const den=piece(bottom);
          text=group(piece(top))+"/"+(FulltextText.length(den)>1?"("+den+")":den);
        }
        const rect=items.map(t=>t.rect).reduce(union);
        rect[0]=radical?g.rect[0]:x;rect[2]=right;
        rect[1]=Math.min(rect[1],baseline-em*.25);
        rect[3]=Math.max(rect[3],y+em*.05);
        combined={...resetBreak(g),c:text,rect,baseline,fontSize:em,mathExt:false,mathFont:true,
          spaceAfter:after.rect[0]-right>em*.18,rule:[x,y-em*.1,right,y+em*.1]};
        i=end-1;
        break;
      }
      out.push(combined||g);
    }
    return out;
  }

  function isIdentifier(text) {
    return /^(?:(?:https?:\/\/|www\.|doi\s*:?\s*10\.|10\.\d{4,9}\/)\S+|[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,16}\.?)$/iu.test(text) ||
      /^\d{4}-\d{3}[\dX]\s*\/\s*[&©]\s*\d{4}\b/i.test(text);
  }

  function isLanguage(text) {
    if (FulltextText.isEquation(text)) return false;
    text = FulltextText.plain(text);
    if (FulltextText.isSymbolLabel(text)) return false;
    if (!text || isIdentifier(text)) return false;
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(text)) return true;
    if (/^[A-Z\d\s.,()[\]_/%°-]{1,5}$/.test(text)) return false;
    const words = text.match(/\p{L}{2,}/gu) || [];
    if (words.length && words.every(word => FulltextText.isMathFunction(word)) && /^[A-Za-z0-9\s′″.,()]+$/.test(text)) return false;
    if (!words.length || (/[=∑∫√±≈]/u.test(text) && words.length < 4)) return false;
    return words.some(word => word.length >= 3);
  }

  function lineText(glyphs) {
    const sizes = glyphs.map(g => g.size);
    const nominalSize = median(sizes);
    const nonExt = glyphs.filter(g => !g.mathExt);
    const anchorPool = nonExt.length ? nonExt : glyphs;
    const poolSizes = anchorPool.map(g => g.size);
    const typical = median(poolSizes);
    const largest = Math.max(...poolSizes);
    const largeCount = poolSizes.filter(s => s >= largest * 0.92).length;
    const anchorTarget = largest > typical * 1.55 && largeCount <= 2 ? typical : largest;
    const anchors = anchorPool.filter(g => g.size >= anchorTarget * 0.92 && Number.isFinite(g.baselineY));
    const baseline = anchors.length ? median(anchors.map(g => g.baselineY)) : NaN;
    const normal = anchorPool.filter(g => Math.abs(g.baselineY - baseline) <= nominalSize * 0.08);
    const size = normal.length ? median(normal.map(g => g.size)) : nominalSize;
    const boxX0 = (it, idx) => it.glyph.box?.[0] ?? it.glyph.rect?.[0] ?? idx;
    const boxX1 = (it, idx) => it.glyph.box?.[2] ?? it.glyph.rect?.[2] ?? (idx + 1);
    const kinds=glyphs.map(g=>g.scriptBase ? "" :
      FulltextText.scriptKind(g.c,g.size/size,(g.baselineY-baseline)/size));
    FulltextText.attachedIndices(glyphs,kinds);
    const tagged=glyphs.map((glyph,i)=>({glyph,kind:kinds[i],spaceAfter:!!glyph.spaceAfter}));
    FulltextReading.centeredEnglish(tagged,size);
    for (let i = 0; i < tagged.length; ) {
      if (!tagged[i].kind) { i++; continue; }
      let j = i;
      while (j + 1 < tagged.length && tagged[j + 1].kind) {
        const cur = tagged[j], nxt = tagged[j + 1];
        if (cur.spaceAfter) {
          const cur0 = boxX0(cur, j), cur1 = boxX1(cur, j);
          const nxt0 = boxX0(nxt, j + 1), nxt1 = boxX1(nxt, j + 1);
          const overlapOrClose = Math.min(cur1, nxt1) > Math.max(cur0, nxt0) - size * 0.35 ||
            Math.abs(nxt0 - cur1) <= size * 0.35;
          if (!overlapOrClose) break;
        }
        j++;
      }
      const slice = tagged.slice(i, j + 1);
      const subs = slice.filter(it => it.kind === "sub");
      const sups = slice.filter(it => it.kind === "sup");
      if (subs.length && sups.length && slice.every(it => it.glyph.box || it.glyph.rect)) {
        const subMinX = Math.min(...subs.map((it, k) => boxX0(it, k)));
        const subMaxX = Math.max(...subs.map((it, k) => boxX1(it, k)));
        const supMinX = Math.min(...sups.map((it, k) => boxX0(it, k)));
        const supMaxX = Math.max(...sups.map((it, k) => boxX1(it, k)));
        const overlapsX = Math.min(subMaxX, supMaxX) > Math.max(subMinX, supMinX) - size * 0.25;
        let transitions = 0;
        for (let k = 1; k < slice.length; k++) {
          if (slice[k].kind !== slice[k - 1].kind) transitions++;
        }
        if (overlapsX || transitions >= 2) {
          const maxRight = Math.max(...slice.map((s, k) => boxX1(s, k)));
          const trailingSpace = slice.some((it, k) => boxX1(it, k) >= maxRight - 0.5 && it.spaceAfter);
          subs.sort((a, b) => boxX0(a, 0) - boxX0(b, 0));
          sups.sort((a, b) => boxX0(a, 0) - boxX0(b, 0));
          const normalizeGroup = arr => arr.map((it, idx) => ({
            glyph: it.glyph,
            kind: it.kind,
            spaceAfter: idx + 1 < arr.length ? (boxX0(arr[idx + 1], idx + 1) - boxX1(it, idx) > size * 0.45) : false
          }));
          const reordered = [...normalizeGroup(subs), ...normalizeGroup(sups)];
          reordered[reordered.length - 1].spaceAfter = trailingSpace;
          tagged.splice(i, slice.length, ...reordered);
        }
      }
      i = j + 1;
    }
    // Reorder a visually-leftward radical sign emitted after its radicand (e.g. ['μ', '√'] -> ['√', 'μ']).
    for (let i = 1; i < tagged.length; i++) {
      const cur = tagged[i];
      if (cur.glyph.c !== "√" || !(cur.glyph.box || cur.glyph.rect)) continue;
      const radX0 = boxX0(cur, i);
      let j = i;
      while (j > 0 && (tagged[j - 1].glyph.box || tagged[j - 1].glyph.rect)) {
        const prevX0 = boxX0(tagged[j - 1], j - 1);
        if (prevX0 > radX0 + size * 0.05 && prevX0 - radX0 < size * 2.2) j--;
        else break;
      }
      if (j < i) {
        const tailSpace = cur.spaceAfter;
        cur.spaceAfter = false;
        tagged.splice(i, 1);
        tagged.splice(j, 0, cur);
        if (tailSpace) tagged[i].spaceAfter = true;
      }
    }
    // Reorder pre-emitted combining diacritics (e.g. STIX [' ', '\u0303', 'ε'] -> [' ', 'ε', '\u0303'])
    // when the mark sits over the following base character rather than the preceding one.
    const xOverlap = (a, b) => Math.max(0, Math.min(boxX1(a, 0), boxX1(b, 0)) - Math.max(boxX0(a, 0), boxX0(b, 0)));
    const xCenterDist = (a, b) => Math.abs((boxX0(a, 0) + boxX1(a, 0)) / 2 - (boxX0(b, 0) + boxX1(b, 0)) / 2);
    for (let i = 0; i + 1 < tagged.length; i++) {
      const mark = tagged[i];
      // NFKC of a spacing diaeresis can start with U+0020. Retain
      // the printed box when moving that combining mark to its vowel.
      if (!/^\s?[\u0300-\u036f]$/u.test(mark.glyph.c)) continue;
      if(mark.glyph.c.length===2)mark.glyph={...mark.glyph,c:mark.glyph.c.trimStart()};
      const nxt = tagged[i + 1];
      if (/^[\u0300-\u036f]$/u.test(nxt.glyph.c)) continue;
      const prev = i > 0 ? tagged[i - 1] : null;
      let moveAfterNext = !prev || (!/[\p{L}\p{N}]/u.test(prev.glyph.c) && /[\p{L}\p{N}]/u.test(nxt.glyph.c));
      if (!moveAfterNext && prev) {
        const hasBoxes = (mark.glyph.box || mark.glyph.rect) &&
          (prev.glyph.box || prev.glyph.rect) && (nxt.glyph.box || nxt.glyph.rect);
        if (hasBoxes) {
          const ovPrev = xOverlap(mark, prev);
          const ovNext = xOverlap(mark, nxt);
          if (ovNext > ovPrev + 0.05 || (ovNext === 0 && ovPrev === 0 && xCenterDist(mark, nxt) < xCenterDist(mark, prev) - 0.1)) {
            moveAfterNext = true;
          }
        } else if (prev.spaceAfter && !mark.spaceAfter) {
          moveAfterNext = true;
        }
      }
      if (moveAfterNext) {
        // The PDF advance to a narrow accent can mimic a word space.
        // Recheck the two base letters after reordering. A real gap,
        // a formula boundary or missing glyph coordinates must survive.
        if(prev?.spaceAfter && !prev.kind && !nxt.kind &&
            /^[A-Za-z]$/.test(prev.glyph.c) && /^[a-z]$/.test(nxt.glyph.c) &&
            /^[\u0300\u0301\u0308]$/u.test(mark.glyph.c) &&
            [prev,mark,nxt].every(t=>t.glyph.box || t.glyph.rect) &&
            xOverlap(mark,nxt)>size*.06 &&
            Math.abs(boxX0(nxt,i+1)-boxX1(prev,i-1))<=size*.06 &&
            Math.abs(nxt.glyph.baselineY-prev.glyph.baselineY)<=size*.12)prev.spaceAfter=false;
        const nextSpace = nxt.spaceAfter;
        nxt.spaceAfter = false;
        mark.spaceAfter = nextSpace;
        mark.kind = nxt.kind;
        tagged[i] = nxt;
        tagged[i + 1] = mark;
        i++;
      }
    }
    // Two coincident en dashes at different heights can be the two
    // strokes of a printed double bond. Leave consecutive dashes, negative
    // signs, ranges, underlines, and separate lines unchanged. Collapse only
    // the logical text; the original glyph boxes still describe both strokes.
    for (let i=1; i+2<tagged.length; i++) {
      const left=tagged[i-1], a=tagged[i], b=tagged[i+1], right=tagged[i+2];
      if (!/^[–−-]$/.test(a.glyph.c) || a.glyph.c!==b.glyph.c ||
          !/^[BCNOPS]$/.test(left.glyph.c) || !/^[BCNOPS]$/.test(right.glyph.c) ||
          left.kind || right.kind || a.kind || b.kind) continue;
      const dy=Math.abs(a.glyph.baselineY-b.glyph.baselineY);
      if (!(dy>=size*.12 && dy<=size*.46) || ![a,b,left,right].every(t=>t.glyph.box || t.glyph.rect) ||
          Math.abs(boxX0(a,i)-boxX0(b,i+1))>size*.075 ||
          Math.abs(boxX1(a,i)-boxX1(b,i+1))>size*.075 ||
          boxX1(a,i)-boxX0(a,i)<size*.3 || boxX1(a,i)-boxX0(a,i)>size*1.3 ||
          Math.abs(boxX1(left,i-1)-boxX0(a,i))>size*.22 ||
          Math.abs(boxX1(b,i+1)-boxX0(right,i+2))>size*.22 ||
          Math.abs(left.glyph.baselineY-right.glyph.baselineY)>size*.1 ||
          Math.abs((a.glyph.baselineY+b.glyph.baselineY)*.5-left.glyph.baselineY)>size*.32) continue;
      left.spaceAfter=false;
      tagged.splice(i,2,{glyph:{...a.glyph,c:"="},kind:"",spaceAfter:false});
    }
    let text = "", style = "";
    function change(next) {
      if (next === style) return;
      if (style) text += "</" + style + ">";
      style = next;
      if (style) text += "<" + style + ">";
    }
    for (const { glyph, kind, spaceAfter } of tagged) {
      change(kind);
      text += glyph.c;
      if (spaceAfter) { change(""); text += " "; }
    }
    change("");
    const mathExtOnly = glyphs.every(g => g.mathExt || !/[\p{L}\p{N}]/u.test(g.c));
    const mathFontRatio = glyphs.filter(g => g.mathFont).length / glyphs.length;
    text = text.trim();
    if (!/^[\u0305\s]+$/u.test(text)) text = text.replace(/\u0305{2,}/gu, "");
    text = text
      // TeX often prints the ring before the capital A. Join the pair
      // before removing whitespace around combining marks, otherwise
      // the degree accent ends up attached to the preceding decimal.
      .replace(/(\d)\s*[\u030a˚]\s*A(?=$|[\s,.;:)/\-–])/gu,"$1 Å")
      .replace(/(\d)\s*A\s*[\u030a˚](?=$|[\s,.;:)/\-–])/gu,"$1 Å")
      .replace(/([/∕])\s*[\u030a˚]\s*A(?=$|[\s,.;:)/\-–])/gu,"$1Å")
      .replace(/Å\s+(?=[,.;:)\]])/gu,"Å")
      .replace(/\s+(?=[\u0300-\u036f])/gu, "")
      .replace(/[AEIOUaeiou][\u0300\u0301\u0308]/gu,s=>s.normalize("NFC"))
      // Two spacing macrons can introduce a false word boundary
      // between adjacent barred Miller–Bravais indices. Keep deliberately
      // spaced digits and ordinary parenthesised quantities unchanged.
      .replace(/([({\[⟨])(\d?\d[\u0304\u0305]) +(\d[\u0304\u0305]\d{0,2})([)}\]⟩])/gu,
        (all,l,a,b,r)=>a.length+b.length===6 && ")}]⟩"["({[⟨".indexOf(l)]===r ? l+a+b+r : all)
      .replace(/\bA\s*\u030a(?:\s+(?=[.,;:]|$))?/gu, "Å")
      .replace(/([+−-])\s*j\s+(?=[εμ])/gu, "$1j")
      .replace(/(<sup>\s*[(−+\-])<\/sup>\s+<sup>/gu, "$1")
      .replace(/([α-ωΑ-Ω])<sup>([’'′]{1,3})<\/sup>/gu, (_, c, marks) => c + "′".repeat(marks.length))
      .replace(/([α-ωΑ-Ω])<sup>["”″]<\/sup>/gu, "$1″")
      // Some publishers paint a subscript between the two raised strokes.
      // Both strokes belong to the base, not to the subscript.
      .replace(/([α-ωΑ-Ω])′(<sub>[A-Za-z0-9]{1,5}<\/sub>)<sup>[’'′]<\/sup>/gu,"$1″$2")
      .replace(/([A-Za-z])<sup>[’'′]<\/sup>(?=<sub>[A-Za-z0-9]{1,5}<\/sub>)/gu,"$1′")
      .replace(/\b10\s+(?=<sup>[−+\-]\d{1,3}<\/sup>)/g,"10")
      .replace(/<sub>(\d+(?:\.\d+)?)([,;:%])<\/sub>/gu,"<sub>$1</sub>$2")
      .replace(/(\([a-z]\))(?=[α-ωΑ-Ω][′″])/gu,"$1 ")
      .replace(/((?:[A-Z][a-z]?){2,}-)\s+(?=(?:[A-Z][a-z]?)+<sub>)/g,"$1")
      .replace(/([α-ωΑ-Ω])([’']{1,3})/gu, (_, c, marks) => c + "′".repeat(marks.length))
      .replace(/(?<!["“])([α-ωΑ-Ω])["”]/gu, "$1″")
      .replace(/′′′/g, "‴").replace(/′′/g, "″");
    // A baseline shifted equals sign is not part of the variable index.
    // In a complex pair an overprinted double accent can be encoded as a
    // brace. Require the matching prime and the verified accent font.
    text=text.replace(/([εμ])(<sub>[rR]<\/sub>)\s*<sub>=<\/sub>\s*(?=\1′)/gu,"$1$2 = ");
    if(text.includes("}") && glyphs.some(g=>g.c==="}" && fontFamilyName(g.fontName)==="AdvP4C4E59"))
      text=text.replace(/([εμ])′(\s*[+−-]\s*[ij]\s*\1)\}(?=\s*[),.;])/gu,"$1′$2″");
    if(text.includes("-–") && glyphs.some(g=>g.c==="–" && fontFamilyName(g.fontName)==="ESSTIXFive"))
      text=text.replace(/\b([A-Z][a-z]?)-–(?=[A-Z]|\d+(?:\.\d+)?\s*(?:wt|at)\.?\s*%)/g,
        (full,atom)=>FulltextText.isElementSymbol(atom)?atom+"–":full);
    return { text, size, mathExtOnly, mathFontRatio };
  }

  // Newer readers label super/subscripts, split closely stacked glyphs on
  // baseline distance alone, and no longer signal every first-line indent.
  // Keep a local flow independent of those hints. Only use exported geometry,
  // never change the reader page or the original PDF/text selection.
  function normalizeReaderFlow(chars) {
    if (!chars.length || !("sup" in chars[0] && "sub" in chars[0])) return chars;
    const rows = [];
    let start = 0, left = Infinity, joined = false;
    for (let i = 0; i < chars.length; i++) {
      const g = chars[i], h = chars[i + 1];
      if (!g.rect) return chars;
      left = Math.min(left, g.rect[0]);
      if (h && !g.lineBreakAfter) continue;
      if (h?.rect && !g.rotation && !h.rotation && !g.diagonal && !h.diagonal) {
        const em = Math.max(g.fontSize, h.fontSize);
        const shift = Math.abs(g.baseline - h.baseline);
        const dx = h.rect[0] - g.rect[2];
        // A high/low pair must still have touching ink boxes, and must not
        // wrap to the start of another column. Covers stacked G°, μ′ and
        // the numerator of a small inline fraction.
        if (shift > .8 * em && shift <= 1.55 * em &&
            Math.min(g.rect[3],h.rect[3]) >= Math.max(g.rect[1],h.rect[1]) &&
            h.rect[0] >= g.rect[0] - Math.min(em,10) && dx <= 1.65 * em) {
          delete g.lineBreakAfter;
          delete g.paragraphBreakAfter;
          delete g.ignorable;
          joined = true;
          continue;
        }
      }
      if (joined && i > start && i - start < 2048) {
        const row = chars.slice(start, i + 1);
        row.sort((a,b) => (a.rect[0] + a.rect[2]) - (b.rect[0] + b.rect[2]));
        // The reader inferred spaces independently for each fragment.
        // Re-estimate using the whole equation, or a </sub> followed by
        // punctuation can turn a single expression into several tokens.
        const em = row.reduce((sum, c) => sum + c.fontSize, 0) / row.length;
        const steps = row.slice(1).map((c, j) => c.rect[0] - row[j].rect[2]);
        const low = Math.max(0, Math.min(...steps)), high = Math.max(...steps);
        const threshold = high-low < .07*em ? high : low + (high-low < .1*em ? (high-low)/2 : .1*em);
        for (let j=0; j<steps.length; j++) {
          if (steps[j] > threshold || steps[j] < -row[j].fontSize) row[j].spaceAfter = true;
          else delete row[j].spaceAfter;
        }
        if (row.at(-1) !== g) {
          row.at(-1).lineBreakAfter = true;
          if (g.paragraphBreakAfter) row.at(-1).paragraphBreakAfter = true;
          delete g.lineBreakAfter;
          delete g.paragraphBreakAfter;
        }
        for (let j=0; j<row.length; j++) chars[start+j]=row[j];
      }
      const prior = rows.at(-1);
      const indent = !!prior && !chars[start].rotation && !prior.rotation && left > prior.left + 10;
      if (indent) prior.last.paragraphBreakAfter = true;
      rows.push({ left, last:chars[i], first:chars[start], rotation:chars[start].rotation, indent });
      left = Infinity;
      start = i + 1;
      joined = false;
    }
    // One line that only differs in height due to citations/scripts belongs
    // to its previous paragraph. Preserve indents and font/rotation changes.
    let previous;
    for (let i = 0; i < rows.length;) {
      const row = rows[i];
      let end = i;
      while (end + 1 < rows.length && !rows[end].last.paragraphBreakAfter) end++;
      if (previous && end === i && !row.indent && row.rotation === previous.rotation &&
          row.first.fontName && row.first.fontName === previous.first.fontName) {
        delete rows[i - 1].last.paragraphBreakAfter;
      }
      previous = row;
      i = end + 1;
    }
    return chars;
  }

  // A glyph in a symbol subset can report a curly quote while printing
  // an em-wide ornament. Leave its actual outline on the image and start
  // translation at the heading. Never infer which shape the font draws.
  function headingOrnament(glyphs) {
    if(glyphs.length<5 || glyphs.length>64)return false;
    const [mark,first]=glyphs,em=mark.size;
    if(!/^[’‘']$/u.test(mark.c) || !/^(?:AdvEls-ent\d+|Wingdings(?:-?[1-3])?|ZapfDingbats|Webdings)$/i.test(fontFamilyName(mark.fontName)) ||
       !(em>0) || mark.rotation || mark.bitmap || mark.rule || !first.fontName ||
       first.fontName===mark.fontName || Math.abs(first.size-em)>.18*em)return false;
    const [x,t,r,b]=mark.box,gap=first.box[0]-r;
    return r-x>=.8*em && r-x<=1.35*em && b-t>.68*em && b-t<1.4*em &&
      Math.abs(t-first.box[1])<.27*em && gap>=.12*em && gap<=.95*em &&
      /^[A-Z][A-Z ,&-]{3,62}$/u.test(glyphs.slice(1).map(g=>g.c).join(""));
  }

  // Repeated paint passes in PDF artwork can be interleaved by the
  // reader into "AA ll". Do not deduplicate by character alone. A
  // sequence of two distinct adjacent glyphs must be painted twice
  // at the same position, size and baseline. Leave zero-width marks,
  // radical pieces, coincident operators and isolated repeats alone.
  function collapseOverprints(glyphs){
    if(glyphs.length<4 || !glyphs.some((g,i)=>i>0 && g.c===glyphs[i-1].c))return glyphs;
    const twin=(a,b)=>{
      if(!a || !b || a.c!==b.c || a.fontName!==b.fontName || a.mathExt || b.mathExt ||
         a.bitmap || b.bitmap || a.rule || b.rule || !/^[\p{L}\p{Nd},.;:]$/u.test(a.c) ||
         !a.box || !b.box || a.box[2]-a.box[0]<.5 || a.box[3]-a.box[1]<1)return false;
      const tol=Math.min(.04,.006*(a.box[3]-a.box[1]));
      return a.box.every((v,i)=>Math.abs(v-b.box[i])<=tol);
    };
    const out=[];
    for(let i=0;i<glyphs.length;){
      let j=i;
      while(twin(glyphs[j],glyphs[j+1]))j+=2;
      if(j-i>=4 && glyphs.slice(i+1,j).some(g=>g.c!==glyphs[i].c) &&
          glyphs.slice(i,j).some(g=>/\p{L}/u.test(g.c))){
        for(;i<j;i+=2){
          const a=glyphs[i],b=glyphs[i+1];
          out.push({...a,spaceAfter:a.spaceAfter||b.spaceAfter,bold:a.bold||b.bold});
        }
      }else out.push(glyphs[i++]);
    }
    return out.length!==glyphs.length?out:glyphs;
  }

  function linesForPage(chars, view, unit) {
    const result = [];
    let glyphs = [], stackBase;
    function finish(paragraphEnd, preserveMath = false) {
      if (!glyphs.length) return;
      if(!preserveMath)glyphs=collapseOverprints(glyphs);
      if(!preserveMath && headingOrnament(glyphs))glyphs.shift();
      const { text, size, mathExtOnly, mathFontRatio } = lineText(glyphs);
      if (text) {
        // A stacked exponent may be drawn before the base and before the
        // subscript on the next run. Retain the entire interleaved equation
        // on the source layer. Start replacing at the first prose character.
        const prior = result.at(-1);
        if (!preserveMath && prior?.equation && /^<su[bp]>/.test(text) &&
            prior.rect[2] > glyphs[0].box[0] + size * .25 &&
            Math.abs(prior.rect[1] - glyphs[0].box[1]) < size * 1.35 &&
            /[=≈±]/.test(text)) {
          const split = glyphs.findIndex((g,i) => g.c === "." && i > 1 &&
            /^[A-Z]$/.test(glyphs[i+1]?.c || "") && glyphs[i+1].box[0] > prior.rect[2] &&
            /[=≈±]/.test(glyphs.slice(0,i).map(a => a.c).join("")));
          if (split > 0) {
            const prose = glyphs.splice(split + 1);
            finish(true, true);
            glyphs = prose;
            finish(paragraphEnd);
            result.at(-1).followsMath = true;
            return;
          }
        }
        const plainText = FulltextText.plain(text);
        const words = plainText.match(/[A-Za-z]{2,}/g) || [];
        const leadStyle=FulltextReading.leadStyle(glyphs,text);
        const panels=FulltextReading.boldPanels(glyphs);
        const creditInk=FulltextReading.creditInk(glyphs);
        const subsetPanels=[];
        const subsetKey=FulltextReading.subsetKey(glyphs,subsetPanels);
        const bitmapRects = glyphs.filter(g => g.bitmap).map(g => g.box);
        const detachedBars = glyphs.filter(g => g.detachedBar).map(g => g.detachedBar);
        const ruleRects = glyphs.filter(g=>g.rule).map(g=>displayRect(g.rule,view));
        const probes = [];
        if (typeof FulltextRecognition !== "undefined" && FulltextRecognition.priority(text)) {
          // Match by ordinal, since the tags in lineText add no digits.
          for (const c of ["2","5","?"]) {
            const hits=glyphs.filter(g=>g.c===c);
            if (!hits.length || hits.length!==text.split(c).length-1) continue;
            let offset=-1;
            for (const g of hits) {
              offset=text.indexOf(c,offset+1);
              if (FulltextRecognition.probeAt(text,offset)) probes.push({offset,c,box:g.box});
            }
          }
        }
        result.push({
          ...(leadStyle ? {leadStyle} : {}),
          ...(panels ? {panels} : {}),
          ...(creditInk ? {creditInk} : {}),
          ...(subsetKey ? {subsetKey} : {}),
          ...(subsetKey && subsetPanels.length ? {subsetPanels} : {}),
          ...(ruleRects.length ? {ruleRects} : {}),
          ...(probes.length ? {probes} : {}),
          ...(bitmapRects.length ? { bitmapRects } : {}),
          ...(detachedBars.length ? {detachedBars} : {}),
          text, rect: glyphs.map(g => g.box).reduce(union), size,
          glyphBoxes: glyphs.map(g => [g.c, g.box[0], g.box[1], g.box[2], g.box[3]]),
          equation: preserveMath || FulltextText.isEquation(text) || mathExtOnly ||
            (glyphs.some(g => g.mathExt) && !/[A-Za-z]{5}/.test(glyphs.filter(g => !g.mathExt).map(g => g.c).join(""))) ||
            (mathFontRatio >= 0.5 && words.length < 3),
          mathExtOnly, mathFontRatio,
          identifier: isIdentifier(plainText),
          bold: glyphs.filter(g => g.bold || /bold|demi|black/i.test(g.fontName)).length > glyphs.length / 2,
          // Publisher subsets switch faces for Greek, ligatures and scripts.
          // Use this hint for drawing only, never to split a paragraph.
          ...(FulltextReading.strongFace(glyphs) ? { printBold: true } : {}),
          italic: glyphs.filter(g => g.italic || /italic|oblique/i.test(g.fontName)).length > glyphs.length / 2,
          paragraphEnd, dehyphenate: !!glyphs[glyphs.length - 1].ignorable
        });
        if(typeof FulltextVerification!=="undefined")FulltextVerification.capture(result.at(-1),glyphs);
      }
      glyphs = [];
      stackBase = undefined;
    }
    for (let i = 0; i < chars.length; i++) {
      const g = chars[i];
      const next = chars[i + 1];
      const cleanedChar = g.c === "\u00ad" && !g.lineBreakAfter && next && !next.lineBreakAfter ? "" :
        (!isMathFont(g.fontName) && g.c === "\x02" ? "-" : g.c);
      if (!cleanedChar && g.c === "\u00ad") {
        if (g.lineBreakAfter || g.paragraphBreakAfter) finish(!!g.paragraphBreakAfter);
        continue;
      }
      const size = g.fontSize * unit;
      if (!g.rect?.every(Number.isFinite) || !(size > 0)) { finish(true); continue; }
      const box = displayRect(g.rect, view);
      const [x, y, right, bottom] = box;
      // The access badge is a separate link target, even when PDF.js
      // places a private-use checkmark in the final word of a title.
      if(fontFamilyName(g.fontName)==="white-label" && /^[\ue000-\uf8ff]$/u.test(cleanedChar)){
        finish(true);
        result.push({text:cleanedChar,rect:box,size,identifier:true,equation:false,
          glyphBoxes:[[cleanedChar,...box]],paragraphEnd:true});
        continue;
      }
      // Extremely tall, narrow dashes are ornaments, not language.
      if (bottom - y > 14 * Math.max(0.1, right - x) && /^[-|–—]$/.test(g.c)) {
        finish(true); continue;
      }
      const origin = baselineOrigin(g);
      const baselineY = origin ? point(view, ...origin)[1] : NaN;
      const prev = glyphs[glyphs.length - 1];
      // A zero-advance legacy overprint can duplicate the punctuation
      // after an already closed inline expression. Require the complete
      // parenthesis, a stranded dot and a lower-case continuation. A
      // visible private-use symbol or a real sentence end stays intact.
      if(cleanedChar==="\uf029" && right-x<.01 && !g.rotation && !g.lineBreakAfter &&
         prev?.c==="." && glyphs.at(-2)?.c===")" && fontFamilyName(prev.fontName)===fontFamilyName(g.fontName) &&
         Math.abs(x-prev.box[2])<size*.05 && Math.abs(y-prev.box[1])<size*.05 &&
         /^TimesNewRomanPSMT$/.test(fontFamilyName(g.fontName)) &&
         /\([α-ω][a-z0-9′″]{0,4}\)\.$/u.test(glyphs.slice(-8).map(a=>a.c).join("")) &&
         /^(?:of|in|on|for|with|and)(?:\b|[A-Z])/.test(chars.slice(i+1,i+7)
           .map(a=>a.c+(a.spaceAfter?" ":"")).join("").trimStart())){
        glyphs.pop();
        glyphs.at(-1).spaceAfter=true;
        continue;
      }
      if (prev) {
        const prevRight = glyphs.length >= 2 ? Math.max(prev.box[2], glyphs[glyphs.length - 2].box[2]) : prev.box[2];
        const gap = x - prevRight;
        const maxSize = Math.max(size, prev.size);
        const sameBaseline = Number.isFinite(baselineY) && Number.isFinite(prev.baselineY) &&
          Math.abs(baselineY - prev.baselineY) <= maxSize * 0.30;
        // Justified prose can have wide word gaps (~2.0em); column gutters and
        // right-aligned equation numbers have larger jumps or baseline shifts.
        const maxGap = sameBaseline ? maxSize * 2.5 : maxSize * 1.6;
        const backwardRadical = cleanedChar === "√" &&
          x >= prev.box[0] - maxSize * 2.2 &&
          Math.abs(y - prev.box[1]) <= maxSize * 1.3;
        if (!backwardRadical && (gap > maxGap || x < prev.box[0] - size * 1.3 ||
            (y > prev.box[3] + size * 0.35 && !(stackBase && /^[′″‴]+$/u.test(prev.c))))) finish(true);
      }
      glyphs.push({ ...g, c: cleanedChar, size, box, baselineY });
      if (stackBase && size >= stackBase.size * 0.89) stackBase = undefined;
      if (g.lineBreakAfter || g.paragraphBreakAfter) {
        // PDF.js may report a paragraph break between the upper prime and
        // lower label of ε′ or μ″. Require an actual stack at the base's
        // right edge; keep its following superscript citation in the row.
        if (next?.rect && !next.diagonal && next.rotation === 0 && g.rotation === 0) {
          const prime = /^[′″‴]+$/u.test(cleanedChar);
          const base = prime ? glyphs.slice(-4,-1).reverse().find(h => !/^[′″‴]+$/u.test(h.c)) : stackBase;
          if (base && next.fontSize * unit < base.size * 0.89 &&
              next.fontSize * unit > base.size * 0.4 && size < base.size * 0.89) {
            const dx = (next.rect[0] - (prime ? base.rect[2] : g.rect[2])) * unit / base.size;
            const dy = (base.baseline - next.baseline) * unit / base.size;
            if (Math.abs(dx) < 0.32 &&
                ((prime && /^[α-ωΑ-ΩA-Za-z]$/u.test(base.c) && dy > 0.09 && dy < 0.68) ||
                 (stackBase && /^\d$/.test(next.c) && dy < -0.1 && dy > -0.7))) {
              stackBase = base;
              continue;
            }
          }
        }
        // PDF.js may list a lowered glyph after the end of the entire run
        // (e.g. μ H = 1, then the zero under μ, then T). Reinsert it only
        // when a same-baseline continuation confirms it belongs to this row.
        const after = chars[i + 2];
        if (next && after && glyphs.length >= 3 && !g.diagonal && g.rotation === 0 &&
            next.rotation === 0 && after.rotation === 0 && next.fontSize < g.fontSize * 0.89 &&
            next.fontSize > g.fontSize * 0.44 && Math.abs(next.baseline - g.baseline) < g.fontSize * 0.55 &&
            Math.abs(after.baseline - g.baseline) < g.fontSize * 0.23 &&
            next.rect?.[0] < g.rect[0] - g.fontSize && next.rect[0] > glyphs[0].rect[0] &&
            Math.abs(after.rect?.[0] - g.rect[2]) < g.fontSize && /^[A-Za-z0-9α-ω]$/u.test(next.c)) {
          const slot = glyphs.findIndex(a => a.rect[0] > next.rect[0]);
          if (slot > 0 && glyphs[slot - 1].rect[2] < next.rect[0] + 1 &&
              glyphs[slot].rect[0] > next.rect[2] - 1) {
            const prev = glyphs[slot - 1];
            glyphs.splice(slot, 0, { ...next, size: next.fontSize * unit, box: displayRect(next.rect, view),
              spaceAfter: prev.spaceAfter, baselineY: point(view, next.rect[0], next.baseline)[1] });
            prev.spaceAfter = false;
            i++;
            continue;
          }
        }
        finish(!!g.paragraphBreakAfter);
      }
    }
    finish(true);
    // In a running line a stacked ratio can force a spurious line break.
    // Only join two short math runs that occupy the same horizontal position.
    const joined = [];
    const isOverbarLine = l => /^[\u0305\u00af\u203e¯]+$/u.test(FulltextText.plain(l.text || "").trim());
    for (let idx = 0; idx < result.length; idx++) {
      const line = result[idx];
      const prior = joined.at(-1);
      const nextLine = result[idx + 1];
      if (prior && !prior.equation && !prior.identifier && /[A-Za-z]{2,}/.test(prior.text)) {
        const priorHadOverbar = /[\u0305\u00af\u203e¯]+\s*$/u.test(prior.text);
        const proseGlyphs = (prior.glyphBoxes || []).filter(g => !/^[\u0305\u00af\u203e¯\s]+$/u.test(String(g[0] ?? "")));
        const proseRight = proseGlyphs.length ? Math.max(...proseGlyphs.map(g => g[3])) : prior.rect[2];
        let runRight = proseRight, endIdx = -1, k = idx;
        for (; k < result.length; k++) {
          const cand = result[k];
          const candOver = isOverbarLine(cand);
          if (cand.rect[1] > prior.rect[3] + prior.size * 0.25 ||
              cand.rect[3] < prior.rect[1] - prior.size * 0.65 ||
              cand.rect[0] < proseRight - prior.size * 1.8 ||
              cand.rect[0] > runRight + prior.size * (candOver ? 6.5 : 2.8)) break;
          if (!candOver) runRight = Math.max(runRight, cand.rect[2]);
          if ((!cand.equation || /^(?:√.{2,}|[.,;:!?)\]])/.test(cand.text.trim())) && !cand.identifier && !candOver &&
              (Math.abs(cand.rect[1] - prior.rect[1]) < prior.size * 0.65 ||
               Math.abs(cand.rect[3] - prior.rect[3]) < prior.size * 0.65)) {
            endIdx = k;
            break;
          }
          if (!(candOver || (cand.rect[2] - cand.rect[0] < prior.size * 6.5 &&
              /[√\u0300-\u036fα-ωΑ-ΩA-Za-z0-9()′″+−*/-]/.test(cand.text)))) break;
        }
        if (endIdx < 0 && k > idx) endIdx = k - 1;
        if (endIdx >= idx) {
          const slice = result.slice(idx, endIdx + 1);
          if (slice.some(m => isOverbarLine(m) || m.text.includes("√")) ||
              (priorHadOverbar && slice.some(m => m.text.includes("√")))) {
            if (priorHadOverbar) {
              const overGlyphs = (prior.glyphBoxes || []).filter(g => /^[\u0305\u00af\u203e¯]+$/u.test(String(g[0] ?? "")));
              if (overGlyphs.length) {
                const overRect = overGlyphs.map(g => g.slice(1)).reduce(union);
                prior.ruleRects = (prior.ruleRects || []).concat([overRect]);
                prior.glyphBoxes = proseGlyphs;
              }
              prior.text = prior.text.replace(/\s*[\u0305\u00af\u203e¯]+\s*$/u, "");
            }
            const overbars = slice.filter(isOverbarLine);
            const lastItem = slice.at(-1);
            const hasTailProse = !lastItem.identifier && !isOverbarLine(lastItem) &&
              (!lastItem.equation || /^(?:√.{2,}|[.,;:!?)\]])/.test(lastItem.text.trim()));
            const midParts = (hasTailProse ? slice.slice(0, -1) : slice).filter(m => !isOverbarLine(m));
            midParts.sort((a, b) => a.rect[0] - b.rect[0]);
            let midText = "";
            if (midParts.length >= 2 && midParts[0].text.trim() === "√") {
              const radBody = midParts.slice(1).map(mp => mp.text.trim()).filter(Boolean).join("");
              const radPlain = FulltextText.plain(radBody).replace(/[\u0300-\u036f]/gu, "").trim();
              const needsParens = radPlain.length >= 2 && !(() => {
                if (!radBody.startsWith("(") || !radBody.endsWith(")")) return false;
                let d = 0;
                for (let ci = 0; ci < radBody.length; ci++) {
                  if (radBody[ci] === "(") d++;
                  else if (radBody[ci] === ")") {
                    d--;
                    if (d === 0 && ci < radBody.length - 1) return false;
                  }
                }
                return d === 0;
              })();
              midText = "√" + (needsParens ? `(${radBody})` : radBody);
            } else {
              for (const mp of midParts) {
                const t = mp.text.trim();
                if (!t) continue;
                midText += t;
              }
            }
            if (midText) {
              const preSep = /[\s(\[/]$/.test(prior.text) ? "" : " ";
              prior.text += preSep + midText;
            }
            if (hasTailProse) {
              const tailText = lastItem.text;
              const postSep = /[\s(\[/]$/.test(prior.text) || /^[\s.,;:!?)\]/]/.test(tailText) ||
                (midText && /^\(/.test(tailText)) ? "" : " ";
              prior.text += postSep + tailText;
            }
            for (const m of slice) {
              prior.rect = union(prior.rect, m.rect);
              if (m.ruleRects?.length) prior.ruleRects = (prior.ruleRects || []).concat(m.ruleRects);
              if (!isOverbarLine(m) && m.glyphBoxes?.length) prior.glyphBoxes = (prior.glyphBoxes || []).concat(m.glyphBoxes);
              if (m.bitmapRects?.length) prior.bitmapRects = (prior.bitmapRects || []).concat(m.bitmapRects);
            }
            if (overbars.length) prior.ruleRects = (prior.ruleRects || []).concat(overbars.map(o => o.rect));
            prior.paragraphEnd = lastItem.paragraphEnd;
            prior.dehyphenate = lastItem.dehyphenate;
            prior.equation = FulltextText.isEquation(prior.text);
            prior.identifier = false;
            idx = endIdx;
            continue;
          }
        }
      }
      if (isOverbarLine(line)) {
        if (prior && !prior.equation &&
            Math.abs(line.rect[1] - prior.rect[1]) < prior.size * 0.95 &&
            line.rect[0] >= prior.rect[0] - prior.size &&
            line.rect[2] <= prior.rect[2] + prior.size * 2) {
          prior.rect = union(prior.rect, line.rect);
          prior.ruleRects = (prior.ruleRects || []).concat([line.rect]);
          continue;
        }
        if (nextLine && !nextLine.equation &&
            Math.abs(line.rect[1] - nextLine.rect[1]) < nextLine.size * 0.95 &&
            line.rect[0] >= nextLine.rect[0] - nextLine.size &&
            line.rect[2] <= nextLine.rect[2] + nextLine.size * 2) {
          nextLine.rect = union(nextLine.rect, line.rect);
          nextLine.ruleRects = (nextLine.ruleRects || []).concat([line.rect]);
          continue;
        }
      }
      const above = prior?.text.match(/<sup>([α-ωΑ-Ω][′″‴]?)<\/sup>$/u);
      const below = line.text.match(/^<sub>([α-ωΑ-Ω][′″‴]?)<\/sub>/u);
      if (above && below && prior.rect[2] >= line.rect[0] &&
          prior.rect[2] - line.rect[0] <= line.size * 1.5 &&
          Math.abs(line.rect[1] - prior.rect[1]) < line.size * 0.65) {
        prior.text = prior.text.slice(0, -above[0].length) + above[1] + "/" + below[1] + line.text.slice(below[0].length);
        prior.rect = union(prior.rect, line.rect);
        prior.glyphBoxes = (prior.glyphBoxes || []).concat(line.glyphBoxes || []);
        if (line.bitmapRects) prior.bitmapRects = (prior.bitmapRects || []).concat(line.bitmapRects);
        prior.paragraphEnd = line.paragraphEnd;
        prior.dehyphenate = line.dehyphenate;
        prior.equation = FulltextText.isEquation(prior.text);
        prior.identifier = false;
      } else if (prior && Math.abs(line.rect[1] - prior.rect[1]) < prior.size * 0.65 &&
          ((Math.abs(prior.rect[2] - line.rect[0]) < line.size &&
            ((/^[ ]*<sub>[^<]{1,4}<\/sub>/.test(line.text) && /[α-ωΑ-ΩA-Za-z][′″‴]$/u.test(prior.text)) ||
             (/^<sup>\d{0,2}[−+-]<\/sup>/.test(line.text) && /[A-Z][a-z]?<sub>\d+<\/sub>$/.test(prior.text)))) ||
           (line.rect[0] >= prior.rect[2] - prior.size * 1.4 && line.rect[0] <= prior.rect[2] + prior.size &&
            line.size < prior.size * 0.88 && /^(?:<sup>)?(\d{0,2}[−+-])(?:<\/sup>)?$/u.test(line.text.trim()) &&
            /[A-Z][a-z]?<sub>\d+<\/sub>$/.test(prior.text)))) {
        const ion = line.text.trim().match(/^(?:<sup>)?(\d{0,2}[−+-])(?:<\/sup>)?$/u);
        prior.text += (ion && !/^<sup>/.test(line.text.trim()) ? `<sup>${ion[1]}</sup>` : line.text);
        prior.rect = union(prior.rect, line.rect);
        prior.glyphBoxes = (prior.glyphBoxes || []).concat(line.glyphBoxes || []);
        prior.paragraphEnd = line.paragraphEnd;
        prior.dehyphenate = line.dehyphenate;
        prior.equation = FulltextText.isEquation(prior.text);
        if (line.bitmapRects) prior.bitmapRects = (prior.bitmapRects || []).concat(line.bitmapRects);
      } else if (prior && !prior.equation && !line.equation &&
          Math.abs(line.rect[3] - prior.rect[3]) < prior.size * 0.55 &&
          /<sup>[^<]+<\/sup>$/.test(prior.text) && /^<sub>[^<]{1,8}<\/sub>\s*[.,;:)\]\s]/.test(line.text) &&
          line.rect[0] >= prior.rect[0] && line.rect[0] <= prior.rect[2] - prior.size * 0.4 &&
          line.rect[2] > prior.rect[2]) {
        const subM = line.text.match(/^(<sub>[^<]{1,8}<\/sub>)\s*([\s\S]*)$/);
        if (subM) {
          const rest = subM[2].replace(/^\s+(?=[.,;:)\]])/, "");
          prior.text = prior.text.replace(/(<sup>[^<]+<\/sup>)$/, subM[1] + "$1") +
            (rest && !/^[.,;:)\]]/.test(rest) ? " " + rest : rest);
          prior.rect = union(prior.rect, line.rect);
          if (line.glyphBoxes?.length) prior.glyphBoxes = (prior.glyphBoxes || []).concat(line.glyphBoxes);
          if (line.ruleRects?.length) prior.ruleRects = (prior.ruleRects || []).concat(line.ruleRects);
          if (line.bitmapRects?.length) prior.bitmapRects = (prior.bitmapRects || []).concat(line.bitmapRects);
          prior.paragraphEnd = line.paragraphEnd;
          prior.dehyphenate = line.dehyphenate;
          prior.equation = FulltextText.isEquation(prior.text);
        } else joined.push(line);
      } else if (prior && !prior.equation && !line.identifier &&
          /<sup>[^<]+<\/sup>$/.test(prior.text) &&
          line.size < prior.size * 0.85 &&
          line.rect[3] >= prior.rect[3] - 1 && line.rect[3] <= prior.rect[3] + prior.size * 0.6 &&
          line.rect[0] >= prior.rect[0] && line.rect[2] <= prior.rect[2] + 2 &&
          /^[A-Za-z0-9,+-]{1,8}$/.test(line.text.trim())) {
        prior.text = prior.text.replace(/(<sup>[^<]+<\/sup>)$/, `<sub>${line.text.trim()}</sub>$1`);
        prior.rect = union(prior.rect, line.rect);
        if (line.glyphBoxes?.length) prior.glyphBoxes = (prior.glyphBoxes || []).concat(line.glyphBoxes);
        prior.equation = FulltextText.isEquation(prior.text);
      } else if (prior && !prior.equation && !line.equation && !line.identifier &&
          /<sub>[^<]{1,8}<\/sub><sup>[^<]+<\/sup>$/.test(prior.text) &&
          Math.abs(line.rect[1] - prior.rect[1]) < prior.size * 0.45 &&
          line.rect[0] >= prior.rect[2] - 3 && line.rect[0] <= prior.rect[2] + prior.size * 1.2) {
        const tail = line.text.replace(/^\s+(?=[.,;:)\]])/, "");
        prior.text += (tail && !/^[.,;:)\]\s]/.test(tail) ? " " + tail : tail);
        prior.rect = union(prior.rect, line.rect);
        if (line.glyphBoxes?.length) prior.glyphBoxes = (prior.glyphBoxes || []).concat(line.glyphBoxes);
        prior.paragraphEnd = line.paragraphEnd;
        prior.dehyphenate = line.dehyphenate;
        prior.equation = FulltextText.isEquation(prior.text);
      } else if (prior && /^[A-Z]$/.test(prior.text) && /^(?:[A-Z]{2,}|[a-z]{2,})\b/.test(line.text) &&
          prior.size > line.size * 1.75 && Math.abs(prior.rect[2] - line.rect[0]) < line.size &&
          Math.abs(prior.rect[1] - line.rect[1]) < line.size * .7) {
        // Include the initial in the word and erase it only if its paragraph
        // is translated. Its tall box must not cover the next lines of text.
        line.initialRect = prior.rect;
        line.text = prior.text + line.text;
        joined[joined.length-1] = line;
      } else joined.push(line);
    }
    return joinMeasurementLines(joined);
  }

  // Justified prose containing measurements can have word gaps as wide
  // as a table gutter. Require the parenthetical continuation, identical
  // baseline and body size, and a closing unit before joining the row.
  function joinMeasurementLines(lines) {
    const out=[];
    for(let i=0;i<lines.length;i++){
      const l=lines[i]; out.push(l);
      if(!/\d\s*(?:[kMG]?Hz|dB)\s*@\s*\d+(?:\.\d+)?\s*(?:mm|cm|μm)$/i.test(l.text))continue;
      const tail=[];
      for(let k=i+1;k<lines.length && k<=i+4;k++){
        const v=lines[k],prev=tail.at(-1)||l;
        if(Math.abs(v.rect[1]-l.rect[1])>l.size*.24 || Math.abs(v.size-l.size)>l.size*.1 ||
            v.rect[0]<prev.rect[2]-1 || v.rect[0]-prev.rect[2]>l.size*3.5 || v.identifier || v.tableCell)break;
        tail.push(v);
      }
      if(!/^\(\s*(?:covering|from|between|spanning)\s+[\d.\s–−-]+[kMG]?Hz\s*\)[,;]?(?:\s+(?:and|or))?$/i.test(tail.map(s=>s.text).join(" ")))continue;
      for(const v of tail){
        l.text+=" "+v.text;
        l.rect=union(l.rect,v.rect);
        l.glyphBoxes=(l.glyphBoxes||[]).concat(v.glyphBoxes||[]);
      }
      l.paragraphEnd=tail.at(-1).paragraphEnd;
      l.dehyphenate=tail.at(-1).dehyphenate;
      l.equation=false;
      i+=tail.length;
    }
    return out;
  }

  const compoundPrefixRE = /(?:^|[\s(（])(?:co|pre|post|non|un|re|de|bi|tri|poly|mono|di|tetra|hexa|iso|auto|bio|geo|cryo|ferro|para|dia|anti|micro|nano|semi|multi|quasi|cross|high|low|as|two|three|four|x|in|ex|solid|liquid|gas|water|air|ball|sol|arc|melt|self|ultra|inter|intra|sub|super|thermo|electro|magneto|photo|hydro|pyro|chrono|pseudo|room|heat|cold|hot|laser|flame|spray|acid|alkali|metal|oxide|alloy|steel|iron|grain|phase|spin|wave|band|core|shell|layer|surface|bulk|time|rate|size|load|free|full|half|well|fine|wide|long|short|fast|slow|deep|thin|thick|soft|hard|pure|rich|poor|zero|one|first|second|third|near|far|up|down|over|under|out|off|on|Fe|Si|Cr|Mn|Al|Ni|Co|Ti|Cu|Mg|Ca|FFSC|SMC|XPS|XRD|SEM|TEM|EDS|VSM)-$/i;

  // A table row can be returned as several independent strings, or as one
  // string spanning multiple cells. Wrapping it moves values into a different
  // column. Preserve aligned cell bands in the source layer, including headers.
  // A caption can wrap under the first word after its label, far from
  // the column margin. Require both unfinished prose and a single
  // continuation inside the caption width, never a row of data cells.
  const creditRE=/\b(?:reprinted|reproduced|adapted from|permission (?:of|from)|copyright)\b|©\s*\d{4}/i;
  function hangingCaption(cap,next,lines) {
    const em=cap.size, [x,y,right]=next.rect, indent=x-cap.rect[0];
    // Some tables have their title in a margin, beside the first
    // row. Its continuation can share a baseline with several cells.
    // Require an unfinished title, a grammatical continuation, and a
    // separate series of aligned rows outside both title lines.
    if(Math.abs(indent)<em*.45 && y>cap.rect[1]+em*.75 && y<cap.rect[3]+em*.75 &&
       Math.abs(next.size-em)<em*.1 && !next.ruledCell && !next.identifier && !next.rotation && !next.ocr &&
       /^table\s+(?:S?\d+|[IVX]+)[.:]?\s+\p{L}.{4}/iu.test(cap.text) && !/[.!?:;]$/.test(cap.text) &&
       /^(?:of|for|in|at|on|from|with|and|under|between)\s+\S/u.test(next.text)){
      const edge=Math.max(cap.rect[2],right);
      const headers=lines.filter(l=>l!==cap && l!==next && l.rect[0]>edge+em &&
        Math.abs(l.rect[1]+l.rect[3]-y-next.rect[3])<em*1.35);
      if(headers.length>=2 && !lines.some(l=>l!==cap && l!==next && l.rect[0]<edge &&
          l.rect[2]>x && l.rect[1]>next.rect[3] && l.rect[1]<next.rect[3]+4*em) &&
         headers.some(h=>lines.some(l=>l.rect[1]>next.rect[3] && l.rect[1]<next.rect[3]+em*3 &&
           Math.abs(l.rect[0]-h.rect[0])<em && /\d/.test(l.text))))return true;
    }
    // A short last clause is sometimes centered under the entire
    // caption. It may carry only the duration or temperature. Require
    // a common center, an unfinished sentence and an isolated baseline.
    if(!next.identifier && !next.equation && !next.tableCell && !next.rotation &&
       Math.abs(next.size-em)<em*.1 && y>cap.rect[1]+em*.72 && y<cap.rect[3]+em*.63 &&
       indent>em*.5 && Math.abs(x+right-cap.rect[0]-cap.rect[2])<em*.78 &&
       cap.rect[2]-cap.rect[0]>em*13 && /^(?:fig(?:ure)?\.?|plate|scheme)\s*S?\d+[a-z]?[.:]?\s+.{11}/i.test(cap.text) &&
       !/[.!?:;]["'”’)\]]*$/.test(cap.text) && /[.)]$/.test(next.text) &&
       (/^[a-z]{2,}\b/.test(next.text) ||
         /\([aA]\)/.test(cap.text) && /^\([bB]\)\s+\p{L}/u.test(next.text) ||
         /\b(?:at|for|and|after|to|from|of|between)$/i.test(cap.text) &&
         /^\d+(?:\.\d+)?\s*(?:°[CF]|K|[mkMG]?Hz|hr?s?\.?|s|min|nm|mm|μm)\b/.test(next.text)) &&
       !lines.some(l=>l!==next && l!==cap && l.rect[0]<cap.rect[2]+em && l.rect[2]>cap.rect[0]-em &&
         Math.abs(l.rect[1]+l.rect[3]-y-next.rect[3])<em*.85))return true;
    if(indent<em*2.4 || indent>em*7 || right>cap.rect[2]+em || x>cap.rect[2]-em ||
       y<cap.rect[1]+em*.55 || y>cap.rect[3]+em*.66 ||
       Math.abs(next.size-em)>em*.14 || next.identifier || next.equation)return false;
    const first=FulltextText.plain(cap.text).trim(),last=FulltextText.plain(next.text).trim();
    if(!/^(?:table|fig(?:ure)?\.?|scheme|plate)\s*(?:S?\d+|[IVX]+)[.:|]?\s+.{10}/i.test(first) ||
       !(creditRE.test(last) || /(?:[–−‐,-]|\b(?:of|by|in|for|to|from|and|or|with|the|a))$/i.test(first)) ||
       !/[a-z]{3}/.test(last) || /^(?:table|fig(?:ure)?\.?|scheme|plate)\s*(?:S?\d+|[IVX]+)\b/i.test(last))return false;
    return !lines.some(l=>l!==next && l!==cap && l.rect[0]<cap.rect[2] && l.rect[2]>cap.rect[0] &&
      Math.abs(l.rect[1]+l.rect[3]-y-next.rect[3])<em*.85);
  }

  // Some publishers draw table edges as graphics that leave no native
  // rules. Bind a note to the same printed key in a caption or cell only
  // after finding repeated data rows beside that caption's margin.
  function tableNotes(lines, cells, width = 600) {
    if(cells.size<6)return;
    const marker=l=>l.text.trim().match(/^(?:<sup>\(?([a-z†‡]|\*{1,3})\)?<\/sup>|\(([a-z])\)|(\*{1,3}|[†‡]))\s*(?=[A-Za-z])/u)
      ?.slice(1).find(Boolean);
    const eligible=l=>!l.rotation && !l.ocr && !l.identifier && !l.ruledCaption && l.size>0;
    const notes=lines.filter(l=>eligible(l) && marker(l));
    if(!notes.length)return;
    const titles=lines.filter(l=>eligible(l) && /^table\s+(?:S?\d+|[IVX]+)\b/i.test(l.text.trim()) &&
      !/^table\s+(?:S?\d+|[IVX]+)\s+(?:shows?|lists?|reports?|summarizes?|presents?|contains?)\b/i.test(l.text.trim()))
      .sort((a,b)=>b.rect[1]-a.rect[1]);
    const kept=new Set();
    for(const first of notes.sort((a,b)=>a.rect[1]-b.rect[1])){
      if(kept.has(first))continue;
      const em=first.size,[x,y]=first.rect;
      const title=titles.find(l=>l.rect[3]<y && Math.abs(l.rect[0]-x)<em*1.3 &&
        y-l.rect[3]<em*72 && l.size>=em*.8);
      if(!title)continue;
      const left=title.rect[0];
      const grid=[...cells].filter(l=>eligible(l) && l!==title && !marker(l) &&
        l.rect[0]>=left-em*.5 && l.rect[1]>=title.rect[3] && l.rect[3]<y+em*.1 &&
        l.size>=em*.72 && l.size<=em*1.4).sort((a,b)=>b.rect[3]-a.rect[3]);
      if(grid.length<6 || y-grid[0].rect[3]>em*1.8)continue;
      const rows=[];
      for(const cell of grid){
        if(y-cell.rect[3]>em*5)break;
        if(!rows.length || rows.at(-1)[0].rect[3]-cell.rect[3]>em*.54)rows.push([]);
        rows.at(-1).push(cell);
      }
      const data=rows.filter(row=>row.length>=3 && row.some(l=>Math.abs(l.rect[0]-left)<em*1.3) &&
        row.some(l=>/\d/.test(l.text)));
      if(data.length<2)continue;
      const right=Math.max(...data.flat().map(l=>l.rect[2]));
      const keys=new Set();
      for(const l of [title,...grid]){
        if(l.rect[0]>right+em*2)continue;
        for(const m of l.text.matchAll(/<sup>\(?([A-Za-z†‡]|\*{1,3})\)?<\/sup>|\(([a-z])\)|(\*{1,3}|[†‡])(?=\s|$)/gu))
          keys.add((m[1]||m[2]||m[3]).toLowerCase());
      }
      if(!keys.has(marker(first)) || first.rect[2]>right+em*3)continue;
      // Wide/landscape full-width tables often carry prose footnotes in small type
      // (e.g. "<sup>a</sup> Binding energies are significant to 0.1 eV..."). Leave
      // those translatable instead of locking them inside tableCell.
      if(right-left>width*0.52 && em<7.5 &&
         /^<sup>\(?[a-z*†‡]\)?<\/sup>\s*[A-Z]/u.test(first.text.trim()) &&
         (FulltextText.plain(first.text).match(/[a-z]{3,}/gi)||[]).length>=5)continue;
      const tail=lines.filter(l=>l.rect[1]>=y && l.rect[1]-y<em*12 && l.rect[0]>=left-em*.6 &&
        l.rect[0]<=right).sort((a,b)=>a.rect[1]-b.rect[1]);
      let prev;
      for(const l of tail){
        if(!eligible(l) || l.rect[0]>left+em*1.3 || l.rect[2]>right+em*3 ||
           Math.abs(l.size-em)>em*.12 || prev && (l.rect[1]-prev.rect[3]>em*.85 || l.rect[1]-prev.rect[1]<em*.65))break;
        const key=marker(l);
        const wrap=prev && prev.rect[2]>=right-em && !/[.!?]$/.test(prev.text.trim()) &&
          /^[a-z]/.test(l.text.trim());
        if(key ? !keys.has(key) : !wrap)break;
        kept.add(l);
        prev=l;
      }
    }
    for(const l of kept)cells.add(l);
  }

  // A short final line may sit alongside cells in another column
  // or just above the first row of a displayed formula. Establish ownership
  // from its own preceding prose before inferring an equation or a grid from its neighbours.
  function paragraphTail(l,lines,width,excluded) {
    if(l.ruledCell || l.identifier || l.rotation || l.ocr || l.equation || l.ai?.role==="table" ||
       !/^\p{Ll}[\s\S]*[.!?]$/u.test(l.text.trim()))return false;
    const [x,y,r]=l.rect,em=l.size;
    return lines.some(v=>v!==l && !v.paragraphEnd && !v.ruledCell && !v.identifier && !v.rotation &&
      !v.equation && !v.ocr && !excluded.has(v) && Math.abs(v.rect[0]-x)<em*.5 &&
      v.rect[3]>y-em*.8 && v.rect[3]<y+em*.14 && v.rect[1]<y-em*.7 &&
      v.rect[2]-x>width*.33 && v.rect[2]>r+em*4 && Math.abs(v.size-em)<em*.08 &&
      !/[.!?:]$/u.test(v.text.trim()) && (FulltextText.plain(v.text).match(/\p{L}{2,}/gu)||[]).length>=5);
  }

  function tableCells(lines, width, regions) {
    const cells = new Set(), rows = [];
    const captionLines = new Set(), captionMap = new Map();
    const sortedByY = [...lines].sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
    for (let i = 0; i < sortedByY.length; i++) {
      const cap = sortedByY[i];
      const capPlain = FulltextText.plain(cap.text).trim();
      if (!/^(?:table|fig(?:ure)?\.?|scheme|plate)\s*(?:S?\d+|[IVX]+)[.:|]?(?:\s|$)/i.test(capPlain)) continue;
      const group = [cap];
      captionLines.add(cap);
      let tail = cap;
      for (let j = i + 1; j < sortedByY.length; j++) {
        const cand = sortedByY[j];
        if (cand.rect[1] > tail.rect[3] + cap.size * 1.1) break;
        if (cand.rect[1] < tail.rect[1] - cap.size * 0.2) continue;
        // A multi-line caption can keep its hanging margin all the way
        // through a publisher credit. Stop before the first table row.
        // A centered label may occupy a row of its own. A single
        // centered line of prose above the first data row is its title.
        const centered=tail===cap && /^(?:table|fig(?:ure)?\.?)\s*(?:S?\d+|[IVX]+)[.:]?$/i.test(capPlain) &&
          Math.abs(cand.rect[0]+cand.rect[2]-cap.rect[0]-cap.rect[2])<cap.size &&
          cand.rect[2]-cand.rect[0]>cap.size*9 && cand.rect[1]>cap.rect[1]+cap.size*.76 &&
          cand.rect[1]-cap.rect[3]<cap.size*.7 && !cand.identifier && !cand.equation &&
          (cand.text.match(/[a-z]{3,}/g)||[]).length>=4 &&
          !lines.some(o=>o!==cand && o.rect[0]<cand.rect[2]+cap.size*2 &&
            o.rect[2]>cand.rect[0]-cap.size*2 &&
            Math.abs(o.rect[1]+o.rect[3]-cand.rect[1]-cand.rect[3])<cap.size*.85);
        const wrapped=tail===cap ? cand.ruledCaption || centered || hangingCaption(cap,cand,lines) :
          !tail.paragraphEnd && Math.abs(cand.rect[0]-tail.rect[0])<cap.size*.5 &&
          cand.rect[0]-cap.rect[0]>cap.size*2.4 && cand.rect[2]<cap.rect[2]+cap.size &&
          cand.rect[1]>tail.rect[1]+cap.size*.55 && cand.rect[1]-tail.rect[3]<cap.size*.65 &&
          group.some(l=>creditRE.test(l.text)) && /[a-z]{3}/.test(cand.text) &&
          !lines.some(o=>o!==cand && o.rect[0]<cap.rect[2] && o.rect[2]>cap.rect[0] &&
            Math.abs(o.rect[1]+o.rect[3]-cand.rect[1]-cand.rect[3])<cap.size*.85);
        if (!wrapped && Math.abs(cand.rect[0] - cap.rect[0]) > cap.size * 2.5) continue;
        if (cand.ruledCell) break;
        if (Math.abs(cand.size - cap.size) > cap.size * 0.18) continue;
        const candPlain = FulltextText.plain(cand.text).trim();
        if (/^(?:table|fig(?:ure)?\.?|scheme|plate)\s*S?\d+[.:|]?(?:\s|$)/i.test(candPlain)) break;
        const sameRowPeers = sortedByY.filter(o => o !== cand &&
          Math.abs((o.rect[1] + o.rect[3]) / 2 - (cand.rect[1] + cand.rect[3]) / 2) <= cand.size * 0.43);
        if (!wrapped && sameRowPeers.some(o => o.rect[0] > cand.rect[2] + cap.size * 1.4 && o.rect[2] < width * 0.95 &&
            (o.rect[2] - o.rect[0]) < width * 0.35 && (cand.rect[2] - cand.rect[0]) < width * 0.35)) break;
        group.push(cand);
        captionLines.add(cand);
        tail = cand;
        if (/[.。]$/.test(candPlain) && cand.paragraphEnd) break;
      }
      captionMap.set(cap, group);
    }
    for (const line of [...lines].sort((a,b) => a.rect[1] - b.rect[1])) {
      const [x, y, right, bottom] = line.rect;
      if (right - x > width * 0.42 || paragraphTail(line,lines,width,captionLines) || /^(?:table|fig(?:ure)?\.?)\s*[\dIVX]/i.test(line.text)) continue;
      const center = (y + bottom) / 2;
      let row = rows.at(-1);
      if (!row || Math.abs(center - row.center) > line.size * 0.43) {
        row = { center, entries: [] };
        rows.push(row);
      }
      row.entries.push(line);
    }
    const eqNumCellRE = /^\(\d+[a-z]?\)$/i;
    // An interleaved equation can masquerade as a row of numbers.
    // Identify the tag before using repeated x positions as table
    // evidence, also for a second row containing just the subscripts.
    const markedMath=new Set();
    if (lines.some(l=>/^\(\s*(?:[·.]|[A-Z][·.-]\d+)?\s*\)$/.test(l.text))) {
      const tags=FulltextText.displayTags(lines,width,l=>l.ruledCell || l.identifier || l.ai?.role==="table");
      for(const tag of tags){
        const em=tag.size,[x,y,,b]=tag.rect;
        const same=l=>Math.abs(l.rect[1]+l.rect[3]-y-b)<em*1.35 && l.rect[2]<x &&
          x-l.rect[0]<width*.7 && !l.ruledCell && !l.identifier && l.ai?.role!=="table";
        const anchor=lines.find(l=>same(l) && /[=≡≤≥≈]/.test(l.text) &&
          (l.equation || l.mathFontRatio>.25) && !/[a-z]{4}/.test(l.text));
        if(!anchor)continue;
        tag.lines.forEach(l=>markedMath.add(l));
        for(const l of lines)if(same(l) && l.rect[2]>=anchor.rect[0]-em*7 &&
          l.rect[0]<=anchor.rect[2]+em*7)markedMath.add(l);
      }
    }
    const mergeRowSpans = (entries, gapMin) => {
      const sorted = entries
        .filter(l => !eqNumCellRE.test(FulltextText.plain(l.text).trim()))
        .sort((a, b) => a.rect[0] - b.rect[0]);
      const spans = [];
      for (const l of sorted) {
        const last = spans.at(-1);
        if (last && l.rect[0] - last.rect[2] < gapMin) {
          last.rect = union(last.rect, l.rect);
          last.text += " " + l.text;
        } else {
          spans.push({ rect: [...l.rect], text: l.text });
        }
      }
      return spans;
    };
    const isDisplayMathRow = entries => {
      if(entries.some(l=>markedMath.has(l)))return true;
      const txt = entries.map(l => FulltextText.plain(l.text).trim()).join(" ");
      return /[√∑∫∏⎛⎝⎞⎠⎡⎣⎤⎦∣⃒\u0305]|\b(?:sin|cos|tan|sinh|cosh|tanh|ln|log|exp)\b/u.test(txt) ||
        entries.some(l => eqNumCellRE.test(FulltextText.plain(l.text).trim()) && l.rect[0] > width * 0.38);
    };
    for (const [i, row] of rows.entries()) {
      if (row.entries.length < 3 || isDisplayMathRow(row.entries)) continue;
      const size = median(row.entries.map(l => l.size));
      const rowSpans = mergeRowSpans(row.entries, size * 1.25).filter(s => s.rect[2] - s.rect[0] < width * 0.19);
      if (rowSpans.length < 3 || !rowSpans.some(s => /\d/.test(s.text))) continue;
      const candidates = row.entries.filter(l => l.rect[2] - l.rect[0] < width * 0.19 && !eqNumCellRE.test(FulltextText.plain(l.text).trim()));
      if (candidates.length < 3 || !candidates.some(l => /\d/.test(l.text))) continue;
      const neighbor = rows.slice(Math.max(0, i - 2), i + 3).find(other => other !== row &&
        !isDisplayMathRow(other.entries) &&
        Math.abs(other.center - row.center) <= size * 2.7 &&
        mergeRowSpans(other.entries, size * 1.25).filter(s => s.rect[2] - s.rect[0] < width * 0.19).length >= 3 &&
        rowSpans.filter(s => other.entries.some(m => Math.abs(m.rect[0] - s.rect[0]) < size * 1.7 ||
          Math.abs(m.rect[2] - s.rect[2]) < size * 1.7)).length >= 2);
      if (!neighbor) continue;
      const aligned = candidates.filter(l => neighbor.entries.some(m => Math.abs(m.rect[0] - l.rect[0]) < size * 1.7 ||
        Math.abs(m.rect[2] - l.rect[2]) < size * 1.7));
      if (aligned.length < 3 || !aligned.some(l => /\d/.test(l.text))) continue;
      const left = Math.min(...aligned.map(l => l.rect[0])) - size * 2;
      const right = Math.max(...aligned.map(l => l.rect[2])) + size * 2;
      for (const other of rows) {
        if (isDisplayMathRow(other.entries)) continue;
        const distance = row.center - other.center;
        if (distance < -size * 1.65 || distance > size * 4.8) continue;
        for (const l of other.entries) {
          const lPlain = FulltextText.plain(l.text).trim();
          if (captionLines.has(l) || /[:：]$/.test(lPlain) || l.rect[0] < left || l.rect[2] > right || l.size > size * 1.18) continue;
          const nearCol = aligned.some(c => Math.abs(c.rect[0] - l.rect[0]) < size * 2 || Math.abs(c.rect[2] - l.rect[2]) < size * 2);
          if (!nearCol && !aligned.some(c => Math.max(c.rect[0] - l.rect[2], l.rect[0] - c.rect[2]) < width * 0.12)) continue;
          if (other.entries.length >= 3 && (l.rect[2] - l.rect[0] < width * 0.2 ||
                /\b(?:Ref[s]?\.|GHz|[A-Za-z]+%)\s*$/i.test(l.text)) ||
              (l.text.match(/\d+/g) || []).length >= 3 && !/[a-z]{5}/.test(l.text) ||
              (distance > 0 && l.rect[2] - l.rect[0] < width * 0.15 && (l.text.match(/[a-z]{4,}/g) || []).length < 2 &&
                candidates.some(c => Math.abs(c.rect[0] - l.rect[0]) < size * 2 || Math.abs(c.rect[2] - l.rect[2]) < size * 2))) {
            cells.add(l);
          }
        }
      }
    }
    // Also protect Table N-anchored multi-column comparison tables whose cells are text rather than numbers.
    for (const caption of lines) {
      const label = FulltextText.plain(caption.text).trim();
      if (!/^table\s*(?:S?\d+|[IVX]+)\b/i.test(label) ||
          /^table\s*\d+\s+(?:shows?|lists?|presents?|summarizes?|provides?|compares?|gives?|illustrates?|reports?|contains?|and|in)\b/i.test(label)) continue;
      const captionGroup = captionMap.get(caption) || [caption];
      const captionBottom = Math.max(...captionGroup.map(l => l.rect[3]));
      const capLeft = Math.min(...captionGroup.map(l => l.rect[0]));
      const capRight = Math.max(...captionGroup.map(l => l.rect[2]));
      const band = [];
      let prevBottom = captionBottom;
      const baseSize = caption.size;
      // A two-column article also has repeated left edges. Bound the table
      // by a nearby detected grid, or by the transition back to prose when
      // reading native text without a model. A caption alone is not a grid.
      const grid = regions?.find(r => r.role === "table" && r.score >= .6 &&
        r.rect[1] <= prevBottom + baseSize * 5 && r.rect[1] >= caption.rect[1] - baseSize * 2 &&
        r.rect[3] > prevBottom + baseSize * 3 &&
        Math.min(r.rect[2], capRight) - Math.max(r.rect[0], capLeft) > baseSize * 3);
      const prose = l => (l.rect[2] - l.rect[0]) > width * .27 &&
        (FulltextText.plain(l.text).match(/\p{L}{2,}/gu) || []).length >= 5;
      const heading = l => (l.bold || l.size > baseSize * 1.12) &&
        /^(?:\d+(?:\.\d+)*\.?\s+\p{Lu}|[IVX]+\.\s+\p{Lu}|(?:[Rr]esults|[Dd]iscussion|[Cc]onclusions?|[Rr]eferences|[Aa]cknowledg[e]?ments?)\b)/u.test(FulltextText.plain(l.text).trim());
      let tableLeft = 0, tableRight = width;
      if (grid) {
        tableLeft = grid.rect[0] - baseSize * 1.5;
        tableRight = grid.rect[2] + baseSize * 1.5;
      } else if (capRight < width * 0.54) {
        const fullWidthGrid = rows.some(r => r.center > captionBottom && r.center - captionBottom <= baseSize * 5 &&
          r.entries.some(e => e.rect[2] < width * 0.52) &&
          r.entries.some(e => e.rect[0] > width * 0.52 && !prose(e)));
        if (!fullWidthGrid) tableRight = width * 0.54;
      } else if (capLeft > width * 0.44) {
        tableLeft = width * 0.44;
      }
      let gridRows = 0, startedTable = false;
      for (const r of rows) {
        if (r.center <= captionBottom) continue;
        if (r.center - prevBottom > baseSize * 5.5 || grid && r.center > grid.rect[3] + baseSize * .6) break;
        const scoped = r.entries.filter(l => !captionLines.has(l) && l.rect[0] >= tableLeft && l.rect[2] <= tableRight);
        if (!scoped.length) continue;
        const sorted = [...scoped].sort((a, b) => a.rect[0] - b.rect[0]);
        const gap = Math.min(...sorted.map(l => l.rect[1])) - prevBottom;
        // A small italic subsection can be the first short line below
        // a full-width table. Require a new paragraph aligned under it;
        // a decimal, a row name or a unit alone cannot end the grid.
        if(startedTable && gap>baseSize && sorted.length<=2 && sorted.some(l=>
          !l.ruledCell && !l.identifier && /^\d{1,2}(?:\.\d{1,2}){1,4}\.\s+\p{Lu}[\p{L} -]{4,75}$/u.test(l.text) &&
          sortedByY.some(v=>v.rect[1]>l.rect[3] && v.rect[1]<l.rect[3]+l.size*2.3 &&
            Math.abs(v.size-l.size)<l.size*.1 && Math.abs(v.rect[0]-l.rect[0])<l.size*2.4 &&
            v.rect[2]>l.rect[2]+l.size*4 && !v.identifier && !v.ruledCell && prose(v))))break;
        // The grid pass above intentionally skips lines wider than 42%
        // of the sheet. In a two-column journal the first prose line
        // after a grid can exceed that threshold by a single point.
        // Do not let its short continuation re-enter the table.
        if (!grid && startedTable && gap>baseSize*1.3 && sortedByY.some(u=>
            u.rect[1]>prevBottom+baseSize*1.3 && u.rect[3]<r.center &&
            u.rect[0]>=tableLeft && u.rect[2]<=tableRight &&
            u.rect[2]-u.rect[0]>width*.42 && !u.identifier && !u.equation &&
            !captionLines.has(u) && prose(u) && !/[.!?:]$/.test(u.text.trim()) &&
            sorted.some(v=>/^[a-z]/.test(v.text) && Math.abs(u.rect[0]-v.rect[0])<u.size*.65 &&
              Math.abs(u.size-v.size)<u.size*.08 && v.rect[1]-u.rect[3]<u.size*.84))) break;
        if (sorted.length <= 2 && (sorted.some(heading) || (sorted.some(prose) &&
            (gap > baseSize * 1.3 || gridRows >= 3 && sorted.some(l => l.size > baseSize * 1.08))))) break;
        if (sorted.length < 2) {
          if (/^(?:fig(?:ure)?|table)\s*\d+/i.test(sorted[0].text)) break;
          if (!startedTable) {
            // A wrapped heading (e.g. Temperature / Range) starts above
            // the baseline of its single-line peers. Keep the first line
            // pending until the multi-row grid below is confirmed. This
            // also protects merged headings spanning two adjacent cells.
            const first=sorted[0];
            const header = first.bold && !prose(first) && gap <= baseSize*3 &&
              rows.some(peer => peer.center > r.center && peer.center-r.center <= baseSize*1.35 &&
                peer.entries.filter(l => l.bold && !captionLines.has(l) &&
                  l.rect[0]>=tableLeft && l.rect[2]<=tableRight).length>=3);
            if (header) band.push({entries:scoped});
            else if (gap > baseSize * 1.5) break;
            prevBottom = Math.max(prevBottom, ...sorted.map(e => e.rect[3]));
            continue;
          }
          band.push({ entries: scoped });
          prevBottom = Math.max(prevBottom, ...sorted.map(e => e.rect[3]));
          continue;
        }
        const multiCol = sorted.every(e => e.rect[2] - e.rect[0] < width * 0.48) &&
          sorted.some((e, k) => k > 0 && e.rect[0] - sorted[k - 1].rect[2] >= baseSize * 1.4);
        if (!multiCol) break;
        startedTable = true;
        if (sorted.length >= 3 || sorted.some(e => e.rect[2] - e.rect[0] < width * .23)) gridRows++;
        band.push({ entries: scoped });
        prevBottom = Math.max(prevBottom, ...sorted.map(e => e.rect[3]));
      }
      const multiRows = band.filter(r => r.entries.length >= 2);
      // A composition table can consist of a header and only one
      // data row. Some publishers encode most numbers in one text run.
      const singleSample=multiRows.length===2 && multiRows[0].entries.length>=3 &&
        multiRows[1].entries.some(l=>(l.text.match(/\d+\.\d+/g)||[]).length>=3);
      if (singleSample || multiRows.length >= 3 && (grid || gridRows >= 2)) {
        for (const r of band) {
          for (const l of r.entries) cells.add(l);
        }
      }
      // A merged header may precede several independently aligned rows.
      // Accept it only when the grid below supplies the column evidence.
      for(const l of lines) {
        const [left,top,right]=l.rect;
        if(top<=captionBottom || top-captionBottom>baseSize*3 || left<tableLeft || right>tableRight ||
           captionLines.has(l) || /[.?!]$/.test(l.text) || !/\([^\n()]{1,28}\)|\b(?:thickness|temperature|strain)\b/i.test(l.text)) continue;
        const row=rows.find(r=>r.center>l.rect[3] && r.center-l.rect[3]<baseSize*2.9 &&
          r.entries.filter(e=>e.rect[0]>=tableLeft && e.rect[2]<=tableRight &&
            (cells.has(e)||/^\s*[−-]?\d/.test(e.text))).length>=3);
        if(row)cells.add(l);
      }
    }
    // Table notes with several frequency bands, in a single text object.
    for(const l of lines)if(/^\s*\([A-Za-z]{1,3}\s*:/.test(l.text) &&
      (l.text.match(/\b(?:GHz|MHz|kHz)\b/g)||[]).length>=2 &&
      lines.some(t=>/^table\s+(?:[IVX]+|\d+)\b/i.test(t.text) &&
        t.rect[1]<l.rect[1] && l.rect[1]-t.rect[1]<l.size*24))cells.add(l);
    // A grid may contain long sentences or schematics, with no numeric
    // alignment. Respect its bounds, but leave the caption translatable.
    for (const grid of regions||[]) {
      if (grid.role!=="table" || !(grid.score>=.38)) continue;
      const [l,t,r,b]=grid.rect;
      for (const line of lines) {
        const [x,y,right,bottom]=line.rect;
        if (captionLines.has(line) || (y+bottom)/2<t || (y+bottom)/2>b ||
            x<l-line.size || right>r+line.size) continue;
        // A segmented model grid can stop after the first section.
        // A weaker enclosing box may corroborate an already verified
        // native header, but must never turn new prose into a cell.
        if (grid.score<.65 && !(line.tableCell && !line.ocr && (line.bold || line.printBold) &&
            right-x<width*.4 && !/[.?!]$/.test(line.text.trim()))) continue;
        cells.add(line);
      }
    }
    // A whole row may be emitted as one prose run, including a text-only
    // header. Require three real column starts, each independently
    // repeated at two other baselines inside this captioned table. The
    // native check also works when the region detector returns only a
    // table, with no paragraph region to trigger another grouping pass.
    if(cells.size>=6 && captionMap.size)for(const l of lines){
      const em=l.size;
      if(cells.has(l) || captionLines.has(l) || l.ruledCaption || l.identifier ||
          l.rotation || l.ocr || l.frameEquation || l.equation || !l.glyphBoxes?.length ||
          !(em>0 && l.rect[2]-l.rect[0]>em*10) || !/[a-z]{3}/i.test(l.text))continue;
      const g=l.glyphBoxes,starts=[g[0][1]];
      for(let j=1;j<g.length;j++)if(g[j][1]-g[j-1][3]>.68*em)starts.push(g[j][1]);
      if(starts.length<3 || starts.length>18 ||
          starts.some((x,j)=>j>0 && x-starts[j-1]<em*2))continue;
      const caption=[...captionMap.keys()].filter(c=>/^table\s*(?:S?\d+|[IVX]+)\b/i.test(c.text) &&
        c.rect[1]<l.rect[1] && Math.abs(c.rect[0]-starts[0])<em*2 &&
        Math.abs(c.size-em)<em*.28).sort((a,b)=>b.rect[1]-a.rect[1])[0];
      if(!caption)continue;
      const anchors=[...cells].filter(c=>!c.ocr && !c.rotation && !c.identifier && !c.frameEquation &&
        !captionLines.has(c) && c.rect[1]>caption.rect[1] && Math.abs(c.size-em)<em*.18 &&
        Math.abs(c.rect[1]-l.rect[1])<em*34 && Math.abs(c.rect[1]-l.rect[1])>em*.6);
      const stable=starts.every(x=>{
        const points=anchors.filter(c=>Math.abs(c.rect[0]-x)<em*.2);
        return points.length>=2 && points.some(c=>Math.abs(c.rect[1]-points[0].rect[1])>.75*em);
      });
      if(stable && anchors.some(c=>Math.abs(c.rect[1]-l.rect[1])<em*5))cells.add(l);
    }
    // Survive a second grouping pass after local recognition. The native
    // border information need not be retained in the per-page OCR result.
    for(const l of lines){
      if(l.ruledCell)cells.add(l);
      else if(l.ruledCaption)cells.delete(l);
    }
    tableNotes(lines,cells,width);
    return cells;
  }

  // An inline formula may mix PDF text, outlines and delayed scripts. Never
  // reassemble an operator from a gap. Keep the entire atom on the original
  // layer and send the prose on either side to the translator.
  function inlineBoundaries(lines, cells, references) {
    const out=[];
    const common=(a,b)=>b && !b.identifier && !b.ocr && !cells.has(b) && !references.has(b) &&
      Math.abs(a.rect[1]-b.rect[1])<a.size*.52;
    const cut=(l,n,tail,text,keep)=>{
      const boxes=tail?l.glyphBoxes.slice(-n):l.glyphBoxes.slice(0,n);
      const rect=boxes.map(g=>g.slice(1)).reduce(union);
      return {...l,text,rect,glyphBoxes:boxes,equation:keep,identifier:keep,
        ruleRects:[],bitmapRects:[],noExpand:!keep,inlineKept:keep};
    };
    for(let i=0;i<lines.length;i++){
      const a=lines[i], b=lines[i+1], g=a.glyphBoxes;
      if (!g?.length || a.identifier || a.ocr || a.nomenclatureDef || cells.has(a) || references.has(a)) {out.push(a);continue;}
      const n=t=>Array.from(FulltextText.plain(t).replace(/\s+/g,"")).length;
      // A hyphenated word can end beside a large built-up expression.
      // Select the prose prefix by its printed glyphs (including fi/fl)
      // and leave all radicals, bars and subscripts on the original page.
      const prev=lines[i-1];
      const prefix=a.text.match(/^([a-z]{2,}\s+[α-ωΑ-Ω])\s+(\([α-ωΑ-Ω]\s*=.*[√\u0305].*)$/u);
      if(prefix && prev && /[a-z]{3,}[-‐]$/.test(prev.text) && !prev.equation && !prev.identifier &&
          Math.abs(a.rect[0]-prev.rect[0])<a.size && Math.abs(prev.size-a.size)<a.size*.12){
        const j=g.findIndex(v=>v[0]==="(");
        if(j>1 && g.slice(0,j).map(v=>v[0]).join("")===prefix[1].replace(/\s/g,"") &&
           g[j][1]-g[j-1][3]>.18*a.size && Math.abs(g[0][2]-prev.rect[3])<a.size*1.5){
          const prose=cut(a,j,false,prefix[1],false);
          prose.proseTail=true;prose.endOfWord=true;prose.paragraphEnd=true;
          out.push(prose,cut(a,g.length-j,true,prefix[2],true));
          continue;
        }
      }
      // A built-up radical can be drawn as paths between two text runs.
      // The equation fragment may then end at "=" (sometimes lowered
      // by the symbol font). Translate the introductory word separately
      // without repainting any part of the mathematical expression.
      if(common(a,b) && /^where\s+[\p{L}][\p{L}\d′″]*\s*=$/iu.test(FulltextText.plain(a.text)) &&
         /^(?:is|are|denotes?|represents?|stands?\s+for)\b/i.test(b.text) &&
         b.rect[0]-a.rect[2]>a.size*.55 && b.rect[0]-a.rect[2]<a.size*16 &&
         g.length>6 && g.length===n(a.text) && g.slice(0,5).map(v=>v[0]).join("").toLowerCase()==="where" &&
         g[5][1]-g[4][3]>a.size*.16){
        out.push(cut(a,5,false,a.text.slice(0,5),false),
          cut(a,g.length-5,true,a.text.replace(/^where\s+/i,""),true));
        continue;
      }
      const relation=a.text.match(/^where\s+(.{4,}\s*=\s*[^.]*?\.)\s+([A-Z][a-z].*)$/iu);
      if(relation && /<\/sub>\s+[A-Z].*<su[bp]>/.test(relation[1]) &&
         n(a.text)===g.length && n(relation[1])+n(relation[2])+5===g.length) {
        // With separate vector minus signs the extracted expression is
        // incomplete. Keep all of it, including the printed operators.
        const inner=g.slice(5,5+n(relation[1]));
        out.push(cut(a,5,false,a.text.slice(0,5),false),
          {...cut(a,5,true,relation[1],true),glyphBoxes:inner,rect:inner.map(g=>g.slice(1)).reduce(union)},
          cut(a,n(relation[2]),true,relation[2],false));
        out.at(-1).runIn=true;
        continue;
      }
      // A terminal scientific quantity whose exponent was extracted as a
      // second line in the same baseline band.
      const qty=a.text.match(/^(.{12,}?\s)(\d+(?:\.\d+)?\s*[×x]\s*10\s+[A-Za-zµμ][A-Za-zµμ\s/]*?)$/u);
      if(qty && common(a,b) && b.size<a.size*.88 && /^\d+$/.test(b.text) &&
          b.rect[0]>a.rect[0] && b.rect[2]<a.rect[2] && n(a.text)===g.length) {
        out.push(cut(a,n(qty[1]),false,qty[1].trim(),false),cut(a,n(qty[2]),true,qty[2],true));
        continue;
      }
      if(common(a,b) && /^where\s+[\p{L}]/iu.test(a.text) && /<su[bp]>/.test(a.text)) {
        let end=i+1;
        while(end+1<lines.length && end-i<12 && common(a,lines[end+1]) &&
              lines[end+1].rect[0]-lines[end].rect[2]<a.size*1.4 && lines[end+1].rect[0]>lines[end].rect[0]) end++;
        const z=lines[end],tail=z.text.match(/^(.+?\.)\s+([A-Z][a-z]*\s+[a-z].*)$/);
        if(tail && end>i+1 && z.glyphBoxes && n(z.text)===z.glyphBoxes.length && n(a.text)===g.length &&
           lines.slice(i,end+1).some(l=>l.text.includes("="))) {
          out.push(cut(a,5,false,"where",false),cut(a,g.length-5,true,a.text.replace(/^where\s+/i,""),true),
            ...lines.slice(i+1,end).map(l=>({...l,identifier:true,inlineKept:true})),
            cut(z,n(tail[1]),false,tail[1],true),cut(z,n(tail[2]),true,tail[2],false));
          out.at(-1).runIn=true;
          i=end;continue;
        }
      }
      if(common(a,b) && /[a-z]{3,}\s+[α-ω]$/u.test(a.text) && b.glyphBoxes?.length &&
         b.rect[0]-a.rect[2]>a.size*.75 && b.rect[0]-a.rect[2]<a.size*5 &&
         n(a.text)===g.length && n(b.text)===b.glyphBoxes.length) {
        const m=b.text.match(/^(\/[α-ω]\s*[,)]?)\s+([a-z]{3,}.*)/u);
        if(m){
          out.push(cut(a,g.length-1,false,a.text.slice(0,-1).trim(),false),cut(a,1,true,a.text.at(-1),true),
            cut(b,n(m[1]),false,m[1],true),cut(b,n(m[2]),true,m[2],false));
          i++;continue;
        }
      }
      out.push(a);
    }
    return out;
  }

  // Very short justified captions may come back as a row of "cells".
  // Keep the source glyph boxes intact. Require regular word spacing,
  // a hanging continuation and a credit in this column before joining.
  function captionFragments(lines,i,width,cells,refs) {
    const first=lines[i],em=first.size,[x,y]=first.rect;
    if(em>10.5 || !/^\d{1,3} \p{Lu}\p{Ll}{3,}/u.test(first.text) ||
       first.identifier || first.equation || cells.has(first) || refs.has(first))return null;
    const parts=[first];
    let space=0;
    for(let k=i+1;k<Math.min(lines.length,i+8);k++){
      const l=lines[k];
      if(Math.abs(l.rect[1]-y)>.2*em)break;
      const gap=l.rect[0]-parts.at(-1).rect[2];
      if(gap<em*.8 || gap>em*4 || (space && Math.abs(gap-space)>em*.4) ||
         l.rect[2]-x>width*.49 || Math.abs(l.size-em)>em*.08 || cells.has(l) || refs.has(l) ||
         l.identifier || l.equation || !/^[\p{L}–-]+$/u.test(l.text))return null;
      space=gap;
      parts.push(l);
    }
    if(parts.length<3 || !parts.some(l=>/^(?:of|in|and|at|for|with|on)$/.test(l.text)))return null;
    const right=parts.at(-1).rect[2],start=i+parts.length,left=lines[start]?.rect[0];
    if(!(left>x+em*.8 && left<x+em*3.3))return null;
    for(let k=start;k<Math.min(start+4,lines.length);k++){
      const l=lines[k],prev=parts.at(-1);
      if(Math.abs(l.size-em)>em*.08 || Math.abs(l.rect[0]-left)>em*.5 ||
         l.rect[1]<prev.rect[1]+em*.55 || l.rect[1]>prev.rect[3]+em*.8 ||
         l.rect[2]>right+em || (k===start && l.rect[2]<right-em) ||
         cells.has(l) || refs.has(l) || l.identifier || l.equation)return null;
      parts.push(l);
      if(creditRE.test(l.text))return parts;
      if(l.paragraphEnd)break;
    }
    return null;
  }

  // An electron is not an element. For a half reaction, accept it as a
  // separate term exactly once, verify every chemical species, and require
  // an element common to both sides. Do not infer charges or balance it.
  function electronTransfer(expr) {
    const sides=expr.replace(/\s/g,"").split(/[→⇌↔]/u);
    if(sides.length!==2 || !/<sup>\d{0,2}[+−-]<\/sup>/u.test(expr))return false;
    const atoms=[new Set(),new Set()];
    let electrons=0;
    for(const [i,side] of sides.entries())for(const term of side.split(/\+(?!<\/sup>)/u)){
      if(/^\d{0,3}e(?:<sup>[−-]<\/sup>)?$/u.test(term)){electrons++;continue;}
      const species=term.replace(/\((?:aq|s|l|g)\)$/,"").replace(/<sup>\d{0,2}[+−-]<\/sup>$/u,"")
        .replace(/<sub>(\d{1,3})<\/sub>/g,"$1");
      if(!/^\d{0,3}(?:[A-Z][a-z]?\d{0,3})+$/.test(species))return false;
      for(const atom of species.match(/[A-Z][a-z]?/g)) {
        if(!FulltextText.isElementSymbol(atom))return false;
        atoms[i].add(atom);
      }
    }
    return electrons===1 && Array.from(atoms[0]).some(v=>atoms[1].has(v));
  }

  // A two-word label and its final stop may resemble prose. Require a
  // separate, aligned equation number and a complete chemical expression.
  // This is only for grouping. Leave the label and its glyphs unmodified.
  function numberedReaction(line,number) {
    const em=line.size;
    if(!line.glyphBoxes?.length || line.ocr || line.rotation || line.identifier || line.tableCell ||
        (number.lines || [number]).some(l=>l.ocr || l.rotation || !l.glyphBoxes?.length) ||
        !(em>0) || number.rect[0]-line.rect[2]<.35*em ||
        Math.abs(line.rect[1]+line.rect[3]-number.rect[1]-number.rect[3])>1.5*em)return false;
    const label=line.text.match(/^\s*[A-Za-z]{2,18}(?:[ -][A-Za-z]{2,18})?\s*[:：]\s*([^:：\n]{1,380})\.\s*$/u);
    if(!label || !/[→⇌↔]/u.test(label[1]))return false;
    const expr=FulltextText.explicitIndices(label[1].trim());
    if(!FulltextText.isChemicalReaction(expr) && !electronTransfer(expr))return false;
    const parts=FulltextText.formulaParts(expr);
    return parts.length===1 && !!parts[0].math;
  }

  // At a column or page boundary the first paragraph may be a continuation
  // with no visible list marker. A numbered outdent followed by an equally
  // indented body and the next consecutive marker is independent evidence
  // of a list, even when the layout detector supplies no paragraph box.
  function numberedOutdent(lines,i,cells,references) {
    const row=lines[i],last=lines[i-1],size=row.size,x=row.rect[0];
    const prefix=/^([1-9]\d?)\.\s+(?=[A-Z])/u;
    const num=prefix.exec(FulltextText.plain(row.text).trim());
    if(!num || !last || !(size>0) || last.rect[0]-x<.6*size || last.rect[0]-x>3*size)return false;
    const eligible=l=>!l.identifier && !l.equation && !cells.has(l) && !references.has(l) &&
      Math.abs(l.size-size)<=.15*size;
    if(!eligible(last) || !eligible(row))return false;
    const prose=l=>(l.text.match(/[A-Za-z]{3,}/gu)||[]).length>=2;
    if(!prose(row))return false;
    for(let j=i+1;j<lines.length && j<=i+18;j++){
      const line=lines[j],prev=lines[j-1],offset=line.rect[0]-x;
      if(!eligible(line) || line.rect[1]<prev.rect[1]+size*.45 || line.rect[1]>prev.rect[3]+size*1.4)return false;
      const next=prefix.exec(FulltextText.plain(line.text).trim());
      if(next)return j>i+1 && Number(next[1])===Number(num[1])+1 && Math.abs(offset)<.45*size && prose(line);
      if(Math.abs(line.rect[0]-last.rect[0])>.42*size)return false;
    }
    return false;
  }

  function groupsForPage(lines, width, height, references, regions, sideways=false, ink) {
    const cells = tableCells(lines, width, regions);
    if(!sideways)FulltextReading.symbolTable(lines,regions,cells,references,ink?.marks);
    if(sideways)FulltextReading.sidewaysKeys(lines,cells);
    // Stacked scripts can form several aligned "columns". Only a verified
    // frame AND tag can overrule that heuristic. A ruled or detected table,
    // a bibliography and a symbol catalogue always retain ownership.
    for(const l of cells)if(l.frameEquation && !l.ruledCell && !l.nomenclature &&
        !l.identifier && !references.has(l) && l.ai?.role!=="table" &&
        !regions?.some(r=>r.role==="table" && r.rect && r.rect[0]<l.rect[2] &&
          r.rect[1]<l.rect[3] && r.rect[2]>l.rect[0] && r.rect[3]>l.rect[1]))cells.delete(l);
    for (const line of lines) line.tableCell = cells.has(line);
    FulltextReading.joinStacks(lines,cells,references);
    const manuscript=!sideways && FulltextParagraphs.manuscript(lines,width,cells,references,regions,ink?.rules);
    if(manuscript)FulltextReading.manuscriptRows(lines,manuscript);
    lines=inlineBoundaries(FulltextReading.inlineRows(lines,cells,references),cells,references);
    const equationNumbers = FulltextText.displayTags(lines,width,
      l=>cells.has(l) || references.has(l) || l.identifier || l.nomenclatureDef).map(number=>{
        for(const l of number.lines)l.equation=true;
        return number.lines.length===1 ? number.lines[0] : number;
      });
    const twoColProse = lines.some(l => !l.equation && !l.identifier && l.rect[2] <= width * 0.52 && l.rect[2] - l.rect[0] >= width * 0.18) &&
      lines.some(l => !l.equation && !l.identifier && l.rect[0] >= width * 0.48 && l.rect[2] - l.rect[0] >= width * 0.18);
    const maxEqSpan = twoColProse ? width * 0.54 : width * 0.92;
    FulltextReading.protectSplitDisplays(lines,cells,references,equationNumbers);
    for (const line of lines) {
      if (!FulltextText.isMathFunction(line.text)) continue;
      line.equation = equationNumbers.some(number => Math.abs(number.rect[1] - line.rect[1]) < line.size * 2.5 &&
        number.rect[0] - line.rect[2] > line.size * 3 && number.rect[0] - line.rect[2] < maxEqSpan);
    }
    // Protect multi-line display equation bands (numerators, denominators, radicals, subscripts)
    // aligned with each equation number.
    const nonMathWords = pt => (pt.replace(/\b(?:arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|lg|ln|exp|lim|max|min|det|abs)\b/gi, " ")
      .match(/[A-Za-z]{3,}/g) || []).length;
    const proseEnds=new Set(equationNumbers.length ? lines.filter(l=>
      !l.mathExtOnly && !(l.mathFontRatio>=.25) && !/[=≤≥→⇌↔√∫∑]|<su[bp]>/u.test(l.text) &&
      paragraphTail(l,lines,width,cells)) : []);
    for (const eqNum of equationNumbers) {
      const colMin = twoColProse && eqNum.rect[0] >= width * 0.55 ? width * 0.48 : 0;
      const isEqFragment = l => {
        const pt = FulltextText.plain(l.text).trim();
        const nw = nonMathWords(pt);
        if (cells.has(l) || references.has(l) || proseEnds.has(l) || l.proseTail || /\b(?:follows|where|equations?|following)\b/i.test(pt) ||
            /^(?:therefore|accordingly|consequently|hence|thus|similarly|finally|then)\s*[,，:]?$/i.test(pt)) return false;
        if (/\[\d+(?:[\s,–—−-]+\d+)*\]\s*\.?$/.test(pt))return false;
        if (nw >= 2 && /\.\s*$/.test(pt) && !/[=≈≃≠≤≥∝]/.test(pt))return numberedReaction(l,eqNum);
        if (l.equation || l.mathExtOnly || l.mathFontRatio >= 0.25) return true;
        if (/[≜⇌→]/.test(pt) && /\([sgl]\)/.test(pt) &&
            /<sub>/.test(l.text) && !/[a-z]{4}/.test(pt))return true;
        if (/[:：]$/.test(pt)) return false;
        if (/\b(?:equation|equations|following|where|given|expressed|written|defined|calculated|obtained|shown|below|above|using|from|with|into|then|here|thus|matching|absorber)\b/i.test(pt)) return false;
        return nw <= 1 || (nw < 3 && /[=≈≃≠≤≥±×+−*/∕√∑∫∏α-ωΑ-Ω]|<su[bp]>/u.test(l.text));
      };
      const bandLines = lines.filter(l => l !== eqNum && l.rect[2] < eqNum.rect[0] && l.rect[0] >= colMin &&
        eqNum.rect[0] - l.rect[0] < maxEqSpan &&
        l.rect[3] >= eqNum.rect[1] - eqNum.size * 1.2 && l.rect[1] <= eqNum.rect[3] + eqNum.size * 1.2 &&
        isEqFragment(l));
      if (!bandLines.length) continue;
      let bandTop = Math.min(...bandLines.map(l => l.rect[1]), eqNum.rect[1]);
      let bandBottom = Math.max(...bandLines.map(l => l.rect[3]), eqNum.rect[3]);
      let bandLeft = Math.min(...bandLines.map(l => l.rect[0]));
      let bandRight = Math.max(...bandLines.map(l => l.rect[2]));
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (const l of lines) {
          if (l === eqNum || l.equation || !isEqFragment(l)) continue;
          if (l.rect[2] < bandLeft - l.size * 2 || l.rect[0] > bandRight + l.size * 2) continue;
          if (l.rect[3] >= bandTop - l.size * 0.9 && l.rect[1] <= bandBottom + l.size * 0.9) {
            l.equation = true;
            bandTop = Math.min(bandTop, l.rect[1]);
            bandBottom = Math.max(bandBottom, l.rect[3]);
            bandLeft = Math.min(bandLeft, l.rect[0]);
            bandRight = Math.max(bandRight, l.rect[2]);
            expanded = true;
          }
        }
      }
      for (const l of bandLines) {
        if (isEqFragment(l)) l.equation = true;
      }
    }
    FulltextReading.resolveProse(lines,cells,references,equationNumbers);
    for(const l of lines){
      if(l.frameEquation || l.visionFormula?.physical && !cells.has(l) && !references.has(l)){
        l.equation=true;
        l.proseTail=false;
      }else if(l.inlineFlank && !cells.has(l) && !references.has(l)){
        l.equation=false;
        l.proseTail=true;
      }
    }
    for(const [i,l] of lines.entries()){
      if(!/^(?:and|or)$/i.test(l.text) || !l.equation || l.identifier || cells.has(l) || references.has(l))continue;
      const prev=lines[i-1],next=lines[i+1];
      if (equationNumbers.includes(prev) && next?.equation && /[=≈]/.test(next.text) &&
          Math.abs(l.rect[0]-next.rect[0])<l.size && l.rect[1]>prev.rect[3] &&
          next.rect[1]>l.rect[3] && next.rect[1]-l.rect[3]<l.size*2 && !l.ocr) {
        l.equation=false;l.proseTail=true;l.noExpand=true;
      }
    }
    const keywords=FulltextReading.keywordRows(lines,width,cells,references);
    const tails=FulltextReading.listContinuations(lines,cells,references);
    // A tall inline radical can reach into the previous line. Check the
    // bottom edges as well as the top edges before treating it as a shadow.
    function advancesBelow(upper, lower) {
      if (!upper || !lower.inlineStack || !lower.proseTail) return false;
      const advance = (lower.rect[3] - upper.rect[3]) / lower.size;
      return lower.rect[1] > upper.rect[1] && advance >= .76 && advance <= 1.62 &&
        Math.abs(upper.rect[0] - lower.rect[0]) < lower.size * 3.5 &&
        upper.size / lower.size > .62 && upper.size / lower.size < 1.62;
    }
    const groups = [];
    let current;
    const decimalValues=new Set();
    function isHeading(line) {
      if(line.scanHeading)return true;
      if(decimalValues.has(line))return false;
      const text = FulltextText.plain(line.text).trim();
      // A short numbered subsection followed by a much wider first
      // line has its own baseline. It is not text wrapped around a figure.
      if(/^\d{1,2}(?:\.\d{1,2}){1,4}\.\s+[A-Z][^.:;!?]{2,75}$/.test(text) &&
          !/^\d+(?:\.\d+)+\.\s+(?:[kMG]?Hz|[kM]?eV|[Kk]|[μnmc]?m|MPa|dB)\b/.test(text) &&
          !/\b(?:has|is|was|were|are|have|can|will)\b/.test(text) && !line.runIn)return true;
      return text.length < 110 && (FulltextText.isReferencesHeading(text) ||
        /^(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+)?[A-Z][A-Z\s,&–-]{3,}$/.test(text) ||
        /^(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|introduction|results(?: and discussion)?|discussion|conclusions?|experimental(?: section)?|materials and methods|acknowledg(?:e)?ments?|author information|notes|data availability)$/i.test(text));
    }
    const listMarker = /^(?:\([a-zA-Z\d]{1,3}\)|[a-zA-Z\d]{1,3}\)|[ivx]{1,5}\.(?=\s+[A-Z])|[•●▪])\s+/u;
    const dateMetaRE = /^(?:received(?:\s+in\s+revised\s+form)?|revised|accepted|published(?:\s+online)?|available\s+online)\s*(?::\s*\d|\s+\d{1,2}\s+[a-z]|\s+(?:january|february|march|april|may|june|july|august|september|october|november|december)\b)/i;
    for (let index=0;index<lines.length;index++) {
      const line=lines[index],parts=captionFragments(lines,index,width,cells,references);
      if(parts) {
        current={text:parts.map(l=>l.text).join(" "),rect:parts.map(l=>l.rect).reduce(union),lines:parts};
        groups.push(current);
        index+=parts.length-1;
        continue;
      }
      const prev = current?.lines[current.lines.length - 1];
      const [x, y, right] = line.rect;
      const size = line.size;
      // A hanging keyword list may start the last word directly under
      // the first term, several em to the right of its printed label.
      if(prev && !line.identifier && !prev.identifier && !line.equation && !prev.equation &&
        !cells.has(line) && !cells.has(prev) && !references.has(line) && !references.has(prev) &&
        /^key\s*words?\s*[:：]?\s+.{9,}[,;]$/i.test(current.text) &&
        /^[a-z][a-z-]{2,}(?: [a-z-]{2,}){0,3}[.]?$/.test(line.text) &&
        x>=prev.rect[0]+2*size && x<=prev.rect[0]+9*size && right<=prev.rect[2] &&
        y>=prev.rect[1]+size*.58 && y<=prev.rect[3]+size*.65 && Math.abs(prev.size-size)<size*.18){
        current.text+=" "+line.text;current.lines.push(line);current.rect=union(current.rect,line.rect);
        continue;
      }
      const prevPlain = prev ? FulltextText.plain(current.text).trim() : "";
      const nextPlain = FulltextText.plain(line.text).trim();
      const prevNoSup = prev ? FulltextText.plain(prev.text.replace(/<sup>[\d,\s–—−[\]-]+<\/sup>\s*$/gu, "")).trim() : "";
      const unitWrap=prev && !prev.equation && !line.equation && !references.has(prev) && !references.has(line) &&
        !cells.has(prev) && !cells.has(line) && !prev.paragraphEnd && !prev.bold && !line.bold &&
        /\b(?:wt|vol|at)\.\s*$/i.test(prevNoSup) && /^%(?:\s+\p{Ll}|[)）.,;:]|$)/u.test(nextPlain) &&
        Math.abs(x-prev.rect[0])<size*2.8 && Math.abs(prev.size-size)<size*.08 &&
        y>prev.rect[1]+size*.65 && y<prev.rect[3]+size*.68;
      const prevEndsSentence = !unitWrap && /[.!?。！？:][”"'’）)\]]*$/.test(
        prevNoSup.replace(/(?:\s*\[\d+(?:[\s,–—−-]+\d+)*\])+\s*$/u, "")
      );
      const sameLeftMargin = current ? Math.abs(x - current.rect[0]) <= size * 0.65 : false;
      // A full stop after the last decimal digit can look just like a
      // subsection number. Check the preceding operator or range,
      // and exclude leading-zero measurements in continuous prose.
      if(prev && sameLeftMargin && !prev.equation && !prevEndsSentence && !line.bold &&
         !line.printBold && line.ai?.role!=="paragraph_title" &&
         (/[=≈<>≤≥]\s*$/.test(prevPlain) || /\d(?:\.\d+)?\s+(?:to|and)\s*$/i.test(prevPlain) ||
           /^0\.\d+\./.test(nextPlain)) && /^\d+\.\d+\.\s+[A-Z]/.test(nextPlain) &&
         y>prev.rect[1] && y-prev.rect[3]<size*.7)
        decimalValues.add(line);
      // Hanging list markers often make PDF.js end the paragraph after
      // its first line, even in the middle of a hyphenated word.
      const mixture=prev && /^\(((?:[A-Z][a-z]?,\s*){1,9}[A-Z][a-z]?)\)\s+[a-z]{3}/.exec(nextPlain);
      const chemicalLead=prev && /\b(?:of|and|with|using)$/.test(prevPlain) &&
        (/^(?:[A-Z][a-z]?<sub>[^<]{1,7}<\/sub>){1,4}[A-Z]/.test(line.text) ||
         mixture && mixture[1].split(/,\s*/).every(FulltextText.isElementSymbol) ||
         /^(?:[A-Z][a-z]?){2,8}(?=\s+[a-z]{2})/.test(nextPlain) &&
         nextPlain.split(/\s/,1)[0].match(/[A-Z][a-z]?/g).every(atom=>FulltextText.isElementSymbol(atom)));
      const pairedValues=prev?.paragraphEnd && /(?:^|\s)\d+(?:\.\d+)?\s+(?:and|or|to)$/.test(prevPlain) &&
        /^\d+(?:\.\d+)?\s*(?:°C|K|[μmn]?m|[MkG]?Hz|[MG]?Pa|[km]?V|[mk]?s|%)(?=$|[\s.,;)])/.test(nextPlain);
      const numberedPoint=prev?.paragraphEnd && !prevEndsSentence && !prev.bold && !line.bold &&
        /^\d{1,2}\.\s+\p{Lu}/u.test(prevPlain) && (prevPlain.match(/[a-z]{3,}/g)||[]).length>=5 &&
        (/^[a-z]{2,}\b/.test(nextPlain) || chemicalLead || pairedValues) && x-prev.rect[0]>size*.75 &&
        (Math.abs(right-prev.rect[2])<size || pairedValues && right<=prev.rect[2]+size &&
          right-x>size*9) && y-prev.rect[3]<size*.6 && prev.rect[2]-prev.rect[0]>width*.25;
      const hanging = prev?.paragraphEnd && (listMarker.test(prevPlain) || numberedPoint) &&
        (current.lines.length === 1 ? x > prev.rect[0] && x - prev.rect[0] <= size * 3 :
          Math.abs(x - prev.rect[0]) <= size * .65) && !listMarker.test(nextPlain) &&
        (prev.dehyphenate || /^\p{Ll}/u.test(nextPlain) || chemicalLead ||
          /\b(?:to|from|of|and)$/.test(prevPlain) && /^[∼≈~±]?\d/.test(nextPlain));
      const hyphenSplit = prev?.paragraphEnd && (prev.dehyphenate || /[a-z]{2,}[-‐\u00ad]$/i.test(prevPlain)) &&
        /^[a-z]/.test(nextPlain) && Math.abs(x - prev.rect[0]) <= size * 3;
      const firstLineIndentContinue = current?.lines.length === 1 && prev && !prevEndsSentence &&
        !isHeading(prev) && !isHeading(line) && !listMarker.test(prevPlain) && !listMarker.test(nextPlain) &&
        prev.rect[0] - x >= size * 0.65 && prev.rect[0] - x <= size * 3.5 &&
        Math.abs(prev.rect[2] - right) <= size * 3.5 && (right - x >= width * 0.25) &&
        y - prev.rect[3] <= size * 0.85 && Math.abs(prev.size - size) < size * 0.1;
      const soft = tails.has(line) || FulltextReading.softBreak(current,line,lines[index+1]);
      const midSentenceContinue = prev && prev.paragraphEnd && !prevEndsSentence && (sameLeftMargin || hanging || hyphenSplit || firstLineIndentContinue) &&
        y - prev.rect[3] <= size * 0.85;
      const curCenter = (x + right) / 2;
      const prevCenter = prev ? (prev.rect[0] + prev.rect[2]) / 2 : 0;
      const sameCenter = prev && Math.abs(curCenter - prevCenter) <= Math.max(size * 1.8, width * 0.03);
      const isTitleRun = prev && !prevEndsSentence && (size >= 11 || prev.bold) && sameCenter &&
        !/^(?:abstract|keywords?|introduction|references|bibliography|table\s+\d|fig(?:ure)?\.?\s+\d)/i.test(nextPlain);
      // A section title may wrap as a short second line in the
      // original bold subset, or lead directly into a normal paragraph
      // after a hanging indent. Keep the latter's body in the same run.
      const numberedLead=prev && current.lines.length===1 && !prevEndsSentence &&
        /^\d{1,2}(?:\.\d{1,2}){1,4}\.\s+[A-Z]/.test(prevPlain) && isHeading(prev) &&
        Math.abs(prev.size-size)<size*.1 && y-prev.rect[3]<size*.7;
      const runInTail=numberedLead && !prev.paragraphEnd && prev.rect[0]-x>size*.54 &&
        prev.rect[0]-x<size*2.65 && Math.abs(right-prev.rect[2])<size &&
        (/[-‐]$/.test(prevPlain) && /^[a-z]{1,15}\.\s+/.test(nextPlain) ||
         /^\p{Lu}[\p{L}‐‑–−-]*(?:\s+\p{Lu}[\p{L}‐‑–−-]*){0,3}\.\s+/u.test(nextPlain));
      const printedTail=numberedLead && prev.printBold && line.printBold &&
        /^[A-Z][\p{L} -]{1,45}$/u.test(nextPlain) && right-x<(prev.rect[2]-prev.rect[0])*.8;
      const hangingTitle=prev && current.lines.length===1 && !prevEndsSentence && prev.paragraphEnd &&
        !references.has(prev) && !cells.has(prev) && FulltextParagraphs.hangingTitle(prev,line,lines[index+1]);
      const continuedSection=hangingTitle || runInTail || numberedLead && sameLeftMargin &&
        (printedTail || /^[a-z]{2,}/.test(nextPlain) && !/[.?!;:]$/.test(nextPlain)) &&
        (line.paragraphEnd || !lines[index+1] || lines[index+1].rect[1]-line.rect[3]>size*.85) &&
        (printedTail || prev.ai && line.ai===prev.ai || prev.italic && line.italic || prev.bold && line.bold ||
          lines[index+1] && lines[index+1].rect[1]-line.rect[3]>size*1.2);
      const headingContinue = continuedSection || prev && isHeading(prev) && isHeading(line) && current.lines.length < 2 &&
        !prevEndsSentence && !/^(?:\d+(?:\.\d+)*\.?\s|[IVX]+\.\s|abstract|references|bibliography)/i.test(nextPlain) &&
        (sameCenter || Math.abs(x - prev.rect[0]) <= Math.max(size * 3.5, (right - x) * 0.12));
      const measurementList = prev && sameLeftMargin && /[,;](?:\s+(?:and|or))?$/i.test(prevPlain) &&
        /^\d+(?:\.\d+)?\s*(?:[kMG]?Hz|dB)\s*@\s*\d/i.test(nextPlain);
      const numberedTail=prev && !prevEndsSentence && prev.paragraphEnd && size<10.5 &&
        /^\d{1,3}\s+(?:\p{Lu}\p{Ll}|[A-Z]{2,6} [a-z]|[a-d]\s+\p{L}).{12}/u.test(prevPlain) &&
        !/^\d+\s+(?:abstract|results|conclusions?|discussion|introduction|methods?)\b/i.test(prevPlain) &&
        x-prev.rect[0]>=size*.85 && x-prev.rect[0]<size*3.3 && right<prev.rect[2]+size &&
        y-prev.rect[3]<size*.8 && Math.abs(prev.size-size)<size*.08 &&
        ((/^(?:\p{Ll}|\[[a-z]{3,})/u.test(nextPlain) || /\b(?:in|of|and|for|on)$/i.test(prevPlain) && /^\p{Lu}/u.test(nextPlain)) &&
          Math.abs(right-prev.rect[2])<size ||
          (creditRE.test(nextPlain) || creditRE.test(prevPlain)) && /[a-z]{3}/.test(nextPlain) &&
          !lines.some(o=>o!==line && o.rect[0]<prev.rect[2] && o.rect[2]>prev.rect[0] &&
            Math.abs(o.rect[1]+o.rect[3]-y-line.rect[3])<size*.85));
      const captionWrap=current?.lines.length===1 && !cells.has(prev) && !cells.has(line) &&
        (line.ruledCaption || numberedTail || hangingCaption(prev,line,lines));
      // A material designation can wrap at its opening parenthesis.
      // "Fe)" there closes an element name, not a new list item.
      const elementTail=/[A-Za-z0-9]\($/.test(prevPlain) && /^([A-Z][a-z]?)\)/.exec(nextPlain);
      const inSentence=unitWrap || soft || captionWrap || prev && !prevEndsSentence && sameLeftMargin &&
        (elementTail && FulltextText.isElementSymbol(elementTail[1]) ||
          // A numbered cross-reference at a line start can resemble
          // the next conclusion. Require its noun on the preceding row.
          /\b(?:reactions?|eqs?\.?|equations?|formulas?|expressions?|relations?|figs?\.?|figures?|schemes?)$/i.test(prevPlain) &&
            /^\(\d{1,4}[a-z]?\)(?:[.,;:]|\s+(?:and|or|to|through|[a-z]{2,})\b)/.test(nextPlain) ||
          measurementList || line.proseTail || prev.proseTail || /^\([A-Za-z](?:<sub>[^<]+<\/sub>)?\)/.test(line.text) ||
          /^\([a-z]\)\s+/i.test(nextPlain) && /(?:[,;]|\band|\bor)$/i.test(prevPlain) ||
          /^\(\d{1,2}\)\s+/.test(nextPlain) && (/(?:[,;:]|\band|\bor|\bof|\bincluding|\bnamely)$/i.test(prevPlain) || /\(1\)/.test(current?.text || "") && /\(2\)/.test(current?.text || "")));
      const baseLeft = current
        ? (current.lines.length >= 2 ? Math.min(...current.lines.slice(1).map(l => l.rect[0])) : current.lines[0].rect[0])
        : x;
      const isCaptionStart = current && /^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+|[IVX]+)/i.test(FulltextText.plain(current.lines[0].text).trim());
      const newParaIndent = current && prevEndsSentence && !isTitleRun && !headingContinue && !hanging && !inSentence &&
        !listMarker.test(prevPlain) &&
        x - baseLeft >= size * 0.65 && x - baseLeft <= size * 3.5 &&
        !(current.lines.length === 1 && current.lines[0].rect[0] > x);
      const curWidth = current ? current.rect[2] - current.rect[0] : 0;
      const fullRightCount = current ? current.lines.slice(0, -1).filter(l => l.rect[2] >= current.rect[2] - size * 1.5).length : 0;
      const justifiedPrev = current && (current.lines.length >= 3 ? fullRightCount >= 2 : fullRightCount >= 1);
      const shortEndingLine = current && prevEndsSentence && current.lines.length >= 2 && justifiedPrev &&
        !isCaptionStart && !isTitleRun && !headingContinue && !inSentence &&
        prev.rect[2] < current.rect[2] - Math.max(size * 4.0, curWidth * 0.18) &&
        Math.abs(x - baseLeft) <= size * 3.5;
      // A compositional analysis can continue with "48.6 O, 51.4 Al".
      // Section numbering has the same prefix but no preceding unit.
      const composition = current && sameLeftMargin &&
        /(?:\(|\b)(?:wt|at|vol)\.?\s*%\)?\s*[:=]?$/i.test(prevPlain) &&
        /^\d+(?:\.\d+)?\s*[A-Z][a-z]?\s*(?:[,;]|and\b)/.test(nextPlain);
      // Preserve the next item even if the previous paragraph ended
      // without a PDF.js paragraph marker at a hanging indentation.
      // Some journals omit the dot after a number in a hanging
      // conclusion. Require consecutive items and the same measured inset;
      // a number or a quantity in a paragraph alone is never a new item.
      const point=prevEndsSentence && current?.lines.length>=2 &&
        /^(\d{1,2})\s+(?=[A-Z])/.exec(nextPlain);
      const priorPoint=point && /^(\d{1,2})\s+(?=[A-Z])/.exec(FulltextText.plain(current.lines[0].text));
      const plainItem=priorPoint && +point[1]===+priorPoint[1]+1 &&
        !FulltextReading.startsMeasurement(nextPlain,true) && Math.abs(current.lines[0].rect[0]-x)<.42*size &&
        current.lines.slice(1).every(l=>l.rect[0]>x+.48*size && l.rect[0]<x+2.8*size);
      const nextItem=plainItem || prevEndsSentence && /^\d{1,2}\.\s+[A-Z]/.test(nextPlain) &&
        (numberedOutdent(lines,index,cells,references) ||
         line.ocr && prev.ocr && prev.rect[0]-x>size*.6 && prev.rect[0]-x<size*2.5 ||
         /^\d{1,2}\.\s+[A-Z]/.test(prevPlain) && parseInt(nextPlain,10)===parseInt(prevPlain,10)+1 &&
         Math.abs(current.lines[0].rect[0]-x)<size*.65);
      const runInHeading = nextItem || current && !decimalValues.has(line) && !composition && !measurementList && !FulltextReading.startsMeasurement(nextPlain) &&
        /^(?:\d+(?:\.\d+)+\.?)\s+[A-Z]/.test(nextPlain);
      const subChainScale = prev && !prevEndsSentence && (sameLeftMargin || hanging) && !isCaptionStart && !isTitleRun && !headingContinue &&
        (line.proseTail || prev.proseTail || /^<sub>/.test(line.text) ||
          (Math.max(size, prev.size) >= 7.5 && Math.min(size, prev.size) >= 5.0 &&
            (right - x >= width * 0.25 || prev.rect[2] - prev.rect[0] >= width * 0.25) &&
            /[<>]|<\/sub>/.test(line.text + prev.text) && !/[=∑√∫]/u.test(nextPlain)));
      // A raised radical roof can overlap the preceding line box.
      // Confirm a normal baseline advance on the common prose margin.
      const raisedContinuation = !prevEndsSentence && sameLeftMargin && advancesBelow(prev, line) &&
        /^[a-z]{2,}\b/.test(nextPlain);
      const titleJoin=prev && line.titlePredecessor===prev;
      const scanJoin=prev?.ocr && line.ocr && line.scanWrap && !prev.scanHeading && !line.scanHeading &&
        !cells.has(prev) && !cells.has(line) && !references.has(prev) && !references.has(line) &&
        !prev.equation && !line.equation && y>=prev.rect[1]+size*.35 && y<=prev.rect[3]+size*.85;
      // Two aligned bullets introduce separate list items even when a
      // materials list separates the entries with commas. A lone dash,
      // a negative value, or a continuation of one item is not a list.
      const bullet=nextPlain.match(/^([-–—•●▪])\s+(?=[A-Za-z])/u)?.[1];
      const prior=current?.lines[0];
      const footnoteMarker=/^<sup>\(?([a-z]|[*†‡]{1,3})\)?<\/sup>\s*(?=\p{Lu}|\d)/u;
      const footnoteBreak=!!(prev && footnoteMarker.test(line.text.trim()) &&
        (prevEndsSentence || prior && footnoteMarker.test(prior.text.trim())));
      const itemBreak=footnoteBreak || bullet && prior && !prev.equation && !line.equation &&
        !cells.has(prior) && !cells.has(line) && !references.has(prior) && !references.has(line) &&
        Math.abs(x-prior.rect[0])<size*.52 && Math.abs(size-prior.size)<size*.1 &&
        prior.text.trimStart().startsWith(bullet+" ") &&
        [prior.text,nextPlain].every(s=>/[A-Za-z]{3}/.test(FulltextText.plain(s)));
      const looseLeading=prev && manuscript && manuscript.continues(prev,line);
      const measuredTail=looseLeading && /\([+−-]?\d+(?:\.\d+)?$/.test(prevPlain) &&
        /^[A-Za-z]\)\s+\p{Ll}/u.test(nextPlain) && FulltextReading.startsMeasurement("1 "+nextPlain,true);
      const compatible = prev && !line.scanStart && !prev.scanStop &&
        !itemBreak && !keywords.has(prev) && !keywords.has(line) && !FulltextReading.noticeStart(prev,line) &&
        !(typeof FulltextVerification!=="undefined" && FulltextVerification.sectionBreak?.(current,line)) &&
        !prev.noExpand && !line.noExpand && (line.titleContinuation || headingContinue || (!isHeading(prev) && !isHeading(line))) &&
        (titleJoin || !newParaIndent && !shortEndingLine) && !runInHeading &&
        !(prev.paragraphEnd && /^(?:S\s+)?Supporting Information$/i.test(prevPlain)) &&
        (!listMarker.test(nextPlain)||inSentence||measuredTail) && !dateMetaRE.test(prevPlain) && !dateMetaRE.test(nextPlain) &&
        (prev.bold === line.bold || soft || prev.leadStyle?.role==="lead" && !prevEndsSentence) &&
        prev.equation === line.equation &&
        !prev.identifier && !line.identifier &&
        references.has(prev) === references.has(line) && cells.has(prev) === cells.has(line) &&
        (subChainScale || scanJoin ? (size / prev.size > 0.62 && size / prev.size < 1.62) : (size / prev.size > 0.83 && size / prev.size < 1.2)) &&
        (raisedContinuation || y >= prev.rect[1] + size * 0.35) && (looseLeading || y <= prev.rect[3] + Math.max(size, prev.size) * 1.05) &&
        x < prev.rect[2] && right > prev.rect[0] &&
        (titleJoin || scanJoin || isTitleRun || headingContinue || captionWrap || Math.abs(x - prev.rect[0]) <= Math.max(size * 3.5, (right - x) * 0.12));
      const decision = compatible && FulltextParagraphs.lineBoundary(prev,line,{
        native:!prev.paragraphEnd || midSentenceContinue || isTitleRun || headingContinue,
        explicit:inSentence || titleJoin || scanJoin || looseLeading || continuedSection && !prev.paragraphEnd,
        modelBreak:prev.ai && line.ai && !inSentence && !titleJoin && !continuedSection && FulltextAI.boundary(prev,line),
        complete:prevEndsSentence,indent:newParaIndent,short:shortEndingLine,firstLineIndent:!!firstLineIndentContinue});
      const sameNomGroup=!!(prev?.nomenclatureGroup && line.nomenclatureGroup===prev.nomenclatureGroup);
      const diffNomGroup=!!((prev?.nomenclatureGroup || line.nomenclatureGroup) && !sameNomGroup);
      const fits=sameNomGroup ? true : (diffNomGroup ? false : decision?.join);
      if(decision)line.paragraphJoin=decision;
      else if(line.paragraphJoin)delete line.paragraphJoin;
      // A wrapping abstract can run beside a figure and then underneath it.
      // Its bounding rectangle includes the figure. Keep both text regions
      // linked for translation, but give them independent drawing bounds.
      const next = lines[index + 1];
      const jump = Math.max(size * 5, (current ? current.rect[2] - current.rect[0] : 0) * 0.22);
      const besideRight = right < prev?.rect[2] - jump && lines.some(other => other !== line &&
        other.rect[0] >= right - size && other.rect[0] < prev.rect[2] + size &&
        other.rect[1] < line.rect[3] && other.rect[3] > line.rect[1]);
      // A short final line followed by a copyright, keywords or a
      // heading is not evidence of a cut-out in the paragraph. Keep
      // actual neighbours to the right as independent obstacles.
      const narrowRun=prev && right < prev.rect[2] - jump && !line.paragraphEnd &&
        next && next.rect[2] < prev.rect[2] - jump &&
        Math.abs(next.rect[0] - x) < size * 2 && next.rect[1] > y && next.rect[1] < y + size * 2 &&
        !next.identifier && !next.equation && !cells.has(next) && !references.has(next) &&
        !keywords.has(next) && !isHeading(next) &&
        !/^(?:©|copyright\b|key\s*words?\s*[:—–-])/i.test(FulltextText.plain(next.text).trim());
      const stepped = !sameNomGroup && fits && !titleJoin && !scanJoin && !line.titleContinuation && !line.ruledCaption &&
        (right > current.rect[2] + jump || besideRight || narrowRun);
      if (!fits || stepped) {
        const preceding = current;
        current = { text: line.text, rect: [...line.rect], lines: [line] };
        const afterFormula = prev?.followsMath && !prev.paragraphEnd && !prevEndsSentence &&
          !line.equation && !line.identifier && !references.has(line) && !cells.has(line) &&
          x < prev.rect[0] && Math.abs(right - prev.rect[2]) < size * 2 &&
          y > prev.rect[1] && y - prev.rect[3] < size;
        const completeLabel=prevEndsSentence && preceding?.lines.length===1 &&
          /^(?:\(?[IVXLCDMivxlcdm]{1,6}\)|[A-Za-z]\)|\(\d+\))\s+/u.test(prevPlain) &&
          prev.rect[2]-prev.rect[0]<(right-x)*.72;
        // An inline copyright notice can force the last words of a
        // sentence into a separate drawing box. Keep the translation whole.
        const abstractTail=(line.imprintTail || line.noExpand && line.ai?.role==="abstract" &&
          prev?.ai?.role==="abstract" && sameLeftMargin && /^[a-z]{3,}\b/.test(nextPlain)) &&
          prev && !prevEndsSentence && !prev.identifier &&
          !prev.equation && !cells.has(prev) && !references.has(prev) && sameLeftMargin &&
          Math.abs(prev.size-size)<size*.12 && y>prev.rect[1]+size*.6 && y-prev.rect[3]<size &&
          (/^[a-z]/.test(nextPlain) || /(?:,|\b(?:and|of|with|for|in|to|the))$/.test(prevPlain));
        if (!diffNomGroup && ((stepped && !completeLabel) || afterFormula || abstractTail || (prev?.runIn && y>prev.rect[1] && y-prev.rect[3]<size &&
            x < prev.rect[0] && Math.abs(right-prev.rect[2])<size*1.5) ||
            (prev && line.noExpand && /[a-z]{3}[-‐]$/.test(prevPlain) && (line.endOfWord || /^[a-z]{3,}$/.test(nextPlain)) &&
              sameLeftMargin && y>prev.rect[1] && y-prev.rect[3]<size*(line.endOfWord?1.5:1)))) {
          current.wrapFrom = preceding.lines.at(-1);
          if ((prev.runIn || line.noExpand) && /[a-z][-‐]$/.test(prevPlain) && /^[a-z]/.test(nextPlain))prev.dehyphenate=true;
        }
        groups.push(current);
      } else {
        const nextPlain = FulltextText.plain(line.text).trim();
        // A producer's discretionary-hyphen flag is also set on minus
        // signs and sample codes. Preserve the sign before a wrapped digit.
        const numericRange=/[–−‐-]$/.test(prevPlain) && /^\d/.test(nextPlain);
        const dash=prev.wrapAtom ? undefined : FulltextText.wrappedDash(prev.text,line.text);
        // A single-letter prefix could be a sample code. Only remove
        // its line-final hyphen when the next row also prints the same
        // complete word and following noun without a break.
        const initial=/(?:^|\s)([a-z])[-‐]$/.exec(prevPlain);
        const tail=initial && /^([a-z]{5,} [a-z]{4,})\b/.exec(nextPlain);
        const attested=tail && (" "+nextPlain+" ").includes(" "+initial[1]+tail[1]+" ");
        const stripHyphen = prev.wrapAtom || (!numericRange && prev.dehyphenate && /[-‐\u00ad]$/.test(prevPlain) &&
          !FulltextText.chemicalDash(prev.text,line.text)) ||
          attested ||
          (/[a-z]{2,}[-‐\u00ad]$/.test(prevPlain) && /^[a-z]/.test(nextPlain) && !compoundPrefixRE.test(prevPlain));
        const noSpace = numericRange || line.joinsURL || captionWrap && /[–−]$/.test(prevPlain) ||
          /[A-Za-z0-9][-‐/∕]$/.test(prevPlain) || line.continuesCompound ||
          prev.proseTail && /<\/sub>$/.test(prev.text) && /^[A-Z][a-z]?<sub>\d/.test(line.text);
        current.text = (dash!==undefined ? current.text+dash : stripHyphen
          ? FulltextText.slice(current.text, 0, FulltextText.length(current.text) - 1)
          : current.text + (noSpace ? "" : " ")) + line.text;
        current.rect = union(current.rect, line.rect);
        current.lines.push(line);
      }
    }
    if(typeof FulltextVerification!=="undefined")
      FulltextVerification.recover(groups,cells,references,equationNumbers);
    // Some journals use a large symbol font with an unusually short ink
    // box for a square section marker. Limit just its layout obstacle to
    // the printed row. Leave the source glyph and its PDF box untouched.
    for(const marker of groups){
      if(marker.text!=="■" || marker.lines.length!==1 || !marker.lines[0].mathExtOnly)continue;
      const [x,y,r,b]=marker.rect,w=r-x,cy=(b+y)/2;
      if(w<3 || b-y<2*w)continue;
      const title=groups.find(g=>g.lines.length===1 && g.lines[0].bold &&
        /^[A-Z][A-Z &-]{3,}$/.test(g.text) && g.rect[0]>=r && g.rect[0]-r<w &&
        Math.abs(g.lines[0].size-w)<.25*w && Math.abs((g.rect[1]+g.rect[3])/2-cy)<w*.25);
      if(title)marker.rect=[x,Math.min(cy-.57*w,title.rect[1]),r,Math.max(cy+.57*w,title.rect[3])];
    }
    // Compare a candidate title to the local prose. Printed sizes vary
    // substantially across journals, especially in single-column pages.
    const bodySizes=groups.filter(g=>g.lines.length>=3 && !g.rotation && g.text.length>=95 &&
        !/^(?:fig(?:ure)?\.?|table|scheme)\s*\d/i.test(g.text))
      .flatMap(g=>g.lines.filter(l=>!l.bold && !l.identifier && !l.equation && !l.tableCell &&
        !references.has(l) && l.ai?.role!=="doc_title" && l.ai?.role!=="paragraph_title" &&
        /[a-z]{3}/.test(l.text)).map(l=>l.size));
    const bodySize=bodySizes.length>=3 ? median(bodySizes) : 0;
    for (const block of groups) {
      const { lines, rect } = block;
      const size = block.size = median(lines.map(line => line.size));
      block.text=FulltextText.joinIndexFragments(FulltextText.componentPrimes(FulltextReading.repeatedIndex(block.text)));
      block.text=FulltextText.joinMeasuredDecimals(block.text);
      if(lines[0].leadStyle)block.leadStyle={...lines[0].leadStyle};
      else if(typeof FulltextVerification!=="undefined"){
        const lead=FulltextVerification.runIn(block);
        if(lead)block.leadStyle=lead;
      }
      if(block.leadStyle?.bold && block.leadStyle.colon){
        const names=FulltextReading.printedContributors(lines,block.text);
        if(names.length>=2)block.leadStyle.credits=names;
        else if(!names.length && FulltextReading.creditLabels(lines))block.leadStyle.credits=true;
      }
      if(block.leadStyle?.role==="caption")block.leadStyle.panels=lines.map(l=>l.panels||"").join("");
      block.bold = !block.leadStyle && lines.filter(l => l.bold).length >= lines.length / 2;
      block.italic = !block.leadStyle && lines.every(l => l.italic);
      const titleStyle=FulltextReading.titleStyle(block,bodySize);
      if(titleStyle)block.leadStyle=titleStyle;
      const leading = lines.slice(1).map((l, i) => (l.rect[1] - lines[i].rect[1]) / size);
      block.leading = leading.length ? bound(median(leading), 1.12, 1.52) : 1.12;
      // Only borrow vertical whitespace up to the midpoint to neighbouring text.
      let top = Math.max(0, rect[1] - size * 0.19);
      let bottom = Math.min(height, rect[3] + size * 0.30);
      for (const other of groups) {
        if (other === block) continue;
        if (lines[0].nomenclatureGroup && other.lines?.every(l => l.nomenclature) &&
            other.rect[2] <= lines[0].rect[0] + 0.5) continue;
        const b = other.rect;
        if (b[2] <= rect[0] || b[0] >= rect[2]) continue;
        // Font ascent/descent boxes can overlap between consecutive lines.
        // Share that boundary too, so separate translated paragraphs cannot.
        const tolerance = Math.min(size, other.size || size) * 0.5;
        if (b[1] < rect[1] && b[3] <= rect[1] + tolerance) top = Math.max(top, (b[3] + rect[1]) / 2);
        if (b[3] > rect[3] && b[1] >= rect[3] - tolerance) bottom = Math.min(bottom, (b[1] + rect[3]) / 2);
      }
      // A left-hand inset can contain artwork with no text coordinates,
      // e.g. a licence badge or an initial spanning the first two lines.
      const inset = lines[0].rect[0] - rect[0];
      const badgeReserve = !lines[0].initialRect && lines.length > 1 && inset > Math.max(size * 1.75, (rect[2] - rect[0]) * 0.08);
      const paraIndent = !lines[0].initialRect && lines.length > 1 && inset >= size * 0.65 && inset <= size * 3.5 &&
        lines[1].rect[0] - rect[0] <= size * 0.5;
      const left = badgeReserve && lines[1].rect[0] - rect[0] > inset * 0.8 ? lines[0].rect[0] : rect[0];
      if ((badgeReserve || paraIndent) && left === rect[0]) block.firstIndent = inset;
      block.box = [bound(left, 0, width), top, bound(rect[2] + 0.5, 0, width), bottom];
      // Preserve exact hanging tab stop for bulleted list items (e.g., "-   The alloy...").
      if (!lines[0].identifier && !lines[0].equation && !cells.has(lines[0]) && !references.has(lines[0]) &&
          /^[-–—•●▪]\s+\S/u.test(FulltextText.plain(lines[0].text).trim()) &&
          lines[0].glyphBoxes?.length >= 2 && /^[-–—•●▪]$/.test(lines[0].glyphBoxes[0][0])) {
        const tab = Math.round((lines[0].glyphBoxes[1][1] - lines[0].glyphBoxes[0][1]) * 10) / 10;
        if (tab >= size * 1.25 && tab <= size * 3.6) block.bulletTab = tab;
      }
      if(lines[0].nomenclatureGroup){
        if(lines.length>1 && lines[0].rect[0]-rect[0]>1.5){
          block.box[0]=bound(rect[0],0,width);
          block.firstIndent=lines[0].rect[0]-rect[0];
        }
        if(lines[0].nomenclatureRight>0)
          block.box[2]=Math.max(block.box[2],Math.min(width,lines[0].nomenclatureRight+.5));
      }
      if(keywords.has(lines[0])){
        block.keywordRow=true;
        block.box[2]=Math.min(width,keywords.get(lines[0])+.5);
      }
    }
    for (const block of groups) {
      if (typeof FulltextReading!=="undefined") block.box[2]=FulltextReading.labelRight(block,groups,lines);
      // Pillar 3: Expand single-line left-aligned numbered section headings (and bulleted
      // single-line items with hanging tab stops) into unobstructed column whitespace via printBox.
      if (block.lines.length === 1 && !block.rotation && !block.lines[0].identifier &&
          !block.lines[0].tableCell && !block.lines[0].equation && !block.leadStyle?.centered &&
          (block.bulletTab > 0 || /^\d{1,2}(?:\.\d{1,2}){0,4}\.?\s+\p{Lu}/u.test(FulltextText.plain(block.text).trim()))) {
        const { rect, size } = block;
        let colRight = block.box[2];
        for (const other of groups) {
          if (other === block || other.lines.length < 2 || Math.abs(other.rect[0] - rect[0]) > size * 1.5 ||
              Math.abs(other.rect[1] - rect[1]) > height * 0.35 || !isLanguage(other.text)) continue;
          colRight = Math.max(colRight, other.box[2]);
        }
        if (colRight > block.box[2] + size * 2) {
          let safeRight = Math.min(width, colRight);
          for (const other of groups) {
            if (other === block || other.rect[1] >= block.box[3] || other.rect[3] <= block.box[1] ||
                other.rect[0] < block.box[2] - 0.5) continue;
            safeRight = Math.min(safeRight, other.rect[0] - size * 0.65);
          }
          if (safeRight > block.box[2] + size * 2) {
            block.printBox = [block.box[0], block.box[1], safeRight, block.box[3]];
          }
        }
      }
      if (block.lines.length !== 1 || !/[:：]$/.test(FulltextText.plain(block.text))) continue;
      const { rect, size } = block;
      block.beforeEquation = groups.some(other => other.lines.every(line => line.equation) &&
        other.rect[1] >= rect[3] && other.rect[1] - rect[3] <= size * 2.5 &&
        Math.abs(other.rect[0] - rect[0]) <= size);
      if (!block.beforeEquation) continue;
      // A short English lead-in can borrow blank space up to the text column's
      // right edge. Keep the same top and bottom so it never touches the equation.
      let right = block.box[2];
      for (const other of groups) {
        if (other.lines.length < 2 || Math.abs(other.rect[0] - rect[0]) > size ||
            Math.abs(other.rect[1] - rect[1]) > height * 0.3 || !isLanguage(other.text)) continue;
        right = Math.max(right, other.box[2]);
      }
      for (const other of groups) {
        if (other === block || other.rect[1] >= block.box[3] || other.rect[3] <= block.box[1] ||
            other.rect[0] < block.box[2]) continue;
        right = Math.min(right, other.rect[0] - size * 0.5);
      }
      block.box[2] = Math.max(block.box[2], right);
    }
    const kept = groups.filter(b => !references.has(b.lines[0]) && !cells.has(b.lines[0]) && !b.lines[0].identifier && !b.lines.every(line => line.equation) &&
      !/^Published on\s+\d{1,2}\s+\p{L}+\s+\d{4}\.?\s+Downloaded by\b/iu.test(b.text) &&
      !(/(?:=|≈)/.test(b.text) && !/[a-z]{3}/.test(FulltextText.plain(b.text)) &&
        equationNumbers.some(num => num.rect[0]>=b.rect[2] && num.rect[0]-b.rect[0]<width*.53 &&
          num.rect[3]>=b.rect[1]-b.size && num.rect[1]<=b.rect[3]+b.size)) &&
      (isLanguage(b.text) || b.lines.length===1 && b.lines[0].edgeQuantity ||
        b.lines.some(l=>l.inlineStack || l.proseTail) && /[a-z]{3,}/.test(FulltextText.plain(b.text))) &&
      b.box[2] - b.box[0] > 2 && b.box[3] > b.box[1]);
    // Deduplicate overlapping shadow/duplicate blocks (>35% min-area line overlap)
    const lineArea = l => Math.max(0, l.rect[2] - l.rect[0]) * Math.max(0, l.rect[3] - l.rect[1]);
    const overlapArea = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
      Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const blocksOverlap = (a, b) => {
      const areaA = a.lines.reduce((s, l) => s + lineArea(l), 0);
      const areaB = b.lines.reduce((s, l) => s + lineArea(l), 0);
      const minA = Math.min(areaA, areaB);
      if (!minA) return false;
      let ov = 0;
      for (const la of a.lines) {
        for (const lb of b.lines) {
          if (advancesBelow(la, lb) || advancesBelow(lb, la)) continue;
          ov += overlapArea(la.rect, lb.rect);
        }
      }
      return ov > minA * 0.35;
    };
    const deduped = [];
    for (const block of kept) {
      const dupIdx = deduped.findIndex(prev => blocksOverlap(block, prev));
      if (dupIdx < 0) deduped.push(block);
      else if (block.lines.length > deduped[dupIdx].lines.length) deduped[dupIdx] = block;
    }
    // Strictly clamp block.box against all other groups so no two placed boxes can overlap.
    for (let i = 0; i < deduped.length; i++) {
      const a = deduped[i];
      for (const b of groups) {
        if (b === a) continue;
        const xOv = Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]);
        const yOv = Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]);
        if (xOv <= 0.2 || yOv <= 0.2) continue;
        const ayCenter = (a.rect[1] + a.rect[3]) / 2, byCenter = (b.rect[1] + b.rect[3]) / 2;
        if (yOv <= xOv || Math.abs(ayCenter - byCenter) > Math.min(a.size, b.size) * 0.6) {
          if (ayCenter <= byCenter) a.box[3] = Math.min(a.box[3], Math.max(a.rect[1] + 1, (a.rect[3] + b.rect[1]) / 2));
          else a.box[1] = Math.max(a.box[1], Math.min(a.rect[3] - 1, (b.rect[3] + a.rect[1]) / 2));
        } else {
          const axCenter = (a.rect[0] + a.rect[2]) / 2, bxCenter = (b.rect[0] + b.rect[2]) / 2;
          if (axCenter <= bxCenter) a.box[2] = Math.min(a.box[2], Math.max(a.rect[0] + 1, (a.rect[2] + b.rect[0]) / 2));
          else a.box[0] = Math.max(a.box[0], Math.min(a.rect[2] - 1, (b.rect[2] + a.rect[0]) / 2));
        }
      }
    }
    const usable = deduped.filter(b => b.box[2] - b.box[0] > 2 && b.box[3] - b.box[1] > 2);
    for (const [i, block] of usable.entries()) {
      if (block.wrapFrom && block.wrapFrom.recovered!=="material" &&
          block.wrapFrom === usable[i - 1]?.lines.at(-1)) block.wrapContinuation = true;
      delete block.wrapFrom;
    }
    FulltextReading.printedLabels(usable,lines);
    return usable;
  }

  const nonAuthorProseRE = /\b(?:the|of|in|for|with|on|by|to|from|at|as|is|are|was|were|using|based|under|effect|study|properties|materials|composites|absorption|microwave|magnetic|dielectric|analysis|method|model|system|high|low|new|novel|review|progress|challenges|temperature|evolution|surface|structure)\b/i;

  const issueLine=/^(\p{Lu}[\p{L} &.,-]{3,62})\s+[A-Z]?\d{1,4}\s*\((?:19|20)\d\d\)\s*\d{1,7}\s*(?:[–-]\s*\d{1,7}|\(\d{1,3}\s*pp\))$/u;

  // Keep publisher notices separate from captions and body text, where
  // the same publisher's name or date can be part of a sentence.
  function publicationNotice(text, line, height) {
    if(line.size<=10 && (line.rect[1]<height*.42 &&
         /^Received:\s*\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d\d\s*\/\s*Accepted:\s*\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d\d\s*\/\s*Published online:\s*\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d\d\.?$/.test(text) ||
        line.rect[1]>height*.7 && /^Manuscript submitted [A-Z][a-z]{2,8} \d{1,2}, (?:19|20)\d\d\.$/.test(text)))return true;
    if(line.rect[1]<height*.067 && line.size<=11 && (
      /^(?:January|February|March|April|May|June|July|August|September|October|November|December) (?:19|20)\d\d$/.test(text) ||
      /^(?:G Model|[\p{L} .&–-]{5,80} xxx \((?:19|20)\d{2}\) xxx[-–—]xxx)$/u.test(text)))return true;
    if(/^View publication stats$/i.test(text) && line.rect[1]>height*.9)return true;
    if (/^©\s*[\p{Lu}][^.!?]{2,140}\b(?:19|20)\d{2}\.?$/u.test(text) && line.size<=12)return true;
    if (/^(?:(?:[©&r]|Copyright:?\s*©?)\s*(?:19|20)\d{2}\s+(?:by the authors\b|The authors?\b|.*?\bAll rights reserved\b)|©\s*Springer Science\+Business Media\b|All rights reserved\.\s*(?:No part\b|$))/i.test(text)) return true;
    if (/^(?:ISSN\s*:\s*\d{4}-\d{3}[\dX]|PII\s*:\s*[A-Z]\d{4}-\d{3}[\dX]\(|Online at [\w.-]+\.(?:org|net|com)\/|journal homepage\s*:\s*(?:https?:\/\/|www\.)|See https?:\/\/\S+\/sharingguidelines\b|To link to this article:\s*https?:\/\/|Published online:\s*\d{1,2}\s+\w+\s+\d{4}\.?$)/i.test(text)) return true;
    if (/^(?:[A-Za-z0-9-]+\.)+(?:org|net|com)(?:\/\S*)?$/i.test(text)) return true;
    if (line.rect[1]>height*.88 && /^[@©] [\p{L} &.]{3,64}\s*\/\s*Printed in [\p{L} ]+$/u.test(text))return true;
    if (line.rect[1]>height*.8 && /^(?:(?:19|20)\d{2}\s+Wiley[-–]VCH Verlag\b|(?:\d+\s*)?Author to whom (?:any )?correspondence\b|.*?\bID:\s*(?:\d{1,3}\.){3}\d{1,3}\b)/i.test(text)) return true;
    if (line.rect[1]<height*(line.size<=10 ? .21 : .16) && issueLine.test(text))return true;
    if (line.size<=11 && /^PACS(?: numbers?)?\s*:/i.test(text)){
      const codes=text.slice(text.indexOf(":")+1).split(/[;,]/);
      if(codes.length<=20 && codes.every(c=>/^\d{2}\.\d{2}(?:\.[+−\-A-Za-z][a-zA-Z])?$/.test(c.replace(/\s+/g,""))))return true;
    }
    if (line.rect[1]<height*.16 && (
        /^(?:Journal of [\p{L} &.,-]{3,80}, Vol\. \d+|[\p{L} &,-]{4,60} Vols?\. \d+[-–]\d+|Online available since .*? at www\.|©\s*\((?:19|20)\d\d\)\s+\p{Lu})/u.test(text) ||
        /^(?:\d{1,6}\s+)?(?:\p{Lu}\.\s*){1,3}\p{Lu}[\p{L}’'.-]+\s+(?:et al\.|and\s+(?:\p{Lu}\.\s*){1,3}\p{Lu}[\p{L}’'.-]+)\s+\/\s+\p{Lu}/u.test(text))) return true;
    return false;
  }

  function publicationIdentifier(line, height, inCaption) {
    const text = FulltextText.plain(line.text).trim();
    // Suppress publisher download stamps before batch construction,
    // even if a sparse cover page was classified as a figure.
    if(/^(?:This (?:article|content|document) (?:has been|was) )?downloaded (?:by |from (?:the )?IP(?: address)?\b)/i.test(text) &&
        /\b(?:IP(?: address)?\b|(?:\d{1,3}\.){3}\d{1,3}\b)/i.test(text))return true;
    if (!inCaption && publicationNotice(text,line,height)) return true;
    if (!inCaption && /^(?:\[(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)10\.\d{4,9}\/\S+\]|e-?mail\s*:\s*[\w.+-]+@[\w.-]+\.\w{2,}|(?:\w+\s+){0,6}Accepted Manuscript)$/i.test(text)) return true;
    if (!inCaption && text.length<200 && (
        /^Published on (?:\d{1,2}\s+\w+\s+\d{4}\s+on https?:\/\/|Web \d{1,2}\/\d{1,2}\/\d{4})/i.test(text) ||
        /^(?:Available online|(?:Received|Accepted)(?: in revised form)?|Revised|Published(?: online)?):?\s+\d{1,2}(?:st|nd|rd|th)?\s+\w+,?\s+(?:19|20)(?:\d{2}|xx)(?:$|[;,]|\s+(?:Received|Accepted|Published|Revised)\b)/i.test(text) ||
        /^(?:Received|Revised Manuscript Received):\s+\w+\s+\d{1,2},?\s+(?:19|20)\d{2}\b/i.test(text)))return true;
    if (!inCaption && line.rect[1]<height*.48 && line.size<=11 && text.length<=185 &&
        /^(?:Manuscript (?:submitted|received)|Received) [A-Z][a-z]{2,9} \d{1,2},\s*(?:19|20)\d{2};\s*(?:revised(?: manuscript received)?|accepted)\s+[A-Z][a-z]{2,9} \d{1,2},\s*(?:19|20)\d{2}(?:[.;]\s*(?:Published|accepted)(?: online)? [A-Z][a-z]{2,9} \d{1,2},\s*(?:19|20)\d{2})?\.?$/i.test(text))return true;
    if (!inCaption && line.rect[1]<height*.24 &&
       /^(?:e-)?Journal of [\p{L}., &-]+ \d+(?:,\s*\d+(?:[-−–]\d+)?)?\s*\((?:19|20)\d\d\)(?:\s*\d+(?:[-−–]\d+)?)?$/u.test(text)) return true;
    if (!inCaption && (line.rect[1]<height*.12 || line.rect[3]>height*.88) && (
        /^(?:ARTICLE IN PRESS|IOP PUBLISHING|RSCPublishing|Please do not adjust margins|JOURNAL NAME|FULL PAPER|ARTICLE|VIEW ONLINE)$/i.test(text) ||
        /^(?:[A-Za-z][A-Za-z. &,:-]{3,72})\d{1,4}\s*\((?:19|20)\d{2}\)\s+\d{1,8}(?:[–−-]+\d+)?$/.test(text) ||
        /^\S.{1,75}\s+\|\s*doi:\s*10\.\d{4,9}\/\S+$/i.test(text) ||
        /^(?:This journal is . The Royal Society of Chemistry|[r©]\s+\d{4}\s+American Chemical Society)\b/i.test(text) ||
        /^(?:JOURNAL OF [A-Z][A-Z :&-]+|Journal of [A-Z][\p{L} :&-]+)$/u.test(text) ||
        /^(?:\d+\s*\|\s*)?(?:\p{Lu}[\p{L}.]*\s+){1,9}\p{Lu}[\p{L}.]*,?\s+(?:19|20)\d{2},\s*\d+,\s*\d+/u.test(text) ||
        /^(?:[A-Z][\w.]*\s+){1,6}\d{1,3},\s*[\dA-Z]{4,8}\s+\(?(?:19|20)\d\d\)?$/.test(text) ||
        /^(?:(?:\d+\s+)?[A-Z]\.\s+\p{Lu}[\p{L}.-]+ (?:and [A-Z]\. \p{Lu}[\p{L}.-]+|et al\.)\s+\/\s+\p{Lu}|\d{4}-\d{3}[\dX]\/(?:\$|\d+\/)|(?:dx\.)?doi\.org\/10\.\d{4,}\/)/u.test(text) ||
        /^10\.\d{4,}\/\S+.*(?:CCC:|[©\uf6d9]\s*(?:19|20)\d{2})/.test(text)))return true;
    // Keep publisher and access metadata out of model requests. Some
    // journals print the download address and date in a separate footer.
    if (!inCaption && /^(?:©|C[V©])\s*(?:19|20)\d\d\s+(?:American Institute of Physics|AIP Publishing|The Royal Society|Wiley|Elsevier)\b/i.test(text)) return true;
    if (!inCaption && /^(?:American Institute of Physics|AIP Publishing LLC)\.?\s+\[?(?:doi:|https?:\/\/)/i.test(text)) return true;
    if (!inCaption && line.rect[1] < height*.48 &&
        /^\((?:Presented|Received)\s+\d{1,2}\s+[A-Z][a-z]+\s+(?:19|20)\d\d[;,]/.test(text)) return true;
    if (!inCaption && line.rect[1] < height*.20 &&
        /^(?:view article online|view journal(?:\s*\|\s*view issue)?|dynamic article links(?:\s*(?:C\s*<|[▶►]))?|wileyonlinelibrary\.com)$/i.test(text)) return true;
    if (line.rect[1] > height*.72 && /^(?:\S{1,4}\s*)?Author to whom correspondence\b/i.test(text)) return true;
    if ((line.rect[1]<height*.10 || line.rect[3]>height*.90) &&
        /^\d{1,2}\s+[A-Za-z]{3,9}\s+(?:19|20)\d\d\s+\d{1,2}:\d{2}:\d{2}$/.test(text)) return true;
    if (line.rect[1] > height*.82 && (
        /^\d{4}-\d{3}[\dX]\/(?:\$|\d{4}|©)/i.test(text) ||
        /^(?:\d+\s*\|\s*)?J\. [\p{L}. ]{1,40},\s*(?:19|20)\d\d,\s*\d+,\s*\d+/u.test(text) ||
        /^(?:\[?This article is copyrighted\b|Downloaded \d{1,2} \w+ (?:19|20)\d\d\b|(?:\d{1,3}\.){3}\d{1,3}\s+On:|This journal is [©ß]|Published on .*?Downloaded by)/i.test(text) ||
        /^(?:\d+\s+)?(?:www\.)?[\w.-]+\.(?:com|net|org)(?:\/\S*)?$/i.test(text))) return true;
    if (!inCaption && (line.rect[1]<height*.09 || line.rect[3]>height*.89)) {
      if (/^(?:[0-9][\dA-Z]{4,8}-\d+\s+[\p{L}’.-]+\s+et al\.|J\. Appl\. Phys\. \d+,\s*[\dA-Z]+ \((?:19|20)\d\d\)|full papers|letter|view article online(?:\s*\/.*)?|view journal\s*\|\s*view issue|RSC Advances|CrystEngComm|Dynamic Article Links)$/iu.test(text)) return true;
      if (/^(?:\d+\s*\|\s*)?(?:RSC Adv\.|CrystEngComm|small),?\s*(?:19|20)\d\d,\s*\d+,/i.test(text)) return true;
    }
    // Keep bibliographic names and their affiliation / ORCID marks together.
    if (line.rect[1] < height * 0.45 && /^S\s+Supporting Information$/i.test(text)) return true;
    if (line.rect[1] < height * 0.42 && !inCaption) {
      const cleanAuthor = line.text.replace(/<sup>[^<]{1,8}<\/sup>/gi, "")
        .replace(/[*⁎†‡§∥]/g, "").replace(/\s+/g, " ").trim();
      const namePart = String.raw`[A-Z][\p{L}.-]+(?:\s+(?:[A-Z]\.|[A-Z][\p{L}.-]+)){1,2}`;
      // The last author often wraps onto a short centered line ending
      // in a society membership grade, outside the list of names.
      if (/^(?:and\s+)?(?:\p{Lu}[\p{L}’'.-]*\s+){1,3}\p{Lu}[\p{L}’'.-]+,\s*(?:(?:Life|Senior|Student|Graduate Student|Associate)\s+)?(?:Member|Fellow),\s*IEEE$/u.test(cleanAuthor)) return true;
      // Comma-only bylines, including compact initials and surnames
      // containing particles, need neither "and" nor a trailing comma.
      const people=cleanAuthor.replace(/[∗⁎*†‡]/gu,"").replace(/\s+(?:and|&)\s*$/,"").split(/\s*,\s*/);
      if (people.length>=3 && !nonAuthorProseRE.test(cleanAuthor) &&
          people.every(s=>/^(?:[\p{Lu}][\p{L}’'.-]*\s+){1,3}(?:(?:de|du|da|del|van|von)\s+)?\p{Lu}[\p{L}’'.-]+$/u.test(s))) return true;
      if (!nonAuthorProseRE.test(cleanAuthor) &&
          new RegExp(`^${namePart}(?:\\s*,\\s*${namePart})*(?:\\s*,?\\s*(?:and|&)\\s+${namePart}|\\s*,\\s*)$`, "u").test(cleanAuthor) &&
          (cleanAuthor.includes(",") || /\band\b/.test(cleanAuthor) ||
           cleanAuthor.includes(" & ") && /\b[A-Z]\./.test(cleanAuthor))) {
        return true;
      }
    }
    if (line.rect[1] < height * 0.42 && !inCaption && !nonAuthorProseRE.test(text) &&
        /^(?:(?:and|&)\s+)?[A-Z][\p{L}’'.-]*(?:\s+[A-Z][\p{L}’'.-]*){0,2}\s+[A-Z][\p{L}’'.-]+\s*[*⁎†‡]*\s*<sup>[^<]{1,7}<\/sup>\s*[*⁎,]*$/u.test(line.text)) return true;
    if (line.rect[1] < height * 0.4 && (line.text.match(/<sup>[^<]*[†‡§∥*0-9a-z]/g) || []).length >= 2 &&
        (text.match(/\b[A-Z][a-z]+(?:-[A-Z][a-z]+)?\s+[A-Z][a-z]+/g) || []).length >= 2) return true;
    if (/^(?:Authorized licensed use limited to|Downloaded (?:by|on)\b|Cite this\s*:)|\borcid\.org\//i.test(text) ||
        /^Downloaded via .{1,120} on .{1,48}(?:19|20)\d\d at \d{1,2}:\d{2}/i.test(text) ||
        line.rect[1]>height*.84 && /^Downloaded from\s+(?:[\w-]+\.)+[a-z]{2,}\b/i.test(text)) return true;
    if (line.rect[1] > height * 0.65 && (/(?:\be-?mail\b|corresponding authors?\b|sponding author\b|manuscript received\b)/i.test(text) ||
        FulltextText.withoutEmail(text)!==text)) return true;
    if ((text.match(/\b[A-Z]\.(?:-[A-Z]\.)?\s+[A-Z][a-z]+/g) || []).length >= 3) return true;
    if (/^(?:Received|Accepted|Revised|Published(?: online)?):\s*[A-Za-z]+\s+\d{1,2},\s+\d{4}$/i.test(text)) return true;
    if (!inCaption && (/springer nature/i.test(text) || ccAttributionNotice(text)) &&
        !/(?:reproduced|adapted|permission)\b/i.test(text)) return true;
    if (/^(?:\S{1,3}\s+)?(?:co[- ]?first authors?|authors? contributed equally|author information|orcid(?: id)?\s*[:：])/i.test(text)) return true;
    if (/downloaded from (?:https?:\/\/|(?:[\w-]+\.)+\w+\/)|terms-and-conditions|published on \d+ .* downloaded on|onlinelibrary\.wiley\.com|sciencedirect\.com/i.test(text)) {
      return true;
    }
    if (inCaption && /^©\s*\d{4}\b/.test(text))return false;
    if (line.rect[1] < height * 0.08 || line.rect[3] > height * 0.92) {
      if(line.size<=9 && text.length<110 && /^[A-Z][A-Z ,&–-]{3,} TRANSACTIONS(?: [A-Z])?$/u.test(text))return true;
      // A citation can begin a full sentence at the head of a column.
      // Keep "et al.: TITLE" running heads and journal credits separate.
      if (/^(?:[A-Z]\.\s+)?\p{Lu}[\p{L}’'-]+\s+et al\.\s*(?:(?:\[[\d,–− -]+\]|\d[\d,–−-]*|\((?:19|20)\d\d\))\s*)?\p{Ll}{2,}\b/u.test(text)) return false;
      if (/^(?:Scientific$|(?:Scientific\s+)?Reports\s*\||[A-Z][A-Za-z-]+ et al\.[: ]|(?:Nanomaterials|Progress in Materials Science|Materials & Design|Adv\. Sci\.|Ceramics\s+International|IEEE\s+Transactions)\s*,?\s*\d*)/i.test(text)) return true;
      if (/^(?:©\s*(?:\d{4}\b|ASM\b|IEEE\b|Elsevier\b|Springer\b|Wiley\b|MDPI\b|ACS\b|Frontiers\b)|ACS (?:Appl\.|Applied\b)|Journal of [\w\s&,-]+(?:\d|$)|Frontiers in |[A-Z]\.\s+.+\bet al\.|[\w-]+\.org$)/i.test(text)) return true;
      if (/^(?:[A-Z][\p{L}-]+\s+et\s+al\.?|type\s+(?:original\s+research|review|mini\s+review)|published\s+\d{1,2}\s+[a-z]+\s+\d{4})$/iu.test(text)) return true;
      if (/(?:\bvol(?:ume)?\.?\s*\d+(?:\s*\(\d+\))?|\bno\.?\s*\d+).*?(?:19|20)\d{2}\b|\b\d+\s*\((?:19|20)\d{2}\)\s*\d+\s*[–-]\s*\d+/i.test(text)) return true;
      if (/^(?:(?:\d+\s+)?page\s+\d+\s+of\s+\d+|\d+\s+of\s+\d+|vol\.?\s*:\s*\(\d+\)|©\s*\d{4}|copyright\s*©|all rights reserved|research article|original paper|article|review|paper|communications|letters|j\s+mater\s+sci.*|steel research int\..*|metals\s+\d{4}.*|materials\s+\d{4}.*|surf\.\s*interface anal\..*|phys\.\s*chem\.\s*chem\.\s*phys\..*|appl\.\s*surf\.\s*sci\..*|acta mater\..*|corros\.\s*sci\..*)$/i.test(text)) {
        return true;
      }
      if (/^(?:[A-Z][A-Z\s.,&-]+ET AL\.?|[A-Z]\.\s*[A-Z][a-z]+(?:\s+and\s+[A-Z]\.\s*[A-Z][a-z]+)?)$/.test(text)) {
        return true;
      }
    }
    if (line.rect[1] < height * 0.12) {
      if (/^nanomaterials$/i.test(text)) return true;
      return /^(?:received|revised|accepted|published(?: online)?):\s*\d{1,2}\s+[A-Za-z]+\s+\d{4}$/i.test(text);
    }
    return line.rect[1] > height * 0.90 &&
      /^\p{L}[\p{L}\s.&-]{0,70}\.\s*(?:18|19|20)\d{2}\s*;\s*\d+(?:\(\d+\))?\s*:\s*[a-z]?\d[\da-z‐–-]*\.?$/iu.test(text);
  }

  const citationBox = /^(?:(?:how )?to cite this article|citation)\s*:/i;

  // Publishers often set the whole contact note with a hanging indent.
  // Keep a wrapped name, phone number or contribution note only next
  // to a verified contact in the same small-print column.
  function markContactContinuations(lines,index,text,height,captionLines) {
    const first=lines[index],em=first.size;
    if(!(em>0 && em<=11) || first.rect[1]<=height*.6 || first.tableCell || captionLines.has(first))return;
    const email=text.includes("@") && FulltextText.withoutEmail(text)!==text;
    // The line immediately above a footer email can be a starred
    // professional membership or the beginning of a wrapped phone number.
    // A PDF may store the email before the earlier line.
    if(email && em<=10 && first.rect[1]>height*.72 && !first.rotation && !first.equation){
      for(const note of [lines[index-1],lines[index+1]]){
        if(!note || note.rotation || note.equation || note.tableCell || captionLines.has(note) ||
            Math.abs(note.size-em)>em*.12 || Math.abs(note.rect[0]-first.rect[0])>2*em ||
            first.rect[1]-note.rect[3]<-.15*em || first.rect[1]-note.rect[3]>.8*em)continue;
        const prefix=FulltextText.plain(note.text).trim();
        if(/^[*⁎∗†‡]\s*(?:\p{Lu}[\p{L}’'-]{1,32} ){1,6}Society (?:Senior )?Member\.?$/u.test(prefix) ||
            /^(?:[*⁎∗†‡#]|\d{1,2})?\s*To whom (?:any )?correspondence should be addressed[.:;]\s*(?:phone|tel(?:ephone)?\.?|fax)\s*:\s*\+?\d[\d()\s.–-]{3,30}$/i.test(prefix))
          note.identifier=true;
      }
    }
    if(!email && !/\bcorresponding authors?\b/i.test(text))return;
    let last=first;
    for(const next of lines.slice(index+1,index+5)){
      const gap=next.rect[1]-last.rect[3];
      if(next.tableCell || captionLines.has(next) || gap<-.2*em || gap>em ||
          Math.abs(next.rect[0]-first.rect[0])>3*em || Math.abs(next.size-em)>em*.16)break;
      const part=FulltextText.plain(next.text).trim();
      const name=email && last===first &&
        /^\(\s*(?:\p{Lu}\.\s*-?\s*){1,4}(?:\(\p{Lu}[\p{L}’'-]+\)\s+)?\p{Lu}[\p{L}\p{M}’'-]+(?:\s+\p{Lu}[\p{L}\p{M}’'-]+)?\s*\)[.,;]?$/u.test(part);
      const phone=/^(?:fax|tel(?:ephone)?\.?)\s*:\s*\+?\d[\d()\s.–-]{5,28}\d[.;]?$/i.test(part);
      const note=part.replace(/^(?:\d{1,2}|[*†‡#⁎∗])\s*/u,"");
      const equal=/^Equal contributions?\.?$/i.test(note) ||
        /^(?:These|Both|The (?:first )?(?:two|three|four)) authors (?:have )?contributed? equally to (?:this|the) (?:work|article|paper|study|research)\.?$/i.test(note);
      const byline=/^(?:co[- ]first|joint first|co[- ]senior|senior|lead|first) authors?[.]?$/i.test(note) &&
        /^(?:<sup>[\d*†‡]+<\/sup>|\d{1,2}\s|[*†‡#⁎∗])/.test(next.text);
      if(!name && !phone && !equal && !byline)break;
      first.identifier=next.identifier=true;
      if(equal)break;
      last=next;
    }
  }

  // Independently typeset mastheads often have two text layers, or a
  // logo split into several lines. A short word on its own is not enough:
  // require the same imprint elsewhere, duplicate ink, or a paired toolbar.
  function publisherMarks(lines,height,header) {
    const plain=l=>FulltextText.plain(l.text).trim();
    const key=l=>plain(l).toLowerCase().replace(/[\s-]+/g,"");
    // A folio and a volume/issue label at opposite ends of the same
    // baseline corroborate a running title. An isolated "Issue" or a
    // numbered heading does not establish this, even near the top.
    const rail=header.filter(l=>!l.rotation && !l.equation && !l.tableCell &&
      l.rect[3]<height*.065 && l.size>0 && l.size<=11);
    for(const side of rail){
      if(!/^(?:Vol\.|Issue)\s*\d{1,4}$/i.test(plain(side)))continue;
      const em=side.size;
      const row=rail.filter(l=>Math.abs(l.rect[1]+l.rect[3]-side.rect[1]-side.rect[3])<em*.56 &&
          Math.abs(l.size-em)<.17*em).sort((a,b)=>a.rect[0]-b.rect[0]);
      if(row.length!==3 || row[1]===side || !/^\d{1,5}$/.test(plain(row[0]===side?row[2]:row[0])) ||
          row[1].rect[0]-row[0].rect[2]<em || row[2].rect[0]-row[1].rect[2]<em ||
          row[2].rect[0]-row[0].rect[2]<em*24 || !/^[A-Z]/.test(plain(row[1])) ||
          !/(?:[A-Za-z]+\s+){3}/.test(plain(row[1])) || /[.!?:;]$/.test(plain(row[1])))continue;
      for(const l of row)l.identifier=true;
    }
    for(const l of header){
      if(l.rotation || l.tableCell || l.equation || !(l.size<=11) || l.rect[3]>height*.18)continue;
      if(/^JOURNAL OF [A-Z &,-]{8,100}\.\s*(?:19|20)\d\d,\s*\d{1,4}\s*\(\d{1,3}\)\s*:\s*\d{1,6}\s*[-–]\s*\d{1,6}$/.test(plain(l)))
        l.identifier=true;
    }
    const footer=lines.filter(l=>l.rect[1]>height*.8 && !l.rotation);
    const names=new Set(),imprints=new Map();
    for(const l of footer){
      const t=plain(l);
      const m=t.match(/\b(?:www\.)?[\w.-]+\.[a-z]{2,}\/journals?\/([a-z][\w-]{2,45})\/?(?:[?#]\S*)?$/i);
      if(m)names.add(m[1].toLowerCase().replace(/-/g,""));
      // Match the full journal name, year, volume and page range. The
      // folio can sit on either side of the separator on alternate pages.
      const issue=t.includes("|") && t.match(/^(?:\d{1,7}\s*\|\s*)?([\p{L}][\p{L}. &-]{2,50}),\s*(?:19|20)\d\d,\s*\d{1,4},\s*\d{1,7}[–−-]\d{1,7}(?:\s*\|\s*\d{1,7})?$/u);
      if(issue)imprints.set(issue[1].trim(),l.size);
    }
    // A logo can share a name with a research topic. Require its other
    // occurrence in an actual issue line or a centred publisher address.
    const journals=new Set(),domains=new Map();
    for(const l of header){
      if(l.rotation || l.equation || l.size>10)continue;
      const t=plain(l),issue=t.match(issueLine);
      if(issue)journals.add(issue[1].toLowerCase().trim());
      const url=t.match(/^Available online at (?:https?:\/\/)?(?:www\.)?([a-z0-9-]{4,40})\.(?:com|org|net)\/?$/i);
      if(url)domains.set(url[1].toLowerCase(),l);
    }
    const doiNeighbour=(l,v)=>v && !v.rotation && Math.abs(l.rect[0]-v.rect[0])<l.size &&
      Math.abs(l.size-v.size)<l.size*.16 && Math.abs(l.rect[1]-v.rect[1])<=l.size*1.9 &&
      /^(?:DOI:?\s*|https?:\/\/(?:dx\.)?doi\.org\/)10\.\d{4,9}\/\S+$/i.test(plain(v));
    for(const [i,l] of header.entries()){
      if(l.rotation || l.equation || l.tableCell)continue;
      const t=plain(l);
      if(t.length>64)continue;
      if(l.size<=10 && (/^[A-Z][\p{L}&.-]{1,15}(?: [\p{L}&.-]{1,12}){0,2} Press$/u.test(t) &&
          doiNeighbour(l,header[i-1]) ||
          /^\p{Lu}[\p{L} &.-]{2,42} \d{1,4}, \d{1,7}[–−-]\d{1,7} \((?:19|20)\d\d\)$/u.test(t) &&
          doiNeighbour(l,header[i+1])))l.identifier=true;
      if(l.rect[1]>height*.14)continue;
      // Some mastheads combine a large wordmark on the left with an
      // issue/DOI and copyright stack on the right. The word alone,
      // a nearby sentence, or a body-size label is not sufficient.
      if(/^journal$/i.test(t) && l.size>=14 && l.rect[1]<height*.1 &&
         header.some(d=>d.rect[0]>l.rect[2]+l.size*3 && d.size*1.8<l.size &&
           Math.abs(d.rect[3]-l.rect[1])<l.size &&
           /^(?:DOI:?\s*|https?:\/\/(?:dx\.)?doi\.org\/)10\.\d{4,9}\/\S+$/i.test(plain(d)) &&
           header.some(c=>c.rect[1]>=d.rect[3]-.25 && c.rect[1]-d.rect[3]<d.size &&
             Math.abs(c.rect[2]-d.rect[2])<d.size && /^©\s*(?:19|20)\d\d\s+\S/.test(plain(c)))))
        l.identifier=true;
      if(l.size<=10 && t===t.toUpperCase() && journals.has(t.toLowerCase()))l.identifier=true;
      // Split wordmarks may use two different font sizes. Require the
      // complete journal name to occur in the issue line on this page.
      const nextWord=header[i+1];
      if(nextWord && /^[A-Z][A-Z &-]{2,36}$/.test(t) && !nextWord.rotation && !nextWord.equation &&
          /^[A-Z][A-Z &-]{2,36}$/.test(plain(nextWord)) && nextWord.rect[1]>l.rect[1] &&
          nextWord.rect[1]-l.rect[3]<l.size*.6 && Math.abs(l.rect[0]-nextWord.rect[0])<l.size &&
          journals.has((t+" "+plain(nextWord)).toLowerCase()))l.identifier=nextWord.identifier=true;
      const web=domains.get(t.toLowerCase());
      if(web && l.size>web.size*1.25 && web.rect[3]<=l.rect[1] && l.rect[1]-web.rect[3]<l.size &&
         Math.abs(l.rect[0]+l.rect[2]-web.rect[0]-web.rect[2])<l.size)l.identifier=true;
      if(imprints.has(t) && (l.rect[1]<height*.06 ||
         l.rect[1]<height*.1 && l.size>imprints.get(t)*1.5))l.identifier=true;
      if(l.size>=12 && (l.bold || l.italic) && names.has(key(l)))l.identifier=true;
      if(/^journal of$/i.test(t) && l.rect[1]<height*.085){
        const title=[l];
        for(const next of header.slice(i+1,i+4)){
          const a=title.at(-1);
          if(next.rect[1]<=a.rect[1] || next.rect[1]-a.rect[3]>l.size*.8 ||
              Math.abs(next.rect[0]-l.rect[0])>l.size || Math.abs(next.size-l.size)>l.size*.12 ||
              !/^[A-Z][\p{L} &-]{1,55}$/u.test(plain(next)))break;
          title.push(next);
          const word=title.map(key).join("");
          if(header.some(v=>!title.includes(v) && key(v)===word))
            for(const item of title)item.identifier=true;
        }
      }
      if(!/^[\p{L} -]{4,36}$/u.test(t) || !/^[A-Z][A-Z -]+$/.test(t) ||
          l.rect[1]>height*.1)continue;
      // A hidden typesetting layer at the same location must never punch
      // a hole in the visible banner. Keep a single searchable label.
      const front=header.find(v=>v!==l && !v.rotation && v.size>l.size*1.12 &&
        v.rect[0]<=l.rect[0]+1 && v.rect[2]>=l.rect[2]-1 &&
        v.rect[1]<=l.rect[1]+1 && v.rect[3]>=l.rect[3]-1 && key(v)===key(l));
      if(front){
        l.identifier=front.identifier=true;
        l.shadowOf=front;
        front.preserveInk=true;
      }
    }
    const toolbar=lines.filter(l=>!l.rotation && l.rect[1]<height*.4 && l.size<=12 &&
      /^(?:View|Online|Export|Citation)$/i.test(plain(l)));
    for(const a of toolbar){
      if(!/^View$/i.test(plain(a)))continue;
      const below=(first,re)=>toolbar.find(v=>re.test(plain(v)) && v.rect[1]>first.rect[1] &&
        v.rect[1]-first.rect[3]<a.size*.6 && Math.abs(v.size-a.size)<a.size*.12 &&
        Math.abs(v.rect[0]+v.rect[2]-first.rect[0]-first.rect[2])<a.size);
      const b=below(a,/^Online$/i), c=toolbar.find(v=>/^Export$/i.test(plain(v)) &&
        Math.abs(v.rect[1]-a.rect[1])<a.size*.3 && Math.abs(v.size-a.size)<a.size*.12 &&
        v.rect[0]>a.rect[2] && v.rect[0]-a.rect[2]<a.size*5);
      const d=c && below(c,/^Citation$/i);
      if(b && d)for(const l of [a,b,c,d])l.identifier=true;
    }
  }

  // A capitalized phrase on the middle line of a title can look exactly
  // like two names. Require matching type, alignment and baseline pitch
  // on both sides. Never pull contact details, byline marks or captions
  // into a title. A preposition on a third centred line also outweighs
  // a separate low-confidence region returned by the layout detector.
  function titleContinuations(lines,height) {
    const text=l=>FulltextText.plain(l.text).trim();
    // A title in headline case can start with two noun phrases which
    // parse as a pair of authors. Recover the first line before grouping.
    for(let i=0;i+1<lines.length;i++){
      const a=lines[i],b=lines[i+1],em=a.size;
      // A temperature or field at the end of a long title may have
      // been classified as a stand-alone equation. Check its type,
      // baseline advance, left/center alignment and grammatical link.
      if(b.equation && !a.equation && em>=11 && b.rect[1]<height*.36 &&
         [a,b].every(l=>!l.identifier && !l.rotation && !l.tableCell && !l.ocr &&
           l.bold===a.bold && l.italic===a.italic && Math.abs(l.size-em)<em*.07 &&
           !/@|[=∑√∫≈<>±]|^\(?\d+\)\s*$/u.test(text(l))) &&
         b.rect[1]-a.rect[1]>em*.72 && b.rect[1]-a.rect[1]<em*1.76 &&
         a.rect[2]-a.rect[0]>em*11 && (text(a).match(/\p{L}{3,}/gu)||[]).length>=3 &&
         !/[.?!:]$/.test(text(a)) && (Math.abs(a.rect[0]-b.rect[0])<em*.64 ||
           Math.abs(a.rect[0]+a.rect[2]-b.rect[0]-b.rect[2])<em) &&
         /(?:\b(?:in|of|to|for|at|from|under|between|with|and)\b|\d\s*(?:atm|bar|Pa|kPa|MPa)\b)/i.test(text(a)+" "+text(b)) &&
         /\d+(?:\.\d+)?\s*(?:°\s*[CF]|℃|K|(?:[kMG]?Hz|[kM]?Pa|[mnµμ]?m|[kM]?Oe|[mµμ]?T|eV))\s*$/u.test(text(b)) &&
         (a.bold || em>=12.5 || a.ai?.role==="doc_title" && b.ai===a.ai)){
        b.equation=false;
        b.titlePredecessor=a;
        b.titleContinuation=true;
      }
      // A colon before the subtitle is not a paragraph boundary.
      // Confirm both fragments occupy the same printed title tier and
      // share a margin or centre, away from names and running heads.
      if(em>=12 && b.rect[1]<height*.36 && /:$/.test(text(a)) &&
          /^[A-Z]\p{L}{2,}\s+/u.test(text(b)) && Math.abs(b.size-em)<em*.07 &&
          [a,b].every(l=>!l.identifier && !l.rotation && !l.ocr && !l.tableCell && !l.equation &&
            l.bold===a.bold && l.italic===a.italic && l.rect[2]-l.rect[0]>em*11 &&
            !/(?:<sup>|@|^abstract\b|^keywords?\b|^(?:fig(?:ure)?|table)\.?\s+\d)/i.test(l.text)) &&
          b.rect[1]-a.rect[1]>em*.72 && b.rect[1]-a.rect[1]<em*1.75 &&
          (Math.abs(a.rect[0]-b.rect[0])<em*.62 || Math.abs(a.rect[0]+a.rect[2]-b.rect[0]-b.rect[2])<em) &&
          (a.ai?.role==="doc_title" && b.ai?.role==="doc_title" ||
            em>=14 && text(a).length>=28 && text(b).length>=20 && !/[.!?]$/.test(text(b)))){
        b.titlePredecessor=a;
        b.titleContinuation=true;
      }
      if(!a.identifier || b.identifier || em<12 || b.rect[1]>height*.34 ||
         !/^(?:\p{Lu}[\p{L}-]+\s+){1,3}and(?:\s+\p{Lu}[\p{L}-]+){1,3}$/u.test(text(a)) ||
         !/^(?:of|for|in|from|with|on|by|at|to|and|under)\s/.test(text(b)) ||
         ![a,b].every(l=>!l.rotation && !l.equation && !l.ocr && !l.tableCell &&
           l.bold===a.bold && l.italic===a.italic && Math.abs(l.size-em)<em*.065 &&
           !/<sup>|[;:@*†‡]/.test(l.text) && !/\b(?:department|university|institute|faculty)\b/i.test(l.text)) ||
         b.rect[1]-a.rect[1]<em*.75 || b.rect[1]-a.rect[1]>em*1.8 ||
         a.rect[2]-a.rect[0]<em*14 || b.rect[2]-b.rect[0]<em*6 ||
         Math.abs(a.rect[0]-b.rect[0])>em*.7 && Math.abs(a.rect[0]+a.rect[2]-b.rect[0]-b.rect[2])>em*1.7)continue;
      a.identifier=false;
      b.titlePredecessor=a;
    }
    for(let i=1;i+1<lines.length;i++){
      const a=lines[i-1],b=lines[i],c=lines[i+1],em=b.size;
      if(em<12 || b.rect[1]>height*.34 || a.identifier || c.identifier ||
          !b.identifier && !/^(?:of|for|in|from|with|on|by|at|to|and|under)\s/.test(c.text))continue;
      const dy=b.rect[1]-a.rect[1];
      if(dy<em*.75 || dy>em*1.8 || Math.abs(c.rect[1]-b.rect[1]-dy)>em*.28 ||
          ![a,b,c].every(l=>!l.rotation && !l.equation && !l.ocr && !l.tableCell &&
            l.bold===b.bold && l.italic===b.italic && Math.abs(l.size-em)<em*.065 &&
            l.rect[2]-l.rect[0]>=em*5 && !/<sup>|[,;:@*†‡]|[.?!]$/i.test(l.text) &&
            !/^(?:fig(?:ure)?|table|abstract|keywords?|department|institute|university|journal)\b/i.test(l.text)))continue;
      const aligned=(p,q)=>Math.abs(p.rect[0]-q.rect[0])<em*.7 ||
        Math.abs(p.rect[0]+p.rect[2]-q.rect[0]-q.rect[2])<em*1.7;
      if(!aligned(a,b) || !aligned(b,c) || a.rect[2]-a.rect[0]<em*14 ||
         !nonAuthorProseRE.test(text(a)) || !nonAuthorProseRE.test(text(c)))continue;
      if(b.identifier){
        if(!/^(?:\p{Lu}[\p{L}-]*\s+){1,3}and\s+(?:\p{Lu}[\p{L}-]*\s+){1,2}\p{Lu}[\p{L}-]*$/u.test(text(b)) ||
            text(b).length<23 || !/\p{L}{8,}/u.test(text(b)))continue;
        b.identifier=false;
      }
      b.titlePredecessor=a;
      c.titlePredecessor=b;
    }
  }

  // A funding body split across lines can look exactly like a list of
  // authors. Require a funding verb, continuous prose geometry and an
  // actual award number before unmarking an interior line.
  function fundingContinuations(lines) {
    // Read the whole award sentence before deciding that a university
    // begins a new address. The last several lines may all be marked as
    // metadata, even when the grant number was in the previous column row.
    for(const [i,heading] of lines.entries()){
      if(!/^(?:acknowledg(?:e)?ments?|funding(?: sources?)?)\s*[.:]?\s*$/i.test(heading.text) ||
          !heading.rect || heading.rotation || heading.tableCell)continue;
      const first=lines[i+1],em=first?.size;
      if(!first?.rect || !(em>0) || first.rect[1]<heading.rect[3]-.2*em ||
         first.rect[1]>heading.rect[3]+2.8*em || Math.abs(first.rect[0]-heading.rect[0])>2.5*em)continue;
      let sentence=[];
      for(let j=i+1;j<Math.min(i+33,lines.length);j++){
        const line=lines[j],prior=lines[j-1];
        if(!line.rect || line.rotation || line.tableCell || line.equation || line.ocr ||
           Math.abs(line.size-em)>.13*em || Math.abs(line.rect[0]-heading.rect[0])>2.5*em ||
           j>i+1 && (line.rect[1]-prior.rect[3]>em*.95 || line.rect[1]-prior.rect[3]<-.24*em) ||
           /@|https?:|[†‡*]|^\s*(?:<sup>|(?:corresponding author|references|notes|appendix|conflicts? of interest|supporting information)\b)/i.test(line.text))break;
        sentence.push(line);
        // Grant numbers in a university name can resemble a postcode.
        // An award list may end its physical column mid-sentence. Only
        // clear that flag on a full-width continuation with an explicit
        // grant code and a conjunction leading into the next column.
        const next=lines[j+1];
        const grantWrap=sentence.length>=2 && line.identifier && !prior.identifier &&
          Math.abs(line.rect[2]-prior.rect[2])<em && Math.abs(line.rect[0]-prior.rect[0])<em &&
          line.rect[2]-line.rect[0]>14*em && !/[.!?]\s*$/.test(prior.text) &&
          /\b[A-Z]{2,8}-\d{4,10}\b.*,\s+(?:and|or|as well as)(?:\s+the)?\s*$/u.test(line.text) &&
          (!next || next.rect && next.rect[0]>line.rect[2] && next.rect[1]<heading.rect[1] &&
            Math.abs(next.size-em)<em*.13 && !next.bold && !next.tableCell && !next.rotation);
        if(!grantWrap && (!/[.!?]\s*$/.test(line.text) ||
            /\b(?:Nos?|Dr|Prof|Inc|Univ|Ltd)\.\s*$/i.test(line.text)))continue;
        const text=sentence.map(l=>l.text).join(" ");
        if(sentence.length>=2 && !sentence[0].identifier && sentence.some(l=>l.identifier) &&
            /\b(?:thank|acknowledge|support(?:ed)?|funded|sponsored|financed)\b/i.test(text) &&
            /\b(?:grant|project|award|foundation|funds?|program(?:me)?)s?\b/i.test(text) &&
            /\b(?:[A-Z]{0,5}\d{5,}|[A-Z0-9]{2,}-(?:[A-Z0-9]+-)*\d{3,})\b/i.test(text) &&
            !/\b(?:fax|telephone|postal code|zip code|e-?mail|orcid)\b/i.test(text)){
          for(const l of sentence)l.identifier=false;
        }
        sentence=[];
      }
    }
    for(let i=1;i+1<lines.length;i++){
      const l=lines[i],a=lines[i-1],b=lines[i+1],em=l.size;
      if(!l.identifier || a.identifier || !em || [a,l,b].some(v=>v.ocr || v.rotation ||
        v.equation || v.tableCell || !v.rect || Math.abs(v.size-em)>em*.12 ||
        Math.abs(v.rect[0]-l.rect[0])>em*.6 || /@|<sup>|[†‡*]/u.test(v.text)))continue;
      const gap=(p,q)=>q.rect[1]-p.rect[3];
      if([gap(a,l),gap(l,b)].some(g=>g<-.2*em || g>em*.8) ||
        Math.abs(a.rect[2]-l.rect[2])>em || l.rect[2]-l.rect[0]<em*12)continue;
      if(!/\b(?:supported|funded|financed|sponsored)\s+by\b/i.test(a.text) ||
          /[.!?]\s*$/u.test(a.text) ||
          !/^[\p{Lu}][\p{L}& ’'-]{12,110}\p{L}$/u.test(l.text) ||
          !/\b(?:Foundation|Commission|Program(?:me)?|Project|Council|Fund|Research|Development|Ministry|Department|Academy)\b/.test(l.text+" "+b.text) ||
          !/\((?:(?:Grant|Project)\s+)?(?:Nos?\.?\s*)?(?=[\w/-]{4,24}\))(?=[\w/-]*\d)[\w/-]+\)\s*[.,;]?$/i.test(b.text))continue;
      l.identifier=false;
    }
  }

  const ccLicenceLine=/^licen[cs]e\s*\(?\s*https?:\/\/creativecommons\.org\/licenses\/by(?:-nc)?(?:-nd|-sa)?\/\d\.\d\/?\s*\)?\.?$/i;
  const ccWords=new Set(("this the a an is of under terms and conditions work article material open access "+
    "licensed distributed reprinted creative commons attribution cc by nc nd sa international unported "+
    "noncommercial noderivatives noderivs sharealike").split(" "));
  function ccNoticeFragment(text){
    // Check the whole intervening line. A sentence can mention a licence
    // while also reporting a measurement that must reach the translator.
    const s=text.trim().replace(/^on behalf of [^.]{1,90}\.\s+/i,"").toLowerCase();
    return /\b(?:cc|creative|attribution|licensed|distributed|international|unported)\b/.test(s) &&
      s.split(/[\s()‑–-]+/).every(w=>!w || ccWords.has(w) || /^\d\.\d$/.test(w));
  }

  // Version numbers and paths in a Creative Commons link are metadata.
  // A separate measured value makes the line unsafe to keep as a notice.
  function ccContainsQuantity(text){
    const words=text.replace(/https?:\/\/[^\s)]+/gi," ");
    return /\d/.test(words) && !FulltextText.measurementTerms(words).next().done;
  }
  function ccAttributionNotice(text){
    const label=/\bCreative Commons Attribution\b/i.exec(text);
    if(!label || ccContainsQuantity(text))return false;
    // A standalone notice may end with terms of use. Validate its lead-in
    // instead of treating every sentence mentioning the licence as metadata.
    return /^(?:©|copyright\b|original content from\b)/i.test(text) ||
      ccNoticeFragment(text.slice(0,label.index+label[0].length));
  }

  // Do not infer a corporate affiliation from a list of institution
  // names. A superscript on a byline, a matching address, and the next
  // contact row in the same column supply independent evidence.
  function contactPairs(lines,height,captions){
    const close=(a,b,em)=>!!b && !captions.has(b) && !b.equation && !b.rotation && !b.tableCell &&
      Math.abs(a.rect[0]-b.rect[0])<em && b.rect[1]>a.rect[1] &&
      b.rect[1]-a.rect[3]>-.12*em && b.rect[1]-a.rect[3]<1.7*em;
    for(const [i,byline] of lines.entries()){
      if(!byline.identifier || byline.rect[1]>.37*height || !byline.text.includes("<sup>"))continue;
      const ids=new Set(Array.from(byline.text.matchAll(/<sup>(\d{1,2})<\/sup>/g),m=>m[1]));
      if(ids.size<2 || !/[\p{L}’'-]+ [\p{Lu}][\p{L}’'-]+/u.test(byline.text))continue;
      let last=byline;
      const group=new Set(),addresses=[];
      for(let j=i+1;j+1<lines.length && addresses.length<ids.size;j+=2){
        const a=lines[j],b=lines[j+1],em=a.size;
        if(!(em>=4 && em<byline.size*.9) || Math.abs(b.size-em)>.12*em ||
           !close(last,a,em) || !close(a,b,em) || !b.identifier ||
           !/^e-?mail\s*:\s*\S+@\S+\.\S+$/i.test(FulltextText.plain(b.text).trim()))break;
        const label=/^<sup>(\d{1,2})<\/sup>\s*\p{Lu}/u.exec(a.text);
        if(!label || !ids.has(label[1]) || group.has(label[1]) ||
           !/,[^,]{1,100},[^,]{2,80};\s*$/.test(a.text))break;
        addresses.push(a);
        group.add(label[1]);
        last=b;
      }
      if(addresses.length>=2)for(const a of addresses)a.identifier=true;
    }
  }

  // Keep a compact citation/DOI panel beside an abstract in its
  // original type. Validate each row separately: a sentence between
  // anchors is still prose and must never be hidden by the interval.
  function publicationPanel(lines,height,captions,sideways){
    const words=l=>FulltextText.plain(l.text).trim();
    const citation=/^[A-Z][\p{L}\s.,&-]{3,65}\s(?:19|20)\d\d\.\s*\d{1,4}:\s*\d{1,6}[-–]\d{1,6}\.?$/u;
    if(sideways){
      for(const l of lines){
        if(l.size>10 || captions.has(l) || l.rect[1]>height*.08 && l.rect[3]<height*.92)continue;
        const s=words(l),download=/^(.*?)\s+Downloaded from (?:[\w-]+\.)+[a-z]{2,}\.?$/i.exec(s);
        if(download && citation.test(download[1]) ||
           /^Access provided by .{2,100} on \d{1,2}\/\d{1,2}\/(?:\d\d)?\d\d\.\s*For personal use only\.?$/i.test(s))
          l.identifier=true;
      }
      return;
    }
    for(const [i,anchor] of lines.entries()){
      const em=anchor.size;
      if(em<=10 && anchor.rect[1]>.88*height && !captions.has(anchor) &&
         /^Download by:\s*\[[^\]]{2,80}\]$/i.test(words(anchor))){
        const time=lines.find(l=>Math.abs(l.rect[1]-anchor.rect[1])<.3*em &&
          Math.abs(l.size-em)<.1*em && l.rect[0]-anchor.rect[2]>em &&
          /^Date:\s*\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d\d,\s*At:\s*\d\d:\d\d$/.test(words(l)));
        if(time)anchor.identifier=time.identifier=true;
      }
      if(!(em>0 && em<=10) || !/^This article['’]s doi:$/i.test(words(anchor)))continue;
      const contact=lines[i+1];
      if(!contact || !/^10\.\d{4,9}\/\S+$/i.test(words(contact)))continue;
      const panel=lines.slice(Math.max(0,i-5),i+4);
      if(panel.length!==9 || !citation.test(words(panel[0])) ||
         !/^First published online\b.{0,72}\bon$/i.test(words(panel[1])) ||
         !/^[A-Z][a-z]{2,8} \d{1,2}, (?:19|20)\d\d$/.test(words(panel[2])) ||
         !/^[A-Z][\p{L}\s.,&-]{3,75} is online at$/u.test(words(panel[3])) ||
         !/^(?:[\w-]+\.)+[a-z]{2,}$/i.test(words(panel[4])) ||
         !/^Copyright\s*©c?\s*(?:19|20)\d\d\s+by\s+[\p{L}\s.,&-]+$/iu.test(words(panel[7])) ||
         !/^All rights reserved\.?$/i.test(words(panel[8])))continue;
      if(panel.some((l,j)=>captions.has(l) || l.equation || l.tableCell || l.rotation ||
          Math.abs(l.size-em)>.12*em || Math.abs(l.rect[0]-anchor.rect[0])>.7*em ||
          l.rect[2]-l.rect[0]>26*em || j>0 && (l.rect[1]<=panel[j-1].rect[1] ||
          l.rect[1]-panel[j-1].rect[3]>1.6*em)))continue;
      for(const l of panel)l.identifier=true;
    }
  }

  function markPublicationIdentifiers(lines, height,sideways=false) {
    // Download wrappers contain a citation and institutional access
    // notice. The actual article starts on the following page.
    if(lines.some(l=>/^This article was downloaded by\b/i.test(l.text)) &&
       lines.some(l=>/^PLEASE SCROLL DOWN FOR ARTICLE\b/i.test(l.text)) &&
       lines.some(l=>/^Publication details,\s*including instructions/i.test(l.text))){
      for(const l of lines)l.identifier=true;
      return;
    }
    // A sparse publisher cover often repeats the title on the next
    // page. Keep the title translatable and retain the surrounding
    // wordmark, access badge, navigation and citation in their own ink.
    if(lines.some(l=>/^To cite this article\s*:/i.test(l.text)) &&
       lines.some(l=>/^View the article online\b/i.test(l.text)) &&
       lines.some(l=>/\bdownloaded from (?:the )?IP\b/i.test(l.text))){
      // A linked bibliography in a narrow sidebar has underlines in
      // the vector artwork. Keep those links and author names intact.
      // The title on the left still participates in translation.
      const side=lines.find(l=>/^Related content$/i.test(l.text.trim()) && l.rect[1]<height*.3 &&
        lines.some(v=>/^Recent citations$/i.test(v.text.trim()) && v.rect[1]>l.rect[3] &&
          v.rect[1]<height*.6 && Math.abs(v.rect[0]-l.rect[0])<l.size) &&
        lines.some(v=>/^To cite this article\s*:/i.test(v.text) && v.rect[2]<l.rect[0]));
      if(side){
        let bottom=side.rect[3];
        const sideRows=lines.filter(v=>!v.rotation && !v.ocr && !v.equation && v.size<=side.size &&
          v.rect[0]>=side.rect[0]-.25 && v.rect[0]<side.rect[0]+side.size*3 && v.rect[1]>=side.rect[1]-.25);
        for(const v of sideRows.sort((a,b)=>a.rect[1]-b.rect[1])){
          if(v.rect[1]-bottom>side.size*4)break;
          v.identifier=true;
          bottom=Math.max(bottom,v.rect[3]);
        }
      }
      let published=false;
      if(lines.length<=26 || side)for(const l of lines){
        if(/^To cite this article\s*:/i.test(l.text))published=true;
        if(l.rect[3]<height*.11 && l.size<14 || /^OPEN ACCESS$/i.test(l.text) ||
            published && /^(?:To cite this article|View the article online)\b/i.test(l.text))
          l.identifier=true;
      }
    }
    // A copyright mark is sometimes two superimposed characters at the
    // end of an abstract. Keep the journal's real ink and link rectangle
    // while still translating the sentence that shares that baseline.
    for (let i=0;i<lines.length;i++) {
      const l=lines[i], g=l.glyphBoxes;
      if (!g?.length || l.identifier || l.ocr || l.rotation || l.rect[1]>height*.65 ||
          !/[.?!]\s+(?:<sup>C<\/sup>[V©]|C©|©)\s*(?:19|20)\d{2}\b/.test(l.text)) continue;
      const match=l.text.match(/^(.{8,}[.?!])\s+((?:<sup>C<\/sup>[V©]|C©|©)\s*(?:19|20)\d{2}(?:\s+(?:American Institute of(?: Physics|$)|AIP Publishing|Elsevier|The Authors)\b.*)?)$/);
      if (!match) continue;
      const next=lines[i+1], wrapped=/American Institute of$/.test(match[2]);
      if (wrapped && !(next && /^Physics\.\s*\[?doi:\s*10\./i.test(next.text) &&
          Math.abs(next.rect[0]-l.rect[0])<l.size && next.rect[1]>l.rect[1] &&
          next.rect[1]-l.rect[3]<l.size && Math.abs(next.size-l.size)<l.size*.18)) continue;
      const suffix=FulltextText.plain(match[2]).replace(/\s/g,""), split=g.length-Array.from(suffix).length;
      if (split<=0 || g.slice(split).map(b=>b[0]).join("")!==suffix) continue;
      const piece=(text,boxes,keep)=>({...l,text,glyphBoxes:boxes,rect:boxes.map(b=>b.slice(1,5)).reduce(union),
        identifier:keep,paragraphEnd:true,noExpand:true,equation:false});
      const publisherWrap=/\bElsevier$/.test(match[2]) &&
        /^Science (?:Ltd|B\.V)\.\s*All rights reserved\.?$/i.test(next?.text || "") &&
        Math.abs(next.rect[0]-l.rect[0])<l.size && next.rect[1]>l.rect[1] &&
        next.rect[1]-l.rect[3]<l.size && Math.abs(next.size-l.size)<l.size*.18;
      if (wrapped || publisherWrap) next.identifier=true;
      lines.splice(i++,1,{...piece(match[1],g.slice(0,split),false),imprintTail:true},
        piece(match[2],g.slice(split),true));
    }
    // A publisher masthead is a logo, journal name and URL. Sending the
    // journal name in the title batch can put a second title in this strip.
    const header = lines.filter(l => l.rect[1] < height * .21);
    publisherMarks(lines,height,header);
    for(const l of header){
      // A separate raised full stop drawn inside the opening capital
      // belongs to the publisher's typesetting marks, not the wording.
      if(l.size<12 || !/^<sup>\.<\/sup>[A-Z][a-z]{2,}\s/.test(l.text) ||
          l.text.length<35 || !l.glyphBoxes?.length)continue;
      const [dot,initial]=l.glyphBoxes;
      if(initial && dot[0]==="." && initial[0]===l.text[12] &&
          Math.abs(dot[1]-initial[1])<.15 && dot[3]<initial[3] && dot[2]<initial[2]){
        l.text=l.text.slice(12);
        l.glyphBoxes=l.glyphBoxes.slice(1);
      }
    }
    for(const [i,l] of header.entries()){
      if(!/^Reprints and permissions:?$/i.test(l.text) || l.size>10)continue;
      const row=header.slice(Math.max(0,i-4),i+3).filter(v=>Math.abs(v.size-l.size)<l.size*.12 &&
        Math.abs(v.rect[0]-l.rect[0])<l.size && Math.abs(v.rect[1]-l.rect[1])<5*l.size);
      if(row.some(v=>/^©\s*(?:The )?Authors?(?:\(s\))? (?:19|20)\d{2}/.test(v.text)) &&
         row.some(v=>/permissions\.\w+|^DOI:\s*10\./i.test(v.text)))for(const v of row)v.identifier=true;
    }
    if (header.some(l=>/^(?:View Article Online(?:\s*\/.*)?|Dynamic Article Links.*)$/i.test(l.text))) {
      for (const [i,l] of header.entries()) {
        if (!/^Journal of$/i.test(l.text.trim()) || l.size<11) continue;
        const next=header[i+1];
        if (next && next.rect[1]>l.rect[1] && next.rect[1]-l.rect[3]<l.size &&
            Math.abs(l.rect[0]-next.rect[0])<l.size && Math.abs(l.size-next.size)<l.size*.2 &&
            /^([A-Z][\p{L}-]*\s*){1,5}$/u.test(next.text.trim())) l.identifier=next.identifier=true;
      }
    }
    const banner = header.find(l => /contents lists available at\s*(?:SciVerse\s+)?ScienceDirect/i.test(l.text));
    const homepage = header.find(l => /journal homepage\s*:/i.test(l.text));
    if (banner && homepage && homepage.rect[1] > banner.rect[3]) {
      for (const line of header) {
        if (line.rect[1] >= banner.rect[1] - 1 && line.rect[3] <= homepage.rect[3] + 1 &&
            line.rect[0] <= Math.max(banner.rect[2],homepage.rect[2]) &&
            line.rect[2] >= Math.min(banner.rect[0],homepage.rect[0])) line.identifier = true;
      }
    }
    let citation, caption, imprint, priorLine;
    const journalCover=lines.some(l=>/^ISSN:\s*\d{4}-\d{3}[\dX].*journal homepage:/i.test(l.text)) &&
      lines.some(l=>/^To cite this article:/i.test(l.text));
    const captionLines = new Set();
    for (const line of lines) {
      const plainText = FulltextText.plain(line.text).trim();
      if(journalCover && (line.rect[3]<height*.11 ||
          /^(?:Submit your article to this journal|Article views:\s*\d+|View related articles|Citing articles: \d+ View citing articles|Full Terms & Conditions of access and use can be found at)$/i.test(plainText))) line.identifier=true;
      // A figure credit can run into the next panel's description on the
      // very same line. Do not classify that entire line as page metadata.
      const followsCaption = caption && Math.abs(line.size - caption.size) < line.size * .12 &&
        line.rect[1] > caption.rect[1] && line.rect[1] - caption.rect[3] < line.size * .8 &&
        Math.abs(line.rect[0] - caption.rect[0]) < line.size * 3 && (!caption.paragraphEnd || caption.dehyphenate);
      caption = followsCaption || /^(?:fig(?:ure)?\.?|table|scheme|plate)\s*S?\d+[.:|]?(?:\s|$)/i.test(plainText) ||
        /\((?:reprinted|reproduced|adapted)\s+(?:with|from)\b/i.test(plainText) ? line : undefined;
      if (caption) captionLines.add(line);
      const followsCitation = citation && Math.abs(line.rect[0] - citation.rect[0]) <= line.size * 1.5 &&
        Math.abs(line.size - citation.size) <= Math.max(citation.size * 0.15, 1.2) &&
        line.rect[1] > citation.rect[1] && line.rect[1] <= citation.rect[3] + line.size * 1.2 &&
        !/^(?:abstract|keywords?|1\.?\s+introduction|academic\s+editor|received|copyright)\b/i.test(plainText);
      const startsCitation = citationBox.test(plainText) ||
        (/^citation$/i.test(plainText) && line.rect[2] < 220);
      citation = followsCitation || startsCitation ? line : undefined;
      // A right-aligned publisher imprint may wrap just the final word
      // of the journal title. Use the original embedded type on both rows.
      const followsImprint=imprint && line.rect[1]>imprint.rect[1] &&
        line.rect[1]-imprint.rect[3]<line.size*.85 && Math.abs(line.size-imprint.size)<line.size*.12 &&
        Math.abs(line.rect[2]-imprint.rect[2])<line.size*1.5 &&
        !/[.!?]$/.test(FulltextText.plain(imprint.text).trim()) && /^(?:[A-Z][\p{L}.-]*|and|of)\b/u.test(plainText) &&
        !/^\d|^(?:Abstract|Introduction|Keywords?)\b/i.test(plainText) && plainText.length<100;
      imprint=!caption && (followsImprint ||
        /^(?:©\s*(?:19|20)\d{2}\s+(?:Published by|Elsevier|The Authors)|This journal is ©)/i.test(plainText)) ? line : null;
      line.identifier ||= !!citation || !!imprint || publicationIdentifier(line, height, !!caption);
      // Do not strand a URL scheme at the end of a translated sentence.
      // Reunite it with the domain on the next line so the transport mask
      // can protect the entire link. Standalone DOIs stay on the source.
      if(line.identifier && priorLine && !priorLine.identifier && !citation && !imprint &&
         /[a-z]{3}.*\bhttps?:\/\/$/i.test(priorLine.text) &&
         /^(?:[\w-]+\.)+[a-z]{2,}\/\S+$/i.test(plainText) &&
         line.rect[1]>priorLine.rect[1] && line.rect[1]-priorLine.rect[3]<line.size*.8 &&
         Math.abs(line.rect[0]-priorLine.rect[0])<line.size*2.5 &&
         Math.abs(priorLine.size-line.size)<line.size*.15) {
        line.identifier=false;
        line.joinsURL=true;
        priorLine.paragraphEnd=false;
      }
      if (!line.identifier && priorLine?.identifier && !caption && line.rect[1]<height*.48 &&
          line.rect[1]>priorLine.rect[1] && line.rect[1]-priorLine.rect[3]<line.size &&
          Math.abs(priorLine.size-line.size)<line.size*.15) {
        const preceding=FulltextText.plain(priorLine.text).trim();
        if (/^(?:and|&)\s+\p{Lu}[\p{L}’'.-]+(?:\s+\p{Lu}[\p{L}’'.-]+){1,3}[*†‡]?$/u.test(plainText) &&
            /,\s*(?:\p{Lu}[\p{L}.-]+\s+){1,3}\p{Lu}[\p{L}.-]+/u.test(preceding) &&
            !nonAuthorProseRE.test(plainText)) line.identifier=true;
        if (/^\((?:Presented|Received)\b/i.test(preceding) && !preceding.endsWith(")") &&
            /\b(?:19|20)\d\d\)$/.test(plainText) && /^(?:published|accepted|online|\d{1,2}\s+[A-Z])/i.test(plainText)) line.identifier=true;
      }
      priorLine=line;
    }
    // A footer address can start with several hyphenated initials, wrap
    // to a second line of names, then split the lab and university over
    // several unpunctuated lines. Require both an affiliation and a
    // postal/contact line in the same narrow run before protecting it.
    const authorNames=/^(?:\[[a-z]\]\s*)?(?:(?:(?:Dr|Prof)\.\s+)?(?:[A-Z]\.(?:-?[A-Z]\.)*\s+)+[\p{L}'’–-]+(?:,\s*|$))+$/u;
    for(const [i,first] of lines.entries()){
      if (/^correspondence and(?: requests for materials)?$/i.test(first.text.trim()) && first.size<=10 && !captionLines.has(first)) {
        const run=[first];
        for(const next of lines.slice(i+1,i+9)) {
          if (Math.abs(next.size-first.size)>first.size*.15 || Math.abs(next.rect[2]-first.rect[2])>first.size*2 ||
              next.rect[1]<=run.at(-1).rect[1] || next.rect[1]-run.at(-1).rect[3]>first.size ||
              next.text.length>62 || captionLines.has(next)) break;
          run.push(next);
        }
        const note=run.map(l=>FulltextText.plain(l.text)).join(" ");
        if (/requests for materials.*(?:addressed|sent) to/i.test(note) && note.includes("@"))
          for (const l of run) l.identifier=true;
      }
      if(first.rect[1]<height*.54 || first.size>11 || captionLines.has(first))continue;
      const heading=FulltextText.plain(first.text).trim();
      // A byline may include job titles between the names and affiliation.
      // For this form require both a statement of affiliation and an email.
      const role=first.rect[1]>height*.68 && first.size<=10 && !first.tableCell && !first.rotation && !first.equation &&
        /,\s*(?:research (?:assistant|associate|scientist)s?|(?:(?:assistant|associate) )?professors?)\b/i.exec(heading);
      const staff=role && authorNames.test(heading.slice(0,role.index).replace(/\s+and\s+/g,", "));
      if(!staff && !authorNames.test(heading))continue;
      const run=[first];let institution=false;
      for(const next of lines.slice(i+1,i+10)){
        const v=FulltextText.plain(next.text).trim(),prev=run.at(-1);
        if(staff && (next.tableCell || next.rotation || next.equation ||
            /^(?:fig(?:ure)?\.?|table|scheme|funding|acknowledg(?:e)?ments?)\b/i.test(v)))break;
        if(captionLines.has(next) || next.rect[1]<=prev.rect[1] ||
           next.rect[1]-prev.rect[3]>first.size*.95 || Math.abs(next.rect[0]-first.rect[0])>first.size*2.2 ||
           Math.abs(next.size-first.size)>first.size*.12 ||
           /^(?:abstract|introduction|references|keywords?|the orcid|doi\b)|\b(?:were|was|funded|supported)\b/i.test(v))break;
        run.push(next);
        if(/\b(?:university|institute|laboratory|school of|department of|research cent(?:er|re)|college of)\b/i.test(v))institution=true;
        if(!institution)continue;
        const mail=FulltextText.withoutEmail(v)!==v;
        if(staff ? mail && /\b(?:is|are) (?:both )?with\b/i.test(run.map(l=>FulltextText.plain(l.text)).join(" ")) :
            mail || /\b\d{4,7}\b/.test(v)){
          for(const l of run)l.identifier=true;
          break;
        }
      }
    }
    // Allow an affiliation list to remain beside its number markers and
    // email addresses. Do not flow it into an abstract that starts below.
    const biographies=FulltextReading.biographies(lines);
    let affiliation;
    for (const [index, line] of lines.entries()) {
      const text = FulltextText.plain(line.text).trim();
      // Contact addresses may wrap at a dot in a narrow sidebar. Neither
      // half should be sent to a provider or overwritten by a partial label.
      const previous = lines[index - 1];
      markContactContinuations(lines,index,text,height,captionLines);
      if (!captionLines.has(line) && /^Journal of .{2,80} is copyrighted by\b/i.test(text)) {
        for(const next of lines.slice(index,index+4)){
          if(next!==line && (next.rect[1]<=line.rect[1] || next.rect[1]-line.rect[3]>line.size*3 ||
             Math.abs(next.rect[0]-line.rect[0])>line.size*2 ||
             !/^(?:Redistribution of journal material|copyright\.?\s+For more information|https?:\/\/)/i.test(next.text)))break;
          next.identifier=true;
        }
      }
      if (!captionLines.has(line) && previous && /^©\s*Springer Science\+Business$/i.test(previous.text) &&
          /^Media,\s*LLC (?:19|20)\d\d\.?$/i.test(text) && line.rect[1]>=previous.rect[3]-line.size*.2 &&
          line.rect[1]-previous.rect[3]<line.size && Math.abs(previous.rect[0]-line.rect[0])<line.size) {
        previous.identifier=line.identifier=true;
      }
      // A small-caps label in the margin can be smaller than every line
      // below it. Require a complete DOI or licensing clause in that lane,
      // and stop before the next heading or any text from another column.
      if (!captionLines.has(line) && /^(?:CITATION|COPYRIGHT)$/.test(text) &&
          line.rect[0]<height*.25 && line.rect[2]-line.rect[0]<line.size*14) {
        const citation=text==="CITATION",lane=[line];
        for(const next of lines.slice(index+1,index+21)){
          const last=lane.at(-1);
          if(next.rect[1]<=last.rect[1] || next.rect[1]-last.rect[3]>next.size*.95 ||
             Math.abs(next.rect[0]-line.rect[0])>next.size || next.rect[2]-next.rect[0]>next.size*24 ||
             Math.abs(next.size-(lane[1]?.size||next.size))>next.size*.12 ||
             captionLines.has(next) || /^(?:abstract|keywords?|references|copyright|introduction)\b/i.test(next.text))break;
          lane.push(next);
          const complete=citation ? /^doi\s*:\s*10\.\d{4,9}\/\S+/i.test(next.text) :
            /(?:these terms|this licen[cs]e)\.\s*$/i.test(next.text);
          if(!complete)continue;
          const body=lane.slice(1).map(l=>l.text).join(" ");
          if(citation ? /\b(?:19|20)\d{2}\b/.test(body) :
              /^©\s*(?:19|20)\d{2}\b.*\bCreative Commons Attribution\b/i.test(body)){
            for(const l of lane)l.identifier=true;
          }
          break;
        }
      }
      if (/@[\w.-]*\.\s*$/.test(previous?.text || "") && /^[\w-]+(?:\.[\w-]+)+\b/.test(text) &&
          Math.abs(line.rect[1] - previous.rect[3]) < line.size) {
        previous.identifier = line.identifier = true;
      }
      if (!captionLines.has(line) && /^Academic Editors?\s*:/i.test(text)) {
        line.identifier=true;
        const next=lines[index+1];
        if(next && Math.abs(next.rect[0]-line.rect[0])<line.size &&
            next.rect[1]>line.rect[1] && next.rect[1]-line.rect[3]<line.size*1.3 &&
            /^\p{Lu}[\p{L}’'.-]+(?:\s+\p{Lu}[\p{L}’'.-]+){0,3}$/u.test(next.text) &&
            !/^(?:Abstract|Keywords?|Introduction|Article|Research)\b/i.test(next.text))next.identifier=true;
      }
      // A copyright notice can start a line earlier than the license
      // itself, with the publisher's name breaking across the two.
      const publisherNotice=/^©\s*(?:19|20)\d{2}\s+The Author(?:s|\(s\))?\. .*\bpublished by\b/i.test(text);
      if (!captionLines.has(line) && (publisherNotice ||
          /creative commons attribution|^Licensee\s+[A-Z]+,|^This (?:work is licensed under|article is licensed under|(?:article )?is an open[- ]access article)/i.test(text))) {
        const rows=[line];
        let margin=line.rect[0];
        const licenseEnd=t=>/(?:properly cited\.|(?:^|\/)(?:licenses\/)?(?:by[-a-z]*\/)?\d\.\d\/?\)?\.?)\s*$/i.test(t);
        for(const next of lines.slice(index+1,index+10)){
          const last=rows.at(-1);
          if(licenseEnd(last.text))break;
          // A short last line can align left, right, or centrally. A complete
          // label and URL identify that line, never a paragraph above it.
          if(ccLicenceLine.test(next.text.trim())) {
            const sameLeft=Math.abs(next.rect[0]-margin)<=line.size*2;
            const inset=next.rect[0]>margin+line.size*2 &&
              (Math.abs(next.rect[2]-last.rect[2])<=line.size ||
               Math.abs(next.rect[0]+next.rect[2]-last.rect[0]-last.rect[2])<=line.size*2);
            const gap=next.rect[1]-last.rect[3];
            if(captionLines.has(next) || !(sameLeft || inset) || gap< -line.size*.2 ||
               gap>line.size*1.4 || Math.abs(next.size-line.size)>line.size*.15)break;
            next.identifier=true;
            for(let j=rows.length-1;j>=0;j--){
              const part=rows[j];
              const opening=j===0 && (publisherNotice || /^Licensee\s+[A-Z]+,/i.test(text));
              if(captionLines.has(part) || !(opening || ccNoticeFragment(part.text)))break;
              part.identifier=true;
            }
            break;
          }
          // The CC badge can indent the first two lines. The remaining
          // lines still share the right margin and the final license URL.
          if(margin===line.rect[0] && /^This (?:work|article) is licensed under/i.test(text) &&
             margin-next.rect[0]>line.size*2 && margin-next.rect[0]<line.size*7 &&
             (Math.abs(next.rect[2]-line.rect[2])<line.size &&
              /^(?:unless|or|the|in|this|material)\b/i.test(next.text) ||
              /^visit\s+https?:\/\/creativecommons\.org\//i.test(next.text)))margin=next.rect[0];
          if(next.rect[1]<=last.rect[1] || next.rect[1]-last.rect[3]>line.size*1.4 ||
              Math.abs(next.size-line.size)>line.size*.15 || Math.abs(next.rect[0]-margin)>line.size*2 ||
              /^(?:abstract|keywords?|references|fig(?:ure)?\.? \d|table \d)/i.test(next.text))break;
          if(/creativecommons\.org\/licenses\/$/i.test(last.text) &&
              /^by[-a-z]*\/\d\.\d\/?\)?,\s+which permits\b.+\bproperly cited\.(?:\s*\[DOI:\s*10\.\d{4,9}\/\S*)?$/i.test(next.text)){
            rows.push(next);
            break;
          }
          if(/creativecommons\.org\//i.test(last.text) &&
             !/^(?:licenses\/)?(?:by[-a-z]*\/)?\d\.\d\/?\)?\.?$/i.test(next.text))break;
          rows.push(next);
        }
        const complete=rows.some(l=>/creativecommons\.org\//i.test(l.text)) ||
          licenseEnd(rows.at(-1).text) && /Creative Commons Attribution/i.test(rows.map(l=>l.text).join(" "));
        if(complete && !rows.some(l=>ccContainsQuantity(l.text))){
          for(const l of rows)l.identifier=true;
        }
      }
      if (!captionLines.has(line) && /(?:^publisher['’]s note\b|springer nature remains neutral)/i.test(text)) {
        line.identifier = true;
        let prevNote = line;
        for (const l of lines.slice(index + 1, index + 5)) {
          if (Math.abs(l.size - line.size) > line.size * 0.15 ||
              Math.abs(l.rect[0] - line.rect[0]) > line.size * 2 ||
              l.rect[1] - prevNote.rect[3] > line.size * 1.2) break;
          l.identifier = true;
          prevNote = l;
          if (/\.\s*$/.test(FulltextText.plain(l.text))) break;
        }
      }
      if(biographies.has(line)){
        affiliation=undefined;
        line.biography=true;
        line.text=line.text.replace(/(?<=[\p{L}])#x0*201[01];(?=\p{L})/giu,"-");
        continue;
      }
      const continues = affiliation && line.rect[1] > affiliation.rect[1] &&
        line.rect[1] - affiliation.rect[3] < line.size * 0.7 &&
        Math.abs(line.rect[0] - affiliation.rect[0]) < line.size * 4 &&
        Math.abs(line.size - affiliation.size) < line.size * 0.1 &&
        !/^(?:abstract|keywords?|introduction|article info|highlights?)\b/i.test(text);
      const author = lines[index-1];
      // "from the / corresponding author." often ends the data
      // availability statement. A genuine contact line remains native.
      if(author && /^corresponding authors?(?: and [a-z ]{3,60})?[.]$/i.test(text) &&
         /\b(?:(?:on|upon)\s+(?:reasonable\s+)?request\s+from|by contacting)\s+(?:the|a)\s*$/i.test(author.text) &&
         Math.abs(line.rect[0]-author.rect[0])<line.size*1.5 &&
         Math.abs(line.rect[1]-author.rect[3])<line.size*.8 && !author.identifier && !line.bold) {
        line.identifier=false;
        affiliation=undefined;
        continue;
      }
      const afterNames = author?.identifier && Math.abs(author.rect[0] - line.rect[0]) < line.size &&
        line.rect[1] > author.rect[1] && line.rect[1] - author.rect[3] < line.size &&
        /^(?:[A-Z]\.\s+[\p{L}-]+,\s*)+[A-Z]\.\s+[\p{L}-]+$/u.test(author.text) &&
        /^(?:School|Department|Institute|College|University|Faculty|Laboratory|Center|Centre)\b/.test(text);
      const bottomAffil = line.rect[1] > height * 0.65 && (
        /^<sup>\d{1,2}<\/sup>\s*(?:College|School|Department|Institute|Laboratory|State Key|University|Faculty|Centre|Center|Key Lab|MOE)\b/i.test(line.text) ||
        /^(?:[A-Z][\p{L}.-]+(?:\s+[A-Z][\p{L}.-]+){1,2},\s*)+(?:and\s+[A-Z][\p{L}.-]+(?:\s+[A-Z][\p{L}.-]+){1,2},\s*)?(?:State Key|School|Department|College|University|Institute|Laboratory|Key Lab|Center|Centre)\b/u.test(text));
      // Pillar 6c: Springer-style bottom-left numbered institutional affiliations
      // (e.g., "1 Functional Materials and Components R&D Group, Korea / Institute ... 25440, Republic of Korea").
      if (!bottomAffil && line.rect[1] > height * 0.65 && line.size > 0 && line.size <= 9.5 && !captionLines.has(line) &&
          !line.identifier && /^(?:<sup>\d{1,2}<\/sup>|\d{1,2})\s+\p{Lu}/u.test(line.text)) {
        const affRun = [line];
        for (let k = index + 1; k < Math.min(lines.length, index + 5); k++) {
          const nxt = lines[k], prv = affRun.at(-1);
          if (nxt.rect[1] <= prv.rect[1] || nxt.rect[1] - prv.rect[3] > line.size * 1.1 ||
              Math.abs(nxt.size - line.size) > line.size * 0.16 ||
              Math.abs(nxt.rect[0] - line.rect[0]) > line.size * 3.2 ||
              /^(?:<sup>\d{1,2}<\/sup>|\d{1,2})\s+\p{Lu}/u.test(nxt.text)) break;
          affRun.push(nxt);
        }
        const joined = affRun.map(l => FulltextText.plain(l.text)).join(" ");
        const hasOrg = /\b(?:University|Institute|Laboratory|Department|School|College|Academy|Cent(?:er|re)|R&D\s+Group|Research\s+Group|Division|Faculty)\b/i.test(joined);
        const hasPlace = /\b\d{4,6}\b|\b(?:Republic of Korea|Korea|China|USA|United States|Japan|Germany|United Kingdom|UK|France|Canada|Australia|Sweden|Switzerland|Italy|Spain|India)\b/i.test(joined);
        const hasVerb = /\b(?:was|were|measured|prepared|annealed|showed|investigated|obtained|found)\b/i.test(joined);
        if (hasOrg && hasPlace && !hasVerb) {
          for (const l of affRun) l.identifier = true;
        }
      }
      const institution=/\b(?:University|Universidade|Universidad|School of|Department of|Institutes? of|Instituto|Academy of|Laboratory|College of|Research Cent(?:re|er)|Faculty of|Collaborative Innovation Center)\b/i.test(text);
      const addressMarker=/^<sup>[a-z\d,†*]{1,6}<\/sup>\s*[\p{Lu}]/u.test(line.text);
      const wrappedAddress=institution && (author?.identifier && /^\[(?:[a-z]|\d)\]/i.test(author.text) ||
        !/[.!?]$/.test(text) && lines.slice(index+1,index+3).some(v=>Math.abs(v.size-line.size)<line.size*.15 &&
          v.rect[1]>line.rect[1] && v.rect[1]-line.rect[3]<2*line.size && Math.abs(v.rect[0]-line.rect[0])<2*line.size &&
          /\b(?:University|Institute|Academy)\b.*\d{4,7}\b/.test(v.text)));
      const wrappedDivision=addressMarker && /\bDivision of\b/i.test(text) && /,\s*$/.test(text) &&
        lines.slice(index+1,index+3).some(v=>Math.abs(v.size-line.size)<line.size*.12 &&
          v.rect[1]>line.rect[1] && v.rect[1]-line.rect[3]<line.size && Math.abs(v.rect[0]-line.rect[0])<line.size &&
          /\b(?:University|Institute|Academy|Laboratory)\b.*(?:\d{4,7}\b|E-?mail)/i.test(v.text));
      const affilCue=!captionLines.has(line) && (institution || wrappedDivision ||
          addressMarker && author?.identifier && /\b\d{5,7}\b/.test(text) &&
            /\b(?:Range|Centre|Center|Station|Division|Corporation|Company|Limited|Inc|Ltd|GmbH)\b/.test(text)) &&
        (line.rect[1]<height*.45 || line.rect[1]>height*.69 || addressMarker && line.rect[1]>height*.57) &&
        (wrappedAddress || /^<sup>[^<]{1,8}<\/sup>/.test(line.text) ||
          (/[,，]/.test(text) && (/\b\d{4,7}\b/.test(text) || author?.identifier || /^(?:The )?(?:Key|State|National|Science and Technology|MOE|School|Department|Institute|Faculty|Laboratory|College|Center|Centre)\b/i.test(text)))) &&
        !/\b(?:this study|supported by|funded by|was|were|using|used)\b/i.test(text);
      const contactEnd=previous && /corresponding author|correspondence/i.test(FulltextText.plain(previous.text)) &&
        /^[\p{Lu}][\p{L} -]{1,30}\.?$/u.test(text) && Math.abs(line.rect[1]-previous.rect[3])<line.size*1.7 &&
        Math.abs(line.rect[0]-previous.rect[0])<line.size*4;
      const start = contactEnd || affilCue || afterNames || bottomAffil || (line.rect[1] < height * 0.46 &&
        /^<sup>[^<]{1,8}<\/sup>\s*(?:School|State Key|Department|College|University|Institute|Research|Laboratory|Faculty|Centre|Center|Key Lab|MOE|Universidade|Universidad|Università|Universität|Université|Instituto|Institut|Departamento|Laboratoire|Facultad|Faculdade)\b/i.test(line.text)) ||
        /^\s*[*⁎†‡]?\s*corresponding authors?\b/i.test(text) && !/\b(?:on|upon)\s+(?:reasonable\s+)?request/i.test(text);
      affiliation = start || continues ? line : undefined;
      if (affiliation || FulltextText.isReferencesHeading(text)) line.identifier = true;
      // A solo byline has no second name, comma or affiliation index.
      // Require both a title above it and an institution with an address
      // beneath it. This also keeps the author's original selection layer.
      if (affilCue && author && !captionLines.has(author) &&
          FulltextReading.soloByline(lines[index-2],author,line,height)) author.identifier=true;
      // Two comma-separated names may be much narrower than the centred
      // address below. Require initials / a byline marker and an address.
      if(affilCue && author && !author.identifier && !captionLines.has(author) &&
         author.rect[1]<height*.42 && author.size>=line.size && author.size<line.size*1.9 &&
         line.rect[1]>=author.rect[3]-1 && line.rect[1]-author.rect[3]<line.size*2 &&
         Math.abs(author.rect[0]+author.rect[2]-line.rect[0]-line.rect[2])<author.size*2 &&
         /(?:\b\p{Lu}\.|[∗⁎*†‡]|<sup>)/u.test(author.text) &&
         !nonAuthorProseRE.test(author.text) && !author.equation && !author.tableCell){
        const names=author.text.replace(/<sup>[^<]{1,8}<\/sup>|[∗⁎*†‡]/gu,"").split(",");
        if(names.length===2 && names.every(n=>/^(?:\p{Lu}[\p{L}.’'-]*\s+){1,3}\p{Lu}[\p{L}’'-]+$/u.test(n.trim())))
          author.identifier=true;
      }
      if (affilCue && author && !captionLines.has(author) && line.rect[1]>author.rect[1] &&
          line.rect[1]-author.rect[3]<line.size*2 && author.size<line.size*1.9 &&
          Math.abs(author.rect[0]-line.rect[0])<line.size*3 &&
          /(?:\p{Lu}[\p{L}.-]+\s+\p{Lu}[\p{L}.-]+,|\p{Lu}\.\s*\p{Lu}[\p{L}-]+)/u.test(author.text) &&
          !/\b(?:in|of|the|by|for|with)\b/.test(author.text)) author.identifier=true;
    }
    // The author directory can have separate contact and byline sections.
    // Do not protect contribution statements or ordinary prose about authors.
    for(const [i,line] of lines.entries()){
      if(!line.bold || !/^Authors?$/.test(line.text))continue;
      const next=lines[i+1];
      if(next?.identifier && lines[i+2]?.identifier && next.rect[1]>=line.rect[1] &&
          next.rect[1]-line.rect[3]<line.size && Math.abs(next.rect[0]-line.rect[0])<line.size*2 &&
          lines.slice(Math.max(0,i-28),i).some(l=>l.identifier && /^AUTHOR INFORMATION$/i.test(l.text) &&
            Math.abs(l.rect[0]-line.rect[0])<line.size*3))line.identifier=true;
    }
    // Printed navigation strips are publisher metadata, not body headings.
    // "Access" alone, or a phrase in a paragraph, is not sufficient.
    const navigation=lines.filter(l=>l.rect[3]<height*.4 && !l.rotation &&
      /^(?:Read Online|ACCESS|Metrics & More|Article Recommendations)$/.test(l.text));
    if(new Set(navigation.map(l=>l.text)).size>=3 &&
        Math.max(...navigation.map(l=>l.rect[3]))-Math.min(...navigation.map(l=>l.rect[1]))<height*.09)
      for(const l of navigation)l.identifier=true;
    for(let i=2;i+1<lines.length;i++){
      const l=lines[i];
      if(!l.identifier && l.rect[1]<height*.43 && !captionLines.has(l) &&
         FulltextReading.repeatedByline(lines,i,height))l.identifier=true;
    }
    // A narrow rights notice can span several separate paragraphs and
    // several link rectangles. Keep the publisher's text and links together.
    for(let i=0;i<lines.length;i++){
      const head=lines[i],em=head.size;
      if(!em || em>10 || head.rect[1]>height*.72 || head.rotation || head.tableCell ||
         captionLines.has(head) || !/^Original content from (?:this|the)\b/i.test(head.text))continue;
      const notice=[];
      for(let j=i;j<Math.min(lines.length,i+18);j++){
        const l=lines[j],prev=notice.at(-1);
        if(l.ocr || l.equation || l.tableCell || l.rotation || captionLines.has(l) ||
           Math.abs(l.size-em)>em*.13 || Math.abs(l.rect[0]-head.rect[0])>em*1.55 ||
           prev && (l.rect[1]-prev.rect[1]<em*.52 || l.rect[1]-prev.rect[3]>em*1.3))break;
        notice.push(l);
        if(!/\bDOI\.\s*$/i.test(l.text))continue;
        const s=notice.map(v=>FulltextText.plain(v.text)).join(" ");
        if(/\bCreative Commons\b/i.test(s) && /\b(?:licen[cs]e|attribution)\b/i.test(s))
          for(const v of notice)v.identifier=true;
        break;
      }
    }
    FulltextReading.centeredContacts(lines,height,captionLines);
    FulltextReading.publicationHistory(lines,height,captionLines);
    FulltextReading.addressGroups(lines,height,captionLines);
    FulltextReading.affiliationLabels(lines,height,captionLines);
    FulltextReading.thanksProse(lines);
    fundingContinuations(lines);
    titleContinuations(lines,height);
    if(!sideways){
      contactPairs(lines,height,captionLines);
      FulltextReading.publicationBylines(lines,height,captionLines);
    }
    publicationPanel(lines,height,captionLines,sideways);
  }

  function referenceMarker(text) {
    // Some reference numbers touch the first initial, or precede a
    // sub-entry such as "(a)". Still require author and column evidence.
    const match = text.match(/^(?:\[\s*(\d(?:\s*\d)*)\s*\]|\(\s*(\d(?:\s*\d)*)\s*\)|(\d(?:\s*\d)*)([.)])(?:\s+\p{L}|$)|(\d(?:\s*\d)*)(?=\s*(?:\([a-z]\)\s*)?(?:[A-Z]\.|\p{Lu}[\p{L}’'-]+,\s*\p{Lu}\.)))/u);
    if (match) return {
      number: Number((match[1] || match[2] || match[3] || match[5]).replace(/\s/g, "")),
      format: match[1] ? "[" : match[2] ? "(" : match[4] || "rsc"
    };
  }

  function referenceLines(lines, width, height, continuation) {
    const kept = new Set();
    const heading = lines.find(line => FulltextText.isReferencesHeading(line.text));
    // An explicit heading is a boundary in reading order. A numbered
    // section above it must never borrow the authors, years or sequence
    // numbers below it. The next column can begin higher than the heading.
    const beforeHeading=line=>heading && line!==heading &&
      line.rect[3]<=heading.rect[1]+Math.min(line.size,heading.size)*.2 &&
      line.rect[0]<=heading.rect[0]+Math.max(heading.size*5,width*.12);
    const rows = lines.filter(line => !line.biography && !beforeHeading(line) &&
      line.rect[1] >= height * 0.036 && (line.rect[3] <= height * 0.968 ||
        // Thin-set bibliographies can legitimately reach below the
        // ordinary footer boundary. A year by itself is not sufficient.
        line.rect[3] <= height*.99 && line.size<=10 &&
        /[,.;].{1,64}\b\d{1,5}\s*[–—-]\s*\d{1,5}\s*\((?:18|19|20)\d{2}\)\.?\s*$/.test(line.text)))
      .map(line => {
        const text = FulltextText.plain(line.text).trim();
        // In a bare-number list, a blurred initial can look like a
        // digit: "2 8. Smith". Do not concatenate it to the index.
        const split=heading && line.rect[1]>heading.rect[1] &&
          /^([1-9]\d?)\s+\d\.\s+\p{Lu}[\p{L}'’-]+.*[,;].*\((?:18|19|20)\d\d\)/u.exec(text);
        return {line,text,marker:split?{number:+split[1],format:"rsc"}:referenceMarker(text)};
      }).sort((a, b) => a.line.rect[1] - b.line.rect[1] || a.line.rect[0] - b.line.rect[0]);
    const markers = rows.filter(row => row.marker);
    const similarSize = (a, b) => a / b >= 0.80 && a / b <= 1.25;
    const nearTop = row => row.line.rect[1] <= height * 0.22;
    const endsSection = text => FulltextText.isReferencesHeading(text) ||
      /^(?:appendix(?:\s+[A-Z\d]+)?|supporting information|supplementary (?:material|information)|author contributions?|acknowledg(?:e)?ments?|conflicts? of interest|data availability statement|funding|disclaimer|publisher['’]s note)\s*[:.]?$/i.test(text) ||
      /^(?:disclaimer(?:\s*\/\s*publisher['’]s note)?|publisher['’]s note|acknowledg(?:e)?ments|author contributions?|additional information|conflicts? of interest|data availability(?:\s+statement)?)\b/i.test(text) ||
      citationBox.test(text);
    // Some publishers have no heading, or centre it over the column. Recover
    // the bibliography by column, including continuations above its first
    // number. Require author/year evidence before accepting a bare sequence.
    const evidence = text => /\b(?:18|19|20)\d{2}\b|doi\s*:|10\.\d{4,9}\/|(?<![°º])\b[A-Z]\.(?:[A-Z]\.|[- ]?[A-Z][a-z]+)/u.test(text);
    const anchors = [];
    for (const row of markers) {
      const { line, marker } = row;
      if (marker.number > 999 || marker.number < 1) continue;
      const [x, y] = line.rect;
      const same = other => Math.abs(other.line.rect[0] - x) < line.size * 1.6 &&
        similarSize(other.line.size, line.size);
      if (anchors.some(a => same(a))) continue;
      // An unnumbered section boundary also terminates the local evidence
      // window on pages without an explicit bibliography title.
      const end=rows.find(m=>m.line.rect[1]>y && Math.abs(m.line.rect[0]-x)<=line.size*2.25 &&
        endsSection(m.text))?.line.rect[1] ?? Infinity;
      const entries = markers.filter(m => same(m) && m.marker.format === marker.format &&
        m.line.rect[1] >= y && m.line.rect[1]<end);
      const numbered = entries.some(m => m.marker.number === marker.number + 1);
      const follows = heading && marker.number === 1 && y >= heading.rect[3] - line.size &&
        y < heading.rect[3] + line.size * 7 && heading.rect[0] >= x - line.size * 5 &&
        heading.rect[0] < x + width * 0.35;
      if (!numbered && !follows) continue;
      // A sequence of detached right-aligned equation tags can look like
      // a bibliography if evidence is borrowed from the next column.
      // A split reference number has its author at the same baseline,
      // close to the label and on this side of the gutter.
      if(!follows && !heading && !continuation && marker.format==="(" &&
         x>width*.33 && entries.every(m=>/^\(\s*\d+\s*\)$/.test(m.text)) &&
         !entries.some(m=>rows.some(v=>v.line.rect[0]>=m.line.rect[2]-.2*line.size &&
           v.line.rect[0]<m.line.rect[2]+line.size*1.5 && Math.abs(m.line.rect[3]-v.line.rect[3])<line.size*.4 &&
           /\p{L}{2}/u.test(v.text))) &&
         entries.filter(m=>rows.some(v=>v.line.rect[2]<x && v.line.rect[0]>x-.54*width &&
           v.line.rect[3]>=m.line.rect[1]-1.6*line.size && v.line.rect[1]<=m.line.rect[3]+line.size &&
           (v.line.equation || /[=∂∇≤≥∫√]|<su[bp]>/u.test(v.line.text) ||
             v.line.size<.8*line.size && !/\s/.test(v.text)))).length>=2)continue;
      const lane = rows.filter(m => m.line.rect[1] >= y && m.line.rect[1]<end && m.line.rect[0] >= x - line.size * 2.25 &&
        m.line.rect[0] <= x + line.size * 5 && similarSize(m.line.size, line.size));
      const nextColumn = heading && marker.number > 1 && x > heading.rect[0] + width * 0.12 &&
        markers.some(m => m.marker.format === marker.format && m.marker.number === marker.number - 1 &&
          m.line.rect[0] < x - width * 0.12 && m.line.rect[1] >= heading.rect[3] && evidence(m.text));
      if (follows || (numbered && nextColumn && evidence(row.text)) ||
        (numbered && lane.slice(0, 16).filter(m => evidence(m.text)).length >= 3 &&
        (marker.format === "[" || continuation || heading || entries.length >= 4))) anchors.push(row);
    }
    // Author–year lists can start below the heading, continue at the
    // top of the next column and run onto the next page without a single
    // numbered marker. Verify a lane by surname, year, hanging indent
    // and uniform leading. A year in ordinary prose is never an anchor.
    // A key such as "1985Kös:" may replace the surname. On a page
    // without a heading require multiple keys, years in the entries and
    // the same hanging-indent evidence as an ordinary bibliography.
    const datedKey=/^(?:18|19|20)\d{2}\p{Lu}[\p{L}\p{M}]{1,7}:\s*\p{Lu}/u;
    const keyPage=!anchors.length && rows.filter(m=>datedKey.test(m.text)).length>=3;
    if(!anchors.length && (heading || continuation?.format==="author-year" || keyPage)){
      const byline=/^(?:(?:van|von|de|del|da)\s+)?\p{Lu}[\p{L}\p{M}’'.‐-]{1,38}(?:\s+[\p{L}\p{M}’'‐-]{2,24})?,\s*\p{Lu}\./u;
      const year=/\b(?:18|19|20)\d{2}(?:[a-f]|[–-]\d{2,4})?[.,)]/;
      const anchor=s=>datedKey.test(s) || (heading || continuation?.format==="author-year") && byline.test(s);
      const names=rows.filter(m=>!m.marker && anchor(m.text) && m.line.size>3);
      // Visit the column under the heading before any higher column
      // to its right. Retain top-to-bottom order within each column.
      if(heading){
        const nextColumn=m=>Number(m.line.rect[0]>heading.rect[0]+width*.27);
        names.sort((a,b)=>nextColumn(a)-nextColumn(b));
      }
      const supported=[];
      for(const first of names){
        const [x,y]=first.line.rect,em=first.line.size;
        if(supported.some(z=>Math.abs(z.x-x)<em) || first.line.rotation ||
           heading && !supported.length && (y<heading.rect[3]-.2*em ||
             y>heading.rect[3]+heading.size*5 || Math.abs(heading.rect[0]-x)>width*.29) ||
           (!heading || supported.length) && !nearTop(first) ||
           !heading && !keyPage && !similarSize(continuation.size,em))continue;
        const lane=rows.filter(m=>m.line.rect[0]>=x-.5*em && m.line.rect[0]<x+em*4.2);
        const group=[];
        let anchors=0,indents=0,bottom=y;
        for(const m of lane.slice(lane.indexOf(first))){
          const l=m.line,dx=l.rect[0]-x;
          if(l.rect[1]-bottom>em*1.82 || Math.abs(l.size-em)>em*.16 || endsSection(m.text) ||
             l.rotation || l.tableCell || l.equation || /^(?:fig(?:ure)?\.?|table)\s*\d/i.test(m.text))break;
          if(dx<.62*em && anchor(m.text))anchors++;
          else if(dx>=.62*em)indents++;
          else if(dx<.62*em && !year.test(m.text) && !l.identifier)break;
          group.push(m);
          bottom=l.rect[3];
        }
        if(anchors<2 || indents<2 || group.filter(m=>year.test(m.text)).length<2)continue;
        if(!heading || supported.length){
          let top=y;
          for(const m of lane.slice(0,lane.indexOf(first)).reverse()){
            const l=m.line;
            if(top-l.rect[3]>em*1.45 || l.rect[0]<x+em*.65 || l.identifier || l.rotation ||
                Math.abs(l.size-em)>em*.15 || endsSection(m.text))break;
            group.unshift(m);
            top=l.rect[1];
          }
        }
        supported.push({x,em,group});
      }
      if(supported.length){
        for(const z of supported)for(const m of z.group)kept.add(m.line);
        return {kept,continuation:{format:"author-year",size:supported[0].em}};
      }
    }
    if (heading && !anchors.length) {
      const first = rows.find(m => m.line.rect[1] >= heading.rect[3] && m.line.rect[1] <= heading.rect[3] + heading.size * 4 &&
        Math.abs(m.line.rect[0] - heading.rect[0]) < heading.size * 2 && evidence(m.text));
      const minEvidence = /^(?:further|additional)\s+reading\b|^supplementary\s+references\b/i.test(FulltextText.plain(heading.text).trim()) &&
        first?.marker?.format === "[" ? 1 : 3;
      if (first && rows.filter(m => m.line.rect[1] >= first.line.rect[1] && evidence(m.text)).length >= minEvidence) {
        anchors.push(first);
        const right = rows.find(m => m.line.rect[0] > first.line.rect[2] && similarSize(m.line.size, first.line.size) &&
          m.line.rect[1] >= heading.rect[1] - heading.size && evidence(m.text));
        if (right) anchors.push(right);
      }
    }
    for (const anchor of anchors) {
      const { line, marker } = anchor;
      const [x, y] = line.rect;
      // Some journals indent the numbered row and align continuation
      // lines with the outside margin, to the left of the number.
      const lane = rows.filter(m => m.line.rect[0] >= x - line.size * 2.25 && m.line.rect[0] <= x + line.size * 5);
      if (marker?.number > 1) {
        let top = y;
        for (const m of lane.filter(m => m.line.rect[1] < y).reverse()) {
          if (top - m.line.rect[3] > line.size * 1.6 || endsSection(m.text) || m.line.identifier ||
              !similarSize(m.line.size, line.size)) break;
          kept.add(m.line);
          top = m.line.rect[1];
        }
      }
      for (const m of lane) {
        if (m.line.rect[1] < y) continue;
        if (endsSection(m.text)) break;
        if (similarSize(m.line.size, line.size)) kept.add(m.line);
      }
    }
    if (!heading && !continuation && !anchors.length) return { kept };
    const matches = (row, expected) => row.marker.number === expected.number &&
      row.marker.format === expected.format && similarSize(row.line.size, expected.size);
    let start;
    if (heading) {
      const [x, , , bottom] = heading.rect;
      const size = heading.size;
      start = markers.find(({ line, marker }) => marker.number === 1 &&
        line.rect[1] >= bottom - size * 0.2 && line.rect[1] <= bottom + size * 5 &&
        line.rect[0] >= x - size * 2 && line.rect[0] <= x + size * 4);
    }
    const newSection = !!start;
    if (!start && continuation) start = markers.find(row => nearTop(row) && matches(row, continuation));
    if (!start) {
      const anchor = anchors.find(a => a.marker);
      if (!anchor && continuation && !heading) {
        // The final reference may end on the next page without another
        // number. Only claim a compact, aligned run ending in a journal
        // citation. Ordinary prose at the top of a new section stays live.
        const top=rows.filter(r=>nearTop(r) && !r.line.identifier);
        const first=top[0], tail=[];
        for(const row of top.slice(0,5)){
          const line=row.line,last=tail.at(-1);
          if(endsSection(row.text) || row.marker || !similarSize(line.size,continuation.size) ||
             Math.abs(line.rect[0]-first.line.rect[0])>line.size*1.5 ||
             last && (line.rect[1]<=last.rect[1] || line.rect[1]-last.rect[3]>line.size))break;
          tail.push(line);
          const text=tail.map(l=>FulltextText.plain(l.text)).join(" ");
          if(/\b(?:[A-Z][a-z]{0,9}\.\s+){2,}(?:[A-Z]\s+)?(?:19|20)\d{2},\s*\d{1,4},\s*\d{1,7}\s*[−–-]\s*\d{1,7}\.?\s*$/u.test(text)){
            for(const l of tail)kept.add(l);
            break;
          }
        }
      }
      if (!anchor) return { kept };
      const last = Math.max(...markers.filter(m => kept.has(m.line) && m.marker.format === anchor.marker.format &&
        m.marker.number <= anchor.marker.number + markers.length).map(m => m.marker.number));
      return { kept, continuation: { number: last + 1, format: anchor.marker.format, size: anchor.line.size } };
    }

    const expected = { ...start.marker, size: start.line.size };
    const first = expected.number;
    let closed = false;
    // Follow numbering in reading order. Indented continuation lines belong
    // to the same column, even when PDF.js groups them with the next entry.
    while (start) {
      const left = start.line.rect[0], size = start.line.size;
      const column = rows.filter(({ line }) =>
        line.rect[0] >= left - size * 2.25 && line.rect[0] <= left + size * 5);
      const anchor = column.indexOf(start);
      if (expected.number > 1) {
        let top = start.line.rect[1];
        for (const row of column.slice(0, anchor).reverse()) {
          if (row.marker?.format === expected.format || endsSection(row.text) || !similarSize(row.line.size, size) ||
              top - row.line.rect[3] > size * 1.7) break;
          kept.add(row.line);
          top = row.line.rect[1];
        }
      }
      let bottom = start.line.rect[1];
      for (const row of column.slice(anchor)) {
        const { line, text, marker } = row;
        if (endsSection(text)) { closed = true; break; }
        // A wrapped bibliography line may begin with a parenthesized year.
        const entry = marker?.format === expected.format && line.rect[0] <= left + size * 1.25;
        if (line.rect[1] - bottom > size * 2.0 || !similarSize(line.size, size) ||
            (entry && !matches(row, expected))) break;
        kept.add(line);
        if (entry) expected.number++;
        bottom = Math.max(bottom, line.rect[3]);
      }
      start = closed ? undefined : markers.find(row => nearTop(row) && matches(row, expected) &&
        row.line.rect[0] > left + Math.max(width * 0.12, size * 5));
    }
    const count = expected.number - first;
    if (!anchors.length && newSection && count < 2 &&
        !rows.some(row => kept.has(row.line) && /\b(?:18|19|20)\d{2}\b/.test(row.text))) kept.clear();
    // Section-level fallback: once a valid References section is confirmed on this page,
    // mark remaining bibliography rows below the heading/continuation until endsSection.
    if (kept.size && !anchors.length) {
      const startY = heading ? heading.rect[3] : Math.min(...[...kept].map(l => l.rect[1]));
      const refSize = expected.size;
      for (const row of rows) {
        if (row.line.rect[1] < startY - refSize * 0.2) continue;
        if (endsSection(row.text)) { closed = true; break; }
        if (similarSize(row.line.size, refSize) && !row.line.identifier) {
          kept.add(row.line);
        }
      }
    }
    return { kept, continuation: kept.size && !closed ? expected : undefined };
  }

  function attachRotatedSymbols(chars, view) {
    const moved = new Set(), before = new Map();
    // A SymbolMT base can arrive after the end of its rotated label. Only
    // rejoin it when both neighbours flank it at the expected coordinates.
    const positioned = chars.map(glyph => {
      if (!glyph.rect?.every(Number.isFinite)) return { glyph, y: NaN };
      const origin = baselineOrigin(glyph);
      return { glyph, box: displayRect(glyph.rect, view), y: origin ? point(view, ...origin)[1] : NaN };
    });
    for (const [i, symbol] of positioned.entries()) {
      const { glyph, box, y } = symbol;
      if (!glyph.paragraphBreakAfter || !/^\p{Script=Greek}$/u.test(glyph.c) ||
          fontFamilyName(glyph.fontName) !== "SymbolMT" || !Number.isFinite(y)) continue;
      for (let j = 1; j < i; j++) {
        const left = positioned[j - 1], right = positioned[j];
        const size = left.glyph.fontSize;
        if (left.glyph.lineBreakAfter || right.glyph.fontSize >= size * 0.9 ||
            Math.abs(left.y - y) > size * 0.24 || Math.abs(right.y - y) > size * 0.65 ||
            !Number.isFinite(left.y) || !Number.isFinite(right.y)) continue;
        const leftGap = box[0] - left.box[2], rightGap = right.box[0] - box[2];
        if (leftGap < -size * 0.12 || rightGap < -size * 0.12 ||
            leftGap > size * 0.35 || rightGap > size * 0.35 || before.has(j)) continue;
        moved.add(i);
        before.set(j, { ...glyph, scriptBase: true, lineBreakAfter: false, paragraphBreakAfter: false });
        break;
      }
    }
    return chars.flatMap((glyph, i) => moved.has(i) ? [] : before.has(i) ? [before.get(i), glyph] : [glyph]);
  }

  function pageText(chars, view, width, height, unit, previousReferences, isBoxVisible, capture, ink) {
    const directions = new Map([[0, []]]), blocks = [], unplaced = [], tableFrames = [];
    let continuation, horizontalLines = [], refLinesList = [];
    let unsupported = "";
    function finishUnsupported() {
      if (isLanguage(unsupported.trim())) unplaced.push(unsupported.trim());
      unsupported = "";
    }
    for (const glyph of chars) {
      const radians = (glyph.rotation || 0) * Math.PI / 180;
      const x = view[0] * Math.cos(radians) + view[2] * Math.sin(radians);
      const y = view[1] * Math.cos(radians) + view[3] * Math.sin(radians);
      const angle = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
      const quarter = Math.round(angle / 90) % 4;
      if (glyph.diagonal || Math.min(Math.abs(angle - quarter * 90), Math.abs(angle - quarter * 90 - 360)) > 0.01) {
        unsupported += glyph.c + (glyph.spaceAfter || glyph.lineBreakAfter ? " " : "");
        if (glyph.paragraphBreakAfter) finishUnsupported();
        continue;
      }
      finishUnsupported();
      if (!directions.has(quarter)) directions.set(quarter, []);
      directions.get(quarter).push(glyph);
    }
    finishUnsupported();
    const turns = [[1, 0, 0, 1], [0, -1, 1, 0], [-1, 0, 0, -1], [0, 1, -1, 0]];
    for (const [quarter, group] of directions) {
      if (!group.length) continue;
      // Lay out each orientation in a horizontal frame, then map its boxes
      // back to the displayed page. This also handles the PDF's page rotation.
      const local = [...turns[quarter], 0, 0];
      const bounds = displayRect([0, 0, width, height], local);
      local[4] = -bounds[0];
      local[5] = -bounds[1];
      const [a, b, c, d, e, f] = local;
      const inverse = [d, -b, -c, a, c * f - d * e, b * e - a * f];
      const localView = multiply(local, view);
      const ordered = quarter ? attachRotatedSymbols(group, localView) : group;
      let lines = linesForPage(ordered, localView, unit);
      if (isBoxVisible) {
        lines = lines.filter(line => {
          const dispRect = quarter ? displayRect(line.rect, inverse) : line.rect;
          return isBoxVisible(dispRect);
        });
      }
      const frameHeight = bounds[3] - bounds[1];
      if(!quarter) {
        FulltextReading.reconcileSlots(lines,ink);
        lines=FulltextReading.mergePowers(lines,ink?.marks);
        FulltextReading.inlineFractions(lines,ink);
        FulltextReading.inlineAccents(lines,ink?.marks,ink?.rules);
        lines=FulltextReading.framedRows(lines,ink,width);
      }
      if(!quarter)preserveLegendKeys(lines,ink?.legendMarks);
      markPublicationIdentifiers(lines, frameHeight,quarter);
      let references = new Set();
      if (!quarter) {
        const section = referenceLines(lines, width, height, previousReferences);
        references = section.kept;
        continuation = section.continuation;
      }
      if (!quarter && typeof FulltextPrintedMath !== "undefined")
        lines=FulltextPrintedMath.splitTags(lines,references,width);
      if(!quarter){
        lines=FulltextReading.contentsRows(lines,references);
        FulltextReading.ruledLists(lines,width,ink);
      }else FulltextReading.rotatedTables(lines,bounds[2]-bounds[0]);
      const oriented = groupsForPage(lines, bounds[2] - bounds[0], frameHeight, references, undefined, quarter,ink);
      if(quarter && lines.some(l=>/^table\s+(?:S?\d+|[IVX]+)\b/i.test(l.text))){
        // The rest of the page stays in display coordinates. A side
        // table alone also needs its local baselines to match the
        // renderer's encoded glyphs, including individual subscripts.
        const cells=lines.filter(l=>l.tableCell && !l.ocr && l.rect && l.glyphBoxes?.length)
          .map(line=>({line,box:displayRect(line.rect,inverse)}));
        if(cells.length)tableFrames.push({local,cells});
      }
      if (!quarter) {
        FulltextReading.inlineFractions(lines,ink,true);
        horizontalLines = lines;
        refLinesList = Array.from(references);
        if (capture) Object.assign(capture, { lines, references });
      }
      for (const block of oriented) {
        if (quarter) {
          block.rotation = quarter * 90;
          // Glyph boxes stay in the local reading frame. Map annotations
          // to that same frame before looking up their text.
          block.inlineFrame = local;
          block.rect = displayRect(block.rect, inverse);
          block.box = displayRect(block.box, inverse);
          for (const line of block.lines) {
            line.rect = displayRect(line.rect, inverse);
            if (line.initialRect) line.initialRect = displayRect(line.initialRect, inverse);
          }
        }
        blocks.push(block);
      }
    }
    return { blocks, unplaced, continuation, lines: horizontalLines, refLines: refLinesList, tableFrames };
  }

  // PDF.js may need to draw a clipped page twice after extracting the
  // character list. A vector figure alone can contain megabytes of
  // drawing instructions. Read the *compressed* sizes without inflating
  // streams or expanding arbitrary subresources. Ordinary pages keep
  // their short timeout. Large pages still have a finite upper bound.
  function pageBudget(source){
    const base=30000;
    try{
      const content=source?.node?.Contents?.();
      if(!content)return base;
      const bytes=o=>Number.isSafeInteger(o?.contents?.length)&&o.contents.length>0?o.contents.length:0;
      let size=bytes(content);
      if(!size && typeof content.lookup==="function" && typeof content.size==="function"){
        const count=content.size();
        if(!Number.isSafeInteger(count)||count<0)return base;
        for(let i=0;i<Math.min(count,2048)&&size<8*1048576;i++)size+=bytes(content.lookup(i));
      }
      if(size<512*1024)return base;
      return Math.min(120000,base+15000*Math.ceil(size/1048576));
    }catch{return base;}
  }

  async function pageInkChecker(page, win, viewport, session) {
    const w = Math.ceil(viewport.width), h = Math.ceil(viewport.height);
    const full = win.document.createElement("canvas"), clean = win.document.createElement("canvas");
    try {
      full.width = clean.width = w;
      full.height = clean.height = h;
      const ctx = full.getContext("2d", { willReadFrequently: true });
      const noText = clean.getContext("2d", { willReadFrequently: true });
      const skip = new Set(["showText", "showSpacedText", "nextLineShowText", "nextLineSetSpacingShowText"]
        .map(key => win.pdfjsLib.OPS[key]));
      async function draw(context, filter) {
        const params = new win.Object();
        params.canvasContext = context;
        params.viewport = viewport;
        params.intent = "print";
        params.annotationMode = 0;
        let taskOperators;
        if (filter) {
          params.operationsFilter = Cu.exportFunction((index, renderList) => {
            const operators = renderList ? Cu.waiveXrays(renderList).fnArray : taskOperators;
            const op = operators?.[index];
            return typeof op === "number" ? !skip.has(op) : true;
          }, win);
        }
        session?.check();
        const task = Cu.waiveXrays(page.render(params));
        if (filter) taskOperators = task._internalRenderTask?.operatorList?.fnArray;
        if(session)session.inkTask=task;
        try{await task.promise;}
        finally{if(session?.inkTask===task)delete session.inkTask;}
      }
      await draw(ctx, false);
      await draw(noText, true);
      const a = ctx.getImageData(0, 0, w, h).data;
      const b = noText.getImageData(0, 0, w, h).data;
      return rect => {
        const x0 = bound(Math.floor(rect[0] - 1), 0, w), y0 = bound(Math.floor(rect[1] - 1), 0, h);
        const x1 = bound(Math.ceil(rect[2] + 1), 0, w), y1 = bound(Math.ceil(rect[3] + 1), 0, h);
        for (let py = y0; py < y1; py++) {
          for (let px = x0; px < x1; px++) {
            const idx = (py * w + px) * 4;
            if (Math.abs(a[idx] - b[idx]) + Math.abs(a[idx + 1] - b[idx + 1]) + Math.abs(a[idx + 2] - b[idx + 2]) > 18) {
              return true;
            }
          }
        }
        return false;
      };
    } catch {
      return null;
    } finally {
      full.width = clean.width = 0;
      full.height = clean.height = 0;
    }
  }

  // A background ReaderTab can be unloaded in the middle of getPageData().
  // Its PDF.js promises can then remain pending even after the tab is reloaded.
  // Use Zotero's own attachment preview in a private, short-lived browser.
  // It does not belong to the tab manager or affect the user's selection.
  async function mountPreview(itemID, session) {
    const doc = (session.owner || Zotero.getMainWindow()).document;
    const browser = session.browser = doc.createXULElement("browser");
    browser.setAttribute("type", "content");
    browser.setAttribute("transparent", "transparent");
    browser.setAttribute("data-sfb-preview", "true");
    browser.setAttribute("aria-hidden", "true");
    browser.style.cssText = "position:fixed;left:0;top:0;width:720px;height:960px;opacity:0;pointer-events:none;";
    const url = "resource://zotero/reader/reader.html";
    const loaded = new Promise(resolve => {
      const ready = () => {
        if (browser.contentDocument?.documentURI !== url) return;
        browser.removeEventListener("DOMContentLoaded", ready, true);
        resolve();
      };
      browser.addEventListener("DOMContentLoaded", ready, true);
      session.detach = () => browser.removeEventListener("DOMContentLoaded", ready, true);
    });
    browser.setAttribute("src", url);
    doc.documentElement.appendChild(browser);
    await loaded;
    session.check();
    const reader = await Zotero.Reader.openPreview(itemID, browser);
    if (session.closed) {
      reader.uninit();
      throw new Error("已关闭临时阅读器。");
    }
    session.reader = reader;
    if (!await reader._open({})) throw new Error("无法加载临时 PDF 预览。");
    session.check();
    const view = reader._internalReader._primaryView;
    await view.initializedPromise;
    session.check();
    session.win = Cu.waiveXrays(view._iframeWindow);
    session.pdf = session.win.PDFViewerApplication.pdfDocument;
  }

  function disposePreview(session) {
    if (!session || session.closed) return;
    session.closed = true;
    try { session.inkTask?.cancel?.(); } catch {}
    delete session.inkTask;
    try { session.detach?.(); } catch {}
    try { session.reader?.uninit(); } catch {}
    try { session.browser?.remove(); } catch {}
  }

  async function openSource(itemID, document, job) {
    const operatorCodes = fontGlyphCodes(document);
    // The output document grows by one page per pair during translation.
    const sourcePages = document.getPageCount();
    const sources = document.getPages().slice();
    let current, generation = 0;
    const check = () => job?.check();
    const close = () => disposePreview(current);
    async function reopen() {
      check();
      close();
      const session = current = {
        owner: job?.owner, generation: ++generation,
        check() {
          check();
          if (this.closed || current !== this) throw new Error("临时阅读器已失效。");
        }
      };
      try {
        await FulltextScheduler.bounded(() => mountPreview(itemID, session), 30000, check);
        if (session.pdf.numPages !== sourcePages) throw new Error("翻译期间原文页数已改变。");
      } catch (error) {
        disposePreview(session);
        check();
        throw error;
      }
    }
    try { await reopen(); }
    catch (error) {
      check();
      job?.report("正在重新加载临时 PDF 阅读器…", 3);
      await reopen();
    }
    const referenceTails = new Map();
    return {
      close, pageCount: sourcePages, get pdf() { return current.pdf; }, get win() { return current.win; },
      get sourceView() { return current.reader?._internalReader?._primaryView; },
      async restore(layout, index, force = false) {
        if (force || current.closed || !current.browser.isConnected) await reopen();
        if (generation === layout.generation) return;
        const { pdf, win } = current;
        const page = Cu.waiveXrays(await FulltextScheduler.bounded(() => pdf.getPage(index + 1), 30000, check));
        const vp = page.getViewport(Cu.cloneInto({ scale: 1 }, win));
        if (Math.abs(vp.width - layout.width) > 0.1 || Math.abs(vp.height - layout.height) > 0.1) {
          throw new Error("翻译期间原文尺寸已改变。");
        }
        Object.assign(layout, { page, win, generation });
      },
      async page(index) {
        const budget=pageBudget(sources[index]);
        for (let attempt = 0; attempt < 2; attempt++) {
          check();
          const session = current;
          try {
            const layout = await FulltextScheduler.bounded(() => this.read(index, session), budget, () => {
              session.check();
              if (!session.browser.isConnected) throw new Error("临时阅读器已关闭。");
            });
            session.check();
            referenceTails.set(index, layout.continuation);
            delete layout.continuation;
            return layout;
          } catch (error) {
            check();
            disposePreview(session);
            if (attempt) throw new Error(globalThis.FulltextLocale?.en ?
              "Page " + (index + 1) + " failed after a retry. Please try this document alone." :
              "第 " + (index + 1) + " 页" + (session.phase || "读取") +
              "失败，已重试一次。请单独重试这篇文献。");
            job?.report(globalThis.FulltextLocale?.en ? "Reloading page " + (index + 1) + " and retrying…" :
              "第 " + (index + 1) + " 页" + (session.phase || "读取") +
              "中断，正在重新加载并重试…", 3 + 2 * index / sourcePages);
            await reopen();
          }
        }
      },
      async read(index, session) {
        const { pdf, win, generation } = session;
        session.phase = "读取页面";
        const page = Cu.waiveXrays(await pdf.getPage(index + 1));
        session.check();
        const viewport = page.getViewport(Cu.cloneInto({ scale: 1 }, win));
        session.phase = "提取文字坐标";
        const data = Cu.waiveXrays(await pdf.getPageData(Cu.cloneInto({ pageIndex: index }, win)));
        session.check();
        if (!Array.isArray(data?.chars)) throw new Error("阅读器未返回本页文字坐标。");
        const rawChars = normalizeReaderFlow(JSON.parse(JSON.stringify(data.chars)));
        session.phase = "分析字体和图形";
        const { chars, hasClip, hasRaster, mathInk:capturedInk } = await visibleChars(page, win, viewport, rawChars, operatorCodes, type3Codes(sources[index]));
        if(typeof FulltextVerification!=="undefined")
          await FulltextVerification.relations(chars,page,win,viewport,displayRect,capturedInk,()=>session.check());
        let mathInk=capturedInk;
        session.check();
        session.phase = "检查文字可见区域";
        const capture = job?.ocr && job.ocr.mode !== "native" ? { hasRaster } : null;
        const inkCheck = hasClip || (capture && hasRaster && chars.length) ? await pageInkChecker(page, win, viewport, session) : null;
        session.check();
        session.phase = "分析分栏";
        const width = viewport.width, height = viewport.height;
        const transform = Array.from(viewport.transform);
        // Document layout is read in original page order, before network work.
        const { blocks, unplaced, continuation, lines, refLines, tableFrames } = pageText(chars, transform, width, height, page.userUnit,
          referenceTails.get(index - 1), inkCheck, capture, mathInk);
        // Per-glyph baselines are only needed near numbered displays.
        // Do not retain an extra text layer for every page of a batch.
        if(mathInk) {
          if(mathInk.tableGlyphs)mathInk.tableGlyphs=mathInk.tableGlyphs.filter(g=>
            lines.some(l=>l.tableCell && l.rect && g.t>=l.rect[1]-3.6 && g.b<=l.rect[3]+3.6 &&
              g.x>=l.rect[0]-9 && g.r<=l.rect[2]+9) ||
            (/^\p{Script=Greek}$/u.test(g.c) &&
              lines.some(l=>l.tableCell && l.rect && Math.abs(l.rect[0]-g.x)<6 && l.rect[3]<g.t && g.t-l.rect[3]<36) &&
              lines.some(l=>l.tableCell && l.rect && Math.abs(l.rect[0]-g.x)<6 && l.rect[1]>g.b && l.rect[1]-g.b<36) &&
              !lines.some(l=>l.rect && g.r>l.rect[0]-2 && g.x<l.rect[2]+2 && g.b>l.rect[1]-1 && g.t<l.rect[3]+1)));
          const tags=lines.filter(l=>l.rect && (/^\s*\(\s*(?:\d+[a-z]?)?\s*\)\s*$/i.test(l.text) ||
            !l.identifier && !l.tableCell && (l.equation || /^\s*[(（]/.test(l.text)) &&
              globalThis.FulltextScience?.tag?.(l.text) ||
            !l.identifier && !l.tableCell && (l.equation && /[=≈≜⇌→↔∝]/.test(l.text) ||
              /\([α-ωΑ-Ω]\s*=.*[√\u0305]/u.test(l.text))));
          // In aligned multi-line displays the number may be printed beside
          // the last line. Include the full clipped frame above such tags.
          const floors=tags.map(({rect:r})=>Math.min(r[1]-65,...mathInk.frames.filter(f=>
            f[3]>=r[1]-8 && f[3]<=r[3]+18 && f[0]<=r[2] && f[1]>=r[1]-106).map(f=>f[1]-2)));
          mathInk.print=mathInk.printOverflow || !tags.length || tags.length>100 ? [] :
            mathInk.print.filter(([,,y])=>tags.some(({rect:r},i)=>y>floors[i] && y<r[3]+36));
          for(const index of Object.keys(mathInk.outlines)){
            const [,,y,,Y]=mathInk.marks[index];
            if(!tags.some(({rect:r},i)=>y<=r[3]+40 && Y>=floors[i]))delete mathInk.outlines[index];
          }
          if(!mathInk.print.length){mathInk.faces=[];mathInk.rules=[];mathInk.outlines={};}
          if(!compactPlotMarks(mathInk,tags))mathInk=undefined;
        }
        return { page, win, width, height, transform, unplaced, blocks, lines, refLines, generation, continuation, capture, mathInk, tableFrames,
          hasText: chars.some(g => g.c?.trim()) };
      }
    };
  }

  function inkColor(full, clean, x, y, width, height) {
    const a = full.getImageData(x, y, width, height).data;
    const b = clean.getImageData(x, y, width, height).data;
    let best = 20, rgb;
    for (let i = 0; i < a.length; i += 4) {
      const delta = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      if (delta > best) { best = delta; rgb = [a[i], a[i + 1], a[i + 2]]; }
    }
    if (!rgb) return;
    // A printer may turn light foregrounds black to save ink. That
    // assumes bare paper. Here the bitmap underneath is also printed.
    // Keep light paint only when the original background supports it.
    let reverse=false;
    if (rgb[0]*.299+rgb[1]*.587+rgb[2]*.114>165) {
      let dark=0, samples=0;
      const step=4*Math.max(1,Math.floor(width*height/400));
      for(let i=0;i<b.length;i+=step) {
        samples++;
        if(b[i]*.299+b[i+1]*.587+b[i+2]*.114<138)dark++;
      }
      reverse=dark>samples/2;
    }
    return { color:"rgb(" + rgb.join(",") + ")", reverse };
  }

  // PDF.js can suppress native text paint commands but it cannot remove
  // letters baked into a scan. Sample the paper colour inside this line,
  // clearing only the line which will actually be replaced.
  function eraseScanLine(ctx,x,y,w,h) {
    const data=ctx.getImageData(x,y,w,h).data;
    const colours=new Map(), step=4*Math.max(1,Math.floor(w*h/3000));
    let bg,peak=0;
    for (let i=0;i<data.length;i+=step) {
      const key=(data[i]>>4)*256+(data[i+1]>>4)*16+(data[i+2]>>4);
      const n=(colours.get(key)||0)+1;
      colours.set(key,n);
      if (n>peak) { peak=n; bg=[data[i],data[i+1],data[i+2]]; }
    }
    ctx.fillStyle="rgb("+bg.join(",")+")";
    ctx.fillRect(x,y,w,h);
    return bg[0]*.299+bg[1]*.587+bg[2]*.114>130 ? "#151515" : "#ffffff";
  }

  function sampleModeColor(ctx, x, y, w, h) {
    const data = ctx.getImageData(x, y, w, h).data;
    const counts = new Map();
    let best = [255, 255, 255], peak = 0;
    const step = 4 * Math.max(1, Math.floor((w * h) / 400));
    for (let i = 0; i < data.length; i += step) {
      const key = (data[i] >> 3) * 1024 + (data[i + 1] >> 3) * 32 + (data[i + 2] >> 3);
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      if (n > peak) { peak = n; best = [data[i], data[i + 1], data[i + 2]]; }
    }
    return best;
  }

  // Narrow bitmap glyphs and prime marks often touch their neighbour.
  // The pixel directly above the left corner can be its antialiased edge.
  // Vote around the perimeter instead, excluding all ink in the interior.
  // Paint exactly the decoded region, never the surrounding sample.
  function eraseInlineGlyph(ctx, paper, scale, bounds) {
    const [l,t,r,b]=bounds;
    const W=paper.canvas.width, H=paper.canvas.height;
    const x=Math.max(0,Math.floor(l*scale)), y=Math.max(0,Math.floor(t*scale));
    const endX=Math.min(W,Math.ceil(r*scale)), endY=Math.min(H,Math.ceil(b*scale));
    if (!(endX>x && endY>y)) return;
    const pad=Math.min(5,Math.max(2,Math.ceil(.9*scale)));
    const left=Math.max(0,x-pad), top=Math.max(0,y-pad);
    const w=Math.min(W,endX+pad)-left, h=Math.min(H,endY+pad)-top;
    const data=paper.getImageData(left,top,w,h).data;
    const bins=new Map();
    let peak=0, background;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++) {
      if(i+left>=x && i+left<endX && j+top>=y && j+top<endY)continue;
      const k=4*(j*w+i);
      if(data[k+3]<240)continue;
      const rgb=(data[k]<<16)|(data[k+1]<<8)|data[k+2];
      const count=(bins.get(rgb)||0)+1;
      bins.set(rgb,count);
      if(count>peak){ peak=count; background=rgb; }
    }
    const color=peak ? [background>>16,background>>8&255,background&255] : [255,255,255];
    ctx.fillStyle="rgb("+color.join(",")+")";
    ctx.fillRect(x,y,endX-x,endY-y);
  }

  function chromaticInkColor(full, clean, x, y, width, height) {
    const a = full.getImageData(x, y, width, height).data;
    const b = clean.getImageData(x, y, width, height).data;
    const buckets = new Map();
    let totalChromatic = 0;
    for (let i = 0; i < a.length; i += 4) {
      const delta = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      if (delta <= 45) continue;
      const r = a[i], g = a[i + 1], bl = a[i + 2];
      const spread = Math.max(r, g, bl) - Math.min(r, g, bl);
      if (spread <= 28) continue;
      totalChromatic++;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (bl >> 4);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { count: 0, maxSpread: -1, rgb: [r, g, bl] };
        buckets.set(key, bucket);
      }
      bucket.count++;
      if (spread > bucket.maxSpread) {
        bucket.maxSpread = spread;
        bucket.rgb = [r, g, bl];
      }
    }
    const minNeeded = width * height <= 80 ? 1 : 2;
    if (totalChromatic < minNeeded || !buckets.size) return undefined;
    let best = null, bestScore = -1;
    for (const bucket of buckets.values()) {
      const score = bucket.count * bucket.maxSpread;
      if (score > bestScore) { bestScore = score; best = bucket; }
    }
    return best ? "rgb(" + best.rgb.join(",") + ")" : undefined;
  }

  function sampleLinkStyles(ctx, noText, fullW, fullH, scale, linkRects) {
    const styles = new Map();
    for (const { id, rect } of linkRects) {
      if (!Array.isArray(rect) || rect.length !== 4) continue;
      const x = bound(Math.floor(rect[0] * scale), 0, fullW);
      const y = bound(Math.floor(rect[1] * scale), 0, fullH);
      const w = bound(Math.ceil(rect[2] * scale), 0, fullW) - x;
      const h = bound(Math.ceil(rect[3] * scale), 0, fullH) - y;
      if (w <= 0 || h <= 0) continue;
      let bg, underline = false;
      const color = chromaticInkColor(ctx, noText, x, y, w, h);
      const insideBg = sampleModeColor(noText, x, y, w, h);
      const outX = bound(x - 4, 0, fullW - 1), outY = bound(y - 4, 0, fullH - 1);
      const paperPx = noText.getImageData(outX, outY, 1, 1).data;
      const bgDiff = Math.abs(insideBg[0] - paperPx[0]) + Math.abs(insideBg[1] - paperPx[1]) + Math.abs(insideBg[2] - paperPx[2]);
      if (bgDiff > 28 && (insideBg[0] + insideBg[1] + insideBg[2]) / 3 > 110) {
        bg = "rgb(" + insideBg.join(",") + ")";
      }
      const ulH = Math.min(h, Math.max(2, Math.ceil(h * 0.25)));
      const ulY = Math.max(y, y + h - ulH);
      const ulData = noText.getImageData(x, ulY, w, ulH).data;
      for (let ry = 0; ry < ulH; ry++) {
        let hits = 0;
        for (let rx = 0; rx < w; rx++) {
          const idx = (ry * w + rx) * 4;
          const diff = Math.abs(ulData[idx] - insideBg[0]) + Math.abs(ulData[idx + 1] - insideBg[1]) + Math.abs(ulData[idx + 2] - insideBg[2]);
          if (diff > 35) hits++;
        }
        if (hits >= Math.max(3, w * 0.6)) { underline = true; break; }
      }
      if (color || bg || underline) styles.set(id, { color, bg, underline });
    }
    return styles;
  }

  // Repaint thin bars as vectors only if they account for all non-white
  // pixels on the text-free underlay. Otherwise retain the publisher's
  // rules, shaded area and outlines untouched, still printing each glyph once.
  function plainRules(clean,x,y,w,h,scale,rules,art) {
    if(!rules.length && !art.length || w*h>1500000 || rules.length>64)return false;
    const data=clean.getImageData(x,y,w,h).data;
    const rr=rules.map(z=>[z.x*scale-x-1,(z.y-z.w/2)*scale-y-1,
      z.r*scale-x+1,(z.y+z.w/2)*scale-y+1]);
    for(const g of art)rr.push([g.x*scale-x-1,g.t*scale-y-1,g.r*scale-x+1,g.b*scale-y+1]);
    for(let i=0;i<data.length;i+=4) {
      if(data[i+3]<8 || Math.min(data[i],data[i+1],data[i+2])>=251)continue;
      const px=i/4%w,py=Math.floor(i/4/w);
      if(!rr.some(([l,t,r,b])=>px>=l && px<=r && py>=t && py<=b))return false;
    }
    return true;
  }

  // An accent encoded as a separate text glyph can lie wholly outside
  // the base digit's line box. Compare the narrow strip against the
  // text-free rendering. Restore just a single thin stroke, leaving any
  // original vector art on that rendering intact.
  function clearDetachedBar(ctx,paper,scale,[x,y,r,em]) {
    const l=Math.floor((x-.04*em)*scale),t=Math.floor((y-.79*em)*scale);
    const w=Math.ceil((r+.04*em)*scale)-l,h=Math.ceil((y-.37*em)*scale)-t;
    if(l<0 || t<0 || w<4 || h<3 || l+w>ctx.canvas.width || t+h>ctx.canvas.height)return;
    const full=ctx.getImageData(l,t,w,h).data,clean=paper.getImageData(l,t,w,h).data;
    let left=w,top=h,right=-1,bottom=-1,count=0;
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const p=(j*w+i)*4;
      if(clean[p]+clean[p+1]+clean[p+2]-full[p]-full[p+1]-full[p+2]<90)continue;
      left=Math.min(left,i);right=Math.max(right,i);
      top=Math.min(top,j);bottom=Math.max(bottom,j);count++;
    }
    const width=right-left+1,height=bottom-top+1;
    if(width<em*scale*.25 || Math.abs(left+right+1-w)>.23*em*scale ||
        height>Math.ceil(.12*em*scale) || count<.65*width*height || top<1 || bottom>=h-1)return;
    ctx.drawImage(paper.canvas,l,t+top-1,w,height+2,l,t+top-1,w,height+2);
  }

  // Neighbouring lines can have overlapping font boxes. A subsequent
  // drawImage from the text-free page would paint vector rules back over
  // an already cleaned line. Defer removal until all those copies finish.
  function finishDecorations(ctx,paper,scale,lines,ink) {
    if(!lines.length)return;
    // OCR and column analysis may have joined another physical fraction
    // since the first reading pass. Check the actual rows being replaced.
    if(ink)FulltextReading.inlineFractions(lines,ink,true);
    const pad=.6/scale;
    for(const line of lines){
      for(const rect of line.bitmapRects||[])eraseInlineGlyph(ctx,paper,scale,rect);
      for(const mark of line.detachedBars||[])clearDetachedBar(ctx,paper,scale,mark);
      for(const bounds of [line.ruleRects,line.accentRects]){
        for(const [l,t,r,b] of bounds||[])
          eraseInlineGlyph(ctx,paper,scale,[l-pad,t-pad,r+pad,b+pad]);
      }
    }
    // Pillar 5 fallback: erase isolated tiny parallel double-bond strokes strictly
    // interior to replaced ordinary prose lines so un-decoded C=O rules never ghost over text.
    const rules = ink?.rules;
    if (Array.isArray(rules) && rules.length >= 2) {
      for (const line of lines) {
        if (!line?.rect || line.equation || line.tableCell || line.identifier || line.rotation) continue;
        const em = line.size || 8, [lx0, ly0, lx1, ly1] = line.rect;
        const interior = rules.filter(r => r && r.length >= 3 &&
          r[0] > lx0 + em * 0.25 && r[2] < lx1 - em * 0.25 &&
          r[2] - r[0] >= 1.2 && r[2] - r[0] < em * 1.3 &&
          r[1] > ly0 + em * 0.08 && r[1] < ly1 - em * 0.08);
        if (interior.length < 2) continue;
        for (let i = 0; i < interior.length; i++) {
          for (let j = i + 1; j < interior.length; j++) {
            const a = interior[i], b = interior[j];
            const dy = Math.abs(b[1] - a[1]);
            if (dy >= em * 0.06 && dy <= em * 0.45 &&
                Math.abs(a[0] - b[0]) <= em * 0.22 && Math.abs(a[2] - b[2]) <= em * 0.22) {
              const x0 = Math.min(a[0], b[0]) - pad, x1 = Math.max(a[2], b[2]) + pad;
              const y0 = Math.min(a[1], b[1]) - Math.max(a[3] || 0.5, 0.8) - pad;
              const y1 = Math.max(a[1], b[1]) + Math.max(b[3] || 0.5, 0.8) + pad;
              eraseInlineGlyph(ctx, paper, scale, [x0, y0, x1, y1]);
            }
          }
        }
      }
    }
  }

  async function background(layout, blocks, job, linkRects = null, native = null, checkInk = null, onCancel = null) {
    const { win, page, width, height } = layout;
    const preserveMath=layout.displayLines?.size || layout.displayBands?.length || layout.mathInk?.marks?.length || layout.mathInk?.tableGlyphs?.length;
    const scale = Math.min(preserveMath ? 3.5 : 2.5, Math.sqrt(5_000_000 / width / height));
    const viewport = page.getViewport(Cu.cloneInto({ scale }, win));
    const full = win.document.createElement("canvas"), clean = win.document.createElement("canvas");
    try {
      full.width = clean.width = Math.ceil(viewport.width);
      full.height = clean.height = Math.ceil(viewport.height);
      const ctx = full.getContext("2d", { willReadFrequently: true });
      const noText = clean.getContext("2d", { willReadFrequently: true });
      const skip = new Set(["showText", "showSpacedText", "nextLineShowText", "nextLineSetSpacingShowText"]
        .map(key => win.pdfjsLib.OPS[key]));
      async function draw(context, filter) {
        const params = new win.Object();
        params.canvasContext = context;
        params.viewport = viewport;
        params.intent = "print";
        params.annotationMode = 0;
        // getOperatorList() can return an unoptimized sequence. Its indices do
        // not identify the operations in this render task (including setFont).
        let taskOperators, task;
        if (filter) {
          params.operationsFilter = Cu.exportFunction((index, renderList) => {
            // Newer PDF.js passes the active list. Zotero 10's PDF.js 5.7
            // exposes it on RenderTask and supplies only the index here.
            const operators = renderList ? Cu.waiveXrays(renderList).fnArray : taskOperators;
            const op = operators?.[index];
            if (typeof op !== "number") throw new Error("阅读器未返回当前页面的绘制指令。");
            return !skip.has(op);
          }, win);
        }
        if (!filter && native?.capture) {
          let formDepth = 0;
          const ops = win.pdfjsLib.OPS;
          params.operationsFilter=Cu.exportFunction(index=>{
            const render=task?._internalRenderTask;
            const op=render?.operatorList?.fnArray[index];
            if(op===ops.paintFormXObjectBegin) formDepth++;
            else if(op===ops.paintFormXObjectEnd) formDepth=Math.max(0,formDepth-1);
            else if(!formDepth && op===ops.constructPath && native.capture.outline){
              const args=render.operatorList.argsArray[index];
              if(args?.[0]===ops.stroke)native.capture.outline(render.gfx,args,viewport.scale);
            }
            else if(op===ops.showText) {
              native.capture(render.gfx,render.operatorList.argsArray[index][0],viewport,{point,multiply,inverse},formDepth>0);
            }
            return true;
          },win);
        }
        task = Cu.waiveXrays(page.render(params));
        if (filter) taskOperators = task._internalRenderTask?.operatorList?.fnArray;
        // A timed-out PDF.js task can still resolve after a reader restart.
        // Stop it before it can erase ink or update the next attempt's blocks.
        let cancelled = false;
        onCancel?.(() => { cancelled = true; task.cancel?.(); });
        await task.promise;
        job.check();
        if (cancelled) throw new Error("页面绘制已中止。");
      }
      await draw(ctx, false);
      const needNoText = native?.restore || (Array.isArray(linkRects) && linkRects.length > 0) ||
        blocks.some(b => b.imprint || !b.isEquationBlock && b.lines?.some(l => !l.ocr));
      if (needNoText) await draw(noText, true);
      const linkStyles = Array.isArray(linkRects)
        ? sampleLinkStyles(ctx, noText, full.width, full.height, scale, linkRects)
        : null;
      const eraseBounds=FulltextReading.erasureBounds(layout,blocks);
      const replacedLines=new Set();
      // Start with the complete page. Restore a text-free rendering only in
      // the lines being replaced, retaining figure labels, rules and shading.
      for (const block of blocks) {
        if (block.isEquationBlock && Array.isArray(block.eraseRect)) {
          const [el, et, er, eb] = block.eraseRect;
          const x = bound(Math.floor(el * scale), 0, full.width);
          const y = bound(Math.floor(et * scale), 0, full.height);
          const w = bound(Math.ceil(er * scale), 0, full.width) - x;
          const h = bound(Math.ceil(eb * scale), 0, full.height) - y;
          if (w > 0 && h > 0) {
            if(block.imprint) {
              const im=block.imprint;
              if(im.selectionOnly)continue;
              im.vectorRules=plainRules(noText,x,y,w,h,scale,im.rules,im.art);
              // Unexplained ink can be a graph, a background, or an
              // unrecognised operator. Never erase an uncertain diagram.
              im.keepSource=im.art.length>0 && !im.vectorRules;
              if(im.keepSource)continue;
              if(im.vectorRules) {
                ctx.fillStyle="white";
                ctx.fillRect(x,y,w,h);
              } else ctx.drawImage(clean,x,y,w,h,x,y,w,h);
              continue;
            }
            const ink = eraseScanLine(ctx, x, y, w, h);
            block.color ||= ink;
          }
          continue;
        }
        for (const line of block.lines) {
          const [left,top,right,bottom]=eraseBounds(line);
          const x = bound(Math.floor(left * scale), 0, full.width);
          const y = bound(Math.floor(top * scale), 0, full.height);
          const w = bound(Math.ceil(right * scale), 0, full.width) - x;
          const h = bound(Math.ceil(bottom * scale), 0, full.height) - y;
          if (w <= 0 || h <= 0) continue;
          if (line.ocr) {
            const ink=eraseScanLine(ctx,x,y,w,h);
            block.color ||= ink;
            continue;
          }
          if (!block.color) {
            const paint=inkColor(ctx,noText,x,y,w,h);
            if(paint){
              block.color=paint.color;
              if(paint.reverse)block.reverseInk=true;
            }
          }
          ctx.drawImage(clean, x, y, w, h, x, y, w, h);
          replacedLines.add(line);
          if (line.initialRect) {
            const [l,t,r,b] = line.initialRect;
            const x0 = Math.max(0, Math.floor(l*scale)-1), y0 = Math.max(0, Math.floor(t*scale)-1);
            const iw = Math.ceil(r*scale)+1-x0, ih = Math.ceil(b*scale)+1-y0;
            ctx.drawImage(clean,x0,y0,iw,ih,x0,y0,iw,ih);
          }
        }
      }
      native?.restore?.(ctx,clean,scale);
      finishDecorations(ctx,noText,scale,[...replacedLines],layout.mathInk);
      checkInk?.(ctx,scale);
      const png = full.toDataURL("image/png");
      let image = png;
      if (png.length >= 1050000) {
        const jpeg = full.toDataURL("image/jpeg", 0.94);
        image = jpeg.length < png.length * 0.65 ? jpeg : png;
      }
      return linkStyles ? { image, linkStyles } : image;
    } finally {
      full.width = clean.width = 0;
      full.height = clean.height = 0;
    }
  }

  const typesetter = (...args) => FulltextTypesetter.typesetter(...args);

  return {
    openSource, background, typesetter, groupsForPage, markPublicationIdentifiers, referenceLines, encodingOf, subsetUnicode, texMinus, type3Codes, legacyGlyph, legacyBodySlot, publisherMark,
    _test: {
      flippedRule,contactPairs,
      pageBudget, disposePreview, pageInkChecker, inkColor, fontGlyphCodes, pairedNoteMarks, legendKey, preserveLegendKeys, advComparison, legacyGlyph, joinedSymbols, digitBars, decodeGlyphName, piEncodingEntries, extensionShape, bitmapMinus, isMathExtFont, isMathFont, inlineMath, insertGreek, insertPrintedRuns, outlineChar, quotientSlash, inlineOutlines, inlineBitmaps,
      mathPath, tablePath, compactPlotMarks, lineText, collapseOverprints, inlineFragments, bracketedPowers, normalizeReaderFlow, linesForPage, joinMeasurementLines, groupsForPage, markPublicationIdentifiers, referenceLines, pageText, chromaticInkColor, eraseInlineGlyph, clearDetachedBar, finishDecorations, bylineStar
    }
  };
})();
