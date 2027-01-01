const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),vm=require("node:vm");

function load(){
  const c=vm.createContext({TextEncoder,URL,Zotero:{Prefs:{get:()=>false}}});
  for(const n of ["science","math-document","scientific-spans","paragraphs","inline-math","line-breaker",
        "fonts","text","reading","recognition","document-ai","layout","flow"])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",n+".js"),"utf8"),c,{filename:n+".js"});
  return c;
}
const {FulltextParagraphs:P,FulltextReading:R,FulltextAI:A,FulltextFlow:F,FulltextText:T,PDFLayout:L,
  FulltextLineBreaker:B}=load();
const row=(text,x=30,y=200,w=160,size=10)=>({text,rect:[x,y,x+w,y+size],size,paragraphEnd:false,
  equation:false,bold:false,italic:false,identifier:false});
const fragment=(text,index=0,number=0,attrs={})=>{
  const l=row(text);
  return {text,index,number,block:{...l,box:[30,200,190,240],lines:[l],leading:1.15,...attrs}};
};
const join=parts=>parts.map(p=>p.text).join(" ");
const resolve=g=>g.resolve(join);
const at=(g,a,b,source="columns")=>g.propose(source)(a,b,"column");

test("Every fragment has one paragraph and a single request owner, including an empty page",()=>{
  const a=fragment("The results"),b=fragment("are consistent.",0,2),g=P.graph([[a],[],[b]]);
  g.propose("pages")(a,b,"page",[1]);
  const v=resolve(g);
  assert.equal(v.groups,v.paragraphs);
  assert.equal(v.paragraphs.length,1);
  assert.equal(v.owned[0][0],a.group);
  assert.equal(v.owned[1].length+v.owned[2].length,0);
  assert.equal(b.group.parts[b.part],b);
  assert.equal(a.group.owner,0);
  assert.equal(a.group.text,"The results are consistent.");
  assert.ok(a.group.confidence>0 && a.group.confidence<=1);
  assert.equal(v.decisions[0].selected,true);
  assert.equal(v.seams[0].skippedPages[0],1);
});

test("Competing joins use corroboration and confidence independent of collector order",()=>{
  for(const reverse of [false,true]){
    const a=fragment("The analysis"),b=fragment("is complete.",1),c=fragment("is the caption.",2);
    const g=P.graph([[a,b,c]]);
    const votes=[[a,c,"small"],[a,b,"columns"],[a,b,"detector"]];
    for(const v of reverse?votes.reverse():votes)at(g,...v);
    const result=resolve(g);
    assert.equal(a.group,b.group);
    assert.notEqual(a.group,c.group);
    assert.equal(result.decisions.find(d=>!d.selected).reason,"competition");
    assert.deepEqual(Array.from(a.group.seams[0].sources),["columns","detector"]);
  }
});

function dividedLastRow(change=()=>{}){
  const ai={role:"text",score:.88,rect:[268,715,482,741]};
  const lead=(x,y)=>({
    ...row("In this procedure the two groups of samples are prepared and measured separately under equal conditions.",x,y,210),
    rect:[x,y,x+210,y+22],lines:[row("In this procedure the two groups of samples",x,y,210),
      row("are prepared and measured separately under equal conditions.",x,y+12,210)],
    ai:{role:"text",score:.8,rect:[x,y,x+210,y+22]}
  });
  const end=(s,x,y)=>{const l=row(s,x,y,480-x);return {...l,ai,lines:[l]};};
  const wide=end("The two groups share a reference value",270,716);
  const narrow=end("are the response factors for",349,730);
  const target=lead(30,60);
  target.text="the reference samples that were prepared and measured independently from the experimental groups.";
  change(wide,narrow,target);
  return F.plan([[lead(270,620),wide,narrow],[target]].map(blocks=>({
    texts:blocks.map(b=>b.text),layout:{blocks,width:520,height:800,lines:blocks.flatMap(b=>b.lines)}
  })));
}

test("The last printed prose wins over the preceding full-width line in the same paragraph",()=>{
  const v=dividedLastRow();
  assert.equal(v.groups.find(g=>g.parts.length===2).parts[0].index,2);
  assert.equal(v.fragments[0][2].group,v.fragments[1][0].group);
  assert.notEqual(v.fragments[0][1].group,v.fragments[1][0].group);
  assert.ok(v.decisions.some(d=>d.selected && d.from[1]===2 && d.sources.includes("lane")));
});
for(const [what,change]of Object.entries({
  "a different region":(a,b)=>b.ai={...b.ai},
  "a low confidence region":(a,b)=>b.ai.score=.55,
  "a caption":(a,b)=>b.text="Fig. 1. Sample preparation and measurement",
  "a left margin number":(a,b)=>{b.rect.splice(0,4,272,730,278,740);b.text="42";},
  "a retained graphic":(a,b)=>b.keepInk=true,
  "a table":(a,b)=>b.tableCell=true,
  "an adjacent label":(a,b)=>b.identifier=true,
  "a different face":(a,b)=>b.italic=true,
  "a second column":(a,b)=>b.rect[2]=510,
  "an excessive gap":(a,b)=>{b.rect[1]+=22;b.rect[3]+=22;b.ai.rect[3]+=22;}
}))test("Lane extension cannot promote "+what,()=>{
  const v=dividedLastRow(change);
  assert.ok(!v.decisions.some(d=>d.from[1]===2&&d.sources.includes("lane")));
});

function numberedHeading(bold=true,long=false){
 const ai={role:"paragraph_title",score:bold?.7:.52,rect:[29,198,239,long?234:222]};
 const lines=[row("4.1 Preparation of the reference",30,200,203),
   row(long?"Samples of a Different Material":bold?"samples":"Samples",46,212,long?192:71)];
 if(long)lines.push(row("Treated at 25 K",46,224,123));
 return lines.map((l,i)=>({...l,ai,bold,printBold:bold,paragraphEnd:i===0||i===lines.length-1}));
}
for(const [bold,long]of [[true,false],[false,false],[false,true]])test(
 "A single numbered heading with hanging tail, bold="+bold+" two tail lines="+long,()=>{
   const lines=numberedHeading(bold,long);
   assert.equal(P.hangingTitle(...lines),true);
   const blocks=L.groupsForPage(lines,520,800,new Set(),[]);
   assert.equal(blocks.length,1);
   assert.equal(blocks[0].text,lines.map(l=>l.text).join(" "));
   assert.equal(blocks[0].lines.length,lines.length);
 });
for(const [what,change]of Object.entries({
  "different bold text":(a,b)=>b.bold=false,
  "different printed weight":(a,b)=>b.printBold=false,
  "different italic text":(a,b)=>b.italic=true,
  "different point size":(a,b)=>b.size=9,
  "a new title number":(a,b)=>b.text="4.2 Sampling",
  "a new heading":(a,b)=>b.text="References",
  "a full stop":a=>a.text+=".",
  "ordinary body":a=>a.ai.role="text",
  "a separate region":(a,b)=>b.ai={...b.ai},
  "a faint detector":a=>a.ai.score=.44,
  "a table":(a,b)=>b.tableCell=true,
  "a retained formula":(a,b)=>b.equation=true,
  "an unnumbered first line":a=>a.text="Preparation of the reference",
  "an unverified continuation":(a,b)=>b.paragraphEnd=false,
  "a missing indent":(a,b)=>b.rect[0]=30,
  "a distant region":a=>a.ai.rect[3]=250
}))test("A numbered heading cannot merge across "+what,()=>{
  const lines=numberedHeading();change(...lines);
  assert.equal(P.hangingTitle(...lines),false);
});

test("Duplicate votes do not create duplicate requests or cycles",()=>{
  const a=fragment("A"),b=fragment("b",1),c=fragment("c",2),g=P.graph([[a,b,c]]);
  for(let i=0;i<4;i++)at(g,a,b);
  at(g,b,c);at(g,c,a);
  const r=resolve(g);
  assert.equal(r.decisions.length,3);
  assert.equal(r.decisions.find(d=>!d.selected).reason,"cycle");
  assert.equal(r.groups.length,1);
  assert.equal(r.groups[0].parts.length,3);
  assert.throws(()=>at(g,a,fragment("from elsewhere",0,3)),/Unowned/);
});

for(const [name,extra] of Object.entries({rotation:{rotation:90},cell:{tableCell:true},author:{identifier:true},
  artwork:{keepInk:true},equation:{equation:true},references:{reference:true},catalogue:{lines:[{nomenclature:true}]}}))
  test("A forced continuation cannot consume a protected "+name,()=>{
    const a=fragment("Before"),b=fragment("retained",1,0,extra),g=P.graph([[a,b]]);
    at(g,a,b,"wrap");
    assert.equal(resolve(g).groups.length,2);
    assert.equal(b.evidence.role,"retained");
  });

test("Only an aligned, unfinished paragraph can outvote a native end flag",()=>{
  const a=row("The available results are"),b=row("in agreement with the model.",30,212);
  a.paragraphEnd=true;
  a.ai=b.ai={role:"text",score:.97};
  const q=P.lineBoundary(a,b,{native:false});
  assert.equal(q.join,true);assert.equal(q.reason,"continuation");
  for(const property of ["blocked","short","indent","complete","modelBreak"])
    assert.equal(P.lineBoundary(a,b,{native:false,[property]:true}).join,false,property);
  assert.equal(P.lineBoundary(a,{...b,bold:true},{native:false}).join,false);
  assert.equal(P.lineBoundary(a,{...b,text:"2. Results"},{native:false}).join,false);
});

test("A short lower-case predicate is weak evidence for a heading",()=>{
  const b=fragment("is consistent with the observations.",0,0,{ai:{role:"paragraph_title",score:.88}}).block;
  assert.equal(P.profile(b,"heading").role,"body");
  assert.equal(P.predicate({...b,bold:true}),false);
  assert.equal(P.predicate({...b,text:"4. Observations"}),false);
});

