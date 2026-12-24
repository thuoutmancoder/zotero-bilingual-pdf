/* Offline Zotero integration fixture. Installed only by tests/prepare.py --queue. */
function install() {}
function uninstall() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}
function shutdown() {}
function startup(){
  const root=Zotero.Prefs.get("fulltextFixture.root");
  if (!root || PathUtils.join(root,"data")!==Zotero.DataDirectory.dir) return;
  const path=name=>PathUtils.join(root,name),wait=ms=>Zotero.Promise.delay(ms);
  const id="zotero-bilingual-pdf@local.zotero";
  const report={ok:false,completed:0,calls:0,peak:0,docs:0,initial:0,stages:[]};
  const trace=async step=>{ report.stages.push(step); await IOUtils.writeUTF8(path("stage.json"),JSON.stringify(report)); };
  const set=(k,v)=>Zotero.Prefs.set("bilingualPDF."+k,v);
  const assert=(ok,why)=>{if(!ok)throw Error(why);};
  async function run(){
    await Zotero.uiReadyPromise;
    // Prepare items only after Zotero has loaded its initial item cache.
    // Importing while loadAll() owns the cache can strand the fixture.
    await Zotero.initializationPromise;
    await Zotero.Libraries.userLibrary.waitForDataLoad("item");
    const menu=()=>Zotero.Reader._registeredListeners.find(e=>e.type==="createViewContextMenu"&&e.pluginID===id);
    for(let i=0;i<200&&(!menu()||!Zotero.BilingualPDFSettings);i++)await wait(100);
    const ui=Zotero.BilingualPDFSettings;
    assert(ui && menu(),"Missing independent provider or reader menu");
    const logError=Zotero.logError;
    report.failures=[];
    Zotero.logError=function(e,...args){
      if(/zotero-bilingual-pdf|PDF|reader/i.test(String(e?.stack)+" "+String(e))&&report.failures.length<10)
        report.failures.push([String(e).slice(0,130),String(e?.stack).split("\n").slice(0,3).map(s=>s.replace(/@.+xpi!\//,"@").slice(0,112))]);
      return logError.call(this,e,...args);
    };
    await trace("loaded");
    set("maxConcurrentRequests",100);set("maxConcurrentPages",10);
    set("saveDual",true);set("openDual",false);set("saveSpread",false);set("openComparison",false);
    set("requestLimit",3);set("requestTimeout",5);
    const items=[],commands=[];
    for(let i=0;i<6;i++){
      const parent=new Zotero.Item("journalArticle");parent.setField("title","Synthetic "+i);await parent.saveTx();
      const item=await Zotero.Attachments.importFromFile({file:path("source.pdf"),parentItemID:parent.id,contentType:"application/pdf"});
      items.push(item);
      const reader=await Zotero.Reader.open(item.id);
      await reader._initPromise;
      menu().handler({reader,append:e=>{if(e.label.startsWith("全文翻译 PDF"))commands.push(e.onCommand);}});
    }
    assert(commands.length===items.length,"Missing reader command");
    const active=new Map();
    const viewers=new Map();
    const preview=Zotero.Reader.openPreview.bind(Zotero.Reader);
    Zotero.Reader.openPreview=async (id,browser)=>{
      const result=await preview(id,browser);
      if(browser.hasAttribute("data-sfb-preview"))viewers.set(browser,id);
      return result;
    };
    let n=0,stall=true,induced=false;
    const mock=async(text,o)=>{
      report.calls++;
      // A short fragment intentionally has no document title in the API
      // prompt. Attribute it to its live private preview, not item zero.
      const ids=[...viewers].filter(([browser])=>browser.isConnected).map(([,id])=>id);
      if(ids.length!==1)report.invalidPreviews=ids;
      const key=ids[0];
      if(o.title && key!==items[Number(o.title.split(" ").at(-1))]?.id)report.misrouted=true;
      if(stall){
        stall=false;
        report.timeoutInjected=true;
        return new Promise(()=>{});
      }
      n++;
      active.set(key,(active.get(key)||0)+1);
      report.peak=Math.max(report.peak,n);
      report.docs=Math.max(report.docs,active.size);
      if(!induced){
        induced=true;
        const reader=Zotero.Reader._readers.find(r=>r.itemID===key);
        if(reader) { reader.close(); report.closed=true; }
      }
      await wait(450);
      n--;
      active.set(key,active.get(key)-1);
      if(!active.get(key))active.delete(key);
      return {status:"success",result:"试样 FeSiCr 的磁性测量结果。"+(text.match(/⟦ZFM\d+⟧/g)||[]).join(" ")};
    };
    await offlineEndpoint(mock);
    await trace("start");
    const start=Date.now();
    const promises=commands.map(async cmd=>{
      const result=await cmd();
      if(result?.saved?.length)report.completed++;
      return [result?.originalPages,result?.supplements];
    });
    report.results=await Promise.all(promises);
    report.elapsed=Date.now()-start;
    await trace("done");
    assert(!report.invalidPreviews&&!report.misrouted&&report.peak<=3&&report.docs===1&&report.completed===6,"Concurrency or recovery failed");
    assert(report.results.every(([pages,extra])=>pages===2&&extra===0),"Reader restoration failed");
    assert(report.elapsed>=5000&&report.timeoutInjected,"Missing timeout trial");
    const meter=ui.usage.snapshot();
    report.meter=meter.total;report.retries=meter.categories.retry.requests;
    assert(meter.recent.length===6 && !meter.active.length && meter.total.requests===report.calls &&
      meter.total.pending===0 && meter.total.failed===1 && report.retries===1,
      "The injected timeout must count as one failure and one retry");
    report.ok=true;
  }
  run().catch(e=>{report.error=String(e).slice(0,180);report.stack=String(e.stack).slice(0,320);})
    .finally(async()=>{await IOUtils.writeUTF8(path("result.json"),JSON.stringify(report));Services.startup.quit(Ci.nsIAppStartup.eForceQuit);});
}
