"""Score secondary readings of a few ambiguous scientific tokens. No OCR dependencies."""
import re

_NUMBER = re.compile(r"(?<![\w@/])[0-9][0-9oIl]{1,15}(?!\w)")
_DIGITS = str.maketrans("oIl", "011")
# A zero before a non-zero subscript can be the oxygen in an oxide.
# Require realistic element notation, avoid decimal fractions and sample IDs.
_OXIDE = re.compile(r"(?<![A-Za-z0-9])((?:[A-Z][a-z]?[1-9]?){1,8})0([1-9])(?!\w|\.\d)")
_LABEL = re.compile(r"\b(?:id|batch|grade|label|code|sample|serial|model|type|alloy|no)\.?\s*[:#=-]?\s*$", re.I)
_ELEMENTS = frozenset("""
H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr
Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm
Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No
Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og
""".split())


def alternatives(text):
    """Return candidates to verify, never unconditional text substitutions."""
    def numeric(match):
        t = match[0]
        if t.isdecimal() or t.endswith(("I", "l")):
            return t
        return t.translate(_DIGITS)
    digits = _NUMBER.sub(numeric, text)
    if digits != text:
        return "number", digits
    if "0" not in text:
        return None

    def oxide(match):
        prefix = match[1]
        symbols = re.findall(r"[A-Z][a-z]?", prefix)
        if (sum(map(len, symbols)) < 2 or not all(s in _ELEMENTS for s in symbols)
                or _LABEL.search(text[max(0,match.start()-24):match.start()])):
            return match[0]
        return prefix + "O" + match[2]
    oxygen = _OXIDE.sub(oxide, text)
    if oxygen != text:
        return "oxide", oxygen
    return None


def same_content(text, candidate):
    return "".join(text.split()) == "".join(candidate.split())


def review(lines, infer):
    """Keep original geometry and spacing. Disagreements always retain the primary read."""
    pending = {"number": {}, "oxide": {}}
    for box, (_, text) in lines.items():
        candidate = alternatives(text)
        if candidate:
            kind, expected = candidate
            if len(pending[kind]) < (32 if kind == "number" else 12):
                pending[kind][box] = expected
    numbers = pending["number"]
    if numbers:
        for box, score, text in infer(numbers, "context"):
            if score > lines[box][0] and text == numbers[box]:
                lines[box] = score, text

    oxides = pending["oxide"]
    # For compounds require agreement on the *entire line*, aside from spacing,
    # at two different horizontal scales. Never modify isolated 0 / O glyphs.
    if oxides:
        agree = {}
        for box, score, text in infer(oxides, "wide"):
            if score >= .90 and same_content(text, oxides[box]):
                agree[box] = score
        if agree:
            for box, score, text in infer(agree, "wider"):
                if (score >= .90 and (score + agree[box]) / 2 >= lines[box][0] - .01
                        and same_content(text, oxides[box])):
                    lines[box] = min(agree[box], score), oxides[box]
