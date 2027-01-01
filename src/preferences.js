/* global Cc, Ci, document, FulltextFonts, FulltextText, Zotero */
"use strict";

// Only translate the add-on's own static controls, before any saved values
// or PDF content are inserted. The Preferences window is shared with Zotero.
(() => {
  const {en:english, t, support} = Zotero.BilingualPDFSettings.locale;
  const html = tag => document.createElementNS("http://www.w3.org/1999/xhtml", tag);
  const byID = id => document.getElementById("sfb-" + id);
  if (english) document.addEventListener("load", function localize(event) {
    const root = event.target;
    if (!/^sfb-(?:service|proof|equations|recognition|fonts|files|concurrency)$/.test(root.id)) return;
    for (const item of [root, ...root.querySelectorAll("*")]) {
      for (const attr of ["label","aria-label","tooltiptext","placeholder","value"]) {
        if (attr==="value" && item.localName!=="label") continue;
        const current = item.getAttribute(attr);
        if (current && current.trim() !== t(current.trim())) item.setAttribute(attr,t(current.trim()));
      }
      for (const child of item.childNodes) {
        if (child.nodeType !== 3) continue;
        const text = child.nodeValue.trim();
        if (text && text!==t(text)) child.nodeValue = child.nodeValue.replace(text,t(text));
      }
    }
  }, true);

  function bindUsage(root, el, usage) {
    const box = el("usage"), button = el("usage-toggle");
    const win = document.defaultView;
    let timer;
    function stop() {
      if (timer) win.clearTimeout(timer);
      timer = null;
    }
    function render() {
      stop();
      if (box.hidden || !root.isConnected) return;
      const {total,local,categories,recent,active} = usage.snapshot();
      const fmt = usage.format;
      const row = (name,data,strong=false) => {
        const tr = html("tr");
        if (strong) tr.style.fontWeight="600";
        for (const [index,value] of [t(name),data.requests,data.pending,data.failed,fmt(data.sent),fmt(data.received)].entries()) {
          const cell = html(index ? "td" : "th");
          if (!index) {
            cell.scope="row";
            cell.style.cssText="text-align:start;font-weight:inherit";
          } else cell.style.whiteSpace="nowrap";
          cell.textContent=String(value);
          tr.append(cell);
        }
        return tr;
      };
      el("usage-rows").replaceChildren(
        row("翻译",categories.translation),row("自动重试",categories.retry),
        row("校订",categories.review),row("公式",categories.formula),row("视觉定位",categories.vision),
        row("连接测试",categories.test),row("合计",total,true));
      const subtotal = (label,count,size) => t(label)+" "+count+(english?" · ":" 次 · ")+fmt(size);
      const localSize = local.sent + local.received;
      el("usage-local").textContent = subtotal("本机回环",local.requests,localSize) + "　/　" +
        subtotal("其他地址",total.requests-local.requests,total.sent + total.received-localSize);
      const docs = el("usage-documents");
      docs.replaceChildren();
      const jobs = [...active,...recent];
      docs.append(document.createTextNode(t(jobs.length ?
        "显示运行中的任务及最近结束的 12 个任务，编号按本次启动后的任务顺序排列。" : "暂无文献请求。")));
      for (const job of jobs) {
        const line = html("div");
        line.textContent = "#" + job.id + (active.includes(job) ? " · " + t("进行中") : "") +
          " · " + t("次数") + " " + job.requests + " · " + t("失败") + " " + job.failed +
          "　↑ " + fmt(job.sent) + "　↓ " + fmt(job.received);
        docs.append(line);
      }
      timer = win.setTimeout(render,2000);
    }
    button.addEventListener("command", () => {
      box.hidden = !box.hidden;
      button.setAttribute("aria-expanded",String(!box.hidden));
      render();
    });
    el("usage-refresh").addEventListener("command",render);
    el("usage-clear").addEventListener("command", () => {
      if (win.confirm(t("清空本次会话的统计吗？正在进行的请求将不再计入。"))) {
        usage.clear();
        render();
      }
    });
    win.addEventListener("unload", stop, {once:true});
  }

  function bindSetup(el, api) {
    const box = el("setup"), toggle = el("setup-toggle"), next = el("setup-next");
    const back = el("setup-back"), format = el("setup-format"), note=el("setup-notice");
    const display = el("service-fields");
    const titles = ["选择翻译服务","本地识别（可选）","选择输出格式"];
    let step = api.options().inactive ? 1 : 0;
    let busy = false, testing = false, dirty = false;
    if (support) {
      const link = document.createXULElement("button");
      link.setAttribute("label",t("支持维护"));
      link.addEventListener("command", support);
      el("release").before(link);
    }
    const formats = () => Array.from(byID("files")?.querySelectorAll("[data-output]") || []);
    function activeFormats() {
      return formats().filter(item => Zotero.Prefs.get("bilingualPDF.save" + item.getAttribute("data-output")));
    }
    function saved() {
      const current = api.options();
      return !dirty && !current.inactive && el("provider").value===current.selected;
    }
    function buttons() {
      toggle.disabled=testing;
      back.disabled=next.disabled=busy || testing;
      if (step === 1) {
        next.disabled = busy || !saved();
        next.hidden = !saved();
        note.textContent = !busy && !saved() ? t("保存成功后将进入下一步。") : "";
      }
    }
    function show(n) {
      step=n;
      box.hidden=!n;
      toggle.setAttribute("label", t(n ? "收起设置向导" : "快速设置"));
      toggle.setAttribute("aria-expanded",String(!!n));
      display.hidden = n>1;
      el("setup-heading").textContent = n ? n + " / 3　" + t(titles[n-1]) : "";
      el("setup-one").hidden=n!==1;
      el("setup-two").hidden=n!==2;
      el("setup-three").hidden=n!==3;
      back.hidden=n===1;
      next.hidden=false;
      next.setAttribute("label", t(n===3 ? "完成设置" : "下一步"));
      note.textContent="";
      if (n===3) {
        const names=activeFormats().map(item=>item.getAttribute("label"));
        el("setup-current").textContent=t("当前格式")+" · "+(names.join(english?", ":"、") || t("未选择"));
      }
      buttons();
    }
    toggle.addEventListener("command",()=>{format.value="keep";show(step ? 0 : 1);});
    back.addEventListener("command",()=>show(Math.max(1,step-1)));
    next.addEventListener("command",()=>{
      if (busy || testing) return;
      if (!saved()) { show(1); return; }
      if (step < 3) { show(step+1); return; }
      const choice = format.value;
      // Leaving the preset on Keep must write nothing, even for an upgrade
      // with several formats, disabled auto-open or translation-first order.
      if (["Dual","Spread","Mono"].includes(choice)) {
        const entries=formats();
        if (entries.length!==6) return;
        for (const item of entries) {
          const key=item.getAttribute("data-output");
          Zotero.Prefs.set("bilingualPDF.save"+key,key===choice);
        }
        Zotero.Prefs.set("bilingualPDF.open"+choice,true);
        if (choice==="Dual") Zotero.Prefs.set("bilingualPDF.openComparison",true);
      }
      if (!activeFormats().length) {
        note.textContent = t("请至少选择一种文件，否则无法开始翻译。");
        return;
      }
      show(0);
      el("service-status").textContent=t("已就绪。回到文库，右键原文 PDF，选择“全文翻译 PDF”。");
    });
    for (const id of ["url","model","region","key","from","to","clear-key"]) {
      el(id).addEventListener(id==="clear-key"?"command":"input",()=>{dirty=true;buttons();});
    }
    show(step);
    return {
      lock(value){busy=value;buttons();},
      check(value){testing=value;buttons();},
      savedProvider(){
        if (step!==1 || !saved()) return;
        show(2);
        toggle.scrollIntoView({block:"nearest"});
      },
      loaded(){dirty=false;if (!step && api.options().inactive) show(1);else buttons();}
    };
  }
  let setup;

  // Register before the preference bindings and validate in capture phase.
  // The host can transiently hold an empty value while a number is edited.
  document.addEventListener("load", function bindLimits(event) {
    const root = event.target;
    if (!["sfb-proof", "sfb-concurrency"].includes(root.id)) return;
    for (const node of root.querySelectorAll('input[type="number"][preference]')) {
      const validate = e => {
        if (node.validity.valid) return;
        if (e.type === "change") {
          node.value = Number.isInteger(node.valueAsNumber)
            ? Math.min(Number(node.max), Math.max(Number(node.min), node.valueAsNumber))
            : Zotero.Prefs.get(node.getAttribute("preference"), true);
          if (node.validity.valid) return;
        }
        e.stopImmediatePropagation();
      };
      node.addEventListener("input", validate, true);
      node.addEventListener("change", validate, true);
    }
  }, true);

  document.addEventListener("load", function initService(event) {
    const root = event.target;
    if (root.id !== "sfb-service") return;
    document.removeEventListener("load", initService, true);
    const api = Zotero.BilingualPDFSettings;
    const el = id => root.querySelector("#sfb-" + id);
    const menu = el("provider"), status = el("service-status");
    const data = api.options();
    bindUsage(root,el,api.usage);
    setup=bindSetup(el,api);
    function populate(node, rows, selected) {
      const popup = node.querySelector("menupopup");
      for (const [id,label] of rows) {
        const item = document.createXULElement("menuitem");
        item.setAttribute("label", label);
        item.setAttribute("value", id);
        popup.appendChild(item);
      }
      node.value = selected;
    }
    populate(menu, data.providers, data.selected);
    const message = msg => { status.textContent = t(msg); };
    let revision = 0, busy = false, loaded = false, visual = false;
    function refreshDetection(){
      const mode=el("detection");
      const enabled=visual&&mode.value==="vision";
      mode.disabled=busy||!loaded||!visual;
      for(const name of ["vision-label","vision-fields"])el(name).hidden=!enabled;
      for(const name of ["test-vision","vision-model"])el(name).disabled=!enabled||busy||!loaded;
      el("detection-note").textContent=t(!visual?
        "视觉定位适用于支持图片输入的 OpenAI 兼容接口和 Ollama。当前服务使用本地识别。":enabled?
        "识别前会先传一张数字测试图。验证通过后，将每页缩略图发送给上方接口定位公式和段落，可能额外计费。插件核验原文字形和版面，接口不支持或结果无效时自动使用本地识别。":
        "在本机判断公式、分栏和段落。翻译服务仅接收待译文字，另行允许的公式文件上传除外。");
    }
    el("detection").addEventListener("command",refreshDetection);
    for(const field of ["url","model"])el(field).addEventListener("input",()=>{
      if(el("detection").value!=="vision")return;
      el("detection").value="local";
      refreshDetection();
      message("已修改接口或模型，请重新选择是否启用视觉定位。");
    });
    function lock() {
      for (const k of ["apply","test","save-editor","forget","url","model","region","from","to","visible","key","clear-key"]) {
        el(k).disabled = busy || !loaded;
      }
      menu.disabled = busy;
      refreshDetection();
      setup.lock(busy || !loaded);
    }
    async function show() {
      const token = ++revision;
      const name = menu.value;
      loaded = false;
      visual=false;
      el("detection").value="local";
      el("vision-model").value="";
      lock();
      for (const k of ["url","key","model","region","from","to"]) el(k).value = "";
      el("url").type = "password";
      el("visible").checked = false;
      el("clear-key").checked = false;
      el("key").placeholder = "";
      message("正在读取已保存的服务…");
      let spec;
      try { spec = await api.preview(name); }
      catch {
        if (token === revision) message("未能读取服务，请检查 Zotero 登录管理器，再重新选择服务。");
        return false;
      }
      if (token !== revision || name !== menu.value || !root.isConnected) return false;
      loaded = true;
      visual=!!spec.visual;
      el("detection").value=visual&&spec.detection==="vision"?"vision":"local";
      el("vision-model").value=spec.visionModel||"";
      lock();
      for (const node of root.querySelectorAll("[data-sfb]")) {
        const type = node.getAttribute("data-sfb");
        const visible = type === "direct" || !!spec[type];
        node.style.display = visible ? "" : "none";
      }
      el("url").value = spec.url || "";
      el("key").placeholder = t(spec.hasKey ? "已保存，留空沿用" : spec.key === true ? "必填" : "可选");
      el("model").value = spec.modelValue || "";
      el("region").value = spec.regionValue || "";
      el("from").value = spec.from || "auto";
      el("to").value = spec.to || "zh-CN";
      el("provider-tip").textContent =
        t(name === "deepseek" ? "已预填官方接口与最新 deepseek-flash 模型（输入低至 1–2 元/百万 tokens、缓存命中 0.02–0.04 元，整篇论文翻译通常仅需几分钱），填入 API 密钥点“保存并使用”即可。" :
          name === "google" ? "这是非官方兼容接口，可用性和限额由服务端决定。" :
          name === "openai" ? "可填写根地址、/v1 或完整的 /chat/completions 地址。" :
          name === "custom" ? "使用 DeepLX 的 text、source_lang、target_lang 请求格式。" :
          name === "deepl" ? "默认地址适用于 Free，Pro 请使用 https://api.deepl.com/v2/translate。" :
          "直接请求所选服务。") + " " + t("地址和密钥保存在 Zotero 登录管理器中。");
      const current=api.options();
      // There is one saved profile per service. Do not offer a secondary-only
      // save for the active model: it would also change primary translation.
      el("save-editor").hidden = current.inactive || current.selected===name || !spec.model;
      setup.loaded();
      const label = data.providers.find(row => row[0] === current.selected)?.[1];
      message(current.inactive ? "尚未启用主翻译服务。请选择内置接口，核对设置后点“保存并使用”。" :
        english ? "Active provider · " + label + ". Select Save and use to change providers." :
        "当前使用 " + label + "。更改主服务后请点“保存并使用”。");
      return true;
    }
    function fields() {
      const f = { provider: menu.value,
        detection: visual?el("detection").value:"local", visionModel: el("vision-model").value,
        clearKey: el("clear-key").checked };
      for (const k of ["url", "key", "model", "region", "from", "to"]) f[k] = el(k).value;
      return f;
    }
    menu.addEventListener("command", show);
    el("visible").addEventListener("command", () => { el("url").type = el("visible").checked ? "text" : "password"; });
    for (const name of ["apply","test","test-vision","save-editor","forget"]) el(name).addEventListener("command", async () => {
      if (busy || !loaded) return;
      const config = fields();
      busy = true;
      lock();
      try {
        if (name === "test") {
          message("正在发送一句测试文字…");
          message(await api.test(config));
        } else if (name === "test-vision") {
          message("正在发送随机数字测试图…");
          message(await api.testVision(config));
        } else if (name === "save-editor") {
          await api.saveEditor(config.provider,config);
          if (await show()) message("已保存模型配置，主翻译服务不变。");
        } else if (name === "forget") {
          if (!document.defaultView.confirm(t("删除这个服务保存的地址、密钥和模型吗？"))) return;
          await api.forget(config.provider);
          if (await show()) message("已删除保存的配置。");
        } else {
          await api.save(config.provider, config);
          if (await show()) {
            message("已保存，新的全文翻译任务将使用所选服务。");
            setup.savedProvider();
          }
        }
        document.getElementById("sfb-proof")?.dispatchEvent(new document.defaultView.Event("sfb-service-change"));
      } catch (e) {
        const msg = String(e?.message || "");
        message(/^(请填写|远程服务|此服务|已更改|请启用|请使用|测试失败|请求超时|Connection test failed)/.test(msg) ?
          msg : "操作失败，请检查服务配置及 Zotero 登录管理器。");
      } finally {
        busy = false;
        lock();
      }
    });
    show();
  }, true);

  document.addEventListener("load", function initProof(event) {
    const root=event.target;
    if (root.id!=="sfb-proof") return;
    document.removeEventListener("load",initProof,true);
    const api=Zotero.BilingualPDFEditorial;
    const el=id=>root.querySelector("#sfb-proof-"+id);
    const menu=el("mode"), select=el("paper"), list=el("list");
    const node=(tag,content)=>{
      const item=document.createElementNS("http://www.w3.org/1999/xhtml",tag);
      if (content) item.textContent=content;
      return item;
    };
    let revision = 0;
    async function mode() {
      const token = ++revision;
      const value=menu.value || "local";
      const model = ["deepseek", "openai", "ollama"].includes(value);
      const enabled=value!=="off";
      el("budget").hidden=!model && value!=="repair";
      el("all").hidden=!model;
      let hint=t(enabled?"根据原文核对数字、单位、离子电荷、文内缩写、引文和漏句。存在歧义时保留初译并提示核对。":"只进行常规翻译、公式保护和排版。");
      if (value==="repair") {
        hint+=" "+t("仅将疑似漏译的英文段落分段重送当前服务，会使用额外额度。");
      } else if (model) {
        el("hint").textContent = t("正在读取校订服务…");
        const label=await Zotero.BilingualPDFSettings.editorLabel(value);
        if (revision !== token || value !== menu.value || !root.isConnected) return;
        hint=label && english ? "Sends original and translated text from titles, abstracts, captions, biographies, paragraphs crossing columns or pages, and flagged sections to "+label+". Priority goes to titles, biographies and abstracts. There may be extra charges. Revisions must pass numerical and symbol checks." :
          label ? "将标题、摘要、图注、作者简介、跨栏跨页及疑似有误段落的原文和初译发送至 "+label+"。优先为标题、作者简介和摘要预留请求。可能额外计费。未通过数字与符号核对的改写将被舍弃。" :
          t("尚未配置此校订模型。请先保存主翻译服务。使用另一类型的模型精校时，选中对应接口并点“仅保存模型配置”。配置前仅做本地校订。");
      }
      el("hint").textContent=hint;
    }
    let jobs=[];
    // The excerpts may contain text from an arbitrary PDF or a model.
    // Render only the two index tags, and keep all other markup literal.
    function appendExcerpt(p,value) {
      const s=String(value??"");
      let i=0;
      for(const m of s.matchAll(/<(sub|sup)>([^<>]{1,65})<\/\1>/gu)) {
        p.append(document.createTextNode(s.slice(i,m.index)),node(m[1],m[2]));
        i=m.index+m[0].length;
      }
      p.append(document.createTextNode(s.slice(i)));
    }
    function render() {
      const job=jobs[select.selectedIndex];
      list.replaceChildren();
      el("summary").textContent=job ? t(job.summary)+(job.more ?
        (english ? " Additional records not shown · "+job.more : " 另有 "+job.more+" 条记录未显示。") : "") : t("没有校订记录。");
      const labels=values=>values.map(t).join(english?", ":"、");
      if(job?.diagnostics?.length){
        const details=node("details");
        details.style.cssText="padding:.6em .15em";
        details.append(node("summary",english?"How this PDF was processed":"查看识别与排版统计"));
        const counts=node("dl");
        counts.style.cssText="display:grid;grid-template-columns:minmax(0,1fr) max-content;gap:.35em 1em;margin:.65em 0";
        for(const row of job.diagnostics){
          const value=node("dd",String(row.n));
          value.style.cssText="text-align:right;font-variant-numeric:tabular-nums;margin:0";
          counts.append(node("dt",row.name),value);
        }
        details.append(counts,node("p",english?
          "Counts reflect processing decisions. A rejected reading can be replaced by a verified alternative.":
          "这里统计了识别和排版过程中的判断。有些候选读数被舍弃后，插件会采用通过核验的其他读数。"));
        list.append(details);
      }
      for (const row of job?.items || []) {
        const details=node("details");
        details.style.cssText="padding:.6em .15em;border-top:1px solid color-mix(in srgb,currentColor 20%,transparent)";
        const pages=row.end>row.page?row.page+"–"+row.end:row.page;
        const message=row.issues.length?t("待核对")+" · "+labels(row.issues):labels(row.edits)||t(row.status);
        const role=english && row.display && /^独立公式/.test(row.role) ?
          row.role.replace(/^独立公式/,t("独立公式")).replace(/反应式$/,t("反应式")) : t(row.role);
        const headline=node("summary",(english ? "Page "+pages : "第 "+pages+" 页")+" · "+role+" · "+message);
        headline.style.cursor="pointer";
        details.appendChild(headline);
        const info=row.display?[["原文位置",row.source]]:[["原文",row.source],["初译",row.initial]];
        if (row.final!==row.initial) info.push(["校订后",row.final]);
        if (row.status || row.edits.length) info.push(["处理",labels(Array.from(new Set([...row.edits,row.status].filter(Boolean))))]);
        for (const [name,value] of info) {
          const p=node("p");
          p.style.cssText="line-height:1.5;margin:.5em 0";
          p.append(node("strong",t(name)+"　"));
          appendExcerpt(p,value);
          details.append(p);
        }
        list.append(details);
      }
    }
    function refresh() {
      jobs=api.history();
      select.replaceChildren();
      jobs.forEach((job,i)=>{
        const entry=node("option",job.time+"　"+job.name);
        entry.value=String(i);
        select.append(entry);
      });
      select.disabled=el("clear").disabled=!jobs.length;
      if (jobs.length) select.selectedIndex=0;
      render();
    }
    for (const ev of ["syncfrompreference","synctopreference","command"]) menu.addEventListener(ev,mode);
    root.addEventListener("sfb-service-change",mode);
    el("recent").addEventListener("toggle",()=>{if (el("recent").open) refresh();});
    select.addEventListener("change",render);
    el("refresh").addEventListener("click",refresh);
    el("clear").addEventListener("click",()=>{api.clear();refresh();});
    mode();
    refresh();
  },true);

  document.addEventListener("load", function initEquations(event) {
    const root = event.target;
    if (root.id !== "sfb-equations") return;
    document.removeEventListener("load", initEquations, true);
    const equations = root.querySelector("#sfb-latex-equations");
    const upload = root.querySelector("#sfb-formula-upload");
    function refresh() {
      upload.disabled = !equations.checked;
    }
    for (const ev of ["syncfrompreference", "synctopreference", "command"]) {
      equations.addEventListener(ev, refresh);
    }
    refresh();
  }, true);

  document.addEventListener("load", function initOCR(event) {
    const root = event.target;
    if (root.id !== "sfb-recognition") return;
    document.removeEventListener("load", initOCR, true);
    const el = key => root.querySelector("#sfb-"+key);
    const mode = el("recognition-mode"), status = el("ocr-status");
    const api = Zotero.BilingualPDFOCR;
    const setupKit = byID("setup-kit");
    let testing = false, available = false;
    function refresh() {
      const enabled = mode.value !== "native";
      const enhanced = el("structure").checked;
      for (const key of ["ocr-dpi","ocr-verify","ocr-cache","structure"]) el(key).disabled = !enabled;
      for (const key of ["test-structure","choose-folder"]) el(key).disabled = !enabled || testing;
      if (setupKit) setupKit.disabled = testing || !available;
      mode.disabled = testing;
      if (testing) el("structure").disabled=true;
      el("recognition-hint").textContent = t(!enabled
        ? "直接使用 PDF 文字层和字形坐标，关闭本地模型和 OCR。无文字层的扫描页保留原图。"
        : mode.value === "full"
        ? "逐页分析文字、段落和公式，尝试补入缺失正文。保留可靠的字形坐标和独立公式原图，耗时较长。"
        : "优先读取文字层。含可疑符号、复杂公式或扫描内容的页面会额外复核。");
      if (enabled) el("recognition-hint").textContent += " " + t(enhanced ? "优先使用本地增强识别。" : "当前使用内置英文 OCR。");
    }
    for (const event of ["syncfrompreference","synctopreference","command"]) mode.addEventListener(event,refresh);
    for (const event of ["syncfrompreference","command"]) el("structure").addEventListener(event,refresh);
    refresh();
    let detailID = 0;
    async function showWorker() {
      const token = ++detailID;
      const info = await api.describe();
      if (token !== detailID || !root.isConnected) return;
      const kit = info.archive ? t("识别包")+" · "+info.archive :
        t("暂未识别到受支持的 64 位平台，请使用内置 OCR。");
      available=!!info.archive;
      el("platform").textContent=info.host + " · " + (info.name || t("CPU 本地识别"));
      el("kit-name").textContent=kit;
      if (byID("setup-platform")) {
        const configured = info.name && Zotero.Prefs.get("bilingualPDF.useStructure") &&
          Zotero.Prefs.get("bilingualPDF.recognitionMode") !== "native";
        byID("setup-platform").textContent=info.host+" · "+(configured ? t("已有配置")+" · "+info.name : kit);
      }
      el("structure-worker").textContent=Zotero.Prefs.get("bilingualPDF.structureWorker") || t("尚未选择本地组件");
      el("structure-hint").textContent=t(info.issue || (info.legacy
        ? "当前使用旧版识别包的 CPU 模式。要与其他平台保持一致，请改用同版本的 ONNX 包。"
        : "版面、文字和公式统一由 CPU 识别。请选择与当前系统和处理器架构匹配的识别包。"));
      refresh();
    }
    showWorker();
    async function runKit(action, fromSetup=false) {
      if (testing || (!fromSetup && mode.value === "native")) return;
      const display = value => {
        el("structure-status").textContent = value;
        if (byID("setup-worker")) byID("setup-worker").textContent = value;
      };
      testing=true;
      setup?.check(true);
      refresh();
      display(t(action==="test" ? "正在识别合成测试页，请稍候…" : "正在测试识别包，请稍候…"));
      try {
        if (action==="test") {
          display(await api.testStructure());
          return;
        }
        const result=await api.choose(document.defaultView, true);
        if (!root.isConnected) return;
        if (!result) { display(t("已取消，设置未更改。"));return; }
        if (fromSetup && mode.value==="native") {
          Zotero.Prefs.set("bilingualPDF.recognitionMode","hybrid");
          mode.value="hybrid";
        }
        Zotero.Prefs.set("bilingualPDF.useStructure",true);
        el("structure").checked=true;
        display(t("已启用本地增强识别。") + " " + result);
      } catch(e) {
        display(t(String(e?.message || "测试未完成。")).slice(0,220));
      } finally {
        testing=false;
        setup?.check(false);
        if (root.isConnected) { refresh();await showWorker(); }
      }
    }
    el("choose-folder").addEventListener("command",()=>runKit("folder"));
    el("test-structure").addEventListener("command",()=>runKit("test"));
    setupKit?.addEventListener("command",()=>runKit("folder",true));
    el("ocr-test").addEventListener("command",async () => {
      el("ocr-test").disabled=true;
      status.textContent=t("正在识别本地测试图，不调用翻译服务…");
      try { status.textContent=t(await api.test()); }
      catch(e) { status.textContent=t(String(e?.message||"无法加载 OCR 组件。")).slice(0,180); }
      finally { el("ocr-test").disabled=false; }
    });
    el("ocr-cache").addEventListener("command",()=>{if(!el("ocr-cache").checked) api.clear();});
    el("ocr-clear").addEventListener("command",()=>{api.clear(); status.textContent=t("已清除本次会话的识别缓存。");});
  }, true);

  document.addEventListener("load", function initFonts(event) {
    const root = event.target;
    if (root.id !== "sfb-fonts") return;
    document.removeEventListener("load", initFonts, true);
    const zh = root.querySelector("#sfb-font-zh"), en = root.querySelector("#sfb-font-en");
    const preview = root.querySelector("#sfb-font-preview");
    let available;
    const updatePreview = () => {
      if (available && zh.value && en.value) {
        const names = [[zh.value,true], [en.value,false]].map(([name,isCJK])=>{
          const resolved = available.resolve(name,isCJK);
          if (!resolved) return name + (english ? " (system fallback)" : "（系统替代）");
          return resolved === name ? resolved : name + " → " + resolved;
        });
        root.querySelector("#sfb-font-resolved").textContent=(english ? "Preferred fonts · " : "本机优先字体　")+names.join(english?" / ":"　／　");
      }
      preview.style.cssText = FulltextFonts.style(zh.value, en.value) + "font-size:16px;line-height:1.6;";
    };
    for (const [menu, fonts] of [[zh, FulltextFonts.chinese], [en, FulltextFonts.english]]) {
      const popup = menu.querySelector("menupopup");
      for (const [value, label] of fonts) {
        const item = document.createXULElement("menuitem");
        item.setAttribute("label", english ? value : label);
        item.setAttribute("value", value);
        popup.appendChild(item);
      }
      menu.addEventListener("command", updatePreview);
      menu.addEventListener("syncfrompreference", updatePreview);
      menu.addEventListener("synctopreference", updatePreview);
    }
    (async () => {
      try {
        const fonts = Cc["@mozilla.org/gfx/fontenumerator;1"].getService(Ci.nsIFontEnumerator);
        const enumerate = fonts.EnumerateAllFontsAsync || fonts.enumerateAllFontsAsync ||
          fonts.EnumerateAllFonts || fonts.enumerateAllFonts;
        const names = await enumerate.call(fonts);
        if (!root.isConnected || !names?.length) return;
        available = FulltextFonts.catalog(names);
        for (const menu of [zh,en]) for (const item of menu.querySelectorAll("menuitem")) {
          if (!available.has(item.value)) item.setAttribute("label",item.getAttribute("label")+(english?" (not installed)":"（未安装）"));
        }
        updatePreview();
      } catch {
        if (root.isConnected) root.querySelector("#sfb-font-resolved").textContent =
          t("无法读取本机字体列表，请查看上方预览。");
      }
    })();
    root.querySelector("#sfb-font-reset").addEventListener("command", () => {
      Zotero.Prefs.clear("bilingualPDF.fontChinese");
      Zotero.Prefs.clear("bilingualPDF.fontEnglish");
    });
    FulltextText.setContents(preview, english ? "FeSiCr · 饱和磁化强度 · M<sub>s</sub> = 182.2 emu g<sup>−1</sup>" : "FeSiCr 颗粒的饱和磁化强度 M<sub>s</sub> 为 182.2 emu g<sup>−1</sup>。");
    updatePreview();
  }, true);

  // Zotero populates controls after the pane's load event. Keep per-file auto-open
  // preferences when a format is temporarily unchecked, but make them inactive.
  document.addEventListener("load", function init(event) {
    const root = event.target;
    if (root.id !== "sfb-files") return;
    document.removeEventListener("load", init, true);
    const formats = [...root.querySelectorAll("[data-output]")];
    const update = () => {
      let count = 0, compare = false, bilingual = false;
      for (const save of formats) {
        const key = save.getAttribute("data-output");
        const open = root.querySelector("#sfb-open-" + key);
        open.disabled = !save.checked;
        if (!save.checked) continue;
        ++count;
        if (!key.endsWith("Mono")) bilingual = true;
        if (key.endsWith("Dual") && open.checked) compare = true;
      }
      root.querySelector("#sfb-first").disabled = !bilingual;
      root.querySelector("#bilingual-pdf-open-comparison").disabled = !compare;
      root.querySelector("#sfb-file-hint").textContent = count
        ? english ? "PDFs saved per translation · " + count : "每次翻译将保存 " + count + " 份 PDF。"
        : t("请至少选择一种文件，否则无法开始翻译。");
    };
    for (const input of root.querySelectorAll("[preference]")) {
      input.addEventListener("syncfrompreference", update);
      input.addEventListener("synctopreference", update);
    }
    update();
  }, true);

})();
