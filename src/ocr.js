/* global Zotero, FulltextScheduler, FulltextText, PDFLayout, Cu */
"use strict";

var FulltextOCR = (() => {
  let root, worker;
  const cache = new Map();
  let cacheSize = 0;
  const MAX_PIXELS = 15000000;

  function prefs() {
    const get = key => Zotero.Prefs.get("bilingualPDF." + key);
    const mode = get("recognitionMode"), dpi = Number(get("ocrDpi"));
    return { mode: ["native","hybrid","full"].includes(mode) ? mode : "hybrid",
      dpi: [200,300,450].includes(dpi) ? dpi : 300,
      verify: get("ocrVerify") !== false, cache: get("ocrCache") !== false };
  }

  function stop() {
    worker?.terminate();
    worker = null;
  }

  function bytes(win, name) {
    return new Promise((resolve,reject) => {
      const xhr = new win.XMLHttpRequest();
      xhr.open("GET", root + "vendor/ocr/" + name, true);
      xhr.responseType = "arraybuffer";
      xhr.timeout = 12000;
      xhr.onerror = xhr.ontimeout = () => reject(new Error("无法读取本地 OCR 组件。"));
      xhr.onload = () => xhr.response?.byteLength ? resolve(xhr.response) : xhr.onerror();
      xhr.send(null);
    });
  }

  function send(data, transfer) {
    return new Promise((resolve,reject) => {
      worker.onmessage = e => {
        if (e.data.failure) reject(new Error((globalThis.FulltextLocale?.en ? "OCR startup or recognition failed. " : "OCR 组件启动或识别失败。") + e.data.failure));
        else resolve(e.data.result);
      };
      worker.onerror = e => {
        e.preventDefault?.();
        reject(new Error((globalThis.FulltextLocale?.en ? "Could not run local OCR. " : "无法运行本地 OCR。") + (e.message || "")));
      };
      worker.postMessage(data,transfer);
    });
  }

  async function run(input, check) {
    try {
      return await FulltextScheduler.bounded(async register => {
        let cancelled = false;
        register(() => { cancelled = true; stop(); });
        if (!worker) {
          const win = Zotero.getMainWindow();
          const [wasm,model] = await Promise.all([bytes(win,"tesseract-core-lstm.wasm"),bytes(win,"eng.traineddata")]);
          if (cancelled) throw Error("OCR 已取消。");
          check();
          worker = new win.ChromeWorker("resource://bilingualpdf-ocr/ocr-worker.js");
          await send({wasm,model},[wasm,model]);
        }
        if (cancelled) throw Error("OCR 已取消。");
        check();
        return await send(input,[input.pixels]);
      },60000,check);
    } catch (e) {
      stop();
      throw e;
    }
  }

  async function test() {
    const win = Zotero.getMainWindow();
    const c = win.document.createElementNS("http://www.w3.org/1999/xhtml","canvas");
    c.width = 750; c.height = 110;
    const ctx=c.getContext("2d");
    ctx.fillStyle="white"; ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle="black"; ctx.font="42px Arial"; ctx.fillText("Magnetic materials 2026",25,66);
    const tsv = await FulltextScheduler.ocr(()=>{},()=>run({width:c.width,height:c.height,dpi:300,mode:"line",
      pixels:ctx.getImageData(0,0,c.width,c.height).data.buffer},()=>{}));
    if (!tsv.includes("Magnetic") || !tsv.includes("2026")) throw new Error("OCR 测试文字识别不完整。");
    return "本地英文 OCR 可用，已识别测试文字 Magnetic materials 2026。";
  }

  async function raster(layout, rect, dpi, job, jpeg=false, padding=0) {
    const {win,page,width,height}=layout;
    const [l,t,r,b]=rect||[0,0,width,height];
    const scale=Math.min(dpi/72,Math.sqrt(MAX_PIXELS/((r-l)*(b-t))),8000/(r-l),8000/(b-t));
    if (!(scale>0) || !Number.isFinite(scale)) throw Error("无法确定识别区域。");
    const frame={x:l,y:t,scale,width:Math.ceil((r-l)*scale),height:Math.ceil((b-t)*scale)};
    const canvas=win.document.createElement("canvas");
    try {
      canvas.width=frame.width; canvas.height=frame.height;
      const ctx=canvas.getContext("2d",{willReadFrequently:true});
      const opts=new win.Object();
      opts.viewport=page.getViewport(Cu.cloneInto({scale},win));
      opts.canvasContext=ctx;
      opts.transform=Cu.cloneInto([1,0,0,1,-l*scale,-t*scale],win);
      opts.annotationMode=0;
      opts.intent="print";
      const draw=Cu.waiveXrays(page.render(opts));
      await FulltextScheduler.bounded(cancel=>{
        cancel(()=>draw.cancel());
        return draw.promise;
      },35000,()=>job.check());
      job.check();
      if (jpeg && padding>0 && padding<=1 && frame.height<=144 && frame.width<960) {
        // The detector needs white margins around a raised group.
        // Real neighbours may touch the crop. Keep only its own pixels.
        const m=Math.ceil(padding*frame.height);
        const cut=ctx.getImageData(0,0,frame.width,frame.height);
        canvas.width+=2*m;canvas.height+=2*m;
        ctx.fillStyle="white";
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.putImageData(cut,m,m);
      }
      if (jpeg) return canvas.toDataURL("image/jpeg",.94);
      const raw=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      // Avoid transferring a cross-compartment canvas view to the worker.
      return {frame, pixels:new Uint8Array(raw).buffer};
    } finally { canvas.width=canvas.height=0; }
  }

  // This worker has a single message handler. Wait before allocating the
  // full RGBA frame as well, so queued papers don't retain large canvases.
  function recognize(layout,rect,job,lines,shapes) {
    return FulltextScheduler.ocr(()=>job.check(),()=>recognizeFrame(layout,rect,job,lines,shapes));
  }
  async function recognizeFrame(layout,rect,job,lines,shapes) {
    const {frame,pixels}=await raster(layout,rect,job.ocr.dpi,job);
    const rgba=new Uint8Array(pixels);
    for (const line of lines) {
      if(!line.probes?.length) continue;
      shapes.set(line,line.probes.map(p=>({...p,value:FulltextRecognition.inkSymbol(p,frame,rgba)})));
    }
    const {width,height,scale}=frame, mode=rect?"line":"page";
    const dpi=Math.max(70,Math.round(scale*72));
    let key,tsv;
    if (job.ocr.cache) {
      try {
        const hash=await Zotero.getMainWindow().crypto.subtle.digest("SHA-256",pixels);
        key=[width,height,dpi,mode,...new Uint32Array(hash)].join("/");
        tsv=cache.get(key);
      } catch { /* OCR remains available without WebCrypto. */ }
    }
    if (tsv===undefined) {
      job.check();
      tsv=await run({width,height,dpi,mode,pixels},()=>job.check());
      if (key && tsv.length<=500000 && prefs().cache) {
        cacheSize-=cache.get(key)?.length || 0;
        cache.set(key,tsv);
        cacheSize+=tsv.length;
        while (cacheSize>6000000 || cache.size>256) {
          const oldest=cache.keys().next().value;
          cacheSize-=cache.get(oldest).length;
          cache.delete(oldest);
        }
      }
    } else job.ocr.hits++;
    return FulltextRecognition.rows(tsv,frame);
  }

  function prepare() {
    const options=prefs();
    if (!options.cache) clear();
    return {...options, pages:0, added:0, repaired:0, hits:0, review:[], failed:[], tail:null};
  }

  async function processPage(layout,number,total,job) {
    const s=job.ocr, R=FulltextRecognition;
    const {width,height}=layout;
    const {lines=[],references=new Set(),hasRaster}=layout.capture||{};
    delete layout.capture;
    const pp=layout.structure;
    delete layout.structure;
    if(pp && s.verify) FulltextAI.checkStructure(lines,pp.rows,s.ai);
    if (FulltextAI.mark(lines,layout.regions,s.ai)) {
      layout.blocks=PDFLayout.groupsForPage(lines,width,height,references,layout.regions)
        .concat(layout.blocks.filter(b=>b.rotation));
    }
    const inspect=R.inspect({...layout,capture:{lines,references,hasRaster}},s);
    const previous=s.tail;
    s.tail=null;
    if (!inspect) return FulltextAI.finish(layout,s.ai);
    const {full,scan,broken}=inspect;
    if(scan)layout.scanned=true;
    const english=!!globalThis.FulltextLocale?.en;
    const announce=desc=>job.report(english ? "Page "+number+" / "+total+" · Local OCR · "+globalThis.FulltextLocale.t(desc)+"…" : "第 "+number+" / "+total+" 页 · 本地 OCR "+desc+"…",3+2*(number-1)/total);
    const changes=[],shapes=new Map();
    let extras=[],tail,onlyReferences=false;
    try {
      let pageRows=pp?.rows||[];
      if (full) {
        announce(pageRows.length?"核对本地识别行坐标":scan?"识别扫描页":"复核整页");
        if (!pageRows.length) pageRows=await recognize(layout,null,job,broken,shapes);
        FulltextAI.mark(pageRows,layout.regions,s.ai);
        if (scan && pp?.rows?.length){
          pageRows=R.scanRows(R.mergeScanPrefixes(pageRows),layout.regions,width,height);
          onlyReferences=R.scanReferences(pageRows,layout.regions);
          if(!onlyReferences){
            const gaps=R.scanGaps(pageRows,layout.regions,width,height,
              lines.map(l=>l.rect).concat(layout.blocks.map(b=>b.rect)));
            if(s.verify)for(const gap of gaps.slice(0,3)){
              job.check();
              try{
                const local=await recognize(layout,gap.crop,job,[],new Map());
                const line=R.scanGapLine(gap,local);
                if(line){pageRows.push(line);s.repaired++;}
              }catch{
                job.check(); // preserve the scanned strip if recognition was unavailable
              }
            }
          }
          const displays=(layout.regions||[]).filter(r=>r.role==="formula" && r.latex);
          if(s.verify && (displays.length || pageRows.some(R.needsWordCheck))){
            try{
              const alternate=await recognize(layout,null,job,[],new Map());
              s.repaired+=R.checkWords(pageRows,alternate);
              for(const reg of displays){
                const row=R.align(reg,alternate);
                if(row?.conf>=90 && row.text.length<=280 && row.words.every(w=>w.conf>=75))
                  reg.witness=row.text;
              }
            }catch{
              job.check(); // retain the primary reading if word verification was unavailable
            }
          }
        }
        job.check();
      }
      for (const [i,line] of broken.entries()) {
        let found;
        if (full||pp) found=R.align(line,pageRows);
        // Paddle's text transcript cannot distinguish a TeX minus in a
        // digit slot from an actual digit. Keep the local ink check.
        if ((!full&&!found) || (pp && line.probes?.length && !shapes.has(line))) {
          const [x,y,r,b]=line.rect;
          announce(english ? "checking line "+(i+1)+" / "+broken.length : "核对 "+(i+1)+" / "+broken.length+" 行");
          const rows=await recognize(layout,[Math.max(0,x-2),Math.max(0,y-1),
            Math.min(width,r+2),Math.min(height,b+1)],job,[line],shapes);
          found=R.align(line,rows)||found;
        }
        const updated=R.repair(line.text,found,shapes.get(line));
        if (updated!==line.text) changes.push([line,updated]);
      }
      if (full) {
        // Coordinates of every source line are reserved, even when the
        // translator skips it (e.g. a byline, reference or equation).
        const protectedRects=lines.map(l=>l.rect).concat(layout.blocks.map(b=>b.rect));
        const candidates=R.readingOrder(R.available(pageRows,protectedRects),width);
        PDFLayout.markPublicationIdentifiers(candidates,height);
        const section=PDFLayout.referenceLines(candidates,width,height,previous);
        tail=section.continuation;
        if (section?.kept?.size) layout.refLines = (layout.refLines || []).concat(Array.from(section.kept));
        extras=PDFLayout.groupsForPage(candidates,width,height,section.kept);
        // Bound the text boxes against ink which was deliberately kept.
        const keep=pageRows.filter(l=>!candidates.includes(l)).map(l=>l.rect).concat(protectedRects);
        extras=extras.filter(block=>{
          if (!scan && (block.lines.length<2 || block.text.length<70)) return false;
          if (FulltextAI.legend(block,width)) return false;
          return R.safeScanBox(block,keep);
        });
      }
      job.check();
      if (changes.length) {
        const repaired=new Map(changes);
        const updated=lines.map(line=>repaired.has(line)?{...line,text:repaired.get(line)}:line);
        const revised=PDFLayout.groupsForPage(updated,width,height,references,layout.regions);
        layout.blocks=revised.concat(layout.blocks.filter(b=>b.rotation));
      }
      layout.blocks.push(...extras);
      if(extras.length) layout.hasText=true;
      s.tail=tail;
      s.pages++;
      s.added+=extras.length;
      s.repaired+=changes.length;
      if ((broken.length>changes.length || (scan&&!onlyReferences&&!extras.length&&!layout.blocks.length)) &&
          s.review.at(-1)!==number) s.review.push(number);
    } catch(e) {
      job.check();
      s.failed.push(number);
      Zotero.debug("本地 OCR 未能完成第 "+number+" 页，保留原提取结果。"+String(e?.name||""));
    }
    FulltextAI.finish(layout,s.ai);
  }

  function summary(s) {
    if (!s || s.mode==="native") return "";
    if (globalThis.FulltextLocale?.en) {
      const pages = xs => xs.slice(0,5).join(", ") + (xs.length>5 ? "…" : "");
      const a = s.ai, parts = [];
      if (s.pages) parts.push("OCR pages "+s.pages);
      if (s.added) parts.push("Segments recovered "+s.added);
      if (s.repaired) parts.push("Lines repaired "+s.repaired);
      if (s.hits) parts.push("Cache hits "+s.hits);
      if (s.review.length) parts.push("Check pp. "+pages(s.review));
      if (s.failed.length) parts.push("OCR failed. Kept original on pp. "+pages(s.failed));
      if (a?.pages) parts.push("CPU layout pages "+a.pages);
      if (a?.ppPages) parts.push((a.engine==="onnx"?"ONNX":"PP-StructureV3 compatibility")+
        " pages "+a.ppPages+" · Equation regions "+a.ppFormulas);
      if (a?.seams) parts.push("Segments joined "+a.seams);
      if (a?.formulaWarnings?.length) parts.push("Could not read equations. Kept originals on pp. "+pages(a.formulaWarnings));
      if (a?.ocrWarnings?.length) parts.push("Basic recognition on pp. "+pages(a.ocrWarnings));
      if (a?.failed.length) parts.push("Switched to basic recognition. Unavailable · "+pages(a.failed));
      return parts.length ? " · " + parts.join(" · ") : "";
    }
    const pages=xs=>xs.slice(0,5).join("、")+(xs.length>5?" 等":"");
    let result=s.pages?"，OCR 处理 "+s.pages+" 页":"";
    if (s.added) result+="，补入 "+s.added+" 段";
    if (s.repaired) result+="，修正 "+s.repaired+" 行";
    if (s.hits) result+="，命中缓存 "+s.hits+" 次";
    if (s.review.length) result+="，建议核对第 "+pages(s.review)+" 页";
    if (s.failed.length) result+="，第 "+pages(s.failed)+" 页 OCR 失败，已回退原文";
    const a=s.ai;
    if (a?.pages) result+="，本地版面分析 "+a.pages+" 页（CPU）";
    if (a?.ppPages) result+="，"+(a.engine==="onnx"?"ONNX":"PP-StructureV3 兼容")+" 识别 "+
      a.ppPages+" 页，公式区域 "+a.ppFormulas+" 个";
    if (a?.seams) result+="，版面辅助衔接 "+a.seams+" 处";
    if (a?.formulaWarnings?.length) result+="，第 "+pages(a.formulaWarnings)+" 页公式识别异常，已保留原式";
    if (a?.ocrWarnings?.length) result+="，第 "+pages(a.ocrWarnings)+" 页切换到基础识别";
    if (a?.failed.length) result+="，"+pages(a.failed)+" 不可用，已用基础识别继续";
    return result;
  }
  function clear() { cache.clear(); cacheSize = 0; FulltextAIService.clearCache(); }
  function resources() {
    return Services.io.getProtocolHandler("resource").QueryInterface(Ci.nsIResProtocolHandler);
  }
  function close() {
    stop(); clear();
    resources().setSubstitution("bilingualpdf-ocr", null);
  }
  function init(url) {
    root=url;
    resources().setSubstitution("bilingualpdf-ocr", Services.io.newURI(root));
  }
  return { init, close, prepare, processPage, summary, raster, ui: { test,clear,...FulltextAIService.ui } };
})();
