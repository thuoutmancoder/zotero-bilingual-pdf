"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");
const ctx=vm.createContext({TextEncoder,URL});
for(const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","inline-math",
  "text","bitmap-math","formula-ink","math-art","printed-math","equations"])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),ctx,{filename:name+".js"});
const {FulltextMathDocument:D,FulltextText:T,FulltextEquations:E,FulltextPrintedMath:P,
  FulltextInlineMath:I,FulltextMathArt:A}=ctx;
const scan=p=>E.recognizePage(p,()=>assert.fail("display test must not upload"),1,{check(){}},{enabled:true});
function line(text,x=86,y=120,size=10) {
  const chars=[...T.plain(text)],rect=[x,y,x+chars.length*size*.5,y+size];
  return {text,rect,size,equation:T.isEquation(text),
    glyphBoxes:chars.map((c,i)=>[c,x+i*size*.5,y,x+(i+.98)*size*.5,y+size])};
}
const page=lines=>({width:600,height:800,lines,blocks:[],refLines:[]});
const slot=(c,x,y=128,em=10)=>[c,x,y,x+em*.48,em,0,c.codePointAt(0),1,"",""];
function framed() {
  const a=line("x=y"),b=line("(A2)",265);
  const print=[a,b].flatMap(q=>q.glyphBoxes.map(([c,x])=>slot(c,x)));
  const p=page([a,b]);
  p.mathInk={print,frames:[[85.8,119.5,106,130.5]],faces:["Math"],marks:[],rules:[],outlines:{}};
  return p;
}
const figure=(c,x,y=20,em=10)=>({c,x,y,r:x+em*.45,em,copy:c,face:"Math",code:c.codePointAt(0)});
const plain=o=>JSON.parse(JSON.stringify(o));
test("one tree carries UTF-16 offsets, raw Unicode and both script slots",()=>{
  const q=D.span("𝑥ᵢ²=μ₀",{start:37,source:"native",confidence:.96});
  assert.equal(q.source,"native");
  assert.equal(q.start,37);assert.equal(q.end,44);
  assert.equal(q.confidence,.96);
  const [x,sign,mu]=q.children;
  assert.equal(x.kind,"scripts");assert.equal(x.base.text,"𝑥");
  assert.equal(x.base.end,39);assert.equal(x.sub.start,39);
  assert.equal(x.sub.children[0].text,"i");assert.equal(x.sub.children[0].raw,"ᵢ");
  assert.equal(x.sup.children[0].text,"2");
  assert.equal(sign.kind,"relation");
  assert.equal(mu.sub.children[0].text,"0");
});
test("scripts survive a round trip across Unicode, tagged text and TeX",()=>{
  for(const [s,t] of [["SiO₂","SiO_{2}"],["Fe₃O₄","Fe_{3}O_{4}"],
    ["x²+y²","x^{2}+y^{2}"],["μᵣ","\\mu_r"],["eᵏᵗ","e^{kt}"],
    ["ε<sub>r</sub><sup>2</sup>","\\epsilon^{2}_{r}"],
    ["SO₄²⁻","SO_4^{2-}"],["PV=nRT","PV=nRT"],["E=mc²","E=mc^2"]])
    assert.equal(D.compare(D.span(s),D.latex(t)).ok,true,s);
  assert.equal(D.notation("T<sup>2</sup><sub>i</sub>"),"T^{2}_{i}");
  assert.equal(D.notation("M<sub>x<sup>2</sup></sub>"),"M_{x^{2}}");
  assert.equal(D.notation("M<sub>bad"),"");
});
test("signature distinguishes radical reach, denominator order, outer powers and charge sign",()=>{
  for(const [a,b] of [["\\frac{u}{v}","\\frac{v}{u}"],["\\sqrt{uv}","\\sqrt{u}v"],["u/v","\\frac{u}{v}"],
    ["{xy}^{2}","xy^{2}"],["x^{2}y_{2}","x_{2}y^{2}"],["Na^+","Na^-"],["M_{r}","M^{r}"],
    ["\\bar{x}","x"],["\\overset{T}{\\to}","\\underset{T}{\\to}"]])
    assert.equal(D.compare(D.latex(a),D.latex(b)).ok,false,a);
  const f=D.latex("\\frac{a}{\\sqrt[3]{b_{i}^{2}}}");
  assert.equal(f.children[0].kind,"fraction");
  assert.equal(f.children[0].denominator.children[0].kind,"root");
  assert.equal(f.children[0].denominator.children[0].degree.children[0].text,"3");
  assert.equal(D.compare(D.latex("x^{\\prime\\prime}"),D.latex("x^{″}")).ok,true);
});
test("partial notation keeps adjacent terms, never fabricates an operand or certifies unknown syntax",()=>{
  const root=D.latex("p+\\notKnown{y}=z");
  assert.equal(root.unresolved,1);
  assert.equal(root.children.at(-1).text,"z");
  assert.equal(root.children[2].reason,"command");
  assert.equal(D.compare(root,root).ok,false);
  assert.equal(D.emit(root),"");
  for(const s of ["x^","\\frac{a}","\\sqrt{}","x_{a","{".repeat(5000),"x".repeat(20000),"\\begin{cases}m=1"])
    assert.ok(D.latex(s).unresolved,s.slice(0,24));
  assert.ok(D.span("x<sub></sub>").unresolved);
});
test("tag syntax does not confer ownership on a citation or appendix by itself",()=>{
  assert.equal(D.tag("（３a）"),"(3a)");
  assert.equal(D.tag("(R-6)"),"(R-6)");
  assert.equal(D.label("(A1)"),"");
  assert.equal(D.label("(A1)",true),"(A1)");
  assert.equal(D.label("[15]"),"");
  assert.equal(D.label("[15]",true),"[15]");
  for(const s of ["Eq. 2","Section 1","(abc)","[p. 8]","(2) text"])assert.equal(D.tag(s),"");
});
test("only independent corroboration increases confidence; higher scores cannot undo a sign",()=>{
  const band={number:"(5)",lines:[line("x=a-b")]},doc=D.display(band);
  const root=D.latex("x=a-b",{source:"print"});
  assert.equal(D.offer(doc,root,{confidence:.8}).accept,true);
  D.offer(doc,root,{confidence:1});
  assert.equal(doc.confidence,.8);
  const wrong=D.latex("x=a+b",{source:"model"});
  assert.equal(D.offer(doc,wrong,{confidence:1}).accept,false);
  assert.equal(doc.conflicts.length,1);
  assert.equal(doc.confidence,.8);
  D.offer(doc,D.latex("x=a-b",{source:"geometry"}),{confidence:.9});
  assert.ok(doc.confidence>.97);
  assert.equal(doc.root,root);
  assert.equal(Object.hasOwn(plain(band),"mathDocument"),false);
});
test("inline stacking shares the attachment plan without treating a reference as a charge",()=>{
  const r=(text,tag)=>({text,tag,style:""});
  const lowerFirst=[r("μ"),r("r","sub"),r("2","sup")];
  const plan=D.runs(lowerFirst,{stack:I._test.kind});
  assert.equal(plan.pairs.length,1);
  assert.equal(plan.pairs[0].type,"power");
  assert.equal(plan.children[0].base.index,0);
  const primeFirst=[r("ε"),r("′","sup"),r("r","sub")];
  assert.equal(D.runs(primeFirst,{stack:I._test.kind}).pairs[0].topFirst,true);
  assert.equal(D.runs([r("CO"),r("2","sub"),r("23","sup")],{stack:I._test.kind}).pairs.length,0);
  const single=D.runs([r("Fe"),r("3","sub")]);
  assert.equal(single.children[0].sub.children[0].index,1);
});
test("small nested labels follow the measured nucleus, not the majority of characters",()=>{
  const run=[figure("t",0,20,5.6),figure("c",2.4,21.1,5),figure("−",5,21.1,5),figure("a",7.5,21.1,5)];
  assert.deepEqual(plain(D.smallRow(run,2)),["","sub","sub","sub"]);
  assert.equal(D.smallRow(run,0),undefined);
  assert.equal(D.smallRow(run.map(g=>({...g,y:20})),2),undefined);
  assert.equal(D.smallRow(run.map((g,i)=>i===2?{...g,x:40}:g),2),undefined);
});
test("geometry terms retain both levels of a fraction under a radical",()=>{
  const source=[{c:"x",sub:"s",sup:"2"},{c:"="},{rad:[{num:[{c:"p"}],den:[{c:"b",sub:[{c:"i"}]}]}]}];
  const tree=D.terms(source);
  assert.equal(tree.children[0].kind,"scripts");
  assert.equal(tree.children[2].body.children[0].kind,"fraction");
  const result=D.operands(tree);
  assert.equal(result[2].rad[0].den[0].sub[0].c,"i");
  assert.equal(result[0].sub,"s");
  assert.equal(result[0].sup,"2");
  assert.equal(D.terms([{num:[{c:"x"}]}]).unresolved,1);
});
test("a vision-only location uses aligned source glyphs and ignores any proposed transcription",async()=>{
  const original={...line("x/y"),equation:false};
  const p=page([original]);
  p.visionRegions=[{role:"formula",source:"vision",id:"01",rect:[80,118,109,134],score:.9,latex:"a=b",witness:"a=b"}];
  const [entry]=await scan(p);
  assert.equal(entry.route,"native");
  assert.equal(entry.latex,"x/y");
  assert.equal(entry.modelSource,"vision");
  assert.equal(entry.mathDocument.root.source,"native");
  assert.deepEqual(plain(entry.fullRect),original.rect);
  assert.equal(E._test.modelRegions([],600,800,p.visionRegions)[0].latex,undefined);
  assert.equal(JSON.stringify(entry).includes("mathDocument"),false);
});

