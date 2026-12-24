/* global Zotero, FulltextFonts, FulltextText, FulltextEquations */
"use strict";

// The same measurement is consumed by flow fitting, annotation relocation
// and final output. All query results here stay local to a single document.
var FulltextTypesetter = (() => {
  // Pull a few characters onto a nearly empty last line. Treat indivisible
  // chemical names just like real boxes: if a change needs an extra line
  // or overflows, it is rejected. Never stretch characters or shrink a font.
  function finishParagraph(probe, width, size, maxHeight) {
    const bounds = probe.getBoundingClientRect();
    if (width < size * 12 || bounds.height * .75 < size * 1.92) return "";
    const lines = Math.round(bounds.height * .75 / (size * Number(probe.style.lineHeight)));
    if (lines < 2 || lines > 160 || !Number.isFinite(lines)) return "";
    const range = probe.ownerDocument.createRange();
    range.selectNodeContents(probe);
    function tail() {
      const rects = range.getClientRects();
      for (let j = rects.length - 1; j >= 0; j--) {
        const rect = rects[j];
        if (rect.width > .1 && rect.height > .1) return (rect.right - bounds.left) * .75;
      }
      return width;
    }
    const last = tail();
    if (!(last > 0 && last < Math.min(width * .2, size * 4.6))) return "";
    const target = Math.min(width * .32, 7.3 * size);
    const step = Math.max(.28, (target - last) / (lines - 1));
    const cap = Math.min(width * (lines === 2 ? .165 : .085), 5 * size);
    const tried = new Set();
    let best = 0, gain = last;
    for (const factor of [1, .6, 1.65, .3]) {
      const inset = Math.min(cap, step * factor);
      if (tried.has(inset)) continue;
      tried.add(inset);
      probe.style.paddingRight = inset + "pt";
      const height = probe.getBoundingClientRect().height;
      if (height > bounds.height + .2 || height * .75 > maxHeight + .12 ||
          probe.scrollWidth * .75 > width + .75) continue;
      const value = tail();
      if (value > gain + size * .5) { gain = value; best = inset; }
      if (gain >= target - size) break;
    }
    probe.style.paddingRight = best + "pt";
    return best ? "padding-right:" + best + "pt;" : "";
  }

  const blockStyle = 'position:absolute;box-sizing:border-box;margin:0;padding:0;border:0;' +
    'white-space:pre-wrap;overflow-wrap:anywhere;line-break:auto;text-align:start;';

  // Many journal headings, standalone table labels and short captions are
  // only 8 pt. Require an actual bold face on every run before extending
  // this to small blocks. Never promote an entire abstract or a run-in lead.
  function blockWeight(block,heading) {
    const full=block.lines?.length>0 && block.lines.every(l=>l.printBold===true);
    const short=!block.leadStyle && block.lines?.length<=2;
    return ((heading && (block.bold || full)) || (short && full)) ? "700" : "400";
  }

  function typesetter(language, fontStyle = FulltextFonts.style(), owner) {
    // Measure using the same Gecko shaping, CJK fonts and CSS as the PDF printer.
    const doc = (owner || Zotero.getMainWindow()).document;
    const ns = "http://www.w3.org/1999/xhtml";
    const host = doc.createElementNS(ns, "div");
    host.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;";
    doc.documentElement.appendChild(host);
    const probe = doc.createElementNS(ns, "div");
    host.attachShadow({ mode: "closed" }).appendChild(probe);
    probe.setAttribute("dir", "auto");
    if (language) probe.lang = language;
    return {
      place(block, text) {
        const [x, y, right, bottom] = block.box;
        const rotation = block.rotation || 0;
        const vertical = rotation % 180 !== 0;
        const width = vertical ? bottom - y : right - x;
        const height = vertical ? right - x : bottom - y;
        const left = (x + right - width) / 2, top = (y + bottom - height) / 2;
        const title=block.leadStyle?.role==="title";
        const heading=title || !block.leadStyle && block.lines?.length<=2 && (block.size>=11 || /^(?:\d+(?:\.\d+)*\.?\s+|[IVX]+\. |abstract|references|conclusions?|introduction|keywords?)/i.test(block.text));
        const weight = blockWeight(block,heading);
        const centered=title && block.leadStyle.centered;
        const indent = centered ? 0 : Math.max(0, Math.min(width - block.size, (block.firstIndent || 0) - (rotation ? 0 : x - block.rect[0])));
        const cjk = !rotation && /\p{Script=Han}/u.test(text);
        // Gecko may break a tight caption or a sentence next to a formula
        // again when links are inserted into the print document. A block
        // only one line tall has no space for the displaced reference.
        // Measure the natural width and leave room for print rounding.
        const oneRow = cjk && block.lines?.length === 1 && height < 1.8*block.size &&
          width >= 6*block.size && !/[\r\n]/.test(text);
        const reserve = oneRow ? Math.min(width*.06,block.size*1.25) : 0;
        const balance = cjk && heading && height > 1.7 * block.size;
        const baseStyle = blockStyle + fontStyle +
          (weight==="700" ? "--sfb-cjk:var(--sfb-strong);" : "") +
          (balance ? "text-wrap-style:balance;" : "") +
          (centered ? "text-align:center;" : "") +
          (indent ? "text-indent:" + indent + "pt;" : "") +
          "width:" + width + "pt;font-weight:" + weight +
          ";font-style:" + (block.italic ? "italic" : "normal") + ";";
        const lockFormulas = FulltextText.setContents(probe, text, block.leadStyle);
        const minSize = Math.min(block.size, Math.max(5.5, block.size * 0.68));
        const leadings = [block.leading];
        const midLeading = Math.max(1.04, block.leading - 0.12);
        if (midLeading < block.leading - 0.02) leadings.push(midLeading);
        if (leadings.at(-1) > 1.05) leadings.push(1.04);
        for (const wrapLock of lockFormulas ? [true, false] : [false]) {
          for (const leading of leadings) {
            const style = baseStyle + "line-height:" + leading + ";" +
              (oneRow ? "white-space:pre;overflow-wrap:normal;" : "");
            probe.style.cssText = style;
            if (oneRow) probe.style.width = "max-content";
            if (wrapLock) probe.style.setProperty("--formula-wrap", "nowrap");
            let size = block.size;
            for (;;) {
              probe.style.fontSize = size + "pt";
              const bounds = probe.getBoundingClientRect();
              const used = bounds.height * 0.75;
              if (used <= height + 0.12 && (!oneRow || bounds.width*.75 <= width-(size>minSize ? reserve : 0)) &&
                  probe.scrollWidth * 0.75 <= width + 0.75) {
                // Chinese often takes fewer rows. Spend the remaining room
                // on leading before superscripts touch an adjacent line.
                // Measure again, without shrinking the font or the text box.
                let applied = style;
                if (cjk && used > size * 2.5 && leading < 1.45 && height > used * 1.05) {
                  const roomier = Math.min(1.45, leading * (height - 0.6) / used);
                  probe.style.lineHeight = String(roomier);
                  if (probe.getBoundingClientRect().height * 0.75 <= height + 0.12 &&
                      probe.scrollWidth * 0.75 <= width + 0.75) applied = baseStyle + "line-height:" + roomier + ";";
                  else probe.style.lineHeight = String(leading);
                }
                if (cjk && !oneRow && !balance && !/[\n\r]/.test(text)) {
                  applied += finishParagraph(probe, width, size, height);
                }
                return applied + "left:" + left + "pt;top:" + top + "pt;font-size:" + size + "pt;" +
                  (wrapLock ? "--formula-wrap:nowrap;" : "") +
                  (rotation ? "transform:rotate(" + rotation + "deg);transform-origin:center center;" : "");
              }
              if (size > minSize) size = Math.max(minSize, size - 0.35);
              else break;
            }
          }
        }
        return null;
      },
      locateSpans(block, text, style, ranges) {
        if (block.rotation || !style || !Array.isArray(ranges) || !ranges.length) return (ranges || []).map(() => []);
        const lm = style.match(/left:([-\d.]+)pt/);
        const tm = style.match(/top:([-\d.]+)pt/);
        const blockLeft = lm ? Number(lm[1]) : block.box[0];
        const blockTop = tm ? Number(tm[1]) : block.box[1];
        probe.style.cssText = style.replace(/left:[^;]+;|top:[^;]+;/g, "");
        FulltextText.setContents(probe, text, block.leadStyle);
        const base = probe.getBoundingClientRect();
        const walker = doc.createTreeWalker(probe, 4);
        const segments = [];
        let cursor = 0, node;
        while ((node = walker.nextNode())) {
          const len = node.nodeValue?.length || 0;
          if (len) {
            segments.push({ node, start: cursor, end: cursor + len });
            cursor += len;
          }
        }
        const findPos = offset => {
          for (const seg of segments) {
            if (offset <= seg.end) return [seg.node, Math.max(0, Math.min(seg.node.nodeValue.length, offset - seg.start))];
          }
          const last = segments.at(-1);
          return last ? [last.node, last.node.nodeValue.length] : null;
        };
        return ranges.map(({ start, end }) => {
          if (!(end > start) || !segments.length) return [];
          const p0 = findPos(start), p1 = findPos(end);
          if (!p0 || !p1) return [];
          const range = doc.createRange();
          range.setStart(p0[0], p0[1]);
          range.setEnd(p1[0], p1[1]);
          const rects = Array.from(range.getClientRects())
            .filter(r => r.width > 0.5 && r.height > 0.5)
            .map(r => [
              blockLeft + (r.left - base.left) * 0.75,
              blockTop + (r.top - base.top) * 0.75,
              blockLeft + (r.right - base.left) * 0.75,
              blockTop + (r.bottom - base.top) * 0.75
            ]);
          const merged = [];
          for (const r of rects) {
            const prev = merged.at(-1);
            if (prev && Math.abs(((prev[1] + prev[3]) - (r[1] + r[3])) / 2) < 3 && r[0] - prev[2] < 4) {
              prev[0] = Math.min(prev[0], r[0]);
              prev[1] = Math.min(prev[1], r[1]);
              prev[2] = Math.max(prev[2], r[2]);
              prev[3] = Math.max(prev[3], r[3]);
            } else {
              merged.push(r);
            }
          }
          return merged;
        });
      },
      placeEquation(eq, innerHTML) {
        const [x, y, right, bottom] = eq.box;
        const width = right - x, height = bottom - y;
        if (width < 12 || height < 8) return null;
        const shadow = probe.parentNode;
        let eqStyleEl = shadow.querySelector("style[data-eq]");
        if (!eqStyleEl && typeof FulltextEquations !== "undefined") {
          eqStyleEl = doc.createElementNS(ns, "style");
          eqStyleEl.setAttribute("data-eq", "1");
          eqStyleEl.textContent = FulltextEquations.mathCSS();
          shadow.insertBefore(eqStyleEl, probe);
        }
        const eqProbe = doc.createElementNS(ns, "div");
        shadow.appendChild(eqProbe);
        try {
          let size = Math.min(13, Math.max(8, (eq.size || 10) * 1.0));
          const minSize = Math.max(6.2, (eq.size || 10) * 0.62);
          eqProbe.innerHTML = innerHTML;
          for (;;) {
            eqProbe.style.cssText = `position:relative;box-sizing:border-box;width:${width}pt;font-family:"Times New Roman","Times","Liberation Serif",serif;font-size:${size}pt;line-height:1.2;`;
            const rect = eqProbe.getBoundingClientRect();
            if (rect.height * 0.75 <= height + 0.5 && eqProbe.scrollWidth * 0.75 <= width + 1.0) {
              return `position:absolute;box-sizing:border-box;left:${x}pt;top:${y}pt;width:${width}pt;height:${height}pt;` +
                `font-family:"Times New Roman","Times","Liberation Serif",serif;font-size:${size}pt;line-height:1.2;display:flex;align-items:center;justify-content:center;`;
            }
            if (size > minSize) size = Math.max(minSize, size - 0.35);
            else return null;
          }
        } finally {
          eqProbe.remove();
        }
      },
      close() { host.remove(); }
    };
  }
  return { typesetter, _test: { finishParagraph, blockWeight } };
})();

