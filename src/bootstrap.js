/* global Zotero, Services, ChromeUtils, APP_SHUTDOWN, FulltextPDF, FulltextProviders, FulltextAIService, FulltextOCR, FulltextScheduler, FulltextComposition, PDFLayout, FulltextTranslation, FulltextEditorial, FulltextScholarly, FulltextComparison, FulltextOutput, FulltextReaderLinks, FulltextUsage, FulltextLocale */
"use strict";

// The add-on sandbox needs a console for the PDF parser's recovery warnings.
const { ConsoleAPI } = ChromeUtils.importESModule("resource://gre/modules/Console.sys.mjs");
var console = new ConsoleAPI({ prefix: "zotero-双语全文翻译" });

const ADDON_ID = "zotero-bilingual-pdf@local.zotero";
let MENU_LABEL, COMPARE_LABEL, SPREAD_LABEL, DUAL_LABEL, COLUMN_DUAL_LABEL, EXPORT_LABEL;
const PANE_ID = "bilingual-pdf-preferences";
const jobs = new Map();
let active = false;
let menuID;
let resources;

function install() {}
function uninstall() {}

// Only scripts named in this module are loaded. The root URI is supplied by
// Zotero for this add-on. Do not change the browser's security preferences.
function loadPackaged(name) {
  if (typeof Services.scriptloader.loadSubScriptWithOptions === "function") {
    Services.scriptloader.loadSubScriptWithOptions(resources + name, {
      target: globalThis, charset: "UTF-8", allowUnsafeURL: true
    });
  } else {
    Services.scriptloader.loadSubScript(resources + name, globalThis, "UTF-8");
  }
}

function menuWindow(event, context) {
  const win = context.menuElem?.ownerDocument?.defaultView || event?.currentTarget?.ownerDocument?.defaultView;
  return win?.Zotero_Tabs ? win : Zotero.getMainWindow();
}

function sourceWindow(reader, owner) {
  const win = reader?._window;
  return win?.Zotero_Tabs && !win.closed ? win : owner || Zotero.getMainWindow();
}

function translationLabel() {
  const service = FulltextProviders.serviceLabel();
  return MENU_LABEL + (FulltextLocale.en ? " (" + service + ")" : "（" + service + "）");
}

function setupNeeded() {
  if (!FulltextProviders.ui.options().inactive) return false;
  Zotero.Utilities.Internal.openPreferences(PANE_ID);
  return true;
}

