/* global TextEncoder, FulltextFonts, FulltextInlineMath */
"use strict";

// Translation services sometimes return HTML, escaped HTML, or Markdown-escaped
// subscripts. Keep only their scientific text styles; never execute provider HTML.
var FulltextText = (() => {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
    minus: "−", times: "×", plusmn: "±", deg: "°", micro: "µ", middot: "·",
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", epsiv: "ε",
    zeta: "ζ", eta: "η", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ",
    sigma: "σ", tau: "τ", phi: "φ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Sigma: "Σ", Phi: "Φ", Omega: "Ω",
    le: "≤", ge: "≥", ne: "≠", approx: "≈", sim: "∼", rarr: "→", harr: "↔",
    radic: "√", sum: "∑", int: "∫", ndash: "–", mdash: "—" };
  const escape = value => String(value).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  // Keep scripts in the same inline painting order. Gecko prints relatively
  // positioned glyphs after the line, moving exponents in PDF text extraction.
  const scriptStyle = kind => "font-size:72%;line-height:0;vertical-align:" +
    (kind === "sub" ? "-0.25em" : "0.38em");
  const formulaStyle = part => part.free ? "white-space:pre-wrap;overflow-wrap:anywhere" :
    "white-space:var(--formula-wrap,inherit)";

  function decode(value) {
    for (let i = 0; i < 2; i++) {
      value = value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
        if (Object.hasOwn(entities, name)) return entities[name];
        if (name[0] !== "#") return entity;
        const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code) : entity;
      });
    }
    // A separately painted umlaut can precede its vowel. Reassociate
    // only an initial consonant + mark + vowel in an ordinary word.
    return value.replace(/\b([BCDFGHJKLMNPQRSTVWXYZ])\u0308([aeiou])(?=[a-z]{2})/g,
        (_,c,v)=>c+(v+"\u0308").normalize("NFC"))
      .replace(/\u00ad/g, "")
      .replace(/\\(?=<\s*\/?\s*s\s*u\s*[bp]\s*>)/gi, "")
      .replace(/<\s*br\s*\/?\s*>/gi, "\n");
  }

  function runs(value) {
    value = decode(String(value));
    const tokens = [], stack = [];
    const pattern = /<\s*(\/?)\s*(s\s*u\s*[bp])\s*>/gi;
    let last = 0;
    for (const match of value.matchAll(pattern)) {
      tokens.push({ text: value.slice(last, match.index) });
      const token = { kind: match[2].replace(/\s/g, "").toLowerCase(), close: !!match[1] };
      tokens.push(token);
      if (!token.close) stack.push(token);
      else if (stack.at(-1)?.kind === token.kind) token.valid = stack.pop().valid = true;
      last = match.index + match[0].length;
    }
    tokens.push({ text: value.slice(last) });
    const result = [], styles = [];
    for (const token of tokens) {
      if (token.text !== undefined) {
        if (!token.text) continue;
        const kind = styles.at(-1) || "";
        if (result.at(-1)?.kind === kind) result.at(-1).text += token.text;
        else result.push({ text: token.text, kind });
      } else if (token.valid) {
        if (token.close) styles.pop();
        else styles.push(token.kind);
      }
    }
    return result;
  }

  function serialize(parts) {
    return parts.map(({ text, kind }) => kind ? "<" + kind + ">" + text + "</" + kind + ">" : text).join("");
  }

  // Proportional print fonts can shape the fraction slash with alternate
  // digits that have no copyable Unicode mapping. Keep the character
  // count stable for links, including saved translations and glossary text.
  const copyableFractions=s=>s.replace(/(\d)⁄(?=\d)/gu,"$1/");

  // A chemical index can itself be a formula. Accept an explicit phase
  // or reaction qualifier, or a common gas on an isolated pressure symbol.
  // Do not infer deeper scripts on an orbital, sample ID or ordinary H12.
  function scriptSpecies(run,previous) {
    if(run.kind!=="sub")return "";
    // The parenthesized material in a melting-temperature index
    // can have its own, smaller chemical indices.
    if (previous && !previous.kind && /(?:^|[^A-Za-z0-9_])T$/u.test(previous.text)) {
      const m=/^[Mm]\(([A-Za-z0-9]{3,32})\)$/u.exec(run.text);
      if (m && isIndexedCompound(m[1])) return run.text;
    }
    const name=run.text.match(/^(?:[A-Z][a-z]?\d{0,2}){1,8}(?=\((?:g|s|l|aq)\)$|,\s*(?:oxidation|reduction)$)/)?.[0];
    if(name)return name;
    if(previous && !previous.kind && /(?:^|[^A-Za-z0-9_])[pP]$/.test(previous.text) &&
       /^(?:[HOND]2|O3|H2O|D2O|CO2|SO[23]|NO2|N2O|NH3|CH4|H2S|Cl2|F2)$/.test(run.text))return run.text;
    return "";
  }

  // Prime-only superscripts are mathematical even when a PDF encodes
  // them as right quotation marks. Keep a single character per stroke
  // for selection, link offsets and the independent print-layer check.
  const printedRun = run => run.kind === "sup" && /^[’'′″]{1,3}$/u.test(run.text)
    ? run.text.replace(/[’']/gu,"′") : run.text;
  const printedPlain = value => runs(value).map(printedRun).join("");

  // Keep both layout measurement and printing on the same run boundaries.
  // Never add font markup to provider requests, formula masks or stored text.
  function* renderedRuns(value) {
    let previous;
    // A separator only shares the baseline of two matching script digits.
    // Keep both digits unchanged for selection and link offsets.
    if (/[₀-₉][./⁄∕][₀-₉]/u.test(value))
      value=value.replace(/([₀-₉])([./⁄∕])(?=[₀-₉])/gu,"$1<sub>$2</sub>");
    if (/[⁰¹²³⁴⁵⁶⁷⁸⁹][./⁄∕][⁰¹²³⁴⁵⁶⁷⁸⁹]/u.test(value))
      value=value.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹])([./⁄∕])(?=[⁰¹²³⁴⁵⁶⁷⁸⁹])/gu,"$1<sup>$2</sup>");
    for (const run of runs(value)) {
      const species=scriptSpecies(run,previous);
      previous=run;
      // Convert before segmentation to avoid full-width CJK quotes.
      const shown = printedRun(run);
      const pieces = species ? [...species.split(/(\d+)/),run.text.slice(species.length)] : [shown];
      for(const [i,piece] of pieces.entries()){
        if (!piece) continue;
        const script = i%2 && i<pieces.length-1 ? "font-size:55%;line-height:0;vertical-align:-0.53em" :
          run.kind ? scriptStyle(run.kind) : "";
        for (const { text, style } of FulltextFonts.segments(piece)) {
          const tag = run.kind || (style ? "span" : "");
          yield { text, tag, style: style + script };
        }
      }
    }
  }

  const plain = value => runs(value).map(run => run.text).join("");
  const normalize = value => serialize(runs(value));
  // PDF.js flags all line-final hyphens as discretionary in some journals.
  // Retain separators between chemical constituents and the groups of a
  // structured award or instrument code even across a page break.
  // A line-final dash is ambiguous. Keep a suspended modifier apart
  // from its conjunction, and keep both halves of a scientific name
  // together. The same decision is used across columns and pages.
  // undefined delegates ordinary word division to the reader.
  function wrappedDash(left,right) {
    // A printed minus or range inside a superscript is never a word
    // break. Keep a following exponent or citation in the same run.
    if(/<sup>[^<]*[-‐‑−–]<\/sup>$/u.test(left))
      return /^(?:<su[bp]>|[.,;:)\]])/u.test(right) ? "" : " ";
    if(!/[-‐‑]$/u.test(left))return;
    // A printed dash before a baseline digit survives even if PDF.js
    // calls it discretionary. Do not read a citation as an endpoint.
    if(/^[ \t]*[+−-]?(?:\d|\.\d)/u.test(right))return "";
    if(/^(?:and|or)\s+(?:(?:near|nearly)\s+)?(?:[α-ωΑ-Ω][′″]{0,2}|[A-Za-z0-9]{1,24})(?:[-‐‑]|<sub>)/u.test(right) &&
       /(?:[A-Za-z0-9α-ωΑ-Ω′″]|<\/su[bp]>)[-‐‑]$/u.test(left))return " ";
    if(/[α-ωΑ-Ω][′″]{0,2}[-‐‑]$/u.test(left) &&
       /^(?:[α-ωΑ-Ω]|[a-z]{3,}\b)/u.test(right))return "";
    // A count before a unit, a numeric locant or a parenthesized
    // subtraction cannot be a word fragment. A numbered material can
    // also carry an acronym. Leave split atoms to the chemistry pass.
    if(/(?:^|[\s,([{−‐‑-])\d+(?:\.\d+)?[-‐‑]$/u.test(left) &&
       /^(?!(?:and|or)\b)\p{L}/u.test(right))return "";
    if(/(?:\d|<sub>[\d.]+<\/sub>)[-‐‑]$/u.test(left) && /^[A-Z]{2,}s?\b/u.test(right))return "";
    if(/[-‐‑]\d+(?:\.\d+)?[A-Z][a-z]?[-‐‑]$/u.test(left) &&
       /^[a-z][A-Z][a-z]?(?![a-z])/u.test(right))return "";
    if(/[α-ωΑ-Ω][′″]{0,2}<sub>[\d.]+<\/sub>[-‐‑]$/u.test(left) && /^phase\b/u.test(right))return "";
    const symbol=left.match(/(?:^|[\s,;(/‐‑-])(?:<sup>\d{1,3}<\/sup>)?((?:[A-Z][a-z]?|[0-9]|<sub>[\d.]+<\/sub>){1,14})[-‐‑]$/u)?.[1];
    if(!symbol || !/[A-Z]/.test(symbol))return;
    if(/^[α-ωΑ-Ω][′″]{0,2}(?:[-‐‑]|\s|$)/u.test(right) ||
       /^(?:based|rich|poor|doped|modified|coated|loaded|containing|enriched|free|deficient|alloyed|derived|phase|type)\b/u.test(right) ||
       symbol==="X" && /^rays?\b/i.test(right))return "";
  }

  function chemicalDash(left,right) {
    const l = plain(left).trim(), r = plain(right).trim();
    return (/\b[A-Z0-9]{1,12}(?:[-‐−–][A-Z0-9]{1,12})*[-‐−–]\d{2,12}[-‐−–]$/.test(l) &&
        /^[A-Z]{1,6}\d{1,8}\b/.test(r)) ||
      (/\b[A-Z][a-z]+(?:[-‐–][A-Z][a-z]+)+[-‐–]$/.test(l) && /^[A-Z][a-z]{2,}/.test(r)) ||
      (/[A-Z][a-z]?(?:<sub>[\d.]+<\/sub>)?[-‐−–]$/.test(left) &&
      /^(?:[A-Z][a-z]?){1,8}<sub>[\d.]+<\/sub>/.test(right)) ||
      (/[α-ωΑ-Ω][′″]?[-‐−–]$/u.test(l) && /^[A-Z]/.test(r)) ||
      (/\b[A-Z]{1,6}[-‐−–]$/.test(l) && (/^(?:\d+[A-Za-z]*|[A-Z][a-z]?(?:\d|$))/.test(r) ||
        /^[A-Z][a-z]?\([A-Z][a-z]?\)/.test(r) &&
          r.slice(0,r.indexOf(")")).split("(").every(s=>elements.has(s))));
  }
  // A bounded, case-sensitive formula with a terminal stoichiometric
  // count. Exclude single-element ions, equipment and sample identifiers.
  function isIndexedCompound(s) {
    if (!/^(?:[A-Z][a-z]?(?:[1-9]\d?)?){2,8}$/u.test(s) ||
        !/(?:O|S|N|F|Cl|Br|C)(?:[2-9]|1\d|2[0-4])$/u.test(s)) return false;
    const atoms=s.match(/[A-Z][a-z]?/gu);
    return new Set(atoms).size>=2 && atoms.some(t=>t.length===2) && atoms.every(t=>elements.has(t));
  }

  // For plain stoichiometry the PDF may use a small digit on the same
  // baseline, or a provider may flatten a group such as Fe3(PO4)2.
  // Interpret only a complete chemical token. Do not change identifiers,
  // sample numbers, iron alloy grades or any provider input / link offset.
  const elements=new Set(("H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr "+
    "Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg "+
    "Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og").split(" "));
  function compositionNumbers(value){
    if(!/[A-Z][a-z]?\d/.test(value))return value;
    const mark=s=>s.replace(/\d+(?:\.\d+)?/g,"<sub>$&</sub>");
    const atom=/[A-Z][a-z]?/g;
    // Require a multi-letter element with a second stoichiometric
    // number, or a complete multicomponent composition totalling 100.
    const token=/(?<![A-Za-z0-9])(?:[A-Z][a-z]?(?:\d{1,3}(?:\.\d{1,4})?)?){2,12}(?![A-Za-z0-9]|[.]\d)/g;
    const chem=s=>{
      const names=s.match(atom),numbers=s.match(/\d+(?:\.\d+)?/g);
      if(numbers?.length>=2 && names.length>=2 && new Set(names).size>=2 &&
          names.every(t=>elements.has(t)) && names.some(t=>t.length===2) &&
          (/(?:O|S|N|F|Cl|Br|C)\d{1,2}$/.test(s) && numbers.every(x=>+x<=24) ||
           numbers.length>=3 && numbers.length===names.length && Math.abs(numbers.reduce((s,t)=>s+Number(t),0)-100)<.01))
        return mark(s);
      return s;
    };
    // Process just the untagged runs. Explicit subscript, superscript
    // and gas-state metadata must keep their existing nesting levels.
    const q=runs(value);
    let modified=false;
    for(const [i,part] of q.entries()){
      if(part.kind)continue;
      const original=part.text;
      let t=original.replace(token,chem);
      if(q[i+1]?.kind==="sub" && /^\d{1,2}$/.test(q[i+1].text) &&
         (q[i-1]?.kind==="sub" || /[A-Z][a-z]?[(（]/.test(t))){
        t=t.replace(/[(（]([A-Z][a-z]?)(O|S|F|Cl)([2-9])[)）]$/u,
          (all,a)=>elements.has(a)?mark(all):all);
      }
      if(t!==original){part.text=t;modified=true;}
    }
    return modified?serialize(q):value;
  }

  // Only change a confirmed word split. A new boundary between two
  // ideographs needs evidence on both sides. Uncertain cuts stay put.
  function wordEdge(left,right) {
    if(!/\p{Script=Han}$/u.test(left) || !/^\p{Script=Han}/u.test(right))return 1;
    const a=left.slice(-14),n=a.length;
    const spans=wordRanges(a+right.slice(0,14),4,proseWords);
    if(spans.some(([i,j])=>i<n && j>n))return -1;
    return (spans.some(([,j])=>j===n) || /[的和与與或及了]/u.test(a.at(-1))) &&
           (spans.some(([i])=>i===n) || /^的/u.test(right)) ? 1 : 0;
  }

  // A short bar on a crystal index belongs to one digit. Keep the exact
  // original spelling for display and copy. The key is for comparison only.
  // No ordinary quantities, unpaired brackets or line-spanning matches.
  function barredIndices(s,includePlain=false) {
    if(!includePlain && !/\d[\u0304\u0305]/u.test(s))return [];
    const close={"(":")","（":"）","[":"]","{":"}","⟨":"⟩","〈":"〉"};
    const result=[];
    const token=/([（({⟨〈\[])[ \t\u00a0\u2009\u202f]{0,2}(?:\d[\u0304\u0305]?[ \t\u00a0\u2009\u202f]{0,2}){3,4}([）)}⟩〉\]])|(?<![A-Za-z0-9_])[PIFRABC][ \t\u00a0]{0,2}[ambcdefgn]?[ \t\u00a0]{0,2}[1346][\u0304\u0305]?[ \t\u00a0]{0,2}[ambcdefgn](?![A-Za-z0-9_\p{M}])/gu;
    for(const {0:text,1:open,2:end,index:start}of s.matchAll(token)){
      if(open && end!==close[open] || !includePlain && !/[\u0304\u0305]/u.test(text))continue;
      const key=text.normalize("NFKC").replace(/\s/gu,"").replace(/\u0304/g,"\u0305");
      result.push({start,end:start+text.length,text,key,bare:key.replace(/\u0305/g,"")});
    }
    return result;
  }

  // Attach a short technical label to its number. Existing display parts
  // are atomic, including any nested scripts. Union only real overlaps,
  // never an entire list of adjacent labels. All indices are into the
  // original markup, and neither the text nor the link offsets change.
  // Both the screen fit and the PDF readback use these exact offsets.
  // Keep the predicate independent of the following long measurement.
  function quantityWords(value){
    const wanted=/(?:[约約][为為]|[约約]等[于於]|[高低大小多少等][于於]|至[少多]|(?:[上提回攀]?升|[下骤驟]?降|增[加大]|[减減][少小]|提高|降低)[至到])(?=[ \t]*[~∼≈±+−-]?\d)|(?<![A-Za-z\d.])\d{1,4}(?:\.\d{1,3})?(?:倍(?![于於])|次|天|小时|小時|分钟|分鐘|秒)/gu;
    return value.matchAll(wanted);
  }

  // One definition for break protection and visible slash clearance.
  // Keep material IDs, paths, ordinary slashes and nested indices out.
  function* numericFractions(s) {
    const token=/(?<![A-Za-z0-9_#.:/∕>]|[A-Za-z]-)([+−-]?)(\d{1,3}(?:\.\d{1,4})?)∕\d{1,3}(?:\.\d{1,4})?(?![0-9_:/∕<]|\.\d)/gu;
    for(const m of s.matchAll(token)){
      const start=m.index,end=start+m[0].length;
      const coefficient=/[A-Za-z]/.test(s[end]||"");
      if(coefficient && !/[=≈≤≥][ \t]{0,2}$/u.test(s.slice(Math.max(0,start-3),start)))continue;
      yield {start,slash:start+m[1].length+m[2].length,end,coefficient};
    }
  }
  function technicalParts(parts,credits,join) {
    const s=parts.map(p=>p.text).join("");
    if(s.length>45000)return parts;
    const han=/\p{Script=Han}/u.test(s),indices=barredIndices(s);
    if(!han && !indices.length && !/[′″]<sub>|<sup>[−-]|\d∕\d/u.test(s))return parts;
    // Contributor names are short, independent labels. Protect the
    // inter-word spaces, never the descriptions following the names.
    const spans=credits && !/<su[bp]>/i.test(s) ? credits.map(g=>[g.start,g.end]) : [];
    for(const {start,end}of indices)spans.push([start,end]);
    let citedMeasure=false;
    if(join && join.size%2===0){
      const indices=[...join];
      for(let i=0;i<indices.length;i+=2){
        const a=indices[i],b=indices[i+1];
        if(!(a<b && b<=s.length) || !/^(?:\p{Script=Han}+[（(]?|\d{1,4}(?:\.\d{1,3})?(?:倍|次|天|小时|小時|分钟|分鐘|秒))$/u.test(s.slice(a,b)))continue;
        spans.push([a,b]);
        // A newly locked predicate can exceed the usual tail budget.
        // Keep a short terminal citation with the complete measurement,
        // leaving a break between the predicate and that measurement.
        if(s.length-b<=36){
          const suffix=s.slice(b);
          const ref=suffix.match(/[ \t]*[)）]?[ \t]*[。.]?[ \t]*\[\d+(?:[ \t]*[,，–—−-][ \t]*\d+)*\][。；.!?！？]?[ \t]*$/u);
          if(ref && plain(suffix).length<=18){
            const term=suffix.slice(0,ref.index).trim().replace(/^[+−-]/,"");
            if(term && measurementTerms(term).next().value?.[0]===term){
              spans.push([b,s.length]);
              citedMeasure=true;
            }
          }
        }
      }
    }
    const add=(re,citation=false)=>{
      for(const m of s.matchAll(re)){
        if(m[0].length>32 || /[\r\n]/.test(m[0]))continue;
        const start=citation && !/^文[献獻]/.test(m[0]) ? citationStart(s,m.index) : m.index;
        spans.push([start,m.index+m[0].length]);
      }
    };
    // An existing equation atom may end at the numerator in n = 1∕3.
    // Join the complete short fraction without capturing an ID or a unit.
    if(s.includes("∕"))
      for(const part of numericFractions(s)){
        // A coefficient attached to a variable already belongs to that formula.
        if(!part.coefficient)spans.push([part.start,part.end]);
      }
    // A short printed quotient can be split into a coefficient, a prime,
    // an index and a bare slash. Rejoin just one indexed numerator and
    // one denominator, keeping the outer operators available for wrapping.
    if(s.includes("′") || s.includes("″"))
      add(/(?<![A-Za-z0-9_:/.])\d{0,2}[A-Za-zα-ωΑ-Ω][′″]<sub>[A-Za-z0-9]{1,3}<\/sub>[ \t]?\/[ \t]?[A-Za-zα-ωΑ-Ω](?![A-Za-zα-ωΑ-Ω0-9₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹_/:<′″]|\.[a-zA-Z0-9])/gu);
    // A single indexed variable can be split across three display parts,
    // e.g. (μ′), a source space and a raised negative power. Lock the
    // printed atom, preserving the space, link offsets and request text.
    if(s.includes("<sup>"))
      add(/(?:\([A-Za-zα-ωΑ-Ω][′″]?\)|(?<![A-Za-zα-ωΑ-Ω\d/:.])[A-Za-zα-ωΑ-Ω][′″]?)[ \t\u00a0\u2009\u202f]{1,2}<sup>[−-]\d{1,2}<\/sup>/gu);
    if(!han)return joinTechnicalSpans(parts,s,spans);
    // Keep a short coefficient with ×10 and its raised exponent. Limit
    // ranges to two decimal values, leaving surrounding prose and long
    // factors free to wrap. The existing span length cap still applies.
    if(s.includes("×") && s.includes("<sup>"))
      add(/(?<![A-Za-z0-9_:/.+−-])(?:[+−-]?\d{1,3}(?:\.\d{1,3})?|\(\d{1,2}\.\d{1,3}[–−-]\d{1,2}\.\d{1,3}\))[ \t\u00a0\u2009\u202f]{0,2}×[ \t\u00a0\u2009\u202f]{0,2}10<sup>[+−-]?\d{1,2}<\/sup>/gu);
    add(/(?:附?[图圖]|(?<![发發])表|公式|式|方程|第)[ \t]{0,2}(?:[（(][Ss]?\d{1,4}[a-z]?[)）]|[Ss]?\d{1,4}(?:[a-z](?:[–−-][a-z])?|[（(][a-z](?:[–−-][a-z])?[）)])?|[IVX]{1,4}(?![A-Za-z]))/gu);
    // Keep both printed endpoints of one range. Each anchor retains
    // its original offsets and remains independently clickable.
    add(/(?:公式|方程|式)[ \t]*[（(][Ss]?\d{1,4}[a-z]?[）)][ \t]*[~∼～—–−-][ \t]*[（(][Ss]?\d{1,4}[a-z]?[）)]/gu);
    add(/(?:文献|文獻|\p{Script=Han})[ \t]{0,2}\[\d{1,4}(?:[，,–—−-] ?\d{1,4}){0,5}\]/gu,true);
    add(/[（(](?:[−\-]?\d\u0305?[ \t]{0,2}){2,4}[−\-]?\d{1,2}\u0305?[)）]/gu);
    // Spaces within a three- or four-index plane family or direction
    // are not line breaks. Match both delimiters and leave compact
    // square-bracket citations and comma-separated lists to the linker.
    const closeIndex={"{":"}","⟨":"⟩","〈":"〉","[":"]"};
    for(const m of s.matchAll(/([{⟨〈\[])[ \t]?(?:[−-]?\d\u0305?[ \t\u00a0]{1,2}){2,3}[−-]?\d\u0305?[ \t]?([}⟩〉\]])/gu)){
      if(closeIndex[m[1]]===m[2])spans.push([m.index,m.index+m[0].length]);
    }
    add(/(?<![0-9.])[−-]?\d{1,5}(?:\.\d{1,4})?[ \t]{1,2}(?:[kGM]?[Hh]z|[mμkM]?Ω(?:·?c?m)?|wt\.? ?%|dB|[nmcμ]?m|Oe|MPa|emu\/g|°C|℃|K)(?![A-Za-z])/gu);
    // A compact quantity/unit label can break at the slash, even
    // inside parentheses. Exclude URLs, chemical chains and prose.
    add(/(?<![A-Za-z0-9.:/])[A-Za-zα-ωΑ-Ω]{1,4}[ \t]?\/[ \t]?(?:dB|[kGM]?Hz|[nμmc]?m|[mkMG]?Pa|[μmk]?A|[μmk]?V|[μmk]?Ω|Oe|T|K|°C|℃|%)(?![A-Za-z0-9/])/gu);
    // The exponent on a compound unit belongs with its denominator.
    // Keep the ratio together while allowing a break before the unit.
    add(/(?<![A-Za-z0-9.:/])(?:atoms?|ions?|particles?|photons?|electrons?|counts?|[nμmkMG]?[AWJNV]|mg|g|原子|离子|離子|粒子)[ \t]?\/[ \t]?(?:[μmnck]?m)(?:<sup>[23]<\/sup>|[²³])(?![A-Za-z0-9/])/gu);
    add(/(?<![A-Za-z0-9.:/])[nμmc]?m(?:<sup>[23]<\/sup>|[²³])[ \t]?\/[ \t]?(?:atoms?|ions?|particles?|[ms]|mol|[mk]?g|原子|离子|離子|粒子)(?![A-Za-z0-9/])/gu);
    // Keep compact units split by a publisher's spaces together. The
    // number distinguishes concentrations from adjacent variables M, L.
    add(/(?<![A-Za-z\d.])\d{1,4}(?:\.\d{1,3})?(?:[ \t\u00a0\u2009\u202f]{0,2}[mμµn]?M[ \t\u00a0\u2009\u202f]{1,2}L|°[ \t\u00a0\u2009\u202f]{1,2}min)[ \t\u00a0\u2009\u202f]{0,2}<sup>[−-]1<\/sup>/gu);
    // A short assignment often consists of two separately protected
    // formula runs and a bare '='. Only bridge to a numeric right side.
    // A comparison between long expressions may still wrap normally.
    add(/(?<![A-Za-z0-9])[a-zA-Zα-ωΑ-Ω]{1,3}(?:<sub>[A-Za-z\d]{1,5}<\/sub>|\([A-Za-z\d]{1,7}\))?[\t ]{0,2}[=≈≤≥][\t ]{0,2}[-−+]?\d{1,5}(?:\.\d{1,4})?(?!\d)/gu);
    add(/(?<![0-9.])[−-]?\d{1,5}(?:\.\d{1,5})?[ \t]{0,2}[~∼～—–−][ \t]{0,2}[−-]?\d{1,5}(?:\.\d{1,5})?(?!\d)/gu);
    add(/×[ \t]{0,2}\d{1,4}(?:\.\d{1,4})?[ \t]{0,2}(?:[cnμm]?m|[μm]?L|nm|g|[kM]?Pa)(?![A-Za-z])/gu);
    const result=joinTechnicalSpans(parts,s,spans);
    if(citedMeasure)result.at(-1).citedMeasure=true;
    return result;
  }

  function joinTechnicalSpans(parts,s,spans){
    if(!spans.length)return parts;
    let at=0;
    for(const p of parts){
      if(p.math)spans.push([at,at+p.text.length]);
      at+=p.text.length;
    }
    spans.sort((a,b)=>a[0]-b[0] || b[1]-a[1]);
    const result=[];
    at=0;
    for(let k=0;k<spans.length;k++){
      let [start,end]=spans[k];
      while(spans[k+1]?.[0]<end)end=Math.max(end,spans[++k][1]);
      if(start>at)result.push({text:s.slice(at,start)});
      if(end>start)result.push({text:s.slice(start,end),math:true});
      at=end;
    }
    if(at<s.length)result.push({text:s.slice(at)});
    return result;
  }

  // Layout-only joins must never send the last character of a sentence
  // inside a formula placeholder. Measure and print the same spans.
  function displayParts(value,measured=false) {
    const date = /^(收稿 |修回 |录用 |錄用 |发表 |發表 |在线(?:发表)? |線上(?:發表)? )(\d{4}年\d{1,2}月\d{1,2}日)$/.exec(value);
    if (date) return [{ text: date[1] }, { text: date[2], math: true }];
    const parts = formulaParts(value);
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i], prev = parts[i-1];
      if (prev.math || !part.math) continue;
      let tail;
      if (/^<sup>[−-]\d{1,2}<\/sup>/u.test(part.text)) {
        // A PDF or provider can leave a space before a negative power.
        // Keep the short unit with its exponent, without changing the
        // translation request, selectable text or link positions.
        tail=prev.text.match(poweredUnitEnd)?.[0];
      }
      if (!tail && /^<sup>(?:\[[\d,\s–—−-]+\]|[\d,\s–—−-]+)<\/sup>$/u.test(part.text)) {
        // A source-backed reference following a number stays AFTER
        // the full stop. Keep that separator with the raised digits.
        const end=prev.text.match(/(?:\p{Script=Han}|[。！？])\s*$/u);
        if(end){
          const wide=measured && part.text.length>=27 && /(?:\d{1,4},\s*){4}\d/u.test(part.text);
          tail=prev.text.slice(citationStart(prev.text,end.index,wide));
        }
        else if (/[：:]$/u.test(prev.text)) tail=finalPhrase(prev.text);
      } else if (/^[α-ωΑ-Ω]/u.test(part.text)) {
        // Avoid stranding the name of a function at the end of a line,
        // e.g. tan followed by the entire loss-tangent ratio on the next.
        tail = prev.text.match(/(?<![A-Za-z])(?:arcsin|arccos|arctan|sin|cos|tan|sinh|cosh|tanh|ln|log)[ \t\u00a0]+$/u)?.[0];
      }
      if (tail) {
        prev.text = prev.text.slice(0,-tail.length);
        part.text = tail + part.text;
      }
    }
    return parts;
  }
  // Source emphasis is a hint to the typesetter only. Match a label by
  // role and punctuation in the translation; never use the English byte
  // count as a Chinese character offset. Do not inherit a whole sentence
  // when the provider dropped a heading or moved it across a page.
  function emphasis(value,hint) {
    if(!hint)return [];
    const s=plain(value);
    let label;
    if(hint.role==="caption"){
      label=s.match(/^\s*(?:(?:fig(?:ure)?\.?|table|scheme|plate)\s*|[图圖表]\s*)(?:[Ss]?\d+[a-z]?|[IVX]+)[.．:：|]?/i)?.[0];
      if(hint.captionNumber && label){
        const id=label.trim().match(/(?:[Ss]?\d+[a-z]?|[IVX]+)(?=[.．:：|]?$)/i)?.[0];
        if(!id || id.toUpperCase()!==hint.captionNumber.toUpperCase())return [];
        if(hint.entire)label=s;
        else if(hint.opening){
          const title=s.slice(label.length).match(/^[^。\n！？:：]{2,190}?(?:[。：:]|\.(?=\s))(?=\s*\S)/u)?.[0];
          if(title && title.replace(/\s/g,"").length<=hint.opening*1.3+4)label+=title;
        }
      }
    }else if(hint.role==="name"){
      label=s.match(/^[\p{Script=Han}·]{2,6}?(?=于|於|自|在|从|從|分别|現|现|为|為|是|曾|，|教授|博士|[0-9])/u)?.[0] ||
        s.match(/^\p{Lu}[\p{L}.'’-]+(?:\s+\p{Lu}[\p{L}.'’-]+){1,3}(?=\s|[，,])/u)?.[0];
    }else if(hint.role==="support"){
      label=s.match(/^(?:补充信息|補充資訊|補充信息|补充材料|補充材料|支援資訊|支持信息|Supplementary (?:information|material)s?|Supporting information)[:：]?/i)?.[0];
    }else if(hint.role==="lead"){
      if(hint.section && s.normalize("NFKC").trim().match(/^(\d{1,2}(?:\.\d{1,2})+)/)?.[1]!==hint.section)return [];
      const m=s.match(/^(\s*(?:\d+(?:\.\d+)*\.?\s+)?[^。\n！？:：；]{1,108}?(?:[。：:]|\.(?=\s)))/u);
      if(m && (hint.colon ? /[:：]$/.test(m[1]) : true) &&
          m[1].replace(/\s/g,"").length<=hint.count*1.35+4 && m[1].length<s.length)label=m[1];
    }
    if(!label && hint.role!=="panels")return [];
    const spans=label ? [{start:0,end:label.length,bold:!!hint.bold,italic:!!hint.italic}] : [];
    if(hint.credits && hint.role==="lead" && hint.colon){
      // Repeated contributor names are formatted in the source. Match only
      // a complete personal name and its colon, never the translated duties.
      const names=Array.isArray(hint.credits) ? new Set(hint.credits) : null;
      for (const m of s.matchAll(/(?<=[。；;]|\.\s)\s*((?:\p{L}[\p{L}.’'-]*\s+){1,4}\p{Lu}[\p{L}.’'-]+[：:])/gu)) {
        if(names ? !names.has(m[1].slice(0,-1).replace(/\s/g,"").normalize("NFKC")) :
            !/^(?:\p{Lu}[\p{L}.’'-]*\s+){1,4}\p{Lu}/u.test(m[1]))continue;
        const end=m.index+m[0].length,start=end-m[1].length;
        if(start>=label.length)spans.push({start,end,bold:!!hint.bold,italic:!!hint.italic});
      }
    }
    if((hint.role==="caption" || hint.role==="panels") && hint.panels){
      for(const m of s.matchAll(/[(（][a-z](?:\s*[,，、–-]\s*[a-z]){0,6}[)）]/giu)){
        for(const g of m[0].matchAll(/[a-z]/giu)){
          const start=m.index+g.index;
          if(hint.panels.includes(g[0]))spans.push({start,end:start+1,bold:true});
        }
      }
    }
    return spans;
  }

  // Keep the panel marker with the first material/word, including when
  // that word is a protected chemical with raised or lowered characters.
  // No nonprinting joiners: offsets used by PDF annotations stay valid.
  function captionParts(parts,selected) {
    const result=[];
    for(const [i,item] of parts.entries()){
      // For a measured repair, touch only the affected math spans.
      if(selected && (!item.math || !selected.has(i))){result.push(item);continue;}
      if(item.math){
        const prev=result.at(-1);
        const mark=!prev?.math && prev?.text.match(/(?:[（(][a-z][）)]|(?<=[\s。；，])[a-z][）)])\s*$/iu);
        if(mark && plain(item.text).length<=32){
          prev.text=prev.text.slice(0,mark.index);
          result.push({math:true,text:mark[0]+item.text});
        }else result.push(item);
        continue;
      }
      let offset=0;
      for(const m of item.text.matchAll(/(?:[（(][a-z][）)]|(?<=[\s。；，])[a-z][）)])\s*(?:[“「]?\p{Script=Han}{1,2}|[A-Za-z0-9][-A-Za-z0-9/]{0,15})(?![-A-Za-z0-9/<])/giu)){
        if(m.index>offset)result.push({text:item.text.slice(offset,m.index)});
        result.push({text:m[0],math:true});
        offset=m.index+m[0].length;
      }
      if(offset<item.text.length)result.push({text:item.text.slice(offset)});
    }
    return result;
  }

  // Choose a short phrase at the edge, never a break inside a script.
  // The input is an unprotected text run. Limit dictionary work to its end.
  function finalPhrase(s) {
    const m=s.slice(-15).match(/([\u3400-\u9fff]{3,14})([。！？；：:]?)$/u);
    if (!m) return "";
    const run=m[1], n=run.length;
    let keep=Math.min(4,n);
    if (n>4) {
      const words=wordSegmenter()?.segment(run);
      for (const k of [4,3,5]) {
        const word=words?.containing(n-k);
        if (word?.index===n-k && (word.segment.length>1 || /[的其该該可为為]/u.test(run[n-k]))) {
          keep=k;
          break;
        }
      }
    }
    // The short-caption fallback and regular paragraphs must agree on
    // scientific words even when ICU offers a break inside a prefix.
    const term=wordRanges(run,1,proseWords).find(([a,b])=>a<n-keep && n-keep<b);
    if(term)keep=n-term[1]>=3 ? n-term[1] : n-term[0];
    return run.slice(-keep)+m[2];
  }

  // A long identifier can exhaust the normal look-back before the
  // paragraph tail finds a word edge. Captions and formula lead-ins can
  // also end without a full stop. Protect a short suffix in those cases.
  function shortEnding(parts,value) {
    const last=parts.at(-1);
    if (!last || last.math || value.length<12 || /[\r\n]/.test(value) ||
        !/\p{Script=Han}/u.test(value)) return parts;
    const prev=parts.at(-2);
    // A compact chemical label and its final reference form one unit.
    if (prev?.math && /<\/su[bp]>$/u.test(prev.text) &&
        /^[ \t]{0,2}\[\d{1,4}\][)）]?[。.]$/u.test(last.text) &&
        plain(prev.text).length<=16)
      return [...parts.slice(0,-2),{math:true,text:prev.text+last.text}];
    // Unfinished prose after a citation can continue in the next column.
    if (prev?.math && /(?:<\/sup>|\])$/u.test(prev.text) &&
        /^\s*[,，、]/u.test(last.text) && !/[。！？；：:]$/u.test(last.text)) return parts;
    const keyword=/^(?:关键词|关键字|關鍵詞|關鍵字)[ ：:]/u.test(value) &&
      last.text.match(/(?:^|[ \t·，、；])([\u3400-\u9fff]{1,3}[-–−‐][\u3400-\u9fff]{1,3})$/u)?.[1];
    // Keep a short equation lead-in as one phrase immediately after
    // a reference. It has no final stop, so normal tail fitting might
    // split off just the verb on a line before the displayed equation.
    const lead=prev?.math && /(?:\]|<\/sup>)$/.test(prev.text) &&
      /^\p{Script=Han}{3,4}[为為如]$/u.test(last.text);
    const end=keyword || (lead ? last.text : finalPhrase(last.text));
    if (!end) return parts;
    const out=parts.slice(0,-1);
    if (last.text.length>end.length) out.push({text:last.text.slice(0,-end.length)});
    out.push({text:end,math:true});
    return out;
  }

  // A long unbreakable tail can make the penultimate line look truncated
  // in a narrow column. Offer one extra break between two protected spans.
  // Keep at least three Han characters plus punctuation on the final line.
  function endingBreak(end,previous) {
    if (!/^[\u3400-\u9fff]{5,8}[。！？；]$/u.test(end)) return 0;
    const words=wordSegmenter()?.segment(end),terms=wordRanges(end,1,proseWords);
    for (const keep of [5,4]) {
      const at=end.length-keep;
      if(terms.some(([a,b])=>a<at && at<b))continue;
      if (keep===5 && /[的中和与與及或]/.test(end[at-1]) ||
          keep===4 && /[的该該可]/.test(end[at])) return at;
      const word=words?.containing(at);
      if (at>1 && word?.index===at && word.segment.length>=2) return at;
      // In a five-character tail, two final two-character words can
      // stand alone. A fixed five-character lock would strand the last
      // character of the preceding term at the beginning of the line.
      if (at===1 && word?.index===1 && word.segment.length===2 &&
          words.containing(3)?.segment.length===2 &&
          /\p{Script=Han}/u.test(previous || "") && !/[的和与與及或、]/u.test(previous)) return 1;
    }
    return 0;
  }

  // A long protected final group may start on the last character of
  // a word immediately before an equation or a parenthesis. Keep the
  // word intact but let the group start after it, away from scripts.
  function trailingBoundary(part,pos,suffix,width) {
    if (pos<1 || !/^\p{Script=Han}{2}$/u.test(part.slice(pos-1,pos+1))) return;
    // A three-character term after 的 may have been split 1+2 by
    // the segmenter. A short cited phrase can stand on its own.
    if (part[pos-2]==="的" && /^\p{Script=Han}{2}$/u.test(part.slice(pos)) &&
        /^\p{Script=Han}{2}\[\d[\d,，–—−-]{2,13}\]。$/u.test(suffix)) {
      return [pos-1,part.length];
    }
    if (width<=8) return;
    const after=part.slice(pos+1)+suffix;
    let cut=pos+1;
    // Keep the reference number with its label before a copyright notice.
    const credit=part.slice(cut).match(/^\d{1,4}[,，]\s*(?=©\s*\d{4})/u);
    // A year with a following publisher can start its own line.
    // Leave an intervening space at the end of the preceding word.
    const dated=after.match(/^([ \t]*)(?:19|20)\d\d[,，][ \t]*[A-Z][a-z]/u);
    if (dated) cut+=dated[1].length;
    else if (credit) cut+=credit[0].length;
    else if (!/^(?:[(（][^()（）\n]+[)）]|\[(?:图|圖|表|式)\d|[α-ωΑ-Ω](?:[′″]|<su[bp]>))/u.test(after)) return;
    const rest=plain(part.slice(cut)+suffix);
    if (Array.from(rest.replace(/\s/gu,"")).length<6 || /^[（(]\s*\d[\d,， –—−-]*[)）][。.]?$/u.test(rest)) return;
    const at=pos-1;
    if (at>0 && /\p{Script=Han}/u.test(part[at-1])) {
      const lo=Math.max(0,at-12),sample=part.slice(lo,pos+1);
      const word=wordSegmenter()?.segment(sample).containing(at-lo);
      if (!word?.isWordLike || word.index+lo!==at || word.segment.length!==2) return;
    }
    return [at,cut];
  }

  // A bare acronym followed by a Chinese noun, or its short
  // parenthesized form. Exclude single letters and mixed-case formulas.
  const acronymTail=/^(?:[A-Z]{2,6}\p{Script=Han}{2}|(?:（[A-Z]{2,6}s?）|\([A-Z]{2,6}s?\))\p{Script=Han})/u;
  const percentTail=/^[+−-]?\d+(?:\.\d+)?[ \t]*(?:(?:at|vol|wt|mol)\.?[-−]?[ \t]*)?[%％][。！？；]?(?:<sup>[\d,，–−-]+<\/sup>)?[。！？；]?$/iu;
  // A long final phrase can contain a short word, an abbreviation
  // and a citation. Offer a break within the automatic ending only,
  // never inside a previously protected formula or script.
  function tailOpportunity(parts,labels,plan,prose){
    let choice=plan?.tail || plan?.seam;
    const last=parts.at(-1);
    if(parts===labels || !last?.math || !choice)return parts;
    const end=plain(last.text);
    if(end.length<5 || end.length>32 || !/\p{Script=Han}/u.test(end))return parts;
    // A short verb may have been pulled into a protected ending.
    // Offer a break before a complete aside, noun phrase or quantity.
    // Existing labels, mathematical ranges and word locks still win.
    const label=/[图圖表式]\s*(?:[Ss]?\d|[IVX])/u.test(end);
    const closing=label ? /^(\p{Script=Han}{1,2})[（(][^()（）\n]+[)）][。！？；]$/u :
      /^(\p{Script=Han}{1,2})(?:的[^\s，。；]+|[+−-]?\d+(?:\.\d+)?[ \t]+[\p{Letter}℃%]+)[。！？；]$/u;
    let cut=prose && end.match(closing)?.[1].length;
    // Prefix context can cause the dictionary to absorb a syllable of
    // the final predicate. Check for two complete two-character words
    // at the actual seam before offering a break between them.
    if(!cut && prose && plan.seam && /^\p{Script=Han}{3}的[。！？]$/u.test(end)){
      const short=(parts.at(-2)?.text||"").slice(-1)+end;
      const pairs=wordRanges(short,4,proseWords);
      if(pairs[0]?.[0]===0 && pairs[0][1]===2 && pairs[1]?.[0]===2 && pairs[1][1]===4)cut=1;
    }
    if(label && !cut)return parts;
    const blocked=new Set();
    let right=end.length;
    for(let i=labels.length-1;i>=0 && right>0;i--){
      const token=labels[i],start=right-plain(token.text).length;
      if(token.math)for(let j=Math.max(start+1,1);j<right;j++)blocked.add(j);
      right=start;
    }
    const preceding=plain(parts.at(-2)?.text||"").slice(-12),offset=preceding.length;
    const context=preceding+end,words=wordRanges(context,4,proseWords);
    // A range or comparison may span multiple protected measurements.
    // Do not strand the connecting character on either side of the cut.
    for(const m of context.matchAll(/(?<=[A-Za-zα-ωΑ-Ω\d%‰℃])[ \t]*[和及或与與至到][ \t]*(?=[A-Za-zα-ωΑ-Ω\d+−-])/gu))
      for(let j=m.index-offset;j<=m.index-offset+m[0].length;j++)blocked.add(j);
    const restricted=label || plan.seam && !words.some(([l,r])=>l<offset && r>offset) &&
        !(last.breakBefore && acronymTail.test(end));
    if(restricted && !cut)return parts;
    for(const [l,r] of words)
      for(let j=Math.max(l-offset+1,1);j<r-offset;j++)blocked.add(j);
    let width=0;
    for(let i=end.length-1;i>0;i--){
      width+=/[\p{Script=Han}。，：；、（）【】]/u.test(end[i]) ? 1 : .53;
      if(width<3.7 || blocked.has(i) || restricted && i!==cut)continue;
      const a=end[i-1],b=end[i];
      if(!/[\p{Script=Han}，。；、（【）】]/u.test(a+b) ||
          /[\s(（【“‘\uD800-\uDBFF]/u.test(a) || /[\s\p{M}\u200d)）】」”。，、；：？！,.!?%°℃]/u.test(b))continue;
      // A single Latin or Greek letter can introduce a CJK term.
      // Do not detach it unless it already belongs to a measurement.
      if(/\p{Script=Han}/u.test(b) && (/[\da-z]/u.test(a) ||
          /[A-Zα-ωΑ-Ω]/u.test(a) && !/[A-Z°]/u.test(context[offset+i-2]) && !blocked.has(i-1)))continue;
      // Keep a parenthesized quantity or pair of labels together.
      const left=context.slice(0,offset+i);
      if(!/[，；、]/u.test(a) && /[(（][^()（）]*$/u.test(left) && /^[^()（）]*[)）]/u.test(end.slice(i)))continue;
      // Require complete words. Allow an intervening particle only
      // with another complete word on the far side of the particle.
      if(i!==cut && /^\p{Script=Han}{2}$/u.test(a+b)){
        const ends=k=>words.some(([,r])=>r===offset+i+k);
        const starts=k=>words.some(([l])=>l===offset+i+k);
        if(!(ends(0) || /[了过過到着]/u.test(a) && ends(-1)) ||
           !(starts(0) || /[或至与與和]/u.test(b) && starts(1)))continue;
      }
      if(--choice)continue;
      const at=Array.from(end.slice(0,i)).length;
      return [...parts.slice(0,-1),{...last,text:slice(last.text,0,at)},
        {text:slice(last.text,at),math:true,breakBefore:true}];
    }
    return parts;
  }

  // Keep the end of a Chinese sentence, its citations and punctuation
  // together. This only changes break opportunities in the final few
  // characters. It must not cut a script, a URL or a compound in half.
  // The typesetter can release the lock for very narrow boxes.
  function paragraphTail(parts,value,prose,words) {
    // The amount already has the citation. Do not pull a syllable
    // from the preceding noun to satisfy a second ending constraint.
    if(parts.at(-1)?.citedMeasure)return parts;
    if (value.length < 18 || !/\p{Script=Han}/u.test(value) || /[\r\n]/.test(value) ||
        !/[。！？；）】」”\].](?:<sup>\d[\d,，–—−\s-]{0,64}<\/sup>)?\s*$/u.test(value)) return parts;
    let width=0, suffix="";
    const advance = c => /\p{Script=Han}|[。，：；、（）【】]/u.test(c) ? 1 : .53;
    for (let j=parts.length-1;j>=0;j--) {
      const part=parts[j];
      if (part.math) {
        const chars=plain(part.text);
        if (chars.length>16) return parts;
        for (const c of chars) width+=advance(c);
        suffix=part.text+suffix;
      } else {
        if (/[<>]/.test(part.text)) return parts;
        // A citation at the end of a list item belongs to that item.
        // Let the display pass attach it before measuring the following
        // symbol. A fixed-width tail here can split the preceding noun.
        if(/[、，；]$/u.test(part.text) && /^<sup>\d[\d,，–—− \t-]{0,64}<\/sup>[A-Za-zα-ωΑ-Ω]/u.test(suffix))
          return parts;
        let pos=part.text.length;
        for (const c of Array.from(part.text.slice(-26)).reverse()) {
          pos-=c.length;
          width+=advance(c);
          if (width>10) return parts;
          // Let a self-contained final expression start after the colon.
          const split=suffix && width>=5.5 && /[：；，]/u.test(c);
          if(split)pos++;
          else if (width<6 || !/\p{Script=Han}/u.test(c) || /[（【“「(]/.test(part.text[pos-1]||"")) continue;
          // A fixed-width ending can drag just the last ideograph of
          // the preceding word across the line. In measured body text
          // start the lock at the acronym, keeping a comma on the left.
          if(!split && prose && words && pos>0 && /\p{Script=Han}/u.test(part.text[pos-1])){
            const cut=pos+1+(/[，,]/u.test(part.text[pos+1]) ? 1 : 0);
            const end=part.text.slice(cut)+suffix;
            // Also keep a terminal percentage and its citation intact
            // without dragging the last syllable of a comparison along.
            if(cut<part.text.length && acronymTail.test(end) ||
                /[于於]/u.test(c) && percentTail.test(end))
              return [...parts.slice(0,j),{text:part.text.slice(0,cut)},{text:end,math:true,breakBefore:true}];
          }
          // A fixed character count can force the final line to begin
          // halfway through a Chinese term. Prefer a nearby word edge.
          if(pos && width<=8 && /\p{Script=Han}/u.test(part.text[pos-1])){
            // Some segmenters attach the first character of a noun to 的.
            // A boundary after this particle is preferable to dropping
            // just the last character of that noun onto a new line.
            const afterParticle=part.text[pos-2]==="的";
            const start=afterParticle ? pos-1 : Math.max(0,pos-12);
            const sample=part.text.slice(start,pos+12);
            const word=wordSegmenter()?.segment(sample).containing(pos-start);
            if(word?.isWordLike && word.index+start<pos){
              const next=word.index+start+word.segment.length;
              if(next-pos===1 && width>=6 && next<part.text.length &&
                 /\p{Script=Han}/u.test(part.text[next]))pos=next;
              else if(pos-start-word.index<=2)pos=start+word.index;
            }else if(afterParticle)pos=start;
          }
          // A citation can make the fixed-width tail reach back by just
          // one character. Move its seam away from a scientific term.
          if(!split && (prose || suffix) && pos>0) {
            const begin=Math.max(0,pos-6);
            const term=wordRanges(part.text.slice(begin,pos+6),1)
              .find(([a,b])=>begin+a<pos && pos<begin+b);
            if(term){
              const end=begin+term[1];
              pos=width-(end-pos)>=4.8 ? end : begin+term[0];
            }
          }
          const before=parts.slice(0,j);
          const boundary=!split && trailingBoundary(part.text,pos,suffix,width);
          if (boundary) {
            const [at,cut]=boundary;
            if (at) before.push({text:part.text.slice(0,at)});
            before.push({text:part.text.slice(at,cut),math:true});
            return [...before,{text:part.text.slice(cut)+suffix,math:true,breakBefore:true}];
          }
          if (pos>0) before.push({text:part.text.slice(0,pos)});
          if (!before.length) return parts;
          const end=part.text.slice(pos)+suffix;
          const cut=prose && !suffix ? endingBreak(end,part.text[pos-1]) : 0;
          if (cut) before.push({math:true,text:end.slice(0,cut)});
          return [...before,{math:true,text:end.slice(cut)}];
        }
        suffix=part.text+suffix;
      }
      if (width>10) return parts;
    }
    return parts;
  }

  let segmenter;
  function wordSegmenter(){
    if(segmenter===undefined){
      try {segmenter=new Intl.Segmenter("zh",{granularity:"word"});}
      catch {segmenter=null;}
    }
    return segmenter;
  }
  // A citation moves with its preceding word. Keep the extra context
  // short, and leave punctuation, math and markup boundaries untouched.
  function citationStart(s,at,wide=false){
    const run=s.slice(Math.max(0,at-13),at+1).match(/\p{Script=Han}{2,}$/u)?.[0];
    if(!run)return at;
    if(run.length===2)return at-1;
    const term=wordRanges(run,1).at(-1);
    if(term?.[1]===run.length)return at+1-run.length+term[0];
    const lo=Math.max(0,at-14);
    const word=wordSegmenter()?.segment(s.slice(lo,at+9)).containing(at-lo);
    if(word?.isWordLike && /^\p{Script=Han}{2,3}$/u.test(word.segment) &&
       word.index+lo+word.segment.length===at+1)return lo+word.index;
    // Preserve a recognized noun above. A trailing postposition can
    // carry a long reference alone without borrowing part of that noun.
    if(wide && run.length>2 && /[處处間间內内外前後后]/u.test(s[at]))return at;
    // Some ICU builds return a whole sequence of ideographs as one
    // segment. Use only the last pair when no short word was found.
    return /[的和与與或在中及为為可了上后後有已从從下也]/u.test(s[at-1]+s[at]) ? at : at-1;
  }
  // Preserve technical terms across a balanced title's line break. Use
  // Gecko's word segmenter without sending text outside the document.
  // Keep original script tags via plain-character indices. The normal
  // typesetting fallback can still release the lock in narrow boxes.
  function titleParts(value) {
    const s=plain(value);
    if(!/\p{Script=Han}/u.test(s) || s.length>360 || /[\r\n]/.test(s))return displayParts(value);
    wordSegmenter();
    const ranges=[];
    // Letter- and number-led compounds include the junction between
    // subscripted atoms and an adjacent modifier such as @ or a dash.
    for(const m of s.matchAll(/[A-Za-z0-9α-ωΑ-Ω][A-Za-z0-9α-ωΑ-Ωδ′″̅]*(?:[-‐‑–−/@·][A-Za-z0-9α-ωΑ-Ωδ′″̅]+)*/gu)){
      if(m[0].length>=2 && m[0].length<=48)ranges.push([m.index,m.index+m[0].length]);
    }
    for(const m of s.matchAll(/(?:[A-Z][a-z]?\d{0,3}){2,10}(?:合金|粉末|薄膜|涂层|塗層|颗粒|顆粒|复合材料|複合材料)/gu))
      ranges.push([m.index,m.index+m[0].length]);
    if(segmenter)for(const run of s.matchAll(/\p{Script=Han}+/gu)){
      for(const {segment,index} of segmenter.segment(run[0])){
        if(segment.length>=2 && segment.length<=12)ranges.push([run.index+index,run.index+index+segment.length]);
      }
    }
    // Keep a joined compound intact even when a dictionary regards its
    // individual Chinese morphemes as separate words. Adjacent, unrelated
    // terms remain valid breakpoints. Do not merge a whole title into a
    // single box, especially in a narrow column next to an illustration.
    for (const m of s.matchAll(/热处理|熱處理|选择性|選擇性|氧化物|纳米复合材料|奈米複合材料|微波吸收|电磁波|電磁波|纳米颗粒|奈米顆粒|[\p{Script=Han}]{1,3}[/@][A-Za-z0-9α-ωΑ-Ω]+|[A-Za-z0-9α-ωΑ-Ω]+[/@][\p{Script=Han}]{1,2}/gu))
      ranges.push([m.index,m.index+m[0].length]);
    if(!ranges.length)return displayParts(value);
    const groups=[];
    for (const [l,r] of ranges.sort((a,b)=>a[0]-b[0]||b[1]-a[1])){
      const prev=groups.at(-1);
      if(prev && l<prev[1]){
        if(r-prev[0]<=48)prev[1]=Math.max(prev[1],r);
      }else groups.push([l,r]);
    }
    const parts=[];
    let start=0,offset=0;
    function take(end,math=false){
      if(end<=start)return;
      const count=Array.from(s.slice(start,end)).length;
      parts.push({text:slice(value,offset,offset+count),math});
      offset+=count;start=end;
    }
    for(const [l,r] of groups){take(l);take(r,true);}
    take(s.length);
    return parts;
  }

  // The style returned by the layout probe travels with the exact text
  // through link placement, print and readback. Store only numeric choices
  // in it. Never reuse a plan on another passage or another page.
  function placementHint(hint,style) {
    if (!style?.includes("--zb-"))return hint;
    const plan={};
    for (const m of style.matchAll(/--zb-(words|split|free|panel|tail|seam|join|lines|bullet):(\d+(?:,\d+)*);/gu)) {
      if(m[1]==="words" || m[1]==="tail" || m[1]==="seam")plan[m[1]]=Math.min(4,Number(m[2]));
      else if(m[1]==="bullet")plan.bullet=Number(m[2])/10;
      else if(m[1]==="lines")plan.lines=m[2].split(",").map(Number);
      else plan[m[1]]=new Set(m[2].split(",").map(Number));
    }
    return {...hint,wrapPlan:plan};
  }

  // ICU's word boundaries are language-aware but include ambiguities
  // such as 磁性 | 能. A small scientific vocabulary takes precedence
  // over an overlapping dictionary word. Offsets here are UTF-16.
  const scientificWords=new RegExp([
    "电磁性能","電磁性能","吸波性能","力学性能","力學性能","磁性能","热性能","熱性能","电性能","電性能","光性能",
    "磁滞回线","磁滯回線","磁导率","磁導率","矫顽力","矯頑力","电磁波","電磁波","电磁场","電磁場","电磁","電磁","电导率","電導率","比表面积","比表面積","热处理","熱處理","氧化物",
    "介电","介電","反铁磁","反鐵磁","亚铁磁","亞鐵磁","铁磁","鐵磁","顺磁","順磁","反磁","频率","頻率","饱和","飽和","损耗","損耗",
    "微波","纳米","奈米","晶界","相界"
  ].join("|"),"gu");
  // Keep compound nouns intact before trying their shorter roots.
  // The prose dictionary must not change how a cited final phrase or
  // a compact formula is assembled before line fitting starts.
  const proseWords=new RegExp([
    "介电常数","介電常數","复合材料","複合材料","纳米颗粒","奈米顆粒","铁磁共振","鐵磁共振",
    "磁共振","反射率","自旋","能带","能帶","微球","退火","样品","樣品",scientificWords.source
  ].join("|"),"gu");
  function wordRanges(text,limit,vocabulary=scientificWords) {
    const terms=[];
    for(const m of text.matchAll(vocabulary))
      if(limit!==2 || m[0].length<=2)terms.push([m.index,m.index+m[0].length]);
    const words=wordSegmenter();
    if (!words || limit===1)return terms;
    // Level 3 retains scientific compounds but uses only short ICU tokens.
    const maxWord=limit===3 ? 2 : limit;
    const result=[];
    let k=0;
    for(const {index,segment} of words.segment(text)){
      if(segment.length<2 || segment.length>maxWord || !/^\p{Script=Han}+$/u.test(segment))continue;
      while(k<terms.length && terms[k][1]<=index)result.push(terms[k++]);
      if(k<terms.length && terms[k][0]<index+segment.length)continue;
      result.push([index,index+segment.length]);
    }
    return result.concat(terms.slice(k));
  }

  // Protect the same scientific units in whole-page and inter-column
  // fitting. These indices are code points for slice(), not UTF-16 offsets.
  // Keep all markup in its original form, even for a nested subscript.
  function protectedCuts(value,raw=plain(value)) {
    const blocked=new Set();
    let start=0;
    for(const part of technicalParts(displayParts(value))) {
      const s=plain(part.text),end=start+Array.from(s).length;
      if(part.math) {
        for(let i=start+1;i<end;i++)blocked.add(i);
      }else if(/\p{Script=Han}{2}/u.test(s)) {
        let cp=start,offset=0;
        for(const [a,b] of wordRanges(s,1,proseWords)){
          cp+=Array.from(s.slice(offset,a)).length;
          for(let i=1;i<b-a;i++)blocked.add(cp+i);
          cp+=b-a;
          offset=b;
        }
      }
      start=end;
    }
    // An alloy name must survive both an inter-column cut and a preview
    // preceding an overflow marker. A URL may wrap visually but its
    // protocol or path on its own is not a meaningful excerpt.
    for(const identifiers of [/\b(?:https?:\/\/|www\.)[^\s<>\p{Script=Han}，。；]+/giu,
        /(?:[α-ωΑ-Ω][′″]?|\b[A-Z][A-Za-z]{0,5})[-‐‑−–][A-Za-z0-9]+(?:[-‐‑−–][A-Za-z0-9]+)*/gu]){
      let offset=0,cp=0;
      for(const m of raw.matchAll(identifiers)){
        cp+=Array.from(raw.slice(offset,m.index)).length;
        const n=Array.from(m[0]).length;
        for(let i=1;i<n;i++)blocked.add(cp+i);
        cp+=n;
        offset=m.index+m[0].length;
      }
    }
    return blocked;
  }

  // If the entire translation cannot fit, its reference marker is
  // preferable to a misleading prefix such as half a dose or an exponent.
  function prefixEnds(value) {
    const raw=plain(value),chars=Array.from(raw),blocked=protectedCuts(value,raw);
    let index=0;
    for(const {text,kind} of runs(value)){
      const n=Array.from(text).length;
      if(kind)for(let i=index;i<index+n;i++)blocked.add(i);
      index+=n;
    }
    const cuts=[];
    let i=0;
    const words=wordSegmenter()?.segment(raw) || raw.matchAll(/\s+|[\p{L}\p{N}\p{M}]+|./gu);
    for(const part of words){
      i+=Array.from(part.segment??part[0]).length;
      if(i===chars.length || blocked.has(i) || /[\s(（\[【“‘+\-−/=×~∼]/u.test(chars[i-1]) ||
          /[\p{M}\u200d)）\]】。，、；：？！,.!?%°℃]/u.test(chars[i]))continue;
      cuts.push(i);
    }
    return cuts;
  }

  // A word may use its regular font run and a separate emphasis run.
  // Only bind complete words within an existing run, never across markup.
  function bodyWords(pieces,limit) {
    const out=[];
    for (const p of pieces) {
      if (p.tag!=="span" || !/\p{Script=Han}{2}/u.test(p.text)) {out.push(p);continue;}
      let begin=0;
      for (const [index,end] of wordRanges(p.text,limit,proseWords)) {
        if(index>begin)out.push({...p,text:p.text.slice(begin,index)});
        out.push({...p,text:p.text.slice(index,end),style:(p.style||"")+";white-space:nowrap;"});
        begin=end;
      }
      if(begin<p.text.length)out.push({...p,text:p.text.slice(begin)});
    }
    return out;
  }

  // A long URL can otherwise push one word onto a line by itself and
  // trigger the whole paragraph's emergency wrapping. Only the address
  // gets the additional opportunities. No invisible characters are added.
  function wrapAddresses(pieces) {
    if(!pieces.some(p=>p.text.length>=32 && /(?:https?:\/\/|www\.)/i.test(p.text)))return pieces;
    return pieces.flatMap(p=>{
      if(p.tag && p.tag!=="span")return p;
      const out=[];
      let start=0;
      for(const m of p.text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>\p{Script=Han}，。；]{28,}/giu)){
        if(m.index>start)out.push({...p,text:p.text.slice(start,m.index)});
        out.push({...p,text:m[0],tag:"span",style:(p.style||"")+";word-break:break-all;"});
        start=m.index+m[0].length;
      }
      if(start<p.text.length)out.push({...p,text:p.text.slice(start)});
      return out;
    });
  }

  // Offer optional breaks *before* a top-level binary operator. A sign
  // inside an index, a value with its unit and a parenthesized denominator
  // retain a single owner. No characters or word joiners are inserted.
  function formulaSections(pieces) {
    const groups=[[]];
    const stack=[],close={"(":")","[":"]","{":"}","（":"）","【":"】"};
    let prev="",absolute=false;
    for(const piece of pieces) {
      if(piece.tag==="sup" || piece.tag==="sub") {
        groups.at(-1).push(piece);
        prev="x";
        continue;
      }
      let from=0;
      for(let i=0;i<piece.text.length;i++) {
        const c=piece.text[i];
        if(close[c])stack.push(close[c]);
        else if (/[)\]}）】]/u.test(c) && stack.pop()!==c)return [pieces];
        else if(c==="|")absolute=!absolute;
        if(!stack.length && !absolute && /[=≈≃≠≤≥≡∝+⇌→↔]/u.test(c) && /[\p{L}\p{N}′″‴)\]}）|]/u.test(prev)) {
          if(from<i)groups.at(-1).push({...piece,text:piece.text.slice(from,i)});
          groups.push([]);from=i;
        }
        if (!/\s/u.test(c))prev=c;
      }
      if(from<piece.text.length)groups.at(-1).push({...piece,text:piece.text.slice(from)});
    }
    if(stack.length || absolute || groups.length<2 || !groups.at(-1).some(p=>/[\p{L}\p{N}]/u.test(p.text)))return [pieces];
    return groups;
  }

  // A mass number belongs to the following element. The symbols above
  // follow the periodic table, so a smaller number cannot be that isotope.
  // A space, a range or a list of references is not an isotope prefix.
  const atomicNumbers=new Map(Array.from(elements,(symbol,i)=>[symbol,i+1]));
  function isotopeLabel(id,next){
    if(!next || !/^[1-9]\d{0,2}$/u.test(id))return "";
    const token=next.text.match(/^(?:[A-Z][a-z]?(?:\d{1,2}|<sub>\d{1,2}<\/sub>)?){1,6}(?:<sup>\d{0,2}[+−-]<\/sup>)?(?![A-Za-z0-9<])/u)?.[0];
    if(!token || next.math && token!==next.text ||
        /^(?:[-–−/@]|等人|\s*et al\b)/u.test(next.text.slice(token.length)))return "";
    const atoms=token.match(/[A-Z][a-z]?/g),z=atomicNumbers.get(atoms[0]);
    if(!z || Number(id)<z || !atoms.every(a=>elements.has(a)))return "";
    return token;
  }

  // A raised reference can follow a list separator or a parenthesized
  // label. Group only the last complete word or existing short atom.
  // This pass runs after all text slicing, so it cannot change provider
  // input, column assignment, or the logical offsets used by the linker.
  function raisedReferences(parts) {
    const out=[];
    for(let i=0;i<parts.length;i++){
      const p=parts[i],next=parts[i+1];
      const m=p.math && p.text.match(/^(\p{Script=Han}{0,6}|[。！？])<sup>(\d{1,4}(?:[–—−-]\d{1,4})?(?:[,，][ \t]?\d{1,4}(?:[–—−-]\d{1,4})?)*)<\/sup>$/u);
      if(!m || p.breakBefore){out.push(p);continue;}
      let prefix=m[1];
      const isotope=isotopeLabel(m[2],next);
      if(isotope){
        if(prefix)out.push({text:prefix});
        out.push({math:true,text:p.text.slice(prefix.length)+isotope});
        if(next.text.length>isotope.length)out.push({text:next.text.slice(isotope.length)});
        i++;continue;
      }
      const prev=out.at(-1),atom=out.at(-2),before=out.at(-3);
      if((!prefix || /^[。！？]$/u.test(prefix)) && prev && !prev.math){
        const s=prev.text+prefix;
        const end=s.match(/(?:(\p{Script=Han}|(?<![\w/@-])[A-Za-z]{1,6})[、，；。！？]|(?:（[^()（）。，；\n]{1,7}）|\([^()（）。，；\n]{1,7}\))[、，；]?)[ \t]?$/u);
        if(end && !/^[（(]\s*[A-Za-z]\s*[）)]/u.test(end[0])){
          let at=end.index;
          if(end[1] && /\p{Script=Han}/u.test(end[1])){
            at=citationStart(s,end.index);
            // A short list item may itself be a noun. Otherwise keep
            // the seam out of an existing term (e.g. prefix + suffix).
            if(end.index<3 && /^\p{Script=Han}+$/u.test(s.slice(0,end.index+1)))at=0;
            else {
              const from=Math.max(0,at-4);
              const term=wordRanges(s.slice(from,end.index+1),4,proseWords)
                .find(([a,b])=>a+from<at && b+from>at);
              if(term)at=from+term[0];
            }
          }
          prefix=s.slice(at);
          if(at)out[out.length-1]={...prev,text:s.slice(0,at)};
          else out.pop();
        }else if(atom?.math && atom.text.length<=64 && !atom.breakBefore &&
            /^(?:[、，；]|[）)][、，；]?)[ \t]?$/u.test(s) && !/<sup>/u.test(atom.text)){
          const open=s[0]==="）"?"（":s[0]===")"?"(":"";
          const raw=plain(atom.text);
          if(open ? before && !before.math && before.text.endsWith(open) && raw.length<=12 && !/^[A-Za-z]$/u.test(raw.trim()) && !/[()（）]/u.test(raw) :
             /^[A-Za-z][A-Za-z0-9/@.]{0,10}$/u.test(raw)){
            out.length-=2;
            if(open){
              if(before.text.length===1)out.pop();
              else out[out.length-1]={...before,text:before.text.slice(0,-1)};
            }
            prefix=open+atom.text+s;
          }
        }
      }
      // A long list needs internal opportunities. Split only after a
      // separator, never within an ID or between the ends of a range.
      const ids=m[2],split=ids.length>12 && (!m[1] || /[–—−-]/u.test(ids) || ids.length>32);
      const groups=split ? ids.split(/(?<=[,，][ \t]?)(?=\d)/u) : [ids];
      for(const [j,id] of groups.entries())
        out.push({math:true,text:(j ? "" : prefix)+"<sup>"+id+"</sup>",breakBefore:j>0});
    }
    // Following an attached citation, the next formula can start a line.
    // Browsers otherwise join a raised digit to the next Latin or Greek word.
    for(let i=1;i<out.length;i++){
      if(/[、，；）)]\s*<sup>[\d,， –—−-]+<\/sup>$/u.test(out[i-1].text) &&
         /^[A-Za-zα-ωΑ-Ω]/u.test(out[i].text))out[i]={...out[i],breakBefore:true};
    }
    return out;
  }

  // A lowercase f can project over the following glyph even when their
  // advances do not overlap. Look through wrap and link boundaries once,
  // using the same logical offsets as presentation(). Units are parent em.
  function scriptMargins(value) {
    if(!value.includes("f<"))return;
    const gaps=new Map();
    let offset=0,last;
    for(const run of runs(value)){
      if(last?.text.endsWith("f")){
        if(last.kind==="sub" && !run.kind){
          if(/^[-–—−]/u.test(run.text))gaps.set(offset,"margin-right:.10em");
          else if(/^\p{Script=Han}/u.test(run.text))gaps.set(offset,"margin-right:.02em");
        }else if(!last.kind && run.kind==="sup" && /^[0235-9]/.test(run.text))
          // 1 and 4 have a clear left edge at the height of the hook.
          gaps.set(offset,"margin-left:.10em");
      }
      offset+=run.text.length;last=run;
    }
    return gaps.size ? gaps : undefined;
  }

  // Font choice, script positioning and emphasis share boundaries in
  // the DOM probe, plain print output and link-decorated print output.
  function* presentation(value,hint) {
    // Normalize before splitting off a denominator that carries a unit.
    value=copyableFractions(compositionNumbers(value));
    const title=hint?.role==="title";
    const prose=!hint?.role || hint.role==="lead" && !hint.credits;
    let parts=title ? titleParts(value) : displayParts(value,prose && hint?.wrapPlan?.words);
    if(hint?.role==="caption" || hint?.role==="panels")parts=captionParts(parts);
    else if(hint?.wrapPlan?.panel)parts=captionParts(parts,hint.wrapPlan.panel);
    const spans=emphasis(value,hint);
    // A retry may recover a fraction of the whitespace after one full-
    // width comma. Keep the normal glyph advance and logical character.
    const comma=hint?.tightComma;
    if(Number.isInteger(comma) && !spans.length && plain(value)[comma]==="，")
      spans.push({start:comma,end:comma+1,tight:true});
    if (!title) {
      const labels=technicalParts(parts,hint?.credits ? spans : null,hint?.wrapPlan?.join);
      parts=paragraphTail(labels,value,prose,hint?.wrapPlan?.words);
      if (parts===labels && !hint?.credits) parts=shortEnding(labels,value);
      if(hint?.wrapPlan)parts=tailOpportunity(parts,labels,hint.wrapPlan,prose);
      if(!hint?.credits && value.includes("<sup>") && /\p{Script=Han}/u.test(value))
        parts=raisedReferences(parts);
    }
    // The browser can glue an entire list of quoted labels to the
    // preceding clause. Allow a break after the Chinese punctuation.
    // Avoid inserting invisible characters into copied or linked text.
    if (/[。！？；、][“‘]/u.test(value)) {
      parts=parts.flatMap(p=>p.math ? p : p.text.split(/(?<=[。！？；、])(?=[“‘])/u)
        .map((text,i)=>({text,breakBefore:i>0})));
    }
    // Between a closed quotation and a parenthesized identifier the
    // line breaker may otherwise separate the final two characters of
    // the quoted name. Offer a boundary without altering link offsets.
    if(prose && hint?.wrapPlan?.words && /[”’」』][（(]/u.test(value)){
      const edge=/(?<=\p{Script=Han}[”’」』])(?=(?:（[A-Za-z][A-Za-z0-9.-]{1,20}）|\([A-Za-z][A-Za-z0-9.-]{1,20}\)))/u;
      parts=parts.flatMap(p=>p.math ? p : p.text.split(edge)
        .map((text,i)=>({...p,text,breakBefore:i>0 || p.breakBefore})));
    }
    let offset=0,atom=0;
    const margins=scriptMargins(value),plan=hint?.wrapPlan;
    for(const part of parts){
      const pieces=[];
      for(const run of renderedRuns(part.text)){
        const base=offset,slot=pieces.length;
        let start=offset;
        offset+=run.text.length;
        for(const span of spans){
          if(span.end<=start || span.start>=offset)continue;
          if(span.start>start)pieces.push({...run,text:run.text.slice(start-base,span.start-base)});
          const end=Math.min(offset,span.end);
          const face=span.bold ? run.style.replace("--sfb-cjk","--sfb-strong") : run.style;
          const style=face+(face && !face.endsWith(";")?";":"")+(span.bold?"font-weight:700;":"")+
            (span.italic?"font-style:italic;":"")+(span.tight?"margin-right:-.28em;":"");
          pieces.push({text:run.text.slice(Math.max(start,span.start)-base,end-base),
            tag:run.tag||"span",style});
          start=end;
        }
        if(start<offset)pieces.push(start===base ? run : {...run,text:run.text.slice(start-base)});
        if(margins && pieces.length>slot){
          if(run.tag==="sub" && margins.has(offset))pieces.at(-1).scriptMargin=margins.get(offset);
          if(run.tag==="sup" && margins.has(base))pieces[slot].scriptMargin=margins.get(base);
        }
      }
      if(part.math){
        const index=atom++;
        // An indexed symbol plus the final Chinese predicate can often
        // occupy two complete groups. Only offer this extra opportunity
        // during a measured word layout, never in a title or a caption.
        if(plan?.words && !hint.role && part===parts.at(-1) &&
            /^[\p{Script=Han}]{3,6}[。！？；]$/u.test(pieces.at(-1)?.text||"") &&
            /^(?:sub|sup)$/.test(pieces.at(-2)?.tag)){
          yield {math:true,pieces:pieces.slice(0,-1),breakBefore:part.breakBefore};
          yield {math:true,pieces:pieces.slice(-1),breakBefore:true};
          continue;
        }
        if(plan?.split?.has(index)){
          const groups=formulaSections(pieces);
          for(const [i,p] of groups.entries())yield {math:true,pieces:p,breakBefore:i>0 || part.breakBefore};
          continue;
        }
        if(plan?.free?.has(index)){
          yield {math:true,pieces,breakBefore:part.breakBefore,free:true};continue;
        }
      }
      yield {math:part.math,pieces:part.math ? pieces : wrapAddresses(plan?.words ? bodyWords(pieces,plan.words) : pieces),
        breakBefore:part.breakBefore};
    }
  }
  const arrange=(pieces,math,hasHan,prevText,nextText,italic=false)=>{
    if(typeof FulltextInlineMath==="undefined")return pieces;
    const packed=FulltextInlineMath.pack(pieces);
    return FulltextInlineMath.stylePieces ? FulltextInlineMath.stylePieces(packed,{math,hasHan,prevText,nextText,italic}) : packed;
  };
  const pieceHTML=(text,tag,style)=>tag ? '<' + tag + ' style="' + style + '">' + escape(text) + '</' + tag + '>' : escape(text);
  // Assemble the print tree once, then split it at measured UTF-16
  // positions. A break has no text length, including inside a link.
  function arrangedParts(value,hint) {
    const hasHan=/\p{Script=Han}/u.test(value);
    const raw=Array.from(presentation(value,hint));
    const parts=raw.map((p,i)=>({
      ...p,
      pieces:arrange(p.pieces,p.math,hasHan,
        i>0?raw[i-1].pieces.map(q=>q.text||"").join(""):"" ,
        i+1<raw.length?raw[i+1].pieces.map(q=>q.text||"").join(""):"" ,
        !!hint?.italic)
    }));
    return hint?.wrapPlan?.lines && typeof FulltextLineBreaker!=="undefined"
      ? FulltextLineBreaker.apply(parts,hint.wrapPlan.lines) : parts;
  }
  function composeHTML(value,hint,render=pieceHTML,skip=()=>{}){
    const write=items=>items.map(p=>{
      if(p.skip){skip(p.skip);return "";}
      if(p.items)return '<span style="'+p.style+'">'+write(p.items)+'</span>';
      return render(p.text,p.tag,p.style);
    }).join("");
    return arrangedParts(value,hint).map(part=>{
      const markup=write(part.pieces);
      // Match setContents: allow a break before the protected span only.
      const boundary=part.lineBefore ? "<br/>" : part.breakBefore ? "<wbr/>" : "";
      return boundary+(part.math ? '<span style="'+formulaStyle(part)+'">'+markup+'</span>' : markup);
    }).join("");
  }
  const html=(value,hint)=>composeHTML(value,hint);
  const length = value => Array.from(plain(value)).length;
  const subscript = { ...Object.fromEntries(Array.from("0123456789+-=()x", (c, i) => [c, Array.from("₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₓ")[i]])), "−": "₋" };
  const superscript = { ...Object.fromEntries(Array.from("0123456789+-=()nix", (c, i) => [c, Array.from("⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱˣ")[i]])), "−": "⁻" };
  const unicode = value => runs(value).map(({ text, kind }) => {
    if (!kind) return text;
    const table = kind === "sub" ? subscript : superscript;
    if (Array.from(text).some(c => !table[c] && /\p{L}/u.test(c))) return (kind === "sub" ? "_" : "^") + "(" + text + ")";
    return Array.from(text, c => table[c] || c).join("");
  }).join("");

  function slice(value, start, end = Infinity) {
    let index = 0;
    const selected = [];
    for (const { text, kind } of runs(value)) {
      const chars = Array.from(text);
      const part = chars.slice(Math.max(0, start - index), Math.max(0, end - index)).join("");
      if (part) selected.push({ text: part, kind });
      index += chars.length;
    }
    return serialize(selected);
  }

  function setContents(element, value, hint, targets, segments) {
    element.textContent = "";
    const doc = element.ownerDocument, ns = "http://www.w3.org/1999/xhtml";
    let hasFormula = false, cursor = 0;
    // Record the same logical offsets as composeHTML. A radical can
    // hide its grouping parentheses without removing them from the
    // source ranges used to relocate an annotation after that radical.
    function put(target,text) {
      const node=doc.createTextNode(text);
      target.appendChild(node);
      if(segments && text.length) {
        segments.push({node,start:cursor,end:cursor+text.length});
        cursor+=text.length;
      }
    }
    const append=(target,pieces)=>{
      for(const {text,tag,style,items,skip} of pieces){
        if(skip){cursor+=skip;continue;}
        if(!tag && !items){put(target,text);continue;}
        const node=doc.createElementNS(ns,tag || "span");
        node.style.cssText=style;
        if(items)append(node,items);
        else if(segments)put(node,text);
        else node.textContent=text;
        target.appendChild(node);
      }
    };
    for (const part of arrangedParts(value,hint)) {
      if (part.lineBefore || part.breakBefore)element.appendChild(doc.createElementNS(ns,part.lineBefore?"br":"wbr"));
      const target = part.math ? doc.createElementNS(ns, "span") : element;
      if (part.math) {
        hasFormula = true;
        target.style.cssText = formulaStyle(part);
        if(targets)targets.push(target);
        element.appendChild(target);
      }
      append(target,part.pieces);
    }
    const bulletTab=hint?.wrapPlan?.bullet;
    if(bulletTab>0 && element.firstChild?.nodeType===3 && /^[-–—•●▪][ \t]/u.test(element.firstChild.nodeValue)){
      const first=element.firstChild, lead=first.nodeValue.slice(0,2);
      const wrap=doc.createElementNS(ns,"span");
      wrap.style.cssText="display:inline-block;width:"+bulletTab+"pt;text-indent:0;";
      wrap.textContent=lead;
      first.nodeValue=first.nodeValue.slice(2);
      element.insertBefore(wrap,first);
    }
    return hasFormula;
  }

  // A PDF may paint one subscript using several fonts with an artificial
  // space between runs. Rejoin only attested continuations. In particular,
  // p with a formula and its gas state forms ONE index with a nested count.
  function joinIndexFragments(value) {
    if (!value.includes("</sub>")) return value;
    // A list separator and the following word may have been placed on
    // the index baseline. Expose the conjunction to translation only
    // between two indices of the same symbol.
    if(/\b(?:and|or)<\/sub>/u.test(value))value=value.replace(
      /([A-Za-zΑ-ω])<sub>([A-Za-zΑ-ω0-9∞]{1,8})\s*,\s*(?:<\/sub>\s*<sub>)?(and|or)<\/sub>\s+(?=\1<sub>[A-Za-zΑ-ω0-9∞]{1,8}<\/sub>)/gu,
      "$1<sub>$2</sub>, $3 ");
    // A baseline decimal point can separate two pieces of one atomic
    // count. Keep the point at index height before masking the compound.
    if(value.includes("</sub>.<sub>"))value=value.replace(
      /(?<![A-Za-z])([A-Z][a-z]?)<sub>(\d{1,3})<\/sub>\.<sub>(\d{1,5}(?:[+−–-][xyzδ])?)<\/sub>(?=[A-Z][a-z]?|[^A-Za-z]|$)/gu,
      (all,atom,a,b)=>elements.has(atom) ? atom+"<sub>"+a+"."+b+"</sub>" : all);
    const pattern = /([A-Za-zΑ-Ωα-ω∑])((?:<sub>[^<>\r\n]{1,44}<\/sub>)(?:[ \t\u00a0\u2009\u202f]*<sub>[^<>\r\n]{1,44}<\/sub>){1,5})/gu;
    return value.replace(pattern, (whole, base, sequence, offset) => {
      const parts = Array.from(sequence.matchAll(/<sub>([^<>]+)<\/sub>/g), m=>m[1].trim());
      const joint = parts.join("");
      const phase = joint.match(/^((?:[A-Z][a-z]?\d{0,2}){1,8})(?:\((?:g|s|l|aq)\)|,\s*(?:oxidation|reduction))$/);
      if (phase && phase[1].match(/[A-Z][a-z]?/g).every(a=>elements.has(a))) {
        return base + "<sub>" + joint.replace(/,(?=[a-z])/,", ") + "</sub>";
      }
      const atom = offset && /[a-z]/.test(base) ? value[offset-1]+base : base;
      if (elements.has(atom) && /^\d{1,3}(?:\.\d{1,4})?[+−–-][xyzδ]$/u.test(joint) ||
          /^[ABEFGHT]$/.test(base) && /^[1-4][gu]$/.test(joint) ||
          /^[A-Z∑]$/.test(base) && parts.length===2 && /^[ijk]{2}$/.test(joint)) {
        return base + "<sub>" + joint + "</sub>";
      }
      return whole;
    });
  }

  // Only infer a missing index when the surrounding measurement establishes
  // the convention. Do not treat a solitary S11 specimen ID as a port.
  function measurementIndices(value) {
    if (/[Φφ](in|out)/.test(value)) {
      const diameter = /([Φφ])(out|in)(?=\s*[=:：＝]\s*\d+(?:[.,]\d+)?\s*[cmnμµ]?m(?![a-zA-Z]))/gu;
      const parts = Array.from(value.matchAll(diameter), m=>m[2]);
      if (parts.includes("in") && parts.includes("out")) value=value.replace(diameter,"$1<sub>$2</sub>");
    }
    if (/(?<![A-Za-z])S[ -]?(?:参数|參數|parameters?\b)/i.test(value)) {
      const port = /(?<![A-Za-z0-9_])S([12][12])(?![A-Za-z0-9_])/g;
      if (new Set(Array.from(value.matchAll(port), m=>m[1])).size===4)
        value=value.replace(port,"S<sub>$1</sub>");
    }
    return value;
  }

  // Expand typographic ligatures, not mathematical compatibility glyphs.
  // Applying NFKC to the whole paragraph would flatten powers and units.
  function ordinal(digits, suffix) {
    const n=Number(digits);
    return suffix===(n%100>=11 && n%100<=13 ? "th" : ({1:"st",2:"nd",3:"rd"})[n%10] || "th");
  }
  // A reader may put a lower index between two prime glyphs sharing a
  // single upper baseline. Count the marks on the same component before
  // masking it. An ordinary modifier letter in a name or label is not math.
  function componentPrimes(value) {
    // In relative permeability/permittivity some fonts emit straight
    // quotes after the printed subscript. Exclude quoted variable names.
    if(value.includes("</sub>"))value=value
      .replace(/(?<!["'‘“])([εϵɛμµ]<sub>r<\/sub>)\s*<sup>([’'′ʹ″”"]{1,2})<\/sup>/gu,"$1$2")
      .replace(/(?<!["'‘“])([εϵɛμµ]<sub>r<\/sub>)\s+([′ʹ″ʺ]|[’']{2})(?=$|[\s,.;:)/=+−–\-，。；：）])/gu,"$1$2")
      .replace(
      /(?<!["'‘“])([εϵɛμµ]<sub>r<\/sub>)(['’]{1,2}|["”])(?=$|[\s,.;:)/=+−–\-，。；：）])/gu,
      (_,base,mark)=>base+(/^[’']$/u.test(mark)?"′":"″"));
    if(!/[ʹʺ′″‴]/u.test(value))return value;
    value=value.replace(/([μµεϵɛ](?:<sub>r<\/sub>)?)[ʹ′]’(?=$|[\s,.;:)/=+−–\-，。；：）])/gu,"$1″");
    return value.replace(/([εϵɛμµ])([ʹʺ′″‴]{0,3})(<sub>[\p{L}\d.,+-]{1,12}<\/sub>)?([ʹʺ′″‴]{0,3})(?![ʹʺ′″‴])/gu,
      (raw,g,left,sub="",right)=>{
        const marks=(left+right).replace(/[ʺ″]/gu,"′′").replace(/‴/gu,"′′′");
        if(!marks.length || marks.length>3)return raw;
        const prime="′″‴"[marks.length-1];
        const base=g==="µ"?"μ":g==="ɛ"?"ε":g;
        return base+(left?prime+sub:sub+prime);
      });
  }

  function requestTypography(value) {
    return copyableFractions(componentPrimes(value).replace(/[ﬀ-ﬆ]/gu, c=>c.normalize("NFKC"))
      .replace(/[¼½¾⅐-⅞]/gu,(c,i,t)=>(i && /\d/.test(t[i-1])?" ":"")+c.normalize("NFKC")))
      // A raised degree sign after a numeral is already a superscript
      // Unicode glyph. A separate placeholder ("900 [token]C") invites
      // duplication when the same unit applies to a temperature range.
      // Standard-state thermodynamic symbols keep their own indices.
      .replace(/(\d[ \t]*)<sup>\s*([°º◦])\s*<\/sup>(?=\s*[CF](?![A-Za-z])|[\s,.;:)–—−-]|$)/gu,"$1°")
      // Adjacent Latin and Symbol runs can lose the word break. Keep
      // the transition and phase names available to the translator.
      .replace(/(?<![\p{L}\d])([α-ω][′″]?)(?=phases?\b|to\s+[α-ω])/gu,"$1 ")
      .replace(/([α-ω][′″]?[-‐])(?=(?:and|or)\s+[α-ω])/gu,"$1 ")
      // A prime and the next word can be contiguous in the embedded
      // font. Expose the word to translation before protecting the term.
      .replace(/([α-ωΑ-Ω](?:<sub>[\p{L}\d]{1,8}<\/sub>)?[′″‴])(?=[a-z]{3,}\b)/gu,"$1 ")
      .replace(/([α-ωΑ-Ω](?:<sub>[\p{L}\d]{1,8}<\/sub>)?[′″‴]\))(?=(?:of|in|for|to|and|is|was|are|were)\b)/gu,"$1 ")
      // 2nd-order scattering is prose, unlike a number to the nth power.
      .replace(/(?<![\d.A-Za-z])(\d{1,4})<sup>(st|nd|rd|th)<\/sup>(?=[ \t‐–-]+(?:order|harmonic|mode|cycle|edition)\b)/gu,
        (m,n,s)=>ordinal(n,s)?n+s:m)
      .replace(/(?<![\d.A-Za-z])(\d{1,4})(st|nd|rd|th)(?=阶|階|次谐波|次諧波|次循环|次循環)/gu,
        (m,n,s)=>ordinal(n,s)?n:m)
      .replace(/\b(https?):\s*\/\s*\/\s*(?=[\w.-]+\.[a-z]{2,}(?:[/:?#]|\b))/gi,"$1://")
      // Letter-number material codes with an element in parentheses
      // can be split by a PDF row break or a separate symbol font.
      .replace(/(?<![A-Za-z0-9])([A-Z]{2,6})\s*[-‐‑–−─]\s*(\d{1,5})\s*\(\s*([A-Z][a-z]?)\s*\)/gu,
        (all,code,id,symbol)=>elements.has(symbol)?code+"-"+id+"("+symbol+")":all)
      .replace(/([α-ωΑ-Ω][′″‴])(?=and\b|or\b|is\b|are\b)/gu,"$1 ");
  }

  // Publishers sometimes wrap the resolver at "doi." and put "org/10."
  // on the next line. Normalise that boundary only, never the DOI suffix.
  // When modifying a translation, require the entire URL in the original.
  const doiURL=/\b(https?:\/\/(?:dx\.)?doi\.)\s*(org\/10\.\d{4,9}\/[-a-z0-9_.~:/?#[\]@!$&'()*+,;=%]+)/giu;
  const doiAddress=(prefix,rest)=>prefix+rest.replace(/[.,;:]+$/u,"");
  function doiAddresses(s) {
    return Array.from(s.matchAll(doiURL),m=>doiAddress(m[1],m[2]));
  }
  function joinDOIResolver(s,source) {
    if(!/doi\.\s/i.test(s))return s;
    const allowed=source==null ? null : new Set(doiAddresses(source));
    return s.replace(doiURL,(m,a,b)=>!allowed || allowed.has(doiAddress(a,b)) ? a+b : m);
  }
  function cleanPunctuation(value) {
    let text = measurementIndices(joinIndexFragments(requestTypography(String(value)))).replace(/[\u200b\ufeff]/gu, "")
      .replace(/(?<=[A-Za-z0-9])\x02(?=[A-Za-z0-9])/gu, "-")
      .replace(/\x02/g, "")
      .replace(/([\p{L}\u4e00-\u9fff])等人。\s*(?=报道|提出|制备|合成|研究|发现|观察|涂覆|采用|使用|利用|开发|设计|证明|表明|显示|测量|测试|分析|探讨|讨论|比较|构建|通过|在|将|对|用|以|从|为)/gu, "$1等人")
      .replace(/⟦\s*([α-ωΑ-Ω][′″‴]?)\s*⟧/gu, "$1")
      .replace(/(?<!["“])([εμ])"/gu, "$1″")
      // A sloping baseline next to a prime can put a comma in its own
      // subscript. A superscript comma after a keyword delimiter is a
      // duplicate separator. Never flatten a multi-symbol index or citation.
      .replace(/([α-ωΑ-Ω][′″‴]?)<sub>\s*([,，])\s*<\/sub>(?=\s*[α-ωΑ-Ω])/gu,"$1$2")
      .replace(/([;；])\s*<sup>\s*[,，]\s*<\/sup>/gu,"$1")
      // Only tuck a citation inside sentence punctuation after prose.
      // Moving it next to a value can turn "ten, ref. 5" into 10^5.
      .replace(/(?<=[\p{Script=Han}）】」”])([。！？])(\s*<sup>(?:\[\d[\d,\s–—−-]*\]|\d+(?:[,，–—−-]\s*\d+)*)<\/sup>)/gu,
        (_, punct, sup) => sup.trim() + punct)
      // Do not backtrack from a complete Roman numeral into its
      // own last letter when testing for a following English word.
      .replace(/(^|\n)(\s*[图表]\s*(?:S?\d+|[IVX]+(?![IVX])))(?=[A-Za-z])/gu, "$1$2 ")
      .replace(/(?<=\d\s*)<sup>\s*(?:◦|o(?=[\s]*<\/sup>\s*[CF](?![a-z])))\s*<\/sup>/gu,"°")
      .replace(/<sup>\s*[°º]\s*<\/sup>/gu, (m,i,s)=>
        globalThis.FulltextInlineMath?.degreeIndex?.(s.slice(Math.max(0,i-48),i),s.slice(i+m.length,i+m.length+52))?
          "<sup>°</sup>":"°").replace(/°\s*℃/gu, "℃")
      .replace(/°\s*℉/gu, "℉")
      .replace(/可在在线版本中(找到|获取|查阅|查看)/gu, "可在线$1")
      .replace(/(?<![目的标的])的的(?![确])/gu, "的");
    // Collapse accidental double slashes in formula ratios (e.g. P_H2(g)//P_H2O(g)),
    // while preserving URLs like https:// or http://.
    text = text.replace(/https?:\/\/[^\s\u3400-\u9fff，。；！？]+|(?<!:)\/\//gi, s=>s==="//"?"/":s);
    // Fix mismatched parenthesis pairs using stack matching so nested chemical state
    // parentheses like （P_O2(eq)) or （pH2(g)/pH2O(g))eq值 still normalize outer pairs.
    const chars = Array.from(text);
    const stack = [];
    for (let i = 0; i < chars.length; i++) {
      const c = chars[i];
      if (c === "(" || c === "（") {
        stack.push({ c, i });
      } else if (c === ")" || c === "）") {
        if (stack.length) {
          const open = stack.pop();
          if (open.c === "（" && c === ")") chars[i] = "）";
          else if (open.c === "(" && c === "）") chars[open.i] = "（";
        }
      }
    }
    text = chars.join("");
    // Collapse accidental double-closed parentheses around nested chemical-state subscripts
    // like （P_O2(eq))） when parentheses in the block are unbalanced with excess closers.
    const opens = (text.match(/[（(]/g) || []).length;
    const closes = (text.match(/[)）]/g) || []).length;
    if (closes > opens) {
      let excess = closes - opens;
      text = text.replace(/([)）])([)）])/g, (m, c1, c2) => {
        if (excess > 0) {
          excess--;
          return c2 === "）" ? "）" : c1;
        }
        return m;
      });
    }
    return text;
  }

  // Some engines apply <sub> to an entire compound (including surrounding
  // Chinese), nest tags, or output Unicode scripts inside a second script.
  // Only the original PDF can authorize a raised/lowered run. Flatten damaged
  // markup first, so the full token matcher can rebuild the exact positions.
  function sourceScripts(sourceRuns, translated) {
    const key = text => text.normalize("NFKC").replace(/[−–]/g, "-").replace(/\s+/gu, "");
    const originals = new Map();
    for (const { text, kind } of sourceRuns) {
      if (kind && text.trim()) originals.set(kind + key(text), text.trim());
    }
    const parts = [];
    for (const { kind, text } of runs(translated)) {
      const normalized = text.replace(/[\u200b\ufeff]/gu, "")
        .replace(/[₀-₉₊₋₌₍₎ₓ⁰¹²³⁴-⁹⁺⁻⁼⁽⁾]/gu, c => c.normalize("NFKC"));
      const original = kind && originals.get(kind + key(normalized));
      if (original) parts.push({ kind, text: original });
      else parts.push({ text: normalized });
    }
    return serialize(parts);
  }

  function restore(source, translated) {
    // A PDF may split a single index into 3 and −x. Match joined indices
    // on BOTH sides before sourceScripts verifies the supplied markup.
    // Otherwise a correct combined 3−x can be reduced to a subscript 3.
    source = joinIndexFragments(source);
    translated = FulltextScientificSpans.restoreDegrees(source,joinIndexFragments(translated));
    // Discard orphaned markup without deleting its text. Balanced markup
    // remains available to the source-based script matcher below.
    translated = runs(translated).map(({ kind, text }) => {
      const clean = text.replace(/<\s*\/?\s*s\s*u\s*[bp]\s*>/gi, "");
      return kind ? "<" + kind + ">" + clean + "</" + kind + ">" : clean;
    }).join("");
    const sourceRuns = runs(source);
    if (!sourceRuns.some(run => run.kind)) return cleanPunctuation(normalize(translated));
    translated = sourceScripts(sourceRuns, translated);
    const sourceText = sourceRuns.map(run => run.text).join("");
    const targetText = plain(translated);
    function* words(value) {
      for (const match of value.matchAll(/[A-Za-z0-9α-ωΑ-Ωµμ@()[\]（）_.+−–\-/∕]+/gu)) {
        const token = match[0].replace(/\.+$/, "");
        if (token) yield { 0: token, index: match.index };
      }
    }
    const signature = value => value.normalize("NFKC").replace(/[−–]/g, "-").replace(/∕/g, "/").toLowerCase();
    const terms = new Map(), ambiguous = new Set();
    const count = value => Array.from(value).length;
    function indexToken(tokText, tokToken) {
      const cleanTok = tokToken.replace(/\s+(?=<su[bp]>)/g, "");
      const parts = runs(cleanTok);
      const numericPower = /^10<sup>[+−-]?\d+<\/sup>$/u.test(cleanTok);
      if ((!numericPower && !/[A-Za-zα-ωΑ-Ωµμ]/u.test(tokText)) || !parts.some(run => run.kind) ||
          !parts.some(run => !run.kind && /[\p{L}\p{N}]/u.test(run.text))) return;
      const key = signature(tokText);
      if (terms.has(key) && terms.get(key) !== cleanTok) ambiguous.add(key);
      else terms.set(key, cleanTok);
    }
    for (const match of words(sourceText)) {
      const start = count(sourceText.slice(0, match.index));
      const len = count(match[0]);
      const token = slice(source, start, start + len);
      indexToken(match[0], token);
      // Also index atomic sub-tokens split on parentheses/slashes so (SiO2) or H2O/O2
      // still restores scripts when punctuation or spacing changes in translation.
      if (/[@()[\]/∕-]/.test(match[0])) {
        for (const sub of match[0].matchAll(/[^@()[\]/∕\s-]+/gu)) {
          const subStart = start + count(match[0].slice(0, sub.index));
          const subToken = slice(source, subStart, subStart + count(sub[0]));
          indexToken(sub[0], subToken);
        }
      }
    }
    // Collect pure-numeric superscript citations (e.g. <sup>1</sup>, <sup>2–5</sup>, <sup>10,11</sup>)
    const citationRuns = new Set();
    for (const run of sourceRuns) {
      if (run.kind === "sup") {
        const t = run.text.trim();
        if (/^\d+(?:[,–\-]\s*\d+)*$/.test(t)) citationRuns.add(t);
      }
    }
    const matches = [];
    const escapePattern = c => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundary = "A-Za-z0-9α-ωΑ-Ωµμ_";
    // Some engines insert spaces around every HTML tag. Match the complete
    // scientific token against the source before restoring its exact spelling.
    for (const [key, token] of [...terms].sort((a, b) => b[0].length - a[0].length)) {
      if (ambiguous.has(key)) continue;
      const body = Array.from(key, c => c === "-" ? "[-−–]" : c === "(" ? "[(（]" :
        c === ")" ? "[)）]" : c === "/" ? "[/∕]" : c === "μ" ? "[μµ]" : escapePattern(c)).join("[\\s\\u200b]*");
      const pattern = new RegExp("(?<![" + boundary + "])" + body + "(?![" + boundary + "])", "giu");
      for (const match of targetText.matchAll(pattern)) {
        const start = count(targetText.slice(0, match.index));
        const end = start + count(match[0]);
        if (!matches.some(m => start < m.end && end > m.start)) matches.push({ start, end, token });
      }
    }
    if (citationRuns.size) {
      const citeUnitLookahead = /^(?:\s*(?:%|°|◦|K\b|nm|μm|µm|mm|cm|m\b|s\b|min|h\b|g\b|kg|Pa|MPa|GPa|V\b|mV|kV|A\b|mA|Hz|kHz|MHz|GHz|Oe|kOe|eV|wt|at|vol|倍|年|月|日|个|种|次|层|相|条|组|篇|页))/i;
      for (const cite of citationRuns) {
        const esc = escapePattern(cite).replace(/[–\-]/g, "[–\\-]");
        const citeRE = new RegExp("(?<=[。，；：,;:等]|(?<!\\d)\\.|et\\s+al\\.)\\s*(" + esc + ")(?!\\d|\\.\\d)", "gu");
        for (const match of targetText.matchAll(citeRE)) {
          const numStr = match[1];
          const numOffset = match.index + match[0].indexOf(numStr);
          const after = targetText.slice(numOffset + numStr.length);
          if (citeUnitLookahead.test(after)) continue;
          const start = count(targetText.slice(0, numOffset));
          const end = start + count(numStr);
          // Skip if already wrapped in <sup> in translated
          const existing = runs(slice(translated, start, end));
          if (existing.some(r => r.kind === "sup")) continue;
          if (!matches.some(m => start < m.end && end > m.start)) {
            matches.push({ start, end, token: "<sup>" + numStr + "</sup>" });
          }
        }
      }
    }
    let result = "", position = 0;
    for (const match of matches.sort((a, b) => a.start - b.start)) {
      result += slice(translated, position, match.start) + match.token;
      position = match.end;
    }
    return cleanPunctuation(result + slice(translated, position));
  }

  const scripts = String.raw`(?:<sub>[^<>\s]+</sub>|<sup>[^<>\s]+</sup>)`;
  const decimal = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
  const spacedOrDecimal = String.raw`(?:\d{1,3}(?:,\d{3})+|\d{1,3}\s\d{3}|\d+)(?:\.\d+)?`;
  const greek = /[\p{Script=Greek}µ]/u;
  const greekWord = /\p{Script=Greek}{3,}/u;
  const scriptVariable = new RegExp(String.raw`(?<![A-Za-z])(?:sp(?=<sup>[23]</sup>)|[a-z]|(?:[A-Z][a-z]?)+[′″]?)${scripts}`, "u");
  const term = String.raw`(?:(?:[A-Za-z\p{Script=Greek}µ()′″‴@√|\u0300-\u036f]|${decimal})(?:${scripts})*)+`;
  const exponent = String.raw`(?:<sup>\s*[+−-]?\s*\d+\s*</sup>|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)`;
  // An uncertainty in parentheses is the entire coefficient, not two
  // unrelated measurements. Keep its exponent and its denominator attached.
  const uncertain = String.raw`(?:\(\s*[−+-]?\s*${decimal}\s*±\s*${decimal}\s*\)|（\s*[−+-]?\s*${decimal}\s*±\s*${decimal}\s*）)`;
  const power = String.raw`(?:(?:${uncertain}|${decimal}(?:\s*π)?)\s*×\s*)?10\s*${exponent}`;
  const unitExponent = String.raw`(?:${exponent}|\^[+−-]?\d+|[−-]\d+)`;
  // Only accept siemens and henries with a length denominator. Bare S and
  // H can be elements, labels or variables in the very same sentence.
  // Some journals omit the word space in Hm⁻¹. Do not make the same
  // assumption for Sm, the symbol of samarium.
  const perLength = String.raw`(?:\s*[/∕]\s*[cm]?m|(?:\s*[·⋅]\s*|\s+|(?<=H))[cm]?m\s*(?:<sup>[−-]1</sup>|⁻¹|\^?[−-]1))`;
  const electricalUnit = "[kMmnuµμ]?[SH]"+perLength;
  const electricalEnd = new RegExp(electricalUnit+"$","u");
  const unitDefinition = new RegExp("(?<![A-Za-z0-9/∕@#_.])"+electricalUnit+
    "(?![A-Za-z0-9/∕₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹]|<su[bp]>)","gu");
  // The compound matcher already parses A followed by /m. Keeping A/m
  // as an atom too gives a repeated chain two parses at every slash.
  // In a specific magnetic moment label, typography may join A and m.
  // Require a squared length and reciprocal mass before treating "Am"
  // as a product. The bare symbol can denote the element americium.
  const joinedMoment = String.raw`[kmunµμ]?Am(?=(?:<sup>2</sup>|²|\^2)(?:\s*[/∕]\s*k?g\b|\s*[·⋅]?\s*k?g(?:<sup>[−-]1</sup>|⁻¹|\^?[−-]1)))`;
  const unitSymbol = String.raw`(?:${joinedMoment}|[kcmnpuµμ]?m|[munpµμ]?s|h|min|[kmunµμ]?g|[munµμ]?L|[kmunµμ]?A|[kmuµμ]?V|[kMmuµμ]?W|[kMmuµμ]?J|[kMG]?Hz|[mµμ]?T|k?Oe|k?G|K|Å|°C|◦C|[kMG]?Pa|[kM]?eV|[kmunµμ]?mol|emu|dB|N|rpm|r(?=\s+min\b)|sccm|slm|atm|bar|[kMG]?Ω|Ohm|rad|deg|ppm|ppb|${electricalUnit}|(?:wt|at|vol)\.?[ \u00a0\u2009\u202f]*[%％]|[%％])`;
  const unit = String.raw`${unitSymbol}(?!<sub>|[₀-₉])(?:\s*${unitExponent})?`;
  const unitFactor = "(?:"+unitSymbol+"|[kMmunpµμ]?[FHS])";
  const poweredUnitEnd = new RegExp("(?<![A-Za-z])(?:"+unitFactor+"[ \\t\\u00a0\\u2009\\u202f]{1,2})?"+
    unitFactor+"[ \\t\\u00a0\\u2009\\u202f]{1,2}$","u");
  const dimFactor = String.raw`(?:[ΦφϕØ]\s*)?${spacedOrDecimal}(?:\s*${unit})?`;
  const dimensions = String.raw`(?:[ΦφϕØ]\s*${spacedOrDecimal}(?:\s*${unit})?(?:\s*×\s*${dimFactor})*|${dimFactor}(?:\s*×\s*${dimFactor})+\s*${unit})`;
  const powerRange = String.raw`${power}\s*[–—-]\s*(?:${power}|${decimal})`;
  // A superscript can be the only separator in m²g⁻¹.
  // A parenthesized error bar before a unit belongs to the same reading.
  const parentheticError = String.raw`(?:\(\s*±\s*${decimal}\s*\)|（\s*±\s*${decimal}\s*）)`;
  const measurement = String.raw`(?:${powerRange}|${dimensions}|${power}|${uncertain}|${spacedOrDecimal}(?:\s*(?:[±–−]\s*${spacedOrDecimal}|${parentheticError}))?)\s*${unit}(?:(?:\s*[/∕·⋅]\s*|\s+|(?<=</sup>|[⁰¹²³⁴⁵⁶⁷⁸⁹]))${unit})*`;
  // Match whole, physical quantities in a sentence. Keep printed index
  // markup intact so e.g. cm² and cm³ can never corroborate one another.
  const auditUnit = "(?:ppma|"+unit+")";
  const auditValue = new RegExp("(?<![A-Za-z\\d.])"+spacedOrDecimal+
    "(?:\\s*(?:[±–—-]\\s*"+spacedOrDecimal+"|"+parentheticError+"))?\\s*"+auditUnit+
    "(?:(?:\\s*[/∕·⋅]\\s*|\\s+)"+auditUnit+"){0,6}(?![a-zA-Z0-9α-ωΑ-Ω₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹]|<su[bp]>|[/∕])","gu");
  function measurementTerms(value) {
    return value.matchAll(auditValue);
  }

  // A mantissa or value and its entire unit must go through translation as one
  // token. Protecting only the raised unit exponent lets it change operands.
  const quantities = new RegExp(String.raw`(?<![\p{Script=Latin}\d.])(?:(?:[+−-]\s*)?${measurement}|${power})(?![\p{Script=Latin}\p{Script=Greek}\d])`, "gu");
  const formulaPattern = new RegExp(String.raw`${term}(?:\s*[=≈≃≠≤≥±×+−*/∕→⇌↔⇔∼~·⋅•∙∝-]\s*${term})*`, "gu");
  // The text layer sometimes inserts a word space next to a decimal
  // point. Require a quantitative clause and two nearby measurements of
  // the same precision and unit. A list number or a new sentence is not
  // evidence, even if the next word is a measured value.
  function joinMeasuredDecimals(s) {
    if(!/\d(?:\. +| +\.)\d/u.test(s))return s;
    // A single-letter element after an atomic percentage may also be
    // a unit symbol (e.g. N). Do not count the element as a second unit.
    const basis=t=>t.replace(/^((?:wt|at|vol)\.?\s*%)\s+([A-Z][a-z]?)$/u,
      (match,pct,symbol)=>elements.has(symbol)?pct:match);
    const peers=Array.from(measurementTerms(s));
    if(peers.length<2)return s;
    return s.replace(/(?<![A-Za-z0-9.,])(\d{1,5})(?:\. {1,3}| {1,3}\.)(\d{1,4})(?= )/gu,
      (raw,whole,frac,at)=>{
        const before=s.slice(Math.max(0,at-48),at);
        const range=before.match(/\d+\.(\d+)\s*[∼~–−-]\s*$/u);
        if(range ? range[1].length!==frac.length :
            !/(?:\b(?:is|was|are|were|of|measured|equals?|about)|[=≈])\s*$/iu.test(before))return raw;
        const merged=whole+"."+frac;
        const trial=merged+s.slice(at+raw.length,at+raw.length+44);
        const m=measurementTerms(trial).next().value;
        if(m?.index!==0 || !m[0].startsWith(merged+" "))return raw;
        const unit=basis(m[0].slice(merged.length).trim());
        if(!unit || /^[\d±+–−-]/u.test(unit))return raw;
        // "7. 5 mL" can end a pH statement and start a new instruction.
        // A space after the dot needs a measured property and three
        // parallel observations with the same relation to their subjects.
        const relation=i=>s.slice(i,i+14).match(/^\s+(for|in|at)\s+/i)?.[1].toLowerCase();
        const end=at+raw.length+m[0].length-merged.length;
        const series=raw.includes(". "),ref=series && relation(end);
        if(series && (!ref || !/\b(?:response|signal|intensity|moment|magnetization|strength|mass|volume|density|(?:grain|particle|pore|crystallite) size|length|thickness|diameter|pressure|temperature|current|voltage|resistance|concentration)\s*(?:\([^().,;!?]{1,28}\)\s*)?(?:is|was|are|were|equals?|≈|=)\s*$/iu.test(before)))return raw;
        let evidence=0;
        for(const peer of peers){
          if(Math.abs(peer.index-at)>220 || peer.index>=at && peer.index<at+raw.length)continue;
          if(series && (peer.index<end || relation(peer.index+peer[0].length)!==ref ||
              /[.!?;]\s/u.test(s.slice(end,peer.index))))continue;
          const f=peer[0].match(/(?:^|[∼~–−-])\s*(\d+)\.(\d+)\s*(.+)$/u);
          if(f && basis(f[3])===unit && f[2].length===frac.length &&
              (range || f[1].length===whole.length) && ++evidence===2)return merged;
        }
        return raw;
      });
  }

  const mathFunctionName = String.raw`(?:abs|log|lg|ln|exp|lim|max|min|sin|cos|tan|sinh|cosh|tanh|det)`;
  const functionSource = String.raw`(?:√|\b${mathFunctionName})\s*[\[(]`;
  const functionStart = new RegExp(functionSource, "gu");
  const groupedMathFunction = new RegExp(functionSource);
  const bareMathFunction = new RegExp(String.raw`^${mathFunctionName}$`);

  function functionSpans(text) {
    const spans = [];
    for (const match of text.matchAll(functionStart)) {
      if (match.index < (spans.at(-1)?.end ?? 0)) continue;
      if (match[0].startsWith("min") && text[match.index - 1] === "/") continue;
      const stack = [match[0].at(-1) === "(" ? ")" : "]"];
      for (let end = match.index + match[0].length; end < text.length; end++) {
        const c = text[end];
        if (c === "(" || c === "[") stack.push(c === "(" ? ")" : "]");
        else if (c === ")" || c === "]") {
          if (c !== stack.pop()) break;
          if (!stack.length) {
            const token = text.slice(match.index, end + 1);
            if (isEquation(token)) spans.push({ start: match.index, end: end + 1 });
            break;
          }
        }
        // Don't search outside the surrounding short paragraph expression.
        if (end - match.index > 240 || /[。；!?;]/.test(c)) break;
      }
    }
    return spans;
  }

  function balanceSpan(text, start, end) {
    let s = start, e = end;
    const pairs = { "(": ")", "[": "]" };
    const closeToOpen = { ")": "(", "]": "[" };
    while (s < e) {
      const sub = text.slice(s, e);
      const stack = [];
      let firstUnmatchedClose = -1;
      for (let i = 0; i < sub.length; i++) {
        const ch = sub[i];
        if (pairs[ch]) stack.push({ ch, i });
        else if (closeToOpen[ch]) {
          if (stack.length && stack.at(-1).ch === closeToOpen[ch]) stack.pop();
          else { firstUnmatchedClose = i; break; }
        }
      }
      if (firstUnmatchedClose >= 0) {
        // Trim at the unmatched closing paren/bracket
        e = s + firstUnmatchedClose;
        continue;
      }
      if (stack.length) {
        // Unmatched opening paren/bracket at stack[0].i
        if (stack[0].i === 0) s++;
        else e = s + stack[0].i;
        continue;
      }
      // If wrapped in an outer matched (...) or [...], peel outer prose parens
      // while keeping internal parens like P<sub>H2(g)</sub> or sin(x).
      if ((sub.startsWith("(") && sub.endsWith(")")) || (sub.startsWith("[") && sub.endsWith("]"))) {
        const inner = sub.slice(1, -1);
        let depth = 0, valid = true;
        for (const ch of inner) {
          if (ch === "(" || ch === "[") depth++;
          else if (ch === ")" || ch === "]") {
            depth--;
            if (depth < 0) { valid = false; break; }
          }
        }
        if (valid && depth === 0 && !groupedMathFunction.test(sub)) {
          s++; e--;
          continue;
        }
      }
      break;
    }
    while (s < e && /\s/.test(text[s])) s++;
    while (s < e && /\s/.test(text[e - 1])) e--;
    return s < e ? { start: s, end: e } : null;
  }

  // Keep an expression together, including its relation and arithmetic signs.
  // Legacy fonts are decoded by the PDF extractor before this step.
  // Preserve every sign of a printed element ranking without hiding
  // ordinary comparisons of words, figure labels or a single variable.
  function* elementRankings(text) {
    if(!/[≤≥]/u.test(text))return;
    for(const q of text.matchAll(/(?<![A-Za-z0-9])[A-Z][a-z]?(?:\s*[<>≤≥]\s*[A-Z][a-z]?){2,10}(?![A-Za-z0-9])/gu)){
      if(/[≤≥]/.test(q[0]) && q[0].split(/\s*[<>≤≥]\s*/).every(n=>elements.has(n)))yield q;
    }
  }
  function continuesRanking(before,after) {
    if(!/[<>≥≤]\s*$/.test(before) || !/[a-z]{3}/i.test(before) || !/^[A-Z]/.test(after))return false;
    const text=before+" "+after.trimEnd().replace(/[.;]$/,"");
    for(const m of elementRankings(text))
      if(m.index>0 && m.index<before.length && m.index+m[0].length===text.length)return true;
    return false;
  }

  // A single lexer is shared by the paragraph protector and display detector.
  // Keep offsets in the original string. Normalizing the paragraph with NFKC
  // would turn e.g. 10⁻³ into an ordinary subtraction and lose the baseline.
  // Accept only characters with a specific raised or lowered form.
  // NFKC on an entire line would also discard primes, units and ligatures.
  const {raised,lowered}=FulltextScience;
  const unicodeIndex=new RegExp("["+raised+lowered+"]","u");
  const indexRuns=new RegExp("["+raised+"]+(?:(?<=[⁰¹²³⁴⁵⁶⁷⁸⁹])[./⁄∕][⁰¹²³⁴⁵⁶⁷⁸⁹]+)?|"+
    "["+lowered+"]+(?:(?<=[₀-₉])[./⁄∕][₀-₉]+)?","gu");

  // A decimal or fraction can interrupt one Unicode subscript. The same
  // number on a parenthesized group, or an isotope before its element,
  // does not have a variable immediately on its left. Match the complete
  // species without changing the indexed characters sent back to print.
  const subCount="(?:[₀-₉]{1,3}(?:\\.[₀-₉]{1,6}|[/⁄∕][₁-₉][₀-₉]{0,2})?(?:[₊₋][ₓᵧ])?|[ₘₙₓᵧ])";
  const subAtom="[A-Z][a-z]?(?:"+subCount+"|<sub>\\d{1,3}</sub>)?";
  const cluster="(?:"+subAtom+"|\\((?:"+subAtom+"){1,6}\\)"+subCount+")";
  const chargeEnd="(?:[⁰¹²³⁴⁵⁶⁷⁸⁹]{0,2}[⁺⁻])?(?![A-Za-z0-9₀-₉])";
  const indexedSpecies=new RegExp("(?<![A-Za-z0-9₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹])(?:[α-ω][-‐−–])?"+
    "([¹²³⁴⁵⁶⁷⁸⁹][⁰¹²³⁴⁵⁶⁷⁸⁹]{0,2})?"+cluster+"{1,16}"+chargeEnd,"gu");
  // A non-element label outside a coordination complex must not hide
  // an independently valid indexed species inside its square brackets.
  const complexIon=new RegExp("(?<![A-Za-z0-9₀-₉])(?:"+subAtom+"){0,4}\\["+cluster+
    "{1,8}\\](?:"+subCount+")?(?:"+subAtom+"){0,4}"+chargeEnd,"gu");
  function addIndexedSpecies(text,spans) {
    if(!/[₀-₉]|[⁰¹²³⁴⁵⁶⁷⁸⁹][A-Z]|[)\]][ₘₙₓᵧ]/u.test(text))return;
    const patterns=text.includes("[") ? [indexedSpecies,complexIon] : [indexedSpecies];
    for(const pattern of patterns)for(const m of text.matchAll(pattern)){
      const s=m[0];
      // A repeat index must stay below the baseline even if the service
      // normalizes Unicode. Avoid panel labels and scientific-looking URLs.
      const repeat=/[)\]][ₘₙₓᵧ]/u.test(s);
      if(!repeat && !m[1] && !/[₀-₉][./⁄∕][₀-₉]|\)[₀-₉]|^[α-ω].*[₀-₉]/u.test(s) &&
          !(s.includes("[") && unicodeIndex.test(s)))continue;
      const atoms=s.match(/[A-Z][a-z]?/g);
      if(repeat && (atoms.length<2 || unicodeIndex.test(text[m.index+s.length]||"") ||
          /(?:https?:\/\/|www\.|\b10\.\d{4,9}\/)\S*$/i.test(text.slice(Math.max(0,m.index-192),m.index))))continue;
      if(atoms.every(t=>elements.has(t)))spans.push({start:m.index,end:m.index+s.length});
    }
    // A fractional index can also belong to a single variable (T₁/₂)
    // or a spin–orbit label in XPS (2p₃/₂).
    for(const m of text.matchAll(/(?<![A-Za-z0-9])(?:[1-7][spdf]|[A-Za-zΑ-Ωα-ωµ])[₀-₉]{1,3}[./⁄∕][₀-₉]{1,6}(?![A-Za-z0-9₀-₉])/gu))
      spans.push({start:m.index,end:m.index+m[0].length});
  }
  // Parentheses enclosing prose are normally removed from math spans.
  // An explicit power belongs to the whole group. Match its actual
  // opening fence, including nested ligand groups, within a bounded window.
  function addGroupPowers(text,spans) {
    if(!unicodeIndex.test(text) || !/[)\]]/.test(text))return;
    for(const m of text.matchAll(indexRuns)){
      if(!raised.includes(m[0][0]) || !/[)\]]/.test(text[m.index-1]||""))continue;
      const stack=[];
      let i=m.index-1;
      for(;i>=0 && i>=m.index-96;i--){
        const c=text[i];
        if(c===")" || c==="]")stack.push(c===")"?"(":"[");
        else if(c==="(" || c==="["){
          if(stack.pop()!==c){i=-1;break;}
          if(!stack.length)break;
        }
      }
      if(i<0 || stack.length || /(?:https?:\/\/|www\.)\S*$/i.test(text.slice(Math.max(0,i-192),i)))continue;
      const base=text.slice(i+1,m.index-1)
        .replace(/<(su[bp])>[A-Za-zα-ωΑ-Ω0-9+−-]{1,8}<\/\1>/gu,"").replace(indexRuns,"");
      if(!/^[A-Za-zα-ωΑ-Ωµ0-9′″‴.()\[\]+−×·⋅*/∕ \t-]+$/u.test(base))continue;
      const words=base.match(/[A-Za-z]+/g)||[];
      const charged=/[⁺⁻]$/u.test(m[0]) && words.length && words.every(w=>{
        const atoms=w.match(/[A-Z][a-z]?/g);
        return atoms && atoms.join("")===w && atoms.every(t=>elements.has(t));
      });
      const before=text.slice(Math.max(0,i-16),i);
      const fn=before.match(/(?<![A-Za-z0-9])([A-Za-zα-ωΑ-Ωµ]{1,5})$/u)?.[1];
      const hasFn=fn && (fn.length===1 || bareMathFunction.test(fn));
      const variables=words.every(w=>w.length===1 || /^[a-z]?[A-Z]{1,2}$/.test(w) || bareMathFunction.test(w));
      const simple=/[α-ωΑ-Ωµ]|^[a-z][A-Z]{1,2}$|[a-z]\s*-\s*[a-z]/u.test(base) ||
        hasFn && /^[A-Za-z]$/u.test(base) || words.length===2 && bareMathFunction.test(words[0]);
      if(!charged && !(variables && (simple || compactDisplay(base,true))))continue;
      if(hasFn)i-=fn.length;
      const lhs=text.slice(Math.max(0,i-12),i).match(/(?<![A-Za-z0-9])[A-Za-zα-ωΑ-Ωµ][ \t]{0,3}[=≈≃][ \t]{0,3}$/u)?.[0];
      spans.push({start:i-(lhs?.length||0),end:m.index+m[0].length});
    }
  }

  // Measurements based on a font's baseline and those based on the
  // bottom edge of a box have different uncertainty. Weak shifts need
  // an attached scientific base AND corroborating size or height.
  function scriptKind(c,ratio,offset,edgeHeight) {
    return FulltextScience.script({c,ratio,offset,edgeHeight});
  }

  // An attached weak index uses the very same baseline model, but only
  // when the next pass confirms the scientific base and the complete run.
  function shallowIndex(base,g) {
    const a=base?.box||base?.rect, b=g?.box||g?.rect, em=base?.size;
    if(!a||!b||!(em>0)||base.spaceAfter||g.scriptBase)return "";
    return FulltextScience.script({c:g.c,attached:true,ratio:g.size/em,
      dx:(b[0]-a[2])/em,offset:(g.baselineY-base.baselineY)/em,
      heightRatio:(b[3]-b[1])/(a[3]-a[1])});
  }

  // Require a complete chemical token (two or more known elements).
  // Single letters in sample codes and decimal values are not a base.
  function chemicalBase(glyphs,i) {
    let token="";
    for(let j=i-1;j>=0&&j>=i-12;j--){
      const q=glyphs[j];
      if(q.spaceAfter||!(/^[A-Za-z0-9]$/u.test(q.c)))break;
      token=q.c+token;
    }
    if(!/^(?:[A-Z][a-z]?\d*)+[A-Z][a-z]?$/u.test(token))return false;
    const names=token.match(/[A-Z][a-z]?/gu);
    return names.every(name=>elements.has(name));
  }

  function attachedIndices(glyphs,kinds) {
    for (let i=1;i<glyphs.length;i++) {
      const base=glyphs[i-1],g=glyphs[i];
      if(kinds[i] || kinds[i-1] || !/^[0-9+−-]$/u.test(g.c))continue;
      const kind=shallowIndex(base,g);
      if (!kind)continue;
      const prev=glyphs[i-2], left=prev && !prev.spaceAfter ? prev.c:"";
      const power=kind==="sup" && base.c==="0" && left==="1" &&
        (i<3 || glyphs[i-3].spaceAfter || !/[0-9A-Za-z]/.test(glyphs[i-3].c));
      const variable=/^[α-ωΑ-Ω]$/u.test(base.c) ||
        /^[a-zA-Z]$/.test(base.c) && !/[A-Za-z0-9]/.test(left) &&
        (/[=+−×(∑]/u.test(left) || glyphs.slice(i,i+6).some(q=>/^[=≈≃≤≥∝]$/u.test(q.c)));
      const molecule=kind==="sub" && /^[1-9]$/u.test(g.c) && chemicalBase(glyphs,i);
      if(!power && !variable && !molecule)continue;
      let j=i+1, value=g.c;
      while(j<glyphs.length && j-i<4 && !glyphs[j-1].spaceAfter && /^\d$/.test(glyphs[j].c)){
        const q=glyphs[j], box=q.box||q.rect, prior=glyphs[j-1].box||glyphs[j-1].rect;
        if(!box || !prior || q.scriptBase || Math.abs(q.size-g.size)>base.size*.05 ||
            Math.abs(q.baselineY-g.baselineY)>base.size*.025 || Math.abs(box[0]-prior[2])>.18*base.size)break;
        value+=q.c;j++;
      }
      if(!/^[+−-]?\d{1,3}$/u.test(value) || !glyphs[j-1].spaceAfter &&
          /^[\dA-Za-z]$/.test(glyphs[j]?.c||""))continue;
      for (let p=i;p<j;p++)kinds[p]=kind;
      i=j-1;
    }
  }

  function explicitIndices(text) {
    if (!unicodeIndex.test(text)) return text;
    return runs(text).map(({kind,text:s})=>kind ? "<"+kind+">"+s+"</"+kind+">" :
      s.replace(indexRuns,token=>{
        const tag = lowered.includes(token[0]) ? "sub" : "sup";
        return "<"+tag+">"+token.normalize("NFKC")+"</"+tag+">";
      })).join("");
  }

  // Only admit complete operands. This excludes lone signs, temperature
  // ranges, C++, hyphenated words and the "in" in "A + B in water".
  const compactToken=new RegExp("<su[bp]>[^<>]*</su[bp]>|[A-Za-z]+|[α-ωΑ-Ωµ]|[0-9]+(?:\\.[0-9]+)?|"+
    indexRuns.source+"|[′″‴]+|[^\\s]","gu");
  // Treat the base and the exponent as one factor. A reference such as
  // [2–4] is not an operand, even when a superscript immediately follows.
  // Only consume a balanced mathematical expression with an actual
  // arithmetic operator, a variable and a numeric superscript.
  function bracketPower(text,start) {
    const m=text.slice(start,start+128).match(/^\[([^[\]\n]{1,86})\][ \t]*<sup>[+−-]?\d{1,3}(?:[⁄∕/][1-9]\d{0,2})?<\/sup>/u);
    if(!m)return 0;
    const body=m[1].replace(/<(su[bp])>[A-Za-zα-ωΑ-Ω\d+−-]{1,8}<\/\1>/gu,"");
    if(!/[A-Za-zα-ωΑ-Ω]/u.test(body) || /[A-Za-z]{3}/.test(body) ||
       !/[\dA-Za-zα-ωΑ-Ω)]\s*[/∕×·⋅+−-]\s*[(\dA-Za-zα-ωΑ-Ω]/u.test(body))return 0;
    let depth=0,operand=false;
    for(const token of body.matchAll(compactToken)){
      const v=token[0];
      if(v==="("){depth++;operand=false;}
      else if(v===")" && depth && operand)depth--;
      else if(/^[A-Za-zα-ωΑ-Ω\d]/u.test(v))operand=true;
      else if(operand && /^[+−×⋅·/∕-]$/u.test(v))operand=false;
      else return 0;
    }
    return !depth && operand ? m[0].length : 0;
  }
  function compactSpans(text,proposed=false) {
    if (!/[=≈≃≠≤≥≡∝+−×·⋅∙∗∕<>≪≫]/u.test(text) && !unicodeIndex.test(text) && !(proposed && text.includes("/"))) return [];
    const spans=[];
    let start=-1,end=0,operand=false,depth=0,marked=false,powered=false,last;
    function commit() {
      if (operand && !depth && start>=0 && end-start<=160) {
        const raw=text.slice(start,end), value=raw.replace(/<su[bp]>[^<>]*<\/su[bp]>/gu,"");
        const indices=unicodeIndex.test(value);
        const strict=/[<>≪≫]/u.test(value);
        const relation=strict || /[=≈≃≠≤≥≡∝]/u.test(value);
        const operators=value.match(/[=≈≃≠≤≥≡∝+−×·⋅∙∗∕/<>≪≫]/gu)||[];
        const variables=(value.match(/[A-Za-z]+|[α-ωΑ-Ωµ]/gu)||[])
          .filter(v=>v.length===1 || !elements.has(v));
        const variable=variables.some(v=>v.length===1 || /^[a-z][A-Z]/.test(v));
        // A rank of samples, chemical elements or panel names is prose.
        // Strict comparisons need a variable, not just two short labels.
        const comparison=strict && operators.length<=2 && operators.every(o=>/[<>≪≫≤≥]/u.test(o)) &&
          /[a-zα-ωΑ-Ωµ]/u.test(value) &&
          !/[A-Za-z]{2,}/u.test(value);
        const display=comparison || !strict && (operators.length>0 && (variable || indices && value.includes("×")) ||
          proposed && indices && variables.length>=2 && /[′″‴]/u.test(value));
        // Isolated chemical indices are protected in prose but do not
        // turn a table entry into an unnumbered equation. Keep ordered
        // lists, phase names (FCC + BCC) and panel ranges in context.
        const touchesRank=/[<>≤≥]\s*$/u.test(text.slice(Math.max(0,start-5),start)) ||
          /^\s*[<>≤≥]/u.test(text.slice(end,end+5));
        const ratio=/^\s*[:：]\s*\d/u.test(text.slice(end,end+8));
        const protect=indices || powered || comparison && !touchesRank && !ratio || (display && !marked && !touchesRank && !ratio &&
          variables.length>=2 && (relation || /[+·⋅∙∗]/u.test(value)) &&
          (relation && operators.length>1 || variables.some(v=>/^[a-z]/.test(v))));
        if (display || protect) spans.push({start,end,display,protect});
      }
      start=-1;end=0;depth=0;last=undefined;
      operand=marked=powered=false;
    }
    for (const m of text.matchAll(compactToken)) {
      if(m.index<end)continue;
      const s=m[0], at=m.index, next=at+s.length;
      if(s==="[" && operand && !depth && at-end<=1 && at-start<64 &&
          /[=≈≃∝]/u.test(text.slice(start,at))){
        const length=bracketPower(text,at);
        if(length){
          end=at+length;last="]";marked=powered=true;
          continue;
        }
      }
      const word=/^[A-Za-z]/.test(s);
      const varName=word && (s.length===1 || /^[A-Z]{2,3}$|^[a-z][A-Z]{1,2}$/.test(s) ||
        s.length===2 && elements.has(s) ||
        s.length<=16 && unicodeIndex.test(text[next]||"") &&
          (/^[a-z]{2}$/.test(s) || (s.match(/[A-Z][a-z]?/g)||[]).join("")===s &&
            s.match(/[A-Z][a-z]?/g).every(v=>elements.has(v))));
      const greekName=/^[α-ωΑ-Ωµ]$/u.test(s);
      const digit=/^\d/.test(s);
      const suffix=unicodeIndex.test(s), prime=/^[′″‴]/.test(s);
      if (varName || greekName || digit) {
        if (operand && (at!==end || last===")" && !marked)) commit();
        if (start<0) start=at;
        operand=true;
      } else if ((suffix || prime || s.startsWith("<su")) && operand && at===end) {
        marked=true;
      } else if (s==="(" && operand && at===end && depth===0 && marked) {
        depth++;
        operand=false;
      } else if (s===")" && depth && operand) {
        depth--;
      } else if (/^[=≈≃≠≤≥≡∝+−×·⋅∙∗∕/<>≪≫]$/u.test(s) && operand) {
        // A unit or word after a slash is not a second mathematical operand.
        const following=text.slice(next,next+25).trimStart();
        const rhs=following.match(/^([A-Za-z]+|[α-ωΑ-Ωµ0-9])/u)?.[1];
        if (!rhs || rhs.length>3 || /^[a-z]{2,}$/.test(rhs) && !unicodeIndex.test(following[rhs.length]||"")) {
          commit(); continue;
        }
        operand=false;
      } else {
        commit(); continue;
      }
      end=next;last=s;
    }
    commit();
    return spans;
  }
  function compactDisplay(source,proposed=false) {
    const s=source.trim().replace(/[.,;]$/u,"").trimEnd();
    return s.length<=160 && compactSpans(s,proposed).some(p=>p.display && !p.start && p.end===s.length);
  }

  // A short condition can have no long prose word. Protect its complete
  // expressions, but let "At", "If", etc. reach the translator. Require a
  // real left operand after the word so "As + O₂" and "In 3d" stay intact.
  const clauseVariable=String.raw`[A-Za-zΑ-Ωα-ωµ][′″]?(?:<su[bp]>[A-Za-zΑ-Ωα-ω0-9]{1,8}</su[bp]>|[${raised}${lowered}]{1,8})?`;
  const scalarClause=new RegExp(String.raw`^${clauseVariable}\s*[=≈≃≠≤≥<>→]\s*(?:${clauseVariable}|[+−-]?(?:${decimal}|${measurement}))$`,"u");
  const unitAssignment=new RegExp("(?<![A-Za-zΑ-Ωα-ω0-9])"+clauseVariable+"\\s*[=≈≃]\\s*$","u");
  function shortMathClauses(text) {
    const lead=text.match(/^\s*(?:[Aa]t|[Ii]f|[Aa]s|[Ii]n|[Hh]ere|[Uu]sing)\s+/u);
    const spans=[];
    if(!lead || text.length>320)return spans;
    const fields=/(?:^|[,;]|\b(?:and|or)\s+)\s*([^,;\n]{1,120}?)(?=\s+(?:and|or)\s+|[,;]|$)/gu;
    for(const m of text.slice(lead[0].length).matchAll(fields)){
      const expr=m[1].trimEnd().replace(/\.$/u,"");
      // Test an outer grouping or leading sign without erasing either
      // from the actual span. A leading number must begin a comparison.
      const probe=expr.replace(/^\(([^()]+)\)(?=\s*[=≈≃≠≤≥<>→])/u,"$1").replace(/^[+−-](?=\d)/u,"");
      if(!/^(?:[A-Za-zΑ-Ωα-ωµ]|\d+(?:\.\d+)?\s*[<>≤≥])/u.test(probe) ||
          !/[=≈≃≠≤≥<>→]/u.test(plain(probe)))continue;
      if(!compactDisplay(probe) && !scalarClause.test(probe))continue;
      const start=lead[0].length+m.index+m[0].length-m[1].length;
      spans.push({start,end:start+expr.length});
    }
    return spans;
  }

  // Equal-length lists on both sides of a ratio belong together. Keep
  // each chemical species or indexed variable attached to the right
  // quantity, without treating clock times and prose labels as ratios.
  const ratioVar=String.raw`[A-Za-zΑ-Ωα-ω]<sub>[A-Za-zΑ-Ωα-ω0-9()_+./−-]{1,24}</sub>(?:[ \t]?<sub>[A-Za-zΑ-Ωα-ω0-9()_+./−-]{1,24}</sub>)?`;
  const ratioAtom=String.raw`[A-Z](?:[A-Za-z\d₀-₉]|<sub>\d{1,3}</sub>){0,32}`;
  const ratioTerm=new RegExp("(?:^|[ \\t(,;])(?:("+ratioVar+")|("+ratioAtom+"))[\\t ]*$","u");
  function ratioLabel(value) {
    const match=value.match(ratioTerm);
    if(!match)return;
    if(match[1])return match[1];
    const species=match[2].replace(/<sub>(\d{1,3})<\/sub>/gu,"$1");
    const atoms=species.match(/[A-Z][a-z]?/g);
    if(atoms && atoms.every(e=>elements.has(e)) &&
       atoms.join("")===species.replace(/[0-9₀-₉]/gu,""))return match[2];
  }
  function ratioStart(text,index,numbers) {
    const n=numbers.split(/[:∶]/u).length;
    if(n<2 || n>8 || !/=\s*$/u.test(text.slice(Math.max(0,index-10),index)))return;
    const before=text.slice(Math.max(0,index-260),index).replace(/\s*=\s*$/u,"");
    const terms=before.split(/[:∶]/u);
    if(terms.length<n)return;
    let left=Math.max(0,index-260)+before.length;
    for(let i=terms.length-1;i>=terms.length-n;i--){
      const raw=terms[i], label=ratioLabel(raw);
      if(!label)return;
      if(i===terms.length-n){
        // A mismatched list must not be protected as a shorter suffix.
        if(i>0 && raw.trim()===label && ratioLabel(terms[i-1]))return;
        return left-(raw.length-raw.trimEnd().length)-label.length;
      }
      if(raw.trim()!==label)return;
      left-=raw.length+1;
    }
  }

  // Preserve the printed operators, including the exact denominator
  // parentheses if present. Do not infer either a slash or grouping from
  // two adjacent labels. Equal function names exclude panel references.
  const quotientArgument=String.raw`\([A-Za-zΑ-Ωα-ω]{1,4}\)`;
  const quotientTerm="\\1"+quotientArgument;
  const quotientSum=quotientTerm+"(?:[ \\t]{0,3}[+−-][ \\t]{0,3}"+quotientTerm+"){0,3}";
  const functionRatio = new RegExp("(?<![A-Za-zΑ-Ωα-ω0-9_.])([A-Za-zΑ-Ωα-ω])"+quotientArgument+
    "[ \\t]{0,3}[/∕][ \\t]{0,3}(?:\\("+quotientSum+"\\)|"+quotientSum+")(?![A-Za-zΑ-Ωα-ω0-9_])","u");

  // Only report a visibly open parenthetical that runs into the main
  // clause. An ordinary parenthesis closed after a unit is not evidence
  // of a malformed expression. Never decide its intended denominator.
  function openQuotient(text) {
    if (!text.includes("(") || !text.includes(")") || !/[/∕]/u.test(text))return;
    for(const m of text.matchAll(new RegExp(functionRatio.source,"gu"))){
      if(!/\(\s*$/u.test(text.slice(Math.max(0,m.index-4),m.index)))continue;
      const remainder=text.slice(m.index+m[0].length,m.index+m[0].length+260);
      if(/^\s+(?:is|are|was|were|has|have)\s+[a-z][^().?!]{1,195}[.?!](?=\s|$)/u.test(remainder))
        return {index:m.index,term:m[0]};
    }
  }

  // The lexer proposes candidate boundaries. A common interval model
  // later combines them with geometric evidence and decides how to use them.
  function lexicalSpans(text) {
    const greekProse = greekWord.test(text);
    const spans = shortMathClauses(text).map(s=>({...s,method:"clause"}));
    function pushBalanced(rawStart, rawEnd, isFunc = false, method = "grammar") {
      const balanced = balanceSpan(text, rawStart, rawEnd);
      if (!balanced) return;
      const { start, end } = balanced;
      const overlaps = spans.filter(span => start < span.end && end > span.start);
      if (!overlaps.length) {
        spans.push({ start, end, func: isFunc, method:isFunc?"function":method });
      } else if (overlaps.every(span => span.func)) {
        overlaps[0].start = Math.min(start, ...overlaps.map(s => s.start));
        overlaps[0].end = Math.max(end, ...overlaps.map(s => s.end));
        for (let k = 1; k < overlaps.length; k++) {
          const idx = spans.indexOf(overlaps[k]);
          if (idx >= 0) spans.splice(idx, 1);
        }
      }
    }
    for (const sp of functionSpans(text)) pushBalanced(sp.start, sp.end, true);
    if (text.includes(")") && /[/∕]/u.test(text))
      for (const m of text.matchAll(new RegExp(functionRatio.source,"gu")))
        pushBalanced(m.index,m.index+m[0].length,true);
    // The mathematical ratio sign is distinct from a colon in a time,
    // an address or a caption. Keep the entire sequence in one value.
    if(/[∶:]/u.test(text))for(const m of text.matchAll(/(?<![\d.∶:])\d{1,9}(?:\.\d{1,8})?(?:[ \t]*[∶:][ \t]*\d{1,9}(?:\.\d{1,8})?){1,9}(?![\d∶:]|\.\d|\s*[∶:])/gu)){
      const start=ratioStart(text,m.index,m[0]);
      if(start!==undefined || m[0].includes("∶"))pushBalanced(start??m.index,m.index+m[0].length);
    }
    // Keep the lattice and its barred symmetry operation in the same
    // protected token, so a translator cannot silently turn 3-bar into 3.
    if(text.includes("\u0305"))
      for(const m of text.matchAll(/(?<![A-Za-z0-9])[PIFRABC]\s*[ambcdefgn]?\s*[1346]\u0305\s*[ambcdefgn](?![A-Za-z0-9])/gu))
        pushBalanced(m.index,m.index+m[0].length);
    // A phase suffix labels a crystallographic plane or direction.
    // Protect the actual relation sign together with *both* operands.
    if(text.includes("∥")){
      const direction=String.raw`(?:\[[−–\d\u0305 -]{3,13}\]|\([−–\d\u0305 -]{3,13}\))(?:<sub>[A-Za-zα-ωΑ-Ω]{1,5}</sub>)?`;
      for(const m of text.matchAll(new RegExp(direction+"[ \\t]{0,2}∥[ \\t]{0,2}"+direction,"gu")))
        pushBalanced(m.index,m.index+m[0].length);
    }
    // A space inside a parenthesized factor must not detach its variable,
    // denominator or subscript. Restrict factors to short mathematical atoms.
    const relation = /(?<![A-Za-z0-9])(?:[A-Za-zα-ωΑ-Ω][′″]?(?:<su[bp]>[^<>\s]{1,8}<\/su[bp]>)*)\s*[≈=≃∝]\s*\((?:[\d.α-ωΑ-Ω+−×*/\s-]|[A-Za-z](?![a-z])){1,36}\)(?:[α-ωΑ-ΩA-Za-z](?:<su[bp]>[^<>\s]{1,8}<\/su[bp]>)*)?(?:\s*[/∕]\s*(?:[\d.]+|[A-Za-zα-ω]))?(?![A-Za-z0-9<])/gu;
    for (const m of text.matchAll(relation)) pushBalanced(m.index,m.index+m[0].length);
    // Bind an indexed summation and its products to their sign. Otherwise
    // a translator can move the operator or lose one of the dummy indices.
    if(text.includes("∑")) {
      const summation=/(?<![A-Za-z])(?:[A-Za-zα-ωΑ-Ω](?:<sub>[^<>\s]{1,6}<\/sub>)?\s*=\s*[−-]?\s*)?∑<sub>[a-z,]{1,6}<\/sub>(?:\s*(?:[•·⋅×]\s*)?[A-Za-zα-ωΑ-Ω]<sub>[^<>\s]{1,8}<\/sub>){1,12}/gu;
      for(const m of text.matchAll(summation))pushBalanced(m.index,m.index+m[0].length);
    }
    // A Raman mode such as A₁g contains "1g" in its index, not a mass.
    // A measurement can own a whole exponent, but never start inside a script.
    const scriptTokens = Array.from(text.matchAll(/<(sub|sup)>[^<>]*<\/\1>/gu));
    let scriptIndex = 0;
    for (const match of text.matchAll(quantities)) {
      while (scriptIndex < scriptTokens.length &&
          scriptTokens[scriptIndex].index + scriptTokens[scriptIndex][0].length <= match.index) scriptIndex++;
      if (scriptTokens[scriptIndex]?.index < match.index) continue;
      // "Figure 2 N₂" is a caption and "6Kₛ" is a term, not a force
      // or temperature. Let the formula pass claim the entire indexed atom.
      if (text.startsWith("<sub>",match.index + match[0].length)) continue;
      // A plain lattice value belongs to the longer equality, including
      // the case a = b = c. A tolerance or compound unit stands on its own.
      if(/Å$/.test(match[0]) && !/[±/∕]/.test(match[0]) &&
         /[=≈]\s*$/.test(text.slice(Math.max(0,match.index-6),match.index)))continue;
      // Keep a leading σ = with its value and unit, even when the new
      // measurement span takes precedence over a Greek assignment.
      const lhs=/[SH]/.test(match[0]) && electricalEnd.test(match[0]) &&
        text.slice(0,match.index).match(unitAssignment);
      pushBalanced(lhs ? lhs.index : match.index, match.index + match[0].length,false,"quantity");
    }
    // Keep numeric inequalities such as ε″ < 5 intact without treating
    // angle brackets around subscript/superscript markup as operators.
    for(const m of text.matchAll(/[α-ωΑ-Ω][′″]?(?:<sub>[a-z0-9]{1,5}<\/sub>)?\s*[<>]\s*[−-]?\d+(?:\.\d+)?(?![\dA-Za-z])/gu))
      pushBalanced(m.index,m.index+m[0].length);
    for(const m of text.matchAll(/(?<![A-Za-z0-9])(?:\d+(?:\.\d+)?\s*[<>≤≥]\s*)?[A-Z]{2,7}\s*(?:≫|≪|[<>≤≥])\s*[−-]?\d+(?:\.\d+)?(?![\dA-Za-z])/gu))
      pushBalanced(m.index,m.index+m[0].length);
    for(const m of text.matchAll(/⟨[0-9]{3,4}⟩/gu))pushBalanced(m.index,m.index+m[0].length);
    for (const match of text.matchAll(formulaPattern)) {
      const token = match[0];
      const greekMath = greek.test(token) && !greekWord.test(token) &&
        (!greekProse || /[′″‴=≈]|<(?:sub|sup)>/.test(token));
      const reciprocal = /^\d+\s*[/∕]\s*[A-Za-z]$/.test(token) || /^\(?\d∕[1-9]\)?$/.test(token);
      const equation = /[a-zA-Z]\s*=\s*[a-zA-Z]\s*=/.test(token);
      const composite = /^(?:[A-Z][a-z]?\d*){1,5}(?:[/∕](?:[A-Z][a-z]?\d*){1,5})+$/.test(token);
      const groupIndex=/^(?:[A-Z][a-z]?){1,6}\((?:[A-Z][a-z]?){1,5}\)<sub>[\d.]+<\/sub>/u.test(token);
      const diacriticMath = /[A-Za-z0-9α-ωΑ-Ω][\u0303-\u0308\u030a]/u.test(token) && !/[a-z]{3}/i.test(token.replace(/<\/?su[bp]>/gu, "").replace(/[\u0300-\u036f]/gu, ""));
      if (greekMath || scriptVariable.test(token) || diacriticMath || reciprocal || equation || composite || groupIndex) {
        // Keep prose outside scientific placeholders in fiber/FeCo-SiO₂,
        // SiO₂-target, CoxFe3-xO4@phenolic resin, and mr = magnetic remanence.
        const afterToken = text.slice(match.index + token.length, match.index + token.length + 24);
        // A noun beside its symbol still has to reach the translator.
        // Leave parentheses in the prose, and keep mathematical function
        // names (such as cos and tanh) attached to their operands.
        const noun=token.match(/^[A-Za-z][a-z]{3,}(?=\([A-Za-zα-ωΑ-Ω])/u)?.[0];
        const prefix = noun && !bareMathFunction.test(noun) ? noun :
          token.match(/^(?:the|of|and|an|in|to|from|with)\s+(?=[−-][A-Z].*<sub>)/i)?.[0] ||
          token.match(/^[a-z]{3,}[-/](?=[A-Z].*<sub>)/)?.[0] || "";
        let suffix = token.match(/(?<=<\/sub>)-[a-z]{3,}$/)?.[0] ||
          token.match(/(?<=\))(?:is|was|were|are|of|in|to|and)$/)?.[0] ||
          token.match(/(?<=[α-ωΑ-Ω][′″]?)-(?:martensite|austenite|ferrite|phase|phases|transition|relaxation|particles?|radiation|rays?)$/u)?.[0] || "";
        if (!suffix && /^\s+[a-z]{3,}/i.test(afterToken)) {
          const atProse = token.match(/(?<=<\/sub>|[A-Za-z0-9])@[a-z]{4,}$/)?.[0];
          const eqProse = token.match(/\s*[=≈≃∝]\s*([a-z]{4,})$/);
          if (atProse) suffix = atProse;
          else if (eqProse && !bareMathFunction.test(eqProse[1])) suffix = eqProse[0];
        }
        pushBalanced(match.index+prefix.length,match.index+token.length-suffix.length,false,
          greekMath?"greek":reciprocal?"reciprocal":composite?"composite":equation?"equality":"symbol");
      }
    }
    // Capture unparenthesized trig/math functions followed by a variable (e.g. (M/H)cos σ, sin σ)
    // and extend any overlapping/adjacent formula span so cos/sin are never sent as prose.
    const bareTrigRE = /(?:(?<![A-Za-z0-9()′″/·⋅])[A-Za-z0-9()′″/·⋅]+\s*)?\b(?:sin|cos|tan|sinh|cosh|tanh|ln|log|exp)\s+[\p{Script=Greek}A-Za-z](?:<sub>[^<>\s]+<\/sub>|<sup>[^<>\s]+<\/sup>|[′″])?/gu;
    for (const match of text.matchAll(bareTrigRE)) {
      const prefix = text.slice(Math.max(0, match.index - 6), match.index);
      const suffix = text.slice(match.index + match[0].length, match.index + match[0].length + 4);
      if (/[=≈≃≠≤≥+\-−*/()]/.test(prefix) || /^[=≈≃≠≤≥+\-−*/]/.test(suffix)) {
        const start = match.index;
        const end = match.index + match[0].length;
        const adj = spans.find(s => s.start <= end && s.end >= start - 4 && /^[\s+\-−*/=]*$/.test(text.slice(Math.min(s.end, start), Math.max(s.end, start))));
        if (adj) adj.end = Math.max(adj.end, end);
        else pushBalanced(start, end);
      }
    }
    // Protect standalone citations, radical charges and scripts even if their
    // base was outside the recognised expression. Never split a tag in two.
    for (const match of scriptTokens) {
      const start = match.index, end = start + match[0].length;
      const inner = spans.find(s => s.start < end && s.end > start);
      if (inner) {
        inner.start = Math.min(inner.start, start);
        inner.end = Math.max(inner.end, end);
      } else {
        // A quantity mask may already own the right-hand side. Leave
        // citations independent but never isolate the script of a variable.
        const left = text.slice(Math.max(0,start-20),start);
        const compound = match[1]==="sub" && left.match(/(?<![A-Za-zα-ωΑ-Ω])(?:[a-z]?(?:[A-Z][a-z]?){1,6}[α-ω]?|fr)$/u)?.[0];
        const base = compound || left.match(/(?<![A-Za-z])[α-ωΑ-ΩµA-Za-z][′″]?$/u)?.[0];
        const from = base && !spans.some(s=>s.end>start-base.length && s.start<start) ? start-base.length : start;
        spans.push({start:from,end,method:"script"});
      }
    }
    // A sequence of indexed products must travel as one placeholder,
    // including the numeric coefficient and optional trig factor. A word
    // or citation cannot extend the expression. Scan with a sticky token
    // regexp instead of backtracking over repeated optional products.
    if(text.includes("<sub>") && text.includes("=")){
      const head=/(?<![\p{L}\d])[A-Za-zα-ωΑ-Ω]<sub>[\dA-Za-z]{1,6}<\/sub>(?:<sup>\d{1,3}<\/sup>)?\s*=\s*/gu;
      const item=/(?:[+\-−]\s*)?(?:\d{1,4}\s*)?[A-Za-zα-ωΑ-Ω]<sub>[\dA-Za-z]{1,6}<\/sub>(?:<sup>\d{1,3}<\/sup>)?/uy;
      const trig=/(?:cos|sin|tan)\s*\([A-Za-zα-ωΑ-Ω]\)/uy;
      for(const m of text.matchAll(head)){
        let end=m.index+m[0].length, count=0;
        for(;count<24;count++){
          let start=end;
          while(/\s/.test(text[start]||""))start++;
          item.lastIndex=trig.lastIndex=start;
          const term=item.exec(text) || (count && trig.exec(text));
          if(!term)break;
          end=start+term[0].length;
        }
        if(count>=2 && end-m.index<560 && /<sup>/.test(text.slice(m.index,end)))spans.push({start:m.index,end});
      }
    }
    // Keep each short chemical bond or spin-orbit label intact. This
    // preserves bond order without inferring it from a dash or bracket.
    for(const m of text.matchAll(/(?<![A-Za-z0-9=−])(?:(?:Si|[BCHMNOSP])(?:[=−](?:Si|[BCHMNOSP])){1,5}|[1-7][pdf][1357]\/2)(?![A-Za-z0-9=−]|<su[bp]>)/gu))
      pushBalanced(m.index,m.index+m[0].length);
    for(const q of elementRankings(text))pushBalanced(q.index,q.index+q[0].length);
    for(const m of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2,6}-\d{1,5}\(([A-Z][a-z]?)\)(?:@(?:[A-Z][a-z]?){1,8})?(?![A-Za-z0-9])/gu))
      if(elements.has(m[1]))pushBalanced(m.index,m.index+m[0].length);
    const beforeSpecies=spans.length;
    addIndexedSpecies(text,spans);
    for(let k=beforeSpecies;k<spans.length;k++)spans[k].method="species";
    const beforePowers=spans.length;
    addGroupPowers(text,spans);
    for(let k=beforePowers;k<spans.length;k++)spans[k].method="power";
    // A definition may give only the unit, e.g. σ (S m⁻¹) and μ (H m⁻¹).
    // Overlap an existing measurement without splitting off its value.
    if(/[SH]/.test(text))for(const m of text.matchAll(unitDefinition)){
      // H/m alone may be a quotient of variables. Without a measurement
      // require a parenthesized unit next to a permeability symbol or noun.
      if(m[0].includes("H")){
        const left=text.slice(Math.max(0,m.index-42),m.index);
        if(!/(?:[μµ](?:<sub>[^<>]{1,8}<\/sub>|[₀-₉ᵣ])?|permeability)\s*\(\s*$/iu.test(left) ||
            !/^\s*\)/u.test(text.slice(m.index+m[0].length)))continue;
      }
      spans.push({start:m.index,end:m.index+m[0].length});
    }
    // Complete compact expressions may cover several smaller spans. Never
    // cut into a longer protected measurement, function or scripted term.
    for (const candidate of compactSpans(text)) {
      if (!candidate.protect) continue;
      const {start,end}=candidate;
      if (/^[−–-]$/u.test(text[start-1]||"") && /[/∕]/.test(text.slice(start,end))) continue;
      if (spans.some(s=>s.start<end && start<s.end && (s.start<start || s.end>end))) continue;
      const last=spans.at(-1);
      if (last && text[start-1]==="@" && last.end===start-1 &&
          unicodeIndex.test(text.slice(last.start,last.end)) && unicodeIndex.test(text.slice(start,end))) last.end=end;
      else spans.push({start,end,method:"compact"});
    }
    // Merge adjacent formula spans separated only by math operators (e.g. A_2 = + √(...) or 2πf • 2d • + √(...) + /c)
    spans.sort((a, b) => a.start - b.start);
    for (let idx = 0; idx < spans.length; idx++) {
      const cur = spans[idx];
      // Extend trailing simple `/var` or `^exp` immediately following a `√(...)` or `func(...)` span
      const tailDiv = text.slice(cur.end).match(/^\s*[/∕]\s*(?:[A-Za-zα-ωΑ-Ω](?:<su[bp]>[^<>\s]+<\/su[bp]>)?|\d+(?:\.\d+)?)(?![A-Za-z0-9])/u);
      if (tailDiv && /√/.test(text.slice(cur.start, cur.end))) {
        cur.end += tailDiv[0].length;
      }
      while (idx + 1 < spans.length) {
        const nxt = spans[idx + 1];
        const between = text.slice(cur.end, nxt.start);
        const indexedAtom = nxt.start===cur.end && text.slice(cur.end-6,cur.end)==="</sub>" &&
          /[A-Z][a-z]?<sub>[\d.]+<\/sub>$/.test(text.slice(cur.start,cur.end)) &&
          /^(?:[A-Z][a-z]?){1,5}<sub>[\d.]+<\/sub>$/.test(text.slice(nxt.start,nxt.end));
        const adjSubJoin = between === " " && /<\/sub>$/.test(text.slice(cur.start, cur.end)) &&
          /^<sub>/.test(text.slice(nxt.start, nxt.end));
        if (nxt.start >= cur.end && (indexedAtom || adjSubJoin || (/^[\s=≈≃≠≤≥±×+−*/∕•∙·⋅∝-]+$/u.test(between) &&
            (/√/.test(text.slice(cur.start, cur.end)) || /√/.test(text.slice(nxt.start, nxt.end)))))) {
          cur.end = Math.max(cur.end, nxt.end);
          spans.splice(idx + 1, 1);
        } else {
          break;
        }
      }
      // An inequality before a composite can leave its shell outside
      // the placeholder. Attach only an immediate uppercase material
      // suffix. Prose and the next scripted formula have their own spans.
      if (text[cur.end]==="@" && /[A-Z][a-z]?<sub>[\d.]+<\/sub>$/.test(text.slice(cur.start,cur.end))) {
        const shell=text.slice(cur.end,cur.end+14).match(/^@[A-Z][A-Z0-9]{0,9}(?![A-Za-z0-9<@])/u)?.[0];
        if (shell && (!spans[idx+1] || cur.end+shell.length<=spans[idx+1].start))cur.end+=shell.length;
      }
    }
    return spans;
  }

  const scientificRules = {
    propose:lexicalSpans,
    indexed:s=>unicodeIndex.test(s),
    compact:compactDisplay,
    electrical:s=>electricalEnd.test(s),
    functionRatio:s=>functionRatio.test(s),
    refine:(display,text)=>protectRelations(text,pairAssignments(proseBoundaries(display)))
  };
  function scientificDocument(source,options) {
    return FulltextScientificSpans.analyze(normalize(source),scientificRules,options);
  }
  function formulaParts(source) {
    return scientificDocument(source,{layoutOnly:true}).display;
  }

  // A publisher can put *all* indices in a second text object. Parse the
  // remaining baseline as species, not words ("4FePO" is not prose).
  // This is a classifier only. The indices, signs, coefficients and
  // positions are always read from the source, never inferred or balanced.
  function isChemicalReaction(source) {
    if(source.length>768 || !/[=→⇌↔]/.test(source))return false;
    const row=source.replace(/<sup>\s*\d{0,2}[+−-]\s*<\/sup>/gi,"")
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]{0,2}[⁺⁻]/gu,"")
      .replace(/<\/?su[bp]>/gi,"").replace(/\s/g,"").normalize("NFKC")
      .replace(/[∙⋅]/g,"·").replace(/[.,;]$/,"");
    const sides=row.split(/[=→⇌↔]/);
    if(sides.length!==2 || !row.includes("+"))return false;
    const atoms=new Set();
    let multi=false,count=0;
    const token=/[A-Z][a-z]?|\d+(?:\.\d+)?|[()[\]]/y;
    for(const side of sides)for(const species of side.split("+")) {
      // Ignore the phase for classification only. Each hydrate fragment
      // still needs an actual element, and every group must close.
      for(const part of species.replace(/\((?:aq|s|l|g)\)$/,"").split("·")) {
        const stack=[];
        let i=0,kind="";
        while(i<part.length) {
          token.lastIndex=i;
          const v=token.exec(part)?.[0];
          if(!v)return false;
          if(elements.has(v)) {
            atoms.add(v);
            if(v.length===2)multi=true;
            count++;
            kind="atom";
          } else if(v==="(" || v==="[") {
            stack.push(v);
            kind="open";
          } else if(v===")" || v==="]") {
            if(kind==="open" || stack.pop()!==(v===")"?"(":"["))return false;
            kind="group";
          } else if(/^\d/.test(v) && (!i || kind==="atom" || kind==="group")) {
            kind=i?"index":"coefficient";
          } else return false;
          i=token.lastIndex;
        }
        if(stack.length || !kind || kind==="coefficient")return false;
      }
    }
    return atoms.size>=2 && count>=3 && (multi || /\d/.test(row));
  }

  // Paragraph exclusion and equation rendering must agree about the
  // printed number. In appendices a font often paints "( · )" in one
  // pass and the letter and numeral in another. Read the visual order
  // without rewriting the separator, which is also used for validation.
  function displayTags(lines,width,blocked) {
    const {form,tag,tagInfo}=FulltextScience;
    const possible=s=>!!tag(s);
    const ordinary=s=>!!tagInfo(s)?.ordinary;
    const used=new Set(),result=[];
    const raw=l=>plain(l.text || "").trim();
    function add(text,pieces,em) {
      const rect=pieces.map(l=>l.rect).reduce((a,b)=>[
        Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])]);
      if(!possible(text) || blocked && pieces.some(blocked))return;
      if (!ordinary(text)) {
        // Appendix and square labels are ambiguous in prose. Require a
        // detached, independently recognizable display on this very row.
        const [x,y,r,b]=rect, square=form(text).startsWith("[");
        if (x<width*.35 || r-x>em*6.4 || pieces.some(l=>l.ocr||l.rotation||l.identifier||l.tableCell) ||
            square && !(r<width*.55 || x>width*.78)) return;
        const neighbors=lines.filter(l=>!pieces.includes(l) && l.rect && l.rect[2]<x &&
          x-l.rect[0]<width*.89 && Math.abs(l.rect[1]+l.rect[3]-y-b)<em*(square?1.32:2.4));
        const left=neighbors.sort((a,b)=>b.rect[2]-a.rect[2])[0];
        if(!left || blocked?.(left) || left.identifier || left.tableCell || left.ocr || left.rotation ||
            x-left.rect[2]<(square ? 2 : .6)*em || !isEquation(left.text) ||
            !(compactDisplay(left.text) || /[=≡≤≥≈∑∫→⇌↔]/u.test(left.text)))return;
      }
      if(ordinary(text) && /^\([A-Z]/.test(text) && (rect[0]<=width*.35 || rect[2]-rect[0]>em*4.6 ||
          !lines.some(l=>!blocked?.(l) && l.rect[2]<rect[0] && l.rect[2]>rect[0]-.92*width &&
            Math.abs(l.rect[1]+l.rect[3]-rect[1]-rect[3])<em*(
              /^\(Eq/.test(text) && l.rect[2]>rect[0]-em*2 && /[→⇌↔]/u.test(l.text) ? 3.6 : 3) &&
            /[=≡≤≥≈±∑∫→⇌↔]/u.test(l.text))))return;
      for(const l of pieces)used.add(l);
      result.push({rect,size:em,text,lines:pieces});
    }
    for(const l of lines){
      const text=raw(l);
      if(possible(text))add(text,[l],l.size||9);
    }
    // A centre-aligned formula can have a square tag painted as
    // two brackets followed by a digit at the same coordinates.
    // A bibliography citation does not provide both this geometry
    // and a detached display with a free-standing equals sign.
    for(const pair of lines){
      if(raw(pair)!=="[]" || !pair.glyphBoxes || blocked?.(pair) || pair.rotation || pair.ocr)continue;
      const [x,y,r,b]=pair.rect,em=pair.size;
      const parts=pair.glyphBoxes.filter(g=>g[0]?.trim());
      if(!(em>0) || parts.length!==2 || parts[0][0]!=="[" || parts[1][0]!=="]" ||
          !(x>.35*width && r<width*.55 || x>.81*width) || r-x>em*4)continue;
      const numbers=lines.filter(l=>l!==pair && !blocked?.(l) && !l.rotation && !l.ocr &&
        /^\d{1,3}$/.test(raw(l)) && Math.abs(l.size-em)<.16*em &&
        Math.abs(l.rect[3]-b)<em*.16 && l.rect[0]>=parts[0][3]-em*.08 &&
        l.rect[2]<=parts[1][1]+em*.08 && Math.abs(l.rect[0]+l.rect[2]-x-r)<em*.2 &&
        l.glyphBoxes?.map(g=>g[0]).join("")===raw(l));
      if(numbers.length!==1)continue;
      const relation=lines.some(l=>!blocked?.(l) && !l.identifier && !l.tableCell &&
        l.rect[2]<x-2*em && l.rect[0]>x-.48*width && Math.abs(l.rect[1]+l.rect[3]-y-b)<2.2*em &&
        /^[=≈≜][\[\]{}\s+−-]*$/u.test(raw(l)));
      if(!relation)continue;
      const digit=numbers[0];
      result.push({rect:pair.rect.slice(),size:em,text:"["+raw(digit)+"]",lines:[pair,digit]});
      used.add(pair);used.add(digit);
    }
    const candidates=lines.filter(l=>!used.has(l) && l.rect[0]>width*.35 &&
      !blocked?.(l) && /^[A-Za-z\d\s().·-]{1,12}$/.test(form(raw(l))));
    for(const first of candidates){
      const em=first.size||9;
      if(used.has(first) || first.rect[2]-first.rect[0]>em*3)continue;
      const cluster=candidates.filter(l=>!used.has(l) && l.rect[2]-l.rect[0]<=em*3 &&
        Math.abs(l.rect[1]-first.rect[1])<=em*.5 && Math.abs(l.rect[0]-first.rect[0])<=em*4);
      if(cluster.length<2 || cluster.length>5)continue;
      cluster.sort((a,b)=>a.rect[0]-b.rect[0]);
      let text="";
      if(cluster.every(l=>Array.isArray(l.glyphBoxes) && l.glyphBoxes.length)){
        text=cluster.flatMap(l=>l.glyphBoxes).sort((a,b)=>(a[1]+a[3])-(b[1]+b[3]))
          .map(g=>String(g[0]??"").trim()).join("");
      }
      if(!possible(text)){
        const parts=cluster.map(l=>raw(l).replace(/\s+/g,""));
        text=parts.join("");
        if(parts.length===2 && parts[0]==="()" && cluster[1].rect[2]<=cluster[0].rect[2])
          text="("+parts[1]+")";
      }
      if(possible(text))add(text,cluster,em);
    }
    return result;
  }

  function isEquation(source) {
    const text = plain(source);
    if (compactDisplay(source)) return true;
    const syntax = groupedMathFunction.test(text) || greek.test(text) || /[=≈≃≠≤≥±∑∫√→⇌↔]/u.test(text) || /<(?:sub|sup)>/.test(source);
    if (!syntax || greekWord.test(text)) return false;
    if (isChemicalReaction(source)) return true;
    if (shortMathClauses(source).length) return false;
    // Pillar 1: Lines with no relation/reaction/large operator that are merely a
    // scientific-notation quantity with units, or a comma-separated alloy/sample
    // formula enumeration, are inline prose rather than display equations.
    if (!groupedMathFunction.test(text) && !/[=≈≃≠≤≥<>∝→⇌↔≜∑∫∏√]/u.test(text)) {
      if (/^[+−-]?\d+(?:[.,]\d+)?(?:\s*[×·]\s*10\s*(?:<sup>[+−-]?\d+<\/sup>|[⁺⁻]?\d+))?\s*(?:[fpnumμµkMGT]?(?:atm|bar|mbar|Pa|Hz|eV|mol|K|°[CF]|J|W|V|A|T|N|m|g|s|Ω|F|H)|wt\.?\s*%|at\.?\s*%|vol\.?\s*%|%|Oe|dB|emu|ppm|ppb)(?:\s*[/·]\s*[A-Za-z0-9²³⁻¹-]+)*[.,;:)）]*$/iu.test(source.trim())) {
        return false;
      }
      if (/,/.test(text) && (/\b[A-Z]\d{1,2}\s*\(/.test(text) || /\([A-Z][a-z]?\d/.test(text))) {
        const bare = text.replace(/\([A-Za-z0-9.,\s–—−-]+\)/g, " ").replace(/\b[A-Z]\d{1,2}\b/g, " ").replace(/[,;\s–—−-]+/g, "");
        if (!bare) return false;
      }
    }
    let stripped = source.replace(new RegExp(scripts, "gu"), " ")
      .replace(/<(?:sub|sup)>[^<]*<\/(?:sub|sup)>/giu, " ")
      .replace(/(?:abs|log|lg|ln|exp|lim|max|min|sin|cos|tan|sinh|cosh|tanh|det)(?=[A-Z0-9(\[{]|p(?![a-z])|k(?![a-z])|x(?![a-z])|y(?![a-z])|t(?![a-z])|[^a-z]|$)/gi, " ")
      .replace(/(\/\s*RT)[kKmM]?J(?=\s*\/\s*mol\b)/g, "$1 ")
      .replace(/\b(?:kJ|mJ|J|eV|keV|MeV|mol|atm|bar|Pa|kPa|MPa|GPa|Hz|kHz|MHz|GHz|Oe|kOe|emu|sccm|slm|wt|at|vol)\b/g, " ")
      .replace(/\b(?:Fe|Cr|Si|Mn|Al|Ni|Co|Ti|Cu|Mg|Ca|Na|Cl|MO|Ar|He|OH|H|O|N|C|S|P)(?:\d+|\([sglaq]+\))*/g, " ");
    // Also strip short subscript-like lowercase state/annotation tags like (s), (g), (l), (aq), (eq), oxidation, reduction
    if (/[=≈≃≠≤≥→⇌↔]/u.test(text)) {
      stripped = stripped.replace(/\b(?:oxidation|reduction|eq|eff|tot|max|min|avg|crit|corr)\b/gi, " ");
    }
    return !/(?:(?!\p{Script=Greek})\p{L}){3,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(stripped);
  }

  const isMathFunction = value => bareMathFunction.test(plain(value).trim());
  const isReferencesHeading = value => /^(?:\d+\.?\s+)?(?:(?:doi\s+)?references(?:\s+(?:and|&)\s+notes)?|notes\s+(?:and|&)\s+references|bibliography|further\s+reading|additional\s+reading|supplementary\s+references|参考文献)\s*[:：]?$/iu.test(plain(value).trim());

  function formulaSpacing(text) {
    if (groupedMathFunction.test(text)) {
      // A unit following a denominator is not part of the variable.
      // Preserve that separator only if the source actually supplied it.
      return text.replace(/\s+/gu,(gap,at)=>
        /\/\s*RT$/.test(text.slice(0,at)) && /^[kKmM]?J\s*\/\s*mol\b/.test(text.slice(at+gap.length)) ? " " : "");
    }
    return text.replace(/\s*×\s*/g, " × ").replace(/\s+(?=<sup>)/g, "")
      .replace(/([+−-])\s*j\s+(?=[εμ])/gu, "$1j")
      .replace(/(^|[(（[<>=≈≤≥,~–])\s*−\s+(?=\d)/gu, "$1−");
  }

  const markerSource = String.raw`⟦ZFM\d+⟧`;
  const markerRE = new RegExp(markerSource, "gu");
  const looseMarkerRE = /(?:[⟦【\[]\s*Z[\s\u200b]*F[\s\u200b]*M[\s\u200b]*(\d+)\s*[⟧】\]]|[⟦【\[]?\s*Z[\s\u200b]*F[\s\u200b]*M[\s\u200b]*(\d+)\s*[⟧】\]]?)/giu;
  const phantomMarkerRE = /[⟦【\[]\s*Z[\s\u200b]*F[\s\u200b]*M[^\s⟧】\]]{0,16}\s*[⟧】\]]|\bZFM(?:\d+|n)\b/giu;
  const hasPhantomMarker = value => { phantomMarkerRE.lastIndex = 0; return phantomMarkerRE.test(String(value)); };
  const stripPhantomMarkers = value => String(value).replace(phantomMarkerRE, "").replace(/\s{2,}/g, " ");

  // Keep the address intact when translating a figure credit containing
  // a licence URL. Its surrounding punctuation belongs to the sentence.
  // A raised citation may follow the sentence punctuation. Require a
  // boundary after the digits to keep an isotope attached to its element.
  const protectedRefRE = /(?<=[.,;!?])[¹²³⁴⁵⁶⁷⁸⁹][⁰¹²³⁴⁵⁶⁷⁸⁹]{0,3}(?:[–—−⁻-][¹²³⁴⁵⁶⁷⁸⁹][⁰¹²³⁴⁵⁶⁷⁸⁹]{0,3})?(?=[\s,.;!?]|$)|\(\s*[+−-]?\d{1,9}(?:\.\d{1,8})?\s*[+−×-]\s*\d{1,9}(?:\.\d{1,8})?\s*\)\s*[×÷∕/]\s*\d{1,9}(?:\.\d{1,8})?\s*[≈=]\s*\d{1,9}(?:\.\d{1,8})?(?:\s*:\s*\d{1,9}(?:\.\d{1,8})?)?(?![\d.]?\d)|\bEqs?\.\s*\(\d+[a-z]?\)(?:\s*[–—−-]\s*\(\d+[a-z]?\))*|\bFigs?\.\s*S?\d+\s*\([a-z]\)\s*[–—−-]\s*\([a-z]\)|https?:\/\/[^\s<>()]*[^\s<>().,;:!?]|\[\d[\d,\s–—−-]{0,48}\]/g;

  // The compositor may keep a material designation together on a line.
  // The translator still needs the words adjacent to @, / and hyphens.
  // Only peel a complete word outside the indices of a scripted formula.
  function proseBoundaries(parts) {
    const result = [];
    for (const part of parts) {
      const t=part.text;
      // A layout span is not necessarily one translation unit. Typesetters
      // often set an entire list, including its conjunctions, in a math face.
      // Split only complete, matched operands. Never split inside a script,
      // a bracketed expression, or the arguments of a function.
      if (part.math) {
        const pair=t.match(/^([δd]<sub>[^<>]{1,8}<\/sub>(?:\s*=\s*[^()<>\s]+)?)\s+(and|or)\s+(tan\s+[δd]<sub>[^<>]{1,8}<\/sub>(?:\s*=\s*[^()<>\s]+)?)$/u);
        const prev=result.at(-1);
        if (pair && prev && !prev.math && /\btan\s+$/u.test(prev.text)) {
          prev.text=prev.text.replace(/\btan\s+$/u,"");
          result.push({math:true,text:"tan "+pair[1]}, {text:" "+pair[2]+" "}, {math:true,text:pair[3]});
          continue;
        }
        const prefix=t.match(/^((?:are|and|or|as)\s+)([~∼−-]\s*\d[^<>]{0,14}<su[bp]>[^<>]{1,12}<\/su[bp]>)$/u);
        if (prefix) {
          result.push({text:prefix[1]}, {math:true,text:prefix[2]});
          continue;
        }
        const suffix=t.match(/^([Α-Ωα-ω][′″]{0,2}|(?:[A-Z][a-z]?(?:<sub>[^<>]{1,8}<\/sub>)?){1,12})(-\s+(?:and|or))$/u);
        if (suffix) {
          result.push({math:true,text:suffix[1]}, {text:suffix[2]});
          continue;
        }
        // "90 min [4]" is a duration followed by a reference, unlike
        // min[x]. Treating it as a function would remove both spaces.
        if (/^\d+(?:\.\d+)?\s+min\s+(?:\[\d[\d, –-]*\]|\([a-z0-9]\))$/u.test(t)) {
          result.push({text:t});
          continue;
        }
        const law=t.match(/^([A-Za-z]<sup>\d{1,3}<\/sup>)(-laws?)$/u);
        if (law) {
          result.push({math:true,text:law[1]}, {text:law[2]});
          continue;
        }
      }
      if(part.math){
        // The Greek phase designation is immutable. A word attached
        // by a prose hyphen still needs to reach the translator.
        const phase=/^([α-ωΑ-Ω][′″]{0,2})(-[a-z]{4,}(?:-[a-z]{3,}){0,3})$/u.exec(t);
        if(phase && !bareMathFunction.test(phase[2].slice(1)) && !measurementUnits.has(phase[2].slice(1))){
          result.push({math:true,text:phase[1]}, {text:phase[2]});
          continue;
        }
        // Adjectives qualifying a primed property are translatable.
        // The prime itself always travels with its base.
        const end=/^((?:high|low)-)([α-ωΑ-Ω][′″]{1,2})$/.exec(t);
        if(end){
          result.push({text:end[1]}, {math:true,text:end[2]});
          continue;
        }
        // Parenthesized adjectives can sit between two variables.
        // Do not classify them as function arguments or as variable names.
        const qualifier=/^(\((?:dynamic|static|initial|final|measured|calculated)\)\s+)([≈=≃]\s*[Α-Ωα-ω](?:<sub>[^<>]{1,8}<\/sub>)?)$/i.exec(t);
        if(qualifier){
          result.push({text:qualifier[1]}, {math:true,text:qualifier[2]});
          continue;
        }
        const estimate=/^([A-Za-zα-ωΑ-Ω]<sub>[^<>]{1,9}<\/sub>\s*[=≈])(\s+(?:about|nearly|approximately|around))$/u.exec(t);
        if(estimate){
          result.push({math:true,text:estimate[1]}, {text:estimate[2]});
          continue;
        }
      }
      const phases=part.math && t.match(/^([A-Z][a-z]?-[a-z]{4,}\/)([α-ω][′″]?)(-[a-z]{4,})$/u);
      if (phases) {
        result.push({text:phases[1]}, {math:true,text:phases[2]}, {text:phases[3]});
        continue;
      }
      if (!part.math || !/<su[bp]>/.test(t) || !/[@/∕-]/.test(t)) {
        result.push(part);
        continue;
      }
      const leading=t.match(/^(?:[A-Z]{1,5}@)?(?:[a-z]{4,}@){1,6}(?=[A-Z][a-z]?(?:<sub>|[A-Z@]))/u)?.[0] || "";
      const tail=t.match(/(?:[-/∕])([a-z]{4,}(?:-[a-z]{3,})?)$/u);
      const trailing=tail && !bareMathFunction.test(tail[1]) && !measurementUnits.has(tail[1]) &&
        !/^(?:atom|molecule|cell|cycle|degree|second|minute|hour|decade|unit)s?$/.test(tail[1])
        ? tail[0] : "";
      const body=t.slice(leading.length,t.length-trailing.length);
      if (!body || !/<su[bp]>/.test(body)) {result.push(part);continue;}
      if (leading) result.push({text:leading});
      result.push({math:true,text:body});
      if (trailing) result.push({text:trailing});
    }
    return result;
  }

  // An indexed variable, equality sign and its measured value are one
  // fact. If they go into two independent placeholders a provider can
  // preserve both placeholders but swap values between samples.
  function pairAssignments(parts) {
    const merged=[];
    for (let i=0;i<parts.length;i++) {
      const a=parts[i], op=parts[i+1], b=parts[i+2];
      if (a.math && b?.math && !op.math && /^\s*[=≈]\s*$/.test(op.text) &&
          /^[A-Za-zα-ωΑ-Ω]̅?<sub>[^<>]{1,26}<\/sub>(?:<sup>[\p{L}\d*°−+-]{1,16}<\/sup>)?$/u.test(a.text) &&
          /^[+−-]?\d/.test(b.text) && b.text.length<=90 &&
          !/\b[a-zA-Z]{5,}\b/.test(plain(b.text))) {
        merged.push({math:true,text:a.text+op.text+b.text,assignment:a.text+" "+op.text.trim()+" "+b.text});
        i+=2;
      } else merged.push(a);
    }
    return merged;
  }

  // A second, unmasked translation may be fluent while changing the
  // exponent, collapsing a ratio, or duplicating a shorter variable.
  // Check complete occurrences, longest first, and consume each once.
  function faithfulFallback(pieces,draft) {
    const canonical=s=>s.replace(/\s+/gu,"").replace(/[–-]/g,"−");
    const exact=pieces.filter(p=>p.math && (unicodeIndex.test(p.text) || /^[+−]$/u.test(p.text) ||
      /[′″‴√∝≈≃≠=∶<>≤≥≪≫±×\p{Script=Greek}]|[−-]\s*\d|\[\d/u.test(p.text)))
      .map(p=>canonical(p.text)).filter(Boolean).sort((a,b)=>b.length-a.length);
    let rest=canonical(draft);
    for(const item of exact){
      let start=rest.indexOf(item);
      while(start>=0){
        const end=start+item.length;
        const cutsNumber=/^\d/u.test(item) && /[\d.−+]/u.test(rest[start-1]||"") ||
          /\d$/u.test(item) && /^(?:\d|\.\d|[∶:]\d)/u.test(rest.slice(end,end+2));
        if(!cutsNumber){
          rest=rest.slice(0,start)+"\0"+rest.slice(end);
          break;
        }
        start=rest.indexOf(item,start+1);
      }
      if(start<0)return false;
    }
    return true;
  }

  // Unitless bounds in running prose have no variable on the left.
  // A following test duration is a separate measurement: in "<100 1 h
  // cycles", the inequality qualifies the count, not the duration.
  // In a verbal definition preserve the printed arithmetic operator
  // while sending both of its noun phrases to the service.
  function protectRelations(source,parts) {
    if(!/[<>≤≥+−]/u.test(source))return parts;
    const spans=[];
    const ratio=new RegExp("\\b([A-Z][a-z]?)[:∶]([A-Z][a-z]?)\\s*[<>≤≥]\\s*"+spacedOrDecimal+
      "(?=\\s*(?:[;)]|[.,](?!\\d)|$)|\\s+(?:and|or|but|except)\\b)","gu");
    for(const m of source.matchAll(ratio)){
      if(elements.has(m[1]) && elements.has(m[2]))spans.push({start:m.index,end:m.index+m[0].length});
    }
    const limit=/\b[A-Za-z][a-z]{1,23}[ \t]+([<>≤≥][ \t]*[−-]?\d+(?:\.\d+)?)(?=[ \t]*(?:[;)]|[.,](?!\d)|$)|[ \t]+(?:and|or|but|except)\b|[ \t]+\d+(?:\.\d+)?[ \t]*(?:s|min|h|d)[ \t]+(?:cycles?|intervals?|tests?|periods?)\b)/gu;
    for(const m of source.matchAll(limit)){
      spans.push({start:m.index+m[0].length-m[1].length,end:m.index+m[0].length});
    }
    const sum=/\(((?:[A-Za-z][a-z-]{2,22} ){1,4})[+−] (?:[A-Za-z][a-z-]{2,22} ){0,3}[A-Za-z][a-z-]{2,22}\)/gu;
    for(const m of source.matchAll(sum)){
      const start=m.index+1+m[1].length;
      spans.push({start,end:start+1});
    }
    if(!spans.length || parts.map(p=>p.text).join("")!==source)return parts;
    spans.sort((a,b)=>a.start-b.start);
    let offset=0,i=0;
    const result=[];
    for(const part of parts){
      const end=offset+part.text.length;
      let from=offset;
      while(i<spans.length && spans[i].start<end) {
        const span=spans[i++];
        if(part.math || span.start<from || span.end>end)continue;
        if(from<span.start)result.push({text:source.slice(from,span.start)});
        result.push({text:source.slice(span.start,span.end),math:true,literal:true});
        from=span.end;
      }
      if(from===offset)result.push(part);
      else if(from<end)result.push({text:source.slice(from,end)});
      offset=end;
    }
    return result;
  }

  function maskFormulas(source,options={}) {
    // PDF font runs need not include a word-space. Separate prose before
    // masking so that neither adjacent word becomes an opaque math token.
    const normalized = FulltextScientificSpans.restoreWordBoundaries(joinIndexFragments(requestTypography(source)))
      // A tiny gap before a letter index is a change of baseline. A
      // numeric superscript after a word can be a footnote, so only
      // reconnect single-letter variables and isolated scientific stars.
      .replace(/(^|[\s,;:(=])([A-Za-zΑ-ω]|[Δ∂](?:<sub>[\p{L}]{1,3}<\/sub>)?[A-Za-zΑ-ω])[ \t]+(?=<sub>[\p{L}][\p{L}0-9−-]{0,13}<\/sub>)/gu,"$1$2")
      .replace(/(^|[\s,;:(=])([Δ∇∂][A-Za-zΑ-ω])[ \t]+(?=<sup>[*∗]<\/sup>)/gu,"$1$2")
      .replace(/([Α-ω]\s*[\/∕]\s*\d{1,3})(?=\((?:Fig|Eq|Ref|Sec)s?\.?\s*\d)/gu,"$1 ")
      .replace(/(^|[\s,;:(=])([Δ∇∂][A-Za-zΑ-ω])[ \t]+([*∗])(?=\s+(is|are|has|and|or|was|can|will|would|[a-z]{4,})\b)/gu,
        (raw,lead,base,star,next)=>FulltextScientificSpans.isFunction(next)?raw:lead+base+star)
      // A volume flow followed by the gas or precursor can occupy one
      // font run. Only insert the separator for a valid indexed species.
      .replace(/(\d[ \t]*(?:[mµμu]?L[ \t]*[/∕][ \t]*(?:min|s|h)|sccm|slm))((?:[A-Z][a-z]?){1,4})(?=<sub>\d+[.0-9]*<\/sub>|[₀-₉])/gu,
        (raw,flow,base)=>base.match(/[A-Z][a-z]?/g).every(e=>elements.has(e)) ? flow+" "+base : raw)
      .replace(/(^|[\s,;])(by|of|to|from|with|for|as)(?=√\()/gu,"$1$2 ")
      .replace(/(^|[\s,;])(where|parameters?|coefficients?|values?)(?=[Α-Ωα-ω](?:<sub>|[′″]))/gu,"$1$2 ")
      .replace(/(^|[\s,;])the(\|[A-Za-zΑ-Ωα-ω][^|\n]{1,100}\|)(values?)\b/gu,"$1the $2 $3")
      .replace(/(\|[A-Za-zΑ-Ωα-ω][^|\n]{1,100}\|)(?=(?:is|are|was|were)\b)/gu,"$1 ")
      .replace(/\b(ratio|value|coefficient)(?=\(\|[A-Za-zΑ-Ωα-ω][^|\n]{1,100}\|\))/gu,"$1 ")
      .replace(/\bbetweentan(?=\s+[δd]<sub>)/gu,"between tan")
      // A preposition can be glued to the core of a core-shell
      // material. Require a valid chain of element symbols and an
      // explicit index or shell. Never split an arbitrary identifier.
      .replace(/(^|[\s,;(])(of|in|on|by|from|with|for|to)((?:[A-Z][a-z]?){1,10})(?=@[A-Z]|<sub>\d[.\d]*<\/sub>|[₀-₉])/gu,
        (all,pre,word,base)=>base.match(/[A-Z][a-z]?/g).every(e=>elements.has(e)) ? pre+word+" "+base : all)
      .replace(/([α-ωΑ-Ω][′″]{0,2})(?=(?:and|or)\s+[α-ωΑ-Ω][′″]{0,2}(?:[-‐‑]|\s))/gu,"$1 ")
      .replace(/([α-ωΑ-Ω][′″]{0,2})[-‐‑](?=to\s+(?:the\s+)?[α-ωΑ-Ω][′″]{0,2}[-‐‑]phase\b)/gu,"$1 ")
      .replace(/([α-ω]<sub>\d{1,3}<\/sub>)(?=phases?\b)/gu,"$1 ")
      .replace(/(<\/sub>)(?=particles?[–-][a-z]{3,})/gu,"$1 ")
      .replace(/([α-ω][′″]{0,2})(?=matrix\b|channels?\b|precipitates?\b|phases?\b)/gu,"$1 ")
      .replace(/(<\/su[bp]>)(?=(?:forms?|based|rich|poor|shows?|layers?|films?|containing|enriched|depleted|particles?|values?)\b)/gu,"$1 ")

      .replace(/\b([a-z]{5,})(?=[A-Z][a-z]?<sub>[-+−.0-9]{1,8}<\/sub>)/gu,"$1 ");
    const {decisions:parts}=scientificDocument(normalized,options);
    const originals = new Map();
    // The sentinel is transport data only. Treat a literal occurrence in the
    // source as ordinary text rather than risk mistaking it for a formula.
    if ([...source.matchAll(markerRE)].length) return { input: source, original: source };
    // Models often collapse two identical citations into one. Give each
    // occurrence its own reversible marker, leaving single references intact.
    const refs = new Map();
    for (const [ref] of source.matchAll(/\[\d[\d,\s–—−-]{0,48}\]/g)) {
      refs.set(ref, (refs.get(ref) || 0) + 1);
    }
    const input = parts.map(part => {
      if (part.action!=="protect") {
        return part.text.replace(protectedRefRE, ref => {
          if (ref.startsWith("[") && refs.get(ref) < 2) return ref;
          const key = `⟦ZFM${originals.size}⟧`;
          originals.set(key, ref);
          return key;
        });
      }
      const key = `⟦ZFM${originals.size}⟧`;
      originals.set(key,formulaSpacing(part.assignment||part.text));
      return key;
    }).join("");
    if (!originals.size) return { input: normalized, original: source };
    return {
      // The missing spaces in "coefficient(C0)is" let some services
      // interpret the whole string as an identifier instead of prose.
      input: input.replace(/\b([A-Za-z]{4,})\((⟦ZFM\d+⟧)\)(is|was|were|are|of|for|in|and|to)\b/g,
        (all,noun,symbol,word)=>bareMathFunction.test(noun)?all:noun+" ("+symbol+") "+word),
      original: source,
      finish(value) {
        // Tolerate a marker reassembled across provider response boundaries,
        // and strip any unknown/hallucinated placeholder tokens.
        const replaced = value.replace(looseMarkerRE, (_, n, m) =>
          originals.get("⟦ZFM" + (n ?? m) + "⟧") ?? "");
        return cleanPunctuation(stripPhantomMarkers(replaced));
      },
      restore(chunk, translated) {
        const expected = new Set([...chunk.matchAll(markerRE)].map(match => match[0]));
        let valid = true;
        const result = translated.replace(looseMarkerRE, (_, d1, d2, at) => {
          const digits = d1 ?? d2;
          const key = `⟦ZFM${digits.replace(/[\s\u200b]/g, "")}⟧`;
          if (!expected.delete(key)) { valid = false; return ""; }
          const term=originals.get(key);
          // A model can print a unary minus before a token that already
          // contains it. Require a full quantity, the same sign and a
          // predicate in both languages. Never reduce an arithmetic minus.
          if (/^[−-]\d/.test(term) && translated[at-1]===term[0] &&
              /[为為是达達]\s*$/u.test(translated.slice(Math.max(0,at-16),at-1)) &&
              /\b(?:was|were|is|are|reached)\s+$/i.test(chunk.slice(0,chunk.indexOf(key))) &&
              measurementTerms(term.slice(1)).next().value?.[0]===term.slice(1)) return term.slice(1);
          return term;
        });
        if (hasPhantomMarker(result)) valid = false;
        return valid && !expected.size ? result : null;
      },
      pieces(chunk) {
        return chunk.split(new RegExp(`(${markerSource})`, "gu")).filter(Boolean).map(text =>
          originals.has(text) ? { text: originals.get(text), math: true } : { text });
      }
    };
  }

  const measurementUnits = new Set(("m cm mm um µm μm nm pm s ms us µs μs ns ps h min " +
    "g kg mg A kA mA V mV kV W mW kW J kJ Hz kHz MHz GHz T mT Oe kOe K °C ◦C C " +
    "Pa kPa MPa GPa eV keV MeV mol emu uem a.u. a.u au arb.u. arb.u %").split(/\s+/)
    .map(value => value.normalize("NFKC").toLowerCase()));

  // A measurement like 5.07 GHz@2.3 mm is part of a sentence. Require
  // a real domain ending in letters before removing contact metadata.
  const address = /[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,63}\b/giu;
  function withoutEmail(s) { return s.replace(address, " "); }
  function isSymbolLabel(source) {
    // Multiple e-mail addresses followed by author initials are contact
    // metadata. A correct echo here used to stop an otherwise valid job.
    const contacts = plain(source).match(address);
    if (contacts?.length >= 2 &&
        withoutEmail(plain(source)).split(/\s+/u).length < 30) return true;
    const raw = plain(source).normalize("NFKC").replace(/[−–]/g, "-").trim();
    if (!raw) return false;
    // A phase symbol, an indexed compound and a solid-solution site
    // list can be one plot label. Prose that starts with the same
    // Greek letter is still translated. Validate each element symbol.
    if(raw.length<=95 && /^[α-ωΑ-Ω]/u.test(raw)){
      const phase=/^[α-ωΑ-Ω][′″'’]{0,2}-(?:[A-Z][a-z]?\d{0,3}){1,6}(?:\([A-Z][a-z]?(?:,[A-Z][a-z]?){1,6}\)\d{0,3})?$/u;
      const name=raw.replace(/\s+/gu,"");
      if(phase.test(name) && name.match(/[A-Z][a-z]?/gu).every(key=>elements.has(key)))return true;
    }
    // A whole panel key can consist solely of repeated measurements.
    // Preserving SI abbreviations is correct, even if a service detects
    // four "min" tokens as four untranslated English words. Validate
    // every panel so "after 5 min" and full captions still translate.
    if(raw.length<=520 && /^\([a-zA-Z0-9]{1,2}\)/u.test(raw)){
      const labels=raw.replace(/[.;,、，；。]$/u,"").split(/\s*[;,、，；]\s*|\s+(?=\([a-zA-Z0-9]{1,2}\))/u);
      if(labels.length>=2 && labels.length<=30 && labels.every(label=>{
        const m=/^\([a-zA-Z0-9]{1,2}\)\s*[+-]?\d{1,9}(?:\.\d{1,9})?\s*([a-zA-Zµμ°◦%]{1,7})$/u.exec(label);
        return m && measurementUnits.has(m[1].replace("◦","°").toLowerCase());
      }))return true;
    }
    // Legend entries can form one text block. Re-sending an entire set of
    // sample codes on an unchanged reply will never produce prose.
    if(raw.length<=320 && raw.includes(" ")) {
      const tokens=raw.replace(/(?:^|\s)[′'ʹ]{1,2}\s*/gu," ").trim().split(/\s+/u);
      if(tokens.length>=3 && tokens.length<=24 && tokens.some(s=>/[a-z]/.test(s)) &&
         tokens.every(s=>/^(?:[A-Z][a-z]?){1,8}$/.test(s) &&
           s.match(/[A-Z][a-z]?/g).every(c=>elements.has(c))))return true;
      const series=tokens[0].match(/^([A-Z][\w@-]{1,32}?[-_])\d+(?:\.\d+)?$/);
      if(series && tokens.length>=2 && new Set(tokens).size>=2 &&
         tokens.every(s=>s.startsWith(series[1]) && /^\d+(?:\.\d+)?$/.test(s.slice(series[1].length))))return true;
    }
    // EDS X-ray lines (Si K, Fe K, Al Kα) and XPS orbitals (Si 2p3/2, Cr 2p, O 1s)
    if (/^[A-Z][a-z]?\s+[KLM][αβγ\d]*$/.test(raw)) return true;
    if (/^[A-Z][a-z]?\s+\d[spdf](?:\s*\d\/\d)?$/i.test(raw)) return true;
    // Sample / heat-treatment / atmosphere codes (SO 0 min, FFSC-600, DP -29 °C)
    if (/^(?:[A-Z]{1,5}\s*[-–_]?\s*\d+(?:\.\d+)?(?:\s*(?:min|h|s|°C|◦C|K|wt\.?%|at\.?%|nm|μm|µm|mm|cm|GHz|MHz|kHz|Hz|Oe|kOe|MPa|GPa|eV|atm|sccm|slm))?|DP\s*[-−–]?\s*\d+\s*[°◦]?C)$/.test(raw)) return true;
    // Standalone chemical formulas / alloy designations / gas mixtures with no prose words
    const chemUnit = String.raw`(?:Fe|Cr|Si|Mn|Al|Ti|Ni|Co|Cu|Zn|Mg|Ca|Na|K|O|N|C|H|P|S|Ar|He)(?:\d+(?:\.\d+)?|\([sglaq]+\))?`;
    if (/(?:[\d%–\-/(])/.test(raw) && new RegExp(String.raw`^(?:\d+(?:\.\d+)?%\s*)?${chemUnit}(?:\s*[-–/]?\s*(?:\d+(?:\.\d+)?%?\s*)?${chemUnit})*$`).test(raw)) return true;
    const value = raw;
    const match = value.match(/^([^()]+)\(([^()]+)\)$/);
    if (!match) return false;
    const quantity = /^(?:[/Δδ]?ISS?|FWHM|HV|HRC|[A-Za-zα-ωΑ-Ω](?:_?(?:[scrp]|hf|eff|rms|max|min|avg|0\.2))?)$/i;
    if (!quantity.test(match[1].replace(/\s+/g, ""))) return false;
    // P(B_hf), M(H), and similar functions contain symbols, not prose.
    if (quantity.test(match[2].replace(/\s+/g, ""))) return true;
    const units = match[2].trim().replace(/\s*([/·⋅*])\s*/g, "$1").replace(/\s+/g, "*")
      .replace(/\^?[+-]?\d+(?:[.,]\d+)?/g, "").split(/[/·⋅*]/);
    return units.length > 0 && units.every(unit => measurementUnits.has(unit.toLowerCase()));
  }

  function label(source, language) {
    if (!/^zh(?:-|$)/i.test(language || "")) return undefined;
    // Exact scientific labels only, never replace words inside a sentence.
    const raw = plain(source).trim().replace(/\s+/g, " ");
    // Match only isolated identifiers. Never translate the name at the end
    // of a wrapped contact line, an ISSN/price line or a bare alloy label as
    // if it were a sentence. A surrounding title or biography is still prose.
    if (/^\((?:\p{Lu}\.[ -]?){1,3}\p{Lu}[\p{Ll}’'-]{1,32}\)\.$/u.test(raw) ||
        /^\d{4}[-‐]\d{3}[\dX]\s*\/\s*\$\s*\d+(?:\.\d+)?\s*©\s*(?:19|20)\d{2}\s+[A-Z]{2,15}$/.test(raw) ||
        /^[A-Z]{3,14}\s*\((?:19|20)\d{2}\)\s*\d{1,4}\s*:\s*\d+\s*[−–—-]\s*\d+$/.test(raw)) return source;
    if (/^(?:[A-Z][a-z]?){2,10}$/.test(raw) && /[a-z]/.test(raw) &&
        raw.match(/[A-Z][a-z]?/g).every(a=>elements.has(a))) return source;
    const value = raw.replace(/[‐‑–−-]/g, " ");
    const labels = new Map([
      ["as cast", ["铸态", "鑄態"]], ["as rolled", ["轧制态", "軋製態"]],
      ["cold rolled", ["冷轧态", "冷軋態"]], ["cold rolling", ["冷轧态", "冷軋態"]],
      ["coll rolling", ["冷轧态", "冷軋態"]], ["annealed", ["退火态", "退火態"]],
      ["as annealed", ["退火态", "退火態"]], ["water quench", ["水淬", "水淬"]],
      ["water quenching", ["水淬", "水淬"]], ["furnace cooling", ["炉冷", "爐冷"]],
      ["unknown phase", ["未知相", "未知相"]], ["intensity (a.u.)", ["强度（任意单位）", "強度（任意單位）"]],
      ["2θ (degree)", ["2θ（°）", "2θ（°）"]], ["abstract", ["摘要", "摘要"]],
      ["references", ["参考文献", "參考文獻"]], ["bibliography", ["参考文献", "參考文獻"]],
      ["supporting information", ["补充材料", "補充材料"]],
      ["where", ["其中", "其中"]],
      ["received", ["收稿", "收稿"]], ["revised", ["修回", "修回"]],
      ["received in revised form", ["修回", "修回"]],
      ["accepted", ["录用", "錄用"]], ["published", ["发表", "發表"]],
      ["available online", ["在线发表", "線上發表"]], ["published online", ["在线发表", "線上發表"]],
      ["applied field (oe)", ["外加磁场（Oe）", "外加磁場（Oe）"]],
      ["quality factor q", ["品质因数 Q", "品質因數 Q"]],
      ["effective permeability μe", ["有效磁导率 μ<sub>e</sub>", "有效磁導率 μ<sub>e</sub>"]],
      ["percent permeability (% μe)", ["磁导率百分比（% μ<sub>e</sub>）", "磁導率百分比（% μ<sub>e</sub>）"]]
    ]);
    const traditional = /(?:TW|HK|Hant)/i.test(language) ? 1 : 0;
    const months = "january february march april may june july august september october november december".split(" ");
    const dmy = /^(?:(received in revised form|available online|published online|received|revised|accepted|published)(?:\s*:\s*|\s+))?(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i.exec(raw);
    if (dmy) {
      const month = months.indexOf(dmy[3].toLowerCase()) + 1;
      const prefix = dmy[1] ? labels.get(dmy[1].toLowerCase())[traditional] + " " : "";
      if (month && +dmy[2] > 0 && +dmy[2] <= 31) return prefix + dmy[4] + "年" + month + "月" + +dmy[2] + "日";
    }
    const mdy = /^(?:(received in revised form|available online|published online|received|revised|accepted|published)(?:\s*:\s*|\s+))?([a-z]+)\s+(\d{1,2}),\s*(\d{4})$/i.exec(raw);
    if (mdy) {
      const month = months.indexOf(mdy[2].toLowerCase()) + 1;
      const prefix = mdy[1] ? labels.get(mdy[1].toLowerCase())[traditional] + " " : "";
      if (month && +mdy[3] > 0 && +mdy[3] <= 31) return prefix + mdy[4] + "年" + month + "月" + +mdy[3] + "日";
    }
    const temperature = raw.match(/^([+−\-\d.,\s]+[°◦]\s*C)\s*(water quench(?:ing)?|furnace cooling)$/i);
    if (temperature) return temperature[1].trim() + " " + labels.get(temperature[2].toLowerCase())[traditional];
    const unitTail = source.trim().match(/^([,，]?\s*)in\s+(.+?)([.。;；,:：]?)$/iu);
    if (unitTail) {
      const strippedUnit = unitTail[2].replace(/<sup>\s*[+−-]?\d+(?:[.,]\d+)?\s*<\/sup>/giu, "");
      if (!/[<>]/.test(strippedUnit)) {
        const tokens = strippedUnit.trim().replace(/\s*([∙·⋅/.\s*]+)\s*/gu, "*")
          .replace(/\^?[+−-]?\d+(?:[.,]\d+)?/gu, "").split("*").filter(Boolean);
        if (tokens.length >= 1 && tokens.length <= 6 &&
            tokens.every(u => measurementUnits.has(u.replace("◦", "°").toLowerCase()))) {
          const lead = /[,，]/.test(unitTail[1]) ? (traditional ? "，單位為 " : "，单位为 ") : (traditional ? "單位為 " : "单位为 ");
          const endMap = { ".": "。", ",": "，", ";": "；", ":": "：" };
          const tail = endMap[unitTail[3]] ?? unitTail[3];
          return lead + unitTail[2].trim() + tail;
        }
      }
    }
    return labels.get(value.toLowerCase())?.[traditional];
  }

  function split(value, limit = 1800) {
    const parts = runs(value);
    const units = parts.flatMap(({ text, kind }) => Array.from(text, c => ({ text: c, kind })));
    const text = parts.map(run => run.text).join("");
    const encoder = new TextEncoder();
    function compact(group) {
      const result = [];
      for (const unit of group) {
        if (result.at(-1)?.kind === unit.kind) result.at(-1).text += unit.text;
        else result.push({ ...unit });
      }
      return serialize(result);
    }
    const size = group => encoder.encode(compact(group)).length;
    let buffer = [], position = 0;
    const result = [];
    function flush() {
      while (buffer.length && !buffer[0].text.trim()) buffer.shift();
      while (buffer.length && !buffer.at(-1).text.trim()) buffer.pop();
      if (buffer.length) result.push(compact(buffer));
      buffer = [];
    }
    function add(group) {
      if (size(buffer.concat(group)) > limit) flush();
      if (size(group) > limit) throw new Error("文本片段的大小上限不足。");
      buffer.push(...group);
    }
    function take(segment) {
      const count = Array.from(segment).length;
      const group = units.slice(position, position + count);
      position += count;
      return group;
    }
    // ICU can attach the opening bracket of a citation to the preceding
    // sentence. Segment a length-preserving surrogate, then take the original
    // characters. The marker must also remain atomic on the word fallback.
    const boundaries = text.replace(markerRE, m => "X".repeat(m.length));
    const segments = [];
    for (const part of new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(boundaries)) {
      const seg = text.slice(part.index, part.index + part.segment.length);
      const lead = segments.length && /[.。!?！？]\s*$/.test(segments.at(-1)) &&
        seg.match(/^(⟦ZFM\d+⟧(?:\s*⟦ZFM\d+⟧)*)(\s+|$)/u);
      if (lead) {
        segments[segments.length - 1] += lead[1] + (lead[2] || "");
        const rest = seg.slice(lead[0].length);
        if (rest) segments.push(rest);
      } else {
        segments.push(seg);
      }
    }
    for (const segment of segments) {
      const count = Array.from(segment).length;
      if (size(units.slice(position, position + count)) <= limit) add(take(segment));
      else for (const word of segment.match(/⟦ZFM\d+⟧|\s+|(?:(?!⟦ZFM\d+⟧)\S)+/gu) || []) {
        const count = Array.from(word).length;
        if (size(units.slice(position, position + count)) <= limit) add(take(word));
        else if (/^⟦ZFM\d+⟧$/u.test(word)) throw new Error("文本片段的大小上限不足。");
        else for (const c of word) add(take(c));
      }
    }
    flush();
    return result;
  }

  // Compare actual line starts with a single word segmentation. Only
  // adjacent Han spans are joined. Markup and source links stay intact.
  function citationPlan(value,line,cut){
    value=copyableFractions(compositionNumbers(value));
    const s=plain(value),tail=s.slice(0,line).match(/\p{Script=Han}+$/u)?.[0];
    if(!(cut>line) || !tail || !/[\p{Script=Han}（(]/u.test(s[line]))return;
    const left=s.slice(0,cut).match(/\p{Script=Han}+$/u)?.[0],right=s.slice(cut).match(/^\p{Script=Han}{1,3}/u)?.[0];
    if(!left || !right)return;
    const cp=i=>Array.from(s.slice(0,i)).length,raw=i=>slice(value,0,cp(i)).length;
    const end=cut+right.length,ref=value.slice(raw(end)).match(/^(?:\[\d{1,4}(?:[,，–—−-] ?\d{1,4}){0,5}\]|<sup>\d{1,4}<\/sup>)/u)?.[0];
    if(!ref)return;
    const words=wordRanges(s,4,proseWords),prev=words.find(([a,b])=>a<line && b>=line);
    const word=words.find(([a,b])=>a<cut && b>=end-1 && a>=cut-left.length && a<end-2);
    const from=word?.[0] ?? (left.length+right.length===3 || s[end-4]==="的" ? end-3 : -1);
    const start=prev?.[0] ?? (tail.length===2 || tail.at(-3)==="了" ? line-2 : -1);
    if(start<0 || from<=line+1 || from>=cut)return;
    const blocked=protectedCuts(value,s);
    const safe=i=>i>0 && i<s.length && !blocked.has(cp(i)) && !words.some(([a,b])=>a<i && i<b) &&
      (!/^\p{Script=Han}{2}$/u.test(s.slice(i-1,i+1)) || words.some(([a,b])=>a===i||b===i) ||
       /[的和与與或及了]/u.test(s[i-1]) || s[i]==="的");
    if(!safe(start) || !safe(from))return;
    return {from,end:end+plain(ref).length,safe,indices:[start,line+1,from,end].map(raw),raw};
  }
  return { runs, renderedRuns, barredIndices, numericFractions, wordEdge, quantityWords, citationPlan, protectedCuts, prefixEnds, scriptSpecies, isIndexedCompound, compositionNumbers, displayParts, presentation, placementHint, formulaSections, emphasis, plain, printedPlain, normalize, html, composeHTML, length, slice, setContents, split, restore, joinIndexFragments, cleanPunctuation, label, unicode, componentPrimes,
    measurementTerms, joinMeasuredDecimals, openQuotient, isElementSymbol:s=>elements.has(s), faithfulFallback, continuesRanking, isSymbolLabel, withoutEmail, displayTags, explicitIndices, compactDisplay, scriptKind, shallowIndex, attachedIndices, isEquation, isChemicalReaction, isMathFunction, isReferencesHeading, formulaParts, maskFormulas, chemicalDash, wrappedDash,
    scientificDocument,arrangedParts, proseRanges:text=>wordRanges(text,4,proseWords),
    doiAddresses, joinDOIResolver, hasPhantomMarker, stripPhantomMarkers };
})();
