const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
function load() {
  const prefs=new Map();
  const context = vm.createContext({TextEncoder, URL,
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})},
    Zotero:{Prefs:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v)},Promise:{delay}}});
  for (const name of ["fonts","text","reading","layout","document-ai","flow","links","composition","scheduler","integrity","translation","native"])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),context);
  return context;
}
const {PDFLayout:L,FulltextReading:R,FulltextFlow:F,FulltextLinks:H,FulltextText:T,FulltextComposition:C}=load();
const line=(text,x,y,w=220)=>({text,size:10,rect:[x,y,x+w,y+9],bold:false,italic:false,
  paragraphEnd:false,equation:false,glyphBoxes:[[text[0],x,y,x+4,y+9]]});
const no=new Set();
test("saved fractions use copyable digits and preserve glyph offsets",()=>{
  const runs=s=>Array.from(T.presentation(s),part=>part.pieces.map(p=>p.text).join("")).join("");
  assert.equal(runs("约1⁄2至3⁄4 h、x⁄y"),"约1/2至3/4 h、x⁄y");
  assert.equal(runs("M<sub>3⁄2</sub>"),"M3/2");
});
test("legacy body ligatures and en dashes require the original advance",()=>{
  assert.equal(L.legacyBodySlot("ABCDEF+AdvTimes",128,.604),"ff");
  assert.equal(L.legacyBodySlot("AdvTimes",130,.822),"ffl");
  assert.equal(L.legacyBodySlot("AdvTimes",130,.6),undefined);
  assert.equal(L.legacyBodySlot("Times",130,.822),undefined);
  assert.equal(L.legacyBodySlot("AdvTimes",178,.5),undefined);
  const f=(c,w,fontName="ABCDEF+AdvTimes")=>L._test.legacyGlyph({c,rect:[0,0,w,10],fontSize:10,fontName}).c;
  for(const [c,w,t] of [["Æ",5.52,"fi"],["A\u030a",8.22,"ffi"],["C\u0327",8.22,"ffl"],["Ø",5.52,"fl"],["±",5,"–"]]){
    assert.equal(f(c,w),t);
    assert.equal(f(c,w,"AdvTimes-i"),t);
    assert.equal(f(c,w+1),c);
    assert.equal(f(c,w,"Times"),c);
  }
});
test("interlocking arrows and accents require matching printed boxes",()=>{
  const glyph=(c,x,w,fontName="ABCDEF+AdvP4C4E74")=>({c,u:c,rect:[x,0,x+w,10],fontSize:10,fontName});
  const join=(...gs)=>L._test.joinedSymbols(gs).map(g=>g.c).join("");
  const a=glyph("(",20,10),b=glyph(")",27.5,10);
  assert.equal(join(a,b),"⇔");
  assert.equal(join(a,{...b,fontName:"Roman"}),"()");
  assert.equal(join(a,glyph(")",30,10)),"()");
  assert.equal(join(a,{...b,rotation:1}),"()");
  const accent=glyph("€",5,5,"AdvP4C4E59"),o=glyph("o",5,5,"Body");
  assert.equal(join(accent,o,a,b),"ö⇔");
  assert.equal(join(accent,glyph("o",10,5,"Body")),"€o");
  assert.equal(join(accent,glyph("2",5,5,"Body")),"€2");
  const pair="Fe<sup>2+</sup> ⇔ Fe<sup>3+</sup>";
  const input=T.maskFormulas("The pair "+pair+" was measured.").input;
  assert.ok(!input.includes("⇔") && (input.match(/⟦ZFM/g)||[]).length===1);
});
test("the matching letter of a chemistry list can finish on a separate baseline",()=>{
  function group(end,last){
    const a=line("We used a series of multilayer specimens including "+end,45,400);
    const b={...line(last,45,412,45),equation:true,paragraphEnd:true};
    return L.groupsForPage([a,b],600,800,no).map(b=>b.text).join(" ");
  }
  assert.match(group("Fe/","Al<sub>2</sub>O<sub>3</sub>."),/Fe\/Al<sub>2<\/sub>O/);
  assert.match(group("Ni–Fe–","Cu.<sup>15b</sup>"),/Ni–Fe–Cu\.<sup>15b<\/sup>/);
  assert.doesNotMatch(group("Fe/","x = 45."),/Fe\/x/);
  assert.ok(R.startsMeasurement("0.1 M CaCl2"));
  assert.ok(!R.startsMeasurement("2.1 Measurement method"));
});
test("a superscript citation after a chemical subscript needs both list and height evidence",()=>{
  function group(y,first="Co,<sup>5</sup> and Fe<sub>3</sub>O<sub>4</sub>"){
    const a=line(first,40,70), b={...line("12",260,y,6),size:6,rect:[260,y,266,y+5]};
    const rows=[a,b,line("particles were found.",40,82)];
    R.joinStacks(rows,no,no);
    return rows[0].text;
  }
  assert.match(group(70),/<\/sub><sup>12<\/sup>$/);
  assert.doesNotMatch(group(74),/>12</);
  assert.doesNotMatch(group(70,"The phase Fe<sub>2</sub>"),/>12</);
});
test("interleaved indices keep their printed positions in prose",()=>{
  const upper={...line("The term H<sup>σ</sup>",35,20,50),glyphBoxes:[["σ",80,19,84,24]]};
  const lower={...line("<sub>c</sub>—a magnetic contribution",80,21,150),glyphBoxes:[["c",80.5,26,85,32]]};
  const rows=[upper,lower];
  R.joinStacks(rows,no,no);
  assert.equal(rows[0].text,"The term H<sub>c</sub><sup>σ</sup>—a magnetic contribution");
  const a={...upper,text:"φ<sup>Θ</sup>",glyphBoxes:[["Θ",80,19,84,24]]};
  const b={...lower,text:"<sub>Co2+/Co</sub>is the electrode potential."};
  const potential=[a,b];R.joinStacks(potential,no,no);
  assert.equal(potential[0].text,"φ<sub>Co2+/Co</sub><sup>Θ</sup> is the electrode potential.");
});
test("a repeated variable and its starred threshold require two matching lower indices",()=>{
  function parse(index="eff",offset=0){
    const first={...line("≥*",61,30,18),equation:true,mathExtOnly:true,
      glyphBoxes:[["≥",61,31,66,38],["*",75,29,80,37]]};
    const pair={...line("DD",45,30,30),glyphBoxes:[["D",45,30,50,39],["D",69,30,74,39]]};
    const sub={...line(index,50,35,9),size:6,glyphBoxes:[["e",50,35,53,41]]};
    const tail={...line("<sub>eff</sub>and other effects appear.",75,30,150),
      glyphBoxes:[["e",75+offset,35,79+offset,41]]};
    const rows=[first,pair,sub,tail];R.joinStacks(rows,no,no);
    return rows;
  }
  const a=parse();
  assert.equal(a.length,1);
  assert.equal(a[0].text,"D<sub>eff</sub> ≥ D<sub>eff</sub><sup>*</sup> and other effects appear.");
  assert.ok(!a[0].mathExtOnly && !a[0].equation);
  assert.equal(parse("ext").length,4);
  assert.equal(parse("eff",17).length,4);
  const split="D<sub>e</sub>*<sub>ff</sub>";
  assert.equal(R.repeatedIndex(split),split);
  assert.equal(R.repeatedIndex(split+" and D<sub>eff</sub>"),"D<sub>eff</sub><sup>*</sup> and D<sub>eff</sub>");
});
test("an acronym can confirm a technical name split across two obstructed page edges",()=>{
  const block=(text,x,y)=>({...line(text,x,y,240),rect:[x,y,x+240,y+22],
    lines:[line(text,x,y,240),line("second",x,y+12,240)]});
  const pg=blocks=>({texts:blocks.map(b=>b.text),layout:{width:600,height:800,blocks}});
  const a=block("The instrument uses an Inductively",312,453);
  const b=block("Coupled Plasma (ICP) system to examine ratios.",40,475);
  const first=pg([a,block("Figure 1. SEM at low voltage.",312,708)]);
  const last=t=>pg([block("Figure 2. SEM at high voltage.",40,430),{...b,text:t}]);
  const groups=t=>F.plan([first,last(t)]).groups;
  assert.ok(groups(b.text).some(g=>g.text.includes("Inductively Coupled Plasma")));
  assert.equal(groups(b.text.replace("ICP","PVD")).length,4);
  assert.equal(groups("2.1 Experimental setup").length,4);
  assert.equal(groups("References").length,4);
  const sizes=F.plan([pg([{...a,text:"The measured particle sizes were 18,"},first.layout.blocks[1]]),
    last("25 and 36 nm, respectively.")]).groups;
  assert.ok(sizes.some(g=>g.text.includes("18, 25 and 36 nm")));
});
test("a caption over the next column need not split supporting information or a word",()=>{
  const box=(text,x,y)=>({...line(text,x,y,240),rect:[x,y,x+240,y+33],
    lines:[line(text,x,y,240),line("body",x,y+12,240),line("end",x,y+24,240)]});
  const page=blocks=>({texts:blocks.map(b=>b.text),layout:{blocks,width:600,height:800}});
  const join=(left,right,split=false)=>{
    const a=box(left,312,split?751:700);
    a.lines[2].dehyphenate=split;
    const b=box(right,48,390);
    return F.plan([page([a]),page([b,box("Figure 1. Elemental maps of the particles.",48,330)])]).groups;
  };
  assert.ok(join("This improves adhesion by chemi-","cal binding under load.",true)
    .some(g=>g.text.includes("chemical binding")));
  assert.ok(join("The particles are smaller (Supporting","Information Figure S2). We used microscopy.")
    .some(g=>g.text.includes("Supporting Information Figure")));
  assert.equal(join("The particles are smaller (Supporting","Results from two separate instruments.").length,3);
});
test("same-column equation and author abbreviations continue only into adjacent prose",()=>{
  const groups=(lead,next,y=112)=>{
    const blocks=[lead,next].map((t,i)=>({...line(t,30,i?y:100),lines:[line(t,30,i?y:100)]}));
    return F.plan([{texts:[lead,next],layout:{width:600,height:800,blocks}}]).groups;
  };
  const s="The difference follows from Eqs.",t="(3) and (4) for these grains.";
  assert.equal(groups(s,t)[0].text,s+" "+t);
  assert.equal(groups("The method of Lee et al.","has been used at low temperature.").length,1);
  assert.equal(groups(s,t,151).length,2);
  assert.equal(groups(s,"(3) Results and discussion.").length,2);
});
test("a hyphenated word may finish in a one-line continuation above the right column",()=>{
  const row=(s,x,y,w,num=1)=>({...line(s,x,y,w),rect:[x,y,x+w,y+num*12-3],
    lines:Array.from({length:num},(_,i)=>line(s,x,y+i*12,w))});
  const a=row("The size of the starting pre-",38,674,250,4);
  const b=row("alloyed powder.",312,632,104);
  b.ai={role:"paragraph_title",score:.87};
  const blocks=[a,b,row("This powder is then dispersed in the matrix.",312,644,250,3)];
  const plan=()=>F.plan([{texts:blocks.map(b=>b.text),layout:{width:600,height:800,blocks}}]);
  a.lines.at(-1).dehyphenate=true;
  assert.ok(plan().groups.some(g=>/pre-?alloyed powder\./.test(g.text)));
  b.bold=true;
  assert.equal(plan().groups.length,3);
});
test("a raised citation after an acronym can interrupt justified prose on the same baseline",()=>{
  const a=line("(ABC),<sup>12,13</sup>",318,50,42);
  const b=line("transmission electron microscopy",378,50,165);
  const joined=R.inlineRows([a,b],no,no);
  assert.equal(joined[0].text,a.text+" "+b.text);
  assert.equal(joined.length,1);
  assert.equal(R.inlineRows([a,b],new Set([a]),no).length,2);
  assert.equal(R.inlineRows([a,line(b.text,401,50,130)],no,no).length,2);
});
test("a single-column ruled list retains its original cells across layout passes",()=>{
  const ink={rules:[[40,100,280,.4]],marks:[["?",40,144,280,144.4]]};
  const sample=()=>[line("Table 4",40,74,32),line("Typical material applications",40,86,175),
    line("Transformers",40,103,93),line("Inductive coils",47,114,95),
    line("Magnetic contacts",40,125,104),line("Body text resumes after the table.",40,155,233)];
  const a=sample();
  R.ruledLists(a,600,ink);
  assert.deepEqual(a.filter(l=>l.ruledCell).map(l=>l.text),a.slice(2,5).map(l=>l.text));
  for(const regions of [undefined,[]]){
    L.groupsForPage(a,600,800,no,regions);
    assert.ok(a.slice(2,5).every(l=>l.tableCell));
    assert.ok(a.slice(0,2).every(l=>!l.tableCell));
  }
  for(const mutate of [
    (v,x)=>x.marks.length=0,
    v=>v[0].text="Table 4 shows the results.",
    v=>v[2].text="This is a normal sentence.",
    v=>v[1].text="",
    (v,x)=>x.marks[0][1]=302
  ]){
    const b=sample(),x=structuredClone(ink);
    mutate(b,x);R.ruledLists(b,600,x);
    assert.ok(!b.some(l=>l.ruledCell));
  }
});
test("a publisher toolbar needs several aligned controls, not the word Access",()=>{
  const control=line("ACCESS",50,170,38);
  L.markPublicationIdentifiers([control],800);assert.ok(!control.identifier);
  const strip=[line("Read Online",380,148,55),control,line("Metrics & More",190,170,60),
    line("Article Recommendations",374,170,118)];
  L.markPublicationIdentifiers(strip,800);
  assert.ok(strip.every(l=>l.identifier));
  const body=[line("You can obtain these data by contacting the",42,539),
    line("corresponding author and explaining the request.",42,551)];
  L.markPublicationIdentifiers(body,800);
  assert.ok(body.every(l=>!l.identifier));
});
test("a dropped sample delimiter needs an unambiguous, case-sensitive source label",()=>{
  const restore=load().FulltextTranslation._test.restoreConnectors;
  const a="Samples Ni-10Cr-5W and FeSiCr-30 were tested.";
  assert.equal(restore(a,"测试了Ni10Cr-5W和FeSiCr30。","zh-CN"),"测试了Ni-10Cr-5W和FeSiCr-30。");
  assert.equal(restore(a,"样品Ni10Cr5W。","zh-Hant"),"样品Ni-10Cr-5W。");
  for(const s of ["柔性Ni10Cr5V", "等级FeSiCr30.5", "样品XFeSiCr30", "涂料FeSiCr300",
      "试样FeSiCr30-2", "温度Co30", "系列AB30", "样品Ni10cr5W"])
    assert.equal(restore(a+" Co-30, AB-30.",s,"zh"),s);
  assert.equal(restore(a+" Compare FeSiCr30.","样品FeSiCr30。","zh"),"样品FeSiCr30。");
  assert.equal(restore(a,"Test FeSiCr30","de"),"Test FeSiCr30");
});
test("caption numbers do not absorb an independently printed measurement",()=>{
  const {restoreConnectors:restore,missingDecimals}=load().FulltextTranslation._test;
  const s="Fig. 9 The response for a composite containing 20 wt% powder.";
  assert.equal(restore(s,"图920 wt%粉末的响应。","zh-CN"),"图9 20 wt%粉末的响应。");
  assert.equal(restore("Figure 6. Composites with 60 wt %.","图6.60 wt %复合材料。","zh"),"图6. 60 wt %复合材料。");
  assert.equal(restore("Fig. 5 A film of thickness 3.0 mm.","圖53.0 mm薄膜。","zh-Hant"),"圖5 3.0 mm薄膜。");
  assert.equal(restore(s,"图90 wt%粉末的响应。","zh"),"图90 wt%粉末的响应。");
  assert.equal(restore("Figure 9.1. Data at 20 wt%.","图9.1 数据。","zh"),"图9.1 数据。");
  assert.equal(restore(s,"表920 wt%粉末。","zh"),"表920 wt%粉末。");
  assert.equal(restore("2. Experimental section","2.1 材料","zh"),"2. 实验部分");
  assert.equal(restore("2. Experimental section","2. 实验方法","zh"),"2. 实验方法");
  const {suspiciousBatchPair}=load().FulltextIntegrity;
  assert.ok(suspiciousBatchPair("2. Experimental section","2.1 材料","zh-CN"));
  assert.ok(!suspiciousBatchPair("2.1 Materials","2.1 材料","zh-CN"));
  assert.ok(!suspiciousBatchPair("2.1 Materials","1.5 mm","de"));
  assert.equal(missingDecimals("See Fig. 43.<sup>218</sup>","见图43。"),false);
  assert.equal(missingDecimals("See https: //site.org/doc/10.1234/example","见https://site.org/doc/10.1234/example。"),false);
  assert.ok(missingDecimals("See https: //site.org/doc 8.62 K.","见https://site.org/doc。"));
  const volume=line("Materials Letters 13 (2001) 124–128",230,104,138);
  const body=line("The results in 2010 (2001) 124–128 improved.",33,107);
  L.markPublicationIdentifiers([volume,body],800);
  assert.ok(volume.identifier && !body.identifier);
  assert.ok(missingDecimals("A value of 43.218 m was used.","选用43 m。"));
});
test("raised degrees attach to the matching number without inferring an angle",()=>{
  const chars=[{c:"6",rect:[14,10,19,18],baseline:12,fontSize:10,lineBreakAfter:true}];
  const after=new Map(),op={start:[19,15.5],end:[22.7,15.5],fontName:"Math",em:7};
  assert.equal(R.degreeUnit(chars,new Map(),new Map(),{...op,start:[16,15]},after),false);
  assert.equal(R.degreeUnit(chars,new Map(),new Map(),op,after),true);
  assert.equal(after.get(0).c,"°");
  assert.ok(after.get(0).lineBreakAfter && !chars[0].lineBreakAfter);
});
test("a detached Greek base belongs to a contiguous primed prose run",()=>{
  const values=distance=>[{...line("μ",40,19,6),equation:true},line("″ curves give the dependence.",46+distance,19)];
  const a=values(0),b=values(15),c=values(0);
  R.joinStacks(a,no,no);
  R.joinStacks(b,no,no);
  R.joinStacks(c,new Set([c[0]]),no);
  assert.equal(a[0].text,"μ″ curves give the dependence.");
  assert.equal(a.length,1);
  assert.equal(b.length,2);
  assert.equal(c.length,2);
});
test("translation can go around a figure while respecting the caption and the next heading",()=>{
  const b=(s,y)=>({...line(s,40,y,230),rect:[40,y,270,y+21],lines:[line(s,40,y,230),line("other",40,y+12,230)]});
  const a=b("The curves of all the samples",85),c=b("measured at 300 K show no remanence.",307);
  const figure=b("Figure 6. Magnetic hysteresis loops at 300 K.",270);
  const graphic=[46,112,266,253];
  function groups(blocks,boxes=[graphic]) {
    return F.plan([{layout:{width:600,height:800,blocks,aiArtwork:boxes},texts:blocks.map(o=>o.text)}]).groups;
  }
  const g=groups([a,c,figure]);
  assert.equal(g.length,2);
  assert.equal(g[0].text,a.text+" "+c.text);
  assert.equal(g[1].text,figure.text);
  assert.equal(groups([a,figure,c],[]).length,3);
  assert.equal(groups([a,figure,{...b("Conclusions",293),bold:true},c]).length,4);
  assert.equal(groups([{...a,text:a.text+"."},figure,c]).length,3);
  assert.equal(groups([a,figure,c],[[315,112,545,253]]).length,3);
});
test("a heading above two aligned columns must not interrupt a word at their seam",()=>{
  const title={...line("A study of the microstructure of two samples",40,62,520),bold:true,size:14};
  const a=[line("We prepared a suspension of a",40,208,235),
    line("low concentration of a stable colloid",40,220,235),
    {...line("with randomly dispersed nanopar-",40,232,235),dehyphenate:true}];
  const b=[line("ticles throughout the sample.",316,208,235),line("A second observation followed.",316,220,235)];
  const make=lines=>({...lines[0],rect:[...lines[0].rect.slice(0,3),lines.at(-1).rect[3]],lines,text:lines.map(l=>l.text).join(" ")});
  const plan=blocks=>F.plan([{layout:{width:600,height:800,blocks},texts:blocks.map(b=>b.text)}]);
  const body=[make([title]),make(a),make(b)];
  assert.equal(plan(body).seams.length,1);
  assert.match(plan(body).groups[1].text,/dispersed nanoparticles throughout/);
  body.splice(2,0,make([{...line("Discussion",316,180),bold:true}]));
  assert.equal(plan(body).seams.length,0);
});
test("read only literal slots in a legacy Pi font header",()=>{
  const entries=L._test.piEncodingEntries, decode=L._test.decodeGlyphName;
  const head="/Encoding 256 array\n0 1 255 {1 index exch /.notdef put} for\n";
  const slots=entries(head+"dup 53 /H11005 put\n% dup 52 /H11003 put\ndup 50 /H11002 put\nreadonly def\ncurrentfile eexec\ndup 49 /H11001 put");
  assert.equal(slots.size,2);
  assert.equal(decode(slots.get(53),"ABCDEZ+MathematicalPi-One"),"=");
  assert.equal(decode(slots.get(50),"MathematicalPi-One"),"−");
  assert.equal(decode(slots.get(53),"Ordinary"),undefined);
  assert.equal(entries(head+"dup 53 /H11005 put dup 53 /H11002 put").size,0);
  assert.equal(entries("dup 53 /H11005 put").size,0);
});
test("Type 1 Pi slots depend on both the encoded name and the face",()=>{
  const decode=L._test.decodeGlyphName;
  for(const [font,name,char] of [
    ["MathematicalPi-One","H9254","δ"],["MathematicalPi-One","H9255","ε"],
    ["MathematicalPi-One","H9024","Ω"],["MathematicalPi-One","H11003","×"],
    ["MathematicalPi-One","H11006","±"],["MathematicalPi-One","H11022",">"],
    ["MathematicalPi-Three","H20849","("],["MathematicalPi-Three","H20850",")"],
    ["MathematicalPi-Three","H20853","{"],["MathematicalPi-Three","H20854","}"],
    ["Universal-NewswithCommPi","H11032","′"],["Universal-NewswithCommPi","H11033","″"],
    ["Universal-GreekwithMathPi","H20849","("],["TimesTenGreek-Inclined-ACS","betatwo","β"],
    ["MTMI","Phi1","Φ"],["MTMI","Omega1","Ω"],["AdvMT_MI","C26","ρ"],
    ["AdvTTR","C148","×"],["AdvP4C4E74","C25","≈"],
    ["AdvminionSymbols","equals","="],["AdvminionMathEx","slashbig","/"]]){
    assert.equal(decode("/"+name,"ABCDEF+"+font),char);
    assert.equal(decode("/"+name,"Regular"),undefined);
  }
});
test("lost Pi runs restore parentheses between lowered indices and adjacent primes",()=>{
  const ch=(c,x,script=false)=>({c,rect:[x,20,x+4,28],fontSize:script?7:10,
    baseline:script?20:22,spaceAfter:true});
  const symbol=(operator,x)=>({start:[x,22],end:[x+4,22],fontName:"MathematicalPi-Three",operator,em:10});
  const atoms=[ch("Z",4),ch("n",8),ch("N",16),ch("O",20),ch("3",24,true),ch("2",32,true)];
  L._test.insertPrintedRuns(atoms,[symbol("(",12),symbol(")",28)]);
  assert.equal(atoms.map(g=>g.c).join(""),"Zn(NO3)2");
  assert.ok(!atoms[1].spaceAfter && !atoms[5].spaceAfter);
  const formula=[ch("=",12),ch("/",24),ch(";",40)];
  const ops=[symbol("μ",16),symbol("″",20),symbol("μ",28),symbol("′",32),symbol(")",36)];
  L._test.insertPrintedRuns(formula,ops);
  L._test.insertPrintedRuns(formula,ops.concat(symbol("(",90)));
  assert.equal(formula.map(g=>g.c).join(""),"=μ″/μ′);");
});
test("private ligatures, chemical bonds and mathematical slots are scoped to their subset",()=>{
  const read=(fontName,c)=>L._test.legacyGlyph({fontName,c}).c;
  for(const [family,c,value] of [
    ["AdvOT999035f4+e1","\ue103","fi"],["AdvOTce71c481.I+e1","\ue104","fl"],
    ["AdvOT999035f4+e0","\ue09d","ft"],["AdvOTd3e08a55+e0","\ue0c8","="],["AdvT377","ß","©"],
    ["AdvP43A417","a","α"],["AbcdefAdvP43A417","d","δ"],["AdvP43A417","e","ε"],
    ["AdvP43A417","c","γ"],["AdvP43A417","m","μ"],
    ["AdvPi1","6","×"],["AdvPi1","8","°"],["AdvPi2","w","χ"],["AdvPi3","5","≪"],
    ["AdvEls-ent5","u","′"],["AdvEls-ent5","p","∝"],["AdvEls-ent4","o","<"],
    ["AdvEls-ent5","N","∞"],["AdvEls-ent2","9","|"],["AdvEls-ent6","Q","="],
    ["AdvMacMthSyN","1","∞"],["AdvMacMthSyN","0","′"],["AdvP7DA6","0","″"],
    ["AdvEls-Ent1","-","→"],["AdvEls-Ent1","m","↑"],["ChemBats2",")","="],
    ["AdvChemBats2","F","σ"],["ChemBats2","R","α"],["AdvP4980C","v","<"],
    ["AdvMPi-One","2","−"],["AdvPSMP10","U","Φ"],["AdvPSMP10","r","σ"],
    ["AdvPSMP10","s","τ"],["AdvPSMP10","k","λ"],["AdvPSMP10","x","ω"],
    ["AdvGRTI","e","ε"],["AdvGRTI","m","μ"],["AdvGRTU","p","π"],
    ["AdvP3EAA99","h","θ"],["AdvP3EAA99","l","λ"],
    ["AdvPS4721B4","3","ε"],["AdvPS44A44B","e","–"]]){
    assert.equal(read("ABCDEF+"+family,c),value);
    assert.equal(read("ABCDEF+Regular",c),c);
  }
  assert.equal(read("AdvOT999035f4+e0","\ue0c8"),"\ue0c8");
  assert.equal(L._test.decodeGlyphName("/C6","AdvP4C4E74"),"±");
  assert.equal(L._test.decodeGlyphName("/C6","Body"),undefined);
  const decode=L._test.decodeGlyphName;
  assert.equal(decode("/radical1","MTSY-ACS"),"√");
  assert.equal(decode("/C25","AdvMacMthSyN"),"≈");
  assert.equal(decode("/semicolon","AdvMacMthIt"),",");
  const ext=L._test.extensionShape;
  for(const [label,ch] of [["space","("],["exclam",")"],["period","/"],["C26","{"],["C27","}"],["Z","∫"],["X","∑"]]){
    assert.equal(ext("GKNMOL+AdvP4C4E46","/"+label),ch);
    assert.equal(ext("Text","/"+label),undefined);
  }
  assert.equal(ext("CMEX10","/radicalBigg"),"√");
  assert.equal(decode("/uniE103","ABCDEF+AdvOT999035f4+e1"),"fi");
  assert.equal(decode("/ue104.alt","AdvOTce71c481.I+e1"),"fl");
  assert.equal(decode("/uniE103","ABCDEF+Serif"),"\ue103");
  assert.equal(decode("/parenright","ABCDEF+ChemBats2"),"=");
  assert.equal(decode("/parenright","ABCDEF+Serif"),")");
  assert.equal(decode("/C223","ABCDEF+AdvT377"),"©");
  assert.equal(decode("/C223","ABCDEF+Serif"),undefined);
  for(const f of ["AdvMT_SY","AdvMacMthSyN","AdvP4C4E74"]){
    assert.equal(decode("/onehalf",f),"[");
    assert.equal(decode("/C138",f),"]");
    assert.equal(decode("/p",f),"√");
    assert.equal(read(f,"p"),"√");
    assert.equal(read(f,"½"),"[");
  }
  assert.equal(decode("/C15","AdvMacMthIt"),"ε");
  assert.equal(decode("/C15","AdvMacMthSyN"),"•");
  assert.equal(decode("/equal","AdvMacMthIt"),"/");
  assert.equal(decode("/equal","Body"),"=");
  assert.equal(read("Text","p"),"p");
});
test("restore spaced uncertainty signs only beside real measurements",()=>{
  const digit=(c,x)=>({c,rect:[x,80,x+5,90],baseline:88});
  const op=g=>R.spacedBinary(g,new Map(),[20,88],[26,88],"±",10);
  assert.ok(op([digit("3",12),digit("0",29)]));
  assert.ok(!op([digit("3",12),digit("A",29)]));
  assert.ok(!op([digit("3",12),digit("0",39)]));
});
test("delimiter identities depend on the display subset, never a fixed slot number",()=>{
  const map=L._test.extensionShape;
  for(const font of ["ABCDEF+AdvP4C4E46","ABCDEF+AdvMT_EX","ABCDEF+JgmfwjAdvP4C4E46"]){
    assert.equal(map(font,"/C12"),"|");
    assert.equal(map(font,"/C20"),"[");
    assert.equal(map(font,"/C21"),"]");
  }
  assert.equal(map("MTEX","/vextendsingle"),"|");
  assert.equal(map("CMEX10","/bracketleftBigg"),"[");
  assert.equal(map("Body","/C12"),undefined);
  assert.equal(map("AdvP4C4E74","/C12"),undefined);
  assert.equal(map("AdvP4C4E46","/C120"),undefined);
});
test("opening a correct legacy range retains original glyphs and uses a local copy map",()=>{
  const replay=load().FulltextNative._test.retainedGlyphs;
  const records=[..."13e16"].map((txt,x)=>({txt,x,family:x===2?"ABCDEF+AdvPS44A44B":"Normal"}));
  const glyphs=replay({text:"13–16",size:8},records);
  assert.equal(glyphs[2].as,"–");
  assert.equal(glyphs[2].txt,"e");
  assert.equal(records[2].as,undefined);
  assert.equal(replay({text:"13–18",size:8},records),undefined);
  records[2].family="Ordinary";
  assert.equal(replay({text:"13–16",size:8},records),undefined);
});
test("a society grade at the end of the last author line stays with the byline",()=>{
  for(const suffix of ["Senior Member","Fellow","Life Fellow"]){
    const row=line("B. John Smith<sup>3</sup>, "+suffix+", IEEE",185,118);
    L.markPublicationIdentifiers([row],800);
    assert.ok(row.identifier);
  }
  const prose=line("The original work was conducted by a Fellow, IEEE",50,144);
  L.markPublicationIdentifiers([prose],800);
  assert.ok(!prose.identifier);
});
test("a separately printed ring over A remains a combining mark when copied",()=>{
  const replay=load().FulltextNative._test.retainedGlyphs;
  const input=[..."[A˚]"].map((txt,x)=>({txt,x,family:"Roman"}));
  const result=replay({text:"[\u030aA]",size:8},input);
  assert.equal(result.map(g=>g.as||g.txt).join("").normalize("NFC"),"[Å]");
  assert.equal(input[2].as,undefined);
  assert.ok(!replay({text:"[Â]",size:8},input));
});
test("a missing affiliation star needs a named control slot and accurate byline positions",()=>{
  const replay=load().FulltextNative._test.retainedGlyphs;
  const records=[..."Aa,Bb,\x01,C"].map((txt,x)=>({txt,x,family:"Roman"}));
  const star=records[6];
  Object.assign(star,{hint:"*",family:"ABCDEF+AdvMacms"});
  const row={text:"A<sup>a</sup>, B<sup>b,</sup> , C",identifier:true,size:10,
    glyphBoxes:records.filter(g=>g!==star).map(g=>[g.txt,g.x])};
  assert.equal(replay(row,records)[6].as,"*");
  assert.equal(replay({...row,identifier:false},records),undefined);
  assert.equal(replay({...row,glyphBoxes:[]},records),undefined);
  records[8].x++;
  assert.equal(replay(row,records),undefined);
  records[8].x--;
  star.family="Unknown";
  assert.equal(replay(row,records),undefined);
});
test("separate lower text cannot add glyphs to a table with verified positions",()=>{
  const replay=load().FulltextNative._test.retainedGlyphs;
  const cell=[..."42.6"].map((txt,i)=>({txt,x:2+i*4,baseline:7,family:"Roman"}));
  const caption={txt:"a",x:3,baseline:13,family:"Caption"};
  const records=[...cell,caption];
  const row={text:"42.6",rect:[1,0,19,10],tableCell:true,size:10,glyphBoxes:cell.map(g=>[g.txt,g.x])};
  assert.equal(replay(row,records).map(g=>g.txt).join(""),"42.6");
  assert.equal(replay({...row,tableCell:false},records),undefined);
  assert.equal(replay({...row,text:"41.6"},records),undefined);
  caption.baseline=11;
  assert.equal(replay(row,records),undefined);
  caption.baseline=13;
  caption.family="Roman";
  assert.equal(replay(row,records),undefined);
});
test("split or interleaved Arrhenius denominators pair with the full numerator",()=>{
  const glyphs=(s,x,y)=>[...s].map((c,i)=>[c,x+i*4,y,x+i*4+4,y+6]);
  const top=glyphs("−132±16",61,90), low=glyphs("RT",71,97);
  const tail=line("kJ/mol) at elevated temperature.",91,92);
  const a={...line("exp( <sup>−132±16</sup>",40,92,49),glyphBoxes:[...glyphs("exp(",42,92),...top]};
  const b={...line("RT",71,97,8),size:7,glyphBoxes:low};
  const lines=[a,b,tail];
  R.joinStacks(lines,no,no);
  assert.equal(lines.length,1);
  assert.equal(lines[0].text,"exp((−132±16)/RT kJ/mol) at elevated temperature.");
  const wrapped=[{...a,text:"0.3 exp( <sup>−132</sup><sub>RT</sub><sup>±16</sup>",
    glyphBoxes:[...top.slice(0,4),...low,...top.slice(4)]},line("kJ/mol) at 900 K.",40,105)];
  R.joinStacks(wrapped,no,no);
  assert.equal(wrapped[0].text,"0.3 exp((−132±16)/RT");
  const mixed=[{...a,text:"0.3 exp( <sup>−132</sup><sub>RT</sub><sup>±16</sup>",glyphBoxes:[...top,...low]},
    line("kJ/mol) at 900 K.",40,105)];
  const different=[{...mixed[0],text:mixed[0].text.replace("±16","±26")},mixed[1]];
  R.joinStacks(mixed,no,no);
  R.joinStacks(different,no,no);
  assert.equal(mixed[0].text,"0.3 exp((−132±16)/RT");
  assert.match(different[0].text,/<sup>±26/);
  const unrelated=[a,{...b,glyphBoxes:glyphs("RT",120,97)},tail];
  R.joinStacks(unrelated,no,no);
  assert.equal(unrelated.length,3);
});
test("a wrapped institutional address stays with indexed names and excludes the abstract",()=>{
  const rows=[
    line("A Study of Magnetic Measurements",42,64),
    line("J P Lee<sup>1,2</sup>, M S Hall<sup>2</sup>, Y Lin<sup>1</sup> and",42,88),
    line("H K Park<sup>2</sup>",42,100),
    line("<sup>1</sup>Laboratory of Applied Measurements, Faculty of Physics,",42,113),
    line("Example University, New City, 123456",42,125),
    line("Abstract",42,149),
    line("The temperature was measured repeatedly.",42,161)
  ];
  L.markPublicationIdentifiers(rows,800);
  assert.deepEqual(rows.map(l=>!!l.identifier),[false,true,true,true,true,false,false]);
});
test("a citation in running text at a column edge is not a journal byline",()=>{
  for(const text of ["Park et al. [42] first showed this.","A. Zhang et al. measured the field.",
      "Meyer et al.24,35 reported similar effects."]){
    const rows=[line(text,42,35),line("LEE et al.: A SHORT RUNNING TITLE",41,760)];
    L.markPublicationIdentifiers(rows,800);
    assert.ok(!rows[0].identifier && rows[1].identifier);
  }
});
test("biographies after a bibliography include membership grades and wrapped appointments",()=>{
  const rows=[line("References",42,100),line("[1] A. Li, A short title, 2012.",42,119),
    line("[2] B. Lee, A second title, 2013.",42,131),
    line("Ming He was born in Tokyo, Japan.",42,172),
    line("He received the Ph.D. degree at the",42,184),
    line("University of Testing in 2003.",42,196),
    line("Eve Hill (M’81–SM’01–F’03) received the",316,72),
    line("B.S. and M.S. degrees in physics.",316,84),
    line("From 2002 to 2010, she held a position at the",324,96),
    line("University of Testing, Example City.",316,108),
    line("E-mail: contact@example.org",316,120)];
  L.markPublicationIdentifiers(rows,800);
  const {kept}=L.referenceLines(rows,600,800);
  assert.deepEqual([...kept].map(l=>l.text),rows.slice(1,3).map(l=>l.text));
  assert.ok(rows.slice(3,-1).every(l=>l.biography && !l.identifier));
  assert.ok(!rows.at(-1).biography && rows.at(-1).identifier);
});
test("running bibliographic headers and rights notices stop at the next paragraph",()=>{
  const rows=[line("A.B. Rao et al. / Journal of Materials 71 (2014) 55–71",160,73),
    line("Relative permeability after annealing",54,126),
    line("The specimens showed the highest loss.",54,262),
    line("& 2014 Elsevier B.V. All rights reserved.",54,274),
    line("All rights reserved. No part of this paper may be reproduced.",54,756),
    line("www.example.org. (ID: 192.0.2.1, Location)",54,769)];
  L.markPublicationIdentifiers(rows,800);
  assert.deepEqual(rows.map(l=>!!l.identifier),[true,false,false,true,true,true]);
  const panel=["Academic Editor: Ming","Lee","Copyright: © 2022 by the authors.",
    "Licensee MDPI, Basel, Switzerland.","This article is an open access article",
    "distributed under the terms of the","Creative Commons Attribution",
    "(CC BY) license (https://","creativecommons.org/licenses/by/","4.0/).",
    "Abstract","The heat capacity was measured."].map((s,i)=>line(s,35,390+14*i));
  L.markPublicationIdentifiers(panel,800);
  assert.ok(panel.slice(0,-2).every(l=>l.identifier));
  assert.ok(panel.slice(-2).every(l=>!l.identifier));
});
test("a journal cover retains names, citation and link while translating its actual title",()=>{
  const rows=["Example Letters","ISSN: 1234-5678 (Print) Journal homepage: www.example.org",
    "Magnetic Properties of Films","A. B. Jones & C. D. Lee","To cite this article: A. B. Jones",
    "and C. D. Lee, Example Letters, 30, 2020","To link to this article: https://doi.org/10.1000/example",
    "View related articles"].map((s,i)=>line(s,70,[43,110,180,249,304,318,345,471][i]));
  L.markPublicationIdentifiers(rows,800);
  assert.deepEqual(rows.map(l=>!!l.identifier),[true,true,false,true,true,true,true,true]);
});
test("a copyright overprint after the abstract is retained without dropping the last sentence",()=>{
  const last="The specimen was stable.",s=last+" <sup>C</sup>© 2019";
  const glyphBoxes=Array.from(T.plain(s).replace(/\s/g,""),(c,i)=>[c,10+i*4,71,14+i*4,81]);
  const rows=[{...line(s,10,71),glyphBoxes},line("AIP Publishing LLC. [https://doi.org/10.1234/example]",10,83)];
  L.markPublicationIdentifiers(rows,800);
  assert.equal(rows.length,3);
  assert.equal(rows[0].text,last);
  assert.ok(!rows[0].identifier && rows[1].identifier && rows[2].identifier);
  assert.ok(rows[0].rect[2]<=rows[1].rect[0]);
});
test("indented bibliography entries cover leftward continuation lines but stop before an appendix",()=>{
  for(const heading of ["References and Notes","Notes & References","References"]){
    const a=[line(heading,42,290),line("(1) Rao, H.; Smith, E. A short title.",60,312),
      line("Sample Journal 2019, 7, 10.",42,324),line("(2) Li, B.; Gao, D. Another title.",60,336),
      line("Sample Journal 2018, 1, 1.",42,348),line("Appendix",42,362),line("This paragraph is prose.",42,374)];
    const {kept}=L.referenceLines(a,600,800);
    assert.deepEqual(a.map(l=>kept.has(l)),[false,true,true,true,true,false,false]);
  }
  assert.ok(!T.isReferencesHeading("References to electronic transport are given below."));
});
test("a separately painted low index rejoins a power only in running text",()=>{
  function rows(x){
    const a=line("The scale is D<sup>6</sup>",30,90,67);
    a.glyphBoxes.push(["6",94,87,97,93]);
    const b=line("<sub>av</sub> [4] in this model.",x,91,96);
    b.glyphBoxes=[["a",x,95,x+3,101]];
    const r=[a,b];R.joinStacks(r,no,no);return r;
  }
  const merged=rows(94);
  assert.equal(merged.length,1);
  assert.equal(merged[0].text,"The scale is D<sub>av</sub><sup>6</sup> [4] in this model.");
  assert.equal(rows(137).length,2);
});
test("a raised prime does not swallow a printed sign at the end of a column",()=>{
  const glyph=(c,x,y=80,size=10)=>({c,rect:[x,y-2,x+4,y+size],baseline:y,fontSize:size});
  const a=[glyph("ε",62),glyph("r",66,78,7),glyph("′",70,84,7),glyph("j",14,68)];
  const gap={start:[78,80],end:[85,80],operator:"−",em:10,fontName:"Symbol"};
  const tail=new Map();
  assert.equal(R.primeOperator(a,new Map(),tail,gap,g=>g.c),true);
  assert.equal(tail.get(2).c,"−");assert.equal(tail.get(2).lineBreakAfter,true);
  assert.equal(R.primeOperator(a,new Map(),new Map(),{...gap,start:[41,80]},g=>g.c),false);
  assert.equal(R.primeOperator(a,new Map([[2,false]]),new Map(),gap,g=>g.c),false);
});
test("display grouping leaves the transmission-line sentence and the equation lead in prose",()=>{
  const a=line("The model is based on the transmission line",34,150);
  const tail={...line("theory [8],",34,162,49),equation:true};
  const expr={...line("Z = a+b",34,181,60),equation:true};
  const num=line("(2)",263,181,15);
  R.resolveProse([a,tail,expr,num],no,no,[num]);
  assert.equal(tail.equation,false);
  assert.equal(expr.equation,true);
  const fenced={...tail,equation:true};
  R.resolveProse([a,fenced,expr,num],new Set([fenced]),no,[num]);
  assert.equal(fenced.equation,true);
});
test("an extension roof accepts a decoded hook only when it joins the entire inline root",()=>{
  const run=(mark,shift=0)=>{
    const lead={...line("The larger Re ffiffiffi",40,21,79),
      glyphBoxes:[["e",95,21,99,30],["ffi",107,15,111,22],["ffi",111,15,115,22],["ffi",115,15,119,22]]};
    const rows=[lead,line("με",108,21,11),line(mark,99+shift,15,8),line("requires less thickness.",123,21)];
    R.joinStacks(rows,no,no);
    return rows;
  };
  for(const hook of ["p","√"])assert.equal(run(hook)[0].text,"The larger Re√(με) requires less thickness.");
  assert.equal(run("√",6).length,4);
  const lead=line("The first and second peaks,",40,5);
  const tail={...line("and the third for √(με).",40,8),inlineStack:true,proseTail:true};
  tail.rect[3]=26;
  assert.equal(L.groupsForPage([lead,tail],600,800,no).length,1);
  const split=L.groupsForPage([{...lead,text:"Measurement was completed."},tail],600,800,no);
  assert.equal(split.length,2);
  assert.equal(split[1].text,tail.text);
  assert.ok(split[0].box[3]<=split[1].box[1]);
  const shadow={...tail,rect:tail.rect.map(v=>v+.25)};
  assert.equal(L.groupsForPage([tail,shadow],600,800,no).length,1);
});
test("a final parenthetical diameter pair belongs to its preceding measurement",()=>{
  const a=line("The powder was pressed into toroidal samples",41,85);
  const b={...line("(Φ<sub>out</sub>:7 mm, Φ<sub>in</sub>:3.5 mm).",41,97,120),equation:true,paragraphEnd:true};
  const groups=L.groupsForPage([a,b],600,800,no);
  assert.equal(groups.length,1);
  assert.ok(groups[0].text.includes("3.5 mm"));
  assert.ok(!b.equation);
});
test("a broken radical has to meet its own radicand on the same baseline",()=>{
  const a=line("The recorded value was √̅̃μ̅",20,80,101);
  const b=line("(ω) under the same conditions.",122,80,100);
  const merged=R.inlineRows([a,b],no,no);
  assert.equal(merged.length,1);assert.equal(merged[0].text,"The recorded value was √μ̃(ω) under the same conditions.");
  assert.equal(R.inlineRows([a,b],new Set([a]),no).length,2);
  assert.equal(R.inlineRows([a,{...b,rect:[122,90,222,99]}],no,no).length,2);
});
test("a badge letter over a symbol is retained and does not squeeze the translated heading",()=>{
  const icon=line("*",23,80,12);icon.rect[3]=92;
  const label=line("S Supporting Information",26,82,107);
  label.glyphBoxes=[["S",26,83,30,89],["S",39,82,44,91],["u",44,82,49,91]];
  const b=L.groupsForPage([icon,label],600,800,no);
  assert.equal(b.length,1);assert.equal(b[0].text,"Supporting Information");
  assert.equal(b[0].box[0],39);assert.ok(b[0].box[3]-b[0].box[1]>10);
  assert.equal(T.label(b[0].text,"zh-CN"),"补充材料");
  assert.equal(R.inlineRows([label],no,no)[0],label);
});
test("an oversized section marker leaves room for the bold subheading beneath it",()=>{
  const square={...line("■",50,315,10),size:32,mathExtOnly:true,rect:[50,315,60,345]};
  const title={...line("RESEARCH DATA",66,324,120),size:10.5,bold:true};
  const sub={...line("Data Availability Statement",50,338,118),size:9.5,bold:true};
  const blocks=L.groupsForPage([square,title,sub,line("Results are available on request.",50,350)],600,800,no);
  const b=blocks.find(g=>g.text===sub.text);
  assert.ok(b && b.box[3]-b.box[1]>=10 && b.box[1]>=335);
  assert.deepEqual(square.rect,[50,315,60,345]);
});
test("a byline subheading between an author directory and two address lines is kept",()=>{
  const heading={...line("AUTHOR INFORMATION",66,405),identifier:true};
  const authors={...line("Authors",50,510),bold:true};
  const note={...line("Author Contributions",50,690),bold:true};
  const rows=[heading,authors,{...line("A. Brown – National Institute",60,522),identifier:true},
    {...line("Materials Laboratory, Bath, UK",70,534),identifier:true},note,line("We designed the experiments.",50,702)];
  L.markPublicationIdentifiers(rows,800);
  assert.ok(authors.identifier && !note.identifier);
});
test("protect table cells and give sidebar keywords independent rows with a consistent width",()=>{
  const ls=["Keywords:","Nanoparticles","Soft magnets","Absorption loss"].map((s,i)=>line(s,40,210+12*i,s.length*4));
  const map=R.keywordRows(ls,600,no,no);
  assert.equal(map.size,4);assert.equal(new Set(map.values()).size,1);
  assert.equal(R.keywordRows(ls,600,new Set([ls[2]]),no).size,0);
  assert.equal(R.keywordRows([...ls,line("Other words",83,223)],600,no,no).size,0);
});
test("a bibliography can end with two unnumbered lines on the last page",()=>{
  const previous={number:91,format:"(",size:9};
  const run=[line("High-temperature data. J. Mater. Chem. C 2021,",44,59),
    line("9, 211–216.",44,71),line("Additional information",44,105)];
  const {kept,continuation}=L.referenceLines(run,600,800,previous);
  assert.deepEqual([...kept],run.slice(0,2));
  assert.equal(continuation,undefined);
  assert.equal(L.referenceLines(run,600,800).kept.size,0);
  const prose=[line("Measurements from the year 2021,",44,59),run[1]];
  assert.equal(L.referenceLines(prose,600,800,previous).kept.size,0);
});
test("narrow sidebars use a bounded license or DOI to keep the original type",()=>{
  const lane=(s,y)=>({...line(s,42,y,108),size:7});
  const tag=(s,y)=>({...line(s,42,y,33),size:5.4});
  const ls=[tag("CITATION",410),lane("Doe and Smith (2021) Title",421),
    lane("doi: 10.1234/example",432),tag("COPYRIGHT",450),lane("© 2021 Doe and Smith.",461),
    lane("Creative Commons Attribution",472),lane("In accordance with these terms.",483),
    line("A dielectric material was measured.",220,494)];
  L.markPublicationIdentifiers(ls,800);
  assert.ok(ls.slice(0,-1).every(l=>l.identifier));
  assert.ok(!ls.at(-1).identifier);
  const single=[tag("CITATION",410),lane("We found new materials.",421)];
  L.markPublicationIdentifiers(single,800);
  assert.ok(!single.at(-1).identifier);
});
test("permission statements can wrap around a badge without swallowing body text",()=>{
  const license=[line("This work is licensed under a Creative Commons Attribution license.",80,400,245),
    line("Other contributions are included,",80,412,245),
    line("unless otherwise indicated.",30,424,295),
    line("Visit http://creativecommons.org/licenses/by/4.0/",30,436,253),
    line("This section reports additional data.",30,448,230)];
  L.markPublicationIdentifiers(license,800);
  assert.ok(license.slice(0,4).every(l=>l.identifier));
  assert.ok(!license[4].identifier);
  const cover=[line("Journal of Materials is copyrighted by the publisher.",50,72),
    line("Redistribution of journal material is subject to a license.",50,84),
    line("An experiment was conducted.",50,96)];
  L.markPublicationIdentifiers(cover,800);
  assert.ok(cover[0].identifier && cover[1].identifier && !cover[2].identifier);
  const wrapped=["This article is an open access article","under the Creative Commons",
    "Attribution (CC BY) license","(https://creativecommons.org/","licenses/by/4.0/).",
    "The samples are prepared."].map((s,i)=>line(s,44,520+12*i,145));
  L.markPublicationIdentifiers(wrapped,800);
  assert.ok(wrapped.slice(0,5).every(l=>l.identifier));
  assert.ok(!wrapped[5].identifier);
  const terms=["This is an open access article under the terms of the Creative Commons",
    "Attribution License, which permits use provided the work is properly cited.",
    "The experiment was repeated."].map((s,i)=>line(s,38,422+12*i));
  L.markPublicationIdentifiers(terms,800);
  assert.ok(terms[0].identifier && terms[1].identifier && !terms[2].identifier);
  const notice=["© 2024 The Author(s). Physics published by A Press",
    "Ltd. This is an open access article under the Creative",
    "Commons Attribution License, which permits use",
    "provided the original work is properly cited.",
    "At high temperature the alloy changes phase."].map((s,i)=>line(s,38,660+12*i));
  L.markPublicationIdentifiers(notice,800);
  assert.ok(notice.slice(0,4).every(l=>l.identifier));
  assert.ok(!notice[4].identifier);
});
test("normalizing scientific components preserves labels, quantities and unrelated indices",()=>{
  const s="Aʹ, ɛʺ/ɛʹ, μ′<sub>r</sub>ʹ, μ<sub>r</sub>′ and 23 µm.";
  const expected="Aʹ, ε″/ε′, μ″<sub>r</sub>, μ<sub>r</sub>′ and 23 µm.";
  assert.equal(T.componentPrimes(s),expected);
  assert.equal(T.componentPrimes(expected),expected);
  assert.equal(T.componentPrimes("G′<sub>n</sub>′"),"G′<sub>n</sub>′");
});
test("chart legends containing only material codes stay on the original layer",()=>{
  assert.ok(T.isSymbolLabel("Fe Co FeCo FeSi FeNi"));
  assert.ok(T.isSymbolLabel("FeCo@CF-25 FeCo@CF-35 FeCo@CF-50"));
  assert.ok(T.isSymbolLabel("' FeCo@CF-25 '' FeCo@CF-25 ' FeCo@CF-35 '' FeCo@CF-35"));
  assert.equal(T.isSymbolLabel("Fe Co and other elements"),false);
  assert.equal(T.isSymbolLabel("Samples CF-25 CF-35"),false);
});
test("a split protocol and DOI are protected together, standalone identifiers stay native",()=>{
  const ls=[{...line("Related data are available at https://",53,355),paragraphEnd:true},
    line("doi.org/10.1234/abc.123.",40,367,135),line("doi.org/10.1234/other",40,419,141)];
  L.markPublicationIdentifiers(ls,800);
  const groups=L.groupsForPage(ls,600,800,no);
  assert.equal(groups.length,1);
  assert.equal(groups[0].text,"Related data are available at https://doi.org/10.1234/abc.123.");
  assert.ok(!T.maskFormulas(groups[0].text).input.includes("https:"));
  assert.ok(ls[2].identifier);
});
test("repeated running titles stay in the original font without removing ordinary body lines",()=>{
  const name="Journal of Physical Measurements";
  const group=(text,y)=>({...line(text,52,y),lines:[line(text,52,y)]});
  const pages=[1,2,3,4].map(i=>{
    const blocks=[group(name+" "+i,20),group(name,220),group(i<=2?"An unusual subtitle":"Different "+i,763)];
    return {texts:[...blocks.map(b=>b.text),"an unplaced tail"],layout:{height:800,blocks}};
  });
  const first=pages[0].layout.blocks[0].lines[0];
  F.keepRunningTitles(pages);
  assert.ok(first.identifier);
  assert.deepEqual(Array.from(pages[0].texts),[name,"An unusual subtitle","an unplaced tail"]);
  assert.equal(pages[3].layout.blocks.length,2);
  assert.equal(pages[3].layout.blocks[0].text,pages[3].texts[0]);
});
test("alternate running titles on a short paper stay native only at the same position",()=>{
  const pages=["Main title", "X Zhang et al", "Sample synthesis and structure", "X Zhang et al",
    "Sample synthesis and structure"].map((s,i)=>{
      const top={...line(s,50,72),lines:[line(s,50,72)]};
      const body={...line(s,50,210),lines:[line(s,50,210)]};
      return {texts:[s,s],layout:{height:800,width:600,blocks:[top,body]}};
    });
  F.keepRunningTitles(pages);
  assert.equal(pages[2].texts.length,1);
  assert.equal(pages[2].layout.blocks[0].rect[1],210);
  assert.equal(pages[0].texts.length,2);
});
test("baseline dots between two subscript digits belong to the atomic fraction",()=>{
  const split="Fe<sub>62</sub>.<sub>5−x</sub>Co<sub>x</sub>Si<sub>14</sub>.<sub>5</sub>B";
  const fixed="Fe<sub>62.5−x</sub>Co<sub>x</sub>Si<sub>14.5</sub>B";
  assert.equal(T.joinIndexFragments(split),fixed);
  assert.equal(T.joinIndexFragments(fixed),fixed);
  assert.equal(T.maskFormulas("The alloy "+split+" was studied.").input,"The alloy ⟦ZFM0⟧ was studied.");
  for(const v of ["Zz<sub>2</sub>.<sub>1</sub>","Fig<sub>1</sub>.<sub>2</sub>",
    "Fig<sub>4</sub>.<sup>5</sup>","Co<sub>2</sub>. <sub>4</sub>","x<sub>6</sub>.<sub>5</sub>"])
    assert.equal(T.joinIndexFragments(v),v);
});
test("a numbered caption without Fig. can continue under an indented text column",()=>{
  const a={...line("11 Effect of temperature on the coercivity",52,381),paragraphEnd:true};
  const b={...line("of the test materials at room temperature.",71,394,201),paragraphEnd:true};
  assert.equal(L.groupsForPage([a,b],600,800,no).length,1);
  assert.equal(L.groupsForPage([{...a,text:"11 Detailed test conditions."},b],600,800,no).length,2);
});
test("caption credits can finish a hanging title, but may not turn a row into a sentence",()=>{
  const start={...line("6 a variation of permeability in",42,350),paragraphEnd:true};
  const tail={...line("Fe–Co alloys (reprinted from Ref. 3)",62,362,166),paragraphEnd:true};
  assert.equal(L.groupsForPage([start,tail],600,800,no).length,1);
  const peer=line("Density",237,362,42);
  assert.equal(L.groupsForPage([start,tail,peer],600,800,no)[0].lines.length,1);
  const title={...line("Table 3 Variation of alloy density",42,350,255),paragraphEnd:true};
  const credit=line("with temperature (reprinted",92,362,205);
  const rows=[title,credit,line("from Ref. 22 with permission)",92,374,191),
    line("Density",42,398,65),line("Temperature",164,398,81)];
  const gs=L.groupsForPage(rows,600,800,no,[{role:"table",rect:[42,360,297,524],score:.96}]);
  assert.equal(gs[0].lines.length,3);
  assert.ok(!gs[0].text.includes("Temperature"));
  assert.ok(rows.at(-1).tableCell);
});
test("a justified caption may be extracted word by word next to a running footer",()=>{
  const run=tail=>{
    const ls=[line("7 Magnetic",40,706,71),line("properties",131,706,62),line("of",213,706,12),
      line("alloys",245,706,32),line("with different grain sizes",60,719,217),line(tail,60,732,216),
      line("©1991, Society of Physics)",60,745,180),line("©2022 Publisher",40,777,108)];
    for(const l of ls.slice(0,4))l.paragraphEnd=true;
    L.markPublicationIdentifiers(ls,800);
    const blocks=L.groupsForPage(ls,600,800,no);
    return [ls,blocks];
  };
  const [ls,blocks]=run("at high field (reprinted from Ref. 8,");
  assert.ok(blocks[0].text.includes("properties of alloys with different grain sizes"));
  assert.ok(blocks[0].text.endsWith("©1991, Society of Physics)"));
  assert.ok(ls.at(-1).identifier);
  assert.equal(run("at high field without any attribution.")[1][0].lines.length,1);
});
test("a wrapped negative value and a hyphenated alloy grade retain their signs",()=>{
  const join=(left,right)=>L.groupsForPage([
    {...line(left,35,106,220),dehyphenate:true},line(right,35,118,190)
  ],600,800,no).map(b=>b.text).join("");
  assert.match(join("The minimum recorded loss was -","20 dB in the experiment."),/was -20 dB/);
  assert.match(join("Measurements on the alloy Fe-","35Co were repeated."),/Fe-35Co/);
  assert.match(join("An unusual distribution of nanopar-","ticles was observed."),/nanoparticles/);
});
test("a superscript and a subscript are a fraction only with a matching printed rule",()=>{
  const make=()=>({...line("Proportional to <sub>ω</sub><sup>1</sup>.",30,200,154),
    glyphBoxes:[["ω",121,206,125,212],["1",121.3,200,124.7,206]],rect:[30,200,184,212]});
  const a=make(),b=make(),d=make(),e=make();
  const ink={marks:[["cap",121,205.6,125,206]]};
  R.inlineFractions([a],ink);
  assert.equal(a.text,"Proportional to 1/ω.");
  assert.equal(a.ruleRects.length,1);
  R.inlineFractions([b],{marks:[]});
  d.glyphBoxes[1][1]-=4;
  R.inlineFractions([d],ink);
  e.tableCell=true;
  R.inlineFractions([e],ink);
  for(const q of [b,d,e])assert.equal(q.text,make().text);
  const f={...make(),text:"The factor is 2.8 <sup>MHz</sup><sub>Oe</sub>.",
    glyphBoxes:[["M",122,200,126,205],["H",126,200,130,205],["z",130,200,134,205],
      ["O",124,206,128,212],["e",128,206,132,212]]};
  R.inlineFractions([f],{rules:[[122,205.5,134,.4]]});
  assert.equal(f.text,"The factor is 2.8 MHz/Oe.");
});
test("only a decoded stack in a translated radical consumes a full-width fraction bar",()=>{
  const a={...line("The result is √(x/(y+z)).",10,100),inlineStack:true,rect:[10,100,180,132],
    glyphBoxes:[["ffi",45,100,51,106],["ffi",51,100,57,106],["x",49,107,53,115],
      ["y",45,119,49,128],["+",49,119,53,128],["z",53,119,57,128]]};
  R.inlineFractions([a],{marks:[["frac",45,116,57,116.3],["frac",45,129,150,129.4]]},true);
  assert.deepEqual(Array.from(a.ruleRects[0]),[45,116,57,116.3]);
  assert.equal(a.ruleRects.length,1);
});
test("a legacy AMS relation is scoped to its printed font",()=>{
  const decode=fontName=>L._test.legacyGlyph({c:"6",fontName}).c;
  assert.equal(decode("ABCDEF+AdvPSMSAM10"),"≤");
  assert.equal(decode("AdvP80675"),"±");
  assert.equal(decode("Times-Roman"),"6");
});
test("hanging table titles retain alloy ranges without absorbing the grid",()=>{
  const grouped=(tail,extra=[])=>L.groupsForPage([
    {...line("Table 12 Properties of high-purity Fe–(15–",42,74,260),paragraphEnd:true,dehyphenate:true},
    {...line(tail,92,86,61),paragraphEnd:true},...extra],600,800,no,
    [{role:"table",rect:[42,85,302,255],score:.95}]);
  const gs=grouped("35)Co alloys",[line("Property",42,110,47),line("Results",190,110,45)]);
  assert.equal(gs[0].text,"Table 12 Properties of high-purity Fe–(15–35)Co alloys");
  assert.equal(gs[0].lines.length,2);
  assert.equal(grouped("35)Co alloys",[line("Cooling",190,86,48)])[0].lines.length,1);
  assert.equal(grouped("35.95")[0].lines.length,1);
});
test("a centered table title below a standalone label remains translatable",()=>{
  const rows=[line("Table 3",270,100,44),
    {...line("Magnetic properties of the tested alloys",179,111,226),paragraphEnd:true},
    line("Density",182,132,42),line("Temperature",300,132,86)];
  const gs=L.groupsForPage(rows,600,800,no,[{role:"table",score:.9,rect:[170,121,410,230]}]);
  assert.ok(gs.some(b=>b.text.includes("tested alloys")));
  assert.ok(!rows[1].tableCell && rows[2].tableCell && rows[3].tableCell);
});
test("a decimal with a unit continues the paragraph, actual numbered headings stay separate",()=>{
  for(const v of ["6.8 GHz at a thickness","15.3 GHZ by coupling","217.36 MPa loads","14.6 Oe.","2.4 μm"])assert.ok(R.startsMeasurement(v),v);
  for(const v of ["6.8 General methods","3.6. Static properties","2.5 Absorption","3.1 Morphology"])assert.ok(!R.startsMeasurement(v),v);
  const groups=s=>L.groupsForPage([line("The measured bandwidth was",18,70),line(s,18,82)],600,800,no);
  assert.equal(groups("6.8 GHz at a thickness of two millimeters.").length,1);
  assert.equal(groups("6.8 General methods").length,2);
  const a={...line("4. The saturation magnetization of the powders milled",36,45,250),paragraphEnd:true};
  const b=line("for 45 h was lower than that of the precursor.",47,56,239);
  assert.equal(L.groupsForPage([a,b],600,800,no).length,1);
  assert.equal(L.groupsForPage([{...a,bold:true},b],600,800,no).length,2);
});
test("font-specific mappings cannot change ordinary zero or a byte in a different subset",()=>{
  assert.ok(L.texMinus("GEXWYF+TeX_CM_Maths_Symbols",0));
  assert.ok(!L.texMinus("GEXWYF+TeX_CM_Maths_Symbols",1));
  assert.ok(!L.texMinus("GEXWYF+CharisSIL",0));
  assert.equal(L._test.decodeGlyphName("/C29","ABCDEF+AdvP4C4E74"),"≫");
  assert.notEqual(L._test.decodeGlyphName("/C29","Times"),"≫");
});
test("a resized solid Type 3 minus is distinct from a stripe, fraction rule or corrupted bitmap",()=>{
  const minus=(a,x,y,w,h,bits)=>Buffer.from(a+" 0 "+x+" "+y+" "+(x+w)+" "+(y+h)+" d1\nq\n"+
    w+" 0 0 "+h+" "+x+" "+y+" cm\nBI\n/W "+w+"\n/H "+h+
    "\n/BPC 1\n/IM true\nID\n"+bits+"\nEI\nQ\n","latin1");
  const ok=L._test.bitmapMinus;
  assert.ok(ok(minus(43,5,12,32,3,"\0".repeat(12))));
  assert.ok(ok(minus(60,6,18,48,4,"\0".repeat(24))));
  assert.ok(!ok(minus(43,5,12,32,3,"\0".repeat(11)+"\x01")));
  assert.ok(!ok(minus(43,5,0,32,3,"\0".repeat(12))));
  assert.ok(!ok(minus(43,5,12,32,3,"\0".repeat(10))));
  assert.ok(!ok(minus(43,5,12,32,12,"\0".repeat(48))));
});
test("a lead-in before a path-drawn inline equation can be translated without replacing its operator",()=>{
  const a=line("where Z<sub>0</sub> <sub>=</sub>",20,45,58);
  a.glyphBoxes=Array.from("whereZ0=",(c,i)=>{
    const x=20+i*6+(i>4?4:0);
    return [c,x,45,x+5,54];
  });
  const b=line("is the impedance of free space",166,45,130);
  const blocks=L.groupsForPage([a,b],600,790,no);
  assert.equal(blocks[0].text,"where");assert.ok(blocks[0].box[2]<a.glyphBoxes[5][1]);
  assert.equal(blocks.at(-1).text,b.text);
  assert.equal(T.label("where","zh-CN"),"其中");
  assert.equal(T.label("where the value is","zh-CN"),undefined);
});
test("protect a split reaction or mass formula only with independent printed operators",()=>{
  const number=line("(1)",548,125,13);
  function check(s,ops,labels=[number],cell=false) {
    const formula=line(s,335,105,211);
    R.protectSplitDisplays([...ops,formula,number],cell?new Set([formula]):no,no,labels);
    return formula.equation;
  }
  const sign=line("R= −",355,105,37),minus=line("−",440,105,7);
  const eq="wt % (1 wt % filler wt % solvent) 1.5 (Fe O )";
  assert.ok(check(eq,[sign,minus]));
  assert.ok(check("Ni(CH COO) 2OH Ni(OH) 2CH COO",[line("=",423,105,7),line("+",467,105,7)]));
  assert.ok(!check(eq,[sign,minus],[]));
  assert.ok(!check(eq,[sign,minus],[number],true));
  assert.ok(!check(eq,[sign,line("−",440,119,7)]));
  assert.ok(!check("Figure 4. (1 wt % filler and 9 wt % solvent)",[sign,minus]));
  assert.ok(!check("The mass of the carbon and water",[sign,minus]));
});
test("a chemical object can finish prose but a numbered equation cannot",()=>{
  const a=line("The particles were synthesized with",10,80);
  const b={...line("Fe<sub>3</sub>O<sub>4</sub>.",10,92,35),equation:true};
  R.resolveProse([a,b],no,no,[line("(7)",250,92,12)]);
  assert.equal(b.equation,true);
  R.resolveProse([a,b],no,no,[]);
  assert.equal(b.equation,false);
});
test("a signed sum and its indexed products travel through translation together",()=>{
  const s="The energy H=− ∑<sub>i</sub> <sub>j</sub>J<sub>i</sub> <sub>j</sub>S<sub>i</sub>•S<sub>j</sub> is measured.";
  const mask=T.maskFormulas(s);
  assert.equal(mask.input,"The energy ⟦ZFM0⟧ is measured.");
  assert.equal(mask.restore(mask.input,mask.input),s.replaceAll("<sub>i</sub> <sub>j</sub>","<sub>ij</sub>"));
  assert.equal(T.joinIndexFragments("X<sub>i</sub> <sub>2</sub>"),"X<sub>i</sub> <sub>2</sub>");
});
test("inline indices stay with the right element or measured variable",()=>{
  for(const [s,v] of [
    ["Figure 2 N<sub>2</sub> adsorption","Figure 2 ⟦ZFM0⟧ adsorption"],
    ["80% N<sub>2</sub>H<sub>4</sub> was added","80% ⟦ZFM0⟧ was added"],
    ["K = K<sub>v</sub> + 6K<sub>s</sub>/d","⟦ZFM0⟧"],
    ["The pulse (fr<sub>max</sub>) occurred.","The pulse (⟦ZFM0⟧) occurred."],
    ["The factor of 2∕3 is constant.","The factor of ⟦ZFM0⟧ is constant."],
    ["A BET area of 220.8 m<sup>2</sup>g <sup>−1</sup>.","A BET area of ⟦ZFM0⟧."],
    ["The shell of CoFe<sub>2</sub>O<sub>4</sub>@graphene −1 dB.","The shell of ⟦ZFM0⟧@graphene ⟦ZFM1⟧."]
  ]) assert.equal(T.maskFormulas(s).input,v);
});
test("a dense graph cannot discard a formula or shift the outline index on another row",()=>{
  const tag={rect:[233,49,251,58]},mark=["ε",22,48,25,53],pen={test:true};
  const points=Array.from({length:2400},()=>["?",6,318,8,321]);
  const ink={marks:[...points,mark,["?",40,51,41,53]],outlines:{2400:pen}};
  assert.ok(L._test.compactPlotMarks(ink,[tag]));
  assert.equal(ink.marks.length,2);
  assert.equal(ink.marks[0],mark);
  assert.equal(ink.outlines[0],pen);
  assert.equal(Object.keys(ink.outlines).length,1);
  assert.equal(L._test.compactPlotMarks({marks:points,outlines:{}},[{rect:[90,303,110,314]}]),false);
  assert.equal(L._test.compactPlotMarks({marks:points,outlines:{}},[]),false);
});
test("a loss-tangent function and its indexed argument wrap together in either language",()=>{
  const ratio="tan δ<sub>E</sub> = ε″/ε′";
  const source="介电损耗因子（"+ratio+"）随频率变化。";
  const parts=T.displayParts(source);
  assert.equal(parts.map(p=>p.text).join(""),source);
  assert.ok(parts.some(p=>p.math && p.text===ratio));
  const term="the function cos α";
  assert.equal(T.displayParts(term).find(p=>p.math)?.text,"cos α");
  assert.equal(T.displayParts("constantan α").find(p=>p.math)?.text,"α");
});
test("phase names remain translatable and composite shell suffixes follow the correct formula",()=>{
  assert.equal(T.maskFormulas("An αto γphase transition occurs.").input,"An ⟦ZFM0⟧ to ⟦ZFM1⟧ phase transition occurs.");
  const compound="Fe<sub>3</sub>O<sub>4</sub>";
  const source="500 °C ≈ "+compound+"@PBA 400°C";
  const mask=T.maskFormulas(source);
  assert.equal(mask.input,"500 °C ≈ ⟦ZFM0⟧ 400°C");
  assert.equal(mask.restore(mask.input,mask.input),source);
  assert.match(T.maskFormulas("500 °C ≈ "+compound+"@phenolic resin").input,/@phenolic resin$/);
});
test("remove an orphan formula delimiter after transport without damaging literal notation",()=>{
  const restore=load().FulltextTranslation._test.restoreConnectors;
  const source="The parameters S<sub>12</sub>, S<sub>21</sub> are recorded.";
  const good="记录了 S<sub>12</sub>、S<sub>21</sub>。";
  assert.equal(restore(source,good.replace("、","⟦、"),"zh-CN"),good);
  assert.equal(restore(source,"⟧ ⟦a⟧ ⟦b⟧","en")," ⟦a⟧ ⟦b⟧");
  assert.equal(restore("The symbol ⟦","符号 ⟦","zh-CN"),"符号 ⟦");
});
test("a vibrational mode keeps its base and branch, without swallowing actual mass units",()=>{
  const s="The A<sub>1g</sub>(1) peak and the T<sub>2g</sub> peak at 2 mg cm<sup>−2</sup>.";
  const mask=T.maskFormulas(s);
  assert.equal(mask.input,"The ⟦ZFM0⟧ peak and the ⟦ZFM1⟧ peak at ⟦ZFM2⟧.");
  assert.equal(mask.restore(mask.input,mask.input),s);
  assert.ok(T.formulaParts("1g and 2g").filter(p=>p.math).length===2);
});
test("retain the variable while sending the adjacent noun and preposition for translation",()=>{
  assert.match(T.maskFormulas("The attenuation constant(α) was calculated.").input,/constant\(⟦ZFM0⟧\)/);
  assert.match(T.maskFormulas("The coefficient(C<sub>0</sub>)is changed.").input,/coefficient \(⟦ZFM0⟧\) is/);
  assert.match(T.maskFormulas("The effect of the -CH bond decreases.").input,/of the /);
  assert.equal(T.maskFormulas("We find Al(OH)<sub>3</sub> in solution.").input,"We find ⟦ZFM0⟧ in solution.");
  assert.equal(T.maskFormulas("We find PBR ≫ 1 in a sample.").input,"We find ⟦ZFM0⟧ in a sample.");
});
test("a continued caption may cross pages but cannot jump a new heading",()=>{
  const block=(t,y)=>({...line(t,30,y,510),lines:[line(t,30,y,510),line("body",30,y+12,510)]});
  const page=blocks=>({layout:{width:600,height:800,blocks},texts:blocks.map(b=>b.text)});
  const a=page([block("Figure 5. A study of the structure. Reproduced with permission",718)]);
  const b=block("from the original article by the same authors.",63);
  assert.ok(F.plan([a,page([b])]).seams.some(s=>s.kind==="caption"));
  assert.equal(F.plan([a,page([{...block("Introduction",32),bold:true},b])]).seams.length,0);
});
test("reserve each local citation before transferring spare numbered links across the page break",()=>{
  const parts=[{number:0},{number:1}],texts=["一种方法[41]。另一种方法[41]。结果如下<sup>12</sup>。","研究[41]。"];
  const moved=H._test.distributeCitations(parts,texts,[{from:0,text:"[41]"},{from:1,text:"[41]"},
    {from:1,text:"[41]"},{from:1,text:"12"},{from:1,text:"37"}]);
  assert.deepEqual(Array.from(moved,m=>m.to),[0,0]);
  assert.equal(moved[0].range.start,texts[0].lastIndexOf("[41]"));
  assert.equal(moved[1].range.start,T.plain(texts[0]).indexOf("12"));
  assert.equal(H._test.distributeCitations(parts,["厚度为12 mm。",""],[{from:1,text:"12"}]).length,0);
});
test("a log ratio uses local baselines for the exponent and index, in either paint order",()=>{
  const value="The loss is 10log<sub>10</sub><sup>(B319/B03)</sup> after the measurement.";
  const glyph=(letter,x,y=18,w=4,h=6)=>[letter,x,y,x+w,y+h];
  const g=[glyph("(",10),glyph("B",14),glyph("3",18,16,2,4),glyph("1",18,20.5,2,4),
    glyph("9",20,20.5,2,4),glyph("/",22),glyph("B",26),glyph("0",30,20.5,2,4),
    glyph("3",30,16,2,4),glyph(")",32)];
  const read=boxes=>R.inlineRows([{...line(value,10,25),glyphBoxes:boxes}],no,no)[0].text;
  assert.match(read(g),/B<sub>19<\/sub><sup>3<\/sup>\/B<sub>0<\/sub><sup>3<\/sup>/);
  assert.equal(read(g.map(([c,x])=>glyph(c,x))),value);
  assert.equal(read([...g,...g]),value);
  const expr="A<sub>9</sub> = A<sub>3</sub><sup>2</sup> + A<sub>4</sub><sup>2</sup> +2A<sub>3</sub>A<sub>4</sub>cos(θ)";
  assert.equal(T.maskFormulas("We find "+expr+" after interference.").input,"We find ⟦ZFM0⟧ after interference.");
});
test("a cross-page equality follows its operand but never a sentence or caption",()=>{
  const page=(text,x,y)=>{
    const b={...line(text,x,y,244),rect:[x,y,x+244,y+34],
      lines:[0,1,2].map(k=>line(text,x,y+12*k,244))};
    return {texts:[text],layout:{width:600,height:800,blocks:[b]}};
  };
  const first="After comparing the two reflected waves, the combined amplitude is A<sub>12</sub>";
  const next=page("= A<sub>1</sub><sup>2</sup> + A<sub>2</sub><sup>2</sup> after interference at the interface. This term determines the loss.",32,53);
  assert.equal(F.plan([page(first,307,715),next]).groups.length,1);
  assert.equal(F.plan([page(first+".",307,715),next]).groups.length,2);
  assert.equal(F.plan([page("Figure 3. "+first,307,715),next]).groups.length,2);
});
test("empty provider outputs cannot silently erase a page",async()=>{
  const p=F.plan([{texts:["A full sentence."]}]);
  const run=F.translator(p,async()=>["  "]);
  await assert.rejects(run(0,{check(){}}),/译文为空/);
  const b={text:"Body text.",lines:[{}]};
  const layout={blocks:[b],unplaced:[]};
  const noFit={place(){return null;}};
  assert.equal(C.plan(layout,[""],noFit).replacements.length,0);
  assert.equal(C.plan(layout,["完整译文。"],noFit).retained,1);
  b.flowGroup={parts:[{},{}]};
  assert.equal(C.plan(layout,[""],noFit).replacements.length,1);
  assert.throws(()=>C.plan(layout,[],noFit),/数量/);
  assert.match(C.summary({numericReview:[9,2,2],placementReview:[4]}),/2、9.*4/);
});
const job=()=>({check(){},report(){},quality:{batchHits:0,fallbackBlocks:0},maxConcurrentRequests:1});
test("per-page request limits include batched requests and retries preserve result order",async()=>{
  const {FulltextTranslation:A}=load();let running=0,peak=0,called=0;
  const src=Array.from({length:32},(_,i)=>"This is the experimental description for sample "+i+".");
  const api={async translateBatch(payload){
    peak=Math.max(peak,++running);called++;await delay(8);running--;
    return {status:"success",result:JSON.stringify(payload.map(p=>({id:p.id,text:"这是实验样品的描述"+p.text.match(/\d+/)[0]+"。"})))};
  }};
  const j=job();
  const output=await A.page(api,{langto:"zh-CN",service:"qa"},src,1,1,j);
  assert.equal(peak,1);assert.equal(called,3);assert.equal(j.quality.batchHits,32);
  assert.deepEqual(Array.from(output,t=>+t.match(/\d+/)[0]),src.map((s,i)=>i));
});
test("a dropped decimal forces one single retry and unresolved values are reported by page",async()=>{
  const {FulltextTranslation:A}=load();
  const m=A._test.missingDecimals;
  assert.ok(!m("Reading 0.230 at 1.0 seconds.","1秒时为0.23。"));
  assert.ok(m("Reading 0.23 at 0.23 seconds.","0.23秒时。"));
  assert.ok(m("Minimum loss of −12.2 dB.","最小损耗为12.2 dB。"));
  assert.ok(!m("Range 1.2–3.4.","范围为1.2至3.4。"));
  const api={translateBatch:async()=>({status:"success",result:JSON.stringify([
    {id:0,text:"这次测量得到了很好的结果。"},{id:1,text:"这是一个很好的样本。"}])}),
    translate:async()=>({status:"success",result:"测量取得了很好的结果。"})};
  const j=job();
  await A.page(api,{service:"qa",langto:"zh-CN"},["The current reading of 1.23 was excellent.","This is a very good sample."],4,6,j);
  assert.equal(j.quality.fallbackBlocks,1);assert.equal(j.quality.batchHits,1);
  assert.deepEqual(Array.from(j.quality.numericReview),[4]);
});
test("a service on cooldown yields the only transport slot to another provider",async()=>{
  const {FulltextTranslation:A,Zotero}=load();
  Zotero.Prefs.set("bilingualPDF.requestLimit",1);
  const calls=[];
  const good={status:"success",result:"这是一句完整的译文。"};
  const sample=["The first sentence was extracted from a test paper."];
  const limited={async translate(){
    calls.push("limited");
    return calls.length===1?{status:429}:good;
  }};
  let wake;
  const started=new Promise(resolve=>{wake=resolve;});
  const one=job();
  one.report=s=>{if(s.includes("限流"))wake();};
  const first=A.page(limited,{service:"slow",langto:"zh-CN",itemID:1},sample,1,1,one);
  await started;
  const second=A.page({async translate(){calls.push("independent");return good;}},
    {service:"other",langto:"zh-CN",itemID:2},sample,1,1,job());
  await Promise.all([first,second]);
  assert.deepEqual(calls,["limited","independent","limited"]);
});
function simulated() {
  const ctx=load();
  let now=0;
  ctx.Date={now:()=>now,parse:Date.parse};
  ctx.Zotero.Promise.delay=async ms=>{now+=ms;};
  return {T:ctx.FulltextTranslation,now:()=>now,advance:ms=>{now+=ms;}};
}
const samples=["An experimental procedure.","A second procedure."];
const options={service:"slow",langto:"zh-CN",itemID:12};
function batchOK(payload) {
  return {status:"success",result:JSON.stringify(payload.map(({id})=>({id,text:"这里是有效的翻译结果。"})))};
}
test("a rate-limited batch retries intact after Retry-After without fanning out",async()=>{
  const {T,now}=simulated();
  const calls=[];
  const api={async translateBatch(payload,opts){
    calls.push([now(),payload.length,!!opts.retryAttempt]);
    if(calls.length===1) return {status:429,response:{headers:{get:()=>"7"}}};
    return batchOK(payload);
  },async translate(){assert.fail("unexpected single request");}};
  const j=job();
  const output=await T.page(api,options,samples,1,1,j);
  assert.deepEqual(calls,[[0,2,false],[7000,2,true]]);
  assert.equal(j.quality.batchHits,2);
  assert.equal(j.quality.fallbackBlocks,0);
  assert.equal(output.length,2);
});
test("one failing batch stops after five retries, cools peer documents and protects credentials",async()=>{
  const {T,now,advance}=simulated();
  const calls=[];
  const api={async translateBatch(){
    calls.push(now());
    return {status:529,result:"private text"};
  }};
  const run=itemID=>T.page(api,{...options,itemID},samples,1,1,job());
  await assert.rejects(run(7),e=>e.retryable && /5 次/.test(e.message) && !/private/.test(e.message));
  await assert.rejects(run(9),/稍后再试/);
  assert.deepEqual(calls,[0,2000,6000,14000,30000,62000]);
  advance(60001);
  api.translateBatch=batchOK;
  assert.equal((await run(9)).length,2);
});
test("a partial batch keeps successes, retries only explicit throttles and checkpoints by attachment",async()=>{
  const {T,advance}=simulated();
  const sizes=[];
  const api={profile:{},async translateBatch(payload){
    sizes.push(payload.length);
    return sizes.length===1 ? {status:"success",result:JSON.stringify([
      {id:0,text:"第一段的翻译结果。"},{id:1,text:"too many requests"}])} : {status:429};
  }};
  const first=T.begin(api,options);
  await assert.rejects(T.page(api,options,samples,1,1,{...job(),checkpoint:first}),e=>{
    first.finish(e);
    return e.retryable && /一小时/.test(e.message);
  });
  assert.deepEqual(sizes,[2,1,1,1,1,1]);
  advance(60001);
  const other={...options,itemID:13};
  api.translateBatch=batchOK;
  const j1={...job(),checkpoint:T.begin(api,other)};
  await T.page(api,other,samples,1,1,j1);
  assert.equal(j1.quality.resumed,undefined);
  const singles=[];
  api.translate=async s=>{singles.push(s);return {status:"success",result:"第二段的翻译结果。"};};
  const j2={...job(),checkpoint:T.begin(api,options)};
  const got=await T.page(api,options,samples,1,1,j2);
  assert.equal(j2.quality.resumed,1);
  assert.deepEqual(singles,[samples[1]]);
  assert.deepEqual([...got],["第一段的翻译结果。","第二段的翻译结果。"]);
});
test("a checkpoint expires, is consumed once and cannot follow a changed profile",()=>{
  const {T,advance}=simulated();
  const api={profile:{}};
  function put(retryable=true) {
    const c=T.begin(api,options);
    c.save("one","译文");
    c.finish({message:"",retryable});
  }
  const read=(a=api)=>T.begin(a,options).get("one");
  put(false);assert.equal(read(),undefined);
  put();assert.equal(read(),"译文");assert.equal(read(),undefined);
  put();advance(3600001);assert.equal(read(),undefined);
  put();assert.equal(read({profile:{}}),undefined);
  put();T.discard(api.profile);assert.equal(read(),undefined);
});
test("batch authorization and prolonged cooldowns never fan out into single requests",async()=>{
  for (const status of [401,402,403,429,503]) {
    const {T}=simulated();let attempts=0;
    const api={async translateBatch(){attempts++;return {status,response:{headers:{get:()=>"3600"}}};},
      async translate(){attempts++;throw new Error("unexpected");}};
    await assert.rejects(T.page(api,options,samples,1,1,job()),status<429?/测试连接/:/稍后再试/);
    assert.equal(attempts,1);
  }
});
test("six throttled papers share one recovery lane and keep their own segment order",async()=>{
  const ctx=load(),T=ctx.FulltextTranslation;
  ctx.Zotero.Prefs.set("bilingualPDF.requestLimit",6);
  let now=0,waiting=[],active=0,peak=0,finished=false;
  const calls=[],users=["甲","乙","丙","丁","戊","己"];
  ctx.Date={now:()=>now,parse:Date.parse};
  ctx.Zotero.Promise.delay=ms=>new Promise(done=>waiting.push({at:now+ms,done}));
  const api={
    async translateBatch(payload,opts){
      const {itemID,retryAttempt}=opts;
      calls.push([now,itemID,payload.length]);
      if(!retryAttempt)return {status:429,response:{headers:{get:()=>" 2 "}}};
      peak=Math.max(peak,++active);
      await ctx.Zotero.Promise.delay(45);
      active--;
      return {status:"success",result:JSON.stringify(payload.map(({id})=>({
        id,text:"文档"+users[itemID-1]+(id?"的第二段译文。":"的第一段译文。")
      })).reverse())};
    },
    async translate(){assert.fail("throttling should not trigger a single request");}
  };
  const run=Promise.all(users.map((_,i)=>T.page(api,{...options,itemID:i+1},samples,1,1,job())));
  run.then(()=>finished=true,()=>finished=true);
  for(let k=0;k<500 && !finished;k++){
    await new Promise(resolve=>setImmediate(resolve));
    if(!waiting.length)continue;
    now=Math.min(...waiting.map(t=>t.at));
    const ready=waiting.filter(t=>t.at===now);
    waiting=waiting.filter(t=>t.at!==now);
    for(const t of ready)t.done();
  }
  assert.ok(finished,"blocked retry or stranded request");
  const results=await run;
  assert.equal(calls.length,12);
  assert.ok(calls.slice(0,6).every(([t])=>t===0));
  assert.ok(calls.slice(6).every(([t,,size])=>t>=2000 && size===2));
  assert.equal(peak,1);
  for(const [i,letter] of users.entries()){
    assert.deepEqual([...results[i]],["文档"+letter+"的第一段译文。","文档"+letter+"的第二段译文。"]);
  }
});
test("a cancelled recovery probe frees its service and does not run optional review during a cooldown",async()=>{
  const {T,advance}=simulated(),j=job();
  let cancelled=false;
  j.report=()=>{cancelled=true;};
  j.check=()=>{if(cancelled)throw new Error("cancel test");};
  await assert.rejects(T.page({translateBatch:async()=>({status:429})},options,samples,1,1,j),/cancel test/);
  advance(2500);
  const peer=job();
  const contexts=[];
  peer.editor={async page(n,t,d,m,control){
    const res=await control.request(null,"Optional review.","","openai");
    contexts.push(res.stop);
    return d;
  }};
  const api={translateBatch:batchOK,translate(){assert.fail("unexpected review during cooldown");}};
  const result=await T.page(api,options,samples,1,1,peer);
  assert.equal(result.length,2);
  assert.deepEqual(contexts,[true]);
});
test("an unchanged reply is distinct from an HTTP rate limit",async()=>{
  const {T}=simulated(),j=job(),notes=[];
  j.report=s=>notes.push(s);
  let count=0;
  const api={async translate(text){count++;return {status:"success",result:text};}};
  await assert.rejects(T.page(api,options,["This is a long English paragraph containing a complete and useful experimental description of the sample."],1,1,j),
    e=>/返回原文/.test(e.message) && !/限流/.test(e.message));
  assert.equal(count,6);
  assert.ok(notes.every(s=>!s.includes("限流")));
});
