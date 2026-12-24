/* global PDFLib, FulltextText, FulltextDestinations */
"use strict";

var FulltextLinks = (() => {
  const escapeHTML = value => String(value).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const romanMap = new Map([
    ["i", "1"], ["ii", "2"], ["iii", "3"], ["iv", "4"], ["v", "5"],
    ["vi", "6"], ["vii", "7"], ["viii", "8"], ["ix", "9"], ["x", "10"]
  ]);

  function pdfToDisplayRect(pdfRect, transform) {
    const [llx, lly, urx, ury] = pdfRect;
    const [a, b, c, d, e, f] = transform;
    const pts = [[llx, lly], [urx, lly], [llx, ury], [urx, ury]].map(([x, y]) => [
      a * x + c * y + e,
      b * x + d * y + f
    ]);
    return [
      Math.min(...pts.map(p => p[0])),
      Math.min(...pts.map(p => p[1])),
      Math.max(...pts.map(p => p[0])),
      Math.max(...pts.map(p => p[1]))
    ];
  }

  function displayToPdfRect(dispRect, transform) {
    const [dx0, dy0, dx1, dy1] = dispRect;
    const [a, b, c, d, e, f] = transform;
    const det = a * d - b * c;
    if (!det) return [dx0, dy0, dx1, dy1];
    const pts = [[dx0, dy0], [dx1, dy0], [dx0, dy1], [dx1, dy1]].map(([dx, dy]) => {
      const ux = dx - e, uy = dy - f;
      return [(d * ux - c * uy) / det, (-b * ux + a * uy) / det];
    });
    return [
      Math.min(...pts.map(p => p[0])),
      Math.min(...pts.map(p => p[1])),
      Math.max(...pts.map(p => p[0])),
      Math.max(...pts.map(p => p[1]))
    ];
  }

  function rectOverlapArea(a, b) {
    const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
    const x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
    return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0;
  }

  function buildMediaTargets(pages, originals, docInfo) {
    const targets = new Map();
    if (!Array.isArray(pages) || !Array.isArray(originals)) return targets;
    if (docInfo && typeof FulltextDestinations!=="undefined") {
      docInfo.repairs=FulltextDestinations.inspect(pages,originals,docInfo,
        {readRect,pdfToDisplayRect,displayToPdfRect,extractAnchorContext});
    }
    const capRE = /^(fig(?:ure)?\.?|scheme|plate|chart|table)\s*(S?\d+|[IVX]+)(?:([.:|])|(?=\s|$))(.*)$/i;
    const proseVerbRE = /^(?:shows?|lists?|presents?|illustrates?|compares?|summarizes?|depicts?|provides?|gives?|is|are|was|were)\b/i;

    for (let i = 0; i < pages.length; i++) {
      const layout = pages[i]?.layout;
      const source = originals[i];
      if (!layout?.lines?.length || !source?.ref || !Array.isArray(layout.transform)) continue;
      for (const line of layout.lines) {
        if (!Array.isArray(line?.rect) || line.rect.length !== 4) continue;
        const plain = FulltextText.plain(line.text || "").trim();
        const m = plain.match(capRE);
        if (!m) continue;
        const punct = m[3] || "";
        const rest = (m[4] || "").trim();
        if (!punct && proseVerbRE.test(rest)) continue;

        const rawType = m[1].toLowerCase().replace(/\.$/, "");
        const type = rawType === "table" ? "table" : rawType === "scheme" ? "scheme" : rawType === "plate" ? "plate" : "fig";
        const numRaw = m[2].toLowerCase();
        const arabic = romanMap.get(numRaw) || numRaw;
        const keys = [type + ":" + numRaw];
        if (arabic !== numRaw) keys.push(type + ":" + arabic);
        if (type === "scheme" || type === "plate") keys.push("fig:" + numRaw);

        const [capL, capT] = line.rect;
        const pdfBox = displayToPdfRect([capL, capT, capL + 10, capT + 10], layout.transform);
        const target = { pageRef: source.ref, pdfX: pdfBox[0], pdfY: pdfBox[3] + 12 };
        for (const key of keys) {
          if (!targets.has(key)) targets.set(key, target);
        }
      }
    }
    return targets;
  }

  function extractAnchorContext(dispRect, block, lines) {
    const [l, t, r, b] = dispRect;
    const box = [l - 0.3, t, r + 0.3, b];
    const collectMatchedLines = list => {
      const matched = [];
      for (const line of list || []) {
        if (!Array.isArray(line.glyphBoxes) || !line.glyphBoxes.length) continue;
        const size = line.size || 9;
        const hits = line.glyphBoxes.filter(([, gx0, gy0, gx1, gy1]) => {
          const cx = (gx0 + gx1) / 2, cy = (gy0 + gy1) / 2;
          return cx >= box[0] && cx <= box[2] && cy >= box[1] && cy <= box[3];
        });
        if (!hits.length) continue;
        hits.sort((a, b) => a[1] - b[1]);
        let s = "", prevR = null;
        for (const [ch, gx0, , gx1] of hits) {
          if (prevR !== null && gx0 - prevR > size * 0.22) s += " ";
          s += ch;
          prevR = gx1;
        }
        const vOv = Math.max(0, Math.min(b, line.rect?.[3] ?? b) - Math.max(t, line.rect?.[1] ?? t));
        matched.push({ line, text: s.trim(), size, vOv, cy: hits.reduce((acc, h) => acc + (h[2] + h[4]) / 2, 0) / hits.length });
      }
      return matched;
    };

    let matched = collectMatchedLines(block?.lines);
    if (!matched.length) matched = collectMatchedLines(lines);

    let prevWord = "";
    if (matched.length) {
      // Single-line link rect overlapping descenders from the line above: keep only maximum vertical overlap line.
      const avgSize = matched[0].size || 9;
      if (b - t < avgSize * 1.6 && matched.length > 1) {
        matched.sort((a, b) => b.vOv - a.vOv);
        matched = [matched[0]];
      }
      const primary = matched[0].line;
      if (Array.isArray(primary?.glyphBoxes)) {
        const leftGlyphs = primary.glyphBoxes
          .filter(([, gx0, , gx1]) => gx1 <= l + 1 && gx0 >= l - 48)
          .sort((a, b) => a[1] - b[1]);
        let ls = "", prevR = null;
        for (const [ch, gx0, , gx1] of leftGlyphs) {
          if (prevR !== null && gx0 - prevR > (primary.size || 9) * 0.22) ls += " ";
          ls += ch;
          prevR = gx1;
        }
        const wm = ls.trim().match(/([A-Za-z]+\.?)\s*$/);
        if (wm) prevWord = wm[1];
      }
      const text = matched.map(m => m.text).filter(Boolean).join(" ").trim();
      if (text) return { text, prevWord };
    }

    const fallbackLines = (block?.lines?.length ? block.lines : lines) || [];
    const overlapLines = fallbackLines.filter(ln => Array.isArray(ln.rect) && rectOverlapArea(ln.rect, box) > 0);
    if (overlapLines.length === 1) {
      return { text: FulltextText.plain(overlapLines[0].text).trim(), prevWord: "" };
    }
    return { text: "", prevWord: "" };
  }

  function extractAnchorText(dispRect, block, lines) {
    return extractAnchorContext(dispRect, block, lines).text;
  }

  function mediaKeyFromText(text) {
    const clean = String(text || "").replace(/^[(（[\[]+|[)）\].,:;]+$/g, "").trim();
    const fm = clean.match(/^(?:图|圖|figs?(?:ures?)?\.?|schemes?|plates?)\s*(S?\d+)/i);
    if (fm) return "fig:" + fm[1].toLowerCase();
    const tm = clean.match(/^(?:表|tables?)\s*(S?\d+|[IVX]+)/i);
    if (tm) {
      const num = tm[1].toLowerCase();
      return "table:" + (romanMap.get(num) || num);
    }
    return null;
  }

  function matchLinkInTranslation(anchorText, translatedText, usedRanges = [], prevWord = "") {
    let rawAnchor = String(anchorText || "").trim();
    if (!rawAnchor) return null;
    // Strip stray leading word fragment before punctuation + citation digits (e.g. "ts   .11" -> "11", "ere  −12" -> "12")
    const dirtyLead = rawAnchor.match(/^[a-z]{1,6}\s+[.,;−–-](\d{1,4}[a-z]?[,;\])\-–—]*)$/i);
    if (dirtyLead) rawAnchor = dirtyLead[1];
    // Publishers often include the sentence-ending period in a link's
    // rectangle. It belongs to the sentence, not to the reference range.
    rawAnchor = rawAnchor.replace(/^(\[\s*\d[\d\s,;–—−-]*\])\s*[.,;:。；，]+$/, "$1");

    const plain = FulltextText.plain(translatedText);
    if (!plain) return null;

    const runs = FulltextText.runs(translatedText);
    const supRanges = [];
    let pos = 0;
    for (const run of runs) {
      const len = run.text.length;
      if (run.kind === "sup") supRanges.push({ start: pos, end: pos + len, text: run.text });
      pos += len;
    }
    const plainNoSup = runs.map(r => r.kind === "sup" ? " ".repeat(r.text.length) : r.text).join("");

    const overlapsUsed = (s, e) => usedRanges.some(([us, ue]) => Math.min(e, ue) > Math.max(s, us));
    const takeMatch = (s, e) => (e > s && !overlapsUsed(s, e)) ? { start: s, end: e } : null;

    // Context-promoted bare figure/table/eq anchors (e.g. MDPI "1a" preceded by "Figure")
    if (prevWord && /^(?:figs?(?:ures?)?\.?|schemes?|plates?|tables?|eqs?\.?)$/i.test(prevWord) &&
        /^(?:S?\d+[a-z]?|[IVX]+)(?:[a-z]|[.,)]|$)/i.test(rawAnchor)) {
      const promoted = matchLinkInTranslation(prevWord + " " + rawAnchor, translatedText, usedRanges, "");
      if (promoted) return promoted;
    }

    // Strategy 4 (checked before bare singleNum when explicit Fig/Table/Eq/Sec prefix): Cross-references
    const cleanRef = rawAnchor.replace(/^[(（[\[]+/, "").replace(/[\s,.;:()（）[\]]+$/, "");
    const figM = cleanRef.match(/^(?:figs?(?:ures?)?\.?|schemes?|plates?)\s*(S?\d+)(?:\s*\(?([a-z](?:\s*[-–—−,，、&]\s*\(?[a-z]\)?)*)\)?)?/i);
    if (figM) {
      const num = figM[1];
      const sub = (figM[2] || "").replace(/[()]/g, "").trim();
      const subPat = sub
        ? `(?:\\s*${sub.split(/\s*[-–—−,，、&]+\s*/).map(s => `[（(]?${s}[)）]?`).join("\\s*[-–—−,，、和与&]?\\s*")})?`
        : "";
      const re = new RegExp(`(?:图|圖|Fig(?:ure)?s?\\.?|Scheme|Plate)\\s*${num}(?!\\d)${subPat}`, "gi");
      for (const m of plainNoSup.matchAll(re)) {
        const hit = takeMatch(m.index, m.index + m[0].length);
        if (hit) return hit;
      }
    }
    const tblM = cleanRef.match(/^tables?\s*(S?\d+|[IVX]+)/i);
    if (tblM) {
      const rawNum = tblM[1];
      const arabic = romanMap.get(rawNum.toLowerCase());
      const numAlt = arabic ? `(?:${rawNum}(?![IVX])|${arabic}(?!\\d))` : `${rawNum}(?!\\d)`;
      const re = new RegExp(`(?:表|Tables?)\\s*${numAlt}`, "gi");
      for (const m of plainNoSup.matchAll(re)) {
        const hit = takeMatch(m.index, m.index + m[0].length);
        if (hit) return hit;
      }
    }
    const eqM = cleanRef.match(/^eqs?\.?\s*\(?(\d+[a-z]?)\)?/i);
    if (eqM) {
      const re = new RegExp(`(?:式|公式|Eqs?\\.?)\\s*[（(]?${eqM[1]}[)）]?`, "gi");
      for (const m of plainNoSup.matchAll(re)) {
        const hit = takeMatch(m.index, m.index + m[0].length);
        if (hit) return hit;
      }
    }
    const secM = cleanRef.match(/^sec(?:tion)?\.?\s*(\d+(?:\.\d+)*)$/i);
    if (secM) {
      const esc = secM[1].replace(/\./g, "\\.");
      const re = new RegExp(`(?:第\\s*${esc}\\s*节|Section\\s*${esc})`, "gi");
      for (const m of plain.matchAll(re)) {
        const hit = takeMatch(m.index, m.index + m[0].length);
        if (hit) return hit;
      }
    }

    // Strategy 1: Single numeric citation (e.g. "12", "[12]", "1,", "2)", "3-", "-5)", "32]")
    const singleNum = rawAnchor.match(/^\s*([\[(（,;.\-–—−]?)\s*(\d{1,4})\s*([\])）,;.\-–—−]?)\s*$/);
    if (singleNum) {
      const num = singleNum[2];
      const hadBrackets = /[\[(（]/.test(singleNum[1]) && /[\])）]/.test(singleNum[3]);
      const hadParens = /[（(]/.test(singleNum[1]) || /[)）]/.test(singleNum[3]);
      const numRE = new RegExp(`(?<!\\d)${num}(?!\\d)`);

      if (hadBrackets && !hadParens) {
        for (const m of plain.matchAll(/[\[［【]\s*(\d+)\s*[\]］】]/g)) {
          if (m[1] !== num) continue;
          const hit = takeMatch(m.index, m.index + m[0].length);
          if (hit) return hit;
        }
      }

      // 1a. Bracketed numeric citation spans: [12], [10, 12], [3-5]
      for (const bm of plain.matchAll(/[\[［【]\s*\d+(?:\s*[,，、–—−-]\s*\d+)*\s*[\]］】]/g)) {
        const inner = bm[0];
        const nm = numRE.exec(inner);
        if (!nm) continue;
        const onlyThis = inner.replace(/[\[\]［］【】\s]/g, "") === num;
        const s = onlyThis && hadBrackets ? bm.index : bm.index + nm.index;
        const e = onlyThis && hadBrackets ? bm.index + inner.length : s + num.length;
        const hit = takeMatch(s, e);
        if (hit) return hit;
      }

      // 1b. Superscript numeric spans: <sup>12</sup>, <sup>20)</sup>, <sup>3-5)</sup>
      for (const sup of supRanges) {
        if (!/^[\[\]()（）\d\s,，、–—−-]+$/.test(sup.text)) continue;
        const nm = numRE.exec(sup.text);
        if (!nm) continue;
        const s = sup.start + nm.index;
        const hit = takeMatch(s, s + num.length);
        if (hit) return hit;
      }

      // 1c. Parenthesized (12) / （12） / 12) when original anchor had parens
      if (hadParens) {
        const parenRE = new RegExp(`[（(]?\\s*(?:\\d+\\s*[,，–—−-]\\s*)*(${num})(?:\\s*[,，–—−-]\\s*\\d+)*\\s*[)）]`, "g");
        for (const pm of plain.matchAll(parenRE)) {
          const offset = pm[0].indexOf(pm[1]);
          const s = pm.index + offset;
          const hit = takeMatch(s, s + num.length);
          if (hit) return hit;
        }
      }

      // 1d. Named reference parentheticals: (Ref 1, 2), (Refs. 3-5), （参考文献 1, 2）, （文献 17）
      for (const rm of plain.matchAll(/[（(]\s*(?:Refs?\.?|参考文献|文献)\s*\d+(?:\s*[,，、–—−-]\s*\d+)*\s*[)）]/gi)) {
        const nm = numRE.exec(rm[0]);
        if (!nm) continue;
        const s = rm.index + nm.index;
        const hit = takeMatch(s, s + num.length);
        if (hit) return hit;
      }
      return null;
    }

    // Strategy 2: Multi-number citation (e.g. "[12, 13]", "12–15", "1,2)")
    const multiNum = rawAnchor.match(/^\s*[\[（(]?\s*(\d+(?:\s*[,，、–—−-]\s*\d+)+)\s*[\]）).,;]*\s*$/);
    if (multiNum) {
      const norm = s => s.replace(/[–—−-]/g, "-").replace(/[,，、]\s*/g, ",").replace(/\s+/g, "");
      const target = norm(multiNum[1]);
      for (const bm of plain.matchAll(/[\[［【]\s*\d+(?:\s*[,，、–—−-]\s*\d+)+\s*[\]］】]/g)) {
        if (norm(bm[0].slice(1, -1)) === target) {
          const hit = takeMatch(bm.index, bm.index + bm[0].length);
          if (hit) return hit;
        }
      }
      for (const sup of supRanges) {
        if (norm(sup.text.replace(/[()（）\[\]]/g, "")) === target) {
          const hit = takeMatch(sup.start, sup.end);
          if (hit) return hit;
        }
      }
      const nums = target.split(",");
      if (nums.length >= 2 && nums.every(n => /^\d+$/.test(n))) {
        const splitRE = new RegExp(nums.map(n => `[\\[［【]\\s*${n}\\s*[\\]］】]`).join("(?:\\s*[,，、]\\s*|\\s*)"), "g");
        for (const sm of plain.matchAll(splitRE)) {
          const hit = takeMatch(sm.index, sm.index + sm[0].length);
          if (hit) return hit;
        }
      }
      for (const rm of plain.matchAll(/[（(]\s*(?:Refs?\.?|参考文献|文献)\s*(\d+(?:\s*[,，、–—−-]\s*\d+)*)\s*[)）]/gi)) {
        if (norm(rm[1]) === target) {
          const hit = takeMatch(rm.index, rm.index + rm[0].length);
          if (hit) return hit;
        }
      }
      return null;
    }

    // Strategy 3: Author-year citation (e.g. "(Smith et al., 2020)")
    const yearMatch = rawAnchor.match(/\b((?:19|20)\d{2}[a-z]?)\b/i);
    if (yearMatch) {
      const year = yearMatch[1];
      const words = rawAnchor.match(/([A-Z][\p{L}'-]{1,24})/gu) || [];
      const surname = words.find(w => !/^(?:In|See|Refs?|Cf|And|The|For|From|By|As|At|To|On|Of)$/i.test(w)) || words[0] || "";
      const candidates = [];
      const yearRE = new RegExp(`(?<!\\d)${year.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\da-z])`, "gi");
      for (const ym of plain.matchAll(yearRE)) {
        if (overlapsUsed(ym.index, ym.index + ym[0].length)) continue;
        const prefix = plain.slice(Math.max(0, ym.index - 40), ym.index);
        let s = ym.index, e = ym.index + ym[0].length;
        let score = 0;
        if (surname) {
          const idx = prefix.toLowerCase().lastIndexOf(surname.toLowerCase());
          if (idx >= 0) {
            score += 10;
            s = Math.max(0, ym.index - 40) + idx;
          }
        }
        if (/(?:等人|等|et\s+al\.?)/i.test(prefix)) score += 3;
        if ((s > 0 && (plain[s - 1] === "(" || plain[s - 1] === "（")) &&
            (plain[e] === ")" || plain[e] === "）")) {
          s--;
          e++;
        }
        candidates.push({ start: s, end: e, score });
      }
      if (candidates.length) {
        candidates.sort((a, b) => b.score - a.score || a.start - b.start);
        return { start: candidates[0].start, end: candidates[0].end };
      }
    }

    // Strategy 5: Literal / URL / DOI match
    if (rawAnchor.length >= 3) {
      const lowerPlain = plain.toLowerCase();
      const lowerNeedle = rawAnchor.toLowerCase();
      let from = 0;
      while (from < lowerPlain.length) {
        const idx = lowerPlain.indexOf(lowerNeedle, from);
        if (idx < 0) break;
        const hit = takeMatch(idx, idx + rawAnchor.length);
        if (hit) return hit;
        from = idx + 1;
      }
    }
    return null;
  }

  function readRect(annot) {
    const { PDFName, PDFArray, PDFNumber } = PDFLib;
    const arr = annot.lookupMaybe(PDFName.of("Rect"), PDFArray);
    if (!arr || arr.size() !== 4) return null;
    const nums = [];
    for (let i = 0; i < 4; i++) {
      const v = arr.lookup(i);
      if (!(v instanceof PDFNumber)) return null;
      nums.push(v.asNumber());
    }
    return nums;
  }

  function buildValidDestinations(doc) {
    const { PDFName, PDFArray, PDFDict, PDFRef, PDFNumber, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const pageRefs = new Set();
    const namedDests = new Map();
    if (!doc || typeof doc.getPages !== "function") return { pageRefs, namedDests };
    for (const p of doc.getPages()) {
      if (p?.ref) pageRefs.add(String(p.ref));
    }
    const resolveDestArray = obj => {
      if (!obj) return null;
      let target = obj;
      if (target instanceof PDFDict) target = target.lookup(n("D"));
      if (!(target instanceof PDFArray) || target.size() < 1) return null;
      const p0 = target.get(0);
      if (p0 instanceof PDFRef) return pageRefs.has(String(p0)) ? target : null;
      if (p0 instanceof PDFNumber) {
        const idx = p0.asNumber();
        return idx >= 0 && idx < pageRefs.size ? target : null;
      }
      return null;
    };
    const destDict = doc.catalog?.lookupMaybe?.(n("Dests"), PDFDict);
    if (destDict) {
      for (const [k] of destDict.entries()) {
        const key = typeof k.decodeText === "function" ? k.decodeText() : String(k).replace(/^\//, "");
        const arr = resolveDestArray(destDict.lookup(k));
        if (key && arr) namedDests.set(key, arr);
      }
    }
    const namesDict = doc.catalog?.lookupMaybe?.(n("Names"), PDFDict);
    const destTree = namesDict?.lookupMaybe?.(n("Dests"), PDFDict);
    if (destTree) {
      const visited = new Set();
      const walk = node => {
        if (!node || visited.has(node)) return;
        visited.add(node);
        const pairs = node.lookupMaybe(n("Names"), PDFArray);
        if (pairs) {
          for (let i = 0; i + 1 < pairs.size(); i += 2) {
            const kObj = pairs.lookup(i);
            const key = (kObj instanceof PDFString || kObj instanceof PDFHexString) ? kObj.decodeText() : "";
            const arr = resolveDestArray(pairs.lookup(i + 1));
            if (key && arr) namedDests.set(key, arr);
          }
        }
        const kids = node.lookupMaybe(n("Kids"), PDFArray);
        if (kids) {
          for (let i = 0; i < kids.size(); i++) walk(kids.lookupMaybe(i, PDFDict));
        }
      };
      walk(destTree);
    }
    return { pageRefs, namedDests };
  }

  function hasValidTarget(annot, docInfo) {
    const { PDFName, PDFDict, PDFArray, PDFRef, PDFNumber, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const validDest = val => {
      if (!val) return false;
      if (val instanceof PDFArray) {
        if (val.size() < 1) return false;
        if (!docInfo) return true;
        const p0 = val.get(0);
        if (p0 instanceof PDFRef) return docInfo.pageRefs.has(String(p0));
        if (p0 instanceof PDFNumber) return p0.asNumber() >= 0 && p0.asNumber() < docInfo.pageRefs.size;
        return false;
      }
      if (val instanceof PDFString || val instanceof PDFHexString) {
        const key = val.decodeText();
        if (!key) return false;
        return !docInfo || docInfo.namedDests.has(key);
      }
      if (val instanceof PDFName) {
        const key = typeof val.decodeText === "function" ? val.decodeText() : String(val).replace(/^\//, "");
        if (!key) return false;
        return !docInfo || docInfo.namedDests.has(key);
      }
      return false;
    };
    if (annot.has(n("Dest"))) return validDest(annot.lookup(n("Dest")));
    const act = annot.lookupMaybe(n("A"), PDFDict);
    if (!act) return false;
    const s = String(act.get(n("S")));
    if (s === "/URI") {
      const uriObj = act.lookup(n("URI"));
      const uri = (uriObj instanceof PDFString || uriObj instanceof PDFHexString) ? uriObj.decodeText().trim() : "";
      return !!uri && !/^https?:\/\/sfb\.invalid\//i.test(uri);
    }
    if (s === "/GoTo") return validDest(act.lookup(n("D")));
    if (s === "/GoToR") return act.has(n("F")) && act.has(n("D"));
    return s === "/Named" || s === "/Launch";
  }

  function destSignature(annot) {
    const { PDFName, PDFDict, PDFArray, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    try {
      const ser = v => {
        if (!v) return "";
        if (v instanceof PDFString || v instanceof PDFHexString) return "S:" + v.decodeText();
        if (v instanceof PDFArray) return "Arr:" + v.toString();
        return String(v);
      };
      const rawDest = annot.lookup(n("Dest"));
      if (rawDest) return "D:" + ser(rawDest);
      const act = annot.lookup(n("A"));
      if (!(act instanceof PDFDict)) return "";
      const s = String(act.get(n("S")));
      if (s === "/URI") return "U:" + ser(act.lookup(n("URI")));
      if (s === "/GoTo" || s === "/GoToR") return "G:" + ser(act.lookup(n("D")));
      return "A:" + s;
    } catch {
      return "";
    }
  }

  function isCaptionBlock(plainText) {
    const t = String(plainText || "").trim();
    if (!/^(?:图|圖|表|Fig(?:ure)?\.?|Table|Scheme|Plate)\s*(?:S?\d+|[IVX]+)/i.test(t)) return false;
    if (/^(?:图|圖|表)\s*(?:S?\d+|[IVX]+)(?:\s*[（(]?[a-z][)）]?)?\s*(?:显示|表明|给出|展示|对比|比较|总结|说明|描述|绘制|列出|揭示|证实|反映|呈现|证明|报告|中|为|是|的)/i.test(t)) return false;
    if (/^(?:Fig(?:ure)?\.?|Table)\s*(?:S?\d+|[IVX]+)(?:\s*\(?[a-z]\)?)?\s+(?:shows?|lists?|presents?|illustrates?|compares?|summarizes?|depicts?|gives?|is|are|was|were|confirms?|displays?|demonstrates?|exhibits?)\b/i.test(t)) return false;
    return true;
  }

  // A short heading may be the entire anchor of an internal navigation
  // link. Its translation often shares no verbatim words with the source.
  function wholeHeadingRange(block, translated, rect) {
    if (block.lines?.length !== 1 || block.isEquationBlock ||
        (block.flowGroup && block.flowGroup.parts?.length !== 1)) return null;
    const line = block.lines[0];
    if (!(line.bold || line.printBold || block.bold || block.size >= 11) || !line.rect || line.equation) return null;
    const [x,y,r,b] = line.rect;
    const text = FulltextText.plain(translated);
    if (!text.trim() || text.length > 100 || rectOverlapArea(rect,line.rect) < Math.max(1,(r-x)*(b-y))*.8) return null;
    return { start:0, end:text.length };
  }

  // The same number can occur inside a different citation in a neighbouring
  // column. When the original was a complete bracketed token, a whole-token
  // match outranks a partial local hit, even across a page boundary.
  function exactCitation(anchor,text) {
    const norm=s=>s.replace(/[\s]/g,"").replace(/[，、]/g,",").replace(/[–—−]/g,"-")
      .replace(/[［【]/g,"[").replace(/[］】]/g,"]");
    const token=norm(anchor).replace(/[.,;:。；，]+$/,"");
    return /^\[\d+(?:[,-]\d+)*\]$/.test(token) && norm(FulltextText.plain(text)).includes(token);
  }

  // A sentence that crosses a page can be placed entirely on either
  // side. Reserve local occurrences first (the same citation may recur
  // several times), then move only unmatched anchors inside this group.
  function distributeCitations(parts,texts,anchors) {
    const used=parts.map(()=>[]), moved=[], unmatched=[];
    const take=(a,j)=>{
      const hit=matchLinkInTranslation(a.text,texts[j],used[j],a.prevWord);
      if(!hit)return false;
      used[j].push([hit.start,hit.end]);
      if(parts[j].number!==parts[a.from].number)moved.push({anchor:a,to:j,range:hit});
      return true;
    };
    for(const a of anchors) {
      const elsewhere=!exactCitation(a.text,texts[a.from]) && texts.some(t=>exactCitation(a.text,t));
      if(elsewhere || !take(a,a.from))unmatched.push(a);
    }
    for(const a of unmatched){
      const from=parts[a.from].number;
      const order=parts.map((_,i)=>i).sort((i,j)=>
        Number(exactCitation(a.text,texts[j]))-Number(exactCitation(a.text,texts[i])) ||
        Math.abs(parts[i].number-from)-Math.abs(parts[j].number-from));
      order.some(j=>take(a,j));
    }
    return moved;
  }

  function flowCitations(pages,originals,docInfo) {
    const cache=new Map();
    function pageLinks(number) {
      if(cache.has(number))return cache.get(number);
      const {PDFName,PDFArray,PDFDict}=PDFLib;
      const n=k=>PDFName.of(k), layout=pages[number].layout;
      const links=originals[number].node.lookupMaybe(n("Annots"),PDFArray), entries=[];
      for(let i=0;i<(links?.size()||0);i++){
        const old=links.lookupMaybe(i,PDFDict);
        if(!old || String(old.get(n("Subtype")))!=="/Link" ||
          !(old.has(n("Dest")) || String(old.lookupMaybe(n("A"),PDFDict)?.get(n("S")))==="/GoTo") ||
          !hasValidTarget(old,docInfo))continue;
        const rect=readRect(old);
        if(!rect)continue;
        const r=pdfToDisplayRect(rect,layout.transform);
        if(r[2]-r[0]<1.2 || r[3]-r[1]<1.2)continue;
        entries.push({rect:r,old,id:"C"+number+"_"+i});
      }
      cache.set(number,entries);
      return entries;
    }
    return ({parts},texts)=>{
      if(!parts.some(p=>p.number!==parts[0].number))return;
      const anchors=[], seen=new Set();
      for(const [from,{number,block}] of parts.entries()){
        if(!block?.rect)continue;
        for(const a of pageLinks(number)){
          const [x,y,r,b]=a.rect;
          if(seen.has(a.id) || rectOverlapArea(a.rect,block.rect)<(r-x)*(b-y)*.30)continue;
          const ctx=extractAnchorContext(a.rect,block,pages[number].layout.lines);
          if(!/^[\[.,;]?\s*\d{1,4}(?:\s*[,–−-]\s*\d{1,4})*[\].,;]?$/.test(ctx.text) ||
             /^(?:figs?(?:ures?)?|tables?|eqs?|sec)\.?$/i.test(ctx.prevWord))continue;
          anchors.push({...a,from,...ctx});
          seen.add(a.id);
        }
      }
      for(const {anchor,to,range} of distributeCitations(parts,texts,anchors)){
        const block=parts[to].block;
        if(!block)continue;
        (block.movedCitations??=[]).push({old:anchor.old,id:anchor.id,range,text:texts[to]});
      }
    };
  }

  // A target can legitimately be cited twice in a single figure caption.
  // Only join pieces of a wrapped link at adjacent line edges. In particular,
  // two self-contained reference numbers are never half of one link.
  function wrappedAnchor(prev,cur,block,lines) {
    const a=prev.sampleRect||prev.dispRect, b=cur.dispRect;
    const em=block.size || Math.max(a[3]-a[1],b[3]-b[1]);
    const dy=(b[1]+b[3]-a[1]-a[3])/2;
    if(dy<.48*em || dy>1.91*em || b[0]>=a[0])return false;
    const left=extractAnchorContext(a,block,lines).text;
    const right=extractAnchorContext(b,block,lines).text;
    const whole=s=>/^(?:\d{1,4}|\[[\d,\s–—−-]+\])[.,;:]?$/.test(s);
    if(whole(left) && whole(right))return false;
    if (/\[\d[\d,\s–—−-]*$/.test(left) && /^[\d,\s–—−-]+\]/.test(right))return true;
    const box=block.rect||block.box;
    return !!box && a[2]>=box[2]-em*3.5 && b[0]<=box[0]+em*3.5;
  }

  function planPageLinks(doc, source, twin, layout, replacements, mediaTargets, docInfo) {
    const { PDFName, PDFArray, PDFDict } = PDFLib;
    const n = val => PDFName.of(val);
    const annots = source.node.lookupMaybe(n("Annots"), PDFArray);
    const erasedReps = (replacements || []).filter(r =>
      !r.isEquation && !r.block?.isEquationBlock && Array.isArray(r.block?.rect));
    const textReps = erasedReps.filter(r => r.placed?.text && r.placed?.style);

    const staleNames = new Set();
    const pendingByRep = new Map();
    const synthByRep = new Map();
    const usedByRep = new Map();
    const linkRects = [];
    let synthSeq = 0;

    if (annots) {
      const entriesByRep = new Map();
      for (let i = 0; i < annots.size(); i++) {
        const old = annots.lookupMaybe(i, PDFDict);
        if (!old || String(old.get(n("Subtype"))) !== "/Link") continue;
        const pdfRect = readRect(old);
        if (!pdfRect) continue;
        const dispRect = pdfToDisplayRect(pdfRect, layout.transform);
        const w = dispRect[2] - dispRect[0], h = dispRect[3] - dispRect[1];
        const linkArea = Math.max(1, w * h);
        const cx = (dispRect[0] + dispRect[2]) / 2, cy = (dispRect[1] + dispRect[3]) / 2;
        const valid = hasValidTarget(old, docInfo);
        const staleKey = "bilingual-" + twin.ref.objectNumber + "-" + source.ref.objectNumber + "-" + i;

        // Strip degenerate sub-1.2pt margin anchors everywhere, and strip dead
        // unresolvable links outside replaced blocks too.
        if (w < 1.2 || h < 1.2) {
          staleNames.add(staleKey);
          continue;
        }

        let targetRep = null, bestOverlap = 0;
        for (const rep of erasedReps) {
          const br = rep.block.rect;
          const bx = rep.block.box || br;
          const ov = Math.max(rectOverlapArea(dispRect, br), rectOverlapArea(dispRect, bx));
          const inside = (cx >= br[0] - 2 && cx <= br[2] + 2 && cy >= br[1] - 2 && cy <= br[3] + 2) ||
            (cx >= bx[0] - 2 && cx <= bx[2] + 2 && cy >= bx[1] - 2 && cy <= bx[3] + 2);
          if ((ov / linkArea > 0.2 || inside) && ov >= bestOverlap) {
            bestOverlap = ov;
            targetRep = rep;
          }
        }
        if (!targetRep) {
          if (!valid) staleNames.add(staleKey);
          continue;
        }
        // Always remove old English-coordinate /Link from replaced (including emptied) blocks so ghost links never remain.
        staleNames.add(staleKey);

        if (!entriesByRep.has(targetRep)) entriesByRep.set(targetRep, []);
        entriesByRep.get(targetRep).push({
          linkIdx: i, old, dispRect, sampleRect: dispRect, cx, cy, targetRep, valid, sig: destSignature(old)
        });
      }

      for (const [targetRep, rawEntries] of entriesByRep) {
        const merged = [];
        for (const cur of rawEntries) {
          const prev = merged.at(-1);
          if (prev && cur.sig && prev.sig === cur.sig) {
            const sameLineOverlap = Math.abs(cur.cy - prev.cy) < 6 &&
              cur.dispRect[0] <= prev.dispRect[2] + 4 && prev.dispRect[0] <= cur.dispRect[2] + 4;
            const wrappedNextLine = !sameLineOverlap && wrappedAnchor(prev,cur,targetRep.block,layout.lines);
            if (sameLineOverlap || wrappedNextLine) {
              const ctxPrev = extractAnchorContext(prev.dispRect, targetRep.block, layout.lines);
              const ctxCur = extractAnchorContext(cur.dispRect, targetRep.block, layout.lines);
              prev.mergedText = ((prev.mergedText || ctxPrev.text) + " " + ctxCur.text).trim();
              prev.mergedPrevWord = prev.mergedPrevWord || ctxPrev.prevWord;
              if (wrappedNextLine) prev.sampleRect = cur.dispRect;
              prev.dispRect = [
                Math.min(prev.dispRect[0], cur.dispRect[0]),
                Math.min(prev.dispRect[1], cur.dispRect[1]),
                Math.max(prev.dispRect[2], cur.dispRect[2]),
                Math.max(prev.dispRect[3], cur.dispRect[3])
              ];
              prev.cx = (prev.dispRect[0] + prev.dispRect[2]) / 2;
              prev.cy = (prev.dispRect[1] + prev.dispRect[3]) / 2;
              continue;
            }
          }
          merged.push(cur);
        }

        for (const entry of merged) {
          const ctxInfo = entry.mergedText
            ? { text: entry.mergedText, prevWord: entry.mergedPrevWord || "" }
            : extractAnchorContext(entry.dispRect, targetRep.block, layout.lines);
          const anchorText = ctxInfo.text;
          const prevWord = ctxInfo.prevWord;
          if (!anchorText) continue;

          const mediaKey = mediaKeyFromText(anchorText) || (prevWord ? mediaKeyFromText(prevWord + " " + anchorText) : null);
          const repairTarget = !entry.valid && mediaKey ? mediaTargets?.get(mediaKey) : null;
          if (!entry.valid && !repairTarget) continue;

          const tryOrder = [];
          if (targetRep.placed?.text && targetRep.placed?.style) tryOrder.push(targetRep);
          if (targetRep.block?.flowGroup) {
            for (const r of textReps) {
              if (r !== targetRep && r.block?.flowGroup === targetRep.block.flowGroup) tryOrder.push(r);
            }
          }
          if(tryOrder.length>1)tryOrder.sort((a,b)=>
            Number(exactCitation(anchorText,b.placed.text))-Number(exactCitation(anchorText,a.placed.text)));

          for (const rep of tryOrder) {
            const used = usedByRep.get(rep) || [];
            let match = matchLinkInTranslation(anchorText, rep.placed.text, used, prevWord);
            if (!match && rep===targetRep && !used.length && rawEntries.length===1 && entry.valid &&
                (entry.old.has(n("Dest")) || String(entry.old.lookupMaybe(n("A"), PDFDict)?.get(n("S")))==="/GoTo")) {
              match = wholeHeadingRange(rep.block, rep.placed.text, entry.dispRect);
            }
            if (match) {
              used.push([match.start, match.end]);
              usedByRep.set(rep, used);
              const id = "L" + entry.linkIdx;
              const linkKey = "P" + entry.linkIdx;
              linkRects.push({ id, rect: entry.sampleRect || entry.dispRect });
              if (!pendingByRep.has(rep)) pendingByRep.set(rep, []);
              pendingByRep.get(rep).push({
                linkIdx: entry.linkIdx, id, linkKey, old: entry.old, range: match, repairTarget,
                isCitationOrMedia: !/^(?:https?:|mailto:|www\.)/i.test(anchorText)
              });
              break;
            }
          }
        }
      }
    }

    for(const rep of textReps){
      for(const citation of rep.block.movedCitations||[]){
        const {old,id,range,text}=citation;
        const used=usedByRep.get(rep)||[];
        if(rep.placed.text!==text || used.some(([a,b])=>range.start<b && range.end>a))continue;
        used.push([range.start,range.end]);
        usedByRep.set(rep,used);
        if(!pendingByRep.has(rep))pendingByRep.set(rep,[]);
        pendingByRep.get(rep).push({linkIdx:id,id,linkKey:id,old,range,isCitationOrMedia:true});
      }
    }
    // Synthesize missing Figure / Table cross-reference links in non-caption prose blocks
    if (mediaTargets?.size && textReps.length) {
      const figRefRE = /(?:图|圖|Fig(?:ure)?\.?|Scheme|Plate)\s*(S?\d+)(?!\d)(?:\s*[（(]?[a-z](?:\s*[-–—−,，、和与]\s*[（(]?[a-z][)）]?)*[)）]?)?/gi;
      const tblRefRE = /(?:表|Table)\s*(S?\d+(?!\d)|[IVX]+(?![IVX]))/gi;
      for (const rep of textReps) {
        const plain = FulltextText.plain(rep.placed.text);
        if (isCaptionBlock(plain) || isCaptionBlock(FulltextText.plain(rep.block.text || ""))) continue;
        // Replace superscript runs with equal-length spaces so "表1<sup>2</sup>" matches "表1", never "表12".
        const plainNoSup = FulltextText.runs(rep.placed.text)
          .map(r => r.kind === "sup" ? " ".repeat(r.text.length) : r.text)
          .join("");
        const used = usedByRep.get(rep) || [];
        const addSynth = (start, end, target) => {
          if (used.some(([us, ue]) => Math.min(end, ue) > Math.max(start, us))) return;
          used.push([start, end]);
          usedByRep.set(rep, used);
          if (!synthByRep.has(rep)) synthByRep.set(rep, []);
          synthByRep.get(rep).push({ range: { start, end }, target, linkKey: "S" + (synthSeq++) });
        };
        for (const m of plainNoSup.matchAll(figRefRE)) {
          const target = mediaTargets.get("fig:" + m[1].toLowerCase());
          if (target) addSynth(m.index, m.index + m[0].length, target);
        }
        for (const m of plainNoSup.matchAll(tblRefRE)) {
          const rawNum = m[1].toLowerCase();
          const target = mediaTargets.get("table:" + (romanMap.get(rawNum) || rawNum));
          if (target) addSynth(m.index, m.index + m[0].length, target);
        }
      }
    }

    return { staleNames, pendingByRep, synthByRep, linkRects };
  }

  function decorateBlockHTML(text, styledSpans, hint) {
    if (!Array.isArray(styledSpans) || !styledSpans.length) return FulltextText.html(text,hint);
    const sorted = styledSpans.slice().sort((a, b) => a.start - b.start);
    let offset = 0;

    const renderTextWithSpans = (runText, tag, baseStyle) => {
      const start = offset, end = offset + runText.length;
      offset = end;
      const hits = sorted.filter(sp => sp.end > start && sp.start < end);
      const wrapTag = content => tag ? `<${tag} style="${baseStyle}">${content}</${tag}>` : content;
      if (!hits.length) return wrapTag(escapeHTML(runText));
      let cur = start, out = "";
      for (const sp of hits) {
        const s0 = Math.max(cur, sp.start), s1 = Math.min(end, sp.end);
        if (s0 > cur) out += wrapTag(escapeHTML(runText.slice(cur - start, s0 - start)));
        if (s1 > s0) {
          const css = [];
          if (sp.color) css.push(`color:${sp.color}`);
          if (sp.bg) css.push(`background-color:${sp.bg};border-radius:1.5pt`);
          if (sp.underline) css.push("text-decoration:underline");
          const raw = escapeHTML(runText.slice(s0 - start, s1 - start));
          if (sp.linkKey) {
            const styleAttr = css.length ? ` style="${css.join(";")}"` : "";
            const anchor = `<a class="sfb-lk" href="https://sfb.invalid/link/${encodeURIComponent(sp.linkKey)}"${styleAttr}>${raw}</a>`;
            out += wrapTag(anchor);
          } else {
            const inner = wrapTag(raw);
            out += css.length ? `<span style="${css.join(";")}">${inner}</span>` : inner;
          }
        }
        cur = Math.max(cur, s1);
      }
      if (cur < end) out += wrapTag(escapeHTML(runText.slice(cur - start)));
      return out;
    };

    return FulltextText.composeHTML(text,hint,renderTextWithSpans,n=>{offset+=n;});
  }

  function extractPrintedLinkRects(printed, layout) {
    const map = new Map();
    if (!printed || !layout || typeof printed.getPageCount !== "function" || printed.getPageCount() < 1) return map;
    const { PDFName, PDFArray, PDFDict, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const page = printed.getPage(0);
    const annots = page?.node?.lookupMaybe?.(n("Annots"), PDFArray);
    if (!annots) return map;
    const { width: pw, height: ph } = page.getSize();
    if (!(pw > 0 && ph > 0)) return map;
    const sx = layout.width / pw, sy = layout.height / ph;
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookupMaybe(i, PDFDict);
      if (!annot || String(annot.get(n("Subtype"))) !== "/Link") continue;
      const act = annot.lookupMaybe(n("A"), PDFDict);
      if (!act || String(act.get(n("S"))) !== "/URI") continue;
      const uriObj = act.lookup(n("URI"));
      const uri = (uriObj instanceof PDFString || uriObj instanceof PDFHexString) ? uriObj.decodeText() : "";
      const m = uri.match(/^https:\/\/sfb\.invalid\/link\/([^/?#]+)/i);
      if (!m) continue;
      const rect = readRect(annot);
      if (!rect) continue;
      const key = decodeURIComponent(m[1]);
      const x0 = Math.min(rect[0], rect[2]) * sx;
      const x1 = Math.max(rect[0], rect[2]) * sx;
      const y0 = (ph - Math.max(rect[1], rect[3])) * sy;
      const y1 = (ph - Math.min(rect[1], rect[3])) * sy;
      if (x1 - x0 < 0.5 || y1 - y0 < 0.5) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push([x0, y0, x1, y1]);
    }
    // Merge adjacent same-line font-segment rects emitted for a single linkKey (e.g. CJK + Latin).
    for (const [key, list] of map) {
      if (list.length <= 1) continue;
      list.sort((a, b) => (Math.abs(a[1] - b[1]) > 2 ? a[1] - b[1] : a[0] - b[0]));
      const merged = [list[0].slice()];
      for (let i = 1; i < list.length; i++) {
        const prev = merged.at(-1), cur = list[i];
        const vOv = Math.min(prev[3], cur[3]) - Math.max(prev[1], cur[1]);
        const minH = Math.min(prev[3] - prev[1], cur[3] - cur[1]);
        if (vOv > minH * 0.4 && Math.max(prev[0], cur[0]) <= Math.min(prev[2], cur[2]) + 4) {
          prev[0] = Math.min(prev[0], cur[0]);
          prev[1] = Math.min(prev[1], cur[1]);
          prev[2] = Math.max(prev[2], cur[2]);
          prev[3] = Math.max(prev[3], cur[3]);
        } else {
          merged.push(cur.slice());
        }
      }
      map.set(key, merged);
    }
    return map;
  }

  function applyPageLinks(doc, source, twin, layout, plan, typesetter, printedRects) {
    const { PDFName, PDFArray, PDFDict, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const hasPrinted = printedRects instanceof Map && printedRects.size > 0;
    if (!plan || (!hasPrinted && !typesetter?.locateSpans)) return { relocated: 0, synthesized: 0 };

    const resolveRects = (rep, items) => {
      const result = new Array(items.length);
      const fallbackIdx = [];
      for (let idx = 0; idx < items.length; idx++) {
        const key = items[idx].linkKey;
        const hit = key && hasPrinted ? printedRects.get(key) : null;
        if (Array.isArray(hit) && hit.length) result[idx] = { rects: hit, exact: true };
        else fallbackIdx.push(idx);
      }
      if (fallbackIdx.length && typesetter?.locateSpans) {
        const fbRanges = fallbackIdx.map(i => items[i].range);
        const fbRects = typesetter.locateSpans(rep.block, rep.placed.text, rep.placed.style, fbRanges);
        for (let k = 0; k < fallbackIdx.length; k++) {
          result[fallbackIdx[k]] = { rects: fbRects[k], exact: false };
        }
      }
      return result;
    };

    let relocated = 0, synthesized = 0;
    for (const [rep, items] of plan.pendingByRep) {
      const resolved = resolveRects(rep, items);
      for (let idx = 0; idx < items.length; idx++) {
        const entry = resolved[idx];
        const rects = entry?.rects;
        if (!Array.isArray(rects) || !rects.length) continue;
        const padX = entry.exact ? 0.6 : 1.2, padY = entry.exact ? 0.4 : 0.8;
        const { linkIdx, old, repairTarget } = items[idx];
        for (let rIdx = 0; rIdx < rects.length; rIdx++) {
          const [dx0, dy0, dx1, dy1] = rects[rIdx];
          const newPdfRect = displayToPdfRect([dx0 - padX, dy0 - padY, dx1 + padX, dy1 + padY], layout.transform);
          const copy = old.clone(doc.context);
          copy.set(n("P"), twin.ref);
          copy.set(n("Rect"), doc.context.obj(newPdfRect));
          copy.delete(n("QuadPoints"));
          copy.delete(n("AP"));
          copy.delete(n("Popup"));
          copy.delete(n("Parent"));
          copy.delete(n("IRT"));
          if (repairTarget) {
            copy.delete(n("Dest"));
            copy.set(n("A"), doc.context.obj({
              S: n("GoTo"),
              D: [repairTarget.pageRef, n("XYZ"), repairTarget.pdfX, repairTarget.pdfY, null]
            }));
          }
          copy.set(n("NM"), PDFHexString.fromText("bilingual-reloc-" + twin.ref.objectNumber + "-" + linkIdx + "-" + rIdx));
          twin.node.addAnnot(doc.context.register(copy));
        }
        relocated++;
      }
    }

    if (plan.staleNames.size) {
      const twinAnnots = twin.node.lookupMaybe(n("Annots"), PDFArray);
      if (twinAnnots) {
        for (let k = twinAnnots.size() - 1; k >= 0; k--) {
          const a = twinAnnots.lookupMaybe(k, PDFDict);
          const nm = a?.get(n("NM"));
          if (nm && typeof nm.decodeText === "function" && plan.staleNames.has(nm.decodeText())) {
            twinAnnots.remove(k);
          }
        }
      }
    }

    for (const [rep, items] of plan.synthByRep) {
      const resolved = resolveRects(rep, items);
      for (let idx = 0; idx < items.length; idx++) {
        const entry = resolved[idx];
        const rects = entry?.rects;
        if (!Array.isArray(rects) || !rects.length) continue;
        const padX = entry.exact ? 0.6 : 1.0, padY = entry.exact ? 0.4 : 0.6;
        const { target } = items[idx];
        for (let rIdx = 0; rIdx < rects.length; rIdx++) {
          const [dx0, dy0, dx1, dy1] = rects[rIdx];
          const newPdfRect = displayToPdfRect([dx0 - padX, dy0 - padY, dx1 + padX, dy1 + padY], layout.transform);
          const linkDict = doc.context.obj({
            Type: n("Annot"),
            Subtype: n("Link"),
            P: twin.ref,
            Rect: newPdfRect,
            Border: [0, 0, 0],
            A: { S: n("GoTo"), D: [target.pageRef, n("XYZ"), target.pdfX, target.pdfY, null] },
            NM: PDFHexString.fromText("bilingual-synth-" + twin.ref.objectNumber + "-" + synthesized + "-" + rIdx)
          });
          twin.node.addAnnot(doc.context.register(linkDict));
        }
        synthesized++;
      }
    }

    return { relocated, synthesized };
  }

  // Remap internal GoTo / Dest targets on twin (translated) pages so links on
  // Chinese pages jump to the corresponding Chinese twin page (and Spread right
  // panel), while leaving original pages and catalog /Dests completely untouched.
  function remapTwinInternalLinks(doc, twinPages, origToTwinRef, docInfo) {
    if (!doc || !Array.isArray(twinPages) || !origToTwinRef?.size) return 0;
    const { PDFName, PDFArray, PDFDict, PDFRef, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const remapArray = arr => {
      if (!(arr instanceof PDFArray) || arr.size() < 1) return null;
      const first = arr.get(0);
      if (!(first instanceof PDFRef)) return null;
      const mapped = origToTwinRef.get(String(first));
      if (!mapped) return null;
      const next = PDFArray.withContext(doc.context);
      next.push(mapped);
      for (let i = 1; i < arr.size(); i++) next.push(arr.get(i));
      return next;
    };
    function namedTarget(key) {
      const fix=docInfo?.repairs?.get(key);
      if(fix){
        const ref=origToTwinRef.get(String(fix.pageRef));
        if(ref)return doc.context.obj([ref,n("XYZ"),fix.pdfX,fix.pdfY,null]);
      }
      const arr=docInfo?.namedDests?.get(key);
      return arr ? remapArray(arr) : null;
    }
    const resolveAndRemap = val => {
      if (!val) return null;
      if (val instanceof PDFArray) return remapArray(val);
      if (val instanceof PDFString || val instanceof PDFHexString) {
        return namedTarget(val.decodeText());
      }
      if (val instanceof PDFName) {
        const key = typeof val.decodeText === "function" ? val.decodeText() : String(val).replace(/^\//, "");
        return namedTarget(key);
      }
      return null;
    };
    let remapped = 0;
    for (const twin of twinPages) {
      const annots = twin?.node?.lookupMaybe?.(n("Annots"), PDFArray);
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = annots.lookupMaybe(i, PDFDict);
        if (!annot || String(annot.get(n("Subtype"))) !== "/Link") continue;
        if (annot.has(n("Dest"))) {
          const next = resolveAndRemap(annot.lookup(n("Dest")));
          if (next) {
            annot.set(n("Dest"), next);
            remapped++;
          }
          continue;
        }
        const act = annot.lookupMaybe(n("A"), PDFDict);
        if (act && String(act.get(n("S"))) === "/GoTo") {
          const next = resolveAndRemap(act.lookup(n("D")));
          if (next) {
            const actCopy = act.clone(doc.context);
            actCopy.set(n("D"), next);
            annot.set(n("A"), actCopy);
            remapped++;
          }
        }
      }
    }
    return remapped;
  }

  function relocatePageLinks(doc, source, twin, layout, replacements, typesetter) {
    const docInfo = buildValidDestinations(doc);
    const plan = planPageLinks(doc, source, twin, layout, replacements, null, docInfo);
    return applyPageLinks(doc, source, twin, layout, plan, typesetter).relocated;
  }

  return {
    buildValidDestinations,
    buildMediaTargets,
    flowCitations,
    planPageLinks,
    decorateBlockHTML,
    extractPrintedLinkRects,
    applyPageLinks,
    remapTwinInternalLinks,
    relocatePageLinks,
    _test: {
      pdfToDisplayRect, displayToPdfRect, extractAnchorText, extractAnchorContext,
      matchLinkInTranslation, wrappedAnchor, exactCitation, distributeCitations, wholeHeadingRange, buildValidDestinations, hasValidTarget, buildMediaTargets,
      decorateBlockHTML, extractPrintedLinkRects, remapTwinInternalLinks, isCaptionBlock, destSignature
    }
  };
})();
