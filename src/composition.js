/* global FulltextText */
"use strict";

// Decide what may be erased before asking the PDF renderer to change
// anything. This step has no access to the reader, printer or network.
var FulltextComposition = (() => {
  function fitBlock(block, text, typesetter, notes) {
    let style = typesetter.place(block, text);
    if (style) return { text, style };
    // Retain tiny single-line non-prose labels (e.g. figure labels, journal tags)
    // in the original PDF rather than generating an appendix page for them.
    if ((block.lines?.length || 1) === 1 && FulltextText.plain(block.text).trim().split(/\s+/).length <= 3) {
      return null;
    }
    const mark = "〔" + (notes.length + 1) + "〕";
    notes.push(mark + " " + text);
    style = typesetter.place(block, mark);
    if (!style) return null;
    let best = { text: mark, style };
    let low = 1, high = FulltextText.length(text) - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = FulltextText.slice(text, 0, mid).trimEnd() + "…" + mark;
      const trial = typesetter.place(block, candidate);
      if (trial) {
        best = { text: candidate, style: trial };
        low = mid + 1;
      } else high = mid - 1;
    }
    return best;
  }

  // A PDF's text runs omit the tip of a radical, a detached fraction bar
  // or a bitmap descender. Reserve a small amount of space on the print
  // side only. Do not move the original erasure area or its link anchors.
  function clearDisplay(block, bands) {
    if (!bands?.length || !block.box || !block.rect || !(block.size > 0) || block.rotation) return block;
    const [l, t, r, b] = block.box, gap = Math.min(1.4, .14 * block.size);
    let top = t, bottom = b;
    for (const { fullRect: ink } of bands) {
      if (!ink || ink[2] <= l || ink[0] >= r) continue;
      if (ink[3] <= block.rect[1] + .2) top = Math.max(top, ink[3] + gap);
      if (ink[1] >= block.rect[3] - .2) bottom = Math.min(bottom, ink[1] - gap);
    }
    if (top === t && bottom === b || bottom - top < block.size * 1.03 ||
        b - bottom + top - t > block.size * .38) return block;
    return { ...block, box: [l, top, r, bottom] };
  }

  function plan(layout, results, typesetter) {
    const replacements = [], translations = [], notes = [];
    const count = layout.blocks.length;
    const rest = layout.unplaced || [];
    if (!Array.isArray(results) || results.length !== count + rest.length) {
      throw new Error("译文数量与版面区域不符。");
    }
    let retained = 0;
    for (const [i, block] of layout.blocks.entries()) {
      const text = results[i];
      if (text === block.text) continue;
      if (typeof text !== "string") throw new Error("译文数据不完整。");
      if (!FulltextText.plain(text).trim()) {
        // Only a validated, distributed paragraph can own an empty
        // fragment. A standalone empty response must never erase ink.
        if (block.flowGroup?.parts?.length > 1) {
          replacements.push({ block, placed: { text: "", style: "" } });
        } else retained++;
        continue;
      }
      translations.push(text);
      const safe = clearDisplay(block, layout.displayBands);
      const style = safe !== block && typesetter.place(safe, text);
      const placed = style ? { text, style } : fitBlock(block, text, typesetter, notes);
      if (placed) replacements.push({ block, placed });
      else retained++;
    }
    for (const [i, text] of rest.entries()) {
      const translated = results[count + i];
      if (translated === text) continue;
      if (typeof translated !== "string" || !FulltextText.plain(translated).trim()) {
        retained++;
        continue;
      }
      translations.push(translated);
      notes.push("〔" + (notes.length + 1) + "〕 " + translated);
    }
    return { replacements, translations, notes, retained };
  }

  function summary(quality) {
    const pages = key => [...new Set(quality?.[key] || [])].sort((a,b) => a-b);
    const numeric = pages("numericReview"), retained = pages("placementReview"), displays = pages("displayReview");
    const references = pages("referenceReview"), fragments = pages("fragmentReview");
    if (globalThis.FulltextLocale?.en) {
      return [
        [numeric,"Check decimal values"], [references,"Check citation numbers and counts"],
        [fragments,"A short segment failed. Original text kept"], [displays,"Check the completeness of equations"],
        [retained,"Some translated text did not fit. Original retained"]
      ].filter(([numbers])=>numbers.length).map(([numbers,hint]) =>
        hint + " (pp. " + numbers.join(", ") + "). ").join("");
    }
    return (numeric.length ? "请核对原文第 " + numeric.join("、") + " 页的小数值。" : "") +
      (references.length ? "请核对第 " + references.join("、") + " 页的引文编号和出现次数。" : "") +
      (fragments.length ? "第 " + fragments.join("、") + " 页有短片段返回异常，已保留原文。" : "") +
      (displays.length ? "第 " + displays.join("、") + " 页有未能确认完整识别的公式，请核对原稿。" : "") +
      (retained.length ? "原文第 " + retained.join("、") + " 页有未能放入译文的区域，已保留原文。" : "");
  }
  return { plan, summary, _test: { clearDisplay } };
})();
