"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path"), vm=require("node:vm");

function runtime(os="WINNT", abi="x86_64-msvc", env={}, system={}) {
  const prefs={}, scripts=[], files=new Map(), context=vm.createContext({
    TextEncoder, URL, Cc:{
      "@mozilla.org/process/environment;1":{getService:()=>({get:k=>env[k]||""})}
    },Ci:{},Services:{appinfo:{OS:os,XPCOMABI:abi},sysinfo:{getProperty:k=>system[k]}},
    IOUtils:{exists:async p=>files.has(p),stat:async p=>({size:files.get(p)?.length}),readUTF8:async p=>files.get(p)},
    Zotero:{Prefs:{get:k=>prefs[k],set:(k,v)=>prefs[k]=v,clear:k=>delete prefs[k]},
            getMainWindow:()=>({URL,document:{createElementNS:()=>({
              getContext:()=>({fillRect(){},fillText(){}}),toDataURL:()=>"data:image/jpeg;base64,T0s="})}})}
  });
  function include(...names) {
    for (const name of names) {
      const code=fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8");
      vm.runInContext(code,context,{filename:name});
      scripts.push(name);
    }
  }
  include("platform");
  const P=context.FulltextPlatform;
  function install(file,engine="onnx",platform=P.current().id) {
    files.set(file,"");
    const {command,metadata}=P.location(file);
    files.set(command,"");
    files.set(metadata,JSON.stringify({platform,engine,schema:1,version:"2.8.0"}));
    return {command,metadata};
  }
  return {context,include,P,prefs,files,install};
}

const winFile="D:\\应用 2.8\\组件\\structure\\SFB-Structure.py";
const macFile="/Volumes/科技 文献/离线/structure/SFB-Structure.py";

test("Native architecture is independent from AMD/Intel branding and Zotero emulation",()=>{
  for(const [os,abi,env,sys,id] of [
    ["WINNT","x86_64-msvc",{PROCESSOR_ARCHITECTURE:"AMD64"},{},"windows-x64"],
    ["WINNT","aarch64-msvc",{PROCESSOR_ARCHITECTURE:"ARM64"},{},"windows-arm64"],
    ["WINNT","x86_64-msvc",{PROCESSOR_ARCHITEW6432:"ARM64"},{},"windows-arm64"],
    ["Darwin","aarch64-gcc3",{},{},"macos-arm64"],
    ["Darwin","x86_64-gcc3",{},{rosettaStatus:true},"macos-arm64"],
    ["Darwin","x86_64-gcc3",{},{},"macos-x64"],
    ["Linux","x86_64-gcc3",{},{},"other-x64"]
  ]) assert.equal(runtime(os,abi,env,sys).P.current().id,id);
  assert.equal(runtime().P.singleWorker(),false);
  assert.ok(runtime("WINNT","x86_64",{}, {memsize:8*1024**3}).P.singleWorker());
  assert.ok(runtime("WINNT","arm64",{}, {memsize:32*1024**3}).P.singleWorker());
  assert.ok(runtime("Darwin","x86_64").P.singleWorker());
});

test("Windows x64 emulation with masked environment uses the OS registry architecture",()=>{
  const {context:c,P}=runtime();
  c.Ci.nsIWindowsRegKey={ROOT_KEY_LOCAL_MACHINE:2};
  c.ChromeUtils={importESModule:()=>({WindowsRegistry:{readRegKey:(root,where,name)=>{
    assert.equal(root,2);assert.match(where,/Session Manager/);
    assert.equal(name,"PROCESSOR_ARCHITECTURE");return "ARM64";
  }}})};
  assert.equal(P.current().id,"windows-arm64");
  assert.equal(P.current().process,"x64");
});
test("Processors lacking the required SIMD features stay on built-in OCR",async()=>{
  const {P,install}=runtime("WINNT","x86_64",{}, {hasSSE4_2:false});
  install(winFile);
  await assert.rejects(P.resolve(winFile),/SSE4/);
});

