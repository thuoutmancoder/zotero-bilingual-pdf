"""Greedy, local PP-FormulaNet_plus-S inference. No tokenizer executable or service."""
import json
import re
import numpy as np
from PIL import Image


def byte_decoder():
    """Reverse the ByteLevel alphabet used by the checked-in model vocabulary."""
    visible = set(range(33, 127)) | set(range(161, 173)) | set(range(174, 256))
    mapping = {chr(b): b for b in visible}
    for index, b in enumerate(sorted(set(range(256)) - visible)):
        mapping[chr(256 + index)] = b
    return mapping


ALPHABET = byte_decoder()


def chemical_spacing(text):
    # A TeX letter in a variable may legitimately be separated by a space.
    # Limit normalization to typed operators or element sequences followed by
    # a physical state, a stoichiometric subscript or a reaction separator.
    elements = re.compile(r"(?:He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ar|Ca|Sc|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|"
                          r"Ga|Ge|As|Se|Br|Kr|Rb|Sr|Zr|Nb|Mo|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|Xe|"
                          r"Cs|Ba|La|Ce|Nd|Sm|Eu|Gd|Dy|Yb|Hf|Ta|Re|Os|Ir|Pt|Au|Hg|Pb|Bi|"
                          r"[HBCNOFPSKVYIWU])+")
    def fix(m):
        word = m[2].replace(" ", "")
        return (m[1] + word) if elements.fullmatch(word) else m[0]
    text = re.sub(r"(\\mathrm\{|\+|\\(?:triangleq|to|rightarrow) )([A-Z](?: [A-Za-z]){1,10})"
                  r"(?=~?\((?:s|g|l|aq)\)|\\left\((?:s|g|l|aq)\\right\)|\}?_\{?\d)", fix, text)
    def operator(m):
        name = m[2].replace(" ", "")
        return m[1]+name+"}" if name in {"log","ln","sin","cos","tan","tanh","sinh","cosh","exp"} else m[0]
    return re.sub(r"(\\(?:operatorname|mathrm)\{)([a-z](?: [a-z]){1,4})\}", operator, text)


def normalize(text):
    # Strip whitespace between TeX delimiters without joining command names
    # to variables, e.g. \mu r. Preserve escaped spaces and prose in \text{}.
    text = re.sub(r'\\text\s*\{([^{}]*[\u4e00-\u9fff]+[^{}]*)\}', r'\1', text)
    text = re.sub(r'(?<!\\)\s+', lambda m: " " if
                  m.start() and m.end() < len(text) and
                  text[m.start()-1].isascii() and text[m.start()-1].isalpha() and
                  text[m.end()].isascii() and text[m.end()].isalpha() else "", text).replace('"', '')
    return chemical_spacing(text)


