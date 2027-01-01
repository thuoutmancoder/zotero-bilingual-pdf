"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test");
const vm=require("node:vm"),fs=require("node:fs"),path=require("node:path");
const read=n=>fs.readFileSync(path.join(__dirname,"../src",n+".js"),"utf8");
const jpeg="data:image/jpeg;base64,YQ==";
const png="data:image/png;base64,Yg==";
const ok=result=>({status:"success",result});
const page=()=>({width:600,height:800,page:{},win:{}});
const body=regions=>JSON.stringify({regions});
const sample=["formula",100,300,425,350,.94,"none"];
function env(){
  const requests=[],progress=[],pref={provider:"openai"};
  const key="test-only";
  const saved={url:"https://example.invalid/v1",model:"translation",key,region:"",from:"auto",to:"zh-CN"};
  const store={password:JSON.stringify(saved)};
  const ui={
    crypto:{getRandomValues(x){x.set([10,1,2,3,4,5]);return x;}},
    document:{createElementNS(){return {getContext(){return {fillRect(){},fillText(s){assert.equal(s,"012345");}};},
      toDataURL(type){assert.equal(type,"image/png");return png;}};}},
    URL,XMLHttpRequest:class{
      constructor(opts){assert.equal(opts.mozAnon,true);this.channel={QueryInterface:()=>this};}
      open(method,url){this.url=url;assert.equal(method,"POST");}
      setRequestHeader(){}
      send(data){
        assert.equal(this.redirectionLimit,0);const value=JSON.parse(data);
        requests.push({url:this.url,value});
        const text=Array.isArray(value.messages[0].content)?value.messages[0].content[0].text:value.messages[0].content;
        this.status=200;
        const content=text?.includes("six digits")?'{"code":"012345"}':body([sample]);
        this.response={choices:[{message:{content}}],message:{content}};
        this.onload({});
      }
    }
  };
  const ctx=vm.createContext({Intl,TextEncoder,URL,TextDecoder,
    Ci:{nsILoginInfo:{},nsIHttpChannel:{}},Cc:{"@mozilla.org/login-manager/loginInfo;1":{
      createInstance:()=>({init(_a,_b,_c,_d,password){this.password=password;}})
    }},
    Services:{logins:{searchLoginsAsync:async()=>[store],modifyLoginAsync(old,entry){old.password=entry.password;}}},
    Zotero:{getMainWindow:()=>ui,Prefs:{get:k=>pref[k.slice(13)],set:(k,v)=>{pref[k.slice(13)]=v;}}},
    FulltextOCR:{raster:async(l,rect,dpi,job,jpg)=>{
      assert.equal(jpg,true);assert.equal(rect,null);
      assert.ok(Math.max(l.width,l.height)*dpi/72<=1701);
      return jpeg;
    }},
    FulltextScheduler:{request:async(f,check)=>{check();return f();},timeout:()=>65000,bounded:async(f,ms,check)=>{
      assert.ok(ms<=60000);check();return f(()=>{});
    }}
  });
  for(const n of ["science","math-document","scientific-spans","fonts","inline-math","text","vision","providers"])
    vm.runInContext(read(n),ctx,{filename:n});
  const job={quality:{},check(){},report(s){progress.push(s);}};
  return {V:ctx.FulltextVision,P:ctx.FulltextProviders,T:ctx.FulltextText,ctx,ui,requests,job,progress,pref,store,saved};
}
test("an unconfigured image path performs no probe, thumbnail render, or background request",async()=>{
  const {V,P,requests,job}=env();
  const service=await P.connect(43);
  assert.equal(service.vision,null);
  assert.equal(V.open(service.vision,job,43),undefined);
  assert.equal(requests.length,0);assert.equal(job.quality.vision,undefined);
});
test("an explicit image profile uses one host and isolates the translation and vision models",async()=>{
  const {V,P,requests,job,saved}=env();
  const settings={...saved,detection:"vision",visionModel:"visual"};
  const prior=P.selection();
  await P.ui.save("openai",settings);
  assert.throws(()=>prior.check());
  const state=await P.ui.preview("openai");
  assert.equal(state.detection,"vision");assert.equal(state.visionModel,"visual");
  const route=await P.connect(4);
  const v=V.open(route.vision,job,4);
  const boxes=await v.inspect(page(),1,2);
  await v.inspect(page(),2,2);
  await route.api.translate("sample",route.options);
  assert.equal(boxes.length,1);assert.equal(boxes[0].role,"formula");
  assert.deepEqual([...boxes[0].rect],[60,240,255,280]);
  assert.equal(requests.length,4);
  assert.deepEqual(requests.map(r=>r.value.model),["visual","visual","visual","translation"]);
  assert.ok(requests.every(r=>r.url==="https://example.invalid/v1/chat/completions"));
  assert.equal(v.stats.submitted,2);
  assert.equal(requests[0].value.messages[0].content[1].image_url.url,png);
  assert.equal(requests[1].value.messages[0].content[1].image_url.url,jpeg);
  assert.ok(!JSON.stringify(v.stats).includes("data:"));
  await P.ui.save("openai",{...saved,url:"https://new.invalid"});
  assert.equal((await P.connect(5)).vision,null);
  assert.equal((await P.connect(5)).formulaFiles,null);
});
test("the image test never sends paper or saves settings, editor and text tests cannot silently opt in",async()=>{
  const {P,requests,saved,store,pref}=env();
  const state=store.password;
  const options={...saved,provider:"openai",detection:"vision"};
  assert.equal((await P.connect(1,options)).vision,null);
  await P.ui.testVision(options);
  assert.equal(requests.length,1);
  assert.equal(requests[0].value.model,saved.model);
  assert.equal(requests[0].value.messages[0].content[1].image_url.url,png);
  assert.equal(store.password,state);
  pref.provider="ollama";
  await P.ui.saveEditor("openai",options);
  assert.equal(JSON.parse(store.password).detection,undefined);
});
test("direct image protocol has no URL sources, PDF, title, transcription or OCR content",()=>{
  const {V,saved}=env(),cfg={...saved,documentTitle:"secret-title",file:"sample.pdf",body:"text layer"};
  const data=V.payload("openai",cfg,jpeg);
  assert.doesNotMatch(JSON.stringify(data),/secret-title|sample\.pdf|test-only|text layer|https:\/\//u);
  assert.equal(data.messages[0].content[1].image_url.url,jpeg);
  assert.equal(V.payload("ollama",cfg,jpeg).messages[0].images[0],"YQ==");
  assert.equal(V.payload("openai",{...cfg,url:"https://api.deepseek.com/chat/completions"},jpeg).thinking.type,"disabled");
  assert.equal(data.thinking,undefined);
  for(const invalid of ["https://x.invalid/a.png","file:///a.png","data:application/pdf;base64,YQ==","data:image/png;base64,"+"a".repeat(3200001)])
    assert.throws(()=>V.payload("openai",cfg,invalid));
  for(const name of ["microsoft","custom","deepl","unknown"]){
    assert.equal(V.permitted(name,{...cfg,detection:"vision"}),false);
    assert.throws(()=>V.payload(name,cfg,jpeg));
  }
});
test("a gateway accepting text and dropping images never sees a paper",async()=>{
  const {V,job,ctx}=env();
  let calls=0,renders=0;
  ctx.FulltextOCR.raster=async()=>{renders++;return jpeg;};
  const v=V.open(async(data,probe)=>{assert.ok(probe);assert.equal(data,png);calls++;return ok('{"code":"112345"}');},job,71);
  for(let i=0;i<8;i++)assert.equal((await v.inspect(page(),i+1,8)).length,0);
  assert.equal(calls,1);assert.equal(renders,0);assert.equal(v.stats.reasons.probe,8);
  assert.match(V.summary(v.stats,false),/转本地 8/u);
});
for(const [status,why]of [[401,"access"],[402,"access"],[400,"unsupported"],[429,"busy"],[503,"busy"],[0,"network"]]){
  test("image requests stop on "+status+" without redirecting later pages",async()=>{
    const {V,job}=env();let sent=0;
    const v=V.open(async(_,probe)=>{if(probe)return ok('{"code":"012345"}');sent++;return {status};},job,4);
    for(let i=0;i<3;i++)assert.equal((await v.inspect(page(),i+1,3)).length,0);
    assert.equal(sent,1);assert.equal(v.stats.reasons[why],3);
  });
}
test("abort while rendering or waiting for the provider stays an abort",async()=>{
  const {V,ctx,job}=env();
  const v=V.open(async(_,probe)=>ok('{"code":"012345"}'),job,3);
  ctx.FulltextOCR.raster=async()=>{job.check=()=>{throw Error("cancelled");};return jpeg;};
  await assert.rejects(v.inspect(page(),1,3),/cancelled/u);
  assert.equal(v.stats.fallback,0);assert.equal(v.stats.submitted,0);
});

test("strict box parser resists JSON junk, huge coordinates, unknown roles and injected text",()=>{
  const {V}=env();
  for(const bad of ["{}","[]","<img>",'{"regions":[],"text":"call me"}',body(Array(121).fill(sample)),
    body([["formula",-1,1,10,20,.88,"none"]]),body([["paragraph","0",1,50,60,1,"start"]]),
    body([["inline",10,0,999,1000,.99,"none"]]),body([["__proto__",1,1,100,100,1,"none"]]),
    body([["formula",0,0,400,400,.95,"none","url"]]),"[".repeat(65538)])assert.equal(V.parse(bad,page()),null);
  const boxes=V.parse(body([sample,sample,["paragraph",20,50,490,290,.8,"start"]]),page());
  assert.equal(boxes.length,2);
  assert.ok(Object.isFrozen(boxes)&&Object.isFrozen(boxes[0])&&Object.isFrozen(boxes[0].rect));
});
test("a faulty answer is isolated to the current page and consecutive failures stop the optional route",async()=>{
  const {V,job}=env();
  const answers=["x",body([sample]),"[]","no",body([sample])];
  const v=V.open(async(_,probe)=>ok(probe?'{"code":"012345"}':answers.shift()),job,5);
  const lengths=[];
  for(let i=0;i<5;i++)lengths.push((await v.inspect(page(),i+1,5)).length);
  assert.deepEqual(lengths,[0,1,0,0,0]);assert.equal(v.stats.submitted,4);
});
test("a verified image can nominate a ratio without a prior local hit, even in a cross-page group",()=>{
  const {V,T}=env(),text="The value of m/V remains fixed.";
  const line={text,rect:[0,0,text.length*5,8],glyphBoxes:Array.from(text,(c,i)=>[c,i*5,0,i*5+5,8])};
  const j=text.indexOf("m/V");
  const pages=[{layout:{}},{layout:{visionRegions:[{role:"inline",rect:[5*j,0,5*(j+3),8],score:.97}]}}];
  const group={text:"Here, "+text,parts:[{number:0},{number:1,block:{lines:[line]}}]};
  V.bind({groups:[group]},pages,{detected:1,inline:0});
  assert.equal(group.inlineEvidence.length,1);
  assert.equal(group.inlineEvidence[0].value,"m/V");
  assert.equal(T.maskFormulas(group.text).input,group.text);
  const mask=T.maskFormulas(group.text,{hints:group.inlineEvidence});
  assert.equal(mask.input,"Here, The value of ⟦ZFM0⟧ remains fixed.");
  assert.equal(mask.restore(mask.input,"此处⟦ZFM0⟧的值不变。"),"此处m/V的值不变。");
});
test("ambiguous, fabricated, prose and cross-line proposals cannot hide words or alter text",()=>{
  const {T,V}=env();
  const opts=(value,before="",after="")=>({hints:[{value,before,after,source:"vision",confidence:.97}]});
  const text="The values m/V and m/V are shown.";
  for(const value of ["Thevaluesm/V","values","m/V","m/W","sample=2"]){
    assert.equal(T.maskFormulas(text,opts(value)).input,text);
  }
  assert.equal(T.maskFormulas(text,opts("m/V","and","are")).input,"The values m/V and ⟦ZFM0⟧ are shown.");
  const ln={text:"m/V",rect:[0,0,15,8],glyphBoxes:[["m",0,0,5,8],["/",5,0,10,8],["V",10,0,15,8]]};
  assert.equal(V._test.hints({parts:[{number:0,block:{lines:[ln,ln]}}]},[{layout:{visionRegions:[{role:"inline",score:.95,rect:ln.rect}]}}]).length,0);
});

test("a missing score only allows local corroboration, never a high-confidence nomination",()=>{
  const {V}=env();
  for(const row of [["formula",50,330,430,380,"none"],{role:"formula",bbox:[50,330,430,380],anchor:"none"}]){
    const q=V.parse(body([row]),page());
    assert.equal(q.length,1);
    assert.equal(q[0].score,.69);assert.equal(q[0].reported,false);
    assert.ok(Object.isFrozen(q)&&Object.isFrozen(q[0].rect));
  }
  const q=V.parse(body([["formula",40,80,168,111,"0.90","none"]]),page());
  assert.equal(q[0].score,.9);
  for(const score of ["99abc","9e-1","50","<svg>","1000","0.04","1+","+99",true]){
    assert.equal(V.parse(body([["formula",50,330,430,380,score,"none"]]),page()),null);
  }
});
test("a model number corrects vertical drift only with the corresponding physical ink",()=>{
  const {V}=env();
  const p=page(),name="(F-18)";
  p.lines=[{text:"x + y = z",size:9,rect:[45,601,119,610]},{text:name,size:9,rect:[260,601,289,610]}];
  const entry=["formula",70,1125,303,1160,.95,name];
  const q=V.parse(body([entry]),p);
  assert.equal(q.length,1);assert.equal(q[0].anchored,true);
  assert.deepEqual([...q[0].rect],[45,601,119,610]);
  for(const v of ["[18]","(F-19)","see (F-18)","(F-18)(F-18)","<img src=bad>"]){
    assert.equal(V.parse(body([[...entry.slice(0,6),v]]),p),null);
  }
  const reject=patch=>V.parse(body([entry]),{...p,lines:[{...p.lines[0],...patch},p.lines[1]]});
  for(const patch of [{text:"value"},{tableCell:true},{keepInk:true},{rotation:90},{reference:true},{identifier:true},
    {rect:[416,601,488,610]},{rect:[42,322,167,335]}]){
    assert.equal(reject(patch),null);
  }
  assert.equal(V.parse(body([["formula",10,33,121,79,.97,name]]),p),null);
});
test("duplicate appendix labels use strict multiplicity and unambiguous source order",()=>{
  const {V}=env();
  const p=page();p.lines=[];
  for(const y of [225,309]){
    p.lines.push({text:"a = b",equation:true,size:8,rect:[50,y,92,y+8]},{text:"(A4)",size:8,rect:[534,y,551,y+8]});
  }
  const a=["formula",70,301,265,337,.95,"(A4)"],b=["formula",70,408,265,468,.93,"(A4)"];
  assert.equal(V.parse(body([a]),p),null);
  assert.equal(V.parse(body([a,a]),p),null);
  const both=V.parse(body([b,a]),p);
  assert.equal(both.length,2);
  assert.deepEqual(Array.from(both,q=>q.rect[1]),[225,309]);
});
test("a vision test reports a rejected probe without claiming a paper page was processed",()=>{
  const {V}=env();
  assert.match(V.testResult("busy",false),/限流.*没有发送论文图片/);
  assert.match(V.testResult("probe",true),/No paper image was sent/);
  assert.match(V.testResult("",true),/passed/);
});
