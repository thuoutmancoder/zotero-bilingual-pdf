"""Shared page geometry. Regions stay in [0,1] until mapped to PDF coordinates."""
import numpy as np
from PIL import Image

LABELS = ("paragraph_title image text number abstract content figure_title formula table "
          "table_title reference doc_title footnote header algorithm footer seal chart_title "
          "chart formula_number header_image footer_image aside_text").split()


def detect(boxes, scores):
    # Keep the proposal thresholds and suppression common to every CPU.
    scores = scores[0]
    labels = scores.argmax(axis=0)
    confidence = scores.max(axis=0)
    proposals = np.where(np.isfinite(confidence) & (confidence >= 0.38))[0]
    ids = proposals[np.argsort(-confidence[proposals])][:1200]
    boxes = np.clip(boxes[0] / 480, 0, 1)
    area = np.prod(np.maximum(boxes[:, 2:] - boxes[:, :2], 0), axis=1)
    ids = ids[area[ids] > 0.00005]
    output = []
    while ids.size and len(output) < 180:
        i = ids[0]
        output.append({"role": LABELS[labels[i]], "score": round(float(confidence[i]), 4),
                       "box": [round(float(n), 5) for n in boxes[i]]})
        ids = ids[1:]
        overlap = np.minimum(boxes[i, 2:], boxes[ids, 2:]) - np.maximum(boxes[i, :2], boxes[ids, :2])
        inter = np.prod(np.maximum(overlap, 0), axis=1)
        union = area[i] + area[ids] - inter
        ids = ids[inter < .5 * union]
    return output


def layout_input(image):
    if image.width * image.height > 5_000_000 or image.format not in ("JPEG", "PNG"):
        raise ValueError("invalid frame")
    img = image.convert("RGB").resize((480, 480), Image.Resampling.BILINEAR)
    a = (np.asarray(img) / 255.0 - [.485, .456, .406]) / [.229, .224, .225]
    return {"image": a.transpose(2, 0, 1)[None].astype(np.float32),
            "scale_factor": np.ones((1, 2), dtype=np.float32)}


def combine_regions(initial, hints):
    regions = list(initial)
    # Avoid sending the same math twice or grouping two numbered
    # equations into one crop. Keep the detector's prose boxes intact.
    def shared(a,b):
        x=max(0,min(a[2],b[2])-max(a[0],b[0]))
        y=max(0,min(a[3],b[3])-max(a[1],b[1]))
        return x*y > .55*min((r[2]-r[0])*(r[3]-r[1]) for r in (a,b))
    # Preserve visual PP-DocLayout-S formula boxes when a single native hint matches them,
    # so outlined glyphs (e.g. left-hand alpha) and tall radicals are not cropped.
    # Only use hint boxes to rescue missed formulas or split stacked formulas (>=2 hints).
    valid_hints = [
        box for box in hints
        if isinstance(box, list) and len(box) == 4
        and all(isinstance(v, (int, float)) and 0 <= v <= 1 for v in box)
        and box[0] < box[2] and box[1] < box[3]
    ]
    for box in valid_hints:
        overlapping_formulas = [
            r for r in regions
            if r["role"] == "formula" and shared(r["box"], box)
        ]
        if overlapping_formulas and all(
            sum(1 for h in valid_hints if shared(r["box"], h)) == 1
            for r in overlapping_formulas
        ):
            continue
        regions = [
            r for r in regions
            if not (r["role"] in ("formula", "paragraph_title") and shared(r["box"], box))
        ]
        pad_x = max(0.006, (box[2] - box[0]) * 0.03)
        pad_y = max(0.0045, (box[3] - box[1]) * 0.14)
        padded = [
            round(max(0.0, box[0] - pad_x), 5),
            round(max(0.0, box[1] - pad_y), 5),
            round(min(1.0, box[2] + pad_x), 5),
            round(min(1.0, box[3] + pad_y), 5),
        ]
        regions.append({"box": padded, "role": "formula", "score": .99})
    return regions