function looseRows(){
  const ai={role:"text",score:.45,rect:[65,85,440,380]};
  return Array.from({length:9},(_,i)=>({
    ...row("the sample was examined under controlled conditions during the test",70,90+29*i,360),ai
  }));
}
const spacing=(rows,regions,rules)=>P.manuscript(rows,500,new Set(),new Set(),regions,rules);

test("Repeated loose baselines can recover paragraphs without relying on a confident detector",()=>{
  const lines=looseRows();
  lines[0].rect[0]+=18;
  lines[2].text="the procedure was repeated.";
  lines[2].rect[2]=210;
  lines[2].paragraphEnd=true;
  lines[3].rect[0]+=18;
  delete lines[3].ai;
  lines[6].text="(2) A different series of samples was measured";
  lines[8].text="in the same way.";
  lines[8].rect[2]=180;
  const m=spacing(lines);
  assert.equal(m.advance,2.9);
  assert.ok(m.continues(lines[3],lines[4]));
  assert.equal(m.continues(lines[2],lines[3]),false);
  const blocks=L.groupsForPage(lines,500,600,new Set(),[]);
  assert.deepEqual(Array.from(blocks,b=>b.lines.length),[3,3,3]);
  assert.equal(blocks[0].firstIndent,18);
  assert.equal(blocks.map(b=>b.text).join(" "),lines.map(l=>l.text).join(" "));
});
for(const [name,change]of Object.entries({
  "ordinary leading":lines=>lines.forEach((l,i)=>l.rect.splice(1,3,90+i*14,430,100+i*14)),
  "OCR":lines=>lines.forEach(l=>l.ocr=true),
  "narrow columns":lines=>lines.forEach(l=>l.rect[2]=242),
  "short fragments":lines=>lines.forEach(l=>l.text="a sample"),
  "unrelated margins":lines=>lines.forEach((l,i)=>l.rect[0]+=i*9),
  "inconsistent leading":lines=>lines.forEach((l,i)=>{if(i%2)l.rect[1]+=7;}),
  "table cells":lines=>lines.forEach(l=>l.tableCell=true)
}))test("No manuscript profile for "+name,()=>{
  const lines=looseRows();
  change(lines);
  assert.equal(spacing(lines),undefined);
});
for(const [name,change]of Object.entries({
  "a bullet":b=>b.text="• new observation",
  "an item":b=>b.text="(2) The next result",
  "a section":b=>b.ai={role:"paragraph_title"},
  "a figure":b=>b.text="Figure.4: A new series of data",
  "a caption":b=>b.ai={role:"caption"},
  "a reference":b=>b.reference=true,
  "an identifier":b=>b.identifier=true,
  "a new indent":b=>b.rect[0]+=19,
  "OCR text":b=>b.ocr=true,
  "different fonts":b=>b.size=11,
  "a short previous line":(b,a)=>a.rect[2]-=52,
  "a real end":(b,a)=>{a.paragraphEnd=true;a.text+=".";}
}))test("Loose spacing cannot bridge "+name,()=>{
  const rows=looseRows(),[a,b]=rows;
  const m=spacing(rows);
  change(b,a);
  assert.equal(m.continues(a,b),false);
});
test("A physical rule or a graphic prevents a join at a normal manuscript advance",()=>{
  const lines=looseRows(),[a,b]=lines;
  assert.equal(spacing(lines,[],[[62,110,422,.8]]).continues(a,b),false);
  for(const role of ["image","table","formula"])
    assert.equal(spacing(lines,[{role,rect:[78,102,111,117]}]).continues(a,b),false);
});
test("A line-initial decimal, closing unit and endpoint of a range stay in the current paragraph",()=>{
  const lines=looseRows();
  lines[1].text="the measured velocities were";
  lines[2].text="12.8 mm/s and 6.3 mm/s after warming the specimen (300";
  lines[3].text="K) for the second preparation in a ratio ranging from 7 to";
  lines[4].text="3. Two independent measurements were made";
  const blocks=L.groupsForPage(lines,500,600,new Set(),[]);
  assert.equal(blocks.length,1);
  assert.match(blocks[0].text,/12\.8 mm\/s.*\(300 K\).*7 to 3\. Two/);
});
test("A loose title needs explicit title evidence and the same face",()=>{
  const lines=looseRows(),m=spacing(lines),[a,b]=lines;
  a.ai={role:"doc_title"};delete b.ai;
  a.bold=b.bold=true;
  assert.equal(m.continues(a,b),true);
  b.bold=false;assert.equal(m.continues(a,b),false);
});
for(const [face,letter,metric,want] of [
  ["AdvTA42","n",.604,"*"],["AdvEls-ent5","Z",.979,"≥"],["AdvPSMPE2","o",.5,"∂"],
  ["AdvPSMP13","r",.666,"σ"],["AdvPSMP13","x",.666,"ω"]
])test("A symbol in "+face+" requires its own byte, advance and decoded slot "+letter,()=>{
  const code=letter.charCodeAt(0);
  assert.equal(L.publisherMark(face,code,metric,letter),want);
  assert.equal(L.publisherMark(face,code+1,metric,letter),undefined);
  assert.equal(L.publisherMark(face,code,metric+.006,letter),undefined);
  assert.equal(L.publisherMark(face,code,metric,"!"),undefined);
  assert.equal(L.publisherMark("AdvTimes",code,metric,letter),undefined);
  assert.equal(L.legacyGlyph({fontName:"AdvTimes",c:letter,rect:[0,0,metric*10,10],fontSize:10}).c,letter);
});
function overprintedH(change=()=>{}){
  const glyphs=[{fontName:"ABCDEF+AdvTimes-i",c:"h",baseline:80,fontSize:10,rect:[100,73,105,82]}];
  const marks=[[99.5,80,104.5,10,"/C22",1,2]];
  change(glyphs,marks);
  L._test.digitBars(glyphs,marks,[1,0,0,1,0,0]);
  return glyphs[0];
}
test("An aligned italic h with its separate stroke becomes one selectable symbol",()=>{
  const glyph=overprintedH();
  assert.equal(glyph.c,"ℏ");
  assert.deepEqual(Array.from(glyph.detachedBar),[99.5,80,104.5,10]);
});
for(const [what,change]of Object.entries({
  "a different family":g=>g[0].fontName="AdvTimes",
  "an ordinary mark":(g,m)=>m[0][6]=10,
  "a ring":(g,m)=>m[0][4]="/C23",
  "a displaced mark":(g,m)=>m[0][1]-=1.1,
  "an ambiguous glyph":g=>g.push({...g[0]}),
  "a repeated stroke":(g,m)=>m.push(m[0].slice()),
  "an incompatible width":g=>g[0].rect[2]=105.3
}))test("Do not create h-bar from "+what,()=>{
  assert.equal(overprintedH(change).c,"h");
});
test("Preserve a closing centred address between matching labelled affiliations",()=>{
  const profile=spacing(looseRows());
  for(const valid of [false,true]){
    const lines=[{...row("(<sup>a</sup> Engineering laboratory, 12345,",80,100,340,9),identifier:true},
      row("Country)",231,129,38,9),
      {...row("(<sup>b</sup> School of Science, Region)",80,158,340,9),identifier:valid}];
    R.manuscriptRows(lines,profile);
    assert.equal(lines[1].identifier,valid);
  }
});
function manuscriptScript(){
  const a=row("the quantity in this expression stands for the work,",70,90,272);
  a.glyphBoxes=Array.from(a.text.replace(/\s/g,""),(v,j)=>[v,70+j*5,90,74+j*5,100]);
  const low=row("75",359,96,6,6);
  low.glyphBoxes=[["7",359,96,362,102],["5",362,96,365,102]];
  const b=row("ΔE <sup>o</sup> is the value",346,90,84);
  b.glyphBoxes=[["Δ",346,90,352,100],["E",352,90,358,100],["o",359,88,362,94],
    ...Array.from("isthevalue",(v,j)=>[v,370+j*6,90,376+j*6,100])];
  return [a,low,b];
}
test("Printed lower digits and upper glyph rejoin on the correct inline base",()=>{
  const rows=manuscriptScript(),count=rows.reduce((s,l)=>s+l.glyphBoxes.length,0);
  R.manuscriptRows(rows,spacing(looseRows()));
  assert.equal(rows.length,1);
  assert.match(rows[0].text,/ΔE<sub>75<\/sub><sup>o<\/sup> is the value$/);
  assert.equal(rows[0].glyphBoxes.length,count);
  assert.equal(rows[0].glyphBoxes.map(g=>g[0]).join(""),T.plain(rows[0].text).replace(/\s/g,""));
});
for(const [name,change]of Object.entries({
  "the upper glyph is missing":(a,low,b)=>b.glyphBoxes.splice(2,1),
  "the lower row is on the baseline":(a,low)=>low.glyphBoxes.forEach(g=>{g[2]-=4;g[4]-=4;}),
  "a cell intervenes":(a,low)=>low.tableCell=true,
  "the index has different coordinates":(a,low)=>low.rect[0]+=5,
  "the symbol is a display":(a,low,b)=>b.equation=true,
  "the prose is unrelated":a=>a.text+="."
}))test("No inline repair when "+name,()=>{
  const lines=manuscriptScript();
  change(...lines);
  R.manuscriptRows(lines,spacing(looseRows()));
  assert.equal(lines.length,3);
});

const vision=(role="formula",extra={})=>({role,score:.92,rect:[38,96,130,127],id:"candidate",source:"vision",...extra});
test("A positive equation token cannot override an independent artwork or reference boundary",()=>{
  for(const owner of ["figure","table","reference","header","chart"])for(const role of ["formula","inline"]){
    const line={...row("X = R",40,100,70),equation:role==="formula"};
    const q={width:540,height:760,lines:[line],regions:[{role:owner,rect:[10,75,220,270],score:.94}],
      visionRegions:[vision(role)]};
    assert.equal(A.attachVision(q).length,0);
    assert.equal(line.inlineHints,undefined);assert.equal(line.visionFormula,undefined);
    assert.equal(q.regions.length,1);
  }
});
test("A caption can retain an inline locator while excluding a display candidate",()=>{
  const line=row("Fig. 2. Comparison for X = R.",40,100,84);
  const q={width:540,height:760,lines:[line],regions:[{role:"caption",rect:[30,95,188,128],score:.92}],
    visionRegions:[vision("formula"),vision("inline")]};
  const accepted=A.attachVision(q);
  assert.equal(accepted.length,1);assert.equal(accepted[0].role,"inline");
  assert.equal(line.inlineHints.length,1);
});
function display(overrides={}){
  const lines=[row("x",40,100,8),row("r",49,98,4,6),row("p",68,99,6,7),
    row("q",68,114,7,7),row("z",94,104,7),row("(7)",220,105,14)];
  return {width:540,height:760,lines,regions:[],mathInk:{rules:[[59,110,88,.5]]},visionRegions:[vision()],...overrides};
}

