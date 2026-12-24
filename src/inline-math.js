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
  const stackStyle="display:inline-grid;text-indent:0;grid-template-columns:max-content;grid-template-rows:0;line-height:1;white-space:nowrap;align-items:start;padding-left:.025em";
  const slotStyle="grid-area:1/1;line-height:1";
  const rootStyle="display:inline-block;text-indent:0;white-space:nowrap;line-height:0";
  const signStyle="font:1.18em 'Cambria Math','STIX Two Math','STIXGeneral','Apple Symbols',serif;vertical-align:-.08em;line-height:0";
  const barStyle="display:inline-block;line-height:1;padding:.109em .04em 0;margin-left:-.087em;border-top:.049em solid currentColor";
  const copy=(p,text)=>({...p,text});
  function kind(before,sub,sup,root){
    const base=before.at(-1);
    if(!base || !/^[a-zA-Zα-ωΑ-Ω]$/u.test(base))return;
    if(/^[’'′″]{1,3}$/u.test(sup) && /^[a-zA-Z0-9]{1,4}$/.test(sub))return "prime";
    // Thermodynamic standard states and simultaneous loss components.
    if(/^[A-Z]$/.test(base) && /^(?:0|°)$/.test(sup) &&
       /^(?:[A-Z][a-z]?\d{0,2}){1,6}\((?:s|g|aq|l)\)$/.test(sub))return "state";
    if(/^[A-Za-z]{1,2}$/.test(sub) && /^(?:inter|intra|an|cl|ex|hys|tot|max|min|eff)$/.test(sup))return "component";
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
    for(let i=0;i<row.length;i++){
      const p=row[i];
      const topFirst=(p.plainPrime || p.tag==="sup" && /^[′″’']{1,3}$/u.test(p.text)) && row[i+1]?.tag==="sub";
      if(!i || !topFirst && p.tag!=="sub" || ["sub","sup"].includes(row[i-1].tag)){
        out.push(p);continue;
      }
      const first=i+Number(topFirst);
      let j=first;
      while(row[j]?.tag==="sub")j++;
      const upper=topFirst?p:row[j];
      if(!upper?.plainPrime && upper?.tag!=="sup"){out.push(p);continue;}
      const sub=row.slice(first,j),before=row[i-1].text;
      const type=kind(before,sub.map(p=>p.text).join(""),upper.text,root);
      if(!type){out.push(p);continue;}
      const prior=out.pop();
      if(before.length>1)out.push(copy(prior,before.slice(0,-1)));
      const base=face(copy(prior,before.at(-1)),"font-style:italic");
      const lower=sub.map(q=>face(q,q.style.includes("55%")?"vertical-align:-.69em":"vertical-align:-.35em"));
      const top=type==="prime" ?
        face({...upper,text:upper.text.replace(/['’]/g,"′"),tag:"sup"},"font-size:96%;line-height:0;vertical-align:.055em") :
        face(upper,"vertical-align:.5em");
      const slots=[span(slotStyle,lower),span(slotStyle,[top])];
      const stack=span(stackStyle,topFirst?slots.reverse():slots);
      out.push(span("white-space:nowrap",[base,stack]));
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
        if(/^[0-9a-zA-Zα-ωΑ-Ω′″+\-−·×/().\s\u0303]+$/u.test(body) &&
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
          /^[a-zA-Zα-ωΑ-Ω]/u.test(text)?face(copy(q,text),"font-style:italic"):copy(q,text)));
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
  const overline="grid-area:1/1;justify-self:center;align-self:start;margin-top:-.08em;font-family:'Times New Roman','Times','Liberation Serif',serif;font-weight:400;font-style:normal";
  function pack(row){
    const items=notation(row);
    if(!row.some(p=>p.text.includes("\u0305")))return items;
    const out=[];
    for(const p of items){
      if(!p.text || p.tag==="sub" || p.tag==="sup" || !/\d\u0305/u.test(p.text)){
        out.push(p);continue;
      }
      let pos=0;
      for(const m of p.text.matchAll(/(\d)\u0305(?!\p{M})/gu)){
        if(pos<m.index)out.push(copy(p,p.text.slice(pos,m.index)));
        out.push(span(digitGrid,[
          span("grid-area:1/1",[copy(p,m[1])]),
          span(overline,[{text:"\u0305"}])
        ]));
        pos=m.index+2;
      }
      if(pos<p.text.length)out.push(copy(p,p.text.slice(pos)));
    }
    return out;
  }
  return {pack,_test:{kind,inside}};
})();
