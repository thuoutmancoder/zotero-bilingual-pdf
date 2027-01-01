/* global FulltextText */
"use strict";

// Decide whether a text-like fragment is part of a paragraph before
// paragraph grouping, equation detection, or translation can consume it.
var FulltextReading = (() => {
  const plain=s=>FulltextText.plain(s).trim();
  const bounds=(a,b)=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
  const locked=(line,cells,refs)=>!line || line.rotation || line.ocr || line.identifier ||
    line.tableCell || line.nomenclatureDef || cells.has(line) || refs.has(line);

  // In some full-em faces, Latin outlines are centred in equal-width
  // slots. The PDF positions the centres individually, with the nominal
  // boxes overlapping even at word boundaries. Estimate tracking within
  // this row and compare the centre distance to both half-widths. Do not
  // insert glyphs, move the printed cells or use a list of English words.
  function centeredEnglish(tagged,em) {
    if(!(em>0) || tagged.length<7 || tagged.length>1024)return;
    const italic=g=>/^(?:[A-Z]{6}\+)?E-[BH]X$/.test(g.fontName||"");
    const square=g=>{
      if(!g.box || g.ocr || g.rotation || g.diagonal || !(g.size>0))return false;
      const extent=(g.box[2]-g.box[0])/g.size;
      // A sheared full-em cell still has the same centre. The advance
      // distinguishes it from an unrelated wide italic Latin glyph.
      return Math.abs(extent-1)<.008 ||
        g.glyphWidth===1000 && italic(g) && extent>1.13 && extent<1.21;
    };
    const slots=tagged.filter(t=>/^[a-zA-Z]$/.test(t.glyph.c));
    if(slots.length<7 || !slots.every(t=>square(t.glyph)))return;
    const known=slots.every(t=>/^(?:[A-Z]{6}\+)?E-[BH][XZ]$/.test(t.glyph.fontName||""));
    if(!known && (slots.length<20 || slots.some(t=>t.glyph.fontName!==slots[0].glyph.fontName)))return;
    const half=c=>/[iljI.,;:/!|]/.test(c)?.158:/[tfr()[\]-]/.test(c)?.18:
      /[mwMW]/.test(c)?.398:/[ceas]/.test(c)?.233:/[A-Z]/.test(c)?.36:/\d/.test(c)?.285:.268;
    const pairs=[],gaps=[];
    for(let i=0;i+1<tagged.length;i++){
      const a=tagged[i].glyph,b=tagged[i+1].glyph;
      if(!square(a) || !square(b) || a.c.length!==1 || b.c.length!==1)continue;
      const dx=(b.box[0]+b.box[2]-a.box[0]-a.box[2])/2;
      if(dx<=0 || dx>2*em)continue;
      const gap=(dx-half(a.c)*a.size-half(b.c)*b.size)/em;
      pairs.push({i,a,b,gap});
      if(/^[a-z]$/.test(a.c) && /^[a-z]$/.test(b.c) && Math.abs(a.size-b.size)<.05*em &&
         gap>-.15 && gap<.45)gaps.push(gap);
    }
    if(!known && gaps.length<12)return;
    gaps.sort((x,y)=>x-y);
    const bias=gaps.length>4?gaps[Math.floor((gaps.length-1)/2)]:0;
    if(Math.abs(bias)>.11 || !known && (gaps.filter(x=>Math.abs(x-bias)<.09).length<gaps.length*.6 ||
       gaps.filter(x=>x-bias>.2).length<2))return;
    const text=tagged.map(t=>t.glyph.c).join("");
    if(/@|(?:https?|ftp):|10\.\d{4,9}\/|[\p{Script=Han}\p{Script=Kana}]/iu.test(text))return;
    for(const {i,a,b,gap}of pairs){
      const t=tagged[i],u=tagged[i+1];
      if(known && !u.kind && !b.scriptBase &&
          b.size<.74*em && b.size>.45*em && a.size>.9*em && /[A-Za-z]/.test(a.c) &&
          (/^[0-9]$/.test(b.c) && gap-bias<.12 ||
           italic(a) && /^[A-Za-z0-9]$/.test(b.c) && gap-bias<.34)){
        const kind=FulltextText.scriptKind(b.c,b.size/a.size,(b.box[1]+b.box[3]-a.box[1]-a.box[3])/(2*em));
        if(kind==="sub"){u.kind=kind;t.spaceAfter=false;}
      }
      const before=tagged[i-1]?.glyph.c||"";
      if(u.kind || /[([/“\-‐−]/u.test(a.c) || /[,.:;”)\]/\-‐−]/u.test(b.c) ||
         a.c==="." && /\d/.test(before) && /\d/.test(b.c) ||
         /[′’']/.test(a.c) && b.c==="s" && /[a-z]/.test(before))continue;
      if(known && t.kind==="sub" && /\d/.test(a.c) && /^[A-Z]$/.test(b.c) &&
         gap-bias<.32 && tagged[i+2]?.glyph.size<.74*em && /\d/.test(tagged[i+2].glyph.c))continue;
      // One slot may expand to several characters (e.g. a Celsius
      // sign). Neighbours refer to the slots, never UTF-16 offsets.
      const after=tagged[i+2]?.glyph.c||"";
      if(gap-bias>.155 || known && /[,:;]/.test(a.c) && /[A-Za-z]/.test(b.c) ||
         known && a.c===")" && /[a-z]/.test(b.c) && /^[a-z]$/.test(after) ||
         known && a.c==="." && /[A-Z]/.test(b.c) &&
           (/[a-z\]]/.test(before) || /^[A-Z]{2}$/.test((tagged[i-2]?.glyph.c||"")+before) ||
            /^[a-z]$/.test(after)))t.spaceAfter=true;
    }
  }

  // When a reader chooses the wrong embedded subset the *advance* is
  // wrong, too. Once one letter advances too little, the next letter can
  // occupy its neighbour's original position. Match whole runs first.
  // A one-to-one, ordered assignment on the same face, size and baseline
  // is stronger than a series of independent nearest-glyph guesses.
  function printedRuns(glyphs,ink){
    if(!ink?.print?.length || ink.printOverflow || ink.overflow || !ink.faces?.length)return [];
    const names=ink.faces.map(s=>/^[A-Z]{6}\+(.+)$/.exec(s)?.[1]);
    const complete=glyphs.length===ink.print.length && glyphs.length>=30 &&
      glyphs.filter((g,i)=>Math.abs(g.y-ink.print[i][2])<.04 && Math.abs(g.em-ink.print[i][4])<.04 &&
        Math.abs(g.x-ink.print[i][1])<.09).length>=glyphs.length*.88;
    const families=new Set(),initial=new Map();
    for(const [i,name]of names.entries())if(name && /(?:math|italic|oblique|text)/i.test(name)){
      if(!initial.has(name))initial.set(name,ink.faces[i]);
      else if(initial.get(name)!==ink.faces[i])families.add(name);
    }
    if(!families.size)return [];
    const index=new Map(),buckets=new Map(),options=new Map(),valid=new Set();
    for(const g of glyphs){
      if(!complete && !families.has(g.name) || !(g.em>=2 && g.em<=36) || !Number.isFinite(g.y) ||
          !Number.isFinite(g.x) || !(g.r>g.x))continue;
      const key=Math.round(g.y*5);
      if(!index.has(key))index.set(key,[]);
      index.get(key).push(g);
    }
    for(const v of ink.print){
      const [c,x,y,r,em,face,code,wide,alias,color]=v,name=names[face];
      if(!families.has(name))continue;
      // The ordinary and italic faces in a quotient may share one
      // baseline. Once the page order is independently confirmed, match
      // them together to avoid losing an intervening upright slash.
      const factor=complete?100:8;
      const key=(complete?"*":face)+"|"+Math.round(y*factor)+"|"+Math.round(em*factor);
      if(!buckets.has(key))buckets.set(key,[]);
      buckets.get(key).push(v);
      // A form may clip just the left bearing of a slanted initial.
      // Its actual glyph and baseline must remain visibly in the form.
      // A cropped operand, transformed run or partial page has no such
      // guarantee and must keep the reader's extraction.
      const clip=v[11],bearing=complete && v.length===12 && v[10]===0 &&
        /(?:italic|oblique)/i.test(name) && /^[A-Za-z]$/.test(c) &&
        Array.isArray(clip) && clip.length===4 && clip.every(Number.isFinite) &&
        clip[0]-x>.5 && clip[0]-x<=1 && clip[0]-x<.18*(r-x) &&
        clip[1]<=y-.58*em && clip[2]>=r-.04*em && clip[3]>=y;
      if(em>=2 && em<=36 && wide>.97 && wide<1.03 && !alias && !color &&
          c?.length===1 && c.charCodeAt(0)===code && /^[A-Za-z0-9=+*>/(),.;:]$/.test(c) &&
          r-x>=.15*em && r-x<=1.28*em && (v.length===10 || bearing))valid.add(v);
    }
    const occupied=new Map();
    for(const group of buckets.values()){
      if(group.length<(complete?1:2) || group.length>72 || !group.every(v=>valid.has(v)))continue;
      group.sort((a,b)=>a[1]-b[1]);
      const first=group[0],last=group.at(-1),name=names[first[5]],em=first[4],key=Math.round(first[2]*5);
      if(group.some((v,j)=>j && v[1]<group[j-1][3]-.1*em))continue;
      const matches=[];
      for(let j=key-1;j<=key+1;j++)for(const g of index.get(j)||[]){
        if((complete || g.name===name) && Math.abs(g.y-first[2])<=(complete ? .008:.085) &&
            Math.abs(g.em-em)<=(complete ? .008:.09) && g.x>=first[1]-.44*em &&
            g.x<=last[3]+(complete?1.12:.93)*em)matches.push(g);
      }
      if(matches.length!==group.length)continue;
      matches.sort((a,b)=>a.x-b.x);
      if(matches.some((g,j)=>j && g.x<=matches[j-1].x+.02 ||
          group[j].length>10 && Math.abs(g.x-group[j][1])>.08 ||
          /^[;:]$/.test(group[j][0]) && (g.c!==group[j][0] || Math.abs(g.x-group[j][1])>.08) ||
          Math.abs(g.x-group[j][1])>(j ? (complete?1.24:.98):.39)*em))continue;
      // A real anchor is either one exact origin or two matching literal
      // letters. Reject a translated run that merely has the right width.
      const anchored=matches.some((g,j)=>Math.abs(g.x-group[j][1])<=.08) ||
        matches.filter((g,j)=>g.c===group[j][0]).length>=2 ||
        complete && matches.length>=2 && matches.some((g,j)=>g.c===group[j][0]) &&
        Math.abs(matches.at(-1).r-last[3])<.4*em;
      if(!anchored || matches.every((g,j)=>g.c===group[j][0] && Math.abs(g.x-group[j][1])<=.08))continue;
      options.set(group,matches);
      for(const g of matches)occupied.set(g,(occupied.get(g)||0)+1);
    }
    const changes=[];
    for(const [group,matches]of options)if(matches.every(g=>occupied.get(g)===1))
      for(const [j,g]of matches.entries())changes.push([g,group[j]]);
    return changes;
  }

  // Embedded scientific fonts can share a subset name while using entirely
  // different encodings. A reader may then extract a digit instead of the
  // operator actually painted. Trust only one undistorted print at the exact
  // glyph position with an independent agreement between its slot and Unicode.
  function reconcileSlots(lines,ink){
    if(!ink?.print?.length || ink.printOverflow || !ink.faces?.length)return 0;
    const families=ink.faces.map(s=>/^[A-Z]{6}\+(.+)$/.exec(s)?.[1]);
    const distinct=new Map();
    for(const [i,name]of families.entries())if(name){
      if(!distinct.has(name))distinct.set(name,new Set());
      distinct.get(name).add(ink.faces[i]);
    }
    // Reusing a single face is ordinary prose, not evidence of a subset
    // collision. A second subset of the same family plus math or italic
    // metrics and an enclosing form permit a slot-level check.
    const mathPage=families.some(f=>/math/i.test(f));
    const duplicated=families.map(f=>!!f && distinct.get(f)?.size>=2 && (mathPage || /math/i.test(f)));
    if(!duplicated.some(Boolean))return 0;
    const columns=new Map(),candidates=new Set(),anchors=new Map();
    for(const v of ink.print){
      const [c,x,y,r,em,face,code,wide,alias,color]=v;
      if(!Number.isFinite(x) || !Number.isFinite(y) || !(em>=2 && em<=36))continue;
      const key=Math.round(x*8);
      if(!columns.has(key))columns.set(key,[]);
      columns.get(key).push(v);
      if(!duplicated[face] || !(wide>.97 && wide<1.03) || alias || color ||
          c?.length!==1 || c.charCodeAt(0)!==code || !/^[A-Za-z=+*>/]$/.test(c) ||
          r-x<.15*em || r-x>1.28*em || v.length>10)continue;
      if(!/(?:math|italic|oblique)/i.test(families[face]) &&
          !ink.frames?.some(f=>x>=f[0]-.5 && r<=f[2]+.7 && y>=f[1] && y<=f[3]+.6))continue;
      candidates.add(v);
    }
    if(!candidates.size)return 0;
    for(const l of lines)for(const g of l.glyphBoxes||[]){
      const k=Math.round(g[3]);
      if(!anchors.has(k))anchors.set(k,[]);
      anchors.get(k).push(g);
    }
    function printedNeighbor(x,target){
      for(let j=Math.floor(x)-1;j<=Math.ceil(x)+1;j++)for(const g of anchors.get(j)||[]){
        if(g[3]>x+.07 || x-g[3]>.12*target[4] || target[2]<=g[2] || target[2]>=g[4])continue;
        const key=Math.round(g[1]*8);
        for(let k=key-1;k<=key+1;k++)if(columns.get(k)?.some(v=>v[0]===g[0] &&
          Math.abs(v[1]-g[1])<.08 && Math.abs(v[3]-g[3])<.08 &&
          Math.abs(v[2]-target[2])<.08 && Math.abs(v[4]-target[4])<.08))return true;
      }
      return false;
    }
    let count=0;
    for(const l of lines){
      if(l.ocr || l.rotation || !l.glyphBoxes?.length || !l.text || l.glyphBoxes.length>4096)continue;
      const boxes=l.glyphBoxes,replacements=new Map();
      for(const g of boxes){
        const [literal,x,t,,bottom]=g;
        if(!literal || literal.length>3)continue;
        const key=Math.round(x*8);
        let match=null,conflict=false;
        for(let k=key-1;k<=key+1 && !conflict;k++)for(const v of columns.get(k)||[]){
          if(Math.abs(v[1]-x)>.08 || v[2]<t+.28*v[4] || v[2]>bottom+.04*v[4] ||
              (bottom-t)/v[4]<.65 || (bottom-t)/v[4]>1.38)continue;
          if(match){conflict=true;break;}
          match=v;
        }
        // An operator's side bearing can move the text-layer origin.
        // Require a matching local baseline and no competing glyph within
        // that bearing. Never widen this tolerance for prose or scripts.
        if(!conflict && !match && /^[\dA-Z]$/.test(literal) && bottom-t>=4 && bottom-t<=20){
          const span=Math.ceil((bottom-t)*3.25);
          for(let k=key-span;k<=key+span && !conflict;k++)for(const v of columns.get(k)||[]){
            if(Math.abs(v[1]-x)>.32*v[4] || v[2]<t+.4*v[4] || v[2]>bottom-.05*v[4] ||
                Math.abs((bottom-t)/v[4]-1)>.2)continue;
            if(Math.abs(v[1]-x)>.18*v[4] && !printedNeighbor(x,v))continue;
            if(match || !/math/i.test(families[v[5]]) || !/^[=+>]$/.test(v[0]) ||
                Math.abs((v[2]-t)/v[4]-.67)>.08){conflict=true;break;}
            match=v;
          }
        }
        if(conflict || !candidates.has(match) || literal===match[0])continue;
        replacements.set(g,match);
      }
      if(!replacements.size)continue;
      const text=l.text.replace(/<\/?su[bp]>|\s/gu,""),source=boxes.map(g=>g[0]).join("");
      if(text!==source){
        // A stacked pair can be interleaved in the reader. Only repair
        // uniquely identifiable occurrences in that case.
        for(const [g]of replacements)if(g[0].length!==1 || text.split(g[0]).length!==2 ||
            source.split(g[0]).length!==2)replacements.delete(g);
        if(!replacements.size)continue;
      }
      const visible=[];
      for(let i=0;i<l.text.length;i++){
        if(l.text.startsWith("<sub>",i) || l.text.startsWith("<sup>",i)){i+=4;continue;}
        if(l.text.startsWith("</sub>",i) || l.text.startsWith("</sup>",i)){i+=5;continue;}
        if(!/\s/u.test(l.text[i]))visible.push(i);
      }
      const edits=[];
      let p=0;
      for(const g of boxes){
        const v=replacements.get(g);
        if(v){
          const at=visible[text===source?p:text.indexOf(g[0])];
          if(l.text.slice(at,at+g[0].length)===g[0])edits.push({g,v,at});
        }
        p+=g[0].length;
      }
      for(const {g,v,at}of edits.sort((a,b)=>b.at-a.at)){
        l.text=l.text.slice(0,at)+v[0]+l.text.slice(at+g[0].length);
        g[0]=v[0];g[1]=v[1];g[3]=v[3];count++;
        l.rect[0]=Math.min(l.rect[0],v[1]);
        l.rect[2]=Math.max(l.rect[2],v[3]);
      }
      if(edits.length)l.verifiedSlots=edits.length;
    }
    return count;
  }

  // A detached unit sign and the unit letter can be returned on different
  // runs. Place the sign inside the index only if the digit and unit flank
  // it on the same small baseline. Never infer a degree from a gap.
  function restoredUnit(a,b){
    const single=a.text==="°" && a.glyphBoxes?.length===1;
    if(!b || !a.glyphBoxes || !b.glyphBoxes || !single && (Math.abs(a.size-b.size)>.075*a.size ||
        !/\p{Ll}{3,}\s*<sub>°<\/sub>$/u.test(a.text)) ||
        Math.abs(a.rect[3]-b.rect[3])>.17*b.size)return;
    const index=/^(\p{L})<sub>(\d{1,5})<\/sub>\s*<sub>([CF])<\/sub>(?=[,. )])/u.exec(b.text);
    if(!index || !/\p{Ll}{3,}/u.test(plain(b.text)))return;
    const sign=a.glyphBoxes.at(-1),base=b.glyphBoxes[0],digits=b.glyphBoxes.slice(1,index[2].length+1);
    const unit=b.glyphBoxes[index[2].length+1],em=b.size;
    if(sign?.[0]!=="°" || base?.[0]!==index[1] || !digits.length || unit?.[0]!==index[3] ||
        digits.map(g=>g[0]).join("")!==index[2] || base[1]<a.glyphBoxes.at(-2)?.[3]-.03*em ||
        base[1]>a.glyphBoxes.at(-2)?.[3]+em ||
        Math.abs(sign[1]-digits.at(-1)[3])>.2*em || Math.abs(unit[1]-sign[3])>.25*em ||
        [sign,unit,...digits].some(g=>Math.abs(g[2]-digits[0][2])>.16*em ||
          Math.abs(g[4]-digits[0][4])>.18*em || g[2]-base[2]<em*.17))return;
    const row=reunite(single?[b,a]:[a,b],(single?"":a.text.replace(/\s*<sub>°<\/sub>$/u,"")+" ")+
      index[1]+"<sub>"+index[2]+" °"+index[3]+"</sub>"+b.text.slice(index[0].length));
    row.paragraphEnd=b.paragraphEnd;
    row.dehyphenate=b.dehyphenate;
    row.glyphBoxes=[...a.glyphBoxes.slice(0,-1),base,...digits,sign,...b.glyphBoxes.slice(index[2].length+1)];
    return row;
  }

  function indexPair(a,b){
    if(!b)return;
    // Handle a line-start variable with superscript split right before its
    // subscript + prose continuation (e.g. "ΔG<sup>0</sup>" + "<sub>H2,oxidation</sub> is ...").
    if(a?.rect && b?.rect && a.size>0 && b.size>0 &&
        Math.abs(a.size-b.size)<=.12*b.size &&
        Math.abs((a.rect[1]+a.rect[3])-(b.rect[1]+b.rect[3]))<=.75*b.size &&
        b.rect[0]>=a.rect[0]+.4*b.size && b.rect[0]<=a.rect[2]+.5*b.size &&
        /^(?:.*[,\s(])?[Δ∇∂]?[A-Za-zα-ωΑ-Ω]<sup>[^<>]{1,10}<\/sup>$/u.test(a.text.trim()) &&
        /^<sub>[^<>]{1,28}<\/sub>(?:[\s,.;:)]+\p{L}{2,})/u.test(b.text.trim())){
      const row=reunite([a,b],a.text.trimEnd()+b.text.trimStart());
      row.paragraphEnd=b.paragraphEnd;
      row.dehyphenate=b.dehyphenate;
      return row;
    }
    if(!a.glyphBoxes || !b.glyphBoxes || !/[a-z]{3}/.test(plain(a.text)) ||
        !/[A-Za-zα-ω]<sub>[\p{L}\d]{1,9}<\/sub>$/u.test(a.text) ||
        !/^<sup>[\p{L}\d]{1,10}<\/sup>[) ,.;]/u.test(b.text) ||
        !/[a-z]{3}/.test(plain(b.text)) || Math.abs(a.size-b.size)>.06*a.size ||
        Math.abs(a.rect[3]-b.rect[3])>.12*a.size)return;
    const low=a.glyphBoxes.at(-1),high=b.glyphBoxes[0];
    if(!low || !high || high[1]>=low[3] || high[1]<low[1]-a.size*.9 ||
        high[4]>low[2]+a.size*.14 || high[4]<low[2]-a.size*.23)return;
    return reunite([a,b],a.text+b.text);
  }

  // Join a simple printed equality to its delayed indices. Each detached
  // row must have one and only one base, one shared script direction and
  // an intact sequence of glyphs. Reject stacked fractions and unknown ink.
  function stitchedEquality(rows,rect){
    const a=rows[0],b=rows.at(-1),g=a.glyphBoxes,em=a.size;
    if(!g?.length || a===b || Math.abs(a.size-b.size)>.09*em ||
        Math.abs(a.rect[3]-b.rect[3])>.28*em || !/^[^\n=]*=\s*(?:\d+|\p{L}(?:\s+\p{L}){0,2})$/u.test(a.text) ||
        !/^[^<>]+$/.test(a.text) || !/[a-z]{3}/i.test(plain(b.text)) ||
        rows.some(l=>!l.glyphBoxes?.length || l.glyphBoxes.map(t=>t[0]).join("")!==plain(l.text).replace(/\s/gu,"")))return;
    const tail=/^<su([bp])>([\p{L}\d]+)<\/su\1>\s*(.+)$/u.exec(b.text);
    if(!tail || !(a.rect[0]<rect[0]-em*4 || b.rect[2]>rect[2]+em*4 ||
        b.rect[2]>rect[2]+em*3 && /[a-z]{4}[.:]$/i.test(plain(b.text))))return;
    const eq=g.findIndex(t=>t[0]==="=");
    if(eq<1 || !/^\p{L}$/u.test(g[eq-1][0]) || g[eq-1][1]<rect[0]-.08*em ||
        Math.abs(g[eq-1][1]-rect[0])>.3*em)return;
    const base=g.slice(eq-1).map(v=>({v})),right=b.glyphBoxes.slice([...tail[2]].length);
    if(!right.length || right[0][1]<rect[2]-.1*em ||
        [base[0],...base.slice(2)].some(({v})=>!/^[\p{L}\d]$/u.test(v[0])))return;
    const groups=rows.slice(1,-1).map(l=>({glyphs:l.glyphBoxes,text:l.text}));
    groups.push({glyphs:b.glyphBoxes.slice(0,[...tail[2]].length),text:tail[2],
      kind:tail[1]==="b"?"sub":"sup"});
    for(const {glyphs,text,kind}of groups){
      if(!/^[\p{L}\d]{1,9}$/u.test(text))return;
      const possible=base.filter(({v})=>/^\p{L}$/u.test(v[0]) &&
        glyphs[0][1]-v[3]>=-.14*em && glyphs[0][1]-v[3]<=.22*em);
      if(possible.length!==1)return;
      const owner=possible[0],v=owner.v;
      let dir;
      for(const t of glyphs){
        const next=FulltextText.scriptKind(t[0],(t[4]-t[2])/(v[4]-v[2]),(t[2]+t[4]-v[2]-v[4])/(2*em));
        if(!next || dir && next!==dir || kind && kind!==next)return;
        dir=next;
      }
      if(owner[dir])return;
      owner[dir]={text,glyphs};
    }
    const prefix=a.text.slice(0,a.text.lastIndexOf(g[eq-1][0],a.text.indexOf("=")-1));
    const text=base.map(({v,sub,sup})=>v[0]+(sub?"<sub>"+sub.text+"</sub>":"")+
      (sup?"<sup>"+sup.text+"</sup>":"")).join("").replace("="," = ");
    const result=reunite(rows,prefix+text+(/^[),.;:]/.test(tail[3])?"":" ")+tail[3]);
    result.glyphBoxes=[...g.slice(0,eq-1),...base.flatMap(({v,sub,sup})=>[v,...(sub?.glyphs||[]),...(sup?.glyphs||[])]),...right];
    return result;
  }

  // Some inline fractions combine selectable operands and vector strokes.
  // If their structure cannot be recovered, divide the physical line at
  // the verified form boundaries, not at the reader's partial text runs.
  // Only the two complete prose flanks are editable.
  function retainFrame(rows,rect){
    const a=rows[0],b=rows.at(-1),em=a.size;
    if(rows.length<3 || Math.abs(a.size-b.size)>.12*em ||
       Math.abs(a.rect[3]-b.rect[3])>.42*em || !/[=≈]/u.test(a.text) ||
       !rows.slice(1,-1).every(l=>l.rect[0]>=rect[0]-.1*em && l.rect[2]<=rect[2]+.1*em &&
         l.size<em*.9 && !/\p{L}{8}/u.test(plain(l.text))) ||
       rows.some(l=>!l.glyphBoxes?.length || l.glyphBoxes.map(g=>g[0]).join("")!==plain(l.text).replace(/\s/g,"")))return;
    const start=a.glyphBoxes.findIndex(g=>g[1]>=rect[0]-.1*em);
    const end=b.glyphBoxes.findIndex(g=>g[1]>=rect[2]-.05*em);
    if(start<1 || end<1 || start===a.glyphBoxes.length || end===b.glyphBoxes.length ||
       a.glyphBoxes[start-1][3]>rect[0]-.08*em || b.glyphBoxes[end][1]<rect[2]+.04*em)return;
    function divide(l,n,left){
      const g=l.glyphBoxes,raw=FulltextText.plain(l.text);
      const count=g.slice(0,n).map(v=>v[0]).join("").length;
      let at=0,length=0;
      for(const c of raw){
        if(length>=count)break;
        at++;
        if(!/\s/u.test(c))length+=c.length;
      }
      const first=FulltextText.slice(l.text,0,at).trim(),last=FulltextText.slice(l.text,at).trim();
      const boxes=left?g.slice(0,n):g.slice(n),text=left?first:last;
      if(boxes.map(v=>v[0]).join("")!==plain(text).replace(/\s/g,""))return;
      const rect=boxes.map(v=>v.slice(1)).reduce(bounds);
      const within=box=>box[0]>=rect[0]-.05 && box[2]<=rect[2]+.05 &&
        box[1]>=rect[1]-.05 && box[3]<=rect[3]+.05;
      return {side:{...l,rect,text,paragraphEnd:left||l.paragraphEnd,glyphBoxes:boxes,
        equation:false,noExpand:true,proseTail:true,inlineFlank:true,
        bitmapRects:(l.bitmapRects||[]).filter(within),ruleRects:(l.ruleRects||[]).filter(within)},
        inside:{...l,text:left?last:first,glyphBoxes:left?g.slice(n):g.slice(0,n)}};
    }
    const prefix=divide(a,start,true),suffix=divide(b,end,false);
    if(!prefix || !suffix || !/\b[a-z]{3,}\b/i.test(prefix.side.text) ||
       !/\b[a-z]{2,}\b/i.test(suffix.side.text) || !/[=≈]/u.test(prefix.inside.text))return;
    const parts=[prefix.inside,...rows.slice(1,-1),suffix.inside];
    const kept=reunite(parts,parts.map(l=>l.text).join(" "));
    kept.rect=kept.glyphBoxes.map(g=>g.slice(1)).reduce(bounds,rect);
    Object.assign(kept,{equation:true,identifier:true,inlineKept:true,proseTail:false,paragraphEnd:true});
    return [prefix.side,kept,suffix.side];
  }

  // A small fraction inside a line of prose may have three *different*
  // text orders: the formula editor paints by subset, PDF.js returns by
  // baseline and the paragraph reads by operand. Recover that third order
  // only for a single, independently framed relation with complete slots.
  function embeddedQuotient(rows,split,rect,ink){
    const math=globalThis.FulltextMathDocument;
    if(!math?.fraction || !ink?.print?.length || !ink.marks?.length || ink.overflow || ink.printOverflow)return;
    const [before,inside,after]=split,em=before.size;
    if(inside.glyphBoxes.length>32 || before.bold || after.bold || before.italic || after.italic ||
       !/\p{Ll}{2,}$/u.test(before.text) || !/^[,;:]?\s*\p{Ll}{2}/u.test(after.text) ||
       Math.abs(before.rect[3]-after.rect[3])>.4*em || rect[2]-rect[0]>em*12)return;
    const within=([,x,y,r,b])=>x>=rect[0]-.05*em && r<=rect[2]+.05*em &&
      (y+b)/2>=rect[1] && (y+b)/2<=rect[3];
    const marks=ink.marks.filter(within),rules=marks.filter(m=>m[0]==="frac");
    if(rules.length!==1)return;
    const [,x,t,end,b]=rules[0],mid=(t+b)/2;
    if(b<=t || b-t>.09*em || end-x<.55*em || end-x>3.6*em || end-x<8*(b-t) ||
        Math.abs(rect[2]-end)>.22*em || Math.abs((before.rect[1]+before.rect[3])/2-mid)>.25*em ||
        Math.abs((after.rect[1]+after.rect[3])/2-mid)>.31*em)return;
    const printed=ink.print.filter(v=>(v[1]+v[3])/2>=rect[0] && (v[1]+v[3])/2<=rect[2] &&
      v[2]>=rect[1] && v[2]<=rect[3]+.05*em);
    if(printed.length!==inside.glyphBoxes.length)return;
    const cells=[],used=new Set();
    for(const g of inside.glyphBoxes){
      const slot=printed.filter(v=>v[0]===g[0] && Math.abs(v[1]-g[1])<.08 && Math.abs(v[3]-g[3])<.08 &&
        v[2]>g[2] && v[2]<g[4] && v[4]>=.42*em && v[4]<=1.12*em &&
        v[7]>.97 && v[7]<1.03 && !v[8] && !v[9]);
      if(slot.length!==1 || used.has(slot[0]) || !/^[\p{L}\d=≈]$/u.test(g[0]))return;
      used.add(slot[0]);
      cells.push({g,size:slot[0][4],y:slot[0][2]});
    }
    for(const g of marks)if(g!==rules[0]){
      if(!/^\p{Script=Greek}$/u.test(g[0]) || g[1]<x || g[3]>end || g[4]-g[2]<.28*em ||
         g[4]-g[2]>.74*em || g[3]-g[1]<.14*em || g[3]-g[1]>.85*em)return;
      cells.push({g,shape:true});
    }
    const pos=u=>(u.g[2]+u.g[4])/2;
    const start=[],above=[],below=[];
    for(const u of cells.sort((a,b)=>a.g[1]-b.g[1])){
      if(u.g[3]<=x+.03*em)start.push(u);
      else if(u.g[1]<x-.03*em || u.g[3]>end+.04*em)return;
      else if(pos(u)<mid-.12*em && u.g[4]<b+.11*em)above.push(u);
      else if(pos(u)>mid+.12*em && u.g[2]>t-.1*em)below.push(u);
      else return;
    }
    const eq=start.findIndex(u=>/^[=≈]$/u.test(u.g[0]));
    if(eq<=0 || eq>=start.length-1 || start.length>11 ||
        Math.abs(pos(start[eq])-mid)>.24*em || Math.abs(start[0].g[1]-rect[0])>.14*em ||
        x-start.at(-1).g[3]>.36*em || start[eq].size<.9*em || !above.length || !below.length)return;
    const meta={source:"print",confidence:.97};
    // Exactly one variable, with at most one lower index. All of its
    // letters must be attached and share one smaller, lowered baseline.
    // An outline has no font metrics. It needs the same independent
    // geometric descent as a printed variable plus a recorded index.
    function operand(run,small){
      const [head,...rest]=run;
      if(!head || !/^\p{L}$/u.test(head.g[0]) || rest.length>5)return;
      if(small){
        if(Math.abs(head.g[1]+run.at(-1).g[3]-x-end)>.23*em ||
           !head.shape && (head.size>.82*em || head.size<.53*em) ||
           head.shape && !rest.length)return;
      }else if(head.shape || head.size<.89*em || Math.abs(head.y-start[eq].y)>.12*em)return;
      let last=head;
      for(const u of rest){
        const gap=u.g[1]-last.g[3];
        if(u.shape || !/^[\p{L}\d]$/u.test(u.g[0]) || gap<-.1*em || gap>.13*em ||
            u.size>(small ? .7:.83)*em || Math.abs(u.y-rest[0].y)>.045*em ||
            Math.abs(u.size-rest[0].size)>.05*em || pos(u)-pos(head)<.08*em ||
            pos(u)-pos(head)>.34*em)return;
        if(!head.shape && (u.size/head.size>.945 || u.y-head.y<.105*head.size ||
            u.y-head.y>.34*head.size))return;
        last=u;
      }
      const sub=rest.map(u=>u.g[0]).join("");
      const root=math.scripts(math.atom(head.g[0],meta),sub?math.atom(sub,meta):null,null,meta);
      return {text:head.g[0]+(sub?"<sub>"+sub+"</sub>":""),root};
    }
    const lhs=operand(start.slice(0,eq),false),factor=operand(start.slice(eq+1),false);
    const num=operand(above,true),den=operand(below,true);
    if(!lhs || !factor || !num || !den ||
       start[eq-1].g[3]>start[eq].g[1]+.04*em || start[eq].g[3]>start[eq+1].g[1]+.04*em)return;
    const op=start[eq].g[0];
    const linear=lhs.text+" "+op+" "+factor.text+num.text+"/"+den.text;
    const text=before.text+" "+linear+(/^[,;:]/.test(after.text)?"":" ")+after.text;
    const glyphs=list=>list.map(u=>u.g);
    const restored=reunite(rows,text);
    restored.glyphBoxes=[...before.glyphBoxes,...glyphs(start),...glyphs(above),["/",x,t,end,b],
      ...glyphs(below),...after.glyphBoxes];
    if(restored.glyphBoxes.map(g=>g[0]).join("")!==plain(text).replace(/\s/g,""))return;
    restored.rect=bounds(restored.rect,rect);
    for(const u of cells)if(u.shape)restored.bitmapRects.push(u.g.slice(1));
    consumeRule(restored,[x,t,end,b]);
    const fraction=math.fraction(num.root,den.root,meta);
    math.bind(restored,{kind:"inline",source:"print",rect,linear,
      root:math.sequence([lhs.root,math.atom(op,meta),factor.root,fraction],meta)});
    return restored;
  }

  // Some equation editors paint the middle variable as a contour and
  // output the subscript of the preceding variable in a separate run.
  // Recover the product only when both anchors, both indices and the
  // independent contour occupy that exact printed order.
  function inlineProduct(rows,rect,ink){
    if(rows.length!==2 || !ink?.marks?.length)return;
    const [a,b]=rows,em=a.size;
    const first=/(\p{L})\s+(\p{L})$/u.exec(a.text);
    const last=/^<sub>(\p{L}|\d)<\/sub>\s*<sup>([*∗′″+\d])<\/sup>\s+(\p{Ll}.*)$/u.exec(b.text);
    if(!first || !last || !/\p{Ll}{3}/u.test(plain(a.text)) ||
       Math.abs(a.size-b.size)>.06*em || Math.abs(a.rect[3]-b.rect[3])>.18*em)return;
    const left=a.glyphBoxes.at(-2),right=a.glyphBoxes.at(-1),[low,high,tail]=b.glyphBoxes;
    if(left?.[0]!==first[1] || right?.[0]!==first[2] || low?.[0]!==last[1] || high?.[0]!==last[2] ||
       !tail || tail[1]<rect[2] || left[1]<rect[0]-.2*em || right[3]>rect[2]+.25*em ||
       Math.abs(low[1]-left[3])>.2*em || Math.abs(right[1]-high[3])>.2*em ||
       low[2]-high[2]<.29*em || low[4]-low[2]>.86*em || high[4]-high[2]>.86*em)return;
    const selected=ink.marks.filter(([c,x,t,r,v])=>/^\p{Script=Greek}$/u.test(c) &&
      Math.abs(x-low[3])<.2*em && Math.abs(r-high[1])<.17*em &&
      t>=rect[1]-.12*em && v<=rect[3]+.1*em && v-t>.42*em);
    if(selected.length!==1)return;
    const shape=selected[0];
    const text=a.text.slice(0,first.index)+first[1]+"<sub>"+low[0]+"</sub>"+
      shape[0]+"<sup>"+high[0]+"</sup>"+first[2]+" "+last[3];
    const row=reunite(rows,text);
    row.glyphBoxes=[...a.glyphBoxes.slice(0,-1),low,shape,high,right,...b.glyphBoxes.slice(2)];
    row.bitmapRects.push(shape.slice(1));
    return row;
  }

  // Retain only independently recognized glyph outlines. A script directly
  // to the right and a clean space to the left establish their text slot.
  // Add the corresponding erase rectangle at the same time: recovering the
  // text alone would leave a second, visible glyph under the translation.
  function inlineBases(lines,ink){
    if(!ink?.marks?.length)return;
    const marks=ink.marks.filter(([c])=>/^\p{Script=Greek}$/u.test(c));
    if(!marks.length || marks.length>192)return;
    for(const l of lines){
      if(l.ocr || l.identifier || l.frameEquation || l.rotation || !l.glyphBoxes?.length ||
         !/(?:<su[bp]>|\p{Lu}\s*[*∗])/u.test(l.text) || !/\p{Ll}{3}/u.test(plain(l.text)))continue;
      const em=l.size,y=(l.rect[1]+l.rect[3])/2,positions=[];
      for(const m of l.text.matchAll(/<su[bp]>(?:[*∗′″\p{L}\d+-]{1,9})<\/su[bp]>|\p{Lu}(?=\s*(?:<sup>[*∗′″\d+-]{1,4}<\/sup>|[*∗]))/gu)){
        const prefix=plain(l.text.slice(0,m.index)).replace(/\s/g,""),n=prefix.length;
        let at=0,k=0;
        while(k<l.glyphBoxes.length && at<n)at+=l.glyphBoxes[k++][0].length;
        const next=l.glyphBoxes[k],prev=l.glyphBoxes[k-1];
        const script=m[0].startsWith("<");
        // A later stacked index may appear in PDF drawing order. Require
        // an exact prefix and anchor here, independently of that later run.
        if(!next || at!==n || next[0]!==plain(m[0])[0] ||
            l.glyphBoxes.slice(0,k).map(g=>g[0]).join("")!==prefix ||
            script && next[4]-next[2]>.9*em || prev && next[1]-prev[3]<.34*em)continue;
        const found=marks.filter(([c,x,t,r,b])=>(script || c==="Δ") && Math.abs(r-next[1])<.18*em &&
          (!prev || x>=prev[3]-.035*em && x-prev[3]<em) && b-t>.38*em && b-t<em*1.1 &&
          (t+b)/2>=y-.47*em && (t+b)/2<y+.16*em &&
          !l.glyphBoxes.some(g=>Math.min(g[3],r)-Math.max(g[1],x)>.35*(r-x)));
        if(found.length!==1)continue;
        const glyph=found[0];
        if(lines.some(other=>other!==l && other.rect[0]<glyph[3] && other.rect[2]>glyph[1] &&
          other.glyphBoxes?.some(g=>Math.min(g[3],glyph[3])-Math.max(g[1],glyph[1])>.2*em &&
            Math.min(g[4],glyph[4])-Math.max(g[2],glyph[2])>.25*em)))continue;
        positions.push({at:m.index,k,glyph});
      }
      for(const {at,k,glyph}of positions.reverse()){
        l.text=l.text.slice(0,at)+glyph[0]+l.text.slice(at);
        l.glyphBoxes.splice(k,0,glyph);
        const box=glyph.slice(1);
        l.rect=bounds(l.rect,box);
        (l.bitmapRects??=[]).push(box);
      }
    }
  }

  // A drawn horizontal stroke can disappear between neighbouring script
  // runs. Match it in the open slot between actual glyphs, never merely
  // because the resulting expression would look familiar.
  function inlineSlots(lines,ink){
    if(!ink || ink.overflow)return;
    const short=(ink.marks||[]).filter(([c,x,y,r,b])=>(c==="−" || c==="?") &&
      r>x && b>y && r-x>6*(b-y) && r-x<18*(b-y));
    const primes=(ink.marks||[]).filter(m=>/^[′″]$/u.test(m[0]));
    const italic=s=>/(?:italic|oblique)/i.test(s);
    const variable=ink.faces?.some(italic);
    if(!short.length && !variable && !primes.length)return;
    const slots=new Map(),pairs=[],witness=new Set();
    if(!ink.printOverflow)for(const v of ink.print||[]){
      const key=Math.round(v[1]*6);
      if(!slots.has(key))slots.set(key,[]);
      slots.get(key).push(v);
    }
    function printed(g,em){
      const key=Math.round(g[1]*6);
      let found;
      for(let j=key-1;j<=key+1;j++)for(const v of slots.get(j)||[]){
        if(Math.abs(v[1]-g[1])>.08 || v[2]<g[2] || v[2]>g[4] || Math.abs(v[4]-em)>.07*em)continue;
        if(found || v[8] || v[9] || !(v[7]>.97 && v[7]<1.03 && v[3]>v[1]))return;
        found=v;
      }
      return found;
    }
    // Text is in reading order, whereas simultaneous scripts can be
    // interleaved in the glyph array. Locate each boundary independently.
    function locate(l,at){
      const n=plain(l.text.slice(0,at)).replace(/\s/g,"").length;
      let k=0,pos=0;
      while(k<l.glyphBoxes.length && pos<n)pos+=l.glyphBoxes[k++][0].length;
      return pos===n?k:-1;
    }
    function stroke(left,right,em){
      const found=short.filter(([,x,y,r,b])=>x-left>=-.035*em && x-left<.2*em &&
        right[1]-r>=-.035*em && right[1]-r<.2*em && r-x>.26*em && r-x<.67*em &&
        b-y<.09*em && Math.abs((y+b-right[2]-right[4])/2)<.16*em);
      return found.length===1?found[0]:null;
    }
    for(const l of lines){
      if(l.ocr || l.rotation || l.identifier || l.frameEquation || l.tableCell ||
          !l.glyphBoxes?.length || !l.text || l.text.length>4096)continue;
      const em=l.size,boxes=l.glyphBoxes;
      // A prime is sometimes an outline between the variable and its
      // lowered index. It changes the identity of the quantity. Require
      // both printed anchors, a single named contour high in the gap and
      // ordinary surrounding words. A quote outside a script never joins.
      if(primes.length && /\p{Ll}{3,}/u.test(plain(l.text))){
        for(const m of Array.from(l.text.matchAll(/(\p{L})<sub>([\p{L}\d]{1,9})<\/sub>/gu)).reverse()){
          const k=locate(l,m.index),base=boxes[k],index=boxes[k+1];
          if(k<0 || base?.[0]!==m[1] || index?.[0]!==m[2][0] || index[1]-base[3]<.08*em ||
              index[1]-base[3]>.58*em || index[2]-base[2]<.19*em || index[4]-index[2]>.91*em)continue;
          const a=printed(base,em),b=printed(index,em*.7);
          if(a?.[0]!==base[0] || b?.[0]!==index[0] || Math.abs(a[3]-base[3])>.08 ||
              b[2]-a[2]<.095*em || b[2]-a[2]>.38*em)continue;
          const hits=primes.filter(([,x,t,r,y])=>x-base[3]>=-.04*em && x-base[3]<.16*em &&
            index[1]-r>=-.04*em && index[1]-r<.14*em && y<index[2]+.03*em &&
            Math.abs(t-base[2])<.22*em && y-t>.14*em && y-t<.53*em && r>x);
          if(hits.length!==1)continue;
          const shape=hits[0],offset=m.index+m[1].length;
          l.text=l.text.slice(0,offset)+shape[0]+l.text.slice(offset);
          boxes.splice(k+1,0,shape);
          l.rect=bounds(l.rect,shape.slice(1));
          (l.bitmapRects??=[]).push(shape.slice(1));
        }
      }
      // A single italic symbol between two regular words can have an
      // incorrect advance in the reader. The actual two spaces, baseline,
      // font transition and all three literal glyphs must agree.
      if(variable && /\p{Ll}{3}/u.test(l.text)){
        const cuts=[];
        for(const m of l.text.matchAll(/(\p{Ll})\s+([A-Za-zα-ω])(?=([a-z])[a-z]+\b)/gu)){
          const at=m.index+m[0].length-1,k=locate(l,at);
          if(k<1 || k+1>=boxes.length)continue;
          const [a,b,c]=boxes.slice(k-1,k+2).map(g=>printed(g,em));
          if(a?.[0]!==m[1] || b?.[0]!==m[2] || c?.[0]!==m[3] ||
              a[5]!==c[5] || !ink.faces[a[5]] || italic(ink.faces[a[5]]) || !italic(ink.faces[b[5]]) ||
              Math.abs(b[2]-a[2])>.08*em || Math.abs(c[2]-a[2])>.08*em ||
              b[1]-a[3]<.16*em || b[1]-a[3]>.84*em || c[1]-b[3]<.19*em || c[1]-b[3]>.84*em)continue;
          if(boxes[k-1][0]===a[0] && boxes[k][0]===b[0] && boxes[k+1][0]===c[0])cuts.push(at+1);
        }
        for(const i of cuts.reverse())l.text=l.text.slice(0,i)+" "+l.text.slice(i);
      }
      if(!short.length || !l.text.includes("<sub>"))continue;
      // A signed asymmetric uncertainty is a stack of two independent
      // rows. The upper sign needs a printed + and its actual slot. The
      // lower sign needs its own recognised stroke, not a symmetry guess.
      for(const m of Array.from(l.text.matchAll(/(\d)<sub>(\d+)<\/sub><sup>([A-Za-z+])(\d+)<\/sup>/g)).reverse()){
        const k=locate(l,m.index);
        if(k<0 || boxes[k]?.[0]!==m[1])continue;
        const stack=boxes.slice(k+1,k+2+m[2].length+m[4].length);
        const top=stack.filter(g=>g[0]===m[3]);
        if(top.length!==1 || stack.length!==1+m[2].length+m[4].length)continue;
        const upper=stack.filter(g=>g!==top[0] && Math.abs(g[2]-top[0][2])<.18*em);
        const lower=stack.filter(g=>g[2]-top[0][2]>.35*em && g[2]-top[0][2]<.9*em);
        if(upper.map(g=>g[0]).join("")!==m[4] || lower.map(g=>g[0]).join("")!==m[2] ||
            Math.abs(upper[0][1]-lower[0][1])>.13*em || stack.some(g=>g[4]-g[2]>.88*em))continue;
        const plus=printed(top[0],.7*em),minus=stroke(boxes[k][3],lower[0],em);
        if(plus?.[0]!=="+" || plus[6]!==43 || Math.abs(plus[3]-upper[0][1])>.15*em ||
            minus?.[0]!=="−" || Math.abs(plus[1]-minus[1])>.18*em)continue;
        const value=m[1]+"<sub>−"+m[2]+"</sub><sup>+"+m[4]+"</sup>";
        l.text=l.text.slice(0,m.index)+value+l.text.slice(m.index+m[0].length);
        boxes.splice(k+1,stack.length,minus,...lower,["+",plus[1],top[0][2],plus[3],top[0][4]],...upper);
        consumeRule(l,minus.slice(1));
      }
      for(const m of l.text.matchAll(/(\p{L})\s*<sub>(\p{L}{1,4})<\/sub>\s*<sub>(\p{L}{1,9})<\/sub>/gu)){
        const k=locate(l,m.index),at=k+1+m[2].length;
        if(k<0 || boxes.slice(k,at+m[3].length).map(g=>g[0]).join("")!==m[1]+m[2]+m[3])continue;
        const left=boxes[at-1],right=boxes[at];
        if(Math.abs(left[2]-right[2])>.09*em || Math.abs(left[4]-right[4])>.09*em ||
            left[4]-left[2]>.88*em || left[2]-boxes[k][2]<.15*em)continue;
        const mark=stroke(left[3],right,em);
        if(!mark)continue;
        const value=m[1]+"<sub>"+m[2]+"−"+m[3]+"</sub>";
        if(mark[0]==="−")witness.add(value);
        const end=at+m[3].length,tail=boxes[end],suffix=l.text.slice(m.index+m[0].length);
        const gap=tail?.[1]-boxes[end-1][3];
        const space=/^[a-z]{2,}\b/.test(suffix) && tail?.[0]===suffix[0] &&
          gap>.2*em && gap<.85*em && printed(tail,em)?.[0]===suffix[0];
        pairs.push({l,at,m,mark,value,space});
      }
    }
    for(const {l,at,m,mark,value,space}of pairs.reverse()){
      // For an unnamed dash we additionally require the same full index
      // with a named minus elsewhere on this very page.
      if(!witness.has(value))continue;
      l.text=l.text.slice(0,m.index)+value+(space?" ":"")+l.text.slice(m.index+m[0].length);
      l.glyphBoxes.splice(at,0,["−",...mark.slice(1)]);
      consumeRule(l,mark.slice(1));
    }
  }

  // PDF form bounds are local printed evidence. A display needs an
  // independently recognizable number and mathematical ink. Assign each
  // label at most once, taking the closest compatible frame rather than
  // using a page-wide band that could consume neighbouring prose.
  function framedRows(lines,ink,width){
    const frames=ink?.frames||[],tags=[],pairs=[],owned=new Set(),joined=new Map();
    const middle=r=>(r[1]+r[3])/2;
    const free=l=>l && !l.ocr && !l.identifier && !l.rotation && !l.contentsEntry;
    const inside=(g,r)=>g[1]>=r[0]-.55 && g[1]<r[2] && (g[2]+g[4])/2>=r[1]-.25 && (g[2]+g[4])/2<=r[3]+.35;
    for(const [i,l]of lines.entries()){
      if(!free(l))continue;
      if(l.rect[0]>.31*width && l.size>=4 && /^\s*[\(（]/u.test(l.text) &&
          globalThis.FulltextScience?.tag?.(l.text))tags.push(l);
      const b=lines[i+1];
      if(!free(b) || l.tableCell || b.tableCell || owned.has(l))continue;
      const result=restoredUnit(l,b)||indexPair(l,b);
      if(result){joined.set(l,[result]);owned.add(l);owned.add(b);}
    }
    for(const r of frames){
      if(!r || r[2]-r[0]<12 || r[3]-r[1]<4 || r[3]-r[1]>105)continue;
      const rows=lines.filter(l=>l.rect[0]<r[2] && l.rect[2]>r[0] && l.rect[1]<r[3] && l.rect[3]>r[1] &&
        l.glyphBoxes?.some(g=>inside(g,r)));
      if(!rows.length || rows.some(l=>!free(l)||owned.has(l)))continue;
      const em=Math.max(...rows.map(l=>l.size));
      const contained=rows.every(l=>l.rect[0]>=r[0]-.23*em && l.rect[2]<=r[2]+.23*em);
      if(!contained){
        if(rows.length>1 && rows.length<12 && r[3]-r[1]<=em*2.2 && rows.every((l,j)=>
            !l.tableCell && l===lines[lines.indexOf(rows[0])+j])){
          const fixed=stitchedEquality(rows,r)||inlineProduct(rows,r,ink);
          let split=fixed?[fixed]:retainFrame(rows,r);
          if(split && !fixed){
            const fraction=embeddedQuotient(rows,split,r,ink);
            if(fraction)split=[fraction];
          }
          if(split){
            joined.set(rows[0],split);
            for(const l of rows)owned.add(l);
          }
        }
        continue;
      }
      const exposure=rows.filter(l=>/[=≈≜<>≤≥→↔∑∫∏∂]|<su[bp]>/u.test(l.text)).length;
      if(!exposure && !(rows.length>=4 && rows.some(l=>l.size<.8*em)))continue;
      for(const tag of tags){
        const dx=tag.rect[0]-r[2],ym=middle(tag.rect),gap=Math.max(0,r[1]-ym,ym-r[3]);
        const full=tag.rect[0]-r[0]>.54*width && r[2]<.58*width;
        if(dx<-.4*em || full && (!/^\([A-Z]\.?\d+\)$/i.test(tag.text) ||
            lines.some(l=>l!==tag && l.rect[0]>r[2]+em && l.rect[2]<tag.rect[0]+em &&
              middle(l.rect)>=r[1] && middle(l.rect)<=r[3] && /\p{L}/u.test(l.text))) ||
            gap>2.55*em || tag.rect[0]<r[0]+2*em || rows.includes(tag))continue;
        const reaction=/^\(\s*[A-Z]-\d+\s*\)$/i.test(tag.text) &&
          rows.some(l=>/[→⇌↔⇄⇆]/u.test(l.text) ||
            /<sub>/.test(l.text) && /(?:\bwt\.?\s*%|\((?:s|dis|l|g|aq)\))/i.test(plain(l.text)));
        if(ym<r[1]-.62*em)continue;
        if(rows.some(l=>/^<sup>\d{1,3}<\/sup>\s+[A-Z]/.test(l.text) ||
            (plain(l.text).match(/\b[a-z]{3,}\b/gi)||[]).length>=10))continue;
        if(!reaction && rows.some(l=>(plain(l.text).match(/\b[a-z]{3,}\b/gi)||[]).length>=3 ||
            /\b(?:is|are|were|was|can|the)\s+[a-z]{3}/i.test(plain(l.text))))continue;
        pairs.push({r,tag,rows,rank:gap+.08*Math.abs(ym-middle(r))+.003*Math.max(0,dx)});
      }
    }
    const used=new Set();
    for(const {tag,rows}of pairs.sort((a,b)=>a.rank-b.rank)){
      if(used.has(tag) || rows.some(l=>owned.has(l)))continue;
      used.add(tag);
      for(const line of [tag,...rows]){
        line.equation=true;
        line.frameEquation=true;
        owned.add(line);
      }
    }
    // A native, unframed reaction can use a separate R-style number.
    // Require an actual arrow and a tightly aligned formula on its left.
    for(const tag of tags){
      if(used.has(tag) || !/^\(\s*[A-Z]-\d+\s*\)$/i.test(tag.text))continue;
      const candidates=lines.filter(l=>free(l) && !owned.has(l) && !l.tableCell &&
        l.rect[2]<tag.rect[0] && tag.rect[0]-l.rect[0]<.55*width &&
        Math.abs(middle(l.rect)-middle(tag.rect))<.36*tag.size &&
        /[→⇌↔⇄]/u.test(l.text) && (plain(l.text).match(/[a-z]{4,}/gu)||[]).length<2);
      if(candidates.length===1)for(const l of [tag,...candidates])l.frameEquation=l.equation=true;
    }
    const result=lines.flatMap(l=>joined.get(l)||(!owned.has(l)||l.frameEquation?[l]:[]));
    inlineBases(result,ink);
    inlineSlots(result,ink);
    return result;
  }

  // A set of small, raised letters can tie several address rows to a
  // byline even when an institution has been abbreviated beyond recognition.
  // Do not apply this inference to author biographies or unpaired notes.
  function affiliationLabels(lines,height,captions){
    for(const [i,byline]of lines.entries()){
      if(!byline.identifier || byline.rotation || byline.biography ||
         byline.rect[1]>.45*height || !byline.text.includes("<sup>"))continue;
      const ids=new Set([...byline.text.matchAll(/<sup>([a-z](?:\s*[,，]\s*[a-z])*)[∗*†‡]*<\/sup>/gu)]
        .flatMap(m=>m[1].split(/\s*[,，]\s*/)));
      if(ids.size<2 || (plain(byline.text).match(/\b[A-Z]\.\s*[-\p{Lu}]/gu)||[]).length<2)continue;
      let prior=byline;
      const assignments=new Map();
      for(const line of lines.slice(i+1,i+1+Math.min(16,ids.size))){
        const label=/^<sup>([a-z])<\/sup>\s*(?=\p{Lu})/u.exec(line.text)?.[1];
        if(!ids.has(label) || assignments.has(label) || line.rotation || line.biography || line.ocr ||
           captions?.has(line) || line.rect[1]<prior.rect[1]+line.size*.48 ||
           line.rect[1]>prior.rect[3]+line.size*1.6 || Math.abs(byline.rect[0]-line.rect[0])>line.size ||
           line.size>.9*byline.size || !/,.+,/.test(line.text) ||
           !/(?:\b\d{4,6}\b|universit|institut|depart[a-z]+|laborator|research cent)/iu.test(line.text) ||
           /\b(?:were|was|has|have|we|works?|obtained|received)\b/i.test(line.text))break;
        assignments.set(label,line);
        prior=line;
      }
      if(assignments.size!==ids.size)continue;
      for(const line of assignments.values())line.identifier=true;
    }
  }

  // A symbol catalogue is often laid out as an unruled, two-column table.
  // A detector may call it a bibliography. Require geometric evidence for
  // BOTH the symbol and description columns, and keep introductory prose.
  // The optional layout model is not required for a ruled glossary.
  // Independent horizontal borders, a heading, a real gutter (if any)
  // and repeated aligned key/definition pairs must all agree. A loose
  // list of definitions is prose and has no such hard end boundary.
  function glossaryFrames(title,lines,marks){
    if(!(title.bold || title.printBold) || !marks?.length)return [];
    const em=title.size,[left,top]=title.rect;
    const bars=marks.filter(([c,x,t,r,b])=>/^(?:\?|bar|cap|frac)$/u.test(c) &&
      r-x>18*em && b>t && b-t<.09*em && x<=left+.16*em && left-x<2.7*em);
    const leading=bars.filter(v=>top-v[4]>.18*em && top-v[4]<2*em);
    if(leading.length!==1)return [];
    const [,x,,r,y]=leading[0],width=r-x;
    const trailing=bars.filter(v=>v[2]>top && Math.abs(v[1]-x)<.12*em && Math.abs(v[3]-r)<.12*em)
      .sort((a,b)=>a[2]-b[2]);
    const bottom=trailing[0]?.[2];
    if(!(bottom>top+10*em && bottom<y+84*em))return [];
    const rows=lines.filter(l=>l!==title && l.rect[0]>=x-.2*em && l.rect[2]<=r+.2*em &&
      l.rect[1]>=y && l.rect[3]<=bottom);
    if(rows.length<12 || rows.some(l=>l.rotation || l.ocr || l.contentsEntry ||
       /^(\d+(?:\.\d+)*[. ]+)?[A-Z][a-z]{3,}\s+[a-z]{2,}/u.test(plain(l.text)) &&
       (l.bold || l.printBold)))return [];
    const mid=(x+r)/2;
    if(width<42*em)return [[left-.55*em,y,r,bottom]];
    if(rows.some(l=>l.rect[0]<mid+.18*em && l.rect[2]>mid-.18*em))return [];
    const right=rows.filter(l=>l.rect[0]>mid);
    if(right.length<12)return [];
    const origin=Math.min(...right.map(l=>l.rect[0]));
    if(origin>mid+2.8*em || Math.abs((origin-mid)-(left-x))>.8*em)return [];
    return [[left-.55*em,y,mid,bottom],[origin-.55*em,y,r,bottom]];
  }

  function splitGlossaryHtml(html,glyphBoxes,splitIdx){
    const targetChars=glyphBoxes.slice(0,splitIdx)
      .reduce((n,g)=>n+String(g?.[0]||"").normalize("NFKC").replace(/\s+/gu,"").length,0);
    const tokens=html.match(/<\/?su[bp]>|[^<]/gu)||[];
    const left=[],right=[];
    let active=null,pos=0,inRight=false,outsideScript=false;
    for(const tok of tokens){
      if(tok==="<sub>"||tok==="<sup>"){
        active=tok;
        (inRight?right:left).push(tok);
      }else if(tok==="</sub>"||tok==="</sup>"){
        (inRight?right:left).push(tok);
        active=null;
      }else{
        if(!inRight && !/\s/u.test(tok) && pos>=targetChars){
          outsideScript=!active;
          if(active){
            left.push("</"+active.slice(1));
            right.push(active);
          }
          inRight=true;
        }
        (inRight?right:left).push(tok);
        if(!/\s/u.test(tok))pos++;
      }
    }
    const clean=s=>s.replace(/<(su[bp])>\s*<\/\1>/giu,"").trim();
    return {leftHtml:clean(left.join("")),rightHtml:clean(right.join("")),outsideScript};
  }

  function symbolTable(lines,regions,cells,refs,marks){
    const title=lines.find(l=>!locked(l,cells,refs) &&
      /^(?:nomenclature|notation|(?:list of )?(?:symbols|abbreviations)(?: and (?:symbols|abbreviations))?)\s*[:.]?$/iu.test(plain(l.text)));
    if(!title)return;
    const em=title.size,center=l=>(l.rect[1]+l.rect[3])/2;
    const covers=(r,l)=>l.rect[0]>=r[0]-em*.4 && l.rect[2]<=r[2]+em*.4 &&
      center(l)>=r[1] && center(l)<=r[3];
    let candidates=(regions||[]).filter(v=>/^(?:reference|table|text)$/.test(v.role) &&
      v.score>=.52 && v.rect && v.rect[2]-v.rect[0]>14*em && v.rect[3]-v.rect[1]>6*em);
    let first=candidates.find(v=>covers(v.rect,title) && title.rect[1]<v.rect[1]+2*em);
    if(!first){
      const native=marks?.length ? glossaryFrames(title,lines,marks) : title.glossaryFrames||[];
      candidates=native.map(rect=>({rect,native:true}));
      first=candidates[0];
    }
    if(!first)return;
    const verified=[];
    for(const section of candidates){
      const r=section.rect;
      if(section!==first && (Math.abs(r[1]-first.rect[1])>em*1.6 || Math.abs(r[3]-first.rect[3])>em*3 ||
         r[0]<first.rect[2]-em || r[0]-first.rect[2]>em*7))continue;
      const rows=lines.filter(l=>l!==title && !l.rotation && !l.identifier && !l.ocr && !refs.has(l) && covers(r,l));
      const key=l=>l.rect[0]<r[0]+1.12*em && l.rect[2]-l.rect[0]<em*6 && l.size>=.75*em &&
        !/\b[a-z]{3,}\s+[a-z]{3,}\b/iu.test(plain(l.text)) &&
        !/^[a-z]{4,}$/iu.test(plain(l.text)) && !/^\[?\d+[.)\]]/.test(plain(l.text));
      const keys=rows.filter(key),definitions=rows.filter(l=>l.rect[0]>r[0]+2*em &&
        l.rect[0]<r[0]+7.5*em && /[a-z]{3}/i.test(l.text) && l.size>=em*.8);
      if(keys.length<6 || definitions.length<5 || !definitions.some(l=>definitions.filter(other=>
          Math.abs(l.rect[0]-other.rect[0])<em*.36).length>=5))continue;
      const paired=keys.filter(k=>definitions.some(d=>Math.abs(center(d)-center(k))<.65*em &&
        d.rect[0]>k.rect[2]-.1*em) || rows.some(d=>d!==k && d.rect[2]>k.rect[2]+em*4 &&
          Math.abs(center(d)-center(k))<.65*em && /^<su[bp]>/.test(d.text) && /[a-z]{3}/i.test(d.text)));
      if(paired.length<4)continue;
      const merged=rows.filter(l=>l.rect[0]<r[0]+1.12*em && l.rect[2]>r[0]+7.5*em &&
        Array.isArray(l.glyphBoxes) && l.glyphBoxes.some((g,k)=>k && g[1]-l.glyphBoxes[k-1][3]>=em*.4 && /^[A-Z]/.test(g[0])));
      const top=section===first?Math.min(...paired.map(l=>l.rect[1]),...merged.map(l=>l.rect[1]))-.38*em:r[1];
      if(section.native && (r[3]-Math.max(...definitions.map(l=>l.rect[3]))>5*em ||
          rows.some(l=>l.rect[1]>=top && l.rect[0]<r[0]+1.8*em &&
            /^[A-Za-z]{3,}\s+[a-z]{3,}\s+[a-z]{2,}\b/.test(plain(l.text)))))continue;
      verified.push({section,rows:rows.filter(l=>center(l)>=top),definitions});
    }
    if(!verified.some(v=>v.section===first) || first.native && verified.length!==candidates.length)return;
    // Revalidate the same coordinates against a later OCR pass. Keep no
    // row identities or global page state between those two passes.
    if(first.native && Object.isExtensible(title))Object.defineProperty(title,"glossaryFrames",
      {value:candidates.map(v=>v.rect),configurable:true});
    title.nomenclatureCaption=true;
    title.noExpand=true;
    const end=Math.min(...verified.find(v=>v.section===first).rows.map(l=>l.rect[1]));
    for(const row of lines)if(row!==title && !row.identifier && covers(first.rect,row) &&
        row.rect[1]>=title.rect[3] && row.rect[3]<end && row.rect[1]<title.rect[3]+em*5)
      row.nomenclatureCaption=true;
    let nextGroup=1;
    const boxOf=gs=>gs.map(g=>[g[1],g[2],g[3],g[4]]).reduce(bounds);
    for(const part of verified){
      let bestCluster=[];
      for(const d of part.definitions){
        const peers=part.definitions.filter(o=>Math.abs(o.rect[0]-d.rect[0])<em*.36);
        if(peers.length>bestCluster.length)bestCluster=peers;
      }
      if(bestCluster.length<5){
        for(const row of part.rows){row.nomenclature=true;cells.add(row);}
        continue;
      }
      const xs=bestCluster.map(d=>d.rect[0]).sort((a,b)=>a-b);
      const defX=xs[Math.floor(xs.length/2)];
      const sectionRight=Math.max(part.section.rect[2],...part.rows.map(l=>l.rect[2]));
      const syms=[],defLines=[];
      for(const row of part.rows){
        delete row.nomenclatureDef;
        delete row.nomenclatureGroup;
        delete row.nomenclatureRight;
        const rowEm=row.size||em;
        if(row.rect[0]>=defX-rowEm*.36 && /[A-Za-z]{2,}|\d|\[/.test(plain(row.text))){
          defLines.push(row);
        }else if(row.rect[2]<=defX+rowEm*2.5){
          row.nomenclature=true;
          cells.add(row);
          syms.push(row);
        }else{
          let split=false;
          const gb=row.glyphBoxes;
          if(Array.isArray(gb) && gb.length>=4){
            for(let k=0;k<gb.length-1;k++){
              const g0=gb[k],g1=gb[k+1],gap=g1[1]-g0[3];
              const onTab=Math.abs(g1[1]-defX)<=rowEm*.36 && gap>=rowEm*.18;
              const pastTab=g1[1]>defX+rowEm*.36 && gap>=rowEm*.40;
              if(!onTab && !pastTab)continue;
              const {leftHtml,rightHtml,outsideScript}=splitGlossaryHtml(row.text,gb,k+1);
              if(outsideScript && leftHtml && /^[A-Z][a-z]{2,}\b/.test(plain(rightHtml))){
                const sBoxes=gb.slice(0,k+1),dBoxes=gb.slice(k+1);
                const sRect=boxOf(sBoxes),dRect=boxOf(dBoxes);
                const symLine={...row,text:leftHtml,glyphBoxes:sBoxes,rect:sRect,nomenclature:true,
                  bitmapRects:(row.bitmapRects||[]).filter(b=>b[0]<dRect[0]-1),
                  ruleRects:(row.ruleRects||[]).filter(b=>b[0]<dRect[0]-1)};
                const defLine={...row,text:rightHtml,glyphBoxes:dBoxes,rect:dRect,nomenclature:false,_hasSym:true,
                  bitmapRects:(row.bitmapRects||[]).filter(b=>b[0]>=dRect[0]-1),
                  ruleRects:(row.ruleRects||[]).filter(b=>b[0]>=dRect[0]-1)};
                const idx=lines.indexOf(row);
                if(idx>=0)lines.splice(idx,1,symLine,defLine);
                cells.add(symLine);
                syms.push(symLine);
                defLines.push(defLine);
                split=true;
                break;
              }
            }
          }
          if(!split){
            row.nomenclature=true;
            cells.add(row);
            syms.push(row);
          }
        }
      }
      defLines.sort((a,b)=>a.rect[1]-b.rect[1]);
      const colW=Math.max(1,sectionRight-defX);
      let prevDef=null,curGroup=0;
      for(const d of defLines){
        const hasSym=!!d._hasSym || syms.some(s=>Math.abs(center(s)-center(d))<.62*(d.size||em));
        delete d._hasSym;
        const prevPlain=prevDef?plain(prevDef.text).trim():"";
        const curPlain=plain(d.text).trim();
        const shortPrev=!!prevDef && (prevDef.rect[2]-defX)<colW*.68 &&
          !/(?:[-‐/(]|\b(?:in|of|at|to|by|for|and|or|with|the|a|an|given|pure|that))$/i.test(prevPlain);
        const capStart=/^[A-Z][a-z]{2,}\b/.test(curPlain) && !/^Henry\b/.test(curPlain);
        if(!curGroup || hasSym || (shortPrev && capStart))curGroup=nextGroup++;
        d.nomenclatureDef=true;
        d.nomenclatureCaption=true;
        d.nomenclatureGroup=curGroup;
        d.nomenclatureRight=sectionRight;
        prevDef=d;
      }
    }
  }
  // A journal may paint a large symbol and a smaller centred letter
  // separately, then place a heading on the same baseline. The letter
  // belongs to the icon. Keep both its ink and its backing glyph intact.
  function afterBadge(line,prev,cells,refs) {
    if(!prev || locked(line,cells,refs) || !/^[*●■◆★✱]$/u.test(plain(prev.text)) ||
       !/^[A-Z]\s+[A-Z][a-z]{2,}/.test(line.text) || !line.glyphBoxes?.length)return line;
    const [initial,first,...tail]=line.glyphBoxes;
    const [x,y,r,b]=prev.rect;
    if(!first || initial[0]!==line.text[0] || initial[1]<x || initial[3]>r ||
       initial[2]<y || initial[4]>b || initial[4]-initial[2]>.86*line.size ||
       first[1]<r+.12*line.size || first[1]-initial[3]<.5*line.size ||
       first[2]>b || first[4]<y || r-x>line.size*2)return line;
    return {...line,text:line.text.replace(/^[A-Z]\s+/,""),
      rect:[first[1],...line.rect.slice(1)],glyphBoxes:[first,...tail]};
  }
  // Typesetters sometimes place an entire logarithm argument over its
  // base. Reading that upper row as a single superscript flattens pairs
  // of indices drawn at the same x. Recover their *local* baselines and
  // write the parenthesized argument after the log base, as one formula.
  function stackedLog(line,cells,refs) {
    if(!line.text.includes("<sup>(") || !line.glyphBoxes?.length || locked(line,cells,refs))return line;
    const pattern=/(?<![A-Za-z])log\s*<sub>(\d{1,3})<\/sub>\s*<sup>\(([A-Za-zα-ωΑ-Ω]\d{2,6})\/([A-Za-zα-ωΑ-Ω]\d{2,6})\)<\/sup>/giu;
    const cellsOf=line.glyphBoxes;
    const text=line.text.replace(pattern,(original,base,a,b)=>{
      const token="("+a+"/"+b+")";
      const hits=[];
      for(let i=0;i+token.length<=cellsOf.length;i++){
        if(cellsOf[i][0]!=="(")continue;
        const g=cellsOf.slice(i,i+token.length);
        if(g.map(c=>c[0]).join("")===token)hits.push(g);
      }
      if(hits.length!==1)return original;
      const g=hits[0],size=line.size;
      const term=row=>{
        const [letter,...digits]=row;
        const middle=box=>(box[2]+box[4])/2;
        const moved=digits.map(box=>({box,dy:(middle(box)-middle(letter))/size}));
        const high=moved.filter(c=>c.dy<-.12 && c.dy>-.58).map(c=>c.box);
        const low=moved.filter(c=>c.dy>.09 && c.dy<.5).map(c=>c.box);
        if(!high.length || !low.length || high.length+low.length!==digits.length ||
           Math.abs(high[0][1]-low[0][1])>.14*size ||
           Math.abs(letter[3]-low[0][1])>.25*size)return;
        for(const band of [high,low]){
          if(band.some((c,j)=>Math.abs(middle(c)-middle(band[0]))>.09*size ||
             (j && Math.abs(c[1]-band[j-1][3])>.16*size)))return;
        }
        const digitsOf=band=>band.map(c=>c[0]).join("");
        return letter[0]+"<sub>"+digitsOf(low)+"</sub><sup>"+digitsOf(high)+"</sup>";
      };
      const numerator=term(g.slice(1,1+a.length));
      const denominator=term(g.slice(2+a.length,-1));
      return numerator && denominator
        ? "log<sub>"+base+"</sub>("+numerator+"/"+denominator+")" : original;
    });
    return text===line.text ? line : {...line,text};
  }

  function reunite(parts,text){
    const first=parts[0],last=parts.at(-1);
    return {...first,text,rect:parts.map(l=>l.rect).reduce(bounds),
      paragraphEnd:last.paragraphEnd,dehyphenate:last.dehyphenate,
      equation:false,inlineStack:true,proseTail:true,
      glyphBoxes:parts.flatMap(l=>l.glyphBoxes||[]),
      bitmapRects:parts.flatMap(l=>l.bitmapRects||[]),ruleRects:parts.flatMap(l=>l.ruleRects||[])};
  }

  // Older TeX PDFs draw a radical as a hook plus several identical
  // extension glyphs. Verify the roof and *all* operands geometrically.
  // A literal "ffi" ligature, or a freestanding radical, is not enough.
  function inlineRoot(lines,i,cells,refs){
    const a=lines[i],em=a.size;
    if(!a.glyphBoxes?.length || !/[a-z]{3,}\s/.test(plain(a.text)))return;
    const roof=/(?:ffi){2,}$/;
    const integrated=roof.test(a.text);
    const component=integrated && /\b(?:Re|Im)\s*(?:ffi){2,}$/.test(a.text);
    if(!component && !/[=≈]/.test(a.text))return;
    const head=integrated?a:lines[i+1];
    if(!head || !roof.test(head.text))return;
    const bar=head.glyphBoxes?.filter(g=>g[0]==="ffi");
    if(!bar || bar.length<2 || !integrated && !/^(?:ffi)+$/.test(head.text))return;
    const x=bar[0][1],end=bar.at(-1)[3],top=bar[0][2];
    if(bar.some((g,j)=>Math.abs(g[2]-top)>em*.16 || j && Math.abs(g[1]-bar[j-1][3])>em*.25))return;
    for(const stacked of [false,true]){
      const j=i+(integrated?1:2),num=lines[j],den=stacked?lines[j+1]:null;
      const k=j+(stacked?2:1),hook=lines[k],b=lines[k+1];
      if(!b || !/^[pqr√]$/.test(hook.text) || !(/^[.,;:)]/.test(b.text) || component && /^[a-z]{3,}\b/.test(b.text)) ||
         !/[a-z]{3,}/i.test(plain(b.text)) || Math.abs(hook.rect[1]-top)>.22*em ||
         Math.abs(hook.rect[2]-x)>.25*em || Math.abs(end-b.rect[0])>(component ? .8 : .45)*em ||
         Math.abs(a.rect[3]-b.rect[3])>em*.62)continue;
      const parts=lines.slice(i,k+2),base=a.glyphBoxes.filter(g=>g[0]!=="ffi").at(-1);
      if(!base || Math.abs(base[3]-hook.rect[0])>(component ? .9 : .45)*em ||
         parts.some(l=>locked(l,cells,refs) || !l.glyphBoxes?.length))continue;
      const operands=stacked?[num,den]:[num];
      if(operands.some(l=>l.rect[0]<x-em*.27 || l.rect[2]>end+em*.27 ||
          l.rect[1]<top+em*.18 || l.rect[3]>top+em*3.4 || !/^[\p{L}\d′″+−·×^().\s-]+$/u.test(plain(l.text)) ||
          /[a-z]{4,}/.test(plain(l.text))))continue;
      if(stacked && (den.rect[1]-num.rect[1]<em*.58 || den.rect[1]-num.rect[3]>em*.6 ||
          Math.abs(num.rect[0]+num.rect[2]-den.rect[0]-den.rect[2])>em*.7))continue;
      const arg=stacked?num.text+"/("+den.text+")":num.text;
      const prefix=a.text.replace(roof,"").trimEnd();
      return {line:reunite(parts,prefix+"√("+arg+")"+(/^[a-z]/.test(b.text)?" ":"")+b.text),end:k+1};
    }
  }

  // Some justified lines are split at every large space. Only bridge
  // uniform gaps across a prose list containing a subscripted compound.
  // A PDF may paint a complete row of indexed variables in alternating
  // font runs: the first subscript arrives with the next base, the next
  // with a conjunction, etc. Reconstruct a series only if every slot
  // belongs to a repeated base and both sides account for all glyphs.
  function indexSeries(lines,i,cells,refs){
    const a=lines[i];
    if(!/[Α-Ω]/u.test(a.text) || locked(a,cells,refs) || a.inlineKept || !a.glyphBoxes?.length)return;
    const start=/(?:(?:<sup>([a-z\d])<\/sup>|(?<!\p{L})([a-z\d]))\s*)?([Α-Ω])\s*(?:<sup>)?[A-Z][a-z]?(?:,[A-Z][a-z]?){0,3}(?:<\/sup>)?$/u.exec(a.text);
    if(!start)return;
    const left=a.text.slice(0,start.index),prefix=start[1]||start[2]||"",symbol=start[3];
    const offset=plain(left).replace(/\s/g,"").length;
    const anchor=a.glyphBoxes[offset+prefix.length];
    if(anchor?.[0]!==symbol)return;
    const height=g=>g[4]-g[2],mid=g=>(g[4]+g[2])/2;
    const h=height(anchor),parts=[a];
    if(!(h>3) || h>2*a.size || h<a.size*.85)return;
    let edge=a.rect[2];
    for(let j=i+1;j<Math.min(lines.length,i+9);j++){
      const l=lines[j],r=l.rect;
      if(locked(l,cells,refs) || !l.glyphBoxes?.length || l.inlineKept ||
         Math.abs((r[1]+r[3])/2-mid(anchor))>.53*h || r[0]-edge>h ||
         r[0]<anchor[3]-.1*h || r[2]<r[0] || r[3]-r[1]>1.55*h)break;
      parts.push(l);
      edge=Math.max(edge,r[2]);
    }
    if(parts.length<2 || !parts.slice(1).some(l=>l.text.includes(symbol)))return;
    const end=parts.at(-1);
    const right=/^(?:<sub>[A-Z]<\/sub>\s+)?([a-z]{2,}\s+[a-z].+)$/u.exec(end.text)?.[1]||"";
    if(!/[a-z]{4}/.test(left+right) || right.includes(symbol))return;
    const compact=text=>plain(text).replace(/\s/g,"");
    const letters=q=>q.map(v=>v[0]).join("");
    // The text extractor attaches a lower index before an upper index,
    // but the PDF may have painted those two runs in the opposite order.
    if(parts.some(l=>{
      const printed=letters(l.glyphBoxes);
      return printed!==compact(l.text) && printed!==compact(l.text.replace(
        /<sub>([^<>]+)<\/sub>\s*<sup>([^<>]+)<\/sup>/gu,"$2$1"));
    }))return;
    const raw=parts.flatMap(l=>l.glyphBoxes),n=compact(right).length;
    if(n && letters(raw.slice(-n))!==compact(right))return;
    const g=raw.slice(offset,raw.length-n),out=[],slots=[];
    const script=(v,base)=>FulltextText.scriptKind(v[0],height(v)/h,(mid(v)-mid(base))/h);
    let p=0,sub,firstHigh;
    while(p<g.length && out.length<6){
      const lead=prefix && g[p++],base=g[p++];
      if(base?.[0]!==symbol || Math.abs(height(base)-h)>.08*h || Math.abs(mid(base)-mid(anchor))>.1*h ||
          lead && (script(lead,base)!=="sup" || Math.abs(lead[3]-base[1])>.16*h ||
            lead[0]!==(/\d/.test(prefix)?String(+prefix+out.length):prefix)))return;
      const high=[];
      while(g[p] && script(g[p],base)==="sup")high.push(g[p++]);
      const low=g[p++],species=letters(high);
      if(!low || !/^[A-Z]$/.test(low[0]) || script(low,base)!=="sub" || sub && sub!==low[0] ||
          !/^[A-Z][a-z]?(?:,[A-Z][a-z]?){0,3}$/.test(species) ||
          !species.split(",").every(t=>FulltextText.isElementSymbol(t)) ||
          Math.abs(high[0][1]-base[3])>.16*h || Math.abs(low[1]-high[0][1])>.12*h ||
          high.some((x,j)=>x[4]>low[2]+.04*h || Math.abs(mid(x)-mid(high[0]))>.08*h ||
            j && Math.abs(x[1]-high[j-1][3])>.1*h))return;
      if(firstHigh && /\d/.test(prefix) && species!==firstHigh)return;
      firstHigh??=species;
      sub=low[0];
      const term=(lead?"<sup>"+lead[0]+"</sup>":"")+symbol+"<sub>"+sub+"</sub><sup>"+species+"</sup>";
      slots.push(...(lead?[lead]:[]),base,low,...high);
      const glue=p===g.length ? "" : /^(?:,|and|or)/u.exec(letters(g.slice(p,p+3)))?.[0];
      if(glue===undefined)return;
      const bridge=g.slice(p,p+glue.length);
      if(bridge.some(v=>mid(v)<mid(base)-.08*h || mid(v)>mid(base)+.4*h) ||
          glue && (bridge[0][1]<high.at(-1)[3]-.06*h || bridge[0][1]>high.at(-1)[3]+h ||
            !g[p+glue.length] || Math.abs(g[p+glue.length][1]-bridge.at(-1)[3])>h))return;
      slots.push(...bridge);
      out.push(term+(glue===","?", ":glue?" "+glue+" ":""));
      p+=glue.length;
    }
    if(p!==g.length || out.length<2 || !out.some(t=>/ (?:or|and) $/.test(t)))return;
    const text=left+out.join("")+(right?" "+right:"");
    if(compact(text).length!==raw.length)return;
    const line=reunite(parts,text);
    line.glyphBoxes=[...raw.slice(0,offset),...slots,...raw.slice(raw.length-n)];
    line.size=left?a.size:end.size;
    line.paragraphEnd=/[.!?]$/.test(text);
    const previous=!left && +prefix>0 && "<sup>"+(+prefix-1)+"</sup>"+symbol+
      "<sub>"+sub+"</sub><sup>"+firstHigh+"</sup>";
    return {line,end:i+parts.length-1,previous};
  }

  function spacedList(lines,i,cells,refs){
    const a=lines[i],em=a.size;
    if(!/^[a-z]{3,}$/.test(a.text) || locked(a,cells,refs))return;
    const parts=[a];let gap;
    for(let j=i+1;j<lines.length && j<i+10;j++){
      const b=lines[j],dx=b.rect[0]-parts.at(-1).rect[2];
      if(locked(b,cells,refs) || Math.abs(b.size-em)>.1*em ||
         Math.abs(b.rect[1]-a.rect[1])>.22*em || Math.abs(b.rect[3]-a.rect[3])>.3*em ||
         dx<1.1*em || dx>4.2*em || gap!=null && Math.abs(dx-gap)>.2*em ||
         !/^(?:[a-z]{2,}\.?|[A-Za-z\d().,]+)$/.test(plain(b.text)))break;
      gap??=dx;parts.push(b);
    }
    if(parts.length<4 || !/^(?:and|or)$/.test(parts.at(-1).text) ||
       !parts.some(l=>(l.text.match(/<sub>/g)||[]).length>=3))return;
    const tail=lines[i+parts.length];
    if(locked(tail,cells,refs) || Math.abs(tail.rect[0]-a.rect[0])>em ||
       Math.abs(tail.rect[1]-a.rect[3])>em*.55 || !/<sub>/.test(tail.text) ||
       !/^[A-Za-z\d().,]+\.$/.test(plain(tail.text)))return;
    const line=reunite(parts,parts.map(l=>l.text).join(" "));
    line.paragraphEnd=false;tail.equation=false;tail.proseTail=true;
    return {line,end:i+parts.length-1};
  }

  // A fraction in an exponential can be emitted in two orders: an
  // independent denominator line, or a low run between two high ones.
  // Recover it only when the complete numerator is over the denominator.
  function exponential(line,lower) {
    if (!line.glyphBoxes?.length) return;
    const match=line.text.match(/\bexp\s*\(\s*((?:<\/?su[bp]>|[\d.−±+RT\s-])+)$/);
    if (!match || !match[1].includes("<sup>")) return;
    const raw=plain(match[1]).replace(/\s/g,""), em=line.size;
    const all=line.glyphBoxes.slice(-raw.length);
    // Reader coordinates can arrive in baseline order even when the
    // markup interleaves the centered denominator with the numerator.
    const printed=all.map(g=>g[0]).join("");
    if(printed!==raw && (lower || !raw.includes("RT") || !printed.includes("RT") ||
        printed.replace("RT","")!==raw.replace("RT","")))return;
    const den=lower?.glyphBoxes || all.filter(g=>/^[RT]$/.test(g[0]));
    const num=all.filter(g=>!den.includes(g)).sort((a,b)=>a[1]-b[1]);
    if(den.map(g=>g[0]).join("")!=="RT" || num.length<2 ||
        num.length+den.length!==raw.length+(lower?2:0))return;
    const x0=num[0][1],x1=num.at(-1)[3],mid=(den[0][1]+den[1][3])/2;
    const y=g=>(g[2]+g[4])/2;
    const baseline=y(den[0]);
    if(den[0][1]<x0-em*.1 || den[1][3]>x1+em*.1 || Math.abs(mid-(x0+x1)/2)>em*.55 ||
        Math.abs(y(den[1])-baseline)>em*.2 || num.some((g,j)=>baseline-y(g)<em*.32 ||
        baseline-y(g)>em*1.65 || j && g[1]-num[j-1][3]>em*.24))return;
    const value=num.map(g=>g[0]).join("");
    if(!/^[−+-]?\d+(?:\.\d+)?(?:±\d+(?:\.\d+)?)?$/.test(value))return;
    const prefix=line.text.slice(0,match.index);
    return prefix+"exp("+(value.includes("±")?"("+value+")":value)+"/RT";
  }

  // The reader can end a line at a stacked fraction, then start the
  // "next line" inside the first one. Join only where the denominator
  // physically sits below the numerator and the text returns to prose.
  // Some PDFs paint the comparison and star, both bases, and the two
  // subscripts in four separate runs. Resolve only a *repeated* symbol,
  // with one index below each base and prose on the very same baseline.
  function pairedThreshold(lines,i,cells,refs) {
    const op=lines[i];
    if(!/^[≤≥<>][*∗]$/.test(op.text))return;
    const parts=lines.slice(i,i+4);
    if(parts.length!==4 || parts.some(l=>locked(l,cells,refs) || !l.glyphBoxes?.length))return;
    const [,bases,low,tail]=parts, em=bases.size;
    const base=/^([A-Za-zα-ωΑ-Ω])\1$/u.exec(bases.text)?.[1];
    const sub=/^<sub>([a-zA-Z]{1,6})<\/sub>\s*((?:and|or|when|while|with)\s+.+)$/u.exec(tail.text);
    if(!base || !sub || sub[1]!==plain(low.text) || low.size>=em*.9 ||
        Math.abs(em-tail.size)>em*.13 || !/[a-z]{4}/.test(sub[2]) ||
        bases.glyphBoxes.length!==2 || op.glyphBoxes.length!==2)return;
    const [a,b]=bases.glyphBoxes,[sign,star]=op.glyphBoxes;
    const first=low.glyphBoxes[0],second=tail.glyphBoxes[0];
    if(!(a[3]<sign[1] && low.rect[2]<=sign[1]+em*.2 && sign[3]<=b[1]+em*.2 &&
        Math.abs(a[2]-b[2])<em*.2 && Math.abs(a[2]-sign[2])<em*.45 &&
        Math.abs(a[3]-first[1])<em*.4 && Math.abs(b[3]-second[1])<em*.4 &&
        Math.abs(star[1]-second[1])<em*.4 && first[2]-a[2]>em*.2 && first[2]-a[2]<em &&
        Math.abs(first[2]-second[2])<em*.2 && second[2]-star[2]>em*.3 && second[2]-star[2]<em*1.25))return;
    const term=base+"<sub>"+sub[1]+"</sub>";
    return {end:i+3,line:{...reunite(parts,term+" "+sign[0]+" "+term+"<sup>"+star[0]+"</sup> "+sub[2]),
      size:em,mathExtOnly:false,ai:tail.ai||bases.ai}};
  }

  // The two components of a double prime may straddle the first
  // subscript digit when ordered by their horizontal positions.
  const stackPrimes=s=>s.replace(/ʹ/g,"′").replace(/([α-ωΑ-Ω])′(\d)′(?=\d)/gu,"$1″$2").replace(/′′/g,"″");
  // Vector PDFs may draw a number, its decimal punctuation, the unit
  // and its exponent as separate text objects in different fonts. Collect
  // only overlapping baselines and stop at the first column gap.
  function printedNeighbours(seed,lines,cells,refs,gap){
    const cy=l=>(l.rect[1]+l.rect[3])/2,em=seed.size;
    const row=lines.filter(l=>!locked(l,cells,refs) && l.glyphBoxes?.length && l.rect &&
      l.size>=em*.37 && l.size<=em*1.35 && Math.abs(cy(l)-cy(seed))<em*.53)
      .sort((a,b)=>a.rect[0]-b.rect[0]);
    let run=[],end=-Infinity;
    for(const l of row){
      if(l.rect[0]>end+gap*em){
        if(run.includes(seed))break;
        run=[];
      }
      end=Math.max(end,l.rect[2]);
      run.push(l);
    }
    return run.includes(seed)?run:[];
  }

  function printedMeasurements(lines,cells,refs){
    const taken=new Set(),replacements=new Map();
    for(const unit of lines){
      if(taken.has(unit) || !/^[kmμ]?J\s*[·⋅]?\s*mol\b/.test(unit.text) ||
         !unit.glyphBoxes?.length || locked(unit,cells,refs))continue;
      const row=printedNeighbours(unit,lines,cells,refs,.96);
      if(row.length<4 || row.length>38 || row.some(l=>taken.has(l)))continue;
      const glyphs=row.flatMap(l=>l.glyphBoxes).sort((a,b)=>a[1]-b[1]);
      const text=glyphs.map(g=>g[0]).join("");
      // Verify the entire expression, including the printed sign,
      // uncertainty and raised power. Keep all digits and separators.
      const amount=/^([+−-]?\d+(?:[.,]\d+)*±\d+(?:[.,]\d+)*)([kmμ]?J[·⋅]mol)([−-]1)(?:\(Table\d+[a-z]?\))?$/u;
      const sign=text.indexOf("=");
      const rhs=text.slice(sign+1),match=amount.exec(rhs);
      if(!match || row.some(l=>l.rect[3]-l.rect[1]>unit.size*1.6))continue;
      if(sign>=0 && !/^[∆Δ][a-z]?[A-Z]\([α-ωΑ-Ω]?(?:[A-Z][a-z]?(?:\d+(?:[.,]\d+)?)?){1,10};\d+(?:[.,]\d+)?(?:°C|K)\)$/u.test(text.slice(0,sign)))continue;
      const exponent=sign+1+match[1].length+match[2].length;
      const y=g=>(g[2]+g[4])/2,em=unit.size;
      if(glyphs.length!==text.length || glyphs.slice(exponent,exponent+2).some(g=>
        y(glyphs[exponent-1])-y(g)<em*.14 || g[4]-g[2]>em*.86))continue;
      let value="",kind="";
      for(const [i,g] of glyphs.entries()){
        const sub=i<sign && y(g)>y(glyphs[sign])+em*.14 && g[4]-g[2]<em*.85;
        const k=i===exponent || i===exponent+1?"sup":sub?"sub":"";
        if(k!==kind){
          if(kind)value+="</"+kind+">";
          if(k)value+="<"+k+">";
          kind=k;
        }
        value+=g[0];
      }
      if(kind)value+="</"+kind+">";
      const merged={...reunite(row,value),size:em,glyphBoxes:glyphs,equation:true,
        paragraphEnd:true,proseTail:false,inlineStack:false,measurementDisplay:true};
      for(const l of row)taken.add(l);
      replacements.set(row[0],merged);
    }
    if(taken.size)lines.splice(0,lines.length,...lines.filter(l=>!taken.has(l) || replacements.has(l))
      .map(l=>replacements.get(l)||l));
  }

  // The upper and lower temperature limits may be the last four
  // drawing operations on a page. Recover them only in one verified
  // gap immediately before a printed function argument in running text.
  function printedLimits(lines,cells,refs){
    const taken=new Set();
    const mid=g=>(g[2]+g[4])/2;
    for(const item of lines){
      if(!/^[A-Z]<sub>[A-Z]<\/sub>$/.test(item.text) || item.glyphBoxes?.length!==2 ||
         locked(item,cells,refs))continue;
      const [base,low]=item.glyphBoxes,em=item.size;
      if(!(mid(low)-mid(base)>.13*em && Math.abs(low[1]-base[3])<.28*em))continue;
      const loose=lines.filter(l=>l.glyphBoxes?.length===1 && !taken.has(l) &&
        l.size<em*.82 && l.rect[0]>low[1]-em*.18 && l.rect[0]<low[3]+em*.3 &&
        Math.abs(mid(l.glyphBoxes[0])-mid(base))<em*.62 && !locked(l,cells,refs));
      if(loose.length!==3)continue;
      loose.sort((a,b)=>mid(a.glyphBoxes[0])-mid(b.glyphBoxes[0]));
      const [high,to,from]=loose.map(l=>l.glyphBoxes[0]);
      if(high[0]!==low[0] || !/^\d\d$/.test(to[0]+from[0]) ||
         Math.abs(high[1]-low[1])>.25*em || Math.abs(to[1]-high[3])>.2*em ||
         Math.abs(from[1]-low[3])>.2*em || mid(high)>mid(base)-.14*em ||
         mid(to)>mid(base)-.04*em || mid(from)<mid(low) || mid(to)<mid(high))continue;
      const hosts=lines.filter(l=>!locked(l,cells,refs) && !l.equation && l.glyphBoxes &&
        l.rect[0]<base[1] && l.rect[2]>to[3] && Math.abs(l.size-em)<em*.15 &&
        l.rect[1]<mid(base) && l.rect[3]>mid(base) && /[a-z]{3,}/.test(plain(l.text)));
      if(hosts.length!==1)continue;
      const host=hosts[0],g=host.glyphBoxes;
      const j=g.findIndex(c=>c[1]>=base[1]);
      if(j<1 || g[j][0]!=="(" || g[j-1][3]>base[1]+.05*em || base[1]-g[j-1][3]>.98*em ||
         g[j][1]<Math.max(to[3],from[3])-.05*em || g[j][1]-to[3]>.6*em)continue;
      const arg=g.slice(j,j+3).map(c=>c[0]).join("");
      if(!/^\([a-zA-Z]\)$/.test(arg) || host.text.split(arg).length!==2)continue;
      const digit=x=>"₀₁₂₃₄₅₆₇₈₉"[Number(x)];
      const indices=base[0]+"<sub>"+low[0]+digit(from[0])+"</sub><sup>"+high[0]+digit(to[0])+"</sup>";
      const complete=reunite([host,item,...loose],host.text.replace(arg,indices+arg));
      complete.glyphBoxes=[...g.slice(0,j),base,low,from,high,to,...g.slice(j)];
      complete.paragraphEnd=host.paragraphEnd;
      complete.dehyphenate=host.dehyphenate;
      Object.assign(host,complete);
      for(const l of [item,...loose])taken.add(l);
    }
    if(taken.size)lines.splice(0,lines.length,...lines.filter(l=>!taken.has(l)));
  }

  // Leave reaction diagrams in place. An arrow, a thermodynamic
  // operator and a fully parenthesized argument must share this row.
  function reactionRows(lines,cells,refs){
    for(const arrow of lines){
      if(!/^[+−()\s]*[⇌↔→]$/.test(arrow.text) || !arrow.glyphBoxes?.length ||
         locked(arrow,cells,refs))continue;
      const parts=printedNeighbours(arrow,lines,cells,refs,2.6);
      if(parts.length<6 || parts.length>35 || parts.some(l=>/[a-z]{3,}/.test(plain(l.text))))continue;
      const s=parts.flatMap(l=>l.glyphBoxes).sort((a,b)=>a[1]-b[1]).map(g=>g[0]).join("");
      if(/^[A-Za-zα-ωΑ-Ω0-9+−()-]{4,50}[⇌↔→][A-Za-zα-ωΑ-Ω0-9+−()-]{1,42}[∆Δ][a-z]?[A-Z]\([A-Za-zα-ωΑ-Ω0-9,;.+−-]{2,36}\)$/u.test(s)){
        for(const l of parts)l.identifier=l.equation=true;
      }
    }
  }

  // A phase ratio above a variable often spans a longer run than the
  // element index underneath it. Keep primes attached to the phase on
  // their own side of the slash, even when painted in a separate font.
  function phaseIndices(line) {
    if(!line.text.includes("<sup>") || !line.text.includes("/"))return;
    line.text=line.text.replace(/([A-Za-z])<sup>([α-ωΑ-Ω])<\/sup>([′″])(<sub>[A-Z][a-z]?<\/sub>)?<sup>\/([α-ωΑ-Ω])<\/sup>([′″]?)/gu,
      (_,v,p,prime,low,q,end)=>v+(low||"")+"<sup>"+p+prime+"/"+q+end+"</sup>");
  }
  function phasePair(a,b) {
    if(!b.text.startsWith("<sub>") || !a.glyphBoxes?.length || !b.glyphBoxes?.length ||
       Math.abs(a.size-b.size)>.12*a.size)return;
    const upper=/([A-Za-z])<sup>([α-ωΑ-Ω][′″]?\/[α-ωΑ-Ω][′″]?)<\/sup>([′″]?)$/u.exec(a.text);
    const lower=/^<sub>([A-Z][a-z]?)<\/sub>(?!\s*=)/.exec(b.text);
    if(!upper || !lower)return;
    const top=upper[2]+upper[3],em=a.size;
    const hi=a.glyphBoxes.slice(-top.length),base=a.glyphBoxes.at(-top.length-1);
    const lo=b.glyphBoxes[0],next=b.glyphBoxes[lower[1].length];
    if(base?.[0]!==upper[1] || hi.map(g=>g[0]).join("")!==top ||
       b.glyphBoxes.slice(0,lower[1].length).map(g=>g[0]).join("")!==lower[1] ||
       Math.abs(base[3]-lo[1])>.28*em || Math.abs(hi[0][1]-lo[1])>.27*em ||
       lo[2]-hi[0][2]<.35*em || lo[2]-hi[0][2]>1.4*em ||
       next && (next[1]<hi.at(-1)[3]-.23*em || next[1]>hi.at(-1)[3]+1.35*em ||
         Math.abs(next[4]-base[4])>.38*em))return;
    const rest=b.text.slice(lower[0].length).replace(/^\s+([,.;:)])/,"$1");
    const text=a.text.slice(0,upper.index+1)+lower[0]+"<sup>"+top+"</sup>"+rest;
    return reunite([a,b],text);
  }

  // Some double-spaced manuscripts use separate text objects for one
  // formula, its lower index and the prose immediately to its right.
  // Reconstruct only the same physical row. The subscript must have a
  // unique printed base and an independently positioned upper index.
  function manuscriptRows(lines,profile){
    const {x,right,em,advance,ordinary}=profile;
    // A centred, bracket-closing fragment between two affiliation labels
    // belongs to the same preserved author block as both neighbours.
    for(let i=1;i+1<lines.length;i++){
      const before=lines[i-1],l=lines[i],after=lines[i+1];
      if(!before.identifier || !after.identifier || !ordinary(l) ||
         !/^\p{Lu}[\p{L}’-]+(?:\s+\p{Lu}[\p{L}’-]+){0,2}\)$/u.test(plain(l.text)) ||
         !/,\s*$/.test(before.text) || /\)/.test(plain(before.text)) ||
         Math.abs(l.rect[0]+l.rect[2]-x-right)>em ||
         Math.abs((l.rect[1]-before.rect[1])/em-advance)>.28 ||
         Math.abs((after.rect[1]-l.rect[1])/em-advance)>.28)continue;
      if([before,after].every(a=>!a.ocr && !a.rotation && !a.tableCell &&
         Math.abs(a.size/l.size-1)<.05 && /^\(\s*<sup>[a-z\d]<\/sup>\s+/i.test(a.text)))l.identifier=true;
    }
    const complete=l=>l.glyphBoxes?.length &&
      l.glyphBoxes.map(g=>g[0]).join("")===plain(l.text).replace(/\s/gu,"");
    for(let i=0;i+1<lines.length;i++){
      const a=lines[i],middle=lines[i+1];
      if(!ordinary(a) || !ordinary(middle) || Math.abs(a.rect[0]-x)>.45*em ||
         Math.abs(a.size/em-1)>.06 || a.rect[2]-x<(right-x)*.5 ||
         a.rect[2]>right-3*em || (plain(a.text).match(/\p{L}{2,}/gu)||[]).length<5 ||
         /[.?!:]$/.test(plain(a.text)))continue;
      const low=middle.size<.8*em?middle:null,b=low?lines[i+2]:middle;
      if(!ordinary(b) || Math.abs(b.size/em-1)>.06 || Math.abs(b.rect[2]-right)>em ||
         Math.abs(b.rect[1]+b.rect[3]-a.rect[1]-a.rect[3])>.42*em ||
         b.rect[0]<a.rect[2] || b.rect[0]-a.rect[2]>em || a.ai && b.ai && a.ai!==b.ai ||
         !/\p{Ll}{2,}\s+\p{Ll}{2,}/u.test(plain(b.text)) || !complete(a) || !complete(b))continue;
      if(!low){
        if(/^\p{Ll}/u.test(plain(b.text)) && /[,;]$/.test(plain(a.text)))
          lines.splice(i,2,reunite([a,b],a.text+" "+b.text));
        continue;
      }
      const m=b.text.match(/^(\p{L}{1,4})\s*<sup>([\p{L}\d′°]{1,3})<\/sup>(\s+.+)$/u);
      if(!m || !/^\d{1,5}$/.test(low.text) || !complete(low) || low.ai && low.ai!==b.ai)continue;
      const g=b.glyphBoxes,k=Array.from(m[1]).length,base=g[k-1];
      const high=g.slice(k,k+Array.from(m[2]).length),next=g[k+high.length];
      const indexKind=t=>FulltextText.scriptKind(t[0],(t[4]-t[2])/(base[4]-base[2]),
        (t[2]+t[4]-base[2]-base[4])/(2*em));
      if(!next || low.rect[0]<base[3]-.12*em || low.rect[0]>base[3]+.32*em ||
         low.rect[2]>next[1]-.08*em || Math.abs(low.rect[0]-high[0][1])>.26*em ||
         high.some(t=>indexKind(t)!=="sup") || low.glyphBoxes.some(t=>indexKind(t)!=="sub"))continue;
      const text=a.text+" "+m[1]+"<sub>"+low.text+"</sub><sup>"+m[2]+"</sup>"+m[3];
      const row=reunite([a,low,b],text);
      row.glyphBoxes=[...a.glyphBoxes,...g.slice(0,k),...low.glyphBoxes,...g.slice(k)];
      lines.splice(i,3,row);
    }
  }

  function joinStacks(lines,cells,refs) {
    printedMeasurements(lines,cells,refs);
    printedLimits(lines,cells,refs);
    reactionRows(lines,cells,refs);
    for(const l of lines)if(!locked(l,cells,refs))phaseIndices(l);
    const merged=[];
    const variable=s=>stackPrimes(s).replace(/([α-ωΑ-Ω][′″])(\d+(?:\.\d+)?\s*[A-Za-z]+)/gu,"$1<sub>$2</sub>");
    for (let i=lines.length-1;i>=0;i--) {
      const l=lines[i],next=lines[i+1];
      if(!l.text.includes("exp") || locked(l,cells,refs))continue;
      const separate=next && plain(next.text)==="RT" && !locked(next,cells,refs);
      const tail=separate?lines[i+2]:next;
      if(locked(tail,cells,refs) || !/^(?:[km]?J\s*\/\s*mol\s*)?\)/i.test(plain(tail.text)))continue;
      const same=Math.abs(tail.rect[3]-l.rect[3])<l.size*.65 && Math.abs(tail.rect[0]-l.rect[2])<l.size*.75;
      const wrapped=tail.rect[1]>l.rect[1] && tail.rect[1]-l.rect[3]<l.size &&
        Math.abs(tail.rect[0]-l.rect[0])<l.size*2;
      if(!same && !wrapped)continue;
      const value=exponential(l,separate?next:null);
      if(!value)continue;
      const n=(separate?2:1)+(same?1:0);
      const text=same ? value+(/^\)/.test(tail.text)?"":" ")+tail.text : value;
      lines.splice(i,n,reunite(lines.slice(i,i+n),text));
    }
    for(let i=0;i<lines.length;i++){
      const bundle=inlineRoot(lines,i,cells,refs) || indexSeries(lines,i,cells,refs) || spacedList(lines,i,cells,refs) ||
        pairedThreshold(lines,i,cells,refs);
      if(bundle){
        const comma=merged.at(-1),prior=merged.at(-2);
        // A publisher may emit the list comma after the final small
        // index of the preceding row. Require consecutive indices, the
        // identical variable and the physical comma on its right edge.
        if(bundle.previous && comma?.text==="," && prior?.text.endsWith(bundle.previous) &&
           !locked(comma,cells,refs) && !locked(prior,cells,refs) && comma.glyphBoxes?.[0]?.[0]==="," &&
           Math.abs(comma.rect[0]-prior.rect[2])<.22*prior.size &&
           Math.abs(comma.rect[3]-prior.rect[3])<.24*prior.size &&
           Math.abs(bundle.line.rect[0]-prior.rect[0])<prior.size &&
           Math.abs(bundle.line.rect[1]-prior.rect[3])<.62*prior.size){
          const row=reunite([prior,comma],prior.text+",");
          row.paragraphEnd=false;
          merged.splice(-2,2,row);
        }
        merged.push(bundle.line);
        i=bundle.end;
        continue;
      }
      const b=lines[i];
      const a=merged.at(-1),em=a?.size;
      if(!locked(a,cells,refs) && !locked(b,cells,refs)){
        const pair=phasePair(a,b);
        if(pair){merged[merged.length-1]=pair;continue;}
      }
      // Some publishers paint both brackets of a crystal direction
      // after the digits. Require both edges of the actual printed run.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) && a.glyphBoxes && b.glyphBoxes &&
          /^⟨\s*⟩(?=\s+[a-z])/u.test(b.text) && Math.abs(a.size-b.size)<em*.1 &&
          Math.abs(a.rect[3]-b.rect[3])<em*.18){
        const m=/(?:^|\s)([0-9]{3,4})$/.exec(a.text),[l,r]=b.glyphBoxes;
        if(m && l?.[0]==="⟨" && r?.[0]==="⟩"){
          const digits=a.glyphBoxes.slice(-m[1].length);
          if(digits.map(g=>g[0]).join("")===m[1] &&
             Math.abs(l[3]-digits[0][1])<em*.38 && Math.abs(r[1]-digits.at(-1)[3])<em*.38 &&
             digits.every(g=>g[1]>l[1] && g[3]<r[3] && Math.abs(g[4]-l[4])<em*.23)){
            const text=a.text.slice(0,-m[1].length)+"⟨"+m[1]+"⟩"+b.text.replace(/^⟨\s*⟩/u,"");
            const row=reunite([a,b],text);
            row.glyphBoxes.sort((g,h)=>g[1]-h[1]);
            merged[merged.length-1]=row;
            continue;
          }
        }
      }
      // A prime after a lowered r can be painted as the first glyph
      // of a new PDF text run. Its left edge must touch the index.
      // Keep all glyph boxes so translations erase only the actual row.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) &&
         /[μεϵµ]<sub>r<\/sub>$/.test(a.text) && /^[′″ʹʺ]/u.test(b.text) &&
         Math.abs(b.rect[0]-a.rect[2])<em*.24 && b.rect[1]>a.rect[1]-em*.85 &&
         b.rect[3]<=a.rect[3]+em*.23 && b.rect[3]>=a.rect[1]+em*.08 &&
         (/[a-z]{3,}/i.test(plain(a.text+" "+b.text)) ||
          /^=\s*[μεϵµ]<sub>r<\/sub>$/.test(a.text) && /\band\b/.test(b.text))) {
        const joined=FulltextText.componentPrimes(a.text+b.text.replace(/^([′″ʹʺ])\s+\)/u,"$1)"));
        merged[merged.length-1]=reunite([a,b],joined);
        continue;
      }
      // A citation printed just after a subscript may occupy a separate
      // high text run. Require another raised reference in the same list
      // and a return to prose on the next physical line.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) && !locked(lines[i+1],cells,refs) &&
         !a.equation && /^\d{1,3}[a-z]?$/.test(b.text) && b.size>em*.4 && b.size<em*.82 &&
         /<\/sub>$/.test(a.text) && /<sup>[\d,–-]+<\/sup>/.test(a.text) &&
         Math.abs(b.rect[0]-a.rect[2])<em*.18 && b.rect[3]<a.rect[3]-em*.22 &&
         Math.abs(b.rect[1]-a.rect[1])<em*.35 && /^[a-z]{2,}\b/.test(lines[i+1].text) &&
         Math.abs(lines[i+1].rect[0]-a.rect[0])<em && lines[i+1].rect[1]>a.rect[1]+em*.6 &&
         lines[i+1].rect[1]-a.rect[3]<em*.75){
        merged[merged.length-1]={...reunite([a,b],a.text+"<sup>"+b.text+"</sup>"),paragraphEnd:false};
        continue;
      }
      // A single Greek base may be classified as a display if the reader
      // breaks before its raised prime. Reattach only a contiguous prose
      // run on the same baseline, never an adjacent plot or table cell.
      if (!locked(a,cells,refs) && !locked(b,cells,refs) &&
          /^[α-ωΑ-Ω]$/u.test(a.text) && /^[′″‴ʹʺ]/u.test(b.text) && /[a-z]{3,}/.test(plain(b.text)) &&
          Math.abs(a.rect[2]-b.rect[0])<.15*em && Math.abs(a.rect[3]-b.rect[3])<.24*em &&
          Math.abs(b.size-em)<.14*em) {
        merged[merged.length-1]=reunite([a,b],a.text+b.text);
        continue;
      }
      // A superscript citation can start a separate PDF text run in a
      // list of chemical formulas. Reattach it only on the same baseline.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) && /<\/sub>$/.test(a.text) &&
          /<sup>[\d,–-]+<\/sup>/.test(a.text) && /^(?:[A-Z][a-z]?|[([])/.test(a.text) &&
          /^<sup>[\d,–-]+<\/sup>[),; ]/.test(b.text) && /[a-z]{4,}/.test(plain(b.text)) &&
          Math.abs(a.rect[2]-b.rect[0])<.32*em && Math.abs(a.rect[3]-b.rect[3])<.28*em &&
          Math.abs(b.size-em)<.12*em){
        merged[merged.length-1]=reunite([a,b],a.text+b.text);
        continue;
      }
      // Publishers may paint a high index first, then jump back to
      // add a low index. This can repeat within a single prose line.
      const upper=a?.text.match(/[A-Za-zα-ωΑ-Ω] ?<sup>([↑↓±∗*]|[a-z]{1,5}|[α-ωΑ-Ω]|\d{1,2})<\/sup>$/u);
      const lower=upper && b.text.match(/^(<sub>[A-Za-zα-ωΑ-Ω\d+/−-]{1,12}<\/sub>)(?=[\s,.);:—–]|(?:is|was|are|were)\b|$)/u);
      if (!locked(a,cells,refs) && !locked(b,cells,refs) && Math.abs(em-b.size)<em*.12 &&
          lower && !(a.equation && b.equation && !/[a-z]{3}/.test((a.text+b.text).replace(/<su[bp]>.*?<\/su[bp]>/g,""))) &&
          (/[a-z]{2,}/.test(plain(a.text)+" "+plain(b.text)) ||
            /\[\d+\]\s+(?:or|and)\b/.test(b.text))) {
        const hi=a.glyphBoxes?.at(-upper[1].length),lo=b.glyphBoxes?.[0];
        if (hi && lo && Math.abs(hi[1]-lo[1])<em*.5 && lo[2]-hi[2]>em*.25 && lo[2]-hi[2]<em*1.3 &&
            b.rect[0]>a.rect[0] && b.rect[2]>=a.rect[2]-em*.2) {
          const rest=b.text.slice(lower[1].length);
          const text=/^[↑↓±∗*]$/u.test(upper[1]) ? a.text+b.text :
            a.text.slice(0,upper.index+1)+lower[1]+a.text.slice(upper.index+1).trimStart()+
            (/^(?:is|was|are|were)\b/.test(rest)?" ":"")+rest;
          merged[merged.length-1]={...a,text,rect:bounds(a.rect,b.rect),
            paragraphEnd:/[.?!]$/.test(plain(b.text)),dehyphenate:b.dehyphenate,equation:false,
            proseTail:true,inlineStack:true,glyphBoxes:a.glyphBoxes.concat(b.glyphBoxes),
            bitmapRects:[...(a.bitmapRects||[]),...(b.bitmapRects||[])],
            ruleRects:[...(a.ruleRects||[]),...(b.ruleRects||[])]};
          continue;
        }
      }
      if(locked(a,cells,refs) || locked(b,cells,refs) || !a.glyphBoxes?.length || !b.glyphBoxes?.length ||
         Math.abs(em-b.size)>em*.12 || Math.abs(a.rect[3]-b.rect[3])>em*.65 ||
         b.rect[0]<a.rect[0]+em || b.rect[0]>a.rect[2]+em*.3 || b.rect[2]<a.rect[2]+em ||
         !/<su[bp]>/.test(a.text) || !/^<su[bp]>/.test(b.text)) {merged.push(b);continue;}
      let text;
      const top=a.text.match(/=\s*(\|?\s*(?:<sup>[^<]{1,36}<\/sup>[\s′″ʹ]*){1,3}\|?)$/u);
      const bottom=b.text.match(/^<sub>([^<]{1,20})<\/sub>([′″ʹ]*)\s*(\)\s*.*)$/u);
      if(top && bottom && /\b[a-z]{2,}\b/i.test(plain(a.text)) && /[a-z]{2,}/i.test(bottom[3])){
        const num=plain(top[1]).replace(/\s/g,""),den=bottom[1]+bottom[2];
        const base=den[0];
        const g=a.glyphBoxes.slice(-Array.from(num.replace(/″/g,"′′")).length), h=b.glyphBoxes[0];
        const y=v=>(v[2]+v[4])/2;
        if(/^[α-ωΑ-Ωa-zA-Z][′″ʹ\dA-Za-z.]*$/u.test(den) && num.includes(base) &&
           /^[|α-ωΑ-Ωa-zA-Z\d.′″ʹ−+-]+$/u.test(num) && g.length &&
           h[1]>=g[0][1]-em*.18 && h[1]<a.rect[2] && y(h)-Math.min(...g.map(y))>em*.34 &&
           y(h)-Math.min(...g.map(y))<em*1.8) {
          const numerator=variable(num);
          text=a.text.slice(0,top.index)+"= "+(!num.startsWith("|") && /[−+-]/.test(num) ? "("+numerator+")" : numerator)+
            "/"+variable(den)+bottom[3];
        }
      } else if(/[A-Za-zα-ωΑ-Ω]<sub>[\p{L}\d]{1,6}<\/sub>$/u.test(a.text) &&
                /^<sup>[\p{L}\d]{1,6}<\/sup>\s*(?:\[[\d,– -]+\]|[.,;]|\s+[a-z]{2,})/u.test(b.text) &&
                /[a-z]{3,}/.test(plain(a.text)+" "+plain(b.text))){
        const low=a.glyphBoxes.at(-1),high=b.glyphBoxes[0];
        if(Math.abs(high[1]-low[1])<em*.5 && low[2]-high[2]>em*.25)text=a.text+b.text;
      }
      if(!text){merged.push(b);continue;}
      merged[merged.length-1]={...a,text,rect:bounds(a.rect,b.rect),paragraphEnd:b.paragraphEnd,
        dehyphenate:b.dehyphenate,equation:false,proseTail:true,inlineStack:true,
        glyphBoxes:a.glyphBoxes.concat(b.glyphBoxes),
        bitmapRects:[...(a.bitmapRects||[]),...(b.bitmapRects||[])],
        ruleRects:[...(a.ruleRects||[]),...(b.ruleRects||[])]};
    }
    // Keep the identities of layout.lines and block.lines in sync. Later
    // display detection must not reclaim the two original text fragments.
    if(merged.length!==lines.length)lines.splice(0,lines.length,...merged);
  }

  function inlineRows(lines,cells,refs) {
    const result=[];
    for(let i=0;i<lines.length;i++) {
      const a=stackedLog(afterBadge(lines[i],lines[i-1],cells,refs),cells,refs), b=lines[i+1];
      // A justified column may separate an acronym and its raised
      // citation from the remaining words on the very same baseline.
      if(!locked(a,cells,refs) && !locked(b,cells,refs) &&
          /^\([A-Z][A-Z0-9-]{1,9}\)[,;]?<sup>\d[\d,–— −-]{0,30}<\/sup>$/.test(a.text) &&
          /^[a-z]{2,}\s+[a-z]{3}/.test(b.text) &&
          Math.abs(a.size/b.size-1)<.06 && Math.abs(a.rect[3]-b.rect[3])<a.size*.19 &&
          b.rect[0]>=a.rect[2] && b.rect[0]-a.rect[2]<a.size*2.45) {
        const row=reunite([a,b],a.text+" "+b.text);
        row.inlineCitation=true;
        result.push(row);i++;continue;
      }
      // A high radical or its overline can terminate the PDF's line
      // prematurely. Only reconnect a single accented radicand if the
      // next fragment shares the baseline and continues its argument.
      const match=a.text.match(/√[\u0305\u203e]+([\u0303\u0304]?)([α-ωΑ-Ωa-zA-Z])[\u0305\u203e]*$/u);
      if(!match || locked(a,cells,refs) || locked(b,cells,refs) || !a.glyphBoxes || !b.glyphBoxes ||
         !/\b[a-z]{4,}\s/i.test(a.text) || !/^\([α-ωΑ-Ωa-zA-Z]\)/u.test(b.text) ||
         !/[a-z]{4,}/.test(b.text) || Math.abs(a.rect[3]-b.rect[3])>a.size*.22 ||
         Math.abs(a.rect[2]-b.rect[0])>a.size*.18 || Math.abs(a.size-b.size)>a.size*.06) {
        result.push(a);continue;
      }
      const text=a.text.slice(0,match.index)+"√"+match[2]+match[1]+b.text;
      result.push({...a,text,rect:bounds(a.rect,b.rect),paragraphEnd:b.paragraphEnd,
        dehyphenate:b.dehyphenate,glyphBoxes:a.glyphBoxes.concat(b.glyphBoxes),
        bitmapRects:[...(a.bitmapRects||[]),...(b.bitmapRects||[])],
        ruleRects:[...(a.ruleRects||[]),...(b.ruleRects||[])],equation:false});
      i++;
    }
    return result;
  }

  function scientificTails(lines,cells,refs,numbers) {
    const open=l=>!locked(l,cells,refs) && !l.mathExtOnly;
    const neighbor=(a,b)=>open(a) && open(b) && Math.abs(a.size-b.size)<a.size*.12 &&
      Math.abs(a.rect[0]-b.rect[0])<a.size*1.85 &&
      b.rect[1]-a.rect[1]>a.size*.48 && b.rect[1]-a.rect[3]<a.size*.9;
    const atom=/(?:[A-Z][a-z]?<sub>\d+(?:\.\d+)?<\/sub>)/g;
    const many=s=>(s.match(atom)||[]).length>=2;
    const endsInAtom=s=>/[A-Z][a-z]?<sub>\d+(?:\.\d+)?<\/sub>[-‐\u00ad;,]?$/.test(s);
    const startsInAtom=s=>/^[A-Z][a-z]?<sub>\d+(?:\.\d+)?<\/sub>/.test(s);
    for(const [i,l] of lines.entries()){
      if(!open(l))continue;
      const a=lines[i-1],b=lines[i+1],t=plain(l.text),em=l.size;
      if(numbers.some(n=>n.rect[0]>l.rect[0] &&
          n.rect[0]-l.rect[2]<30*em && Math.abs(n.rect[1]-l.rect[1])<em*.85))continue;
      // A short line just above a display is often the end of a
      // paragraph or caption. Require an open sentence in the same
      // column, except for a passive phrase introducing an equation.
      const attached=neighbor(a,l) && !a.equation && !/[.?!]$/.test(plain(a.text));
      const titleRange=attached && (a.ai?.role==="doc_title" && l.ai?.role==="doc_title" ||
        em>12 && a.rect[2]-a.rect[0]>em*18) &&
        /^(?:at|in|from|between)\s+[−+-]?\d+(?:\.\d+)?\s*(?:–|−|-|to|and)\s*\d+(?:\.\d+)?\s*(?:°[CF]|K|[kMG]?Hz|dB|nm|[µμm]?m|%)$/u.test(t);
      if(titleRange){
        l.equation=false;l.proseTail=true;l.titleContinuation=true;a.paragraphEnd=false;
        continue;
      }
      const passive=/^(?:can\s+|may\s+)?be\s+(?:re)?(?:written|expressed|defined|obtained|calculated|given|represented)\s+as[:：]?$/i.test(t);
      const lead=attached && /[a-z]{3}/i.test(plain(a.text)) && (
        /^(?:[a-z]{3,}\s+){0,3}[a-z]{3,}(?:\s+(?:[A-Zα-ω]|\[[\d, –−-]+\]))?[,.:]?(?:\d{1,3}(?:,\d{1,3})*)?$/u.test(t) ||
        /^\((?:fig(?:ure)?|eq(?:uation)?)\.?\s*\d+[a-z]?\)\s+(?:as|by|in|is)[:,]?$/i.test(t) ||
        /^\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\s*[GMk]?Hz\s+at\s+[a-z]\s*=\s*\d+(?:\.\d+)?\s*[µμmn]?m\.$/u.test(t) ||
        many(l.text) && /^(?:by|of|with|\([a-z]\))\s+(?:[A-Z][a-z]?\d*|[·. ])+\.$/.test(t));
      if(passive || lead && (l.equation || b?.equation || numbers.some(n=>n.rect[1]>=l.rect[1] &&
           n.rect[1]-l.rect[3]<em*4 && n.rect[0]>l.rect[2] && n.rect[0]-l.rect[2]<em*34))){
        l.equation=false;l.proseTail=true;
        if(passive)l.displayLead=true;
        if(attached)a.paragraphEnd=false;
        continue;
      }
      // A short, parenthesized measurement can take up a whole final
      // line. Require its opening explanation on the same column.
      if(l.equation && attached && /\((?:i\.?\s*e\.?|e\.?\s*g\.?|where)\s*,?\s*$/i.test(plain(a.text)) &&
          /^[A-Za-zα-ω]\w{0,3}\s*=\s*[−+-]?\d+(?:\.\d+)?\s*(?:°[CF]|K|[kMG]?Hz|[µμmn]?m|dB|[mk]?[AV])\)[.,;]$/u.test(t)){
        l.equation=false;l.proseTail=true;a.paragraphEnd=false;
        continue;
      }
      if(!l.equation || /[=→⇌↔∑√∫]/u.test(t))continue;
      // A range before a numbered display can be the final object of
      // a sentence on the previous page. Keep it out of the display.
      if(/^[+−-]?\d+(?:\.\d+)?\s*(K|°[CF]|[kMG]?Hz|dB|nm|[µμm]?m|%)\s*[–—−-]\s*[+−-]?\d+(?:\.\d+)?\s*\1\.$/u.test(t) &&
         numbers.some(n=>n.rect[0]>l.rect[2] && n.rect[1]>l.rect[3] && n.rect[1]-l.rect[3]<em*3)){
        l.equation=false;l.proseTail=true;l.edgeQuantity=true;l.paragraphEnd=true;
        continue;
      }
      if(!attached)continue;
      // Recover grammatically necessary objects of a full prose line.
      // Keep reaction rows, display numbers and autonomous math untouched.
      const body=!a.paragraphEnd && !a.bold && !l.bold && (l.mathFontRatio||0)<.08 &&
        !/formula|equation|table|figure/.test(l.ai?.role||"") &&
        a.rect[2]-a.rect[0]>em*16 && Math.abs(a.rect[0]-l.rect[0])<em*.6;
      const suffix=body && (
        /\b\p{Lu}[\p{Ll}’'-]{2,}$/u.test(plain(a.text)) &&
          /^et\s+al\.\s*<sup>[\d,–-]+<\/sup>$/i.test(l.text) ||
        /\b(?:correspond(?:s|ed)?|proportional|equal|equivalent|related|reduced|close)$/i.test(plain(a.text)) &&
          /^to\s+[A-Za-zα-ωΑ-Ω]<sub>[\wα-ωΑ-Ω]{1,6}<\/sub>\.$/u.test(l.text));
      // A weight percentage at the preceding margin and a ratio on the
      // following line bracket a mixture, not an independent reaction.
      const mixture=body && /\d\s*%$/.test(plain(a.text)) && many(l.text) &&
        /^[A-Z][A-Za-z0-9./+%·\s−-]+\s+in$/u.test(t) && /\+\s*\d+(?:\.\d+)?\s*%/.test(t) &&
        neighbor(l,b) && !b.equation && /^\d+(?:\s*:\s*\d+){1,5}\s+ratio\b/i.test(plain(b.text));
      if(suffix || mixture){
        l.equation=false;l.proseTail=true;a.paragraphEnd=false;
        if(mixture)l.paragraphEnd=false;
        continue;
      }
      const continues=endsInAtom(a.text) && startsInAtom(l.text);
      const chain=continues && (many(l.text) && /[,;<>≤≥]/.test(t) &&
        (many(a.text) || /[a-z]{3}/.test(plain(a.text))) && neighbor(l,b) &&
        (startsInAtom(b.text) || /^(?:and|or|were|are|was|is)\b/i.test(plain(b.text))) ||
        a.proseTail && /^[A-Z][a-z]?\d+(?:\.\d+)?[.;,]$/.test(t));
      const unit=/^(?:of|at|to|from)\s*[−+-]?\d+(?:\.\d+)?\s*(?:°[CF]|K|[kMG]?Hz|[µμmn]?m|dB|[mk]?V|[mk]?A|[mkM]?J\s*(?:\/\s*mol|mol\s*[−-]1))(?:\s*\/\s*(?:min|s|h|g|m))?\.$/u.test(t) &&
        /\b[a-z]{3,}\b/i.test(plain(a.text));
      const wordAndSymbol=/^[a-z]{4,}\s+[α-ωΑ-Ω][′″]?\s*\.$/u.test(t) && /\b(?:the|a|an|of|with|for|in)$/i.test(plain(a.text));
      // Preserve a terminal atom printed on a separate baseline, including
      // the slash or alloy dash at the end of the preceding line. Both
      // sides must look like chemistry and share the same prose margin.
      const material=/(?:^|[\s,(])(?:[A-Z][a-z]?\d*[-‐–−/]){1,6}$/u.test(plain(a.text)) &&
        /^(?:[A-Z][a-z]?(?:<sub>\d+(?:\.\d+)?<\/sub>)?){1,6}\.(?:<sup>[\d,–-]+[a-z]?<\/sup>)?$/.test(l.text) &&
        !a.bold && !l.bold && a.rect[2]-a.rect[0]>em*14;
      if(material)l.continuesCompound=true;
      const cited=/^(?:[A-Z][a-z]?){2,5}\.<sup>[\d,–-]+<\/sup>$/.test(l.text) &&
        /\b(?:in|of|on|with|and|the)$/.test(plain(a.text));
      const measured=/^\(\d+(?:\.\d+)?\s*(?:emu|[mk]?A|[mk]?V|[mk]?J|[µμm]?mol)\s*(?:g|kg|m|cm|mol)\s*[−-]\d\)\.$/u.test(t) ||
        /^\([A-ZΑ-Ωα-ω](?:out|ext)\s*:\s*\d+(?:\.\d+)?\s*[µμm]?m,\s*[A-ZΑ-Ωα-ω](?:in|int)\s*:\s*\d+(?:\.\d+)?\s*[µμm]?m\)\.$/u.test(t);
      const panelList=/^(?:\([a-z]\d?[–-][a-z]\d?\)\s*[^;()]{1,30};\s*)+\([a-z]\d?[–-][a-z]\d?\)\s*[^;()]{1,30}\.$/u.test(t) &&
        /\([a-z]\d?[–-][a-z]\d?\)/.test(plain(a.text));
      if(chain || unit || wordAndSymbol || cited || measured || panelList || material){
        l.equation=false;l.proseTail=true;
        if(cited || measured || panelList || material)a.paragraphEnd=false;
        if(chain){
          a.paragraphEnd=false;
          l.continuesCompound=!/[;,]$/.test(a.text);
          if(/[-‐\u00ad]$/.test(a.text))a.wrapAtom=true;
          if(/[-‐\u00ad]$/.test(l.text) && startsInAtom(b?.text||""))l.wrapAtom=true;
          if(!/[.;]$/.test(t))l.paragraphEnd=false;
        }
      }
    }
  }

  // A publisher can paint the words, operators and indices of a display
  // in separate text objects. Translating just the words then erases its
  // signs. Require a right-hand number AND independent operators occupying
  // the same row, not merely chemical terms in a nearby paragraph.
  function protectSplitDisplays(lines,cells,references,numbers) {
    if (!numbers.length) return;
    const ops=lines.filter(l=>!locked(l,cells,references) &&
      /^(?:[A-Za-zα-ωΑ-Ω]\s*)?[=≈⇌→+−](?:\s*[+−])?$/u.test(plain(l.text)));
    if (ops.length<2) return;
    for(const line of lines) {
      if(line.equation || line.proseTail || locked(line,cells,references) || !line.rect) continue;
      const [x,t,r,b]=line.rect, em=line.size, s=plain(line.text);
      if(!(em>0 && r-x>em*6 && b-t<em*2.1) || s.length>145 || /[.:;!?]$/.test(s) ||
          !/\([A-Z1-9]/u.test(s) || /^\s*(?:fig(?:ure)?|table|scheme)\b/i.test(s))continue;
      const percentages=(s.match(/\b(?:wt|at|vol)\.?\s*%/gi)||[]).length>=2;
      const chemistry=!/[a-z]{2}/.test(s) && (s.match(/[A-Z][a-z]?/g)||[]).length>=4;
      if(!(percentages||chemistry) || !numbers.some(n=>n.rect[0]>=r-em && n.rect[0]<=r+em*11 &&
          n.rect[1]<=b+em*1.65 && n.rect[3]>=t-em*.8))continue;
      const hits=ops.filter(o=>o!==line && o.rect[0]>=x-em*.12 && o.rect[2]<=r+em*.12 &&
        Math.min(b,o.rect[3])-Math.max(t,o.rect[1])>em*.3);
      if(hits.some(a=>/[=≈⇌→]/u.test(a.text) &&
          hits.some(c=>Math.abs(c.rect[0]-a.rect[0])>em && /[+−]/u.test(c.text)))) {
        line.equation=true;
        line.splitDisplay=true;
      }
    }
  }

  // An alloy recipe can fill several lines before the first verb.
  // Require a split composition, a list of real element symbols and a
  // continuous paragraph lane. A neighbouring equation number vetoes it.
  function compositionLists(lines,cells,refs,numbers){
    for(let i=0;i+2<lines.length;i++){
      const a=lines[i],b=lines[i+1],em=a.size;
      if(!a.equation || !b.equation || !/[A-Z][a-z]?[–−-]\d+(?:\.\d+)?[A-Z][a-z]?[–−-]$/.test(a.text) ||
          !/^\d+(?:\.\d+)?[A-Z]/.test(b.text) || !/,\s*$/.test(b.text))continue;
      const symbols=/\b[A-Z]\s*=\s*((?:[A-Z][a-z]?\s*,\s*){3,}[A-Z][a-z]?)\s*\)/.exec(plain(b.text));
      if(!symbols || !symbols[1].split(/\s*,\s*/).every(FulltextText.isElementSymbol))continue;
      const lane=lines.slice(i,i+5);
      const verb=lane.findIndex((l,j)=>j>=2 && /\b(?:were|was|are|is)\s+[a-z]{3,}/i.test(plain(l.text)));
      if(verb<0 || lane.slice(0,verb+1).some((l,j)=>locked(l,cells,refs) || Math.abs(l.size-em)>.11*em ||
          Math.abs(l.rect[0]-b.rect[0])>(j?1:2)*em || j<verb && Math.abs(l.rect[2]-b.rect[2])>em*1.5 ||
          j && (l.rect[1]-lane[j-1].rect[1]<em*.65 || l.rect[1]-lane[j-1].rect[3]>em*.7)) ||
          numbers.some(n=>n.rect[3]>a.rect[1]-em*.3 && n.rect[1]<b.rect[3]+em*.3))continue;
      for(const l of [a,b]){
        l.equation=false;l.paragraphEnd=false;l.proseTail=true;
      }
    }
  }

  function resolveProse(lines,cells,references,equationNumbers) {
    compositionLists(lines,cells,references,equationNumbers);
    scientificTails(lines,cells,references,equationNumbers);
    // A physical line consisting solely of the percent sign and closing
    // punctuation can be classified as math by every display detector.
    // Require a full unit stem, balanced enclosure and a matching column.
    for(let i=1;i<lines.length;i++){
      const a=lines[i-1],b=lines[i];
      if(!/^%[)）]?[.;,]?$/u.test(b.text) || locked(a,cells,references) || locked(b,cells,references) ||
          a.equation || a.paragraphEnd || b.frameEquation || b.visionFormula?.physical ||
          b.size<4 || Math.abs(a.size-b.size)>.08*b.size || Math.abs(a.rect[0]-b.rect[0])>.56*b.size ||
          b.rect[1]-a.rect[1]<.7*b.size || b.rect[1]-a.rect[3]>.68*b.size ||
          a.rect[2]-a.rect[0]<b.size*12 || b.rect[2]-b.rect[0]>b.size*3.2)continue;
      const stem=plain(a.text);
      if(!/\b(?:wt|at|vol)\.?\s*$/i.test(stem) || !/\p{Ll}{3}/u.test(stem) ||
          /[)）]/u.test(b.text)!==/[(（][^()（）]{0,32}$/u.test(stem))continue;
      b.equation=false;
      b.mathExtOnly=false;
      b.proseTail=true;
      b.unitContinuation=true;
    }
    // A line containing only a reagent list is not a display when it
    // ends in a comma and the next line completes the same list.
    for(let i=0;i<lines.length-1;i++){
      const a=lines[i], b=lines[i+1];
      if(!a.equation || b.equation || locked(a,cells,references) || locked(b,cells,references) ||
         !/<sub>/.test(a.text) || !/<sub>/.test(b.text) || !/[,;]\s*$/.test(a.text) ||
         !/\b(?:and|or|were|was|are|is)\s+[a-z]{3,}/i.test(plain(b.text)) ||
         /[=→⇌↔∑√∫]/u.test(a.text) || Math.abs(a.size-b.size)>a.size*.1 ||
         Math.abs(a.rect[2]-b.rect[2])>a.size*1.5 || Math.abs(a.rect[0]-b.rect[0])>a.size*2 ||
         b.rect[1]<a.rect[1]+a.size*.6 || b.rect[1]-a.rect[3]>a.size*.75 ||
         equationNumbers.some(v=>Math.abs(v.rect[1]-a.rect[1])<a.size*1.5))continue;
      a.equation=false;
      a.paragraphEnd=false;
    }
    // Unnumbered chemistry lists and short formula tails can complete a
    // sentence. Require a matching column and a grammatical neighbour.
    for (const [i,l] of lines.entries()) {
      const a=lines[i-1],b=lines[i+1];
      const isSubCont=/^<sub>/.test(l.text) || (/<sub>/.test(l.text) && /[<>]/.test(FulltextText.plain(l.text)) && !/[=∑√∫]/u.test(FulltextText.plain(l.text)));
      const sizeMin=isSubCont?.62:.85, sizeMax=isSubCont?1.35:1.15;
      if (!l.equation || l.identifier || l.frameEquation || l.visionFormula?.physical || cells.has(l) || references.has(l) || !a || a.equation ||
          a.identifier || cells.has(a) || references.has(a) || Math.abs(a.rect[0]-l.rect[0])>l.size*2.4 ||
          l.rect[1]<a.rect[1]+l.size*.45 || l.rect[1]-a.rect[3]>l.size*.95 ||
          l.size/a.size<sizeMin || l.size/a.size>sizeMax ||
          equationNumbers.some(n=>Math.abs((n.rect[1]+n.rect[3])-(l.rect[1]+l.rect[3]))<l.size*2.4)) continue;
      const prev=FulltextText.plain(a.text), text=FulltextText.plain(l.text);
      const list=/[:：]$/.test(prev) && /[<>≈≃]\s*$/.test(text) && /(?:°C|wt%|@)/.test(text) &&
        b && Math.abs(b.rect[0]-l.rect[0])<l.size && /[a-z]{4}/.test(b.text);
      const tail=(/\b(?:obtain the|controlling|as high as|up to|of|yielding|at|form(?:ing)?|produc(?:e|es|ing)|generat(?:e|es|ing)|prepar(?:e|ed|ing)|synthesiz(?:e|ed|ing)|drops?\s+to|decreases?\s+to|increases?\s+to|reaches?|falls?\s+to|rises?\s+to|below|above|about|approximately|around|than|equals?|is|was|are|were)\s*$/i.test(prev) ||
        /^at\s+[−-]?\d+\s*°[CF]\.$/i.test(text)) &&
        /^[\p{L}\d+−-]/u.test(text) && /\.\s*$/.test(text) && !/[=∑√∫]/u.test(text);
      const alloyList=!/(?:[=≈≃≠≤≥∑√∫])/u.test(text) &&
        (/(?:\b(?:namely|i\.e\.?|including|such as)\b|\b[A-Z]\d{1,2}\s*\([^)]+\).*\b[A-Z]\d{1,2}\s*$)/i.test(prev)) &&
        /^\s*(?:\([A-Z][a-z]?[\d.]|[A-Z]\d{1,2}\s*\()/.test(text) &&
        (!b || !b.equation && b.rect[1]-l.rect[3]<l.size*.95 && Math.abs(b.rect[0]-l.rect[0])<l.size*2.4);
      const thermoDef=/,\s*$/.test(prev) &&
        /\b(?:where|constant|temperature|pressure|energy|potential|coefficient|factor|rate|ratio|concentration)\b/i.test(prev) &&
        /^[Δ∇]G/.test(text) && !/[=≈≃≠≤≥∑√∫]/u.test(text) &&
        (!b || !b.equation && b.rect[1]-l.rect[3]<l.size*.95 && Math.abs(b.rect[0]-l.rect[0])<l.size*2.4);
      const wrappedSub=!/[.!?。！？:][”"'’）)\]]*$/.test(prev) && (
        (/^<sub>/.test(l.text) && /<\/sub>\s*$/.test(a.text)) ||
        (/<sub>/.test(l.text) && /[<>]/.test(text) && !/[=∑√∫]/u.test(text) && /\.\s*$/.test(text)));
      // A short chemical at a full-width line end is often the last
      // object of a preposition. The following Eq. reference is prose.
      const object=/\b(?:in|with(?:\s+the)?|of|by|from|to|into|via|on|as)\s*$/i.test(prev) &&
        /<sub>/.test(l.text) && /^[A-Z][A-Za-z0-9()@.·+−–\-\/ ]{1,52}(?:\s+(?:by|in|from|using)\s+Eqs?\.\s*\(\d+[a-z]?\))?\.$/u.test(text);
      const order=/\b(?:order|sequence|ranking)\s+of\s*$/i.test(prev) && /[<>]/.test(text) &&
        /<sub>/.test(l.text) && b && /[<>]/.test(FulltextText.plain(b.text)) &&
        ![b,a].some(v=>v.identifier||references.has(v)||cells.has(v)) &&
        Math.abs(l.rect[0]-b.rect[0])<l.size && b.rect[1]-l.rect[3]<l.size;
      // Parenthesized measured values can occupy a whole line. A second
      // assignment on the next line is still part of the same sentence.
      // Require aligned margins and units on BOTH sides of the soft break.
      const values=/^\(\s*[A-Za-zα-ωΑ-Ω]<sub>/u.test(l.text) && /[,;]$/.test(text) &&
        !/[.?!:]$/.test(prev) && !locked(b,cells,references) && !b.equation &&
        Math.abs(a.rect[0]-l.rect[0])<l.size*.65 && Math.abs(b.rect[0]-l.rect[0])<l.size*.65 &&
        Math.abs(l.rect[2]-b.rect[2])<l.size*1.6 && Math.abs(b.size-l.size)<l.size*.1 &&
        b.rect[1]>l.rect[1]+l.size*.65 && b.rect[1]-l.rect[3]<l.size*.6 &&
        /^[A-Za-zα-ωΑ-Ω]<sub>/u.test(b.text) && /\b(?:is|are|as|for|and|or|were)\b/i.test(plain(b.text)) &&
        [text,plain(b.text)].every(s=>/[=≈]\s*[-−+]?\d+(?:\.\d+)?\s*[a-zA-ZµμΩ°%]+/u.test(s)) &&
        (text.match(/[=≈]/g)||[]).length>=2;
      const ranking=!l.rotation && !l.ocr && !a.ocr && !a.rotation && !a.bold &&
        Math.abs(l.rect[0]-a.rect[0])<.8*l.size && FulltextText.continuesRanking(prev,text);
      if(list || tail || alloyList || thermoDef || wrappedSub || object || order || values || ranking) {
        l.equation=false;l.proseTail=true;
        if(ranking || alloyList || thermoDef)a.paragraphEnd=false;
      }
    }
  }
  // Journal sidebars often place each keyword on its own physical
  // line with no punctuation. Preserve each item's box, but allow it
  // the same usable width as the longest entry in this list.
  function keywordRows(lines,width,cells,refs) {
    const rows=new Map();
    for(let i=0;i<lines.length;i++) {
      const title=lines[i];
      if(!/^key\s*words?\s*[:：]?$/i.test(plain(title.text)) || locked(title,cells,refs))continue;
      const entries=[title];
      for(const l of lines.slice(i+1,i+17)) {
        const prev=entries.at(-1),size=title.size;
        if(locked(l,cells,refs) || l.equation || Math.abs(l.size-size)>size*.12 ||
           Math.abs(l.rect[0]-title.rect[0])>size*.54 || l.rect[2]-l.rect[0]>width*.34 ||
           l.rect[1]-prev.rect[1]<size*.84 || l.rect[1]-prev.rect[3]>size*.9 ||
           /[,;:。；，：\-‐–]$|^(?:abstract|introduction|references)\b/i.test(plain(l.text)))break;
        entries.push(l);
      }
      if(entries.length<4)continue;
      const right=Math.max(...entries.map(l=>l.rect[2]));
      if(lines.some(l=>!entries.includes(l) && l.rect[0]<right && l.rect[2]>title.rect[0] &&
         l.rect[1]<entries.at(-1).rect[3]-.3 && l.rect[3]>title.rect[1]+.3))continue;
      for(const l of entries)rows.set(l,right);
    }
    return rows;
  }
  // A decimal followed by an SI unit can look exactly like a numbered
  // section to a heading detector. Require the unit's right boundary.
  function startsMeasurement(text,includeInteger=false) {
    if(!includeInteger && !/^\d+\.\d+/.test(text))return false;
    // A PDF often flattens the exponent in magnetic moment per mass
    // to a plain 2. Require the entire compound unit, not the prefix "Am".
    if (/^\d+(?:\.\d+)?\s*A\s*[·⋅]?\s*m\s*[²2]\s*(?:[/∕]\s*kg|[·⋅]?\s*kg\s*(?:[−-]1|⁻¹))(?![\p{L}\p{N}])/u.test(text))return true;
    return /^\d+(?:\.\d+)?\s*(?:[fpnumμµkMGT]?(?:Hz|Pa|W|J|V|A|T|N|m|g|s|Ω|F|H|K)|[kKMGT]?HZ|Oe|dB|[kKM]?eV|emu|mol|M(?=\s+[A-Z][a-z]?[A-Z\d])|°[CF]|(?:wt|at|vol)\.?\s*%|%)(?!\p{L})/u.test(text);
  }
  // Inspect the start of a *physical* line before its fonts disappear.
  // A run-in label and its body can share one baseline and even one word
  // across a line break. Retain a compact hint, never send font tags.
  function leadStyle(glyphs,text) {
    if(!glyphs?.length)return;
    const strong=g=>g.bold || /bold|demi|black/i.test(g.fontName) || boldSubset.test(g.fontName);
    const slant=g=>g.italic || /italic|oblique/i.test(g.fontName);
    const first=glyphs[0];
    // A subset can have a purely opaque name and no weight flag. Accept
    // contrast for a numbered subsection or an exact caption label
    // terminating at a font change. A reference such as "Figure 8 shows"
    // must not turn into a caption.
    const s=plain(text);
    const numbered=/^\d+(?:\.\d+)+\.\s+[A-Z]/.test(s);
    const caption=s.match(/^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+[a-z]?|[IVX]+)[.:|](?=\s)/i);
    const contrast=(numbered || !!caption) && !strong(first) && !slant(first) &&
      /(?:^|\+)Adv(?:OT|TT)[\da-f]{8}$/i.test(first.fontName);
    const bold=strong(first) || contrast;
    if(!bold && !slant(first))return;
    const style=contrast ? g=>g.fontName===first.fontName : bold ? strong : slant;
    const split=glyphs.findIndex(g=>!style(g) && /\S/u.test(g.c));
    if(split<2 || split>115)return;
    const prefix=glyphs.slice(0,split).map(g=>g.c).join("").replace(/\s/g,"").normalize("NFKC");
    if(contrast){
      if(!glyphs[split]?.fontName)return;
      if(caption){
        if(prefix!==caption[0].replace(/\s/g,"") ||
           !/(?:^|\+)Adv(?:OT|TT)[\da-f]{8}(?:\+[\da-f]{2,4})?$/i.test(glyphs[split].fontName))return;
      }else if(!/[a-z]{3}\.$/.test(prefix) || !/^[A-Z]/.test(glyphs[split].c))return;
    }
    const merged=s.replace(/\s/g,"").normalize("NFKC");
    if(!merged.startsWith(prefix) || merged.length<=prefix.length+1)return;
    let role;
    if(/^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+[a-z]?|[IVX]+)\b/i.test(s) && prefix.length<20)
      role="caption";
    else if(bold && /^(?:supplementary(?:information|materials?)|supportinginformation)$/i.test(prefix))role="support";
    else if(/[.:：。]$/.test(prefix) && /\p{Ll}{2}/u.test(prefix) &&
      !/^(?:e\.g\.|i\.e\.|et al\.|vs\.|eq\.)$/i.test(prefix))role="lead";
    else if(bold && /^[\p{Lu}][\p{L}'’.-]+\s+[\p{Lu}][\p{L}'’.-]+(?:\s+[\p{Lu}][\p{L}'’.-]+)?\s+(?:is|was|has|joined|earned|obtained|received|graduated|completed)\b/u.test(s))
      role="name";
    if(role)return {role,bold,italic:!bold || slant(first),count:prefix.length,colon:/[:：]$/.test(prefix)};
  }

  // Balanced wrapping belongs to stand-alone headings, not the rest
  // of a paragraph beginning with a numbered run-in head.
  // A ligature or dash can be stored in a separate encoding of the
  // same subset. +fb / +20 denotes that encoding, not another weight.
  const boldSubset=/(?:Adv(?:OT|TT)[\da-f]{8}\.BI?|AdvGulliv-B|AdvMyrsemi_B|-(?:BC|BdC|BdCn|BdCond))(?:\+[\da-f]{2,4})?$/i;
  function strongFace(glyphs) {
    return glyphs.length>0 && glyphs.every(g=>boldSubset.test(g.fontName) ||
      /(?:bold|demi|black)(?:italic|oblique|MT|PS)?(?:\+[\da-f]{2,4})?$/i.test(g.fontName));
  }

  // Opaque subset names carry no weight information. Use them only as
  // equality keys within the same page, never as a database of publishers.
  function subsetKey(glyphs,panels=[]) {
    const code=s=>s?.match(/(?:^|\+)(Adv(?:OT|TT)[\da-f]{8})(?:\+[\da-f]{2,4})?$/i)?.[1];
    const g=glyphs.find(g=>/[A-Za-z]/.test(g.c));
    if(!g || !code(g.fontName))return;
    // Ignore panel letters when determining the surrounding caption's
    // face. The letter can use the heading face, even in "(B,C)".
    const name=new Map();
    let body;
    for(let i=0;i<glyphs.length;i++){
      const {c,fontName}=glyphs[i];
      if(!/[A-Za-z]/.test(c))continue;
      if(!name.has(fontName))name.set(fontName,code(fontName));
      const key=name.get(fontName);
      if(!key)return;
      if(/^[A-Za-z]$/.test(c) && /^[,(]$/.test(glyphs[i-1]?.c) &&
          /^[,)]$/.test(glyphs[i+1]?.c)){
        panels.push([key,c]);continue;
      }
      if(body && body!==key)return;
      body=key;
    }
    return body;
  }
  function printedLabels(blocks,allLines) {
    const face=b=>b?.lines?.[0]?.subsetKey;
    if(!blocks.some(face))return;
    const body=new Set(),titles=new Set(),labels=new Map();
    const cap=/^(?:FIG(?:URE)?\.?|TABLE)\s+(?:S?\d{1,4}[A-Z]?|[IVX]{1,5})[.:]?$/;
    const heading=/^(?:\d{1,2}\.\s+)?[A-Z][A-Z ,&-]{4,52}$/;
    const short=/^(?:Notes|Supporting Information|Supplementary (?:Data|Material|Information))$/;
    const badges=allLines.filter(l=>/^■$/.test(l.text));
    for(const b of blocks){
      if(b.lines.length>1){
        for(const l of b.lines)if(l.subsetKey && /[a-z]{3,}\s+[a-z]{3,}/.test(l.text))body.add(l.subsetKey);
        continue;
      }
      const key=face(b);
      if(!key || b.italic || b.leadStyle || b.keywordRow || b.rotation)continue;
      const s=b.text.trim(),[x,y,,Y]=b.rect;
      if(heading.test(s) && (/^\d{1,2}\.\s+/.test(s) ||
          badges.some(l=>l.rect[2]<=x && x-l.rect[2]<b.size*1.4 && l.rect[1]<Y && l.rect[3]>y)))titles.add(key);
      if(/^(?:KEYWORDS|OPEN ACCESS|EDITED BY|REVIEWED BY|SPECIALTY SECTION|COPYRIGHT|CORRESPONDENCE)$/.test(s))
        labels.set(key,(labels.get(key)||0)+1);
    }
    for(const [i,b]of blocks.entries()){
      const f=face(b);
      if(!f || b.lines.length!==1 || b.italic || b.leadStyle || b.keywordRow || b.rotation || body.has(f))continue;
      const t=b.text.trim(),next=blocks[i+1];
      if(cap.test(t) && next?.wrapContinuation && face(next) && face(next)!==f){
        b.lines[0].printBold=true;
        const panels=next.lines.flatMap(l=>l.subsetPanels||[]).filter(p=>p[0]===f).map(p=>p[1]).join("");
        if(panels && !next.leadStyle)next.leadStyle={role:"panels",panels};
      }else if((titles.has(f) && (heading.test(t) || short.test(t))) ||
          (labels.get(f)>=3 && /^\*?[A-Z][A-Z ]{4,30}$/.test(t)))b.lines[0].printBold=true;
    }
  }

  // A subset may draw /degree as a raised, control-coded glyph omitted
  // by the reader. There must be real, decoded ink before the unit. A
  // bare C (charge rate, carbon or sample label) never implies a degree.
  function degreeUnit(chars,visibility,before,{start,end,fontName,em},after) {
    if(!(em>0) || end[0]<=start[0] || end[0]-start[0]>1.25*em)return false;
    for(const [i,g] of chars.entries()){
      if(g.rotation || g.diagonal || !g.rect || !Number.isFinite(g.baseline) ||
         !/^[CF]$/.test(g.c) || visibility.get(i)===false || before.has(i))continue;
      const size=g.fontSize,dy=start[1]-g.baseline;
      if(!(size>0) || em<size*.4 || em>size*1.1 || dy<-.08*size || dy>.82*size ||
         Math.abs(g.rect[0]-end[0])>size*.22)continue;
      const prev=chars[i-1];
      if(prev && /[°º˚]/u.test(prev.c) && prev.rect && Math.abs(prev.rect[0]-start[0])<size*.35)return true;
      before.set(i,{c:"°",u:"°",fontName,fontSize:size,baseline:g.baseline,rotation:0,
        rect:[start[0],g.rect[1],end[0],g.rect[3]],scriptBase:true});
      return true;
    }
    // An angle, unlike a temperature, has no following C/F. A raised
    // degree glyph still needs an adjacent digit at the normal baseline.
    if (!after) return false;
    for (const [i,g] of chars.entries()) {
      if (!g.rect || g.diagonal || g.rotation || !/^\d$/.test(g.c) ||
          visibility.get(i)===false || after.has(i) || !Number.isFinite(g.baseline)) continue;
      const size=g.fontSize, rise=(start[1]-g.baseline)/size;
      if (!(size>0 && em>=size*.42 && em<size*.93 && rise>.18 && rise<.72) ||
          Math.abs(start[0]-g.rect[2])>size*.12) continue;
      const next=chars[i+1];
      if (next?.rect && next.rect[0]<end[0]+size*.1 && next.rect[0]>start[0]-size*.1 &&
          Math.abs(next.baseline-start[1])<size*.66 && /[°º˚℃℉]/u.test(next.c)) return true;
      after.set(i,{c:"°",u:"°",fontName,fontSize:size,rotation:0,baseline:g.baseline,
        rect:[start[0],g.rect[1],end[0],g.rect[3]],scriptBase:true,
        spaceAfter:next?.rect ? next.rect[0]-end[0]>size*.16 : g.spaceAfter,
        lineBreakAfter:g.lineBreakAfter,paragraphBreakAfter:g.paragraphBreakAfter});
      g.spaceAfter=g.lineBreakAfter=g.paragraphBreakAfter=false;
      return true;
    }
    return false;
  }

  function bylineName(author) {
    const name=plain(author.text).trim();
    return /^\p{Lu}[\p{L}’'-]+ (?:\p{Lu}\.? |[\p{Lu}][\p{L}’'-]+ )?\p{Lu}[\p{L}’'-]+$/u.test(name) &&
      !/\b(?:Abstract|Keywords?|Article|Research|Review|Supporting|Correspondence|Materials|Introduction|Methods|Results|Discussion|Experimental|Conclusions?|Information|Authors?)\b/i.test(name);
  }

  // A second or later institution can have its own centred byline. Match
  // its size, axis and gap to a verified name and address pair just above.
  function repeatedByline(lines,i,height) {
    const name=lines[i],address=lines[i+1],last=lines[i-1],em=name.size;
    const institution=/\b(?:University|Institute|School|College|Department|Laboratory|Faculty)\b/;
    const postcode=/\b\d{3,7}(?:-\d{3,5})?\b/;
    if(!address?.identifier || !last?.identifier || name.identifier || !(em>0) ||
       address.rect[1]>height*.43 || em<address.size*1.04 || em>address.size*1.7 ||
       !bylineName(name) || !institution.test(address.text) || !postcode.test(address.text) ||
       !postcode.test(last.text))return false;
    const mid=l=>(l.rect[0]+l.rect[2])/2;
    const panel=[last,name,address];
    if(!institution.test(last.text) && i>1)panel.unshift(lines[i-2]);
    const prior=lines[i-panel.length+1];
    if(!prior?.identifier || !institution.test(panel[0].text) || Math.abs(prior.size-em)>.08*em ||
       !/(?:\band\b|<sup>|[,*∗†‡])/u.test(prior.text) && !bylineName(prior))return false;
    panel.unshift(prior);
    return panel.every((l,j)=> (l===name || l.identifier) && !l.rotation && !l.tableCell &&
      !l.equation && !l.ocr && !l.diagonal && Math.abs(mid(l)-mid(name))<.85*em &&
      (j===0 || (l.rect[1]>=panel[j-1].rect[3]-.1*em && l.rect[1]-panel[j-1].rect[3]<2.25*em))) &&
      Math.abs((panel[1].rect[1]-prior.rect[3])-(address.rect[1]-name.rect[3]))<.65*em;
  }

  // Missing affiliations are often address *continuations*, not a new
  // family of institution names. Protect only rows corroborated by a
  // byline or a second contact in the same printed column.
  function publicationBylines(lines,height,captions){
    const nearby=(a,b,d=1.8)=>a && b && b.rect[1]>a.rect[1] &&
      b.rect[1]-a.rect[3]<b.size*d && b.rect[1]-a.rect[3]>-b.size*.18;
    const safe=l=>l && !l.equation && !l.tableCell && !l.rotation && !l.ocr && !captions.has(l);
    const name=s=>/^(?:\p{Lu}[\p{L}.'’-]* ){1,3}\p{Lu}[\p{L}.'’-]+$/u.test(s);
    const institution=/\b(?:Universit(?:y|ät|é|à)|Universidad|Institut(?:e)?|Laboratory|Department|School|College)(?!\p{L})/u;
    const titles=new Set(),initials=new Set();
    for(const [i,l] of lines.entries()){
      if(!safe(l) || !(l.size>0) || l.rect[1]>height*.39)continue;
      const p=lines[i-1],n=lines[i+1],s=plain(l.text),em=l.size;
      if(l.identifier && /[A-Z]{2}\b/.test(s) && /, and |, .+ and /.test(s)){
        for(const part of s.split(/,\s*(?:and )?| and /))if(name(part))titles.add(part);
      }
      if(!l.identifier && safe(p) && p.identifier && nearby(p,l) &&
          /\b\d{4,7}(?:[-–]\d{2,5})?\b/.test(s) && /, [\p{Lu}][\p{L}’ -]{2,35}$/u.test(s)){
        const marker=/^<sup>[§†‡*a-z\d]{1,3}<\/sup>/u.test(p.text);
        const follows=marker && institution.test(p.text) && /(?:\b(?:of|and)|,)$/.test(p.text) &&
          Math.abs(l.rect[2]-p.rect[2])<em*.35 && Math.abs(p.size-em)<em*.12;
        const foreign=p.size>=em*1.2 && Math.abs(p.rect[0]-l.rect[0])<.6*em &&
          /<sup>|[†‡⇑*]/u.test(p.text) && /,/.test(p.text) && institution.test(s) &&
          /(?:\bUniversit(?:ät|é|à)|\bUniversidad)(?!\p{L})/u.test(s) && s.split(",").length>=3;
        if(follows || foreign)l.identifier=true;
      }
      if(!safe(p) || !(p.size>em*1.14) || !nearby(p,l,2.7) || !safe(n))continue;
      // A margin proof query can share the name row. Check that the
      // first actual name aligns with the title AND the institution.
      const query=/^Q\d{1,2}\s+/.exec(s);
      if(query && n.identifier && institution.test(n.text) && nearby(l,n) && n.size<em*.88 &&
          /<sup>[*†‡⇑]<\/sup>/u.test(l.text) && Math.abs(p.rect[0]-n.rect[0])<.5*em){
        const start=l.glyphBoxes?.[query[0].trim().length]?.[1];
        const parts=s.slice(query[0].length).replace(/\s*[*†‡⇑]/gu,"").split(/,\s*/);
        if(parts.length>=3 && parts.every(name) && Math.abs(start-p.rect[0])<.5*em &&
            start-l.rect[0]>1.5*em)l.identifier=true;
      }
      // A centred dot can separate bullet points as well as names.
      // Require a continuous author-style pair plus a date or a smaller
      // institution, and retain the exact initials for contact footnotes.
      if(!/•$/u.test(s) || !nearby(l,n,.8) || Math.abs(l.rect[0]-n.rect[0])>.6*em ||
          Math.abs(n.size-em)>.08*em || !plain(n.text).includes("•"))continue;
      const tail=lines[i+2],parts=(s+" "+plain(n.text)).split(/\s*•\s*/u);
      if(!safe(tail) || tail.size>=em*.95 || !/^(?:Received|Submitted)[: ]/.test(tail.text) &&
         !(tail.identifier && institution.test(tail.text)) || parts.length<4 || !parts.every(name))continue;
      l.identifier=n.identifier=true;
      for(const full of parts)initials.add(full[0]+". "+full.split(" ").at(-1));
    }
    if(!titles.size && !initials.size)return;
    for(const [i,l]of lines.entries()){
      if(!safe(l) || l.rect[1]<.65*height || l.size>10)continue;
      const n=lines[i+1];
      if(initials.has(plain(l.text)) && safe(n) && n.identifier && nearby(l,n) &&
         Math.abs(l.rect[0]-n.rect[0])<l.size && /^e-?mail\s*:\s*\S+@/i.test(n.text))l.identifier=true;
      if(!l.identifier || !/\bcontact e-?mail:\s*\S+@/i.test(l.text))continue;
      // A list of positions is a contact footnote only when every
      // preceding name row repeats at least two full names in the byline.
      const org=lines[i-1];
      if(!safe(org) || !nearby(org,l) || !/\b(?:is|are) with\b/.test(org.text) || !institution.test(org.text) ||
         Math.abs(org.rect[0]-l.rect[0])>l.size || Math.abs(org.size-l.size)>.1*l.size)continue;
      const rows=[];
      for(let j=i-2;j>=Math.max(0,i-7);j--){
        const row=lines[j];
        if(!safe(row) || !nearby(row,lines[j+1]) || Math.abs(row.size-l.size)>.1*l.size ||
            Math.abs(row.rect[0]-l.rect[0])>2*l.size ||
            [...titles].filter(t=>plain(row.text).includes(t)).length<2)break;
        rows.push(row);
      }
      if(rows.length){for(const row of rows)row.identifier=true;org.identifier=true;}
    }
  }

  // A centred address can change its left margin on every row. After
  // an indexed institution a postal line or the last email can close
  // the block. A postal line must not stop the next affiliation.
  function centeredContacts(lines,height,captionLines) {
    for(const [i,author] of lines.entries()){
      if(!author.identifier || author.rotation || !(author.size>0) || author.rect[1]>height*.36 ||
         (author.text.match(/<sup>[^<]{1,8}<\/sup>/g)||[]).length<2 || author.text.includes("@"))continue;
      const axis=(author.rect[0]+author.rect[2])/2;
      const rows=[];
      let institution=false, end=0, postalEnd=0;
      for(const l of lines.slice(i+1,i+15)){
        const prev=rows.at(-1)||author, em=l.size;
        if(!(em>=author.size*.57 && em<=author.size*1.04) || l.rotation || l.equation ||
           l.tableCell || l.biography || captionLines.has(l) || l.rect[3]>height*.49 ||
           l.rect[1]<prev.rect[3]-em*.35 || l.rect[1]-prev.rect[3]>em*1.25 ||
           Math.abs((l.rect[0]+l.rect[2])/2-axis)>em*.72 ||
           /^(?:abstract|key\s*words?|introduction|summary|highlights?|fig(?:ure)?|table)\b/i.test(plain(l.text)) ||
           /\b(?:we|this study|was|were|funded|supported|authors? contributed)\b/i.test(l.text))break;
        if(/^<sup>[^<]{1,9}<\/sup>/.test(l.text) &&
           /\b(?:university|institut[eoa]|department|cent(?:re|er)|school|college|laboratory|faculty)\b/i.test(l.text))
          institution=true;
        rows.push(l);
        const address=plain(l.text);
        if(institution && /[,，]\s*$/u.test(prev.text) &&
           Math.abs(prev.size-em)<em*.1 && !l.bold && address.length<=140 &&
           /^\p{Lu}/u.test(address) && /[,，]/u.test(address) &&
           /\b(?:\d{4,7}(?:-\d{3,4})?|\d{3}-\d{4}|[A-Z]{1,2}\d[A-Z\d]?\s+\d[A-Z]{2})\b/.test(address) &&
           !/^(?:received|revised|accepted|published|available|funding|grant|doi|copyright)\b|[=;!?]|\b(?:grant|award|project|measured|prepared|using|based on)\b/i.test(address))
          postalEnd=rows.length;
        if(institution && /[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,}\b/i.test(l.text))end=rows.length;
        else if(end)break;
      }
      if(end || postalEnd)for(const l of rows.slice(0,end || postalEnd))l.identifier=true;
    }
  }

  // Some journals centre a short byline between a title and the complete
  // submission history, with affiliations only at the foot of the page.
  // Use accents for matching only. Do not retype the original name.
  // Protect the printed address as a unit, including bylines whose
  // diacritics became digits in a legacy OCR layer. Do not reconstruct
  // the names. Require affiliation and submission cues in the same lane.
  function addressGroups(lines,height,captions){
    for(const [i,l] of lines.entries()){
      const by=lines[i-1],t=lines[i-2],after=lines[i+1],a=plain(l.text),em=l.size;
      if(l.rotation || l.tableCell || l.equation || captions.has(l) || !(em>0))continue;
      if(l.rect[1]<height*.19 && /^ORIGINAL (?:PAPER|ARTICLE|RESEARCH)$/i.test(a) &&
          after && after.size>1.35*em && after.rect[1]>l.rect[3] &&
          after.rect[1]-l.rect[3]<7*em && plain(after.text).length>23 &&
          Math.abs(after.rect[0]-l.rect[0])<em)l.identifier=true;
      if(!by?.rect || !t?.rect || by.rotation || by.tableCell || by.equation ||
         captions.has(by) || by.size<em*.93 || by.size>em*1.85 ||
         Math.abs(by.rect[0]-l.rect[0])>em*2 || l.rect[1]<by.rect[3]-em*.16 ||
         l.rect[1]-by.rect[3]>em*1.6 || !/[,，]/.test(a) || !/\b\d{4,7}\b/.test(a) ||
         /\b(?:founded|supported|grants?|funded|acknowledge|received|thanks?|measured|was|using|performed)\b/i.test(a))continue;
      const name=plain(by.text);
      if(l.rect[1]<height*.42 && after?.identifier && /^\(?(?:received|submitted)\b/i.test(plain(after.text)) &&
         after.rect[1]>=l.rect[3]-em*.25 && after.rect[1]-l.rect[3]<em*2 &&
         /^(?:Institute|University|Laboratory|Centre|Department|School|College)\b/i.test(a) &&
         t.size>=by.size && t.rect[3]<=by.rect[1] && by.rect[1]-t.rect[3]<3.5*by.size &&
         !t.identifier && !t.equation && (t.bold || t.size>by.size*1.18) &&
         /^(?:[\p{Lu}0-9]\.\s*){1,3}[\p{Lu}’'-]{3,}(?:\s*(?:,\s*|and\s+|&\s*)(?:[\p{Lu}0-9]\.\s*){1,3}[\p{Lu}’'-]{3,}){0,8}$/u.test(name))
        by.identifier=l.identifier=true;
      // Later footnote addresses can use an international variant of
      // "university". The same name must be in a confirmed byline.
      if(l.rect[1]>height*.68 && em<=10 && Math.abs(em-by.size)<.12*em &&
         /\b(?:Universit[aye]|Universidad|Universidade|Universitat|Institut[eos]?|Instituut|Laboratoire|Laboratory|Department)\b/iu.test(a.normalize("NFD").replace(/\p{M}/gu,"")) &&
         /^(?:\p{Lu}\.\s*){1,3}\p{Lu}[\p{L}'’-]{2,}$/u.test(name) &&
         lines.some(p=>p.identifier && p.rect[1]<height*.42 && p.size>=by.size &&
          plain(p.text).split(/\s*(?:,|·|&|\band\b)\s*/).some(n=>n===name)))
        by.identifier=l.identifier=true;
    }
  }

  // A compact byline can lose every word space. Confirm real names
  // against the contact addresses before protecting either. Do not
  // extend protection across a gap, another column or ordinary prose.
  function contactNames(lines,by,height,captions){
    const compact=s=>s.normalize("NFC").replace(/\s+/g,"");
    const names=compact(plain(by.text));
    const protectedRows=[];
    const people=[];
    for(const [i,l] of lines.entries()){
      if(l.rect[1]<height*.65 || l.size>by.size*1.05)continue;
      const name=/^(?:and\s+)?([^,]{5,62}),\s*(?:Laborato(?:ry|ire)|Department|Facult[yé]|Institute?|University|Université|School|Centre)(?!\p{L})/iu.exec(plain(l.text))?.[1];
      if(!name || !bylineName({text:name}) || !names.includes(compact(name)))continue;
      const group=[];
      for(const row of lines.slice(i,i+6)){
        const prev=group.at(-1);
        if(row.equation || row.rotation || row.tableCell || captions.has(row) ||
           !row.rect || Math.abs(l.size-row.size)>.13*l.size ||
           Math.abs(row.rect[0]-l.rect[0])>.8*l.size ||
           prev && (row.rect[1]-prev.rect[1]<.6*l.size || row.rect[1]-prev.rect[3]>.7*l.size) ||
           /\b(?:is|was|were|are|supported|grants?|funded|acknowledge|thanks?|measured)\b/i.test(plain(row.text)))break;
        group.push(row);
        if(/\b(?:contact\s+)?e-?mail\s*:\s*[^\s@]+@[^\s@]+\./i.test(plain(row.text))){
          protectedRows.push(...group);
          people.push(compact(name));
          break;
        }
      }
    }
    if(!people.length || ![people.join("and"),people.join(","),people.join("&")].includes(names))return;
    by.identifier=true;
    for(const l of protectedRows)l.identifier=true;
  }

  function publicationHistory(lines,height,captionLines) {
    for(const [i,date] of lines.entries()){
      if(date.rect[1]>height*.48 || date.equation || date.rotation || captionLines.has(date))continue;
      const s=plain(date.text).trim(),next=lines[i+1],prev=lines[i-1],em=date.size;
      if(em<=11 && /^(?:\(Received\s+[A-Z][a-z]{2,8}\s+\d{1,2},\s*(?:19|20)\d{2}\)|Received:\s*\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d\d\s*\/\s*(?:published online|accepted):\s*\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d{2})$/i.test(s)){
        date.identifier=true;
        continue;
      }
      if(/^received in revised form:?$/i.test(s) && next && prev?.identifier &&
         /^received\b/i.test(plain(prev.text)) && /^\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d{2}$/.test(plain(next.text)) &&
         next.rect[1]>date.rect[1] && next.rect[1]-date.rect[3]<em && Math.abs(em-next.size)<em*.15 &&
         Math.abs(next.rect[0]-date.rect[0])<em*.5 && Math.abs(prev.rect[0]-date.rect[0])<em*.5)
        date.identifier=next.identifier=true;
      if(!/^\((?:submitted|received)\b.{3,52}\b(?:19|20)\d\d\b.{0,85}\b(?:accepted|in revised form)\b.{1,28}\b(?:19|20)\d\d\)$/i.test(s))continue;
      date.identifier=true;
      const title=lines[i-2],by=prev;
      if(!title || !by || by.rotation || by.equation || captionLines.has(by) ||
         title.size<by.size*1.35 || by.size<em*.9 || by.size>em*1.8 ||
         by.rect[1]<title.rect[3]-em*.2 || by.rect[1]-title.rect[3]>em*2.5 ||
         date.rect[1]<by.rect[3]-em*.2 || date.rect[1]-by.rect[3]>em*3)continue;
      const centered=l=>Math.abs(l.rect[0]+l.rect[2]-by.rect[0]-by.rect[2])<em*4;
      // A PDF accent can be supplied as U+0308 or already composed
      // with its vowel. Ignore a spurious space only in the name probe.
      const names=plain(by.text).normalize("NFD").replace(/(\p{M})\s+(?=\p{Ll})/gu,"$1").normalize("NFC").split(/\s*(?:,|\band\b|&)\s*/).filter(Boolean);
      if(centered(title) && centered(date) && names.length>0 && names.length<=7 &&
         names.every(text=>bylineName({text})))by.identifier=true;
      if(centered(title) && centered(date))contactNames(lines,by,height,captionLines);
    }
  }

  function soloByline(title,author,address,height) {
    if(!title?.rect || title.identifier || title.equation || title.tableCell ||
       author.equation || author.tableCell || address.rect[1]>height*.45 ||
       author.size<address.size*1.09 || author.size>address.size*1.95 ||
       title.size<author.size*1.08 || title.rect[3]>author.rect[1] ||
       author.rect[1]-title.rect[3]>author.size*2.5 ||
       address.rect[1]<author.rect[3] || address.rect[1]-author.rect[3]>author.size*1.7 ||
       Math.abs(address.rect[0]-author.rect[0])>author.size*2.4 &&
         !(Math.abs(address.rect[2]-author.rect[2])<author.size &&
           Math.abs(title.rect[2]-author.rect[2])<author.size))return false;
    return bylineName(author);
  }

  // A raised sign after a chemical species has no following baseline
  // character. Use the original sign position and the nearest atom, even
  // when the last character in the text stream is itself a subscript.
  function attachCharge(chars,visibility,after,{start,end,em,operator,fontName}){
    if(operator!=="−" || !(em>=2 && em<32) || !/^(?:[A-Z]{6}\+)?(?:TeX_CM_Maths_Symbols|AdvP4C4E74|AdvMacMthSyN)$/.test(fontName))return false;
    let prior=-1,best=.18;
    for(let i=0;i<chars.length;i++){
      const g=chars[i];
      if(!g.rect || g.rotation || g.diagonal || visibility.get(i)===false ||
          !Number.isFinite(g.baseline) || !/^[A-Za-z0-9]$/.test(g.c))continue;
      const dx=Math.abs(start[0]-g.rect[2])/em,dy=(start[1]-g.baseline)/em;
      if(dx>=best || dy<-.1 || dy>1.16)continue;
      best=dx;prior=i;
    }
    if(prior<0 || after.has(prior))return false;
    const p=chars[prior];
    let base;
    for(let j=prior;j>=Math.max(0,prior-4);j--){
      const g=chars[j];
      if(!g.rect || visibility.get(j)===false || g.rotation || g.diagonal ||
          !/^[A-Za-z0-9]$/.test(g.c) || !Number.isFinite(g.baseline) ||
          j<prior && (g.lineBreakAfter || chars[j+1].rect[0]-g.rect[2]>em*.27 ||
              start[0]-g.rect[2]>em*2.6))break;
      if(!/^[A-Z]$/.test(g.c))continue;
      const rise=(start[1]-g.baseline)/g.fontSize;
      if(em>g.fontSize*.46 && em<g.fontSize*.87 && rise>.11 && rise<.68)base=g;
      break;
    }
    if(!base)return false;
    const next=chars[prior+1];
    if(next?.rect && Math.abs(next.baseline-start[1])<em*.32 &&
       next.rect[0]<end[0]+em*.3 && next.rect[2]>start[0]-.1)return false;
    const right=Math.max(end[0],start[0]+em*.58);
    const sign={c:operator,u:operator,fontName,mathFont:true,fontSize:em,rotation:0,
      rect:[start[0],start[1]-em*.21,right,start[1]+em*.76],baseline:start[1],
      spaceAfter:p.spaceAfter && !/^[,.;:)\]]$/.test(next?.c||""),
      lineBreakAfter:p.lineBreakAfter,paragraphBreakAfter:p.paragraphBreakAfter};
    p.spaceAfter=p.lineBreakAfter=p.paragraphBreakAfter=false;
    after.set(prior,sign);
    return true;
  }

  // In two-column papers the dash between subpanels or equation numbers
  // can be the last printed glyph on a line. In TeX symbol subsets its
  // byte may have no text counterpart and a nominal advance of 0.25 em.
  // Recover both the text and its painted width only with paired labels.
  function wrappedRange(chars,visibility,after,{start,end,em,fontName}){
    if(!(em>2 && em<=30))return false;
    for(let i=2;i<chars.length;i++){
      const p=chars[i];
      if(p.c!==")" || p.rotation || p.diagonal || !p.rect || visibility.get(i)===false ||
         !Number.isFinite(p.baseline) || Math.abs(p.baseline-start[1])>.45 ||
         Math.abs(p.rect[2]-start[0])>.23*em || after.has(i))continue;
      const tail=chars.slice(Math.max(0,i-5),i+1).map(g=>g.c).join("");
      if(!/\((?:[a-z]|\d{1,3}[a-z]?)\)$/i.test(tail))continue;
      let j=i+1;
      while(j<chars.length && j<=i+3 && (!chars[j].c?.trim() || visibility.get(j)===false))j++;
      const next=chars[j];
      if(!next?.rect || next.c!=="(" || next.rotation || next.diagonal ||
         !Number.isFinite(next.baseline) || next.rect[0]>start[0]-em ||
         p.baseline-next.baseline<.68*em || p.baseline-next.baseline>2.6*em ||
         !/^\((?:[a-z]|\d{1,3}[a-z]?)\)/i.test(chars.slice(j,j+6).map(g=>g.c).join("")))continue;
      const advance=Math.max(end[0]-start[0],em*.77);
      if(advance>em*1.18)continue;
      after.set(i,{c:"−",u:"−",fontName,mathFont:true,fontSize:em,rotation:0,
        rect:[start[0],p.rect[1],start[0]+advance,p.rect[3]],baseline:start[1],
        spaceAfter:false,lineBreakAfter:true,paragraphBreakAfter:p.paragraphBreakAfter});
      p.spaceAfter=p.lineBreakAfter=p.paragraphBreakAfter=false;
      return true;
    }
    return false;
  }

  // A minus can be the last printed character in a column. It may
  // survive only in the operator list, after a raised prime and before
  // the imaginary component. Never infer a missing sign from a gap.
  function primeOperator(chars,visibility,after,{start,end,operator,em,fontName},decode) {
    if(!/^[+−]$/u.test(operator) || !(em>2 && em<=32) ||
       end[0]-start[0]<em*.3 || end[0]-start[0]>em*1.25)return false;
    for(let i=1;i+1<chars.length;i++){
      const prime=chars[i],prev=chars[i-1],next=chars[i+1];
      if(!prime.rect || Math.abs(prime.rect[2]-start[0])>em*.8 || !/^[′″]$/u.test(decode(prime,i)) ||
         !/^[ij]$/.test(decode(next,i+1)) || after.has(i) || !next.rect || !prev.rect ||
         Math.abs(prev.rect[2]-prime.rect[0])>em*.25)continue;
      const indexed=i>=2 && /^[a-z]$/.test(decode(prev,i-1)) && prev.fontSize<em*.85 &&
        start[1]-prev.baseline>em*.08 && start[1]-prev.baseline<em*.46;
      const j=i-(indexed?2:1),base=chars[j];
      if(!base.rect || !/^[α-ωΑ-ΩA-Za-z]$/u.test(decode(base,j)) ||
         indexed && Math.abs(base.rect[2]-prev.rect[0])>em*.25 ||
         !chars.slice(j,i+2).every((g,k)=>!g.rotation && !g.diagonal &&
           Number.isFinite(g.baseline) && visibility.get(j+k)!==false) ||
         Math.abs(base.baseline-start[1])>.45 || Math.abs(prime.baseline-start[1])>.6*em)continue;
      const wrap=base.baseline-next.baseline>em*.7 && base.baseline-next.baseline<em*2.4 &&
        next.rect[0]<start[0]-em*2;
      if(!wrap && (Math.abs(next.baseline-start[1])>.45 || Math.abs(next.rect[0]-end[0])>em*.74))continue;
      after.set(i,{c:operator,u:operator,fontName,mathFont:true,fontSize:em,rotation:0,
        rect:[start[0],base.rect[1],end[0],base.rect[3]],baseline:start[1],
        spaceAfter:false,lineBreakAfter:wrap,paragraphBreakAfter:false});
      prime.spaceAfter=prime.lineBreakAfter=prime.paragraphBreakAfter=false;
      return true;
    }
    return false;
  }

  function spacedBinary(chars,visibility,start,end,operator,em,decode=g=>g.c) {
    if(!/^[×∼−+±]$/u.test(operator) || !(em>0 && em<=80))return false;
    // A printed operator needs a matching operand on both sides.
    // The left operand can finish in a subscript, e.g. a gas state.
    // Whitespace alone cannot imply a sign or a power of ten.
    const pad=Math.min(7,Math.max(2.4,em*.65));
    let left=false,right=false;
    for(let i=0;i<chars.length;i++){
      const g=chars[i];
      if(g.rotation || g.diagonal || !g.rect || !Number.isFinite(g.baseline) ||
          visibility.get(i)===false)continue;
      const before=start[0]-g.rect[2],after=g.rect[0]-end[0];
      const dy=Math.abs(g.baseline-start[1]);
      const signed=operator==="−" || operator==="+";
      // An approximate value can follow a variable with a lower index,
      // e.g. an energy symbol followed by its SFE subscript and ∼ 150.
      // Require printed ink, a lowered letter and a baseline digit.
      if(operator==="∼" && before>=-.3 && before<pad && g.fontSize>=.45*em && g.fontSize<.88*em &&
          start[1]-g.baseline>=.1*em && start[1]-g.baseline<=.42*em && /^[A-Za-z]$/.test(decode(g,i)))left=true;
      if(before>=-.3 && before<pad && dy<=(signed ? em*.49 : .45)){
        const c=decode(g,i);
        if(/^\d$/.test(c) || operator!=="∼" && /^[)\]]$/.test(c) ||
            signed && /^[A-Zα-ωΑ-Ω]$/u.test(c) || operator==="×" && /^[a-z]$/.test(c))left=true;
      }
      if(after>=-.3 && after<pad && dy<=.45){
        const c=decode(g,i);
        if(/^\d$/.test(c) || signed && /^[A-Zα-ωΑ-Ω]$/u.test(c))right=true;
      }
      if(left && right)return true;
    }
    return false;
  }

  // Some PDFs print the outer parenthesis at the height of a chemical
  // state and the equilibrium index on the ordinary baseline. Restore
  // the style only if an exact parallel example exists in this paragraph.
  function repeatedIndex(text) {
    if(text.includes("</sub>*<sub>"))text=text.replace(
      /([a-zA-ZΑ-Ωα-ω])<sub>([a-z]{1,4})<\/sub>\*<sub>([a-z]{1,4})<\/sub>/gu,
      (raw,base,left,right)=>{
        const term=base+"<sub>"+left+right+"</sub>";
        return text.includes(term) ? term+"<sup>*</sup>" : raw;
      });
    if(!text.includes("))</sub>"))return text;
    const ratios=/(\([pP]<sub>[A-Z][A-Za-z0-9]{0,20}\((?:g|s|l|aq)\)<\/sub>\s*\/\s*[pP]<sub>[A-Z][A-Za-z0-9]{0,20}\((?:g|s|l|aq)\))\)<\/sub>([a-z]{1,5})\b/gu;
    return text.replace(ratios,(raw,ratio,index)=>{
      const proper=ratio+"</sub>)<sub>"+index+"</sub>";
      return text.includes(proper) ? proper : raw;
    });
  }

  function titleStyle(block,bodySize=0) {
    const rows=block.lines;
    if(!(block.size>=11) || rows.length<2 || rows.length>4 || block.rotation ||
        block.leadStyle || rows.some(l=>l.identifier || l.equation || l.tableCell || l.keywordRow ||
          Math.abs(l.size/block.size-1)>.11))return;
    const title=plain(block.text);
    const unnumbered=title.replace(/^(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+/,"");
    if(title.length>360 || /[.?!]\s+[a-z]{2}|^(?:fig(?:ure)?\.?|table|scheme|plate)\s*\d/i.test(unnumbered))return;
    const [x,,r]=block.rect;
    const centered=rows.some(l=>l.rect[0]-x>block.size*.85) &&
      rows.every(l=>Math.abs(l.rect[0]+l.rect[2]-x-r)<block.size*.86);
    // Paragraphs of two to four lines are common at 11–12 pt. A false
    // title invokes both word grouping and CSS balancing on every line.
    // Require a positive signal independent of the absolute font size.
    const identified=rows.every(l=>/^(?:doc|paragraph)_title$/.test(l.ai?.role));
    const large=bodySize>0 ? block.size>=bodySize*1.12 : block.size>=13;
    const section=unnumbered!==title && unnumbered.length<=140 && /^[A-Z]/.test(unnumbered) &&
      !/^(?:[GKM]?Hz|[KM]?Pa|K|[KM]?Oe|V|[KM]?A|W|[μm]?F|T)\b/.test(unnumbered);
    const indented=rows[0].rect[0]-x>block.size*.58 && rows[1].rect[0]-x<block.size*.35;
    if(!centered && !identified && !block.bold && (!large && !section || indented ||
        /^[a-z]/.test(unnumbered) || /[.,;:][)"’”\]]*$/.test(unnumbered)))return;
    return {role:"title",centered};
  }

  function boldPanels(glyphs){
    let letters="";
    for(let i=1;i<glyphs.length-1;i++){
      const g=glyphs[i];
      if(/^[a-z]$/i.test(g.c) && glyphs[i-1].c==="(" && glyphs[i+1].c===")" &&
          (g.bold || /bold|demi|black/i.test(g.fontName)))letters+=g.c;
    }
    return letters;
  }

  // Years and a university are normal in an author biography. In contrast
  // to an affiliation, the paragraph starts with a subject and a verb.
  function biographies(lines) {
    const result=new Set();
    // Membership dates often sit between a name and its verb. The
    // qualification itself sometimes wraps to the following baseline.
    const starts=/^(?:(?:Dr|Prof)\.?\s+)?\p{Lu}[\p{L}.’'-]+(?:\s+\p{Lu}[\p{L}.’'-]+){1,3}(?:\s+\((?:[A-Z]{1,3}['’]\d{2}[-–—]?){1,6}\))?\s+(?:is|was|has|joined|earned|obtained|received|graduated|completed)\b/u;
    const evidence=/\b(?:[BM]\.\s*(?:Sc?|Eng|A)\b|Ph\.?\s*D|professor|research(?:er)?|university|academy|fellow|postdoctoral|doctorate|student|degrees?|institute|was born (?:in|on|at))\b/i;
    const adjacent=(first,prev,next)=>Math.abs(next.rect[0]-first.rect[0])<=first.size*1.8 &&
      next.rect[1]-prev.rect[1]>=first.size*.6 && next.rect[1]-prev.rect[3]<=first.size*.75 &&
      Math.abs(next.size-first.size)<=first.size*.14;
    for(let i=0;i<lines.length;i++){
      const l=lines[i], first=plain(l.text);
      if(!starts.test(first) || FulltextText.withoutEmail(first)!==first)continue;
      const following=lines[i+1];
      if(!evidence.test(first) && !(following && !/[.!?]$/.test(first) &&
          adjacent(l,l,following) && evidence.test(plain(following.text))))continue;
      result.add(l);
      for(let j=i+1;j<lines.length && j<i+96;j++) {
        const prev=lines[j-1],next=lines[j],s=plain(next.text);
        if(!adjacent(l,prev,next) || starts.test(s) ||
            prev.paragraphEnd && /[.!?]$/.test(plain(prev.text)) && prev.rect[2]<l.rect[2]-l.size*4 &&
            !/^(?:(?:Mr|Ms|Dr|Prof)\. |(?:He|She|His|Her|They|Their)\b|(?:From|Since|In|Prior to) (?:19|20)\d\d\b)/.test(s) ||
            /^(?:abstract|keywords?|references|©|correspond(?:ence|ing author)|e-?mail|[*†‡]|https?:|acknowledg(?:e)?ments?|appendix\b|publisher['’]s note|author contributions?|\[\d+\]\s+[A-Z]\.)/i.test(s) ||
            FulltextText.withoutEmail(s)!==s)break;
        result.add(next);
      }
    }
    return result;
  }

  // Some producers paint a scientific quantity in three operations:
  // prose + mantissa + units, the power of ten, and the unit exponent.
  // Use their *printed* positions. A separate minus needs its own ink
  // evidence. A cropped or unknown mark must not silently flip a sign.
  function mergePowers(lines,marks) {
    if(!marks || lines.length<3)return lines;
    const out=[];
    for(let i=0;i<lines.length;i++){
      const a=lines[i], b=lines[i+1], c=lines[i+2];
      out.push(a);
      if(!c || !a.glyphBoxes?.length || !b.glyphBoxes?.length || !c.glyphBoxes?.length ||
          [a,b,c].some(l=>l.identifier || l.ocr || l.rotation || l.tableCell) ||
          !/^[−+-]?\d{1,3}$/.test(b.text))continue;
      const q=a.text.match(/^(.{10,}?\b\d+(?:\.\d+)?\s*[×x]\s*10)\s+([A-Za-zµμ]{1,4}(?:\s+[A-Za-zµμ]{1,4})?)$/u);
      const power=c.text.match(/^<sup>([−+-]?\d{1,2})<\/sup>([.,;:]?)$/);
      if(!q || !power)continue;
      const u=q[2].replace(/\s/g,"");
      const boxes=a.glyphBoxes, split=boxes.length-u.length, zero=boxes[split-1];
      if(!zero || zero[0]!=="0" || boxes.slice(split).map(g=>g[0]).join("")!==u)continue;
      const em=a.size,x=a.rect[2], last=c.glyphBoxes[0];
      if(b.size>=.87*em || b.size<.4*em || b.rect[0]<zero[3]-.21*em ||
         b.rect[0]>zero[3]+.36*em || b.rect[2]>boxes[split][1]+.12*em ||
         a.rect[3]-b.rect[3]<em*.15 || a.rect[3]-b.rect[3]>em*.8 ||
         Math.abs(b.rect[1]-last[2])>em*.12 || Math.abs(b.rect[3]-last[4])>em*.12 ||
         c.rect[0]<x-.1*em || c.rect[0]>x+em*.9)continue;
      const mid=(b.rect[1]+b.rect[3])/2;
      const signs=marks.filter(([,l,t,r,d])=>l>=x-em*.13 && r<c.rect[0]+em*.13 &&
        Math.abs((t+d)/2-mid)<em*.22);
      if(signs.length>1 || signs.some(([ch,l,t,r,d])=>ch!=="−" || d-t>em*.14 ||
            r-l<em*.2 || r-l>em*.8) || signs.length && /^[−+-]/.test(power[1]) ||
          !signs.length && c.rect[0]-x>em*.2)continue;
      const sign=signs.length?"−":"";
      const text=q[1].replace(/\s*[×x]\s*10$/u," × 10")+"<sup>"+b.text+"</sup> "+q[2]+
        "<sup>"+sign+power[1]+"</sup>"+power[2];
      out[out.length-1]={...a,text,equation:false,paragraphEnd:c.paragraphEnd,
        rect:bounds(bounds(a.rect,b.rect),c.rect),dehyphenate:c.dehyphenate,
        glyphBoxes:[...boxes.slice(0,split),...b.glyphBoxes,...boxes.slice(split),...signs,...c.glyphBoxes],
        ruleRects:[a,b,c].flatMap(l=>l.ruleRects||[]).concat(signs.map(g=>g.slice(1))),
        bitmapRects:[a,b,c].flatMap(l=>l.bitmapRects||[])};
      i+=2;
    }
    return out;
  }

  // Only merge same-column prose with a full previous baseline. A list
  // marker, a panel letter or journal flush-left abbreviation need not
  // introduce a paragraph. Do not cross a real indent or a new caption.
  // Some journals have neither an indent nor a paragraph flag between
  // disclosures. A new printed label after a URL or a complete statement
  // is still a separate paragraph. Names in a contributor list are not.
  function noticeStart(previous, line) {
    if (!previous || !line.leadStyle?.bold) return false;
    if (line.leadStyle.role==="support") return true;
    if (line.leadStyle.role!=="lead" || !line.leadStyle.colon) return false;
    const end=plain(previous.text).trim();
    if (/https?:\/\/\S+$/i.test(end)) return true;
    return /[.?!]$/.test(end) &&
      /^(?:competing (?:financial )?interests?|conflicts? of interest|informed consent statement|institutional review board statement|ethics (?:statement|approval)|author contributions?|data availability(?: statement)?|funding|acknowledg(?:e)?ments?)\s*:/i.test(plain(line.text).trim());
  }

  // Contributor labels can start mid-line, span two rows and include
  // lowercase particles. Retain only the bold ink, with a boundary at
  // every regular run. A line without a bold ending or colon cannot
  // contribute to a wrapped name.
  function creditInk(glyphs) {
    const strong=g=>g.bold || /bold|demi|black/i.test(g.fontName) || boldSubset.test(g.fontName);
    if(!glyphs.length || !(strong(glyphs.at(-1)) || glyphs.some(g=>g.c===":" && strong(g))))return "";
    let ink="";
    for(const g of glyphs){
      if(!g.c.trim())continue;
      if(strong(g))ink+=g.c;
      else if(!ink.endsWith("|"))ink+="|";
    }
    return ink.includes(":") || !ink.endsWith("|") ? ink.normalize("NFKC") : "";
  }

  function printedContributors(lines,text) {
    if(!lines.some(l=>l.creditInk?.includes(":")))return [];
    const s=plain(text);
    const ink=lines.map(l=>l.creditInk||"|").join("");
    const names=[];
    for(const m of s.matchAll(/(?:^|[.;]\s+)((?:\p{L}[\p{L}’.'-]*\s+){1,4}\p{Lu}[\p{L}.’'-]+):/gu)){
      const key=m[1].replace(/\s/g,"").normalize("NFKC");
      if(key.length<=64 && ink.includes(key+":"))names.push(key);
    }
    return names;
  }

  function creditLabels(lines) {
    let known=0;
    for(const [i,l] of lines.entries()) {
      if (!l.leadStyle?.bold || !l.leadStyle?.colon) continue;
      const full=/^(?:\p{Lu}[\p{L}.’'-]*\s+){1,4}\p{Lu}[\p{L}.’'-]+[：:]/u;
      const s=plain(l.text).trim();
      // A family name may start the next line after the first name.
      const prior=i && plain(lines[i-1].text).trim().match(/[.;]\s+(\p{Lu}[\p{L}.’'-]*)$/u);
      if (full.test(s) || known && prior && full.test(prior[1]+" "+s))known++;
      if(known>=2)return true;
    }
    return false;
  }

  // The leader and page number belong to the printed page. A translator
  // must never see a long run of periods or join two separate entries.
  // Require at least three aligned rows and exact ownership of each dot.
  function contentsRows(lines,refs) {
    const entries=[];
    for(const l of lines){
      if(!l.glyphBoxes?.length || l.rotation || l.ocr || refs.has(l) || l.tableCell ||
         l.identifier || l.text.length>1800 || !l.text.includes(".") || !/[a-zA-Z]{3}/.test(l.text))continue;
      const match=/\s+((?:\.\s*){8,}\d{1,4})\s*$/.exec(l.text);
      if(!match || match.index<3)continue;
      const tail=match[1].replace(/\s/g,"");
      const boxes=l.glyphBoxes.filter(g=>g[0]?.trim());
      const split=boxes.length-tail.length;
      if(split<3 || boxes.slice(split).map(g=>g[0]).join("")!==tail ||
         boxes[split][1]<Math.max(...boxes.slice(0,split).map(g=>g[3]))-.1 ||
         boxes.slice(split).some((g,i)=>g[1]<=boxes[split+i-1][1]))continue;
      entries.push({l,match,head:boxes.slice(0,split),dots:boxes.slice(split)});
    }
    if(entries.length<3)return lines;
    const map=new Map();
    for(const {l,match,head,dots} of entries){
      if(entries.filter(({l:q})=>Math.abs(q.rect[2]-l.rect[2])<l.size*.55 &&
        Math.abs(q.size-l.size)<l.size*.2 && Math.abs(q.rect[1]-l.rect[1])<l.size*30).length<3)continue;
      const [x,y,r,b]=l.rect, edge=Math.max(...head.map(g=>g[3]));
      map.set(l,[{...l,glyphBoxes:head,text:l.text.slice(0,match.index).trimEnd(),
        rect:[x,y,edge,b],contentsEntry:true,noExpand:true,paragraphEnd:true,equation:false},
        {text:match[1],size:l.size,rect:[dots[0][1],y,r,b],glyphBoxes:dots,identifier:true,
          noExpand:true,paragraphEnd:true,equation:false,contentsLeader:true}]);
    }
    return map.size?lines.flatMap(l=>map.get(l)||l):lines;
  }

  // Learn a hanging indent from two consecutively numbered findings.
  // This also works when the last line ends well short of the margin.
  function listContinuations(lines,cells,refs){
    const parts=[],tails=new Set();
    for(let i=0;i+1<lines.length;i++){
      const a=lines[i],b=lines[i+1],em=a.size;
      if(!a.rect || !b.rect || locked(a,cells,refs) || locked(b,cells,refs) ||
         a.equation || b.equation || a.bold || b.bold || a.noExpand || b.noExpand ||
         Math.abs(b.size-em)>.1*em || b.rect[1]-a.rect[1]<.62*em || b.rect[1]-a.rect[3]>.82*em ||
         a.rect[2]-a.rect[0]<14*em || b.rect[2]>a.rect[2]+em*1.5)continue;
      const left=plain(a.text),right=plain(b.text),dx=b.rect[0]-a.rect[0];
      const item=/^(?:\(([1-9]\d?)\)|([1-9]\d?)[.)])\s+\S/.exec(left);
      if(!item || dx<.52*em || dx>3.2*em || /[.!?:]$/.test(left) ||
         (left.match(/[a-z]{2,}/g)||[]).length<3 ||
         !(/^[a-z]{2}/.test(right) || /\b(?:after|before|at|for|of|to|from|under|and|by)\s*$/i.test(left) &&
           (startsMeasurement(right,true) || /^\d+(?:\.\d+)?\s*(?:h|min|hr|days?)\b/.test(right))))continue;
      parts.push({i,n:+(item[1]||item[2]),fmt:item[1]?"()":item[0].match(/[.)]/)[0],dx,a,b,em});
    }
    for(const [j,p]of parts.entries()){
      const q=parts[j-1];
      if(!q || p.n!==q.n+1 || p.fmt!==q.fmt || p.i-q.i>20 ||
         Math.abs(p.a.rect[0]-q.a.rect[0])>.58*p.em || Math.abs(p.em-q.em)>.08*p.em ||
         Math.abs(p.dx-q.dx)>.56*p.em || Math.abs(p.a.rect[2]-q.a.rect[2])>1.9*p.em ||
         p.a.rect[1]<=q.b.rect[1] || p.a.rect[1]-q.a.rect[1]>p.em*(p.i-q.i)*1.84)continue;
      tails.add(p.b);tails.add(q.b);
    }
    return tails;
  }

  function softBreak(block,line,following) {
    const prev=block?.lines.at(-1);
    if(!prev || line.identifier || prev.identifier || prev.equation || line.equation ||
        line.tableCell || prev.tableCell || prev.noExpand || line.noExpand ||
        line.leadStyle?.role==="lead" || line.leadStyle?.role==="caption")return false;
    const em=line.size,[x,y,r]=line.rect, [l,t,R,b]=prev.rect;
    if(y-t<em*.55 || y-b>em*.68 || Math.abs(em/prev.size-1)>.15 ||
       Math.abs(l-x)>em*3.4 || x>block.rect[0]+em*.6 || R-l<em*11 || R<block.rect[2]-em*2.4)return false;
    const start=plain(line.text),end=plain(prev.text),first=plain(block.lines[0].text);
    const caption=/^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+[a-z]?|[IVX]+)(?:[.:|]|\s+\|)/i;
    if(caption.test(start) || /^(?:abstract|keywords?|acknowledg(e)?ments?|references|introduction|conclusions?)\b/i.test(start))return false;
    const full=Math.abs(r-R)<em*2.3;
    // A printed reference at the column edge can have its noun, its
    // number and a short predicate on separate PDF text lines. Keep
    // that predicate attached even when the line is only two words.
    if(/\beqn?s?\.$/i.test(end) && /^\([sS]?\d{1,4}[a-z]?\)(?:[,;:.]|\s+[a-z]{2,}\b)/.test(start) &&
       Math.abs(l-x)<em*.55 && !prev.bold && !line.bold && prev.italic===line.italic)return true;
    // A publisher may omit the period after "eqn" and wrap the
    // matching outer parenthesis round a whole list of equation tags.
    // A displayed tag or a numeral starting a list cannot close it.
    if(/\((?:eqn?s?|equations?)\.?$/i.test(end) &&
       /^\([sS]?\d{1,4}[a-z]?\)(?:\s*(?:,|and|or|to|[–−-])\s*\([sS]?\d{1,4}[a-z]?\)){0,6}\)(?:[.,;:]|\s|$)/u.test(start) &&
       Math.abs(l-x)<em*.55 && !prev.bold && !line.bold && prev.italic===line.italic)return true;
    // A line ending in "(Fig." has an open reference. The number
    // closing it on the next baseline is not a new list marker.
    if(/\((?:fig(?:ure)?s?|eqn?s?|refs?)\.$/i.test(end) &&
       /^S?\d{1,4}[a-z]?(?:\s*\([a-z]\))?\)(?:\s|[,.;:]|$)/.test(start) &&
       (full || Math.abs(l-x)<em*.45) && !prev.bold && !line.bold)return true;
    // A first-line indent returns to the left margin before a phase
    // symbol. The trailing article binds to that symbol, even if PDF.js
    // flagged the first line as a complete paragraph.
    if(full && block.lines.length===1 && l-x>em*.5 && !prev.bold && !line.bold &&
       /\b(?:the|an?|of|in|with|from|between|and|for)$/i.test(end) &&
       /^\p{Script=Greek}[′″'ʺ]{0,2}(?:[-–]|\s+)[a-z]{2,}\b/u.test(start))return true;
    if (prev.inlineCitation && line.inlineCitation && full && Math.abs(l-x)<em*.35) return true;
    if (full && /[μεϵ][a-z]?[′″]$/.test(end) && /^=\s*[μεϵ][a-z]?[′″]\s+(?:and|or|to|for)\b/.test(start))return true;
    if(caption.test(first) && Math.abs(x-block.rect[0])<em*.72 && y-b<em*.58 &&
       (/^(?:\(?[a-z]\)\s+|(?:copyright|reproduced|adapted|reprinted|with permission)\b)/i.test(start) ||
         /^(?:\([a-zA-Z]{2,6}\))/.test(start) || !/[.?!:]$/.test(end) && /^[a-z]/.test(start)))return true;
    if(/^\(?1\)\s+/.test(start) && /\b(?:following|advantages?|characteristics?|reasons?|aspects?|steps?|features?)\b/i.test(end) &&
       full && /\b2\)\s/.test(start+" "+(following?.text||"")))return true;
    // In a CRediT statement several bold names may dominate the last
    // physical row. Keep the final author's duties with the name even
    // when the row is mostly bold and the previous glyph was a colon.
    if(block.lines[0].leadStyle?.colon && block.lines[0].leadStyle.bold &&
        Math.abs(l-x)<em*.42 && y-b<em*.55 && /[.;]\s+(?:\p{L}[\p{L}.’'-]*\s+){1,4}\p{Lu}[\p{L}.’'-]+:$/u.test(end) &&
        /^(?:writing|supervision|project administration|investigation|resources|validation|software|conceptualization|data curation|visualization|formal analysis|funding acquisition|methodology)\b/i.test(start))return true;
    if(block.lines[0].leadStyle?.role==="lead" && block.lines.length>=2 &&
        /^(?:Finally|Then|Next|Subsequently),\s/i.test(start) && Math.abs(l-x)<em*.35 && y-b<em*.4)return true;
    if(/[.!?。！？:]([\]”"')]+)?$/.test(end) && !/\(\w+\.\s*%[)]$/.test(end))return false;
    // Inline bold instrument names or abbreviations can push a single line over
    // the 50% bold threshold without starting a heading or a new paragraph.
    if(prev.bold!==line.bold && prev.italic===line.italic && Math.abs(l-x)<em*.55){
      if(!prev.bold && line.bold && /^\([A-Z0-9&/,.\s-]{3,60}\)[.,;:]?(?:\s+[A-Za-z]|$)/i.test(start))return true;
      if(prev.bold && !line.bold && !block.lines[0].bold && /^\p{Ll}/u.test(start))return true;
    }
    // A chemical name may wrap before its parenthesised abbreviation.
    // Keep a short formula, an adjacent citation or a temper designation
    // with that name. A real "(1)" or "(a)" remains a list marker.
    if(!prev.bold && !line.bold && Math.abs(l-x)<em*.5 && /\b[a-z]{3,}$/.test(end)){
      const abbreviation=/^\(([A-Z][A-Za-z0-9]{1,7})\)\s*(.+)$/.exec(start);
      if(abbreviation && /\d/.test(abbreviation[1])){
        const [_,label,tail]=abbreviation;
        if(/^\[[0-9, –−-]{1,36}\](?:\s|[,.;:]|$)/.test(tail) &&
           /^\((?:[A-Z][a-z]?(?:<sub>\d{1,3}<\/sub>)?){1,5}\)/.test(line.text) &&
           label.match(/[A-Z][a-z]?/g).every(FulltextText.isElementSymbol))return true;
        if(/^[A-Z]{1,2}\d{1,4}$/.test(label) &&
           /^(?:condition|temper|treatment|state|samples?|specimens?|alloys?|phase)\b/i.test(tail))return true;
      }
    }
    if(/\w[-‐\u00ad]$/.test(end) && /^[a-z]/.test(start))return true;
    if(/^\(([A-Za-z]{2,6}|\d{3})\)(?:\s|[.,;])/.test(start) ||
       /\([^()]{1,72}$/.test(plain(block.text)) && /^[\w]{1,5}\)/.test(start))return true;
    if(block.lines.length===1 && l-x>em*.64 && full &&
       /[a-z]{3}/.test(end) && (/^[a-z0-9(]/.test(start) ||
          /(?:\/|\b(?:using|containing|of|with|and|from|by))$/.test(end) &&
          /^(?:[A-Z][a-z]?\d*[A-Z]|[A-Z][a-z]?\s+[A-Z][α-ω])/.test(start)))return true;
    if(full && /\b(?:eqn?s?\.?|formula|law|expression|inequality|relation|equations?)$/i.test(end) &&
       /^\(\d+[a-z]?\)\s+[a-z]{2,}/.test(start))return true;
    return false;
  }
  // A one-line enumerated heading can be much shorter in the source
  // language than in the translation (particularly an abbreviation).
  // Require confirmation by the next body paragraph. Stop well before
  // another column or any retained text sharing the heading's baseline.
  function labelRight(block,groups,lines) {
    const [x,y,r,b]=block.box, em=block.size;
    const unitTail=/^[,，]?\s*in\s+\S.{0,32}[.;,:：。]?$/iu.test(plain(block.text)) &&
      FulltextText.label(block.text,"zh-CN")!==undefined;
    if (block.lines.length!==1 || (!unitTail && block.lines[0].noExpand) || block.lines[0].identifier ||
        block.lines[0].tableCell || block.lines[0].equation || !(em>0) || r-x>=16*em) return r;
    let right=r;
    const date=/^\d{1,2} [A-Z][a-z]{2,8} (?:19|20)\d{2}$/;
    if(date.test(plain(block.text)) && em<=9){
      // Dates in publication-history sidebars have no column of their
      // own. Borrow only space demonstrated by labels on the same rail.
      const rail=groups.filter(g=>g.lines.length===1 && Math.abs(g.rect[0]-x)<.4*em &&
        Math.abs(g.rect[1]-y)<em*15 && g.size<=em*1.2 && !g.lines[0].tableCell);
      if(rail.filter(g=>date.test(plain(g.text))).length<2)return r;
      for(const g of rail)if(/^(?:received|revised|accepted|published|available)\b/i.test(plain(g.text)))
        right=Math.max(right,Math.min(g.rect[2],x+em*10));
    }else if(unitTail){
      right=Math.max(r,x+em*14);
    }else{
      if(!/^(?:\(?[IVXLCDMivxlcdm]{1,6}\)|[A-Za-z]\)|\(\d+\))\s+\S.{0,54}[.:]$/u.test(plain(block.text)))return r;
      const next=groups.find(g=>g!==block && g.lines.length>=2 && g.rect[1]>=b-em*.3 &&
        g.rect[1]<=b+em && !g.lines[0].identifier && !g.lines[0].equation && !g.lines[0].tableCell &&
        Math.abs(g.lines[0].rect[0]-x)<em*1.85 && Math.abs(g.size-em)<em*.2 && g.rect[2]>x+em*14);
      if(!next)return r;
      right=Math.min(next.box[2],x+em*18);
    }
    for(const line of lines){
      if(line===block.lines[0] || line.rect[1]>=b || line.rect[3]<=y || line.rect[2]<=r)continue;
      if(line.rect[0]<r)return r;
      right=Math.min(right,line.rect[0]-em*.65);
    }
    return Math.max(r,right);
  }

  function consumeRule(line,rect) {
    if(!line.ruleRects?.some(r=>r.every((v,i)=>Math.abs(v-rect[i])<.02)))
      (line.ruleRects??=[]).push(rect);
  }

  // A fraction raised to another fraction may be painted as four runs.
  // The closing parenthesis returns to the prose baseline before the
  // second bar. Require both rules, matched slots and that baseline on
  // both sides. Never consume the rules on a partial reconstruction.
  function poweredQuotient(rows,bars){
    const math=globalThis.FulltextMathDocument;
    if(!math?.bind || rows.some(l=>l.rotation || l.ocr || l.identifier || l.tableCell ||
        l.inlineKept || !l.glyphBoxes?.length))return;
    const [a,b,c,d]=rows,em=a.size;
    const first=/([A-Za-zα-ωΑ-Ω])\s*([=≈])\s*([A-Za-zα-ωΑ-Ω])\(\s*<sup>([A-Za-zα-ωΑ-Ω0-9]{1,4})<\/sup>$/u.exec(a.text);
    const lower=/^<sub>([A-Za-zα-ωΑ-Ω0-9]{1,5})<\/sub>\s*\)$/u.exec(b.text);
    const last=/^<sup>([1-9]\d?)<\/sup>(?=[.,;:]\s+\p{L}{2})/u.exec(d.text);
    if(!first || !lower || !last || a.equation || d.equation || !/\p{Ll}{3}/u.test(a.text.slice(0,first.index)) ||
        !/^[1-9]\d?$/.test(c.text) || /^0+$/.test(lower[1]) || !(em>0) || Math.abs(d.size-em)>.1*em ||
        c.size<.3*em || c.size>.73*em ||
        rows.some(l=>l.glyphBoxes.map(g=>g[0]).join("")!==plain(l.text).replace(/\s/g,"")))return;
    const num=a.glyphBoxes.slice(-first[4].length),den=b.glyphBoxes.slice(0,-1);
    const raised=c.glyphBoxes,power=d.glyphBoxes.slice(0,last[1].length);
    const open=a.glyphBoxes.at(-1-num.length),close=b.glyphBoxes.at(-1),end=d.glyphBoxes[power.length];
    if(open?.[0]!=="(" || close?.[0]!==")" || !end || den.length!==lower[1].length ||
        raised.length!==c.text.length || end[3]-close[3]>1.75*em)return;
    const center=g=>(g[2]+g[4])/2;
    const find=(above,below,start,stop)=>{
      const hits=bars.filter(([l,t,r,B])=>{
        if(B<=t || B-t>.1*em || r-l<(B-t)*7 || Math.abs(l-start)>.12*em || Math.abs(r-stop)>.12*em)return false;
        const mid=(t+B)/2;
        return [above,below].every((run,i)=>Math.abs(run[0][1]+run.at(-1)[3]-l-r)<.28*em &&
          run.every(g=>g[3]>g[1] && g[4]>g[2] && g[1]>=l-.09*em && g[3]<=r+.09*em && g[4]-g[2]<.93*em &&
            (i?1:-1)*(center(g)-mid)>.1*em && Math.abs(center(g)-mid)<.72*em));
      });
      return hits.length===1 && hits[0];
    };
    const body=find(num,den,open[3],close[1]),exponent=find(raised,power,close[3],end[1]);
    if(!body || !exponent)return;
    const mid=(body[1]+body[3])/2,rise=mid-(exponent[1]+exponent[3])/2;
    if(rise<.28*em || rise>.9*em || [open,close,end].some(g=>Math.abs(center(g)-mid)>.19*em))return;
    const linear=first[1]+" "+first[2]+" "+first[3]+"("+first[4]+"/"+
      (lower[1].length===1?lower[1]:"("+lower[1]+")")+")<sup>"+c.text+"/"+last[1]+"</sup>";
    const line=reunite(rows,a.text.slice(0,first.index)+linear+d.text.slice(last[0].length));
    consumeRule(line,body);
    consumeRule(line,exponent);
    const meta={source:"print",confidence:.97},atom=s=>math.atom(s,meta);
    const quotient=(n,v)=>math.fraction(atom(n),atom(v),meta);
    const base=math.sequence([atom("("),quotient(first[4],lower[1]),atom(")")],meta);
    const powered=math.scripts(base,null,quotient(c.text,last[1]),meta);
    const slots=[...a.glyphBoxes.slice(-4-num.length),...b.glyphBoxes,...raised,...power];
    math.bind(line,{kind:"inline",source:"print",rect:slots.map(g=>g.slice(1)).reduce(bounds),linear,
      root:math.sequence([atom(first[1]),atom(first[2]),atom(first[3]),powered],meta)});
    return line;
  }

  // A full-size numerator can be grouped with the word on its left
  // while the denominator attaches to the following word. Require the
  // same prose baseline on both sides, an isolated rule centred on both
  // operands, and verbatim agreement between text and printed cells.
  function splitFraction(a,b,bars){
    const math=globalThis.FulltextMathDocument;
    const em=a.size;
    if(!math?.bind || !(em>0) || !(Math.abs(b.size-em)<.1*em) ||
       a.rect[2]<b.rect[0] || b.rect[3]<a.rect[1] || a.rect[3]<b.rect[1] ||
       [a,b].some(l=>l.ocr || l.rotation || l.identifier || l.tableCell || l.equation ||
         l.inlineKept || l.frameEquation || l.inlineStack || !l.glyphBoxes?.length))return;
    const above=/\s([−+-]?(?:[a-zA-ZΑ-Ωα-ω]|\d{1,2}))$/u.exec(a.text);
    const below=/^([A-Za-zΑ-Ωα-ω]|[1-9]\d?)(?=\s|[,;:])/u.exec(b.text);
    if(!above || !below || !/[a-z]{3,}/i.test(a.text.slice(0,above.index)) ||
        !/[a-z]{3,}/i.test(b.text.slice(below[1].length)) ||
        [a,b].some(l=>l.glyphBoxes.map(g=>g[0]).join("")!==plain(l.text).replace(/\s/g,"")))return;
    const top=a.glyphBoxes.slice(-above[1].length),bottom=b.glyphBoxes.slice(0,below[1].length);
    const lead=a.glyphBoxes.at(-1-top.length),tail=b.glyphBoxes[bottom.length];
    const cy=g=>(g[2]+g[4])/2;
    if(!lead || !tail || Math.abs(cy(lead)-cy(tail))>.25*em ||
        top.map(g=>g[0]).join("")!==above[1] || bottom.map(g=>g[0]).join("")!==below[1])return;
    const hits=bars.filter(([l,t,r,v])=>{
      const mid=(t+v)/2;
      if(!(v>t && v-t<.09*em && r-l>=.38*em && r-l<2.4*em && r-l>8*(v-t)) ||
          Math.abs(cy(lead)-mid)>.34*em || Math.abs(cy(tail)-mid)>.34*em ||
          l<lead[3]-.08*em || r>tail[1]+.08*em || l-lead[3]>.78*em || tail[1]-r>.78*em)return false;
      return [top,bottom].every((row,i)=>Math.abs(row[0][1]+row.at(-1)[3]-l-r)<.28*em &&
        row.every(g=>g[3]>g[1] && g[1]>=l-.22*em && g[3]<=r+.22*em &&
          g[4]-g[2]>=.65*em && g[4]-g[2]<=1.13*em &&
          (i?1:-1)*(cy(g)-mid)>.32*em && Math.abs(cy(g)-mid)<1.05*em));
    });
    if(hits.length!==1)return;
    const numerator=above[1].replace(/^-/,"−"),denominator=below[1];
    const linear=numerator+"/"+denominator,meta={source:"print",confidence:.97};
    const rest=b.text.slice(denominator.length).replace(/^\s+(?=[,;:])/,"");
    const line=reunite([a,b],a.text.slice(0,above.index+1)+linear+rest);
    consumeRule(line,hits[0]);
    math.bind(line,{kind:"inline",source:"print",rect:[...top,...bottom].map(g=>g.slice(1)).reduce(bounds),linear,
      root:math.fraction(math.atom(numerator,meta),math.atom(denominator,meta),meta)});
    return line;
  }

  // In prose a small fraction can arrive as simultaneous super- and
  // subscripts, often in denominator-first order. Insist on a physical
  // rule, two centred rows and an exact match to both encoded runs.
  function inlineFractions(lines,ink,joined=false) {
    if(!ink || ink.overflow)return;
    // The line builder can decode the ratio before stack joining. A
    // publisher may encode each prime as a separate closing quote. Fold
    // these only for this local comparison, never in running prose.
    const primeForm = s => stackPrimes(s.replace(/[’']/g,"′").replace(/[”ʺ]/g,"″"));
    const compact = s => primeForm(s.replace(/\s/g,""));
    const bars=[...(ink.marks||[]).filter(([s])=>/^(?:frac|cap|bar)$/.test(s)).map(v=>v.slice(1)),
      ...(ink.rules||[]).map(([l,y,r,w])=>[l,y-w/2,r,y+w/2])];
    if(!bars.length)return;
    if(!joined)for(let i=0;i+1<lines.length;i++){
      const merged=splitFraction(lines[i],lines[i+1],bars);
      if(merged)lines.splice(i,2,merged);
    }
    if(!joined && bars.length>=2)for(let i=0;i+3<lines.length;i++){
      if(!lines[i].text?.endsWith("</sup>") || !lines[i+1].text?.startsWith("<sub>"))continue;
      const line=poweredQuotient(lines.slice(i,i+4),bars);
      if(line)lines.splice(i,4,line);
    }
    for(const line of lines) {
      if(line.equation || line.rotation || line.ocr || line.identifier || line.tableCell ||
          !line.glyphBoxes?.length)continue;
      const pair=/<(sup|sub)>([A-Za-zα-ωΑ-Ω0-9]{1,6})<\/\1>\s*<(?!\1)(su[bp])>([A-Za-zα-ωΑ-Ω0-9]{1,6})<\/\3>/gu;
      if(joined ? !line.text.includes("/") :
          !line.text.includes("<sup>") || !line.text.includes("<sub>") || !/[a-z]{3}/i.test(plain(line.text)))continue;
      const linear=joined && primeForm(plain(line.text)).replace(/\s*\/\s*/g,"/");
      const primeRatio=/([A-Za-zα-ωΑ-Ω])[′″]\/\1[′″]/u;
      const alreadyLinear=joined && !line.inlineStack;
      if(alreadyLinear && (!primeRatio.test(linear) || !/[a-z]{3}/i.test(linear)))continue;
      const roots=joined && !alreadyLinear && /√\(.+\/\(/.test(line.text);
      const exponentialRatio=joined && /\bexp\([−+\d(-]/u.test(linear);
      const relativeChange=joined && /\|[^|]{3,32}\|\//u.test(linear);
      const pairs=joined?[]:[...line.text.matchAll(pair)];
      if(!joined && !pairs.length)continue;
      const em=line.size,[x,t,X,B]=line.rect;
      for(const bar of bars) {
        const [l,y,r,b]=bar,w=r-l,mid=(y+b)/2;
        if(w<2 || w>em*(roots||exponentialRatio||relativeChange?6:2.6) || b<=y || b-y>.9 || w<(b-y)*7 ||
            l<x-.2 || r>X+.2 || y<t+.18*em || b>B-.18*em)continue;
        const near=line.glyphBoxes.filter(([c,a,,A])=>c.trim() && (a+A)/2>=l && (a+A)/2<=r);
        const row=dir=>near.filter(([c,,u,,v])=>c!=="ffi" && dir*((u+v)/2-mid)>em*.1).sort((a,b)=>a[1]-b[1]);
        const top=row(-1),low=row(1);
        if(![top,low].every(q=>q.length && q[0][1]>=l-em*.1 && q.at(-1)[3]<=r+em*.1 &&
            Math.abs(q[0][1]+q.at(-1)[3]-l-r)<em*.35))continue;
        if(joined){
          // joinStacks may have merged two or more physical runs and
          // inserted a slash after the first pass. Their printed rules
          // are still present on the text-free page. Require both glyph
          // rows to match the decoded fraction, including prime counts.
          const tokens=q=>compact(q.map(g=>g[0]).join(""));
          const num=tokens(top),den=tokens(low);
          // Without a stack record, also establish that this physical
          // pair is enclosed in the same running formula. Two detached
          // glyph rows alone may belong to a plot or a table next to it.
          if(alreadyLinear){
            const beside=([c,a,t,A,b],left)=>Math.abs((t+b)/2-mid)<.24*em &&
              (left ? /^[=(（]$/u.test(c) && A<=l+.03*em && A>=l-.45*em :
                /^[)）,，;；]$/u.test(c) && a>=r-.03*em && a<=r+.45*em);
            if(num.length!==2 || den.length!==2 || !primeRatio.test(num+"/"+den) ||
                !line.glyphBoxes.some(g=>beside(g,true)) || !line.glyphBoxes.some(g=>beside(g,false)))continue;
          }
          const exactRatio=(s)=>{
            const symbol=c=>!!c && /[\p{L}\p{N}′″]/u.test(c);
            for(let i=linear.indexOf(s);i>=0;i=linear.indexOf(s,i+1))
              if(!symbol(linear[i-1]) && !symbol(linear[i+s.length]))return true;
            return false;
          };
          // A long activation energy with uncertainty is wider than a
          // symbol ratio. Only accept the exact term decoded by exponential()
          // at the full width of the printed numerator.
          const activation=exponentialRatio && den==="RT" &&
            /^[−+-]?\d+(?:\.\d+)?(?:±\d+(?:\.\d+)?)?$/u.test(num) &&
            Math.abs(top[0][1]-l)<em*.08 && Math.abs(top.at(-1)[3]-r)<em*.08 &&
            exactRatio("exp("+(num.includes("±")?"("+num+")":num)+"/RT");
          // The reference state in a relative change must be identical
          // above and below the bar, down to the prime count and index.
          const diff=relativeChange && num.match(/^\|([A-Za-zα-ωΑ-Ω][′″]?)[−-](\1\d{1,6}(?:\.\d{1,5})?[A-Za-z]{0,4})\|$/u);
          const relative=diff && diff[2]===den && exactRatio(num+"/"+den) &&
            Math.abs(top[0][1]-l)<em*.08 && Math.abs(top.at(-1)[3]-r)<em*.08;
          const ratio=top.length+low.length===near.length && near.every(g=>g[4]-g[2]<=em*.97) &&
            (activation || relative || w<=em*2.6 && [num,den].every(s=>/^[A-Za-zα-ωΑ-Ω0-9′″.]{1,10}$/u.test(s)) &&
              exactRatio(num+"/"+den));
          if(!ratio){
            // An encoded radical roof is a separate kind of evidence.
            const caps=near.filter(g=>g[0]==="ffi" && g[4]<y);
            if(!roots || caps.length<2 || Math.abs(caps[0][1]-l)>.35 || Math.abs(caps.at(-1)[3]-r)>.35)continue;
          }
        }else{
          if(top.length+low.length!==near.length ||
              near.some(g=>g[4]-g[2]>em*.92 || !/^[A-Za-zα-ωΑ-Ω0-9]$/u.test(g[0])))continue;
          const a=top.map(g=>g[0]).join(""),d=low.map(g=>g[0]).join("");
          const matches=pairs.filter(m=>m[1]==="sup" ? m[2]===a && m[4]===d : m[2]===d && m[4]===a);
          if(matches.length!==1 || !line.text.includes(matches[0][0]))continue;
          line.text=line.text.replace(matches[0][0],a+"/"+d);
        }
        consumeRule(line,bar);
      }
    }
  }

  // A short horizontal path can be part of a script, not a fraction.
  // Keep the path until the containing line is actually replaced. A rule
  // between two lowered terms carries information, unlike the underline
  // beneath a superscript reference. Both need exact glyph alignment.
  function scriptRules(line,marks,rules) {
    const s=line.text, em=line.size;
    if(!(em>0) || !(/<sub>[α-ωΑ-Ω]<\/sub>[′″]/u.test(s) ||
        /[a-z][.!?]<sup>\d{1,3}<\/sup>/iu.test(s)))return;
    const boxes=line.glyphBoxes.filter(g=>g[0].trim());
    const raw=t=>plain(t).replace(/\s/g,"").replace(/″/g,"′′");
    if(boxes.some(g=>g[0].length!==1) || raw(s)!==boxes.map(g=>g[0]).join(""))return;
    const small=g=>g[4]-g[2]>=em*.45 && g[4]-g[2]<=em*.82;
    for(const m of s.matchAll(/[a-z][.!?]<sup>(\d{1,3})<\/sup>/giu)){
      const i=raw(s.slice(0,m.index)).length,base=boxes[i];
      const digits=boxes.slice(i+2,i+2+m[1].length);
      if(base[4]-base[2]<em*.82 || digits.some(g=>!small(g) || g[4]>base[4]-.25*em) ||
          Math.abs(boxes[i+1][3]-digits[0][1])>.12*em)continue;
      const hit=(marks||[]).filter(([kind,x,y,r,b])=>
        ["?","frac","bar"].includes(kind) && r-x>em*.18 && r-x<em*1.9 && b>y && b-y<em*.075 &&
        Math.abs(x-digits[0][1])<em*.04 && Math.abs(r-digits.at(-1)[3])<em*.04 &&
        digits.every(g=>Math.abs(g[4]-(b+y)/2)<em*.1));
      if(hit.length===1)consumeRule(line,hit[0].slice(1));
    }
    if(!rules?.length)return;
    line.text=s.replace(/([A-Za-zα-ωΑ-Ω])<sub>([α-ωΑ-Ω])<\/sub>(′′|[′″])\s*<sub>(max|min|avg|rms)<\/sub>/gu,
      (all,letter,symbol,primes,suffix,at)=>{
        if(at && /[A-Za-zα-ωΑ-Ω0-9]/u.test(s[at-1]))return all;
        const i=raw(s.slice(0,at)).length,j=i+2+raw(primes).length;
        const base=boxes[i],sub=boxes[i+1],tail=boxes.slice(j,j+suffix.length),end=boxes[j-1];
        if(base[4]-base[2]<em*.82 || !small(sub) || sub[2]-base[2]<em*.21 ||
            Math.abs(base[3]-sub[1])>em*.15 || tail.some(g=>!small(g) || Math.abs(g[4]-sub[4])>em*.09) ||
            boxes.slice(i+2,j).some(g=>g[4]>sub[4]-.1*em || g[2]<base[2] || g[4]-g[2]>em*.7))return all;
        const hit=rules.filter(([x,y,r,w])=>w>0 && w<em*.08 && r-x>em*.15 && r-x<em*.48 &&
          x>=end[3]-em*.025 && x<=end[3]+em*.18 && Math.abs(r-tail[0][1])<em*.04 &&
          y>=end[4]-em*.04 && y>=sub[4]-em*.27 && y<sub[4]+em*.02);
        if(hit.length!==1)return all;
        const [x,y,r,w]=hit[0];
        consumeRule(line,[x,y-w/2,r,y+w/2]);
        return letter+"<sub>"+symbol+primes.replace("′′","″")+"_"+suffix+"</sub>";
      });
  }

  // A macron may be a thin filled path or a TeX stroke. Keep strokes
  // separate from letter accents: an underline on the preceding row can
  // look like a negative index. Require a digit in a crystallographic
  // tuple or space-group symbol as well as local scientific context.
  function inlineAccents(lines,marks,rules) {
    if(!marks?.length && !rules?.length)return;
    const bars=(marks||[]).filter(([kind,l,t,r,b])=>["frac","cap","bar"].includes(kind) &&
      r-l>2 && r-l<16 && b-t>0 && b-t<.85 && (r-l)>9*(b-t));
    for(const [x,y,r,w] of rules||[])if(r-x>2 && r-x<16 && w>0 && w<.85 && r-x>9*w)
      bars.push(["stroke",x,y-w/2,r,y+w/2]);
    for(const line of lines){
      const boxes=line.glyphBoxes, em=line.size;
      if(line.equation || line.rotation || line.ocr || line.identifier || line.tableCell ||
          !boxes?.length || !/[a-z]{3}/i.test(plain(line.text)) || /√|∑|∫/u.test(line.text))continue;
      scriptRules(line,marks,rules);
      if(!bars.length)continue;
      const indices=/\b(?:crystal\w*|lattice|planes?|facets?|Miller|indices|directions?|axis|axes|diffraction|reflections?|orientation|fringes?)\b/i.test(line.text);
      const group=/\bspace[\s-]*group\b/i.test(line.text);
      const within=bars.filter(([kind,x,y,r])=>(indices || group || kind!=="stroke") &&
        y>line.rect[1]-(indices || group ? em*.26 : .2) && y<line.rect[1]+em*.68 &&
        x>=line.rect[0]-.2 && r<=line.rect[2]+.2);
      if(!within.length)continue;
      const raw=boxes.filter(g=>g[0].trim());
      if(raw.some(g=>g[0].length!==1) ||
         plain(line.text).replace(/\s/g,"")!==raw.map(g=>g[0]).join(""))continue;
      const index=new Map(), digits=new Set();
      if(indices)for(const m of raw.map(g=>g[0]).join("").matchAll(/\(\d{3,4}\)|\[\d{3,4}\]|\{\d{3,4}\}|⟨\d{3,4}⟩/gu))
        for(let j=1;j<m[0].length-1;j++)digits.add(m.index+j);
      if(group){
        const s=plain(line.text);
        for(const m of s.matchAll(/\b[PIFRABC]\s*[ambcdefgn]?\s*[1346](?=\s*[ambcdefgn]\b)/gu))
          digits.add(s.slice(0,m.index+m[0].length).replace(/\s/g,"").length-1);
      }
      for(let i=0;i<raw.length;i++){
        const [ch,l,t,r,b]=raw[i];
        const digit=digits.has(i);
        if((!digit && !/^[α-ωΑ-ΩA-Za-z]$/u.test(ch)) || b-t<em*.78 || b-t>em*1.33 ||
            raw[i+1]?.[0]==="\u0305")continue;
        const hit=within.filter(([kind,x,y,X,Y])=>(digit || kind!=="stroke") &&
          Math.abs(x-l)<em*.034 && Math.abs(X-r)<em*.034 &&
          y>=t-em*(digit ? .24 : .01) && Y<t+em*(digit ? .14 : .21));
        if(hit.length===1)index.set(i,hit[0].slice(1));
      }
      if(!index.size)continue;
      let pos=0;
      line.text=line.text.replace(/<\/?su[bp]>|\S/gu,c=>{
        if(c.length>1)return c;
        const bar=index.get(pos++);
        if(!bar)return c;
        (line.accentRects??=[]).push(bar);
        return c+"\u0305";
      });
    }
  }

  // A character's font box may overlap the adjacent line even when the
  // printed ink does not. Stop the padded erase rectangle at the seam
  // with retained material, e.g. dates immediately above a copyright row.
  function erasureBounds(layout,blocks){
    const replaced=new Set(blocks.flatMap(b=>b.lines||[]));
    const byRow=new Map();
    for(const row of layout.lines||[]){
      if(replaced.has(row) || !row.rect || row.rotation || row.ocr || !row.text)continue;
      const [l,t,r,b]=row.rect;
      if(!(r>l && b>t && b-t<100))continue;
      for(let j=Math.floor((t-4)/20);j<=Math.floor((b+4)/20);j++){
        if(!byRow.has(j))byRow.set(j,[]);
        byRow.get(j).push(row.rect);
      }
    }
    return line=>{
      const [l,t,r,b]=line.rect,em=line.size,pad=Math.max(.65,em*.10);
      let top=t-pad,bottom=b+pad;
      if(!line.ocr && !line.rotation && em>0){
        // Some fonts put the cap of a parenthesis above the reported
        // ascender. Limit the extra text-free strip to 0.4 pt and apply
        // the same retained-row boundary as for ordinary ascenders.
        if(!line.identifier && !line.tableCell && !line.equation && /[()]/.test(line.text) &&
            line.glyphBoxes?.some(g=>(g?.[0]==="(" || g?.[0]===")") &&
              Math.abs(g[2]-t)<.02*em && g[4]-g[2]>=.8*em && g[4]-g[2]<.9*em))
          top=Math.min(top,t-Math.min(.14*em,pad+.4));
        for(let j=Math.floor(top/20);j<=Math.floor(bottom/20);j++){
          for(const [x,y,X,Y] of byRow.get(j)||[]){
            if(X<=l-pad || x>=r+pad)continue;
            const cross=Math.min(em*.26,(Y-y)*.32);
            if(y>=b-cross && y<bottom)bottom=Math.min(bottom,(b+y)*.5);
            if(Y<=t+cross && Y>top)top=Math.max(top,Y<=t-pad?t-pad:(t+Y)*.5);
          }
        }
      }
      return [l-pad,top,r+pad,bottom];
    };
  }
  // A PDF can put multiple columns into a single text run. Recover
  // physical columns from wide gutters, including right-aligned numbers.
  function printedColumns(row,em) {
    const spans=[];
    for(const l of row){
      const glyphs=(l.glyphBoxes||[]).filter(g=>Array.isArray(g) && typeof g[0]==="string" && g[0].trim() &&
        Number.isFinite(g[1]) && Number.isFinite(g[3])).sort((a,b)=>a[1]-b[1]);
      if(glyphs.length<2)spans.push([l.rect[0],l.rect[2]]);
      else for(const g of glyphs)spans.push([g[1],g[3]]);
    }
    const columns=[];
    for(const [x,r] of spans.sort((a,b)=>a[0]-b[0])){
      const last=columns.at(-1);
      if(last && x-last[1]<em*1.25)last[1]=Math.max(last[1],r);
      else columns.push([x,r]);
    }
    return columns;
  }

  // Establish the header boundary before collecting caption lines.
  // A three-rule table gives us a band between the first two rules.
  // Without rules, require the gaps in a merged header to line up with
  // two independent rows of numbers. Never rely on unit names alone.
  function printedHeader(lines,title,bars) {
    const em=title.size,[left,top,right,bottom]=title.rect;
    const first=bars.find(([x,y,r])=>y>bottom && y-bottom<em*10 &&
      x<=left+em && r>=right-em &&
      (Math.abs(x-left)<em || Math.abs(x+r-left-right)<em*2));
    const rules=first ? bars.filter(([x,y,r])=>y>=first[1] && Math.abs(x-first[0])<em*.55 &&
      Math.abs(r-first[2])<em*.55).filter((b,i,a)=>!i || b[1]-a[i-1][1]>.45*em) : [];
    const band=rules.length>=3 && rules[1][1]-rules[0][1]<em*6 &&
      rules[1][1]-rules[0][1]>em && rules[2][1]-rules[1][1]>em*1.6;
    const within=(l,x,r)=>l.rect[0]>=x-em*.5 && l.rect[2]<=r+em*.5 &&
      !l.rotation && !l.identifier && !l.ocr && l.size<=em*1.25;
    const mid=l=>(l.rect[1]+l.rect[3])/2;
    const nearby=lines.filter(l=>l.rect[1]>top+em*.55 && l.rect[1]<bottom+em*22 && !l.rotation);
    const headings=band ? nearby.filter(l=>within(l,first[0],first[2]) &&
      mid(l)>first[1] && mid(l)<rules[1][1]) : nearby.filter(l=>
      l.rect[1]-bottom<em*10 && Math.abs(l.rect[0]-left)<em*2 &&
      l.rect[2]-l.rect[0]>em*12 && !l.identifier && !l.ocr &&
      printedColumns([l],em).length>=3);
    if(!headings.length)return;
    const [x,y,r]=band ? [first[0],rules[1][1],first[2]] :
      [headings[0].rect[0],headings[0].rect[3],headings[0].rect[2]];
    const head=band ? headings : [headings[0]];
    if(head.some(l=>/^(?:table|fig(?:ure)?\.?|scheme)\s*[0-9IVX]|[.!?]$/i.test(plain(l.text))))return;
    const intervening=nearby.filter(l=>within(l,x,r) && l.rect[3]<=(band?first[1]:head[0].rect[1]));
    if(/^table\s*(?:S?\d+|[IVX]+)[.:]?$/i.test(plain(title.text)) &&
       !intervening.some(l=>/[a-z]{3}/i.test(l.text)))return;
    if(intervening.some(l=>/^(?:table|fig(?:ure)?\.?|scheme)\s*[0-9IVX]/i.test(plain(l.text))))return;
    const rows=[];
    for(const l of nearby.filter(l=>within(l,x,r) && mid(l)>y && mid(l)<y+em*6 &&
        (!band || mid(l)<rules[2][1])).sort((a,b)=>mid(a)-mid(b))){
      if(!rows.length || mid(l)-mid(rows.at(-1)[0])>em*.48)rows.push([]);
      rows.at(-1).push(l);
    }
    const aligned=(a,b)=>{
      let start=0,count=0;
      for(const [u,v] of a){
        for(let j=start;j<b.length;j++){
          const [p,q]=b[j];
          if(Math.min(Math.abs(u-p),Math.abs(v-q),Math.abs(u+v-p-q)/2)>=em*1.35)continue;
          count++;start=j+1;break;
        }
      }
      return count;
    };
    const data=rows.slice(0,2).map(row=>row.some(l=>/\d/.test(l.text))?printedColumns(row,em):[]);
    if(data.length<2 || data.some(cols=>cols.length<3) || aligned(data[0],data[1])<3)return;
    if(!band && aligned(printedColumns(head,em),data[0])<3)return;
    for(const l of head)l.ruledCell=true;
  }

  // A small boxed table inside a figure may have no caption and just
  // one data row. The printer often draws each side as a separate fill.
  // Require consecutive strips with shared dividers, a closed bottom,
  // and numbers aligned to at least three of the actual cell interiors.
  function boxedCells(lines,marks) {
    if(!marks || marks.length<10 || lines.length<4)return;
    const sides=[],bottoms=[];
    for(const [,x,y,r,b] of marks){
      if(r-x>0 && r-x<=1.25 && b-y>=5)sides.push([(x+r)/2,y,b]);
      if(b-y>0 && b-y<=1.25 && r-x>=5)bottoms.push([x,(y+b)/2,r]);
    }
    if(sides.length<8 || sides.length>600 || !bottoms.length || bottoms.length>600)return;
    const rows=[];
    for(const [x,y,b] of sides.sort((a,b)=>a[1]-b[1])){
      let row=rows.find(t=>Math.abs(t.top-y)<.7 && Math.abs(t.bottom-b)<.7);
      if(!row)rows.push(row={top:y,bottom:b,xs:[]});
      row.xs.push(x);
    }
    const strips=rows.filter(row=>row.xs.length>=3);
    for(const row of strips)row.xs.sort((x,r)=>x-r);
    const inside=(l,x,y,r,b)=>!l.identifier && !l.rotation && !l.ocr && !l.ruledCaption &&
      l.rect[0]>=x-.7 && l.rect[2]<=r+.7 && l.rect[1]>=y-.7 && l.rect[3]<=b+.7;
    for(const row of strips){
      const {xs,top,bottom}=row;
      if(xs.length<5)continue;
      const x=xs[0],r=xs.at(-1);
      const floor=bottoms.filter(([,y])=>Math.abs(y-bottom)<.85);
      if(!floor.length || xs.slice(1).some((v,i)=>v-xs[i]<5 ||
         !floor.some(([l,,u])=>l<=xs[i]+.85 && u>=v-.85)))continue;
      const digits=new Set();
      for(const l of lines)if(inside(l,x,top,r,bottom)){
        for(const [c,a,,z] of l.glyphBoxes||[]){
          if(!/\d/.test(c))continue;
          const j=xs.findIndex(t=>t>(a+z)/2);
          if(j>0 && a>=xs[j-1]-.25 && z<=xs[j]+.25)digits.add(j);
        }
      }
      if(digits.size<3)continue;
      let y=top;
      for(let n=0;n<4;n++){
        const above=strips.find(t=>Math.abs(t.bottom-y)<.85 &&
          Math.abs(t.xs[0]-x)<.7 && Math.abs(t.xs.at(-1)-r)<.7 &&
          t.xs.every(v=>xs.some(u=>Math.abs(v-u)<.7)));
        if(!above || !n && above.xs.length<xs.length-1)break;
        y=above.top;
      }
      if(y===top)continue;
      const body=lines.filter(l=>inside(l,x,y,r,bottom));
      if(body.filter(l=>l.rect[3]<=top+.7 && /[A-Za-z]/.test(l.text)).length<2 ||
         body.some(l=>/^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+|[IVX]+)\b/i.test(l.text)))continue;
      for(const l of body)l.ruledCell=true;
    }
  }

  // A merged heading can have just one short line, even inside a figure
  // without a table number. A centred rule defines its exact columns.
  // Verify subordinate labels and two numeric rows in those columns,
  // including text objects in which several cells share one glyph run.
  function spanningHeaders(lines,bars) {
    if(!bars.length || lines.length<6)return;
    const mid=l=>(l.rect[1]+l.rect[3])/2;
    for(const l of lines){
      if(l.identifier||l.equation||l.ocr||l.rotation||l.ruledCaption||l.ruledCell)continue;
      const em=l.size,[x,y,r,b]=l.rect;
      if(!(em>0) || r-x<3*em || r-x>32*em)continue;
      const rules=bars.filter(([u,h,v])=>x-u>em && v-r>em &&
        Math.abs(x+r-u-v)<em*1.4 && (h>b && h-b<em || h<y && y-h<em));
      if(!rules.length)continue;
      const text=plain(l.text).trim();
      if(!/[A-Za-z]{2}/.test(text) || /[.!?;:]$/.test(text) ||
          /^(?:table|fig(?:ure)?\.?|scheme|plate)\s*(?:S?\d+|[IVX]+)\b/i.test(text))continue;
      for(const [u,h,v] of rules){
        // A top rule alone needs an independent peer on the same row.
        if(h<y && !lines.some(k=>k!==l && Math.abs(mid(k)-mid(l))<em*.48 &&
            !k.identifier && !k.ocr && !k.rotation && k.size<=em*1.25 &&
            (k.rect[2]<=u && u-k.rect[2]<em*4 || k.rect[0]>=v && k.rect[0]-v<em*4)))continue;
        const near=lines.filter(k=>k!==l && mid(k)>Math.max(h,b)+em*.12 &&
          mid(k)<b+em*8 && k.rect[2]>u && k.rect[0]<v && k.size>em*.72 &&
          k.size<em*1.28 && !k.identifier && !k.ocr && !k.rotation).sort((a,b)=>mid(a)-mid(b));
        if(!near.length || mid(near[0])-b>em*2.45)continue;
        const rows=[];
        for(const k of near){
          if(!rows.length || mid(k)-mid(rows.at(-1)[0])>em*.48)rows.push([]);
          rows.at(-1).push(k);
        }
        // A centred table title above a full-width rule is still prose.
        // A group underline covers only a subset of the following row.
        if(h>b && !lines.some(k=>Math.abs(mid(k)-mid(rows[0][0]))<em*.48 &&
            !k.identifier && !k.rotation && Math.abs(k.size-em)<em*.25 &&
            (k.rect[2]<=u && u-k.rect[2]<em*5 || k.rect[0]>=v && k.rect[0]-v<em*5)))continue;
        const columns=(row,scale=1)=>printedColumns(row,em*scale).filter(([a,c])=>a>=u-em*.28 && c<=v+em*.28);
        const head=columns(rows[0]);
        if(head.length<3 || !rows[0].some(k=>/[A-Za-z]/.test(k.text)))continue;
        const matches=row=>{
          if((row.map(k=>plain(k.text)).join(" ").match(/\d+(?:\.\d+)?/g)||[]).length<2)return false;
          // Decimal values often fill more of each cell than its label.
          const data=columns(row,.6);
          return head.filter(([a,c])=>data.some(([p,q])=>
            Math.abs(a+c-p-q)<em*2.2)).length>=3;
        };
        const data=rows.slice(1,4);
        if(data.some((row,i)=>i>0 && mid(row[0])-mid(data[i-1][0])<em*2.6 &&
            matches(data[i-1]) && matches(row))){
          l.ruledCell=true;
          break;
        }
      }
    }
  }

  // A narrow, three-rule table can sit BESIDE its caption. Segment joins
  // are physical PDF units, never inferred across a visible column gutter.
  // Confirm the header and at least two rows before keeping merged cells.
  function sideTables(lines,title,strokes) {
    const em=title.size,[left,top,right]=title.rect;
    if(strokes.length<3 || !strokes.some(([x,y,r])=>Math.abs(y-top)<em*1.25 &&
       (x>=right || r<=left)))return;
    const bars=[];
    for(const [x,y,r] of strokes){
      if(!(r>x && y>=top-em*1.25 && y<top+em*55))continue;
      const prev=bars.at(-1);
      if(prev && Math.abs(y-prev[1])<=.35 && x>=prev[0] && x<=prev[2]+.65)
        prev[2]=Math.max(prev[2],r);
      else bars.push([x,y,r]);
    }
    for(const [x,y,r] of bars){
      if(y>top+em*1.25)break;
      const gap=x>=right ? x-right : left-r;
      if(r-x<em*7 || gap<em*.65 || gap>em*10)continue;
      const pair=bars.filter(([a,b,c])=>b>y+em && Math.abs(a-x)<em*.36 && Math.abs(c-r)<em*.36);
      if(pair.length<2 || pair[0][1]>y+em*5 || pair[1][1]-pair[0][1]<em*2.3)continue;
      const split=pair[0][1],end=pair[1][1];
      const mid=l=>(l.rect[1]+l.rect[3])/2;
      const body=lines.filter(l=>l.rect[0]>=x-em*.48 && l.rect[2]<=r+em*.48 &&
        mid(l)>y && mid(l)<end).sort((a,b)=>mid(a)-mid(b));
      if(body.some(l=>l.ocr || l.rotation || l.ruledCaption || l.size>em*1.35 ||
         /^(?:table|fig(?:ure)?\.?|scheme)\s*(?:S?\d+|[IVX]+)\b/i.test(plain(l.text))))continue;
      const head=body.filter(l=>mid(l)<split),cols=printedColumns(head,em);
      if(cols.length<2 || !head.some(l=>/\p{L}/u.test(l.text)))continue;
      const rows=[];
      for(const l of body.filter(l=>mid(l)>split)){
        if(!rows.length || mid(l)-mid(rows.at(-1)[0])>em*.45)rows.push([]);
        rows.at(-1).push(l);
      }
      const aligned=rows.filter(row=>{
        if(!row.some(l=>/\d/u.test(l.text)))return false;
        const parts=printedColumns(row,em);
        return parts.length>=2 && [cols[0],cols.at(-1)].every(([p,q],i)=>{
          const [u,v]=i ? parts.at(-1) : parts[0];
          return Math.min(Math.abs(p-u),Math.abs(q-v),Math.abs(p+q-u-v)/2)<em;
        });
      });
      if(aligned.length<2)continue;
      for(const l of body)l.ruledCell=true;
    }
  }

  // A table of applications can be just one column, entirely words.
  // Require the printed pair of rules, a table caption immediately above
  // them and rows aligned to the left rule. Never protect the caption.
  function ruledLists(lines,width,ink) {
    ink ||= {};
    boxedCells(lines,ink.marks);
    const bars=(ink.rules||[]).filter(([x,,r])=>r-x>=width*.24);
    for(const [,x,y,r,b] of ink.marks||[])if(r-x>=width*.24 && b-y<=1.25)
      bars.push([x,(y+b)/2,r]);
    if(bars.length>160)return;
    spanningHeaders(lines,bars);
    if(!lines.some(l=>/^table\s+(?:S?\d+|[IVX]+)\b/i.test(l.text)))return;
    bars.sort((a,b)=>a[1]-b[1]);
    const strokes=(ink.rules||[]).length<=512 ?
      [...(ink.rules||[])].sort((a,b)=>a[1]-b[1] || a[0]-b[0]) : [];
    for(const title of lines){
      const name=plain(title.text),em=title.size;
      if(!/^Table\s+(?:S?\d+|[IVX]+)\b[.:|]?(?:\s+[A-Z(]|$)/i.test(name) ||
          title.rotation || title.identifier || title.ocr || title.equation ||
          !em || /\b(?:shows?|lists?|reports?|gives?|presents?|contains?)\b/i.test(name))continue;
      sideTables(lines,title,strokes);
      printedHeader(lines,title,bars);
      const top=bars.find(([x,y,r])=>Math.abs(x-title.rect[0])<em && r>=title.rect[2]-em &&
        y>title.rect[3] && y-title.rect[3]<em*3.7);
      if(!top)continue;
      const [left,y,right]=top,w=right-left;
      const end=bars.find(([l,t,r])=>t>y+em*1.6 && Math.abs(l-left)<em*.4 && Math.abs(r-right)<em*.4);
      if(!end || end[1]-y<em*3 || end[1]-y>em*50)continue;
      const inside=l=>l.rect[0]>=left-em*.5 && l.rect[2]<=right+em*.5 && !l.rotation;
      if(/^Table\s+(?:S?\d+|[IVX]+)[.:]?$/i.test(name) &&
         !lines.some(l=>inside(l) && l.rect[1]>title.rect[1]+em*.6 && l.rect[3]<=y &&
           /[a-z]{3}/i.test(l.text)))continue;
      const rows=lines.filter(l=>inside(l) && (l.rect[1]+l.rect[3])/2>y &&
        (l.rect[1]+l.rect[3])/2<end[1]).sort((a,b)=>a.rect[1]-b.rect[1]);
      if(rows.length<3 || rows[0].rect[1]-y>em*1.7 || end[1]-rows.at(-1).rect[3]>em*1.7 ||
          rows.some((l,i)=>l.identifier || l.size>em*1.13 || l.rect[0]>left+em*2.4 ||
            i && (l.rect[1]-rows[i-1].rect[1]<em*.55 || l.rect[1]-rows[i-1].rect[3]>em*2) ||
            /^(?:table|fig(?:ure)?\.?|scheme|plate)\s*[0-9IVX]/i.test(l.text)) ||
          rows.filter(l=>l.rect[2]-left<w*.87 && !/[.?!]$/.test(plain(l.text))).length<rows.length*.72)continue;
      // On two-column pages an unrelated sentence at the same height
      // can look like the second cell of a grid. Protect the caption
      // above the physical line as well as the cells below it.
      const caption=lines.filter(l=>inside(l) && l.rect[1]>title.rect[1]+em*.6 &&
        l.rect[3]<=y && !l.identifier && !l.ocr && !l.equation && Math.abs(l.size-em)<em*.18);
      if(/^Table\s+(?:S?\d+|[IVX]+)[.:]?$/i.test(name) && caption.length===1 &&
          Math.abs(caption[0].rect[0]-left)<em && /[a-z]{3}/i.test(caption[0].text))
        caption[0].ruledCaption=true;
      for(const l of rows)l.ruledCell=true;
    }
  }

  // A key printed under a table is part of the table. Look for
  // several explicit symbol-to-meaning pairs next to verified cells.
  // A sentence mentioning those same symbols stays in the prose.
  function sidewaysKeys(lines,cells){
    if(cells.size<6 || !lines.some(l=>/^table\s+(?:S?\d+|[IVX]+)\b/i.test(l.text)))return;
    for(const l of lines){
      if(cells.has(l) || l.identifier || l.ocr || !(l.size>0) || !l.text.includes(";"))continue;
      const pairs=plain(l.text).replace(/[.;]$/u,"").split(/;\s*/u);
      if(pairs.length<3 || !pairs.every(p=>/^[\p{L}][\p{L}\d−-]{0,10},\s+[a-zA-Z][- a-zA-Z]{1,57}$/u.test(p)))continue;
      const [x,t]=l.rect,em=l.size;
      const near=[...cells].filter(v=>v.rect && !v.ocr &&
        v.rect[3]<t && t-v.rect[3]<em*4.5 && v.rect[0]>=x-em);
      if(near.length>=6 && near.some(v=>Math.abs(x-v.rect[0])<em*.6) &&
         near.some(v=>v.rect[0]>x+em*6 && t-v.rect[3]<em*1.7))cells.add(l);
    }
  }

  // In the local horizontal frame a publisher can emit one row as
  // separate cells and another as a single string. Look for the same
  // gutter under a pair of column headings, using the actual glyph ink.
  // A long chemical name or a list of alloy phases need not contain
  // any decimal values. Do not infer a table from the caption alone.
  function alignedSidewaysCells(lines,cap,numbered){
    const em=cap.size,[x,,r,b]=cap.rect;
    const rows=[];
    for(const l of lines.filter(l=>l!==cap && l.rect[1]>b-.18*em)
                        .sort((a,b)=>a.rect[1]-b.rect[1] || a.rect[0]-b.rect[0])){
      const [left,top,right,bot]=l.rect;
      let row=rows.at(-1);
      if(!row || top-row.top>.46*em){
        if(top-(row?.bottom??b)>2.3*em || rows.length>=180)break;
        rows.push(row={top,bottom:bot,left,right,parts:[]});
      }
      row.left=Math.min(row.left,left);
      row.right=Math.max(row.right,right);
      row.bottom=Math.max(row.bottom,bot);
      row.parts.push(l);
    }
    const header=rows[0];
    if(rows.length<4 || header.parts.length<2)return;
    const parts=header.parts.slice().sort((a,b)=>a.rect[0]-b.rect[0]);
    const left=header.left;
    if(parts.some(l=>l.identifier || l.ocr || l.equation || numbered.test(l.text) ||
      l.size>1.28*em || plain(l.text).length>55) ||
      !parts.some(l=>/\p{L}/u.test(l.text)))return;
    const anchors=parts.slice(1).filter((l,i)=>l.rect[0]-parts[i].rect[2]>.85*em &&
      l.rect[0]-left>2.3*em).map(l=>l.rect[0]);
    for(const stop of anchors.slice(0,12)){
      const column=at=>Math.abs(at-stop)<.32*em;
      const starts=l=>column(l.rect[0]) || l.glyphBoxes?.some((g,i,a)=>
        i && column(g[1]) && g[1]-a[i-1][3]>.52*em);
      let hits=0,tail=0,right=header.right;
      for(let i=1;i<rows.length;i++){
        const row=rows[i];
        if(row.parts.some(l=>l.ocr || l.identifier || l.size>em*1.4 ||
          /^(?:fig(?:ure)?\.?|table|scheme|plate)\s*(?:S?\d+|[IVX]+)\b/i.test(plain(l.text))))break;
        // Pillar 6d: Stop rotated table scanning before footnote prose lines (e.g., "<sup>a</sup> Binding energies...").
        if(hits>=2 && row.parts.some(l=>/^<sup>(?:[a-z]|[*†‡])<\/sup>\s*[A-Z]/u.test(l.text.trim()) ||
          (l.size<em*0.82 && (plain(l.text).match(/[a-z]{3,}/gi)||[]).length>=5 && !/\s{3,}/.test(l.text))))break;
        if(Math.abs(row.left-left)<.52*em && row.parts.some(starts)){
          hits++;
        }else if(!hits || !column(row.left) || row.top-rows[i-1].bottom>em*.8){
          break;
        }
        tail=i;
        right=Math.max(right,row.right);
      }
      if(hits<3 || right<x || left>r || (x+r)/2<left || (x+r)/2>right+em)continue;
      // Keep a keyed legend with the cells. An ordinary following
      // sentence, even one at the same margin, remains translatable.
      const next=rows[tail+1];
      if(next?.parts.length===1 && Math.abs(next.left-left)<em && next.right<right+em &&
         next.top-rows[tail].bottom<em*1.8 && next.parts[0].size<=1.15*em){
        const mark=plain(next.parts[0].text).match(/^[*†‡]/u)?.[0];
        if(mark && parts.some(l=>plain(l.text).includes(mark)))tail++;
      }
      for(const row of rows.slice(0,tail+1))for(const l of row.parts)l.ruledCell=true;
      cap.ruledCaption=true;
      return true;
    }
  }

  // In a sideways table an entire data row may be one text object.
  // Work in the local reading frame. Repeated numeric rows, aligned
  // starts and a caption must agree before retaining the matrix.
  function rotatedTables(lines,width){
    if(lines.length<4)return;
    const numbered=/^Table\s+(?:S?\d+|[IVX]+)\b[.:]?(?:\s|$)/i;
    const titles=lines.filter(l=>numbered.test(l.text) && !l.identifier && l.size>0 &&
      !/^Table\s+\w+\s+(?:lists?|gives?|contains?|shows?|reports?|presents?|summari[zs]es?)\b/i.test(l.text));
    if(!titles.length)return;
    const numeric=lines.filter(l=>!l.identifier && !l.ocr && !l.equation &&
      l.rect[2]-l.rect[0]>width*.28 && !/[=;:]/.test(l.text) &&
      (plain(l.text).match(/(?:^|\s)[−-]?\d+\.\d+(?=\s|$)/g)||[]).length>=4);
    for(const cap of titles){
      if(alignedSidewaysCells(lines,cap,numbered))continue;
      const em=cap.size,[x,y,r,b]=cap.rect;
      const candidates=numeric.filter(l=>l.rect[1]>b && Math.abs(l.size-em)<.3*em &&
        l.rect[0]<r && l.rect[2]>x).sort((a,b)=>a.rect[1]-b.rect[1]);
      // A row can be split at a run of empty cells. Always use its
      // leftmost section when comparing starts of consecutive rows.
      const starts=[];
      for(const l of candidates){
        if(!starts.length || l.rect[1]-starts.at(-1).rect[1]>em*.5)starts.push(l);
        else if(l.rect[0]<starts.at(-1).rect[0])starts[starts.length-1]=l;
      }
      const first=starts[0];
      if(!first || first.rect[1]-b>em*13)continue;
      const grid=[first];
      for(const l of starts.slice(1)){
        if(l.rect[1]-grid.at(-1).rect[1]>em*2.7 || Math.abs(l.rect[0]-first.rect[0])>em*1.7)break;
        if(l.rect[1]-grid.at(-1).rect[1]>.5*em)grid.push(l);
      }
      if(grid.length<3)continue;
      const firstY=first.rect[1],endY=grid.at(-1).rect[3],cx=(x+r)/2;
      const between=lines.filter(l=>l!==cap && l.rect[1]>y+em*.55 &&
        l.rect[1]<firstY-em*.35 && l.rect[2]>x-em && l.rect[0]<r+em);
      if(between.some(l=>numbered.test(l.text)))continue;
      let tail=cap;
      for(const l of between.sort((a,b)=>a.rect[1]-b.rect[1])){
        if(l.rect[1]-tail.rect[1]<em*.56 || l.rect[1]-tail.rect[3]>em*.65 ||
           Math.abs(l.size-em)>.16*em || Math.abs((l.rect[0]+l.rect[2])/2-cx)>em*2 ||
           l.identifier || l.equation || !/[a-z]{3}/.test(l.text) || (l.text.match(/\d+\.\d+/g)||[]).length>2)break;
        l.titlePredecessor=tail;
        l.titleContinuation=true;
        tail=l;
      }
      for(const l of lines){
        const mid=(l.rect[1]+l.rect[3])/2;
        if(mid>tail.rect[3] && mid<endY+.24*em && l.size<1.4*em && !l.identifier &&
           l.rect[0]>=first.rect[0]-em*2.8 && !numbered.test(l.text))l.ruledCell=true;
      }
    }
  }

  // A list of thanked people can span more than one line. A centered
  // section heading need not start at the column's left margin.
  function thanksProse(lines){
    for(const [index,title] of lines.entries()){
      if(!/^acknowledg(?:e)?ments?\.?$/i.test(plain(title.text)) || title.rotation || title.tableCell)continue;
      const start=lines[index+1],em=start?.size;
      if(!start || !(em>0) || start.rect[1]<title.rect[3]-.24*em ||
          start.rect[1]>title.rect[3]+em*3.25 || title.rect[0]>start.rect[2] ||
          title.rect[2]<start.rect[0] || title.size<.93*em || title.size>1.65*em ||
          !/^(?:(?:the )?authors?|we|I)\s+(?:(?:would (?:also )?like to|wish(?:es)? to|gratefully|also)\s+){0,2}(?:thanks?|acknowledges?|are grateful|is grateful)\b/i.test(plain(start.text)))continue;
      const body=[];
      for(const l of lines.slice(index+1,index+13)){
        const prev=body.at(-1);
        if(l.rotation || l.tableCell || l.equation || Math.abs(l.size-em)>.12*em ||
           Math.abs(start.rect[0]-l.rect[0])>2.2*em ||
           prev && (l.rect[1]-prev.rect[1]<.52*em || l.rect[1]-prev.rect[3]>.81*em) ||
           /@|https?:|[†‡*]|^\s*(?:<sup>|\d|(?:references|notes|data availability|author contributions?|appendix|supporting information)\b)/i.test(l.text))break;
        body.push(l);
      }
      const text=body.map(b=>plain(b.text)).join(" ");
      if(body.some(b=>b.identifier) && /\b(?:for|help|assistance|comments?|support|provid[ie]\w*|discussions?|contributions?)\b/i.test(text) &&
         /[.!?]\s*$/.test(text) && !/\b(?:fax|telephone|postal code|e-?mail|correspondence|orcid)\b/i.test(text))
        for(const l of body)l.identifier=false;
    }
  }

  return {centeredEnglish,printedRuns,framedRows,reconcileSlots,affiliationLabels,symbolTable,addressGroups,thanksProse,listContinuations,rotatedTables,sidewaysKeys,repeatedByline,centeredContacts,publicationHistory,publicationBylines,ruledLists,inlineRows,inlineFractions,joinStacks,manuscriptRows,protectSplitDisplays,resolveProse,keywordRows,startsMeasurement,leadStyle,biographies,mergePowers,primeOperator,
    noticeStart,creditInk,printedContributors,creditLabels,softBreak,boldPanels,labelRight,inlineAccents,erasureBounds,titleStyle,strongFace,subsetKey,printedLabels,soloByline,degreeUnit,attachCharge,spacedBinary,wrappedRange,repeatedIndex,contentsRows};
})();
