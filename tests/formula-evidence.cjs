"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const ctx=vm.createContext({TextEncoder,URL});
for(const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","inline-math","text","printed-math","equations",
    "reading","recognition","document-ai","layout","verification"])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),ctx,{filename:name+".js"});
const {FulltextText:T,FulltextEquations:E,FulltextAI:A,PDFLayout:L,FulltextVerification:V}=ctx;
const Q=E._test;
function row(text,x=108,y=200,extra={}) {
  const chars=Array.from(T.plain(text));
  return {text,rect:[x,y,x+5*chars.length,y+10],size:10,
    glyphBoxes:chars.map((c,i)=>[c,x+i*5,y,x+i*5+4.8,y+10]),
    equation:T.isEquation(text),...extra};
}
const page=(lines,regions=[])=>({lines,blocks:[],width:600,height:800,refLines:[],regions});
const read=p=>E.recognizePage(p,()=>assert.fail("offline test attempted an upload"),1,{check(){}},{enabled:true});
const formula=(latex,rect=[100,198,165,213],score=.91)=>({rect,role:"formula",latex,score});

test("negative exponents stay with their parenthesized or single-letter bases",()=>{
  const raw=p=>p.pieces.map(g=>g.text).join("");
  for(const expr of ["μ″(μ′) <sup>−2</sup>f <sup>−1</sup>","f <sup>-1</sup>(μ′) <sup>−2</sup>μ″",
       "f\u2009<sup>-1</sup>(μ′)\u00a0<sup>−2</sup>μ″"]){
    for(const input of ["图5给出了"+expr+"的变化[21]。","Value: "+expr+"."]){
      for(const hint of [undefined,{role:"caption"},{wrapPlan:{words:1}}]){
        const groups=Array.from(T.presentation(input,hint));
        assert.equal(groups.map(raw).join(""),T.plain(input));
        for(const term of expr.matchAll(/(?:\(μ′\)|f)\s<sup>[−-]\d<\/sup>/gu)){
          const body=T.plain(term[0]);
          const item=groups.find(p=>p.math && raw(p).includes(body));
          assert(item?.pieces.some(x=>x.tag==="sup" && x.text===body.slice(-2)),body);
        }
      }
    }
  }
  for(const body of ["(d) <sup>18</sup>O","(b) <sup>16</sup>O","(a) <sup>1–4</sup>","draft <sup>−2</sup>"]){
    const input="如图中的样品"+body+"所示，还应考虑多种其他因素的影响。";
    assert(!Array.from(T.presentation(input)).some(p=>p.math && raw(p).includes(T.plain(body.split("</sup>")[0]+"</sup>"))),body);
  }
});

test("a short coefficient and raised power of ten share one display span",()=>{
  const raw=p=>p.pieces.map(g=>g.text).join("");
  for(const sample of ["1 × 10<sup>3</sup>","1 × 10<sup>4</sup>","(4.135-7.90) × 10<sup>−3</sup>","(1.414-0.345) × 10<sup>−3</sup>"]){
    const lead="所测磁导率为", tail=sample[0]==="1"?"μ/1 kHz":"";
    const input=lead+sample+tail+"，另见文献[12]，实验条件保持不变。";
    for(const hint of [undefined,{role:"caption"},{wrapPlan:{words:1}}]){
      const group=Array.from(T.presentation(input,hint));
      assert.equal(group.map(raw).join(""),T.plain(input));
      const part=group.find(p=>p.math && raw(p)===T.plain(sample));
      assert(part && part.pieces.at(-1).tag==="sup",sample);
    }
    const lock=T.protectedCuts(input);
    for(let i=1;i<T.plain(sample).length;i++)assert(lock.has(lead.length+i),sample);
  }
  const sequence="图中展示了1 × 10<sup>3</sup>μ/1 kHz、1 × 10<sup>4</sup>μ/1 kHz两组数据，实验条件不变。";
  assert.equal(Array.from(T.presentation(sequence)).filter(p=>p.math && raw(p).startsWith("1 × 10")).length,2);
});

async function normalizedTranslation(source) {
  const local=vm.createContext({TextEncoder,URL,FulltextText:T,
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})},
    Zotero:{Prefs:{get:()=>undefined},Promise:{delay:()=>Promise.resolve()}}});
  for(const name of ["scheduler","integrity","translation"])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),local,{filename:name+".js"});
  const sent=[];
  const api={translate:async text=>{
    sent.push(text);
    // Compatibility normalization can flatten every unprotected index.
    const result=text.normalize("NFKC").replace(/^We measured /,"测得")
      .replace(/^At /,"在").replace(/^If /,"若").replace(/^As /,"当")
      .replace(/^Here /,"这里").replace(/^Using /,"采用")
      .replace(/S(?=\s*[/∕·⋅]?\s*[cm]?m\b)/gu,"秒")
      .replace(/ and /g,"和").replace(/ in water/g,"在水中").replace(/\.$/,"。");
    return {status:"success",result};
  }};
  const [output]=await local.FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},
    [source],1,1,{check(){},report(){}});
  return {sent,output,rendered:T.html(output)};
}

