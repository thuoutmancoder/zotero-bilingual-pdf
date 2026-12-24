/* Isolated profile only. Real, bundled OCR; local fixed answers instead of translating online. */
function install(){}
function uninstall(){}
function shutdown(){}
function startup(){
 const root=Zotero.Prefs.get("fulltextFixture.root"), file=n=>PathUtils.join(root,n);
 if(!root||Zotero.DataDirectory.dir!==file("data"))return;
 const report={ok:false,runs:[],errors:[]};
 const save=n=>IOUtils.writeUTF8(file(n+".json"),JSON.stringify(report));
 const check=(flag,reason)=>{if(!flag)throw Error(reason)};
 const wait=ms=>Zotero.Promise.delay(ms);
 async function run(){
  await Zotero.uiReadyPromise;
    // Prepare items only after Zotero has loaded its initial item cache.
    // Importing while loadAll() owns the cache can strand the fixture.
    await Zotero.initializationPromise;
    await Zotero.Libraries.userLibrary.waitForDataLoad("item");
  const menu=()=>Zotero.MenuManager._menuManager.getCustomMenuOptions("main/library/item")
      .find(option=>option.pluginID==="zotero-bilingual-pdf@local.zotero");
  for(let i=0;i<200&&(!menu()||!Zotero.BilingualPDFSettings);i++)await wait(100);
  const translate=menu()?.menus?.[0]?.onCommand;
  check(translate,"menu unavailable");
  const prev=Zotero.logError;
  Zotero.logError=function(e,...args){report.errors.push(String(e).slice(0,120));return prev.call(this,e,...args)};
  const set=(k,v)=>Zotero.Prefs.set("bilingualPDF."+k,v);
  set("saveDual",true);set("openDual",false);set("saveSpread",true);set("openSpread",false);
  const item=await Zotero.Attachments.importFromFile({file:file("scan.pdf"),contentType:"application/pdf"});
  report.selfTest=await Zotero.BilingualPDFOCR.test();
  const structure=Zotero.Prefs.get("bilingualPDF.useStructure");
  if(structure) report.structureTest=await Zotero.BilingualPDFOCR.testStructure();
  await save("stage");
  const texts=[
    [/Magnetic properties of composite/i,"复合材料的磁学性质"],
    [/measured signal/i,"测得的信号比参考值高 210 dB。"],
    [/temperature of the sample/i,"冷却后记录样品的温度。"],
    [/Microwave absorption in/i,"磁性材料中的微波吸收"],
    [/Effect of particle/i,"颗粒形状对铁基复合材料实测性能的影响"],
    [/Sample preparation/i,"样品制备"],
    [/Iron particles/i,"将铁颗粒与聚合物基体混合制备试样。"],
    [/samples were pressed/i,"将试样压制成环，在测试前置于室温下。"],
    [/average particle/i,"采用扫描电子显微镜测量颗粒的平均尺寸。"],
    [/images show/i,"图像表明颗粒在基体中均匀分布。"],
    [/Magnetic measurements/i,"磁性测量"],
    [/relative permeability/i,"在较宽的频率范围内测量相对磁导率。"],
    [/magnetic response/i,"磁响应随颗粒的形状和尺寸而变化。"],
    [/reflection loss/i,"样品厚度达到最佳值时，反射损耗达到 "],
    [/These results/i,"结果表明，颗粒形状会影响微波吸收。"],
    [/Figure 1/i,"图 1　样品的颗粒尺寸分布。"]
  ];
  for(const mode of ["hybrid","hybrid","native","full"]) {
    const rec={mode,requests:[]};report.runs.push(rec);
    set("recognitionMode",mode);
    await offlineEndpoint(async text=>{
      rec.requests.push(text);
      const marks=(text.match(/⟦ZFM\d+⟧/g)||[]).join(" ");
      const main=texts.filter(([reg])=>reg.test(text)).map(([reg,zh])=>zh+(reg.source==="reflection loss"?marks+"。":"")).join("");
      return {status:"success",result:main||"测量结果。"+marks};
    });
    await save("stage");
    const res=await translate(null,{items:[item]});
    check(res,"no result");
    Object.assign(rec,{ocr:res.ocr,images:res.imagePages,notes:res.supplements});
    for(const out of res.saved)await IOUtils.copy(await out.attachment.getFilePathAsync(),file(report.runs.length+out.key+".pdf"));
    await save("stage");
  }
  const [a,b,n,f]=report.runs;
  check(a.ocr.added>0 && !a.images && !a.notes && a.ocr.failed.length===0,"scan not translated");
  check(a.requests.some(t=>/Iron particles/.test(t)) && a.requests.some(t=>/relative permeability/.test(t)),"missing scan columns");
  check(a.requests.some(t=>/Iron particles.*polymer matrix/.test(t)), "broken paragraph");
  check(a.requests.every(t=>!/Iron particles.*relative permeability/.test(t)),"columns mixed");
  check(a.requests.some(t=>/210 dB/.test(t)),"genuine positive dB changed");
  check(b.ocr.hits>=1 && !b.ocr.failed.length,"cache miss");
  check(n.images===1 && n.ocr.pages===0,"native mode");
  check(f.ocr.pages===2 && f.ocr.added>0 && !f.ocr.failed.length,"full OCR");
  if(structure){
    check(a.ocr.ai.ppPages===2 && a.ocr.ai.ppRows>6 && !a.ocr.ai.failed.length,"Local structure worker not available");
    check(b.ocr.hits>=2 && !n.ocr.ai && f.ocr.ai.ppPages===2,"Local modes or cache");
    check(/PP-StructureV3|ONNX CPU/.test(report.structureTest),"Local structure self-test");
  }
  if (structure) {
    check(a.ocr.ai.pages===2 && a.ocr.ai.paragraphs && a.ocr.ai.matched>4,"no local layout evidence used");
    check(a.ocr.ai.device==="CPU", "missing device report");
  }
  report.ok=true;
 }
 run().catch(e=>{report.error=String(e);report.stack=String(e?.stack).slice(0,360)})
 .finally(async()=>{await save("result");Services.startup.quit(Ci.nsIAppStartup.eForceQuit)});
}