test("Visual localization can introduce a fraction when all textual equation gates are negative",()=>{
  const c=load(),q=display();
  c.FulltextText.isEquation=()=>false;
  c.FulltextText.compactDisplay=()=>false;
  const regions=c.FulltextAI.attachVision(q);
  assert.equal(regions.length,1);
  assert.equal(regions[0].physical.proof,"fraction");
  assert.equal(regions[0].id,"candidate");
  assert.equal(c.FulltextAI.mark(q.lines,q.regions,{protected:0,matched:0}),true);
  assert.ok(q.lines.slice(0,-1).every(l=>l.equation));
});

for(const [name,change]of Object.entries({
  "missing tag":q=>q.lines.pop(),"ambiguous tags":q=>q.lines.push(row("(8)",211,105,15)),
  "weak confidence":q=>q.visionRegions[0].score=.79,"invalid bounds":q=>q.visionRegions[0].rect[1]=-10,
  "table cell":q=>q.lines[2].tableCell=true,"flowing text":q=>q.lines.push(row("prose should remain editable",45,110,140)),
  "graphic":q=>q.regions.push({role:"figure",score:.8,rect:[32,88,194,150]}),
  "bibliography":q=>q.capture={lines:q.lines,references:new Set([q.lines[2]])},
  "citation":q=>q.lines.at(-1).text="[7]","flat numeric labels":q=>{for(const l of q.lines)l.size=10;q.mathInk.rules=[];}
}))test("A proposed visual formula is refused for "+name,()=>{
  const c=load(),q=display();
  c.FulltextText.isEquation=()=>false;c.FulltextText.compactDisplay=()=>false;
  change(q);assert.equal(c.FulltextAI.attachVision(q).length,0);
  assert.ok(q.lines.every(l=>!l.equation));
});

test("Visual paragraph ownership cannot supply text or links or bypass geometry",()=>{
  const a=fragment("The measured value"),b=fragment("was stable.",0,1);
  const regions=["start","end"].map(continuation=>vision("paragraph",{
    continuation,rect:[29,198,193,229],text:"injected",uri:"about:blank"}));
  const pages=[a,b].map((f,i)=>({layout:{width:600,height:800,lines:f.block.lines,visionRegions:[regions[i]]}}));
  for(const page of pages)A.attachVision(page.layout);
  P.localize([[a],[b]],pages);
  const g=P.graph([[a],[b]]);
  g.propose("pages")(a,b,"page");
  const v=resolve(g);
  assert.ok(v.decisions[0].sources.includes("vision"));
  assert.equal(v.groups[0].text,"The measured value was stable.");
  assert.equal(a.block.vision.text,undefined);assert.equal(a.block.vision.uri,undefined);
});

function measured(widths){
  const parts=widths.map((length,index)=>fragment(index?"a short tail":"A rather long opening clause",
    0,index,{size:10,box:[0,0,10*length,12],rect:[0,0,10*length,10],leading:1,room:length}));
  const group={parts,text:join(parts)};
  const engine={
    measureParagraph(block,s,size){
      const units=Array.from(T.plain(s).matchAll(/./gu),m=>
        ({start:m.index,end:m.index+m[0].length,penalty:0,width:size}));
      return {rows:1,width:block.room*size,capacity:block.room*size,height:12,minSize:8.6,units,advance:units.length*size};
    },
    place(b,s,o){return T.length(s)<=b.room?"font-size:"+o.size+"pt":null;}
  };
  const fits=(b,s)=>T.length(s)<=b.room && 1;
  return {engine,fits,group};
}
test("Three physical frames use row capacity, even if source lengths suggest the wrong seams",()=>{
  const {engine,fits,group}=measured([3,6,3]);
  const value="甲乙。丙丁戊己庚。辛壬。";
  const parts=F.distribute(group,value,fits,engine);
  assert.deepEqual([...parts],["甲乙。","丙丁戊己庚。","辛壬。"]);
  assert.equal(group.capacity.strategy,"sentence");
  const checked=P.verify(group,value,parts,fits,engine);
  assert.equal(checked.ok,true);assert.equal(checked.joins.length,2);
  assert.ok(group.parts.every(p=>p.block.flowSize===10));
});
test("A sentence can skip a small middle frame without losing the owner's result",()=>{
  const {engine,fits,group}=measured([4,1,4]);
  const value="甲乙丙。丁戊己。";
  const parts=F.distribute(group,value,fits,engine);
  assert.deepEqual([...parts],["甲乙丙。","","丁戊己。"]);
  assert.equal(P.verify(group,value,parts,fits,engine).ok,true);
});
test("Printed units, line plans and paragraph seams share Unicode offsets and script ownership",()=>{
  const expected=["𠀋相保持稳定。","频率为25 GHz。","比较X<sub>2</sub>，见图12。"];
  const {engine,fits,group}=measured(expected.map(s=>T.length(s)));
  let plan;
  engine.measureParagraph=(b,text,size,leading)=>{
    const units=B.units(text,b.leadStyle).map(u=>({...u,width:[...u.text].length*size}));
    const meter={...B.frame(b,size,leading),units,advance:T.length(text)*size};
    plan=units;
    return {...meter,...(B.optimize(meter)||{ends:null,cost:Infinity})};
  };
  const text=expected.join(""),parts=F.distribute(group,text,fits,engine);
  assert.ok(plan.some(u=>u.kind==="atom"));
  assert.equal(plan.at(-1).end,T.plain(text).length);
  assert.ok(plan.at(-1).end>T.length(text));
  assert.deepEqual([...parts],expected);
  assert.equal(group.capacity.strategy,"sentence");
  const check=P.verify(group,text,parts,fits,engine);
  assert.equal(check.ok,true);assert.equal(check.sharedSize,10);
  assert.equal(check.joins[0].at,T.length(expected[0]));
});
test("An infeasible sentence can use a measured clause break",()=>{
  const {engine,fits,group}=measured([4,4]);
  const result="甲乙丙，丁戊己。";
  const pieces=F.distribute(group,result,fits,engine);
  assert.deepEqual([...pieces],["甲乙丙，","丁戊己。"]);
  assert.equal(group.capacity.strategy,"phrase");
  assert.equal(P.verify(group,result,pieces,fits,engine).ok,true);
});
test("A rejected middle frame leaves no shared size, even if the two outer ones fit",()=>{
  const {engine,fits,group}=measured([6,6,6]);
  const pieces=["甲乙。","丙丁。","戊己。"],result=pieces.join("");
  engine.place=b=>b===group.parts[1].block?null:"font-size:10pt";
  const check=P.verify(group,result,pieces,fits,engine);
  assert.equal(check.sharedSize,null);
  assert.ok(group.parts.every(p=>!p.block.flowSize));
  const fit=(b,s)=>b!==group.parts[1].block && fits(b,s);
  const rejected=P.verify(group,result,pieces,fit,engine);
  assert.equal(rejected.ok,false);
  assert.ok(rejected.joins.every(j=>!j.fit));
});
test("A broken measurement or a partial response cannot lose any of the translated text",()=>{
  for(const method of [()=>null,()=>{throw new Error("no display");},()=>({units:[{start:1,end:5,width:5}],advance:5})]){
    const {engine,fits,group}=measured([5,5]);
    engine.measureParagraph=method;
    const result="甲乙丙。丁戊己。";
    const pieces=F.distribute(group,result,fits,engine);
    assert.equal(pieces.join(""),result);
    assert.equal(P.verify(group,result,pieces.slice(0,-1),fits,engine).intact,false);
  }
});
test("A changed script is detected even when plain text and source length still match",()=>{
  const {group,fits}=measured([20,20]);
  assert.equal(P.verify(group,"α<sub>2</sub>。式。",["α<sup>2</sup>。","式。"],fits).intact,false);
  assert.equal(P.verify(group,"α<sub>2</sub>。式。",["α<sub>2</sub>。","式。"],fits).intact,true);
});
test("Reference digits, combining marks, units and formulae cannot be cut across a page",()=>{
  for(const [left,right]of [["结果参见图","12。"],["数据[14","–17]可靠。"],["晶体1","\u0305的衍射峰。"],
    ["频率为5"," GHz。"],["产物Si<sub>2</sub>","O<sub>3</sub>。"]]){
    const {group,fits}=measured([24,24]);
    const check=P.verify(group,left+right,[left,right],fits);
    assert.equal(check.joins[0].safe,false,[left,right].join("|"));
  }
});
test("Two simultaneous documents own separate promises and retain their own script checks",async()=>{
  const jobs=["甲乙。丙丁。","戊己。庚辛。"].map(async s=>{
    const {fits,engine,group}=measured([3,3]),[a,b]=group.parts;
    const graph=P.graph([[a],[b]]);graph.propose("pages")(a,b,"page");
    const flow=resolve(graph),job={check(){}};
    const fn=F.translator(flow,async texts=>texts.map(()=>s),fits,null,
      ()=>["bad","cut"],engine);
    const out=await Promise.all([fn(1,job),fn(0,job)]);
    assert.equal(out[1][0]+out[0][0],s);
    assert.equal(flow.groups[0].distribution.ok,true);
    return flow.groups[0];
  });
  const [a,b]=await Promise.all(jobs);assert.notEqual(a,b);
});