def clean_margins(crop):
    """Tighten only the model input. Keep the full PDF region for painting.

    A full-width display can share a bounding box with the bottom edge of a
    preceding line and a distant, isolated equation number. Require whitespace
    between bands. Never remove a touching exponent, fraction or radical.
    """
    pixels = np.asarray(crop.convert("L"))
    ink = pixels < 175
    h, w = ink.shape
    if min(w, h) < 12 or not ink.any():
        return crop

    def bands(axis):
        indices = np.flatnonzero(axis)
        cuts = np.flatnonzero(np.diff(indices) > 1)
        return list(zip(indices[np.r_[0, cuts + 1]], indices[np.r_[cuts, len(indices)-1]] + 1))

    def likely_number(mask):
        # A separated group of ink with two narrow, near-symmetric, tall
        # boundaries. Reject right-hand terms such as +C or a single symbol.
        ys = np.flatnonzero(mask.any(axis=1))
        if not len(ys):
            return False
        mask = mask[ys[0]:ys[-1]+1]
        marks = bands(mask.any(axis=0))
        if not 3 <= len(marks) <= 7:
            return False
        height = len(mask)
        left, right = marks[0], marks[-1]
        for a, b in (left, right):
            if b-a > .46*height or mask[:, a:b].any(axis=1).sum() < .8*height:
                return False
        if right[1]-left[0] > 3*height:
            return False
        # An opening parenthesis curves towards the left at mid-height.
        for a, b in (left, right):
            col = mask[:, a:b].astype(float)
            if a == right[0]:
                col = col[:, ::-1]
            dy = max(1, height//4)
            middle = np.where(col[dy:-dy])[1]
            outer = np.r_[np.where(col[:dy])[1], np.where(col[-dy:])[1]]
            if not len(middle) or not len(outer) or outer.mean() <= middle.mean() + .08*(b-a):
                return False
        return True

    rows = bands(ink.any(axis=1))
    top, bottom = 0, h
    if len(rows) > 1:
        a, b = rows[0]
        gap = rows[1][0] - b
        if a <= 1 and b < .24*h and gap >= max(4, .14*h, 1.25*(b-a)) and b+gap < .55*h:
            top = int(b + gap//2)
        a, b = rows[-1]
        gap = a - rows[-2][1]
        if b >= h-1 and h-a < .24*h and gap >= max(4, .14*h, 1.25*(b-a)) and a-gap > .45*h:
            bottom = int(a-gap//2)
        if b >= h-1 and h-a < .15*h and gap >= max(5, .09*h, h-a) and top and a > .75*h:
            bottom = int(a-gap//2)
        if a > .60*h and gap > max(4,.08*h) and not ink[a:b, :int(.78*w)].any() and likely_number(ink[a:b]):
            bottom = int(a-gap//2)
    content = ink[top:bottom]
    cols = bands(content.any(axis=0))
    right = w
    if len(cols) >= 2:
        index = max(range(1, len(cols)), key=lambda i: cols[i][0] - cols[i-1][1])
        left_edge, right_edge = cols[index-1][1], cols[index][0]
        height = int(np.ptp(np.flatnonzero(content.any(axis=1)))) + 1
        label = cols[-1][1] - right_edge
        body = left_edge - cols[0][0]
        if (right_edge - left_edge > max(1.7*height, .10*w) and
                right_edge > .65*w and label < min(.16*w, 2.6*height) and body > 2*label and
                likely_number(content[:, right_edge:])):
            right = int(left_edge + 2)
    return crop.crop((0, top, right, bottom)) if (top, right, bottom) != (0, w, h) else crop


def prepare(crop):
    """Match the published 384-square transform, bounding pathological aspect ratios."""
    rgb = np.asarray(clean_margins(crop).convert("RGB"))[:, :, ::-1].copy()
    source = Image.fromarray(rgb)
    gray = np.asarray(source.convert("L"))
    low, high = int(gray.min()), int(gray.max())
    if high <= low:
        return None
    y, x = np.nonzero(gray < low + (high - low) * 200 / 255)
    if len(x) < 4:
        return None
    cut = source.crop((int(x.min()), int(y.min()), int(x.max()) + 1, int(y.max()) + 1))
    w, h = cut.size
    if max(w, h) <= 32 * min(w, h):
        size = (384*w//min(w, h), 384*h//min(w, h))
    else:
        size = (max(1, 12288*w//max(w, h)), max(1, 12288*h//max(w, h)))
    cut = cut.resize(size, Image.Resampling.BILINEAR)
    cut.thumbnail((384, 384))
    dst = Image.new("RGB", (384, 384))
    dst.paste(cut, ((384-cut.width)//2, (384-cut.height)//2))
    data = (np.asarray(dst, dtype=np.float32) / 255 - np.float32(.7931)) / np.float32(.1738)
    mono = data @ np.array([.114, .587, .299], dtype=np.float32)
    return mono[None, None]


class Formula:
    def __init__(self, directory, session):
        self.vocab = json.loads((directory / "formula.json").read_bytes())
        self.encoder = session("formula-encoder")
        self.decoder = session("formula-step")
        self.outputs = [x.name for x in self.encoder.get_outputs()]

    def tokens(self, pixels):
        values = self.encoder.run(None, {"x": pixels})
        if not all(np.isfinite(t).all() for t in values):
            return []
        feed = dict(zip(self.outputs, values))
        cache = ["past_" + name + str(i) for i in range(2) for name in ("key", "value")]
        ids = np.zeros((1, 3), np.int64)
        for key in cache:
            feed[key] = np.empty((1, 16, 0, 24), np.float32)
        result = []
        for off in range(0, 1023, 3):
            feed["ids"] = ids
            feed["position"] = np.array([[off+2, off+3, off+4]], np.int64)
            ids, *states = self.decoder.run(None, feed)
            feed.update(zip(cache, states))
            for token in ids[0]:
                if token == 2:
                    return result
                result.append(int(token))
            if len(result) >= 48 and result[-16:] == result[-32:-16] == result[-48:-32]:
                return []  # never use a degenerate or incomplete decode
        return []

    def read(self, crop):
        pixels = prepare(crop)
        if pixels is None:
            return ""
        ids = self.tokens(pixels)
        if not ids or 3 in ids:
            return ""
        try:
            chars = "".join(self.vocab[t] for t in ids if 23 <= t < len(self.vocab))
            text = normalize(bytes(ALPHABET[c] for c in chars).decode("utf-8"))
        except (UnicodeError, KeyError):
            return ""
        if not text or len(text) > 2500 or any(ord(c) < 32 for c in text):
            return ""
        return text
