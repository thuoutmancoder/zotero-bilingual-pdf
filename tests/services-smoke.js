// No other plugins are installed in this test profile.
function install() {}
function uninstall() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
function shutdown() {}
function startup() {
  const root = Zotero.Prefs.get("fulltextFixture.root");
  if (!root || PathUtils.join(root,"data") !== Zotero.DataDirectory.dir) return;
  const file = f => PathUtils.join(root, f);
  const report = { ok: false, tested: [], failures: [] };
  const wait = n => Zotero.Promise.delay(n);
  async function run() {
    await Zotero.uiReadyPromise;
    await Zotero.initializationPromise;
    await Zotero.Libraries.userLibrary.waitForDataLoad("item");
    for(let i=0; i<360 && !(Zotero.BilingualPDFSettings && await IOUtils.exists(file("port.txt"))); i++) await wait(100);
    const ui = Zotero.BilingualPDFSettings;
    if (!ui || ui.options().providers.length !== 8 || ui.options().selected !== "deepseek") throw new Error("Not an independent service test");
    if (!ui.options().inactive) throw Error("No endpoint should be active before a choice is saved");
    // A retired service ID must be inert even when another model is saved.
    const set=(k,v)=>Zotero.Prefs.set("bilingualPDF."+k,v);
    set("provider","plugin");
    if (!ui.options().inactive) throw Error("A retired service was silently rerouted");
    report.legacyBlocked=true;
    const base = "http://127.0.0.1:" + await IOUtils.readUTF8(file("port.txt")) + "/";
    for (const [name] of ui.options().providers) {
      try {
        const config={provider:name,url:base+name,model:"fixture",region:"",from:"auto",to:"zh-CN",key:"unit-test-only"};
        await ui.save(name,config);
        const result = await ui.test({...config,key:""});
        if (!result.includes("测试成功")) throw new Error("No response");
        report.tested.push(name);
        await ui.forget(name);
      } catch(e) { report.failures.push([name, String(e).slice(0,80)]); }
    }
    if (!ui.options().inactive) throw Error("Deleted service stayed active");
    const config=url=>({url:base+url,model:"check",region:"",from:"auto",to:"zh-CN",key:"unit-test-only"});
    await ui.save("openai",config("primary"));
    await ui.saveEditor("ollama",config("reviewer"));
    if(ui.options().selected!=="openai")throw Error("Wrong primary profile");
    set("llmBatch",false);set("openDual",false);set("saveDual",true);set("recognitionMode","native");
    set("proofAll",true);
    const menu=Zotero.MenuManager._menuManager.getCustomMenuOptions("main/library/item")
      .find(m=>m.pluginID==="zotero-bilingual-pdf@local.zotero");
    for(const mode of ["ollama","repair","local","off"]) {
      set("proofMode",mode);
      const parent=new Zotero.Item("journalArticle");
      parent.setField("title","Humidity and the magnetic response of alloy films");
      await parent.saveTx();
      await Zotero.Attachments.importFromFile({file:file("editor.pdf"),parentItemID:parent.id,contentType:"application/pdf"});
      const res=await menu.menus[0].onCommand(null,{items:[parent]});
      if(!res || res.saved?.length!==1)throw Error("No "+mode+" result");
      const q=report[mode]=res.quality.editorial||null;
      const record=Zotero.BilingualPDFEditorial.history()[0];
      if(mode==="off"){
        if(q || Zotero.BilingualPDFEditorial.history().length!==3)throw Error("Off switch ignored");
        continue;
      }
      report[mode+"Items"]=record.items.map(r=>[r.initial,r.final,r.status,r.issues]);
      if(mode==="ollama" && !(q.accepted>=2 && q.declined && record.items.some(r=>r.final.includes("湿度与合金薄膜的磁响应"))
        && record.items.some(r=>r.final.includes("未升高")) && !record.items.some(r=>r.final.includes("360")))) throw Error("Model output guard failed");
      if(mode==="repair" && !(q.accepted>=1 && record.items.some(r=>r.final.includes("85 nm")))) throw Error("Targeted repair failed");
      if(mode==="local" && !(q.calls===0 && q.pending && record.items.some(r=>r.final.includes("28 W")))) throw Error("Local pass failed");
    }
    const pane="bilingual-pdf-preferences";
    const prefs=Zotero.Utilities.Internal.openPreferences(pane);
    const el=k=>prefs.document.getElementById("sfb-proof-"+k);
    try {
      for(let i=0;i<120 && !prefs.Zotero_Preferences?.navigation;i++)await wait(100);
      const nav=prefs.Zotero_Preferences;
      await nav._loadPane(pane);
      await nav.navigateToPane(pane);
      await wait(250);
      el("recent").open=true;
      el("refresh").click();
      await wait(100);
      report.historyView=[el("paper").options.length,el("list").querySelectorAll("details").length];
      if(report.historyView[0]!==3||report.historyView[1]!==3||!el("list").textContent.includes(ui.locale.en?"Check":"待核对")) throw Error("Local review record not shown");
      el("paper").selectedIndex=2;
      el("paper").dispatchEvent(new prefs.Event("change"));
      if(!el("list").textContent.includes("未升高") || el("list").textContent.includes("360 K"))throw Error("Wrong correction displayed");
      // Only a fixture record is modified, to exercise display of model text.
      const testRow=Zotero.BilingualPDFEditorial.history()[2].items[0];
      testRow.source="Co<sub>3</sub>O<sub>4</sub>, Fe<sup>3+</sup> <img src='ignored'>";
      el("paper").dispatchEvent(new prefs.Event("change"));
      const demo=el("list").querySelector("details p");
      if(demo.querySelectorAll("sub").length!==2 || demo.querySelector("sup")?.textContent!=="3+" ||
          demo.querySelector("img") || !demo.textContent.includes("<img src='ignored'>")) throw Error("Unsafe or incomplete scientific preview");
      report.historyScripts=true;
      el("clear").click();
      if(el("paper").options.length || Zotero.BilingualPDFEditorial.history().length) throw Error("Clear history failed");
    } finally { prefs.close(); }
    if (await IOUtils.exists(file("unexpected-upload.flag"))) throw Error("Unexpected page upload");
    const {total,local,categories,recent,active}=ui.usage.snapshot();
    report.locale=Zotero.locale;
    report.meter={total,local,categories};
    if (total.pending || total.failed || total.sent<=0 || total.received<=0
      || JSON.stringify(total)!==JSON.stringify(local) || categories.test.requests!==8
      || !categories.translation.requests || !categories.review.requests || categories.formula.requests
      || recent.length!==4 || active.length
      || recent.reduce((n,row)=>n+row.requests,0)!==total.requests-8)
      throw Error("Local requests missing, attributed to the wrong category or counted twice");
    report.ok=report.tested.length===8 && report.failures.length===0;
  }
  run().catch(e=>{report.error=String(e);}).finally(async()=>{
    await IOUtils.writeUTF8(file("result.json"), JSON.stringify(report));
    Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
  });
}
