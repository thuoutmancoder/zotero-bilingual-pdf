/* global Zotero, Ci, TextEncoder, FulltextText, FulltextProviders, FulltextScheduler, FulltextFormulaInk, FulltextPrintedMath, FulltextBitmapMath */
"use strict";

var FulltextEquations = (() => {
  const latexSymbols = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε",
    zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", varkappa: "ϰ",
    lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ",
    sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ",
    chi: "χ", psi: "ψ", omega: "ω", imath: "ı", jmath: "ȷ",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    times: "×", cdot: "·", bullet: "∙", div: "÷", pm: "±", mp: "∓", ast: "∗", star: "⋆",
    oplus: "⊕", otimes: "⊗", odot: "⊙",
    leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", equiv: "≡",
    approx: "≈", sim: "∼", simeq: "≃", cong: "≅", propto: "∝", infty: "∞",
    triangleq: "≜", doteq: "≐", ll: "≪", gg: "≫",
    to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔",
    longrightarrow: "→", longleftarrow: "←", longleftrightarrow: "↔",
    Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔",
    Longrightarrow: "⇒", Longleftarrow: "⇐", Longleftrightarrow: "⇔",
    rightleftharpoons: "⇌", rightleftarrows: "⇄", leftrightarrows: "⇄",
    uparrow: "↑", downarrow: "↓", nearrow: "↗", searrow: "↘", mapsto: "↦",
    circ: "°", degree: "°", prime: "′", dagger: "†", ddagger: "‡",
    partial: "∂", nabla: "∇", parallel: "∥", perp: "⊥", bot: "⊥", top: "⊤", angle: "∠",
    vert: "|", lvert: "|", rvert: "|", mid: "|",
    Vert: "‖", lVert: "‖", rVert: "‖",
    langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
    backslash: "\\", neg: "¬", lnot: "¬", wedge: "∧", vee: "∨",
    forall: "∀", exists: "∃", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇",
    cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅",
    dots: "…", cdots: "⋯", ldots: "…", vdots: "⋮", ddots: "⋱",
    quad: " ", qquad: "  ",
    sum: "∑", int: "∫", iint: "∬", iiint: "∭", oint: "∮", prod: "∏",
    AA: "Å", angstrom: "Å", ell: "ℓ", hbar: "ℏ", Re: "ℜ", Im: "ℑ",
    ln: "ln", log: "log", lg: "lg", exp: "exp", sin: "sin", cos: "cos", tan: "tan",
    cot: "cot", sec: "sec", csc: "csc", arcsin: "arcsin", arccos: "arccos", arctan: "arctan",
    sinh: "sinh", cosh: "cosh", tanh: "tanh", max: "max", min: "min", sup: "sup", inf: "inf",
    lim: "lim", arg: "arg", det: "det", dim: "dim", ker: "ker", tr: "tr"
  };

  const unicodeToLatex = new Map([
    ["α", "\\alpha "], ["β", "\\beta "], ["γ", "\\gamma "], ["δ", "\\delta "],
    ["ε", "\\varepsilon "], ["ζ", "\\zeta "], ["η", "\\eta "], ["θ", "\\theta "],
    ["ϑ", "\\vartheta "], ["ι", "\\iota "], ["κ", "\\kappa "], ["λ", "\\lambda "],
    ["μ", "\\mu "], ["µ", "\\mu "], ["ν", "\\nu "], ["ξ", "\\xi "],
    ["π", "\\pi "], ["ρ", "\\rho "], ["σ", "\\sigma "], ["τ", "\\tau "],
    ["υ", "\\upsilon "], ["φ", "\\phi "], ["χ", "\\chi "], ["ψ", "\\psi "], ["ω", "\\omega "],
    ["Γ", "\\Gamma "], ["Δ", "\\Delta "], ["Θ", "\\Theta "], ["Λ", "\\Lambda "],
    ["Ξ", "\\Xi "], ["Π", "\\Pi "], ["Σ", "\\Sigma "], ["Φ", "\\Phi "],
    ["Ψ", "\\Psi "], ["Ω", "\\Omega "],
    ["×", " \\times "], ["·", " \\cdot "], ["±", " \\pm "], ["∓", " \\mp "],
    ["≤", " \\le "], ["≥", " \\ge "], ["≠", " \\neq "], ["≈", " \\approx "],
    ["∼", " \\sim "], ["≃", " \\simeq "], ["∝", " \\propto "], ["≡", " \\equiv "],
    ["→", " \\to "], ["←", " \\leftarrow "], ["↔", " \\leftrightarrow "], ["⇌", " \\rightleftharpoons "],
    ["√", "\\sqrt"], ["∑", "\\sum "], ["∫", "\\int "], ["∮", "\\oint "], ["∏", "\\prod "],
    ["∂", "\\partial "], ["∇", "\\nabla "], ["∞", "\\infty "], ["Å", "\\text{Å}"],
    ["−", "-"], ["–", "-"], ["°", "^\\circ"], ["′", "'"], ["″", "''"]
  ]);

  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

  function mathCSS() {
    // Keep transformed roots and fences in the same PDF painting order
    // as their operands. Otherwise Gecko emits them after the number.
    return `.eq-box{display:flex;align-items:center;justify-content:center;width:100%;height:100%;gap:8pt;color:#111827}` +
      `.eq-body{flex:1;text-align:center;white-space:nowrap}` +
      `.eq-native .eq-body,.eq-left .eq-body{text-align:left}.eq-native math{font-family:"Cambria Math","STIX Two Math","Latin Modern Math","STIXGeneral",math;font-size:1em;math-style:normal}` +
      `.eq-native.eq-below{flex-direction:column;gap:0;align-items:stretch}.eq-below .eq-body{flex:none}.eq-below .eq-num{text-align:right}` +
      `.eq-native math *,.eq-native .eq-num{position:relative;z-index:0;isolation:isolate}` +
      `.eq-native mtext{font-family:"Times New Roman","Times","Liberation Serif",serif}` +
      `.eq-native .eq-small{font-size:72%;math-depth:0}.eq-native .eq-tall{display:inline-block;transform:scaleY(1.65);transform-origin:50% 52%}` +
      `.eq-native .eq-index{font-size:72%;line-height:0}.eq-native .eq-fence{display:inline-block;transform:scale(1.45,2.6);transform-origin:50% 55%;margin:0 .06em}` +
      `.eq-native .eq-over{border-top:.055em solid currentColor;padding:.08em .04em 0 0}` +
      `.eq-native .eq-root{font-family:"Cambria Math","STIX Two Math","STIXGeneral","Apple Symbols",serif;display:inline-block;transform-origin:50% 80%;margin-right:-.074em}` +
      `.eq-native .eq-root.short{transform:scaleY(.96)}.eq-native .eq-root.lower{transform:scaleY(1.09)}` +
      `.eq-native .eq-root.tall{transform:scaleY(1.565)}.eq-native .eq-root.outer{transform:scaleY(1.8)}` +
      `.eq-num{flex:0 0 auto;font-family:"Times New Roman","Times","Liberation Serif",serif;color:#111827}` +
      `.m-frac{display:inline-flex;flex-direction:column;vertical-align:middle;text-align:center;font-size:86%;line-height:1.08;margin:0 2pt}` +
      `.m-num{border-bottom:0.65pt solid currentColor;padding:0 2.5pt}` +
      `.m-den{padding:0 2.5pt}` +
      `.m-sqrt{display:inline-flex;align-items:baseline}` +
      `.m-rad{border-top:0.65pt solid currentColor;padding:0 2pt;margin-left:1pt}` +
      `.m-sqrt .m-rad{padding-top:1pt}` +
      `.m-over{border-top:0.6pt solid currentColor;display:inline-block;padding-top:0.5pt}` +
      `.m-under{border-bottom:0.6pt solid currentColor;display:inline-block;padding-bottom:0.5pt}` +
      `.m-bigop{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;line-height:1;margin:0 2pt}` +
      `.m-bigsym{font-size:125%}.m-lim{font-size:68%;line-height:1}` +
      `.m-bold{font-weight:700}.m-rm{font-style:normal}.m-it{font-style:italic}.m-cal{font-style:italic;letter-spacing:0.2pt}` +
      `.m-matrix{display:inline-table;vertical-align:middle;border-collapse:collapse;margin:0 2pt}` +
      `.m-row{display:table-row}.m-cell{display:table-cell;padding:1pt 4pt;text-align:center}` +
      `.m-cases{display:inline-flex;align-items:center;vertical-align:middle}` +
      `.m-brace{font-size:170%;line-height:0.9;margin-right:3pt}` +
      `.m-delim-group{display:inline-flex;align-items:center;vertical-align:middle}` +
      `.m-delim{font-size:185%;line-height:0.86;padding:0 1pt;font-weight:300}` +
      `.m-bar{display:inline-block;align-self:stretch;border-left:0.75pt solid currentColor;margin:1pt 2.2pt;width:0}` +
      `.m-dbar{display:inline-block;align-self:stretch;border-left:0.7pt solid currentColor;border-right:0.7pt solid currentColor;width:1.4pt;margin:1pt 2.2pt}` +
      `.m-delim-sm{font-size:116%;line-height:0.95;padding:0 0.5pt}` +
      `.m-delim-md{font-size:132%;line-height:0.95;padding:0 0.8pt}` +
      `.m-delim-lg{font-size:148%;line-height:0.92;padding:0 1pt}` +
      `.m-delim-xl{font-size:165%;line-height:0.9;padding:0 1pt}` +
      `.m-inner{display:inline-flex;align-items:center}` +
      `.eq-stack{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3pt;width:100%}`;
  }

  function extractBrace(s, pos) {
    if (pos >= s.length || s[pos] !== "{") return ["", pos];
    let depth = 0;
    for (let i = pos; i < s.length; i++) {
      if (s[i] === "{") depth++;
      else if (s[i] === "}") {
        depth--;
        if (depth === 0) return [s.slice(pos + 1, i), i + 1];
      }
    }
    return [s.slice(pos + 1), s.length];
  }

  const oneArgWrapperRE = /^\\(?:mathrm|mathit|mathbf|mathsf|mathtt|mathcal|mathbb|mathfrak|mathscr|boldsymbol|bm|text|textrm|textsf|texttt|textbf|textit|operatorname|overline|underline|bar|vec|hat|widehat|tilde|widetilde|dot|ddot|overrightarrow|overleftarrow|sqrt)(?![a-zA-Z])/;

  function readArg(s, pos) {
    while (pos < s.length && /\s/.test(s[pos])) pos++;
    if (pos >= s.length) return ["", pos];
    if (s[pos] === "{") return extractBrace(s, pos);
    if (s[pos] === "\\") {
      const wm = s.slice(pos).match(oneArgWrapperRE);
      if (wm) {
        const [, nextPos] = readArg(s, pos + wm[0].length);
        return [s.slice(pos, nextPos), nextPos];
      }
      const m = s.slice(pos).match(/^\\[a-zA-Z]+/);
      if (m) return [m[0], pos + m[0].length];
    }
    return [s[pos], pos + 1];
  }

  function readDelimiter(s, pos) {
    while (pos < s.length && /\s/.test(s[pos])) pos++;
    if (pos >= s.length) return ["", pos];
    if (s[pos] === ".") return ["", pos + 1];
    if (s[pos] === "\\") {
      if (pos + 1 < s.length && "{}|/".includes(s[pos + 1])) {
        return [s[pos + 1] === "|" ? "‖" : s[pos + 1], pos + 2];
      }
      const m = s.slice(pos).match(/^\\([a-zA-Z]+)\s*/);
      if (m) {
        const name = m[1];
        const map = {
          vert: "|", lvert: "|", rvert: "|", mid: "|",
          Vert: "‖", lVert: "‖", rVert: "‖",
          langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
          backslash: "\\"
        };
        if (Object.hasOwn(map, name)) return [map[name], pos + m[0].length];
      }
    }
    return [s[pos], pos + 1];
  }

  const mathFuncNames = new Set([
    "ln", "log", "lg", "exp", "sin", "cos", "tan", "cot", "sec", "csc",
    "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
    "max", "min", "sup", "inf", "lim", "arg", "det", "dim", "ker", "tr"
  ]);
  const spacedFuncRE = /(?<![\\A-Za-z])(?:a\s*r\s*c\s*s\s*i\s*n|a\s*r\s*c\s*c\s*o\s*s|a\s*r\s*c\s*t\s*a\s*n|s\s*i\s*n\s*h|c\s*o\s*s\s*h|t\s*a\s*n\s*h|s\s*i\s*n|c\s*o\s*s|t\s*a\s*n|c\s*o\s*t|l\s*o\s*g|e\s*x\s*p|l\s*i\s*m|m\s*a\s*x|m\s*i\s*n|l\s*n|l\s*g)(?![A-Za-z])/g;
  const binaryRelChars = new Set(["=", "≈", "≃", "≅", "≠", "≤", "≥", "≡", "∝", "≜", "≐", "≪", "≫", "→", "←", "↔", "⇒", "⇐", "⇔", "⇌", "⇄", "↦"]);

  function preNormalizeMathLatex(raw) {
    return String(raw || "").replace(spacedFuncRE, m => "\\" + m.replace(/\s+/g, ""));
  }

  function endsWithOperand(htmlOut) {
    const plainTail = htmlOut.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    if (!plainTail) return false;
    const last = plainTail.at(-1);
    return !("([{|/+-−±∓×·∙=≈≃≅≠≤≥≡∝≜≐≪≫→←↔⇒⇐⇔⇌⇄↦<>\u2009 ".includes(last));
  }

  function appendRelation(out, sym, inScript) {
    if (inScript) return out + escapeHTML(sym);
    const trimmed = out.replace(/[ \u2009]+$/, "");
    return (trimmed ? trimmed + " " : "") + escapeHTML(sym) + " ";
  }

  function appendBinaryOp(out, sym, inScript) {
    if (inScript || !endsWithOperand(out)) return out + (sym === "-" ? "−" : escapeHTML(sym));
    const trimmed = out.replace(/[ \u2009]+$/, "");
    return trimmed + " " + (sym === "-" ? "−" : escapeHTML(sym)) + " ";
  }

  function renderLatexExpr(expr, opts = {}) {
    const inText = !!opts.inText;
    const inScript = !!opts.inScript;
    let s = String(expr || "");
    if (inText) {
      const hadLead = /^\s/.test(s), hadTrail = /\s$/.test(s);
      let t = s.trim().replace(/(?<![A-Za-z])([A-Za-z])(?:\s+([A-Za-z]))+(?![A-Za-z])/g, m => m.replace(/\s+/g, ""));
      if (/^(?:and|or|for|with|where|if|as|at|in|of|to)$/i.test(t) || hadLead || hadTrail) {
        t = (hadLead || /^(?:and|or|for|with|where|if)$/i.test(t) ? " " : "") + t +
          (hadTrail || /^(?:and|or|for|with|where|if)$/i.test(t) ? " " : "");
      }
      return renderLatexTokens(t, { inText: true, inScript });
    }
    return renderLatexTokens(preNormalizeMathLatex(s.trim()), { inText: false, inScript });
  }

  function renderLatexTokens(s, opts = {}) {
    const inText = !!opts.inText;
    const inScript = !!opts.inScript;
    let out = "", i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
        if (inText) {
          if (!out.endsWith(" ")) out += " ";
        }
        i++;
        continue;
      }
      if (ch === "\\") {
        if (i + 1 < s.length && "{}\\%$&#_".includes(s[i + 1])) {
          out += escapeHTML(s[i + 1]);
          i += 2;
          continue;
        }
        if (i + 1 < s.length && s[i + 1] === "|") {
          out += "‖";
          i += 2;
          continue;
        }
        if (i + 1 < s.length && ",;: ".includes(s[i + 1])) {
          if (!out.endsWith(" ")) out += " ";
          i += 2;
          continue;
        }
        if (i + 1 < s.length && s[i + 1] === "!") {
          i += 2;
          continue;
        }
        const envM = s.slice(i).match(/^\\begin\{(cases|pmatrix|bmatrix|vmatrix|Vmatrix|matrix|aligned|array|split)\}/);
        if (envM) {
          const envName = envM[1];
          const endTag = `\\end{${envName}}`;
          const endIdx = s.indexOf(endTag, i + envM[0].length);
          if (endIdx >= 0) {
            let inner = s.slice(i + envM[0].length, endIdx).trim();
            if (envName === "array" && inner.startsWith("{")) {
              const [, nextPos] = extractBrace(inner, 0);
              inner = inner.slice(nextPos).trim();
            }
            const rowsHtml = inner.split(/\\\\/).map(row => {
              const cells = row.split("&").map(c => `<span class="m-cell">${renderLatexExpr(c)}</span>`).join("");
              return `<span class="m-row">${cells}</span>`;
            }).join("");
            const tbl = `<span class="m-matrix">${rowsHtml}</span>`;
            if (envName === "cases") out += `<span class="m-cases"><span class="m-brace">{</span>${tbl}</span>`;
            else if (envName === "pmatrix") out += `(${tbl})`;
            else if (envName === "bmatrix") out += `[${tbl}]`;
            else if (envName === "vmatrix") out += `|${tbl}|`;
            else if (envName === "Vmatrix") out += `‖${tbl}‖`;
            else out += tbl;
            i = endIdx + endTag.length;
            continue;
          }
        }
        const m = s.slice(i).match(/^\\([a-zA-Z]+)\s*/);
        if (m) {
          const cmd = m[1];
          let j = i + m[0].length;
          if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac" || cmd === "cfrac") {
            const dupM = s.slice(j).match(/^\\(?:c|d|t)?frac(?![a-zA-Z])\s*/);
            if (dupM) j += dupM[0].length;
            const [num, j1] = readArg(s, j);
            const [den, j2] = readArg(s, j1);
            out += `<span class="m-frac"><span class="m-num">${renderLatexExpr(num)}</span><span class="m-den">${renderLatexExpr(den)}</span></span>`;
            i = j2;
            continue;
          }
          if (cmd === "sqrt") {
            let deg = "";
            if (s[j] === "[") {
              const endB = s.indexOf("]", j);
              if (endB > j) {
                deg = `<sup>${renderLatexExpr(s.slice(j + 1, endB), { inScript: true })}</sup>`;
                j = endB + 1;
              }
            }
            const [inner, j1] = readArg(s, j);
            out += `<span class="m-sqrt">${deg}√<span class="m-rad">${renderLatexExpr(inner)}</span></span>`;
            i = j1;
            continue;
          }
          if (["overline", "underline", "bar", "vec", "overrightarrow", "overleftarrow", "hat", "widehat", "tilde", "widetilde", "dot", "ddot"].includes(cmd)) {
            const [inner, j1] = readArg(s, j);
            if (cmd === "overline" || cmd === "bar") {
              out += `<span class="m-over">${renderLatexExpr(inner)}</span>`;
            } else if (cmd === "underline") {
              out += `<span class="m-under">${renderLatexExpr(inner)}</span>`;
            } else {
              const acc = {
                vec: "\u20d7", overrightarrow: "\u20d7", overleftarrow: "\u20d6",
                hat: "\u0302", widehat: "\u0302", tilde: "\u0303", widetilde: "\u0303",
                dot: "\u0307", ddot: "\u0308"
              }[cmd];
              out += `${renderLatexExpr(inner)}${acc}`;
            }
            i = j1;
            continue;
          }
          if (cmd === "stackrel" || cmd === "overset" || cmd === "underset") {
            const [first, j1] = readArg(s, j);
            const [second, j2] = readArg(s, j1);
            if (cmd === "underset") {
              out += `<span class="m-bigop"><span>${renderLatexExpr(second)}</span><span class="m-lim">${renderLatexExpr(first, { inScript: true })}</span></span>`;
            } else {
              out += `<span class="m-bigop"><span class="m-lim">${renderLatexExpr(first, { inScript: true })}</span><span>${renderLatexExpr(second)}</span></span>`;
            }
            i = j2;
            continue;
          }
          if (["displaystyle", "textstyle", "scriptstyle", "scriptscriptstyle", "limits", "nolimits", "relax", "allowbreak", "noindent",
              "tiny", "scriptsize", "footnotesize", "small", "normalsize", "large", "Large", "LARGE", "huge", "Huge"].includes(cmd)) {
            i = j;
            continue;
          }
          if (["phantom", "hphantom", "vphantom", "hspace", "vspace"].includes(cmd)) {
            if (s[j] === "*") j++;
            const [, j1] = readArg(s, j);
            i = j1;
            continue;
          }
          if (cmd === "kern" || cmd === "mkern" || cmd === "mskip") {
            const dimM = s.slice(j).match(/^[+-]?\d*(?:\.\d+)?\s*(?:pt|em|ex|mu|mm|cm|in|bp|pc|dd|cc|sp)?\s*/i);
            i = j + (dimM ? dimM[0].length : 0);
            continue;
          }
          if (["mathrm", "text", "textrm", "textsf", "texttt", "textbf", "textit", "mathbf", "boldsymbol", "bm", "mathit", "mathsf", "mathtt", "mathfrak", "mathscr", "mathcal", "mathbb", "operatorname"].includes(cmd)) {
            let argPos = j;
            while (argPos < s.length && /\s/.test(s[argPos])) argPos++;
            if (s[argPos] === "_" || s[argPos] === "^") {
              i = argPos;
              continue;
            }
            const [inner, j1] = readArg(s, argPos);
            const isProse = cmd === "text" || cmd === "textrm" || cmd === "textsf" || cmd === "texttt" || cmd === "textbf" || cmd === "textit";
            const cls = (cmd === "textbf" || cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm") ? "m-bold"
              : (cmd === "mathcal" || cmd === "mathbb" || cmd === "mathscr" || cmd === "mathfrak") ? "m-cal"
              : (cmd === "mathit" || cmd === "textit") ? "m-it" : "m-rm";
            const leadSp = isProse && /^\s/.test(inner) && !out.endsWith(" ") ? " " : "";
            const trailSp = isProse && /\s$/.test(inner) ? " " : "";
            const rendered = renderLatexExpr(inner, { inText: isProse, inScript });
            out += `${leadSp}<span class="${cls}">${rendered}</span>${trailSp}`;
            if (cmd === "operatorname" && j1 < s.length && /^[A-Za-z0-9\\]/.test(s[j1]) && !/^\\(?:left|right|big|Big|bigg|Bigg)\b/.test(s.slice(j1))) {
              out += "\u2009";
            }
            i = j1;
            continue;
          }
          if (["bf", "it", "rm", "sf", "tt", "cal"].includes(cmd)) {
            const cls = cmd === "bf" ? "m-bold" : cmd === "cal" ? "m-cal" : cmd === "it" ? "m-it" : "m-rm";
            if (s[j] === "{") {
              const [inner, j1] = extractBrace(s, j);
              out += `<span class="${cls}">${renderLatexExpr(inner, { inScript })}</span>`;
              i = j1;
              continue;
            }
            const runM = s.slice(j).match(/^[A-Za-z]+(?:\s+[A-Za-z]+)*/);
            if (runM) {
              out += `<span class="${cls}">${escapeHTML(runM[0].replace(/\s+/g, ""))}</span>`;
              i = j + runM[0].length;
              continue;
            }
            const [inner, j1] = readArg(s, j);
            out += `<span class="${cls}">${renderLatexExpr(inner, { inScript })}</span>`;
            i = j1;
            continue;
          }
          if (/^(?:big|Big|bigg|Bigg)[lrm]?$/.test(cmd)) {
            const [delim, j1] = readDelimiter(s, j);
            if (delim) {
              const szCls = cmd.startsWith("Bigg") ? "m-delim-xl"
                : cmd.startsWith("bigg") ? "m-delim-lg"
                : cmd.startsWith("Big") ? "m-delim-md" : "m-delim-sm";
              out += `<span class="${szCls}">${escapeHTML(delim)}</span>`;
            }
            i = j1;
            continue;
          }
          if (cmd === "left") {
            const [dOpen, kStart] = readDelimiter(s, j);
            let k = kStart;
            let depth = 1, endPos = -1, dClose = "", innerEnd = k;
            while (k < s.length) {
              if (s.startsWith("\\left", k) && !/[a-zA-Z]/.test(s[k + 5] || "")) { depth++; k += 5; continue; }
              if (s.startsWith("\\right", k) && !/[a-zA-Z]/.test(s[k + 6] || "")) {
                depth--;
                if (depth === 0) {
                  innerEnd = k;
                  const [dc, rEnd] = readDelimiter(s, k + 6);
                  dClose = dc;
                  endPos = rEnd;
                  break;
                }
                k += 6;
                continue;
              }
              k++;
            }
            if (endPos > 0) {
              const inner = s.slice(kStart, innerEnd);
              const renderedInner = renderLatexExpr(inner, { inScript });
              if (/\\(?:frac|dfrac|tfrac|cfrac|sqrt|sum|int|oint|prod)/.test(inner)) {
                const delimNode = d => !d ? "" : d === "|" ? `<span class="m-bar"></span>` : d === "‖" ? `<span class="m-dbar"></span>` : `<span class="m-delim">${escapeHTML(d)}</span>`;
                out += `<span class="m-delim-group">${delimNode(dOpen)}<span class="m-inner">${renderedInner}</span>${delimNode(dClose)}</span>`;
              } else {
                out += `${escapeHTML(dOpen)}${renderedInner}${escapeHTML(dClose)}`;
              }
              i = endPos;
              continue;
            }
            i = kStart;
            continue;
          }
          if (cmd === "right") {
            const [, j1] = readDelimiter(s, j);
            i = j1;
            continue;
          }
          if (cmd === "sum" || cmd === "int" || cmd === "iint" || cmd === "iiint" || cmd === "oint" || cmd === "prod") {
            const sym = latexSymbols[cmd];
            let subPart = "", supPart = "", k = j;
            for (let pass = 0; pass < 3; pass++) {
              while (k < s.length && /\s/.test(s[k])) k++;
              const limM = s.slice(k).match(/^\\(?:limits|nolimits)(?![a-zA-Z])\s*/);
              if (limM) { k += limM[0].length; continue; }
              if (s[k] === "_") {
                const [val, nk] = readArg(s, k + 1);
                subPart = renderLatexExpr(val, { inScript: true });
                k = nk;
              } else if (s[k] === "^") {
                const [val, nk] = readArg(s, k + 1);
                supPart = renderLatexExpr(val, { inScript: true });
                k = nk;
              }
            }
            if (subPart || supPart) {
              out += `<span class="m-bigop">${supPart ? `<span class="m-lim">${supPart}</span>` : ""}` +
                `<span class="m-bigsym">${sym}</span>${subPart ? `<span class="m-lim">${subPart}</span>` : ""}</span>`;
              i = k;
              continue;
            }
          }
          const sym = Object.hasOwn(latexSymbols, cmd) ? latexSymbols[cmd] : cmd;
          if (!inText && binaryRelChars.has(sym)) {
            out = appendRelation(out, sym, inScript);
          } else if (!inText && (sym === "±" || sym === "∓" || sym === "×")) {
            out = appendBinaryOp(out, sym, inScript);
          } else if (!inText && mathFuncNames.has(cmd)) {
            if (endsWithOperand(out) && !/[(\[{]$/.test(out)) out += "\u2009";
            out += escapeHTML(sym);
            let look = j;
            while (look < s.length && /\s/.test(s[look])) look++;
            if (look < s.length && !"_^( [{|/.,;:!".includes(s[look]) &&
                !/^\\(?:left|right|big|Big|bigg|Bigg)\b/.test(s.slice(look))) {
              out += "\u2009";
            }
          } else {
            out += escapeHTML(sym);
          }
          i = j;
          continue;
        }
      }
      if (!inText && (ch === "_" || ch === "^")) {
        const tag = ch === "_" ? "sub" : "sup";
        const [inner, j1] = readArg(s, i + 1);
        const cleanInner = inner.replace(/[{}]/g, "").trim();
        if (tag === "sup" && (cleanInner === "\\circ" || cleanInner === "\\degree")) {
          out += "°";
        } else if (tag === "sup" && /^(?:\\prime|'|′|\s)+$/.test(cleanInner) && /\\prime|'|′/.test(cleanInner)) {
          const n = (cleanInner.match(/\\prime|'|′/g) || []).length;
          out += n === 2 ? "″" : n === 3 ? "‴" : "′".repeat(n);
        } else {
          out += `<${tag}>${renderLatexExpr(inner, { inScript: true })}</${tag}>`;
        }
        i = j1;
        continue;
      }
      if (ch === "{") {
        const [grp, nextPos] = extractBrace(s, i);
        const sw = grp.trim().match(/^\\(bf|it|rm|sf|tt|cal)(?![a-zA-Z])\s*([\s\S]*)$/);
        if (sw) {
          const cls = sw[1] === "bf" ? "m-bold" : sw[1] === "cal" ? "m-cal" : sw[1] === "it" ? "m-it" : "m-rm";
          out += `<span class="${cls}">${renderLatexExpr(sw[2], { inText, inScript })}</span>`;
        } else {
          out += renderLatexExpr(grp, { inText, inScript });
        }
        i = nextPos;
        continue;
      }
      if (ch === "}") { i++; continue; }
      if (!inText && (ch === "'" || ch === "′")) {
        let pCount = 0;
        while (i < s.length && (s[i] === "'" || s[i] === "′")) { pCount++; i++; }
        out += pCount === 2 ? "″" : pCount === 3 ? "‴" : "′".repeat(pCount);
        continue;
      }
      if (!inText && binaryRelChars.has(ch)) {
        out = appendRelation(out, ch, inScript);
        i++;
        continue;
      }
      if (!inText && (ch === "+" || ch === "-" || ch === "−")) {
        out = appendBinaryOp(out, ch === "−" ? "-" : ch, inScript);
        i++;
        continue;
      }
      if (!inText && !inScript && ch === ",") {
        let look = i + 1;
        while (look < s.length && /\s/.test(s[look])) look++;
        out += (look < s.length && !")}],.;:".includes(s[look])) ? ", " : ",";
        i++;
        continue;
      }
      out += escapeHTML(ch);
      i++;
    }
    return out.replace(/ {2,}/g, " ").trim();
  }

  function renderEquationHTML(latex, eqNumber = "", stackedLatex = null) {
    if (Array.isArray(stackedLatex) && stackedLatex.length >= 2) {
      const rows = stackedLatex.map(item =>
        `<div class="eq-box"><span class="eq-body">${renderLatexExpr(stripDelimiters(item.latex))}</span>` +
        `${item.number ? `<span class="eq-num">${escapeHTML(item.number)}</span>` : ""}</div>`).join("");
      return `<div class="eq-stack">${rows}</div>`;
    }
    const clean = stripDelimiters(latex);
    return `<div class="eq-box"><span class="eq-body">${renderLatexExpr(clean)}</span>` +
      `${eqNumber ? `<span class="eq-num">${escapeHTML(eqNumber)}</span>` : ""}</div>`;
  }

  function stripDelimiters(latex) {
    let s = String(latex ?? "").trim();
    if ((s.startsWith("$$") && s.endsWith("$$")) || (s.startsWith("\\[") && s.endsWith("\\]"))) {
      s = s.slice(2, -2).trim();
    } else if ((s.startsWith("$") && s.endsWith("$")) || (s.startsWith("\\(") && s.endsWith("\\)"))) {
      s = s.slice(1, -1).trim();
    }
    return s;
  }

  const supportedCommands = new Set([
    ...Object.keys(latexSymbols),
    "begin", "end", "left", "right",
    "big", "Big", "bigg", "Bigg", "bigl", "bigr", "bigm", "Bigl", "Bigr", "Bigm", "biggl", "biggr", "biggm", "Biggl", "Biggr", "Biggm",
    "frac", "dfrac", "tfrac", "cfrac", "sqrt",
    "overline", "underline", "bar", "vec", "overrightarrow", "overleftarrow", "hat", "widehat", "tilde", "widetilde", "dot", "ddot",
    "stackrel", "overset", "underset",
    "displaystyle", "textstyle", "scriptstyle", "scriptscriptstyle", "limits", "nolimits", "relax", "allowbreak", "noindent",
    "tiny", "scriptsize", "footnotesize", "small", "normalsize", "large", "Large", "LARGE", "huge", "Huge",
    "phantom", "hphantom", "vphantom", "hspace", "vspace", "kern", "mkern", "mskip",
    "mathrm", "text", "textrm", "textsf", "texttt", "textbf", "textit", "mathbf", "boldsymbol", "bm", "mathit", "mathsf", "mathtt",
    "mathfrak", "mathscr", "mathcal", "mathbb", "operatorname", "bf", "it", "rm", "sf", "tt", "cal"
  ]);

  function validateLatex(latex) {
    const s = stripDelimiters(latex);
    if (!s || s.length > 1200) return null;
    if (/\bobject\s+Object\b|\b(?:undefined|NaN)\b|\\sqrt\s*\[\s*\[/i.test(s)) return null;
    // OCR sometimes emits an unescaped command inside another word,
    // or copies the sentence introducing a display into the expression.
    const letters=s.replace(/\\[a-zA-Z]+/g," ").replace(/[\s{}]/g,"");
    if (/(?:primeprime|bigos|pipi|asfollows|following(?:eq|formula)|equation\(?eq|[o0]ocδ|ccosδ)/i.test(letters) ||
        /(?<!\\)prime(?:\b|prime)|[,\x60]\x60/.test(s)) return null;
    // A dropped backslash often joins a macro directly to the variable.
    if (/(?<!\\)(?:mathrm|operatorname|mathcal|mathbb|boldsymbol|textrm)/u.test(s)) return null;
    if (/<\s*(?:script|style|div|span|iframe|svg|img)\b/i.test(s)) return null;
    if (/[\uFFFD\uE000-\uF8FF]|\(cid:\d+\)/i.test(s)) return null;
    if (/\b(?:unable to|cannot|sorry|i cannot|error recognizing)\b/i.test(s)) return null;
    if (/(?<!\\)\\$/.test(s)) return null;
    if (/(?<!&)(?:==|=\s+=)(?!=)/.test(s)) return null;
    if (/^\s*(?:=|≈|≃|∝|\\(?:approx|simeq|propto|equiv)\b)/.test(s)) return null;
    if (/\(\s*(?:\\(?:prime|['′″,;:! ])?|['′″\s])*\s*\)\s*\^/.test(s)) return null;
    if (/\*+\s*o\s*o\b|\\dot\\\s*=|,\s*\\dot\b|\\bullet\s*\\bullet|\b22\s*\\pi\s*\\pi\b|\\mu\s*\\mu_|\bh\s+h\s*\\mu|\\sigma\s*\\sigma_0/i.test(s)) return null;
    for (const cm of s.replace(/\\\\/g," ").matchAll(/\\([a-zA-Z]+)/g)) {
      if (!supportedCommands.has(cm[1])) return null;
    }
    if (/(?<!\\)(?:mathit|mathbf|mathsf|mathtt|scriptsize|footnotesize|scriptstyle|scriptscriptstyle)/.test(s)) return null;
    if (/(?<![\\A-Za-z])(?:varepsilon|vartheta|varphi|infty|propto|triangleq|rightleftharpoons|mathrm|mathcal|mathbb|operatorname|displaystyle|textstyle|textbf|textit|textrm|left|right)(?![A-Za-z])/.test(s)) return null;
    if (/\\\s+(?:mathrm|mathit|mathbf|mathsf|mathtt|mathcal|mathbb|operatorname|text|scriptsize|footnotesize|tiny|small|large|left|right|frac|dfrac|tfrac|cfrac|sqrt|alpha|beta|gamma|delta|epsilon|varepsilon|eta|theta|lambda|mu|nu|pi|rho|sigma|tau|phi|varphi|omega|langle|rangle|vert|Vert)\b/.test(s)) return null;
    const noEnv = s.replace(/\\begin\{(cases|pmatrix|bmatrix|vmatrix|Vmatrix|matrix|aligned|array|split)\}[\s\S]*?\\end\{\1\}/g, "");
    if (/\\\\/.test(noEnv)) return null;
    if (/\{\{\}\}|\\(?:left|right)\s*\\?\{\s*\}|\{\s*(?:sf|bf|rm|it|tt|cal)\s+[A-Za-z]/.test(s)) return null;
    if (/\\[a-zA-Z]+\\_|\b[A-Za-z]\\_[A-Za-z0-9]/.test(s)) return null;
    if ((s.match(/\\left(?![a-zA-Z])/g) || []).length !== (s.match(/\\right(?![a-zA-Z])/g) || []).length) return null;
    if (/\\(?:sqrt|(?:c|d|t)?frac)\s*\{(?:[^{}]|\{[^{}]*\})*[+\-−*/=]\s*\}/.test(s) ||
        /(?<!\^\{\d*)(?<!\^\{)[+\-−*/=]\s*\}\s*(?:\\[a-zA-Z]+|[A-Za-z0-9(])/.test(s)) return null;
    if (/\\(?:c|d|t)?frac\s*\{\s*\\h?phantom\{[^{}]*\}\s*\}/.test(s)) return null;
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "\\" && (s[i + 1] === "{" || s[i + 1] === "}")) { i++; continue; }
      if (s[i] === "{") depth++;
      else if (s[i] === "}") {
        depth--;
        if (depth < 0) return null;
      }
    }
    if (depth !== 0) return null;
    // Check balanced () and [] outside \left...\right one-sided delimiters
    const stripped = s
      .replace(/\\(?:left|right)\s*(?:\\[a-zA-Z]+|\\.|.)/g, m => {
        const tail = m.replace(/^\\(?:left|right)\s*/, "");
        return tail === "(" || tail === ")" || tail === "[" || tail === "]" ? tail : "";
      });
    const hasLeftDot = /\\left\s*\./.test(s), hasRightDot = /\\right\s*\./.test(s);
    if (!hasLeftDot && !hasRightDot) {
      let pDepth = 0, bDepth = 0;
      for (let i = 0; i < stripped.length; i++) {
        if (stripped[i] === "\\") { i++; continue; }
        if (stripped[i] === "(") pDepth++;
        else if (stripped[i] === ")") { pDepth--; if (pDepth < 0 && !/\\in\b/.test(s)) return null; }
        else if (stripped[i] === "[") bDepth++;
        else if (stripped[i] === "]") { bDepth--; if (bDepth < 0 && !/\\in\b/.test(s)) return null; }
      }
      if (pDepth !== 0 || bDepth !== 0) {
        if (!(/\\in\b/.test(s) && pDepth + bDepth === 0)) return null;
      }
    }
    if (s.replace(/\s+/g, "").length < 2) return null;
    if (!/[A-Za-z0-9α-ωΑ-Ω=≈≃≠≤≥+\-*/^_\\]/.test(s)) return null;
    return s;
  }

  // Two local parsers can read the same equation. Keep the explicit
  // typeface of upright labels and function names when both trees agree
  // character-for-character. Never use a style preference to change a
  // subscript, operator, fraction or radical boundary.
  function displaySource(form, imprint) {
    const printed=validateLatex(imprint);
    const alternate=form?.math && validateLatex(form.latex);
    if (!alternate && !printed) return null;
    let value=alternate || printed;
    if (printed && alternate && printed!==alternate) {
      const symbols=s=>s.replace(/\\(?:mathrm|operatorname)\{([a-zA-Z]{2,})\}/g,"$1")
        .replace(/\\(?:left|right)(?=\|)/g,"");
      if (symbols(printed)===symbols(alternate) &&
          /\\(?:mathrm|operatorname)\{/.test(printed) &&
          !/\\(?:mathrm|operatorname)\{/.test(alternate)) value=printed;
    }
    // Two literal bars in a single expression delimit a fraction. Use
    // scalable fences only with a common brace depth on both sides.
    const pair=value.match(/^([^|]*)\|(\\frac\{[^|]*)\|([^|]*)$/);
    if(pair && !/\\(?:left|right|big|Big|begin|end)\b/.test(value) && !pair[1].endsWith("\\")){
      let level=0;
      for(const c of pair[2]){
        if(c==="{")level++;
        if(c==="}" && --level<0)break;
      }
      if(level===0)value=pair[1]+"\\left|"+pair[2]+"\\right|"+pair[3];
    }
    return value;
  }

  function reconcileWithNative(latex, eq) {
    if (typeof latex!=="string") return null;
    // Repair a style command with no operand only when the native base
    // is actually printed at the start of the equation.
    const broken=latex.match(/^\s*([A-Za-z])(?:mathrm|mathit|mathbf)(?=[_^])/);
    if(broken && eq?.lines?.length) {
      const boxes=eq.lines.flatMap(l=>l.glyphBoxes||[]).sort((a,b)=>a[1]-b[1]);
      const initial=boxes[0]?.[0]||eq.lines[0]?.text?.trim()?.[0];
      if(initial===broken[1])latex=broken[1]+latex.slice(broken[0].length);
    }
    let s = validateLatex(latex);
    if (!s) return null;
    if (!eq?.lines?.length) return s;
    const nativeHtml = eq.lines.map(l => l.text || "").join(" ");
    const nativePlain = eq.lines.map(l => typeof FulltextText?.plain === "function"
      ? FulltextText.plain(l.text || "") : String(l.text || "").replace(/<[^>]+>/g, "")).join(" ");
    if (/PO(?:<sub>)?4(?:<\/sub>)?\s*(?:<sup>)?3[−-]/u.test(nativeHtml)) {
      s = s.replace(/(PO\s*_?\s*\{?4\}?\s*\^\s*\{?\s*3)\+/g, "$1-");
    }
    if (/(?:M\s*)?O(?:<sub>)?2(?:<\/sub>)?/u.test(nativeHtml) && !/(?:M\s*)?0(?:<sub>)?2(?:<\/sub>)?/u.test(nativeHtml)) {
      s = s.replace(/([PM]\s*(?:_\s*\{?\s*)?)0(\s*_?\s*\{?\s*2\s*\}?)/g, "$1O$2")
        .replace(/(M\s*\/\s*M\s*)0(\s*_?\s*\{?\s*2\s*\}?)/g, "$1O$2");
    }
    if (/H(?:<sub>)?2(?:<\/sub>)?\s*,\s*oxidation/iu.test(nativeHtml) && !/H(?:<sub>)?1/iu.test(nativeHtml)) {
      s = s.replace(/(H\s*_?\s*\{?\s*)1(\s*\}?\s*,\s*o\s*x\s*i\s*d)/gi, "$12$2");
    }
    if (/%/.test(nativePlain) && !/%/.test(s)) return null;
    if (/=/.test(nativePlain) &&
        !/[=≈≃≅≠≤≥≡∝→←↔⇌⇄≜]|\\(?:approx|simeq|equiv|neq|ne|leq|le|geq|ge|propto|to|rightarrow|longrightarrow|leftrightarrow|rightleftharpoons|triangleq)\b/.test(s)) {
      return null;
    }
    const nativeCore = nativePlain.replace(/[\s\u0300-\u036f\u00af\u203e¯⎛⎝⎞⎠⎡⎣⎤⎦∣⃒()[\]{}.,;:]/gu, "");
    const candPlain = renderLatexExpr(s).replace(/<[^>]+>/g, "").replace(/&[a-z]+;|&#\d+;/gi, "x");
    const candCore = candPlain.replace(/[\s()[\]{}.,;:]/gu, "");
    if (nativeCore.length >= 8 && candCore.length < nativeCore.length * 0.48) return null;
    // Reject if a standalone native physics variable (e.g. f in πfc^{-1} / 2πfd/c) disappeared completely
    const nativeVarsSrc = nativeHtml
      .replace(/<su[bp]>[^<]*<\/su[bp]>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\b(?:arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|lg|ln|exp|lim|max|min|det|abs)\b/gi, " ");
    const candLower = candPlain.toLowerCase();
    for (const m of nativeVarsSrc.matchAll(/\b(fc|fd|nc|fm|dm)\b|(?<![A-Za-z])([b-df-hj-np-zB-DF-HJ-NP-Z])(?![A-Za-z])/g)) {
      const letters = m[1] || m[2];
      for (const ch of letters) {
        if (!candLower.includes(ch.toLowerCase())) return null;
      }
    }
    if (!consistentGlyphs(eq, candPlain, s)) return null;
    return validateLatex(s);
  }

  // A syntactically valid expression can still have a wrong sign, index
  // or variable. Compare the *rendered* tokens, so a renderer dropping a
  // macro also fails the check. The sorting is only for multi-row groups:
  // the PDF text order in a fraction is often unrelated to reading order.
  function consistentGlyphs(eq, rendered, tex) {
    const lines=eq.lines.filter(l=>!l.ocr && l.glyphBoxes?.length);
    if(!lines.length || lines.length!==eq.lines.length)return true;
    const source=lines.map(l=>FulltextText.plain(l.text)).join("");
    const atoms=s=>s.normalize("NFKC").replace(/[\s\u0305¯]/gu,"")
      .replace(/[‘’']/g,"′").replace(/["“”]/g,"′′").replace(/−/g,"-")
      .replace(/[∣⃒]/g,"|").replace(/∕/g,"/").replace(/[ϵ]/g,"ε")
      .replace(/[⋅∙]/g,"·").replace(/[.,;:]+$/,"");
    const a=atoms(source), b=atoms(rendered.replace(/&lt;/g,"<").replace(/&gt;/g,">"));
    if(/\\(?:mathbf|bf|boldsymbol)\b/.test(tex) && !lines.some(l=>l.bold))return false;
    // Some subset fonts silently omit minus signs. A native reconstruction
    // that disagrees with the recognized signs must not win by default.
    if(eq.ppLatex && String(eq.ppLatex).replace(/\\(?:long)?(?:left|right)arrow/g,"")
        .match(/[−-]/g)?.length > (b.match(/-/g)||[]).length)return false;
    if (!a || /[\uFFFD\uE000-\uF8FF]/.test(a))return false;
    const signature=s=>Array.from(s).sort().join("");
    if (signature(a)!==signature(b))return false;
    if (lines.length===1 && a!==b)return false;
    // Counting primes alone cannot distinguish ε′μ″ from ε″μ′. Match
    // the base of each, and require explicit scripts to survive.
    const primes=s=>(s.match(/[A-Za-zα-ωΑ-Ω]′+/gu)||[]).sort().join("");
    if(primes(a)!==primes(b))return false;
    const scripts=html=>Array.from(html.matchAll(/<(sub|sup)\b[^>]*>(.*?)<\/\1>/gi),
      m=>m[1]+":"+atoms(m[2].replace(/<[^>]+>/g,""))).sort().join(";");
    const tags=scripts(lines.map(l=>l.text).join(""));
    if (tags && tags!==scripts(renderLatexExpr(tex)))return false;
    return true;
  }

  function partialDisplay(eq,layout) {
    if (eq.form) return false;
    const [l,t,r,b]=eq.fullRect, em=eq.size||9;
    const [x,y,X,Y]=eq.eraseRect;
    if(x>l+.25 || y>t+.25 || X<r-.25 || Y<b-.25)return true;
    const rows=eq.lines.filter(v=>v.glyphBoxes?.length && !v.ocr);
    if(!rows.length)return false;
    // Don't redraw one fragment of a chemical reaction, or a display
    // that is actually part of the text row to its left or right.
    const inline=(layout.blocks||[]).some(block=>block.lines?.some(line=>{
      const q=line.rect;
      return q && Math.min(q[3],b)-Math.max(q[1],t)>em*.35 &&
        Math.max(q[0]-r,l-q[2])<em*1.5;
    }));
    if(inline)return true;
    const src=rows.map(v=>FulltextText.plain(v.text)).join("").trim();
    if(/['’′]\d|[\u030b\u030f]/.test(src))return true;
    if(rows.some(v=>/<sub>[^<]*[A-Z][a-z]?\d+[^<]*\([sgl]\)[^<]*<\/sub>/.test(v.text)))return true;
    // A large internal gap in an otherwise compact line commonly holds a
    // sign from a font with an incomplete Unicode map. Vertical absolute
    // value bars can be paths, too, and therefore missing from the text.
    if(rows.some(v=>v.glyphBoxes.some((g,i,gs)=>i && g[1]-gs[i-1][3]>.8*(v.size||em))))return true;
    if(/\blog\s*\([^()]*[-−][^()]*\)\s*\/\s*\(/i.test(src) && !/[|∣]/.test(src))return true;
    if(/^(?:[=+]|[₀-₉0-9]?\s*Γ\s*dB\b)/.test(src) || !/[=≈≃≠≤≥≡∝→←↔⇌⇄≜]/u.test(src) &&
        !rows.some(row=>row.ruleRects?.length))return true;
    // A one-dimensional fallback cannot assign scopes to a root, a
    // two-dimensional sum, overlapping indices or extensible delimiters.
    if(/[√∑∫⎛-⎭\u0305⃒]/u.test(src) || rows.length>5 ||
        rows.some(v=>/<\/su[bp]>\s*<su[bp]>/i.test(v.text)))return true;
    if(rows.length>1 && !rows.some(v=>v.ruleRects?.length))return true;
    return false;
  }

  const unionRects = rects => [
    Math.min(...rects.map(r => r[0])),
    Math.min(...rects.map(r => r[1])),
    Math.max(...rects.map(r => r[2])),
    Math.max(...rects.map(r => r[3]))
  ];

  function overlapArea(a, b) {
    const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
    const x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
    return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0;
  }

  function clampEraseRect(rect, obstacles, width, height) {
    let [l, t, r, b] = [
      Math.max(0, rect[0] - 3),
      Math.max(0, rect[1] - 2.5),
      Math.min(width, rect[2] + 3),
      Math.min(height, rect[3] + 2.5)
    ];
    for (const obs of obstacles) {
      if (overlapArea([l, t, r, b], obs) <= 0.5) continue;
      if (obs[3] <= (rect[1] + rect[3]) / 2) t = Math.max(t, obs[3] + 0.5);
      else if (obs[1] >= (rect[1] + rect[3]) / 2) b = Math.min(b, obs[1] - 0.5);
      else if (obs[2] <= (rect[0] + rect[2]) / 2) l = Math.max(l, obs[2] + 0.5);
      else r = Math.min(r, obs[0] - 0.5);
    }
    return [l, t, r, b];
  }

  // A PDF can paint one radical as two overlapping rows, or two tightly
  // stacked numbered expressions with overlapping font boxes. Resolve
  // ownership before planning any erase rectangles. A proposed change
  // must decode every affected expression and the original printed tags.
  function resolveOverlaps(bands,layout,blocked,obstacles,forbidden,width,height) {
    if(!layout.mathInk?.print?.length || typeof FulltextPrintedMath==="undefined" ||
        !bands.length || bands.length>64)return;
    const eligible=b=>b.lines.length && !b.form && !b.bitmapRegion && b.size>0 &&
      !b.lines.some(l=>blocked.has(l) || l.ocr || l.rotation);
    const intersects=(a,b)=>overlapArea(a.fullRect,b.fullRect)>1;
    // In a stack of displays a numerator can attach to the preceding
    // expression and a tall bracket to its neighbour. Pairwise edits
    // would leave a partial formula. Use independent *positions* only,
    // never the recognizer's text. Commit a whole chain or none of it.
    const regions=[...new Map((layout.equationRegions||layout.regions||[])
      .filter(q=>q.role==="formula" && q.rect?.length===4).map(q=>[q.rect.join(),q.rect])).values()];
    function reassign(chain){
      if(chain.length<3 || chain.length>8 || !chain.every(b=>eligible(b) && b.numberRect))return;
      const edge=chain[0].numberRect[2],tags=new Set(chain.flatMap(b=>b.numberLines||[]));
      const occupied=new Set(),plans=[];
      for(const band of chain){
        const [,top,r,bottom]=band.numberRect,em=band.size;
        if(Math.abs(r-edge)>em)return;
        const candidates=regions.filter(([x,t,R,d])=>Math.abs(band.eqRect[0]-x)<em*3.5 &&
          R<=r && t<=bottom && d>=top-em*.35 && R-x>3*em && d-t<6*em);
        if(candidates.length!==1)return;
        const [rect]=candidates;
        const inside=([x,y,X,Y])=>(x+X)/2>=rect[0]-.5 && (x+X)/2<=rect[2]+.5 &&
          (y+Y)/2>=rect[1]-.5 && (y+Y)/2<=rect[3]+.5;
        const lines=layout.lines.filter(l=>!tags.has(l) && l.rect && inside(l.rect));
        if(!lines.some(l=>l.text.includes("=")) ||
            lines.some(l=>blocked.has(l) || l.ocr || l.rotation || occupied.has(l)))return;
        for(const l of lines)occupied.add(l);
        const marks=(layout.mathInk.marks||[]).map(m=>m.slice(1)).filter(inside);
        const eqRect=unionRects([rect,...lines.map(l=>l.rect),...marks]);
        if(eqRect[0]<rect[0]-em || eqRect[2]>rect[2]+em || eqRect[1]<rect[1]-em || eqRect[3]>rect[3]+em)return;
        plans.push({...band,lines,eqRect,nativeRect:eqRect,fullRect:unionRects([eqRect,band.numberRect]),fragmented:false});
      }
      // A centred folio below the last equation belongs to the footer.
      const folio=l=>/^\d{1,7}$/.test(l.text) && l.rect[1]>height*.94 &&
        Math.abs(l.rect[0]+l.rect[2]-width)<width*.045 && plans.every(q=>q.fullRect[3]<l.rect[1]);
      if(chain.some(b=>b.lines.some(l=>!occupied.has(l) && !folio(l))))return;
      const others=obstacles.concat(forbidden.map(r=>r.rect),bands.filter(b=>!chain.includes(b)).map(b=>b.fullRect));
      for(const plan of plans){
        const walls=others.concat(plans.filter(p=>p!==plan).map(p=>p.fullRect));
        if(walls.some(r=>overlapArea(r,plan.fullRect)>.25))return;
        const eraseRect=clampEraseRect(plan.fullRect,walls,width,height);
        const result=FulltextPrintedMath.project({...plan,eraseRect},layout);
        if(!result || result.extra?.length || !displaySource(null,result.latex))return;
      }
      for(const [i,band] of chain.entries())Object.assign(band,plans[i]);
    }
    if(regions.length>=3 && bands.length>=3){
      const unseen=new Set(bands);
      for(const seed of unseen){
        const chain=[seed];
        unseen.delete(seed);
        for(const a of chain)for(const b of unseen)if(intersects(a,b)){
          chain.push(b);unseen.delete(b);
        }
        if(chain.length>=3)reassign(chain);
      }
    }
    // Font ascent/descent is not visible ink. Clip only a small sliver of
    // vertical padding, never a glyph centre or a printed rule. The full
    // expression must still be independently recovered afterwards.
    function trimPadding(b,fences){
      const [x,t,X,d]=b.fullRect;
      const bounds=clampEraseRect(b.fullRect,fences,width,height);
      const y=Math.max(t,bounds[1]),Y=Math.min(d,bounds[3]);
      if(y===t && Y===d)return b;
      if(y-t>b.size*.21 || d-Y>b.size*.21 || Y-y<b.size || bounds[0]>x || bounds[2]<X)return b;
      const lost=c=>c>=t && c<=d && (c<y || c>Y);
      if([...b.lines,...(b.numberLines||[])].some(l=>l.glyphBoxes?.some(g=>lost((g[2]+g[4])/2))) ||
          layout.mathInk.rules?.some(([l,v,r])=>l<X && r>x && lost(v)))return b;
      const crop=r=>[r[0],Math.max(y,r[1]),r[2],Math.min(Y,r[3])];
      return {...b,fullRect:[x,y,X,Y],eqRect:crop(b.eqRect),nativeRect:crop(b.nativeRect||b.eqRect)};
    }
    // The left operand of a long unnumbered display may be printed
    // at the end of its introductory sentence. Read it for the formula
    // description only. Leave the paragraph and its translation intact.
    for(const a of bands){
      if(a.numberRect || !eligible(a) || a.lines.length!==1 ||
          !/^\s*=\s*√.+×\s*$/u.test(a.lines[0].text))continue;
      const i=layout.lines.indexOf(a.lines[0]),prev=layout.lines[i-1],em=a.size;
      const head=prev?.text.match(/\b(?:expressed|written|defined|given)\s+as\s+([A-Za-zα-ω])$/u);
      if(!head || !blocked.has(prev) || prev.identifier || prev.tableCell || prev.rotation ||
          prev.glyphBoxes?.at(-1)?.[0]!==head[1] || Math.abs(prev.rect[0]-a.fullRect[0])>.45*em ||
          a.fullRect[1]-prev.rect[3]<0 || a.fullRect[1]-prev.rect[3]>em)continue;
      const parts=[a.lines[0]];
      for(const l of layout.lines.slice(i+1,i+20)){
        if(!l.equation || blocked.has(l) || l.ocr || l.rotation || l.rect[0]<a.eqRect[2]-.12*em ||
            l.rect[2]>prev.rect[2]+em*.25 || Math.abs(l.rect[3]-a.eqRect[3])>em*2.2)break;
        parts.push(l);
      }
      const citation=parts.at(-1).text.match(/\.<sup>(\d{1,3})<\/sup>$/);
      if(parts.length<4 || !citation || !parts.some(l=>/^(?:ffi){3,}$/.test(l.text)) ||
          !parts.some(l=>/^[pqr√]$/.test(l.text)))continue;
      const rect=unionRects(parts.map(l=>l.rect));
      rect[1]=Math.max(rect[1],prev.rect[3]+.5);
      const walls=obstacles.concat(forbidden.map(r=>r.rect),bands.filter(b=>b!==a).map(b=>b.fullRect));
      if(walls.some(r=>overlapArea(r,rect)>.25))continue;
      const trial={...a,lines:parts,eqRect:rect,fullRect:rect,nativeRect:rect,
        leadingVariable:head[1],trailingCitation:citation[1],eraseRect:clampEraseRect(rect,walls,width,height)};
      const parsed=FulltextPrintedMath.project(trial,layout);
      if(parsed && !parsed.extra?.length && displaySource(null,parsed.latex))Object.assign(a,trial);
    }
    for(const a of bands.slice()){
      if(!bands.includes(a) || !eligible(a))continue;
      const peers=bands.filter(b=>b!==a && intersects(a,b));
      if(!peers.length && a.numberRect){
        const fences=obstacles.concat(bands.filter(b=>b!==a).map(b=>b.fullRect),forbidden.map(r=>r.rect));
        const proposed=trimPadding(a,fences);
        if(a!==proposed){
          const eraseRect=clampEraseRect(proposed.fullRect,fences,width,height);
          const result=FulltextPrintedMath.project({...proposed,eraseRect},layout);
          if(result && !result.extra?.length && displaySource(null,result.latex))Object.assign(a,proposed);
        }
      }
      if(peers.length!==1)continue;
      const b=peers[0];
      if(!eligible(b) || a.fullRect[1]>b.fullRect[1] ||
          bands.some(z=>z!==a && z!==b && intersects(b,z)))continue;
      const all=[...new Set([...a.lines,...b.lines])];
      const others=bands.filter(z=>z!==a && z!==b).map(z=>z.fullRect);
      const fences=obstacles.concat(others,forbidden.map(r=>r.rect));
      function complete(proposal,sibling) {
        if(!proposal.lines.length || fences.some(o=>overlapArea(o,proposal.fullRect)>.25))return false;
        const eraseRect=clampEraseRect(proposal.fullRect,sibling?[...fences,sibling.fullRect]:fences,width,height);
        const result=FulltextPrintedMath.project({...proposal,eraseRect},layout);
        return result && !result.extra?.length && displaySource(null,result.latex);
      }
      if(!a.numberRect || !b.numberRect){
        // The floating roof must contain a radical and no independent
        // relation. Alternatively two unnumbered guesses must share ink.
        const extra=a.numberRect?b:a, main=extra===b?a:b;
        const roof=main.numberRect && extra.lines.some(l=>l.text.includes("√")) &&
          extra.lines.some(l=>l.mathExtOnly) &&
          extra.lines.every(l=>!/[=≜≈<>≤≥⇌→]/.test(l.text.replace(/<\/?su[bp]>/g,""))) &&
          extra.fullRect[0]>=main.fullRect[0]-1 && extra.fullRect[2]<=main.fullRect[2]+1 &&
          extra.fullRect[3]<main.numberRect[1];
        const shared=!main.numberRect && a.lines.filter(l=>b.lines.includes(l)).length>=2;
        const reaction=!main.numberRect && [a,b].every(z=>z.lines.some(l=>/[−-]{2,}→/.test(l.text))) &&
          Math.abs(a.fullRect[3]-b.fullRect[3])<Math.max(a.size,b.size)*.28 &&
          all.some(l=>/(?:[<>≤≥]\s*)?\d{2,4}.*°C/.test(l.text));
        const continued=main===b && main.numberRect && all.length===2 && a.lines[0].text.trim().endsWith("=") &&
          b.lines[0].text.includes("=") && Math.abs(a.eqRect[0]-b.eqRect[0])<main.size*.5 &&
          Math.abs(a.eqRect[2]-b.numberRect[2])<main.size*.5 && a.eqRect[3]<b.numberRect[1];
        if(!roof && !shared && !reaction && !continued)continue;
        const fullRect=unionRects([a.fullRect,b.fullRect]),eqRect=unionRects([a.eqRect,b.eqRect]);
        const combined={...main,lines:all,eqRect,nativeRect:eqRect,fullRect};
        if(!complete(combined))continue;
        Object.assign(main,combined);
        bands.splice(bands.indexOf(extra),1);
        continue;
      }
      // A small bounding-box overlap between consecutive printed tags
      // may hide the start of the next fraction. Only split in the overlap
      // interval. Do not discard a line or accept a one-sided match.
      const em=Math.max(a.size,b.size),top=b.fullRect[1],bottom=a.fullRect[3];
      if(bottom-top>em*1.35 || top<a.numberRect[3] || bottom>b.numberRect[1] ||
          Math.abs(a.numberRect[2]-b.numberRect[2])>em || Math.abs(a.size-b.size)>em*.23)continue;
      // A centred numerator may have joined the previous display, while
      // the next one starts at the equals sign to the left of its rule.
      // Move a single isolated row only if both full parses then succeed.
      const tail=a.lines.filter(l=>l.rect[3]>top && l.rect[1]>a.numberRect[3] &&
        !b.lines.includes(l) && !/[=≈≜→]/.test(l.text));
      if(tail.length===1 && a.lines.length>1){
        const [x,t,r,d]=tail[0].rect,rest=a.lines.filter(l=>l!==tail[0]);
        const end=Math.max(a.numberRect[3],...rest.map(l=>l.rect[3]));
        const belongs=(l,y,R)=>l<=x+.2 && R>=r-.2 && Math.abs(l+R-x-r)<em*.32 &&
          y>d-.12*em && y<d+em*.43 && y>top && R-l>em*3 && R<=b.eqRect[2]+em*.22;
        if(end<t-em*.24 && t<top && t>top-1.4*em && b.lines.some(l=>l.text.includes("=") &&
            l.rect[2]<x && l.rect[1]<d) &&
            (layout.mathInk.marks?.some(([s,l,y,R,Y])=>s==="frac" && belongs(l,(y+Y)/2,R)) ||
             layout.mathInk.rules?.some(rule=>belongs(...rule)))) {
          const high=a.eqRect.slice(),low=unionRects([b.eqRect,tail[0].rect]);
          high[3]=end;
          const u={...a,lines:rest,eqRect:high,nativeRect:high,fullRect:unionRects([high,a.numberRect])};
          const v={...b,lines:[tail[0],...b.lines],eqRect:low,nativeRect:low,fullRect:unionRects([low,b.numberRect])};
          if(complete(u,v) && complete(v,u)){Object.assign(a,u);Object.assign(b,v);continue;}
        }
      }
      for(const ratio of [.5,.25,.75]){
        const mid=top+(bottom-top)*ratio;
        const cut=(rect,below)=>{
          const r=rect.slice();
          if(below)r[1]=Math.max(r[1],mid+.35);
          else r[3]=Math.min(r[3],mid-.35);
          return r;
        };
        const pair=[a,b].map((v,k)=>{
          const below=k===1,eqRect=cut(v.eqRect,below);
          const lines=all.filter(l=>((l.rect[1]+l.rect[3])/2>=mid)===below);
          return trimPadding({...v,lines,eqRect,nativeRect:eqRect,fullRect:cut(v.fullRect,below)},fences);
        });
        if(pair.some((v,i)=>v.lines.some(l=>!(i?b:a).lines.includes(l) && !l.mathExtOnly)) ||
            !complete(pair[0],pair[1]) || !complete(pair[1],pair[0]))continue;
        Object.assign(a,pair[0]);
        Object.assign(b,pair[1]);
        break;
      }
    }
  }

  // The final syllable of a hyphenated word may share its line with a
  // complete parenthesized definition. The prose belongs to an independent
  // text block. Project just the closed formula, including the small roof
  // fragments on later lines, only if every piece of its ink is accounted for.
  function inlineDefinitions(bands,layout,blocked,obstacles,forbidden,width,height) {
    const lines=layout.lines,ink=layout.mathInk;
    if (!ink?.roofs?.length || !lines?.length) return;
    const assigned=new Set(bands.flatMap(b=>[...b.lines,...(b.numberLines||[])]));
    const unsafe=l=>blocked.has(l) || assigned.has(l) || l.ocr || l.rotation || !l.rect;
    for(let i=1;i<lines.length;i++){
      const head=lines[i],prev=lines[i-1],g=head.glyphBoxes,em=head.size;
      if (!g?.length || unsafe(head) || !(em>0) || !prev.rect || !/[a-z]{3,}[-‐]$/.test(prev.text))continue;
      const prefix=head.text.match(/^([a-z]{2,}\s+([α-ωΑ-Ω]))\s+(\(\2\s*=.*[√\u0305].*)$/u);
      if(!prefix)continue;
      const j=g.findIndex(([c])=>c==="(");
      if(j<2 || g.slice(0,j).map(v=>v[0]).join("")!==prefix[1].replace(/\s/g,"") ||
         g[j][1]-g[j-1][3]<.18*em || !layout.blocks?.some(b=>b.rect &&
           Math.abs(b.rect[2]-g[j-1][3])<.25 && Math.abs(b.rect[3]-g[0][4])<em*.25 &&
           b.text?.trim().endsWith(prefix[1]))) continue;
      const left=g[j][1],base=g[j][4],tail=[];
      for(let k=i+1;k<Math.min(i+33,lines.length);k++){
        const l=lines[k];
        if(unsafe(l) || !l.equation || l.rect[0]<left || l.rect[1]>base+.7*em ||
            l.rect[1]<base-4*em || l.rect[3]>base+em)break;
        tail.push(l);
        if(/^\)[.,;]?$/.test(l.text.trim()))break;
      }
      const last=tail.at(-1);
      if(!last || !/^\)[.,;]?$/.test(last.text.trim()) || last.rect[2]-left<6*em)continue;
      const part={...head,text:prefix[3],glyphBoxes:g.slice(j)};
      part.rect=unionRects(part.glyphBoxes.map(g=>g.slice(1)));
      const rect=unionRects([part,...tail].map(l=>l.rect));
      // Composite radical fonts extend above their painted roof. The
      // preceding paragraph provides a hard lower bound for the top edge.
      rect[1]=Math.max(rect[1],prev.rect[3]+.5);
      if(rect[1]>=rect[3] || rect[2]>last.rect[2]+.25 || rect[0]<left-.25 ||
         !ink.roofs.some(([x,y,X])=>x>=left && X<=rect[2]+.25 && y>=rect[1] && y<base) ||
         forbidden.some(o=>o.rect && overlapArea(o.rect,rect)>.1))continue;
      const others=obstacles.concat(bands.map(b=>b.fullRect));
      if(others.some(o=>overlapArea(o,rect)>.1))continue;
      const eraseRect=clampEraseRect(rect,others,width,height);
      const band={lines:[part,...tail],number:"",numberLines:[],size:em,fullRect:rect,
        eqRect:rect,nativeRect:rect,box:eraseRect.slice(),eraseRect};
      const view=FulltextPrintedMath.project(band,{...layout,lines:lines.filter(l=>l!==head)});
      if(!view?.latex || view.extra.length || !view.latex.includes("\\sqrt"))continue;
      const latex=displaySource(null,view.latex);
      if(!latex)continue;
      band.lines[0]=head;
      band.impression=view;
      band.physicalLatex=latex;
      bands.push(band);
      band.lines.forEach(l=>assigned.add(l));
      i+=tail.length;
    }
  }

  function extractDisplayEquations(layout) {
    const width = layout?.width || 612;
    const height = layout?.height || 792;
    const lines = Array.isArray(layout?.lines) ? layout.lines : [];
    const blocks = Array.isArray(layout?.blocks) ? layout.blocks : [];
    const regions = layout?.equationRegions || layout?.regions || [];

    const blockLines = new Set(blocks.flatMap(b => b.lines || []));
    // Keep running heads, tables and references out of both the seed
    // and the expansion pass. A short byline (initials and “et al.”)
    // otherwise invalidates the entire first equation of a page.
    for (const line of lines) {
      if (line.identifier || line.tableCell) blockLines.add(line);
    }
    for (const line of layout.refLines || []) blockLines.add(line);
    const obstacles = blocks.map(b => b.rect).filter(r => Array.isArray(r) && r.length === 4);
    // A reaction at the top of a column can be labelled as a header.
    // Override only a close, single-line box below the running head, and
    // only after both the chemical grammar and the printed slots agree.
    function reactionHeader(r) {
      if(r.role!=="header" || !r.rect || !layout.mathInk?.print?.length ||
         r.rect[1]<height*.06 || r.rect[1]>height*.14 || typeof FulltextPrintedMath==="undefined")return false;
      const touched=lines.filter(l=>l.rect && overlapArea(l.rect,r.rect)>1);
      if(touched.length!==1)return false;
      const [l]=touched,rect=l.rect;
      if(!l.equation || l.ocr || blockLines.has(l) || !l.glyphBoxes?.length || !/[⇌↔→]/.test(l.text) ||
         !FulltextText.isChemicalReaction?.(l.text) || !r.rect.every((x,i)=>Math.abs(x-rect[i])<=l.size) ||
         obstacles.some(o=>overlapArea(o,rect)>.1))return false;
      const band={fullRect:rect,eqRect:rect,eraseRect:clampEraseRect(rect,obstacles,width,height),
        size:l.size,lines:[l],number:""};
      const view=FulltextPrintedMath.project(band,layout);
      return !!(view && !view.extra.length && displaySource(null,view.latex));
    }
    const forbiddenRegions = regions.filter(r =>
      /^(?:image|chart|picture|figure|table|caption|reference|header|footer|page_number)$/i.test(r?.role || "") &&
      !reactionHeader(r));
    const ppFormulas = regions.filter(r => r?.role === "formula" && typeof r.latex === "string" && r.latex.trim());

    const plain = l => typeof FulltextText?.plain === "function"
      ? FulltextText.plain(l.text || "").trim()
      : String(l.text || "").replace(/<[^>]+>/g, "").trim();

    // [123] in the references column of a data table is not a math tag.
    const eqNumRE = /^\(\d+[a-z]?\)$/i;
    const eqNums = [];
    const numUsed = new Set();

    for (const line of lines) {
      if (blockLines.has(line)) continue;
      if (eqNumRE.test(plain(line))) {
        eqNums.push({ rect: line.rect, size: line.size || 9, text: plain(line), lines: [line] });
        numUsed.add(line);
      }
    }
    // Recover split "(", "1", ")" or "( )" + "1" fragments
    function assembleClusterText(cluster) {
      if (cluster.every(l => Array.isArray(l.glyphBoxes) && l.glyphBoxes.length)) {
        const glyphs = cluster.flatMap(l => l.glyphBoxes)
          .filter(g => String(g[0] ?? "").trim())
          .sort((a, b) => ((a[1] + a[3]) - (b[1] + b[3])) / 2);
        const byGlyph = glyphs.map(g => String(g[0]).trim()).join("");
        if (eqNumRE.test(byGlyph)) return byGlyph;
      }
      const ordered = [...cluster].sort((a, b) => a.rect[0] - b.rect[0]);
      const joined = ordered.map(plain).join("").replace(/\s+/g, "");
      if (eqNumRE.test(joined)) return joined;
      if (cluster.length === 2) {
        const p0 = plain(ordered[0]).replace(/\s+/g, ""), p1 = plain(ordered[1]).replace(/\s+/g, "");
        if (p0 === "()" && /^\d+[a-z]?$/i.test(p1) &&
            ordered[1].rect[0] >= ordered[0].rect[0] && ordered[1].rect[2] <= ordered[0].rect[2]) {
          return `(${p1})`;
        }
      }
      return "";
    }
    for (const first of lines) {
      if (blockLines.has(first) || numUsed.has(first) || first.rect[0] <= width * 0.35 || first.rect[2] - first.rect[0] > (first.size || 9) * 3) continue;
      const cluster = lines.filter(l => !blockLines.has(l) && !numUsed.has(l) && l.rect[0] > width * 0.35 &&
        l.rect[2] - l.rect[0] <= (first.size || 9) * 3 && Math.abs(l.rect[1] - first.rect[1]) <= (first.size || 9) * 0.5 &&
        Math.abs(l.rect[0] - first.rect[0]) <= (first.size || 9) * 4);
      if (cluster.length >= 2 && cluster.length <= 4) {
        const joined = assembleClusterText(cluster);
        if (eqNumRE.test(joined)) {
          const ordered = [...cluster].sort((a, b) => a.rect[0] - b.rect[0]);
          ordered.forEach(l => numUsed.add(l));
          eqNums.push({ rect: unionRects(ordered.map(l => l.rect)), size: first.size || 9, text: joined, lines: ordered });
        }
      }
    }

    const bands = [];
    const consumedLines = new Set(numUsed);
    const isTwoColumn = obstacles.some(o => o[2] <= width * 0.51 && o[2] - o[0] >= width * 0.18) &&
      obstacles.some(o => o[0] >= width * 0.49 && o[2] - o[0] >= width * 0.18);
    const nonMathWords = text => (text.replace(/\b(?:arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|lg|ln|exp|lim|max|min|det|abs)\b/gi, " ")
      .match(/[A-Za-z]{3,}/g) || []).length;

    function bandInkRect(bandLines) {
      const rects = bandLines.map(l => l.rect);
      for (const l of bandLines) {
        if (!Array.isArray(l.ruleRects)) continue;
        for (const r of l.ruleRects) {
          if (!Array.isArray(r) || r.length !== 4 || r[2] <= r[0]) continue;
          if (r[1] <= l.rect[3] + 24 && r[3] >= l.rect[1] - 24 &&
              r[0] <= l.rect[2] + 16 && r[2] >= l.rect[0] - 16) {
            rects.push(r);
          }
        }
      }
      return unionRects(rects);
    }

    function expandHorizontalBox(baseBox, allObstacles, width, height) {
      const [bl, bt, br, bb] = baseBox;
      let left = Math.max(width * 0.04, bl - 60);
      let right = Math.min(width * 0.96, br + 60);
      if (isTwoColumn && br <= width * 0.51) right = Math.min(right, width * 0.495);
      if (isTwoColumn && bl >= width * 0.49) left = Math.max(left, width * 0.505);
      for (const obs of allObstacles) {
        if (obs[3] <= bt + 1 || obs[1] >= bb - 1) continue;
        if (obs[2] <= bl + 2) left = Math.max(left, obs[2] + 2);
        if (obs[0] >= br - 2) right = Math.min(right, obs[0] - 2);
      }
      return clampEraseRect([Math.min(left, bl), bt, Math.max(right, br), bb], allObstacles, width, height);
    }

    // Source 1: Numbered display equations (nearest-eqNum vertical midpoint bounds)
    const maxSpan = isTwoColumn ? width * 0.53 : width * 0.93;
    const leftNums = eqNums.filter(n => n.rect[0] < width * 0.55).sort((a, b) => (a.rect[1] + a.rect[3]) - (b.rect[1] + b.rect[3]));
    const rightNums = eqNums.filter(n => n.rect[0] >= width * 0.55).sort((a, b) => (a.rect[1] + a.rect[3]) - (b.rect[1] + b.rect[3]));
    // A following fraction may have a radical in its numerator above
    // the midpoint between the two tags. Look for the actual white gap
    // before assigning the extension glyphs to the preceding equation.
    function divide(a,b) {
      const y=(a.rect[1]+a.rect[3]+b.rect[1]+b.rect[3])*.25;
      const em=Math.max(a.size,b.size);
      if(!layout.mathInk?.roofs?.length || b.rect[1]-a.rect[3]>em*4)return y;
      const radical=lines.find(l=>l.rect && l.rect[0]<b.rect[0] &&
        l.rect[0]>=b.rect[0]-maxSpan && !blockLines.has(l) && /^[√\u0305]+$/u.test(plain(l)) &&
        l.rect[1]>a.rect[3]+.42*em && l.rect[1]<y && b.rect[1]-l.rect[1]<2.3*em);
      if(!radical || lines.some(l=>l!==radical && l.rect[0]<b.rect[0] && l.rect[0]>=b.rect[0]-maxSpan &&
          l.rect[1]<radical.rect[1]-.25 && l.rect[3]>radical.rect[1]-.9))return y;
      return (a.rect[3]+radical.rect[1])/2;
    }
    for (const colNums of [leftNums, rightNums]) {
      const limits=colNums.slice(1).map((b,i)=>divide(colNums[i],b));
      for (let k = 0; k < colNums.length; k++) {
        const eqNum = colNums[k];
        const curMidY = (eqNum.rect[1] + eqNum.rect[3]) / 2;
        const minY = limits[k-1] ?? curMidY - eqNum.size * 2.8;
        const maxY = limits[k] ?? curMidY + eqNum.size * 2.8;
        // A table at the bottom of a single-column page can look like
        // body columns. A full-width paragraph immediately adjacent to
        // this display is stronger evidence than a distant sidebar.
        const spansPage=obstacles.some(o=>o[2]-o[0]>width*.67 &&
          (Math.abs(o[1]-eqNum.rect[3])<eqNum.size*2.8 || Math.abs(o[3]-eqNum.rect[1])<eqNum.size*2.8));
        const rightLane=isTwoColumn && !spansPage && eqNum.rect[0]>=width*.55;
        const colLeft = rightLane ? width * 0.48 : 0;
        const localSpan=spansPage?width*.93:maxSpan;
        let bandLines = lines.filter(l => {
          if (consumedLines.has(l) || blockLines.has(l)) return false;
          if (l.rect[2] >= eqNum.rect[0] || l.rect[0] < colLeft || eqNum.rect[0] - l.rect[0] >= localSpan) return false;
          const lMidY = (l.rect[1] + l.rect[3]) / 2;
          if (lMidY < minY || lMidY > maxY || Math.abs(lMidY - curMidY) > Math.max(eqNum.size * 2.3, 24)) return false;
          const pt = plain(l);
          if (/\[\d+(?:[\s,–—−-]+\d+)*\]\s*\.?$/.test(pt)) return false;
          return l.equation || nonMathWords(pt) <= 1;
        });
        if (!bandLines.length && layout.mathInk?.bitmaps?.length && typeof FulltextBitmapMath!=="undefined") {
          const region=FulltextBitmapMath.isolate(layout,eqNum);
          if(region) {
            const {rect,fullRect}=region;
            bands.push({number:eqNum.text,numberRect:eqNum.rect,numberLines:eqNum.lines,
              eqRect:rect,nativeRect:rect,fullRect,size:eqNum.size,bitmapRegion:region,lines:[],
              box:fullRect.slice(),eraseRect:clampEraseRect(fullRect,obstacles,width,height)});
            continue;
          }
        }
        if (rightLane) {
          if (!bandLines.some(l => l.rect[2] > width * 0.48)) continue;
          if (bandLines.some(l => l.rect[0] >= width * 0.48)) {
            bandLines = bandLines.filter(l => l.rect[2] > width * 0.48);
          }
        }
        if (!bandLines.length) continue;
        // Absorb split-font companion tokens (e.g. Roman variables/digits interleaved with Symbol operators)
        let eqTop = Math.min(...bandLines.map(l => l.rect[1])), eqBot = Math.max(...bandLines.map(l => l.rect[3]));
        for (const l of lines) {
          if (consumedLines.has(l) || blockLines.has(l) || bandLines.includes(l)) continue;
          if (l.rect[0] < colLeft || l.rect[2] >= eqNum.rect[0] || eqNum.rect[0] - l.rect[0] >= localSpan) continue;
          const lMidY = (l.rect[1] + l.rect[3]) / 2;
          if (lMidY < minY || lMidY > maxY) continue;
          if (l.rect[3] >= eqTop - 4 && l.rect[1] <= eqBot + 4 && nonMathWords(plain(l)) <= 2 && !/[:：]$/.test(plain(l))) {
            bandLines.push(l);
            eqTop = Math.min(eqTop, l.rect[1]);
            eqBot = Math.max(eqBot, l.rect[3]);
          }
        }
        // A long equation may put its tag on the next row. The following
        // "where ..." clause has its own inline expressions; its indices
        // must not extend the display beyond the tag.
        const above=bandLines.filter(l=>l.rect[3]<eqNum.rect[1]+.15*eqNum.size);
        if(above.some(l=>plain(l).includes("=")) && bandLines.some(l=>
           l.rect[1]>eqNum.rect[3]+eqNum.size*.6 && /^where\b/i.test(plain(l)))){
          bandLines=bandLines.filter(l=>l.rect[1]<=eqNum.rect[3]+eqNum.size*.6);
        }
        bandLines.forEach(l => consumedLines.add(l));
        const eqRect = bandInkRect(bandLines);
        const sortedRow = bandLines.slice().sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
        if (sortedRow.length && /^[=≈≃∝]/.test(plain(sortedRow.reduce((best, l) => l.rect[0] < best.rect[0] ? l : best, sortedRow[0])))) {
          const colFloor = isTwoColumn && eqNum.rect[0] >= width * 0.55 ? width * 0.49 : width * 0.04;
          let extL = Math.max(colFloor, eqRect[0] - Math.max((eqNum.size || 9) * 2.4, 20));
          for (const obs of obstacles) {
            if (obs[3] <= eqRect[1] + 1 || obs[1] >= eqRect[3] - 1) continue;
            if (obs[2] <= eqRect[0] + 2) extL = Math.max(extL, obs[2] + 2);
          }
          eqRect[0] = Math.min(eqRect[0], extL);
        }
        const fullRect = unionRects([eqRect, eqNum.rect]);
        const baseBox = [
          Math.min(eqRect[0], fullRect[0]) - 6,
          fullRect[1] - 2,
          Math.max(eqNum.rect[2], fullRect[2]) + 2,
          fullRect[3] + 2
        ];
        const box = expandHorizontalBox(baseBox, obstacles, width, height);
        bands.push({
          number: eqNum.text,
          numberRect: eqNum.rect,
          numberLines: eqNum.lines,
          nativeRect: eqRect,
          eqRect,
          fullRect,
          eraseRect: clampEraseRect(fullRect, obstacles, width, height),
          box,
          size: Math.max(...bandLines.map(l => l.size || 9), eqNum.size || 9),
          lines: bandLines.slice().sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0])
        });
      }
    }

    // Source 2: Unnumbered standalone display equations
    const mathRelRE = /[=≈≃≠≤≥∝→⇌↔∑∫∏√]/u;
    const eqSignRE = /(?<![inmkjt])=/;
    const standalone = lines.filter(l => {
      if (consumedLines.has(l) || blockLines.has(l) || !l.equation) return false;
      if (l.rect[1] < height * 0.06 || l.rect[3] > height * 0.94) return false;
      if (obstacles.some(o => overlapArea(o, l.rect) > 1)) return false;
      if (forbiddenRegions.some(r => overlapArea(r.rect, l.rect) > 0.3 * (l.rect[2] - l.rect[0]) * (l.rect[3] - l.rect[1]))) return false;
      return true;
    }).sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);

    const clusters = [];
    for (const l of standalone) {
      const sz = l.size || 9;
      const vTol = Math.min(5.0, sz * 0.52);
      const lHasEq = eqSignRE.test(plain(l));
      const lMidY = (l.rect[1] + l.rect[3]) / 2;
      let target = clusters.find(c => {
        if (!(l.rect[1] <= c.rect[3] + vTol && l.rect[3] >= c.rect[1] - vTol &&
            l.rect[0] <= c.rect[2] + sz * 4 && l.rect[2] >= c.rect[0] - sz * 4)) return false;
        // Two complete chemical rows can be separated by less than
        // one point. Their detached indices still belong to their own row.
        if (FulltextText.isChemicalReaction?.(l.text) && c.lines.some(cl =>
          Math.abs(lMidY-(cl.rect[1]+cl.rect[3])/2)>sz*.74 &&
          FulltextText.isChemicalReaction?.(cl.text))) return false;
        if (lHasEq && c.lines.some(cl => {
          if (!eqSignRE.test(plain(cl))) return false;
          const clMidY = (cl.rect[1] + cl.rect[3]) / 2;
          return Math.abs(lMidY - clMidY) > sz * 1.5 &&
            (l.rect[1] - c.rect[3] > 1.5 || c.rect[1] - l.rect[3] > 1.5);
        })) return false;
        return true;
      });
      if (target) {
        target.lines.push(l);
        target.rect = unionRects([target.rect, l.rect]);
      } else {
        clusters.push({ lines: [l], rect: l.rect.slice() });
      }
    }

    function splitStackedEquations(cluster) {
      const sorted = cluster.lines.slice().sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
      if (sorted.length < 2) return [cluster];
      let runBottom = sorted[0].rect[3];
      for (let idx = 1; idx < sorted.length; idx++) {
        const gap = sorted[idx].rect[1] - runBottom;
        if (gap >= 4.5) {
          const topLines = sorted.slice(0, idx);
          const botLines = sorted.slice(idx);
          const topRect = unionRects(topLines.map(l => l.rect));
          const botRect = unionRects(botLines.map(l => l.rect));
          const topText = topLines.map(plain).join(" ");
          const botText = botLines.map(plain).join(" ");
          const sz = Math.max(...sorted.map(l => l.size || 9));
          if ((eqSignRE.test(topText) || topRect[3] - topRect[1] >= sz * 1.4) &&
              (eqSignRE.test(botText) || botRect[3] - botRect[1] >= sz * 1.4)) {
            return [
              ...splitStackedEquations({ lines: topLines, rect: topRect }),
              ...splitStackedEquations({ lines: botLines, rect: botRect })
            ];
          }
        }
        runBottom = Math.max(runBottom, sorted[idx].rect[3]);
      }
      return [cluster];
    }

    const sameColumnLane = (a, b) => {
      if (!isTwoColumn) return true;
      const aLeft = a[2] <= width * 0.52, aRight = a[0] >= width * 0.48;
      const bLeft = b[2] <= width * 0.52, bRight = b[0] >= width * 0.48;
      return (aLeft && bLeft) || (aRight && bRight) || (!aLeft && !aRight) || (!bLeft && !bRight);
    };
    const yOverlapRatio = (a, b) => {
      const ov = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
      const minH = Math.max(1, Math.min(a[3] - a[1], b[3] - b[1]));
      return ov > 0 ? ov / minH : 0;
    };

    const splitClusters = clusters.flatMap(splitStackedEquations);
    for (const c of splitClusters) {
      const sz = Math.max(...c.lines.map(l => l.size || 9));
      // Absorb non-equation companion tokens interleaved on the exact same row (e.g. Roman variables inside Symbol operators)
      for (const l of lines) {
        if (consumedLines.has(l) || blockLines.has(l) || c.lines.includes(l)) continue;
        if (obstacles.some(o => overlapArea(o, l.rect) > 1)) continue;
        if (yOverlapRatio(c.rect, l.rect) > 0.45 &&
            l.rect[0] >= c.rect[0] - sz * 2 && l.rect[2] <= c.rect[2] + sz * 3 &&
            nonMathWords(plain(l)) <= 2 && !/[:：]$/.test(plain(l))) {
          c.lines.push(l);
          c.rect = unionRects([c.rect, l.rect]);
        }
      }
      const combined = c.lines.map(plain).join(" ");
      if (!mathRelRE.test(combined)) continue;
      if ((combined.match(/[A-Za-z]{4,}/g) || []).length >= 5 &&
          !c.lines.some(l=>FulltextText.isChemicalReaction?.(l.text))) continue;
      const cRect = bandInkRect(c.lines);
      // Merge into an existing same-row, same-column numbered band rather than double-printing
      const existing = bands.find(b => b.number && sameColumnLane(b.fullRect, cRect) && yOverlapRatio(b.fullRect, cRect) > 0.45);
      if (existing) {
        c.lines.forEach(l => {
          consumedLines.add(l);
          if (!existing.lines.includes(l)) existing.lines.push(l);
        });
        existing.lines.sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
        existing.eqRect = bandInkRect(existing.lines);
        existing.fullRect = unionRects([existing.eqRect, existing.fullRect]);
        continue;
      }
      c.lines.forEach(l => consumedLines.add(l));
      const box = expandHorizontalBox([cRect[0] - 8, cRect[1] - 2, cRect[2] + 8, cRect[3] + 2], obstacles, width, height);
      bands.push({
        number: "",
        eqRect: cRect,
        fullRect: cRect,
        eraseRect: clampEraseRect(cRect, obstacles, width, height),
        box,
        size: sz,
        lines: c.lines.slice().sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0])
      });
    }

    // Source 3: Attach the local formula LaTeX or create band if not overlapping prose
    // The model may group multiple independent displays under a single
    // array. Resolve against the original bounds, before hints expand any
    // regions. A combined hint belongs to neither individual equation.
    const nativeBands = bands.filter(b=>b.lines.length).map(b=>({band:b,rect:b.eqRect}));
    for (const reg of ppFormulas) {
      const rArea = Math.max(1, (reg.rect[2] - reg.rect[0]) * (reg.rect[3] - reg.rect[1]));
      const hits=nativeBands.filter(({rect:r})=>overlapArea(r,reg.rect)>
        .25*Math.min(rArea,Math.max(1,(r[2]-r[0])*(r[3]-r[1]))));
      if(hits.length>1)continue;
      const match = hits[0]?.band || bands.find(b =>
        overlapArea(b.fullRect, reg.rect) / Math.min(rArea, Math.max(1, (b.fullRect[2] - b.fullRect[0]) * (b.fullRect[3] - b.fullRect[1]))) > 0.25 ||
        (sameColumnLane(b.fullRect, reg.rect) && yOverlapRatio(b.fullRect, reg.rect) > 0.5 &&
         reg.rect[2] <= b.fullRect[2] + 12));
      if (match) {
        if (!match.ppLatex || reg.latex.length > match.ppLatex.length) match.ppLatex = reg.latex;
        // A recognition model may include the preceding "equations [..]"
        // or spill into a neighbouring display. Keep native coordinates
        // independent of this hint, especially for radical boundaries.
        const contaminated=match.lines.length && (obstacles.some(b=>overlapArea(b,reg.rect)>2) ||
          nativeBands.some(o=>o.band!==match && overlapArea(o.rect,reg.rect)>2));
        if(!contaminated) {
          match.eqRect = unionRects([match.eqRect, reg.rect]);
          match.fullRect = unionRects([match.fullRect, reg.rect]);
        } else match.mixedHint=true;
      } else if (!obstacles.some(o => overlapArea(o, reg.rect) > rArea * 0.25)) {
        const box = clampEraseRect(reg.rect, obstacles, width, height);
        bands.push({
          number: "",
          eqRect: reg.rect,
          fullRect: reg.rect,
          eraseRect: clampEraseRect(reg.rect, obstacles, width, height),
          box,
          size: Math.min(12, Math.max(8, (reg.rect[3] - reg.rect[1]) * 0.6)),
          lines: [],
          ppLatex: reg.latex
        });
      }
    }

    // Two individually valid OCR margins can overlap one another in
    // the white space between consecutive displays. Resolve both before
    // clamping their erasers. Never shrink a native glyph or a tag.
    for(const {band:a,rect:r} of nativeBands)for(const {band:b,rect:s} of nativeBands){
      if(!a.numberRect || !b.numberRect || a===b || r[3]>=s[1] ||
         a.fullRect[3]<b.fullRect[1] || !overlapArea(a.fullRect,b.fullRect))continue;
      const end=Math.max(r[3],a.numberRect[3]), start=Math.min(s[1],b.numberRect[1]);
      if(start-end<1.1 || a.lines.some(l=>l.rect[3]>end+.1) || b.lines.some(l=>l.rect[1]<start-.1))continue;
      const cut=(end+start)/2;
      a.fullRect[3]=Math.min(a.fullRect[3],cut-.5);
      b.fullRect[1]=Math.max(b.fullRect[1],cut+.5);
      a.eqRect[3]=Math.min(a.eqRect[3],a.fullRect[3]);
      b.eqRect[1]=Math.max(b.eqRect[1],b.fullRect[1]);
    }

    // A long radical can put the equation number on a lower baseline.
    // Its roof and the numerator then form a second, unnumbered band.
    // Recover it only with a physical fraction/radical rule bridging the
    // two pieces and no competing display or translated text in the gap.
    for(const extra of bands.slice()){
      if(extra.number || !extra.lines.length || !layout.mathInk?.rules?.length ||
         !extra.lines.some(l=>/[√∑∫]/.test(plain(l))) ||
         extra.lines.some(l=>/[=≈≜⇌→]/u.test(plain(l)) || l.tableCell || l.identifier ||
            l.ocr || l.rotation || blockLines.has(l) || layout.refLines?.includes(l)))continue;
      const [x,y,X,Y]=extra.fullRect;
      const matches=bands.filter(b=>b.numberRect && b.lines.some(l=>/[=≈≜]/.test(plain(l))) &&
        x>=b.eqRect[0]-1 && X<=b.eqRect[2]+1 && b.numberRect[1]>=Y &&
        b.numberRect[1]-Y<=b.size*2 && b.eqRect[1]<Y && b.eqRect[3]>Y &&
        layout.mathInk.rules.some(([l,t,r])=>l>=x-1 && l<X+1 && r>x &&
          t>=y-.5 && t<=Y+b.size*.45 && (r>X+1 || Math.abs(t-Y)<b.size*.4)));
      if(matches.length!==1)continue;
      const band=matches[0],rect=unionRects([band.fullRect,extra.fullRect]);
      if(obstacles.some(o=>overlapArea(o,rect)>1) || forbiddenRegions.some(o=>overlapArea(o.rect,rect)>.5) ||
         bands.some(o=>o!==band && o!==extra && overlapArea(o.fullRect,rect)>1))continue;
      band.lines=[...new Set([...band.lines,...extra.lines])];
      band.eqRect=band.nativeRect=unionRects([band.eqRect,extra.eqRect]);
      band.fullRect=rect;
      bands.splice(bands.indexOf(extra),1);
    }
    bands.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
    const filteredBands = bands.filter(band => !forbiddenRegions.some(r => overlapArea(band.fullRect, r.rect) > 0) &&
      !band.lines.some(l => l.tableCell || l.identifier || layout.refLines?.includes(l)));
    // In a reaction, the operator font, element symbols and ion charges
    // can be three unrelated text objects. Keep the entire row together
    // for native replay. Never translate a detached operator cluster as
    // if it represented the complete display.
    const assigned=new Set(filteredBands.flatMap(b=>[...b.lines,...(b.numberLines||[])]));
    for(const band of filteredBands){
      if(!band.lines.length)continue;
      for(let pass=0;pass<2;pass++){
        const [l,t,r,b]=band.eqRect,em=band.size||9;
        const extra=lines.filter(line=>{
          if(assigned.has(line) || blockLines.has(line) || line.identifier || line.ocr || line.tableCell ||
             line.rotation || layout.refLines?.includes(line) || !line.glyphBoxes?.length)return false;
          const [x,y,X,Y]=line.rect;
          const wrapped=band.numberRect && Y<=band.numberRect[1]+em*.15 &&
            X<=band.numberRect[2]+em*.2 && line.equation && x>=l-em && x<r+em*.5;
          return Math.min(b,Y)-Math.max(t,y)>.18*Math.min(em,Y-y) &&
            (wrapped || (Math.min(r,X)-Math.max(l,x)>0 && x>=l-width*.18 &&
              X<=r+width*.21 && (nonMathWords(plain(line))<2 ||
                line.splitDisplay && band.numberRect && X<=band.numberRect[2]+em*.2))) &&
            !forbiddenRegions.some(f=>overlapArea(f.rect,line.rect)>.5);
        });
        if(!extra.length)break;
        extra.forEach(line=>assigned.add(line));
        band.lines.push(...extra);
        band.eqRect=unionRects([band.eqRect,...extra.map(line=>line.rect)]);
        band.fullRect=unionRects([band.fullRect,band.eqRect]);
        band.fragmented=true;
      }
    }
    // A two-row display can also be split immediately BEFORE a product
    // or sum. The top has the only relation, the bottom the only tag.
    // Require an enclosing formula region, a printed leading operator
    // followed by a radical, and a clear interval free of other content.
    if(layout.mathInk?.print?.length)for(const top of filteredBands.slice()){
      if(top.number || !top.lines.length || top.form || top.bitmapRegion ||
         top.lines.some(l=>blockLines.has(l) || l.ocr || l.rotation))continue;
      const [x,y,X,Y]=top.eqRect,em=top.size;
      const within=(g,[a,b,c,d])=>(g[1]+g[3])/2>=a-.5 && (g[1]+g[3])/2<=c+.5 &&
        g[2]>=b-em*.3 && g[2]<d+em*.18;
      const upper=layout.mathInk.print.filter(g=>within(g,top.eqRect));
      if(!upper.some(g=>g[0]==="=") || !upper.some(g=>/^[a-zA-Zα-ω]$/.test(g[0])))continue;
      const matches=filteredBands.filter(b=>b.numberRect && b.lines.length && !b.form && !b.bitmapRegion &&
        !b.lines.some(l=>blockLines.has(l) || l.ocr || l.rotation) &&
        Math.abs(x-b.eqRect[0])<em*1.35 && b.eqRect[1]>=Y-.1 && b.eqRect[1]<=Y+1.45*em &&
        b.eqRect[2]>=X && b.numberRect[1]>Y && Math.abs(em-b.size)<em*.19);
      if(matches.length!==1)continue;
      const band=matches[0],bottom=band.eqRect;
      const lower=layout.mathInk.print.filter(g=>within(g,bottom));
      const op=lower.find(g=>/^[+×]$/.test(g[0]) && g[1]<bottom[0]+em);
      if(!op || lower.some(g=>/^[=≈≜≤≥]$/.test(g[0]) || g[3]<op[1]-.2))continue;
      const hook=(l,t)=>l>=op[3]-em*.33 && l<op[3]+em && t<op[2] && t>=Y-em*.25;
      if(!lower.some(g=>(g[0]==="√" || g[0]==="?" && /^(?:√|[pqrs])$/.test(g[8])) && hook(g[1],g[2])) &&
         !layout.mathInk.marks?.some(([c,l,t])=>c==="sqrt" && hook(l,t)))continue;
      const span=unionRects([top.eqRect,bottom]);
      const frame=regions.find(r=>r.role==="formula" && r.rect &&
        r.rect.every((v,i)=>Math.abs(v-span[i])<em*.9));
      if(!frame)continue;
      const rect=unionRects([band.fullRect,top.fullRect,frame.rect]);
      if(rect[3]-rect[1]>108 || obstacles.some(o=>overlapArea(o,rect)>1) ||
        forbiddenRegions.some(o=>overlapArea(o.rect,rect)>.5) ||
        filteredBands.some(o=>o!==band && o!==top && overlapArea(o.fullRect,rect)>1))continue;
      band.lines=[...new Set([...top.lines,...band.lines])];
      band.fullRect=rect;
      band.eqRect=band.nativeRect=unionRects([span,frame.rect]);
      band.fragmented=true;
      filteredBands.splice(filteredBands.indexOf(top),1);
    }
    // Resolve all clipped displays together. The line halfway between
    // two tags can pass through the numerator of the second fraction.
    // Do not move a row unless it still belongs to a verified display.
    if(layout.mathInk?.print?.length && typeof FulltextFormulaInk!=="undefined") {
      const plans=new Map();
      const inFrame=(l,r)=>{
        const [x,y,X,Y]=l.rect;
        return x>=r[0]-1 && X<=r[2]+1 && (y+Y)/2>=r[1]-.4 && (y+Y)/2<=r[3]+.4;
      };
      for(const band of filteredBands) {
        if(!band.numberRect || !band.lines.length)continue;
        if(!band.fragmented && FulltextFormulaInk.read(band,layout.mathInk)?.math)continue;
        const form=FulltextFormulaInk.recover(band,layout.mathInk);
        if(!form || !validateLatex(form.latex))continue;
        const fullRect=unionRects([form.rect,band.numberRect]);
        if(obstacles.some(r=>overlapArea(r,fullRect)>.25) ||
           forbiddenRegions.some(r=>overlapArea(r.rect,fullRect)>.25))continue;
        const own=lines.filter(l=>l.rect && !l.ocr && !blockLines.has(l) && l.glyphBoxes?.length &&
          !l.rotation && !l.identifier && !l.tableCell && !layout.refLines?.includes(l) &&
          !band.numberLines?.includes(l) && inFrame(l,form.rect));
        if(!own.length)continue;
        plans.set(band,{fullRect,form,lines:own,size:form.em,fragmented:false,eqRect:form.rect,nativeRect:form.rect});
      }
      // When any proposal conflicts, keep its old bounds and check the
      // remaining proposals against those bounds again.
      let changed;
      do {
        changed=false;
        for(const [band,p] of plans) {
          if(filteredBands.some(o=>o!==band && overlapArea(p.fullRect,(plans.get(o)||o).fullRect)>.25) ||
             band.lines.some(l=>!p.lines.includes(l) && ![...plans.values()].some(q=>q.lines.includes(l)))) {
            plans.delete(band);changed=true;
          }
        }
      }while(changed);
      for(const [band,p] of plans)Object.assign(band,p);
    }
    resolveOverlaps(filteredBands,layout,blockLines,obstacles,forbiddenRegions,width,height);
    for (const band of filteredBands) {
      const others = [...obstacles, ...filteredBands.filter(o => o !== band).map(o => o.fullRect)];
      // A typeset equation may contain paths outside the text bounding
      // box (especially tall bars and nested radicals). Include that ink
      // before clamping to neighbouring paragraphs and equation numbers.
      if(!band.form && !band.fragmented && layout.mathInk && band.numberRect && typeof FulltextFormulaInk!=="undefined") {
        const form=FulltextFormulaInk.read(band,layout.mathInk);
        if(form && !others.some(r=>overlapArea(r,form.rect)>.25) &&
            !forbiddenRegions.some(r=>overlapArea(r.rect,form.rect)>.25)) {
          band.fullRect=unionRects([form.rect,band.numberRect]);
          band.eqRect=form.rect;
          band.form=form;
        }
      }
      band.eraseRect = clampEraseRect(band.fullRect, others, width, height);
      // A tag can sit on a line of its own. Never wipe the remainder of
      // a formula, a separate symbol or a neighbouring line to reprint
      // only the part found on the left of the tag.
      const owned=new Set([...band.lines,...(band.numberLines||[])]);
      if(lines.some(line=>!owned.has(line) && !line.ocr && line.glyphBoxes?.length &&
          line.rect && overlapArea(line.rect,band.eraseRect)>2 &&
          line.glyphBoxes.some(g=>g[0]?.trim?.() && overlapArea(g.slice(1),band.eraseRect)>1))){
        band.fragmented=true;
      }
      const baseBox = band.number
        ? [Math.min(band.eqRect[0], band.fullRect[0]) - 6, band.fullRect[1] - 2,
           Math.max(band.fullRect[2], band.eqRect[2]) + 2, band.fullRect[3] + 2]
        : (band.lines.length
            ? [band.fullRect[0] - 8, band.fullRect[1] - 2, band.fullRect[2] + 8, band.fullRect[3] + 2]
            : band.fullRect);
      band.box = band.lines.length
        ? expandHorizontalBox(baseBox, others, width, height)
        : clampEraseRect(baseBox, others, width, height);
      // Keep adjacent, left-aligned displays on the same margin even if
      // their expression trees come from different recognizers.
      band.alignLeft=!!band.numberRect && filteredBands.some(other=>other!==band && other.numberRect &&
        Math.abs(other.eqRect[0]-band.eqRect[0])<band.size*.45 &&
        Math.abs(other.numberRect[2]-band.numberRect[2])<band.size*.8 &&
        Math.abs(other.eqRect[1]-band.eqRect[1])<band.size*8);
      if(band.form || band.alignLeft) {
        band.box[0]=Math.max(band.box[0],band.form?band.eqRect[0]:band.nativeRect?.[0]??band.eqRect[0]);
        band.box[2]=Math.min(band.box[2],band.numberRect[2]);
      }
    }
    if (layout.mathInk?.faces?.length && typeof FulltextPrintedMath !== "undefined") {
      for (const band of filteredBands) {
        const impression=FulltextPrintedMath.project(band,layout);
        if (!impression) continue;
        if (impression.extra.length) band.lines.push(...impression.extra);
        if(!band.numberRect && impression.rect!==band.fullRect){
          band.eqRect=band.nativeRect=band.fullRect=impression.rect;
          band.box=band.eraseRect.slice();
        }
        band.impression=impression;
        band.physicalLatex=displaySource(band.form,impression.latex);
      }
      inlineDefinitions(filteredBands,layout,blockLines,obstacles,forbiddenRegions,width,height);
    }
    return filteredBands;
  }

  const extDelimMap = new Map([
    ["⎛", "("], ["⎜", "("], ["⎝", "("],
    ["⎞", ")"], ["⎟", ")"], ["⎠", ")"],
    ["⎡", "["], ["⎢", "["], ["⎣", "["],
    ["⎤", "]"], ["⎥", "]"], ["⎦", "]"],
    ["⎧", "{"], ["⎨", "{"], ["⎩", "{"],
    ["⎫", "}"], ["⎬", "}"], ["⎭", "}"],
    ["∣", "|"], ["⃒", "|"], ["⎮", "|"]
  ]);

  function convertTextRunToLatex(rawHtml) {
    let s = String(rawHtml || "").trim().replace(/[\u0305\u00af\u203e¯]+/gu, "");
    s = s.replace(/<sub>([\s\S]*?)<\/sub>/gi, (_, inner) => `_{${inner.trim()}}`);
    s = s.replace(/<sup>([\s\S]*?)<\/sup>/gi, (_, inner) => `^{${inner.trim()}}`);
    s = s.replace(/<[^>]+>/g, "");
    s = s.replace(/([α-ωΑ-ΩA-Za-z])"/gu, "$1''");
    let out = "";
    for (const ch of s) {
      if (extDelimMap.has(ch)) out += extDelimMap.get(ch);
      else out += unicodeToLatex.get(ch) ?? ch;
    }
    out = out.replace(/\\sqrt\s*\(([^()]+)\)/g, "\\sqrt{$1}")
      .replace(/\\sqrt\s+([A-Za-z0-9\\]+(?:\s*[_^]\s*\{[^{}]*\})*)/g, "\\sqrt{$1}");
    out = out.replace(/(?<!\\)\b(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|log|lg|ln|exp|lim|max|min)\b/g, "\\$1");
    return out.replace(/\s+/g, " ").trim();
  }

  function interleaveRowLinesToLatex(rowLines) {
    if (rowLines.length === 1) return convertTextRunToLatex(rowLines[0].text);
    const ordered = rowLines.slice().sort((a, b) => a.rect[0] - b.rect[0]);
    const hasXOverlap = ordered.some((l, idx) => idx > 0 && l.rect[0] < ordered[idx - 1].rect[2] - 1.5);
    if (!hasXOverlap || !ordered.every(l => Array.isArray(l.glyphBoxes) && l.glyphBoxes.length)) {
      return ordered.map(l => convertTextRunToLatex(l.text)).filter(Boolean).join(" ");
    }
    const baseSize = Math.max(...ordered.map(l => l.size || (l.rect[3] - l.rect[1]) || 9));
    const mainLines = ordered.filter(l => (l.size || (l.rect[3] - l.rect[1])) >= baseSize * 0.85);
    const refBottom = mainLines.length
      ? mainLines.reduce((acc, l) => acc + l.rect[3], 0) / mainLines.length
      : ordered[0].rect[3];
    const glyphs = ordered.flatMap(l => (l.glyphBoxes || []).map(g => ({
      c: String(g[0] ?? "").replace(/[\u0305\u00af\u203e¯]+/gu, ""),
      x0: g[1], y0: g[2], x1: g[3], y1: g[4],
      h: Math.max(1, g[4] - g[2]),
      lineSize: l.size || baseSize
    }))).filter(g => g.c.trim());
    glyphs.sort((a, b) => ((a.x0 + a.x1) - (b.x0 + b.x1)) / 2);
    // Deduplicate stacked vertical delimiter extension pieces at the same X
    const dedup = [];
    for (const g of glyphs) {
      const mapped = extDelimMap.get(g.c);
      if (mapped && dedup.some(p => extDelimMap.get(p.c) === mapped && Math.abs(((p.x0 + p.x1) - (g.x0 + g.x1)) / 2) < 2.2)) {
        continue;
      }
      dedup.push(g);
    }
    let html = "", curTag = "";
    for (let idx = 0; idx < dedup.length; idx++) {
      const g = dedup[idx];
      const prev = dedup[idx - 1];
      const isSmall = g.lineSize < baseSize * 0.82 || g.h < baseSize * 0.72;
      const dy = g.y1 - refBottom;
      const tag = isSmall && Math.abs(dy) >= baseSize * 0.12 && !/^[′″‴'()[\]]$/.test(g.c)
        ? (dy > 0 ? "sub" : "sup") : "";
      if (tag !== curTag) {
        if (curTag) html += `</${curTag}>`;
        if (prev && !tag && g.x0 - prev.x1 > baseSize * 0.24) html += " ";
        if (tag) html += `<${tag}>`;
        curTag = tag;
      } else if (prev && g.x0 - prev.x1 > baseSize * 0.28) {
        html += " ";
      }
      html += g.c;
    }
    if (curTag) html += `</${curTag}>`;
    return convertTextRunToLatex(html);
  }

  function reconstructLatexFromLines(eq) {
    const rawLines = (eq?.lines || []).slice();
    if (!rawLines.length) return "";
    const isPureOverbar = l => /^[\u0305\u00af\u203e¯\s]+$/u.test(
      typeof FulltextText?.plain === "function" ? FulltextText.plain(l.text || "") : String(l.text || "").replace(/<[^>]+>/g, "")
    );
    const lines = rawLines.filter(l => !isPureOverbar(l)).sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
    if (!lines.length) return "";
    const rules = rawLines.flatMap(l => l.ruleRects || []);
    const used = new Set();
    const pieces = [];

    // Detect fraction bars from ruleRects and group numerator (above) / denominator (below)
    for (const rule of rules) {
      const [rl, rt, rr, rb] = rule;
      if (rr - rl < 6) continue;
      const barY = (rt + rb) / 2;
      const nums = lines.filter(l => !used.has(l) && l.rect[3] <= barY + 2 && l.rect[1] >= barY - 22 &&
        Math.min(l.rect[2], rr + 3) - Math.max(l.rect[0], rl - 3) > 2);
      const dens = lines.filter(l => !used.has(l) && l.rect[1] >= barY - 2 && l.rect[3] <= barY + 22 &&
        Math.min(l.rect[2], rr + 3) - Math.max(l.rect[0], rl - 3) > 2);
      if (nums.length && dens.length) {
        nums.forEach(l => used.add(l));
        dens.forEach(l => used.add(l));
        const numTex = interleaveRowLinesToLatex(nums);
        const denTex = interleaveRowLinesToLatex(dens);
        pieces.push({ x: rl, tex: `\\frac{${numTex}}{${denTex}}` });
      }
    }

    // Also detect stacked numerator/denominator pairs when the fraction bar was an uncaptured vector path
    const remaining = lines.filter(l => !used.has(l));
    for (const top of remaining) {
      if (used.has(top) || /=/.test(top.text)) continue;
      const topW = top.rect[2] - top.rect[0];
      if (topW < 4) continue;
      const bot = remaining.find(b => b !== top && !used.has(b) && !/=/.test(b.text) &&
        b.rect[1] >= top.rect[3] - 2.5 && b.rect[1] - top.rect[3] <= Math.max(top.size || 9, b.size || 9) * 0.9 &&
        ((b.rect[1] + b.rect[3]) - (top.rect[1] + top.rect[3])) / 2 >= Math.max(top.size || 9, b.size || 9) * 0.72 &&
        Math.min(top.rect[2], b.rect[2]) - Math.max(top.rect[0], b.rect[0]) >= Math.min(topW, Math.max(1, b.rect[2] - b.rect[0])) * 0.48);
      if (bot) {
        used.add(top);
        used.add(bot);
        const numTex = convertTextRunToLatex(top.text);
        const denTex = convertTextRunToLatex(bot.text);
        if (numTex && denTex) {
          pieces.push({ x: Math.min(top.rect[0], bot.rect[0]), tex: `\\frac{${numTex}}{${denTex}}` });
        }
      }
    }

    // Group remaining co-baseline lines so interleaved Symbol + Roman runs merge in X order
    const rows = [];
    for (const l of lines) {
      if (used.has(l)) continue;
      const midY = (l.rect[1] + l.rect[3]) / 2;
      const sz = l.size || 9;
      const row = rows.find(r => Math.abs(midY - r.midY) <= Math.max(sz, r.size) * 0.55);
      if (row) {
        row.lines.push(l);
        row.x = Math.min(row.x, l.rect[0]);
        row.size = Math.max(row.size, sz);
      } else {
        rows.push({ x: l.rect[0], midY, size: sz, lines: [l] });
      }
    }
    for (const r of rows) {
      const tex = interleaveRowLinesToLatex(r.lines);
      if (tex) pieces.push({ x: r.x, tex });
    }
    pieces.sort((a, b) => a.x - b.x);
    return pieces.map(p => p.tex).join(" ").replace(/\s+/g, " ").trim();
  }

  function buildMultipartBody(purpose, filename, pdfBytes) {
    const encoder = new TextEncoder();
    const boundary = "----FulltextEq" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const safeName = String(filename || "page.pdf").replace(/"/g, "_");
    const head = encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\n${purpose}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: application/pdf\r\n\r\n`
    );
    const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
    const fileArr = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
    const body = new Uint8Array(head.length + fileArr.length + tail.length);
    body.set(head, 0);
    body.set(fileArr, head.length);
    body.set(tail, head.length + fileArr.length);
    return { body, contentType: `multipart/form-data; boundary=${boundary}` };
  }

  function sendXHR({ url, method, headers, body, timeout }, register, meter) {
    return new Promise((resolve, reject) => {
      let finish;
      try {
        const xhr = new (Zotero.getMainWindow().XMLHttpRequest)({ mozAnon: true });
        xhr.open(method, url, true);
        xhr.channel.QueryInterface(Ci.nsIHttpChannel).redirectionLimit = 0;
        xhr.timeout = timeout || 60000;
        xhr.responseType = "json";
        for (const [k, v] of Object.entries(headers || {})) xhr.setRequestHeader(k, v);
        xhr.onload = event => {
          finish?.(xhr.status>=200 && xhr.status<300,event);
          resolve({ status: xhr.status, json: xhr.response });
        };
        xhr.onerror = xhr.ontimeout = xhr.onabort = event => {
          finish?.(false,event);
          reject(new Error("公式识别网络请求失败。"));
        };
        register?.(() => { finish?.(false); xhr.abort(); });
        finish=globalThis.FulltextUsage?.begin(xhr,url,method,body,"formula",meter);
        xhr.send(body ?? null);
      } catch (e) { finish?.(false); reject(e); }
    });
  }

  async function recognizeWithFilesAPI(pagePdfBytes, pageNum, equations, cfg, job) {
    const { body, contentType } = buildMultipartBody("rich_layout_recognition", `eq_page_${pageNum}.pdf`, pagePdfBytes);
    const upHeaders = { "Content-Type": contentType };
    if (cfg.key) upHeaders.Authorization = "Bearer " + cfg.key;
    let fileId;
    try {
      const up = await FulltextScheduler.request(() => FulltextScheduler.bounded(
        reg => sendXHR({ url: cfg.filesUrl, method: "POST", headers: upHeaders, body, timeout: 60000 }, reg, job.meter),
        60000, () => job.check()), () => job.check());
      if (up.status === 404 || up.status === 405) {
        const err = new Error("Files API unsupported");
        err.unsupported = true;
        throw err;
      }
      if (up.status < 200 || up.status >= 300 || !up.json?.id) throw new Error(`HTTP ${up.status}`);
      fileId = up.json.id;

      const sys = `Extract ONLY the standalone display equations (NOT inline math inside paragraphs) from the attached page ${pageNum} PDF in top-to-bottom reading order.\n` +
        `Return ONLY valid JSON: {"equations":[{"number":"(1)","latex":"..."}]}\n` +
        `Use clean standard LaTeX without outer $$ delimiters. Set "number" to "" if unnumbered.`;
      const chatHeaders = { "Content-Type": "application/json" };
      if (cfg.key) chatHeaders.Authorization = "Bearer " + cfg.key;
      const payload = {
        model: cfg.model,
        stream: false,
        max_tokens: 2048,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: sys },
          { role: "user", content: [{ type: "text", text: `Extract ALL standalone display equations on page ${pageNum} in top-to-bottom reading order as JSON.` }, { type: "file", file_id: fileId }] }
        ]
      };
      const isThinking = /deepseek\.com/i.test(cfg.chatUrl) || /\b(?:deepseek-flash|deepseek-reasoner|deepseek-r1)\b/i.test(cfg.model);
      if (isThinking && cfg.disableThinking) {
        payload.thinking = { type: "disabled" };
        payload.temperature = 0.1;
      } else if (!isThinking) {
        payload.temperature = 0.1;
      }

      const chat = await FulltextScheduler.request(() => FulltextScheduler.bounded(
        reg => sendXHR({ url: cfg.chatUrl, method: "POST", headers: chatHeaders, body: JSON.stringify(payload), timeout: 90000 }, reg, job.meter),
        90000, () => job.check()), () => job.check());
      if (chat.status < 200 || chat.status >= 300) throw new Error(`HTTP ${chat.status}`);
      const content = chat.json?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) return [];
      const clean = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      const parsed = JSON.parse(clean);
      return Array.isArray(parsed?.equations) ? parsed.equations : [];
    } finally {
      if (fileId) {
        const delHeaders = cfg.key ? { Authorization: "Bearer " + cfg.key } : {};
        await sendXHR({ url: `${cfg.filesUrl}/${encodeURIComponent(fileId)}`, method: "DELETE", headers: delHeaders, timeout: 30000 }, null, job.meter)
          .catch(() => {});
      }
    }
  }

  // Check coverage after painting, not simply the list of recognizer
  // results. Native font mapping, trimming and page rendering can still
  // decline a candidate. A separate source pass also catches a whole
  // reaction that was never promoted to a display band.
  function checkDisplays(layout, written) {
    if(!layout.displayBands)return [];
    const covered=new Set(), checks=[];
    const position=r=>{
      const side=r[2]<layout.width*.52?"左侧":r[0]>layout.width*.48?"右侧":"中间";
      if (globalThis.FulltextLocale?.en) return (side==="左侧"?"Left":side==="右侧"?"Right":"Center")+
      " · "+Math.round(50*(r[1]+r[3])/layout.height)+"% from the top";
    return side+"，距页顶约 "+Math.round(50*(r[1]+r[3])/layout.height)+"%";
    };
    for(const band of layout.displayBands) {
      for(const line of band.lines)covered.add(line);
      const ok=written.has(band.lines);
      if(!band.number && !band.lines.length && !band.ppLatex)continue;
      checks.push({ok,position:position(band.fullRect),label:band.number||"",
        printed:ok ? band.physicalLatex || "" : ""});
    }
    const occupied=new Set([...(layout.refLines||[]),...(layout.blocks||[]).flatMap(b=>b.lines||[])]);
    const regions=layout.equationRegions||layout.regions||[];
    for(const line of layout.lines||[]) {
      if(covered.has(line) || occupied.has(line) || !line.rect || line.ocr || line.rotation ||
          line.identifier || line.tableCell || !line.glyphBoxes?.length ||
          !FulltextText.isChemicalReaction?.(line.text||""))continue;
      if(regions.some(r=>r.rect && /^(?:image|chart|picture|figure|table|caption|reference|header|footer|page_number)$/i.test(r.role) &&
          overlapArea(line.rect,r.rect)>0))continue;
      checks.push({ok:false,position:position(line.rect),label:"反应式",printed:""});
    }
    return checks;
  }

  async function recognizePage(layout, pagePdfBytes, pageNum, job, state) {
    const enabled = state?.enabled ?? (Zotero.Prefs.get("bilingualPDF.latexEquations") !== false);
    if (!layout || !enabled) return [];
    const bands = extractDisplayEquations(layout);
    // Native glyphs remain searchable on a fallback, without reprinting
    // a partial OCR string. Only the current layout owns these records.
    layout.displayBands = bands;
    layout.displayLines = new Set(bands.flatMap(e=>[...e.lines,...(e.numberLines||[])]));
    const equations = bands.filter(eq=>eq.physicalLatex ||
      (!eq.bitmapRegion && !eq.fragmented && (!eq.mixedHint || eq.form?.math) && !partialDisplay(eq,layout)));
    if (!equations.length) return [];

    // Tier 1: Local formula LaTeX (validated & cross-checked against native glyphs)
    for (const eq of equations) {
      if(eq.physicalLatex) {
        eq.latex=eq.physicalLatex;
        continue;
      }
      if(eq.form) {
        // A complete local tree has coordinates for every index, bar
        // and outline. Never let a partially decoded form overwrite it.
        const verified=eq.form.math && validateLatex(eq.form.latex);
        if(verified)eq.latex=verified;
        continue;
      }
      if (eq.ppLatex) {
        const valid = reconcileWithNative(eq.ppLatex, eq);
        if (valid) eq.latex = valid;
      }
    }

    // Tier 2: DeepSeek Files API when available and equations still lack LaTeX
    const missing = equations.filter(eq => !eq.form && !eq.latex);
    if (missing.length && pagePdfBytes && state?.cloud === true && !state.filesApiUnsupported) {
      const cfg = state.filesConfig;
      if (cfg) {
        try {
          job.check();
          const rawBytes = typeof pagePdfBytes === "function" ? await pagePdfBytes() : pagePdfBytes;
          const items = rawBytes ? await recognizeWithFilesAPI(rawBytes, pageNum, equations, cfg, job) : [];
          const normNum = s => String(s || "").replace(/[\s()[\]]/g, "").toLowerCase();
          const unused = items.slice();
          // Pass 1: exact normalized number match
          for (const eq of missing) {
            if (!eq.number) continue;
            const n = normNum(eq.number);
            const idx = unused.findIndex(it => normNum(it.number) === n);
            if (idx >= 0) {
              const valid = reconcileWithNative(unused[idx].latex, eq);
              if (valid) eq.latex = valid;
              unused.splice(idx, 1);
            }
          }
          // Pass 2: strict number guard — never assign an explicitly numbered item (5) to a different numbered band (7)
          for (const eq of missing) {
            if (eq.latex || !unused.length) continue;
            const idx = unused.findIndex(it =>
              (!eq.number && !normNum(it?.number)) ||
              (!normNum(it?.number) && missing.filter(m => !m.latex).length === unused.length));
            if (idx >= 0) {
              const valid = reconcileWithNative(unused[idx]?.latex, eq);
              if (valid) eq.latex = valid;
              unused.splice(idx, 1);
            }
          }
          // Pass 3: Zero silent drops if two tightly stacked unnumbered equations landed in one tall band
          if (bands.length === 1 && !equations[0].lines.length && !equations[0].number &&
              (equations[0].fullRect[3] - equations[0].fullRect[1]) >= 34 && items.length >= 2) {
            const validStack = items
              .map(it => ({ number: it?.number || "", latex: validateLatex(it?.latex) }))
              .filter(it => it.latex);
            if (validStack.length >= 2) {
              equations[0].stackedLatex = validStack;
              equations[0].latex = validStack[0].latex;
            }
          }
        } catch (err) {
          job.check();
          if (err?.unsupported && state) state.filesApiUnsupported = true;
          else if (typeof Zotero !== "undefined") Zotero.debug("LaTeX 公式识别回退离线重建：" + (err?.message || err));
        }
      }
    }

    // Tier 3: Offline Native PDF-to-LaTeX Reconstructor
    const greekMacroRE = /\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|lambda|mu|nu|pi|rho|sigma|tau|phi|varphi|omega|Gamma|Delta|Theta|Lambda|Sigma|Phi|Omega)\b/g;
    for (const eq of equations) {
      if (!eq.latex && !eq.form) {
        const reconstructed = reconstructLatexFromLines(eq);
        let valid = reconcileWithNative(reconstructed, eq);
        if (valid && eq.ppLatex) {
          if ((/\\sqrt\b/.test(eq.ppLatex) && !/\\sqrt\b/.test(valid)) ||
              (/\\(?:c|d|t)?frac\b/.test(eq.ppLatex) && !/\\frac\b/.test(valid)) ||
              (new Set(eq.ppLatex.match(greekMacroRE) || []).size -
               (valid.match(greekMacroRE) ? new Set(valid.match(greekMacroRE)).size : 0) >= 2)) {
            valid = null;
          }
        }
        if (valid) eq.latex = valid;
      }
    }

    return equations
      .filter(eq => eq.latex)
      .map(eq => ({ ...eq, html: eq.form?.math ?
        '<div class="eq-box eq-native'+(eq.form.em && eq.numberRect[1]>=eq.eqRect[3] &&
          eq.eqRect[2]>eq.numberRect[0]-eq.size?' eq-below':'')+'"><span class="eq-body">'+eq.form.math+
        '</span><span class="eq-num">'+escapeHTML(eq.number)+'</span></div>' :
        renderEquationHTML(eq.latex, eq.number, eq.stackedLatex)
          .replace('class="eq-box"',eq.alignLeft?'class="eq-box eq-left"':'class="eq-box"') }));
  }

  return {
    recognizePage,
    checkDisplays,
    mathCSS,
    renderLatexExpr,
    _test: { extractDisplayEquations, resolveOverlaps, reconstructLatexFromLines, validateLatex, displaySource, reconcileWithNative, partialDisplay, renderLatexExpr, renderEquationHTML }
  };
})();
