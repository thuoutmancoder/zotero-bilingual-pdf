"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const context=vm.createContext({TextEncoder});
for(const name of ["science","math-document","scientific-spans","fonts","inline-math","text","printed-math","equations"])
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/"+name+".js"),"utf8"),context);
const {FulltextText:T,FulltextEquations:E}=context;
const sample=require("./fixtures/reaction-geometry.json");
const latex=[
  "3Fe+2H_{3}PO_{4}=Fe_{3}(PO_{4})_{2}+H_{2}",
  "4Fe+4H_{3}PO_{4}+3O_{2}=4FePO_{4}+6H_{2}O",
  "2Cr+2H_{3}PO_{4}=2CrPO_{4}+3H_{2}"
];
// Compact, anonymised geometry in millipoints. As in the printed PDF,
// operators are painted before elements, and all indices are painted last.
function page(rows) {
  const lines=[],print=[];
  for(const {lines:groups,points} of rows){
    const glyphs=points.map(([c,x,y,X,e])=>[c,x/1000,y/1000,X/1000,e/1000,0,c.charCodeAt(0),1,"",""]);
    print.push(...glyphs);
    for(const [text,indices] of groups){
      const boxes=indices.map(i=>{
        const [c,x,y,X,e]=glyphs[i];return [c,x,y-e*.68,X,y+e*.22];
      });
      const rect=[Math.min(...boxes.map(g=>g[1])),Math.min(...boxes.map(g=>g[2])),
        Math.max(...boxes.map(g=>g[3])),Math.max(...boxes.map(g=>g[4]))];
      lines.push({text,size:glyphs[indices[0]][4],rect,glyphBoxes:boxes,equation:T.isEquation(text)});
    }
  }
  return {lines,blocks:[],width:595,height:794,refLines:[],mathInk:{print,faces:["Roman"],rules:[],marks:[]}};
}
const recognize=l=>E.recognizePage(l,null,1,{}, {enabled:true,cloud:false});

test("consecutive display reactions own every detached digit exactly once",async()=>{
  const layout=page(sample);
  const result=await recognize(layout);
  assert.deepEqual(Array.from(result,q=>q.physicalLatex),latex);
  assert.equal(layout.displayLines.size,layout.lines.length);
  assert.equal(result.flatMap(q=>q.lines).length,layout.lines.length);
  for(const [i,q] of result.entries()) {
    assert.equal(q.impression.glyphs.length,sample[i].points.length);
    assert.equal(q.impression.glyphs.slice().sort((a,b)=>a.order-b.order).map(g=>g.copy).join(""),
      latex[i].replace(/[{}_]/g,""));
    if(i>0)assert.ok(result[i-1].eraseRect[3]<=q.eraseRect[1]);
  }
});
test("a lone reaction is selectable even with no numbered or previously detected neighbour",async()=>{
  for(const i of [1,2]){
    const layout=page([sample[i]]);
    layout.lines.reverse();layout.mathInk.print.reverse();
    assert.equal((await recognize(layout))[0]?.physicalLatex,latex[i]);
  }
});
test("a full reaction can include compounds, ionic charges, hydrates and physical states",()=>{
  for(const s of [
    "4Fe + 4H PO + 3O = 4FePO + 6H O",
    "2Cr + 2H PO = 2CrPO + 3H",
    "Ca(OH)2 + 2HCl = CaCl2 + 2H2O",
    "ZnSO₄·7H₂O → ZnSO₄ + 7H₂O",
    "AgNO<sub>3</sub>(aq) + NaCl(aq) → AgCl(s) + NaNO<sub>3</sub>(aq)",
    "Fe<sup>3+</sup> + 3OH<sup>−</sup> ⇌ Fe(OH)<sub>3</sub>",
    "3BaCl2 + Al2(SO4)3 = 3BaSO4 + 2AlCl3"
  ]){
    assert.equal(T.isChemicalReaction(s),true,s);
    assert.equal(T.isEquation(s),true,s);
  }
});
test("prose, material descriptions, units and unknown symbols stay translatable",()=>{
  for(const s of [
    "The reaction 2Cr + 2H3PO4 = 2CrPO4 + 3H2 was studied.",
    "H3PO4 + Fe = FePO4 and hydrogen", "Samples + FePO4 = active",
    "Compounds + 2ZnO = 5H2O", "FePO4 + 2XxCl = 2FeO", "H3PO4 = 85 wt% by mass",
    "SEM + TEM = XRD", "NaCl + BaCl2 = products", "FePO4 + Ca = 25 mT"
  ])assert.equal(T.isChemicalReaction(s),false,s);
  assert.equal(T.isEquation("The reaction 2Cr + 2H3PO4 = 2CrPO4 + 3H2 was studied."),false);
});
test("a reaction-looking table cell, reference or caption cannot become a display",async()=>{
  for(const kind of ["table","reference","caption","block"]){
    const layout=page([sample[1]]),line=layout.lines[0];
    if(kind==="table")line.tableCell=true;
    if(kind==="reference")layout.refLines=[line];
    if(kind==="caption")layout.regions=[{role:"caption",rect:line.rect}];
    if(kind==="block")layout.blocks=[{rect:line.rect,lines:[line]}];
    assert.equal((await recognize(layout)).length,0,kind);
  }
});

