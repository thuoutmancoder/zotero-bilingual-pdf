"""Offline regression checks. No GitHub credentials, publishing or scheduled work."""
import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build
from tools import release

OUTPUTS = {"Dual", "Mono", "Spread", "ColumnMono", "ColumnDual", "ColumnSpread"}
CONVERSIONS = {"RestoredDual", "RestoredColumnDual", "RoundTripColumnSpread"}
MATRIX = {(v, lang) for v in ("10", "11") for lang in ("zh-CN", "en-US")}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def pref_types(data):
    # Parse literal defaults only. Never execute JS from the previous release.
    values = {}
    for line in data.decode("utf8").splitlines():
        if not line.strip() or line.lstrip().startswith("//"):
            continue
        row = re.fullmatch(r'pref\("extensions\.zotero\.bilingualPDF\.([A-Za-z]+)",\s*(.+)\);', line.strip())
        require(row and row[1] not in values, "Check preference declaration")
        values[row[1]] = json.loads(row[2])
    require(bool(values), "No preference schema")
    return values


def stable_version(name):
    require(re.fullmatch(r"\d+\.\d+\.\d+", name), "Use a stable three-part build number")
    return tuple(int(n) for n in name.split("."))


def previous_release(path, files):
    with ZipFile(path) as z:
        for name in ("manifest.json", "prefs.js"):
            require(z.namelist().count(name) == 1 and z.getinfo(name).file_size <= 131072, "Invalid previous XPI")
        old = json.loads(z.read("manifest.json"))
        old_prefs = pref_types(z.read("prefs.js"))
    new = json.loads(files["src/manifest.json"])
    previous, current = (m["applications"]["zotero"] for m in (old, new))
    require(previous["id"] == current["id"], "The extension ID changed")
    require(stable_version(old["version"]) < stable_version(new["version"]), "Version must increase")
    for key in ("strict_min_version", "strict_max_version"):
        require(previous.get(key) == current.get(key), "Review the changed supported Zotero range")
    new_prefs = pref_types(files["src/prefs.js"])
    for key, value in old_prefs.items():
        require(key in new_prefs and type(value) is type(new_prefs[key]), "Missing or changed setting " + key)
    for key in ("provider", "structureWorker", "useStructure", "allowFormulaUpload", "proofMode"):
        require(new_prefs[key] == old_prefs[key], "Review the changed default for " + key)
    return {"version":old["version"], "compatiblePreferences":len(old_prefs)}


def desktop(folder, xpi_sha):
    folder = folder.resolve()
    data = json.loads((folder/"Summary.json").read_bytes())
    require(data.get("ok") is True and data.get("sourcePreserved") is True and data["xpi"] == xpi_sha,
            "Missing acceptance evidence for this XPI")
    require(data.get("setup", {}).get("passed") is True, "Quick setup was not verified")
    require(data["searchMatches"] == [1, 1, 1] and data["convertedSplit"] == 1, "Search or conversion failed")
    require(set(data["outputs"]) == OUTPUTS, "Missing output format")
    require(set(data.get("conversions", {})) == CONVERSIONS, "Missing reverse conversion or round trip")
    for kind, digest in {**data["outputs"], **data["conversions"]}.items():
        f = folder/(kind+".pdf")
        require(not f.is_symlink() and release.digest(f) == digest, "Changed output for " + kind)
    meter = data["meter"]
    require(meter["requests"] > 0 and meter["failed"] == meter["pending"] == 0 and
            min(meter["sent"],meter["received"]) > 0, "Verify the offline request counters")
    if data.get("recognition"):
        require(data["recognition"].startswith("ONNX CPU " + release.KIT_VERSION + " "),
                "Unexpected recognition kit")
    return {"zotero":data["zotero"], "locale":data["locale"], "platform":data["platform"],
            "formats":len(data["outputs"]), "conversions":len(data["conversions"]),
            "kitTest":bool(data.get("recognition"))}


def verify_matrix(rows):
    pairs = {(r["zotero"].split(".")[0],r["locale"]) for r in rows}
    require(MATRIX <= pairs, "Missing desk tests " + str(sorted(MATRIX-pairs)))
    require(any(r["kitTest"] for r in rows), "Run at least one kit test")


