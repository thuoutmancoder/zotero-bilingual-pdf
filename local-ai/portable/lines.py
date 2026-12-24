"""PP-OCRv5 mobile on CPU. Run-length components and CTC character decoding.

Coordinates are normalized against the original page. Uncertain OCR never
replaces text or formula geometry on its own. The host reconciles each row.
"""
import json
import math
import numpy as np
from PIL import Image

from backend import checked_outputs
from row_review import review

MEAN = np.array([.485, .456, .406], np.float32)
STD = np.array([.229, .224, .225], np.float32)


def components(binary):
    """8-connected label bounds without a platform-dependent CV extension."""
    # Raster order union-find over runs, not individual pixels.
    rows, borders = np.nonzero(np.diff(binary, axis=1, prepend=False, append=False))
    if len(rows) > 200_000:
        raise ValueError("Noisy page")
    sets, rectangles = [], []

    def root(k):
        while sets[k] != k:
            sets[k] = sets[sets[k]]
            k = sets[k]
        return k

    previous, current = [], []
    last_y = -2
    start = 0
    for y, l, r in zip(rows[::2].tolist(), borders[::2].tolist(), borders[1::2].tolist()):
        if y != last_y:
            previous = current if y == last_y + 1 else []
            current = []
            start = 0
            last_y = y
        while start < len(previous) and previous[start][1] < l:
            start += 1
        j = start
        key = None
        while j < len(previous) and previous[j][0] <= r:
            other = root(previous[j][2])
            if key is None:
                key = other
            elif key != other:
                sets[other] = key
                a, b, c, d = rectangles[other]
                x0, y0, x1, y1 = rectangles[key]
                rectangles[key] = min(a, x0), min(b, y0), max(c, x1), max(d, y1)
            j += 1
        if key is None:
            key = len(sets)
            sets.append(key)
            rectangles.append((l, y, r, y+1))
        else:
            x0, y0, x1, _ = rectangles[key]
            rectangles[key] = min(l, x0), y0, max(r, x1), y+1
        current.append((l, r, key))
    for key, rect in enumerate(rectangles):
        if sets[key] == key:
            yield rect


def detection_boxes(bitmap):
    """Apply DB probability thresholds and expand the shrunken text masks."""
    h, w = bitmap.shape
    result = []
    for left, top, right, bottom in components(bitmap > .3):
        width, height = right-left, bottom-top
        if min(width, height) < 3 or width * height < 16:
            continue
        region = bitmap[top:bottom, left:right]
        if region.mean() < .6:
            continue
        # Equivalent area/perimeter expansion for near-axis-aligned lines.
        pad = 1.5 * (width-1) * (height-1) / (2 * (width + height - 2))
        box = (max(0, (left-pad)/w), max(0, (top-pad)/h),
               min(1, (right-1+pad)/w), min(1, (bottom-1+pad)/h))
        result.append(box)
        if len(result) == 1000:
            break
    return result


def crop_box(image, box):
    return tuple(round(v * k) for v, k in zip(box, image.size * 2))


class Lines:
    def __init__(self, directory, session):
        self.chars = json.loads((directory / "characters.json").read_bytes())
        self.det, self.rec = session("det"), session("rec")

    def locate(self, image):
        ratio = min(1, 1280 / max(image.size))
        size = tuple(max(32, round(n*ratio/32)*32) for n in image.size)
        scaled = image.resize(size, Image.Resampling.BILINEAR)
        bgr = np.asarray(scaled, np.float32)[:, :, ::-1]
        a = ((bgr / 255 - MEAN) / STD).transpose((2, 0, 1))
        out = checked_outputs(self.det.run(None, {"x": a[None]}))[0]
        return detection_boxes(out[0, 0])

    def decode(self, scores):
        if scores.shape[-1] != len(self.chars):
            raise ValueError("Character dictionary and model disagree")
        ids = scores.argmax(axis=1)
        keep = (ids != 0) & np.r_[True, ids[1:] != ids[:-1]]
        if not keep.any():
            return 0, ""
        glyphs = ids[keep]
        score = float(scores[np.flatnonzero(keep), glyphs].mean())
        return score, "".join(self.chars[i] for i in glyphs).strip()

    def infer(self, image, boxes, mode=None):
        samples = []
        for box in boxes:
            x0, y0, x1, y1 = crop_box(image, box)
            scale = 1.
            if mode:
                h = y1-y0
                if mode == "context":
                    dx, dy = max(1, round(h*.12)), max(1, round(h*.16))
                elif mode == "wide":
                    dx, dy, scale = round(h*.07), 0, 1.25
                else:
                    dx, dy, scale = round(h*.1), 0, 1.34
                x0, y0 = max(0, x0-dx), max(0, y0-dy)
                x1, y1 = min(image.width, x1+dx), min(image.height, y1+dy)
            w, h = x1-x0, y1-y0
            if min(w, h) < 3 or h > 2*w:
                continue
            samples.append((min(3200, math.ceil(scale*48*w/h)), (x0, y0, x1, y1), box))
        samples.sort(key=lambda row: row[0])
        start = 0
        while start < len(samples):
            # The probability tensor has 18k symbols at every step. Limit
            # the longest lines to a single sample on small-memory machines.
            n = 1 if mode or samples[min(start+3, len(samples)-1)][0] > 736 else 4
            batch = samples[start:start+n]
            start += len(batch)
            width = max(320, batch[-1][0])
            buf = np.zeros((len(batch), 3, 48, width), np.float32)
            for i, (line_w, rect, _) in enumerate(batch):
                sample = image.crop(rect).resize((line_w, 48), Image.Resampling.BILINEAR)
                buf[i, :, :, :line_w] = (np.asarray(sample, np.float32)[:, :, ::-1].transpose(2, 0, 1) / 127.5 - 1)
            result = checked_outputs(self.rec.run(None, {"x": buf}))[0]
            for (_, _, box), scores in zip(batch, result):
                conf, text = self.decode(scores)
                if .40 <= conf <= 1 and 0 < len(text) <= 800:
                    yield box, conf, text
            del result

    def read(self, image):
        lines = {box: (conf, text) for box, conf, text in self.infer(image, self.locate(image))}
        # Secondary crops never change row locations or supersede an
        # unambiguous primary result. Skip optional rechecks on resource errors.
        try:
            review(lines, lambda boxes, mode: self.infer(image, boxes, mode))
        except (MemoryError, RuntimeError, ValueError):
            pass
        rows = [[[round(n, 6) for n in box], round(conf, 4), text]
                for box, (conf, text) in lines.items()]
        return sorted(rows, key=lambda row: (row[0][1], row[0][0]))[:700]
