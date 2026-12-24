/* global TesseractCore, importScripts */
// Only bundled code and bundled model bytes enter this worker. No PDF paths,
// authentication, provider settings or network requests are needed.
"use strict";

let core, engine;
async function initialize({ wasm, model }) {
  importScripts("vendor/ocr/tesseract-core-lstm.js");
  core = await TesseractCore({ wasmBinary: new Uint8Array(wasm), print() {}, printErr() {} });
  core.FS.writeFile("/eng.traineddata", new Uint8Array(model));
  engine = new core.TessBaseAPI();
  if (engine.Init("/", "eng", 1) !== 0) throw Error("model");
  engine.SetVariable("user_defined_dpi", "300");
  engine.SetVariable("classify_enable_learning", "0");
}

function recognize({ pixels, width, height, dpi, mode }) {
  const len = width * height;
  if (!engine || !Number.isInteger(len) || len < 1 || len > 16000000 || pixels.byteLength !== len * 4) {
    throw Error("bitmap");
  }
  const rgba = new Uint8Array(pixels);
  const addr = core._malloc(len);
  if (!addr) throw Error("memory");
  try {
    const heap = core.HEAPU8;
    for (let i=0,j=0; i<len; i++,j+=4) heap[addr+i] = (77*rgba[j]+150*rgba[j+1]+29*rgba[j+2]) >> 8;
    engine.SetPageSegMode(mode === "line" ? 7 : mode === "block" ? 6 : 3);
    engine.SetVariable("user_defined_dpi", String(dpi));
    engine.SetImage(addr, width, height, 1, width);
    engine.SetSourceResolution(dpi);
    if (engine.Recognize(0) !== 0) throw Error("recognize");
    return engine.GetTSVText(0);
  } finally {
    engine.Clear();
    core._free(addr);
  }
}
self.onmessage = async event => {
  const d = event.data;
  try {
    if (d.wasm) await initialize(d);
    self.postMessage({ result: d.wasm ? "ready" : recognize(d) });
  } catch (e) {
    self.postMessage({ failure: String(e).slice(0,180) });
  }
};