test("Unicode isotope, atomic group, fractional and decimal counts survive a normalizing provider",async()=>{
  const a="Ni₀.₅Zn₀.₅Fe₂O₄",b="Al₁/₃Si₂/₃";
  for(const phrase of [a,b,"Ca(OH)₂","(NH₄)₂SO₄","Fe₂(SO₄)₃","α-Fe₂O₃","⁵⁷Fe","¹³C","T₁/₂","2p₃/₂","3d₅⁄₂","4f₇∕₂"]){
    const {sent,output,rendered}=await normalizedTranslation("We measured "+phrase+".");
    assert.deepEqual(sent,["We measured ⟦ZFM0⟧."],phrase);
    assert.equal(output,"测得"+phrase+"。");
    assert.equal(rendered.replace(/<[^>]+>/g,""),T.printedPlain(output));
    if(/[₀-₉][./⁄∕][₀-₉]/u.test(phrase))assert.match(rendered,/<sub [^>]+>[./⁄∕]<\/sub>/u);
  }
  assert.equal(T.explicitIndices(a),"Ni<sub>0.5</sub>Zn<sub>0.5</sub>Fe<sub>2</sub>O<sub>4</sub>");
  assert.equal(T.explicitIndices("2p₃/₂"),"2p<sub>3/2</sub>");
  assert.equal(T.explicitIndices("H₂/O₂"),"H<sub>2</sub>/O<sub>2</sub>");
});
test("grouped compounds retain letter subscripts without sending the repeat count as prose",async()=>{
  for(const e of ["(SiO₂)ₙ","(CH₂CH₂O)ₙ","(CH₃)ₘ(CH₂)ₙ","(SiO<sub>2</sub>)ₙ","(Fe₂O₃)ₓ",
      "(SiO₂)ₙ⁻","Fe(OH)ₓ","(SO₄)ᵧ","[SiO₂]ₙ","(Fe₁₋ₓCoₓ)ₙ"]){
    const {sent,output,rendered}=await normalizedTranslation("We measured "+e+" in water.");
    assert.deepEqual(sent,["We measured ⟦ZFM0⟧ in water."],e);
    assert.equal(output,"测得"+e+"在水中。");
    assert.equal(rendered.replace(/<[^>]+>/g,""),T.printedPlain(output));
  }
  for(const token of ["(H)ₙ","(B)ₓ","(a)ₓ","(XRD)ₙ","(2024)ₓ","Sample(OH)ₓ","Xx(OH)ₙ","(see text)ₙ"])
    assert.equal(T.maskFormulas(token).input,token,token);
  for(const suffix of ["ₓₓ","ₙ²"])
    assert.equal(T.maskFormulas("(SiO₂)"+suffix).input,"(⟦ZFM0⟧)"+suffix);
  assert.equal(T.maskFormulas("10.1000/(SiO₂)ₙ").input,"10.1000/(⟦ZFM0⟧)ₙ");
});
test("punctuation separates superscript citations from formulas and isotopes",async()=>{
  for(const ref of [".¹²",",⁷",";¹²–¹⁴",".⁴⁻⁷"]){
    const {sent,output}=await normalizedTranslation("We measured SiO₂"+ref+" in water.");
    assert.deepEqual(sent,["We measured ⟦ZFM0⟧"+ref[0]+"⟦ZFM1⟧ in water."]);
    assert.equal(output,"测得SiO₂"+ref+"在水中。");
  }
  for(const s of ["(2024)¹²","[2–4]⁵","Fig. 2(d)¹²","10.1016/j.jallcom.2025.001234"])
    assert.equal(T.maskFormulas(s).input,s,s);
  assert.equal(T.maskFormulas("SiO₂,¹³C and 10⁻⁰.⁵").input,"⟦ZFM0⟧,⟦ZFM1⟧ and ⟦ZFM2⟧");
});
test("indexed formulas do not consume a neighbouring word, a year, an author or a sample code",async()=>{
  for(const text of ["2025 Fe","2025Fe","Fe 2024","2025-12-31","¹⁹⁹⁹Fe","¹²Author","carbon⁵⁷Fe",
      "⁴Xx","Xx(OH)₂","Sample(OH)₂","(a)₂","the 12/25 sample","Fe-2022"])
    assert.equal(T.maskFormulas(text).input,text,text);
  for(const [phrase,req,answer] of [
    ["Fe(OH)₃in water","⟦ZFM0⟧ in water","Fe(OH)₃在水中"],
    ["μ<sub>r</sub>and ε<sub>r</sub>","⟦ZFM0⟧ and ⟦ZFM1⟧","μ<sub>r</sub>和ε<sub>r</sub>"],
    ["Fe<sub>2</sub>O<sub>3</sub>in water","⟦ZFM0⟧ in water","Fe<sub>2</sub>O<sub>3</sub>在水中"],
    ["2p₁/₂ and 2p₃/₂","⟦ZFM0⟧ and ⟦ZFM1⟧","2p₁/₂和2p₃/₂"]
  ]){
    const {sent,output}=await normalizedTranslation("We measured "+phrase+".");
    assert.deepEqual(sent,["We measured "+req+"."]);
    assert.equal(output,"测得"+answer+"。");
  }
});

