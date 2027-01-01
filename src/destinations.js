/* global PDFLib, FulltextText */
"use strict";

// Some publishers define a perfectly valid named destination at the first
// *mention* of a figure/reference. A translated link then points back to
// the sentence containing it. Repair only a repeatedly demonstrated pattern
// within this document. Never modify the catalog or any source annotation.
var FulltextDestinations = (() => {
  const numericName=/^(?:bib|ref|b|lb)(\d{1,4})$/i;
  // Use the complete visible group as the identity of a citation. A
  // range is bounded before expansion. These are candidates only, never
  // destinations without independent evidence from the same document.
  function numbers(label) {
    if(typeof label!=="string" || label.length>96)return;
    const m=/^\s*\[([\d ,，、;；–—−-]+)\][.,;:，。；：]?\s*$/u.exec(label);
    if(!m)return;
    const result=[];
    for(const part of m[1].split(/[,，、;；]/u)){
      const pair=/^ *(\d{1,4})(?: *[–—−-] *(\d{1,4}))? *$/u.exec(part);
      if(!pair)return;
      const a=Number(pair[1]), b=Number(pair[2]||a);
      if(!a || b<a || b-a+1+result.length>48 || a<=(result.at(-1)||0))return;
      for(let i=a;i<=b;i++)result.push(i);
    }
    return result;
  }

  function named(old) {
    const {PDFName,PDFDict,PDFString,PDFHexString}=PDFLib,n=PDFName.of;
    let dest=old.lookup(n("Dest"));
    if(!dest){
      const action=old.lookupMaybe(n("A"),PDFDict);
      if(String(action?.get(n("S")))==="/GoTo")dest=action.lookup(n("D"));
    }
    if(dest instanceof PDFString || dest instanceof PDFHexString || dest instanceof PDFName)return dest.decodeText();
  }

  function selfLink(arr,page,rect){
    if(!arr || arr.size()<4 || String(arr.get(0))!==String(page.ref) ||
       String(arr.get(1))!=="/XYZ" || !rect || rect[2]-rect[0]<1.2)return false;
    const top=arr.lookup(3);
    return top instanceof PDFLib.PDFNumber &&
      Math.abs(top.asNumber()-rect[3])<=Math.min(21,Math.max(6,(rect[3]-rect[1])*2.15));
  }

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
      if(numericName.test(name)){
        // A publisher's grouped link targets its first printed entry.
        // Require every member, including range interiors, to be unique.
        const m=anchor.match(/^\s*(\d{1,4})[.,;:]?\s*$/);
        const group=m?[Number(m[1])]:numbers(anchor);
        if(!group || group[0]!==Number(numericName.exec(name)[1]) ||
           !group.every(n=>index.get("bib:"+n)))continue;
        key="bib:"+group[0];
        if(!index.get("bib:"+(group[0]-1)) && !index.get("bib:"+(group[0]+1)))continue;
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

  function inspect(pages,originals,info,{readRect,pdfToDisplayRect,displayToPdfRect,extractAnchorContext},targets) {
    const result=new Map();
    if(!info?.namedDests?.size || pages.length!==originals.length)return result;
    const {PDFName,PDFArray,PDFDict}=PDFLib;
    const name=k=>PDFName.of(k), hits=[],groups=new Map();
    for(const [i,src] of originals.entries()){
      const page=pages[i]?.layout;
      if(!page?.transform || !page.lines?.length || !src?.node)continue;
      const formulaCitations=[];
      if(page.mathInk?.print?.length)page.formulaCitations=formulaCitations;
      let annotations;
      try {annotations=src.node.lookupMaybe(name("Annots"),PDFArray);}
      catch {continue;}
      if(!annotations)continue;
      // Named destinations are optional evidence. An invalid external
      // annotation must not prevent printing this or any later page.
      for(let j=0;j<annotations.size();j++)try {
        const old=annotations.lookupMaybe(j,PDFDict);
        if(!old || String(old.get(name("Subtype")))!=="/Link")continue;
        const key=named(old);
        if(!key)continue;
        // A source link whose *resolved* target names a bibliography
        // entry can disambiguate an index from a citation after a display.
        // Only carry geometry and label into the formula reader.
        const bib=/^(?:bm[._:-]|cite[._:-])?(?:bib(?:r|ref)?|ref(?:erence)?)[._:-]?(\d{1,4})$/i.exec(key);
        if(bib && page.formulaCitations && info.namedDests.has(key)){
          const rect=readRect(old);
          if(rect && rect[2]-rect[0]>=1.2 && rect[3]-rect[1]>=1.2)
            formulaCitations.push({number:Number(bib[1]),rect:pdfToDisplayRect(rect,page.transform)});
        }
        if(!/^(?:bib|ref|b|lb|fig(?:ure)?|f|lf|tbl|table|lt)\d+$/i.test(key))continue;
        const arr=info.namedDests.get(key);
        const rect=readRect(old);
        // A link that wraps at the right margin can include a zero-width
        // end-of-line annotation and the actual label one baseline below it.
        if(!arr || !rect || rect[2]-rect[0]<1.2)continue;
        const self=selfLink(arr,src,rect);
        if(!self && !(targets && numericName.test(key)))continue;
        const anchor=extractAnchorContext(pdfToDisplayRect(rect,page.transform),null,page.lines).text;
        if(self && anchor)hits.push({name:key,anchor,pageRef:src.ref});
        const group=targets && numbers(anchor);
        if(group && group[0]===Number(numericName.exec(key)?.[1]))groups.set(group.join(),group);
      } catch {continue;}
    }
    if(hits.length<2 && groups.size<3)return result;
    const index=evidence(pages,originals,displayToPdfRect);
    const corrected=repairs(index,hits);
    if(groups.size>=3 && [...corrected.keys()].filter(k=>numericName.test(k)).length>=2){
      for(const [key,group] of groups){
        if(group.every(n=>index.get("bib:"+n)))targets.set("bib:"+key,index.get("bib:"+group[0]));
      }
    }
    return corrected;
  }
  // On a disposable, original-only document, give the reader's own
  // bibliography scanner a chance to see groups hidden by bad /Links.
  // Keep every other annotation. No action or URL enters the repair plan.
  function temporary(doc,pages,links) {
    const {PDFName,PDFDict,PDFArray}=PDFLib,n=PDFName.of;
    const {namedDests}=links.buildValidDestinations(doc);
    if(namedDests.size<2 || namedDests.size>16000)return;
    const records=[],remove=[],wrong=new Set();
    let budget=32000;
    for(const [i,page] of pages.entries()){
      const list=page.node.lookupMaybe(n("Annots"),PDFArray);
      if(!list)continue;
      if((budget-=list.size())<0)return;
      const slots=[];
      for(let j=0;j<list.size();j++)try{
        const ann=list.lookupMaybe(j,PDFDict);
        if(String(ann?.get(n("Subtype")))!=="/Link")continue;
        const key=named(ann),match=numericName.exec(key),arr=namedDests.get(key);
        if(!match || !arr)continue;
        const rect=links.readRect(ann);
        if(!rect || !rect.every(Number.isFinite))continue;
        slots.push(j);
        if(rect[2]-rect[0]<1.2 || rect[3]-rect[1]<1.2)continue;
        const self=selfLink(arr,page,rect),number=Number(match[1]);
        if(self)wrong.add(number);
        records.push({i,number,rect,self});
        if(records.length>2400)return;
      }catch{continue;}
      if(slots.length)remove.push({page,list,slots});
    }
    if(wrong.size<2)return;
    for(const {page,list,slots} of remove){
      const copy=list.clone(doc.context);
      for(const j of slots.reverse())copy.remove(j);
      page.node.set(n("Annots"),copy);
    }
    return records;
  }
  return {numbers,inspect,temporary,_test:{evidence,repairs}};
})();
