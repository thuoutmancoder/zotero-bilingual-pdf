const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const src = f => fs.readFileSync(path.join(__dirname, "../src/"+f+".js"), "utf8");
const delay = ms => new Promise(r => setTimeout(r,ms));
function env() {
  const prefs=new Map(), context=vm.createContext({
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})}, TextEncoder, URL,
    Zotero:{getMainWindow:()=>({URL}), Prefs:{get:key=>prefs.get(key),set:(k,v)=>prefs.set(k,v)},Promise:{delay}},
    pref:(k,v)=>prefs.set(k.slice("extensions.zotero.".length),v)
  });
  for(const f of ["science","math-document","scientific-spans","paragraphs","line-breaker","vision","prefs","fonts","text","reading","flow","layout","scheduler","integrity","translation","providers","links","equations","output"])vm.runInContext(src(f),context);
  return context;
}
const {FulltextText:T,FulltextFlow:F,PDFLayout:L}=env();
test("frequency and thickness are not addresses or numbered headings",()=>{
  const row=(text,x,r,y=100)=>({text,size:8,rect:[x,y,r,y+8],bold:false,equation:false,glyphBoxes:[{}]});
  const a=row("The maximum EAB reached 5.07 GHz@2.3 mm (covering 7.85–12.92 GHz),",38,288,89);
  const b=row("5.60 GHz@2.4 mm",38,105);
  const c=row("4.47 GHz@2.4 mm (covering 8.29–12.66 GHz), respectively.",38,288,111);
  const joined=L._test.joinMeasurementLines([a,b,row("(covering",129,153),row("8.29 −13.89 GHz),",179,248),row("and",273,288),c]);
  assert.equal(joined.length,3);
  assert.equal(b.glyphBoxes.length,4);
  assert.equal(T.withoutEmail(a.text),a.text);
  assert.equal(T.withoutEmail("lab-test@group.example.org").trim(),"");
  assert.equal(T.isSymbolLabel([a.text,b.text,c.text].join(" ")),false);
  L.markPublicationIdentifiers(joined,800);
  assert.equal(joined.some(l=>l.identifier),false);
  const groups=L.groupsForPage(joined,600,800,new Set());
  assert.equal(groups.filter(g=>g.text.includes("GHz@")).length,1);
  assert.equal(L._test.joinMeasurementLines([row("5 GHz@2 mm",38,113),row("other cell",120,190)]).length,2);
});
test("initials followed by an institution and postal line stay with their author block",()=>{
  const lines=["J.-Y. Park, N.-M. Hwang","Department of Materials Science and Engineering",
    "Seoul National University","Seoul 08826, Republic of Korea","The samples were measured at room temperature."].map((text,i)=>({text,size:8,rect:[51,641+i*9,250,649+i*9]}));
  L.markPublicationIdentifiers(lines,782);
  assert.ok(lines.slice(0,4).every(l=>l.identifier));
  assert.ok(!lines[4].identifier);
});
test("formula guards suppress broken macros, lost signs, exchanged primes and clipped displays",()=>{
  const Q=env().FulltextEquations._test;
  for(const s of ["x=22pipif","Y=primeprime","x=as follows","x=equation(Eq.(1))"])assert.equal(Q.validateLatex(s),null);
  const band=text=>({lines:[{text,rect:[40,80,145,90],size:10,glyphBoxes:[{}]}],
    fullRect:[40,80,145,90],eraseRect:[37,78,147,92],size:10});
  assert.equal(Q.reconcileWithNative("x=a+b",band("x=a−b")),null);
  assert.equal(Q.reconcileWithNative("x=ab",{...band("x=ab"),ppLatex:"x=a-b"}),null);
  assert.equal(Q.reconcileWithNative("x=a''b'",band("x=a′b″")),null);
  assert.equal(Q.reconcileWithNative("x=a2",band("x=a<sup>2</sup>")),null);
  assert.ok(Q.reconcileWithNative("x=a-b",band("x=a−b")));
  assert.equal(Q.partialDisplay(band("x=a−b"),{blocks:[]}),false);
  assert.equal(Q.partialDisplay({...band("x=a−b"),eraseRect:[59,78,147,92]},{}),true);
  assert.equal(Q.partialDisplay(band("x=a−b"),{blocks:[{lines:[{rect:[150,80,220,90]}]}]}),true);
  assert.equal(Q.partialDisplay(band("ΔG = G<sub>MO2(s)</sub> G<sub>O2(g)</sub>"),{}),true);
  assert.equal(Q.partialDisplay(band("ΔG = G<sub>H2O(g)</sub> G<sub>H2O(l)</sub>"),{}),true);
  assert.equal(Q.partialDisplay(band("RL (dB) = 20 log (Zin − 1)/(Zin + 1)"),{}),true);
  const gap=band("x=a b");
  gap.lines[0].glyphBoxes=[["a",52,80,57,90],["b",68,80,73,90]];
  assert.equal(Q.partialDisplay(gap,{}),true);
});
test("whole-heading link ranges stay out of partial anchors, equations and continued blocks",()=>{
  const {wholeHeadingRange}=env().FulltextLinks._test;
  const line={rect:[38,102,170,118],bold:true};
  const block={lines:[line],size:13,flowGroup:{parts:[{}]}};
  const translated="介质中的片状颗粒", box=[38,102,158,118];
  assert.equal(wholeHeadingRange(block,translated,box).end,translated.length);
  assert.equal(wholeHeadingRange(block,translated,[38,102,98,118]),null);
  assert.equal(wholeHeadingRange({...block,lines:[line,line]},translated,box),null);
  assert.equal(wholeHeadingRange({...block,flowGroup:{parts:[{},{}]}},translated,box),null);
  assert.equal(wholeHeadingRange({...block,lines:[{...line,equation:true}]},translated,box),null);
});
const mathFace="JHJHBC+OnemtmiguAAAA";
const mathChar=(c,x,y=100,size=8,w=4)=>({c,fontSize:size,baseline:y,rotation:0,
  rect:[x,y-size*.22,x+w,y+size*.75]});
