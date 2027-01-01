"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path"), vm=require("node:vm");
const read=name=>fs.readFileSync(path.resolve(__dirname,"../src",name),"utf8");
function env(locale="en-US", config={}) {
  const prefs={provider:"openai",proofMode:"openai",...config}, writes=[], rows=[];
  const profile={url:"https://demo.example.org/v1/chat/completions",key:"fixture-credential",
    model:"sample",from:"auto",to:"zh-CN",region:""};
  class XHR {
    constructor(){this.channel={QueryInterface:()=>({})};}
    open(method,url){this.method=method;this.url=url;}
    setRequestHeader(){}
    getResponseHeader(){return null;}
    send(data){this.data=data;rows.push(this);}
    abort(){this.onabort?.({loaded:0});}
    complete(status,response,loaded=0){this.status=status;this.response=response;this.onload({loaded});}
  }
  const win={URL,XMLHttpRequest:XHR};
  const ctx=vm.createContext({TextEncoder,TextDecoder,URL,Ci:{},Cc:{},
    Zotero:{locale,getMainWindow:()=>win,launchURL:url=>writes.push(url),Prefs:{
      get:k=>prefs[k.slice("bilingualPDF.".length)],set:(k,v)=>{writes.push(k);prefs[k.slice("bilingualPDF.".length)]=v;}
    }},
    Services:{logins:{searchLoginsAsync:async()=>[{username:"openai",password:JSON.stringify(profile)}]}},
    FulltextScheduler:{bounded:task=>task(()=>{}),request:task=>task(),timeout:()=>30000}
  });
  const run=(name,code=read(name+".js"))=>vm.runInContext(code,ctx,{filename:name+".js"});
  for(const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","vision","locale","usage","fonts","providers","output","comparison","inline-math","text","integrity","composition","scholarly","proof","editorial"])run(name);
  return {c:ctx,run,prefs,rows,writes,M:ctx.FulltextUsage,L:ctx.FulltextLocale,P:ctx.FulltextProviders};
}

test("Zotero UI language follows the host, never the paper or provider. The support slot is inert",async()=>{
  for (const [lang,expected] of [["en-US",true],["de",true],["ja",true],["zh-CN",false],["zh_TW",false],["zh",false],["",false]]) {
    const {L,writes,rows,P}=env(lang);
    assert.equal(L.en,expected);
    assert.equal(L.t("双语全文翻译"),expected?"Bilingual PDF":"双语全文翻译");
    assert.equal(L.t("__proto__"),"__proto__");
    assert.equal(L.t("constructor"),"constructor");
    assert.equal(L.support,null);
    assert.equal(P.serviceLabel(),expected?"OpenAI compatible":"OpenAI 兼容接口");
    assert.equal(P.ui.options().providers.length,8);
    assert.equal((await P.connect(5)).options.langto,"zh-CN");
    assert.deepEqual(writes,[]);assert.equal(rows.length,0);
  }
});

test("Every visible static control has an English label and every literal UI error has a translation",()=>{
  const {L}=env();
  const xml=read("preferences.xhtml").replaceAll("&#10;","\n");
  const values=[...xml.matchAll(/(?:label|aria-label|tooltiptext|placeholder|value)="([^"]+)"|>([^<]+)</g)]
    .map(m=>(m[1]||m[2]).trim()).filter(s=>/\p{Script=Han}/u.test(s));
  assert.ok(values.length>130);
  for(const text of values)assert.doesNotMatch(L.t(text),/\p{Script=Han}/u,text);
  for(const file of fs.readdirSync(path.resolve(__dirname,"../src")).filter(f=>f.endsWith(".js"))) {
    for(const [,msg] of read(file).matchAll(/(?:throw (?:new )?|new )Error\("([^"\n]+)"\)/g)) {
      if(/\p{Script=Han}/u.test(msg))assert.notEqual(L.t(msg),msg,file+" "+msg);
    }
  }
});
test("Both languages recognize six archived output types even after changing the interface",()=>{
  const make=(title,filename)=>({isPDFAttachment:()=>true,getField:()=>title,attachmentFilename:filename});
  const en=env("en-US"), zh=env("zh-CN");
  for(const e of [en,zh]) for(const label of ["Dual","Mono","ColumnDual","ColumnMono","Spread","ColumnSpread"]) {
    e.prefs["save"+label]=true;
  }
  for (const origin of [zh,en]) {
    const types=origin.c.FulltextOutput.settings().formats;
    assert.equal(types.length,6);
    for(const type of types) {
      for(const item of [make(type.title+" · Paper","a.pdf"),make("renamed","Paper - "+type.suffix+".PDF")]) {
        for(const {c} of [en,zh]) {
          assert.ok(c.FulltextOutput.isResult(item),type.title);
          assert.equal(c.FulltextComparison.isCandidate(item),type.kind==="dual",type.title);
        assert.equal(c.FulltextComparison.isSpread(item),type.kind==="spread",type.title);
        }
      }
    }
  }
  for(const {c} of [en,zh]) {
    const C=c.FulltextComparison;
    assert.equal(C.format(make("renamed","Paper - 左右并排 - 2.1.0.pdf")),"Spread");
    assert.equal(C.format(make("01 Lv 2022 - 左右并排 - 2.1.0","renamed.pdf")),"Spread");
    assert.equal(C.format(make("Paper - Columns side by side","renamed.pdf")),"ColumnSpread");
    assert.equal(C.format(make("Side by side · Paper","renamed.pdf")),"Spread");
    assert.equal(C.format(make("renamed","Paper - 双语逐页.pdf")),"Dual");
    assert.equal(C.format(make("左右并排 · 双语全文翻译","Paper - 双语全文.pdf")),"Spread");
    assert.equal(C.format(make("Side by side effects","raw.pdf")),null);
    assert.equal(C.format(make("双语全文 · Paper","Paper - 左右并排.pdf")),"Dual");
    assert.ok(!c.FulltextOutput.isResult(make("Translation of genes","Translation.pdf")));
    assert.ok(c.FulltextOutput.isResult(make("重排对照 · Paper","x.pdf")));
    for(const [translation,extra] of [["译 ","补 "],["Translation ","Extra "]]) {
      const labels=["i",translation+"1","2",translation+"2",extra+"2–1"];
      assert.equal(C.pairsForLabels(labels)[2].original,3);
      assert.equal(C.pairsForLabels([translation+"1","1"])[0].original,2);
      assert.equal(C.pairsForLabels([...labels,"x"]),null);
      assert.equal(C.pairsForLabels(["i",translation+"1","ii",translation+"3"]),null);
    }
  }
});

test("Numbers and symbols remain reviewable in English, independent of Chinese proofing content",()=>{
  const {c}=env();
  const t=c.FulltextComposition.summary({referenceReview:[4,7,4],placementReview:[1],displayReview:[6],numericReview:[2],fragmentReview:[3]});
  assert.match(t,/4, 7/);assert.match(t,/decimal/);assert.match(t,/equation/);
  const message=c.FulltextEditorial.summary({displays:[4,7],pending:3,pages:[2,3],unavailable:true,paused:true,skipped:true});
  assert.match(message,/Check 2 equations/);assert.doesNotMatch(t+message,/\p{Script=Han}/u);
});

test("English history translates review reasons and edits, including early returns",()=>{
  const {c,L}=env(), S=c.FulltextScholarly;
  const aliases=S.dictionary([{text:"Small nanoclusters (NCs) exhibit unique behavior."}]);
  const samples=[S.edit("i) NCs.","i) NCs。",aliases),S.edit("ii) MXenes.","ii) MXenes。",aliases)];
  assert.ok(samples.every(v=>v.changes.length===1));
  const labels=[...Object.values(c.FulltextProof.labels),...samples.flatMap(v=>v.changes)];
  for(const [,s] of read("scholarly.js").matchAll(/(?:apply\("|changes:\[")([^"]+)"/gu))labels.push(s);
  for(const label of labels)assert.doesNotMatch(L.t(label),/\p{Script=Han}/u,label);
});

test("Parallel request counters track UTF-8, binary sends, failure, loopback, late events and bounded history",()=>{
  const {M}=env();
  const a=M.documentMeter(),b=M.documentMeter();
  const xa={},xb={response:{text:"例"}};
  const done1=M.begin(xa,"https://other.example.org/secret","POST","中文","translation",a);
  const done2=M.begin(xb,"http://[::1]:8080/test?token=foo","GET",null,"test",b);
  assert.equal(M.ui.snapshot().total.pending,2);
  xa.onprogress({loaded:77});done2(true);done1(false);done1(false);
  const done3=M.begin({},"http://127.0.0.2/api","POST",new Uint8Array(7),"formula",a);
  done3(true,{loaded:12});
  const done4=M.begin({},"http://localhost.example.org/","POST",null,"review",b);
  M.closeDocument(a);M.closeDocument(b);done4(true);
  const stats=M.ui.snapshot();
  assert.equal(stats.total.sent,6+9+7);
  assert.equal(stats.total.received,77+Buffer.byteLength(JSON.stringify(xb.response))+12);
  assert.equal(stats.total.requests,4);
  assert.equal(stats.local.requests,2);
  assert.equal(stats.total.failed,1);
  assert.equal(stats.total.pending,0);
  assert.equal(stats.recent[0].pending,0);
  assert.equal(stats.recent[1].requests,2);
  assert.doesNotMatch(JSON.stringify(stats),/other|例|中文|token|secret|foo/);
  stats.recent[0].requests=999;
  assert.equal(M.ui.snapshot().recent[0].requests,2);
  for (let i=0;i<28;i++){
    const j=M.documentMeter();
    M.begin({},"http://localhost/","POST","sample","translation",j)(true);
    M.closeDocument(j);
  }
  assert.equal(M.ui.snapshot().recent.length,12);
  assert.equal(M.ui.snapshot().recent[0].id,30);
  assert.equal(M.ui.format(1024),"1.00 KiB");
  assert.equal(M.ui.format(10240),"10.0 KiB");
});

test("Clear mid-translation ignores earlier replies without cancelling active work",()=>{
  const {M}=env();
  const job=M.documentMeter();
  const done=M.begin({},"https://example.org","POST","a","translation",job);
  M.ui.clear();
  const again=M.begin({},"http://localhost","POST","bb","retry",job);
  done(true,{loaded:7});
  assert.equal(job.pending,1);again(true,{loaded:12});M.closeDocument(job);
  const v=M.ui.snapshot();
  assert.equal(v.categories.translation.requests,0);assert.equal(v.categories.retry.requests,1);
  assert.equal(v.total.received,12);assert.equal(v.total.sent,2);
  assert.equal(v.recent.length,1);assert.equal(v.recent[0].received,12);
  assert.ok(v.total.failed===0 && v.total.pending===0);
});

test("Actual XHR boundary counts retries and model checks separately, omits all private data",async()=>{
  const {M,P,rows}=env();
  const job=M.documentMeter(), {api,options}=await P.connect(2468,undefined,job);
  const call=(fields={})=>api.translate("anonymous manuscript",{...options,...fields});
  const first=call();
  rows.at(-1).complete(429,{error:"busy"},52);
  assert.equal((await first).status,429);
  const success=call({retryAttempt:true});
  rows.at(-1).complete(200,{choices:[{message:{content:"匿名稿"}}]});
  assert.equal((await success).status,"success");
  const repair=call({reviewRequest:true});
  rows.at(-1).complete(200,{choices:[{message:{content:"匿名稿"}}]});
  await repair;
  const proof=await P.proofSettings(job);
  const review=proof.review({source:"anonymous manuscript",translation:"译稿"});
  rows.at(-1).complete(200,{choices:[{message:{content:'{"translation":"稿件"}'}}]});
  await review;
  const batch=api.translateBatch([{id:0,text:"A sentence."}],options);
  rows.at(-1).complete(200,{choices:[{message:{content:'[{"id":0,"translation":"句子"}]'}}]});
  await batch;
  const late=call();rows.at(-1).ontimeout({loaded:20});rows.at(-1).abort();
  await late;M.closeDocument(job);
  const v=M.ui.snapshot();
  assert.equal(v.categories.retry.requests,1);
  assert.equal(v.categories.review.requests,2);
  assert.equal(v.total.requests,6);assert.equal(v.total.pending,0);
  assert.equal(v.recent[0].requests,6);
  assert.equal(v.total.sent,rows.reduce((sum,row)=>sum+Buffer.byteLength(row.data),0));
  assert.doesNotMatch(JSON.stringify(v),/2468|fixture|anonymous|稿|example|credential/);
});

test("Opt-in equation upload, extraction and deletion use the same per-document meter",async()=>{
  const {M,P,c,run,rows,prefs}=env();
  run("equations",read("equations.js").replace("_test: { extractDisplayEquations","_test: { recognizeWithFilesAPI, extractDisplayEquations"));
  const job={meter:M.documentMeter(),check(){}};
  assert.equal((await P.connect(1)).formulaFiles,null);
  prefs.allowFormulaUpload=true;
  const cfg=(await P.connect(1)).formulaFiles;
  const request=c.FulltextEquations._test.recognizeWithFilesAPI(new Uint8Array(1024),1,[],cfg,job);
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  await tick();
  assert.equal(rows.length,1);assert.ok(rows[0].data.byteLength>1024);
  rows[0].complete(200,{id:"fixture-file-id"});await tick();
  rows[1].complete(200,{choices:[{message:{content:'{"equations":[]}'}}]});await tick();
  assert.equal(rows[2].method,"DELETE");rows[2].complete(204,null);
  await request;M.closeDocument(job.meter);
  const v=M.ui.snapshot();
  assert.equal(v.categories.formula.requests,3);assert.equal(v.total.pending,0);
  assert.equal(v.total.requests,3);assert.equal(v.total.sent,rows[0].data.byteLength+Buffer.byteLength(rows[1].data));
  assert.equal(v.recent[0].requests,3);
});

test("the queued scan check does not read logins or permit a change to the selected destination",async()=>{
  const {P,c,prefs,rows}=env();
  let reads=0;
  c.Services.logins.searchLoginsAsync=async()=>{reads++;return [];};
  const selected=P.selection();
  assert.ok(!selected.inactive);
  selected.check();
  for(const [key,value] of [["provider","google"],["allowFormulaUpload",true],["proofMode","ollama"],["latexEquations",false]]){
    const old=prefs[key];prefs[key]=value;
    assert.throws(()=>selected.check(),/翻译服务设置已改变/);
    prefs[key]=old;selected.check();
  }
  assert.equal(reads,0);assert.equal(rows.length,0);
  prefs.provider="unconfigured";
  assert.equal(P.selection().inactive,true);
  prefs.provider="openai";
  await P.ui.forget("ollama");selected.check();
  await P.ui.forget("openai");prefs.provider="openai";
  assert.throws(()=>selected.check(),/翻译服务设置已改变/);
});
