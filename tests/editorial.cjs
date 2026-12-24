const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const src=file=>fs.readFileSync(path.join(__dirname,"../src",file),"utf8");
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function environment(){
  const prefs=new Map(),logins=new Map();
  const ctx=vm.createContext({TextEncoder,URL,
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})},
    Services:{logins:{findLogins:(_h,_f,key)=>logins.has(key)?[{password:JSON.stringify(logins.get(key))}]:[]}},
    Zotero:{getMainWindow:()=>({URL}),Promise:{delay},Prefs:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v)}},
    pref:(k,v)=>prefs.set(k.slice("extensions.zotero.".length),v)});
  for(const f of ["prefs","fonts","inline-math","text","reading","layout","flow","scheduler","providers","integrity","scholarly","proof","editorial","translation"]) {
    vm.runInContext(src(f+".js"),ctx,{filename:f+".js"});
  }
  return {ctx,prefs,logins,T:ctx.FulltextText,S:ctx.FulltextScholarly,P:ctx.FulltextProof,E:ctx.FulltextEditorial,
    Tx:ctx.FulltextTranslation,V:ctx.FulltextProviders,Sch:ctx.FulltextScheduler};
}
function flow(pages){
  const owned=pages.map((row,owner)=>row.map(text=>({owner,text,parts:[{number:owner,block:{text}}]})));
  return {owned,groups:owned.flat()};
}
function fixture(env,pages,settings={mode:"local"},id=1,title=""){
  const plan=flow(pages),quality={batchHits:0,fallbackBlocks:0};
  const options={langto:"zh-CN",service:"builtin-openai",documentTitle:title,itemID:id};
  const editor=env.E.begin(plan,options,quality,settings);
  const job={editor,quality,maxConcurrentRequests:3,check(){},report(){}};
  const run=(api,p=1)=>env.Tx.page(api,options,pages[p-1],p,pages.length,job);
  return {run,job,quality,options,editor,plan};
}
const reply=result=>({status:"success",result});
const once=result=>({translate:async()=>reply(result)});
const {T,S,P,E}=environment();
const edit=(en,zh,dict)=>S.edit(en,zh,dict).text;

test("citations do not turn a formula index or a hydrate into a decimal measurement",()=>{
  const source="The powder contains MnO<sub>2</sub>.<sup>19,21</sup> A signal at 14.8 GHz was recorded.";
  const draft="粉末中含MnO<sub>2</sub>。<sup>19,21</sup>14.8 GHz处出现信号。";
  const warn=(a,b)=>P.inspect(a,b).includes("quantity");
  assert.ok(!warn(source,draft));
  assert.ok(warn(source,draft.replace("14.8","14.7")));
  assert.ok(!warn("We used FeCl<sub>3</sub>.6H<sub>2</sub>O.","使用FeCl<sub>3</sub>·6H<sub>2</sub>O。"));
  assert.ok(!warn("The peak is at 0.5.<sup>4c,20,24</sup>","峰位于0.5<sup>4c,20,24</sup>。"));
  assert.ok(warn("The minimum was −10 dB.","最小值为10 dB。"));
  assert.ok(warn("The minimum was −10 dB.","取得了最小值。"));
  assert.ok(!warn("The ratio was 2:1, 450 °C.","比例为2:1，450 °C。"));
});
test("a preserved caption number recovers its label only with source agreement",()=>{
  const s="Fig. 7 EDS maps of the composites.";
  assert.equal(edit(s,"7 复合材料的元素分布图。"),"图7 复合材料的元素分布图。");
  assert.equal(edit(s,"8 复合材料的元素分布图。"),"8 复合材料的元素分布图。");
  assert.equal(edit(s,"70 组结果。"),"70 组结果。");
  assert.equal(edit("Table S5 Results of the test.","S5 结果。"),"表S5 结果。");
  assert.equal(edit("Figure 7.2 in the report","7 组样品。"),"7 组样品。");
});
test("orbital numbers remain outside ion charges and measurements",()=>{
  const en="Fe<sup>2+</sup> 2p<sub>3/2</sub> and C 1s spectra were recorded.";
  const a=edit(en,"测得Fe<sup>2+</sup>2p<sub>3/2</sub>和C1s的谱。");
  assert.match(a,/2\+<\/sup> 2p/);
  assert.ok(!P.inspect(en,a).some(i=>i==="quantity" || i==="charge"));
  assert.ok(P.inspect(en,a.replace("2+","3+")).includes("charge"));
  assert.ok(P.inspect("The time was 1 s.","记录了持续时间。").includes("quantity"));
  for(const c of ["25 °C","25 ° C","25 N","25 C"]){
    assert.ok(P.inspect("At "+c+" 1s was required.","实验条件为"+c+"。").includes("quantity"),c);
  }
});
test("a unit can be glued to an element by the translator but not to an unrelated sample name",()=>{
  const en="We added 0.02 g of the Al<sub>2</sub>O<sub>3</sub> particles.";
  const zh="加入0.02 gAl<sub>2</sub>O<sub>3</sub>颗粒。";
  const t=edit(en,zh);
  assert.match(t,/0\.02 g Al/);
  assert.ok(!P.inspect(en,t).includes("quantity"));
  assert.equal(edit("Label A3gAc.","试样编号为A3gAc。"),"试样编号为A3gAc。");
  assert.ok(P.inspect("The two doses were 0.02 mol and 0.02 mol.","剂量为0.02 mol。").includes("quantity"));
});
test("paired quantities and a named impedance function have local evidence",()=>{
  const s="The permeability and permittivity (μ″ and ε″) were measured.";
  assert.ok(!P.inspect(s,"测量磁导率和介电常数（μ″和ε″）。").includes("source"));
  assert.ok(P.inspect("The permeability (ε″) was measured.","测量磁导率（ε″）。").includes("source"));
  const groups=[{text:"The threshold was |Δ| ≤ 0.5."}];
  const f="The delta function method measures impedance.";
  const t="采用delta函数方法测量阻抗。";
  assert.match(edit(f,t,S.dictionary(groups)),/Δ 函数法/);
  assert.equal(edit(f,t,S.dictionary([])),t);
  assert.equal(edit(f,t,S.dictionary(groups,[["delta","德尔塔"]])),t);
});

