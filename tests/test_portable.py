"""Offline unit tests for CPU-only inference, native archives and self-tests. No drivers needed."""
from hashlib import sha256
import ast
import importlib.util
import json
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit, unquote

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT/"local-ai"
PORTABLE = LOCAL/"portable"
sys.path[:0] = [str(ROOT), str(LOCAL), str(PORTABLE)]
import worker
import bundle_portable as kits
import native
import fetch
import check
import row_review
from tools import release


class CpuOnly(unittest.TestCase):
    def test_reader_patches_reuse_the_pinned_ocr_release(self):
        self.assertEqual(kits.VERSION, release.KIT_VERSION)
        self.assertEqual(kits.TRIAL_VERSION, release.VERSION)
        self.assertEqual(set(release.catalog()), {kits.filename(p) for p in release.PLATFORMS})
        for platform in release.PLATFORMS:
            self.assertTrue(kits.archive_root(platform).endswith("-" + release.KIT_VERSION))
            self.assertTrue(kits.archive_root(platform, True).endswith("-" + release.VERSION))

    def runtime(self, returned=("CPUExecutionProvider",)):
        seen = []
        class Settings:
            def __init__(self):
                self.data = {}
            def add_session_config_entry(self, key, value):
                self.data[key] = value

        def create(path, options, providers):
            seen.append((Path(path).name,options,providers))
            return SimpleNamespace(get_providers=lambda:list(returned))
        provider = SimpleNamespace(SessionOptions=Settings, InferenceSession=create,
                                   ExecutionMode=SimpleNamespace(ORT_SEQUENTIAL="sequential"),
                                   get_available_providers=lambda:self.fail("hardware discovery"))
        spec = importlib.util.spec_from_file_location("test_backend", PORTABLE/"backend.py")
        module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {"numpy":SimpleNamespace(), "onnxruntime":provider}):
            spec.loader.exec_module(module)
        return module,seen

    def test_single_provider_for_every_graph(self):
        m, seen = self.runtime()
        backend = m.Backend(PORTABLE, 3)
        for graph in ["layout", "det", "rec", "formula-encoder", "formula-step"]:
            backend.cpu(graph)
        self.assertEqual({name for name,_,_ in seen}, {k for k in kits.MODELS if k.endswith(".onnx")})
        for _,settings,providers in seen:
            self.assertEqual(providers, ["CPUExecutionProvider"])
            self.assertEqual(settings.intra_op_num_threads, 3)
            self.assertEqual(settings.inter_op_num_threads, 1)
            self.assertEqual(settings.execution_mode,"sequential")
            self.assertEqual(set(settings.data.values()), {"0"})

    def test_extra_or_substituted_provider_is_rejected(self):
        for providers in ([], ["other"], ["CPUExecutionProvider", "other"]):
            with self.subTest(providers=providers):
                m, seen = self.runtime(providers)
                with self.assertRaisesRegex(RuntimeError,"CPU provider"):
                    m.Backend(PORTABLE, 2).cpu("layout")
                self.assertEqual(len(seen),1)

    def test_platform_resolution(self):
        m,_ = self.runtime()
        for os_name,arch,expected in (("win32","AMD64","windows-x64"),("win32","ARM64","windows-arm64"),
                                      ("darwin","x86_64","macos-x64"),("darwin","arm64","macos-arm64"),
                                      ("darwin","aarch64","macos-arm64"),("linux","arm64",None),
                                      ("win32","i686",None)):
            with patch.object(m.sys,"platform",os_name), patch.object(m.platform,"machine",return_value=arch):
                if expected:
                    self.assertEqual(m.platform_id(),expected)
                else:
                    with self.assertRaises(RuntimeError):
                        m.platform_id()

    def test_bounded_threads(self):
        with patch.dict(worker.os.environ,{},clear=True):
            for cores, count in ((None,1),(1,1),(4,2),(8,4),(128,4)):
                with patch.object(worker.os,"cpu_count",return_value=cores):
                    self.assertEqual(worker.configure(), count)
                    self.assertEqual(worker.os.environ["OMP_NUM_THREADS"],str(count))
                    self.assertEqual(worker.os.environ["OPENBLAS_NUM_THREADS"],"1")

    def test_runtime_files_and_bindings(self):
        for platform in kits.RUNTIMES:
            files = dict(kits.support_files(platform))
            if kits.VERSION == "2.8.0":
                self.assertEqual(sha256(files["使用说明.md"]).hexdigest(),
                                 "7dce4185a242052cfcbd47c7f2ea325101e925efb9fc21a6a4db408cb277600e")
            info = json.loads(files["structure/platform.json"])
            self.assertEqual((info["platform"],info["engine"],info["device"]),(platform,"onnx","CPU"))
            self.assertEqual(json.loads(files["structure/models.json"]),kits.MODELS)
            cmd = "SelfCheck." + ("cmd" if platform.startswith("windows") else "command")
            self.assertIn(b"CPU --verify --report",files[cmd])
            self.assertIn("structure/row_review.py",files)
            for name,content in files.items():
                if name.endswith(".py"):
                    compile(content,name,"exec")
                    tree = ast.parse(content.decode("utf8"))
                    for node in ast.walk(tree):
                        if isinstance(node, ast.Import):
                            bases = [name.name for name in node.names]
                        elif isinstance(node, ast.ImportFrom):
                            bases = [node.module]
                        else:
                            continue
                        self.assertFalse(any(name.split(".")[0] in {"socket","urllib","requests","http"}
                                             for name in bases))
                    self.assertNotRegex(content.decode("utf8"),
                        r"get_available_providers|DirectML|CoreML|OpenVINO|subprocess\.Popen")

    def test_unsafe_manifest_is_rejected(self):
        with TemporaryDirectory() as d:
            root=Path(d)
            folder=root/"structure"
            folder.mkdir()
            checkfile=root/"SHA256SUMS.txt"
            with patch.object(check,"ROOT",root),patch.object(check,"HERE",folder):
                for value in ("", "0"*64+"  ../outside", "0"*64+"  structure/invalid.py"):
                    checkfile.write_text(value,"utf8")
                    with self.assertRaises(ValueError):
                        check.verify_hashes()


