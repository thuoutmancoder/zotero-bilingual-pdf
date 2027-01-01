/* global Cu, FulltextComposition, FulltextText, FulltextLocale, FulltextScheduler, FulltextIntegrity, FulltextLineBreaker */
"use strict";

// Compare independent evidence at each boundary: glyphs vs. extracted text,
// physical lines vs. reading order, and translated groups vs. print boxes.
// Never use a filename, article title or a particular page number as a key.
var FulltextVerification = (() => {
  const plain = text=>FulltextText.plain(text || "").trim();
  const compact = t=>plain(t).normalize("NFKC").replace(/[\s\u00ad\u200b]/gu,"");
  const latin = t=>t.normalize("NFKC").replace(/[^A-Za-z]/g,"");
  const letterFace = new WeakMap();

  // A unique caption may use a shallow subscript. Keep that observation
  // on its own source line. Adding markup here would change the masked
  // translation request, including an existing resumable job's keys.
  const shallowCounts=new WeakMap();
  function captureCounts(line,glyphs) {
    if (!/[A-Z][a-z]?[A-Z][a-z]?[2-9]/u.test(line.text)) return;
    for (let i=1;i<glyphs.length;i++) {
      const g=glyphs[i],base=glyphs[i-1],em=base.size,next=glyphs[i+1];
      if (!/^[2-9]$/u.test(g.c) || FulltextText.shallowIndex(base,g)!=="sub")continue;
      if (!g.spaceAfter && next &&
          (/[A-Za-z0-9_+−⁺⁻]/u.test(next.c) || next.c==="." && /^\d$/u.test(glyphs[i+2]?.c))) continue;
      let name="";
      for (let j=i-1;j>=0;j--) {
        const a=glyphs[j];
        if (a.spaceAfter || !/^[A-Za-z0-9]$/u.test(a.c)) break;
        const right=(a.box||a.rect)?.[2],left=(glyphs[j+1].box||glyphs[j+1].rect)?.[0];
        if (!(left-right>=-em*.17 && left-right<=em*.18) || name.length>=16 || /\d/u.test(a.c)) {
          name="";break;
        }
        name=a.c+name;
      }
      const key=name+g.c;
      if (!FulltextText.isIndexedCompound(key) || !line.text.includes(key)) continue;
      if (!shallowCounts.has(line)) shallowCounts.set(line,new Map());
      shallowCounts.get(line).set(key,name+"<sub>"+g.c+"</sub>");
    }
  }


  // For emphasis, capture only the first two runs of Latin letters. Greek symbols,
  // ligatures in another encoding, superscripts and hyphenation must not
  // create a false transition from a heading to the body. The evidence
  // is held weakly and never written to the generated PDF.
  function capture(line,glyphs) {
    if(!line || !glyphs?.length || line.rotation || line.identifier)return;
    captureCounts(line,glyphs);
    // A turned table can use the full height of a portrait page for a single caption.
    const limit=glyphs[0].rotation && /^table\s/i.test(line.text) ? 256 : 132;
    let first;
    for(const g of glyphs){
      if(!g.fontName || !/[a-zA-Zﬀ-ﬆ]/u.test(g.c))continue;
      const key=g.fontName.replace(/^[A-Z]{6}\+/,"").replace(/\+[\da-f]{2,4}$/i,"");
      if(!first){
        first={key,letters:"",bold:!!g.bold || /bold|demi|black|[.]B$|-(?:BdC|BdCn|BdCond)$/i.test(key),
          italic:!!g.italic || /italic|oblique|[.]I$/i.test(key)};
      }
      if(key!==first.key){
        first.next=key;
        break;
      }
      first.letters+=latin(g.c);
      if(first.letters.length>limit)return;
    }
    if(first)letterFace.set(line,first);
  }

  // A bold, numbered heading often has no final stop. A wide first
  // line of body text may be mistaken for text wrapping around a figure.
  // Decide before both physical merging and logical wrapping.
  function sectionBreak(block,next) {
    const lines=block?.lines,last=lines?.at(-1);
    if(!last?.paragraphEnd || !(last.printBold || last.bold) || lines.length>4 ||
        !next?.rect || next.bold || next.printBold || next.italic || next.leadStyle ||
        next.equation || next.ocr || next.tableCell || next.identifier || next.rotation ||
        !lines.every(l=>(l.printBold || l.bold) && !l.italic && !l.ocr && !l.identifier &&
          !l.leadStyle && !l.tableCell && !l.equation && !l.rotation && l.rect))return false;
    const size=last.size,advance=next.rect[1]-last.rect[1];
    if(!(size>0) || Math.abs(next.size-size)>.2*size || advance<1.47*size ||
        next.rect[1]-last.rect[3]<.40*size ||
        Math.abs(next.rect[0]-lines[0].rect[0])>1.7*size)return false;
    const title=plain(block.text),body=plain(next.text);
    return /^[1-9]\d?(?:\.\d{1,2}){1,3}\.?\s+[A-Z]/u.test(title) &&
      /[a-z]{4}/u.test(title) && !/[,;:!?–−-]$/u.test(title) &&
      !/\b(?:of|and|with|in|to|the|on|for|by)$/iu.test(title) &&
      !/^[\d.]+\s+(?:[mkKMGT]?Hz|[kM]?eV|dB|Oe|[kM]?Pa|°?[CK]|T|V|W|A)\b/u.test(title) &&
      /^[A-Z]/u.test(body) && /[a-z]{3}/u.test(body);
  }
  function runIn(block) {
    if(!block.lines?.length || block.rotation || block.lines[0].leadStyle ||
        block.lines.some(l=>l.ocr || l.identifier || l.equation || l.tableCell || l.rotation))return;
    const s=plain(block.text);
    const numbered=s.match(/^(([1-9]\d?(?:\.\d{1,2}){1,3})\.\s+[A-Z][^.!?;:\n]{2,134}[.:])\s+(?=[A-Z])/u);
    // An unnumbered heading can wrap, with the body beginning midway
    // through its last line. A single bold word is insufficient.
    const wrapped=!numbered && block.lines[0].printBold && block.lines.length>=2 &&
      !/^(?:Fig(?:ure)?|Table|Scheme|Plate)\b/i.test(s) &&
      s.match(/^([A-Z][^.!?;:\n]{10,130}\.)\s+(?=[A-Z])/u);
    const m=numbered || wrapped;
    if(!m || !/\p{Ll}{2}/u.test(m[1]) || s.length<=m[1].length+5)return;
    const title=latin(m[1]);
    if(wrapped && (title.length<=latin(plain(block.lines[0].text)).length ||
       (m[1].match(/[A-Za-z]{3,}/g)||[]).length<3))return;
    const head=letterFace.get(block.lines[0]);
    if(!head || head.italic || !head.bold && !/^Adv(?:OT|TT)[a-f\d]{8}$/i.test(head.key))return;
    let before="",body;
    for(const l of block.lines.slice(0,4)){
      const run=letterFace.get(l);
      if(!run)return;
      if(run.key!==head.key){body=run.key;break;}
      before+=run.letters;
      if(run.next){body=run.next;break;}
      if(before.length>title.length)return;
    }
    // Opaque subsets have no reliable weight flags. Accept a contrast
    // only where the font boundary exactly matches the numbered heading.
    if(before!==title || !body || body===head.key ||
       !head.bold && !/^Adv(?:OT|TT)[a-f\d]{8}$/i.test(body))return;
    return {role:"lead",bold:true,italic:false,count:compact(m[1]).length,
      colon:m[1].endsWith(":"),...(wrapped?{wrapped:true}:{section:m[2]})};
  }

  // Single-line measurements, end-of-line alloy names and equation
  // references have little prose. A formula classifier cannot use that
  // alone as evidence that the fragment is a standalone display.
  const quantity=/^(?:[~≈∼]\s*)?[+−-]?(?:\d{1,6}(?:\.\d{1,8})?|\.\d{1,8})(?:\s*(?:±|[–−-]|to)\s*[+−-]?\d{1,6}(?:\.\d{1,8})?)?\s*(?:°\s*[CF]|K|%|(?:wt|vol|at)\.?\s*%|dB|Oe|emu|[fpnumμµkMGT]?(?:Hz|Pa|V|W|T|J|N|F|A|H|s|Ω|m|g|mol))(?:\s*[·⋅/]?\s*(?:[mkμµcn]?m|kg|g|mol|s|h|min|K|Oe)(?:\s*[−-]?[123])?){0,3}\.?$/u;
  function candidate(a,b) {
    if(!a || !b || !a.rect || !b.rect || a.equation || a.noExpand || b.noExpand ||
        [a,b].some(l=>l.identifier || l.tableCell || l.mathExtOnly || l.ocr || l.rotation))return;
    const em=a.size, [x,y,r,t]=a.rect, [l,u,R,B]=b.rect;
    if(!(em>0) || Math.abs(b.size-em)>em*.16 || Math.abs(l-x)>em*1.7 ||
        u-y<em*.54 || u-t<-.35*em || u-t>em || B-u>1.55*em || r-x<em*10 ||
        R-l>Math.min(21*em,r-x-.3*em))return;
    const left=plain(a.text),right=plain(b.text).normalize("NFKC");
    if(!/[a-z]{3}/.test(left) || /[.:;?!]$/.test(left) || right.length>60)return;
    if(quantity.test(right) && /\b(?:is|was|were|are|be|of|to|at|about|approximately|around|from|between|reached|reaches|as|by|than|below|above|under|over|for|and|respectively|yielded|values?)$/i.test(left))
      return "quantity";
    if(/\b[A-Z]{2,6}[-–‐]$/.test(left) && /^(?:[A-Z][a-z]?\d*){1,4}\((?:[A-Z][a-z]?\d*){1,4}\)\.$/.test(right) &&
        (right.match(/[A-Z][a-z]?/g)||[]).every(v=>FulltextText.isElementSymbol(v)))return "compound";
    if(/^\d+(?:\.\d+)+\.?\s+[A-Z]/.test(left) && /\b(?:of|for|in|on|with)$/.test(left) &&
        /^(?:[A-Z][a-z]?\d*){1,6}(?:@(?:[A-Z][a-z]?\d*){1,6}){1,4}\.?$/.test(right))return "material";
    if(/\b(?:from|using|by|in|of|see|with)$/i.test(left) && /^Eq(?:uation)?\.?\s*\(\d{1,3}[a-z]?\)\s+(?:as|by|in|is)[:：]?$/i.test(right))
      return "reference";
  }

  // The first pass is the ordinary layout engine. Give an otherwise
  // orphaned row a second chance *before* line boxes and flow are fixed.
  // A real display, table, caption number or another column is a barrier.
  function recover(groups,cells,refs,numbers) {
    for(let i=1;i<groups.length;i++){
      const left=groups[i-1],right=groups[i];
      if(right.lines.length!==1)continue;
      const a=left.lines.at(-1),b=right.lines[0];
      if(cells.has(a) || cells.has(b) || refs.has(a) || refs.has(b))continue;
      const kind=candidate(a,b);
      if(!kind || numbers.some(n=>n.rect[0]>b.rect[0] && n.rect[0]-b.rect[2]<b.size*32 &&
          Math.abs(n.rect[1]-b.rect[1])<b.size))continue;
      a.paragraphEnd=false;
      b.equation=false;
      b.proseTail=true;
      b.recovered=kind;
      if(kind==="compound")b.recoveredStem=plain(a.text).match(/\b[A-Z]{2,6}[-–‐]$/u)?.[0];
      left.text+=(kind==="compound"?"":" ")+right.text;
      left.rect=[Math.min(left.rect[0],b.rect[0]),Math.min(left.rect[1],b.rect[1]),
        Math.max(left.rect[2],b.rect[2]),Math.max(left.rect[3],b.rect[3])];
      left.lines.push(b);
      groups.splice(i--,1);
    }
  }

  // Confirm a suspect relation sign against the printed outline. The
  // text layer of some embedded fonts calls these glyphs "b" and "N".
  // Both arms must reach one central vertex; a loop, stem, equals sign,
  // variable or a second stroke in the crop must fail the test.
  function angle(data,w,h) {
    if(w<10 || h<12 || w>100 || h>160 || data?.length!==4*w*h)return;
    const rows=[];
    for(let y=0;y<h;y++){
      let l=w,r=-1,n=0;
      for(let x=0;x<w;x++){
        const j=4*(y*w+x);
        if(data[j]+data[j+1]+data[j+2]<510 && data[j+3]>127){
          l=Math.min(x,l);r=x;n++;
        }
      }
      if(n)rows.push({y,x:(l+r)/2,n,holes:r-l+1-n});
    }
    const count=rows.length;
    if(count<8 || count<h*.28 || count>h*.87 || rows.at(-1).y-rows[0].y+1!==count ||
       rows.some(r=>r.holes>1 || r.n>w*.51))return;
    const end=Math.max(1,Math.floor(count*.13));
    const mean=rr=>rr.reduce((s,r)=>s+r.x,0)/rr.length;
    const top=mean(rows.slice(0,end)),bottom=mean(rows.slice(-end));
    const edge=(top+bottom)/2;
    const center=mean(rows.slice(Math.floor(count*.44),Math.ceil(count*.56)));
    if(Math.abs(top-bottom)>w*.19 || Math.abs(edge-center)<w*.44)return;
    let error=0;
    for(let i=0;i<count;i++){
      const t=Math.abs(2*i/(count-1)-1);
      error+=Math.abs(rows[i].x-(center+(edge-center)*t));
    }
    if(error/count>w*.105)return;
    return edge>center?"<":">";
  }

  // The shape must be a small closed circle near the top of the adjacent
  // capital. A baseline zero, a six with an ascender, an open circle and
  // a filled dot are different evidence. No degree sign is inferred from
  // the number, a temperature-related word, or a bare C or F.
  function degreeRing(data,w,h) {
    if(w<10 || h<28 || w>120 || h>160 || data?.length!==4*w*h)return false;
    const ink=(x,y)=>{
      const i=4*(y*w+x);
      return data[i]+data[i+1]+data[i+2]<510 && data[i+3]>127;
    };
    let l=w,t=h,r=-1,b=-1,n=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      if(!ink(x,y))continue;
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);n++;
    }
    const dx=r+1-l,dy=b+1-t;
    if(n<16 || t<1 || l<1 || r>=w-1 || b>=h*.48 || dy<h*.115 || dy>h*.36 ||
       dx<dy*.81 || dx>dy*1.22 || n<dx*dy*.21 || n>dx*dy*.76)return false;
    const cx=(l+r)/2,cy=(t+b)/2,arcs=new Set();
    for(let y=t;y<=b;y++)for(let x=l;x<=r;x++){
      if(!ink(x,y))continue;
      const a=(x-cx)/dx,d=(y-cy)/dy,radius=a*a+d*d;
      if(radius<.018 || radius>.33)return false;
      arcs.add(Math.floor((Math.atan2(d,a)+Math.PI)*8/Math.PI)%16);
    }
    if(arcs.size!==16)return false;
    // A narrow opening can still leave every angular bin occupied.
    // The white center must be enclosed by a continuous outline.
    const visited=new Uint8Array(w*h),queue=[Math.round(cy)*w+Math.round(cx)];
    visited[queue[0]]=1;
    for(let i=0;i<queue.length;i++){
      const point=queue[i],x=point%w,y=Math.floor(point/w);
      if(x<=l || x>=r || y<=t || y>=b)return false;
      for(const next of [point-1,point+1,point-w,point+w]){
        if(visited[next] || ink(next%w,Math.floor(next/w)))continue;
        visited[next]=1;
        queue.push(next);
      }
    }
    return true;
  }

  async function outline(page,win,viewport,[l,t,r,b],scale,inspect,check,frame,strip=false) {
    const w=Math.round((r-l)*scale),h=Math.round((b-t)*scale);
    if(!(w>=10 && h>=12 && (strip ? w<=1824 && h<=256 : w<=120 && h<=160)))return;
    let canvas;
    try {
      canvas=win.document.createElement("canvas");
      canvas.width=w;canvas.height=h;
      const context=canvas.getContext("2d",{willReadFrequently:true});
      const params=new win.Object();
      params.canvasContext=context;
      params.viewport=viewport;
      // A sideways caption retains its glyph boxes in the local
      // reading frame. Apply that same quarter turn before cropping.
      const [a,b1,c,d,e,f]=frame||[1,0,0,1,0,0];
      params.transform=Cu.cloneInto([scale*a,scale*b1,scale*c,scale*d,scale*(e-l),scale*(f-t)],win);
      params.intent="print";params.annotationMode=0;
      const task=Cu.waiveXrays(page.render(params));
      if(check)await FulltextScheduler.bounded(cancel=>{
        cancel(()=>task.cancel());
        return task.promise;
      },2000,check);
      else await task.promise;
      return inspect(context.getImageData(0,0,w,h).data,w,h);
    } catch { check?.(); /* An unsupported canvas cannot authorize a substitution. */ }
    finally {if(canvas)canvas.width=canvas.height=0;}
  }

  // A short final line is not evidence of a narrow column. Look for the
  // repeated right edge of full lines in other paragraphs of the same
  // type and column. A single block, caption or model box cannot set it.
  function columnCandidates(layout) {
    const {blocks,width,height}=layout;
    if(!blocks?.length || !(width>0 && height>0))return [];
    const prose=blocks.filter(b=>b.box && b.rect && b.size>=6 && b.size<=16 &&
      b.lines?.length && !b.rotation && !b.bold && !b.italic && !b.keywordRow &&
      !b.leadStyle && !b.beforeEquation && b.box[2]>=b.rect[2]-.1 &&
      !/title|heading|caption|table|reference|formula|image|header|footer/i.test(b.ai?.role) &&
      b.lines.every(l=>l?.rect && !l.rotation && !l.ocr && !l.tableCell &&
        !l.identifier && !l.equation && !l.caption) &&
      !/^\s*(?:\d+(?:\.\d+)*[.)]?|[A-Z]|[IVXLCDM]+)\.?\s+[A-Z\p{Script=Han}]/u.test(b.text) &&
      !/^\s*(?:fig(?:ure)?|table|scheme|plate|algorithm|eq(?:uation)?|图|圖|表)\.?\s*\d/i.test(b.text) &&
      (plain(b.text).match(/\p{L}{2,}/gu)?.length>=4 || /\p{Script=Han}{10}/u.test(b.text)));
    const result=[];
    if(prose.length<3)return result;
    const barriers=[...(layout.equationRegions || []),...(layout.regions||[])]
      .filter(q=>/image|figure|formula|equation|artwork|caption|table|chart|reference|header|footer/i.test(q.role));
    const obstacles=[...(layout.lines||[]),...(layout.refLines||[]),...barriers,...(layout.figureLabels||[])];
    for(const block of prose){
      const [l,t,r,b]=block.box,em=block.size;
      if(r-l<8*em || b-t>7.5*em || b-t<em || r>width-1.2*em || t<0 || b>height)continue;
      // Unmarked headings often have the same face as prose. Require a
      // sentence cue in a short fragment, even if the model called it text.
      const text=plain(block.text);
      if(!/^\p{Ll}|[,.，。；!?！？;](?:\s|$)|[,，]/u.test(text))continue;
      const edges=[];
      for(const other of prose){
        if(other===block || Math.abs(other.size-em)>.09*em || other.lines.length<2 ||
            Math.abs(l-other.rect[0])>.65*em || Math.max(other.rect[1]-b,t-other.rect[3])>height*.33)continue;
        for(const ln of other.lines.slice(0,-1)){
          const [left,,right]=ln.rect;
          if(right-l>=15*em && left>=l-.7*em && left<=l+2.4*em && right<=width)
            edges.push({right,other});
        }
      }
      if(edges.length<3)continue;
      edges.sort((a,b)=>a.right-b.right);
      // The nearest recurring margin wins. Don't jump a narrow inset
      // merely because a full-width column is also present on the page.
      let edge;
      for(let i=0;i+2<edges.length;i++){
        const base=edges[i];
        if(edges[i+2].right>base.right+.48*em)continue;
        if(edges.slice(i+1).some(v=>v.right<=base.right+.48*em && v.other!==base.other)){
          edge=base.right;break;
        }
      }
      if(!edge || edge-r<.85*em || edge-r>5.5*em || r-l<(edge-l)*.62)continue;
      const overlaps=q=>q && q[2]>r && q[0]<edge+.25*em && q[3]>t+.1 && q[1]<b-.1;
      if(blocks.some(other=>other!==block && overlaps(other.box||other.rect)) ||
          obstacles.some(o=>!block.lines.includes(o) && overlaps(o?.rect)))continue;
      result.push({block,box:[l,t,edge,b],strip:[r,t,edge+.15*em,b]});
    }
    return result;
  }

  // Reject even a text-free strip if the page paints a rule, screenshot
  // or artwork there. A missing/failed render never authorizes widening.
  function blankPaper(pixels,w,h){
    if(!pixels || pixels.length!==4*w*h || !(w>0 && h>0))return false;
    for(let i=0;i<pixels.length;i+=4)
      if(pixels[i+3]<252 || Math.min(pixels[i],pixels[i+1],pixels[i+2])<246)return false;
    return true;
  }
  async function columnSpace(layout,check) {
    if(!layout?.win || !layout.page)return;
    const {page,win}=layout;
    let viewport;
    for(const {block,box,strip} of columnCandidates(layout).slice(0,4)){
      check();
      viewport??=page.getViewport(Cu.cloneInto({scale:1},win));
      const scale=Math.min(2,118/(strip[2]-strip[0]),158/(strip[3]-strip[1]));
      if(scale<1.4)continue;
      if(await outline(page,win,viewport,strip,scale,blankPaper,check))
        block.printBox=box; // Keep source rect, erasure and link lookup untouched.
    }
  }

  // Estimate the width of the straight stroke of an i or l, in em.
  // Ignore dots and serifs. Use several scan lines, rejecting curves,
  // neighbouring ink, shadows, crossed strokes and low-resolution crops.
  function stroke(data,w,h,em) {
    if(!(em>=45 && em<=120) || data?.length!==4*w*h)return;
    const rows=[];
    for(let y=0;y<h;y++){
      let start=w,end=-1,n=0,weight=0;
      for(let x=0;x<w;x++){
        const i=(y*w+x)*4;
        const ink=(1-(data[i]+data[i+1]+data[i+2])/765)*data[i+3]/255;
        if(ink>.32){n++;start=Math.min(start,x);end=x;}
        weight+=ink;
      }
      if(n)rows.push({y,start,end,n,weight});
    }
    if(rows.length<h*.25)return;
    const d=rows.at(-1).y-rows[0].y;
    const middle=rows.filter(r=>r.y>=rows[0].y+.44*d && r.y<rows[0].y+.77*d);
    if(middle.length<5 || middle.length<d*.28 ||
       middle.some(r=>r.start===0 || r.end===w-1 || r.n!==r.end-r.start+1))return;
    const widths=middle.map(r=>r.weight/em).sort((a,b)=>a-b);
    const width=widths[Math.floor(widths.length/2)];
    if(widths.at(-2)-widths[1]>.023 || width<.036 || width>.24)return;
    return width;
  }

  // Font names in a subset may not carry a weight at all. Restrict
  // optical measurement to actual numbered captions and a matching
  // lowercase letter in the main body, from the same document.
  const captionStart=/^((?:Fig(?:ure)?\.?|Table)\s*(S?\d{1,4}|[IVX]{1,6}))\s*[.:|](?=\s+\S)/i;
  function captionCue(block,sideTable=false) {
    if(!block.lines?.length || block.leadStyle || block.rotation && !sideTable || block.italic ||
       block.keywordRow || block.lines.some(l=>l.identifier || l.ocr || l.tableCell || l.rotation || l.equation))return;
    const t=plain(block.text);
    const m=t.match(captionStart) || sideTable &&
      t.match(/^(Table\s+(S?\d{1,4}|[IVX]{1,6}))(?=\s+[A-Z])/u);
    if(!m || !/[a-z]{2}/.test(t.slice(m[0].length)) || block.lines.every(l=>l.printBold))return;
    const first=letterFace.get(block.lines[0]);
    if(!first || first.italic || !first.letters.startsWith(latin(m[1])))return;
    const labelOnly=first.letters===latin(m[1]) && !!first.next;
    let prefix="";
    for(const l of block.lines){
      const run=letterFace.get(l);
      if(!run || run.key!==first.key)break;
      prefix+=run.letters;
      if(run.next)break;
    }
    const entire=!labelOnly && prefix===latin(t);
    const title=t.slice(m[0].length).match(/^\s*[^.!?:\n]{3,180}[.:](?=\s+[A-Z(])/);
    const opening=!entire && !labelOnly && title && prefix===latin(m[0]+title[0]) ?
      compact(title[0]).length : 0;
    const named=first.bold || /(?:[.-]B|[.-]SmBd|[.-]Semibold)$/i.test(first.key) ||
      labelOnly && /Medium/i.test(first.key) && /Normal|Regular/i.test(first.next);
    return {key:first.key,letter:/^fig/i.test(m[1])?"i":"l",number:m[2],entire,opening,named,labelOnly};
  }

  async function captions(layout,cache,check) {
    if(!layout?.page || !layout.win || !layout.blocks?.length)return;
    let viewport,budget=6;
    const {blocks,page,win}=layout;
    async function measure(line,letter,frame) {
      const face=letterFace.get(line);
      if(!face || !face.letters.includes(letter) || face.italic)return;
      const id=face.key+"/"+letter;
      if(cache.has(id))return cache.get(id);
      if(!budget)return;
      const em=line.size;
      const box=line.glyphBoxes?.find(([c,x,y,r,b])=>c===letter && r-x>.14*em && r-x<.6*em &&
        b-y>.65*em && b-y<1.3*em);
      if(!box || !(em>4 && em<20))return;
      const [,x,y,r,b]=box,k=Math.min(15,105/em);
      check();
      budget--;
      viewport??=page.getViewport(Cu.cloneInto({scale:1},win));
      const width=await outline(page,win,viewport,[x,y-.08*em,r,b],k,
        (data,w,h)=>stroke(data,w,h,k*em),check,frame);
      if(width)cache.set(id,width);
      return width;
    }
    for(const block of blocks){
      // A later page can have captions but no ordinary paragraph.
      // Reuse only established caption faces of this document.
      if(block.leadStyle?.role==="caption" && block.leadStyle.bold){
        const face=letterFace.get(block.lines[0]),label=plain(block.text).match(captionStart);
        if(face?.next && label && face.letters===latin(label[1])){
          const id="label/"+face.key;
          cache.set(id,(cache.get(id)||0)+1);
        }
      }
      const sideTable=block.rotation && block.inlineFrame && /^Table\s/i.test(block.text) &&
        layout.tableFrames?.some(f=>f.local===block.inlineFrame && f.cells.length>=3);
      const cue=captionCue(block,sideTable);
      if(!cue)continue;
      const {letter,key,number,entire,opening}=cue;
      const hint={role:"caption",bold:true,captionNumber:number,entire,opening,measured:true};
      const id="label/"+key;
      if(cue.named || cache.get(id)>=2){
        block.leadStyle=hint;
        continue;
      }
      const heading=await measure(block.lines[0],letter,block.inlineFrame);
      if(!(heading>.104))continue;
      let regular;
      for(const body of blocks){
        if(body===block || body.bold || body.italic || body.leadStyle || body.rotation ||
           body.lines?.length<4 || body.text.length<165 || captionStart.test(plain(body.text)))continue;
        for(const row of body.lines.slice(0,10)){
          const face=letterFace.get(row);
          if(!face || face.key===key || row.printBold || face.bold || face.letters.length<8 ||
             !/[a-z]{3}\s+[a-z]{2}/.test(row.text) || row.size<block.size*.81 || row.size>block.size*1.7)continue;
          regular=await measure(row,letter);
          if(regular)break;
        }
        if(regular)break;
      }
      if(!regular || heading<regular*1.25 || heading-regular<.024)continue;
      block.leadStyle=hint;
      if(cue.labelOnly)cache.set(id,(cache.get(id)||0)+1);
    }
  }

  async function degrees(chars,page,win,viewport,displayRect) {
    const samples=new Map();
    for(let i=1;i+1<chars.length;i++){
      const g=chars[i],a=chars[i-1],b=chars[i+1];
      if(!/^[068oOº◦]$/.test(g.c) || !/^\d$/.test(a.c) || !/^[CF]$/.test(b.c) ||
         !g.fontName || g.fontName===a.fontName || g.fontName===b.fontName ||
         [a,g,b].some(c=>!c.rect || c.diagonal || c.rotation || !Number.isFinite(c.baseline)))continue;
      const em=b.fontSize;
      if(!(em>0) || Math.abs(a.baseline-b.baseline)>em*.12 ||
         Math.abs(a.fontSize-em)>.16*em || Math.abs(a.rect[2]-g.rect[0])>em*.44 ||
         Math.abs(g.rect[2]-b.rect[0])>.16*em || g.rect[2]-g.rect[0]>.8*em ||
         g.rect[3]-g.rect[1]>.78*em || Math.abs(g.baseline-b.baseline)>.72*em)continue;
      const following=chars[i+2];
      if(following?.rect && /^[a-z]$/.test(following.c) &&
         Math.abs(following.rect[0]-b.rect[2])<.12*em && Math.abs(following.baseline-b.baseline)<em*.22)continue;
      const key=[g.fontName,g.c,g.fontSize,em,Math.round(100*(g.baseline-b.baseline)/em)].join("/");
      if(!samples.has(key)){
        if(samples.size>=4)continue;
        const [l,,r]=displayRect(g.rect,viewport.transform);
        const [,t,,u]=displayRect(b.rect,viewport.transform);
        samples.set(key,await outline(page,win,viewport,[l,t-.22*em,r,u+.06*em],Math.min(12,84/em),degreeRing));
      }
      if(samples.get(key)){
        g.c=g.u="°";
        g.scriptBase=true;
      }
    }
  }

  // A legacy Greek face may identify its nu as /n even in ToUnicode.
  // At the top a printed nu has two well separated arms. The arms
  // converge to a single foot. An italic n keeps two stems at the foot.
  function nuShape(data,w,h) {
    if(w<16 || h<32 || w>120 || h>160 || data?.length!==4*w*h)return false;
    const rows=[];
    for(let y=0;y<h;y++){
      let l=w,r=-1,n=0;
      for(let x=0;x<w;x++){
        const i=4*(y*w+x);
        if(data[i]+data[i+1]+data[i+2]<510 && data[i+3]>127){
          l=Math.min(l,x);r=x;n++;
        }
      }
      if(n)rows.push({y,width:r-l+1,gap:r-l+1-n});
    }
    const count=rows.length;
    if(count<h*.32 || count>h*.74 || rows.at(-1).y-rows[0].y+1!==count ||
       rows[0].y<h*.06 || rows.at(-1).y>h*.96)return false;
    const band=(lo,hi)=>rows.slice(Math.floor(count*lo),Math.ceil(count*hi));
    const arms=band(.15,.36),foot=band(.86,.98);
    return arms.every(r=>r.width>w*.56 && r.gap>w*.25) &&
      foot.every(r=>r.width<w*.54) && foot.at(-1).gap<=1 &&
      arms[0].width-foot.at(-1).width>w*.37;
  }

  async function frequencySymbol(chars,page,win,viewport,displayRect,ink,check) {
    if(!ink?.print?.length || !ink.faces || ink.printOverflow || ink.overflow ||
       !ink.print.some(g=>g[0]==="λ"))return;
    // Require a physical wavelength/frequency product, the surrounding
    // terminology and a distinct single-letter subset before rendering.
    if(!/(?:frequency|wavelength)/i.test(chars.map(g=>g.c).join("")))return;
    const tried=new Set();
    for(let i=1;i<ink.print.length;i++){
      const [c,x,y,r,em,id,code]=ink.print[i],a=ink.print[i-1];
      if(c!=="n" || a[0]!=="λ" || a[5]===id || !(em>=5 && em<=24) ||
         Math.abs(a[3]-x)>em*.24 || Math.abs(a[2]-y)>em*.1 ||
         Math.abs(a[4]-em)>em*.12 || r-x<em*.32 || r-x>em*.77 ||
         tried.has(id) || tried.size>=3)continue;
      const name=ink.faces[id];
      tried.add(id);
      if(!name || ink.print.some(g=>g[5]===id && /[a-z]/i.test(g[0]) &&
         (g[0]!=="n" || g[6]!==code)))continue;
      const same=chars.filter(g=>g.fontName===name && g.rect && !g.diagonal && !g.rotation);
      if(!same.length || same.some(g=>/[a-mo-zA-Z]/.test(g.c)))continue;
      const records=same.filter(g=>g.c==="n" && g.fontSize>0 &&
        Math.abs((g.rect[2]-g.rect[0])/g.fontSize-(r-x)/em)<.025);
      const anchor=records.find(g=>{
        const [l,t,R,b]=displayRect(g.rect,viewport.transform);
        return Math.abs(l-x)<.5 && Math.abs(R-r)<.5 && t<y && y<=b+.25;
      });
      if(!anchor)continue;
      const box=displayRect(anchor.rect,viewport.transform);
      if(!await outline(page,win,viewport,box,Math.min(14,108/em),nuShape,check))continue;
      for(const g of records)g.c=g.u="ν";
      // Body extraction and the separate physical formula replay must
      // agree. Keep the actual encoded slot and the original ink intact.
      for(const g of ink.print)if(g[5]===id && g[6]===code && g[0]==="n"){
        g[0]="ν";g[8]||="n";
      }
    }
  }

  // Some old Type 1 programs assign the same Latin slot to different
  // accents. A name or a dictionary match cannot identify the character.
  // Require two dots separated from a closed oval with a clear counter.
  function umlautO(data,w,h) {
    if(w<18 || h<32 || w>120 || h>160 || data?.length!==4*w*h)return false;
    const rows=[];
    for(let y=0;y<h;y++){
      const runs=[];
      for(let x=0;x<w;x++){
        const i=4*(y*w+x);
        if(data[i+3]<128 || data[i]+data[i+1]+data[i+2]>=510)continue;
        const last=runs.at(-1);
        if(last && last[1]===x)last[1]++;
        else runs.push([x,x+1]);
      }
      if(runs.length)rows.push({y,runs});
    }
    const split=rows.findIndex((r,i)=>i && r.y-rows[i-1].y>=Math.max(2,.06*w));
    if(split<.09*w || split>.28*w)return false;
    const dots=rows.slice(0,split),body=rows.slice(split);
    if(body.length<.62*w || body.length>1.1*w || body.at(-1).y-body[0].y+1!==body.length ||
       body[0].y-dots.at(-1).y>.25*w || dots.at(-1).y-dots[0].y+1!==dots.length)return false;
    const pair=([l,r,...more])=>!more.length && l && r && l[1]<.46*w && r[0]>.54*w;
    const dot=([a,b])=>b-a>=.06*w && b-a<=.29*w;
    if(dots.filter(({runs:r})=>pair(r) && r.every(dot) && r[0][0]>.12*w && r[1][1]<.88*w).length<.60*dots.length)return false;
    const rim=({runs:r})=>r.length===1 && r[0][0]<.44*w && r[0][1]>.56*w;
    const edge=Math.ceil(.21*body.length);
    return body.slice(0,edge).some(rim) && body.slice(-edge).some(rim) &&
      body.slice(Math.floor(.3*body.length),Math.ceil(.7*body.length)).every(({runs:r})=>
        pair(r) && r[0][0]<.22*w && r[1][1]>.78*w);
  }
  async function latinAccents(chars,page,win,viewport,displayRect,check) {
    const samples=new Map();
    for(let i=1;i+1<chars.length;i++){
      const g=chars[i];
      if(g.c!=="ç" || !/(?:^|\+)AdvTTR$/.test(g.fontName) ||
         !g.rect || g.rotation || g.diagonal || !Number.isFinite(g.baseline))continue;
      const em=g.fontSize;
      if(!(em>=4 && em<=30 && Math.abs((g.rect[2]-g.rect[0])/em-.552)<.012))continue;
      const a=chars[i-1],b=chars[i+1];
      if([a,b].some(r=>!r.rect || r.fontName!==g.fontName || !/^[a-zA-Z]$/.test(r.c) ||
         Math.abs(r.baseline-g.baseline)>em*.12) ||
         Math.abs(a.rect[2]-g.rect[0])>.15*em || Math.abs(b.rect[0]-g.rect[2])>.15*em)continue;
      const key=g.fontName+"/"+em;
      if(!samples.has(key)){
        if(samples.size>=4)continue;
        const [l,t,r,bottom]=displayRect(g.rect,viewport.transform);
        samples.set(key,await outline(page,win,viewport,[l,t-.22*em,r,bottom+.06*em],
          Math.min(12,84/em),umlautO,check));
      }
      if(samples.get(key))g.c=g.u="ö";
    }
  }

  async function relations(chars,page,win,viewport,displayRect,ink,check) {
    await degrees(chars,page,win,viewport,displayRect);
    await latinAccents(chars,page,win,viewport,displayRect,check);
    await frequencySymbol(chars,page,win,viewport,displayRect,ink,check);
    if(!chars.some(g=>(g.c==="b" || g.c==="N") && g.fontName))return;
    const ordinary=new Set();
    for(const g of chars)if(/[a-zA-Z]/.test(g.c) && g.c!=="b" && g.c!=="N")ordinary.add(g.fontName);
    const candidates=new Map();
    for(const [i,g] of chars.entries()){
      if(!g.fontName || ordinary.has(g.fontName) || !/^[bN]$/.test(g.c) || !g.rect || g.rotation || g.diagonal)continue;
      const next=chars[i+1];
      if(!next?.rect || next.fontName===g.fontName || next.rotation || !/^[\dA-Z]$/.test(next.c) ||
         Math.abs(next.baseline-g.baseline)>g.fontSize*.23 || Math.abs(g.rect[2]-next.rect[0])>.85*g.fontSize)continue;
      const key=g.fontName+"/"+g.c;
      if(!candidates.has(key))candidates.set(key,[]);
      candidates.get(key).push(g);
    }
    if(!candidates.size || candidates.size>4)return;
    for(const run of candidates.values()){
      const g=run[0],em=g.fontSize;
      const [l,t,r,b]=displayRect(g.rect,viewport.transform);
      if(!(em>0 && r-l>em*.3 && r-l<em*1.25 && b-t>em*.45 && b-t<em*1.7))continue;
      const symbol=await outline(page,win,viewport,[l,t,r,b],Math.min(10,48/(b-t)),angle);
      if(symbol && (symbol==="<")===(g.c==="b")){
        for(const record of run){
          if(Math.abs((record.rect[2]-record.rect[0])/record.fontSize-(g.rect[2]-g.rect[0])/em)>.015)continue;
          record.c=record.u=symbol;
        }
      }
    }
  }

  function signature(s) {
    return compact(s).replace(/[~∼≈约]/g,"").replace(/[·⋅]/g,"").replace(/(?:–|—|−|到|至)/g,"-")
      .replace(/(\d+\.\d*?)0+(?=\D|$)/g,"$1").replace(/(\d)\.(?=\D|$)/g,"$1")
      .replace(/(?:kg|g)-1\b/g,v=>"/"+v.slice(0,-2)).replace(/[。.]$/u,"");
  }
  function preserved(line,value) {
    const want=signature((line.recoveredStem||"")+line.text),seen=signature(value);
    if(line.recovered==="reference"){
      const id=want.match(/\((\d+[a-z]?)\)/i)?.[1];
      return !!id && (seen.includes("("+id+")") || new RegExp("式"+id+"(?![0-9a-z])","i").test(seen));
    }
    if(!want)return false;
    if(line.recovered!=="quantity")return seen.includes(want);
    for(let at=seen.indexOf(want);at>=0;at=seen.indexOf(want,at+1)){
      if(!/[\d.+-]/.test(seen[at-1]||"") && !/[\da-zA-Z]/.test(seen[at+want.length]||""))return true;
    }
    return false;
  }
  // The identical citation may already occur earlier in this very paragraph.
  // Accept only the complete multiset, including all repetitions, after a
  // hypothetical insertion. Never overwrite other numbers or infer a target.
  function completeCitation(group,draft){
    const tail=group.parts.at(-1)?.block;
    if(!tail?.citationTail || typeof FulltextIntegrity==="undefined" ||
       !group.text.endsWith(tail.text) || !/\p{Script=Han}/u.test(draft) ||
       !FulltextIntegrity.missingReferences(group.text,draft) ||
       !/[^。.\s\]】］][。.]?\s*$/.test(draft))return draft;
    const fixed=draft.trimEnd().replace(/[。.]$/,"")+tail.text.slice(0,-1)+"。";
    return FulltextIntegrity.missingReferences(group.text,fixed)?draft:fixed;
  }

  // Never overwrite a conflicting scientific result. A local repair is
  // allowed only in a unique empty slot next to a matching source anchor.
  function complete(source,draft,line) {
    if(!line?.recovered || !draft || !/\p{Script=Han}/u.test(draft) ||
        !source.endsWith(line.text) || preserved(line,draft))return draft;
    const before=plain(source.slice(0,-line.text.length));
    const value=line.text.trim().replace(/\.$/,"").replace(/<sup>°<\/sup>/g,"°");
    if(line.recovered==="quantity" && quantity.test(plain(line.text).normalize("NFKC"))){
      const first=plain(value).match(/\d+(?:\.\d+)?/)?.[0];
      if(!first || compact(draft).includes(first))return draft;
      if(/\b(?:was|were|is|are)$/i.test(before) && /(?:为|达到|等于)\s*[。.]?$/.test(draft)){
        const stem=draft.replace(/\s*[。.]?\s*$/,"");
        if(/^[~≈∼]/.test(value) && stem.endsWith("为"))
          return stem.replace(/约?为$/,"约为")+value.slice(1).trimStart()+"。";
        return stem+value+"。";
      }
      if(/\bat$/i.test(before) && (draft.match(/…{2,}|\.{3,}/g)||[]).length===1 && /在\s*(?:…{2,}|\.{3,})/.test(draft))
        return draft.replace(/…{2,}|\.{3,}/,()=>value);
    }
    if(line.recovered==="compound"){
      const stem=before.match(/\b[A-Z]{2,6}[-–‐]$/u)?.[0];
      if(stem){
        const slots=[];
        for(let i=draft.indexOf(stem);i>=0;i=draft.indexOf(stem,i+stem.length)){
          const at=i+stem.length;
          if(/^[\p{Script=Han}，。；）]/u.test(draft.slice(at)))slots.push(at);
        }
        if(slots.length===1)return draft.slice(0,slots[0])+value+draft.slice(slots[0]);
      }
    }
    return draft;
  }

  // Check the actual PDF emitted by Gecko, not the input HTML. Only bytes
  // just printed by this job enter PDF.js. Do not share a worker, window
  // or text inventory with another document running at the same time.
  async function readLayer(win,bytes,check,inspect) {
    let work;
    const destroy=async()=>{
      const task=work;
      work=null;
      try{await task?.destroy();}catch{}
    };
    try{
      return await FulltextScheduler.bounded(async cancel=>{
        const config=Cu.cloneInto({data:bytes,isEvalSupported:false,disableFontFace:true,
          useWorkerFetch:false,useSystemFonts:false,disableAutoFetch:true,disableStream:true},win);
        work=Cu.waiveXrays(win.pdfjsLib.getDocument(config));
        cancel(destroy);
        const doc=Cu.waiveXrays(await work.promise);
        if(doc.numPages!==1)throw new Error("Printed page count");
        const layer=Cu.waiveXrays(await doc.getPage(1));
        const content=Cu.waiveXrays(await layer.getTextContent());
        const result=Array.from(content.items,g=>({
          x:g.transform[4],y:layer.view[3]-g.transform[5],text:g.str,width:g.width,height:g.height,
          tilted:Math.abs(g.transform[1]||0)>.05*Math.abs(g.transform[0]||1) || g.dir==="ttb"
        }));
        if(inspect)try{await inspect(result,layer);}catch{check();}
        await destroy();
        return result;
      },6500,check);
    }finally{void destroy();}
  }

  // Match only explicit, simple scripts with an adjacent text baseline.
  // Do not interpret a Unicode superscript built into a font as a flat
  // digit, or infer a baseline across a line wrap, grid or rotated chart.
  function checkScripts(text,items) {
    const answer={checked:0,wrong:0};
    if(!/<su[bp]>/i.test(text))return answer;
    // The printer can infer an inner chemical index. In Fe₃(PO₄)₂
    // the outer 2 descends from the closing parenthesis, never the 4.
    // Test both levels against their own printed base character.
    const bracketed=/[)）\]}]\s*<su[bp]>/i.test(text);
    if(bracketed)text=FulltextText.compositionNumbers(text);
    const remove=bracketed ? /[^\p{L}\p{N})\]}]/gu : /[^\p{L}\p{N}]/gu;
    const letters=s=>s.normalize("NFKC").replace(remove,"");
    const source=[],target=[],checks=[];
    let previous;
    for(const run of FulltextText.runs(text)){
      const s=letters(run.text);
      const species=FulltextText.scriptSpecies(run,previous);
      if(species && source.length && source.at(-1).kind===""){
        checks.push([source.length,"sub"]);
        for(const m of species.matchAll(/\d+/g))if(m.index>0)
          checks.push([source.length+Array.from(letters(species.slice(0,m.index))).length,"sub"]);
      }else if(run.kind && source.length && s && source.at(-1).kind==="" &&
         /^[+\-−]?(?:\d{1,6}(?:[./]\d{1,5})?|[a-zA-Zα-ωΑ-Ω]{1,4})$/u.test(run.text.trim()))
        checks.push([source.length,run.kind]);
      for(const ch of s)source.push({ch,kind:run.kind});
      previous=run;
    }
    if(!checks.length)return answer;
    for(const item of items)for(const ch of letters(item.text))target.push({ch,item});
    const hay=target.map(g=>g.ch).join(""),needle=source.map(g=>g.ch).join("");
    const pos=hay.indexOf(needle);
    if(pos<0 || hay.lastIndexOf(needle)!==pos)return answer;
    const start=Array.from(hay.slice(0,pos)).length;
    for(const [at,kind] of checks){
      const base=target[start+at-1]?.item,s=target[start+at]?.item;
      if(!base || !s || !(base.height>1 && s.height>1) ||
         /[¹²³⁰-₟]/u.test(s.text))continue;
      const dy=(s.y-base.y)/base.height,ratio=s.height/base.height;
      if(Math.abs(dy)>.7 || ratio<.43 || ratio>1.16 ||
         s!==base && Math.abs(s.x-base.x-base.width)>1.2*base.height)continue;
      answer.checked++;
      if((kind==="sup"?-dy:dy)<.045 || ratio>.94)answer.wrong++;
    }
    return answer;
  }

  // A lowered final index can touch the next paragraph even when both
  // source rectangles and every translated word are valid. Only consider
  // adjacent runs owned by the two paragraphs, then inspect the printed ink.
  function indexClearance(boxes,items,layout) {
    let ink;
    const anchored=q=>q?.link || q?.anchor || q?.linkKey || q?.styledSpans?.length;
    for(let i=1;i<boxes.length;i++) {
      const a=boxes[i-1],b=boxes[i];
      if(!a.text?.includes("</sub>") || !a.boxRect || !b.boxRect || !b.text ||
         a.rawHTML || b.rawHTML || b.leadStyle?.role || b.leadStyle?.credits ||
         /transform:|font-weight:(?:bold|700)/.test(b.style||"") || /transform:/.test(a.style||"") ||
         anchored(b) || !/\p{Script=Han}{3}/u.test(b.text) || /[<>\r\n]/.test(b.text))continue;
      const [l,t,r,d]=b.boxRect,[left,,right,bottom]=a.boxRect;
      const em=Number(b.style?.match(/font-size:([\d.]+)pt;/)?.[1]);
      const top=Number(b.style?.match(/(?:^|;)top:([\d.]+)pt;/)?.[1]);
      if(!(em>=6 && em<=16 && Math.abs(t-top)<.15 && Math.abs(t-bottom)<.15*em &&
          Math.max(Math.abs(l-left),Math.abs(r-right))<em && r-l>=8*em && r-l<=38*em &&
          d-t>=1.5*em && d-t<=5*em))continue;
      const simple=s=>s.normalize("NFC").replace(/\s+/gu,"");
      ink??=items.filter(q=>q.text?.trim());
      const runs=ink.filter(q=>q.x<r && q.x+q.width>l && q.y>t+.40*em && q.y<d);
      if(!runs.length || simple(runs.map(q=>q.text).join(""))!==simple(b.text) ||
         runs.some(q=>q.tilted || q.height<.90*em || q.height>1.1*em ||
                       q.x<l-.3 || q.x+q.width>r+.3))continue;
      const start=ink.indexOf(runs[0]),first=runs[0],rows=[];
      for(const q of runs)if(!rows.length || Math.abs(q.y-rows.at(-1))>.06)rows.push(q.y);
      if(rows.length>3 || rows.some((y,j)=>j && y-rows[j-1]<1.25*em) ||
         rows.at(-1)+.48*em>d || !ink.slice(start,start+runs.length).every((q,j)=>q===runs[j]))continue;
      const sub=Array.from(a.text.matchAll(/<sub>([\p{L}\p{N}]{1,3})<\/sub>/gu)).at(-1);
      if(!sub)continue;
      const ending=simple(a.text.slice(sub.index+sub[0].length));
      let at=start,rest="";
      while(at>0 && start-at<12 && rest.length<ending.length)rest=simple(ink[--at].text)+rest;
      const index=ink[at-1],base=ink[at-2];
      if(rest!==ending || !base || index.tilted || base.tilted || simple(index.text)!==sub[1] ||
         !simple(FulltextText.printedPlain(a.text.slice(0,sub.index))).endsWith(simple(base.text)) ||
         !(index.width>0 && index.width<1.6*em && index.height>.55*em && index.height<.83*em &&
           base.height>.9*em && base.height<1.1*em && Math.abs(index.x-base.x-base.width)<.2*em &&
           index.y-base.y>.09*em && index.y-base.y<.32*em && Math.abs(base.y-bottom)<.25*em &&
           first.y-index.y>.6*em && first.y-index.y<.86*em && first.y-base.y<=1.08*em))continue;
      if(!runs.some(q=>Math.abs(q.y-first.y)<.06 && q.x<=index.x && q.x+q.width>=index.x+index.width &&
                        /\p{Script=Han}/u.test(q.text)))continue;
      const overlaps=rect=>rect && rect[0]<r && rect[2]>l && rect[1]<d && rect[3]>t;
      if(boxes.some((v,j)=>j!==i && j!==i-1 && overlaps(v.boxRect)) ||
         layout?.blocks?.some(o=>overlaps(o.printBox||o.box||o.rect) &&
           (anchored(o) || o.lines?.some(anchored))) ||
         layout?.displayBands?.some(v=>overlaps(v.fullRect||v.eqRect)) ||
         layout?.figureLabels?.some(v=>overlaps(v.rect)) ||
         layout?.refLines?.some(v=>overlaps(v.rect)))continue;
      const dy=.1*em,scale=48/em,y0=index.y-.25*em;
      const trial=boxes.slice();
      trial[i]={...b,style:b.style.replace(/(^|;)top:[\d.]+pt;/,(_,s)=>s+"top:"+(top+dy)+"pt;")};
      function checkInk(data,w,h) {
        if(!data || data.length!==w*h*4)return false;
        // Clear strips underneath each existing baseline are essential:
        // an image, a rule or the next row must veto the move.
        for(const y of rows){
          const lo=Math.ceil((y+.15*em-y0)*scale),hi=Math.floor((y+.45*em-y0)*scale);
          if(lo<0 || hi>h || !blankPaper(data.subarray(lo*w*4,hi*w*4),w,hi-lo))return false;
        }
        // Check only the horizontal extent of the lowered index. Separate
        // ink above and below an actual clear gap needs no adjustment.
        const x=Math.ceil((index.x-l)*scale),end=Math.floor((index.x+index.width-l)*scale);
        if(x<0 || end>w || end-x<5)return false;
        const mid=Math.round((index.y-y0)*scale),band=Math.round(.12*em*scale);
        for(let j=x;j<end;j++){
          let ink=0;
          for(let y=mid-band;y<=mid+band;y++){
            const k=4*(y*w+j);
            if(data[k+3]>220 && data[k]+data[k+1]+data[k+2]<510)ink++;
          }
          // One antialiased pixel may be light. The contact must span
          // both sides of the index baseline in the same pixel column.
          if(ink>=2*band)return true;
        }
        return false;
      }
      function separated(data,w,h) {
        if(data?.length!==w*h*4 || blankPaper(data,w,h))return false;
        let rows=0;
        const x=Math.ceil((index.x-l)*scale),end=Math.floor((index.x+index.width-l)*scale);
        for(let y=Math.round((index.y-y0)*scale);y<=Math.floor((index.y+dy-y0)*scale);y++){
          if(blankPaper(data.subarray((y*w+x)*4,(y*w+end)*4),end-x,1)){
            if(++rows===2)return true;
          }else rows=0;
        }
        return false;
      }
      function inspect(page,win,check,retry=false) {
        const viewport=page.getViewport(Cu.cloneInto({scale:1},win));
        return outline(page,win,viewport,[l,y0,r,rows.at(-1)+.47*em],scale,
          retry ? separated : checkInk,check,null,true);
      }
      function improved(next){
        const fresh=next.filter(q=>q.text?.trim());
        return fresh.length===ink.length && fresh.every((q,j)=>{
          const v=ink[j],delta=j>=start && j<start+runs.length ? dy : 0;
          return q.text===v.text && q.tilted===v.tilted && Math.abs(q.x-v.x)<.04 &&
            Math.abs(q.height-v.height)<.04 && Math.abs(q.width-v.width)<.04 && Math.abs(q.y-v.y-delta)<.04;
        });
      }
      function sameLinks(first,next,read){
        if(!read)return !boxes.some(o=>o.styledSpans?.some(s=>s.linkKey));
        const old=read?.(first),now=read?.(next);
        if(!old || !now || old.size!==now.size)return false;
        for(const block of boxes)if(block.styledSpans?.some(s=>s.linkKey && !old.has(s.linkKey)))return false;
        for(const [key,rects]of old){
          const fresh=now.get(key);
          if(!rects?.length || rects.some(overlaps) || rects.length!==fresh?.length ||
             !rects.every((v,n)=>v.every((x,k)=>Math.abs(x-fresh[n][k])<.04)))return false;
        }
        return true;
      }
      return {trial,improved,sameLinks,inspect};
    }
  }


  // A correct text stream alone cannot disprove overlapping words. Look for
  // collisions at body size, with both fragments belonging to freshly laid
  // out text. Ignore rotated axes, superscripts, duplicate paint for bold,
  // original headers, formula graphics and ordinary kerning.
  function collisions(boxes,targets,stream) {
    const rows=stream.filter(v=>!v.tilted && v.height>1 && v.width>0 &&
      (/\p{Script=Han}/u.test(v.value) || /[a-zA-Z]{2,}/u.test(v.value)))
      .sort((a,b)=>a.y-b.y);
    const owners=new Map(),bad=new Set();
    function owner(v) {
      if(owners.has(v))return owners.get(v);
      const result=boxes.findIndex((b,k)=>{
        if(!targets[k] || !targets[k].includes(v.value) || /transform:\s*rotate/i.test(b.style||""))return false;
        const [l,t,r,u]=b.boxRect;
        return v.x>=l-1 && v.x<r && v.y>=t && v.y<=u+1;
      });
      owners.set(v,result);
      return result;
    }
    for(let i=0;i<rows.length;i++){
      const a=rows[i];
      for(let j=i+1;j<rows.length;j++){
        const b=rows[j],dy=b.y-a.y;
        if(dy>.55*a.height)break;
        const em=Math.min(a.height,b.height);
        if(dy>.55*em || em<.80*Math.max(a.height,b.height))continue;
        const common=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x);
        if(common<.34*em || a.value===b.value && dy<.04*em && Math.abs(a.x-b.x)<.04*em)continue;
        const left=owner(a),right=owner(b);
        if(left<0 || right<0)continue;
        bad.add(left);
        bad.add(right);
      }
    }
    return bad;
  }

  // The PDF printer can use different advances from the window's fonts.
  // Associate real baselines with the original UTF-16 offsets only when
  // the whole sequence of Han characters and digits agrees. Short labels,
  // rotated figures and ambiguous overlaps must not trigger another print.
  function measuredRows(box,items,endings=false) {
    const {text,style,boxRect,leadStyle}=box;
    const size=Number(style?.match(/font-size:\s*([\d.]+)pt/)?.[1]);
    if(!boxRect || !text || text.length>8192 || box.rawHTML || !(size>=5 && size<40) ||
       leadStyle?.credits || leadStyle?.role && leadStyle.role!=="lead" ||
       /transform:\s*rotate|--zb-(?:split|free|panel):/i.test(style) || !/\p{Script=Han}{3}/u.test(text))return;
    const phrases=Array.from(FulltextText.quantityWords(text));
    if(!phrases.length && !endings)return;
    const [l,t,r,b]=boxRect;
    if(b-t<1.8*size || r-l<8*size)return;
    const chars=/[\p{Script=Han}\d]/gu;
    const lines=[],positions=[];
    let ink="",lastLine="";
    for(const q of items){
      if(q.tilted || !(q.x>=l-1 && q.x<r && q.y>=t && q.y<=b+1) || !q.text?.trim())continue;
      if(q.height>=.76*size && q.height<=1.23*size){
        const last=lines.at(-1);
        if(!last || q.y-last.y>.58*size){
          lines.push({y:q.y,end:q.x+q.width,ink:""});
          lastLine="";
        }else if(q.y<last.y-.58*size)return;
        else last.end=Math.max(last.end,q.x+q.width);
        lastLine+=q.text;
      }
      if(endings && lines.length && Math.abs(q.y-lines.at(-1).y)<.5*size)
        lines.at(-1).ink+=q.text.replace(/\s+/gu,"");
      for(const c of q.text.match(chars)||[]){
        positions.push(q.y);
        ink+=c;
      }
    }
    if(lines.length<2 || ink!==(text.match(chars)||[]).join(""))return;
    const splits=[];
    let finalWord=false;
    let raw=0,offset=0;
    for(const m of phrases){
      offset+=(text.slice(raw,m.index).match(chars)||[]).length;
      const count=m[0].match(chars)?.length||0;
      const dy=positions[offset+count-1]-positions[offset];
      if(dy>.68*size && dy<2*size){
        splits.push([m.index,m.index+m[0].length]);
        if(Math.abs(positions[offset+count-1]-lines.at(-1).y)<.5*size)finalWord=true;
      }
      offset+=count;
      raw=m.index+m[0].length;
    }
    const loneReference=/^[)）.。]?(?:\[[\d,，–—−-]+\])+[。；.!?！？]?$/u.test(lastLine.replace(/\s/g,""));
    return {splits,size,lines,finalWord,loneReference,tail:lines.at(-1).end-l,gap:r-Math.min(...lines.slice(0,-1).map(q=>q.end))};
  }

  function coversLinkedBox(box,regions,gap) {
    return !!(box && regions?.length && regions.every(([l,t,r,b])=>{
      const x=(l+r)/2,y=(t+b)/2;
      return r>l && b>t && x>=box[0]-gap && x<=box[2]+gap && y>=box[1]-gap && y<=box[3]+gap;
    }));
  }

  // A short citation can leave half a word across an almost fitting
  // sentence ending. Reclaim space from a full-width comma on this line
  // only. A link, caption or uncertain character mapping vetoes the edit.
  function citationSpacing(box,rows) {
    if(box.leadStyle?.role || !(box.leadStyle?.wrapPlan?.words>=3) ||
       !box.text.includes("，") || !box.text.includes("]。"))return;
    const {lines,size:em}=rows;
    for(let i=0;i+1<lines.length;i++){
      const l=lines[i],r=lines[i+1],gap=(box.boxRect[2]-l.end)/em;
      const cue=r.ink.match(/^\p{Script=Han}{2}\[\d{1,3}\]。/u)?.[0];
      if(!cue || gap<4.25 || gap>5.35 || !/，\p{Script=Han}/u.test(l.ink) ||
         FulltextText.wordEdge(l.ink,r.ink)!==-1)continue;
      const s=FulltextText.plain(box.text),compact=s.replace(/\s+/gu,"");
      if(compact!==lines.map(q=>q.ink).join(""))return;
      let length=0;
      const ends=new Set(lines.map(q=>length+=q.ink.length));
      const prefix=lines.slice(0,i+1).map(q=>q.ink).join("");
      const at=Array.from(s.matchAll(/，/gu))[prefix.split("，").length-2]?.index;
      if(!at || !/^\p{Script=Han}/u.test(s.slice(at+1)) ||
         box.styledSpans?.some(a=>a.start<=at && at<a.end))return;
      return {leadStyle:{...box.leadStyle,tightComma:at},improves(cur){
        const next=cur.lines;
        if(next.length>lines.length || next.length<lines.length-1 || next.map(q=>q.ink).join("")!==compact ||
           next[i]?.ink!==l.ink+cue || next[i].end>box.boxRect[2]+.1 ||
           next[i].end-l.end<3.8*em || cur.gap>rows.gap-.35*em)return false;
        let count=0;
        for(let k=0;k<next.length;k++){
          const a=lines[k],b=next[k];
          count+=b.ink.length;
          if(Math.abs(a.y-b.y)>.06 || k<i && (a.ink!==b.ink || Math.abs(a.end-b.end)>.04))return false;
          if(k>i && next[k+1] && !ends.has(count) &&
             FulltextText.wordEdge(b.ink,next[k+1].ink)!==1)return false;
        }
        return true;
      }};
    }
  }

  // If a fixed-size ending pulled only part of a word onto the final
  // line, use a break already available to the normal fitting engine.
  function printedEnding(box,rows) {
    if(rows.tail<4.5*rows.size)return;
    const [left,right]=rows.lines.slice(-2);
    if(box.boxRect[2]-left.end<3.65*rows.size || !/\p{Script=Han}$/u.test(left.ink) ||
       !/^\p{Script=Han}/u.test(right.ink) || right.ink.length>24)return;
    const style=box.style+"--zb-seam:1;",leadStyle=FulltextText.placementHint(box.leadStyle,style);
    const part=Array.from(FulltextText.presentation(box.text,leadStyle)).at(-1);
    if(!part?.breakBefore || !part.math)return;
    const rest=part.pieces.map(p=>p.text).join("").replace(/\s+/gu,"");
    if(!rest || !right.ink.endsWith(rest) ||
       !/^\p{Script=Han}{1,2}$/u.test(right.ink.slice(0,-rest.length)))return;
    return {style,leadStyle,improves(cur){
      const next=cur.lines;
      return next.length===rows.lines.length && next.at(-1).ink===rest &&
        next.at(-2).ink+rest===left.ink+right.ink &&
        next.at(-2).end>=left.end+.7*rows.size && cur.tail>=3.5*rows.size &&
        rows.lines.every((v,j)=>Math.abs(next[j].y-v.y)<=.04 &&
          (j>=next.length-2 || next[j].ink===v.ink && Math.abs(next[j].end-v.end)<=.04));
    }};
  }

  // Prefer the measured quantity repair. Only when that and index
  // clearance are unnecessary may another line ending use this retry.
  function repairMeasurements(boxes,items,endings=false) {
    const affected=new Map();
    const trial=boxes.map((box,i)=>{
      // Only reconsider a normal, already fitted ending. Do not relax
      // another lock to obtain a cosmetically better last line.
      if(endings && (!box.style?.includes("--zb-words:") || /--zb-(?:seam|tail|join):/.test(box.style) ||
         /[\r\n]/.test(box.text) || !/[。！？；]$/u.test(box.text)))return box;
      const rows=measuredRows(box,items,endings);
      if(endings){
        if(!rows || rows.splits.length)return box;
        const plan=citationSpacing(box,rows) || printedEnding(box,rows);
        if(!plan)return box;
        affected.set(i,{...rows,improves:plan.improves});
        return {...box,style:plan.style||box.style,leadStyle:plan.leadStyle};
      }
      if(!rows?.splits.length)return box;
      const indices=Array.from(box.leadStyle?.wrapPlan?.join||[]);
      if(indices.length%2)return box;
      const start=indices.length;
      for(const [a,b] of rows.splits){
        if(indices.some((x,k)=>!(k%2) && x<=b && indices[k+1]>=a))continue;
        indices.push(a,b);
      }
      if(start===indices.length)return box;
      const base=box.style.includes("--zb-lines:") ? FulltextLineBreaker.release(box.style) : box.style;
      let style=base.replace(/--zb-join:[\d,]+;/g,"")+";--zb-join:"+indices.join(",")+";";
      // A fixed ending may otherwise simply pull the last character of
      // the previous noun across instead. Offer its natural boundary.
      if(rows.finalWord && !/--zb-(?:seam|tail):/.test(style))style+="--zb-seam:1;";
      // Restore full compound words on the trial. A nearly full last
      // line or a stranded middle line can cascade into a second split.
      // Try at most one normal tracking step, subject to readback.
      style=style.replace(/--zb-words:[1-3];/,"--zb-words:4;");
      const room=box.boxRect[2]-rows.lines.at(-1).end;
      if(!rows.finalWord && (rows.gap>3.5*rows.size || room<rows.size) &&
          !style.includes("letter-spacing:"))style+="letter-spacing:0.008em;";
      affected.set(i,rows);
      return {...box,style,leadStyle:FulltextText.placementHint(box.leadStyle,style)};
    });
    if(!affected.size)return;
    // A cosmetic improvement may not eat into the next paragraph, pull
    // a lone glyph onto a new line or trade one split for a larger gap.
    function improved(next){
      for(const [i,old]of affected){
        const cur=measuredRows(trial[i],next,endings),em=old.size;
        if(!cur || old.improves && !old.improves(cur) || cur.splits.length || cur.loneReference ||
           cur.lines.length>old.lines.length+1 ||
           cur.lines.length>old.lines.length && (cur.tail<4*em ||
             cur.lines.at(-1).y+.3*em>trial[i].boxRect[3]) ||
           cur.gap>Math.max(old.gap,3.55*em)+.2*em ||
           cur.tail<Math.min(old.tail,3.5*em)-.2*em)return false;
      }
      return true;
    }
    // The original fallback rectangles were measured before wrapping.
    // Never use them for a changed paragraph with missing print anchors.
    function linked(pdf,readRects){
      let regions;
      for(const [i,old]of affected)for(const span of trial[i].styledSpans||[]){
        if(!span.linkKey)continue;
        regions??=readRects?.(pdf);
        if(!coversLinkedBox(trial[i].boxRect,regions?.get(span.linkKey),old.size*.65))return false;
      }
      return true;
    }
    // Keep operators and punctuation too, including characters that the
    // more tolerant completeness check intentionally disregards.
    const ink=layer=>layer.map(q=>q.text).join("").normalize("NFC").replace(/\s+/gu,"");
    return {trial,improved,linked,sameInk:next=>ink(items)===ink(next),count:affected.size};
  }

  // Confirm explicit breaks against the PDF text layer. Han glyphs
  // provide stable baselines even when PDF.js coalesces spaces or moves
  // the pieces of a radical. An uncertain extraction is not evidence
  // against a placement. Existing checks still verify all other glyphs.
  function printedLines(box,items,em) {
    const ends=box.leadStyle?.wrapPlan?.lines;
    if(!ends?.length || !(em>0) || !/\p{Script=Han}/u.test(box.text))return;
    const han=s=>s.replace(/[^\p{Script=Han}]/gu,"");
    const source=FulltextText.plain(box.text),expected=[],observed=[];
    let start=0,y;
    for(const end of [...ends,source.length]){
      if(!(end>start && end<=source.length))return;
      const word=han(source.slice(start,end));
      if(!word)return;
      expected.push(word);start=end;
    }
    for(const q of items){
      const value=han(q.text);
      if(!value)continue;
      if(q.tilted || !(q.height>=.79*em && q.height<=1.23*em && Number.isFinite(q.y)))return;
      if(y===undefined || q.y-y>.74*em){
        observed.push(value);
        y=q.y;
      }else if(Math.abs(q.y-y)<.25*em)observed[observed.length-1]+=value;
      else return;
    }
    if(expected.join("")!==observed.join(""))return;
    return expected.length===observed.length && expected.every((s,i)=>s===observed[i]);
  }

  function missingLayer(boxes,items,report) {
    // Ignore line breaks, ligature expansion and alternate minus signs.
    // Preserve case, repetitions, significant digits, operators and order.
    // NFKC expands a double prime into two strokes. Keep the strokes,
    // the overbar in a crystal index and both delimiters of a citation.
    const fold=s=>s.normalize("NFKC").replace(/\s/g,"").replace(/[−–]/gu,"-").replace(/[⁄∕]/gu,"/")
      .replace(/(?<!\d)\.|\.(?!\d)/gu,"").replace(/[^\p{L}\p{N}°±×%<>=≤≥≈≠≪≫≡≃∼≅⊥∥∝∞∑∫√∂∇∴∵∓÷·⋅∙•→←↔⇔⇌↑↓′″‴\u0304\u0305®©@(){}\[\]|~^#∧∨∩∪⊕⊗∏∈∉∣∠↦⇒≲≳∃∀‰+._/-]/gu,"");
    function expected(box) {
      if(!box.text || box.rawHTML || !box.boxRect)return "";
      const original=fold(FulltextText.printedPlain(box.text));
      if(!original.includes("√("))return original;
      // The bar drawn over a radicand replaces only the outer pair
      // of delimiters. Never let omitted operands pass this check.
      let ink="";
      FulltextText.composeHTML(box.text,box.leadStyle,s=>{ink+=s;return "";});
      const visible=fold(ink);
      return visible.replace(/[()]/g,"")===original.replace(/[()]/g,"") ? visible : original;
    }
    const tally=s=>{
      const counts=new Map();
      for(const c of s)counts.set(c,(counts.get(c)||0)+1);
      return counts;
    };
    const short=(counts,wanted)=>{
      for(const [c,n]of wanted)if((counts.get(c)||0)<n)return true;
      return false;
    };
    const stream=items.filter(q=>q.text?.trim()).map(q=>({...q,value:fold(q.text)}));
    const page=fold(stream.map(q=>q.text).join(""));
    const targets=boxes.map(expected);
    const counts=tally(page),needed=tally(targets.join("")),failed=[];
    const overlap=collisions(boxes,targets,stream);
    if(report && overlap.size)report.overlap=overlap;
    for(const [i,b]of boxes.entries()){
      const want=targets[i];
      if(!want)continue;
      if(overlap.has(i)){failed.push(i);continue;}
      const [l,t,r,u]=b.boxRect;
      const em=Number(b.style?.match(/font-size:\s*([\d.]+)pt/)?.[1]);
      // Three points can be nearly half a line of small CJK type. Test
      // the last full-size text run against its own em, while retaining
      // the extra margin for descenders, tilted labels and subscripts.
      const below=q=>q.y>u+3 || q.y>u && !q.tilted && q.height>=em*.8 && q.height<=em*1.22 &&
        q.y>u+em*.23 && /\p{Script=Han}{2}/u.test(q.value);
      const nearby=stream.filter(q=>q.x>=l-3 && q.x<=r+3 && q.y>=t-3 && !below(q));
      const local=fold(nearby.map(q=>q.text).join(""));
      const rotated=/transform:\s*rotate/i.test(b.style||"");
      const rtl=/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(want);
      if(!rotated && !rtl && b.leadStyle?.wrapPlan?.lines?.length){
        const correct=printedLines(b,nearby,em);
        if(report && correct!==undefined)report.lineChecks=(report.lineChecks||0)+1;
        if(correct===false){
          if(report)(report.lineDrift??=new Set()).add(i);
          failed.push(i);
          continue;
        }
      }
      if(!rotated && !rtl && /<su[bp]>/i.test(b.text)){
        const checked=checkScripts(b.text,nearby);
        if(report)report.scripts=(report.scripts||0)+checked.checked;
        if(checked.wrong){
          if(report)(report.misplaced??=new Set()).add(i);
          failed.push(i);
          continue;
        }
      }
      if(!rotated && !rtl && nearby.some(q=>q.x>=l-1 && q.y>=t && q.y<=u &&
          q.x+q.width>r+Math.max(3,.35*(q.height||0)) && q.value.length>=2 && want.includes(q.value))){
        failed.push(i);
        continue;
      }
      if(local.includes(want))continue;
      // At print resolution a final line can wrap below its rectangle.
      // In that case the whole page still contains the complete text and
      // the ordinary intersection check cannot assign the extra line to
      // its owner. Match the entire ordered paragraph, including its prefix
      // inside this box, before asking for a tighter local composition.
      if(!rotated && !rtl && want.length>=4 && /[\p{Script=Han}a-zA-Z]/u.test(want)){

        if(em>=4 && em<72){
          const band=stream.filter(q=>!q.tilted && q.x>=l-3 && q.x<=r+3 && q.y>=t-3 && q.y<=u+1.85*em);
          const tail=band.filter(q=>below(q) && q.height>=em*.80 && q.height<=em*1.22 && q.value);
          if(tail.length){
            const all=band.map(q=>q.value).join(""),start=all.indexOf(want);
            if(start>=0){
              let offset=0,inside=false,spilled=false;
              for(const q of band){
                const end=offset+q.value.length;
                if(end>start && offset<start+want.length && q.value){
                  if(q.y<=u+1 && q.height>=em*.80)inside=true;
                  if(inside && tail.includes(q))spilled=true;
                }
                offset=end;
              }
              if(spilled){
                if(report)(report.overlap??=new Set()).add(i);
                if(report)(report.spill??=new Set()).add(i);
                failed.push(i);
                continue;
              }
            }
          }
        }
      }
      // The printer may merge neighbouring runs or rotate an axis label.
      // A match elsewhere does not excuse a missing second occurrence.
      const wanted=tally(want),have=tally(local);
      const deficit=short(have,wanted);
      const lost=deficit && [...wanted.keys()].some(c=>
        (have.get(c)||0)<wanted.get(c) && (counts.get(c)||0)<needed.get(c));
      if(lost || !rotated && !local && want.length>=4 ||
         !page.includes(want) && (deficit || !rtl && !rotated && want.length>=4)){
        failed.push(i);
      }
    }
    return failed;
  }

  // A reader can replace an in-place line with a corrected copy during
  // OCR or font decoding. Its physical area is still accounted for.
  function uncovered(l,blocks) {
    if(!l.rect || l.identifier || l.tableCell || l.rotation || l.mathExtOnly || l.ocr)return false;
    const s=plain(l.text);
    if(!/\b(?:was|were|is|are|has|have|can|will|shows?|which|observed|measured|indicates?)\b/i.test(s) ||
       (s.match(/\b[a-z]{3,}\b/gi)||[]).length<6 || /https?:|@|copyright/i.test(s))return false;
    if(!(l.rect[2]-l.rect[0]>l.size*9 && l.rect[3]>l.rect[1]))return false;
    return !coveredByRows(l,blocks);
  }
  function coveredByRows(l,blocks) {
    const [x,y,r,b]=l.rect;
    return blocks.some(block=>block.lines?.some(row=>{
      if(!row.rect)return false;
      const [X,Y,R,B]=row.rect;
      return Math.min(r,R)-Math.max(x,X)>.78*(r-x) && Math.min(b,B)-Math.max(y,Y)>.65*(b-y);
    }));
  }

  // Detect a hole in a model paragraph even when the missing row was
  // assigned to a display. Never erase the row based on this check.
  function bodyGap(lines,k,owners,blocks) {
    const a=lines[k-1],l=lines[k],b=lines[k+1],em=l?.size;
    if(!a?.rect || !l?.rect || !owners.has(a) || a.paragraphEnd || a.equation ||
       !em || [a,l].some(v=>v.ocr || v.identifier || v.ruledCell || v.rotation || v.mathExtOnly) ||
       l.mathFontRatio>=.12 || !l.ai?.rect || !a.ai?.rect || a.ai.role!=="text" ||
       l.ai.role!=="text" || !(Math.min(l.ai.score,a.ai.score)>=.70) ||
       !l.ai.rect.every((x,i)=>Math.abs(x-a.ai.rect[i])<.5))return false;
    const [x,y,r,d]=l.rect,s=plain(l.text),p=plain(a.text);
    if(!(d>y && r>x && a.rect[2]-a.rect[0]>em*14) || Math.abs(x-a.rect[0])>em*.65 ||
       Math.abs(l.size-a.size)>em*.1 || y-a.rect[1]<em*.5 || y-a.rect[3]>em*.86 ||
       /[.?!:]\s*$/u.test(p) || (p.match(/\p{L}{2,}/gu)||[]).length<4 ||
       /[=→⇌↔∑√∫≤≥≠@]|https?:/u.test(s))return false;
    const last=/^\p{Ll}[\s\S]*[.!?](?:[\d,–-]+)?$/u.test(s);
    const inside=b && owners.has(b) && /\S\s+(?:in|at|of|to|for|and|with)$/u.test(s) &&
      b.rect && Math.abs(x-b.rect[0])<em*.65 && Math.abs(b.rect[1]-y)<em*1.8;
    return !!(last || inside) && !coveredByRows(l,blocks);
  }

  // Independently check a skipped line inside the same detected title.
  // It can lack a verb and be labelled as metadata, so a body-text
  // heuristic will never see it. Do not second-guess byline markers.
  function titleGap(lines,k,owners) {
    const l=lines[k],a=lines[k-1],b=lines[k+1];
    if(!l?.rect || l.rotation || l.ocr || l.tableCell || l.equation ||
        !a?.rect || !b?.rect || !owners.has(a) || !owners.has(b) ||
        (plain(l.text).match(/\p{L}{3,}/gu)||[]).length<2 ||
        /<sup>|[,;@*†‡]/u.test(l.text))return false;
    const top=a.ai||owners.get(a).ai,bot=b.ai||owners.get(b).ai;
    if(!top?.rect || !bot?.rect || top.role!=="doc_title" || bot.role!==top.role ||
       !(Math.min(top.score,bot.score)>=.55) ||
       !top.rect.every((x,i)=>Math.abs(x-bot.rect[i])<.5))return false;
    const [x,y,r,d]=l.rect,c=(y+d)/2;
    return y>a.rect[1] && y<b.rect[1] && c>top.rect[1] && c<top.rect[3] &&
      x>=top.rect[0]-l.size && r<=top.rect[2]+l.size &&
      [a,b].every(t=>Math.abs(t.size-l.size)<=.15*l.size && Math.abs(t.rect[1]-y)<2*l.size);
  }

  // Check the classification independently. A missing translation can
  // be completely invisible to a comparison limited to printed boxes.
  // Look for a section heading followed by narrative, or a sequence of
  // numbered findings. Keep doubtful material intact for human review.
  function suspectReferences(kept) {
    const rows=Array.from(kept).filter(l=>l.rect && !l.identifier && !l.tableCell)
      .sort((a,b)=>a.rect[1]-b.rect[1] || a.rect[0]-b.rect[0]);
    const narrative=s=>!/\b(?:18|19|20)\d\d\b|doi\s*:|https?:|[A-Z]\.[A-Z]\./i.test(s) &&
      /\b(?:was|were|are|is|show(?:s|ed)?|found|observed|can|exhibits?|investigated|demonstrate[ds]?)\b/i.test(s) &&
      (s.match(/\b[a-z]{3,}\b/ig)||[]).length>=5;
    for(const [i,line] of rows.entries()){
      const s=plain(line.text);
      const heading=/^(?:(?:\d+(?:\.\d+)*|[IVX]+)[.)]?\s+)?(?:conclusions?|results?(?: and discussion)?|discussion|summary(?: and outlook)?|materials and methods|experimental(?: details)?|introduction|abstract)[.:]?$/i.test(s);
      const point=/^\(\s*1\s*\)\s+(?:The|In|We|As|At|When)\b/.test(s);
      if(!heading && !point)continue;
      const neighbours=rows.slice(i+1,i+18).filter(l=>Math.abs(l.rect[0]-line.rect[0])<line.size*5 &&
        l.rect[1]-line.rect[1]<line.size*19).map(l=>plain(l.text));
      if(neighbours.filter(narrative).length>=2 && (heading ||
         neighbours.some(t=>/^\(\s*2\s*\)/.test(t))))return line;
    }
  }

  // Treat a continuous sentence as one unit even when the typesetter
  // moves it entirely to the next column. Compare script runs too, so a
  // superscript becoming an ordinary digit is not accepted silently.
  function sameRuns(expected,parts) {
    const order=values=>{
      const runs=[];
      for(const value of values){
        if(typeof value!=="string")return;
        for(const {kind,text} of FulltextText.runs(value)){
          if(runs.length && runs.at(-1)[0]===kind)runs.at(-1)[1]+=text;
          else runs.push([kind,text]);
        }
      }
      return JSON.stringify(runs);
    };
    return order([expected])===order(parts);
  }

  // One instance per document. Fragments that moved across a column or
  // page have one owner. Check the full translated group exactly once and
  // then account for each nonempty fragment on its actual printed page.
  // Separate a superscript citation from a quantity, chemical index or
  // exponent. The source must distinguish that reference from every
  // power with the same digits. Never infer a reference from size alone.
  function separateCitations(source,draft) {
    if(!source?.includes("<sup>") || !draft?.includes("<sup>") ||
        !/\p{Script=Han}/u.test(draft) || source===draft)return draft;
    const marker=/<sup>\s*(\d{1,4}[a-z]?(?:\s*[,，–—−-]\s*\d{1,4}[a-z]?){0,32})\s*<\/sup>/gu;
    const key=s=>s.replace(/\s/g,"").replace(/[–—−]/g,"-").replace(/，/g,",");
    const known=new Map(),counts=new Map(),continuation=new Set();
    for(const m of source.matchAll(marker)){
      const id=key(m[1]),p=source.slice(Math.max(0,m.index-8),m.index).trimEnd().at(-1);
      known.set(id,known.has(id) ? null : p);
      if(p==="," || p===":"){
        const end=m.index+m[0].length;
        const next=source.slice(end,end+32);
        if(p==="," ? /^\s+[a-zA-Z]/u.test(next) : /^\s+where\b/iu.test(next))continuation.add(id);
      }
    }
    if(!known.size)return draft;
    const matches=Array.from(draft.matchAll(marker));
    for(const m of matches){
      const id=key(m[1]);
      counts.set(id,(counts.get(id)||0)+1);
    }
    // A translated list can lose the last comma before "and". Use
    // consistent, bracketed references across that numerical list while
    // leaving genuine powers and normal references elsewhere alone.
    const list=matches.some(m=>known.get(key(m[1]))==="," && counts.get(key(m[1]))===1 &&
      /\d/u.test(draft[m.index-1]||"") && /[和及与或]/u.test(draft[m.index+m[0].length]||""));
    let out="",from=0;
    for(const m of matches){
      const id=key(m[1]),p=known.get(id);
      if(!p || counts.get(id)!==1)continue;
      const left=draft.slice(Math.max(0,m.index-24),m.index).trimEnd();
      const end=m.index+m[0].length,after=draft[end];
      // A translated clause can contain both the original separator
      // before the reference and another comma inserted after it. Only
      // remove one when the original continues directly into prose.
      // Keep a visible separator after numbers and raised unit powers.
      if(continuation.has(id) && after==="，" && m.index>from){
        const before=draft[m.index-1],next=draft.slice(end+1,end+12);
        if(p==="," && /[、，]/u.test(before) && /^\s*\p{Script=Han}/u.test(next)){
          const prose=/\p{Script=Han}/u.test(draft[m.index-2]||"");
          out+=draft.slice(from,m.index-1)+(prose ? m[0]+"，" : "，"+m[0]);
          from=end+1;
          continue;
        }
        if(p===":" && before==="：" && /^\s*其中/u.test(next)){
          out+=draft.slice(from,end);
          from=end+1;
          continue;
        }
      }
      if(p==="," && list && /\d(?:\s*[a-zA-Zµμ°%]{1,6})?[、，]?$/u.test(left)){
        const sep=/[、，]$/.test(left) ? left.at(-1) : "";
        if(sep && draft[m.index-1]!==sep)continue;
        if(!sep && !/[和及与或、，]/u.test(after||""))continue;
        out+=draft.slice(from,m.index-sep.length)+"<sup>["+m[1]+"]</sup>"+sep;
        from=end;
        continue;
      }
      if(!/(?:[a-zA-ZΑ-ω\dµ°℃℉%‰⁰¹²³⁴⁵⁶⁷⁸⁹]|<\/su[bp]>)$/u.test(left))continue;
      if((p==="." && after==="。") || (p==="!" && after==="！") || (p==="?" && after==="？")){
        out+=draft.slice(from,m.index)+after+m[0];
        from=end+1;
      }
    }
    return from ? out+draft.slice(from) : draft;
  }

  // A small lowered digit may sit close to the baseline in captions.
  // Use independent passages from this paper only. Skip an entire
  // enclosing script (e.g. a density index), an address or an ion.
  function* materialTerms(value) {
    if (!value || value.length>32000 || !/\d/.test(value) ||
        /https?:|www\.|10\.\d{4,9}\/|\b[\w.-]+@[\w.-]+\.[a-z]{2,}\b/iu.test(value)) return;
    const pattern=/<su[bp]>[^<>]*<\/su[bp]>|(?<![A-Za-z0-9_])(?:[A-Z][a-z]?(?:\d{1,2}|<sub>\d{1,2}<\/sub>|<sup>\d{1,2}<\/sup>)?){2,8}(?![A-Za-z0-9_⁺⁻+−]|-(?![A-Za-z])|[.]\d|<su[bp]>)/gu;
    for (const m of value.matchAll(pattern)) {
      if (m[0][0]==="<" || !/\d/.test(m[0])) continue;
      const key=m[0].replace(/<\/?su[bp]>/gu,"");
      if (FulltextText.isIndexedCompound(key)) yield {key,text:m[0],at:m.index};
    }
  }

  function documentedCompounds(groups) {
    const seen=new Map(),conflicts=new Set();
    for (const group of groups || []) {
      const source=group.text;
      if (!source?.includes("<su")) continue;
      for (const {key,text} of materialTerms(source)) {
        if (text.includes("<sup>")) { conflicts.add(key); continue; }
        if (/\d/.test(text.replace(/<sub>\d+<\/sub>/gu,""))) continue;
        const prior=seen.get(key);
        if (!prior) seen.set(key,{source,text});
        else if (prior.text!==text) conflicts.add(key);
        else if (prior.source!==source) prior.confirmed=true;
      }
    }
    const result=new Map();
    for (const [key,item] of seen)
      if (item.confirmed && !conflicts.has(key)) result.set(key,item.text);
    return result;
  }

  // A local formatting repair is permitted only for the exact same
  // case-sensitive term in the original passage and its translation.
  // Provider inputs, references and character offsets stay unchanged.
  function materialScripts(index,source,draft,parts) {
    if (!/\p{Script=Han}/u.test(draft) || !/\d/.test(source)) return draft;
    let terms=index;
    for (const part of parts || []) {
      for (const line of part.block?.lines || []) {
        const local=shallowCounts.get(line);
        if (!local) continue;
        if (terms===index) terms=new Map(index);
        for (const [key,text] of local) terms.set(key,text);
      }
    }
    if (!terms?.size) return draft;
    const hits=new Map();
    for (const {key,text} of materialTerms(source)) {
      const known=terms.get(key);
      if (!known || text===known || text.includes("<sup>")) continue;
      hits.set(key,(hits.get(key)||0)+1);
    }
    if (!hits.size) return draft;
    const changes=[];
    for (const m of materialTerms(draft)) {
      if (!hits.has(m.key) || m.text===terms.get(m.key) || m.text.includes("<sup>")) continue;
      hits.set(m.key,hits.get(m.key)-1);
      changes.push(m);
    }
    let end=0,out="";
    for (const {at,key,text} of changes) {
      if (hits.get(key)!==0) continue;
      out+=draft.slice(end,at)+terms.get(key);
      end=at+text.length;
    }
    return end ? out+draft.slice(end) : draft;
  }

  // Match the characters AND their roles in a complete source term.
  // Some replies wrap an entire name or equation in a superscript. The
  // printed text can faithfully reproduce the error and still pass a
  // plain-text comparison. Never move a script attached to a real base.
  function termScripts(source,draft,report={}) {
    if(!source || !draft?.includes("<sup>") || source===draft ||
       !/<sup>[^<>\n]{0,88}(?:[A-Z]{2}|[=≈∝≃√])/u.test(draft))return draft;
    const key=s=>compact(s).replace(/[−–]/g,"-");
    const known=new Map(),raised=new Set();
    function record(k,term) {
      if(!k)return;
      if(!known.has(k))known.set(k,{term,count:1});
      else{
        const prev=known.get(k);
        prev.count++;
        if(prev.term!==term)prev.term=null;
      }
    }
    for(const m of source.matchAll(/<sup>([^<>]{1,96})<\/sup>/gu))raised.add(key(m[1]));
    for(const part of FulltextText.formulaParts(source)){
      if(!part.math){
        for(const m of part.text.matchAll(/(?<![A-Za-z0-9])([A-Z]{2,12}[a-z]{0,2})(?![A-Za-z0-9])/gu))
          record(m[1],m[1]);
        continue;
      }
      const term=part.text.trim(),k=key(term);
      if(term.startsWith("<") || term.length>240)continue;
      record(k,term);
      // The bar printed over a quotient can be lost when copying from a
      // rendered radical. Permit one missing pair of parentheses only at
      // the end of a source radical with two simple, named operands.
      const radical=k.match(/^(\(?[A-Za-zΑ-ω]\s*[=≈∝≃]√)\(([A-Za-zΑ-ω]{1,5}\/[A-Za-zΑ-ω]{1,5})\)(\)?)$/u);
      if(radical && radical[1].startsWith("(")===!!radical[3])
        record(radical[1]+radical[2]+radical[3],term);
    }
    const region=/<sup>[^<>\r\n]{1,96}<\/sup>(?:√?<su[bp]>[^<>\r\n]{1,48}<\/su[bp]>){0,10}/gu;
    const changes=[],uses=new Map();
    for(const m of draft.matchAll(region)){
      const start=m.index,end=start+m[0].length;
      if(/[a-zA-Z0-9Α-ω√)\]>]$/u.test(draft.slice(0,start).trimEnd()) ||
         /^[a-zA-Z0-9Α-ω]/u.test(draft.slice(end)))continue;
      const k=key(m[0]);
      const formula=/[=≈∝≃]/u.test(k) && /[A-Za-zΑ-ω]/u.test(k);
      if((!formula && !/^[A-Z]{2,12}[a-z]{0,2}$/.test(k)) || raised.has(k))continue;
      const hit=known.get(k);
      if(!hit?.term){
        if(formula || hit)report.ambiguous=true;
        continue;
      }
      uses.set(hit,(uses.get(hit)||0)+1);
      changes.push({start,end,hit});
    }
    for(const {start,end,hit}of changes.reverse()){
      if(uses.get(hit)>hit.count){report.ambiguous=true;continue;}
      draft=draft.slice(0,start)+hit.term+draft.slice(end);
    }
    return draft;
  }

  // A genuine conjunction can be printed on the same low baseline as a
  // variable index. Require the corresponding pair of variables in both
  // languages. Preserve a literal index such as E_and in all other cases.
  function listScripts(source,draft) {
    if(!source?.includes("<sub>") || !/<sub>[^<>]*(?:and|or)<\/sub>/u.test(draft))return draft;
    const normalized=FulltextText.joinIndexFragments(source);
    return draft.replace(/([A-Za-zΑ-ω])<sub>([A-Za-zΑ-ω0-9∞]{1,8})\s*[,，]\s*(?:<\/sub>\s*<sub>)?(and|or)<\/sub>\s*([、，和及或]?)\s*\1<sub>([A-Za-zΑ-ω0-9∞]{1,8})<\/sub>/gu,
      (all,base,left,word,sep,right)=>{
        const a=base+"<sub>"+left+"</sub>",b=base+"<sub>"+right+"</sub>";
        if(!normalized.replace(/\s+/gu,"").includes(a+","+word+b))return all;
        return a+(word==="or"?"或":sep && sep!=="或"?sep:"和")+b;
      });
  }

  // Some PDF producers put the dash (or the end of a range) in a
  // separate raised run. Treat a run of such fragments as one reference
  // only when every join is a range boundary. Spaces between numbers,
  // baseline minus signs, exponents, and isotope labels are not joins.
  function citationRanges(text) {
    const found=new Map();
    let seq;
    const record=()=>{
      if(!seq || !seq.joined.includes("–") || seq.invalid)return;
      const fields=seq.joined.split(",");
      if(fields.length>32 || fields.some(term=>{
        const m=/^([1-9]\d{0,3})(?:–([1-9]\d{0,3}))?$/.exec(term);
        return !m || (m[2] && +m[1]>=+m[2]);
      }))return;
      // A second occurrence (even an unsplit one) makes this ambiguous.
      found.set(seq.joined,found.has(seq.joined)?null:seq);
    };
    for(const m of text.matchAll(/<sup>([\d,，–—−\s-]{1,160})<\/sup>/gu)){
      const token=m[1].replace(/\s/gu,"").replace(/[−—-]/gu,"–").replace(/，/gu,",");
      const gap=seq && m.index-seq.end<=12 ? text.slice(seq.end,m.index).trim() : null;
      if(!seq || gap===null || (gap && !/^[。！？]$/u.test(gap))){
        record();
        seq={start:m.index,joined:"",parts:[],stop:""};
      }else{
        if(!seq.joined.endsWith("–") && !token.startsWith("–"))seq.invalid=true;
        if(gap && seq.stop)seq.invalid=true;
        if(gap)seq.stop=gap;
      }
      if(!token || /\d\s+\d/u.test(m[1]) || seq.parts.length>=32)seq.invalid=true;
      if(!seq.invalid){seq.joined+=token;seq.parts.push(token);}
      seq.end=m.index+m[0].length;
    }
    record();
    return found;
  }
  function joinCitationRanges(source,draft){
    if(source===draft || !/\p{Script=Han}/u.test(draft))return draft;
    if(!/<\/sup>\s*<sup>/u.test(source) || !/<\/sup>\s*[。！？]?\s*<sup>/u.test(draft))return draft;
    const originals=citationRanges(source),punct={".":"。","!":"！","?":"？"};
    let out="",from=0;
    for(const [range,target]of citationRanges(draft)){
      const original=originals.get(range);
      if(!original || original.stop || !target || target.parts.length<2 ||
         original.parts.join("|")!==target.parts.join("|"))continue;
      const left=source.slice(Math.max(0,original.start-24),original.start).trimEnd();
      const mark=left.at(-1),end=source[original.end]||"";
      // A prose list may immediately follow an author's name or noun.
      // A bare number, a variable or a unit is not citation evidence.
      if(!/[.,;!?]/u.test(mark||"") && !(range.includes(",") && /[a-z]{4,}$/u.test(left)))continue;
      if(/[\p{L}\d<]/u.test(end))continue;
      const previous=draft.slice(Math.max(0,target.start-32),target.start).trimEnd();
      if(!target.stop && /(?:[a-zA-Zα-ωΑ-Ω\d%µμ]|<\/su[bp]>)$/u.test(previous))continue;
      if(target.stop){
        if(target.stop!==punct[mark] || /[。！？]$/u.test(previous) ||
           /^\s*[。！？]/u.test(draft.slice(target.end,target.end+8)))continue;
      }
      out+=draft.slice(from,target.start)+target.stop+"<sup>"+range+"</sup>";
      from=target.end;
    }
    return from ? out+draft.slice(from) : draft;
  }

  // Adjacent superscripts can be joined before we see the final draft.
  // Require the exact owner and an independently attested reference at
  // a sentence boundary. Never split a fraction merely because it is long.
  function scriptBoundaries(source,draft) {
    if(!source?.includes("<sup>") || !draft?.includes("<sup>"))return draft;
    const punct={".":"。","!":"！","?":"？"};
    draft=joinCitationRanges(source,draft);
    if(!/<sup>[+−-]?\d{1,4}\/\d{2,8}<\/sup>[。！？]/u.test(draft))return draft;
    const anchor=(s,i)=>{
      const text=plain(s.slice(Math.max(0,i-220),i)).normalize("NFKC").replace(/\s/gu,"");
      return text.match(/(?:\([^()]{1,44}\)|[a-zA-Zα-ωΑ-Ω0-9]{1,16})$/u)?.[0];
    };
    const powers=[],refs=new Map();
    for(const m of source.matchAll(/<sup>([+−-]?\d{1,4}(?:\/\d{1,4})?)<\/sup>/gu)){
      const v=m[1];
      if(v.includes("/"))powers.push([anchor(source,m.index),v]);
      else{
        const p=source.slice(0,m.index).trimEnd().at(-1);
        refs.set(v,refs.has(v)?null:punct[p]);
      }
    }
    return draft.replace(/<sup>([+−-]?\d{1,4}\/\d{2,8})<\/sup>([。！？])/gu,
      (all,value,p,i)=>{
        const base=anchor(draft,i);
        if(!base || powers.some(([owner,x])=>base===owner && x===value))return all;
        const hits=powers.filter(([owner,x])=>owner===base && value.startsWith(x) &&
          refs.get(value.slice(x.length))===p);
        if(hits.length!==1)return all;
        const power=hits[0][1],ref=value.slice(power.length);
        if(draft.includes("<sup>"+ref+"</sup>"))return all;
        return "<sup>"+power+"</sup>"+p+"<sup>"+ref+"</sup>";
      });
  }

  // A complete alloy designation can lose a single printed separator
  // or the minus in a balanced variable term. Require the same number
  // of whole labels, no competing spelling and one incomplete copy.
  function restoreAlloyDash(source,draft) {
    if(source.length>32000 || draft.length>32000)return draft;
    if(!/[A-Z][a-z]?[-‐‑–](?:\d|[（(]\d)/u.test(source))return draft;
    // Both substitutions preserve UTF-16 offsets. Only the original
    // source character may be inserted in the untouched translation.
    const fold=s=>s.replace(/（/gu,"(").replace(/）/gu,")");
    const a=fold(source),b=fold(draft);
    const chain=/[A-Z][a-z]?(?:[-‐‑–](?:\d{1,2}(?:\.\d{1,4})?|\(\d{1,2}[-−][xyz]\)|[xyz])[A-Z][a-z]?){2,7}/gu;
    const names=new Set(Array.from(a.matchAll(chain),m=>m[0]));
    if(!names.size || names.size>64)return draft;
    function whole(s,i,n) {
      const l=s.slice(Math.max(0,i-32),i),r=s.slice(i+n,i+n+32);
      return (!l || /[\s(,;:，；：、\p{Script=Han}]$/u.test(l)) &&
        (!r || /^(?:[\s,;:)），；：。、\p{Script=Han}]|\.(?!\d))/u.test(r)) &&
        !/[+\-‐‑–−×=<>±/]\s*$/u.test(l) && !/^\s*[+\-‐‑–−×=<>±/]/u.test(r);
    }
    const stripped=s=>s.replace(/<\/?su[bp]>|[\s+‐‑–−-]/gu,"");
    const left=stripped(a),right=stripped(b),count=(s,v)=>s.split(v).length-1;
    let edit;
    for(const name of names){
      const atoms=name.match(/[A-Z][a-z]?/gu),vars=Array.from(name.matchAll(/[-‐‑–−]([xyz])(?=\)|[A-Z])/gu),m=>m[1]);
      const amounts=Array.from(name.matchAll(/\d+(?:\.\d+)?/gu),m=>Number(m[0]));
      if(atoms.includes("X") || vars.length){
        if(vars.length!==2 || vars[0]!==vars[1] || !name.endsWith(vars[0]+"X") ||
            !/\(\d{1,2}[-−][xyz]\)/u.test(name))continue;
        atoms.pop();
      }
      if(!atoms.every(FulltextText.isElementSymbol) || new Set(atoms).size!==atoms.length ||
         amounts.length<2 || amounts.some(n=>n<=0) || amounts.reduce((sum,n)=>sum+n,0)>=100)continue;
      const id=stripped(name),n=count(a,name);
      if(count(left,id)!==n || count(right,id)!==n || count(b,name)!==n-1)continue;
      if(!a.split(/[。！？;；]|\.\s+(?=[A-Z])/u).some(s=>s.includes(name) &&
          whole(s,s.indexOf(name),name.length) && /\b(?:alloys?|materials?|samples?|specimens?|powders?|metals?)\b/iu.test(s)))continue;
      for(const m of name.matchAll(/[-‐‑–−]/gu)){
        const short=name.slice(0,m.index)+name.slice(m.index+1),i=b.indexOf(short);
        if(i<0 || i!==b.lastIndexOf(short) || !whole(b,i,short.length))continue;
        const sentence=b.split(/[。！？;；]/u).find(s=>s.includes(short));
        if(!sentence || sentence.includes(name) || !/(?:合金|材料|样品|试样|粉末|金属)/u.test(sentence))continue;
        if(edit)return draft;
        edit={at:i+m.index,value:m[0]};
      }
    }
    return edit ? draft.slice(0,edit.at)+edit.value+draft.slice(edit.at) : draft;
  }

  // Require one ordered list of at least three fully specified orbitals,
  // the same element/shell pairs, and the printed separator on all peers.
  function restoreOrbitalDash(source,draft) {
    if(!/\borbitals?\b/u.test(source) || !draft.includes("轨道"))return draft;
    const entry="[A-Z][a-z]?[-‐‑–]?[1-7][spdf]";
    const list=new RegExp(String.raw`(?<![A-Za-z\d+/>-])(${entry}(?:(?:,\s*(?:and\s+)?|\s+and\s+|[、，和及与])${entry}){2,7})\s*(?:orbitals?\b|轨道)`,"gu");
    function items(s,translated){
      const hits=Array.from(s.matchAll(list));
      if(hits.length!==1 || hits[0][0].endsWith("轨道")!==translated ||
        /[1-7][spdf]\s*[,，、和及与]\s*(?:and\s+)?$/u.test(s.slice(Math.max(0,hits[0].index-18),hits[0].index)))return [];
      return Array.from(hits[0][1].matchAll(/([A-Z][a-z]?)([-‐‑–]?)([1-7][spdf])/gu),
        m=>({symbol:m[1],dash:m[2],orb:m[3],at:hits[0].index+m.index+m[1].length}));
    }
    const a=items(source,false),b=items(draft,true);
    if(!a.length || a.length!==b.length || new Set(a.map(t=>t.symbol)).size!==a.length)return draft;
    let gap;
    for(const [i,t] of a.entries()){
      if(!FulltextText.isElementSymbol(t.symbol) || +t.orb[0]<="spdf".indexOf(t.orb[1]) ||
         t.symbol!==b[i].symbol || t.orb!==b[i].orb || !t.dash || t.dash!==a[0].dash)return draft;
      if(t.dash===b[i].dash)continue;
      if(gap || b[i].dash)return draft;
      gap=b[i];
    }
    if(!gap || [source,draft].some(s=>s.replace(/<\/?su[bp]>|[\s‐‑–−-]/gu,"").split(gap.symbol+gap.orb).length!==2))return draft;
    return draft.slice(0,gap.at)+a[0].dash+draft.slice(gap.at);
  }

  // A new source may contain a real inequality where an earlier extractor
  // saw a space. A fluent translation of the wrong threshold is still wrong.
  // Match by complete quantity, including the unit, never by ordinal number.
  // These checks run before editorial review. Do not change an explicit
  // comparison, a paraphrase, a competing reading or a human edit.
  function restoreRelations(source,draft) {
    if(!source || !/\p{Script=Han}/u.test(draft))return draft;
    const alloy=restoreAlloyDash(source,draft),orbital=restoreOrbitalDash(source,draft);
    if(alloy===draft)draft=orbital;
    else if(orbital===draft)draft=alloy;
    if(!/(?<!<\/?su[bp])[<>≤≥∼+]\s*\d/u.test(source))return draft;
    const edits=[];
    const clean=s=>s.replace(/\s/gu,"").replace(/µ/g,"μ").replace(/％/g,"%").replace(/—/g,"–");
    function index(list,key) {
      const map=new Map();
      for(const m of list){
        const k=key(m);
        map.set(k,map.has(k)?null:m);
      }
      return map;
    }
    function pair(pattern,key,apply) {
      const left=index(pattern(source),key),right=index(pattern(draft),key);
      for(const [id,m] of left){
        const hit=right.get(id);
        if(m && hit)apply(m,hit);
      }
    }
    function insert(at,value,skip=0) {
      edits.push({at,value,skip});
    }
    const operator=/(?<![^\s(,;:])([<>≤≥∼])\s*$/u;
    const extensions=/^(?:[±∓–—−/∕·⋅×⁄∼~～]|-\s*\d|\+\s*\/\s*[-−]|[（(]\s*±|(?:to|through|per)\b|[至到]\s*[−-]?\d)/iu;
    // Keep the product m s⁻¹ distinct from the inverse millisecond ms⁻¹.
    const measureKey=m=>clean(m[0].replace(/(?<=[A-Za-zµμΩ])\s+(?=[A-Za-zµμΩ])/gu,"·"));
    if(/(?<!<\/?su[bp])[<>≤≥∼]\s*\d/u.test(source)){
      pair(FulltextText.measurementTerms,measureKey,(a,b)=>{
        const left=source.slice(Math.max(0,a.index-80),a.index);
        const bound=left.match(operator);
        if(!bound)return;
        const prior=left.slice(0,bound.index).replace(/<\/su[bp]>\s*$/u,"#").trimEnd();
        // A preceding bound like "(<100 ppm)" is not the start of
        // an HTML tag and must not hide a later independent quantity.
        if(/[\d<>≤≥∼±×.+−-]$/u.test(prior) || /<[A-Za-z][\w:.-]*(?:\s[^<>]*)?$/u.test(prior) ||
            /\b(?:not|never|nor|neither|without|except|no)\b[^.,;:]{0,56}$/iu.test(prior) ||
            /\d\s*[a-zA-Z°μµ%Ω]{1,8}$/u.test(prior))return;
        const next=source.slice(a.index+a[0].length,a.index+a[0].length+22).trimStart();
        if(extensions.test(next))return;
        const context=draft.slice(Math.max(0,b.index-40),b.index),before=context.trimEnd();
        const beforePosition=b.index-(context.length-before.length);
        const right=draft.slice(b.index+b[0].length,b.index+b[0].length+20).trimStart();
        const element=/^[A-Z][a-z]?(?![a-zA-Z0-9])/u,tag=element.exec(next);
        if(extensions.test(right) || (tag && /^[A-Z]/u.test(right) && tag[0]!==element.exec(right)?.[0]))return;
        if(bound[1]==="∼" && /约为?[∼~≈]$/u.test(before)) {
          insert(beforePosition-1,"",1);
          return;
        }
        if(/^(?:(?:[（(]含[)）]\s*|或)?以[上下内外]|或更[大小高低长短多少]|左右|上下|附近|之内|不等|[<>≤≥≈∼~～])/u.test(right))return;
        const clause=before.split(/[；;，,。!?！？]/u).at(-1).replace(/[\s（(：:]+$/u,"");
        if(/[不未无非没否]/u.test(clause) || /(?:大[于约]|小于|至少|至多|高[达于]|低于|多于|少于|超[出过]|接近|将近|约|最多|最少|等于|范围|[上下]限|极限|最[大小高低]值?|设[置定]?|定|作|视|选[择取]?|记|近似|大概|保持|恒|仅|恰|变)(?:仅|均|大致)?[为是至]?$/u.test(clause))return;
        if(before && !/(?:[（(，,：:、；;]|为|延伸|具有|至|和|或|<\/su[bp]>)$/u.test(before))return;
        if(/(?:\d\s*(?:[a-zA-Z°µμ%Ω]{1,8}\s*)?至|\d\s*(?:和|或|、))$/u.test(before) ||
            /(?:约|超过|低于|至少|不足|高于|[∼~≈≤≥])[^；;。，,]{0,22}(?:和|或|、)$/u.test(before))return;
        const op=bound[1],ends=before.endsWith("为");
        if(ends)insert(beforePosition-1,({"∼":"约为","<":"小于",">":"超过","≤":"不超过","≥":"不低于"})[op],1);
        else if(op===">" && /(?:延伸|具有)$/u.test(before))insert(b.index,"超过");
        else if(op==="∼" && /(?:和|或|、)$/u.test(before))insert(b.index,"约");
        else insert(b.index,op);
      });
    }
    if(source.includes("+")){
      // An additive alloy label may lose only its literal plus. A verbal
      // "contains" has already separated the amount and is left alone.
      const addition=/(?<![A-Za-z])((?:[A-Z][a-z]?){2,6})(\s*\+\s*|\s+)(\d+(?:\.\d+)?\s*%?\s+[A-Z][a-z]?(?:,\s*[A-Z][a-z]?)?)(?![A-Za-z0-9])/gu;
      const labels=s=>s.matchAll(addition);
      const signed=new Map(),key=m=>m[1]+":"+clean(m[3]);
      for(const m of labels(source)){
        const id=key(m);
        const {count=0,same=true}=signed.get(id)||{};
        signed.set(id,{count:count+1,same:same && m[2].includes("+")});
      }
      const terms=Array.from(labels(draft)),counts=new Map();
      for(const m of terms)counts.set(key(m),(counts.get(key(m))||0)+1);
      for(const m of terms){
        const id=key(m),record=signed.get(id);
        if(m[2].includes("+") || !record?.same || record.count!==counts.get(id))continue;
        const elements=(m[1]+" "+m[3]).match(/[A-Z][a-z]?/g);
        if(elements.every(FulltextText.isElementSymbol))insert(m.index+m[1].length," + ",m[2].length);
      }
    }
    let pos=draft.length;
    for(const {at,value,skip} of edits.sort((a,b)=>b.at-a.at)){
      if(at+skip>pos || at===pos)continue;
      draft=draft.slice(0,at)+value+draft.slice(at+skip);
      pos=at;
    }
    return draft;
  }

  // Providers sometimes extend the preceding composition qualifier to
  // the last bare percentage in a list. Preserve the printed notation
  // without making a chemical inference or changing a single digit.
  // Require the complete ordered list, including each element, orbital
  // and decimal string. Two different explicit units are never converted.
  function compositionUnits(source,draft) {
    if(!source?.includes("%") || !/[%％]/u.test(draft) || !/\p{Script=Han}/u.test(draft))return draft;
    const entry=/(?<![A-Za-z0-9])([A-Z][a-z]?)(\s*[1-9][spdf])?\s*[:：=]\s*(\d{1,3}(?:\.\d+)?)(\s*(?:(at|wt|vol|mol)\.?\s*)?[%％])/gu;
    function items(text) {
      const list=[];
      for(const m of text.matchAll(entry)){
        if(!FulltextText.isElementSymbol(m[1]) || Number(m[3])>100)return [];
        const key=m[1]+(m[2]||"").trim();
        list.push({key,value:m[3],unit:m[5],raw:m[4],end:m.index+m[0].length});
      }
      return list;
    }
    const left=items(source);
    if(left.length<3 || new Set(left.map(a=>a.key)).size!==left.length)return draft;
    const right=items(draft);
    if(left.length!==right.length)return draft;
    let diff=-1;
    for(let i=0;i<left.length;i++){
      const a=left[i],b=right[i];
      if(a.key!==b.key || a.value!==b.value)return draft;
      if(a.unit===b.unit)continue;
      if(diff>=0 || a.unit && b.unit)return draft;
      diff=i;
    }
    if(diff===-1)return draft;
    const a=left[diff],b=right[diff],unit=a.unit||b.unit;
    if(!left.every((v,i)=>i===diff || v.unit===unit))return draft;
    return draft.slice(0,b.end-b.raw.length)+a.raw+draft.slice(b.end);
  }
  // A printer can faithfully reproduce a damaged translation. Compare
  // scientific symbols *before* layout as well. Work on the whole joined
  // passage, never its two column fragments, and keep multiplicities.
  // This is a review signal only. No additional translation request and
  // no invented operator when a service drops one.
  const unresolved=/[\p{Co}\uFFFD\uFFFC\x00-\x08\x0b\x0c\x0e-\x1f]/u;
  function notationTokens(value) {
    // Flattening ε<sub>p</sub><sup>′′</sup> first would count a bare
    // epsilon. Read the marks on either side of the lower index before
    // removing tags. The separate component audit still checks the index.
    const ordered=value.includes("</sub>") ? value.replace(
      /([α-ωΑ-Ωϵɛµ])([′″‴ʹʺ'’"”]{0,3})(<sub>[^<>]{1,18}<\/sub>)(?:\s*<sup>\s*([′″‴ʹʺ'’"”]{1,3})\s*<\/sup>|([′″‴ʹʺ]{1,3}))/gu,
      (_,g,left,index,upper,mark)=>g+left+(upper||mark)+index) : value;
    const s=plain(ordered).normalize("NFKC").replace(/[ɛϵ]/gu,"ε")
      .replace(/[\p{Script=Greek}]{3,}/gu," ").replace(/\s{0,4}→\s{0,4}/gu,"→")
      .replace(/([α-ωΑ-Ω])\s{1,3}(?=[′ʹʺ])/gu,"$1")
      .replace(/([α-ωΑ-Ω])([′ʹ'’ʺ"”]{1,3})/gu,(_,g,m)=>g+m.replace(/[ʺ"”]/gu,"′′").replace(/[ʹ'’]/gu,"′"));
    // Two equal digits can carry different signs. A count of the marks
    // alone does not detect a bar moved to the other copy of the digit.
    const groups=FulltextText.barredIndices(s);
    const matches=s.replace(/(\d)\u0304/gu,"$1\u0305")
      .matchAll(/[α-ωΑ-Ω]→[α-ωΑ-Ω]|\d\u0305|[α-ωΑ-Ω]′{0,3}(?:_(?:max|min|avg|rms))?|[∥⇔⇌↔≪≫∂∑√∇∝∞∫∓]/gu);
    let i=0;
    return Array.from(matches,m=>{
      while(i<groups.length && groups[i].end<=m.index)i++;
      return groups[i]?.start<=m.index ? groups[i].key : m[0];
    });
  }
  function notationCheck(group,draft,stats) {
    if(!group.text || !group.parts?.length)return;
    const lost=unresolved.exec(group.text) || unresolved.exec(draft);
    let suspect=lost?.[0];
    if(!suspect){
      const want=notationTokens(group.text);
      if(!want.length)return;
      stats.notation=(stats.notation||0)+want.length;
      const have=new Map();
      const evidence=globalThis.FulltextScholarly?.notationEvidence?.(group.text,draft) ?? draft;
      for(const k of notationTokens(evidence))have.set(k,(have.get(k)||0)+1);
      for(const k of want){
        if(!have.get(k)){suspect=k;break;}
        have.set(k,have.get(k)-1);
      }
      if(!suspect)return;
    }
    const label=lost?"U+"+suspect.codePointAt(0).toString(16).toUpperCase().padStart(4,"0"):suspect;
    let part=group.parts[0],line;
    for(const p of group.parts){
      const target=p.block?.lines?.find(l=>lost?unresolved.test(l.text):notationTokens(l.text).includes(suspect));
      if(target){part=p;line=target;break;}
    }
    line??=part.block;
    return {part,key:lost?"glyph":"notation",line:{rect:line?.rect,text:label+" · "+(line?.text || group.text)}};
  }
  // A text-layer round trip cannot see an old fraction line, overbar or
  // underscore left on the background. Look for isolated horizontal ink
  // independently of the PDF path decoder. This is a read-only check:
  // an ambiguous stroke must never erase a table edge or change a formula.
  function residualRules(line,ctx,scale) {
    const em=line.size,glyphs=line.glyphBoxes;
    if(!line.rect || !glyphs?.length || !(em>0 && scale>0) || line.ocr || line.diagonal ||
        line.rotation || line.identifier || line.tableCell || line.equation ||
        !/[a-z]{3}/iu.test(plain(line.text)) ||
        !(line.ruleRects?.length || line.accentRects?.length || line.inlineStack ||
          /<su[bp]>|[α-ωΑ-Ω√′″±\u0304\u0305/]|[a-z]\d[a-z]|\b(?:space[\s-]*group|crystal\w*|lattice|planes?|Miller|indices|diffraction)\b/iu.test(line.text)))
      return;
    const [x,t,r,b]=line.rect;
    if(!(r-x>=3*em && b>t && b-t<=3*em))return;
    const left=Math.max(0,Math.floor((x-.2*em)*scale));
    const top=Math.max(0,Math.floor((t-.42*em)*scale));
    const w=Math.min(ctx.canvas.width,Math.ceil((r+.2*em)*scale))-left;
    const h=Math.min(ctx.canvas.height,Math.ceil((b+.23*em)*scale))-top;
    if(!(w>4 && h>4 && w*h<=300000))return;
    const data=ctx.getImageData(left,top,w,h).data;
    // Below two printed points, isolated dots and glyph serifs dominate.
    const min=Math.max(4,Math.ceil(1.82*scale),Math.round(.16*em*scale)),max=Math.ceil(6*em*scale);
    const maxH=Math.ceil(1.25*scale);
    const hits=[];
    // Evaluate actual glyph boxes, not the Unicode claimed by the font.
    function aligned(l,y,u){
      const width=u-l,mid=(l+u)/2,tol=.13*em;
      let above=false,below=false,before=false,after=false;
      for(const [,a,T,A,B] of glyphs){
        if(A<l-em || a>u+em || !(B>T && A>a))continue;
        const cx=(a+A)/2,cy=(T+B)/2;
        if(cx>=l && cx<=u && B-T<.98*em){
          if(cy<y-.12*em && cy>y-.9*em)above=true;
          if(cy>y+.12*em && cy<y+.9*em)below=true;
        }
        if(width<1.25*em && Math.abs(cx-mid)<tol && Math.abs(A-a-width)<tol*1.8 &&
          (Math.abs(y-T)<.27*em || B-T<.84*em && Math.abs(y-B)<.16*em))return true;
        if(width<=.64*em && B-T<.85*em && Math.abs(y-B)<.32*em){
          if(Math.abs(A-l)<.21*em)before=true;
          if(Math.abs(a-u)<tol)after=true;
        }
      }
      return above && below || before && after;
    }
    const dark=i=>data[i+3]>180 && data[i]+data[i+1]+data[i+2]<618;
    for(let row=2;row<h-2;row++){
      const start=row*w;
      for(let k=start+1;k<start+w-1;k++){
        if(!dark(k*4))continue;
        const from=k;
        while(k<start+w && dark(k*4))k++;
        const n=k-from;
        if(n<min || n>max || from<=start+1 || k>=start+w-1)continue;
        const l=(left+from-start)/scale,u=(left+k-start)/scale,y=(top+row+.5)/scale;
        if(l<x-.08*em || u>r+.08*em || !aligned(l,y,u))continue;
        // Reject connected strokes and dense decorative patterns.
        const active=j=>{
          let count=0;
          for(let p=from+j*w;p<k+j*w;p++)if(dark(p*4))count++;
          return count>n*.18;
        };
        let dy=1;
        if(active(-1) || active(-2))continue;
        while(row+dy<h && dy<=maxH && active(dy))dy++;
        if(dy>maxH || row+dy+1>=h || active(dy+1))continue;
        hits.push([l,(top+row)/scale,u,(top+row+dy)/scale]);
        if(hits.length===4)return hits;
      }
    }
    return hits;
  }

  // Two reports of an extremum at the same experimental condition can
  // differ by a printed minus. Report the two locations without deciding
  // which value was intended. Symmetric sweeps and changes by an amount
  // are not repeated reports of a measured extremum.
  function signConflicts(groups,english) {
    const records=new Map(),notes=[];
    function signBefore(left){
      const s=left.trimEnd();
      if(/[+±–—≈<>≤≥]$/u.test(s))return null;
      if(/[−-]$/u.test(s))return /(?:^|[ (,:])[−-]$/u.test(s)?"−":null;
      return !left || /[ (,:]$/u.test(left)?"":null;
    }
    for(const group of groups||[]){
      if(!group?.parts?.length || group.text?.length>24000 || !/\d\.\d\d/u.test(group.text) ||
          !/\b(?:minimum|maximum|peak|optimum)\b/iu.test(group.text))continue;
      const text=plain(group.text).normalize("NFKC");
      const terms=Array.from(FulltextText.measurementTerms(text));
      if(terms.length<2 || terms.length>120)continue;
      for(const m of terms){
        const value=m[0].match(/^(\d{1,5}\.\d{2,6})\s*([A-Za-zμΩ]{1,7})$/u);
        if(!value || Number(value[1])===0)continue;
        const left=text.slice(Math.max(0,m.index-156),m.index);
        const name=Array.from(left.matchAll(/\b(minimum|maximum|peak|optimum)\s+(?:value\s+of\s+)?(?:the\s+)?([a-z-]{3,22}\s+[a-z-]{3,22})\b/giu)).at(-1);
        if(!name || /[!?;]|\.\s+[A-Z]|\b(?:absolute|magnitude|swing|difference|rang(?:e[sd]?|ing)|by)\b/iu.test(left.slice(name.index)))continue;
        const sign=signBefore(left);
        if(sign===null)continue;
        const around=text.slice(m.index+m[0].length,m.index+m[0].length+24);
        if(/^\s*(?:[±–—−-]|to\s+[−-]?\d)/u.test(around))continue;
        const key=name[2].toLowerCase().replace(/\s+/gu," ")+" "+value[1]+" "+value[2];
        const support=new Map();
        for(const n of terms){
          if(n===m || Math.abs(n.index-m.index)>94 ||
              /[!?;]|\.\s+[A-Z]/u.test(text.slice(Math.min(n.index,m.index),Math.max(n.index,m.index))))continue;
          const condition=n[0].match(/^(\d+(?:\.\d+)?)\s*([a-zA-ZμΩ°]{1,6})$/u);
          const prefix=signBefore(text.slice(Math.max(0,n.index-32),n.index));
          if(condition && condition[2]!==value[2])support.set(condition[2],
            support.has(condition[2]) || prefix===null ? null : prefix+condition[1]);
        }
        if(!support.size)continue;
        // Require the signed and unit-bearing expression on one actual
        // source line, not just the same digits somewhere in this group.
        const literal=value[1]+value[2];
        const matches=line=>{
          const s=plain(line.text).normalize("NFKC").replace(/-/gu,"−");
          for(const n of FulltextText.measurementTerms(s)){
            if(signBefore(s.slice(0,n.index))===sign && n[0].replace(/\s/gu,"")===literal)return true;
          }
          return false;
        };
        const anchors=group.parts.flatMap(part=>(part.block?.lines||[]).filter(l=>
          !l.tableCell && !l.equation && matches(l)).map(line=>({part,line})));
        if(anchors.length!==1)continue;
        const record={group,sign,support,kind:name[1].toLowerCase(),value:sign+value[1]+" "+value[2],...anchors[0]};
        const items=records.get(key)||[];
        if(items.length<3)items.push(record);
        records.set(key,items);
      }
    }
    for(const items of records.values()){
      if(items.length!==2)continue;
      const [a,b]=items;
      // A shared thickness cannot outweigh a different test frequency.
      const units=[...a.support.keys()].filter(unit=>b.support.has(unit));
      if(a.group===b.group || a.sign===b.sign || !units.length ||
          units.some(u=>!a.support.get(u) || a.support.get(u)!==b.support.get(u)) ||
          (a.kind!==b.kind && ![a.kind,b.kind].includes("peak")))continue;
      const label=x=>(english?"p. "+(x.part.number+1):"第 "+(x.part.number+1)+" 页")+" "+x.value;
      notes.push({part:b.part,line:{rect:b.line.rect,text:label(a)+" / "+label(b)}});
    }
    return notes;
  }

  // Report a single extra decimal digit only when two independent source
  // lines agree on a complete composition. Never normalize the author's data.
  function compositionConflicts(groups,english) {
    const forms=new Map(),notes=[];
    const pattern=/(?<![\w>.+−–-])(?:[A-Z][a-z]?<sub>\d{1,2}(?:\.\d{1,4})?<\/sub>){4,10}(?![\w<+−–-]|\.\d)/gu;
    for(const group of groups||[]){
      if(!group?.text?.includes("<sub>") || !/\d\.\d/.test(group.text))continue;
      for(const part of group.parts||[])for(const line of part.block?.lines||[]){
        if(line.ocr || line.rotation || line.tableCell || line.equation || !line.rect ||
           !line.text?.includes("<sub>") || line.text.length>2400)continue;
        for(const m of line.text.matchAll(pattern)){
          const formula=m[0];
          if(!group.text.includes(formula))continue;
          let item=forms.get(formula);
          if(!item){
            const pairs=Array.from(formula.matchAll(/([A-Z][a-z]?)<sub>([\d.]+)<\/sub>/gu),x=>[x[1],x[2]]);
            if(new Set(pairs.map(x=>x[0])).size!==pairs.length ||
               pairs.some(([el,n])=>!FulltextText.isElementSymbol(el) || Number(n)<=0 || /^0\d/.test(n)) ||
               pairs.filter(([,n])=>!Number.isInteger(Number(n))).length<2)continue;
            item={pairs,part,line,count:0,repeated:false};
            forms.set(formula,item);
          }
          item.count++;
          if(part.block!==item.part.block && (part.number!==item.part.number ||
             line.rect[0]!==item.line.rect[0] || line.rect[1]!==item.line.rect[1]))item.repeated=true;
        }
      }
    }
    for(const item of forms.values()){
      if(item.count!==1)continue;
      const found=[];
      for(const [element,value] of item.pairs){
        if(!/\.\d{1,3}[1-9]$/.test(value))continue;
        const shorter=value.slice(0,-1);
        const key=item.pairs.map(([e,n])=>e+"<sub>"+(e===element?shorter:n)+"</sub>").join("");
        const match=forms.get(key);
        if(!match?.repeated || Math.abs(match.pairs.reduce((s,[,n])=>s+Number(n),0)-100)>1e-7)continue;
        const label=(x,v)=>(english?"p. "+(x.part.number+1):"第 "+(x.part.number+1)+" 页")+" "+element+" "+v;
        found.push(label(match,shorter)+" / "+label(item,value));
      }
      if(found.length===1)notes.push({part:item.part,line:{rect:item.line.rect,text:found[0]}});
    }
    return notes;
  }

  // If a producer placed a short hyphen after an equals sign exactly
  // at the margin, the normal reader may discard it as word division.
  // There is no license to invent a unary minus or correct a subscript.
  // Record the two original fragments when a symbol continues below.
  function reviewBrokenEquation(block) {
    const rows=block.lines || [];
    for(let i=1;i<rows.length;i++){
      const a=rows[i-1],b=rows[i];
      if(!a.dehyphenate || !a.rect || !b.rect || a.equation || b.equation ||
         a.tableCell || b.tableCell || a.ocr || b.ocr || a.rotation || b.rotation ||
         !/=\s+[-‐]$/u.test(a.text) || !/^[α-ωΑ-ΩA-Za-z](?:<su[bp]>|[′″])/u.test(b.text))continue;
      const left=a.text.match(/[α-ωΑ-ΩA-Za-z]{1,3}(?:<sub>[^<>]{1,12}<\/sub>)?\s*=\s+[-‐]$/u)?.[0];
      if(!left || !(a.size>0) || Math.abs(a.size-b.size)>a.size*.15 || b.rect[1]<a.rect[3]-a.size*.25 ||
         b.rect[1]-a.rect[3]>a.size || block.rect && block.rect[2]-a.rect[2]>a.size*1.25)continue;
      return {rect:a.rect,text:left+" ↵ "+b.text};
    }
  }

  function begin(pages,flow,quality,editor,lang) {
    const stats=quality.verification={pages:0,groups:0,blocks:0,recovered:0,headings:0,repairs:0,flags:0};
    const seen=new Set(), chinese=/^zh\b/i.test(lang || "");
    const compounds=chinese ? documentedCompounds(flow.groups) : null;
    const english=!!globalThis.FulltextLocale?.en;
    function flag(number,block,line,key,resolved=false) {
      const p=number+1,anchor=line?.rect;
      const id=[p,block,key,anchor?.[0],anchor?.[1]].join("/");
      if(seen.has(id))return;
      seen.add(id);
      if(!resolved)stats.flags++;
      if(!editor?.layout){
        if(!resolved)(quality.layoutReview??=[]).push(p);
        return;
      }
      const text=plain(line?.text).slice(0,94);
      const pos=anchor && anchor.every(Number.isFinite) ?
        (english?"From top ":"距页顶 ")+Math.round(anchor[1])+" pt, "+(english?"from left ":"距左侧 ")+Math.round(anchor[0])+" pt":"";
      editor.layout(p,block+1,key,[pos,text].filter(Boolean).join(" · "),resolved);
    }
    for(const {part,line} of signConflicts(flow.groups,english))flag(part.number,part.index,line,"sourceSign");
    for(const {part,line} of compositionConflicts(flow.groups,english))flag(part.number,part.index,line,"sourceComposition");
    for(const group of flow.groups||[])for(const part of group.parts||[]){
      const line=part.block && reviewBrokenEquation(part.block);
      if(line)flag(part.number,part.index,line,"sourceDash");
    }
    for(const [i,page]of pages.entries()){
      const layout=page.layout;
      if(!layout?.lines?.length)continue;
      const used=new Map();
      for(const block of layout.blocks)for(const line of block.lines||[])used.set(line,block);
      const references=layout.refLines||[];
      const risk=suspectReferences(references);
      if(risk)flag(i,layout.lines.indexOf(risk),risk,"references");
      const excluded=new Set([...references,...(layout.displayLines||[])]);
      for(const band of layout.displayBands||[])for(const l of band.lines||[])excluded.add(l);
      for(const [k,l]of layout.lines.entries()){
        if(l.recovered && used.has(l))stats.recovered++;
        if(used.has(l) || excluded.has(l))continue;
        const a=k ? layout.lines[k-1] : undefined;
        if(titleGap(layout.lines,k,used))flag(i,k,l,"title");
        else if(used.has(a) && (candidate(a,l) || bodyGap(layout.lines,k,used,layout.blocks)))flag(i,k,l,"orphan");
        else if(uncovered(l,layout.blocks))flag(i,k,l,"uncovered");
      }
    }
    function prepare(number,drafts) {
      const groups=flow.owned[number];
      if(!chinese || !Array.isArray(drafts) || drafts.length!==groups?.length)return drafts;
      return drafts.map((draft,index)=>{
        if(typeof draft!=="string" || !draft.trim())return draft;
        const group=groups[index],line=group.parts.at(-1)?.block?.lines?.at(-1);
        const precise=restoreRelations(group.text,draft);
        const value=completeCitation(group,complete(group.text,precise,line));
        if(value!==draft)stats.repairs++;
        return value;
      });
    }
    function translate(number,drafts){
      const groups=flow.owned[number];
      if(!Array.isArray(drafts) || drafts.length!==groups?.length)return drafts;
      return drafts.map((draft,index)=>{
        if(typeof draft!=="string" || !draft.trim())return draft;
        const group=groups[index];
        stats.groups++;
        if(chinese){
          const report={};
          const restored=termScripts(group.text,listScripts(group.text,draft),report);
          const bounded=scriptBoundaries(group.text,restored);
          const scripts=materialScripts(compounds,group.text,bounded,group.parts);
          if(report.ambiguous || scripts!==draft){
            const p=group.parts[0];
            if(p)flag(p.number,p.index,p.block,"ownership",!report.ambiguous);
            if(scripts!==draft){
              stats.scriptRepairs=(stats.scriptRepairs||0)+1;
              stats.repairs++;
              draft=scripts;
            }
          }
          const units=compositionUnits(group.text,draft);
          if(units!==draft){stats.repairs++;draft=units;}
          const separated=separateCitations(group.text,draft);
          if(separated!==draft)stats.citationGroups=(stats.citationGroups||0)+1;
          draft=separated;
        }
        const issue=notationCheck(group,draft,stats);
        if(issue)flag(issue.part.number,issue.part.index,issue.line,issue.key);
        for(const part of group.parts){
          for(const line of part.block?.lines||[]){
            if(!line.recovered)continue;
            if(!preserved(line,draft))flag(part.number,part.index,line,"value");
            else flag(part.number,part.index,line,"joined",true);
          }
        }
        return draft;
      });
    }
    function distribution(group,result,parts,split,fits) {
      if(group.parts.length<2 || result===group.text)return parts;
      const last=group.parts.at(-1);
      if(last.block?.citationTail && typeof FulltextIntegrity!=="undefined" &&
          FulltextIntegrity.missingReferences(group.text,result)){
        const tail=last.block.text;
        flag(last.number,last.index,last.block,"seam");
        // If the citation was not carried into the translated paragraph,
        // retain the physical line. Do not double a correctly printed tail.
        const norm=s=>compact(s).replace(/[–—−]/g,"-").replace(/[。.]$/,"");
        if(!norm(result).endsWith(norm(tail)) && sameRuns(result,parts))
          return [...parts.slice(0,-1),tail];
      }
      stats.joined=(stats.joined||0)+1;
      const intact=p=>Array.isArray(p) && p.length===group.parts.length && sameRuns(result,p);
      if(intact(parts))return parts;
      // Retry the plain splitter without layout heuristics. If its text
      // also differs, place the intact translation in one fragment that
      // fits. Keep source ink and flag the seam when neither is safe.
      const retry=split();
      if(intact(retry)){stats.repairs++;return retry;}
      const k=group.parts.findIndex(p=>p.block && fits?.(p.block,result));
      if(k!==-1){
        stats.repairs++;
        return group.parts.map((_,i)=>i===k?result:"");
      }
      for(const p of group.parts)flag(p.number,p.index,p.block,"seam");
      return group.parts.map(p=>p.text);
    }
    function background(number,removed,ctx,scale) {
      const lines=new Set();
      let scanned=0;
      try{
        for(const [i,block] of removed.entries()){
          if(block.isEquationBlock || block.imprint)continue;
          for(const line of block.lines||[]){
            if(lines.has(line))continue;
            lines.add(line);
            const ink=residualRules(line,ctx,scale);
            if(!ink)continue;
            scanned++;
            if(ink.length)flag(number,i,{rect:ink[0],text:line.text},"residual");
          }
        }
        if(scanned)stats.inkLines=(stats.inkLines||0)+scanned;
      }catch{
        // A read-only inspection failure must not discard a rendered page.
        flag(number,0,null,"inkUnread");
      }
    }

    function placement(index,results,plan) {
      const page=pages[index];
      if(!page?.layout)return;
      stats.pages++;
      const placed=new Map(plan.replacements.map(r=>[r.block,r.placed.text]));
      // Check both actual placements against both drafts. Allow only
      // the precise comma removal or a full stop moved across a display.
      const matchedStops=new Set();
      if(page.layout.displayBands?.length){
        for(let i=1;i<page.layout.blocks.length;i++){
          if(typeof results[i]!=="string" || !/^\s*[。，,]/.test(results[i]))continue;
          const before=placed.get(page.layout.blocks[i-1]),after=placed.get(page.layout.blocks[i]);
          if(typeof FulltextComposition!=="undefined" && FulltextComposition.duplicateDisplayComma?.(page.layout,results,i) &&
             before===results[i-1] && after===results[i].replace(/^\s*[,，]\s*/u,"")){
            matchedStops.add(i);
            continue;
          }
          if(!/^\s*。/.test(results[i]))continue;
          if(before && after && compact(before)===compact(results[i-1])+"。" &&
             "。"+compact(after)===compact(results[i])){
            matchedStops.add(i-1);
            matchedStops.add(i);
          }
        }
      }
      for(const [k,b] of page.layout.blocks.entries()){
        const value=results[k],source=b.text;
        stats.blocks++;
        if(!value?.trim() && b.flowGroup?.parts?.length>1)continue;
        if(value===source){
          // Real English prose returned verbatim in a Chinese job. Ignore
          // citations, identifiers, equations, and fragments of a seam.
          if(chinese && !b.flowGroup?.parts?.[1] && !/\p{Script=Han}|https?:|@/iu.test(source) &&
             (plain(source).match(/\b[a-z]{3,}\b/gi)||[]).length>=12 &&
             /\b(?:is|was|were|are|have|has|could|can|will|shows?)\b/i.test(source))flag(index,k,b,"echo");
          continue;
        }
        const text=placed.get(b);
        if(!text || !matchedStops.has(k) && compact(text)!==compact(value)){
          flag(index,k,b,"placement");
          continue;
        }
        if(b.leadStyle?.section || b.leadStyle?.wrapped || b.leadStyle?.measured){
          if(b.leadStyle.measured)stats.captions=(stats.captions||0)+1;
          else stats.headings++;
          if(!FulltextText.emphasis(text,b.leadStyle).some(s=>s.start===0 && s.bold))flag(index,k,b,"heading");
        }
      }
    }

    // Text coverage alone cannot prove that an annotation travelled
    // with its sentence. Check the printer's actual rectangles against
    // the intended text box, independently of the estimated fallback.
    function links(index,plan,printed,written) {
      const blocks=pages[index]?.layout?.blocks||[];
      const issue=(block,line)=>flag(index,Math.max(0,blocks.indexOf(block)),line,"link");
      for(const item of plan.linkIssues||[])issue(item.block,item);
      let count=0,verified=0;
      for(const entries of [plan.pendingByRep,plan.synthByRep])for(const [rep,items]of entries||[]){
        const {block}=rep,box=block.printBox||block.box||block.rect,gap=(block.size||9)*.65;
        for(const {range,linkKey}of items){
          count++;
          const regions=printed?.get(linkKey);
          if(coversLinkedBox(box,regions,gap)){
            verified++;
            continue;
          }
          const text=FulltextText.plain(rep.placed.text).slice(range.start,range.end);
          issue(block,{rect:box,text});
        }
      }
      if(verified===count && written!==count)issue(null,null);
      stats.links=(stats.links||0)+Math.min(verified,written);
    }
    let failures=0;
    async function print(number,boxes,win,render,check,readRects) {
      check();
      const first=await render(boxes);
      check();
      if(!boxes.some(b=>b.text?.trim() && !b.rawHTML))return first.pdf;
      if(failures>=2){
        stats.unread=(stats.unread||0)+1;
        flag(number,0,null,"unread");
        return first.pdf;
      }
      try{
        check();
        let contact;
        const items=await readLayer(win,first.bytes,check,async(runs,page)=>{
          const plan=indexClearance(boxes,runs,pages[number]?.layout);
          if(plan && await plan.inspect(page,win,check))contact=plan;
        });
        const detail={};
        const missing=missingLayer(boxes,items,detail);
        stats.linePlans=(stats.linePlans||0)+boxes.filter(b=>b.leadStyle?.wrapPlan?.lines?.length).length;
        stats.lineChecks=(stats.lineChecks||0)+(detail.lineChecks||0);
        stats.lineDrift=(stats.lineDrift||0)+(detail.lineDrift?.size||0);
        stats.scripts=(stats.scripts||0)+(detail.scripts||0);
        stats.readPages=(stats.readPages||0)+1;
        failures=0;
        if(!missing.length){
          // Completeness and overlap repair always take priority. If the
          // original page is sound, use the same one-retry budget for a
          // confirmed word split. Keep the original on any new defect.
          try{
            const fix=repairMeasurements(boxes,items)||contact||repairMeasurements(boxes,items,true);
            if(fix){
              check();
              const retry=await render(fix.trial);
              check();
              let clear=false;
              const fresh=await readLayer(win,retry.bytes,check,fix===contact ?
                async(_,page)=>{clear=await fix.inspect(page,win,check,true);} : null);
              if(fix.improved(fresh) && !missingLayer(fix.trial,fresh).length &&
                 (fix===contact ? clear && fix.sameLinks(first.pdf,retry.pdf,readRects) :
                  fix.sameInk(fresh) && fix.linked(retry.pdf,readRects))){
                if(fix===contact)stats.clearances=(stats.clearances||0)+1;
                else stats.measurementBoxes=(stats.measurementBoxes||0)+fix.count;
                return retry.pdf;
              }
            }
          }catch{check();}
          return first.pdf;
        }
        const affected=new Set(missing);
        // One local retry, limited to suspect boxes. Preserve anchors,
        // scientific notation, source graphics and the original translation.
        // Accept the retry only if the *whole page* now passes.
        const safe=boxes.map((b,i)=>{
          if(!affected.has(i))return b;
          // Measured offsets belong to one font size and one frame. Both
          // the printer and the annotation spans must forget them together.
          let original=b.style||"";
          if(original.includes("--zb-lines:")){
            original=FulltextLineBreaker.release(original);
            const leadStyle={...b.leadStyle};
            delete leadStyle.wrapPlan;
            b={...b,leadStyle:FulltextText.placementHint(leadStyle,original)};
          }
          const style=original.replace(/font-size:([\d.]+)pt/,(_,pt)=>
            "font-size:"+(Number(pt)*.96).toFixed(3)+"pt");
          // Spend surplus leading first when the printed page added
          // a row. Keep units and equations together on this retry.
          if(detail.lineDrift?.has(i))return {...b,style:original};
          if(detail.spill?.has(i))return {...b,style:style.replace(/line-height:([\d.]+);/,(_,v)=>
            "line-height:"+Math.min(1.12,Number(v))+";")};
          // Relax the optional dictionary ties first. Keep the measured
          // per-expression plan for units and unrelated subscripts.
          const hint=b.leadStyle;
          return {...b,style:style.replace(/--zb-words:\d+;/g,"")+";overflow-wrap:anywhere;",
            ...(hint?.wrapPlan?.words ? {leadStyle:{...hint,wrapPlan:{...hint.wrapPlan,words:0}}} : {})};
        });
        try{
          const retry=await render(safe);
          if(!missingLayer(safe,await readLayer(win,retry.bytes,check)).length){
            stats.reprints=(stats.reprints||0)+1;
            for(const i of missing)flag(number,i,{text:boxes[i].text,rect:boxes[i].boxRect},"reprinted",true);
            return retry.pdf;
          }
        }catch{check();}
        for(const i of missing)flag(number,i,{text:boxes[i].text,rect:boxes[i].boxRect},
          detail.overlap?.has(i)?"overlap":detail.misplaced?.has(i)?"scripts":"printed");
      }catch{
        check();
        failures++;
        stats.unread=(stats.unread||0)+1;
        flag(number,0,null,"unread");
      }
      return first.pdf;
    }
    return {prepare,translate,distribution,placement,background,links,print};
  }

  return {capture,runIn,sectionBreak,recover,relations,captions,columnSpace,begin,
    _test:{bodyGap,signConflicts,compositionConflicts,restoreRelations,columnCandidates,blankPaper,candidate,angle,degreeRing,umlautO,stroke,captionCue,preserved,complete,missingLayer,checkScripts,uncovered,sameRuns,measuredRows,repairMeasurements,indexClearance,suspectReferences,separateCitations,compositionUnits,documentedCompounds,materialScripts,termScripts,listScripts,scriptBoundaries,residualRules}};
})();