test("post-equation unit clauses translate cleanly without touching prose",()=>{
  assert.equal(T.label(", in mol∙m<sup>−3</sup>.","zh-CN"),"，单位为 mol∙m<sup>−3</sup>。");
  assert.equal(T.label(", in mol∙m<sup>−3</sup>.","zh-TW"),"，單位為 mol∙m<sup>−3</sup>。");
  assert.equal(T.label("in kg/m<sup>3</sup>","zh-CN"),"单位为 kg/m<sup>3</sup>");
  assert.equal(T.label(", in iron.","zh-CN"),undefined);
  assert.equal(T.label(", in Section 3.","zh-CN"),undefined);
  assert.equal(T.label(", in this work.","zh-CN"),undefined);
});

test("inline condition dual-scripts add vertical clearance between upper and lower indices",()=>{
  const packed=I.pack([
    {text:"w",tag:"span",style:""},
    {text:"Mn",tag:"sub",style:"font-size:72%"},
    {text:"equi",tag:"sup",style:"font-size:72%"}
  ]);
  const wrapper=packed.find(x=>x.items?.length===2);
  const grid=wrapper?.items?.[1];
  assert.ok(grid?.items?.length===2);
  assert.ok(grid.style.includes("padding-right:.035em"));
  assert.ok(grid.items[0].items[0].style.includes("vertical-align:-.45em"));
  assert.ok(grid.items[1].items[0].style.includes("vertical-align:.68em"));
});
test("a location score cannot promote a footer, table cell, occupied paragraph, OCR ghost or invalid box",async()=>{
  const cue={role:"formula",source:"vision",id:"02",rect:[80,118,115,135],score:.95};
  for(const change of [{score:0},{score:2},{score:NaN},{source:"svg"},{role:"header"},{rect:[10,10,601,50]},
    {rect:[1,1,1,30]},{rect:[81,119,NaN,140]},{rect:[1,1,580,799]}])
    assert.equal(E._test.modelRegions([],600,800,[{...cue,...change}]).length,0);
  for(const extra of [{identifier:true},{tableCell:true},{rotation:1},{ocr:true},{glyphBoxes:[]},{occupied:true}]) {
    const q={...line("x/y"),equation:false,...extra},p=page([q]);
    p.visionRegions=[cue];
    if(extra.occupied)p.blocks.push({rect:q.rect,lines:[q],text:q.text});
    assert.equal((await scan(p)).length,0);
  }
});
test("a frame plus a detached label produces one physical and semantic plan",async()=>{
  const p=framed();
  const [entry]=await scan(p);
  assert.equal(entry.number,"(A2)");
  assert.equal(entry.latex,"x=y");
  assert.equal(entry.route,"printed");
  const doc=entry.mathDocument;
  assert.equal(doc.tag,"(A2)");
  assert.equal(doc.physical.children.length,3);
  assert.equal(doc.root.children[1].kind,"relation");
  assert.deepEqual(plain(doc.structure.children.map(q=>q.slots)),[[0],[1],[2]]);
  assert.equal(p.displayBands[0].mathDocument,doc);
});
test("an unknown, bounded outline in a verified frame cannot be dropped, guessed or exported as a complete equation",async()=>{
  const p=framed();
  p.mathInk.marks.push(["?",102,122,105,127]);
  p.mathInk.outlines[0]=[[0,102,122,1,105,124,1,102,127,4],[1,0,0,1,0,0],false];
  const found=await scan(p);
  const b=p.displayBands[0];
  assert.equal(found.length,0);
  assert.equal(b.number,"(A2)");
  assert.equal(b.impression.glyphs.length,7);
  assert.equal(b.impression.art.length,1);
  assert.equal(b.impression.art[0].c,"\u200b");
  assert.equal(b.mathDocument.physical.unresolved,1);
  assert.equal(b.mathDocument.physical.children.at(-1).kind,"ink");
  assert.equal(b.physicalLatex,undefined);
  assert.equal(E.checkDisplays(p,new Set([b.lines]))[0].review,true);
  assert.equal(A.decode([{c:"?",x:102,t:122,r:105,b:127,pen:p.mathInk.outlines[0]}],10),undefined);
});
test("a visual candidate cannot discard genuine source ink or pick up unrelated table text",async()=>{
  const p=framed();
  const obstacle=line("Results",134,120);
  p.lines.push(obstacle);
  p.blocks.push({lines:[obstacle],text:obstacle.text,rect:obstacle.rect});
  p.visionRegions=[{role:"formula",source:"vision",score:.99,id:1,rect:[83,119,300,135]}];
  await scan(p);
  assert.ok(!p.displayBands.some(b=>b.lines.includes(obstacle)||b.impression?.glyphs.some(g=>g.x===134)));
  const a=figure("a",1),b=figure("b",5);
  assert.equal(D.placement([a,b],[b,a]),true);
  assert.equal(D.placement([a,b],[b,b]),false);
  assert.equal(D.placement([a,b],[a]),false);
  assert.equal(D.placement([a,b],[a,{...b}]),false);
});
test("physical fraction order tracks both scripts and keeps all actual source coordinates",()=>{
  const p=framed(),q=p.lines[0];
  p.mathInk.print=[slot("a",86),slot("=",91),slot("d",99,133),slot("n",99,122)];
  p.mathInk.rules=[[98,124,106,.4]];
  q.rect=[84,113,108,136];q.glyphBoxes=[];
  p.lines=[q];
  const eq={fullRect:q.rect,lines:[q],eraseRect:[81,112,109,138]};
  const result=P.project(eq,p);
  assert.equal(result.latex,"a=\\frac{n}{d}");
  const f=result.structure.children.at(-1);
  assert.equal(f.kind,"fraction");
  assert.equal(f.numerator.children[0].baseline,122);
  assert.equal(f.denominator.children[0].baseline,133);
  assert.deepEqual(plain(result.glyphs.map(g=>g.order)),[0,1,3,2]);
});
test("a row break and a column break remain distinct in a system of equations",()=>{
  const f=D.latex("\\begin{cases}x=1&y=2\\\\p=3&q=4\\end{cases}");
  assert.equal(f.unresolved,0);
  const body=f.children[0];
  assert.equal(body.kind,"array");
  assert.equal(body.name,"cases");
  assert.equal(body.children.length,2);
  assert.equal(body.children[0].children.length,2);
  assert.equal(D.compare(f,D.latex("\\begin{cases}x=1&y=2&p=3&q=4\\end{cases}")).ok,false);
});
test("a misplaced number cannot become a label within a physical temperature expression",()=>{
  const near=line("(700 C)",86,120),label=line("(8)",265,122),rest=line("J=2",126,120);
  const p=page([near,rest,label]);
  p.mathInk={frames:[[72,116,162,135]],faces:["Math"],marks:[],rules:[],print:[slot("°",104,121,6)]};
  assert.equal(E._test.extractDisplayEquations(p).some(b=>b.number==="(700 C)"),false);
});
test("two precise levels may merge in extraction, but a sign, exponent or isotope cannot move",()=>{
  const read=(x,s)=>E._test.assessCandidate(s,{lines:[line(x)]});
  assert.equal(read("E<sub>H2,gas</sub>=0.8","E_{H_2,gas}=0.8").evidence,"glyphs");
  assert.equal(read("x²=y₃","x_2=y^3").reason,"glyph-mismatch");
  assert.equal(read("x=a−b","x=a+b").reason,"glyph-mismatch");
  assert.equal(read("SO₄²⁻=x","SO_4^{2+}=x").reason,"glyph-mismatch");
});
function joint(text,latex,pad=2) {
  const a={...line(text),equation:false};
  const [x,y,r,b]=a.rect;
  const p=page([a]);
  p.equationRegions=[{role:"formula",rect:[x-1,y-1,r+1,b+1],score:.79,latex}];
  p.visionRegions=[{role:"formula",source:"vision",score:.96,rect:[x-pad,y-1,r+pad,b+1]}];
  return p;
}
test("a slightly shifted location cannot silence conflicting signed powers or a missing minus",async()=>{
  for(const [text,tex]of [["v=10³","v=10^{-3}"],["x=1.2×10⁴","x=1.2\\times 10^{-4}"],["p=0.2","p=-0.2"]]){
    for(const pad of [1,1.05,2,4]) {
      const p=joint(text,tex,pad),result=await scan(p);
      assert.equal(result.length,0);
      const [band]=p.displayBands;
      assert.equal(band.modelSource,"vision");
      assert.equal(band.ppLatex,tex);
      assert.equal(band.latex,undefined);
      assert.ok(band.rejections.some(v=>v.reason==="glyph-mismatch"));
      assert.deepEqual(plain(band.fullRect),p.lines[0].rect);
    }
  }
});
test("independent source and OCR agreement is usable without widening the native footprint",async()=>{
  const p=joint("K=1.5×10⁻³","K=1.5\\times 10^{-3}");
  const [out]=await scan(p);
  assert.equal(out.route,"local");assert.equal(out.modelSource,"vision");
  assert.equal(out.modelScore,.96);
  assert.equal(out.ppLatex,p.equationRegions[0].latex);
  assert.deepEqual(plain(out.eqRect),p.lines[0].rect);
  const tilted=joint("x²+y²","x_2+y^2");
  assert.equal((await scan(tilted))[0].latex,"x^{2}+y^{2}");
});
test("a high location score cannot launder conflicting transcriptions or adjacent captions",async()=>{
  const p=joint("E=10³","E=10^{-3}");
  p.equationRegions.push({role:"formula",score:.49,rect:p.visionRegions[0].rect,latex:"E=10^3"});
  assert.equal((await scan(p)).length,0);
  assert.equal(p.displayBands[0].ppLatex,"E=10^{-3}");
  const q=joint("x/y","x-y");
  const obstacle=line("caption",86,132);
  q.lines.push(obstacle);q.blocks.push({rect:obstacle.rect,lines:[obstacle],text:obstacle.text});
  q.equationRegions[0].rect[3]=134;
  const [good]=await scan(q);
  assert.equal(good.latex,"x/y");
  assert.equal(good.ppLatex,undefined);
  const ghost={...q.visionRegions[0],latex:"x-y"};
  assert.equal(E._test.modelRegions([ghost],600,800,[])[0].latex,undefined);
  for(const vision of [false,true])for(const first of [false,true]) {
    const r=joint("k=10⁶","k=10^{-6}");
    if(!vision)r.visionRegions=[];
    r.equationRegions[first?"unshift":"push"]({role:"formula",rect:[66,112,141,151],score:.99,latex:"t=1"});
    assert.equal((await scan(r)).length,0);
    assert.equal(r.displayBands[0].ppLatex,"k=10^{-6}");
  }
});
test("unknown vector parts require a valid path and a matching physical footprint",()=>{
  const shape=[0,3,2,1,6,4,1,3,7,4],map=[1,0,0,1,99,120];
  const tryPen=(commands,m=map)=>A.decode([{c:"?",x:102,t:122,r:105,b:127,pen:[commands,m,false]}],10,{framed:true});
  assert.equal(tryPen(shape).mathDocument.unresolved,1);
  assert.equal(tryPen(shape,new Float32Array(map)).mathDocument.unresolved,1);
  for(const bad of [[],[0,3,2,4],shape.slice(0,-2),[0,3,2,8,6,4,1,3,7,4],
    [0,3,2,1,6,NaN,1,3,7,4],[0,3,2,1,4,3,1,3,4,4],Array(515).fill(0)])
    assert.equal(tryPen(bad),undefined);
  for(const m of [[],null,[1,0,0,1,90,119],[1,0,0,0,99,120],[1e5,0,0,1e5,0,0]])
    assert.equal(tryPen(shape,m),undefined);
  assert.equal(A.outline({length:41},[0,0,1,1]),undefined);
  assert.equal(A.decode(null,10),undefined);
});
test("shared script lanes retain intrinsic indices and distinguish a raised power over a tall operand",()=>{
  assert.equal(D.lane("2",.88,-.17),"sup");
  assert.equal(D.lane("2",.88,.17),"sub");
  assert.equal(D.lane("2",.71,-1.03),"sup");
  assert.equal(D.lane("₂",.71,.18),"");
  assert.equal(D.lane("2",.96,-.18),"");
  assert.equal(D.lane("2",-.5,.17),"");
});

