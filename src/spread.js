/* global PDFLib, FulltextPDF, FulltextSlices, Zotero */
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

  function moveDestinations(doc, placements) {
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
      const place = placements.get(object.get(0));
      const type = String(object.get(1));
      if (place && types.has(type)) {
        const { page, bounds } = place;
        if (place.identity) {
          object.set(0, page.ref);
          return;
        }
        const [, , left, top, zoom, high] = readNumbers(object);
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
          destination = [name("FitR"), ...rectangle(matrix, [left, top, zoom, high])];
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

  async function embed(doc, source, embeddings) {
    let embedded = embeddings.get(source.page);
    if (source.page.node.Contents() && !embedded) {
      embedded = await doc.embedPage(source.page, source.box, source.matrix);
      embeddings.set(source.page, embedded);
    }
    return embedded;
  }

  async function placeFrame(doc, page, view, x, height, placements, embeddings) {
    const { source, width, height: h } = view;
    const y = height - h;
    const embedded = await embed(doc, source, embeddings);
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
        const key = page.node.newXObject("Panel", view.refs?.[i] || embedded.ref);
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
    if (!placements.has(source.page.ref)) placements.set(source.page.ref, place);
    FulltextPDF.copyPageAnnotations(doc, source.page, page, annotation => {
      const rect = readNumbers(annotation.lookupMaybe(name("Rect"), PDFLib.PDFArray));
      const region = rect.length === 4 ? locate(place, (rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2) : place;
      transformAnnotation(annotation, region);
    });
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
    const frames = originals.map(frame), placements = new Map(), embeddings = new Map();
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
            const embedded = await embed(doc, view.source, embeddings);
            if (embedded) view.refs = await FulltextSlices.split(doc, embedded, view.pieces);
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
        await placeFrame(doc, page, left, 0, height, placements, embeddings);
        await placeFrame(doc, page, right, left.width + gutter, height, placements, embeddings);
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
          await placeFrame(doc, page, view, 0, view.height, placements, embeddings);
        }
        if (kind === "mono" && !supplement) {
          const target = placements.get(src.page.ref) || { page, identity: true };
          placements.set(frames[original - 1].page.ref, target);
        }
        labels.original((kind === "mono" && !supplement ? original : n) - 1, output.length);
        output.push(page);
      }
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
    doc.catalog.set(name("PageLayout"), name("OneColumn"));
    await prune(doc);
    return doc;
  }

  return { compose };
})();
