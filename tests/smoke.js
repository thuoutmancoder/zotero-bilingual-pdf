/* Only ever loaded inside the isolated profile created by prepare.py. */
function install() {}
function uninstall() {}
function shutdown() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}

function startup() {
  const root = Zotero.Prefs.get("fulltextFixture.root");
  if (!root || PathUtils.join(root, "data") !== Zotero.DataDirectory.dir) return;
  const file = leaf => PathUtils.join(root, leaf);
  const report = { ok: false, errors: [], stage: "startup" };
  const wait = n => Zotero.Promise.delay(n);
  const require = (condition, message) => { if (!condition) throw new Error(message); };
  const stage = async step => {
    report.stage = step;
    await IOUtils.writeUTF8(file("stage.json"), JSON.stringify(report));
  };
  const pref = name => Zotero.Prefs.get("bilingualPDF." + name);
  const set = (name, value) => Zotero.Prefs.set("bilingualPDF." + name, value);
  const old = Zotero.logError;
  Zotero.logError = function (e, ...args) {
    if (report.errors.length < 12) report.errors.push(String(e).slice(0, 240) + " " + String(e?.stack).slice(0, 280));
    return old.call(this, e, ...args);
  };
  async function test() {
    await Zotero.uiReadyPromise;
    // Prepare items only after Zotero has loaded its initial item cache.
    // Importing while loadAll() owns the cache can strand the fixture.
    await Zotero.initializationPromise;
    await Zotero.Libraries.userLibrary.waitForDataLoad("item");
    const id = "zotero-bilingual-pdf@local.zotero";
    const context = () => Zotero.Reader._registeredListeners.find(e => e.type === "createViewContextMenu" && e.pluginID === id);
    for (let n = 0; n < 250 && !(context() && Zotero.BilingualPDFSettings); n++) await wait(100);
    require(context() && Zotero.BilingualPDFSettings, "Plugins not ready");
    report.zotero = Zotero.version;
    report.mac = !!Zotero.isMac;
    report.locale = Zotero.locale;
    const english = Zotero.BilingualPDFSettings.locale.en;
    const targetUI = Zotero.Prefs.get("fulltextFixture.locale") || "zh-CN";
    require(english === (targetUI==="en-US"), "Wrong language · "+Zotero.locale+" vs "+targetUI);
    const passed = english ? "passed" : "可用";
    report.platform = (await Zotero.BilingualPDFOCR.describe()).host;
    await stage("preferences");
    let calls = 0;
    const mock = async (text, options) => {
      calls++;
      report.options = { service: options.service, lang: options.langto };
      const tokens = text.match(/⟦ZFM\d+⟧/g) || [];
      const sentence = /Flakes/.test(text) ? "介质中的片状颗粒" : /Grains/.test(text) ? "介质中的颗粒" :
        /Figure/.test(text) ? "图 1  FeSiCr 颗粒的饱和磁化强度 M<sub>s</sub> 为 182.2 emu g<sup>−1</sup>。" :
        /Reference/.test(text) ? "磁性测量的参照样品" : "复合颗粒的磁性";
      const samples = Array.from(text.matchAll(/(Flakes|Grains) were measured in test (\d+) at ([^ .]+(?: K)?)/g),
        m => "第 " + m[2] + " 次试验在 " + m[3] + " 下测量" + (m[1] === "Flakes" ? "片状颗粒" : "颗粒样品") + "。");
      const refs = Array.from(text.matchAll(/reference sample (\d+)/g), m => "记录参照样品 " + m[1] + " 在各个频率下的吸收功率。");
      return { status: "success", result: samples.join("") || refs.join("") || sentence + tokens.join(" ") };
    };
    const pane = "bilingual-pdf-preferences";
    for (let n = 0; n < 160 && !Zotero.PreferencePanes.pluginPanes.find(p => p.id === pane); n++) await wait(100);
    report.panes = Zotero.PreferencePanes.pluginPanes.map(p => p.id);
    await wait(1200);
    const prefs = Zotero.Utilities.Internal.openPreferences(pane);
    const el = s => prefs.document.getElementById(s);
    for (let n = 0; n < 80 && !prefs.Zotero_Preferences?.navigation; n++) await wait(100);
    const nav = prefs.Zotero_Preferences;
    report.nav = nav.navigation.value;
    await nav._loadPane(pane);
    await nav.navigateToPane(pane);
    await wait(600);
    require(el("sfb-save-Dual"), "No output preference pane " + prefs.document.readyState + " " + prefs.location.href);
    async function snapshotPane(name) {
      await wait(175);
      try {
        const canvas = prefs.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
        canvas.width=prefs.innerWidth;
        canvas.height=prefs.innerHeight;
        const bmp=await prefs.browsingContext.currentWindowGlobal.drawSnapshot(null,1,"white");
        canvas.getContext("2d").drawImage(bmp,0,0);
        const bytes=Uint8Array.from(prefs.atob(canvas.toDataURL().split(",")[1]),s=>s.charCodeAt(0));
        await IOUtils.write(file(name+".png"),bytes);
        bmp.close?.();
      } catch(e) { report.snapshot=String(e); }
    }
    await snapshotPane("setup");
    report.setup={heading:el("sfb-setup-heading").textContent, save:el("sfb-apply").getAttribute("label"),
      kit:el("sfb-kit-name").textContent, ready:!el("sfb-setup").hidden};
    require(report.setup.ready && el("sfb-setup-next").disabled && !Zotero.BilingualPDFSettings.locale.support,
      "First-run wizard or reserved support control");
    require(report.setup.save===(english?"Save and use":"保存并使用") && report.setup.kit.includes("2.8.0"),
      "Pane translation or kit recommendation failed");
    const documents=el("bilingual-pdf-documents");
    require(documents && documents.valueAsNumber===1 && documents.min==="1" && documents.max==="10",
      "Document concurrency control missing or incorrect");
    for(const n of [10,3,1]){
      documents.value=String(n);
      for(const event of ["input","change"])documents.dispatchEvent(new prefs.Event(event,{bubbles:true}));
      await wait(100);
      require(pref("maxConcurrentDocuments")===n && pref("maxConcurrentPages")===10,
        "Document count was not saved independently: "+pref("maxConcurrentDocuments"));
    }
    report.hint = el("sfb-file-hint").textContent;
    report.defaults = [el("sfb-save-Dual").checked, el("sfb-open-Dual").checked, el("sfb-open-Mono").disabled];
    report.size = [el("sfb-files").clientWidth, el("sfb-files").scrollWidth, el("sfb-files").clientHeight];
    require(report.defaults.every(Boolean) && report.size[0] === report.size[1], "Bad defaults or clipped panel");
    const zh = el("sfb-font-zh"), en = el("sfb-font-en"), preview = el("sfb-font-preview");
    const fontState = () => [zh.value, en.value, pref("fontChinese"), pref("fontEnglish")];
    const choose = (menu, value) => {
      menu.value = value;
      menu.dispatchEvent(new prefs.Event("command"));
    };
    const mode=el("sfb-recognition-mode"),dpi=el("sfb-ocr-dpi"),ocrPane=el("sfb-recognition");
    report.recognition=[mode.value,dpi.value,el("sfb-ocr-cache").checked,el("sfb-ocr-verify").checked,
      ocrPane.clientWidth,ocrPane.scrollWidth];
    require(mode.value==="hybrid" && dpi.value==="300" && ocrPane.clientWidth>=ocrPane.scrollWidth,"OCR defaults");
    require(!el("sfb-structure").checked,"Local parser should be opt-in");
    require(el("sfb-platform").textContent.includes("CPU") && el("sfb-structure-hint").textContent,
            "CPU platform missing");
    require(!el("sfb-device"),"Obsolete device selector still present");
    choose(mode,"native");
    await wait(100);
    require(dpi.disabled && el("sfb-test-structure").disabled && el("sfb-structure").disabled &&
      el("sfb-choose-folder").disabled && !el("sfb-choose-structure") && pref("recognitionMode")==="native","OCR mode not saved");
    choose(mode,"full");choose(dpi,"450");
    await wait(100);
    require(!dpi.disabled && !el("sfb-structure").disabled && pref("ocrDpi")==="450" &&
      pref("recognitionMode")==="full","OCR DPI or full mode not saved");
    choose(mode,"hybrid");choose(dpi,"300");
    el("sfb-ocr-test").click();
    for(let i=0;i<100&&!el("sfb-ocr-status").textContent.includes(passed);i++)await wait(100);
    report.testOCR=el("sfb-ocr-status").textContent;
    require(report.testOCR.includes(passed),"OCR self-test: "+report.testOCR);
    for (let i=0;i<40 && !el("sfb-font-resolved").textContent;i++) await wait(100);
    require(el("sfb-font-resolved").textContent.includes(english?"Preferred fonts":"本机优先字体"), "Font enumeration failed");
    report.fonts = { initial: fontState(), resolved: el("sfb-font-resolved").textContent, choices:[zh.itemCount, en.itemCount],
      width:[el("sfb-fonts").clientWidth, el("sfb-fonts").scrollWidth] };
    await stage("fonts");
    const provider = el("sfb-provider");
    for(let n=0;n<80 && el("sfb-apply").disabled;n++)await wait(50);
    require(provider?.value === "deepseek" && provider.itemCount === 8 &&
      el("sfb-url").value === "https://api.deepseek.com/chat/completions" &&
      el("sfb-model").value === "deepseek-flash", "Missing DeepSeek defaults or service choices");
    report.providers = [provider.value,provider.itemCount];
    const upload=el("sfb-formula-upload");
    require(!pref("allowFormulaUpload") && upload && !upload.checked && !upload.hidden,"Unexpected formula upload default");
    const formula = el("sfb-latex-equations");
    require(formula.checked && !upload.disabled, "Formula settings did not initialize");
    formula.click(); await wait(100);
    require(!formula.checked && upload.disabled, "Upload control ignored the disabled parser");
    formula.click(); await wait(100);
    require(formula.checked && !upload.disabled && !upload.checked, "Upload consent changed");
    require(el("sfb-save-editor").hidden,"Saving a secondary config could overwrite the primary model");
    require(el("sfb-equations").scrollWidth<=el("sfb-equations").clientWidth+1,"Equations panel clipped");
    const proof = el("sfb-proof-mode");
    require(proof.value==="local" && el("sfb-proof-limit").valueAsNumber===30 && !pref("proofAll"),"Wrong proof defaults");
    choose(proof,"repair");
    await wait(100);
    const budget=el("sfb-proof-limit");
    for(const n of [1,500,30]){
      budget.value=String(n);
      for(const event of ["input","change"])budget.dispatchEvent(new prefs.Event(event,{bubbles:true}));
      await wait(80);
      require(pref("proofLimit")===n,"Review cap was not preserved");
    }
    require(pref("proofMode")==="repair" && !el("sfb-proof-budget").hidden && el("sfb-proof-all").hidden,"Issue repair switch failed");
    require(Number(el("sfb-limit").value) === 10 && Number(el("sfb-timeout").value) === 60, "Global limits not bound");
    choose(provider, "openai");
    for(let n=0;n<80 && el("sfb-apply").disabled;n++)await wait(50);
    el("sfb-url").value = "http://127.0.0.1:9000/v1";
    el("sfb-key").value = "fixture-only";
    el("sfb-model").value = "fixture-model";
    el("sfb-apply").click();
    await wait(450);
    require(pref("provider") === "openai" && el("sfb-key").value === "", "Service save failed: " + el("sfb-service-status").textContent);
    const snapshot = await Zotero.BilingualPDFSettings.preview("openai");
    require(snapshot.hasKey && snapshot.modelValue === "fixture-model" && snapshot.url.endsWith("/v1/chat/completions"), "Service profile did not persist");
    require(el("sfb-service").scrollWidth <= el("sfb-service").clientWidth+1, "Service pane clipped");
    const advance = async () => {
      require(!el("sfb-setup-next").disabled, "Quick setup blocked");
      el("sfb-setup-next").click();
      await wait(100);
    };
    require(!el("sfb-setup-two").hidden && el("sfb-service-fields").hidden && !el("sfb-setup-kit").disabled,
      "Recognition step did not open");
    await snapshotPane("setup-recognition");
    await advance();
    require(!el("sfb-setup-three").hidden && el("sfb-setup-format").value==="keep", "Bad setup default");
    await snapshotPane("setup-output");
    await advance();
    require(el("sfb-setup").hidden && pref("saveDual") && !pref("saveSpread") && !pref("useStructure") &&
      !pref("allowFormulaUpload") && pref("provider")==="openai","Quick setup changed existing options");
    report.setup.passed=true;
    choose(provider,"ollama");
    for(let n=0;n<80 && el("sfb-apply").disabled;n++)await wait(50);
    el("sfb-model").value="copy-editor";
    el("sfb-save-editor").click();
    await wait(300);
    require(pref("provider")==="openai" && (await Zotero.BilingualPDFSettings.preview("ollama")).modelValue==="copy-editor","Secondary model changed primary service");
    choose(proof,"ollama");
    await wait(120);
    require(el("sfb-proof-hint").textContent.includes("copy-editor") && !el("sfb-proof-all").hidden,"Saved editor not visible");
    choose(proof,"local");await wait(100);
    require(pref("proofMode")==="local" && el("sfb-proof").scrollWidth<=el("sfb-proof").clientWidth+1,"Proof pane clipped or not saved");
    await Zotero.BilingualPDFSettings.forget("ollama");
    choose(provider,"openai");
    await offlineEndpoint(mock);
    const usage = Zotero.BilingualPDFSettings.usage;
    require(usage.snapshot().total.requests===0, "Configuration made a network request");
    for (let i=0;i<60 && el("sfb-test").disabled;i++)await wait(50);
    el("sfb-test").click();
    for(let i=0;i<80 && !usage.snapshot().total.requests;i++)await wait(50);
    await wait(100);
    const tested = usage.snapshot();
    require(tested.total.requests===1 && tested.categories.test.requests===1 && tested.local.requests===1 &&
      tested.total.sent>0 && tested.total.received>0 && !tested.total.failed && !tested.total.pending,
      "Incorrect test counter · "+JSON.stringify(tested));
    el("sfb-usage-toggle").click();
    await snapshotPane("usage");
    require(!el("sfb-usage").hidden && el("sfb-usage-rows").children.length===7,"No usage panel");
    el("sfb-usage-toggle").click();
    usage.clear(); calls=0;
    require(usage.snapshot().total.requests===0, "Counter reset failed");
    require(zh.itemCount >= 5 && en.itemCount >= 5 && preview.querySelector("sub") && preview.querySelector("sup"), "Missing fonts or broken preview");
    require(report.fonts.initial.join() === (Zotero.isMac ? "Songti SC,Times New Roman,Songti SC,Times New Roman" : "SimSun,Times New Roman,SimSun,Times New Roman"), "Wrong initial fonts");
    choose(zh, "Microsoft YaHei");
    choose(en, "Arial");
    await wait(100);
    require(fontState().join() === "Microsoft YaHei,Arial,Microsoft YaHei,Arial", "UI font preferences not saved");
    el("sfb-font-reset").click();
    await wait(100);
    report.fonts.reset = fontState();
    require(fontState().join() === report.fonts.initial.join(), "Reset did not restore both defaults");
    try {
      const canvas = prefs.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
      canvas.width = prefs.innerWidth;
      canvas.height = prefs.innerHeight;
      const bmp = await prefs.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, "white");
      canvas.getContext("2d").drawImage(bmp, 0, 0);
      const bytes = Uint8Array.from(prefs.atob(canvas.toDataURL().split(",")[1]), s => s.charCodeAt(0));
      await IOUtils.write(file("prefs.png"), bytes);
    } catch (e) { report.snapshot = String(e); }
    const secondaryZH=Zotero.isMac?"PingFang SC":"FangSong";
    const secondaryEN=Zotero.isMac?"Helvetica Neue":"Microsoft YaHei";
    choose(zh, secondaryZH);
    choose(en, secondaryEN);
    await wait(150);
    report.fonts.selected = fontState();
    report.fonts.preview = [prefs.getComputedStyle(preview).fontFamily, prefs.getComputedStyle(preview.querySelector("span")).fontFamily];
    require(report.fonts.preview[0].includes(secondaryEN) && report.fonts.preview[1].includes(secondaryZH), "Preview does not follow selections");
    const types = ["Dual", "Mono", "Spread", "ColumnDual", "ColumnMono", "ColumnSpread"];
    const click = name => {
      const node = el(name);
      require(!node.disabled, name + " was unexpectedly disabled");
      node.click();
    };
    for (const type of types.slice(1)) click("sfb-save-" + type);
    click("sfb-first");
    click("sfb-open-Mono");
    await wait(200);
    report.changed = [el("sfb-file-hint").textContent, pref("translationFirst"), pref("openMono"), ...types.map(t => pref("save" + t))];
    require(report.changed.slice(1).every(Boolean), "Preference changes were not saved");
    prefs.close();
    await stage("input");
    const parent = new Zotero.Item("journalArticle");
    parent.setField("title", "Magnetic properties of composite particles");
    await parent.saveTx();
    const item = await Zotero.Attachments.importFromFile({
      file: file("source.pdf"), parentItemID: parent.id, contentType: "application/pdf"
    });
    const hash = await item.attachmentHash;
    const reader = await Zotero.Reader.open(item.id);
    await reader._initPromise;
    const menu = r => {
      const commands = new Map();
      context().handler({ reader: r, append: m => commands.set(m.label, m.onCommand) });
      return commands;
    };
    const translate = menu(reader).get(english ? "Translate PDF (OpenAI compatible)" : "全文翻译 PDF（OpenAI 兼容接口）");
    require(translate, "No translation command");
    await stage("translation");
    const result = await translate();
    report.calls = calls;
    report.files = result?.saved.map(e => [e.key, e.attachment.getField("title"), e.attachment.attachmentFilename, e.open]);
    report.split = result?.splitPages;
    report.notes = result?.supplements;
    require(result && calls > 0 && report.options.service === "openai", "Translation failed or API was bypassed");
    const firstUsage=usage.snapshot();
    report.meter=firstUsage.total;
    require(firstUsage.categories.translation.requests===calls && !firstUsage.total.failed &&
      firstUsage.local.requests===calls && firstUsage.recent.length===1 && firstUsage.recent[0].requests===calls &&
      firstUsage.active.length===0 && !firstUsage.total.pending,"Incorrect document counter");
    report.proof=result.quality.editorial;
    require(report.proof?.checked>0 && !report.proof.calls && Zotero.BilingualPDFEditorial.history().length===1,"Editorial pass bypassed");
    await stage("checking outputs");
    for (const output of result.saved) {
      require(output.attachment.parentID === parent.id, "Wrong parent");
      await IOUtils.copy(await output.attachment.getFilePathAsync(), file(output.key + ".pdf"));
    }
    require(result.saved.length === 6 && !result.failed.length, "Not all files saved");
    require(report.split === 1 && report.notes === 0, "Unsafe page split or unexpected supplement");
    const opened = output => Zotero.Reader.getByTabID(Zotero.getMainWindow().Zotero_Tabs.getTabIDByItemID(output.attachment.id));
    report.opened = result.saved.filter(opened).map(o => o.key);
    require(report.opened.join() === "Dual,Mono", "Auto-open selections did not match");
    await Zotero.Reader.open(result.saved[0].attachment.id);
    await wait(200);
    const dual = opened(result.saved.find(o => o.key === "Dual"));
    const internal = dual._internalReader;
    require(internal.splitType === "vertical", "Comparison not active");
    const viewer = view => Cu.waiveXrays(view._iframeWindow).PDFViewerApplication.pdfViewer;
    const left = viewer(internal._primaryView), right = viewer(internal._secondaryView);
    const win = Cu.waiveXrays(dual._iframeWindow);
    const divider = win.document.querySelector(".split-view-resizer");
    require(divider, "Divider missing");
    left.nextPage();
    report.navigation = [left.currentPageNumber, right.currentPageNumber];
    require(report.navigation.join() === "3,4", "Page pair sync failed");
    right.previousPage();
    const before = divider.getBoundingClientRect();
    const parentRect = divider.parentNode.getBoundingClientRect();
    const goal = parentRect.left + parentRect.width * 0.65;
    for (const type of ["pointerdown", "pointermove", "pointerup"]) {
      const target = type === "pointerdown" ? divider : win;
      const event = new win.PointerEvent(type, Cu.cloneInto({ bubbles:true, cancelable:true, pointerId:1,
        pointerType:"mouse", isPrimary:true, clientX:type === "pointerdown" ? before.left : goal,
        clientY:before.top + 20, buttons:type === "pointerup" ? 0 : 1 }, win));
      target.dispatchEvent(event);
      await wait(230);
    }
    report.drag = divider.getBoundingClientRect().left - before.left;
    require(report.drag > 20, "Dragging the boundary failed");
    const exit = menu(dual).get(english ? "Exit split view" : "退出左右对照");
    await exit();
    require(!internal.splitType && !Object.hasOwn(left, "nextPage"), "Failed to restore reader");
    await stage("offline conversion");
    for (const key of types) {
      set("save" + key, ["Mono","ColumnSpread"].includes(key));
      set("open" + key, false);
    }
    set("translationFirst", false);
    const converted = await menu(dual).get(english ? "Export selected formats without translating" : "按设置另存 PDF（无需翻译）")();
    report.converted = converted?.saved.map(o => o.key);
    report.convertedSplit = converted?.splitPages;
    require(report.converted?.length === 2 && report.calls === calls, "Conversion called the provider or had wrong format count");
    for (const output of converted.saved) await IOUtils.copy(await output.attachment.getFilePathAsync(), file("Again" + output.key + ".pdf"));
    const wide = await menu(dual).get(english ? "Save a side-by-side PDF" : "另存为左右并排 PDF")();
    require(wide?.isPDFAttachment() && report.calls === calls, "Saving a spread failed");
    await IOUtils.copy(await wide.getFilePathAsync(), file("AgainSpread.pdf"));
    await stage("restoring paired pages");
    const libraryMenu = items => {
      const entries = Zotero.MenuManager._menuManager.getCustomMenuOptions("main/library/item")
        .find(option => option.pluginID === id).menus;
      const visible = new Map();
      for (const entry of entries) {
        const menuElem = Zotero.getMainWindow().document.createXULElement("menuitem");
        const ctx = { items, menuElem, setVisible(value) { ctx.visible = value; } };
        entry.onShowing(null, ctx);
        if (ctx.visible) visible.set(menuElem.getAttribute("label"), () => entry.onCommand(null,ctx));
      }
      return visible;
    };
    const restoreLabel = english ? "Save a paired-pages PDF" : "另存为双语全文 PDF";
    const columnLabel = english ? "Save a paired-columns PDF" : "另存为单栏双语 PDF";
    const restore = libraryMenu([wide]);
    const pairedItem = result.saved.find(o => o.key === "Dual").attachment;
    require(restore.size === 1 && restore.has(restoreLabel) && !libraryMenu([item]).has(restoreLabel) &&
      !libraryMenu([pairedItem]).has(restoreLabel) && !libraryMenu([wide,pairedItem]).size, "Wrong library menu");
    const sourceHash = await wide.attachmentHash;
    const back = await restore.get(restoreLabel)();
    require(back?.isPDFAttachment() && back.parentID === parent.id && back.id !== pairedItem.id &&
      sourceHash === await wide.attachmentHash && report.calls === calls, "Library reverse export failed");
    require(!/(?:左右并排|Side by side)/i.test(back.attachmentFilename), "Repeated output suffix");
    const restored = opened({ attachment:back });
    require(restored?._internalReader?.splitType === "vertical", "Recovered pages did not open in comparison view");
    require(menu(restored).has(english ? "Save a side-by-side PDF" : "另存为左右并排 PDF"), "Missing round trip");
    await IOUtils.copy(await back.getFilePathAsync(), file("RestoredDual.pdf"));
    const columnInput = result.saved.find(o => o.key === "ColumnSpread").attachment;
    const columnReader = await Zotero.Reader.open(columnInput.id);
    await columnReader._initPromise;
    require(libraryMenu([columnInput]).has(columnLabel) && menu(columnReader).has(columnLabel) &&
      menu(columnReader).size === 1, "Missing reader or library column command");
    const backColumn = await menu(columnReader).get(columnLabel)();
    require(backColumn?.isPDFAttachment() && backColumn.parentID === parent.id && report.calls === calls,
      "Reader reverse export failed");
    await IOUtils.copy(await backColumn.getFilePathAsync(), file("RestoredColumnDual.pdf"));
    report.restored = [back,backColumn].map(a=>a.getField("title").split(" · ")[0]);
    const roundTrip = await libraryMenu([backColumn]).get(english ? "Save a side-by-side PDF" : "另存为左右并排 PDF")();
    require(roundTrip?.isPDFAttachment() && libraryMenu([roundTrip]).has(columnLabel) &&
      roundTrip.parentID === parent.id && report.calls === calls, "Lost the column layout on a second conversion");
    await IOUtils.copy(await roundTrip.getFilePathAsync(), file("RoundTripColumnSpread.pdf"));
    const cache = await Zotero.PDFWorker.getFullText(result.saved.find(o=>o.key === "ColumnSpread").attachment.id, null, true);
    const normalized = cache.text.replace(/\s+/g, "");
    report.caption = normalized.slice(normalized.indexOf("FeSiCr"), normalized.indexOf("FeSiCr") + 32);
    require(normalized.includes("FeSiCr颗粒的饱和磁化强度Ms为182.2emug−1。"), "Unexpected text order for sub/superscripts " + report.caption);
    report.searchMatches = ["复合颗粒的磁性", "Flakesinthemedium", "Grainsinthemedium"].map(t=>normalized.split(t).length-1);
    require(report.searchMatches.every(x=>x === 1), "Zotero extracted missing or repeated headings");
    await stage("alternate fonts");
    set("saveColumnSpread", false);
    for (const [chinese, english, name] of [
      [Zotero.isMac?"Songti SC":"SimSun", "Times New Roman", "Defaults"],
      [Zotero.isMac?"Kaiti SC":"Microsoft YaHei", "Arial", Zotero.isMac?"Kaiti":"YaHei"]
    ]) {
      set("fontChinese", chinese);
      set("fontEnglish", english);
      const variant = await translate();
      require(variant?.saved.length === 1 && variant.supplements === 0, "Unexpected font variant output " + name);
      await IOUtils.copy(await variant.attachment.getFilePathAsync(), file(name + ".pdf"));
    }
    require(hash === await item.attachmentHash, "Source PDF changed");
    report.unchanged = true;
    const checkWorker=Zotero.Prefs.get("fulltextFixture.testWorker");
    if (checkWorker) {
      await stage("local recognition");
      set("structureWorker",checkWorker);
      report.worker=await Zotero.BilingualPDFOCR.testStructure();
      require(report.worker.includes(passed),"Local recognition test failed");
    }
    require(usage.snapshot().recent.length===3 && usage.snapshot().total.requests===calls,
      "Offline exports counted as requests or document totals lost");
    report.ok = true;
  }
  test().catch(e => { report.error = String(e); report.stack = e.stack; }).finally(async () => {
    Zotero.logError = old;
    await IOUtils.writeUTF8(file("result.json"), JSON.stringify(report, null, 2));
    Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
  });
}
