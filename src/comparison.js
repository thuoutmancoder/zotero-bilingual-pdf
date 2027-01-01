/* global Cu, Zotero */
"use strict";

var FulltextComparison = (() => {
  const sessions = new Map();

  // PDF page numbers are one-based. Supplemental translations refer back
  // to their original page and follow the regular pairs in document order.
  function pairsForLabels(labels) {
    if (!labels || labels.length < 2) return null;
    const pairs = [];
    const first = /^(?:译|Translation) 1$/.test(labels[0]);
    const prefix = labels[first ? 0 : 1] === "Translation 1" ? "Translation " : "译 ";
    for (let index = 0; index + 1 < labels.length; index += 2) {
      const translation = index + (first ? 1 : 2), original = index + (first ? 2 : 1);
      if (labels[translation - 1] !== prefix + (pairs.length + 1) ||
          /^(?:译|补|Translation|Extra) \d/.test(labels[original - 1])) break;
      pairs.push({ original, translation });
    }
    const mainCount = pairs.length;
    if (!mainCount) return null;
    for (let page = 2 * mainCount + 1; page <= labels.length; page++) {
      const match = /^(?:补|Extra) (\d+)(?:[–-]\d+)?$/.exec(labels[page - 1]);
      const source = match && pairs[Number(match[1]) - 1];
      if (!source || Number(match[1]) > mainCount) return null;
      pairs.push({ original: source.original, translation: page, supplement: true });
    }
    return pairs;
  }

  // The menu can inspect an attachment's title and filename synchronously.
  // The converter must still verify the document itself before importing it.
  function format(item) {
    if (!item?.isPDFAttachment()) return null;
    const title = item.getField("title") || "";
    const file = item.attachmentFilename || "";
    const suffix = value => value.trim().replace(/\.pdf$/i, "").replace(/ - v?\d+\.\d+\.\d+$/i, "")
      .split(/\s+-\s+/).pop();
    const heading = title.includes("·") ? title.slice(0,title.indexOf("·")).trim() : "";
    // Some libraries rename attachment files from the parent metadata.
    // Also recognize the archived output suffix on the attachment title.
    for (const label of [heading, suffix(file), suffix(title)]) {
      if (/^(?:左右并排|Side by side)$/i.test(label)) return "Spread";
      if (/^(?:单栏左右并排|Columns side by side)$/i.test(label)) return "ColumnSpread";
      if (/^(?:双语全文|双语逐页|双语|Paired pages)$/i.test(label)) return "Dual";
      if (/^(?:单栏双语|Paired columns)$/i.test(label)) return "ColumnDual";
      if (/^(?:纯译文|单栏译文|Translation|Single column)$/i.test(label)) return null;
    }
    if (/双语全文/.test(file) && !/左右并排/.test(file)) return "Dual";
    if (/双语\.pdf$/i.test(file)) return /单栏双语\.pdf$/i.test(file) ? "ColumnDual" : "Dual";
    return null;
  }

  const isCandidate = item => !!format(item)?.endsWith("Dual");
  const isSpread = item => !!format(item)?.endsWith("Spread");

  function canCompare(reader) {
    return sessions.has(reader) || isCandidate(reader._item) ||
      !!pairsForLabels(reader._internalReader?._state.pageLabels);
  }

  function sizePref(reader) {
    const item = reader?._item;
    return item?.key && "bilingualPDF.comparisonSize." + item.libraryID + "." + item.key;
  }

  async function getPane(view) {
    if (!view) throw new Error("Zotero 阅读器无法打开对照分栏。");
    await view.initializedPromise;
    const win = Cu.waiveXrays(view._iframeWindow);
    const app = win.PDFViewerApplication;
    return { win, app, viewer: app.pdfViewer };
  }

  async function read(reader) {
    if (reader?.type !== "pdf") throw new Error("请先用 Zotero 内置阅读器打开双语 PDF。");
    await reader._initPromise;
    const internal = reader._internalReader;
    const primary = await getPane(internal._primaryView);
    const labels = await primary.app.pdfDocument.getPageLabels();
    const pairs = pairsForLabels(labels);
    if (!pairs) throw new Error("这份 PDF 没有可识别的原文和译文页对。请打开插件生成的双语 PDF。");
    return { pairs, internal, primary };
  }

  function stop(reader, restoreSplit = true, forgetSize = true) {
    const session = sessions.get(reader);
    if (!session) return;
    sessions.delete(reader);
    if (forgetSize && session.pref) Zotero.Prefs.clear(session.pref);
    for (const cleanup of session.cleanups.reverse()) {
      try { cleanup(); } catch (error) {
        if (!Cu.isDeadWrapper?.(reader._iframeWindow)) Zotero.logError(error);
      }
    }
    if (restoreSplit) session.restoreSplit?.();
  }

  async function connect(reader, session) {
    const { pairs, internal, primary } = await read(reader);
    if (sessions.get(reader) !== session) return;
    const size = session.pref && Zotero.Prefs.get(session.pref);
    const before = size ? null : internal.splitType;
    const oldSize = internal._state.splitSize;
    const host = Cu.waiveXrays(reader._iframeWindow);
    // Zotero owns the two viewers and the resizer. Keep its current split
    // ratio if the reader was already split.
    internal.toggleVerticalSplit(true);
    if (/^(?:[2-7]\d|80)%$/.test(size)) internal.setSplitViewSize(size);
    session.restoreSplit = () => {
      if (!before) internal.disableSplitView();
      else if (before === "horizontal") {
        internal.toggleHorizontalSplit(true);
        internal.setSplitViewSize(oldSize);
      }
    };
    const secondaryView = internal._secondaryView;
    const observer = new host.MutationObserver(Cu.exportFunction(() => {
      if (internal.splitType !== "vertical" || internal._secondaryView !== secondaryView) stop(reader, false);
    }, host));
    observer.observe(host.document.body, Cu.cloneInto({ attributes: true, attributeFilter: ["class"] }, host));
    const onClose = Cu.exportFunction(() => stop(reader, false, false), host);
    const rememberSize = Cu.exportFunction(() => {
      const current = internal._state.splitSize;
      if (session.pref && current !== Zotero.Prefs.get(session.pref)) Zotero.Prefs.set(session.pref, current);
    }, host);
    host.addEventListener("unload", onClose, Cu.cloneInto({ once: true }, host));
    host.addEventListener("pointerup", rememberSize);
    session.cleanups.push(() => {
      observer.disconnect();
      host.removeEventListener("unload", onClose);
      host.removeEventListener("pointerup", rememberSize);
    });
    const secondary = await getPane(secondaryView);
    if (sessions.get(reader) !== session) return;

    const byPage = new Map();
    for (const [index, { original, translation }] of pairs.entries()) {
      if (!byPage.has(original)) byPage.set(original, index);
      byPage.set(translation, index);
    }
    let current = byPage.get(primary.viewer.currentPageNumber) ?? 0;
    let changing = false;
    let lastWheelTurn = -Infinity;
    const panes = [[primary, "original"], [secondary, "translation"]];
    if (pairs[0].translation < pairs[0].original) {
      panes[0][1] = "translation";
      panes[1][1] = "original";
    }

    function show(index) {
      const pair = pairs[index];
      if (!pair || sessions.get(reader) !== session) return false;
      current = index;
      changing = true;
      try {
        for (const [{ viewer }, side] of panes) {
          if (viewer.currentPageNumber !== pair[side]) viewer.currentPageNumber = pair[side];
        }
      } finally {
        changing = false;
      }
      return true;
    }

    for (const [{ win, app, viewer }, side] of panes) {
      const { scrollMode, spreadMode, currentScaleValue } = viewer;
      session.cleanups.push(() => {
        viewer.scrollMode = scrollMode;
        viewer.spreadMode = spreadMode;
        viewer.currentScaleValue = currentScaleValue;
      });
      // PDF.js ScrollMode.PAGE and SpreadMode.NONE keep the neighbouring
      // physical PDF pages out of each pane when the user scrolls or zooms.
      viewer.spreadMode = 0;
      viewer.scrollMode = 3;
      viewer.currentScaleValue = "page-width";

      for (const [method, step] of [["nextPage", 1], ["previousPage", -1]]) {
        const own = Object.getOwnPropertyDescriptor(viewer, method);
        viewer[method] = Cu.exportFunction(() => show(current + step), win);
        const installed = viewer[method];
        session.cleanups.push(() => {
          if (viewer[method] !== installed) return;
          if (own) Object.defineProperty(viewer, method, own);
          else delete viewer[method];
        });
      }
      const onPage = Cu.exportFunction(({ pageNumber }) => {
        if (!changing && pageNumber !== pairs[current][side]) show(byPage.get(pageNumber));
      }, win);
      app.eventBus.on("pagechanging", onPage);
      session.cleanups.push(() => app.eventBus.off("pagechanging", onPage));

      const container = viewer.container;
      const onWheel = Cu.exportFunction(event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
            Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        const forward = event.deltaY > 0;
        const max = container.scrollHeight - container.clientHeight;
        if (forward ? container.scrollTop < max - 1 : container.scrollTop > 1) return;
        const now = Date.now();
        if (now - lastWheelTurn < 260) {
          event.preventDefault();
        } else if (show(current + (forward ? 1 : -1))) {
          lastWheelTurn = now;
          event.preventDefault();
        }
      }, win);
      container.addEventListener("wheel", onWheel, Cu.cloneInto({ passive: false }, win));
      session.cleanups.push(() => container.removeEventListener("wheel", onWheel));
    }
    show(current);
    if (session.pref) Zotero.Prefs.set(session.pref, internal._state.splitSize);
  }

  function start(reader) {
    if (sessions.has(reader)) return sessions.get(reader).ready;
    const session = { cleanups: [], pref: sizePref(reader) };
    sessions.set(reader, session);
    session.ready = connect(reader, session).catch(error => {
      if (sessions.get(reader) === session) stop(reader, true, false);
      throw error;
    });
    return session.ready;
  }

  function close() {
    for (const reader of sessions.keys()) stop(reader, true, false);
  }

  function resume(reader) {
    const pref = sizePref(reader);
    if (pref && Zotero.Prefs.get(pref)) return start(reader);
  }

  return { read, pairsForLabels, format, isCandidate, isSpread, canCompare, start, stop, resume, close, isOpen: reader => sessions.has(reader) };
})();
