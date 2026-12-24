const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
function load() {
  const prefs=new Map();
  const context = vm.createContext({TextEncoder, URL,
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})},
    Zotero:{Prefs:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v)},Promise:{delay}}});
  for (const name of ["fonts","text","reading","layout","flow","links","composition","scheduler","integrity","translation"])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),context);
  return context;
}
const {PDFLayout:L,FulltextReading:R,FulltextFlow:F,FulltextLinks:H,FulltextText:T,FulltextComposition:C}=load();
const line=(text,x,y,w=220)=>({text,size:10,rect:[x,y,x+w,y+9],bold:false,italic:false,
  paragraphEnd:false,equation:false,glyphBoxes:[[text[0],x,y,x+4,y+9]]});
const no=new Set();
test("a broken radical has to meet its own radicand on the same baseline",()=>{
  const a=line("The recorded value was √̅̃μ̅",20,80,101);
  const b=line("(ω) under the same conditions.",122,80,100);
  const merged=R.inlineRows([a,b],no,no);
  assert.equal(merged.length,1);assert.equal(merged[0].text,"The recorded value was √μ̃(ω) under the same conditions.");
  assert.equal(R.inlineRows([a,b],new Set([a]),no).length,2);
  assert.equal(R.inlineRows([a,{...b,rect:[122,90,222,99]}],no,no).length,2);
});
test("a badge letter over a symbol is retained and does not squeeze the translated heading",()=>{
  const icon=line("*",23,80,12);icon.rect[3]=92;
  const label=line("S Supporting Information",26,82,107);
  label.glyphBoxes=[["S",26,83,30,89],["S",39,82,44,91],["u",44,82,49,91]];
  const b=L.groupsForPage([icon,label],600,800,no);
  assert.equal(b.length,1);assert.equal(b[0].text,"Supporting Information");
  assert.equal(b[0].box[0],39);assert.ok(b[0].box[3]-b[0].box[1]>10);
  assert.equal(T.label(b[0].text,"zh-CN"),"补充材料");
  assert.equal(R.inlineRows([label],no,no)[0],label);
});
test("protect table cells and give sidebar keywords independent rows with a consistent width",()=>{
  const ls=["Keywords:","Nanoparticles","Soft magnets","Absorption loss"].map((s,i)=>line(s,40,210+12*i,s.length*4));
  const map=R.keywordRows(ls,600,no,no);
  assert.equal(map.size,4);assert.equal(new Set(map.values()).size,1);
  assert.equal(R.keywordRows(ls,600,new Set([ls[2]]),no).size,0);
  assert.equal(R.keywordRows([...ls,line("Other words",83,223)],600,no,no).size,0);
});
test("a decimal with a unit continues the paragraph, actual numbered headings stay separate",()=>{
  for(const v of ["6.8 GHz at a thickness","217.36 MPa loads","14.6 Oe.","2.4 μm"])assert.ok(R.startsMeasurement(v),v);
  for(const v of ["6.8 General methods","3.6. Static properties","2.5 Absorption","3.1 Morphology"])assert.ok(!R.startsMeasurement(v),v);
  const groups=s=>L.groupsForPage([line("The measured bandwidth was",18,70),line(s,18,82)],600,800,no);
  assert.equal(groups("6.8 GHz at a thickness of two millimeters.").length,1);
  assert.equal(groups("6.8 General methods").length,2);
});
test("font-specific mappings cannot change ordinary zero or a byte in a different subset",()=>{
  assert.ok(L.texMinus("GEXWYF+TeX_CM_Maths_Symbols",0));
  assert.ok(!L.texMinus("GEXWYF+TeX_CM_Maths_Symbols",1));
  assert.ok(!L.texMinus("GEXWYF+CharisSIL",0));
  assert.equal(L._test.decodeGlyphName("/C29","ABCDEF+AdvP4C4E74"),"≫");
  assert.notEqual(L._test.decodeGlyphName("/C29","Times"),"≫");
});
test("a resized solid Type 3 minus is distinct from a stripe, fraction rule or corrupted bitmap",()=>{
  const minus=(a,x,y,w,h,bits)=>Buffer.from(a+" 0 "+x+" "+y+" "+(x+w)+" "+(y+h)+" d1\nq\n"+
    w+" 0 0 "+h+" "+x+" "+y+" cm\nBI\n/W "+w+"\n/H "+h+
    "\n/BPC 1\n/IM true\nID\n"+bits+"\nEI\nQ\n","latin1");
  const ok=L._test.bitmapMinus;
  assert.ok(ok(minus(43,5,12,32,3,"\0".repeat(12))));
  assert.ok(ok(minus(60,6,18,48,4,"\0".repeat(24))));
  assert.ok(!ok(minus(43,5,12,32,3,"\0".repeat(11)+"\x01")));
  assert.ok(!ok(minus(43,5,0,32,3,"\0".repeat(12))));
  assert.ok(!ok(minus(43,5,12,32,3,"\0".repeat(10))));
  assert.ok(!ok(minus(43,5,12,32,12,"\0".repeat(48))));
});
test("a lead-in before a path-drawn inline equation can be translated without replacing its operator",()=>{
  const a=line("where Z<sub>0</sub> <sub>=</sub>",20,45,58);
  a.glyphBoxes=Array.from("whereZ0=",(c,i)=>{
    const x=20+i*6+(i>4?4:0);
    return [c,x,45,x+5,54];
  });
  const b=line("is the impedance of free space",166,45,130);
  const blocks=L.groupsForPage([a,b],600,790,no);
  assert.equal(blocks[0].text,"where");assert.ok(blocks[0].box[2]<a.glyphBoxes[5][1]);
  assert.equal(blocks.at(-1).text,b.text);
  assert.equal(T.label("where","zh-CN"),"其中");
  assert.equal(T.label("where the value is","zh-CN"),undefined);
});
test("a chemical object can finish prose but a numbered equation cannot",()=>{
  const a=line("The particles were synthesized with",10,80);
  const b={...line("Fe<sub>3</sub>O<sub>4</sub>.",10,92,35),equation:true};
  R.resolveProse([a,b],no,no,[line("(7)",250,92,12)]);
  assert.equal(b.equation,true);
  R.resolveProse([a,b],no,no,[]);
  assert.equal(b.equation,false);
});
test("retain the variable while sending the adjacent noun and preposition for translation",()=>{
  assert.match(T.maskFormulas("The attenuation constant(α) was calculated.").input,/constant\(⟦ZFM0⟧\)/);
  assert.match(T.maskFormulas("The coefficient(C<sub>0</sub>)is changed.").input,/coefficient \(⟦ZFM0⟧\) is/);
  assert.match(T.maskFormulas("The effect of the -CH bond decreases.").input,/of the /);
  assert.equal(T.maskFormulas("We find Al(OH)<sub>3</sub> in solution.").input,"We find ⟦ZFM0⟧ in solution.");
  assert.equal(T.maskFormulas("We find PBR ≫ 1 in a sample.").input,"We find ⟦ZFM0⟧ in a sample.");
});
test("a continued caption may cross pages but cannot jump a new heading",()=>{
  const block=(t,y)=>({...line(t,30,y,510),lines:[line(t,30,y,510),line("body",30,y+12,510)]});
  const page=blocks=>({layout:{width:600,height:800,blocks},texts:blocks.map(b=>b.text)});
  const a=page([block("Figure 5. A study of the structure. Reproduced with permission",718)]);
  const b=block("from the original article by the same authors.",63);
  assert.ok(F.plan([a,page([b])]).seams.some(s=>s.kind==="caption"));
  assert.equal(F.plan([a,page([{...block("Introduction",32),bold:true},b])]).seams.length,0);
});
test("reserve each local citation before transferring spare numbered links across the page break",()=>{
  const parts=[{number:0},{number:1}],texts=["一种方法[41]。另一种方法[41]。结果如下<sup>12</sup>。","研究[41]。"];
  const moved=H._test.distributeCitations(parts,texts,[{from:0,text:"[41]"},{from:1,text:"[41]"},
    {from:1,text:"[41]"},{from:1,text:"12"},{from:1,text:"37"}]);
  assert.deepEqual(Array.from(moved,m=>m.to),[0,0]);
  assert.equal(moved[0].range.start,texts[0].lastIndexOf("[41]"));
  assert.equal(moved[1].range.start,T.plain(texts[0]).indexOf("12"));
  assert.equal(H._test.distributeCitations(parts,["厚度为12 mm。",""],[{from:1,text:"12"}]).length,0);
});
test("a log ratio uses local baselines for the exponent and index, in either paint order",()=>{
  const value="The loss is 10log<sub>10</sub><sup>(B319/B03)</sup> after the measurement.";
  const glyph=(letter,x,y=18,w=4,h=6)=>[letter,x,y,x+w,y+h];
  const g=[glyph("(",10),glyph("B",14),glyph("3",18,16,2,4),glyph("1",18,20.5,2,4),
    glyph("9",20,20.5,2,4),glyph("/",22),glyph("B",26),glyph("0",30,20.5,2,4),
    glyph("3",30,16,2,4),glyph(")",32)];
  const read=boxes=>R.inlineRows([{...line(value,10,25),glyphBoxes:boxes}],no,no)[0].text;
  assert.match(read(g),/B<sub>19<\/sub><sup>3<\/sup>\/B<sub>0<\/sub><sup>3<\/sup>/);
  assert.equal(read(g.map(([c,x])=>glyph(c,x))),value);
  assert.equal(read([...g,...g]),value);
  const expr="A<sub>9</sub> = A<sub>3</sub><sup>2</sup> + A<sub>4</sub><sup>2</sup> +2A<sub>3</sub>A<sub>4</sub>cos(θ)";
  assert.equal(T.maskFormulas("We find "+expr+" after interference.").input,"We find ⟦ZFM0⟧ after interference.");
});
test("a cross-page equality follows its operand but never a sentence or caption",()=>{
  const page=(text,x,y)=>{
    const b={...line(text,x,y,244),rect:[x,y,x+244,y+34],
      lines:[0,1,2].map(k=>line(text,x,y+12*k,244))};
    return {texts:[text],layout:{width:600,height:800,blocks:[b]}};
  };
  const first="After comparing the two reflected waves, the combined amplitude is A<sub>12</sub>";
  const next=page("= A<sub>1</sub><sup>2</sup> + A<sub>2</sub><sup>2</sup> after interference at the interface. This term determines the loss.",32,53);
  assert.equal(F.plan([page(first,307,715),next]).groups.length,1);
  assert.equal(F.plan([page(first+".",307,715),next]).groups.length,2);
  assert.equal(F.plan([page("Figure 3. "+first,307,715),next]).groups.length,2);
});
test("empty provider outputs cannot silently erase a page",async()=>{
  const p=F.plan([{texts:["A full sentence."]}]);
  const run=F.translator(p,async()=>["  "]);
  await assert.rejects(run(0,{check(){}}),/译文为空/);
  const b={text:"Body text.",lines:[{}]};
  const layout={blocks:[b],unplaced:[]};
  const noFit={place(){return null;}};
  assert.equal(C.plan(layout,[""],noFit).replacements.length,0);
  assert.equal(C.plan(layout,["完整译文。"],noFit).retained,1);
  b.flowGroup={parts:[{},{}]};
  assert.equal(C.plan(layout,[""],noFit).replacements.length,1);
  assert.throws(()=>C.plan(layout,[],noFit),/数量/);
  assert.match(C.summary({numericReview:[9,2,2],placementReview:[4]}),/2、9.*4/);
});
const job=()=>({check(){},report(){},quality:{batchHits:0,fallbackBlocks:0},maxConcurrentRequests:1});
test("per-page request limits include batched requests and retries preserve result order",async()=>{
  const {FulltextTranslation:A}=load();let running=0,peak=0,called=0;
  const src=Array.from({length:32},(_,i)=>"This is the experimental description for sample "+i+".");
  const api={async translateBatch(payload){
    peak=Math.max(peak,++running);called++;await delay(8);running--;
    return {status:"success",result:JSON.stringify(payload.map(p=>({id:p.id,text:"这是实验样品的描述"+p.text.match(/\d+/)[0]+"。"})))};
  }};
  const j=job();
  const output=await A.page(api,{langto:"zh-CN",service:"qa"},src,1,1,j);
  assert.equal(peak,1);assert.equal(called,3);assert.equal(j.quality.batchHits,32);
  assert.deepEqual(Array.from(output,t=>+t.match(/\d+/)[0]),src.map((s,i)=>i));
});
test("a dropped decimal forces one single retry and unresolved values are reported by page",async()=>{
  const {FulltextTranslation:A}=load();
  const m=A._test.missingDecimals;
  assert.ok(!m("Reading 0.230 at 1.0 seconds.","1秒时为0.23。"));
  assert.ok(m("Reading 0.23 at 0.23 seconds.","0.23秒时。"));
  assert.ok(m("Minimum loss of −12.2 dB.","最小损耗为12.2 dB。"));
  assert.ok(!m("Range 1.2–3.4.","范围为1.2至3.4。"));
  const api={translateBatch:async()=>({status:"success",result:JSON.stringify([
    {id:0,text:"这次测量得到了很好的结果。"},{id:1,text:"这是一个很好的样本。"}])}),
    translate:async()=>({status:"success",result:"测量取得了很好的结果。"})};
  const j=job();
  await A.page(api,{service:"qa",langto:"zh-CN"},["The current reading of 1.23 was excellent.","This is a very good sample."],4,6,j);
  assert.equal(j.quality.fallbackBlocks,1);assert.equal(j.quality.batchHits,1);
  assert.deepEqual(Array.from(j.quality.numericReview),[4]);
});
test("a service on cooldown yields the only transport slot to another provider",async()=>{
  const {FulltextTranslation:A,Zotero}=load();
  Zotero.Prefs.set("bilingualPDF.requestLimit",1);
  const calls=[];
  const good={status:"success",result:"这是一句完整的译文。"};
  const sample=["The first sentence was extracted from a test paper."];
  const limited={async translate(){
    calls.push("limited");
    return calls.length===1?{status:429}:good;
  }};
  let wake;
  const started=new Promise(resolve=>{wake=resolve;});
  const one=job();
  one.report=s=>{if(s.includes("限流"))wake();};
  const first=A.page(limited,{service:"slow",langto:"zh-CN",itemID:1},sample,1,1,one);
  await started;
  const second=A.page({async translate(){calls.push("independent");return good;}},
    {service:"other",langto:"zh-CN",itemID:2},sample,1,1,job());
  await Promise.all([first,second]);
  assert.deepEqual(calls,["limited","independent","limited"]);
});
test("a rate-limited batch enters cooldown before any fallback can start",async()=>{
  const {FulltextTranslation:A}=load();
  const start=Date.now();let elapsed=Infinity;
  const api={async translateBatch(){return {status:429};},async translate(){
    elapsed=Math.min(elapsed,Date.now()-start);
    return {status:"success",result:"这里是有效的翻译结果。"};
  }};
  const j=job();
  await A.page(api,{service:"slow",langto:"zh-CN"},["An experimental procedure.","A second procedure."],1,1,j);
  assert.ok(elapsed>=975 && Number.isFinite(elapsed),elapsed);
  assert.equal(j.quality.fallbackBlocks,2);
});
