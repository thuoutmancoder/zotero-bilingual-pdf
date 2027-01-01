"""Independent visual and text comparisons for Dual and Spread exports.

Requires PyMuPDF and numpy. Supply a pair of PDF paths, or two directories
with matching numeric prefixes on the files. Pass --original to compare
the original pages with the input, independently of agreement between
the exports. No PDF is modified. Reports omit the text and link addresses.
"""
import argparse
from collections import Counter
from contextlib import nullcontext
from hashlib import sha256
import json
import re
from pathlib import Path


LEAK = re.compile(r"</?\s*su[bp]\s*>|⟦ZFM|\\(?:frac|sqrt|left|right|begin)\b|补充译文|�", re.I)
HAN = re.compile(r"[\u3400-\u9fff]")


def image(page, xoff, width, scale=.88):
    import numpy as np
    import pymupdf as pdf
    clip = pdf.Rect(xoff, 0, xoff + width, page.rect.height)
    mat = pdf.Matrix(scale, 0, 0, scale, -xoff * scale, 0)
    pix = page.get_pixmap(clip=clip, matrix=mat, colorspace=pdf.csGRAY, annots=False)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)


def difference(a, b):
    import numpy as np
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


def link_targets(links, internal, *, side=None, middle=None):
    """Count the same logical destinations in both physical page layouts."""
    if (side is None) == (middle is None):
        raise ValueError("Supply a dual-page side or a spread midpoint")
    targets = Counter()
    for link in links:
        kind, page = link.get("kind"), link.get("page")
        if middle is None:
            panel = side
            if kind in internal and isinstance(page, int) and page >= 0:
                page //= 2
        else:
            rect = link.get("from")
            panel = int(rect[0]+rect[2] > 2*middle) if rect is not None else None
        # Repeated identical hyperlinks may be intentional. Launch and
        # remote-file targets do not use the new document's page numbers.
        targets[panel, kind, page, link.get("uri"), link.get("name"),
                link.get("nameddest"), link.get("file")] += 1
    return targets


def source_differences(before, after):
    """Do not assume that two matching exports also match the source."""
    def faces(p):
        return sorted(tuple(f[1:5]) for f in p.get_fonts())

    def pixels(p):
        # Render the visible RGB page without viewer-drawn annotations.
        pix = p.get_pixmap(annots=False, alpha=False)
        return pix.width, pix.height, sha256(pix.samples_mv).digest()

    if tuple(before.rect) != tuple(after.rect):
        yield "source dimensions"
    if before.get_text() != after.get_text():
        yield "source text"
    if faces(before) != faces(after):
        yield "source fonts"
    if pixels(before) != pixels(after):
        yield "source rendering"


def audit(dual, spread, original=None):
    import pymupdf as pdf
    out = {"pages": 0, "panels": 0, "formulas": 0, "han": 0, "links": 0, "max_gray_delta": 0.0, "issues": []}
    internal = (pdf.LINK_GOTO, pdf.LINK_NAMED)
    def flag(page, reason):
        out["issues"].append([page, reason])

    with (pdf.open(dual) as a, pdf.open(spread) as b,
          (pdf.open(original) if original is not None else nullcontext()) as source):
        if len(a) != len(b)*2 or not len(b):
            flag(0, "page count")
            return out
        if source is not None:
            out["source_matches"] = 0
            if len(source) != len(b):
                flag(0, "source page count")
                return out
        for doc in [a, b]:
            for level, title, number in doc.get_toc():
                if number > len(doc):
                    flag(number, "outline destination")
        for i, spread_page in enumerate(b):
            en, zh = a[2*i], a[2*i+1]
            out["pages"] += 1
            if source is not None:
                mismatches = list(source_differences(source[i], en))
                for reason in mismatches:
                    flag(i+1, reason)
                out["source_matches"] += int(not mismatches)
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
                links.append(current)
                out["links"] += len(current)
                for link in current:
                    if link.get("kind") == pdf.LINK_GOTO and not 0 <= link.get("page", -1) < len(p.parent):
                        flag(i+1, "internal destination")
                    rect = link.get("from")
                    if rect and not rect.is_empty and not rect.intersects(p.rect):
                        flag(i+1, "off-page link")
            if len(links[0])+len(links[1]) != len(links[2]):
                flag(i+1, "panel links")
            else:
                left = link_targets(links[0], internal, side=0)
                right = link_targets(links[1], internal, side=1)
                if left + right != link_targets(links[2], internal, middle=spread_page.rect.width/2):
                    flag(i+1, "panel link destinations")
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
    cli.add_argument("--original", type=Path, help="Original PDF or directory with matching numeric prefixes")
    args = cli.parse_args()
    if any(p.is_dir() != args.dual.is_dir() for p in (args.spread, args.original) if p is not None):
        cli.error("Use either all files or all directories")
    if args.dual.is_dir():
        left, right = index(args.dual), index(args.spread)
        originals = index(args.original) if args.original is not None else {}
        if left.keys() != right.keys() or originals and left.keys() != originals.keys():
            raise ValueError("Different sets of paper numbers")
    else:
        left, right = {"pair": args.dual}, {"pair": args.spread}
        originals = {"pair": args.original}
    passed = True
    for key in left:
        result = audit(left[key], right[key], originals.get(key))
        print(json.dumps({key: result}, ensure_ascii=False), flush=True)
        passed &= not result["issues"]
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
