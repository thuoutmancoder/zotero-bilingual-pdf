/* global FulltextScience, FulltextMathDocument */
"use strict";

// UTF-16 offsets are relative to one normalized string. Sources nominate
// intervals, never replacement text. A decision combines typography, grammar,
// observed glyphs and the cost of masking actual words. All accepted intervals
// are non-overlapping. Both line breaking and provider transport use this map.
var FulltextScientificSpans=(()=>{
  const tags=/<\/?su[bp]>/gu;
  const op=/[=≈≠≃≤≥≡∝≪≫∕√∥∑∫×±→⇌↔∂∇∞·⋅∙]/u;
  const knownFunction=/^(?:abs|log|lg|ln|exp|sqrt|arctan|arcsin|arccos|lim|max|min|sin|cos|tan|sinh|cosh|tanh|erf|erfc|det)$/iu;
  const count=(stats,field)=>{
    if(stats)stats[field]=(stats[field]||0)+1;
  };
  const folded=s=>s.normalize("NFKC").replace(/[−‐‑]/gu,"-").replace(/[∕⁄]/gu,"/").replace(/\s/gu,"");
  // Returning to the baseline often also changes fonts. Lost PDF spaces
  // should not cause adjacent verbs or adjectives to become part of an
  // index. Require an English continuation, never split a function,
  // another marked-up variable or a short crystallographic suffix.
  function restoreWordBoundaries(source){
    if(!/(?:<\/su[bp]>|[₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻])[a-z]/u.test(source))return source;
    const boundary=/(<\/su[bp]>|[₀-₉⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻])([a-z]{2,36})(?=\s+\S)/gu;
    return source.replace(boundary,(raw,end,word,at)=>{
      if(knownFunction.test(word))return raw;
      const link=/^(?:and|or|in|of|at|on|to|by|as|for|from|with|is|are|was|were|when|while|where|that|which|whose|because|can|could|will|would|may|might|must|should|shall|has|have|had|does|did|being|been|during|under|after|before|between|within|without|than|through|then|also|respectively)$/u.test(word);
      if(!link){
        if(word.length<4)return raw;
        const continuation=source.slice(at+raw.length,at+raw.length+45).trimStart();
        if(!/^(?:[a-z]{2,}\b|[A-Za-zΑ-ω](?:<su[bp]>|\s+[a-z]{2,}\b))/u.test(continuation))return raw;
        // Ambiguous lowercase letter groups such as hcp/fcc and symmetry
        // labels P6₃/mmc must stay attached.
        if(!/[aeiouy]/u.test(word)||/^(?:[xyzuvwklmn]+|sinh|cosh|tanh|erfc|coth|arctan|arccos|arcsin)$/u.test(word))return raw;
      }
      return end+" "+word;
    });
  }
  // Temperature stays readable in the service request. Repair a dropped
  // degree mark only if the value, scale and number of occurrences match.
  // For example, a distinct charge in coulombs vetoes the change.
  function restoreDegrees(source,target){
    if(!/[°◦℃℉]/u.test(source)||!/[CF](?![a-z])/u.test(target))return target;
    const tokens=/(?<![\dA-Za-z_.])([+−-]?\d{1,5}(?:\.\d{1,6})?)([ \t\u00a0]*)([°◦]?[ \t]?[CF]|℃|℉)(?![A-Za-z0-9_])/gu;
    const key=(value,scale)=>value.replace(/−/gu,"-")+(scale==="℃"?"C":scale==="℉"?"F":scale.at(-1));
    const observed=new Map(),counts=new Map();
    for(const m of source.matchAll(tokens)){
      const k=key(m[1],m[3]),record=observed.get(k)||{n:0,stable:true};
      record.n++;
      if(!/[°◦℃℉]/u.test(m[3]))record.stable=false;
      observed.set(k,record);
    }
    if(!observed.size)return target;
    for(const m of target.matchAll(tokens)){
      const k=key(m[1],m[3]);counts.set(k,(counts.get(k)||0)+1);
    }
    return target.replace(tokens,(raw,value,space,unit)=>{
      const k=key(value,unit),r=observed.get(k);
      return r?.stable&&counts.get(k)===r.n&&/^[CF]$/u.test(unit)?value+space+"°"+unit:raw;
    });
  }
  function indexText(source){
    // Record the original span of each UTF-16 unit. Matching can collapse
    // ligatures and spaces, but must never manufacture a missing index.
    let text="",start=[],end=[],open=-1,run=0;
    for(const m of source.matchAll(/<\/?su[bp]>|./gsu)){
      const a=m.index,b=a+m[0].length,c=m[0];
      if(c.length>2&&c[0]==="<"){
        if(c[1]!=="/"){open=a;run=end.length;}
        else {
          if(end.length>run)end[end.length-1]=b;
          open=-1;
        }
        continue;
      }
      const f=folded(c);
      for(let i=0;i<f.length;i++){
        start.push(open===-1?a:open);end.push(b);
      }
      if(f)open=-1;
      text+=f;
    }
    return {text,start,end};
  }
  function visualRanges(source,hints,stats){
    if(!Array.isArray(hints)||!hints.length||source.length>60000)return [];
    const map=indexText(source),out=[];
    for(const h of hints.slice(0,128)){
      if(h?.source!=="vision"||!Number.isFinite(h.confidence)||h.confidence<.65||
         h.confidence>1||typeof h.value!=="string"||!h.value||h.value.length>240)continue;
      const token=folded(h.value);
      const pre=folded(String(h.before||"").slice(-12)),post=folded(String(h.after||"").slice(0,12));
      if(!token||token.length>300)continue;
      const hits=[];
      for(let at=map.text.indexOf(token);at>=0&&hits.length<=32;at=map.text.indexOf(token,at+1)){
        const end=at+token.length;
        let context=0;
        for(let i=1;i<=pre.length&&pre.at(-i)===map.text[at-i];i++)context++;
        for(let i=0;i<post.length&&post[i]===map.text[end+i];i++)context++;
        hits.push({start:map.start[at],end:map.end[end-1],context});
      }
      hits.sort((a,b)=>b.context-a.context);
      if(!hits.length||hits.length>32||hits.length>1&&hits[0].context<hits[1].context+2){
        count(stats,"unaligned");continue;
      }
      const {start,end}=hits[0],raw=source.slice(start,end),s=raw.replace(tags,"");
      // Exact occurrence, complete tokens and a mathematical signal are
      // mandatory. Never let even a 100% model box swallow a prose sentence.
      const left=source[start-1]||"",right=source[end]||"";
      const cutsWord=/[A-Za-z0-9]/u.test(left)&&/^[A-Za-z0-9]/u.test(raw)||
        /[A-Za-z0-9]$/u.test(raw)&&/[A-Za-z0-9]/u.test(right);
      const plain=raw.replace(/<su[bp]>[^<>]*<\/su[bp]>/gu,"");
      const prose=(plain.match(/[A-Za-z]+/gu)||[]).some(w=>w.length>1&&/[a-z]/.test(w)&&
        !knownFunction.test(w)&&!/^(?:[A-Z][a-z]?){1,9}$|^[a-z][A-Z]{1,3}$/u.test(w));
      const math=op.test(s)||/[\p{Script=Greek}′″‴⁰¹²³⁴⁵⁶⁷⁸⁹₀-₉]/u.test(s)||
        /<su[bp]>/.test(raw)||/[A-Za-z\d)]\s*[-+*/^−]\s*[A-Za-z\d(]/u.test(s)||
        /^(?:[A-Za-z]|d[A-Za-z]|[a-z][A-Z])$/u.test(s)&&
          (/[=→∝≈+−/<(]$/u.test(pre)||/^[=→∝≈+−/)>]/u.test(post));
      if(cutsWord||prose||!math||/[。！？\p{Script=Han}\r\n]|https?:|⟦|\uFFFD/u.test(raw)||
         folded(s)!==token||/<su[bp]>[^<>]*$/u.test(source.slice(Math.max(0,start-96),start))||
         /^(?:[^<>]{0,90})<\/su[bp]>/u.test(source.slice(end,end+96))){
        count(stats,"visionBoundary");continue;
      }
      out.push({start,end,method:"vision",confidence:h.confidence});
    }
    return out;
  }

  // A named quantity may precede an algebraic right-hand side. Keep the
  // noun translatable, but regard the whole fraction as one expression.
  // No bare URLs, arbitrary slash-separated words or table headings.
  function definitions(source,out){
    if(!/[=≈≃∝]/u.test(source))return;
    const rhs=/\b[A-Za-z][a-z]{2,26}\s*[=≈≃∝]\s*((?:[α-ωΑ-ΩA-Za-z][′″]?(?:<su[bp]>[^<>\s]{1,16}<\/su[bp]>)?|\d{1,4})\s*[/∕]\s*[α-ωΑ-ΩA-Za-z][′″]?(?:<su[bp]>[^<>\s]{1,16}<\/su[bp]>)?)(?=$|[\s,;:)\]。；，]|[.](?!\w))/gu;
    for(const m of source.matchAll(rhs)){
      const end=m.index+m[0].length;
      if(!knownFunction.test(m[0].split(/\s|[=≈≃∝]/u,1)[0]))out.push({start:end-m[1].length,end,method:"quotient"});
    }
  }
  // A pair of attached indices and an asymmetric uncertainty are single
  // facts. A provider can preserve two tokens and still swap them. Only
  // connect the actual attachment; never absorb words after the index.
  function attachments(source,out){
    if(!source.includes("</sub>")||!source.includes("</sup>"))return;
    // A left index is unambiguous when the same variable owns a pair
    // of right indices. Never take it from the preceding indexed atom.
    const pair=/(?:(?<![\p{L}\d])|(?<=\p{Script=Han}))(?:(?<!<\/su[bp]>)<sup>(?:[Α-ωA-Za-z]|[−+-]?\d{1,3})<\/sup>)?(?:[A-Za-zΑ-ω][′″]?|[A-Z][a-z]?)(?:<sub>[\p{L}\d*,.−+-]{1,20}<\/sub><sup>[\p{L}\d*°′″.,−+-]{1,16}<\/sup>|<sup>[\p{L}\d*°′″.,−+-]{1,16}<\/sup><sub>[\p{L}\d*,.−+-]{1,20}<\/sub>)/gu;
    for(const m of source.matchAll(pair))out.push({start:m.index,end:m.index+m[0].length,method:"scripts"});
    const bounds=/(?:(?<![\p{L}\d.])|(?<=\p{Script=Han}))(?<![A-Za-zΑ-ω\d_][−+–-])(?:[−+–-]\s*)?\d{1,10}(?:\.\d{1,12})?(?:<sub>[−-]\d{1,9}(?:\.\d{1,10})?<\/sub><sup>\+\d{1,9}(?:\.\d{1,10})?<\/sup>|<sup>\+\d{1,9}(?:\.\d{1,10})?<\/sup><sub>[−-]\d{1,9}(?:\.\d{1,10})?<\/sub>)(?:\s*[×⋅·]\s*10<sup>[−+-]?\d{1,3}<\/sup>)?/gu;
    for(const m of source.matchAll(bounds))out.push({start:m.index,end:m.index+m[0].length,method:"uncertainty"});
  }
  // Some typefaces place a baseline activation star between a variable
  // and the next English word. A multiplication sign has a right operand,
  // while an indexed symbol followed by a predicate ends at the star.
  function terminalStars(source,spans,stats){
    if(!/[*∗]/u.test(source))return;
    for(const span of spans){
      const t=source.slice(span.start,span.end);
      const tail=/([*∗])(\s+([a-z]{2,28}))$/u.exec(t);
      if(!tail||knownFunction.test(tail[3]))continue;
      const base=t.slice(0,tail.index).trimEnd();
      if(!/^(?:[∂Δ∇]?[A-Za-zΑ-ω][′″]?|[A-Z][A-Z]?)(?:<su[bp]>[^<>]{1,18}<\/su[bp]>){0,2}$/u.test(base))continue;
      if(!/^(?:is|or|to|of|in|as|at|by|be|on|it|if|and|are|for|can|has|was|[a-z]{4,})$/u.test(tail[3]))continue;
      const following=source.slice(span.end,span.end+16);
      if(following&&!/^(?:\s+\p{L}|[,.;:!?])/u.test(following))continue;
      span.end-=tail[2].length;
      span.origins.add("terminal-star");count(stats,"terminalStar");
    }
  }
  function ranges(source,proposals,hints,stats){
    // Start with the visual proposals. None of them depends on a grammar
    // hit. A well-attested local expression may never be clipped by one.
    const visual=visualRanges(source,hints,stats);
    const all=proposals.slice();
    definitions(source,all);
    attachments(source,all);
    for(const hint of visual){
      if(all.some(r=>r.start<hint.end&&hint.start<r.end&&
         !(hint.start<=r.start&&hint.end>=r.end)&&!(r.start<=hint.start&&r.end>=hint.end))){
        count(stats,"conflict");continue;
      }
      all.push(hint);
    }
    all.sort((a,b)=>a.start-b.start||b.end-a.end);
    const merged=[];
    for(const c of all){
      if(!(c.end>c.start)||!FulltextScience.boundary(source,c.start)||!FulltextScience.boundary(source,c.end)){
        count(stats,"boundary");continue;
      }
      const last=merged.at(-1);
      if(last&&c.start<last.end){
        last.end=Math.max(last.end,c.end);
        last.origins.add(c.method||"grammar");
        if(c.method==="vision")last.vision=Math.max(last.vision,c.confidence);
        continue;
      }
      merged.push({start:c.start,end:c.end,origins:new Set([c.method||"grammar"]),
        vision:c.method==="vision"?c.confidence:0});
    }
    terminalStars(source,merged,stats);
    return merged;
  }

  // A semantic certificate is independent of source layout. A long
  // scientific label may need typographic protection even when the model
  // should still see the text. Only one place chooses the transport action.
  function certificate(text,rules){
    if(/<su[bp]>/.test(text)||rules.indexed(text))return "index";
    if(text.includes(")")&&rules.functionRatio(text))return "function";
    if(/\d\s*∶\s*\d/u.test(text)||/=\s*\d{1,9}(?:\.\d{1,8})?\s*:\s*\d/u.test(text))return "ratio";
    if(/[SH]/.test(text)&&rules.electrical(text))return "unit";
    if(/^(?:[A-Za-zΑ-Ωα-ωµ]\s*[<>]\s*[−+-]?\d|[−+-]?\d+(?:\.\d+)?\s*[<>≤≥])/u.test(text)||
       /[≪≫]|[A-Z]{2,7}\s*[<>≤≥]\s*[−-]?\d/u.test(text))return "bound";
    if(/[+−·⋅∗<>]/u.test(text)&&rules.compact(text))return "expression";
    if(/[/∕]\s*Å(?:$|\s)|^⟨[0-9]{3,4}⟩$/u.test(text))return "lattice";
    if(/^[A-Z]{2,6}-\d{1,5}\([A-Z][a-z]?\)/.test(text))return "material";
    if(/^(?:(?:Si|[BCHMNOSP])(?:−(?:Si|[BCHMNOSP])){1,5}|[1-7][pdf][1357]\/2)$/u.test(text))return "bond";
    if(/^[−-]\s*\d/u.test(text))return "negative";
    if(/[\p{Script=Greek}µΦφØ=≈≃≠≤≥±×∥→⇌↔∕√•∙\u0303-\u0308]|(?:^|[^A-Za-z])(?:abs|log|lg|ln|exp|lim|max|min|sin|cos|tan|sinh|cosh|tanh)\s*[\[(]|\d\s*\/\s*[A-Za-z]/u.test(text))return "notation";
    return "";
  }
  function components(source,spans){
    const parts=[];
    let offset=0;
    for(const {start,end} of spans){
      if(start>offset)parts.push({text:source.slice(offset,start)});
      parts.push({text:source.slice(start,end),math:true});
      offset=end;
    }
    if(offset<source.length)parts.push({text:source.slice(offset)});
    return parts;
  }
  function partition(source,spans,rules,stats){
    const display=components(source,spans);
    const pieces=rules.refine(display.map(p=>({...p})),source);
    // Every boundary refinement must be lossless. Do not propagate offsets
    // through any accidental whitespace edit made by an input adapter.
    const intact=pieces.map(p=>p.text).join("")===source;
    if(!intact)count(stats,"partitionMismatch");
    const decisions=[];
    let at=0,k=0;
    for(const part of intact?pieces:display){
      const text=part.text;
      const start=at,end=at+=text.length;
      if(start===end)continue;
      if(!part.math){decisions.push({text,start,end,action:"prose"});continue;}
      while(k<spans.length&&spans[k].end<=start)k++;
      const origins=new Set();
      let vision=0;
      for(let j=k;j<spans.length&&spans[j].start<end;j++){
        for(const method of spans[j].origins)origins.add(method);
        if(start<=spans[j].start&&end>=spans[j].end)vision=Math.max(vision,spans[j].vision);
      }
      if(part.literal)origins.add("relation");
      if(part.assignment)origins.add("assignment");
      const evidence=Array.from(origins);
      const identified=part.literal?"literal":certificate(text,rules);
      // Confidence in verbatim transport, not a probability of correct
      // translation. A lexical label alone cannot hide ordinary prose.
      let score=identified?.length ? .88:.44;
      let reason=identified||"typography";
      if(origins.has("terminal-star")){score=Math.max(score,.91);reason="terminal-star";}
      if(origins.has("quotient")){score=Math.max(score,.89);reason="quotient";}
      if(vision){
        score=1-(1-score)*(1-.84*vision);
        if(!identified)reason="aligned-vision";
      }
      if(origins.size>1)score+=Math.min(.06,(origins.size-1)*.025);
      // A local conflict only affects that span. Keep the observed source
      // spelling when the tree cannot resolve an index or a delimiter.
      const root=FulltextMathDocument.span(text,{source:vision?"vision":"inline",start,
        confidence:Math.min(.998,score)});
      if(root.unresolved){
        count(stats,"unresolved");
        if(!identified)score-=.16;
      }
      const confidence=Math.min(.998,Math.max(0,score));
      const action=confidence>=.72?"protect":"format";
      if(vision)count(stats,"alignedVision");
      count(stats,action);
      if(stats){
        const reasons=stats.reasons??={};
        count(reasons,reason);
      }
      decisions.push({start,end,text,action,math:true,confidence,reason,evidence,root,
        ...(part.assignment?{assignment:part.assignment}:{})});
    }
    return {source,display,decisions};
  }
  function analyze(source,rules,opts={}){
    const {hints,stats,layoutOnly=false}=opts;
    const proposals=rules.propose(source);
    const intervals=ranges(source,proposals,hints,stats);
    return layoutOnly?{display:components(source,intervals)}:partition(source,intervals,rules,stats);
  }
  return Object.freeze({analyze,isFunction:s=>knownFunction.test(s),restoreWordBoundaries,restoreDegrees,_test:{ranges,visualRanges,indexText,definitions}});
})();
