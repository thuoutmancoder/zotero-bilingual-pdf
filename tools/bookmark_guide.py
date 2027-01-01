"""Add a chapter outline to the local print of the HTML guide (pypdf 6)."""
from pathlib import Path
import re
import argparse

from pypdf import PdfReader, PdfWriter
from pypdf.generic import Fit

from guide import DOC, EN_DOC, ROOT, VERSION


def chapters(en=False):
    items = re.findall(r"^## (\d+)\. (.+)$", (EN_DOC if en else DOC).read_text("utf-8"), flags=re.M)
    return [f"{int(n):02d} {title}" for n, title in items]


def chapter_pages(pdf, en=False):
    def flatten(s):
        return re.sub(r"\s+", "", s)
    pages = [flatten(p.extract_text()) for p in pdf.pages]
    if not pages or any(VERSION not in p for p in pages):
        raise ValueError("Check the printed version")
    if any(len(p) < 145 for p in pages):
        raise ValueError("Check page breaks in the printed guide")
    table = []
    for title in chapters(en):
        hits = [i for i, text in enumerate(pages) if flatten(title) in text]
        if len(hits) != 1:
            raise ValueError(f"Check chapter: {title}")
        table.append((title, hits[0]))
    pages_found = [p for _, p in table]
    if not table or pages_found[0] != 0 or pages_found != sorted(pages_found) or pages_found[-1] >= len(pages):
        raise ValueError("Unexpected chapter/page mapping")
    return table


def check(path, en=False):
    pdf = PdfReader(path, strict=True)
    if not pdf.metadata or VERSION not in str(pdf.metadata.title):
        raise ValueError("Check the title and version of the PDF guide")
    pairs = chapter_pages(pdf, en)
    if [(a.title, pdf.get_destination_page_number(a)) for a in pdf.outline] != pairs:
        raise ValueError("Guide bookmarks are missing or incorrect")
    if pdf.attachments or any(p.get("/Annots") for p in pdf.pages):
        raise ValueError("The print should not contain extra files or external links")
    print("Verified guide:", len(pdf.pages), "pages,", len(pairs), "chapters")


def finish(filename, en=False, dest=None):
    src = Path(filename)
    dest = Path(dest) if dest else ROOT / "output" / "pdf" / ("User-Guide.pdf" if en else "使用指南.pdf")
    if src.resolve() == dest.resolve():
        raise ValueError("Specify the unmodified browser print")
    reader = PdfReader(src, strict=True)
    if reader.outline:
        raise ValueError("Use the original print without a generated outline")
    # Preserve all printed page streams and the accessibility tree. Cloning
    # the tagged Chrome output may expand inline objects into extra entries.
    book = PdfWriter(reader, incremental=True, strict=True)
    title = "Bilingual PDF for Zotero" if en else "Zotero 双语全文翻译使用指南"
    book.add_metadata({"/Title": f"{title} · {VERSION}",
                       "/Creator": "Bilingual PDF for Zotero",
                       "/Subject": "Installation, translation, recognition and output" if en else "安装、服务配置、本地识别和 PDF 输出"})
    for name, page in chapter_pages(reader, en):
        book.add_outline_item(name, page, fit=Fit.fit())
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".pdf.part")
    book.write(str(tmp))
    check(tmp, en)
    if not tmp.read_bytes().startswith(src.read_bytes()):
        raise ValueError("Printed page data changed")
    tmp.replace(dest)
    print(dest)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input",type=Path)
    parser.add_argument("--en", action="store_true")
    parser.add_argument("--out", type=Path)
    args=parser.parse_args()
    finish(args.input, args.en, args.out)
