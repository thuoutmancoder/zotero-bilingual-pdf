/* global Cu, FulltextComparison */
"use strict";

// A paired PDF repeats the bibliography at the same coordinates. Zotero's
// running-header detection can exclude it and then treat a number in a
// fraction as a citation. These are reader overlays, not PDF annotations.
var FulltextReaderLinks = (() => {
  const sessions = new Map();
  let closed = false;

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

  // DOI strings can occur in the masthead and again in a footnote.
  // A duplicated first page leads the reader to infer an internal link
  // from the entire footnote to its own translation. Check the actual
  // paired destination and text, not the size or position of the link.
  function duplicateDOI(link, chars, twins, index, matches) {
    if(link?.source!=="matched" || link.type!=="internal-link" || !twins ||
       !link.position?.rects?.length || link.position.rects.length>3)return false;
    const from=link.position.pageIndex ?? index, to=link.destinationPosition?.pageIndex;
    if(!Number.isInteger(from) || !Number.isInteger(to) || !twins.has(from) ||
       (from!==to && twins.get(from)!==to))return false;
    const rects=link.position.rects;
    let text="";
    const boxes=[];
    for(const g of chars){
      if(!g.rect || g.rotation)continue;
      const [a,b,c,d]=g.rect, x=(a+c)/2, y=(b+d)/2;
      if(rects.some(r=>x>=r[0] && x<=r[2] && y>=r[1] && y<=r[3])){
        const token=g.c.replace(/\s/g,"");
        text+=token;
        for(let k=0;k<token.length;k++)boxes.push([a,b,c,d]);
      }
      if(text.length>420)return false;
    }
    const m=/(?:\bdoi(?:\.org\/|:)?|^|[^\d])(10\.\d{4,9}\/[-._;()/:a-z0-9]{3,})/i.exec(text);
    if(!m)return false;
    const id=m[1].replace(/[.;:]+$/g,""),start=m.index+m[0].length-m[1].length;
    matches?.push({id,boxes:boxes.slice(start,start+id.length),from});
    return true;
  }

  // An inferred jump may also have displaced the reader's DOI link.
  // Reuse a verified HTTPS target already parsed on this very page.
  // Never convert arbitrary text or another publisher URL to a link.
  function restoreDOI(kept,{id,boxes,from},host){
    const parsed=kept.find(o=>{
      if(o.source!=="parsed" || o.type!=="external-link" || typeof o.url!=="string")return false;
      const path=/^https:\/\/doi\.org\/([^?#]+)$/i.exec(o.url)?.[1];
      try{return !!path && decodeURIComponent(path).toLowerCase()===id.toLowerCase();}
      catch{return false;}
    });
    if(!parsed || !boxes.length || !host)return;
    const [x,y,r,t]=boxes[0],em=t-y;
    if(em<=0 || boxes.some(([l,b,h,u],i)=>Math.abs(b-y)>em*.3 || Math.abs(u-t)>em*.3 ||
      h<=l || i && (Math.abs(l-boxes[i-1][2])>em*.55 || l<boxes[i-1][0])))return;
    const end=boxes.at(-1)[2];
    if(kept.some(o=>o.position?.rects?.some(([l,b,h,u])=>l<end && h>x && b<t && u>y)))return;
    const link={source:parsed.source,type:parsed.type,url:parsed.url,position:{pageIndex:from,rects:[[x,y,end,t]]}};
    kept.push(Cu.cloneInto(link,host));
  }

  function filterPage(page, basic, originals, twins, index, host) {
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
      if (!falseCitation(links[i], page.chars, candidates) &&
          !duplicateDOI(links[i],page.chars,twins,index,matches)) continue;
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
      for(const match of matches)restoreDOI(kept,match,host);
      originals.set(kept, links);
      page.overlays = kept;
    }
    return page;
  }

  // Both versions publish a page after merging PDF annotations with the
  // reader's guesses. Limit the adapter to a verified paired view, including
  // already-open tabs. No prototype, PDF bytes or source scan are changed.
  function protect(view, host, twins) {
    const owner = view._documentData || view;
    const method = owner === view ? "_mergeProcessedPageData" : "_composePage";
    const original = owner[method];
    if (typeof original !== "function" || !view._pdfPages) return;
    const descriptor = Object.getOwnPropertyDescriptor(owner, method);
    const originals = new WeakMap();
    const filter = (page, basic, index) => {
      try { return filterPage(page, basic, originals, twins, index, host); }
      catch { return page; } // Unsupported reader data must remain readable.
    };
    owner[method] = Cu.exportFunction((index, data) => {
      const basic = data && Cu.waiveXrays(data);
      return filter(original.call(owner, index, basic), basic, index);
    }, host);
    const installed = owner[method];
    for (const [index, page] of Object.entries(view._pdfPages)) {
      filter(page, owner._basicPages?.[index], Number(index));
    }
    return () => {
      if (owner[method] === installed) {
        if (descriptor) Object.defineProperty(owner, method, descriptor);
        else delete owner[method];
      }
      for (const page of Object.values(view._pdfPages || {})) {
        const previous = originals.get(page?.overlays);
        if (previous) page.overlays = previous;
      }
    };
  }

  async function watch(reader) {
    if (closed || reader?.type !== "pdf" || sessions.has(reader)) return;
    await reader._initPromise;
    const internal = reader._internalReader, primary = internal?._primaryView;
    if (!primary) return;
    await primary.initializedPromise;
    const pdf = Cu.waiveXrays(primary._iframeWindow).PDFViewerApplication?.pdfDocument;
    const pairs=pdf && FulltextComparison.pairsForLabels(await pdf.getPageLabels());
    if (!pairs) return;
    const twins=new Map();
    for(const {original,translation,supplement} of pairs)if(!supplement){
      twins.set(original-1,translation-1);twins.set(translation-1,original-1);
    }
    if (closed || sessions.has(reader) || reader._internalReader !== internal) return;
    const host = Cu.waiveXrays(reader._iframeWindow);
    if (host.closed || !host.document.body) return;
    const views = new Map();
    const sync = () => {
      const current = [internal._primaryView, internal._secondaryView].filter(Boolean);
      for (const [view, restore] of views) if (!current.includes(view)) {
        views.delete(view);
        try { restore?.(); } catch { /* disposed view */ }
      }
      for (const view of current) if (!views.has(view)) views.set(view, protect(view, host, twins));
    };
    const observer = new host.MutationObserver(Cu.exportFunction(sync, host));
    const stop = Cu.exportFunction(() => {
      sessions.delete(reader);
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
  }

  function close() {
    closed = true;
    for (const stop of sessions.values()) {
      try { stop(); } catch { /* closed tab */ }
    }
    sessions.clear();
  }

  return { watch, close, _test: { falseCitation, duplicateDOI, filterPage, protect } };
})();
