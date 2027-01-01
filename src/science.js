"use strict";
// Shared decisions in source coordinates. Distance values are fractions of
// the parent em. Positive y is down on the page, independent of PDF rotation.
var FulltextScience = (() => {
  const raised="⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂᵅᵝᵞᵟᵋᶿᶥᶲᵠᵡ";
  const lowered="₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵪ";
  const encoded=new RegExp("["+raised+lowered+"]","u");
  const simple=/^\((?:(?:Eq\.?)?\d{1,4}[a-zA-Z]?|[A-Z][.·-]\d{1,4}[a-z]?)\)$/u;
  const extended=/^(?:\((?:[A-Z]\d{1,4}|(?:[A-Z][.·-]?)?\d{1,3}(?:\.\d{1,3}){1,2})[a-zA-Z]?\)|\[\d{1,3}[a-z]?\])$/u;
  function form(s){
    return String(s??"").replace(/[（［］）０-９Ａ-Ｚａ-ｚ．]/gu,c=>c.normalize("NFKC")).replace(/\s/gu,"");
  }
  // A hyphen between two numbers also denotes a range or subtraction.
  // Enable a multipart label only with a neighbouring, independently
  // printed member of the same sequence at the same column edge.
  const multipart=/^\(([1-9]\d{0,2})-([1-9]\d?)\)$/u;
  function tag(s,evidence){
    if(typeof s!=="string" || s.length>72)return "";
    const t=form(s);
    if(simple.test(t)||extended.test(t))return t;
    if(!evidence?.sameColumn || typeof evidence.neighbor!=="string" || evidence.neighbor.length>72)return "";
    const a=t.match(multipart),b=form(evidence.neighbor).match(multipart);
    return a && b && a[1]===b[1] && Math.abs(+a[2]-b[2])===1?t:"";
  }
  // Recognition of the token and its use as a display number are separate.
  // A citation needs strong row evidence before it can be used as a label.
  function tagInfo(s,evidence) {
    const text=tag(s,evidence);
    if(!text)return null;
    const square=text[0]==="[";
    const ordinary=simple.test(text) && !/[（［］）０-９Ａ-Ｚａ-ｚ．]/u.test(s);
    return {text,raw:s,key:text.slice(1,-1).replace(/^Eq\.?/u,"").toLowerCase(),
      square,ordinary,detached:!ordinary,appendix:/^\([A-Z]/u.test(text)};
  }
  function tagKey(value) {return tagInfo(value)?.key||"";}
  const reject=reason=>({kind:"",confidence:0,reason});
  function scriptEvidence(q) {
    const {c="",ratio,offset,edgeHeight,attached=false,dx,heightRatio,hint}=q;
    if(!Number.isFinite(offset)||!Number.isFinite(ratio)||!(ratio>0)||Math.abs(offset)>.95)
      return reject("geometry");
    if(encoded.test(c)||/^[′″‴\u0300-\u036f]+$/u.test(c))return reject("intrinsic");
    const gap=Math.abs(offset),direct=edgeHeight===undefined,kind=offset>0?"sub":"sup";
    if(attached){
      // A lowered letter in a monospaced CJK equation can retain nearly
      // the parent's origin. The caller must independently verify both
      // character advances, the parent, the font and a separating operator.
      const letter=q.fixedAdvance===true && /^[A-Z]$/.test(c) && ratio<=.64 &&
        offset>=.05 && offset<=.16 && Math.abs(dx)<=.1;
      if(!letter && !/^[0-9+−-]$/u.test(c) || ratio<.5 || ratio>=.94)return reject("index-size");
      if(!(dx>=-.17&&dx<=.18&&gap>=.045&&gap<=.58))return reject("detached");
      if(ratio>.78&&!(heightRatio>0&&heightRatio<=.85)&&gap<.13)return reject("index-height");
    }else{
      if(!(direct ? ratio<.89 : ratio<.82 || edgeHeight>0&&edgeHeight<.72))return reject("base-size");
      if(gap<(direct ? .10:.12))return reject("base-height");
    }
    if((hint==="sub"||hint==="sup") && hint!==kind&&gap<.15)return reject("conflict");
    const support=Number(hint===kind)*.055+Math.min(.1,(1-ratio)*.32)+Math.min(.11,gap*.55);
    return {kind,confidence:Math.min(.995,Math.max(.52,(attached ? .67:direct ? .79:.73)+support)),
      reason:attached?"attached":direct?"baseline":"edge"};
  }
  const script=q=>scriptEvidence(q).kind;
  // A grapheme boundary for measurement, span arbitration and diagnostic
  // reports. Never cut a surrogate pair, a combining mark or an HTML tag.
  function boundary(s,k){
    if(!Number.isSafeInteger(k)||k<0||k>s.length)return false;
    if(!k||k===s.length)return true;
    if(/[\uDC00-\uDFFF\p{M}\u200D]/u.test(s[k])||s[k-1]==="\u200D")return false;
    const seg=s.slice(Math.max(0,k-5),Math.min(k+6,s.length));
    const pos=Math.min(k,5);
    return !Array.from(seg.matchAll(/<\/?su[bp]>/gu)).some(m=>m.index<pos&&pos<m.index+m[0].length);
  }
  return Object.freeze({raised,lowered,form,tag,tagInfo,tagKey,script,scriptEvidence,boundary});
})();
