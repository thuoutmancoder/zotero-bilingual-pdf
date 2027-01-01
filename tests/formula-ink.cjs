"use strict";
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const test = require("node:test");

// Rounded PDF-space samples contain only display glyphs and classified
// strokes. No PDF, online translator, OCR worker or user profile is needed.
const samples = require("./fixtures/display-math.json");
let cloudCalls=0;
const env = vm.createContext({TextEncoder, FulltextProviders:{connect(){cloudCalls++;}}, XMLHttpRequest:class { constructor(){cloudCalls++;} }});
for (const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","text","reading","layout","formula-ink","equations"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src",name+".js"), "utf8"), env);
}
const ink = env.FulltextFormulaInk;
const equations = env.FulltextEquations;
const expected = [
  String.raw`H_{a}=4|K_{1}|/3\mu_{0}M_{s}`,
  String.raw`\varepsilon_{eff}^{MG}=\varepsilon_{1}\frac{(2\varepsilon_{1}+\varepsilon_{2})+2\nu(\varepsilon_{2}-\varepsilon_{1})}{(2\varepsilon_{1}+\varepsilon_{2})-\nu(\varepsilon_{2}-\varepsilon_{1})}`,
  String.raw`Z_{in}=Z_{0}(\mu_{r}/\varepsilon_{r})^{1/2}\tanh[j(2\pi fd/c)(\mu_{r}/\varepsilon_{r})^{1/2}]`,
  String.raw`RL=20\log_{10}\left|\frac{Z_{in}-Z_{0}}{Z_{in}+Z_{0}}\right|`,
  String.raw`d_{m}=\frac{n\lambda}{4}=\frac{nc}{4f_{m}\sqrt{|\mu_{r}|\varepsilon_{r}||}}(n=1,3,5.)`,
  String.raw`Z=|Z_{in}/Z_{0}|`,
  String.raw`\alpha=\sqrt{2}\pi fc^{-1}\sqrt{\sqrt{(\varepsilon^{\prime}\mu^{\prime\prime}+\varepsilon^{\prime\prime}\mu^{\prime})^{2}+(\varepsilon^{\prime}\mu^{\prime}-\varepsilon^{\prime\prime}\mu^{\prime\prime})^{2}}+\varepsilon^{\prime\prime}\mu^{\prime\prime}-\varepsilon^{\prime}\mu^{\prime}}`
];
function page(s) {
  let at = 0;
  const lines = s.lines.map(l=>({...l, size:8, equation:true,
    glyphBoxes:s.glyphs.slice(at,at+=l.length)}));
  lines.push({text:s.number,rect:s.numRect,size:8});
  return {width:595.28,height:793.7,lines,blocks:[],mathInk:{frames:[s.rect],marks:s.marks},
    equationRegions:[{role:"formula",rect:s.rect,latex:String.raw`Zmathrm_{\mathrm{i n}}=X`}]};
}
const recognize = l=>equations.recognizePage(l,()=>new Uint8Array(1),1,{}, {enabled:true,cloud:true});
const radicalSample=require("./fixtures/font-radicals.json");

