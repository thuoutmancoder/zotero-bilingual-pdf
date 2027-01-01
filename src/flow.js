/* global FulltextText, FulltextAI, FulltextParagraphs */
"use strict";

// Translation follows reading order; drawing still uses the original PDF boxes.
var FulltextFlow = (() => {
  const plain = value => FulltextText.plain(value).trim();
  const width = rect => rect[2] - rect[0];
  const words = text => (text.match(/\p{L}{2,}/gu) || []).length;
  const referenceHeading = FulltextText.isReferencesHeading;
  const sectionHeading = text => referenceHeading(text) || /^\d+(?:\.\d+)*\.?\s+\p{L}/u.test(text) ||
    /^(?:abstract|introduction|conclusions?|acknowledg(?:e)?ments?|appendix(?:\s+\w)?)$/iu.test(text);
  function heading(block) {
    // A document title or a wide abstract can extend over both margins well
    // above the actual columns. It is not a heading in the right-hand lane.
    if(blockCaption(block))return false;
    if(block.leadStyle?.role==="lead" && block.lines?.length>=2 && !block.bold &&
        /^\d+(?:\.\d+)+\.?\s+.{4,70}\.\s+[A-Z][^.]{20,}/.test(plain(block.text)))return false;
    if (block.ai?.role==="paragraph_title" && block.ai.score>=.60 && block.lines.length<=2 &&
        !FulltextParagraphs.predicate(block)) return true;
    const text = plain(block.text);
    // “25 and 36 nm” or “2.1 keV is …” can start a wrapped sentence.
    // A number alone is not enough to promote a measurement to a heading.
    if(!block.bold && /^\d+(?:\.\d+)?(?:\s+(?:and|or|to)\s+\d+(?:\.\d+)?)?\s*(?:[kMG]?Hz|[kKM]?eV|dB|Oe|[nmμµ]?m|°[CF]|wt\.?\s*%)(?:\s|[,;.])/u.test(text))return false;
    // Some journals run a subsection head straight into the first
    // sentence. That sentence can end at the foot of the column.
    if (block.lines?.length>=2 && !block.bold &&
        /^\d+(?:\.\d+)+\.?\s+.{4,80}[.:]\s+\p{Lu}[^.]{14,}$/u.test(text) &&
        /\b(?:is|was|are|were|has|have|can|may)\b/.test(text))return false;
    return referenceHeading(text) || ((block.lines?.length || 1) <= 2 && text.length < 140 &&
      (sectionHeading(text) || block.bold));
  }
  function caption(text) {
    return /^(?:(?:fig(?:ure)?\.?|table|scheme|plate)\s*\d+(?:[.:]\s|\s*\||$)|[图表]\s*\d+)/iu.test(text);
  }
  // A bare label such as "Table 2" may introduce a title or a
  // grammatical subject. Require a neighbouring grid or illustration
  // before letting an unpunctuated title interrupt the reading order.
  function floatingCaption(block,layout) {
    const {rect,lines,size:em}=block;
    if (!rect || !lines?.length || lines.length>6 || !(em>=4))return false;
    const tag=/^(Fig(?:ure)?\.?|Table|Scheme|Plate)\s*(?:S?\d+[a-z]?|[IVX]+)\s+(?=\p{Lu})/u.exec(plain(block.text));
    if (!tag)return false;
    const near=(a,y)=>a && Math.min(a[2],rect[2])-Math.max(a[0],rect[0])>=width(rect)*.52 &&
      y>=-em*.25 && y<=em*2.6;
    // FulltextAI.finish retains the geometry and drops raw OCR regions.
    const regions=layout.equationRegions || layout.regions;
    if (tag[1]==="Table") {
      const below=r=>r && near(r,r[1]-rect[3]) && Math.abs(r[0]-rect[0])<em*1.7;
      return regions?.some(r=>r.role==="table" && below(r.rect)) ||
        !!layout.lines?.some(l=>l.tableCell && below(l.rect));
    }
    return !!regions?.some(r=>/^(?:image|figure|chart|picture)$/.test(r.role) &&
      r.rect && near(r.rect,rect[1]-r.rect[3]));
  }
  function blockCaption(b) {
    return !!b && (b.flowCaption || b.lines?.[0]?.nomenclatureCaption || caption(plain(b.text)));
  }
  function seamTail(block) {
    if (!block || block.rotation || block.keywordRow || block.panelLabel || heading(block) ||
        blockCaption(block) || block.lines?.length !== 1 ||
        block.lines.some(l => l.identifier || l.tableCell || l.equation)) return false;
    const text = plain(block.text);
    if (!text) return false;
    if (/^\p{Ll}[\p{L}\s-]{1,40}[.!?][)"'’”\]]*$/u.test(text) && words(text) >= 1 && words(text) <= 3) return true;
    return /^(?:<sup>)?\[\d+(?:[\s,–—−-]+\d+)*\](?:<\/sup>)?[.,;:!?](?:\s|$)/u.test(String(block.text || "").trim());
  }
  function prose(block) {
    if(block.keywordRow || block.panelLabel)return false;
    const text = plain(block.text);
    return !heading(block) && !blockCaption(block) && !FulltextText.isSymbolLabel(text) &&
      !/^\s*(?:\[\d+\](?![.,;:]\s+)|[•●▪])/.test(text) &&
      (words(text) >= 4 || (text.match(/\p{Script=Han}/gu) || []).length >= 8 ||
        /^\d+(?:\.\d+)? and \d+(?:\.\d+)? [a-zA-Zµμ]{1,5},? respectively[.]/.test(text));
  }

  function bodySize(pages) {
    const sizes = new Map();
    for (const { layout } of pages) {
      for (const block of layout?.blocks || []) {
        if (block.rotation || !prose(block) || block.lines.length < 2 || plain(block.text).length < 80) continue;
        const size = Math.round(block.size * 2) / 2;
        sizes.set(size, (sizes.get(size) || 0) + FulltextText.length(block.text));
      }
    }
    return [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0];
  }

  function columns(page, fragments, size) {
    const layout = page.layout;
    if (!layout || !size) return [];
    const eligible = fragments.filter(({ block }) => block && !block.rotation && !block.lines?.[0]?.contentsEntry &&
      block.rect[1] >= layout.height * 0.045 &&
      (block.rect[3] <= layout.height * 0.965 ||
       (block.lines?.length >= 2 && block.rect[1] < layout.height * 0.90 &&
        block.rect[3] <= layout.height * 0.985 &&
        !block.lines.some(l => l.identifier || l.tableCell))) &&
      ((heading(block) && block.size / size >= 0.9 && block.size / size <= 2) ||
       (block.size / size > 0.93 && block.size / size < 1.08)));
    const anchors = eligible.filter(f => prose(f.block) && f.block.lines.length >= 2 &&
      width(f.block.rect) >= layout.width * 0.2 &&
      f.block.size / size > 0.93 && f.block.size / size < 1.08);
    const lanes = [];
    for (const fragment of anchors.sort((a, b) => a.block.rect[0] - b.block.rect[0])) {
      const block = fragment.block;
      let lane = lanes.find(l => Math.abs(l.left - block.rect[0]) <= size * 3 &&
        width(block.rect) / (l.right - l.left) > 0.72 && width(block.rect) / (l.right - l.left) < 1.4);
      if (!lane) { lane = { left: block.rect[0], right: block.rect[2], top: block.rect[1], entries: [] }; lanes.push(lane); }
      lane.left = Math.min(lane.left, block.rect[0]);
      lane.right = Math.max(lane.right, block.rect[2]);
      lane.top = Math.min(lane.top, block.rect[1]);
    }
    // Full-width or centered spanning abstracts/banners must not become a third body column.
    if (lanes.length > 1) {
      for (let i = lanes.length - 1; i >= 0; i--) {
        if (lanes[i].right - lanes[i].left > layout.width * 0.7) lanes.splice(i, 1);
      }
    }
    if (lanes.length > 2) {
      for (let i = lanes.length - 1; i >= 0; i--) {
        const L = lanes[i], lw = L.right - L.left;
        const others = lanes.filter((_, j) => j !== i);
        const overlapped = others.filter(o => {
          const ow = o.right - o.left;
          const ov = Math.min(L.right, o.right) - Math.max(L.left, o.left);
          return ov > ow * 0.2 && lw > ow * 1.15;
        });
        const spansDisjoint = overlapped.some((a, ai) =>
          overlapped.slice(ai + 1).some(b => Math.min(a.right, b.right) <= Math.max(a.left, b.left) + size * 3));
        if (spansDisjoint) lanes.splice(i, 1);
      }
    }
    for (const lane of lanes) {
      // A figure's labels can have exactly the body font and align with its
      // column. Captions below those labels establish where body text resumes.
      lane.start = Math.max(0, ...layout.blocks.filter(block => !block.rotation && blockCaption(block) &&
        block.rect[3] <= lane.top && Math.min(block.rect[2], lane.right) - Math.max(block.rect[0], lane.left) >
          (lane.right - lane.left) * 0.2).map(block => block.rect[3]));
    }
    for (const fragment of eligible) {
      const block = fragment.block;
      if (heading(block)) {
        // A short heading can introduce a full-width section below two
        // completed columns. Their common bottom edge and the spanning
        // text below it, not the heading width, decide reading order.
        if(lanes.length===2 && width(block.rect)<layout.width*.56 &&
           lanes.every(lane=>anchors.some(({block:b})=>Math.abs(b.rect[0]-lane.left)<size*2 &&
             b.rect[3]<block.rect[1] && block.rect[1]-b.rect[3]<size*2.6 &&
             b.rect[2]<lane.right+size)) &&
           anchors.some(({block:b})=>b.rect[1]>block.rect[3] && b.rect[1]-block.rect[3]<size*2.6 &&
             b.rect[0]<=Math.min(...lanes.map(l=>l.left))+size*2 &&
             b.rect[2]>=Math.max(...lanes.map(l=>l.right))-size*2))continue;
        // Even a short "4. Conclusions" or a larger full-width heading is a
        // paragraph boundary; its width need not resemble a body paragraph.
        for (const lane of lanes) {
          // Centered bold axis labels can use the same font as a section title.
          // A title starts at the column margin or spans that column.
          if (block.rect[0] <= lane.left + size * 2.5 && block.rect[2] > lane.left &&
              block.rect[0] < lane.right) lane.entries.push(fragment);
        }
        continue;
      }
      const lane = lanes.find(l => block.rect[0] >= l.left - size && block.rect[0] <= l.left + size * 3 &&
        block.rect[2] <= l.right + size * 2);
      if (lane && block.rect[1] >= lane.start && (prose(block) || seamTail(block))) lane.entries.push(fragment);
    }
    for(const lane of lanes){
      lane.entries.sort((a,b)=>a.block.rect[1]-b.block.rect[1]);
      // Keep seamTail blocks only when they sit at the very top of a lane
      // (completing the previous column/page). Never keep stray short fragments mid-column.
      if (lane.entries.length > 1) {
        for (let i = lane.entries.length - 1; i >= 1; i--) {
          if (seamTail(lane.entries[i].block)) lane.entries.splice(i, 1);
        }
      }
      // An inline expression may occupy the beginning of the last line.
      // The remaining prose still ends the column even though its left edge
      // cannot establish the margin. Never let the penultimate, wider line
      // jump over it. Keep both physical boxes and the usual seam checks.
      const a=lane.entries.at(-1)?.block,region=a?.ai;
      if(!region?.rect || !FulltextAI.isBody(region) || !(region.score>=.68) ||
         !prose(a) || FulltextParagraphs.barrier(a) ||
         Math.abs(region.rect[0]-lane.left)>size || Math.abs(region.rect[2]-lane.right)>size ||
         region.rect[3]<a.rect[3]+.5*size)continue;
      const tails=eligible.filter(({block:b})=>b.ai===region && b.lines.length===1 &&
        b.rect[0]>lane.left+3*size && Math.abs(b.rect[2]-lane.right)<size &&
        b.rect[1]>a.rect[3]-.2*size && b.rect[1]<a.rect[3]+size &&
        Math.abs(b.rect[3]-region.rect[3])<.7*size &&
        Math.abs(b.size/a.size-1)<.055 && b.bold===a.bold && b.italic===a.italic &&
        !FulltextParagraphs.barrier(b) && prose(b) && /^\p{Ll}/u.test(plain(b.text)));
      if(tails.length===1)lane.entries.push(tails[0]);
    }
    return lanes.sort((a,b)=>a.left-b.left);
  }

  function figureOnly(page, size) {
    const layout = page.layout;
    if (!layout || !size || layout.unplaced?.length || !layout.blocks.some(blockCaption)) return false;
    return !layout.blocks.some(block => !block.rotation && (sectionHeading(plain(block.text)) ||
      (block.size / size > 0.93 && block.size / size < 1.08 && prose(block) &&
       block.lines.length >= 2 && width(block.rect) >= layout.width * 0.2)));
  }

  function unfinished(text) {
    text = plain(text).replace(/(?:\s*\[\d+(?:[\s,–-]+\d+)*\])+\s*$/u, "")
      .replace(/[\s\])}"'’”]+$/u, "");
    if (/[!?。！？:]$/u.test(text)) return false;
    if (/\.$/.test(text) && !/(?:\bet\s+al|\b(?:e\.g|i\.e|figs?|eqs?|refs?|vs|approx))\.$/iu.test(text)) return false;
    return !!text;
  }

  // A running formula can break exactly before its relation sign.
  // Require an operand at the old edge AND a scripted expression which
  // returns to prose at the new edge. Never join standalone displays.
  function relationContinuation(end,start) {
    // The column can end inside "(t < 24 h)". Require both the opening
    // variable and the closing parenthesis followed by running prose.
    if (/\(\s*[A-Za-zα-ωΑ-Ω](?:<sub>[^<>]{1,8}<\/sub>)?\s*$/u.test(end) &&
        /^\s*(?:[<>≤≥≈=]|[<>]=)\s*[+\-−]?\d{1,5}(?:\.\d+)?\s*(?:[a-zA-Zμµ°%]{1,6})?\)\s+[a-z]{2,}\b/u.test(start))return true;
    return /(?:^|\s)[A-Za-zα-ωΑ-Ω](?:<su[bp]>[^<]{1,10}<\/su[bp]>){1,2}\s*$/u.test(end) &&
      /^\s*[=≈]\s*[\d(]*[A-Za-zα-ωΑ-Ω]<su[bp]>/u.test(start) &&
      /[a-z]{3,}\s+[a-z]{3,}/i.test(plain(start).slice(0,160));
  }
  // A funding body or programme can wrap between two capitals. Require
  // an acknowledgement and a numbered award in the unfinished sentence.
  function fundingJoin(end,start) {
    if(!/\b[A-Z][a-z]{2,}$/.test(end) || !/^[A-Z][a-z]{2,}\b/.test(start) ||
       !/\b(?:supported|funded|financed|funding|grants?)\b/i.test(end))return false;
    const clause=start.slice(0,220).split(/[!?;]|\.(?:\s+[A-Z][a-z]|$)/,1)[0];
    return /\b(?:Foundation|Program(?:me)?|Project|Council|Fund|Fellowship|Grant|Research)\b/.test(clause) &&
      /\b(?:grants?|award|contract|project|nos?\.?)\s*(?:nos?\.?\s*)?[#:(\s-]{0,6}[A-Z0-9.-]*\d{3}/i.test(clause);
  }
  // A citation, quantity or material name is often the very first token of
  // a continuation. Keep ordinary capitalised sentences and headings out.
  function scientificStart(end,start) {
    if(fundingJoin(end,start))return true;
    if (/\b(?:Supporting|Supplementary)$/.test(end) &&
        /^Information\b(?:\s+(?:Fig(?:ure)?s?\.?|Tables?|S\d)|[),.])/u.test(start)) return true;
    if (/\b(?:Eq|Fig|Ref)s?\.$/i.test(end) &&
        /^(?:\(\d{1,3}[a-z]?\)|\[\d{1,3}\])(?:[,;:]|\s|$)/i.test(start)) return true;
    // A method split before a capitalised word is still the same noun
    // phrase if its printed abbreviation covers both sides of the seam.
    const method=/\b([A-Z][a-z]{2,})$/.exec(end);
    if(method && /^[A-Z][a-z]/.test(start)) {
      const match=/^((?:[A-Z][a-z]{2,} ){2,5})\(([A-Z]{3,6})\)/.exec(method[1]+" "+start);
      if(match && match[1].replace(/[^A-Z]/g,"")===match[2])return true;
    }
    // Preserve a compound, a marked concentration, or an acronym in a
    // sentence. Never infer a chemical identity from an ordinary title.
    const solute=/^([A-Z][a-z]?)(?=,\s+(?:whereas|while|which|and|but|compared|followed)\b|\s+(?:and|or|addition|content|alloy|at|in|was|were|produced|exhibited)\b)/.exec(start);
    if(solute && FulltextText.isElementSymbol(solute[1]) &&
       /(?:^|[\s(])\d+(?:\.\d+)?\s*(?:(?:wt|at|vol)\.?\s*)?%$/.test(end))return true;
    const material=/^(?:[A-Z][a-z]?(?:\d+(?:\.\d+)?|[xy])?(?:[-–@(]|\/ ?)?){2,8}(?=\s+[a-z]|\d|[)−/])/u;
    return material.test(start) && /\b[a-z]{3,}$/.test(end) ||
      /(?:\b(?:modified|corresponding|elevated|suppressing|alloy|[a-z]+-type)|\d\s*[μµn]m)$/u.test(end) &&
        /^(?:[A-Z]{2,6}|[A-Z][a-z]?(?:[–−/-]\s*[A-Z][a-z]?)?)(?:\s+[a-z]{2,}|,\s+respectively)/.test(start) ||
      /(?:\bat|\bwt|\bvol)\.?\s*%$/.test(end) && /^[A-Z][a-z]?(?:,\s*\d|\s+[a-z])/.test(start) ||
      /(?:\b(?:and|for|of|the|as|with)\s+\p{Lu}\p{L}+|[A-Z][a-z]?\s*\([A-Z]{2,}\))$/u.test(end) &&
        /^(?:[A-Z][a-z]+\s+(?:Co\.|[a-z]+ed\b)|[A-Z]{2,}\s+[a-z]{3})/.test(start) ||
      /\b(?:microscope|instrument|spectrometer|analyzer|analyser|device)$/.test(end) && /^\([a-z]{2,}\s/.test(start) ||
      /^\[\d+(?:\s*[,–—−-]\s*\d+)*\][.,;:](?:\s|$)/u.test(start) ||
      /^\((?:[+−-]?\d[\d.,–−-]*\s*[A-Za-zµμ°%]|[α-ωΑ-Ω]|(?:Fig(?:ure)?|Table|Eq)\.?\s*S?\d|[A-Z]{2,6}#\d)/u.test(start) ||
      /^[−+-]\s*\d+(?:\.\d+)?\s*[A-Za-zµμ°%]/u.test(start) ||
      /\b(?:fig(?:ure)?|tab(?:le)?|scheme|eq(?:uation)?)\.?$/i.test(end) && /^S?\d+[a-z]?\b/.test(start) ||
      /\b(?:high|low|no|several|optimal|different|amorphous|crystalline|temperature|composite|excellent|maximum|minimum|effective|two|three)$/i.test(end) &&
        /^(?:[A-Z][a-z]{2,}|[A-Z]{2,6}|(?:[A-Z][a-z]?\d*){2,7})\s+[a-z]{2,}/.test(start) ||
      /[“"]\S{3,}$/.test(end) && /^[A-Z][a-z0-9]*[@/]/.test(start);
  }
  // A short numbered conclusion can look like a section heading. Confirm
  // its hanging indent across the seam against the next item, rather than
  // relaxing the heading rule for every paragraph starting with a digit.
  function hangingListSeam(left,right,laneA,laneB) {
    if (laneA.entries?.at(-1)!==left || laneB.entries?.[0]!==right ||
        right.number-left.number>1) return false;
    const a=left.block,b=right.block,c=laneB.entries[1]?.block,em=a.size;
    if (!c || [a,b,c].some(d=>!(d.lines?.length>=2) || d.bold || d.rotation ||
        d.identifier || d.tableCell || d.keywordRow || d.panelLabel || d.leadStyle ||
        d.ai?.role==="paragraph_title" || blockCaption(d) || Math.abs(d.size/em-1)>.06)) return false;
    const marker=/^(\(?)([1-9]\d?)([.)])\s+\p{Lu}/u;
    const from=marker.exec(plain(a.text)), to=marker.exec(plain(c.text));
    if (!from || !to || from[1] && from[3]!==")" || from[1]!==to[1] || from[3]!==to[3] ||
        +from[2]+1!==+to[2] || words(plain(a.text))<6) return false;
    const start=plain(b.text);
    if (!/^\p{Ll}/u.test(start) && !globalThis.FulltextReading?.startsMeasurement?.(start,true)) return false;
    const x=d=>d.lines[0].rect[0], inset=a.lines.at(-1).rect[0]-x(a);
    if (inset<.6*em || inset>3*em || Math.abs(x(a)-laneA.left)>.5*em ||
        Math.abs(x(c)-laneB.left)>.5*em || c.rect[1]<b.rect[3]-.2*em || c.rect[1]>b.rect[3]+1.5*em) return false;
    const margin=x(c)+inset;
    return [b.lines[0],b.lines[1],c.lines[1]].every(line=>Math.abs(line.rect[0]-margin)<.4*em);
  }
  function continuation(left, right, laneA, laneB) {
    if (!left || !right || left === right || !(prose(right.block) || seamTail(right.block))) return false;
    const a = left.block, b = right.block;
    const listed = hangingListSeam(left,right,laneA,laneB);
    if (!listed && !prose(a)) return false;
    if (a.bold !== b.bold || a.italic !== b.italic || a.size / b.size < 0.94 || a.size / b.size > 1.06) return false;
    if (!unfinished(a.text)) return false;
    const last = a.lines.at(-1), first = b.lines[0];
    const end = plain(a.text), start = plain(b.text);
    const explicitHyphen = !!(last?.dehyphenate || /[-‐‑–]$/.test(end) || /\u00ad\s*$/.test(String(a.text)));
    // A short last line and a new first-line indent indicate a new paragraph.
    const shortLimit = explicitHyphen
      ? Math.max(a.size * 5.5, (laneA.right - laneA.left) * 0.25)
      : Math.max(a.size * 3, (laneA.right - laneA.left) * 0.1);
    if (last.rect[2] < laneA.right - shortLimit &&
        !(a.lines.length>=4 && last.rect[2]>=laneA.right-4.1*a.size &&
          /\b(?:[A-Z]-type|of [A-Z][a-z]?)$/.test(end) && /^[a-z]{4,}\b/.test(start))) return false;
    if (!listed && first.rect[0] > laneB.left + b.size * 0.9) {
      // In a hanging list the *entire* continuation is indented. Require
      // matching insets on both sides, including the following line, so
      // an ordinary first-line indent still signals a new paragraph.
      const inset = first.rect[0] - laneB.left;
      const hanging = /^(?:\(?[a-zA-Z0-9]{1,3}\)|\d{1,2}\.)\s/.test(end) &&
        /^[a-z]/.test(start) && inset<=b.size*2.6 && a.lines.length>=3 && b.lines.length>=2 &&
        a.lines.slice(-2).every(line=>Math.abs(line.rect[0]-laneA.left-inset)<a.size*.35) &&
        Math.abs(first.rect[0]-b.lines[1].rect[0])<b.size*.35;
      if (!hanging) return false;
    }
    const splitName = /(?:\b\p{Lu}\p{Ll}+\s+)+\p{Lu}\p{Ll}+$/u.test(end) &&
      /^(?:\p{Lu}\p{Ll}+\s+(?:(?:of|for|and)\b|(?:Inc|Ltd|Corp|Co)\.)|(?:Inc|Ltd|Corp|Co)\.)/u.test(start);
    const openParen = /[(（][^()（）]{2,160}$/u.test(end) && /^[^()（）]{1,140}[)）]/u.test(start);
    // Lower-case continuations are unambiguous. Also accept quantities, formulas,
    // and names after an unfinished connective, comma or opening parenthesis.
    return openParen || explicitHyphen || splitName || relationContinuation(a.text,b.text) || scientificStart(end,start) ||
      /^(?:[（(]\s*\d+(?:\.\d+)?\s*[%％]|[（(][a-zA-Z]+\s*[),])/u.test(start) ||
      /^[\p{Ll}\p{N}\p{Script=Han}]/u.test(start) ||
      /(?:[,;(/−‐‑–-]|\b(?:a|an|the|of|to|for|from|by|with|and|or|in|as|than|between|into|is|are|was|were|that|these|both))$/iu.test(end);
  }

  // A page can open with the end of an in-text reference ("shown in /
  // Figure 2. The ..."). The caption filter then hides a whole left
  // column. Reconsider it only on a proposed jump to the aligned right
  // column, and require both physical seams to pass the usual tests.
  function skippedReference(left,right,row,layout,a,b) {
    if(!right.index || right.number!==left.number+1 || !layout || layout.unplaced?.length ||
        b.left<layout.width*.44 || !/\b(?:in|from|to|of)$/i.test(plain(left.text)) ||
        !/^\p{Ll}/u.test(plain(right.text)))return;
    const middle=row[right.index-1], c=middle.block;
    if(!c || c.rotation || c.bold || c.identifier || c.tableCell || c.wrapContinuation ||
        !(c.lines?.length>=3) || c.leadStyle?.role==="caption" || !blockCaption(c) ||
        c.ai && (!FulltextAI.isBody(c.ai) || c.ai.score<.6) ||
        c.rect[0]>layout.width*.33 || c.rect[2]>b.left ||
        Math.abs(c.rect[1]-right.block.rect[1])>c.size ||
        Math.abs(width(c.rect)/(b.right-b.left)-1)>.1 ||
        row.slice(0,right.index-1).some(f=>!blockCaption(f.block)))return;
    const text=plain(c.text).replace(/^(?:Fig(?:ure)?\.?|Table|Scheme|Plate)\s*\d+\.\s+(?=\p{Lu})/u,"");
    if(text===plain(c.text))return;
    // Test the prose, but keep the actual label, glyphs and link anchors.
    const probe={...middle,block:{...c,text}}, lane={left:c.rect[0],right:c.rect[2]};
    if(continuation(left,probe,a,lane) && continuation(probe,right,lane,b))return middle;
  }

  // A short fragment can be shorter than a normal body lane. Use the
  // detector's actual paragraph edges, never join by model order alone.
  function detectedEdges(fragments,pages,link) {
    let prior;
    for (const [i,page] of fragments.entries()) {
      const layout=pages[i].layout;
      if (!layout || layout.unplaced?.length || !page.some(f=>f.block?.ai)) {prior=null;continue;}
      const {width:w,height:h}=layout;
      const tagged=page.filter(f=>f.block?.ai && !f.block.rotation);
      const body=tagged.filter(({block:b,text})=>FulltextAI.isBody(b.ai) && b.ai.score>=.58 &&
        !heading(b) && !blockCaption(b) && !FulltextText.isSymbolLabel(text) &&
        !/^\s*(?:\[\d+\]|[•●▪])/.test(text) && words(plain(text))>=2);
      const eligible=new Set(body);
      function suggest(a,b) {
        if (!a || !b || a===b) return;
        const x=a.block, y=b.block;
        const kind=a.number===b.number?"column":"page";
        const endX = plain(x.text);
        const explicitHyphen = !!(x.lines.at(-1)?.dehyphenate || /[-‐‑–]$/.test(endX) || /\u00ad\s*$/.test(String(x.text)));
        if (!unfinished(x.text) || x.bold!==y.bold || x.size/y.size<.80 || x.size/y.size>1.25 ||
            !explicitHyphen &&
            !/^(?:[\p{Ll}\d\p{Script=Han}]|[（(]\s*\d+(?:\.\d+)?\s*[%％])/u.test(plain(y.text)) &&
            !/(?:[,(/−‐‑–-]|\b(?:of|and|to|the|in|for|with|from))$/iu.test(endX)) return;
        if (kind==="column" && (x.rect[2]>y.rect[0]+x.size || x.rect[1]<y.rect[1]-x.size)) return;
        if (x.lines.at(-1).rect[2]<x.ai.rect[2]-x.size*(explicitHyphen?5:2) || y.lines[0].rect[0]>y.ai.rect[0]+y.size ||
            x.size/y.size<.89 || x.size/y.size>1.12 || x.italic!==y.italic ||
            width(x.ai.rect)/width(y.ai.rect)<.79 || width(x.ai.rect)/width(y.ai.rect)>1.26) return;
        link(a,b,kind,[],true);
      }
      // With a single-page detector, require agreement with the visible
      // first/last text in each column, including any intervening headings.
      const lanes=[[],[]];
      for (const f of page) {
        const b=f.block;
        if (!b || b.rotation || b.rect[1]<h*.04 || b.rect[3]>h*.966 || blockCaption(b) ||
            !(heading(b)||prose(b)||eligible.has(f))) continue;
        if (b.rect[0]<w*.40 && b.rect[2]>w*.60) {
          lanes[0].push(f);lanes[1].push(f);
        } else lanes[b.rect[0]<w*.46?0:1].push(f);
      }
      for (const lane of lanes) lane.sort((a,b)=>a.block.rect[1]-b.block.rect[1]);
      const edge=(lane,tail)=>{
        const f=lane.at(tail?-1:0);
        if (!eligible.has(f) || width(f.block.ai.rect)<.26*w) return;
        const r=f.block.rect;
        if (tail?r[3]>h*.72:r[1]<h*.22) return f;
        // Top/bottom floats shorten the actual body column. Only relax
        // the margin check if a detected figure fills the missing band.
        if (f.block.ai.score>=.72 && layout.aiArtwork?.some(box=>
            Math.min(box[2],r[2])-Math.max(box[0],r[0])>=width(r)*.55 &&
            (tail ? r[3]>h*.5 && box[1]>=r[3]-4 && box[3]>h*.78 :
              r[1]<h*.48 && box[3]<=r[1]+4 && box[1]<h*.24))) return f;
      };
      suggest(edge(lanes[0],true),edge(lanes[1],false));
      const first=edge(lanes[0].length?lanes[0]:lanes[1],false);
      if (prior?.tail && first && prior.tail.block.rect[0]>=prior.w*.44 && first.block.rect[0]<w*.35)
        suggest(prior.tail,first);
      prior={tail:edge(lanes[1],true),w};
    }
  }

  function join(parts) {
    let text = parts[0].text;
    for (let i = 1; i < parts.length; i++) {
      const previous = parts[i - 1].block?.lines.at(-1);
      const rawTail = String(text).trimEnd();
      const tail = plain(text);
      const dash=FulltextText.wrappedDash(previous?.text || rawTail,parts[i].text);
      if (dash!==undefined && /[-‐‑−–](?:<\/sup>)?$/u.test(rawTail)) {
        text=rawTail+dash+parts[i].text;
      } else if (/\u00ad$/.test(rawTail)) {
        text = rawTail.slice(0, -1) + parts[i].text;
      } else if (previous?.dehyphenate && /[-‐‑]$/.test(tail) &&
          !FulltextText.chemicalDash(previous?.text||text,parts[i].text)) {
        text = FulltextText.slice(text, 0, FulltextText.length(text) - 1) + parts[i].text;
      } else {
        text += (/(?:[-‐‑−–]|[A-Za-z0-9][/∕])$/.test(tail) ? "" : " ") + parts[i].text;
      }
    }
    return text;
  }

  // An abstract can push the top of the right column sideways. Its lower
  // half then looks like a third column. Require the inset, matching
  // right edges and a visible step back to the normal column width.
  function frontColumn(page, size, layout, link) {
    if (!size || !layout) return;
    const {width:w, height:h} = layout;
    const boxes = page.filter(f => f.block && !f.block.rotation && f.block.lines.length > 1);
    const atFront = ({block:b}) => b.rect[0] < .2*w && b.rect[2] > .54*w &&
      b.rect[2] < .74*w && b.rect[1] < .36*h;
    // Some journals print an unlabelled abstract as a bold panel.
    // Require a dense multi-line inset as well as the column step below.
    // Otherwise the narrow upper column looks like the last lane on the
    // page, and its unfinished last line can jump over the entire lower one.
    const inset = boxes.find(f=>atFront(f) &&
      (f.block.ai?.role==="abstract" || /^abstract\b/i.test(plain(f.text)))) ||
      boxes.find(f=>atFront(f) && f.block.lines.length>=5 && prose(f.block) &&
        !f.block.leadStyle && !f.block.identifier && !f.block.tableCell &&
        f.block.size>=size*.9 && f.block.size<=size*1.25 &&
        f.block.lines.filter(l=>l.printBold||l.bold).length>=f.block.lines.length*.8);
    if (!inset) return;
    const box = inset.block.rect;
    const body = boxes.filter(({block:b}) => b.size/size > .93 && b.size/size < 1.08 && prose(b));
    const narrow = body.filter(({block:b}) => b.rect[0] > box[2] && b.rect[0] < box[2]+size*4 &&
      b.rect[1] < box[3] && b.rect[3] > box[1]).sort((a,b)=>a.block.rect[1]-b.block.rect[1]);
    const first = narrow[0]?.block, last = narrow.at(-1)?.block;
    if (!first || Math.abs(first.rect[1]-box[1]) > 3*size || Math.abs(first.rect[2]-last.rect[2]) > size) return;
    const lower = body.find(({block:b}) => b.rect[0] > .45*w && b.rect[0] < box[2]-size*2 &&
      Math.abs(b.rect[2]-last.rect[2]) < size && Math.abs(b.rect[1]-last.rect[3]) < size);
    if (!lower) return;
    const left = body.filter(({block:b}) => b.rect[1] > box[3] && b.rect[2] < lower.block.rect[0] &&
      lower.block.rect[0]-b.rect[2] < 4*size).sort((a,b)=>b.block.rect[3]-a.block.rect[3])[0];
    const lane = f => ({left:f.block.rect[0],right:f.block.rect[2]});
    if (left && continuation(left,narrow[0],lane(left),lane(narrow[0]))) link(left,narrow[0],"column");
    if (continuation(narrow.at(-1),lower,lane(narrow.at(-1)),lane(lower))) link(narrow.at(-1),lower,"wrap");
  }

  // A journal may switch to smaller type for the methods section. Its
  // last/first lines can straddle pages without either being in a body lane.
  // Require matching column geometry, an unfinished line, and a lower-case
  // continuation. Don't bridge headings, captions, or a reference list.
  function smallColumnEdge(page, fragments, size, tail) {
    const layout = page.layout;
    if (!layout || !size || layout.unplaced?.length) return;
    const { width: w, height: h } = layout;
    const edge = fragments.filter(({ block: b }) => b && !b.rotation &&
      b.rect[1] >= h * .045 && b.rect[3] <= h * .965 &&
      (tail ? b.rect[0] >= w * .44 : b.rect[0] < w * .24) &&
      !blockCaption(b) && (heading(b) || prose(b)))
      .sort((a, b) => a.block.rect[1] - b.block.rect[1]).at(tail ? -1 : 0);
    const b = edge?.block;
    if (!b || b.size < size * .74 || b.size >= size * .93 || b.lines.length < 2 ||
        width(b.rect) < w * .30 || width(b.rect) > w * .50 ||
        (tail ? b.rect[3] < h * .58 : b.rect[1] > h * .15 || !/^\p{Ll}/u.test(plain(b.text)))) return;
    return { entries: [edge], left: b.rect[0], right: b.rect[2] };
  }

  // A figure caption may itself span pages. Keep this separate from the
  // body lanes: a caption must never be nominated as somebody's prose.
  // Also handle a body lane obscured by a full-page illustration, or a
  // running header that puts its first baseline just outside the margin.
  function pageEdges(fragments,pages,link) {
    const asCaption=text=>caption(text) ||
      /^(?:fig(?:ure)?\.?|table|scheme|plate)\s*\d+[a-z]?\s+(?=[A-Z(])/iu.test(text);
    const visible=(row,page)=>row.filter(({block:b})=>b && b.rect && b.lines?.length &&
      !b.rotation && !b.identifier && !b.tableCell && b.size>4 &&
      b.rect[1]>.022*page.height &&
      (b.rect[3]<.974*page.height || b.rect[3]<.99*page.height &&
       b.lines.length>=3 && b.lines.at(-1).dehyphenate && /[a-z]{3}[-‐‑]$/u.test(plain(b.text))) &&
      width(b.rect)>page.width*.21);
    const inset=b=>asCaption(plain(b.text)) || !!b.lines?.[0]?.nomenclatureCaption;
    const edge=(a,b)=>Math.min(a.rect[2],b.rect[2])-Math.max(a.rect[0],b.rect[0])>
      Math.min(width(a.rect),width(b.rect))*.53;
    for(let i=1;i<pages.length;i++) {
      const A=pages[i-1].layout,B=pages[i].layout;
      if(!A || !B || A.unplaced?.length || B.unplaced?.length ||
          Math.abs(A.width-B.width)>A.width*.06 || A.refLines?.length)continue;
      const prev=visible(fragments[i-1],A),cur=visible(fragments[i],B);
      const ends=prev.filter(({block:b})=>unfinished(b.text) &&
        (b.rect[3]>.81*A.height || b.rect[3]>.35*A.height && prev.some(({block:c})=>
          c.rect[1]>=b.rect[3] && c.rect[3]>.77*A.height && edge(c,b) && asCaption(plain(c.text)))) &&
        b.lines.at(-1).rect[2]>=b.rect[2]-b.size*2.3 &&
        !prev.some(({block:other})=>other!==b && other.rect[1]>b.rect[3] && edge(other,b) &&
          !inset(other)))
        .sort((a,b)=>b.block.rect[0]-a.block.rect[0]);
      if(!ends.length)continue;
      const starts=cur.filter(({block:b,text})=>prose(b) && !asCaption(plain(text)) &&
        (/^(?:[\p{Ll}=≈]|[A-Z]\s+[a-z]|Ref[s]?\.\s*\[|[0-9]{2,}[A-Z])/u.test(plain(text)) ||
          ends.some(f=>!asCaption(plain(f.text)) && (scientificStart(plain(f.text),plain(text)) ||
            /[,(/]$/.test(plain(f.text)) && /^[A-Z]{2,}\b/.test(plain(text)) || /^\d+\s*(?:°|and \d)/.test(plain(text))))) &&
        !cur.some(({block:other})=>other!==b && other.rect[1]<b.rect[1] && edge(other,b) &&
          !inset(other)))
        .sort((a,b)=>a.block.rect[0]-b.block.rect[0]);
      for(const first of ends){
        const a=first.block,cap=asCaption(plain(a.text));
        if(!cap && (!prose(a) || a.lines.length<2 && !(words(plain(a.text))>=6 && a.rect[3]>.88*A.height &&
          width(a.rect)>.34*A.width) || a.bold))continue;
        for(const last of starts){
          const b=last.block;
          if(/^[=≈]/u.test(plain(b.text)) && (cap || !relationContinuation(a.text,b.text)))continue;
          if(Math.abs(a.size/b.size-1)>.05 || Math.abs(width(a.rect)/width(b.rect)-1)>.106 ||
             Math.abs(b.lines[0].rect[0]-b.rect[0])>b.size*.75 ||
             a.italic!==b.italic || a.bold!==b.bold)continue;
          if(cap) {
            if(b.rect[1]>.19*B.height || Math.abs(a.rect[0]-b.rect[0])>b.size*1.6 ||
               !/\b(?:reprinted|adapted|reproduced|copyright|permission)\b|\([a-z]\)/i.test(plain(a.text)+" "+plain(b.text)))continue;
          }else{
            if(a.rect[2]<A.width*.63 || b.rect[0]>B.width*.39 ||
               b.rect[1]>.22*B.height && !cur.some(({block:c})=>c.rect[1]<b.rect[1] &&
                 edge(c,b) && inset(c)))continue;
            if(!continuation(first,last,{left:a.rect[0],right:a.rect[2]},{left:b.rect[0],right:b.rect[2]}))continue;
          }
          // Even short headings not admitted as full-width candidates
          // end the previous paragraph. Never jump over them.
           if(fragments[i].some(({block:c})=>c && c!==b && c.rect[1]<b.rect[1] &&
             c.rect[0]<b.rect[2] && c.rect[2]>b.rect[0] &&
              !asCaption(plain(c.text)) && heading(c)) ||
              fragments[i-1].some(({block:c})=>c && c!==a && c.rect[1]>a.rect[3] &&
              c.rect[0]<a.rect[2] && c.rect[2]>a.rect[0] &&
              !asCaption(plain(c.text)) && heading(c)))continue;
          link(first,last,cap?"caption":"page");
          break;
        }
      }
    }
  }

  // A single word at the top of the next text column can complete a long
  // sentence. It cannot by itself establish a column, so use the paragraph
  // below it to confirm the margin and the column width. Only skip pages
  // confirmed to contain illustrations without body text.
  function shortEdges(fragments,pages,size,link,leadsOnly=false) {
    for(const [i,row] of fragments.entries()){
      const A=pages[i].layout;
      if(!A || A.unplaced?.length)continue;
      // A page-wide caption often comes before the last few words of
      // the previous column. Never skip a heading or intervening prose.
      const first=row.find(f=>!blockCaption(f.block)), b=first?.block;
      const quantity=b?.lines?.[0]?.edgeQuantity,displayLead=b?.lines?.[0]?.displayLead;
      if((!leadsOnly || displayLead) && i && b?.rect && b.lines?.length===1 && !b.rotation && !b.bold && !b.italic &&
        !b.keywordRow && b.rect[0]<.34*A.width && b.rect[1]>.022*A.height && b.rect[1]<.72*A.height &&
        (quantity || displayLead || /^\p{Ll}[\p{L}–‐-]*(?:\s+\p{Ll}[\p{L}–‐-]*){0,2}(?:\s*\[[\d, –−-]+\])?\.$/u.test(plain(b.text)))){
        let j=i-1;
        while(j>0 && i-j<3 && figureOnly(pages[j],size))j--;
        const B=pages[j]?.layout;
        if(B && !B.refLines?.length && !B.unplaced?.length && Math.abs(B.width-A.width)<A.width*.05) {
          const next=row.slice(first.index+1,first.index+5).map(f=>f.block).find(v=>v?.rect && v.rect[1]>b.rect[3]-.1 &&
            Math.abs(v.rect[0]-b.rect[0])<1.75*b.size && v.lines.length>=2 && prose(v) && !v.rotation &&
            v.rect[1]-b.rect[3]<(quantity || displayLead ? 14 : 8)*b.size);
          if(next){
            const tail=fragments[j].filter(({block:a})=>a?.rect && a.lines?.length>=2 && !a.rotation &&
              !a.bold && !a.italic && Math.abs(a.size/b.size-1)<.045 && prose(a) &&
              a.rect[3]>B.height*.79 && a.rect[2]>B.width*.65 &&
              Math.abs(width(a.rect)/width(next.rect)-1)<.085 &&
              a.lines.at(-1).rect[2]>=a.rect[2]-2.3*a.size).at(-1);
            if(tail && unfinished(tail.text) && /[\p{L}–‐-]$/u.test(plain(tail.text)) &&
                (!quantity || /\b(?:of|at|from|between|to|over|within|around|in|range|interval)$/i.test(plain(tail.text))) &&
                (!displayLead || /\b(?:can|may|could|will|must|should|to)$/.test(plain(tail.text))) &&
                !fragments[j].some(({block:c})=>c?.rect && c.rect[1]>tail.block.rect[3] &&
                  c.rect[0]<tail.block.rect[2] && c.rect[2]>tail.block.rect[0] && heading(c))) {
              link(tail,first,"page",Array.from({length:i-j-1},(_,k)=>j+k+1));
            }
          }
        }
      }
      // Methods and captions frequently use a smaller body face. A run-in
      // numbered subsection is prose when a second sentence has begun.
      for(let k=1;k<row.length;k++){
        const left=row[k-1],right=row[k],a=left.block,c=right.block;
        if(a?.rect && c?.lines?.length===1 && c.lines[0].displayLead && !a.rotation && !c.rotation &&
           a.lines.length>=2 && prose(a) && a.rect[3]>.72*A.height && a.rect[2]<.55*A.width &&
           c.rect[0]>Math.max(a.rect[2],.45*A.width) && c.rect[1]<a.rect[3]-a.size &&
           a.lines.at(-1).rect[2]>=a.rect[2]-2*a.size && Math.abs(a.size-c.size)<a.size*.1 &&
           /\b(?:can|may|could|will|must|should|to)$/.test(plain(a.text))){
          link(left,right,"column");
          continue;
        }
        if(leadsOnly || !a?.rect || !c?.rect || a.rotation || c.rotation || a.lines.length<2 || c.lines.length<2 ||
            !sectionHeading(plain(a.text)) || a.rect[3]<A.height*.72 || c.rect[1]>A.height*.6 ||
            a.rect[2]>A.width*.55 || c.rect[0]<A.width*.45 || c.rect[0]<=a.rect[2] ||
            width(a.rect)<A.width*.25 || Math.abs(width(a.rect)/width(c.rect)-1)>.08 ||
            !/^\p{Ll}/u.test(plain(c.text)))continue;
        if(continuation(left,right,{left:a.rect[0],right:a.rect[2]},{left:c.rect[0],right:c.rect[2]}))
          link(left,right,"column");
      }
    }
  }

  // Establish repeated running titles using the whole document. A line
  // in the body, including the actual title, must never be taken out just
  // because its text also appears in a header.
  function keepRunningTitles(pages) {
    if(pages.length<3)return;
    const runs=new Map(),skip=new Map(),alternating=new Map();
    const mark=(page,i)=>{
      if(!skip.has(page))skip.set(page,new Set());
      skip.get(page).add(i);
    };
    for(const [p,page] of pages.entries()){
      const {blocks,height}=page.layout || {};
      if(!blocks?.length || !(height>0))continue;
      for(const [i,b] of blocks.entries()){
        if(!b.rect || b.rotation || b.lines?.length!==1 || b.lines[0].ocr ||
            b.wrapContinuation || blocks[i+1]?.wrapContinuation || b.size>12.5 ||
           !(b.size>0) || page.texts[i]!==b.text)continue;
        const line=b.lines[0];
        if(line.tableCell || line.equation || line.identifier)continue;
        const [,top,,bottom]=b.rect;
        if(bottom>height*.111 && top<height*.945)continue;
        const s=plain(b.text).normalize("NFKC").replace(/^\d{1,5}\s+|\s+\d{1,5}$/gu,"").trim();
        const shortTitle=b.bold && bottom<height*.065 && /^[A-Z]{2,6} [A-Z][a-z]{2,}$/.test(s);
        if(s.length<12 && !shortTitle || s.length>148 || !/\p{L}{3}/u.test(s) || caption(s))continue;
        // On a short paper the title and author may each occur only twice,
        // on alternate leaves. Require the same position and a clear margin.
        if(p>0 && bottom<=height*.111 && (b.size<=10.2 || b.bold && bottom<height*.06) &&
            s.length>=14 && !/[!?;:。！？]$/.test(s) && (!/\.$/.test(s) || /et al\.$/i.test(s)) &&
            !blocks.some(c=>c!==b && c.rect && !c.rotation && c.rect[3]<top-1 && !c.identifier)) {
          const key=[s,Math.round(top),Math.round(b.rect[0]),Math.round(b.size*5)].join("\u0000");
          const last=alternating.get(key);
          if(last && last.p===p-2){mark(last.page,last.i);mark(page,i);}
          alternating.set(key,{p,page,i});
        }
        if(bottom>height*.069 && top<height*.945 || b.size>10.2 && !b.bold)continue;
        const key=[s,Math.round(100*top/height),Math.round(b.size*2)].join("\u0000");
        if(!runs.has(key))runs.set(key,new Map());
        runs.get(key).set(page,i);
      }
    }
    for(const group of runs.values())if(group.size>=3){
      for(const [page,i] of group)mark(page,i);
    }
    for(const [page,indices] of skip){
      const {layout}=page;
      for(const i of indices)layout.blocks[i].lines[0].identifier=true;
      // Keep the unplaced tail and original block/text indices in sync.
      layout.blocks=layout.blocks.filter((_,i)=>!indices.has(i));
      page.texts=page.texts.filter((_,i)=>!indices.has(i));
    }
  }

  // A column can pause for an entire figure and resume below its caption.
  // Keep the English sentence together, but never include the intervening
  // caption, diagram or a section heading in the text sent to the service.
  function aroundFigure(row,layout,link) {
    if (!layout || row.length<3) return;
    const art=[...(layout.aiArtwork||[]),...(layout.equationRegions||[])
      .filter(r=>r.rect && /^(?:figure|chart|table|image|picture)$/.test(r.role)).map(r=>r.rect)];
    if (!art.length) return;
    const body=row.filter(({block:b})=>b?.lines?.length>=2 && !b.rotation && !b.bold &&
      !b.italic && width(b.rect)>layout.width*.25 && prose(b));
    for (const left of body) {
      const a=left.block, em=a.size;
      if (!unfinished(left.text) || a.lines.at(-1).rect[2]<a.rect[2]-em*1.6) continue;
      const inside=b=>b && !b.rotation && b.rect[1]>=a.rect[3] &&
        Math.min(b.rect[2],a.rect[2])-Math.max(b.rect[0],a.rect[0])>em;
      const right=body.filter(({block:b})=>inside(b) && Math.abs(b.rect[0]-a.rect[0])<em &&
        Math.abs(b.rect[2]-a.rect[2])<em).sort((l,r)=>l.block.rect[1]-r.block.rect[1])[0];
      const b=right?.block;
      if (!b || b.rect[1]-a.rect[3]<em*5 || b.rect[1]-a.rect[3]>layout.height*.68 ||
          Math.abs(b.size-em)>em*.08 || Math.abs(b.lines[0].rect[0]-a.rect[0])>em*.5 ||
          !(/^(?:[a-z]{2,}\b|[α-ω][′″]|[0-9]+[spdf]\d|\([a-z]{2,} )/u.test(plain(right.text)) ||
            /\b(?:of|with|the|and|for)$/.test(plain(left.text)) &&
              /^(?:[A-Z][a-z]?\d*){2,6}\s+[a-z]{2}/.test(plain(right.text)) ||
            scientificStart(plain(left.text),plain(right.text)) || /^[A-Z]{2,5}\s+[a-z]{3}/.test(plain(right.text)))) continue;
      const gap=row.filter(({block:c})=>inside(c) && c.rect[1]<b.rect[1]-.5);
      if (!gap.some(f=>blockCaption(f.block)) || gap.some(f=>!blockCaption(f.block) &&
          (heading(f.block) || prose(f.block) || f.block.lines.some(l=>l.equation)))) continue;
      if (!art.some(r=>r[1]>=a.rect[3]-em && r[3]<=b.rect[1]+em &&
          Math.min(r[2],a.rect[2])-Math.max(r[0],a.rect[0])>width(a.rect)*.56 &&
          r[3]-r[1]>(b.rect[1]-a.rect[3])*.46)) continue;
      link(left,right,"wrap");
    }
  }

  // A wide front-matter box or a short methods column may not establish
  // two lanes. Only follow adjacent reading-order boxes when their own
  // margins agree and the printed line really runs to the outer edge.

  function adjacentColumns(row,layout,link) {
    if(!layout || layout.unplaced?.length)return;
    const w=layout.width;
    for(const [i,left] of row.entries()){
      const a=left.block;
      if(!a?.lines?.length || a.bold || a.italic || a.rotation || a.keywordRow ||
          a.rect[0]>.42*w || a.rect[2]>.66*w || width(a.rect)<w*.24 || !prose(a) ||
          !unfinished(left.text) || a.size<5 || a.lines.some(l=>l.tableCell || l.equation))continue;
      const right=row.slice(i+1,i+3).find(f=>!blockCaption(f.block));
      const b=right?.block,em=a.size;
      // A sentence can finish on just one short line above the next
      // paragraph of the right lane. A verified split word ties the lines.
      if(b?.lines?.length===1 && !b.rotation && !b.bold && !b.italic && !b.lines[0].tableCell &&
          !b.lines[0].equation && !sectionHeading(plain(b.text)) && !b.identifier && Math.abs(em/b.size-1)<.05 &&
          a.lines.at(-1).dehyphenate && /[a-z]{3}[-‐‑]$/u.test(plain(a.text)) &&
          a.lines.at(-1).rect[2]>a.rect[2]-em && a.rect[3]>layout.height*.75 &&
          b.rect[0]>w*.44 && b.rect[0]>a.rect[2] && b.rect[0]-a.rect[2]<w*.09 &&
          b.rect[1]<a.rect[1]+em && /^[a-z]{2,}[- a-z]+[.?!]$/.test(plain(b.text))) {
        const body=row[i+2]?.block;
        if (right===row[i+1] && body?.lines?.length>=2 && prose(body) &&
            Math.abs(body.rect[0]-b.rect[0])<em*.5 && body.rect[1]>=b.rect[3]-em*.2 &&
            body.rect[1]<b.rect[3]+em && Math.abs(width(body.rect)-width(a.rect))<em*1.5) {
          link(left,right,"column");
          continue;
        }
      }
      // The last sentence before a new section may occupy just one
      // line of the other column. A complete margin-to-margin fragment
      // and an unfinished connective corroborate the reading order.
      const finalLine=b?.lines?.length===1 && right===row[i+1] && a.lines.length>=3 &&
        a.rect[3]>layout.height*.79 && b.rect[1]<layout.height*.22 &&
        !b.identifier && !b.lines[0].identifier && !b.keywordRow &&
        a.lines.at(-1).rect[2]>a.rect[2]-em && Math.abs(em/b.size-1)<.04 &&
        /\b(?:and|of|to|from|in|with|for|by|the|an?)$/i.test(plain(a.text)) &&
        /[.?!)\]]\s*$/.test(plain(b.text)) && words(plain(b.text))>=5;
      if(!b?.lines?.length || b.lines.length<2 && !finalLine || b.rotation || b.rect[0]<w*.44 ||
          b.rect[0]<a.rect[2] || b.rect[0]-a.rect[2]>w*.09 || b.rect[1]>a.rect[1]+em*1.5 ||
          Math.abs(width(b.rect)/width(a.rect)-1)>.08 ||
          b.lines.some(l=>l.tableCell || l.equation) || Math.abs(b.lines[0].rect[0]-b.rect[0])>em*.6 ||
          !continuation(left,right,{left:a.rect[0],right:a.rect[2]},{left:b.rect[0],right:b.rect[2]}))continue;
      const spans=(c,d)=>Math.min(c.rect[2],d.rect[2])-Math.max(c.rect[0],d.rect[0])>em;
      if(layout.refLines?.some(c=>c?.rect && (spans(c,a) || spans(c,b) && c.rect[1]<b.rect[3])))continue;
      const shortAbstract=a.rect[1]<layout.height*.36 && Math.abs(a.rect[1]-b.rect[1])<em &&
        width(a.rect)<w*.31 && width(b.rect)<w*.31;
      if(row.some(({block:c})=>c && c!==a && c!==b && !c.rotation && !blockCaption(c) &&
         (heading(c) || prose(c)) && (
           c.rect[1]>a.rect[3] && spans(c,a) && c.rect[0]<a.rect[0]+em*2.5 &&
             !(shortAbstract && (c.rect[1]>b.rect[3] || /^keywords?\s*:/i.test(plain(c.text)))) ||
           c.rect[3]<=b.rect[1] && spans(c,b) && c.rect[0]>=b.rect[0]-em && c.rect[0]<b.rect[0]+em*3)))continue;
      link(left,right,"column");
    }
  }

  // A line-ending dot in "Eq." or "et al." can cause both the PDF reader
  // and a layout model to start a new paragraph within the same sentence.
  function adjacentReferences(row,link) {
    for(let i=1;i<row.length;i++){
      const left=row[i-1], right=row[i], a=left.block, b=right.block;
      if(!a?.lines?.length || !b?.lines?.length || a.rotation || b.rotation || a.bold || b.bold ||
          a.italic!==b.italic || a.keywordRow || b.keywordRow || a.size<5 ||
          Math.abs(a.size/b.size-1)>.05)continue;
      const end=plain(left.text), start=plain(right.text);
      const numbered=/\b(?:Eq|Fig|Ref)s?\.$/i.test(end) &&
        /^(?:\(\d{1,3}[a-z]?\)|\[\d{1,3}\])(?:[,;:]|\s|$)/i.test(start);
      const cited=/\bet al\.$/i.test(end) && /^(?:have|had|has|found|reported|observed|proposed|showed|demonstrated|investigated)\b/i.test(start);
      if(!(numbered || cited) || !prose(a) || !prose(b) || heading(b))continue;
      const l=a.lines.at(-1), r=b.lines[0], gap=r.rect[1]-l.rect[3];
      if(l.tableCell || r.tableCell || l.equation || r.equation || gap<-.3*a.size || gap>a.size*.84 ||
          Math.abs(a.rect[0]-r.rect[0])>a.size*.75 || a.rect[2]-l.rect[2]>a.size*2.3)continue;
      link(left,right,"wrap");
    }
  }

  // Credits can follow references in a smaller font. A final dot in a list of
  // initials is part of a name, but it is unsafe to relax the general stop
  // rule for abbreviations or bibliography entries. Only follow an explicit
  // contribution heading and adjacent credit text at matching column edges.
  function creditEdges(fragments,pages,link) {
    const title=/^(?:credit\s+)?author(?:ship|s?[’']?)\s+contributions?(?:\s+statement)?[.:]?$/i;
    const initials=/(?:^|[\s,;])\p{Lu}\.(?:[ \t]*-?\p{Lu}\.){1,4},?$/u;
    const rest=/^(?:and|&)\s+\p{Lu}\.(?:[ \t]*-?\p{Lu}\.){1,4}\s+[a-z]{3,}\b/u;
    const eligible=b=>b?.lines?.length && b.size>=5 && b.rect && !b.rotation && !b.bold &&
      !b.identifier && !b.keywordRow && !b.tableCell && !blockCaption(b) &&
      !b.lines.some(l=>l.equation || l.tableCell || l.identifier);
    for(const [i,row] of fragments.entries()){
      const A=pages[i].layout;
      if(!A || A.unplaced?.length)continue;
      for(let j=1;j<row.length;j++){
        const left=row[j], same=j+1<row.length, right=same?row[j+1]:fragments[i+1]?.[0];
        if(!right || !/^\s*(?:and|&)\s+/.test(right.text) ||
           !initials.test(plain(left.text)) || !rest.test(plain(right.text)))continue;
        const a=left.block,b=right.block,B=pages[right.number].layout;
        if(!B || B.unplaced?.length || !eligible(a) || !eligible(b) || a.italic!==b.italic ||
            Math.abs(A.width-B.width)>.04*A.width || Math.abs(a.size/b.size-1)>.05 ||
            width(a.rect)<.27*A.width || Math.abs(width(a.rect)/width(b.rect)-1)>.09)continue;
        const h=row[j-1].block, em=a.size;
        if(!h?.rect || h.rotation || !title.test(plain(h.text)) ||
           Math.abs(h.rect[0]-a.rect[0])>em*2 || Math.abs(a.rect[1]-h.rect[3])>em*2 ||
           a.rect[2]-a.lines.at(-1).rect[2]>em*2.5 ||
           Math.abs(b.lines[0].rect[0]-b.rect[0])>em*.8)continue;
        if(same ? a.rect[2]>b.rect[0] || b.rect[0]-a.rect[2]>.1*A.width || b.rect[1]>a.rect[1]+em
                : a.rect[3]<.78*A.height || a.rect[2]<.64*A.width ||
                  b.rect[1]>.18*B.height || b.rect[0]>.30*B.width)continue;
        const inReferences=(layout,box)=>layout.refLines?.some(l=>l.rect &&
          Math.min(l.rect[2],box[2])-Math.max(l.rect[0],box[0])>em &&
          Math.min(l.rect[3],box[3])-Math.max(l.rect[1],box[1])>em*.35);
        if(!inReferences(A,a.rect) && !inReferences(B,b.rect))link(left,right,same?"column":"page");
      }
    }
  }

  // A bare citation ending the preceding sentence can be the only text
  // on a line. It is too short for the language detector. Give it its own
  // physical box, never a rectangle spanning two columns or two pages.
  function citationTails(pages) {
    const label=/^\[\s*\d{1,4}(?:\s*[,;–−-]\s*\d{1,4})*\s*\]\s*\.$/;
    const protectedLine=l=>!l?.rect || l.rotation || l.identifier || l.ocr || l.tableCell ||
      l.mathExtOnly || l.equation || l.bold || l.italic ||
      /formula|table|footnote|footer|header|image|caption/i.test(l.ai?.role||"");
    const isFloatBlock=(g,layout,baseSize)=>blockCaption(g) ||
      (g.lines?.length<=3 && g.size<baseSize*.94 && layout.blocks.some(c=>blockCaption(c) &&
        Math.abs(c.rect[0]-g.rect[0])<baseSize*2 && g.rect[1]>=c.rect[3]-2 && g.rect[1]-c.rect[3]<baseSize*1.8));
    const captionLinesOf=(layout,baseSize)=>{
      const set=new Set();
      for(const g of layout?.blocks||[])if(isFloatBlock(g,layout,baseSize))for(const l of g.lines||[])set.add(l);
      return set;
    };
    const isFloatLine=(l,set)=>!l || l.identifier || l.tableCell || l.ruledCell || set.has(l);
    const anchors=new Set();
    for(const [p,page]of pages.entries()){
      const layout=page.layout;
      if(!layout?.lines?.length || !layout.blocks?.length || page.texts.length!==layout.blocks.length)continue;
      const {lines,blocks,width:w,height:h}=layout;
      let owners,curCaptions;
      for(const [i,line]of lines.entries()){
        if(!label.test(line.text) || protectedLine(line))continue;
        const size=line.size, [x,y,r,b]=line.rect;
        if(!(size>4 && size<22 && y>.035*h && b<.95*h && b-y<1.65*size && r-x>size*1.4 && r-x<18*size))continue;
        if(!owners){
          owners=new Map();
          for(const [j,g]of blocks.entries())for(const l of g.lines||[])owners.set(l,j);
          for(const l of [...(layout.refLines||[]),...(layout.displayLines||[])])owners.set(l,-1);
          for(const band of layout.displayBands||[])for(const l of band.lines||[])owners.set(l,-1);
          curCaptions=captionLinesOf(layout,size);
        }
        if(owners.has(line))continue;
        const near=g=>g && !g.rotation && !g.bold && !g.italic && Math.abs(g.size/size-1)<.07 &&
          !g.keywordRow && !g.citationTail && g.lines?.length>1 && prose(g);
        const prev=lines[i-1];
        let from=p, index=owners.get(prev);
        const adjacent=blocks[index] && !blockCaption(blocks[index]) ? blocks[index] : undefined;
        if(!adjacent)index=undefined;
        const next=blocks[owners.get(lines[i+1])] ||
          blocks.find(g=>near(g) && Math.abs(g.rect[0]-x)<size && g.rect[1]>=b-.35*size && g.rect[1]<b+1.5*size);
        const top=near(next) && Math.abs(next.rect[0]-x)<size &&
          next.rect[1]>=b-.35*size && next.rect[1]<b+1.5*size &&
          (y<.21*h || y<.74*h &&
            !blocks.some(g=>g!==next && !isFloatBlock(g,layout,size) && g.rect[3]<=y+1 &&
              g.rect[2]>x-size && g.rect[0]<next.rect[2]) &&
            !lines.some(l=>l!==line && l.rect && l.rect[1]>.055*h && l.rect[3]<=y+1 &&
              !isFloatLine(l,curCaptions) && l.rect[2]>x-size && l.rect[0]<next.rect[2]));
        if(!adjacent && top && x<.24*w && p && pages[p-1].layout?.blocks &&
           !lines.slice(0,i).some(l=>l.rect?.[1]>.055*h && l.rect[3]<=y+1 &&
             !isFloatLine(l,curCaptions) && l.rect[2]>x-size && l.rect[0]<next.rect[2])){
          const prior=pages[p-1].layout;
          if(Math.abs(prior.width/w-1)>.04 || Math.abs(prior.height/h-1)>.04)continue;
          const priorCaptions=captionLinesOf(prior,size);
          const ends=prior.blocks.map((g,j)=>[g,j])
            .filter(([g])=>near(g) && g.rect[2]>.7*prior.width && Math.abs(width(g.rect)/width(next.rect)-1)<.1)
            .sort((a,b)=>b[0].rect[3]-a[0].rect[3]);
          if(!ends.length)continue;
          const [edge,j]=ends[0];
          const hasBelow=(prior.lines||[]).some(l=>l.rect && l.rect[1]>edge.rect[3] && l.rect[3]<.954*prior.height &&
            !isFloatLine(l,priorCaptions) && l.rect[2]>edge.rect[0] && l.rect[0]<edge.rect[2]);
          if(!(edge.rect[3]>.78*prior.height && !hasBelow || edge.rect[3]>.50*prior.height && !hasBelow))continue;
          from=p-1;index=j;
        }
        const host=pages[from].layout.blocks[index],last=host?.lines?.at(-1);
        if(!near(host) || protectedLine(last) || anchors.has(host) ||
           !/[a-z]{3,}[)"]?$/i.test(plain(last.text)) || host.rect[2]-last.rect[2]>size*2.8 ||
           width(last.rect)<size*10 || from===p && last!==prev)continue;
        const local=from===p && Math.abs(x-host.rect[0])<size &&
          y>last.rect[3]-.26*size && y<last.rect[3]+size;
        const column=from===p && top && last.rect[3]>.78*h && x>host.rect[2] &&
          x-host.rect[2]<size*7 && Math.abs(width(host.rect)/width(next.rect)-1)<.10;
        if(from===p && !local && !column)continue;
        if(blocks.some(g=>g.rect && Math.min(g.rect[2],r)-Math.max(g.rect[0],x)>1 &&
          Math.min(g.rect[3],b)-Math.max(g.rect[1],y)>.32*size))continue;
        const citationTail={from,index,kind:local?"wrap":column?"column":"page"};
        const j=blocks.push({text:line.text,rect:line.rect.slice(),box:line.rect.slice(),size,
          lines:[line],leading:1.12,bold:false,italic:false,citationTail})-1;
        page.texts.push(line.text);
        owners.set(line,j);
        anchors.add(host);
      }
    }
  }

  // A broken formula can look like a real interface, and a phase label
  // like a split word. Use a spelling only when it occurs on two intact
  // source lines and the competing form never occurs on an intact line.
  function confirmWrappedTerms(groups) {
    const atom=String.raw`[A-Z][a-z]?<sub>\d{1,3}(?:\.\d{1,3})?</sub>`;
    const word=new RegExp(String.raw`(?:^|[\s(,;:])((?:${atom}){1,12}(?:[-‐‑−–](?:${atom}){1,12})?|[A-Z]{1,3}\d{1,3}[-‐‑−–]?[a-z]{3,24})(?=$|[\s),.;:@])`,"gu");
    const key=s=>s.replace(/[‐‑−–]/u,"-");
    const printed=new Map(),candidates=[];
    for(const group of groups){
      let prev;
      for(const part of group.parts){
        const b=part.block;
        if(!b?.lines?.length){prev=undefined;continue;}
        const narrative=!(b.identifier || b.keywordRow || b.panelLabel || b.tableCell || b.rotation ||
          /^\s*(?:key\s*words?|index terms?|nomenclature|symbols?)\b/iu.test(part.text));
        for(const line of b.lines){
          const s=line?.text||"";
          const body=narrative && !line?.tableCell && !line?.identifier && !line?.equation;
          if(/<sub>|[A-Z]\d/u.test(s))for(const [,v] of s.matchAll(word)){
            const k=key(v);
            if(!printed.has(k))printed.set(k,new Set());
            if(body && /\b[a-z]{2,}\s+[a-z]{2,}\b/iu.test(s))printed.get(k).add(line);
          }
          if(body && prev?.dehyphenate && !prev.wrapAtom && /(?:<\/sub>|\d)[-‐‑]$/u.test(prev.text)){
            for(const m of (prev.text+s).matchAll(word)){
              const end=m.index+m[0].length;
              if(end<=prev.text.length || end-m[1].length>=prev.text.length)continue;
              const hyphen=m[1],solid=hyphen.replace(/[-‐‑]/u,"");
              if(solid!==hyphen)candidates.push({group,hyphen,solid});
            }
          }
          prev=body ? line : undefined;
        }
      }
    }
    for(const {group,hyphen,solid} of candidates){
      const [from,to]=solid.includes("<sub>") ? [hyphen,solid] : [solid,hyphen];
      if(printed.has(key(from)) || !(printed.get(key(to))?.size>=2))continue;
      const hits=Array.from(group.text.matchAll(word)).filter(m=>m[1]===from);
      if(hits.length!==1)continue;
      const end=hits[0].index+hits[0][0].length;
      group.text=group.text.slice(0,end-from.length)+to+group.text.slice(end);
    }
  }

  function plan(pages) {
    for (const {layout} of pages) for (const b of layout?.blocks || []) {
      if (b && floatingCaption(b,layout))b.flowCaption=true;
      else if (b?.flowCaption)delete b.flowCaption;
      if(b?.flowDefinition)delete b.flowDefinition;
    }
    citationTails(pages);
    const fragments = pages.map((page, number) => page.texts.map((text, index) => ({
      number, index, text, block: page.layout?.blocks[index]
    })));
    FulltextParagraphs.localize(fragments,pages);
    const size = bodySize(pages);
    const lanes = pages.map((page, i) => columns(page, fragments[i], size));
    let references = false;
    for (const page of lanes) for (const lane of page) {
      lane.entries = lane.entries.filter(fragment => {
        if (referenceHeading(plain(fragment.text))) references = true;
        return !references || referenceHeading(plain(fragment.text));
      });
    }
    const graph=FulltextParagraphs.graph(fragments,b=>!b?"unplaced":blockCaption(b)?"caption":
      heading(b)?"heading":"body");
    const propose=graph.propose;
    for (const page of fragments) {
      for (const [i, fragment] of page.entries()) {
        if (!i || !fragment.block?.wrapContinuation) continue;
        const prior = page[i - 1];
        propose("wrap")(prior,fragment,"wrap");
      }
    }
    for(const row of fragments)for(const f of row){
      // A numbered display can be the first item in the next column.
      // Keep the translation request intact and remember which definition
      // actually starts below it, even across a page turn.
      const variable=f.text.match(/^\s*where\s+([a-zA-ZΑ-Ωα-ω](?:<sub>[a-zA-Z0-9]{1,5}<\/sub>)?)\s/iu)?.[1];
      if(variable && f.block?.rect){
        const {rect,size}=f.block,layout=pages[f.number].layout;
        const above=r=>r && r[0]<rect[2] && r[2]>rect[0] && r[3]<=rect[1] && rect[1]-r[3]<=2.5*size;
        if(layout?.equations?.some(e=>above(e.numberRect)) || layout?.lines?.some(l=>l.equation && above(l.rect)))
          f.definition=plain(variable);
      }
      const tail=f.block?.citationTail;
      if(tail)propose("citation")(fragments[tail.from][tail.index],f,tail.kind);
    }
    // Resolve a short clause introducing a display before a generic
    // column heuristic can skip straight to the paragraph below it.
    if(fragments.some(row=>row.some(f=>f.block?.lines?.[0]?.displayLead)))
      shortEdges(fragments,pages,size,propose("display"),true);
    if (fragments.length) frontColumn(fragments[0],size,pages[0].layout,propose("front"));
    for (const [i,row] of fragments.entries()) aroundFigure(row,pages[i].layout,propose("figure"));
    detectedEdges(fragments,pages,propose("detector"));
    function connect(a, b, kind, skippedPages = [],source="lane") {
      const left = a?.entries.at(-1);
      let right = b?.entries[0];
      // A title spanning both columns is only read once. It still
      // prevents a page join from above. Below the title the two columns
      // can continue one sentence on the very same page.
      if (kind==="column" && a && b && right && heading(right.block) &&
          right===a.entries[0] && right.block.rect[3]<=Math.min(a.top,b.top) &&
          right.block.rect[0]<=a.left+size*2 && right.block.rect[2]>=b.left+size*3 &&
          Math.abs(a.top-b.top)<size*2 && a.entries.length>1) right=b.entries[1];
      if (left && right && continuation(left, right, a, b)) {
        const middle=kind==="page" && skippedReference(left,right,fragments[right.number],pages[right.number].layout,a,b);
        if(middle){
          propose("reference")(left,middle,"page");
          propose("reference")(middle,right,"column");
          return;
        }
        propose(source)(left,right,kind,skippedPages,false);
      }
    }
    let priorPage;
    for (let i = 0; i < lanes.length; i++) {
      for (let j = 1; j < lanes[i].length; j++) connect(lanes[i][j - 1], lanes[i][j], "column");
      if (lanes[i].length) {
        if (priorPage !== undefined) connect(lanes[priorPage].at(-1), lanes[i][0], "page",
          Array.from({ length: i - priorPage - 1 }, (_, n) => priorPage + n + 1));
        priorPage = i;
      } else if (!figureOnly(pages[i], size)) priorPage = undefined;
      if (i && size) {
        const a = smallColumnEdge(pages[i-1], fragments[i-1], size, true);
        const b = a && smallColumnEdge(pages[i], fragments[i], size, false);
        if (b && Math.abs((a.right - a.left) / (b.right - b.left) - 1) < .08) connect(a, b, "page",[],"small");
      }
    }
    for(const [i,row] of fragments.entries())adjacentColumns(row,pages[i].layout,propose("columns"));
    pageEdges(fragments,pages,propose("pages"));
    shortEdges(fragments,pages,size,propose("short"));
    for(const row of fragments)adjacentReferences(row,propose("abbreviation"));
    creditEdges(fragments,pages,propose("credit"));
    const flow=graph.resolve(join);
    confirmWrappedTerms(flow.groups);
    return flow;
  }

  // A column/page break is a physical constraint, not a target-language
  // boundary. Try whole sentences in either neighbouring box first. An
  // empty fragment is intentional: its old English still has to be erased.
  function wholeSentences(group,result,chars,styles,math,fits,offsets,boundaries,typesetter) {
    const parts=group.parts, stops=[0];
    if(!fits || parts.some(p=>!p.block) || parts.length>32) return;
    const text=chars.join("");
    const count=parts.length;
    if(!/\p{Script=Han}/u.test(text) && !typesetter?.measureParagraph)return;
    const weights=parts.map(p=>Math.max(1,FulltextText.length(p.text)));
    const total=weights.reduce((s,n)=>s+n,0);
    const expected=[0];
    for(const w of weights)expected.push(expected.at(-1)+w*chars.length/total);
    const ends=/[。！？!?]+[”」』）】]*(?:\s*\[\d[\d,\s–-]*\])*\s*|\.(?=\s+[A-Z])\s+/gu;
    for(const m of text.matchAll(ends)) {
      let i=offsets.get(m.index+m[0].length);
      if(!(i<chars.length)) continue;
      if(/等人。$/u.test(text.slice(Math.max(0,m.index-2),m.index+1)))continue;
      // Punctuation and a superscript citation can share a protected
      // span. Judge the cut after the whole citation, never inside it.
      while(i<chars.length && styles[i]==="sup") i++;
      if(i>=chars.length || styles[i] || math.has(i))continue;
      stops.push(i);
      if(stops.length>160)return;
    }
    stops.push(chars.length);
    // Do not send "where x ..." above its equation or move the
    // introduction below. Match the original variable, not just a comma.
    const pins=new Map();
    let last=0;
    for(let i=1;i<count;i++){
      const name=parts[i].definition;
      if(!name || parts.some((p,j)=>j!==i && p.definition===name))continue;
      const cues=Array.from(text.matchAll(/(?:其中|式中)[ \t]*[，,：:]?[ \t]*/gu)).filter(m=>{
        const at=m.index+m[0].length,end=at+name.length;
        // "式中" inside a noun is not an introduction. Require a new
        // clause or a reference after the previous equation lead.
        const prev=text.slice(Math.max(0,m.index-40),m.index).trimEnd();
        if(!/[，。；：！？,;:.!?\]】]$/u.test(prev) && styles[offsets.get(m.index)-1]!=="sup" &&
           !/[：:]\s*\d{1,4}(?:[,，–—−-]\d{1,4})*$/u.test(prev))return false;
        return text.startsWith(name,at) && !styles[offsets.get(end)] &&
          !/^[A-Za-zΑ-Ωα-ω\p{N}\p{M}_′″‴⁗’']/u.test(text.slice(end,end+2));
      });
      const cut=cues.length===1 && offsets.get(cues[0].index);
      if(!cut || styles[cut] || math.has(cut))continue;
      if(cut<=last){pins.clear();break;}
      pins.set(i,cut);last=cut;
    }
    if(typesetter?.measureParagraph && !pins.size){
      const planned=FulltextParagraphs.continuous(group,result,{offsets,stops,pins,blocked:math},boundaries,fits,typesetter);
      if(planned)return planned;
    }
    if(parts.length>16 || !/\p{Script=Han}/u.test(text))return;
    const tried=new Map();
    let probes=0;
    function attempt(k,start) {
      const key=k+":"+start;
      if(tried.has(key))return tried.get(key);
      // An impossible definition placement must leave budget for the
      // ordinary whole-sentence search before trying partial sentences.
      const limit=pins.size ? 2*count : 61;
      if(probes>=limit)return;
      const wanted=expected[k+1];
      const ends=pins.has(k+1) ? [pins.get(k+1)] : k===count-1 ? [chars.length] : stops.filter(i=>i>=start)
        .sort((a,b)=>Math.abs(a-wanted)-Math.abs(b-wanted));
      for(const end of ends) {
        if(probes>=limit)break;
        if(end<start)continue;
        const piece=FulltextText.slice(result,start,end);
        if(end>start) {
          probes++;
          if(!fits(parts[k].block,piece))continue;
        }
        const tail=k===count-1?[]:attempt(k+1,end);
        if(tail)return [piece,...tail];
      }
      tried.set(key,null);
    }
    let answer=attempt(0,0);
    if(!answer && pins.size){pins.clear();tried.clear();answer=attempt(0,0);}
    // A passable fit can hide a noticeably smaller font in one box.
    // Test a single neighbouring whole-sentence boundary. Keep both
    // boxes occupied and reject a smaller size in the receiving box.
    if(answer && count>1 && probes<=58){
      let cut=0;
      for(let i=1;i<count;i++){
        const a=parts[i-1].block,b=parts[i].block;
        const left=answer[i-1],right=answer[i],start=cut;
        cut+=FulltextText.length(left);
        if(!left || !right || pins.has(i) || [a,b].some(v=>v.rotation || v.beforeEquation || v.leadStyle || v.bold) ||
           !a.size || !b.size || Math.abs(a.size/b.size-1)>.05)continue;
        const x=fits(a,left),y=fits(b,right);
        if(typeof x!=="number" || typeof y!=="number" || Math.min(x,y)>=.90 || Math.max(x,y)<.96)continue;
        const stop=stops.indexOf(cut),next=stops[stop+(x<y?-1:1)],end=cut+FulltextText.length(right);
        if(stop<1 || !(next>start && next<end))continue;
        const moved=FulltextText.slice(result,Math.min(cut,next),Math.max(cut,next));
        if(/(?:https?:|doi:|\[|<sup>\s*\d|[图圖表式]\s*[（(]?[Ss]?\d|\b(?:fig(?:ure)?s?|tables?|eq(?:uation)?s?|schemes?|refs?)\b|(?:19|20)\d\d[a-z]?\s*[)）])/iu.test(moved))continue;
        const u=FulltextText.slice(result,start,next),v=FulltextText.slice(result,next,end);
        if(fits(a,u)>=Math.max(.96,x-.005) && fits(b,v)>=Math.max(.96,y-.005))
          answer.splice(i-1,2,u,v);
        break;
      }
    }
    return answer;
  }

  // Some journals put a bare figure/table number on its own line.
  // Send one caption to the provider, then restore the number to the
  // printed label box if both parts fit. Never peel a "Figure 1 shows"
  // sentence, infer a number, or detach a caption across a page seam.
  function separateCaption(parts,result,fits){
    if(!fits || parts.length!==2)return;
    const [a,b]=parts;
    if(!a.block || !b.block?.wrapContinuation || a.number!==b.number ||
        a.block.lines?.length!==1 || a.block.rotation || b.block.rotation)return;
    const id=plain(a.text).match(/^(fig(?:ure)?\.?|table)\s*(S?\d{1,4}[a-z]?|[IVX]{1,5})[.:]?$/i);
    if(!id)return;
    const from=plain(b.text);
    if(!/[a-z]{3}/i.test(from) || /^(?:shows?|illustrates?|represents?|summarizes?|indicates?|depicts?|lists?|presents?)\b/i.test(from))return;
    const p=result.match(/^([ \t]*(?:图|圖|表|fig(?:ure)?\.?|table)[ \t]*)(S?\d{1,4}[a-z]?|[IVX]{1,5})(?!\d)([.:：．]?[ \t]*)(?=\S)/i);
    if(!p || p[2].toUpperCase()!==id[2].toUpperCase() ||
        /^(?:表|table)/i.test(p[1].trim())!==/^table$/i.test(id[1]))return;
    const tail=result.slice(p[0].length);
    if(!/\p{L}/u.test(tail) || /^[.．]\d/.test(tail))return;
    return fits(a.block,p[0]) && fits(b.block,tail) ? [p[0],tail] : undefined;
  }

  // A proportional cut can leave the *middle* of a three-box paragraph
  // too long. Revisit the previous cut when a later part fails. The budget
  // bounds expensive Gecko measurements even for very long reviews.
  function fitSeams(group,result,fits,initial,boundaries,weights,count) {
    if(!fits || group.parts.length>16 || group.parts.some(p=>!p.block))return initial;
    const parts=group.parts;
    const accepts=(i,t)=>!t || fits(parts[i].block,t);
    if(initial.every((t,i)=>accepts(i,t)))return initial;
    const stops=boundaries.slice().sort((a,b)=>a.index-b.index);
    const suffix=Array(weights.length+1).fill(0);
    for(let i=weights.length-1;i>=0;i--)suffix[i]=suffix[i+1]+Math.max(1,weights[i]);
    let remaining=Math.min(96,30+8*parts.length);
    const tested=new Map();
    function valid(i,a,b) {
      if(a===b)return true;
      const key=i+":"+a+":"+b;
      if(tested.has(key))return tested.get(key);
      if(!remaining)return false;
      remaining--;
      const ok=accepts(i,FulltextText.slice(result,a,b));
      tested.set(key,ok);
      return ok;
    }
    // First reserve enough room for the far end, using the actual width
    // and height of each box. A narrow intermediate fragment may need
    // to stay empty. Never infer that a shorter string fits without a
    // measurement: punctuation and mathematical groups can wrap differently.
    function pack(step) {
      const n=parts.length,last=stops.length-1,cuts=Array(n+1);
      cuts[0]=0;cuts[n]=last;
      for(let i=step<0?n-1:0; i>=0 && i<n; i+=step){
        const j=step<0?i:i+1;
        const base=cuts[j-step],end=step<0?0:last;
        const fitsTo=pos=>valid(i,stops[Math.min(base,pos)].index,stops[Math.max(base,pos)].index);
        if(j===0 || j===n)return fitsTo(end)?cuts:undefined;
        let lo=0,hi=Math.abs(end-base);
        while(lo<hi && remaining){
          const mid=Math.ceil((lo+hi)/2);
          if(fitsTo(base+step*mid))lo=mid;
          else hi=mid-1;
        }
        if(!remaining)return;
        cuts[j]=base+step*lo;
      }
    }
    const cuts=pack(-1)||pack(1);
    if(cuts){
      // A greedy pack can leave an unnecessary blank column. Move a cut
      // toward its source proportion only if *both* adjacent boxes fit.
      for(let i=1;i<parts.length && remaining;i++){
        const l=cuts[i-1],r=cuts[i+1];
        const target=count*(1-suffix[i]/suffix[0]);
        const cost=j=>Math.abs(stops[j].index-target)+stops[j].penalty+
          (j===l || j===r ? 8 : 0);
        const choices=[];
        for(let j=l+1;j<r;j++)if(cost(j)<cost(cuts[i]))choices.push(j);
        for(const j of choices.sort((a,b)=>cost(a)-cost(b)).slice(0,4)){
          if(valid(i-1,stops[l].index,stops[j].index) && valid(i,stops[j].index,stops[r].index)){
            cuts[i]=j;break;
          }
        }
      }
      return parts.map((_,i)=>FulltextText.slice(result,stops[cuts[i]].index,stops[cuts[i+1]].index));
    }
    // The fit function need not be monotonic. A bounded local search
    // can still rescue feasible punctuation or word boundaries.
    const tried=new Set();
    function arrange(i,start) {
      const key=i+":"+start;
      if(tried.has(key) || !remaining)return;
      tried.add(key);
      const last=i===parts.length-1;
      const target=start+(count-start)*Math.max(1,weights[i])/suffix[i];
      const cost=b=>Math.abs(b.index-target)+b.penalty;
      const options=last ? [{index:count}] :
        boundaries.filter(b=>b.index>start && b.index<count).sort((a,b)=>cost(a)-cost(b));
      for(const {index:end} of options) {
        if(!remaining)return;
        if(!valid(i,start,end))continue;
        const tail=last ? [] : arrange(i+1,end);
        if(tail)return [FulltextText.slice(result,start,end),...tail];
      }
    }
    return arrange(0,0) || initial;
  }

  // Target word order can differ from the source. Partition the single translated
  // paragraph by space/punctuation near the original proportions, never by tags,
  // Latin words or an individual subscript. Concatenation retains the full result.
  function distribute(group, result, fits, typesetter) {
    if (result === group.text) return group.parts.map(part => part.text);
    if (group.parts.length === 1) return [result];
    if(fits){
      const measure=fits,cache=new Map();
      fits=(block,text)=>{
        if(!cache.has(block))cache.set(block,new Map());
        const widths=cache.get(block);
        if(!widths.has(text))widths.set(text,measure(block,text));
        return widths.get(text);
      };
      if(measure.emergency===true)fits.emergency=true;
    }
    // The final box records the source erasure and link coordinates.
    // Do not break the translated sentence to fill that narrow box.
    if(group.parts.at(-1).block?.citationTail){
      const body={text:group.text,parts:group.parts.slice(0,-1)};
      return [...distribute(body,result,fits,typesetter),""];
    }
    const label=separateCaption(group.parts,result,fits);
    if(label){
      group.captionBoundary=label[0];
      return label;
    }
    const chars = [], styles = [];
    for (const run of FulltextText.runs(result)) for (const char of run.text) { chars.push(char); styles.push(run.kind); }
    const offsets = new Map();
    let offset = 0;
    for (const [i, char] of chars.entries()) { offsets.set(offset, i); offset += char.length; }
    offsets.set(offset, chars.length);
    const targetText = chars.join("");
    const wordEnds = new Set(Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(targetText),
      segment => offsets.get(segment.index + segment.segment.length)));
    const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
    const boundaries = [{ index: 0, penalty: 8 }, { index: chars.length, penalty: 8 }];
    const math=FulltextParagraphs.protect(result,targetText,offsets,FulltextText.protectedCuts(result,targetText));
    for (let i = 1; i < chars.length; i++) {
      if (math.has(i) || styles[i - 1] || styles[i]) continue;
      if (/\s/u.test(chars[i - 1]) && !/\s/u.test(chars[i])) boundaries.push({ index: i, penalty: 2 });
      else if (/[,;:，；：。！？!?]/u.test(chars[i - 1])) {
        const etAlStop = chars[i - 1] === "。" && i >= 3 && chars[i - 3] === "等" && chars[i - 2] === "人";
        boundaries.push({ index: i, penalty: etAlStop ? 12 : 0 });
      }
      else if (wordEnds.has(i) && (cjk.test(chars[i - 1]) || cjk.test(chars[i])) &&
        /\p{L}/u.test(chars[i - 1]) && /\p{L}/u.test(chars[i])) boundaries.push({ index: i, penalty: 5 });
    }
    const whole=wholeSentences(group,result,chars,styles,math,fits,offsets,boundaries,typesetter);
    if(whole)return whole;
    // A single long sentence can compare two labelled specimens. Preserve
    // the source conjunction before cutting through the second specimen.
    if(fits && group.parts.length===2 && group.parts.every(p=>p.block && !p.block.leadStyle && !p.block.rotation)){
      const [a,b]=group.parts,first=plain(a.text).match(/\s\(([a-z])\)\s+and$/u);
      if(first && !/\b(?:fig(?:ure)?s?|tables?)\.?\s*\d/iu.test(plain(group.text))){
        const labels=s=>Array.from(s.matchAll(/[（(]([a-z])[）)]/gu));
        const source=labels(plain(group.text)),seen=labels(targetText);
        if(source.length===2 && seen.length===2 && source.every((v,i)=>v[1]===seen[i][1]) &&
           source[0][1]===first[1] && source[1][1].charCodeAt(0)===first[1].charCodeAt(0)+1){
          const edge=seen[0].index+seen[0][0].length,cut=offsets.get(edge+1);
          if(/[和与與及]/u.test(targetText[edge]) && cut && !styles[cut] && !math.has(cut)){
            const l=FulltextText.slice(result,0,cut),r=FulltextText.slice(result,cut);
            if(fits(a.block,l)>=.96 && fits(b.block,r)>=.96)return [l,r];
          }
        }
      }
    }
    // If a long list cannot fit in one block, prefer a boundary between
    // complete funding items over the middle of a name or award number.
    if(fits && group.parts.length===2 && group.parts.every(p=>p.block) &&
       fundingJoin(plain(group.parts[0].text),plain(group.parts[1].text).replace(/^of\s+(?=[A-Z][a-z]{2,}\b)/u,""))){
      const wanted=chars.length*plain(group.parts[0].text).length/Math.max(1,plain(group.text).length);
      const cuts=Array.from(targetText.matchAll(/[）)]\s*[、，,；;]\s*/gu),m=>offsets.get(m.index+m[0].length))
        .filter(i=>i>0 && i<chars.length && !styles[i] && !math.has(i))
        .sort((a,b)=>Math.abs(a-wanted)-Math.abs(b-wanted));
      for(const cut of cuts.slice(0,8)){
        const pair=[FulltextText.slice(result,0,cut),FulltextText.slice(result,cut)];
        if(pair.every((s,i)=>fits(group.parts[i].block,s)))return pair;
      }
    }
    const weights = group.parts.map(part => FulltextText.length(part.text));
    const total = weights.reduce((a, b) => a + b, 0);
    const parts = [];
    let start = 0, weight = 0;
    for (let i = 0; i < weights.length - 1; i++) {
      weight += weights[i];
      const wanted = chars.length * weight / Math.max(1,total);
      const candidates = boundaries.filter(b => b.index >= start);
      let selected = candidates.reduce((best, b) =>
        Math.abs(b.index - wanted) + b.penalty < Math.abs(best.index - wanted) + best.penalty ? b : best);
      const next = group.parts[i + 1];
      if (fits && next.block && i + 2 === weights.length) {
        const sentences = [...new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(targetText)];
        let index;
        if (next.block.beforeEquation) {
          // Keep the complete lead-in above the display equation when it fits.
          index = sentences.at(-1)?.index;
        } else {
          // A leading formula on the next page provides an exact alignment
          // point even if the surrounding prose changed length in translation.
          const formula = FulltextText.formulaParts(next.text)[0];
          if (formula?.math) {
            const spelling = FulltextText.plain(formula.text);
            const first = targetText.indexOf(spelling);
            if (first >= 0 && first === targetText.lastIndexOf(spelling)) index = first;
          }
        }
        // When both blocks have room, prefer a nearby complete sentence to
        // leaving a subject or introductory phrase stranded before a quantity.
        const reach = Math.min(36, chars.length * 0.1);
        const nearby = sentences.map(sentence => offsets.get(sentence.index))
          .filter(tail => tail > start && Math.abs(tail - wanted) <= reach)
          .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted));
        const current = group.parts[i].block;
        for (const tail of [offsets.get(index), ...nearby]) {
          if (!(tail >= start) || math.has(tail) || styles[tail]) continue;
          if (fits(next.block, FulltextText.slice(result, tail)) &&
              (!current || fits(current, FulltextText.slice(result, start, tail)))) {
            selected = { index: tail };
            break;
          }
        }
      }
      parts.push(FulltextText.slice(result, start, selected.index));
      start = selected.index;
    }
    parts.push(FulltextText.slice(result, start));
    return fitSeams(group,result,fits,parts,boundaries,weights,chars.length);
  }

  // A provider sometimes wraps its reply at a character limit. Undo a
  // lone mid-clause break before both fit checks and layout. Leave lists,
  // captions, hard breaks in the source and real paragraph separators alone.
  function unwrapProse(group,result) {
    if(!/[\n\r]/.test(result) || /[\n\r]/.test(group.text) ||
        !group.parts?.some(p=>p.block?.lines?.length>=2) ||
        group.parts.some(({block:b})=>!b || b.rotation || b.identifier || b.tableCell ||
          b.leadStyle?.role && b.leadStyle.role!=="lead" || !prose(b)) ||
        /(?:^|\n)\s*(?:[•●▪■◆▶]|[-–]\s|\(?[0-9ivxIVX]+[.)、]|\([a-z]\)|[（(][一二三四五六七八九十\d]+[）)]|[图表]\s*\d)/u.test(result))return result;
    return result.replace(/(?<=[\p{Script=Han}，、）])[\t ]*(?:\r\n?|\n)[\t ]*(?=[\p{Script=Han}，。；：、）])/gu,"");
  }

  // Cross-frame placement uses the same two font floors as a single
  // frame. Reconsider the entire paragraph only if its final normal plan
  // failed. A measurement rejected at the comfortable size must not
  // poison the independent emergency cache, or the other way round.
  function rescue(group,result,parts,fits,typesetter){
    const floor=globalThis.FulltextLineBreaker?.minSize,report=group.distribution;
    if(fits?.supportsEmergency!==true || !floor || report?.ok || !report?.intact ||
       group.parts.length<2 || group.parts.length>32 || result===group.text ||
       group.parts.some(p=>!p.block?.size || FulltextParagraphs.barrier(p.block)))return;
    const reserve=new Map();
    const measure=(block,text)=>{
      if(!reserve.has(block))reserve.set(block,new Map());
      const trials=reserve.get(block);
      if(!trials.has(text)){
        const ratio=fits(block,text,true);
        trials.set(text,Number.isFinite(ratio) && ratio>0 &&
          ratio*block.size+1e-6>=floor(block.size,true) ? ratio:false);
      }
      return trials.get(text);
    };
    measure.emergency=true;
    const trial={...group};
    delete trial.captionBoundary;delete trial.capacity;delete trial.distribution;
    const rebuilt=distribute(trial,result,measure,typesetter);
    if(report.retainedCitation){
      if(rebuilt.at(-1))return;
      rebuilt[rebuilt.length-1]=parts.at(-1);
    }
    const checked=FulltextParagraphs.verify(trial,result,rebuilt,measure,typesetter);
    if(!checked.ok || report.retainedCitation && !checked.retainedCitation)return;
    group.distribution=checked;
    for(const key of ["capacity","captionBoundary"]){
      if(Object.hasOwn(trial,key))group[key]=trial[key];
      else delete group[key];
    }
    return rebuilt;
  }

  function translator(flow, translate, fits, onDistributed, verifyParts, typesetter) {
    const pending = new Map(flow.groups.map(group => {
      let resolve, reject;
      const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
      promise.catch(() => {});
      return [group, { promise, resolve, reject }];
    }));
    return async (number, job) => {
      const owned = flow.owned[number];
      try {
        job.check();
        const results = await translate(owned.map(group => group.text), number, job);
        job.check();
        if (!Array.isArray(results) || results.length !== owned.length) throw new Error("翻译结果与连续段落数量不符。");
        for (const [i, group] of owned.entries()) {
          if (typeof results[i]!=="string" ||
              (!FulltextText.plain(results[i]).trim() && FulltextText.plain(group.text).trim())) {
            throw new Error(globalThis.FulltextLocale?.en ? "Empty translation on page " + (number+1) + ", paragraph " + (i+1) + "." :
          "第 " + (number+1) + " 页第 " + (i+1) + " 段译文为空。");
          }
          const result=unwrapProse(group,results[i]);
          const cache=new Map();
          const measured=fits && ((block,text)=>{
            if(!cache.has(block))cache.set(block,new Map());
            const trials=cache.get(block);
            if(!trials.has(text))trials.set(text,fits(block,text));
            return trials.get(text);
          });
          const proposed=distribute(group,result,measured,typesetter);
          let parts=verifyParts ? verifyParts(group,result,proposed,()=>distribute(group,result),measured) : proposed;
          const report=FulltextParagraphs.verify(group,result,parts,measured,typesetter);
          if(!report.intact || report.joins.some(j=>!j.safe)){
            // A late validation callback may have changed the cut. Only
            // switch to a verified alternative. Preserve the full text even
            // when a separate overflow pass must fit the remaining ink.
            const retry=distribute(group,result,measured);
            if(report.retainedCitation && !retry.at(-1))retry[retry.length-1]=parts.at(-1);
            const candidate=FulltextParagraphs.verify(group,result,retry,measured,typesetter);
            if(candidate.intact && candidate.joins.every(j=>j.safe))parts=retry;
            else {
              const i=group.parts.findIndex(p=>p.block && !p.block.citationTail && measured?.(p.block,result));
              const tail=report.retainedCitation?parts.at(-1):"";
              parts=group.parts.map((_,k)=>k===Math.max(0,i)?result:k===group.parts.length-1?tail:"");
              FulltextParagraphs.verify(group,result,parts,measured,typesetter);
            }
          }
          if(!group.distribution.ok)parts=rescue(group,result,parts,fits,typesetter)||parts;
          onDistributed?.(group,parts);
          pending.get(group).resolve(parts);
        }
        return await Promise.all(flow.fragments[number].map(async fragment =>
          (await pending.get(fragment.group).promise)[fragment.part]));
      } catch (error) {
        for (const group of owned) pending.get(group).reject(error);
        throw error;
      }
    };
  }

  return { plan, distribute, translator, keepRunningTitles, _test:{unwrapProse} };
})();