async function placement(widths,result,options={}){
  const {engine,group}=measured(widths);
  const calls=[],normal=[];
  if(options.citation){
    const tail=fragment("[4]",0,widths.length,{citationTail:{from:0,index:0},size:8,room:1});
    group.parts.push(tail);group.text+=" [4]";
  }
  const owned=group.parts.map((p,i)=>{p.group=group;p.part=i;return i?[]:[group];});
  const fragments=group.parts.map(p=>[p]),flow={groups:[group],fragments,owned};
  const fits=(b,s,emergency=false)=>{
    (emergency?calls:normal).push({block:b,value:s});
    if(b.citationTail)throw new Error("A preserved source citation is not a translation frame");
    if(emergency && options.ratio!==undefined)return options.ratio;
    const ratio=Math.min(1,b.room/T.length(s));
    return ratio>=(emergency ? .68:.86) && ratio;
  };
  if(!options.off)fits.supportsEmergency=true;
  engine.place=(b,t,o)=>T.length(t)*o.size<=b.room*b.size+.01?"font-size:"+o.size+"pt":null;
  if(options.setup)options.setup(group);
  let verified=0,printed=0;
  const fn=F.translator(flow,async entries=>entries.map(()=>result),fits,()=>{printed++;},
    (g,t,parts)=>{
      verified++;
      return options.citation?[...parts.slice(0,-1),"[4]"]:parts;
    },engine);
  const replies=await Promise.all(fragments.map((_,i)=>fn(i,{check(){}})));
  assert.equal(verified,1);assert.equal(printed,1);
  return {group,normal,calls,pieces:replies.flat(),report:group.distribution};
}
test("The second font tier replans the entire paragraph and shares the verified scale",async()=>{
  const result="甲乙丙。丁戊己。庚辛壬。";
  const {report,group,calls,pieces}=await placement([3,3,3],result);
  assert.ok(report.ok && report.emergency);
  assert.equal(report.sharedSize,7.5);
  assert.equal(report.joins.length,2);
  assert.ok(report.joins.every(j=>j.safe && j.fit));
  assert.ok(group.parts.every(p=>p.block.flowSize===7.5));
  assert.deepEqual(pieces,["甲乙丙。","丁戊己。","庚辛壬。"]);
  assert.equal(new Set(calls.map(o=>o.block)).size,3);
});
test("A retained citation is neither translated twice nor dropped in the emergency tier",async()=>{
  const result="甲乙丙。丁戊己。";
  const {report,pieces,calls}=await placement([3,3],result,{citation:true});
  assert.ok(report.ok && report.emergency && report.retainedCitation);
  assert.equal(report.boxes.at(-1).retained,true);
  assert.equal(pieces.at(-1),"[4]");
  assert.equal(pieces.slice(0,-1).join(""),result);
  assert.ok(calls.every(c=>!c.block.citationTail));
});
test("A failed emergency measurement leaves the original safe cut and citation untouched",async()=>{
  const result="甲乙丙。丁戊己。",o={citation:true};
  const normal=await placement([3,3],result,{...o,off:true});
  for(const ratio of [false,.67,0,NaN,Infinity,true]){
    const {report,pieces,calls,group}=await placement([3,3],result,{...o,ratio});
    assert.ok(calls.length);
    assert.ok(!report.ok && !report.emergency && report.retainedCitation);
    assert.deepEqual(pieces,normal.pieces);
    assert.equal(pieces.at(-1),"[4]");
    assert.ok(group.parts.every(p=>!p.block.flowSize));
  }
});
test("A good initial placement, a single frame and a non-opted-in engine never use the second tier",async()=>{
  const s="甲乙丙。丁戊己。";
  for(const [widths,options]of [[[4,4],{}],[[3],{}],[[3,3],{off:true}],
    [[3,3],{setup:g=>{g.parts[0].block.tableCell=true;}}]]){
    const {report,calls,pieces}=await placement(widths,s,options);
    assert.equal(calls.length,0);
    assert.equal(report.emergency,undefined);
    assert.equal(pieces.join(""),s);
  }
});
test("The emergency tier cannot lower a short frame below the absolute font floor",async()=>{
  const {report,pieces}=await placement([3,3],"甲乙丙。丁戊己。",{
    ratio:.7,setup:g=>g.parts.forEach(p=>{p.block.size=7;})});
  assert.equal(report.ok,false);
  assert.equal(report.emergency,undefined);
  assert.equal(pieces.join(""),"甲乙丙。丁戊己。");
});
test("A scientific atom remains intact if the two-tier search has no safe cut",async()=>{
  const text="Fe<sub>2</sub>O<sub>3</sub>。";
  const {report,pieces}=await placement([2,2],text);
  assert.equal(report.emergency,undefined);
  assert.equal(pieces.join(""),text);
  assert.ok(report.joins.every(j=>j.safe));
});

test("An independent raised-key byline protects only its matching address rows",()=>{
  const byline={...row("A. North<sup>a</sup>, B. South<sup>b</sup>",30,60),identifier:true};
  const a=row("<sup>a</sup> Xyz, Example Institute, 10101",30,74,180,7);
  const b=row("<sup>b</sup> Abc, Example University, 20202",30,82,180,7);
  const text=row("This is the abstract.",30,92);
  R.affiliationLabels([byline,a,b,text],720,new Set());
  assert.ok(a.identifier && b.identifier && !text.identifier);
  for(const other of [{...b,text:"<sup>c</sup> Abc, Example Institute, 20202"},
      {...b,text:"<sup>b</sup> Student, received a degree, 20202"},{...b,rect:[30,200,210,207]}]){
    const first={...a,identifier:false};
    R.affiliationLabels([byline,first,other],720,new Set());
    assert.equal(first.identifier,false);
  }
});

test("A symbol table retains symbol keys while definitions remain translatable and grouped",()=>{
  const title=row("Nomenclature",40,60),note=row("Quantities are expressed in SI units.",40,75);
  const syms=Array.from({length:7},(_,i)=>row(String.fromCharCode(97+i),40,100+i*12,20));
  const defs=Array.from({length:7},(_,i)=>row("Physical symbol description",84,100+i*12,160));
  const content=syms.flatMap((s,i)=>[s,defs[i]]);
  const body=row("The material is stable.",40,220);
  const lines=[title,note,...content,body],cells=new Set(),regions=[{role:"reference",score:.77,rect:[36,58,253,190]}];
  R.symbolTable(lines,regions,cells,new Set());
  assert.equal(cells.size,7);assert.ok(syms.every(l=>cells.has(l) && l.nomenclature));
  assert.ok(defs.every(l=>!cells.has(l) && l.nomenclatureDef && l.nomenclatureGroup>0));
  assert.equal(new Set(defs.map(l=>l.nomenclatureGroup)).size,7);
  assert.ok(!cells.has(title) && !cells.has(note) && !cells.has(body));
  assert.ok(!title.nomenclatureDef && !note.nomenclatureDef && !body.nomenclatureDef);
  const unrelated=new Set();
  R.symbolTable([{...title,text:"Introduction"},...content],regions,unrelated,new Set());
  assert.equal(unrelated.size,0);
});

test("A symbol table splits merged symbol and definition lines with NFKC ligatures",()=>{
  const title=row("Nomenclature",40,60);
  const mkRow=(text,x,y,step=5)=>{
    const chars=Array.from(text.replace(/<\/?su[bp]>/g,"").replace(/\s+/g,""));
    return {...row(text,x,y,chars.length*step,8),
      glyphBoxes:chars.map((c,i)=>[c,x+i*step,y,x+(i+1)*step,y+8])};
  };
  const merged={
    text:"D<sub>Mn</sub> Diffusion coef\ufb01cient (m<sup>2</sup>)",
    rect:[40,100,260,108],size:8,paragraphEnd:false,equation:false,bold:false,italic:false,identifier:false,
    bitmapRects:[[35,100,39,107]],
    glyphBoxes:[
      ["D",40,100,46,108],["M",46,102,52,108],["n",52,102,57,108],
      ["D",84,100,90,108],["i",90,100,93,108],["f",93,100,96,108],["f",96,100,99,108],["u",99,100,104,108],["s",104,100,108,108],["i",108,100,111,108],["o",111,100,116,108],["n",116,100,121,108],
      ["c",125,100,130,108],["o",130,100,135,108],["e",135,100,140,108],["f",140,100,143,108],["\ufb01",143,100,149,108],["c",149,100,154,108],["i",154,100,157,108],["e",157,100,162,108],["n",162,100,167,108],["t",167,100,170,108],
      ["(",174,100,177,108],["m",177,100,183,108],["2",183,99,187,104],[")",187,100,190,108]
    ]
  };
  const rest=Array.from({length:6},(_,i)=>[mkRow(String.fromCharCode(97+i),40,112+i*12),
    mkRow("Physical symbol description",84,112+i*12)]).flat();
  const wrap=mkRow("(mol)",84,184);
  const vecOnly=mkRow("Contact angle value",84,196);
  const lines=[title,merged,...rest,wrap,vecOnly],cells=new Set();
  R.symbolTable(lines,[{role:"reference",score:.77,rect:[36,58,270,210]}],cells,new Set());
  const splitSym=lines.find(l=>l.nomenclature && l.text==="D<sub>Mn</sub>");
  const splitDef=lines.find(l=>l.nomenclatureDef && l.text.startsWith("Diffusion"));
  assert.ok(splitSym && cells.has(splitSym));
  assert.ok(splitDef && !cells.has(splitDef));
  assert.equal(splitSym.bitmapRects.length,1);
  assert.equal(splitDef.bitmapRects.length,0);
  assert.equal(wrap.nomenclatureGroup,rest.at(-1).nomenclatureGroup);
  assert.notEqual(vecOnly.nomenclatureGroup,wrap.nomenclatureGroup);
});

