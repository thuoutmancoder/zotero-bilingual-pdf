"""Native ONNX worker. Uses only bundled files, standard streams and local models."""
import hashlib
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
MODELS = HERE / "models"
sys.path[:0] = [str(HERE), str(HERE.parent)]
from worker import configure, reserve_stdout, serve

if __name__ == "__main__":
    reply = reserve_stdout()
THREADS = configure()

from PIL import ImageDraw
from backend import Backend, checked_outputs, platform_id
from formula import Formula
from lines import Lines, crop_box
from vision import detect, layout_input, combine_regions


def verify_models():
    files = json.loads((HERE / "models.json").read_bytes())
    if set(files) != {"layout.onnx", "det.onnx", "rec.onnx", "formula-encoder.onnx",
                     "formula-step.onnx", "formula.json", "characters.json"}:
        raise ValueError("Unexpected model list")
    for name, sha in files.items():
        with (MODELS / name).open("rb") as src:
            if hashlib.file_digest(src, "sha256").hexdigest() != sha:
                raise ValueError("Unexpected model contents")


class Portable:
    def __init__(self):
        info = json.loads((HERE / "platform.json").read_bytes())
        if (info["platform"] != platform_id() or info["engine"] != "onnx"
                or info["schema"] != 1 or info.get("device") != "CPU"):
            raise RuntimeError("Wrong kit for this system")
        verify_models()
        self.backend = Backend(MODELS, THREADS)
        self.layout = self.backend.cpu("layout")
        self.ocr, self.formula = None, None

    def run(self, image, parse, hints):
        boxes, scores = checked_outputs(self.layout.run(None, layout_input(image)))
        result = {"regions": detect(boxes, scores), "device": "CPU", "engine": "onnx"}
        if not parse:
            return result
        candidates = combine_regions(result["regions"], hints)
        page = image.convert("RGB")
        drawing = ImageDraw.Draw(page)
        formulas = []
        warnings = set()
        for item in candidates:
            box, role = item["box"], item["role"]
            if role != "formula" or item["score"] < .48 or box[3]-box[1] > .28:
                continue
            rect = crop_box(page, box)
            if rect[2]-rect[0] < 4 or rect[3]-rect[1] < 4:
                continue
            try:
                if self.formula is None:
                    self.formula = Formula(MODELS, self.backend.cpu)
                value = self.formula.read(image.crop(rect))
                if value:
                    formulas.append([box, value])
            except Exception:
                # A bad formula should not invalidate text elsewhere on a page.
                warnings.add("formula")
            drawing.rectangle(rect, fill="white")
            if len(formulas) >= 60:
                break
        try:
            if self.ocr is None:
                self.ocr = Lines(MODELS, self.backend.cpu)
            rows = self.ocr.read(page)
        except Exception:
            warnings.add("ocr")
            rows = []
        order = [[x["box"], x["role"]] for x in sorted(candidates,
                 key=lambda x: (x["box"][1], x["box"][0]))]
        result["structure"] = {"rows": rows, "order": order[:240], "formulas": formulas,
                               "devices": {"det":"CPU","rec":"CPU","formula":"CPU"},
                               "warnings": sorted(warnings)}
        return result


if __name__ == "__main__":
    # Older clients may pass a device argument. No input changes the execution provider.
    serve(reply, Portable())
