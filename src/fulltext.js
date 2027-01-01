/* global Zotero, FulltextProviders, FulltextScholarly, PDFLib, PDFLayout, FulltextNative, FulltextTranslation, FulltextVerification, FulltextEditorial, FulltextText, FulltextFlow, FulltextComposition, FulltextOutput, FulltextScheduler, FulltextLinks, FulltextEquations, ChromeUtils, Ci, IOUtils, PathUtils */
"use strict";

var FulltextPDF = (() => {
  const english = !!globalThis.FulltextLocale?.en;
  function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  // Invisible selection over retained table cells and nomenclature.
  // A single PDF text run can span a large hole occupied by an index,
  // tensor or another cell. Stretching the run's text uniformly over
  // that hole moves the selectable letters away from the printed ones.
  // Split only at established gaps and never reconstruct missing text.
  function selectionRuns(line,text){
    const fallback=[line];
    if(!(line.nomenclature||line.tableCell) || line.ocr || line.rotation ||
       !(line.size>0) || !Number.isFinite(line.size) || !Array.isArray(line.glyphBoxes) ||
       line.glyphBoxes.length<2 || line.glyphBoxes.length>512)return fallback;
    const marks=[],em=line.size;
    let previous=null,wide=false;
    const [x,y,r,b]=line.rect;
    for(const box of line.glyphBoxes){
      if(!Array.isArray(box)||typeof box[0]!=="string")return fallback;
      if(!box[0].trim())continue;
      const [value,l,t,h,d]=box;
      if(![l,t,h,d].every(Number.isFinite)||h<=l||d<=t||l<x-.3*em||t<y-.3*em||h>r+.3*em||d>b+.3*em||
         previous && (previous[1]>=l || previous[3]-l>.19*em))return fallback;
      const gap=previous?l-previous[3]:0;
      if(gap>=.8*em)wide=true;
      marks.push({box,gap,value});previous=box;
    }
    if(!wide || marks.length<2)return fallback;
    // Positions refer to the exact selected string. A ligature, an OCR
    // substitution or an extra mark invalidates the mapping as a whole.
    const groups=[];
    let start=0;
    for(const {box:[,l,t,h,d],gap,value} of marks){
      while(start<text.length && /\s/u.test(text[start]))start++;
      if(!text.startsWith(value,start))return fallback;
      const last=groups.at(-1);
      if(!last || gap>=.65*em || (line.nomenclature && gap>.28*em)){
        groups.push({start,end:start+value.length,rect:[l,t,h,d],glyphBoxes:[[value,l,t,h,d]]});
      }else{
        last.end=start+value.length;
        last.rect=[last.rect[0],Math.min(last.rect[1],t),h,Math.max(last.rect[3],d)];
        last.glyphBoxes.push([value,l,t,h,d]);
      }
      start+=value.length;
    }
    if(start!==text.length || groups.length>48)return fallback;
    return groups.map(g=>({...line,rect:g.rect,glyphBoxes:g.glyphBoxes,text:text.slice(g.start,g.end)}));
  }

  function translationHTML(parts, number, total, language, fontStyle) {
    const mathCSS = typeof FulltextFonts !== "undefined" && FulltextFonts.mathFontCSS ? FulltextFonts.mathFontCSS() : "";
    const body = parts.filter(part => FulltextText.plain(part).trim())
      .map(part => `<p dir="auto">${FulltextText.html(part)}</p>`).join("\n");
    return `<!doctype html><html lang="${escapeHTML(language || "und")}"><head>
      <meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; style-src 'unsafe-inline'">
      <title>${english ? "Translation of page " + number : "原文第 " + number + " 页的译文"}</title><style>
      ${mathCSS}
      @page { size: A4; margin: 17mm 18mm; }
      body { margin: 0; color: #17212b; font-size: 11.5pt; line-height: 1.6; ${fontStyle} }
      h1 { font-size: 14pt; font-weight: 600; margin: 0 0 6mm; border-bottom: .6pt solid #777; padding-bottom: 2mm; }
      p { margin: 0 0 3mm; overflow-wrap: anywhere; white-space: pre-wrap; orphans: 2; widows: 2; }
      </style></head><body><h1 lang="${english ? "en" : "zh-CN"}">${FulltextText.html(english ? "Page " + number + " / " + total + " · Additional translation" : "原文第 " + number + " / " + total + " 页 · 补充译文")}</h1>${body}</body></html>`;
  }

  // A suspended or discarded content process can fail to load the local HTML.
  // Recreate only that browser. A late navigation must never print another page
  // and a failed print, file write, or translation must not be repeated here.
  function pagePrinter(createBrowser) {
    let active;
    function destroy() {
      const previous = active;
      active = null;
      previous?.destroy();
    }
    async function open(path, number, check) {
      const expected = Zotero.File.pathToFileURI(path);
      let cause;
      for (let attempt = 0; attempt < 3; attempt++) {
        check();
        active ??= createBrowser();
        let ready = false;
        try {
          if (await active.load(path)) {
            await active.waitForDocument();
            try { await active.browsingContext?.window?.document?.fonts?.ready; } catch {}
            ready = active.currentURI?.spec === expected;
          }
        } catch (error) {
          cause = error;
        }
        if (ready) {
          check();
          return active.browsingContext;
        }
        destroy();
      }
      check();
      throw new Error(english ? `Cannot load translated page ${number}.` : `第 ${number} 页译文载入失败。`, { cause });
    }
    return { open, destroy };
  }

  async function printPage(browser, folder, number, html, size, job, includeBytes=false) {
    const htmlPath = PathUtils.join(folder, `translation-${number}.html`);
    const pdfPath = PathUtils.join(folder, `translation-${number}.pdf`);
    await IOUtils.writeUTF8(htmlPath, html);
    const context = await browser.open(htmlPath, number, () => job.check());
    // The task window can close while its print frame is loading.
    job.check();
    const print = job.owner?.PrintUtils || Zotero.getMainWindow().PrintUtils;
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
    await context.print(settings);
    const bytes=new Uint8Array(await IOUtils.read(pdfPath));
    const printed = await PDFLib.PDFDocument.load(bytes);
    await IOUtils.remove(htmlPath);
    await IOUtils.remove(pdfPath);
    return includeBytes ? {pdf:printed,bytes} : printed;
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
    function prefix(index) {
      try {
        const { rule, rangeStart } = rules[index];
        const value = rule.lookup(name("P"))?.decodeText?.() || "";
        if (/^(?:补|Extra) \d+[–-]$/.test(value) && String(rule.get(name("S"))) === "/D") {
          return value + ((rule.lookupMaybe(name("St"), PDFNumber)?.asNumber() || 1) + index - rangeStart);
        }
        return value;
      }
      catch { return ""; }
    }
    return {
      prefix,
      isPaired() {
        // An imported bilingual file may have lost both the title and
        // filename suffix. Require a consistent series of alternating
        // translation labels, including any trailing supplement labels.
        if (ranges.size < 2 || typeof FulltextComparison==="undefined" || !FulltextComparison.pairsForLabels) return false;
        const prefixes = rules.map((_, index) => prefix(index));
        return !!FulltextComparison.pairsForLabels(prefixes);
      },
      original(index, outputIndex, renumber = false) {
        if (renumber) {
          labels.push(PDFNumber.of(outputIndex));
          labels.push(doc.context.obj({ S:"D", St:index+1 }));
          return;
        }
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

  // The library file is the master, even when the user has annotated it in
  // Zotero. Its annotation exporter is allowed to rewrite the entire PDF.
  // Read just the requested local marks from that file. Never copy a page,
  // a link, a form, or a destination from the annotation export.
  function appendLocalMarks(doc, annotated, keys) {
    const { PDFName, PDFArray, PDFDict, PDFObjectCopier } = PDFLib;
    const n = PDFName.of;
    const original = doc.getPages(), exported = annotated.getPages();
    const invalid = () => {
      throw new Error(english ? "Could not match Zotero annotations to the original PDF. Reopen the attachment and retry." :
        "无法将 Zotero 批注与原 PDF 对应。请重新打开原附件后再试。");
    };
    if (original.length !== exported.length) invalid();
    const copier = PDFObjectCopier.for(annotated.context, doc.context);
    const supported = new Set(["/Highlight", "/Underline", "/StrikeOut", "/Squiggly", "/Ink", "/Text",
      "/FreeText", "/Square", "/Circle", "/Line", "/Polygon", "/PolyLine", "/Stamp", "/Caret"]);
    const identity = mark => mark.lookup(n("Zotero:Key"))?.decodeText?.() ||
      /^Zotero-(.+)$/.exec(mark.lookup(n("NM"))?.decodeText?.() || "")?.[1];
    const pending = new Set(keys), plans = [];
    for (let i = 0; i < original.length; i++) {
      const source = original[i], extra = exported[i];
      const annots = extra.node.lookupMaybe(n("Annots"), PDFArray);
      if (!annots) continue;
      const additions = new Map();
      for (let j = 0; j < annots.size(); j++) {
        const mark = annots.lookupMaybe(j, PDFDict);
        if (!mark || !supported.has(String(mark.get(n("Subtype"))))) continue;
        const id = identity(mark);
        if (!id || !keys.has(id)) continue;
        pending.delete(id);
        additions.set(mark, null);
      }
      if (!additions.size) continue;
      const before = source.getCropBox(), after = extra.getCropBox();
      if (source.getRotation().angle !== extra.getRotation().angle ||
          ["x","y","width","height"].some(k => Math.abs(before[k]-after[k]) > .02)) invalid();
      // A note may own a separate popup. Resolve relations only within this
      // group so a /P or /Parent cannot pull in a second page tree.
      for (const parent of Array.from(additions.keys())) {
        const popup = parent.lookup(n("Popup"));
        if (popup instanceof PDFDict && String(popup.get(n("Subtype"))) === "/Popup") additions.set(popup, null);
      }
      const batch = [];
      for (const mark of additions.keys()) {
        const clean = mark.clone(annotated.context);
        for (const key of ["P","Parent","Popup","IRT","A","AA","Dest","StructParent"]) clean.delete(n(key));
        const copy = copier.copy(clean);
        copy.set(n("P"), source.ref);
        const ref = doc.context.register(copy);
        additions.set(mark, ref);
        batch.push({ mark, copy, ref });
      }
      // addAnnot() normalizes the source page and wraps its content streams
      // in q/Q. Clone only /Annots, which may itself be shared by two pages.
      const list = source.node.lookupMaybe(n("Annots"), PDFArray)?.clone() || doc.context.obj([]);
      for (const { mark, copy, ref } of batch) {
        for (const key of ["Parent","Popup","IRT"]) {
          const related = additions.get(mark.lookup(n(key)));
          if (related) copy.set(n(key), related);
        }
        list.push(ref);
      }
      plans.push({ source, list });
    }
    if (pending.size) invalid();
    for (const {source,list} of plans) source.node.set(n("Annots"),list);
    return keys.size;
  }

  async function addLocalMarks(item, doc, path, job) {
    const keys = new Set(item.getAnnotations().filter(x => !x.annotationIsExternal).map(x => x.key));
    if (!keys.size) return 0;
    // transfer=false leaves the annotations in the user's library.
    await Zotero.PDFWorker.export(item.id, path, true, undefined, false);
    job.check();
    const overlay = await PDFLib.PDFDocument.load(new Uint8Array(await IOUtils.read(path)), { updateMetadata: false });
    return appendLocalMarks(doc, overlay, keys);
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

  function repeatPageContents(source, twin, references=false) {
    const n = key => PDFLib.PDFName.of(key);
    const resources=references && typeof FulltextNative!=="undefined" && FulltextNative.referenceResources?.(source);
    twin.node.set(n("Resources"), resources || source.node.Resources());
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

  function foreground(block) {
    const keep=block.reverseInk || block.color==="#ffffff";
    return "color:"+(block.color || "#161616")+";"+(keep ? "print-color-adjust:exact;" : "");
  }

  function placedHTML(layout, image, boxes, language, refLines = []) {
    const size = layout.width + "pt " + layout.height + "pt";
    const eqCss = typeof FulltextEquations !== "undefined" ? FulltextEquations.mathCSS() : "";
    const mathCSS = typeof FulltextFonts !== "undefined" && FulltextFonts.mathFontCSS ? FulltextFonts.mathFontCSS() : "";
    const tags = boxes.map(b => b.rawHTML
      ? '<div style="' + escapeHTML(b.style) + '">' + b.rawHTML + '</div>'
      : '<div dir="auto" style="' + escapeHTML(b.style) + '">' +
        (b.styledSpans?.length && typeof FulltextLinks !== "undefined"
          ? FulltextLinks.decorateBlockHTML(b.text, b.styledSpans, b.leadStyle)
          : FulltextText.html(b.text,b.leadStyle)) + '</div>').join("");
    const refTags = refLines.map(({ text, style }) =>
      '<div style="' + escapeHTML(style) + '">' + escapeHTML(text) + '</div>').join("");
    return '<!doctype html><html lang="' + escapeHTML(language || "und") + '"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; font-src data:; style-src \'unsafe-inline\'">' +
      '<style>' + mathCSS + '@page{size:' + size + ';margin:0}html,body{margin:0;padding:0}main{position:absolute;left:0;top:0;' +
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

  // A render owns its capture state. A previous attempt can have consumed
  // fallback rows and collected only part of a page when the reader closes.
  async function renderBackground({ source, layout, removed, results, job, linkPlan, reader, number, verification }) {
    const draw = native => FulltextScheduler.bounded(
      onCancel => PDFLayout.background(layout, removed, job, linkPlan?.linkRects ?? null, native,
        (ctx, scale) => verification?.background?.(number - 1, removed, ctx, scale), onCancel),
      45000, () => job.check());
    let fallback = null;
    async function render(reopen) {
      // Only restore() can replace the PDF.js page and validate its size.
      await reader.restore(layout, number - 1, reopen);
      job.check();
      let native;
      try {
        native = typeof FulltextNative === "undefined" ? null :
          FulltextNative.plan(source, layout, removed, results);
        if (!fallback && native?.fallback) fallback = { fallback: native.fallback.slice() };
        return { native, bgOut: await draw(native) };
      } catch (error) {
        job.check();
        // A defective native font can fail on both readers. Keep the original
        // ink and use the untouched selection rows, never a partial writer.
        // A second timeout must not start a third long render.
        if (!reopen || error?.code === "DEADLINE_EXCEEDED" || native === null ||
            (native && !native.capture && !native.restore)) throw error;
        return { native: fallback, bgOut: await draw(null) };
      }
    }
    try { return await render(false); }
    catch (error) {
      job.check();
      return render(true);
    }
  }

  async function writePair({ translated, doc, source, twin, typesetter, browser, folder,
    options, number, job, quality, notes, reader, mediaTargets, docLinkStyle, docInfo, editor, verification }) {
    const { layout, results, hasText, equations = [] } = translated;
    function checkDisplays(written=new Set()) {
      if(!quality || !layout?.displayBands || typeof FulltextEquations==="undefined")return;
      const checks=FulltextEquations.checkDisplays(layout,written);
      if(editor?.displays)editor.displays(number,checks,layout.displayBands);
      else if(checks.some(c=>!c.ok || c.review))(quality.displayReview ??= []).push(number);
    }
    if (!layout) {
      notes.push(...results);
      repeatPageContents(source, twin);
      return hasText;
    }
    const plan = FulltextComposition.plan(layout, results, typesetter);
    verification?.placement(number-1,results,plan);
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
      repeatPageContents(source, twin, !!layout.refLines?.length);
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
      const background = await renderBackground({
        source, layout, removed, results, job, linkPlan, reader, number, verification
      });
      native = background.native;
      const { bgOut } = background;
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
      leadStyle: FulltextText.placementHint(rep.block.leadStyle,rep.placed.style),
      boxRect: rep.block.printBox || rep.block.box || rep.block.rect,
      styledSpans: styledByRep.get(rep),
      style: rep.placed.style + foreground(rep.block)
    }));
    const fallbackLines = native?.fallback ||
      [...new Set([...(layout.refLines || []), ...(layout.lines || []).filter(l => l.tableCell || l.identifier)])];
    const untouchedRefs = fallbackLines.filter(ln => {
      if (ln?.shadowOf || !Array.isArray(ln?.rect) || ln.rect.length !== 4) return false;
      const [rl, rt, rr, rb] = ln.rect;
      return !boxes.some(b => {
        const br = b.boxRect;
        return br && Math.min(rr, br[2]) - Math.max(rl, br[0]) > 2 && Math.min(rb, br[3]) - Math.max(rt, br[1]) > 2;
      });
    });
    const copyLines = [];
    for (const line of untouchedRefs) {
      const text = FulltextText.plain(line.text || "").replace(/[\r\n]+/g, " ").trim();
      if (!text) continue;
      for(const run of selectionRuns(line,text)){
        const value=run===line?text:run.text;
        const style=typesetter.retainedStyle(run,value,layout);
        if(style)copyLines.push({text:value,style});
      }
    }
    const render=output=>printPage(browser,folder,number,
      placedHTML(layout,image,output,options.langto,copyLines),layout,job,true);
    const readRects=linkPlan && typeof FulltextLinks!=="undefined"
      ? pdf=>FulltextLinks.extractPrintedLinkRects(pdf,layout) : null;
    const printed=verification ? await verification.print(number-1,boxes,reader.win,render,()=>job.check(),readRects)
      : (await render(boxes)).pdf;
    const printedRects=readRects?.(printed) ?? null;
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
      verification?.links?.(number-1,linkPlan,printedRects,relocated+synthesized);
      if (quality) {
        quality.relocatedLinks += relocated;
        quality.synthesizedLinks += synthesized;
        if (printedRects?.size) quality.exactPrintedLinks = (quality.exactPrintedLinks || 0) + printedRects.size;
      }
    }
    return layout.hasText;
  }

  async function create(item, job, settings) {
    job.quality = { batchHits: 0, fallbackBlocks: 0, relocatedLinks: 0, synthesizedLinks: 0, latexEquations: 0 };
    let checkpoint;
    const source = await item.getFilePathAsync();
    if (!source) throw new Error("本机找不到原 PDF。请先下载或重新定位附件。");
    let browser, typesetter, reader, tempRoot, folder;
    try {
      job.report("正在读取 PDF…", 1);
      const sourceBytes = new Uint8Array(await IOUtils.read(source));
      let doc;
      try {
        doc = await PDFLib.PDFDocument.load(sourceBytes, { updateMetadata: false });
      } catch (error) {
        if (/encrypt|password/i.test(String(error))) throw new Error("此 PDF 已加密。请使用可编辑的无密码副本。");
        throw error;
      }
      job.check();
      const originals = doc.getPages().slice();
      const originalPages = originals.length;
      const labels = pageLabels(doc);
      if (labels.isPaired()) throw new Error(english ?
        "This attachment already contains paired translations. Select the original PDF, or use the layout conversion command." :
        "此附件已有原文和译文对照页。请选择原文 PDF，或在阅读器中转换已有双语版的版式。");
      job.report("正在检查 PDF 文字层…", 2);
      reader = await PDFLayout.openSource(item.id, doc, job);
      job.releasePreview = reader.close;
      if (reader.pageCount !== originalPages) throw new Error("打开的 PDF 与导出副本页数不同，请重新打开原附件后再试。");
      if(await FulltextScanEvidence.imageOnly(reader,()=>job.check()))
        return {skipped:"image-only",saved:[],failed:[],originalPages};
      // No settings prompts, provider lookups, OCR, uploads or output
      // folders are needed for a scanned original. Validate the route
      // both sides of the asynchronous login reads before using it.
      if(settings.selection?.inactive)
        return {skipped:"setup",saved:[],failed:[],originalPages};
      if(settings.outputError)throw settings.outputError;
      const library = Zotero.Libraries.get(item.libraryID);
      if (!library.editable || !library.filesEditable) throw new Error("这个文库没有添加附件的权限。");
      settings.selection?.check();
      const {api,options,formulaFiles,vision}=settings.provider || await FulltextProviders.connect(item.id,undefined,job.meter);
      const proof=settings.proof ?? (FulltextScholarly.target(options.langto) ? await FulltextProviders.proofSettings(job.meter) : null);
      settings.selection?.check();
      job.check();
      try {
        options.documentTitle = item.parentItem?.getField?.("title") || item.getField?.("title") || "";
      } catch { options.documentTitle = ""; }
      const eqState = {
        enabled: Zotero.Prefs.get("bilingualPDF.latexEquations") !== false,
        cloud: !!formulaFiles, filesConfig: formulaFiles, filesApiUnsupported: false
      };
      tempRoot=Zotero.getTempDirectory();
      const candidate=tempRoot.clone();
      candidate.append("fulltext-bilingual");
      candidate.createUnique(Ci.nsIFile.DIRECTORY_TYPE,0o700);
      folder=candidate;
      await addLocalMarks(item, doc, PathUtils.join(folder.path, "annotations.pdf"), job);
      const docInfo = typeof FulltextLinks !== "undefined" ? FulltextLinks.buildValidDestinations(doc) : null;
      job.ocr = FulltextOCR.prepare();
      job.report("正在读取原页的文字位置、分栏和图表…", 3);
      const pages = [];
      const strokeCache=new Map();
      const ai=FulltextAIService.open(job);
      const detector=FulltextVision.open(vision,job,item.id);
      try {
        for (let i = 0; i < originalPages; i++) {
          job.check();
          job.report(english ? `Reading text and layout · ${i + 1} / ${originalPages}…` : `正在读取文字和版面 ${i + 1} / ${originalPages} 页…`, 3 + 2 * i / originalPages);
          const layout=await reader.page(i);
          // Both passes see the untouched page. No equation, line or
          // paragraph must first pass a text heuristic to be seen.
          if(detector){
            const registration=ai?.inspect(layout,i+1,originalPages);
            const [regions]=await Promise.all([
              detector.inspect(layout,i+1,originalPages,registration),registration
            ]);
            job.check();
            if(layout&&regions.length){
              layout.visionRegions=regions;
              FulltextAI.attachVision(layout);
              detector.validated(regions,layout.visionRegions);
            }
          } else await ai?.inspect(layout,i+1,originalPages);
          const prepared=await readPage(item,reader,i+1,job,layout);
          if(typeof FulltextVerification!=="undefined"){
            try{
              await FulltextVerification.captions(prepared.layout,strokeCache,()=>job.check());
              await FulltextVerification.columnSpace(prepared.layout,()=>job.check());
            }
            catch{job.check();}
          }
          pages.push(prepared);
        }
      } finally { ai?.close(); }
      // Capture the reader's original inferred hit areas before it sees a
      // second bibliography. Native PDF annotations never go through this map.
      const sourceHints = settings.formats.some(type => !type.columns && type.kind !== "mono") &&
        globalThis.FulltextReaderLinks?.capture(reader, originals, () => job.check());
      job.report("正在衔接跨栏、跨页的段落…", 5);
      if(job.ocr?.added && globalThis.FulltextRecognition?.scanVocabulary)
        job.ocr.repaired+=globalThis.FulltextRecognition.scanVocabulary(pages);
      FulltextFlow.keepRunningTitles(pages);
      const flow = FulltextFlow.plan(pages);
      if(detector)FulltextVision.bind(flow,pages,detector.stats);
      const editor = FulltextEditorial.begin(flow,options,job.quality,proof);
      for (const frag of flow.fragments.flat()) {
        if (frag.block && frag.group) frag.block.flowGroup = frag.group;
      }
      const verification=typeof FulltextVerification!=="undefined" ?
        FulltextVerification.begin(pages,flow,job.quality,editor,options.langto) : null;
      const mediaTargets = typeof FulltextLinks !== "undefined" ? FulltextLinks.buildMediaTargets(pages, originals, docInfo) : new Map();
      if(docInfo?.repairs?.size)job.quality.repairedDestinations=docInfo.repairs.size;
      const docLinkStyle = { color: null };
      typesetter = PDFLayout.typesetter(options.langto, settings.fontStyle, job.owner);
      await typesetter.ready;
      const { HiddenBrowser } = ChromeUtils.importESModule("chrome://zotero/content/HiddenBrowser.mjs");
      browser = pagePrinter(() => new HiddenBrowser({ useHiddenFrame: false, blockRemoteResources: true }));
      if (job.ocr.ai) job.ocr.ai.seams=flow.seams.filter(s=>s.ai).length;
      checkpoint = FulltextTranslation.begin(api, options);
      const fits=(block,text,emergency=false)=>{
        const style=typesetter.place(block,text);
        return style&&FulltextLineBreaker.acceptPlacement(block,style,emergency)||false;
      };
      fits.supportsEmergency=true;
      const translate = FulltextFlow.translator(flow, async (texts, i, pageJob) => {
          const values=await FulltextTranslation.page(api, options, texts, i + 1, originalPages,
            { ...pageJob, quality: job.quality, editor, checkpoint, verification, groups:flow.owned[i] });
          return verification ? verification.translate(i,values) : values;
        },
        fits, typeof FulltextLinks !== "undefined" && FulltextLinks.flowCitations
          ? FulltextLinks.flowCitations(pages, originals, docInfo) : undefined,
        verification?.distribution, typesetter);
      let imagePages = 0;
      // The output document grows as pairs are inserted. A later parallel
      // request must always address the immutable, original page sequence.
      let equationSource;
      const singlePageBytes = async pageIndex => {
        if (!eqState.enabled || eqState.cloud === false) return null;
        equationSource ??= PDFLib.PDFDocument.load(sourceBytes, { updateMetadata: false });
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
              mediaTargets, docLinkStyle, docInfo, editor, verification }));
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
          printPage(browser, folder.path, "extra-" + number, html, null, job));
        const pages = await doc.copyPages(printed, printed.getPageIndices());
        labels.translation(number, doc.getPageCount(), pages.length, true);
        for (const page of pages) {
          doc.addPage(page);
          pairs.push({ original: 2 * number - 1, translation: doc.getPageCount(), supplement: true });
        }
      }
      labels.finish();
      if (sourceHints) globalThis.FulltextReaderLinks.write(doc, await sourceHints, "D", reader, originals);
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
      if (folder?.parent.equals(tempRoot)) {
        await IOUtils.remove(folder.path, { recursive: true, ignoreAbsent: true }).catch(error => Zotero.logError(error));
      }
    }
  }

  return { create, pageLabels, copyPageAnnotations, addLocalMarks, _test: { selectionRuns, appendLocalMarks, pagePrinter, printPage, foreground, renderBackground } };
})();
