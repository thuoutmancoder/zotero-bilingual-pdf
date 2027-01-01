/* global FulltextScience */
"use strict";

// A formula keeps two independent kinds of evidence. Nodes describe reading
// order and attachment, while references to physical slots describe what to
// paint. Losing confidence in one slot must never remove any of the others.
var FulltextMathDocument = (() => {
  const science=globalThis.FulltextScience;
  const tag=(s,evidence)=>science?.tag(s,evidence)||"";
  const clamp=(value,otherwise)=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):otherwise;
  const width=16384, maxDepth=32;
  function node(kind,data,children=[],meta={}) {
    let confidence=clamp(meta.confidence,1),unresolved=kind==="ink"?1:0;
    for(const child of children) {
      confidence=Math.min(confidence,child.confidence);
      unresolved+=child.unresolved;
    }
    return {kind,...data,source:meta.source||children[0]?.source||"unknown",confidence,
      start:meta.start??children[0]?.start??null,end:meta.end??children.at(-1)?.end??null,unresolved};
  }
  const sequence=(children,m)=>node("sequence",{children},children,m);
  const ink=(reason,props={},m)=>node("ink",{...props,reason},[],{...m,confidence:0});
  function atom(text,m={},props={}) {
    const kind=/^[=≈≃≡≠≜<>≤≥∝∼≫≪→←↔⇌⇄⇆⇒⇔]$/u.test(text)?"relation":
      /^[+−\-±∓×·/∕÷]$/u.test(text)?"operator":/^\s+$/u.test(text)?"space":"atom";
    return node(kind,{...props,text},[],m);
  }
  const fraction=(numerator,denominator,m)=>node("fraction",{numerator,denominator},[numerator,denominator],m);
  const radical=(body,degree,m)=>node("root",{body,degree},[degree,body].filter(Boolean),m);
  const accent=(name,body,m)=>node("accent",{name,body},[body],m);
  function scripts(base,sub,sup,m) {
    if(!sub&&!sup)return base;
    const children=[base,sub,sup].filter(Boolean);
    const end=Math.max(...children.map(q=>q.end??-1));
    return node("scripts",{base,sub,sup},children,{...m,end:m?.end??(end<0?null:end)});
  }
  function attach(out,side,body,meta) {
    let base=out.at(-1);
    if(!base || /^(?:relation|operator|space)$/.test(base.kind)) {
      // A left index (as in an isotope) has no preceding nucleus.
      base=atom("",{...meta,start:body.start,end:body.start});
    } else out.pop();
    if(base.kind==="scripts" && !base[side])
      out.push(scripts(base.base,side==="sub"?body:base.sub,side==="sup"?body:base.sup,meta));
    else if(base.kind==="scripts")out.push(ink("double-index",{base,side,body},meta));
    else out.push(scripts(base,side==="sub"?body:null,side==="sup"?body:null,meta));
  }
  // Parse supported textual notation without evaluating TeX commands. Unknown
  // commands keep their own source range. They cannot certify adjacent text.
  const defaults={alpha:"α",beta:"β",gamma:"γ",delta:"δ",epsilon:"ε",varepsilon:"ε",
    mu:"μ",pi:"π",rho:"ρ",theta:"θ",sigma:"σ",phi:"φ",omega:"ω",Delta:"Δ",
    times:"×",cdot:"·",pm:"±",mp:"∓",circ:"°",prime:"′",le:"≤",leq:"≤",ge:"≥",
    geq:"≥",neq:"≠",approx:"≈",sim:"∼",to:"→",rightarrow:"→",rightleftharpoons:"⇌"};
  function parse(value,opts,tex) {
    const source=opts.source||(tex?"latex":"inline"), confidence=clamp(opts.confidence,1);
    const offset=Number.isSafeInteger(opts.start)?opts.start:0;
    const text=typeof value==="string"?value:"";
    const meta=(a,b)=>({source,confidence,start:a+offset,end:b+offset});
    if(!text || text.length>width)return sequence([ink(text?"size":"missing",{},meta(0,text.length))]);
    const table=opts.symbols||defaults;
    const script=c=>science?.lowered.includes(c)?"sub":science?.raised.includes(c)?"sup":"";
    let p=0;
    function parseList(depth,close="",one=false) {
      const start=p,out=[];
      if(depth>maxDepth) {
        p=text.length;
        return sequence([ink("depth",{},meta(start,p))]);
      }
      while(p<text.length) {
        if(close && text.startsWith(close,p)) {
          p+=close.length;
          return sequence(out,meta(start,p));
        }
        const k=p,c=String.fromCodePoint(text.codePointAt(p));
        p+=c.length;
        const piece=(t,m)=>out.push(atom(t,m||meta(k,p),{raw:text.slice(k,p)}));
        const group=()=>{
          while(/\s/u.test(text[p]||""))p++;
          if(p===text.length||text[p]==="}")return ink("argument",{},meta(p,p));
          const body=text[p]==="{" ? (++p,parseList(depth+1,"}")):parseList(depth+1,"",true);
          return body.children.length ? body:ink("empty",{},meta(k,p));
        };
        if(!tex && c==="<" && (text.startsWith("sub>",p)||text.startsWith("sup>",p))) {
          const side=text.slice(p,p+3);
          p+=4;
          const body=parseList(depth+1,"</"+side+">");
          attach(out,side,body.children.length?body:ink("empty",{},meta(k,p)),{source,confidence,end:p+offset});
        }else if(tex && c==="{") {
          out.push(parseList(depth+1,"}"));
        }else if(tex && c==="}") {
          out.push(ink("brace",{raw:c},meta(k,p)));
        }else if(tex && (c==="^"||c==="_")) {
          while(out.at(-1)?.kind==="space")out.pop();
          const body=group();
          attach(out,c==="^"?"sup":"sub",body,{source,confidence,end:p+offset});
        }else if(tex && c==="\\") {
          const at=p;
          while(p<text.length && /[A-Za-z]/.test(text[p]))p++;
          if(at===p && p<text.length)p++;
          const name=text.slice(at,p);
          if(name==="begin") {
            const env=text.slice(p,p+16).match(/^\{(cases|pmatrix|bmatrix|vmatrix|Vmatrix|matrix|aligned|array|split)\}/);
            if(!env){out.push(ink("environment",{raw:text.slice(k,p)},meta(k,p)));continue;}
            p+=env[0].length;
            const body=parseList(depth+1,"\\end{"+env[1]+"}");
            const rows=[],cells=[];
            let terms=[];
            for(const item of [...body.children,{kind:"break"}]) {
              if(item.kind!=="break"&&item.kind!=="column"){terms.push(item);continue;}
              cells.push(sequence(terms));terms=[];
              if(item.kind==="break") {
                const children=cells.splice(0);
                rows.push(node("row",{children},children,{source,confidence}));
              }
            }
            out.push(node("array",{name:env[1],children:rows},rows,meta(k,p)));
          }else if(/^(?:overset|underset|stackrel)$/.test(name)) {
            const label=group(),base=group(),side=name==="underset"?"below":"above";
            out.push(node("stack",{base,label,side},[base,label],meta(k,p)));
          }else if(name==="\\"&&close.startsWith("\\end{"))out.push(node("break",{},[],meta(k,p)));
          else if(/^(?:cfrac|dfrac|tfrac|frac)$/.test(name)) {
            const top=group(),bottom=group();
            out.push(fraction(top,bottom,meta(k,p)));
          }else if(name==="sqrt") {
            const degree=text[p]==="["?(++p,parseList(depth+1,"]")):null;
            const body=group();
            out.push(radical(body,degree,meta(k,p)));
          }else if(/^(?:hat|bar|overline|underline|vec|dot|ddot|tilde|widehat|widetilde|overrightarrow|overleftarrow)$/.test(name)) {
            const body=group();
            out.push(accent(name,body,meta(k,p)));
          }else if(/^(?:mathrm|mathit|mathbf|text|operatorname|mathsf|mathcal|boldsymbol|mathnormal|textrm)$/.test(name)) {
            const body=group();
            out.push({...body,style:name,start:offset+k});
          }else if(/^(?:left|right|big[lrm]?|Big[lrm]?|bigg[lrm]?|Bigg[lrm]?|limits|nolimits|displaystyle|textstyle)$/.test(name)) {
            if(/^(?:left|right)$/.test(name)&&text[p]===".")p++;
          }else if(/^(?:[,;:! ]|quad|qquad)$/.test(name))piece(" ");
          else if(/^[%{}#&_|\[\]]$/.test(name))piece(name);
          else if(Object.hasOwn(table,name))piece(table[name]);
          else out.push(ink("command",{raw:text.slice(k,p)},meta(k,p)));
        }else if(tex&&c==="&"&&close.startsWith("\\end{"))out.push(node("column",{},[],meta(k,p)));
        else if(script(c)) {
          const side=script(c),items=[];
          let a=k,d=c;
          for(;;) {
            items.push(atom(d.normalize("NFKC"),meta(a,p),{raw:d}));
            if(p>=text.length || script(text[p])!==side)break;
            a=p;d=text[p++];
          }
          attach(out,side,sequence(items),{source,confidence});
        }else if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/u.test(c))
          out.push(ink("unmapped",{raw:c},meta(k,p)));
        else piece(c);
        if(one&&out.length)break;
      }
      if(close)out.push(ink("unclosed",{expected:close},meta(p,p)));
      return sequence(out,meta(start,p));
    }
    return parseList(0);
  }
  const span=(s,m={})=>parse(s,m,false);
  const latex=(s,m={})=>parse(s,m,true);
  // This projection is for native PDF text, not model output. It preserves
  // the input order of paired indices while dropping the two markup tags.
  function notation(raw) {
    const root=span(raw,{source:"native"});
    if(root.unresolved)return "";
    function write(n) {
      if(n.kind==="sequence")return n.children.map(write).join("");
      if(n.kind!=="scripts")return n.text;
      const lo=n.sub?"_{"+write(n.sub).trim()+"}":"",hi=n.sup?"^{"+write(n.sup).trim()+"}":"";
      return write(n.base)+(n.sup&&n.sub&&n.sup.start<n.sub.start?hi+lo:lo+hi);
    }
    return write(root);
  }
  // Keep the identity of the numerator, denominator, base and both script
  // slots. A sorted bag of symbols cannot detect an exchanged pair of signs.
  function signature(q) {
    if(!q||q.unresolved)return null;
    function key(t) {
      switch(t?.kind) {
        case undefined:return "";
        case "sequence":return t.children.map(key).join("");
        case "fraction":return "\x01"+key(t.numerator)+"\x02"+key(t.denominator)+"\x03";
        case "root":return "\x04"+key(t.degree)+"\x05"+key(t.body)+"\x06";
        case "scripts":return "\x11"+key(t.base)+"\x07"+key(t.sub)+"\x0b"+key(t.sup)+"\x0c";
        case "array":return "\x12"+t.name+"\x13"+t.children.map(key).join("\x14")+"\x15";
        case "row":return t.children.map(key).join("\x16");
        case "accent":return "\x0e"+t.name+"\x0f"+key(t.body)+"\x10";
        case "stack":return "\x17"+key(t.base)+(t.side==="above"?"\x18":"\x19")+key(t.label)+"\x1a";
        default:return (t.text||"").replace(/\s/gu,"").replace(/−/gu,"-").replace(/µ/gu,"μ")
          .replace(/″/gu,"′′").replace(/‴/gu,"′′′");
      }
    }
    return key(q);
  }
  function compare(a,b) {
    const left=signature(a),right=signature(b);
    if(!left||!right)return {ok:false,reason:"unresolved"};
    if(left===right)return {ok:true,reason:"agreement"};
    return {ok:false,reason:left.replace(/[\x01-\x1a]/g,"")===right.replace(/[\x01-\x1a]/g,"")?"attachment":"symbols"};
  }
  // Source line runs retain their order even when the top index was
  // extracted first. The caller owns the domain rule for when to stack.
  function runs(pieces,options={}) {
    let pos=options.start||0;
    const row=pieces.map((p,i)=>{
      const start=pos;
      pos+=p.text.length;
      return atom(p.text,{start,end:pos,source:options.source||"run",confidence:options.confidence},{index:i,tag:p.tag});
    });
    const children=[],pairs=[];
    for(let i=0;i<row.length;i++) {
      const p=pieces[i],before=pieces[i-1];
      const next=pieces[i+1];
      const topFirst=next?.tag==="sub" && !!(p.plainPrime || p.tag==="sup" &&
        (/^[′″’']{1,3}$/u.test(p.text) || before && options.reversed?.(before.text,next.text,p.text)));
      const single=()=>{
        if(p.tag==="sub"||p.tag==="sup") {
          const start=i;
          while(row[i+1]?.tag===p.tag)i++;
          attach(children,p.tag,sequence(row.slice(start,i+1)),{source:row[start].source});
        }else children.push(row[i]);
      };
      if(!before || !topFirst && p.tag!=="sub" || before.tag==="sub" || before.tag==="sup") {
        single();continue;
      }
      const first=i+Number(topFirst);
      let j=first;
      while(pieces[j]?.tag==="sub")j++;
      const upper=topFirst?i:j,to=topFirst?j:j+1;
      const type=(pieces[upper]?.plainPrime||pieces[upper]?.tag==="sup")&&
        (options.stack?options.stack(before.text,pieces.slice(first,j).map(q=>q.text).join(""),pieces[upper].text,options.root):"pair");
      if(!type){single();continue;}
      const pair={i,first,j,upper,topFirst,to,type};
      pairs.push(pair);
      children.push(scripts(children.pop(),sequence(row.slice(first,j)),sequence([row[upper]])));
      i=to-1;
    }
    return {...sequence(children),pairs};
  }
  // Geometry readers contribute positions and typed operands. Their MathML
  // renderer consumes these same nodes, including both small and nested indices.
  function terms(items,source="geometry",depth=0) {
    const m={source};
    if(!Array.isArray(items)||!items.length||depth>maxDepth)return sequence([ink("operand",{},m)]);
    function script(seq) {
      if(!seq)return null;
      return Array.isArray(seq)?terms(seq,source,depth+1):{...span(seq,m),literal:seq};
    }
    return sequence(items.map(t=>{
      const slots={x:t.x,y:t.base??t.y,right:t.r};
      const meta={...m,confidence:t.confidence};
      const base=t.num?fraction(terms(t.num,source,depth+1),terms(t.den,source,depth+1),meta):
        t.rad?radical(terms(t.rad,source,depth+1),null,meta):
        t.c&&t.c!=="?"?atom(t.c,meta,{fn:t.fn,unit:t.unit,fence:t.fence}):ink("unmapped",{},meta);
      return {...scripts(base,script(t.sub),script(t.sup),meta),slots};
    }),m);
  }
  // Project only recognized, complete operands into a fresh backend view.
  // All other nodes keep their physical identities and never become markup.
  function operands(seq) {
    function part(t) {
      if(!t)return;
      return t.literal??operands(t);
    }
    return seq.children.map(t=>{
      const base=t.kind==="scripts"?t.base:t;
      const v=base.kind==="fraction"?{num:part(base.numerator),den:part(base.denominator)}:
        base.kind==="root"?{rad:part(base.body)}:{c:base.text,fn:base.fn,unit:base.unit,fence:base.fence};
      if(t.kind==="scripts") {
        v.sub=part(t.sub);
        v.sup=part(t.sup);
      }
      return v;
    });
  }
  // A drawing has slots even where there is no reliable Unicode name.
  // The physical plan remains usable if one operand or rule is undecided.
  const positions=new WeakMap();
  function material(items,source="print") {
    return sequence(items.map((t,slot)=>{
      const meta={source:source==="print"&&Number.isInteger(t.artIndex)?"outline":source,confidence:t.confidence};
      const c=t.c||t.copy;
      const loc={slot,x:t.x,y:t.y,right:t.r,em:t.em,art:t.artIndex};
      const result=c&&!/^[?\uFFFD\u0000\u200b]$/u.test(c)?atom(c,meta,loc):ink("unmapped",loc,meta);
      positions.set(t,result);
      return result;
    }),{source});
  }
  // A composed term can span multiple glyphs (e.g. a stretched fence).
  // Store slot numbers only, never font resources or raw PDF operations.
  function printed(tex,glyphs=[],tree) {
    const refs=glyphs.flatMap(g=>g.pieces||[g]).map(g=>positions.get(g)).filter(Boolean);
    const base=tree||fragment(tex);
    if(!refs.length)return base;
    return {...base,slots:refs.map(q=>q.slot),source:refs[0].source,
      x:Math.min(...refs.map(q=>q.x)),right:Math.max(...refs.map(q=>q.right)),
      baseline:refs[0].y,em:refs[0].em};
  }
  function placement(items,order) {
    if(!Array.isArray(order)||!Array.isArray(items)||order.length!==items.length)return false;
    const seen=new Set(order);
    if(seen.size!==items.length||!items.every(t=>seen.has(t))||new Set(items).size!==items.length)return false;
    order.forEach((item,i)=>{
      const slot=positions.get(item);
      if(slot)slot.order=i;
    });
    return true;
  }
  const row=children=>node("row",{children},children);
  function table(children,style) {
    return node("array",{children,name:style},children);
  }
  function emit(t) {
    if(!t || t.unresolved)return "";
    if(t.kind==="sequence")return t.children.map(emit).join("");
    if(t.kind==="fraction")return "\\frac{"+emit(t.numerator)+"}{"+emit(t.denominator)+"}";
    if(t.kind==="root")return "\\sqrt"+(t.degree?"["+emit(t.degree)+"]":"")+"{"+emit(t.body)+"}";
    if(t.kind==="accent")return "\\"+t.name+"{"+emit(t.body)+"}";
    if(t.kind==="stack")return (t.side==="below"?"\\underset":"\\overset")+"{"+emit(t.label)+"}{"+emit(t.base)+"}";
    if(t.kind==="array")return "\\begin{"+t.name+"}"+t.children.map(emit).join("\\\\")+"\\end{"+t.name+"}";
    if(t.kind==="row")return t.children.map(emit).join("&");
    if(t.kind==="scripts")return emit(t.base)+(t.sub?"_{"+emit(t.sub)+"}":"")+(t.sup?"^{"+emit(t.sup)+"}":"");
    return t.tex??t.text;
  }
  const fragment=(tex,source="print")=>tex?atom(tex,{source},{tex}):ink("operand",{},{source});
  // Prefer the shared classifier where its physical evidence is sufficient.
  // An optical shift at the old threshold still needs a compact glyph.
  function lane(c,ratio,offset) {
    const common=science?.scriptEvidence({c,ratio,offset});
    if(common?.kind)return common.kind;
    if(!(ratio>0&&Number.isFinite(offset))||common?.reason==="intrinsic")return "";
    // A power after a tall, stacked fraction often lies more than one
    // ordinary em above the main row. The physical span owns these slots.
    return ratio<.866 && Math.abs(offset)>.091 ? offset>0?"sub":"sup":"";
  }
  // At the publisher's minimum type size a second-level label may be
  // almost as large as its nucleus and outvote it by character count.
  // Require an attached run, two distinct physical sizes and baselines,
  // and a real leading nucleus. Preserve ordinary text and single rows.
  function smallRow(row,depth) {
    if(!depth||row.length<2||row.length>64)return;
    const lead=row[0],em=Math.max(...row.map(q=>q.em));
    if(!(em>=3&&em<7)||lead.em<em*.90||!/^[A-Za-zα-ωΑ-Ω]$/.test(lead.c) ||
      !row.some(q=>q.em>=em*.98 && Math.abs(q.y-lead.y)<em*.05))return;
    const lanes=[];
    let group,x,lowered=0;
    for(const g of row) {
      const dy=(g.y-lead.y)/em,ratio=g.em/em;
      if(Math.abs(dy)<.056&&ratio>.90&&/^[A-Za-zα-ωΑ-Ω]$/.test(g.c)) {
        group=null;lanes.push("");
      }else if(ratio>.81&&ratio<.945&&dy>.125&&dy<.34&&/^[A-Za-z0-9α-ωΑ-Ω°−+-]$/.test(g.c)&&
        g.x-x<em*.26 && g.x-x>-.45*em && (!group||Math.abs(g.y-group.y)<em*.045)) {
        if(!group&&!/^[A-Za-z0-9α-ωΑ-Ω]$/.test(g.c))return;
        group=g;lowered++;lanes.push("sub");
      }else return;
      x=g.r;
    }
    if(lowered>=2)return lanes;
  }
  // Record evidence once per layout. It is diagnostic data, not part of
  // translation keys, printable content, cloud requests or persisted reviews.
  function bind(target,doc) {
    if(target&&Object.isExtensible(target))Object.defineProperty(target,"mathDocument",
      {value:doc,configurable:true,writable:true});
    return target;
  }
  function display(eq,opts={}) {
    const doc={kind:"display",tag:tag(eq.number,eq.tagEvidence),source:opts.source||"pdf",candidates:[],conflicts:[],
      root:null,confidence:0,unresolved:0};
    if(eq.impression?.structure)doc.structure=eq.impression.structure;
    if(eq.sourceIssue)doc.sourceIssue=eq.sourceIssue;
    if(eq.impression?.mathDocument)doc.physical=eq.impression.mathDocument;
    else if(eq.impression?.body)doc.physical=material(eq.impression.body);
    if(doc.physical?.unresolved) {
      doc.root=doc.physical;
      doc.unresolved=doc.physical.unresolved;
    }
    if(eq.lines?.length===1&&eq.lines[0].text)doc.native=span(eq.lines[0].text,{source:"native"});
    bind(eq,doc);
    return doc;
  }
  // Confidence accumulates only between independent agreeing readings.
  // Never vote away a disagreement in a digit, sign or index attachment.
  function offer(doc,root,{source=root.source,confidence=root.confidence,accept=true,reason=""}={}) {
    const sample={source,root,confidence:clamp(confidence,0),accept,reason};
    if(!doc)return sample;
    if(accept&&doc.root) {
      const diff=compare(doc.root,root);
      if(!diff.ok) {
        doc.conflicts.push({a:doc.root.source,b:source,reason:diff.reason});
        sample.accept=false;sample.reason=diff.reason;
      }
    }
    if(sample.accept) {
      if(!doc.root) {
        doc.confidence=sample.confidence;
        doc.root=root;
        doc.unresolved=root.unresolved;
      }else if(!doc.candidates.some(c=>c.accept&&c.source===source))
        doc.confidence=1-(1-doc.confidence)*(1-sample.confidence);
    }
    doc.candidates.push(sample);
    return sample;
  }
  // Pair extended labels only with independent location evidence. Year and
  // bibliography line fragments do not become equation tags on syntax alone.
  function label(s,strong=false) {
    const info=science?.tagInfo(s);
    return info&&(info.ordinary||strong)?info.text:"";
  }
  return Object.freeze({tag,label,span,latex,notation,signature,compare,runs,terms,operands,material,display,offer,bind,
    atom,sequence,fraction,radical,scripts,accent,ink,emit,fragment,printed,placement,table,row,lane,smallRow});
})();
