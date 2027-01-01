"use strict";

// Produce one small, fixed-style layout tree for both the measurement DOM
// and the print document. Inputs are already tokenized into plain text and
// sub/sup runs. There is no content-derived HTML, JS or CSS here.
var FulltextInlineMath=(()=>{
  const span=(style,items)=>({style,items});
  const face=(piece,css)=>({...piece,tag:piece.tag || "span",style:(piece.style?piece.style+";":"")+css});
  // Gecko inherits the paragraph's first-line indent on the radical,
  // its radicand and each grid cell. Reset it at both inline roots so
  // the paragraph keeps its indent but no nested component repeats it.
  const stackStyle="display:inline-grid;text-indent:0;grid-template-columns:max-content;grid-template-rows:0;line-height:1;white-space:nowrap;align-items:start;padding-left:";
  const slotStyle="grid-area:1/1;line-height:1";
  const rootStyle="display:inline-block;text-indent:0;white-space:nowrap;line-height:0";
  const mathFace="font-family:'SFB STIX','STIX Two Text','STIX Two Math','STIXGeneral','Times New Roman',serif";
  const signStyle="font:1.18em 'SFB STIX','Cambria Math','STIX Two Math','STIXGeneral','Apple Symbols',serif;vertical-align:-.08em;line-height:0";
  const barStyle="display:inline-block;line-height:1;padding:.109em .04em 0;margin-left:-.087em;border-top:.049em solid currentColor";
  const copy=(p,text)=>({...p,text});
  const isCJK=p=>!!(p?.style && (p.style.includes("--sfb-cjk") || p.style.includes("--sfb-strong")));
  function splitScriptRuns(piece,extraStyle=""){
    const text=piece.text||"";
    if(!text || isCJK(piece))return [piece];
    const parts=text.split(/([A-Za-z]+\p{M}*|[α-ω]+\p{M}*|[Α-Ω]+\p{M}*)/gu).filter(Boolean);
    return parts.map((seg,idx)=>{
      const isTempScale=(seg==="C"||seg==="F") && idx>0 && /°\s*$/.test(parts[idx-1]);
      const italic=!isTempScale && /^(?:[A-Za-z]+|[α-ω]+)\p{M}*$/u.test(seg);
      const css=mathFace+";font-style:"+(italic?"italic":"normal")+(extraStyle?";"+extraStyle:"");
      return face(copy(piece,seg),css);
    });
  }
  const scalar=/(?<![A-Za-zΑ-ω\d_./+−-])[+−-]?\d{1,10}(?:\.\d{1,12})?$/u;
  // Stack both bounds only when the printed signs establish their roles.
  // Lowercase scalar variables can also carry a species or running index
  // and a named physical state. Charges and citations provide no such cue.
  function paired(before,sub,sup) {
    if(/^[−-]\d{1,9}(?:\.\d{1,10})?$/.test(sub) && /^\+\d{1,9}(?:\.\d{1,10})?$/.test(sup) &&
       scalar.test(before))return "uncertainty";
    // A degree sign denotes a standard state only for Gibbs energy
    // indexed by a complete compound, never a temperature or a charge.
    if(sup==="°" && /(?<![A-Za-zΑ-ω\d_])G$/u.test(before) && /^(?:[A-Z][a-z]?\d{0,2}){2,6}$/.test(sub)){
      const atoms=sub.match(/[A-Z][a-z]?/g);
      if(new Set(atoms).size>1 && atoms.every(s=>globalThis.FulltextText?.isElementSymbol?.(s)))return "standard";
    }
    if(/(?<![A-Za-zΑ-ω\d_])[a-zα-ω]$/u.test(before) &&
       /^(?:[a-z]|[A-Z][a-z]?)$/.test(sub) &&
       /^(?:bulk|surf(?:ace)?|eq(?:ui(?:l)?)?|crit(?:ical)?)$/.test(sup))return "condition";
    // Interaction parameters may index a component below a Greek
    // variable and a complete list of species above the same stem.
    if(/(?<![A-Za-zΑ-ω\d_])[Α-Ω]$/u.test(before) && /^[A-Z]$/.test(sub) &&
       /^[A-Z][a-z]?(?:,[A-Z][a-z]?){0,3}$/.test(sup) &&
       sup.split(",").every(s=>globalThis.FulltextText?.isElementSymbol?.(s)))return "condition";
  }
  function kind(before,sub,sup,root){
    const pair=paired(before,sub,sup);
    if(pair)return pair;
    const base=before.at(-1);
    if(!base || !/^[a-zA-Zα-ωΑ-Ω]$/u.test(base))return;
    if(/^[’'′″]{1,3}$/u.test(sup) && /^[a-zA-Z0-9]{1,4}$/.test(sub))return "prime";
    // Thermodynamic standard states and simultaneous loss components.
    if(/^[A-Z]$/.test(base) && /^(?:0|°)$/.test(sup) &&
       /^(?:[A-Z][a-z]?\d{0,2}){1,6}\((?:s|g|aq|l)\)$/.test(sub))return "state";
    if(/^[A-Za-z]{1,2}$/.test(sub) && /^(?:inter|intra|an|cl|ex|hys|tot|max|min|eff)$/.test(sup))return "component";
    // A partition coefficient has an elemental index *and* a ratio of
    // phases. Thermodynamic temperature bounds use the same vertical
    // slots. Numeric references and ordinary powers are not phase ratios.
    if(base==="K" && /^[A-Z][a-z]?$/.test(sub) &&
       /^(?:[α-ωΑ-Ωij]′{0,2})\/(?:[α-ωΑ-Ωij]′{0,2})$/u.test(sup))return "phase";
    if(/^[HGSU]$/.test(base) && /^T[₀-₉]$/u.test(sub) && /^T[₀-₉]$/u.test(sup))return "limits";
    // A reference following a chemical formula must stay to its right.
    // Charges and stoichiometric indices also stay in source order.
    if(/^(?:[a-z]|\d{1,3})$/.test(sub) && /^[23]$/.test(sup) &&
       (root || /[α-ωΑ-Ω]/u.test(base) || !/[A-Za-z0-9]/.test(before.at(-2)||"") && !/[HCNOSFPKI]/.test(base)))return "power";
  }
  // Some fonts encode an ordinary prime next to the base, others
  // emit a separate superscript after the index. Keep source order for
  // selection and link offsets. The grid aligns the two slots visually.
  function primeRuns(pieces){
    if(!pieces.some(p=>p.tag==="sub"))return pieces;
    const out=[];
    for(const [i,piece] of pieces.entries()){
      const t=piece.text;
      if(piece.tag==="sub" || piece.tag==="sup" || !/[′″]/u.test(t)){
        out.push(piece);continue;
      }
      const head=pieces[i-1]?.tag==="sub" && t.match(/^[′″]{1,2}(?![′″])/u);
      const tail=pieces[i+1]?.tag==="sub" && t.match(/(?<=[A-Za-zα-ωΑ-Ω])[′″]{1,2}$/u);
      if(!head && !tail){out.push(piece);continue;}
      const prime=text=>({...copy(piece,text),plainPrime:true});
      if(head)out.push(prime(head[0]));
      const rest=t.slice(head?head[0].length:0,tail?tail.index:t.length);
      if(rest)out.push(copy(piece,rest));
      if(tail)out.push(prime(tail[0]));
    }
    return out;
  }
  function scripts(pieces,root=false){
    const row=primeRuns(pieces),out=[];
    const plan=globalThis.FulltextMathDocument?.runs(row,{stack:kind,reversed:paired,root});
    let pair=0;
    for(let i=0;i<row.length;i++){
      const p=row[i];
      let topFirst,first,j,type;
      if(plan) {
        if(plan.pairs[pair]?.i!==i){out.push(p);continue;}
        ({topFirst,first,j,type}=plan.pairs[pair++]);
      }else{
        topFirst=row[i+1]?.tag==="sub" && !!(p.plainPrime || p.tag==="sup" &&
          (/^[′″’']{1,3}$/u.test(p.text) || i && paired(row[i-1].text,row[i+1].text,p.text)));
        if(!i || !topFirst && p.tag!=="sub" || ["sub","sup"].includes(row[i-1].tag)){
          out.push(p);continue;
        }
        first=i+Number(topFirst);
        j=first;
        while(row[j]?.tag==="sub")j++;
      }
      const upper=topFirst?p:row[j];
      if(!upper?.plainPrime && upper?.tag!=="sup"){out.push(p);continue;}
      const sub=row.slice(first,j),before=row[i-1].text;
      type??=kind(before,sub.map(p=>p.text).join(""),upper.text,root);
      if(type==="standard" && /^\s*[CFK℃℉]/u.test(row[topFirst?j:j+1]?.text||""))type=null;
      if(!type){out.push(p);continue;}
      const prior=out.pop();
      // Inside a narrow opening parenthesis the italic Greek stem can
      // extend past its left bearing. Keep the opener in the same atom.
      const open=/\([α-ωΑ-Ω]$/u.test(before);
      const token=type==="uncertainty" ? before.match(scalar)[0] : before.at(-1);
      const prefix=before.slice(0,open?-2:-token.length);
      if(prefix)out.push(copy(prior,prefix));
      const base=type==="uncertainty" ? copy(prior,token) :
        face(copy(prior,token),mathFace+";font-style:"+(/^[Α-Ω]$/u.test(token)?"normal":"italic")+(open?";margin-left:.05em":""));
      const lower=sub.flatMap(q=>splitScriptRuns(face(q,q.style.includes("55%")?"vertical-align:-.69em":
        type==="condition"?"vertical-align:-.45em":"vertical-align:-.35em")));
      const top=type==="prime" ?
        [face({...upper,text:upper.text.replace(/['’]/g,"′"),tag:"sup"},mathFace+";font-style:normal;font-size:96%;line-height:0;vertical-align:.055em")] :
        splitScriptRuns(face(upper,type==="standard" ? "vertical-align:.32em" :
          type==="phase" ? "vertical-align:.55em" :
          type==="condition" ? "vertical-align:.68em":"vertical-align:.5em"));
      const slots=[span(slotStyle,lower),span(slotStyle,top)];
      // The slanted K and descending phase letters need room on both axes.
      const grid=stackStyle+(type==="phase"?".075em":type==="condition"?".035em;padding-right:.035em":".025em");
      const stack=span(grid,topFirst?slots.reverse():slots);
      out.push(span("white-space:nowrap",open?[copy(prior,"("),base,stack]:[base,stack]));
      i=topFirst?j-1:j;
    }
    return out;
  }
  function inside(t,pos){
    if(t[pos]!=="("){
      // A tilde belongs to its variable. A following argument or a
      // denominator outside this atom is not under the radical.
      const m=/^[α-ωΑ-Ωa-zA-Z]\u0303/u.exec(t.slice(pos));
      if(m)return {start:pos,end:pos+m[0].length,after:pos+m[0].length};
      return;
    }
    let depth=1;
    for(let k=pos+1;k<t.length && k<pos+60;k++){
      if(t[k]==="(" && ++depth>3)return;
      if(t[k]===")" && !--depth){
        const body=t.slice(pos+1,k);
        if(/^[0-9a-zA-Zα-ωΑ-Ω′″+\-−·×/().|\s\u0303]+$/u.test(body) &&
           !((body.match(/\|/g)||[]).length%2) &&
           /[a-zA-Zα-ωΑ-Ω0-9]/u.test(body) && !/[a-z]{5}/.test(body))
          return {start:pos+1,end:k,after:k+1};
        return;
      }
    }
  }
  function notation(row){
    if(!row.some(r=>r.text.includes("√")))return row.some(r=>r.tag==="sup" || /[′″]/u.test(r.text))?scripts(row):row;
    const t=row.map(r=>r.text).join("");
    if(t.length>1600)return scripts(row);
    const slice=(start,end)=>{
      const out=[];let k=0;
      for(const r of row){
        if(k>=end)break;
        if(k+r.text.length>start)out.push(copy(r,r.text.slice(Math.max(0,start-k),end-k)));
        k+=r.text.length;
      }
      return out;
    };
    const out=[];
    let k=0;
    for(const m of t.matchAll(/√/gu)){
      const b=inside(t,m.index+1);
      if(!b || m.index<k)continue;
      const sign=slice(m.index,m.index+1)[0],body=slice(b.start,b.end);
      if(["sub","sup"].includes(sign.tag) || body.length>38)continue;
      out.push(...scripts(slice(k,m.index)));
      const parts=[face(sign,signStyle)];
      // The reading layer uses a pair of parentheses to delimit the
      // extent of a printed bar. Restore that bar without moving the
      // offsets of links later in this very same sentence.
      if(b.start>m.index+1)parts.push({skip:1});
      const styled=body.flatMap(q=>q.tag==="sub" || q.tag==="sup"?[q]:
        q.text.split(/([a-zA-Zα-ωΑ-Ω]\u0303?)/u).filter(Boolean).map(text=>
          /^[a-zA-Zα-ωΑ-Ω]/u.test(text)?face(copy(q,text),mathFace+";font-style:"+(/^[Α-Ω]/u.test(text)?"normal":"italic")):face(copy(q,text),mathFace+";font-style:normal")));
      // The italic f descender leans back over the index. Its hook extends
      // into a closing parenthesis on the other side of the advance.
      for(const [i,p] of styled.entries()){
        if(p.tag!=="span" || p.text!=="f")continue;
        if(styled[i-1]?.tag==="sub")styled[i]=face(p,"margin-left:.19em");
        if(styled[i+1]?.text.startsWith(")"))styled[i]=face(styled[i],"margin-right:.18em");
      }
      parts.push(span(barStyle,scripts(styled,true)));
      if(b.after>b.end)parts.push({skip:1});
      out.push(span(rootStyle,parts));
      k=b.after;
    }
    return out.concat(scripts(slice(k,t.length)));
  }
  // In several fonts U+0305 on a digit straddles the next digit. That
  // changes a Miller index. Place the zero-width mark over the center of
  // the *printed* digit, without changing the chosen face, advance, copy
  // order or link offsets. A rho has its own lowercase accent positioning.
  const digitGrid="display:inline-grid;grid-template-columns:max-content;grid-template-rows:0;text-indent:0;white-space:nowrap;line-height:1";
  // The shorter combining macron sits lower than an overline in Times.
  // Keep its own code point, and raise it only on a confirmed index.
  const overline=mark=>"grid-area:1/1;justify-self:center;align-self:start;margin-top:"+
    (mark==="\u0304"?"-.17em":"-.08em")+";font-family:'SFB STIX','STIXGeneral','Times New Roman','Times','Liberation Serif',serif;font-weight:400;font-style:normal";
  // U+2215 in proportional fonts can protrude into both adjacent
  // digits. Retain the actual slash for selection and link indexing.
  function divisionGap(p){
    if(!p.text || p.tag==="sub" || p.tag==="sup" || !/\d∕\d/u.test(p.text))return [p];
    const s=p.text,out=[];
    let start=0;
    if(typeof FulltextText==="undefined" || !FulltextText.numericFractions)return [p];
    for(const {slash:pos} of FulltextText.numericFractions(s)){
      out.push(copy(p,s.slice(start,pos)),face(copy(p,"∕"),"margin:0 .09em"));
      start=pos+1;
    }
    return out.length ? out.concat(copy(p,s.slice(start))) : [p];
  }
  const mathFuncSet=new Set(["arcsin","arccos","arctan","sinh","cosh","tanh","sin","cos","tan","cot","sec","csc","ln","log","lg","exp","erf","erfc","lim","max","min","det","abs","sup","inf","arg","dim","ker","tr"]);
  const unitSet=new Set(["wt","vol","at","mol","m","nm","μm","µm","mm","cm","km","s","ms","ns","ps","min","h","d","K","C","F","Pa","kPa","MPa","GPa","bar","mbar","atm","J","kJ","mJ","eV","keV","MeV","GeV","g","kg","mg","L","mL","μL","µL","ppm","ppb","deg","rad","atom","atoms","Hz","kHz","MHz","GHz","Oe","kOe","emu","dB","au"]);
  const chemMulti=/^(?:Fe|Mn|Al|Si|Cr|Ti|Ni|Co|Cu|Zn|Mg|Ca|Na|Cl|Ar|He|Ag|In|Pb|Sn|Nb|Mo|Ta|W|V|O|N|C|H|S|P|B|K|F){2,}$/;
  const isChemElement=s=>!!globalThis.FulltextText?.isElementSymbol?.(s);
  const proseVarUpper=/^[TZWVRJIKDMNGL]$/;
  const latinAbbr=/^(?:e\.g|i\.e|et\s+al|vs|etc|cf|Fig|Figs|Eq|Eqs|Ref|Refs|Sec|Table)$/i;

  function isMathScriptPair(baseText,firstTag,firstText,fullRowText){
    if(!baseText || !firstText)return false;
    const m=/([A-Za-zΑ-Ωα-ω])$/u.exec(baseText);
    if(!m)return false;
    const ch=m[1];
    // Reject prose citations or multi-letter words (except leading Δ/∂/∇ or single variable after space/punct).
    const beforeRun=/([A-Za-zΑ-Ωα-ω0-9]+)$/u.exec(baseText)?.[1]||ch;
    // Pillar 4a: XPS / atomic orbital subshells with spin-orbit subscripts (e.g., 2p3/2, 4f7/2, 3d5/2).
    if(firstTag==="sub" && /^[13579]\s*[/∕]\s*2$/.test(firstText) && /(?:^|[^A-Za-z])[1-7][spdf]$/.test(baseText))return false;
    // Pillar 4b: Chemical ions (e.g., H+, Fe2+, Cr3+, Ni2+, Cu2+, O2−).
    if(firstTag==="sup" && /^(?:\d*[+−-]|\d*[⊕⊖]|[+−-]\d+)$/.test(firstText)){
      const elemMatch=/([A-Z][a-z]?)$/.exec(beforeRun);
      if(elemMatch && isChemElement(elemMatch[1])){
        if(elemMatch[1].length===2)return false;
        if(!/[=≈≃≠≤≥∑∫∏√]/.test(fullRowText || "") || /(?:离子|原子|物种|溶液|酸|碱|盐|还原|氧化|ion|ions|species)/i.test(fullRowText || ""))return false;
      }
    }
    if(beforeRun.length>=2){
      // Allow ΔG, ∂c, or a 2-letter chemical base like MnO only when non-stoichiometric script follows.
      if(!/^[Δ∇∂][A-Za-zα-ωΑ-Ω]$/u.test(beforeRun)){
        if(/^[A-Z][a-z]?\d*$/u.test(beforeRun) && firstTag==="sub" && /^\d+(?:\.\d+)?$/.test(firstText))return false;
        if(beforeRun.length>=3 && !/^[A-Za-z]/.test(beforeRun))return false;
        if(/^[A-Za-z]{2,}$/.test(beforeRun))return false;
      }
    }
    // Scientific notation 10⁻² or compound units like mol∙m⁻³ / J·mol⁻¹ / m²
    if(firstTag==="sup" && /^[+−-]?\d+(?:[.,]\d+)?$/.test(firstText)){
      if(/(?:^|[^A-Za-z])10$/.test(baseText))return false;
      if(/(?:mol|m|s|K|J|g|kg|mg|nm|μm|µm|mm|cm|Pa|bar|ppm|h|min|L|mL)(?:[∙·⋅\u2027/.\s*]|$)/u.test(baseText.slice(-12)))return false;
      if(/\b(?:wt|vol|at)\.?$/i.test(baseText))return false;
      // Plain numeric superscript on an uppercase element/letter in prose can be a footnote reference if preceded by a word.
      if(/^[A-Za-z]{2,}$/.test(beforeRun))return false;
      if(/^[A-Z]$/.test(ch) && /^[1-9]\d{0,3}$/.test(firstText) && !/[=≈≤≥<>+−×·/]/.test(fullRowText))return false;
      if(/^[A-Z]$/.test(ch) && firstText==="0" && !/[GΔK]/.test(ch))return false;
    }
    // Stoichiometric chemical formula subscripts (H2, O2, N2, CO2, Mn3O4, etc.)
    if(firstTag==="sub" && /^\d+(?:\.\d+)?$/.test(firstText)){
      if(isChemElement(ch) && Number(firstText)>=2)return false;
      if(/^[ΔΩ]$/u.test(ch) && Number(firstText)===1)return true;
    }
    // Unit suffix like °C
    if(firstTag==="sup" && firstText==="°" && /[0-9]$/.test(baseText))return false;
    return true;
  }

  function coalesce(list){
    const out=[];
    for(const item of list){
      const prev=out.at(-1);
      if(prev && prev.tag===item.tag && prev.style===item.style && !prev.items && !item.items && !prev.skip && !item.skip){
        prev.text+=item.text;
      }else out.push(item);
    }
    return out;
  }
  function styleEquationText(piece,text,inEqContext,hasHan,leftCtx,rightCtx){
    if(/(?:https?:\/\/|www\.)/i.test(text))return [piece];
    const out=[];
    // Split preserving every single code unit for strict zero-offset invariance.
    const tokens=text.split(/([A-Za-z]+\p{M}*|[α-ωΑ-Ω]+\p{M}*|[0-9]+\p{M}*(?:\.[0-9]+)?|[=≈≃≠≤≥<>+−×·⋅∙\u2027∗±∓/∕()[\]{}|′″‴°*])/gu).filter(Boolean);
    const prevNonSpace=idx=>{
      for(let k=idx-1;k>=0;k--)if(tokens[k].trim())return tokens[k];
      return leftCtx.trimEnd();
    };
    const nextNonSpace=idx=>{
      for(let k=idx+1;k<tokens.length;k++)if(tokens[k].trim())return tokens[k];
      return rightCtx.trimStart();
    };
    for(let i=0;i<tokens.length;i++){
      const tok=tokens[i];
      const prevTok=i>0?tokens[i-1]:leftCtx;
      const nextTok=i+1<tokens.length?tokens[i+1]:rightCtx;
      const prevNS=prevNonSpace(i);
      const nextNS=nextNonSpace(i);
      if(/^[=≈≃≠≤≥<>+−×·⋅∙\u2027∗±∓/∕()[\]{}|′″‴°*]$/.test(tok)){
        if(inEqContext && /[=≈≃≠≤≥<>+−×·⋅∙\u2027∗±∓/∕′″‴°]/.test(tok)){
          out.push(face(copy(piece,tok),mathFace+";font-style:normal"));
        }else{
          out.push(copy(piece,tok));
        }
        continue;
      }
      if(/^[0-9]/.test(tok)){
        const isCiteNum=/^\[$/.test(prevNS||"") && /^\]$/.test(nextNS||"");
        out.push(inEqContext && !isCiteNum?face(copy(piece,tok),mathFace+";font-style:normal"):copy(piece,tok));
        continue;
      }
      if(/^[Α-Ω]+$/u.test(tok)){
        out.push(face(copy(piece,tok),mathFace+";font-style:normal"));
        continue;
      }
      if(/^[α-ω]+$/u.test(tok)){
        const isMicro=/^[μµ]$/.test(tok) && /^(?:m|s|g|L|M|Pa|mol|V|A|W|K|Ω)\b/.test(nextTok||"");
        const isDiameter=/^[φϕ]$/.test(tok) && /^\s*\d/.test(nextTok||"") && !/[=≈≃≠≤≥<>+−-]\s*$/.test(prevTok||"");
        out.push(isMicro || isDiameter ? copy(piece,tok) : face(copy(piece,tok),mathFace+";font-style:italic"));
        continue;
      }
      if(/^[α-ω]+\p{M}+$/u.test(tok)){
        out.push(face(copy(piece,tok),mathFace+";font-style:italic"));
        continue;
      }
      if(/^[A-Za-z]+$/.test(tok)){
        if(mathFuncSet.has(tok) && inEqContext){
          out.push(face(copy(piece,tok),mathFace+";font-style:normal"));
          continue;
        }
        // Check unit immediately after number/degree/dot/slash or after "单位为"
        const afterNumOrUnit=/[0-9°∙·⋅\u2027/]$/.test(prevNS||"") || /单位为$/.test(prevNS||"");
        if(unitSet.has(tok) && (afterNumOrUnit || /^%/.test(nextNS||""))){
          out.push(inEqContext?face(copy(piece,tok),mathFace+";font-style:normal"):copy(piece,tok));
          continue;
        }
        if(latinAbbr.test(tok) || (tok.length>=2 && /^[A-Z][a-z]+$/.test(tok) && !chemMulti.test(tok) && !/^(?:RT|dt|dr|dV|dx|dy|dz)$/.test(tok))){
          out.push(copy(piece,tok));
          continue;
        }
        if(tok.length===2 && /^(?:RT|dt|dr|dV|dx|dy|dz)$/.test(tok) && inEqContext){
          out.push(face(copy(piece,tok),mathFace+";font-style:italic"));
          continue;
        }
        if(tok.length===1){
          const isLower=/^[a-z]$/.test(tok);
          const isUpperVar=proseVarUpper.test(tok);
          const inMarker=/[(\[（]$/.test(prevNS||"") && /^[)\]）]/.test(nextNS||"");
          const isListLead=/^[.)、]/.test(nextNS||"") && !inEqContext;
          const afterTok=tokens.slice(i+1,i+4).join("");
          const isCodeHyphen=/^[-–—−]\s*\d/.test(afterTok);
          const isUnitPhrase=unitSet.has(tok) && /以\s*$/u.test(prevTok||"") && /^\s*为?单位/u.test(nextTok||"");
          const afterNum=unitSet.has(tok) && /[0-9°∙·⋅\u2027/]$/.test(prevNS||"");
          const beforeFull=leftCtx+tokens.slice(0,i).join("");
          const afterFull=tokens.slice(i+1).join("")+rightCtx;
          const beforeDigit=beforeFull.replace(/\d+$/,"");
          const isPanelLabel=/(?:图|圖|表|式|Fig(?:ure)?s?\.?|Tables?|Schemes?)\s*$/iu.test(beforeDigit) ||
            /(?:图|圖|表|式|Fig(?:ure)?s?\.?|Tables?|Schemes?)\s*S?\d+(?:\s*[a-zA-Z]\s*(?:[,，、–—−~-]|和|与|及|\band\b|\bor\b))*\s*$/iu.test(beforeFull) ||
            (/^[a-h]$/.test(tok) && (
              /[（(][a-h](?:\s*[,，、–—−~-]\s*[a-h])+[)）]/i.test(beforeFull.slice(-12)+tok+afterFull.slice(0,12)) &&
                !/^[（(]\s*[xy]\s*[,，]\s*[yz]\s*[)）]$/i.test(beforeFull.slice(-4)+tok+afterFull.slice(0,4)) ||
              /(?:图像|照片|谱图|曲线|形貌|面板|衍射图|images?|micrographs?|spectra|patterns?|panels?|plots?)\s*[（(][a-h,，、–—−~\s-]*$/i.test(beforeFull.slice(-24))
            ));
          // Pillar 4a: Atomic/XPS orbital subshells (1s, 2p, 3d, 4f, Fe2p, Cr2p, Fe 2p, O 1s, Cu 2p3/2).
          const isOrbitalSubshell=/^[spdf]$/.test(tok) && /^[1-7]$/.test((prevTok||"").trim()) && (
            !inEqContext ||
            /(?:^|[^A-Za-z])(?:Fe|Cr|Si|Mn|Al|Ni|Co|Ti|Cu|Zn|Mg|Ca|Na|Cl|Ag|Au|Pt|Pd|Sn|Pb|Mo|W|V|B|C|N|O|F|P|S|K)\s*[1-7]$/.test(beforeFull.slice(-10)) ||
            /(?:谱|峰|轨道|能级|电子|结合能|分裂|卫星|拟合|区域|态|spectr|peak|orbital|level|binding|XPS|core|line|spin|doublet|multiplet)/i.test(beforeFull.slice(-30)+afterFull.slice(0,30))
          );
          const isDigitCoeff=isLower && /^[0-9]/.test(prevTok||"") && !unitSet.has(tok) && !isPanelLabel && !isOrbitalSubshell && (inEqContext || !/^\s*[）)]/.test(nextTok||""));
          if(inEqContext && !inMarker && !isListLead && !isCodeHyphen && !isUnitPhrase && !afterNum && !isPanelLabel && !isOrbitalSubshell && !(tok==="O" && /^(?:原子|分子|元素|的|和|或)/.test(nextNS||""))){
            const isElementName=/^(?:[A-Z]|O)$/.test(tok) && (/^[=≈]$/.test(prevNS||"") && /[i]\s*=\s*/.test(leftCtx||"") || /^[（(]/.test(prevNS||"") && isChemElement(tok));
            if(!isElementName && (isDigitCoeff || tok==="i" || tok==="r" || tok==="t" || tok==="T" || tok==="x" || tok==="e" || tok==="g" || tok==="Z" || tok==="W" || tok==="R" || tok==="K" || tok==="G" || tok==="N" || tok==="V" || tok==="M" || tok==="D" || tok==="J" || tok==="I" || isLower)){
              out.push(face(copy(piece,tok),mathFace+";font-style:italic"));
              continue;
            }
            if(!isElementName && isUpperVar){
              out.push(face(copy(piece,tok),mathFace+";font-style:italic"));
              continue;
            }
          }else if(hasHan && !inMarker && !isListLead && !isCodeHyphen && !isUnitPhrase && !afterNum && !isPanelLabel && !isOrbitalSubshell && (isLower || isUpperVar)){
            const notAbbr=!/^\./.test(nextTok||"") && !/[a-zA-Zα-ωΑ-Ω]$/u.test(prevTok||"") && !/^[a-zA-Zα-ωΑ-Ω0-9]/u.test(nextTok||"");
            const notUnit=!unitSet.has(tok) || !/[0-9°∙·⋅\u2027/]$/.test(prevNS||"");
            const notXRay=!(tok==="X" && /^(?:射线|射線|-?ray)/i.test(nextNS||""));
            const notAfterNum=/\d\s*$/.test(prevTok||"") && !isDigitCoeff;
            if(notAbbr && notUnit && notXRay && !notAfterNum){
              if(isLower || /[\p{Script=Han}\s,，、；：（(=≈≤≥<>]/u.test((prevTok||"").slice(-1))){
                out.push(face(copy(piece,tok),mathFace+";font-style:italic"));
                continue;
              }
            }
          }
        }
        // Multi-letter chemical formula (MnO, FeO, Fe, Mn, etc.) stays upright.
        out.push(copy(piece,tok));
        continue;
      }
      out.push(copy(piece,tok));
    }
    return coalesce(out);
  }

  function hasNonUnitMathVar(pieces,rowText){
    for(let i=0;i<pieces.length;i++){
      const p=pieces[i];
      if(!p || p.tag==="sub" || p.tag==="sup" || !p.text)continue;
      const next=pieces[i+1];
      if(next && (next.tag==="sub" || next.tag==="sup") && isMathScriptPair(p.text,next.tag,next.text,rowText))return true;
    }
    const baseText=pieces.filter(p=>p && p.tag!=="sub" && p.tag!=="sup" && p.text)
      .map(p=>p.text).join("").replace(/°\s*[CF]\b/g," ");
    const matches=Array.from(baseText.matchAll(/[A-Za-zα-ωΑ-Ω]+\p{M}*/gu));
    for(const m of matches){
      const tok=m[0];
      const after=baseText.slice(m.index+tok.length);
      if(unitSet.has(tok))continue;
      if(/^[μµ](?:m|s|g|L|M|Pa|mol|V|A|W|K|Ω)$/.test(tok))continue;
      if(/^[φϕ]$/.test(tok) && /^\s*\d/.test(after))continue;
      if(latinAbbr.test(tok) || chemMulti.test(tok))continue;
      if(tok.length===2 && isChemElement(tok))continue;
      if(tok.length>=2 && /^[A-Z][a-z]+$/.test(tok) && !/^(?:RT|dt|dr|dV|dx|dy|dz)$/.test(tok))continue;
      return true;
    }
    return false;
  }

  function stylePieces(pieces,opts={}){
    if(!pieces?.length)return pieces;
    const hasHan=!!opts.hasHan;
    const rowText=pieces.map(p=>p.text||"").join("");
    const hasMathLetter=/[A-Za-zα-ωΑ-Ω]/u.test(rowText);
    const hasStrongEqOp=/[=≈≃≠≤≥<>±∓]/.test(rowText) ||
      /\b(?:sin|cos|tan|cot|ln|log|lg|exp|erf|erfc)\s*[(\sα-ωa-z]/u.test(rowText) ||
      /[Δ∂∇]/u.test(rowText);
    const hasArithEq=/[+−×·⋅∙\u2027∗/∕]/.test(rowText) && hasNonUnitMathVar(pieces,rowText);
    const inEqContext=!!(opts.math && hasMathLetter && (hasStrongEqOp || hasArithEq) &&
      !/^\d+∕\d+因子\[\d+\]/.test(rowText.replace(/\s/g,"")));
    const out=[];
    let i=0;
    while(i<pieces.length){
      const p=pieces[i];
      // Already structured (inline-grid dual scripts, radicals, overbars) or skip markers.
      if(p.skip || p.items || isCJK(p) || p.style?.includes("SFB STIX")){
        out.push(p);i++;continue;
      }
      // Look ahead for base + attached sub/sup scripts.
      let j=i+1;
      const scriptsRun=[];
      while(j<pieces.length && (pieces[j].tag==="sub" || pieces[j].tag==="sup") && !pieces[j].style?.includes("SFB STIX")){
        scriptsRun.push(pieces[j]);j++;
      }
      if(scriptsRun.length && p.tag!=="sub" && p.tag!=="sup" && p.text &&
         isMathScriptPair(p.text,scriptsRun[0].tag,scriptsRun[0].text,rowText)){
        const m=/([A-Za-zΑ-Ωα-ω])$/u.exec(p.text);
        const lead=p.text.slice(0,m.index);
        const baseCh=m[1];
        if(lead){
          out.push(...styleEquationText(p,lead,inEqContext,hasHan,pieces[i-1]?.text||"",baseCh));
        }
        out.push(face(copy(p,baseCh),mathFace+";font-style:"+(/^[Α-Ω]$/u.test(baseCh)?"normal":"italic")));
        for(const sc of scriptsRun)out.push(...splitScriptRuns(sc));
        i=j;
        continue;
      }
      const isChemOrUnitScript=scriptsRun.length && p.tag!=="sub" && p.tag!=="sup" && p.text &&
         !isMathScriptPair(p.text,scriptsRun[0].tag,scriptsRun[0].text,rowText);
      if(isChemOrUnitScript){
        out.push(p);
        for(const sc of scriptsRun)out.push(sc);
        i=j;
        continue;
      }
      if(p.tag==="sub" || p.tag==="sup"){
        // Unattached or chemical/unit script: keep upright, no forced italicization.
        out.push(p);i++;continue;
      }
      // Plain text run: apply inline equation / prose variable italicization.
      const leftCtx=(i>0?pieces[i-1].text||"":"") || opts.prevText || "";
      const rightCtx=(i+1<pieces.length?pieces[i+1].text||"":"") || opts.nextText || "";
      if(/[A-Za-zα-ωΑ-Ω0-9=≈≃≠≤≥<>+−×·⋅∙\u2027∗±∓/∕′″‴°]/u.test(p.text)){
        out.push(...styleEquationText(p,p.text,inEqContext,hasHan,leftCtx,rightCtx));
      }else{
        out.push(p);
      }
      i++;
    }
    return out;
  }

  function pack(row){
    let items=notation(row);
    if(row.some(p=>p.text.includes("∕")))items=items.flatMap(divisionGap);
    // PDF kerning can split the common effective-field or material index
    // "eff" in two script runs. Hide only its artificial separator and
    // count its logical width for links, as for the radical delimiters.
    if(row.length>=4 && row.some(p=>p.tag==="sub" && p.text==="ef"))
      items=items.map((p,i,a)=>/^[ \t\u00a0\u2009\u202f]$/u.test(p.text) &&
        a[i-1]?.tag==="sub" && a[i-1].text==="ef" && a[i+1]?.tag==="sub" && a[i+1].text==="f" &&
        /(?<![A-Za-z_])[HKμε]$/u.test(a[i-2]?.text||"") &&
        !/^(?:sub|sup)$/.test(a[i+2]?.tag) ? {skip:1} : p);
    // Keep any artificial separator out of the shape before adding clearance.
    // One outer box survives partial link decoration of a multi-digit index.
    if(row.some(p=>p.scriptMargin))items=items.map(p=>p.scriptMargin?span(p.scriptMargin,[p]):p);
    if(!row.some(p=>/[\u0304\u0305]/u.test(p.text)))return items;
    const indices=row.some(p=>p.text.includes("\u0304")) && typeof FulltextText!=="undefined" &&
      FulltextText.barredIndices?.(row.map(p=>p.text).join("")) || [];
    const length=p=>p.skip || p.text?.length || p.items?.reduce((n,q)=>n+length(q),0) || 0;
    const out=[];
    let offset=0;
    for(const p of items){
      const start=offset;
      if(indices.length)offset+=length(p);
      if(!p.text || p.tag==="sub" || p.tag==="sup" || !/\d[\u0304\u0305]/u.test(p.text)){
        out.push(p);continue;
      }
      let pos=0;
      for(const m of p.text.matchAll(/(\d)([\u0304\u0305])(?!\p{M})/gu)){
        if(m[2]==="\u0304" && !indices.some(r=>r.start<=start+m.index && start+m.index+2<=r.end))continue;
        if(pos<m.index)out.push(copy(p,p.text.slice(pos,m.index)));
        out.push(span(digitGrid,[
          span("grid-area:1/1",[copy(p,m[1])]),
          span(overline(m[2]),[{text:m[2]}])
        ]));
        pos=m.index+2;
      }
      if(pos<p.text.length)out.push(copy(p,p.text.slice(pos)));
    }
    return out;
  }
  // Normalize temperature and angular glyphs at the baseline. Preserve
  // an explicit, recognized standard-state pair in either PDF draw order.
  function degreeIndex(before,after){
    const trailing=/<sub>([^<>]{1,30})<\/sub>$/u.exec(before);
    const leading=trailing?null:/^<sub>([^<>]{1,30})<\/sub>/u.exec(after);
    if(!trailing && !leading)return false;
    const suffix=leading?after.slice(leading[0].length):after;
    if(/^\s*[CFK℃℉]/u.test(suffix))return false;
    const base=trailing?before.slice(0,trailing.index):before;
    return ["state","standard"].includes(kind(base,(trailing||leading)[1],"°"));
  }
  return {pack,stylePieces,degreeIndex,_test:{kind,inside}};
})();