function startup({ rootURI }) {
  resources = rootURI;
  loadPackaged("locale.js");
  const {t} = FulltextLocale;
  MENU_LABEL = t("全文翻译 PDF");
  COMPARE_LABEL = t("左右对照（可拖动）");
  SPREAD_LABEL = t("另存为左右并排 PDF");
  DUAL_LABEL = t("另存为双语全文 PDF");
  COLUMN_DUAL_LABEL = t("另存为单栏双语 PDF");
  EXPORT_LABEL = t("按设置另存 PDF（无需翻译）");
  if (Zotero.BilingualPDFSettings || Zotero.BilingualPDFOCR || Zotero.BilingualPDFEditorial) {
    throw new Error(t("双语全文翻译已在运行。请只启用一个安装包，然后重启 Zotero。"));
  }
  active = true;
  loadPackaged("usage.js");
  // Update only this extension's default. Existing user choices win.
  if (Services.appinfo?.OS === "Darwin") {
    Services.prefs.getDefaultBranch("").setStringPref("extensions.zotero.bilingualPDF.fontChinese", "Songti SC");
  }
  loadPackaged("platform.js");
  loadPackaged("fonts.js");
  loadPackaged("science.js");
  loadPackaged("math-document.js");
  loadPackaged("inline-math.js");
  loadPackaged("scientific-spans.js");
  loadPackaged("text.js");
  loadPackaged("paragraphs.js");
  loadPackaged("line-breaker.js");
  loadPackaged("verification.js");
  loadPackaged("reading.js");
  loadPackaged("typesetter.js");
  loadPackaged("layout.js");
  loadPackaged("native.js");
  loadPackaged("flow.js");
  loadPackaged("scheduler.js");
  loadPackaged("recognition.js");
  loadPackaged("scan-evidence.js");
  loadPackaged("document-ai.js");
  loadPackaged("ai-service.js");
  loadPackaged("ocr.js");
  FulltextOCR.init(rootURI);
  Zotero.BilingualPDFOCR = FulltextOCR.ui;
  loadPackaged("vision.js");
  loadPackaged("providers.js");
  Zotero.BilingualPDFSettings = Object.assign(FulltextProviders.ui, {
    locale: FulltextLocale, usage: FulltextUsage.ui
  });
  loadPackaged("integrity.js");
  loadPackaged("scholarly.js");
  loadPackaged("proof.js");
  loadPackaged("editorial.js");
  Zotero.BilingualPDFEditorial = FulltextEditorial.ui;
  loadPackaged("translation.js");
  loadPackaged("comparison.js");
  loadPackaged("reference-view.js");
  loadPackaged("reader-links.js");
  loadPackaged("destinations.js");
  loadPackaged("links.js");
  loadPackaged("formula-ink.js");
  loadPackaged("bitmap-math.js");
  loadPackaged("math-art.js");
  loadPackaged("table-art.js");
  loadPackaged("printed-math.js");
  loadPackaged("equations.js");
  loadPackaged("composition.js");
  loadPackaged("fulltext.js");
  loadPackaged("slices.js");
  loadPackaged("spread.js");
  loadPackaged("columns.js");
  loadPackaged("output.js");
  menuID = Zotero.MenuManager.registerMenu({
    menuID: "bilingual-pdf",
    pluginID: ADDON_ID,
    target: "main/library/item",
    menus: [{
      menuType: "menuitem",
      onShowing(_event, context) {
        const items = context.items || [];
        context.menuElem.setAttribute("label", translationLabel());
        context.setVisible(items.length > 0 && items.every(item =>
          item.isRegularItem() || item.isPDFAttachment() && !FulltextOutput.isResult(item)));
      },
      onCommand(_event, context) {
        const items = context.items || [];
        const owner = menuWindow(_event, context);
        if (items.length === 1) return translateSelection(items[0], "translate", null, null, owner);
        return translateBatch(items, owner);
      }
    }, {
      menuType: "menuitem",
      onShowing(_event, context) {
        const items = context.items || [];
        context.menuElem.setAttribute("label", pairedLabel(items[0]));
        context.setVisible(items.length === 1 && FulltextComparison.isSpread(items[0]));
      },
      onCommand(event, context) {
        return translateSelection(context.items?.[0], "dual", null, null, menuWindow(event, context));
      }
    }, ...[
      [COMPARE_LABEL, (item, win) => toggleComparison(item, null, win)],
      [EXPORT_LABEL, (item, win) => translateSelection(item, "convert", null, null, win)],
      [SPREAD_LABEL, (item, win) => translateSelection(item, "spread", null, null, win)]
    ].map(([label, command]) => ({
      menuType: "menuitem",
      onShowing(_event, context) {
        context.menuElem.setAttribute("label", label);
        const items = context.items || [];
        context.setVisible(items.length === 1 && FulltextComparison.isCandidate(items[0]));
      },
      onCommand(_event, context) { return command(context.items?.[0], menuWindow(_event, context)); }
    }))]
  });
  Zotero.Reader.registerEventListener("createViewContextMenu", readerMenu, ADDON_ID);
  Zotero.Reader.registerEventListener("renderToolbar", resumeComparison, ADDON_ID);
  if (Array.isArray(Zotero.Reader._readers)) {
    for (const reader of Zotero.Reader._readers) watchLinks(reader);
  }
  return Zotero.PreferencePanes.register({
    pluginID: ADDON_ID,
    id: PANE_ID,
    label: t("双语全文翻译"),
    image: "chrome://zotero/skin/item-type/16/light/attachment-pdf.svg",
    src: "preferences.xhtml",
    scripts: ["fonts.js", "science.js", "math-document.js", "scientific-spans.js", "vision.js", "text.js", "preferences.js"]
  });
}

function pairedLabel(item) {
  return FulltextComparison.format(item) === "ColumnSpread" ? COLUMN_DUAL_LABEL : DUAL_LABEL;
}

function readerMenu({ reader, append }) {
  if (reader.type === "pdf") {
    const item = Zotero.Items.get(reader.itemID);
    if (FulltextComparison.isSpread(item)) {
      append({ label: pairedLabel(item), onCommand: () => translateSelection(item, "dual", reader) });
      return;
    }
    if (!FulltextOutput.isResult(item)) append({
      label: translationLabel(),
      onCommand: () => translateSelection(item, "translate", reader)
    });
    if (FulltextComparison.canCompare(reader)) {
      append({
        label: FulltextComparison.isOpen(reader) ? FulltextLocale.t("退出左右对照") : COMPARE_LABEL,
        onCommand: () => toggleComparison(item, reader)
      });
      append({ label: EXPORT_LABEL, onCommand: () => translateSelection(item, "convert", reader) });
      append({ label: SPREAD_LABEL, onCommand: () => translateSelection(item, "spread", reader) });
    }
  }
}