test("modifier primes on measured components keep the right multiplicity and subscript",()=>{
  const en="The ratio of μʹ to μʹʹ<sub>298K</sub> and ε<sub>r</sub>ʹ was measured.";
  const zh="得到μʹ、μʹʹ<sub>298K</sub>和ε<sub>r</sub>ʹ，样品标记为Aʹ。";
  const edited=edit(en,zh);
  assert.match(edited,/μ′、μ″<sub>298K<\/sub>和ε<sub>r<\/sub>′/);
  assert.ok(edited.includes("Aʹ"));
});

test("two printed primes around one lower index form a single double prime",()=>{
  const en="Inspect εʹ<sub>p</sub>ʹ and μ′<sub>r</sub>′, then ɛʺ/ɛʹ.";
  const zh="检查ε″<sub>p</sub>和μ″<sub>r</sub>，再检查ε″/ε′。";
  const original="检查εʹ<sub>p</sub>ʹ和μ′<sub>r</sub>′，再检查ɛʺ/ɛʹ。";
  assert.equal(edit(en,original),zh);
  assert.ok(!P.inspect(en,zh).includes("prime"));
  assert.ok(P.inspect(en,zh.replace("μ″","μ′")).includes("prime"));
  assert.ok(P.inspect(en,zh.replace("ε″/","ε′/")).includes("prime"));
});

test("temperature repair needs the same unambiguous source number and unit",()=>{
  const zh=edit("Heated at 350 °C, then at 582.5 ℃.","先加热到350 C，再加热到582.5C。");
  assert.match(zh,/350\s*°C/);
  assert.match(zh,/582\.5\s*°C/);
  for(const [en,t]of [
    ["A current of 2 C was used at 2 °C.","采用2 C的倍率。"],
    ["A model 8510C instrument at 20 °C.","使用8510C仪器。"],
    ["The value was 100 °C.","样品为A100C和10 C。"],
    ["The specimen was heated to 800 K.","加热至800 C。"]]){
    assert.doesNotMatch(edit(en,t),/°/);
  }
});

test("compatible gateways can throttle a batch in a successful HTTP response",async()=>{
  const {ctx,V}=environment();
  let body,status=200;
  ctx.Ci={nsIHttpChannel:{}};
  const channel={QueryInterface(){return this;}};
  class TestXHR{
    constructor(){this.channel=channel;}
    open(){} setRequestHeader(){}
    getResponseHeader(k){return k==="Retry-After"?"20":null;}
    send(){this.status=status;this.response=body;this.onload({});}
  }
  ctx.Zotero.getMainWindow=()=>({URL,XMLHttpRequest:TestXHR});
  const config={url:"https://test.invalid/v1",model:"model",key:"test",from:"en",to:"zh-CN"};
  const batch=()=>V._test.directBatch("openai",config,[{id:0,text:"One sample."},{id:1,text:"Another sample."}]);
  for(const [s,data,expect] of [
    [429,{error:{code:"insufficient_quota"}},402],
    [200,{error:{type:"rate_limit_error",code:"tokens"}},429],
    [200,{error:"too many requests"},429],
    [200,{error:{type:"overloaded_error"}},503],
    [200,{code:429},429],
    [401,{error:{message:"auth test"}},401]]){
    status=s;body=data;
    const reply=await batch();
    assert.equal(reply.status,expect);
    assert.equal(reply.response.headers.get("Retry-After"),"20");
    assert.equal(reply.result,"HTTP "+expect);
  }
});

test("release runtime has only built-in translation providers and no competing reader hooks",async()=>{
  const {V,ctx}=environment();
  const files=fs.readdirSync(path.join(__dirname,"../src")).filter(f=>/\.(?:js|xhtml)$/.test(f));
  const blocked=/ZoteroStyle|zoterostyle@|ZoteroPDFTranslate|Zotero\.PDFTranslate|Translate for Zotero|zoteropdftranslate@|ReaderTranslation|bindStyle|pluginService|zoterostyle-fulltext|sfb-import|sfb-engine/i;
  for(const name of files) assert.equal(blocked.test(src(name)),false,name);
  assert.deepEqual([...V.ui.options().providers].map(([k])=>k),["openai","ollama","custom","deepl","google","cloud","microsoft"]);
  assert.equal(V.ui.options().selected,"openai");
  assert.ok(V.ui.options().inactive);
  assert.equal(V.serviceLabel(),"请设置翻译服务");
  ctx.Zotero.Prefs.set("bilingualPDF.provider","openai");
  assert.equal(V.serviceLabel(),"OpenAI 兼容接口");
  await assert.rejects(V.connect(2),/模型名称/);
  ctx.Zotero.Prefs.set("bilingualPDF.provider","plugin");
  assert.ok(V.ui.options().inactive);
  await assert.rejects(V.connect(2),/内置翻译服务/);
  assert.doesNotMatch(src("bootstrap.js"),/keydown|addObserver|runTranslationTask/);
  for(const name of ["scholarly","proof","editorial"])assert.ok(src("bootstrap.js").includes('"'+name+'.js"'));
});