const mathLines=chars=>L._test.linesForPage(chars,[1,0,0,-1,0,200],1);
test("an oversized quote from a symbol font stays on the original heading background",()=>{
  function header(change={},s="RESULTS"){
    const square={...mathChar("’",10,110,10,10.5),fontName:"ABCDEF+AdvEls-ent3",spaceAfter:true,...change};
    const letters=[...s].map((c,i)=>({...mathChar(c,22+i*6,110,10,6),fontName:"ABCDEF+AdvMyrsemi_B"}));
    const [l]=mathLines([square,...letters]);
    return l;
  }
  const title=header();
  assert.equal(title.text,"RESULTS");
  assert.equal(title.rect[0],22);
  assert.equal(title.glyphBoxes[0][0],"R");
  assert.equal(title.printBold,true);
  for(const tag of [{fontName:"MinionPro"},{c:"′"},{c:"©"},{rect:[10,108,13,118]},
      {rect:[10,108,21.8,118]},{fontName:"ABCDEF+AdvMyrsemi_B"}]){
    assert.equal(header(tag).glyphBoxes[0][1],10);
  }
  assert.equal(header({},"The sample").glyphBoxes[0][1],10);
});
test("publisher spaces and Euclid variables are decoded only on the matching face",()=>{
  const decode=(font,c)=>L._test.legacyGlyph({fontName:"MNOPQR+"+font,c,u:c}).c;
  for(const [font,g,want]of [
    ["EuclidSymbol-Italic","m","μ"],["EuclidSymbol-Italic","e","ε"],
    ["EuclidSymbol","¢","′"],["EuclidSymbol","\uf0b2","″"],
    ["AdvTT123abcde+f0","\uf0a0"," "],["EuclidSymbol","\uf0b1","±"]
  ]){
    assert.equal(decode(font,g),want);assert.equal(decode("Minion-Italic",g),g);
  }
});
test("a dropped Pi glyph attaches as an index to the touching larger Greek letter only",()=>{
  for(const [c,x,y,ok] of [["δ",12,100,true],["s",12,100,false],["δ",10,100,false],["δ",12,96,false]]){
    const base={...mathChar(c,x,y,10),spaceAfter:true,lineBreakAfter:true};
    const map=new Map();
    L._test.insertGreek([base],new Map(),new Map(),map,{start:[16,98.5],end:[21,98.5],fontName:"MathematicalPi-One",operator:"μ",em:7.5});
    assert.equal(map.has(0),ok,c);
    if(ok){
      assert.equal(base.lineBreakAfter,false);
      assert.equal(map.get(0).lineBreakAfter,true);
      assert.equal(mathLines([{...mathChar("t",4,100,10)},mathChar("a",8,100,10),base,map.get(0)])[0].text,"taδ<sub>μ</sub>");
    }
  }
  assert.equal(T.maskFormulas("The peak decreased by√(ε′μ′) times.").input,"The peak decreased by ⟦ZFM0⟧ times.");
});
test("an interleaved operator pass, variables and indices form one masked inline relation",()=>{
  const sym=(c,x,y=100,em=8)=>({...mathChar(c,x,y,em),mathFont:true});
  const sample=()=>[mathChar("o",0),{...mathChar("f",4),spaceAfter:true},
    sym("=",20),sym("μ",25),sym("″",29),sym("(",33),sym("μ",37),sym("′",41),sym(")",45),
    {...sym("−",49,102.5,5.6),lineBreakAfter:true},mathChar("C",10),mathChar("0",14,98.8,5.6),
    mathChar("2",53,102.5,5.6),mathChar("i",59),mathChar("s",63)];
  const lines=mathLines(L._test.inlineFragments(sample()));
  assert.equal(lines.length,1);assert.match(lines[0].text,/C<sub>0<\/sub>\s*=\s*μ″\(μ′\)<sup>−2<\/sup> is$/u);
  assert.equal(T.maskFormulas(lines[0].text).input,"of ⟦ZFM0⟧ is");
  for(const change of [a=>a[11].baseline=83,a=>a[13].rect[0]=52,a=>a[4].rotation=90]){
    const a=sample();change(a);
    assert.deepEqual([...L._test.inlineFragments(a)],a);
  }
});
test("inline vector roots use the actual roof, preserve absolute values and retain the following prose",()=>{
  const root=[14,97,51,109];
  const sample=()=>[mathChar("a",0,100,10),mathChar("n",4,100,10),mathChar("d",8,100,10),
    ...[["∣",21],["ε",25],["∣",32],["∣",36],["μ",40],["∣",47]].map(([c,x])=>({...mathChar(c,x,100,10),mathFont:c!=="∣"})),
    mathChar("r",29,98.5,7,3),mathChar("r",44,97.5,7,3),mathChar("o",54,100,10),mathChar("f",58,100,10)];
  const rows=mathLines(L._test.inlineFragments(sample(),[root]));
  assert.equal(rows.length,1);
  assert.equal(rows[0].text,"and √(|ε<sub>r</sub>||μ<sub>r</sub>|) of");
  assert.equal(T.maskFormulas(rows[0].text).input,"and ⟦ZFM0⟧ of");
  assert.equal(rows[0].ruleRects.length,1);
  for(const a of [sample().slice(3),sample().slice(0,-2),sample().filter(g=>g.rect[0]!==47)]){
    assert.ok(!L._test.inlineFragments(a,[root]).some(g=>g.rule));
  }
});
test("a small bitmap digit at the end of Fe(CO) is a subscript and belongs to the translated row",()=>{
  const before=Array.from("Fe(CO)",(c,i)=>mathChar(c,38+4*i,100,10));
  const digit={c:"5",rect:[62.3,98.25,65.4,103]};
  const lines=mathLines(L._test.inlineBitmaps(before,[digit]));
  assert.equal(lines.length,1);
  assert.equal(lines[0].text,"Fe(CO)<sub>5</sub>");
  assert.equal(lines[0].bitmapRects.length,1);
});
test("image-only display OCR needs independent agreement before a source formula can be erased",async()=>{
  const E=env().FulltextEquations;
  let uploads=0;
  async function run(latex,witness){
    const page={scanned:true,width:600,height:800,lines:[],blocks:[],
      regions:[{role:"formula",rect:[120,185,275,203],latex,witness}]};
    const result=await E.recognizePage(page,()=>{uploads++;},1,{check(){}},{enabled:true,cloud:true,filesConfig:{}});
    assert.equal(page.displayBands.length,1);
    return result;
  }
  assert.equal((await run("x=a+b","x = a + b")).length,1);
  for(const [s,v] of [["x=a+b","x = a - b"],["x+y=NiO","x+y=NIO"],["x=a+b",undefined],
    ["x=10^5","x=105"],["x=10.6","x=106"],["E=mc^2","E=mc2"],["x=Cu","x=Ca"]])
    assert.equal((await run(s,v)).length,0,s);
  assert.equal(uploads,0);
});
test("Overlay defaults to local LaTeX recognition with PP-StructureV3, offline fractions, glyph guard, and two-column isolation", async()=>{
  const c=env(), E=c.FulltextEquations;
  assert.equal(c.Zotero.Prefs.get("bilingualPDF.latexEquations"),true);
  let attempts=0;
  const bytes=()=>{attempts++;throw Error("unexpected page upload")};
  const layout={width:600,height:800,blocks:[],lines:[
    {rect:[42,202,138,212],size:10,equation:true,text:"Z<sub>in</sub> − Z<sub>0</sub>",ruleRects:[[40,214,142,215]]},
    {rect:[42,217,138,227],size:10,equation:true,text:"Z<sub>in</sub> + Z<sub>0</sub>"},
    {rect:[258,208,275,218],size:10,text:"(1)"}
  ],regions:[{role:"formula",rect:[40,201,142,228],latex:"\\frac{Z_{in}-Z_0}{Z_{in}+Z_0}",score:1}]};
  vm.runInContext(src("document-ai"),c);
  c.FulltextAI.finish(layout,{paragraphs:0},true);
  assert.equal(layout.regions,undefined);
  assert.equal(layout.equationRegions[0].latex,"\\frac{Z_{in}-Z_0}{Z_{in}+Z_0}");
  const run=state=>E.recognizePage(layout,bytes,1,{check(){}},state);

  // Disabled state returns empty without uploading
  assert.equal((await run({enabled:false,cloud:false})).length,0);

  // Default enabled uses Tier 1 PP-StructureV3 LaTeX (including \frac) and renders equation number
  const tier1=await run();
  assert.equal(tier1.length,1);
  assert.equal(tier1[0].latex,"\\frac{Z_{in}-Z_0}{Z_{in}+Z_0}");
  assert.match(tier1[0].html,/m-frac/);
  assert.match(tier1[0].html,/\(1\)/);
  assert.equal(attempts,0);

  // Tier 3 offline reconstruction recovers \frac from native ruleRects when PP-StructureV3 is absent
  layout.equationRegions=[];
  assert.equal(c.Zotero.Prefs.get("bilingualPDF.allowFormulaUpload"),false);
  const tier3=await run();
  assert.equal(attempts,0);
  assert.equal(tier3.length,1);
  assert.match(tier3[0].latex,/\\frac\{Z_\{in\} - Z_\{0\}\}\{Z_\{in\} \+ Z_\{0\}\}/);
  assert.match(tier3[0].html,/m-frac/);
  assert.ok(tier3[0].eraseRect[2]>=142,"eraseRect must cover full ruleRect width");
  assert.equal(attempts,0);

  // Corrupted PDF glyphs are rejected so original ink stays intact
  assert.equal(E._test.validateLatex("x = \uFFFD + 1"),null);
  assert.equal(E._test.validateLatex("x = \uE001 + 1"),null);
  assert.equal(E._test.validateLatex("x = (cid:12) + 1"),null);

  // Two-column isolation: right-column (2) cannot capture left-column lines across empty gutter
  const twoCol={
    width:600,height:800,
    blocks:[
      {rect:[40,100,280,180],lines:[]},
      {rect:[320,100,560,180],lines:[]}
    ],
    lines:[
      {rect:[90,220,180,232],size:10,equation:true,text:"E = mc<sup>2</sup>"},
      {rect:[260,220,278,232],size:10,text:"(1)"},
      {rect:[350,220,440,232],size:10,equation:true,text:"F = ma"},
      {rect:[540,220,558,232],size:10,text:"(2)"},
      {rect:[540,280,558,292],size:10,text:"(3)"},
      {rect:[90,280,180,292],size:10,equation:true,text:"a = b + c"}
    ],
    equationRegions:[]
  };
  const bands=E._test.extractDisplayEquations(twoCol);
  assert.deepEqual(Array.from(bands,b=>b.number),["(1)","(2)",""],"(3) must not capture left-column equation across gutter");
  assert.ok(bands[0].box[2]<=300,"left-column band must stay inside left column");
  assert.ok(bands[1].box[0]>=300,"right-column band must stay inside right column");
  assert.ok(bands[2].box[2]<=300,"unnumbered left-column band must stay inside left column");
});
test("Data-table citations cannot anchor a formula or hide the last words of an introduction",()=>{
  const E=env().FulltextEquations._test;
  const lines=[
    {text:"Material",rect:[40,200,87,210],size:10},
    {text:"25.0 GHz",rect:[120,200,168,210],size:10},
    {text:"[83]",rect:[260,200,282,210],size:10},
    {text:"be formulated as follows:<sup>[83]</sup>",rect:[40,310,166,320],size:10},
    {text:"A = 1 − R − T",rect:[40,328,117,338],size:10,equation:true},
    {text:"(1)",rect:[264,328,282,338],size:10}
  ];
  assert.equal(E.extractDisplayEquations({width:600,height:800,lines:lines.slice(0,3),blocks:[]}).length,0);
  const blocks=L.groupsForPage(lines,600,800,new Set());
  assert.ok(blocks.some(b=>b.text.includes("formulated as follows")));
  assert.equal(E.extractDisplayEquations({width:600,height:800,lines,blocks,
    equationRegions:[{role:"table",rect:[30,300,289,345]}]}).length,0);
});
test("Recognize a publisher masthead as a unit without swallowing the real title",()=>{
  const ls=["Contents lists available at ScienceDirect","Journal of Alloys and Compounds",
    "journal homepage: www.elsevier.com/locate/jalcom","Engineering of hollow spheres for absorption"]
    .map((text,i)=>({text,size:10,rect:[100,50+i*35,390,61+i*35]}));
  L.markPublicationIdentifiers(ls,800);
  assert.ok(ls.slice(0,3).every(l=>l.identifier));
  assert.ok(!ls[3].identifier);
});
test("A wrapped header above a grid also protects merged headings in the far column",()=>{
  const lines=[];
  const row=(t,x,y,r,bold=false)=>lines.push({text:t,rect:[x,y,r,y+9],size:9,bold,paragraphEnd:true});
  row("Table 1. High-temperature properties of samples.",166,366,546);
  row("Samples",74,395,113,true);
  row("Temperature",170,390,227,true);
  row("Range (K)",176,401,221,true);
  row("Thickness (mm)",253,395,326,true);
  row("RL<sub>min</sub> (dB)",352,395,401,true);
  row("EAB (GHz) References",431,395,551,true);
  for(const y of [417,429,441]) {
    row("RGO/SiOC",67,y,119);row("323~873",180,y,216);
    row("4.3",283,y,295);row("−14.0 at 873 K 4.2 at 873 K",345,y,482);row("[63]",517,y,534);
  }
  row("The next paragraph must remain translatable.",166,476,551);
  const blocks=L.groupsForPage(lines,595,842,new Set());
  assert.ok(lines.find(l=>l.text.includes("EAB")).tableCell);
  assert.ok(blocks.some(b=>b.text.startsWith("Table 1.")));
  assert.ok(blocks.some(b=>b.text.includes("next paragraph")));
  assert.ok(!blocks.some(b=>b.text.includes("EAB")));
});
test("Outline migration reorders detached scripts only on their own prose row",()=>{
  const rows=[..."test"].map((c,i)=>mathChar(c,i*4));
  rows.push(mathChar("H",19),mathChar("K",36),mathChar("/",41),mathChar("μ",45),
    mathChar("c",23,98,5.6,2),mathChar("0",49,98,5.6,2),mathChar("s",55,98,5.6,2));
  rows[3].spaceAfter=true;
  rows[7].lineBreakAfter=true;
  assert.equal(L._test.inlineOutlines(rows,[]),rows);
  const fixed=L._test.inlineOutlines(rows,[{c:"≈",rect:[28,101,32,103]},{c:"σ",rect:[51,100,55,104]}]);
  assert.equal(mathLines(fixed)[0].text,"test H<sub>c</sub> ≈ K/μ<sub>0</sub>σ<sub>s</sub>");
  assert.equal(rows[7].lineBreakAfter,true);
  assert.equal(L._test.outlineChar([0,0,0,1,1,0],[0,0,1,1]),undefined);
});
test("Parentheses, scripted variables and spaced ranges round-trip without repeated characters",()=>{
  assert.equal(T.maskFormulas("The γ-austenite and α′-martensite phases.").input,
    "The ⟦ZFM0⟧-austenite and ⟦ZFM1⟧-martensite phases.");
  assert.equal(T.maskFormulas("The γ-Fe<sub>2</sub>O<sub>3</sub> particles.").input,
    "The ⟦ZFM0⟧ particles.");
  for(const expr of ["K<sub>s</sub> ≈ (1 − 3N)σ<sub>s</sub>/2","H<sub>c</sub> ≈ K/μ<sub>0</sub>σ<sub>s</sub>",
    "86 − 92 A m<sup>2</sup> kg<sup>−1</sup>"]){
    const source="measured "+expr+", where N is the factor.";
    const m=T.maskFormulas(source);
    assert.equal(m.input,"measured ⟦ZFM0⟧, where N is the factor.");
    assert.equal(m.restore(m.input,m.input),source);
    assert.equal(T.formulaParts(source).map(p=>p.text).join(""),source);
  }
});
test("Duplicated batch IDs, null IDs, implausible label translations and swapped references are retried separately",async()=>{
  const singles=[];
  const res=await env().FulltextTranslation.page({
    translateBatch:async()=>({status:"success",result:JSON.stringify([
      {id:null,text:"错误编号"},{id:0,text:"有效结果"},{id:1,text:"错误译文"},{id:1,text:"重复编号"},
      {id:2,text:"这里不应当出现长达数十个汉字的另一篇文献的完整标题和完全重复的段落内容"},
      {id:3,text:"这一结果由实验验证[84]。"}
    ])}),
    translate:async text=>{singles.push(text);return {status:"success",result:"单独复核"}}
  },{service:"mock",langto:"zh-CN"},["Complete result.","Repeated label","Journal name","Measurements confirm the result [23]."],1,1,{check(){},report(){}});
  assert.equal(res[0],"有效结果");
  // Three ordinary single requests plus one marker-protected retry
  // for the citation still absent from the first single response.
  assert.deepEqual(singles.filter(t=>!t.includes("⟦")).sort(),
    ["Journal name","Measurements confirm the result [23].","Repeated label"]);
  assert.deepEqual(singles.filter(t=>t.includes("⟦")),["Measurements confirm the result ⟦ZFM0⟧."]);
  assert.ok(res.slice(1).every(t=>t==="单独复核"));
});
test("MathTime control names are font specific and a recovered base precedes its prime",()=>{
  for(const [name,c] of Object.entries({"/SYN":"μ","/DC1":"η","/ESC":"σ","/EM":"π","/CR":"γ"})){
    assert.equal(L._test.decodeGlyphName(name,mathFace),c);
    assert.equal(L._test.decodeGlyphName(name,"XWXNRC+GulliverRM"),undefined);
  }
  const attach=(chars,visible=new Map())=>{
    const before=new Map(),after=new Map();
    L._test.insertGreek(chars,visible,before,after,{start:[16,100],end:[20,100],fontName:mathFace,operator:"μ",em:8});
    return chars.flatMap((g,i)=>[before.get(i),g,after.get(i)].filter(Boolean));
  };
  const prime=mathChar('"',20,103,5);
  const line=attach([mathChar("(",12),prime,mathChar(")",24)]);
  assert.equal(mathLines(line)[0].text,"(μ″)");
  assert.equal(attach(line).length,line.length);
  assert.equal(attach([prime],new Map([[0,false]])).length,1);
  assert.equal(attach([mathChar("r",20,74,6)]).length,1);
  const tail=attach([{...mathChar("j",12),lineBreakAfter:true}]);
  assert.equal(tail[1].c,"μ");
  assert.equal(tail[0].lineBreakAfter,false);
  assert.equal(tail[1].lineBreakAfter,true);
});
test("a numeric ratio needs coincident digits, a printed bar and nearby prose",()=>{
  const g=mathChar, of=[g("o",1),{...g("f",5),spaceAfter:true}];
  const pair=[{...g("2",11,103,5.5,3),lineBreakAfter:true},g("3",11,98,5.5,3)];
  const row=[...of,...pair,g("a",16)];
  const read=(chars,bars)=>L._test.inlineMath(chars,bars);
  assert.equal(mathLines(read(row,[[11,102,14,"digit"]]))[0].text,"of 2∕3 a");
  assert.equal(mathLines(read(row.slice(0,-1),[[11,102,14]]))[0].text,"of 2∕3");
  assert.equal(read([g("=",5),...pair,g("J",14)],[[11,102,14]])[1].c,"2∕3");
  for(const bars of [[],[[1,102,14]],[[11,95,14]],[[20,102,23]]])
    assert.ok(!read(row,bars).some(t=>t.rule));
  assert.ok(!read([g("K",7),...pair],[[11,102,14]]).some(t=>t.rule));
});
test("a short typeset fraction needs a bar, overlapping numerator and denominator, and adjacent prose",()=>{
  const g=mathChar,lead=[g("s",1),g("e",5),{...g("e",9),spaceAfter:true}];
  const formula=[g("σ",16),{...g("t",20,103,6),spaceAfter:true},{...g("=",27),spaceAfter:true},
    g("4",38,104,6),{...g("F",42,104,6),paragraphBreakAfter:true},
    g("π",36,96,6),g("d",40,96,6),g("2",44,98,5),g("w",52)];
  const row=lead.concat(formula),rules=[[36,102,49]];
  const [line]=mathLines(L._test.inlineMath(row,rules));
  assert.equal(line.text,"see σ<sup>t</sup> = 4F/(πd<sup>2</sup>) w");
  assert.equal(line.ruleRects.length,1);
  assert.equal(T.maskFormulas(line.text).input,"see ⟦ZFM0⟧ w");
  for(const [chars,bars] of [[row,[]],[formula,rules],[row,[[1,102,140]]],
    [row.slice(0,-1),rules],[row.filter(c=>c.baseline>=100),rules],
    [row.slice(0,-1).concat({c:"x",baseline:100}),rules]]){
    assert.ok(!L._test.inlineMath(chars,bars).some(c=>c.rule));
  }
});
test("inline radicals, stacked scripts and ordinary periods have different geometry",()=>{
  const g=mathChar;
  const row=[g("s",1),g("e",5),{...g("e",9),spaceAfter:true},g("η",16),g("∝",20),g("√",24),
    g("μ",28),g("r",32,98,6),g("/",36),g("ε",40),g("r",44,98,6),g(".",48)];
  const [radical]=mathLines(L._test.inlineMath(row,[[28,107,48]]));
  assert.equal(radical.text,"see η∝√(μ<sub>r</sub>/ε<sub>r</sub>).");
  assert.equal(T.maskFormulas(radical.text).input,"see ⟦ZFM0⟧.");
  const stacked=[g("K",1),{...g("4",5,103,6),lineBreakAfter:true},g("1",5,98,6),
    {...g(".",9),fontName:mathFace},g("D",13),g("6",17,103,6)];
  assert.equal(mathLines(L._test.inlineMath(stacked,[]))[0].text,"K<sub>1</sub><sup>4</sup>·D<sup>6</sup>");
  const ordinary=[g("A",1),g(".",5),g("B",9)];
  assert.equal(mathLines(L._test.inlineMath(ordinary,[]))[0].text,"A.B");
  const separated=[g("A",1),g("4",5,103,6),g("1",5,88,6),g(".",9)];
  assert.deepEqual([...L._test.inlineMath(separated,[])],separated);
  assert.equal(mathLines([g("S",1),g("i",5),g("O",9),g("2",13,98,6),g("%",17,98,6)])[0].text,
    "SiO<sub>2</sub>%");
});
test("complete equations stay together while prose abutting a chemical formula remains translatable",()=>{
  for (const expr of ["ε<sub>r</sub> = ε′ − jε″","μ<sub>r</sub> = μ′ − jμ″",
    "2πf<sub>r</sub> = γH<sub>A</sub>","L<sub>o</sub> = (A/|K<sub>1</sub>|)<sup>1/2</sup>",
    "H<sub>c</sub> ≈ P<sub>c</sub>·(K<sub>1</sub><sup>4</sup>·D<sup>6</sup>)/(J<sub>s</sub>·A<sup>3</sup>)"]){
    const sentence="We obtained "+expr+".",mask=T.maskFormulas(sentence);
    assert.equal(mask.input,"We obtained ⟦ZFM0⟧.");
    assert.equal(mask.restore(mask.input,mask.input),sentence);
  }
  assert.equal(T.maskFormulas("carbon fiber/FeCo-SiO<sub>2</sub>-target").input,"carbon fiber/⟦ZFM0⟧-target");
  assert.ok(T.chemicalDash("carbon fiber/FeCo-","SiO<sub>2</sub> films"));
  assert.ok(!T.chemicalDash("nanogran-","ular films"));
  assert.equal(T.maskFormulas("Figure 3 | Mechanical properties").input,"Figure 3 | Mechanical properties");
});
test("a second response with a lost variable cannot silently replace a protected equation",async()=>{
  const ctx=env(),sent=[];
  const api={translate:async text=>{
    sent.push(text);
    return {status:"success",result:sent.length===1?"测量结果。":sent.length===2?"测得 2πf = H。":"测得"};
  }};
  const expr="2πf<sub>r</sub> = γH<sub>A</sub>";
  const [out]=await ctx.FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},
    ["We measured "+expr+"."],1,1,{check(){},report(){}});
  assert.equal(sent.length,3);
  assert.ok(out.includes(expr),out);
});
test("doubly prefixed scientific subsets disambiguate primes, signs and ordinary digits",()=>{
  const decode=(font,c,u=c)=>L._test.legacyGlyph({fontName:"DGMEOC+Ysrjfl"+font,c,u}).c;
  for(const [font,raw,printed] of [
    ["AdvP43B38B","em","εμ"],["AdvP414BFB","251","−=+"],["AdvP7DA6","90?","′″·"],
    ["AdvP4C4E74","001ðÞ","′′∞()"],["AdvP4C4E51","=","/"],["AdvP44E6F4","u","°"],
    ["AdvP3EAA99","ap","απ"],["AdvOT1ef757c0","e2510","e2510"]
  ])assert.equal([...raw].map(c=>decode(font,c)).join(""),printed);
  assert.equal(decode("AdvP414BFB","−","2"),"−");
  assert.equal(decode("AdvP414BFB","−"),"−");
  assert.ok(L._test.isMathExtFont("DHAAIO+YlctftAdvP4C4E46"));
});
test("a raised prime, lowered label and raised citation belong to the original prose line",()=>{
  const g=(c,x,baseline=60,fontSize=10,br=false)=>({c,baseline,fontSize,rotation:0,
    rect:[x,baseline-fontSize*.2,x+4,baseline+fontSize*.8],lineBreakAfter:br,paragraphBreakAfter:br});
  const chars=(s,x)=>[...s].map((c,i)=>g(c,x+i*4));
  const view=[1,0,0,-1,0,100];
  const row=[...chars("The value of ε",1),g("′",57,64,7,true),g("F",57,57,7),
    g("e",61,57,7),g("/",65,57,7),g("G",69,57,7,true),g("2",73,64,5),
    g("5",77,64,5),...chars(" is larger than that of μ",81),g("″",181,64,7,true),
    ...[..."control"].map((c,i)=>g(c,181+i*4,57,7)),g(".",209)];
  const lines=L._test.linesForPage(row,view,1);
  assert.equal(lines.length,1);
  assert.equal(lines[0].text,"The value of ε′<sub>Fe/G</sub><sup>25</sup> is larger than that of μ″<sub>control</sub>.");
  assert.equal(lines[0].equation,false);
  const mask=T.maskFormulas(lines[0].text);
  assert.ok(mask.input.includes(" is larger than that of "));
  assert.equal(mask.restore(mask.input,mask.input),lines[0].text);
  assert.equal(L._test.linesForPage([g("ε",0),g("′",4,64,7,true),g("x",4,44,7)],view,1).length,2);
});
test("enlarged initials are joined while stretched equation glyphs stay on the source layer",()=>{
  const g=(c,x,y,size,br=false)=>({c,fontSize:size,baseline:y-size*.8,rotation:0,
    rect:[x,y-size,x+size*.6,y],lineBreakAfter:br});
  const view=[1,0,0,-1,0,100];
  const lines=L._test.linesForPage([g("M",0,84,25,true),
    ...[..."icrowave absorbers were studied."].map((c,i)=>g(c,16+i*6,84,10,i===31)),
    g("t",56,48,10),g("h",62,48,10),{...g("ffiffiffi",68,48,10),mathExt:true}],view,1);
  assert.equal(lines[0].text,"Microwave absorbers were studied.");
  assert.equal(lines[0].initialRect[2],15);
  assert.equal(lines[1].equation,true);
  assert.equal(lines[0].equation,false);
});
test("an inline change of publisher font cannot separate the second half of an abstract",()=>{
  const row=(text,y)=>[...text].map((c,i)=>({c,rect:[20+i*4,y-2,24+i*4,y+8],fontSize:10,
    fontName:c==="α"?"DGMEOC+YsrjflAdvP43B38B":"DGMEPG+RpcqnpAdvOT1415ea69.B",
    rotation:0,baseline:y,lineBreakAfter:i===text.length-1}));
  const lines=L._test.linesForPage([...row("We measured the crystal structure of",60),
    ...row("the α phase after heat treatment.",48)],[1,0,0,-1,0,100],1);
  assert.ok(lines[0].printBold && !lines[1].printBold);
  const b=L._test.groupsForPage(lines,550,700,new Set());
  assert.equal(b.length,1);
  assert.ok(b[0].text.includes("structure of the α phase"));
});
test("protect signed losses, chemical ratios, citations and publisher dates without swallowing prose",()=>{
  const s="The measured threshold is −10 dB and the minimum is −45 dB.";
  const m=T.maskFormulas(s);
  assert.equal(m.input,"The measured threshold is ⟦ZFM0⟧ and the minimum is ⟦ZFM1⟧.");
  assert.equal(m.restore(m.input,"最低⟦ZFM1⟧，阈值⟦ZFM0⟧。"),"最低−45 dB，阈值−10 dB。");
  assert.equal(T.maskFormulas("The lattice constant a = b = c = 2.886 Å.").input,"The lattice constant ⟦ZFM0⟧ Å.");
  assert.equal(T.label("Accepted","zh-CN"),"录用");
  assert.equal(T.label("Received 10 July 2013","zh-CN"),"收稿 2013年7月10日");
  assert.equal(T.label("Accepted specimens","zh-CN"),undefined);
  assert.equal(T.maskFormulas("少见<sup>25</sup>").input,"少见⟦ZFM0⟧");
  assert.match(T.html("少见<sup>25</sup>"),/formula-wrap[^>]+>(?:<span[^>]*>)?少见(?:<\/span>)?<sup/);
  const cited="较长正文。少见<sup>25</sup>，继续阅读";
  const parts=Array.from(T.presentation(cited));
  const visible=p=>p.pieces.map(item=>item.text).join("");
  assert.deepEqual(parts.filter(p=>p.math).map(visible),["少见25"]);
  assert.equal(parts.map(visible).join(""),T.plain(cited));
  assert.ok(T.formulaParts("样品 Fe/G 中").some(p=>p.math&&p.text==="Fe/G"));
});
test("a methods paragraph continues in the same reduced font across adjacent pages only",()=>{
  const block=(text,x,y,size)=>({text,size,rect:[x,y,x+245,y+48],
    lines:[{rect:[x,y,x+245,y+10]},{rect:[x,y+38,x+245,y+48]}]});
  const body=block("The dielectric and magnetic properties of these nanocomposites were measured at room temperature. ".repeat(3),310,120,10);
  const a=block("The control sample was prepared by mixing the",310,485,8);
  const b=block("two materials together in the same proportion.",42,48,8);
  const page=(...blocks)=>({texts:blocks.map(b=>b.text),layout:{width:600,height:780,blocks}});
  const run=(next,tail=a)=>F.plan([page(body,tail),page(next)]);
  assert.equal(run(b).groups.at(-1).text,a.text+" "+b.text);
  assert.equal(run({...b,size:9.5}).seams.length,0);
  assert.equal(run({...b,text:"Figure 6 | Sample comparison."}).seams.length,0);
  assert.equal(run(b,{...a,text:a.text+"."}).seams.length,0);
  assert.equal(F.plan([page(body,a),page(),page(b)]).seams.length,0);
});
function creditSample() {
  const block=(text,x,y,h=15)=>({text,size:7,rect:[x,y,x+250,y+h],bold:false,italic:false,
    lines:[{rect:[x,y,x+250,y+7]},{rect:[x,y+h-7,x+250,y+h]}]});
  const title={...block("Author contributions",302,717,11),bold:true,rect:[302,717,412,728]};
  const before=block("A.B. designed the experiment and wrote the report. R.S., J.K.",302,730);
  const after=block("and N.P. analyzed the measurements. All authors approved the final manuscript.",41,51,24);
  const page=(blocks,refs=[])=>({texts:blocks.map(b=>b.text),layout:{width:595,height:780,blocks,refLines:refs}});
  const leftRefs=[{rect:[41,737,290,745]}];
  return {page,title,before,after,leftRefs};
}
test("an initials list in a small contribution section after references shares one translation",async()=>{
  const {page,title,before,after,leftRefs}=creditSample();
  const plan=F.plan([page([title,before],leftRefs),page([after])]);
  assert.equal(plan.seams.length,1);
  assert.equal(plan.seams[0].kind,"page");
  assert.equal(plan.groups.at(-1).text,before.text+" "+after.text);
  const first="A.B.设计实验并撰写报告。",second="R.S.、J.K.和N.P.分析了测量结果。全部作者认可了最终稿。";
  const tr=F.translator(plan,async texts=>texts.map(t=>t===title.text?"作者贡献":first+second),()=>true);
  const rows=await Promise.all([1,0].map(i=>tr(i,{check(){}})));
  assert.equal(rows[1][1],first);
  assert.equal(rows[0][0],second);
});
test("credit lists can wrap to the next column with spaced and hyphenated initials",()=>{
  const {page,title,before,after}=creditSample();
  const shift=b=>({...b,rect:b.rect.map((n,i)=>i%2?n:n-261),
    lines:b.lines.map(l=>({rect:l.rect.map((n,i)=>i%2?n:n-261)}))});
  const heading=shift({...title,text:"CRediT authorship contribution statement"});
  const left=shift({...before,text:"The notes were prepared by R. S., J.-K."});
  const right={...after,text:"and N. P. checked the results.",rect:[302,51,552,75],
    lines:[{rect:[302,51,552,58]},{rect:[302,68,379,75]}]};
  const f=F.plan([page([heading,left,right])]);
  assert.equal(f.seams[0]?.kind,"column");
  assert.equal(f.groups.at(-1).text,left.text+" "+right.text);
});
test("initials never bypass a bibliography, title, unrelated paragraph or layout break",()=>{
  const {page,title,before,after}=creditSample();
  const run=(a,b,t=title,r=[])=>F.plan([page([t,a],r),page([b])]).seams.length;
  assert.equal(run(before,after,{...title,text:"References"}),0);
  assert.equal(run(before,after,{...title,text:"Correspondence"}),0);
  assert.equal(run(before,after,title,[{rect:[303,737,550,745]}]),0);
  assert.equal(run({...before,text:"The tests were performed in the U.S."},{...after,text:"and other regions used water."}),0);
  assert.equal(run({...before,text:"The laboratories were located in Paris."},after),0);
  assert.equal(run(before,{...after,bold:true}),0);
  assert.equal(run(before,{...after,rect:[41,345,291,369]}),0);
  assert.equal(run(before,{...after,size:10}),0);
  assert.equal(run(before,{...after,lines:[{rect:[41,51,291,61],tableCell:true}]}),0);
  assert.equal(F.plan([page([title,before]),page([]),page([after])]).seams.length,0);
  assert.equal(F.plan([page([title,before]),page([{...title,text:"Notes"},after])]).seams.length,0);
});
test("if the unmasked retry also drops a sign, retain the original signed quantity",async()=>{
  const ctx=env(),sent=[];
  const api={translate:async text=>{
    sent.push(text);
    return {status:"success",result:sent.length===1?"阈值丢失。":sent.length===2?"阈值为10 dB。":"测得的阈值为"};
  }};
  const [out]=await ctx.FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},
    ["The measured threshold is −10 dB."],1,1,{check(){},report(){}});
  assert.equal(sent.length,3);
  assert.ok(out.includes("−10 dB"),out);
});
test("chemical bases, citations and powers stay atomic across UTF-8 chunk boundaries",()=>{
  const cmp="Co<sub>7</sub>Fe<sub>3</sub>@SiO<sub>2</sub>";
  const s="Measurements."+ "<sup>12−18</sup> Using "+cmp+" in the sample. Another value was 5.5 × 10<sup>18</sup> s<sup>−1</sup>.";
  const mask=T.maskFormulas(s);
  assert.ok(!/Co|SiO|<su[bp]/.test(mask.input));
  for(let size=22;size<70;size++){
    const parts=T.split(mask.input,size);
    assert.deepEqual([...parts.join(" ").matchAll(/⟦ZFM\d+⟧/g)].map(m=>m[0]),mask.input.match(/⟦ZFM\d+⟧/g));
    assert.ok(parts.every(x=>Buffer.byteLength(x)<=size));
    for(const x of parts)assert.notEqual(mask.restore(x,x),null);
  }
  assert.equal(mask.restore(mask.input,"坏译文"),null);
  assert.ok(mask.restore(mask.input,mask.input).includes(cmp));
});
test("provider nesting, orphaned tags and Unicode subscripts cannot lower the entire name",()=>{
  const s="Samples Co<sub>7</sub>Fe<sub>3</sub>@SiO<sub>2</sub> and HfO<sub>2</sub>";
  assert.equal(T.restore(s,"样品<sub>Co₇Fe₃</sub> @ <sub>SiO₂</sub><sub>的</sub>HfO<sub>2纳米颗粒"),
    "样品Co<sub>7</sub>Fe<sub>3</sub>@SiO<sub>2</sub>的HfO<sub>2</sub>纳米颗粒");
  assert.equal(T.restore("SiO<sub>2</sub>", "SiO<sub> <sub>2</sub> </sub>"),"SiO<sub>2</sub>");
  assert.equal(T.cleanPunctuation("60<sup>°</sup>℃"),"60℃");
  assert.equal(T.restore("5.5 × 10<sup>18</sup> s<sup>−1</sup>", "5.5 × 1018 s-1"),
    "5.5 × 10<sup>18</sup> s<sup>−1</sup>");
  assert.equal(T.restore("value<sup>2</sup>", "频率为1.2，温度2℃"),"频率为1.2，温度2℃");
});
test("TeX minus signs, matched primes and exponential factors remain in one token",()=>{
  for(const expr of ["ε<sub>r</sub> = ε′ −jε″", "μ<sub>r</sub> = μ′ −jμ″", "A<sub>3</sub> = A<sub>2</sub>e<sup>(−α•2d)</sup>"]){
    const mask=T.maskFormulas("The measured value "+expr+" applies.");
    assert.equal(mask.input,"The measured value ⟦ZFM0⟧ applies.");
    assert.equal(mask.restore(mask.input,"测量结果⟦ZFM0⟧。"),"测量结果"+expr+"。");
  }
});
test("wrapped abstracts retain one translation and two independent drawing boxes",()=>{
  const line=(t,y,r)=>({text:t,rect:[20,y,r,y+9],size:10,equation:false,bold:false,paragraphEnd:false});
  const lines=[line("ABSTRACT: magnetic materials absorb",100,230),line("electromagnetic waves owing to",111,230),
    line("the special structure of these particles as shown in the figure.",122,500),line("These are the results.",133,180)];
  const blocks=L._test.groupsForPage(lines,540,720,new Set());
  assert.equal(blocks.length,2);assert.ok(blocks[0].box[2]<231);assert.ok(blocks[0].box[3]<=blocks[1].box[1]);
  const plan=F.plan([{texts:blocks.map(b=>b.text),layout:{width:540,height:720,blocks}}]);
  assert.equal(plan.groups.length,1);
  const result="通过特殊结构吸收电磁波。这些是实验结果。";
  assert.equal(F.distribute(plan.groups[0],result).join(""),result);
});
test("preserve the space used by a licence badge and a two-line drop capital",()=>{
  const line=(s,x,y)=>({text:s,rect:[x,y,270,y+9],size:10,equation:false,bold:false,paragraphEnd:false});
  for (const n of [1,2]){
    const lines=[line("The material shown in this",52,100),line("figure is licensed under",n===1?24:52,111),
      line("the specified copyright terms.",24,122)];
    const [b]=L._test.groupsForPage(lines,540,720,new Set());
    if(n===1)assert.equal(b.firstIndent,28);
    else assert.equal(b.box[0],52);
  }
});
test("attach a displaced ion charge without treating the neighbouring prose as an equation",()=>{
  const glyph=(c,x,baseline=30,fontSize=10,lineBreakAfter=false)=>({
    c,baseline,fontSize,rect:[x,baseline-fontSize*.8,x+5,baseline+fontSize*.2],lineBreakAfter,rotation:0
  });
  const lines=L._test.linesForPage([glyph("P",10),glyph("O",15),glyph("4",20,32,7,true),
    glyph("3",25,27,7),glyph("−",30,27,7),...[..." ions were observed."].map((c,i)=>glyph(c,35+i*5))],
    [1,0,0,1,0,0],1);
  assert.equal(lines.length,1);
  assert.equal(lines[0].text,"PO<sub>4</sub><sup>3−</sup> ions were observed.");
  assert.equal(lines[0].equation,false);
  const mask=T.maskFormulas(lines[0].text);
  assert.ok(!mask.input.includes("PO"),mask.input);
  assert.equal(mask.restore(mask.input,"观察到⟦ZFM0⟧离子。"),"观察到PO<sub>4</sub><sup>3−</sup>离子。");
});
test("when a formula occupies the start of a line, translate the whole sentence across the change of margin",()=>{
  const line=(text,x,y)=>({text,rect:[x,y,270,y+9],size:10,equation:false,bold:false,paragraphEnd:false});
  const lines=[{...line("The reflectivity is measured for",132,120),followsMath:true},
    line("our samples at room temperature.",24,132)];
  const blocks=L._test.groupsForPage(lines,540,720,new Set());
  assert.equal(blocks.length,2);
  const plan=F.plan([{texts:blocks.map(b=>b.text),layout:{width:540,height:720,blocks}}]);
  assert.equal(plan.groups.length,1);
  assert.equal(plan.groups[0].text,lines.map(l=>l.text).join(" "));
});
test("keep affiliation lines beside a name list without swallowing the abstract",()=>{
  const line=(text,y)=>({text,rect:[20,y,230,y+9],size:9});
  const lines=[line("A. Li, C. Wang, B. Sun",420),line("Institute for Materials Science",430),
    line("University of Science and Technology",440),line("Abstract",450),line("We measured the loss.",460)];
  L._test.markPublicationIdentifiers(lines,760);
  for(const row of lines.slice(0,3))assert.equal(row.identifier,true);
  for(const row of lines.slice(3))assert.ok(!row.identifier);
});
test("column references keep the wrapped entry before its number and retain subsequent acknowledgements",()=>{
  const line=(text,x,y,size=8)=>({text,rect:[x,y,x+193,y+8],size});
  const rows=[line("References",125,400,10),line("[1] A. Smith 2020",32,414),line("[2] B. Li 2021",32,424),
    line("Journal of Materials 12 (2022)",303,40),line("[3] Z. Yuan 2022",303,50),line("[4] X. Xu 2023",303,60),
    line("Acknowledgements",303,83,11),line("We thank our colleagues.",303,96,9)];
  const found=L._test.referenceLines(rows,600,780).kept;
  for(const row of rows.slice(1,6))assert.ok(found.has(row),row.text);
  assert.ok(!found.has(rows[7]));
});
test("an unresponsive call times out and aborts without blocking the following queue entry",async()=>{
  const {FulltextScheduler:S}=env();
  let aborted=false;
  await assert.rejects(S.bounded(cancel=>{cancel(()=>aborted=true);return new Promise(()=>{});},18),/超时/);
  assert.equal(aborted,true);
  const job=()=>({check(){},report(){}}),a=job(),b=job(),c=job();
  await S.enter(a);
  const p=S.enter(b),q=S.enter(c);
  S.cancel(b);
  await assert.rejects(p,/取消/);
  S.leave(a);await q;S.leave(c);
  let peak=0,n=0;
  await Promise.all(Array.from({length:80},()=>S.request(async()=>{peak=Math.max(peak,++n);await delay(3);--n;},()=>{})));
  assert.equal(peak,10);
});
test("a persistent provider echo stops after five retries shared by the page",async()=>{
  const ctx=env();
  let time=0,count=0;
  ctx.Date={now:()=>time};ctx.Zotero.Promise.delay=async ms=>{time+=ms;};
  const api={translate:async text=>{count++;return {status:"success",result:text};}};
  await assert.rejects(ctx.FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},
    ["This sentence must be translated correctly."],1,1,{check(){},report(){}}),/持续返回/);
  assert.equal(count,6);
});
test("direct service errors identify the setting without exposing credentials or blaming the other plugin",async()=>{
  const ctx=env();
  for (const status of [403,429]) {
    let calls=0;
    const api={translate:async()=>{calls++;return {status,result:"fixture-private",
      response:{status,headers:{get:()=>"7200"}}};}};
    await assert.rejects(ctx.FulltextTranslation.page(api,{service:"builtin-custom",langto:"zh-CN"},
      ["This is the text for a sample."],1,1,{check(){},report(){}}),err=>{
        assert.doesNotMatch(err.message,/fixture-private|Translate for Zotero/);
        assert.match(err.message,status===403?/403.*测试连接/:/稍后再试/);
        return true;
      });
    assert.equal(calls,1);
  }
});
test("service profiles isolate target language, endpoint and auth",async()=>{
  const ctx=env(),P=ctx.FulltextProviders._test;
  const cfg={url:"https://example.org/v1",key:"fixture",from:"auto",to:"zh-CN",model:"example"};
  assert.throws(()=>P.checkConfig("openai",{...cfg,url:"http://example.org/"}),/HTTPS/);
  const p=P.build("openai",P.checkConfig("openai",cfg),"source");
  assert.equal(p.url,"https://example.org/v1/chat/completions");
  assert.equal(p.headers.Authorization,"Bearer fixture");
  assert.equal(p.body.messages[1].content,"source");
  const d=P.build("deepl",cfg,"test");
  assert.equal(d.body.target_lang,"ZH");assert.ok(!d.body.source_lang);
  assert.equal(d.headers.Authorization,"DeepL-Auth-Key fixture");
  assert.equal(P.build("custom",cfg,"test").parse({data:"译文"}),"译文");
  assert.ok(!P.build("google",cfg,"test").headers.Authorization);
  assert.equal(ctx.FulltextProviders.ui.options().selected,"deepseek");
  ctx.Zotero.Prefs.set("bilingualPDF.provider","obsolete-choice");
  await assert.rejects(ctx.FulltextProviders.connect(1),/内置翻译服务/);
});
test("STX control hyphens, nested brackets, Eq. refs and trig inline formulas are handled cleanly",()=>{
  assert.equal(T.cleanPunctuation("为\x02核心，图7a\x02f，Fe\x02Co"),"为核心，图7a-f，Fe-Co");
  assert.equal(T.cleanPunctuation("（pH2(g)/pH2O(g))eq值"),"（pH2(g)/pH2O(g)）eq值");
  assert.equal(T.cleanPunctuation("Kolhatkar等人。 涂覆了纳米粒子"),"Kolhatkar等人涂覆了纳米粒子");
  const g=(c,x,y=40,fontName="AdvGulliv-R",br=false)=>({c,fontSize:10,baseline:y,fontName,rotation:0,
    rect:[x,y-2,x+5,y+8],lineBreakAfter:br});
  const lines=L._test.linesForPage([..."fol"].map((c,i)=>g(c,10+i*5)).concat([
    g("\x02",25,40,"AdvGulliv-R",true),...[..."lowing"].map((c,i)=>g(c,10+i*5,52,"AdvGulliv-R",i===5)),
    ...[..."Fe\x02Co"].map((c,i)=>g(c,10+i*5,70,"AdvGulliv-R",i===4))
  ]),[1,0,0,1,0,0],1);
  const blocks=L._test.groupsForPage(lines,540,720,new Set());
  assert.ok(blocks[0].text.includes("following"));
  assert.ok(lines.some(l=>l.text==="Fe-Co"));
  const trig="The permeability satisfies μ′ = 1 + (M/H)cos σ and μ″ = (M/H)sin σ.";
  const trigMask=T.maskFormulas(trig);
  assert.ok(!/cos|sin/.test(trigMask.input),trigMask.input);
  assert.equal(trigMask.restore(trigMask.input,trigMask.input),trig);
  const eqRefMask=T.maskFormulas("Values are calculated in Eq. (7) and Eqs. (4)–(6).");
  assert.ok(!/Eq/.test(eqRefMask.input),eqRefMask.input);
  assert.equal(eqRefMask.restore(eqRefMask.input,"数值由⟦ZFM0⟧和⟦ZFM1⟧计算。"),
    "数值由Eq. (7)和Eqs. (4)–(6)计算。");
});
test("isUntranslatedEcho catches short echoed phrases and mixed-response English sentences",()=>{
  const {isUntranslatedEcho:echo}=env().FulltextTranslation._test;
  assert.equal(echo("the EM absorption [38].","the EM absorption [38].","zh-CN"),true);
  assert.equal(echo("calculated in Eq. (7):","calculated in Eq. (7):","zh-CN"),true);
  assert.equal(echo("FeSiCr alloy","FeSiCr alloy","zh-CN"),false);
  assert.equal(echo(
    "This process will affect loss. Moreover, many stable ferrites such as CoFe2O4 have poor absorption properties due to their low Ms.",
    "该过程会影响损耗。Moreover, many stable ferrites such as CoFe2O4 have poor absorption properties due to their low Ms.",
    "zh-CN"),true);
  assert.equal(echo("We used FeSiCr alloy.","我们使用了 FeSiCr alloy。","zh-CN"),false);
});
test("legacy AdvPSMP13, AdvPSSym, AdvTir_symb, AdvPSMPi6 and EuclidSymbol fonts decode accurately",()=>{
  const decode=(font,c,u=c)=>L._test.legacyGlyph({fontName:font,c,u}).c;
  assert.equal(decode("BFQGCH+AdvPSMP13","X"),"Ω");
  assert.equal(decode("AQXUHK+AdvPSSym","¢"),"′");
  assert.equal(decode("AQXUHK+AdvPSSym","ﬁ"),"→");
  assert.equal(decode("MRJMUU+AdvTir_symb","9"),"×");
  assert.equal(decode("ABCDEF+AdvPSMPi6","h"),"□");
  assert.ok(L._test.isMathFont("HhcyglEuclidSymbol-Italic"));
  assert.ok(L._test.isMathFont("MRJMUU+AdvTir_symb"));
});
test("split equation numbers protect interleaved equation bands and displaced ion charges attach",()=>{
  const row=(text,x,y,size=9)=>({text,rect:[x,y,x+text.length*5,y+size],size,equation:false,bold:false});
  const lines=[
    row("μ′ = 1 + (M/H)cos σ",120,200),
    row("(",500,200),row("1",505,200),row(")",510,200)
  ];
  const kept=L._test.groupsForPage(lines,560,780,new Set());
  assert.equal(kept.length,0);
  const g=(c,x,y=30,fs=10,br=false)=>({c,baseline:y,fontSize:fs,rect:[x,y-fs*.8,x+5,y+fs*.2],lineBreakAfter:br,rotation:0});
  const ionLines=L._test.linesForPage([
    g("P",10),g("O",15),g("4",20,32,7,true),
    g("3",25,27,7),g("−",30,27,7,true)
  ],[1,0,0,1,0,0],1);
  assert.equal(ionLines.length,1);
  assert.equal(ionLines[0].text,"PO<sub>4</sub><sup>3−</sup>");
});
test("centered multi-line titles, multi-line headings, headers, Citation sidebars and text tables",()=>{
  const line=(text,x,y,r,size=16,bold=true)=>({text,rect:[x,y,r,y+size],size,bold,italic:false,equation:false,paragraphEnd:true});
  const titleLines=[
    line("Microwave-Absorbing Properties of De-Aggregated",90,100,510,16,true),
    line("Flake-Shaped Carbonyl-Iron Particle",135,120,465,16,true),
    line("Composites at 2–18 GHz",190,140,410,16,true),
    line("II. RELATIONS BETWEEN MICROWAVE-ABSORBING",310,260,550,10,true),
    line("PROPERTIES AND MATERIAL PARAMETERS",330,274,530,10,true)
  ];
  const groups=L._test.groupsForPage(titleLines,600,790,new Set());
  assert.equal(groups.length,2);
  assert.ok(groups[0].text.includes("Composites at 2–18 GHz"));
  assert.ok(groups[1].text.includes("PROPERTIES AND MATERIAL PARAMETERS"));

  const meta=(text,x,y,size=8)=>({text,rect:[x,y,x+text.length*4,y+size],size});
  const metaLines=[
    meta("Ceramics International 46 (2020) 23985–23996",220,20),
    meta("©ASM International",420,20),
    meta("Yuan et al.",40,20),
    meta("2658—Volume 29(4) April 2020",40,760),
    meta("Citation: Tang, K.; Long, F.; Zhang, F.",30,400),
    meta("Nanomaterials 2025, 15, 268.",30,412),
    meta("Abstract: Ceramic materials",150,400,10)
  ];
  L._test.markPublicationIdentifiers(metaLines,790);
  for(const m of metaLines.slice(0,6))assert.equal(m.identifier,true,m.text);
  assert.ok(!metaLines[6].identifier);

  const cell=(text,x,y,w=90)=>({text,rect:[x,y,x+w,y+9],size:9,bold:false,italic:false,equation:false,paragraphEnd:true});
  const tblLines=[
    cell("Table 1. Comparison of different test methods.",30,100,220),
    cell("Mechanism",30,120,60),cell("Determines S11 and S12",140,120,110),cell("Evaluates absorption",320,120,110),
    cell("Advantages",30,136,60),cell("1. Small sample size",140,136,110),cell("1. Noncontact testing",320,136,110),
    cell("Disadvantages",30,152,65),cell("1. Only one direction",140,152,110),cell("2. Large sample area",320,152,110)
  ];
  const tblBlocks=L._test.groupsForPage(tblLines,580,780,new Set());
  assert.equal(tblBlocks.length,1);
  assert.match(tblBlocks[0].text,/^Table 1\./);
});
test("distribute avoids splitting right after et al. stop",()=>{
  const group={parts:[{text:"due to",block:{rect:[300,600,500,620],size:10}},
    {text:"multiple components. Kolhatkar et al. coated FeCo.",block:{rect:[40,50,250,80],size:10}}],
    text:"due to multiple components. Kolhatkar et al. coated FeCo."};
  const out=F.distribute(group,"由于多种组分。Kolhatkar等人。涂覆了FeCo颗粒。");
  assert.ok(!out[0].endsWith("Kolhatkar等人。"),out[0]);
});

