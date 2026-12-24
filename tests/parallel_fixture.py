"""Create different PDFs with the same filename, then verify every exported pair."""
import json
import re
import sys
from pathlib import Path


def create(root):
    from PIL import Image, ImageDraw, ImageFont
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen.canvas import Canvas

    names = "Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliet Kilo Lima".split()
    manifest = []
    for i, name in enumerate(names):
        dest = root / name
        dest.mkdir()
        width, height = 490 + 5*i, 620 + 4*i
        source = dest / "source.pdf"
        c = Canvas(str(source), pagesize=(width,height))
        pages = 2+i%2
        for j, word in enumerate(["one", "two", "three"][:pages]):
            c.bookmarkPage(word)
            c.addOutlineEntry(f"{name} {word}",word)
            text = f"The {name} sample on page {word} was measured after cooling."
            if j == 1 and i in (0,1,2,10):
                # Trigger real OCR, including concurrent access to fallback Tesseract.
                im = Image.new("RGB",(width*3,height*3),"white")
                draw = ImageDraw.Draw(im)
                font = ImageFont.truetype("C:/Windows/Fonts/arial.ttf",36)
                for k in range(5):
                    draw.text((100,200+k*59),text,fill="#172735",font=font)
                c.drawImage(ImageReader(im),0,0,width=width,height=height)
            else:
                c.setFont("Helvetica",12)
                for k in range(3):
                    c.drawString(36,height-72-k*24,text)
            c.showPage()
        c.save()
        manifest.append(dict(name=name,pages=pages,width=width,height=height))
    (root/"parallel.json").write_text(json.dumps(manifest),encoding="utf-8")


def verify(root):
    import pypdfium2 as pdf
    from pypdf import PdfReader
    report=json.loads((root/"result.json").read_bytes())
    assert report["ok"],report
    total=0
    for i,record in enumerate(json.loads((root/"parallel.json").read_bytes())):
        folder=root/record["name"]
        ref=pdf.PdfDocument(folder/"source.pdf")
        for mode in ("Dual","Spread"):
            path=folder/(mode+".pdf")
            doc=pdf.PdfDocument(path)
            assert len(doc)==len(ref)*(2 if mode=="Dual" else 1),path
            labels=PdfReader(path).page_labels
            for j in range(len(ref)):
                original=doc[2*j if mode=="Dual" else j]
                if mode=="Dual":
                    assert labels[j*2+1].startswith("译"),(path,labels)
                    assert original.render(scale=.6).to_pil().tobytes()==ref[j].render(scale=.6).to_pil().tobytes(),(path,j)
                target=doc[j*2+1 if mode=="Dual" else j]
                assert abs(target.get_height()-record["height"])<.2,(path,j)
                expected=record["width"] if mode=="Dual" else 2*record["width"]+14
                assert abs(target.get_width()-expected)<.2,(path,j,target.get_width())
                text="".join(target.get_textpage().get_text_bounded().split())
                ids=re.findall(r"样品(\d+)第(\d+)页",text)
                assert set(ids)=={(str(1000+i),str(j+1))},(path,j,text[:160])
                total+=1
    print("All",total,"translated pages match the correct source, document, page and format.")


if __name__=="__main__":
    verify(Path(__file__).resolve().parent.parent/".qa"/sys.argv[1])