test("Native script picker accepts Unicode and spaces but rejects traversal, shares and alternate streams",()=>{
  const {P}=runtime(), mac=runtime("Darwin","arm64").P;
  assert.equal(P.location(winFile).command,"D:\\应用 2.8\\组件\\structure\\python\\python.exe");
  assert.equal(mac.location(macFile).command,"/Volumes/科技 文献/离线/structure/python/bin/python3.12");
  for(const bad of [macFile,"\\\\nas\\s\\SFB-Structure.py","D:\\a\\..\\SFB-Structure.py","D:\\COM1\\SFB-Structure.py",
    winFile+":other",winFile+"\n","D:\\A.\\SFB-Structure.py","D:\\\\SFB-Structure.py","D:\\x\\different.py"]) {
    assert.equal(P.location(bad),undefined,bad);
  }
  for(const bad of [winFile,"//server/path/SFB-Structure.py","/tmp/../SFB-Structure.py","/tmp/cmd.sh",macFile+"\0"])
    assert.equal(mac.location(bad),undefined,bad);
});

test("Resolution verifies OS, architecture, engine descriptor and local Python before any launch",async()=>{
  for(const [os,abi,file,engine,legacy]of [
    ["WINNT","x86_64",winFile,"onnx",false], ["WINNT","x86_64",winFile,"paddle",true],
    ["WINNT","aarch64",winFile,"onnx",false], ["Darwin","arm64",macFile,"onnx",false],
    ["Darwin","arm64",macFile,"paddle",true], ["Darwin","x86_64",macFile,"onnx",false]
  ]){
    const {P,files,install}=runtime(os,abi);
    const {metadata,command}=install(file,engine);
    assert.equal((await P.resolve(file)).legacy,legacy);
    assert.match((await P.resolve(file)).name,/CPU/);
    files.delete(command);
    await assert.rejects(P.resolve(file),/Python/);
    files.set(command,"");
    const info=JSON.parse(files.get(metadata));
    files.set(metadata,JSON.stringify({...info,device:"CPU"}));
    assert.equal((await P.resolve(file)).legacy,legacy);
    for(const bad of [{platform:[info.platform]},{engine:[engine]},{version:[info.version]},{device:"GPU"}]){
      files.set(metadata,JSON.stringify({...info,...bad}));
      await assert.rejects(P.resolve(file),/损坏/);
    }
    files.set(metadata,"{");
    await assert.rejects(P.resolve(file),/损坏/);
    files.set(metadata," ".repeat(1200));
    await assert.rejects(P.resolve(file),/损坏/);
    install(file,engine,os==="Darwin"?"windows-x64":"macos-arm64");
    await assert.rejects(P.resolve(file),/改选/);
    files.delete(metadata);
    if(os==="WINNT" && abi==="x86_64") assert.ok((await P.resolve(file)).legacy);
    else await assert.rejects(P.resolve(file));
  }
});

test("Reader flow repairs vertical superscript stacks without merging columns, rotated or legacy text",()=>{
  const {context:c,include}=runtime();
  include("science","math-document","scientific-spans","paragraphs","line-breaker","vision","fonts","inline-math","text","reading","layout");
  const flow=c.PDFLayout._test.normalizeReaderFlow;
  const glyph=(v,x,y,opts={})=>({c:v,fontName:"Scientific",fontSize:6,baseline:y,rotation:0,
    rect:[x,y-1,x+3,y+5],sub:false,sup:false,...opts});
  const stack=[glyph("G",14,20,{fontSize:9}),glyph("0",17,23,{lineBreakAfter:true,paragraphBreakAfter:true}),
    glyph("M",17,17.6,{lineBreakAfter:true}),glyph("x",2,12,{lineBreakAfter:true})];
  const legacy=stack.map(({sup,sub,...v})=>v);
  assert.ok(flow(legacy)[1].lineBreakAfter);
  const next=flow(stack);
  assert.ok(!next[1].lineBreakAfter && !next[1].paragraphBreakAfter && next[2].lineBreakAfter);
  for(const [x,rotation] of [[130,0],[2,0],[17,90]]) {
    const marked=flow([glyph("0",17,23,{lineBreakAfter:true}),glyph("M",x,17.6,{rotation})]);
    assert.equal(marked[0].lineBreakAfter,true);
  }
  const row=x=>glyph("W",x,8,{lineBreakAfter:true});
  const lines=flow([row(20),row(33),row(20)]);
  assert.equal(lines[0].paragraphBreakAfter,true);
});