const journalLine=(text,x,y,w,extra={})=>({text,rect:[x,y,x+w,y+8],size:8,bold:false,italic:false,
  equation:false,paragraphEnd:false,...extra});
test("a single Chinese sentence can move completely to the next column, retaining its formula",()=>{
  const text="在氢气中测定样品的矫顽力（H<sub>c</sub>）。";
  const parts=[{text:"The coercivity",block:{limit:7}},{text:"was measured in hydrogen.",block:{limit:22}}];
  const split=()=>Array.from(F.distribute({parts},text,(b,t)=>T.length(t)<=b.limit));
  assert.deepEqual(split(),["",text]);
  parts.reverse();
  assert.deepEqual(split(),[text,""]);
});
test("a three-region paragraph backtracks at sentence boundaries and retains every character",()=>{
  const parts=[3,12,6].map((limit,i)=>({block:{limit},text:["a long clause","in","the end"][i]}));
  const text="氢气在室温下通入。随后测量。";
  assert.deepEqual(Array.from(F.distribute({parts},text,(b,t)=>T.length(t)<=b.limit)),
    ["","氢气在室温下通入。","随后测量。"]);
  const long="当样品温度升高时，氢气分压略有降低，其余参数保持不变。";
  assert.equal(F.distribute({parts},long,()=>false).join(""),long);
});
test("the author, affiliation and contact tail survive without consuming the abstract",()=>{
  const rows=[journalLine("Huaqin Huang, Jian Wang, Zhihao Gao",40,190,392,{size:11}),
    journalLine("School of Materials Science, University of Technology, 243002, China",40,205,470),
    journalLine("Abstract",40,218,62,{bold:true}),journalLine("The coating properties were studied.",40,233,220),
    journalLine("Corresponding author. Institute of Technology, 243002,",41,708,233),
    journalLine("China.",41,719,31)];
  L.markPublicationIdentifiers(rows,780);
  assert.deepEqual(rows.map(l=>!!l.identifier),[true,true,false,false,true,true]);
});
test("a two-line table caption stays translatable and text-only cells remain native",()=>{
  const l=journalLine;
  const cap=[l("TABLE 1 Grain size and internal strain after heat treatment",300,380,244),
    l("at 400<sup>°</sup>C.",300,390,41,{paragraphEnd:true})];
  const cells=[["Sample","Grain size (nm)","Strain (%)"],["Fe","7.9 ± 0.1","Bal."],
    ["Cr","8.2 ± 0.1","0.62"],["Co","10.4","0.52"]].flatMap((row,i)=>
      row.map((s,k)=>l(s,301+80*k,408+14*i,65)));
  const blocks=L.groupsForPage([...cap,...cells],595,782,new Set(),[{role:"table",rect:[298,403,546,464],score:.98}]);
  assert.ok(cells.every(r=>r.tableCell));
  assert.match(blocks.map(b=>T.plain(b.text)).join(" "),/heat treatment at 400°C\./);
  assert.ok(!blocks.some(b=>b.text.includes("Bal.")));
});
test("selectable diagram ratios require an unambiguous printed formula and OCR evidence",()=>{
  const c=env();
  for(const f of ["recognition","document-ai"])vm.runInContext(src(f),c);
  const ai=c.FulltextAI;
  const lines=[journalLine("Fig. 1. Ratio p<sub>H2(g)</sub>/p<sub>H2O(g)</sub>.",40,510,250),
    journalLine("pH2(g)/pH2O(g)",42,240,67)];
  const layout={width:600,height:800,regions:[{role:"image",rect:[20,100,320,500],score:.99}],capture:{lines}};
  assert.equal(ai.needsStructure(layout,{mode:"native"}),false);
  assert.equal(ai.needsStructure(layout,{mode:"smart"}),true);
  const rows=["pH₂(g)/PH20(g)","PH2(g)+PH2O(g)","(PH2(g) /PH20(g))Fe,eq","p2(g)/PH20(g)",
    "pH2(g)/pH2O(g)","pH2(g)/pH2O(g)"].map((s,i)=>[[.07,.20+i*.025,.25,.217+i*.025],i===5?.46:.83,s]);
  ai.attachStructure(layout,{rows},{ppPages:0,ppRows:0,ppFormulas:0,ppDevices:[]});
  assert.deepEqual(Array.from(layout.figureLabels,l=>l.text),["pH2(g)/pH2O(g)","pH2(g)/pH2O(g)"]);
});
test("partial pressure indices measure, print and decorate nested atom counts identically",()=>{
  const s="图1. p<sub>H2(g)</sub>/p<sub>H2O(g)</sub>";
  const html=T.html(s);
  const linked=env().FulltextLinks.decorateBlockHTML(s,[{start:0,end:2,color:"blue"}]);
  for(const v of [html,linked]) {
    assert.equal(v.replace(/<[^>]*>/g,""),"图1. pH2(g)/pH2O(g)");
    assert.equal((v.match(/vertical-align:-0.53em">2</g)||[]).length,2);
  }
  assert.doesNotMatch(T.html("Fe<sub>2</sub>O<sub>3</sub>，H<sub>12</sub>"),/-0.53em/);
});
test("font fallback includes only metadata, references and cells outside the replacement boxes",()=>{
  const c=env();vm.runInContext(src("native"),c);
  const a=journalLine("Author",20,120,80,{identifier:true}),ref=journalLine("[3] Article",40,610,200);
  const body=journalLine("Body",20,333,140),cell=journalLine("Bal.",68,365,24,{tableCell:true});
  const layout={lines:[a,ref,body,cell],refLines:[ref]};
  const fallback=blocks=>Array.from(c.FulltextNative.plan({},layout,blocks).fallback,l=>l.text);
  assert.deepEqual(fallback([]),["Author","[3] Article","Bal."]);
  assert.deepEqual(fallback([{lines:[a]}]),["[3] Article","Bal."]);
});
test("native equation replay requires both a complete font run and clear edges",()=>{
  const c=env();vm.runInContext(src("native"),c);
  const {nativeDisplays,canReplay}=c.FulltextNative._test;
  const e={rect:[20,12,35,20],text:"x=y",glyphBoxes:[["x",20,12,25,20],["=",25,12,30,20],["y",30,12,35,20]]};
  const band={eqRect:e.rect,lines:[e],size:8};
  const layout={width:100,height:100,displayBands:[band],lines:[e],displayLines:new Set([e])};
  const [a]=nativeDisplays(layout,[]);
  assert.ok(a);
  assert.equal(nativeDisplays(layout,[[25,16,53,26]]).length,0);
  const ctx={getImageData(x,y,w,h){const data=new Uint8Array(4*w*h);
    for(let k=20;k<35;k++)data[4*((16-y)*w+(k-x))]=100;
    return {data};}};
  const clean={getContext(){return {getImageData(x,y,w,h){return {data:new Uint8Array(4*w*h)};}};}};
  a.glyphs=e.glyphBoxes.map(([txt,x])=>({txt,x,h:8,mid:16,advance:5}));
  assert.ok(canReplay(a,ctx,clean,1));
  a.glyphs.pop();
  assert.equal(canReplay(a,ctx,clean,1),false);
  a.glyphs.push({txt:"y",x:30,h:8,mid:16,advance:5});
  const border={getImageData(...p){const {data}=ctx.getImageData(...p);data[0]=120;return {data};}};
  assert.equal(canReplay(a,border,clean,1),false);
  a.unsafe=true;
  assert.equal(canReplay(a,ctx,clean,1),false);
});
test("overlapping numerator and denominator bands stay together and stop at surrounding prose",()=>{
  const c=env();vm.runInContext(src("native"),c);
  const {nativeDisplays}=c.FulltextNative._test;
  const row=rect=>({rect,glyphBoxes:[["a",...rect]]});
  const lines=[row([42,85,165,112]),row([42,110,182,131])];
  const layout={width:600,height:760,lines,displayLines:new Set(lines),
    displayBands:lines.map(l=>({size:8,eqRect:l.rect,lines:[l]}))};
  const areas=nativeDisplays(layout,[[36,72,251,84],[36,133,251,153]]);
  assert.equal(areas.length,1);
  assert.equal(areas[0].lines.length,2);
  assert.ok(areas[0].rect[1]>84 && areas[0].rect[3]<133);
  assert.equal(nativeDisplays(layout,[[41,105,85,117]]).length,0);
  layout.displayLines.delete(lines[0]);
  assert.equal(nativeDisplays(layout,[]).length,0);
});
test("a comparison table ends before two columns of discussion even without a model",()=>{
  const l=journalLine;
  const head=l("Table 1. Summary of loss mechanisms.",50,80,370);
  const cells=[100,112,124,136].flatMap(y=>[l("Oxide",50,y,54),l("Interfacial polarization",155,y,155),
    l("3.6",365,y,18),l("5.8",450,y,20),l("[119]",523,y,28)]);
  const body=[l("5. Conclusion and Outlook",50,169,129,{bold:true,size:11}),
    l("In conclusion we examine the contribution from",50,188,241,{size:9}),
    l("the different materials and their components.",50,199,241,{size:9}),
    l("New interfaces and structural defects also",306,169,241,{size:9}),
    l("alter the properties of the material.",306,180,241,{size:9})];
  const kept=(rows,regions)=>L.groupsForPage([head,...cells,...rows],595,782,new Set(),regions).flatMap(b=>b.lines);
  assert.deepEqual(Array.from(kept(body)),[head,...body]);
  assert.deepEqual(Array.from(kept(body.slice(1))),[head,...body.slice(1)]);
  const tight=body.slice(1).map((line,i)=>l(line.text,line.rect[0],147+(i%2)*11,241));
  assert.deepEqual(Array.from(kept(tight,[{role:"table",rect:[45,93,554,145],score:.95}])),[head,...tight]);
  const prose=[l("Table 1 shows the measurements in this section.",50,40,220),
    ...[55,66,77,88].flatMap(y=>[l("Each sample was measured at room temperature.",50,y,239),
      l("The procedure was repeated for the next sample.",305,y,241)])];
  assert.equal(L.groupsForPage(prose,595,782,new Set()).flatMap(b=>b.lines).length,prose.length);
});
test("publisher and licence text inside a figure caption do not suppress the panel description",()=>{
  const rows=[journalLine("Figure 3. A micrograph. Repro-",48,550,490,{paragraphEnd:true,dehyphenate:true}),
    journalLine("duced under Creative Commons Attribution 4.0 (https://creativecommons.org/licenses/by/4.0).",48,560,490),
    journalLine("Published by Springer Nature. The inset shows the interface.",48,570,490,{paragraphEnd:true}),
    journalLine("Creative Commons Attribution 4.0",48,672,220),
    journalLine("https://creativecommons.org/licenses/by/4.0/",48,684,220)];
  L.markPublicationIdentifiers(rows,782);
  const kept=L.groupsForPage(rows,595,782,new Set());
  assert.equal(kept.length,1);
  assert.match(kept[0].text,/Reproduced under Creative Commons.*The inset shows/);
  assert.ok(rows[3].identifier && rows[4].identifier);
  const m=T.maskFormulas(kept[0].text);
  assert.ok(!m.input.includes("https://"));
  assert.equal(m.restore(m.input,m.input),kept[0].text);
});
test("hanging list items retain a broken word and its continuation without absorbing the next item",()=>{
  const rows=[journalLine("c) The need has become ur-",48,210,241,{dehyphenate:true,paragraphEnd:true}),
    journalLine("gent for the absorbers under",61,221,228,{paragraphEnd:true}),
    journalLine("external fields.",61,232,122,{paragraphEnd:true}),
    journalLine("d) Energy is dissipated",48,246,241,{paragraphEnd:true}),
    journalLine("in the sample.",61,257,146)];
  const blocks=L.groupsForPage(rows,595,782,new Set());
  assert.deepEqual(Array.from(blocks,b=>b.text),["c) The need has become urgent for the absorbers under external fields.",
    "d) Energy is dissipated in the sample."]);
});
test("an echoed discourse marker is repaired only before Chinese text with an English source cue",async()=>{
  const api={translate:async()=>({status:"success",result:"实验完成。consequently，结果已知。"})};
  const translate=async (text,langto="zh-CN")=>(await env().FulltextTranslation.page(api,
    {service:"mock",langto},[text],1,1,{check(){},report(){}}))[0];
  const source="The experiment ended. Consequently, the result is known.";
  assert.equal(await translate(source),"实验完成。因此，结果已知。");
  assert.match(await translate(source,"fr"),/consequently/);
  assert.match(await translate("The result was measured."),/consequently/);
});
test("openai prompt omits placeholder rule when input has no markers and checkConfig completes DeepSeek root URLs",()=>{
  const P=env().FulltextProviders._test;
  const ds=P.checkConfig("openai",{url:"https://api.deepseek.com",key:"k",model:"deepseek-chat",from:"en",to:"zh-CN",region:""});
  assert.equal(ds.url,"https://api.deepseek.com/chat/completions");
  const beta=P.checkConfig("openai",{url:"https://api.deepseek.com/beta",key:"k",model:"deepseek-chat",from:"en",to:"zh-CN",region:""});
  assert.equal(beta.url,"https://api.deepseek.com/beta/chat/completions");
  const plainReq=P.build("openai",ds,"Ordinary scientific sentence without formulas.");
  assert.ok(!/ZFM/i.test(plainReq.body.messages[0].content),plainReq.body.messages[0].content);
  const maskedReq=P.build("openai",ds,"Permittivity is ⟦ZFM0⟧ here.");
  assert.ok(/⟦ZFM<number>⟧/.test(maskedReq.body.messages[0].content));
  assert.ok(!/⟦ZFMn⟧/.test(maskedReq.body.messages[0].content));
});
test("translation retries and strips hallucinated ZFM placeholders in both unmasked and masked chunks",async()=>{
  const seen=new Map();
  const api={translate:async(text)=>{
    const n=(seen.get(text)||0)+1;
    seen.set(text,n);
    if(text.includes("Experimental results"))return{status:"success",result:n===1?"实验结果⟦ZFMn⟧。":"实验结果。"};
    if(text.includes("⟦ZFM0⟧"))return{status:"success",result:"在⟦ZFM0⟧和⟦ZFMn⟧处。"};
    return{status:"success",result:"在ε′和2.4 GHz处。"};
  }};
  const out=await env().FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},[
    "Experimental results.",
    "At ε′ and 2.4 GHz."
  ],1,1,{check(){},report(){}});
  assert.equal(out[0],"实验结果。");
  assert.ok(!/ZFM/i.test(out[1]),out[1]);
  assert.match(out[1],/ε′/);
});
test("an unmasked retry cannot absorb an isotope, change a ratio or lose the side of an exponent",async()=>{
  const exact=(s,t)=>T.faithfulFallback([{text:s,math:true}],t);
  for(const [formula,changed] of [
    ["1∶3", "11∶3"],["8∶3∶100","8∶3∶1000"],["3∶1","3∶1∶2"],["57∶2","−57∶2"],
    ["⁵⁷Fe","⁵⁶Fe"],["Fe(OH)₃","Fe(OH)₂"],["10⁻¹¹","10¹¹"],["z≤8","z<8"],
    ["6 × 10<sup>−9</sup>","6 × 10<sub>−9</sub>"]]){
    assert.ok(exact(formula,"数值取 "+formula+"。"));
    assert.ok(!exact(formula,"数值取 "+changed+"。"),formula);
  }
  const pair=["ε′","ε′′"].map(text=>({math:true,text}));
  assert.ok(T.faithfulFallback(pair,"ε′′与ε′。"));
  assert.ok(!T.faithfulFallback(pair,"只有ε′′。"));
  const api={translate:async text=>({status:"success",
    result:text.includes("⟦ZFM")?"按比例混合。":text.includes("8∶3")?"按8∶3∶10混合。":"按比例混合"})};
  const result=await env().FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},
    ["The blend was prepared in the ratio 8∶3∶100."],1,1,{check(){},report(){}});
  assert.match(result[0],/8∶3∶100/);
});
test("ASCII double-quote primes normalize to double-prime without touching Chinese quotes",()=>{
  assert.equal(T.cleanPunctuation('虚部ε"和μ"以及“μ”保持原样。'),'虚部ε″和μ″以及“μ”保持原样。');
  const g=(c,x,size=10)=>({c,u:c,rect:[x,100,x+5,110],box:[x,100,x+5,110],size,baselineY:108,fontSize:size,
    fontName:"Times",rotation:0,spaceAfter:false,mathFont:false,mathExt:false});
  const line=L._test.lineText([g("ε",10),g('"',16),g(" ",21),g("μ",25),g("”",31)]);
  assert.equal(line.text,"ε″ μ″");
});
test("publisher date labels format compactly and stay in separate layout blocks",()=>{
  assert.equal(T.label("Received 23 July 2021","zh-CN"),"收稿 2021年7月23日");
  assert.equal(T.label("Received in revised form 30 August 2021","zh-CN"),"修回 2021年8月30日");
  assert.equal(T.label("Accepted 2 September 2021","zh-CN"),"录用 2021年9月2日");
  assert.equal(T.label("Available online 4 September 2021","zh-CN"),"在线发表 2021年9月4日");
  assert.equal(T.label("Published online 4 September 2021","zh-HK"),"線上發表 2021年9月4日");
  assert.equal(T.label("Received: 09 July 2015","zh-CN"),"收稿 2015年7月9日");
  const rows=[
    journalLine("Received 23 July 2021",35,120,90,{paragraphEnd:true}),
    journalLine("Received in revised form 30 August 2021",35,130,130,{paragraphEnd:true}),
    journalLine("Accepted 2 September 2021",35,140,95,{paragraphEnd:true})
  ];
  const blocks=L.groupsForPage(rows,595,793,new Set());
  assert.equal(blocks.length,3);
});
test("multi-line Table captions stay intact and left-column tables do not swallow right-column prose",()=>{
  const l=journalLine;
  const t3=[
    l("Table 3",40,520,35),
    l("Interparticle eddy current coefficients for FeSiCr-based SMCs with a",40,531,500),
    l("CeO2·SiO2 composite insulation layer.",40,542,160,{paragraphEnd:true}),
    l("Sample",40,560,40),l("50 kHz",200,560,35),l("100 kHz",320,560,40),
    l("Compacts",40,575,45),l("464",200,575,20),l("1856",320,575,25),
    l("Layer A",40,589,40),l("14.7",200,589,22),l("58.8",320,589,22),
    l("Layer B",40,603,40),l("9.1",200,603,18),l("36.4",320,603,22)
  ];
  const b3=L.groupsForPage(t3,595,793,new Set());
  assert.ok(b3.some(b=>b.text.includes("CeO2·SiO2 composite insulation layer.")));
  assert.ok(!b3.some(b=>b.text.includes("Compacts")));

  const patelli=[
    l("Table 2",37,540,35),
    l("Valence electrons per atom and reduced remanence of",37,550,250),
    l("Fe100-xCox NPs.",37,560,80,{paragraphEnd:true}),
    l("Alloy",37,575,30),l("s",120,575,15),l("Hc",200,575,20),
    l("Fe",37,590,20),l("218",120,590,20),l("29",200,590,15),
    l("Fe76Co24",37,604,40),l("239",120,604,20),l("35",200,604,15),
    l("Co",37,618,20),l("162",120,618,20),l("60",200,618,15),
    l("magnetic single-domain NPs as Hc = K/μ0Ms [29,34].",307,575,252,{paragraphEnd:true}),
    l("uniaxial anisotropy [34].",307,618,90,{paragraphEnd:true})
  ];
  const bp=L.groupsForPage(patelli,595,793,new Set());
  assert.ok(bp.some(b=>b.text.includes("magnetic single-domain NPs")));
  assert.ok(bp.some(b=>b.text.includes("uniaxial anisotropy [34].")));
});
test("equation band expansion preserves following-equation lead-in and hanging list ii) merges hyphenated word",()=>{
  const l=journalLine;
  const eqPage=[
    l("spheroidal particles can be calculated using the fol-",40,100,220,{dehyphenate:true,paragraphEnd:true}),
    l("lowing equation [1]:",40,112,95,{paragraphEnd:true}),
    l("P = (πdB)^2",90,130,80,{equation:true,paragraphEnd:true}),
    l("(5)",250,130,15,{equation:false,paragraphEnd:true})
  ];
  const beq=L.groupsForPage(eqPage,595,793,new Set());
  assert.equal(beq.length,1);
  assert.match(beq[0].text,/using the following equation \[1\]:$/);

  const listPage=[
    l("i) Moderate impedance matching.",40,100,200,{paragraphEnd:true}),
    l("ii) Maximum utilization of interface effect. The |Δη| be-",40,115,460,{dehyphenate:true,paragraphEnd:true}),
    l("tween core and shell is as large as possible.",51,126,180,{paragraphEnd:true})
  ];
  const bl=L.groupsForPage(listPage,595,793,new Set());
  assert.equal(bl.length,2);
  assert.match(bl[1].text,/between core and shell/);
});
test("inline-formula right-side prose stays separate and is not dropped by shadow deduplication",()=>{
  const l=journalLine;
  const rows=[
    l("Let's do a simple calculation, if the amplitude of the",307,300,253),
    l("incident EM waves is A0, then the amplitude reflected",307,311,253),
    l("by the AA interface is: A1 =",307,325,102),
    l("√(rA0^2)",412,325,18,{equation:true}),
    l(". Such, the reflection loss is: RL =",432,325,122,{paragraphEnd:true})
  ];
  const blocks=L.groupsForPage(rows,595,793,new Set());
  assert.ok(blocks.length>=2);
  assert.ok(blocks.some(b=>b.text.includes(". Such, the reflection loss is: RL =")));
});
test("markPublicationIdentifiers protects plain author lists, S Supporting Information, Publisher's Note, and bottom footnotes",()=>{
  const l=journalLine;
  const rows=[
    l("Temperature-Dependent Oxidation Behavior of Alloy",90,80,320,{size:14,bold:true,paragraphEnd:true}),
    l("Jiaqi Shi, Tiebang Zhang, Bing Wang, Xuhu Zhang, Lin Song, and Rui Hu",164,120,265,{size:9,paragraphEnd:true}),
    l("Zhixiao Wang, Tao Yang, Linlin Zhou, Xinmei Hou,* Zhi Fang, and Yanglong Hou*",120,135,340,{size:9,paragraphEnd:true}),
    l("S Supporting Information",50,240,120,{size:9,paragraphEnd:true}),
    l("Jiaqi Shi, Tiebang Zhang, Lin Song, and Rui Hu, State Key",46,680,239,{size:7.5}),
    l("Laboratory of Solidification Processing, NPU.",46,690,190,{size:7.5,paragraphEnd:true}),
    l("Publisher’s Note Springer Nature remains neutral with regard to",309,420,238,{size:7.5}),
    l("jurisdictional claims in published maps and institutional affilia-",309,430,238,{size:7.5,dehyphenate:true}),
    l("tions.",309,440,20,{size:7.5,paragraphEnd:true})
  ];
  L.markPublicationIdentifiers(rows,792);
  assert.ok(!rows[0].identifier,"Title must not be marked identifier");
  for(const r of rows.slice(1)) assert.ok(r.identifier,"Expected identifier: "+r.text);
});
test("DeepSeek Flash batch and single builds disable thinking, include glossary/title, and parse JSON safely",()=>{
  const P=env().FulltextProviders._test;
  const flash=P.checkConfig("openai",{url:"https://api.deepseek.com",key:"k",model:"deepseek-flash",from:"en",to:"zh-CN",region:""});
  const gpt=P.checkConfig("openai",{url:"https://api.openai.com/v1",key:"k",model:"gpt-4o",from:"en",to:"zh-CN",region:""});
  const glossary="microwave absorption=微波吸收\nreflection loss:反射损耗\ninvalid line";
  assert.equal(JSON.stringify(P.parseGlossary(glossary)),JSON.stringify([["microwave absorption","微波吸收"],["reflection loss","反射损耗"]]));
  const sReq=P.build("openai",flash,"Simple text.",{title:"FeCo Absorbers",glossary,disableThinking:true});
  assert.equal(sReq.body.thinking?.type,"disabled");
  assert.equal(sReq.body.temperature,0.1);
  assert.match(sReq.body.messages[0].content,/FeCo Absorbers/);
  assert.match(sReq.body.messages[0].content,/microwave absorption => 微波吸收/);
  assert.ok(!/ZFM/i.test(sReq.body.messages[0].content));
  const bReq=P.buildBatch("openai",flash,[{id:0,text:"Sample text."},{id:1,text:"At ⟦ZFM0⟧."}],{title:"FeCo Absorbers",glossary,disableThinking:true});
  assert.equal(bReq.body.thinking?.type,"disabled");
  assert.equal(bReq.body.response_format?.type,"json_object");
  assert.match(bReq.body.messages[0].content,/⟦ZFM<number>⟧/);
  const gptReq=P.build("openai",gpt,"Simple text.",{disableThinking:true});
  assert.equal(gptReq.body.thinking,undefined);
  assert.equal(gptReq.body.temperature,0.1);
  const parsed=P.parseBatchResponse('```json\n{"translations":[{"id":0,"text":"样本文本。"},{"id":1,"text":"在⟦ZFM0⟧处。"}]}\n```',[0,1]);
  assert.equal(parsed.get(0),"样本文本。");
  assert.equal(parsed.get(1),"在⟦ZFM0⟧处。");
});
test("FulltextTranslation.page uses translateBatch and falls back only failed/echoed items",async()=>{
  let batchCalls=0, singleCalls=[];
  const api={
    translateBatch:async(items)=>{
      batchCalls++;
      return{status:"success",result:JSON.stringify({translations:[
        {id:0,text:"第一个完整句子。"},
        {id:1,text:"Experimental echo that stays English."},
        {id:2,text:"在⟦ZFMn⟧处测量。"}
      ]})};
    },
    translate:async(text)=>{
      singleCalls.push(text);
      if(text.includes("echo"))return{status:"success",result:"已回退重译的第二句。"};
      return{status:"success",result:"在2.4 GHz处测量。"};
    }
  };
  const quality={batchHits:0,fallbackBlocks:0};
  const out=await env().FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},[
    "First complete sentence.",
    "Experimental echo that stays English.",
    "Measured at 2.4 GHz."
  ],1,1,{check(){},report(){},quality});
  assert.equal(batchCalls,1);
  assert.equal(singleCalls.length,2);
  assert.equal(out[0],"第一个完整句子。");
  assert.equal(out[1],"已回退重译的第二句。");
  assert.equal(out[2],"在2.4 GHz处测量。");
  assert.equal(quality.batchHits,1);
  assert.equal(quality.fallbackBlocks,2);
});
test("archived translated results cannot be accidentally re-submitted",()=>{
  const ctx=env();
  assert.ok(ctx.FulltextOutput.isResult({isPDFAttachment:()=>true,getField:()=>"重排对照 · Demo",attachmentFilename:"demo.pdf"}));
  assert.ok(ctx.FulltextOutput.isResult({isPDFAttachment:()=>true,getField:()=>"Demo",attachmentFilename:"demo - 重排对照.pdf"}));
});