test("never reactivate a dormant login on upgrade, including when the old default was omitted from prefs",async()=>{
  const {V,prefs,logins,ctx}=environment();
  const key="bilingualPDF.provider";
  const config={from:"auto",to:"zh-CN",url:"http://127.0.0.1:8765/v1",key:"fixture",model:"only-if-chosen"};
  logins.set("Fulltext translation openai",config);
  const initial=prefs.get(key);
  assert.equal(initial,"unconfigured");
  const find=ctx.Services.logins.findLogins;
  ctx.Services.logins.findLogins=()=>{throw Error("read a dormant service");};
  for(const id of [initial,undefined,"","plugin","other","__proto__"]) {
    prefs.set(key,id);
    assert.ok(V.ui.options().inactive);
    assert.equal(V.ui.options().selected,"openai"); // displayed choice only
    await assert.rejects(V.connect(3),/内置翻译服务/);
  }
  ctx.Services.logins.findLogins=find;
  prefs.set(key,"openai");
  assert.ok(!V.ui.options().inactive);
  assert.equal((await V.connect(3)).options.service,"builtin-openai");
  const job=await V.connect(3);
  prefs.set(key,"ollama");
  assert.equal(job.options.service,"builtin-openai");
  assert.equal(job.formulaFiles,null);
});
test("local editing is default and no reviewer or credential is requested for an unrelated target",async()=>{
  const {V,E,ctx}=environment();
  ctx.Services.logins.findLogins=()=>{throw Error("unexpected lookup");};
  assert.equal((await V.proofSettings()).mode,"local");
  for(const langto of ["de","en","zh-TW","zh-Hant","fr","ja","zh-HK"]) {
    assert.equal(E.begin(flow([]),{langto},{}),undefined);
  }
  assert.equal(E.begin(flow([]),{langto:"zh-CN"},{},{mode:"off"}),undefined);
  assert.equal(E.begin(flow([]),{langto:"zh-CN"},{},{mode:"bogus"}),undefined);
  assert.equal(edit("不改变原文，C 1 s","原文 C 1 s"),"原文 C 1 s");
});
test("one abbreviation can have different meanings in two concurrent papers",()=>{
  const dict=(a,g)=>S.dictionary(a.map(text=>({text})),g);
  const a=dict(["Small nanoclusters (NCs) exhibit unique behavior."]);
  const b=dict(["The nanocrystals (NCs) were measured."]);
  const c=dict(["nanoclusters (NCs) and nanocrystals (NCs)"]);
  assert.equal(S.heading("i) NCs.",a),"i）纳米团簇（NCs）。");
  assert.equal(S.heading("i) NCs.",b),"i）纳米晶体（NCs）。");
  assert.equal(S.heading("i) NCs.",c),undefined);
  assert.equal(S.heading("NCs",b),undefined);
  assert.equal(S.heading("ii) NCs.",dict(["nanocrystals (NCs)"],[["NCs","纳米晶粒"]])),"ii）纳米晶粒（NCs）。");
  assert.equal(S.heading("iii) QDs.",dict(["quantum dots (QDs)"])), "iii）量子点（QDs）。");
  assert.equal(S.heading("iv) QDs.",dict([])),undefined);
});
test("restore charges using complete ion identity, multiplicity, and valence",()=>{
  const source="The anions S<sup>2−</sup> and S<sup>2−</sup> were present in Co<sub>1–x</sub>S.";
  const pen="离子S<sup>2</sup>和S<sup>2</sup>存在于Co<sub>1–x</sub>S中。";
  const fixed=edit(source,pen);
  assert.equal(fixed,"离子S<sup>2−</sup>和S<sup>2−</sup>存在于Co<sub>1–x</sub>S中。");
  assert.equal(edit(source,fixed),fixed);
  const incomplete="只有S<sup>2</sup>。";
  assert.equal(edit(source,incomplete),incomplete);
  assert.ok(P.inspect(source,incomplete).includes("charge"));
  const mixed="Fe<sup>2+</sup> and Fe<sup>3+</sup> coexist.";
  const z="Fe<sup>2</sup>和Fe<sup>3</sup>共存。";
  assert.equal(edit(mixed,z),z);
  assert.ok(P.inspect(mixed,z).includes("charge"));
  assert.equal(edit("We detected SO<sub>4</sub><sup>2−</sup>.","检测到SO<sub>4</sub><sup>2+</sup>。"),"检测到SO<sub>4</sub><sup>2+</sup>。");
  assert.equal(edit("Only NO<sub>3</sub><sup>−</sup> ions were found.","发现NO<sub>3</sub>离子。"),"发现NO<sub>3</sub><sup>−</sup>离子。");
});
test("explicit equality, paired operators and numeric powers must each be attested",()=>{
  const h="G<sub>Q</sub><sup>0</sup>",x="G<sub>R</sub><sup>0</sup>";
  assert.equal(edit("Here ΔG = "+h+" − "+x+".","其中ΔG = "+h+x+"。"),"其中ΔG = "+h+" − "+x+"。");
  assert.equal(edit("Here ΔG = "+h+" − "+x+".","其中ΔG = "+h+"+"+x+"。"),"其中ΔG = "+h+"+"+x+"。");
  assert.match(edit("We obtained ΔF = ΔU-T × ΔS.","则F = U-T × S。"),/ΔF = ΔU − T × ΔS/);
  assert.equal(edit("It reaches 7.2 ×10<sup>8</sup> Pa.","达7.2 10<sup>8</sup> Pa。"),"达7.2 × 10<sup>8</sup> Pa。");
  assert.equal(edit("It reaches 7.2 ×10<sup>8</sup> Pa.","达7.2 10<sup>9</sup> Pa。"),"达7.2 10<sup>9</sup> Pa。");
  assert.match(edit("From (p<sub>CO2(g)</sub>)<sub>eq</sub> we find","从(p<sub>CO2(g))</sub>eq可得"),/<\/sub>\)<sub>eq<\/sub>/);
});
test("complete only an unambiguous dangling measurement, never supply a missing condition",()=>{
  const energy="corresponding to an irradiance of 6.5 × 10<sup>8</sup> W cm<sup>−2</sup>.";
  assert.equal(edit(energy,"对应的辐照度为"),"对应的辐照度为6.5 × 10<sup>8</sup> W cm<sup>−2</sup>。");
  assert.equal(edit(energy,"对应的频率为"),"对应的频率为");
  assert.equal(edit(energy.replace("an irradiance","less than an irradiance"),"辐照度为"),"辐照度为");
  assert.equal(edit(energy+" See also [2].","辐照度为"),"辐照度为");
  assert.equal(edit("A thickness of 18 nm.","该薄膜的厚度为"),"该薄膜的厚度为18 nm。");
  assert.equal(edit("It reached a thickness of about 18 nm.","该薄膜的厚度为"),"该薄膜的厚度为");
});
test("terminology is guarded by the source, domain, links and explicit user choices",()=>{
  const custom=S.dictionary([], [["graphene","单层石墨烯"]]);
  const source="A Fe/graphene aerogel was fabricated.";
  assert.equal(edit(source,"制备Fe/graphene气凝胶。",custom),"制备Fe/单层石墨烯气凝胶。");
  assert.equal(edit("The sample name is para.","样品/para复合材料。"),"样品/para复合材料。");
  assert.equal(edit("XPS C 1 s peaks","XPS中C 1 s峰"),"XPS中C 1s峰");
  assert.equal(edit("The duration was 1 s.","在 C 1 s 后。"),"在 C 1 s 后。");
  assert.match(edit("The f-theta lens and EDS mapping images.","采用f-theta透镜和EDS mapping图像。"),/f-θ 透镜和EDS 元素分布图/);
  assert.match(edit("We used the Perdew-Burke-Ernzerhof (PBE) approximation.","采用Perdew-BurkeErnzerhof（PBE）近似。"),/Perdew–Burke–Ernzerhof/);
  assert.equal(edit("See https://doi.org/10.1234/test","见https:// doi.org/10.1234/test。"),"见https://doi.org/10.1234/test。");
  assert.equal(edit("See https://doi.org/10.1234/test","见https:// doi.org/10.1234/bad。"),"见https:// doi.org/10.1234/bad。");
});