def release_dir(folder, files, candidate_hash):
    folder = folder.resolve()
    require(not (folder/"SHA256SUMS.txt").is_symlink(), "Unexpected checksum path")
    required = {release.NAME+".xpi", release.NAME+"-source.zip", "使用指南.html", "User-Guide.html"}
    allowed = required | {"使用指南.pdf", "User-Guide.pdf", "demo-bilingual.pdf"} | release.RECOGNITION
    hashes = {}
    for row in (folder/"SHA256SUMS.txt").read_text("utf8").splitlines():
        match = re.fullmatch(r"([a-f0-9]{64})  (.+)", row)
        require(match and match[2] in allowed and match[2] not in hashes, "Unexpected file in checksums")
        hashes[match[2]] = match[1]
    require(required <= set(hashes), "Release is incomplete")
    require({p.name for p in folder.iterdir()} == set(hashes) | {"SHA256SUMS.txt"},
            "Unlisted files or missing release outputs")
    for name, digest in hashes.items():
        p = folder/name
        require(p.is_file() and not p.is_symlink() and p.resolve().parent == folder and
                release.digest(p) == digest, "Checksum failed for " + name)
        if name in release.RECOGNITION:
            require(digest == release.catalog()[name], "Unpinned recognition kit")
    require(hashes[release.NAME+".xpi"] == candidate_hash, "Published candidate differs from local build")
    for en, name in [(False,"使用指南.html"), (True,"User-Guide.html")]:
        require((folder/name).read_bytes() == release.html_guide(en), "Stale guide " + name)
    with ZipFile(folder/(release.NAME+"-source.zip")) as z:
        expected = {release.SLUG+"/"+k:v for k,v in files.items()}
        require(sorted(z.namelist()) == sorted(expected), "Source archive inventory mismatch")
        for name, content in expected.items():
            require(z.getinfo(name).file_size == len(content) and z.read(name) == content,
                    "Source archive does not match " + name)
    return len(hashes)


def passed_count(node, python):
    """Both runners can exit successfully when cases were skipped."""
    metrics = {}
    for key in ("tests", "pass", "fail", "cancelled", "skipped", "todo"):
        rows = re.findall(r"^# " + key + r" (\d+)\s*$", node, flags=re.MULTILINE)
        require(len(rows) == 1, "Missing or ambiguous Node result for " + key)
        metrics[key] = int(rows[0])
    require(metrics["tests"] == metrics["pass"] > 0 and
            not any(metrics[k] for k in ("fail", "cancelled", "skipped", "todo")),
            "Node tests failed, were skipped or are incomplete")
    runs = re.findall(r"^Ran (\d+) tests? in ", python, flags=re.MULTILINE)
    require(len(runs) == 1 and int(runs[0]) > 0 and python.rstrip().endswith("\nOK"),
            "Python tests failed, were skipped or are incomplete")
    return {"node": metrics["pass"], "python": int(runs[0])}


def tests():
    runtime = shutil.which("node")
    require(runtime is not None, "Node.js is required")
    entries = sorted(str(p) for p in (ROOT/"tests").glob("*.cjs"))
    require(bool(entries), "No JavaScript tests")
    logs = []
    for command in ([runtime, "--test", "--test-reporter=tap", *entries],
                    [sys.executable, "-B", "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"]):
        result = subprocess.run(command, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, encoding="utf-8", errors="replace")
        if result.returncode:
            sys.stderr.write(result.stdout)
            result.check_returncode()
        logs.append(result.stdout)
    try:
        return passed_count(*logs)
    except ValueError:
        for log in logs:
            sys.stderr.write(log)
        raise


def verify(args):
    passed = tests()
    files = release.sources()
    for en in (False, True):
        release.html_guide(en)
    with TemporaryDirectory() as tmp:
        candidate = Path(tmp)/"candidate.xpi"
        build.write_archive(candidate, build.read_sources())
        release.check_xpi(candidate,files)
        candidate_hash = release.digest(candidate)
    result={"version":release.VERSION, "sha256":candidate_hash, "sourceFiles":len(files), "passed":passed}
    if args.previous:
        result["previous"] = previous_release(args.previous,files)
    rows = [desktop(folder,candidate_hash) for folder in args.desktop]
    result["checks"] = rows
    if args.artifacts:
        result["artifacts"] = release_dir(args.artifacts,files,candidate_hash)
    if args.strict:
        require(args.previous and args.artifacts, "Provide --previous and --artifacts")
        verify_matrix(rows)
    result.update(ok=True, strict=args.strict)
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--previous",type=Path,help="Trusted previous generic XPI, read without executing it")
    p.add_argument("--desktop",action="append",type=Path,default=[],help="One offline check directory, repeat as needed")
    p.add_argument("--artifacts",type=Path,help="Final distribution folder containing SHA256SUMS.txt")
    p.add_argument("--strict",action="store_true",help="Require compatibility, artifacts, four desktop checks and a kit test")
    p.add_argument("--report",type=Path,help="Write a new summary without paths or credentials")
    args=p.parse_args()
    try:
        summary=verify(args)
        text=json.dumps(summary,ensure_ascii=False,indent=2)
        if args.report:
            with args.report.open("x",encoding="utf8") as out:
                out.write(text+"\n")
        print(text)
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as e:
        p.exit(1,"CHECK FAILED · "+str(e)+"\n")


if __name__ == "__main__":
    main()
