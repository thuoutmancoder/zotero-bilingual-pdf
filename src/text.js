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
  const formulaStyle = "white-space:var(--formula-wrap,inherit)";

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

  // Keep both layout measurement and printing on the same run boundaries.
  // Never add font markup to provider requests, formula masks or stored text.
  function* renderedRuns(value) {
    for (const run of runs(value)) {
      // The entire gas name is already a subscript of p or G. Lower the
      // stoichiometric digits once more, retaining ordinary selectable digits.
      // Require a state or reaction qualifier so indices like H12 stay intact.
      const species = run.kind === "sub" &&
        run.text.match(/^(?:[A-Z][a-z]?\d{0,2}){1,8}(?=\((?:g|s|l|aq)\)$|,\s*(?:oxidation|reduction)$)/);
      // Prime-only superscripts are mathematical even when a PDF encodes
      // them as right quotation marks. Convert BEFORE font segmentation:
      // two quotes in a CJK font would each advance a whole em, even
      // after the script stack converted their text to primes. Keep one
      // character per source mark so following links retain their offsets.
      const shown = run.kind === "sup" && /^[’'′″]{1,3}$/u.test(run.text)
        ? run.text.replace(/[’']/gu,"′") : run.text;
      const pieces = species ? [...species[0].split(/(\d+)/),run.text.slice(species[0].length)] : [shown];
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
  // Retain a separator between chemical constituents, e.g. FeCo- / SiO₂.
  function chemicalDash(left,right) {
    const l = plain(left).trim(), r = plain(right).trim();
    return (/\b[A-Z][a-z]+(?:[-‐–][A-Z][a-z]+)+[-‐–]$/.test(l) && /^[A-Z][a-z]{2,}/.test(r)) ||
      (/[A-Z][a-z]?(?:<sub>[\d.]+<\/sub>)?[-‐−–]$/.test(left) &&
      /^(?:[A-Z][a-z]?){1,8}<sub>[\d.]+<\/sub>/.test(right)) ||
      (/[α-ωΑ-Ω][′″]?[-‐−–]$/u.test(l) && /^[A-Z]/.test(r)) ||
      (/\b[A-Z]{1,6}[-‐−–]$/.test(l) && /^(?:\d+[A-Za-z]*|[A-Z][a-z]?(?:\d|$))/.test(r));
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

  // Attach a short technical label to its number. Existing display parts
  // are atomic, including any nested scripts. Union only real overlaps,
  // never an entire list of adjacent labels. All indices are into the
  // original markup, and neither the text nor the link offsets change.
  function technicalParts(parts,credits) {
    const s=parts.map(p=>p.text).join("");
    if(!/\p{Script=Han}/u.test(s) || s.length>45000)return parts;
    // Contributor names are short, independent labels. Protect the
    // inter-word spaces, never the descriptions following the names.
    const spans=credits && !/<su[bp]>/i.test(s) ? credits.map(g=>[g.start,g.end]) : [];
    const add=(re)=>{
      for(const m of s.matchAll(re)){
        if(m[0].length<=32 && !/[\r\n]/.test(m[0]))spans.push([m.index,m.index+m[0].length]);
      }
    };
    add(/(?:附?[图圖]|(?<![发發])表|公式|式|方程|第)[ \t]{0,2}(?:[（(][Ss]?\d{1,4}[a-z]?[)）]|[Ss]?\d{1,4}(?:[a-z](?:[–−-][a-z])?|[（(][a-z](?:[–−-][a-z])?[）)])?|[IVX]{1,4}(?![A-Za-z]))/gu);
    add(/(?:文献|文獻|\p{Script=Han})[ \t]{0,2}\[\d{1,4}(?:[，,–—−-] ?\d{1,4}){0,5}\]/gu);
    add(/[（(](?:[−\-]?\d\u0305?[ \t]{0,2}){2,4}[−\-]?\d{1,2}\u0305?[)）]/gu);
    add(/(?<![0-9.])[−-]?\d{1,5}(?:\.\d{1,4})?[ \t]{1,2}(?:[kGM]?[Hh]z|[mμkM]?Ω(?:·?c?m)?|wt\.? ?%|dB|[nmcμ]?m|Oe|MPa|emu\/g|°C|℃|K)(?![A-Za-z])/gu);
    // A short assignment often consists of two separately protected
    // formula runs and a bare '='. Only bridge to a numeric right side.
    // A comparison between long expressions may still wrap normally.
    add(/(?<![A-Za-z0-9])[a-zA-Zα-ωΑ-Ω]{1,3}(?:<sub>[A-Za-z\d]{1,5}<\/sub>|\([A-Za-z\d]{1,7}\))?[\t ]{0,2}[=≈≤≥][\t ]{0,2}[-−+]?\d{1,5}(?:\.\d{1,4})?(?!\d)/gu);
    add(/(?<![0-9.])[−-]?\d{1,5}(?:\.\d{1,5})?[ \t]{0,2}[~∼～—–−][ \t]{0,2}[−-]?\d{1,5}(?:\.\d{1,5})?(?!\d)/gu);
    add(/×[ \t]{0,2}\d{1,4}(?:\.\d{1,4})?[ \t]{0,2}(?:[cnμm]?m|[μm]?L|nm|g|[kM]?Pa)(?![A-Za-z])/gu);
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
  function displayParts(value) {
    const date = /^(收稿 |修回 |录用 |錄用 |发表 |發表 |在线(?:发表)? |線上(?:發表)? )(\d{4}年\d{1,2}月\d{1,2}日)$/.exec(value);
    if (date) return [{ text: date[1] }, { text: date[2], math: true }];
    const parts = formulaParts(value);
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i], prev = parts[i-1];
      if (prev.math || !part.math) continue;
      let tail;
      if (/^<sup>(?:\[[\d,\s–—−-]+\]|[\d,\s–—−-]+)<\/sup>$/u.test(part.text)) {
        tail = prev.text.match(/\p{Script=Han}\s*$/u)?.[0];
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
    }else if(hint.role==="name"){
      label=s.match(/^[\p{Script=Han}·]{2,6}?(?=于|於|自|在|从|從|分别|現|现|为|為|是|曾|，|教授|博士|[0-9])/u)?.[0] ||
        s.match(/^\p{Lu}[\p{L}.'’-]+(?:\s+\p{Lu}[\p{L}.'’-]+){1,3}(?=\s|[，,])/u)?.[0];
    }else if(hint.role==="support"){
      label=s.match(/^(?:补充信息|補充資訊|補充信息|补充材料|補充材料|支援資訊|支持信息|Supplementary (?:information|material)s?|Supporting information)[:：]?/i)?.[0];
    }else if(hint.role==="lead"){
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
  function captionParts(parts) {
    const result=[];
    for(const item of parts){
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

  // Keep the end of a Chinese sentence, its citations and punctuation
  // together. This only changes break opportunities in the final few
  // characters. It must not cut a script, a URL or a compound in half.
  // The typesetter can release the lock for very narrow boxes.
  function paragraphTail(parts,value) {
    if (value.length < 18 || !/\p{Script=Han}/u.test(value) || /[\r\n]/.test(value) ||
        !/[。！？；）】」”\].]\s*$/u.test(value)) return parts;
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
        let pos=part.text.length;
        for (const c of Array.from(part.text.slice(-26)).reverse()) {
          pos-=c.length;
          width+=advance(c);
          if (width>10) return parts;
          if (width<6 || !/\p{Script=Han}/u.test(c) || /[（【“「(]/.test(part.text[pos-1]||"")) continue;
          const before=parts.slice(0,j);
          if (pos>0) before.push({text:part.text.slice(0,pos)});
          if (!before.length) return parts;
          return [...before,{math:true,text:part.text.slice(pos)+suffix}];
        }
        suffix=part.text+suffix;
      }
      if (width>10) return parts;
    }
    return parts;
  }

  let segmenter;
  // Preserve technical terms across a balanced title's line break. Use
  // Gecko's word segmenter without sending text outside the document.
  // Keep original script tags via plain-character indices. The normal
  // typesetting fallback can still release the lock in narrow boxes.
  function titleParts(value) {
    const s=plain(value);
    if(!/\p{Script=Han}/u.test(s) || s.length>360 || /[\r\n]/.test(s))return displayParts(value);
    if(segmenter===undefined){
      try {segmenter=new Intl.Segmenter("zh",{granularity:"word"});}
      catch {segmenter=null;}
    }
    const ranges=[];
    // Letter- and number-led compounds include the junction between
    // subscripted atoms and an adjacent modifier such as @ or a dash.
    for(const m of s.matchAll(/[A-Za-z0-9α-ωΑ-Ω][A-Za-z0-9α-ωΑ-Ωδ′″̅]*(?:[-‐‑–−/@·][A-Za-z0-9α-ωΑ-Ωδ′″̅]+)*/gu)){
      if(m[0].length>=2 && m[0].length<=48)ranges.push([m.index,m.index+m[0].length]);
    }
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

  // Font choice, script positioning and emphasis share boundaries in
  // the DOM probe, plain print output and link-decorated print output.
  function* presentation(value,hint) {
    // Normalize before splitting off a denominator that carries a unit.
    value=copyableFractions(compositionNumbers(value));
    const title=hint?.role==="title";
    let parts=title ? titleParts(value) : displayParts(value);
    if(hint?.role==="caption" || hint?.role==="panels")parts=captionParts(parts);
    const spans=emphasis(value,hint);
    if(!title)parts=paragraphTail(technicalParts(parts,hint?.credits ? spans : null),value);
    let offset=0;
    for(const part of parts){
      const pieces=[];
      for(const run of renderedRuns(part.text)){
        const base=offset;
        let start=offset;
        offset+=run.text.length;
        for(const span of spans){
          if(span.end<=start || span.start>=offset)continue;
          if(span.start>start)pieces.push({...run,text:run.text.slice(start-base,span.start-base)});
          const end=Math.min(offset,span.end);
          const face=span.bold ? run.style.replace("--sfb-cjk","--sfb-strong") : run.style;
          const style=face+(face && !face.endsWith(";")?";":"")+(span.bold?"font-weight:700;":"")+
            (span.italic?"font-style:italic;":"");
          pieces.push({text:run.text.slice(Math.max(start,span.start)-base,end-base),
            tag:run.tag||"span",style});
          start=end;
        }
        if(start<offset)pieces.push(start===base ? run : {...run,text:run.text.slice(start-base)});
      }
      yield {math:part.math,pieces};
    }
  }
  const arrange=pieces=>typeof FulltextInlineMath!=="undefined"?FulltextInlineMath.pack(pieces):pieces;
  const pieceHTML=(text,tag,style)=>tag ? '<' + tag + ' style="' + style + '">' + escape(text) + '</' + tag + '>' : escape(text);
  function composeHTML(value,hint,render=pieceHTML,skip=()=>{}){
    const write=items=>items.map(p=>{
      if(p.skip){skip(p.skip);return "";}
      if(p.items)return '<span style="'+p.style+'">'+write(p.items)+'</span>';
      return render(p.text,p.tag,p.style);
    }).join("");
    return Array.from(presentation(value,hint),part=>{
      const markup=write(arrange(part.pieces));
      return part.math ? '<span style="'+formulaStyle+'">'+markup+'</span>' : markup;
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

  function setContents(element, value, hint) {
    element.textContent = "";
    const doc = element.ownerDocument, ns = "http://www.w3.org/1999/xhtml";
    let hasFormula = false;
    const append=(target,pieces)=>{
      for(const {text,tag,style,items,skip} of pieces){
        if(skip)continue;
        if(!tag && !items){target.appendChild(doc.createTextNode(text));continue;}
        const node=doc.createElementNS(ns,tag || "span");
        node.style.cssText=style;
        if(items)append(node,items);
        else node.textContent=text;
        target.appendChild(node);
      }
    };
    for (const part of presentation(value,hint)) {
      const target = part.math ? doc.createElementNS(ns, "span") : element;
      if (part.math) {
        hasFormula = true;
        target.style.cssText = formulaStyle;
        element.appendChild(target);
      }
      append(target,arrange(part.pieces));
    }
    return hasFormula;
  }

  // A PDF may paint one subscript using several fonts with an artificial
  // space between runs. Rejoin only attested continuations. In particular,
  // p with a formula and its gas state forms ONE index with a nested count.
  function joinIndexFragments(value) {
    if (!value.includes("</sub>")) return value;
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
    if(!/[ʹʺ′″‴]/u.test(value))return value;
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
      // Adjacent Latin and Symbol runs can lose the word break. Keep
      // the transition and phase names available to the translator.
      .replace(/(?<![\p{L}\d])([α-ω][′″]?)(?=phases?\b|to\s+[α-ω])/gu,"$1 ")
      // 2nd-order scattering is prose, unlike a number to the nth power.
      .replace(/(?<![\d.A-Za-z])(\d{1,4})<sup>(st|nd|rd|th)<\/sup>(?=[ \t‐–-]+(?:order|harmonic|mode|cycle|edition)\b)/gu,
        (m,n,s)=>ordinal(n,s)?n+s:m)
      .replace(/(?<![\d.A-Za-z])(\d{1,4})(st|nd|rd|th)(?=阶|階|次谐波|次諧波|次循环|次循環)/gu,
        (m,n,s)=>ordinal(n,s)?n:m)
      .replace(/\b(https?):\s*\/\s*\/\s*(?=[\w.-]+\.[a-z]{2,}(?:[/:?#]|\b))/gi,"$1://")
      .replace(/([α-ωΑ-Ω][′″‴])(?=and\b|or\b|is\b|are\b)/gu,"$1 ");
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
      .replace(/([。！？])(\s*<sup>(?:\[\d[\d,\s–—−-]*\]|\d+(?:[,，–—−-]\s*\d+)*)<\/sup>)/gu,
        (_, punct, sup) => sup.trim() + punct)
      .replace(/(^|\n)(\s*[图表]\s*(?:S?\d+|[IVX]+))(?=[A-Za-z])/gu, "$1$2 ")
      .replace(/(?<=\d\s*)<sup>\s*(?:◦|o(?=[\s]*<\/sup>\s*[CF](?![a-z])))\s*<\/sup>/gu,"°")
      .replace(/<sup>\s*([°º])\s*<\/sup>/gu, "°").replace(/°\s*℃/gu, "℃")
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
    translated = joinIndexFragments(translated);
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
  const exponent = String.raw`<sup>\s*[+−-]?\s*\d+\s*</sup>`;
  const power = String.raw`(?:${decimal}\s*×\s*)?10\s*${exponent}`;
  const unitExponent = String.raw`(?:${exponent}|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+|\^[+−-]?\d+|[−-]\d+)`;
  const unitSymbol = String.raw`(?:[kcmnpuµμ]?m|[munpµμ]?s|h|min|[km]?g|[kmuµμ]?A|[km]?V|[km]?W|[km]?J|[kMG]?Hz|[mµμ]?T|k?Oe|k?G|K|°C|◦C|[kMG]?Pa|[kM]?eV|mol|emu|dB|N|rpm|r(?=\s+min\b)|sccm|slm|atm|bar|[kMG]?Ω|Ohm|rad|deg|ppm|ppb|S/[cm]m|A/m|(?:wt|at|vol)\.?[ \u00a0\u2009\u202f]*[%％]|[%％])`;
  const unit = String.raw`${unitSymbol}(?:\s*${unitExponent})?`;
  const dimFactor = String.raw`(?:[ΦφØ]\s*)?${spacedOrDecimal}(?:\s*${unit})?`;
  const dimensions = String.raw`(?:[ΦφØ]\s*${spacedOrDecimal}(?:\s*${unit})?(?:\s*×\s*${dimFactor})*|${dimFactor}(?:\s*×\s*${dimFactor})+\s*${unit})`;
  const powerRange = String.raw`${power}\s*[–—-]\s*(?:${power}|${decimal})`;
  // A superscript can be the only separator in m²g⁻¹.
  const measurement = String.raw`(?:${powerRange}|${dimensions}|${power}|${spacedOrDecimal}(?:\s*[±–−]\s*${spacedOrDecimal})?)\s*${unit}(?:(?:\s*[/∕·⋅]\s*|\s+|(?<=</sup>))${unit})*`;
  // A mantissa or value and its entire unit must go through translation as one
  // token. Protecting only the raised unit exponent lets it change operands.
  const quantities = new RegExp(String.raw`(?<![\p{Script=Latin}\d.])(?:(?:[+−-]\s*)?${measurement}|${power})(?![\p{Script=Latin}\p{Script=Greek}\d])`, "gu");
  const formulaPattern = new RegExp(String.raw`${term}(?:\s*[=≈≃≠≤≥±×+−*/∕→⇌↔⇔∼~·⋅•∙∝-]\s*${term})*`, "gu");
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
  function formulaParts(source) {
    const text = normalize(source);
    const greekProse = greekWord.test(text);
    const parts = [];
    const spans = [];
    function pushBalanced(rawStart, rawEnd, isFunc = false) {
      const balanced = balanceSpan(text, rawStart, rawEnd);
      if (!balanced) return;
      const { start, end } = balanced;
      const overlaps = spans.filter(span => start < span.end && end > span.start);
      if (!overlaps.length) {
        spans.push({ start, end, func: isFunc });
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
      pushBalanced(match.index, match.index + match[0].length);
    }
    // Keep numeric inequalities such as ε″ < 5 intact without treating
    // angle brackets around subscript/superscript markup as operators.
    for(const m of text.matchAll(/[α-ωΑ-Ω][′″]?(?:<sub>[a-z0-9]{1,5}<\/sub>)?\s*[<>]\s*[−-]?\d+(?:\.\d+)?(?![\dA-Za-z])/gu))
      pushBalanced(m.index,m.index+m[0].length);
    for(const m of text.matchAll(/(?<![A-Za-z0-9])(?:\d+(?:\.\d+)?\s*[<>≤≥]\s*)?[A-Z]{2,7}\s*(?:≫|≪|[<>≤≥])\s*[−-]?\d+(?:\.\d+)?(?![\dA-Za-z])/gu))
      pushBalanced(m.index,m.index+m[0].length);
    for (const match of text.matchAll(formulaPattern)) {
      const token = match[0];
      const greekMath = greek.test(token) && !greekWord.test(token) &&
        (!greekProse || /[′″‴=≈]|<(?:sub|sup)>/.test(token));
      const reciprocal = /^\d+\s*[/∕]\s*[A-Za-z]$/.test(token) || /^\(?\d∕[1-9]\)?$/.test(token);
      const equation = /[a-zA-Z]\s*=\s*[a-zA-Z]\s*=/.test(token);
      const composite = /^(?:[A-Z][a-z]?\d*){1,5}(?:[/∕](?:[A-Z][a-z]?\d*){1,5})+$/.test(token);
      const groupIndex=/^(?:[A-Z][a-z]?){1,6}\((?:[A-Z][a-z]?){1,5}\)<sub>[\d.]+<\/sub>/u.test(token);
      const diacriticMath = /[A-Za-z0-9α-ωΑ-Ω][\u0303-\u0308\u030a]/u.test(token) && !/[a-z]{3}/i.test(token.replace(/[\u0300-\u036f]/gu, ""));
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
        pushBalanced(match.index+prefix.length,match.index+token.length-suffix.length);
      }
    }
    // Capture unparenthesized trig/math functions followed by a variable (e.g. (M/H)cos σ, sin σ)
    // and extend any overlapping/adjacent formula span so cos/sin are never sent as prose.
    const bareTrigRE = /(?:[A-Za-z0-9()′″/·⋅]+\s*)?\b(?:sin|cos|tan|sinh|cosh|tanh|ln|log|exp)\s+[\p{Script=Greek}A-Za-z](?:<sub>[^<>\s]+<\/sub>|<sup>[^<>\s]+<\/sup>|[′″])?/gu;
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
        spans.push({start:from,end});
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
    let offset = 0;
    for (const { start, end } of spans.sort((a, b) => a.start - b.start)) {
      if (start < offset) {
        // A script or function expansion can intersect an earlier mask.
        // Every source character must be emitted exactly once.
        if (end > offset) parts.at(-1).text += text.slice(offset,end);
      } else {
        if (offset < start) parts.push({ text: text.slice(offset, start) });
        parts.push({ text: text.slice(start, end), math: true });
      }
      offset = Math.max(offset,end);
    }
    if (offset < text.length) parts.push({ text: text.slice(offset) });
    return parts;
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

  function isEquation(source) {
    const text = plain(source);
    const syntax = groupedMathFunction.test(text) || greek.test(text) || /[=≈≃≠≤≥±∑∫√→⇌↔]/u.test(text) || /<(?:sub|sup)>/.test(source);
    if (!syntax || greekWord.test(text)) return false;
    if (isChemicalReaction(source)) return true;
    let stripped = source.replace(new RegExp(scripts, "gu"), " ")
      .replace(/<(?:sub|sup)>[^<]*<\/(?:sub|sup)>/giu, " ")
      .replace(/(?:abs|log|lg|ln|exp|lim|max|min|sin|cos|tan|sinh|cosh|tanh|det)(?=[A-Z0-9(\[{]|p(?![a-z])|k(?![a-z])|x(?![a-z])|y(?![a-z])|t(?![a-z])|[^a-z]|$)/gi, " ")
      .replace(/\b(?:kJ|mJ|J|eV|keV|MeV|mol|atm|bar|Pa|kPa|MPa|GPa|Hz|kHz|MHz|GHz|Oe|kOe|emu|sccm|slm|wt|at|vol)\b/g, " ")
      .replace(/\b(?:Fe|Cr|Si|Mn|Al|Ni|Co|Ti|Cu|Mg|Ca|Na|Cl|MO|Ar|He|OH|H|O|N|C|S|P)(?:\d+|\([sglaq]+\))*/g, " ");
    // Also strip short subscript-like lowercase state/annotation tags like (s), (g), (l), (aq), (eq), oxidation, reduction
    if (/[=≈≃≠≤≥→⇌↔]/u.test(text)) {
      stripped = stripped.replace(/\b(?:oxidation|reduction|eq|eff|tot|max|min|avg|crit|corr)\b/gi, " ");
    }
    return !/(?:(?!\p{Script=Greek})\p{L}){3,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(stripped);
  }

  const isMathFunction = value => bareMathFunction.test(plain(value).trim());
  const isReferencesHeading = value => /^(?:\d+\.?\s+)?(?:references(?:\s+(?:and|&)\s+notes)?|notes\s+(?:and|&)\s+references|bibliography|参考文献)\s*[:：]?$/iu.test(plain(value).trim());

  function formulaSpacing(text) {
    if (groupedMathFunction.test(text)) return text.replace(/\s+/g, "");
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

  function needsMask(text) {
    if(/[≪≫]|[A-Z]{2,7}\s*[<>≤≥]\s*[−-]?\d/u.test(plain(text)))return true;
    return /<(?:sub|sup)>|[\p{Script=Greek}µΦφØ=≈≃≠≤≥±×→⇌↔∕√•∙\u0303-\u0308]|(?:^|[^A-Za-z])(?:abs|log|lg|ln|exp|lim|max|min|sin|cos|tan|sinh|cosh|tanh)\s*[\[(]|\d\s*\/\s*[A-Za-z]/u.test(text);
  }

  // Keep the address intact when translating a figure credit containing
  // a licence URL. Its surrounding punctuation belongs to the sentence.
  const protectedRefRE = /\(\s*[+−-]?\d{1,9}(?:\.\d{1,8})?\s*[+−×-]\s*\d{1,9}(?:\.\d{1,8})?\s*\)\s*[×÷∕/]\s*\d{1,9}(?:\.\d{1,8})?\s*[≈=]\s*\d{1,9}(?:\.\d{1,8})?(?:\s*:\s*\d{1,9}(?:\.\d{1,8})?)?(?![\d.]?\d)|\bEqs?\.\s*\(\d+[a-z]?\)(?:\s*[–—−-]\s*\(\d+[a-z]?\))*|\bFigs?\.\s*S?\d+\s*\([a-z]\)\s*[–—−-]\s*\([a-z]\)|https?:\/\/[^\s<>()]*[^\s<>().,;:!?]|\[\d[\d,\s–—−-]{0,48}\]/g;

  // The compositor may keep a material designation together on a line.
  // The translator still needs the words adjacent to @, / and hyphens.
  // Only peel a complete word outside the indices of a scripted formula.
  function transportParts(source) {
    const result = [];
    for (const part of formulaParts(source)) {
      const t=part.text;
      const phases=part.math && t.match(/^([A-Z][a-z]?-[a-z]{4,}\/)([α-ω][′″]?)(-[a-z]{4,})$/u);
      if (phases) {
        result.push({text:phases[1]}, {math:true,text:phases[2]}, {text:phases[3]});
        continue;
      }
      if (!part.math || !/<su[bp]>/.test(t) || !/[@/∕-]/.test(t)) {
        result.push(part);
        continue;
      }
      const leading=t.match(/^[a-z]{4,}@(?=[A-Z][a-z]?(?:<sub>|[A-Z@]))/u)?.[0] || "";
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
          /^[A-Za-zα-ωΑ-Ω]̅?<sub>[^<>]{1,26}<\/sub>$/u.test(a.text) &&
          /^[+−-]?\d/.test(b.text) && b.text.length<=90 &&
          !/\b[a-zA-Z]{5,}\b/.test(plain(b.text))) {
        merged.push({math:true,text:a.text+" "+op.text.trim()+" "+b.text});
        i+=2;
      } else merged.push(a);
    }
    return merged;
  }

  function maskFormulas(source) {
    const normalized = joinIndexFragments(requestTypography(source));
    const parts = pairAssignments(transportParts(normalized));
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
      if (!part.math || (!needsMask(part.text) && !/^[−-]\s*\d/u.test(part.text))) {
        return part.text.replace(protectedRefRE, ref => {
          if (ref.startsWith("[") && refs.get(ref) < 2) return ref;
          const key = `⟦ZFM${originals.size}⟧`;
          originals.set(key, ref);
          return key;
        });
      }
      const key = `⟦ZFM${originals.size}⟧`;
      originals.set(key, formulaSpacing(part.text));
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
        const result = translated.replace(looseMarkerRE, (_, d1, d2) => {
          const digits = d1 ?? d2;
          const key = `⟦ZFM${digits.replace(/[\s\u200b]/g, "")}⟧`;
          if (!expected.delete(key)) { valid = false; return ""; }
          return originals.get(key);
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

  return { runs, renderedRuns, displayParts, presentation, emphasis, plain, normalize, html, composeHTML, length, slice, setContents, split, restore, joinIndexFragments, cleanPunctuation, label, unicode, componentPrimes,
    isElementSymbol:s=>elements.has(s), isSymbolLabel, withoutEmail, isEquation, isChemicalReaction, isMathFunction, isReferencesHeading, formulaParts, maskFormulas, chemicalDash,
    hasPhantomMarker, stripPhantomMarkers };
})();
