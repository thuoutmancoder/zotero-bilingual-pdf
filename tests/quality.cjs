const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
function load() {
  const prefs=new Map();
  const context = vm.createContext({TextEncoder, URL,
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})},
    Zotero:{Prefs:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v)},Promise:{delay}}});
  for (const name of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","text","reading","layout","document-ai","flow","links","composition","scheduler","integrity","translation","native"])
    vm.runInContext(fs.readFileSync(path.resolve(__dirname,"../src",name+".js"),"utf8"),context);
  return context;
}
const {PDFLayout:L,FulltextReading:R,FulltextFlow:F,FulltextLinks:H,FulltextText:T,FulltextComposition:C}=load();
const line=(text,x,y,w=220)=>({text,size:10,rect:[x,y,x+w,y+9],bold:false,italic:false,
  paragraphEnd:false,equation:false,glyphBoxes:[[text[0],x,y,x+4,y+9]]});
const no=new Set();
test("publisher cover stamps, institutional details and mastheads do not enter translation batches",()=>{
  const stamp=line("This content was downloaded from IP address 192.0.2.4 on Monday",80,755);
  const title={...line("Properties of porous materials at room temperature",30,134,420),size:17};
  const rows=[line("Journal of Applied Research",30,35),line("Society",30,47),
    line("OPEN ACCESS",30,102),title,line("To cite this article: A. Example, 2024, J. Sci.",30,192),
    line("View the article online for updates.",30,215),stamp];
  L.markPublicationIdentifiers(rows,800);
  assert.ok(rows.every(l=>l===title ? !l.identifier : l.identifier));
  const logo=[{...line("MATERIALS",465,65,88),size:16},line("RESEARCH",464,79,87),
    line("Materials Research 21 (2004) 112–119",215,101,171)];
  L.markPublicationIdentifiers(logo,800);
  assert.ok(logo.every(l=>l.identifier));
  const ordinary=[line("MATERIALS",35,67),line("RESEARCH",33,79)];
  L.markPublicationIdentifiers(ordinary,800);
  assert.ok(!ordinary.some(l=>l.identifier));
});
test("a right-aligned or centered licence URL completes the notice in its own column",()=>{
  for (const [tail,x]of [
    ["license (https://creativecommons.org/licenses/by-nc/4.0/).",243],
    ["licence (http://creativecommons.org/licenses/by/3.0/).",149],
    ["License https://creativecommons.org/licenses/by-sa/4.0/",244]
  ]) {
    const rows=[line("© 2025 The Author(s). Published by Example Press. Open access under CC BY",55,638,370),
      line(tail,x,650,181),line("Data from six independent trials were compared.",55,664,340)];
    L.markPublicationIdentifiers(rows,800);
    assert.ok(rows[0].identifier && rows[1].identifier,tail);
    assert.ok(!rows[2].identifier);
    const prose=L.groupsForPage(rows,500,800,new Set()).map(b=>b.text).join(" ");
    assert.ok(!/creativecommons/.test(prose));
    assert.ok(prose.includes("six independent trials"));
  }
});
test("an isolated licence link cannot take an intervening measurement out of translation",()=>{
  for(const x of [55,149,244]){
    const phrase="At 350 K, the measured value was 9.3 GHz.";
    const rows=[line("© 2025 The Author(s). Published by Example Press. Open access under CC BY",55,626,370),
      line(phrase,55,638,370),
      line("license (https://creativecommons.org/licenses/by/4.0/).",x,650,181),
      line("A second sample was prepared.",55,664,340)];
    L.markPublicationIdentifiers(rows,800);
    assert.ok(!rows[1].identifier && !rows[3].identifier,"non-legal text at "+x);
    assert.ok(rows[2].identifier,"licence label and URL at "+x);
    const translated=L.groupsForPage(rows,500,800,new Set()).map(b=>b.text).join(" ");
    assert.ok(translated.includes("the measured value") && translated.includes("second sample"));
    assert.ok(!translated.includes("creativecommons.org"));
  }
});
test("a three-line notice retains only the legal continuation, even across a short inserted sentence",()=>{
  const head="© 2025 The Author(s). Published by Example Press. This is an open access article";
  for(const extra of ["","The sample reached 350 K.","Samples reached 350 K. CC BY-NC-ND"]){
    const rows=[line(head,55,616,370)];
    if(extra)rows.push(line(extra,55,628,370));
    const y=extra?640:628;
    rows.push(line("distributed under the terms of the CC BY-NC-ND",55,y,370),
      line("licence (http://creativecommons.org/licenses/by-nc-nd/4.0/).",244,y+12,181));
    L.markPublicationIdentifiers(rows,800);
    if(extra)assert.ok(!rows[1].identifier,extra);
    assert.ok(rows.at(-1).identifier && rows.at(-2).identifier);
    if(!extra)assert.ok(rows[0].identifier);
  }
});
test("mentioning attribution in a sentence does not suppress a reported result",()=>{
  const mixed="The spectra at 350 K are available under Creative Commons Attribution";
  for(const endpoint of [null,55,149,244]){
    const rows=[line(mixed,55,620,370)];
    if(endpoint)rows.push(line("license (https://creativecommons.org/licenses/by/4.0/).",endpoint,632,181));
    L.markPublicationIdentifiers(rows,800);
    assert.ok(!rows[0].identifier);
    const words=L.groupsForPage(rows,500,800,new Set()).map(b=>b.text).join(" ");
    assert.ok(words.includes("spectra at 350 K"),words);
  }
  const label=[line("This work is licensed under a Creative Commons Attribution 4.0 International License.",55,650,370)];
  L.markPublicationIdentifiers(label,800);
  assert.ok(label[0].identifier);
});
test("a licence address cannot turn a measurement into a publication notice",()=>{
  const url="https://creativecommons.org/licenses/by/4.0/";
  for(const [text,probe] of [
    ["A Creative Commons Attribution license was not required to analyse the 400 K line.","400 K"],
    ["The 350 K spectra are available under licence ("+url+").","350 K"],
    ["license ("+url+"). The peak shifted to 9.3 GHz.","9.3 GHz"],
    ["Published results at 25 °C include the raw data ("+url+").","25 °C"]
  ]){
    for(const x of [55,149,244]){
      const rows=[line("© 2025 The Author(s). Published by Example Press. Open access under CC BY",55,620,370),
        line(text,x,632,181),line("Another sample was prepared.",55,646,325)];
      L.markPublicationIdentifiers(rows,800);
      assert.ok(!rows[1].identifier && !rows[2].identifier,text);
      const body=L.groupsForPage(rows,500,800,new Set()).map(b=>b.text).join(" ");
      assert.ok(body.includes(probe) && body.includes("Another sample"),body);
    }
  }
});
test("nearby legal terms, nonmatching margins and sentences do not extend publisher notices",()=>{
  const url="https://creativecommons.org/licenses/by/4.0/";
  for(const [s,x,y]of [
    ["The license ("+url+") covers the dataset only.",243,650],
    ["license ("+url+"). A new phase was observed.",243,650],
    ["license (https://example.org/terms/4.0/).",243,650],
    ["license ("+url+").",285,650],
    ["license ("+url+").",243,687],
    ["license ("+url+").",243,640],
    ["The measured reduction reached 80% in the second run.",243,650]
  ]){
    const rows=[line("© 2025 The Author(s). Published by Example Press. Open access under CC BY",55,638,370),
      line(s,x,y,181)];
    L.markPublicationIdentifiers(rows,800);
    assert.ok(!rows[1].identifier,s);
  }
});
test("a licence at the right of a split caption stays with the caption",()=>{
  const rows=[line("Figure 5. Reprinted under a Creative Commons Attribution",55,518,370),
    line("license (https://creativecommons.org/licenses/by/4.0/).",244,530,181)];
  L.markPublicationIdentifiers(rows,800);
  assert.ok(!rows.some(l=>l.identifier));
});
test("a publisher license split in the middle of its URL stops before body text",()=>{
  const rows=[line("This material is available under a Creative Commons Attribution License, https://creativecommons.org/licenses/",55,220),
    line("by/4.0/), which permits distribution provided the original work is properly cited. [DOI: 10.1234/",55,230),
    line("The samples were processed immediately.",55,241),
    line("Manuscript submitted May 23, 2018; revised manuscript received June 22, 2018. Published July 3, 2018.",55,257),
    line("Received April 10, 2001; revised May 1, 2001",55,270)];
  L.markPublicationIdentifiers(rows,800);
  assert.deepEqual(rows.map(l=>!!l.identifier),[true,true,false,true,true]);
});
test("a colon before a centered multiline subtitle stays in one translated title",()=>{
  const a={...line("Fabrication of transparent ceramic coatings:",82,122,435),size:16,paragraphEnd:true};
  const b={...line("Effect of composition on optical properties",99,141,402),size:16,paragraphEnd:true};
  L.markPublicationIdentifiers([a,b],800);
  assert.equal(b.titlePredecessor,a);
  assert.equal(L.groupsForPage([a,b],600,800,new Set()).length,1);
  const by={...line("John Brown and Maria Liu",132,142,250),size:11};
  L.markPublicationIdentifiers([a,by],800);
  assert.ok(!by.titlePredecessor);
});
test("the byline between a display title and a submission history stays selectable, including split accents",()=>{
  const make=(by="Selin Test and Ali Gu\u0308 nen")=>[
    {...line("Experiments on rare alloys",100,67,400),size:20},
    line(by,237,85,126),
    line("(Submitted May 11, 2019; revised June 24, 2019; Accepted July 2, 2019)",115,108,370),
    line("Our samples were tested as received.",92,136,412)];
  const a=make();L.markPublicationIdentifiers(a,800);
  assert.ok(a[1].identifier && a[2].identifier);
  assert.ok(!a[0].identifier && !a[3].identifier);
  const b=make("Materials and Methods");L.markPublicationIdentifiers(b,800);
  assert.ok(!b[1].identifier);
});
test("a split journal date in the history column does not swallow a nearby keyword or body",()=>{
  const a=["Received 19 March 2012","Received in revised form","2 May 2012","Accepted 3 May 2012","Keywords:"]
    .map((t,i)=>({...line(t,32,199+10*i,93),size:8,paragraphEnd:true}));
  L.markPublicationIdentifiers(a,800);
  assert.ok(a.slice(0,4).every(l=>l.identifier));
  assert.ok(!a[4].identifier);
});
test("a wrapped numbered subtitle is a unit but a line opening with a measured decimal is prose",()=>{
  const ai={role:"paragraph_title",rect:[29,70,277,95],score:.88};
  const a=[{...line("2.3. Temperature and elasticity coefficient",30,70,240),ai},
    {...line("measurements",30,82,63),paragraphEnd:true,ai},
    line("We measured the degree of partitioning with k =",30,104,241),
    line("2.42. In contrast, the second group approached",30,116,240),
    line("equilibrium.",30,128,68)];
  const b=L.groupsForPage(a,600,800,no);
  assert.deepEqual(Array.from(b,x=>x.lines.length),[2,3]);
  assert.match(b[1].text,/k =\s*2\.42\. In/);
});
test("a range ending in a decimal does not create a numbered section inside running text",()=>{
  const a=[line("The values increase from 0.29 to",30,90,241),
    line("0.75. However, the loss tangent measured",30,102,241),
    line("for each sample was small.",30,114,142)];
  assert.equal(L.groupsForPage(a,600,800,no).length,1);
});
test("a title-cased pair of phrases above an aligned preposition belongs to the paper title",()=>{
  const a=[{...line("Solidification Mechanisms and Segregation Behavior",28,33,410),size:18},
    {...line("of the Nickel Alloys at Different Contents",28,54,370),size:18},
    line("A. TEST, R. CHEN, and J. SMITH",62,94,200),
    line("© International Technical Society 2011",62,200,244)];
  L.markPublicationIdentifiers(a,800);
  assert.ok(!a[0].identifier && !a[1].identifier && a[2].identifier && a[3].identifier);
  assert.equal(L.groupsForPage(a,600,800,no)[0].lines.length,2);
});
test("two centred authors and an indexed company address stay in the native selection layer",()=>{
  const a=[{...line("Alan H. Doe, David C. Smith <sup>∗</sup>",200,170,195),size:13},
    {...line("Department of Metallurgy, Technical University, Evanston, USA",135,193,332),size:8},
    {...line("<sup>b</sup> Research Metals Corporation, Huntington, WV 25705, USA",188,204,226),size:8},
    line("Introduction",36,300,89)];
  L.markPublicationIdentifiers(a,800);
  assert.ok(a[0].identifier && a[1].identifier && a[2].identifier && !a[3].identifier);
});
test("numbered titles can end on a bold second line or run into a paragraph after the last word",()=>{
  const a=[{...line("2.1. A Method of Surface Heat",32,55,205),printBold:true},
    {...line("Treatment",32,68,51),printBold:true,paragraphEnd:true},
    line("The surface of the sample was prepared in",32,88,240),
    line("vacuum at high temperature.",32,100,156)];
  const groups=L.groupsForPage(a,600,800,no);
  assert.equal(groups[0].text,"2.1. A Method of Surface Heat Treatment");
  assert.equal(groups[0].lines.length,2);
  for(const [upper,lower,expected]of [
    ["2.3. Preparation of Coated Composite","Particles. We prepared two series.","Composite Particles."],
    ["2.5. Thermodynamic Measure-","ments. The powder was mixed first.","Measurements."]]){
    const rows=[line(upper,42,120,218),line(lower,32,132,228)];
    const [first]=L.groupsForPage(rows,600,800,no);
    assert.ok(first.text.includes(expected));
    assert.equal(first.lines.length,2);
  }
});
test("consecutive numbered conclusions retain their hanging indents and separate paragraphs",()=>{
  const a=[line("2. Coatings protected the dense samples and their",36,165,250),
    line("surfaces in salt spray tests.",52,177,221),
    {...line("3. Increasing the applied pressure and sintering",36,189,250),paragraphEnd:true},
    line("time increased hardness under both conditions.",52,201,234)];
  const b=L.groupsForPage(a,600,800,no);
  assert.deepEqual(Array.from(b,x=>x.lines.length),[2,2]);
  assert.match(b[1].text,/sintering time/);
});
test("interleaved appendix labels require a mathematical neighbour and no table cells",()=>{
  const a=[line("u = f(x)",110,100,116),
    {...line("()",521,101,24),glyphBoxes:[["(",521,101,524,110],[")",542,101,545,110]]},
    {...line("A·3",525,100,16),glyphBoxes:[["A",525,100,530,109],["·",531,100,533,109],["3",535,100,540,109]]}];
  const tags=xs=>Array.from(T.displayTags(xs,600,l=>l.tableCell),v=>v.text);
  assert.deepEqual(tags(a),["(A·3)"]);
  assert.deepEqual(tags(a.slice(1)),[]);
  a[1].tableCell=true;
  assert.deepEqual(tags(a),[]);
  assert.deepEqual(tags([a[0],line("(A·3)",60,100,22)]),[]);
});
test("overprinted square equation numbers require a separate relation and aligned digits",()=>{
  const pieces=[
    {...line("[]",520,100,13),glyphBoxes:[["[",520,100,524,109],["]",529,100,533,109]]},
    {...line("5",524,100,5),glyphBoxes:[["5",524,100,529,109]]}
  ];
  const find=a=>Array.from(T.displayTags([...pieces,...a],600,l=>l.tableCell),q=>q.text);
  const eq=line("= [ + ]",380,99,33);
  assert.deepEqual(find([eq]),["[5]"]);
  assert.deepEqual(find([line("See reference",380,99,122)]),[]);
  assert.deepEqual(find([line("=",380,124,33)]),[]);
  assert.deepEqual(find([{...eq,tableCell:true}]),[]);
  pieces[1].rect[0]-=3;
  assert.deepEqual(find([eq]),[]);
});
test("a centred second institution with a wrapped postal line ends before the abstract",()=>{
  const row=(s,y,w)=>({...line(s,300-w/2,y,w),italic:true,paragraphEnd:true});
  const sample=()=>[
    {...row("A. Rao <sup>a,*</sup>, B. Cruz <sup>b</sup>",120,408),size:16,identifier:true},
    row("<sup>a</sup> Department of Materials Science,",140,235),
    row("Central University, Preston 123456, UK",152,270),
    row("<sup>b</sup> Department of Chemistry, East University,",164,382),
    row("West College Park, Lake City 321765, Country",176,208),
    row("Received 21 February 2008",193,290),
    row("Abstract",220,65),row("The samples were made from powders.",238,320)];
  const a=sample();
  L.markPublicationIdentifiers(a,800);
  assert.ok(a.slice(0,5).every(l=>l.identifier));
  assert.ok(!a[6].identifier && !a[7].identifier);
  assert.ok(!L.groupsForPage(a,600,800,no).some(b=>b.text.includes("College Park")));
  for(const change of [
    v=>v[4].rect=[260,176,468,185],
    v=>v[4].text="The analysis was supported by grant 321765, Country.",
    v=>v[4].text="Abstract. An alloy was produced at 1200 K.",
    v=>v[4].text="Table 1. Test series, batch 123456, samples",
    v=>v[4].rect=[196,202,404,211],
    v=>v[4].size=13
  ]) {
    const b=sample();change(b);L.markPublicationIdentifiers(b,800);
    assert.ok(!b[4].identifier,b[4].text);
  }
});
test("a short copyright or keyword row cannot make the last abstract line wrap around a phantom figure",()=>{
  const sample=()=>[line("Abstract",40,200,50),
    line("The first series of composites was prepared by milling the particles.",50,222,510),
    line("Its dielectric loss increased with milling time. A comparable",40,234,520),
    line("trend was seen for the smaller sample.",40,246,265)];
  for(const foot of ["© 2019 Example Press. All rights reserved.","Keywords: Composites, loss","1. Introduction"]) {
    const a=[...sample(),line(foot,40,258,195)];
    L.markPublicationIdentifiers(a,800);
    const rows=L.groupsForPage(a,600,800,no);
    const body=rows.find(b=>b.text.startsWith("The first"));
    assert.equal(body.lines.length,3,foot);
    assert.ok(body.text.endsWith("comparable trend was seen for the smaller sample."));
    assert.ok(!body.text.includes(foot));
    assert.equal(body.firstIndent,10);
  }
  for(const extra of [
    line("The rising edge is clearly seen.",40,258,248),
    line("Image credit",352,246,140)
  ]){
    const b=L.groupsForPage([...sample(),extra],600,800,no);
    assert.equal(b.find(p=>p.text.startsWith("The first")).lines.length,2);
  }
});
test("a three-rule table keeps a whole printed row of headings out of the translated caption",()=>{
  const sample=()=>[line("Table 2",310,520,35),line("Specific energy, temperature and efficiency",310,532,246),
    line("measured after heating at different",310,544,242),line("times",310,556,36),
    {...line("Time (h) T (K) E (J) η (%)",310,574,250),paragraphEnd:true},
    ...[0,1,2].flatMap(i=>[line(String(i),313,595+i*12,8),line("298",381,595+i*12,22),
      line("51.87",436,595+i*12,30),line("94.8",512,595+i*12,26)]),
    line("The second experiment used diesel.",310,645,242),
    line("Measured values in the other column.",35,574,240)];
  const ink={rules:[[310,569,560,.4],[310,589,560,.4],[310,633,560,.4]]};
  const a=sample();R.ruledLists(a,600,ink);
  for(const regions of [undefined,[{role:"table",rect:[310,565,560,633],score:.94}],[]]){
    const blocks=L.groupsForPage(a,600,800,no,regions);
    assert.deepEqual(a.slice(0,5).map(l=>l.tableCell),[false,false,false,false,true]);
    assert.ok(a.slice(4,17).every(l=>l.tableCell));
    assert.ok(!a.at(-2).tableCell && !a.at(-1).tableCell);
    assert.ok(!blocks.some(b=>b.text.includes("Time (h)")));
    assert.ok(blocks.some(b=>b.text.includes("times")));
  }
  for(const change of [
    (v,marks)=>marks.rules.splice(1,1),
    v=>v[0].text="Table 2 shows these results.",
    (v,marks)=>marks.rules[1][0]=32,
    v=>v.splice(5,12,line("A discussion of the next result.",313,595,210))
  ]){
    const b=sample(),marks=structuredClone(ink);change(b,marks);
    R.ruledLists(b,600,marks);
    assert.ok(!b[4].ruledCell);
  }
});
test("a one-em chemistry slot is decoded only inside the matching bond and font",()=>{
  const g=(c,x,w=5,fontName="Body")=>({c,u:c,rect:[x,0,x+w,9],fontSize:10,fontName});
  const slot=g("]",5,10,"ABCDEF+ESSTIXFive");
  const join=(a=g("C",0),b=slot,d=g("O",15))=>L._test.joinedSymbols([a,b,d]);
  assert.equal(join()[1].c,"=");
  assert.equal(join()[1].u,"=");
  assert.equal(slot.c,"]");
  for(const seq of [join(g("1",0)),join(undefined,g("]",5,10)),join(undefined,{...slot,rotation:90}),
      join(undefined,{...slot,fontSize:12}),join(undefined,slot,g("O",21)),
      join({...g("C",0),lineBreakAfter:true})])assert.equal(seq[1].c,"]");
  const source="M−O, C=O and C−O−C with C=O and 2p3/2 [12]";
  const m=T.maskFormulas(source);
  assert.equal(m.input,"⟦ZFM0⟧, ⟦ZFM1⟧ and ⟦ZFM2⟧ with ⟦ZFM3⟧ and ⟦ZFM4⟧ [12]");
  assert.equal(m.finish(m.input),source);
  assert.equal(T.maskFormulas("The complex [Co(CN)6] remains [2].").input.includes("C=O"),false);
});
test("a parenthetical element continues a material code while list markers still start paragraphs",()=>{
  const group=first=>L.groupsForPage([line(first,30,42),line("Fe) was stable during repeated cycles.",30,55)],600,800,no);
  assert.equal(group("The material was prepared from MOF− 42(").length,1);
  assert.equal(group("A list of elements.").length,2);
  const m=T.maskFormulas("We compared MOF− 42( Fe) with MOF-42(Fe)@FeNi.");
  assert.equal(m.input,"We compared ⟦ZFM0⟧ with ⟦ZFM1⟧.");
  assert.equal(m.finish(m.input),"We compared MOF-42(Fe) with MOF-42(Fe)@FeNi.");
  assert.equal(T.maskFormulas("Order AB− 20(Test) instead.").input,"Order AB− 20(Test) instead.");
});
test("a funding sentence leading into another column keeps the last research center in prose",()=>{
  const sample=()=>[line("Acknowledgements",36,582),
    line("The authors received support",36,603),
    line("from a program based at the National",36,615),
    line("Research Center (GR-0123456), and the",36,627),
    line("Institute for sustainable energy.",315,56)];
  const a=sample();L.markPublicationIdentifiers(a,800);
  assert.equal(!!a[3].identifier,false);
  for(const change of [v=>v[0].text="Correspondence",v=>v[4].bold=true,
      v=>v[3].text="Research Center, Park Road 123456, and the",
      v=>v[3].text="Research Center, postal code GR-0123456, and the",
      v=>v[2].rect[2]-=60,v=>v[4].rect[0]=48]){
    const b=sample();change(b);L.markPublicationIdentifiers(b,800);
    assert.ok(b[3].identifier);
  }
});
test("bare sequential numbers outside the hanging margin start new conclusions",()=>{
  const sample=()=>[line("2 The initial sample was stable",33,110),
    line("during heating at 800 K.",42,122,204),
    line("3 Another phase appears at high pressure.",33,134)];
  const a=sample();
  assert.equal(L.groupsForPage(a,600,800,no).length,2);
  for(const change of [r=>r[2].text="3 K was the smallest difference.",
      r=>r[2].text="6 Other conditions were similar.",r=>r[1].rect[0]=33]){
    const b=sample();change(b);assert.equal(L.groupsForPage(b,600,800,no).length,1);
  }
});
test("a single full-width sentence tail at the top of the second column can finish the first column",()=>{
  const sample=()=>{
    const left=line("The work received support from a research program, and the",34,675,246);
    left.rect[3]=734;
    left.lines=[...Array(5)].map((_,j)=>line("The study was supported by the",34,675+j*12,246));
    const right=line("Institute for Research in Materials Science.",308,52,235);
    right.lines=[{...right}];
    const more=line("Appendix A. Supplemental data",308,88,145);more.lines=[{...more}];
    return [left,right,more];
  };
  const merge=blocks=>F.plan([{layout:{blocks,width:600,height:800},texts:blocks.map(b=>b.text)}]).groups;
  const out=merge(sample());
  assert.equal(out.length,2);
  assert.match(out[0].text,/and the Institute for/);
  for(const change of [v=>v[1].identifier=true,v=>v[1].lines[0].tableCell=true,v=>v[1].bold=true,
      v=>v[0].text="This is the end of the sentence.",v=>v[1].rect[2]-=60,
      v=>v[1].text="List of tables and supplementary data",v=>v[1].rect[1]=410]){
    const blocks=sample();change(blocks);
    assert.equal(merge(blocks).length,3);
  }
});
test("reaction numbers after a wrapped role belong to body text, while numbered findings keep their own lines",()=>{
  const groups=(s,t)=>{
    const rows=[line(s,41,104),line(t,41,116)];
    return L.groupsForPage(rows,600,800,no);
  };
  assert.equal(groups("The rise was unfavorable for Reactions","(2) and (3). This accounts for the stability.").length,1);
  assert.equal(groups("Rates were computed using equation","(4) for each heating cycle.").length,1);
  assert.equal(groups("We studied two chemical reactions.","(2) The second observation was independent.").length,2);
  assert.equal(groups("The other processes involved","(2) and (3).").length,2);
});
test("an award name crossing a page is translated together and can fit in the first box",()=>{
  const page=(text,x,y)=>{
    const block={...line(text,x,y,245),rect:[x,y,x+245,y+22],
      lines:[line("body text",x,y,245),line(text,x,y+12,245)]};
    return {texts:[text],layout:{width:600,height:800,blocks:[block]}};
  };
  const left="The study was supported by the Local Fund (grant A1234), the National";
  const right="Science and Engineering Program (grant #: B5678).";
  const plan=tail=>F.plan([page(left,310,718),page(tail,44,58)]).groups;
  const groups=plan(right);
  assert.equal(groups.length,1);
  assert.match(groups[0].text,/National Science/);
  assert.equal(plan("Science and Engineering Program Overview.").length,2);
  assert.equal(plan("References").length,2);
  const head="本研究获得地方基金（A1234）、",tail="国家科学与工程计划（B5678）的支持。";
  assert.deepEqual([...F.distribute(groups[0],head+tail,()=>true)],[head+tail,""]);
  assert.deepEqual([...F.distribute(groups[0],head+tail,(_,s)=>s.length<25)],[head,tail]);
});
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
test("a publisher licence in the margin keeps both its lines and its links",()=>{
  const a=["Original content from this","work may be used under","the terms of the Creative",
    "Commons Attribution 4.0","licence.","Further attribution to the","paper and DOI.","Measured results"]
    .map((s,i)=>({...line(s,42,273+i*9,88),size:7,paragraphEnd:i===4}));
  L.markPublicationIdentifiers(a,820);
  assert.ok(a.slice(0,7).every(l=>l.identifier) && !a[7].identifier);
  const b=[line("Original content from this",42,110),line("study was supplied to an archive.",42,123)];
  L.markPublicationIdentifiers(b,820);
  assert.ok(!b.some(l=>l.identifier));
});
test("an unrelated column cannot turn a table caption above a printed rule into a data cell",()=>{
  const a=[line("Table 2",40,74,34),line("Typical applications of composites",40,86,165),
    line("Transformers",40,103,93),line("Inductive coils",47,114,95),
    line("Magnetic contacts",40,125,104),line("Methods and tests",318,86,176)];
  R.ruledLists(a,600,{rules:[[40,100,280,.4],[40,144,280,.4]]});
  const b=L.groupsForPage(a,600,800,no);
  assert.ok(b.some(v=>v.text==="Table 2 Typical applications of composites"));
  assert.ok(a.slice(2,5).every(l=>l.tableCell));
});
test("a crystal phase separator before a wrapped solid solution is not a discretionary hyphen",()=>{
  const a=[{...line("Exchange coupling between BCC-Fe(Co) and FCC-",42,51),dehyphenate:true},
    line("Co(Fe).",42,63,54)];
  assert.match(L.groupsForPage(a,600,800,no)[0].text,/FCC-Co\(Fe\)/);
  assert.equal(!!T.chemicalDash("the FCC-","Do(No)."),false);
});
test("angstrom tolerances and a compound force unit remain single protected quantities",()=>{
  const m=T.maskFormulas("The reference is 5.431 ± 0.0001 Å at a threshold of 0.05 eV/Å.");
  assert.equal(m.input,"The reference is ⟦ZFM0⟧ at a threshold of ⟦ZFM1⟧.");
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
test("printed table keys keep aligned notes and a wrapped continuation out of the body",()=>{
  const rows=()=>[
    line("Table 2 Properties of the blends<sup>a</sup>",40,60,196),
    ...[86,99,112].flatMap((y,i)=>[
      line(["Reference (b)**","Control*","Blend<sup>†</sup>"][i],40,y,68),
      line("1.32",158,y,27),line("0.42",255,y,25)]),
    line("<sup>a</sup> Measured after cooling to the specified",40,136,238),
    line("temperature.",40,148,65),
    line("(b) Determined by the earlier method.",40,160,205),
    line("* The control was annealed in air.",40,172,171),
    line("** A second preparation was measured.",40,184,187),
    line("<sup>†</sup> The sample was polished.",44,196,153),
    line("The following paragraph remains translatable.",40,222,224)
  ];
  const a=rows();
  for(const regions of [undefined,[]]){
    const blocks=L.groupsForPage(a,600,800,no,regions);
    assert.ok(a.slice(1,16).every(l=>l.tableCell));
    assert.ok(blocks.some(b=>b.text.includes("Properties of the blends")));
    assert.ok(blocks.some(b=>b.text.includes("following paragraph")));
  }
  for(const mutate of [
    a=>a[0].text="Section 2 Properties of the blends<sup>a</sup>",
    a=>a[0].text="Table 2 Properties of the blends",
    a=>a[0].text="Table 2 shows the blends<sup>a</sup>.",
    a=>a[10].text="<sup>z</sup> An unrelated item from a list.",
    a=>{a[10].rect=[330,136,550,145];a[11].rect=[330,148,395,157];},
    a=>{a[10].rect=[40,220,245,229];a[11].rect=[40,232,105,241];},
    a=>a.splice(1,6)
  ]){
    const b=rows(),first=b[10],wrap=b[11];
    mutate(b);
    L.groupsForPage(b,600,800,no);
    assert.ok(!first.tableCell && !wrap.tableCell,String(mutate));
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
    ["OnemtmiguAAAA","ogonek","α"],["OnemtmiguAAAA","dotlessi","δ"],
    ["OnemtmiguAAAA","DC2","θ"],["OnemtmiguAAAA","CAN","ξ"],["OnemtmiguAAAA","NUL","Γ"],
    ["OnemtmiguAAAA","Gamma1","Γ"],["OnemtmiguAAAA","phi1","φ"],
    ["MATHG-1A","H9258","θ"],["MATHG-1A","H9252","β"],["MATHG-1A","H9266","π"],
    ["AdvPSSym","C210","®"],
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
test("MathTime lambda and the micro prefix take precedence only in the correct family",()=>{
  assert.equal(L._test.decodeGlyphName("/NAK","OPJENO+OnemtmiguAAAA"),"λ");
  for(const [name,c,out] of [["AdvPSMP11","l","μ"],["AdvPSMP12","h","θ"],["OnemtmiguAAAA","ı","δ"],
      ["OnemtmiguAAAA","˛","α"]]){
    assert.equal(L._test.legacyGlyph({c,fontName:"ABCDEF+"+name}).c,out);
    assert.equal(L._test.legacyGlyph({c,fontName:"Ordinary"}).c,c);
  }
  const mask=T.maskFormulas("Both the γ-and γ′-phases are found.");
  assert.match(mask.input,/ and /);
});
test("phase names and prose around indexed compounds stay outside opaque formula markers",()=>{
  for(const term of ["γ′-strengthened","γ-matrix","γ′-solvus","α-phase-field","β′-precipitates"]){
    const [symbol]=term.split("-");
    const v=T.maskFormulas("The "+term+" was examined.");
    assert.equal(v.input,"The ⟦ZFM0⟧"+term.slice(symbol.length)+" was examined.");
    assert.equal(v.finish("观察⟦ZFM0⟧相。"),"观察"+symbol+"相。");
  }
  assert.match(T.maskFormulas("The γmatrix was examined.").input,/⟦ZFM0⟧ matrix/);
  assert.match(T.maskFormulas("A SiO<sub>2</sub>rich film forms.").input,/⟦ZFM0⟧ rich/);
  assert.match(T.maskFormulas("We synthesizedFe<sub>60</sub>Co<sub>40</sub> alloys.").input,/synthesized ⟦ZFM0⟧/);
  assert.match(T.maskFormulas("Then K<sub>1</sub>forms a bond.").input,/⟦ZFM0⟧ forms/);
  assert.match(T.maskFormulas("Hence m<sub>nom</sub> = about 2.").input,/ about /);
  assert.match(T.maskFormulas("If μ<sub>r</sub> (dynamic) ≈ μ<sub>r</sub> (static).").input,/dynamic/);
  const term=T.maskFormulas("Given β<sub>sample</sub> and A<sub>matrix</sub>.");
  assert.doesNotMatch(term.input,/sample|matrix/);
});
test("a raised prime on the next geometric run never leaves the imaginary component behind",()=>{
  const a={...line("imaginary part (μ<sub>r</sub>",32,123,86),equation:true,paragraphEnd:true};
  const b=line("″ ) as defined below:",118,120,140);
  b.rect[3]=132;
  const sample=[a,b];R.joinStacks(sample,no,no);
  assert.equal(sample.length,1);
  assert.equal(sample[0].text,"imaginary part (μ<sub>r</sub>″) as defined below:");
  assert.ok(!sample[0].equation && sample[0].glyphBoxes.length===2);
  for(const v of [[a,{...b,rect:[140,120,200,132]}],[a,{...b,tableCell:true}],[a,{...b,identifier:true}]]){
    R.joinStacks(v,no,no);assert.equal(v.length,2);
  }
  const s="μ<sub>r</sub><sup>’</sup> = ε<sub>r</sub> ’’; μ′’";
  assert.equal(T.componentPrimes(s),"μ<sub>r</sub>′ = ε<sub>r</sub>″; μ″");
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
test("a hanging byline and equal-contribution footnote stay with their email block",()=>{
  const make=()=>[line("E-mail addresses: j@example.org (J. Wu), k@example.org",48,685),
    line("(K. Li).",30,698,42),line("<sup>1</sup> These authors contribute equally to this work.",37,710),
    line("These authors studied the effects of temperature.",37,722)];
  const rows=make();
  L.markPublicationIdentifiers(rows,800);
  assert.ok(rows.slice(0,3).every(r=>r.identifier));
  assert.ok(!rows[3].identifier);
  for(const change of [
    a=>a[1].rect=[350,698,392,707],a=>a[1].rect=[30,721,72,730],
    a=>a[1].tableCell=true,a=>a[0].text="The measured concentrations are shown below.",
    a=>a[1].text="(Fig. 3)."]){
    const a=make();
    change(a);
    L.markPublicationIdentifiers(a,800);
    assert.ok(!a[1].identifier && !a[2].identifier);
  }
});
test("journal contact notes include split fax numbers and short byline footnotes only in their column",()=>{
  const make=()=>[line("∗ Corresponding author. Tel.: +1-212-555-0100;",46,672),
    line("fax: +1-212-555-0101.",34,684),line("E-mail address: xyz@example.org",46,696),
    line("(S.E. Xu).",34,708),line("<sup>1</sup> Equal contribution.",38,720)];
  const rows=make();
  L.markPublicationIdentifiers(rows,800);
  assert.ok(rows.every(q=>q.identifier));
  const alt=make();
  alt[1].text="Fax: an earlier method was described below.";
  alt[4].text="Equal contributions to magnetic loss were measured.";
  L.markPublicationIdentifiers(alt,800);
  assert.ok(alt[3].identifier && !alt[1].identifier && !alt[4].identifier);
  const detached=make();
  detached[1].rect=[340,684,520,693];
  detached[3].size=14;
  L.markPublicationIdentifiers(detached,800);
  assert.ok(!detached[1].identifier && !detached[3].identifier && !detached[4].identifier);
});
test("a contact footer retains the telephone prefix even when the number wraps before the email",()=>{
  const make=()=>[line("* To whom correspondence should be addressed. Phone: +1-20-",48,690),
    line("5550123. Fax: +1-20-5550124 E-mail: j@example.org",38,702),
    line("The materials were characterised under dry air.",38,714)];
  const rows=make();
  L.markPublicationIdentifiers(rows,800);
  assert.ok(rows[0].identifier && rows[1].identifier && !rows[2].identifier);
  for(const change of [
    a=>a[0].text="To whom correspondence should be addressed is unclear.",
    a=>a[0].text="* To whom correspondence should be addressed. Phone: not provided.",
    a=>a[0].text="The cutoff frequency in this band is 2-",
    a=>a[1].text="5550123. Fax: +1-20-5550124",a=>a[1].rect=[335,702,555,711],
    a=>a[0].rect=[48,350,260,359],a=>a[0].size=14,a=>a[0].tableCell=true,
    a=>a[0].rotation=90,a=>a[0].equation=true,a=>a.unshift(line("Figure 3. Descriptions",48,678))]){
    const a=make(),first=a[0];
    change(a);
    L.markPublicationIdentifiers(a,800);
    assert.ok(!first.identifier);
  }
});
test("a starred society membership can precede an email in either PDF drawing order",()=>{
  const make=()=>[line("*Physical Society Member.",38,710),line("<sup>a</sup>E-mail: a@example.org",38,722)];
  for(const rows of [make(),make().reverse()]){
    L.markPublicationIdentifiers(rows,800);
    assert.ok(rows.every(l=>l.identifier));
  }
  for(const change of [
    a=>a[0].text="Physical Society Member.",a=>a[0].text="*Physical Society Member. A sample was selected.",
    a=>a[0].rect=[38,666,260,675],a=>a[0].rect=[38,734,260,743],a=>a[0].size=13,
    a=>a[1].text="See Appendix 1.",a=>a[1].rect=[360,722,580,731],a=>a[1].tableCell=true]){
    const rows=make();
    change(rows);
    L.markPublicationIdentifiers(rows,800);
    assert.ok(!rows[0].identifier);
  }
});
test("a footer with job titles needs named authors, affiliation and email in one column",()=>{
  const make=()=>[line("A. WU and B. LI, Research Assistants, and J.F.",48,618),
    line("DOE, Head of the Chair of Applied Science, are",38,630),
    line("with the Institute of Physics, Department of",38,642),
    line("Materials Science, University of Example, 12345",38,654),
    line("Example, USA. Contact e-mail: j@example.org",38,666),
    line("Abstract. The samples were characterised under dry air.",38,678)];
  const a=make();
  L.markPublicationIdentifiers(a,800);
  assert.ok(a.slice(0,5).every(l=>l.identifier) && !a[5].identifier);
  for(const change of [
    a=>a[0].text="The samples, Research Assistants, and J.F.",
    a=>a[1].text="DOE, Head of the Chair of Applied Science, worked",
    a=>a[2].rect=[340,642,560,651],a=>a[3].size=13,
    a=>a[2].tableCell=true,a=>a[2].equation=true,a=>a[0].rotation=90,
    a=>a[1].text="Table 1. Other samples are",a=>a[4].text="Example, USA. 12345",
    a=>{a[2].text="with the group";a[3].text="doing further research in an office."}]){
    const rows=make();
    change(rows);
    L.markPublicationIdentifiers(rows,800);
    assert.ok(!rows[0].identifier && !rows[1].identifier);
  }
});
test("a spacing cedilla in a reference reuses the typeface and the original letter positions",()=>{
  const replay=load().FulltextNative._test.retainedGlyphs;
  const input=[..."[7]E.Çelik,B.Aktas¸,T."].map((txt,x)=>({txt,x,family:"Roman",code:"c"+x}));
  const result=replay({text:"[7] E. C\u0327elik, B. Akta\u0327s, T.",size:8},input);
  assert.equal(result.map(g=>g.as||g.txt).join("").normalize("NFC"),"[7]E.Çelik,B.Aktaş,T.");
  for(const [i,g] of result.entries()){
    for(const field of ["family","code","x","txt"])assert.equal(g[field],input[i][field]);
    assert.equal(input[i].as,undefined);
  }
  for(const name of ["Aktas","Aktaś","Aktaşt"])
    assert.ok(!replay({text:"[7] E. Çelik, B. "+name+", T.",size:8},input));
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
  Object.assign(star,{txt:"*",as:"*",code:"02"});
  assert.equal(replay(row,records)[6].as,"*");
  star.code="2a";
  assert.equal(replay(row,records),undefined);
  star.code="02";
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
test("a centered figure tail can consist of an entire word, a broken suffix or a measured duration",()=>{
  for(const [a,b,expected]of [["after oxida-","tion at 950 °C.","oxidation at"],
    ["samples held for","300 hr.","held for 300 hr."],["representative","micrographs.","representative micrographs."],
    ["(a) area A and","(b) area B.","and (b) area B."],["the hot","material after heat treatment.","hot material"]]){
    const first={...line("Fig. 3. Microstructure of "+a,70,190,296),paragraphEnd:true};
    const last={...line(b,180,202,76),paragraphEnd:true};
    const z=L.groupsForPage([first,last],530,768,new Set());
    assert.equal(z.length,1);
    assert.ok(z[0].text.includes(expected));
  }
});
test("author-year references resume at the top of the next column and next page",()=>{
  const head=line("References",33,231);
  const entries=(x,y)=>[line("Taylor, J., Huang, S., 2012. Materials exposed",x,y),
    line("to oxidation over long times. Journal 2, 1–6.",x+14,y+12,205),
    line("Wang, F., 2017. A review of alloys",x,y+24),
    line("for high temperatures. Journal 3, 1–21.",x+14,y+36,206)];
  const refs=[...entries(33,252),...entries(321,48)];
  const prose=[line("Discussion of the 2017 data.",33,175),line("Acknowledgements",321,106)];
  const r=L.referenceLines([head,...refs,...prose],600,800);
  assert.ok(refs.every(l=>r.kept.has(l)));
  assert.ok(!prose.some(l=>r.kept.has(l)));
  assert.equal(r.continuation.format,"author-year");
  const more=[...entries(33,55),...entries(310,55)];
  assert.equal(L.referenceLines(more,600,800,r.continuation).kept.size,8);
  assert.equal(L.referenceLines(more,600,800).kept.size,0);
  assert.equal(L.referenceLines([line("Results from 2012.",33,67),line("These authors found additional effects.",47,79)],600,800,r.continuation).kept.size,0);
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
test("merged loss ratios remove only the aligned rules matching both printed prime counts",()=>{
  const stack=(x,c)=>[[c,x,200,x+4,206],["′",x+4,199,x+5,203],["′",x+5,199,x+6,203],
    [c,x+.5,209,x+4.5,215],["′",x+4.5,208,x+5.5,212]];
  const make=()=>({...line("Values (tan δ<sub>M</sub> = μ″/μ′) and (tan δ<sub>E</sub> = ε″/ε′).",30,199,210),
    rect:[30,199,240,216],inlineStack:true,glyphBoxes:[...stack(70,"μ"),...stack(164,"ε")]});
  const ink={marks:[["frac",70,207,76,207.3],["bar",70,206,177,206.4]],rules:[[164,207.1,170,.3]]};
  const a=make();
  for(let i=0;i<2;i++)R.inlineFractions([a],ink,true);
  assert.deepEqual(Array.from(a.ruleRects,r=>r[0]),[70,164]);
  assert.equal(a.text,make().text);
  for(const changes of [{inlineStack:false},{tableCell:true},{identifier:true},{equation:true},
      {text:"Values (μ″/μ″) or (ε″/ε′″)."}, {text:"Values (vμ″/μ′) or (ε″/ε′n)."},
      {text:"Values (μ″ / μ) and (1/2)."}, {glyphBoxes:stack(75,"μ")}]) {
    const b={...make(),...changes};
    R.inlineFractions([b],ink,true);
    assert.ok(!b.ruleRects);
  }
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
test("a measurement closes a short hanging list item across a page, not a new heading",()=>{
  const page=blocks=>({texts:blocks.map(b=>b.text),layout:{width:600,height:800,blocks}});
  const make=(text,x,y,rest=x,count=2)=>({
    ...line(text,x,y,240),rect:[x,y,x+240,y+12*count-3],
    lines:Array.from({length:count},(_,i)=>line(i?"sample detail":text,i?rest:x,y+i*12,240-(i?rest-x:0)))
  });
  const build=(change=()=>{})=>{
    const blocks=[
      make("Results for the second series show the same response when compared under ordinary test conditions.",312,640),
      make("4. The samples showed a substantial change in the observed slope at",312,721,328),
      make("Figure 7. Measurement geometry for the samples.",36,315),
      make("630 °C. Further tests gave a different result.",52,65),
      make("5. A similar trend is seen for the other concentrations under the reference conditions.",36,89,52,3)
    ];
    change(...blocks);
    return F.plan([page(blocks.slice(0,3)),page(blocks.slice(3))]);
  };
  const flow=build(),group=flow.groups[1];
  assert.equal(group.parts.length,2);
  assert.match(group.text,/slope at 630 °C\./);
  assert.equal(flow.groups[2].text,"Figure 7. Measurement geometry for the samples.");
  assert.deepEqual(Array.from(F.distribute(group,"4. 样品在630 °C时出现显著变化。进一步测试得出了不同结果。",()=>1)),
    ["4. 样品在630 °C时出现显著变化。","进一步测试得出了不同结果。"]);
  for(const change of [
    (_,a)=>a.text+=".",
    (_,a)=>a.bold=true,
    (_,a)=>a.ai={role:"paragraph_title",score:.92},
    (_,a)=>a.lines[1].rect[2]-=65,
    (_,a,cap,b)=>b.lines[1].rect[0]=36,
    (_,a,cap,b)=>b.text="1.3 Processing of other samples.",
    (_,a,cap,b,c)=>c.text=c.text.replace("5.","6."),
    (_,a,cap,b,c)=>c.lines[1].rect[0]=36,
    (_,a,cap,b,c)=>c.tableCell=true
  ])assert.ok(!build(change).seams.some(s=>s.kind==="page"),String(change));
});
test("a decimal magnetic moment with a reciprocal mass unit continues the physical paragraph",()=>{
  for(const unit of ["Am2/kg","A·m²/kg","Am² kg⁻¹","A m2 kg−1"]){
    const s="187.32 "+unit+" after cooling.";
    assert.ok(R.startsMeasurement(s),s);
    const input=[line("The magnetization at saturation reached",36,100),line(s,36,112)];
    const result=L.groupsForPage(input,600,800,no);
    assert.equal(result.length,1,s);
    assert.ok(result[0].text.endsWith(s));
  }
  for(const s of ["3.2 Amorphous alloys","3.2 Am","3.2 Am2","3.2 Am2/kgX"])assert.ok(!R.startsMeasurement(s),s);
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
test("a short tail of a ranked series belongs with its introductory prose",()=>{
  const a=line("These metals follow the order W ≥ Cr >",10,80);
  const b={...line("Ru ≥ Mo > Co.",10,92,65),equation:true};
  const check=(head,tail,numbers=[])=>{
    const copy={...tail};R.resolveProse([head,copy],no,no,numbers);return copy;
  };
  assert.equal(check(a,b).equation,false);
  assert.equal(check(a,b).proseTail,true);
  assert.equal(check(a,b,[line("(8)",235,92,15)]).equation,true);
  assert.equal(check(a,{...b,text:"Ru ≥ temperature."}).equation,true);
  assert.equal(check(a,{...b,rect:[290,92,355,101]}).equation,true);
  assert.equal(check({...a,text:"Other properties include"},b).equation,true);
  const source=a.text+" "+b.text,mask=T.maskFormulas(source);
  assert.equal(mask.input,"These metals follow the order ⟦ZFM0⟧.");
  assert.equal(mask.finish(mask.input),source);
  assert.equal(T.maskFormulas("Q ≥ Cr > Mo.").input,"Q ≥ Cr > Mo.");
});
test("two neighbouring barred indices in a four-index plane cannot become separate placeholders",()=>{
  const chars=s=>Array.from(s,(c,i)=>({c,baselineY:10,size:10,rect:[i*5,2,i*5+5,12],fontName:"Body"}));
  for(const mark of ["\u0304","\u0305"]){
    const s="{21"+mark+" 1"+mark+"0}",sample=chars(s);
    const body=L._test.lineText(sample).text;
    assert.equal(body,s.replace(" ",""));
    const mask=T.maskFormulas("the "+body+" planes");
    assert.equal(mask.input,"the {⟦ZFM0⟧} planes");
    assert.equal(mask.finish(mask.input),"the "+body+" planes");
  }
  assert.equal(L._test.lineText(chars("[1 1 2 0]")).text,"[1 1 2 0]");
  assert.equal(L._test.lineText(chars("(r̅ r̅)")).text,"(r̅ r̅)");
});
test("scripts and overbars, hydrides and silicon bonds stay attached without masking words",()=>{
  for(const s of ["r\u0305<sup>3</sup> ∝ t","r\u0305<sup>3</sup>","N−H","Si−N−Si","C=C","C−H","ϕ15 × 3.5 mm"]){
    const mask=T.maskFormulas("The value "+s+" is fixed.");
    assert.equal(mask.input,"The value ⟦ZFM0⟧ is fixed.",s);
    assert.equal(mask.finish(mask.input),"The value "+s+" is fixed.");
  }
  assert.equal(T.maskFormulas("Si-rich, N-free and H-induced.").input,"Si-rich, N-free and H-induced.");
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
test("a crystal direction enclosed by brackets drawn later is reassembled only where the glyphs align",()=>{
  const sample=()=>{
    const digits=line("The 001",20,70,38),trail=line("⟨⟩ direction",40,70,80);
    digits.glyphBoxes.push(...[..."001"].map((v,i)=>[v,42+i*5,70,47+i*5,79]));
    trail.glyphBoxes=[["⟨",39,70,42,79],["⟩",57,70,60,79],["d",64,70,69,79]];
    return [digits,trail];
  };
  const rows=sample();
  R.joinStacks(rows,no,no);
  assert.equal(rows.length,1);
  assert.equal(rows[0].text,"The ⟨001⟩ direction");
  assert.equal(rows[0].glyphBoxes.map(g=>g[0]).join(""),"T⟨001⟩d");
  for(const move of [r=>r[1].glyphBoxes[1][1]+=8,r=>r[0].glyphBoxes[1][4]-=4,
      r=>r[1].rect[3]+=5,r=>r[0].text="The 002",r=>r[0].text="The 01"]){
    const pair=sample();move(pair);R.joinStacks(pair,no,no);
    assert.equal(pair.length,2);
  }
  const cells=sample();
  R.joinStacks(cells,new Set([cells[0]]),no);
  assert.equal(cells.length,2);
});
test("contents entries leave the original dot leaders and page numbers outside the translation region",()=>{
  const entries=["Introduction","Data analysis","Conclusions"].map((v,i)=>{
    const t=v+" . . . . . . . . . . "+(25+i);
    const l=line(t,42,110+12*i,264);
    l.glyphBoxes=[...t.replace(/\s/g,"")].map((c,k)=>[c,42+k*4,l.rect[1],46+k*4,l.rect[3]]);
    return l;
  });
  const out=R.contentsRows(entries,no);
  assert.equal(out.length,6);
  for(const [i,l] of entries.entries()){
    const a=out[2*i],b=out[2*i+1];
    assert.ok(a.contentsEntry && a.noExpand && !a.identifier);
    assert.ok(b.contentsLeader && b.identifier);
    assert.equal(a.text+" "+b.text,l.text);
    assert.equal(a.rect[2],b.rect[0]);
    assert.deepEqual([...a.glyphBoxes,...b.glyphBoxes],l.glyphBoxes);
  }
  const few=entries.slice(0,2);
  assert.equal(R.contentsRows(few,no),few);
  assert.equal(R.contentsRows(entries,new Set([entries[0]])),entries);
  entries[0].glyphBoxes.at(-1)[0]="X";
  assert.equal(R.contentsRows(entries,no),entries);
});
// Some publishers emit a whole row as one string, then use two or
// three separate text objects for the next one.
function portraitMatrix(prose=false){
  const row=(label,phase,y,at=147)=>{
    const item=line(label+" "+phase,80,y,397);
    const ink=(chars,x)=>Array.from(chars.replace(/\s+/g,""),(c,i)=>[c,x+i*4,y,x+4+i*4,y+9]);
    item.glyphBoxes=[...ink(label,80),...ink(phase,at)];
    return item;
  };
  if(prose)return [line("Table II. Equipment by location",198,103,240),
    line("Location",80,121,44),line("Description",147,121,53),
    line("Inlet",80,139,48),line("Grid",147,139,213),
    row("Middle","Support",151),line("extra",147,163,60),
    row("Bed","Filter",175),row("Outlet","Receiver",187),
    line("This is ordinary prose.",80,203,100)];
  return [line("Table II. Phase assemblages after exposure",198,103,240),
    line("Condition",80,121,44),line("Phases*",147,121,34),
    line("850 °C 2 h",80,139,48),line("FeO and mixed phases",147,139,213),
    row("1000 °C 10 h","FeO and FeTiO3",151),
    {...line("Al2O3 (s)",147,163,60),equation:true},
    row("1050 °C 100 h","NiO and FeTiO3",175),
    row("1200 °C 200 h","FeO and FeTiO3",187),
    line("*s, strong; w, weak.",80,203,100),
    line("The alloy compositions were varied in the next experiment.",80,216,330)];
}
test("sideways mixed cells retain the printed columns, continuation and symbol key, leaving the caption and prose",()=>{
  const rows=portraitMatrix();
  R.rotatedTables(rows,600);
  assert.ok(!rows[0].ruledCell && !rows.at(-1).ruledCell);
  assert.deepEqual(rows.filter(l=>l.ruledCell),rows.slice(1,-1));
  const all=L.groupsForPage(rows,600,420,no);
  assert.ok(all.some(b=>b.text.startsWith("Table II.")));
  assert.ok(all.some(b=>b.text.startsWith("The alloy")));
  assert.ok(!all.some(b=>b.lines.some(l=>l.ruledCell)));
});
test("sideways text cells need a real heading and a repeatedly aligned column, with no hidden prose boundary",()=>{
  for(const change of [
    a=>a[0].text="Table II lists the measurements performed",
    a=>a[0].text="Table II shows results in detail",
    a=>a[0].text="Figure II. Sample and products",
    a=>a.splice(2,1),
    a=>a.splice(7,2),
    a=>a[2].rect[0]+=20,
    a=>a[2].identifier=true,
    a=>a[3].ocr=true,
    a=>a.splice(7,0,line("Table III. A second series",76,168,300)),
    a=>a.forEach(l=>{if(l.glyphBoxes?.length>1)l.glyphBoxes.length=1;})
  ]){
    const rows=portraitMatrix();change(rows);
    R.rotatedTables(rows,600);
    assert.ok(!rows.some(l=>l.ruledCell),String(change));
  }
});
test("sideways column detection works with text labels and without decimal values or a chemical dictionary",()=>{
  const a=portraitMatrix(true);
  R.rotatedTables(a,600);
  assert.deepEqual(a.filter(l=>l.ruledCell),a.slice(1,9));
  const b=portraitMatrix();b[2].text="Description";R.rotatedTables(b,600);
  assert.equal(!!b[9].ruledCell,false);
});
test("Roman table numbers stay intact in headings, including after a newline with an English caption",()=>{
  for(const label of ["表II.","表IV ","表XII：","图VIII。","表 II 组分","表III化学成分"])
    assert.equal(T.cleanPunctuation(label),label);
  assert.equal(T.cleanPunctuation("标题\n表IIIAlloy compositions"),"标题\n表III Alloy compositions");
  assert.equal(T.cleanPunctuation("图S12SEM"),"图S12 SEM");
});
test("a sideways legend needs three symbol definitions and the immediately preceding cells",()=>{
  const data=[line("Table 7. Selected magnetic data",80,44,220)];
  for(const y of [68,82,94])for(const x of [80,150,220,290])data.push(line("Fe",x,y,20));
  const title="B<sub>s</sub>, flux density; H<sub>k</sub>, anisotropy field; μ, permeability.";
  for(const [txt,y,dx,yes]of [[title,114,0,true],[title,134,0,false],[title,114,45,false],
    ["All fields were measured; the specimens were thin; the tests were repeated.",114,0,false],
    ["H, field; B, flux density.",114,0,false]]){
    const cells=new Set(data.slice(1)),key=line(txt,80+dx,y,252);
    R.sidewaysKeys([...data,key],cells);
    assert.equal(cells.has(key),yes,txt);
    const noTable=new Set(data.slice(1));
    R.sidewaysKeys([...noTable,key],noTable);
    assert.ok(!noTable.has(key));
  }
});
test("a sideways table can split a data row into many cells without turning a header into the caption",()=>{
  const set=()=>[line("Table III. Results for measured samples",80,84,400),
    line("after annealing in air",193,96,174),
    line("Grain direction",85,125,90),line("Density",395,125,66),
    ...[150,162,174].flatMap(y=>[line("1.4 2.3 4.3 2.0",312,y,174),
      line("0.1 0.2 0.4 0.8",80,y,211)]),
    line("The next section",80,195,200)];
  const rows=set();R.rotatedTables(rows,600);
  assert.equal(rows[1].titlePredecessor,rows[0]);
  assert.ok(rows[1].titleContinuation && !rows[1].ruledCell);
  assert.ok(rows.slice(2,-1).every(l=>l.ruledCell));
  assert.ok(!rows.at(-1).ruledCell);
  for(const change of [r=>r[0].text="Table III shows the measured values",r=>r.splice(6,2)]){
    const v=set();change(v);R.rotatedTables(v,600);
    assert.ok(v.every(l=>!l.ruledCell && !l.titleContinuation));
  }
  const other=set();
  other[2].text="Table IV. Other results";
  R.rotatedTables(other,600);
  assert.ok(!other[1].titleContinuation && !other[2].ruledCell);
  assert.ok(other.slice(4,-1).every(l=>l.ruledCell));
});
test("named references and equation anchors avoid adjacent parentheses and unrelated measurements",()=>{
  const {identifyAnchor,matchLinkInTranslation:match}=H._test;
  const a={text:"(1))",prevWord:"Eq."};
  assert.equal(identifyAnchor(a,"D:S:lEqu1").text,"Eq. (1)");
  assert.equal(identifyAnchor(a,"U:https://example.org/").text,"(1))");
  const source=line("References 24 through 26",40,90,124);
  source.glyphBoxes=[...source.text].map((v,i)=>[v,40+i*5,90,45+i*5,99]);
  const first=H._test.extractAnchorContext([95,90,105,99],{lines:[source]},[source]);
  assert.equal(first.prevWord,"References");
  assert.equal(first.text,"24");
  const t="厚度为24 mm至26 mm，参见参考文献24至26。";
  const left=match(first.text,t,[],first.prevWord,"D:S:lCR24");
  const right=match("26",t,[],"through","D:S:lCR26");
  assert.equal(left.start,t.lastIndexOf("24"));
  assert.equal(right.start,t.lastIndexOf("26"));
  assert.equal(right.end,right.start+2);
  assert.equal(match("24","厚度为24 mm至26 mm。",[],"References","D:S:lCR24"),null);
});
test("links on panel ranges, reaction numbers and a second-line figure number require matching labels",()=>{
  const {extractAnchorContext:extract,identifyAnchor:identify,matchLinkInTranslation:match}=H._test;
  const print=(t,y)=>({...line(t,40,y),glyphBoxes:[...t].map((c,i)=>[c,40+i*5,y,45+i*5,y+9])});
  const fig=print("Figs. 7a–7c",76);
  const sig="D:S:paper-f7";
  const label=extract([85,76,90,85],{lines:[fig]},[]);
  const a=identify(label,sig);
  const phrase="图7a–7c，图7c，厚度为7 cm。";
  const end=match(a.text,phrase,[[0,2]],a.prevWord,sig);
  assert.equal(phrase.slice(end.start,end.end),"7c");
  assert.equal(end.start,4);
  assert.equal(match(a.text,"在图7c中只有一张图。",[],"",sig),null);
  const left=print("as in Figs. 5 and",115),tail=print("8) show the data",127);
  const ctx=extract([40,127,45,136],{lines:[left,tail]},[]);
  assert.match(identify(ctx,"D:S:article8").text,/^figs 8$/i);
  const target="图（2），反应（2）与反应(3)分别为";
  assert.equal(match("Reaction (2)",target).start,target.indexOf("反应"));
  assert.equal(match("Reaction (3)",target).start,target.lastIndexOf("反应"));
  assert.equal(match("Reaction (2)","参见图（2）和式（2）"),null);
});
test("a wrapped surname and year range keep one target even with word-sized source annotations",()=>{
  const {matchLinkInTranslation:match,wrappedAnchor:wrap,distributeCitations:dist}=H._test;
  const b=line("The rate was estimated by Smith and Ross, 1964–65).",32,60,253);
  const yr=line("1964–65).",32,72,34);
  yr.glyphBoxes=[...yr.text].map((c,i)=>[c,32+i*4,72,36+i*4,81]);
  assert.ok(wrap({dispRect:[203,60,285,69],sampleRect:[203,60,222,69],mergedText:"Smith and Ross,"},
    {dispRect:[32,72,68,81]},b,[yr]));
  const phrase="数据来自（Smith and Ross, 1964–65）。";
  const p=match("Smith and Ross, 1964–65).",phrase);
  assert.equal(phrase.slice(p.start,p.end),"（Smith and Ross, 1964–65）");
  const parts=[{number:2},{number:3}];
  const anchors=[{text:"Testman et al. (2005)",from:0,signature:"D:S:bib7"}];
  const moved=dist(parts,["该项目始于2005年。","Testman等（2005）进行了测量。"],anchors);
  assert.equal(moved.length,1);
  assert.equal(moved[0].to,1);
  assert.equal(dist(parts,["","另一种材料于2005年合成。"],anchors).length,0);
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

test("one bounded citation repair preserves the draft and warning when the second answer still fails",async()=>{
  const {FulltextTranslation:A}=load(),src="The experimental data [11,12] demonstrate high thermal stability at 630 K.";
  for(const kind of ["ok","wrong","omitted","busy","correct"]){
    const calls=[],j=job();
    const api={async translate(s,opts){
      calls.push(s);
      if(calls.length===2){
        assert.ok(opts.retryAttempt && !opts.reviewRequest);
        if(kind==="busy")return {status:429};
        if(kind==="ok" || kind==="wrong")return {status:"success",result:"实验数据⟦ZFM0⟧表明在"+(kind==="ok"?630:635)+" K时热稳定性较高。"};
      }
      return {status:"success",result:"实验数据"+(kind==="correct"?"[11,12]":"")+"表明在630 K时热稳定性较高。"};
    }};
    const [result]=await A.page(api,{langto:"zh-CN",service:"test-"+kind},[src],4,6,j);
    assert.equal(calls.length,kind==="correct"?1:2,kind);
    if(kind!=="correct")assert.equal(calls[1],src.replace("[11,12]","⟦ZFM0⟧"));
    assert.match(result,/630 K/);
    const ok=kind==="ok" || kind==="correct";
    assert.equal(result.includes("[11,12]"),ok,kind);
    assert.equal(!!j.quality.referenceReview?.includes(4),!ok,kind);
  }
});
