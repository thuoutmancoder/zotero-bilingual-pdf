"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function providerEnv() {
  const prefs = {};
  const logins = new Map();
  const win = { URL };
  const ctx = vm.createContext({
    TextEncoder,
    TextDecoder,
    URL,
    Ci: { nsILoginInfo: {} },
    Cc: {
      "@mozilla.org/login-manager/loginInfo;1": {
        createInstance: () => ({
          init(origin, _submit, httpRealm, username, password) {
            Object.assign(this, { origin, httpRealm, username, password });
          }
        })
      }
    },
    Services: {
      logins: {
        async searchLoginsAsync({ origin, httpRealm }) {
          return [...logins.values()].filter(e => e.origin === origin && e.httpRealm === httpRealm);
        },
        async addLoginAsync(entry) { logins.set(entry.httpRealm, entry); },
        async modifyLoginAsync(old, entry) { logins.set(entry.httpRealm, entry); },
        async removeLoginAsync(old) { logins.delete(old.httpRealm); }
      }
    },
    Zotero: {
      getMainWindow: () => win,
      Prefs: {
        get: k => prefs[k],
        set: (k, v) => { prefs[k] = v; },
        clear: k => { delete prefs[k]; }
      }
    },
    FulltextScheduler: { timeout: () => 30000 }
  });
  for (const name of ["science", "math-document", "scientific-spans", "fonts", "inline-math", "text", "vision", "providers"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "../src", name + ".js"), "utf8"), ctx, { filename: name + ".js" });
  }
  return { ctx, prefs, logins, P: ctx.FulltextProviders, V: ctx.FulltextVision };
}

