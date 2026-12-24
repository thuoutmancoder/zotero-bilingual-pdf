/* global FulltextText */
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
    if(caption(plain(block.text)))return false;
    if(block.leadStyle?.role==="lead" && block.lines?.length>=2 && !block.bold &&
        /^\d+(?:\.\d+)+\.?\s+.{4,70}\.\s+[A-Z][^.]{20,}/.test(plain(block.text)))return false;
    if (block.ai?.role==="paragraph_title" && block.ai.score>=.60 && block.lines.length<=2) return true;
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
  function prose(block) {
    if(block.keywordRow)return false;
    const text = plain(block.text);
    return !heading(block) && !caption(text) && !FulltextText.isSymbolLabel(text) &&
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
    const eligible = fragments.filter(({ block }) => block && !block.rotation &&
      block.rect[1] >= layout.height * 0.045 && block.rect[3] <= layout.height * 0.965 &&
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
      lane.start = Math.max(0, ...layout.blocks.filter(block => !block.rotation && caption(plain(block.text)) &&
        block.rect[3] <= lane.top && Math.min(block.rect[2], lane.right) - Math.max(block.rect[0], lane.left) >
          (lane.right - lane.left) * 0.2).map(block => block.rect[3]));
    }
    for (const fragment of eligible) {
      const block = fragment.block;
      if (heading(block)) {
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
      if (lane && block.rect[1] >= lane.start && prose(block)) lane.entries.push(fragment);
    }
    return lanes.sort((a, b) => a.left - b.left).map(lane => ({ ...lane,
      entries: lane.entries.sort((a, b) => a.block.rect[1] - b.block.rect[1]) }));
  }

  function figureOnly(page, size) {
    const layout = page.layout;
    if (!layout || !size || layout.unplaced?.length || !layout.blocks.some(block => caption(plain(block.text)))) return false;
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
    return /(?:^|\s)[A-Za-zα-ωΑ-Ω](?:<su[bp]>[^<]{1,10}<\/su[bp]>){1,2}\s*$/u.test(end) &&
      /^\s*[=≈]\s*[\d(]*[A-Za-zα-ωΑ-Ω]<su[bp]>/u.test(start) &&
      /[a-z]{3,}\s+[a-z]{3,}/i.test(plain(start).slice(0,160));
  }
  // A citation, quantity or material name is often the very first token of
  // a continuation. Keep ordinary capitalised sentences and headings out.
  function scientificStart(end,start) {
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
  function continuation(left, right, laneA, laneB) {
    if (!left || !right || left === right || !prose(left.block) || !prose(right.block)) return false;
    const a = left.block, b = right.block;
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
    if (first.rect[0] > laneB.left + b.size * 0.9) {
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
    // Lower-case continuations are unambiguous. Also accept quantities, formulas,
    // and names after an unfinished connective, comma or opening parenthesis.
    return explicitHyphen || splitName || relationContinuation(a.text,b.text) || scientificStart(end,start) ||
      /^(?:[（(]\s*\d+(?:\.\d+)?\s*[%％]|[（(][a-zA-Z]+\s*[),])/u.test(start) ||
      /^[\p{Ll}\p{N}\p{Script=Han}]/u.test(start) ||
      /(?:[,;(/−‐‑–-]|\b(?:a|an|the|of|to|for|from|by|with|and|or|in|as|than|between|into|is|are|was|were|that|these|both))$/iu.test(end);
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
        !heading(b) && !caption(plain(text)) && !FulltextText.isSymbolLabel(text) &&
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
        if (!b || b.rotation || b.rect[1]<h*.04 || b.rect[3]>h*.966 || caption(plain(f.text)) ||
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
      if (/\u00ad$/.test(rawTail)) {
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
      !caption(plain(b.text)) && (heading(b) || prose(b)))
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
          !asCaption(plain(other.text))))
        .sort((a,b)=>b.block.rect[0]-a.block.rect[0]);
      if(!ends.length)continue;
      const starts=cur.filter(({block:b,text})=>prose(b) && !asCaption(plain(text)) &&
        (/^(?:[\p{Ll}=≈]|[A-Z]\s+[a-z]|Ref[s]?\.\s*\[|[0-9]{2,}[A-Z])/u.test(plain(text)) ||
          ends.some(f=>!asCaption(plain(f.text)) && (scientificStart(plain(f.text),plain(text)) ||
            /[,(/]$/.test(plain(f.text)) && /^[A-Z]{2,}\b/.test(plain(text)) || /^\d+\s*(?:°|and \d)/.test(plain(text))))) &&
        !cur.some(({block:other})=>other!==b && other.rect[1]<b.rect[1] && edge(other,b) &&
          !asCaption(plain(other.text))))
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
                 edge(c,b) && asCaption(plain(c.text))))continue;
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
      const first=row.find(f=>!caption(plain(f.text))), b=first?.block;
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
      if (!gap.some(f=>caption(plain(f.text))) || gap.some(f=>!caption(plain(f.text)) &&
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
      const right=row.slice(i+1,i+3).find(f=>!caption(plain(f.text)));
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
      if(!b?.lines?.length || b.lines.length<2 || b.rotation || b.rect[0]<w*.44 ||
          b.rect[0]<a.rect[2] || b.rect[0]-a.rect[2]>w*.09 || b.rect[1]>a.rect[1]+em*1.5 ||
          Math.abs(width(b.rect)/width(a.rect)-1)>.08 ||
          b.lines.some(l=>l.tableCell || l.equation) || Math.abs(b.lines[0].rect[0]-b.rect[0])>em*.6 ||
          !continuation(left,right,{left:a.rect[0],right:a.rect[2]},{left:b.rect[0],right:b.rect[2]}))continue;
      const spans=(c,d)=>Math.min(c.rect[2],d.rect[2])-Math.max(c.rect[0],d.rect[0])>em;
      if(layout.refLines?.some(c=>c?.rect && (spans(c,a) || spans(c,b) && c.rect[1]<b.rect[3])))continue;
      const shortAbstract=a.rect[1]<layout.height*.36 && Math.abs(a.rect[1]-b.rect[1])<em &&
        width(a.rect)<w*.31 && width(b.rect)<w*.31;
      if(row.some(({block:c})=>c && c!==a && c!==b && !c.rotation && !caption(plain(c.text)) &&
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

  function plan(pages) {
    const fragments = pages.map((page, number) => page.texts.map((text, index) => ({
      number, index, text, block: page.layout?.blocks[index]
    })));
    const size = bodySize(pages);
    const lanes = pages.map((page, i) => columns(page, fragments[i], size));
    let references = false;
    for (const page of lanes) for (const lane of page) {
      lane.entries = lane.entries.filter(fragment => {
        if (referenceHeading(plain(fragment.text))) references = true;
        return !references || referenceHeading(plain(fragment.text));
      });
    }
    const next = new Map(), previous = new Map(), seams = [];
    for (const page of fragments) {
      for (const [i, fragment] of page.entries()) {
        if (!i || !fragment.block?.wrapContinuation) continue;
        const prior = page[i - 1];
        next.set(prior, fragment);
        previous.set(fragment, prior);
      }
    }
    function link(left,right,kind,skippedPages=[],ai) {
      if (left===right || next.has(left) || previous.has(right)) return;
      // A proposed seam must not close an existing chain of wrapped boxes.
      for (let f=right;f;f=next.get(f)) if (f===left) return;
      next.set(left, right); previous.set(right, left);
      seams.push({ kind, from: [left.number, left.index], to: [right.number, right.index],
        ...(ai?{ai:true}:{}), ...(skippedPages.length ? { skippedPages } : {}) });
    }
    // Resolve a short clause introducing a display before a generic
    // column heuristic can skip straight to the paragraph below it.
    if(fragments.some(row=>row.some(f=>f.block?.lines?.[0]?.displayLead)))
      shortEdges(fragments,pages,size,link,true);
    if (fragments.length) frontColumn(fragments[0],size,pages[0].layout,link);
    for (const [i,row] of fragments.entries()) aroundFigure(row,pages[i].layout,link);
    detectedEdges(fragments,pages,link);
    function connect(a, b, kind, skippedPages = []) {
      const left = a?.entries.at(-1);
      let right = b?.entries[0];
      // A title spanning both columns is only read once. It still
      // prevents a page join from above. Below the title the two columns
      // can continue one sentence on the very same page.
      if (kind==="column" && a && b && right && heading(right.block) &&
          right===a.entries[0] && right.block.rect[3]<=Math.min(a.top,b.top) &&
          right.block.rect[0]<=a.left+size*2 && right.block.rect[2]>=b.left+size*3 &&
          Math.abs(a.top-b.top)<size*2 && a.entries.length>1) right=b.entries[1];
      if (left && right && !next.has(left) && !previous.has(right) && continuation(left, right, a, b)) {
        link(left,right,kind,skippedPages,false);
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
      if (i && size && !seams.some(s => s.kind === "page" && s.to[0] === i)) {
        const a = smallColumnEdge(pages[i-1], fragments[i-1], size, true);
        const b = a && smallColumnEdge(pages[i], fragments[i], size, false);
        if (b && Math.abs((a.right - a.left) / (b.right - b.left) - 1) < .08) connect(a, b, "page");
      }
    }
    for(const [i,row] of fragments.entries())adjacentColumns(row,pages[i].layout,link);
    pageEdges(fragments,pages,link);
    shortEdges(fragments,pages,size,link);
    for(const row of fragments)adjacentReferences(row,link);
    const groups = [], owned = pages.map(() => []);
    for (const fragment of fragments.flat()) {
      if (previous.has(fragment)) continue;
      const parts = [fragment];
      while (next.has(parts.at(-1))) parts.push(next.get(parts.at(-1)));
      const group = { parts, text: join(parts), owner: fragment.number };
      groups.push(group); owned[group.owner].push(group);
      for (const [part, entry] of parts.entries()) { entry.group = group; entry.part = part; }
    }
    return { fragments, groups, owned, seams };
  }

  // A column/page break is a physical constraint, not a target-language
  // boundary. Try whole sentences in either neighbouring box first. An
  // empty fragment is intentional: its old English still has to be erased.
  function wholeSentences(group,result,chars,styles,math,fits,offsets) {
    const parts=group.parts, stops=[0];
    if(!fits || parts.some(p=>!p.block) || parts.length>16) return;
    const text=chars.join("");
    const count=parts.length;
    if(!/\p{Script=Han}/u.test(text))return;
    const weights=parts.map(p=>Math.max(1,FulltextText.length(p.text)));
    const total=weights.reduce((s,n)=>s+n,0);
    const expected=[0];
    for(const w of weights)expected.push(expected.at(-1)+w*chars.length/total);
    const ends=/[。！？!?]+[”」』）】]*(?:\s*\[\d[\d,\s–-]*\])*\s*|\.(?=\s+[A-Z])\s+/gu;
    for(const m of text.matchAll(ends)) {
      let i=offsets.get(m.index+m[0].length);
      if(!(i<chars.length)) continue;
      if(math.has(i) || /等人。$/u.test(text.slice(Math.max(0,m.index-2),m.index+1))) continue;
      while(i<chars.length && styles[i]==="sup") i++;
      if(i>=chars.length || styles[i]) continue;
      stops.push(i);
      if(stops.length>160)return;
    }
    stops.push(chars.length);
    const tried=new Map();
    let probes=0;
    function attempt(k,start) {
      const key=k+":"+start;
      if(tried.has(key))return tried.get(key);
      if(probes>60)return;
      const wanted=expected[k+1];
      const ends=k===count-1 ? [chars.length] : stops.filter(i=>i>=start)
        .sort((a,b)=>Math.abs(a-wanted)-Math.abs(b-wanted));
      for(const end of ends) {
        if(probes>60)break;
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
    return attempt(0,0);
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

  // Target word order can differ from the source. Partition the single translated
  // paragraph by space/punctuation near the original proportions, never by tags,
  // Latin words or an individual subscript. Concatenation retains the full result.
  function distribute(group, result, fits) {
    if (result === group.text) return group.parts.map(part => part.text);
    if (group.parts.length === 1) return [result];
    const label=separateCaption(group.parts,result,fits);
    if(label)return label;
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
    const math = new Set();
    let position = 0;
    for (const part of FulltextText.formulaParts(result)) {
      const end = position + FulltextText.length(part.text);
      if (part.math) for (let i = position + 1; i < end; i++) math.add(i);
      position = end;
    }
    for (const m of targetText.matchAll(/(?:[α-ωΑ-Ω][′″]?|\b[A-Z][A-Za-z]{0,5})[-‐‑−–][A-Za-z0-9]+(?:[-‐‑−–][A-Za-z0-9]+)*/gu)) {
      const s = offsets.get(m.index), e = offsets.get(m.index + m[0].length);
      if (s !== undefined && e !== undefined) for (let i = s + 1; i < e; i++) math.add(i);
    }
    const whole=wholeSentences(group,result,chars,styles,math,fits,offsets);
    if(whole)return whole;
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
    const weights = group.parts.map(part => FulltextText.length(part.text));
    const total = weights.reduce((a, b) => a + b, 0);
    const parts = [];
    let start = 0, weight = 0;
    for (let i = 0; i < weights.length - 1; i++) {
      weight += weights[i];
      const wanted = chars.length * weight / total;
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
    return parts;
  }

  function translator(flow, translate, fits, onDistributed) {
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
          const parts=distribute(group,results[i],fits);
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

  return { plan, distribute, translator, keepRunningTitles };
})();