test("FulltextLinks transforms rects, extracts glyph anchor text, and matches numeric/author-year/cross-ref citations",()=>{
  const ctx=env();
  const L=ctx.FulltextLinks._test;

  // 1) Coordinate round-trip: upright and 90-deg rotated
  const upright=[1,0,0,-1,0,792];
  const disp1=L.pdfToDisplayRect([100,600,140,612],upright);
  assert.equal(JSON.stringify(disp1),JSON.stringify([100,180,140,192]));
  assert.equal(JSON.stringify(L.displayToPdfRect(disp1,upright)),JSON.stringify([100,600,140,612]));

  const rot90=[0,1,1,0,0,0];
  const dispRot=L.pdfToDisplayRect([50,120,70,200],rot90);
  assert.equal(JSON.stringify(L.displayToPdfRect(dispRot,rot90)),JSON.stringify([50,120,70,200]));

  // 2) Glyph anchor text extraction
  const block={lines:[{size:9,glyphBoxes:[
    ["[",98,180,101,190],["1",102,180,107,190],["2",108,180,113,190],[",",114,180,116,190],
    ["1",120,180,125,190],["3",126,180,131,190],["]",132,180,135,190]
  ]}]};
  assert.equal(L.extractAnchorText([101,179,114,191],block,[]),"12");
  assert.equal(L.extractAnchorText([119,179,132,191],block,[]),"13");

  // 3) Citation matching in Chinese translation
  const zh1="正如图 2 所示，已有文献 [12, 13] 与先前研究<sup>14,15</sup> 报道了类似结果，参见表 1 与式 (3)，详见 Wang 等人（2023）。";
  const m12=L.matchLinkInTranslation("12",zh1,[]);
  const m13=L.matchLinkInTranslation("13",zh1,[[m12.start,m12.end]]);
  assert.equal(zh1.slice(m12.start,m12.end),"12");
  assert.equal(zh1.slice(m13.start,m13.end),"13");
  const m14=L.matchLinkInTranslation("14",zh1,[]);
  assert.equal(ctx.FulltextText.plain(zh1).slice(m14.start,m14.end),"14");
  const mFig=L.matchLinkInTranslation("Fig. 2",zh1,[]);
  assert.equal(ctx.FulltextText.plain(zh1).slice(mFig.start,mFig.end),"图 2");
  const mTbl=L.matchLinkInTranslation("Table 1",zh1,[]);
  assert.equal(ctx.FulltextText.plain(zh1).slice(mTbl.start,mTbl.end),"表 1");
  const mEq=L.matchLinkInTranslation("Eq. (3)",zh1,[]);
  assert.equal(ctx.FulltextText.plain(zh1).slice(mEq.start,mEq.end),"式 (3)");
  const mAY=L.matchLinkInTranslation("(Wang et al., 2023)",zh1,[]);
  assert.match(ctx.FulltextText.plain(zh1).slice(mAY.start,mAY.end),/Wang.*2023/);

  // 4) Repeated citation [5] matches in order via usedRanges
  const zhRep="方法 [5] 改进了早期方案 [5]。";
  const rA=L.matchLinkInTranslation("[5]",zhRep,[]);
  const rB=L.matchLinkInTranslation("[5]",zhRep,[[rA.start,rA.end]]);
  assert.ok(rA && rB && rB.start > rA.end,"repeated citation should advance to second occurrence");
});

