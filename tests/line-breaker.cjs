"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const env=vm.createContext({TextEncoder,Cu:{cloneInto:x=>structuredClone(x),waiveXrays:x=>x},
  FulltextScheduler:{bounded:fn=>fn(()=>{})}});
for(const f of ["science","math-document","scientific-spans","fonts","inline-math","text","line-breaker","typesetter","composition","destinations","links","verification"])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",f+".js"),"utf8"),env);
const {FulltextLineBreaker:L,FulltextText:T,FulltextTypesetter:S,FulltextLinks:A}=env;

const block=(w,h,size=10)=>({
  rect:[10,20,10+w,20+h],box:[10,20,10+w,20+h],
  leading:1.2,size,lines:[{},{},{}],text:"The material has a high permeability."
});
function inside(text,term) {
  const raw=T.plain(text),start=raw.indexOf(term);
  assert.notEqual(start,-1,term);
  return L.units(text).filter(u=>u.end>start && u.end<start+term.length);
}

test("the verified print frame and font floors are shared across seam and final fitting",()=>{
  const b={...block(85,38),printBox:[8,20,108,58],firstIndent:8};
  const f=L.frame(b);
  assert.equal(f.width,100);
  assert.equal(f.indent,10);
  assert.equal(f.rows,3);
  assert.equal(f.capacity,290);
  assert.equal(L.frame({...b,rotation:90}).width,38);
  assert.equal(f.minSize,L.minSize(b.size));
  assert.equal(L.acceptPlacement(b,"font-size:8.6pt;"),.86);
  assert.equal(L.acceptPlacement(b,"font-size:8.59pt;"),false);
  assert.equal(L.acceptPlacement(b,"font-size:7pt;",true),.7);
  assert.equal(L.acceptPlacement(b,"font-size:6.79pt;",true),false);
  assert.equal(L.acceptPlacement(b,null),false);
  assert.equal(L.minSize(5),5);
  assert.equal(L.minSize(6,true),5.5);
});

test("scientific groups, decimal values, isotope prefixes and labels remain indivisible",()=>{
  for(const [text,term] of [
    ["含量为3.5×10<sup>−4</sup> mol L<sup>−1</sup>，继续加热。","3.5×10−4 mol L−1"],
    ["测量Fe<sub>3</sub>O<sub>4</sub>的吸波性能。","Fe3O4"],
    ["频带为1.1∼2.6 GHz，样品发生变化。","1.1∼2.6 GHz"],
    ["计算图12(a)和表3的插图。","图12(a)"],
    ["测定后，<sup>18</sup>O示踪剂与<sup>27</sup>Al。","18O"],
    ["数值由10%升至22%，然后继续升高。","升至"],
    ["参考铁磁材料、<sup>38</sup>ε″的变化。","材料、38"],
    ["测定123.45个单元。","123.45"],
    ["使用Co–Al–W合金提高强度。","Co–Al–W"]
  ])assert.ok(inside(text,term).every(u=>!Number.isFinite(u.penalty)),term);
  assert.ok(inside("测量复介电常数和磁导率。","介电常数").every(u=>u.penalty>20));
});

test("long superscript lists, operators and web addresses have local alternatives",()=>{
  const refs="见数据、<sup>4,6,8,13,15,18,25,27,31,32,39–41,50,53,56,68,69</sup>以及后续论述。";
  const list=inside(refs,"4,6,8,13,15,18,25,27,31,32,39–41,50,53,56,68,69");
  assert.ok(list.length>5);
  assert.ok(list.every(u=>u.text.endsWith(",") && Number.isFinite(u.penalty)));
  const url="https://example.invalid/docs/"+"longword".repeat(22);
  const text="在300 K下记录，见 "+url+" 中的步骤。";
  assert.ok(inside(text,url).some(u=>Number.isFinite(u.penalty)));
  assert.ok(inside(text,"300 K").every(u=>!Number.isFinite(u.penalty)));
  const t="在 α = β + γ + δ + ε 后继续实验。";
  const plan=T.placementHint(null,"--zb-split:0;");
  assert.ok(L.units(t,plan).some(u=>u.explicit && u.text.startsWith("+")));
});

