"""Build offline, redistributable OCR kits from pinned standalone Python, wheels and ONNX models."""
import argparse
import base64
import csv
import gzip
from hashlib import file_digest, sha256
from io import BytesIO, StringIO
import json
from pathlib import Path, PurePosixPath
import re
import stat
import tarfile
import unicodedata
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from native import check_links, inspect

HERE = Path(__file__).resolve().parent
LOCAL = HERE.parent
ROOT = LOCAL.parent
VERSION = (HERE / "VERSION").read_text("ascii").strip()
TRIAL_VERSION = json.loads((ROOT / "src/manifest.json").read_bytes())["version"]
RUNTIMES = json.loads((HERE / "runtimes.json").read_bytes())
MODELS = json.loads((HERE / "models.json").read_bytes())
SCRIPTS = ("SFB-Structure.py", "backend.py", "formula.py", "lines.py", "row_review.py", "check.py", "models.json")
BASE = "structure/"
RETAIN = {"numpy/_core/tests/__init__.py", "numpy/_core/tests/_natype.py"}


def filename(platform):
    ext = ".tar.gz" if platform.startswith("macos-") else ".zip"
    return f"zotero-bilingual-pdf-onnx-{platform}-{VERSION}" + ext


def name_checked(name):
    posix = PurePosixPath(name)
    if (posix.is_absolute() or not posix.parts or posix.as_posix() != name
            or re.search(r'[:"\\<>?|*\x00-\x1f\x7f]', name)
            or any(p.endswith((" ", ".")) or re.fullmatch(r"(aux|prn|con|nul|com\d|lpt\d)(\..*)?", p, re.I)
                   for p in posix.parts)):
        raise ValueError(f"Unsafe or ambiguous path {name!r}")
    return posix


