// Geometric and provider regression tests for the printed bilingual edition.
// Deliberately use small synthetic examples. No library, account or network needed.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
function load() {
  const prefs=new Map();
  const ctx=vm.createContext({TextEncoder, URL,
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})},
    Zotero:{Prefs:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v)},Promise:{delay:ms=>new Promise(r=>setTimeout(r,ms))}}});
  for (const f of ["fonts","inline-math","text","reading","typesetter","layout","flow","destinations","links","composition","scheduler","integrity","translation"])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",f+".js"),"utf8"),ctx);
  return ctx;
}
const {FulltextReading:R,FulltextFlow:F,FulltextLinks:{_test:H},FulltextText:T,
  FulltextComposition:C,FulltextIntegrity:V}=load();
const line=(text,x,y,width=244)=>({text,size:10,rect:[x,y,x+width,y+9],bold:false,italic:false,
  paragraphEnd:false,equation:false,glyphBoxes:[...text].map((c,i)=>[c,x+i*4,y,x+i*4+4,y+9])});
const block=(text,x=32,y=55,h=3,width=244)=>({...line(text,x,y,width),
  rect:[x,y,x+width,y+h*12-3],box:[x,y,x+width,y+h*12-3],
  lines:Array.from({length:h},(_,k)=>line(text,x,y+12*k,width))});
const page=(...blocks)=>({texts:blocks.map(b=>b.text),layout:{width:600,height:800,blocks}});
const strong=s=>[...s].map(c=>({c,bold:true}));
const regular=s=>[...s].map(c=>({c,bold:false}));
const hint=(s,t)=>R.leadStyle([...strong(s),...regular(t)],s+t);
const runs=(t,h)=>Array.from(T.presentation(t,h)).flatMap(part=>Array.from(part.pieces));
test("match a lead in the translation by punctuation, not English string length",()=>{
  const h=hint("Defect-dependent crystal structure."," Small particles show a difference.");
  assert.equal(h.role,"lead");
  const z="缺陷依赖的晶体结构。纳米颗粒表现出显著差异。";
  const a=runs(z,h);
  assert.equal(a.map(g=>g.text).join(""),z);
  assert.equal(a.filter(g=>/font-weight:700/.test(g.style)).map(g=>g.text).join(""),"缺陷依赖的晶体结构。");
  assert.ok(a.some(g=>/--sfb-strong/.test(g.style)));
  assert.deepEqual(Array.from(T.emphasis("省略了标题的中文段落。",h)),[]);
  assert.equal(hint("e.g."," the first two materials"),undefined);
  assert.equal(hint("A."," method"),undefined);
});
test("caption labels, selected panel letters and chemical scripts have disjoint boundaries",()=>{
  const h=hint("Figure 4."," Samples on the surface.");
  assert.equal(h.role,"caption");
  h.panels=R.boldPanels([...strong("(a)"),...regular(" and (b)")]);
  assert.equal(h.panels,"a");
  const z="图4. (a) Fe<sub>3</sub>O<sub>4</sub>结构和（b）磁性。";
  const parts=Array.from(T.presentation(z,h));
  assert.equal(parts.flatMap(p=>Array.from(p.pieces,g=>g.text)).join(""),T.plain(z));
  assert.ok(parts.some(p=>p.math && p.pieces.map(g=>g.text).join("").includes("(a) Fe3O4")));
  assert.equal(runs(z,h).filter(g=>g.style.includes("font-weight:700")).map(g=>g.text).join(""),"图4.a");
  assert.equal(runs(z,h).filter(g=>g.tag==="sub").map(g=>g.text).join(""),"34");
});
test("protect short paragraph tails including adjacent citations without adding hidden characters",()=>{
  const z="本研究制备了多种薄膜样品，并测定了磁性材料的饱和磁化强度[14]。";
  const p=Array.from(T.presentation(z)),tail=p.at(-1);
  assert.ok(tail.math);
  assert.match(tail.pieces.map(g=>g.text).join(""),/度\[14\]。$/);
  for(const v of [z,"这里有Fe<sub>2</sub>O<sub>3</sub>，以及温度和时间等测量参数。","一行。\n第二行。"]){
    assert.equal(runs(v).map(g=>g.text).join(""),T.plain(v));
  }
});
test("a scientific biography retains its degree and appointment but stops before contact details",()=>{
  const ls=["Ming Liu received his Ph.D. in 2014",
    "from the University of Testing. From 2016 to",
    "2020 he was a researcher and then professor.",
    "E-mail: liu@example.org"].map((s,i)=>line(s,300,30+12*i));
  const bios=R.biographies(ls);
  assert.equal(bios.size,3);
  assert.ok(bios.has(ls[2]));
  assert.ok(!bios.has(ls[3]));
  assert.equal(R.biographies([line("Department of Materials, University of Testing, 2014",30,50)]).size,0);
  const h=hint("Ming Liu"," joined the University of Testing.");
  assert.equal(h.role,"name");
  assert.equal(T.emphasis("刘明于2016年加入研究所。",h)[0].end,2);
  assert.equal(R.biographies([ls[0],{...ls[1],rect:[32,42,276,51]}]).size,1);
});
test("group panel markers, abbreviations and inline lists, only on compatible baselines",()=>{
  const b=block("Figure 7. The specimens were prepared.",32,60,1);
  assert.ok(R.softBreak(b,line("(d) The surface of the film.",32,72)));
  assert.ok(R.softBreak(b,line("Reproduced with permission.",32,72)));
  assert.ok(!R.softBreak(b,line("Figure 8. New specimen.",32,72)));
  assert.ok(!R.softBreak(b,line("(d) The surface of the film.",32,83)));
  const p=block("We used the generalized gradient approximation",32,60,1);
  for(const t of ["(GGA) to compute the exchange energy.","(FFT) of the image."]){
    assert.ok(R.softBreak(p,line(t,32,72)));
    assert.ok(!R.softBreak(p,{...line(t,32,72),tableCell:true}));
    assert.ok(!R.softBreak(p,line(t,46,72)));
  }
  const a=block("The samples have the following advantages.",32,60,1);
  assert.ok(R.softBreak(a,line("1) A dense layer covers the surface",32,72),line("2) A second feature",32,84)));
  assert.ok(!R.softBreak(a,line("1) An independent subsection",32,72)));
});
test("a short heading may borrow confirmed column width but never overwrite author or table text",()=>{
  const h=block("ii) QDs.",34,50,1,35), next=block("A longer paragraph with multiple lines.",32,62,3);
  assert.equal(R.labelRight(h,[h],h.lines),69);
  assert.equal(R.labelRight(h,[h,next],[...h.lines,...next.lines]),214);
  const kept=line("Photograph",112,50,55);
  assert.equal(R.labelRight(h,[h,next],[kept]),105.5);
  assert.equal(R.labelRight(h,[h,next],[line("overlap",64,51,50)]),69);
  h.lines[0].identifier=true;
  assert.equal(R.labelRight(h,[h,next],[]),69);
});
test("when a power is painted separately the unit sign needs verifiable ink",()=>{
  const a=line("The irradiance was 4.1 × 10 W cm",30,42,131);
  a.glyphBoxes=[["1",129,42,134,51],["0",134,42,139,51],["W",147,42,153,51],
    ["c",153,42,157,51],["m",157,42,161,51]];
  const b={...line("10",140,39,6),size:6,rect:[140,39,146,45],glyphBoxes:[["1",140,39,143,45],["0",143,39,146,45]]};
  const c={...line("<sup>2</sup>.",166,39,6),glyphBoxes:[["2",166,39,169,45],[".",169,42,172,51]]};
  const minus=["−",162,41.5,165,42.4],ls=[a,b,c];
  const output=R.mergePowers(ls,[minus]);
  assert.equal(output.length,1);
  assert.equal(output[0].text,"The irradiance was 4.1 × 10<sup>10</sup> W cm<sup>−2</sup>.");
  assert.equal(output[0].ruleRects.length,1);
  for(const marks of [[],[minus,minus],[["−",162,40,165,44]],[["+",162,41,165,42]]])
    assert.equal(R.mergePowers(ls,marks).length,3);
  for(const change of [{ocr:true},{size:9},{rotation:90},{tableCell:true},{rect:[140,50,146,56]}])
    assert.equal(R.mergePowers([a,{...b,...change},c],[minus]).length,3);
});
test("reserve clearance on both sides of a display without changing erase coordinates",()=>{
  const a=block("This is the preceding prose.",35,210,3);
  a.box=[35,209,279,244];
  const before=JSON.stringify(a);
  const target=C._test.clearDisplay(a,[{fullRect:[34,183,282,209.5]},{fullRect:[34,244,282,270]}]);
  assert.equal(target.box[1],210.9);
  assert.equal(target.box[3],242.6);
  assert.equal(target.rect,a.rect);
  assert.equal(JSON.stringify(a),before);
  assert.equal(C._test.clearDisplay(a,[{fullRect:[310,190,421,210]}]),a);
  assert.equal(C._test.clearDisplay(a,[{fullRect:[34,218,282,229]}]),a);
});