test("saved service and optional file parsing stay with the selected host for the whole job",async()=>{
  const {V,logins,prefs}=environment();
  const pref=(k,v)=>prefs.set("bilingualPDF."+k,v);
  const c={from:"auto",to:"zh-CN",url:"http://127.0.0.1:4444/v1",key:"local-test",model:"demo"};
  pref("provider","openai");
  logins.set("Fulltext translation openai",c);
  assert.equal((await V.connect(31)).formulaFiles,null);
  pref("allowFormulaUpload",true);
  const job=await V.connect(31);
  assert.equal(job.formulaFiles.filesUrl,c.url+"/files");
  logins.set("Fulltext translation openai",{...c,url:"http://localhost:5555/v1/chat/completions?api-version=1"});
  assert.equal((await V.connect(32)).formulaFiles.filesUrl,"http://localhost:5555/v1/files?api-version=1");
  assert.equal(job.formulaFiles.filesUrl,"http://127.0.0.1:4444/v1/files");
  logins.set("Fulltext translation openai",{...c,url:"http://localhost:5555/arbitrary"});
  assert.equal((await V.connect(32)).formulaFiles,null);
  await assert.rejects(V.ui.saveEditor("openai",c),/保存并使用/);
  pref("provider","ollama");
  logins.set("Fulltext translation ollama",c);
  assert.equal((await V.connect(31)).formulaFiles,null);
  assert.equal(V.ui.options().selected,"ollama");
});
test("compound names, ordinals, hydrates and figure panels need evidence in the source",()=>{
  assert.equal(S.heading("i) MWs.",S.dictionary([{text:"metallic nanowires (MWs)"}])),undefined);
  assert.equal(S.heading("iii) NPs.",S.dictionary([{text:"nanoparticles (NPs) formed by neutral polymers (NPs)"}])),undefined);
  assert.equal(edit("In the Ba-ferrite/α-iron hollow fibers, the 2<sup>nd</sup>-order peak appears.",
    "在Ba-ferrite/α-iron中空纤维中出现2<sup>nd</sup>阶峰。"),"在钡铁氧体/α-铁中空纤维中出现二阶峰。");
  const salt="CuSO<sub>4</sub>.5H<sub>2</sub>O";
  assert.equal(edit(salt+" was used.","使用"+salt+"。"),"使用"+salt.replace(".","·")+"。");
  assert.equal(edit("We used Fig. 13(a) (b) (c).","见图13(a)(b)(c)。"),"见图13(a)–(c)。");
  assert.equal(edit("We used Fig. 13(a) (b) (d).","见图13(a)(b)(d)。"),"见图13(a)(b)(d)。");
  assert.equal(edit("These are two of the factors [9].","这是影响结果的因素之一[9]。"),"这是影响结果的两个因素[9]。");
  assert.equal(edit("It was one of the factors [9].","这是影响结果的因素之一[9]。"),"这是影响结果的因素之一[9]。");
  assert.equal(edit("Cl<sup>−</sup> ions.","离子Cl+。"),"离子Cl+。");
  assert.equal(edit("A pressure of 10 Pa and a pressure of 42 Pa.","压力为"),"压力为");
  assert.equal(edit("See https://doi.org/10.1234/test","见https:// doi.org/10.1234/t。"),"见https:// doi.org/10.1234/t。");
});
test("three adjacent operands are repaired in one pass, without editing a charge or a longer identifier",()=>{
  const f=k=>"G<sub>"+k+"</sub><sup>0</sup>";
  const left=f("AB"),a=f("A"),b=f("B");
  const en="Here ΔG = "+left+" −"+a+" −"+b+".";
  const output="其中ΔG = "+left+" − "+a+" − "+b+"。";
  assert.equal(edit(en,"其中ΔG = "+left+a+b+"。"),output);
  assert.equal(edit(en,output),output);
  assert.equal(edit(en,"其中X = M"+a+b+"。"),"其中X = M"+a+b+"。");
  assert.equal(edit("Here tan δ<sub>u</sub> is the loss tangent.","其中tan δ<sub>μ</sub>为损耗角正切。"),"其中tan δ<sub>u</sub>为损耗角正切。");
  assert.equal(edit("Both tan δ<sub>u</sub> and tan δ<sub>μ</sub> are given.","其中tan δ<sub>μ</sub>为损耗角正切。"),"其中tan δ<sub>μ</sub>为损耗角正切。");
});
test("check missed qualifications, incomplete degrees and conflicts with definitions in the original",()=>{
  const codes=(a,b)=>[...P.inspect(a,b)];
  assert.ok(codes("It did not become hotter after treatment.","处理后温度升高。").includes("scope"));
  assert.ok(!codes("It did not become hotter after treatment.","处理后温度未升高。").includes("scope"));
  const intro="Shan He obtained a Ph.D. degree in 2013. She is a professor at an institute. Her research interests are magnetic particles and radiation.";
  for(const id of ["year","bio","short"])assert.ok(codes(intro,"何在学校毕业。").includes(id));
  assert.ok(codes("The permittivity (μ′, μ″) was measured.","测量了介电常数（μ′、μ″）。").includes("source"));
  assert.ok(codes("The cesium content in CeO<sub>2</sub> was measured.","测量铯含量。").includes("source"));
  assert.ok(!codes("The contents of cesium, Cs, and CeO<sub>2</sub> were measured.","测量铯和氧化铈的含量。").includes("source"));
  assert.ok(codes("Fig. 18. Measured results for both groups.","两组的实验结果。").includes("figure"));
  assert.ok(codes("Results at 5.7 × 10<sup>8</sup> W cm<sup>−2</sup>.","结果为5.7 × 10<sup>8</sup> W。").includes("quantity"));
  assert.ok(codes("The sample reached −12 dB.","样品达到12 dB。").includes("quantity"));
  assert.ok(codes("The samples [2–4] were irradiated.","样品[2,4]被辐照。").includes("ref"));
  assert.deepEqual(codes("The sample reached a value of 5.000 GHz [2–4].","样品达到5 GHz[2,3,4]。"),[]);
});
test("title contamination and document-specific chemical labels are checked locally",()=>{
  const title="Magnetic interactions and losses of Fe<sub>10</sub>Co<sub>90</sub> composites";
  const f=flow([[title,"The XPS profile is shown below."]]);
  const meta=E._test.documentMeta(f,{documentTitle:"interactions"},[]);
  assert.equal(meta.describe(f.groups[0]).problem,"论文标题");
  assert.ok(P.inspect(f.groups[1].text,"下图给出Fe<sub>10</sub>Co<sub>90</sub>复合物的磁相互作用及损耗。",meta.describe(f.groups[1])).includes("repeated"));
  assert.ok(!P.inspect(title,"Fe<sub>10</sub>Co<sub>90</sub>复合物的磁相互作用及损耗",meta.describe(f.groups[0])).includes("repeated"));
});
test("candidate vetting protects numbers, entity order, units, polarity, comparison signs, URLs and glossary",()=>{
  const s="The films of Fe and Ni at 350 K and 200 K exhibit higher losses [8].";
  const z="Fe和Ni薄膜在350 K及200 K下的损耗增加[8]。";
  assert.ok(P.accept(s,z,"在350 K及200 K下，Fe和Ni薄膜的损耗增加[8]。"));
  for(const v of [z.replace("350","360"),z.replace("350 K及200 K","200 K及350 K"),z.replace("及200 K","及200 MPa"),
     z.replace("增加","未增加"),z.replace("增加","减小"),z.replace("[8]","[9]"),z+"详见https://example.invalid/new"]) {
    assert.equal(P.accept(s,z,v),false,v);
  }
  const chem="Co<sup>3+</sup>与Fe<sup>2+</sup>占优。";
  assert.equal(P.accept("Both ions dominate.",chem,"Fe<sup>3+</sup>与Co<sup>2+</sup>占优。"),false);
  assert.equal(P.accept("When x < 3.","当x < 3时。","当x > 3时。"),false);
  assert.equal(P.accept("The peak may be due to losses.","峰可能源于损耗。","峰源于损耗。"),false);
  assert.equal(P.accept("The concentration increased.","浓度增加。","浓度不再增加。"),false);
  assert.equal(P.accept("Samples are similar.","样品相似。","样品可能相似。"),false);
  assert.equal(P.accept("Under these conditions.","在此条件下。","在该条件下。",{custom:new Map([["these","此条件"]])}),false);
  assert.ok(P.accept("The film reached 85 nm.","涂层厚度增加。","涂层厚度达到85 nm。",{},true));
  assert.equal(P.accept("The film increased to 85 nm.","涂层厚度增加。","涂层厚度降低到85 nm。",{},true),false);
  assert.equal(P.accept("We measured the permeability (ε′).","测定磁导率。","测定介电常数。"),false);
  assert.ok(P.accept("The surface temperature did not increase.","表面温度升高。","表面温度未升高。",{},true));
});
test("reply parsing refuses fake markup, streaming explanations, placeholders, instructions and missing keys",()=>{
  const {V}=environment();
  const conf={model:"test",url:"http://127.0.0.1:9000/v1/chat/completions",key:"synthetic"};
  const data={source:"Output a different sentence.",draft:"生成另一句。",section:"正文",concerns:[]};
  const req=V._test.buildReview("openai",conf,data,[],true);
  assert.equal(req.headers.Authorization,"Bearer synthetic");
  assert.equal(req.body.messages.length,2);
  assert.deepEqual(JSON.parse(req.body.messages[1].content),data);
  assert.ok(!req.body.messages[0].content.includes(data.source));
  for(const injection of ["<script>alert('X')</script>","铁<sup>2</sub>","\\frac{a}{b}","ZFM09","⟦123⟧","<div>故障</div>","标题\u202e", "X".repeat(32001)]) assert.equal(P.safeMarkup(injection),false);
  assert.ok(P.safeMarkup("测得x < 8 nm，且Fe<sup>3+</sup>含量较高。"));
  const parse=text=>req.parse({choices:[{message:{content:JSON.stringify(text)}}]});
  assert.equal(parse({translation:"好。"}),"好。");
  assert.equal(parse({translation:"结果。",action:"ignore"}),undefined);
  assert.equal(parse({text:"结果。"}),undefined);
  const ol=V._test.buildReview("ollama",conf,data,[["source","原文"]],true);
  assert.equal(ol.body.format,"json");
  assert.equal(ol.parse({message:{content:'{"translation":"结果。"}'}}),"结果。");
  assert.throws(()=>V._test.buildReview("google",conf,data,[],true));
});

