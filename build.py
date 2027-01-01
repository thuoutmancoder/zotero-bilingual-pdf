"""Build and verify a deterministic Zotero add-on. Python 3.10+, standard library only."""
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import re
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
MANIFEST = json.loads((SRC / "manifest.json").read_text(encoding="utf-8"))
VERSION = MANIFEST["version"]
PACKAGE = ROOT / f"{MANIFEST['name']}-{VERSION}.xpi"

MODULES = """ai-service bitmap-math bootstrap columns comparison composition destinations document-ai editorial
equations flow fonts formula-ink fulltext inline-math integrity layout line-breaker links locale math-art
math-document native ocr ocr-worker output paragraphs platform preferences prefs printed-math proof
providers reader-links reading recognition reference-view scan-evidence scheduler scholarly science
scientific-spans slices spread table-art text translation typesetter usage verification vision""".split()
VENDOR = {
    # Two parser corrections. tests/test_release.py also verifies the upstream bytes.
    "pdf-lib.min.js": "a519ea2272877caedefd93b6a55b16b90530019045c23d5cd4ab10b2f2c7fab9",
    "pdf-lib.LICENSE.md": "f2c9fc00fdb66eb99ac156ba52d734af66d8d309f65753ae809ad34ee2883bcb",
    "ocr/eng.traineddata": "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
    "ocr/LICENSE": "c6596eb7be8581c18be736c846fb9173b69eccf6ef94c5135893ec56bd92ba08",
    "ocr/NOTICE.md": "bad9aead222ecd1a91b166b2b216ab619e9325a6ebb2e6b216dcce155c8d92a4",
    "ocr/tesseract-core-lstm.js": "48a3ee8e00924cb8c7f0cc0d099b1318fea120af56b3ee8fb3a70dd2311806c2",
    "ocr/tesseract-core-lstm.wasm": "220e2e87551edccb85519796a170469f8ab2a8055216789e3b8b1ada18b7bc2b",
}
FILES = sorted([*(f"{m}.js" for m in MODULES), "manifest.json", "preferences.xhtml",
                *(f"vendor/{name}" for name in VENDOR)])


def check_independent_runtime(entries):
    """Check the actual files to be distributed, including UI, aliases and service entry points."""
    forbidden = (
        "zotero.pdftranslate", "zoterostyle", "zoteropdftranslate", "translate for zotero",
        "zotero-pdf-translate", "reader-translation", "pluginservice", "sfb-import", "sfb-engine",
        "bindstyle(", "stylefulltextbridge", "style-fulltext-bridge", "zotero-pdf2zh", "mineru",
        "reflow", "translationmode", "unlimited", "uselayout", "layoutworker", "sfb-layout",
        "layoutdevice", "layoutadapter", "directml", "coreml",
        "方案 b", "独立版面组件", "zotero.plugins", "addonmanager", "getaddonbyid",
    )
    for name, content in entries.items():
        if name.startswith("vendor/"):
            continue
        symbol = (name + "\n" + content.decode("utf-8")).casefold()
        if any(marker in symbol for marker in forbidden):
            raise ValueError(f"检测到外部插件引用或已移除的功能，请检查 {name}")
    bootstrap = entries["bootstrap.js"].decode("utf-8")
    manifest = json.loads(entries["manifest.json"])["applications"]["zotero"]
    if not manifest.get("update_url", "").startswith("https://") or not manifest.get("strict_max_version"):
        raise ValueError("Zotero 需要更新清单地址和最高兼容版本")
    extension = manifest["id"]
    if extension != "zotero-bilingual-pdf@local.zotero" or f'const ADDON_ID = "{extension}";' not in bootstrap:
        raise ValueError("插件标识与注册信息不匹配")
    loaded = re.findall(r'loadPackaged\("([^"]+)"', bootstrap)
    expected = {"vendor/pdf-lib.min.js"} | {f"{name}.js" for name in MODULES if name not in {"prefs","bootstrap","preferences","ocr-worker"}}
    if set(loaded) != expected or len(loaded) != len(expected):
        raise ValueError("启动时加载的模块与清单不符，请检查 bootstrap.js")
    if set(entries) != set(FILES):
        raise ValueError("安装包文件清单有误")
    for name, digest in VENDOR.items():
        if hashlib.sha256(entries["vendor/"+name]).hexdigest() != digest:
            raise ValueError(f"第三方文件校验失败，请检查 {name}")


def read_sources():
    actual = {f.relative_to(SRC).as_posix() for f in SRC.rglob("*.js") if f.is_file()}
    if actual != {p for p in FILES if p.endswith(".js")}:
        raise ValueError("请核对 JavaScript 模块清单，拒绝自动加入未声明脚本")
    entries = {}
    for name in FILES:
        path = SRC / name
        if path.is_symlink() or not path.resolve().is_relative_to(SRC.resolve()):
            raise ValueError(f"拒绝打包外部文件 {name}")
        entries[name] = path.read_bytes()
    check_independent_runtime(entries)
    return entries


def write_archive(path, entries):
    # Publish only a fully closed and verified archive, never a partial XPI.
    path = Path(path)
    with TemporaryDirectory(dir=path.parent, prefix="package-") as staging:
        pending = Path(staging) / path.name
        _write_verified(pending, entries)
        pending.replace(path)


def _write_verified(path, entries):
    with ZipFile(path, "w") as output:
        for name, content in sorted(entries.items()):
            info = ZipInfo(name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            output.writestr(info, content, compress_type=ZIP_DEFLATED, compresslevel=9)
    with ZipFile(path) as output:
        if (output.testzip() is not None or output.namelist() != sorted(entries)
                or any(output.read(name) != data for name, data in entries.items())):
            raise ValueError("压缩包内容与源文件不一致")


def build():
    write_archive(PACKAGE, read_sources())
    print(PACKAGE)
    print("SHA256", hashlib.sha256(PACKAGE.read_bytes()).hexdigest())


if __name__ == "__main__":
    build()