test("ICU graphemes survive emphasis, non-BMP code points and a combining mark",()=>{
  const text="记录𠮷和Co\u0305与e\u0301以及视觉组合👩‍🔬的显示结果。";
  assert.equal(inside(text,"𠮷").length,0);
  assert.equal(inside(text,"e\u0301").length,0);
  assert.ok(!inside(text,"👩‍🔬").some(u=>Number.isFinite(u.penalty)));
  const end=text.indexOf("𠮷")+2;
  const plan=T.placementHint(null,"--zb-lines:"+end+";");
  assert.equal(T.html(text,plan).replace(/<[^>]+>/g,""),text);
  assert.ok(T.html(text,plan).includes("<br/>"));
  const raw=T.arrangedParts(text);
  assert.equal(L.apply(raw,[end-1]),raw);
  assert.equal(L.apply(raw,[text.indexOf("\u0301")]),raw);
});

test("a legal line break changes neither nested formula offsets nor decorated link text",()=>{
  const t="阻抗Z = √(μ<sub>r</sub>/ε<sub>r</sub>)源于文献[12]。";
  const s=T.plain(t),start=s.indexOf("12");
  const parts=T.arrangedParts(t);
  const hint=T.placementHint(null,"--zb-lines:"+s.indexOf("源")+";");
  const html=A.decorateBlockHTML(t,[{start,end:start+2,linkKey:"citation"}],hint);
  assert.equal((html.match(/<br\/>/g)||[]).length,1);
  assert.match(html,/link\/citation">12<\/a>/);
  assert.equal(html.replace(/<[^>]+>/g,""),T.html(t).replace(/<[^>]+>/g,""));
  for(const marks of [[0],[1,1],[2,1],[s.length],[s.indexOf("μ")],[2,s.indexOf("μ")]])
    assert.equal(L.apply(parts,marks),parts);
});

test("a multi-line plan splits a styled run without changing source pieces or cursor",()=>{
  const runs=[{pieces:[{text:"甲乙丙丁戊己",style:"font-weight:bold;"}]}];
  const result=L.apply(runs,[1,3,5]);
  assert.deepEqual(Array.from(result,p=>p.pieces[0].text),["甲","乙丙","丁戊","己"]);
  assert.equal(result.filter(p=>p.lineBefore).length,3);
  assert.ok(result.every(p=>p.pieces[0].style===runs[0].pieces[0].style));
  assert.equal(runs[0].pieces[0].text,"甲乙丙丁戊己");
  const css="white-space:pre-wrap;--zb-split:0;--zb-lines:1,3,5;white-space:pre;color:black;";
  const released=L.release(css);
  assert.equal(released,"white-space:pre-wrap;--zb-split:0;color:black;");
  assert.ok(!T.placementHint(null,released).wrapPlan.lines);
});

test("a paragraph-wide path can choose a non-greedy break to avoid a word or a widow",()=>{
  const units=Array.from("甲乙丙丁戊己庚辛壬癸甲", (text,i)=>({
    text,start:i,end:i+1,width:10,kind:"han",penalty:i===4 ? 70 : 0
  }));
  const plan=L.optimize({units,width:50,rows:3,size:10});
  assert.equal(plan.ends.length,3);
  assert.equal(plan.ends.at(-1),units.length);
  assert.ok(!plan.ends.includes(5));
  assert.ok(plan.tail>=20);
  assert.equal(L.optimize({units:[{...units[0],width:51}],width:50,size:10}),null);
  assert.equal(L.optimize({units:[{...units[0],width:NaN}],width:50,size:10}),null);
});

test("opening and closing marks cannot float onto the wrong line",()=>{
  const s="她说：“材料（试样）的结果很好。”随后继续观察。";
  const u=L.units(s);
  for(const a of u){
    if(/[“（]$/.test(a.text) || /^[，、。！：”）]/.test(s.slice(a.end)))
      assert.equal(a.penalty,Infinity);
  }
});

test("an overflow excerpt respects both lexical preview cuts and displayed atomic groups",()=>{
  const t="测量材料𠮷，使用Fe<sub>3</sub>O<sub>4</sub>与温度300 K进行分析。";
  const ends=L.previewEnds(t);
  assert.ok(ends.length);
  assert.ok(ends.every(e=>T.prefixEnds(t).includes(e)));
  for(const term of ["Fe3O4","300 K"]){
    const start=Array.from(T.plain(t).split(term)[0]).length;
    assert.ok(!ends.some(e=>e>start && e<start+term.length));
  }
});

test("print readback distinguishes a real line change from extra punctuation runs or a tilted excerpt",()=>{
  const style="font-size:10pt;--zb-lines:4;white-space:pre;";
  const b={boxRect:[10,20,96,60],text:"测量结果表明性能良好",style,leadStyle:T.placementHint(null,style)};
  const item=(text,y,x=10)=>({text,x,y,width:text.length*9,height:10});
  const result=(items,report)=>env.FulltextVerification._test.missingLayer([b],items,report);
  const report={};
  assert.equal(result([item("测量",30),item("结果",30,29),item("表明性能良好",42)],report).length,0);
  assert.equal(report.lineChecks,1);
  const drift={};
  assert.deepEqual(Array.from(result([item("测量结果表",30),item("明性能良好",42)],drift)),[0]);
  assert.deepEqual(Array.from(drift.lineDrift),[0]);
  const uncertain={};
  result([{...item("测量结果表",30),tilted:true},item("明性能良好",42)],uncertain);
  assert.ok(!uncertain.lineDrift);
});

test("one local retry forgets obsolete line cuts while retaining the font, atomic plan and unrelated box",async()=>{
  const style="white-space:pre-wrap;font-size:10pt;--zb-split:0;--zb-lines:4;white-space:pre;";
  const b={boxRect:[10,20,96,60],text:"测量结果表明性能良好",style,leadStyle:T.placementHint(null,style)};
  const other={boxRect:[110,20,196,60],text:"独立的段落",style:"font-size:10pt;"};
  const boxes=[b,other],quality={},renders=[];
  const v=env.FulltextVerification.begin([], {groups:[]},quality,null,"zh-CN");
  const run=(str,x,y)=>({str,transform:[10,0,0,10,x,792-y],width:str.length*9,height:10});
  const win={pdfjsLib:{getDocument({data}){
    const first=!data[0];
    return {promise:Promise.resolve({numPages:1,getPage:async()=>({view:[0,0,600,792],
      getTextContent:async()=>({items:[
        run(first?"测量结果表":"测量结果",10,30),run(first?"明性能良好":"表明性能良好",10,42),
        run(other.text,110,30)
      ]})
    })})};
  }}};
  const result=await v.print(0,boxes,win,async list=>{
    const pdf=renders.length;renders.push(list);
    return {pdf,bytes:new Uint8Array([pdf])};
  },()=>{});
  assert.equal(result,1);
  assert.equal(quality.verification.linePlans,1);
  assert.equal(quality.verification.lineDrift,1);
  assert.equal(renders.length,2);
  assert.equal(renders[1][1],other);
  assert.equal(renders[1][0].style,L.release(style));
  assert.ok(renders[1][0].leadStyle.wrapPlan.split.has(0));
  assert.ok(!renders[1][0].leadStyle.wrapPlan.lines);
  assert.deepEqual(Array.from(b.leadStyle.wrapPlan.lines),[4]);
});

// A deterministic one-em layout for exercising the public probe APIs
// without installing a font or starting a browser in the unit suite.
function fixedFont() {
  const doc={documentElement:{appendChild(){}},createTextNode:nodeValue=>({nodeValue})};
  doc.createElementNS=(_,tag)=>{
    const children=[],style={setProperty(name,value){this[name]=value;}};
    Object.defineProperty(style,"cssText",{set(css){
      for(const k of Object.keys(this))if(k!=="setProperty")delete this[k];
      for(const m of css.matchAll(/(?:^|;)([a-z-]+):([^;]*)/g))
        this[m[1].replace(/-(.)/g,(_,c)=>c.toUpperCase())]=m[2];
    }});
    function box(){
      const size=parseFloat(style.fontSize),leading=+style.lineHeight;
      const lines=[0],wrap=style.whiteSpace!=="pre";
      for(const child of children){
        if(child.tag==="br")lines.push(0);
        const value=child.nodeValue??child.textContent;
        if(value)lines[lines.length-1]+=value.length*size;
      }
      const width=style.width==="max-content"?Math.max(...lines):parseFloat(style.width);
      const rows=lines.reduce((count,v)=>count+(wrap ? Math.max(1,Math.ceil(v/width)):1),0);
      return {left:0,right:width/.75,width:width/.75,height:rows*size*leading/.75};
    }
    const el={tag,style,ownerDocument:doc,attachShadow(){return this;},setAttribute(){},remove(){},
      appendChild(n){n.parentNode=this;children.push(n);},getBoundingClientRect:box,
      get scrollWidth(){return Math.round(box().width);},
      get textContent(){return children.map(n=>n.nodeValue??n.textContent).join("");},
      set textContent(s){children.length=0;if(s)this.appendChild(doc.createTextNode(s));},
      querySelectorAll:name=>children.filter(c=>c.tag===name)};
    return el;
  };
  doc.createRange=()=>({
    setStart(node,offset){this.node=node;this.offset=offset;},setEnd(){},
    getBoundingClientRect(){
      let p=this.node;
      while(!p.style?.fontSize)p=p.parentNode;
      return {left:this.offset*parseFloat(p.style.fontSize)/.75};
    }
  });
  return S.typesetter("zh","font-family:serif;",{document:doc});
}

test("a shared size is never enlarged, an explicit fixed-size fit cannot quietly shrink",()=>{
  const s=fixedFont(),b={...block(100,15),flowSize:9};
  assert.match(s.place(b,"Sample"),/font-size:9pt;/);
  assert.match(s.place(b,"Sample",{size:10,minimum:10}),/font-size:10pt;/);
  assert.equal(s.place({...b,box:[10,20,110,30]},"Sample",{size:10,minimum:10}),null);
  s.close();
});

test("a narrow connector keeps one measured line if a second cannot fit between equations",()=>{
  const s=fixedFont(),b={...block(14.88,12.37,8.97),lines:[{}],text:"or",leading:1.12};
  for(const t of ["或者","其中","以及"]){
    const css=s.place(b,t);
    assert.match(css,/white-space:pre;overflow-wrap:normal;/);
    const em=+css.match(/font-size:([\d.]+)pt;/)[1];
    assert.ok(2*em<=14.88 && em>=L.minSize(b.size,true));
  }
  assert.equal(s.place(b,"或者",{size:7.55,minimum:7.55}),null);
  assert.equal(s.place({...b,box:[10,20,18,32]},"或者"),null);
  s.close();
});

test("a one-row block may use a second measured line but may not exceed its available height",()=>{
  const s=fixedFont(),b={...block(60,17.9),lines:[{}]};
  const t="测量材料电阻率";
  const css=s.place(b,t,{size:8.6,minimum:8.6});
  assert.match(css,/--zb-lines:\d+;/);
  assert.match(css,/font-size:8.6pt;/);
  assert.equal(s.place({...b,box:[10,20,70,33]},t,{size:8.6,minimum:8.6}),null);
  const measured=s.measureParagraph(b,t,8.6,1.04);
  assert.ok(Math.abs(measured.advance-8.6*7)<.001);
  assert.equal(measured.rows,2);
  assert.equal(measured.ends.length,2);
  assert.ok(Math.abs(measured.units.reduce((v,u)=>v+u.width,0)-measured.advance)<.001);
  s.close();
});

test("a small standalone section keeps source bold across symbols and index runs",()=>{
  const s=fixedFont();
  const line={bold:true,paragraphEnd:true};
  const b={...block(195,14,8),text:"Appendix B. Radius r<sup>*</sup> of nuclei",bold:true,lines:[line]};
  for(const text of [b.text,"Annex 2 – Parameters of H<sub>2</sub>O","Appendix: Values of θ"]){
    const style=s.place({...b,text},"附录 参数与临界半径");
    assert.match(style,/font-weight:700;/);
    assert.match(style,/font-size:8pt;/);
  }
  for(const text of ["(1) Effect of α-Al<sub>2</sub>O<sub>3</sub>","B.3.2 Grain size","(iv) Influence of θ"]){
    const heading={...b,text,italic:true,ai:{role:"paragraph_title"}};
    const style=s.place(heading,"合金氧化层的生长");
    assert.match(style,/font-weight:700;/);
    assert.match(style,/font-style:italic;/);
  }
  const two={...b,lines:[{bold:true},line]};
  assert.equal(S._test.blockWeight(two,false),"700");
  s.close();
});

test("a short list, partial heading or inline lead cannot promote surrounding prose",()=>{
  const line={bold:true,paragraphEnd:true};
  const b={...block(195,14,8),bold:true,lines:[line],text:"Appendix A. Properties of the alloy"};
  for(const changed of [
    {text:"Appendix A shows how the results were obtained"},
    {text:"Appendix A. The values are listed here."},
    {text:"(1) Mix the powders and heat slowly"},
    {text:"(1) Mix the powders.",ai:{role:"paragraph_title"}},
    {text:"(a) Measured results",ai:{role:"figure_caption"}},
    {bold:false},{leadStyle:{role:"lead",bold:true}},{rotation:90},
    {lines:[{...line,bold:false}]},{lines:[{...line,paragraphEnd:false}]},
    {lines:[line,{...line,bold:false}]},{lines:[line,line,line]},
    ...["ocr","equation","identifier","tableCell"].map(key=>({lines:[{...line,[key]:true}]}))
  ])assert.equal(S._test.blockWeight({...b,...changed},false),"400",JSON.stringify(changed));
});

test("paired physical indices and signed measurement bounds share a slot without reordering linked text",()=>{
  for(const [base,lower,upper] of [
    ["3.5","−3","+5"],["−2.75","-0.6","+0.5"],["c","i","equi"],
    ["w","Mn","bulk"],["x","O","surf"],["x","i","crit"]
  ]){
    for(const topFirst of [false,true]){
      const [a,b]=topFirst?[upper,lower]:[lower,upper];
      const pair=["<sub>"+lower+"</sub>","<sup>"+upper+"</sup>"];
      const text="其值为"+base+(topFirst?pair.reverse():pair).join("")+"，见图4。";
      const raw=T.plain(text),start=raw.indexOf(base+a+b)+base.length,mid=start+a.length,end=mid+b.length;
      assert.ok(start>=base.length);
      const parts=T.arrangedParts(text);
      assert.equal(L.apply(parts,[mid]),parts,text);
      assert.ok(!L.units(text).some(u=>u.end>start-base.length && u.end<end),text);
      const html=A.decorateBlockHTML(text,[{start,end:mid,linkKey:"first"},{start:mid,end,linkKey:"second"}]);
      assert.equal((html.match(/display:inline-grid/g)||[]).length,1,text);
      assert.equal(html.replace(/<[^>]*>/g,""),raw);
      assert.ok(html.includes('first">'+a+'</a>') && html.includes('second">'+b+'</a>'),text);
      if(base==="3.5")assert.ok(!html.includes("font-style:italic"));
    }
  }
});

test("stoichiometry, ion charge, citations, ambiguous pairs and alloy suffixes keep their horizontal order",()=>{
  for(const text of [
    "Fe<sub>3</sub>O<sub>4</sub><sup>2−</sup>","Fe<sup>3+</sup><sub>2</sub>O<sub>3</sub>",
    "H<sub>2</sub><sup>18</sup>O","TiO<sub>2</sub><sup>4,6</sup>","TiO<sub>2</sub><sup>16</sup>",
    "Fe-3.5<sub>−3</sub><sup>+5</sup>","3.5<sub>−3</sub><sup>5</sup>",
    "3.5<sub>3</sub><sup>+5</sup>","3.5<sub>+5</sub><sup>−3</sup>",
    "x<sub>i</sub><sup>4–9</sup>","Fe<sub>O</sub><sup>eq</sup>","K<sub>i</sub><sup>and</sup>"
  ])assert.doesNotMatch(T.html(text),/display:inline-grid/,text);
});

test("the standard state of a compound shares G's index slot without absorbing a process temperature",()=>{
  for(const text of [
    "其中Δ<sub>r</sub>G<sub>MnO</sub><sup>°</sup>为标准吉布斯自由能。",
    "G<sub>Al2O3</sub><sup>°</sup>","G<sup>°</sup><sub>FeO</sub>"
  ]){
    const html=T.html(text);
    assert.match(html,/display:inline-grid/);
    assert.equal(html.replace(/<[^>]*>/g,""),T.plain(text));
  }
  for(const text of [
    "800<sup>°</sup>C退火", "300 °C", "温度T<sub>MnO</sub><sup>°</sup>C",
    "G<sub>700</sub><sup>°</sup>C", "G<sub>MnO</sub><sup>°</sup>C",
    "G<sub>Fe</sub><sup>°</sup>", "G<sub>MnO</sub><sup>0</sup>",
    "G<sub>XxO</sub><sup>°</sup>", "Fe<sub>3</sub>O<sub>4</sub><sup>2−</sup>"
  ])assert.doesNotMatch(T.html(text),/display:inline-grid/,text);
});
