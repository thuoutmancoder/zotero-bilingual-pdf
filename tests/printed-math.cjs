"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const context=vm.createContext({});
for(const name of ["science","math-document","scientific-spans","text","math-art","bitmap-math","printed-math"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/"+name+".js"),"utf8"),context);
}
const {FulltextPrintedMath:M,FulltextBitmapMath:B}=context;
const ink=require("./fixtures/display-geometry.json");
const masks=require("./fixtures/bitmap-geometry.json");
test("a curly brace needs both three-piece outlines including the overlapping waists",()=>{
  const p=(c,x,t,r,b)=>({c,x,t,r,b,pen:[[],[]]});
  const marks=[p("{top",3,1,6,11),p("{waist",2,3,4,19),p("{bottom",3,11,6,21),
    p("}top",31,1,34,11),p("}waist",33,3,35,19),p("}bottom",31,11,34,21)];
  const decode=()=>context.FulltextMathArt.decode(marks,8);
  assert.equal(decode()?.terms.map(g=>g.c).join(""),"{}");
  marks[1].x+=2;
  assert.equal(decode(),undefined);
  marks[1].x-=2;
  marks.splice(3,3);
  assert.equal(decode(),undefined);
});
test("a bibliography link after a formula remains visible without turning into a mathematical index",()=>{
  const s="P=q[37].";
  const print=Array.from(s,(c,i)=>{
    const x=6+i*5+(i>=3?3:0);
    return [c,x,16,x+5,9,0,c.charCodeAt(0),1,"",i>=3 && i<=6?"#000066":""];
  });
  const rect=[6,6,49,19],lines=[{text:"P = q [37].",rect}];
  const eq={fullRect:rect,eraseRect:[4,4,52,22],lines};
  const layout={mathInk:{print,faces:["Math"],marks:[],rules:[]},lines,blocks:[]};
  const project=(number,rect)=>M.project(eq,{...layout,formulaCitations:[{number,rect}]});
  const r=[24,8,44,18];
  const a=project(37,r);
  assert.equal(a.latex,"P=q");
  assert.equal(a.glyphs.map(g=>g.copy).join(""),s);
  assert.deepEqual([...a.glyphs].map(g=>g.order),[0,1,2,3,4,5,6,7]);
  assert.equal(M.project(eq,layout).latex,s);
  assert.equal(project(38,r).latex,s);
  assert.equal(project(37,[24,20,44,30]).latex,s);
  assert.equal(project(37,[2,8,44,18]).latex,s);
});
test("display italics retain their shear and side-bearing clip, not an invalid matrix",()=>{
  const p=(c,x)=>[c,x,16,x+5,9,0,c.charCodeAt(0),1,"",""];
  const rect=[4.8,6,28,19],lines=[{text:"C = m",rect}];
  const print=[p("C",4).concat([.27,[4.8,6,28,19]]),p("=",12),p("m",20)];
  const eq={fullRect:rect,eraseRect:[3,5,30,22],lines};
  const layout={mathInk:{print,faces:["Math"],marks:[],rules:[]},lines,blocks:[]};
  const project=()=>M.project(eq,layout);
  const formula=project();
  assert.equal(formula.latex,"C=m");
  assert.equal(formula.glyphs[0].shear,.27);
  assert.equal(formula.glyphs[0].clip[0],4.8);
  print[0][10]=.8;
  assert.equal(project(),undefined);
  print[0][10]=0;
  print[0][11][0]=9;
  assert.equal(project(),undefined);
  print[0][11][0]=4.8;
  layout.mathInk.zones=[[23,33]];
  assert.equal(project(),undefined);
});
test("charges and two-row reactions preserve drawn arrows without joining unrelated rows",()=>{
  const glyph=(c,x,y=22,em=10)=>({c,x,r:x+4,y,em,face:"Roman"});
  const line=(s,x,y)=>Array.from(s,(c,i)=>glyph(c,x+i*5,y));
  const reaction=[...line("OH",1,22),{...glyph("−",11,18.4),artIndex:0},...line("=X↓",17,22)];
  assert.equal(M._test.expression(reaction,[]),"OH^{-}=X\\downarrow");
  reaction[2].y=22;
  assert.doesNotMatch(M._test.expression(reaction,[]),/\^\{-\}/);
  const lhs=line("CaCO+2HCl",2,22),rhs=line("=C↑+D",8,40);
  assert.equal(M._test.expression([...lhs,...rhs],[]),"CaCO+2HCl=C\\uparrow+D");
  assert.equal(M._test.expression([...lhs,...line("=C↑+D",8,58)],[]),"");
});
test("only matched extension pieces in the math font copy as a single delimiter",()=>{
  const glyph=(c,x,y=22,id=0)=>[c,x,y,x+4,10,id,c.charCodeAt(0),1,"",""];
  const print=[glyph("a",1),glyph("=",7),glyph("x",18),glyph("+",23),glyph("b",28)];
  for(const [x,s] of [[12,"ijjk"],[34,"yzz{"]]){
    for(const [i,y] of [14,17,20,29].entries())print.push(glyph(s[i],x,y,1));
  }
  const rect=[0,9,40,33],lines=[{text:"a = (x + b)",rect}];
  const eq={fullRect:rect,eraseRect:rect,lines};
  const mathInk={print,marks:[],rules:[],faces:["Body","ABCDEF+Mathematica2"]};
  const project=()=>M.project(eq,{mathInk,lines,blocks:[]});
  const p=project();
  assert.equal(p?.latex,"a=(x+b)");
  assert.equal(p.glyphs.filter(g=>g.copy==="\u200b").length,6);
  assert.equal(M._test.symbol("i","","Body",105),"i");
  assert.equal(M._test.symbol("i","","Mathematica2",104),"i");
  print.pop();
  assert.equal(project(),undefined);
});
test("three drawn letters cannot claim a real table or a translated text block",()=>{
  const glyph=(c,x)=>[c,x,22,x+4,10,0,c.charCodeAt(0),1,"",""];
  const print=[glyph("=",8),glyph("+",21),glyph("2",26),glyph("(",50),glyph("1",54),glyph(")",58)];
  const numberRect=[49,12,63,27],eqRect=[0,9,38,33],rect=[0,9,64,33];
  const lines=[{text:"+",rect:[21,13,25,25]}];
  const eq={fullRect:rect,eqRect,eraseRect:rect,number:"(1)",numberRect,size:10,lines};
  const marks=[["μ",1,17.5,6,24],["ε",14,17.5,19,22],["τ",31,17.5,36,22]];
  const outlines=marks.map(()=>[[0,0,0,4],[1,0,0,-1,0,0],false]);
  const mathInk={print,marks,outlines,rules:[],faces:["Body"]};
  const cell={text:"=",size:10,rect:[8,13,12,24],tableCell:true,glyphBoxes:[["=",8,13,12,24]]};
  const layout={mathInk,lines:[...lines,cell],blocks:[],regions:[]};
  const project=()=>M.project(eq,layout);
  assert.equal(project(),undefined);
  layout.regions.push({role:"formula",rect:eqRect});
  assert.equal(project()?.latex,"\\mu=\\varepsilon+2\\tau");
  layout.regions.push({role:"table",rect});
  assert.equal(project(),undefined);
  layout.regions.pop();
  layout.blocks.push({lines:[cell]});
  assert.equal(project(),undefined);
});
test("temperature bounds keep the Celsius sign and projected indices keep their direction",()=>{
  const glyphs=t=>Array.from(t,(c,i)=>({c,x:10+i*5,r:15+i*5,em:9,y:24,face:"Body",pieces:[]}));
  const s=M._test.expression(glyphs("A→B↑(300°C<T<710°C)"),[]);
  assert.match(s,/300\^\{\\circ\}\\mathrm\{C\}<T<710\^\{\\circ\}\\mathrm\{C\}/);
  const body=glyphs("D⊥=2");
  Object.assign(body[1],{y:25.5,em:6});
  assert.equal(M._test.expression(body,[]),"D_{\\perp}=2");
});
test("a fraction keeps both absolute-value bars assembled from displaced byte slots",()=>{
  const p=(c,x,y=20)=>[c,x,y,x+4,9,0,c.charCodeAt(0),1,"",""];
  const bar=(x,y)=>["?",x,y,x+2.4,9,1,2,1,"|",""];
  const print=[p("R",1),p("=",6),p("Z",21,13),p("Y",21,27)];
  for(const x of [14,29])for(const y of [8,13,18,23])print.push(bar(x,y));
  const rect=[0,7,35,30],lines=[{text:"R = Z Y",rect}];
  const eq={fullRect:rect,eraseRect:rect,lines};
  const mathInk={print,marks:[],rules:[[18,17,27,.42]],faces:["Body","GQABCD+AdvMT_EX"]};
  for(const f of ["AdvMT_EX","AdvP4C4E46","MTEX"]){
    mathInk.faces[1]="ABCDEF+"+f;
    const projected=M.project(eq,{mathInk,lines,blocks:[]});
    assert.equal(projected?.latex,"R=|\\frac{Z}{Y}|");
    assert.equal(projected.glyphs.filter(g=>g.copy==="|").length,8);
  }
  assert.equal(M._test.symbol("?","[","AdvP4C4E46",2),"[");
  assert.equal(M._test.symbol("?","]","AdvP4C4E46",3),"]");
});
test("overlapping display margins move only if both printed tags and expressions survive",()=>{
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/equations.js"),"utf8"),context);
  const {resolveOverlaps}=context.FulltextEquations._test;
  const row=(text,x,y)=>Array.from(text,(c,i)=>[c,x+i*6,y,x+i*6+5,10,0,c.charCodeAt(0),1,"",""]);
  function check(tag,obstacles=[]){
    const print=[...row("R=X",41,50),...row("(1)",120,50),...row("S=Y",41,70),...row(tag,120,70)];
    const mathInk={print,faces:["Body"],rules:[],marks:[]};
    const pair=[0,1].map(i=>{
      const t=i?54:40,b=i?74:58,eqRect=[40,t,60,b],number="("+(i+1)+")";
      return {lines:[{text:i?"S=Y":"R=X",rect:eqRect}],size:10,eqRect,fullRect:[40,t,139,b],
        number,numberRect:[119,41+i*20,139,53+i*20],numberLines:[]};
    });
    const layout={mathInk,blocks:[],lines:pair.flatMap(v=>v.lines)};
    resolveOverlaps(pair,layout,new Set(),obstacles,[],600,800);
    return pair;
  }
  const good=check("(2)");
  assert.ok(good[0].fullRect[3]<good[1].fullRect[1]);
  for(const bad of [check("(9)"),check(""),check("(2)",[[40,61,66,72]])]){
    assert.equal(bad[0].fullRect[3],58);
    assert.equal(bad[1].fullRect[1],54);
  }
});
function displayFixture(){
  const ctx=vm.createContext({FulltextPrintedMath:M});
  for(const file of ["science","math-document","scientific-spans","text","equations"])
    vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/"+file+".js"),"utf8"),ctx);
  const ink={print:[],faces:["Body"],rules:[],marks:[],roofs:[]};
  const layout={width:600,height:800,mathInk:ink,lines:[],blocks:[],regions:[]};
  function row(text,x,y,draw=true){
    const glyphBoxes=Array.from(text,(c,i)=>[c,x+i*6,y-8,x+i*6+5,y+2]);
    if(draw)for(const [c,x,,r] of glyphBoxes)ink.print.push([c,x,y,r,10,0,c.charCodeAt(0),1,"",""]);
    return {text,glyphBoxes,rect:[x,y-8,glyphBoxes.at(-1)[3],y+2],size:10,equation:true};
  }
  const api=ctx.FulltextEquations._test;
  return {layout,ink,row,api,extract:()=>api.extractDisplayEquations(layout)};
}
test("a baseline-encoded square matches normalized extraction without changing the painted glyph",()=>{
  const {layout,row}=displayFixture(),line=row("Y=(ab)²",50,48),tag=row("(3)",126,48);
  line.glyphBoxes.at(-1)[0]="2";
  const eq={fullRect:[49,36,148,51],eraseRect:[47,33,150,53],number:"(3)",
    lines:[line],numberLines:[tag],numberRect:tag.rect,size:10};
  layout.lines=[line,tag];
  const result=M.project(eq,layout);
  assert.equal(result.latex,"Y=(ab)^{2}");
  assert.equal(result.glyphs.find(g=>g.c==="²").copy,"²");
  line.glyphBoxes.at(-1)[0]="3";
  assert.equal(M.project(eq,layout),undefined);
});
test("an outlined infinity index and a small capital subscript do not become baseline operands",()=>{
  const t=(c,x,y,em,artIndex)=>({c,x,r:x+2,y,em,artIndex});
  assert.equal(M._test.expression([t("A",0,10,9),t("=",2,10,9),t("ε",4,10,9,0),t("∞",6,10,4,1)],[]),
    "A=\\varepsilon_{\\infty}");
  assert.equal(M._test.expression([t("x",0,10,6),t("=",2,10,6),t("δ",4,10,6,0),t("P",6,11.4,5.5)],[]),
    "x=\\delta_{P}");
  assert.equal(M._test.expression([t("x",0,10,6),t("=",2,10,6),t("δ",4,10,6,0),t("P",6,10,5.5)],[]),
    "x=\\delta P");
});
test("stroked radicals and bars require a complete connected hook, no unrelated strokes or clipped pen",()=>{
  const A=context.FulltextMathArt,ink={},matrix=[1.2,0,0,1,0,0],clip=[0,0,150,80];
  const add=(p,w=.52)=>A.collect(ink,p,matrix,clip,w,"round");
  add([0,3,29,1,5,28]);add([0,5,28.2,1,7,34],1.04);
  add([0,7.2,34,1,10,17,0,10,17,1,35,17,0,12,26,1,31,26]);
  const pen=()=>A.strokeRoots(ink.strokes,[1,14,48,35],12);
  const result=pen();
  assert.equal(result.art.length,1);
  assert.equal(result.terms.map(q=>q.c).join(""),"√\u0305");
  assert.equal(result.rules.length,1);
  add([0,-1,25,1,14,25]);add([0,0,34,2,5,7]);
  assert.equal(ink.strokes.length,5);
  const broken=structuredClone(ink.strokes);broken[1][0]+=1;
  assert.equal(A.strokeRoots(broken,clip,12),undefined);
  add([0,20,25,1,22,27]);assert.equal(pen(),undefined);
  for(let i=0;i<800;i++)add([0,0,7,1,3,7]);
  assert.ok(ink.penOverflow);
});
test("extended square brackets accept a single attached middle segment",()=>{
  const a=(c,x,y,w,h)=>({c,x,r:x+w,t:y,b:y+h,pen:[[],[]]});
  const parts=[a("[top",1,1,3,9),a("[bottom",1,15,3,9),a("stem",1,9,1,7),
    a("]top",26,1,3,9),a("]bottom",26,15,3,9),a("stem",28,9,1,7)];
  const decode=()=>context.FulltextMathArt.decode(parts,8);
  assert.equal(decode().terms.map(q=>q.c).join(""),"[]");
  parts[2].x+=1;
  assert.equal(decode(),undefined);
  parts.pop();
  assert.equal(decode(),undefined);
});
test("two distinct clip frames can recover the next display's multipart numerator, atomically",()=>{
  function pair(bad=false,obstacle=false){
    const {row,layout,api,ink}=displayFixture();
    const a=row("R=X",50,65),b=row("K=",50,104),num=row("YZ",78,93),den=row("Q",80,114);
    const t1=row("(1)",161,66),t2=row(bad?"(7)":"(2)",161,119);
    ink.frames=[[49,53,97,69],[49,84,100,117]];
    ink.rules=[[72,101,98,.46]];
    layout.lines=[a,b,num,den,t1,t2];
    const bands=[{number:"(1)",numberRect:t1.rect,numberLines:[t1],lines:[a,num],size:10,
      eqRect:[49,53,97,95],fullRect:[49,53,182,95]},
      {number:"(2)",numberRect:t2.rect,numberLines:[t2],lines:[b,den],size:10,
       eqRect:[49,91,102,117],fullRect:[49,91,182,121]}];
    api.resolveOverlaps(bands,layout,new Set(),obstacle?[[70,87,95,90]]:[],[],600,800);
    return bands;
  }
  const ok=pair();
  assert.deepEqual(ok.map(e=>e.lines.length),[1,3]);
  assert.ok(ok[0].fullRect[3]<ok[1].fullRect[1]);
  for(const keep of [pair(true),pair(false,true)])assert.deepEqual(keep.map(e=>e.lines.length),[2,2]);
});
test("three overlapping displays need three independent successful parses",()=>{
  const run=({bad=0,blocked=false,folio=true}={})=>{
    const {row,layout,api}=displayFixture();
    const bands=[];
    for(let i=1;i<=3;i++){
      const y=590+40*i,n="("+i+")";
      const l=row("x="+i,50,y),tag=row(bad===i?"(9)":n,241,y);
      layout.lines.push(l,tag);
      layout.regions.push({role:"formula",rect:[47,y-12,151,y+6],latex:"y=wrong"});
      bands.push({number:n,size:10,lines:[l],numberRect:tag.rect,numberLines:[tag],
        eqRect:[50,y-22,167,y+25],fullRect:[50,y-22,262,y+25]});
    }
    const f=row("7",folio?298:125,766);
    layout.lines.push(f);
    bands[2].lines.push(f);
    const avoid=blocked?[[41,660,98,676]]:[];
    api.resolveOverlaps(bands,layout,new Set(),avoid,[],600,800);
    return bands;
  };
  const ok=run();
  assert.deepEqual(ok.map(x=>x.lines.length),[1,1,1]);
  assert.deepEqual(ok.map(x=>x.eqRect[2]),[151,151,151]);
  for(const input of [{bad:1},{bad:2},{bad:3},{blocked:true},{folio:false}]){
    const bad=run(input);
    assert.deepEqual(bad.map(x=>x.eqRect[2]),[167,167,167]);
    assert.equal(bad.at(-1).lines.length,2);
  }
});
test("only a complete chemical row can override a header hint",()=>{
  const {layout,row,extract,ink}=displayFixture();
  const line=row("Cu+Cl→CuCl",60,73);
  layout.lines.push(line);
  const box={role:"header",rect:line.rect.slice()};
  layout.regions.push(box);
  assert.equal(extract()[0]?.physicalLatex,"Cu+Cl\\to CuCl");
  box.role="table";
  assert.equal(extract().length,0);
  box.role="header";
  box.rect[2]+=50;
  assert.equal(extract().length,0);
  box.rect=line.rect.slice();
  ink.print.pop();
  assert.equal(extract().length,0);
});
test("a formula after a split word starts at its own opening bracket",()=>{
  const {layout,row,extract,ink}=displayFixture();
  const prev={...row("The coeffi-",11,120,false),equation:false};
  const prefix={...row("cientα",11,141,false),text:"cient α",equation:false};
  const head=row("(α=",58,141);
  const root=row("√",77,131);
  const bar=row("\u0305",82,131);
  bar.glyphBoxes[0][3]=ink.print.at(-1)[3]=115;
  bar.rect[2]=115;
  const rhs=row("(x+y)",84,141);
  const last=row(").",118,141);
  const main={...head,text:prefix.text+" (α = √",rect:[11,123,82,143],equation:false,
    glyphBoxes:prefix.glyphBoxes.concat(head.glyphBoxes,root.glyphBoxes)};
  layout.lines.push(prev,main,bar,rhs,last);
  ink.roofs.push([82,131,115]);
  layout.blocks.push({lines:[prev],rect:prev.rect,text:prev.text},
    {lines:[prefix],rect:prefix.rect,text:prefix.text});
  const bands=extract();
  assert.equal(bands[0]?.physicalLatex,"(\\alpha=\\sqrt{(x+y)}).");
  assert.ok(bands[0].eraseRect[0]>prefix.rect[2]);
  assert.ok(!bands[0].impression.glyphs.some(g=>g.x<head.rect[0]));
  layout.regions.push({role:"table",rect:rhs.rect});
  assert.equal(extract().length,0);
  layout.regions.length=0;
  layout.blocks.pop();
  assert.equal(extract().length,0);
});
test("a duplicate expression box may share its denominator but not an adjacent equation",()=>{
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/equations.js"),"utf8"),context);
  const {resolveOverlaps}=context.FulltextEquations._test;
  const p=(c,x,y)=>[c,x,y,x+4,9,0,c.charCodeAt(0),1,"",""];
  const mathInk={print:[p("R",11,40),p("=",16,40),p("Z",31,33),p("Y",31,47)],
    marks:[],rules:[[28,37,37,.42]],faces:["Body"]};
  const row={rect:[10,31,24,43],text:"R="},top={rect:[31,27,35,34],text:"Z"},low={rect:[31,41,35,48],text:"Y"};
  function check(share,blocked=new Set()){
    const cells=[{size:9,lines:[row,top,low],eqRect:[10,27,39,49],fullRect:[10,27,39,49]},
      {size:9,lines:share?[top,low]:[{...top},{...low}],eqRect:[29,27,36,49],fullRect:[29,27,36,49]}];
    resolveOverlaps(cells,{mathInk,blocks:[],lines:[row,top,low]},blocked,[],[],100,100);
    return cells;
  }
  assert.equal(check(true).length,1);
  assert.equal(check(false).length,2);
  assert.equal(check(true,new Set([low])).length,2);
});
test("explicit extension names win over remapped slots",()=>{
  for(const [c,f,b]of [["√","CMEX10",3],["{","AdvP4C4E46",5],["}","CMEX10",27],["⎛","TeX_CM_Maths_Extension",48]])
    assert.equal(M._test.symbol("?",c,f,b),c);
  assert.equal(M._test.symbol("?","\u001a","CMEX10",26),"{");
  assert.equal(M._test.symbol("?","\u001b","CMEX10",27),"}");
});
const printedToken=(c,x,y=20,em=10,w=5,ext=false)=>({c,x,y,r:x+w,em,ext,face:"Body"});
test("math extension brackets require the correct endpoints and font-specific stems",()=>{
  for(const name of ["Mathematica2","STIXTwoMath-Regular","STIXSizeOneSym"]){
    const math=name==="Mathematica2";
    const row=[printedToken("n",1),printedToken("=",7),printedToken("x",20),printedToken("+",26),printedToken("y",32)];
    for(const [x,s] of [[13,math?"ÄÅÇ":"⎡⎢⎣"],[39,math?"ÉÑÖ":"⎤⎥⎦"]]){
      [...s].forEach((v,i)=>{
        const c=math?M._test.symbol(v,"",name,v.charCodeAt(0)):v;
        row.push({...printedToken(c,x,8+i*12,i===1 && !math?19:10),face:"ABCDEF+"+name});
      });
    }
    assert.equal(M._test.expression([...row].reverse(),[]),"n=[x+y]");
    assert.equal(M._test.expression(row.filter((_,i)=>i!==6),[]),"");
    row[6].face="Other";
    assert.equal(M._test.expression(row,[]),"");
  }
  assert.equal(M._test.symbol("Ä","","Body",196),"Ä");
});
test("a reaction shaft and the temperature above it stay separate from subtraction",()=>{
  const p=printedToken;
  const arrow=[p("A",2),p("−",10,20,10,8),p("−",16,20,10,8),p("→",22,20,10,8),p("B",33)];
  const label=Array.from("250°C",(v,i)=>p(v,10+i*4,12,7,4));
  const order=[];
  assert.equal(M._test.expression([...arrow,...label],[],false,order),
    "A\\overset{250^{\\circ}\\mathrm{C}}{\\longrightarrow}B");
  assert.equal(order.filter(g=>g.shaft).length,2);
  assert.equal(new Set(order).size,10);
  assert.equal(M._test.expression(arrow,[]),"");
  assert.equal(M._test.expression([...arrow,...label.slice(0,-1)],[]),"");
  assert.equal(M._test.expression([p("A",0),p("−",6),p("B",12),p("→",18),p("C",24)],[]),"A-B\\to C");
});
test("a reaction can carry reagent subscripts on both sides of its shaft",()=>{
  const p=printedToken;
  const row=[p("A",0),p("−",8,20,10,8),p("−",14,20,10,8),p("→",20,20,10,8),p("B",32)];
  const above=[p("+",10,12,7,4),p("H",14,12,7,4),p("2",18,14,5,3),p("O",21,12,7,4)];
  const below=[p("−",12,27,7,4),p("H",16,27,7,4),p("2",20,29,5,3)];
  const order=[];
  assert.equal(M._test.expression([...row,...above,...below],[],false,order),
    "A\\underset{-\\mathrm{H}_{2}}{\\overset{+\\mathrm{H}_{2}\\mathrm{O}}{\\longrightarrow}}B");
  assert.equal(new Set(order).size,row.length+above.length+below.length);
  assert.equal(order.filter(s=>s.shaft).length,2);
  assert.equal(M._test.expression([...row,...above,...below.slice(1)],[]),"");
  assert.equal(M._test.expression([...row,...above,p("q",17,26,7,4)],[]),"");
});
test("a chemical bond is not an equation boundary before a wrapped product",()=>{
  const p=printedToken;
  const top=Array.from("X=Y+A→BC",(c,i)=>p(c,6*i));
  const end=[p("+",8,38),p("H",14,38),p("2",20,41,7,4),p("O",24,38)];
  const order=[];
  assert.equal(M._test.expression([...end,...top],[],false,order),"X=Y+A\\to BC+H_{2}O");
  assert.equal(new Set(order).size,top.length+end.length);
  assert.equal(M._test.expression([...top,...end.slice(1)],[]),"");
  assert.equal(M._test.expression([...top,...end,p("=",30,38),p("C",36,38)],[]),"");
  assert.equal(M._test.symbol("Y","","AdvTT432ab7ab",89),"→");
  assert.equal(M._test.symbol("Y","","TimesNewRoman",89),"Y");
});
test("a numbered display at the column foot requires independent formula evidence",()=>{
  const {layout,row,extract}=displayFixture();
  const line=row("K=Aexp(Q/RT)",65,700),tag=row("(7)",251,700);
  layout.lines.push(line,tag);
  const hint={role:"footer",rect:line.rect.slice()};
  layout.regions.push(hint);
  assert.equal(extract().length,0);
  layout.regions.push({role:"formula",rect:line.rect.slice()});
  assert.equal(extract()[0]?.physicalLatex,"K=A\\exp(Q/RT)");
  hint.role="table";
  assert.equal(extract().length,0);
  hint.role="footer";
  layout.lines.pop();
  assert.equal(extract().length,0);
});
test("a narrow tag can close a reaction broken at the arrow but cannot close prose",()=>{
  function parts(changes={},other={}){
    const {row}=displayFixture();
    const first={...row("CuO(s)+H2(g)→",350,100),equation:false,...changes};
    const last={...row("Cu(s)+H2O(g)(ΔG=35kJmol−1)(4)",383,113),text:"Cu(s)+H2O(g)(ΔG=35kJmol−1) (4)",equation:false,...other};
    return M.splitTags([first,last],new Set(),600);
  }
  assert.equal(parts().length,3);
  assert.ok(parts().every(l=>l.equation));
  assert.equal(parts()[2].text,"(4)");
  assert.equal(parts({tableCell:true}).length,2);
  assert.equal(parts({text:"See the previous row →"}).length,2);
  assert.equal(parts({},{ocr:true}).length,2);
});
test("phase-labelled reactants may end at the arrow without losing a wrapped energy",()=>{
  const p=printedToken;
  const make=(s,x,y)=>Array.from(s,(c,i)=>p(c,x+i*6,y));
  const top=make("Fe(s)+S(s)→",0,20);
  const tail=make("FeS(s)(ΔG=35kJmol−1at900K)",12,34);
  for(const g of tail.slice(17,19)){g.y=30;g.em=7;}
  const order=[];
  assert.equal(M._test.expression([...tail,...top],[],false,order),
    "Fe(s)+S(s)\\to FeS(s)\\quad(\\Delta G=35\\,\\mathrm{kJ}\\,\\mathrm{mol}^{-1}\\text{ at }900\\,\\mathrm{K})");
  assert.equal(new Set(order).size,top.length+tail.length);
  assert.equal(order.map(p=>p.c).join(""),[...top,...tail].map(p=>p.c).join(""));
  assert.equal(M._test.expression([...top,...make("Anotherparagraph",12,34)],[]),"");
  assert.equal(M._test.expression([...top,...tail.slice(0,-1)],[]),"");
  assert.equal(M._test.symbol("D","","AdvPS3F4C13",68),"Δ");
  assert.equal(M._test.symbol("D","","Body",68),"D");
  assert.equal(M._test.symbol("D","","AdvPS3F4C13",67),"D");
});
test("a printer's four bracket corners require complete aligned numeric rows",()=>{
  const f="AdvP4C4E46",p=printedToken;
  const caps=Array.from("2345",(c,i)=>({
    ...p(M._test.symbol("?",c,f,50+i),i%2?70:15,i>1?27:10,10,5,true),face:f
  }));
  assert.equal(caps.map(g=>g.c).join(""),"⎡⎤⎣⎦");
  assert.equal(M._test.symbol("2","2","Body",50),"2");
  const body=[p("G",0),p("=",6),...caps,p("−",23,17),p("2",28,17),
    p("0",46,17),p("1",59,17),p("3",25.5,29),p("4",46,29),p("0",59,29)];
  body[0].y=body[1].y=23;
  const order=[];
  assert.equal(M._test.expression(body,[],false,order),"G=\\begin{bmatrix}-2&0&1\\\\3&4&0\\end{bmatrix}");
  assert.equal(new Set(order).size,body.length);
  assert.equal(M._test.expression(body.filter(t=>t!==caps[2]),[]),"");
  assert.equal(M._test.expression(body.slice(0,-1),[]),"");
  assert.equal(M._test.expression([...body.slice(0,-1),p("0",64,29)],[]),"");
  assert.equal(M._test.expression(body,[{}]),"");
});
test("left isotope indices do not become powers of a plus or bracket",()=>{
  const p=printedToken,lead=[p("A",1),p("=",7),p("[",13)];
  const isotope=(x,n)=>[p("1",x,16,7,3),p(n,x+3,16,7,3),p("O",x+6),p("−",x+11,16,7,4)];
  const sample=[...lead,...isotope(18,"6"),p("+",35),...isotope(42,"8"),p("]",58)];
  const order=[];
  assert.equal(M._test.expression(sample,[],false,order),"A=[{}^{16}O^{-}+{}^{18}O^{-}]");
  assert.equal(new Set(order).size,sample.length);
  sample.splice(-2,1);
  assert.equal(M._test.expression(sample,[]),"");
  assert.equal(M._test.expression([p("a",0),p("=",5),p("x",10),p("2",15,16,7)],[]),"a=x^{2}");
});
test("a centred short STIX bar follows a repeated variable and not an unrelated roof",()=>{
  const p=printedToken;
  const mark={...p("\u0305",2,18,10,3),face:"ABCDEF+STIXGeneral-Regular",code:175};
  const sample=[p("a",0,20,10,3),p("b",3,20,10,3),mark,p("2",6,22,7,3),p("=",11),
    p("∑",19,21.5,14,12),p("i",19,30,7,3),p("=",22,30,7,4),p("1",26,30,7,3),p("n",23,10,7,4),
    p("a",33,20,10,3),p("b",36,20,10,3),p("2",39,22,7,3)];
  const order=[];
  assert.equal(M._test.expression(sample.slice().reverse(),[],false,order),
    "\\bar{ab}_{2}=\\sum_{i=1}^{n}ab_{2}");
  assert.equal(new Set(order).size,sample.length);
  assert.equal(M._test.symbol("å","","EuclidSymbol",156),"∑");
  assert.equal(M._test.symbol("å","","Body",156),"å");
  assert.equal(M._test.symbol("å","","EuclidSymbol",155),"å");
  mark.code=196;
  assert.equal(M._test.expression(sample,[]),"");
  mark.code=175;sample[10].c="q";
  assert.equal(M._test.expression(sample,[]),"");
});
test("a raised full-size minus follows the prime in a negative power",()=>{
  const p=printedToken;
  const row=[p("y",1),p("=",7),p("μ",13),p("′",18,16,7,2),p("−",20,17,10,4),p("2",24,16,7)];
  assert.equal(M._test.expression(row,[]),"y=\\mu^{\\prime-2}");
  row[4].y=row[5].y=20;row[5].em=10;
  assert.equal(M._test.expression(row,[]),"y=\\mu^{\\prime}-2");
  assert.equal(M._test.expression([p("r",1),p("=",7),p("m",13),p("i",18,23,7,3),p("−",21,23,7),p("α",27)],[]),
    "r=m_{i}-\\alpha");
});
test("only a complete two-line equality can continue at the left margin",()=>{
  const line=(s,y)=>Array.from(s,(c,i)=>printedToken(c,1+6*i,y));
  const top=line("a=b+c+d+e=",20),bottom=line("i+j=k",33);
  assert.equal(M._test.expression([...bottom,...top],[]),"a=b+c+d+e=i+j=k");
  assert.equal(M._test.expression([...top,...bottom.slice(0,-1)],[]),"");
  assert.equal(M._test.expression([...top,...line("i+j=k",55)],[]),"");
});
test("an integral keeps both offsets, minus infinity and a centered limit condition",()=>{
  const p=printedToken;
  const row=[p("∫",10,7,10,6,true),p("∞",21,10,7,5),p("−",16,29,7),p("∞",21,29,7),
    p("f",28),p("d",34),p("x",40),p("=",48),p("l",57),p("i",62),p("m",67),
    p("t",57,27,7),p("→",62,27,7),p("∞",67,27,7),p("F",76)];
  const expr=v=>M._test.expression(v,[]);
  assert.equal(expr(row),"\\int_{-\\infty}^{\\infty}fdx=\\lim_{t\\to\\infty}F");
  assert.equal(expr(row.slice().reverse()),expr(row));
  assert.equal(expr(row.filter(g=>g.y!==29)),"");
});
test("dots over variables and raised decimal points inside exponents stay distinct",()=>{
  const p=printedToken;
  const row=[p("ε",10),p(".",11.5,14.6,10,2),p("=",18),p("σ",25),
    p("2",30,16,7,3),p(".",33,13,7,2),p("5",35,16,7,3)];
  assert.equal(M._test.expression(row,[]),"\\dot{\\varepsilon}=\\sigma^{2.5}");
  const body=[p("ε",10),p("=",18),p("(",25,19,8),p("μ",30),
    p("′",35,16,6,2),p("2",37,15.5,6,3),p(")",40,19,8)];
  assert.equal(M._test.expression(body,[]),"\\varepsilon=(\\mu^{\\prime2})");
});
test("a new row starting with multiplication can place its root below a fraction",()=>{
  const p=printedToken;
  const row=[p("a",2),p("=",8),p("x",18,14),p("y",18,26),p("×",16,47),p("√",22,31,10,7,true),p("z",30,47)];
  const rules=[{x:16,r:26,y:17,w:.5},{x:29,r:36,y:31,w:.4}];
  assert.equal(M._test.expression(row,rules),"a=\\frac{x}{y}\\times\\sqrt{z}");
  assert.equal(M._test.expression(row,rules.slice(0,1)),"");
});
test("a lower index belongs to the base sharing the columns of a fractional power",()=>{
  const p=printedToken;
  const row=[p("d",1),p("1",6,12,5,3),p("n",6,17,5,3),p("−",11),p("d",19),
    p("1",24,11,5,3),p("n",24,16,5,3),p("o",24,22,7.5,4),p("=",34),p("k",42),p("t",47)];
  const rules=[{x:6,r:9,y:13,w:.25},{x:24,r:27,y:12,w:.25}];
  assert.equal(M._test.expression(row,rules),"d^{\\frac{1}{n}}-d_{o}^{\\frac{1}{n}}=kt");
});
test("a small raised fraction after an extensible ratio is an exponent, a level fraction is not",()=>{
  const p=printedToken;
  const row=[p("K",1),p("=",7),p("(",14,6,10,6,true),p("a",21,14),p("b",21,27),
    p(")",27,6,10,6,true),p("1",32,4,6,3),p("2",32,11,6,3),p("X",37)];
  const rules=[{x:20,r:27,y:17,w:.4},{x:32,r:35,y:6,w:.3}];
  assert.equal(M._test.expression(row,rules),"K=(\\frac{a}{b})^{\\frac{1}{2}}X");
  const flat=row.map((g,i)=>i===6 || i===7?{...g,y:g.y+10}:g);
  assert.equal(M._test.expression(flat,[rules[0],{...rules[1],y:16}]),"K=(\\frac{a}{b})\\frac{1}{2}X");
});
test("a signed one-digit fraction can be a power or a neighboring multiplier",()=>{
  const p=printedToken;
  const row=[p("K",1),p("=",7),p("x",15),p("−",20,16,6,4),
    p("1",25,13,6,3),p("3",25,19.5,6,3),p("+",29),p("1",36)];
  const fraction=[{x:24.6,r:28.4,y:14,w:.3}];
  assert.equal(M._test.expression(row,fraction),"K=x^{-\\frac{1}{3}}+1");
  const ordinary=row.map((g,i)=>i>=3&&i<=5?{...g,y:g.y+4}:g);
  ordinary[3].em=10;
  assert.equal(M._test.expression(ordinary,[{...fraction[0],y:18}]),"K=x-\\frac{1}{3}+1");
});
test("only a numbered display with its own formula region can reclaim a small spurious cell",()=>{
  const p=(c,x,y=20,em=9)=>[c,x,y,x+4,em,0,c.charCodeAt(0),1,"",""];
  const print=[p("K",1),p("=",6),p("a",13),p("2",17,16,6),p("(",38),p("1",43),p(")",48)];
  const rect=[0,9,53,23],line={text:"K = a",rect:[1,12,17,22]},number={text:"(1)",rect:[37,12,53,22]};
  const index={text:"2",rect:[17,11,21,17],size:6,tableCell:true,glyphBoxes:[["2",17,11,21,17]]};
  const eq={fullRect:rect,eqRect:[0,9,23,23],number:"(1)",numberRect:number.rect,
    numberLines:[number],eraseRect:rect,lines:[line],size:9};
  const mathInk={print,marks:[],rules:[],faces:["Body"]};
  const layout={mathInk,lines:[line,number,index],blocks:[],regions:[{role:"formula",rect:eq.eqRect}]};
  assert.equal(M.project(eq,layout)?.latex,"K=a^{2}");
  assert.equal(M.project(eq,{...layout,regions:undefined,equationRegions:layout.regions})?.latex,"K=a^{2}");
  assert.equal(M.project(eq,{...layout,regions:[]}),undefined);
  assert.equal(M.project(eq,{...layout,regions:[...layout.regions,{role:"table",rect}]}),undefined);
  assert.equal(M.project(eq,{...layout,blocks:[{lines:[index]}]}),undefined);
});
test("a tall bar can make a spaced display tag look like a superscript",()=>{
  const box=(c,x,y=70,h=9)=>[c,x,y,x+4,y+h];
  const eq={text:"Z = 1",size:10,rect:[360,66,400,76]};
  const tail={text:"B + 1| <sup>(2)</sup>",size:26,rect:[400,60,552,86],
    glyphBoxes:[box("B",400),box("+",405),box("1",410),box("|",415,60,26),
      box("(",540),box("2",544),box(")",548)]};
  const rows=M.splitTags([eq,tail],new Set(),600);
  assert.equal(rows.length,3);
  assert.equal(rows[1].text,"B + 1|");
  assert.equal(rows[2].text,"(2)");
  assert.ok(rows[2].size>8 && rows[2].size<12);
  assert.equal(M.splitTags([tail],new Set(),600).length,1);
  assert.equal(M.splitTags([eq,{...tail,text:"see Eq. (2)"}],new Set(),600).length,2);
  assert.equal(M.splitTags([eq,tail],new Set([tail]),600).length,2);
  for (const t of [";","<sub>2</sub>"]) {
    const short={...tail,text:t+" (2)",size:10,rect:[410,70,552,79],
      glyphBoxes:[box(t===";"?";":"2",410),...tail.glyphBoxes.slice(-3)]};
    assert.equal(M.splitTags([eq,short],new Set(),600).length,3);
    assert.equal(M.splitTags([short],new Set(),600).length,1);
    assert.equal(M.splitTags([eq,short],new Set([eq]),600).length,2);
  }
});

// Each tuple is a previously reviewed glyph, with coordinates quantized
// to millipoints. No page images, embedded font programs, paper titles,
// article text or file paths are required to replay these tests.
const unpack=([c,x,y,r,em,flags=0])=>({
  c,x:x/1000,y:y/1000,r:r/1000,em:em/1000,ext:!!(flags&1),face:flags&2?"Italic":"Roman"
});
const bars=rows=>rows.map(([x,y,r])=>({x:x/1000,y:y/1000,r:r/1000,w:.4}));
const expr=(v,order)=>M._test.expression(v.pts.map(unpack),bars(v.rules),false,order);
for(const v of ink) {
  test("geometric parsing and unique read order "+v.key,()=>{
    const order=[];
    assert.equal(expr(v,order),v.tex);
    assert.equal(order.length,v.pts.length,"every piece belongs to the expression");
    assert.equal(new Set(order).size,order.length,"no piece is emitted twice");
    const body=v.pts.map(unpack).reverse();
    assert.equal(M._test.expression(body,bars(v.rules).reverse()),v.tex,"drawing order must not affect parsing");
  });
}

function bitmap(v) {
  const rect=v.rect.map(n=>n/1000);
  const k={faces:["Face"],marks:[],
    print:v.letters.map(unpack).map(g=>[g.c,g.x,g.y,g.r,g.em,0,g.c.codePointAt(0),1,"",""]),
    rules:bars(v.rules).map(g=>[g.x,g.y,g.r,g.w]),
    bitmaps:v.bits.map(([c,...edges])=>[c,...edges.map(n=>n/1000),{test:true}])
  };
  const layout={mathInk:k,blocks:[],lines:[],width:v.width};
  const eq={size:v.em/1000,numberRect:rect,number:v.tag,eraseRect:[0,0,v.width,2000]};
  return {eq,layout,k};
}
for(const v of masks) {
  test("reconstruct decoded masks "+v.key,()=>{
    const {eq,layout,k}=bitmap(v);
    const result=M.project(eq,layout);
    assert.equal(result?.latex,v.tex);
    assert.ok(result.art.every(g=>Number.isInteger(g.order)));
    assert.equal(result.art.length,v.bits.length);
    k.bitmaps[0][0]="?";
    assert.equal(B.isolate(layout,{size:eq.size,rect:eq.numberRect}),undefined);
  });
}

test("no prose or table may be claimed by a bitmap expression",()=>{
  const {eq,layout}=bitmap(masks[0]);
  const rect=B.isolate(layout,{size:eq.size,rect:eq.numberRect}).rect;
  layout.blocks=[{rect}];
  assert.equal(M.project(eq,layout),undefined);
});

test("control slots are interpreted by extension font, never as generic delimiters",()=>{
  assert.equal(M._test.symbol("?","\f","CMEX10",12),"|");
  assert.equal(M._test.symbol("?","\f","Gulliver",12),"");
  assert.equal(M._test.symbol("?","r","CMEX10",114),"√");
  assert.equal(M._test.symbol("?","r","Gulliver",114),"");
  const v=ink.find(q=>q.key==="5.4(6)");
  assert.equal(v.pts.filter(g=>g[0]==="|").length,8);
  assert.equal((expr(v).match(/\|/g)||[]).length,2);
});

test("unknown or duplicate input cannot justify replacing native ink",()=>{
  const p=(s,x)=>[s,x,15,x+4,8,0,s.charCodeAt(0),1,"",""];
  const k={faces:["Face"],print:[p("x",3),p("=",8),p("a",13)],rules:[]};
  const layout={mathInk:k,lines:[]};
  const eq={fullRect:[0,0,24,21],eraseRect:[0,0,24,21],lines:[{}]};
  assert.equal(M.project(eq,layout)?.latex,"x=a");
  k.print.push(p("a",13));
  assert.equal(M.project(eq,layout),undefined);
  k.print.pop();
  k.print.push(p("\ufffd",18));
  assert.equal(M.project(eq,layout),undefined);
  k.print.pop();k.printOverflow=true;
  assert.equal(M.project(eq,layout),undefined);
  delete k.printOverflow;
  k.print[0][7]=0;
  assert.equal(M.project(eq,layout),undefined);
});

test("impossible composition or a missing radical roof cannot emit a plausible result",()=>{
  const v=ink.find(x=>x.key==="1.8(15)");
  const body=v.pts.map(unpack);
  assert.equal(M._test.expression(body.filter(g=>g.c!=="\u0305"),[]),"");
  assert.equal(M._test.expression(body,Array(41).fill({x:23,y:4,r:43})),"");
  assert.equal(M._test.expression(Array(385).fill(body[0]),[]),"");
});

test("a fraction is copied with numerator first and a trailing raised negative sign stays with its digit",()=>{
  const v=ink.find(q=>q.key==="13.6(7)"),order=[];
  assert.match(expr(v,order),/fc\^\{-1\}/);
  assert.ok(!expr(v).includes("+}"));
  const ord=[];
  const q=ink.find(q=>q.key==="5.4(6)");
  expr(q,ord);
  assert.ok(ord.map(g=>g.c).join("").includes("Zin−Z0Zin+Z0"));
});

test("the final TeX keeps upright labels and large fences without changing operators",()=>{
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/equations.js"),"utf8"),context);
  const {displaySource:pick}=context.FulltextEquations._test;
  const pair=(f,g)=>pick({math:"<math/>",latex:f},g);
  assert.equal(pair("x=p_{A,adsorption}","x=p_{A,\\mathrm{adsorption}}"),"x=p_{A,\\mathrm{adsorption}}");
  assert.equal(pair("x=lg\\left|\\frac{Z_{in}}{Z}\\right|","x=\\operatorname{lg}|\\frac{Z_{\\mathrm{in}}}{Z}|"),
    "x=\\operatorname{lg}\\left|\\frac{Z_{\\mathrm{in}}}{Z}\\right|");
  assert.equal(pair("x=p_{i}","x=p_{\\mathrm{in}}"),"x=p_{i}");
  assert.equal(pair("x=\\frac{|y}{z|}",""),"x=\\frac{|y}{z|}");
  assert.equal(pair("x=\\frac{1}{a}+|x|","x=1"),"x=\\frac{1}{a}+|x|");
  assert.equal(pick(null,"x=|\\frac{a}{b}|"),"x=\\left|\\frac{a}{b}\\right|");
  assert.equal(pick(null,""),null);
});

