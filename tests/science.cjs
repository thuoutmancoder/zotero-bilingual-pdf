"use strict";
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path"),{test}=require("node:test");
const assert=require("node:assert/strict");
const gold=require("./fixtures/scientific-gold.json");
const ctx=vm.createContext({TextEncoder,TextDecoder,URL,Intl,Zotero:{getMainWindow:()=>({Intl,TextEncoder,TextDecoder})}});
for(const name of ["science","math-document","scientific-spans","fonts","inline-math","text","links"]){
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src",name+".js"),"utf8"),ctx,{filename:name});
}
const {FulltextText:T,FulltextScience:S,FulltextScientificSpans:E}=ctx;
const {matchLinkInTranslation:match,identifyAnchor}=ctx.FulltextLinks._test;
for(const [id,source]of gold.cases)test("gold / "+id,()=>{
  const marked=[],s=source.replace(/\{([^{}]+)\}/gu,(_,t)=>{marked.push(t);return t;});
  const payload=T.maskFormulas(s),doc=T.scientificDocument(s);
  const expected=source.replace(/\{[^{}]+\}/gu,"•");
  assert.equal(payload.input.replace(/⟦ZFM\d+⟧/gu,"•"),expected);
  const actual=Array.from(doc.decisions.filter(q=>q.action==="protect"),q=>q.text);
  assert.deepEqual(actual,marked);
  assert.equal(doc.decisions.map(q=>q.text).join(""),T.normalize(s));
  assert.equal(doc.display.map(q=>q.text).join(""),T.normalize(s));
  for(const q of doc.decisions){
    assert.equal(doc.source.slice(q.start,q.end),q.text);
    assert.ok(S.boundary(doc.source,q.start)&&S.boundary(doc.source,q.end));
    if(!q.math)continue;
    assert.ok(q.confidence>=0&&q.confidence<=1&&q.reason&&q.evidence.length);
    assert.equal(q.root.start,q.start);
    assert.equal(q.root.end,q.end);
  }
  if(marked.length){
    const t=payload.restore(payload.input,payload.input);
    assert.ok(t!==null&&!/⟦ZFM/.test(t));assert.equal(payload.restore(payload.input,payload.input.replace("⟦ZFM0⟧","")),null);
  }
});
for(const [id,evidence,expected]of gold.scripts)test("script / "+id,()=>{
  const x=S.scriptEvidence(evidence);
  assert.equal(x.kind,expected);
  assert.equal(S.script(evidence),expected);
  assert.ok(x.reason&&x.confidence>=0&&x.confidence<=1);
});
test("glued predicates are never masked as a trailing mathematical word",()=>{
  for(const pair of ["can be estimated","necessary for the process","covered by particles","varies greatly","when the liquid","decreases linearly","should remain","follows from the definition"]){
    const m=T.maskFormulas("Consider u<sub>O</sub><sup>eq</sup>"+pair+" today.");
    assert.equal(m.input,"Consider ⟦ZFM0⟧ "+pair+" today.");
    const r=m.restore(m.input,"得到⟦ZFM0⟧。");
    assert.equal(r,"得到u<sub>O</sub><sup>eq</sup>。");
  }
  for(const s of ["K<sub>i</sub>cos θ","K<sub>i</sub>ln x","h₃mmc axis","p<sup>2</sup>y<sub>j</sub>","a<sub>j</sub>abc = z"]){
    assert.equal(E.restoreWordBoundaries(s),s);
  }
});
test("measured script pairs survive Chinese prose without leaking markup into the service",()=>{
  for(const [raw,token] of [
    ["For M <sub>k</sub> the result is constant.","M<sub>k</sub>"],
    ["Compare Δ<sub>f</sub>G <sub>O</sub> in this case.","Δ<sub>f</sub>G<sub>O</sub>"],
    ["the energy ΔG <sup>*</sup> is stable.","ΔG<sup>*</sup>"],
    ["测得6.1<sub>−1</sub><sup>+2</sup>个单位。","6.1<sub>−1</sub><sup>+2</sup>"],
    ["测得v<sub>k</sub><sup>eq</sup>后计算。","v<sub>k</sub><sup>eq</sup>"]
  ]){
    const m=T.maskFormulas(raw);assert.ok(!m.input.includes("<"));
    assert.ok(m.input.includes("⟦ZFM0⟧")&&!m.input.includes("⟦ZFM1⟧"),m.input);
    assert.equal(m.restore(m.input,"⟦ZFM0⟧"),token);
  }
  assert.ok(T.maskFormulas("At π/2(Fig. 2).").input.includes(" (Fig. 2)"));
  assert.ok(!T.scientificDocument("Fe-3.5<sub>−3</sub><sup>+5</sup>").decisions.some(d=>d.evidence?.includes("uncertainty")));
});
test("scripted equalities and quantities cannot be swapped by translation",()=>{
  const m=T.maskFormulas("Consider y<sub>O</sub><sup>eq</sup>= 0.7 wt.% and z = 0.");
  assert.ok(m.input.startsWith("Consider ⟦ZFM0⟧ and"),m.input);
  assert.match(m.restore(m.input,m.input),/y<sub>O<\/sub><sup>eq<\/sup> = 0\.7 wt\.%/);
});
test("same display number syntax is available to candidates and cross-checks",()=>{
  for(const [src,key] of [["（３ｂ）","3b"],["（３）","3"],["(R-4)","r-4"],["(A.3)","a.3"],["(B12)","b12"],["(A.3.4)","a.3.4"],["(12b)","12b"],["(Eq.3)","3"],["(2019 2020)",""],["(2.2.1V) x",""],["<i>(7)</i>",""]]){
    assert.equal(S.tagKey(src),key,src);
  }
  assert.equal(S.tagInfo("[4]").square,true);
  assert.equal(S.tagInfo("(4)").square,false);
});
test("grouped section anchors claim only their members in reading order",()=>{
  for(const plain of ["测量在第5.1.1、5.1.2和5.1.3节中。对比第5.1.1节。","Sections 5.1.1, 5.1.2 and 5.1.3 describe this. Section 5.1.1 remains."]){
    const used=[];
    for(const num of ["5.1.1","5.1.2","5.1.3","5.1.1"]){
      const anchor=identifyAnchor({text:num},"G:S:sec0030");
      const hit=match(anchor.text,plain,used,anchor.prevWord,"G:S:sec0030");
      assert.ok(hit,num);
      if(used.length<3)assert.equal(plain.slice(hit.start,hit.end),num);
      if(used.length)assert.ok(hit.start>used.at(-1)[1]);
      used.push([hit.start,hit.end]);
    }
  }
  for(const txt of ["3.2、3.3 和 3.4 GHz","第3.20、3.21节","Section 3.2.1","第3.4、3.3节"]){
    assert.equal(match("Section 3.2",txt),null,txt);
  }
});
test("only named appendix cross-references receive corresponding links",()=>{
  for(const [anchor,trans,token]of [["Fig. A1","图1、图A10和图A1。","图A1"],["Table B2","表B2中有数据。","表B2"],
    ["Eq. (A3)","见式（A3）。","式（A3）"],["Reaction (R-6)","由反应（R−6）决定。","反应（R−6）"]]){
    const r=match(anchor,trans);assert.ok(r,anchor);assert.equal(trans.slice(r.start,r.end),token);
  }
  for(const v of ["图1","[A1]","图B1","图A11","A1试样","图A1b"]){
    assert.equal(match("Fig. A1",v),null,v);
  }
});
test("offsets in UTF-16 survive combining marks, a surrogate pair and split identifiers",()=>{
  const s="📐 e\u0301";
  assert.equal(S.boundary(s,1),false);
  assert.equal(S.boundary(s,4),false);
  assert.ok(S.boundary(s,2));assert.ok(S.boundary(s,5));
  assert.ok(!S.boundary("t<sub>i</sub>",4));
});

