"""Verify outputs from tests/smoke.js with pypdf and the production package bytes."""
import json
import sys
from pathlib import Path
from zipfile import ZipFile
import pdfplumber
from pypdf import PdfReader

repo = Path(__file__).resolve().parent.parent
root = repo / ".qa" / sys.argv[1]
report = json.loads((root/"result.json").read_text(encoding="utf-8"))
assert report["ok"], report
manifest = json.loads((repo/"src/manifest.json").read_text(encoding="utf-8"))
version = manifest["version"]
release = repo / f"{manifest['name']}-{version}.xpi"
assert release.read_bytes() == (root/"profile/extensions"/(manifest["applications"]["zotero"]["id"] + ".xpi")).read_bytes()
with ZipFile(release) as archive:
    assert "reader-translation.js" not in archive.namelist()
    assert {"editorial.js", "scholarly.js", "proof.js", "providers.js"} <= set(archive.namelist())
    assert not any(path.endswith((".pdf",".csv",".sqlite",".html")) for path in archive.namelist())
    runtime = b"\n".join(archive.read(name) for name in archive.namelist() if "/" not in name).lower()
    for hook in (b"zotero.pdftranslate", b"zoterostyle", b"zoteropdftranslate", b"translate for zotero",
                 b"reader-translation", b"pluginservice", b"zotero-pdf-translate", b"sfb-import"):
        assert hook not in runtime, hook
    for file in archive.namelist():
        assert (repo/"src"/file).read_bytes() == archive.read(file), file
assert report["unchanged"] and report["convertedSplit"] == 1
assert report["opened"] == ["Dual", "Mono"] and report["options"]["service"] == "openai"
assert report["providers"] == ["deepseek", 8]
assert report["proof"] and report["proof"]["checked"] > 0 and report["proof"]["calls"] == 0
assert report["searchMatches"] == [1,1,1]
mac = report.get("mac", False)
assert report["fonts"]["initial"] == report["fonts"]["reset"] == ["Songti SC" if mac else "SimSun", "Times New Roman"] * 2
assert report["fonts"]["selected"] == (["PingFang SC", "Helvetica Neue"] if mac else ["FangSong", "Microsoft YaHei"]) * 2
assert report["fonts"]["width"][0] == report["fonts"]["width"][1]

def text(p):
    return "".join(p.extract_text().split())

original = PdfReader(root/"source.pdf").pages
assert "ThesaturationmagnetizationofFeSiCrparticlesis182.2emupergram." in text(original[0])
translated = PdfReader(root/"Mono.pdf").pages

def font_names(page):
    return sorted(f.get_object().get("/BaseFont") for f in page["/Resources"]["/Font"].values())

label = "译 " if report.get("locale","zh").lower().startswith("zh") else "Translation "
dual_pages = PdfReader(root / "Dual.pdf").pages
for i, source in enumerate(original):
    copied = dual_pages[2*i+1]
    assert font_names(copied) == font_names(source)
    assert copied.get_contents().get_data() == source.get_contents().get_data()
def matches_font(got, expected):
    if not mac:
        return got == expected
    key = "".join(c for c in got.lower() if c.isalnum())
    return any(k in key for k in expected)

# macOS may activate the system fallback if a supplemental face is not installed.
# Match families across Apple and PostScript localizations. Check actual glyphs too.
variants = [
    ("Mono", ("pingfang", "苹方"), ("helveticaneue", "helvetica")),
    ("Defaults", ("songti", "宋体", "notoserif", "pingfang"), ("timesnewroman", "times")),
    ("Kaiti", ("kaiti", "楷体", "songti", "pingfang"), ("arial", "helvetica"))
] if mac else [
    ("Mono", "FangSong", "MicrosoftYaHei"), ("Defaults", "SimSun", "TimesNewRomanPSMT"),
    ("YaHei", "MicrosoftYaHei", "ArialMT")
]
for variant, zh, en in variants:
    file = root / (variant + ".pdf")
    assert "FeSiCr颗粒的饱和磁化强度Ms为182.2emug−1。" in text(PdfReader(file).pages[0])
    with pdfplumber.open(file) as pdf:
        caption = [c for c in pdf.pages[0].chars if c["top"] > 605 and c["text"].strip()]
        assert caption
        for char in caption:
            wanted = zh if char["text"] in "图颗粒的饱和磁化强度为。" else en
            assert matches_font(char["fontname"].split("+")[-1], wanted), (file, char["text"], char["fontname"])
        glyphs = {c["text"]: c for c in caption}
        for script, base, direction in [("s","M",-1), ("−","g",1)]:
            assert glyphs[script]["size"] < glyphs[base]["size"]
            assert direction * (glyphs[script]["y0"] - glyphs[base]["y0"]) > 0
    print(variant, zh, en, "font and script placement OK")

for file in ["Dual","Mono","Spread","ColumnDual","ColumnMono","ColumnSpread","AgainMono","AgainSpread","AgainColumnSpread",
             "RestoredDual","RestoredColumnDual","RoundTripColumnSpread"]:
    reader = PdfReader(root/(file+".pdf"))
    dual, spread = file.endswith("Dual"), file.endswith("Spread")
    restored = file.startswith("Restored")
    labels = ["1",label+"1","2",label+"2"] if restored else [label+"1","1",label+"2","2"]
    targets = [0,2] if restored else [1,3]
    assert reader.page_labels == (labels if dual else ["1","2"]), file
    assert [reader.get_destination_page_number(entry) for entry in reader.outline] == (targets if dual else [0,1]), file
    for i, (left, right) in enumerate(zip(original, translated)):
        a, b = text(left), text(right)
        if dual:
            assert text(reader.pages[i*2]) == (a if restored else b), file
            assert text(reader.pages[i*2+1]) == (b if restored else a), file
        elif spread:
            assert text(reader.pages[i]) == (a+b if file.startswith(("Again","RoundTrip")) else b+a), file
        else:
            assert text(reader.pages[i]) == b, file
    assert len(reader.pages[0].get("/Annots", [])) == (4 if spread else 2), file
    with pdfplumber.open(root/(file+".pdf")) as doc:
        names = {char["fontname"].split("+")[-1] for char in doc.pages[1 if restored else 0].chars}
        for family in variants[0][1:]:
            assert any(matches_font(name, family) for name in names), (file, family)
        if spread:
            assert {"Helvetica", "Helvetica-Bold"}.issubset(names), file
    if "Column" in file:
        assert float(reader.pages[0].mediabox.height) > 720
        assert float(reader.pages[-1].mediabox.height) == 720
    print(file, "OK")
print("Zotero integration, full page text, labels, links, outlines and exact package bytes OK")
