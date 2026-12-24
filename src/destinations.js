/* global PDFLib, FulltextText */
"use strict";

// Some publishers define a perfectly valid named destination at the first
// *mention* of a figure/reference. A translated link then points back to
// the sentence containing it. Repair only a repeatedly demonstrated pattern
// within this document. Never modify the catalog or any source annotation.
var FulltextDestinations = (() => {
  function evidence(pages, originals, toPdf) {
    const index=new Map();
    function record(key,line,layout,src) {
      if(index.has(key)) {index.set(key,null);return;}
      const [x,y]=line.rect;
      const rect=toPdf([x,y,x+1,y+1],layout.transform);
      if(rect.every(Number.isFinite))index.set(key,{pageRef:src.ref,pdfX:rect[0],pdfY:rect[3]+8});
    }
    for(let i=0;i<pages.length;i++){
      const p=pages[i].layout, src=originals[i];
      if(!p?.transform || !src?.ref)continue;
      for(const l of p.refLines||[]) {
        if(!l.rect || l.rotation)continue;
        const m=FulltextText.plain(l.text).match(/^\s*\[(\d{1,4})\]\s+\S/u);
        if(m)record("bib:"+Number(m[1]),l,p,src);
      }
      for(const l of p.lines||[]){
        if(!l.rect || l.rotation || l.identifier || l.tableCell)continue;
        const m=FulltextText.plain(l.text).match(/^\s*(fig(?:ure)?\.?|table)\s*(\d{1,4})[.:|]\s+\S/iu);
        if(m)record((/^t/i.test(m[1])?"table:":"fig:")+Number(m[2]),l,p,src);
      }
    }
    return index;
  }

  function repairs(index,hits) {
    const out=new Map(), wrongPage=new Set(), ambiguous=new Set();
    for(const {name,anchor,pageRef} of hits) {
      let key;
      if(/^(?:bib|ref|b|lb)\d+$/i.test(name)){
        // Do not guess which entry to use for a grouped citation.
        const m=anchor.match(/^\s*\[?\s*(\d{1,4})\s*\]?[.,;:]?\s*$/);
        if(!m || Number(m[1])!==Number(name.match(/\d+$/)[0]))continue;
        key="bib:"+Number(m[1]);
        if(!index.get("bib:"+(Number(m[1])-1)) && !index.get("bib:"+(Number(m[1])+1)))continue;
      }else if(/^(?:fig(?:ure)?|f|lf|tbl|table|lt)\d+$/i.test(name)){
        // In a name like fig0020 the digits can be an internal sequence
        // number. The visible label, not that sequence, identifies the figure.
        const m=anchor.match(/^\s*[(（]?(figs?\.?|figures?|tables?)\s*(\d{1,4})[a-z]?\b/i);
        if(!m)continue;
        const table=/^t/i.test(m[1]);
        if(table!==/^(?:t|lt)/i.test(name))continue;
        key=(table?"table:":"fig:")+Number(m[2]);
      }
      const dest=index.get(key);
      if(!dest)continue;
      if(out.has(name) && out.get(name)!==dest)ambiguous.add(name);
      out.set(name,dest);
      if(String(dest.pageRef)!==String(pageRef))wrongPage.add(name);
    }
    for(const name of ambiguous) {out.delete(name);wrongPage.delete(name);}
    // A lone coincident coordinate is common in legitimate nearby links.
    return wrongPage.size>=2 ? new Map([...wrongPage].map(k=>[k,out.get(k)])) : new Map();
  }

  function inspect(pages,originals,info,{readRect,pdfToDisplayRect,displayToPdfRect,extractAnchorContext}) {
    const result=new Map();
    if(!info?.namedDests?.size || pages.length!==originals.length)return result;
    const {PDFName,PDFArray,PDFDict,PDFNumber,PDFString,PDFHexString}=PDFLib;
    const name=k=>PDFName.of(k), hits=[];
    for(const [i,src] of originals.entries()){
      const page=pages[i]?.layout;
      if(!page?.transform || !page.lines?.length || !src?.node)continue;
      let annotations;
      try {annotations=src.node.lookupMaybe(name("Annots"),PDFArray);}
      catch {continue;}
      if(!annotations)continue;
      // Named destinations are optional evidence. An invalid external
      // annotation must not prevent printing this or any later page.
      for(let j=0;j<annotations.size();j++)try {
        const old=annotations.lookupMaybe(j,PDFDict);
        if(!old || String(old.get(name("Subtype")))!=="/Link")continue;
        const dest=old.lookup(name("Dest"));
        if(!(dest instanceof PDFString || dest instanceof PDFHexString || dest instanceof PDFName))continue;
        const key=dest.decodeText();
        if(!/^(?:bib|ref|b|lb|fig(?:ure)?|f|lf|tbl|table|lt)\d+$/i.test(key))continue;
        const arr=info.namedDests.get(key);
        if(!arr || arr.size()<4 || String(arr.get(0))!==String(src.ref) || String(arr.get(1))!=="/XYZ")continue;
        const top=arr.lookup(3), rect=readRect(old);
        // A link that wraps at the right margin can include a zero-width
        // end-of-line annotation and the actual label one baseline below it.
        if(!(top instanceof PDFNumber) || !rect || rect[2]-rect[0]<1.2 ||
            Math.abs(top.asNumber()-rect[3])>Math.min(21,Math.max(6,(rect[3]-rect[1])*2.15)))continue;
        const anchor=extractAnchorContext(pdfToDisplayRect(rect,page.transform),null,page.lines).text;
        if(anchor)hits.push({name:key,anchor,pageRef:src.ref});
      } catch {continue;}
    }
    if(hits.length<2)return result;
    return repairs(evidence(pages,originals,displayToPdfRect),hits);
  }
  return {inspect,_test:{evidence,repairs}};
})();
