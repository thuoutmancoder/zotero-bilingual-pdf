/* global Zotero, ChromeUtils, FulltextPlatform */
"use strict";

// All windows and batches share the same document and HTTP budgets. Each
// document owns its private preview. Shared devices are scheduled separately.
var FulltextScheduler = (() => {
  const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  const pref = (key, fallback, min, max) => {
    const n = Zotero.Prefs.get("bilingualPDF." + key);
    return Number.isInteger(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const limit = () => pref("requestLimit", 10, 1, 100);
  const documentLimit = () => pref("maxConcurrentDocuments", 1, 1, 10);
  const timeout = () => pref("requestTimeout", 60, 5, 300) * 1000;
  const queue = [], active = new Set(), waiting = new Map(), running = new Set();
  const lanes = [];
  let stopped = false;

  function drain() {
    if (stopped) return;
    while (queue.length && active.size < documentLimit()) {
      const e = queue.shift();
      try { e.job.check(); } catch (err) { e.reject(err); continue; }
      active.add(e.job);
      e.resolve();
    }
    for (const [index, e] of queue.entries()) {
      try { e.job.report(globalThis.FulltextLocale?.en ? "Active documents " + active.size + " · Queue position " + (index + 1) + "…" :
        "正在处理 " + active.size + " 篇，当前排队第 " + (index + 1) + " 篇…", 0); } catch {}
    }
  }
  function enter(job) {
    return new Promise((resolve, reject) => {
      if (stopped) return reject(new Error("翻译已取消。"));
      queue.push({ job, resolve, reject });
      drain();
    });
  }
  function leave(job) {
    active.delete(job);
    drain();
  }
  function cancel(job) {
    job.cancelled = true;
    const i = queue.findIndex(e => e.job === job);
    if (i >= 0) queue.splice(i, 1)[0].reject(new Error("翻译已取消。"));
    for (const pending of [...lanes, ...waiting.values()]) {
      for (let j = pending.length - 1; j >= 0; j--) {
        try { pending[j].check(); }
        catch (err) { pending.splice(j,1)[0].reject(err); }
      }
    }
    drain();
  }

  // A slot belongs to exactly one operation until all of its I/O settles.
  // Only start device timeouts once admitted, never while waiting for a slot.
  function lane(count = 1) {
    const pending = [], busy = Array(count).fill(false);
    lanes.push(pending);
    function next() {
      while (!stopped && pending.length) {
        const slot = busy.indexOf(false);
        if (slot < 0) return;
        const op = pending.shift();
        busy[slot] = true;
        // Release before the caller can enqueue its next frame or retry.
        // Otherwise a sequential caller can spuriously load another model.
        Promise.resolve().then(() => { op.check(); return op.work(slot); })
          .finally(() => { busy[slot] = false; next(); }).then(op.resolve, op.reject);
      }
    }
    return (check, work) => new Promise((resolve, reject) => {
      if (stopped) return reject(new Error("翻译已取消。"));
      pending.push({check,work,resolve,reject});
      next();
    });
  }
  const print = lane(), publish = lane(), openReader = lane(), ocr = lane();
  let devices;
  function inference(check, work) {
    devices ??= lane(typeof FulltextPlatform !== "undefined" && FulltextPlatform.singleWorker() ? 1 : 2);
    return devices(check, work);
  }

  // A hard deadline also bounds third-party promises which never settle.
  // Native requests register an abort function. Late responses are ignored.
  function bounded(start, ms, check = () => {}) {
    return new Promise((resolve, reject) => {
      let timer, tick, cancel, ended = false;
      function finish(f, value, abort = false) {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        clearTimeout(tick);
        if (abort) { try { cancel?.(); } catch {} }
        f(value);
      }
      const poll = () => {
        try { check(); } catch (e) { finish(reject, e, true); return; }
        tick = setTimeout(poll, 300);
      };
      timer = setTimeout(() => {
        const error = new Error("请求超时");
        error.code = "DEADLINE_EXCEEDED";
        finish(reject, error, true);
      }, ms);
      poll();
      if (!ended) Promise.resolve().then(() => start(fn => { cancel = fn; }))
        .then(v => finish(resolve, v), e => finish(reject, e));
    });
  }
  // A reader preview waits for the library's item cache. When a batch
  // starts as the library is opening, await that promise once, BEFORE
  // mounting any browsers or exporting source PDFs. A failed load must
  // not strand a pool of ten empty readers in their individual retries.
  const libraryLoads=new WeakMap();
  async function ready(library,check) {
    check();
    if (!library?.waitForDataLoad || library.getDataLoaded?.("item")) return;
    let task=libraryLoads.get(library);
    if (!task) {
      task=Promise.resolve(Zotero.initializationPromise).then(()=>library.waitForDataLoad("item"));
      libraryLoads.set(library,task);
      const release=()=>{if (libraryLoads.get(library)===task) libraryLoads.delete(library);};
      task.then(release,release);
    }
    try { await bounded(()=>task,60000,check); }
    catch {
      check();
      if (libraryLoads.get(library)===task) libraryLoads.delete(library);
      throw new Error("文库条目尚未加载完成。请等文库就绪后重新翻译。");
    }
    check();
  }
  function pump() {
    while (!stopped && waiting.size && running.size < limit()) {
      // Rotate documents after each request so a large first PDF cannot
      // occupy the entire backlog ahead of later documents.
      const [owner, tasks] = waiting.entries().next().value;
      waiting.delete(owner);
      const task = tasks.shift();
      if (tasks.length) waiting.set(owner,tasks);
      if (!task) continue;
      try { task.check(); } catch (e) { task.reject(e); continue; }
      running.add(task);
      Promise.resolve().then(task.doWork).then(task.resolve, task.reject)
        .finally(() => { running.delete(task); pump(); });
    }
  }
  function request(doWork, check, itemID) {
    return new Promise((resolve, reject) => {
      if (stopped) return reject(new Error("翻译已取消。"));
      if (!waiting.has(itemID)) waiting.set(itemID, []);
      waiting.get(itemID).push({ doWork, check, resolve, reject });
      pump();
    });
  }
  function close() {
    stopped = true;
    for (const job of active) job.cancelled = true;
    for (const pending of [queue, ...lanes, ...waiting.values()]) {
      for (const task of pending.splice(0)) task.reject(new Error("翻译已取消。"));
    }
    waiting.clear();
  }
  return { enter, leave, cancel, close, request, bounded, ready, limit, timeout, documentLimit,
    print, publish, openReader, ocr, inference };
})();