test("DeepSeek provider is pre-configured with official endpoint and deepseek-flash while preserving OpenAI", async () => {
  const { P, V, prefs } = providerEnv();
  const opts = P.ui.options();
  assert.equal(opts.inactive, true);
  assert.equal(opts.selected, "deepseek");
  assert.equal(opts.providers.length, 8);
  assert.equal(opts.providers[0][0], "deepseek");
  assert.equal(opts.providers[1][0], "openai");

  const preview = await P.ui.preview("deepseek");
  assert.equal(preview.url, "https://api.deepseek.com/chat/completions");
  assert.equal(preview.modelValue, "deepseek-flash");
  assert.equal(preview.key, true);
  assert.equal(preview.hasKey, false);
  assert.equal(preview.visual, true);
  assert.equal(V.supported("deepseek"), true);

  await assert.rejects(
    P.ui.save("deepseek", { url: "", key: "", model: "", region: "", from: "auto", to: "zh-CN" }),
    /API 密钥/
  );

  // Blank URL and model fall back to official defaults when API key is provided.
  await P.ui.save("deepseek", { url: "", key: "sk-test-only", model: "", region: "", from: "auto", to: "zh-CN" });
  assert.equal(prefs["bilingualPDF.provider"], "deepseek");
  const saved = await P.ui.preview("deepseek");
  assert.equal(saved.url, "https://api.deepseek.com/chat/completions");
  assert.equal(saved.modelValue, "deepseek-flash");
  assert.equal(saved.hasKey, true);

  // Root and /v1 URLs normalize to /chat/completions.
  for (const [base, expected] of [
    ["https://api.deepseek.com", "https://api.deepseek.com/chat/completions"],
    ["https://api.deepseek.com/v1", "https://api.deepseek.com/v1/chat/completions"]
  ]) {
    const normalized = P._test.checkConfig("deepseek", {
      url: base, key: "sk-test-only", model: "deepseek-flash", region: "", from: "auto", to: "zh-CN"
    });
    assert.equal(normalized.url, expected);
  }

  // Thinking disabled option and JSON response format for batch & review requests.
  const cfg = { url: "https://api.deepseek.com/chat/completions", key: "sk-test-only", model: "deepseek-flash", from: "auto", to: "zh-CN" };
  const single = P._test.build("deepseek", cfg, "Iron is magnetic.", { disableThinking: true });
  assert.equal(single.body.thinking?.type, "disabled");
  const batch = P._test.buildBatch("deepseek", cfg, [{ id: 0, text: "Iron is magnetic." }], { disableThinking: true });
  assert.equal(batch.body.thinking?.type, "disabled");
  assert.equal(batch.body.response_format?.type, "json_object");
  const review = P._test.buildReview("deepseek", cfg, { source: "Iron.", translation: "铁。" }, [], true);
  assert.equal(review.body.thinking?.type, "disabled");
  assert.equal(review.body.response_format?.type, "json_object");

  // OpenAI compatible profile stays independent and does not inherit DeepSeek's key or URL.
  const oa = await P.ui.preview("openai");
  assert.equal(oa.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(oa.hasKey, false);
  const conn = await P.connect(1);
  assert.equal(conn.options.service, "builtin-deepseek");
  assert.equal(conn.formulaFiles, null);
});

function platformEnv(os = "Darwin", abi = "aarch64-gcc3") {
  const files = new Map();
  const dirs = new Map();
  const context = vm.createContext({
    TextEncoder,
    URL,
    Cc: { "@mozilla.org/process/environment;1": { getService: () => ({ get: () => "" }) } },
    Ci: {},
    Services: { appinfo: { OS: os, XPCOMABI: abi }, sysinfo: { getProperty: () => undefined } },
    IOUtils: {
      exists: async p => files.has(p),
      stat: async p => ({ size: files.get(p)?.length || 0 }),
      readUTF8: async p => files.get(p),
      getChildren: async dir => dirs.get(dir) || []
    },
    Zotero: {
      Prefs: { get: () => undefined, set() {}, clear() {} },
      getMainWindow: () => ({
        URL,
        document: {
          createElementNS: () => ({
            getContext: () => ({ fillRect() {}, fillText() {} }),
            toDataURL: () => "data:image/jpeg;base64,T0s="
          })
        }
      })
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../src/platform.js"), "utf8"), context, { filename: "platform.js" });
  const P = context.FulltextPlatform;
  function installKit(scriptPath, platformId = P.current().id) {
    files.set(scriptPath, "");
    const { command, metadata } = P.location(scriptPath);
    files.set(command, "");
    files.set(metadata, JSON.stringify({ schema: 1, engine: "onnx", platform: platformId, version: "2.8.0", device: "CPU" }));
    return scriptPath;
  }
  return { context, P, files, dirs, installKit };
}

test("findKit resolves wrapper folders, multiple versions, structure/, and nested python/ or models/ on macOS and Windows", async () => {
  const mac = platformEnv("Darwin", "aarch64-gcc3");
  const outer = "/Users/researcher/Downloads/zotero-bilingual-pdf-macos-arm64-trial-4.0.6";
  const v405 = outer + "/ZBPDF-Trial-macos-arm64-4.0.5";
  const v406 = outer + "/ZBPDF-Trial-macos-arm64-4.0.6";
  const script405 = mac.installKit(v405 + "/structure/SFB-Structure.py", "macos-arm64");
  const script406 = mac.installKit(v406 + "/structure/SFB-Structure.py", "macos-arm64");
  mac.dirs.set(outer, [v405, v406]);
  assert.equal(await mac.P.findKit(outer), script406);
  assert.notEqual(script405, script406);
  assert.equal(await mac.P.findKit(v406), script406);
  assert.equal(await mac.P.findKit(v406 + "/structure"), script406);
  assert.equal(await mac.P.findKit(v406 + "/structure/python"), script406);
  assert.equal(await mac.P.findKit(v406 + "/structure/models"), script406);

  const wrongOuter = "/Users/researcher/Downloads/wrong";
  const wrongChild = wrongOuter + "/ZBPDF-Trial-windows-x64-4.0.6";
  mac.installKit(wrongChild + "/structure/SFB-Structure.py", "windows-x64");
  mac.dirs.set(wrongOuter, [wrongChild]);
  await assert.rejects(mac.P.findKit(wrongOuter), /改选/);

  const win = platformEnv("WINNT", "x86_64-msvc");
  const winOuter = "D:\\ZBPDF\\Mac-Apple-or-Win";
  const winChild = winOuter + "\\ZBPDF-windows-x64-2.8.0";
  const winScript = win.installKit(winChild + "\\structure\\SFB-Structure.py", "windows-x64");
  win.dirs.set(winOuter, [winChild]);
  assert.equal(await win.P.findKit(winOuter), winScript);
});

test("macOS launch failure reports xattr guidance while preserving DEADLINE_EXCEEDED timeouts", async () => {
  const { context, installKit } = platformEnv("Darwin", "aarch64-gcc3");
  const scriptPath = "/Users/researcher/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.6/structure/SFB-Structure.py";
  installKit(scriptPath, "macos-arm64");
  let mode = "exit";
  context.ChromeUtils = {
    importESModule: () => ({
      Subprocess: {
        call: async () => ({
          kill: async () => {},
          stderr: { readString: async () => "" },
          stdin: { write: async () => {} },
          stdout: {
            readUint32: async () => {
              if (mode === "timeout") {
                const err = new Error("timeout");
                err.code = "DEADLINE_EXCEEDED";
                throw err;
              }
              throw new Error("EOF");
            },
            readJSON: async () => ({})
          }
        })
      }
    })
  };
  context.FulltextScheduler = {
    bounded: async work => work(() => {}),
    inference: async (check, work) => { check(); return work(0); }
  };
  context.FulltextOCR = { raster: async () => "data:image/jpeg;base64,AA==" };
  context.FulltextAI = { needsStructure: () => true, equationBoxes: () => [], regions: x => x, attachStructure() {} };
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../src/ai-service.js"), "utf8"), context, { filename: "ai-service.js" });

  const job = { ocr: { mode: "hybrid", dpi: 300 }, check() {}, report() {} };
  const origResolve = context.FulltextPlatform.resolve;
  context.Zotero.Prefs.get = k => k === "bilingualPDF.structureWorker" ? scriptPath : true;
  assert.equal(typeof origResolve, "function");

  await assert.rejects(context.FulltextAIService.ui.testStructure(), /xattr -dr com\.apple\.quarantine/);
  mode = "timeout";
  await assert.rejects(context.FulltextAIService.ui.testStructure(), err => err.code === "DEADLINE_EXCEEDED");
  context.FulltextAIService.close();
  void job;
});