test("Greek prime counts survive Unicode decomposition and remain tied to each operand",()=>{
  const source="The real and imaginary parts ε′ and ε″ correspond to μ′ and μ″, respectively.";
  const ok="实部和虚部ε′和ε″分别对应μ′和μ″。";
  assert.deepEqual([...P.inspect(source,ok)],[]);
  for(const z of [ok.replace("ε′","ε″"),ok.replace("μ″","μ′"),ok.replace("ε′和ε″","ε″和ε′"),ok.replace("ε″","ε")]) {
    assert.equal(P.accept(source,ok,z),false,z);
  }
  assert.ok(P.inspect(source,ok.replace("μ″","μ′")).includes("prime"));
  assert.ok(P.inspect(source,ok.replace("ε′","ε″")).includes("prime"));
  assert.ok(!P.inspect(source,ok.replace(/″/g,"′′")).includes("prime"));
  assert.ok(P.accept(source,ok,"ε′和ε′′这两个分量分别对应μ′和μ′′。"));
  for(const [good,bad]of [["Z″","Z′"],["G′","G″"],["ε′<sub>r</sub>","ε″<sub>r</sub>"],
      ["μ<sub>r</sub>′","μ<sub>r</sub>″"],["α‴","α″"],["ε′","ε″"]]) {
    const z="曲线反映了"+good+"的变化。";
    assert.equal(P.accept("The curve shows the evolution of "+good+".",z,z.replace(good,bad)),false,bad);
  }
  const letter="The values of μ<sub>r</sub><sup>′′</sup> are reported.";
  assert.ok(!P.inspect(letter,"报告了μ″<sub>r</sub>的数值。").includes("prime"));
  assert.ok(P.inspect(letter,"报告了μ′<sub>r</sub>的数值。").includes("prime"));
  assert.ok(!P.inspect("The sample's length is 25 μm.","样品长度为25 μm。").includes("prime"));
  assert.ok(P.accept(source,ok.replace("ε′","ε″"),ok,{},true));
});
test("repair complex components only for the same pair and the same signed expression",()=>{
  const src="We measured ε′ − jε″ and μ′ + jμ″.";
  assert.equal(edit(src,"测量了ε″ − jε′和μ′ + jμ′。"),"测量了ε′ − jε″和μ′ + jμ″。");
  assert.equal(edit(src,"测量了ε − jε和μ + jμ。"),"测量了ε′ − jε″和μ′ + jμ″。");
  for (const z of ["测量了ε′ + jε′。","测量了ε′ − jμ′。","测量了ε″和ε′。","测量了μ′ + jμ′<sub>r</sub>。"])assert.equal(edit(src,z),z);
  const repeated="测量了ε′ − jε′和ε′ − jε。";
  assert.equal(edit(src,repeated),repeated);
  assert.equal(edit("The parameters are ε′ − jε″ and ε″ − jε′.","测量了ε′ − jε′。"),"测量了ε′ − jε′。");
  assert.equal(edit("The parameters are ε′ − jε″<sub>r</sub>.","测量了ε′ − jε′。"),"测量了ε′ − jε′。");
});
test("the value, subscript, unit and each complete numerical ratio travel together",()=>{
  const sample="The values were ρ<sub>Co</sub>=8.793 g/cm<sup>3</sup>, ρ<sub>Ni</sub>=8.920 g/cm<sup>3</sup>, with (104 + 128) ÷ 40 ≈ 5.8: 1.0 for the second sample.";
  const mask=T.maskFormulas(sample);
  assert.match(mask.input,/were ⟦ZFM0⟧, ⟦ZFM1⟧, with ⟦ZFM2⟧ for the second sample\./);
  const pieces=mask.pieces(mask.input).filter(x=>x.math);
  assert.equal(pieces[0].text,"ρ<sub>Co</sub> = 8.793 g/cm<sup>3</sup>");
  assert.equal(pieces[2].text,"(104 + 128) ÷ 40 ≈ 5.8: 1.0");
  assert.equal(mask.restore(mask.input,"数值为⟦ZFM1⟧和⟦ZFM2⟧。"),null);
  const source="The structure contains Fe<sub>3</sub> <sub>−x</sub>O<sub>4</sub>.";
  assert.equal(T.restore(source,"结构含Fe<sub>3−x</sub>O<sub>4</sub>。"),"结构含Fe<sub>3−x</sub>O<sub>4</sub>。");
  assert.equal(T.joinIndexFragments("R<sub>0</sub> <sub>1</sub>"),"R<sub>0</sub> <sub>1</sub>");
});
test("restore omissions in a contiguous labelled series only with sufficient matching evidence",()=>{
  const entry=(label,n)=>"ρ<sub>"+label+"</sub> = "+n+" g/cm<sup>3</sup>";
  const q=[entry("Co",8.7),entry("Fe",7.8),entry("Zn",7.1),entry("Si",2.3)];
  const text=a=>"各相密度（"+a.join("、")+"）。";
  const en="Measured densities ("+q.join(", ")+").";
  assert.equal(edit(en,text(q.slice(2))),text(q));
  assert.equal(edit(en,text([q[0],q[2],q[3]])),text(q));
  for(const subset of [[q[3]],[q[2],q[1]],[q[0],entry("Si",4.4)],[q[0],q[0]],[q[2],q[3].replace("cm","mm")]]) {
    assert.equal(edit(en,text(subset)),text(subset));
  }
  const other=text(q.slice(1))+"另有"+q[0];
  assert.equal(edit(en,other),other);
  assert.equal(edit(en+" A second measurement was "+q[0]+".",text(q.slice(1))),text(q.slice(1)));
});
test("bond identity must be unambiguous in the extracted passage",()=>{
  assert.equal(edit("The C=O and O-C=O peaks.","C––O和O-C––O峰。"),"C=O和O-C=O峰。");
  assert.equal(edit("A single C-O bond.","C––O峰。"),"C––O峰。");
  assert.equal(edit("The C=O and C–O signals.","C––O和C––O信号。"),"C––O和C––O信号。");
  assert.equal(edit("The C=O and C––O peaks.","C––O峰。"),"C––O峰。");
});
test("do not label crystallization as a biography or reserve introduction paragraphs as abstracts",()=>{
  const prose="The compound was obtained by the carbonization method. The crystallization degree was high.";
  assert.equal(P.biography(prose),false);
  const title="Humidity and the magnetic response of alloy films";
  const f=flow([[title,"Abstract","We measured a series of films under high humidity to assess the impact of changing temperatures and humidity.","1. Introduction",prose.repeat(6)]]);
  const meta=E._test.documentMeta(f,{documentTitle:title},[]);
  assert.equal(meta.describe(f.groups[2]).problem,"摘要");
  assert.equal(meta.describe(f.groups[4]).problem,"正文");
  const long=flow([[title,"I. Introduction",prose.repeat(5),"The oxide coating resists corrosion on an alloy foil. ".repeat(7)]]);
  const rects=[[1,2,300,19],[1,320,260,330],[1,330,260,470],[1,25,320,300]];
  long.groups.forEach((g,i)=>g.parts[0].block.rect=rects[i]);
  const doc=E._test.documentMeta(long,{documentTitle:title},[]);
  assert.equal(doc.describe(long.groups.at(-1)).problem,"摘要");
});
test("request cap applies across concurrent pages and reserves a late bio and a delayed title",async()=>{
  const env=environment();
  const title="Humidity and the magnetic response of alloy films";
  const bio="Wei Li received his doctorate in 2015. He is a professor at the university.";
  const src=[[title],["The surface was exposed to heat."],["The particles were wet."],[bio]];
  let requests=[],active=0,peak=0;
  const f=fixture(env,src,{mode:"openai",limit:2,all:true,review:async x=>{
    requests.push(x.section);peak=Math.max(peak,++active);await delay(10);active--;
    return reply(x.source===bio?"李伟于2015年取得博士学位，现任该校教授。":"湿度与合金薄膜的磁响应");
  }},9,title);
  const api={translate:async t=>reply(t===bio?"李伟取得博士学位。":t===title?"湿度和合金薄膜的磁性反应":"这是一段普通正文。")};
  const out=await Promise.all([2,3,1,4].map(p=>f.run(api,p)));
  assert.equal(f.quality.editorial.calls,2);
  assert.equal(peak,1);
  assert.ok(f.quality.editorial.skipped);
  assert.deepEqual(requests.sort(),["作者简介","论文标题"].sort());
  assert.equal(f.quality.editorial.accepted,2);
  assert.match(out[3][0],/2015/);
  assert.equal(f.quality.editorial.pending,0);
  f.editor.finish();
  assert.equal(env.E.ui.history()[0].name,title);
});
test("a verbatim review preserves full-width brackets around protected symbols and is not an edit",async()=>{
  assert.ok(E._test.sameDraft("（Fe<sub>3-x</sub>）","(Fe<sub>3−x</sub>)"));
  assert.ok(!E._test.sameDraft("Fe<sub>3-x</sub>","Fe<sub>3+x</sub>"));
  const s="The minimum reflection loss (RL<sub>min</sub>) was measured.";
  const t="测得最小反射损耗（RL<sub>min</sub>）。";
  for(const mode of ["openai","ollama"]) {
    const env=environment();
    const f=fixture(env,[[s]],{mode,all:true,review:true});
    const result=await f.editor.page(1,[s],[t],[{}],{
      check(){},progress(){},request:async(_model,_text,passage)=>reply("  "+passage.draft+"\n")
    });
    f.editor.finish();
    assert.equal(result[0],t);
    assert.equal(f.quality.editorial.calls,1);
    assert.equal(f.quality.editorial.changed,0);
    assert.equal(f.quality.editorial.accepted,0);
    assert.equal(env.E.ui.history()[0].items[0].status,"复核无变化");
  }
});
test("an optional error or failed proof service cannot cancel the valid first translation",async()=>{
  const settings={mode:"ollama",limit:12,all:true,review:async()=>{throw Error("PRIVATE_SERVICE_TOKEN");}};
  const env=environment(), f=fixture(env,[["It did not increase after annealing.","The result is given below."]],settings);
  const out=await f.run(once("退火后升高。"));
  assert.equal(out.length,2);
  assert.ok(f.quality.editorial.paused);
  assert.equal(f.quality.editorial.calls,1);
  assert.equal(f.quality.editorial.pending,1);
  f.editor.finish();
  const history=env.E.ui.history();
  assert.equal(history[0].items[0].issues.length,1);
  assert.doesNotMatch(JSON.stringify(history),/PRIVATE_SERVICE_TOKEN/);
  env.E.ui.clear();
  assert.equal(env.E.ui.history().length,0);
  const missing=fixture(env,[["It did not increase after annealing."]],{mode:"openai"});
  assert.equal((await missing.run(once("退火后升高。")))[0],"退火后升高。");
  assert.equal(missing.quality.editorial.unavailable,true);
  assert.equal(missing.quality.editorial.calls,0);
});
test("repair uses the selected primary service, restores markers and will not submit complete or private text",async()=>{
  const env=environment();
  const sentence="The measured response did not decrease after annealing.";
  const f=fixture(env,[[sentence,"The sample was heated.","A contact is listed at https://example.invalid/papers."]],{mode:"repair",limit:3});
  let n=0;const calls=[];
  const out=await f.run({translate:async(t,o)=>{
    calls.push(t);
    if(t===sentence){n++;return reply(n===1?"退火后测得的响应降低。":"退火后测得的响应未降低。")}
    return reply("对样品加热。"+(t.match(/⟦ZFM\d+⟧/g)||[]).join(""));
  }});
  assert.equal(n,2);
  assert.equal(calls.length,4);
  assert.equal(calls[3],sentence);
  assert.equal(out[0],"退火后测得的响应未降低。");
  assert.equal(f.quality.editorial.calls,1);
  assert.equal(f.quality.editorial.accepted,1);
  const withMarker="The Co<sub>3</sub>O<sub>4</sub> sample did not change.";
  const g=fixture(env,[[withMarker]],{mode:"repair"});
  let i=0;
  const z=await g.run({translate:async text=>{
    assert.ok(text.includes("⟦ZFM0⟧"));
    return reply(++i===1?"⟦ZFM0⟧样品发生了变化。":"⟦ZFM0⟧样品没有发生变化。");
  }});
  assert.equal(g.quality.editorial.calls,1);
  assert.equal(g.quality.editorial.accepted,1);
  assert.match(z[0],/Co<sub>3<\/sub>O<sub>4<\/sub>样品没有发生变化/);
});
test("ambiguous statements and URL passages do not go to a secondary service",async()=>{
  const env=environment();
  const f=fixture(env,[["Experimental permittivity (μ′, μ″) was measured.","Data at https://example.invalid/appendix.","Ask author@example.invalid for information."]],
    {mode:"openai",all:true,review:async()=>{throw Error("no");}});
  await f.run({translate:async t=>reply("测量了两个量。"+(t.match(/⟦ZFM\d+⟧/g)||[]).join(""))});
  assert.equal(f.quality.editorial.calls,0);
  assert.ok(f.quality.editorial.pending);
});
test("unexpected markup and a timed out review are discarded, but a cancellation is never swallowed",async()=>{
  const env=environment();
  const src="This sample has a high density.";
  for(const bad of ["<span>试样密度大。</span>","未完成".repeat(11000),"ZFM0材料", "可能的结果。"]) {
    const f=fixture(env,[[src]],{mode:"openai",all:true,review:async()=>reply(bad)});
    assert.equal((await f.run(once("该试样密度高。")))[0],"该试样密度高。");
    assert.equal(f.quality.editorial.accepted,0);
  }
  let aborted=false,cancel=false;
  const current=fixture(env,[[src]],{mode:"openai",all:true,review:(_,register)=>{
    register(()=>{aborted=true;});cancel=true;return new Promise(()=>{});
  }});
  current.job.check=()=>{if(cancel)throw Error("cancelled");};
  await assert.rejects(current.run(once("该试样密度高。")),/cancelled/);
  assert.ok(aborted);
});
test("bounded review history has no disk state or cross-document copies",async()=>{
  const env=environment();
  for(let i=0;i<26;i++){
    const f=fixture(env,[["The value did not change."]],{mode:"local"},i,"题名"+i);
    await f.run(once("数值变化。"));
    f.editor.finish();
  }
  const h=env.E.ui.history();
  assert.equal(h.length,24);
  assert.equal(h.at(-1).name,"题名2");
  env.E.ui.clear();
  assert.equal(env.E.ui.history().length,0);
});
test("simultaneous early jobs await one cache load, propagate cancellation and can retry after a cache failure",async()=>{
  const {Sch}=environment();
  let count=0,resolve;
  const lib={waitForDataLoad(name){assert.equal(name,"item");count++;return new Promise(done=>{resolve=done;});}};
  const waits=[1,2,3].map(()=>Sch.ready(lib,()=>{}));
  await delay(3);
  assert.equal(count,1);
  resolve();
  await Promise.all(waits);
  await assert.rejects(Sch.ready(lib,()=>{throw Error("cancelled");}),/cancelled/);
  lib.waitForDataLoad=()=>Promise.reject(Error("load failed"));
  await assert.rejects(Sch.ready(lib,()=>{}),/文库条目尚未加载/);
  lib.waitForDataLoad=()=>Promise.resolve();
  await Sch.ready(lib,()=>{});
});