test("FulltextEquations detects display equations, reconstructs LaTeX offline, validates, and renders rich math HTML",()=>{
  const ctx=env();
  const E=ctx.FulltextEquations._test;

  // 1) Detect numbered (1), unnumbered standalone, and PP-StructureV3 region while protecting prose
  const layout={
    width:600,height:800,
    blocks:[
      {text:"Prose above equation.",rect:[40,120,280,150],lines:[]},
      {text:"Prose below equation.",rect:[40,210,280,250],lines:[]}
    ],
    lines:[
      {text:"Z<sub>in</sub> − Z<sub>0</sub>",rect:[100,160,180,172],size:9,equation:true,ruleRects:[[95,175,185,176]]},
      {text:"Z<sub>in</sub> + Z<sub>0</sub>",rect:[100,178,180,190],size:9,equation:true},
      {text:"(1)",rect:[260,168,280,180],size:9,equation:false},
      {text:"K<sub>s</sub> = (1 − 3N)σ<sub>s</sub><sup>2</sup>",rect:[80,280,220,294],size:9,equation:true}
    ],
    regions:[
      {role:"formula",rect:[340,320,540,350],latex:"E = mc^2"}
    ]
  };
  const eqs=E.extractDisplayEquations(layout);
  assert.equal(eqs.length,3);
  assert.equal(eqs[0].number,"(1)");
  assert.ok(eqs[0].eraseRect[1]>=150,"eraseRect must not overlap prose block above");
  assert.ok(eqs[0].eraseRect[3]<=210,"eraseRect must not overlap prose block below");
  assert.equal(eqs[1].number,"");
  assert.equal(eqs[2].ppLatex,"E = mc^2");

  // 2) Offline fraction & Greek reconstruction
  const tex=E.reconstructLatexFromLines(eqs[0]);
  assert.match(tex,/\\frac\{Z_\{in\} - Z_\{0\}\}\{Z_\{in\} \+ Z_\{0\}\}/);
  const tex2=E.reconstructLatexFromLines(eqs[1]);
  assert.match(tex2,/\\sigma/);

  // 3) Validation
  assert.equal(E.validateLatex("$$\\frac{a}{b}$$"),"\\frac{a}{b}");
  assert.equal(E.validateLatex("\\frac{a}{b"),null);
  assert.equal(E.validateLatex("Sorry, I cannot recognize this formula."),null);

  // 4) Rich HTML rendering
  const html=E.renderEquationHTML("\\frac{\\alpha + \\sqrt{x}}{2} + \\sum_{i=1}^{n} \\begin{pmatrix} a & b \\end{pmatrix}","(1)");
  assert.match(html,/m-frac/);
  assert.match(html,/m-sqrt/);
  assert.match(html,/m-bigop/);
  assert.match(html,/m-matrix/);
  assert.match(html,/\(1\)/);
});

test("beta.13 equation splitting (Fu p8 + Tang p4), stretchy delimiters, Shi/Chen/MDPI/Table I links, decorateBlockHTML, and buildMediaTargets",()=>{
  const ctx=env();
  const E=ctx.FulltextEquations._test;
  const L=ctx.FulltextLinks._test;

  // 1) Two stacked unnumbered equations separated by 8.2pt must split into 2 bands
  const fuLayout={
    width:595,height:842,blocks:[],
    lines:[
      {text:"RL = -20 log|(Z<sub>in</sub> − Z<sub>0</sub>)/(Z<sub>in</sub> + Z<sub>0</sub>)|",rect:[310,573.9,410,596.4],size:9.5,equation:true},
      {text:"Z<sub>in</sub> = Z<sub>0</sub>√(μ<sub>r</sub>/ε<sub>r</sub>)tanh(j(2πft/c)√(μ<sub>r</sub>ε<sub>r</sub>))",rect:[280,604.6,443,628.6],size:9.5,equation:true}
    ],
    regions:[]
  };
  const fuEqs=E.extractDisplayEquations(fuLayout);
  assert.equal(fuEqs.length,2,"two stacked unnumbered equations 8.2pt apart must stay separate");

  // 2) Stacked numbered equations (4) and (5) must not swallow each other's line
  const tangLayout={
    width:595,height:842,blocks:[],
    lines:[
      {text:"ε<sub>r</sub> = ε' − jε''",rect:[240,420,310,432],size:9.5,equation:true},
      {text:"(4)",rect:[530,420,545,432],size:9.5,equation:false},
      {text:"μ<sub>r</sub> = μ' − jμ''",rect:[240,438,310,450],size:9.5,equation:true},
      {text:"(5)",rect:[530,438,545,450],size:9.5,equation:false}
    ],
    regions:[]
  };
  const tangEqs=E.extractDisplayEquations(tangLayout);
  assert.equal(tangEqs.length,2);
  assert.equal(tangEqs[0].number,"(4)");
  assert.equal(tangEqs[1].number,"(5)");
  assert.match(E.reconstructLatexFromLines(tangEqs[0]),/\\varepsilon/);
  assert.match(E.reconstructLatexFromLines(tangEqs[1]),/\\mu/);

  // 3) Stretchy delimiters around fraction
  const delimHtml=E.renderEquationHTML(String.raw`RL = -20\log\left|\frac{Z_{in}-Z_0}{Z_{in}+Z_0}\right|`);
  assert.match(delimHtml,/m-delim-group/);
  assert.match(delimHtml,/m-delim/);

  // 4) Parenthesized/dashed superscripts & descender disambiguation
  const zhShi="已有研究表明<sup>1,2)</sup>及后续报道<sup>3-5)</sup>和文献<sup>20)</sup>均观察到类似现象。";
  assert.ok(L.matchLinkInTranslation("1,",zhShi,[]),"1, should match inside sup 1,2)");
  assert.ok(L.matchLinkInTranslation("2)",zhShi,[]),"2) should match inside sup 1,2)");
  assert.ok(L.matchLinkInTranslation("3-",zhShi,[]),"3- should match inside sup 3-5)");
  assert.ok(L.matchLinkInTranslation("-5)",zhShi,[]),"-5) should match inside sup 3-5)");
  assert.ok(L.matchLinkInTranslation("20)",zhShi,[]),"20) should match inside sup 20)");

  const chenBlock={lines:[
    {size:9,rect:[40,100,200,111],glyphBoxes:[["t",145,100,148,111],["s",148,100,152,111]]},
    {size:9,rect:[40,113,200,124],glyphBoxes:[["1",146,113,149,122],["1",149,113,152,122]]}
  ]};
  const ctxInfo=L.extractAnchorContext([145,112,152,123],chenBlock,[]);
  assert.equal(ctxInfo.text,"11","single-line link must pick max-vertical-overlap line");

  // 5) MDPI bare "1a" preceded by "Figure" + Dai/Zhang punctuation & Roman Table I
  const zhFigTbl="如图 1a 和图 2a 所示，实验参数列于表 1 与表 II 中。";
  assert.ok(L.matchLinkInTranslation("1a",zhFigTbl,[],"Figure"));
  assert.ok(L.matchLinkInTranslation("(Fig. 2a",zhFigTbl,[]));
  assert.ok(L.matchLinkInTranslation("Table I",zhFigTbl,[]));

  // 6) decorateBlockHTML preserves <sup> and applies color/bg/underline
  const decorated=L.decorateBlockHTML("研究<sup>1,2</sup>见图 1。",[
    {start:2,end:5,color:"rgb(0,0,255)",underline:true},
    {start:6,end:9,color:"rgb(8,117,183)",bg:"rgb(220,240,255)"}
  ]);
  assert.match(decorated,/color:rgb\(0,0,255\)/);
  assert.match(decorated,/text-decoration:underline/);
  assert.match(decorated,/background-color:rgb\(220,240,255\)/);
  assert.match(decorated,/<sup /);

  // 7) buildMediaTargets indexes captions and ignores prose mentions
  const mediaTargets=L.buildMediaTargets([
    {layout:{transform:[1,0,0,-1,0,792],lines:[
      {text:"Fig. 1 shows the schematic diagram.",rect:[40,100,220,110]},
      {text:"Figure 1. Schematic illustration of FeCo@C.",rect:[40,300,260,310]},
      {text:"Table I. Summary of properties.",rect:[40,500,220,510]}
    ]}}
  ],[{ref:"PAGE0"}]);
  assert.ok(mediaTargets.has("fig:1"));
  assert.ok(mediaTargets.has("table:1"));
  assert.ok(mediaTargets.has("table:i"));
  assert.ok(mediaTargets.get("fig:1").pdfY > 480 && mediaTargets.get("fig:1").pdfY < 510);

  // 8) Strategy 1d matches (Ref 1, 2) / （文献 3-5） / （参考文献 1, 2） split numeric anchors
  const refHtml="高温氧化行为已有广泛研究（参考文献 1, 2）和（文献 3-5）及 Wang 等人（文献 17）。";
  const usedShi=[];
  for (const tok of ["1,", "2)", "3-", "-5)", "17)"]) {
    const m=L.matchLinkInTranslation(tok, refHtml, usedShi);
    assert.ok(m, `Expected Strategy 1d match for ${tok}`);
    usedShi.push([m.start, m.end]);
  }
});

