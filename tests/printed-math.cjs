"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"), vm=require("node:vm"), path=require("node:path");
const context=vm.createContext({});
for(const name of ["math-art","bitmap-math","printed-math"]) {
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
  for(const file of ["text","equations"])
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

