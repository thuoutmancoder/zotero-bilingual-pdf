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
  for (const f of ["science","math-document","scientific-spans","paragraphs","line-breaker","fonts","inline-math","text","reading","typesetter","layout","flow","destinations","links","composition","scheduler","integrity","translation"])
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
test("a reference keeps the preceding short word and only the brackets are linked",()=>{
  for(const s of ["按式(2)计算[37]：","按式(2)计算<sup>37</sup>，然后比较。"]){
    const parts=Array.from(T.presentation(s));
    const joined=p=>p.pieces.map(x=>x.text).join("");
    assert.equal(parts.map(joined).join(""),T.plain(s));
    assert.ok(parts.some(p=>p.math && /^计算(?:\[37\]|37)$/.test(joined(p))));
    assert.ok(parts.every(p=>!p.math || !joined(p).includes("式(2)计算")));
  }
  const z="按式(2)计算[37]：";
  const at=z.indexOf("[37]");
  const html=H.decorateBlockHTML(z,[{start:at,end:at+4,linkKey:"B37"}]);
  assert.match(html,/link\/B37">\[37\]<\/a>/);
  assert.equal(html.replace(/<\/?a\b[^>]*>/g,""),T.html(z));
});
test("single-letter panel labels stay independent of a following reference",()=>{
  for(const panel of ["(a)","（b）","（ C ）","( d )"]){
    for(const space of [""," ","\u2009"]){
      const input="图示"+panel+space+"<sup>1–4</sup>的放大区域。";
      const parts=Array.from(T.presentation(input)),raw=p=>p.pieces.map(x=>x.text).join("");
      assert.equal(parts.map(raw).join(""),T.plain(input));
      assert.ok(!parts.some(p=>p.math && raw(p).includes(panel+space+"1–4")),input);
    }
  }
});
test("a citation followed by the next material or symbol permits a break without adding text",()=>{
  for(const [n,right]of [["8","Fe"],["22","T-CNCs"],["38","ε″"]]){
    const input="已有研究讨论了这些材料、<sup>"+n+"</sup>"+right+"的变化。";
    const raw=p=>p.pieces.map(x=>x.text).join("");
    const parts=Array.from(T.presentation(input));
    const idx=parts.findIndex(v=>raw(v).endsWith("、"+n));
    assert.ok(idx>=0 && parts[idx+1]?.breakBefore,input);
    assert.equal(parts.map(raw).join(""),T.plain(input));
    assert.ok(T.html(input).includes("<wbr/>"),input);
  }
});
test("a short raised citation follows its complete label, keeping its own clickable digits",()=>{
  const joined=p=>p.pieces.map(x=>x.text).join("");
  for(const [unit,mark,n] of [
    ["形貌","，","16,17"],["纳米球","、","19–22"],["基底","；","22"],
    ["（方案1步骤1）","","8,9"],["（27 nm）","","16"],["（FeBZrCu）","","203–205"],
    ["BaTiO<sub>3</sub>","、","11"],["Fe/SiO<sub>2</sub>","、","10,11"],
    ["CoFe<sub>2</sub>O<sub>4</sub>","、","8"],["Ni","、","19"]
  ]){
    const prefix="从图中比较了"+unit+mark,tail="<sup>"+n+"</sup>";
    const text=prefix+tail+"并报告了退火后样品的磁性变化。";
    const start=T.plain(prefix).length,target=T.plain(unit)+mark+n;
    for(const hint of [undefined,T.placementHint(null,"--zb-words:4;")]){
      const parts=Array.from(T.presentation(text,hint));
      assert.equal(parts.map(joined).join(""),T.plain(text));
      assert.ok(parts.some(p=>p.math&&joined(p)===target),target+" "+parts.map(joined).join("|"));
      const html=H.decorateBlockHTML(text,[{start,end:start+n.length,linkKey:"R7"}],hint);
      assert.equal(html.replace(/<\/?a\b[^>]*>/g,""),T.html(text,hint));
      assert.equal([...html.matchAll(/link\/R7">([^<]*)<\/a>/g)].map(m=>m[1]).join(""),n);
    }
    assert.equal(T.formulaParts(text).map(p=>p.text).join(""),text);
    assert.ok(!T.formulaParts(text).some(p=>p.math&&p.text.includes(unit+mark+tail)));
  }
});
test("a long raised list may break after a comma without cutting an ID or a range",()=>{
  const ids="4,6,8,13,15,18,25,27,31,32,39–41,50,53,56,68,69";
  for(const before of ["文献汇总","文献汇总。","采用显微镜（TEM）","差示扫描量热法（DSC）、"]){
    const value=before+"<sup>"+ids+"</sup>。其后仍有正文。";
    const parts=Array.from(T.presentation(value));
    const refs=parts.filter(p=>p.pieces.some(q=>q.tag==="sup"));
    const raised=p=>p.pieces.filter(q=>q.tag==="sup").map(q=>q.text).join("");
    assert.ok(refs.length>1);
    assert.ok(refs[0].pieces[0].tag!=="sup");
    assert.ok(refs.slice(1).every(p=>p.breakBefore));
    assert.ok(refs.slice(0,-1).every(p=>raised(p).endsWith(",")));
    assert.ok(refs.some(p=>raised(p).includes("39–41")));
    assert.equal(refs.map(raised).join(""),ids);
    const start=T.plain(value).indexOf("39–41");
    const html=H.decorateBlockHTML(value,[{start,end:start+5,linkKey:"range"}]);
    assert.equal(html.replace(/<[^>]*>/gu,""),T.plain(value));
    assert.match(html,/link\/range">39–41<\/a>/u);
    assert.match(html,/<wbr\/>/u);
  }
});
test("a contiguous isotope label stays with its element and attached charge",()=>{
  for(const [raw,expected]of [
    ["测定后，<sup>18</sup>O示踪剂进入样品。","18O"],
    ["另外、<sup>27</sup>Al","27Al"],
    ["同位素<sup>57</sup>Fe信号","57Fe"],
    ["测得<sup>16</sup>O<sup>−</sup>、<sup>27</sup>Al<sup>+</sup>和<sup>18</sup>O<sup>−</sup>的含量。","27Al+"],
    ["测定后，<sup>18</sup>O<sub>2</sub>的比例发生变化。","18O2"],
    ["文中也测定了<sup>13</sup>CO<sub>2</sub>的含量，得到稳定的测量结果。","13CO2"]
  ]){
    for(const hint of [null,T.placementHint(null,"--zb-words:4;")]){
      const groups=Array.from(T.presentation(raw,hint)),
        text=p=>p.pieces.map(v=>v.text).join("");
      assert.equal(groups.map(text).join(""),T.plain(raw));
      const token=groups.find(p=>p.math&&text(p)===expected);
      assert.ok(token,groups.map(text).join("|"));
      assert.equal(token.pieces[0].tag,"sup");
      if(expected.endsWith("+"))assert.equal(token.pieces.at(-1).tag,"sup");
      if(expected.endsWith("2"))assert.equal(token.pieces.at(-1).tag,"sub");
    }
  }
  for(const label of ["<sup>7</sup>Fe<sub>3</sub>O<sub>4</sub>","<sup>57</sup> Fe<sub>3</sub>O<sub>4</sub>",
      "<sup>9</sup>He等人","<sup>20</sup>Li等人","<sup>18</sup>Al–AlOx","<sup>27,28</sup>Al"]){
    const value="已报道材料、"+label+"也有同样现象。";
    const parts=Array.from(T.presentation(value,T.placementHint(null,"--zb-words:4;")));
    const mark=label.match(/<sup>([\d,]+)<\/sup>/u)[1];
    assert.ok(parts.some(p=>p.math&&p.pieces.map(v=>v.text).join("")==="材料、"+mark),label);
  }
});
test("citation layout leaves charges, split isotope labels and large equations independent",()=>{
  for(const [raw,banned]of [
    ["测得<sup>16</sup>O<sup>−</sup>、<sup>27</sup>Al<sup>+</sup>的含量。","O−、27"],
    ["分别为A、<sup>18</sup>O<sup>−</sup>和其他离子。","A、18"],
    ["变化关系为（fr = 2.7 GHz]、<sup>5</sup>该项应分开。","GHz]、5"],
    ["数据包括ABCDEFGHIJKLM、<sup>17</sup>及其他项目。","ABCDEFGHIJKLM、17"],
    ["体积为12 m<sup>3</sup>，面积为2 m<sup>2</sup>。","m3，面积"]
  ]){
    const parts=Array.from(T.presentation(raw)),text=p=>p.pieces.map(q=>q.text).join("");
    assert.equal(parts.map(text).join(""),T.plain(raw));
    assert.ok(parts.every(p=>!p.math||!text(p).includes(banned)),raw);
    assert.equal(parts.flatMap(p=>p.pieces).filter(p=>p.tag==="sup").map(p=>p.text).join(""),
      [...raw.matchAll(/<sup>([^<]+)<\/sup>/g)].map(m=>m[1]).join(""));
  }
});
test("crystal planes and directions stay intact without merging neighboring indices or citation targets",()=>{
  const text=p=>p.pieces.map(q=>q.text).join("");
  const s="从{1 1 1}面交滑移到{0 0 1}面，沿⟨1 1 0⟩、〈1 1̅ 0〉和[1 0 −1 0]方向运动[14]。";
  const at=s.indexOf("[14]");
  const decorated=H.decorateBlockHTML(s,[{start:at,end:at+4,linkKey:"A14"}]);
  assert.match(decorated,/link\/A14">\[14\]<\/a>/);
  assert.equal(decorated.replace(/<\/?a\b[^>]*>/g,""),T.html(s));
  for(const hint of [undefined,{role:"caption"}]){
    const parts=Array.from(T.presentation(s,hint));
    assert.equal(parts.map(text).join(""),s);
    const locked=parts.filter(p=>p.math).map(text);
    for(const hkl of ["{1 1 1}","{0 0 1}","⟨1 1 0⟩","〈1 1̅ 0〉","[1 0 −1 0]"])
      assert.ok(locked.includes(hkl),JSON.stringify(locked));
  }
});

test("crystal index grouping does not absorb references, enumerations or surrounding prose",()=>{
  const s="计算{1 2}、{1 2 3 4 5}、{1 2 3]、[1, 2, 3]以及[123]中的参数并检查后续步骤。";
  const parts=Array.from(T.presentation(s));
  const joined=p=>p.pieces.map(r=>r.text).join("");
  assert.equal(parts.map(joined).join(""),s);
  assert.ok(!parts.some(p=>p.math && /\{1 2/.test(joined(p))));
  assert.ok(!parts.some(p=>p.math && joined(p)==="[123]"));
});

test("quoted label lists may wrap after Chinese punctuation without adding glyphs or moving links",()=>{
  const value="图3. 形貌见(a)和(b)。“S”、“M”和“L”分别为三个粒径，见图4。";
  const caption={role:"caption"};
  const html=T.html(value,caption),at=value.indexOf("图4");
  const decorated=H.decorateBlockHTML(value,[{start:at,end:at+2,linkKey:"fig-4"}],caption);
  assert.equal((html.match(/<wbr\/>/g)||[]).length,2);
  assert.equal(html.replace(/<[^>]+>/g,""),value);
  const visible=s=>s.replace(/<wbr\/>/g,"|").replace(/<[^>]+>/g,"");
  assert.equal(visible(decorated),visible(html));
  assert.equal([...decorated.matchAll(/link\/fig-4">([^<]*)<\/a>/g)].map(x=>x[1]).join(""),"图4");
  const doc={
    createTextNode:textContent=>({textContent}),
    createElementNS:(_,name)=>({ownerDocument:doc,name,style:{},children:[],appendChild(n){this.children.push(n);}})
  };
  const box=doc.createElementNS("","div");
  T.setContents(box,value,caption);
  const copied=node=>node.name==="wbr" ? "|" : node.children?.length ? node.children.map(copied).join("") : node.textContent;
  assert.equal(copied(box),value.replace("。“","。|“").replace("、“","、|“"));
  assert.doesNotMatch(T.html("图4. 标签“S”和“M”对应两种试样。"),/<wbr|\u200b/i);
});

test("a long undivided ICU segment cannot strand a single character next to a citation",()=>{
  const scope=load();
  vm.runInContext("Intl.Segmenter=class{segment(s){return {containing:()=>({segment:s,index:0,isWordLike:true})}}}",scope);
  const t=scope.FulltextText,join=p=>p.pieces.map(g=>g.text).join("");
  const example="未见材料表面存在微裂纹的证据[14,15]。随后检查另一组。";
  const parts=Array.from(t.presentation(example));
  assert.ok(parts.some(p=>p.math && join(p)==="证据[14,15]"));
  assert.equal(parts.map(join).join(""),example);
  const lead="关于金属材料塑性变形的模型[12]通常描述为";
  const tail=Array.from(t.presentation(lead));
  assert.equal(join(tail.at(-1)),"通常描述为");
  assert.equal(join(tail.at(-2)),"模型[12]");
});
test("tail protection respects a name after a particle and an expression after a colon",()=>{
  const text=p=>p.pieces.map(x=>x.text).join("");
  const s="在相同条件下，该频率可通过不同粉末的形貌进行调控。";
  const tail=Array.from(T.presentation(s));
  assert.equal(tail.map(text).join(""),s);
  assert.ok(!text(tail.at(-1)).startsWith("貌"));
  const t="通过加热原料颗粒，发生以下反应以去除碳壳：C + 2H<sub>2</sub> → CH<sub>4</sub>。";
  const chem=Array.from(T.presentation(t));
  assert.equal(chem.map(text).join(""),T.plain(t));
  assert.equal(text(chem.at(-1)),"C + 2H2 → CH4。");
  assert.ok(chem.at(-1).math);
  assert.equal(chem.at(-1).pieces.filter(p=>p.tag==="sub").map(p=>p.text).join(""),"24");
});
test("a trailing panel, parenthesis or expression cannot take the last character of a term",()=>{
  const join=p=>p.pieces.map(x=>x.text).join("");
  const caption={role:"caption"};
  for(const [s,left,right,h] of [
    ["图4 多孔 CoFe<sub>2</sub>O<sub>4</sub>颗粒（b）的XRD图谱。","颗粒","（b）的XRD图谱。",caption],
    ["图2 氧化物包覆的 Fe<sub>3</sub>O<sub>4</sub>微球（c）的XRD图谱。","微球","（c）的XRD图谱。",caption],
    ["比较了陶瓷与金属的热膨胀系数（在25 °C下）。","系数","（在25 °C下）。"],
    ["这些材料在反应之后发生的变化（图2(a)）导致ε′、μ′和μ″降低。","导致","ε′、μ′和μ″降低。"],
    ["当继续进一步搅拌时，μ″再次逐渐增大[图4(e)和(f)]。","增大","[图4(e)和(f)]。"],
    ["表4 样品的磁性能对比（转载自文献8，©1951 IEEE）","文献8，","©1951 IEEE）",caption]
  ]) {
    const p=Array.from(T.presentation(s,h));
    assert.equal(p.map(join).join(""),T.plain(s));
    assert.deepEqual(p.slice(-2).map(join),[left,right]);
    assert.ok(p.at(-2).math && p.at(-1).math && p.at(-1).breakBefore);
    assert.equal(T.html(s,h).replace(/<[^>]+>/g,""),T.plain(s));
  }
});
test("an optional break before a protected phrase keeps its print and measurement spans identical",()=>{
  const s="图4 多孔 CoFe<sub>2</sub>O<sub>4</sub>颗粒（b）的XRD图谱。";
  const caption={role:"caption"};
  const doc={
    createTextNode:textContent=>({textContent}),
    createElementNS:(_,name)=>({ownerDocument:doc,name,style:{},children:[],appendChild(n){this.children.push(n);}})
  };
  const root=doc.createElementNS("","div");
  assert.equal(T.setContents(root,s,caption),true);
  const at=root.children.findIndex(g=>g.name==="wbr");
  assert.ok(at>0);
  const tail=root.children[at+1];
  const text=n=>n.children?.length ? n.children.map(text).join("") : n.textContent;
  assert.equal(text(tail),"（b）的XRD图谱。");
  assert.match(tail.style.cssText,/--formula-wrap/);
  const html=T.html(s,caption);
  assert.ok(html.includes('<wbr/><span style="'+tail.style.cssText+'">'));
  assert.equal((html.match(/<sub /g)||[]).length,2);
  assert.doesNotMatch(html,/\u200b/);
});
test("a final citation stays with its phrase across the optional word break",()=>{
  const s="图中的每个半圆对应一个特定的磁共振过程[23,24]。";
  const i=s.indexOf("[");
  const linked=H.decorateBlockHTML(s,[{start:i,end:i+7,linkKey:"B23"}]);
  assert.equal(linked.replace(/<\/?a\b[^>]*>/g,""),T.html(s));
  assert.match(linked,/link\/B23">\[23,24\]<\/a>/);
  assert.equal(linked.replace(/<wbr\/>/g,"|").replace(/<[^>]+>/g,""),s.replace("磁共振","磁共振|"));
});


test("a plain Chinese paragraph ending can break between two protected terms",()=>{
  const text=p=>p.pieces.map(x=>x.text).join("");
  const parts=(s,hint)=>Array.from(T.presentation(s,hint));
  const s="在相同条件下，颗粒电阻取决于薄膜的厚度。";
  const p=parts(s);
  assert.deepEqual(p.filter(x=>x.math).map(text),["薄膜","的厚度。"]);
  assert.equal(p.map(text).join(""),s);
  for(const hint of [{role:"caption"},{role:"panels"},{role:"lead",credits:true}]){
    assert.equal(text(parts(s,hint).at(-1)),"薄膜的厚度。");
  }
  const cited=s.slice(0,-1)+"[21]。";
  assert.match(text(parts(cited).at(-1)),/厚度\[21\]。$/);
  const start=cited.indexOf("[21]");
  const linked=H.decorateBlockHTML(cited,[{start,end:start+4,linkKey:"B21"}]);
  assert.equal(linked.replace(/<\/?a\b[^>]*>/g,""),T.html(cited));
  assert.match(linked,/link\/B21">\[21\]<\/a>/);
  const t="考虑微结构对颗粒电阻的影响，试验仍在进行中。";
  assert.equal(parts(t).map(text).join(""),t);
  assert.ok(text(parts(t).at(-1)).length>=4);
});
test("a five-character tail can release the preceding suffix before two complete words",()=>{
  const join=p=>p.pieces.map(x=>x.text).join("");
  const parts=(s,h)=>Array.from(T.presentation(s,h));
  for(const [s,term,end] of [
    ["这个方法可以推广到其他二氧化硅包覆介孔金属填料。","介孔","金属填料。"],
    ["在相同条件下，我们发现磁导率保持不变。","磁导率","保持不变。"]
  ]) {
    const p=parts(s);
    assert.equal(p.map(join).join(""),s);
    assert.equal(join(p.at(-1)),end);
    assert.ok(p.slice(0,-1).map(join).join("").endsWith(term));
    assert.equal(join(parts(s,{role:"caption"}).at(-1)),term.slice(-1)+end);
  }
  for(const [s,end]of [
    ["我们分别考察两个样品的介电损耗与磁损耗特性。","磁损耗特性。"],
    ["本工作通过对比验证了波长缩短效应和低损耗特性。","低损耗特性。"]
  ])assert.equal(join(parts(s).at(-1)),end);
});
test("moving the final word boundary preserves scripts, conjunctions and linked labels",()=>{
  const join=p=>p.pieces.map(x=>x.text).join("");
  for(const s of [
    "对 Fe<sub>3</sub>O<sub>4</sub> 试样测定的磁导率保持不变。",
    "该材料在低温下出现了α-FeCo和硼化物相。",
    "比较了试验温度下122 MPa的屈服应力。",
    "在相同条件下，磁导率保持不变。<sup>13</sup>"
  ]) {
    const parts=Array.from(T.presentation(s));
    assert.equal(parts.map(join).join(""),T.plain(s));
    const tags=parts.flatMap(p=>Array.from(p.pieces)).filter(g=>g.tag==="sub"||g.tag==="sup");
    assert.equal(tags.map(x=>x.text).join(""),s.includes("<sub>")?"34":s.includes("<sup>")?"13":"");
  }
  const s="以硅烷改性颗粒制备了研究需要的介孔金属填料[21]。";
  const start=s.indexOf("[21]");
  const linked=H.decorateBlockHTML(s,[{start,end:start+4,linkKey:"B21"}]);
  assert.equal(linked.replace(/<\/?a\b[^>]*>/g,""),T.html(s));
  assert.match(linked,/link\/B21">\[21\]<\/a>/);
});
test("a closing identifier, a caption and a lead into a formula retain their short final phrase",()=>{
  const join=p=>p.pieces.map(x=>x.text).join("");
  for (const [s,tail] of [
    ["研究得到联合基金（编号：2012000000-8）的资助。","的资助。"],
    ["本实验得到了材料项目（批准号：12345678）的支持。","的支持。"],
    ["图6 不同成分颗粒在相同处理条件下的示意图","示意图"],
    ["对环形样品进行测试，其表达式为","表达式为"],
    ["进一步讨论复合材料的频率依赖性：","依赖性："],
    ["关键词：介电性能 · 颗粒 · 核–壳材料","核–壳材料"]
  ]) {
    const p=Array.from(T.presentation(s));
    assert.equal(p.map(join).join(""),s);
    const last=p.at(-1);
    assert.ok(last.math && join(last).endsWith(tail),s);
    assert.ok(join(last).length<=7);
  }
  const split="这两句按要求分开。\n实验得到相关单位和项目的支持。";
  assert.ok(Array.from(T.presentation(split)).every(p=>!p.math));
});
test("an equation lead-in and a raised reference stay together without changing the exponent",()=>{
  const s="我们用下式计算材料的衰减能力：<sup>38</sup>";
  const parts=Array.from(T.presentation(s)), last=parts.at(-1);
  const join=p=>p.pieces.map(x=>x.text).join("");
  assert.equal(parts.map(join).join(""),T.plain(s));
  assert.ok(last.math && join(last).endsWith("能力：38"));
  assert.equal(last.pieces.at(-1).tag,"sup");
  assert.equal(last.pieces.at(-1).text,"38");
  const z="试样的体积为 32 mm<sup>3</sup>。";
  assert.equal(Array.from(T.presentation(z)).map(join).join(""),T.plain(z));
  assert.match(T.html(z),/<sup\b[^>]*>3<\/sup>/);
});
test("a short terminal citation follows a labelled alloy while only the reference is clickable",()=>{
  const s="合金图谱中的立方相（(FeCo)<sub>76</sub>Nb<sub>6</sub>B<sub>11</sub> [7]）。";
  const t=T.plain(s),start=t.indexOf("[7]");
  const parts=Array.from(T.presentation(s)),last=parts.at(-1);
  const join=p=>p.pieces.map(x=>x.text).join("");
  assert.equal(parts.map(join).join(""),t);
  assert.ok(last.math && join(last).endsWith("Nb6B11 [7]）。"));
  assert.equal(last.pieces.filter(q=>q.tag==="sub").map(q=>q.text).join(","),"76,6,11");
  const html=H.decorateBlockHTML(s,[{start,end:start+3,linkKey:"cite7"}]);
  assert.match(html,/link\/cite7">\[7\]<\/a>/);
  assert.equal(html.replace(/<\/?a\b[^>]*>/g,""),T.html(s));
  const long=s.replace("[7]","[2,4,6,8,10,14,19]");
  assert.equal(Array.from(T.presentation(long)).map(join).join(""),T.plain(long));
  assert.ok(!Array.from(T.presentation(long)).some(p=>p.math && join(p).includes("B11 [2,")));
});
test("part of a composition and its material name stay together in a wrapped Chinese title",()=>{
  const t="纳米FeCoAl合金电磁性能与温度关系";
  const pieces=Array.from(T.presentation(t,{role:"title"}),p=>p.pieces.map(g=>g.text).join(""));
  assert.equal(pieces.join(""),t);
  assert.ok(pieces.some(s=>s.includes("FeCoAl合金")));
});
test("a translated title can use one row if the full text fits without a large decrease",()=>{
  const {titleSize}=load().FulltextTypesetter._test;
  const probe=(factor)=>({style:{},getBoundingClientRect(){
    const em=parseFloat(this.style.fontSize)||18;
    return {height:em*1.45/.75,width:factor*em/.75};
  }});
  const fit=titleSize(probe(28),"",430,62,18,1.25);
  assert.ok(fit>=14.76 && fit<18);
  assert.equal(titleSize(probe(43),"",430,62,18,1.25),0);
  assert.equal(titleSize(probe(28),"",430,12,18,1.25),0);
  assert.equal(titleSize(probe(28),"",430,62,12,1.25),0);
});
test("a joined display definition keeps its fitted body size only with a full row to spare",()=>{
  const {fitTail}=load().FulltextTypesetter._test;
  function trial(definition,height){
    const probe={style:{fontSize:"10pt"},scrollWidth:400};
    const size=()=>parseFloat(probe.style.fontSize);
    const widths=()=>size()<=9.65 ? [294,296,293] : [292,290,251,56];
    probe.getBoundingClientRect=()=>({top:0,left:0,height:widths().length*size()*1.2/.75});
    probe.ownerDocument={createRange:()=>({selectNodeContents(){},getClientRects(){
      const h=size()*1.2/.75;
      return widths().map((v,i)=>({top:h*i,bottom:h*(i+1),height:h,width:v/.75,right:v/.75}));
    }})};
    return fitTail(probe,300,10,1.2,height,7,definition);
  }
  assert.equal(trial(true,60),10);
  assert.equal(trial(true,54),9.64);
  assert.equal(trial(false,60),9.64);
});

test("a final isolated measurement improves only if the full paragraph fits at nearly the same size",()=>{
  const {fitTail}=load().FulltextTypesetter._test;
  const run=(better,spill=false,threshold=9.9)=>{
    const probe={style:{fontSize:"10pt"},scrollWidth:400};
    const size=()=>parseFloat(probe.style.fontSize), rows=()=>size()<=threshold ? better : [292,290,251,56];
    probe.getBoundingClientRect=()=>({top:0,left:0,height:rows().length*size()*1.2/.75});
    probe.ownerDocument={createRange:()=>({selectNodeContents(){},getClientRects(){
      const h=size()*1.2/.75;
      return rows().map((v,i)=>({top:h*i,bottom:h*(i+1),height:h,width:v/.75,right:(spill && size()<10 ? 305:v)/.75}));
    }})};
    const result=fitTail(probe,300,10,1.2,54,7);
    assert.equal(size(),result);return result;
  };
  assert.ok(run([294,296,293])<10);
  assert.ok(run([294,292])<10);
  assert.equal(run([294,296,256,140],false,9.65),10);
  assert.equal(run([294,296,293],false,9.65),9.64);
  assert.equal(run([295,288,246,51]),10);
  assert.equal(run([295,288,287],true),10);
  assert.equal(run([292,292,293,292,209]),10);
});
test("tracking needs a substantial improvement with the same rows and no extra overflow",()=>{
  const {fillGap}=load().FulltextTypesetter._test;
  const run=(better,spill=false,base=[249,247,181,65])=>{
    const probe={style:{letterSpacing:""},scrollWidth:333};
    const rows=()=>parseFloat(probe.style.letterSpacing)>=.016 ? better : base;
    probe.getBoundingClientRect=()=>({top:0,left:0,height:rows().length*16});
    probe.ownerDocument={createRange:()=>({selectNodeContents(){},getClientRects(){
      return rows().map((v,i)=>({top:i*16,bottom:(i+1)*16,height:16,width:v/.75,right:(spill && rows()===better ? 255:v)/.75}));
    }})};
    const style=fillGap(probe,250,10,1.2,51);
    assert.equal(style,probe.style.letterSpacing ? "letter-spacing:"+probe.style.letterSpacing+";" : "");
    return style;
  };
  assert.equal(run([247,241,234,85]),"letter-spacing:0.016em;");
  assert.equal(run([247,241,234,85],true),"");
  assert.equal(run([247,241,234,245,45]),"");
  assert.equal(run([247,241,186,85]),"");
  assert.equal(run([247,241,234,25]),"");
  assert.equal(run([247,170,234,75]),"");
  assert.equal(run([247,241,234,85],false,[245,244,220,65]),"");
});
test("a compact quantity and slash unit remain together in print, without changing translation tokens",()=>{
  const s="反射损耗（RL/dB）与频率 f/GHz 在相同的坐标轴上。";
  const parts=Array.from(T.presentation(s)),join=p=>p.pieces.map(q=>q.text).join("");
  assert.equal(parts.map(join).join(""),s);
  const protectedRuns=parts.filter(q=>q.math).map(join);
  assert.ok(protectedRuns.includes("RL/dB"));
  assert.ok(protectedRuns.includes("f/GHz"));
  for(const q of ["https://domain/t/K/path","custom/K","RL/dBm/other"]){
    const p=Array.from(T.presentation("在这里测试这个文本片段"+q+"，继续这一段的解释。"));
    assert.equal(p.filter(g=>g.math).map(join).some(t=>/^(?:t\/K|stom\/K|RL\/dB)$/.test(t)),false);
  }
});
test("a slash and area or volume exponent stay with the rest of the unit in a caption",()=>{
  for(const [ratio,display] of [["atoms/cm<sup>2</sup>","atoms/cm2"],["W / m<sup>2</sup>","W / m2"],
    ["cm<sup>3</sup>/原子","cm3/原子"],["m<sup>2</sup>/kg","m2/kg"]]){
    const s="图2. 纵轴对应的单位为"+ratio+"。不同批次分别列在附表中。";
    const parts=Array.from(T.presentation(s,{role:"caption"})),join=p=>p.pieces.map(x=>x.text).join("");
    assert.equal(parts.map(join).join(""),T.plain(s));
    assert.ok(parts.some(p=>p.math && join(p)===display));
    assert.equal(parts.flatMap(p=>Array.from(p.pieces)).filter(a=>a.tag==="sup").length,1);
  }
});
test("a number-only annotation can follow a ligature, narrow spaces or a formula parenthesis",()=>{
  const anchor=prefix=>{
    let x=10;const l=line(prefix+"3",10,10);
    l.glyphBoxes=Array.from(l.text,c=>{
      if(c===" "){x+=1.55;return;}
      return [c,x,10,x+=4,19];
    }).filter(Boolean);
    const context=H.extractAnchorContext([x-4,10,x,19],{lines:[l]},[]);
    return H.identifyAnchor(context,"D:S:destination").text;
  };
  for(const [prefix,role]of [["in ﬁgure ","figure"],["in table ","table"],["formula (","Eq."],["Equation ","Eq."]]){
    const name=anchor(prefix);
    assert.equal(name,role+" 3");
    const zh="3次。参照图3、表3和式（3）。",hit=H.matchLinkInTranslation(name,zh);
    assert.equal(zh.slice(hit.start,hit.end),role==="figure" ? "图3":role==="table" ? "表3":"式（3）");
  }
  for(const prefix of ["stable ","in the sample (","index "])assert.equal(anchor(prefix),"3");
});
test("punctuation outside a named citation does not absorb its neighbor or a section",()=>{
  const l=line("see [29,40].",0,0);
  const label=(x,r,d)=>H.identifyAnchor(H.extractAnchorContext([x,0,r,9],{lines:[l]},[]),"D:S:"+d).text;
  assert.equal(label(20,34.2,"articleBIB0145"),"29");
  assert.equal(label(32,48,"articleBIB0200"),"40");
  assert.equal(label(20,34.2,"other"),"29,4");
  assert.equal(label(20,40,"articleBIB0145"),"29,40");
  l.glyphBoxes[0][0]="fi";
  assert.equal(label(20,34.2,"articleBIB0145"),"29");
  const translated="共有29次。见文献[29,40]，以及第3节的式（9）。";
  const match=(s,tag)=>{
    const word=H.identifyAnchor({text:s},"D:S:"+tag).text;
    const r=H.matchLinkInTranslation(word,translated);
    return r && translated.slice(r.start,r.end);
  };
  assert.equal(match("40].","BIB0200"),"40");
  assert.equal(match("3 a","paperSEC0030"),"第3节");
  assert.equal(match("(9) s","articleEQ0045"),"式（9）");
  assert.equal(match("3 a","unrelated"),null);
});
test("range endpoints use the labelled pair and do not capture similar numbers",()=>{
  for(const [signature,anchor,context,result]of [
    ["lEqu4","4","图4和式2–4，参考[4]。","4"],
    ["lEqu11","11","如式10和11所示，共11处。","11"],
    ["lFig11","11","见图9-11和文献[11]。","11"],
    ["testEQ0025","(5)–(8),","根据式 (5)–(8)，可以推算。","式 (5)–(8)"]]){
    const a=H.identifyAnchor({text:anchor},"D:S:"+signature);
    const hit=H.matchLinkInTranslation(a.text,context);
    assert.equal(context.slice(hit.start,hit.end),result);
    assert.equal(H.matchLinkInTranslation(a.text,"见表5。频率为9–11 GHz，见[11]。"),null);
  }
  for(const bad of ["图2–40","图2–4.5","图2–4 GHz"])assert.equal(H.matchLinkInTranslation("Fig. 4",bad),null);
});
test("a dash between a second thickness label and a length is not a signed difference",()=>{
  const src="The thickness g was 1.35 mm, while the thickness of the substrate t – 3.27 mm.";
  assert.equal(V.missingDecimals(src,"两层厚度分别为1.35 mm和3.27 mm。"),false);
  assert.ok(V.missingDecimals(src,"两层厚度分别为1.35 mm和3.72 mm。"));
  assert.ok(V.missingDecimals(src.replace("–","−"),"两层厚度为1.35 mm和3.27 mm。"));
  assert.ok(V.missingDecimals("The thickness change was – 3.27 mm.","厚度变化为3.27 mm。"));
});
test("a formula in a paragraph may contain a balanced pair of absolute values under a single radical",()=>{
  const s="该参数与√(|ε<sub>r</sub>||μ<sub>r</sub>|)成反比。";
  const html=T.html(s);
  assert.match(html,/border-top/);
  assert.equal((html.replace(/<[^>]+>/g,"").match(/\|/g)||[]).length,4);
  assert.doesNotMatch(T.html(s.replace("|ε","ε")),/border-top/);
});
test("balancing a wrapped numbered heading requires more than a large body font",()=>{
  const {balanceHeading}=load().FulltextTypesetter._test;
  const section={text:"2.3 Preparation of coated samples",size:12,
    lines:[{printBold:true,ai:{role:"paragraph_title"}},{printBold:true}]};
  assert.equal(balanceHeading(section,true),true);
  assert.equal(balanceHeading({...section,lines:[section.lines[0],{}]},true),false);
  assert.equal(balanceHeading({...section,lines:[{printBold:true},{printBold:true}]},true),false);
  assert.equal(balanceHeading({...section,text:"We used only two samples."},true),false);
  assert.equal(balanceHeading({...section,leadStyle:{role:"title"}},false),true);
  assert.equal(balanceHeading({text:"A short paragraph.",size:12,lines:[{},{}]},true),false);
});
test("a complete four-glyph ending leaves the width of earlier rows unchanged",()=>{
  const finish=load().FulltextTypesetter._test.finishParagraph;
  let measures=0;
  const probe={style:{lineHeight:"1.2"},lastElementChild:{textContent:"的厚度。"},
    getBoundingClientRect(){measures++;return {height:48,left:0};},
    ownerDocument:{createRange(){return {selectNodeContents(){},
      getClientRects:()=>[{right:53,width:53,height:12}]};}}};
  assert.equal(finish(probe,249,10,46),"");
  assert.equal(measures,1);
  assert.equal(probe.style.paddingRight,undefined);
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
function referenceTurn(label="Figure 2.") {
  const left=block("The fitted curves and the measured response as a function of frequency are shown in",308,472,2);
  const caption=block("FIG. 1. A measured spectrum and the fitted peaks.",410,650,3,140);
  caption.size=8;
  const middle=block(label+" A weak response was observed at low frequencies. Both samples exhibited a similar",32,601,13);
  const right=block("trend across the entire range of frequencies measured in this experiment.",308,601,2);
  return {left,middle,right,caption,plan:()=>F.plan([page(left,caption),page(middle,right)])};
}
test("a split reference at the next page's left margin must precede its right column",()=>{
  for (const label of ["Figure 2.","Fig. 4.","Table 12."]) {
    const {left,middle,right,caption,plan}=referenceTurn(label), f=plan();
    const [g,h]=f.groups;
    assert.deepEqual(Array.from(g.parts,p=>[p.number,p.index]),[[0,0],[1,0],[1,1]]);
    assert.equal(g.text,[left,middle,right].map(b=>b.text).join(" "));
    assert.equal(g.parts[1].block,middle);
    assert.equal(h.text,caption.text);
    assert.deepEqual(Array.from(f.seams,s=>s.kind),["page","column"]);
    assert.equal(plan().groups[0].text,g.text);
  }
});
test("a real caption or an independent left column cannot be pulled into a page turn",()=>{
  for (const edit of [
    q=>q.left.text=q.left.text.replace("shown in","discussed with"),
    q=>q.middle.leadStyle={role:"caption"},
    q=>q.middle.size=8,
    q=>q.middle.text+=".",
    q=>q.middle.rect[1]-=35,
    q=>q.middle.lines[0].rect[0]+=14,
    q=>q.middle.lines.at(-1).rect[2]-=80,
    q=>q.right.text="Another experiment was performed under the same conditions."
  ]) {
    const q=referenceTurn();
    edit(q);
    const f=q.plan();
    assert.ok(f.groups.some(g=>g.parts.length===1 && g.parts[0].block===q.middle),String(edit));
  }
});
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
test("short parenthesis boxes clear their cap without cutting into a retained row",()=>{
  const base={...line("thickness (d) in Eq. (a)",34,103.74),size:9,
    glyphBoxes:[["(",83,103.74,85.8,111.6],[")",91,103.74,93.8,111.6]]};
  const edge=(l,above=[])=>R.erasureBounds({lines:[...above,l]},[{lines:[l]}])(l)[1];
  const usual=base.rect[1]-.9;
  assert.equal(Math.floor(edge(base)*2.5),256);
  assert.equal(Math.floor(usual*2.5),257);
  for(const c of ["(",")"])
    assert.equal(edge({...base,glyphBoxes:base.glyphBoxes.filter(g=>g[0]===c)}),edge(base));
  for(const extra of [{identifier:true},{tableCell:true},{rotation:90},{equation:true},{ocr:true},
      {glyphBoxes:[]},{glyphBoxes:[["d",84,103.74,89,111.6]]},
      {glyphBoxes:[["(",84,103.74,87,112.74]]},{glyphBoxes:[["(",84,104.3,87,112.16]]}])
    assert.equal(edge({...base,...extra}),usual);
  for(const b of [102.6,103.2,104.1]){
    const above=[{text:"index",rect:[35,94,125,b]}];
    assert.equal(edge(base,above),edge({...base,glyphBoxes:[]},above));
  }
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
test("large body type cannot turn a paragraph or equation definition into a balanced title",()=>{
  const sample=(s,size=12)=>{
    const b=block(s,25,300,4,422);
    b.size=size;b.lines.forEach(l=>l.size=size);
    return b;
  };
  for(const s of ["A calculation is provided. In the experiment we used a second generator.",
      "where a and b are parameters. As shown, the value was consistent.",
      "Another sample underwent measurements in the second set of experiments",
      "Fig. 8. The remaining samples after assembly"]){
    assert.equal(R.titleStyle(sample(s),12),undefined);
  }
  const title=sample("Electrochemical measurements on iron alloy powder",14);
  assert.equal(R.titleStyle(title,12).role,"title");
  title.lines[0].rect[0]+=14;
  assert.equal(R.titleStyle(title,12),undefined);
  const section=sample("2.1 Electrochemical measurements");
  assert.equal(R.titleStyle(section,12).role,"title");
  assert.equal(T.isReferencesHeading("DOI References"),true);
  assert.equal(T.isReferencesHeading("DOI references in electronic publications"),false);
});
test("only provider wraps within an ordinary Chinese clause are soft",()=>{
  const b=block("Two samples were prepared with a different amount of powder.");
  const g={text:b.text,parts:[{block:b}]};
  const unwrap=(s,flow=g)=>F._test.unwrapProse(flow,s);
  assert.equal(unwrap("采用不同含量的粉末制\r\n  备两个样品。"),"采用不同含量的粉末制备两个样品。");
  for(const v of ["不同的样品。\n第二段。","量为\n（1）两次。","方案\n\n另起一段。","• 例子\n• 下一项"])
    assert.equal(unwrap(v),v);
  for(const hint of [{rotation:90},{tableCell:true},{leadStyle:{role:"caption"}},{identifier:true},{keywordRow:true}])
    assert.equal(unwrap("试\n样",{...g,parts:[{block:{...b,...hint}}]}),"试\n样");
  assert.equal(unwrap("试\n样",{...g,text:"test\nexample"}),"试\n样");
});
test("a centred contact strip ends at the final address, never at the following abstract",()=>{
  const lines=[
    line("A. Chen<sup>1</sup>, R. Martin<sup>2</sup>",30,80,260),
    line("<sup>1-2</sup>Research Center, North Industrial Park,",45,94,230),
    line("London, UK",130,107,60),line("<sup>a</sup> a@example.invalid",85,120,150),
    line("Abstract. Here, we prepared a powder.",40,133,240)];
  lines[0].identifier=true;
  const mark=()=>R.centeredContacts(lines,800,new Set());
  const backup=lines[2].rect;lines[2].rect=[28,107,80,116];
  mark();assert.ok(!lines[1].identifier);
  lines[2].rect=backup;
  mark();assert.ok(lines.slice(0,4).every(l=>l.identifier));
  assert.ok(!lines[4].identifier);
});
test("a subscript and an adjacent prime cannot obscure a following English noun",()=>{
  const r="<sub>r</sub>",m=T.maskFormulas("The ε"+r+"″spectrum and μ"+r+"’ - iμ"+r+"” were obtained.");
  assert.match(m.input,/⟦ZFM0⟧ spectrum and ⟦ZFM1⟧ were/);
  assert.equal(m.finish(m.input),"The ε"+r+"″ spectrum and μ"+r+"′ - iμ"+r+"″ were obtained.");
  assert.equal(T.componentPrimes("“μ"+r+"”"),"“μ"+r+"”");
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

test("a title's last atmospheric condition is prose, an adjacent equation is not",()=>{
  const {PDFLayout:P}=load();
  const mark=(formula,size=12.95)=>{
    const a={...line("High temperature behavior of dilute films in 1 atm",40,112,380),size};
    const b={...line(formula,40,128,181),size,equation:true};
    P.markPublicationIdentifiers([a,b],800);
    return b;
  };
  assert.equal(mark("O<sub>2</sub> at 600–750 °C").equation,false);
  assert.equal(mark("O<sub>2</sub> at 600–750 °C").titleContinuation,true);
  assert.equal(mark("T = 600 K").equation,true);
  assert.equal(mark("O<sub>2</sub> at 600–750 °C",9).equation,true);
});
test("adjacent numbered findings support short indented tails, not table rows or references",()=>{
  const a=[line("1. The alloy formed a protective film after",41,91),
    line("300 h of treatment.",54,103,119),line("2. The stable phase developed in cobalt",41,119),
    line("during annealing.",54,131,89)];
  const tails=(cells=new Set(),refs=new Set())=>R.listContinuations(a,cells,refs);
  assert.deepEqual([...tails()].map(b=>b.text).sort(),[a[1].text,a[3].text]);
  assert.equal(tails(new Set([a[1]])).size,0);
  assert.equal(tails(new Set(),new Set([a[0]])).size,0);
  a[2].text=a[2].text.replace("2.","4.");
  assert.equal(tails().size,0);
});
test("a list of contributors belongs to the acknowledgment and stops at a separate address",()=>{
  const title=line("Acknowledgements",147,81,90);
  const a=[title,{...line("The authors thank J. White, H. Ruiz,",48,102),identifier:true},
    {...line("A. Voss and L. Wu",33,114),identifier:true},line("for performing the measurements.",33,126),
    {...line("E-mail: a@example.invalid",33,138),identifier:true}];
  R.thanksProse(a);
  assert.deepEqual(a.slice(1).map(l=>!!l.identifier),[false,false,false,true]);
  a[1].identifier=true;title.text="Affiliations";
  R.thanksProse(a);
  assert.ok(a[1].identifier);
});
test("a repeated author and a local-language footnote remain with the original byline",()=>{
  const fixture=name=>[
    line("ORIGINAL PAPER",44,61,100),
    {...line("Measurements of the intrinsic properties of coatings",44,87,400),size:15},
    {...line("A. Diaz · B. Chen",44,120),identifier:true},
    line("Received: 5 April 2004 / accepted: 9 June 2004",44,150),
    {...line(name,45,684,96),size:8}, {...line("Università di Roma, 00100 Roma, Italy",45,696),size:8}];
  const build=name=>{
    const rows=fixture(name);
    R.publicationHistory(rows,800,new Set());
    R.addressGroups(rows,800,new Set());
    return rows;
  };
  const r=build("A. Diaz");
  assert.ok([0,3,4,5].every(k=>r[k].identifier));
  assert.ok(!build("P. Allen")[4].identifier);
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
  assert.ok(R.strongFace(v(["AdvOTb83ee1dd.B","AdvOT404f8e91.BI","AdvOTb83ee1dd.B+20"])));
  assert.ok(!R.strongFace(v(["AdvOTb83ee1dd.B","AdvOT404f8e91.I"])));
  assert.ok(!R.strongFace(v(["AdvOTb83ee1dd.Bit"])));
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
  assert.match(T.html("√μ̃(ω)/ε̃(ω)"),/μ̃<\/span><\/span><\/span>(?:<span style="[^"]*">)?\(?(?:<\/span>)?<span style="[^"]*font-style:italic">ω<\/span>/);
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

test("retained copy text uses measured advances without a clipping rectangle", () => {
  const place=load().FulltextTypesetter._test.retainedStyle;
  const probe={style:{},getBoundingClientRect:()=>({width:200})};
  const source={rect:[25,90,145,98],size:8};
  const text="DOI: 10.1000/example-A";
  const css=place(probe,source,text,{width:600,height:780});
  assert.equal(probe.textContent,text);
  assert.match(css,/transform:scaleX\(0\.8\)/);
  assert.match(css,/left:25pt;top:90pt/);
  assert.match(css,/white-space:pre;width:max-content/);
  assert.doesNotMatch(css,/overflow:hidden|clip|opacity:0;/);
  assert.doesNotMatch(css,/DOI/);
  assert.deepEqual(source.rect,[25,90,145,98]);
});

test("a collapsed word can expand toward a nearby aligned label, never across cells", () => {
  const place=load().FulltextTypesetter._test.retainedStyle;
  const probe={style:{},getBoundingClientRect:()=>({width:64})};
  const first={rect:[30,50,42,58],size:8,identifier:true,glyphBoxes:[["A",30,50,30,58]]};
  const page={width:600,height:780,lines:[first,{rect:[80,50,200,58]}]};
  const get=(line,p=page)=>Number(place(probe,line,"ARCHIVES",p).match(/scaleX\(([^)]+)\)/)[1]);
  assert.equal(get(first),1);
  assert.equal(get({...first,tableCell:true}),.25);
  assert.equal(get({...first,identifier:false}),.25);
  assert.equal(get({...first,glyphBoxes:[["A",30,50,34,58]]}),.25);
  assert.equal(get(first,{...page,lines:[{rect:[80,67,220,74]}]}),.25);
  assert.equal(get(first,{...page,lines:[{rect:[290,50,330,58]}]}),.25);
  assert.ok(get(first,{...page,lines:[{rect:[68,50,135,58]}]})<38/48);
});

test("copy-only geometry stays on the page and cannot introduce invalid transforms", () => {
  const place=load().FulltextTypesetter._test.retainedStyle;
  const page={width:500,height:750};
  for(const width of [0,Infinity,NaN]){
    const probe={style:{},getBoundingClientRect:()=>({width})};
    const css=place(probe,{rect:[473,746,501,756],size:10},"17 of 21",page);
    assert.match(css,/top:740pt/);
    assert.match(css,/scaleX\(1\)/);
    assert.doesNotMatch(css,/NaN|Infinity/);
    for(const rect of [[NaN,10,20,30],[500,80,560,90],[25,751,50,757],[-30,70,-12,78]])
      assert.equal(place(probe,{rect},"hidden",page),"");
  }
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


test("legacy slots use the actual face and width, with ordinary Latin as a control",()=>{
  const {PDFLayout:P}=load();
  const decode=(fontName,c,w)=>P.legacyGlyph({fontName,c,fontSize:10,rect:[10,10,10+w,20]}).c;
  for(const [family,c,w,value] of [["AdvPSMP11","c",5,"γ"],["AdvPSSym","·",5.52,"×"],
      ["Universal-NewswithCommPi","z",2.22,"·"],["AdvPS3F4C13","c",4,"χ"],
      ["AdvPS3F4C13","G",5,"Γ"],["MathematicalPiOneOblique","b",4,"β"]]){
    assert.equal(decode(family,c,w),value);
    assert.equal(decode("Times-Roman",c,w),c);
  }
  assert.equal(decode("AdvPSMP11","c",4),"c");
  const base=[{c:"2",fontSize:10,rect:[20,13,25,22],baseline:15}];
  const add=x=>P._test.insertPrintedRuns(base,[{start:[x,15],end:[x+3,15],em:10,operator:"]",fontName:"AdvP4C4E74"}]);
  add(31);assert.equal(base.length,1);
  add(25);add(25);assert.equal(base.map(g=>g.c).join(""),"2]");
});

test("phase ratio and lower index share one base, with the prime on its printed side",()=>{
  const bit=(c,x,y)=>[c,x,y,x+4,y+8];
  const pair=()=>[
    {...line("The K<sup>γ</sup>′<sup>/γ</sup>",25,97,39),
     glyphBoxes:[bit("K",44,100),bit("γ",48,97),bit("′",52,97),bit("/",56,97),bit("γ",60,97)]},
    {...line("<sub>X</sub> , K<sup>χ/γ</sup>′",48,97,40),equation:true,
     glyphBoxes:[bit("X",48,104),bit(",",64,100),bit("K",68,100),bit("χ",72,97),bit("/",76,97),bit("γ",80,97),bit("′",84,97)]},
    {...line("<sub>X</sub> values.",72,100,51),glyphBoxes:[bit("X",72,104),bit("v",91,100)]}
  ];
  const ls=pair(),empty=new Set();
  R.joinStacks(ls,empty,empty);
  assert.equal(ls.length,1);
  assert.equal(ls[0].text,"The K<sub>X</sub><sup>γ′/γ</sup>, K<sub>X</sub><sup>χ/γ′</sup> values.");
  assert.ok(!ls[0].equation);
  assert.equal(T.maskFormulas(ls[0].text).input,"The ⟦ZFM0⟧, ⟦ZFM1⟧ values.");
  const a=[line("where K<sup>γ</sup>′<sub>X</sub><sup>/γ</sup> varies",30,31)];
  R.joinStacks(a,empty,empty);
  assert.equal(a[0].text,"where K<sub>X</sub><sup>γ′/γ</sup> varies");
  for(const change of [l=>l.glyphBoxes[0][1]+=8,l=>l.glyphBoxes[0][2]-=9,
      l=>l.tableCell=true,l=>l.text="<sub>X</sub> = 1"]){
    const rows=pair().slice(0,2);change(rows[1]);
    R.joinStacks(rows,empty,empty);assert.equal(rows.length,2);
  }
});

test("a wrapped recipe stays in the paragraph only with a verified element list and verb",()=>{
  const cols=()=>[
    {...line("Fe–9Al–10W, Fe-X (= (Fe–9Al–",41,70,233),equation:true,paragraphEnd:true},
    {...line("10W)<sub>98</sub>X<sub>2</sub>) (X = Ti, V, Nb, Ta, Cr, Mo),",30,82),equation:true},
    line("and further compositions in the same group",30,94),
    line("were prepared by melting.",30,106,135)
  ];
  const rows=cols(),none=new Set();
  R.resolveProse(rows,none,none,[]);
  assert.ok(rows.slice(0,2).every(l=>!l.equation && !l.paragraphEnd));
  for(const change of [v=>v[1].text=v[1].text.replace("Ti","Xz"),v=>v[2].rect[0]+=20,
    v=>v.pop(),v=>v[1].tableCell=true]){
    const ls=cols();change(ls);R.resolveProse(ls,none,none,[]);assert.ok(ls[0].equation);
  }
  const ls=cols();R.resolveProse(ls,none,none,[line("(2)",273,82,12)]);
  assert.ok(ls[0].equation);
});

test("a tightly set byline matches footnote contacts in the same column and dated submission",()=>{
  const front=()=>[
    {...line("Phase transitions in metals",171,92,258),size:24},
    {...line("JohnMillerandAnne-LouWeber",210,119,180),bold:true},
    line("(Submitted 17 May 2001; in revised form 9 January 2002)",160,145,280),
    line("Here we report a new transition.",60,182),
    line("John Miller, Laboratoire de Physique,",60,660),
    line("France. Contact e-mail: a@example.org",60,672),
    line("and Anne-Lou Weber, Université de Paris,",60,684),
    line("Contact e-mail: b@example.org",60,696),
    line("The alloy is stable at room temperature.",60,708)];
  const rows=front();
  R.publicationHistory(rows,800,new Set());
  assert.deepEqual(rows.map(l=>!!l.identifier),[false,true,true,false,true,true,true,true,false]);
  for(const change of [v=>v[1].text+="Smith",v=>v[5].rect[0]=340,v=>v[4].text+=" was measured"]){
    const v=front();change(v);R.publicationHistory(v,800,new Set());
    assert.ok(!v[4].identifier && !v[1].identifier);
  }
});

test("dated citation keys protect continuation columns without absorbing ordinary years or prose",()=>{
  const {PDFLayout:P}=load();
  const rows=[line("1983Kös: J. Smith, Journal of Materials,",40,60),
    line("1983, vol. 2, p. 22.",50,72),line("1985Jan: F. James. 1985, vol. 5,",40,84),line("pp. 10–13.",50,96),
    line("1986Fio: F. Murphy, Journal,",40,108),line("1986, vol. 9, p. 52.",50,120),
    line("Appendix",40,138),line("1987 was a year of rapid progress.",40,150)];
  assert.deepEqual([...P.referenceLines(rows,600,800).kept],rows.slice(0,6));
  for(const l of rows)l.text=l.text.replace(/^\d{4}\p{Lu}\p{Ll}{2}:/u,"1986:");
  assert.equal(P.referenceLines(rows,600,800).kept.size,0);
});

test("disconnected signs, thousands separators, errors and inverse moles form one isolated measurement",()=>{
  const chars=(s,x,y=100,em=10)=>({...line(s,x,y,s.length*4),size:em,
    rect:[x,y,x+s.length*4,y+.9*em],glyphBoxes:[...s].map((c,j)=>[c,x+4*j,y,x+4*j+4,y+.9*em])});
  const build=()=>[chars("−",60),chars("12",64),chars("345",76),chars("±",90),chars("600",96),
    chars(",",72),chars("J·mol",110),chars("1",134,99,6),chars("−",130,99,6)];
  const rows=build(),none=new Set();
  rows.push(chars("Another column",254));
  R.joinStacks(rows,none,none);
  assert.equal(rows.length,2);
  assert.equal(rows[0].text,"−12,345±600J·mol<sup>−1</sup>");
  assert.ok(rows[0].equation && rows[0].glyphBoxes.length===18);
  assert.equal(rows[1].text,"Another column");
  for(const mutate of [a=>a[1].identifier=true,a=>a[6].tableCell=true,
      a=>a[1]=chars("A",64),a=>a[7]=chars("1",134),a=>a.push(chars("and",139))]){
    const v=build();mutate(v);R.joinStacks(v,none,none);
    assert.ok(v.length>=8 && !v.some(l=>l.measurementDisplay));
  }
});
test("thermal limits painted out of order return to a unique inline argument",()=>{
  const glyph=(c,x,y,w=4,h=8)=>[c,x,y,x+w,y+h];
  const loose=(c,x,y,h=4)=>({...line(c,x,y,3),size:h,rect:[x,y,x+3,y+h],glyphBoxes:[glyph(c,x,y,3,h)]});
  const make=()=>[{...line("The increments, (i), are known.",20,100,160),
    glyphBoxes:[glyph(",",72,100),glyph("(",96,100),glyph("i",100,100),glyph(")",104,100)]},
    {...line("H<sub>T</sub>",80,100,12),glyphBoxes:[glyph("H",80,100,7),glyph("T",87,104,4,6)]},
    loose("T",87,98,6),loose("0",91,106),loose("1",91,100)];
  const list=make(),none=new Set();
  R.joinStacks(list,none,none);
  assert.equal(list.length,1);
  assert.equal(list[0].text,"The increments, H<sub>T₀</sub><sup>T₁</sup>(i), are known.");
  const f=T.maskFormulas(list[0].text);
  assert.equal(f.input,"The increments, ⟦ZFM0⟧, are known.");
  assert.equal(f.finish(f.input),list[0].text);
  for(const mutate of [a=>a[0].text+=" and again (i)",a=>a[0].glyphBoxes[1][1]+=10,
      a=>a[1].tableCell=true,a=>a[4]=loose("2",91,103)]){
    const rows=make();mutate(rows);R.joinStacks(rows,none,none);
    assert.equal(rows.length,5);
  }
});

test("links for a printed list of figure, table and equation numbers follow only the printed members",()=>{
  const sentence="如图11、12、13、14、15、16所示。对比图13和图11。见表10、11和12及式（2）、（3）和（4）。";
  const taken=[];
  for(const [id,printed] of [["Fig. 11","图11"],["Fig. 12","12"],["Fig. 13","13"],
      ["Fig. 14","14"],["Fig. 15","15"],["Fig. 16","16"],["Fig. 13","图13"],["Table 12","12"],["Eq. (4)","（4）"]]){
    const hit=H.matchLinkInTranslation(id,sentence,taken);
    assert.ok(hit,id);
    assert.equal(sentence.slice(hit.start,hit.end),printed);
    taken.push([hit.start,hit.end]);
  }
  assert.equal(H.matchLinkInTranslation("Fig. 13",sentence,taken),null);
  for(const s of ["图11–16，13 GHz","图11、12和13.2","图11，13 nm","图11、12、[13]","图11，130","参见表11、12、13。","图11，13%","图11和12，13 dB"]){
    assert.equal(H.matchLinkInTranslation("Fig. 13",s),null,s);
  }
  assert.ok(H.matchLinkInTranslation("4","式(2)、(3)和(4)",[],"","D:S:deqn4"));
  assert.equal(H.matchLinkInTranslation("4","式(2)、(3)和4",[],"","D:S:deqn4"),null);
});
test("an open reference, an indented phase phrase and a split concentration stay in their sentences",()=>{
  const a=block("The observation was confirmed at the second temperature (Fig.",32,60,1);
  assert.ok(R.softBreak(a,line("12) but not in the shortest cycle.",32,72)));
  assert.ok(!R.softBreak(a,line("12) but not in the shortest cycle.",32,85)));
  assert.ok(!R.softBreak(a,line("12. An independent statement.",32,72)));
  assert.ok(!R.softBreak(block("The study is complete.",32,60,1),line("12) First step.",32,72)));
  const b=block("The coefficient varies in the second sample. The",44,60,1,232);
  assert.ok(R.softBreak(b,line("γ′ former elements increase the temperature.",32,72)));
  assert.ok(!R.softBreak(b,line("γ′ former elements increase the temperature.",60,72)));
  const tail="containing less than 0.05%";
  const joined=F.plan([first(tail),next("Hf, whereas in shorter cycles this observation was reversed.")]);
  assert.equal(joined.groups.length,1);
  assert.equal(F.plan([first(tail),next("Xx, whereas in shorter cycles this observation was reversed.")]).groups.length,2);
});

test("a retry protects real references beside indexed symbols and rejects a guess or reordered label",()=>{
  const g=V.citationGuard("At 1.5 K ⟦ZFM8⟧ [2–5] was stable [7,8] in the second test [7,8].");
  assert.equal(g.input,"At 1.5 K ⟦ZFM8⟧ ⟦ZFM9⟧ was stable ⟦ZFM10⟧ in the second test ⟦ZFM11⟧.");
  const good="在1.5 K时⟦ZFM8⟧ ⟦ZFM9⟧稳定⟦ZFM10⟧，第二次试验亦然⟦ZFM11⟧。";
  assert.equal(g.restore(good),"在1.5 K时⟦ZFM8⟧ [2–5]稳定[7,8]，第二次试验亦然[7,8]。");
  for(const bad of [good.replace("1.5","15"),good.replace("ZFM11","ZFM10"),
      good.replace("⟦ZFM8⟧",""),good+"[2]",good+"⟦ZFM12⟧",good.replace("⟦ZFM9⟧","[2–5]"),
      good.replace("ZFM10","ZFMxx").replace("ZFM11","ZFM10").replace("ZFMxx","ZFM11")])
    assert.equal(g.restore(bad),null,bad);
  assert.equal(V.citationGuard("No reference to an index ⟦ZFM7⟧ in this test."),null);
});

test("script overhangs use the same small outer gap in measurement, print and partial links",()=>{
  const doc={createTextNode:nodeValue=>({nodeValue}),createElementNS:(_,tag)=>({
    tag,style:{},children:[],appendChild(n){this.children.push(n);}
  })};
  const css=n=>n.children?[n.style.cssText,...n.children.flatMap(css)].filter(Boolean):[];
  for(const [s,rule]of [
    ["厚度为3 mm的SiC<sub>f</sub>–SiC陶瓷。","margin-right:.10em"],
    ["磁场H<sub>eff</sub>有贡献。","margin-right:.02em"],
    ["作者Smithoff<sup>98,102</sup>指出。","margin-left:.10em"],
    ["由√(ρ/(πμ<sub>0</sub>μ<sub>r</sub>f))计算。","margin-left:.19em"],
    ["分配系数K<sub>X</sub><sup>β/γ</sup>显示。","padding-left:.075em"]
  ]){
    const root=doc.createElementNS("","div");root.ownerDocument=doc;
    const seg=[];T.setContents(root,s,null,null,seg);
    const html=T.html(s),plain=T.printedPlain(s),after=plain.length-1;
    assert.equal(css(root).filter(x=>x.includes(rule)).length,1);
    assert.equal(html.split(rule).length,2);
    assert.equal(html.replace(/<[^>]+>/g,""),seg.map(z=>z.node.nodeValue).join(""));
    assert.equal(seg.at(-1).end,plain.length);
    const edges=[{start:after,end:after+1,linkKey:"after"}],id=plain.indexOf("98");
    if(id>=0)edges.push({start:id,end:id+2,linkKey:"first"},{start:id+3,end:id+6,linkKey:"second"});
    const linked=H.decorateBlockHTML(s,edges);
    assert.equal(linked.split(rule).length,2);
    assert.match(linked,/link\/after">。<\/a>/);
    if(id>=0){assert.match(linked,/link\/first">98<\/a>/);assert.match(linked,/link\/second">102<\/a>/);}
    if(rule.includes("padding"))assert.match(html,/vertical-align:\.55em/);
    if(rule.includes(".19"))assert.match(html,/margin-left:\.19em;margin-right:\.18em/);
  }
});
test("script margins stay off separated runs, ordinary powers and charge pairs",()=>{
  for(const s of ["作者Stoff<sup>47</sup>说。","f<sup>1</sup>","f <sup>98</sup>",
    "C<sub>f</sub>/SiC","C<sub>f</sub> –SiC","H<sub>eff</sub><sup>2+</sup>",
    "SiO<sub>2</sub>有","ε<sub>0</sub>f","√(af)","K<sub>X</sub><sup>3+</sup>"])
    assert.doesNotMatch(T.html(s),/margin-(?:left|right):\.(?:10|19|02)em|padding-left:\.075em/);
});

test("a negative index keeps each combining macron on its own digit, including linked runs",()=>{
  const doc={createTextNode:nodeValue=>({nodeValue}),createElementNS:()=>({style:{},appendChild(){}})};
  for(const [s,digits] of [
    ["空间群Pm3\u0304 m中，见文献[9]。","3"],
    ["Fm3\u0304m，见文献[9]。","3"],
    ["晶面(1\u030421\u03040)、(112\u03040)、(21\u03041\u03040)及{21\u03041\u03040}，见文献[9]。","1121111"],
    ["沿[1\u0304\u20091\u0304\u00a00]方向，见文献[9]。","11"]
  ]){
    const html=T.html(s);
    assert.equal(html.replace(/<[^>]+>/g,""),s);
    assert.equal(html.split("margin-top:-.17em").length-1,digits.length);
    assert.equal(Array.from(html.matchAll(/grid-area:1\/1">(\d)<\/span><span [^>]+>\u0304<\/span>/gu),m=>m[1]).join(""),digits);
    const seg=[];T.setContents({ownerDocument:doc,appendChild(){}},s,null,null,seg);
    assert.equal(seg.map(x=>x.node.nodeValue).join(""),s);
    for(const part of seg)assert.equal(s.slice(part.start,part.end),part.node.nodeValue);
    const i=s.indexOf("[9]");
    const linked=H.decorateBlockHTML(s,[{start:i,end:i+3,linkKey:"after-bar"}]);
    assert.match(linked,/link\/after-bar">\[9\]<\/a>/);
    assert.equal(linked.replace(/<[^>]+>/g,""),s);
  }
});
test("macrons outside crystal indices stay on the original run",()=>{
  for(const s of ["ρ\u0304 = 3.5 g/cm³","123\u0304 m","3\u0304 GHz","1.2\u0304 kPa","x<sub>123\u0304</sub>",
      "10<sup>3\u0304</sup> Hz","(12\u0304)","[123\u0304}","(12\u0304\u03020)"]){
    const html=T.html(s);
    assert.doesNotMatch(html,/margin-top:-\.17em/);
    assert.equal(html.replace(/<[^>]+>/g,""),T.printedPlain(s));
  }
  const earlier=T.html("(1\u030510)晶面");
  assert.match(earlier,/margin-top:-\.08em/);
  assert.match(earlier,/\u0305/);
});

test("a complete numeric quotient belongs to its equation and does not pull in a unit or ID",()=>{
  const labels=s=>Array.from(T.presentation(s)).filter(p=>p.math).map(p=>p.pieces.map(q=>q.text).join(""));
  for(const q of ["n = 1∕3","p= 1∕3","k = 12∕37","12.5∕24.8"]){
    for(const s of [q,"其中"+q+"，其余不变。"]){
      const unit=s===q ? q.split(" ").at(-1) : q;
      assert.ok(labels(s).some(x=>x.includes(unit)),s);
      assert.equal(T.html(s).split("margin:0 .09em").length,2);
    }
  }
  for(const s of ["ID:AB12∕34X","P-2187∕3804","doi:10.1234∕56","H∕m","kW∕m2","12∕34∕56"])
    assert.ok(!labels(s).some(x=>/^\d+∕\d+$/.test(x)),s);
});
test("a division slash keeps its code and an indexed Greek variable stays with its opener",()=>{
  const doc={createTextNode:nodeValue=>({nodeValue}),createElementNS:()=>({
    style:{},children:[],appendChild(n){this.children.push(n);}
  })};
  const css=n=>n.children?[n.style.cssText,...n.children.flatMap(css)].filter(Boolean):[];
  for(const [s,rule,n] of [
    ["式(2)的2∕3和1∕3因子[9]。","margin:0 .09em",2],
    ["kT<sub>c</sub>=2∕3Jγ[9]。","margin:0 .09em",1],
    ["μ<sub>r</sub>″(μ<sub>r</sub>′)<sup>−2</sup>f<sup>−1</sup>[9]。","margin-left:.05em",1],
    ["ε<sub>r</sub>″(ε′<sub>r</sub>)<sup>−2</sup>的变化见[9]。","margin-left:.05em",1]
  ]){
    const root=doc.createElementNS();root.ownerDocument=doc;
    const parts=[];T.setContents(root,s,null,null,parts);
    const plain=T.printedPlain(s),html=T.html(s);
    assert.equal(css(root).filter(x=>x.includes(rule)).length,n);
    assert.equal(html.split(rule).length-1,n);
    assert.equal(html.replace(/<[^>]+>/g,""),plain);
    assert.equal(parts.map(p=>p.node.nodeValue).join(""),plain);
    for(const p of parts)assert.equal(plain.slice(p.start,p.end),p.node.nodeValue);
    const start=plain.indexOf("[9]"),spans=[{start,end:start+3,linkKey:"after-math"}];
    if(plain.includes("∕")){
      const at=plain.indexOf("∕");
      spans.push({start:at,end:at+1,linkKey:"division"});
    }else assert.match(html,/white-space:nowrap">\(<span style="[^"]*font-style:italic;margin-left:\.05em">/);
    const linked=H.decorateBlockHTML(s,spans);
    assert.equal(linked.split(rule).length-1,n);
    if(plain.includes("∕"))assert.match(linked,/link\/division">∕<\/a>/);
    assert.match(linked,/link\/after-math">\[9\]<\/a>/);
    assert.equal(linked.replace(/<[^>]+>/g,""),plain);
  }
});
test("no extra spacing on baseline units, nonnumeric slashes, script indices or fullwidth openers",()=>{
  for(const s of ["ID:AB12∕34X","P-2187∕3804","doi:10.1234∕56","12∕34∕56","2/3","2 ∕ 3","r ∕= 0","H∕m","3∕x","x∕3","x<sub>1∕3</sub>","y<sup>2∕3</sup>",
      "(μ)","（μ<sub>r</sub>′）","(H<sub>a</sub><sup>2</sup>)","ε<sub>r</sub>′"])
    assert.doesNotMatch(T.html(s),/margin:0 \.09em|margin-left:\.05em/);
});

test("phase ratios and paired temperature bounds share a slot, ordinary citations remain separate",()=>{
  for(const s of ["K<sub>X</sub><sup>γ′/γ</sup>","K<sub>Cr</sub><sup>χ/γ′</sup>",
      "K<sub>X</sub><sup>i/j</sup>","H<sub>T₀</sub><sup>T₁</sup>"]){
    const html=T.html(s);
    assert.match(html,/display:inline-grid/);
    assert.equal(html.replace(/<[^>]+>/g,""),T.plain(s));
    assert.ok(html.indexOf("<sub")<html.indexOf("<sup"));
  }
  for(const s of ["K<sub>X</sub><sup>32</sup>","K<sub>1</sub><sup>2/3</sup>",
      "O<sub>2</sub><sup>−</sup>","Al<sub>2</sub><sup>18</sup>"])
    assert.doesNotMatch(T.html(s),/display:inline-grid/);
});
test("conjunctions between phases are prose even at a wrapped hyphen",()=>{
  const L=load().PDFLayout;
  for(const [left,right,gap] of [
    ["γ-","and γ′-phases were measured."," "],["α′-","or ε-martensite appeared."," "],
    ["100-","and 300-nm particles are shown."," "],["film-","or flake-shaped particles."," "],
    ["γ-","γ′ boundaries were examined.",""],["NR-","β-MnO<sub>2</sub> in the series.",""],
    ["Cu-","based coating was obtained.",""],["X-","ray analysis was used.",""],
    ["<sup>18</sup>O<sub>2</sub>-","enriched oxygen was supplied.",""]
  ]){
    const start="The results for the specimens containing "+left;
    assert.equal(T.wrappedDash(start,right),gap,start);
    const rows=[{...line(start,32,80),dehyphenate:true},line(right,32,92,202)];
    const blocks=L.groupsForPage(rows,600,800,new Set());
    assert.equal(blocks.length,1,start);
    assert.equal(blocks[0].text,start+gap+right,start);
  }
  for(const [left,right] of [["pre-","pared powder"],["operat-","or efficiency"],
    ["FeN-","i powder"],["Me-","thod"],["work-","ing distance"],["α","and β phases"]])
    assert.equal(T.wrappedDash(left,right),undefined);
  const s="Disordered samples containing γ-",v="and γ′-phases were investigated by XRD.";
  const a=first(s),b=next(v);
  a.layout.blocks.at(-1).lines.at(-1).dehyphenate=true;
  const flow=F.plan([a,b]);
  assert.ok(flow.groups.some(g=>g.text.includes(s+" "+v)));
});

test("a decimal gap needs another two matching quantities, with the same unit and precision",()=>{
  const label="The measured moment (M<sub>s</sub>) is 104. 3 emu/g for A, 106.5 emu/g for B and 109.7 emu/g for C.";
  assert.equal(T.joinMeasuredDecimals(label),label.replace("104. 3","104.3"));
  for(const text of [
    "The pH was 7. 5 mL of water was added to 4.5 mL and 3.5 mL of buffer.",
    "The pH range was 1.0–2. 5 mL of HCl was combined with 2.5 mL and 3.0 mL.",
    "The number of specimens was 3. 5 mm plates were annealed to 4.3 mm and 4.0 mm.",
    "The valence was x<sub>0</sub> = 2. 5 mL of water was added to 3.0 mL and 4.2 mL.",
    "The sample size was 3. 5 mg for the control, 2.5 mg for A and 4.2 mg for B were used.",
    "The oxidation state was 3. 5 mg for the control, 2.5 mg for A and 4.2 mg for B were used.",
    label.replace("for B","in B"),label.replace("A,","A. We also used"),
    label.replace("104.","−104."),label.replace("104.","+104.")])
    assert.equal(T.joinMeasuredDecimals(text),text);
  const a="The response is 126. 5 emu/g in A, 135.2 emu/g in B, and 142.8 emu/g in C.";
  const b="The film contains 0.3 ∼ 1.1 at.% C, 0.5 ∼ 1.2 at.% N, and 0.1 ∼ 0 .7 at.% O.";
  assert.equal(T.joinMeasuredDecimals(a),a.replace("126. 5","126.5"));
  assert.equal(T.joinMeasuredDecimals(b),b.replace("0 .7","0.7"));
  const L=load().PDFLayout;
  const lines=[line("The response is 126. 5 emu/g in A, 135.2 emu/g in B,",36,80),
    line("and 142.8 emu/g in C.",36,92,113)];
  const out=L.groupsForPage(lines,600,800,new Set());
  assert.equal(out[0].text,T.joinMeasuredDecimals(a));
  assert.equal(lines[0].text.includes("126. 5"),true);
  for(const s of ["1. 15 at.% of Cr, 0.7 at.% of Mn and 0.3 at.% of Ni.",
      "Figure 2. 3 nm grains, 4.7 nm and 5.8 nm grains.",
      "The mixture ratio was 1:0.5:2.5. 300 ml of water was then added.",
      a.replace("135.2","135.20"),a.replace("135.2 emu/g","135.2 emu"),
      a.replace("126. 5","126. 5<sup>2</sup>"),a.split(", and")[0],
      b.replace("0.1 ∼","0.11 ∼"),"In Table 1. 5 nm, 4.2 nm and 3.5 nm were measured."])
    assert.equal(T.joinMeasuredDecimals(s),s);
});

test("a wrapped number retains its printed dash for every kind of prose seam",()=>{
  const L=load().PDFLayout;
  for(const [left,right] of [["4.19-","6.45 GPa within the same temperature range."],
    ["Fe-","20.5Al-18Cr materials in the next experiment."],
    ["Fe-","3d, Co-3d, and O-2p orbitals in the valence band."],
    ["pp. 211-","224 and the following discussion."],
    ["a value of -","0.8 V and a peak at room temperature."],
    ["α<sub>1</sub>-","phase particles in a solid solution."]]){
    const s="These observations agree with the results for "+left;
    const rows=[{...line(s,32,80),dehyphenate:true},line(right,32,92,202)];
    const blocks=L.groupsForPage(rows,600,800,new Set());
    assert.deepEqual(Array.from(blocks,b=>b.text),[s+right]);
    const a=first(s),b=next(right);
    a.layout.blocks.at(-1).lines.at(-1).dehyphenate=true;
    const flow=F.plan([a,b]);
    assert.ok(flow.groups.some(g=>g.text.includes(s+right)),flow.groups.map(g=>g.text).join("|"));
  }
});

test("numeric locants, dimensions and alloy variables are distinct from word division",()=>{
  const L=load().PDFLayout;
  for(const [left,right] of [["Mn-(8-y)Ti-7Mo-","yX and Mn-8Ti-(7-y)Mo-yX alloys."],
    ["Mn-8Ti-(7-","y)Mo-yX alloys were measured."],["6-","mm-diameter powder particles."],
    ["1-","μm diamond paste for polishing."],["3-","D analysis of the material."],
    ["FeCo5-","BMG samples with the same shape."],["La(NO<sub>3</sub>)<sub>3</sub>-","ACNT/PVC composites."],
    ["PbO-B<sub>2</sub>O<sub>3</sub>-","based glass."],["MK-3-","trimethoxysiloxane polymer."]]){
    const s="The results are shown for the samples of "+left;
    const rows=[{...line(s,32,80),dehyphenate:true},line(right,32,92,202)];
    assert.deepEqual(Array.from(L.groupsForPage(rows,600,800,new Set()),b=>b.text),[s+right]);
  }
  for(const [a,b] of [["FeN-","i powder"],["equilib-","rium"],["utili-","zation"],
    ["H<sub>2</sub>-","O<sub>2</sub>"],["Fe<sub>44-</sub>","Co<sub>44</sub>"],
    ["pre-","<sup>32</sup>"],["4\u00ad","5 units"],["3","4 units"]])
    assert.equal(T.wrappedDash(a,b),undefined,a);
  assert.equal(T.wrappedDash("10<sup>-</sup>","<sup>3</sup> mol"),"");
  assert.equal(T.wrappedDash("O<sup>-</sup>","was identified.")," ");
});

test("a broken indexed formula needs repeated, unopposed evidence on actual source lines",()=>{
  const a="Fe<sub>3</sub>",b="O<sub>4</sub>",solid=a+b,hyphen=a+"-"+b;
  function sample(left,right,joined,proof,flag=true){
    const host=block("The result is "+joined+".",32,60,2);
    host.lines=[{...line("The result is "+left,32,60),dehyphenate:flag},line(right+".",32,72)];
    const evidence=proof.map((v,i)=>typeof v==="string" ? block("Another specimen contains "+v+".",32,120+30*i,1) :
      {...block(v.text,32,120+30*i,1),...v.flags});
    const row=page(host,...evidence),before=JSON.stringify([row.texts,host.lines,host.text]);
    const group=F.plan([row]).fragments[0][0].group;
    assert.equal(JSON.stringify([row.texts,host.lines,host.text]),before);
    return group.text;
  }
  const wrap=proof=>sample(a+"-",b,hyphen,proof);
  assert.equal(wrap([solid,solid]),"The result is "+solid+".");
  for(const proof of [[],[solid],[solid+" "+solid],[solid,solid,hyphen],
        [solid,solid,a+"–"+b],["Co"+solid,"Co"+solid]])assert.equal(wrap(proof),"The result is "+hyphen+".");
  for(const e of [{text:"Keywords: magnetic specimen "+solid+"."},
    {text:solid+"; "+solid+"."},{text:"Label for specimen "+solid+".",flags:{keywordRow:true}},
    {text:"Label for specimen "+solid+".",flags:{panelLabel:true}},
    {text:"Label for specimen "+solid+".",flags:{tableCell:true}}])
    assert.equal(wrap([e,e]),"The result is "+hyphen+".");
  assert.equal(sample(a+"-",b,hyphen,[solid,solid],false),"The result is "+hyphen+".");
  assert.equal(sample("B2-","structured","B2structured",["B2-structured","B2-structured"]),
    "The result is B2-structured.");
  assert.equal(sample("B2-","structured","B2structured",["B2-structured"]),"The result is B2structured.");
});

test("only prose at the boundaries of a scripted formula reaches the service",()=>{
  const z="⟦ZFM0⟧",z1="⟦ZFM1⟧";
  for(const [input,masked,term] of [
    ["The α′- and ε-martensite phases.","The "+z+"- and "+z1+"-martensite phases.","α′"],
    ["For γand γ′-phases.","For "+z+" and "+z1+"-phases.","γ"],
    ["From γ′-to the γ-phase.","From "+z+" to the "+z1+"-phase.","γ′"],
    ["The behavior ofFeCo@SiO<sub>2</sub>.","The behavior of "+z+".","FeCo@SiO<sub>2</sub>"],
    ["Near the high-ε′ end.","Near the high-"+z+" end.","ε′"],
    ["The low-μ″ side.","The low-"+z+" side.","μ″"]
  ]){
    const mask=T.maskFormulas(input);
    assert.equal(mask.input,masked,input);
    assert.equal(mask.restore(z,z),term);
  }
  const raw="The <sup>16</sup>O<sub>2</sub>enriched gas.";
  assert.match(T.maskFormulas(raw).input,/⟧ enriched gas\.$/u);
  for(const raw of ["ofQq@SiO<sub>2</sub>","C<sub>ofFeO</sub>","aofFeCo@SiO<sub>2</sub>"])
    assert.doesNotMatch(T.maskFormulas("Test "+raw+".").input,/ of ⟦/);
  assert.equal(T.maskFormulas("For γ-to test.").restore(z,z),"γ-to");
});

test("lines outside the grid stay with side captions and notes while neighboring cells stay untouched",()=>{
  const L=load().PDFLayout;
  const grid=(left,y)=>Array.from({length:4},(_,k)=>[left,285,389,495].map((x,i)=>
    ({...line(k ? String(10*k+i) : ["Sample","Area","Value","Size"][i],x,y+k*13,44),paragraphEnd:true}))).flat();
  const make=(tail,side=true,flag=false)=>{
    const first={...line("Table 2 Structural properties",40,74,125),paragraphEnd:true};
    const next={...line(tail,40,87,98),paragraphEnd:true,ruledCell:flag};
    const cells=grid(side?185:40,85);
    const groups=L.groupsForPage([first,next,...cells],600,800,new Set(),[{role:"table",score:.92,rect:[side?179:37,80,554,141]}]);
    assert.ok(cells.every(l=>l.tableCell));
    return groups.some(b=>b.lines.includes(first)&&b.lines.includes(next));
  };
  assert.ok(make("of porous samples"));
  assert.ok(!make("Type of alloy"));
  assert.ok(!make("of porous samples",false));
  assert.ok(!make("of porous samples",true,true));
  const label=line("Table 3 Summary of measurements",40,74,484);
  const a=line("B, flux density; T, temperature; H, applied field; λ,",40,141,507);
  const b={...line("magnetostriction; x, concentration.",40,153,193),paragraphEnd:true};
  const cells=grid(40,85);
  const groups=L.groupsForPage([label,...cells,a,b],600,800,new Set());
  assert.ok(cells.every(l=>l.tableCell));
  assert.ok(groups.some(g=>g.lines.includes(a)&&g.lines.includes(b)));
});

test("the last short word in prose does not become a cell of the adjacent table",()=>{
  function check(exception={}){
    const {PDFLayout:L}=load();
    const grid=Array.from({length:3},(_,i)=>[39,118,188,251].map((x,j)=>({
      ...line(String(i*10+j),x,80+12*i,24),size:9,paragraphEnd:true
    }))).flat();
    const prev=line("The thicker layer contains many more small metal",303,92,246);
    const last={...line("particles.",303,104,59),paragraphEnd:true,...exception};
    const next=line("The results below confirm these trends.",316,116,233);
    const groups=L.groupsForPage([prev,last,next,...grid],600,800,new Set(),
      [{role:"table",score:.92,rect:[35,75,280,115]}]);
    assert.ok(grid.every(l=>l.tableCell));
    return groups.some(b=>b.text.endsWith("metal particles.") && b.lines.at(-1)===last);
  }
  assert.ok(check());
  assert.ok(!check({ruledCell:true}));
});

test("a subsection below a full-width grid remains separate from its following prose",()=>{
  const L=load().PDFLayout;
  const label=line("Table 4 Powder types and concentrations",36,60,451);
  const cells=Array.from({length:5},(_,k)=>[36,165,310,415,500].map((x,j)=>
    ({...line(String(k+j/10),x,78+11*k,40),size:9,paragraphEnd:true}))).flat();
  const sub={...line("2.4. Sample preparation",310,149,95),paragraphEnd:true};
  const body=line("The specimens were prepared in the laboratory by pressing the powder",323,170,233);
  const groups=L.groupsForPage([label,...cells,sub,body],600,800,new Set());
  assert.ok(cells.every(l=>l.tableCell));
  assert.ok(groups.some(g=>g.lines.length===1 && g.lines[0]===sub));
  assert.ok(groups.some(g=>g.lines.includes(body)));
});

test("a variable object and a cited surname can finish outside the main text line",()=>{
  const L=load().PDFLayout;
  function result(before,tail,patch={}){
    const a=line(before,39,92),b={...line(tail,39,104,43),paragraphEnd:true,equation:true,...patch};
    const blocks=L.groupsForPage([a,b],600,800,new Set());
    return blocks.find(g=>g.lines.includes(a) && g.lines.includes(b))?.text;
  }
  const a="In the final solution the predicted value is proportional";
  const b="to m<sub>0</sub>.";
  assert.equal(result(a,b),a+" "+b);
  assert.match(result("The oxidation sequence was first described by Martin","et al.<sup>32–34</sup>"),/Martin et al\.<sup>32–34<\/sup>$/);
  for(const patch of [{ruledCell:true},{mathFontRatio:.6},{ai:{role:"formula"}},{rect:[84,104,124,113]}])
    assert.equal(result(a,b,patch),undefined);
  assert.equal(result("The predicted value can be obtained from",b),undefined);
  assert.equal(result(a,"m<sub>0</sub> = m(t)."),undefined);
});

test("a chemical mixture bracketed by percentages and a ratio is prose, products at temperature are not",()=>{
  const L=load().PDFLayout;
  function join(tail,overrides={}){
    const a=line("The dense pellets were coated with a mixture of 8%",38,110);
    const b={...line(tail,38,122),equation:true,...overrides};
    const c=line("2:1 ratio, then stored in a dry chamber.",38,134,173);
    const blocks=L.groupsForPage([a,b,c],600,800,new Set());
    return blocks.find(g=>[a,b,c].every(l=>g.lines.includes(l)))?.text;
  }
  const row="Na<sub>2</sub>SO<sub>4</sub> + 92% Al<sub>2</sub>O<sub>3</sub>/SiO<sub>2</sub> in";
  const s=join(row);
  assert.ok(s?.includes("8% "+row+" 2:1 ratio"));
  const {input}=T.maskFormulas(s);
  assert.match(input,/8% ⟦ZFM\d+⟧ \+ 92% ⟦ZFM\d+⟧ in 2:1 ratio/);
  assert.equal(join(row,{identifier:true}),undefined);
  assert.equal(join(row.replace(" + "," → ")),undefined);
  assert.equal(join("2Li<sub>2</sub>SiO<sub>3</sub>(g) + C at 1023 K"),undefined);
});

test("parenthesized equation references wrapped after eqn stay with the sentence",()=>{
  const L=load().PDFLayout;
  const a=line("Loss was estimated using the following equations (eqn",44,56);
  const b={...line("(3) and (4)).<sup>12,13</sup>",44,68,79),paragraphEnd:true};
  const groups=L.groupsForPage([a,b],600,800,new Set());
  assert.ok(groups.some(g=>g.text.endsWith("(eqn (3) and (4)).<sup>12,13</sup>") && g.lines.includes(b)));
});

test("a short noun with e.g. above a numbered reaction belongs to the prose",()=>{
  const L=load().PDFLayout;
  const a=line("The metal was produced by reaction with sodium",42,80);
  const b={...line("fluorides, e.g.",42,92,65),paragraphEnd:true};
  const reaction={...line("NaF + HCl → NaCl + HF",49,104,141),equation:true};
  const tag={...line("(6)",266,104,16),equation:true};
  const groups=L.groupsForPage([a,b,reaction,tag],600,800,new Set());
  assert.ok(groups.some(g=>g.text.endsWith("sodium fluorides, e.g.") && g.lines.includes(b)));
  assert.ok(!groups.some(g=>g.lines.includes(reaction) || g.lines.includes(tag)));
  assert.ok(reaction.equation && tag.equation);
});

test("commas surrounding a numbered display leave one separator and preserve the reference",()=>{
  const a=block("According to the following equation,<sup>10</sup>",36,50,2);
  const b=block(", it follows that air is absorbed.",36,96,2);
  const band={eqRect:[73,77,193,90],number:"(1)"};
  const results=["根据以下方程，<sup>10</sup>","，可知空气被吸收。"];
  const unchanged=results.join("|");
  function render(first=a,second=b,bands=[band],accept=true,words=results){
    const plan=C.plan({blocks:[first,second],displayBands:bands},words,{
      place:(block,text)=>accept || !text.startsWith("可") ? "display:block" : null
    });
    return plan.translations.join("|");
  }
  assert.equal(render(),"根据以下方程，<sup>10</sup>|可知空气被吸收。");
  assert.equal(render({...a,text:"The value,"}),unchanged);
  assert.equal(render(a,{...b,text:"the expression follows."}),unchanged);
  assert.equal(render(a,block(b.text,330,96,2)),unchanged);
  assert.equal(render(a,b,[{...band,number:""}]),unchanged);
  assert.equal(render(a,b,[band,band]),unchanged);
  assert.equal(render(a,b,[band],false),unchanged);
  for(const words of [["如式所示","，可知空气被吸收。"],["根据方程，",", 2.12 V。"],
                      ["According to the equation,",", this is true."]])
    assert.equal(render(a,b,[band],true,words),words.join("|"));
  assert.equal(results.join("|"),unchanged);
});

test("a stranded stop can return across an unnumbered parenthetical display without changing either clause",()=>{
  const before=block("An additional reaction",36,50,2);
  const after=block("was found. A different specimen was tested.",36,96,2);
  const band={eqRect:[73,77,193,90],physicalLatex:"(A+B=C)"};
  const results=["发现了另一个反应","。接着测试了另一份样品。"];
  const arrange=(b=band,other=after,accept=true)=>C.plan({blocks:[before,other],displayBands:[b]},results,
    {place:(block,text)=>!accept && text.endsWith("应。")?null:"display:block"}).translations.join("|");
  assert.equal(arrange(),"发现了另一个反应。|接着测试了另一份样品。");
  assert.equal(arrange({...band,number:"3"}),results.join("|"));
  assert.equal(arrange({...band,physicalLatex:"A+B=C"}),results.join("|"));
  assert.equal(arrange(band,block(after.text,330,96,2)),results.join("|"));
  assert.equal(arrange(band,after,false),results.join("|"));
  assert.deepEqual(results,["发现了另一个反应","。接着测试了另一份样品。"]);
});

test("lists of alloys, paired temperatures, reagent formulas and temper labels continue their source sentences",()=>{
  function count(start,next,shift=0,length=239) {
    const a={...line(start,30,188,239),paragraphEnd:shift>0};
    return load().PDFLayout.groupsForPage([a,line(next,30+shift,200,length)],600,800,new Set()).length;
  }
  assert.equal(count("2. Adding rare earth elements led to the formation of","(Fe, Cr, Mn, Ce) oxides in the coating.",13,226),1);
  assert.equal(count("2. Adding rare earth elements led to the formation of","(Fe, Qq, Mn, Ce) oxides in the coating.",13,226),2);
  assert.equal(count("1. A lower rate of oxidation was observed at 800 and","1000°C, while the rate was higher at 1100°C.",13,207),1);
  assert.equal(count("1. A lower rate of oxidation was observed at 800 and","2. Additional tests were made at 900°C.",13,207),2);
  assert.equal(count("The second product is hydrogen sulphide","(H<sub>2</sub>S) [23], which diffuses freely."),1);
  assert.equal(count("Two samples were heat treated to an aged","(T6) condition.",0,65),1);
  assert.equal(count("Two samples were heat treated to an aged","(1) Additional specimens were prepared."),2);
  assert.ok(!R.softBreak(block("Two samples were heat treated to an aged",30,188,1,239),
    line("(a) A different test was performed.",30,200,239)));
  assert.equal(count("Two samples were heat treated and aged.","(a) A different test was performed."),2);
});

test("accented two-author bylines stay selectable over the centred publication history",()=>{
  for(const name of ["Martin Bell and Ayşe Gü nen","Martin Bell and Ayse Gu\u0308 nen","Martin Bell and Ali Günen"]){
    const rows=[{...line("of porous magnetic materials",149,89,300),size:18},line(name,236,111,119),
      line("(Submitted March 1, 2018; in revised form May 12, 2018; Accepted June 4, 2018)",106,138,382)];
    R.publicationHistory(rows,800,new Set());
    assert.ok(rows[1].identifier,name);assert.equal(rows[1].text,name);
    const control=[rows[0],line("Kinetic analysis and material properties",236,111,119),rows[2]];
    R.publicationHistory(control,800,new Set());
    assert.ok(!control[1].identifier);
  }
});

test("a repeated equation reference keeps the last numbered predicate in the same input and text box",()=>{
  const lines=[line("The fit follows from matching the prediction in Eq.",32,80),
    line("(17) with the measured stress reported in Eq.",32,92),line("(3a) yields:",32,104,56)];
  for(const l of lines)l.paragraphEnd=true;
  const groups=load().PDFLayout.groupsForPage(lines,600,800,new Set());
  assert.equal(groups.length,1);
  assert.match(groups[0].text,/Eq\. \(17\).*stress.*Eq\. \(3a\) yields:$/);
  const p=block(lines[0].text,32,80,1);
  for(const l of [line("(3) Materials and methods",32,92),line("(3) gives:",32,102),line("(3)",32,92),
    line("(3) gives:",52,92),{...lines[1],tableCell:true},{...lines[1],equation:true}]){
    assert.ok(!R.softBreak(p,l),l.text);
  }
});


test("an inequality inside a running parenthesis can continue in the opposite column",()=>{
  function join(left,right,offset=0){
    const a=block(left,42,346,15,251);
    const b=block(right,304+offset,50,4,251-offset);
    return F.plan([page(a,b)]).groups.length===1;
  }
  assert.ok(join("There are two different rates. The first regime (t","< 24 h) corresponds to the higher rate."));
  assert.ok(join("An extremely short interval was observed (Δ","≥ 2.5 ms) after the end of the test."));
  assert.ok(!join("There are two different rates. The first regime","< 24 h) corresponds to the higher rate."));
  assert.ok(!join("There are two different rates. The first regime (t","< 24 h followed by an unrelated sentence."));
  assert.ok(!join("There are two different rates. The first regime (t","< 24 h) Measurements on the specimen."));
});

test("only an actual intervening page of figures may be skipped over bare figure labels",()=>{
  const a=page(block("After several hours at a high temperature, the visible nickel layer, composed mostly of oxides,",52,321,5,492));
  const b=page(block("was followed by an irregular secondary layer over the rest of the material in the cross section.",52,65,8,492));
  function plan(heading=false,regions=true){
    const cap=block("Fig. 3 Micrograph of a cross section of the sample",52,413,2,492);
    const mid=page(cap,...(heading?[{...block("4. Results",53,469,1),bold:true}]:[]));
    if(regions)mid.layout.equationRegions=[{role:"image",rect:[80,62,505,403]}];
    return F.plan([a,mid,b]);
  }
  const p=plan();
  assert.deepEqual(Array.from(p.seams[0].skippedPages),[1]);
  assert.match(p.groups[0].text,/oxides, was followed/);
  assert.ok(p.groups.find(g=>g.text.startsWith("Fig. 3") && g.parts.length===1));
  assert.ok(!plan(true).groups.some(g=>/oxides, was followed/.test(g.text)));
  assert.ok(!plan(false,false).groups.some(g=>/oxides, was followed/.test(g.text)));
});

test("a table title on the next page cannot become a sentence ending",()=>{
  const a=page(block("The surface reaction has another feature, which is",309,667,4,239));
  const body=block("that the surface layer also contains pores and oxides.",46,655,6,239);
  const title=block("Table 2 Grain sizes estimated from X-ray measurements",46,490,2,239);
  const b=page(body,title);
  b.layout.equationRegions=[{role:"table",rect:[43,518,284,620]}];
  const groups=F.plan([a,b]).groups;
  assert.ok(groups.some(g=>/is that the surface/.test(g.text)));
  assert.ok(groups.some(g=>g.text===title.text && g.parts.length===1));
});

test("a table above a new column does not interrupt a sentence below it",()=>{
  function inspect(caption="Table 4 Selected test temperatures for the alloys",evidence=1,obstruction=false){
    const a=block("The hardness results were consistent. The reference sample",46,638,7,239);
    const b=block("contained a fine dispersion of the required precipitates.",309,374,9,239);
    const title=block(caption,309,194,3,239);
    const z=page(a,b,title,...(obstruction?[block("Earlier measurements gave a much higher value.",309,338,2,239)]:[]));
    if(evidence===1)z.layout.regions=[{role:"table",rect:[305,233,549,333]}];
    if(evidence===2)z.layout.lines=[{...line("Sample composition",309,234),tableCell:true},
      {...line("A",310,256,16),tableCell:true},{...line("B",470,256,16),tableCell:true}];
    return F.plan([z]).groups.some(g=>/reference sample contained/.test(g.text));
  }
  assert.ok(inspect());assert.ok(inspect(undefined,2));
  assert.ok(!inspect(undefined,0));assert.ok(!inspect(undefined,1,true));
  assert.ok(!inspect("Table 4 lists all measurements performed on this day."));
});

test("raised citations after equations, tables and figures retain their reference links",()=>{
  function anchored(word,n,top,bottom,signature="D:S:publisher-note"){
    const l=line(word,0,20),end=l.glyphBoxes.at(-1)[3];
    let x=end;
    for(const c of n)l.glyphBoxes.push([c,x,top,x+=2.8,bottom]);
    l.text+="<sup>"+n+"</sup>";
    const info=H.extractAnchorContext([end,17,x,30],{lines:[l]},[]);
    return H.identifyAnchor(info,signature);
  }
  for(const [w,n] of [["following equations","11"],["wavelength equation","25"],
     ["following formulas","44"],["in the table","5"],["this figure","3"]]){
    const a=anchored(w,n,19,25);
    assert.equal(a.text,n);
    const zh="式（"+n+"），见下文<sup>"+n+",47</sup>。";
    const hit=H.matchLinkInTranslation(a.text,zh,[],a.prevWord);
    assert.equal(hit.start,T.plain(zh).lastIndexOf(n));
    assert.equal(hit.end-hit.start,n.length);
  }
  assert.equal(anchored("following equation","11",20,29).text,"Eq. 11");
  assert.equal(anchored("Figure","3",23,29).text,"Figure 3");
  assert.equal(anchored("equation","3",19,25,"D:S:Eq3").text,"Eq. 3");
  assert.equal(anchored("Figure","3",19,25,"D:S:f3").text,"Fig. 3");
});

test("a named bibliography target after the word equations keeps its own printed number",()=>{
  const zh="见公式（22）。由以下方程计算得到[22]，另见图22。";
  for(const label of ["Eq.","table","figure","schemes","reaction"]){
    const input={text:"22",prevWord:label};
    const mapped=H.identifyAnchor(input,"D:S:cite.journalbib0145");
    assert.equal(mapped.text,"22");
    assert.equal(mapped.prevWord,"");
    const hit=H.matchLinkInTranslation(mapped.text,zh,[],mapped.prevWord);
    assert.equal(hit.start,zh.indexOf("[22]")+1);
  }
  assert.equal(H.identifyAnchor({text:"22",prevWord:"Eq."},"D:S:eq77").text,"Eq. 22");
  assert.equal(H.identifyAnchor({text:"22",prevWord:"Eq."},"D:S:bib22appendix").text,"Eq. 22");
  assert.equal(H.identifyAnchor({text:"22",prevWord:"Eq."},"U:https://example.org/bib22").text,"Eq. 22");
});

test("a scheme appearing first never captures a later figure of the same number",()=>{
  const page=text=>({layout:{transform:[1,0,0,-1,0,800],lines:[line(text,10,60)]}});
  const targets=H.buildMediaTargets([page("Scheme 1. Preparation."),page("Fig. 1. Magnification.")],[{ref:"A"},{ref:"B"}]);
  assert.equal(targets.get("scheme:1").pageRef,"A");
  assert.equal(targets.get("fig:1").pageRef,"B");
  const zh="如图1所示，对比图式1。";
  for(const [anchor,t]of [["Scheme 1","图式1"],["Fig. 1","图1"]]){
    const hit=H.matchLinkInTranslation(anchor,zh);
    assert.equal(zh.slice(hit.start,hit.end),t);
  }
  assert.equal(H.matchLinkInTranslation("Scheme 1","图1"),null);
});

test("only a verified print margin is widened and adjacent equations still reserve their space",()=>{
  const {typesetter}=load().FulltextTypesetter;
  const doc={documentElement:{appendChild(){}},createTextNode:textContent=>({textContent}),
    createElementNS:()=>({ownerDocument:doc,style:{setProperty(){}},scrollWidth:20,
      attachShadow(){return this;},setAttribute(){},appendChild(){},remove(){},
      getBoundingClientRect:()=>({height:16,width:20})})};
  const ts=typesetter("en","font-family:serif;",{document:doc});
  const source=Object.freeze([40,50,200,76]),wide=Object.freeze([40,50,240,76]);
  const block=Object.freeze({text:"A short paragraph.",box:source,rect:source,printBox:wide,
    lines:[{},{}],size:10,leading:1.2});
  assert.match(ts.place(block,"Text."),/;width:200pt;/);
  assert.match(ts.place({...block,printBox:undefined},"Text."),/;width:160pt;/);
  const safe=C._test.clearDisplay(block,[{fullRect:[217,37,232,50]}]);
  assert.equal(safe.box,source);
  assert.equal(safe.rect,source);
  assert.deepEqual([...safe.printBox],[40,51.4,240,76]);
  const top=Number(ts.place(safe,"Text.").match(/;top:([.\d]+)pt;/)[1]);
  assert.ok(Math.abs(top-51.4)<1e-6);
  assert.equal(block.printBox,wide);
  ts.close();
});

test("a hanging blank can be excluded from the row width but real glyph overflow is still rejected",()=>{
  const {rowEnds}=load().FulltextTypesetter._test;
  const rect=w=>({width:w,right:w,top:0,bottom:16,height:16});
  function rows(width) {
    const word={nodeValue:"word "};
    let trimmed=false;
    const probe={textContent:word.nodeValue,scrollWidth:100,getBoundingClientRect:()=>({left:0,top:0,height:16}),
      ownerDocument:{createTreeWalker:()=>({currentNode:null,nextNode(){if(this.currentNode)return null;return this.currentNode=word;}}),
        createRange:()=>({selectNodeContents(){},setStart(){},setEnd(n,i){trimmed=n===word && i===4;},
          getClientRects:()=>[rect(trimmed?width:104)]})}};
    return rowEnds(probe,75,10,1.2);
  }
  assert.deepEqual([...rows(99)],[74.25]);
  assert.equal(rows(102),undefined);
});

test("placing a link on the suffix of a Chinese word preserves the word wrapper and link offset",()=>{
  const text="测试显示，吸波性能提高了约50%，见图4。";
  const start=text.indexOf("性能");
  const hint=T.placementHint({bold:false},"--zb-words:4;");
  const linked=H.decorateBlockHTML(text,[{start,end:start+2,linkKey:"term"}],hint);
  assert.match(linked,/white-space:nowrap;">吸波<a [^>]+>性能<\/a><\/span>/);
  assert.equal(linked.replace(/<\/?a\b[^>]*>/g,""),T.html(text,hint));
  assert.equal(linked.replace(/<[^>]+>/g,""),text);
  assert.equal(T.placementHint(undefined,"font-size:10pt;"),undefined);
});

test("operator-level relief leaves parenthesized radicals, absolute values, indices and charges intact",()=>{
  const groups=ps=>Array.from(T.formulaSections(ps),g=>g.map(p=>p.text).join(""));
  const ps=[{text:"X"},{tag:"sub",text:"a+b"},{text:" = √(a+b) + |x+y| + Fe"},{tag:"sup",text:"3+"}];
  assert.deepEqual(groups(ps),["Xa+b ","= √(a+b) ","+ |x+y| ","+ Fe3+"]);
  for(const s of ["x = (y + z]","x = |y + z","x = (a+b","10−4","300 K"])
    assert.deepEqual(groups([{text:s}]),[s]);
  const text="变化 α = β + γ + δ + ε + ζ + θ，温度为 300 K。";
  const hint=T.placementHint(null,"--zb-split:0;");
  const markup=T.html(text,hint);
  assert.ok(markup.includes("<wbr/>"));
  assert.match(markup,/300 K/);
  assert.equal(markup.replace(/<[^>]+>/g,""),text);
  assert.doesNotMatch(markup,/\u200b/);
});

test("an emergency break in one overwide formula does not unlock its neighbors",()=>{
  const {wrapPlans}=load().FulltextTypesetter._test;
  const choices=Array.from(wrapPlans([130,183,21,34],100,10));
  const firstFree=choices.find(c=>c.includes("--zb-free:"));
  assert.ok(choices.indexOf("overflow-wrap:anywhere;")<choices.indexOf(firstFree));
  const hint=T.placementHint(null,firstFree);
  assert.deepEqual([...hint.wrapPlan.free],[1]);
  assert.deepEqual([...hint.wrapPlan.split],[0]);
  for(const c of choices){
    const options=T.placementHint(null,c)?.wrapPlan;
    assert.ok(!options?.free?.has(2) && !options?.free?.has(3));
  }
  const text="变化 α = β + γ + δ + ε + ζ + θ，温度为 300 K。";
  const parts=Array.from(T.presentation(text,T.placementHint(null,"--zb-free:0;")));
  assert.equal(parts.filter(p=>p.free).length,1);
  assert.ok(parts.some(p=>p.math && !p.free && p.pieces.some(q=>q.text.includes("300 K"))));
});

test("a measured tail may break after a complete index but never between it and its symbol",()=>{
  const text="在测试中测得 Fe<sub>3</sub>O<sub>4</sub> 的M<sub>s</sub>几乎相同。";
  const hint=T.placementHint(null,"--zb-words:4;");
  const parts=Array.from(T.presentation(text,hint)),join=p=>p.pieces.map(q=>q.text).join("");
  assert.match(join(parts.at(-2)),/Ms$/);
  assert.equal(join(parts.at(-1)),"几乎相同。");
  assert.equal(parts.at(-1).breakBefore,true);
  assert.equal(parts.map(join).join(""),T.plain(text));
  assert.equal((T.html(text,hint).match(/<sub /g)||[]).length,3);
});

test("box allocation reserves real space for the last column even with an unusable middle fragment",()=>{
  const text="大气温度，".repeat(14)+"逐渐升高。";
  for(const capacities of [[45,5,25],[25,0,50],[5,10,60]]) {
    const parts=capacities.map((cap,i)=>({block:{cap,id:i},text:"x".repeat(30)}));
    const tested=new Set();
    const pieces=Array.from(F.distribute({parts},text,(b,s)=>{
      const id=b.id+"|"+s;
      assert.ok(!tested.has(id),"repeated a measured candidate");
      tested.add(id);
      return T.length(s)<=b.cap;
    }));
    assert.equal(pieces.join(""),text);
    assert.deepEqual(pieces.map(t=>T.length(t)),capacities);
    assert.ok(tested.size<60);
  }
});

test("multi-column fitting retains a full measurement, its indices and a non-BMP character",()=>{
  const atom="Fe<sub>3</sub>O<sub>4</sub>",one="样品𠮷的磁性能，",middle=atom+"颗粒，",last="均在 300 K 下测量。";
  const text=one+middle+last;
  const parts=[one,middle,last].map(s=>({text:"x".repeat(12),block:{limit:T.length(s)}}));
  const out=Array.from(F.distribute({parts},text,(block,t)=>T.length(t)<=block.limit));
  assert.deepEqual(out,[one,middle,last]);
  assert.equal(out.join(""),text);
});

test("an overflow preview may only end on a complete word, reference or scientific value",()=>{
  const text="测试𠮷，样品的磁性能取决于 Fe<sub>3</sub>O<sub>4</sub> 在 300 K 下的测量结果[12]。";
  const visible=T.plain(text);
  const cuts=new Set(T.prefixEnds(text));
  assert.ok(cuts.size>=2);
  for(const term of ["磁性能","Fe3O4","300 K","[12]"]){
    const start=Array.from(visible.slice(0,visible.indexOf(term))).length;
    for(let k=1;k<term.length;k++)assert.ok(!cuts.has(start+k),term);
  }
  const block={text:"An English source with enough words.",lines:[{},{}]};
  const cap=Array.from(visible.slice(0,visible.indexOf("Fe3O4"))).length+3;
  const plan=C.plan({blocks:[block]},[text],{place:(_,s)=>T.length(s.replace(/…〔1〕$/u,""))<=cap?"ok":null});
  assert.equal(plan.notes[0],"〔1〕 "+text);
  assert.doesNotMatch(plan.replacements[0].placed.text,/Fe|<sub>|<sup>/);
  assert.match(plan.replacements[0].placed.text,/…〔1〕$/);
});

test("a scientific range, an uncertainty, or a compound unit must never end halfway through a preview",()=>{
  for(const term of ["Fe–Cr–Al","公式（1）—（5）","2–10 MJ m⁻³",
      "（15.7 ± 1.2）× 10<sup>−3</sup> mol L<sup>−1</sup>",
      "3.5 × 10<sup>−5</sup> mol L<sup>−1</sup>"]){
    const before="实测𠮷，参见 ",text=before+term+" 所示结果及相关实验数据。";
    const points=T.prefixEnds(text),start=T.length(before),end=start+T.length(term);
    assert.ok(!points.some(i=>start<i && i<end),term);
    assert.equal(T.html(text).replace(/<[^>]+>/g,""),T.plain(text));
  }
});

test("a long address can wrap inside the paragraph without releasing a nearby measurement or changing its link",()=>{
  const url="https://example.org/papers/"+"testsegment".repeat(9);
  const text="在 300 K 下测试，完整实验记录可在 "+url+" 查看。";
  const start=text.indexOf(url),end=start+url.length;
  const html=H.decorateBlockHTML(text,[{start,end,linkKey:"remote"}]);
  assert.match(html,/word-break:break-all/);
  assert.match(html,/white-space:var\(--formula-wrap,inherit\)">300 K<\/span>/);
  assert.ok(html.includes('link/remote">'+url+'</a>'));
  assert.equal(html.replace(/<[^>]+>/g,""),text);
  assert.ok(!T.prefixEnds(text).some(i=>start<i && i<end));
});

test("an entire superscript citation can finish a sentence across a column break",()=>{
  const parts=[{text:"x".repeat(12),block:{cap:32}},{text:"z".repeat(7),block:{cap:9}}];
  const b="下一句也完整。";
  for(const a of ["该层厚度为3 mm。<sup>6</sup>","合金寿命缩短15%。<sup>68</sup>","所得NR和NT。<sup>12</sup>"]){
    const pieces=Array.from(F.distribute({parts},a+b,(block,t)=>T.length(t)<=block.cap));
    assert.deepEqual(pieces,[a,b]);
  }
});
test("a rounded CSS pixel cannot hide a protruding exponent, spaces may hang",()=>{
  const fit=load().FulltextTypesetter._test.widthFits;
  const bounds={left:10},right=10+168/.75;
  const probe={scrollWidth:225,ownerDocument:{
    createTreeWalker(){const currentNode={nodeValue:"10  "};let pass=1;
      return {nextNode:()=>pass-->0,currentNode};},
    createRange(){let end;return {
      selectNodeContents(n){end=n.nodeValue.length;},setStart(){},setEnd(n,i){end=i;},
      getBoundingClientRect(){return {right:right+(end===2?ink:2)};}
    };}
  }};
  let ink=0;
  assert.equal(fit(probe,bounds,168,true),true);
  ink=1.2;
  assert.equal(fit(probe,bounds,168,true),false);
  probe.scrollWidth=226;
  assert.equal(fit(probe,bounds,168,false),false);
});
test("a magnetic phase prefix stays part of the scientific term at a frame seam",()=>{
  for(const noun of ["反铁磁","亞鐵磁","反鐵磁","亚铁磁"]){
    const t="其与颗粒中的"+noun+"相有关。",start=t.indexOf(noun);
    const cuts=T.protectedCuts(t);
    assert.ok(cuts.has(start+1) && cuts.has(start+2));
    for(const level of [1,3,4]){
      const blocks=T.presentation(t,T.placementHint(null,"--zb-words:"+level+";"));
      assert.ok(Array.from(blocks).some(b=>b.pieces.some(p=>p.text.includes(noun) &&
        (b.math || /white-space:nowrap/.test(p.style)))),noun);
    }
  }
});
test("scientific compounds survive short dictionary plans and column cuts without moving nested links",()=>{
  const s="我们对纳米颗粒的介电常数、复合材料的反射率和铁磁共振开展了系统研究。";
  const vocab=["纳米颗粒","介电常数","复合材料","反射率","铁磁共振"];
  for(const level of [4,3,1]){
    const hint=T.placementHint(null,"--zb-words:"+level+";");
    const locked=Array.from(T.presentation(s,hint)).flatMap(p=>p.pieces)
      .filter(p=>/white-space:nowrap/.test(p.style)).map(p=>p.text);
    for(const word of vocab){
      assert.ok(locked.includes(word),word);
      const i=s.indexOf(word);
      assert.ok(!T.prefixEnds(s).some(k=>i<k && k<i+word.length));
    }
    const start=s.indexOf("常数");
    const linked=H.decorateBlockHTML(s,[{start,end:start+2,linkKey:"property"}],hint);
    assert.ok(linked.includes('link/property">常数</a>'));
    assert.equal(linked.replace(/<\/?a\b[^>]*>/gu,""),T.html(s,hint));
  }
});

test("a split effective index paints continuously without shifting linked ranges",()=>{
  const value="测得K<sub>ef</sub> <sub>f</sub>和γH<sub>ef</sub> <sub>f</sub>，见图3。";
  const flat=T.plain(value),start=flat.indexOf("图3"),mask=T.maskFormulas(value);
  const doc={createTextNode:nodeValue=>({nodeValue}),createElementNS:()=>({style:{},appendChild(){}})};
  const segments=[],hint=T.placementHint(null,"--zb-words:4;");
  T.setContents({ownerDocument:doc,appendChild(){}},value,hint,null,segments);
  const visible=segments.map(p=>p.node.nodeValue).join("");
  assert.equal(visible,"测得Keff和γHeff，见图3。");
  for(const {node,start,end} of segments)assert.equal(node.nodeValue,flat.slice(start,end));
  assert.equal(T.html(value,hint).replace(/<[^>]*>/gu,""),visible);
  const linked=H.decorateBlockHTML(value,[{start,end:start+2,linkKey:"after"}],hint);
  assert.equal(Array.from(linked.matchAll(/link\/after">([^<]*)<\/a>/gu),m=>m[1]).join(""),"图3");
  assert.equal(linked.replace(/<[^>]*>/gu,""),visible);
  assert.equal(mask.restore(mask.input,mask.input),value);
  for(const z of ["A<sub>(1</sub> <sub>1</sub> <sub>0)</sub>","K<sub>i</sub> <sub>j</sub>",
    "λ<sub>Cu</sub> <sub>Kα</sub>","H<sub>ef</sub> <sup>f</sup>","K<sub>ef</sub>  <sub>f</sub>",
    "WORDK<sub>ef</sub> <sub>f</sub>","K<sub>ef</sub> <sub>f2</sub>","A<sub>ef</sub> <sub>f</sub>"])
    assert.equal(T.html(z).replace(/<[^>]*>/gu,""),T.plain(z),z);
});

test("a compact indexed prime quotient preserves the denominator and allows a long sum to wrap",()=>{
  const q="6K′<sub>S</sub>/d",v="K′<sub>V</sub> + "+q;
  const terms=s=>Array.from(T.presentation(s)).filter(p=>p.math).map(p=>p.pieces.map(v=>v.text).join(""));
  for(const s of [q,"测得"+v+"，见下文。","We obtained "+v+"."]){
    const atom=terms(s).find(t=>t.includes("6K′S/d"));
    assert.ok(atom && !atom.includes("K′V"),s);
    assert.ok(T.html(s).includes("inline-grid"),s);
    const i=T.plain(s).indexOf("6K′S/d"),cuts=T.protectedCuts(s);
    for(let j=1;j<6;j++)assert.ok(cuts.has(i+j),s);
  }
  const long=Array(12).fill(q).join(" + ");
  assert.equal(terms(long).filter(t=>t.includes("6K′S/d")).length,12);
  for(const suffix of ["iffusion","/next","<sup>2</sup>","<sub>0</sub>"])
    assert.ok(!terms(q+suffix).some(t=>t==="6K′S/d"),suffix);
});

test("radical parentheses count in logical link offsets even when no printed annotation is available",()=>{
  const root="√(|ε<sub>r</sub>||μ<sub>r</sub>|)";
  const value="由"+root+"和"+root+"计算，吸收峰见图3。";
  const flat=T.plain(value),start=flat.indexOf("吸收");
  const doc={createTextNode:nodeValue=>({nodeValue}),createElementNS:()=>({style:{},appendChild(){}})};
  const host={ownerDocument:doc,appendChild(){}};
  const segments=[],hint=T.placementHint(null,"--zb-words:4;");
  T.setContents(host,value,hint,null,segments);
  const visible=segments.map(g=>g.node.nodeValue).join("");
  assert.equal(visible,flat.replace(/[()]/g,""));
  const span=segments.find(g=>g.start<=start && start<g.end);
  assert.ok(span);
  assert.equal(span.node.nodeValue[start-span.start],"吸");
  assert.equal(start-visible.indexOf("吸收"),4);
  for(const {node,start,end} of segments)assert.equal(node.nodeValue,flat.slice(start,end));
  const html=H.decorateBlockHTML(value,[{start,end:start+2,linkKey:"after"}],hint);
  assert.ok(html.includes('link/after">吸收</a>'));
});

test("word fitting retries small positive tracking, rejects a spill or short tail, and restores its fallback",()=>{
  const env=load(),{protectWords}=env.FulltextTypesetter._test;
  function run(candidate,spill=false) {
    const probe={style:{letterSpacing:"",lineHeight:"1.2"},scrollWidth:333,level:0};
    const current=()=>probe.level>=3 && parseFloat(probe.style.letterSpacing)>=.016;
    const rows=()=>current() ? candidate : probe.level>=3 ? [247,240,192,75] : [249,243,240,75];
    env.FulltextText.setContents=(_,text,hint)=>{probe.level=hint?.wrapPlan?.words||0;};
    probe.getBoundingClientRect=()=>({top:0,left:0,height:rows().length*16});
    probe.ownerDocument={createRange:()=>({selectNodeContents(){},getClientRects(){
      return rows().map((v,i)=>({top:i*16,bottom:(i+1)*16,height:16,width:v/.75,right:(spill && current() ? 255:v)/.75}));
    }})};
    const css=protectWords(probe,"本文采用复合材料进行实验。",null,"",250,10,70);
    assert.equal(css,("--zb-words:"+probe.level+";")+(probe.style.letterSpacing?"letter-spacing:"+probe.style.letterSpacing+";":""));
    return css;
  }
  assert.equal(run([248,243,237,85]),"--zb-words:4;letter-spacing:0.016em;");
  assert.equal(run([248,243,237,85],true),"--zb-words:1;");
  assert.equal(run([248,243,237,20]),"--zb-words:1;");
  assert.equal(run([248,243,237,245,80]),"--zb-words:1;");
});

test("an ordinary-weight panel caption binds only the selected chemical without moving scripts or links",()=>{
  const s="图4. (a) Cu<sub>2</sub>O 和（b） TiO<sub>2</sub> 的衍射图。";
  const parts=T.displayParts(s),id=parts.findIndex(p=>p.math && p.text.startsWith("TiO"));
  assert.ok(id>0);
  const hint=T.placementHint(null,"--zb-panel:"+id+";--zb-words:4;");
  const groups=Array.from(T.presentation(s,hint)).filter(p=>p.math).map(p=>p.pieces.map(q=>q.text).join(""));
  assert.ok(groups.includes("（b） TiO2"));
  assert.ok(groups.includes("Cu2O"));
  assert.equal(groups.includes("(a) Cu2O"),false);
  const start=T.plain(s).indexOf("TiO");
  const html=H.decorateBlockHTML(s,[{start,end:start+3,linkKey:"panel"}],hint);
  assert.equal(html.replace(/<\/?a\b[^>]*>/gu,""),T.html(s,hint));
  assert.equal(html.replace(/<[^>]+>/gu,""),T.plain(s));
  assert.equal((html.match(/<sub /g)||[]).length,2);
});

test("an orphaned caption marker is repaired at the current size or the previous layout is restored",()=>{
  const env=load(),{protectPanels}=env.FulltextTypesetter._test;
  const s="图4. (a) Cu<sub>2</sub>O 和（b） TiO<sub>2</sub> 的衍射图。";
  const flat=T.plain(s),at=flat.indexOf("TiO"),block={text:"Figure 4. (a) Cu oxide and (b) Ti oxide."};
  function check(b,trial,orphan=true){
    const probe={style:{fontSize:"10pt",lineHeight:"1.2"},scrollWidth:333};
    let bound=false;
    env.FulltextText.setContents=(_,value,hint,targets,spans)=>{
      bound=!!hint?.wrapPlan?.panel;
      if(spans)spans.push({node:{},start:0,end:flat.length});
    };
    const ends=()=>bound ? trial : [241,245,102];
    probe.getBoundingClientRect=()=>({top:0,left:0,height:ends().length*16});
    probe.ownerDocument={createRange:()=>({
      selectNodeContents(){},setStart(_,offset){this.start=offset;},setEnd(){},
      getBoundingClientRect(){
        const top=orphan && !bound && this.start===at ? 16 : 0;
        return {top,bottom:top+16};
      },
      getClientRects(){return ends().map((v,i)=>({top:i*16,bottom:(i+1)*16,height:16,width:v/.75,right:v/.75}));}
    })};
    const marker=protectPanels(probe,b,s,"",250,10,45);
    assert.equal(bound,!!marker);
    assert.equal(probe.style.fontSize,"10pt");
    return marker;
  }
  const ok=[238,224,94];
  assert.match(check(block,ok),/^--zb-panel:\d+;$/);
  for(const unsafe of [[200,232,82],[240,244,18],[238,228,245,97],[251,240,98]])assert.equal(check(block,unsafe),"");
  assert.equal(check(block,ok,false),"");
  assert.equal(check({...block,text:"Figure 4 shows (a) and (b)."},ok),"");
  assert.equal(check({...block,text:"Fig. 5. (a) and (b)."},ok),"");
  assert.equal(check({...block,text:"Fig. 4. Solid (s) and gas (g)."},ok),"");
  assert.equal(check({...block,leadStyle:{role:"caption"}},ok),"");
});

test("a measured ending keeps the preceding word intact before an acronym",()=>{
  for(const fallback of [false,true]){
    const ctx=load(), t=ctx.FulltextText, links=ctx.FulltextLinks._test;
    if(fallback)vm.runInContext("Intl.Segmenter=undefined",ctx);
    for(const [before,term] of [
      ["层间电子相互作用有利于","EMW吸收<sup>19</sup>。"],
      ["讨论了材料的磁导率以及","EMW吸收性能。"],
      ["图中还给出了原始样品的高分辨","TEM图像分析。"],
      ["磁性颗粒沿外加磁场取向形成线性链","（MALCs）的报道。"],
      ["这种结构也可以用于衰减电磁","（EM）波<sup>10</sup>。"],
      ["这种合金中的回复容易发生，","DRX程度有限。"]
    ]){
      const value="实验结果表明，这种"+before+term;
      const hint=t.placementHint(null,"--zb-words:4;");
      const parts=Array.from(t.presentation(value,hint));
      const last=parts.at(-1);
      assert.ok(last.math && last.breakBefore);
      assert.equal(last.pieces.map(p=>p.text).join(""),t.plain(term));
      const label=term.match(/[A-Z]+s?/)[0],start=t.plain(value).lastIndexOf(label);
      const html=links.decorateBlockHTML(value,[{start,end:start+label.length,linkKey:"analysis"}],hint);
      assert.equal(html.replace(/<[^>]+>/gu,""),t.plain(value));
      assert.ok(html.replace(/<(?!wbr)[^>]+>/gu,"").endsWith(before+"<wbr/>"+t.plain(term)));
      if(term.includes("<sup>"))assert.match(html,/<sup\b[^>]*>1\d<\/sup>/);
      const seam=t.placementHint(null,"--zb-words:4;--zb-seam:1;");
      const remeasured=t.html(value,seam).replace(/<(?!wbr)[^>]+>/gu,"");
      assert.ok(remeasured.includes(before+"<wbr/>"+(term.startsWith("（") ? "（"+label+"）" : label+"<wbr/>")));
    }
  }
});

test("mixed case formulas, single-letter labels and joined abbreviations retain their original boundaries",()=>{
  for(const term of ["FeCo合金。","X射线衍射。","TG和QMS分析。","EMW<sub>2</sub>强度。","（FeCo）波段。","（EM]波段。"]){
    const s="实验表明，这种特殊界面结构有利于"+term;
    assert.ok(!T.html(s,T.placementHint(null,"--zb-words:4;")).replace(/<(?!wbr)[^>]+>/gu,"").includes("于<wbr/>"+T.plain(term)));
  }
});


test("a long raised reference after a postposition does not take part of a preceding noun",()=>{
  for(const basic of [false,true]){
    const ctx=load(),t=ctx.FulltextText;
    if(basic)vm.runInContext("Intl.Segmenter=undefined",ctx);
    const ids="32,38,45,49,50,61,84,85,92";
    const plain="高温暴露后最终富集在氧化皮的气体界面处";
    const sample=plain+"<sup>"+ids+"</sup>。这个观察结果还有待检验。";
    const plan=t.placementHint(null,"--zb-words:4;");
    const groups=(s,h)=>Array.from(t.presentation(s,h),p=>p.pieces.map(i=>i.text).join(""));
    assert.deepEqual(groups(sample,plan).slice(0,2),[plain.slice(0,-1),"处"+ids]);
    assert.equal(groups(sample,plan).join(""),t.plain(sample));
    assert.deepEqual(groups(sample,t.placementHint({role:"caption"},"--zb-words:4;")),
      groups(sample,{role:"caption"}));
    const short=sample.replace(ids,"32,38"),term=sample.replace("面处","性能");
    for(const s of [short,term])assert.deepEqual(groups(s,plan),groups(s,null));
    const html=ctx.FulltextLinks._test.decorateBlockHTML(sample,
      [{start:plain.length,end:plain.length+2,linkKey:"ref32"}],plan);
    assert.equal(html.replace(/<[^>]+>/gu,""),t.plain(sample));
    assert.match(html,/<sup\b/);
  }
});

test("a measured percentage can separate from a complete comparison without splitting the unit or citation",()=>{
  const hint=T.placementHint(null,"--zb-words:4;");
  for(const [op,end]of [["小于","1.0 at.-%。<sup>115</sup>"],["高於","2.5 vol.%<sup>42</sup>。"]]){
    const s="多种合金化元素在基体中的固溶度"+op+end;
    const display=T.html(s,hint).replace(/<(?!wbr)[^>]+>/gu,"");
    assert.ok(display.endsWith(op+"<wbr/>"+T.plain(end)),display);
    assert.equal(display.replace(/<wbr\/>/gu,""),T.plain(s));
  }
  const joined="样品在这两个浓度下的测量值分别为3 wt%及15 wt%。";
  assert.ok(!T.html(joined,hint).replace(/<(?!wbr)[^>]+>/gu,"").includes("及<wbr/>15"));
});


test("measured closing references and quantities can follow the intact preceding word",()=>{
  for(const basic of [false,true]){
    const ctx=load(),t=ctx.FulltextText,h=ctx.FulltextLinks._test;
    if(basic)vm.runInContext("Intl.Segmenter=undefined",ctx);
    const hint=t.placementHint(null,"--zb-words:4;--zb-seam:1;");
    for(const [s,prefix,label]of [
      ["经过分步测试后可以看出，涂层的方块电阻会明显降低（图7b）。","降低","图7b"],
      ["观察合金的最终热处理状态，样品强度显著提高（表12）。","提高","表12"],
      ["结果显示在较薄试样中，有效吸收带宽达到4.6 GHz。","达到","GHz"],
      ["随着表面碳层逐渐脱落，测量到的温差达到−12.5 ℃。","达到","℃"]
    ]){
      const raw=t.plain(s),start=raw.indexOf(label);
      const out=h.decorateBlockHTML(s,[{start,end:start+label.length,linkKey:"term"}],hint);
      const visible=html=>html.replace(/<(?!wbr)[^>]+>/gu,"");
      assert.equal(visible(out),visible(t.html(s,hint)));
      assert.ok(visible(out).includes(prefix+"<wbr/>"),visible(out));
      assert.equal(out.replace(/<[^>]+>/gu,""),raw);
      assert.ok(out.includes("link/term"));
      assert.ok(!t.html(s,null).includes("<wbr/>"));
    }
  }
});

test("closing opportunities respect labels, nested references, number pairs and captions",()=>{
  const words="--zb-words:4;";
  for(const [s,hint] of [
    ["计算结果与理论预测一致，其表达式（7b）。"],
    ["实际的相互作用和热传导问题请参考公式（12345）。"],
    ["需要结合其他材料的测量结果并参考图7b。"],
    ["样品在这两个浓度下的测量值分别为3 wt%及15 wt%。"],
    ["热处理后样品的电导率增加，具有更大的介电常数[33]。"],
    ["当温度进一步升高，热膨胀量下降（图13（a））。"],
    ["经过分步测试后可以看出，涂层的方块电阻会明显降低（图7b）。",{role:"caption"}]
  ])assert.equal(T.html(s,T.placementHint(hint,words+"--zb-seam:1;")),T.html(s,T.placementHint(hint,words)));
});


test("a cited noun can move as a whole without changing its text, scripts or link",()=>{
  for(const fallback of [false,true]){
    const c=load(),t=c.FulltextText,h=c.FulltextLinks._test;
    if(fallback)vm.runInContext("Intl.Segmenter=undefined",c);
    const first="Fe<sub>3</sub>O<sub>4</sub>颗粒表面制备了具有";
    const raw=first+"不同光学性质的复合材料[42]。测量结果与预期一致。";
    const line=t.plain(first).length,cut=t.plain(raw).indexOf("复合材料")+2;
    const plan=t.citationPlan(raw,line,cut);
    assert.equal(t.plain(raw).slice(plan.from,plan.end),"复合材料[42]");
    const cuts=plan.indices;
    assert.ok(cuts);
    assert.equal(raw.slice(cuts[0],cuts[1]),"具有不");
    const hint=t.placementHint(null,"--zb-join:"+cuts.join(",")+";");
    const groups=Array.from(t.presentation(raw,hint),p=>p.math && p.pieces.map(v=>v.text).join(""));
    assert.ok(groups.includes("复合材料[42]"));
    const start=t.plain(raw).indexOf("[42]");
    const html=h.decorateBlockHTML(raw,[{start,end:start+4,linkKey:"source"}],hint);
    assert.equal(html.replace(/<[^>]+>/gu,""),t.plain(raw));
    assert.ok(html.includes('link/source">[42]</a>'));
    assert.equal((html.match(/<sub /gu)||[]).length,2);
    assert.equal(plan.safe(cut),false);
    assert.equal(t.citationPlan(raw,0,cut),undefined);
    assert.equal(t.citationPlan(raw.replace("[42]","42 K"),line,cut),undefined);
    const raised=t.citationPlan(raw.replace("[42]","<sup>42</sup>"),line,cut);
    assert.equal(raised.end,plan.end-2);
  }
});

test("a measured citation repair is rejected on new overflow, extra rows or a worse adjacent gap",()=>{
  const env=load(),t=env.FulltextText,fit=env.FulltextTypesetter._test.fitEnding;
  const first="试验人员在表层制备了具有",stem=first+"不同光学性质的";
  const s=stem+"复合材料[42]。实验表明，观察结果和预期一致。";
  const tail=s.indexOf("观察"),base=[199,160,192,83];
  function measure(variant,style="",hint=null,final=tail){
    const probe={style:{lineHeight:"1.2",fontSize:"10pt"},scrollWidth:266,trial:false};
    const widths=()=>probe.trial ? variant : base;
    const starts=()=>[0,first.length-(probe.trial?2:0),stem.length+(probe.trial?0:2),probe.trial?final:tail];
    t.setContents=(_,value,plan,targets,segments)=>{
      probe.trial=!!plan?.wrapPlan?.join;
      segments?.push({node:{},start:0,end:s.length});
    };
    probe.getBoundingClientRect=()=>({top:0,left:0,height:widths().length*16});
    probe.ownerDocument={createRange:()=>({
      selectNodeContents(){},setStart(_,i){this.i=i;},setEnd(){},
      getBoundingClientRect(){
        const row=starts().filter(i=>i<=this.i).length-1;
        return {top:row*16,bottom:(row+1)*16};
      },
      getClientRects(){return widths().map((v,j)=>({top:j*16,bottom:(j+1)*16,height:16,width:v/.75,right:v/.75}));}
    })};
    const out=fit(probe,s,hint,style,200,10,54);
    assert.equal(probe.trial,!!out);
    return out;
  }
  const good=[179,160,173,83];
  assert.match(measure(good),/--zb-join:/u);
  for(const trial of [[147,160,173,83],[179,145,173,83],[179,160,201,83],[179,160,173,83,42],[179,160,168,12]])
    assert.equal(measure(trial),"");
  assert.equal(measure(good,"",{role:"caption"}),"");
  assert.equal(measure(good,"",null,s.indexOf("[42]")),"");
  assert.equal(measure(good,"--zb-free:0;"),"");
});


test("late line endings keep technical labels, raised references, link offsets and literal content",()=>{
  const hint=T.placementHint(null,"--zb-tail:1;--zb-words:4;");
  for(const [s,after,target] of [
    ["磁性颗粒在外磁场下产生取向线性链（MALCs）的报道。","（MALCs）","报道"],
    ["实验结果表明这种特殊结构有利于EMW吸收<sup>19</sup>。","EMW","19"],
    ["结果表明其磁化强度值不超过50 emu g<sup>−1</sup>。","不超过","emu"]
  ]){
    const start=T.plain(s).indexOf(target);
    const html=H.decorateBlockHTML(s,[{start,end:start+target.length,linkKey:"term"}],hint);
    const visible=value=>value.replace(/<\/?(?:a|span)\b[^>]*>/gu,"");
    assert.equal(visible(html),visible(T.html(s,hint)));
    assert.equal(html.replace(/<[^>]+>/gu,""),T.plain(s));
    assert.ok(html.includes('link/term">'+target+'</a>'));
    assert.ok(html.replace(/<(?!wbr)[^>]+>/gu,"").includes(after+"<wbr/>"));
    assert.equal((html.match(/<sup /gu)||[]).length,(s.match(/<sup>/gu)||[]).length);
  }
  for(const s of [
    "该气氛下易发生氧化反应，如图3和图4所示。",
    "实验中观察到相对介电常数为8.2至5.9 × 10<sup>5</sup>之间。"
  ])assert.equal(T.html(s,hint),T.html(s,T.placementHint(null,"--zb-words:4;")));
});

test("a smaller gap may only be used to close a split word, including after a caption panel",()=>{
  const s="图4. (a) CuO 和（b） TiO<sub>2</sub>的下自旋能带结构。";
  const id=T.displayParts(s).findIndex(p=>p.math && p.text.startsWith("TiO"));
  assert.ok(id>0);
  const hint=T.placementHint(null,"--zb-panel:"+id+";--zb-seam:1;");
  const html=T.html(s,hint),groups=Array.from(T.presentation(s,hint)).filter(p=>p.math);
  assert.equal(html.replace(/<[^>]+>/gu,""),T.plain(s));
  assert.ok(html.replace(/<(?!wbr)[^>]+>/gu,"").endsWith("下自旋<wbr/>能带结构。"));
  assert.ok(groups.some(p=>p.pieces.map(x=>x.text).join("")==="（b） TiO2"));
  const ok="磁性颗粒在外磁场下产生取向线性链（MALCs）的报道。";
  assert.equal(T.html(ok,T.placementHint(null,"--zb-seam:1;")),T.html(ok));
});

test("a final line may break before a joined pair or a letter-led term, never inside it",()=>{
  for(const [phrase,group] of [
    ["控制温度在25 °C至400 °C。","25 °C至400 °C"],
    ["样品分别为3 wt%及15 wt%。","3 wt%及15 wt%"],
    ["主要采用原位X射线衍射。","X射线"],
    ["所示的是样品的热处理过程中的TG和QMS分析。","TG和QMS"]
  ]){
    const s="在这一条件下，多次重复测量同一组样品，并且"+phrase;
    for(const k of [1,2,3]){
      const h=T.placementHint(null,"--zb-tail:"+k+";--zb-words:4;");
      const html=T.html(s,h).replace(/<(?!wbr)[^>]+>/gu,"");
      assert.ok(html.includes(group));
      assert.equal(html.replace(/<wbr\/>/gu,""),T.plain(s));
    }
  }
});

test("the last two rows can change only at the original size and within the same column",()=>{
  const env=load(),{fitEnding}=env.FulltextTypesetter._test;
  function run(trial,base=[248,185,68],style=""){
    const fixed={fontSize:"10pt",lineHeight:"1.2",letterSpacing:"0.008em"};
    const probe={style:{...fixed},scrollWidth:333,active:false};
    const rows=()=>probe.active ? trial : base;
    env.FulltextText.setContents=(_,value,hint)=>{
      probe.active=!!(hint?.wrapPlan?.tail || hint?.wrapPlan?.seam);
    };
    probe.getBoundingClientRect=()=>({top:0,left:0,height:rows().length*16});
    probe.ownerDocument={createRange:()=>({selectNodeContents(){},getClientRects(){
      return rows().map((v,i)=>({top:i*16,bottom:(i+1)*16,height:16,width:v/.75,right:v/.75}));
    }})};
    const css=fitEnding(probe,"末行排版测试。",null,style,250,10,45);
    assert.equal(probe.active,!!css);
    assert.deepEqual(probe.style,fixed);
    return css;
  }
  assert.equal(run([248,211,42]),"--zb-tail:1;");
  assert.equal(run([248,224,50],[248,214,60],"--zb-panel:5;"),"--zb-seam:1;");
  for(const unsafe of [[248,251,52],[242,211,42],[248,233,20],[248,211,233,55],[248,190,63]])
    assert.equal(run(unsafe),"");
  assert.equal(run([248,211,42],undefined,"--zb-split:1;"),"");
  assert.equal(run([248,238,55],[248,225,68]),"");
});

test("A short terminal measurement keeps its citation when its predicate is bound separately",()=>{
  const t=load().FulltextText;
  const prefix="根据试验记录，第二种涂层的干膜厚度";
  const style="--zb-words:4;--zb-join:"+prefix.length+","+(prefix.length+2)+";--zb-seam:1;";
  for(const end of ["15 μm）[4,6]。","28 nm[8–10]。","−14 dB [8]。"]){
    const text=prefix+"约为"+end;
    const pieces=Array.from(t.presentation(text,t.placementHint(null,style)));
    const rows=pieces.map(q=>q.pieces.map(o=>o.text).join(""));
    assert.equal(rows.join(""),text);
    assert.equal(rows.at(-1),end);
    assert.ok(pieces.at(-1).math);
    assert.equal(rows.at(-2),"约为");
  }
});
test("quantity words are repaired only across an actual measured seam",()=>{
  const env=load(),{fitQuantifiers}=env.FulltextTypesetter._test;
  const ts=env.FulltextText;
  function measure(s,fragment,after=[230,248,80],opts={}) {
    const raw=ts.plain(s),offset=raw.indexOf(fragment)+fragment.length;
    const fixed={fontSize:"10pt",lineHeight:"1.2",letterSpacing:"0.008em"};
    const probe={style:{...fixed},scrollWidth:333,textContent:raw,active:false};
    let trials=0;
    const rows=()=>probe.active ? after : (opts.before||[244,245,80]);
    probe.ownerDocument={
      createTreeWalker(){
        const nodes=[raw.slice(0,offset),raw.slice(offset)].map((t,k)=>({at:k?offset:0,length:t.length,nodeValue:t}));
        return {nextNode(){return this.currentNode=nodes.shift();}};
      },
      createRange(){
        let first=0,last=0;
        return {setStart(n,i){first=n.at+i;},setEnd(n,i){last=n.at+i;},
          getBoundingClientRect:()=>({height:first<offset && offset<last?31:14}),
          selectNodeContents(){},getClientRects:()=>rows().map((v,i)=>({
            top:i*16,bottom:(i+1)*16,height:16,width:v/.75,right:v/.75}))};
      }
    };
    probe.getBoundingClientRect=()=>({top:0,left:0,height:rows().length*16});
    ts.setContents=(_,value,hint)=>{
      assert.equal(value,s);
      probe.active=!!hint?.wrapPlan?.join;
      if(probe.active)trials++;
    };
    const marker=fitQuantifiers(probe,s,null,opts.style||"",250,10,opts.height||48);
    assert.equal(probe.active,!!marker);
    assert.deepEqual(probe.style,fixed);
    return {marker,trials};
  }
  for(const [s,fragment,lock]of [
    ["经过热处理后，样品Fe<sub>3</sub>O<sub>4</sub>的比磁化强度约为76 ± 2 Am<sup>2</sup>/kg[12]。","强度约","约为"],
    ["试样的粒径范围约为45–85 μm，在同一批次内保持一致。","范围约","约为"],
    ["加入试剂后溶液的流量降至12 L/s，其他条件保持不变。","流量降","降至"],
    ["读数从90 K上升至150 K，随后恢复至室温。","上升","上升至"],
    ["对照组的消光系数減少到0.97，热处理时间不变。","減少","減少到"],
    ["温度稳定时，阈值小于−15 dB，与模拟结果吻合。","阈值小","小于"],
    ["未退火样品的强度为原来的2.5倍，来源见文献[17]。","的2.5","2.5倍"],
    ["样品在350 K加热12小时，并进行二次退火。","12小","12小时"]
  ]){
    const {marker,trials}=measure(s,fragment);
    assert.equal(trials,1);
    const at=s.indexOf(lock);
    assert.equal(marker,"--zb-join:"+at+","+(at+lock.length)+";");
    const h=ts.placementHint(null,marker);
    const groups=Array.from(ts.presentation(s,h)).map(p=>({math:p.math,text:p.pieces.map(v=>v.text).join("")}));
    assert.ok(groups.some(v=>v.math&&v.text===lock),s);
    assert.equal(groups.map(v=>v.text).join(""),ts.plain(s));
    if(s.includes("Am<sup>"))assert.ok(groups.some(v=>v.math && v.text.includes("76 ± 2 Am2/kg")));
  }
  for(const [s,fragment]of [
    ["该系数为30，其他参数保持不变。","系数"],
    ["响应强度为两倍于对照组的数值。","两"],
    ["该值为3倍于初始参考值的阈值。","3"],
    ["条约为各方提供保证。","条约"],
    ["样品的尺寸约为40 μm，温度保持不变。","保持"]
  ])assert.deepEqual(measure(s,fragment),{marker:"",trials:0});
  const line="在该温度下试样的尺寸约为40 μm，温度保持不变。";
  for(const after of [[210,245,80],[252,244,60],[240,245,22],[240,244,230,28]]){
    assert.equal(measure(line,"尺寸约",after).marker,"");
  }
  const before=[240,239,244,242],extra=[245,241,235,238,63];
  assert.ok(measure(line,"尺寸约",extra,{before,height:61}).marker);
  assert.equal(measure(line,"尺寸约",extra,{before,height:59}).marker,"");
  assert.equal(measure(line,"尺寸约",undefined,{style:"--zb-free:2;"}).trials,0);
  assert.equal(measure(line,"尺寸约",undefined,{style:"--zb-join:2,4;"}).trials,0);
});

test("Quoted identifiers and dated credits can wrap only outside their complete word",()=>{
  const hint=T.placementHint(null,"--zb-words:4;");
  const printed=(s,h)=>T.html(s,h).replace(/<(?!wbr)[^>]+>/gu,"");
  for(const [part,expected] of [
    ["“材料计划”（C38071）","“材料计划”<wbr/>（C38071）"],
    ["「项目名称」(D9-120)","「项目名称」<wbr/>(D9-120)"]
  ]){
    const s="研究人员正在对同批样品进行标定，受资助项目为"+part+"，并已完成审核。";
    const out=printed(s,hint);
    assert.ok(out.includes(expected),out);
    assert.equal(out.replace(/<wbr\/>/gu,""),s);
    for(const mode of [null,{role:"title"},{role:"caption"},{role:"lead",credits:true}])
      assert.ok(!printed(s,mode).includes(expected));
    const at=s.indexOf(part)+part.indexOf("0");
    const links=H.decorateBlockHTML(s,[{start:at,end:at+1,linkKey:"code"}],hint);
    assert.equal(links.replace(/<[^>]+>/gu,""),s);
    assert.equal((links.match(/<a\b/gu)||[]).length,1);
  }
  for(const p of ["“方案”（图8）","“方法”（99）","“方案”（A3)","“方法”(O+)"]){
    const s="这一组的样品由平台统一采购和标记，登记为"+p+"，称量后保存。";
    assert.ok(printed(s,hint).includes(p),p);
  }
  const s="测量平台元素分布的示意图。经许可转载。版权所有 2016，Archive。";
  const out=printed(s,hint);
  assert.ok(out.includes("版权所有 <wbr/>2016，Archive。"),out);
  assert.equal(out.replace(/<wbr\/>/gu,""),s);
});

test("inline math uses STIX font and italicizes variables without italicizing codes, units or panel letters",()=>{
  const samples=[
    "其中 K<sub>MnO</sub> 为溶度积。",
    "w<sub>i</sub><sup>equi</sup> 和 c<sub>i</sub> = w<sub>i</sub>ρ<sub>Fe</sub> / M<sub>i</sub>",
    "Δ<sub>r</sub>G<sub>MnO</sub><sup>°</sup>",
    "元素 i 在温度 T 下的形状因子 W。",
    "反应 (R-4) 与 R-1，以及 1 μm 金刚石悬浮液和 Titan3 G2 电镜。",
    "内部氧化（图2f）和颗粒直径（图8a），括号中以s为单位。",
    "退火时间 t<sub>700 °C</sub>，在 800 °C 下 MnO、H<sub>2</sub>O、N<sub>2</sub> 与 X 射线。"
  ];
  const decode=s=>s.replace(/<[^>]+>/g,"").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'");
  for(const s of samples){
    const html=T.html(s);
    assert.equal(decode(html),T.plain(s),s);
  }
  const hK=T.html(samples[0]);
  assert.match(hK,/font-family:'SFB STIX'[^"]*font-style:italic">K<\/span>/);
  assert.match(hK,/font-family:'SFB STIX'[^"]*font-style:italic">MnO<\/sub>/);
  const hW=T.html(samples[1]);
  assert.match(hW,/font-style:italic">w<\/span>.*font-style:italic">equi<\/sup>/);
  assert.match(hW,/font-style:normal">=<\/span>/);
  const hG=T.html(samples[2]);
  assert.match(hG,/font-style:normal">Δ<\/span>/);
  assert.match(hG,/font-style:italic">r<\/sub>/);
  assert.match(hG,/font-style:italic">G<\/span>/);
  assert.match(hG,/font-style:normal">°<\/sup>/);
  const hP=T.html(samples[3]);
  assert.match(hP,/font-style:italic">i<\/span>/);
  assert.match(hP,/font-style:italic">T<\/span>/);
  assert.match(hP,/font-style:italic">W<\/span>/);
  // False-positive guards: must NOT be italicized
  const hCodes=T.html(samples[4]);
  assert.doesNotMatch(hCodes,/font-style:italic">R<\/span>/);
  assert.doesNotMatch(hCodes,/font-style:italic">m<\/span>/);
  assert.doesNotMatch(hCodes,/font-style:italic">G<\/span>/);
  const hPanels=T.html(samples[5]);
  assert.doesNotMatch(hPanels,/font-style:italic">[fab]<\/span>/);
  assert.doesNotMatch(hPanels,/font-style:italic">s<\/span>/);
  const hTemp=T.html(samples[6]);
  assert.match(hTemp,/font-style:italic">t<\/span>/);
  assert.match(hTemp,/font-style:normal">C<\/sub>/);
  assert.doesNotMatch(hTemp,/font-style:italic">[XHN]<\/span>/);
});