test("inline glyph cleanup uses the paper around the entire mark, clipped at the page edge",()=>{
  const {PDFLayout:{_test:{eraseInlineGlyph}}}=load();
  const paper={canvas:{width:25,height:20},getImageData(x,y,w,h){
    assert.ok(x>=0 && y>=0 && x+w<=25 && y+h<=20);
    const data=[];
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++) {
      const mark=i>=5 && i<21 && j>=5 && j<17;
      data.push(...(mark ? [0,0,0] : (i===4 && j===4 ? [192,192,192] : [254,253,247])),255);
    }
    return {data};
  }};
  const fills=[],ctx={fillRect(...bounds){fills.push([this.fillStyle,...bounds]);}};
  eraseInlineGlyph(ctx,paper,2.5,[2,2,8.4,6.8]);
  eraseInlineGlyph(ctx,paper,1,[-1,0,4,3]);
  eraseInlineGlyph(ctx,paper,1,[88,88,90,92]);
  assert.deepEqual(fills,[["rgb(254,253,247)",5,5,16,12],["rgb(254,253,247)",0,0,4,3]]);
});
test("keep complete numbered links distinct even when adjacent lines refer to the same paper",()=>{
  const b=block("Long paragraph.",30,130,2,220);
  const wrapped=(x,y)=>{
    b.lines=[line(x,234,130,16),line(y,30,142,18)];
    return H.wrappedAnchor({dispRect:[234,130,250,139]},{dispRect:[30,142,49,151]},b,[]);
  };
  assert.equal(wrapped("[37]","[37]"),false);
  assert.equal(wrapped("12","15."),false);
  assert.equal(wrapped("[2,","3]"),true);
  assert.ok(H.exactCitation("[11].","引文［11］。"));
  assert.ok(!H.exactCitation("[16]","已有报道[9,10,16]。"));
  const moved=H.distributeCitations([{number:0},{number:1}],
    ["已有报道[9,10,16]。","另一项结果[16]。"],[{from:0,text:"[16]"}]);
  assert.equal(moved.length,1);
  assert.equal(moved[0].to,1);
  assert.equal(moved[0].range.start,5);
});
test("each repeated reference gets a unique transport token and a checked restoration",()=>{
  const masked=T.maskFormulas("Liu et al. [65] protected the surface. This also improved the strength [65].");
  assert.match(masked.input,/⟦ZFM0⟧.+⟦ZFM1⟧/u);
  assert.equal(masked.restore(masked.input,"刘等⟦ZFM0⟧保护了表面，还提高了强度⟦ZFM1⟧。"),"刘等[65]保护了表面，还提高了强度[65]。");
  assert.equal(masked.restore(masked.input,"刘等提高了强度⟦ZFM1⟧。"),null);
  assert.ok(!V.missingReferences("A [3–5] and B [3].","甲[3,4,5]，乙[3]。"));
  assert.ok(V.missingReferences("A [65], B [65].","甲、乙[65]。"));
  assert.ok(V.missingReferences("A [9–10].","结果[9–11]。"));
  assert.ok(!V.improbableFragment("the corresponding values","对应的数值","zh-CN"));
  assert.ok(V.improbableFragment("to","这是与输入的连词无关的完整论文标题，不能出现在两个数值之间。","zh-CN"));
  assert.ok(!V.improbableFragment("to","这是与输入的连词无关的完整论文标题，不能出现在两个数值之间。","de"));
});
test("a short request with a leaked title is retried without context, then flagged if still wrong",async()=>{
  const {FulltextTranslation:A}=load();
  const options={langto:"zh-CN",service:"qa",documentTitle:"A full paper on magnetism"};
  const job=()=>({check(){},report(){},quality:{batchHits:0,fallbackBlocks:0},maxConcurrentRequests:1});
  const wrong="一篇有关电磁波吸收和纳米材料的完整论文标题，重复出现在了不应出现的地方。";
  const j=job(),opts=[];
  const api={translate:async(t,o)=>{opts.push(o);return {status:"success",result:opts.length===1?wrong:"与数据一致"};}};
  const [z]=await A.page(api,options,["agrees with the data"],7,9,j);
  assert.equal(z,"与数据一致");
  assert.equal(opts.length,2);
  assert.ok(opts.every(o=>o.documentTitle===""));
  assert.equal(options.documentTitle,"A full paper on magnetism");
  const k=job();
  const [safe]=await A.page({translate:async()=>({status:"success",result:wrong})},
    options,["on the surface"],6,9,k);
  assert.equal(safe,"on the surface");
  assert.deepEqual(Array.from(k.quality.fragmentReview),[6]);
});
// A full body paragraph establishes the nominal type size for the detector.
const first=t=>page(block("The first measurements were made in a calibrated sensing cavity. "+t,308,712));
const next=t=>page(block(t,32,53));
test("a scientific continuation can begin with a measurement, a name, an acronym or a reference",()=>{
  for(const [left,right] of [
    ["Measurements on all the composites demonstrated optimal","EM absorption performance. The best result was obtained at low loading."],
    ["The lowest reflection loss at this thickness approached","−58 dB at normal incidence. Other samples required thicker films."],
    ["The latest study found a marked increase in magnetization","[411]. A separate measurement confirmed the mechanism."],
    ["The method was also applied to the amorphous","FeSiCr powders in the original study of surface engineering."],
    ["This agrees with the additional analysis in Figure","S12 and the associated discussion in the supporting information."],
    ["The result was close to the maximum observed in bulk material","(240 A m2 kg−1 at room temperature), measured in an alloy."]]){
    const plan=F.plan([first(left),next(right)]);
    assert.equal(plan.groups.length,1,left);
    assert.ok(plan.groups[0].text.includes(left+" "+right),left);
    assert.equal(F.plan([first(left+"."),next(right)]).groups.length,2,left);
  }
});
test("a short tail may cross a full figure page, never a section heading or body paragraph",()=>{
  const a=first("The composite demonstrates excellent shielding in practical");
  const caption=block("Figure 7. The reflected power at normal incidence.",42,650,1,514);
  const c=page(block("applications.",32,48,1,50),block("This is the following paragraph about the measured response.",32,75));
  const output=F.plan([a,page(caption),c]);
  assert.ok(output.groups.some(g=>/practical applications\.$/.test(g.text)));
  for(const middle of [page({...block("Conclusion",32,80,1,80),bold:true},caption),
       page(block("The measurement was performed with an independent setup.",32,78),caption)]){
    assert.ok(!F.plan([a,middle,c]).groups.some(g=>/practical applications\.$/.test(g.text)));
  }
});