test("a power after a formula group or a charge after an isotope stays with its base",async()=>{
  for(const e of ["(a+b)²","(μ′)⁻²","(a-b)²","(sin θ)²","(sin x)²","(ΔG/RT)²","f(x)²","(ωτ)²","x=(y+z)⁻²","(a+b)⁻ᵏ","(kBT)⁻¹","[V₀/V]²",
      "χ=(1+ω²τ²)⁻¹","(x²+y²)⁻¹","ε″/(ε′)²","1+(ωτ)²","[2πfμ₀σ]⁻¹",
      "⁵⁷Fe²⁺","⁶⁰Co²⁺","¹⁸O²⁻","(OH)⁻","[Fe(CN)₆]³⁻","Fe(OH)₂⁺","Fe₄[Fe(CN)₆]₃","K₃[Fe(CN)₆]","[Fe(CN)₆]₄","[Co(NH₃)₆]Cl₃",
      "(Fe₁₋ₓCoₓ)₂O₃","(Fe₁₋ₓNiₓ)₃O₄","(Fe₀.₃Co₀.₅Ni₀.₂)₁₀₀₋ₓ"]){
    const {sent,output,rendered}=await normalizedTranslation("We measured "+e+" in water.");
    assert.deepEqual(sent,["We measured ⟦ZFM0⟧ in water."],e);
    assert.equal(output,"测得"+e+"在水中。",e);
    assert.equal(rendered.replace(/<[^>]+>/g,""),T.printedPlain(output));
  }
});
test("superscript decimals and fractions keep their punctuation without raising a division sign",async()=>{
  for(const e of ["10⁻⁰.⁵","x⁻¹⁄²","x⁻¹/²"]){
    const {sent,output,rendered}=await normalizedTranslation("We measured "+e+".");
    assert.deepEqual(sent,["We measured ⟦ZFM0⟧."]);
    assert.equal(output,"测得"+e+"。");
    assert.match(rendered,/<sup [^>]+>[.⁄/]<\/sup>/u);
  }
  assert.equal(T.explicitIndices("x⁻¹/²"),"x<sup>−1/2</sup>");
  assert.equal(T.explicitIndices("m²/s²"),"m<sup>2</sup>/s<sup>2</sup>");
});
test("a grouped power needs scientific evidence and balanced delimiters",()=>{
  for(const text of ["(2024)²","(Fig. 2)¹","[2–4]⁵","(a)²","(b)³","Smith et al. (2024)¹",
      "The abbreviation (VSM)¹","(see A + B)²","rate (per unit)²","(and/or)²","(A+)¹","(A-B)²","(XRD + TEM)²","(a)₂","Xx(OH)₂","Sample(OH)₂"]){
    assert.equal(T.maskFormulas(text).input,text,text);
  }
  assert.equal(T.maskFormulas("Xx[Co(NH₃)₆]₃").input,"Xx[⟦ZFM0⟧]₃");
  for(const text of ["⁵⁷Fe²⁺","[Fe(CN)₆]³⁻"]){
    assert.equal(T.maskFormulas(text+"and water").input,"⟦ZFM0⟧ and water");
  }
  for(const text of ["(a+b]²","[kBT)⁻¹","(2024)","See (Fig. 2) for (a+b)² in water."]){
    const m=T.maskFormulas(text);
    assert.equal(m.restore?m.restore(m.input,m.input):m.input,text);
  }
});
test("a short conditional clause is translated around its masked operands",async()=>{
  for(const [source,input,answer] of [
    ["At x=0.","At ⟦ZFM0⟧.","在x=0。"],
    ["If x²+y² = 1.","If ⟦ZFM0⟧.","若x²+y² = 1。"],
    ["If x=0, y=1.","If ⟦ZFM0⟧, ⟦ZFM1⟧.","若x=0, y=1。"],
    ["If p < 0.05, n = 3.","If ⟦ZFM0⟧, ⟦ZFM1⟧.","若p < 0.05, n = 3。"],
    ["If P < 0.05.","If ⟦ZFM0⟧.","若P < 0.05。"],
    ["If 0≤x≤1.","If ⟦ZFM0⟧.","若0≤x≤1。"],
    ["If −1 < x < 1.","If ⟦ZFM0⟧.","若−1 < x < 1。"],
    ["If (x²+y²) = 1.","If ⟦ZFM0⟧.","若(x²+y²) = 1。"],
    ["At T = 300 K and H = 0 T.","At ⟦ZFM0⟧ and ⟦ZFM1⟧.","在T = 300 K和H = 0 T。"],
    ["At 300 K, M = 10 emu/g.","At 300 K, ⟦ZFM0⟧.","在300 K, M = 10 emu/g。"],
    ["As T→0, M→0.","As ⟦ZFM0⟧, ⟦ZFM1⟧.","当T→0, M→0。"],
    ["Here x = 0.","Here ⟦ZFM0⟧.","这里x = 0。"],
    ["Using T<sub>c</sub> = 300 K.","Using ⟦ZFM0⟧.","采用T<sub>c</sub> = 300 K。"]
  ]){
    const {sent,output}=await normalizedTranslation(source);
    assert.deepEqual(sent,[input],source);
    assert.equal(output,answer);
  }
  for(const source of ["x=0","PV=nRT","E=mc²","As = 2.5 at.%","In 3d<sub>5/2</sub> = 444.5 eV",
      "At = 1","As + O₂ → As₂O₃","In + O₂ → In₂O₃"]){
    const {sent,output}=await normalizedTranslation(source);
    assert.deepEqual(sent,[],source);
    assert.equal(output,source);
  }
});
test("a conductivity retains the whole measured value, prefix, denominator and power",async()=>{
  for(const s of ["2 × 10⁵ S/m","0.2 × 10⁻⁴ S m⁻¹","1.59 S/m","10 S/cm","0.1 S/mm","1.0 μS cm⁻¹",
      "2.3 mS/cm","6000 S cm<sup>−1</sup>","2.4 × 10<sup>−4</sup> mS cm<sup>−1</sup>",
      "3 S·m−1","0.3 µS·cm⁻¹","σ = 400 S/m","σ<sub>dc</sub> = 100 S/m","S/m","S m⁻¹"]){
    const {sent,output}=await normalizedTranslation("We measured "+s+".");
    assert.deepEqual(sent,["We measured ⟦ZFM0⟧."],s);
    assert.equal(output,"测得"+s+"。");
  }
  for(const s of ["3 S particles","S and C","4 S/N","10 S/min","0.5 S/meter"])
    assert.equal(T.maskFormulas(s).input,s);
});

test("permeability keeps the coefficient π with the measured quantity, leaving a bare H/m quotient alone",async()=>{
  for(const s of ["4π × 10⁻⁷ H/m","4π × 10<sup>−7</sup> H/m","4π × 10<sup>−7</sup>H/m",
      "4π × 10<sup>−7</sup> Hm<sup>−1</sup>","μ<sub>0</sub> = 4π × 10⁻⁷ H/m","μ₀ = 4π × 10⁻⁷ H m⁻¹"]){
    const {sent,output}=await normalizedTranslation("We measured "+s+".");
    assert.deepEqual(sent,["We measured ⟦ZFM0⟧."],s);
    assert.equal(output,"测得"+s+"。");
  }
  const source="We measured σ (S m <sup>−1</sup>) and μ<sub>0</sub> (H m <sup>−1</sup>).";
  const {sent,output}=await normalizedTranslation(source);
  assert.deepEqual(sent,["We measured ⟦ZFM0⟧ (⟦ZFM1⟧) and ⟦ZFM2⟧ (⟦ZFM3⟧)."]);
  assert.equal(output,"测得σ (S m<sup>−1</sup>)和μ<sub>0</sub> (H m<sup>−1</sup>)。");
  for(const s of ["H/m","(H/m)","The ratio H/m was determined.","The quotient (H/m) is plotted.","S/mass"])
    assert.equal(T.maskFormulas(s).input,s);
  assert.equal(T.maskFormulas("See https://example.org/S/m for details.").input,"See ⟦ZFM0⟧ for details.");
});

