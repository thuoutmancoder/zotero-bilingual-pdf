/* global Cu, FulltextScheduler, FulltextSpread, FulltextDestinations */
"use strict";

// A reference detector can interpret "1.72 mL" on a translated pair as
// bibliography entry 1. Checking the click's rectangle alone misses this.
// Feed the reader a temporary original-only view and remap its own results.
// No paper text, actions, or addresses are added to the PDF or to the profile.
var FulltextReferenceView = (() => {
  const byteLimit = 48 * 1024 * 1024;
  const web = value => typeof value === "string" && /^https?:\/\/[^\s\u0000-\u001f]+$/i.test(value);
  let pending = Promise.resolve();

  function supported(hints, pairs, count) {
    if (!hints || !hints.pageData.size || hints.pageData.size > 100) return false;
    const total = pairs ? pairs.filter(x => !x.supplement).length : count;
    if (hints.pageData.size !== total) return false;
    // No recoverable references, or a partially supported/rotated original.
    // Leave the inexpensive geometry filter in place.
    return !!hints.deferred || Array.from(hints.pageData.values()).some(row => row.length > 4);
  }

  // Only the original page number and projected rectangle are used for
  // navigation. All text and styling comes from the running reader's scan.
  function project(pages, hints, allowed, classify) {
    const indices = Array.from(hints.pageData.keys());
    const rows = new Map(), references = new WeakMap();
    let charsLeft = 750000;
    function transform(rects, page) {
      const row = hints.pageData.get(page);
      if (!row || !Array.isArray(rects) || !rects.length || rects.length > 100) return;
      const [x,y,w] = row;
      const dx = hints.mode === "D" ? 0 : (hints.mode === "R" ? w + 14 : 0) - x;
      const dy = hints.mode === "D" ? 0 : -y;
      const boxes = [];
      for (const box of rects) {
        if (box?.length !== 4) return;
        const [l,b,r,t] = box;
        if (![l,b,r,t].every(Number.isFinite)) return;
        boxes.push([l+dx,b+dy,r+dx,t+dy]);
      }
      return boxes;
    }
    function position(raw) {
      if (!Number.isInteger(raw?.pageIndex)) return;
      const pageIndex = indices[raw.pageIndex];
      const rects = transform(raw.rects, pageIndex);
      if (!rects) return;
      const result = { pageIndex, rects };
      // In an alternating PDF the following page is the translation.
      // Keep the entire citation preview and target its first original page.
      if (raw.nextPageRects && indices[raw.pageIndex + 1] === pageIndex + 1) {
        const more = transform(raw.nextPageRects, pageIndex + 1);
        if (more) result.nextPageRects = more;
      }
      return result;
    }
    function reference(raw) {
      if (!raw || typeof raw !== "object") return;
      if (references.has(raw)) return references.get(raw);
      const target = position(raw.position);
      if (!target || !Array.isArray(raw.chars) || !raw.chars.length) return;
      charsLeft -= raw.chars.length;
      if (charsLeft < 0) throw new Error("Reference preview too large");
      const chars = [];
      for (const ch of raw.chars) {
        if (typeof ch.c !== "string") return;
        const item = { c:ch.c, spaceAfter:!!ch.spaceAfter, lineBreakAfter:!!ch.lineBreakAfter,
          bold:!!ch.bold, italic:!!ch.italic };
        if (web(ch.url)) item.url = ch.url;
        chars.push(item);
      }
      const result = { position:target, chars };
      if (Number.isInteger(raw.index)) result.index = raw.index;
      if (typeof raw.text === "string") result.text = raw.text;
      references.set(raw, result);
      return result;
    }
    for (const [source, index] of indices.entries()) {
      const hits = [];
      for (const raw of pages[source]?.overlays || []) {
        const kind = classify(raw);
        if (!kind) continue;
        const start = position(raw.position);
        if (start?.pageIndex !== index) continue;
        const item = { type:raw.type, position:start };
        if (raw.source) item.source = raw.source;
        // Two releases of the reader may detect different internal citations
        // in the same paper. Here the reader has the actual originals alone.
        // A parsed web address additionally needs the original export's
        // matching location. Never infer an address from the metadata.
        if (kind === 3 && allowed(item, hints, index) !== true) continue;
        if (kind === 1) {
          item.destinationPosition = position(raw.destinationPosition);
          if (!item.destinationPosition) continue;
        } else if (kind === 2) {
          if (!raw.references?.length) continue;
          item.references = Array.from(raw.references, reference);
          if (!item.references.every(Boolean)) continue;
        } else {
          if (!web(raw.url)) continue;
          item.url = raw.url;
        }
        hits.push(item);
      }
      if (hits.length) rows.set(index, hits);
    }
    return rows;
  }

  // Accept a page only when the new scan and the recorded trim boxes agree.
  async function validate(doc, hints, check) {
    if (doc.numPages !== hints.pageData.size) return false;
    let i = 0;
    for (const [x,y,w,h] of hints.pageData.values()) {
      check();
      const pg = Cu.waiveXrays(await doc.getPage(++i));
      const expected = [x,y,x+w,y+h];
      if (pg.rotate || pg.userUnit && pg.userUnit !== 1 ||
          !expected.every((v,k) => Math.abs(pg.view[k]-v) < .02)) return false;
    }
    return true;
  }

  const covers=([l,b,r,t],x,y)=>x>=l-.6 && x<=r+.6 && y>=b-.6 && y<=t+.6;

  // Trust a preview only after the reader has recovered the actual
  // numbered entry, its source rectangle and two independent self-links.
  // This also works for paired PDFs exported before this repair existed.
  function numbered(rows,records,hints,pairs) {
    if(!records?.length)return;
    const originals=Array.from(hints.pageData.keys());
    const twins=new Map(pairs?.filter(p=>!p.supplement).map(p=>[p.original-1,p.translation-1]));
    const pages=new Map(), proven=new Set(), refs=new Map(), groups=new Set();
    const missing=new Set();
    for(const [i,index] of originals.entries()){
      const [l,b,w]=hints.pageData.get(index);
      const dx=hints.mode==="D"?0:(hints.mode==="R"?w+14:0)-l;
      const dy=hints.mode==="D"?0:-b;
      const boxes=records.filter(r=>r.i===i).map(r=>({...r,rect:r.rect.map((v,j)=>v+(j%2?dy:dx))}));
      const twin=hints.mode==="D"?twins.get(index):index;
      if(!Number.isInteger(twin))return;
      const offset=hints.mode==="D"?0:(hints.mode==="R"?-1:1)*(w+14);
      pages.set(index,{boxes,twin,offset,middle:w+7});
      if(twin!==index)pages.set(twin,{translated:true,source:index});
      for(const hit of rows.get(index)||[]){
        if(hit.type!=="citation" || !hit.references?.length || hit.references.length>48)continue;
        const [x,y,X,Y]=hit.position.rects[0];
        const ids=hit.references.map(r=>r.index);
        const source=boxes.find(r=>r.number===ids[0] && covers(r.rect,(x+X)/2,(y+Y)/2));
        if(!source || !hit.references.every(r=>r.index>0 && r.index<=9999 &&
            r.text?.trimStart().startsWith("["+r.index+"]") && originals.includes(r.position.pageIndex)))continue;
        if(source.self && hit.references[0].position.pageIndex!==index)proven.add(source.number);
        for(const r of hit.references){
          const prior=refs.get(r.index);
          if(prior && (prior.position.pageIndex!==r.position.pageIndex ||
             prior.position.rects[0].some((v,j)=>Math.abs(v-r.position.rects[0][j])>1)))missing.add(r.index);
          else refs.set(r.index,r);
        }
        groups.add(ids.join());
      }
    }
    for(const n of missing)refs.delete(n);
    if(proven.size<2 || refs.size<3)return;
    const mirror=new Map();
    for(const [n,ref] of refs){
      const {pageIndex,rects,nextPageRects}=ref.position;
      const {offset,twin}=pages.get(pageIndex);
      const shift=(boxes,dx)=>boxes.map(([x,y,X,Y])=>[x+dx,y,X+dx,Y]);
      const position={pageIndex:twin,rects:shift(rects,offset)};
      const following=pages.get(pageIndex+1);
      if(nextPageRects && following?.twin===twin+1)position.nextPageRects=shift(nextPageRects,following.offset);
      mirror.set(n,{...ref,position});
    }
    return {pages,refs,mirror,groups};
  }

  // A group can move when a translated sentence changes length. Locate
  // the printed brackets on that side. Do not copy the English hit box.
  function relink(page,index,book,originals,host) {
    const info=book?.pages.get(index),chars=page?.chars;
    if(!info || !chars?.length || chars.length>50000 || !Array.isArray(page.overlays))return page;
    const base=info.translated?book.pages.get(info.source):info;
    const old=page.overlays;
    let keep,budget=120;
    // A leading exponent of a fraction may seed a spurious bibliography
    // entry covering a whole column. The paired scan then links charges
    // in the body to it. Remove only guesses for a confirmed conflicting
    // number with neither its original target nor a bracketed label.
    for(let k=old.length-1;k>=0;k--){
      const o=old[k];
      if(o.source || (o.type!=="reference" && o.type!=="citation") || o.references?.length!==1)continue;
      const r=o.references[0],n=r?.index,at=r?.position?.pageIndex;
      if(!Number.isInteger(at) || !book.refs.has(n) || book.refs.get(n).position.pageIndex===at ||
         book.mirror.get(n)?.position.pageIndex===at || typeof r.text!=="string" ||
         r.text.trimStart().startsWith("["+n+"]"))continue;
      keep??=old.slice();
      keep.splice(k,1);
    }
    for(let i=0;i<chars.length;i++){
      if(chars[i].c!=="[")continue;
      if(--budget<0)break;
      let label="[";
      const first=chars[i].rect;
      if(!first)continue;
      let end=first;
      for(let j=i+1;j<Math.min(chars.length,i+96);j++){
        const g=chars[j],rect=g.rect;
        if(!rect || !/^[\d ,，、;；–—−\]\-]$/u.test(g.c) ||
           rect[0]<end[0]-.35 || rect[0]>end[2]+(first[3]-first[1])*.8 ||
           Math.max(rect[1],first[1])>=Math.min(rect[3],first[3]))break;
        label+=g.c;
        end=rect;
        if(g.c==="]")break;
      }
      const ids=FulltextDestinations.numbers(label);
      if(!ids)continue;
      const rect=[first[0],Math.min(first[1],end[1]),end[2],Math.max(first[3],end[3])];
      const x=(rect[0]+rect[2])/2,y=(rect[1]+rect[3])/2;
      const translated=info.translated || (base.offset && (x>base.middle)===(base.offset>0));
      const refs=translated?book.mirror:book.refs;
      const group=ids.map(n=>refs.get(n));
      if(!group.every(Boolean) || group.some(r=>r.position.pageIndex<index ||
          r.position.pageIndex===index && r.position.rects.some(q=>covers(q,x,y))))continue;
      const repeated=book.groups.has(ids.join());
      // In tables the reader may not infer a citation at all. Require
      // a matching named annotation, and the same label on the source.
      const named=base.boxes.some(r=>r.number===ids[0] && (translated || covers(r.rect,x,y)));
      if(!repeated && !(named && ids.length===1))continue;
      const hits=[];
      let blocked=false,internal=false;
      const links=keep||old;
      for(let k=0;k<links.length;k++){
        const hit=links[k];
        if(!hit.position?.rects?.some(r=>covers(r,x,y)))continue;
        if(hit.type==="internal-link" && hit.source==="annotation")internal=true;
        else if(hit.type!=="citation" || hit.source)blocked=true;
        hits.push(k);
      }
      // Unlinked repetitions are accepted in prose only before the
      // bibliography and only for groups independently seen in this PDF.
      if(blocked)continue;
      if(!internal){
        if(!repeated || group[0].position.pageIndex===index)continue;
        const prev=chars[i-1],box=prev?.rect;
        if(!box || !/^[\p{L}.,;，。；）)]$/u.test(prev.c) || prev.lineBreakAfter ||
           first[0]<box[2]-1 || first[0]-box[2]>(box[3]-box[1])*.65 ||
           first[1]-box[1]<(box[3]-box[1])*.12 || first[1]>=box[3] ||
           first[3]-first[1]>(box[3]-box[1])*.9)continue;
      }
      const hit={type:"citation",position:{pageIndex:index,rects:[rect]},references:group};
      const copy=Cu.waiveXrays(Cu.cloneInto(hit,host));
      keep??=old.slice();
      for(const k of hits.reverse())keep.splice(k,1);
      keep.push(copy);
    }
    if(keep){
      originals.set(keep,originals.get(old)||old);
      page.overlays=keep;
    }
    return page;
  }

  // Zotero 11 keeps page-level URLs separate from its citation table.
  // Reading only getLegacyLinks() would classify genuine DOI hits as new
  // guesses. Discard each page's character list before requesting the next.
  async function withParsedLinks(pdf, win, records, check) {
    if (!pdf.getPageDataWithLinks) return records;
    if (!records || !Number.isInteger(pdf.numPages) || pdf.numPages < 1 || pdf.numPages > 100) return;
    const result = Object.create(null);
    for (let i = 0; i < pdf.numPages; i++) {
      check();
      const arg = win ? Cu.cloneInto({pageIndex:i}, win) : {pageIndex:i};
      const basic = Cu.waiveXrays(await pdf.getPageDataWithLinks(arg));
      check();
      if (!basic) return;
      const overlays = [...(records[i]?.overlays || [])];
      for (const hit of basic.parsedLinks || []) {
        // A publisher's printed www. address can omit its scheme. Retain
        // the reader's hit area, never supply or reconstruct a destination.
        if (hit.type === "external-link" && hit.source === "parsed") {
          overlays.push({ type:hit.type, source:hit.source, position:hit.position });
        }
      }
      result[i] = { overlays };
    }
    return result;
  }

  // Limit the additional scan to one document across all windows. A closed
  // tab releases its own temporary worker, never the displayed PDF worker.
  function start({ pdf, win, host, pairs, hints, load, allowed, classify, ready }) {
    if (!load || !win.pdfjsLib?.getDocument || !pdf.getData || !supported(hints, pairs, pdf.numPages)) return;
    let cancelled = false, task;
    function check() {
      if (cancelled || host.closed || win.closed) throw new Error("Closed reference view");
    }
    async function dispose() {
      const active = task;
      task = null;
      try { await active?.destroy(); } catch { /* already closed */ }
    }
    function cancel() {
      cancelled = true;
      void dispose();
    }
    async function run() {
      check();
      if (pdf.getDownloadInfo && (await pdf.getDownloadInfo())?.length > byteLimit) return;
      check();
      const data = Cu.waiveXrays(await pdf.getData());
      if (!data?.byteLength || data.byteLength > byteLimit) return;
      check();
      load();
      let records;
      const bytes = await FulltextSpread.originalView(new Uint8Array(data), pairs, check, value=>{records=value;});
      check();
      if (bytes.byteLength > byteLimit) return;
      const options = Cu.cloneInto({ data:bytes, verbosity:0, disableFontFace:true,
        disableAutoFetch:true, disableStream:true, isEvalSupported:false, useWorkerFetch:false }, win);
      try {
        task = Cu.waiveXrays(win.pdfjsLib.getDocument(options));
        const original = Cu.waiveXrays(await task.promise);
        if (!await validate(original, hints, check)) return;
        check();
        const result = Cu.waiveXrays(await (original.getLegacyLinks
          ? original.getLegacyLinks() : original.getProcessedData()));
        check();
        const pages = original.getLegacyLinks
          ? (hints.deferred ? await withParsedLinks(original, win, result, check) : result)
          : result.pages;
        if (!pages) return;
        check();
        const rows = project(pages, hints, allowed, classify);
        const projected = new Map();
        for (const [index,hits] of rows) {
          projected.set(index, Cu.waiveXrays(Cu.cloneInto(hits, host)));
        }
        check();
        if (projected.size || hints.deferred)
          ready(projected, hints.deferred ? pages : undefined, numbered(rows,records,hints,pairs));
      } finally {
        await dispose();
      }
    }
    pending = pending.then(() => {
      if (cancelled) return;
      return FulltextScheduler.bounded(register => {
        register(cancel);
        return run();
      }, 90000, check);
    }).catch(() => { /* the ordinary paired view remains usable */ });
    return { cancel, done: pending };
  }
  return { start, withParsedLinks, relink, _test: { project, supported, validate, numbered } };
})();
