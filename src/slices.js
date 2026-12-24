/* global PDFLib */
"use strict";

// Clipping a PDF page repeatedly changes its appearance but leaves a full copy
// of its text in each clip. Give each strip just its own text-show operations,
// keeping the original fonts, images, transforms and other drawing operators.
var FulltextSlices = (() => {
  const name = s => PDFLib.PDFName.of(s);
  const identity = [1, 0, 0, 1, 0, 0];
  const multiply = ([a,b,c,d,e,f], [g,h,i,j,k,l]) =>
    [a*g+c*h, b*g+d*h, a*i+c*j, b*i+d*j, a*k+c*l+e, b*k+d*l+f];

  function commands(bytes, context, process) {
    const parser = PDFLib.PDFObjectParser.forBytes(bytes, context);
    const reader = parser.bytes;
    let args = [];
    while (!reader.done()) {
      parser.skipWhitespaceAndComments();
      if (reader.done()) break;
      const start = reader.offset();
      const char = String.fromCharCode(reader.peek());
      if (/^[+.\d-]$/.test(char)) {
        args.push({ start, value: parser.parseRawNumber() });
      } else if ("(<[/".includes(char)) {
        // In particular do not look for operators inside PDF strings, hex
        // strings, TJ arrays, names, or marked-content property dictionaries.
        args.push({ start, value: parser.parseObject() });
      } else {
        while (!reader.done() && !/[\0\t\n\f\r ()<>[\]{}/%]/.test(String.fromCharCode(reader.peek()))) reader.next();
        if (start === reader.offset()) throw new Error("无法解析单栏 PDF 的绘图指令。");
        const op = PDFLib.arrayAsString(bytes.subarray(start, reader.offset()));
        if (op === "BI") throw new Error("含有内联图片，保留整页。");
        process(op, args, reader.offset());
        args = [];
      }
      if (reader.offset() <= start) throw new Error("无法读取 PDF 内容流。");
    }
  }

  function formParts(context, ref, initial, parts, active) {
    if (active.has(ref) || active.size >= 16) throw new Error("嵌套图形过深，保留整页。");
    active.add(ref);
    const form = context.lookup(ref), dict = form.dict;
    const matrix = dict.lookup(name("Matrix"));
    let ctm = matrix ? multiply(initial, matrix.asArray().map(n => context.lookup(n).asNumber())) : initial;
    const resources = dict.lookup(name("Resources"));
    const xobjects = resources?.lookup(name("XObject"));
    const bytes = PDFLib.decodePDFRawStream(form).decode();
    const strips = parts.map(() => ({ chunks: [], offset: 0, children: [] }));
    const stack = [];
    let line = identity, leading = 0, renderMode = 0;
    function replace(strip, start, end, replacement) {
      strip.chunks.push(bytes.subarray(strip.offset, start), PDFLib.typedArrayFor(replacement));
      strip.offset = end;
    }
    function move(x, y) {
      line = multiply(line, [1, 0, 0, 1, x, y]);
    }
    commands(bytes, context, (op, args, end) => {
      const values = args.map(arg => arg.value);
      switch (op) {
        case "q": stack.push({ ctm, leading, renderMode }); break;
        case "Q":
          if (stack.length) ({ ctm, leading, renderMode } = stack.pop());
          break;
        case "cm": ctm = multiply(ctm, values); break;
        case "BT": line = identity; break;
        case "Tm": line = values; break;
        case "TL": leading = values[0]; break;
        case "Tr": renderMode = values[0]; break;
        case "TD": leading = -values[1]; move(...values); break;
        case "Td": move(...values); break;
        case "T*": move(0, -leading); break;
        case "'": case '"': case "Tj": case "TJ": {
          if (renderMode >= 4) throw new Error("文字参与图形裁剪，保留整页。");
          // Some producers place text in both columns in one TJ array with
          // a large spacing adjustment instead of starting a new text line.
          if (op === "TJ" && values[0].asArray().some(v =>
              v instanceof PDFLib.PDFNumber && Math.abs(v.asNumber()) >= 1500)) {
            throw new Error("行内文字可能跨栏，保留整页。");
          }
          if (op === "'" || op === '"') move(0, -leading);
          // A text line may use many consecutive glyph runs. They must stay
          // together, including superscripts, subscripts and kerning.
          const [, , , , x, y] = multiply(ctm, line);
          const index = parts.findIndex(p => x >= p.x0 && x < p.x1 && y >= p.y0 && y <= p.y1);
          if (index < 0) throw new Error("文字基线超出裁剪范围，保留整页。");
          for (let i = 0; i < strips.length; i++) {
            if (i === index) continue;
            const replacement = op === "'" || op === '"' ? " () " + op + " " : " ";
            replace(strips[i], args.at(-1).start, end, replacement);
          }
          break;
        }
        case "Do": {
          const key = values[0];
          const child = xobjects?.get(key);
          const target = context.lookup(child);
          if (!target) throw new Error("缺少嵌套图形资源，保留整页。");
          if (String(target.dict?.get(name("Subtype"))) !== "/Form") break;
          const refs = formParts(context, child, ctm, parts, active);
          if (refs.every(r => r === child)) break;
          const alias = xobjects.uniqueKey("Column" + strips[0].children.length);
          for (const [i, strip] of strips.entries()) {
            strip.children.push([alias, refs[i]]);
            replace(strip, args[0].start, end, " " + alias + " Do ");
          }
          break;
        }
      }
    });
    active.delete(ref);
    return strips.map(strip => {
      if (!strip.chunks.length) return ref;
      strip.chunks.push(bytes.subarray(strip.offset));
      const copy = context.flateStream(PDFLib.mergeUint8Arrays(strip.chunks));
      for (const [key, value] of dict.entries()) {
        if (!["/Length", "/Filter", "/DecodeParms"].includes(String(key))) copy.dict.set(key, value);
      }
      if (strip.children.length) {
        const own = resources.clone(context), objects = xobjects.clone(context);
        for (const [key, value] of strip.children) objects.set(key, value);
        own.set(name("XObject"), objects);
        copy.dict.set(name("Resources"), own);
      }
      return context.register(copy);
    });
  }

  async function split(doc, embedded, parts) {
    await embedded.embed();
    return formParts(doc.context, embedded.ref, identity, parts, new Set());
  }

  return { split };
})();
