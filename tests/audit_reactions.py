"""Find typeset reactions from the original glyphs in an alternating bilingual PDF.

Independent of the extension's formula list. Compares *visible* glyphs (including
baselines and script sizes), selection order and LaTeX in both output formats.
An optional second argument supplies the corresponding side-by-side PDF.
Use this for born-digital articles with the original panel first, at original
scale. Does not infer or balance chemistry. Only counts and locations are logged.
"""
import argparse
from collections import Counter
import json
from pathlib import Path
import re
import unicodedata

import pymupdf as pdf
from audit_exports import formula_alts


def visible(page, shift=0):
    for run in page.get_texttrace():
        if run["opacity"] < .5 or run["type"] not in (0, 1):
            continue
        for code, _, (x, y), _ in run["chars"]:
            if code <= 0 or code > 0x10FFFF or chr(code).isspace() or x < shift:
                continue
            yield chr(code), x - shift, y, run["size"]


def reactions(glyphs):
    """Accept isolated stoichiometric rows with a baseline plus and small indices."""
    for c, x, y, em in glyphs:
        if c not in "=→⇌↔" or not 4 < em < 32:
            continue
        # Walk outwards to the first column gap. Do not use the PDF's
        # text order: a journal may draw every index in one final pass.
        near = sorted((p for p in glyphs if abs(p[2] - y) < .58 * em and
                       .44 * em < p[3] < 1.28 * em), key=lambda p: p[1])
        cells = [[]]
        for p in near:
            if cells[-1] and p[1] - cells[-1][-1][1] > 1.65 * em:
                cells.append([])
            cells[-1].append(p)
        row = next((r for r in cells if (c, x, y, em) in r), ())
        base = "".join(v for v, _, b, h in row if abs(b - y) < .14 * em and h > .84 * em)
        if base.count(c) != 1 or "+" not in base or not re.fullmatch(
                r"[0-9A-Za-z()[\]+·⋅∙.]+[=→⇌↔][0-9A-Za-z()[\]+·⋅∙.]+", base):
            continue
        if any(re.search(r"(?<![A-Z])[a-z]|[a-z]{2}", part) or not re.search(r"[A-Z]", part)
               for part in base.split(c)):
            continue
        if not re.search(r"[A-Z][a-z]|[A-Z]{2}", base):
            continue
        if sum(v.isdigit() and b > y + em * .09 and h < em * .87 for v, _, b, h in row) < 2:
            continue
        yield row, (x, y, em)


def flatten(tex):
    for old, new in [(r"\mathrm", ""), (r"\cdot", "·"), (r"\to", "→"),
                     (r"\rightleftharpoons", "⇌"), (r"\leftrightarrow", "↔")]:
        tex = tex.replace(old, new)
    return re.sub(r"[\s{}_^]", "", tex)


def normalize(t):
    return unicodedata.normalize("NFKC", t).replace("−", "-").replace("⋅", "·").replace("∙", "·")


def audit(dual, spread=None):
    report = {"reactions": 0, "glyphs": 0, "max_error_pt": 0., "regions": [], "issues": []}
    with pdf.open(dual) as doc:
        if not doc.page_count or doc.page_count % 2:
            raise ValueError("Expected alternating PDF with original first")
        paired = pdf.open(spread) if spread else None
        try:
            if paired and len(paired) * 2 != len(doc):
                raise ValueError("Different page counts")
            for i in range(len(doc) // 2):
                en, zh = doc[2*i], doc[2*i+1]
                bands = list(reactions(list(visible(en))))
                if not bands:
                    continue
                outputs = [("dual", zh, 0)]
                if paired:
                    other = paired[i]
                    outputs.append(("spread", other, other.rect.width - en.rect.width))
                for row, (x, y, em) in bands:
                    report["reactions"] += 1
                    report["glyphs"] += len(row)
                    report["regions"].append([i+1, round(x, 2), round(y, 2), len(row)])
                for key, page, offset in outputs:
                    actual = list(visible(page, offset))
                    formulas = Counter(normalize(flatten(v)) for v in formula_alts(page, bool(offset)))
                    for row, (x, y, em) in bands:
                        loc = [key, i+1, round(x), round(y)]
                        segment = [v for v in actual if row[0][1]-.25 < v[1] < row[-1][1]+.25
                                   and abs(v[2] - y) < em * .58]
                        if len(row) != len(segment):
                            report["issues"].append(loc + ["glyph count", len(row), len(segment)])
                            continue
                        ordered = sorted(segment, key=lambda p: p[1])
                        for a, b in zip(row, ordered):
                            delta = max(abs(m-n) for m, n in zip(a[1:], b[1:]))
                            report["max_error_pt"] = round(max(report["max_error_pt"], delta), 5)
                            if normalize(a[0]) != normalize(b[0]) or delta > .10:
                                report["issues"].append(loc + ["glyph or baseline"])
                                break
                        copied = normalize("".join(v[0] for v in segment))
                        if formulas[copied] < 1:
                            report["issues"].append(loc + ["LaTeX or reading order"])
                        else:
                            formulas[copied] -= 1
        finally:
            if paired:
                paired.close()
    return report


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("dual", type=Path)
    cli.add_argument("spread", type=Path, nargs="?")
    cli.add_argument("--expect", type=int, help="Fail if a known reaction count changes")
    args = cli.parse_args()
    result = audit(args.dual, args.spread)
    print(json.dumps(result))
    raise SystemExit(int(bool(result["issues"]) or
                         args.expect is not None and result["reactions"] != args.expect))