function nativeSymbols(){
  const title={...row("Notation",40,60,70),printBold:true};
  const note=row("Definitions are listed here.",40,75);
  const body=row("The material is stable.",40,210);
  const rows=(x,y)=>Array.from({length:7},(_,j)=>[row(String.fromCharCode(97+j),x,y+12*j,14),
    row("Quantity and unit",x+44,y+12*j,146)]).flat();
  const lines=[title,note,...rows(40,96),...rows(290,79),body];
  const marks=[["?",30,50,530,50.35],["?",30,196,530,196.35]];
  return {title,note,body,lines,marks};
}
test("A printed two-column glossary keeps its physical boundary without a model",()=>{
  const {title,note,body,lines,marks}=nativeSymbols();
  const test=(rules)=>{
    const cells=new Set();
    R.symbolTable(lines,[],cells,new Set(),rules);
    assert.equal(cells.size,14);
    const defs=lines.filter(l=>l.nomenclatureDef);
    assert.equal(defs.length,14);
    assert.ok(defs.every(l=>!cells.has(l) && l.nomenclatureGroup>0));
    assert.ok(!cells.has(body) && !cells.has(title) && !cells.has(note));
  };
  test(marks);test(undefined);
  assert.equal(Object.keys(title).includes("glossaryFrames"),false);
});
for(const [why,change]of Object.entries({
  "no ending border":o=>o.marks.pop(),
  "a shorter second border":o=>o.marks[1][3]-=90,
  "an unmarked word":o=>o.title.printBold=false,
  "a paragraph across the gutter":o=>o.lines.push(row("A long paragraph spans the page.",40,97,430)),
  "plain prose along the key margin":o=>o.lines.push(row("The exact quantity is here.",40,181,150)),
  "a nonmatching second column":o=>o.lines.slice(16,29).forEach(l=>l.text="Extended description"),
  "a lower rule too far away":o=>{o.marks[1][2]+=105;o.marks[1][4]+=105;}
}))test("A native glossary must not swallow prose with "+why,()=>{
  const o=nativeSymbols(),cells=new Set();change(o);
  R.symbolTable(o.lines,[],cells,new Set(),o.marks);
  assert.equal(cells.size,0);
  assert.equal(o.title.glossaryFrames,undefined);
});

test("Right aligned equation numbers cannot borrow years or initials from the next column",()=>{
  const sample=[];
  for(let i=1;i<=5;i++){
    const y=80+40*i;
    sample.push({...row("x = b + k",38,y,90),equation:true},row("("+i+")",250,y,14),
      row("At 400 °C. The sample remained stable in 2020.",298,y,214));
  }
  assert.equal(L.referenceLines(sample,540,720).kept.size,0);
  const genuine=[row("References",30,65)];
  for(let i=1;i<=5;i++)genuine.push(row("("+i+")",30,80+i*14,16),
    row("A. Example, Macroscopic shapes, 2020.",52,80+i*14,200));
  assert.ok(L.referenceLines(genuine,540,720).kept.size>=8);
});

const slot=(c,x,r,y=108,size=10,face=0)=>[c,x,y,r,size,face,c.charCodeAt(0),1,"",""];
const faces=["ABCDEF+ExampleMath","FEDCBA+ExampleMath"];
function nativeRun(){
  return {
    glyphs:["N","m","m"].map((c,i)=>({c,x:[35,36.6,40][i],r:[36.6,40,43.2][i],name:"ExampleMath",y:108,em:6})),
    ink:{faces:[...faces],print:[slot("N",35,39,108,6),slot("m",39,42,108,6),slot("O",42,46,108,6)]}
  };
}
test("A separately encoded small run is aligned as one object, not three nearest-neighbour guesses",()=>{
  const {glyphs,ink}=nativeRun();
  const result=R.printedRuns(glyphs,ink);
  assert.equal(result.length,3);
  assert.equal(result.map(p=>p[1][0]).join(""),"NmO");
  assert.equal(glyphs.map(v=>v.c).join(""),"Nmm");
});
for(const [name,change]of Object.entries({
  "same subset":q=>q.ink.faces[1]=q.ink.faces[0],
  "unverified character code":q=>q.ink.print[2][6]=38,
  "different baseline":q=>q.glyphs[1].y+=1,
  "too many glyphs":q=>q.glyphs.push({...q.glyphs[0]}),
  "missing symbol":q=>q.ink.print.pop(),
  "nonstandard transform":q=>q.ink.print[0][7]=.4,
  "conflicting faces":q=>q.ink.print.push(...q.ink.print.map(v=>{const k=[...v];k[5]=1;return k;}))
}))test("No advance correction with "+name,()=>{
  const q=nativeRun();change(q);
  assert.equal(R.printedRuns(q.glyphs,q.ink).length,0);
});

test("An offset relation requires an independently printed left anchor",()=>{
  for(const keep of [true,false]){
    const l={...row(")5",28,101.3,14),glyphBoxes:[[")",28,101.2,32,111],["5",32.4,101.3,37,111.3]]};
    const ink={faces,print:[slot("=",35.3,42.3)]};
    if(keep)ink.print.push(slot(")",28,32));
    assert.equal(R.reconcileSlots([l],ink),Number(keep));
    assert.equal(l.text,keep?")=":")5");
  }
});

function bearingRun(){
  const print=Array.from({length:34},(_,i)=>slot("o",36+5*i,41+5*i,85,8,2));
  print.push([...slot("P",135,141,112,9,0),0,[135.7,105,142,114]]);
  const glyphs=print.map(([c,x,y,r,em])=>({c,x,y,r,em,name:"Ordinary"}));
  glyphs.at(-1).c="K";
  return {glyphs,ink:{print,faces:["ABCDEF+Example-Italic","ZZZZZZ+Example-Italic","EDCBAA+Ordinary"]}};
}
test("A visible italic glyph with only the left bearing clipped retains its printed character",()=>{
  const {glyphs,ink}=bearingRun();
  const out=R.printedRuns(glyphs,ink);
  assert.equal(out.length,1);assert.equal(out[0][1][0],"P");
  assert.equal(glyphs.at(-1).c,"K");
});
for(const [why,change]of Object.entries({
  "a clipped right edge":o=>o.ink.print.at(-1)[11][2]=137,
  "a cropped baseline":o=>o.ink.print.at(-1)[11][3]=108,
  "synthetic slant":o=>o.ink.print.at(-1)[10]=.3,
  "a partly masked symbol":o=>o.ink.print.at(-1)[11][0]=138,
  "a shifted origin":o=>o.glyphs.at(-1).x+=.2,
  "an incomplete native stream":o=>o.glyphs.shift(),
  "a different slot code":o=>o.ink.print.at(-1)[6]=65
}))test("Discard the italic-bearing candidate for "+why,()=>{
  const o=bearingRun();change(o);
  assert.equal(R.printedRuns(o.glyphs,o.ink).length,0);
});
test("Separators confirm reordered drawing runs but cannot introduce a new punctuation mark",()=>{
  const q=bearingRun();q.ink.print.pop();q.glyphs.pop();
  q.ink.print.push(slot("B",135,141,112,9),slot("B",157,163,112,9),slot(";",149,152,112,9));
  for(const [c,x]of [["K",135],[";",149],["K",159]])q.glyphs.push({c,x,r:x+4,y:112,em:9,name:"Ordinary"});
  assert.equal(R.printedRuns(q.glyphs,q.ink).map(pair=>pair[1][0]).join(""),"B;B");
  q.glyphs.at(-2).c=",";
  assert.equal(R.printedRuns(q.glyphs,q.ink).length,0);
});
test("A duplicate origin or private alias vetoes slot substitution",()=>{
  for(const records of [[slot("=",50,57),slot("x",50,55)],[slot("=",50,57)]]){
    if(records.length===1)records[0][8]="?";
    const l={...row("5",50,101.3,6),glyphBoxes:[["5",50,101.3,56,111.3]]};
    assert.equal(R.reconcileSlots([l],{faces,print:records}),0);
    assert.equal(l.text,"5");
  }
});

test("A temperature sign belongs to the small indexed unit only with matching neighbouring digits",()=>{
  const second={...row("t<sub>30</sub> <sub>C</sub>, calculated after heating.",45,100,160),
    glyphBoxes:[["t",45,100,48,108],["3",48,103,51,109],["0",51,103,54,109],["C",56,103,59,109]]};
  const sign={...row("°",54,103,3,6),glyphBoxes:[["°",54,103,56,109]]};
  assert.equal(R.framedRows([sign,second],{},540)[0].text,"t<sub>30 °C</sub>, calculated after heating.");
  assert.equal(R.framedRows([{...sign,glyphBoxes:[["°",60,103,63,109]]},second],{},540).length,2);
  assert.equal(R.framedRows([second],{},540)[0].text,second.text);
});
test("A printed frame assigns a stack to one number without swallowing a nearby sentence",()=>{
  const a={...row("x = y",40,100,34),glyphBoxes:[["x",40,100,46,110],["=",54,100,60,110],["y",65,100,73,110]]};
  const small={...row("top",47,99,6,6),glyphBoxes:[["t",47,99,49,105],["o",49,99,51,105],["p",51,99,53,105]]};
  const tag=row("(2)",250,105,12),next=row("The experiment continued.",40,116,194);
  const v=R.framedRows([a,small,tag,next],{frames:[[40,98,75,112]]},540);
  assert.equal(v.length,4);
  assert.ok(v.slice(0,-1).every(l=>l.frameEquation && l.equation));
  assert.equal(next.equation,false);
});
test("An unrelated form with ordinary prose and a nearby numeric marker is not an equation",()=>{
  const body={...row("The signal is equal to x = y.",40,100,120),
    glyphBoxes:[["T",40,101,47,110],["=",98,100,106,110]]};
  const lines=R.framedRows([body,row("(6)",244,101,16)],{frames:[[40,97,164,110]]},540);
  assert.ok(lines.every(l=>!l.equation));
});
test("An equality and a delayed index share a baseline with the trailing sentence",()=>{
  const a={...row("k =1",30,100,33),glyphBoxes:[["k",30,100,35,108],["=",44,100,50,109],["1",58,100,63,108]]};
  const b={...row("<sub>AB</sub> . Prose.",35,100,64),glyphBoxes:[["A",35,104,38,110],["B",38,104,42,110],
    [".",64,100,66,110],...Array.from("Prose.",(v,i)=>[v,68+i*5,100,73+i*5,110])]};
  const ink={frames:[[30,99,63,110]]};
  const result=R.framedRows([a,b],ink,540);
  assert.equal(result.length,1);assert.equal(result[0].text,"k<sub>AB</sub> = 1. Prose.");
  const ambiguous={...b,glyphBoxes:b.glyphBoxes.map(g=>g[0]==="B"?["B",38,97,42,103]:g)};
  assert.equal(R.framedRows([a,ambiguous],ink,540).length,2);
});

