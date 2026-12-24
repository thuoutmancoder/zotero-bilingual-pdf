"""Offline deployment check. Run with the included interpreter; no PDF or API key."""
import argparse
import base64
import hashlib
from io import BytesIO
import json
import platform
import time
import re
from pathlib import Path
import struct
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PYTHON = HERE / ("python/bin/python3.12" if sys.platform == "darwin" else "python/python.exe")


def verify_files():
    info = json.loads((HERE / "platform.json").read_bytes())
    machine = platform.machine().lower()
    arch = {"x86_64": "x64", "amd64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(machine)
    host = {"darwin": "macos", "win32": "windows"}.get(sys.platform)
    if not arch or not host or f"{host}-{arch}" != info.get("platform") or sys.maxsize < 2**32:
        raise RuntimeError("Platform mismatch. Select the archive for your operating system and CPU.")
    if host == "windows":
        import ctypes
        for name in ("msvcp140.dll", "msvcp140_1.dll"):
            try:
                ctypes.WinDLL(name, winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
            except OSError as exc:
                raise RuntimeError(f"Microsoft Visual C++ v14 runtime ({arch}) is missing. "
                                   f"See https://aka.ms/vc14/vc_redist.{arch}.exe") from exc
    elif host == "macos":
        minimum = (14, 0) if arch == "arm64" else (13, 4)
        if tuple(map(int, platform.mac_ver()[0].split(".")[:2])) < minimum:
            raise RuntimeError("This kit requires macOS %d.%d or later." % minimum)
    if (info.get("schema") != 1 or info.get("engine") != "onnx" or info.get("device") != "CPU"):
        raise ValueError("Invalid CPU package manifest")
    required = [PYTHON, HERE / "SFB-Structure.py", ROOT / "vision.py", ROOT / "worker.py"]
    required.extend(HERE / f for f in ("backend.py", "formula.py", "lines.py", "row_review.py", "models.json"))
    required.extend(HERE / "models" / n for n in ("layout.onnx", "det.onnx", "rec.onnx", "characters.json",
                                                   "formula-encoder.onnx", "formula-step.onnx", "formula.json"))
    for path in required:
        if not path.is_file() or path.is_symlink():
            raise FileNotFoundError("Missing file: " + path.relative_to(ROOT).as_posix())
    if not Path(sys.executable).samefile(PYTHON):
        raise RuntimeError("Use the bundled Python executable next to this script.")
    return info


def verify_hashes():
    manifest = ROOT / "SHA256SUMS.txt"
    seen = set()
    for row in manifest.read_text("utf-8").splitlines():
        digest, name = row.split("  ", 1)
        path = (ROOT / name).resolve()
        if (not path.is_relative_to(ROOT) or not path.is_file() or path.relative_to(ROOT).as_posix() != name
                or name in seen or not re.fullmatch("[a-f0-9]{64}", digest)):
            raise ValueError("Invalid or missing file: " + name)
        with path.open("rb") as inp:
            if hashlib.file_digest(inp, "sha256").hexdigest() != digest:
                raise ValueError("Checksum mismatch: " + name)
        seen.add(name)
    if not {"structure/SFB-Structure.py", "structure/platform.json", "worker.py", "vision.py",
            "structure/models.json","structure/row_review.py","structure/check.py"} <= seen:
        raise ValueError("Empty manifest")
    for f in ROOT.glob("*.py"):
        if f.is_symlink() or f.relative_to(ROOT).as_posix() not in seen:
            raise ValueError("Unlisted module. Extract the package into a new directory.")
    for f in HERE.rglob("*"):
        if f.name.startswith("._") or f.suffix.lower() not in {".py", ".pyd", ".dll", ".exe", ".so", ".dylib", ".pth"}:
            continue
        if f.is_symlink() or f.relative_to(ROOT).as_posix() not in seen:
            raise ValueError("Unlisted runtime file. Extract the package into a new directory.")
    print(f"OK  SHA256: {len(seen)} files", flush=True)


def test_page():
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new("RGB", (960, 1080), "white")
    draw = ImageDraw.Draw(image)
    def font(size):
        # Use the copy of Aileron in this pinned version of Pillow. Test output
        # must not vary with OS language, optional fonts or user font settings.
        return ImageFont.load_default(size=size)
    draw.text((54, 42), "Magnetic properties of materials", fill="black", font=font(41))
    for x in (54, 520):
        for i in range(20):
            draw.text((x, 141 + i * 33), ("The magnetic response of iron" if i % 2 else "Particles were measured at 300 K."),
                      fill="black", font=font(21))
    draw.text((344, 897), "E = m c  +  V", fill="black", font=font(42))
    data = BytesIO()
    image.save(data, format="PNG")
    return base64.b64encode(data.getvalue())


def exercise():
    frame = test_page()
    hints = json.dumps([[.34, .81, .65, .91]], separators=(",", ":")).encode("ascii")
    payload = b"L" + frame + b"\nS" + hints + b"\t" + frame + b"\n"
    proc = subprocess.run([str(PYTHON), "-I", "-B", "-u", str(HERE/"SFB-Structure.py"), "CPU"],
                          cwd=HERE, input=payload, capture_output=True, timeout=240)
    if proc.returncode:
        # Reporting only the exit status avoids leaking local file paths.
        raise RuntimeError(f"Worker exited ({proc.returncode}). Check the runtime, OS and CPU architecture.")
    data = BytesIO(proc.stdout)
    for full in (False, True):
        raw = data.read(4)
        if len(raw) != 4:
            raise RuntimeError("No reply. Check Python and model files.")
        n, = struct.unpack("<I", raw)
        if not 2 <= n <= 1_500_000:
            raise ValueError("Invalid reply size")
        reply = json.loads(data.read(n))
        if reply.get("error"):
            raise RuntimeError("Parser: " + str(reply["error"]))
        if reply.get("device") != "CPU" or reply.get("engine") != "onnx":
            raise RuntimeError("The CPU-only worker is required.")
        if not reply.get("regions"):
            raise RuntimeError("No layout detected on the test page.")
        if not full:
            print(f"OK  layout={reply['device']}  regions={len(reply['regions'])}", flush=True)
            continue
        pp = reply["structure"]
        if pp.get("warnings"):
            raise RuntimeError("Incomplete inference: " + str(pp["warnings"])[:50])
        if not any(str(v[1]).strip() for v in pp["formulas"]):
            raise RuntimeError("Formula model returned no candidates on the self-test.")
        if not any("magnetic" in row[2].lower() for row in pp["rows"]):
            raise RuntimeError("No magnetic test word in OCR response.")
        devices = {"layout": reply["device"], **pp["devices"]}
        print("OK  detection={det}  recognition={rec}  formula={formula}".format(**devices))
        print(f"OK  lines={len(pp['rows'])}  detected_formulas={len(pp['formulas'])}")
        if set(devices) != {"layout","det","rec","formula"} or set(devices.values()) != {"CPU"}:
            raise RuntimeError("Unexpected inference device")
    if data.read(1):
        raise ValueError("Unexpected trailing response bytes")
    texts = ["".join(row[2].lower().split()) for row in pp["rows"]]
    expressions = ["".join(row[1].split()) for row in pp["formulas"]]
    numeric = sum("particles" in text and "300k" in text for text in texts)
    numeric_rows = sum("particles" in text for text in texts)
    correct = numeric == numeric_rows == 20
    formula_ok = any(re.sub(r"[{}]", "", t) == "E=mc+V" for t in expressions)
    text_ok = sum("themagneticresponseofiron" in t for t in texts) == 20
    columns_ok = all(sum(("300k" in "".join(row[2].lower().split()) and
                          (row[0][0] < .48) == is_left) for row in pp["rows"]) == 10 for is_left in (True, False))
    fingerprint = hashlib.sha256(json.dumps([sorted(texts), sorted(expressions)],
                                           ensure_ascii=True).encode()).hexdigest()
    return {"devices": devices, "regions": len(reply["regions"]), "rows": len(texts),
            "formulaCandidates": len(expressions), "numberChecks": numeric, "numberLines": numeric_rows,
            "numbersOK": correct, "sampleFormula": expressions[0][:120], "sampleDigest": fingerprint,
            "formulaOK": formula_ok, "textOK": text_ok, "columnsOK": columns_ok}


def save_report(report):
    dest = ROOT / "Results"
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    if dest.is_symlink() or dest.resolve().parent != ROOT:
        raise ValueError("Invalid report directory")
    stamp = time.strftime("%Y%m%d-%H%M%S")
    f = dest / ("CPU-Check-" + stamp + ".json")
    with f.open("x", encoding="utf8") as out:
        json.dump(report, out, ensure_ascii=False, indent=2)
    content = [
        "双语全文翻译 " + report["version"] + "　CPU 本地识别自检",
        "",
        "运行环境　" + report["platform"] + " · ONNX CPU",
        "文件核验　" + ("通过" if report["verified"] else "未请求"),
        f"版面区域　{report['regions']} 个",
        f"正文识别　{report['rows']} 行",
        f"数值核对　20 行含 300 K 的样稿中，读对 {report['numberChecks']} 行",
        f"公式候选　{report['formulaCandidates']} 个，首个结果为 {report['sampleFormula']}",
        f"含首次加载共 {report['seconds']:.1f} 秒，仅代表本次自检",
        "",
        "样稿通过。" if report["ok"] else "请复核以下有差异的项目。",
        "　".join(label + ("✓" if report[key] else "有差异") for label, key in
                 [("双栏", "columnsOK"),("文字", "textOK"),("数值", "numbersOK"),("公式", "formulaOK")]),
        "版面、文字检测与识别、公式编码与解码均使用 CPU。",
        "本次只检查本地识别，正式论文的公式和上下标仍需与原文核对。",
    ]
    with f.with_suffix(".txt").open("x", encoding="utf-8-sig") as out:
        out.write("\n".join(content)+"\n")
    print("Report:", f.with_suffix(".txt").relative_to(ROOT), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("device", choices=("CPU",), nargs="?", default="CPU")
    parser.add_argument("--verify", action="store_true", help="check installed files against SHA256SUMS.txt")
    parser.add_argument("--report", action="store_true", help="write a local text and JSON result")
    args = parser.parse_args()
    info = verify_files()
    print("Checking", info["platform"], info["engine"], info["version"], info["device"], flush=True)
    if args.verify:
        verify_hashes()
    start = time.monotonic()
    result = exercise()
    report = {**info, **result, "seconds": round(time.monotonic()-start, 2),
              "verified": args.verify, "ok": all(result[k] for k in
                    ("numbersOK","textOK","columnsOK","formulaOK"))}
    if args.report:
        save_report(report)
    print("PASS" if report["ok"] else "REVIEW", "300 K: %d/20" % result["numberChecks"],
          "   time: %.2fs" % report["seconds"])
    if not report["ok"]:
        raise SystemExit(2)


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf8", errors="replace")
        main()
    except Exception as exc:
        print("FAIL ", str(exc)[:340], file=sys.stderr)
        sys.exit(1)
