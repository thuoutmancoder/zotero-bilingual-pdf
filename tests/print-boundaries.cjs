"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const ctx=vm.createContext({TextEncoder,URL});
for(const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","inline-math",
    "text","reading","recognition","layout","document-ai","verification"])
  vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),ctx);
const {PDFLayout:L,FulltextRecognition:R}=ctx;
const line=(text,x,y,width=200,size=10)=>({text,size,rect:[x,y,x+width,y+size*.9],
  equation:false,identifier:false,bold:false,italic:false,paragraphEnd:false});
const region={role:"text",score:.92,rect:[18,96,279,177]};
const scan=(text,x,y,w=250)=>({...line(text,x,y,w),conf:95,paraID:4,ai:region,scanBody:true,ocr:true,
  words:text.split(" ").map(text=>({text,conf:92}))});
const sample=()=>[scan("An unbroken paragraph is expected to give a useful",20,100),
  scan("at the end of a stable experiment in the chamber.",20,118)];
const recovered=()=>scan("record of the measured pressure and temperature",21,109,248);

test("a complete second reading restores an otherwise unaccounted scan line",()=>{
  const rows=sample();
  const holes=R.scanGaps(rows,[region],300,600);
  assert.equal(holes.length,1);
  const middle=R.scanGapLine(holes[0],[recovered()]);
  assert.equal(middle.paraID,rows[0].paraID);
  assert.equal(middle.rect[1],rows[0].rect[3]);
  assert.equal(middle.rect[3],rows[1].rect[1]);
  assert.ok(!rows[0].scanStop && !rows[1].scanStart);
  const text=L.groupsForPage(R.readingOrder([...rows,middle],300),300,600,new Set());
  assert.equal(text.length,1);
  assert.match(text[0].text,/useful record of the measured pressure and temperature at the end/);
});
test("unproven OCR readings leave the original gap outside both replacement boxes",()=>{
  for(const modify of [l=>[],l=>[l,l],l=>[{...l,conf:48}],l=>[{...l,equation:true}],
      l=>[{...l,text:"record of the value for x = 3"}],l=>[{...l,rect:[140,109,268,118]}],
      l=>[{...l,words:[{text:"guess",conf:31}]}]]){
    const rows=sample();
    const [gap]=R.scanGaps(rows,[region],300,600);
    assert.equal(R.scanGapLine(gap,modify(recovered())),undefined);
    const blocks=L.groupsForPage(R.readingOrder(rows,300),300,600,new Set());
    assert.equal(blocks.length,2);
    for(const b of blocks)assert.ok(R.safeScanBox(b,[]));
    assert.ok(blocks[0].box[3]<=109 && blocks[1].box[1]>=118);
  }
});
test("regular leading, new paragraphs, known formulas and other retained ink are never re-read",()=>{
  for(const extra of [{role:"formula"},{role:"table"},{role:"chart"},{role:"figure"}]){
    const rows=sample();
    assert.equal(R.scanGaps(rows,[{...extra,rect:[52,111,162,115]}],300,600).length,0);
    assert.ok(rows[0].scanStop && rows[1].scanStart);
  }
  assert.equal(R.scanGaps(sample(),[],300,600,[[23,110,257,115]]).length,0);
  for(const change of [{paraID:5},{conf:52},{equation:true},{keepInk:true},{ocr:false},
      {rect:[20,110,270,119]},{rect:[20,121,270,130]},{rect:[120,118,280,127]}]){
    const xs=sample();Object.assign(xs[1],change);
    assert.equal(R.scanGaps(xs,[],300,600).length,0);
  }
});
test("scan fragments cannot form one large replacement box across a pair of formulas",()=>{
  const equations=[{role:"formula",score:.86,rect:[112,121,155,130]},
    {role:"formula",score:.92,rect:[166,121,206,130]}];
  const parts=[scan("A long enough preceding line of text leading to the formula",20,109),
    scan("From the measurements,",20,121,90),scan("or",155,121,11),
    scan("we conclude",204,121,66),scan("that the results are quite accurate.",20,132,175)];
  const clean=R.scanRows(parts,equations,300,600);
  assert.ok(clean[1].noExpand && clean[2].keepInk && clean[3].noExpand);
  assert.equal(parts[3].rect[0],204);
  assert.ok(clean[3].rect[0]>206);
  const selected=R.readingOrder(R.available(clean,[]),300);
  const blocks=L.groupsForPage(selected,300,600,new Set());
  assert.ok(blocks.some(b=>b.text.startsWith("From the measurements")));
  for(const b of blocks)for(const f of equations)assert.equal(R.intersection(b.box,f.rect),0);
  const plain=R.scanRows(parts,[],300,600);
  assert.ok(!plain.some(r=>r.keepInk || r.noExpand));
});
test("a left-edge sentence ending can join a same-line continuation but not a detached label",()=>{
  const prior=scan("The model agrees well with the equivalent conservation",20,100);
  const word=scan("law.",20,110,20),rest=scan("Hence the model can be applied to many samples.",38,110,230);
  for(const r of [prior,word,rest])delete r.scanBody;
  const result=R.mergeScanPrefixes([prior,rest,word]);
  assert.equal(result.length,2);
  assert.equal(result[1].text,"law. "+rest.text);
  assert.equal(result[1].rect[0],20);
  assert.equal(R.mergeScanPrefixes([rest,word]).length,2);
  assert.equal(R.mergeScanPrefixes([prior,rest,{...word,paraID:8}]).length,3);
  assert.equal(R.mergeScanPrefixes([{...prior,text:prior.text+"."},rest,word]).length,3);
});