const glyphSlot=(text,x,b,r,size,face=0)=>[text,x,b,r,size,face,text.charCodeAt(0),1,"",""];
function uncertainty(){
  const text="9.4<sub>2</sub><sup>F7</sup>";
  const line={...row(text,30,100,25),glyphBoxes:[
    ["9",30,100,35,110],[".",35,100,37,110],["4",37,100,42,110],["F",42,98,47,105],
    ["2",47,104,51,111],["7",47,98,51,105]]};
  const ink={faces:["Symbols"],print:[glyphSlot("+",42,103,47,7)],marks:[["−",42.3,107,46.5,107.4]]};
  return {line,ink};
}
test("Two signed measurement limits require both independent marks in a stack",()=>{
  const {line,ink}=uncertainty();
  R.framedRows([line],ink,540);
  assert.equal(line.text,"9.4<sub>−2</sub><sup>+7</sup>");
  assert.equal(line.glyphBoxes.map(v=>v[0]).join(""),"9.4−2+7");
  assert.equal(line.ruleRects.length,1);
  R.framedRows([line],ink,540);
  assert.equal(line.ruleRects.length,1);
});
for(const [why,change]of Object.entries({
  "a missing lower sign":o=>o.ink.marks=[],
  "a shifted stroke":o=>o.ink.marks[0][2]=106,
  "an unidentified stroke":o=>o.ink.marks[0][0]="?",
  "a mismatched printed slot":o=>o.ink.print[0][6]=35,
  "a duplicated slot":o=>o.ink.print.push(o.ink.print[0]),
  "a private alias":o=>o.ink.print[0][8]="+",
  "unaligned digits":o=>o.line.glyphBoxes[4][1]+=1.7,
  "an image-only region":o=>o.line.ocr=true,
  "an incomplete print stream":o=>o.ink.printOverflow=true
}))test("An asymmetric index is not reconstructed from "+why,()=>{
  const o=uncertainty(),original=o.line.text;
  change(o);
  R.framedRows([o.line],o.ink,540);
  assert.equal(o.line.text,original);
  assert.equal(o.line.ruleRects,undefined);
});

function strokePair(y=100,c="−",s="u"){
  const line={...row("r<sub>"+s+"</sub> <sub>max</sub>is fixed",30,y,65),
    glyphBoxes:[["r",30,y,34,y+10],[s,34,y+3,37,y+10],["m",42,y+3,46,y+10],
      ["a",46,y+3,49,y+10],["x",49,y+3,52,y+10],["i",55,y,58,y+10]]};
  return {line,ink:{marks:[[c,37.5,y+6,41.5,y+6.4]],print:[glyphSlot("i",55,y+7,58,10)]}};
}
test("The printed short rule is restored between two aligned indices and cleared once",()=>{
  const {line,ink}=strokePair();
  R.framedRows([line],ink,540);
  assert.equal(line.text,"r<sub>u−max</sub> is fixed");
  assert.equal(line.glyphBoxes[2][0],"−");
  assert.equal(line.ruleRects.length,1);
});
test("An unnamed short stroke needs a matching known index on this page",()=>{
  for(const s of ["u","v"]){
    const a=strokePair(100,"?",s),b=strokePair(140);
    R.framedRows([a.line,b.line],{marks:a.ink.marks.concat(b.ink.marks),print:a.ink.print.concat(b.ink.print)},540);
    assert.equal(a.line.text,s==="u"?"r<sub>u−max</sub> is fixed":"r<sub>v</sub> <sub>max</sub>is fixed");
    assert.equal(b.line.ruleRects.length,1);
  }
});
test("A broad rule, misaligned index or full-size glyph is not an index minus",()=>{
  for(const change of [o=>o.ink.marks[0][3]+=3,o=>o.line.glyphBoxes[2][2]-=2,
      o=>o.line.glyphBoxes[1][2]-=3,o=>o.ink.marks.push(o.ink.marks[0])]){
    const o=strokePair();
    change(o);
    R.framedRows([o.line],o.ink,540);
    assert.equal(o.line.text,"r<sub>u</sub> <sub>max</sub>is fixed");
  }
});

function italicFace(){
  const text="set ufor another";
  const line={...row(text,30,100,75),
    glyphBoxes:[["s",30,100,34,110],["e",34,100,38,110],["t",38,100,41,110],
      ["u",43,100,51,110],["f",50,100,54,110]]};
  const ink={faces:["Roman","Symbol-Italic"],
    print:[glyphSlot("t",38,107,41,10),glyphSlot("u",43,107,47,10,1),glyphSlot("f",50,107,54,10)]};
  return {line,ink};
}
test("An isolated italic letter uses the printed advances on both sides",()=>{
  const {line,ink}=italicFace();
  R.framedRows([line],ink,540);
  assert.equal(line.text,"set u for another");
});
for(const [why,change]of Object.entries({
  "regular font":o=>o.ink.print[1][5]=0,
  "missing first space":o=>o.ink.print[0][3]=42.8,
  "missing second space":o=>o.ink.print[1][3]=49.85,
  "different right face":o=>o.ink.print[2][5]=1,
  "misaligned baseline":o=>o.ink.print[1][2]=104,
  "letter disagreement":o=>o.line.glyphBoxes[3][0]="v",
  "missing print run":o=>o.ink.print.shift()
}))test("No word split for "+why,()=>{
  const o=italicFace();
  change(o);
  R.framedRows([o.line],o.ink,540);
  assert.equal(o.line.text,"set ufor another");
});

test("A displaced later stack does not veto an independently verified earlier contour",()=>{
  const text="load <sub>q</sub> J<sub>AB</sub><sup>°</sup>";
  const l={...row(text,30,100,65),glyphBoxes:[...Array.from("load",(c,i)=>[c,30+4*i,100,34+4*i,110]),
    ["q",55,104,58,110],["J",60,100,64,110],["A",64,104,67,110],["°",64,99,66,105],["B",67,104,70,110]]};
  const ink={marks:[["Δ",49,101,54,107]]};
  R.framedRows([l],ink,540);
  assert.equal(l.text,"load Δ<sub>q</sub> J<sub>AB</sub><sup>°</sup>");
  assert.equal(l.bitmapRects.length,1);
  const second={...l,text,glyphBoxes:l.glyphBoxes.filter(v=>v[0]!=="Δ")};
  second.glyphBoxes[1]=["b",34,100,38,110];
  R.framedRows([second],ink,540);
  assert.equal(second.text,text);
});
test("A delayed product is reassembled only with both script anchors and a matching contour",()=>{
  const left={...row("the term L T",30,100,71),glyphBoxes:[["L",80,100,85,110],["T",96,100,101,110]]};
  const right={...row("<sub>j</sub><sup>*</sup> of a series",85,100,91),
    glyphBoxes:[["j",85,104,88,111],["*",93,98,96,105],["o",106,100,110,110]]};
  const ink={frames:[[80,97,101,111]],marks:[["ζ",88,100,93,108]]};
  const restored=R.framedRows([left,right],ink,540);
  assert.equal(restored[0].text,"the term L<sub>j</sub>ζ<sup>*</sup>T of a series");
  assert.equal(restored[0].bitmapRects.length,1);
  const unsupported=R.framedRows([left,right],{...ink,marks:[]},540);
  assert.ok(unsupported.every(l=>!l.text.includes("ζ")));
});
test("A distant reaction number cannot convert a footnote in the previous column into a formula",()=>{
  const foot={...row("<sup>5</sup> Data are available.",30,560,140),
    glyphBoxes:[["5",30,557,33,564],["D",38,560,45,570]]};
  const reaction={...row("X + Y ↔ Z",320,563,88),glyphBoxes:[["X",320,563,327,573],["↔",355,563,365,573]]};
  const tag=row("(R-5)",494,563,26);
  R.framedRows([foot,reaction,tag],{frames:[[30,556,171,571],[320,560,409,575]]},540);
  assert.ok(reaction.frameEquation && tag.frameEquation);
  assert.equal(foot.equation,false);
});