test("beta.16 de-interleaves stacked sub+sup, preserves paragraph indents, samples chromatic ink over black, localizes Eq/Fig/Ref/matrix, and fixes links",async()=>{
  const PDFLib=require("../src/vendor/pdf-lib.min.js");
  const ctx=env();
  ctx.PDFLib=PDFLib;
  const L=ctx.FulltextLayout || ctx.PDFLayout;
  const T=ctx.FulltextText;
  const Lk=ctx.FulltextLinks._test;

  // 1) De-interleave stacked sub+sup (Huang p10: P_e^inter, P_e^cl) and strip space before combining overbar (Xiao p3: Pm3̅m)
  const g=(c,x,y=40,fs=10,br=false,sp=false)=>({
    c,fontSize:fs,baseline:y,rect:[x,y-fs*.8,x+4,y+fs*.2],lineBreakAfter:br,paragraphBreakAfter:br,spaceAfter:sp,rotation:0,fontName:"Times"
  });
  const stacked=L._test.lineText([
    g("T",1,40,10),g("h",5,40,10),g("e",9,40,10,false,true),
    g("P",15,40,10),
    g("i",20,36,6.5),g("e",20,43,6.5),g("n",23,36,6.5),g("t",26,36,6.5),g("e",29,36,6.5),g("r",32,36,6.5,false,true),
    g("a",38,40,10),g("n",43,40,10),g("d",48,40,10,false,true),
    g("P",55,40,10),g("c",60,36,6.5),g("e",60,43,6.5),g("l",63,36,6.5),
    g(" ",68,40,10),g("v",72,40,10),g("a",77,40,10),g("l",82,40,10),g("u",87,40,10),g("e",92,40,10),g("s",97,40,10)
  ].map(x=>({...x,box:x.rect,size:x.fontSize,baselineY:x.baseline})));
  assert.equal(stacked.text,"The P<sub>e</sub><sup>inter</sup> and P<sub>e</sub><sup>cl</sup> values");

  const overbar=L._test.lineText([
    g("P",10,40,10),g("m",15,40,10),g("3",20,40,10,false,true),g("\u0305",20,40,10),g("m",25,40,10)
  ].map(x=>({...x,box:x.rect,size:x.fontSize,baselineY:x.baseline})));
  assert.equal(overbar.text,"Pm3\u0305m");

  // 2) inlineMath keeps combining tilde U+0303 inside radical (Lv p60)
  const radAtoms=[
    g("a",5,40,10),g("n",10,40,10),g("d",15,40,10,false,true),
    g("=",22,40,10,false,true),
    g("√",30,40,10),g("\u0303",38,39,7),g("μ",38,40,10),g("(",44,40,10),g("ω",48,40,10),g(")",53,40,10),
    g("=",62,40,10,false,true),g("1",70,40,10)
  ];
  const radOut=L._test.inlineMath(radAtoms,[[35,48,58]]);
  assert.ok(radOut.some(a=>a.c.startsWith("√(")&&a.c.includes("μ")),`Expected inlineMath radical with tilde: ${radOut.map(a=>a.c).join("|")}`);

  // 3) groupsForPage splits indented paragraphs, justified short-ending lines, ACS run-in headings, and keeps normal firstIndent
  const jLine=(text,x,y,r,extra={})=>({text,rect:[x,y,r,y+9],size:9,bold:false,italic:false,equation:false,paragraphEnd:true,...extra});
  const paraLines=[
    jLine("First paragraph starts with indent and ends with a",52,100,260,{paragraphEnd:false}),
    jLine("superscript citation.<sup>19</sup>",40,111,160,{paragraphEnd:true}),
    jLine("Second paragraph also starts indented here.",52,123,260,{paragraphEnd:false}),
    jLine("2.3. Synthesis of composite particles.",40,136,210,{bold:true,paragraphEnd:true})
  ];
  const paraBlocks=L._test.groupsForPage(paraLines,595,792,new Set());
  assert.equal(paraBlocks.length,3,"must split on newParaIndent after superscript citation and on ACS run-in heading");
  assert.equal(paraBlocks[0].firstIndent,12,"normal paragraph firstIndent must be preserved");

  // 4) chromaticInkColor picks blue link pixels over black neighbor pixels, returns undefined for pure black
  const mkCtx=(pixels,w,h)=>({getImageData:()=>({data:Uint8ClampedArray.from(pixels)})});
  const blackAndBlue=mkCtx([0,0,0,255, 26,74,160,255, 26,74,160,255],3,1);
  const whiteBg=mkCtx([255,255,255,255, 255,255,255,255, 255,255,255,255],3,1);
  assert.equal(L._test.chromaticInkColor(blackAndBlue,whiteBg,0,0,3,1),"rgb(26,74,160)");
  const pureBlack=mkCtx([0,0,0,255, 10,10,10,255, 20,20,20,255],3,1);
  assert.equal(L._test.chromaticInkColor(pureBlack,whiteBg,0,0,3,1),undefined);

  // 5) text.js cleanPunctuation, formulaSpacing, chemicalDash, restore pre-tag whitespace
  assert.equal(T.cleanPunctuation("得到了很好的保持。<sup>19</sup>在我们"),"得到了很好的保持<sup>19</sup>。在我们");
  assert.equal(T.cleanPunctuation("反射回大气中。<sup>[23]</sup>进入"),"反射回大气中<sup>[23]</sup>。进入");
  assert.equal(T.cleanPunctuation("表1SiCf/SiCSRAS的结构参数。"),"表1 SiCf/SiCSRAS的结构参数。");
  assert.equal(T.chemicalDash("γ′-","Ni<sub>3</sub>"),true);
  assert.equal(T.chemicalDash("IN-","738LC"),true);
  const spacedMask=T.maskFormulas("RL<sub>min</sub> is − 87.2 dB and 10 − 5.");
  assert.ok(spacedMask.restore(spacedMask.input,spacedMask.input).includes("−87.2"));
  const rest=T.restore("The RL <sub>min</sub> and RL<sub>min</sub> are shown.","其RLmin与RLmin如图所示。");
  assert.equal(rest,"其RL<sub>min</sub>与RL<sub>min</sub>如图所示。");

  // 6) translation.js restoreConnectors localizes Eq./Fig./Ref./matrix and moves post-period sup
  const api={translate:async()=>({status:"success",result:"于γ-matrix中，根据Eq. (1)和如Fig. 1d-1e所示，经ref. [189]许可转载。<sup>19</sup>"})};
  const [loc]=await ctx.FulltextTranslation.page(api,{service:"mock",langto:"zh-CN"},
    ["In γ-matrix, by Eq. (1) and Fig. 1d-1e, reproduced from ref. [189].<sup>19</sup>"],1,1,{check(){},report(){}});
  assert.ok(loc.includes("γ-基体"),loc);
  assert.ok(loc.includes("式 (1)"),loc);
  assert.ok(loc.includes("图 1d-1e"),loc);
  assert.ok(loc.includes("参考文献 [189]"),loc);
  assert.ok(loc.includes("<sup>19</sup>。"),loc);

  // 7) links.js caption exclusion & subfigure range matching
  assert.equal(Lk.isCaptionBlock("表1 Ni-20Cr-18W高温合金的化学成分"),true);
  assert.equal(Lk.isCaptionBlock("表3FeSi3.7Cr4.5压坯和绝缘层"),true);
  assert.equal(Lk.isCaptionBlock("图3，不同温度下的性能"),true);
  assert.equal(Lk.isCaptionBlock("图 5 显示了在不同温度下测得的反射率"),false);
  const zhSub="如图 4a–f、图 3d、e 与图 2(a)和(b)所示。";
  assert.ok(Lk.matchLinkInTranslation("Fig. 4a-f",zhSub,[]));
  assert.ok(Lk.matchLinkInTranslation("Fig. 3d,e",zhSub,[]));
  assert.ok(Lk.matchLinkInTranslation("Fig. 2(a)",zhSub,[]));

  // 8) destSignature handles both PDFString named destinations and PDFArray destinations without throwing
  const pdfDoc=await PDFLib.PDFDocument.create();
  const namedAnnot=pdfDoc.context.obj({Subtype:PDFLib.PDFName.of("Link"),Dest:PDFLib.PDFString.of("cite.ref1")});
  const arrAnnot=pdfDoc.context.obj({Subtype:PDFLib.PDFName.of("Link"),Dest:[0,PDFLib.PDFName.of("Fit")]});
  assert.equal(Lk.destSignature(namedAnnot),"D:S:cite.ref1");
  assert.match(Lk.destSignature(arrAnnot),/^D:Arr:/);
});

test("beta.17 fixes P0/P1: subset font collision, exact printed links, ghost/dead links, diacritics/overbar, flow, twin remap, localization, and layout guards",async()=>{
  const PDFLib=require("../src/vendor/pdf-lib.min.js");
  const {PDFName,PDFString,PDFArray}=PDFLib;
  const ctx=env();
  ctx.PDFLib=PDFLib;
  vm.runInContext(src("native"),ctx);
  const L=ctx.FulltextLayout || ctx.PDFLayout;
  const T=ctx.FulltextText;
  const F=ctx.FulltextFlow;
  const Lk=ctx.FulltextLinks;
  const Lkt=Lk._test;
  const Nat=ctx.FulltextNative._test;

  // P0-1: Subset font collision guard in native.js
  {
    const doc=await PDFLib.PDFDocument.create();
    const p=doc.addPage([600,800]);
    const fSubset=doc.context.register(doc.context.obj({Type:PDFName.of("Font"),Subtype:PDFName.of("TrueType"),BaseFont:PDFName.of("EXXAEC+CharisSIL")}));
    const fPlain=doc.context.register(doc.context.obj({Type:PDFName.of("Font"),Subtype:PDFName.of("Type1"),BaseFont:PDFName.of("Times-Roman")}));
    p.node.set(PDFName.of("Resources"),doc.context.obj({Font:{F1:fSubset,F2:fPlain}}));
    const faces=Nat.faceMap(p);
    assert.ok(Nat.resolveFace(faces,"EXXAEC+CharisSIL"),"exact subset must resolve");
    assert.equal(Nat.resolveFace(faces,"FWWMOA+CharisSIL"),null,"different subset tag must NOT collide");
    assert.equal(Nat.resolveFace(faces,"CharisSIL"),null,"bare family must NOT collide with subset font");
    assert.ok(Nat.resolveFace(faces,"TimesRoman"),"non-subset cleaned name must still resolve");
    const addForm=font=>doc.context.register(doc.context.flateStream("",{
      Type:"XObject",Subtype:"Form",BBox:[0,0,100,40],Resources:{Font:{Ref:font}}
    }));
    const nested=doc.context.register(doc.context.obj({Type:"Font",Subtype:"Type1",BaseFont:"RGHSUX+MathFace"}));
    const form=addForm(nested);
    p.node.set(PDFName.of("Resources"),doc.context.obj({XObject:{A:form}}));
    assert.equal(Nat.formFaces(p).get("RGHSUX+MathFace")?.ref,nested);
    assert.equal(Nat.formFaces(p).has("MathFace"),false);
    const other=doc.context.register(doc.context.obj({Type:"Font",Subtype:"Type1",BaseFont:"RGHSUX+MathFace"}));
    p.node.set(PDFName.of("Resources"),doc.context.obj({XObject:{A:form,B:addForm(other)}}));
    assert.equal(Nat.formFaces(p).get("RGHSUX+MathFace"),null);
  }

  // P0-2a + P0-2b + P0-3 + P1-1 + P1-2b: Links exact printed rects, emptied block ghost cleanup, dead dests, twin remap, plainNoSup
  {
    const doc=await PDFLib.PDFDocument.create();
    const orig0=doc.addPage([600,800]);
    const orig1=doc.addPage([600,800]);
    // Register valid named destination "ref1" -> orig1; leave "figS1" undefined (dead supplementary link)
    doc.catalog.set(PDFName.of("Names"),doc.context.obj({
      Dests:{Names:[PDFString.of("ref1"),[orig1.ref,PDFName.of("XYZ"),50,700,null]]}
    }));
    const mkLink=(rect,destOrAct)=>doc.context.register(doc.context.obj({
      Type:PDFName.of("Annot"),Subtype:PDFName.of("Link"),Rect:rect,...destOrAct
    }));
    // 0: valid citation [1] in emptied block B (flowGroup G1)
    orig0.node.addAnnot(mkLink([100,680,115,692],{A:{S:PDFName.of("GoTo"),D:PDFString.of("ref1")}}));
    // 1: dead supplementary Fig. S1 in block A
    orig0.node.addAnnot(mkLink([120,700,150,712],{A:{S:PDFName.of("GoTo"),D:PDFString.of("figS1")}}));
    // 2: 0.11pt margin anchor outside all blocks
    orig0.node.addAnnot(mkLink([5,400,5.11,400.11],{A:{S:PDFName.of("GoTo"),D:PDFString.of("ref1")}}));
    // 3: dead link outside all blocks
    orig0.node.addAnnot(mkLink([400,750,430,762],{Dest:PDFString.of("missing_dest")}));

    const docInfo=Lk.buildValidDestinations(doc);
    assert.ok(docInfo.namedDests.has("ref1"));
    assert.ok(!docInfo.namedDests.has("figS1"));

    const twin0=doc.addPage([600,800]);
    const twin1=doc.addPage([600,800]);
    // Copy source annots onto twin0 with matching NM keys
    const srcAnnots=orig0.node.lookup(PDFName.of("Annots"),PDFArray);
    for(let i=0;i<srcAnnots.size();i++){
      const c=srcAnnots.lookup(i).clone(doc.context);
      c.set(PDFName.of("P"),twin0.ref);
      c.set(PDFName.of("NM"),PDFLib.PDFHexString.fromText("bilingual-"+twin0.ref.objectNumber+"-"+orig0.ref.objectNumber+"-"+i));
      twin0.node.addAnnot(doc.context.register(c));
    }
    const transform=[1,0,0,-1,0,800];
    const flowGroup={id:"G1"};
    const repA={
      block:{rect:[90,80,260,105],box:[90,80,260,105],flowGroup,text:"See Fig. S1 and Table 1.",lines:[
        {rect:[90,85,260,100],size:9,text:"See Fig. S1 and Table 1.",glyphBoxes:[
          ["F",120,88,125,98],["i",125,88,128,98],["g",128,88,133,98],[".",133,88,135,98],
          ["S",139,88,144,98],["1",144,88,149,98]
        ]}
      ]},
      placed:{text:"见图S1、表1<sup>2</sup>和[1]。",style:"left:90pt;top:80pt;"}
    };
    const repB={
      block:{rect:[90,106,260,125],box:[90,106,260,125],flowGroup,text:"in [1].",lines:[
        {rect:[90,108,260,120],size:9,text:"in [1].",glyphBoxes:[
          ["[",100,108,104,120],["1",104,108,110,120],["]",110,108,115,120]
        ]}
      ]},
      placed:{text:"",style:""}
    };
    const mediaTargets=new Map([["table:1",{pageRef:orig1.ref,pdfX:50,pdfY:600}],["table:12",{pageRef:orig1.ref,pdfX:50,pdfY:100}]]);
    const layout={width:600,height:800,transform,lines:[...repA.block.lines,...repB.block.lines]};
    const plan=Lk.planPageLinks(doc,orig0,twin0,layout,[repA,repB],mediaTargets,docInfo);

    // Ghost link in emptied repB + dead Fig. S1 + 0.11pt margin anchor + outside dead link all marked stale
    assert.equal(plan.staleNames.size,4,"all 4 old links must be marked stale");
    // Dead Fig. S1 must NOT be in pendingByRep; migrated [1] from repB MUST be in repA's pendingByRep
    assert.equal((plan.pendingByRep.get(repA)||[]).length,1,"only valid [1] migrated into repA");
    assert.equal(plan.pendingByRep.get(repA)[0].linkKey,"P0");
    // Synthesized Table link on "表1<sup>2</sup>" must match "表1" (table:1), NOT "表12" (table:12)
    const synthA=plan.synthByRep.get(repA)||[];
    assert.equal(synthA.length,1);
    assert.equal(synthA[0].target.pdfY,600,"must bind to table:1 not table:12");
    assert.equal(T.plain(repA.placed.text).slice(synthA[0].range.start,synthA[0].range.end),"表1");

    // decorateBlockHTML emits <a class="sfb-lk"> with linkKey and <span> without
    const htmlWithKey=Lk.decorateBlockHTML("见表1<sup>2</sup>和[1]",[
      {start:1,end:3,linkKey:"S0",color:"rgb(0,0,255)"},
      {start:5,end:8,linkKey:"P0"}
    ]);
    assert.ok(htmlWithKey.includes('href="https://sfb.invalid/link/S0"'),htmlWithKey);
    assert.ok(htmlWithKey.includes('href="https://sfb.invalid/link/P0"'),htmlWithKey);

    // extractPrintedLinkRects reads Cairo bottom-left rects, flips Y, and merges adjacent same-line segments
    const printed=await PDFLib.PDFDocument.create();
    const pPage=printed.addPage([600,800]);
    const addUri=(rect,key)=>pPage.node.addAnnot(printed.context.register(printed.context.obj({
      Type:PDFName.of("Annot"),Subtype:PDFName.of("Link"),Rect:rect,
      A:{S:PDFName.of("URI"),URI:PDFString.of("https://sfb.invalid/link/"+key)}
    })));
    addUri([100,700,110,710],"S0"); // "表"
    addUri([110,700,116,710],"S0"); // "1" adjacent segment -> merges to [100,90,116,100]
    addUri([150,700,164,710],"P0"); // "[1]" -> [150,90,164,100]
    const printedRects=Lk.extractPrintedLinkRects(printed,layout);
    assert.equal(printedRects.get("S0").length,1,"adjacent segments must merge");
    assert.deepEqual(Array.from(printedRects.get("S0")[0]),[100,90,116,100]);
    assert.deepEqual(Array.from(printedRects.get("P0")[0]),[150,90,164,100]);

    // applyPageLinks uses exact printedRects even without typesetter.locateSpans
    const applied=Lk.applyPageLinks(doc,orig0,twin0,layout,plan,null,printedRects);
    assert.equal(applied.relocated,1);
    assert.equal(applied.synthesized,1);
    const twinAnnots=twin0.node.lookup(PDFName.of("Annots"),PDFArray);
    assert.equal(twinAnnots.size(),2,"only the 2 valid links remain on twin0");

    // P1-1: remapTwinInternalLinks points twin0's links to twin1, leaving orig0 & catalog /Dests untouched
    const origToTwin=new Map([[String(orig0.ref),twin0.ref],[String(orig1.ref),twin1.ref]]);
    const remapped=Lk.remapTwinInternalLinks(doc,[twin0,twin1],origToTwin,docInfo);
    assert.equal(remapped,2,"both relocated named GoTo and synthesized explicit GoTo must remap to twin1");
    for(let k=0;k<twinAnnots.size();k++){
      const a=twinAnnots.lookup(k).lookup(PDFName.of("A"));
      assert.equal(String(a.lookup(PDFName.of("D")).get(0)),String(twin1.ref));
    }
    // Original page 0 link 0 still uses named "ref1" and catalog /Names /Dests still points to orig1
    const origA0=orig0.node.lookup(PDFName.of("Annots"),PDFArray).lookup(0).lookup(PDFName.of("A"));
    assert.equal(origA0.lookup(PDFName.of("D")).decodeText(),"ref1");
    assert.equal(String(docInfo.namedDests.get("ref1").get(0)),String(orig1.ref));
  }

  // P0-4a + P1-3a/b/c: layout.js diacritics, backward radical, inline overbar, drop-cap guard, proseTail AI boundary, table note window
  {
    const g=(c,x,y=40,fs=10,br=false,sp=false)=>({
      c,fontSize:fs,baseline:y,rect:[x,y-fs*.8,x+4,y+fs*.2],box:[x,y-fs*.8,x+4,y+fs*.2],
      size:fs,baselineY:y,lineBreakAfter:br,paragraphBreakAfter:br,spaceAfter:sp,rotation:0,fontName:"Times"
    });
    // Pre-emitted combining tilde + backward radical ['μ','√']
    const tildeRad=L._test.lineText([
      g("w",0,40,10),g("h",5,40,10),g("e",10,40,10),g("r",15,40,10),g("e",20,40,10,false,true),
      g("\u0303",30,36,10),g("ε",30,40,10,false,true),g("=",40,40,10,false,true),
      g("μ",54,40,10),g("√",48,40,10)
    ]);
    assert.equal(tildeRad.text,"where ε\u0303 = √μ");

    // Inline overbar '̅̅̅' merged with same-row prose + radical continuation and stored in ruleRects
    const view=[1,0,0,-1,0,800];
    const mkChar=(c,x,y,fs=9,br=false,sp=false)=>({
      c,fontSize:fs,baseline:800-y,rect:[x,800-y-fs*.2,x+4,800-y+fs*.8],
      lineBreakAfter:br,paragraphBreakAfter:br,spaceAfter:sp,rotation:0,fontName:"Times"
    });
    const chars=[
      mkChar("w",40,100),mkChar("h",45,100),mkChar("e",50,100),mkChar("r",55,100),mkChar("e",60,100,9,false,true),
      mkChar("z",70,100,9,false,true),mkChar("=",80,100,9,true,false),
      mkChar("\u0305",92,98),mkChar("\u0305",96,98),mkChar("\u0305",100,98,9,true,false),
      mkChar("√",90,100),mkChar("μ",96,100),mkChar("/",102,100),mkChar("ε",106,100,9,false,true),
      mkChar("i",116,100),mkChar("s",120,100,9,true,false)
    ];
    const pageLines=L._test.linesForPage(chars,view,1);
    assert.equal(pageLines.length,1,"inline overbar must merge into single prose line");
    assert.equal(pageLines[0].equation,false);
    assert.ok(pageLines[0].ruleRects?.length===1,"overbar rect must be recorded in ruleRects for erasure");

    // P1-3a: Drop-cap guard keeps 9pt prose baseline when subscripts (6.2pt) outnumber prose glyphs
    const subHeavy=L._test.lineText([
      g("C",10,40,9),g("O",16,40,9),g("H",22,40,9),
      g("1",28,43,6.2),g("2",32,43,6.2),g("3",36,43,6.2),g("4",40,43,6.2),g("5",44,43,6.2)
    ]);
    assert.equal(subHeavy.size,9,"anchorTarget must stay at 9pt prose size, not 6.2pt subscript");
    assert.equal(subHeavy.text,"COH<sub>12345</sub>");

    // P1-3b: proseTail ('obtain the' + 'FeCo@SiO2.') must stay merged even when FulltextAI.boundary is true
    const savedAI=ctx.FulltextAI;
    ctx.FulltextAI={boundary:()=>true};
    try {
      const l1={text:"heat treatment was used to obtain the",rect:[40,200,260,210],size:9,bold:false,italic:false,equation:false,paragraphEnd:false,ai:{role:"text",rect:[40,180,260,211]}};
      const l2={text:"FeCo@SiO<sub>2</sub>.",rect:[40,212,110,222],size:9,bold:false,italic:false,equation:true,paragraphEnd:true,ai:{role:"formula",rect:[40,211,110,223]}};
      const blocks=L._test.groupsForPage([l1,l2],595,800,new Set());
      assert.equal(blocks.length,1,"proseTail inSentence must override FulltextAI.boundary");
    } finally {
      ctx.FulltextAI=savedAI;
    }

    // P1-3c: Table frequency-band bottom note 115pt below TABLE I (< 24*size) is protected
    const tblTitle={text:"TABLE I. Summary of properties",rect:[40,100,260,108],size:7,bold:true,italic:false,equation:false,paragraphEnd:true};
    const freqNote={text:"(Ku: 12.4 ~ 18 GHz, X: 8.2 ~ 12.4 GHz)",rect:[40,215,240,222],size:7,bold:false,italic:false,equation:false,paragraphEnd:true};
    const tblBlocks=L._test.groupsForPage([tblTitle,freqNote],595,800,new Set());
    assert.ok(!tblBlocks.some(b=>b.text.includes("Ku:")),"frequency-band table note 115pt below TABLE I must be protected");
  }

  // P0-4b: flow.js spanning centered abstract pruning + U+2010 hyphenation + soft hyphen join + alloy protection
  {
    const mkBlk=(text,l,t,r,b,size=9,lines)=>({
      text,rect:[l,t,r,b],size,bold:false,italic:false,rotation:0,
      lines:lines||[{text,rect:[l,t,r,t+10],size},{text,rect:[l,b-10,r,b],size}]
    });
    // Centered spanning Abstract (width 390/600 = 0.65 <= 0.70) overlapping Col 1 [40..280] and Col 2 [310..550]
    const absBlk=mkBlk("This paper investigates microstructure evolution in nickel superalloy specimens under thermal cycling conditions.",105,120,495,180,9);
    const col1Blk=mkBlk("During aging treatment the precipitates grow steadily to form γ′‐",40,220,280,320,9,[
      {text:"During aging treatment the precipitates grow steadily",rect:[40,220,280,230],size:9},
      {text:"to form γ′‐",rect:[40,310,248,320],size:9}
    ]);
    const col2Blk=mkBlk("Ni<sub>3</sub>(Al,Ti) particles distributed uniformly in IN‐",310,220,550,320,9,[
      {text:"Ni<sub>3</sub>(Al,Ti) particles distributed uniformly",rect:[310,220,550,230],size:9},
      {text:"in IN‐",rect:[310,310,518,320],size:9}
    ]);
    const p2Col1=mkBlk("738LC matrix at elevated service temperatures.",40,100,280,180,9);
    const pages=[
      {layout:{width:600,height:800,blocks:[absBlk,col1Blk,col2Blk]},texts:[absBlk.text,col1Blk.text,col2Blk.text]},
      {layout:{width:600,height:800,blocks:[p2Col1]},texts:[p2Col1.text]}
    ];
    const plan=F.plan(pages);
    assert.ok(plan.seams.some(s=>s.kind==="column"&&s.from[0]===0&&s.from[1]===1&&s.to[0]===0&&s.to[1]===2),"Col 1 must bridge across pruned centered Abstract to Col 2 on U+2010");
    assert.ok(plan.seams.some(s=>s.kind==="page"&&s.from[0]===0&&s.from[1]===2&&s.to[0]===1&&s.to[1]===0),"Col 2 must bridge across page break on U+2010");
    const joinedGroup=plan.groups.find(g=>g.parts.length===3);
    assert.ok(joinedGroup && joinedGroup.text.includes("γ′‐Ni<sub>3</sub>") && joinedGroup.text.includes("IN‐738LC"),joinedGroup?.text);

    // distribute must not split IN-738LC or γ′-Ni3 across parts
    const dist=F.distribute({
      parts:[{text:"aaaaaaa"},{text:"bbbbbbb"}],
      text:"aaaaaaa bbbbbbb"
    },"在高温处理后IN-738LC合金中析出了γ′-Ni3强化相。");
    assert.ok(!dist[0].endsWith("IN-") && !dist[0].endsWith("γ′-"),JSON.stringify(dist));
  }

  // P1-2a + P1-5: translation.js expanded Eq./Fig. localization + text.js punctuation polish
  {
    const rc=ctx.FulltextTranslation._test.restoreConnectors;
    assert.equal(rc("...Eqs. (1) and (Eq. (3)) and Eq. (5)","结果如下。Eqs. (1)以及（Eq. (3)）和（Eq. \n(1)）还有<sup>5</sup> Eq. (5)与Fig. 2a","zh-CN"),
      "结果如下。式 (1)以及（式 (3)）和（式 (1)）还有<sup>5</sup>式 (5)与图 2a");
    assert.equal(rc("Fig. 1 shows results.","Fig. 1 展示了实验结果。","zh-CN"),"图 1 展示了实验结果。");
    assert.equal(T.cleanPunctuation("补充数据可在在线版本中找到，也可在在线版本中获取。"),"补充数据可在线找到，也可在线获取。");
    assert.equal(T.cleanPunctuation("该材料的的性能显著提升，其目的的达成和标的的价格的确如此。"),"该材料的性能显著提升，其目的的达成和标的的价格的确如此。");
  }

  // P0-4a + P1-3b real-PDF stream regression: FeCo@SiO2. not mistaken for email; combining diacritics masked atomically; 5-part TeX radical chain merged
  {
    const view=[1,0,0,-1,0,800];
    const mkC=(c,x,y,fs=9,br=false,sp=false)=>({
      c,fontSize:fs,baseline:800-y,rect:[x,800-y-fs*.2,x+4,800-y+fs*.8],
      lineBreakAfter:br,paragraphBreakAfter:br,spaceAfter:sp,rotation:0,fontName:"Gulliver"
    });
    const fecoChars=[
      ..."obtain".split("").map((ch,i)=>mkC(ch,40+i*5,200,8,false,i===5)),
      ..."the".split("").map((ch,i)=>mkC(ch,75+i*5,200,8,i===2,false)),
      ..."FeCo@SiO".split("").map((ch,i)=>mkC(ch,40+i*5,210,8,false,false)),
      mkC("2",80,212,5.8,false,false),mkC(".",85,210,8,true,false),
      ..."sample_07@example.org".split("").map((ch,i,arr)=>mkC(ch,40+i*4.5,240,8,i===arr.length-1,false))
    ];
    const fecoLines=L._test.linesForPage(fecoChars,view,1);
    assert.equal(fecoLines[1].identifier,false,"core-shell FeCo@SiO2. must NOT be marked as email identifier");
    assert.equal(fecoLines[2].identifier,true,"real email must remain identifier");
    const fecoBlocks=L._test.groupsForPage(fecoLines,595,800,new Set());
    assert.equal(fecoBlocks.length,1,"obtain the + FeCo@SiO2. must merge into 1 prose block");
    assert.ok(fecoBlocks[0].text.includes("FeCo@SiO<sub>2</sub>."),fecoBlocks[0].text);

    // Combining diacritics stay atomic inside maskFormulas
    const m=T.maskFormulas("where ε\u0303(ω) and z\u0303(ω) = √μ\u0303(ω)/ε\u0303(ω) = 1.");
    assert.ok(!m.input.includes("\u0303"),"combining tilde must be inside placeholder, not leaked into prose: "+m.input);
    const pieces=m.pieces(m.input).filter(p=>p.math).map(p=>p.text);
    assert.ok(pieces.some(p=>p.includes("ε\u0303(ω)")),JSON.stringify(pieces));
    assert.ok(pieces.some(p=>p.includes("√μ\u0303(ω)/ε\u0303(ω)")),JSON.stringify(pieces));

    // Five-part TeX sequence: prose + '̅̅̅' (lineBreak) + '\u0303μ' + leftward '√' + '(ω)/ε̃(ω) = 1) [465].'
    const mkT=(c,x,y,fs=9,br=false,sp=false)=>({
      c,fontSize:fs,baseline:800-y,rect:[x,800-y-fs*.2,x+4,800-y+fs*.8],
      lineBreakAfter:br,paragraphBreakAfter:br,spaceAfter:sp,rotation:0,fontName:"Times"
    });
    const lvChars=[
      ..."matching (z =".split("").map((ch,i,arr)=>mkT(ch,40+i*5,150,9,i===arr.length-1,ch===" ")),
      mkT("\u0305",113,144,6,false,false),mkT("\u0305",115,144,6,false,false),mkT("\u0305",117,144,6,true,false),
      mkT("\u0303",113,146,6,false,false),mkT("μ",113,150,9,false,false),
      mkT("√",106,150,6,false,false),
      ..."(ω)/ε(ω) = 1) in [465].".split("").map((ch,i,arr)=>mkT(ch,119+i*5,150,9,i===arr.length-1,ch===" "))
    ];
    const lvLines=L._test.linesForPage(lvChars,view,1);
    assert.equal(lvLines.length,1,"5-part TeX radical chain must merge into 1 single prose line");
    assert.equal(lvLines[0].equation,false);
    assert.ok(lvLines[0].text.includes("√μ\u0303(ω)"),lvLines[0].text);
    assert.ok(lvLines[0].ruleRects?.length===1,"overbar rect must be recorded in ruleRects");
  }
});

