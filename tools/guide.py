"""Render one of the two self-contained guides from local Markdown and verified screenshots."""
import base64
from html import escape
import json
from pathlib import Path
import re
import struct
import argparse

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "src/manifest.json").read_bytes())["version"]
DOC = ROOT / "docs" / "使用指南.md"
EN_DOC = DOC.with_name("User-Guide.md")
IMAGES = ("setup", "service", "recognition", "kit", "equations", "proof", "fonts", "files", "limits", "usage")
EN_IMAGES = tuple("en_" + image for image in IMAGES)

CSS = """
:root{color-scheme:light;--ink:#192f35;--muted:#49626a;--accent:#9f412d;--line:#dce5e4;--teal:#106a66}
*{box-sizing:border-box}
html{scroll-padding-top:20px}
body{margin:0;background:#f3f7f6;color:var(--ink);font:16px/1.87 "Segoe UI","Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif}
a{color:var(--teal);text-underline-offset:.25em}
a:focus-visible{outline:3px solid #e59454;outline-offset:3px}
.wrap{max-width:1170px;margin:auto;padding:34px 24px 70px;display:grid;grid-template-columns:228px minmax(0,1fr);gap:26px;align-items:start}
nav{position:sticky;top:22px;max-height:calc(100vh - 44px);overflow:auto;padding:10px 0}
nav .brand{display:flex;align-items:center;font-size:16px;font-weight:700;color:#1b4044;margin:2px 0 5px}
.brand svg{width:36px;height:36px;margin-right:12px}
nav .version{font-size:13px;color:var(--muted);letter-spacing:.02em;padding:5px 0 15px;border-bottom:1px solid #cbd9d7}
nav a{color:var(--ink);font-size:14px;line-height:1.5;text-decoration:none;display:grid;grid-template-columns:28px 1fr;gap:5px;padding:11px 5px 11px 0}
nav a span{font:13px/1.6 Consolas,monospace;color:var(--accent)}
nav a:hover,nav a:focus{color:var(--teal);text-decoration:underline}
nav .links{margin:12px 0}
nav .hint{display:block;border-top:1px solid #cbd9d7;padding-top:13px;color:var(--muted);font-size:13px;line-height:1.7}
main{min-width:0;background:white;border:1px solid var(--line);border-radius:15px;overflow:hidden}
header{background:#103d41;color:white;padding:42px 6.5% 36px}
.kicker{color:#a0e3d5;font-size:13px;letter-spacing:.12em;font-weight:600}
h1,h2,h3{margin:0;line-height:1.45;text-wrap:pretty;break-after:avoid}
h1{font-size:clamp(26px,3vw,36px);margin:.35em 0}
header p{color:#e6f2ef;margin:10px 0 20px;font-size:16px}
header strong{color:white}
.actions{display:flex;flex-wrap:wrap;gap:10px}
.actions a{display:inline-block;padding:6px 14px;border:1px solid #89b1ae;border-radius:6px;text-decoration:none;font-size:14px;color:white}
.actions a:first-child{background:#effff9;color:#163f40;border-color:#effff9;font-weight:700}
.actions a:hover{background:#c7f8eb;color:#173e40}
section{padding:35px 6.5% 25px;border-bottom:1px solid var(--line)}
h2{display:flex;gap:14px;font-size:24px;align-items:baseline;margin-bottom:18px;color:#113c41}
h2 span{font:600 18px/1.4 Consolas,monospace;color:var(--accent)}
h3{font-size:19px;color:#154f52;margin:26px 0 10px}
p,ul,ol{margin:.75em 0}p,li,th,td{overflow-wrap:anywhere;line-break:strict}
ul,ol{padding-left:1.55em}
li{margin:.55em 0;padding-left:.3em}
li::marker{font-weight:bold;color:var(--accent)}
strong{color:#104f50}
code{font: .91em/1.6 Consolas,"Microsoft YaHei",monospace;background:#edf3f2;color:#254a50;border-radius:3px;padding:1px 4px;overflow-wrap:anywhere}
pre{line-height:1.5;background:#16373f;border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;padding:16px 18px;break-inside:avoid}
pre code{padding:0;background:none;color:#f0f8fd}
table{width:100%;border-collapse:separate;border-spacing:0;margin:18px 0 21px;font-size:15px;line-height:1.69;border:1px solid var(--line);border-radius:8px;overflow:hidden}
th,td{padding:10px 13px;vertical-align:top;text-align:left}
th{background:#e1eeea;color:#174d4c;font-size:14px}
td{border-top:1px solid var(--line)}
tr:nth-child(even) td{background:#f8faf9}
td:first-child{font-weight:600;color:#233d42}
.c2 th:first-child{width:31%}.c3 th:first-child{width:23%}.c4 th:first-child{width:23%}
#s1 th:first-child{width:49%}
figure{margin:16px 0 22px;break-inside:avoid}
img{display:block;width:100%;height:auto;border:1px solid #d3dedd;border-radius:8px;background:white}
figcaption{margin-top:6px;color:var(--muted);font-size:13px;text-align:center}
.top{display:block;width:max-content;margin:17px 0 0 auto;font-size:13px;text-decoration:none}
footer{font-size:13px;padding:21px 6.5%;color:var(--muted);background:#fbfcfc}
@media(max-width:960px){
.wrap{display:block;max-width:840px;padding:18px}
nav{position:static;max-height:none;padding:0 4px 6px}nav .links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:16px}
nav .version,nav .hint{display:none}nav a{padding:6px 0}
}
@media(max-width:575px){
html[lang="zh-CN"] h1{font-size:clamp(19px,5.9vw,26px);text-wrap:balance}
.wrap{padding:8px 0 30px}main{border-radius:0;border-left:none;border-right:none}nav{padding:9px 17px}
nav a{font-size:13px;grid-template-columns:20px minmax(0,1fr);gap:3px;overflow-wrap:anywhere}nav .links{column-gap:9px}
body{font-size:15px;line-height:1.8}header,section{padding:25px 17px}header p{font-size:15px}h2{font-size:21px;gap:9px}h3{font-size:17px}
table{font-size:14px}#s4 table{table-layout:fixed}#s4 th:first-child{width:27%}#s4 th:nth-child(2){width:32%}td,th{padding:8px}th{font-size:13px}
#s1 table,table.c4{display:block}#s1 tbody,table.c4 tbody{display:block}
#s1 thead,table.c4 thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
#s1 tr,table.c4 tr{display:block;padding:8px 10px}
#s1 td,table.c4 td{display:block;border:0;padding:2px 0}
#s1 tr+tr,table.c4 tr+tr{border-top:1px solid var(--line)}
table.c4 td:not(:first-child)::before{content:attr(data-label) "  ";font-weight:600;color:var(--teal)}
#s1 tr:nth-child(even),table.c4 tr:nth-child(even){background:#f8faf9}
}
@page{
 size:A4;margin:16mm 15mm 17mm;
 @top-left{content:"ZOTERO    /    双语全文翻译";font:8.5pt "Microsoft YaHei",sans-serif;color:#466563}
 @top-right{content:"VERSION   VERSION_NUMBER";font:8.5pt "Segoe UI",sans-serif;color:#466563}
 @bottom-left{content:"使用指南";font:8.5pt "Microsoft YaHei",sans-serif;color:#49626a}
 @bottom-right{content:counter(page) "    /    " counter(pages);font:9pt "Segoe UI",sans-serif;color:#49626a}
}
@media print{
body{font:10pt/1.55 "Microsoft YaHei","Noto Sans CJK SC",sans-serif;background:white;color:#151d21}
.wrap{display:block;padding:0;max-width:none}
main{border:0;border-radius:0;overflow:visible}header,section,footer{padding:10pt 0;color:inherit;background:white}
header p,header strong,.kicker,pre code{color:inherit}header p{font-size:10pt;margin:.35em 0}
nav,.top,.actions{display:none}
li,tr,pre,figure{break-inside:avoid}
h1{font-size:20pt}h2{font-size:15pt;margin:0 0 9pt}h3{font-size:12pt;margin:12pt 0 6pt}
p,li{widows:2;orphans:2}p,ul,ol{margin:.55em 0}li{margin:.32em 0}
table{font-size:9pt;line-height:1.5;margin:.65em 0;overflow:visible}td,th{padding:4pt 6pt}th{font-size:9pt}
pre{background:#f1f5f4;border:1px solid var(--line);padding:6pt}
figure{margin:7pt auto}img{max-height:94mm;object-fit:contain}figcaption{font-size:8pt}
#s2,#s3,#s4,#s5,#s7,#s8,#s9{break-before:page}
#s2,#s5,#s6{font-size:9.6pt;line-height:1.5}
#s2 table,#s5 table{font-size:8.9pt;line-height:1.4}
#s2 td,#s2 th,#s5 td,#s5 th{padding:3pt 5pt}
#s2 figure{width:64%}
#s2 table{font-size:8.6pt;line-height:1.35}
#s2 td,#s2 th{padding:2.5pt 4pt}
#s2 pre{padding:3.5pt 6pt;font-size:8.6pt}
#s5 h3{margin-top:7pt}
#s5 figure,#s6 figure{width:78%;margin:4pt auto}
figcaption{display:none}
section{padding:4pt 0;border:0}#s6,#s10{margin-top:8pt;border-top:1px solid var(--line)}
#s8{font-size:10.6pt;line-height:1.67}
#s3{font-size:9.7pt;line-height:1.5}
#s3 img{max-height:80mm}#s7 img{max-height:101mm}
#s3 table{font-size:9.1pt;line-height:1.45}#s8 table{font-size:9.7pt;line-height:1.56}
#s3 td,#s3 th{padding:3.5pt 5pt}
#s1 li{margin:6pt 0}
#s2 pre{padding:4pt 6pt}
pre{line-height:1.35;margin:.45em 0}
#s4{font-size:10pt;line-height:1.48}
#s4 li{margin:.25em 0}
#s4 h3,#s2 h3{margin-top:7pt}
#s2 p,#s5 p,#s6 p{margin:.38em 0}
#s6{margin-top:5pt}
#s6 h2{margin:0 0 6pt}
#s7 figure{width:84%;margin:5pt auto}
#s7{font-size:9.8pt;line-height:1.5}
#s7 td,#s7 th{padding:3pt 5pt}
#s7 h3{margin-top:8pt}
#s1{font-size:9.6pt;line-height:1.5}#s1 li{margin:3pt 0}
#s1 td,#s1 th{padding:3pt 5pt}#s1 figure{width:86%}
#s4 figure{width:76%;margin:5pt auto}
#s8{font-size:9.7pt;line-height:1.48}
#s8 figure{width:73%;margin:6pt auto}
#s8 td,#s8 th{padding:3pt 5pt;font-size:9pt}
#s8 h3{margin-top:8pt}
#s8 p{margin:4pt 0}
:lang(en) body{font-family:"Segoe UI",Arial,sans-serif}
html[lang=en] section{line-height:1.4}
html[lang=en] #s2 img{max-height:76mm}
html[lang=en] #s3 table{line-height:1.45}
html[lang=en] #s5 figure,html[lang=en] #s6 figure{width:68%}
html[lang=en] :is(#s2,#s4,#s5,#s6,#s7,#s8,#s9,#s10) :is(td,th){font-size:8.9pt;line-height:1.36;padding:3.4pt 5pt}
html[lang=en] #s9 li,html[lang=en] #s10 li{margin:3pt 0}
#s9 :is(td,th){padding:3pt 5pt}
footer{display:none}

}
""".replace("VERSION_NUMBER", VERSION)
ICON = """<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="8" fill="#164a4f"/>
<path fill="#e4f6ed" d="M6 8h7l4 2v19l-4-2H6z"/><path fill="#87ddc7" d="M30 8h-7l-4 2v19l4-2h7z"/>
<path stroke="#164a4f" stroke-width="1.5" d="M8 13h6M8 17h6M8 21h4M22 13h6M22 17h6M22 21h4"/></svg>"""


