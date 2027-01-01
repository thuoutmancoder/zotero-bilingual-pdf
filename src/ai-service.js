/* global FulltextPlatform, FulltextAI, FulltextOCR, FulltextRecognition, FulltextScheduler, Zotero, ChromeUtils, Ci, Cc, IOUtils */
"use strict";

var FulltextAIService = (() => {
  const english = !!globalThis.FulltextLocale?.en;
  const pref = key => Zotero.Prefs.get("bilingualPDF."+key);
  const workers = new Set();
  const results = new Map();
  let savedChars=0;
  function clearCache() { results.clear();savedChars=0; }
  async function cacheKey(image,hints,path) {
    const bytes=new TextEncoder().encode(image);
    const digest=await Zotero.getMainWindow().crypto.subtle.digest("SHA-256",bytes);
    return JSON.stringify([path,hints,...new Uint32Array(digest)]);
  }
  const checkNothing = () => {};
  const validStructure = path => !!FulltextPlatform.location(path);
  const cpu = name => typeof name==="string" && /^CPU(?:\.0)?$/.test(name);

  async function describe() {
    const host = FulltextPlatform.current();
    const path = pref("structureWorker");
    const info = {host:host.label, archive:FulltextPlatform.archive(host), name:"", issue:""};
    if (!path) return info;
    try {
      const kit = await FulltextPlatform.resolve(path,host);
      info.name = kit.name;
      info.engine = kit.engine;
      info.legacy = kit.legacy;
    } catch (error) { info.issue = String(error.message || "无法读取组件。").slice(0,120); }
    return info;
  }
  let stopped=false;

  let choosing=false;
  async function choose(win, folder=true) {
    if (choosing) throw Error("正在验证另一个识别包，请稍候。");
    choosing=true;
    try { return await selectAndTest(win,folder); }
    finally { choosing=false; }
  }
  async function selectAndTest(win, folder=true) {
    const name="SFB-Structure.py";
    const picker=Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    const en=globalThis.FulltextLocale?.en;
    const title=folder ? (en ? "Choose a trusted, extracted ONNX kit to test" : "选择可信的 ONNX 识别包文件夹并测试") :
      (en ? "Choose a trusted script to test · " : "选择可信的本地识别组件并测试 ")+name;
    picker.init(win.browsingContext,title,folder?Ci.nsIFilePicker.modeGetFolder:Ci.nsIFilePicker.modeOpen);
    if (!folder) picker.appendFilter(name,name);
    if (await new Promise(resolve=>picker.open(resolve))!==Ci.nsIFilePicker.returnOK) return;
    if (stopped || win.closed) return;
    const path=folder ? await FulltextPlatform.findKit(picker.file.path) : picker.file.path;
    const result=await testStructure(path);
    if (stopped || win.closed) return;
    clearCache();
    Zotero.Prefs.set("bilingualPDF.structureWorker",path);
    return result;
  }

  function localWorker(path) {
    let proc,kit,dead=false;
    function close() {
      dead=true;
      workers.delete(close);
      if (proc) {
        proc.kill().catch(()=>{});
        proc=null;
      }
    }
    workers.add(close);
    async function run(image,check,parse=false,hints=[]) {
      return FulltextScheduler.bounded(async register=>{
        register(close);
        const launchMsg = () => kit?.kit?.startsWith("macos-")
          ? "组件启动被 macOS 拦截或中断。请在终端执行 xattr -dr com.apple.quarantine 后加上解压文件夹路径，再重新选择文件夹。"
          : "组件启动失败，请检查程序及同目录的依赖文件。";
        if (!proc) {
          kit = await FulltextPlatform.resolve(path);
          const command = kit.command;
          const {Subprocess}=ChromeUtils.importESModule("resource://gre/modules/Subprocess.sys.mjs");
          if (dead||stopped) throw Error("已停止识别。");
          // Older PP-Structure workers require an explicit final argument.
          // Ignore obsolete device settings, including on an in-place update.
          try {
            proc=await Subprocess.call({command,arguments:["-I","-B","-u",path,"CPU"],stderr:"pipe"});
          } catch {
            throw Error(launchMsg());
          }
          if (dead||stopped) { close();throw Error("已停止识别。"); }
          // On Windows the GUI has no inherited stderr handle. Give the
          // worker its own pipe and drain it without logging document data.
          const errors=proc.stderr;
          (async()=>{ while (await errors.readString()) {} })().catch(()=>{});
        }
        if (dead||stopped) { close();throw Error("已停止识别。"); }
        check();
        try {
          const head=parse?"S"+JSON.stringify(hints)+"\t":"L";
          await proc.stdin.write(head+image.slice(image.indexOf(",")+1)+"\n");
        } catch { throw Error(launchMsg()); }
        let length;
        try { length=await proc.stdout.readUint32(); }
        catch (err) {
          if (kit?.kit?.startsWith("macos-") && err?.code !== "DEADLINE_EXCEEDED" && !dead && !stopped) {
            throw Error(launchMsg());
          }
          throw err;
        }
        if (length<2 || length>1500000) throw Error("本地组件响应格式错误。");
        const result=await proc.stdout.readJSON(length);
        if (!Array.isArray(result?.regions) || !cpu(result.device) ||
            Object.values(result.structure?.devices || {}).some(d=>d!=='' && !cpu(d)) ||
            result.engine && result.engine !== kit.engine) {
          throw Error("组件响应无效，请确认组件版本、平台及模型文件。");
        }
        if(parse && !Array.isArray(result.structure?.rows)) throw Error("组件未返回正文识别结果。");
        result.device = 'CPU';
        result.engine = kit.engine;
        return result;
      },parse?180000:proc?25000:90000,check);
    }
    return {run,close};
  }

  // One process reads one length-prefixed response at a time. Reuse a
  // bounded number of model instances instead of loading a full copy per
  // document. Pages, caches and counters stay with the job.
  const pool = new Map();
  let clients = 0;
  function acquire(path, probe=false) {
    let released = false;
    clients++;
    function close() {
      if (released) return;
      released = true;
      if (--clients) return;
      for (const entry of pool.values()) entry.worker.close();
      pool.clear();
    }
    async function run(image,check,parse,hints) {
      const attempt = () => FulltextScheduler.inference(check, async slot => {
        if (released || stopped) throw Error("已停止识别。");
        let entry = pool.get(slot);
        if (probe || entry?.path !== path) {
          entry?.worker.close();
          entry = {path,worker:localWorker(path)};
          pool.set(slot,entry);
        }
        try {
          return await entry.worker.run(image,check,parse,hints);
        } catch (error) {
          // Never read a late reply as the first frame of the next document.
          entry.worker.close();
          pool.delete(slot);
          check();
          throw error;
        }
      });
      try { return await attempt(); }
      catch (error) {
        // A suspended host can expire a local read before the worker has
        // resumed. The failed pipe is gone. Requeue this frame once on a
        // healthy slot, without retrying bad kits, probes or remote calls.
        if (probe || released || stopped || error?.code!=="DEADLINE_EXCEEDED") throw error;
        check();
        return attempt();
      }
    }
    return {run,close};
  }

  // Print only the suspect line for geometry. Extra OCR passes read
  // a few isolated digits, and only when the line itself was incomplete.
  async function scanScripts(layout,job,local,check){
    const R=FulltextRecognition,raw=layout.structure.rows;
    if(!raw.some(l=>R.raisedCandidate(l)||R.indexPair(l)))return;
    const rows=R.scanRows(raw.map((l,i)=>({...l,slot:i})),layout.regions,layout.width,layout.height);
    let budget=6,extra=12;
    for(const row of rows){
      const token=R.raisedCandidate(row),pair=R.indexPair(row);
      if(!token && !pair)continue;
      if(!budget--)break;
      try{
        check();
        const {frame,pixels}=await FulltextOCR.raster(layout,row.rect,576,job);
        const rgba=new Uint8Array(pixels);
        if(pair)raw[row.slot].lowered=R.loweredInk(pair,frame,rgba);
        if(!token)continue;
        const group=R.raisedGroups(token,frame,rgba);
        if(!group)continue;
        const {raw:text,part}=token;
        const probe={raw:text,part,widths:group.widths,shape:group.shape,
          hit:R.raisedReading(text,group,text)};
        raw[row.slot].raised=probe;
        if(probe.hit || !extra)continue;
        const {x,y,scale:s}=frame;
        const rect=[Math.max(0,x+(group.x-1)/s),Math.max(0,y+(group.top-1)/s),
          Math.min(layout.width,x+(group.r+2)/s),Math.min(layout.height,y+(group.bottom+1)/s)];
        for(const [dpi,pad]of [[576,1],[936,1],[720,1],[480,.3],[1152,1]]){
          if(!extra || probe.conflict)break;
          extra--;check();
          const image=await FulltextOCR.raster(layout,rect,dpi,job,true,pad);
          check();
          const reading=await local.run(image,check,true,[]);
          if(R.confirmRaised(probe,reading.structure,dpi))break;
        }
      }catch{
        check(); // optional scan evidence, cancellation is still final
      }
    }
  }

  function open(job) {
    if (job.ocr.mode === "native" || !pref("useStructure")) return;
    const stats = job.ocr.ai = {
      pages:0, paragraphs:0, matched:0, protected:0, regions:0, failed:[], seams:0,
      ppPages:0, ppRows:0, ppFormulas:0, ppChecked:0
    };
    const structurePath=pref("structureWorker");
    const local=acquire(structurePath);
    const check=()=>job.check();
    let available=true;
    async function inspect(layout,number,total) {
      if (!layout || !available) return;
      const announce=s=>job.report(english ? "Page "+number+" / "+total+" · "+globalThis.FulltextLocale.t(s)+"…" : "第 "+number+" / "+total+" 页 · "+s+"…",3+2*(number-1)/total);
      const parse=FulltextAI.needsStructure(layout,job.ocr);
      let image;
      try {
        announce(parse?"本地识别正文与公式":"本地版面分析");
        const dpi=parse?Math.min(job.ocr.dpi,72*Math.sqrt(4650000/(layout.width*layout.height)),
          72*3200/Math.max(layout.width,layout.height)):Math.min(180,72*1024/Math.max(layout.width,layout.height));
        image=await FulltextOCR.raster(layout,null,dpi,job,true);
        check();
      } catch {
        check();stats.failed.push(english ? "page "+number+" image" : "第 "+number+" 页图像");return;
      }
      try {
        const hints=parse?FulltextAI.equationBoxes(layout):[];
        let key;
        if(parse && job.ocr.cache && pref("ocrCache")!==false) {
          try {
            if(validStructure(structurePath)&&await IOUtils.exists(structurePath))
              key=await cacheKey(image,hints,structurePath);
          } catch { /* optional cache */ }
        }
        const cached=key&&results.get(key);
        check();
        const result=cached?JSON.parse(cached):await local.run(image,check,parse,hints);
        if(cached) job.ocr.hits++;
        else if(key && pref("ocrCache")!==false && result.structure?.rows.length && !result.structure?.warnings?.length) {
          const data=JSON.stringify(result);
          savedChars-=results.get(key)?.length || 0;
          results.set(key,data);savedChars+=data.length;
          while(savedChars>6000000||results.size>128){
            const first=results.keys().next().value;
            savedChars-=results.get(first).length;results.delete(first);
          }
        }
        layout.regions=FulltextAI.regions(result.regions,layout);
        stats.engine=result.engine;
        stats.device=result.device;stats.pages++;stats.regions+=layout.regions.length;
        if (result.structure?.warnings?.includes("formula")) (stats.formulaWarnings??=[]).push(number);
        if (result.structure?.warnings?.includes("ocr")) (stats.ocrWarnings??=[]).push(number);
        if(parse) FulltextAI.attachStructure(layout,result.structure,stats);
        if(parse && layout.structure?.rows?.length && FulltextRecognition.inspect(layout,job.ocr)?.scan){
          for(const plan of FulltextAI.scanLabels(layout)){
            try{
              const trials=plan.trials || plan.crops?.map(rect=>[360,rect]) ||
                (plan.title ? [300,360,320]:plan.thin ? [300,320]:[300,360,240]).map(dpi=>[dpi,plan.rect]);
              if(plan.extra)trials.push(plan.extra);
              for(const [dpi,crop] of trials){
                check();
                let rect=crop;
                if(dpi===320 && plan.thin){
                  const [x,y,r,b]=plan.row.rect,h=b-y;
                  rect=[Math.max(0,x-.55*h),Math.max(0,y-.28*h),rect[2],Math.min(layout.height,b+.28*h)];
                }
                const image=await FulltextOCR.raster(layout,rect,dpi,job,true);
                check();
                const result=await local.run(image,check,true,[]);
                if(FulltextAI.confirmLabel(plan,result.structure))break;
              }
            }catch{
              check(); // the full-page reading is still available
            }
          }
          await scanScripts(layout,job,local,check);
          for(const plan of FulltextAI.scanGaps(layout)){
            try{
              check();
              const dpi=Math.min(360,Math.max(240,job.ocr.dpi || 300));
              let filled=false;
              for(const resolution of [dpi,dpi>270 ? 240:300]){
                const strip=await FulltextOCR.raster(layout,plan.rect,resolution,job,true);
                check();
                const read=await local.run(strip,check,true,[]);
                if(FulltextAI.fillGap(layout,plan,read.structure)){filled=true;break;}
              }
              if(filled)continue;
            }catch{
              check(); // a cancelled recognition must still stop immediately
            }
            if(job.ocr.review?.at(-1)!==number)job.ocr.review?.push(number);
          }
        }
      } catch {
        check();
        local.close();
        available=false;
        stats.failed.push(english ? "enhanced recognition from page "+number : "本地增强识别（第 "+number+" 页起）");
      }
    }
    return {inspect, close:local.close};
  }

  function fixture(){
    const canvas=Zotero.getMainWindow().document.createElementNS("http://www.w3.org/1999/xhtml","canvas");
    canvas.width=800;canvas.height=1000;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";ctx.fillRect(0,0,800,1000);
    ctx.fillStyle="#111";ctx.font="bold 33px Arial";
    ctx.fillText("Magnetic properties of materials",40,84);
    ctx.font="17px Arial";
    for(const x of [40,430]) for(let i=0;i<30;i++) ctx.fillText(
      i%2?"properties of several iron particles.":"This study examines the magnetic",x,150+i*23);
    ctx.font="italic 36px Times, serif";
    ctx.fillText("P = a + b",285,925);
    return canvas.toDataURL("image/jpeg",.94);
  }
  async function testStructure(path=pref("structureWorker")) {
    const kit = await FulltextPlatform.resolve(path);
    const worker = acquire(path, true);
    try {
      const result = await worker.run(fixture(),checkNothing,true,[[.33,.87,.60,.95]]);
      const {rows,formulas,warnings} = result.structure;
      if (warnings?.length || !result.regions.length || !rows.some(r=>/magnetic/i.test(r?.[2])))
        throw Error("测试页识别不完整。请检查本地识别包和模型文件。");
      if (!Array.isArray(formulas) || !formulas.some(r=>typeof r?.[1]==="string" && r[1].trim()))
        throw Error("已识别正文，但未能识别测试公式。请检查模型文件。");
      if (english) return kit.name+" passed. Regions "+result.regions.length+" · Text lines "+rows.length+" · Equation candidates "+formulas.length+".";
      return kit.name+" 可用。合成样页识别出 "+result.regions.length+" 个区域、"+
        rows.length+" 行文字和 "+formulas.length+" 个公式候选。";
    } finally { worker.close(); }
  }
  function close() {
    stopped=true;
    clearCache();
    for (const stop of workers) stop();
    pool.clear();
  }
  return {open,close,clearCache,ui:{choose,testStructure:()=>testStructure(),describe}};
})();