// Real display glyphs, rounded to 0.001 pt. These tests run the public
// equation pipeline, including band assignment and the safety checks.
const printSamples=require("./fixtures/print-math.json");
function printLayout(i) {
  return {width:595,height:794,blocks:[],...structuredClone(printSamples[i])};
}
const printExpected=[
  [String.raw`\Delta G=\Delta G_{H_{2},oxidation}^{o}+2RT\ln p_{H_{2}O(g)}-2RT\ln p_{H_{2}(g)}-RT\ln p_{O_{2}(g)}`],
  [String.raw`K=\frac{4\pi\sqrt{\mu\varepsilon}\sin\frac{\delta_{\varepsilon}+\delta_{\mu}}{2}}{c\cos\delta_{\varepsilon}\cos\delta_{\mu}}`,
   String.raw`M=\frac{4\mu^{\prime}\cos\delta_{e}\varepsilon^{\prime}\cos\delta_{m}}{(\mu^{\prime}\cos\delta_{e}-\varepsilon^{\prime}\cos\delta_{m})^{2}+[\tan(\frac{\delta_{m}}{2}-\frac{\delta_{e}}{2})]^{2}(\mu^{\prime}\cos\delta_{e}+\varepsilon^{\prime}\cos\delta_{m})^{2}}`],
  [String.raw`P_{e}^{inter}=\frac{(\pi d_{e}B_{m})^{2}}{\beta\rho}f^{2}=C_{e}^{inter}B_{m}f^{2};`,
   String.raw`P_{e}^{cl}=\frac{(\pi d_{e}^{\prime}B_{m})^{2}}{20\rho^{\prime}}f;`],
  [String.raw`R=20\operatorname{Log}_{10}|\Gamma|\,\mathrm{dB}.`]
];
const local=l=>equations.recognizePage(l,null,1,{}, {enabled:true,cloud:false});
for(const [i,desc] of ["stacked chemical indices and two control-coded minus signs",
  "two adjacent clipped displays with nested fractions and split brackets",
  "overlapping super- and subscripts, primes and unequal exponents",
  "bitmap logarithm, absolute value and a text unit"].entries()){
  test("printed symbols reconstruct "+desc,async()=>{
    const l=printLayout(i);
    l.mathInk.print.reverse();
    l.mathInk.marks.reverse();
    const result=await local(l);
    assert.deepEqual(Array.from(result,eq=>eq.latex),printExpected[i]);
    for(const eq of result){
      assert.ok(eq.form?.em && !eq.fragmented && eq.html.includes("<math"));
      assert.equal(eq.latex,eq.form.latex);
      assert.doesNotMatch(eq.html,/[\uFFFD\u0002]/);
    }
    if(i===0)assert.match(result[0].html,/eq-below/);
    if(i===1) {
      assert.ok(result[0].eraseRect[3]<result[1].eraseRect[1]);
      assert.equal(result[1].html.split("<mfrac>").length-1,3);
      assert.equal(result[1].lines.some(l=>l.text==="4 cos cos"),true);
    }
    if(i===3)assert.match(result[0].html,/<msub><mrow>.*Log.*<\/mrow><mrow class="eq-small">/);
  });
}

test("different identifiers, variable names, exponents and page offsets are taken from the glyphs",async()=>{
  const l=printLayout(2);
  const shift=(r,start=0)=>{r[start]+=12;r[start+2]+=12;r[start+1]+=16;r[start+3]+=16;};
  for(const row of l.lines){
    shift(row.rect);
    for(const g of row.glyphBoxes)shift(g,1);
  }
  for(const g of l.mathInk.marks)shift(g,1);
  for(const g of l.mathInk.print){
    g[1]+=12;g[3]+=12;g[2]+=16;
    if(g[0]==="P")g[0]="Q";
    if(g[0]==="2" && g[4]<6)g[0]="3";
  }
  const result=await local(l);
  assert.equal(result[0].latex,printExpected[2][0].replace("P","Q").replaceAll("^{2}","^{3}"));
});

test("do not manufacture a missing bracket, a mask or a control-coded operator",async()=>{
  for(const [index,f] of [
    [0,m=>m.print.splice(m.print.findIndex(g=>g[0]==="−"),1)],
    [1,m=>m.marks.splice(m.marks.findIndex(g=>g[0]==="[top"),1)],
    [3,m=>m.bitmaps.find(g=>g[0]==="o")[0]="?"],
    [3,m=>m.bitmaps.splice(m.bitmaps.findIndex(g=>g[0]==="|"),1)]
  ]){
    const l=printLayout(index);f(l.mathInk);
    const res=await local(l);
    assert.ok(!res.some(e=>e.form?.em && (index!==1 || e.number==="(3)")));
  }
});

test("a forbidden rectangle cannot be erased when a recovered bitmap expression is wider",async()=>{
  const l=printLayout(3);
  l.regions=[{role:"figure",rect:[120,99,134,110]}];
  const result=await local(l);
  assert.equal(result.some(e=>e.form?.em),false);
});