test("normalize isolated raised separators, never commas within an index or reference",()=>{
  assert.equal(T.cleanPunctuation("电磁损耗；<sup>,</sup>高温"),"电磁损耗；高温");
  assert.equal(T.cleanPunctuation("ε′<sub>,</sub> ε″"),"ε′, ε″");
  const v="M<sub>i,j</sub>和μ<sub>r,i</sub>的结果<sup>17,18</sup>。";
  assert.equal(T.cleanPunctuation(v),v);
});

test("a repeated series of measurements bracketed by running text is not a separate display",()=>{
  const empty=new Set();
  const seq=()=>[line("where the symbol denotes the density of each phase",32,50),
    {...line("(ρ<sub>A</sub> = 8.24 g/cm<sup>3</sup>, ρ<sub>B</sub> = 5.30 g/cm<sup>3</sup>,",32,62),equation:true},
    line("ρ<sub>C</sub> = 3.11 g/cm<sup>3</sup> and other data are given in the appendix).",32,74)];
  const ls=seq();
  R.resolveProse(ls,empty,empty,[]);
  assert.equal(ls[1].equation,false);
  assert.ok(ls[1].proseTail);
  for(const mutate of [a=>a[2].tableCell=true,a=>a[0].text+=".",a=>a[2].rect[0]+=26,
      a=>a[1].text="(X<sub>1</sub> = Y<sub>1</sub>+Z<sub>1</sub>,",
      a=>a[2].text="This is a different discussion."]){
    const v=seq();mutate(v);
    R.resolveProse(v,empty,empty,[]);assert.ok(v[1].equation);
  }
  const numbered=seq();
  R.resolveProse(numbered,empty,empty,[line("(2)",275,62,15)]);
  assert.ok(numbered[1].equation);
});
test("distinguish calculated and measured variables by a path immediately over one letter",()=>{
  const v=line("The values ρ and ρ were compared.",23,48);
  const [a,b]=v.glyphBoxes.filter(g=>g[0]==="ρ");
  const bar=g=>["frac",g[1],48.55,g[3],48.89];
  const check=(marks,ext={})=>{const t={...v,...ext};R.inlineAccents([t],marks);return t;};
  const w=check([bar(a)]);
  assert.equal(w.text,"The values ρ̅ and ρ were compared.");
  assert.equal(w.accentRects.length,1);
  assert.equal(check([bar(a),bar(b)]).text,"The values ρ̅ and ρ̅ were compared.");
  assert.equal(check([bar(a),bar(a)]).text,v.text);
  assert.equal(check([bar(a)],{equation:true}).text,v.text);
  assert.equal(check([bar(a)],{text:"Other ρ"}).text,"Other ρ");
  assert.equal(check([["frac",a[1],53,a[3],53.4]]).text,v.text);
});
test("a dated footer leaves every glyph of a neighboring copyright line intact",()=>{
  const translated=block("Available online",30,54,1,90);
  const kept={...line("Copyright",30,62.5,187),identifier:true};
  const l=translated.lines[0];
  const adjacent=R.erasureBounds({lines:[l,kept]},[translated]);
  assert.deepEqual(Array.from(adjacent(l)),[29,53,121,62.75]);
  const skip=R.erasureBounds({lines:[l,{...kept,rect:[138,62,311,71]}]},[translated]);
  assert.equal(skip(l)[3],64);
  const both=R.erasureBounds({lines:[l,kept]},[translated,{lines:[kept]}]);
  assert.equal(both(l)[3],64);
});
test("a numbered lead survives an opaque embedded face only at a verified title boundary",()=>{
  const a="2.1. Sample preparation.",b=" A separate phase was prepared.";
  const glyphs=(s,fontName)=>[...s].map(c=>({c,fontName}));
  const lead=(t,u)=>R.leadStyle([...glyphs(t,"AdvOT00000abc"),...glyphs(u,"AdvOT00000ccd")],t+u);
  assert.equal(lead(a,b).role,"lead");
  assert.equal(lead("2.1. Oxide layers ","form on the sample."),undefined);
  assert.equal(lead("2.4 GHz. ",b),undefined);
  assert.equal(lead("The value.",b),undefined);
  const z="2.1. 样品制备。通过溶胶法制备另一种物相。";
  assert.equal(runs(z,lead(a,b)).filter(g=>g.style.includes("font-weight:700")).map(g=>g.text).join(""),"2.1. 样品制备。");
});
test("only a centered multiple-line title carries centering into the translated page",()=>{
  const b=block("High Temperature Oxidation of Superalloys",32,64,2);
  b.size=14;b.lines.forEach(l=>l.size=14);
  b.lines[1].rect=[59,77,249,90];
  const h=R.titleStyle(b);
  assert.ok(h.centered);
  b.lines[1].rect=[32,77,216,90];
  assert.ok(!R.titleStyle(b).centered);
  assert.equal(R.titleStyle({...b,leadStyle:{role:"lead"}}),undefined);
  const s="研究Fe-Co合金在静态空气中的氧化行为以及Co<sub>7</sub>Fe<sub>3</sub>@SiO<sub>2</sub>微球";
  const q=Array.from(T.presentation(s,h)),terms=q.filter(p=>p.math).map(p=>p.pieces.map(g=>g.text).join(""));
  assert.ok(terms.includes("Fe-Co") && terms.includes("合金") && terms.includes("空气") && terms.includes("Co7Fe3@SiO2"));
  assert.equal(runs(s,h).map(g=>g.text).join(""),T.plain(s));
  assert.equal(runs(s,h).filter(g=>g.tag==="sub").map(g=>g.text).join(""),"732");
});
test("repair first-mention named links only with corroborating destinations in this paper",()=>{
  const {FulltextDestinations:{_test:A}}=load();
  const layouts=[{layout:{transform:[1,0,0,1,0,0],lines:[line("Fig. 1 shows the result.",31,51)]}},
    {layout:{transform:[1,0,0,1,0,0],lines:[line("Fig. 1. The measured value.",31,460)],
      refLines:[line("[16] References.",31,523),line("[17] Next study.",31,546)]}}];
  const pages=[{ref:"a"},{ref:"b"}];
  const idx=A.evidence(layouts,pages,r=>r);
  assert.equal(idx.get("fig:1").pageRef,"b");
  const hit1={name:"bib16",anchor:"[16].",pageRef:"a"};
  const hit2={name:"fig0005",anchor:"Fig. 1b",pageRef:"a"};
  assert.equal(A.repairs(idx,[hit1,hit1]).size,0);
  const results=A.repairs(idx,[hit1,hit2,{name:"bib17",anchor:"[16,17]",pageRef:"a"}]);
  assert.equal(results.size,2);assert.equal(results.get("bib16").pageRef,"b");
  layouts[0].layout.lines.push(line("Figure 1. A duplicate label.",43,77));
  assert.equal(A.repairs(A.evidence(layouts,pages,r=>r),[hit1,hit2]).size,0);
});