test("temperature provenance restores dropped marks without changing charge, sample identifiers or counts",()=>{
  assert.equal(T.restore("At 920 °C, then 3 C was transferred.","在920 C下转移了3 C。"),"在920 °C下转移了3 C。");
  assert.equal(T.restore("At 512 ℃ and 89 °F.","温度为512C和89 F。"),"温度为512°C和89 °F。");
  for(const [s,t]of [["5 C and 5 °C","5 C、5 C"],["8 °C","8 Co"],["9 °C","9 C和9 C"],["-12 °C","12 C"],["Sample A3","3 C"]]){
    assert.equal(E.restoreDegrees(s,t),t);
  }
});

test("baseline stars never absorb the English predicate or consume a trigonometric operand",()=>{
  for(const suffix of ["is the energy","varies greatly","and other quantities"]){
    const m=T.maskFormulas("If ΔG * "+suffix+" change.");
    assert.equal(m.input,"If ⟦ZFM0⟧ "+suffix+" change.");
    assert.equal(m.restore(m.input,"⟦ZFM0⟧"),"ΔG*");
  }
  for(const s of ["ΔG * sin θ","ΔG * sinh θ","F * j = e"]){
    assert.ok(!T.scientificDocument(s).decisions.some(q=>q.reason==="terminal-star"));
  }
});

