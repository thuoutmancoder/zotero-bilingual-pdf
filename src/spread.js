/* global PDFLib, FulltextPDF, FulltextSlices, FulltextDestinations, FulltextLinks, Zotero */
"use strict";

var FulltextSpread = (() => {
  const name = key => PDFLib.PDFName.of(key);
  const gutter = 14;

  function frame(page) {
    const media = page.getMediaBox(), crop = page.getCropBox();
    let left = Math.max(media.x, crop.x), bottom = Math.max(media.y, crop.y);
    let right = Math.min(media.x + media.width, crop.x + crop.width);
    let top = Math.min(media.y + media.height, crop.y + crop.height);
    if (right <= left || top <= bottom) {
      ({ x: left, y: bottom } = media);
      right = left + media.width;
      top = bottom + media.height;
    }
    const scale = page.node.lookupMaybe(name("UserUnit"), PDFLib.PDFNumber)?.asNumber() || 1;
    const unit = scale > 0 ? scale : 1;
    const angle = (page.getRotation().angle % 360 + 360) % 360;
    const rotated = angle === 90 || angle === 270;
    const width = (rotated ? top - bottom : right - left) * unit;
    const height = (rotated ? right - left : top - bottom) * unit;
    const transforms = {
      0: [1, 0, 0, 1, -left, -bottom],
      90: [0, -1, 1, 0, -bottom, right],
      180: [-1, 0, 0, -1, right, top],
      270: [0, 1, -1, 0, top, -left]
    };
    const matrix = (transforms[angle] || transforms[0]).map(n => n * unit);
    return { page, width, height, angle, matrix, box: { left, bottom, right, top } };
  }

  function point([a, b, c, d, e, f], x, y) {
    return [a * x + c * y + e, b * x + d * y + f];
  }

  function rectangle(matrix, [left, bottom, right, top]) {
    const [x, y] = point(matrix, left, bottom);
    const [xx, yy] = point(matrix, right, top);
    // A quarter turn maps two opposite corners to another opposite pair.
    return [Math.min(x, xx), Math.min(y, yy), Math.max(x, xx), Math.max(y, yy)];
  }

  function readNumbers(array) {
    if (!array) return [];
    return Array.from({ length: array.size() }, (_, i) => {
      const value = array.lookup(i);
      return value instanceof PDFLib.PDFNumber ? value.asNumber() : null;
    });
  }

  function transformAnnotation(annotation, placement) {
    const { PDFArray, PDFDict, PDFStream } = PDFLib;
    const context = annotation.context;
    const { matrix, angle } = placement;
    if (matrix.every((v, i) => v === [1,0,0,1,0,0][i])) return;
    function path(array, rect = false) {
      const values = readNumbers(array);
      if (!values.length || values.length % 2 || !values.every(Number.isFinite)) return array;
      if (rect && values.length === 4) return context.obj(rectangle(matrix, values));
      const mapped = [];
      for (let i = 0; i < values.length; i += 2) mapped.push(...point(matrix, values[i], values[i + 1]));
      return context.obj(mapped);
    }
    for (const key of ["Rect", "QuadPoints", "Vertices", "L", "CL"]) {
      const value = annotation.lookupMaybe(name(key), PDFArray);
      if (value) annotation.set(name(key), path(value, key === "Rect"));
    }
    const ink = annotation.lookupMaybe(name("InkList"), PDFArray);
    if (ink) {
      const strokes = ink.asArray().map((stroke, i) => {
        const points = ink.lookupMaybe(i, PDFArray);
        return points ? path(points) : stroke;
      });
      annotation.set(name("InkList"), context.obj(strokes));
    }
    const appearances = annotation.lookupMaybe(name("AP"), PDFDict);
    if (!angle || !appearances) return;
    // Appearance streams have their own coordinate system. Rotate that
    // system too so notes and freehand marks agree with the upright page.
    const [a, b, c, d] = matrix.map(n => Math.sign(n));
    function rotateAppearance(object) {
      if (object instanceof PDFStream) {
        const copy = object.clone(context);
        const old = readNumbers(copy.dict.lookupMaybe(name("Matrix"), PDFArray));
        const [q, r, s, t, u, v] = old.length === 6 && old.every(Number.isFinite) ? old : [1, 0, 0, 1, 0, 0];
        copy.dict.set(name("Matrix"), context.obj([
          a * q + c * r, b * q + d * r, a * s + c * t, b * s + d * t, a * u + c * v, b * u + d * v
        ]));
        return context.register(copy);
      }
      if (object instanceof PDFDict) {
        const copy = object.clone(context);
        for (const [key, value] of object.entries()) copy.set(key, rotateAppearance(context.lookup(value)));
        return copy;
      }
      return object;
    }
    annotation.set(name("AP"), rotateAppearance(appearances));
  }

  function moveDestinations(doc, placements, implicitSides) {
    const { PDFArray, PDFDict } = PDFLib;
    const visited = new Set();
    const types = new Set(["/XYZ", "/FitR", "/Fit", "/FitB", "/FitH", "/FitBH", "/FitV", "/FitBV"]);
    function visit(object) {
      if (!(object instanceof PDFDict || object instanceof PDFArray) || visited.has(object)) return;
      visited.add(object);
      if (object instanceof PDFDict) {
        for (const [, value] of object.entries()) visit(value);
        return;
      }
      let place = placements.get(object.get(0));
      const type = String(object.get(1));
      if (place && types.has(type)) {
        const [, , left, top, zoom, high] = readNumbers(object);
        if (place.sides) {
          // A spread has two possible targets. Use the destination's x
          // coordinate, not the location of the link that points to it.
          const x = type === "/FitR" && Number.isFinite(left) && Number.isFinite(zoom) ?
            (left + zoom) / 2 : type.endsWith("H") ? null : left;
          const side = Number.isFinite(x) ? Number(x >= place.center) : implicitSides?.get(object) ?? place.original;
          place = place.sides[side];
        }
        const { page, bounds } = place;
        if (place.identity) {
          object.set(0, page.ref);
          return;
        }
        const { matrix } = type.endsWith("H") ? locate(place, null, left) : locate(place, left, top);
        const [a, b, c, d] = matrix;
        // Null destination coordinates mean "keep the current axis".
        function xyz(x, y) {
          const [xx, yy] = point(matrix, x ?? 0, y ?? 0);
          return [a && x === null || c && y === null ? null : xx, b && x === null || d && y === null ? null : yy];
        }
        let destination;
        if (type === "/XYZ") destination = [name("XYZ"), ...xyz(left ?? null, top ?? null), zoom ?? null];
        else if (type === "/FitR" && [left, top, zoom, high].every(Number.isFinite)) {
          // Some publishers store the top corner first. Preserve the two
          // endpoints in that order on unrotated pages. Sorting the rectangle
          // changes the landing line in viewers that use just the last y.
          destination = [name("FitR"), ...(b === 0 && c === 0
            ? [...point(matrix,left,top), ...point(matrix,zoom,high)]
            : rectangle(matrix, [left, top, zoom, high]))];
        } else if (["/FitH", "/FitBH", "/FitV", "/FitBV"].includes(type)) {
          const horizontal = type.endsWith("H");
          destination = [name("XYZ"), ...xyz(horizontal ? null : left ?? null, horizontal ? left ?? null : null), null];
        } else {
          destination = [name("FitR"), ...bounds];
        }
        for (let i = object.size() - 1; i >= 0; i--) object.remove(i);
        object.push(page.ref);
        for (const value of destination) object.push(doc.context.obj(value));
      } else {
        for (const value of object.asArray()) visit(value);
      }
    }
    for (const [, object] of doc.context.enumerateIndirectObjects()) visit(object);
  }

  // Choose the correct part of a composed page for annotation rectangles
  // and explicit link targets. All input coordinates are in PDF user space.
  function locate(place, x, y) {
    if (!place.pieces) return place;
    const { box } = place.source;
    const [px, py] = point(place.source.matrix, x ?? box.left, y ?? box.top);
    return place.pieces.find(p => px >= p.x0 && px < p.x1 && py >= p.y0 && py <= p.y1) ||
      place.pieces[0];
  }

  function layout(frame, plan) {
    const { width, height } = frame;
    if (!plan?.length) return { source: frame, width, height };
    const pieces = [];
    // A few points of equal white padding on each side make the inner
    // edge of each column readable on narrow screens.
    const pad = width * 0.025, target = width / 2 + 2 * pad;
    let cursor = 0;
    for (const { top, bottom, split } of plan) {
      const y0 = (1 - bottom) * height, y1 = (1 - top) * height;
      for (const part of split ? [0, 1] : [0]) {
        const x0 = part * width / 2, x1 = split ? x0 + width / 2 : width;
        const scale = split ? 1 : target / width;
        const h = (y1 - y0) * scale;
        pieces.push({ x0, y0, x1, y1, scale, top: cursor, h, pad: split ? pad : 0 });
        cursor += h + 8;
      }
    }
    // Zotero annotations exported into the file can be absent from the
    // reader's PDF.js annotations. Never split a highlight or ink stroke.
    const annotations = frame.page.node.lookupMaybe(name("Annots"), PDFLib.PDFArray);
    for (let i = 0; annotations && i < annotations.size(); i++) {
      const mark = annotations.lookupMaybe(i, PDFLib.PDFDict);
      if (!mark || String(mark.get(name("Subtype"))) === "/Popup") continue;
      const rect = readNumbers(mark.lookupMaybe(name("Rect"), PDFLib.PDFArray));
      if (rect.length !== 4 || !rect.every(Number.isFinite)) continue;
      const [l, b, r, t] = rectangle(frame.matrix, rect);
      if (pieces.filter(p => Math.min(r, p.x1) - Math.max(l, p.x0) > 0.5 &&
          Math.min(t, p.y1) - Math.max(b, p.y0) > 0.5).length > 1) {
        throw new Error("批注跨越切分位置，保留整页。");
      }
    }
    return { source: frame, width: target, height: cursor - 8, pieces };
  }

  // A Form XObject has one stream. Reuse the original encoded bytes and
  // filters whenever possible. A page's /Contents array is one logical
  // byte sequence. Even one extra LF can change a literal, a split operator
  // or an inline image. Do not normalize the page or its shared resources.
  function pageForm(doc, source) {
    const { page, matrix, box } = source;
    const { context } = doc, content = page.node.Contents();
    const streams = content instanceof PDFLib.PDFArray
      ? content.asArray().map((_,i) => content.lookup(i)) : [content];
    const attrs = { Type:"XObject", Subtype:"Form", FormType:1,
      BBox:[box.left,box.bottom,box.right,box.top], Matrix:matrix,
      Resources:page.node.getInheritableAttribute(name("Resources")) || context.obj({}) };
    const group = page.node.get(name("Group"));
    if (group) attrs.Group = group;
    let form;
    if (streams.length === 1 && streams[0] instanceof PDFLib.PDFRawStream) {
      const raw = streams[0];
      for (const k of ["Filter","DecodeParms","DL"]) {
        const value = raw.dict.get(name(k));
        if (value) attrs[k] = value;
      }
      form = context.stream(raw.getContents(),attrs);
    } else {
      const chunks = streams.map(stream => stream instanceof PDFLib.PDFRawStream
        ? PDFLib.decodePDFRawStream(stream).decode() : stream.getUnencodedContents());
      const data = new Uint8Array(chunks.reduce((size,chunk) => size + chunk.length,0));
      let cursor = 0;
      for (const chunk of chunks) {
        data.set(chunk,cursor);
        cursor += chunk.length;
      }
      form = context.flateStream(data,attrs);
    }
    return context.register(form);
  }

  function embed(doc, source, embeddings) {
    let embedded = embeddings.get(source.page);
    if (source.page.node.Contents() && !embedded) {
      embedded = pageForm(doc,source);
      embeddings.set(source.page, embedded);
    }
    return embedded;
  }

  function placeFrame(doc, page, view, x, height, placements, embeddings, annotations) {
    const { source, width, height: h } = view;
    const y = height - h;
    const embedded = embed(doc, source, embeddings);
    const place = { source, page, bounds: [x, y, x + width, height], angle: source.angle };
    const pieces = view.pieces || [{ x0: 0, y0: 0, x1: width, y1: h, scale: 1, pad: 0, top: 0, h }];
    const positions = [];
    for (const [i, part] of pieces.entries()) {
      const { x0, y0, x1, scale, top, pad } = part;
      const left = x + pad, bottom = height - top - part.h;
      const dx = left - x0 * scale, dy = bottom - y0 * scale;
      if (embedded) {
        if (view.pieces) {
          page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.rectangle(left, bottom, (x1 - x0) * scale, part.h),
            PDFLib.clip(), PDFLib.endPath());
        }
        const key = page.node.newXObject("Panel", view.refs?.[i] || embedded);
        page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.concatTransformationMatrix(scale, 0, 0, scale, dx, dy),
          PDFLib.drawObject(key), PDFLib.popGraphicsState());
        if (view.pieces) page.pushOperators(PDFLib.popGraphicsState());
      }
      const matrix = source.matrix.map(v => v * scale);
      matrix[4] += dx;
      matrix[5] += dy;
      positions.push({ ...part, matrix, angle: source.angle });
    }
    place.matrix = positions[0].matrix;
    if (view.pieces) place.pieces = positions;
    const transform = annotation => {
      const rect = readNumbers(annotation.lookupMaybe(name("Rect"), PDFLib.PDFArray));
      const region = rect.length === 4 ? locate(place, (rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2) : place;
      transformAnnotation(annotation, region);
    };
    if (placements.has(source.page.ref)) {
      // A supplement repeats an original page. Its disposable copies must
      // not reparent the original widget or move the main annotations twice.
      FulltextPDF.copyPageAnnotations(doc, source.page, page, transform);
      return;
    }
    placements.set(source.page.ref, place);
    // The source leaf is about to leave this derived document. Keep the
    // actual objects and their identities, including form widgets, popup
    // relationships, names and links outside the translation whitelist.
    const marks = source.page.node.lookupMaybe(name("Annots"),PDFLib.PDFArray);
    for (let i = 0; marks && i < marks.size(); i++) {
      let mark = marks.lookupMaybe(i,PDFLib.PDFDict);
      if (!mark) continue;
      let ref = marks.get(i);
      if (annotations.has(mark)) {
        mark = mark.clone(doc.context);
        ref = doc.context.register(mark);
      }
      annotations.set(mark,{page,transform});
      page.node.addAnnot(ref);
    }
  }

  // removePage() only edits the page tree. Avoid carrying obsolete page
  // streams (in particular the originals in a mono file) into the saved PDF.
  async function prune(doc) {
    await doc.flush();
    const keep = new Set(), stack = Object.values(doc.context.trailerInfo);
    while (stack.length) {
      const obj = stack.pop();
      if (!obj || keep.has(obj)) continue;
      keep.add(obj);
      if (obj instanceof PDFLib.PDFRef) stack.push(doc.context.lookup(obj));
      else if (obj instanceof PDFLib.PDFStream) stack.push(obj.dict);
      else if (obj instanceof PDFLib.PDFDict) {
        for (const [, value] of obj.entries()) stack.push(value);
      } else if (obj instanceof PDFLib.PDFArray) {
        for (const value of obj.asArray()) stack.push(value);
      }
    }
    for (const [ref] of doc.context.enumerateIndirectObjects()) {
      if (!keep.has(ref)) doc.context.delete(ref);
    }
  }

  async function compose(doc, pairs, check = () => {}, { kind = "spread", first = false, plans } = {}) {
    const originals = doc.getPages().slice(), labels = FulltextPDF.pageLabels(doc);
    const frames = originals.map(frame), placements = new Map(), embeddings = new Map(), annotations = new Map();
    const output = [];
    for (const pair of pairs) {
      check();
      const { original, translation, supplement } = pair;
      if (!frames[original - 1] || !frames[translation - 1]) throw new Error("双语 PDF 的页数已变化，请重新打开后重试。");
      let plan = !supplement && plans?.get(original);
      const ordered = first ? [translation, original] : [original, translation];
      const views = new Map();
      if (plan) {
        try {
          for (const n of ordered) {
            const view = layout(frames[n - 1], plan);
            const embedded = embed(doc, view.source, embeddings);
            if (embedded) view.refs = FulltextSlices.split(doc, embedded, view.pieces);
            views.set(n, view);
          }
        } catch (error) {
          // Preserve both full pages on a complex/unsupported content stream.
          check();
          if (typeof Zotero !== "undefined") Zotero.debug("单栏排版：" + error);
          plan = null;
          plans.delete(original);
          views.clear();
        }
      }
      if (kind === "spread") {
        const [left, right] = ordered.map(n => views.get(n) || layout(frames[n - 1]));
        const height = Math.max(left.height, right.height);
        const page = doc.addPage([left.width + gutter + right.width, height]);
        // Keep an explicit side even for reference pages where both sides
        // have identical ink. Older files are recognized from the panels.
        const blank = (left.source.page.node.Contents() ? 0 : 1) + (right.source.page.node.Contents() ? 0 : 2);
        page.node.set(name("ZBPDFSpread"), doc.context.obj({ V: 1, T: first ? 0 : 1, C: plans ? 1 : 0, B: blank }));
        placeFrame(doc, page, left, 0, height, placements, embeddings, annotations);
        placeFrame(doc, page, right, left.width + gutter, height, placements, embeddings, annotations);
        const center = left.width + gutter / 2;
        page.drawLine({ start: { x: center, y: 0 }, end: { x: center, y: height },
          thickness: 0.5, color: PDFLib.rgb(0.82, 0.82, 0.82) });
        labels.original((supplement ? translation : original) - 1, output.length);
        output.push(page);
        continue;
      }
      for (const n of kind === "mono" || supplement ? [translation] : ordered) {
        const src = frames[n - 1];
        let page = src.page;
        if (plan) {
          const view = views.get(n);
          page = doc.addPage([view.width, view.height]);
          placeFrame(doc, page, view, 0, view.height, placements, embeddings, annotations);
        }
        if (kind === "mono" && !supplement) {
          const target = placements.get(src.page.ref) || { page, identity: true };
          placements.set(frames[original - 1].page.ref, target);
        }
        labels.original((kind === "mono" && !supplement ? original : n) - 1, output.length);
        output.push(page);
      }
    }
    for (const [mark,{page,transform}] of annotations) {
      transform(mark);
      mark.set(name("P"),page.ref);
    }
    moveDestinations(doc, placements);
    if (kind === "spread") {
      for (let i = originals.length - 1; i >= 0; i--) doc.removePage(i);
    } else {
      // Materialize inheritable values before detaching pages from a nested page tree.
      for (const page of output) {
        for (const key of ["Resources", "MediaBox", "CropBox", "Rotate"]) {
          const value = page.node.getInheritableAttribute(name(key));
          if (value) page.node.set(name(key), value);
        }
      }
      for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
      for (const page of output) doc.addPage(page);
    }
    labels.finish();
    globalThis.FulltextReaderLinks?.layout(doc, plans || kind === "mono" ? null :
      kind === "spread" ? (first ? "R" : "L") : "D");
    doc.catalog.set(name("PageLayout"), name("OneColumn"));
    await prune(doc);
    return doc;
  }

  const close = (a, b) => Math.abs(a - b) < 0.02;
  function verify(ok) {
    if (!ok) throw new Error("无法安全拆分这份 PDF。请选择本插件生成的左右并排附件，或使用未被重新打印或裁切的副本。");
  }

  // Only accept the outer drawing instructions emitted by placeFrame.
  // Reprinting, cropping, or adding page-level artwork can destroy the
  // separation. Never guess from the aspect ratio or duplicate a clipped
  // page (which would leave both text layers searchable on each page).
  function readSpread(page) {
    const { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream } = PDFLib;
    const src = frame(page);
    const { width, height } = src;
    verify(src.matrix.every((v,i) => close(v, [1,0,0,1,0,0][i])));
    const meta = page.node.lookup(name("ZBPDFSpread"));
    const value = key => meta?.lookupMaybe(name(key), PDFNumber)?.asNumber();
    verify(!meta || (meta instanceof PDFDict && value("V") === 1 && [0,1].includes(value("T"))));
    const resources = page.node.Resources()?.lookup(name("XObject"));
    const content = page.node.Contents();
    const streams = content instanceof PDFArray ? content.asArray().map((_, i) => content.lookup(i)) : [content];
    let length = 0;
    const text = streams.map(stream => {
      verify(stream instanceof PDFRawStream);
      // getBytes(n) reserves n bytes even for a tiny input. Most wide
      // pages need less than 200 bytes for both placements and the rule.
      const decoder = PDFLib.decodePDFRawStream(stream);
      const chunks = [];
      for (;;) {
        const bytes = decoder.getBytes(4096);
        length += bytes.length;
        verify(length <= 1024 * 1024);
        chunks.push(PDFLib.arrayAsString(bytes));
        if (bytes.length < 4096) break;
      }
      return chunks.join("");
    }).join(" ");
    const words = text.trim().replace(/\[\s*\]/g, "[]").split(/\s+/);
    let i = 0;
    function take(...tokens) {
      for (const token of tokens) verify(words[i++] === token);
    }
    function num() {
      const token = words[i++];
      verify(/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(token) && Number.isFinite(Number(token)));
      return Number(token);
    }
    const panels = [];
    // pdf-lib may enclose an existing page stream in extra q/Q pairs.
    let wrappers = 0;
    while (words[i] === "q" && words[i+1] === "q") { i++; wrappers++; }
    while (words[i] === "q" && words[i+4] !== "RG") {
      take("q");
      let clip;
      if (words[i+4] === "re") {
        clip = [num(),num(),num(),num()];
        take("re","W","n","q");
      }
      const scale = num();
      verify(scale > 0 && num() === 0 && num() === 0 && num() === scale);
      const x = num(), y = num();
      take("cm");
      const key = words[i++];
      verify(/^\/Panel-\d+$/.test(key) && resources instanceof PDFDict);
      const ref = resources.get(PDFName.of(key.slice(1)));
      const form = page.doc.context.lookup(ref);
      verify(form instanceof PDFRawStream && String(form.dict.lookup(name("Subtype"))) === "/Form");
      const children = form.dict.lookup(name("Resources"))?.lookup(name("XObject"));
      const translated = children instanceof PDFDict && children.keys().some(k => /^\/Translation-\d+$/.test(String(k)));
      panels.push({clip, scale, x, y, ref, form, translated});
      take("Do","Q");
      if (clip) take("Q");
    }
    take("q");
    verify([num(),num(),num()].every(v => close(v, .82)));
    take("RG"); verify(close(num(), .5)); take("w","[]","0","d");
    const center = num();
    verify(num() === 0); take("m");
    verify(close(num(), center) && num() === 0); take("m");
    verify(close(num(), center) && close(num(), height)); take("l","S","Q");
    for (let j = 0; j < wrappers; j++) take("Q");
    verify(i === words.length && center > gutter/2 && center < width - gutter/2);
    const sides = [
      { x:0, width:center - gutter/2, parts:[] },
      { x:center + gutter/2, width:width - center - gutter/2, parts:[] }
    ];
    for (const part of panels) sides[Number((part.clip?.[0] ?? part.x) >= center)].parts.push(part);
    const votes = sides.map(s => s.parts.some(p => p.translated));
    for (const [index, side] of sides.entries()) {
      verify(side.parts.length || (value("B") & (1 << index)));
      if (side.parts.some(p => p.clip)) verify(side.parts.every(p => p.clip));
      else verify(side.parts.length <= 1);
    }
    return { page, sides, center, height, columns:value("C") === 1 || panels.some(p => p.clip),
      translation:value("T") ?? (votes[0] === votes[1] ? null : Number(votes[1])) };
  }

  function inverse([a,b,c,d,e,f]) {
    const det = a*d - b*c;
    verify(Number.isFinite(det) && det !== 0);
    return [d/det, -b/det, -c/det, a/det, (c*f-d*e)/det, (b*e-a*f)/det];
  }

  function restoreSide(doc, side, height) {
    const { width, x, parts } = side;
    const { context } = doc;
    if (!parts.length || parts[0].clip) {
      // Column exports already split the text-show operations by strip.
      // Replay just this side's strips. Measuring the columns a second
      // time would split figures and duplicate or omit text.
      const bottom = parts.length ? Math.min(...parts.map(p => p.clip[1])) : 0;
      verify(bottom >= -.02 && height > bottom);
      const page = doc.addPage([width, height - bottom]);
      for (const part of parts) {
        const [l,b,w,h] = part.clip;
        verify(w > 0 && h > 0 && l >= x - .02 && l+w <= x+width+.02 && b+h <= height+.02);
        const key = page.node.newXObject("Panel", part.ref);
        page.pushOperators(PDFLib.pushGraphicsState(), PDFLib.rectangle(l-x,b-bottom,w,h),
          PDFLib.clip(), PDFLib.endPath(), PDFLib.concatTransformationMatrix(part.scale,0,0,part.scale,part.x-x,part.y-bottom),
          PDFLib.drawObject(key), PDFLib.popGraphicsState());
      }
      return { page, matrix:[1,0,0,1,-x,-bottom], bounds:[0,0,width,height-bottom], angle:0 };
    }
    const part = parts[0], { form } = part;
    const box = readNumbers(form.dict.lookupMaybe(name("BBox"), PDFLib.PDFArray));
    const matrix = readNumbers(form.dict.lookupMaybe(name("Matrix"), PDFLib.PDFArray));
    verify(box.length === 4 && matrix.length === 6 && [...box,...matrix].every(Number.isFinite));
    const [l,b,r,t] = box;
    verify(r > l && t > b && close(part.x,x) && part.scale === 1 && part.y >= -.02);
    const page = doc.addPage([r-l,t-b]);
    page.setMediaBox(l,b,r-l,t-b);
    page.setCropBox(l,b,r-l,t-b);
    const angle = (Math.round(Math.atan2(-matrix[1],matrix[0]) * 2 / Math.PI) * 90 + 360) % 360;
    const unit = Math.hypot(matrix[0],matrix[1]);
    verify(unit > 0);
    if (angle) page.setRotation(PDFLib.degrees(angle));
    if (unit !== 1) page.node.set(name("UserUnit"), context.obj(unit));
    const restored = frame(page);
    verify(close(restored.width,width) && close(restored.height,height-part.y) &&
      matrix.every((v,i) => close(v,restored.matrix[i])));
    // A panel is the original page stream plus its resources. Reuse the
    // encoded bytes so text, vectors, embedded fonts and Formula /Alt stay
    // on the page itself, without nesting forms on every round trip.
    verify(form.dict.lookup(name("Resources")) instanceof PDFLib.PDFDict);
    const stream = context.stream(form.getContents());
    for (const key of ["Filter","DecodeParms"]) {
      const entry = form.dict.get(name(key));
      if (entry) stream.dict.set(name(key), entry);
    }
    for (const key of ["Resources","Group"]) {
      const entry = form.dict.get(name(key));
      if (entry) page.node.set(name(key), entry);
    }
    page.node.set(name("Contents"), context.register(stream));
    matrix[4] += part.x;
    matrix[5] += part.y;
    return { page, matrix:inverse(matrix), bounds:box, angle:(360-angle)%360 };
  }

  // XYZ null y zoom keeps the horizontal position. No side is encoded
  // there, so follow the originating panel for these links. Work on a
  // private destination in case a named target or an outline shares it.
  function keepSide(mark, index, implicitSides) {
    const action = mark.lookup(name("A"));
    const direct = mark.has(name("Dest"));
    if (!direct && (!(action instanceof PDFLib.PDFDict) || String(action.get(name("S"))) !== "/GoTo")) return;
    const dest = direct ? mark.lookup(name("Dest")) : action.lookup(name("D"));
    if (!(dest instanceof PDFLib.PDFArray) || String(dest.get(1)) !== "/XYZ" ||
        dest.lookup(2) instanceof PDFLib.PDFNumber) return;
    const copy = dest.clone();
    implicitSides.set(copy, index);
    if (direct) mark.set(name("Dest"), copy);
    else {
      const local = action.clone();
      local.set(name("D"), copy);
      mark.set(name("A"), local);
    }
  }

  function restoreAnnotations(source, placement, supplement, implicitSides) {
    const annots = source.node.lookupMaybe(name("Annots"), PDFLib.PDFArray);
    if (!annots) return;
    const { sides, center, original } = placement;
    const owners = new Map();
    for (let i = 0; i < annots.size(); i++) {
      const mark = annots.lookup(i);
      if (!(mark instanceof PDFLib.PDFDict)) continue;
      const rect = readNumbers(mark.lookupMaybe(name("Rect"), PDFLib.PDFArray));
      if (rect.length !== 4 || !rect.every(Number.isFinite)) continue;
      if (String(mark.get(name("Subtype"))) !== "/Popup" &&
          Math.min(rect[0],rect[2]) < center - gutter/2 && Math.max(rect[0],rect[2]) > center + gutter/2) {
        throw new Error("有批注横跨分界线。请将它拆为左右两条批注后重试。");
      }
      owners.set(mark, { ref:annots.get(i), side:Number((rect[0]+rect[2])/2 >= center) });
    }
    for (const [mark, { ref, side }] of owners) {
      const parent = mark.lookup(name("Parent")) || mark.lookup(name("IRT"));
      const index = owners.get(parent)?.side ?? side;
      // The extra page repeats the original including all its annotations.
      // Do not add a second copy of those to the main original.
      if (supplement && index === original && /^bilingual-\d+-\d+-\d+$/.test(mark.lookup(name("NM"))?.decodeText?.())) continue;
      const target = sides[index];
      if (String(mark.get(name("Subtype"))) === "/Link") keepSide(mark,index,implicitSides);
      transformAnnotation(mark, target);
      mark.set(name("P"), target.page.ref);
      // Keep the restored stream and its resources unmodified. addAnnot()
      // would also normalize the page, even for a one-line link.
      const node = target.page.node;
      if (!node.Annots()) node.set(name("Annots"), node.context.obj([]));
      node.Annots().push(ref);
    }
  }

  async function restore(doc, first = false, progress = () => {}) {
    const pages = doc.getPages().slice(), labels = FulltextPDF.pageLabels(doc);
    const spreads = [], pairs = [], placements = new Map();
    const implicitSides = new WeakMap();
    // Some legacy exports used an already paired PDF as input. Its labels
    // refer to that inner document, not to supplements of the new spread.
    const nested = labels.isPaired();
    verify(pages.length > 0);
    let translation = null, columns = false;
    for (const [i,page] of pages.entries()) {
      progress(i, 2*pages.length);
      let spread;
      try { spread = readSpread(page); }
      catch { verify(false); }
      if (spread.translation != null) {
        verify(translation === null || translation === spread.translation);
        translation = spread.translation;
      }
      columns ||= spread.columns;
      spreads.push(spread);
    }
    // In historical files the last page may be only references; inspect
    // the whole document for the translation layer before assigning sides.
    translation ??= first ? 0 : 1;
    const original = 1 - translation;
    let count = 0, extras = false;
    for (const [i,spread] of spreads.entries()) {
      progress(pages.length+i, 2*pages.length);
      const extra = !nested && /^(?:补|Extra) (\d+)(?:[–-]\d*)?$/.exec(labels.prefix(i));
      const sides = [];
      if (extra) {
        extras = true;
        const index = Number(extra[1])-1, main = pairs[index];
        verify(main && !main.supplement);
        const src = spreads[index].sides[original].parts;
        const repeated = spread.sides[original].parts;
        // A stale label alone must never discard distinct page content.
        // The regular exporter shares the embedded original by reference.
        // The column exporter can use separate clips of the same original.
        verify(src.some(p => p.clip) || (src.length === repeated.length &&
          src.every((p,j) => p.form === repeated[j].form)));
        sides[original] = placements.get(pages[index].ref).sides[original];
        sides[translation] = restoreSide(doc, spread.sides[translation], spread.height);
        labels.original(i, count++);
        pairs.push({ original:main.original, translation:count, supplement:true });
      } else {
        verify(!extras);
        const pair = {};
        for (const side of first ? [translation,original] : [original,translation]) {
          sides[side] = restoreSide(doc, spread.sides[side], spread.height);
          if (side === original) {
            labels.original(i, count++, nested);
            pair.original = count;
          } else {
            labels.translation(i+1, count++, 1);
            pair.translation = count;
          }
        }
        pairs.push(pair);
      }
      const placement = { sides, center:spread.center, original };
      placements.set(spread.page.ref, placement);
      restoreAnnotations(spread.page, placement, !!extra, implicitSides);
      if (i%8 === 7 && typeof Zotero !== "undefined" && Zotero.Promise?.delay) await Zotero.Promise.delay(0);
    }
    moveDestinations(doc, placements, implicitSides);
    for (let i = pages.length-1; i >= 0; i--) doc.removePage(i);
    labels.finish();
    globalThis.FulltextReaderLinks?.layout(doc, columns ? null : "D");
    doc.catalog.set(name("PageLayout"), name("OneColumn"));
    await prune(doc);
    progress(2*pages.length, 2*pages.length);
    verify(doc.getPageCount() === count && FulltextPDF.pageLabels(doc).isPaired());
    return { pairs, columns };
  }

  // A separate, memory-only input for the reader's own reference detector.
  // Never save this projection to the attachment. Keep bookmarks, forms and
  // startup actions out of the scan, and retain the named destination tree.
  async function originalView(bytes, pairs, check = () => {}, bibliography) {
    check();
    const doc = await PDFLib.PDFDocument.load(bytes, {
      updateMetadata: false, parseSpeed: PDFLib.ParseSpeeds.Fast
    });
    check();
    if (!pairs) {
      const source = await restore(doc, false, check);
      verify(!source.columns);
      pairs = source.pairs;
    }
    const indices = pairs.filter(pair => !pair.supplement).map(pair => pair.original - 1);
    verify(indices.length > 0 && indices.length <= 100 && indices.every((n,i) =>
      Number.isInteger(n) && n >= 0 && n < doc.getPageCount() && (!i || n > indices[i-1])));
    const labels = FulltextPDF.pageLabels(doc);
    indices.forEach((n, i) => labels.original(n, i));
    // Resolve the selected handles before removing pages. PDF-lib can
    // retain a cached getPages() array in the old alternating order.
    if(bibliography && typeof FulltextDestinations!=="undefined" && typeof FulltextLinks!=="undefined"){
      try { bibliography(FulltextDestinations.temporary(doc,indices.map(n=>doc.getPage(n)),FulltextLinks)); }
      catch { /* Malformed optional destinations must not block the original scan. */ }
    }
    const keep = new Set(indices);
    for (let i = doc.getPageCount() - 1; i >= 0; --i) {
      if (!keep.has(i)) doc.removePage(i);
    }
    labels.finish();
    check();
    verify(doc.getPageCount() === indices.length);
    for (const field of ["OpenAction","AA","AcroForm","PageMode","Outlines","Metadata","PageLayout"]) {
      doc.catalog.delete(name(field));
    }
    const names = doc.catalog.lookupMaybe(name("Names"), PDFLib.PDFDict);
    if (names) {
      for (const key of names.keys()) if (key !== name("Dests")) names.delete(key);
    }
    await prune(doc);
    check();
    return doc.save({ updateFieldAppearances: false, objectsPerTick: 180 });
  }

  return { compose, restore, originalView };
})();
