const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const ctx=vm.createContext({TextEncoder});
for(const name of ["fonts","text","reading","recognition","document-ai","flow","layout"])
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/"+name+".js"),"utf8"),ctx);
const {FulltextAI:A,FulltextRecognition:R,FulltextText:T,FulltextFlow:F}=ctx;
const plain=v=>JSON.parse(JSON.stringify(v));
test("plots keep selectable equipment labels and axes but not captions or prose",()=>{
  const label=(text,x,y,w=70)=>({text,size:8,lines:[{text}],rect:[x,y,x+w,y+8]});
  const image=(rect,score=.87)=>({role:"image",rect,score});
  const kept=(blocks,regions)=>{
    const layout={width:580,height:760,blocks,regions};
    A.finish(layout,{paragraphs:0});
    return Array.from(layout.blocks,b=>b.text);
  };
  const title=label("Fig. 2. Schematic of the circuit.",160,250,200);
  const circuit=[label("Excitation",160,206),label("Detection",240,206),label("Coil",320,208),
    label("(a) Sample holder",160,238),label("(b) Coil",340,238)];
  const region=image([150,125,445,261]);
  assert.deepEqual(kept([...circuit,title],[region]),[title.text]);
  assert.deepEqual(kept([label("Temperature T (䉝)",178,130)],[region]),[]);
  assert.deepEqual(kept([label("Scale",164,135),label("Scale",164,325)],
    [region,image([150,276,380,382])]),[]);
  const body=label("This is a paragraph incorrectly marked as an image.",161,160,240);
  const all=[...circuit,body,title];
  assert.deepEqual(kept(all,[region]),all.map(b=>b.text));
  assert.deepEqual(kept(all,[image([0,0,575,700])]),all.map(b=>b.text));
  assert.deepEqual(kept(circuit,[image(region.rect,.4)]),circuit.map(b=>b.text));
  assert.deepEqual(kept([body],[region]),[body.text]);
});
test("three modes prefer native data, parse uncertain pages or parse every page",()=>{
  const text={text:"A paragraph without unusual typesetting.",rect:[20,40,350,54]};
  const layout={hasText:true,blocks:[{}],unplaced:[],capture:{lines:[text],references:new Set()}};
  const check=mode=>A.needsStructure(layout,{mode,verify:true});
  assert.equal(check("hybrid"),false);
  assert.equal(check("full"),true);
  text.text="Carbon nanotubes have sp<sup>2</sup> bonds.";
  assert.equal(check("hybrid"),true);
  layout.capture.references.add(text);
  assert.equal(check("hybrid"),false);
  layout.hasText=false;
  assert.equal(check("hybrid"),true);
  assert.equal(check("native"),false);
});
test("independent equation numbers join numerator and denominator but never surrounding prose",()=>{
  const make=(text,rect,equation=true)=>({text,rect,equation});
  const layout={width:500,height:800,capture:{lines:[make("ε′ =",[50,300,89,310]),
    make("ε<sub>s</sub> − ε<sub>∞</sub>",[90,295,180,304]),make("1+ω",[100,307,170,315]),
    make("(7)",[460,300,478,310],false)]}};
  const [box]=A.equationBoxes(layout);
  assert.deepEqual(plain(box),[.096,.3675,.364,.395]);
  layout.capture.lines.push(make("These are overlapping words.",[79,295,154,315],false));
  assert.equal(A.equationBoxes(layout).length,0);
  layout.capture.lines.splice(3);
  assert.equal(A.equationBoxes(layout).length,0);
});
test("PP-StructureV3 evidence keeps native script heights, formula ink and table cells",()=>{
  const stats={ppPages:0,ppRows:0,ppFormulas:0,ppChecked:0};
  const layout={width:500,height:800,regions:[{role:"table",rect:[0,480,500,640],score:.92}]};
  const source={text:"The bond conversion from sp<sup>2</sup> to sp<sup>3</sup>.",rect:[50,160,400,176]};
  A.attachStructure(layout,{rows:[
    [[.1,.2,.8,.22],.99,"The bond conversion from sp2 to sp3."],
    [[.1,.35,.5,.37],.95,"epsilon=9"],[[.1,.65,.9,.67],.94,"This row belongs to the table."],
    [[-1,0,.9,.2],1,"Off page"],[[0,.05,.9,.06],.9,"<script>unsafe</script>"]],
    formulas:[[[.09,.34,.52,.38],"\\epsilon=9"],[[.1,.34,.52,.38],"duplicate"]],
    order:[[[.1,.19,.9,.25],"text"]],devices:{det:"CPU",rec:"CPU"}},stats);
  assert.equal(stats.ppFormulas,1);
  assert.equal(stats.ppRows,2);
  assert.equal(layout.structure.rows[1].keepInk,true);
  assert.equal(R.available(layout.structure.rows,[]).length,1);
  assert.equal(R.available(layout.structure.rows,[source.rect]).length,0);
  A.checkStructure([source],layout.structure.rows,stats);
  assert.equal(stats.ppChecked,1);
  assert.match(source.text,/sp<sup>2/);
  assert.equal(stats.ppPages,1);
  assert.equal(layout.structure.rows.some(row=>/epsilon=9/.test(row.text)),false);
});
test("a publisher can paint the second prime after a lowered p or c",()=>{
  const g=(c,baselineY=50,size=10)=>({c,baselineY,size});
  const line=(...gs)=>ctx.PDFLayout._test.lineText([g("T"),g("h"),g("e"),g(" "),...gs,g("."),g(" ")]).text;
  assert.equal(line(g("ε"),g("’",46,7),g("p",53,7),g("’",46,7)),"The ε″<sub>p</sub>.");
  assert.equal(line(g("K"),g("’",46,7),g("V",53,7)),"The K′<sub>V</sub>.");
  assert.equal(line(g("ε"),g("′",46,7),g("p",53,7),g("2",46,7)),"The ε′<sub>p</sub><sup>2</sup>.");
});
test("the narrow duplicated labels inside a graph stay on the ink layer",()=>{
  const parts=["-Full-wave simulation","Circuit model","Full-wave simulation","-Circuit model"];
  const group={lines:parts.map(text=>({text})),rect:[364,550,419,582]};
  assert.ok(A.legend(group,545));
  assert.ok(!A.legend({...group,rect:[35,500,285,550]},545));
  assert.ok(!A.legend({...group,lines:[{text:"The samples were heated"},{text:"in a controlled environment."}]},545));
});
test("hybridization, ranges including negative exponents, and inequalities are atomic",()=>{
  for(const token of ["sp<sup>2</sup>","sp<sup>3</sup>","K′<sub>V</sub>","ε″<sub>p</sub>",
    "10<sup>−2</sup>–10 S/cm","10<sup>−5</sup>–10<sup>−7</sup> S/cm","ε″< 5"]){
    const masked=T.maskFormulas("We obtained "+token+" in this test.");
    assert.equal(masked.input,"We obtained ⟦ZFM0⟧ in this test.",token);
    assert.equal(masked.restore(masked.input,"得到⟦ZFM0⟧。"),"得到"+token+"。");
  }
  assert.equal(T.maskFormulas("Graphene has sp<sup>2</sup> carbon.").input,"Graphene has ⟦ZFM0⟧ carbon.");
});
const page=(...blocks)=>({texts:blocks.map(b=>b.text),layout:{blocks,width:600,height:800}});
function block(text,x,y,extra={}) {
  const rect=[x,y,x+240,y+17];
  return {text,rect,size:10,lines:[{text,rect}],ai:{role:"text",score:.9,rect,...extra}};
}
test("local region detections are geometry only and cannot replace paragraph text",()=>{
  const items=[{box:[.1,.1,.5,.3],role:"text",score:.81,text:"replace the page",append:true,merge:true},
    {box:[0,-1,.5,2],role:"text",score:.96},{box:[.8,.1,.5,.3],role:"text",score:.8}];
  const regions=A.regions(items,{width:600,height:800});
  assert.deepEqual(plain(regions),[{rect:[60,80,300,240],role:"text",score:.81}]);
  const b=block("The metal sample was tested at 300 K.",65,92);
  b.lines[0].size=b.size;
  const stats={matched:0,paragraphs:0};
  A.mark(b.lines,regions,stats);
  A.finish({regions,blocks:[b]},stats);
  assert.equal(b.text,"The metal sample was tested at 300 K.");
  assert.equal(stats.paragraphs,1);
});
test("detector-backed short fragments link across columns and pages in order",()=>{
  const a=block("The increase in",40,696);
  const b=block("dielectric loss",320,64);
  const c=block("showed that the",320,693);
  const d=block("magnetic response increased.",40,60);
  const flow=F.plan([page(a,b,c),page(d)]);
  assert.deepEqual(plain(flow.seams.map(s=>s.kind)),["column","page"]);
  assert.ok(flow.seams.every(s=>s.ai));
  assert.equal(flow.groups[0].text,a.text+" "+b.text);
  assert.equal(flow.groups[1].text,c.text+" "+d.text);
  assert.equal(F.plan([page({...a,text:"This sentence is complete."},b)]).seams.length,0);
  assert.equal(F.plan([page(a,block("2. Methods",320,45,{role:"paragraph_title"}),b)]).seams.length,0);
});
test("short paragraphs at arbitrary mid-page positions are not merged by box order",()=>{
  const a=block("We studied the",40,390);
  const b=block("variation of the",320,334);
  const c=block("dielectric properties of samples.",40,252);
  assert.equal(F.plan([page(a,b),page(c)]).seams.length,0);
});
test("a journal title extending into column two does not break the Kim-style abstract/body transition",()=>{
  const title=block("Comparison of two types of composite materials",40,165,{role:"doc_title"});
  title.size=14;title.rect[2]=365;
  const a=block("The test was made on absorbers composed of",40,662,{role:"abstract"});
  const b=block("FeSiCr with different thicknesses for mobile devices.",320,460);
  a.lines.push({rect:a.rect});b.lines.push({rect:b.rect});
  const body=block("A new starting powder was prepared and analyzed. ".repeat(3),320,550);
  body.lines.push({rect:body.rect});
  const result=F.plan([page(title,a,b,body)]);
  assert.equal(result.groups[1].text,a.text+" "+b.text);
});
test("the right column wrapping around an abstract has one reading order",()=>{
  function para(text,x,y,r,b,role="text"){
    const p=block(text,x,y,{role});
    p.rect=[x,y,r,b];p.ai.rect=p.rect;p.lines=[{rect:[x,y,r,y+10]},{rect:[x,b-10,r,b]}];
    return p;
  }
  const summary=para("We review current findings in electromagnetic materials.",50,180,364,376,"abstract");
  const left=para("We describe the different kinds of materials and examine how they respond to radiation at low",50,432,292,565);
  const right=para("frequencies and at lower temperatures.",385,178,547,328);
  const tail=para("The study also examined",385,331,547,405);
  const lower=para("how the signal changed with the temperature of the sample.",306,408,547,535);
  const f=F.plan([page(summary,left,right,tail,lower)]);
  assert.equal(f.groups[1].text,left.text+" "+right.text);
  assert.equal(f.groups[2].text,tail.text+" "+lower.text);
  const ended=F.plan([page(summary,{...left,text:left.text+"."},right,tail,lower)]);
  assert.ok(!ended.seams.some(s=>s.from[1]===1));
});
test("AI display equations stay on the original layer, including unreliable scan rows",()=>{
  const formula={role:"formula",rect:[10,29,169,46],score:.92};
  const m={rect:[20,30,165,41],size:10,text:"ε = ε′ − jε″"};
  const b={...m,text:"The loss in this sample is the difference between the two values."};
  const stats={protected:0};
  A.mark([m,b],[formula],stats);
  assert.ok(m.equation);assert.ok(!b.equation);assert.equal(stats.protected,1);
  assert.equal(R.available([m],[]).length,0);
});
test("check ink for minus, equals and dot instead of changing real journal digits",()=>{
  const frame={x:0,y:0,width:16,height:24,scale:1};
  const ink=(c,rects)=>{
    const rgba=new Uint8Array(16*24*4).fill(255);
    for(const [l,t,r,b] of rects)for(let y=t;y<b;y++)for(let x=l;x<r;x++)
      rgba.fill(0,4*(16*y+x),4*(16*y+x)+3);
    return R.inkSymbol({box:[0,0,16,24],c},frame,rgba);
  };
  assert.equal(ink("2",[[2,10,14,12]]),"−");
  assert.equal(ink("5",[[2,8,14,10],[2,14,14,16]]),"=");
  assert.equal(ink("?",[[6,9,10,13]]),"·");
  assert.equal(ink("2",[[3,2,14,22]]),undefined);
  assert.equal(R.repair("210 dB",{text:"−10 dB"},[{c:"2",offset:0}]),"210 dB");
  assert.equal(R.repair("210 dB",null,[{c:"2",offset:0,value:"−"}]),"−10 dB");
  assert.equal(R.priority("graphene<sup>21</sup>"),0);
  assert.equal(R.priority("cm<sup>21</sup>"),1);
});
test("scanned prose with an overlapping prefix keeps the paragraph but never joins a second column or a formula",()=>{
  const ai={role:"text"};
  const left={ai,text:"The",rect:[33,87,56,98],conf:97,size:12,paraID:0};
  const right={ai,text:"e Bravo sample was measured after cooling.",rect:[49,85,354,101],conf:97,size:17,paraID:0};
  const combined=R.mergeScanPrefixes([right,left]);
  assert.equal(combined.length,1);
  assert.equal(combined[0].text,"The Bravo sample was measured after cooling.");
  assert.deepEqual(plain(combined[0].rect),[33,85,354,101]);
  for(const change of [{ai:{role:"text"}},{paraID:1},{equation:true},{keepInk:true},{rect:[8,87,29,98]}])
    assert.equal(R.mergeScanPrefixes([{...left,...change},right]).length,2);
});
test("a scanned two-column band does not interleave lines or erase protected text",()=>{
  const sample=(x,y,text)=>({rect:[x,y,x+180,y+10],text,conf:94,size:10,ocr:true});
  const a=sample(30,50,"Iron particles were mixed with");
  const b=sample(30,65,"the matrix to form a composite.");
  const c=sample(300,50,"Magnetic properties were tested.");
  const d=sample(300,65,"The results are given below.");
  assert.deepEqual(plain(R.readingOrder([a,c,b,d],540).map(l=>l.text)),[a,b,c,d].map(l=>l.text));
  assert.equal(R.available([a,b,c,d],[a.rect,b.rect]).length,2);
  assert.equal(R.inspect({hasText:false},{mode:"native"}),undefined);
  assert.equal(R.inspect({hasText:false},{mode:"hybrid"}).full,true);
});
test("an unlabelled bold inset cannot send a partial right column to the next page",()=>{
  const para=(text,x,y,r,b,count=2,bold=false)=>{
    const p=block(text,x,y);
    p.rect=[x,y,r,b];
    delete p.ai;
    p.size=9;
    p.lines=Array.from({length:count},(_,i)=>({rect:[x,y+i*(b-y-9)/(count-1),r,y+9+i*(b-y-9)/(count-1)],printBold:bold}));
    return p;
  };
  const abstract=para("A high temperature coating is studied in different environments. ".repeat(6),
    51,218,363,410,16,true);
  const intro=para("The first paragraph of the introduction finishes here. ".repeat(4),51,465,292,552);
  const narrow=para("The wires were tested under high current. Even though these materials are popular for power",386,208,547,439);
  const wider=para("inductors, they have significant losses at high frequencies.",306,442,547,495);
  const normal=para("A subsequent paragraph explains losses in the core. ".repeat(4),306,498,547,695);
  const foot=para("Coatings include different materials. Recently, inorganic",306,698,547,718);
  const top=para("coatings have also attracted growing interest in the electronics industry.",51,67,292,134);
  const plan=F.plan([page(intro,narrow,wider,normal,foot,abstract),page(top)]);
  assert.ok(plan.groups.some(g=>g.text===narrow.text+" "+wider.text));
  assert.ok(plan.groups.some(g=>g.text===foot.text+" "+top.text));
  assert.ok(!plan.groups.some(g=>g.text.includes("power coatings")));
  assert.ok(plan.groups.some(g=>g.text===abstract.text));
});

