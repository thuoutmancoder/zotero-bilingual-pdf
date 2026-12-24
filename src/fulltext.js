/* global Zotero, FulltextProviders, FulltextScholarly, PDFLib, PDFLayout, FulltextNative, FulltextTranslation, FulltextEditorial, FulltextText, FulltextFlow, FulltextComposition, FulltextOutput, FulltextScheduler, FulltextLinks, FulltextEquations, ChromeUtils, Ci, IOUtils, PathUtils */
"use strict";

var FulltextPDF = (() => {
  const english = !!globalThis.FulltextLocale?.en;
  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  function translationHTML(parts, number, total, language, fontStyle) {
    const body = parts.filter(part => FulltextText.plain(part).trim())
      .map(part => `<p dir="auto">${FulltextText.html(part)}</p>`).join("\n");
    return `<!doctype html><html lang="${escapeHTML(language || "und")}"><head>
      <meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <title>${english ? "Translation of page " + number : "原文第 " + number + " 页的译文"}</title><style>
      @page { size: A4; margin: 17mm 18mm; }
      body { margin: 0; color: #17212b; font-size: 11.5pt; line-height: 1.6; ${fontStyle} }
      h1 { font-size: 14pt; font-weight: 600; margin: 0 0 6mm; border-bottom: .6pt solid #777; padding-bottom: 2mm; }
      p { margin: 0 0 3mm; overflow-wrap: anywhere; white-space: pre-wrap; orphans: 2; widows: 2; }
      </style></head><body><h1 lang="${english ? "en" : "zh-CN"}">${FulltextText.html(english ? "Page " + number + " / " + total + " · Additional translation" : "原文第 " + number + " / " + total + " 页 · 补充译文")}</h1>${body}</body></html>`;
  }

  async function printPage(browser, folder, number, html, size, owner) {
    const htmlPath = PathUtils.join(folder, `translation-${number}.html`);
    const pdfPath = PathUtils.join(folder, `translation-${number}.pdf`);
    await IOUtils.writeUTF8(htmlPath, html);
    if (!await browser.load(htmlPath)) throw new Error(english ? `Cannot load translated page ${number}.` : `第 ${number} 页译文载入失败。`);
    await browser.waitForDocument();
    const print = (owner || Zotero.getMainWindow()).PrintUtils;
    const settings = print.getPrintSettings(print.SAVE_TO_PDF_PRINTER, true);
    Object.assign(settings, {
      outputFormat: Ci.nsIPrintSettings.kOutputFormatPDF,
      outputDestination: Ci.nsIPrintSettings.kOutputDestinationFile,
      toFileName: pdfPath, printSilent: true,
      paperSizeUnit: settings.kPaperSizeMillimeters, paperWidth: size ? size.width * 25.4 / 72 : 210,
      paperHeight: size ? size.height * 25.4 / 72 : 297, scaling: 1, shrinkToFit: false,
      marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0,
      headerStrLeft: "", headerStrCenter: "", headerStrRight: "",
      footerStrLeft: "", footerStrCenter: "", footerStrRight: ""
    });
    await browser.browsingContext.print(settings);
    const printed = await PDFLib.PDFDocument.load(new Uint8Array(await IOUtils.read(pdfPath)));
    await IOUtils.remove(htmlPath);
    await IOUtils.remove(pdfPath);
    return printed;
  }

  // Inserting pages shifts the indices in a PDF page-label number tree.
  // Keep each original label (including a Roman numeral or a section prefix).
  function pageLabels(doc) {
    const { PDFName, PDFNumber, PDFArray, PDFDict, PDFHexString } = PDFLib;
    const name = key => PDFName.of(key);
    const ranges = new Map();
    const visited = new Set();
    function collect(node) {
      if (!node || visited.has(node)) return;
      visited.add(node);
      const nums = node.lookupMaybe(name("Nums"), PDFArray);
      for (let i = 0; nums && i + 1 < nums.size(); i += 2) {
        ranges.set(nums.lookup(i, PDFNumber).asNumber(), nums.lookup(i + 1, PDFDict));
      }
      const kids = node.lookupMaybe(name("Kids"), PDFArray);
      for (let i = 0; kids && i < kids.size(); i++) collect(kids.lookup(i, PDFDict));
    }
    collect(doc.catalog.lookupMaybe(name("PageLabels"), PDFDict));
    const labels = doc.context.obj([]);
    // A translation-only document skips odd pages, and translation-first
    // reverses adjacent labels. Resolve ranges before removing or reordering.
    const rules = [];
    let rule = doc.context.obj({ S: "D" });
    let rangeStart = 0;
    for (let i = 0; i < doc.getPageCount(); i++) {
      if (ranges.has(i)) {
        rule = ranges.get(i);
        rangeStart = i;
      }
      rules.push({ rule, rangeStart });
    }
    return {
      isPaired() {
        // An imported bilingual file may have lost both the title and
        // filename suffix. Require a consistent series of alternating
        // translation labels, including any trailing supplement labels.
        if (ranges.size < 2 || typeof FulltextComparison==="undefined" || !FulltextComparison.pairsForLabels) return false;
        const prefixes = rules.map(({rule}) => {
          try { return rule.lookup(name("P"))?.decodeText?.() || ""; }
          catch { return ""; }
        });
        return !!FulltextComparison.pairsForLabels(prefixes);
      },
      original(index, outputIndex) {
        const { rule, rangeStart } = rules[index];
        const label = rule.clone();
        if (label.has(name("S"))) {
          const start = rule.lookupMaybe(name("St"), PDFNumber)?.asNumber() || 1;
          label.set(name("St"), PDFNumber.of(start + index - rangeStart));
        }
        labels.push(PDFNumber.of(outputIndex));
        labels.push(label);
      },
      translation(number, outputIndex, count, supplement = false) {
        const tag = english ? (supplement ? "Extra " : "Translation ") : (supplement ? "补 " : "译 ");
        const prefix = PDFHexString.fromText(tag + number + (count > 1 ? "–" : ""));
        labels.push(PDFNumber.of(outputIndex));
        labels.push(doc.context.obj(count === 1 ? { P: prefix } : { P: prefix, S: "D" }));
      },
      finish() {
        doc.catalog.set(name("PageLabels"), doc.context.obj({ Nums: labels }));
      }
    };
  }

  // Both pages use the source's coordinate system. Annotation rectangles and
  // ink paths then work even on cropped pages, rotations and non-default UserUnit.
  function matchingPage(doc, source, index) {
    const { PDFName, degrees } = PDFLib;
    const n = val => PDFName.of(val);
    const media = source.getMediaBox(), crop = source.getCropBox();
    const twin = doc.insertPage(index, [media.width, media.height]);
    twin.setMediaBox(media.x, media.y, media.width, media.height);
    twin.setCropBox(crop.x, crop.y, crop.width, crop.height);
    twin.setRotation(degrees(source.getRotation().angle));
    for (const key of ["UserUnit", "TrimBox", "BleedBox", "ArtBox"]) {
      const value = source.node.get(n(key));
      if (value) twin.node.set(n(key), value);
    }
    copyPageAnnotations(doc, source, twin);
    return twin;
  }

  function copyPageAnnotations(doc, source, target, transform) {
    const { PDFName, PDFHexString, PDFArray, PDFDict } = PDFLib;
    const n = val => PDFName.of(val);
    const annots = source.node.lookupMaybe(n("Annots"), PDFArray);
    const copies = new Map();
    const marks = new Set(["/Highlight", "/Underline", "/StrikeOut", "/Squiggly", "/Ink", "/Text",
      "/FreeText", "/Square", "/Circle", "/Line", "/Polygon", "/PolyLine", "/Stamp", "/Caret", "/Link", "/Popup"]);
    for (let i = 0; annots && i < annots.size(); i++) {
      const old = annots.lookupMaybe(i, PDFDict);
      if (!old || !marks.has(String(old.get(n("Subtype"))))) continue;
      const copy = old.clone(doc.context);
      copy.set(n("P"), target.ref);
      copy.set(n("NM"), PDFHexString.fromText("bilingual-" + target.ref.objectNumber + "-" + source.ref.objectNumber + "-" + i));
      transform?.(copy);
      copies.set(old, { copy, ref: doc.context.register(copy) });
    }
    for (const [old, { copy, ref }] of copies) {
      for (const key of ["Popup", "Parent", "IRT"]) {
        const related = copies.get(old.lookup(n(key)));
        if (related) copy.set(n(key), related.ref);
        else copy.delete(n(key));
      }
      if (String(copy.get(n("Subtype"))) !== "/Popup" || copy.has(n("Parent"))) target.node.addAnnot(ref);
    }
  }

  function repeatPageContents(source, twin) {
    const n = key => PDFLib.PDFName.of(key);
    twin.node.set(n("Resources"), source.node.Resources());
    for (const key of ["Contents", "Group"]) {
      const value = source.node.get(n(key));
      if (value) twin.node.set(n(key), value);
    }
  }

  async function applyPrintedLayer(doc, twin, layer, layout) {
    const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = PDFLib;
    if (layer.getPageCount() !== 1) throw new Error("译页尺寸与原页不符。");
    const embedded = await doc.embedPage(layer.getPage(0));
    const key = twin.node.newXObject("Translation", embedded.ref);
    // Invert the PDF.js viewport and convert printed bottom-left coordinates.
    const [a, b, c, d, e, f] = layout.transform;
    const det = a * d - b * c;
    const sx = layout.width / embedded.width, sy = layout.height / embedded.height;
    const matrix = [d * sx, -b * sx, c * sy, -a * sy,
      c * (f - layout.height) - d * e, a * (layout.height - f) + b * e].map(x => x / det);
    twin.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix), drawObject(key), popGraphicsState());
  }

  function placedHTML(layout, image, boxes, language, refLines = []) {
    const size = layout.width + "pt " + layout.height + "pt";
    const eqCss = typeof FulltextEquations !== "undefined" ? FulltextEquations.mathCSS() : "";
    const tags = boxes.map(b => b.rawHTML
      ? '<div style="' + escapeHTML(b.style) + '">' + b.rawHTML + '</div>'
      : '<div dir="auto" style="' + escapeHTML(b.style) + '">' +
        (b.styledSpans?.length && typeof FulltextLinks !== "undefined"
          ? FulltextLinks.decorateBlockHTML(b.text, b.styledSpans, b.leadStyle)
          : FulltextText.html(b.text,b.leadStyle)) + '</div>').join("");
    const refTags = (refLines || []).map(ln => {
      const [l, t, r, b] = ln.rect;
      const w = Math.max(4, r - l + 2), h = Math.max(4, b - t + 1);
      const sz = Math.max(4, (ln.size || h * 0.85));
      const txt = FulltextText.plain(ln.text || "").trim();
      if (!txt) return "";
      return '<div style="position:absolute;left:' + l + 'pt;top:' + t + 'pt;width:' + w + 'pt;height:' + h +
        'pt;font-size:' + sz + 'pt;line-height:1;color:rgba(0,0,0,0.01);white-space:pre;overflow:hidden;">' +
        escapeHTML(txt) + '</div>';
    }).join("");
    return '<!doctype html><html lang="' + escapeHTML(language || "und") + '"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">' +
      '<style>@page{size:' + size + ';margin:0}html,body{margin:0;padding:0}main{position:absolute;left:0;top:0;' +
      'width:' + layout.width + 'pt;height:' + layout.height + 'pt;overflow:hidden}img{position:absolute;' +
      'inset:0;width:100%;height:100%}a.sfb-lk{color:inherit;text-decoration:none}' + eqCss + '</style></head><body><main><img alt="" src="' + image + '">' +
      refTags + tags + '</main></body></html>';
  }

  async function readPage(item, reader, number, job, layout) {
    job.check();
    if (layout) await FulltextOCR.processPage(layout,number,reader.pageCount,job);
    job.check();
    // A PDF can be readable even if its font has no usable glyph positions.
    if (!layout || !layout.hasText) {
      const native = await FulltextScheduler.bounded(
        () => Zotero.PDFWorker.getFullText(item.id, [number - 1], true), 30000, () => job.check());
      job.check();
      const text = native.text.trim();
      return { hasText: !!text, texts: text ? [text] : [] };
    }
    const texts = layout.blocks.map(block => block.text).concat(layout.unplaced);
    return { layout, hasText: layout.hasText, texts };
  }

  async function writePair({ translated, doc, source, twin, typesetter, browser, folder,
    options, number, job, quality, notes, reader, mediaTargets, docLinkStyle, docInfo, editor }) {
    const { layout, results, hasText, equations = [] } = translated;
    function checkDisplays(written=new Set()) {
      if(!quality || !layout?.displayBands || typeof FulltextEquations==="undefined")return;
      const checks=FulltextEquations.checkDisplays(layout,written);
      if(editor?.displays)editor.displays(number,checks);
      else if(checks.some(c=>!c.ok))(quality.displayReview ??= []).push(number);
    }
    if (!layout) {
      notes.push(...results);
      repeatPageContents(source, twin);
      return hasText;
    }
    const plan = FulltextComposition.plan(layout, results, typesetter);
    const { replacements, translations } = plan;
    notes.push(...plan.notes);
    if (quality && plan.retained) (quality.placementReview ??= []).push(number);
    const imprints=typeof FulltextNative!=="undefined" &&
      FulltextNative.prepareDisplays?.(doc,source,layout);
    for (const eq of layout.displayBands||[]) {
      const imprint=imprints?.get?.(eq.impression);
      if(!imprint)continue;
      for(const line of [...eq.lines,...(eq.numberLines||[])])layout.displayLines?.delete(line);
      replacements.push({
        block:{isEquationBlock:true,eraseRect:eq.eraseRect,box:eq.box,lines:[],imprint},
        placed:{text:"",style:"display:none;"},isEquation:true,displayLines:eq.lines
      });
    }
    for (const eq of equations) {
      if(imprints?.has?.(eq.impression))continue;
      // A complex expression may have no safe browser approximation.
      // Leave the source visible if its encoded font was unavailable.
      if(eq.physicalLatex && !eq.form?.math)continue;
      const eqStyle = typesetter.placeEquation?.(eq, eq.html);
      if (eqStyle) {
        for (const line of eq.lines || []) layout.displayLines?.delete(line);
        for (const line of eq.numberLines || []) layout.displayLines?.delete(line);
        replacements.push({
          block: { isEquationBlock: true, eraseRect: eq.eraseRect, box: eq.box, lines: [] },
          placed: { text: "", rawHTML: eq.html, style: eqStyle },
          isEquation: true,displayLines:eq.lines
        });
      }
    }
    if (!replacements.length) {
      checkDisplays();
      repeatPageContents(source, twin);
      if (typeof FulltextLinks !== "undefined") {
        const prunePlan = FulltextLinks.planPageLinks(doc, source, twin, layout, [], null, docInfo);
        if (prunePlan?.staleNames?.size) FulltextLinks.applyPageLinks(doc, source, twin, layout, prunePlan, typesetter);
      }
      return layout.hasText;
    }
    const linkPlan = typeof FulltextLinks !== "undefined"
      ? FulltextLinks.planPageLinks(doc, source, twin, layout, replacements, mediaTargets, docInfo)
      : null;
    let image, linkStyles, native;
    try {
      const removed=replacements.map(r=>r.block);
      if (typeof FulltextNative !== "undefined") native=FulltextNative.plan(source,layout,removed);
      const draw = () => FulltextScheduler.bounded(
        () => PDFLayout.background(layout, removed, job, linkPlan ? linkPlan.linkRects : null, native),
        45000, () => job.check());
      let bgOut;
      try {
        await reader.restore(layout, number - 1);
        bgOut = await draw();
      }
      catch (error) {
        job.check();
        native=null;
        await reader.restore(layout, number - 1, true);
        bgOut = await draw();
      }
      if (typeof bgOut === "string") { image = bgOut; }
      else { image = bgOut.image; linkStyles = bgOut.linkStyles; }
    } catch (error) {
      job.check();
      Zotero.logError(error);
      // Keep the intact page and all translations already received from the
      // provider, including overflow. Continue the remaining page pairs.
      repeatPageContents(source, twin);
      checkDisplays();
      notes.length = 0;
      for (const text of translations) notes.push(text);
      return true;
    }
    if (linkStyles?.size && docLinkStyle && !docLinkStyle.color) {
      for (const st of linkStyles.values()) {
        if (st.color) { docLinkStyle.color = st.color; break; }
      }
    }
    const styledByRep = new Map();
    if (linkPlan) {
      for (const [rep, items] of linkPlan.pendingByRep) {
        const list = [];
        for (const it of items) {
          const st = linkStyles?.get(it.id) || (docLinkStyle?.color && it.isCitationOrMedia ? { color: docLinkStyle.color } : null);
          list.push({ start: it.range.start, end: it.range.end, linkKey: it.linkKey, ...(st || {}) });
        }
        if (list.length) styledByRep.set(rep, list);
      }
      for (const [rep, items] of linkPlan.synthByRep) {
        const list = styledByRep.get(rep) || [];
        const synthColor = docLinkStyle?.color || "rgb(24,92,165)";
        for (const it of items) {
          list.push({ start: it.range.start, end: it.range.end, linkKey: it.linkKey, color: synthColor });
        }
        if (list.length) styledByRep.set(rep, list);
      }
    }
    const boxes = replacements.map(rep => ({
      ...rep.placed,
      leadStyle: rep.block.leadStyle,
      boxRect: rep.block.box || rep.block.rect,
      styledSpans: styledByRep.get(rep),
      style: rep.placed.style + "color:" + (rep.block.color || "#161616") + ";"
    }));
    const fallbackLines = native?.fallback ||
      [...new Set([...(layout.refLines || []), ...(layout.lines || []).filter(l => l.tableCell || l.identifier)])];
    const untouchedRefs = fallbackLines.filter(ln => {
      if (!Array.isArray(ln?.rect) || ln.rect.length !== 4) return false;
      const [rl, rt, rr, rb] = ln.rect;
      return !boxes.some(b => {
        const br = b.boxRect;
        return br && Math.min(rr, br[2]) - Math.max(rl, br[0]) > 2 && Math.min(rb, br[3]) - Math.max(rt, br[1]) > 2;
      });
    });
    const html = placedHTML(layout, image, boxes, options.langto, untouchedRefs);
    const printed = await printPage(browser, folder, number, html, layout, job.owner);
    const printedRects = linkPlan && typeof FulltextLinks !== "undefined"
      ? FulltextLinks.extractPrintedLinkRects(printed, layout)
      : null;
    await applyPrintedLayer(doc, twin, printed, layout);
    for(const {block} of replacements)block.imprint?.paint(twin);
    if (quality) {
      const written=replacements.filter(r => r.isEquation &&
        (!r.block.imprint || !r.block.imprint.keepSource && r.block.imprint.latex));
      quality.latexEquations += written.length;
      checkDisplays(new Set(written.map(r=>r.displayLines)));
      if(imprints?.size)quality.embeddedDisplays=(quality.embeddedDisplays||0)+
        [...imprints.values()].filter(im=>!im.keepSource).length;
    }
    native?.write?.(doc,twin);
    if (quality && native?.stats?.replayed) quality.nativeMathRegions=(quality.nativeMathRegions||0)+native.stats.replayed;
    if(layout.figureLabels?.length && typeof FulltextNative!=="undefined") {
      try {await FulltextNative.writeLabels(doc,twin,layout,replacements.map(r=>r.block));}
      catch (error) {Zotero.logError(error);}
    }
    if (linkPlan && typeof FulltextLinks !== "undefined") {
      const { relocated, synthesized } = FulltextLinks.applyPageLinks(doc, source, twin, layout, linkPlan, typesetter, printedRects);
      if (quality) {
        quality.relocatedLinks += relocated;
        quality.synthesizedLinks += synthesized;
        if (printedRects?.size) quality.exactPrintedLinks = (quality.exactPrintedLinks || 0) + printedRects.size;
      }
    }
    return layout.hasText;
  }

  async function create(item, job, settings) {
    const { api, options, formulaFiles } = settings.provider || await FulltextProviders.connect(item.id);
    try {
      options.documentTitle = item.parentItem?.getField?.("title") || item.getField?.("title") || "";
    } catch { options.documentTitle = ""; }
    job.quality = { batchHits: 0, fallbackBlocks: 0, relocatedLinks: 0, synthesizedLinks: 0, latexEquations: 0 };
    let checkpoint;
    const eqState = {
      enabled: Zotero.Prefs.get("bilingualPDF.latexEquations") !== false,
      cloud: !!formulaFiles,
      filesConfig: formulaFiles,
      filesApiUnsupported: false
    };
    const library = Zotero.Libraries.get(item.libraryID);
    if (!library.editable || !library.filesEditable) throw new Error("这个文库没有添加附件的权限。");
    if (!await item.getFilePathAsync()) throw new Error("本机找不到原 PDF。请先下载或重新定位附件。");
    const tempRoot = Zotero.getTempDirectory();
    const folder = tempRoot.clone();
    folder.append("fulltext-bilingual");
    folder.createUnique(Ci.nsIFile.DIRECTORY_TYPE, 0o700);
    let browser, typesetter, reader;
    try {
      const source = PathUtils.join(folder.path, "source.pdf");
      job.report("正在导出原页和 Zotero 批注…", 1);
      // Explicitly copy annotations. Transfer mode would erase them from Zotero.
      await Zotero.PDFWorker.export(item.id, source, true, undefined, false);
      job.check();
      let doc;
      try {
        doc = await PDFLib.PDFDocument.load(new Uint8Array(await IOUtils.read(source)), { updateMetadata: false });
      } catch (error) {
        if (/encrypt|password/i.test(String(error))) throw new Error("此 PDF 已加密。请使用可编辑的无密码副本。");
        throw error;
      }
      const originals = doc.getPages().slice();
      const originalPages = originals.length;
      const labels = pageLabels(doc);
      if (labels.isPaired()) throw new Error(english ?
        "This attachment already contains paired translations. Select the original PDF, or use the layout conversion command." :
        "此附件已有原文和译文对照页。请选择原文 PDF，或在阅读器中转换已有双语版的版式。");
      const docInfo = typeof FulltextLinks !== "undefined" ? FulltextLinks.buildValidDestinations(doc) : null;
      job.ocr = FulltextOCR.prepare();
      job.report("正在读取原页的文字位置、分栏和图表…", 3);
      reader = await PDFLayout.openSource(item.id, doc, job);
      job.releasePreview = reader.close;
      if (reader.pageCount !== originalPages) throw new Error("打开的 PDF 与导出副本页数不同，请重新打开原附件后再试。");
      const pages = [];
      const ai=FulltextAIService.open(job);
      try {
        for (let i = 0; i < originalPages; i++) {
          job.check();
          job.report(english ? `Reading text and layout · ${i + 1} / ${originalPages}…` : `正在读取文字和版面 ${i + 1} / ${originalPages} 页…`, 3 + 2 * i / originalPages);
          const layout=await reader.page(i);
          await ai?.inspect(layout,i+1,originalPages);
          pages.push(await readPage(item,reader,i+1,job,layout));
        }
      } finally { ai?.close(); }
      job.report("正在衔接跨栏、跨页的段落…", 5);
      FulltextFlow.keepRunningTitles(pages);
      const flow = FulltextFlow.plan(pages);
      const proof = settings.proof ?? (FulltextScholarly.target(options.langto) ? await FulltextProviders.proofSettings() : null);
      const editor = FulltextEditorial.begin(flow,options,job.quality,proof);
      for (const frag of flow.fragments.flat()) {
        if (frag.block && frag.group) frag.block.flowGroup = frag.group;
      }
      const mediaTargets = typeof FulltextLinks !== "undefined" ? FulltextLinks.buildMediaTargets(pages, originals, docInfo) : new Map();
      if(docInfo?.repairs?.size)job.quality.repairedDestinations=docInfo.repairs.size;
      const docLinkStyle = { color: null };
      typesetter = PDFLayout.typesetter(options.langto, settings.fontStyle, job.owner);
      const { HiddenBrowser } = ChromeUtils.importESModule("chrome://zotero/content/HiddenBrowser.mjs");
      browser = new HiddenBrowser({ useHiddenFrame: false, blockRemoteResources: true });
      if (job.ocr.ai) job.ocr.ai.seams=flow.seams.filter(s=>s.ai).length;
      checkpoint = FulltextTranslation.begin(api, options);
      const translate = FulltextFlow.translator(flow, (texts, i, pageJob) =>
        FulltextTranslation.page(api, options, texts, i + 1, originalPages, { ...pageJob, quality: job.quality, editor, checkpoint }),
        (block, text) => {
          const style = typesetter.place(block, text);
          if (!style) return false;
          const m = style.match(/font-size:([\d.]+)pt/);
          return !m || !block.size || Number(m[1]) >= block.size * 0.86;
        }, typeof FulltextLinks !== "undefined" && FulltextLinks.flowCitations
          ? FulltextLinks.flowCitations(pages, originals, docInfo) : undefined);
      let imagePages = 0;
      // The output document grows as pairs are inserted. A later parallel
      // request must always address the immutable, original page sequence.
      let equationSource;
      const singlePageBytes = async pageIndex => {
        if (!eqState.enabled || eqState.cloud === false) return null;
        equationSource ??= IOUtils.read(source).then(bytes =>
          PDFLib.PDFDocument.load(new Uint8Array(bytes), { updateMetadata: false }));
        const originalDoc = await equationSource;
        job.check();
        const mini = await PDFLib.PDFDocument.create();
        const [copied] = await mini.copyPages(originalDoc, [pageIndex]);
        mini.addPage(copied);
        return mini.save({ updateFieldAppearances: false });
      };
      const appendices = [], pairs = [], twins = new Array(originalPages);
      await FulltextTranslation.pages(originalPages, job,
        async (i, pageJob) => {
          const [results, equations] = await Promise.all([
            translate(i, pageJob),
            eqState.enabled && pages[i].layout && typeof FulltextEquations !== "undefined"
              ? FulltextEquations.recognizePage(pages[i].layout, () => singlePageBytes(i), i + 1, pageJob, eqState)
              : []
          ]);
          return { ...pages[i], results, equations };
        },
        async (translated, i, pageJob) => {
          labels.original(i, 2 * i);
          const twin = matchingPage(doc, originals[i], 2 * i + 1);
          twins[i] = twin;
          labels.translation(i + 1, 2 * i + 1, 1);
          pairs.push({ original: 2 * i + 1, translation: 2 * i + 2 });
          const notes = [];
          // Serialize the shared Gecko printer and the large background
          // canvases, per page. Translation of other pages and papers runs on.
          const hasText = await FulltextScheduler.print(pageJob.check, () =>
            writePair({ translated, doc, source: originals[i], twin, typesetter,
              browser, folder: folder.path, options, number: i + 1, job: pageJob, quality: job.quality, notes, reader,
              mediaTargets, docLinkStyle, docInfo, editor }));
          if (!hasText) imagePages++;
          if (notes.length) appendices.push({ number: i + 1, notes });
        });
      if (typeof FulltextLinks !== "undefined") {
        const origToTwinRef = new Map();
        for (let i = 0; i < originalPages; i++) {
          if (originals[i]?.ref && twins[i]?.ref) origToTwinRef.set(String(originals[i].ref), twins[i].ref);
        }
        FulltextLinks.remapTwinInternalLinks(doc, twins, origToTwinRef, docInfo);
      }
      if (imagePages === originalPages) throw new Error(job.ocr.mode === "native"
        ? "未找到文字层。请在设置的「双语全文翻译 → PDF 识别」中启用智能混合。"
        : "未识别到可翻译的英文正文。请在「PDF 识别」测试本地 OCR 或检查扫描清晰度。");
      for (const { number, notes } of appendices) {
        job.check();
        const html = translationHTML(notes, number, originalPages, options.langto, settings.fontStyle);
        const printed = await FulltextScheduler.print(() => job.check(), () =>
          printPage(browser, folder.path, "extra-" + number, html, null, job.owner));
        const pages = await doc.copyPages(printed, printed.getPageIndices());
        labels.translation(number, doc.getPageCount(), pages.length, true);
        for (const page of pages) {
          doc.addPage(page);
          pairs.push({ original: 2 * number - 1, translation: doc.getPageCount(), supplement: true });
        }
      }
      labels.finish();
      // A finished printer retains the last HTML page and its bitmap. Drop
      // both before waiting for attachment I/O. Only column formats still
      // need PDF.js to measure the original ink.
      browser.destroy();
      browser = null;
      typesetter.close();
      typesetter = null;
      const outputSource = {};
      if (settings.formats.some(type => type.columns)) {
        Object.assign(outputSource,{pdf:reader.pdf,win:reader.win,layouts:pages});
      } else {
        reader.close();
        delete job.releasePreview;
        reader = null;
      }
      job.report("正在准备输出文件…", 94);
      const result = await FulltextScheduler.publish(() => job.check(), async () => {
        if (doc.getPageCount() !== originalPages + pairs.length) throw new Error("导出前发现原译页数不匹配。");
        FulltextOutput.validate(pairs,doc.getPageCount());
        const bytes = await doc.save({ updateFieldAppearances: false });
        return FulltextOutput.save(item, job, folder.path, bytes, pairs, settings, outputSource);
      });
      editor?.finish();
      return { ...result, originalPages, imagePages, supplements: appendices.length, ocr:job.ocr, quality: job.quality };
    } catch (error) {
      checkpoint?.finish(error);
      throw error;
    } finally {
      reader?.close();
      delete job.releasePreview;
      typesetter?.close();
      browser?.destroy();
      if (folder.parent.equals(tempRoot)) {
        await IOUtils.remove(folder.path, { recursive: true, ignoreAbsent: true }).catch(error => Zotero.logError(error));
      }
    }
  }

  return { create, pageLabels, copyPageAnnotations };
})();
