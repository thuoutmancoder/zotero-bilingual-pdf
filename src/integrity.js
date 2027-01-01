/* global FulltextText */
"use strict";

// Validation works on one request and its answer only. Never compare a
// partial chunk with the entire source block or with a sibling document.
var FulltextIntegrity = (() => {
  const strip = s => FulltextText.plain(s).normalize("NFKC")
    .replace(/⟦ZFM\d+⟧|【ZFM\d+】|\s+/gu, "");

  const numericRef=/\[\s*(\d{1,4}(?:\s*[,;–—−-]\s*\d{1,4}){0,48})\s*\]/gu;
  function citations(text) {
    const ids = [];
    const raw = FulltextText.plain(text).normalize("NFKC");
    for (const m of raw.matchAll(numericRef)) {
      for (const range of m[1].split(/[,;]/)) {
        const [a,b] = range.split(/[–—−-]/).map(Number);
        // A loop is deliberately bounded even for malformed journal IDs.
        if (b > a && b-a <= 64) {
          for (let n = a; n <= b; n++) ids.push(n);
        } else ids.push(b ? a + "-" + b : a);
      }
    }
    return ids.sort().join(",");
  }

  function missingReferences(input, output) {
    const expected = citations(input);
    return !!expected && expected !== citations(output);
  }

  // Reissue a single affected chunk using the same opaque markers
  // as equations. Existing IDs may start above zero after chunking.
  // Never insert a missing citation heuristically into a translation.
  function citationGuard(input) {
    const markers=[...input.matchAll(/⟦ZFM(\d+)⟧/g)].map(m=>+m[1]);
    const base=markers.reduce((max,n)=>Math.max(max,n+1),0);
    if(!Number.isSafeInteger(base) || base>100000)return null;
    const labels=[];
    const protectedText=input.replace(numericRef,raw=>{
      labels.push(raw);
      return "⟦ZFM"+(base+labels.length-1)+"⟧";
    });
    if(!labels.length || labels.length>96)return null;
    const quantities=s=>(strip(s.replace(numericRef," ")).match(/\d+(?:\.\d+)?/g)||[]).sort().join("|");
    return {input:protectedText, restore(reply) {
      const remaining=new Set(markers);
      let cursor=0,invalid=false;
      const result=reply.replace(/⟦ZFM(\d+)⟧/g,(token,id)=>{
        if(+id<base && remaining.delete(+id))return token;
        if(+id!==base+cursor || cursor>=labels.length){invalid=true;return "";}
        return labels[cursor++];
      });
      if(invalid || remaining.size || cursor!==labels.length ||
          FulltextText.hasPhantomMarker(result.replace(/⟦ZFM\d+⟧/g,"")) ||
          missingReferences(input,result) || missingDecimals(input,result) ||
          quantities(input)!==quantities(result))return null;
      return result;
    }};
  }

  // When the provider is given a tiny fragment between protected symbols,
  // a title or long unrelated sentence can be returned as its "translation".
  function improbableFragment(input, output, langto) {
    if (!/^zh(?:-|$)/i.test(langto || "")) return false;
    const source = strip(input), result = strip(output);
    if (source.length > 52 || !/\p{Script=Han}/u.test(result)) return false;
    return result.length > Math.max(21, source.length * 1.8) ||
      source.length < 14 && !/\d/.test(source) && (result.match(/\d+/g) || []).length >= 3;
  }

  function suspiciousBatchPair(input, output, langto) {
    if (!/^zh(?:-|$)/i.test(langto || "")) return false;
    const source = strip(input), result = strip(output);
    // A short section heading can accidentally inherit the next item's
    // translation in a batch. Retry the original item on a changed number.
    if (source.length<=96) {
      const number=FulltextText.plain(input).trim().match(/^(\d{1,2}(?:\.\d{1,2})*)[.)]?\s+(?=[A-Z][a-zA-Z])/u);
      const translated=result.match(/^(\d{1,2}(?:\.\d{1,2})*)[.)、]?(?=\p{Script=Han})/u);
      if (number && translated && number[1]!==translated[1]) return true;
    }
    return improbableFragment(input, output, langto) ||
      result.length > Math.max(24, source.length * 1.7) ||
      source.length >= 80 && result.length < source.length * .09 ||
      missingReferences(input, output);
  }

  // Compare numerical measurements on the *same* chunk only. Ignore
  // citation IDs, URL components, equation references and transport
  // markers. A provider may legitimately remove trailing decimal zeros.
  // In parallel descriptions of two physical thicknesses the second
  // verb may be replaced by a spaced typographic dash. Only recognize
  // this construction with two lengths. A true minus, a difference
  // and a temperature must still be checked with their original sign.
  function dimensionPunctuation(s) {
    if(!/\bthickness\b/i.test(s))return s;
    return s.replace(/(\bthickness\b[^.;\n]{0,88}\b(?:was|is|of)\s+\d+(?:\.\d+)?\s*(?:[μµncm]?m)\s*,?\s+(?:whilst|while|whereas|and)\s+(?:the\s+)?thickness\b[^.;=\n]{0,88})\s+[–—]\s+(?=\d+(?:\.\d+)?\s*[μµncm]?m\b)/gi,"$1 ");
  }
  function missingDecimals(input,output) {
    // A sentence ending in a figure number and a superscript citation
    // does not encode a decimal measurement (e.g. Fig. 43.<sup>218</sup>).
    const values=s=>Array.from(FulltextText.plain(FulltextText.joinDOIResolver(dimensionPunctuation(s))
      // Keep a raised citation from joining the next sentence's
      // measurement or the last stoichiometric index at a full stop.
      .replace(/<sup>\[?\d{1,4}[a-z]?(?:[,\s–−-]+\d{1,4}[a-z]?)*\]?<\/sup>/gu," $& ")
      .replace(/(<\/su[bp]>)\.(?=\d{1,2}H<sub>2<\/sub>O)/g,"$1·")).normalize("NFKC")
      .replace(/https?:\s*\/\s*\/\s*[\w.-]+\.[a-z]{2,}[^\s\u3400-\u9fff，。；！？]*|\[[\d., –-]+\]|⟦ZFM\d+⟧/giu," ")
      .replace(/(?<=\d)\s*[～~–—−-]\s*(?=\d)/gu," ")
      .matchAll(/(?<![.\d])(?:[−–-]\s*)?\d{1,8}\.\d{1,8}(?!\d|\.\d)/gu),
      m=>Number(m[0].replace(/[−–]/g,"-").replace(/\s/g,"")));
    const expected=values(input);
    if(!expected.length)return false;
    const got=values(output);
    for(const value of expected) {
      if(Number.isInteger(value))continue;
      const i=got.indexOf(value);
      if(i===-1)return true;
      got.splice(i,1);
    }
    return false;
  }

  return { citationGuard, missingReferences, missingDecimals, dimensionPunctuation, improbableFragment, suspiciousBatchPair };
})();