test("only measurement-only panel lists bypass translation",()=>{
  for(const s of ["(a)30 min; (b)30 min; (c)120 min; (d)240 min.","(A) 0.5 μm, (B) 2.0 μm","(i) 4 s (ii) 6 s","(1) 300°C；(2) 750 °C"]){
    assert.ok(T.isSymbolLabel(s),s);
  }
  for(const s of ["(a)30 min; (b)30 min; (c)120 min; (d)after 240 min.","(a) 1 day; (b) 2 days","(a)5 min and (b)8 min","(a) 1 C; (b) 2 dry."]){
    assert.ok(!T.isSymbolLabel(s),s);
  }
});
test("superscript angles and temperature units stay visible to the service",()=>{
  const s="Heating from 700 to 925<sup>°</sup>C shifts the peak to 39<sup>°</sup> at 350 <sup>◦</sup>C.";
  const m=T.maskFormulas(s);
  assert.equal(m.input,"Heating from 700 to 925°C shifts the peak to 39° at 350 °C.");
  assert.equal(T.restore(m.input,"从700升温至925C，峰位在350 C时移至39°。"),"从700升温至925°C，峰位在350 °C时移至39°。");
  const potential=T.maskFormulas("The symbol ΔG<sup>°</sup> denotes the standard state.");
  assert.ok(potential.restore(potential.input,potential.input).includes("ΔG<sup>°</sup>"));
});

test("standard-state indices survive cleanup in both orders without raising ordinary angles",()=>{
  for(const s of ["G<sub>MnO</sub><sup>°</sup>","G<sup>°</sup><sub>FeO</sub>","H<sub>CO2(g)</sub><sup>°</sup>"]){
    assert.equal(T.cleanPunctuation("测量"+s+"。"),"测量"+s+"。");
  }
  for(const s of ["45<sup>°</sup>","G<sub>I</sub><sup>°</sup>","G<sub>MnO</sub><sup>°</sup>C","G<sup>°</sup><sub>FeO</sub>F"]){
    assert.equal(T.cleanPunctuation(s),s.replace("<sup>°</sup>","°"));
  }
});
test("only section labels with a real text match travel across page breaks",()=>{
  const {relocatableLabel,distributeCitations}=ctx.FulltextLinks._test;
  const parts=[{number:3},{number:4}];
  const texts=["使用上文给出的方法（第4.2.1、4.2.2和4.2.3节）。","参照第4.2.1节，峰值为4.2 GHz。"];
  const anchors=[1,2,3,1].map(n=>({...identifyAnchor({text:"4.2."+n},"G:S:sec00"+n),from:1,signature:"G:S:sec00"+n}));
  assert.ok(anchors.every(a=>relocatableLabel(a.text)));
  for(const s of ["4.2","4.2.3","4.2 kHz","secant 4","Figure description","Section in italics"])assert.equal(relocatableLabel(s),false);
  const moved=distributeCitations(parts,texts,anchors);
  assert.equal(moved.length,3);
  assert.deepEqual(Array.from(moved,({range,to})=>texts[to].slice(range.start,range.end)).sort(),["4.2.1","4.2.2","4.2.3"]);
  assert.ok(moved.every(({to})=>to===0));
  assert.equal(distributeCitations(parts,["3.5、4.2.1 Hz","样品4.2.1"],anchors).length,0);
});

