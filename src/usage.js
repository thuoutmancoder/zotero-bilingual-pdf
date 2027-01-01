/* global Zotero, TextEncoder */
"use strict";

// Count HTTP attempts at the send boundary. No document text, titles,
// request bodies, credentials or endpoints belong in these records.
var FulltextUsage = (() => {
  let serial = 0;
  const groups = ["translation", "retry", "review", "formula", "vision", "test"];
  const empty = () => ({requests:0, pending:0, failed:0, sent:0, received:0});
  const fresh = () => ({
    total:empty(), local:empty(), recent:[],
    categories:Object.fromEntries(groups.map(k=>[k,empty()]))
  });
  let session = fresh();
  const active = new Set();
  const encoder = new TextEncoder();

  function bytes(data) {
    if (data == null) return 0;
    if (typeof data === "string") return encoder.encode(data).byteLength;
    if (Number.isFinite(data.byteLength)) return data.byteLength;
    if (Number.isFinite(data.size)) return data.size;
    return encoder.encode(JSON.stringify(data)).byteLength;
  }
  function endpoint(url) {
    try {
      const address = new (Zotero.getMainWindow().URL)(url);
      const host = address.hostname.toLowerCase().replace(/\.$/, "");
      // A private LAN address is not the same as in-process loopback.
      return {local:/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\])$/.test(host),
        query:address.search.slice(1)};
    } catch { return {local:false,query:""}; }
  }

  function documentMeter() {
    const job = {id:++serial, ...empty()};
    active.add(job);
    return job;
  }
  function closeDocument(job) {
    if (!active.delete(job) || !job.requests) return;
    // Keep the private counter until any last abort event has settled.
    session.recent.unshift(job);
    session.recent.length = Math.min(12,session.recent.length);
  }
  function clear() {
    // Drop late replies to requests from the previous interval. A job may
    // still send new requests after a reset, which count in the new interval.
    session = fresh();
    for (const job of active) Object.assign(job,empty());
  }
  function snapshot() {
    return JSON.parse(JSON.stringify({...session, active:[...active]}));
  }

  function begin(xhr, url, method, body, kind="translation", job) {
    const epoch = session;
    const {local,query} = endpoint(url);
    let sent=0;
    try { sent=bytes(body) + (method === "GET" ? bytes(query) : 0); } catch { /* counting must not block translation */ }
    const counters = [session.total, session.categories[groups.includes(kind) ? kind : "translation"]];
    if (local) counters.push(session.local);
    if (active.has(job)) counters.push(job);
    for (const row of counters) {
      row.requests++;
      row.pending++;
      row.sent += sent;
    }
    let loaded = 0, ended = false;
    try { xhr.onprogress = e => { if (Number.isFinite(e.loaded) && e.loaded > 0) loaded = e.loaded; }; } catch {}
    return (ok,event) => {
      if (ended || session !== epoch) return;
      ended = true;
      let received = Number.isFinite(event?.loaded) && event.loaded > 0 ? event.loaded : loaded;
      if (!received) {
        // Some channels don't expose progress for JSON. Count a UTF-8
        // serialization then. The UI states that byte counts are estimates.
        try { received = bytes(xhr.response); } catch {}
      }
      for (const row of counters) {
        row.pending--;
        row.received += received;
        if (!ok) row.failed++;
      }
    };
  }
  function format(n) {
    if (n < 1024) return n + " B";
    let unit = 0;
    while (n >= 1024 && unit < 3) { unit++; n /= 1024; }
    return n.toFixed(n < 10 ? 2 : 1) + " " + ["B","KiB","MiB","GiB"][unit];
  }
  return {begin,documentMeter,closeDocument,format,ui:{snapshot,clear,format}};
})();
