"""Offline packaging tests. Requires Python 3.11+, standard library only."""
import base64
from fnmatch import fnmatchcase
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build
from tools import guide, release, verify_release


class ReleaseTests(unittest.TestCase):
    def test_pdf_parser_patch_scope(self):
        """Reverse the two documented edits and verify every upstream byte."""
        data = (ROOT / "src/vendor/pdf-lib.min.js").read_bytes()
        names = rb't.replace(/#([\dABCDEF]{2})/gi,'
        patch = (
            b'var t=this.context.trailerInfo,e=this.dict,n=void 0===e.get(Fo.of("Root"),!0)?t:{},'
            b'r=function(t){var r=Fo.of(t);return void 0===e.get(r,!0)?n[t]:e.get(r)};'
            b'return this.alreadyParsed=!0,this.context.trailerInfo={Root:r("Root"),'
            b'Encrypt:r("Encrypt"),Info:r("Info"),ID:r("ID")},this.parseEntries()'
        )
        original = (
            b'return this.alreadyParsed=!0,this.context.trailerInfo={Root:this.dict.get(Fo.of("Root")),'
            b'Encrypt:this.dict.get(Fo.of("Encrypt")),Info:this.dict.get(Fo.of("Info")),'
            b'ID:this.dict.get(Fo.of("ID"))},this.parseEntries()'
        )
        self.assertEqual(data.count(names), 1)
        self.assertEqual(data.count(patch), 1)
        restored = data.replace(names, names.replace(b"/gi,", b"/g,")).replace(patch, original)
        self.assertEqual(sha256(restored).hexdigest(),
                         "0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f")

    def test_standalone_installable(self):
        files = build.read_sources()
        manifest = json.loads(files["manifest.json"])
        extension = manifest["applications"]["zotero"]["id"]
        self.assertEqual(extension, "zotero-bilingual-pdf@local.zotero")
        self.assertEqual(60, len(files))
        self.assertIn("scan-evidence.js", files)
        self.assertIn(b'loadPackaged("scan-evidence.js")', files["bootstrap.js"])
        self.assertIn("verification.js", files)
        self.assertIn(b'loadPackaged("verification.js")', files["bootstrap.js"])
        self.assertIn("reader-links.js", files)
        self.assertIn("reference-view.js", files)
        self.assertLess(files["bootstrap.js"].index(b'loadPackaged("reference-view.js")'),
                        files["bootstrap.js"].index(b'loadPackaged("reader-links.js")'))
        self.assertFalse(any(n.startswith(("tests/", "tools/", "docs/", "local-ai/")) for n in files))
        self.assertEqual(7, len(build.VENDOR))
        self.assertEqual(len(set(files)), len({n.casefold() for n in files}))

    def test_block_unlisted_or_modified_files(self):
        data = build.read_sources()
        for key, payload in (("new.js", b"extra"), ("vendor/pdf-lib.min.js", b"tampered"),
                             ("bootstrap.js", b"Zotero.Plugins"), ("preferences.xhtml", b"AddonManager")):
            with self.subTest(key=key), self.assertRaises(ValueError):
                build.check_independent_runtime({**data, key: data.get(key,b"") + payload})

    def test_source_visibility(self):
        files = release.sources()
        for name in files:
            self.assertNotRegex(name.casefold(), r"(?:^|/)(?:\.qa|\.git|profile|downloads|storage|cache|output|release|weights|runtime|__pycache__)/")
            self.assertNotRegex(name, r"(?i)\.(?:sqlite|xpi|pdf|zip|pyc|exe|bin|onnx|url|log|pem|key|env|pdiparams)$")
        for name in ["README.md", "RIGHTS.md", "THIRD_PARTY.md", "docs/使用指南.md",
                     "local-ai/portable/NOTICE.md", "local-ai/portable/使用说明.md", "local-ai/portable/bundle_portable.py"]:
            self.assertIn(name, files)
        self.assertNotIn("LICENSE", files)
        self.assertIn("src/vendor/ocr/LICENSE", files)
        exact = [row.split()[0] for row in files[".gitattributes"].decode().splitlines()
                 if row.endswith(" -text !eol")]
        for name, content in files.items():
            if b"\r\n" in content and not name.endswith((".png", ".traineddata", ".wasm")):
                self.assertTrue(any(fnmatchcase(name, pat) for pat in exact), name)

    def test_denies_paths_and_sensitive_values(self):
        for path in ("../README.md", ".//README.md", str(ROOT / "README.md"), "src/../README.md"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                release.safe_file(path)
        for item in ("sk-" + "0"*40, "C:" + "/Users/sample/file", "api_key='" + "a"*28 + "'",
                     "Zotero".join(("/", "/storage/A1B2C3D4/source.pdf")), "x" + "@gmail.com"):
            with self.subTest(value=item[:2]), self.assertRaises(ValueError):
                release.check_text("test", item)

    def test_offline_guide(self):
        data = release.html_guide()
        figures = re.findall(rb'src="data:image/png;base64,([^"]+)"', data)
        self.assertEqual(len(figures), len(guide.IMAGES))
        for b64, stem in zip(figures, guide.IMAGES):
            self.assertEqual(base64.b64decode(b64, validate=True), (guide.DOC.parent / "images" / (stem + ".png")).read_bytes())
        self.assertIn(build.VERSION.encode(), data)
        self.assertIn("选择文件夹并测试".encode(), data)
        self.assertNotIn("选择脚本".encode(), data)
        self.assertIn(release.KIT.encode(), data)
        self.assertIn((release.NAME+".xpi").encode(), data)
        self.assertIn((release.NAME+"-source.zip").encode(), data)

    def test_both_guides_and_reserved_support(self):
        html = release.html_guide(True)
        self.assertIn(b'<html lang="en">',html)
        self.assertIn((release.NAME+".xpi").encode(),html)
        self.assertIn(release.KIT.encode(),html)
        figures = re.findall(rb'src="data:image/png;base64,([^"]+)"',html)
        self.assertEqual(len(figures),len(guide.EN_IMAGES))
        for data,name in zip(figures,guide.EN_IMAGES):
            self.assertEqual(base64.b64decode(data,validate=True),(guide.DOC.parent/"images"/(name+".png")).read_bytes())
        files = release.sources()
        self.assertIn(b'const supportPage = "";', files["src/locale.js"])
        self.assertFalse(any(n.startswith(".github/workflows/") or n.endswith("FUNDING.yml") for n in files))
        self.assertFalse(any(b"https://afdian.com/" in v for k,v in files.items() if k.endswith((".js",".md",".xhtml"))))

    def test_gate_rejects_missing_archived_preferences_or_a_changed_identifier(self):
        from copy import deepcopy
        prev = deepcopy(build.MANIFEST)
        prev["version"]="2.8.1"
        entries=build.read_sources()
        files={"src/"+k:v for k,v in entries.items()}
        with TemporaryDirectory() as d:
            prior=Path(d)/"previous.xpi"
            with ZipFile(prior,"w") as z:
                z.writestr("manifest.json",json.dumps(prev))
                z.writestr("prefs.js",entries["prefs.js"])
            self.assertEqual(verify_release.previous_release(prior,files)["compatiblePreferences"],36)
            with self.assertRaisesRegex(ValueError,"changed setting"):
                verify_release.previous_release(prior,{**files,"src/prefs.js":entries["prefs.js"].replace(b"saveMono",b"saveOther")})
            with self.assertRaisesRegex(ValueError,"changed default"):
                verify_release.previous_release(prior,{**files,"src/prefs.js":entries["prefs.js"].replace(b'allowFormulaUpload", false',b'allowFormulaUpload", true')})
            prev["applications"]["zotero"]["id"]="different@local.zotero"
            with self.assertRaisesRegex(ValueError,"ID changed"):
                verify_release.previous_release(prior,{**files,"src/manifest.json":json.dumps(prev).encode()})

    def test_gate_rejects_stale_receipts_or_mutated_pdf(self):
        with TemporaryDirectory() as d:
            root=Path(d)
            data=dict(ok=True,sourcePreserved=True,xpi="a"*64,setup={"passed":True},searchMatches=[1,1,1],
                      convertedSplit=1,locale="en-US",zotero="11.0",platform="fixture",outputs={},conversions={},
                      meter=dict(requests=8,sent=101,received=202,pending=0,failed=0))
            for name in verify_release.OUTPUTS | verify_release.CONVERSIONS:
                f=root/(name+".pdf")
                f.write_bytes(b"%PDF-1.7\n"+name.encode())
                data["outputs" if name in verify_release.OUTPUTS else "conversions"][name]=release.digest(f)
            (root/"Summary.json").write_text(json.dumps(data),"utf8")
            report=verify_release.desktop(root,data["xpi"])
            self.assertEqual(report["formats"],6)
            self.assertEqual(report["conversions"],3)
            restored=root/"RestoredDual.pdf"
            payload=restored.read_bytes()
            restored.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"RestoredDual"):
                verify_release.desktop(root,data["xpi"])
            restored.write_bytes(payload)
            with self.assertRaisesRegex(ValueError,"desktop|desk tests"):
                verify_release.verify_matrix([report]*4)
            with self.assertRaisesRegex(ValueError,"XPI"):
                verify_release.desktop(root,"b"*64)
            (root/"Dual.pdf").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError,"Changed output"):
                verify_release.desktop(root,data["xpi"])

    def test_gate_rejects_skipped_empty_or_unfinished_suites(self):
        node = "# tests 4\n# pass 4\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n# duration_ms 5\n"
        python = "....\n----\nRan 4 tests in 0.001s\n\nOK\n"
        self.assertEqual(verify_release.passed_count(node,python), {"node":4,"python":4})
        for js in ("", node*2, node.replace("4","0"), node.replace("pass 4","pass 3"),
                   *(node.replace(k+" 0",k+" 1") for k in ("skipped","todo","cancelled","fail"))):
            with self.assertRaisesRegex(ValueError,"Node"):
                verify_release.passed_count(js,python)
        for py in ("", python*2, python.replace("4 tests","0 tests"), python.replace("OK","FAILED"),
                   python.replace("OK","OK (skipped=1)"), python.replace("OK","OK (expected failures=1)")):
            with self.assertRaisesRegex(ValueError,"Python"):
                verify_release.passed_count(node,py)

    def test_deterministic_build(self):
        inputs = build.read_sources()
        with TemporaryDirectory() as tmp:
            files = [Path(tmp) / name for name in ("first.xpi", "other.xpi")]
            build.write_archive(files[0], inputs)
            build.write_archive(files[1], dict(reversed(list(inputs.items()))))
            self.assertEqual(sha256(files[0].read_bytes()).digest(), sha256(files[1].read_bytes()).digest())
            with ZipFile(files[1]) as z:
                self.assertIsNone(z.testzip())
                self.assertEqual(build.FILES, z.namelist())

    def test_incomplete_archives_never_replace_an_existing_xpi(self):
        with TemporaryDirectory() as temp:
            file = Path(temp) / "demo.xpi"
            file.write_bytes(b"previous")
            with self.assertRaises(TypeError):
                build.write_archive(file, {"src.js": None})
            self.assertEqual(file.read_bytes(), b"previous")
            self.assertEqual([file], list(file.parent.iterdir()))

    def test_model_contents(self):
        resources = ROOT / "local-ai" / "portable"
        models = json.loads((resources / "models.json").read_bytes())
        inputs = json.loads((resources / "inputs.json").read_bytes())
        self.assertEqual(set(models),{"layout.onnx", "det.onnx", "rec.onnx", "formula-encoder.onnx",
                                      "formula-step.onnx", "characters.json", "formula.json"})
        self.assertEqual(len(inputs),5)
        self.assertEqual(sum(len(entry.get("members",{})) for entry in inputs),4)
        self.assertEqual({row["name"]:row["sha256"] for row in inputs if row["name"] in ("det.onnx","rec.onnx")},
                         {k:models[k] for k in ("det.onnx","rec.onnx")})
        self.assertTrue(all(re.fullmatch("[0-9a-f]{64}",d) for d in
                        [*models.values(),*(v["sha256"] for v in inputs)]))
        self.assertNotIn("http", (resources/"SFB-Structure.py").read_text("utf8").lower())
        self.assertEqual(4, len(release.RECOGNITION))
        self.assertTrue(all("-onnx-" in name for name in release.RECOGNITION))

    def test_reject_unreviewed_package(self):
        with TemporaryDirectory() as tmp:
            bad = Path(tmp) / "test.zip"
            with ZipFile(bad, "w") as z:
                z.writestr("unexpected.txt", "unreviewed")
            with self.assertRaisesRegex(ValueError, "reviewed reference"):
                release.check_kit(bad)


if __name__ == "__main__":
    unittest.main()
