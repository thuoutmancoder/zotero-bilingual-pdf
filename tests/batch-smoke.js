/* Integration test for the library multi-select action. Runs in tests/prepare.py --batch only. */
function install() {}
function uninstall() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
function shutdown() {}
function startup() {
  const root=Zotero.Prefs.get("fulltextFixture.root");
  if (!root || PathUtils.join(root,"data")!==Zotero.DataDirectory.dir) return;
  const report={ok:false,attempts:[],requests:0,unexpectedTabs:0,maxPreviews:0};
  const file=name=>PathUtils.join(root,name);
  const save=name=>IOUtils.writeUTF8(file(name+".json"),JSON.stringify(report));
  const check=(v,s)=>{if(!v)throw new Error(s)};
  async function run() {
    await Zotero.uiReadyPromise;
    // Prepare items only after Zotero has loaded its initial item cache.
    // Importing while loadAll() owns the cache can strand the fixture.
    await Zotero.initializationPromise;
    await Zotero.Libraries.userLibrary.waitForDataLoad("item");
    const menu=()=>Zotero.MenuManager._menuManager.getCustomMenuOptions("main/library/item")
      .find(option=>option.pluginID==="zotero-bilingual-pdf@local.zotero");
    for(let i=0;i<200&&(!menu()||!Zotero.BilingualPDFSettings);i++)await Zotero.Promise.delay(100);
    const translate=menu()?.menus?.[0]?.onCommand;
    check(translate,"Library action missing");
    const set=(k,v)=>Zotero.Prefs.set("bilingualPDF."+k,v);
    const capacity=Zotero.Prefs.get("bilingualPDF.maxConcurrentDocuments");
    set("saveDual",true);set("openDual",false);set("saveSpread",false);
    set("maxConcurrentRequests",100);set("maxConcurrentPages",10);
    const items=[], parents=[];
    for(let n=1;n<=24;n++) {
      const p=new Zotero.Item("journalArticle");p.setField("title","Batch paper "+n);await p.saveTx();
      parents.push(p);
      items.push(await Zotero.Attachments.importFromFile({file:file("source.pdf"),parentItemID:p.id,contentType:"application/pdf"}));
    }
    const window=Zotero.getMainWindow(), tabs=window.Zotero_Tabs;
    const previews=()=>window.document.querySelectorAll("browser[data-sfb-preview]").length;
    const initialTabs=tabs._tabs.length;
    const load=Zotero.Reader.openPreview.bind(Zotero.Reader);
    await offlineEndpoint(async text=>{
      report.requests++;
      return {status:"success",result:"样品的磁性测量结果。"+(text.match(/⟦ZFM\d+⟧/g)||[]).join(" ")};
    });
    Zotero.Reader.openPreview=async function(id,browser) {
      const preview=await load(id,browser);
      if(!browser?.hasAttribute("data-sfb-preview"))return preview;
      const index=items.findIndex(item=>item.id===id);
      if(index<0)return preview;
      const attempt=report.attempts[index]=(report.attempts[index]||0)+1;
      report.current=index+1;
      report.unexpectedTabs=Math.max(report.unexpectedTabs,tabs._tabs.length-initialTabs);
      report.maxPreviews=Math.max(report.maxPreviews,previews());
      await save("stage");
      const open=preview._open.bind(preview);
      if(index===6 && attempt===1) {
        preview._open=async (...args)=>{
          const ok=await open(...args);
          const win=Cu.waiveXrays(preview._internalReader._primaryView._iframeWindow);
          const pdf=win.PDFViewerApplication.pdfDocument;
          pdf.getPageData=Cu.exportFunction(()=>{
            report.stalled=Date.now();tabs.unloadUnusedTabs();
            return new win.Promise(Cu.exportFunction(()=>{},win));
          },win);
          return ok;
        };
      } else if(index===6 && attempt===2) {
        report.elapsed=Date.now()-report.stalled;
      } else if(index===7) {
        // Repeated preview failures must release the queue for document 9.
        preview._open=async()=>false;
      }
      return preview;
    };
    await translate(null,{items:parents});
    report.attachments=parents.map(p=>p.getAttachments().length-1);
    report.previewCount=previews();
    check(report.elapsed>=29500&&report.elapsed<45000,"No recovery from stalled PDF.js");
    check(report.attempts[6]===2&&report.attempts[7]===2,"Expected exactly one retry");
    check(report.attachments.every((n,i)=>n===(i===7?0:1)),"Batch failed to continue");
    check(!report.unexpectedTabs&&report.maxPreviews===capacity&&!report.previewCount,"Reader lifecycle failed");
    report.ok=true;
  }
  run().catch(e=>{report.error=String(e);report.stack=String(e?.stack).slice(0,450);})
    .finally(async()=>{await save("result");Services.startup.quit(Ci.nsIAppStartup.eForceQuit);});
}
