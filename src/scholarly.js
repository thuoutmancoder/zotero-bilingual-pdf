/* global FulltextText */
"use strict";

// Local editing for simplified Chinese. Each repair has to be supported
// by this passage, or by an unambiguous definition in the SAME document.
// This layer has no preferences, I/O or shared per-paper state.
var FulltextScholarly = (() => {
  const han = /\p{Script=Han}/u;
  const target = lang => /^zh(?:$|[-_](?:cn|sg|hans)(?:[-_]|$))/i.test(lang || "");
  const quote = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const strip = s => FulltextText.plain(s).normalize("NFKC");
  const compact = s => s.replace(/\s+/gu, "");
  // A local expansion may spell out a repeated formula in words. Give
  // the verifier the same equivalence only if the complete original
  // equality, its sign and the expanded terms are all still present.
  const gibbsExplanation="吉布斯自由能变化量等于焓变减去温度与熵变的乘积，即";
  const gibbsWords=/ΔG\s+equals\s+ΔH\s+minus\s+T\s*[·×]\s*ΔS/;
  const gibbsEquality=/ΔG\s*=\s*ΔH\s*[-−]\s*T\s*[·×]\s*ΔS/;
  function gibbsSource(s){
    return /\bGibbs (?:free )?energy\b/i.test(s) && gibbsWords.test(s) && gibbsEquality.test(s);
  }
  function notationEvidence(source,draft){
    const at=draft.indexOf(gibbsExplanation);
    if(at<0 || !gibbsSource(source) ||
        draft.slice(at+gibbsExplanation.length).search(gibbsEquality)!==0)return draft;
    return draft.replace(gibbsExplanation,source.match(gibbsWords)[0]+" ");
  }
  const key = s => strip(s).toLowerCase().replace(/[^a-z0-9α-ω]/gu, "");
  const perTerm = new Map([
    ["nanoclusters", "纳米团簇"], ["nanocrystals", "纳米晶体"],
    ["nanoparticles", "纳米颗粒"], ["nanowires", "纳米线"], ["nanorods", "纳米棒"],
    ["nanotubes", "纳米管"], ["nanosheets", "纳米片"], ["quantum dots", "量子点"],
    ["carbon nanotubes", "碳纳米管"], ["graphene oxide", "氧化石墨烯"],
    ["reduced graphene oxide", "还原氧化石墨烯"], ["metal-organic frameworks", "金属有机框架"],
    ["soft magnetic composites", "软磁复合材料"], ["carbonyl iron powder", "羰基铁粉"],
    ["reflection loss", "反射损耗"], ["effective absorption bandwidth", "有效吸收带宽"],
    ["electromagnetic wave absorption", "电磁波吸收"], ["microwave absorption", "微波吸收"],
    ["x-ray diffraction", "X 射线衍射"], ["x-ray photoelectron spectroscopy", "X 射线光电子能谱"],
    ["scanning electron microscopy", "扫描电子显微镜"], ["transmission electron microscopy", "透射电子显微镜"],
    ["chemical vapor deposition", "化学气相沉积"], ["chemical vapor infiltration", "化学气相渗透"],
    ["density functional theory", "密度泛函理论"], ["molecular dynamics", "分子动力学"]
  ]);
  // A suffix of an expansion is not enough. For example, the "MW" in
  // "metallic nanowires (MWs)" cannot be inferred from "nanowires" alone.
  const acceptedAliases = new Map([
    ["nanoclusters","NCs"],["nanocrystals","NCs"],["nanoparticles","NPs"],
    ["nanowires","NWs"],["nanorods","NRs"],["nanotubes","NTs"],["nanosheets","NSs"],
    ["quantum dots","QDs"],["carbon nanotubes","CNTs"],["graphene oxide","GO"],
    ["reduced graphene oxide","RGO"],["metal-organic frameworks","MOFs"],
    ["soft magnetic composites","SMCs"],["carbonyl iron powder","CIP"],
    ["reflection loss","RL"],["effective absorption bandwidth","EAB"],
    ["electromagnetic wave absorption","EMWA"],["microwave absorption","MA"],
    ["x-ray diffraction","XRD"],["x-ray photoelectron spectroscopy","XPS"],
    ["scanning electron microscopy","SEM"],["transmission electron microscopy","TEM"],
    ["chemical vapor deposition","CVD"],["chemical vapor infiltration","CVI"],
    ["density functional theory","DFT"],["molecular dynamics","MD"]
  ]);
  const urlPattern = /\bhttps?:\/\/[-a-z0-9_.~:/?#[\]@!$&'()*+,;=%]+/giu;
  const linkPattern = /\bhttps?:\s*\/\s*\/?\s*(?=[a-z0-9.-]+\.[a-z])/giu;

  // Establish the two meanings independently, before scheduling pages. A
  // conflicting single-symbol definition anywhere in the paper vetoes edits.
  function recordMaterialParameters(s, terms) {
    if (!/[με]/u.test(s) || !/\b(?:permittivity|permeability)\b/i.test(s)) return;
    function add(symbol, term) {
      if (!/^[με]$/u.test(symbol)) return;
      term=term.toLowerCase();
      terms.set(symbol, !terms.has(symbol) || terms.get(symbol)===term ? term : null);
    }
    for (const m of s.matchAll(/\b(permittivity|permeability)\s*\(\s*([με])\s*(?:r|′{1,2})\s*\)/giu)) {
      // A parenthesized pair after *both* names is not a single definition.
      if (!/\b(?:permittivity|permeability)\s*(?:and|\/)\s*(?:relative\s+)?$/i.test(s.slice(Math.max(0,m.index-48),m.index))) add(m[2],m[1]);
    }
    for (const m of s.matchAll(/(?<![α-ωa-z0-9])([με])\s*r\s+(?:is|represents|denotes)\s+(?:the\s+)?relative\s+(permittivity|permeability)\b/giu)) add(m[1],m[2]);
    for (const m of s.matchAll(/\b(?:real|imaginary)\s+part\s*\(\s*([με])′{1,2}\s*\)(?:\s+and\s+(?:real|imaginary)\s+part\s*\(\s*([με])′{1,2}\s*\))?\s+of\s+(?:the\s+)?(?:relative\s+|complex\s+)?(permittivity|permeability)\b/giu)) {
      add(m[1],m[3]);
      if (m[2]) add(m[2],m[3]);
    }
  }

  // Only a complete two-item definition. Do not interpret μ, ε alone,
  // numerical values, unrelated lists, or comparisons as a definition.
  function relativePair(s) {
    if (!/[μµ]/u.test(s) || !/[εϵ]/u.test(s) || !/\brelative\b/i.test(s)) return;
    const plain=strip(s);
    const m=/(?<![a-z0-9α-ω])([με])\s*r\s+and\s+([με])\s*r\s+(?:are|denote|represent|refer to|stand for)\s+(?:the\s+)?relative\s+(permeability|permittivity)\s+and\s+(?:relative\s+)?(permeability|permittivity)(?=\s*(?:[,;.]|respectively\b|$))/iu.exec(plain);
    if (!m || /[με]\s*r\s+and\s+[με]\s*r/iu.test(plain.slice(m.index+m[0].length)) ||
        !/^(?:με|εμ)$/u.test(m[1]+m[2]) || m[3].toLowerCase()===m[4].toLowerCase()) return;
    const conflict=(m[1]==="μ")!==(m[3].toLowerCase()==="permeability");
    return {first:m[1],conflict,explicit:/\brespectively\b/i.test(plain)};
  }

  function relativeTerms(source,value,dict) {
    if (!dict?.relativeNamesConfirmed || !/磁导率/u.test(value) || !/介电常数/u.test(value)) return value;
    const pair=relativePair(source);
    if (!pair || !pair.conflict || pair.explicit ||
        [...dict.custom.keys()].some(term=>/permeability|permittivity/i.test(term))) return value;
    const spec=/([με])\s*(?:<sub>r<\/sub>|r)\s*(?:和|与|及|、)\s*([με])\s*(?:<sub>r<\/sub>|r)\s*(?:分别|依次)?(?:为|是|表示|代表)\s*相对(介电常数|磁导率)(和|与|及|、)相对(介电常数|磁导率)(?=[，。；,.;]|$)/gu;
    const [m,extra]=value.matchAll(spec);
    if (!m || extra || m[1]!==pair.first || m[1]===m[2] || m[3]===m[5] ||
        (m[1]==="μ")===(m[3]==="磁导率")) return value;
    // Preserve the actual symbol spans, styles, prefixes and conjunction.
    const prefix=m[0].slice(0,-(m[3]+m[4]+"相对"+m[5]).length);
    return value.slice(0,m.index)+prefix+m[5]+m[4]+"相对"+m[3]+value.slice(m.index+m[0].length);
  }

  // Collect the expansion before translation starts. Page scheduling order
  // must have no effect. An unknown second definition vetoes an earlier one.
  function dictionary(groups, glossary = []) {
    const definitions = new Map(perTerm);
    const custom = new Map();
    const aliases = new Map();
    const schemes = new Set();
    const parameters = new Map();
    let deltaDefinition=false, ambiguousDelta=false, ema=false, ambiguousEMA=false;
    for (const [from,to] of glossary) {
      if (!from || !to || /[<>\n\r]/.test(from + to)) continue;
      custom.set(from, to);
      definitions.set(from.toLowerCase(), to);
    }
    for (const { text } of groups) {
      const source = strip(text);
      recordMaterialParameters(source,parameters);
      const caption=/^\s*Scheme\s+(S?\d{1,4})[.:]\s+\S/i.exec(source);
      if(caption)schemes.add(caption[1].toUpperCase());
      if (/\(EMA\)/.test(source)) {
        for (const m of source.matchAll(/\(EMA\)/g)) {
          const lead=source.slice(Math.max(0,m.index-64),m.index);
          if (/electromagnetic(?:\s+wave)?[-\s]*(?:absorption|absorbing)\s*$/i.test(lead)) ema=true;
          else ambiguousEMA=true;
        }
      }
      if (/\bdelta value\s*\(\|Δ\|\)/i.test(source) || /\|Δ\|\s*(?:[≤<]\s*0[.]|=\s*\|)/.test(source)) deltaDefinition=true;
      if (/\bdelta value\s*\((?!\|Δ\|)/i.test(source)) ambiguousDelta=true;
      for (const m of source.matchAll(/\(([A-Z][A-Za-z-]{1,9})\)/g)) {
        const abbr = m[1];
        if (!/[A-Z]/.test(abbr.slice(1))) continue;
        const lead = source.slice(Math.max(0,m.index-110),m.index).trimEnd().toLowerCase()
          .replace(/[‐‑–−]/g,"-").replace(/\s+/g," ");
        const words = lead.match(/[a-z][-a-z]*(?: [a-z][-a-z]*){0,5}$/)?.[0];
        if (!words) continue;
        let term;
        const parts = words.split(" ");
        while (parts.length && !term) {
          const phrase=parts.join(" "), expected=acceptedAliases.get(phrase);
          if (!expected || expected===abbr) term=definitions.get(phrase);
          parts.shift();
        }
        if (term || aliases.has(abbr) || /[a-z]{4,} [a-z]{3,}$/.test(words)) {
          aliases.set(abbr, !aliases.has(abbr) || aliases.get(abbr) === term ? term : null);
        }
      }
    }
    for (const [k,v] of custom) if (/^[A-Z][A-Za-z-]{1,9}$/.test(k)) aliases.set(k,v);
    const relativeNamesConfirmed=parameters.get("ε")==="permittivity" && parameters.get("μ")==="permeability";
    return { aliases, custom, schemes, relativeNamesConfirmed, ema:ema && !ambiguousEMA, deltaMagnitude:deltaDefinition && !ambiguousDelta };
  }

  function heading(source, dict) {
    const m = source.trim().match(/^(?:([ivxIVX]{1,5})[)）]\s*)?([A-Z][A-Za-z-]{1,9})([.。]?)$/);
    const name = m && dict?.aliases.get(m[2]);
    if (!name || !han.test(name) || (!m[1] && !m[3])) return;
    return (m[1] ? m[1] + "）" : "") + name + "（" + m[2] + "）" + (m[3] ? "。" : "");
  }

  function links(source, value) {
    // Line wrapping can split the DOI resolver itself. Only join the
    // well-defined resolver for an identical DOI in the source and draft.
    source=FulltextText.joinDOIResolver(source);
    value=FulltextText.joinDOIResolver(value,source);
    const urls = (source.replace(linkPattern,"https://").match(urlPattern) || [])
      .map(u => u.replace(/[.,;]+$/,""));
    if (!urls.length) return value;
    // Fix spacing and a missing slash only when the rest of the URL agrees.
    const actual = source.replace(/ﬁ/g,"fi").replace(linkPattern,m => m.split(":")[0] + "://");
    const originalLinks=new Set((actual.match(urlPattern)||[]).map(u=>u.replace(/[.,;]+$/,"")));
    const corrected = value.replace(linkPattern,(prefix,offset,s) => {
      const u = prefix.split(":")[0] + "://";
      const rest = s.slice(offset+prefix.length).match(/^[-a-z0-9_.~:/?#[\]@!$&'()*+,;=%]+/iu)?.[0];
      return rest && originalLinks.has(u + rest.replace(/[.,;]+$/,"")) ? u : prefix;
    });
    if (urls.length !== 1) return corrected;
    const doi = actual.match(/\bhttps?:\/\/doi\.org\/10\.\d{4,9}\/[^\s]+/i)?.[0].replace(/\.$/,"");
    if (doi && /^The ORCID identification number(?:s|\(s\))? for the author(?:s|\(s\))? of this article can be found (?:under|at) https?:\/\/\S+$/i.test(actual)) {
      return "本文作者的 ORCID 标识符见 " + doi + "。";
    }
    if (doi && /^Supplementary data (?:to|related to) this article can be found (?:online )?at https?:\/\/\S+$/i.test(actual)) {
      return "本文相关补充数据见 " + doi + "。";
    }
    return corrected;
  }

  // Only isolated residual English in a Chinese context. This is not a
  // general-purpose substitution pass over names, sample IDs or equations.
  function mathProse(source,s,term) {
    // Repairs for already translated material. Require both operands from
    // the same passage, so author lists, English names, indexes and literal
    // expressions are not subject to a blanket "and"/"or" replacement.
    if (!/\b(?:or|and|are|law|iron|high|low|to)\b|enriched\b|\|is/u.test(s) && !s.includes("- or"))return s;
    const sourceKey=compact(source),matches=x=>sourceKey.includes(compact(x));
    // A translated predicate or a Chinese phase noun must back any
    // residual connector. Guard the pair in source order, including
    // primes, so named alloys, indexes and equations are not rewritten.
    s=s.replace(/([α-ω][′″]{0,2})[-‐‑]?\s*(and|or)\s+([α-ω][′″]{0,2})(?=相)/gu,
      (all,x,k,y)=>[x+k+y,x+"-"+k+y].some(pair=>matches(pair+"-phase") || matches(pair+" phase"))
        ? x+term(k,k==="and"?"和":"或")+y:all);
    s=s.replace(/(从|由)([α-ω][′″]{0,2})-to(?=被|置换|转变|迁移|转移|扩散)/gu,
      (all,pre,x)=>new RegExp("\\bfrom\\s+(?:the\\s+)?"+x+"-to\\s+(?:the\\s+)?[α-ω][′″]{0,2}-phase\\b","u").test(source)
        ? pre+x+term("phase","相"):all);
    s=s.replace(/(?<![A-Za-z0-9_.-])(high|low)-([α-ωΑ-Ω][′″]{1,2})(?=端|侧|区)/gu,
      (all,word,x)=>matches(all+" end")?term(word,word==="high"?"高":"低")+x:all);
    s=s.replace(/(<sup>\d{1,3}<\/sup>[A-Z][a-z]?(?:<sub>\d{1,2}<\/sub>)?)-?enriched(?=氧气|氮气|氢气|气体|水)/gu,
      (all,isotope)=>matches(isotope+"-enriched") || matches(isotope+"enriched")
        ? term("enriched","富含")+isotope+"的" : all);
    if (/\b(?:and|or)\s+tan\b/u.test(source)) {
      s=s.replace(/(tan\s*[δd]<sub>[^<>]{1,8}<\/sub>(?:\s*=\s*[α-ω′″/]{3,12})?)\s+(and|or)\s+(tan\s*[δd]<sub>[^<>]{1,8}<\/sub>)/gu,
        (all,x,k,y)=>matches(all)?x+term(k,k==="and"?"和":"或")+y:all);
    }
    s=s.replace(/([α-ω])-\s+(and|or)\s+([α-ω]-[A-Z])/gu,
      (all,x,k,y)=>matches(all)?x+term(k,k==="and"?"和":"或")+y:all);
    s=s.replace(/((?:[A-Z][a-z]?(?:<sub>\d+<\/sub>)?){0,7}[A-Z][a-z]?<sub>\d+<\/sub>)-\s+(or|and)\s*((?:[A-Z][a-z]?(?:<sub>\d+<\/sub>)?){1,8})(?=基)/gu,
      (all,x,k,y)=>matches(all+"-based")?x+term(k,k==="or"?"或":"和")+y:all);
    if (source.includes("orbital configurations")) {
      s=s.replace(/(为|是)\s*are\s+([-−]?\d[spdf]<sup>\d{1,2}<\/sup>)/gu,
        (all,verb,a)=>matches("are "+a)?verb+a:all);
      s=s.replace(/(\d[spdf]<sup>\d{1,2}<\/sup>)\s+and\s+([-−]?\d[spdf]<sup>\d{1,2}<\/sup>)/gu,
        (all,a,b)=>matches(all)?a+term("and","和")+b:all);
    }
    s=s.replace(/(\|[A-Za-zΑ-Ωα-ω][^|\n]{1,100}\|)is(?=等于|相当于|为)/gu,
      (all,x)=>matches(all)?x:all);
    s=s.replace(/([A-Za-z]<sup>\d{1,3}<\/sup>)-law\b/gu,
      (all,x)=>matches(all)?x+term("law","定律"):all);
    s=s.replace(/([α-ω])-iron(?=材料|颗粒|粉末|合金|薄膜)/gu,
      (all,x)=>matches(all)?x+"-"+term("iron","铁"):all);
    return s;
  }

  // Limit smoothing to an attested construction in the corresponding
  // passage. A blanket deduplication would corrupt names, paired values
  // and legitimate phrases such as “研究研究方法”.
  // A provider can keep a printed approximation sign immediately after
  // translating it as 约. Remove just that duplicate cue, matching the full
  // reading (or a dimensionless interval) rather than a prefix of a number.
  function repeatedEstimate(source,text) {
    if(!/[~∼≈]/u.test(source) || !/约[为是]?\s*[~∼≈]/u.test(text) ||
       /["“”「」]/u.test(source+text))return text;
    function candidates(s) {
      const entries=Array.from(FulltextText.measurementTerms(s));
      // A decimal interval can denote a dimensionless property.
      for(const m of s.matchAll(/\d{1,6}\.\d{1,8}[–—]\d{1,6}\.\d{1,8}(?=$|[，。；）,;)]|\s+(?:at|in|over|for)\b)/gu))
        entries.push(m);
      return entries;
    }
    const key=m=>m[0].replace(/(?<=[A-Za-zµμ])\s+(?=[A-Za-zµμ])/gu,"·")
      .replace(/\s+/gu,"").replace(/µ/gu,"μ").replace(/％/gu,"%");
    const cues=new Map();
    for(const m of candidates(source)){
      const left=source.slice(Math.max(0,m.index-58),m.index);
      const note=/(?:^|[\s(,;:])([~∼≈])\s*(?:by\s+)?$/u.exec(left);
      if(!note || /(?:\d\s*(?:[A-Za-zμµ%]{1,6})?|\d\s*:|[=+×<>≥≤−–-])$/u.test(left.slice(0,note.index).trimEnd()))continue;
      const k=key(m);
      cues.set(k,(cues.get(k)||0)+1);
    }
    const del=[];
    for(const m of candidates(text)){
      const left=text.slice(Math.max(0,m.index-9),m.index);
      const dup=/(?:约[为是]|(?:^|[，。（(：；、\s])约)\s*([~∼≈]\s*)$/u.exec(left);
      const k=key(m);
      if(!dup || !cues.has(k))continue;
      const n=cues.get(k);
      if(n>0)del.push({key:k,start:m.index-dup[1].length,end:m.index});
      cues.set(k,n-1);
    }
    for(const span of del.sort((a,b)=>b.start-a.start))
      if(cues.get(span.key)===0)text=text.slice(0,span.start)+text.slice(span.end);
    return text;
  }

  function repeatedWording(source,value,dict){
    const custom=dict?.custom;
    if(!custom?.size)value=repeatedEstimate(source,value);
    // Mention an abrasive grade once. Identical mesh numbers in two
    // image panels or multiple grinding steps are distinct observations.
    if(value.includes("目") && !custom?.has("grit") && !custom?.has("abrasive paper") &&
       !/["“”‘’「」]|(?:^|\s)'(?=[A-Za-z])/u.test(source+" "+value)){
      const grades=Array.from(source.matchAll(/\b(?:ground|polished|abraded)(?:\s+down)?\s+(?:to|with|using)\s+(\d{2,4})[-‐ ]grit\s+(?:SiC\s+|silicon carbide\s+)?(?:abrasive\s+)?paper\b(?=\s*(?:[.,;]|$))/gi));
      if(grades.length===1 && (source.match(/\bgrit\b/gi)||[]).length===1){
        const grade=grades[0][1];
        const times=s=>(s.match(/\d+(?:\.\d+)?/g)||[]).filter(n=>n===grade).length;
        if(times(source)===1 && times(value)===2)
          value=value.replace(/((?:用|以)(\d{2,4})目\s*(?:(?:SiC|碳化硅)\s*)?砂纸(?:进行)?(?:打磨|研磨|抛光))(?:至|到)\2目(?=[，。；,;]|$)/gu,
            (all,action,n)=>grade===n?action:all);
      }
    }
    if(/^article\s+info(?:rmation)?$/i.test(source.trim()) && /^文章信息\s*摘要$/u.test(value.trim()))
      return custom?.get(source.trim().toLowerCase()) || "文章信息";
    if(/\bin (?:this|the present) study\b/i.test(source) && /\b(?:studied|investigated|examined)\b/i.test(source) &&
       !custom?.has("this study") && !custom?.has("in this study"))
      value=value.replace(/(^|[。！？]\s*)本研究研究了/gu,"$1本文研究了");
    if(/\b(?:through|by|via) (?:a )?martensitic transformation\b/i.test(source) && !custom?.has("martensitic transformation"))
      value=value.replace(/通过马氏体转变转变为/gu,"经马氏体转变形成");
    if(/\balloy design of (?:the )?[^.;]{1,60}\bsuperalloys?\b/i.test(source) && !custom?.has("alloy design"))
      value=value.replace(/(基(?:超|高温)合金)合金设计/gu,"$1的设计");
    return value;
  }

  function terminology(source, value, dict) {
    const folded = strip(source);
    const custom = dict?.custom || new Map();
    const term = (word, standard) => custom.get(word) || standard;
    const has = word => folded.toLowerCase().includes(word.toLowerCase());
    let s = mathProse(source,value,term);
    // Old replies can include a word fused to the edge of a formula.
    // Require the same phrase in the source. Leave the expression intact.
    if (source.includes("where") && !custom.has("where")) {
      s=s.replace(/(^|[，。；])(?:其中)?where\s*([Α-Ωα-ω](?:<sub>[^<>]{1,18}<\/sub>|[′″]))/gu,
        (all,p,x)=>source.includes("where"+x)?p+"其中"+x:all);
    }
    if (source.includes("the|")) {
      s=s.replace(/the(\|[A-Za-zΑ-Ωα-ω][^|\n]{1,100}\|)(values?)\b/gu,
        (all,x,key)=>source.includes(all)?x+term(key,"值"):all);
    }
    if (/<\/sub>particles[–-][a-z]{3,}/u.test(source)) {
      s=s.replace(/(<\/sub>)particles(?=[–-][\u3400-\u9fff])/gu,(_,end)=>end+term("particles","颗粒"));
    }
    // In alloy papers "phase former" describes how an element affects
    // the phase. Only correct the temporal sense next to the same named
    // phase. "The former sample" and "the former element" are unrelated.
    if(/\bformer\s+elements?\b/i.test(folded)){
      s=s.replace(/([α-ω]′{0,2})\s*(?:相)?前(?:一(?:种|个)?|者的?)元素/gu,(all,phase)=>{
        const noun=new RegExp("(?<![α-ω′])"+phase+"\\s+(?:phase\\s+)?former\\s+elements?\\b","iu").exec(folded);
        return noun?term(noun[0],phase+"相形成元素"):all;
      });
    }
    if (/\bsigma\s+(?:\(σ\)\s*)?phases?\b/i.test(folded)) {
      s=s.replace(/\bsigma\s*(?:[（(]σ[）)]\s*)?(?=相)/gu,()=>term("sigma","σ"));
    }
    if (/\bextrapolation of (?:the )?[\w -]{1,80}\bdata\b/i.test(folded)) {
      s=s.replace(/(数据的)\s*extrapolation\s*(?=一致|相符|吻合|表明|说明|显示|给出|提示)/giu,(_,start)=>start+term("extrapolation","外推结果"));
    }
    if (/\balloys?\b/i.test(folded) && folded.includes("β-brass")) {
      s=s.replace(/β-brass(?![\w-])/gu,()=>term("β-brass","β-黄铜"));
    }
    // Metal surface conversion and biochemical phosphorylation are not
    // interchangeable. Require English process and substrate evidence,
    // and leave an explicitly configured glossary in control.
    if (s.includes("磷酸") && /\bphosphat(?:ing|ed|i[sz](?:ing|ed|ation))\b/i.test(folded) &&
        /\b(?:metals?|powders?|alloys?|steel|iron|zinc|alumini?um|magnetic|ferrous|corrosion|ferromagnetic)\b/i.test(folded) &&
        !/\b(?:phosphorylat\w*|dephosphorylat\w*|proteins?|peptides?|enzymes?|kinases?|DNA|RNA)\b/i.test(folded) &&
        ![...custom.keys()].some(k=>/phosphat/i.test(k))) {
      s=s.replace(/磷酸化/g,"磷化");
      if (/\bphosphating (?:layer|film|coating)s?\b/i.test(folded)) {
        s=s.replace(/磷酸盐磷化(?=层|膜|涂层)/g,"磷化");
      }
    }
    if (has("graphene") || has("carbon") || has("paraffin") || has("urethane-acrylic") || has("water vapor")) {
      if (/\b(?:nanocluster|NC)@carbon(?:@|[\s,;.])/u.test(folded)) {
        s=s.replace(/\b(nanocluster|NC)@carbon(?=@|[\u3400-\u9fff，。、；])/gu,
          (all,name)=>folded.includes(name+"@carbon")?name+"@"+term("carbon","碳"):all);
        if (folded.includes("nanocluster@carbon")) {
          s=s.replace(/\bnanocluster(?=@(?:碳|carbon))/gu,()=>term("nanocluster","纳米团簇"));
        }
      }
      // A sentence-initial material name can come back capitalized from
      // a formula placeholder. Keep the element symbols case-sensitive.
      s = s.replace(/(?<![A-Za-z0-9_.-])([Gg]raphene|[Cc]arbon)(?=@[A-Z][a-z]?(?:<sub>|[@A-Z0-9]))/gu,
        (all,k) => {
          const key=k.toLowerCase();
          return has(key+"@") ? term(k,term(key,key==="graphene"?"石墨烯":"碳")) : all;
        })
        .replace(/\/(graphene|carbon|paraﬃn|paraffin|urethane-acrylic|water)(?=气凝胶|纳米管|复合材料|蒸气|界面|涂层|树脂|吸波材料)/gu,
          (all,k) => {
            const name = k.normalize("NFKC");
            if (!has("/"+name) || name==="water" && !has("water vapor")) return all;
            return "/" + term(name, {graphene:"石墨烯",carbon:"碳",paraffin:"石蜡",
              "urethane-acrylic":"聚氨酯丙烯酸酯",water:"水"}[name]);
          });
      if (/\/urethane-acrylic\s*\(PUA\)/i.test(folded)) {
        s=s.replace(/\/urethane-acrylic(?=[（(]PUA[)）])/g,()=>"/"+term("urethane-acrylic","聚氨酯丙烯酸酯"));
      }
      if (/\/paraffin\b/i.test(folded) && !/\/para\b/i.test(folded)) {
        s = s.replace(/\/para(?=复合材料)/g,()=>"/"+term("paraffin","石蜡"));
      }
    }
    // Replace a redundant verbal restatement only when the passage
    // itself names Gibbs energy and gives the full equality as well.
    // Keep the literal equation so the reader can still verify the sign.
    if (gibbsSource(source) && !dict?.custom?.has("Gibbs free energy")) {
      s=s.replace(/(?:已知)?ΔG\s*等于\s*ΔH\s*减去\s*T\s*[·×]\s*ΔS(?:[（(]\s*即|[，,]\s*即)\s*(ΔG\s*=\s*ΔH\s*[-−]\s*T\s*[·×]\s*ΔS)[）)]?(?=[。；])/gu,
        (_,equation)=>gibbsExplanation+equation);
    }
    if (/\b(?:S?TEM|SEM)\s+(?:elemental )?mapping\s+(?:measurements?|analysis|images?)\b/i.test(folded)) {
      s=s.replace(/\b(S?TEM|SEM) mapping(?=测量|分析|图像)/gu,
        (all,k)=>folded.includes(all) ? term(all,k+" 元素分布") : all);
    }
    if (/\bRaman\b.{0,42}\b(?:spectrum|spectra|measurements?)\b/i.test(folded)) {
      s=s.replace(/\bRaman(?=和|、|测量|分析|谱|光谱)/g,()=>term("Raman","拉曼"));
    }
    // A frequency sweep of the complex constitutive parameters is
    // commonly called a spectrum. Optical panels must keep their terms.
    if (/^Fig(?:ure)?\.?\s*\d/i.test(folded) && /\b(?:permittivity|permeability)\b/i.test(folded) &&
        /\b(?:spectra|spectrum)\b/i.test(folded) && /\b(?:vs\.?|versus|as a function of)\s+frequency\b/i.test(folded) &&
        !/\b(?:optic\w*|Raman|infrared|UV|visible|FTIR|XPS|luminescence|absorbance)\b/i.test(folded) &&
        ![...custom.keys()].some(k=>/\b(?:spectra|spectrum)\b/i.test(k))){
      s=s.replace(/((?:磁导率|介电常数)[^。；\n]{0,72}?随频率变化的)光谱(?=[。．.]?\s*$)/u,"$1曲线");
    }
    if (/Mössbauer (?:and [A-Z]+ )?(?:measurements?|spectra|spectroscopy)\b/u.test(folded)) {
      s=s.replace(/\bMössbauer(?=和|、|测量|分析|谱)/gu,()=>term("Mössbauer","穆斯堡尔"));
    }
    if (dict?.ema && /^Fig(?:ure)?\b/i.test(source) && /\bEMA performance\b/i.test(folded)) {
      s=s.replace(/\bEMA性能/g,()=>term("EMA","电磁波吸收")+"性能");
    }
    if (/\bEDS\s+(?:element(?:al)? )?mapping\b/i.test(folded)) {
      s = s.replace(/\bEDS\s*mapping\s*图像?/gi,()=>term("EDS mapping","EDS 元素分布图"));
    }
    if (/\bf[-‐‑–]theta\s+len(?:s|ses)\b/i.test(folded)) {
      s = s.replace(/\bf[-‐‑–]theta\s*(?=透镜|镜头)/gi,"f-θ ");
    }
    if (/\b(?:XPS|photoelectron|binding energ(?:y|ies)|spectr(?:um|a))\b/i.test(folded)) {
      s = s.replace(/(?<![a-zA-Z0-9])([A-Z][a-z]?)\s+([1-6])\s+([spdf])\b/g,
        (all,a,n,b) => new RegExp("\\b"+a+"\\s*"+n+"\\s*"+b+"\\b").test(folded) ? a+" "+n+b : all);
    }
    if (/\bsp[23][-‐‑–]hybrid/i.test(folded)) {
      s = s.replace(/(sp(?:<sup>[23]<\/sup>|[23]))[-‐‑–]hybrid(?:ized)?(?=碳|轨道|杂化)/gi,
        (all,p,offset,t) => p + (t.slice(offset+all.length).startsWith("杂化")?"":"杂化"));
    }
    if (has("martensite")) {
      s = s.replace(/([α-ω][′″]?)\s*and\s*([α-ω][′″]?)-马氏体/gu,
        (all,a,b) => new RegExp(a+"\\s*(?:-\\s*)?and\\s*"+b+"-martensite").test(folded) ? a+"-马氏体和"+b+"-马氏体" : all);
    }
    if (/\bpeak\s*\d+/i.test(folded)) {
      s = s.replace(/(?<![A-Za-z0-9_])peak\s*(\d{1,2})\b/g,
        (all,n) => new RegExp("\\bpeak\\s*"+n+"\\b","i").test(folded) ? term("peak","峰")+n : all);
    }
    if (/\b(?:eddy current|dielectric loss|thermal expansion)\s+coefficient/i.test(folded)) {
      s = s.replace(/(涡流|介电损耗|热膨胀)(?:参数)?\s*coefficient\s*[(（]([A-Za-zα-ω](?:<sub>[\da-z]{1,4}<\/sub>)?)[)）]\s*is\s*(?=常|用|可|表|定|由)/gu,
        (all,p,x) => source.includes(x) ? p + term("coefficient","系数") + "（"+x+"）" : all);
    }
    if (dict?.deltaMagnitude && /\bdelta value spectra?\b/i.test(folded)) {
      s=s.replace(/delta值谱/gi," |Δ| 值谱");
    }
    if(dict?.deltaMagnitude && ![...custom.keys()].some(k=>/\bdelta\b/i.test(k))){
      if(/\bdelta values?\b/i.test(folded))s=s.replace(/(?<![A-Za-z-])delta\s*值(?![（(]\|?Δ)/gi," |Δ| 值");
      if(/\bdelta[- ]function method\b/i.test(folded) && /\bimpedance\b/i.test(folded))
        s=s.replace(/(?<![A-Za-z-])delta\s*函数(?:方法|法)/gi," Δ 函数法");
    }
    if (/\bdelta\b/i.test(folded) && /Δ/.test(source)) {
      s = s.replace(/delta(?:值)?[（(](\|?Δ\|?)[)）]/gi, (all,d) => source.includes(d) ? " "+d+" " : all)
        .replace(/delta函数法[（(]Δ[)）]/gi,"Δ 函数法");
    }
    // Order numbers sometimes survive the model as hybrid "2nd阶".
    // Convert only a literal ordinal paired with "order" in both texts.
    if (/\b[1-9](?:<sup>)?(?:st|nd|rd|th)(?:<\/sup>)?[-– ]order\b/i.test(source)) {
      s=s.replace(/(?<![\d.])([1-9])(?:<sup>)?(st|nd|rd|th)(?:<\/sup>)?[-– ]?(?=阶)/gi,
        (all,n,k) => new RegExp("\\b"+n+"(?:<sup>)?"+k+"(?:</sup>)?[-– ]order\\b","i").test(source)
          ? "〇一二三四五六七八九"[+n] : all);
    }
    if (/\bBa[-‐–]ferrite\/[α-ω][-‐–]iron\b/.test(folded)) {
      s = s.replace(/\bBa[-‐–]ferrite\/([α-ω])[-‐–]iron\b/g,
        (all,g) => folded.includes(all) ? term("Ba-ferrite","钡铁氧体")+"/"+g+"-"+term("iron","铁") : all);
    }
    if (/\b(?:one|two|three) of the (?:key |main )?factors\b/i.test(folded)) {
      const counts = [...folded.matchAll(/\b(one|two|three) of the (?:key |main )?factors\b/gi)];
      const n = counts.length===1 && ({two:"两",three:"三"})[counts[0][1].toLowerCase()];
      if (n && !/\bone of\b/i.test(folded) && value.split("因素之一").length===2) {
        s=s.replace(/的因素之一(?=\s*(?:<sup>)?\[\d|[。，])/u,"的"+n+"个因素");
      }
    }
    // Restore separators in compound names only when the source spells
    // every component and puts the same abbreviation right after the name.
    if (/[a-z][‐–-][A-Z]/.test(source)) {
      for (const m of source.matchAll(/\b([A-Z][a-z]{2,20}(?:[-‐–][A-Z][a-z]{2,20}){1,3})\s*\(([A-Z]{2,6})\)/g)) {
        const parts=m[1].split(/[-‐–]/);
        const rx = new RegExp("\\b"+parts.join("[-‐–]?")+"(?=\\s*[（(]"+m[2]+"[)）])","g");
        s=s.replace(rx,parts.join("–"));
      }
    }
    if (/\b(?:Refs?|References?)\.?\s*\[/.test(folded) && /\b(?:permission|reproduced|adapted)\b/i.test(folded)) {
      s=s.replace(/经参考文献(?=\s*\[\d)/gu,"经文献")
        .replace(/经许可转载自参考文献(?=\s*\[\d)/gu,"经许可转载自文献");
    }
    return s;
  }

  const ionRE = /(?<![A-Za-z0-9]|<\/sub>)((?:[A-Z][a-z]?(?:<sub>[\d.−–+xy-]{1,9}<\/sub>)?){1,8})(?:<sup>([1-9]?)([+−-]?)<\/sup>)?(?![A-Za-z0-9]|<su[bp]>)/gu;
  function ions(text) {
    const groups = new Map();
    for (const m of text.matchAll(ionRE)) {
      if (!groups.has(m[1])) groups.set(m[1],[]);
      groups.get(m[1]).push({offset:m.index, full:m[0], power:m[2], sign:m[3]});
    }
    return groups;
  }

  // Recover a lost charge only when every instance of this formula in
  // the original has the SAME explicit charge, with the same multiplicity.
  // Never change an explicit opposite sign, stoichiometry or oxidation state.
  function charges(source,value) {
    if (!/<sup>[1-9]?[+−-]<\/sup>/.test(source)) return value;
    const english=ions(source), chinese=ions(value), fixes=[];
    for (const [k,list] of english) {
      const ref=list[0], found=chinese.get(k);
      if (!ref.sign || !found || list.length!==found.length || list.some(x=>x.full!==ref.full)) continue;
      if (found.some(x=>x.full!==ref.full && (x.sign || (x.power??"")!==ref.power))) continue;
      // Do not turn isolated letters in equations into ions.
      if (!ref.power && !k.includes("<sub>") && k.length<2) continue;
      if (found.some(x=>/^\s*[+−-]/u.test(value.slice(x.offset+x.full.length)))) continue;
      for (const x of found) if (!x.sign) fixes.push([x.offset,x.full,ref.full]);
    }
    for (const [offset,match,replacement] of fixes.sort((a,b)=>b[0]-a[0])) {
      value=value.slice(0,offset)+replacement+value.slice(offset+match.length);
    }
    return value;
  }

  // A lost operator can be restored only if BOTH operands (including
  // indices and powers) line up with a single operation in the original.
  const operand = String.raw`[Δδ]?[A-Za-zα-ωΑ-Ω](?:<sub>[A-Za-z0-9()α-ω.+−-]{1,20}<\/sub>)?(?:<sup>[+−-]?\d{1,3}<\/sup>)?`;
  function expressions(source,value) {
    if (source.includes("=") && value.includes("=")) {
      const terms = new Map();
      const rx = new RegExp("(?<![A-Za-z0-9])("+operand+")\\s*(?:([−+×÷-])\\s*)?(?=("+operand+")(?![A-Za-z0-9]|<su[bp]>))","gu");
      for (const [whole,a,op,b] of source.matchAll(rx)) {
        if (!a.includes("<su") || !b.includes("<su")) continue;
        const k=a+"\n"+b;
        terms.set(k,terms.has(k)&&terms.get(k)!==op ? null : op);
      }
      for (const [k,op] of terms) {
        if (!op || op==="-") continue;
        const [a,b]=k.split("\n");
        if (value.includes(a+b)) {
          const joined=new RegExp("(?<![A-Za-zα-ωΑ-Ω0-9])"+quote(a+b)+"(?!<su[bp]>)","gu");
          if (Array.from(value.matchAll(joined)).length===1) value=value.replace(joined,()=>a+" "+op+" "+b);
        }
      }
      // Some converters drop all Δ glyphs but preserve every operator
      // in a displayed inline equality. Match the entire relation.
      const equality=/Δ([A-Za-z])\s*=\s*Δ([A-Za-z])\s*([−+-])\s*([A-Za-z])\s*([×·])\s*Δ([A-Za-z])(?![a-zA-Z0-9<])/gu;
      for (const [,a,b,sign,c,times,d] of source.matchAll(equality)) {
        const re = new RegExp("(?<![A-Za-z0-9Δ])"+a+"\\s*=\\s*"+b+"\\s*"+(sign==="+"?"\\+":"[-−]")+"\\s*"+c+"\\s*"+times+"\\s*"+d+"(?![A-Za-z0-9<])","gu");
        if ([...value.matchAll(re)].length===1 && !re.test(source)) {
          value=value.replace(re,"Δ"+a+" = Δ"+b+" "+(sign==="+"?"+":"−")+" "+c+" "+times+" Δ"+d);
        }
      }
    }
    if (source.includes("×") && source.includes("10<sup>")) {
      value = value.replace(/(?<![.\d])(\d{1,8}(?:\.\d{1,9})?)\s+(10<sup>[+−-]?\d{1,3}<\/sup>)/g,
        (all,k,p) => new RegExp("(?<![.\\d])"+quote(k)+"\\s*×\\s*"+quote(p)).test(source) ? k+" × "+p : all);
    }
    if (/<\/sub>\)<sub>[A-Za-z]{1,5}<\/sub>/.test(source)) {
      value=value.replace(/([a-zA-Zα-ω]<sub>[\w()+.−-]{1,18})\)<\/sub>([a-zA-Z]{1,5})(?![a-zA-Z])/gu,
        (all,x,y) => {
          const fixed=x+"</sub>)<sub>"+y+"</sub>";
          return source.includes(fixed) && !source.includes(all) ? fixed : all;
        });
    }
    if (/\d[\u0304\u0305]/u.test(source) && /plane|Miller|diffraction|crystal|space[\s-]*group/i.test(source)) {
      // Restore only a uniquely identifiable omitted sign. A second
      // spelling with the same digits, a conflicting sign, or a possible
      // square-bracket citation requires review instead of a guess.
      function unique(s){
        const entries=new Map();
        for(const t of FulltextText.barredIndices(s,true))
          entries.set(t.bare,entries.has(t.bare)?null:t);
        return entries;
      }
      const original=unique(source);
      for(const entry of Array.from(unique(value).values()).reverse()){
        if(!entry)continue;
        if(entry.bare!==entry.key || entry.text.startsWith("["))continue;
        const match=original.get(entry.bare);
        if(!match || match.key===entry.bare)continue;
        value=value.slice(0,entry.start)+match.text+value.slice(entry.end);
      }
    }
    return value;
  }

  function complexComponents(source,value) {
    // The order of the two components follows the exact source equation.
    // Do not guess it for bare lists, different signs, indexed variants or
    // multiple expressions sharing a variable and operator.
    const pair=/(?<![A-Za-zα-ωΑ-Ω0-9])([εμ])([′″]{0,2})(\s*([+−-])\s*([ij])\s*)\1([′″]{0,2})(?![′″‴'’"”A-Za-z0-9]|\s*<su[bp]>)/gu;
    const id=(base,op,j)=>base+(op==="-"?"−":op)+j;
    const forms=new Map();
    for(const [,base,a,,op,j,b] of source.matchAll(pair)) {
      const k=id(base,op,j);
      const marks=[a,b].map(x=>x.replace("′′","″"));
      forms.set(k,!forms.has(k) && marks.slice().sort().join("")==="′″" &&
        marks.every(x=>x.length===1) ? marks : null);
    }
    const seen=new Set();
    for(const [,base,,,op,j] of value.matchAll(pair)) {
      const k=id(base,op,j);
      if (seen.has(k)) forms.delete(k);
      seen.add(k);
    }
    return value.replace(pair,(all,base,a,mid,op,j,b)=>{
      const form=forms.get(id(base,op,j));
      if(!form || [a,b].some(x=>x && !/^(?:′|″|′′)$/u.test(x))) return all;
      return base+form[0]+mid+base+form[1];
    });
  }

  function subscripts(source, value) {
    if (/[εϵɛμµ](?:<sub>[^<>]{1,12}<\/sub>)?[ʹʺ′″‴]/u.test(source)) {
      source=FulltextText.componentPrimes(source);
      value=FulltextText.componentPrimes(value);
    }
    if (/[εμ][′″]/u.test(source) && /[εμ]/u.test(value)) value=complexComponents(source,value);
    const text = strip(source);
    if (/\b(?:scattering|S)[- ]parameters?\b/i.test(text)) {
      value = value.replace(/(?<![A-Za-z0-9])S([1-9][1-9])(?![A-Za-z0-9])/gu,(all,n) =>
        new RegExp("\\bS"+n+"\\b").test(text) && !new RegExp("\\b(?:sample|specimen)\\s+S"+n+"\\b","i").test(text)
          ? "S<sub>"+n+"</sub>" : all);
    }
    if (/Φ(?:in|out)\b/.test(text) && /diameter|toroid|ring[- ]shaped/.test(text)) {
      value = value.replace(/Φ(?:<sub>)?(in|out)(?:<\/sub>)?\s*[:：]\s*(?=\d)/g,
        (all,idx) => text.includes("Φ"+idx) ? "Φ<sub>"+idx+"</sub> = " : all);
    }
    if (/\btan\s*δ<sub>u<\/sub>/.test(source) && !/δ<sub>μ<\/sub>/.test(source) &&
        !/δ<sub>u<\/sub>/.test(value) && value.split("δ<sub>μ</sub>").length===2 &&
        source.split("δ<sub>u</sub>").length===2) {
      value=value.replace(/(tan\s*δ<sub>)μ(<\/sub>)/u,"$1u$2");
    }
    return value.replace(/([εμ])(<sub>[a-z]{1,4}<\/sub>)<sup>([’′']{1,3})<\/sup>/gu,
      (all,g,sub,p) => source.includes(all) ? g+["","′","″","‴"][p.length]+sub : all);
  }

  const unit = "(?:[kMGT]?Hz|[mnpμµk]?m|[μµmnp]?s|[μµmk]?W|[kMGT]?Pa|[kM]?J|[μµmk]?A|[kM]?V|[kM]?eV|k?Oe|m?T|dB|[μµm]?L|[kmμµ]?g|mol|emu|K|°C)";
  const quantity = new RegExp("\\b(irradiance|power density|energy density|current density|frequency|wavelength|thickness|temperature|diameter|power|resistivity|conductivity|pressure)\\s+(?:of|is|was|reached|equal to)\\s+([+−-]?\\d{1,6}(?:\\.\\d{1,9})?(?:\\s*×\\s*10<sup>[−+-]?\\d{1,3}</sup>)?\\s*"+unit+"(?:[ /·]+(?:mm|cm|nm|m|K|s|mol|g)(?:<sup>[+-−]?\\d{1,2}</sup>)?){0,3})\\s*\\.$","u");
  const quantityNames = new Map([
    ["irradiance","辐照度"], ["power density","功率密度"], ["energy density","能量密度"],
    ["current density","电流密度"], ["frequency","频率"], ["wavelength","波长"],
    ["thickness","厚度"], ["temperature","温度"], ["diameter","直径"],
    ["power","功率"], ["resistivity","电阻率"], ["conductivity","电导率"], ["pressure","压力"]
  ]);
  // This is not extrapolation. Restore an omitted final measurement only
  // after the same physical quantity, with no following prose, qualifier,
  // second candidate, reference, or ambiguity about the insertion point.
  function ending(source,value) {
    if (!/(?:为|达到|等于)\s*[。.]?\s*$/u.test(value)) return value;
    const match=source.trim().match(quantity);
    if (!match || !value.replace(/(?:为|达到|等于)\s*[。.]?\s*$/u,"").endsWith(quantityNames.get(match[1]))) return value;
    const qty=match[2], lead=source.slice(Math.max(0,match.index-90),match.index);
    if (/\b(?:no|not|never|without|neither|nor|lower|higher|less|more|about|below|above|between|than|approx\w*|almost|nearly|from|only)\b/i.test(lead) ||
        compact(value).includes(compact(qty)) ||
        new RegExp("\\b"+match[1]+"\\b","i").test(source.slice(0,match.index)) ||
        /(?:未|没有|近似|最多|仅|至少|小于|大于|超过).{0,10}为[。.]?$/.test(value)) return value;
    return value.replace(/[\s。.]*$/u,"") + qty.replace(/\s*×\s*/g," × ") + "。";
  }

  // Some providers put the measured number before "值为" and the
  // variable after it. Reorder intact pairs backed by the same
  // "symbol value of amount" in the source. Never guess a missing sign.
  function valueOrder(source,draft) {
    if(!draft.includes("值为") || !/\bvalue of\b/i.test(source))return draft;
    const symbol="([A-ZΑ-Ωα-ω][A-Za-z]{0,3}(?:<sub>[A-Za-z0-9α-ωΑ-Ω]{1,12}</sub>)?)";
    const amount="([+−–-]?\\d{1,8}(?:\\.\\d{1,8})?\\s*"+unit+")";
    const rx=new RegExp("(?<![A-Za-z0-9])"+symbol+"\\s+value of\\s+"+amount+
      "(?![A-Za-z0-9/·]|\\s*<su[bp]>)","gu");
    const key=(s,n)=>s+"="+compact(n).replace(/[−–]/g,"-").replace(/µ/g,"μ");
    const confirmed=new Set(Array.from(source.matchAll(rx),m=>key(m[1],m[2])));
    if(!confirmed.size)return draft;
    const inverted=new RegExp("(?<![A-Za-z0-9.+−–-])"+amount+"\\s*的?值为\\s*"+symbol+
      "(?=$|[，。；、）.,;)]|<sup>)","gu");
    return draft.replace(inverted,(all,n,s,at)=>
      confirmed.has(key(s,n)) ? (draft[at-1]==="时"?"的":"")+s+"值为"+n : all);
  }

  // A change in the measured quantity and a change in an experimental
  // condition can have opposite signs. Keep both subjects. The dimension
  // of the shared unit determines which one can own the numerical series.
  const trendNumber=String.raw`(?:0|[1-9]\d{0,6})(?:\.\d{1,7})?`;
  const trendSymbol=String.raw`(?:M(?:[sSrR]|<sub>[sSrR]</sub>)|H(?:[cC][iI]?|<sub>[cC][iI]?</sub>))`;
  const inverse=String.raw`(?:<sup>[−-]1</sup>|⁻¹)`;
  const trendUnit=String.raw`(?:emu\s*(?:/\s*g|g\s*${inverse})|A\s*m\s*(?:<sup>2</sup>|²)\s*(?:/\s*kg|kg\s*${inverse})|k?A\s*/\s*m|k?Oe)`;
  const unitEnd=String.raw`(?![\w/·^%²³⁰¹⁻]|\s*(?:<su[bp]>|[/·×±∓−–]))`;
  const axisTerms=new Map([["thickness",/厚度$/u],["diameter",/(?:直径|粒径)$/u],["size",/(?:尺寸|粒径|大小)$/u],
    ["concentration",/浓度$/u],["temperature",/温度$/u],["content",/含量$/u],["time",/时间$/u]]);
  function dimensionMatches(symbol,u){
    if(!u)return false;
    if(/^temperature$/i.test(symbol))return /^(?:[°℃]|K)/u.test(u);
    if(symbol[0]==="M")return /^(?:emu|A\s*m)/u.test(u);
    return symbol[0]==="H" && /^k?(?:A\s*\/|Oe)/u.test(u);
  }
  function amountOwner(source,text,dict){
    if(!/随(?:着)?/u.test(text) || !/\bfrom\b/u.test(source) ||
       !/\bwith\s+(?:the\s+)?(?:increase|decrease)\s+(?:in|of)\b/u.test(source))return text;
    const sourceAxis=String.raw`(?<axis>[^,.;:!?()\n]{0,65}?\b(?<key>${[...axisTerms.keys()].join("|")}))`;
    const series=new RegExp(
      String.raw`(?<![\w+\-−])(?<symbol>${trendSymbol})\s+(?:(?:gradually|steadily|progressively)\s+)?`+
      String.raw`(?<slope>increas|decreas)(?:es|ed)\s+with\s+(?:the\s+)?(?<control>increase|decrease)\s+(?:of|in)\s+${sourceAxis}`+
      String.raw`\s+from\s+(?<a>${trendNumber})\s+to\s+(?<b>${trendNumber})(?:\s+and\s+(?<c>${trendNumber}))?\s*(?<unit>${trendUnit})${unitEnd}`+
      String.raw`(?=$|[,;.]|\s+(?:as|for|when|at|in|during)\b)`,"gu");
    const hits=Array.from(source.matchAll(series));
    if(hits.length!==1)return text;
    const m=hits[0],e=m.groups,dir=e.slope==="increas"?1:-1;
    if(!dimensionMatches(e.symbol,e.unit) || e.control.startsWith(e.slope) ||
        dir*(Number(e.b)-Number(e.a))<=0 || (e.c && dir*(Number(e.c)-Number(e.b))<=0))return text;
    const before=source.slice(Math.max(0,m.index-96),m.index);
    if(!/(?:^|[.!?;]\s+|,\s+)(?:[Tt]he\s+)?$/u.test(before) ||
       /\b(?:without|unlikely|hypothetical|never|not|neither|whether|if|assuming)\b/iu.test(before.split(/[.!?;]/u).at(-1)) ||
       /\b(?:not|no|without|ratio|versus|and|or|from|between|to|constant)\b/iu.test(e.axis))return text;
    const shifted=new RegExp(
      String.raw`(?<lead>随着?)(?<axis>[^，。；、,;:：\n（）()]{1,58}?)(?:从|由)\s*(?<a>${trendNumber})\s*`+
      String.raw`(?<control>增加|增大|增厚|升高|减小|减少|降低|下降)(?:至|到)\s*(?<b>${trendNumber})`+
      String.raw`(?:\s*(?:以及|和|及|、)\s*(?<c>${trendNumber}))?\s*(?<unit>${trendUnit})${unitEnd}`+
      String.raw`(?<comma>[，,]\s*)(?<symbol>${trendSymbol})(?<pace>逐渐|逐步|不断|持续)?(?<slope>增加|升高|增大|下降|降低|减小|减少)(?=$|[。；，,;.]|<sup>)`,"gu");
    const choices=Array.from(text.matchAll(shifted));
    if(choices.length!==1)return text;
    const t=choices[0],z=t.groups,rise=v=>/^(?:增|升)/u.test(v)?1:-1;
    if(rise(z.slope)!==dir || rise(z.control)===dir || !axisTerms.get(e.key).test(z.axis) ||
       /(?:未|不|没有|未必|或者|和|以及|与|或|同时|保持|分别|二者|两种)/u.test(z.axis) ||
       z.symbol!==e.symbol || compact(z.unit)!==compact(e.unit) ||
       z.a!==e.a || z.b!==e.b || z.c!==e.c)return text;
    // Any formula or digit in the condition must have survived in place.
    const labels=v=>(v.match(/[A-Z][A-Za-z0-9]*(?:<sub>[\d.]+<\/sub>[A-Za-z0-9]*)*|\d+/gu)||[]).join("|");
    if(labels(e.axis)!==labels(z.axis))return text;
    const expected=[e.a,e.b,e.c].filter(Boolean).join("|");
    function unique(s){
      const values=s.match(/\d+(?:\.\d+)?/gu)||[];
      const seq="|"+values.join("|")+"|",find="|"+expected+"|";
      const first=seq.indexOf(find);
      return first>=0 && first===seq.lastIndexOf(find);
    }
    if(!unique(source) || !unique(text))return text;
    if([...dict?.custom||[]].some(([term,to])=>(term && m[0].toLowerCase().includes(term.toLowerCase())) ||
          (to && t[0].includes(to))))return text;
    const pace=z.c?"依次":z.pace||"",tail=z.c?"和"+z.c:"";
    const fixed=z.lead+z.axis+z.control+z.comma+z.symbol+"从"+z.a+pace+(dir>0?"升至":"降至")+z.b+tail+" "+z.unit;
    return text.slice(0,t.index)+fixed+text.slice(t.index+t[0].length);
  }

  // A translator may preserve English sentence-final "with increasing
  // X content" as a detached Chinese adverbial. Move that entire clause
  // only when its chemical label and both measured endpoints match.
  function trailingCondition(source,text,dict){
    if(!text.includes("，随着") || !/\bwith (?:increasing|decreasing)\b/iu.test(source) ||
        (dict?.custom?.length || dict?.custom?.size))return text;
    const label=String.raw`(?:[A-Z][a-z]?(?:<sub>[\d./]{1,8}</sub>)?){1,6}`;
    const pair=new RegExp(
      "(?<![\\w-])(increas|decreas)(?:es|ed) (?:gradually |steadily )?from ("+trendNumber+")\\s*("+trendUnit+
      ") to ("+trendNumber+")\\s*("+trendUnit+") with (increasing|decreasing) (\\(?"+label+"\\)?) contents?\\.(?=\\s|$)","gu");
    const claims=Array.from(source.matchAll(pair));
    if(claims.length!==1)return text;
    const [,slope,a,u,b,v,control,material]=claims[0];
    if(material.startsWith("(")!==material.endsWith(")") || compact(u)!==compact(v) ||
        (slope==="increas" ? +a>=+b : +a<=+b))return text;
    const end=new RegExp("(^|[。！？])([^。！？；，、：\\s\\d]{2,28}从("+trendNumber+")\\s*("+trendUnit+
      ")(升|降)至("+trendNumber+")\\s*("+trendUnit+"))，(随着(\\(?"+label+"\\)?)含量的(增加|减少))。","gu");
    const hits=Array.from(text.matchAll(end));
    if(hits.length!==1)return text;
    const [all,stop,statement,x,ux,verb,y,uy,condition,name,change]=hits[0];
    if(x!==a || y!==b || compact(ux)!==compact(u) || compact(uy)!==compact(v) ||
        (verb==="升")!==(slope==="increas") || (change==="增加")!==(control==="increasing") ||
        name!==material || /[未非不无]|没有|分别|同时|并且/u.test(statement))return text;
    return text.replace(all,()=>stop+condition+"，"+statement+"。");
  }

  // In a passive construction "can be described by a … law", the verb
  // sometimes disappears after a line break. Require one explicit verb,
  // one matching noun and a Chinese clause that ends with that bare noun.
  function missingPredicate(source,text,dict){
    if(!/可(?:以)?用/u.test(text) || !/\bdescribed\b/iu.test(source) || (dict?.custom?.length || dict?.custom?.size))return text;
    const src=Array.from(source.matchAll(/\b(?:may|can) be described (?:using|by) (?:a|an|the) (?:[A-Za-z-]{2,20} ){0,4}(law|model|equation)\.(?=\s|$)/gu));
    const draft=Array.from(text.matchAll(/可(?:以)?用[\p{Script=Han}A-Za-z-]{0,16}?(规律|定律|模型|方程)(?=。)/gu));
    if(src.length!==1 || draft.length!==1)return text;
    const m=src[0],z=draft[0];
    const noun={law:["规律","定律"],model:["模型"],equation:["方程"]};
    if(!noun[m[1]].includes(z[1]) || /(?:不|未|无|还|尚|也|即)$/u.test(text.slice(0,z.index)) ||
        /(?:描述|表述|说明|模拟|拟合|预测|解释|表示|计算|适用|采用|遵循|符合|与|和|或|等|的为)/u.test(z[0]) ||
        /\b(?:no|not|neither|without|never|cannot)\b/iu.test(source.slice(Math.max(0,m.index-100),m.index)))return text;
    const clause=text.slice(Math.max(0,z.index-45),z.index).split(/[，。！？；]/u).at(-1);
    if(!/\p{Script=Han}/u.test(clause) || /描述|表述|模拟|拟合|解释|计算|采用|表示|分别/u.test(clause))return text;
    return text.replace(z[0]+"。",z[0]+"描述。");
  }

  // A contradiction in the printed article is evidence for review, never
  // authorization to reverse a verb, infer a minus sign or change a number.
  function sourceTrend(source){
    if(!/\bfrom\b/u.test(source) || !/\b(?:decrease|increase)/iu.test(source) || source.length>32000)return;
    const number=(side)=>String.raw`(?:[∼≈~]\s*)?(?<${side}>${trendNumber})(?:\s*±\s*(?<${side}Err>${trendNumber}))?`;
    const units=String.raw`(?:${trendUnit}|°\s*C|℃|K)${unitEnd}`;
    const pair=new RegExp(
      String.raw`\bfrom\s+${number("lo")}(?:\s*(?<u>${units}))?(?:\s+\(at\s+${trendNumber}\s*(?:K|°\s*C)\))?`+
      String.raw`\s+to\s+${number("hi")}\s*(?<v>${units})(?=$|[,;.)]|\s+(?:\(|at\b|with\b|as\b|and\b|when\b|during\b))`,"gu");
    const symbol=String.raw`(?:[Tt]emperature|${trendSymbol})`;
    const direct=new RegExp(String.raw`(?<![\w-])(${symbol})\s+(?:(?:gradually|steadily|slightly)\s+)?(increase|decrease)[ds]?\s+$`,"u");
    const relative=new RegExp(
      String.raw`\b([Dd]ecrease|[Ii]ncrease)\s+in\s+(${symbol})\s+(?:was|is)\s+(?:by\s+)?(?:[a-z]+\s+){0,3}`+
      String.raw`(?:[~∼≈]\s*)?${trendNumber}\s*%\s*[—–,:]\s*$`,"u");
    for(const m of source.matchAll(pair)){
      const l=source.slice(Math.max(0,m.index-140),m.index);
      const a=direct.exec(l),b=!a&&relative.exec(l);
      if(!a&&!b)continue;
      const prefix=l.slice(0,(a||b).index).split(/[.;,!?]/u).at(-1);
      if(/\b(?:not|never|no|neither|without|except|whether|if|assuming|predicted|hypothetical|unlikely|range|difference|rate)\b/iu.test(prefix) ||
         b&&/\b(?:not|no|never|under|less|over|only\s+if)\b/iu.test(b[0]))continue;
      const subject=a?a[1]:b[2],verb=a?a[2]:b[1],g=m.groups;
      if(!dimensionMatches(subject,g.v) || g.u&&compact(g.u)!==compact(g.v))continue;
      const sign=/^inc/i.test(verb)?1:-1;
      const gap=(Number(g.lo)-Number(g.hi))*sign;
      if(gap>Number(g.loErr||0)+Number(g.hiErr||0)+1e-9)
        return {index:m.index-(a||b)[0].length,first:g.lo,last:g.hi};
    }
  }

  // Only relocate a combining mark on a copied Latin name. The letters,
  // case, accent inventory and unique spelling in this paragraph must all
  // agree; never add an absent accent or transliterate another language.
  function nameAccents(source,text,dict){
    if(!/[^\x00-\x7f]/u.test(source) || !/\p{M}/u.test(text.normalize("NFD")))return text;
    const words=/(?<![\p{Script=Latin}\p{M}\d@/_.-])[\p{Script=Latin}\p{M}]{4,40}(?![\p{Script=Latin}\p{M}\d@/_-])/gu;
    const marks=s=>s.replace(/[^\p{M}]/gu,"");
    const distinct=new Map();
    for(const [v,isSource] of [[source,true],[text,false]])for(const m of v.matchAll(words)){
      const n=m[0].normalize("NFD"),letters=n.replace(/\p{M}/gu,"");
      if(!/^[A-Z][a-z]{3,30}$/u.test(letters))continue;
      const slot=distinct.get(letters)||[[],[]];
      slot[isSource?0:1].push({at:m.index,raw:m[0],n,marks:marks(n)});
      distinct.set(letters,slot);
    }
    const changes=[];
    for(const [original,draft] of distinct.values()){
      if(original.length!==1 || draft.length!==1)continue;
      const [a]=original,[b]=draft;
      if(a.n===b.n || a.marks!==b.marks || !/^[\u0300-\u030c\u0327\u0328]$/u.test(a.marks))continue;
      if([...dict?.custom||[]].some(([term,to])=>term?.toLowerCase().includes(a.raw.toLowerCase()) || to?.includes(b.raw)))continue;
      changes.push({at:b.at,end:b.at+b.raw.length,value:a.raw});
    }
    for(const c of changes.sort((a,b)=>b.at-a.at))text=text.slice(0,c.at)+c.value+text.slice(c.end);
    return text;
  }

  // A provider may place the second coefficient twice, once immediately
  // after a complete symbolic equality. An echoed value is removable only
  // when the source identifies both operands and the second material.
  function coefficientEcho(source,value) {
    if(!value.includes("=") || !value.includes("为") || !source.includes("="))return;
    const doubled=/(?<![A-Za-z0-9_Α-Ωα-ω])(?<equation>[A-Za-zΑ-Ωα-ω](?:<sub>[A-Za-z0-9Α-Ωα-ω]{1,6}<\/sub>)?\s*=\s*(?<base>[A-Za-zΑ-Ωα-ω]))(?<extra>\s*值?为\s*(?<factor>\d{1,4}(?:\.\d{1,6})?\s*\k<base>))\s*[,，;；]\s*(?<label>[^。！？,，；;\n]{1,23}?)\s*为\s*\k<factor>(?=\s*(?:[。！？,，；;.、]|$))/gu;
    const hits=Array.from(value.matchAll(doubled));
    if(!hits.length)return;
    const m=hits[0],compact=s=>s.replace(/\s/g,"");
    const equation=compact(m.groups.equation),factor=compact(m.groups.factor),material=compact(m.groups.label);
    const pairs=Array.from(source.matchAll(/(?<![A-Za-z0-9_Α-Ωα-ω])([A-Za-zΑ-Ωα-ω](?:<sub>[A-Za-z0-9Α-Ωα-ω]{1,6}<\/sub>)?)\s*=\s*([A-Za-zΑ-Ωα-ω])\s+for\s+([A-Za-z][A-Za-z0-9 ‐-]{0,48}?)\s+and\s+(\d{1,4}(?:\.\d{1,6})?\s*\2)\s+for\s+(pure\s+)?([A-Z][a-z]?|[A-Z]\d{1,4})(?=\s*(?:\.(?![A-Za-z0-9])|[,;)]|$))/gu));
    if(hits.length!==1 || pairs.length!==1)return {review:true};
    const [,symbol,base,first,scaled,pure,label]=pairs[0];
    // A match inside a signed or compound left operand does not establish
    // a whole equality. Keep the draft for review if either context differs.
    const compound=(s,i)=>/[0-9+\-−–—±∓×·⋅*/÷=≠≈<>≤≥^_]\s*$/u.test(s.slice(0,i));
    if(compound(source,pairs[0].index) || compound(value,m.index) ||
       compact(source).split(equation).length!==2 ||
       equation!==symbol+"="+base || factor!==compact(scaled) ||
       material!==(pure?"纯":"")+label || first.split(/\s+/).includes(label) ||
       (pure && !FulltextText.isElementSymbol(label)) ||
       compact(source).split(factor).length!==2 || compact(value).split(factor).length!==3 ||
       compact(value).split(equation).length!==2)return {review:true};
    const cut=m.index+m.groups.equation.length;
    return {text:value.slice(0,cut)+value.slice(cut+m.groups.extra.length)};
  }

  // Recover a missing part of a measured series only if at least two
  // other labelled equalities survived side by side. Every surviving
  // assignment must agree on case, identifier, value, sign, exponent and
  // unit. A disagreement is a warning, never permission to overwrite.
  const listedAmount = new RegExp("([A-Za-zα-ωΑ-Ω])<sub>([A-Za-zα-ωΑ-Ω0-9+−.-]{1,20})</sub>\\s*=\\s*([+−-]?\\d{1,6}(?:\\.\\d{1,8})?)\\s*("+
    unit+"(?:\\s*[/·]\\s*(?:nm|mm|cm|m|s|g|kg|mol|K))?(?:\\s*<sup>[−+-]?\\d{1,2}</sup>)?)(?![A-Za-z0-9/·]|\\s*<su[bp]>)","gu");
  function assignments(en,zh) {
    if (!en.includes("<sub>") || !zh.includes("<sub>") || (en.match(/=/g)||[]).length<3) return zh;
    const canonical=s=>compact(s).replace(/[−–]/g,"-").replace(/µ/g,"μ");
    function series(s) {
      const groups=[];
      for(const m of s.matchAll(listedAmount)) {
        const entry={start:m.index,end:m.index+m[0].length,base:m[1],id:canonical(m[2]),unit:canonical(m[4]),
          label:m[1]+"<sub>"+m[2]+"</sub>",num:m[3],value:canonical(m[0]),raw:m[0].replace(/\s*=\s*/g," = ")};
        const group=groups.at(-1),prev=group?.at(-1);
        if(prev && prev.base===entry.base && prev.unit===entry.unit && /^\s*[,，、]\s*$/.test(s.slice(prev.end,entry.start))) group.push(entry);
        else groups.push([entry]);
      }
      return groups;
    }
    const a=series(en),b=series(zh),matches=[];
    if (a.length>50 || b.length>50) return zh;
    const source=canonical(en),value=canonical(zh);
    for (const complete of a) {
      if (complete.length<3 || complete.length>14 || new Set(complete.map(x=>x.id)).size!==complete.length ||
          complete.some(x=>source.split(canonical(x.label)+"=").length!==2)) continue;
      for (const partial of b) {
        if (partial.length<2 || partial.length>=complete.length ||
            complete[0].base!==partial[0].base || complete[0].unit!==partial[0].unit) continue;
        const indices=partial.map(x=>complete.findIndex(y=>x.value===y.value));
        if (indices.some((i,j)=>i<0 || j && i<=indices[j-1])) continue;
        const omitted=complete.filter((_,i)=>!indices.includes(i));
        if (omitted.some(x=>value.includes(canonical(x.label)) || value.includes(canonical(x.num)+x.unit))) continue;
        if (partial.some(x=>value.split(x.value).length!==2)) continue;
        matches.push([partial[0].start,partial.at(-1).end,complete.map(x=>x.raw).join("、")]);
      }
    }
    if (matches.length!==1) return zh;
    const [left,right,replacement]=matches[0];
    const comma=/\p{Script=Han}$/u.test(zh.slice(0,left)) && !/(?:为|是|有|即|取|测得|其中)$/u.test(zh.slice(0,left));
    return zh.slice(0,left)+(comma?"，":"")+replacement+zh.slice(right);
  }
  function bonds(en,zh) {
    // Use the bond established by original PDF geometry. A single dash,
    // aromatic bond or ambiguous source is not evidence of a double bond.
    if (!zh.includes("––") || !en.includes("=") || en.includes("––")) return zh;
    return zh.replace(/(?<![A-Za-z])([CNOS])––([CNOS])(?![A-Za-z])/g,(pair,a,b)=>{
      const count=(s,t)=>Array.from(s.matchAll(new RegExp("(?<![A-Za-z])"+t+"(?![A-Za-z])","g"))).length;
      const normal=a+"="+b;
      return count(en,normal)===count(zh,pair)+count(zh,normal) ? normal : pair;
    });
  }

  function ranges(source,value) {
    if (/^Table\s+S?\d/i.test(source)) {
      const ref=source.match(/\(Ref\.?\s+(\d{1,4})\)\.?$/i);
      if (ref) value=value.replace(/[（(]文献\s*(\d{1,4})[）)](?=。?$)/u,
        (all,n)=>n===ref[1] ? "["+n+"]" : all);
    }
    // Do not turn unrelated lists of equation numbers into a continuous span.
    const pairs=new Set();
    for (const m of source.matchAll(/\b(?:Eqs?\.?|Equations?)\s*\((\d{1,3}[a-z]?)\)\s*[−–—-]\s*\((\d{1,3}[a-z]?)\)/gi)) {
      pairs.add(m[1]+":"+m[2]);
    }
    value = value.replace(/(式\s*\((\d{1,3}[a-z]?)\))\s+(\((\d{1,3}[a-z]?)\))/gi,
      (all,a,x,b,y) => pairs.has(x+":"+y) ? a+"–"+b : all);
    if (/\([A-Z]{2,5}\s*−\s*[A-Z]{2,5}\)/.test(source)) {
      value=value.replace(/([（(])([A-Z]{2,5})\s+−?\s*([A-Z]{2,5})([)）])/g,
        (all,l,a,b,r) => new RegExp("\\("+a+"\\s*−\\s*"+b+"\\)").test(source) ? l+a+"−"+b+r : all);
    }
    if (/\brange\b/i.test(source)) {
      value=value.replace(/([−-]\d[\d,.]*\s*(Oe|mT|T|V|K|°C))\s*\+\s*(\d[\d,.]*)\s*\2\b/gu,
        (all,start,u,n) => {
          const a=quote(compact(start).replace(/^-/,"−")), b=quote(n)+u;
          return new RegExp(a+"(?:[-−–—]|to)\\+"+b+"(?![A-Za-z])").test(compact(source).replace(/-(?=\d)/g,"−"))
            ? start+"至+"+n+" "+u : all;
        });
    }
    // With an explicitly numeric interval in the source, style the separator
    // as a range dash. Never apply the pattern to a subtraction in a formula.
    value=value.replace(/(?<![A-Za-z0-9.])(\d{1,4}(?:\.\d+)?)\s*[−~～-]\s*(\d{1,4}(?:\.\d+)?)\s*(GHz|MHz|nm|mm|μm|µm|K|°C)\b/gu,
      (all,a,b,u) => +a < +b && new RegExp("(?<![\\d.])"+quote(a)+"\\s*(?:[–—~～]|to)\\s*"+quote(b)+"\\s*"+u+"\\b").test(source)
        ? a+"–"+b+" "+u : all);
    return value;
  }

  // Axis labels may have no number for a quantity check to anchor on.
  // Trust one complete, parenthesized source unit. Never collapse a
  // deliberate product such as m s into the millisecond symbol.
  const labelSymbol = "(?:cm|rpm|"+unit+")";
  const labelUnit = new RegExp("^"+labelSymbol+"(?:[/·]"+labelSymbol+"){0,2}(?:<sup>[−+-]?\\d{1,2}</sup>)?$","u");
  function labelSpacing(source,value) {
    if(!/[（(]/u.test(source) || !/[（(]/u.test(value))return value;
    const pair=/[（(]([^()（）\n\r]{2,48})[）)]/gu;
    const forms=new Map();
    for(const [,body] of source.matchAll(pair)){
      const spelling=body.trim(),key=compact(spelling);
      if(!labelUnit.test(key))continue;
      forms.set(key,spelling===key && forms.get(key)!==false);
    }
    if(!forms.size)return value;
    return value.replace(pair,(whole,body)=>{
      const key=compact(body);
      if(body===key || !forms.get(key))return whole;
      return whole[0]+key+whole.at(-1);
    });
  }

  // Scheme and Figure have independent numbering. A provider can use
  // "图1" for both, or translate a caption and its callout differently.
  // Require a numbered Scheme caption in this document and the same
  // number in this passage. Do not reinterpret a genuine Figure label.
  function schemesInChinese(source,value,dict) {
    if(!dict?.schemes?.size || !/\bScheme\s/i.test(source))return value;
    if([...dict.custom.keys()].some(k=>/\bschemes?\b/i.test(k)))return value;
    const labels=new Set();
    for(const [,i]of source.matchAll(/\bScheme\s+(S?\d{1,4})\b(?!\.\d)/gi))
      if(dict.schemes.has(i.toUpperCase()))labels.add(i.toUpperCase());
    if(!labels.size)return value;
    const hasFigures=/\b(?:fig(?:ure)?s?|plates?|charts?)\b/i.test(source);
    return value.replace(/(图式|示意图|方案|\bScheme|图)\s*(S?\d{1,4})(?![\dA-Za-z]|\.\d)/gi,
      (label,word,n)=>labels.has(n.toUpperCase()) && !(word==="图" && hasFigures)
        ? "图式"+n.toUpperCase() : label);
  }

  // A PDF can encode the small raised circle as º. NFKC then yields
  // plain 'o'. Accept only an explicit list of distinct diffraction
  // angles. Never turn a lone suffix, sample code or oxygen into a degree.
  function diffractionAngles(source,value) {
    if (!/\d[oºᵒ]/u.test(value)) return value;
    const flat=strip(source);
    const lead=/\b(?:XRD|diffraction|Bragg)\s+(?:peaks?|angles?|reflections?)\s+(?:at|near|around|of|located\s+at)\s+/gi;
    const item=/(\d{1,3}\.\d{1,6})[o°](?![A-Za-z0-9]|\s*C\b)/uy;
    const sep=/(?:\s*,\s*(?:and\s+)?|\s+and\s+)/iy;
    const angles=new Set();
    for (const match of flat.matchAll(lead)) {
      const list=new Set();
      item.lastIndex=match.index+match[0].length;
      let m;
      while ((m=item.exec(flat))) {
        if (+m[1]<=0 || +m[1]>=180) break;
        list.add(m[1]);
        sep.lastIndex=item.lastIndex;
        if (!sep.test(flat)) break;
        item.lastIndex=sep.lastIndex;
      }
      if (list.size>=2) for (const n of list) angles.add(n);
    }
    if (!angles.size) return value;
    const marker=/(?<![A-Za-z0-9./_])(\d{1,3}\.\d{1,6})[oºᵒ°](?![A-Za-z0-9_/]|\s*C\b)/gu;
    for (const passage of [flat,value]) {
      const seen=new Set();
      for (const [,n] of passage.matchAll(marker)) {
        if (seen.has(n)) angles.delete(n);
        seen.add(n);
      }
    }
    return value.replace(marker,(all,n)=>angles.has(n) ? n+"°" : all);
  }

  // A translation can re-space an unchanged publisher's name. Restore
  // the original boundaries only inside a matching permission credit.
  function creditSpacing(source,text,dict){
    if(!/\bpermission (?:from|of)\b/i.test(source) || !/许可|許可|授权|授權/.test(text))return text;
    for(const [,name] of source.matchAll(/\bpermission (?:from|of) ((?:[A-Z][A-Za-z]{1,24} ){1,6}(?:Press|Publishers|Publishing|Society|Association|Group|Institute|Foundation))(?=[.,);]|$)/g)){
      if(dict?.custom?.has(name))continue;
      const letters=[...name.replace(/ /g,"")];
      const exact=new RegExp("(?<![A-Za-z])"+letters.join("[ \\t]{0,3}")+"(?=[ \\t]{0,3}(?:的)?(?:许可|許可|授权|授權))","gu");
      text=text.replace(exact,name);
    }
    return text;
  }

  function typography(source,value) {
    const flat = strip(source);
    let s = labelSpacing(source,value);
    // A caption prefix may be stripped even though its exact index
    // survives. Never prepend a guessed number or duplicate an existing label.
    const caption=flat.match(/^(Fig(?:ure)?|Table)\.?\s*(S?\d{1,3})(?:[.:]?\s)/i);
    if(caption && new RegExp("^"+caption[2]+"[.:：]?\\s+").test(s))
      s=(/^T/i.test(caption[1])?"表":"图")+s;
    // Keep an ion charge distinct from the orbital that follows it.
    if(/<\/sup>\s+\d[spdf]\b/i.test(source))
      s=s.replace(/([A-Z][a-z]?<sup>\d?[+−-]<\/sup>)(\d[spdf])(?=<sub>|\b)/g,
        (all,a,b)=>source.includes(a+" "+b)?a+" "+b:all);
    // A protected core–shell formula may touch an unprotected element
    // after translation. Preserve a source space, never delete the
    // repeated symbol or infer a different chemical composition.
    if(source.includes("@") && s.includes("@")){
      const pattern=/(?<![A-Za-z0-9_@.])([A-Z][a-z]?)[ \t\u00a0]+(\1@(?:[A-Z][a-z]?(?:\d{1,2}|<sub>\d{1,2}<\/sub>)?){1,6})(?=$|[\s,;:()–—]|\.(?!\w))/gu;
      for(const m of source.matchAll(pattern)){
        const joined=m[1]+m[2];
        if(source.includes(joined) || source.indexOf(m[0])!==source.lastIndexOf(m[0]) ||
            !m[0].match(/[A-Z][a-z]?/gu).every(c=>FulltextText.isElementSymbol(c)))continue;
        const i=s.indexOf(joined),j=i+joined.length;
        if(i<0 || i!==s.lastIndexOf(joined) ||
           i && !/[\s(（，,：:、\p{Script=Han}]/u.test(s[i-1]) ||
           j<s.length && !/[\s)），。；、,:;\p{Script=Han}]/u.test(s[j]))continue;
        s=s.slice(0,i)+m[1]+" "+m[2]+s.slice(j);
      }
    }
    // Preserve the separation of a unit from a chemical formula. A
    // different SI prefix or an identifier is not evidence of a boundary.
    s=s.replace(/(?<![\d.A-Za-z])(\d{1,6}(?:\.\d{1,7})?)\s*(mol|mg|nm|mm|mL|g|%)(?=([A-Z][a-z]?))/gu,
      (all,num,unit,sym)=>new RegExp("(?<![A-Za-z0-9.])"+quote(num)+"\\s*"+unit+"\\s+(?:of\\s+(?:the\\s+)?)?"+sym).test(flat)
        ? num+(unit==="%"?"":" ")+unit+" ":all);
    s=s.replace(/(\d\s*(?:wt|at)\s*\.?\s*%)(?=[A-Z])/gu,"$1 ");
    s=s.replace(/(?<![\d.A-Za-z])(\d{1,6}(?:\.\d{1,7})?)\s*(nm|mm|μm)(?=([A-Z][a-z]?)<sub>\d)/gu,
      (all,num,unit,sym)=>new RegExp("(?<![A-Za-z0-9.])"+quote(num)+"\\s*"+unit+"\\b").test(flat) &&
        source.includes(sym+"<sub>") ? num+" "+unit+" " : all);
    // Retain sample identifiers and avoid inserting a space in e.g. A50mL.
    s = s.replace(/(?<![A-Za-z0-9.])(\d{1,7}(?:\.\d{1,8})?)(mL|μL|GHz|MHz|kHz|kPa|MPa|GPa|ps|ns|eV|dB|°C)(?![A-Za-z0-9])/gu,
      (all,x,u) => new RegExp("(?<![\\d.])"+quote(x)+"\\s*"+u+"(?![A-Za-z])").test(flat) ? x+" "+u : all);
    if (/°\s*C|℃/.test(flat)) {
      // Restore a lost degree only for the same numeric quantity and
      // unit in the source. Do not reinterpret a C-rate in a mixed list.
      const sourceUnits=flat.replace(/℃/g,"°C");
      s=s.replace(/(?<![A-Za-z0-9.])(\d{1,5}(?:\.\d+)?)\s*C(?![A-Za-z0-9])/gu,(all,n)=>{
        const prefix="(?<![A-Za-z0-9.])"+quote(n)+"\\s*";
        return new RegExp(prefix+"°\\s*C\\b").test(sourceUnits) && !new RegExp(prefix+"C\\b").test(sourceUnits)
          ? n+" °C" : all;
      });
      s=s.replace(/(@[A-Z][A-Za-z]{1,10})\s*(\d{2,4})\s*°C\b/g,
        (all,a,n) => new RegExp(quote(a)+"\\s+"+n+"\\s*°C\\b").test(flat) ? a+" "+n+" °C" : all);
    }
    if (source.includes("</sub>.") || source.includes("</sub>·")) {
      s=s.replace(/([A-Z][a-z]?<sub>\d{1,2}<\/sub>)\.(\d{0,2}H<sub>2<\/sub>O)(?![a-zA-Z0-9<])/gu,
        (all,left,right)=>source.includes(all)||source.includes(left+"·"+right) ? left+"·"+right : all);
    }
    if (/[εμ][′″]/u.test(flat)) {
      s=s.replace(/([εμ])′\s*[,，]\s*\1″/gu,
        (all,g)=>new RegExp(g+"′\\s*,\\s*"+g+"′′").test(flat) ? g+"′、"+g+"″" : all);
    }
    if (source.includes("×")) {
      s=s.replace(/(mm|cm|nm|μm)([（(](?:长|宽|厚|高)[）)])\s*×\s*(?=\d)/gu,"$1$2× ");
    }
    if (source.includes("<sup>−1</sup>")) {
      s=s.replace(/([mgs]<sup>−1<\/sup>)\s*(K|s|g|m)\s+(<sup>−1<\/sup>)/gu,"$1 $2$3");
    }
    if (/^\s*(?:Fig(?:ure)?\.?|Scheme)\s*S?\d/i.test(source)) {
      s=s.replace(/(照片|图像|示意图|显微图|光谱图)以及\s*([b-z])\)\s*/gu,
        (all,a,k) => new RegExp("(?:[.;]|\\band)\\s*"+k+"\\)","i").test(source) ? a+"。"+k+") " : all);
    }
    s=s.replace(/(图\s*S?\d+)\s*((?:\([a-z]\)\s*){3,8})(?!\s*\([a-z]\))/gu,(all,fig,panels)=>{
      const letters=panels.match(/[a-z]/g);
      if (!letters.every((a,i)=>a.charCodeAt(0)===letters[0].charCodeAt(0)+i)) return all;
      const num=fig.match(/S?\d+/)[0];
      if (!new RegExp("\\bFig(?:ure)?\\.?\\s*"+num+"\\s*"+letters.map(a=>"\\("+a+"\\)").join("\\s*")).test(source)) return all;
      return fig+"("+letters[0]+")–("+letters.at(-1)+")"+(panels.endsWith(" ")?" ":"");
    });
    return s.replace(/(为)\s*为(?=\s*[+−-]?\d)/gu,"$1");
  }

  // A printed polyatomic ion with a sign opposite to the *same*
  // explicitly repeated species in prose deserves a note. Neither the
  // prose nor the display serves as authority to rewrite the other.
  function chargeConcordance(groups) {
    const charges=new Map();
    for(const {text} of groups) {
      if(!text.includes("<sup>"))continue;
      for(const m of text.matchAll(/(?<![A-Za-z])((?:[A-Z][a-z]?){2,6})<sub>([1-9]\d?)<\/sub><sup>([1-9]?)([+−-])<\/sup>/g)) {
        if(!m[1].match(/[A-Z][a-z]?/g).every(c=>FulltextText.isElementSymbol(c)))continue;
        const key=m[1]+":"+m[2]+":"+m[3];
        const q=charges.get(key)||{positive:0,negative:0};
        q[m[4]==="+"?"positive":"negative"]++;
        charges.set(key,q);
      }
    }
    return latex=>{
      if(!charges.size || !latex.includes("^") || !/[=→⇌]|\\(?:to|rightleftharpoons)\b/.test(latex))return;
      for(const m of latex.matchAll(/(?<![A-Za-z])((?:[A-Z][a-z]?){2,6})_\{([1-9]\d?)\}\^\{([1-9]?)([+−-])\}/g)) {
        const q=charges.get(m[1]+":"+m[2]+":"+m[3]);
        if(!q || q.positive && q.negative || q.positive+q.negative<2 ||
           (m[4]==="+")===!!q.positive)continue;
        const name=m[1]+"<sub>"+m[2]+"</sub><sup>"+m[3];
        if (globalThis.FulltextLocale?.en) return "The text repeatedly uses "+name+(q.positive?"+":"−")+
          "</sup> and the equation uses "+name+(q.positive?"−":"+")+"</sup>. Both were retained. Check the source.";
        return "正文多处为 "+name+(q.positive?"+":"−")+"</sup>，公式为 "+
          name+(q.positive?"−":"+")+"</sup>。已按原稿分别保留，请核对原文。";
      }
    };
  }

  // Some providers append an editorial aside to a complete sentence.
  // Only remove a bounded statement about where the notation was taken
  // from when the entire source passage gives no such reference. Keep
  // the incoming wording in the review history and all scientific facts.
  function unsupportedAside(source,value,dict) {
    if(!/(?:符号|记号|标记|变量|参数)/u.test(value) ||
        /(?:\b(?:fig(?:ure)?s?|tables?|plates?|schemes?)(?:\b|(?=\d))|symbol|notati|convention|defin|refer(?:red)?\s+to|adopted\s+from)/i.test(source) ||
        !/[α-ωΑ-Ω]/u.test(source) || dict?.custom?.size)return value;
    return value.replace(/[,，；;]\s*(?:其|以上|上述|各)?(?:符号|记号|标记|变量|参数)\s*(?:均|仍)?(?:沿用|遵循|采用|参照|依照|按照|按)\s*(?:图|表)\s*S?\d{1,3}(?:[a-z]|\([a-z]\))?\s*(?:中|所示)?的(?:定义|符号|记法|标记|约定)(?=\s*[。；;])/gu,"");
  }

  // Copy the punctuation of an instrument code only when the manufacturer
  // and the entire case-sensitive identifier match in both passages.
  function modelSpelling(source,text,dict) {
    if(dict?.custom?.size || !/[A-Z]\d{1,5}[-‐‑][A-Z]|[A-Z]{2}[-‐‑]\d{3}/u.test(source))return text;
    const model=/(?<![\w./-])([A-Z][a-z]{3,20}) ([A-Z]{1,6}\d{1,5}[-‐‑][A-Z]{3,16}|[A-Z]{2,6}[-‐‑]\d{3,6}[A-Z]{0,2})(?=[\s,;)）]|$|\.(?!\w))/gu;
    const codes=new Map();
    for(const m of source.matchAll(model)){
      const bare=m[2].replace(/[-‐‑]/u,"");
      if(codes.size>=32)return text;
      codes.set(bare,codes.has(bare)?null:m);
    }
    const plain=s=>s.replace(/[-‐‑–− ]/gu,"");
    const a=plain(source),b=plain(text);
    for(const [id,m] of codes){
      if(!m || a.split(id).length!==2 || b.split(id).length!==2)continue;
      const copy=m[1]+" "+id,i=text.indexOf(copy);
      if(i<0 || i && !/[\s(（，,：:\p{Script=Han}]/u.test(text[i-1]) ||
          !/^(?:[\s,;)），。；、\p{Script=Han}]|$|\.(?!\w))/u.test(text.slice(i+copy.length)))continue;
      text=text.slice(0,i)+m[0]+text.slice(i+copy.length);
    }
    return text;
  }

  function edit(source,draft,dict) {
    const changes=[];
    const title=heading(source,dict);
    if (title && title!==draft) return {text:title,changes:["文内缩写"]};
    let text=draft;
    if (/^[ivxIVX]{1,5}\)\s+[A-Z][\w-]{1,28}\.$/.test(source) && draft===source.slice(0,-1)+"。") {
      return {text:draft.replace(") ","）"),changes:["分项编号"]};
    }
    if (han.test(source) || !han.test(draft) || source.length>32000 || draft.length>32000) return {text,changes};
    function apply(label,method) {
      const next=method(source,text,dict);
      if (next!==text) { changes.push(label); text=next; }
    }
    apply("网址与声明",links);
    // Keep links, addresses, and code-like identifiers out of language and
    // symbol substitutions. A paragraph containing a URL can still be audited.
    if (!/https?:|www\.|\b[\w.-]+@[\w.-]+\.[a-z]{2,}\b|(?:doi\s*:\s*)?10\.\d{4,9}\//iu.test(source+" "+text)) {
      apply("移除原文未提及的图表说明",unsupportedAside);
      apply("双键",bonds);
      apply("量值语序",valueOrder);
      apply("核对量值归属",amountOwner);
      apply("调整条件从句位置",trailingCondition);
      apply("核对描述性谓语",missingPredicate);
      apply("核对专名重音位置",nameAccents);
      apply("列举量值",assignments);
      apply("核对重复系数",(s,t)=>coefficientEcho(s,t)?.text ?? t);
      apply("离子电荷",charges);
      apply("算符与晶面指数",expressions);
      apply("上下标与撇号",subscripts);
      apply("末尾量值",ending);
      apply("区间与式号",ranges);
      apply("仪器型号",modelSpelling);
      apply("术语与专名",terminology);
      apply("核对重复表述",repeatedWording);
      apply("依据文内定义核对相对磁导率与介电常数",relativeTerms);
      apply("衍射角度",diffractionAngles);
      apply("单位与标点",typography);
      apply("出版机构名称空格",creditSpacing);
      apply("图式编号",schemesInChinese);
    }
    return {text,changes};
  }
  return { target, key, dictionary, relativePair, heading, edit, ions, chargeConcordance, notationEvidence, coefficientEcho, sourceTrend, _test:{links,expressions,charges,ending} };
})();