test("one author between a title and a smaller affiliation stays selectable as original text",()=>{
  const {PDFLayout}=load();
  function check(name,address="Institutes of Materials Science, University of Science, Beijing 100000",size=13.5) {
    const rows=[{...line("Composite films for energy storage",33,152),size},
      {...line(name,33,174),size:10.5},{...line(address,33,192),size:6.5}];
    PDFLayout.markPublicationIdentifiers(rows,780);
    return !!rows[1].identifier;
  }
  assert.ok(check("Ling Wang"));
  assert.ok(check("Yong-Hua Ma"));
  assert.ok(!check("Research Article"));
  assert.ok(!check("Zhao Ming","An abstract about two samples."));
  assert.ok(!check("Phase Diagram",undefined,9));
});
test("encoded bold ligatures do not downgrade their heading",()=>{
  const v=s=>s.map(fontName=>({fontName}));
  assert.ok(R.strongFace(v(["QVVREA+AdvOTfee77aac.B","VVRYUB+AdvOTfee77aac.B+fb","ACOFRT+AdvOTfee77aac.B+20"])));
  assert.ok(R.strongFace(v(["AdvHELN-BC"])));
  assert.ok(!R.strongFace(v(["AdvOTfee77aac.B","AdvOTfee77aac"])));
  assert.ok(!R.strongFace(v(["AdvOTfee77aac.B+Regular"])));
  assert.ok(!R.strongFace([]));
});
test("title terms, averages and online dates remain whole without changing selectable content",()=>{
  const t="采用选择性氧化热处理制备合金/FeCo纳米复合材料及其微波吸收";
  const tokens=Array.from(T.presentation(t,{role:"title"}),p=>p.pieces.map(g=>g.text).join(""));
  assert.equal(tokens.join(""),t);
  for(const w of ["热处理","纳米复合材料","/FeCo","微波吸收"])assert.ok(tokens.some(t=>t.includes(w)));
  const r=T.maskFormulas("The measured ρ is below the predicted ρ̅.");
  assert.ok(!r.input.includes("ρ"));
  assert.match(r.restore(r.input,r.input),/ρ is below the predicted ρ̅/);
  const dt=T.label("Available online 8 December 2024","zh-CN");
  assert.equal(dt,"在线发表 2024年12月8日");
  assert.equal(Array.from(T.presentation(dt)).at(-1).pieces.map(g=>g.text).join(""),"2024年12月8日");
});

test("stack standard states and powers at a common x, excluding citations and oxidation states",()=>{
  for(const value of [
    "ΔG<sup>0</sup> = G<sub>MO2(s)</sub><sup>0</sup> − G<sub>M(s)</sub><sup>0</sup>",
    "P<sub>e</sub><sup>inter</sup> 和 P<sub>e</sub><sup>cl</sup>", "A<sub>15</sub><sup>2</sup>",
    "ε<sub>p</sub><sup>’’</sup> 与 K<sub>V</sub><sup>’</sup>"]){
    const html=T.html(value);
    assert.match(html,/display:inline-grid/);
    assert.equal(html.replace(/<[^>]+>/g,""),T.plain(value).replace(/’/g,"′"));
  }
  for(const value of ["Co<sub>a</sub><sup>2+</sup>","SO<sub>4</sub><sup>2−</sup>",
      "Fe<sub>2</sub>O<sub>3</sub><sup>19</sup>", "ZnO<sub>2</sub><sup>2</sup>",
      "G<sub>(s)</sub><sup>[2]</sup>","A<sub>1</sub><sup>2,3</sup>"]){
    assert.doesNotMatch(T.html(value),/display:inline-grid/);
  }
});
test("a radical spans a balanced radicand, not the denominator or adjacent reference",()=>{
  const v="计算√((1−r)A<sub>3</sub><sup>2</sup>)和√(ε<sub>r</sub>μ<sub>r</sub>)/c，见图5[22]。";
  const src=T.plain(v),start=src.indexOf("[22]");
  const html=H.decorateBlockHTML(v,[{start,end:start+4,linkKey:"R"}]);
  assert.equal((html.match(/border-top:/g)||[]).length,2);
  assert.match(html,/display:inline-grid/);
  assert.match(html,/href="https:\/\/sfb.invalid\/link\/R">\[22\]<\/a>/);
  assert.equal(html.replace(/<[^>]+>/g,""),"计算√(1−r)A32和√εrμr/c，见图5[22]。");
  assert.equal(html.replace(/<\/?a\b[^>]*>/g,""),T.html(v));
  assert.match(T.html("√μ̃(ω)/ε̃(ω)"),/μ̃<\/span><\/span><\/span>\(ω\)/);
  assert.doesNotMatch(T.html("√(rA<sub>1</sub>，示例"),/border-top:/);
  assert.doesNotMatch(T.html("√(<img src=x>)"),/border-top:|<img/);
});

test("a nested script grid and a root in an indented paragraph only take up their own width",()=>{
  const v="其中，√(ε<sub>p</sub><sup>″</sup>μ<sub>r</sub>)。";
  const html=T.html(v);
  assert.match(html,/display:inline-grid;text-indent:0;/);
  assert.match(html,/display:inline-block;text-indent:0;/);
  assert.equal(H.decorateBlockHTML(v,[]),html);
});

test("keep a split panel range or equation range inside one protected token",()=>{
  const a="as shown in Fig. 4(a)− (h) and Eq. (4)− (6).";
  const {input,restore}=T.maskFormulas(a);
  assert.equal(input,"as shown in ⟦ZFM0⟧ and ⟦ZFM1⟧.");
  assert.equal(restore(input,input),a);
  const restoreRefs=load().FulltextTranslation._test.restoreConnectors;
  const v=restore(input,"如⟦ZFM0⟧和⟦ZFM1⟧所示。");
  assert.equal(restoreRefs(a,v,"zh-CN"),"如图 4(a)–(h)和式 (4)–(6)所示。");
  assert.equal(restoreRefs(a,v,"en-US"),v);
});

