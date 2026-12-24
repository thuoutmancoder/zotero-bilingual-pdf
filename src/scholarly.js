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

  // Collect the expansion before translation starts. Page scheduling order
  // must have no effect. An unknown second definition vetoes an earlier one.
  function dictionary(groups, glossary = []) {
    const definitions = new Map(perTerm);
    const custom = new Map();
    const aliases = new Map();
    let deltaDefinition=false, ambiguousDelta=false, ema=false, ambiguousEMA=false;
    for (const [from,to] of glossary) {
      if (!from || !to || /[<>\n\r]/.test(from + to)) continue;
      custom.set(from, to);
      definitions.set(from.toLowerCase(), to);
    }
    for (const { text } of groups) {
      const source = strip(text);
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
    return { aliases, custom, ema:ema && !ambiguousEMA, deltaMagnitude:deltaDefinition && !ambiguousDelta };
  }

  function heading(source, dict) {
    const m = source.trim().match(/^(?:([ivxIVX]{1,5})[)）]\s*)?([A-Z][A-Za-z-]{1,9})([.。]?)$/);
    const name = m && dict?.aliases.get(m[2]);
    if (!name || !han.test(name) || (!m[1] && !m[3])) return;
    return (m[1] ? m[1] + "）" : "") + name + "（" + m[2] + "）" + (m[3] ? "。" : "");
  }

  function links(source, value) {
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
  function terminology(source, value, dict) {
    const folded = strip(source);
    const custom = dict?.custom || new Map();
    const term = (word, standard) => custom.get(word) || standard;
    const has = word => folded.toLowerCase().includes(word.toLowerCase());
    let s = value;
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
      s = s.replace(/(?<![A-Za-z0-9_.-])(graphene|carbon)(?=@[A-Z][a-z]?(?:<sub>|[@A-Z0-9]))/gu,
        (all,k) => source.includes(k+"@") ? term(k,k==="graphene"?"石墨烯":"碳") : all)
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
    if (/\bGibbs (?:free )?energy\b/i.test(source) &&
        /ΔG\s+equals\s+ΔH\s+minus\s+T\s*[·×]\s*ΔS/i.test(source) &&
        /ΔG\s*=\s*ΔH\s*[-−]\s*T\s*[·×]\s*ΔS/.test(source) &&
        !dict?.custom?.has("Gibbs free energy")) {
      s=s.replace(/(?:已知)?ΔG\s*等于\s*ΔH\s*减去\s*T\s*[·×]\s*ΔS(?:[（(]\s*即|[，,]\s*即)\s*(ΔG\s*=\s*ΔH\s*[-−]\s*T\s*[·×]\s*ΔS)[）)]?(?=[。；])/gu,
        (_,equation)=>"吉布斯自由能变化量等于焓变减去温度与熵变的乘积，即"+equation);
    }
    if (/\b(?:S?TEM|SEM)\s+(?:elemental )?mapping\s+(?:measurements?|analysis|images?)\b/i.test(folded)) {
      s=s.replace(/\b(S?TEM|SEM) mapping(?=测量|分析|图像)/gu,
        (all,k)=>folded.includes(all) ? term(all,k+" 元素分布") : all);
    }
    if (/\bRaman\b.{0,42}\b(?:spectrum|spectra|measurements?)\b/i.test(folded)) {
      s=s.replace(/\bRaman(?=和|、|测量|分析|谱|光谱)/g,()=>term("Raman","拉曼"));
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
    if (/plane|Miller|diffraction|crystal/i.test(source) && source.includes("\u0305")) {
      for (const [barred] of source.matchAll(/\((?:\d̅?){3,4}\)/gu)) {
        const plain = barred.replace(/̅/gu,"");
        if (plain!==barred && !source.includes(plain) && value.split(plain).length===2 &&
            source.split(barred).length===2 && !value.includes(barred)) value=value.replace(plain,barred);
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

  function typography(source,value) {
    const flat = strip(source);
    let s = value;
    // A caption prefix may be stripped even though its exact index
    // survives. Never prepend a guessed number or duplicate an existing label.
    const caption=flat.match(/^(Fig(?:ure)?|Table)\.?\s*(S?\d{1,3})(?:[.:]?\s)/i);
    if(caption && new RegExp("^"+caption[2]+"[.:：]?\\s+").test(s))
      s=(/^T/i.test(caption[1])?"表":"图")+s;
    // Keep an ion charge distinct from the orbital that follows it.
    if(/<\/sup>\s+\d[spdf]\b/i.test(source))
      s=s.replace(/([A-Z][a-z]?<sup>\d?[+−-]<\/sup>)(\d[spdf])(?=<sub>|\b)/g,
        (all,a,b)=>source.includes(a+" "+b)?a+" "+b:all);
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
      apply("双键",bonds);
      apply("列举量值",assignments);
      apply("离子电荷",charges);
      apply("算符与晶面指数",expressions);
      apply("上下标与撇号",subscripts);
      apply("末尾量值",ending);
      apply("区间与式号",ranges);
      apply("术语与专名",terminology);
      apply("单位与标点",typography);
    }
    return {text,changes};
  }
  return { target, key, dictionary, heading, edit, ions, chargeConcordance, _test:{links,expressions,charges,ending} };
})();


