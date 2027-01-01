/* global PDFLib, FulltextText, FulltextDestinations */
"use strict";

var FulltextLinks = (() => {
  const escapeHTML = value => String(value).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  const romanMap = new Map([
    ["i", "1"], ["ii", "2"], ["iii", "3"], ["iv", "4"], ["v", "5"],
    ["vi", "6"], ["vii", "7"], ["viii", "8"], ["ix", "9"], ["x", "10"]
  ]);

  function pdfToDisplayRect(pdfRect, transform) {
    const [llx, lly, urx, ury] = pdfRect;
    const [a, b, c, d, e, f] = transform;
    const pts = [[llx, lly], [urx, lly], [llx, ury], [urx, ury]].map(([x, y]) => [
      a * x + c * y + e,
      b * x + d * y + f
    ]);
    return [
      Math.min(...pts.map(p => p[0])),
      Math.min(...pts.map(p => p[1])),
      Math.max(...pts.map(p => p[0])),
      Math.max(...pts.map(p => p[1]))
    ];
  }

  function displayToPdfRect(dispRect, transform) {
    const [dx0, dy0, dx1, dy1] = dispRect;
    const [a, b, c, d, e, f] = transform;
    const det = a * d - b * c;
    if (!det) return [dx0, dy0, dx1, dy1];
    const pts = [[dx0, dy0], [dx1, dy0], [dx0, dy1], [dx1, dy1]].map(([dx, dy]) => {
      const ux = dx - e, uy = dy - f;
      return [(d * ux - c * uy) / det, (-b * ux + a * uy) / det];
    });
    return [
      Math.min(...pts.map(p => p[0])),
      Math.min(...pts.map(p => p[1])),
      Math.max(...pts.map(p => p[0])),
      Math.max(...pts.map(p => p[1]))
    ];
  }

  function rectOverlapArea(a, b) {
    const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]);
    const x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
    return x1 > x0 && y1 > y0 ? (x1 - x0) * (y1 - y0) : 0;
  }

  const mediaLabel=/^(fig(?:ure)?\.?|scheme|plate|chart|table)\s*(S?\d+|[IVX]+)(?:([.:|])|(?=\s|$))(.*)$/i;
  const mediaProse=/^(?:\(?[a-z]\)?\s+)?(?:also\s+|clearly\s+|further\s+)?(?:shows?|lists?|presents?|illustrates?|compares?|summarizes?|depicts?|provides?|gives?|confirms?|displays?|demonstrates?|exhibits?|describes?|reveals?|reports?|gathers?|is|are|was|were|that|in\s+Supplementary)\b/i;

  // A citation at the beginning of a physical line can occur in the
  // middle of a sentence. Index the paragraph start, then compare the
  // remaining candidates against the position of the actual figure or grid.
  function captionRank(line,block,layout,table,punct) {
    const box=block?.rect||line.rect;
    const em=block?.size||line.size||Math.max(1,line.rect[3]-line.rect[1]);
    const adjacent=(layout.equationRegions||layout.regions||[]).some(({role,rect})=>{
      if(!rect || (table ? role!=="table" : !/^(?:image|figure|chart|picture)$/.test(role)))return false;
      const gap=table ? rect[1]-box[3] : box[1]-rect[3];
      const width=Math.min(box[2]-box[0],rect[2]-rect[0]);
      return gap>=-.5*em && gap<=3*em && width>0 &&
        Math.min(box[2],rect[2])-Math.max(box[0],rect[0])>=.5*width;
    });
    const role=block?.ai?.role || line.ai?.role;
    const titled=block?.flowCaption || block?.leadStyle?.role==="caption" || role==="caption";
    return (adjacent?4:0)+(titled?3:0)+(punct?1:0)-(role==="text"?1:0);
  }

  function buildMediaTargets(pages, originals, docInfo) {
    const targets = new Map();
    if (!Array.isArray(pages) || !Array.isArray(originals)) return targets;
    if (docInfo && typeof FulltextDestinations!=="undefined") {
      docInfo.repairs=FulltextDestinations.inspect(pages,originals,docInfo,
        {readRect,pdfToDisplayRect,displayToPdfRect,extractAnchorContext},targets);
    }
    const ranks=new Map();

    for (let i = 0; i < pages.length; i++) {
      const layout = pages[i]?.layout;
      const source = originals[i];
      if (!layout?.lines?.length || !source?.ref || !Array.isArray(layout.transform)) continue;
      // Some OCR passes rebuild the line objects. Page-local coordinates
      // are stable across those copies.
      const starts=new Map();
      for(const b of layout.blocks||[]){
        for(const [j,l] of (b.lines||[]).entries()){
          if(l.rect)starts.set(l.rect.join(),j===0?b:null);
        }
      }
      for (const line of layout.lines) {
        if (!Array.isArray(line?.rect) || line.rect.length !== 4 ||
            line.rotation || line.identifier || line.tableCell) continue;
        const plain = FulltextText.plain(line.text || "").trim();
        const m = plain.match(mediaLabel);
        if (!m) continue;
        const punct = m[3] || "";
        const rest = (m[4] || "").trim();
        const block=starts.get(line.rect.join());
        if(block===null || (!punct && mediaProse.test(rest)) ||
           /^\(?\s*(?:continued\b|cont['’]d\b)/i.test(rest))continue;

        const rawType = m[1].toLowerCase().replace(/\.$/, "");
        const type = rawType === "table" ? "table" : rawType === "scheme" ? "scheme" : rawType === "plate" ? "plate" : "fig";
        const numRaw = m[2].toLowerCase();
        const arabic = romanMap.get(numRaw) || numRaw;
        const keys = [type + ":" + numRaw];
        if (arabic !== numRaw) keys.push(type + ":" + arabic);
        if (type === "plate") keys.push("fig:" + numRaw);

        const rank=captionRank(line,block,layout,type==="table",punct);
        const [capL, capT] = line.rect;
        const pdfBox = displayToPdfRect([capL, capT, capL + 10, capT + 10], layout.transform);
        const target = { pageRef: source.ref, pdfX: pdfBox[0], pdfY: pdfBox[3] + 12 };
        for (const key of keys) {
          if(ranks.has(key) && ranks.get(key)>=rank)continue;
          ranks.set(key,rank);
          targets.set(key,target);
        }
      }
    }
    return targets;
  }

  // In some journals adjacent bibliography links extend into each
  // other. Work on complete digit runs inside the printed brackets.
  // The destination's serial (e.g. BIB0005) is not a citation number.
  function bracketDigit(line,l,r) {
    const letters=(line.glyphBoxes||[]).filter(([c])=>c && !/^\s+$/.test(c))
      .sort((a,b)=>a[1]-b[1]);
    // Keep one slot per glyph, including a ligature earlier on the
    // line. A multi-character glyph inside a number is ambiguous.
    const s=letters.map(([c])=>c.length===1?c:" ").join("");
    const hits=[];
    for(const cluster of s.matchAll(/\[\d{1,4}(?:[–—−,;-]\d{1,4})*\]/g)){
      for(const m of cluster[0].matchAll(/\d+/g)){
        const i=cluster.index+m.index, x=letters[i][1], end=letters[i+m[0].length-1][3];
        if(end>x && (x+end)/2>=l && (x+end)/2<=r &&
            Math.min(end,r)-Math.max(x,l)>.66*(end-x))hits.push(m[0]);
      }
    }
    return hits.length===1 ? hits[0]:"";
  }

  function extractAnchorContext(dispRect, block, lines) {
    if(block?.rotation && block.inlineFrame && block.lines?.length){
      const local=rect=>pdfToDisplayRect(rect,block.inlineFrame);
      return extractAnchorContext(local(dispRect),{lines:block.lines.map(l=>({...l,rect:local(l.rect)}))},[]);
    }
    const [l, t, r, b] = dispRect;
    const box = [l - 0.3, t, r + 0.3, b];
    const collectMatchedLines = list => {
      const matched = [];
      for (const line of list || []) {
        if (!Array.isArray(line.glyphBoxes) || !line.glyphBoxes.length) continue;
        const size = line.size || 9;
        const hits = line.glyphBoxes.filter(([, gx0, gy0, gx1, gy1]) => {
          const cx = (gx0 + gx1) / 2, cy = (gy0 + gy1) / 2;
          return cx >= box[0] && cx <= box[2] && cy >= box[1] && cy <= box[3];
        });
        if (!hits.length) continue;
        hits.sort((a, b) => a[1] - b[1]);
        let s = "", prevR = null;
        for (const [ch, gx0, , gx1] of hits) {
          if (prevR !== null && gx0 - prevR > size * 0.22) s += " ";
          s += ch;
          prevR = gx1;
        }
        const vOv = Math.max(0, Math.min(b, line.rect?.[3] ?? b) - Math.max(t, line.rect?.[1] ?? t));
        matched.push({ line, text: s.trim(), size, vOv, hits, cy: hits.reduce((acc, h) => acc + (h[2] + h[4]) / 2, 0) / hits.length });
      }
      return matched;
    };

    let matched = collectMatchedLines(block?.lines);
    if (!matched.length) matched = collectMatchedLines(lines);

    let prevWord = "";
    if (matched.length) {
      // Single-line link rect overlapping descenders from the line above: keep only maximum vertical overlap line.
      const avgSize = matched[0].size || 9;
      if (b - t < avgSize * 1.6 && matched.length > 1) {
        matched.sort((a, b) => b.vOv - a.vOv);
        matched = [matched[0]];
      }
      const primary = matched[0].line;
      if (Array.isArray(primary?.glyphBoxes)) {
        // A fixed 48 pt crop can lose the first letter of “References”
        // and leave just one endpoint of a citation range clickable.
        // Limit context to a few em in the same printed line.
        const contextWidth = Math.min(112, Math.max(48, 8 * (primary.size || 9)));
        const leftGlyphs = primary.glyphBoxes
          .filter(([, gx0, , gx1]) => gx1 <= l + 1 && gx0 >= l - contextWidth)
          .sort((a, b) => a[1] - b[1]);
        let ls = "", prevR = null;
        for (const [ch, gx0, , gx1] of leftGlyphs) {
          if (prevR !== null && gx0 - prevR > (primary.size || 9) * 0.14) ls += " ";
          ls += ch;
          prevR = gx1;
        }
        // Tight justification can leave only 0.15 em between words.
        // A link on the digits of "ﬁgure 3" or "formula (3)" still
        // needs its printed role. Never treat a detached digit as a cite.
        const before=ls.normalize("NFKC").trim();
        const wm = before.match(/([A-Za-z]+\.?)\s*$/);
        if (wm) prevWord = wm[1];
        if (/\b(?:eqs?\.?|equations?|formulas?|formulae)\s*\($/i.test(before)) prevWord="Eq.";
        if (/^(?:equations?|formulas?|formulae)$/i.test(prevWord)) prevWord="Eq.";
        // In "following equation¹¹" the raised 11 cites a paper. It is
        // not equation 11. Compare with the adjacent letter on this line,
        // not the annotation bounding box (which can span the baseline).
        // Keep the original destination. Explicit destination types still
        // take precedence over a word inferred from the surrounding text.
        if (prevWord && matched.length===1 && /^\d{1,4}[,;:.]?$/.test(matched[0].text)) {
          const letter=leftGlyphs.slice().reverse().find(g=>/[A-Za-z]/.test(g[0]));
          const digits=matched[0].hits.filter(g=>/^\d$/.test(g[0]));
          if(letter && digits.length && digits[0][1]-letter[3]<.8*avgSize){
            const base=letter[4]-letter[2];
            if(base>.5*avgSize && digits.every(g=>g[4]-g[2]<.86*base &&
               g[4]<letter[4]-.24*base && g[2]+g[4]<letter[2]+letter[4]-.3*base))
              prevWord="";
          }
        }
      }
      const text = matched.map(m => m.text).filter(Boolean).join(" ").trim();
      if (text) {
        // The second number may start the next physical line. Look only
        // at the current line and its immediate predecessor in this block.
        const firstInLine=!prevWord && primary?.rect && l<=primary.rect[0]+.6*avgSize;
        if((/^and$/i.test(prevWord) || firstInLine) && /^\d{1,4}[.,;:]?$/.test(text)){
          const i=block?.lines?.indexOf(primary);
          const local=[i>0?block.lines[i-1]:null,primary].filter(Boolean)
            .map(l=>FulltextText.plain(l.text||"")).join(" ");
          const roles=new Set();
          for(const m of local.matchAll(/\b(fig(?:ure)?s?|tables?|schemes?|eqs?)\.?\s*\d{1,4}\s+and\s+(\d{1,4})(?!\d)/gi))
            if(m[2]===text.replace(/\D/g,""))roles.add(m[1].toLowerCase());
          if(roles.size===1)prevWord=[...roles][0];
        }
        const result={text,prevWord};
        // Some publishers stop a rectangle mid-letter in Fig. 3(b).
        // A neighbour on a different page may cite panel (a) of the same
        // figure, with the exact same PDF destination. Use only the printed
        // continuation touched by the link, on the very same baseline.
        if(matched.length===1 && /^fig(?:ure)?s?\.?\s*S?\d{1,4}\s*[(（]$/iu.test(text)){
          const last=matched[0].hits.at(-1);
          const [letter,close]=primary.glyphBoxes.filter(g=>g!==last && g[0].trim() &&
            g[1]>=last[3]-.18*avgSize && g[1]<last[3]+1.7*avgSize &&
            Math.abs(g[2]+g[4]-last[2]-last[4])<.6*avgSize).sort((a,b)=>a[1]-b[1]);
          if(letter && close && /^[a-z]$/iu.test(letter[0]) && /^[)）]$/u.test(close[0]) &&
             letter[1]<r && letter[1]-last[3]<.28*avgSize && Math.abs(close[1]-letter[3])<.31*avgSize)
            result.text=text+letter[0]+close[0];
        }
        // Some PDFs link only the digits in "Refs. 7–12", with
        // unnamed XYZ targets. Require the complete reference phrase
        // on this line, then keep the two endpoint rectangles separate.
        if(matched.length===1 && /^\d{1,4}[.,;:]?$/.test(text)){
          const digit=text.replace(/\D/gu,"");
          const key=FulltextText.plain(primary.text||"");
          const pairs=Array.from(key.matchAll(/\b(?:refs?\.?|references?)\s*(\d{1,4})\s*(?:[–—−-]|through|to)\s*(\d{1,4})(?!\d|\.\d)/giu))
            .filter(m=>m[1]!==m[2] && (m[1]===digit||m[2]===digit));
          if(pairs.length===1){
            const pair=pairs[0];
            // A second occurrence on the same source line is ambiguous.
            if(Array.from(key.matchAll(/\d+/gu)).filter(m=>m[0]===digit).length===1)
              result.citationEnds=[pair[1],pair[2]];
          }
        }
        // "Figs. 7a–7c" may have two separate annotations covering
        // only the digits. The second number must remain a distinct hit.
        if(/^\d{1,4}$/.test(text) && matched.length===1 && primary?.glyphBoxes){
          const left=primary.glyphBoxes.filter(g=>g[3]<=l+.5 && g[1]>l-12*avgSize).sort((a,b)=>a[1]-b[1]);
          const prefix=left.map(g=>g[0]).join("").replace(/\s/g,"");
          const edge=/[Ff]ig(?:ure)?s?\.?(\d{1,4})([a-z])[–—−-]$/.exec(prefix);
          if(edge && edge[1]===text && l-left.at(-1)[3]<avgSize*.45) {
            const tail=primary.glyphBoxes.filter(g=>g[1]>=r-.55 && g[1]<r+avgSize*.5 &&
              /^[a-z]$/.test(g[0]));
            if(tail.length===1 && tail[0][0]!==edge[2])result.panelEnd=edge[2]+tail[0][0];
          }
        }
        if(/^[\d\[\]\s,;.:–—−-]{2,20}$/.test(text) && /[,.:\];]/.test(text) &&
            matched.length===1 && !/^\[\d{1,4}\]$/.test(text)){
          const digits=bracketDigit(primary,l,r);
          if(digits)result.citeDigits=digits;
        }
        return result;
      }
    }

    const fallbackLines = (block?.lines?.length ? block.lines : lines) || [];
    const overlapLines = fallbackLines.filter(ln => Array.isArray(ln.rect) && rectOverlapArea(ln.rect, box) > 0);
    if (overlapLines.length === 1) {
      return { text: FulltextText.plain(overlapLines[0].text).trim(), prevWord: "" };
    }
    return { text: "", prevWord: "" };
  }

  function extractAnchorText(dispRect, block, lines) {
    return extractAnchorContext(dispRect, block, lines).text;
  }

  function mediaKeyFromText(text) {
    const clean = String(text || "").replace(/^[(（[\[]+|[)）\].,:;]+$/g, "").trim();
    const scheme=clean.match(/^(?:图式|圖式|方案|示意图|示意圖|schemes?)\s*(S?\d+)/i);
    if(scheme)return "scheme:"+scheme[1].toLowerCase();
    const fm = clean.match(/^(?:图|圖|figs?(?:ures?)?\.?|plates?)\s*(S?\d+)/i);
    if (fm) return "fig:" + fm[1].toLowerCase();
    const tm = clean.match(/^(?:表|tables?)\s*(S?\d+|[IVX]+)/i);
    if (tm) {
      const num = tm[1].toLowerCase();
      return "table:" + (romanMap.get(num) || num);
    }
    return null;
  }

  // A destination elsewhere in the document does not prove it was cited
  // here. Only use labels present in the complete source passage. A
  // paragraph can cross a page, and one plural label can cover a list.
  // This check is for new links only. Existing annotations have their
  // own evidence, including partial labels and publisher-specific names.
  function citedMedia(value) {
    const text=FulltextText.runs(value||"").map(r=>r.kind==="sup"?" ":r.text).join("")
      .normalize("NFKC").replace(/\bFig[-‐]\s*ure/gi,"Figure").replace(/\s+/gu," ");
    const out=new Set();
    const head=/(?:\b(fig(?:ure)?s?|plates?|tables?|schemes?)\.?|图式|圖式|方案|示意图|示意圖|图|圖|(?<![代发發图圖])表)\s*\(?\s*(S?\s*\d{1,4}(?!\d)|[IVX]{1,6}(?![A-Za-z]))/giu;
    for(const m of text.matchAll(head)){
      const label=m[1]||m[0].slice(0,m[0].length-m[2].length).trim().replace(/\($/,"");
      const kind=/^(?:table|表)/iu.test(label)?"table":
        /^(?:scheme|图式|圖式|方案|示意图|示意圖)/iu.test(label)?"scheme":"fig";
      const number=s=>{
        const n=s.toLowerCase().replace(/\s/g,"");
        return kind==="table" ? romanMap.get(n)||n : n;
      };
      let id=number(m[2]), at=m.index+m[0].length;
      if(!/^s?\d+$/.test(id) && kind!=="table")continue;
      out.add(kind+":"+id);
      // Read panel suffixes, list separators and consecutive ranges one
      // token at a time. Stop at prose, units or a new kind of reference.
      for(let i=0;i<44;i++){
        const tail=text.slice(at,at+60);
        const panel=/^\s*\(?\s*[a-z]\s*\)?(?=\s*(?:[,，、&–—−-]|and\b|or\b|和|与|及))/i.exec(tail);
        if(panel){at+=panel[0].length;continue;}
        const next=/^\s*\)?\s*(,|，|、|&|and\b|or\b|和|与|及|至|to\b|[–—−-])\s*(?:and\s+|or\s+)?(\(?[a-z]\)?(?![a-z\d])|S?\s*\d{1,4}(?!\d)|[IVX]{1,6}(?![A-Za-z]))/i.exec(tail);
        if(!next)break;
        at+=next[0].length;
        if(/^\d/.test(next[2]) && /^(?:\.\d|\s*(?:[%°±×]|(?:wt|at|vol)\.?%|(?:[kMGmμn]?Hz|[mpμnck]?m|[μm]?s|h|K|V|A|T|Oe|eV|dB|Pa|rpm)\b))/u.test(text.slice(at,at+15)))break;
        let end=number(next[2]);
        if(!/^s?\d+$/.test(end) && !(kind==="table" && /^[ivx]+$/.test(end)))continue;
        const prefix=id.startsWith("s")?"s":"";
        if(/^(?:至|to|[–—−-])$/i.test(next[1])){
          if(prefix && !end.startsWith(prefix))end=prefix+end;
          const a=Number(id.slice(prefix.length)),b=Number(end.slice(prefix.length));
          if(b>a && b-a<64)for(let j=a+1;j<b;j++)out.add(kind+":"+prefix+j);
        }
        out.add(kind+":"+end);
        id=end;
      }
    }
    return out;
  }

  function cleanCitation(value) {
    const raw=String(value||"").trim();
    // A publisher's annotation can reach a closing parenthesis, the
    // sentence stop, and the first glyph of the following word. Require
    // a complete bracketed number list, never strip a word or a URL.
    const m=raw.match(/^(\[\s*\d{1,4}(?:\s*[,;–—−-]\s*\d{1,4})*\s*\])[\s).,;:。；，]*[A-Za-z]?$/);
    return m?m[1]:raw;
  }

  // Some journals link only a single digit in "Figures 3 and 4".
  // Use the destination *kind* as context. Its serial number is not the
  // printed label (for example, a fifth figure may be named f0025).
  function identifyAnchor(info,signature) {
    const text=cleanCitation(info.text)
      .replace(/^Fig-\s+ure(s?)\b/i,"Figure$1")
      .replace(/^(\(\d{1,4}\))[.,;:]+$/,"$1");
    const prevWord=info.prevWord||"";
    const name=String(signature||"").replace(/^[DG]:(?:S:|\/)/,"");
    if(/^[\w:.-]{0,72}(?:bib|bibr|ref)\d+$/i.test(name)){
      const digits=info.citeDigits || /^(\d{1,4})\][,.:;]$/.exec(text)?.[1];
      if(digits)return {text:digits,prevWord:""};
      // Some reference boxes include the brackets but their ink only
      // intersects the digits. "equations [22]" is still citation 22.
      if(/^\d{1,4}[,;:.]?$/.test(text) &&
          /^(?:figs?(?:ures?)?\.?|tables?|schemes?|plates?|eqs?\.?|reactions?)$/i.test(prevWord))
        return {text,prevWord:""};
    }
    // Require a named equation or section before trimming a clipped
    // letter belonging to the next word. Leave URL anchors untouched.
    if(/^[\w:.-]{0,72}(?:eq|equ|eqn)\d+$/i.test(name)){
      const outer=/^(\(\d{1,4}\))\)[.,;:]?$/.exec(text);
      if(outer && /^Eq\.?$/i.test(prevWord))return {text:"Eq. "+outer[1],prevWord:""};
      const eq=/^(\(\d{1,4}\)(?:\s*[–—−-]\s*\(\d{1,4}\))?)(?:[,.:;]\s*[a-z]?|\s+[a-z])$/i.exec(text);
      if(eq)return {text:"Eq. "+eq[1],prevWord:""};
    }
    const indexed=/^(?:[\w.-]+:)?Equ(?:ation)?(\d{1,4}):\d{1,8}$/i.exec(name);
    if(indexed && /^[（(]?\d{1,4}[)）.,:]?$/u.test(text) && text.replace(/\D/gu,"")===indexed[1])
      return {text:"Eq. ("+indexed[1]+")",prevWord:""};
    if(info.citationEnds && /^[DG]:Arr:/u.test(signature) && /^\d{1,4}[.,;:]?$/.test(text))
      return {text:text.replace(/\D/gu,""),prevWord:"",citationEnds:info.citationEnds};
    if(/^[\w:.-]{0,72}sec\d+$/i.test(name)){
      const section=/^(\d{1,4}(?:\.\d{1,3}){0,3})(?:[,.:;]|\s+[a-z])?$/i.exec(text);
      if(section)return {text:"Section "+section[1],prevWord:""};
    }
    if(/^[DG]:(?:S:|\/)/.test(signature) && /^[a-z]{2}$/.test(info.panelEnd||"") && /^\d{1,4}$/.test(text))
      return {text:"Figs. "+text+info.panelEnd[0]+"–"+text+info.panelEnd[1],prevWord:""};
    // A publisher may link just the panel numbers in "Figure 6a,b".
    // Require the printed number to corroborate this named figure.
    const fig=/^[DG]:(?:S:|\/)[a-z0-9][a-z0-9_.-]{0,60}-fig-(\d{1,7})$/i.exec(signature);
    if (fig) {
      const label=/^(\d{1,4})(?:[a-z](?:\s*[,–—−-]\s*[a-z]){0,3})?[.,;:]?$/i.exec(text);
      if (label && +label[1]===+fig[1] && +fig[1]>0)
        return {text:"Fig. "+text,prevWord:""};
    }
    if(/^[a-z]$/i.test(text) && /^(?:fn|footnote)\d+$/i.test(name))
      return {text:"Footnote "+text,prevWord:""};
    if(/^[A-Za-z]$/.test(text) && /^F\d{1,4}$/i.test(name))
      return {text:"Panel "+text,prevWord:""};
    if(/^\(?S?\d{1,4}(?:[a-z]|\s*\(\s*[a-z]\s*\))?\)?[.,;:]?$/i.test(text)){
      let role;
      if(/^(?:\w+[_:]|[a-z]+\d+)?(?:lf|lfig|f|fig|figure(?:\.caption)?\.)\d+$/i.test(name))role="Fig.";
      else if(/^(?:\w*[_:])?(?:l?t|tbl|table)\d+$/i.test(name))role="Table";
      else if(/^(?:mk:)?sch\d+$/i.test(name))role="Scheme";
      else if(/^(?:\w+[_:]|[a-z]+\d+)?(?:eqn?|lequ|fd)\d+$/i.test(name))role="Eq.";
      if(/^reactions?$/i.test(prevWord) && (!role || role==="Eq."))role="Reaction";
      if(!role && /^(?:refs?\.?|figs?(?:ures?)?\.?|tables?|schemes?|plates?|eqs?\.?)$/i.test(prevWord))
        role=prevWord;
      if(role)return {text:role+" "+text,prevWord:""};
    }
    return {text,prevWord};
  }

  // Do this before author/year matching. A year inside a DOI must never
  // turn an unrelated year (or four digits of the DOI) into a hyperlink.
  // A line break is removable only when the original action corroborates
  // the complete label. Keep indices in the printed, unnormalised string.
  function addressRange(label,plain,signature,take) {
    const target=signature.startsWith("U:S:")?signature.slice(4).trim():"";
    let token=label.trim().replace(/^doi\s*:\s*/i,"");
    const compact=token.replace(/\s+/g,"");
    const literalDOI=/^10\.\d{4,9}\//i.test(compact);
    const expected=literalDOI ? target.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,"") : target;
    if(expected && (compact===expected || compact.slice(0,-1)===expected && /[.,;:]$/.test(compact))){
      token=expected;
    }else{
      if(/\s/.test(token))return null;
      token=token.replace(/[.,;:]$/,"");
    }
    if(token.length<7 || token.length>2048 ||
        !/^(?:https?:\/\/[\w-]+(?:\.[\w-]+)+|www\.[\w-]+\.|10\.\d{4,9}\/\S)/i.test(token))return null;
    const re=/[A-Za-z0-9_@%#~+=&/-]/;
    for(let start=plain.indexOf(token[0]);start>=0;start=plain.indexOf(token[0],start+1)){
      if(start && re.test(plain[start-1]) && !(literalDOI && /(?:^|\s|[（(])https?:\/\/(?:dx\.)?doi\.org\/$/i.test(plain.slice(Math.max(0,start-30),start))))continue;
      let pos=start, i=0;
      for(;i<token.length;i++){
        if(i && token===expected && /[/:.-]/.test(token[i-1]))while(/\s/.test(plain.charAt(pos)))pos++;
        if(plain.charAt(pos)!==token[i])break;
        pos++;
      }
      if(i!==token.length || re.test(plain.charAt(pos)) ||
          /^[.:?][\w/]/.test(plain.slice(pos,pos+2)))continue;
      const hit=take(start,pos);
      if(hit)return hit;
    }
    return null;
  }

  function matchLinkInTranslation(anchorText, translatedText, usedRanges = [], prevWord = "",signature="",citationEnds) {
    let rawAnchor = cleanCitation(anchorText);
    if (!rawAnchor) return null;
    // Strip stray leading word fragment before punctuation + citation digits (e.g. "ts   .11" -> "11", "ere  −12" -> "12")
    const dirtyLead = rawAnchor.match(/^[a-z]{1,6}\s+[.,;−–-](\d{1,4}[a-z]?[,;\])\-–—]*)$/i);
    if (dirtyLead) rawAnchor = dirtyLead[1];

    const plain = FulltextText.plain(translatedText);
    if (!plain) return null;

    const runs = FulltextText.runs(translatedText);
    const supRanges = [];
    let pos = 0;
    for (const run of runs) {
      const len = run.text.length;
      if (run.kind === "sup") supRanges.push({ start: pos, end: pos + len, text: run.text });
      pos += len;
    }
    const plainNoSup = runs.map(r => r.kind === "sup" ? " ".repeat(r.text.length) : r.text).join("");

    const overlapsUsed = (s, e) => usedRanges.some(([us, ue]) => Math.min(e, ue) > Math.max(s, us));
    const takeMatch = (s, e) => (e > s && !overlapsUsed(s, e)) ? { start: s, end: e } : null;
    if(/^(?:https?:|www\.|(?:doi\s*:\s*)?10\.\d{4,9}\/)/i.test(rawAnchor))
      return addressRange(rawAnchor,plain,signature,takeMatch);
    const website=/^U:S:https?:\/\//i.test(signature) &&
      rawAnchor.match(/^([A-Z][A-Za-z&-]+(?: [A-Z][A-Za-z&-]+){0,3}) website$/);
    if(website){
      const label=website[1]+"网站",start=plain.indexOf(label);
      if(start>=0 && plain.lastIndexOf(label)===start && !/[a-z0-9]/i.test(plain.charAt(start-1)))
        return takeMatch(start,start+label.length);
    }
    function find(re,group=0){
      for(const m of plainNoSup.matchAll(re)){
        const s=m.index+(group?m[0].lastIndexOf(m[group]):0);
        const hit=takeMatch(s,s+m[group].length);
        if(hit)return hit;
      }
      return null;
    }
    // One printed label may introduce several separately linked
    // numbers. Walk actual tokens in reading order. A dash has two
    // endpoints only, and units, prose and citations stop the list.
    function series(head,num,direct=null,requireParens=false){
      const first=new RegExp(head+"\\s*(?:[（(]\\s*\\d{1,4}\\s*[)）]|\\d{1,4}(?!\\d|\\.\\d))","gi");
      const member=/^\s*(?:[–—−、,，&-]|和|及|至|与|and|to)\s*([（(]\s*(\d{1,4}[a-z]?)\s*[)）]|(\d{1,4}[a-z]?)(?![\da-z]|\.\d))/i;
      for(const m of plainNoSup.matchAll(first)){
        let p=m.index+m[0].length;
        if(direct && p>=direct.start)break;
        if(requireParens && !/[)）]$/.test(m[0]))continue;
        for(let i=1;i<24;i++){
          const token=member.exec(plainNoSup.slice(p,p+48));
          if(!token || requireParens && !token[2])break;
          p+=token[0].length;
          if(/^\s*(?:[%％°℃]|(?:[kMG]?Hz|[nμµcm]?m|[mk]?s|K|[km]?eV|[km]?Pa|dB|wt|at|mol|h)\b)/i.test(plainNoSup.slice(p,p+24)))break;
          if((token[2]||token[3])===num){
            const hit=takeMatch(p-token[1].length,p);
            if(hit)return hit;
          }
        }
      }
      return direct;
    }
    // A single digit in a display-math link is not a bibliography
    // citation. Accept an explicit equation label or the last member
    // of a labelled equation range. Never link an exponent, a list
    // item or a square-bracketed reference with the same digits.
    const display=/^[DG]:(?:S:|\/)(?:[a-z0-9][a-z0-9_.-]{0,60}-disp-|deqn)(\d{1,7})$/i.exec(signature);
    const number=display && rawAnchor.match(/^(?:\d{1,4}|[–—−-]\s*[(（]\d{1,4}[)）])[.,;:]?$/);
    if (number) {
      const printed=rawAnchor.match(/\d+/)[0];
      if (!+printed || +printed!==+display[1]) return null;
      const head="(?:公式|方程式?|式|\\b(?:Eqs?\\.?|Equations?|Formulas?))";
      const id="[（(]\\s*"+printed+"\\s*[)）]";
      const direct=/^[–—−-]/.test(rawAnchor)?null:find(new RegExp(head+"\\s*"+id,"gi"));
      return series(head,printed,direct,true);
    }
    if(citationEnds && citationEnds.length===2 && citationEnds.includes(rawAnchor)){
      for(const m of plainNoSup.matchAll(/(?:参考文献|文献|文獻|References?|Refs?\.?)\s*(\d{1,4})\s*(?:至|到|through|to|[–−—-])\s*(\d{1,4})(?!\d|\.\d)/gi)){
        if(m[1]!==citationEnds[0] || m[2]!==citationEnds[1])continue;
        const at=m.index+(rawAnchor===m[1]?m[0].indexOf(rawAnchor):m[0].lastIndexOf(rawAnchor));
        const hit=takeMatch(at,at+rawAnchor.length);
        if(hit)return hit;
      }
    }
    // A printed "References 24 through 26" may have separate links
    // on its end points. Never bind one to a number in a measurement.
    const refName=/^[DG]:(?:S:|\/)(?:l?CR|l?bib|ref)(\d{1,4})$/i.exec(signature);
    if(refName && /^\d{1,4}$/.test(rawAnchor) && +refName[1]===+rawAnchor &&
        /^(?:references?|through|refs?\.?|to)$/i.test(prevWord)){
      for(const m of plain.matchAll(/(?:参考文献|文献|References?|Refs?\.?)\s*(\d{1,4})\s*(?:至|到|through|to|[–−—-])\s*(\d{1,4})(?!\d)/gi)){
        const k=m[1]===rawAnchor ? m[0].indexOf(rawAnchor) : m[2]===rawAnchor ? m[0].lastIndexOf(rawAnchor) : -1;
        if(k<0)continue;
        const s=m.index+k,hit=takeMatch(s,s+rawAnchor.length);
        if(hit)return hit;
      }
    }
    const note=rawAnchor.match(/^Footnote ([A-Za-z])$/);
    if(note){
      const only=supRanges.filter(r=>r.text===note[1]);
      return only.length===1?takeMatch(only[0].start,only[0].end):null;
    }
    const panel=rawAnchor.match(/^Panel ([A-Za-z])$/);
    if(panel)return find(new RegExp("(?:图|圖|Fig(?:ure)?s?\\.?)\\s*\\d+[a-z]\\s*[–—−-]\\s*("+panel[1]+")(?![a-z])","gi"),1);
    if(/^(?:Supporting\s*Information|Supplementary\s*(?:Information|Material))[.,]?$/i.test(rawAnchor))
      return find(/(?:支持信息|补充(?:材料|资料|信息)|Supporting\s*Information|Supplementary\s*(?:Information|Material))/gi);
    const supp=rawAnchor.match(/^Supplementary\s*Fig(?:ure)?\.?\s*(S\d+[a-z]?)[.,]?$/i);
    if(supp)return find(new RegExp("(?:补充图|附图|图|Supplementary\\s*Figure)\\s*"+supp[1]+"(?![0-9a-z])","gi"));
    const endpoint=/^Figs\. (\d{1,4})([a-z])–\1([a-z])$/.exec(rawAnchor);
    if(endpoint){
      const [,n,a,b]=endpoint;
      return find(new RegExp("(?:图|圖|Fig(?:ure)?s?\\.?)\\s*"+n+"\\s*"+a+
        "\\s*[–—−-]\\s*("+n+"\\s*"+b+")(?![a-z])","gi"),1);
    }
    const reaction=/^Reactions?\s*\(\s*(\d{1,4})\s*\)[.,;:]?$/i.exec(rawAnchor);
    if(reaction)return find(new RegExp("(?:反应式?|Reactions?)\\s*[（(]\\s*"+reaction[1]+"\\s*[)）]","gi")) ||
      series("(?:反应式?|Reactions?)",reaction[1]);
    const scheme=rawAnchor.match(/^(Scheme|Reaction|Refs?\.?)\s*(S?\d{1,4})[.,;:]?$/i);
    if(scheme){
      const head=/^Scheme/i.test(scheme[1])?"(?:图式|圖式|方案|示意图|示意圖|Scheme)":
        /^Reaction/i.test(scheme[1])?"(?:反应式?|Reaction)":"(?:文献|Refs?\\.?)";
      const hit=find(new RegExp(head+"\\s*[（(]?"+scheme[2]+"(?!\\d)[)）]?","gi"));
      if(hit || !/^Ref/i.test(scheme[1]))return hit;
      rawAnchor=scheme[2];
    }
    // A single link may cover a pair of equations. Both printed numbers
    // must agree; do not extend it through intervening prose.
    const pair=rawAnchor.match(/^(?:Eqs?\.?\s*)?\((\d{1,4})\)a?\s*(?:and|&|,)\s*\(?\s*\((\d{1,4})\)[.,;]?$/i);
    if(pair){
      const item=n=>"(?:公式|式|Eqs?\\.?)?\\s*[（(]"+n+"[)）]";
      return find(new RegExp(item(pair[1])+"\\s*(?:和|与|、|及|and|&)\\s*"+item(pair[2]),"gi"));
    }

    // Context-promoted bare figure/table/eq anchors (e.g. MDPI "1a" preceded by "Figure")
    if (prevWord && /^(?:figs?(?:ures?)?\.?|schemes?|plates?|tables?|eqs?\.?)$/i.test(prevWord) &&
        /^(?:S?\d+[a-z]?|[IVX]+)(?:[a-z]|[.,)]|$)/i.test(rawAnchor)) {
      const promoted = matchLinkInTranslation(prevWord + " " + rawAnchor, translatedText, usedRanges, "");
      if (promoted) return promoted;
    }

    // Strategy 4 (checked before bare singleNum when explicit Fig/Table/Eq/Sec prefix): Cross-references
    const cleanRef = rawAnchor.replace(/^[(（[\[]+/, "").replace(/[\s,.;:()（）[\]]+$/, "");
    // Appendix panels are distinct from main figures, labels in the
    // bibliography, and powers of ten. Use a printed media name and the
    // same letter, punctuation and number on both sides of the translation.
    const appendix=cleanRef.match(/^(fig(?:ure)?s?\.?|tables?|eq(?:uation)?s?\.?|reactions?)\s*\(?([A-Z])([.-]?)(\d{1,4})([a-z]?)$/i);
    if(appendix&&appendix[2].toUpperCase()!=="S"){
      const [,type,letter,sep,num,panel]=appendix;
      const prefix=/^fig/i.test(type)?"(?:附?[图圖]|Fig(?:ure)?s?\\.?)":/^tab/i.test(type)?"(?:附?表|Tables?)":
        /^rea/i.test(type)?"(?:反[应應]式?|Reactions?)":"(?:公式|方程式?|式|Eq(?:uation)?s?\\.?)";
      const code=letter+(sep==="."?"\\.":sep==="-"?"[\\-−–]":"")+num+panel;
      return find(new RegExp(prefix+"\\s*(?:[（(]"+code+"[)）]|"+code+"(?![A-Za-z0-9]|\\.\\d))","gi"));
    }
    const subfigure=cleanRef.match(/^(\d{1,4})\s*\(\s*([a-z])$/i);
    if(subfigure){
      const token=subfigure[1]+"\\s*[（(]"+subfigure[2]+"[）)]";
      return find(new RegExp("(?<!\\d)"+token,"gi"));
    }
    const figM = cleanRef.match(/^(?:figs?(?:ures?)?\.?|schemes?|plates?)\s*(S?\d+)(?:\s*\(?([a-z](?![a-z])(?:\s*[-–—−,，、&]\s*\(?[a-z](?![a-z])\)?)*)\)?)?/i);
    if (figM) {
      const num = figM[1];
      const sub = (figM[2] || "").replace(/[()]/g, "").trim();
      const subPat = sub
        ? `(?:\\s*${sub.split(/\s*[-–—−,，、&]+\s*/).map(s => `[（(]?${s}[)）]?`).join("\\s*[-–—−,，、和与&]?\\s*")})`
        : "";
      const head="(?:图|圖|Fig(?:ure)?s?\\.?|Scheme|Plate)\\s*"+num+"(?!\\d)";
      if(subPat){
        const exact=find(new RegExp(head+subPat,"gi"));
        if(exact)return exact;
        // A provider may have retained the number but omitted the panel.
        // Never spend a link intended for panel B on a printed panel A.
        return find(new RegExp(head+"(?!\\s*[（(]?[a-z](?![a-z]))","gi"));
      }
      return series("(?:图|圖|Fig(?:ure)?s?\\.?)",num,find(new RegExp(head,"gi")));
    }
    const tblM = cleanRef.match(/^tables?\s*(S?\d+|[IVX]+)/i);
    if (tblM) {
      const rawNum = tblM[1];
      const arabic = romanMap.get(rawNum.toLowerCase());
      const numAlt = arabic ? `(?:${rawNum}(?![IVX])|${arabic}(?!\\d))` : `${rawNum}(?!\\d)`;
      const re = new RegExp(`(?:表|Tables?)\\s*${numAlt}`, "gi");
      const hit=series("(?:表|Tables?)",arabic || rawNum,find(re));
      if(hit)return hit;
    }
    const eqRange=rawAnchor.match(/^(?:eqs?\.?|formula)\s*\((\d{1,4})\)\s*[-–—−]\s*\((\d{1,4})\)[,.:;]?$/i);
    if(eqRange){
      const hit=find(new RegExp("(?:公式|式|Eqs?\\.?)\\s*[（(]"+eqRange[1]+"[)）]\\s*(?:[-–—−]|至|到)\\s*[（(]"+eqRange[2]+"[)）]","gi"));
      if(hit)return hit;
    }
    const eqM = cleanRef.match(/^(?:eqs?\.?|formula)\s*\(?(\d+[a-z]?)\)?/i);
    if (eqM) {
      const re = new RegExp("(?:公式|式|Eqs?\\.?|formula)\\s*[（(]?"+eqM[1]+"(?!\\d)[)）]?", "gi");
      return series("(?:公式|方程式?|式|Eqs?\\.?)",eqM[1],find(re)) ||
        find(new RegExp("[（(]"+eqM[1]+"[）)]","gi"));
    }
    // A single PDF annotation can cover two section numbers. Do not
    // let a decimal elsewhere (e.g. 3.2 GHz) consume the link.
    const sections=cleanRef.match(/^sec(?:tion)?s\.?\s*(\d+(?:\.\d+){0,3})\s*(?:and|&|,)\s*(\d+(?:\.\d+){0,3})$/i);
    if(sections){
      const [a,b]=sections.slice(1).map(n=>n.replace(/\./g,"\\."));
      return find(new RegExp("(?:第\\s*"+a+"\\s*节?\\s*(?:和|与|及|、|，)\\s*第?\\s*"+b+"\\s*节|Sections?\\s*"+a+"\\s*(?:and|&|,)\\s*(?:Section\\s*)?"+b+"(?![\\d.]))","gi"));
    }
    const secM = cleanRef.match(/^sec(?:tion)?s?\.?\s*(\d+(?:\.\d+)*)$/i);
    if (secM) {
      // Preserve order when a section is cited first in a list and
      // again on its own. A list uses one prefix and one suffix, so
      // only the ink of each member belongs to its own destination.
      const esc = secM[1].replace(/\./g, "\\.");
      const candidates=[];
      const lists=/(?:第\s*\d{1,4}(?:\.\d{1,3}){0,3}(?:\s*(?:、|[,，]|和|与|及|或|至|[–—-])\s*(?:第\s*)?\d{1,4}(?:\.\d{1,3}){0,3}){1,20}\s*[节節章]|(?:Sections|Secs\.)\s+\d{1,4}(?:\.\d{1,3}){0,3}(?:\s*(?:,?\s+and\s+|,|&|[–—-])\s*\d{1,4}(?:\.\d{1,3}){0,3}){1,20}(?![\d.]|\s*(?:Hz|GHz|MHz|K|dB|°|%)))/giu;
      for(const list of plainNoSup.matchAll(lists)){
        for(const m of list[0].matchAll(/\d+(?:\.\d+)*/gu)){
          if(m[0]!==secM[1])continue;
          const at=list.index+m.index;
          candidates.push([at,at+m[0].length]);
        }
      }
      const re=new RegExp("(?:第\\s*"+esc+"\\s*[节節章]|(?:Section|Sec\\.)\\s*"+esc+"(?!\\d|\\.\\d))","gi");
      for(const m of plainNoSup.matchAll(re))candidates.push([m.index,m.index+m[0].length]);
      for(const [a,b]of candidates.sort((a,b)=>a[0]-b[0])){
        const hit=takeMatch(a,b);
        if(hit)return hit;
      }
      return null;
    }

    // Strategy 1: Single numeric citation (e.g. "12", "[12]", "1,", "2)", "3-", "-5)", "32]")
    const singleNum = rawAnchor.match(/^\s*([\[(（,;.\-–—−]?)\s*(\d{1,4})\s*([\])）,;.\-–—−]?)\s*$/);
    if (singleNum) {
      const num = singleNum[2];
      const hadBrackets = /[\[(（]/.test(singleNum[1]) && /[\])）]/.test(singleNum[3]);
      const hadParens = /[（(]/.test(singleNum[1]) || /[)）]/.test(singleNum[3]);
      const numRE = new RegExp(`(?<!\\d)${num}(?!\\d)`);

      // In the same sentence, equation (5) and reference [5] are two
      // different targets. A complete parenthesized anchor cannot occupy
      // a square-bracketed number or an exponent while looking for (5).
      if(hadBrackets && hadParens){
        for(const m of plainNoSup.matchAll(/[（(]\s*(\d{1,4})\s*[)）]/g)){
          if(m[1]!==num)continue;
          const hit=takeMatch(m.index,m.index+m[0].length);
          if(hit)return hit;
        }
        for(const m of plainNoSup.matchAll(/(?:公式|式|Eqs?\.?)\s*(\d{1,4})(?!\d)/gi)){
          if(m[1]!==num)continue;
          const hit=takeMatch(m.index,m.index+m[0].length);
          if(hit)return hit;
        }
        return null;
      }

      if (hadBrackets && !hadParens) {
        for (const m of plain.matchAll(/[\[［【]\s*(\d+)\s*[\]］】]/g)) {
          if (m[1] !== num) continue;
          const hit = takeMatch(m.index, m.index + m[0].length);
          if (hit) return hit;
        }
      }

      // 1a. Bracketed numeric citation spans: [12], [10, 12], [3-5]
      for (const bm of plain.matchAll(/[\[［【]\s*\d+(?:\s*[,，、–—−-]\s*\d+)*\s*[\]］】]/g)) {
        const inner = bm[0];
        const nm = numRE.exec(inner);
        if (!nm) continue;
        const onlyThis = inner.replace(/[\[\]［］【】\s]/g, "") === num;
        const s = onlyThis && hadBrackets ? bm.index : bm.index + nm.index;
        const e = onlyThis && hadBrackets ? bm.index + inner.length : s + num.length;
        const hit = takeMatch(s, e);
        if (hit) return hit;
      }

      // 1b. Superscript numeric spans: <sup>12</sup>, <sup>20)</sup>, <sup>3-5)</sup>
      for (const sup of supRanges) {
        if (!/^[\[\]()（）\d\s,，、–—−-]+$/.test(sup.text)) continue;
        const nm = numRE.exec(sup.text);
        if (!nm) continue;
        const s = sup.start + nm.index;
        const hit = takeMatch(s, s + num.length);
        if (hit) return hit;
      }

      // 1c. Parenthesized (12) / （12） / 12) when original anchor had parens
      if (hadParens) {
        const parenRE = new RegExp(`[（(]?\\s*(?:\\d+\\s*[,，–—−-]\\s*)*(${num})(?:\\s*[,，–—−-]\\s*\\d+)*\\s*[)）]`, "g");
        for (const pm of plain.matchAll(parenRE)) {
          const offset = pm[0].indexOf(pm[1]);
          const s = pm.index + offset;
          const hit = takeMatch(s, s + num.length);
          if (hit) return hit;
        }
      }

      // 1d. Named reference parentheticals: (Ref 1, 2), (Refs. 3-5), （参考文献 1, 2）, （文献 17）
      for (const rm of plain.matchAll(/[（(]\s*(?:Refs?\.?|参考文献|文献)\s*\d+(?:\s*[,，、–—−-]\s*\d+)*\s*[)）]/gi)) {
        const nm = numRE.exec(rm[0]);
        if (!nm) continue;
        const s = rm.index + nm.index;
        const hit = takeMatch(s, s + num.length);
        if (hit) return hit;
      }
      return null;
    }

    // Strategy 2: Multi-number citation (e.g. "[12, 13]", "12–15", "1,2)")
    const multiNum = rawAnchor.match(/^\s*[\[（(]?\s*(\d+(?:\s*[,，、–—−-]\s*\d+)+)\s*[\]）).,;]*\s*$/);
    if (multiNum) {
      const norm = s => s.replace(/[–—−-]/g, "-").replace(/[,，、]\s*/g, ",").replace(/\s+/g, "");
      const target = norm(multiNum[1]);
      for (const bm of plain.matchAll(/[\[［【]\s*\d+(?:\s*[,，、–—−-]\s*\d+)+\s*[\]］】]/g)) {
        if (norm(bm[0].slice(1, -1)) === target) {
          const hit = takeMatch(bm.index, bm.index + bm[0].length);
          if (hit) return hit;
        }
        // Ranges in [1–4,6,7] may be separate hyperlinks. Reserve
        // exactly the matching range, leaving both other numbers free.
        if(/^\d+-\d+$/.test(target) && !/^\[.*\]$/.test(rawAnchor)){
          for(const part of bm[0].matchAll(/\d+\s*[–—−-]\s*\d+/g)){
            if(norm(part[0])!==target)continue;
            const start=bm.index+part.index, hit=takeMatch(start,start+part[0].length);
            if(hit)return hit;
          }
        }
      }
      for (const sup of supRanges) {
        if (norm(sup.text.replace(/[()（）\[\]]/g, "")) === target) {
          const hit = takeMatch(sup.start, sup.end);
          if (hit) return hit;
        }
      }
      const nums = target.split(",");
      if (nums.length >= 2 && nums.every(n => /^\d+$/.test(n))) {
        const splitRE = new RegExp(nums.map(n => `[\\[［【]\\s*${n}\\s*[\\]］】]`).join("(?:\\s*[,，、]\\s*|\\s*)"), "g");
        for (const sm of plain.matchAll(splitRE)) {
          const hit = takeMatch(sm.index, sm.index + sm[0].length);
          if (hit) return hit;
        }
      }
      for (const rm of plain.matchAll(/[（(]\s*(?:Refs?\.?|参考文献|文献)\s*(\d+(?:\s*[,，、–—−-]\s*\d+)*)\s*[)）]/gi)) {
        if (norm(rm[1]) === target) {
          const hit = takeMatch(rm.index, rm.index + rm[0].length);
          if (hit) return hit;
        }
      }
      return null;
    }

    // Strategy 3: Author-year citation (e.g. "(Smith et al., 2020)")
    const yearMatch = rawAnchor.match(/\b((?:19|20)\d{2}[a-z]?)\b/i);
    if (yearMatch) {
      const year = yearMatch[1];
      const words = rawAnchor.match(/([A-Z][\p{L}'-]{1,24})/gu) || [];
      const surname = words.find(w => !/^(?:In|See|Refs?|Cf|And|The|For|From|By|As|At|To|On|Of)$/i.test(w)) || words[0] || "";
      const candidates = [];
      const suffix=/\b(?:19|20)\d{2}([–−-]\d{2})\b/i.exec(rawAnchor)?.[1];
      const yearRE = new RegExp(`(?<!\\d)${year.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\da-z])`, "gi");
      for (const ym of plain.matchAll(yearRE)) {
        if (overlapsUsed(ym.index, ym.index + ym[0].length)) continue;
        const prefix = plain.slice(Math.max(0, ym.index - 40), ym.index);
        let s = ym.index, e = ym.index + ym[0].length;
        if(suffix && /^[–−-]/.test(plain.slice(e)) && plain.slice(e+1,e+3)===suffix.slice(1) &&
           !/\d/.test(plain[e+3]||""))e+=3;
        let score = 0;
        if (surname) {
          const idx = prefix.toLowerCase().lastIndexOf(surname.toLowerCase());
          if (idx >= 0) {
            score += 10;
            s = Math.max(0, ym.index - 40) + idx;
          }
        }
        if (/(?:等人|等|et\s+al\.?)/i.test(prefix)) score += 3;
        if ((s > 0 && (plain[s - 1] === "(" || plain[s - 1] === "（")) &&
            (plain[e] === ")" || plain[e] === "）")) {
          s--;
          e++;
        }
        if(!overlapsUsed(s,e))candidates.push({ start: s, end: e, score });
      }
      if (candidates.length) {
        candidates.sort((a, b) => b.score - a.score || a.start - b.start);
        return { start: candidates[0].start, end: candidates[0].end };
      }
    }

    // Strategy 5: Literal / URL / DOI match
    if (rawAnchor.length >= 3) {
      const lowerPlain = plain.toLowerCase();
      const lowerNeedle = rawAnchor.toLowerCase();
      let from = 0;
      while (from < lowerPlain.length) {
        const idx = lowerPlain.indexOf(lowerNeedle, from);
        if (idx < 0) break;
        const hit = takeMatch(idx, idx + rawAnchor.length);
        if (hit) return hit;
        from = idx + 1;
      }
    }
    return null;
  }

  function readRect(annot) {
    const { PDFName, PDFArray, PDFNumber } = PDFLib;
    const arr = annot.lookupMaybe(PDFName.of("Rect"), PDFArray);
    if (!arr || arr.size() !== 4) return null;
    const nums = [];
    for (let i = 0; i < 4; i++) {
      const v = arr.lookup(i);
      if (!(v instanceof PDFNumber)) return null;
      nums.push(v.asNumber());
    }
    return nums;
  }

  function buildValidDestinations(doc) {
    const { PDFName, PDFArray, PDFDict, PDFRef, PDFNumber, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const pageRefs = new Set();
    const namedDests = new Map();
    if (!doc || typeof doc.getPages !== "function") return { pageRefs, namedDests };
    for (const p of doc.getPages()) {
      if (p?.ref) pageRefs.add(String(p.ref));
    }
    const resolveDestArray = obj => {
      if (!obj) return null;
      let target = obj;
      if (target instanceof PDFDict) target = target.lookup(n("D"));
      if (!(target instanceof PDFArray) || target.size() < 1) return null;
      const p0 = target.get(0);
      if (p0 instanceof PDFRef) return pageRefs.has(String(p0)) ? target : null;
      if (p0 instanceof PDFNumber) {
        const idx = p0.asNumber();
        return idx >= 0 && idx < pageRefs.size ? target : null;
      }
      return null;
    };
    const destDict = doc.catalog?.lookupMaybe?.(n("Dests"), PDFDict);
    if (destDict) {
      for (const [k] of destDict.entries()) {
        const key = typeof k.decodeText === "function" ? k.decodeText() : String(k).replace(/^\//, "");
        const arr = resolveDestArray(destDict.lookup(k));
        if (key && arr) namedDests.set(key, arr);
      }
    }
    const namesDict = doc.catalog?.lookupMaybe?.(n("Names"), PDFDict);
    const destTree = namesDict?.lookupMaybe?.(n("Dests"), PDFDict);
    if (destTree) {
      const visited = new Set();
      const walk = node => {
        if (!node || visited.has(node)) return;
        visited.add(node);
        const pairs = node.lookupMaybe(n("Names"), PDFArray);
        if (pairs) {
          for (let i = 0; i + 1 < pairs.size(); i += 2) {
            const kObj = pairs.lookup(i);
            const key = (kObj instanceof PDFString || kObj instanceof PDFHexString) ? kObj.decodeText() : "";
            const arr = resolveDestArray(pairs.lookup(i + 1));
            if (key && arr) namedDests.set(key, arr);
          }
        }
        const kids = node.lookupMaybe(n("Kids"), PDFArray);
        if (kids) {
          for (let i = 0; i < kids.size(); i++) walk(kids.lookupMaybe(i, PDFDict));
        }
      };
      walk(destTree);
    }
    return { pageRefs, namedDests };
  }

  function hasValidTarget(annot, docInfo) {
    const { PDFName, PDFDict, PDFArray, PDFRef, PDFNumber, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const validDest = val => {
      if (!val) return false;
      if (val instanceof PDFArray) {
        if (val.size() < 1) return false;
        if (!docInfo) return true;
        const p0 = val.get(0);
        if (p0 instanceof PDFRef) return docInfo.pageRefs.has(String(p0));
        if (p0 instanceof PDFNumber) return p0.asNumber() >= 0 && p0.asNumber() < docInfo.pageRefs.size;
        return false;
      }
      if (val instanceof PDFString || val instanceof PDFHexString) {
        const key = val.decodeText();
        if (!key) return false;
        return !docInfo || docInfo.namedDests.has(key);
      }
      if (val instanceof PDFName) {
        const key = typeof val.decodeText === "function" ? val.decodeText() : String(val).replace(/^\//, "");
        if (!key) return false;
        return !docInfo || docInfo.namedDests.has(key);
      }
      return false;
    };
    if (annot.has(n("Dest"))) return validDest(annot.lookup(n("Dest")));
    const act = annot.lookupMaybe(n("A"), PDFDict);
    if (!act) return false;
    const s = String(act.get(n("S")));
    if (s === "/URI") {
      const uriObj = act.lookup(n("URI"));
      const uri = (uriObj instanceof PDFString || uriObj instanceof PDFHexString) ? uriObj.decodeText().trim() : "";
      return !!uri && !/^https?:\/\/sfb\.invalid\//i.test(uri);
    }
    if (s === "/GoTo") return validDest(act.lookup(n("D")));
    if (s === "/GoToR") return act.has(n("F")) && act.has(n("D"));
    return s === "/Named" || s === "/Launch";
  }

  function destSignature(annot) {
    const { PDFName, PDFDict, PDFArray, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    try {
      const ser = v => {
        if (!v) return "";
        if (v instanceof PDFString || v instanceof PDFHexString) return "S:" + v.decodeText();
        if (v instanceof PDFArray) return "Arr:" + v.toString();
        return String(v);
      };
      const rawDest = annot.lookup(n("Dest"));
      if (rawDest) return "D:" + ser(rawDest);
      const act = annot.lookup(n("A"));
      if (!(act instanceof PDFDict)) return "";
      const s = String(act.get(n("S")));
      if (s === "/URI") return "U:" + ser(act.lookup(n("URI")));
      if (s === "/GoTo" || s === "/GoToR") return "G:" + ser(act.lookup(n("D")));
      return "A:" + s;
    } catch {
      return "";
    }
  }

  function isCaptionBlock(plainText) {
    const t = String(plainText || "").trim();
    if (!/^(?:图|圖|表|Fig(?:ure)?\.?|Table|Scheme|Plate)\s*(?:S?\d+|[IVX]+)/i.test(t)) return false;
    if (/^(?:图|圖|表)\s*(?:S?\d+|[IVX]+)(?:\s*[（(]?[a-z][)）]?)?\s*(?:显示|表明|给出|展示|对比|比较|总结|说明|描述|绘制|列出|揭示|证实|反映|呈现|证明|报告|中|为|是|的)/i.test(t)) return false;
    const m=t.match(mediaLabel);
    if(m && !m[3] && mediaProse.test(m[4].trim()))return false;
    // A panel suffix can be attached to the number ("Fig. 2b shows").
    const panel=!m && t.match(/^(?:Fig(?:ure)?\.?|Table)\s*(?:S?\d+|[IVX]+)\s*\(?[a-z]\)?\s+(.+)/i);
    if(panel && mediaProse.test(panel[1]))return false;
    return true;
  }

  function captionLeadEnd(block, dispRect, placedText) {
    const srcPlain = FulltextText.plain(block?.text || "");
    const dstPlain = FulltextText.plain(placedText || "");
    if (!isCaptionBlock(srcPlain) && !isCaptionBlock(dstPlain)) return 0;
    const m = dstPlain.match(/^(?:图|圖|表|图式|圖式|方案|示意图|示意圖|Fig(?:ure)?s?\.?|Tables?|Schemes?|Plates?|Charts?)\s*(?:S?\d+|[IVX]+)(?:\s*[（(]?[a-z][)）]?)?[.:：,，|\s]?/i);
    if (!m) return 0;
    const firstLine = block?.lines?.[0];
    if (!firstLine?.rect || !Array.isArray(dispRect)) return 0;
    const em = block.size || firstLine.size || Math.max(1, firstLine.rect[3] - firstLine.rect[1]);
    const srcM = srcPlain.match(/^(?:Fig(?:ure)?s?\.?|Tables?|Schemes?|Plates?|Charts?)\s*(?:S?\d+|[IVX]+)(?:\s*\(?[a-z]\)?)?[.:|]?/i);
    const leadRight = firstLine.rect[0] + Math.max(3.5, (srcM ? srcM[0].length * 0.62 : 5.5)) * em;
    const onFirstLineLead = dispRect[1] < firstLine.rect[3] - 0.15 * em && dispRect[0] < leadRight;
    return onFirstLineLead ? 0 : m[0].length;
  }

  // A short heading may be the entire anchor of an internal navigation
  // link. Its translation often shares no verbatim words with the source.
  function wholeHeadingRange(block, translated, rect) {
    if (block.lines?.length !== 1 || block.isEquationBlock ||
        (block.flowGroup && block.flowGroup.parts?.length !== 1)) return null;
    const line = block.lines[0];
    if (!(line.contentsEntry || line.bold || line.printBold || block.bold || block.size >= 11) || !line.rect || line.equation) return null;
    const [x,y,r,b] = line.rect;
    const text = FulltextText.plain(translated);
    if (!text.trim() || text.length > 100 || rectOverlapArea(rect,line.rect) < Math.max(1,(r-x)*(b-y))*.8) return null;
    return { start:0, end:text.length };
  }

  // A multi-line publisher title often has one annotation per line and
  // sometimes another per subscript. Treat them as a single anchor
  // only if every printed glyph is covered by the same original URL.
  function linkedTitle(block,entries,height) {
    const lines=block.lines,first=entries[0];
    if(!lines?.length || lines.length>5 || entries.length>48 || block.rotation || block.tableCell ||
       block.isEquationBlock || block.flowGroup && block.flowGroup.parts?.length!==1 ||
       !/^U:S:https?:\/\/[^\s/]+(?:\/\S*)?$/i.test(first?.sig) ||
       !entries.every(e=>e.valid && e.sig===first.sig))return false;
    const [x,y,r,b]=block.rect,em=block.size||0;
    const text=FulltextText.plain(block.text||"").trim();
    if(!(height>0 && y<height*.49 && em>=7 && text.length>=15 && text.length<=390) ||
        /(?:https?:|www\.|@|^10\.\d+\/|^[([]\d|[.;!?]$)/i.test(text) ||
        /^(?:fig(?:ure)?|table|scheme|eq(?:uation)?)\.?\s*S?\d/i.test(text) ||
        !/[a-z]{3,}\s/i.test(text))return false;
    const heading=em>=11 || block.bold || block.ai?.role==="doc_title";
    const shortLabel=lines.length===1 && text.length<=100 && !/[,:;=]/.test(text) &&
      /^[A-Z][\p{L}-]*\s+(?:[\p{L}-]+\s+){0,5}(?:in|of|on|for|and|with)\s+/u.test(text);
    if(!heading && !shortLabel)return false;
    if(entries.some(({dispRect:[l,t,R,B]})=>l<x-em || R>r+em || t<y-em*.75 || B>b+em*.75))return false;
    return lines.every(l=>{
      if(l.equation || l.ocr || l.identifier || l.tableCell || !l.glyphBoxes?.length)return false;
      const glyphs=l.glyphBoxes.filter(g=>String(g[0]).trim());
      return glyphs.length && glyphs.every(([,x,y,r,b])=>entries.some(({dispRect:[L,T,R,B]})=>
        (x+r)/2>=L-.2 && (x+r)/2<=R+.2 && (y+b)/2>=T-.2 && (y+b)/2<=B+.2));
    });
  }

  // The same number can occur inside a different citation in a neighbouring
  // column. When the original was a complete bracketed token, a whole-token
  // match outranks a partial local hit, even across a page boundary.
  function exactCitation(anchor,text) {
    const norm=s=>s.replace(/[\s]/g,"").replace(/[，、]/g,",").replace(/[–—−]/g,"-")
      .replace(/[［【]/g,"[").replace(/[］】]/g,"]");
    const token=norm(anchor).replace(/[.,;:。；，]+$/,"");
    return /^\[\d+(?:[,-]\d+)*\]$/.test(token) && norm(FulltextText.plain(text)).includes(token);
  }

  // A sentence that crosses a page can be placed entirely on either
  // side. Reserve local occurrences first (the same citation may recur
  // several times), then move only unmatched anchors inside this group.
  function authorYear(anchor) {
    return /^(\p{Lu}[\p{L}’'-]{1,35})\s+et\s+al\.?\s*[,（(]?\s*((?:19|20)\d{2}[a-z]?)[）).,;]*$/u.exec(anchor);
  }
  function distributeCitations(parts,texts,anchors) {
    const used=parts.map(()=>[]), moved=[], unmatched=[];
    const take=(a,j)=>{
      const hit=matchLinkInTranslation(a.text,texts[j],used[j],a.prevWord,a.signature,a.citationEnds);
      if(!hit)return false;
      // A year elsewhere in this paragraph is insufficient evidence of
      // a citation. Both the surname and the year must travel together.
      const named=authorYear(a.text);
      if(named){
        const span=FulltextText.plain(texts[j]).slice(hit.start,hit.end);
        if(!span.includes(named[1]) || !span.includes(named[2]))return false;
      }
      used[j].push([hit.start,hit.end]);
      if(a.continuation || parts[j].number!==parts[a.from].number)moved.push({anchor:a,to:j,range:hit});
      return true;
    };
    for(const a of anchors) {
      const elsewhere=!exactCitation(a.text,texts[a.from]) && texts.some(t=>exactCitation(a.text,t));
      if(elsewhere || !take(a,a.from))unmatched.push(a);
    }
    for(const a of unmatched){
      const from=parts[a.from].number;
      const order=parts.map((_,i)=>i).sort((i,j)=>
        Number(exactCitation(a.text,texts[j]))-Number(exactCitation(a.text,texts[i])) ||
        Math.abs(parts[i].number-from)-Math.abs(parts[j].number-from));
      order.some(j=>take(a,j));
    }
    return moved;
  }

  // Moving a whole sentence to a neighbouring page must also move
  // explicit section and appendix anchors. A naked decimal in a graph
  // is not a section. identifyAnchor requires a named destination or
  // an actual printed label, then the translated ink must still match.
  function relocatableLabel(text){
    return /^(?:sec(?:tion)?s?\.?\s*\d{1,4}(?:\.\d{1,3}){0,3}(?![\d.])|(?:fig(?:ure)?s?|tables?|schemes?|reactions?|eqs?|formula|refs?)\.?\s*\(?[A-Z]?[.-]?\d|\(\d{1,4}\)|\d{1,4}\([a-z]\)|Supporting\s*Information|Supplementary\s*(?:Material|Figure))/iu.test(text);
  }
  function flowCitations(pages,originals,docInfo) {
    const cache=new Map();
    function pageLinks(number) {
      if(cache.has(number))return cache.get(number);
      const {PDFName,PDFArray,PDFDict}=PDFLib;
      const n=k=>PDFName.of(k), layout=pages[number].layout;
      const links=originals[number].node.lookupMaybe(n("Annots"),PDFArray), entries=[];
      for(let i=0;i<(links?.size()||0);i++){
        const old=links.lookupMaybe(i,PDFDict);
        if(!old || String(old.get(n("Subtype")))!=="/Link" || !hasValidTarget(old,docInfo))continue;
        const action=String(old.lookupMaybe(n("A"),PDFDict)?.get(n("S")));
        const web=action==="/URI" && /^U:S:https?:\/\//i.test(destSignature(old));
        if(!web && !(old.has(n("Dest")) || action==="/GoTo"))continue;
        const rect=readRect(old);
        if(!rect)continue;
        const r=pdfToDisplayRect(rect,layout.transform);
        if(r[2]-r[0]<1.2 || r[3]-r[1]<1.2)continue;
        entries.push({rect:r,old,web,id:"C"+number+"_"+i});
      }
      cache.set(number,entries);
      return entries;
    }
    return ({parts},texts)=>{
      const cross=parts.some(p=>p.number!==parts[0].number);
      const mediaBreak=parts.length>1 && parts.some((p,i)=>/\b(?:fig(?:ure)?\.?|table)\s*$/i.test(p.text) &&
        /^\s*S\d{1,3}[a-z]?\b/i.test(parts[i+1]?.text||""));
      if(!cross && !mediaBreak)return;
      const anchors=[], seen=new Set(), partials=[];
      for(const [from,{number,block}] of parts.entries()){
        if(!block?.rect)continue;
        for(const a of pageLinks(number)){
          const [x,y,r,b]=a.rect;
          if(seen.has(a.id) || rectOverlapArea(a.rect,block.rect)<(r-x)*(b-y)*.30)continue;
          const info=extractAnchorContext(a.rect,block,pages[number].layout.lines);
          if(a.web){
            if(mediaBreak && /^(?:fig(?:ure)?\.?|table|S\d{1,3}[a-z]?)$/i.test(info.text))
              partials.push({...a,...info,from});
            continue;
          }
          if(!cross)continue;
          const signature=destSignature(a.old);
          const ctx=identifyAnchor(info,signature);
          if(/^(?:Supporting|Information)$/i.test(ctx.text)){
            partials.push({...a,...ctx,from});
            continue;
          }
          if(!authorYear(ctx.text) && !/^[\[.,;]?\s*\d{1,4}(?:\s*[,–−-]\s*\d{1,4})*[\].,;]?$/.test(ctx.text) &&
             !relocatableLabel(ctx.text))continue;
          anchors.push({...a,from,...ctx,signature});
          seen.add(a.id);
        }
      }
      // Only combine fragments with an identical target and an actual
      // break between the two words. "Information" by itself is not
      // evidence for a link to supplementary material.
      for(const a of partials){
        const j=a.from, dest=destSignature(a.old);
        if(a.web){
          // Paired web actions can straddle columns or pages, with only
          // "Figure" at the bottom and its label at the next column top.
          // Never turn an unlinked figure into an external link.
          const head=parts[j].text.match(/\b(fig(?:ure)?\.?|table)\s*$/i);
          const tail=parts[j+1]?.text.match(/^\s*(S\d{1,3}[a-z]?)\b/i);
          if(!head || !tail || a.text!==head[1])continue;
          const rest=partials.filter(b=>b.web && b.from===j+1 && b.text===tail[1] && destSignature(b.old)===dest);
          if(rest.length===1)anchors.push({...a,text:a.text+" "+tail[1],prevWord:"",continuation:rest[0]});
          continue;
        }
        if(!dest || !/^Supporting$/i.test(a.text) || !/\bSupporting\s*$/i.test(parts[j].text) ||
           !/^\s*Information\b/i.test(parts[j+1]?.text||""))continue;
        const rest=partials.find(b=>b.from===j+1 && /^Information$/i.test(b.text) && destSignature(b.old)===dest);
        if(rest)anchors.push({...a,text:"Supporting Information",continuation:rest});
      }
      for(const {anchor,to,range} of distributeCitations(parts,texts,anchors)){
        const block=parts[to].block;
        if(!block)continue;
        const source=parts[anchor.from].block;
        (source.outboundCitations??=new Set()).add(anchor.old);
        if(anchor.continuation){
          const other=parts[anchor.continuation.from].block;
          (other.outboundCitations??=new Set()).add(anchor.continuation.old);
        }
        (block.movedCitations??=[]).push({old:anchor.old,id:anchor.id,range,text:texts[to]});
      }
    };
  }

  // A target can legitimately be cited twice in a single figure caption.
  // Only join pieces of a wrapped link at adjacent line edges. In particular,
  // two self-contained reference numbers are never half of one link.
  function wrappedAnchor(prev,cur,block,lines) {
    const sample=prev.sampleRect||prev.dispRect, b=cur.dispRect;
    // A name can use one rectangle per word. Check the full preceding
    // line when the surname is followed by a year on the next one.
    const a=prev.mergedText && Math.abs(prev.dispRect[3]-sample[3])<.6 &&
      Math.abs(prev.dispRect[1]-sample[1])<.6 ? prev.dispRect:sample;
    const em=block.size || Math.max(a[3]-a[1],b[3]-b[1]);
    const dy=(b[1]+b[3]-a[1]-a[3])/2;
    if(dy<.48*em || dy>1.91*em || b[0]>=a[0])return false;
    const left=prev.mergedText || extractAnchorContext(a,block,lines).text;
    const right=extractAnchorContext(b,block,lines).text;
    if(/^\d+\s*\(\s*[a-z]\s*\)[,;.]?$/i.test(left) && /^\d+\s*\([a-z]/i.test(right))return false;
    const whole=s=>/^(?:\d{1,4}|\[[\d,\s–—−-]+\])[.,;:]?$/.test(s);
    if(whole(left) && whole(right))return false;
    if (/\[\d[\d,\s–—−-]*$/.test(left) && /^[\d,\s–—−-]+\]/.test(right))return true;
    const box=block.rect||block.box;
    return !!box && a[2]>=box[2]-em*3.5 && b[0]<=box[0]+em*3.5;
  }

  // A range dash is sometimes in a different font and outside both
  // clickable rectangles. Read it from the same printed line; never
  // manufacture a dash or combine adjacent independent citations.
  function splitRange(prev,cur,block,lines) {
    const a=prev.dispRect, b=cur.dispRect;
    if(prev.mergedText || b[0]<a[2] || b[0]-a[2]>1.5*(block.size||9) ||
       Math.abs(prev.cy-cur.cy)>.35*(block.size||9))return;
    const left=extractAnchorText(a,block,lines).trim(), right=extractAnchorText(b,block,lines).trim();
    if(!/^\[\s*\d[\d,\s]*$/.test(left) || !/^\d[\d,\s]*\]$/.test(right))return;
    const span=extractAnchorText([a[0],Math.min(a[1],b[1]),b[2],Math.max(a[3],b[3])],block,lines);
    const compact=s=>s.replace(/\s/g,"");
    const joined=compact(span);
    if(joined.replace(/[–—−-]/,"")===compact(left+right) && /[–—−-]/.test(joined))return span;
  }

  function planPageLinks(doc, source, twin, layout, replacements, mediaTargets, docInfo) {
    const { PDFName, PDFArray, PDFDict } = PDFLib;
    const n = val => PDFName.of(val);
    const annots = source.node.lookupMaybe(n("Annots"), PDFArray);
    const erasedReps = (replacements || []).filter(r =>
      !r.isEquation && !r.block?.isEquationBlock && Array.isArray(r.block?.rect));
    const textReps = erasedReps.filter(r => r.placed?.text && r.placed?.style);

    const staleNames = new Set();
    const pendingByRep = new Map();
    const synthByRep = new Map();
    const usedByRep = new Map();
    const linkRects = [], linkIssues = [];
    let synthSeq = 0;

    if (annots) {
      const entriesByRep = new Map();
      for (let i = 0; i < annots.size(); i++) {
        const old = annots.lookupMaybe(i, PDFDict);
        if (!old || String(old.get(n("Subtype"))) !== "/Link") continue;
        const pdfRect = readRect(old);
        if (!pdfRect) continue;
        const dispRect = pdfToDisplayRect(pdfRect, layout.transform);
        const w = dispRect[2] - dispRect[0], h = dispRect[3] - dispRect[1];
        const linkArea = Math.max(1, w * h);
        const cx = (dispRect[0] + dispRect[2]) / 2, cy = (dispRect[1] + dispRect[3]) / 2;
        const valid = hasValidTarget(old, docInfo);
        const staleKey = "bilingual-" + twin.ref.objectNumber + "-" + source.ref.objectNumber + "-" + i;

        // Strip degenerate sub-1.2pt margin anchors everywhere, and strip dead
        // unresolvable links outside replaced blocks too.
        if (w < 1.2 || h < 1.2) {
          staleNames.add(staleKey);
          continue;
        }

        let targetRep = null, bestOverlap = 0;
        for (const rep of erasedReps) {
          const br = rep.block.rect;
          const bx = rep.block.box || br;
          const ov = Math.max(rectOverlapArea(dispRect, br), rectOverlapArea(dispRect, bx));
          const inside = (cx >= br[0] - 2 && cx <= br[2] + 2 && cy >= br[1] - 2 && cy <= br[3] + 2) ||
            (cx >= bx[0] - 2 && cx <= bx[2] + 2 && cy >= bx[1] - 2 && cy <= bx[3] + 2);
          if ((ov / linkArea > 0.2 || inside) && ov >= bestOverlap) {
            bestOverlap = ov;
            targetRep = rep;
          }
        }
        if (!targetRep) {
          if (!valid) staleNames.add(staleKey);
          continue;
        }
        // Always remove old English-coordinate /Link from replaced (including emptied) blocks so ghost links never remain.
        staleNames.add(staleKey);

        // The target paragraph already reserved this exact annotation
        // on a different page. Do not attach it to another local number.
        if(targetRep.block.outboundCitations?.has(old))continue;
        if (!entriesByRep.has(targetRep)) entriesByRep.set(targetRep, []);
        entriesByRep.get(targetRep).push({
          linkIdx: i, old, dispRect, sampleRect: dispRect, cx, cy, targetRep, valid, sig: destSignature(old)
        });
      }

      for (const [targetRep, rawEntries] of entriesByRep) {
        const title=linkedTitle(targetRep.block,rawEntries,layout.height);
        const merged = [];
        for (const cur of title ? [rawEntries[0]] : rawEntries) {
          const prev = merged.at(-1);
          if (prev && cur.sig && prev.sig === cur.sig) {
            const range=splitRange(prev,cur,targetRep.block,layout.lines);
            const sameLineOverlap = Math.abs(cur.cy - prev.cy) < 6 &&
              cur.dispRect[0] <= prev.dispRect[2] + 4 && prev.dispRect[0] <= cur.dispRect[2] + 4;
            const wrappedNextLine = !sameLineOverlap && wrappedAnchor(prev,cur,targetRep.block,layout.lines);
            if (range || sameLineOverlap || wrappedNextLine) {
              const ctxPrev = extractAnchorContext(prev.dispRect, targetRep.block, layout.lines);
              const ctxCur = extractAnchorContext(cur.dispRect, targetRep.block, layout.lines);
              if(sameLineOverlap && !range && cur.dispRect[0]>prev.dispRect[2]+.25 &&
                [ctxPrev,ctxCur].every(c=>/^(?:\d{1,4}|\[\d{1,4}\])$/.test(c.text))){
                merged.push(cur);
                continue;
              }
              prev.mergedText = range || ((prev.mergedText || ctxPrev.text) + " " + ctxCur.text).trim();
              prev.mergedPrevWord = prev.mergedPrevWord || ctxPrev.prevWord;
              if (wrappedNextLine) prev.sampleRect = cur.dispRect;
              prev.dispRect = [
                Math.min(prev.dispRect[0], cur.dispRect[0]),
                Math.min(prev.dispRect[1], cur.dispRect[1]),
                Math.max(prev.dispRect[2], cur.dispRect[2]),
                Math.max(prev.dispRect[3], cur.dispRect[3])
              ];
              prev.cx = (prev.dispRect[0] + prev.dispRect[2]) / 2;
              prev.cy = (prev.dispRect[1] + prev.dispRect[3]) / 2;
              continue;
            }
          }
          merged.push(cur);
        }

        for (const entry of merged) {
          const ctxInfo = entry.mergedText
            ? { text: entry.mergedText, prevWord: entry.mergedPrevWord || "" }
            : extractAnchorContext(entry.dispRect, targetRep.block, layout.lines);
          const {text:anchorText,prevWord,citationEnds}=identifyAnchor(ctxInfo,entry.sig);
          if (!anchorText) continue;

          const mediaKey = mediaKeyFromText(anchorText) || (prevWord ? mediaKeyFromText(prevWord + " " + anchorText) : null);
          const repairTarget = !entry.valid && mediaKey ? mediaTargets?.get(mediaKey) : null;
          if (!entry.valid && !repairTarget) continue;

          const tryOrder = [];
          if (targetRep.placed?.text && targetRep.placed?.style) tryOrder.push(targetRep);
          if (targetRep.block?.flowGroup) {
            for (const r of textReps) {
              if (r !== targetRep && r.block?.flowGroup === targetRep.block.flowGroup) tryOrder.push(r);
            }
          }
          if(tryOrder.length>1)tryOrder.sort((a,b)=>
            Number(exactCitation(anchorText,b.placed.text))-Number(exactCitation(anchorText,a.placed.text)));

          let assigned=false;
          for (const rep of tryOrder) {
            const used = usedByRep.get(rep) || [];
            const leadEnd = rep === targetRep ? captionLeadEnd(rep.block, entry.sampleRect || entry.dispRect, rep.placed.text) : 0;
            const searchUsed = leadEnd > 0 ? [...used, [0, leadEnd]] : used;
            let match = title && rep===targetRep && !used.length ?
              {start:0,end:FulltextText.plain(rep.placed.text).length} :
              matchLinkInTranslation(anchorText, rep.placed.text, searchUsed, prevWord,entry.sig,citationEnds);
            if (!match && rep===targetRep && !used.length && rawEntries.length===1 && entry.valid &&
                (entry.old.has(n("Dest")) || String(entry.old.lookupMaybe(n("A"), PDFDict)?.get(n("S")))==="/GoTo")) {
              match = wholeHeadingRange(rep.block, rep.placed.text, entry.dispRect);
            }
            if (match) {
              used.push([match.start, match.end]);
              usedByRep.set(rep, used);
              const id = "L" + entry.linkIdx;
              const linkKey = "P" + entry.linkIdx;
              linkRects.push({ id, rect: entry.sampleRect || entry.dispRect });
              if (!pendingByRep.has(rep)) pendingByRep.set(rep, []);
              pendingByRep.get(rep).push({
                linkIdx: entry.linkIdx, id, linkKey, old: entry.old, range: match, repairTarget,
                isCitationOrMedia: !entry.sig.startsWith("U:") && !/^(?:https?:|mailto:|www\.)/i.test(anchorText)
              });
              assigned=true;
              break;
            }
          }
          if(!assigned && entry.valid && /^(D|G):/.test(entry.sig) && /\d|Supplementary|Supporting/i.test(anchorText))
            linkIssues.push({block:targetRep.block,rect:entry.sampleRect,text:ctxInfo.text});
        }
      }
    }

    for(const rep of textReps){
      for(const citation of rep.block.movedCitations||[]){
        const {old,id,range,text}=citation;
        const used=usedByRep.get(rep)||[];
        if(rep.placed.text!==text || used.some(([a,b])=>range.start<b && range.end>a)){
          linkIssues.push({block:rep.block,rect:rep.block.rect,text:FulltextText.plain(text).slice(range.start,range.end)});
          continue;
        }
        used.push([range.start,range.end]);
        usedByRep.set(rep,used);
        if(!pendingByRep.has(rep))pendingByRep.set(rep,[]);
        pendingByRep.get(rep).push({linkIdx:id,id,linkKey:id,old,range,isCitationOrMedia:true});
      }
    }
    // Restore an omitted repetition only when an identical bracketed
    // citation is linked elsewhere in the source, the entire group has
    // unique targets, and the untranslated paragraph contains it too.
    if (mediaTargets?.size && textReps.length) {
      const figRefRE = /(?:图|圖|Fig(?:ure)?\.?|Plate)\s*(S?\d+)(?!\d)(?:\s*[（(]?[a-z](?:\s*[-–—−,，、和与]\s*[（(]?[a-z][)）]?)*[)）]?)?/gi;
      const tblRefRE = /(?:(?<![代发發图圖])表|\bTable)\s*(S?\d+(?!\d)|[IVX]+(?![A-Za-z]))/gi;
      for (const rep of textReps) {
        const plain = FulltextText.plain(rep.placed.text);
        if (isCaptionBlock(plain) || isCaptionBlock(FulltextText.plain(rep.block.text || ""))) continue;
        // Replace superscript runs with equal-length spaces so "表1<sup>2</sup>" matches "表1", never "表12".
        const plainNoSup = FulltextText.runs(rep.placed.text)
          .map(r => r.kind === "sup" ? " ".repeat(r.text.length) : r.text)
          .join("");
        const used = usedByRep.get(rep) || [];
        const addSynth = (start, end, target) => {
          if (used.some(([us, ue]) => Math.min(end, ue) > Math.max(start, us))) return;
          used.push([start, end]);
          usedByRep.set(rep, used);
          if (!synthByRep.has(rep)) synthByRep.set(rep, []);
          synthByRep.get(rep).push({ range: { start, end }, target, linkKey: "S" + (synthSeq++) });
        };
        // Superscript citations are labels too. Only figure and table
        // numbers below need to ignore the superscript text.
        if(plain.includes("[") && typeof FulltextDestinations!=="undefined"){
          const citations=s=>s.matchAll(/\[[\d ,，、;；–—−-]{1,92}\]/gu);
          const sourceGroups=new Set();
          // Only a printed superscript can supply a *missing* link.
          // A baseline index in an array or range can have the same digits.
          for(const run of FulltextText.runs(rep.block.text||"")){
            if(run.kind!=="sup")continue;
            for(const [label] of citations(run.text)){
              const ids=FulltextDestinations.numbers(label);
              if(ids)sourceGroups.add(ids.join());
            }
          }
          for(const m of citations(plain)){
            const ids=FulltextDestinations.numbers(m[0]);
            if(!ids || !sourceGroups.has(ids.join()))continue;
            const target=mediaTargets.get("bib:"+ids.join());
            if(target)addSynth(m.index,m.index+m[0].length,target);
          }
        }
        if(!/[图圖表]|fig|table|plate|scheme|方案/iu.test(plainNoSup))continue;
        const cited=citedMedia(rep.block.flowGroup?.text || rep.block.text);
        const backed=key=>cited.has(key) ? mediaTargets.get(key) : null;
        if(cited.size){
          for(const m of plainNoSup.matchAll(/(?:图式|圖式|方案|示意图|示意圖|\bScheme)\s*(S?\d+)(?!\d)/gi)){
            const target=backed("scheme:"+m[1].toLowerCase());
            if(target)addSynth(m.index,m.index+m[0].length,target);
          }
        }
        for (const m of plainNoSup.matchAll(figRefRE)) {
          const target = backed("fig:" + m[1].toLowerCase());
          if (target) addSynth(m.index, m.index + m[0].length, target);
        }
        for (const m of plainNoSup.matchAll(tblRefRE)) {
          const rawNum = m[1].toLowerCase();
          const target = backed("table:" + (romanMap.get(rawNum) || rawNum));
          if (target) addSynth(m.index, m.index + m[0].length, target);
        }
      }
    }

    return { staleNames, pendingByRep, synthByRep, linkRects, linkIssues };
  }

  function decorateBlockHTML(text, styledSpans, hint) {
    if (!Array.isArray(styledSpans) || !styledSpans.length) return FulltextText.html(text,hint);
    const sorted = styledSpans.slice().sort((a, b) => a.start - b.start);
    let offset = 0;

    const renderTextWithSpans = (runText, tag, baseStyle) => {
      const start = offset, end = offset + runText.length;
      offset = end;
      const hits = sorted.filter(sp => sp.end > start && sp.start < end);
      const styled = content => tag ? `<${tag} style="${baseStyle}">${content}</${tag}>` : content;
      if (!hits.length) return styled(escapeHTML(runText));
      // Keep the same outer word as the layout probe even when an
      // annotation covers only its suffix. Repeating nowrap per fragment
      // would create a new line break immediately before the anchor.
      const whole=tag==="span" && /white-space:\s*nowrap\b/.test(baseStyle);
      const wrapTag=whole ? s=>s : styled;
      let cur = start, out = "";
      for (const sp of hits) {
        const s0 = Math.max(cur, sp.start), s1 = Math.min(end, sp.end);
        if (s0 > cur) out += wrapTag(escapeHTML(runText.slice(cur - start, s0 - start)));
        if (s1 > s0) {
          const css = [];
          if (sp.color) css.push(`color:${sp.color}`);
          if (sp.bg) css.push(`background-color:${sp.bg};border-radius:1.5pt`);
          if (sp.underline) css.push("text-decoration:underline");
          const raw = escapeHTML(runText.slice(s0 - start, s1 - start));
          if (sp.linkKey) {
            const styleAttr = css.length ? ` style="${css.join(";")}"` : "";
            const anchor = `<a class="sfb-lk" href="https://sfb.invalid/link/${encodeURIComponent(sp.linkKey)}"${styleAttr}>${raw}</a>`;
            out += wrapTag(anchor);
          } else {
            const inner = wrapTag(raw);
            out += css.length ? `<span style="${css.join(";")}">${inner}</span>` : inner;
          }
        }
        cur = Math.max(cur, s1);
      }
      if (cur < end) out += wrapTag(escapeHTML(runText.slice(cur - start)));
      return whole ? styled(out) : out;
    };

    return FulltextText.composeHTML(text,hint,renderTextWithSpans,n=>{offset+=n;});
  }

  function extractPrintedLinkRects(printed, layout) {
    const map = new Map();
    if (!printed || !layout || typeof printed.getPageCount !== "function" || printed.getPageCount() < 1) return map;
    const { PDFName, PDFArray, PDFDict, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const page = printed.getPage(0);
    const annots = page?.node?.lookupMaybe?.(n("Annots"), PDFArray);
    if (!annots) return map;
    const { width: pw, height: ph } = page.getSize();
    if (!(pw > 0 && ph > 0)) return map;
    const sx = layout.width / pw, sy = layout.height / ph;
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookupMaybe(i, PDFDict);
      if (!annot || String(annot.get(n("Subtype"))) !== "/Link") continue;
      const act = annot.lookupMaybe(n("A"), PDFDict);
      if (!act || String(act.get(n("S"))) !== "/URI") continue;
      const uriObj = act.lookup(n("URI"));
      const uri = (uriObj instanceof PDFString || uriObj instanceof PDFHexString) ? uriObj.decodeText() : "";
      const m = uri.match(/^https:\/\/sfb\.invalid\/link\/([^/?#]+)/i);
      if (!m) continue;
      const rect = readRect(annot);
      if (!rect) continue;
      const key = decodeURIComponent(m[1]);
      const x0 = Math.min(rect[0], rect[2]) * sx;
      const x1 = Math.max(rect[0], rect[2]) * sx;
      const y0 = (ph - Math.max(rect[1], rect[3])) * sy;
      const y1 = (ph - Math.min(rect[1], rect[3])) * sy;
      if (x1 - x0 < 0.5 || y1 - y0 < 0.5) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push([x0, y0, x1, y1]);
    }
    // Merge adjacent same-line font-segment rects emitted for a single linkKey (e.g. CJK + Latin).
    for (const [key, list] of map) {
      if (list.length <= 1) continue;
      list.sort((a, b) => (Math.abs(a[1] - b[1]) > 2 ? a[1] - b[1] : a[0] - b[0]));
      const merged = [list[0].slice()];
      for (let i = 1; i < list.length; i++) {
        const prev = merged.at(-1), cur = list[i];
        const vOv = Math.min(prev[3], cur[3]) - Math.max(prev[1], cur[1]);
        const minH = Math.min(prev[3] - prev[1], cur[3] - cur[1]);
        if (vOv > minH * 0.4 && Math.max(prev[0], cur[0]) <= Math.min(prev[2], cur[2]) + 4) {
          prev[0] = Math.min(prev[0], cur[0]);
          prev[1] = Math.min(prev[1], cur[1]);
          prev[2] = Math.max(prev[2], cur[2]);
          prev[3] = Math.max(prev[3], cur[3]);
        } else {
          merged.push(cur.slice());
        }
      }
      map.set(key, merged);
    }
    return map;
  }

  function applyPageLinks(doc, source, twin, layout, plan, typesetter, printedRects) {
    const { PDFName, PDFArray, PDFDict, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const hasPrinted = printedRects instanceof Map && printedRects.size > 0;
    if (!plan || (!hasPrinted && !typesetter?.locateSpans)) return { relocated: 0, synthesized: 0 };

    const resolveRects = (rep, items) => {
      const result = new Array(items.length);
      const fallbackIdx = [];
      for (let idx = 0; idx < items.length; idx++) {
        const key = items[idx].linkKey;
        const hit = key && hasPrinted ? printedRects.get(key) : null;
        if (Array.isArray(hit) && hit.length) result[idx] = { rects: hit, exact: true };
        else fallbackIdx.push(idx);
      }
      if (fallbackIdx.length && typesetter?.locateSpans) {
        const fbRanges = fallbackIdx.map(i => items[i].range);
        const fbRects = typesetter.locateSpans(rep.block, rep.placed.text, rep.placed.style, fbRanges);
        for (let k = 0; k < fallbackIdx.length; k++) {
          result[fallbackIdx[k]] = { rects: fbRects[k], exact: false };
        }
      }
      return result;
    };

    let relocated = 0, synthesized = 0;
    for (const [rep, items] of plan.pendingByRep) {
      const resolved = resolveRects(rep, items);
      for (let idx = 0; idx < items.length; idx++) {
        const entry = resolved[idx];
        const rects = entry?.rects;
        if (!Array.isArray(rects) || !rects.length) continue;
        const padX = entry.exact ? 0.6 : 1.2, padY = entry.exact ? 0.4 : 0.8;
        const { linkIdx, old, repairTarget } = items[idx];
        for (let rIdx = 0; rIdx < rects.length; rIdx++) {
          const [dx0, dy0, dx1, dy1] = rects[rIdx];
          const newPdfRect = displayToPdfRect([dx0 - padX, dy0 - padY, dx1 + padX, dy1 + padY], layout.transform);
          const copy = old.clone(doc.context);
          copy.set(n("P"), twin.ref);
          copy.set(n("Rect"), doc.context.obj(newPdfRect));
          copy.delete(n("QuadPoints"));
          copy.delete(n("AP"));
          copy.delete(n("Popup"));
          copy.delete(n("Parent"));
          copy.delete(n("IRT"));
          if (repairTarget) {
            copy.delete(n("Dest"));
            copy.set(n("A"), doc.context.obj({
              S: n("GoTo"),
              D: [repairTarget.pageRef, n("XYZ"), repairTarget.pdfX, repairTarget.pdfY, null]
            }));
          }
          copy.set(n("NM"), PDFHexString.fromText("bilingual-reloc-" + twin.ref.objectNumber + "-" + linkIdx + "-" + rIdx));
          twin.node.addAnnot(doc.context.register(copy));
        }
        relocated++;
      }
    }

    if (plan.staleNames.size) {
      const twinAnnots = twin.node.lookupMaybe(n("Annots"), PDFArray);
      if (twinAnnots) {
        for (let k = twinAnnots.size() - 1; k >= 0; k--) {
          const a = twinAnnots.lookupMaybe(k, PDFDict);
          const nm = a?.get(n("NM"));
          if (nm && typeof nm.decodeText === "function" && plan.staleNames.has(nm.decodeText())) {
            twinAnnots.remove(k);
          }
        }
      }
    }

    for (const [rep, items] of plan.synthByRep) {
      const resolved = resolveRects(rep, items);
      for (let idx = 0; idx < items.length; idx++) {
        const entry = resolved[idx];
        const rects = entry?.rects;
        if (!Array.isArray(rects) || !rects.length) continue;
        const padX = entry.exact ? 0.6 : 1.0, padY = entry.exact ? 0.4 : 0.6;
        const { target } = items[idx];
        for (let rIdx = 0; rIdx < rects.length; rIdx++) {
          const [dx0, dy0, dx1, dy1] = rects[rIdx];
          const newPdfRect = displayToPdfRect([dx0 - padX, dy0 - padY, dx1 + padX, dy1 + padY], layout.transform);
          const linkDict = doc.context.obj({
            Type: n("Annot"),
            Subtype: n("Link"),
            P: twin.ref,
            Rect: newPdfRect,
            Border: [0, 0, 0],
            A: { S: n("GoTo"), D: [target.pageRef, n("XYZ"), target.pdfX, target.pdfY, null] },
            NM: PDFHexString.fromText("bilingual-synth-" + twin.ref.objectNumber + "-" + synthesized + "-" + rIdx)
          });
          twin.node.addAnnot(doc.context.register(linkDict));
        }
        synthesized++;
      }
    }

    return { relocated, synthesized };
  }

  // Remap internal GoTo / Dest targets on twin (translated) pages so links on
  // Chinese pages jump to the corresponding Chinese twin page (and Spread right
  // panel), while leaving original pages and catalog /Dests completely untouched.
  function remapTwinInternalLinks(doc, twinPages, origToTwinRef, docInfo) {
    if (!doc || !Array.isArray(twinPages) || !origToTwinRef?.size) return 0;
    const { PDFName, PDFArray, PDFDict, PDFRef, PDFString, PDFHexString } = PDFLib;
    const n = val => PDFName.of(val);
    const remapArray = arr => {
      if (!(arr instanceof PDFArray) || arr.size() < 1) return null;
      const first = arr.get(0);
      if (!(first instanceof PDFRef)) return null;
      const mapped = origToTwinRef.get(String(first));
      if (!mapped) return null;
      const next = PDFArray.withContext(doc.context);
      next.push(mapped);
      for (let i = 1; i < arr.size(); i++) next.push(arr.get(i));
      return next;
    };
    function namedTarget(key) {
      const fix=docInfo?.repairs?.get(key);
      if(fix){
        const ref=origToTwinRef.get(String(fix.pageRef));
        if(ref)return doc.context.obj([ref,n("XYZ"),fix.pdfX,fix.pdfY,null]);
      }
      const arr=docInfo?.namedDests?.get(key);
      return arr ? remapArray(arr) : null;
    }
    const resolveAndRemap = val => {
      if (!val) return null;
      if (val instanceof PDFArray) return remapArray(val);
      if (val instanceof PDFString || val instanceof PDFHexString) {
        return namedTarget(val.decodeText());
      }
      if (val instanceof PDFName) {
        const key = typeof val.decodeText === "function" ? val.decodeText() : String(val).replace(/^\//, "");
        return namedTarget(key);
      }
      return null;
    };
    let remapped = 0;
    for (const twin of twinPages) {
      const annots = twin?.node?.lookupMaybe?.(n("Annots"), PDFArray);
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = annots.lookupMaybe(i, PDFDict);
        if (!annot || String(annot.get(n("Subtype"))) !== "/Link") continue;
        if (annot.has(n("Dest"))) {
          const next = resolveAndRemap(annot.lookup(n("Dest")));
          if (next) {
            annot.set(n("Dest"), next);
            remapped++;
          }
          continue;
        }
        const act = annot.lookupMaybe(n("A"), PDFDict);
        if (act && String(act.get(n("S"))) === "/GoTo") {
          const next = resolveAndRemap(act.lookup(n("D")));
          if (next) {
            const actCopy = act.clone(doc.context);
            actCopy.set(n("D"), next);
            annot.set(n("A"), actCopy);
            remapped++;
          }
        }
      }
    }
    return remapped;
  }

  function relocatePageLinks(doc, source, twin, layout, replacements, typesetter) {
    const docInfo = buildValidDestinations(doc);
    const plan = planPageLinks(doc, source, twin, layout, replacements, null, docInfo);
    return applyPageLinks(doc, source, twin, layout, plan, typesetter).relocated;
  }

  return {
    readRect,
    buildValidDestinations,
    buildMediaTargets,
    flowCitations,
    planPageLinks,
    decorateBlockHTML,
    extractPrintedLinkRects,
    applyPageLinks,
    remapTwinInternalLinks,
    relocatePageLinks,
    _test: {
      pdfToDisplayRect, displayToPdfRect, extractAnchorText, extractAnchorContext, linkedTitle,
      identifyAnchor, matchLinkInTranslation, wrappedAnchor, splitRange, exactCitation, citedMedia, relocatableLabel, distributeCitations, wholeHeadingRange, buildValidDestinations, hasValidTarget, buildMediaTargets,
      decorateBlockHTML, extractPrintedLinkRects, remapTwinInternalLinks, isCaptionBlock, destSignature
    }
  };
})();
