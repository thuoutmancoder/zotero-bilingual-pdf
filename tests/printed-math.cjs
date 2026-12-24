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