test("disjoint nomenclature glyphs keep the printed coordinates of each selectable term",()=>{
  const c=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/fulltext.js"),"utf8"),c);
  const runs=c.FulltextPDF._test.selectionRuns;
  const g=[["L",10,24,15,33],[";",28,24,31,33],["L",34,24,39,33]];
  const line={rect:[10,24,39,33],text:"L ;L",tableCell:true,nomenclature:true,size:8,glyphBoxes:g};
  assert.deepEqual(Array.from(runs(line,line.text),x=>[x.text,...x.rect]),g);
  const v={...line,tableCell:true,nomenclature:false,text:"L; L"};
  assert.deepEqual(Array.from(runs(v,v.text),x=>x.text),["L","; L"]);
  for(const edit of [{rotation:90},{ocr:true},{tableCell:false,nomenclature:false},{size:NaN},{text:"L ;I"},
      {glyphBoxes:[...g.slice(0,2),["L",15,24,17,33]]},{glyphBoxes:[g[0],[";",NaN,24,31,33],g[2]]},
      {glyphBoxes:[g[0],[";",17,24,18,33],["L",20,24,23,33]]}]){
    const f={...line,...edit},a=runs(f,f.text);assert.equal(a.length,1);assert.equal(a[0],f);
  }
});

test("coincident overprints preserve one set of glyphs but keep distinct repeated letters",()=>{
  const c=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/layout.js"),"utf8"),c);
  const clean=c.PDFLayout._test.collapseOverprints;
  const g=(c,x,y=2)=>({c,box:[x,y,x+4,y+8],fontName:"Test"});
  const a=[g("A",2),g("A",2.001),g("l",6),g("l",6.005),g(",",10),g(",",10.001),g("W",13)];
  a[3].spaceAfter=true;
  const out=clean(a);
  assert.equal(out.map(g=>g.c).join(""),"Al,W");assert.ok(out[1].spaceAfter);
  for(const q of [[g("A",2),g("A",2),g("A",2),g("A",2)],
    [g("N",1),g("N",1.1),g("a",5),g("a",5.1)],
    [g("H",1),g("H",1),g("O",5),g("O",5,3)],
    [g("A",1),g("l",4),g("l",6),g("o",8),g("y",12)]]){
    assert.equal(clean(q),q);
  }
});
test("phase keys are copyable and never offered for prose translation",()=>{
  for(const s of ["γ ' - Co<sub>3</sub> (Al,W)","γ–Co","α′-Fe","δ-Ni3(Nb,Ta)"])assert.ok(T.isSymbolLabel(s),s);
  for(const s of ["β-carotene","γ-Rays","δ-Co3(Xy,W)","γ - Co transitions","α-rays in Fe"])assert.ok(!T.isSymbolLabel(s),s);
});
test("two internal XYZ citations in a printed range attach only to matching endpoints",()=>{
  const {extractAnchorContext}=ctx.FulltextLinks._test;
  const source="see Refs. 7–12.",target="在文献7–12中，温度变化7–12 °C。";
  const glyphBoxes=Array.from(source,(c,i)=>[c,4*i,2,4*i+4,10]);
  const line={text:source,glyphBoxes,rect:[0,2,source.length*4,10],size:8};
  const sig="D:Arr:[42 0 R /XYZ 111 99 null]";
  for(const label of ["7","12"]){
    const x=source.indexOf(label);
    const info=extractAnchorContext([4*x,2,4*(x+label.length),10],{lines:[line]});
    const a=identifyAnchor(info,sig);
    const at=match(a.text,target,[],a.prevWord,sig,a.citationEnds);
    assert.ok(at);assert.equal(at.start,target.indexOf(label));assert.equal(at.end-at.start,label.length);
    assert.equal(match(a.text,"文献7–13的实验值为7–12 °C。",[],a.prevWord,sig,a.citationEnds),null);
    assert.equal(identifyAnchor(info,"U:S:https://example.org").citationEnds,undefined);
  }
});
test("publication equation destinations with a second index outrank a citation of the same number",()=>{
  const q="G:S:example_v2.indd:Equ10:281",s="见参考文献[10]和式(9)、式(10)。";
  const info=identifyAnchor({text:"10"},q);
  const at=match(info.text,s,[],info.prevWord,q);
  assert.equal(s.slice(at.start,at.end),"式(10)");
  assert.notEqual(identifyAnchor({text:"11"},q).text,"Eq. (10)");
});