class ScientificReadings(unittest.TestCase):
    def checked(self, original, *readings):
        lines = {1:(.95, original)}
        calls = []
        def infer(boxes, mode):
            calls.append(mode)
            self.assertEqual(list(boxes), [1])
            conf, text = readings[len(calls)-1]
            return [(1,conf,text)]
        row_review.review(lines,infer)
        self.assertEqual(len(calls),len(readings))
        return lines[1][1]

    def test_numbers_require_a_better_matching_line(self):
        a,b="Measured 47o K in air.", "Measured 470 K in air."
        self.assertEqual(b,self.checked(a,(.98,b)))
        for score, result in [(.90,b),(.99,"Measured 470 K in Ar."),(.99,"Measured 471 K in air.")]:
            self.assertEqual(a,self.checked(a,(score,result)))
        self.assertEqual("92.013 Hz",self.checked("92.0I3 Hz",(.97,"92.013 Hz")))

    def test_oxides_require_consensus(self):
        a,b="ZnFe204 and Ti02", "ZnFe2O4 and TiO2"
        self.assertEqual(b,self.checked(a,(.98,b),(.99,b)))
        self.assertEqual(a,self.checked(a,(.99,b),(.99,a)))
        self.assertEqual(a,self.checked(a,(.99,"ZnFe2O4 or TiO2")))
        self.assertEqual(a,self.checked(a,(.85,b)))
        self.assertEqual(a,self.checked(a,(.96,b),(.91,b)))

    def test_keep_real_symbols_alloy_ratios_and_labels(self):
        for t in ("SiO2, CoO, H2O, Fe3O4, H3PO4", "The particle radius is 10 nm.",
                  "Fe100-xSix at 230 K", "a 5l container", "Ni80Fe20", "ID Fe304",
                  "type Cu602", "Co0.5Ni0.5", "Serial H20", "O2, 20 Oe and H2O(g)",
                  "pH2(g)/pH2O(g)", "Batch A304", "300 K", "1.5 × 10¹⁸ s⁻¹"):
            self.assertEqual(t, self.checked(t))

    def test_noisy_pages_are_bounded(self):
        lines = {i:(.92,"8oo K" if i<300 else "Ti02") for i in range(600)}
        sizes = []
        def infer(boxes, mode):
            sizes.append(len(boxes))
            return []
        row_review.review(lines,infer)
        self.assertEqual([32,12],sizes)
        self.assertEqual(600,len(lines))