def encode(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def input_file(directory, name, digest, size=None):
    file = directory / name_checked(name)
    if file.is_symlink() or not file.resolve().is_relative_to(directory.resolve()):
        raise ValueError("Input outside of source tree " + name)
    with file.open("rb") as f:
        if (size is not None and file.stat().st_size != size) or file_digest(f, "sha256").hexdigest() != digest:
            raise ValueError("Input hash mismatch " + name)
    return file


def runtime_files(archive, platform):
    win = platform.startswith("windows-")
    with tarfile.open(archive, "r|gz") as src:
        for entry in src:
            if entry.isdir() or entry.issym():
                continue  # Only bin/* aliases, manpage and pkg-config aliases in these locked builds.
            n = entry.name
            p = name_checked(n)
            if not entry.isfile() or p.parts[0] != "python":
                raise ValueError("Non-regular runtime member " + n)
            if "site-packages" in p.parts or any(part in {"ensurepip", "idlelib", "tkinter", "turtledemo",
                    "venv", "test", "tests", "__pycache__"} for part in p.parts):
                continue
            if p.suffix in {".pyc", ".pyo", ".exe", ".bat"} and n != "python/python.exe":
                continue
            if p.name.startswith(("_tkinter.", "tcl", "tk8", "tk9")):
                continue
            if win:
                if p.parts[1] in ("include", "libs", "Scripts", "tcl"):
                    continue
                # CPython's Windows ARM64 bundle includes a redundant *x64*
                # vcruntime140_1.dll. No ARM64 import table refers to it.
                if platform == "windows-arm64" and n == "python/vcruntime140_1.dll":
                    continue
            elif not (n == "python/bin/python3.12" or n == "python/lib/libpython3.12.dylib" or
                      n.startswith("python/lib/python3.12/") or "license" in n.lower()):
                continue
            yield BASE + n, src.extractfile(entry).read()


def wheel_files(wheel, platform):
    """Install wheel import files without running wheel code or accepting unrelated launchers."""
    site = BASE + ("python/Lib/site-packages/" if platform.startswith("windows") else "python/lib/python3.12/site-packages/")
    with ZipFile(wheel) as z:
        listing = [p for p in z.namelist() if p.endswith(".dist-info/RECORD") and p.count("/")==1]
        if len(listing) != 1:
            raise ValueError(f"Unexpected package format {wheel.name}")
        record, = listing
        out = StringIO()
        writer = csv.writer(out, lineterminator="\n")
        for entry in sorted(z.infolist(), key=lambda m: m.filename):
            if entry.is_dir() or entry.filename == record:
                continue
            n = entry.filename
            p = name_checked(n)
            if stat.S_ISLNK(entry.external_attr >> 16):
                raise ValueError("Wheel symlink: " + n)
            if p.parts[0].endswith(".data"):
                if p.parts[1] not in {"purelib", "platlib"}:
                    continue
                n = "/".join(p.parts[2:])
                p = name_checked(n)
            if n not in RETAIN and set(p.parts) & {"tests", "test", "__pycache__", ".git"}:
                continue
            if p.suffix.lower() in {".pyc", ".pyo", ".exe", ".pfx", ".p12", ".pickle", ".pkl", ".pdf", ".url"}:
                continue
            if p.name in {"INSTALLER", "REQUESTED", "direct_url.json"}:
                continue
            data = z.read(entry)
            digest = "sha256=" + base64.urlsafe_b64encode(sha256(data).digest()).decode().rstrip("=")
            writer.writerow((n, digest, len(data)))
            yield site + n, data
        writer.writerow((record, "", ""))
        yield site + record, out.getvalue().encode()


def support_files(platform):
    pinned = RUNTIMES[platform]
    yield BASE + "platform.json", encode(dict(schema=1, platform=platform, version=VERSION, engine="onnx", device="CPU"))
    yield BASE + "sources.json", encode(pinned)
    for name in SCRIPTS:
        yield BASE + name, (HERE / name).read_bytes()
    for name in ("vision.py", "worker.py"):
        yield name, (LOCAL / name).read_bytes()
    yield "NOTICE.md", (HERE / "NOTICE.md").read_bytes()
    # The kit is an immutable release. The current extension's setup guide
    # can change independently without altering a single byte of the kit.
    yield "使用说明.md", (HERE / f"使用说明-{VERSION}.md").read_bytes()
    yield "项目权利说明.md", (ROOT / "RIGHTS.md").read_bytes()
    yield "Apache-2.0.txt", (ROOT / "src/vendor/ocr/LICENSE").read_bytes()
    launcher = "SelfCheck.command" if platform.startswith("macos") else "SelfCheck.cmd"
    data = (HERE / launcher).read_text("utf8")
    if launcher.endswith(".cmd"):
        data = data.replace("\n", "\r\n")
    yield launcher, data.encode()


def assets(platform, downloads, models):
    yield from support_files(platform)
    for item in RUNTIMES[platform]:
        src = input_file(downloads, item["name"], item["sha256"], item["size"])
        if src.name.endswith(".whl"):
            yield from wheel_files(src, platform)
        elif src.name.endswith(".tar.gz"):
            yield from runtime_files(src, platform)
        else:
            raise ValueError("Unsupported package type")
    for name, digest in sorted(MODELS.items()):
        yield BASE + "models/" + name, input_file(models, name, digest).read_bytes()


def archive_root(platform, trial=False):
    return f"ZBPDF-Trial-{platform}-{TRIAL_VERSION}" if trial else f"ZBPDF-{platform}-{VERSION}"


def executable(name):
    return name == BASE + "python/bin/python3.12" or name in {"SelfCheck.command", "CheckPlugin.command"}


def pack(platform, sources, target, *, trial=None):
    hashes, binaries, seen = {}, {}, set()
    prefix = archive_root(platform, trial is not None) + "/"
    def contents():
        for name, data in sources:
            full = prefix + name
            name_checked(full)
            key = unicodedata.normalize("NFD", name).casefold()
            if key in seen or name == "SHA256SUMS.txt":
                raise ValueError("Duplicate entry: " + name)
            seen.add(key)
            native = inspect(name, data, platform)
            if native:
                binaries[name] = native
            hashes[name] = sha256(data).hexdigest()
            yield full, data, 0o755 if executable(name) else 0o644
        if platform.startswith("macos-"):
            check_links(binaries)
            if platform.endswith("arm64") and not all(f[3] for f in binaries.values()):
                raise ValueError("Missing Apple Silicon binary signature header")
        if len(binaries) < 4:
            raise ValueError("Incomplete runtime")
        receipt = "".join(f"{v}  {k}\n" for k, v in sorted(hashes.items()))
        yield prefix + "SHA256SUMS.txt", receipt.encode(), 0o644
    tmp = target.with_name(target.name + ".part")
    if platform.startswith("macos-"):
        with tmp.open("wb") as f, gzip.GzipFile(filename="", fileobj=f, mode="wb", mtime=0,
                compresslevel=3) as g, tarfile.open(fileobj=g, mode="w|", format=tarfile.PAX_FORMAT) as out:
            for name, data, mode in contents():
                info = tarfile.TarInfo(name)
                info.size, info.mode, info.mtime = len(data), mode, 1735689600
                out.addfile(info, BytesIO(data))
    else:
        with ZipFile(tmp, "w") as out:
            for name, data, mode in contents():
                info = ZipInfo(name)
                info.create_system = 3
                info.external_attr = (0o100000 | mode) << 16
                out.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=3)
    total = verify(tmp, platform, trial=trial)
    tmp.replace(target)
    with target.open("rb") as inp:
        print(target.name, {"expanded": total, "members": len(hashes)+1, "native": len(binaries),
              "min": max(v[0] for v in binaries.values()), "sha256":file_digest(inp, "sha256").hexdigest()}, flush=True)


