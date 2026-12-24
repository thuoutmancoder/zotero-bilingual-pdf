"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "../src", name), "utf8");
const run = (context, name) => vm.runInContext(read(name + ".js"),context,{filename:name+".js"});
const addon = JSON.parse(read("manifest.json")).applications.zotero;

test("only the published ID, built-in providers and owned preference branch are registered",()=>{
  assert.equal(addon.id,"zotero-bilingual-pdf@local.zotero");
  assert.match(addon.update_url,/^https:\/\//);
  const pane=read("preferences.xhtml"), prefs=new Map();
  vm.runInNewContext(read("prefs.js"),{pref(k,v){
    assert.match(k,/^extensions\.zotero\.bilingualPDF\.[A-Za-z]+$/);
    assert.ok(!prefs.has(k)); prefs.set(k,v);
  }});
  const controls=[...pane.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(controls).size,controls.length);
  for(const [,k] of pane.matchAll(/\bpreference="([^"]+)"/g)) assert.ok(prefs.has(k), k);
  for(const [,id] of pane.matchAll(/\bcontrol="([^"]+)"/g)) assert.ok(controls.includes(id),id);
  assert.equal(prefs.size,36);
  assert.ok(!prefs.has("extensions.zotero.bilingualPDF.layoutDevice"));
  assert.ok(!prefs.has("extensions.zotero.bilingualPDF.layoutAdapter"));
  assert.equal(prefs.get("extensions.zotero.bilingualPDF.allowFormulaUpload"),false);
  assert.equal(prefs.get("extensions.zotero.bilingualPDF.useStructure"),false);
  assert.deepEqual([...pane.matchAll(/<html:h2 [^>]*>([^<]+)/g)].map(m=>m[1]),
      ["内置翻译服务","原版面与公式","译文校订","PDF 识别","译文字体","默认生成文件","翻译并发"]);
});

test("startup requires no plugin manager, separate service, key, models or active reader",()=>{
  const calls=[], resource={setSubstitution:(id,value)=>calls.push([id,value])};
  const pane={register:p=>{assert.equal(p.pluginID,addon.id);calls.push(["pane",p.label]);}};
  const reader={registerEventListener:(ev,fn,id)=>{assert.equal(id,addon.id);calls.push([ev,"start"]);},
      unregisterEventListener:ev=>calls.push([ev,"stop"])};
  const menu={registerMenu(m){assert.equal(m.pluginID,addon.id);calls.push(["menu",m.menus.length]);return "menu";},
    unregisterMenu(id){assert.equal(id,"menu");calls.push(["menu","stop"]);}};
  const host = {Reader:reader,PreferencePanes:pane,MenuManager:menu,Prefs:{get(){throw Error("premature preference read");}}};
  const allowed = new Set([...Object.keys(host),"BilingualPDFOCR","BilingualPDFSettings","BilingualPDFEditorial"]);
  const ctx = vm.createContext({
    APP_SHUTDOWN:42, TextEncoder, URL, Ci:{nsIResProtocolHandler:{}},
    Zotero:new Proxy(host,{get(o,k){assert.ok(allowed.has(k), String(k));return o[k];}}),
    ChromeUtils:{importESModule(name){
      assert.match(name,/^resource:\/\/gre\/modules\/(?:Console|Timer)\.sys\.mjs$/);
      return {ConsoleAPI:class {},setTimeout,clearTimeout};
    }},
    Services:{
      scriptloader:{loadSubScript(uri){assert.match(uri,/^fixture\/[a-z-]+\.js$/);run(ctx,uri.slice(8,-3));}},
      io:{getProtocolHandler(){return {QueryInterface:()=>resource};},newURI:u=>u},
      prefs:{getDefaultBranch:()=>({getIntPref:()=>6}),prefIsLocked:()=>false}
    }
  });
  run(ctx,"bootstrap");
  ctx.startup({rootURI:"fixture/"});
  host.Prefs.get=k=>{assert.ok(["bilingualPDF.provider","bilingualPDF.requestLimit"].includes(k));return k.endsWith(".provider")?"unconfigured":10;};
  assert.equal(host.BilingualPDFSettings.options().providers.length,7);
  assert.deepEqual(Object.keys(host.BilingualPDFOCR).sort(),["choose","clear","describe","test","testStructure"]);
  assert.equal(calls.filter(([n])=>n==="menu").length,1);
  assert.throws(()=>ctx.startup({rootURI:"fixture/"}),/已在运行/);
  ctx.shutdown({},0);
  for(const f of ["BilingualPDFSettings","BilingualPDFOCR","BilingualPDFEditorial"]) assert.ok(!(f in host));
  assert.ok(calls.some(([n,v])=>n==="bilingualpdf-ocr" && v===null));
  assert.deepEqual(calls.filter(([,v])=>v==="stop").map(([n])=>n),["createViewContextMenu","renderToolbar","menu"]);
});

function localContext(config,exists=true) {
  const called=[],frames=[],models=[],reads=[],closed=[];
  const monitor=()=>{throw new Error("OCR made a network request");};
  const context=vm.createContext({
    TextEncoder,fetch:monitor,XMLHttpRequest:monitor,
    Services:{appinfo:{OS:"WINNT",XPCOMABI:"x86_64-msvc"}},IOUtils:{exists:async p=>exists && !p.endsWith("platform.json")},
    Zotero:{Prefs:{get(k){assert.ok(k.startsWith("bilingualPDF."));const key=k.split(".")[1];reads.push(key);return config[key];}}},
    ChromeUtils:{importESModule(url){
      assert.match(url,/\/Subprocess\.sys\.mjs$/);
      return {Subprocess:{async call(options){
        called.push(options);
        return {
          kill:async()=>closed.push(1),stderr:{readString:async()=>""},
          stdin:{write:async text=>frames.push(text)},
          stdout:{readUint32:async()=>50,readJSON:async()=>({device:"CPU",regions:[],structure:{rows:[]}})}
        };
      }}};
    }},
    FulltextScheduler:{bounded:work=>work(()=>{}),inference:(check,work)=>work(0)},
    FulltextAI:{needsStructure:p=>p.parse,equationBoxes:()=>[],regions:()=>[],attachStructure:()=>models.push(1)},
    FulltextOCR:{raster:async()=>"data:image/jpeg;base64,dGVzdA=="}
  });
  run(context,"platform");
  run(context,"ai-service");
  return {svc:context.FulltextAIService,called,closed,models,frames,reads};
}
const job=mode=>({ocr:{mode,cache:false,dpi:300},check(){},report(){}});
const frame=parse=>({width:500,height:740,parse});

test("old settings cannot enable either a process or a local HTTP request",()=>{
  const cfg={useUnlimitedOCR:true,useLayout:true,layoutWorker:"C:\\Old\\SFB-Layout.exe",unlimitedPort:10000};
  const {svc,reads,called}=localContext(cfg);
  assert.equal(svc.open(job("hybrid")),undefined);
  cfg.useStructure=true;
  assert.equal(svc.open(job("native")),undefined);
  assert.deepEqual(reads,["useStructure"]);
  assert.equal(called.length,0);
});

test("local inference uses one private pipe for layout and full parsing; no helper server",async()=>{
  const path="D:\\PDF tools\\识别\\structure\\SFB-Structure.py";
  const {svc,called,closed,frames,models}=localContext({useStructure:true,structureWorker:path,layoutDevice:"NPU"});
  const j=job("hybrid"), proc=svc.open(j);
  await proc.inspect(frame(false),1,2);
  await proc.inspect(frame(true),2,2);
  proc.close();proc.close();svc.close();
  assert.equal(called.length,1);
  assert.equal(called[0].command,"D:\\PDF tools\\识别\\structure\\python\\python.exe");
  assert.deepEqual([...called[0].arguments],["-I","-B","-u",path,"CPU"]);
  assert.deepEqual(frames,["LdGVzdA==\n","S[]\tdGVzdA==\n"]);
  assert.equal(j.ocr.ai.device,"CPU");
  assert.equal(j.ocr.ai.pages,2);
  assert.equal(models.length,1);
  assert.equal(closed.length,1);
});

test("a missing or nonlocal component degrades once per job without launching an alternate",async()=>{
  for(const [name,exists] of [["D:\\papers\\SFB-Structure.py",false],["C:\\x\\..\\SFB-Structure.py",true],
      ["\\\\server\\docs\\SFB-Structure.py",true],["D:\\x\\unexpected.py",true]]) {
    const {svc,called}=localContext({useStructure:true,structureWorker:name},exists);
    const j=job("full"), proc=svc.open(j);
    await proc.inspect(frame(true),1,2);
    await proc.inspect(frame(true),2,2);
    proc.close();
    assert.equal(called.length,0);
    assert.equal(j.ocr.ai.failed.length,1);
    assert.match(j.ocr.ai.failed[0],/第 1 页/);
  }
});

test("working copies saved in previous versions never select a second translation route",()=>{
  const cfg={translationMode:"reflow",openDual:false,saveDual:true};
  const reads=[];
  const ctx=vm.createContext({Zotero:{Prefs:{get(k){const name=k.split(".")[1];reads.push(name);return cfg[name];}}}});
  for(const m of ["fonts","output"])run(ctx,m);
  const out=ctx.FulltextOutput.settings();
  assert.deepEqual([...out.formats].map(f=>f.key),["Dual"]);
  assert.ok(!("translationMode" in out));
  assert.ok(!reads.includes("translationMode"));
  cfg.saveDual=false;
  assert.throws(()=>ctx.FulltextOutput.settings(),/至少勾选/);
});

test("temporary HTTP defaults are always restored, including on a failed job",async()=>{
  const prefs=new Map(), branch={getIntPref:n=>prefs.get(n)??6,setIntPref:(n,v)=>prefs.set(n,v)};
  const context=vm.createContext({Zotero:{Prefs:{get(){}}},Services:{prefs:{getDefaultBranch:()=>branch,prefIsLocked:()=>false}},
    FulltextScheduler:{limit:()=>10},FulltextIntegrity:{}});
  run(context,"translation");
  const tr=context.FulltextTranslation;
  for(const failed of [false,true]){
    const task=tr.pages(5,{check(){},report(){}},async n=>{
      assert.deepEqual([...prefs.values()],[10,10]);
      if (failed && n===2) throw Error("processing interrupted");
      return n;
    },async()=>{});
    if (failed) await assert.rejects(task,/processing interrupted/);
    else await task;
    assert.deepEqual([...prefs.values()],[6,6]);
  }
  tr.close();
});
