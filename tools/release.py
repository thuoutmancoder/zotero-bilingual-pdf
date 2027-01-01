"""Prepare an offline release directory. Never uses a VCS or uploads files."""
import argparse
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build
from tools import guide

VERSION = build.VERSION
KIT_VERSION = (ROOT / "local-ai/portable/VERSION").read_text("ascii").strip()
SLUG = "zotero-bilingual-pdf"
NAME = f"{SLUG}-{VERSION}"
KIT = f"{SLUG}-onnx-windows-x64-{KIT_VERSION}.zip"
PLATFORMS = ("windows-x64", "windows-arm64", "macos-arm64", "macos-x64")
NATIVE = {f"{SLUG}-onnx-{item}-{KIT_VERSION}" + (".zip" if item.startswith("windows") else ".tar.gz"): item
          for item in PLATFORMS}
RECOGNITION = set(NATIVE)
RECEIPT = ROOT/"tools/kits.json"

PROJECT = """
.gitattributes .gitignore README.md README.en.md RIGHTS.md THIRD_PARTY.md SUPPORT.md build.py
.github/ISSUE_TEMPLATE/problem.md .github/ISSUE_TEMPLATE/question.md .github/PULL_REQUEST_TEMPLATE.md
docs/使用指南.md docs/User-Guide.md docs/发布与验收.md docs/维护流程.md preview/bilingual.png
tools/verify_release.py
tools/guide.py tools/bookmark_guide.py tools/release.py tools/kits.json
tools/CheckPlugin.cmd tools/CheckPlugin.command tools/trial.py tools/Mac试用.md tools/Windows试用.md
local-ai/worker.py local-ai/vision.py
local-ai/portable/VERSION local-ai/portable/使用说明.md local-ai/portable/使用说明-2.8.0.md
local-ai/portable/NOTICE.md local-ai/portable/SFB-Structure.py
local-ai/portable/SelfCheck.cmd local-ai/portable/SelfCheck.command local-ai/portable/check.py
local-ai/portable/backend.py local-ai/portable/bundle_portable.py local-ai/portable/convert.py
local-ai/portable/inputs.json local-ai/portable/fetch.py
local-ai/portable/formula.py local-ai/portable/lines.py local-ai/portable/models.json
local-ai/portable/native.py local-ai/portable/runtimes.json local-ai/portable/row_review.py
""".split()
TESTS = """
audit_exports.py audit_reactions.py batch-smoke.js comparison.cjs editorial.cjs
fixture-api.js fonts.cjs formula-evidence.cjs formula-ink.cjs line-breaker.cjs local-services.py math-document.cjs ocr_fixture.py ocr-smoke.js
outputs.cjs paragraphs.cjs parallel_fixture.py parallel-smoke.js prepare.py presentation.cjs print-boundaries.cjs reader-links.cjs
printed-math.cjs quality.cjs queue-smoke.js reactions.cjs recognition.cjs regressions.cjs
retained.cjs run-qa.ps1 scan-evidence.cjs scheduling.cjs science.cjs services-smoke.js side-tables.cjs smoke.js standalone.cjs v404-regressions.cjs v405-regressions.cjs v406-regressions.cjs verification.cjs verify.py vision.cjs
test_release.py test_portable.py test_audit.py platform.cjs international.cjs desktop_check.py isolated.py synthetic.py
fixtures/bitmap-geometry.json fixtures/display-geometry.json fixtures/display-math.json
fixtures/font-radicals.json fixtures/print-math.json fixtures/reaction-geometry.json fixtures/scientific-gold.json
""".split()
SENSITIVE = re.compile(
    r"""(?ix)
    (?: [a-z]:[\\/]+(?:users|documents\ and\ settings)[\\/]
      | [\\/]Zotero[\\/]storage[\\/][a-z0-9]{8}[\\/]
      | (?:^|[^\w])(?:sk-[a-z0-9_-]{20,}|gh[pousr]_[a-z0-9]{20,}|github_pat_[\w]{30,})
      | -----BEGIN\ (?:RSA\ |EC\ |OPENSSH\ )?PRIVATE\ KEY-----
      | [\w.+-]+@(?:gmail|outlook|hotmail|qq|163|126|yahoo)\.(?:com|cn)\b
      | \b(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*['"][a-z0-9.+/_-]{20,}['"]
    )""", re.MULTILINE,
)