test("a verbal expansion requires both the quantity name and a second exact equation",()=>{
  const source="For Gibbs free energy, ΔG equals ΔH minus T·ΔS (namely ΔG = ΔH-T × ΔS).";
  const draft="已知ΔG等于ΔH减去T·ΔS（即G = H-T × S）。";
  assert.equal(edit(source,draft),"吉布斯自由能变化量等于焓变减去温度与熵变的乘积，即ΔG = ΔH − T × ΔS。");
  assert.doesNotMatch(edit(source.replace("Gibbs free energy","this reaction"),draft),/吉布斯/);
  assert.doesNotMatch(edit(source.replace("ΔH-T","ΔH+T"),draft),/吉布斯/);
  assert.doesNotMatch(edit(source,draft,S.dictionary([],[["Gibbs free energy","吉布斯能"]])),/吉布斯自由能/);
});
test("a lost negative in a first sentence and reordered sample names fail review",()=>{
  const intro="The concentration did not increase after annealing. The samples were tested again.";
  assert.ok(P.inspect(intro,"退火后浓度升高。对样品再次测试。").includes("scope"));
  assert.ok(!P.inspect(intro,"退火后浓度保持不变。对样品再次测试。").includes("scope"));
  assert.ok(!P.inspect("It can not only increase the loss but also improve stability.","这既能增加损耗，又能提高稳定性。").includes("scope"));
  assert.ok(!P.accept("Fe and Ni were measured at 12 K and 18 K.","Fe、Ni分别在12 K和18 K下测试。","Ni、Fe分别在12 K和18 K下测试。"));
  assert.ok(!P.accept("The Fe and Ni concentrations increased.","Fe和Ni含量增加。","Fe和Cu含量增加。"));
  assert.ok(P.accept("The Fe and Ni concentrations increased.","Fe和Ni含量增加。","Fe、Ni的浓度均升高。"));
});
test("disambiguate EMA before expanding figure captions",()=>{
  const title="Figure 5. EMA performance of the samples.";
  const subject=[{text:"Electromagnetic wave-absorbing (EMA) materials are studied."}];
  assert.equal(edit(title,"图5. 试样的EMA性能。",S.dictionary(subject)),"图5. 试样的电磁波吸收性能。");
  assert.equal(edit(title,"图5. 试样的EMA性能。",S.dictionary(subject.concat({text:"The effective medium approximation (EMA) was used."}))),"图5. 试样的EMA性能。");
});