function watchLinks(reader) {
  FulltextReaderLinks.watch(reader, loadPDFLib).catch(error => {
    if (active && !reader?._isTabClosed) Zotero.debug("双语 PDF 引文检查：" + error);
  });
}

function resumeComparison({ reader }) {
  if (!active || reader.type !== "pdf") return;
  watchLinks(reader);
  FulltextComparison.resume(reader)?.catch(error => Zotero.logError(error));
}

async function openComparisonReader(item, owner = Zotero.getMainWindow()) {
  if (!await item?.getFilePathAsync()) throw new Error("本机找不到这份双语 PDF。");
  if (!owner || owner.closed) throw new Error("任务所在的窗口已关闭。");
  const same = r => r?.itemID === item.id && !(r?._isTabClosed) &&
    (!owner.Zotero_Tabs || !r._window?.Zotero_Tabs || r._window === owner);
  const reader = await Zotero.Reader.open(item.id, undefined, { window: owner });
  if (same(reader)) return reader;
  // Selecting a previously unloaded tab starts opening it asynchronously.
  const tabs = owner.Zotero_Tabs;
  const tab = tabs?.getTabIDByItemID(item.id);
  for (let i = 0; tab && active && !owner.closed && i < 50; i++) {
    const opened = Zotero.Reader.getByTabID(tab);
    if (same(opened)) return opened;
    await Zotero.Promise.delay(100);
  }
  throw new Error("请用 Zotero 内置阅读器打开双语 PDF 后重试。");
}

function comparisonError(reader, title, error) {
  if (!active) return;
  Zotero.logError(error);
  Services.prompt.alert(reader?._window || Zotero.getMainWindow(), title, FulltextLocale.t(String(error.message || error)));
}

async function toggleComparison(item, reader, owner = sourceWindow(reader)) {
  if (!active) return;
  try {
    reader ||= await openComparisonReader(item, owner);
    if (reader.itemID !== item.id) throw new Error("阅读器中的附件已改变，请重新打开。");
    if (!active) return;
    if (FulltextComparison.isOpen(reader)) FulltextComparison.stop(reader);
    else await FulltextComparison.start(reader);
  } catch (error) {
    comparisonError(reader, COMPARE_LABEL, error);
  }
}

function loadPDFLib() {
  if (!globalThis.PDFLib) {
    loadPackaged("vendor/pdf-lib.min.js");
  }
}

async function resolvePDF(item) {
  if (item?.isPDFAttachment()) return item;
  if (item?.isRegularItem()) {
    const attachments = await item.getBestAttachments();
    return attachments.find(attachment => attachment.isPDFAttachment() && !FulltextOutput.isResult(attachment));
  }
  return null;
}

async function translateBatch(items, owner = Zotero.getMainWindow()) {
  // Keep the original order and numbering even when other jobs open tabs.
  items = Array.from(items);
  const seen = new Set(), failed = [], scans = [];
  const selection=FulltextProviders.selection();
  let completed = 0, next = 0, needsSetup = false;
  async function worker() {
    while (active && !needsSetup && !owner?.closed && next < items.length) {
      const index = next++;
      try {
        const pdf = await resolvePDF(items[index]);
        if (!active || !pdf || seen.has(pdf.id) || jobs.has(pdf.id)) continue;
        seen.add(pdf.id);
        const result = await translateSelection(pdf, "translate", null, { index: index + 1, total: items.length, selection }, owner);
        if(result?.skipped==="setup")needsSetup=true;
        else if(result?.skipped==="image-only")scans.push(index+1);
        else if (result?.saved?.length && !result.failed?.length) completed++;
        else failed.push(index + 1);
      } catch (error) {
        if (!active) return;
        failed.push(index + 1);
        Zotero.logError(error);
      }
    }
  }
  const count = Math.min(items.length, FulltextScheduler.documentLimit());
  await Promise.all(Array.from({length:count}, worker));
  if(active && needsSetup)setupNeeded();
  if (active && (failed.length || scans.length)) {
    failed.sort((a,b) => a-b);
    const summary = new Zotero.ProgressWindow();
    summary.changeHeadline(FulltextLocale.en ? "Batch finished · " + completed + " completed" :
      "批量翻译结束，已完成 " + completed + " 篇");
    if(scans.length){
      scans.sort((a,b)=>a-b);
      const note = new summary.ItemProgress("attachmentPDF", FulltextLocale.en ?
        "Skipped image-only PDFs · " + scans.join(", ") : "已跳过图片型 PDF，条目序号为 " + scans.join("、"));
      note.setProgress(100);
    }
    if(failed.length){
      const line = new summary.ItemProgress("attachmentPDF", FulltextLocale.en ?
        "Incomplete items by selection order · " + failed.join(", ") : "未全部完成的条目序号为 " + failed.join("、"));
      line.setError();
    }
    summary.show();
    summary.startCloseTimer(30000);
  }
}

