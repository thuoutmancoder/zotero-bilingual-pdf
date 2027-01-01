const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const tick = () => new Promise(resolve => setImmediate(resolve));
function scheduler() {
  const prefs = new Map();
  const context = vm.createContext({
    pref:(k,v)=>prefs.set(k.split(".").at(-1),v),
    Zotero:{Prefs:{get:k=>prefs.get(k.split(".").at(-1))}},
    ChromeUtils:{importESModule:()=>({setTimeout,clearTimeout})}
  });
  for (const name of ["prefs","scheduler"])
    vm.runInContext(fs.readFileSync(path.join(__dirname,"../src/"+name+".js"),"utf8"),context);
  return {S:context.FulltextScheduler,prefs};
}
function job() {
  const j={cancelled:false,report(){},check(){if(j.cancelled)throw Error("取消");}};
  return j;
}
test("document limit defaults to one, clamps invalid preferences and applies across callers", async()=>{
  const {S,prefs}=scheduler();
  assert.equal(S.documentLimit(),1);
  for(const [value,expected] of [[0,1],[11,10],[3.5,1],[undefined,1],[3,3]]){
    prefs.set("maxConcurrentDocuments",value);
    assert.equal(S.documentLimit(),expected);
  }
  const jobs=Array.from({length:6},job),started=[];
  const ready=jobs.map((j,i)=>S.enter(j).then(()=>started.push(i)));
  await tick();assert.deepEqual(started,[0,1,2]);
  S.cancel(jobs[3]);await assert.rejects(ready[3],/取消/);
  S.leave(jobs[3]);await tick();assert.equal(started.length,3);
  S.cancel(jobs[0]);await tick();assert.equal(started.length,3);
  S.leave(jobs[0]);await ready[4];assert.deepEqual(started,[0,1,2,4]);
  S.close();await assert.rejects(ready[5],/取消/);
  assert.ok(jobs[1].cancelled && jobs[2].cancelled && jobs[4].cancelled);
});
test("shared printing, Tesseract and publishing are exclusive and recover after an error",async()=>{
  const {S}=scheduler();
  for(const lane of [S.print,S.ocr,S.publish,S.openReader]){
    const order=[], a=job(),b=job(),c=job();
    let finish;
    const p=lane(a.check,async()=>{order.push(1);await new Promise(r=>finish=r);throw Error("device");});
    const q=lane(b.check,()=>order.push(2)),r=lane(c.check,()=>order.push(3));
    await tick();S.cancel(b);await assert.rejects(q,/取消/);
    assert.deepEqual(order,[1]);
    finish();await assert.rejects(p,/device/);await r;
    assert.deepEqual(order,[1,3]);
  }
});
test("queued requests rotate between PDFs and use the combined budget",async()=>{
  const {S,prefs}=scheduler();
  prefs.set("requestLimit",1);
  const order=[];
  let finish;
  const lock=S.request(()=>new Promise(r=>finish=r),()=>{},1);
  const requests=[1,1,1,2,2,3].map(id=>S.request(()=>order.push(id),()=>{},id));
  await tick();finish();await lock;await Promise.all(requests);
  assert.deepEqual(order,[1,2,3,1,2,1]);
});
test("a lone CPU client reuses one slot after successes and failures",async()=>{
  const {S}=scheduler(), slots=[];
  for(const fail of [false,false,true,false,true,false]){
    const next=S.inference(()=>{},async slot=>{
      slots.push(slot);
      if(fail)throw Error("deadline");
    });
    if(fail)await assert.rejects(next,/deadline/);
    else await next;
  }
  assert.deepEqual(slots,[0,0,0,0,0,0]);
});
test("local inference does not interleave replies on one pipe or start ten model instances",async()=>{
  const {S}=scheduler(),slots=new Set();
  let peak=0;
  const ids=Array.from({length:30},(_,i)=>i);
  const results=await Promise.all(ids.map(i=>S.inference(()=>{},async slot=>{
    assert.ok(!slots.has(slot));slots.add(slot);peak=Math.max(peak,slots.size);
    await tick();if(i%3===0)await tick();
    slots.delete(slot);return i;
  })));
  assert.equal(peak,2);assert.deepEqual(results,ids);
});