test("check the recorded output, including an unseeded source row, after printing",async()=>{
  const layout=page(sample);
  const result=await recognize(layout);
  const recorded=new Set(result.slice(0,2).map(e=>e.lines));
  const check=()=>E.checkDisplays(layout,recorded);
  assert.deepEqual(Array.from(check(),q=>q.ok),[true,true,false]);
  assert.equal(check()[2].printed,"");
  assert.match(check()[2].position,/右侧/);
  layout.displayBands.pop();
  assert.equal(check().length,3);
  assert.equal(check()[2].label,"反应式");
  layout.lines.find(l=>l.text.includes("2Cr")).tableCell=true;
  assert.ok(check().every(q=>q.ok));
  assert.equal(E.checkDisplays(page(sample),new Set()).length,0,"user disabled formula processing");
});

test("separate complete reactions even in tightly spaced rows with a shared leading edge",async()=>{
  const close=structuredClone(sample.slice(1));
  for(const g of close[1].points)g[2]-=8400;
  const layout=page(close);
  const result=await recognize(layout);
  assert.deepEqual(Array.from(result,q=>q.physicalLatex),latex.slice(1));
});

test("reversible reaction signs survive both recognition and the display renderer",async()=>{
  for(const [glyph,command]of [["⇌","rightleftharpoons"],["↔","leftrightarrow"],["→","to"]]){
    const row=structuredClone(sample[2]);
    row.points.find(g=>g[0]==="=")[0]=glyph;
    row.lines[0][0]=row.lines[0][0].replace("=",glyph);
    const r=(await recognize(page([row])))[0];
    assert.equal(r?.physicalLatex,latex[2].replace("=","\\"+command));
    assert.ok(E.renderLatexExpr(r.latex).includes(glyph));
  }
});

test("classification is bounded and does not turn labels into reactions",()=>{
  for(const input of ["() + H2 = NaCl","2Fe + [Na(Cl]) = 3Zn", "2Fe + SO3 = ","2Fe + 3 = H2",
    "3Fe + Fe2O3 = "+("Fe".repeat(20000)), "XRD + EDS = Fe3O4", "a + b = c", "C + C = 2C"])
    assert.equal(T.isChemicalReaction(input),false,input.slice(0,30));
});
test("a pooled OCR box over three independent reactions cannot inflate the first or clip its neighbours",async()=>{
  const layout=page(sample);
  const wide={role:"formula",rect:[303,673,448,724],
    latex:"\\begin{aligned}a=b\\\\c=d\\\\e=f\\end{aligned}"};
  layout.equationRegions=[wide];
  const result=await recognize(layout);
  assert.deepEqual(Array.from(result,q=>q.physicalLatex),latex);
  assert.ok(result.every(q=>!q.ppLatex));
  const singles=[{role:"formula",rect:[305,694,445,703],latex:latex[1]}];
  for(const regions of [[wide,...singles],[...singles,wide]]){
    const p=page(sample);p.equationRegions=regions;
    const a=await recognize(p);
    assert.deepEqual(Array.from(a,e=>e.physicalLatex),latex);
    assert.equal(a[1].ppLatex,latex[1]);
    assert.ok(a[0].fullRect[3]<a[1].fullRect[1] && a[1].fullRect[3]<a[2].fullRect[1]);
  }
});