test("math Pi names are decoded by the exact font and glyph, independent of the subset slot",()=>{
  const decode=L._test.decodeGlyphName;
  for(const [suffix,op]of [["9261","λ"],["9263","ν"],["9268","σ"],["9271","υ"],["9004","Δ"],["11021","<"]]){
    assert.equal(decode("/H"+suffix,"ABCDEF+MathematicalPi-One"),op);
    assert.equal(decode("/H"+suffix,"OtherFace"),undefined);
  }
  const chars=[{fontSize:7,rect:[17,12,19,18],c:"t",baseline:14}];
  const op={em:10,operator:"σ",fontName:"MathematicalPi-One",start:[11,16],end:[17,16]};
  L._test.insertPrintedRuns(chars,[op]);
  assert.equal(chars.map(g=>g.c).join(""),"σt");
  L._test.insertPrintedRuns(chars,[op]);
  assert.equal(chars.map(g=>g.c).join(""),"σt");
});
test("a left masthead requires a right-aligned DOI and copyright stack",()=>{
  const heading=()=>line("Journal",34,52,64,19);
  const doi=()=>line("DOI: 10.1234/example",405,42,108,7);
  const copy=()=>line("© 2012 The Materials Society",365,52,148,7);
  const main=line("Mechanical testing of a thermal barrier",60,87,460,14);
  const mast=heading();
  L.markPublicationIdentifiers([mast,doi(),copy(),main],750);
  assert.ok(mast.identifier && !main.identifier);
  for(const rows of [[heading(),doi()],[heading(),copy()],[{...heading(),size:10},doi(),copy()],
     [line("Journal",35,470),doi(),copy()],[line("Journal clubs",34,52,90,19),doi(),copy()]]){
    L.markPublicationIdentifiers(rows,750);assert.equal(rows[0].identifier,false);
  }
});
test("a cover bibliography keeps original links while the article title stays translatable",()=>{
  const title=line("Thermal conductivity of synthetic aggregates",36,134,300,16);
  const navigation=[line("To cite this article: A Researcher 2009",32,170,265,8),
    line("View the article online for updates.",32,216,243,8),
    line("This content was downloaded from IP address 192.0.2.7",90,760,330,8)];
  const links=[line("Related content",410,119,107,11),line("A related article",427,144,108,8),
    line("Recent citations",410,181,110,11),line("A previous paper",427,202,119,8)];
  const far=line("A separate paragraph in this column.",425,561,138,9);
  L.markPublicationIdentifiers([title,...links,...navigation,far],800);
  assert.ok(links.every(r=>r.identifier));
  assert.ok(!title.identifier && !far.identifier);
  const ordinary=links.map(r=>({...r,identifier:false}));
  L.markPublicationIdentifiers(ordinary,800);
  assert.ok(!ordinary.some(r=>r.identifier));
});

function splitPower(){
  const run=(s,x,y=95,w=4,h=10)=>[...s].map((c,i)=>[c,x+w*i,y,x+w*(i+1),y+h]);
  const row=(text,boxes,size=10)=>({...line(text,boxes[0][1],Math.min(...boxes.map(g=>g[2])),
      boxes.at(-1)[3]-boxes[0][1],size),glyphBoxes:boxes});
  const rows=[row("We obtain x = j( <sup>5</sup>",[...run("Weobtainx=j(",52),...run("5",102,93,4,7)]),
    {...row("<sub>2γ</sub>)",[...run("2γ",100,100,4,7),...run(")",108)]),equation:true},
    row("2",run("2",112,90,3,4),5),
    row("<sup>5</sup>. The result",[...run("5",112,95,3,4),...run(".Theresult",116)])];
  const ink={marks:[["frac",100,99.8,108,100.2],["bar",112,94.2,115,94.5]]};
  return {rows,ink};
}
test("an inline fraction with a fractional exponent requires two physical rules",()=>{
  const {rows,ink}=splitPower();
  const slots=rows.flatMap(r=>r.glyphBoxes);
  ctx.FulltextReading.inlineFractions(rows,ink);
  assert.equal(rows.length,1);
  const [merged]=rows;
  assert.equal(merged.text,"We obtain x = j(5/(2γ))<sup>2/5</sup>. The result");
  assert.equal(merged.equation,false);
  assert.deepEqual(Array.from(merged.glyphBoxes),slots);
  assert.equal(ctx.FulltextMathDocument.emit(merged.mathDocument.root),"x=j(\\frac{5}{2γ})^{\\frac{2}{5}}");
  const {input}=ctx.FulltextText.maskFormulas(merged.text);
  assert.equal(input,"We obtain ⟦ZFM0⟧. The result");
  ctx.FulltextReading.inlineFractions(rows,ink,true);
  assert.deepEqual(Array.from(merged.ruleRects),ink.marks.map(v=>v.slice(1)));
});
test("uncertain or protected exponent rows remain independent and retain all ink",()=>{
  for(const change of [
    (r,i)=>i.marks.shift(),(r,i)=>i.marks.pop(),(r,i)=>i.marks.push(i.marks[0]),
    (r,i)=>i.marks[1][1]+=4,(r,i)=>i.marks[0][2]-=3,
    r=>r[2].glyphBoxes[0][0]="9",r=>r[1].glyphBoxes[0][2]+=8,r=>r[3].glyphBoxes[1][4]-=6,
    r=>r[1].tableCell=true,r=>r[0].identifier=true,r=>r[2].ocr=true,r=>r[3].equation=true,
    r=>r[3].text="<sup>5</sup>",r=>r[1].text="<sub>2γ</sub>",
    (r,i)=>i.overflow=true,()=>"joined"
  ]){
    const {rows,ink}=splitPower(),joined=change(rows,ink)==="joined";
    const before=JSON.stringify(rows);
    ctx.FulltextReading.inlineFractions(rows,ink,joined);
    assert.equal(JSON.stringify(rows),before,String(change));
  }
});