def digest(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def safe_file(name):
    posix = PurePosixPath(name)
    p = ROOT / posix
    if (not name or name != posix.as_posix() or posix.is_absolute() or ".." in posix.parts
            or re.search(r"[\\:\0\r\n]", name) or not p.is_file() or p.is_symlink()
            or p.resolve() != p or not p.resolve().is_relative_to(ROOT)):
        raise ValueError(f"Unexpected release input: {name}")
    return p.read_bytes()


def check_text(name, text):
    if SENSITIVE.search(text) or str(ROOT).casefold() in text.casefold():
        raise ValueError(f"Check for private data or local paths: {name}")


def check_docs(files):
    for name, data in files.items():
        if not name.endswith(".md") or name.startswith("src/vendor/"):
            continue
        text = data.decode("utf-8")
        for url in re.findall(r"\]\(([^)]+)\)", text):
            if url.startswith(("https://", "#")):
                continue
            target = (ROOT / Path(name).parent / url.partition("#")[0]).resolve()
            if not target.is_relative_to(ROOT) or target.relative_to(ROOT).as_posix() not in files:
                raise ValueError(f"Broken document link in {name}: {url}")


def sources():
    files = {"src/" + k: v for k, v in build.read_sources().items()}
    paths = [*PROJECT, *("tests/" + t for t in TESTS),
             *(f"docs/images/{img}.png" for img in guide.IMAGES + guide.EN_IMAGES)]
    if len(set(p.casefold() for p in paths)) != len(paths):
        raise ValueError("Duplicate source path")
    tests = {f.relative_to(ROOT / "tests").as_posix() for f in (ROOT / "tests").rglob("*")
             if f.is_file() and f.suffix in {".cjs", ".js", ".py", ".ps1", ".json"}
             and "__pycache__" not in f.parts}
    if tests != set(TESTS):
        raise ValueError("Review the test-file allowlist before release")
    for name in paths:
        files[name] = safe_file(name)
    for name, payload in files.items():
        if name.startswith("src/vendor/") or name.endswith(".png"):
            continue
        check_text(name, payload.decode("utf-8-sig"))
    check_docs(files)
    return dict(sorted(files.items()))


class GuideChecks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.images, self.ids, self.refs = 0, set(), set()

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag in {"script", "iframe", "object", "embed", "link", "form", "base"}:
            raise ValueError("Active or external content in offline guide")
        if any(k.lower().startswith("on") for k in d):
            raise ValueError("Event handler in offline guide")
        if tag == "img":
            if not d.get("src", "").startswith("data:image/png;base64,") or not d.get("alt"):
                raise ValueError("Missing embedded image or accessible label")
            self.images += 1
        if "id" in d:
            if d["id"] in self.ids:
                raise ValueError("Repeated HTML id")
            self.ids.add(d["id"])
        if "href" in d:
            if not d["href"].startswith("#"):
                raise ValueError("External link in offline guide")
            self.refs.add(d["href"][1:])


def html_guide(en=False):
    data = guide.render(en)
    checks = GuideChecks()
    checks.feed(data.decode("utf-8"))
    checks.close()
    expected = {"top", *(f"s{i}" for i in range(1, 11))}
    if checks.images != len(guide.IMAGES) or checks.refs != expected or not expected <= checks.ids:
        raise ValueError("Broken offline guide")
    return data


def catalog():
    pins = json.loads(RECEIPT.read_bytes())
    if set(pins) != RECOGNITION or not all(re.fullmatch("[0-9a-f]{64}", v) for v in pins.values()):
        raise ValueError("Incomplete native kit list")
    return pins


def check_kit(path):
    # All contents are pinned, never execute an input kit.
    if (path.name not in RECOGNITION or path.is_symlink() or not path.is_file()
            or digest(path) != catalog().get(path.name)):
        raise ValueError("The kit differs from the reviewed reference. Verify and pin it before publishing.")
    sys.path.insert(0, str(ROOT/"local-ai/portable"))
    import bundle_portable
    bundle_portable.verify(path, NATIVE[path.name])


def check_xpi(path, files):
    with ZipFile(path) as z:
        if sorted(z.namelist()) != build.FILES or z.testzip():
            raise ValueError("Check XPI inventory or archive integrity")
        if any(z.read(n) != files["src/" + n] for n in build.FILES):
            raise ValueError("The XPI does not match the source release")


def check_example(path):
    """Allow only the public, one-page synthetic demo approved with this release."""
    from pypdf import PdfReader
    doc = PdfReader(path, strict=True)
    if len(doc.pages) != 1 or doc.attachments or doc.pages[0].get("/Annots") or not doc.metadata:
        raise ValueError("Unexpected demonstration content")
    text = doc.pages[0].extract_text()
    if doc.metadata.title != "Magnetic response of alloy flakes" or not all(
            t in "".join(text.split()) for t in ("Magneticresponseofalloyflakes", "合金薄片的磁响应", "300K")):
        raise ValueError("Wrong demonstration")
    check_text("demo", str(doc.metadata) + text)


def write_release(directory, kit=None, pdf=None, kits=None, en_pdf=None, example=None):
    files = sources()
    html, english = html_guide(), html_guide(True)
    build.build()
    check_xpi(build.PACKAGE, files)
    if kit and kits:
        raise ValueError("Choose one of --kit and --kits")
    native = [kits / name for name in sorted(RECOGNITION)] if kits else ([kit] if kit else [])
    for archive in native:
        check_kit(archive)
        print("Verified", archive.name, flush=True)
    if pdf or en_pdf:
        sys.path.insert(0, str(ROOT / "tools"))
        from bookmark_guide import check
        for filename, en in [(pdf, False), (en_pdf, True)]:
            if filename:
                check(filename, en)
    if example:
        check_example(example)
    directory = directory.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    src_dest = directory / SLUG
    pub_dest = directory / "发布文件"
    if src_dest.exists() or pub_dest.exists():
        raise FileExistsError("Choose a fresh --out directory to preserve the previous release")
    with TemporaryDirectory(prefix="release-", dir=directory) as temp:
        source = Path(temp) / SLUG
        public = Path(temp) / "artifacts"
        public.mkdir()
        for name, data in files.items():
            f = source / name
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(data)
        archive = public / f"{NAME}-source.zip"
        build.write_archive(archive, {f"{SLUG}/{k}": v for k, v in files.items()})
        shutil.copyfile(build.PACKAGE, public / f"{NAME}.xpi")
        (public / "使用指南.html").write_bytes(html)
        (public / "User-Guide.html").write_bytes(english)
        for pkg in native:
            shutil.copyfile(pkg, public / pkg.name)
            if digest(public / pkg.name) != catalog()[pkg.name]:
                raise ValueError("Kit copy failed")
        for path, name in [(pdf,"使用指南.pdf"), (en_pdf,"User-Guide.pdf"), (example,"demo-bilingual.pdf")]:
            if path:
                shutil.copyfile(path, public / name)
                if digest(public / name) != digest(path):
                    raise ValueError("PDF copy failed")
        check_xpi(public / f"{NAME}.xpi", files)
        sums = "".join(f"{digest(path)}  {path.name}\n" for path in sorted(public.iterdir()))
        (public / "SHA256SUMS.txt").write_text(sums, encoding="utf-8", newline="\n")
        if any((source / k).read_bytes() != data for k,data in files.items()):
            raise ValueError("Staged source mismatch")
        source.rename(src_dest)
        public.rename(pub_dest)
    print(f"Clean tree: {src_dest} ({len(files)} files)")
    print(f"Artifacts: {pub_dest}\n{sums}")


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--out", type=Path, default=ROOT / "release" / VERSION)
    args.add_argument("--kit", type=Path, help="One optional pinned native recognition archive")
    args.add_argument("--kits", type=Path, help="Directory of all four reviewed recognition archives")
    args.add_argument("--pdf", type=Path, help="Optional PDF made with bookmark_guide.py")
    args.add_argument("--en-pdf", type=Path, help="Optional bookmarked English guide")
    args.add_argument("--example", type=Path, help="Optional synthetic bilingual sample")
    opts = args.parse_args()
    write_release(opts.out, opts.kit, opts.pdf, opts.kits, opts.en_pdf, opts.example)