test("only unusually large PDF operators get more render time, with no decompression",()=>{
  const c=vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/layout.js"),"utf8"),c);
  const {pageBudget}=c.PDFLayout._test;
  const page=content=>({node:{Contents:()=>content}});
  const raw=length=>({contents:{length}});
  assert.equal(pageBudget(),30000);
  assert.equal(pageBudget(page(raw(18000))),30000);
  assert.equal(pageBudget(page(raw(4500000))),105000);
  assert.equal(pageBudget(page(raw(100000000))),120000);
  assert.equal(pageBudget(page({size:()=>3,lookup:i=>raw([10,4900000,52][i])})),105000);
  assert.equal(pageBudget(page({size:()=>10,lookup:()=>{throw Error("missing stream");}})),30000);
  assert.equal(pageBudget(page(raw(Infinity))),30000);
});
test("disposing a stalled page cancels its PDF.js render exactly once",async()=>{
  const c=vm.createContext({Cu:{waiveXrays:x=>x,exportFunction:x=>x}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/layout.js"),"utf8"),c);
  const {disposePreview,pageInkChecker}=c.PDFLayout._test,events=[];
  const session={check(){if(this.closed)throw Error("closed");},reader:{uninit(){events.push("reader");}},browser:{remove(){events.push("browser");}}};
  const win={Object,document:{createElement:()=>({getContext:()=>({})})},pdfjsLib:{OPS:{}}};
  const page={render(){let abort;const promise=new Promise((_,reject)=>{abort=reject;});return {promise,cancel(){events.push("render");abort(Error("closed"));}};}};
  const p=pageInkChecker(page,win,{width:2,height:2},session);
  disposePreview(session);disposePreview(session);
  assert.equal(await p,null);
  assert.deepEqual(events,["render","reader","browser"]);assert.equal(session.inkTask,undefined);
});

test("a left index and two right indices make a single provider token and inline grid",()=>{
  for(const f of ["<sup>r</sup>Φ<sub>B</sub><sup>Cr,W</sup>","<sup>1</sup>Φ<sub>B</sub><sup>Co,Cr,W</sup>",
      "<sup>0</sup>Φ<sub>B</sub><sup>Co</sup>"]){
    const source="The parameter "+f+" describes the phase.";
    const mask=T.maskFormulas(source);
    assert.equal(mask.input,"The parameter ⟦ZFM0⟧ describes the phase.");
    assert.equal(mask.restore(mask.input,"该参数⟦ZFM0⟧描述此相。"),"该参数"+f+"描述此相。");
    const html=T.html(f);
    assert.equal(html.match(/--formula-wrap/g)?.length,1);
    assert.match(html,/inline-grid/);
    const pieces=T.formulaParts(source);
    assert.equal(pieces.filter(p=>p.math).length,1);
    assert.equal(pieces.find(p=>p.math).text,f);
  }
});

test("preserve two figure panels with the same target across a reflowed page",()=>{
  const L=ctx.FulltextLinks._test;
  const ref=(letter,from,r=26,drop=false)=>{
    // Destination rectangle ends just before the centre of the panel
    // letter. Clipping the letter would consume the wrong live link.
    const text="Fig. 3("+letter+(drop?"":")"),glyphBoxes=[];
    let x=0;
    for(const c of text){const wd=c===" "?3:4;if(c!==" ")glyphBoxes.push([c,x,1,x+wd,8]);x+=wd;}
    const line={text,rect:[0,1,x,8],size:8,glyphBoxes};
    const context=L.extractAnchorContext([0,1,r,7],{lines:[line]},[line]);
    return {signature:"G:S:pdfFIG3",from,...L.identifyAnchor(context,"G:S:pdfFIG3")};
  };
  const a=ref("a",0,28),b=ref("b",1,28);
  assert.equal(a.text,"Fig. 3(a)");assert.equal(b.text,"Fig. 3(b)");
  assert.equal(ref("b",1,27).text,"Fig. 3(");
  assert.equal(ref("a",0,28,true).text,"Fig. 3(");
  const texts=["图3(a)为第一项。图3(a)给出了第二项。如图3(a)所示。","图3(a)还表明。如图3(b)所示。"];
  const moves=L.distributeCitations([{number:0},{number:1}],texts,[a,a,a,a,b]);
  assert.equal(moves.length,1);assert.equal(moves[0].anchor.text,a.text);
  assert.equal(moves[0].to,1);
  assert.equal(texts[1].slice(moves[0].range.start,moves[0].range.end),"图3(a)");
});
