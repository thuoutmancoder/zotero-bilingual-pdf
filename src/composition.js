/* global FulltextText, FulltextLineBreaker */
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
    const ends=FulltextLineBreaker.previewEnds(text,block.leadStyle);
    let low = 0, high = ends.length - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const candidate = FulltextText.slice(text, 0, ends[mid]).trimEnd() + "…" + mark;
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
    const [l, t, r, b] = block.printBox || block.box, gap = Math.min(1.4, .14 * block.size);
    let top = t, bottom = b;
    for (const { fullRect: ink } of bands) {
      if (!ink || ink[2] <= l || ink[0] >= r) continue;
      if (ink[3] <= block.rect[1] + .2) top = Math.max(top, ink[3] + gap);
      if (ink[1] >= block.rect[3] - .2) bottom = Math.min(bottom, ink[1] - gap);
    }
    if (top === t && bottom === b || bottom - top < block.size * 1.03 ||
        b - bottom + top - t > block.size * .38) return block;
    const box=[l,top,r,bottom];
    return block.printBox ? {...block,printBox:box} : {...block,box};
  }

  // Only a single, fully enclosed display in the same column can
  // mediate punctuation between adjacent paragraphs.
  function separatingDisplay(layout,i) {
    const a=layout.blocks[i-1],b=layout.blocks[i];
    if(!a?.rect || !b?.rect || !a.box || !b.box || a.rotation || b.rotation)return;
    const em=a.size,gap=b.rect[1]-a.rect[3];
    if(!(em>0 && gap>em*.7 && gap<em*6 && Math.abs(b.size/em-1)<.12 &&
         Math.abs(b.rect[0]-a.rect[0])<em*1.6))return;
    const relevant=layout.displayBands?.filter(({eqRect:r})=>r && r[1]>=a.rect[3]-.2*em && r[3]<=b.rect[1]+.2*em &&
      r[0]>=a.rect[0]-em && r[2]<=a.rect[2]+em);
    if(relevant?.length===1)return relevant[0];
  }

  // English may surround a numbered display with commas. When both
  // marks survive in Chinese, the lower one would open a line. Keep
  // the comma before the display and any adjacent reference intact.
  function duplicateDisplayComma(layout,results,i) {
    const a=results[i-1],b=results[i];
    return typeof a==="string" && typeof b==="string" && /^\s*[,，]\s*\p{Script=Han}/u.test(b) &&
      /\p{Script=Han}/u.test(a) && /[,，]\s*(?:<sup>[\d,， –-]+<\/sup>)?\s*$/u.test(a) &&
      /\b(?:equation|relation|expression|formula)\s*,\s*(?:<sup>[\d, –-]+<\/sup>)?\s*$/iu.test(layout.blocks[i-1]?.text) &&
      /^\s*,\s+[a-z]/u.test(layout.blocks[i]?.text) && !!separatingDisplay(layout,i)?.number;
  }

  // A displayed parenthetical reaction can separate an English
  // subject from a final passive verb. Chinese puts the verb before
  // the subject. If its full stop is stranded below the display, move
  // just that mark to the preceding sentence, only if both rows fit.
  function displayStops(layout,results,typesetter) {
    const bands=layout.displayBands;
    if(!bands?.length)return results;
    let output=results;
    for(let i=1;i<layout.blocks.length;i++){
      if(duplicateDisplayComma(layout,output,i)){
        const down=output[i].replace(/^\s*[,，]\s*/u,"");
        if(typesetter.place(clearDisplay(layout.blocks[i],bands),down)){
          if(output===results)output=results.slice();
          output[i]=down;
        }
        continue;
      }
      if(typeof results[i]!=="string" || !/^\s*。\s*\p{Script=Han}/u.test(results[i]))continue;
      const a=layout.blocks[i-1],b=layout.blocks[i],before=output[i-1];
      if(typeof before!=="string" || !/\p{Script=Han}/u.test(before) || /[。！？:：,，；.]\s*$/.test(before) ||
         /[.?!:]\s*$/.test(a.text) || !/^(?:was|were|is|are|has been|have been)\s+[a-z]/.test(b.text))continue;
      const band=separatingDisplay(layout,i);
      if(!band || band.number || !/^\(.+\)$/.test(band.physicalLatex||""))continue;
      const up=before.trimEnd()+"。",down=results[i].replace(/^\s*。\s*/u,"");
      if(typesetter.place(clearDisplay(a,bands),up) && typesetter.place(clearDisplay(b,bands),down)){
        if(output===results)output=results.slice();
        output[i-1]=up;
        output[i]=down;
      }
    }
    return output;
  }

  function plan(layout, results, typesetter) {
    const replacements = [], translations = [], notes = [];
    const count = layout.blocks.length;
    const rest = layout.unplaced || [];
    if (!Array.isArray(results) || results.length !== count + rest.length) {
      throw new Error("译文数量与版面区域不符。");
    }
    results=displayStops(layout,results,typesetter);
    const hasTranslatedKeywordPeer = layout.blocks.some((b, idx) =>
      results[idx] !== b.text && typeof results[idx] === "string" && FulltextText.plain(results[idx]).trim() &&
      (b.keywordRow || /^Keywords?\b/i.test(FulltextText.plain(b.text || "").trim())));
    let retained = 0;
    for (const [i, block] of layout.blocks.entries()) {
      const text = results[i];
      const peerKeyword = text === block.text && !!(block.keywordRow && hasTranslatedKeywordPeer);
      if (text === block.text && !peerKeyword) continue;
      if (typeof text !== "string") throw new Error("译文数据不完整。");
      if (!FulltextText.plain(text).trim()) {
        // Only a validated, distributed paragraph can own an empty
        // fragment. A standalone empty response must never erase ink.
        if (block.flowGroup?.parts?.length > 1) {
          replacements.push({ block, placed: { text: "", style: "" } });
        } else retained++;
        continue;
      }
      if (!peerKeyword) translations.push(text);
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
        [pages("layoutReview"),"Check the layout and measurements"],
        [fragments,"A short segment failed. Original text kept"], [displays,"Check the completeness of equations"],
        [retained,"Some translated text did not fit. Original retained"]
      ].filter(([numbers])=>numbers.length).map(([numbers,hint]) =>
        hint + " (pp. " + numbers.join(", ") + "). ").join("");
    }
    const layout=pages("layoutReview");
    return (layout.length ? "请核对原文第 "+layout.join("、")+" 页的排版和数值。" : "") +
      (numeric.length ? "请核对原文第 " + numeric.join("、") + " 页的小数值。" : "") +
      (references.length ? "请核对第 " + references.join("、") + " 页的引文编号和出现次数。" : "") +
      (fragments.length ? "第 " + fragments.join("、") + " 页有短片段返回异常，已保留原文。" : "") +
      (displays.length ? "第 " + displays.join("、") + " 页有未能确认完整识别的公式，请核对原稿。" : "") +
      (retained.length ? "原文第 " + retained.join("、") + " 页有未能放入译文的区域，已保留原文。" : "");
  }
  return { plan, summary, duplicateDisplayComma, _test: { clearDisplay } };
})();