def verify(path, platform, *, trial=None):
    prefix = archive_root(platform, trial is not None) + "/"
    def members():
        if platform.startswith("macos-"):
            with tarfile.open(path, "r|gz") as t:
                for entry in t:
                    if not entry.isfile() or entry.mode != (0o755 if executable(entry.name[len(prefix):]) else 0o644):
                        raise ValueError("Invalid macOS member " + entry.name)
                    yield entry.name, t.extractfile(entry).read()
        else:
            with ZipFile(path) as z:
                for entry in z.infolist():
                    if not stat.S_ISREG(entry.external_attr >> 16):
                        raise ValueError("Non-file archive member")
                    yield entry.filename, z.read(entry)
    manifest, hashes, seen, native = None, {}, set(), {}
    total = 0
    expected = dict(support_files(platform))
    if trial:
        expected.update(trial)
    for full, data in members():
        name_checked(full)
        key = unicodedata.normalize("NFD", full).casefold()
        if not full.startswith(prefix) or key in seen or manifest is not None:
            raise ValueError("Invalid archive or duplicate entry: " + full)
        seen.add(key)
        name = full[len(prefix):]
        total += len(data)
        if name == "SHA256SUMS.txt":
            manifest = data.decode("utf8")
            continue
        hashes[name] = sha256(data).hexdigest()
        if name in expected and data != expected.pop(name):
            raise ValueError("Stale or incorrect payload: " + name)
        info = inspect(name, data, platform)
        if info:
            native[name] = info
    if expected or manifest != "".join(f"{v}  {k}\n" for k, v in sorted(hashes.items())):
        raise ValueError("Missing fields or bad hashes")
    inputs = {BASE+"models/"+k:v for k,v in MODELS.items()}
    if any(hashes.get(k) != v for k,v in inputs.items()):
        raise ValueError("Missing or invalid models")
    if platform.startswith("macos-"):
        check_links(native)
    elif BASE+"python/python.exe" not in native:
        raise ValueError("Missing python.exe")
    if platform == "macos-arm64" and not all(f[3] for f in native.values()):
        raise ValueError("Missing Apple Silicon binary signature header")
    if not all(any(module in p.lower() for p in native) for module in
               ("_multiarray_umath", "onnxruntime_pybind11_state", "_imaging")):
        raise ValueError("Missing native modules")
    return total


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--downloads", type=Path, default=HERE/"downloads")
    parser.add_argument("--models", type=Path, default=HERE/"models")
    parser.add_argument("--out", type=Path, default=ROOT/"output")
    parser.add_argument("--platform", choices=sorted(RUNTIMES), action="append")
    parser.add_argument("--verify", action="store_true", help="check existing kits only")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    for platform in args.platform or RUNTIMES:
        target = args.out/filename(platform)
        if args.verify:
            print(target.name, verify(target, platform))
        else:
            pack(platform, assets(platform, args.downloads, args.models), target)


if __name__ == "__main__":
    main()