def inline(text):
    value = escape(text)
    value = re.sub(r"`([^`]+)`", r"<code>\1</code>", value)
    return re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", value)


def figure(name, alt):
    if name not in IMAGES + EN_IMAGES:
        raise ValueError(f"Image not listed in guide: {name}")
    b = (DOC.parent / "images" / (name + ".png")).read_bytes()
    if not b.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(name)
    w, h = struct.unpack(">II", b[16:24])
    data = base64.b64encode(b).decode("ascii")
    return (f'<figure><img alt="{escape(alt)}" width="{w}" height="{h}" '
            f'src="data:image/png;base64,{data}"><figcaption>{escape(alt)}</figcaption></figure>')


def render(en=False):
    lines = (EN_DOC if en else DOC).read_text("utf-8").strip().splitlines()
    go_top = '<a class="top" href="#top">' + ("Contents ↑" if en else "回到目录 ↑") + "</a></section>"
    brand = "Bilingual PDF" if en else "双语全文翻译"
    guide = "User guide" if en else "使用指南"
    language = "en" if en else "zh-CN"
    hint = ("Offline with embedded images.<br>Ctrl + F to search, Ctrl + P to print.<br>On Mac use ⌘ instead of Ctrl." if en
            else "插图已嵌入，可离线阅读。<br>Ctrl + F 查找，Ctrl + P 打印。<br>Mac 请将 Ctrl 换成 ⌘。")
    actions = (("First translation", "Local recognition", "Troubleshooting") if en
               else ("翻译第一篇", "部署本地识别", "排查问题"))
    css = CSS.replace("双语全文翻译", brand).replace("使用指南", guide)
    title = escape(lines[0].removeprefix("# "))
    intro = inline(lines[2])
    if VERSION not in intro:
        raise ValueError("Update guide version")
    body, links, images = [], [], []
    pos = 3
    while pos < len(lines):
        line = lines[pos]
        pos += 1
        if not line.strip():
            continue
        heading = re.fullmatch(r"## (\d+)\. (.+)", line)
        picture = re.fullmatch(r"!\[(.+)\]\(images/(\w+)\.png\)", line)
        if heading:
            n, label = int(heading[1]), escape(heading[2])
            if n != len(links)+1:
                raise ValueError("Unexpected section number")
            links.append(f'<a href="#s{n}"><span>{n:02d}</span>{label}</a>')
            if n > 1:
                body.append(go_top)
            body.append(f'<section id="s{n}"><h2><span>{n:02d}</span>{label}</h2>')
        elif line.startswith("### "):
            body.append("<h3>" + inline(line[4:]) + "</h3>")
        elif picture:
            images.append(picture[2])
            body.append(figure(picture[2], picture[1]))
        elif line.startswith("```"):
            end = lines.index("```", pos)
            body.append("<pre><code>" + escape("\n".join(lines[pos:end])) + "</code></pre>")
            pos = end + 1
        elif line.startswith("|"):
            headers = [v.strip() for v in line.strip("|").split("|")]
            sep = [v.strip() for v in lines[pos].strip("|").split("|")]
            if sep != ["---"] * len(headers):
                raise ValueError(line)
            pos += 1
            body.append(f'<table class="c{len(headers)}"><thead><tr>')
            body.extend(f'<th scope="col">{inline(h)}</th>' for h in headers)
            body.append("</tr></thead><tbody>")
            while pos < len(lines) and lines[pos].startswith("|"):
                fields = [v.strip() for v in lines[pos].strip("|").split("|")]
                if len(fields) != len(headers):
                    raise ValueError(lines[pos])
                body.append("<tr>")
                body.extend(f'<td data-label="{escape(h)}">{inline(t)}</td>' for h,t in zip(headers, fields))
                body.append("</tr>")
                pos += 1
            body.append("</tbody></table>")
        elif line.startswith("- ") or re.match(r"^\d+\. ",line):
            ordered = not line.startswith("- ")
            tag = "ol" if ordered else "ul"
            pat = re.compile(r"^\d+\. (.+)" if ordered else r"^- (.+)")
            body.append(f"<{tag}>")
            pos -= 1
            while pos < len(lines) and (item := pat.fullmatch(lines[pos])):
                body.append("<li>" + inline(item[1]) + "</li>")
                pos += 1
            body.append(f"</{tag}>")
        else:
            if line.startswith(("#", "!", ">")) or re.search(r"\]\(",line):
                raise ValueError("Unsupported markup: " + line)
            body.append(f"<p>{inline(line)}</p>")
    if images != list(EN_IMAGES if en else IMAGES) or len(links) != 10:
        raise ValueError("Check chapters and figure list")
    body.append(go_top)
    return f"""<!doctype html>
<html lang="{language}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · {VERSION}</title><style>{css}</style></head>
<body id="top"><div class="wrap"><nav aria-label="{'Contents' if en else '使用指南目录'}">
<div class="brand">{ICON}{brand}</div><div class="version">{guide} · {VERSION}</div>
<div class="links">{''.join(links)}</div>
<span class="hint">{hint}</span></nav>
<main><header><div class="kicker">ZOTERO 10 + 11　 /　 PDF　 /　 {VERSION}</div>
<h1>{title}</h1><p>{intro}</p>
<div class="actions"><a href="#s1">{actions[0]}</a><a href="#s4">{actions[1]}</a><a href="#s9">{actions[2]}</a></div></header>
{''.join(body)}<footer>Zotero {brand}　·　{VERSION}　·　{'Offline guide' if en else '离线使用指南'}</footer></main></div></body></html>
""".encode("utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path, nargs="?")
    parser.add_argument("--en", action="store_true")
    args = parser.parse_args()
    out = args.path or ROOT / "output" / ("User-Guide.html" if args.en else "使用指南.html")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(render(args.en))
    print(out)
