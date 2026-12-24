"""Create an isolated, offline Zotero test profile. Run with Python + reportlab."""
import json
import sys
from pathlib import Path
import shutil
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED
from reportlab.pdfgen.canvas import Canvas

repo = Path(__file__).resolve().parent.parent
scratch = repo / ".qa"
scratch.mkdir(exist_ok=True)
root = Path(tempfile.mkdtemp(prefix="run-", dir=scratch))
profile = root / "profile"
ext = profile / "extensions"
ext.mkdir(parents=True)
data = root / "data"
data.mkdir()

standalone = "--services" in sys.argv
manifest = json.loads((repo / "src/manifest.json").read_text(encoding="utf-8"))
version = manifest["version"]
queue_test = "--queue" in sys.argv
package = repo / f"{manifest['name']}-{version}.xpi"
shutil.copyfile(package, ext / (manifest["applications"]["zotero"]["id"] + ".xpi"))
fixture = "format-fixture@local.zotero"
with ZipFile(ext / (fixture + ".xpi"), "w", ZIP_DEFLATED) as addon:
    addon.writestr("manifest.json", json.dumps({"manifest_version": 2, "name": "Local format test",
        "version": "1", "applications": {"zotero": {"id": fixture, "strict_min_version": "10.0",
        "strict_max_version": "11.*", "update_url": "https://updates.invalid/fixture.json"}}}))
    test = ("ocr-smoke" if "--ocr" in sys.argv else "services-smoke" if standalone else "queue-smoke" if queue_test else
            "parallel-smoke" if "--parallel" in sys.argv else "batch-smoke" if "--batch" in sys.argv else "smoke")
    src = (repo / "tests" / (test + ".js")).read_text(encoding="utf-8")
    if not standalone:
        src = (repo / "tests/fixture-api.js").read_text(encoding="utf-8") + "\n" + src
    addon.writestr("bootstrap.js", src)

sys.path.insert(0, str(repo / "tests"))
import isolated
prefs = isolated.options(root)
if "--locale" in sys.argv:
    lang = sys.argv[sys.argv.index("--locale")+1:][:1]
    if lang not in (["zh-CN"], ["en-US"]):
        raise SystemExit("Use --locale zh-CN or --locale en-US")
    prefs["intl.locale.requested"] = lang[0]
if "--batch" in sys.argv and "--stress" in sys.argv:
    prefs["extensions.zotero.bilingualPDF.maxConcurrentDocuments"] = 3
if "--structure" in sys.argv:
    if "--worker" not in sys.argv:
        raise SystemExit("Specify --worker pointing to an unpacked structure/SFB-Structure.py")
    worker = Path(sys.argv[sys.argv.index("--worker") + 1]).resolve()
    binary = "python/bin/python3.12" if sys.platform == "darwin" else "python/python.exe"
    assert worker.is_file() and (worker.parent / binary).is_file()
    prefs["extensions.zotero.bilingualPDF.structureWorker"] = str(worker)
    prefs["extensions.zotero.bilingualPDF.useStructure"] = True
isolated.write(profile, prefs)

from synthetic import create
create(root/"source.pdf")
if standalone:
    c = Canvas(str(root / "editor.pdf"), pagesize=(540, 720))
    c.setFont("Helvetica-Bold", 15)
    c.drawCentredString(270, 665, "Humidity and the magnetic response of alloy films")
    c.setFont("Helvetica", 12)
    c.drawString(50, 585, "The specimen was measured at 350 K under dry conditions.")
    c.drawString(50, 525, "The surface temperature did not increase after the treatment.")
    c.drawString(50, 465, "The corresponding power was 28 W.")
    c.drawString(50, 405, "The thickness of the coated film reached 85 nm after heating.")
    c.showPage()
    c.save()
if "--ocr" in sys.argv:
    from ocr_fixture import create
    create(root)
if "--parallel" in sys.argv:
    from parallel_fixture import create
    create(root)
print(root.name)
