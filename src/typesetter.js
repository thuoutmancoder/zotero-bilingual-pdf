/* global Zotero, FulltextFonts, FulltextText, FulltextEquations, FulltextLineBreaker */
"use strict";

// The same measurement is consumed by flow fitting, annotation relocation
// and final output. All query results here stay local to a single document.
var FulltextTypesetter = (() => {
  // Pull a few characters onto a nearly empty last line. Treat indivisible
  // chemical names just like real boxes: if a change needs an extra line
  // or overflows, it is rejected. Never stretch characters or shrink a font.
  function finishParagraph(probe, width, size, maxHeight) {
    const bounds = probe.getBoundingClientRect();
    if (width < size * 12 || bounds.height * .75 < size * 1.92) return "";
    const lines = Math.round(bounds.height * .75 / (size * Number(probe.style.lineHeight)));
    if (lines < 2 || lines > 160 || !Number.isFinite(lines)) return "";
    const range = probe.ownerDocument.createRange();
    range.selectNodeContents(probe);
    function tail() {
      const rects = range.getClientRects();
      for (let j = rects.length - 1; j >= 0; j--) {
        const rect = rects[j];
        if (rect.width > .1 && rect.height > .1) return (rect.right - bounds.left) * .75;
      }
      return width;
    }
    const last = tail();
    if (!(last > 0 && last < Math.min(width * .2, size * 4.6))) return "";
    // A protected three-character ending with punctuation already has
    // enough ink. Don't indent every line to lengthen that last phrase.
    if (last >= size * 3.6 && /^[\u3400-\u9fff]{3}[。！？；]$/u.test(probe.lastElementChild?.textContent || "")) return "";
    const target = Math.min(width * .32, 7.3 * size);
    const step = Math.max(.28, (target - last) / (lines - 1));
    // Avoid a visibly shortened right margin in wide single-column
    // paragraphs just to put a few more characters on the final line.
    const cap = Math.min(width * .065, 3 * size);
    const tried = new Set();
    let best = 0, gain = last;
    for (const factor of [1, .6, 1.65, .3]) {
      const inset = Math.min(cap, step * factor);
      if (tried.has(inset)) continue;
      tried.add(inset);
      probe.style.paddingRight = inset + "pt";
      const height = probe.getBoundingClientRect().height;
      if (height > bounds.height + .2 || height * .75 > maxHeight + .12 ||
          probe.scrollWidth * .75 > width + .75) continue;
      const value = tail();
      if (value > gain + size * .5) { gain = value; best = inset; }
      if (gain >= target - size) break;
    }
    probe.style.paddingRight = best + "pt";
    return best ? "padding-right:" + best + "pt;" : "";
  }

  const blockStyle = 'position:absolute;box-sizing:border-box;margin:0;padding:0;border:0;' +
    'white-space:pre-wrap;overflow-wrap:normal;line-break:auto;text-align:start;';

  // scrollWidth is rounded to a CSS pixel. A one-pixel tolerance is
  // harmless for hanging spaces but can hide the end of a raised exponent.
  // Resolve only the ambiguous interval with fractional glyph positions.
  function widthFits(probe,bounds,width,checkInk){
    const excess=probe.scrollWidth*.75-width;
    if(excess>.75)return false;
    if(!checkInk || excess<=.375 || !probe.ownerDocument?.createTreeWalker ||
        !probe.ownerDocument.createRange || !Number.isFinite(bounds.left))return true;
    const nodes=probe.ownerDocument.createTreeWalker(probe,4);
    const range=probe.ownerDocument.createRange();
    const limit=bounds.left+(width+.45)/.75;
    while(nodes.nextNode()){
      const node=nodes.currentNode;
      range.selectNodeContents(node);
      if(range.getBoundingClientRect().right<=limit)continue;
      for(const m of node.nodeValue.matchAll(/\S+/gu)){
        range.setStart(node,m.index);
        range.setEnd(node,m.index+m[0].length);
        if(range.getBoundingClientRect().right>limit)return false;
      }
    }
    return true;
  }

  // Judge the actual composed paragraph, not the number of characters.
  // A no-break number and unit may displace a short tail to its own line.
  // Measure full-size row ends only; superscripts have a different baseline.
  function rowEnds(probe,width,size,leading) {
    const bounds=probe.getBoundingClientRect(),step=leading*size;
    const count=Math.round(bounds.height*.75/step);
    if(count<1 || count>64 || !Number.isFinite(count))return;
    const range=probe.ownerDocument.createRange();
    range.selectNodeContents(probe);
    const ends=Array(count).fill(0);
    const measure=()=>{
      for(const rect of range.getClientRects()){
        if(rect.height*.75<size*.64 || rect.width<.1)continue;
        const i=Math.floor(((rect.top+rect.bottom)*.5-bounds.top)*.75/step);
        if(i>=0 && i<count)ends[i]=Math.max(ends[i],(rect.right-bounds.left)*.75);
      }
    };
    measure();
    // In pre-wrap, a trailing space may legally hang past the right edge.
    // Inspect text only on a doubtful measurement. Never excuse actual
    // overflowing ink (e.g. a subscript or formula) by adding tolerance.
    if(ends.some(r=>r>width+.75)){
      if(probe.scrollWidth*.75>width+.75 || !probe.ownerDocument.createTreeWalker ||
          !/[ \t]/.test(probe.textContent) || probe.textContent.length>8192)return;
      const nodes=probe.ownerDocument.createTreeWalker(probe,4);
      ends.fill(0);
      while(nodes.nextNode()){
        const v=nodes.currentNode;
        if(!/[ \t]/.test(v.nodeValue)){range.selectNodeContents(v);measure();continue;}
        for(const m of v.nodeValue.matchAll(/[^ \t]+/gu)){
          range.setStart(v,m.index);range.setEnd(v,m.index+m[0].length);measure();
        }
      }
    }
    if(ends.some(r=>r<=0 || r>width+.75))return;
    return ends;
  }

  function shortfall(ends,width,size) {
    if(!ends || ends.length<2)return 0;
    const gap=Math.max(0,width-Math.min(...ends.slice(0,-1)));
    const orphan=ends.at(-1)<Math.min(width*.21,8.5*size);
    return Math.max(0,gap/size-2.4)+(orphan ? 5 : 0);
  }

  function fitTail(probe,width,size,leading,maxHeight,minSize,definition=false) {
    const initial=rowEnds(probe,width,size,leading);
    // A definition below a display continues the preceding paragraph.
    // If the full text fits and a whole line remains, preserve its body
    // size. The normal overrun checks and final-line balancing still run.
    if(definition && initial && (initial.length+1)*size*leading<=maxHeight)return size;
    let score=shortfall(initial,width,size);
    if(score<.7)return size;
    let best=size;
    // Some CJK faces snap to a pixel grid. Allow one more size step
    // only when it gets rid of a whole, very short final line.
    for(const reduction of [.004,.008,.012,.016,.02,.024,.028,.032,.036,.04]){
      const trial=size*(1-reduction);
      if(trial<minSize)break;
      probe.style.fontSize=trial+"pt";
      const ends=rowEnds(probe,width,trial,leading);
      if(!ends || ends.length>initial.length || probe.scrollWidth*.75>width+.75 ||
          probe.getBoundingClientRect().height*.75>maxHeight+.12)continue;
      const next=shortfall(ends,width,trial);
      if(reduction>.024 && (ends.length>=initial.length || initial.at(-1)>width*.21))continue;
      if(next===0 || next<score-1){
        best=trial;score=next;
        if(!score)break;
      }
    }
    probe.style.fontSize=best+"pt";
    return best;
  }

  // When a wide formula forces an early line break, a small amount
  // of extra tracking on the paragraph can move words from preceding
  // rows into the gap. Never compress or scale the printed glyphs.
  // Keep link placement in sync by returning the exact measured CSS.
  function fillGap(probe,width,size,leading,maxHeight) {
    const initial=rowEnds(probe,width,size,leading);
    if(!initial || initial.length<3)return "";
    const gap=ends=>width-Math.min(...ends.slice(0,-1));
    const before=gap(initial);
    if(before<3.45*size)return "";
    const tail=Math.min(initial.at(-1),width*.21,5*size);
    let best="",score=before-1.05*size;
    for(const amount of [.008,.016,.024,.032]){
      probe.style.letterSpacing=amount+"em";
      const ends=rowEnds(probe,width,size,leading);
      if(!ends || ends.length!==initial.length || ends.at(-1)<tail ||
         probe.scrollWidth*.75>width+.75 || probe.getBoundingClientRect().height*.75>maxHeight+.12)continue;
      const next=gap(ends);
      if(next<score){
        score=next;
        best=probe.style.letterSpacing;
        if(next<=2.4*size)break;
      }
    }
    probe.style.letterSpacing=best;
    return best ? "letter-spacing:"+best+";" : "";
  }

  // Preserve the title hierarchy. Use a single line only when the entire
  // translated title fits at a readable size, with room for print rounding.
  function titleSize(probe,style,width,height,size,leading) {
    if(size<13 || width<size*15)return 0;
    probe.style.cssText=style+"width:max-content;white-space:pre;line-height:"+leading+";font-size:"+size+"pt;";
    const natural=probe.getBoundingClientRect().width*.75;
    if(!natural || natural<=width || natural>width*1.28)return 0;
    const target=Math.floor(size*(width-size*.55)/natural*20)/20;
    // With pixel-snapped CJK faces the first estimate can miss by a
    // few points. Keep a display title clearly larger than the body.
    for(let i=0;i<=4;i++){
      const trial=target-i*.12;
      if(trial<Math.max(12,size*.76))break;
      probe.style.fontSize=trial+"pt";
      const fit=probe.getBoundingClientRect();
      if(fit.width*.75<=width-size*.32 && fit.height*.75<=height+.12)return trial;
    }
    return 0;
  }

  // A symbol or index may be the only non-bold run in a small heading.
  // Trust the surrounding source type only for a complete, independent
  // section label. A numbered sentence alone is weak evidence.
  function labelledSection(block) {
    const lines=block.lines;
    if(!block.bold || !lines?.length || block.rotation || !lines.at(-1).paragraphEnd ||
       !lines.every(l=>l.bold && !l.ocr && !l.identifier && !l.tableCell && !l.equation))return false;
    const role=block.ai?.role || lines[0].ai?.role;
    if(role && role!=="paragraph_title" && role!=="text")return false;
    const text=block.text?.trim();
    if(!text || /[.!?;:。！？；：]$/u.test(text))return false;
    if(/^(?:appendix|annex)(?:\s+(?:[a-z]|\d+)(?:\.\d+)*)?\s*[.:–—-]\s+\S/iu.test(text))return true;
    return role==="paragraph_title" && /^(?:\((?:\d+(?:\.\d+)*|[a-z]|[ivx]+)\)|[a-z](?:\.\d+)+\.?|\d+\))\s+\S/iu.test(text);
  }

  // Many journal headings, standalone table labels and short captions are
  // only 8 pt. Never promote an entire abstract or a run-in lead.
  function blockWeight(block,heading) {
    const full=block.lines?.length>0 && block.lines.every(l=>l.printBold===true);
    const short=!block.leadStyle && block.lines?.length<=2;
    return ((heading && (block.bold || full)) || (short && (full || labelledSection(block)))) ? "700" : "400";
  }

  // A wrapped section label is still a heading when its numbering,
  // source typeface and layout role agree. Body size alone is weak
  // evidence, particularly for a short paragraph in a 12 pt journal.
  function balanceHeading(block,heading) {
    if (block.leadStyle?.role==="title") return true;
    if (!heading || !block.lines?.length) return false;
    const role=block.lines[0].ai?.role;
    if (block.lines.length===1) return !!block.bold || role==="doc_title";
    return block.lines.length===2 && role==="paragraph_title" &&
      /^\d+(?:\.\d+){1,4}\.?\s/u.test(block.text) &&
      block.lines.every(line=>line.printBold===true);
  }

  // The graphic layer already contains this line. Give its search/copy
  // text the same advance, without a per-line clipping path. A narrower
  // clip can discard the last glyphs when a reader extracts a DOI.
  function retainedStyle(probe, line, text, page) {
    const [x, y, right, bottom] = line.rect;
    if (![x, y, right, bottom, page.width, page.height].every(Number.isFinite) ||
        x >= page.width || y >= page.height || right <= 0 || bottom <= 0) return "";
    const left = Math.max(0, x);
    const height = Math.max(4, bottom - y + 1);
    const size = Math.max(4, Number.isFinite(line.size) && line.size > 0 ? line.size : height * .85);
    const top = Math.max(0, Math.min(y, page.height - size));
    const shape = "font:normal " + size + "pt/1 Arial,sans-serif;white-space:pre;width:max-content;";
    probe.style.cssText = shape;
    probe.textContent = text;
    const advance = probe.getBoundingClientRect().width * .75;
    let target = Math.min(page.width - left, Math.max(1, right - left));
    // Broken font widths sometimes collapse a word into its first glyphs.
    // Use a nearby run on the same baseline to bound any recovery. Never
    // borrow width from a neighbouring table cell.
    if (line.identifier && !line.tableCell && target < advance * .55 &&
        /^[A-Za-z]{4,}$/.test(text) && line.glyphBoxes?.some(g => g[3] <= g[1])) {
      let edge = Infinity;
      for (const other of page.lines || []) {
        const box = other.rect;
        if (box && box[0] >= right && Math.abs(box[3] - bottom) <= size * .35)
          edge = Math.min(edge, box[0]);
      }
      if (edge <= page.width && edge - left <= advance * 1.5)
        target = Math.max(target, Math.min(advance, edge - left - .18 * size));
    }
    const scale = Number.isFinite(advance) && advance > 0 ? Math.min(1.25, target / advance) : 1;
    return shape + "position:absolute;left:" + left + "pt;top:" + top + "pt;" +
      "color:rgba(0,0,0,0.004);transform-origin:0 0;transform:scaleX(" + scale + ");";
  }

  // Only the individual atoms that are too wide get a second layout.
  // The index is local to FulltextText.presentation for this very passage.
  function* wrapPlans(widths,width,size) {
    const ids=widths.map((w,i)=>i).sort((a,b)=>widths[b]-widths[a]);
    const oversized=ids.filter(i=>widths[i]>width+.25);
    const wide=ids.filter(i=>widths[i]>width+.25 || widths[i]>Math.max(4*size,.33*width));
    const option=(kind,list)=>"--zb-"+kind+":"+list.join(",")+";";
    if(oversized.length)yield option("split",oversized);
    yield "";
    if(wide.length && wide.length!==oversized.length)yield option("split",wide);
    // A long URL outside math must never unlock a nearby measurement.
    // Even inside a formula prefer operators to arbitrary offsets.
    const emergency="overflow-wrap:anywhere;";
    yield emergency;
    if(wide.length)yield option("split",wide)+emergency;
    // An indivisible long token may coexist with another long equation
    // that *can* break at its operators. Test the former in isolation
    // before relaxing multiple oversized atoms, and never unlock all
    // the ordinary terms in a paragraph to accommodate one outlier.
    for(const id of (oversized.length ? oversized : wide).slice(0,3)){
      const others=wide.filter(i=>i!==id);
      yield option("free",[id])+(others.length?option("split",others):"")+emergency;
    }
    if(oversized.length>1){
      const others=wide.filter(i=>widths[i]<=width+.25);
      yield option("free",oversized)+(others.length?option("split",others):"")+emergency;
    }
  }

  // Even when an equation fits by itself, moving all of it to the next
  // line can leave a paragraph looking truncated. Re-measure at the same
  // point size, offering only top-level operators in wide formulas.
  function tryOperators(probe,text,hint,choice,widths,width,size,leading,height) {
    const threshold=Math.max(3*size,.23*width);
    if(choice.includes("--zb-") || !widths.some(w=>w>threshold))return "";
    const before=rowEnds(probe,width,size,leading);
    if(!before || before.length<2)return "";
    const gap=rows=>width-Math.min(...rows.slice(0,-1));
    const original=gap(before);
    if(original<Math.max(3.6*size,.19*width))return "";
    const ids=widths.map((_,i)=>i).filter(i=>widths[i]>threshold);
    const marker="--zb-split:"+ids.join(",")+";";
    FulltextText.setContents(probe,text,FulltextText.placementHint(hint,choice+marker));
    const after=rowEnds(probe,width,size,leading);
    if(after && after.length<=before.length && probe.scrollWidth*.75<=width+.75 &&
        probe.getBoundingClientRect().height*.75<=height+.12 &&
        (after.length===1 || gap(after)<original-1.5*size &&
          after.at(-1)>=Math.min(before.at(-1),width*.21,5*size)-.1))return marker;
    FulltextText.setContents(probe,text,FulltextText.placementHint(hint,choice));
    return "";
  }

  // Test dictionary boundaries against the actual text box after font
  // shaping. Prefer the original row count. An extra row must fit the
  // same box at the same point size, with a substantial final phrase.
  function protectWords(probe,text,hint,css,width,size,height) {
    if(!/\p{Script=Han}{4}/u.test(text))return "";
    const leading=Number(probe.style.lineHeight);
    const original=rowEnds(probe,width,size,leading);
    if(!original || original.length<2)return "";
    const gap=rows=>width-Math.min(...rows.slice(0,-1));
    const room=Math.max(2.6*size,Math.min(3.4*size,.18*width),gap(original)+.2*size);
    const tail=Math.min(original.at(-1),Math.min(width*.2,size*4));
    function fits(extra) {
      const used=probe.getBoundingClientRect().height*.75;
      if(used>height+.12 || probe.scrollWidth*.75>width+.75)return false;
      const after=rowEnds(probe,width,size,leading);
      if(!after)return false;
      if(after.length<=original.length)return after.length===1 ||
          gap(after)<=room && after.at(-1)>=tail-.1;
      return extra && after.length===original.length+1 && original.length>=3 &&
        after.at(-1)>=Math.max(size*4,width*.15) && gap(after)<=3.4*size &&
        used+size*.25<=height;
    }
    function apply(level){
      const marker=level ? "--zb-words:"+level+";" : "";
      FulltextText.setContents(probe,text,FulltextText.placementHint(hint,css+marker));
      return marker;
    }
    for(const level of [4,3]){
      const marker=apply(level);
      if(fits(level===4))return marker;
    }
    // Before resorting to unprotected words, give the dictionary two
    // more chances using a small positive adjustment to character spacing.
    // Keep the same font and refuse an extra row if terms already fit.
    let fallback=0;
    for(const level of [1,2]){
      apply(level);
      if(fits(false)){fallback=level;break;}
    }
    const extra=fallback!==1;
    if(size>=7)for(const level of [4,3]){
      const marker=apply(level);
      for(const amount of [.008,.016,.024,.032]){
        probe.style.letterSpacing=amount+"em";
        if(fits(extra))return marker+"letter-spacing:"+amount+"em;";
      }
      probe.style.letterSpacing="";
    }
    return apply(fallback);
  }

  // A regular-weight figure caption may have no emphasis hint. Require
  // matching labels, explicit separators, and panel evidence in the
  // source before measuring a potential split in the printed version.
  function panelContacts(block,text,style) {
    if(block.leadStyle || /--zb-(?:split|free):/u.test(style))return [];
    const label=block.text?.match(/^\s*(?:fig(?:ure)?\.?|scheme|plate)\s*(S?\d{1,4}[a-z]?|[IVX]{1,7})[.:：．|]/iu);
    if(!label || text.match(/^\s*[图圖]\s*(S?\d{1,4}[a-z]?|[IVX]{1,7})[.:：．|]/iu)?.[1].toUpperCase()!==label[1].toUpperCase())return [];
    const letters=new Set(Array.from(block.text.matchAll(/[（(]([a-z])[）)]/giu),m=>m[1].toLowerCase()));
    if(letters.size<2 || !(letters.has("a") || letters.has("b")))return [];
    const parts=FulltextText.displayParts(FulltextText.compositionNumbers(text)),contacts=[];
    let offset=0;
    for(const [i,p] of parts.entries()){
      const token=FulltextText.plain(p.text);
      if(i && p.math && !parts[i-1].math && /^[a-zA-Zα-ωΑ-Ω][a-zA-Zα-ωΑ-Ω\d./@+−′″–-]{0,21}$/u.test(token)){
        const mark=parts[i-1].text.match(/[(（]([a-z])[)）]([ \t\u00a0]{0,3})$/iu);
        if(mark && letters.has(mark[1].toLowerCase()))contacts.push({i,at:offset,close:offset-mark[2].length-1});
      }
      offset+=token.length;
    }
    return contacts.length<=24 ? contacts : [];
  }

  function protectPanels(probe,block,text,style,width,size,height) {
    const contacts=panelContacts(block,text,style);
    if(!contacts.length)return "";
    const leading=Number(probe.style.lineHeight),before=rowEnds(probe,width,size,leading);
    if(!before || before.length<2)return "";
    function separated(marker){
      const spans=[],range=probe.ownerDocument.createRange();
      FulltextText.setContents(probe,text,FulltextText.placementHint(null,style+marker),null,spans);
      function center(i){
        const s=spans.find(t=>t.start<=i && i<t.end);
        if(!s)return NaN;
        range.setStart(s.node,i-s.start);
        range.setEnd(s.node,i-s.start+1);
        const rect=range.getBoundingClientRect();
        return (rect.top+rect.bottom)*.375;
      }
      return contacts.filter(c=>center(c.at)-center(c.close)>size*.6);
    }
    const broken=separated("");
    if(!broken.length)return "";
    const marker="--zb-panel:"+broken.map(c=>c.i).join(",")+";";
    const left=separated(marker),after=rowEnds(probe,width,size,leading);
    const gap=rows=>width-Math.min(...rows.slice(0,-1));
    if(!left.length && after && after.length<=before.length+1 &&
        probe.scrollWidth*.75<=width+.75 && probe.getBoundingClientRect().height*.75<=height+.12 &&
        gap(after)<=Math.max(3.45*size,gap(before)+.25*size) &&
        after.at(-1)>=(after.length>before.length ? 4*size : Math.min(before.at(-1),3.5*size))-.1)return marker;
    FulltextText.setContents(probe,text,FulltextText.placementHint(null,style));
    return "";
  }

  // Keep a short qualifier separate from the following measurement.
  // Keep the current type size, tracking, leading and text frame.
  function fitQuantifiers(probe,text,hint,style,width,size,height) {
    if(text.length>8192 || /--zb-(?:split|free|panel|join):/u.test(style))return "";
    const raw=Array.from(FulltextText.quantityWords(text));
    if(!raw.length || !probe.ownerDocument.createTreeWalker)return "";
    // The printer uses markup indices, DOM ranges use visible text.
    // Skip ambiguous offsets and measure only the few short candidates.
    const visible=Array.from(FulltextText.quantityWords(probe.textContent));
    if(raw.length!==visible.length)return "";
    const nodes=probe.ownerDocument.createTreeWalker(probe,4);
    const range=probe.ownerDocument.createRange(),spans=[];
    let node=nodes.nextNode(),at=0;
    function seek(i) {
      while(node && i>=at+node.length){at+=node.length;node=nodes.nextNode();}
      return node;
    }
    for(const [i,m]of visible.entries()){
      if(raw[i][0]!==m[0] || !seek(m.index))return "";
      range.setStart(node,m.index-at);
      const last=m.index+m[0].length-1;
      if(!seek(last))return "";
      range.setEnd(node,last-at+1);
      if(range.getBoundingClientRect().height*.75>1.55*size && raw[i].index!==spans.at(-1))
        spans.push(raw[i].index,raw[i].index+m[0].length);
    }
    if(!spans.length)return "";
    const leading=Number(probe.style.lineHeight);
    const before=rowEnds(probe,width,size,leading);
    if(!before || before.length<2)return "";
    const mark="--zb-join:"+spans.join(",")+";";
    FulltextText.setContents(probe,text,FulltextText.placementHint(hint,style+mark));
    const after=rowEnds(probe,width,size,leading);
    if(after && probe.scrollWidth*.75<=width+.75 &&
       probe.getBoundingClientRect().height*.75<=height+.12 &&
       ((after.length===before.length &&
         after.at(-1)>=Math.min(before.at(-1),4*size)-.1) ||
        (after.length===before.length+1 && before.length>=4 &&
         after.at(-1)>=Math.max(4*size,.15*width))) &&
       after.slice(0,-1).every((v,i)=>v>=Math.min(before[i],width-3.45*size)-.12))
      return mark;
    FulltextText.setContents(probe,text,FulltextText.placementHint(hint,style));
    return "";
  }

  // Revisit a visibly empty penultimate line after the normal fit.
  // Compare at the very same font size, tracking, leading and width.
  function fitEnding(probe,text,hint,style,width,size,height){
    if(/--zb-(?:split|free):/u.test(style))return "";
    const leading=Number(probe.style.lineHeight);
    const before=rowEnds(probe,width,size,leading);
    // A reference sometimes pulls only the last part of a noun across
    // a gap. Try borrowing one whole word from the previous line.
    if(!hint?.role && !/--zb-panel:/u.test(style) && text.length<=8192 &&
       before?.slice(1,-1).some(x=>width-x>=3.45*size) && /\p{Script=Han}{3}(?:\[\d|<sup>\d)/u.test(text)){
      function first(marker){
        const parts=[],r=probe.ownerDocument.createRange();
        FulltextText.setContents(probe,text,FulltextText.placementHint(hint,style+marker),null,parts);
        const top=probe.getBoundingClientRect().top;
        return i=>{
          let l=0,h=i ? parts.at(-1)?.end : 0;
          while(l<h){
            const k=(l+h)>>1,p=parts.find(v=>v.start<=k && k<v.end);
            if(!p)return -1;
            r.setStart(p.node,k-p.start);r.setEnd(p.node,k-p.start+1);
            const rect=r.getBoundingClientRect();
            if(((rect.top+rect.bottom)*.5-top)*.75<i*leading*size)l=k+1;else h=k;
          }
          return l;
        };
      }
      const old=first("");
      for(let i=1;i+1<before.length;i++){
        if(width-before[i]<3.45*size)continue;
        const plan=FulltextText.citationPlan(text,old(i),old(i+1));
        if(!plan)continue;
        const cuts=before.map((_,j)=>old(j));
        for(let pass=0;pass<2;pass++){
          const tag="--zb-join:"+plan.indices.join(",")+";";
          const next=first(tag),after=rowEnds(probe,width,size,leading);
          if(!after || after.length!==before.length || next(i+1)!==plan.from || i+2<before.length && next(i+2)<plan.end ||
             probe.scrollWidth*.75>width+.75 || probe.getBoundingClientRect().height*.75>height+.12 ||
             after.at(-1)<Math.min(before.at(-1),4*size)-.1 ||
             !after.slice(0,-1).every((x,j)=>x>=Math.min(before[j],width-3.45*size)-.12))break;
          const bad=cuts.map((_,j)=>next(j)).filter((k,j)=>cuts[j]!==k && (j<i || !plan.safe(k)));
          if(!bad.length)return tag;
          // Retry once if a weak dictionary missed later boundaries.
          if(pass || bad.some(k=>k<=plan.end))break;
          for(const k of bad)plan.indices.push(plan.raw(k-1),plan.raw(k+1));
        }
        FulltextText.setContents(probe,text,FulltextText.placementHint(hint,style));break;
      }
    }
    if(!before || before.length<2 || width-before.at(-2)<3.25*size || before.at(-1)<4.7*size)return "";
    // A moderate gap is only worth changing to repair a broken word.
    const mode=width-before.at(-2)<4.75*size ? "--zb-seam:" : "--zb-tail:";
    for(const choice of [1,2,3]){
      const marker=mode+choice+";";
      FulltextText.setContents(probe,text,FulltextText.placementHint(hint,style+marker));
      const after=rowEnds(probe,width,size,leading);
      if(!after || after.length!==before.length || after.at(-1)<3.5*size ||
        after.at(-2)<before.at(-2)+.7*size || probe.scrollWidth*.75>width+.75 ||
        probe.getBoundingClientRect().height*.75>height+.12)continue;
      if(after.slice(0,-2).every((x,i)=>Math.abs(x-before[i])<.2))return marker;
    }
    FulltextText.setContents(probe,text,FulltextText.placementHint(hint,style));
    return "";
  }

  function typesetter(language, fontStyle = FulltextFonts.style(), owner) {
    // Measure using the same Gecko shaping, CJK fonts and CSS as the PDF printer.
    const doc = (owner || Zotero.getMainWindow()).document;
    const ns = "http://www.w3.org/1999/xhtml";
    const host = doc.createElementNS(ns, "div");
    host.style.cssText = "position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none;";
    doc.documentElement.appendChild(host);
    const probe = doc.createElementNS(ns, "div");
    const shadow = host.attachShadow({ mode: "closed" });
    let ready = Promise.resolve();
    const mathCSS = typeof FulltextFonts !== "undefined" && FulltextFonts.mathFontCSS ? FulltextFonts.mathFontCSS() : "";
    if (mathCSS) {
      const target = doc.head || doc.documentElement;
      if (target && !doc.getElementById?.("sfb-math-font-faces")) {
        const fontEl = doc.createElementNS(ns, "style");
        fontEl.id = "sfb-math-font-faces";
        fontEl.textContent = mathCSS;
        target.appendChild(fontEl);
      }
      const shadowFontEl = doc.createElementNS(ns, "style");
      shadowFontEl.setAttribute("data-math-fonts", "1");
      shadowFontEl.textContent = mathCSS;
      shadow.appendChild(shadowFontEl);
      if (doc.fonts?.load) {
        ready = Promise.all([
          doc.fonts.load('10pt "SFB STIX"'),
          doc.fonts.load('italic 10pt "SFB STIX"')
        ]).catch(() => {});
      }
    }
    shadow.appendChild(probe);
    probe.setAttribute("dir", "auto");
    if (language) probe.lang = language;
    function face(block,text,box) {
      const {width,height,indent}=box;
      const title=block.leadStyle?.role==="title";
      const heading=title || !block.leadStyle && block.lines?.length<=2 && (block.size>=11 ||
        /^(?:\d+(?:\.\d+)*\.?\s+|[IVX]+\. |abstract|references|conclusions?|introduction|keywords?)/i.test(block.text));
      const weight=blockWeight(block,heading);
      const cjk=!block.rotation && /\p{Script=Han}/u.test(text);
      const hasHan=/\p{Script=Han}/u.test(text);
      const balance=cjk && height>1.7*block.size && balanceHeading(block,heading);
      const baseStyle=blockStyle+fontStyle+
        (weight==="700" ? "--sfb-cjk:var(--sfb-strong);" : "")+
        (balance ? "text-wrap-style:balance;" : "")+
        (title && block.leadStyle.centered ? "text-align:center;" : "")+
        (block.bulletTab > 0 && /^[-–—•●▪][ \t]/u.test(text)
          ? "padding-left:"+block.bulletTab+"pt;text-indent:-"+block.bulletTab+"pt;--zb-bullet:"+Math.round(block.bulletTab*10)+";"
          : (indent ? "text-indent:"+indent+"pt;" : ""))+
        "width:"+width+"pt;font-weight:"+weight+
        ";font-style:"+(block.italic ? "italic" : "normal")+";";
      return {baseStyle,cjk:cjk || (!!block.rotation && hasHan),heading,title,balance};
    }

    function measureParagraph(block,text,size=block.size,leading=block.leading) {
      if(block.rotation || !text)return null;
      const frame=FulltextLineBreaker.frame(block,size,leading);
      const {baseStyle}=face(block,text,frame);
      const data=FulltextLineBreaker.measure(probe,text,block.leadStyle,baseStyle,frame);
      if(!data)return null;
      return {...data,...(FulltextLineBreaker.optimize(data)||{ends:null,cost:Infinity})};
    }

    // This plan is consumed verbatim by the DOM probe, the HTML printer
    // and the link mapper. Verify the proposed lines in their final frame,
    // independently of the wide, single-line run used for measurement.
    function explicit(block,text,style,size,leading,rows) {
      const box=FulltextLineBreaker.frame(block,size,leading);
      const contacts=panelContacts(block,text,style);
      if(contacts.length)style+="--zb-panel:"+contacts.map(c=>c.i).join(",")+";";
      const hint=FulltextText.placementHint(block.leadStyle,style);
      const measured=FulltextLineBreaker.measure(probe,text,hint,style,box);
      const maxRows=Math.min(rows+1,box.rows);
      const chosen=measured && FulltextLineBreaker.choose(measured,maxRows);
      if(!chosen || chosen.ends.length<2 || chosen.ends.length>maxRows)return;
      const {ends,spacing}=chosen;
      const plan=style+(spacing ? "letter-spacing:"+spacing+"em;" : "")+
        "--zb-lines:"+ends.slice(0,-1).join(",")+";white-space:pre;";
      probe.style.cssText=plan;
      FulltextText.setContents(probe,text,FulltextText.placementHint(block.leadStyle,plan));
      const bounds=probe.getBoundingClientRect();
      // pre forbids soft breaks. Several mixed-face rows can each add
      // a fraction of an em to the nominal height; count real separators
      // and check the measured frame instead of rounding the total.
      if(probe.querySelectorAll("br").length===ends.length-1 &&
         bounds.height*.75>=size*leading*(ends.length-.3) &&
         bounds.height*.75<=box.height+.12 && widthFits(probe,bounds,box.width,true))return plan;
    }

    function place(block,text,options) {
        // A validated flow group owns one font size. When its final
        // rectangle changes, never enlarge one fragment independently.
        if(!options && block.flowSize>0){
          const size=block.flowSize;
          return place(block,text,{size,minimum:size}) || place(block,text,{size});
        }
        const initial=options?.size>0 ? options.size : block.size;
        const rawFloor=FulltextLineBreaker.minSize(block.size,true);
        const minSize=options?.minimum>0 ? Math.min(initial,options.minimum) :
          Math.min(initial,block.rotation && block.size>0 && block.size<7 ? Math.max(4.2,block.size*0.68) : rawFloor);
        const box=FulltextLineBreaker.frame(block,initial);
        const {width,height}=box;
        const {baseStyle,cjk,heading,title,balance}=face(block,text,box);
        const [x,y,right,bottom]=block.printBox || block.box;
        const rotation=block.rotation || 0;
        const left=(x+right-width)/2,top=(y+bottom-height)/2;
        // Gecko may break a tight caption or a sentence next to a formula
        // again when links are inserted into the print document. A block
        // only one line tall has no space for the displaced reference.
        // Measure the natural width and leave room for print rounding.
        // A short connector between two equations may have only a
        // two-glyph frame. If the height rules out a second line, keep
        // the natural width requirement through the print pass as well.
        const narrow=width<6*block.size && height+.12<2*minSize*1.04 &&
          /^\p{Script=Han}{2,4}$/u.test(text);
        const oneRow = !options?.wrap && cjk && block.lines?.length === 1 && height < 1.8*block.size &&
          (width >= 6*block.size || narrow) && !/[\r\n]/.test(text);
        const reserve = narrow ? .12 : oneRow ? Math.min(width*.06,block.size*(block.panelLabel ? .20 : 1.25)) : 0;
        const atoms=[];
        const lockFormulas = FulltextText.setContents(probe, text, block.leadStyle,atoms);
        if(!options && title && cjk && !/[\r\n]/.test(text)){
          const candidate=titleSize(probe,baseStyle,width,height,block.size,block.leading);
          if(candidate)return baseStyle+"line-height:"+block.leading+";white-space:pre;overflow-wrap:normal;"+
            "left:"+left+"pt;top:"+top+"pt;font-size:"+candidate+"pt;";
        }
        const leadings = [block.leading];
        const midLeading = Math.max(1.04, block.leading - 0.12);
        if (midLeading < block.leading - 0.02) leadings.push(midLeading);
        if (leadings.at(-1) > 1.05) leadings.push(1.04);
        let widths=[];
        if (lockFormulas && !oneRow) {
          probe.style.cssText=baseStyle+"font-size:"+initial+"pt;--formula-wrap:nowrap;";
          widths=atoms.map(a=>a.getBoundingClientRect().width*.75);
        }
        const plans=oneRow ? [""] : wrapPlans(widths,width,initial);
        const mayWrap=oneRow && height+.12>=2*minSize*leadings.at(-1);
        const normal=Math.min(initial,Math.max(minSize,box.minSize));
        // Try every leading at ordinary reading sizes first. Only then
        // consider emergency sizes, and only after giving a one-row
        // source a chance to use the verified second line.
        const trials=leadings.map(leading=>({leading,start:initial,floor:normal}));
        if(!mayWrap && normal>minSize)
          for(const leading of leadings)trials.push({leading,start:normal,floor:minSize});
        let initialized=false;
        for (const choice of plans) {
          if (choice || initialized)
            FulltextText.setContents(probe,text,FulltextText.placementHint(block.leadStyle,choice));
          initialized=true;
          for (const {leading,start,floor} of trials) {
            const style = baseStyle + choice + "line-height:" + leading + ";" +
              (oneRow ? "white-space:pre;overflow-wrap:normal;" : "");
            probe.style.cssText = style;
            if (oneRow) probe.style.width = "max-content";
            if (lockFormulas) probe.style.setProperty("--formula-wrap", "nowrap");
            let size = start;
            for (;;) {
              probe.style.fontSize = size + "pt";
              const bounds = probe.getBoundingClientRect();
              let used = bounds.height * 0.75;
              if (used <= height + 0.12 && (!oneRow || bounds.width*.75 <= width-(size>floor ? reserve : 0)) &&
                  widthFits(probe,bounds,width,lockFormulas)) {
                const flow=cjk && !oneRow && !heading && !balance && width>=size*9 && size>=7 &&
                  used>size*leading*1.8 && !/[\n\r]/.test(text);
                const split=cjk && !oneRow && !heading && !balance && !/[\n\r]/.test(text) ?
                  tryOperators(probe,text,block.leadStyle,choice,widths,width,size,leading,height) : "";
                if(split)used=probe.getBoundingClientRect().height*.75;
                if(flow){
                  const definition=block.flowDefinition && /^(?:其中|式中)/u.test(text);
                  size=fitTail(probe,width,size,leading,height,floor,definition);
                  used=probe.getBoundingClientRect().height*.75;
                }
                // Chinese often takes fewer rows. Spend the remaining room
                // on leading before superscripts touch an adjacent line.
                // Measure again, without shrinking the font or the text box.
                let applied = style+split;
                if (cjk && used > size * 2.5 && leading < 1.45 && height > used * 1.05) {
                  const roomier = Math.min(1.45, leading * (height - 0.6) / used);
                  probe.style.lineHeight = String(roomier);
                  if (probe.getBoundingClientRect().height * 0.75 <= height + 0.12 &&
                      probe.scrollWidth * 0.75 <= width + 0.75) applied = baseStyle + choice + split + "line-height:" + roomier + ";";
                  else probe.style.lineHeight = String(leading);
                }
                const position="left:"+left+"pt;top:"+top+"pt;font-size:"+size+"pt;"+
                  (lockFormulas ? "--formula-wrap:nowrap;" : "")+
                  (rotation ? "transform:rotate("+rotation+"deg);transform-origin:center center;" : "");
                if(!oneRow && !title && !balance && !rotation && !block.leadStyle?.credits &&
                   !/[\r\n]/.test(text) && !choice.includes("anywhere") && used>1.8*size &&
                   probe.ownerDocument?.createRange) {
                  const lineHeight=Number(probe.style.lineHeight);
                  const rows=Math.round(probe.getBoundingClientRect().height*.75/(size*lineHeight));
                  const plan=explicit(block,text,applied+position,size,lineHeight,rows);
                  if(plan)return plan;
                  probe.style.cssText=applied+position;
                  FulltextText.setContents(probe,text,FulltextText.placementHint(block.leadStyle,applied));
                }
                if(cjk && !oneRow && !title && !balance && !block.leadStyle?.credits &&
                    width>=size*8 && used>size*1.8 && !/[\r\n]/.test(text)) {
                  applied+=protectWords(probe,text,block.leadStyle,choice+split,width,size,height);
                }
                if (cjk && !oneRow && !balance && !probe.style.letterSpacing && !/[\n\r]/.test(text)) {
                  const tracking=flow && used>size*leading*2.8 ?
                    fillGap(probe,width,size,Number(probe.style.lineHeight),height) : "";
                  applied += tracking || finishParagraph(probe, width, size, height);
                }
                if(cjk && !oneRow && lockFormulas && !/[\r\n]/.test(text))
                  applied+=protectPanels(probe,block,text,applied,width,size,height);
                if(flow && lockFormulas && !block.leadStyle?.credits)
                  applied+=fitEnding(probe,text,block.leadStyle,applied,width,size,height);
                if(flow && lockFormulas && !block.leadStyle?.role && !block.leadStyle?.credits)
                  applied+=fitQuantifiers(probe,text,block.leadStyle,applied,width,size,height);
                return applied+position;
              }
              if (size > floor) size = Math.max(floor, size - 0.35);
              else break;
            }
          }
        }
        // A translated one-line label can be longer than the source.
        // Permit a second line only inside the verified area, before
        // abandoning the label or diverting a paragraph to a note.
        return mayWrap ? place(block,text,{size:initial,minimum:minSize,wrap:true}) : null;
    }
    return {
      ready,
      retainedStyle: (line, text, page) => retainedStyle(probe, line, text, page),
      measureParagraph,place,
      locateSpans(block, text, style, ranges) {
        if (block.rotation || !style || !Array.isArray(ranges) || !ranges.length) return (ranges || []).map(() => []);
        const lm = style.match(/left:([-\d.]+)pt/);
        const tm = style.match(/top:([-\d.]+)pt/);
        const box=block.printBox || block.box;
        const blockLeft = lm ? Number(lm[1]) : box[0];
        const blockTop = tm ? Number(tm[1]) : box[1];
        probe.style.cssText = style.replace(/left:[^;]+;|top:[^;]+;/g, "");
        const segments = [];
        FulltextText.setContents(probe, text, FulltextText.placementHint(block.leadStyle,style),null,segments);
        const base = probe.getBoundingClientRect();
        const findPos = offset => {
          for (const seg of segments) {
            if (offset <= seg.end) return [seg.node, Math.max(0, Math.min(seg.node.nodeValue.length, offset - seg.start))];
          }
          const last = segments.at(-1);
          return last ? [last.node, last.node.nodeValue.length] : null;
        };
        return ranges.map(({ start, end }) => {
          if (!(end > start) || !segments.length) return [];
          const p0 = findPos(start), p1 = findPos(end);
          if (!p0 || !p1) return [];
          const range = doc.createRange();
          range.setStart(p0[0], p0[1]);
          range.setEnd(p1[0], p1[1]);
          const rects = Array.from(range.getClientRects())
            .filter(r => r.width > 0.5 && r.height > 0.5)
            .map(r => [
              blockLeft + (r.left - base.left) * 0.75,
              blockTop + (r.top - base.top) * 0.75,
              blockLeft + (r.right - base.left) * 0.75,
              blockTop + (r.bottom - base.top) * 0.75
            ]);
          const merged = [];
          for (const r of rects) {
            const prev = merged.at(-1);
            if (prev && Math.abs(((prev[1] + prev[3]) - (r[1] + r[3])) / 2) < 3 && r[0] - prev[2] < 4) {
              prev[0] = Math.min(prev[0], r[0]);
              prev[1] = Math.min(prev[1], r[1]);
              prev[2] = Math.max(prev[2], r[2]);
              prev[3] = Math.max(prev[3], r[3]);
            } else {
              merged.push(r);
            }
          }
          return merged;
        });
      },
      placeEquation(eq, innerHTML) {
        const [x, y, right, bottom] = eq.box;
        const width = right - x, height = bottom - y;
        if (width < 12 || height < 8) return null;
        const shadow = probe.parentNode;
        let eqStyleEl = shadow.querySelector("style[data-eq]");
        if (!eqStyleEl && typeof FulltextEquations !== "undefined") {
          eqStyleEl = doc.createElementNS(ns, "style");
          eqStyleEl.setAttribute("data-eq", "1");
          eqStyleEl.textContent = FulltextEquations.mathCSS();
          shadow.insertBefore(eqStyleEl, probe);
        }
        const eqProbe = doc.createElementNS(ns, "div");
        shadow.appendChild(eqProbe);
        try {
          let size = Math.min(13, Math.max(8, (eq.size || 10) * 1.0));
          const minSize = Math.max(6.2, (eq.size || 10) * 0.62);
          eqProbe.innerHTML = innerHTML;
          for (;;) {
            eqProbe.style.cssText = `position:relative;box-sizing:border-box;width:${width}pt;font-family:"SFB STIX","STIX Two Text","STIXGeneral","Times New Roman",serif;font-size:${size}pt;line-height:1.2;`;
            const rect = eqProbe.getBoundingClientRect();
            if (rect.height * 0.75 <= height + 0.5 && eqProbe.scrollWidth * 0.75 <= width + 1.0) {
              return `position:absolute;box-sizing:border-box;left:${x}pt;top:${y}pt;width:${width}pt;height:${height}pt;` +
                `font-family:"SFB STIX","STIX Two Text","STIXGeneral","Times New Roman",serif;font-size:${size}pt;line-height:1.2;display:flex;align-items:center;justify-content:center;`;
            }
            if (size > minSize) size = Math.max(minSize, size - 0.35);
            else return null;
          }
        } finally {
          eqProbe.remove();
        }
      },
      close() { host.remove(); }
    };
  }
  return { typesetter, _test: { finishParagraph, blockWeight, balanceHeading, retainedStyle, titleSize, widthFits, rowEnds, fitTail, fillGap, wrapPlans, protectWords, protectPanels, fitQuantifiers, fitEnding } };
})();