test("both plain and raised primes occupy the same horizontal slot as a short index",()=>{
  for(const x of ["ε″<sub>p</sub>", "ε<sub>c</sub>″", "d′<sub>e</sub>",
       "μ″<sub>max</sub>", "ε<sup>′</sup><sub>r</sub>","ε<sub>p</sub><sup>′′</sup>"]){
    const s="考虑"+x+"，见[19]。";
    const start=T.plain(s).indexOf("[19]");
    const html=H.decorateBlockHTML(s,[{start,end:start+4,linkKey:"r19"}]);
    assert.equal((html.match(/display:inline-grid/g)||[]).length,1);
    assert.equal(html.replace(/<[^>]+>/gu,""),T.plain(s));
    assert.match(html,/link\/r19">\[19\]<\/a>/);
    assert.equal(html.replace(/<\/?a\b[^>]*>/g,""),T.html(s));
  }
  for(const x of ["<sub>3</sub>′","3′<sub>2</sub>","5′25″","′<sub>?</sub>","μ<sub>external</sub>′"]){
    assert.doesNotMatch(T.html(x),/display:inline-grid|<sup/);
  }
});

test("quoted superscript primes use the variable font before either stack order is measured",()=>{
  for (const [a,b] of [
    ["ε<sub>p</sub><sup>’’</sup>", "ε<sub>p</sub><sup>′′</sup>"],
    ["K<sub>V</sub><sup>’</sup>", "K<sub>V</sub><sup>′</sup>"],
    ["μ<sup>'’</sup><sub>r</sub>", "μ<sup>′′</sup><sub>r</sub>"],
    ["χ<sup>’’</sup>", "χ<sup>′′</sup>"],
    ["d<sub>e</sub><sup>’</sup><sup>′</sup>", "d<sub>e</sub><sup>′′</sup>"]
  ]){
    const s="考虑"+a+"，见[19]。";
    const v="考虑"+b+"，见[19]。";
    const upper=runs(s).filter(r=>r.tag==="sup");
    assert.equal(upper.length,1);
    assert.doesNotMatch(upper[0].style,/--sfb-cjk/);
    assert.equal(T.html(s),T.html(v));
    assert.equal(T.plain(s).length,T.plain(v).length);
    const start=T.plain(s).indexOf("[19]");
    const marked=H.decorateBlockHTML(s,[{start,end:start+4,linkKey:"ref19"}]);
    assert.match(marked,/link\/ref19">\[19\]<\/a>/);
    assert.equal(marked.replace(/<\/?a\b[^>]*>/g,""),T.html(v));
  }
});

test("prime font selection leaves reported text, prose quotations and non-prime scripts alone",()=>{
  const q="‘试样’及 O’Brien，X<sup>2’</sup>，A<sub>’</sub>。";
  assert.equal(runs(q).map(p=>p.text).join(""),T.plain(q));
  assert.ok(runs(q).some(p=>p.text.includes("试样") && p.style.includes("--sfb-cjk")));
  const s="ε<sub>p</sub><sup>’’</sup>";
  assert.equal(T.normalize(s),s);
  assert.equal(T.plain(s),"εp’’");
  assert.equal(T.html(s).replace(/<[^>]+>/g,""),"εp′′");
});

test("the descender on a bitmap mu distinguishes it from an italic u used as an index",()=>{
  const {PDFLayout:{_test:L}}=load();
  const chars=[{c:"δ",rect:[10,97,16,107],baseline:100,fontSize:10,rotation:0}];
  for(const c of ["μ","u"]){
    const result=L.inlineBitmaps(chars,[{c,rect:[16.3,98,20,101]}]);
    assert.equal(result[1].c,c);
    assert.equal(result[1].fontSize,7);
    assert.ok(result[1].baseline<chars[0].baseline);
  }
});

test("restore strong stoichiometric evidence only when composing the translated page",()=>{
  for(const [v,digits] of [
    ["Fe3O4", "34"],["Al2O3", "23"],["Fe77P6B10Si4Nb2Cr1","77610421"],
    ["Fe<sub>3</sub>(PO4)<sub>2</sub>","342"],["Ca(NO3)<sub>2</sub>","32"]]){
    const text="化合物"+v+"，见[45]。";
    const r=runs(text);
    assert.equal(r.filter(t=>t.tag==="sub").map(t=>t.text).join(""),digits);
    assert.equal(r.map(t=>t.text).join(""),T.plain(text));
    const offset=T.plain(text).indexOf("[45]");
    const marked=H.decorateBlockHTML(text,[{start:offset,end:offset+4,linkKey:"chem"}]);
    assert.match(marked,/link\/chem">\[45\]<\/a>/);
    assert.equal(marked.replace(/<\/?a\b[^>]*>/g,""),T.html(text));
  }
  for(const t of ["N5224A","K38G","FC22","FSCF6","FeSiCr40","Co20Ni","Ni20Cr","JEM2100F",
     "Fe33Al66Co2", "Fe3O4model","doi:10.1000/xyz", "Q3O4","GH202","ID55"]){
    assert.doesNotMatch(T.html(t),/<sub/);
  }
  assert.equal(T.plain(T.normalize("ρ<sub>Fe3O4</sub>")),"ρFe3O4");
  assert.doesNotMatch(T.html("ρ<sub>Fe3O4</sub>"),/55%/);
});

test("protect references, Miller indices, quantities and the related citation without joining the paragraph",()=>{
  const sample="图 3(c)中，见式（11）和表S5。晶面(5 3 3)、（0 2 10）和电阻率9.7 mΩ·cm，详见文献[25]。";
  const p=Array.from(T.presentation(sample));
  const locked=p.filter(x=>x.math).map(x=>x.pieces.map(r=>r.text).join(""));
  for(const q of ["图 3(c)","式（11）","表S5","(5 3 3)","（0 2 10）","9.7 mΩ·cm","文献[25]"]){
    assert.ok(locked.some(x=>x.includes(q)),q+" in "+JSON.stringify(locked));
  }
  assert.equal(p.flatMap(x=>x.pieces).map(x=>x.text).join(""),sample);
  assert.ok(locked.every(s=>s.length<24));
  const i=sample.indexOf("[25]");
  const html=H.decorateBlockHTML(sample,[{start:i,end:i+4,linkKey:"C25"}]);
  assert.match(html,/link\/C25">\[25\]<\/a>/);
  assert.equal(html.replace(/<\/?a\b[^>]*>/g,""),T.html(sample));
});

test("keep a short indexed assignment or numeric interval together without consuming adjacent expressions",()=>{
  for(const [x,unit] of [
    ["RL<sub>min</sub> = −3.56 dB","RLmin = −3.56 dB"],
    ["Φ<sub>in</sub> = 3.04 mm","Φin = 3.04 mm"],
    ["ρ(FC22) = 5.9950 g/cm<sup>3</sup>","ρ(FC22) = 5.9950 g/cm3"],
    ["6.88 −7.12","6.88 −7.12"],
    ["20 mm（长）× 12 mm（宽）× 2 mm（厚）","× 2 mm"]]){
    const text="其中，"+x+"，其值的物理含义将在下面的段落中讨论。";
    const shown=Array.from(T.presentation(text));
    const plain=p=>p.pieces.map(t=>t.text).join("");
    assert.ok(shown.some(p=>p.math && plain(p).includes(unit)),unit);
    assert.equal(shown.map(plain).join(""),T.plain(text));
  }
});

test("a split pressure index is one chemical species after a provider round trip",()=>{
  const s="p<sub>H2</sub> <sub>(g)</sub>/p<sub>H2</sub> <sub>O(g)</sub>";
  const m=T.maskFormulas("The ratio "+s+" was measured.");
  const returned=m.finish(m.input.replace("The ratio ","分压比为").replace(" was measured.","。"));
  assert.equal(returned,"分压比为p<sub>H2(g)</sub>/p<sub>H2O(g)</sub>。");
  const digits=Array.from(T.renderedRuns(returned)).filter(g=>g.style.includes("-0.53em"));
  assert.equal(digits.map(g=>g.text).join(""),"22");
  assert.equal((T.html(returned).match(/-0\.53em/g)||[]).length,2);
  const q="G<sub>CO2,</sub> <sub>reduction</sub>";
  assert.equal(T.cleanPunctuation(q),"G<sub>CO2, reduction</sub>");
  const unrelated="A<sub>H12</sub> <sub>index</sub>与x<sub>n</sub> <sub>m</sub>、B<sub>5</sub> <sub>g</sub>";
  assert.equal(T.cleanPunctuation(unrelated),unrelated);
});
test("rejoin fractional occupancies and symmetry indices without losing minus signs",()=>{
  const example="Co<sub>x</sub>Fe<sub>3</sub> <sub>−x</sub>的T<sub>2</sub> <sub>g</sub>和A<sub>1</sub>\u2009<sub>g</sub>";
  const grouped="Co<sub>x</sub>Fe<sub>3−x</sub>的T<sub>2g</sub>和A<sub>1g</sub>";
  assert.equal(T.cleanPunctuation(example),grouped);
  assert.equal(T.cleanPunctuation(grouped),grouped);
  assert.equal(T.plain(example).replace(/\s/g,""),T.plain(grouped));
  const vars="m<sub>3</sub> <sub>−x</sub>和T<sub>2</sub> <sub>a</sub>";
  assert.equal(T.cleanPunctuation(vars),vars);
});
test("measured inner and outer diameters and a complete S matrix supply context for indices",()=>{
  const q="S参数包括S11、S12、S21、S22。试样尺寸为Φout: 7.0 mm，Φin: 3.04 mm。";
  const result=T.cleanPunctuation(q);
  assert.equal(result,"S参数包括S<sub>11</sub>、S<sub>12</sub>、S<sub>21</sub>、S<sub>22</sub>。试样尺寸为Φ<sub>out</sub>: 7.0 mm，Φ<sub>in</sub>: 3.04 mm。");
  assert.equal(T.cleanPunctuation(result),result);
  for(const original of ["样品S11和S12有差别。","Φout: 2 mm，Φinfo不明。","S11, S12, S21, S22 were sample IDs.",
    "XS parameters S11 S12 S21 S22","S参数在S11、S12、S21、S22a中测量。"])
      assert.equal(T.cleanPunctuation(original),original);
});
test("standalone typesetting labels bypass the service, but surrounding prose is translated",()=>{
  for (const s of ["(T. Zhang).","(P.-A. Smith).","JMEPEG (2020) 29:2658–2666","0018-9464/$20.00 © 2006 IEEE","FeSiCr","CuZn"])
    assert.equal(T.label(s,"zh-CN"),s);
  for (const s of ["(A. Methods)","(Thomas Smith).","Edited by (T. Zhang).","FeSiCr powder","CuZn was prepared.","Introduction","Coastal","Figure","Sample A"])
    assert.equal(T.label(s,"zh-CN"),undefined);
});

test("restored figure calls respect East Asian brackets, including a protected material prefix",()=>{
  const t=load().FulltextTranslation._test.restoreConnectors;
  const material="graphene@Fe<sub>3</sub>O<sub>4</sub>";
  const s="The "+material+" structure [Fig. 10(e)–(h)] was measured. Eq. (5)";
  const z=material+"结构［Fig. 10(e)–(h)］见【Eq. (5)】。";
  assert.equal(t(s,z,"zh-CN"),"石墨烯@Fe<sub>3</sub>O<sub>4</sub>结构［图 10(e)–(h)］见【式 (5)】。");
  assert.equal(t(s,z,"en"),z);
  assert.equal(t(s,material,"zh-CN"),material);
  const email="请联系graphene@Fe.example.org";
  assert.equal(t(s,email,"zh-CN"),email);
});

test("translation expands only Latin ligatures and leaves a whole word beside the formula",()=>{
  const f="Co<sub>7</sub>Fe<sub>3</sub>",scope=T.maskFormulas("The "+f+"/paraﬃn composite had high eﬃciency.");
  assert.equal(scope.input,"The ⟦ZFM0⟧/paraffin composite had high efficiency.");
  assert.equal(scope.restore(scope.input,"⟦ZFM0⟧/石蜡复合材料效率高。"),f+"/石蜡复合材料效率高。");
  assert.equal(T.maskFormulas("Use graphene@Fe<sub>3</sub>O<sub>4</sub> in the sample.").input,"Use graphene@⟦ZFM0⟧ in the sample.");
  assert.equal(T.maskFormulas("sp<sup>2</sup>-hybrid carbon").input,"⟦ZFM0⟧-hybrid carbon");
  assert.equal(T.maskFormulas("Ba-ferrite/α-iron").input,"Ba-ferrite/⟦ZFM0⟧-iron");
  assert.equal(T.maskFormulas("α′and ε-martensite").input,"⟦ZFM0⟧ and ⟦ZFM1⟧-martensite");
  assert.equal(T.cleanPunctuation("℃，10²，μm，Δ。"),"℃，10²，μm，Δ。");
  for (const s of ["hot ﬂuid", "a ﬁlm","stiﬀness"]) assert.ok(!/[ﬀ-ﬆ]/u.test(T.maskFormulas(s).input));
});
test("repair whitespace in a URL without changing a legitimate double slash in its path",()=>{
  const u="https://example.org/files//article.pdf";
  for(const v of ["https: //example.org/files//article.pdf","https:// example.org/files//article.pdf",u]) {
    assert.equal(T.cleanPunctuation("附件见"+v+"。"),"附件见"+u+"。");
    const m=T.maskFormulas("Open "+v+" now");
    assert.equal(m.restore(m.input,m.input),"Open "+u+" now");
  }
  assert.equal(T.cleanPunctuation("p<sub>H2(g)</sub>//p<sub>H2O(g)</sub>"),"p<sub>H2(g)</sub>/p<sub>H2O(g)</sub>");
});
test("an inline disclosure restarts at its own baseline even after a bare URL",()=>{
  const h=hint("Supplementary information"," accompanies this article at https://example.org");
  assert.equal(h.role,"support");
  const z="补充信息见 https://example.org。";
  assert.equal(runs(z,h).filter(v=>/font-weight:700/.test(v.style)).map(v=>v.text).join(""),"补充信息");
  const a=line("Supplementary information at https://example.org",18,97);
  const b={...line("Competing financial interests: none.",18,111),leadStyle:hint("Competing financial interests:"," none.")};
  assert.equal(R.noticeStart(a,b),true);
  const c={...line("Informed Consent Statement: Not applicable.",18,125),leadStyle:hint("Informed Consent Statement:"," Not applicable.")};
  assert.equal(R.noticeStart(b,c),true);
  assert.equal(R.noticeStart(a,line("ordinary text",20,111)),false);
});
test("a contributor list can have several printed name prefixes without bolding the prose",()=>{
  const credits=["James Wang","Ian Smith","R. V. Zhang"].map(s=>({text:s+": Resources.",leadStyle:hint(s+":"," Resources.")}));
  assert.equal(R.creditLabels(credits),true);
  assert.equal(R.creditLabels(credits.slice(0,1)),false);
  assert.equal(R.noticeStart(credits[0],credits[1]),false);
  const h={...credits[0].leadStyle,credits:true};
  const z="James Wang：监督。Ian Smith：方法。R. V. Zhang：分析。";
  assert.equal(runs(z,h).filter(v=>/font-weight:700/.test(v.style)).map(v=>v.text).join(""),"James Wang：Ian Smith：R. V. Zhang：");
});

test("credit formatting also follows a name split between two lines",()=>{
  const a={text:"Bai Yang: Conceptualization. Marie",leadStyle:hint("Bai Yang:"," Conceptualization.")};
  const b={text:"Johnson: Writing.",leadStyle:hint("Johnson:"," Writing.")};
  assert.equal(R.creditLabels([a,b]),true);
  assert.equal(R.creditLabels([{...a,text:"Bai Yang: Conceptualization."},b]),false);
});

test("a small printed heading retains a verified bold font, without promoting body text",()=>{
  const weight=load().FulltextTypesetter._test.blockWeight;
  const run=name=>({printBold:R.strongFace([{fontName:name}])});
  const fixed=run("QABDEF+AdvGulliv-B"),b=run("CharisSIL-Bold"),regular=run("CharisSIL");
  assert.ok(fixed.printBold&&b.printBold&&!regular.printBold);
  assert.equal(weight({size:8,lines:[fixed]},false),"700");
  assert.equal(weight({size:8,lines:[b,b]},false),"700");
  assert.equal(weight({bold:true,lines:[b,regular]},false),"400");
  assert.equal(weight({bold:true,lines:Array(9).fill(fixed)},false),"400");
  assert.equal(weight({leadStyle:{role:"lead"},lines:[fixed]},false),"400");
  assert.equal(weight({size:8,lines:[regular]},true),"400");
});
test("ordinal suffixes in scientific prose are distinct from powers and labels",()=>{
  assert.equal(T.maskFormulas("2<sup>nd</sup>-order scattering").input,"2nd-order scattering");
  assert.equal(T.maskFormulas("11<sup>th</sup> harmonic").input,"11th harmonic");
  assert.equal(T.cleanPunctuation("第2nd阶散射峰"),"第2阶散射峰");
  assert.equal(T.cleanPunctuation("S2nd阶与11st阶"),"S2nd阶与11st阶");
  for(const s of ["2<sup>n</sup>","2<sup>nd</sup>","X2<sup>nd</sup> mode"])assert.equal(T.cleanPunctuation(s),s);
});
test("a crystallographic overbar travels with its digit through the translation request",()=>{
  function inspect(text,adjust=x=>x,extra={}){
    const l={...line(text,25,49),...extra};
    const g=l.glyphBoxes.find(a=>a[0]==="2");
    R.inlineAccents([l],[],adjust([[g[1],47.61,g[3],.398]]));
    return l;
  }
  const s="This is the (200) crystal plane.";
  const a=inspect(s);
  assert.equal(a.text,"This is the (2\u030500) crystal plane.");
  assert.equal(a.accentRects.length,1);
  const t=T.maskFormulas(a.text);
  assert.equal(t.input,"This is the (⟦ZFM0⟧) crystal plane.");
  assert.equal(t.restore(t.input,"这是(⟦ZFM0⟧)晶面。"),"这是(2\u030500)晶面。");
  assert.equal(inspect("Along the [121] axis").text,"Along the [12\u03051] axis");
  assert.equal(inspect("The {1120} planes").text,"The {112\u03050} planes");
  for(const v of ["Review [123] and references.", "The planes are in [12].",
      "The year (2022) is shown.", "Diffraction at 200 K.", "The (20] crystal plane."]){
    assert.equal(inspect(v).text,v);
  }
  for(const shift of [()=>[],([b])=>[b,b],([[x,y,r,w]])=>[[x,57,r,w]],
    ([[x,y,r,w]])=>[[x,y,r+4,w]],([[x,y,r,w]])=>[[x-1,y,r-1,w]]]){
    const l=inspect(s,shift);assert.equal(l.text,s);assert.ok(!l.accentRects);
  }
  for(const flag of ["equation","identifier","ocr","tableCell","rotation"])
    assert.equal(inspect(s,undefined,{[flag]:true}).text,s);
});
test("center only the overlined digit and preserve atom, copy order and link offsets",()=>{
  for(const s of ["晶面(2̅00)与Pm3̅m结构","晶向(1̅2̅0)和(111)"]){
    const html=T.html(s);
    assert.equal((html.match(/justify-self:center/g)||[]).length,2);
    assert.equal(html.replace(/<[^>]+>/gu,""),s);
    const f=T.composeHTML(s,null,t=>t);
    assert.equal(f.replace(/<[^>]+>/gu,""),s);
    const atom=Array.from(T.presentation(s)).find(p=>p.pieces.some(q=>q.text.includes("\u0305")));
    assert.ok(atom.math && /^\(.*\)$/.test(atom.pieces.map(p=>p.text).join("")));
  }
  assert.ok(!/justify-self:center/.test(T.html("ρ̅ 对应 (100) 和 Im3m")));
});
test("only verified mid-line contributor names retain bold and keep their name together",()=>{
  const inks=[
    [...strong("Bai Yang:"),...regular(" Writing. "),...strong("de Silva:"),...regular(" Review. "),...strong("Marie")],
    [...strong("Johnson:"),...regular(" Resources. Funding Sources: No grants.")],
  ];
  const lines=inks.map(g=>({text:g.map(c=>c.c).join(""),creditInk:R.creditInk(g)}));
  const names=R.printedContributors(lines,lines.map(l=>l.text).join(" "));
  assert.deepEqual(Array.from(names),["BaiYang","deSilva","MarieJohnson"]);
  const h={...hint("Bai Yang:"," Writing."),credits:names};
  const z="Bai Yang：撰写。de Silva：审阅。Marie Johnson：资源。Funding Sources：无资助。";
  const parts=Array.from(T.presentation(z,h));
  const bold=parts.flatMap(v=>Array.from(v.pieces)).filter(v=>/font-weight:700/.test(v.style));
  assert.equal(bold.map(v=>v.text).join(""),"Bai Yang：de Silva：Marie Johnson：");
  const tokens=parts.filter(v=>v.math).map(v=>Array.from(v.pieces).map(p=>p.text).join(""));
  for(const name of ["Bai Yang：","de Silva：","Marie Johnson："])assert.ok(tokens.includes(name));
  assert.ok(!tokens.includes("Funding Sources："));
  assert.equal(R.creditInk(regular("Another Author: Writing.")),"");
  assert.ok(!R.printedContributors(lines,"Another Author: Writing. A. B. Green: Resources.").length);
});
test("single caption prefix in an embedded subset needs an exact boundary",()=>{
  const part=(s,f)=>Array.from(s,c=>({c,fontName:f}));
  const run=(a,b,F="AdvOT01234567",G="AdvOT76543210")=>
    R.leadStyle([...part(a,F),...part(b,G)],a+b);
  for(const s of ["Fig. 2.","Figure 10.","Table 3.","Scheme S2."]){
    const v=run(s," (a) measured quantities.");
    assert.ok(v?.bold && v.role==="caption");
  }
  assert.ok(run("Fig. 2."," Location of particles.","AdvGulliv-B","AdvGulliv-R").bold);
  assert.equal(run("Fig. 2"," shows a new sample."),undefined);
  assert.equal(run("Figure"," 2. Location of particles."),undefined);
  assert.equal(run("Figure 1."," Same weight.","AdvOTabcd1234","AdvOTabcd1234"),undefined);
  assert.equal(run("Figure 1."," Same weight.","Times-Roman","Times-Roman"),undefined);
  assert.equal(run("Figure 1."," Location of particles.","AdvOTabcd1234","Other-Font"),undefined);
});
test("final contributor label and duties join only inside the same contributor paragraph",()=>{
  const l1={...line("Ling Ye: Resources.",32,52),leadStyle:hint("Ling Ye:"," Resources.")};
  const l2={...line("Analysis. Bai Yang: Resources. Yong Wu:",32,64),bold:true};
  const b={text:l1.text+" "+l2.text,lines:[l1,l2],rect:[32,52,276,73]};
  const duties=line("Supervision, Project administration.",32,76,148);
  assert.ok(R.softBreak(b,duties));
  assert.ok(!R.softBreak(b,{...duties,rect:[51,76,190,85]}));
  assert.ok(!R.softBreak(b,line("A new section",32,76,168)));
  assert.ok(!R.softBreak({...b,lines:[{...l1,leadStyle:null},l2]},duties));
});
test("a detached caption label keeps its own row when the complete translated caption fits",()=>{
  const g=(head,tail,wrap=true)=>({text:head+" "+tail,parts:[
    {number:1,text:head,block:block(head,32,45,1,50)},
    {number:1,text:tail,block:{...block(tail,32,57,2),wrapContinuation:wrap}}]});
  const tail="Micrographs of magnetic particles.";
  const cn="磁性颗粒的显微照片。";
  for(const [leader,zh]of [["FIGURE 4","图4 "],["Fig. S1","圖 S1. "],["Table 2","表2 "]]){
    const v=g(leader,tail);
    const out=F.distribute(v,zh+cn,()=>true);
    assert.deepEqual(Array.from(out),[zh,cn]);
    assert.equal(out.join(""),zh+cn);
  }
  const old=g("FIGURE 1",tail);
  const stay=(v,z="图1 "+cn,fn=b=>b.text!==v.parts[0].text||false)=>{
    const o=F.distribute(v,z,fn);
    assert.equal(o.join(""),z);assert.equal(o[0],"");
  };
  const normal=(b,t)=>b.text!=="FIGURE 1" || t.length<8;
  stay(old);
  stay(old,"图12 "+cn,normal);
  stay(old,"表1 "+cn,normal);
  stay(g("FIGURE 1",tail,false),undefined,normal);
  stay(g("FIGURE 1","shows the SEM images."),undefined,normal);
  old.parts[1].number=2;stay(old,undefined,normal);
});
test("infer a heading face only from a page-local contrast, never apply it to prose",()=>{
  const f="AdvOTef456789",body="AdvOT01234567";
  assert.equal(R.subsetKey([{c:"A",fontName:"XABCDE+"+f}]),f);
  assert.equal(R.subsetKey([{c:"A",fontName:f},{c:"B",fontName:body}]),undefined);
  const item=(s,y,face=f)=>{
    const b=block(s,32,y,1);
    b.lines[0].subsetKey=face;
    return b;
  };
  const header=item("2. MATERIALS AND METHODS",20);
  const title=item("Notes",50);
  const label=item("FIGURE 1",88,"AdvTTa0123456");
  const cap=item("Experimental results obtained by microscopy.",100,body);
  cap.wrapContinuation=true;
  const normal=item("ABSTRACT",155,body);
  const list=[header,title,label,cap,normal];
  R.printedLabels(list,list.flatMap(s=>s.lines));
  for(const b of [header,title,label])assert.ok(b.lines[0].printBold,b.text);
  for(const b of [cap,normal])assert.ok(!b.lines[0].printBold,b.text);
  const mixed=block("The same font appears in a paper.",30,184,2);
  for(const l of mixed.lines)l.subsetKey=f;
  const v=[item("4. CONCLUSIONS",100),mixed];
  R.printedLabels(v,v.flatMap(s=>s.lines));
  assert.ok(!v[0].lines[0].printBold);
});
test("detached labels and grouped panel letters share just the original heading face",()=>{
  const key="AdvOT01234567",normal="AdvOTabcdef00";
  const ink=(s,k)=>Array.from(s,c=>({c,fontName:"ZZZZZ+"+k}));
  const v=[...ink("(A)",key),...ink(" Images of the ",normal),...ink("ﬁlm ",normal+"+fb"),...ink("(B,C)",key),...ink(" and (D).",normal)];
  const marks=[],body=R.subsetKey(v,marks);
  assert.equal(body,normal);
  const a=block("FIGURE 2",30,24,1,42),b=block("Images of the film",30,36,1);
  a.lines[0].subsetKey=key;
  Object.assign(b.lines[0],{subsetKey:body,subsetPanels:marks});
  b.wrapContinuation=true;
  R.printedLabels([a,b],a.lines.concat(b.lines));
  assert.ok(a.lines[0].printBold);
  assert.equal(b.leadStyle.panels,"ABC");
  const z="（A）薄膜。（B,C）显微图像。(D)其他条件。";
  const styles=runs(z,b.leadStyle);
  assert.equal(styles.filter(v=>/font-weight:700/.test(v.style)).map(v=>v.text).join(""),"ABC");
  assert.equal(styles.map(v=>v.text).join(""),z);
});

