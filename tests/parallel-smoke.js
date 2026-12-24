/* Offline integration test for simultaneous multi-select jobs, including OCR. */
function install() {}
function uninstall() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
function shutdown() {}
function startup() {
  const root=Zotero.Prefs.get("fulltextFixture.root");
  if(!root||Zotero.DataDirectory.dir!==PathUtils.join(root,"data"))return;
  const path=(...parts)=>PathUtils.join(root,...parts);
  const report={ok:false,previews:0,started:[],peak:0,docs:0,requests:0,errors:[],outputs:[]};
  const save=name=>IOUtils.writeUTF8(path(name+".json"),JSON.stringify(report));
  const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
  const wait=ms=>Zotero.Promise.delay(ms);
  async function run() {
    await Zotero.uiReadyPromise;
    // Prepare items only after Zotero has loaded its initial item cache.
    // Importing while loadAll() owns the cache can strand the fixture.
    await Zotero.initializationPromise;
    await Zotero.Libraries.userLibrary.waitForDataLoad("item");
    report.init=Zotero.initialized;
    report.window=Zotero.getMainWindow()?.document?.readyState;
    const menu=()=>Zotero.MenuManager._menuManager.getCustomMenuOptions("main/library/item")
      .find(option=>option.pluginID==="zotero-bilingual-pdf@local.zotero");
    for(let i=0;i<200&&(!menu()||!Zotero.BilingualPDFSettings);i++)await wait(100);
    const translate=menu()?.menus?.[0]?.onCommand;
    const set=(k,v)=>Zotero.Prefs.set("bilingualPDF."+k,v);
    assert(Zotero.Prefs.get("bilingualPDF.maxConcurrentDocuments")===1,"Unexpected document default");
    set("maxConcurrentDocuments",10);set("maxConcurrentPages",3);set("maxConcurrentRequests",4);
    set("requestLimit",4);set("saveDual",true);set("openDual",false);
    set("saveSpread",true);set("openSpread",false);set("recognitionMode","hybrid");
    const lib=Zotero.Libraries.userLibrary;
    const state=()=>[Zotero.initialized,lib?.getDataLoaded("item"),!!lib?.getDataLoadedPromise("item")];
    report.libraryBeforeImport=state();
    const records=await IOUtils.readJSON(path("parallel.json"));
    const items=[],parents=[],active=new Map();
    const log=Zotero.logError;
    Zotero.logError=function(e,...args){
      if(/zotero-bilingual-pdf/.test(String(e?.stack)) && report.errors.length<5)
        report.errors.push([String(e).slice(0,140),String(e.stack).slice(0,250)]);
      return log.call(this,e,...args);
    };
    for(const {name} of records) {
      const p=new Zotero.Item("journalArticle");p.setField("title",name);await p.saveTx();
      parents.push(p);
      items.push(await Zotero.Attachments.importFromFile({file:path(name,"source.pdf"),parentItemID:p.id,contentType:"application/pdf"}));
    }
    const doc=Zotero.getMainWindow().document;
    report.libraryBeforeTranslation=state();
    report.before=[Zotero.initialized,doc.readyState,doc.documentURI];
    const count=()=>doc.querySelectorAll("browser[data-sfb-preview]").length;
    const open=Zotero.Reader.openPreview.bind(Zotero.Reader);
    Zotero.Reader.openPreview=async function(id,browser){
      if (browser?.hasAttribute("data-sfb-preview")) report.opening=(report.opening||0)+1;
      const preview=await open(id,browser);
      if(browser?.hasAttribute("data-sfb-preview")){
        report.started.push(items.findIndex(item=>item.id===id));
        report.previews=Math.max(report.previews,count());
      }
      return preview;
    };
    let inflight=0;
    await offlineEndpoint(async(text,options)=>{
      const id=records.findIndex(r=>r.name===options.title);
      const page=["one","two","three"].findIndex(w=>text.toLowerCase().includes("page "+w))+1;
      if(id<0||!page||!text.toLowerCase().includes(records[id].name.toLowerCase())){
        report.errors.push("Wrong source "+id+" "+text.slice(0,70));
        return {status:400,result:"bad fixture"};
      }
      report.requests++;
      active.set(id,(active.get(id)||0)+1);
      report.peak=Math.max(report.peak,++inflight);
      report.docs=Math.max(report.docs,active.size);
      // Deliberately make an earlier page finish after the following page.
      await wait((page===1?480:60)+(id%3)*80);
      inflight--;
      active.set(id,active.get(id)-1);
      if(!active.get(id))active.delete(id);
      return {status:"success",result:"样品"+(1000+id)+"第"+page+"页的测试结果。"};
    });
    await save("stage");
    const start=Date.now();
    let busy=true;
    (async()=>{
      while(busy) {
        await wait(3000);
        if (!busy) return;
        report.libraryWhileRunning=state();
        report.readers=Array.from(doc.querySelectorAll("browser[data-sfb-preview]"),b=>[b.contentDocument?.documentURI,b.contentDocument?.readyState]);
        await save("stage");
      }
    })().catch(()=>{});
    try {await translate(null,{items:[...parents,items[0],parents[1]]});} finally {busy=false;}
    report.seconds=(Date.now()-start)/1000;
    report.remaining=count();
    for(const [i,p] of parents.entries()){
      const outputs=Zotero.Items.get(p.getAttachments()).filter(a=>a.id!==items[i].id);
      report.outputs.push(outputs.length);
      for(const a of outputs){
        const title=a.getField("title"),mode=title.startsWith("双语全文")?"Dual":"Spread";
        assert(a.parentID===p.id && title.endsWith(records[i].name),"Wrong parent or title");
        await IOUtils.copy(await a.getFilePathAsync(),path(records[i].name,mode+".pdf"));
      }
    }
    assert(report.previews===10 && !report.remaining,"Incorrect preview count");
    assert(report.started.length===12 && new Set(report.started).size===12,"Duplicate or omitted source");
    assert(report.peak===4 && report.docs>1,"HTTP budget or translation overlap failed");
    assert(report.outputs.every(n=>n===2),"Missing attachments");
    const meter=Zotero.BilingualPDFSettings.usage.snapshot();
    report.meter=meter.total;
    assert(meter.active.length===0 && meter.recent.length===12 && new Set(meter.recent.map(r=>r.id)).size===12 &&
      meter.recent.every(r=>r.requests>0 && !r.pending) && meter.total.requests===report.requests &&
      meter.recent.reduce((s,r)=>s+r.requests,0)===meter.total.requests, "Overlapping jobs lost requests");
    report.ok=true;
  }
  run().catch(e=>{report.error=String(e);report.stack=String(e?.stack).slice(0,380);})
    .finally(async()=>{await save("result");Services.startup.quit(Ci.nsIAppStartup.eForceQuit);});
}
