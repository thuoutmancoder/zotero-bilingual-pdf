"""On-device integration check of a staged XPI. Uses a new, private, offline Zotero profile."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import mkdtemp
import time
from zipfile import ZipFile, ZIP_DEFLATED

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import isolated

EXTENSION = "zotero-bilingual-pdf@local.zotero"
FIXTURE = "format-fixture@local.zotero"
OUTPUTS = ("Dual", "Mono", "Spread", "ColumnDual", "ColumnMono", "ColumnSpread")
CONVERSIONS = ("RestoredDual", "RestoredColumnDual", "RoundTripColumnSpread")


def sha(p):
    with p.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest()


def default_app():
    if sys.platform == "darwin":
        choices = [Path("/Applications"), Path.home()/"Applications"]
        apps = [d / "Zotero.app/Contents/MacOS/zotero" for d in choices]
    elif sys.platform == "win32":
        apps = [Path(os.environ.get("ProgramFiles", "C:\\Program Files"))/"Zotero/zotero.exe"]
    else:
        raise RuntimeError("Use Windows or macOS")
    for app in apps:
        if app.is_file():
            return app
    raise FileNotFoundError("未找到 Zotero。请先安装，或用 --app 指定程序路径。")


def stage(parent, kit, package, sample, enable_worker, locale="zh-CN"):
    if not all(p.is_file() and not p.is_symlink() for p in (package, sample)):
        raise RuntimeError("请先完整解压试用包。")
    with ZipFile(package) as z:
        manifest = json.loads(z.read("manifest.json"))
        if manifest["applications"]["zotero"]["id"] != EXTENSION or z.testzip():
            raise ValueError("请选择匹配的通用安装包。")
    if enable_worker:
        meta = json.loads((kit/"structure/platform.json").read_bytes())
        pin = HERE/"kit-version.txt"
        if not pin.is_file():
            pin = HERE.parent/"local-ai/portable/VERSION"
        if (pin.read_text("ascii").strip() != meta["version"] or meta.get("engine") != "onnx" or
                meta.get("device") != "CPU" or not (kit/"structure/SFB-Structure.py").is_file()):
            raise ValueError("请使用版本对应的完整识别包。")
    parent.mkdir(parents=True, exist_ok=True)
    if parent.is_symlink():
        raise ValueError("请改用本机普通文件夹。")
    root = Path(mkdtemp(prefix="check-", dir=parent.resolve()))
    for name in ("profile/extensions", "data", "tmp", "cache"):
        (root/name).mkdir(parents=True)
    profile = root/"profile"
    ext = profile/"extensions"
    shutil.copyfile(package, ext/(EXTENSION+".xpi"))
    shutil.copyfile(sample, root/"source.pdf")
    opts = isolated.options(root)
    opts.update({"intl.locale.requested": locale, "extensions.zotero.fulltextFixture.locale": locale})
    if enable_worker:
        opts["extensions.zotero.fulltextFixture.testWorker"] = str(kit/"structure/SFB-Structure.py")
    isolated.write(profile, opts)
    with ZipFile(ext/(FIXTURE+".xpi"), "w", ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps({"manifest_version": 2, "name": "Local acceptance fixture",
                  "version": "1", "applications": {"zotero": {"id": FIXTURE, "strict_min_version": "10.0",
                  "strict_max_version": "11.*", "update_url": "https://updates.invalid/fixture.json"}}}))
        z.writestr("bootstrap.js", (HERE/"fixture-api.js").read_bytes()+b"\n"+(HERE/"smoke.js").read_bytes())
    return root


def launch(app, root, timeout=750):
    if not app.is_absolute() or app.name.lower() not in {"zotero", "zotero.exe"} or not app.is_file():
        raise FileNotFoundError("请用 --app 指定 Zotero 程序的绝对路径。")
    for p in [root, root/"profile", root/"data", root/"tmp", root/"cache"]:
        if not p.is_dir() or p.is_symlink() or p.resolve() != p:
            raise RuntimeError("测试目录已变化。")
    env = os.environ.copy()
    env.update(TMPDIR=str(root/"tmp"), TMP=str(root/"tmp"), TEMP=str(root/"tmp"), MOZ_NO_REMOTE="1")
    extra = {}
    if os.name == "nt":
        env["LOCALAPPDATA"] = str(root/"cache")
        startup = subprocess.STARTUPINFO()
        startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startup.wShowWindow = subprocess.SW_HIDE
        extra["startupinfo"] = startup
    cmd = [str(app), "-no-remote", "-headless", "-profile", str(root/"profile"), "-datadir", str(root/"data")]
    proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            cwd=root, env=env, **extra)
    deadline = time.monotonic()+timeout
    stage_name = ""
    while proc.poll() is None:
        if time.monotonic() > deadline:
            # Bound only the child created by this command, never look up or
            # close other processes by their application name.
            proc.terminate()
            raise TimeoutError(f"验收超时，阶段 {stage_name}。请核对运行权限。")
        try:
            stage = json.loads((root/"stage.json").read_bytes())
            step = stage["stage"] if "stage" in stage else f"{len(stage.get('done', []))} completed"
            if step != stage_name:
                print("·", step, flush=True)
                stage_name = step
        except (OSError, ValueError, KeyError):
            pass
        time.sleep(.5)
    if not (root/"result.json").is_file():
        raise RuntimeError("未取得验收结果。确认 Zotero 能正常打开，再检查版本和系统权限。")
    return json.loads((root/"result.json").read_bytes())


def summary(root, report, package, requested):
    hashes = {}
    for name in OUTPUTS + CONVERSIONS:
        file = root/(name+".pdf")
        if file.exists():
            with file.open("rb") as src:
                if src.read(5) == b"%PDF-" and file.stat().st_size > 1200:
                    hashes[name] = sha(file)
    conversions = {name:hashes.pop(name) for name in CONVERSIONS if name in hashes}
    success = bool(report.get("ok") and report.get("unchanged") and report.get("searchMatches") == [1,1,1]
                   and len(hashes)==len(OUTPUTS) and (not requested or (report.get("worker","").startswith("ONNX CPU ") and ("可用" in report["worker"] or "passed" in report["worker"])))
                   and report.get("convertedSplit")==1 and len(report.get("restored", []))==2
                   and len(conversions)==len(CONVERSIONS))
    # Include just this compact report if submitting feedback. The real stage
    # log, synthetic outputs and temporary profile remain in the test folder.
    return {"ok":success, "locale":report.get("locale"), "setup":report.get("setup"), "meter":report.get("meter"), "zotero": report.get("zotero"), "platform":report.get("platform"),
            "xpi":sha(package), "stage": report.get("stage"), "recognition":report.get("worker"),
            "fonts":report.get("fonts",{}).get("resolved"), "outputs":hashes,
            "sourcePreserved":report.get("unchanged"), "searchMatches":report.get("searchMatches"),
            "convertedSplit":report.get("convertedSplit"), "restored":report.get("restored"),
            "conversions":conversions}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", type=Path, help="Absolute path to Zotero executable")
    parser.add_argument("--kit",type=Path,default=HERE.parent)
    parser.add_argument("--xpi",type=Path)
    parser.add_argument("--source",type=Path,default=HERE/"source.pdf")
    parser.add_argument("--out",type=Path,default=HERE.parent/"Results")
    parser.add_argument("--locale",choices=["zh-CN","en-US"],default="zh-CN")
    parser.add_argument("--skip-worker",action="store_true")
    args=parser.parse_args()
    app=args.app or default_app()
    kit=args.kit.resolve()
    if args.xpi:
        package=args.xpi
    else:
        packages=list(kit.glob("zotero-bilingual-pdf-*.xpi"))
        if len(packages)!=1:
            raise ValueError("需保留试用包内唯一的通用 XPI。")
        package=packages[0]
    requested=not args.skip_worker
    root=stage(args.out,kit,package,args.source,requested,args.locale)
    print("将在独立测试配置中打开 Zotero。只使用内附的两页样稿和预设译文。",flush=True)
    print("验收文件夹",root,flush=True)
    result=summary(root,launch(app,root),package,requested)
    (root/"Summary.json").write_text(json.dumps(result,ensure_ascii=False,indent=2),"utf8")
    if not result["ok"]:
        print("未通过。请查看 Summary.json 中的阶段和本机 result.json 中的错误。",flush=True)
        return 1
    print("PASS",result["platform"],result["zotero"],"六种输出、原文保护、搜索及转换均通过。")
    if result["recognition"]:
        print(result["recognition"])
    print("请打开 Spread.pdf 查看并排样稿。仅 Summary.json 适合分享用于反馈。")
    return 0


if __name__=="__main__":
    try:
        sys.stdout.reconfigure(encoding="utf8",errors="replace")
        sys.exit(main())
    except Exception as exc:
        print("FAIL",str(exc)[:235])
        sys.exit(1)
