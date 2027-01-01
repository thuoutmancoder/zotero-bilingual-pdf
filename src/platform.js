/* global Zotero, Services, Cc, Ci, IOUtils, ChromeUtils */
"use strict";

// The add-on is all JS/WASM. The optional worker is native and must match
// the operating system, even when the Zotero process itself runs emulated.
var FulltextPlatform = (() => {
  const english = !!globalThis.FulltextLocale?.en;
  const KIT_VERSION = "2.8.0";
  const labels = {
    "windows-arm64": "Windows ARM64", "windows-x64": "Windows x64",
    "macos-arm64": english ? "macOS · Apple silicon" : "macOS · Apple 芯片", "macos-x64": "macOS · Intel"
  };
  const engines = { onnx: "ONNX CPU", paddle: english ? "PP-StructureV3 (CPU compatibility)" : "PP-StructureV3（CPU 兼容）" };
  function architecture(value) {
    if (/(?:aarch64|arm64)/i.test(value)) return "arm64";
    if (/(?:x86[_-]64|amd64|x64)/i.test(value)) return "x64";
    if (/^(?:i[3-6]86|x86|arm)(?:-|$)/i.test(value)) return "32";
    return "";
  }
  function current() {
    let os, abi, arch;
    try { os = Services.appinfo.OS; abi = Services.appinfo.XPCOMABI; } catch {}
    if (!os) os = Zotero.isMac ? "Darwin" : Zotero.isWin ? "WINNT" : "";
    const kind = os === "Darwin" ? "macos" : os === "WINNT" ? "windows" : "other";
    const process = architecture(abi);
    try { arch = architecture(Services.sysinfo.getProperty("arch")); } catch {}
    if (kind === "windows") {
      // WOW64 exposes the native architecture separately.
      try {
        const env = Cc["@mozilla.org/process/environment;1"].getService(Ci.nsIEnvironment);
        if ([env.get("PROCESSOR_ARCHITEW6432"),env.get("PROCESSOR_ARCHITECTURE")]
              .some(id => architecture(id) === "arm64")) arch = "arm64";
      } catch {}
      // x64 emulation on Windows on ARM can mask both process environment
      // variables. Read only the system architecture (no machine identifier).
      if (arch !== "arm64" && process !== "arm64") {
        try {
          const {WindowsRegistry} = ChromeUtils.importESModule("resource://gre/modules/WindowsRegistry.sys.mjs");
          const cpu = WindowsRegistry.readRegKey(Ci.nsIWindowsRegKey.ROOT_KEY_LOCAL_MACHINE,
            "SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment","PROCESSOR_ARCHITECTURE");
          if (architecture(cpu) === "arm64") arch = "arm64";
        } catch {}
      }
    } else if (kind === "macos") {
      try { if (Services.sysinfo.getProperty("rosettaStatus") === true) arch = "arm64"; } catch {}
    }
    const native = arch === "arm64" || process === "arm64" ? "arm64" : arch || process;
    const id = kind + "-" + native;
    let oldX64 = false;
    if (id === "windows-x64") {
      try { oldX64 = Services.sysinfo.getProperty("hasSSE4_2") === false; } catch {}
    }
    return { kind, id, arch:native, process, oldX64, label:labels[id] ||
      (kind === "macos" ? "macOS" : kind === "windows" ? "Windows" : english ? "This system" : "当前系统") };
  }

  function location(path, host = current()) {
    if (typeof path !== "string" || path.length > 4096 || /[\x00-\x1f\x7f]/.test(path)) return;
    const win = host.kind === "windows";
    if (win ? !/^[a-z]:\\[^:"*?<>|/]+\\SFB-Structure\.py$/i.test(path) :
        host.kind !== "macos" || !/^\/(?!\/)[^\\]+\/SFB-Structure\.py$/.test(path)) return;
    const sep = win ? "\\" : "/";
    const parts = path.split(sep).slice(1);
    if (parts.some(part => !part || part === ".." || part === "." ||
        win && (/[. ]$/.test(part) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)))) return;
    const base = path.slice(0,path.lastIndexOf(sep)+1);
    return {
      command: base + (win ? "python\\python.exe" : "python/bin/python3.12"),
      metadata: base + "platform.json"
    };
  }

  function platformError(host, kit) {
    const expected = labels[host.id];
    if (!expected) return "暂未识别到受支持的 64 位平台，请使用内置 OCR。";
    if (kit !== host.id) return english ? "This kit is for " + (labels[kit] || "a different platform") + ". Choose the " + expected + " kit." :
      "已选组件适用于 " + (labels[kit] || "其他平台") + "，请改选 " + expected + " 的识别包。";
    return "";
  }

  async function resolve(path, host = current()) {
    const where = location(path, host);
    if (!where || !await IOUtils.exists(path)) throw Error("未找到识别组件，请选择完整解压到本机的识别包文件夹。");
    let engine, kit, legacy = false, version;
    if (await IOUtils.exists(where.metadata)) {
      let info;
      try {
        if ((await IOUtils.stat(where.metadata)).size > 1024) throw Error();
        info = JSON.parse(await IOUtils.readUTF8(where.metadata));
        if (info?.schema !== 1 || typeof info.engine !== "string" || !Object.hasOwn(engines, info.engine) ||
            typeof info.platform !== "string" || typeof info.version !== "string" ||
            (Object.hasOwn(info, "device") && info.device !== "CPU") ||
            !Object.hasOwn(labels, info.platform) || !/^\d+\.\d+\.\d+$/.test(info.version)) throw Error();
      } catch { throw Error("识别包的平台信息损坏，请重新解压完整目录。"); }
      ({engine,platform:kit,version} = info);
    } else {
      legacy = true;
      engine = "paddle";
      kit = "windows-x64";
      if (host.kind !== "windows") throw Error("缺少平台信息，请完整解压适用于此 Mac 的识别包。");
    }
    const error = platformError(host,kit);
    if (error) throw Error(error);
    if (host.oldX64 && !legacy)
      throw Error("处理器未报告 SSE4.2 支持。请使用内置 OCR 和快速或智能模式。");
    if (engine === "paddle" && !["windows-x64","macos-arm64"].includes(host.id))
      throw Error("此平台请使用对应的 ONNX 识别包。");
    if (!await IOUtils.exists(where.command)) throw Error("缺少配套的 Python，请重新解压完整目录。");
    return { ...where, engine, kit, version, legacy:legacy || engine === "paddle",
      name:engines[engine] + (version ? " " + version : "") };
  }

  // The picker only examines the selected folder, its structure/ directory,
  // or the exact platform package nested by an archive extractor.
  function archive(host = current()) {
    return labels[host.id] && !host.oldX64
      ? "zotero-bilingual-pdf-onnx-" + host.id + "-" + KIT_VERSION + (host.kind === "windows" ? ".zip" : ".tar.gz")
      : "";
  }

  async function findKit(folder, host = current()) {
    const name = archive(host);
    if (!name) throw Error(host.oldX64 ? "处理器未报告 SSE4.2 支持。请使用内置 OCR 和快速或智能模式。" :
      "暂未识别到受支持的 64 位平台，请使用内置 OCR。");
    const sep = host.kind === "windows" ? "\\" : "/";
    const root = String(folder || "").replace(/[\\/]$/, "");
    const stem = name.replace(/\.(?:zip|tar\.gz)$/, "");
    const kitRoot = "ZBPDF-" + host.id + "-" + KIT_VERSION;
    const segments = root.split(sep);
    const leaf = segments.at(-1)?.toLowerCase() || "";
    const entries = [[root,"structure"],[root],[root,kitRoot,"structure"],[root,stem,"structure"]];
    if (leaf === "structure") entries.unshift([root]);
    else if ((leaf === "python" || leaf === "models") && segments.at(-2)?.toLowerCase() === "structure") {
      entries.unshift([segments.slice(0, -1).join(sep)]);
    }
    const checkEntry = async entry => {
      const path = [...entry,"SFB-Structure.py"].join(sep);
      const where = location(path,host);
      if (!where || !await IOUtils.exists(path)) return "";
      if (!await IOUtils.exists(where.metadata)) throw Error("缺少平台信息，请重新完整解压识别包。");
      await resolve(path,host);
      return path;
    };
    for (const entry of entries) {
      const found = await checkEntry(entry);
      if (found) return found;
    }
    if (root && typeof IOUtils.getChildren === "function") {
      let children = [];
      try { children = await IOUtils.getChildren(root); } catch {}
      const pattern = /^(?:ZBPDF(?:-|$)|zotero-bilingual-pdf-|Mac-Apple|Windows-x64)/i;
      const candidates = children
        .filter(c => typeof c === "string" && pattern.test(c.split(sep).pop() || ""))
        .sort((a, b) => {
          const am = a.toLowerCase().includes(host.id) ? 1 : 0;
          const bm = b.toLowerCase().includes(host.id) ? 1 : 0;
          return bm - am || b.localeCompare(a);
        })
        .slice(0, 32);
      let mismatch = null;
      for (const child of candidates) {
        try {
          const found = await checkEntry([child.replace(/[\\/]$/, ""), "structure"]);
          if (found) return found;
        } catch (err) {
          mismatch ??= err;
        }
      }
      if (mismatch) throw mismatch;
    }
    throw Error("未找到识别包。请选择完整解压后的识别包文件夹。");
  }

  // Keep a single resident model on ARM and Mac. This is independent from
  // both the document queue and the number of simultaneous HTTP requests.
  function singleWorker() {
    const host = current();
    if (host.id !== "windows-x64") return true;
    try { return Number(Services.sysinfo.getProperty("memsize")) < 12 * 1024**3; }
    catch { return false; }
  }

  return {current, location, resolve, archive, findKit, singleWorker};
})();
