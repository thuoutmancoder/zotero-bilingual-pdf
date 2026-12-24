"""Original two-page, two-column paper for offline PDF export tests."""
from math import exp
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib import colors


def create(destination):
    c = Canvas(str(destination), pagesize=(540, 720), invariant=1)
    c.setTitle("Magnetic properties of composite particles")
    c.setAuthor("Zotero Bilingual PDF")
    c.setSubject("Synthetic two-column test page with a reference sample")
    c.bookmarkPage("first")
    c.addOutlineEntry("Measured properties", "first")
    c.setFillColor(colors.HexColor("#153651"))
    c.setFont("Helvetica-Bold", 17)
    c.drawCentredString(270, 666, "Magnetic properties of composite particles")
    c.setFillColor(colors.HexColor("#158579"))
    c.rect(38, 640, 464, 2, stroke=0, fill=1)
    for x, subject in ((38, "Flakes"), (289, "Grains")):
        c.setFillColor(colors.HexColor("#153651"))
        c.setFont("Helvetica-Bold", 13)
        c.drawString(x, 605, subject + " in the medium")
        c.setFillColor(colors.black)
        c.setFont("Helvetica", 10)
        for i in range(19):
            c.drawString(x, 580 - 15*i, f"{subject} were measured in test {i+1} at 300 K.")
        c.linkRect("", "second", (x, 602, x + 120, 618), thickness=0)
    c.setFillColor(colors.HexColor("#ECF4F6"))
    c.roundRect(38, 92, 464, 184, 7, fill=1, stroke=0)
    c.setStrokeColor(colors.HexColor("#B6D4D6"))
    c.setLineWidth(.6)
    for j in range(5):
        c.line(58, 112 + j*35, 482, 112 + j*35)
    c.setFillColor(colors.HexColor("#148879"))
    for i in range(12):
        c.rect(61 + i*36, 112, 20, 140 * (1 - exp(-.42*(i+1))), fill=1, stroke=0)
    c.setFillColor(colors.black)
    c.drawCentredString(270, 70, "Figure 1. The saturation magnetization of FeSiCr particles is 182.2 emu per gram.")
    c.showPage()
    c.bookmarkPage("second")
    c.addOutlineEntry("Reference sample", "second")
    c.setFont("Helvetica-Bold", 16)
    c.drawCentredString(270, 655, "Reference sample for the magnetic measurements")
    c.setFont("Helvetica", 12)
    for i in range(20):
        c.drawString(42, 610 - i * 19, f"The absorbed power at each frequency was recorded for reference sample {i+1}.")
    c.showPage()
    c.save()