// Artificial drawing order: the denominator's head is attached to the
// factor's index and the numerator's head is a separately drawn contour.
function tinyQuotient(){
  const prefix=Array.from("drawfrom",(c,i)=>[c,33+i*6,104,39+i*6,115]);
  const suffix=Array.from("yielddata",(c,i)=>[c,129+i*5,104,134+i*5,115]);
  const atoms=[["m",84,105,88,114],["n",88,108.5,90,115],["=",93,104,100,115],
    ["d",103,105,110,114],["q",110,108.5,112,115],["B",115.5,111.4,121.6,117.75],
    ["C",117.96,103.5,121.6,109.5],["u",121.6,103.5,124,109.5],["j",121.3,113,123.05,118.7]];
  const sizes=[10,7,10,10,7,7,6.3,6.3,6.3],ys=[111.8,113.5,111.8,111.8,113.5,116.3,108,108,117.3];
  const ink={frames:[[84,101.5,124,118.5]],
    print:atoms.map(([c,x,,r],i)=>glyphSlot(c,x,ys[i],r,sizes[i])),
    marks:[["frac",114,109.35,124,109.68],["η",114.4,102.4,118,107.1]]};
  const lines=[
    {...row("draw from m<sub>n</sub> = d<sub>qB</sub>",33,104,88.6),rect:[33,104,121.6,117.75],
      glyphBoxes:prefix.concat(atoms.slice(0,6))},
    {...row("Cu",117.96,103.5,6.04,6.3),glyphBoxes:atoms.slice(6,8)},
    {...row("<sub>j</sub> yield data",121.3,104,52.7),rect:[121.3,104,174,118.7],
      glyphBoxes:atoms.slice(8).concat(suffix)}];
  return {lines,ink};
}
test("An embedded fraction preserves every script, letter and physical erase rectangle",()=>{
  const {lines,ink}=tinyQuotient();
  const result=R.framedRows(lines,ink,540);
  assert.equal(result.length,1);
  const [restored]=result;
  const expression="m<sub>n</sub> = d<sub>q</sub>η<sub>Cu</sub>/B<sub>j</sub>";
  assert.equal(restored.text,"draw from "+expression+" yield data");
  assert.equal(restored.mathDocument.linear,expression);
  assert.equal(restored.mathDocument.root.children.at(-1).kind,"fraction");
  assert.equal(restored.mathDocument.root.unresolved,0);
  assert.equal(restored.glyphBoxes.map(g=>g[0]).join(""),"drawfrommn=dqηCu/Bjyielddata");
  assert.equal(JSON.stringify(restored.ruleRects),JSON.stringify([ink.marks[0].slice(1)]));
  assert.equal(JSON.stringify(restored.bitmapRects),JSON.stringify([ink.marks[1].slice(1)]));
  assert.equal(T.maskFormulas(restored.text).input,"draw from ⟦ZFM0⟧ yield data");
  assert.equal(restored.equation,false);
});
test("A selectable numerator can be recovered by the same operand model",()=>{
  const {lines,ink}=tinyQuotient();
  ink.marks.pop();
  ink.print.push(glyphSlot("P",114.4,106.8,118,7));
  lines[1].text="PCu";
  lines[1].glyphBoxes.unshift(["P",114.4,101.8,118,108.3]);
  lines[1].rect[0]=114.4;
  const [line]=R.framedRows(lines,ink,540);
  assert.match(line.text,/P<sub>Cu<\/sub>\/B<sub>j<\/sub>/);
  assert.equal(line.bitmapRects.length,0);
});
for(const [why,change]of Object.entries({
  "a missing contour":q=>q.ink.marks.pop(),
  "an unrecognised contour":q=>q.ink.marks[1][0]="?",
  "an unassigned extra contour":q=>q.ink.marks.push(["α",115,102,117,106]),
  "two fraction lines":q=>q.ink.marks.push(q.ink.marks[0]),
  "a truncated fraction line":q=>q.ink.marks[0][3]-=3,
  "a line on the denominator":q=>{q.ink.marks[0][2]+=5;q.ink.marks[0][4]+=5;},
  "a detached letter":q=>q.ink.print[3][1]+=.21,
  "an unknown printed slot":q=>q.ink.print.pop(),
  "two coincident letters":q=>q.ink.print.push(q.ink.print.at(-1)),
  "two matching cap heights":q=>q.ink.print[8][4]=7,
  "an uneven lowered index":q=>q.ink.print[7][2]-=1,
  "a separated bold text label":q=>q.lines[2].bold=true,
  "a mismatched operator position":q=>q.ink.print[2][2]-=3,
  "an incomplete print stream":q=>q.ink.printOverflow=true
}))test("Keep the framed source fraction after "+why,()=>{
  const q=tinyQuotient();
  change(q);
  const result=R.framedRows(q.lines,q.ink,540);
  assert.equal(result.length,3);
  assert.equal(result[0].text,"draw from");
  assert.equal(result[1].inlineKept,true);
  assert.equal(result[2].text,"yield data");
  assert.equal(result.some(l=>l.mathDocument || l.ruleRects?.length),false);
});
test("A table cell, rotated line or missing enclosing form cannot claim a fraction",()=>{
  for(const change of [q=>q.lines[1].tableCell=true,q=>q.lines[1].rotation=90,q=>q.ink.frames=[]]){
    const q=tinyQuotient();change(q);
    const result=R.framedRows(q.lines,q.ink,540);
    assert.equal(result.length,3);
    assert.ok(result.every((l,i)=>l===q.lines[i]));
  }
});

function nearbyRegions(){
  const a={...row("The observation ends here.",46,100,242),
    ai:{role:"paragraph",source:"vision",rect:[38,81,295,110],score:.93}};
  const b={...row("This is the next sentence.",30,112,258),
    ai:{role:"text",rect:[26,98,290,176],score:.87}};
  return [a,b];
}
test("The visual tile edge inside a full native paragraph cannot separate two printed sentences",()=>{
  const [a,b]=nearbyRegions();
  assert.equal(A.boundary(a,b),false);
  const blocks=L.groupsForPage([a,b],600,800,new Set(),[a.ai,b.ai]);
  assert.equal(blocks.length,1);
  assert.ok(blocks[0].text.includes("here. This"));
});
for(const [why,change]of Object.entries({
  "a heading":([a])=>a.ai.role="heading",
  "a left indent":([,b])=>b.rect[0]=68,
  "an actual paragraph end":([a])=>a.paragraphEnd=true,
  "a local tile without overlapping ownership":([,b])=>b.ai.rect[1]=111,
  "a short preceding line":([a])=>a.rect[2]-=36,
  "a typographic change":([a])=>a.bold=true
}))test("A vision proposal cannot override "+why,()=>{
  const pair=nearbyRegions();change(pair);
  assert.equal(A.boundary(...pair),true);
});
test("An isolated percent sign closes a parenthesized measurement, not the previous display",()=>{
  const a=row("This value is expressed (in wt.",30,100,222);
  const b={...row("%).",30,112,16),equation:true,mathExtOnly:true,paragraphEnd:true};
  const c=row("The following section begins.",46,124,185);
  const blocks=L.groupsForPage([a,b,c],540,760,new Set(),[]);
  assert.equal(b.equation,false);
  assert.equal(blocks[0].text,"This value is expressed (in wt. %).");
  assert.equal(blocks[1].text,c.text);
  for(const change of [(x,y)=>y.rect[0]+=9,(x,y)=>y.frameEquation=true,
      x=>x.text="The content is known.",x=>x.text="This value is expressed in wt.",
      x=>x.paragraphEnd=true]){
    const x={...a},y={...b,rect:[30,112,46,122],equation:true};
    change(x,y);
    R.resolveProse([x,y],new Set(),new Set(),[]);
    assert.equal(y.equation,true);
  }
});
test("A unit abbreviation before a percent is not a sentence-ending period at a tile boundary",()=>{
  const [a,b]=nearbyRegions();
  a.text="A fluid containing 12 vol.";
  b.text="% of a second phase was selected.";
  b.ai.rect[1]=111;
  const blocks=L.groupsForPage([a,b],540,760,new Set(),[a.ai,b.ai]);
  assert.equal(blocks.length,1);assert.match(blocks[0].text,/12 vol\. % of/);
});

function drawnPrime(){
  const line={...row("use q<sub>m</sub> below",30,100,85),glyphBoxes:[
    ...Array.from("use",(c,i)=>[c,30+i*5,100,35+i*5,110]),["q",47,100,52,110],
    ["m",55,104,59,111],["b",62,100,67,110]]};
  const ink={marks:[["′",52.6,99.75,54.5,102.7]],print:[
    glyphSlot("q",47,107,52,10),glyphSlot("m",55,108.6,59,7)]};
  return {line,ink};
}
test("The printed prime between a variable and its subscript survives extraction and masking",()=>{
  const {line,ink}=drawnPrime();
  R.framedRows([line],ink,540);
  assert.equal(line.text,"use q′<sub>m</sub> below");
  assert.equal(line.glyphBoxes[4][0],"′");assert.equal(line.bitmapRects.length,1);
  assert.equal(T.maskFormulas(line.text).input,"use ⟦ZFM0⟧ below");
  R.framedRows([line],ink,540);
  assert.equal(line.bitmapRects.length,1);
});

test("A private stop and a hyphen require the same face, CID, advance and extracted value",()=>{
  for(const [family,cid,raw,want] of [
    ["E-BZ",4272,"\u{1001b0}","."],["E-HZ",4246,"\u{1001b0}","."],
    ["E-BZ",4273,"Ｇ","-"],["E-HZ",4247,"Ｇ","-"],["E-BZ",2774,"\u{100170}","·"]
  ]){
    assert.equal(L.publisherMark(family,cid,1,raw),want);
    assert.equal(L.publisherMark(family,cid-1,1,raw),undefined);
    assert.equal(L.publisherMark(family,cid,1,"G"),undefined);
    assert.equal(L.publisherMark(family,cid,.7,raw),undefined);
    assert.equal(L.publisherMark("Body",cid,1,raw),undefined);
  }
});
test("Extension slots and family-specific tall delimiters are not control bytes",()=>{
  const face="ABCDEF+STIXMathExtensions-Regular";
  for(const [name,symbol] of [["/uni2016.x","‖"],["/parenleft.s1","("],["/parenright.s2",")"]]){
    assert.equal(L._test.extensionShape(face,name),symbol);
    assert.notEqual(L._test.extensionShape("Text",name),symbol);
  }
  for(const [family,name,symbol]of [["One","/H9004","Δ"],["One","/H9271","υ"],
    ["One","/H9268","σ"],["Three","/H20873","("],["Three","/H20874",")"]]){
    assert.equal(L._test.decodeGlyphName(name,"MathematicalPi-"+family),symbol);
    assert.notEqual(L._test.decodeGlyphName(name,"Text"),symbol);
  }
});
test("Only bounded, opaque, nearly black thin strokes supplement the ordinary rule path",()=>{
  const hit=(change={})=>{
    const {path=[0,0,0,1,10,0],matrix=[1,0,0,1,20,40],clip=[0,0,60,60],...extra}=change;
    return L._test.flippedRule(path,matrix,clip,
      {strokeColor:"#2c2e35",strokeAlpha:1,lineWidth:.2,...extra});
  };
  assert.deepEqual(Array.from(hit()),[20,40,30,.2]);
  for(const change of [{path:[0,0,0,1,10,0,0]},{path:[0,0,0,1,10,2]},
    {matrix:[1,0,0,-1,20,40]},{matrix:[1,.8,0,1,20,40]},{clip:[0,0,27,60]},
    {strokeAlpha:.4},{strokeColor:"#444481"},{strokeColor:"#000000"},{lineWidth:2}])
    assert.equal(hit(change),undefined);
});