test("Mac type families handle localized names, fallbacks, Latin and strong faces",()=>{
  const {context:c,include}=runtime(); include("fonts");
  const f=c.FulltextFonts;
  const catalog=f.catalog(["宋体-简","苹方-简","Times","Helvetica"]);
  assert.equal(catalog.resolve("SimSun",true),"Songti SC");
  assert.equal(catalog.resolve("Microsoft YaHei",true),"PingFang SC");
  assert.equal(catalog.resolve("Times New Roman",false),"Times");
  assert.match(f.style("Songti SC","Helvetica Neue"),/--sfb-strong:"Songti SC"/);
  assert.doesNotMatch(f.style("bad;url(test)","malformed"),/url\(/);
});

test("Async credential storage serializes concurrent changes and never reuses a key on a different origin",async()=>{
  const {context:c,include}=runtime();
  let stored;
  c.Services.logins={
    async searchLoginsAsync(o){
      assert.ok(o.origin && o.httpRealm);
      return [{origin:o.origin,httpRealm:"other",username:"openai",password:"invalid"},...(stored?[stored]:[])];
    },
    async addLoginAsync(row){assert.equal(stored,undefined); stored=row;},
    async modifyLoginAsync(old,row){assert.equal(old,stored);stored=row;},
    async removeLoginAsync(old){assert.equal(old,stored);stored=undefined;}
  };
  c.Cc["@mozilla.org/login-manager/loginInfo;1"]={createInstance:()=>({
    init(origin,_,httpRealm,username,password){Object.assign(this,{origin,httpRealm,username,password});}
  })};
  include("vision","providers");
  const ui=c.FulltextProviders.ui;
  const fields={url:"https://example.org/v1",key:"dummy",from:"auto",to:"zh-CN",model:"sample",region:""};
  const one=ui.save("openai",fields);
  const two=ui.save("openai",{...fields,key:"",model:"second"});
  fields.key="edited";
  await Promise.all([one,two]);
  assert.equal(JSON.parse(stored.password).key,"dummy");
  const view=await ui.preview("openai");
  assert.equal(view.modelValue,"second");
  assert.equal(view.hasKey,true);
  assert.ok(!JSON.stringify(view).includes("dummy"));
  await assert.rejects(ui.save("openai",{...fields,key:"",url:"https://different.example/v1"}),/主机/);
  await ui.forget("openai");
  assert.equal((await ui.preview("openai")).hasKey,false);
});

function simulatedDriver(engine="paddle") {
  const {context:c,include,install,prefs,files}=runtime();
  const {command}=install(winFile,engine);
  Object.assign(prefs,{"bilingualPDF.structureWorker":winFile,"bilingualPDF.useStructure":true,
    "bilingualPDF.layoutDevice":"AUTO","bilingualPDF.ocrCache":false});
  const starts=[],ended=[],writes=[];
  const state={formula:"CPU",failCPU:false,malformed:false,cancel:false};
  c.FulltextScheduler={
    bounded:async work=>work(()=>{}),
    inference:async(check,work)=>{check();return work(0);}
  };
  c.FulltextOCR={raster:async page=>"data:image/jpeg;base64,"+page.sample};
  c.FulltextAI={needsStructure:()=>true, equationBoxes:()=>[],regions:x=>x,attachStructure(){}};
  c.ChromeUtils={importESModule:()=>({Subprocess:{call:async opts=>{
    assert.equal(opts.command,command);
    assert.deepEqual(Array.from(opts.arguments).slice(0,4),["-I","-B","-u",winFile]);
    const d=opts.arguments[4];
    state.args=Array.from(opts.arguments);
    starts.push(d);
    return {
      kill:async()=>{ended.push(d);},
      stderr:{readString:async()=>""},
      stdin:{write:async data=>{writes.push(data);}},
      stdout:{
        readUint32:async()=>{if(state.failCPU)throw Error("driver exited");return state.read?.()??250;},
        readJSON:async()=>({regions:[{}],engine,device:"CPU",...state.report,
          structure:{devices:{det:"CPU",rec:"CPU",formula:state.formula},rows:[[[.1,.1,.2,.2],.95,"magnetic"]],
            formulas:state.malformed?[]:[[[.2,.4,.8,.6],"P=a+b"]]}})
      }
    };
  }}})};
  include("ai-service");
  const job=()=>({ocr:{mode:"hybrid",dpi:300},check(){if(state.cancel)throw Error("cancel");},report(){}});
  return {api:c.FulltextAIService,context:c,starts,ended,writes,state,job,prefs,files};
}

test("Folder picker recognizes each of the four actual archive layouts including nested extraction",async()=>{
  for(const [os,abi,id] of [["WINNT","x86_64","windows-x64"],["WINNT","aarch64","windows-arm64"],
      ["Darwin","arm64","macos-arm64"],["Darwin","x86_64","macos-x64"]]) {
    const {P,install,files}=runtime(os,abi);
    const win=os==="WINNT", sep=win?"\\":"/", stem="zotero-bilingual-pdf-onnx-"+id+"-2.8.0";
    const top=win?"D:\\插件 3\\"+stem:"/Users/Test Kit/"+stem;
    assert.equal(P.archive(),stem+(win?".zip":".tar.gz"));
    const base=top+sep+"ZBPDF-"+id+"-2.8.0", folder=base+sep+"structure";
    const script=folder+sep+"SFB-Structure.py";
    const {metadata,command}=install(script);
    for(const location of [top,base,base+sep,folder]) assert.equal(await P.findKit(location),script);
    files.delete(command);
    await assert.rejects(P.findKit(top),/Python/);
    files.delete(metadata);
    await assert.rejects(P.findKit(folder),/平台信息/);
    install(script,"onnx",win?"macos-arm64":"windows-x64");
    await assert.rejects(P.findKit(folder),/改选/);
    install(script,"onnx",id);
    await assert.rejects(P.findKit(top+sep+"unrelated"),/未找到/);
    await assert.rejects(P.findKit(""),/未找到/);
  }
  const {P}=runtime("WINNT","x86_64",{},{hasSSE4_2:false});
  assert.equal(P.archive(),"");await assert.rejects(P.findKit("D:\\test"),/SSE4/);
});
test("Selecting a trusted kit commits only after the text and equation probe, never on cancellation or error",async()=>{
  const {api,context:c,state,prefs,starts}=simulatedDriver("onnx");
  const original="D:\\old\\structure\\SFB-Structure.py";
  prefs["bilingualPDF.structureWorker"]=original;
  const win={browsingContext:{},closed:false};
  const file={path:winFile.slice(0,winFile.lastIndexOf("\\structure"))};
  let confirm=1, mode;
  c.Ci.nsIFilePicker={modeGetFolder:2,modeOpen:1,returnOK:0};
  c.Cc["@mozilla.org/filepicker;1"]={createInstance:()=>({
    init(_ctx,_title,value){mode=value;},appendFilter(){},open(fn){fn(confirm);},file
  })};
  assert.equal(await api.ui.choose(win,true),undefined);
  assert.equal(starts.length,0);assert.equal(mode,2);
  confirm=0;state.malformed=true;
  await assert.rejects(api.ui.choose(win,true),/公式/);
  assert.equal(prefs["bilingualPDF.structureWorker"],original);
  state.malformed=false;
  const pending=api.ui.choose(win,true);
  await assert.rejects(api.ui.choose(win,true),/正在验证/);
  assert.match(await pending,/可用/);
  assert.equal(prefs["bilingualPDF.structureWorker"],winFile);
  prefs["bilingualPDF.structureWorker"]=original;
  file.path=winFile;
  win.closed=true;
  await api.ui.choose(win);
  assert.equal(mode,1);assert.equal(prefs["bilingualPDF.structureWorker"],original);
  win.closed=false;await api.ui.choose(win);
  assert.equal(prefs["bilingualPDF.structureWorker"],winFile);
  api.close();
});

test("Obsolete accelerator preferences never change execution or start a second driver process",async()=>{
  for(const engine of ["paddle","onnx"]){
    const {api,state,starts,job,prefs,ended}=simulatedDriver(engine);
    const view=await api.ui.describe();
    assert.equal(view.engine,engine); assert.ok(view.name.includes("CPU"));
    assert.equal(view.legacy,engine==="paddle");
    for (const value of ["AUTO","GPU.1","NPU","COREML","untrusted text"]) {
      prefs["bilingualPDF.layoutDevice"]=value;
      prefs["bilingualPDF.layoutAdapter"]="GPU.1/"+"b".repeat(24);
      assert.match(await api.ui.testStructure(),/CPU.*可用/);
      assert.deepEqual(state.args.slice(4),["CPU"]);
    }
    const a=job(),b=job(),first=api.open(a),second=api.open(b);
    await first.inspect({sample:"AA==",width:100,height:100},1,1);
    first.close();
    await second.inspect({sample:"BB==",width:100,height:100},1,1);
    assert.equal(a.ocr.ai.device,"CPU");assert.equal(b.ocr.ai.device,"CPU");
    assert.equal(starts.length,6);assert.ok(starts.every(name=>name==="CPU"));
    second.close();second.close();
    assert.equal(starts.length,ended.length);
    api.close();
  }
});
test("Only active CPU stages are accepted, including old workers with empty OCR stages",async()=>{
  const {api,state}=simulatedDriver();
  state.report={device:"CPU.0"};
  state.formula="";
  assert.match(await api.ui.testStructure(),/可用/);
  state.report={device:"GPU.0"};await assert.rejects(api.ui.testStructure(),/响应无效/);
  state.report={device:"CPU"};state.formula="COREML";
  await assert.rejects(api.ui.testStructure(),/响应无效/);
  state.formula="CPU";state.malformed=true;
  await assert.rejects(api.ui.testStructure(),/公式/);
  state.malformed=false;state.report={regions:[]};
  await assert.rejects(api.ui.testStructure(),/不完整/);
  api.close();
});
// Fire the actual scheduler's deadline while the private CPU pipe is
// reading. A late answer from that worker must never reach another page.
function localDeadlines(count, cancel=false) {
  const sim=simulatedDriver("onnx"), c=sim.context;
  const saved=c.ChromeUtils.importESModule;
  let expire;
  c.ChromeUtils.importESModule=uri=>uri.endsWith("/Timer.sys.mjs")?{
    setTimeout(fn,ms){ if(ms>300)expire=fn; return fn; },
    clearTimeout(){}
  }:saved(uri);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src/scheduler.js"),"utf8"),c);
  sim.state.read=()=>{
    if(count--<=0)return 250;
    sim.state.cancel=cancel;
    expire();
    return 250;
  };
  return sim;
}
test("a stalled CPU worker is replaced once and the next frame keeps local analysis",async()=>{
  const {api,starts,ended,writes,job}=localDeadlines(1);
  const j=job(),reader=api.open(j);
  await reader.inspect({sample:"AA==",width:120,height:160},1,2);
  await reader.inspect({sample:"BB==",width:120,height:160},2,2);
  assert.equal(j.ocr.ai.pages,2);
  assert.equal(j.ocr.ai.failed.length,0);
  assert.equal(starts.length,2);
  assert.equal(ended.length,1);
  assert.equal(writes.length,3);
  assert.equal(writes[0],writes[1]);
  assert.notEqual(writes[0],writes[2]);
  reader.close();api.close();
  assert.equal(ended.length,starts.length);
});
test("persistent local timeouts stay bounded, cancellation and self-tests do not retry",async()=>{
  for(const kind of ["timeout","cancel","probe"]){
    const {api,starts,ended,job}=localDeadlines(5,kind==="cancel");
    if(kind==="probe")await assert.rejects(api.ui.testStructure(),e=>e.code==="DEADLINE_EXCEEDED");
    else {
      const j=job(),reader=api.open(j);
      const inspect=()=>reader.inspect({sample:"CC==",width:120,height:160},1,2);
      if(kind==="cancel")await assert.rejects(inspect(),/cancel/);
      else {
        await inspect();
        assert.equal(j.ocr.ai.failed.length,1);
        assert.equal(j.ocr.ai.pages,0);
      }
      reader.close();
    }
    api.close();
    assert.equal(starts.length,kind==="timeout"?2:1);
    assert.equal(ended.length,starts.length);
  }
});
test("CPU-only failures and invalid paths do not start unbounded retries or lose fallback warnings", async()=>{
  const {state,api,prefs,job,starts,files}=simulatedDriver();
  prefs["bilingualPDF.layoutDevice"]="CPU";state.failCPU=true;
  const j=job(), reader=api.open(j);
  for(const n of [1,2])await reader.inspect({sample:"AA==",width:1,height:1},n,2);
  assert.deepEqual(starts,["CPU"]);assert.equal(j.ocr.ai.failed.length,1);
  files.delete(winFile);reader.close();
  await assert.rejects(api.ui.testStructure(),/选择/);
  assert.deepEqual(starts,["CPU"]);
  const second=job(), active=api.open(second);state.cancel=true;
  await assert.rejects(active.inspect({sample:"AA==",width:1,height:1},1,1),/cancel/);
  active.close();api.close();
});