test("2.0.1 24-paper corpus audit regressions: LaTeX macros/validation/reconciliation, tableCells equation rescue, inline radicals/bitmaps, and native subset guards", async () => {
  const c = env();
  for (const f of ["native", "recognition", "document-ai"]) vm.runInContext(src(f), c);
  const E = c.FulltextEquations, ET = E._test;
  const LT = c.PDFLayout._test, TT = c.FulltextText, NT = c.FulltextNative._test, AI = c.FulltextAI;

  // 1. LaTeX rendering & spaced math token cleanup
  {
    const html = E.renderLatexExpr(
      "\\displaystyle \\cfrac{Z _ { i n } - Z _ { 0 }}{Z _ { i n } + Z _ { 0 }} = \\big\\{ \\bf M(s) \\big\\} + 2\\pi\\it f \\hphantom{1} + \\widetilde{\\mu}^{\\prime\\prime} \\triangleq \\Bigg| s i n h ( x ) \\Bigg|"
    );
    assert.ok(!/cfrac|displaystyle|big|Bigg|hphantom|widetilde|triangleq|\\bf|\\it/.test(html), html);
    assert.match(html, /m-frac/);
    assert.match(html, /Z<sub>in<\/sub>/);
    assert.match(html, /sinh\(x\)/);
    assert.match(html, /″/);
    assert.match(html, /≜/);
    assert.match(html, /m-bold[^>]*>M<\/span>\(s\)/);

    // Stuttered \frac\frac, \mathsf, \mathtt, \vert/\Vert/\bullet/\longrightarrow, \text{ a n d }
    const html2 = E.renderLatexExpr("\\frac\\frac{\\mathsf{T}}{\\mathtt{k}} \\bullet \\lVert x \\rVert \\longrightarrow \\lvert y \\rvert \\text{ a n d } R L ( d B )");
    assert.ok(!/\\|mathsf|mathtt|lVert|rVert|lvert|rvert|longrightarrow|bullet/.test(html2), html2);
    assert.match(html2, /m-frac/);
    assert.match(html2, /∙/);
    assert.match(html2, /‖x‖/);
    assert.match(html2, /→/);
    assert.match(html2, /\|y\|\s*<span class="m-rm">and<\/span>\s*RL\(dB\)/);

  }

  // 2. validateLatex & reconcileWithNative guards against OCR garbage, truncation, and native mismatches
  {
    assert.equal(ET.validateLatex("L F\\"), null);
    assert.equal(ET.validateLatex("a == b"), null);
    assert.equal(ET.validateLatex("(\\'')^2 + 1"), null);
    assert.equal(ET.validateLatex("*o o c + 1"), null);
    assert.equal(ET.validateLatex("varepsilon_r + 1"), null);
    assert.equal(ET.validateLatex("\\frac{\\hphantom{1}}{x+1}"), null);
    assert.equal(ET.validateLatex("(a + b"), null);

    // Native sign / O-vs-0 / digit reconciliation
    assert.equal(
      ET.reconcileWithNative("3Fe^{2+} + 2PO_4^{3+} \\to Fe_3(PO_4)_2", {
        lines: [{ text: "3Fe<sup>2+</sup> + 2PO<sub>4</sub><sup>3−</sup> → Fe<sub>3</sub>(PO<sub>4</sub>)<sub>2</sub>" }]
      }),
      "3Fe^{2+} + 2PO_4^{3-} \\to Fe_3(PO_4)_2"
    );
    assert.equal(
      ET.reconcileWithNative("\\Delta G = R T \\ln P_{0_2} + M0_2", {
        lines: [{ text: "ΔG = RT ln P<sub>O2</sub> + MO<sub>2</sub>" }]
      }),
      "\\Delta G = R T \\ln P_{O_2} + MO_2"
    );
    assert.equal(
      ET.reconcileWithNative("E_{H_1,oxidation} = 1.23", {
        lines: [{ text: "E<sub>H2,oxidation</sub> = 1.23" }]
      }),
      "E_{H_2,oxidation} = 1.23"
    );
    // Reject %-truncation when native equation has more content and no %
    assert.equal(
      ET.reconcileWithNative("R L = 20 \\log %", {
        lines: [{ text: "RL = 20 log |(Z<sub>in</sub> − Z<sub>0</sub>)/(Z<sub>in</sub> + Z<sub>0</sub>)|" }]
      }),
      null
    );
    // Reject <48% truncated OCR output
    assert.equal(
      ET.reconcileWithNative("\\varepsilon_r = \\varepsilon'", {
        lines: [{ text: "ε<sub>r</sub> = ε′ − jε″ = ε<sub>∞</sub> + (ε<sub>s</sub> − ε<sub>∞</sub>)/(1 + jωτ) − jσ/(ωε<sub>0</sub>)" }]
      }),
      null
    );
  }

  // 3. Single-column wide equation + Source 2/3 deduplication + split "( )"+"1" + glyphBoxes interleaving + citation tail guard
  {
    const wideLayout = {
      width: 595, height: 800, blocks: [],
      lines: [
        { rect: [68, 300, 465, 314], size: 10, equation: true, text: "ε″ = (ε<sub>s</sub> − ε<sub>∞</sub>)ωτ/(1 + ω<sup>2</sup>τ<sup>2</sup>) + σ/(ωε<sub>0</sub>)" },
        { rect: [518, 300, 536, 312], size: 10, text: "(4)" }
      ],
      equationRegions: [
        { role: "formula", rect: [66, 298, 468, 316], latex: "\\varepsilon'' = \\frac{\\varepsilon_s - \\varepsilon_\\infty}{1 + \\omega^2\\tau^2}\\omega\\tau + \\frac{\\sigma}{\\omega\\varepsilon_0}", score: 0.96 }
      ]
    };
    const wideEqs = ET.extractDisplayEquations(wideLayout);
    assert.equal(wideEqs.length, 1, "overlapping Source 1/2/3 wide equation must deduplicate into 1 band");
    assert.equal(wideEqs[0].number, "(4)");
    assert.ok(wideEqs[0].ppLatex.includes("\\varepsilon''"));

    // Split equation number "( )" + "1" and split-font Symbol/Roman glyphBoxes interleaving
    const splitNumberLayout = {
      width: 595, height: 790, blocks: [],
      lines: [
        {
          rect: [340, 520, 430, 531], size: 9, equation: true, text: "μ′ = + ( / ) σ",
          glyphBoxes: [
            ["μ′", 340, 520, 350, 531],
            ["=", 353, 520, 360, 531],
            ["+", 370, 520, 377, 531],
            ["(", 380, 520, 384, 531],
            ["/", 394, 520, 398, 531],
            [")", 408, 520, 412, 531],
            ["σ", 424, 520, 430, 531]
          ]
        },
        {
          rect: [363, 520, 423, 531], size: 9, equation: false, text: "1 M H cos",
          glyphBoxes: [
            ["1", 363, 520, 368, 531],
            ["M", 385, 520, 393, 531],
            ["H", 399, 520, 407, 531],
            ["cos", 413, 520, 423, 531]
          ]
        },
        {
          rect: [530, 520, 545, 531], size: 9, text: "( )",
          glyphBoxes: [["(", 530, 520, 534, 531], [")", 541, 520, 545, 531]]
        },
        {
          rect: [535, 520, 540, 531], size: 9, text: "1",
          glyphBoxes: [["1", 535, 520, 540, 531]]
        }
      ]
    };
    const splitNumberEqs = ET.extractDisplayEquations(splitNumberLayout);
    assert.equal(splitNumberEqs.length, 1);
    assert.equal(splitNumberEqs[0].number, "(1)");
    const offlineLatex = ET.reconstructLatexFromLines(splitNumberEqs[0]);
    assert.match(offlineLatex, /\\mu\s*'\s*=\s*1\s*\+\s*\(M\/H\)\\cos\s*\\sigma/, offlineLatex);

    // FulltextAI.equationBoxes also detects split "( )" + "1"
    const aiBoxes = AI._test?.equationBoxes ? AI._test.equationBoxes(splitNumberLayout) : null;
    if (aiBoxes) assert.equal(aiBoxes.length, 1);

    // Citation sentence tail must never be absorbed into an equation band
    const zhongLines = [
      journalLine("matching of the absorber [27,55].", 48, 398, 165, { paragraphEnd: true }),
      journalLine("Z = |Z<sub>in</sub>/Z<sub>0</sub>| = √(μ<sub>r</sub>/ε<sub>r</sub>) tanh[j(2πfd/c)√(μ<sub>r</sub>ε<sub>r</sub>)]", 55, 418, 195, { equation: true }),
      journalLine("(2)", 268, 418, 16)
    ];
    const zhongBlocks = LT.groupsForPage(zhongLines, 595, 800, new Set());
    assert.equal(zhongBlocks.length, 1);
    assert.match(zhongBlocks[0].text, /matching of the absorber \[27,55\]\./);
    const zhongEqs = ET.extractDisplayEquations({ width: 595, height: 800, lines: zhongLines, blocks: zhongBlocks });
    assert.equal(zhongEqs.length, 1);
    assert.ok(!zhongEqs[0].lines.some(l => l.text.includes("absorber")));
  }

  // 4. tableCells rescues multi-fragment display equations & Eq. lead-in prose
  {
    const duLines = [
      journalLine("calculated in Eq. (7):", 42, 410, 110, { paragraphEnd: true }),
      journalLine("tan δ<sub>e</sub> =", 62, 428, 36, { equation: true }),
      journalLine("ε″", 104, 423, 14, { equation: true }),
      journalLine("ε′", 104, 434, 14, { equation: true }),
      journalLine(",", 122, 428, 4),
      journalLine("tan δ<sub>m</sub> =", 135, 428, 40, { equation: true }),
      journalLine("μ″", 180, 423, 14, { equation: true }),
      journalLine("μ′", 180, 434, 14, { equation: true }),
      journalLine("(7)", 265, 428, 16),
      journalLine("α =", 58, 456, 18, { equation: true }),
      journalLine("√2πf", 80, 450, 28, { equation: true }),
      journalLine("c", 88, 462, 8, { equation: true }),
      journalLine("(8)", 265, 456, 16)
    ];
    const duBlocks = LT.groupsForPage(duLines, 595, 800, new Set());
    assert.ok(duLines.every(l => !l.tableCell), "display equations and lead-in must not be flagged as tableCell");
    assert.equal(duBlocks.length, 1);
    assert.equal(duBlocks[0].text, "calculated in Eq. (7):");
    const duEqs = ET.extractDisplayEquations({ width: 595, height: 800, lines: duLines, blocks: duBlocks });
    assert.equal(duEqs.length, 2);
  }

  // 5. Inline radical stitcher (priorHadOverbar & rightmost-first overbar), stacked 10log10^(...), inlineBitmaps, and maskFormulas suffix peeling
  {
    const view = [1, 0, 0, -1, 0, 800];
    const mk = (c, x, y, fs = 9, br = false, sp = false) => ({
      c, fontSize: fs, baseline: 800 - y, rect: [x, 800 - y - fs * 0.2, x + 4.5, 800 - y + fs * 0.8],
      lineBreakAfter: br, paragraphBreakAfter: br, spaceAfter: sp, rotation: 0, fontName: "Times"
    });
    // Right-to-left radical parts: "Thus A_2 =" + overbar (rightmost-first) + "(1-r)A_0^2" + "√" + "."
    const wangRadChars = [
      ..."Thus ".split("").map((ch, idx) => mk(ch, 15 + idx * 4.5, 200, 9)),
      mk("A", 40, 200, 9), mk("2", 46, 203, 6, false, true), mk("=", 53, 200, 9, true, false),
      mk("\u0305", 88, 194, 6), mk("\u0305", 78, 194, 6), mk("\u0305", 68, 194, 6, true, false),
      ..."(1-r)A".split("").map((ch, idx) => mk(ch, 67 + idx * 4.5, 200, 9)),
      mk("0", 95, 203, 6), mk("2", 95, 196, 6, true, false),
      mk("√", 60, 200, 9, true, false),
      mk(".", 101, 200, 9, true, false)
    ];
    const wangRadLines = LT.linesForPage(wangRadChars, view, 1);
    assert.equal(wangRadLines.length, 1);
    assert.match(wangRadLines[0].text, /A<sub>2<\/sub>\s*=\s*√\(\(1\s*[−-]\s*r\)A<sub>0<\/sub><sup>2<\/sup>\)\./, wangRadLines[0].text);
    const maskedRad = TT.maskFormulas(wangRadLines[0].text);
    assert.equal((maskedRad.input.match(/⟦ZFM\d+⟧/g) || []).length, 1, "entire A_2 = √(...) equation must mask as 1 atomic placeholder: " + maskedRad.input);

    // Logarithm with displaced base: "calculated by RL = 10log^(A5/A0)" + "_10 . The"
    const wangLogChars = [
      ..."calculated by RL = 10log".split("").map((ch, idx) => mk(ch, 10 + idx * 4.2, 260, 9)),
      ..."(A5/A0)".split("").map((ch, idx, arr) => mk(ch, 118 + idx * 3.0, 256, 6, idx === arr.length - 1, false)),
      mk("1", 111, 263, 6), mk("0", 115, 263, 6), mk(".", 139, 260, 9, false, true),
      ..."The".split("").map((ch, idx, arr) => mk(ch, 146 + idx * 4.5, 260, 9, idx === arr.length - 1, false))
    ];
    const wangLogLines = LT.linesForPage(wangLogChars, view, 1);
    assert.equal(wangLogLines.length, 1);
    assert.match(wangLogLines[0].text, /10log<sub>10<\/sub><sup>\(A5\/A0\)<\/sup>\.\s*The/, wangLogLines[0].text);

    // Multi-pass inlineBitmaps ("0." + bitmap "4" + bitmap "∼" + "0.7" & "tanδ" + subscript bitmap "μ")
    if (typeof LT.inlineBitmaps === "function") {
      const baseChars = [
        mk("0", 40, 300, 9), mk(".", 45, 300, 9),
        mk("0", 62, 300, 9), mk(".", 67, 300, 9), mk("7", 71, 300, 9, false, true),
        mk("t", 90, 300, 9), mk("a", 95, 300, 9), mk("n", 100, 300, 9), mk("δ", 105, 300, 9, true, false)
      ];
      const bitmaps = [
        { c: "4", rect: [49.5, 800 - 300 - 1.8, 54.5, 800 - 300 + 7.2] },
        { c: "∼", rect: [55.2, 800 - 300 - 1.8, 61.2, 800 - 300 + 7.2] },
        { c: "μ", rect: [110, 800 - 302.5 - 1.2, 114, 800 - 302.5 + 4.8] }
      ];
      const mergedChars = LT.inlineBitmaps(baseChars, bitmaps);
      const bmpLines = LT.linesForPage(mergedChars, view, 1);
      assert.equal(bmpLines.length, 1);
      assert.match(bmpLines[0].text, /0\.4∼0\.7/);
      assert.match(bmpLines[0].text, /tanδ<sub>μ<\/sub>/);
    }

    // Prose suffix peeling in maskFormulas (@phenolic resin & m_r = magnetic remanence)
    const mPhenolic = TT.maskFormulas("prepared Co<sub>x</sub>Fe<sub>3−x</sub>O<sub>4</sub>@phenolic resin composites and FeCo@SiO<sub>2</sub>.");
    assert.match(mPhenolic.input, /@phenolic resin composites/, mPhenolic.input);
    assert.ok(!mPhenolic.input.includes("SiO"), "FeCo@SiO2 must stay completely masked: " + mPhenolic.input);

    const mRemanence = TT.maskFormulas("where m<sub>r</sub> = magnetic remanence/saturation magnetization.");
    assert.match(mRemanence.input, /=\s*magnetic remanence/, mRemanence.input);
  }

  // 6. FulltextNative double-CamelCase subset guard (Nature Scientific Reports Form XObject font)
  {
    assert.equal(NT.hasSubsetTag("FjwmpjMqnxsyTdtbddFyvjfl"), true);
    assert.equal(NT.hasSubsetTag("ABCDEF+TimesNewRomanPSMT"), true);
    assert.equal(NT.hasSubsetTag("TimesNewRomanPSMT"), false);
  }
});

test("Formula & subscript audit: stretched |bar| delimiters, strict macro/garbage rejection, Tier 3 outlined-glyph safety, LHS hint extension, and wrapped subscript paragraph continuity", async () => {
  const c = env();
  for (const f of ["native", "recognition", "document-ai"]) vm.runInContext(src(f), c);
  const E = c.FulltextEquations, ET = E._test;
  const LT = c.PDFLayout, TT = c.FulltextText, AI = c.FulltextAI;

  // 1. LaTeX rendering improvements: Z_\mathrm{in}, Z\mathrm_{in}, \scriptsize, comma spacing, stretched .m-bar/.m-dbar, nested sqrt CSS
  {
    assert.match(E.mathCSS(), /\.m-bar\{[^}]*align-self:stretch/);
    assert.match(E.mathCSS(), /\.m-dbar\{[^}]*align-self:stretch/);
    assert.match(E.mathCSS(), /\.m-sqrt \.m-rad\{padding-top:1pt\}/);

    assert.equal(E.renderLatexExpr("Z_\\mathrm{in} + Z\\mathrm_{0}"), 'Z<sub><span class="m-rm">in</span></sub> + Z<sub>0</sub>');
    assert.ok(!/scriptsize|tiny|footnotesize/.test(E.renderLatexExpr("\\scriptsize x + \\tiny y + \\footnotesize z")));
    assert.match(E.renderLatexExpr("(n = 1,3,5)"), /\(n = 1, 3, 5\)/);

    const rlHtml = E.renderLatexExpr("\\mathrm{R L}=20\\operatorname{l o g}_{10}\\left|\\frac{Z_{i n}-Z_{0}}{Z_{i n}+Z_{0}}\\right|");
    assert.match(rlHtml, /class="m-bar"/);
    assert.match(rlHtml, /20<span class="m-rm">log<\/span><sub>10<\/sub>/);
    const normHtml = E.renderLatexExpr("\\left\\|\\frac{a}{b}\\right\\|");
    assert.match(normHtml, /class="m-dbar"/);

  }

  // 2. Strict validateLatex & reconcileWithNative guards on damaged formula candidates
  {
    // Reject all observed broken PP-FormulaNet / Tier 3 strings
    assert.equal(ET.validateLatex("\\varepsilon_{efmathitscriptsizeff}^{MG} = \\varepsilon_1"), null);
    assert.equal(ET.validateLatex("d_m = \\frac{nc}{4f_m\\sqrt{|\\mur||\\varepsilon_r|}}"), null);
    assert.equal(ET.validateLatex("d_{m}=\\frac{n\\lambda}{4}=\\frac{n c}{4f_{m}\\sqrt{\\left\\\\mu\\right{{}}{_\\ tau}}\\ {}\\left\\ langle}\\ mathbf{n}=1{,}\\ ~3{,}5{.}\\right\\{{}}."), null);
    assert.equal(ET.validateLatex("\\varepsilon_{e f f}^{M G}=\\varepsilon_{1}\\frac{\\left(2\\varepsilon_{1}+\\varepsilon_{2}\\right)+2\\nu(left\\varepsilon\\_2-\\varepsilon_{1}\\right)}{\\left(2\\varepsilon_{1}+\\varepsilon_{2}\\right)-\\nu\\left(\\varepsilon_{2}-\\varepsilon_{1}\\right)}"), null);
    assert.equal(ET.validateLatex("\\alpha=\\sqrt{2}\\pi f c^{-1}\\sqrt{\\sqrt{(\\varepsilon^{\\prime}\\mu^{\\prime\\prime}+\\varepsilon^{\\prime\\prime}\\mu^{\\prime})^{2}+(\\varepsilon^{\\prime}\\mu^{\\prime}-\\varepsilon^{\\prime\\prime}\\mu^{\\prime\\prime})^{2}+}\\varepsilon^{\\prime\\prime}\\mu^{\\prime\\prime}-\\varepsilon^{\\prime}\\mu^{\\prime\\prime}}"), null);
    assert.equal(ET.validateLatex("= \\sqrt{2}\\pi f c^{-1}"), null);
    assert.equal(ET.validateLatex("d = n = = m 4 4 | f | \\frac{nc}{\\mu}"), null);

    // Valid ion charges and well-formed equations pass
    assert.ok(ET.validateLatex("3Fe^{2+} + 2PO_4^{3-} \\to Fe_3(PO_4)_2"));
    assert.ok(ET.validateLatex("H_{a}=4\\ |K_{1}|/3\\mu_{0}M_{s}"));
    assert.ok(ET.validateLatex("\\varepsilon_{e f f}^{M G}=\\varepsilon_{1}\\frac{\\left(2\\varepsilon_{1}+\\varepsilon_{2}\\right)+2\\nu\\left(\\varepsilon_{2}-\\varepsilon_{1}\\right)}{\\left(2\\varepsilon_{1}+\\varepsilon_{2}\\right)-\\nu\\left(\\varepsilon_{2}-\\varepsilon_{1}\\right)}"));
    assert.ok(ET.validateLatex("\\mathrm{Z_{i n}}=Z_{0}(\\mu_{\\mathrm{r}}/\\varepsilon_{\\mathrm{r}})^{1/2}\\operatorname{t a n h}{[j(2\\pi\\mathrm{f d}/\\mathrm{c})(\\mu_{\\mathrm{r}}/\\varepsilon_{\\mathrm{r}})^{1/2}]}"));
    assert.ok(ET.validateLatex("Z=\\left|Z_{i n}/Z_{0}\\right|"));

    // Reject dropped standalone physics variable (missing 'f' in fc^{-1})
    assert.equal(
      ET.reconcileWithNative("\\alpha=\\sqrt{2}\\:c c^{-1}\\sqrt{(\\varepsilon'\\mu''+\\varepsilon''\\mu')^2+(\\varepsilon'\\mu'-\\varepsilon''\\mu'')^2}", {
        lines: [{ text: "α = √2 πfc<sup>−1</sup>((ε′μ″ + ε″μ′)<sup>2</sup> + (ε′μ′ − ε″μ″)<sup>2</sup>)<sup>1/2</sup>" }]
      }),
      null
    );
  }

  // 3. Tier 3 offline safety guard + LHS outlined-glyph extension in equationBoxes & extractDisplayEquations
  {
    const eq7BrokenLayout = {
      width: 595, height: 794, blocks: [],
      lines: [
        journalLine("determined by the Z value and attenuation constant.", 36.6, 390, 250, { paragraphEnd: true }),
        journalLine("Z = Z<sub>in</sub>/Z<sub>0</sub>", 36.5, 409, 40, { equation: true }),
        journalLine("(6)", 278.4, 410, 14),
        journalLine("= 2", 43.5, 435, 16, { equation: true }),
        journalLine("fc (μ + μ) + μμ", 68, 435, 160, { equation: true }),
        journalLine("(7)", 278.4, 437.6, 14)
      ],
      equationRegions: [
        { role: "formula", rect: [34, 408, 78, 420], latex: "Z=\\left|Z_{i n}/Z_{0}\\right|", score: 0.99 },
        { role: "formula", rect: [33, 432, 244, 449], latex: "\\alpha=\\sqrt{2}\\pi f c^{-1}\\sqrt{\\sqrt{(\\varepsilon'\\mu''+\\varepsilon''\\mu')^2+}\\varepsilon''\\mu''}", score: 0.74 }
      ]
    };
    const hints = AI.equationBoxes({ width: 595, height: 794, capture: { lines: eq7BrokenLayout.lines, references: new Set() } });
    assert.equal(hints.length, 2);
    // Outlined LHS symbol extension: Eq. (7) starts at '=' (x=43.5), hint minX extends leftward toward left column margin (~36.6pt)
    assert.ok(hints[1][0] * 595 < 41, "hint box for '='-leading Eq.(7) must extend leftward for outlined alpha: " + (hints[1][0] * 595));

    const overlays = await E.recognizePage(eq7BrokenLayout, null, 6, { check() {} }, { enabled: true, cloud: false });
    assert.equal(overlays.length, 1, "Eq.(6) overlays cleanly while broken Eq.(7) must preserve original vector ink");
    assert.equal(overlays[0].number, "(6)");

    // Also verify Eq.(5) offline missing \sqrt / = = is preserved as original vector ink
    const eq5BrokenLayout = {
      width: 595, height: 794, blocks: [],
      lines: [
        journalLine("d = n = = m 4 4 | f |", 306.4, 328, 120, { equation: true }),
        journalLine("nc", 418, 326, 16, { equation: true }),
        journalLine("μ", 418, 339, 10, { equation: true }),
        journalLine("(5)", 548, 340, 14)
      ],
      equationRegions: [
        { role: "formula", rect: [304, 325, 458, 350], latex: "d_{m}=\\frac{n\\lambda}{4}=\\frac{n c}{4f_{m}\\sqrt{\\left\\\\mu\\right{{}}}}", score: 0.76 }
      ]
    };
    const eq5Overlays = await E.recognizePage(eq5BrokenLayout, null, 5, { check() {} }, { enabled: true, cloud: false });
    assert.equal(eq5Overlays.length, 0, "broken Eq.(5) must preserve original vector ink offline");
  }

  // 4. A wrapped subscript chain stays in ONE prose block (both size=5.33 and eq=true variants) & atomic masking
  {
    const trendSizeShiftLines = [
      journalLine("characterized by the attenuation constant α", 36.6, 518.6, 252, { size: 8 }),
      journalLine("shows an trend as αSiC foam/FeSiCr-20 < αSiC foam/", 36.6, 529.2, 252, { size: 5.33 }),
      journalLine("FeSiCr-60 < αSiC foam/FeSiCr-80 < αSiC foam/FeSiCr-100, and the normalized", 36.6, 539.7, 252, { size: 5.33 }),
      journalLine("characteristic impedance Z exhibits a trend as Z<sub>SiC</sub> <sub>foam/FeSiCr-20</sub> > Z<sub>SiC</sub>", 36.6, 550.2, 252, { size: 8 }),
      journalLine("<sub>foam/FeSiCr-40</sub> > Z<sub>SiC foam/FeSiCr-60</sub> > Z<sub>SiC foam/FeSiCr-80</sub> > Z<sub>SiC foam/FeSiCr-100</sub>.", 36.6, 560.7, 252, { size: 5.33, equation: true, paragraphEnd: true })
    ];
    const blocks = LT.groupsForPage(trendSizeShiftLines, 595, 794, new Set());
    assert.equal(blocks.length, 1, "all 5 wrapped subscript trend lines must merge into 1 prose paragraph");
    assert.ok(TT.plain(blocks[0].text).includes("foam/FeSiCr-100."), blocks[0].text);

    const masked = TT.maskFormulas("exhibits a trend as Z<sub>SiC</sub> <sub>foam/FeSiCr-20</sub> > Z<sub>SiC foam/FeSiCr-40</sub>.");
    assert.ok(!/⟦ZFM\d+⟧\s+⟦ZFM\d+⟧\s*>/.test(masked.input), "adjacent Z<sub>SiC</sub> <sub>foam/...</sub> must merge into 1 placeholder: " + masked.input);
    assert.match(masked.input, /exhibits a trend as ⟦ZFM\d+⟧\s*>\s*⟦ZFM\d+⟧\./, masked.input);
  }
});

test("after a full-width table, a wide column line ends the grid before its one-word tail",()=>{
  const l=journalLine;
  const cap=l("Table 2. Magnetic data of selected samples.",38,56,425,{size:7.2,paragraphEnd:true});
  const cells=[["Material","Field","Power","Sample"],["F1","1.3","30","A"],["F2","4.0","20","B"],["F3","1.5","22","C"]]
    .flatMap((row,i)=>row.map((s,k)=>l(s,44+145*k,85+12*i,41,{size:6.4})));
  const before=l("has an obvious advantage compared with many reported magnetic",38,147,251,{size:8});
  const end=l("absorbers.",38,157.5,36,{size:8,paragraphEnd:true});
  const after=l("The next paragraph discusses the pressure dependence.",50,168,230,{size:8});
  const rows=[cap,...cells,before,end,after];
  const groups=L.groupsForPage(rows,595,794,new Set());
  assert.ok(cells.every(c=>c.tableCell));
  assert.ok(!end.tableCell);
  assert.match(groups.map(b=>b.text).join(" "),/magnetic absorbers\./);
});
test("a split model grid must not retranslate native headers under a wider, weaker table region",()=>{
  const l=journalLine, upper=l("Table 1. Sample sizes.",39,40,208,{paragraphEnd:true});
  const first=[["Mode","Length (mm)","Width (mm)","Range (GHz)"],["Ring","15","17","3.1"],["Bar","25","18","4.0"]]
    .flatMap((row,i)=>row.map((s,k)=>l(s,42+130*k,60+12*i,65,{bold:i===0})));
  const second=l("Free space (rectangle)",42,111,109,{bold:true});
  const sub=["Frequency (GHz)","Length (mm)","Width (mm)","Thickness (mm)"]
    .map((s,k)=>l(s,42+130*k,124,77,{bold:true}));
  const last=["2–18.0","4.0","3.0","2–4"].map((s,k)=>l(s,42+130*k,138,40));
  const after=l("An unrelated paragraph remains part of the translated text.",40,176,320);
  const lines=[upper,...first,second,...sub,...last,after];
  L.groupsForPage(lines,595,783,new Set());
  assert.ok(second.tableCell && sub[3].tableCell);
  const regions=[{role:"table",score:.92,rect:[37,58,520,98]},{role:"table",score:.43,rect:[37,57,520,190]}];
  const groups=L.groupsForPage(lines,595,783,new Set(),regions);
  assert.ok(second.tableCell && sub[3].tableCell);
  assert.ok(!after.tableCell && !upper.tableCell);
  assert.ok(groups.some(b=>b.text===after.text));
  assert.ok(!groups.some(b=>/Free space|Thickness/.test(b.text)));
});