// The advancing distances are proportional although the glyph rectangles
// are a full em wide. All word boundaries are physical gaps, no space cells.
function squareRun(s,family="E-BZ"){
  const out=[];
  let x=40;
  for(const c of s){
    if(c===" "){x+=3.25;continue;}
    const width=/[il]/.test(c)?3.1:/[frt]/.test(c)?3.7:/[mw]/.test(c)?7.9:
      /[A-Z]/.test(c)?7.3:/[.]/.test(c)?3.2:5.1;
    const cx=x+width/2;
    out.push({c,fontName:family,glyphWidth:1000,box:[cx-5,20,cx+5,30],size:10,baselineY:27});
    x+=width;
  }
  return out;
}
test("Centre advances recover missing spaces even across a sheared variable without moving any cells",()=>{
  for(const face of ["E-BZ","AnotherFace"]){
    const s="the sample was at a fixed rate before heating";
    const letters=squareRun(s,face),original=structuredClone(letters);
    assert.equal(L._test.lineText(letters).text,s);
    assert.deepEqual(letters,original);
  }
  const s="the initial q was measured twice";
  const letters=squareRun(s),g=letters.find(g=>g.c==="q");
  g.box[0]-=.82;g.box[2]+=.82;g.fontName="ABCDEF+E-BX";
  assert.equal(L._test.lineText(letters).text,s);
  g.glyphWidth=650;
  assert.equal(L._test.lineText(letters).text,s.replaceAll(" ",""));
});
test("An expanded Celsius cell cannot move a sentence boundary to the previous glyph",()=>{
  const letters=squareRun("the sample was hot X.Then it cooled");
  letters.find(g=>g.c==="X").c="°C";
  assert.match(L._test.lineText(letters).text,/°C\. Then it cooled/);
});
test("Folio, issue marker and title corroborate one another, but none alone protects prose",()=>{
  const parts=()=>[row("Issue3",12,12,29,8),row("New Methods for the Processing of Models",96,13,214,8),
    row("212",448,12,20,8)];
  const three=parts();L.markPublicationIdentifiers(three,760);
  assert.ok(three.every(l=>l.identifier));
  for(const edit of [xs=>xs.pop(),xs=>xs[0].text="Issue note",xs=>xs[1].text="A sentence ends here.",
     xs=>xs[2].rect=[440,48,470,56],xs=>xs[2].text="page"]){
    const xs=parts();edit(xs);L.markPublicationIdentifiers(xs,760);
    assert.equal(xs[1].identifier,false);
  }
  const imprint=row("JOURNAL OF SAMPLE RESEARCH. 2001,12 (13):144-177",68,104,322,8);
  const sentence=row("JOURNAL OF SAMPLE RESEARCH. A short introduction",68,104,322,8);
  L.markPublicationIdentifiers([imprint],760);L.markPublicationIdentifiers([sentence],760);
  assert.equal(imprint.identifier,true);assert.equal(sentence.identifier,false);
});
test("A one-letter line-end hyphen needs the complete adjacent words on the next line",()=>{
  const a="The sample was held during a-";
  const b="dditional testing as a control for additional testing conditions.";
  const read=t=>L.groupsForPage([row(a,30,100,252),row(t,30,112,253)],590,760,new Set(),[])[0].text;
  assert.match(read(b),/during additional testing/);
  assert.match(read(b.replace("additional testing","additional plotting")),/during a-dditional testing/);
});
function pairedAddresses(){
  return [
    row("Avery Vega,<sup>1</sup> and River Parks<sup>2</sup>",130,126,245,12),
    row("<sup>1</sup>Advanced Ceramics, Example Company, Model Town 00000;",130,146,280,7),
    row("email: a@sample.invalid",130,155,115,7),
    row("<sup>2</sup>Department of Testing, Model University, Sample Town 00000;",130,166,290,7),
    row("email: b@sample.invalid",130,175,115,7)];
}
test("A publication byline and two numbered address/contact pairs preserve corporate affiliations",()=>{
  const rows=pairedAddresses();
  L.markPublicationIdentifiers(rows,760);
  assert.equal(rows[1].identifier,true);
  for(const edit of [xs=>xs[1].text=xs[1].text.replace(">1<",">3<"),xs=>xs.pop(),
    xs=>xs[3].text=xs[3].text.replace(">2<",">1<"),xs=>xs[2].rect[0]+=25,
    xs=>xs[2].text="A paragraph starts here.",xs=>xs[1].text="The experiment included these samples."]){
    const xs=pairedAddresses();edit(xs);
    for(const i of [0,2,4])if(xs[i])xs[i].identifier=true;
    L._test.contactPairs(xs,760,new Set());
    assert.equal(xs[1].identifier,false);
  }
});
test("Only a matching bibliographic panel is retained, never an intervening sentence",()=>{
  const terms=["Test. Rev. 2001. 2:44–49","First published online as a Paper on","January 1, 2001",
    "The Sample Review is online at","test.invalid","This article’s doi:","10.0000/example",
    "Copyright ©c 2001 by Test Press.","All rights reserved"];
  const run=xs=>{
    const lines=xs.map((s,i)=>row(s,48,320+i*11,151,7));
    L.markPublicationIdentifiers(lines,760);
    return lines;
  };
  assert.ok(run(terms).every(l=>l.identifier));
  for(const i of [0,1,2,3,4,5,6,7,8]){
    const xs=terms.slice();xs[i]="A control sample was present.";
    assert.equal(run(xs)[i].identifier,false);
  }
});
test("Marginal access notices stay in native type without swallowing a rotated caption",()=>{
  const stamp=["Test. Rev. 2001.2:44-49. Downloaded from test.invalid",
    "Access provided by Test Lab on 08/08/20. For personal use only."];
  for(const [side,y,want]of [[true,2,true],[true,220,false],[false,240,false]]){
    const xs=stamp.map((s,i)=>row(s,72,y+10*i,267,8));
    xs.push(row("Table 2 Changes in strength during testing",42,62,232,8));
    L.markPublicationIdentifiers(xs,600,side);
    assert.equal(xs[0].identifier,want);
    assert.equal(xs[1].identifier,want);
    assert.equal(xs[2].identifier,false);
  }
});
test("Square cell spacing leaves monospaced rows, mixed faces, OCR and address strings alone",()=>{
  const untouched=gs=>{
    const tags=gs.map(glyph=>({glyph,kind:""}));
    R.centeredEnglish(tags,10);
    assert.equal(tags.some(t=>t.spaceAfter),false);
  };
  const s="the sample was at a fixed rate before heating";
  untouched(squareRun(s,"Body").map((g,i)=>({...g,box:[10*i,20,10*i+10,30]})));
  untouched(squareRun(s,"Body").map((g,i)=>i===1?{...g,fontName:"Alt"}:g));
  untouched(squareRun(s).map(g=>({...g,ocr:true})));
  untouched(squareRun(s+" @invalid"));
  untouched(squareRun("small row","Body"));
  untouched(squareRun("see https://sample.invalid/ detail"));
});

function twoPartFraction(){
  const a={...row("the value -X",20,93,67),glyphBoxes:[
    ...Array.from("thevalue",(c,i)=>[c,22+i*5,100,27+i*5,109]),
    ["-",67,93,77,102],["X",76,93,87,102]]};
  a.rect[3]=109;
  const b={...row("Y , was tested",71,100,90),glyphBoxes:[
    ["Y",71,106,81,116],...[",w","astested"].join("").split("").map((c,i)=>[c,86+i*5,100,91+i*5,109])]};
  b.rect[3]=116;
  return {lines:[a,b],ink:{rules:[[67,102,85,.2]]}};
}
test("A full-size fraction between two halves of prose retains one quotient and consumes one rule",()=>{
  const {lines,ink}=twoPartFraction();
  R.inlineFractions(lines,ink);
  assert.equal(lines.length,1);
  assert.equal(lines[0].text,"the value −X/Y, was tested");
  assert.equal(lines[0].ruleRects.length,1);
  assert.equal(lines[0].inlineStack,true);
});
for(const [why,change]of Object.entries({
  "a missing stroke":x=>x.ink.rules.pop(),
  "a second possible stroke":x=>x.ink.rules.push([67,102.1,85,.2]),
  "an offset denominator":x=>x.lines[1].glyphBoxes[0][1]+=4,
  "mismatched text":x=>x.lines[1].glyphBoxes[0][0]="Z",
  "two unrelated prose baselines":x=>x.lines[1].glyphBoxes[1][2]+=7,
  "a display":x=>x.lines[0].equation=true,
  "an identifier":x=>x.lines[1].identifier=true,
  "a table":x=>x.lines[1].tableCell=true,
  "a scan":x=>x.lines[0].ocr=true
}))test("The rule and both text fragments survive "+why,()=>{
  const data=twoPartFraction();change(data);
  const before=structuredClone(data);
  R.inlineFractions(data.lines,data.ink);
  assert.deepEqual(data,before);
});
for(const [why,change]of Object.entries({
  "two possible contours":s=>s.ink.marks.push(s.ink.marks[0]),
  "a low apostrophe":s=>{s.ink.marks[0][2]+=4;s.ink.marks[0][4]+=4;},
  "an absent printed index":s=>s.ink.print.pop(),
  "an unverified outline":s=>s.ink.marks[0][0]="?",
  "a different printed anchor":s=>s.ink.print[0][0]="f",
  "an existing numbered equation":s=>s.line.frameEquation=true
}))test("No detached prime in prose from "+why,()=>{
  const s=drawnPrime();change(s);
  R.framedRows([s.line],s.ink,540);
  assert.equal(s.line.text,"use q<sub>m</sub> below");
  assert.equal(s.line.bitmapRects,undefined);
});
