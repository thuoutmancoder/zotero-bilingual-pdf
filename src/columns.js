/* global Zotero, Cu, FulltextScheduler */
"use strict";

var FulltextColumns = (() => {
  const LEFT = 1, RIGHT = 2, CENTER = 4;

  // A row is safe to split only if the gutter is blank in both languages.
  // Use a low-resolution preview for geometry only. The output embeds the PDF.
  function markInk(rows, data, width) {
    const middle = width / 2, tolerance = Math.max(2, width * 0.005);
    for (let y = 0; y < rows.length; y++) {
      let flags = rows[y];
      for (let x = 0, i = y * width * 4; x < width; x++, i += 4) {
        if (!data[i + 3] || Math.min(data[i], data[i + 1], data[i + 2]) >= 239) continue;
        flags |= Math.abs(x - middle) < tolerance ? CENTER : x < middle ? LEFT : RIGHT;
        if (flags === 7) break;
      }
      rows[y] = flags;
    }
  }

  function protect(rows, rect, width) {
    const [x, y, xx, yy] = rect;
    let flags = 0;
    if (Math.min(x, xx) <= width * 0.505 && Math.max(x, xx) >= width * 0.495) flags |= CENTER;
    flags |= (x + xx) / 2 < width / 2 ? LEFT : RIGHT;
    const start = Math.max(0, Math.floor(Math.min(y, yy)) - 1);
    const end = Math.min(rows.length, Math.ceil(Math.max(y, yy)) + 1);
    for (let i = start; i < end; i++) rows[i] |= flags;
  }

  function bands(rows) {
    const runs = [];
    const gap = Math.max(2, Math.round(rows.length * 0.0035));
    for (let i = 0; i < rows.length;) {
      if (!rows[i]) { i++; continue; }
      const start = i;
      let last = i, flags = 0;
      while (i < rows.length && i - last <= gap) {
        flags |= rows[i];
        if (rows[i]) last = i;
        ++i;
      }
      const split = !(flags & CENTER);
      const prev = runs.at(-1);
      if (prev && prev.split === split) {
        prev.end = last + 1;
      } else {
        runs.push({ start, end: last + 1, split });
      }
    }
    const minInk = Math.max(12, rows.length * 0.027);
    for (const run of runs) {
      if (!run.split) continue;
      let left = 0, right = 0;
      for (let i = run.start; i < run.end; i++) {
        if (rows[i] & LEFT) left++;
        if (rows[i] & RIGHT) right++;
      }
      // Do not turn headers, page numbers, isolated labels or a single
      // narrow text column into an empty second half.
      if (Math.min(left, right) < minInk || run.end - run.start < rows.length * 0.075) run.split = false;
    }
    const merged = [];
    for (const run of runs) {
      if (merged.at(-1)?.split === run.split) merged.at(-1).end = run.end;
      else merged.push(run);
    }
    if (!merged.some(r => r.split) || merged.length > 15) return null;
    let top = 0;
    return merged.map((run, i) => {
      const next = merged[i + 1];
      const bottom = next ? (run.end + next.start) / (2 * rows.length) : 1;
      const result = { top, bottom, split: run.split };
      top = bottom;
      return result;
    });
  }

  async function inspect(source, number, rows, blocks) {
    const { pdf, win } = source;
    const page = Cu.waiveXrays(await pdf.getPage(number));
    const view = page.getViewport(Cu.cloneInto({ scale: 1 }, win));
    const scale = Math.min(1.5, 1000 / Math.max(view.width, view.height));
    const viewport = page.getViewport(Cu.cloneInto({ scale }, win));
    const canvas = win.document.createElement("canvas");
    try {
      const width = canvas.width = Math.ceil(viewport.width);
      const height = canvas.height = Math.ceil(viewport.height);
      if (rows && rows.length !== height) throw new Error("原文和译文尺寸不同，保留整页。");
      rows ||= new Uint8Array(height);
      const params = new win.Object();
      const context = params.canvasContext = canvas.getContext("2d", { willReadFrequently: true });
      params.viewport = viewport;
      params.intent = "print";
      params.annotationMode = 0;
      await page.render(params).promise;
      markInk(rows, context.getImageData(0, 0, width, height).data, width);
      // Include the full translated text boxes, even where the original
      // happened to leave blank space. Avoid cutting highlights or links.
      for (const block of blocks || []) protect(rows, block.box.map(v => v * scale), width);
      for (const mark of await page.getAnnotations()) {
        if (mark.rect && mark.subtype !== "Popup") protect(rows, viewport.convertToViewportRectangle(mark.rect), width);
      }
      return rows;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  async function measure(source, pairs, job, progress) {
    const plans = new Map();
    if (source.alreadyColumns) return plans;
    const main = pairs.filter(p => !p.supplement);
    for (const [i, pair] of main.entries()) {
      job.report(globalThis.FulltextLocale?.en ? "Checking columns " + (i + 1) + " / " + main.length + "…" :
        "正在识别双栏与通栏区域 " + (i + 1) + " / " + main.length + " 页…", progress);
      try {
        const blocks = source.layouts?.[i]?.layout?.blocks;
        const rows = await FulltextScheduler.bounded(
          () => inspect(source, source.existing ? pair.original : i + 1, null, blocks), 30000, () => job.check());
        if (source.existing) await FulltextScheduler.bounded(
          () => inspect(source, pair.translation, rows), 30000, () => job.check());
        const plan = bands(rows);
        if (plan) plans.set(pair.original, plan);
      } catch (error) {
        job.check();
        Zotero.logError(error);
      }
    }
    return plans;
  }

  return { measure, bands, markInk, protect };
})();