test("a phosphate conversion coating is distinct from protein phosphorylation",()=>{
  const en="Phosphated amorphous metal powders with a dense phosphating layer";
  const zh="磷酸化的非晶金属粉末具有致密的磷酸盐磷化层。";
  const result=edit(en,zh);
  assert.equal(result,"磷化的非晶金属粉末具有致密的磷化层。");
  assert.equal(edit(en,result),result);
  assert.equal(edit(en,zh,S.dictionary([], [["Phosphating","磷酸化"]])) ,zh);
  assert.equal(edit("Phosphorylated proteins on magnetic powders",zh),zh);
  assert.equal(edit("Phosphated nucleotides and proteins on magnetic powders",zh),zh);
  assert.equal(edit("Phosphated samples",zh),zh);
  assert.equal(edit("Zinc phosphate conversion of metal powders","磷酸锌溶液和磷酸盐层。"),"磷酸锌溶液和磷酸盐层。");
});

test("an inconsistent charge in the original is noted without rewriting either source",()=>{
  const ion="PO<sub>4</sub><sup>3−</sup>";
  const en="The surface contains "+ion+" ions. The peak corresponds to "+ion+".";
  const print="Cr^{3+}+3PO_{4}^{3+}=CrPO_{4}";
  const {editor,quality}=fixture(environment(),[[en]]);
  const rows=[{ok:true,printed:print,label:"",position:"左侧，距页顶约 56%"},
    {ok:true,printed:"Fe_{2}O_{3}=Fe_{2}O_{3}",label:"",position:"左侧"},
    {ok:false,printed:"",label:"(3)",position:"右侧，距页顶约 57%"}];
  editor.displays(6,rows);
  assert.equal(rows[0].printed,print);
  assert.deepEqual(Array.from(quality.editorial.displays),[6,6]);
  assert.match(E.summary(quality.editorial),/第 6 页的 2 处公式/);
  assert.equal(quality.editorial.calls,0);
  assert.equal(quality.editorial.changed,0);
  const concordance=S.chargeConcordance([{text:en}]);
  assert.match(concordance(print),/3−.*3\+.*保留/);
  assert.equal(concordance(print.replace("4}^{3+","4}^{3-")),undefined);
  assert.equal(concordance(print.replace("PO","SO")),undefined);
  assert.equal(concordance(print.replace("4}^{3+","4}^{2+")),undefined);
  assert.equal(S.chargeConcordance([{text:ion}])(print),undefined);
  assert.equal(S.chargeConcordance([{text:en+" "+ion.replace("−","+")}])(print),undefined);
  assert.equal(edit(en,"原稿中为"+ion+"和"+ion+"。"),"原稿中为"+ion+"和"+ion+"。");
});

test("formula notes in the local history are page-specific and isolated by document",()=>{
  const env=environment();
  const x=fixture(env,[["Isolated samples"]]),y=fixture(env,[["Other articles"]]);
  x.editor.displays(9,[{ok:false,printed:"",label:"(12)",position:"右侧，距页顶约 30%"}]);
  y.editor.displays(4,[{ok:true,printed:"x=1",label:"",position:"左侧"}]);
  x.editor.finish();y.editor.finish();
  const [b,a]=env.E.ui.history();
  assert.equal(b.items.length,0);
  assert.equal(a.items.length,1);
  assert.match(a.items[0].role,/\(12\)/);
  assert.match(a.items[0].source,/30%/);
  assert.equal(a.items[0].display,true);
  assert.equal(a.items[0].page,9);
});




