const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const ctx=vm.createContext({TextEncoder});
for(const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","text","reading","recognition","document-ai","flow","layout"])
  vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/"+name+".js"),"utf8"),ctx);
const {FulltextAI:A,FulltextRecognition:R,FulltextText:T,FulltextFlow:F}=ctx;
const plain=v=>JSON.parse(JSON.stringify(v));
test("a label can only inherit reverse ink on a measured dark background",()=>{
  const paint=(data)=>({getImageData(){return {data:Uint8Array.from(data.flat())};}});
  const measure=(a,b)=>ctx.PDFLayout._test.inkColor(paint(a),paint(b),0,0,a.length,1);
  const white=[255,255,255,255],dark=[18,33,9,255],light=[180,182,179,255];
  const blue=[14,65,139,255],gray=[174,174,174,255];
  assert.deepEqual(plain(measure([white,dark,white],[dark,dark,dark])),
    {color:"rgb(255,255,255)",reverse:true});
  assert.equal(measure([white,light,light],[dark,light,light]).reverse,false);
  assert.equal(measure([blue,white,white],[white,white,white]).reverse,false);
  assert.equal(measure([gray,white,white],[white,white,white]).reverse,false);
  assert.equal(measure([white],[white]),undefined);
});
test("adjacent image labels split at a corroborated wide word gap before translation",()=>{
  function sample(args={}){
    const titles=args.titles||["Sulfur (blue)","Nickel (gold)"];
    const regions=[],glyphBoxes=[];
    let x=44;
    for(const [j,text]of titles.entries()){
      const x0=x;
      for(const c of text){
        if(c!==" ")glyphBoxes.push([c,x,120,x+5,129]);
        x+=c===" "?2.4:5;
      }
      regions.push({rect:[x0-2,115,x+(args.extra||2),213],score:.62,role:"image"});
      if(j+1<titles.length)x+=args.gap??15;
    }
    const text=titles.join(" "),rect=[44,120,x,129];
    const l={text,rect,size:10,bold:true,glyphBoxes,creditInk:text.replace(/\s/g,""),...args.line};
    const b={text:l.text,rect,box:[44,118,x+1,131],lines:[l],size:10,bold:true,leading:1.18,...args.block};
    const outer={score:.88,role:"image",rect:[34,114,x+6,215]};
    const page={height:700,width:510,lines:[l],blocks:[b],regions:[outer,...regions.slice(args.skip||0)]};
    A.finish(page,{paragraphs:0});
    return page;
  }
  for(const titles of [["Sulfur (blue)","Nickel (gold)"],["Carbon map","Sodium map","Cobalt map"]]){
    const page=sample({titles}),{blocks,lines}=page;
    assert.deepEqual(plain(blocks.map(b=>b.text)),titles);
    assert.equal(lines.length,blocks.length);
    assert.equal(lines.map(l=>l.creditInk).join(""),titles.join("").replace(/\s/g,""));
    for(let j=0;j<blocks.length;j++){
      const b=blocks[j],l=lines[j];
      assert.equal(b.lines[0],l);
      assert.ok(b.panelLabel && b.bold && l.bold && l.paragraphEnd);
      assert.ok(b.box[0]<=l.rect[0] && b.box[2]>=l.rect[2]);
      assert.ok(l.glyphBoxes.every(g=>g[1]>=l.rect[0] && g[3]<=l.rect[2]));
      if(j)assert.ok(blocks[j-1].box[2]<b.box[0]);
    }
    const plan=F.plan([{layout:page,texts:titles.slice()}]);
    assert.deepEqual(plain(plan.groups.map(g=>g.text)),titles);
  }
  const verticallyPrinted=sample({block:{rotation:90,inlineFrame:[0,1,-1,0,200,0]}});
  assert.equal(verticallyPrinted.plotText.length,1);
  assert.equal(verticallyPrinted.plotText[0].line.text,"Sulfur (blue) Nickel (gold)");
  // One label over an entire figure, an incidental body gap and uncertain
  // glyph boundaries must not become independent translation requests.
  for(const args of [{skip:1},{gap:8},{extra:22},
      {line:{equation:true}},{line:{identifier:true}},{line:{tableCell:true}},
      {line:{text:"Salt map Metal map"}},{line:{ai:{role:"text"}}},
      {titles:["The samples","were measured"]},{titles:["Fig. 1","Control (a)"]}]){
    const {blocks,lines}=sample(args);
    assert.equal(blocks.length,1,JSON.stringify(args));
    assert.equal(lines.length,1);
    assert.equal(blocks[0].lines[0],lines[0]);
  }
});

test("retained plot lines keep their local frame and short units need measured ticks",()=>{
  const local=[0,1,-1,0,700,0];
  const vertical={text:"Density (T)",size:8,rect:[57,104,65,167]};
  const axis={text:"H (Oe)",size:8,rect:[96,192,122,200],glyphBoxes:[["H",96,192,101,200]]};
  const body={...axis,text:"The temperature (K)",rect:[178,244,259,252]};
  function probe(values){
    const ticks=values.map((v,i)=>({size:8,rect:[74,113+i*24,82,121+i*24],text:String(v)}));
    const layout={width:500,height:700,regions:[{role:"chart",score:.53,rect:[51,100,200,201]}],
      lines:[...ticks,axis,body],blocks:[{...vertical,lines:[vertical],rotation:270,inlineFrame:local}]};
    A.finish(layout,{paragraphs:0});
    return layout.plotText;
  }
  const kept=probe([0,1,2]);
  assert.ok(kept.some(v=>v.line===axis && !v.local));
  assert.ok(kept.some(v=>v.line===vertical && v.local===local));
  assert.ok(!kept.some(v=>v.line===body));
  assert.ok(!probe([2,1,2]).some(v=>v.line===axis));
});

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
test("weak chart detections need a physical scale before retaining the axes and a printed legend",()=>{
  const line=(text,x,y,w)=>({text,size:8,rect:[x,y,x+w,y+8]});
  function labels({ticks=["0","10","20"],role="chart",score=.44,marked=false,duplicate=true}={}){
    const axis=line("Imaginary part of permeability",55,121,55);
    const first=line("sample A",160,122,40),second=line("sample B",160,133,40);
    const cap=line("Fig. 2. Magnetic field (Oe)",65,182,109);
    const label=line("Specimen Families",97,200,80);
    const lines=[axis,first,second,cap,label,...ticks.map((k,i)=>line(k,82,105+i*21,14))];
    if(duplicate)lines.push(line(label.text,97,93,80));
    if(marked)for(const l of lines)l.ocr=true;
    const block=(l,a=[l])=>({...l,lines:a,text:a.map(k=>k.text).join(" ")});
    const blocks=[{...block(axis),rotation:270},block(first,[first,second]),block(cap),block(label)];
    const layout={width:600,height:800,regions:[{rect:[50,100,220,200],role,score}],blocks,lines};
    A.finish(layout,{paragraphs:0});
    return Array.from(layout.blocks,b=>b.text);
  }
  assert.deepEqual(labels(),["Fig. 2. Magnetic field (Oe)"]);
  assert.deepEqual(labels({duplicate:false}),["Fig. 2. Magnetic field (Oe)","Specimen Families"]);
  for(const opts of [{ticks:["0","1"]},{ticks:["4","4","4"]},{ticks:["1","3","2"]},{marked:true},{score:.26},{role:"image"}])
    assert.equal(labels(opts).length,4,JSON.stringify(opts));
});
test("a clipped point label requires a matching label and aligned decimal columns inside the image",()=>{
  const line=(text,x,y)=>({text,size:4,rect:[x,y,x+20,y+4]});
  function outside(other="point 1",reps=2,skip=false){
    const b=line("point 2",106,52),a=line(other,71,52);
    const lines=[a,b,...Array.from({length:reps},(_,i)=>({...line("2.41 4.53",71,62+i*11),rect:[71,62+i*11,126,66+i*11],
      glyphBoxes:[["2",71],["4",skip?76:106]]}))];
    const layout={width:500,height:690,regions:[{role:"image",score:.8,rect:[44,12,116,98]}],lines,blocks:[{...b,lines:[b]}]};
    A.finish(layout,{paragraphs:0});
    return layout.blocks.length;
  }
  assert.equal(outside(),0);
  assert.equal(outside("curve 1"),1);
  assert.equal(outside("point 1",1),1);
  assert.equal(outside("point 1",2,true),1);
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
const scanLine=(text,x,y,right,paraID=2,h=11)=>({
  text,rect:[x,y,right,y+h],size:h*1.07,paraID,conf:96,ocr:true,paragraphEnd:true,
  equation:false,bold:false,italic:false,identifier:false
});
const scanLayout=(src,regions=[])=>{
  const clean=R.scanRows(src,regions,510,670);
  const rows=R.readingOrder(R.available(clean,[]),510);
  return ctx.PDFLayout.groupsForPage(rows,510,670,new Set()).map(b=>b.text);
};
test("the scan keeps distinct baselines and a numeric sentence tail but does not cover a nearby axis",()=>{
  const a=scanLine("The temperatures were measured over the range",20,80,370,8,13);
  const b=scanLine("240–310 K.",20,90,108,8,11);
  const rows=R.scanRows([{...a},a,b],[],510,670);
  assert.equal(rows.length,2);
  assert.equal(rows[0].rect[3],rows[1].rect[1]);
  assert.equal(a.rect[3],93);
  assert.deepEqual(plain(scanLayout([a,b])),[a.text+" "+b.text]);
  assert.deepEqual(plain(scanLayout([a,{...b,paraID:3}])),[a.text]);
  assert.ok(!R.safeScanBox({rect:[0,0,84,18],box:[0,0,85,20]},[[75,10,130,70]]));
  const sample={rect:[5,16,57,27],box:[2,11,60,31]};
  assert.ok(R.safeScanBox(sample,[[1,6,51,15],[6,28,65,46]]));
  assert.deepEqual(sample.box,[2,15,60,28]);
});
test("centered scan table captions may wrap over a separate table but never include the header",()=>{
  const rows=[scanLine("Table IV. Average grain size for the alloys of",20,50,378),
    scanLine("Ni-Cr and Fe-Cr",143,61,254),
    scanLine("Composition and measured density",33,82,349,3)];
  rows[2].keepInk=true;
  assert.deepEqual(plain(scanLayout(rows)),[rows[0].text+" "+rows[1].text]);
  rows[1].paraID=4;
  assert.ok(!scanLayout(rows).some(t=>t.includes("alloys of Ni-Cr")));
});
test("only an entirely protected region with consecutive references can explain an empty scan page",()=>{
  const refs=[{role:"reference",score:.85,rect:[15,70,490,385]}];
  const rows=[6,7,8,9].map(n=>({...scanLine(n+". J. Smith et al.",20,12*n,180),keepInk:true}));
  assert.ok(R.scanReferences(rows,refs));
  assert.equal(R.scanReferences(rows.slice(1),refs),false);
  assert.equal(R.scanReferences([...rows,scanLine("Conclusions from our work",15,400,370)],refs),false);
  assert.equal(R.scanReferences(rows,[{...refs[0],score:.45}]),false);
});
test("section credits on scanned first pages stay in place while prose comparisons remain translatable",()=>{
  const data=[scanLine("D. A. EXAMPLE",60,48,214,2),
    scanLine("Department of Chemical Engineering",60,60,304,3),
    scanLine("The order of the different conductivities was",50,122,347,4),
    scanLine("copper > iron > titanium at the same pressure.",50,134,354,4)];
  assert.equal(scanLayout(data).join(" "),data[2].text+" "+data[3].text);
  assert.equal(R.available([{...data[3],scanBody:true,text:"Do not parse <b>intrusions</b> as text."}],[]).length,0);
});
test("only a local crop supported by both prose anchors restores a masked inline oxide",()=>{
  const example=()=>{
    const left=scanLine("An oxide or",20,40,102),right=scanLine("on both exposed surfaces",141,40,300);
    const neighbor=scanLine("was measured under the same conditions.",20,53,303);
    const box=[105,40,139,51];
    const page={width:360,height:460,structure:{rows:[left,right,neighbor],formulas:[box]},
      regions:[{rect:[17,39,315,73],role:"text",score:.86},
        {rect:box,role:"formula",score:1,source:"structure",latex:"Al_2O_3"}]};
    return {page,plan:A.scanGaps(page)[0]};
  };
  const {page,plan}=example();
  assert.ok(plan);
  const crop=t=>({rows:[[[.01,.03,.99,.47],.98,t]]});
  for(const bad of ["An oxide or on both exposed surfaces","Other evidence for Al₂O₃ on two samples",
    "An oxide or <script>bad</script> on both exposed surfaces","An oxide or x=1 on both exposed surfaces"])
    assert.equal(A.fillGap(page,plan,crop(bad)),false);
  assert.equal(page.structure.formulas.length,1);
  assert.ok(A.fillGap(page,plan,crop("An oxide or Al₂O₃ on both exposed surfaces")));
  assert.equal(page.structure.rows.length,2);
  assert.equal(page.structure.formulas.length,0);
  assert.ok(page.structure.rows.at(-1).scanRecovered);
  assert.equal(A.fillGap(page,plan,crop("An oxide or Al₂O₃ on both exposed surfaces")),false);
  const second=example();
  second.page.regions[1].latex="\\Delta G^{\\circ}=A+BT";
  assert.equal(A.fillGap(second.page,second.plan,crop("An oxide or ∆Go=A-BT on both exposed surfaces")),false);
  assert.ok(A.fillGap(second.page,second.plan,crop("An oxide or ∆Go=A+BT on both exposed surfaces")));
  assert.match(second.page.structure.rows.at(-1).text,/ΔG°=A\+BT/);
});
test("correcting a narrow Roman numeral or an oxide slip requires repeated matching crops",()=>{
  const plan=text=>A.scanLabels({width:530,height:720,structure:{rows:[scanLine(text,22,80,392)]}})[0];
  const read=text=>({rows:[[[.02,.1,.95,.85],.965,text]]});
  const a=plan("Table I. Comparison of the relative cooling rates");
  assert.equal(A.confirmLabel(a,read("Table II. Change of heat")),false);
  assert.equal(A.confirmLabel(a,read("Table II. Comparison of")),false);
  assert.equal(a.row.text.split(".")[0],"Table I");
  assert.ok(A.confirmLabel(a,read("Table II. Comparison of values")));
  assert.equal(a.row.text,"Table II. Comparison of the relative cooling rates");
  const b=plan("Warm CeOz powder in a bath");
  assert.equal(A.confirmLabel(b,read("Warm CoO₂ powder in a bath")),false);
  assert.equal(A.confirmLabel(b,read("Warm CeO₂ powder in a bath")),false);
  assert.equal(A.confirmLabel(b,read("Warm CeO₃ powder in a bath")),false);
  assert.equal(b.row.text,"Warm CeOz powder in a bath");
  assert.equal(plan("The stoichiometry of CeOz is variable."),undefined);
});
test("an old caption keeps a narrow last clause when it is flush with the start of a figure legend",()=>{
  const a=scanLine("FIGURE 3 Flux densities of alloy powders fitted using",25,95,390,7,13);
  const b=scanLine("the data in Table II at 1200 K.",25,108,176,-1,10);
  assert.deepEqual(plain(scanLayout([a,b])),[a.text+" "+b.text]);
  for(const change of [{text:"A new subsection"},{paraID:8},{rect:[302,128,490,138]},{equation:true}]){
    const lines=R.readingOrder([{...a},{...b,...change}],510);
    assert.ok(!lines[1].scanWrap);
  }
});
test("different local readings must confirm a lost oxide index and its immediate context",()=>{
  const identify=text=>A.scanLabels({width:600,height:780,structure:{rows:[scanLine(text,40,159,463)]}})[0];
  const check=(plan,text)=>A.confirmLabel(plan,{rows:[[[.03,.1,.97,.88],.95,text]]});
  const a=identify("The Mg₂Ca₂SO, sample was homogeneous.");
  assert.equal(new Set(a.crops.map(c=>String(c))).size,a.crops.length);
  assert.ok(!check(a,"The Mg₂Ca₂SO₄ result was below detection."));
  assert.ok(!check(a,"The Mg₂Ca₂SO₄ sample was homogeneous."));
  assert.ok(check(a,"Mg2Ca2SO4 sample was homogeneous."));
  assert.equal(a.row.text,"The Mg₂Ca₂SO₄ sample was homogeneous.");
  const b=identify("The Mg₂Ca₂SO, sample was homogeneous.");
  for(const i of [4,3,4])assert.ok(!check(b,"Mg2Ca2SO"+i+" sample was homogeneous."));
  assert.equal(identify("The white CaO, obtained after heating, was pure."),undefined);
  const c=identify("the data in Tabte III at 1250 K.");
  assert.ok(!check(c,"the data in Table III at 1550 K."));
  assert.ok(!check(c,"the data in Table III at 1250 K."));
  assert.ok(check(c,"the data in Table III at 1250 K."));
  assert.equal(c.row.text,"the data in Table III at 1250 K.");
  const d=identify("the data in Table Il at 1250 K.");
  assert.ok(!check(d,"the data in Table IlI at 1250 K."));
  assert.ok(check(d,"the data in Table Ill at 1250 K."));
  assert.equal(d.row.text,"the data in Table III at 1250 K.");
  const e=identify("FIGURE 3 Diagram of log pN: vs. log pO₂ in equilibrium");
  assert.ok(!check(e,"Diagram of log pS₂ vs. log pO₂"));
  assert.ok(!check(e,"Diagram of log pN₂ vs. log pO₂"));
  assert.ok(check(e,"Diagram of log pN₂ vs. log pO₂"));
  assert.ok(e.row.text.includes("pN₂ vs. log pO₂"));
});
test("only document evidence resolves an ambiguous leading digit in a scanned temperature",()=>{
  const doc=(terms,ocr=true)=>({layout:{blocks:terms.map(text=>({text,lines:[{text,conf:94,ocr}]}))},texts:terms.slice()});
  const text="At |723 K and l723 K we found 3.2 × 10-6 Pa at 723 K.";
  const target=doc([text]),other=doc(["From 1723 K","held at 1723 K."]);
  R.scanVocabulary([other,target]);
  assert.equal(target.texts[0],"At 1723 K and 1723 K we found 3.2 × 10<sup>−6</sup> Pa at 723 K.");
  const alone=doc(["At |723 K, 10-60 mm and 2 × 10-20-30 μm."]),native=doc([text],false);
  R.scanVocabulary([native,alone]);
  assert.equal(alone.texts[0],"At |723 K, 10-60 mm and 2 × 10-20-30 μm.");
  assert.equal(native.texts[0],text);
});
test("scan evidence remains document-local and rejects ambiguous chemistry",()=>{
  const doc=(terms,ocr=true)=>{
    const blocks=terms.map(text=>({text,lines:[{text,conf:98,ocr}]}));
    return {layout:{blocks},texts:terms.slice()};
  };
  const base=doc(["Cr₂O₃","Cr2O3","Cr₂O3","Cr2O₃"]), good=doc(["The alloy formed Cr2Oz."]);
  const uncertain=doc(["Variable Cr2Oz and Cr2Ox."],true), native=doc(["Cr2Oz"],false);
  R.scanVocabulary([base,good,uncertain,native]);
  assert.equal(good.texts[0],"The alloy formed Cr<sub>2</sub>O<sub>3</sub>.");
  assert.equal(good.layout.blocks[0].text,good.texts[0]);
  assert.equal(uncertain.texts[0],"Variable Cr2Oz and Cr2Ox.");
  assert.equal(native.texts[0],"Cr2Oz");
  const other=doc(["Cr2Oz"]);
  R.scanVocabulary([other]);
  assert.equal(other.texts[0],"Cr2Oz");
  R.scanVocabulary([base,doc(["Cr₂O₄"]),other]);
  assert.equal(other.texts[0],"Cr2Oz");
});

test("raised reference lists need the right number of narrow and wide printed groups",()=>{
  const row=scanLine("The test by Green et al.3.4 found a small effect.",25,75,475);
  const token=R.raisedCandidate(row);
  assert.equal(token.raw,"3.4");
  for(const edit of [{ocr:false},{keepInk:true},{equation:true},{text:"90.5 and 13.2 at 50 K"},{text:row.text+row.text}])
    assert.equal(R.raisedCandidate({...row,...edit}),undefined);
  const frame={width:800,height:80};
  const simulate=(base=false,second=false)=>{
    const p=new Uint8Array(800*80*4).fill(255);
    const ink=(x,y,w,h)=>{
      for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)p.fill(0,(800*j+i)*4,(800*j+i)*4+3);
    };
    for(const x of [10,34,60,700,750])ink(x,29,18,35);
    for(const x of second?[420,476]:[420]){
      ink(x,base?40:22,12,24);
      ink(x+16,base?59:41,4,5);
      ink(x+25,base?40:22,12,24);
    }
    return R.raisedGroups(token,frame,p);
  };
  assert.deepEqual(plain(simulate().widths),[.5,.5]);
  assert.equal(simulate(true),undefined);
  assert.equal(simulate(false,true),undefined);
  assert.equal(R.raisedReading("3.4",simulate(),"3.4"),"3,4");
  for(const x of ["3.3","3.5","3","4.3","3.41","3-4","03.04"])
    assert.equal(R.raisedReading("3.4",simulate(),x),undefined);
});
test("a ragged citation cannot be filled by an isolated read, reordered or injected text",()=>{
  const p=()=>({widths:[.47,.54,1.08,.88],raw:"35.10.1"});
  const read=(probe,s,dpi=360,c=.94)=>R.confirmRaised(probe,{rows:[[[.2,.2,.8,.76],c,s]]},dpi);
  const a=p();
  for(const bad of ["3.5.11.11","3.5.101.11","3,5,10,1","3.5.12.13","3.5.10.11<sup>"])
    assert.ok(!read(a,bad));
  assert.ok(!read(a,"3,5,10,11",576,.79));
  assert.equal(a.first,undefined);
  assert.ok(!read(a,"3.5.10.11"));
  assert.ok(!read(a,"3,5,10,11"));
  assert.ok(read(a,"3.5.10,11",720));
  assert.equal(a.hit,"3,5,10,11");
  const b=p();
  assert.ok(!read(b,"3,5,10,11"));
  assert.ok(!read(b,"3,5,10,12",400));
  assert.ok(!read(b,"3,5,10,11",720));
  assert.ok(b.conflict && !b.hit);
});
test("scan citations use only same-author, same-document examples of matching ink",()=>{
  const source=(s,v=46,hit)=>{
    const line=scanLine(s,10,50,415),token=R.raisedCandidate(line);
    if(token)line.raised={...token,widths:[.5,.54],shape:Array(288).fill(v),hit};
    return {text:s,lines:[line]};
  };
  const get=blocks=>{
    const page={layout:{blocks},texts:blocks.map(b=>b.text)};
    R.scanVocabulary([page]);return page.texts;
  };
  const sample=()=>source("Measured by Woods et al.3.4 in air.",42,"3,4");
  const bad=()=>source("Following Woods et al.4 in air.");
  const rows=get([sample(),sample(),bad(),source("Following Wood et al.4 in air."),
    source("Following Woods et al.4 in air.",180),source("Following Woods et al.6 in air.")]);
  for(const t of rows.slice(0,3))assert.ok(t.includes("et al.<sup>3,4</sup>"));
  for(const t of rows.slice(3))assert.ok(!t.includes("<sup>"));
  assert.ok(!get([sample(),bad()])[1].includes("<sup>"));
});
test("a sulfide index needs a lowered digit and the same long anchor on two different crops",()=>{
  const plan=s=>A.scanLabels({width:600,height:780,structure:{rows:[scanLine(s,40,159,463)]}})[0];
  const read=(p,s)=>A.confirmLabel(p,{rows:[[[.03,.1,.97,.88],.95,s]]});
  const a=plan("Comparison of La₂S, expressed in kJ.");
  assert.ok(!read(a,"Comparison of La₂S3 expressed in kJ."));
  assert.ok(!read(a,"La₂S₃ preferentially oxidizes."));
  assert.ok(!read(a,"La₂S₃ cxpressed in kJ."));
  assert.ok(read(a,"Comparison of La₂S₃ expressed in kJ."));
  assert.equal(a.row.text,"Comparison of La₂S₃ expressed in kJ.");
  for(const s of ["When using LaS, select this form.","Variable La₂S, compared with another.","The Qq₂S, prepared at 300 K."])
    assert.equal(plan(s),undefined);
  const b=plan("FIGURE 2 Plot of log pO2 vs. pS: at different temperatures.");
  assert.ok(!read(b,"Plot of log pO₂ vs. pN₂ at different temperatures."));
  assert.ok(!read(b,"Plot of log pO₂ vs. pS₂ at different temperatures."));
  assert.ok(read(b,"Plot of log pO2 vs. pS₂ at different temperatures."));
  assert.ok(b.row.text.includes("pO2 vs. pS₂"));
});
test("a missing e stroke requires independent word, neighbours and document evidence",()=>{
  const identify=(word,conf=96)=>{
    const a=scanLine("The clcmcnts found in the sample.",14,40,366);
    const b={...a,text:word,words:word.split(" ").map(text=>({text,conf}))};
    R.checkWords([a],[b]);
    return a;
  };
  const alt="The elements found in the sample.";
  const test=rows=>{
    const blocks=rows.map(l=>({lines:[l],text:l.text}));
    const p={texts:rows.map(l=>l.text),layout:{blocks}};
    R.scanVocabulary([p]);return p.texts;
  };
  const base=()=>[scanLine(alt,20,51,355),scanLine("More elements at the surface.",20,63,299)];
  assert.equal(test([identify(alt),...base()])[0],alt);
  assert.notEqual(test([identify(alt)])[0],alt);
  for(const a of [identify(alt,63),identify("The fragments found in the sample."),identify("The elements show differences.")])
    assert.notEqual(test([a,...base()])[0],alt);
});
test("scan figure prefix and pressure style stay bounded by explicit lexical evidence",()=>{
  const a=scanLine("FIGU RE 14 Plot of log pO2 vs. log pS₂ at different temperatures.",22,59,465);
  const b=scanLine("The log pO₂ vs. log pS₂ data.",25,79,299);
  const c=scanLine("Plot of log pCl2 vs. log pN2 at fixed temperature.",22,96,475);
  const rows=R.scanRows([a,b,c],[],530,720);
  const p={layout:{blocks:rows.map(l=>({lines:[l],text:l.text}))},texts:rows.map(l=>l.text)};
  R.scanVocabulary([p]);
  assert.ok(p.texts[0].startsWith("FIGURE 14 Plot of log pO<sub>2</sub> vs. log pS<sub>2</sub>"));
  assert.equal(p.texts[2],c.text);
});
test("a pair of lowered log indices needs ink on both variables and document support",()=>{
  const sample=(a="s",atoms="Fe-S-O")=>scanLine("FIGURE 2 The "+atoms+" phase diagram log h"+a+" vs. log ho at 1000 K.",22,50,465);
  const row=sample();
  const pair=R.indexPair(row);
  assert.equal(pair.left,"S");
  assert.equal(R.indexPair(sample("s","Fe-N-O")),undefined);
  assert.equal(R.indexPair({...row,ocr:false}),undefined);
  const frame={width:880,height:80};
  const simulate=(hint,base=false)=>{
    const p=new Uint8Array(880*80*4).fill(255);
    const ink=(x,y,w,h)=>{
      for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)p.fill(0,(880*j+i)*4,(880*j+i)*4+3);
    };
    for(const x of [12,65,123,812,852])ink(x,29,18,35);
    for(const x of [Math.round(hint.pos*880),Math.round(hint.pos*880)+155]){
      ink(x-26,25,22,40);ink(x,base?42:51,12,23);
    }
    return R.loweredInk(hint,frame,p);
  };
  assert.equal(simulate(pair,true),undefined);
  assert.equal(simulate(pair).right,"O");
  const word=(a="s",alter=false)=>{
    const row=sample(a);
    row.lowered=simulate(R.indexPair(row));
    if(alter)row.lowered.shape.fill(250);
    return row;
  };
  const evaluate=rows=>{
    const p={layout:{blocks:rows.map(l=>({lines:[l],text:l.text}))},texts:rows.map(l=>l.text)};
    R.scanVocabulary([p]);return p.texts;
  };
  assert.equal(evaluate([word()])[0],row.text);
  const a=evaluate([word(","),word(),word(),word(),word(",",true)]);
  for(const t of a.slice(0,4))assert.ok(t.includes("log h<sub>S</sub> vs. log h<sub>O</sub>"));
  assert.equal(a[4],sample(",").text);
  const dup=scanLine("FIGURE 4 shows log pN2 vs. pN: on the axes.",22,65,468);
  dup.lowered=simulate(R.indexPair(dup));
  assert.equal(evaluate([dup])[0],dup.text);
  const example=scanLine("Measured log pN₂ vs. log pO₂ elsewhere.",20,89,345);
  assert.ok(evaluate([example,dup])[1].includes("log pN<sub>2</sub> vs. pN<sub>2</sub>"));
  assert.equal(R.indexPair({...dup,text:dup.text.replace("pN:","pO:")}),undefined);
});

