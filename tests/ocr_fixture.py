"""Synthetic PDF with a real image-only page and a control page."""
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import ImageReader
from pathlib import Path

def create(root):
    c = Canvas(str(root/"scan.pdf"),pagesize=(540,630))
    c.setFont("Helvetica-Bold",16)
    c.drawString(35,564,"Magnetic properties of composite materials")
    c.setFont("Helvetica",12)
    c.drawString(35,532,"The measured signal was 210 dB above the reference value.")
    c.drawString(35,503,"The temperature of the sample was recorded after cooling.")
    c.showPage()
    factor = 4
    im = Image.new("RGB",(540*factor,630*factor),"white")
    d = ImageDraw.Draw(im)
    def write(x,y,s,pt=10,bold=False):
        ff=ImageFont.truetype(str(Path("C:/Windows/Fonts")/("arialbd.ttf" if bold else "arial.ttf")),round(pt*factor))
        d.text((x*factor,y*factor),s,font=ff,fill="#182935")
    write(32,31,"Microwave absorption in magnetic materials",19,True)
    write(32,71,"Effect of particle shape on the measured properties of iron composites",12)
    d.line((32*factor,101*factor,508*factor,101*factor),fill="#137675",width=5)
    for i,(x,title,lines) in enumerate([
        (32,"Sample preparation",[
            "Iron particles were mixed with a polymer",
            "matrix to prepare the test specimens.",
            "The samples were pressed into rings and",
            "kept at room temperature before testing.",
            "The average particle size was measured",
            "using a scanning electron microscope.",
            "The images show that the particles were",
            "uniformly distributed in the matrix."]),
        (282,"Magnetic measurements",[
            "The relative permeability was measured",
            "over a wide range of frequencies.",
            "The magnetic response varied with the",
            "shape and size of the particles.",
            "The reflection loss reached −45 dB at",
            "the optimum thickness of the sample.",
            "These results show that particle shape",
            "affects the absorption of microwaves."])]):
        write(x,124,title,13,True)
        for j,s in enumerate(lines):
            write(x,154+16*j+(10 if j>3 else 0),s,10.7)
    d.rounded_rectangle((32*factor,310*factor,508*factor,531*factor),radius=24,fill="#f1f6f8")
    for j in range(12):
        x=64+j*35
        h=[67,87,102,149,170,144,126,104,79,65,55,46][j]
        d.rectangle([x*factor,(504-h)*factor,(x+21)*factor,504*factor],fill="#167975" if j!=4 else "#cf6b34")
    write(33,546,"Figure 1. The distribution of particle sizes in the sample.",10.5)
    c.drawImage(ImageReader(im),0,0,540,630)
    c.showPage()
    c.save()
