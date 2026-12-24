"""Independent visual and text comparisons for Dual and Spread exports.

Requires PyMuPDF and numpy. Supply a pair of PDF paths, or two directories
with matching numeric prefixes on the files. This does not open Zotero or
write to any PDFs. Only page numbers and counts are included in the report.
"""
import argparse
import json
import re
from pathlib import Path

import numpy as np
import pymupdf as pdf


LEAK = re.compile(r"</?\s*su[bp]\s*>|⟦ZFM|\\(?:frac|sqrt|left|right|begin)\b|补充译文|�", re.I)
HAN = re.compile(r"[\u3400-\u9fff]")


def image(page, xoff, width, scale=.88):
    clip = pdf.Rect(xoff, 0, xoff + width, page.rect.height)
    mat = pdf.Matrix(scale, 0, 0, scale, -xoff * scale, 0)
    pix = page.get_pixmap(clip=clip, matrix=mat, colorspace=pdf.csGRAY, annots=False)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)


def difference(a, b):
    h, w = min(a.shape[0], b.shape[0]), min(a.shape[1], b.shape[1])
    if h < 8 or w < 8 or max(abs(a.shape[i]-b.shape[i]) for i in (0, 1)) > 1:
        return 255.0
    return float(np.abs(a[2:h-2, 2:w-2].astype(np.int16)-b[2:h-2, 2:w-2]).mean())


FORMULA_MARK = re.compile(rb"/Formula\s*<<\s*/Alt\s*<([^>]*)>\s*>>\s*BDC")


def formula_alts(page, panel=False):
    """Read the plugin's UTF-16 /Formula entries directly from the exported PDF."""
    if panel:
        # Spread includes original and translated Form XObjects. Its own
        # page content contains only references to those two panels.
        streams = (page.parent.xref_stream(xref) for xref, name, parent, _ in page.get_xobjects()
                   if not parent and name.startswith("Panel-"))
    else:
        streams = [page.read_contents()]
    result = []
    for buf in streams:
        for value in FORMULA_MARK.findall(buf or b""):
            raw = bytes.fromhex(value.decode("ascii"))
            if not raw.startswith(b"\xfe\xff"):
                raise ValueError("missing UTF-16BE marker")
            text = raw[2:].decode("utf-16-be")
            if not text.strip() or "\ufffd" in text or "\x00" in text:
                raise ValueError("missing or malformed formula")
            result.append(text)
    return result


def audit(dual, spread):
    out = {"pages": 0, "panels": 0, "formulas": 0, "han": 0, "links": 0, "max_gray_delta": 0.0, "issues": []}
    def flag(page, reason):
        out["issues"].append([page, reason])

    with pdf.open(dual) as a, pdf.open(spread) as b:
        if len(a) != len(b)*2 or not len(b):
            flag(0, "page count")
            return out
        for doc in [a, b]:
            for level, title, number in doc.get_toc():
                if number > len(doc):
                    flag(number, "outline destination")
        for i, spread_page in enumerate(b):
            en, zh = a[2*i], a[2*i+1]
            out["pages"] += 1
            width = en.rect.width
            gutter = spread_page.rect.width-2*width
            if (not 0 <= gutter <= 100 or abs(zh.rect.width-width)>.05 or
                    any(abs(p.rect.height-en.rect.height)>.05 for p in [zh, spread_page])):
                flag(i+1, "page size")
                continue
            strings = [re.sub(r"\s+", "", p.get_text()) for p in (en, zh, spread_page)]
            if strings[0]+strings[1] != strings[2]:
                flag(i+1, "panel text")
            if LEAK.search(strings[1]):
                flag(i+1, "unexpected marker")
            out["han"] += len(HAN.findall(strings[1]))
            try:
                src = formula_alts(en)
                formulas = formula_alts(zh)
                out["formulas"] += len(formulas)
                if src + formulas != formula_alts(spread_page, panel=True):
                    flag(i+1, "formula text layer")
            except ValueError:
                flag(i+1, "formula encoding")
            links = []
            for p in (en, zh, spread_page):
                current = p.get_links()
                links.append(len(current))
                out["links"] += len(current)
                for link in current:
                    if link.get("kind") == pdf.LINK_GOTO and not 0 <= link.get("page", -1) < len(p.parent):
                        flag(i+1, "internal destination")
                    rect = link.get("from")
                    if rect and not rect.is_empty and not rect.intersects(p.rect):
                        flag(i+1, "off-page link")
            if links[0]+links[1] != links[2]:
                flag(i+1, "panel links")
            for name, p, x in (("left", en, 0), ("right", zh, width+gutter)):
                err = difference(image(p, 0, width), image(spread_page, x, width))
                out["panels"] += 1
                out["max_gray_delta"] = max(out["max_gray_delta"], round(err, 5))
                if err > 1.5:
                    flag(i+1, "render "+name)
    return out


def index(folder):
    paths = sorted(folder.glob("*.pdf"))
    pairs = {}
    for path in paths:
        key = re.match(r"^\d+", path.name)
        if not key or key[0] in pairs:
            raise ValueError("Expected unique numeric filename prefixes")
        pairs[key[0]] = path
    if not pairs:
        raise ValueError("Empty PDF directory")
    return pairs


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("dual", type=Path)
    cli.add_argument("spread", type=Path)
    args = cli.parse_args()
    if args.dual.is_dir():
        left, right = index(args.dual), index(args.spread)
        if left.keys() != right.keys():
            raise ValueError("Different sets of paper numbers")
    else:
        left, right = {"pair": args.dual}, {"pair": args.spread}
    passed = True
    for key in left:
        result = audit(left[key], right[key])
        print(json.dumps({key: result}, ensure_ascii=False), flush=True)
        passed &= not result["issues"]
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
