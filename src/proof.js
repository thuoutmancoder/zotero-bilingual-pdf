/* global FulltextScholarly, FulltextText, FulltextIntegrity */
"use strict";

// Separate evidence of a probable omission from edits that are safe to
// perform. A quality warning is never an instruction to fabricate a value.
var FulltextProof = (() => {
  const labels = {
    sourceRatio:"原文比值前的左括号可能未闭合，请核对分母范围",
    sourceTrend:"原文的变化方向与所列数值可能矛盾，已保留原文表述",
    source:"原文符号与物理量或元素名称可能矛盾，请对照公式、图表",
    bond:"可能把双键提取为双横线，请核对原图",
    charge:"离子电荷或价态与原文不同",
    prime:"材料参数的单撇、双撇或下标与原文不同",
    quantity:"量值、正负号、指数或单位可能遗漏",
    valueOrder:"两项数值的顺序与原文相反，请核对对应关系",
    coefficient:"系数可能重复，请核对两项条件与公式的对应关系",
    ref:"引文编号或出现次数不符",
    doi:"DOI 链接缺失或地址与原文不同",
    year:"履历、年份或时间段不完整",
    bio:"作者简介中的任职或研究方向可能被截断",
    scope:"原文的否定或限定条件可能漏译",
    tail:"译文结尾不完整",
    short:"译文过短，可能遗漏整句",
    residue:"仍有未译的英文短语",
    repeated:"译文可能混入标题或重复句子",
    formula:"公式中的项、符号或上下标需要核对",
    figure:"图表或公式编号可能遗漏",
    review:"补译未通过校验，保留原译"
  };
  const han = /\p{Script=Han}/u;
  const count = (s,re) => (s.match(re)||[]).length;
  const text = s => FulltextText.plain(s).normalize("NFKC").replace(/\s+/gu," ");
  const tidy = s => FulltextText.joinIndexFragments(FulltextText.joinDOIResolver(s)).replace(/，/g,"、").normalize("NFKC").replace(/[\u00ad\u200b]/gu,"")
    .replace(/(?:https?:\/\/|www\.)[A-Za-z0-9_./?&:;+=#,~%()-]+/gi," ")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g,"").replace(/−|–|—/g,"-");
  const order = list => list.sort().join("\n");
  const token = s => s.replace(/\s+/g,"").replace(/µ/g,"μ").replace(/[−–—]/g,"-");
  function missing(wanted, present) {
    const have = new Map();
    for (const k of present) have.set(k,(have.get(k)||0)+1);
    for (const k of wanted) {
      if (!have.get(k)) return true;
      have.set(k,have.get(k)-1);
    }
    return false;
  }
  const units = "(?:[kMGT]?Hz|[mncpμµk]?m|[μµmnp]?s|[μµmk]?W|[kMGT]?Pa|[kM]?J|[μµmk]?A|[kM]?V|[kM]?eV|k?Oe|m?T|dB|[μµm]?L|[kmμµ]?g|mol|emu|K|°\\s*C|%)";
  const measurements = new RegExp("(?<![.\\dA-Za-z])([+-]?\\s*\\d{1,10}(?:\\.\\d{1,10})?)(?:\\s*[x×·]\\s*10\\s*(?:<sup>\\s*)?([+-]?\\s*\\d{1,3})(?:\\s*</sup>)?)?\\s*("+units+")(?![A-Za-z\\d])","gu");
  function quantities(raw) {
    raw=FulltextIntegrity.dimensionPunctuation(raw);
    const s = tidy(raw.replace(/(?:19|20)\d{2}s\b/g," ").replace(/(\d)\.\s+(\d)(?=\s*(?:emu|GHz|MPa|nm|mm)\b)/g,"$1.$2"))
      // An article after a caption number isn't an ampere. A dash
      // linking successive elements of an alloy isn't a negative sign.
      .replace(/^(\s*(?:Table|Fig(?:ure)?\.?)\s+\d+[a-z]?)\s+A\s+(?=[a-z]{3})/iu,"$1 ")
      .replace(/([（(][A-Z][a-z]?[)）]?)\s*-\s*(?=\d+(?:\.\d+)?\s*(?:wt|at)\.?\s*%)/gu,
        (s,elem)=>FulltextText.isElementSymbol(elem.replace(/[()（）]/g,""))?elem+" ":s)
      .replace(/<sup>\s*(?:[°◦º]|o(?=<\/sup>\s*[CF]))\s*<\/sup>/g,"°")
      .replace(/(?<=\d)\s*(?:at|wt)\s*[.]?\s*%/giu,"% ")
      .replace(/(?<![°º◦A-Za-z0-9])(?:C|N|O|Si|Co|Fe|Ni|F)\s+([12])(\s*)s\b/g,
        (match,n,gap,i,t)=>{
          if(/(?:[°º◦]\s*|\d\s*)$/.test(t.slice(Math.max(0,i-8),i)))return match;
          // The PDF can space out an orbital as "O 1 s". Treat the
          // spaced form as an orbital only in a spectroscopy context.
          const context=gap && t.slice(Math.max(0,i-120),i+100);
          // Some captions name the core levels without mentioning XPS.
          // Require a high-resolution label AND a sequence of orbitals.
          const levels=gap && /\bhigh[- ]resolution\b|高分辨/u.test(context.toLowerCase()) &&
            /\b(?:C|N|O|Si|Co|Fe|Ni|F)\s+[12]\s*s\s*[,、，]\s*(?:C|N|O|Si|Co|Fe|Ni|F)\s+[12]\s*s\b/u.test(context);
          if(gap && !levels && !/\b(?:XPS|photoelectron|spectr(?:a|um|oscopy)|binding energ(?:y|ies)|eV)\b|能谱|光谱|高分辨谱|结合能|轨道/iu
              .test(context))return match;
          return "orbital"+n+"s";
        })
      .replace(/(?<=\d)\s*(?:-|~|至|到|～)\s*(?=[+-]?\s*\d)/gu," ")
      .replace(/(?<=\d)\s*-\s*(?=[+-]\s*\d)/gu," ");
    return Array.from(s.matchAll(measurements)).filter(m=>!(m[3]==="T" && /\b[12][TH]\b.{0,35}(?:phase|coordination)|\b2H\b/.test(s) || m[3]==="%" && /<\/sub>$/.test(s.slice(Math.max(0,m.index-8),m.index)))).map(m =>
      String(Number(token(m[1])))+(m[2]?"^"+Number(token(m[2])):"")+token(m[3]));
  }
  function biography(s) {
    return /\b(?:received|earned|obtained|holds|awarded|completed)\b(?!\s+by\b)[^!?;]{0,94}?\b(?:(?:his|her|their|a|the|doctoral|master.s|bachelor.s) degrees?|B\.?\s*Sc|[BM]\.\s*S\.|Ph\.?\s*D|doctorate|master.s|bachelor.s)\b/i.test(s) ||
      /\b(?:he|she) (?:is|was|joined|served as)\b.{0,65}\b(?:professor|fellow|researcher|university|institute)\b/i.test(s);
  }
  function conflict(s) {
    if (FulltextScholarly.relativePair?.(s)?.conflict) return true;
    s=s.replace(/\bpermittivity\s*(?:\/|and)\s*permeability\s*\(\s*[εϵ][′″'’”]*\s*(?:\/|and)\s*μ[′″'’”]*\s*\)/gi," ")
      .replace(/\bpermeability\s*(?:\/|and)\s*permittivity\s*\(\s*μ[′″'’”]*\s*(?:\/|and)\s*[εϵ][′″'’”]*\s*\)/gi," ");
    return /\bpermeability\s*[(（]?\s*[εϵ](?:[′″'’”~]|\s*[,，)])/i.test(s) ||
      /\bpermittivity\s*[(（]?\s*μ(?:[′″'’”~]|\s*[,，)])/i.test(s) ||
      /[ϵε].{0,26}(?:and|,).{0,4}μ.{0,36}(permittivity|permeability)\s*and\s*(?:(?:complex|relative|effective)\s+){0,2}\1\b/i.test(s) ||
      /\bc(?:ae|e)sium\b/i.test(s) && /\bCe(?:O|[234]\+)/.test(s) && !/\bCs/.test(s);
  }
  function ionWarnings(source,draft) {
    if (!/<sup>[1-9]?[+−-]<\/sup>/.test(source)) return false;
    const obtained = FulltextScholarly.ions(draft);
    for (const [base,items] of FulltextScholarly.ions(source)) {
      const atom = items.filter(x=>x.sign && (x.power || base.length>1));
      if (atom.length && missing(atom.map(x=>token(x.full)),(obtained.get(base)||[]).map(x=>token(x.full)))) return true;
    }
    return false;
  }

  function lostNegation(en,zh) {
    // Compare aligned clauses only when the segmentation agrees. Never
    // assume that Chinese sentence boundaries exactly mirror English.
    const source=en.trim().split(/[.!?](?:\[?[0-9,–−-]+\]?)?\s+(?=(?:\d{1,2}\s+)?[A-Z])/);
    const target=zh.trim().replace(/[。！？]$/u,"").split(/[。！？]/u);
    const missing=(s,t)=>/\b(?:was|were|did|is|does|do|are|can|could|has|had|have)\s+not\s+(?!only|necessarily|just|limited)|\b(?:cannot|unchanged)\b/i.test(s) &&
        !/(?:不|未|无|否|没有|保持|难以|稳定|避免|仍[然为]|维持|缺乏|排除|并非|而非|绝非|忽略|无法|一致|相同)/u.test(t);
    if (missing(source.at(-1),target.at(-1))) return true;
    if (source.length!==target.length || source.length>16) return false;
    return source.some((s,i)=>s.length>=25 && /\b(?:increase|decrease|improve|change|reduce|observed|detected|found|increase[ds]|decrease[ds])\b/i.test(s) &&
      missing(s,target[i]) && missing(s,zh));
  }

  // NFKC decomposes a double prime to two U+2032 characters and a
  // triple prime to three. Preserve the entire run, including a possible
  // intervening subscript. Counting individual glyphs loses the owner.
  function primeTerms(s) {
    if (!/[′″‴ʹʺ'’"”]/u.test(s)) return [];
    const flat=tidy(FulltextText.componentPrimes(s)).replace(/<sup>\s*([′ʹ'’"”]{1,6})\s*<\/sup>/gu,"$1");
    const rx=/([α-ωΑ-Ω]|(?<![A-Za-z])[A-Za-z])(?:\s*<sub>([^<>]{1,18})<\/sub>)?\s*([′ʹ'’"”]+)(?:\s*<sub>([^<>]{1,18})<\/sub>)?/gu;
    const terms=[];
    for (const [,base,before,marks,after] of flat.matchAll(rx)) {
      if (/[a-zA-Z]/.test(base) && !/[′ʹ]/.test(marks)) continue;
      const index=token(before||after||"").replace(/^[.,;:、]$/u,"");
      terms.push(base+"|"+index+"|"+marks.replace(/["”]/g,"′′").length);
    }
    return terms;
  }
  // An exact two-value swap can indicate a lost association. A translator
  // may also have reordered the subjects, so never move or rewrite values.
  function reversedPair(en,zh,src,dst) {
    if (src.length===2 && dst.length===2 && src[0]!==src[1] &&
        src[0]===dst[1] && src[1]===dst[0] &&
        /\brespectively\b/i.test(en) && /分[别別]/u.test(zh)) {
      const unit=s=>s.replace(/^[+-]?\d+(?:\.\d+)?/u,"");
      return unit(src[0])===unit(src[1]);
    }
    // For a unitless transition require the same directional construction
    // and exactly two explicit decimals on each side.
    if (src.length || dst.length || !/\bfrom\b/i.test(en) || !/[从從由]/u.test(zh)) return false;
    const pair=s=>s.replace(/[−–]/g,"-").match(/[+-]?\d+(?:\.\d+)?/gu)||[];
    const a=pair(en),b=pair(zh);
    return a.length===2 && b.length===2 && a[0]!==a[1] && a[0]===b[1] && a[1]===b[0] &&
      /\bfrom\s+[+−-]?\d+\.\d+\s+to\s+[+−-]?\d+\.\d+/iu.test(en) &&
      /[从從由]\s*[+−-]?\d+\.\d+\s*(?:提高|上升|下降|降低|增[加大]?|减[少小]?|升|降)?[至到]\s*[+−-]?\d+\.\d+/u.test(zh);
  }
  function inspect(source,draft,meta={}) {
    if (source.length>32000 || draft.length>32000 || han.test(source)) return [];
    const en=text(source), zh=text(draft), issues=[];
    const words=count(en,/\b[A-Za-z]{2,}\b/g);
    const prose=count(zh,/\p{Script=Han}/gu);
    if (!words && !prose) return issues;
    if (meta.mixedSalt || meta.oddBond || conflict(en)) issues.push("source");
    if (FulltextText.openQuotient(source)) issues.push("sourceRatio");
    if (FulltextScholarly.sourceTrend(source)) issues.push("sourceTrend");
    if (/(?:\b[CNOS]––[CNOS]\b|,––)/.test(en) && /(?:\b[CNOS]––[CNOS]\b|[,，]––)/.test(zh)) issues.push("bond");
    if (ionWarnings(source,draft)) issues.push("charge");
    if (/[εϵɛμµ]/u.test(source) && /[′″‴ʹʺ'’"”]/u.test(source+draft)) {
      const components=s=>primeTerms(s).filter(v=>/^[εμ]/u.test(v));
      if (order(components(source))!==order(components(draft))) issues.push("prime");
    }
    if (FulltextIntegrity.missingReferences(source,draft)) issues.push("ref");
    if (missing(FulltextText.doiAddresses(source),FulltextText.doiAddresses(draft))) issues.push("doi");
    const srcAmounts=quantities(source),dstAmounts=quantities(draft);
    if (reversedPair(en,zh,srcAmounts,dstAmounts)) issues.push("valueOrder");
    if (FulltextScholarly.coefficientEcho(source,draft)) issues.push("coefficient");
    if (FulltextIntegrity.missingDecimals(tidy(FulltextIntegrity.dimensionPunctuation(source).replace(/:\/\/\s+/g,"://")),tidy(draft.replace(/:\/\/\s+/g,"://"))) || missing(srcAmounts,dstAmounts) ||
        missing(exponentUnits(source),exponentUnits(draft))) issues.push("quantity");
    const bio=biography(en);
    if (bio) {
      const years = v => v.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)||[];
      if (missing(years(en),years(zh))) issues.push("year");
      if (/\bresearch (?:interests?|focus|mainly|activities|areas?|directions?)\b/i.test(en) &&
          !/研究|致力|兴趣|关注|方向|领域/.test(zh.slice(-100)) ||
          /\bprofessor\b/i.test(en) && !/教授/.test(zh)) issues.push("bio");
    }
    const tail = zh.trim().replace(/(?:\[[\d,–−-]+\]|[。.!！？])\s*$/u,"");
    if (words >= 7 && /[.!?]\s*$/.test(en) && !/(?:之和|总和|加和|求和|饱和|缓和|温和|中和|涉及|提及|波及|普及)$/.test(tail) &&
        (/(?:和|与|及|而|分别|通过|所示的|包括|其中|由于|随后|从而|则为|[，、（(])$/.test(tail) ||
         !/[。！？.!?]$/.test(zh.trim()) && /(?:的|为|并|由|在)$/.test(tail) && !/(?:存在|行为|认为|均为目标的)$/.test(tail))) issues.push("tail");
    const oneWord=words>=12 && prose<=2 && zh.trim().length<=5 && /[.!?]$/.test(en.trim()) &&
      /\b(?:was|were|is|are|using|during|obtained|observed|measured)\b/i.test(en);
    if ((oneWord || words>=18 && (prose<words*.38 && zh.length<en.length*.19 || words>70 && prose<words*.22)) &&
        !/^(?:author contributions|copyright|data availability|see supplementary|declaration|supporting information)\b/i.test(en)) issues.push("short");
    if (lostNegation(en,zh)) issues.push("scope");
    if (prose && (/\b(?:the|which|this|these|that|with|can|were|was|using|therefore)\s+(?:[a-z]{2,}\s+){3}[a-z]{2,}\b/.test(zh) ||
        /\b(?:mapping|coefficient|hybrid|delta|graphene|paraffin|matrix|martensite|austenite|water)(?=[\u4e00-\u9fff@（(])/i.test(zh))) issues.push("residue");
    // A title may have leaked into a paragraph in the target language,
    // invisible to string matching. Look for new, long chemical identifiers
    // with multiple indices that occur in the document title but not here.
    if (!meta.title && meta.materials?.some(t=>token(text(draft)).includes(t) && !token(en).includes(t))) issues.push("repeated");
    if (!issues.includes("repeated") && meta.titleKey && !meta.title && meta.titleKey.length>30 && FulltextScholarly.key(draft).includes(meta.titleKey) &&
        !FulltextScholarly.key(source).includes(meta.titleKey)) issues.push("repeated");
    const sentences=zh.split(/[。！？]/).map(s=>s.trim()).filter(s=>s.length>38);
    if (new Set(sentences).size<sentences.length && !issues.includes("repeated") && !/(?:selected area|diffraction|crystal(?:line)? planes)/i.test(en)) issues.push("repeated");
    if (/(?:^|\s)[=≈≡]\s*/.test(source) && /[=≈≡]/.test(draft) &&
        (/Δ[A-Z]\s*=\s*Δ[A-Z]/.test(source) && !/Δ[A-Z]\s*=\s*Δ[A-Z]/.test(draft) ||
        /<\/sup>\s*[−-]\s*[A-Za-z]<sub>/.test(source) && /<\/sup>[A-Za-z]<sub>/.test(draft))) issues.push("formula");
    if (/^(?:Fig(?:ure)?|Table)\.?\s*S?\d/i.test(en)) {
      const id=en.match(/^(Fig(?:ure)?|Table)\.?\s*(S?\d{1,3})/i);
      if (id && !new RegExp("(?:[图表]|Fig(?:ure)?\\.?|Table)\\s*"+id[2]+"(?!\\d)","i").test(zh)) issues.push("figure");
    }
    return issues;
  }

  // Optional second pass. An attractive rewrite is not sufficient:
  // reject changed numeric facts, reordered signs/units, moved indices,
  // fabricated links and loss of a qualification that survived pass one.
  // A polished rewrite may move sentence boundaries. Compare complete
  // measurements and the base immediately attached to each script as well
  // as separate numbers. NaCl and Na+ have different meanings.
  function indices(s) {
    const raw=tidy(s);
    const re=/((?:[A-Z][a-z]?|[a-zα-ωΑ-Ωϵ])′*|[0-9]+|\))\s*((?:<(?:sub|sup)>[^<>]{1,60}<\/(?:sub|sup)>\s*){1,3})/gu;
    return Array.from(raw.matchAll(re),m=>token(m[1]+m[2]));
  }
  function exponentUnits(s) {
    const raw=tidy(s);
    const re=/(?<![A-Za-z'’])([cmnμµk]?m|[kmμµ]?g|[mμµnp]?s|[kM]?J|mol|K|eV|Oe|T)\s*<sup>\s*([+-]?\s*\d{1,2})\s*<\/sup>/gu;
    return Array.from(raw.matchAll(re),m=>token(m[1])+"^"+Number(token(m[2])));
  }
  const polarity = /未(?:能|见|发生|观察|改变|检测|出现|升高|降低|增加|减少|达到|超过)|无法|不能|不会|没有|不存在|并非|不变|无明显|不(?:能|再|会|发生|改变|导致|显著|增加|减少|升高|降低|完全)/;
  const increase = /增大|增加|增长|提高|升高|上升|增强|高于|大于|超过/;
  const decrease = /下降|降低|减小|减少|减弱|低于|小于|下移|衰减/;
  const upEN = /\b(?:increas\w*|enhanc\w*|increm\w*|r(?:ise|ises|ising|ose|isen)|higher|greater|larger|exceed\w*|rais\w*|improv\w*|grow\w*|grew)\b/i;
  const downEN = /\b(?:decreas\w*|declin\w*|reduc\w*|drop\w*|decay\w*|lower|smaller|less|diminish\w*|attenuat\w*|fell|fall\w*|weaken\w*)\b/i;
  const negEN = /\b(?:not|no|never|neither|without|cannot|unchanged|unable|lack\w*|absence|fail\w*|unaffected|independent|remain\w* (?:constant|stable))\b/i;
  function directionSafe(source,draft,candidate,recovery) {
    if (polarity.test(draft) && !polarity.test(candidate)) return false;
    if (polarity.test(candidate) && !polarity.test(draft) && !negEN.test(source)) return false;
    for(const [zh,english] of [[increase,upEN],[decrease,downEN]]) {
      if (zh.test(draft)===zh.test(candidate)) continue;
      if (zh.test(candidate) ? !english.test(source) : english.test(source)) return false;
      // Allow a neutral "reached 85 nm" to repair an invented "increased"
      // only if that measurement was actually missing and the source
      // declares an endpoint, not a trend. A stylistic rewrite cannot do it.
      if (zh.test(draft) && !(recovery && /\b(?:reached|was|were|is|are|equal(?:led)?(?: to)?)\s*[+−-]?\s*\d/i.test(source)
          && !increase.test(candidate) && !decrease.test(candidate))) return false;
    }
    return true;
  }
  function signature(s) {
    const raw=tidy(s);
    const numbers = (raw.replace(/<\/?su[bp]>/gu," ").replace(/(?<=\d)\s*-\s*(?=\d)/g," ")
      .match(/[+-]?\d+(?:\.\d+)?/g)||[]).map(x=>String(Number(x)));
    const tags = Array.from(raw.matchAll(/<su[bp]>[^<>]{1,60}<\/su[bp]>/gu),m=>token(m[0]));
    const atoms=raw.match(/[α-ωΑ-Ωϵ]′*|[≤≥=≠≈≡∑√∫±÷×]|(?<![A-Za-z])(?:[A-Z][a-z]?\d*){2,10}(?![A-Za-z])|\b[A-Z]{1,6}\d+[A-Z0-9]*\b/gu)||[];
    const signs = (raw.match(/(?:<\/sup>|<\/sub>|[A-Za-zα-ω])\s*[-+]\s*(?=[A-Za-zα-ω])/gu)||[]).map(token);
    const urls=(FulltextText.joinDOIResolver(s).match(/(?:https?:\/\/|www\.)[A-Za-z0-9_./?&:;+=#,~%()-]+/gi)||[]).map(u=>u.replace(/[.,;]+$/,""));
    const refs=(raw.match(/\[\s*\d[\d.,; \-]*\]/g)||[]).map(token);
    const elements=(raw.match(/(?<![A-Za-z])[A-Z][a-z](?![A-Za-z])/g)||[])
      .filter(s=>FulltextText.isElementSymbol(s) && !/^(?:He|As|At|In|No|Am|Be|To)$/.test(s));
    const operators=(raw.replace(/<\/?su[bp]>/g,"").match(/[<>±≤≥≶]/g)||[]);
    const miller=FulltextText.barredIndices(raw,true)
      .filter(t=>t.key!==t.bare || /^\(\d{3,4}\)$/u.test(t.text)).map(t=>t.key);
    return { numbers, tags, atoms, elements, primes:primeTerms(s), indices:indices(s), powers:exponentUnits(s), operators, miller,
      signs, urls, refs, amounts:quantities(s) };
  }
  function safeMarkup(candidate) {
    if (typeof candidate!=="string" || candidate.length>32000) return false;
    if (/[<>]\s*(?:\/|!|[A-Za-z]{2,})|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]|[{}]|[*#]{2}|\\(?:frac|begin|end|mathrm)\b|⟦|⟧|ZFM\s*\d|[$\x60]/iu.test(
      candidate.replace(/<(sub|sup)>[^<>]{1,65}<\/\1>/g,"").replace(/(?:≤|≥|[<>])\s*[A-Za-zα-ω]\b/g,""))) return false;
    return !FulltextText.hasPhantomMarker(candidate);
  }
  function accept(source,draft,candidate,meta={},requireImprovement=false) {
    if (!candidate || !han.test(candidate) || !safeMarkup(candidate) ||
        candidate.length>Math.max(source.length*1.5, draft.length*1.25, 64) ||
        /^\s*(?:译文|校订(?:后|结果)|修订(?:后|结果)|以下是|解释|注[:：]|抱歉|对不起|无法翻译|请提供)/.test(candidate)) return false;
    if (candidate===draft) return true;
    const before=inspect(source,draft,meta);
    if (before.some(c=>c==="source" || c==="sourceTrend" || c==="sourceRatio" || c==="bond")) return false;
    const after=inspect(source,candidate,meta);
    if (after.some(c=>!before.includes(c)) || requireImprovement && after.length>=before.length) return false;
    const s=signature(source), a=signature(draft), b=signature(candidate);
    // If one part of a draft was incomplete allow recovery from the source,
    // never a third set of values. Include occurrence counts, not just sets.
    for (const k of Object.keys(a)) {
      const matchDraft=order([...a[k]])===order([...b[k]]);
      if (!matchDraft && order([...s[k]])!==order([...b[k]])) return false;
      if (!matchDraft && !before.length) return false;
      // Respect order within each group. If the original draft was
      // incomplete, require the complete source order for a recovered set.
      if (["amounts","numbers","tags","indices","powers","operators","miller","atoms","elements","primes","refs","signs"].includes(k)) {
        if (b[k].length>1 && b[k].join("|")!==(matchDraft?a:s)[k].join("|")) return false;
      }
    }
    const prev=text(draft), next=text(candidate);
    if (!directionSafe(source,prev,next,before.includes("quantity") && !after.includes("quantity"))) return false;
    if (next.length<prev.length*.65 || (!before.length && next.length>Math.max(24,prev.length*1.65))) return false;
    if (count(prev,/[。！？]/g)>=2 && count(next,/[。！？；]/g)<count(prev,/[。！？]/g)-1) return false;
    // Preserve the ground truth in both directions for explicit scientific
    // relationships. Better a conservative rollback than a polarity change.
    const checks=[
      /可能|或许|推测|有望|有可能|可望|或可|预计|尚需|仍需/,
      /介电常数|电容率/, /磁导率/, /不超过|至多|不大于/, /不低于|至少|不小于/
    ];
    if (checks.some(rx=>rx.test(prev) && !rx.test(next))) return false;
    if (checks[0].test(next) && !checks[0].test(prev) &&
        !/\b(?:could|may|might|possible|probably|potential|likely|suggest\w*)\b/i.test(source)) return false;
    for (const [,translation] of meta.custom || []) {
      if (prev.includes(translation) && !next.includes(translation)) return false;
    }
    return true;
  }
  return { inspect, labels, quantities, biography, accept, safeMarkup, _test:{signature,conflict} };
})();