class NativeAssets(unittest.TestCase):
    def test_pins(self):
        self.assertEqual(set(kits.RUNTIMES),set(release.PLATFORMS))
        machine_tags = {"windows-x64":"win_amd64","windows-arm64":"win_arm64",
                        "macos-arm64":"arm64","macos-x64":"x86_64"}
        for platform,files in kits.RUNTIMES.items():
            self.assertEqual(len(files),len({f["name"] for f in files}))
            self.assertTrue(files[0]["name"].startswith("cpython-3.12."))
            runtime,=[x["name"] for x in files if x["name"].startswith("onnxruntime")]
            self.assertRegex(runtime, r"^onnxruntime-[0-9]")
            self.assertIn(machine_tags[platform],runtime)
            for item in files:
                self.assertEqual("https",urlsplit(item["url"]).scheme)
                self.assertEqual(item["name"],unquote(item["url"].split("/")[-1]))
                self.assertRegex(item["sha256"],"^[a-f0-9]{64}$")
                self.assertGreater(item["size"],0)
        self.assertEqual(len(kits.MODELS),7)
        self.assertIn("formula-step.onnx",kits.MODELS)
        self.assertIn("formula-encoder.onnx",kits.MODELS)

    def test_no_loader_side_effects(self):
        # Reject local files that differ from the pinned input, even if size agrees.
        with TemporaryDirectory() as d:
            root=Path(d)
            name="lib.whl"
            (root/name).write_bytes(b"xxxx")
            with self.assertRaises(ValueError):
                kits.input_file(root,name,sha256(b"yyyy").hexdigest(),4)
            with self.assertRaises(ValueError):
                fetch.fetch(dict(name=name,url="https://files.pythonhosted.org/"+name,size=4,
                                 sha256=sha256(b"yyyy").hexdigest()),root)
            self.assertEqual(b"xxxx",(root/name).read_bytes())

    def test_windows_machine(self):
        for arch,code in native.PE.items():
            data=bytearray(128)
            data[0:2]=b"MZ";data[64:68]=b"PE\x00\x00"
            struct.pack_into("<I",data,60,64)
            struct.pack_into("<H",data,68,code)
            self.assertTrue(native.inspect("ort.pyd",data,"windows-"+arch))
            with self.assertRaises(ValueError):
                native.inspect("ort.pyd",data,"windows-"+("x64" if arch=="arm64" else "arm64"))

    def test_macos_slice_and_minimum(self):
        def binary(cpu,vers):
            hdr=struct.pack("<8I",0xfeedfacf,cpu,0,2,1,24,0,0)
            return hdr+struct.pack("<6I",0x32,24,1,vers,vers,0)
        apple=binary(native.CPU["arm64"],0x0e0000)
        intel=binary(native.CPU["x64"],0x0d0400)
        fat=struct.pack(">II",0xcafebabe,2)
        fat+=struct.pack(">5I",native.CPU["arm64"],0,48,len(apple),0)
        fat+=struct.pack(">5I",native.CPU["x64"],0,48+len(apple),len(intel),0)+apple+intel
        self.assertEqual((13,4,0),native.inspect("mod.so",fat,"macos-x64")[0])
        self.assertEqual((14,0,0),native.inspect("mod.so",fat,"macos-arm64")[0])
        with self.assertRaises(ValueError):
            native.inspect("ext.dylib",apple,"macos-x64")
        with self.assertRaises(ValueError):
            native.inspect("mod.so",binary(native.CPU["arm64"],0x0e0500),"macos-arm64")

    def test_missing_dependency(self):
        exe="structure/python/bin/python3.12"
        target="structure/python/lib/extra.dylib"
        manifest={exe:((14,0,0),["@rpath/extra.dylib"],["@executable_path/../lib"],True)}
        with self.assertRaisesRegex(ValueError,"Unresolved"):
            native.check_links(manifest)
        manifest[target]=((14,0,0),["/usr/lib/libSystem.B.dylib"],[],True)
        native.check_links(manifest)

    def test_archive_member_paths(self):
        for name in ("/root","../x","a/../b","a//b","aux.txt","source:alt","con","x\\y","file."):
            with self.assertRaises(ValueError):
                kits.name_checked(name)
        self.assertTrue(kits.executable("SelfCheck.command"))
        self.assertTrue(kits.executable("CheckPlugin.command"))
        self.assertFalse(kits.executable("structure/SFB-Structure.py"))


if __name__=="__main__":
    unittest.main()
