/* global FulltextText */
"use strict";

// Validation works on one request and its answer only. Never compare a
// partial chunk with the entire source block or with a sibling document.
var FulltextIntegrity = (() => {
  const strip = s => FulltextText.plain(s).normalize("NFKC")
    .replace(/⟦ZFM\d+⟧|【ZFM\d+】|\s+/gu, "");

  function citations(text) {
    const ids = [];
    const raw = FulltextText.plain(text).normalize("NFKC");
    for (const m of raw.matchAll(/\[\s*(\d{1,4}(?:\s*[,;–—−-]\s*\d{1,4}){0,48})\s*\]/gu)) {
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
  function missingDecimals(input,output) {
    // A sentence ending in a figure number and a superscript citation
    // does not encode a decimal measurement (e.g. Fig. 43.<sup>218</sup>).
    const values=s=>Array.from(FulltextText.plain(s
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

  return { missingReferences, missingDecimals, improbableFragment, suspiciousBatchPair };
})();

