/* global Zotero, PDFLib, FulltextPDF, FulltextSpread, FulltextComparison, FulltextColumns, FulltextFonts, FulltextScheduler, IOUtils, Ci, PathUtils */
"use strict";

var FulltextOutput = (() => {
  const english = !!globalThis.FulltextLocale?.en;
  // Recognition must also work after a language change or a library sync.
  const labels = [
    ["Dual", "双语全文", "Paired pages", "双语"], ["Mono", "纯译文", "Translation"],
    ["Spread", "左右并排", "Side by side"], ["ColumnMono", "单栏译文", "Single column"],
    ["ColumnDual", "单栏双语", "Paired columns"], ["ColumnSpread", "单栏左右并排", "Columns side by side"]
  ];
  const types = labels.map(([key, zh, en, suffix = zh]) => ({
    key, title:english ? en : zh, suffix:english ? en : suffix, columns:key.startsWith("Column"),
    kind:key.replace(/^Column/, "").toLowerCase()
  }));

  function isResult(item) {
    // Do not retranslate an archived result if it is the parent’s first attachment.
    if (!item?.isPDFAttachment()) return false;
    const title = item.getField("title") || "";
    const filename = (item.attachmentFilename || "").toLowerCase();
    return title.startsWith("重排对照 · ") || filename.endsWith(" - 重排对照.pdf") ||
      (typeof FulltextComparison !== "undefined" && !!FulltextComparison.format(item)) ||
      labels.some(([,zh,en,suffix=zh]) => title.startsWith(zh + " · ") || title.startsWith(en + " · ") ||
        filename.endsWith(" - " + suffix + ".pdf") || filename.endsWith(" - " + en.toLowerCase() + ".pdf"));
  }

  // Snapshot these preferences once. An edit during a long job applies to the next PDF.
  function settings(only = null) {
    const pref = (key, fallback = false) => Zotero.Prefs.get("bilingualPDF." + key) ?? fallback;
    if (only === true) only = "Spread";
    const formats = types.filter(type => only ? type.key === only : pref("save" + type.key, type.key === "Dual"))
      .map(type => ({ ...type, open: !!only || pref("open" + type.key, type.key === "Dual") }));
    if (!formats.length) {
      throw new Error("请在「设置 → 双语全文翻译 → 默认生成文件」中至少勾选一种 PDF。");
    }
    const fontStyle = FulltextFonts.style(pref("fontChinese"), pref("fontEnglish"));
    return {
      formats, first: pref("translationFirst"), compare: pref("openComparison", true), fontStyle
    };
  }

  function validate(pairs, pageCount) {
    const numbers = pairs.flatMap(p => p.supplement ? [p.translation] : [p.original, p.translation]);
    if (!numbers.length || numbers.length !== pageCount || new Set(numbers).size !== pageCount ||
        numbers.some(n => !Number.isInteger(n) || n < 1 || n > pageCount)) {
      throw new Error("双语 PDF 的页数已变化，请重新打开后重试。");
    }
  }

  async function render(bytes, pairs, type, first, plans, check) {
    // Use a fresh document per derived version. Keep the canonical file only in
    // memory unless the user actually asked to save it.
    if (type.key === "Dual" && (pairs[0].translation < pairs[0].original) === first) return bytes;
    const doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    validate(pairs, doc.getPageCount());
    await FulltextSpread.compose(doc, pairs, check, { kind: type.kind, first, plans: type.columns ? plans : null });
    check();
    return doc.save({ updateFieldAppearances: false });
  }

  async function save(item, job, folder, bytes, pairs, config, source) {
    const { formats, first, compare } = config;
    const originalName = (item.attachmentFilename || "PDF").replace(/\.pdf$/i, "");
    const base = source.existing ? originalName.replace(/ - (?:(?:单栏)?(?:双语(?:全文|逐页)?|左右并排)|Paired (?:pages|columns)|(?:Columns )?Side by side)( - v?\d+\.\d+\.\d+)?$/i, "$1") : originalName;
    const title = item.parentItem?.getField("title") || base;
    const saved = [], failed = [];
    let plans;
    for (const [i, type] of formats.entries()) {
      job.check();
      try {
        const progress = 95 + 4 * i / formats.length;
        if (type.columns && !plans && !source.restored) {
          plans = await FulltextColumns.measure(source, pairs, job, progress);
        }
        const message = english ? "Saving " + type.title + " (" + (i + 1) + "/" + formats.length + ")…" :
          "正在保存" + type.title + "（" + (i + 1) + "/" + formats.length + "）…";
        job.report(message, progress);
        const data = source.restored ? bytes : await render(bytes, pairs, type, first, plans, () => job.check());
        job.check();
        const file = PathUtils.join(folder, type.key + ".pdf");
        await IOUtils.write(file, data);
        job.check();
        job.saving = true;
        const attachment = await Zotero.Attachments.importFromFile({
          file, libraryID: item.libraryID, parentItemID: item.parentID || undefined,
          collections: item.parentID ? undefined : item.getCollections(),
          title: type.title + " · " + title,
          fileBaseName: Zotero.File.getValidFileName(base + " - " + type.suffix),
          contentType: "application/pdf"
        });
        saved.push({ ...type, attachment, compare: compare && type.kind === "dual" });
      } catch (error) {
        job.check();
        Zotero.logError(error);
        failed.push({ type, error });
      }
    }
    if (!saved.length) throw failed[0].error;
    return { attachment: saved[0].attachment, saved, failed, splitPages: source.alreadyColumns ? undefined : plans?.size };
  }

  async function restore(item, job, folder, bytes, config) {
    job.report("正在还原原文和译文页…", 10);
    const doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    const { pairs, columns } = await FulltextSpread.restore(doc, config.first, (i, total) =>
      job.report("正在还原原文和译文页…", 10 + 75 * i / total));
    validate(pairs, doc.getPageCount());
    const column = columns || FulltextComparison.format(item) === "ColumnSpread";
    const target = types.find(type => type.key === (column ? "ColumnDual" : "Dual"));
    job.report("正在准备输出文件…", 90);
    const data = await doc.save({ updateFieldAppearances: false });
    return save(item, job, folder, data, pairs, { ...config, formats: [{ ...target, open: true }] },
      { existing: true, restored: true });
  }

  // Both directions use the selected file, including its Zotero annotations.
  async function convert(item, job, config, pairInfo) {
    const library = Zotero.Libraries.get(item.libraryID);
    if (!library.editable || !library.filesEditable) throw new Error("这个文库没有添加附件的权限。");
    const root = Zotero.getTempDirectory(), folder = root.clone();
    folder.append("fulltext-convert");
    folder.createUnique(Ci.nsIFile.DIRECTORY_TYPE, 0o700);
    try {
      const path = await item.getFilePathAsync();
      if (!path) throw new Error(english ? "Download or locate the PDF attachment first." :
        "本机找不到原 PDF。请先下载或重新定位附件。");
      let bytes = new Uint8Array(await IOUtils.read(path));
      if (item.getAnnotations().some(x => !x.annotationIsExternal)) {
        const doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
        await FulltextPDF.addLocalMarks(item, doc, PathUtils.join(folder.path, "annotations.pdf"), job);
        bytes = await doc.save({ updateFieldAppearances: false });
      }
      job.check();
      if (!pairInfo) {
        return await FulltextScheduler.publish(() => job.check(), () =>
          restore(item, job, folder.path, bytes, config));
      }
      const { pairs, primary } = pairInfo;
      const pdf = primary.app.pdfDocument;
      validate(pairs, (await PDFLib.PDFDocument.load(bytes, { updateMetadata: false })).getPageCount());
      const alreadyColumns = FulltextComparison.format(item) === "ColumnDual";
      const sameOrder = (pairs[0].translation < pairs[0].original) === config.first;
      const formats = config.formats.filter(type => !(type.kind === "dual" && sameOrder &&
        (alreadyColumns || !type.columns)));
      if (!formats.length) throw new Error("这份附件已经是所选格式。请在「设置 → 双语全文翻译」中选择其他输出格式。");
      return await FulltextScheduler.publish(() => job.check(), () =>
        save(item, job, folder.path, bytes, pairs, { ...config, formats },
          { pdf, win: primary.win, existing: true, alreadyColumns }));
    } finally {
      if (folder.parent.equals(root)) {
        await IOUtils.remove(folder.path, { recursive: true, ignoreAbsent: true }).catch(error => Zotero.logError(error));
      }
    }
  }

  return { settings, isResult, validate, render, save, convert };
})();