function nativePage(lines) {
  return {...page(lines),equationRegions:[],mathInk:{faces:["Math"],rules:[],marks:[],
    print:lines.flatMap(l=>l.glyphBoxes.map(([c,x,y])=>slot(c,x,y+l.size*.8,l.size)))}};
}
function band(p) {
  const lines=p.lines;
  const rect=[Math.min(...lines.map(l=>l.rect[0])),Math.min(...lines.map(l=>l.rect[1])),
    Math.max(...lines.map(l=>l.rect[2])),Math.max(...lines.map(l=>l.rect[3]))];
  return {lines,size:10,fullRect:rect,eqRect:rect,eraseRect:rect.map((n,i)=>n+(i<2?-2:2))};
}
test("a footer proposal needs an exact tag, relation and ink at the bottom edge",async()=>{
  function example(){
    const a=line("p=q+r",60,762),b=line("(7)",258,762),q=nativePage([a,b]);
    q.equationRegions=[{role:"footer",rect:a.rect},{role:"formula",rect:a.rect,score:.85}];
    return q;
  }
  const q=example(),[v]=await scan(q);
  assert.equal(v.physicalLatex,"p=q+r");assert.equal(v.number,"(7)");
  for(const change of [p=>p.mathInk.print.pop(),p=>p.equationRegions.pop(),
    p=>p.lines[0].identifier=true,p=>p.lines[1].ocr=true]){
    const bad=example();change(bad);await scan(bad);
    assert.equal(bad.displayBands.length,0,String(change));
  }
});
test("a numbered series needs two separately projected same-column rows in the right order",async()=>{
  const evidence={sameColumn:true,neighbor:"(3-2)"};
  assert.equal(D.tag("(3-1)"),"");
  assert.equal(D.tag("(3-1)",evidence),"(3-1)");
  for(const bad of ["(3-9)","(2-1)","(3−1)","[3-1]","(3-2)","(3-0)","(3.1-1)"])
    assert.equal(D.tag(bad,evidence),"");
  function setup(first="(3-1)",next="(3-2)",dx=0){
    const a=line("A=bc+d",320,102),b=line("B=de+f",320,140);
    const q=nativePage([a,line(first,510,102),b,line(next,510+dx,140)]);
    q.equationRegions=[a,b].map(l=>({role:"formula",rect:l.rect,score:.92}));
    return q;
  }
  const q=setup();await scan(q);
  assert.deepEqual(plain(q.displayBands.map(b=>b.mathDocument.tag)),["(3-1)","(3-2)"]);
  assert.deepEqual(plain(q.displayBands.map(b=>b.physicalLatex)),["A=bc+d","B=de+f"]);
  const missing=setup();missing.mathInk.print.pop();
  for(const bad of [missing,setup("(3-2)","(3-1)"),setup("(3-1)","(3-3)"),
     setup("(3-1)","(3-2)",25)]) {
    await scan(bad);assert.ok(!bad.displayBands.some(b=>b.number));
  }
});
test("a gutter number grid must not absorb a genuine numeric coefficient",async()=>{
  const body=line("p=q+r",48,135),tag=line("(1)",256,135);
  const side=Array.from({length:12},(_,i)=>line(String((i+6)%10),2,75+12*i,8));
  const p=nativePage([...side,body,tag]);
  const [v]=await scan(p);
  assert.equal(v.physicalLatex,"p=q+r");assert.equal(v.lines.length,1);
  const first=line("3",19,135),p2=nativePage([first,body,tag]);
  await scan(p2);assert.ok(p2.displayBands.some(b=>b.lines.includes(first)));
});
test("an extension origin just beyond the eraser invalidates a clipped replay",()=>{
  const p=nativePage([line("p=q+r",80)]),b=band(p);
  p.mathInk.faces.push("CMEX10");
  p.mathInk.print.push(["?",85,116.9,89,10,1,2,1,"["]);
  assert.ok(P.crossingDelimiter(b,p.mathInk));
  assert.equal(P.project(b,p),undefined);
  p.mathInk.print.at(-1)[2]=84;
  assert.equal(P.project(b,p).latex,"p=q+r");
});
test("an overprinted h shares its original two slots with one searchable symbol",()=>{
  const p=nativePage([line("X=hω",80)]),b=band(p);
  p.mathInk.faces.push("AdvTimes-i","AdvP4C4E59");
  p.mathInk.print[2][5]=1;
  const bar=["\x16",90,128,95,10,2,2,1,""];
  p.mathInk.print.unshift(bar);
  const v=P.project(b,p);
  assert.equal(v.latex,"X=\\hbar\\omega");
  assert.equal(v.glyphs.length,5);
  assert.equal(v.glyphs[0].copy,"\u200b");
  assert.equal(v.glyphs[3].copy,"ℏ");
  assert.ok(v.glyphs.every(g=>Number.isInteger(g.order)));
  bar[1]+=1;
  assert.equal(P.project(b,p),undefined);
});
test("small full-width chemistry digits use the measured attached baseline",()=>{
  const p=nativePage([line("2O2=O4",80)]),b=band(p);
  for(const [i,s] of [..."２O２＝O４"].entries()){
    const g=p.mathInk.print[i];g[0]=s;g[6]=s.codePointAt(0);
    if(i===2||i===5){g[4]=5.5;g[2]+=.62;g[3]=g[1]+3;}
  }
  assert.equal(P.project(b,p).latex,"2O_{2}=O_{4}");
  p.mathInk.print[2][2]=128;
  assert.equal(P.project(b,p).latex,"2O2=O_{4}");
});
test("one-em advances and an explicit operator distinguish small lowered indices from baseline letters",()=>{
  const rows=(text,em=5.5,shift=.65)=>[...text].map((s,i)=>{
    const j=i===1||i===4;
    const c=s.normalize("NFKC");
    const g=figure(c,[10,20.2,26,36,46.2,52,62][i],20+(j?shift:0),j?em:10);
    return {...g,wide:c!==s,r:g.x+g.em,face:/[A-Z]/.test(c)?"Roman":"Other"};
  });
  assert.equal(P._test.expression(rows("PS＝P０＋R"),[]),"P_{S}=P_{0}+R");
  assert.equal(P._test.expression(rows("PS＝P０＋R",5.5,0),[]),"PS=P0+R");
  assert.doesNotMatch(P._test.expression(rows("PS=P0+R"),[]),/P_\{/);
  const loose=rows("PS＝P０＋R");loose[1].x+=1.6;loose[1].r+=1.6;
  assert.doesNotMatch(P._test.expression(loose,[]),/P_\{S\}/);
  const q={c:"S",attached:true,offset:.065,ratio:.55,dx:.03};
  assert.equal(ctx.FulltextScience.script(q),"");
  assert.equal(ctx.FulltextScience.script({...q,fixedAdvance:true}),"sub");
  assert.equal(ctx.FulltextScience.script({...q,fixedAdvance:true,offset:-.065}),"");
});
test("SymbolMT extensible parentheses require original codes, same-face stems and an unbroken run",()=>{
  const make=()=>{
    const row=[figure("x",10),figure("=",16),figure("B",30)];
    for(const [x,text]of [[22,"æççè"],[38,"ö÷÷ø"]]){
      for(const [j,s]of [...text].entries()){
        const code=s.codePointAt(0),c=P._test.symbol(s,"","SymbolMT",code);
        row.push({...figure(c,x,12+j*5,5.5),face:"SymbolMT",code});
      }
    }
    return row;
  };
  const list=make(),order=[];
  assert.equal(P._test.expression(list,[],false,order),"x=(B)");
  assert.equal(order.length,list.length);
  for(const k of [3,4,5,6,7,8,9,10])assert.ok(!P._test.expression(make().filter((_,i)=>i!==k),[]));
  assert.equal(P._test.symbol("÷","","Serif",247),"÷");
  assert.equal(P._test.symbol("÷","","SymbolMT",248),"÷");
});
test("a tilde accent must have a unique nucleus and never replaces a binary operator",()=>{
  const p=nativePage([line("D=A",90)]),b=band(p);
  p.mathInk.print.unshift(["~",91,125,94,10,0,126,1,""]);
  const v=P.project(b,p);
  assert.equal(v.latex,"\\tilde{D}=A");assert.equal(v.glyphs[0].copy,"\u0303");
  p.mathInk.print[0][2]=128;
  assert.equal(P.project(b,p).latex,"");
  const a=["∇","x","=","∅"].map((c,i)=>figure(c,90+i*5));
  assert.equal(P._test.expression(a,[]),"\\nabla x=\\varnothing");
});
test("STIX vector norms keep every printed bar piece and attach a single arrow to the base",()=>{
  const make=()=>{
    const p=nativePage([line("q=V",80)]);
    p.mathInk.faces.push("ExampleSTIXMathExtensions-Regular","ExampleSTIXMath-Italic");
    p.mathInk.print.pop();
    const body=p.mathInk.print;
    for(const x of [90,108])for(const y of [122.5,128,133.5])body.push(["‖",x,y,x+5,10,1,31,1,"\x1f"]);
    for(const x of [95.3,97.5])body.push(["\u20d6",x,125.7,x+2.2,10,2,31,1,"\uFFFD"]);
    body.push(["\u20d7",97.9,125.7,102,10,2,30,1,""],["V",95,128,102,10,0,86,1,""]);
    p.lines[0].glyphBoxes[2]=["V",95,120,102,130];
    p.lines[0].rect=[80,117,113,136];
    return p;
  };
  const p=make(),v=P.project(band(p),p);
  assert.equal(v.latex,"q=\\Vert\\vec{V}\\Vert");
  assert.equal(v.glyphs.length,12);
  assert.equal(v.glyphs.filter(g=>g.copy==="\u200b").length,6);
  for(const idx of [2,4,5,8,10]) {
    const q=make();q.mathInk.print.splice(idx,1);
    assert.ok(!P.project(band(q),q)?.latex);
  }
});

test("sum and integral bounds keep a wider assignment and two lower-level indices",()=>{
  const row=[figure("X",10),figure("=",16),figure("∑",27),figure("A",38),
    figure("i",23.6,29,6),figure("=",27.7,29,6),figure("1",32,29,6),figure("n",28,11,6)];
  assert.equal(P._test.expression(row,[]),"X=\\sum_{i=1}^{n}A");
  const tall=[figure("F",9),figure("=",15),figure("∫",22,23,16),figure("d",33),figure("x",39),
    figure("u",22,7,6),figure("i",24.7,8.5,4),figure("u",22,30,6),figure("0",24.7,31.5,4)];
  assert.equal(P._test.expression(tall,[]),"F=\\int_{u_{0}}^{u_{i}}dx");
  const signed=[{...figure("∫",12,7,10),ext:true},figure("T",20,10,7),figure("+",25.2,7,5),
    figure("1",24,12,5),figure("T",18,29,7),figure("−",23,26,5),figure("1",22,31,5),
    figure("d",33),figure("x",39),figure("=",45),figure("z",51)];
  assert.equal(P._test.expression(signed,[]),"\\int_{T_{1}^{-}}^{T_{1}^{+}}dx=z");
  signed[6].c="2";
  assert.ok(!P._test.expression(signed,[]));
});
test("a saved outline preserves a verified one-digit fraction bar, never a triangular mark or minus",()=>{
  const ink=()=>({
    marks:[["?",12,20,14.5,20.34]],
    outlines:{0:[[0,12,79.66,1,14.5,79.66,1,14.5,80,1,12,80,4],[1,0,0,-1,0,100]]},
    print:[slot("1",12,19.5,5),slot("n",12,24,5)]
  });
  const pick=k=>P._test.rulesFor(k,[10,10,20,30]);
  const expected=ink();delete expected.outlines;
  assert.equal(pick(expected).rules.length,1);
  assert.deepEqual(plain(pick(ink())),plain(pick(expected)));
  for(const edit of [
    k=>k.outlines[0][0][1]+=.25,
    k=>k.outlines[0][0].splice(7,5,12,80,1,14.5,80),
    k=>k.outlines[0][1][2]=.004,
    k=>k.outlines[0][0][8]=NaN,
    k=>k.print.pop(),
    k=>k.print[0][1]+=1.1]){
    const q=ink();edit(q);
    assert.equal(pick(q).rules.length,0);
    assert.equal(pick(q).paths.length,1);
  }
});
test("a watermark in a detached gap gets an invisible, fully mapped PDF text layer",async()=>{
  const p=nativePage([line("p=q+r",60),line("(7)",260)]);
  p.mathInk.faces=["Helvetica"];p.transform=[1,0,0,-1,0,800];
  p.mathInk.marks=[["?",160,107,196,143]];
  const [q]=await scan(p);
  assert.equal(q.physicalLatex,"p=q+r");
  assert.ok(q.impression.selectionOnly);
  const PDFLib=require("../src/vendor/pdf-lib.min.js");
  const vm2=vm.createContext({PDFLib,FulltextText:T,TextEncoder,Uint8Array});
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src/native.js"),"utf8"),vm2);
  const doc=await PDFLib.PDFDocument.create();
  const source=doc.addPage([600,800]),target=doc.addPage([600,800]);
  source.drawText("p=q+r (7)",{font:await doc.embedFont(PDFLib.StandardFonts.Helvetica)});
  await doc.flush();
  const print=vm2.FulltextNative.prepareDisplays(doc,source,p).get(q.impression);
  assert.ok(print?.selectionOnly);
  print.paint(target);
  const stream=target.node.Contents().asArray().map(v=>
    require("zlib").inflateSync(doc.context.lookup(v).getContents()).toString("latin1")).join("");
  assert.match(stream,/\/Formula << \/Alt /);
  assert.match(stream,/BT 3 Tr\b/);
  assert.doesNotMatch(stream,/\b0 Tr\b|\bre f\b/);
  assert.equal((stream.match(/ Tj\b/g)||[]).length,8);
  p.mathInk.print.pop();
  assert.equal(P.project(q,p),undefined);
});
test("a solitary mark over a letter is not a diagonal page notice",async()=>{
  const a=line("x=y+z",110),p=nativePage([a,line("(1)",280)]);
  const marks=Array.from({length:15},(_,i)=>["?",60+i*23,63+i*23,90+i*23,93+i*23]);
  p.mathInk.marks=marks;
  await scan(p);
  assert.ok(p.displayBands[0].impression?.selectionOnly);
  p.mathInk.marks=[marks[2]];
  await scan(p);
  assert.ok(!p.displayBands[0].impression);
  p.mathInk.marks=[...marks,["?",126,119,134,129]];
  await scan(p);
  assert.ok(!p.displayBands[0].impression);
});
