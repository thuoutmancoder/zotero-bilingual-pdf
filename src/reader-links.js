/* global FulltextText, Cu, FulltextComparison, PDFLib, FulltextScheduler, FulltextReferenceView */
"use strict";

// A paired PDF repeats the bibliography at the same coordinates. Zotero's
// running-header detection can exclude it and then treat a number in a
// fraction as a citation. These are reader overlays, not PDF annotations.
var FulltextReaderLinks = (() => {
  const sessions = new Map();
  let closed = false;

  // A paired document causes Zotero to run its citation matcher on a
  // different text corpus. Store a small allow-list of the ORIGINAL reader
  // hit areas, never strings from the paper, URLs, actions or item IDs.
  // getMetadata() exposes this private document-info key in both readers.
  // Its only authority is to veto *new guesses* on the original side.
  const field = "ZBPDFOriginalHints", maxSize = 30000;
  const inferred = link => link?.type === "internal-link" && link.source === "matched" ? 1 :
    link?.type === "citation" && !link.source ? 2 :
    link?.type === "external-link" && link.source === "parsed" ? 3 : 0;
  function addHits(row, page) {
    for (const hit of page?.overlays || (Array.isArray(page) ? page : [])) {
      const type = inferred(hit), r = hit?.position?.rects?.[0];
      if (type && r?.length === 4 && r.every(Number.isFinite)) {
        row.push(type, ...r.map(v => Math.round(v * 4)));
      }
    }
  }

  function encode(pages, originals) {
    const result = [];
    for (const [i, page] of originals.entries()) {
      const media = page.getMediaBox(), crop = page.getCropBox();
      const l = Math.max(media.x,crop.x), b = Math.max(media.y,crop.y);
      const w = Math.min(media.x+media.width,crop.x+crop.width)-l;
      const h = Math.min(media.y+media.height,crop.y+crop.height)-b;
      const unit = page.node.lookup(PDFLib.PDFName.of("UserUnit"))?.asNumber?.() || 1;
      if (page.getRotation().angle || unit !== 1 || !(w > 0 && h > 0)) {
        result.push(null);
        continue;
      }
      const row = [l,b,w,h];
      addHits(row, pages[i]);
      result.push(row);
    }
    const payload = JSON.stringify(result);
    return payload.length + 2 <= maxSize ? payload : null;
  }

  function cached(reader, originals) {
    try {
      const view = reader?.sourceView;
      // Both readers publish sparse page maps. Ignore the empty map created
      // at startup. Never use _pdfPages, which includes merged user overlays.
      const cache = view?._processedPageOverlays;
      if (cache && Object.keys(cache).length && Object.values(cache).every(Array.isArray)) {
        return encode(cache, originals);
      }
    } catch { /* preview replaced during a retry */ }
    return null;
  }

  async function capture(reader, originals, check=()=>{}) {
    try {
      // Prefer the preview's existing scan. The older reader includes all
      // characters in its result, so never start an unbounded second scan.
      const existing = cached(reader, originals);
      if (existing) return existing;
      const pdf = reader.pdf;
      if (originals.length > 100 || !pdf) return null;
      const fetch = async register => {
        if (!pdf.getLegacyLinks) return pdf.getProcessedData();
        let stopped = false;
        register(() => { stopped = true; });
        const links = reader.sourceView?._documentData?._links;
        const records = links && Object.keys(links).length ? links : await pdf.getLegacyLinks();
        return FulltextReferenceView.withParsedLinks(pdf, reader.win, records, () => {
          if (stopped) throw new Error("Link capture cancelled");
          check();
        });
      };
      // Large reviews can still be scanning as translation starts. Allow
      // that work to overlap typesetting, with a cap and cancellation.
      const budget = Math.max(15000, Math.min(90000, originals.length * 2500));
      const data = await FulltextScheduler.bounded(fetch,budget,check);
      const pages = pdf.getLegacyLinks ? data : data?.pages;
      if (!pages || typeof pages !== "object") return null;
      return encode(pages, originals);
    } catch { return null; } // Some reader builds expose only native links.
  }

  function write(doc, payload, mode = "D", reader, originals) {
    // A busy preview may finish after the capture deadline but before the
    // last translation prints. Read it once more without blocking export.
    if (!payload && originals?.length) payload = cached(reader, originals);
    let version = "1";
    if (!payload && originals?.length && originals.length <= 100) {
      // A missing scan must never mean “no links”. Version 2 carries only
      // the crop boxes. Detection is deferred until the PDF is opened.
      version = "2";
      payload = encode({}, originals);
    }
    if (payload) doc.getInfoDict().set(PDFLib.PDFName.of(field), PDFLib.PDFString.of(version + mode + payload));
  }
  function layout(doc, mode) {
    const ctx = doc.context, info = ctx.lookup(ctx.trailerInfo.Info);
    const key = PDFLib.PDFName.of(field), data = info?.lookup?.(key)?.decodeText?.();
    if (!data || data.length > maxSize || !/^[12][DLR]\[/.test(data)) return;
    if (!mode) info.delete(key);
    else info.set(key, PDFLib.PDFString.of(data[0] + mode + data.slice(2)));
  }

  function decode(data, pairs, pageCount) {
    if (typeof data !== "string" || data.length > maxSize || !/^[12][DLR]\[/.test(data)) return;
    const deferred = data[0] === "2";
    const mode = data[1], paired = mode === "D";
    if (paired !== !!pairs) return;
    let rows;
    try { rows = JSON.parse(data.slice(2)); } catch { return; }
    if (!Array.isArray(rows) || !rows.length ||
        (deferred && rows.length > 100) ||
        (paired ? rows.length !== pairs.filter(x=>!x.supplement).length : rows.length > pageCount)) return;
    const pageData = new Map(), normal = paired && pairs.filter(x=>!x.supplement);
    for (const [i,row] of rows.entries()) {
      if (row === null) continue;
      if (!Array.isArray(row) || row.length < 4 || (deferred && row.length !== 4) ||
          (row.length-4)%5 || !row.every(Number.isFinite) ||
          row[2] <= 0 || row[3] <= 0) return;
      for (let k = 4; k < row.length; k+=5) {
        if (![1,2,3].includes(row[k]) || !row.slice(k+1,k+5).every(Number.isSafeInteger)) return;
      }
      pageData.set(paired ? normal[i].original - 1 : i, row);
    }
    return { mode, pageData, deferred };
  }

  function recover(hints, pages) {
    if (!hints.deferred || !pages || typeof pages !== "object" || !Object.keys(pages).length) return;
    if (!Object.values(pages).every(p => Array.isArray(p?.overlays))) return;
    const pageData = new Map();
    let i = 0;
    for (const [index, geometry] of hints.pageData) {
      const row = geometry.slice(0,4);
      addHits(row, pages[i++]);
      pageData.set(index, row);
    }
    return { mode:hints.mode, pageData };
  }

  function originalHit(link, hints, index) {
    const type = inferred(link), rect = link?.position?.rects?.[0];
    if (!type || !hints || hints.deferred || rect?.length !== 4) return;
    const row = hints.pageData.get(link.position.pageIndex ?? index);
    if (!row) return;
    let [x,y,r,t] = rect;
    if (hints.mode !== "D") {
      const [l,b,w] = row, shift = hints.mode === "L" ? 0 : w + 14;
      if ((x+r)/2 < shift || (x+r)/2 > shift+w) return;
      x += l-shift; r += l-shift; y += b; t += b;
    }
    // Quarter-point quantization tolerates floating-point crop transforms.
    for (let i = 4; i < row.length; i+=5) {
      if (row[i] !== type || Math.abs(4*x-row[i+1]) > 1 || Math.abs(4*r-row[i+3]) > 1) continue;
      // A single DOI may inherit the taller line box of the opposite
      // panel. Allow the same horizontal glyph run and baseline only.
      const dy = Math.abs(4*y-row[i+2]), dt = Math.abs(4*t-row[i+4]);
      if (dy <= 1 && dt <= 1 || type === 3 && Math.min(dy,dt) <= 1 &&
          Math.max(dy,dt) <= Math.min(8,Math.abs(t-y))) return true;
    }
    return false;
  }

  function nonReference(text) {
    // A decimal measurement, section heading or equation, not a numbered
    // bibliography entry. The extractor can join a heading to its paragraph.
    return /^\s*\d+(?:[.,]\d|[.、]?\s*(?:结论|总结|引言|结果与讨论|Conclusions?(?=[A-Z\s.:]|$)|Introduction(?=[A-Z\s.:]|$))|\s+[+=−×÷]|\s+(?:mm|mL|GHz|kHz|nm|wt%|cm|h)\s)/u.test(text || "");
  }

  function falseCitation(link, chars, candidates) {
    if (link?.type !== "citation" || link.source || link.references?.length !== 1 ||
        link.position?.rects?.length !== 1 || !chars?.length) return false;
    const ref = link.references[0];
    if (!Number.isInteger(ref?.index) || ref.index < 1) return false;
    const number = String(ref.index);
    const [l, b, r, t] = link.position.rects[0];
    if (![l,b,r,t].every(Number.isFinite) || l >= r || b >= t) return false;
    // A fraction bar can put two separate numbers inside a single hit
    // rectangle. Match the actual glyph run, never concatenate both rows.
    for (const i of candidates ? candidates(number[0]) : chars.keys()) {
      const first = chars[i];
      if (first.c !== number[0] || !first.rect || first.rotation) continue;
      const [x, y, right, top] = first.rect;
      if ((x + right) / 2 < l || (x + right) / 2 > r ||
          (y + top) / 2 < b || (y + top) / 2 > t) continue;
      const em = first.fontSize || top - y;
      if (!(em > 0) || Math.abs((first.inlineRect || first.rect)[3] - t) > em * .28) continue;
      const j = i + number.length;
      if (chars.slice(i, j).map(g => g.c).join("") !== number) continue;
      const prev = chars[i - 1], next = chars[j], last = chars[j - 1];
      const before = prev?.c || "", after = next?.c || "";
      // Leave square-bracket citations and lists alone, even if one of
      // their targets has a malformed reference in this particular reader.
      if (/[［\[【]/u.test(before) || /[］\]】]/u.test(after) || !last?.rect) continue;
      const bare = Math.abs(l - x) < em * .16 && Math.abs(last.rect[2] - r) < em * .16;
      const parens = before === "(" && after === ")" && prev.rect && next.rect &&
        Math.abs(l - prev.rect[0]) < em * .16 && Math.abs(next.rect[2] - r) < em * .16;
      // Some readers take only the integer prefix of a decimal in
      // parentheses, or merge an enumerator with the following number.
      const partial = before === "(" && prev.rect && Math.abs(l - prev.rect[0]) < em * .16 &&
        ((after === "." && /^\d$/.test(chars[j+1]?.c) && Math.abs(last.rect[2] - r) < em * .16) ||
         (after === ")" && /^\d$/.test(chars[j+1]?.c) && Math.abs(chars[j+1].rect?.[2] - r) < em * .16));
      if (!bare && !parens && !partial) continue;
      if (nonReference(ref.text)) return true;
      if (!bare) continue;
      const closeRight = next?.rect && Math.abs(next.rect[0] - last.rect[2]) < em * .36 &&
        Math.abs(next.rect[1] - y) < em * .38;
      const closeLeft = prev?.rect && Math.abs(x - prev.rect[2]) < em * .36;
      // A numeric coefficient before Greek variables, inside a stacked
      // fraction or a math font. A real text superscript is not enough.
      const stacked = first.inlineRect && first.inlineRect[3] - first.inlineRect[1] > (top - y) * 1.45;
      if (closeRight && /[α-ωΑ-Ωµ∑∫√]/u.test(after) &&
          (stacked || /(?:STIX|Math|Symbol)/i.test(first.fontName) || (closeLeft && /[=×÷]/u.test(before)))) return true;
      // Ionic charges and negative powers in scientific notation or units.
      const left = chars.slice(Math.max(0, i - 6), i).map(g => g.c).join("");
      const raised = closeLeft && (first.sup || y > prev.rect[1] + em * .32);
      if (raised && closeRight && /[+−⁺⁻þ]/u.test(after) &&
          (/[A-Z][a-z]?$/.test(left) || /(?:\d[+-]|[A-Z][a-z])[a-z]$/.test(left))) return true;
      const base = chars[i - 2];
      if (closeLeft && /(?:10|cm|mm|nm|mol|kg|g|s|Hz|K)[−⁻-]$/u.test(left) &&
          (first.sup || (base?.rect && y > base.rect[1] + em * .32))) return true;
      // In some fonts the minus in kJ mol⁻¹ is drawn as a vector.
      if (number === "1" && /(?:[km]?Jmol|\dm?Vs)$/.test(left) && prev?.rect &&
          y > prev.rect[1] + em * .32 && Math.abs(x - prev.rect[2]) < em * 1.3) return true;
    }
    return false;
  }

  // A word before a number can be a label for Zotero's automatic
  // cross-reference search. A stoichiometric group such as Mg(OH)2 is
  // also a "word followed by a number". Check the actual glyph run.
  function chemicalLabel(text) {
    if (!/\d/.test(text) || typeof FulltextText === "undefined") return false;
    const atoms = part => {
      const names = part.match(/[A-Z][a-z]?/g) || [];
      return names.length >= 2 && names.every(s=>FulltextText.isElementSymbol(s));
    };
    for (const [,group] of text.matchAll(/\(([A-Z][A-Za-z0-9.·δ+−\-⁄/]{1,54})\)\d/g)) {
      if (atoms(group) && !/[a-z]{2}/.test(group)) return true;
    }
    // Composition series followed by the values of the variable.
    const series = /([A-Z][A-Za-z0-9.−\-]{2,44})\([xyz]=[-+−.\d]/.exec(text);
    return !!series && atoms(series[1]) && !/[a-z]{3}/.test(series[1]);
  }

  // Two panels belong to separate reading sequences. Inferred links
  // crossing between them are often page furniture or product numbers.
  // A real PDF destination, or a match in the original scan, takes priority.
  function otherSide(link, twins, hints, from, to) {
    const pageSide = (i, pos) => {
      const twin = twins.get(i);
      if (!Number.isInteger(twin)) return;
      if (twin !== i) return twin > i;
      const row = hints?.pageData?.get(i), box = pos?.rects?.[0];
      if (!row || !box) return;
      if (box[0] >= row[2] + 14) return false;
      if (box[2] <= row[2]) return true;
    };
    const a = pageSide(from,link.position), b = pageSide(to,link.destinationPosition);
    return a !== undefined && b !== undefined && a !== b;
  }

  // A reader-generated sort index can point directly at the first
  // character. Check its geometry before using it. Old reader builds
  // may only supply a rectangle.
  function matchedText(link, chars) {
    const rects=link.position.rects;
    const inside=g=>{
      if (!g?.rect || g.rotation) return false;
      const [a,b,c,d]=g.rect,x=(a+c)/2,y=(b+d)/2;
      return rects.some(r=>x>=r[0] && x<=r[2] && y>=r[1] && y<=r[3]);
    };
    const pos=/^\d{5}\|(\d{6})\|/.exec(link.sortIndex || "");
    const start=pos && Number(pos[1]);
    const direct=pos && rects.length===1 && inside(chars[start]) && !inside(chars[start-1]);
    let text="";
    const boxes=[];
    for(let i=direct ? start : 0; i<chars.length; i++){
      const g=chars[i];
      if(!inside(g)){
        if (direct) break;
        continue;
      }
      const token=g.c.replace(/\s/g,"");
      text+=token;
      for(let k=0;k<token.length;k++)boxes.push(g.rect);
      if(text.length>420)return;
    }
    return {text,boxes};
  }

  // DOI strings can occur in the masthead and again in a footnote.
  // A duplicated first page leads the reader to infer an internal link
  // from the entire footnote to its own translation. Check the actual
  // paired destination and text, not the size or position of the link.
  function falseMatch(link, chars, twins, index, matches, hints) {
    if(link?.source!=="matched" || link.type!=="internal-link" || !twins ||
       !link.position?.rects?.length || link.position.rects.length>3)return false;
    const from=link.position.pageIndex ?? index, to=link.destinationPosition?.pageIndex;
    if(!Number.isInteger(from) || !Number.isInteger(to) || !twins.has(from) || !twins.has(to))return false;
    const span=matchedText(link,chars);
    if(!span)return false;
    const {text,boxes}=span;
    if(chemicalLabel(text))return true;
    if(/^(?:[A-Z][A-Za-z.:-]{2,},?(?:19|20)\d{2},|Page\d+(?:of\d+)?)$/i.test(text))return true;
    const cross=otherSide(link,twins,hints,from,to) && /\d/.test(text) &&
      !/^[（(]?(?:fig(?:ure)?s?\.?|table|tab\.?|eq(?:uation)?s?\.?|scheme|sec(?:tion)?\.?|ref\.?|图|表|式|公式)[（(]?[A-Z]?\d/i.test(text);
    if(from!==to && twins.get(from)!==to)return cross;
    const m=/(?:\bdoi(?:\.org\/|:)?|^|[^\d])(10\.\d{4,9}\/[-._;()/:a-z0-9]{3,})/i.exec(text);
    if(!m){
      // In legacy files the matcher can use the duplicate journal header,
      // page count or first bibliography entry as a cross-panel target.
      // Keep genuine figure, table, and section references on the page.
      if (/^[■▪•]?references(?:\[?\(?\d+.*)?$/i.test(text)) return true;
      return cross;
    }
    const id=m[1].replace(/[.;:]+$/g,""),start=m.index+m[0].length-m[1].length;
    matches?.push({id,boxes:boxes.slice(start,start+id.length),from});
    return true;
  }

  // An inferred jump may also have displaced the reader's DOI link.
  // Reuse a DOI resolver already present on this page. Some older readers
  // replace both parsed URLs at once. In that case require two independent
  // matches and the same DOI on a real publisher link. Never promote these
  // overlays to annotations or manufacture a destination from the text.
  function restoreDOI(kept,{id,boxes,from},host,hints,matches){
    const same = (o, native) => {
      if(o.source!==(native?"annotation":"parsed") || o.type!=="external-link" || typeof o.url!=="string")return false;
      const resolver = native ? /^https?:\/\/(?:dx\.)?doi\.org\/([^?#\s]+)$/i : /^https:\/\/doi\.org\/([^?#]+)$/i;
      const path=resolver.exec(o.url)?.[1];
      try{return !!path && decodeURIComponent(path).toLowerCase()===id.toLowerCase();}
      catch{return false;}
    };
    const parsed=kept.find(o=>same(o,false)) ||
      (matches.some(m=>m.from===from && m.id.toLowerCase()===id.toLowerCase() && m.boxes.length &&
        boxes.length && Math.abs(m.boxes[0][1]-boxes[0][1])>2) && kept.find(o=>same(o,true)));
    if(!parsed || !boxes.length || !host)return;
    const [x,y,r,t]=boxes[0],em=t-y;
    if(em<=0 || boxes.some(([l,b,h,u],i)=>Math.abs(b-y)>em*.3 || Math.abs(u-t)>em*.3 ||
      h<=l || i && (Math.abs(l-boxes[i-1][2])>em*.55 || l<boxes[i-1][0])))return;
    const end=boxes.at(-1)[2];
    if(kept.some(o=>o.position?.rects?.some(([l,b,h,u])=>l<end && h>x && b<t && u>y)))return;
    const link={source:"parsed",type:parsed.type,url:parsed.url,position:{pageIndex:from,rects:[[x,y,end,t]]}};
    if(originalHit(link,hints,from)===false)return;
    kept.push(Cu.cloneInto(link,host));
  }

  function filterPage(page, basic, originals, twins, index, host, hints) {
    const links = page?.overlays;
    if (!Array.isArray(links) || !page.chars?.length) return page;
    // The character list lives in another JS compartment. Read it once
    // per page, and only if there are numeric citation guesses to check.
    let digits;
    const candidates = digit => {
      if (!digits) {
        digits = new Map();
        const chars = page.chars;
        for (let i = 0, n = chars.length; i < n; i++) {
          const c = chars[i].c;
          if (c < "0" || c > "9") continue;
          if (!digits.has(c)) digits.set(c, []);
          digits.get(c).push(i);
        }
      }
      return digits.get(digit) || [];
    };
    const rejected = [], matches=[];
    let kept;
    for (let i = links.length - 1; i >= 0; i--) {
      const hit = originalHit(links[i],hints,index);
      if (hit === true) continue;
      if (!falseCitation(links[i], page.chars, candidates) &&
          !falseMatch(links[i],page.chars,twins,index,matches,hints) && hit !== false) continue;
      // slice() keeps the array in the reader's own JS compartment. Never
      // splice a cached scan result shared with another view.
      kept ??= links.slice();
      kept.splice(i, 1);
      rejected.push(...links[i].position.rects);
    }
    if (kept) {
      // An inferred citation can have hidden an actual PDF link at this
      // position. Restore the underlying annotation, not a guessed target.
      for (const link of basic?.overlays || []) {
        if (link.source !== "annotation" || kept.includes(link)) continue;
        for (const rect of link.position?.rects || []) {
          if (!rejected.some(([l,b,r,t]) => ((l+r)/2 >= rect[0] && (l+r)/2 <= rect[2] &&
              (b+t)/2 >= rect[1] && (b+t)/2 <= rect[3]) ||
              (rect[0]>=l && rect[2]<=r && rect[1]>=b && rect[3]<=t))) continue;
          // Zotero 10 can reconstruct annotation objects between scans.
          if (!kept.some(o => o.source === "annotation" && o.type === link.type &&
              o.position?.rects?.some(box => box.every((v,i) => v === rect[i])))) kept.push(link);
          break;
        }
      }
      // The modern reader keeps parsed URLs separate. Let its own match
      // through if the removed guess was the only object covering it.
      for (const link of basic?.parsedLinks || []) {
        if (link.source !== "parsed" || link.type !== "external-link" || originalHit(link,hints,index) === false) continue;
        const boxes = link.position?.rects;
        if (!boxes?.some(([l,b,r,t]) => rejected.some(([x,y,u,v]) =>
          x < r && u > l && y < t && v > b))) continue;
        if (!kept.some(o=>o.position?.rects?.some(([l,b,r,t])=>boxes.some(([x,y,u,v])=>
          x < r && u > l && y < t && v > b)))) kept.push(link);
      }
      for(const match of matches)restoreDOI(kept,match,host,hints,matches);
      originals.set(kept, links);
      page.overlays = kept;
    }
    return page;
  }

  // Reconcile the *target* as well as the source. Coordinates in metadata
  // can only exclude a match. The replacement must come from the reader's
  // independent scan of the actual original pages in this document.
  function reconcile(page, incoming, originals, host) {
    if (!incoming?.length || !page?.chars?.length) return page;
    const old = page.overlays;
    const keep = old?.slice() || Cu.waiveXrays(Cu.cloneInto([],host));
    const start = old && originals.get(old) || old;
    // Page overlays live in the reader compartment. Iterating them here
    // avoids passing privileged callback functions to that compartment.
    for (const hit of incoming) {
      const [l,b,r,t] = hit.position.rects[0], x = (l+r)/2, y = (b+t)/2;
      let native = false;
      for (let i = keep.length - 1; i >= 0; --i) {
        const prior = keep[i];
        if (prior.source === "annotation") {
          for (const [a,c,d,e] of prior.position?.rects || []) {
            if (a <= x && x <= d && c <= y && y <= e) native = true;
          }
        } else if (inferred(prior) === inferred(hit)) {
          const box = prior.position?.rects?.[0];
          if (box && Math.abs(box[0]-l) < .5 && Math.abs(box[2]-r) < .5 &&
              Math.min(Math.abs(box[1]-b),Math.abs(box[3]-t)) < .5) keep.splice(i,1);
        }
      }
      if (!native) keep.push(hit);
    }
    originals.set(keep, start || Cu.waiveXrays(Cu.cloneInto([],host)));
    page.overlays = keep;
    return page;
  }

  // Both versions publish a page after merging PDF annotations with the
  // reader's guesses. Limit the adapter to a verified paired view, including
  // already-open tabs. No prototype, PDF bytes or source scan are changed.
  function protect(view, host, twins, hints, state) {
    const owner = view._documentData || view;
    const method = owner === view ? "_mergeProcessedPageData" : "_composePage";
    const original = owner[method];
    if (typeof original !== "function" || !view._pdfPages) return;
    const descriptor = Object.getOwnPropertyDescriptor(owner, method);
    const originals = new WeakMap();
    const filter = (page, basic, index) => {
      try {
        if (!page) return page;
        // Zotero can merge a completed scan by enumerating string keys.
        const id = Number(index);
        const prior = originals.get(page.overlays);
        if (prior) page.overlays = prior;
        filterPage(page, basic, originals, twins, id, host, state?.confirmed || hints);
        reconcile(page, state?.scan?.get(id), originals, host);
        return state?.book ? FulltextReferenceView.relink(page,id,state.book,originals,host) : page;
      }
      catch { return page; } // Unsupported reader data must remain readable.
    };
    owner[method] = Cu.exportFunction((index, data) => {
      const basic = data && Cu.waiveXrays(data);
      return filter(original.call(owner, index, basic), basic, index);
    }, host);
    const installed = owner[method];
    const refresh = () => {
      for (const [index, page] of Object.entries(view._pdfPages || {})) {
        filter(page, owner._basicPages?.[index], index);
      }
    };
    refresh();
    const stop = () => {
      if (owner[method] === installed) {
        if (descriptor) Object.defineProperty(owner, method, descriptor);
        else delete owner[method];
      }
      for (const page of Object.values(view._pdfPages || {})) {
        const previous = originals.get(page?.overlays);
        if (previous) page.overlays = previous;
      }
    };
    stop.refresh = refresh;
    return stop;
  }

  // A landscape page or a filename alone is insufficient. Older spreads
  // have no marker. Verify both top-level form placements and the divider.
  async function legacySpread(reader, pdf, win) {
    if (!FulltextComparison.isSpread(reader._item) || !pdf?.numPages) return false;
    const ops = win.pdfjsLib?.OPS;
    if (!ops) return false;
    const page = Cu.waiveXrays(await pdf.getPage(1));
    const half = (page.view[2] - page.view[0]) / 2;
    if (half <= 7) return false;
    const {fnArray,argsArray} = Cu.waiveXrays(await page.getOperatorList(Cu.cloneInto({annotationMode:0},win)));
    if (!fnArray || fnArray.length > 500000) return false;
    let depth = 0, matrix, divider = false;
    const starts = [];
    for (let i = 0; i < fnArray.length; i++) {
      const op = fnArray[i];
      if (!depth && op === ops.transform) matrix = argsArray[i];
      if (op === ops.paintFormXObjectBegin) {
        if (!depth && matrix?.length === 6) starts.push(matrix[4]);
        depth++;
      } else if (op === ops.paintFormXObjectEnd) depth--;
      else if (!depth && starts.length >= 2 && op === ops.constructPath) divider = true;
    }
    return depth === 0 && divider && starts.length === 2 &&
      Math.abs(starts[0]) < .02 && Math.abs(starts[1] - half - 7) < .02;
  }

  async function watch(reader, load) {
    if (closed || reader?.type !== "pdf" || sessions.has(reader)) return;
    await reader._initPromise;
    const internal = reader._internalReader, primary = internal?._primaryView;
    if (!primary) return;
    await primary.initializedPromise;
    const win = Cu.waiveXrays(primary._iframeWindow);
    const pdf = win.PDFViewerApplication?.pdfDocument;
    if (!pdf) return;
    const pairs = FulltextComparison.pairsForLabels(await pdf.getPageLabels());
    let hints;
    try {
      hints = decode((await pdf.getMetadata?.())?.info?.Custom?.[field], pairs, pdf.numPages);
      if (!pairs && hints) {
        // The embedded panel coordinates survive attachment/file renames.
        // Ignore a stale marker after external cropping or page extraction.
        const first = hints.pageData.entries().next().value;
        if (!first) return;
        const [i,[,,w,h]] = first;
        const page = Cu.waiveXrays(await pdf.getPage(i + 1));
        const [x,y,right,top] = page.view;
        if (Math.abs(x) > .02 || Math.abs(y) > .02 || Math.abs(right-2*w-14) > .02 ||
            Math.abs(top-h) > .02 || page.rotate || page.userUnit && page.userUnit !== 1) return;
      }
    } catch { hints = null; } // Older output, or no custom fields.
    if (!pairs && !hints && !await legacySpread(reader,pdf,win)) return;
    const twins=new Map();
    if (!pairs) for(let i=0;i<pdf.numPages;i++)twins.set(i,i);
    for(const {original,translation,supplement} of pairs || [])if(!supplement){
      twins.set(original-1,translation-1);twins.set(translation-1,original-1);
    }
    if (closed || sessions.has(reader) || reader._internalReader !== internal) return;
    const host = Cu.waiveXrays(reader._iframeWindow);
    if (host.closed || !host.document.body) return;
    const views = new Map(), state = {};
    const sync = () => {
      const current = [internal._primaryView, internal._secondaryView].filter(Boolean);
      for (const [view, restore] of views) if (!current.includes(view)) {
        views.delete(view);
        try { restore?.(); } catch { /* disposed view */ }
      }
      for (const view of current) if (!views.has(view)) views.set(view, protect(view, host, twins, hints, state));
    };
    const observer = new host.MutationObserver(Cu.exportFunction(sync, host));
    const stop = Cu.exportFunction(() => {
      sessions.delete(reader);
      state.task?.cancel();
      state.scan = null;
      state.book = null;
      observer.disconnect();
      host.removeEventListener("unload", stop);
      for (const restore of views.values()) {
        try { restore?.(); } catch { /* disposed view */ }
      }
      views.clear();
    }, host);
    sessions.set(reader, stop);
    host.addEventListener("unload", stop);
    observer.observe(host.document.body, Cu.cloneInto({ attributes: true, attributeFilter: ["class"] }, host));
    sync();
    if (load && hints && typeof FulltextReferenceView !== "undefined") {
      state.task = FulltextReferenceView.start({
        pdf, win, host, pairs, hints, load, allowed:originalHit, classify:inferred,
        ready(scan, source, book) {
          if (closed || sessions.get(reader) !== stop || reader._internalReader !== internal) return;
          if (hints.deferred) state.confirmed = recover(hints, source);
          state.scan = scan;
          state.book = book;
          for (const restore of views.values()) restore?.refresh?.();
        }
      });
    }
  }

  function close() {
    closed = true;
    for (const stop of sessions.values()) {
      try { stop(); } catch { /* closed tab */ }
    }
    sessions.clear();
  }

  return { watch, close, capture, write, layout, _test: { falseCitation, falseMatch, chemicalLabel, filterPage, protect,
    encode, decode, originalHit, legacySpread, inferred, reconcile, recover } };
})();