async function translateSelection(item, mode = "translate", reader, batch, owner = sourceWindow(reader)) {
  if (!active || !owner || owner.closed) return;
  const {en, t} = FulltextLocale;
  let pdf;
  try {
    // The batch already resolved and de-duplicated this PDF. Claim its ID
    // before yielding so another batch cannot cancel it as a duplicate.
    pdf = batch ? item : await resolvePDF(item);
  } catch (error) {
    Zotero.logError(error);
  }
  if (!active) return;
  if (!pdf) {
    Services.prompt.alert(owner, MENU_LABEL, t("请选择原文 PDF 附件或含原文 PDF 的文献条目。"));
    return;
  }
  if (mode === "translate" && FulltextOutput.isResult(pdf)) {
    if (FulltextComparison.isCandidate(pdf)) mode = "convert";
    else {
      Services.prompt.alert(owner, MENU_LABEL, t("这是已生成的译本。请从原文 PDF 开始翻译。"));
      return;
    }
  }
  const current = jobs.get(pdf.id);
  if (current) {
    if (!current.saving && Services.prompt.confirm(owner, MENU_LABEL,
      t("这份 PDF 已在队列中。要取消这份任务吗？"))) FulltextScheduler.cancel(current);
    return;
  }
  const progress = new Zotero.ProgressWindow();
  const label = t(mode === "translate" ? "双语 PDF 全文翻译" : "另存 PDF");
  progress.changeHeadline(batch ? label + (en ? " · " : " · 第 ") + batch.index + " / " + batch.total + (en ? "" : " 篇") : label);
  const line = new progress.ItemProgress("attachmentPDF", t("正在读取 PDF…"));
  const job = {
    meter: mode === "translate" ? FulltextUsage.documentMeter() : null,
    cancelled: false,
    saving: false,
    owner, progress,
    check() {
      if (this.cancelled || !active) throw new Error("翻译已取消。");
      if (!this.saving && owner.closed) throw new Error("任务所在的窗口已关闭。");
    },
    report(message, percent) {
      this.check();
      line.setText(t(message));
      line.setProgress(percent);
    }
  };
  jobs.set(pdf.id, job);
  try {
    progress.show();
    let only = null;
    if (mode === "spread") only = FulltextComparison.format(pdf) === "ColumnDual" ? "ColumnSpread" : "Spread";
    if (mode === "dual") only = "Dual";
    let config;
    try { config=FulltextOutput.settings(only); }
    catch(error) {
      if (mode!=="translate") throw error;
      config={outputError:error};
    }
    if (mode === "translate") config.selection=batch?.selection || FulltextProviders.selection();
    await FulltextScheduler.ready(Zotero.Libraries.get(pdf.libraryID),()=>job.check());
    await FulltextScheduler.enter(job);
    job.check();
    loadPDFLib();
    let result;
    if (mode === "translate") {
      result = await FulltextPDF.create(pdf, job, config);
      if(result?.skipped==="setup"){
        if(active){
          line.setText(t("请在「设置 → 双语全文翻译 → 内置翻译服务」选择服务并保存。"));
          progress.startCloseTimer(16000);
          if(!batch)setupNeeded();
        }
        return result;
      }
      if(result?.skipped==="image-only"){
        if(active){
          line.setProgress(100);
          line.setText(t(FulltextScanEvidence.message));
          progress.startCloseTimer(16000);
        }
        return result;
      }
    } else if (mode === "dual") {
      // A spread has no alternating labels. It can be restored directly
      // from the selected attachment, even when no paired copy remains.
      result = await FulltextOutput.convert(pdf, job, config);
    } else {
      if (reader?.itemID !== pdf.id || reader?._isTabClosed) reader = await openComparisonReader(pdf, owner);
      if (reader.itemID !== pdf.id) throw new Error("阅读器附件已更改。");
      const pairInfo = await FulltextComparison.read(reader);
      job.check();
      result = await FulltextOutput.convert(pdf, job, config, pairInfo);
    }
    if (active) {
      line.setProgress(100);
      const summary = reportResult(result, job.meter);
      line.setText(summary);
      const unopened = [];
      if (result.saved.some(file => file.open)) {
        await FulltextScheduler.openReader(() => job.check(), async () => {
          for (const file of result.saved) {
            if (!active || !file.open) continue;
            try {
              if (owner.closed) throw new Error("文件已保存，原窗口已关闭。");
              const opened = file.compare ? await openComparisonReader(file.attachment, owner)
                : await Zotero.Reader.open(file.attachment.id, undefined, { window: owner });
              if (active && opened && file.compare) await FulltextComparison.start(opened);
            } catch (error) {
              Zotero.logError(error);
              unopened.push(file.title);
            }
          }
        });
      }
      if (active) {
        if (unopened.length) line.setText(summary + (en ? " Open manually · " + unopened.join(", ") : "请手动打开：" + unopened.join("、") + "。"));
        if (result.failed.length) line.setError();
        progress.startCloseTimer(result.failed.length || unopened.length ? 22000 : 7500);
      }
    }
    return mode === "spread" || mode === "dual" ? result.attachment : result;
  } catch (error) {
    if (active) {
      if (!job.cancelled) Zotero.logError(error);
      line.setText(t(String(error.message || error)));
      line.setError();
      progress.startCloseTimer(22000);
    }
  } finally {
    FulltextUsage.closeDocument(job.meter);
    jobs.delete(pdf.id);
    FulltextScheduler.leave(job);
  }
}