function indexedRows(lead="k",next="k",second="Fe,Cr"){
  const run=(s,x,y=106,w=3,h=8)=>[...s].map((c,i)=>[c,x+w*i,y,x+w*(i+1),y+h]);
  const high=(s,x)=>run(s,x,104,3,5.5);
  const low=x=>run("A",x,110,3,5.5);
  const stem=(s,x)=>[...run(s,x-4,104.5,3,5.5),...run("Ψ",x,105,8,10)];
  const make=(text,glyphBoxes)=>({text,glyphBoxes,size:9,
    rect:[glyphBoxes[0][1],104,Math.max(...glyphBoxes.map(r=>r[3])),115.5]});
  return [
    make("Consider <sup>"+lead+"</sup>Ψ<sup>Fe,Ni</sup>",
      [...run("Consider",8),...stem(lead,41),...high("Fe,Ni",49)]),
    make("A and "+next+" Ψ"+second,[...low(49),...run("and",68),...stem(next,85),...high(second,93)]),
    make("<sub>A</sub> are known",[...low(93),...run("areknown",112)])
  ];
}
test("repeated definition variables recover all species, left powers and delayed lower indices",()=>{
  for(const r of [indexedRows(),indexedRows("1","2","Fe,Ni")]){
    const source=r.flatMap(x=>x.glyphBoxes);
    const first=r[0].text.startsWith("Consider <sup>k")?"k":"1",digit=first==="1";
    ctx.FulltextReading.joinStacks(r,new Set(),new Set());
    assert.equal(r.length,1);
    assert.equal(r[0].text,"Consider <sup>"+first+"</sup>Ψ<sub>A</sub><sup>Fe,Ni</sup> and <sup>"+
      (digit?"2":"k")+"</sup>Ψ<sub>A</sub><sup>"+(digit?"Fe,Ni":"Fe,Cr")+"</sup> are known");
    assert.deepEqual(new Set(r[0].glyphBoxes),new Set(source));
    const html=ctx.FulltextText.html(r[0].text);
    assert.equal(html.match(/display:inline-grid/g)?.length,2);
    assert.equal(html.replace(/<[^>]*>/g,""),ctx.FulltextText.plain(r[0].text));
  }
  for(const s of ["Fe<sub>A</sub><sup>3+</sup>","Ξ<sub>A</sub><sup>Fe,Xx</sup>",
      "Ψ<sub>2</sub><sup>Fe,Cr</sup>","Ω<sub>A</sub><sup>3–5</sup>"]){
    assert.doesNotMatch(ctx.FulltextText.html(s),/inline-grid/u);
  }
});
test("definition series fail closed on a displaced or missing index, invalid species or a protected row",()=>{
  const bad=[
    indexedRows("k","r"),indexedRows("0","2","Fe,Ni"),indexedRows("0","1","Fe,Cr"),indexedRows("x","x","Fe,Xx")
  ];
  for(const change of [r=>r[2].glyphBoxes[0][1]-=3,r=>r[1].glyphBoxes[0][2]+=7,
      r=>r[2].text="<sub>X</sub> are known",r=>r[1].tableCell=true,r=>r[2].ocr=true,
      r=>r[0].identifier=true,r=>r[1].rect[0]+=97,r=>r[1].glyphBoxes.pop()]){
    const row=indexedRows();change(row);bad.push(row);
  }
  for(const rows of bad){
    const before=rows.map(r=>r.text);
    ctx.FulltextReading.joinStacks(rows,new Set(),new Set());
    assert.deepEqual(rows.map(r=>r.text),before);
  }
});
