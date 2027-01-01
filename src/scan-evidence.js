/* Document-level gate for image-only originals. The hidden OCR layer
 * on a scan can contain thousands of selectable but unprinted letters. */
var FulltextScanEvidence=(()=>{
  const message="暂不支持图片型 PDF 的全文翻译。";
  // Inspect drawing operators, without rasterising the page, running
  // recognition, or trusting text extracted from annotations.
  function classify(list,ops,first=false){
    const stack=[];
    let mode=0,fill=1,stroke=1,pictures=false,unknown=false,annotation=0,s="";
    for(let i=0;i<list.fnArray.length;i++){
      const op=list.fnArray[i],args=list.argsArray[i];
      if(op===ops.beginAnnotation){annotation++;continue;}
      if(op===ops.endAnnotation){annotation=Math.max(0,annotation-1);continue;}
      if(annotation || op==null)continue;
      if(op===ops.save || op===ops.paintFormXObjectBegin){
        stack.push([mode,fill,stroke]);
      }else if(op===ops.restore || op===ops.paintFormXObjectEnd){
        if(!stack.length)return "unknown";
        [mode,fill,stroke]=stack.pop();
      }else if(op===ops.setTextRenderingMode){
        mode=args?.[0]??0;
      }else if(op===ops.setGState){
        for(const entry of args?.[0]||[]){
          if(entry[0]==="ca")fill=entry[1];
          if(entry[0]==="CA")stroke=entry[1];
        }
      }else if(op===ops.paintImageXObject || op===ops.paintImageXObjectRepeat ||
               op===ops.paintInlineImageXObject || op===ops.paintInlineImageXObjectGroup ||
               op===ops.paintImageMaskXObject || op===ops.paintImageMaskXObjectRepeat ||
               op===ops.paintImageMaskXObjectGroup || op===ops.paintJpegXObject){
        pictures=true;
      }else if(op===ops.showText || op===ops.showSpacedText ||
               op===ops.nextLineShowText || op===ops.nextLineSetSpacingShowText){
        // 3 is invisible, 7 clips. 4–6 still paint text.
        const paint=mode & 3;
        if(paint===3 || !((paint!==1 && fill>0) || (paint!==0 && stroke>0)))continue;
        const run=args?.[args.length-1];
        if(typeof run==="string")s+=run;
        else if(Array.isArray(run)){
          for(const g of run){
            if(g==null || typeof g==="number" || g.isSpace)continue;
            const t=typeof g==="string"?g:g.unicode;
            if(t)s+=t;
            else unknown=true; // A real font can lack a Unicode map.
            if(s.length>5000)return "text";
          }
        }else unknown=true;
        if(s.length>(first?5000:300))return "text";
      }
    }
    if(stack.length || annotation || unknown)return "unknown";
    const words=s.replace(/\s+/gu,"").toLowerCase();
    if(!words)return pictures?"scan":"empty";
    // A distributor's separate download sheet and a running download
    // stamp do not by themselves provide a text layer for the article.
    if(first && words.includes("pleasescrolldownforarticle") &&
        /tocitethisarticle|tolinktothisarticle/.test(words) &&
        !/abstract|introduction/.test(words))return "cover";
    if(pictures && (/^(?:page)?\d{1,5}(?:\/\d{1,5})?$/.test(words) ||
        words.length<=180 && /^downloaded(?:by|from).*(?:at|on)\d.*\d{4}[.,]?$/.test(words)))return "scan";
    return "text";
  }

  async function imageOnly(reader,check){
    let scanned=false;
    for(let index=0;index<reader.pageCount;index++){
      check();
      let kind;
      try{
        kind=await FulltextScheduler.bounded(async()=>{
          const page=Cu.waiveXrays(await reader.pdf.getPage(index+1));
          check();
          const list=Cu.waiveXrays(await page.getOperatorList());
          const result=classify(list,reader.win.pdfjsLib.OPS,index===0);
          // This reader belongs to the job. Release each page's decoded
          // images before visiting the next one on a long scan. Retain
          // the text page for immediate use by the regular layout path.
          if(result!=="text" && result!=="unknown"){
            try{page.cleanup?.();}catch{} // some hosts still paint a preview
          }
          return result;
        },30000,check);
      }catch{
        check();
        // Leave damaged streams to the reader's normal retry path.
        return false;
      }
      check();
      if(kind==="text" || kind==="unknown")return false;
      if(kind==="scan")scanned=true;
    }
    return scanned;
  }
  return {message,imageOnly,_test:{classify}};
})();