function reportResult(result, meter) {
  const {en} = FulltextLocale;
  const q = result.quality || {};
  const parts = [en ? "PDFs saved " + result.saved.length : "已保存 " + result.saved.length + " 份 PDF"];
  if (meter?.requests) {
    const fmt = FulltextUsage.format;
    parts.push((en ? "Requests " + meter.requests : "请求 " + meter.requests + " 次") +
      "  ↑ " + fmt(meter.sent) + "  ↓ " + fmt(meter.received));
  }
  if(q.vision) parts.push(FulltextVision.summary(q.vision,en));
  if (result.imagePages) parts.push(en ? "Scanned pages " + result.imagePages : "其中 " + result.imagePages + " 页无文字层");
  if (result.supplements) parts.push(en ? "Additional translation at the end" : "补充译文在文末");
  if (result.splitPages === 0) parts.push(en ? "No safe column split. Full pages kept" : "未找到可安全拆分的双栏页，已保留整页");
  if (q.batchHits) {
    parts.push(en ? "Segments translated in context " + q.batchHits : "上下文批量 " + q.batchHits + " 段");
    if (q.fallbackBlocks) parts.push(en ? "Individual retries " + q.fallbackBlocks : "单段回退 " + q.fallbackBlocks + " 段");
  }
  const links = (q.relocatedLinks || 0) + (q.synthesizedLinks || 0);
  if (links) parts.push(en ? "Links retained or restored " + links : "保留/补全超链接 " + links + " 处");
  if (q.latexEquations) parts.push(en ? "LaTeX equations " + q.latexEquations : "LaTeX 独立公式 " + q.latexEquations + " 个");
  let summary = parts.join(en ? " · " : "，") + FulltextOCR.summary(result.ocr) + (en ? ". " : "。");
  summary += FulltextComposition.summary(q);
  summary += FulltextEditorial.summary(q.editorial);
  if (result.failed.length) summary += (en ? "Could not save " : "未保存：") +
    result.failed.map(f => f.type.title).join(en ? ", " : "、") + (en ? "." : "。");
  return summary;
}

function shutdown(_data, reason) {
  if (!active) return;
  active = false;
  FulltextUsage.ui.clear();
  FulltextScheduler.close();
  FulltextAIService.close();
  FulltextOCR.close();
  if (Zotero.BilingualPDFOCR === FulltextOCR.ui) delete Zotero.BilingualPDFOCR;
  if (Zotero.BilingualPDFSettings === FulltextProviders.ui) delete Zotero.BilingualPDFSettings;
  FulltextEditorial.ui.clear();
  if (Zotero.BilingualPDFEditorial === FulltextEditorial.ui) delete Zotero.BilingualPDFEditorial;
  FulltextReaderLinks.close();
  FulltextComparison.close();
  FulltextTranslation.close();
  for (const job of jobs.values()) {
    job.cancelled = true;
    job.releasePreview?.();
    job.progress.close();
  }
  if (reason === APP_SHUTDOWN) return;
  Zotero.Reader.unregisterEventListener("createViewContextMenu", readerMenu);
  Zotero.Reader.unregisterEventListener("renderToolbar", resumeComparison);
  if (menuID) Zotero.MenuManager.unregisterMenu(menuID);
}