test("untagged compact expressions pass detection, cross-checking and typesetting",async()=>{
  for(const [s,tex] of [["PV=nRT","PV=nRT"],["x² + y²","x^{2} + y^{2}"],["E = mc²","E = mc^{2}"],
      ["a + b","a + b"],["x·y","x \\cdot y"],["2 × 10⁵","2 \\times 10^{5}"]]) {
    assert.equal(T.isEquation(s),true,s);
    const p=page([row(s)]);
    const result=await read(p);
    assert.equal(result.length,1,s);
    assert.equal(result[0].latex,tex,s);
    if(tex.includes("^"))assert.match(result[0].html,/<sup>/);
    const emitted=new Set([result[0].lines]);
    assert.equal(E.checkDisplays(p,emitted)[0].ok,true);
  }
});
test("solitary signs, measurements, abbreviations and sentence fragments remain out of compact displays",()=>{
  for (const s of ["+","−","( · )","C++","of 1−18 GHz.","− 0.420","+20 °C","SiO₂","Fe³⁺","H₂O",
      "x = 5 and y = 3","Thus A<sub>2</sub> =","density = m/V","AO + VUV","FCC + BCC",
      "Fe + Co","and/or","The current was x² + y².","(a−c)","C-band","两个样本的 x² + y²"]) {
    assert.equal(T.isEquation(s),false,s);
    assert.equal(Q.extractDisplayEquations(page([row(s)])).length,0,s);
  }
});
test("the provider gets one reversible placeholder for a complete expression, with the prose outside",()=>{
  for (const s of ["PV = nRT","PV=nRT","x² + y²","E = mc²","μ″(μ′)⁻²f⁻¹",
      "Fe₃O₄@SiO₂","10⁻³","2 × 10⁵","5.5 × 10¹⁸ s⁻¹","SiO₂","Fe³⁺","H₂O","N = h/d"]) {
    const text="We use "+s+" in this work.";
    const parts=T.formulaParts(text);
    assert.equal(parts.map(x=>x.text).join(""),text);
    assert.deepEqual(Array.from(parts.filter(x=>x.math),x=>x.text),[s],s);
    const m=T.maskFormulas(text);
    assert.equal(m.input,"We use ⟦ZFM0⟧ in this work.",s);
    assert.equal(m.restore(m.input,"本文使用【Z F M 0】。"),"本文使用"+s+"。");
    assert.equal(m.restore(m.input,"本文使用⟦ZFM0⟧⟦ZFM0⟧。"),null);
    assert.equal(m.restore(m.input,"本文使用。"),null);
    assert.equal(m.finish(m.input),text);
  }
});
test("phase labels, panel letters, ratios and rankings stay complete in prose",()=>{
  for (const s of ["V/V = 5:95","Panels (a−c) and (e−f).","Q ≥ Cr > Mo.","AO + VUV exposure",
      "where M = Fe, Ni, Co.","sample in 1−18 GHz.","C++ and/or Si"])assert.equal(T.maskFormulas(s).input,s);
});
test("a decimal, supplementary or fullwidth tag is preserved as printed",async()=>{
  for(const s of ["(S1)","(1.1)","(1.2.3)","(S1.1)","（１）","[3]","(Eq. 1)","(1a)","(A.1)"]){
    const p=page([row("x = 2"),row(s,490)]);
    const labels=T.displayTags(p.lines,p.width);
    assert.equal(labels.length,1,s);
    assert.equal(labels[0].text,s);
    const [eq]=await read(p);
    assert.equal(eq.number,s);
    assert.ok(eq.html.includes(s));
  }
});
test("a bracketed citation needs independent equation and detached geometry evidence",()=>{
  for (const lines of [[row("The results agreed"),row("[1]",490)],
      [row("x = 2",452),row("[1]",490)],[row("x = 2"),row("[1]",490,231)],
      [row("x = 2"),row("[1]",490,200,{tableCell:true})],[row("See also"),row("(S1)",490)],
      [row("x = 2"),row("according to",359),row("[9]",490)]])
    assert.equal(T.displayTags(lines,600).length,0);
});
test("a detector without a LaTeX reading can seed a display on anchored glyphs",async()=>{
  const original=row("x/y",108,200,{equation:false});
  const p=page([original],[formula(undefined)]);
  const [eq]=await read(p);
  assert.equal(eq.latex,"x/y");
  assert.equal(eq.route,"native");
  assert.equal(eq.evidence,"glyphs");
  assert.equal(eq.modelScore,.91);
  assert.deepEqual(Array.from(eq.fullRect),original.rect);
  assert.equal(Q.extractDisplayEquations(page([original])).length,0);
  assert.equal(Q.extractDisplayEquations(page([original],[formula(undefined,undefined,.42)])).length,0);
});
test("model proposals never broaden a native eraser or take a nearby prose line",async()=>{
  const original=row("a+b",108,200,{equation:false});
  const prose=row("The sample was cooled.",80,184);
  const r=formula("a+b",[70,178,207,213]);
  const p=page([original,prose],[r]);
  p.blocks.push({text:prose.text,lines:[prose],rect:prose.rect});
  const [eq]=await read(p);
  assert.equal(eq.route,"local");
  assert.deepEqual(Array.from(eq.lines),[original]);
  assert.deepEqual(Array.from(eq.fullRect),original.rect);
  assert.ok(eq.eraseRect[1]>prose.rect[3]);
  assert.equal(Q.partialDisplay({...eq,eraseRect:[114,200,141,212]},p),true);
  assert.equal((await read(page([prose],[r]))).length,0);
});
test("table, reference, caption and identifier blocks never become displays from a detector hint",async()=>{
  for(const role of ["tableCell","identifier","caption","reference","block"]){
    const l=row("x/y"), r=formula("x/y"), p=page([l],[r]);
    if(role==="caption")p.regions.push({role,rect:l.rect});
    else if(role==="reference")p.refLines.push(l);
    else if(role==="block")p.blocks.push({lines:[l],rect:l.rect});
    else l[role]=true;
    assert.equal((await read(p)).length,0,role);
  }
});
test("malformed detector coordinates and markup are dropped before layout",()=>{
  for (const rect of [[120,212,108,190],[100,NaN,165,211],[-5,5,15,25],[4,11,25,990],[120,201,120,211],[1,2,3]]){
    assert.equal(Q.modelRegions([formula("a+b",rect)],600,800).length,0);
  }
  assert.equal(Q.modelRegions([formula("x+y",undefined,Infinity)],600,800).length,0);
  const regions=Q.modelRegions([formula("<img>"),formula("x".repeat(2501))],600,800);
  assert.equal(regions[0]?.latex,undefined);
});
test("a wrong detector reading falls back to independently verified type without a stale warning",async()=>{
  const p=page([row("x² + y²")],[formula("x^{2}-y^{2}")]);
  const [eq]=await read(p);
  assert.equal(eq.route,"native");
  assert.equal(eq.latex,"x^{2} + y^{2}");
  assert.ok(eq.rejections.some(x=>x.reason==="glyph-mismatch"));
  const printed=E.checkDisplays(p,new Set([eq.lines]))[0];
  assert.equal(printed.ok,true);
  assert.equal(printed.review,undefined);
});
test("formula proposals cannot turn a plain scalar into bold type or flatten a printed set",async()=>{
  for(const tag of ["bm","textbf","mathbf","boldsymbol"]){
    const pp="\\"+tag+"{F}=ma";
    const [plain]=await read(page([row("F=ma")],[formula(pp)]));
    assert.equal(plain.route,"native",tag);
    assert.doesNotMatch(plain.html,/m-bold/);
    assert.ok(plain.rejections.some(r=>r.reason==="glyph-mismatch"));
    const [bold]=await read(page([row("F=ma",108,200,{bold:true})],[formula(pp)]));
    assert.equal(bold.route,"local",tag);
    assert.match(bold.html,/m-bold/);
  }
  for(const [printed,proposed] of [["K=ℝ","K=R"],["K=ℂ","K=C"],["ℓ=vt","l=vt"],["x=ℕ","x=N"],
      ["K=ℝ","K=\\mathbb{R}"],["F=𝗕","F=B"]]){
    const [eq]=await read(page([row(printed)],[formula(proposed)]));
    assert.equal(eq.route,"native",printed);
    assert.equal(eq.latex,printed);
    assert.equal(eq.html.replace(/<[^>]+>|\s/g,""),printed);
  }
  // The micro sign and ohm sign have ordinary Greek equivalents.
  for(const [printed,proposed] of [["x=µ","x=μ"],["x=Ω","x=Ω"]]){
    assert.equal(Q.assessCandidate(proposed,{lines:[row(printed)]}).evidence,"glyphs");
  }
});
test("an angle-bracket mean is data with or without a formula transcription",async()=>{
  for(const proposal of ["<K> = M_{s}^{2}",undefined]) {
    const p=page([row("<K> = M<sub>s</sub>²"),row("(3)",490)],[formula(proposal)]);
    const [eq]=await read(p);
    assert.equal(eq.route,proposal?"local":"native");
    assert.equal(eq.latex,"<K> = M_{s}^{2}");
    assert.match(eq.html,/&lt;K&gt; = M<sub>s<\/sub><sup>2<\/sup>/);
    assert.doesNotMatch(eq.html,/<K>/);
  }
  assert.ok(Q.assessCandidate("<M> = M_{s}^{2}",{lines:[row("<K> = M<sub>s</sub>²")]}).reason);
  for(const unsafe of ["<img src=x>","</span>","<script>","<svg onload=foo>"])
    assert.equal(Q.modelRegions([formula(unsafe)],600,800)[0].latex,undefined);
});
test("a literal open delimiter requires full coverage, correct order of fences and a complete right side",()=>{
  const {literalFence}=ctx.FulltextPrintedMath._test;
  const glyphs=s=>Array.from(s,c=>({c}));
  for(const [s,kind] of [["x=a[(b+c)","square"],["z=(b+c","round"]]) {
    const body=glyphs(s);
    const r=literalFence(s,body,body.slice());
    assert.equal(r.reason,"source-open-"+kind);
    assert.equal(r.latex.replace(/\\left|\\right\./g,""),s);
    assert.equal(Q.validateLatex(r.latex),r.latex);
    assert.equal(literalFence(s,body,body.slice(1)),undefined);
    assert.equal(literalFence(s,body,[body[1],...body.slice(1)]),undefined);
    assert.equal(literalFence(s,body,glyphs(s)),undefined);
    assert.equal(literalFence(s.replace(/[[(]/,""),body,body),undefined);
  }
  for(const s of ["a(b=c","a=b[(c","x=(y]","x=y)","x=(a+b)","a=[","a=[y+","a=(x=y","x={y","f(x)"]) {
    const body=glyphs(s);
    assert.equal(literalFence(s,body,body),undefined,s);
  }
});
test("a verbatim source issue stays reviewable after a successful native write",()=>{
  const line=row("x=(b+c");
  const band={number:"(6)",fullRect:line.rect,lines:[line],sourceIssue:"source-open-round",
    physicalLatex:"x=\\left(\\right.b+c"};
  const [item]=E.checkDisplays({...page([line]),displayBands:[band]},new Set([band.lines]));
  assert.equal(item.ok,true);
  assert.equal(item.review,true);
  assert.deepEqual(Array.from(item.reasons),["source-open-round"]);
  assert.equal(item.printed,band.physicalLatex);
});
test("confidence in geometry cannot excuse a wrong sign, missing letter, or transposed scripts",()=>{
  const verify=(s,t)=>Q.assessCandidate(t,{lines:[row(s)],modelScore:1});
  assert.equal(verify("x = a + b","x = a").reason,"missing-variables");
  assert.equal(verify("x²y₂ = z","x_{2}y^{2}=z").reason,"glyph-mismatch");
  assert.equal(verify("x² = 1","x2=1").reason,"glyph-mismatch");
  assert.equal(verify("x = a−b","x = a+b").reason,"glyph-mismatch");
  assert.equal(verify("x = 10%","x=10").reason,"missing-percent");
  assert.equal(verify("E<sub>H2,oxidation</sub> = 1.23","E_{H_2,oxidation} = 1.23").evidence,"glyphs");
});
test("a labelled half reaction with a closing stop stays with its aligned selectable equation number",async()=>{
  const sample="Cathodic reaction : O<sub>2</sub> + 2H<sub>2</sub>O + 4e → 4OH<sup>−</sup>.";
  const prepare=(s,tag,shift=0,extra={},tagExtra={})=>{
    const body=row(s,80,200,extra),lines=[body];
    if(tag)lines.push(row(tag,454,201+shift,tagExtra));
    const p=page(lines);
    p.blocks=L._test.groupsForPage(lines,p.width,p.height,new Set(),[]);
    return {body,p};
  };
  for(const [text,tag] of [[sample,"(Eq 9)"],["Overall reaction: 2H<sub>2</sub> + O<sub>2</sub> → 2H<sub>2</sub>O.","(4)"],
      ["Reduction step: Fe<sup>3+</sup> + e<sup>−</sup> → Fe<sup>2+</sup>.","(10)"]]){
    const {body,p}=prepare(text,tag);
    assert.equal(body.equation,true,text);
    assert.equal(p.blocks.length,0);
    const [r]=await read(p);
    assert.equal(r?.number,tag);
    assert.equal(r?.lines[0],body);
    assert.equal(r?.lines[0].text,text);
    assert.equal(r?.numberLines[0].text,tag);
    assert.ok(r.html.replace(/<[^>]*>/g,"").includes(text.split(":")[0].trim()),r.html);
  }
  for(const args of [[sample,null],[sample,"(Eq 9)",9],[sample,"(Eq 9)",0,{ocr:true}],
      [sample,"(Eq 9)",0,{}, {ocr:true}],[sample,"(Eq 9)",0,{}, {glyphBoxes:[]}],
      ["Cathodic reaction : A + B → C.","(Eq 9)"],
      ["Cathodic reaction : A + e⁻ → B + text.","(Eq 9)"],
      ["Cathodic reaction : 2e⁻ → 3e⁻.","(Eq 9)"],
      ["Cathodic reaction : Fe + e⁻ → X⁻.","(Eq 9)"],
      ["Cathodic reaction : O₂ + 4e → 2O²⁻ → O₂.","(Eq 9)"],
      [sample.slice(0,-1)+" in solution.","(Eq 9)"],
      ["The reaction: A → B in air.","(Eq 9)"]]){
    const {body,p}=prepare(...args);
    assert.notEqual(body.equation,true,args[0]);
    assert.ok(p.blocks.some(b=>b.lines.includes(body)));
  }
});

test("an image without independent evidence is retained and its location is reviewable",async()=>{
  const p=page([],[formula("x=y+z")]);
  const r=await read(p);
  assert.equal(r.length,0);
  const [issue]=E.checkDisplays(p,new Set());
  assert.equal(issue.ok,false);
  assert.equal(issue.review,true);
  assert.ok(issue.reasons.includes("no-witness"));
  assert.ok(issue.position.includes("25%")||issue.position.includes("26%"));
});

test("partial operands, crossed fences and mismatched environments cannot erase an equation",async()=>{
  for(const s of ["x =","x=y+","x = y −","x = y_","x = y^{}","x = y_{ }","x = \u0000",
      "x=\\frac{a}","x=\\dfrac{}{y}","x=\\sqrt{}","x=\\sqrt[2]","x=\\times",
      "x=(y[z)]","x=\\left(y\\right]","x=\\left[\\right.(ab","x=\\left.y\\right|)",
      "x=\\begin{pmatrix}1\\end{bmatrix}"]) assert.equal(Q.validateLatex(s),null,s);
  for(const s of ["x=\\sqrt[3]{a}","x=\\frac12","x=\\frac{a}{b}","x=\\left.\\frac{a}{b}\\right|",
      "x\\in[0,1)","x=\\left\\{y\\right\\}","x=\\left[\\right.a(b+c)","A=Fe^{3+}"])
    assert.equal(Q.validateLatex(s),s,s);
  assert.equal(Q.validateLatex("\\(V_{1} = I R_{1}\\)"),"V_{1} = I R_{1}");
  const p=page([row("x = y +")]);
  assert.equal((await read(p)).length,0);
  assert.ok(E.checkDisplays(p,new Set())[0].reasons.includes("invalid-latex"));
});

test("a fraction must match its printed numerator, denominator, scope and reading order",()=>{
  const top=row("ab",140,199,{ruleRects:[[139,211,154,212]]});
  const bottom=row("cd",140,213),lhs=row("R = ",108,207);
  const e={lines:[bottom,lhs,top]};
  assert.equal(Q.reconstructLatexFromLines(e),"R = \\frac{ab}{cd}");
  assert.equal(Q.assessCandidate("R=\\dfrac{ab}{cd}",e).evidence,"glyphs");
  for(const s of ["R=\\frac{cd}{ab}","R=\\frac{a}{bcd}","R=\\frac{ab}{c}d","R=abcd","R=dcba"])
    assert.equal(Q.assessCandidate(s,e).reason,"glyph-mismatch",s);
  for(const s of ["R=\\frac{a}{b}","R=\\overline{ab}"])
    assert.equal(Q.assessCandidate(s,{lines:[row("R = ab")]}).reason,"glyph-mismatch",s);
});

test("strict comparisons, physical means and exponential indices remain distinct",async()=>{
  for(const [s,expected] of [["x < y","x &lt; y"],["x > y","x &gt; y"],["0<x<1","0 &lt; x &lt; 1"],
      ["<K>+<U>=E","&lt;K&gt; + &lt;U&gt; = E"],["x >= 5","x &gt;= 5"],
      ["μᵣ=μ′−jμ″","μ<sub>r</sub> = μ′ − jμ″"],["η=1−e⁻ᵏᵗ","η = 1 − e<sup>−kt</sup>"],
      ["x² – y² = 1","x<sup>2</sup> – y<sup>2</sup> = 1"]]){
    const [r]=await read(page([row(s)]));
    assert.ok(r?.html.includes(expected),s);
  }
  assert.equal(Q.reconstructLatexFromLines({lines:[row("x = 15 %")]}),"x = 15 \\%");
});

test("charged reactants keep their signed exponent next to the count and their binary plus outside",async()=>{
  const t="PO₄³⁻ + 3H⁺ → H₃PO₄";
  const [p]=await read(page([row(t)]));
  assert.match(p.html,/PO<sub>4<\/sub><sup>3−<\/sup> \+ 3H<sup>\+<\/sup> → H<sub>3<\/sub>PO<sub>4<\/sub>/);
  assert.doesNotMatch(p.html,/m-pair/);
  const [q]=await read(page([row("Al³⁺ + 3e⁻ = Al")]));
  assert.match(q.html,/Al<sup>3\+<\/sup> \+ 3e<sup>−<\/sup> = Al/);
  for(const s of ["A=e^-","A=H^+","x=Fe^{3+}"])assert.equal(Q.validateLatex(s),s);
  assert.equal(Q.validateLatex("A=H+"),null);
});

test("a malformed detector item cannot discard neighbouring evidence or complete text rows",()=>{
  const p=page([]);
  assert.equal(A.regions(null,p).length,0);
  assert.equal(Q.modelRegions({},p.width,p.height).length,0);
  p.regions=A.regions([null,{role:"formula",score:.8,box:[.2,.4,.5,.46]},false],p);
  assert.equal(p.regions.length,1);
  const stats={ppPages:0,ppRows:0,ppFormulas:0};
  A.attachStructure(p,{order:{},formulas:{},rows:[null,[[.2,.1,.6,.15],.92,"The sample was prepared."]]},stats);
  assert.equal(stats.ppRows,1);
  assert.equal(p.structure.rows[0].text,"The sample was prepared.");
  assert.equal(p.structure.formulas.length,0);
});

test("coincident script slots stack only with compatible glyphs and keep their printed selection order",async()=>{
  for(const [text,upper] of [["V₂²=1",false],["V²₂=1",true],
      ["V<sub>2</sub><sup>2</sup>=1",false],["V<sup>2</sup><sub>2</sub>=1",true]]){
    const l=row(text),g=l.glyphBoxes;
    const [plain]=await read(page([l]));
    assert.doesNotMatch(plain.html,/m-pair/);
    const lo=upper?2:1,hi=upper?1:2;
    g[lo]=[g[lo][0],113,205,116,211];
    g[hi]=[g[hi][0],113,198,116,204];
    g[3]=["=",117,200,122,210];g[4]=["1",122,200,127,210];
    const [r]=await read(page([l]));
    assert.equal(r.latex,upper?"V^{2}_{2}=1":"V_{2}^{2}=1");
    assert.ok(r.html.includes('<span class="m-pair">'+(upper?
      "<sup>2</sup><sub>2</sub>":"<sub>2</sub><sup>2</sup>")+"</span>"));
    g[hi]=[g[hi][0],113,206,116,212];
    assert.equal((await read(page([l]))).length,0);
  }
  const [s]=await read(page([row("S₁₁² + S₂₁² = 1")]));
  assert.equal(s.latex,"S_{11}^{2} + S_{21}^{2} = 1");
  for(const t of ["x<sub>i</sub> <sup>m</sup>=1","x<sub>i</sub><sup>m</sup><sub>j</sub>=1",
      "SiO₂³ = A"])assert.equal((await read(page([row(t)]))).length,0,t);
});
test("a detector score remains distinct from a formula reader's successful transcription",()=>{
  const p=page([],A.regions([{role:"formula",score:.72,box:[.2,.3,.45,.32]}],{width:600,height:800}));
  A.attachStructure(p,{rows:[],formulas:[[[.2,.3,.45,.32],"x+y"]]},{ppPages:0,ppRows:0,ppFormulas:0});
  A.finish(p,{paragraphs:0},true);
  const [r]=Q.modelRegions(p.equationRegions,p.width,p.height);
  assert.equal(r.score,.72);
  assert.equal(r.latex,"x+y");
});
test("a model proposal with a single raised or lowered term cannot consume a short sentence",()=>{
  const a=row("The H<sub>2</sub> content",108,200,{equation:false}),b=row("x/y",108,200,{equation:false});
  A.mark([a,b],[formula("a+b",[100,198,215,214])],{protected:0});
  assert.equal(a.equation,false);
  assert.equal(b.equation,true);
});
function shallow(s,start,end,dy,ratio=.92,boxHeight=8){
  return Array.from(s,(c,i)=>{
    const index=i>=start && i<end;
    return {c,baselineY:10+(index?dy:0),size:index?10*ratio:10,box:[i*5,1,i*5+4.9,1+(index?boxHeight:10)],
      fontName:"Body",spaceAfter:false};
  });
}
test("a small shift with a shorter glyph works for physics indices and an entire signed power",()=>{
  for(const [s,a,b,y,expect] of [["ε2=x",1,2,.5,"ε<sub>2</sub>=x"],
      ["A=10−18",4,7,-.5,"A=10<sup>−18</sup>"],["x2=y",1,2,-.5,"x<sup>2</sup>=y"]]){
    const gs=shallow(s,a,b,y);
    assert.equal(L._test.lineText(gs).text,expect);
    gs[a-1].spaceAfter=true;
    assert.doesNotMatch(L._test.lineText(gs).text,/<su[bp]>/);
  }
});
test("baseline jitter, punctuation, small caps, standalone numbers and Unicode primes do not shift",()=>{
  for(const [s,i,y] of [["SAMPLE2",6,.5],["Fig.2",4,-.6],["1.23",2,-.6],["μ′",1,-.6],["x2=y",1,.2],["ε2=x",1,0]]){
    assert.doesNotMatch(L._test.lineText(shallow(s,i,i+1,y)).text,/<su[bp]>/,s);
  }
  assert.doesNotMatch(L._test.lineText(shallow("x2=y",1,2,-.5,.92,10)).text,/<su[bp]>/);
});
test("a moderately smaller, lowered material count needs a second height cue local to its line",()=>{
  const source="SiO2/Si",translation="基底SiO2/Si";
  for(const [h,dy,expected] of [[8,.5,"基底SiO<sub>2</sub>/Si"],[10,.5,translation],[8,-.5,translation]]){
    const l={text:source,size:10};
    V.capture(l,shallow(source,3,4,dy,.92,h));
    const out=V._test.materialScripts(new Map(),source,translation,[{block:{lines:[l]}}]);
    assert.equal(out,expected);
    assert.equal(l.text,source);
  }
});

test("a unit remains with its raised inverse power even after an ordinary space in the reply",()=>{
  const expr="ε<sub>0</sub> = 8.854 × 10<sup>−12</sup> F m <sup>−1</sup>";
  const source="The permittivity of free space ("+expr+") was used.";
  const transport=T.maskFormulas(source);
  const reply=transport.input.replace("The permittivity of free space (","真空介电常数（").replace(") was used.","）用于计算。");
  const value=transport.restore(transport.input,reply);
  assert.equal(value,"真空介电常数（"+expr+"）用于计算。");
  for(const hint of [undefined,{role:"caption"},{wrapPlan:{words:1}}]){
    const groups=Array.from(T.presentation(value,hint));
    const item=groups.find(g=>g.math && g.pieces.map(v=>v.text).join("")==="F m −1");
    assert.equal(item?.pieces.at(-1).tag,"sup");
    assert.equal(groups.flatMap(g=>g.pieces).map(g=>g.text).join(""),T.plain(value));
  }
  const plain=T.plain(value),index=plain.indexOf("F m −1"),cuts=T.protectedCuts(value);
  assert(index>0);
  for(let i=1;i<"F m −1".length;i++)assert(cuts.has(index+i));
  assert(!cuts.has(index),"a line may still break before the complete unit");
  assert.match(T.html(value),/white-space:var\(--formula-wrap,[^>]*>F m <sup [^>]*>−1<\/sup><\/span>/u);
});

test("layout-only inverse powers do not absorb adjacent prose or citation numbers",()=>{
  for(const unit of ["m s <sup>−2</sup>","emu g <sup>−1</sup>","V cm <sup>-1</sup>","mol <sup>−1</sup>"]){
    const value="测量结果（"+unit+"）仍然有效。";
    assert(T.displayParts(value).some(p=>p.math && p.text===unit),unit);
  }
  for(const text of ["film <sup>−1</sup>","time <sup>−1</sup>","m <sup>12</sup>","m <sup>[3]</sup>"]){
    const parts=T.displayParts("报告（"+text+"）。");
    assert(!parts.some(p=>p.math && p.text.includes(text)),text);
  }
});

test("short concentrations and angular scan rates stay attached to the full inverse unit",()=>{
  const units=["225 mM L <sup>−1</sup>","0.10 M L<sup>−1</sup>","0.44 M L <sup>−1</sup>","4.00° min <sup>−1</sup>"];
  for(const value of units){
    const lead="在测试条件下，浓度为";
    const input=lead+value+"，样品保持稳定。";
    const raw=T.plain(value);
    for(const hint of [undefined,{role:"caption"},{wrapPlan:{words:1}}]){
      const groups=Array.from(T.presentation(input,hint));
      const item=groups.find(p=>p.math && p.pieces.map(q=>q.text).join("")===raw);
      assert.equal(item?.pieces.at(-1).tag,"sup",value);
    }
    const locked=T.protectedCuts(input);
    for(let i=1;i<raw.length;i++)assert(locked.has(lead.length+i),value);
  }
  for(const body of ["M L <sup>−1</sup>","10 M L <sup>11</sup>","25 M L <sup>2</sup>","1 M L <sup>−2</sup>"]){
    const pieces=Array.from(T.presentation("条件为"+body+"，另见表一。"));
    assert(!pieces.some(p=>p.math && p.pieces.map(q=>q.text).join("").includes(T.plain(body))),body);
  }
});

test("function ratios keep their actual grouping and never invent a missing operator",()=>{
  for(const term of ["c(A)/c(A) + c(B)","c(A)/(c(A) + c(B))","p(Fe) / p(Ni)","F(x)∕F(y)"]){
    const source="The ratio "+term+" is recorded.";
    const m=T.maskFormulas(source);
    assert.equal(m.input,"The ratio ⟦ZFM0⟧ is recorded.");
    const restored=m.restore(m.input,"测得的比值为⟦ZFM0⟧。");
    assert.equal(restored,"测得的比值为"+term+"。");
    assert.equal(m.restore(m.input,"测得的比值为。"),null);
    assert.equal(T.formulaParts(source).map(v=>v.text).join(""),source);
  }
  for(const segment of ["c(Fe) c(Ni)","A(a)/B(b)","part(A)/part(B)","Fig(a)/g(b)"]){
    const s="See "+segment+" for more information.";
    assert.equal(T.maskFormulas(s).input,s);
  }
});

test("A short function quotient needs an actual filled slash and two aligned terms",()=>{
  const path=[0,0,0,1,.48,0,1,-3.42,-8.1,1,-3.9,-8.1], bounds=[-3.9,-8.1,.48,0];
  const {quotientSlash,inlineOutlines,linesForPage}=L._test;
  assert.equal(quotientSlash(path,bounds),true);
  assert.equal(quotientSlash(new Float32Array(path.concat(4)),bounds),true);
  for(const bad of [path.slice(0,9),path.concat(1),path.with(4,1.6),path.with(7,-2),
      path.with(1,-3.9).with(4,-3.42).with(7,.48).with(10,0)])
    assert.equal(quotientSlash(bad,bounds),false);
  const mark={c:"/",rect:[28,98.38,32.38,106.48]};
  const rowFor=(before="c(Fe)",after="c(Ni)")=>{
    const make=(s,x)=>Array.from(s,(c,i)=>({c,fontSize:9,baseline:100,rect:[x+i*3,98,x+i*3+3,106],
      fontName:"Times-Italic",spaceAfter:false}));
    const first=make("the"+before,27-3*(3+before.length));
    first[2].spaceAfter=first.at(-1).spaceAfter=true;
    return first.concat(make(after+" term",32.75));
  };
  const row=rowFor(), text=cs=>cs.map(g=>g.c).join("");
  assert.equal(text(inlineOutlines(row,[])),text(row));
  const out=inlineOutlines(row,[mark,mark]);
  assert.equal(text(out),"thec(Fe)/c(Ni) term");
  const line=linesForPage(out,[1,0,0,-1,0,200],1)[0];
  assert.match(line.text,/c\(Fe\)\/c\(Ni\)/);
  assert.equal(line.bitmapRects.length,1);
  assert.equal(line.glyphBoxes.filter(g=>g[0]==="/").length,1);
  const shifted=rowFor();shifted[8].baseline+=2;
  for(const bad of [rowFor("n(Fe)"),rowFor("yeast"),rowFor("c(Fe)","notes"),shifted])
    assert.equal(text(inlineOutlines(bad,[mark])),text(bad));
  assert.equal(text(inlineOutlines(row,[{...mark,rect:[26,98.38,30.38,106.48]}])),text(row));
});
