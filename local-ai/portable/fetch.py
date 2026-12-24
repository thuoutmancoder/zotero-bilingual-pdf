"""Explicit builder-only download of pinned CPython, wheels and model inputs. No installation."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest, sha256
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
RUNTIMES = json.loads((HERE / "runtimes.json").read_bytes())

MODELS = json.loads((HERE / "inputs.json").read_bytes())


def fetch(entry, directory, *, model=False):
    url = urlsplit(entry["url"])
    size = entry["size"]
    name = entry["name"]
    if model:
        valid = (entry in MODELS and url.netloc in {"huggingface.co", "paddle-model-ecology.bj.bcebos.com"}
                 and re.fullmatch(r"[A-Za-z0-9_+.-]+\.(onnx|tar)",name))
    else:
        valid = ((url.netloc == "files.pythonhosted.org" or
                  url.netloc == "github.com" and url.path.startswith("/astral-sh/python-build-standalone/releases/download/"))
                 and unquote(url.path.rsplit("/", 1)[-1]) == name
                 and re.fullmatch(r"[A-Za-z0-9_.+-]+\.(whl|tar\.gz)", name))
    if (url.scheme != "https" or not valid or not re.fullmatch("[0-9a-f]{64}", entry["sha256"])
            or not 0 < size <= 500_000_000):
        raise ValueError("Unexpected archive description")
    path = directory/name
    if path.exists() or path.is_symlink():
        if path.is_file() and not path.is_symlink() and path.stat().st_size == size:
            with path.open("rb") as fp:
                if file_digest(fp, "sha256").hexdigest() == entry["sha256"]:
                    return
        raise ValueError("Refusing to replace unrecognized file: " + name)
    with TemporaryDirectory(dir=directory) as tmp:
        pending = Path(tmp)/name
        h = sha256()
        read = 0
        req = Request(entry["url"], headers={"User-Agent":"Zotero-Bilingual-PDF-Builder/2.8"})
        with urlopen(req, timeout=90) as stream, pending.open("xb") as out:
            if urlsplit(stream.geturl()).scheme != "https":
                raise ValueError("Expected HTTPS")
            while chunk := stream.read(1024*1024):
                read += len(chunk)
                if read > size:
                    raise ValueError("Unexpected size: " + name)
                h.update(chunk)
                out.write(chunk)
        if read != size or h.hexdigest() != entry["sha256"]:
            raise ValueError("Download did not match pinned artifact: " + name)
        pending.rename(path)
        print("OK", name, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--downloads", type=Path, default=HERE/"downloads")
    parser.add_argument("--platform", action="append", choices=sorted(RUNTIMES))
    parser.add_argument("--models-only", action="store_true", help="only download the five inputs for convert.py")
    args = parser.parse_args()
    args.downloads.mkdir(exist_ok=True, parents=True)
    if args.models_only and args.platform:
        parser.error("--platform only selects runtime packages")
    files = MODELS if args.models_only else [f for platform in args.platform or RUNTIMES for f in RUNTIMES[platform]]
    unique = {f["name"]:f for f in files}
    if any(unique[f["name"]] != f for f in files):
        raise ValueError("Conflicting package pins")
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda f: fetch(f, args.downloads, model=args.models_only), unique.values()))
    print("Verified",len(unique),"files")


if __name__=="__main__":
    main()
