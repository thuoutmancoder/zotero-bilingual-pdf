"""Bundle an offline desktop rehearsal with a verified Windows x64 or Apple Silicon kit."""
import argparse
from hashlib import sha256
from pathlib import Path
import re
import sys
import tarfile
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT/"tests"), str(ROOT/"local-ai/portable")]
import bundle_portable as kits
from tools import release

LABEL = {"windows-x64": "Windows-x64-CPU", "macos-arm64": "Mac-Apple芯片"}
FIXTURES = ["desktop_check.py", "isolated.py", "fixture-api.js", "smoke.js"]


def filename(platform):
    return LABEL[platform] + "-" + release.VERSION + (".zip" if platform.startswith("windows") else ".tar.gz")


def extras(platform, public):
    from synthetic import create
    win = platform.startswith("windows")
    files = {"Check/"+name: release.safe_file("tests/"+name) for name in FIXTURES}
    files["Check/kit-version.txt"] = release.safe_file("local-ai/portable/VERSION")
    launch = "CheckPlugin." + ("cmd" if win else "command")
    command = release.safe_file("tools/"+launch).decode()
    files[launch] = command.replace("\n", "\r\n").encode() if win else command.encode()
    readme = release.safe_file("tools/"+("Windows" if win else "Mac")+"试用.md").decode()
    readme = re.sub(r"^#+ ", "", readme, flags=re.MULTILINE)
    readme = re.sub(r"^\x60{3}.*\n", "", readme, flags=re.MULTILINE)
    readme = re.sub(r"\[([^\]]+)\]\((https://[^)]+)\)", r"\1（\2）", readme)
    readme = readme.replace("\x60","").replace("**","")
    files["先读我.txt"] = readme.replace("\n","\r\n").encode("utf-8-sig") if win else readme.encode()
    package = public / (release.NAME + ".xpi")
    release.check_xpi(package, release.sources())
    files[package.name] = package.read_bytes()
    for name, en in [("使用指南.html",False),("User-Guide.html",True)]:
        files[name] = (public/name).read_bytes()
        if files[name] != release.html_guide(en):
            raise ValueError("The offline guide has changed. First regenerate the release.")
    with TemporaryDirectory() as d:
        sample = Path(d)/"source.pdf"
        create(sample)
        files["Check/source.pdf"] = sample.read_bytes()
    return files


def native_files(platform, archive):
    prefix = kits.archive_root(platform) + "/"
    def item(path):
        if not path.startswith(prefix):
            raise ValueError("Wrong kit prefix")
        return path[len(prefix):]
    if platform.startswith("macos-"):
        with tarfile.open(archive, "r|gz") as stream:
            for member in stream:
                key = item(member.name)
                if key != "SHA256SUMS.txt":
                    yield key, stream.extractfile(member).read()
    else:
        with ZipFile(archive) as src:
            for path in src.namelist():
                key = item(path)
                if key != "SHA256SUMS.txt":
                    yield key, src.read(path)


def make(platform, public, target, verify=False):
    src = public / kits.filename(platform)
    release.check_kit(src)
    trial = extras(platform, public)
    def content():
        yield from native_files(platform, src)
        yield from sorted(trial.items())
    if verify:
        kits.verify(target, platform, trial=trial)
    else:
        kits.pack(platform, content(), target, trial=trial)
    # Verify every installed file against the corresponding regular release
    # receipt, plus the separately allowlisted, staged trial files.
    def manifest(path, trial):
        name = kits.archive_root(platform,trial) + "/SHA256SUMS.txt"
        if platform.startswith("macos-"):
            with tarfile.open(path, "r|gz") as stream:
                for m in stream:
                    if m.name == name:
                        return stream.extractfile(m).read().decode()
            raise ValueError("Missing manifest")
        with ZipFile(path) as z:
            return z.read(name).decode()
    expected = manifest(src,False).splitlines()
    expected.extend(f"{sha256(data).hexdigest()}  {key}" for key,data in trial.items())
    if sorted(expected) != sorted(manifest(target,True).splitlines()):
        raise ValueError("Trial runtime does not match the released kit")
    return release.digest(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public", type=Path, default=ROOT/"release"/release.VERSION/"发布文件")
    parser.add_argument("--out", type=Path, default=ROOT/"release"/release.VERSION/"设备试用")
    parser.add_argument("--platform", choices=sorted(LABEL), help="Build or verify one platform only")
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    sums = ""
    selected = [args.platform] if args.platform else list(LABEL)
    if args.platform and any((args.out / filename(p)).exists() for p in LABEL if p not in selected):
        parser.error("Use a separate --out for a single platform or omit --platform to check both.")
    for platform in selected:
        path = args.out / filename(platform)
        digest = make(platform, args.public, path, args.verify)
        sums += f"{digest}  {path.name}\n"
        print(path.name, path.stat().st_size, digest, flush=True)
    manifest = args.out / "SHA256SUMS.txt"
    if args.verify:
        if manifest.read_text("utf8") != sums:
            raise ValueError("Bad trial receipt")
    else:
        manifest.write_text(sums, encoding="utf8", newline="\n")


if __name__ == "__main__":
    main()