test("a tag placed below a long reaction cannot erase the part reaching past its left edge",async()=>{
  const run=(text,rect,equation=true)=>({text,rect,size:9,equation,
    glyphBoxes:[[text[0],rect[0],rect[1],rect[0]+6,rect[3]]]});
  const head=run("ΔG = ΔG<sup>o</sup>",[303,274,344,284]);
  const tail=run("<sub>H2,</sub> <sub>oxidation</sub> + 2RT lnp<sub>H2O(g)</sub>",[341,275,543,287]);
  const tag=run("(7)",[534,290,544,299],false);
  const where=run("where ΔG<sup>o</sup>",[303,309,346,319],false);
  const next=run("=2G<sub>1</sub>",[344,309,414,322]);
  const layout={width:595,height:782,blocks:[],lines:[head,tail,tag,where,next]};
  const result=await equations.recognizePage(layout,null,1,{}, {enabled:true,cloud:false});
  const q=layout.displayBands.find(b=>b.number==="(7)");
  assert.ok(q.fragmented && q.lines.includes(tail) && q.eqRect[2]>=543);
  assert.ok(!q.lines.includes(where) && !q.lines.includes(next));
  assert.equal(result.some(b=>b.number==="(7)"),false);
});
function radicalPage(){
  const sample=structuredClone(radicalSample);
  return {...sample,width:544,height:743,blocks:[]};
}
test("a TeX font with two out-of-order radicals supplies both scopes and native indices",async()=>{
  const layout=radicalPage();
  layout.mathInk.roofs.reverse();
  const [eq]=await recognize(layout);
  assert.equal(eq.number,"(15)");
  assert.equal(eq.latex,"Z_{in}=Z_{0}\\sqrt{\\mu_{r}/\\varepsilon_{r}}\\tanh[j(2\\pi fd/c)\\sqrt{\\mu_{r}\\varepsilon_{r}}]");
  assert.equal(eq.html.match(/class="eq-over"/g).length,2);
  assert.equal(eq.html.match(/<msub>/g).length,6);
  assert.ok(eq.box[3]<99);
  assert.equal(cloudCalls,0);
});
test("renumbered and shifted radicals follow glyph positions, without a paper or symbol lookup",async()=>{
  const layout=radicalPage();
  const num=layout.lines.at(-1);
  num.text="(42)";
  for(const line of layout.lines){
    line.rect=line.rect.map((v,i)=>v+(i%2?59:12));
    for(const g of line.glyphBoxes){
      if(g[0]==="Z")g[0]="X";
      for(let k=1;k<5;k++)g[k]+=k%2?12:59;
    }
  }
  layout.mathInk.roofs=layout.mathInk.roofs.map(([x,y,r])=>[x+12,y+59,r+12]);
  const [eq]=await recognize(layout);
  assert.equal(eq.number,"(42)");
  assert.ok(eq.latex.startsWith("X_{in}=X_{0}\\sqrt"));
});
test("a broken roof, ambiguous stroke or missing hook cannot erase an unframed equation",async()=>{
  for(const change of [p=>p.mathInk.roofs.splice(3,2),p=>p.mathInk.marks.push(["?",94,82,100,83]),
      p=>p.lines.splice(p.lines.findIndex(l=>l.text==="√"),1),p=>p.mathInk.roofs.pop()]){
    const layout=radicalPage();change(layout);
    const result=await equations.recognizePage(layout,null,1,{}, {enabled:true,cloud:false});
    assert.equal(result.length,0);
    assert.ok(layout.displayLines.has(layout.lines.at(-1)));
  }
});
test("an OCR region including the previous citation cannot expand a native equation",async()=>{
  const layout=radicalPage();
  const prose={text:"equations [78]:",size:8,rect:[39,64,97,72.84]};
  layout.lines.unshift(prose);
  layout.blocks.push({rect:[39,53.5,505.26,72.84],lines:[prose]});
  layout.equationRegions=[{role:"formula",rect:[37,63,185.4,91.3],
    latex:"\\begin{aligned}\\mathrm{equations~[78]}\\\\Z=\\sqrt{a}\\sqrt{b}\\end{aligned}"}];
  const [eq]=await recognize(layout);
  assert.equal(eq.mixedHint,true);
  assert.ok(eq.eraseRect[1]>prose.rect[3]);
  assert.ok(!layout.displayLines.has(prose));
  assert.equal(eq.latex.match(/\\sqrt/g).length,2);
  assert.doesNotMatch(eq.html,/equations|78/);
});
for (const [i,s] of samples.entries()) {
  test("ordered layout and native math survive conflicting OCR "+s.number, async ()=>{
    const result = await recognize(page(s));
    assert.equal(result.length,1);
    const e = result[0];
    assert.equal(e.latex,expected[i]);
    assert.match(e.html,/<math /);
    assert.doesNotMatch(e.html,/object Object|mathrm|�/);
    assert.ok(e.eraseRect[1]<=s.rect[1] && e.eraseRect[3]>=s.rect[3]);
    assert.equal(cloudCalls,0);
    const fromReordered=ink.read({number:"(31)",size:8,lines:[{glyphBoxes:[...s.glyphs].reverse()}]},
      {frames:[s.rect],marks:[...s.marks].reverse()});
    assert.equal(fromReordered.latex,expected[i]);
    if(i===1)assert.match(e.html,/<msubsup>/);
    if(i===4)assert.equal(e.html.split("|").length-1,4);
    if(i===6)assert.equal(e.html.split("√").length-1,3);
  });
}
test("ambiguous paths, unpaired bars and unmapped glyphs leave original visible", async ()=>{
  for (const i of [2,3,4,6]) {
    const l = page(structuredClone(samples[i]));
    l.mathInk.marks[0][0]="?";
    assert.equal((await recognize(l)).length,0);
  }
  const broken = page(structuredClone(samples[5]));
  broken.mathInk.marks.pop();
  assert.equal((await recognize(broken)).length,0);
  const invalid = page(structuredClone(samples[0]));
  invalid.lines[0].glyphBoxes[0][0]="<img>";
  assert.equal((await recognize(invalid)).length,0);
  const missing=page(structuredClone(samples[2]));
  missing.equationRegions[0].latex=expected[2];
  missing.mathInk.marks=missing.mathInk.marks.filter(m=>m[0]!=="π");
  assert.equal((await recognize(missing)).length,0);
  assert.equal(cloudCalls,0);
});
test("native form recognition requires an actual clip and native equation lines", ()=>{
  const s=samples[0], e={number:s.number,size:8,lines:[{glyphBoxes:s.glyphs}]};
  assert.equal(ink.read(e,{frames:[],marks:[]}),undefined);
  for (const key of ["ocr","tableCell","rotation"]) {
    assert.equal(ink.read({...e,lines:[{...e.lines[0],[key]:true}]},page(s).mathInk),undefined);
  }
});
test("corrupt macros require corroboration from the native variable", ()=>{
  const {validateLatex,reconcileWithNative}=equations._test;
  const bad=String.raw`Zmathrm_{\mathrm{i n}}=Z_{0}`;
  assert.equal(validateLatex(bad),null);
  assert.equal(validateLatex("Zmathrmin=Z_0"),null);
  assert.equal(reconcileWithNative(bad,{lines:[{text:"K = Z"}]}),null);
  assert.equal(reconcileWithNative(bad,{lines:[{text:"Z = Z"}]}),String.raw`Z_{\mathrm{i n}}=Z_{0}`);
  assert.equal(validateLatex(String.raw`K=\sqrt[[object Object]]{1}`),null);
  assert.equal(validateLatex(String.raw`\mathrm{RL}=20\log_{10}x`),String.raw`\mathrm{RL}=20\log_{10}x`);
});
test("only slender rectangular paths qualify as fraction rules or fences", ()=>{
  const classify=env.PDFLayout._test.mathPath;
  const p=(w,h)=>classify([0,0,0,1,w,0,1,w,h,1,0,h,4],[0,0,w,h],[0,0,w,h]);
  assert.equal(p(24,.35),"frac");
  assert.equal(p(.42,15),"|");
  assert.equal(p(20,20),"?");
});

