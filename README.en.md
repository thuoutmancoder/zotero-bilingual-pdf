# Bilingual PDF for Zotero

**[Download the 4.0.6 XPI](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v4.0.6/zotero-bilingual-pdf-4.0.6.xpi)** · [Apple silicon Mac bundle](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v4.0.6/zotero-bilingual-pdf-macos-arm64-trial-4.0.6.tar.gz) · [Recognition kits](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/tag/v3.0.0) · [Release notes and checksums](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/tag/v4.0.6)

[简体中文](README.md) · [Illustrated guide](docs/User-Guide.md) · [Apple silicon Mac guide](tools/Mac试用.md) · [Help and feedback](SUPPORT.md) · [Our story](#the-twenty-fifth-paper)

Translate a research paper in Zotero 10 or 11. Read the source and translation together or save the translation as a separate attachment. Your original PDF stays in the library. Install the XPI and choose a translation provider. The extension handles PDF processing inside Zotero, without a separate PDF conversion server.

> **[The Twenty-Fifth Paper](#the-twenty-fifth-paper)**
>
> Why did GPT-6.3 Astra and I keep coming back to page eight of a 74-page paper?

![English sample on the left, Chinese translation on the right and the original figure on both sides](preview/bilingual.png)

*Exported by 3.0.0 from a synthetic document with a prepared translation. [Download the sample PDF](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v3.0.0/demo-bilingual.pdf) to see the side-by-side layout.*

## First translation

1. Go to **Tools → Plugins** and select **Install Plugin From File** in the gear menu. Choose `zotero-bilingual-pdf-4.0.6.xpi`.
2. In **Settings → Bilingual PDF**, **DeepSeek** is pre-filled with the official endpoint and latest `deepseek-flash` model—just paste your API key and select **Save and use**. You can switch to **OpenAI compatible** or any other provider anytime.
3. Skip the optional recognition kit for a clean text PDF. Choose your output, then right-click the original PDF or its library item and select **Translate PDF**.

**Why DeepSeek Flash?**　`deepseek-flash` offers a 1M context window at **\$0.15–\$0.30 per 1M input tokens** (**\$0.003–\$0.006** on cache hits) and **\$0.60–\$1.20 output**, with 50% off-peak discounts—translating an entire English research paper typically costs under a cent.

**Free distribution**　This plugin and its local recognition kits are free (official repository `github.com/thuoutmancoder/zotero-bilingual-pdf`) and never sold through third-party stores.

**Upgrading from 2.8 / 3.0**　Install the update with the same extension ID. Keep your existing ONNX CPU 2.8.0 kit. Changing the interface language preserves provider language settings. Existing paired attachments can still be compared or exported.

## Which layout should I choose?

| Goal | Format |
| --- | --- |
| Drag the divider in Zotero | Paired pages, with auto-open and comparison enabled |
| Share a wide sheet with a fixed split | Side by side |
| Read a two-column paper on a narrow screen | Single column, Paired columns or Columns side by side |
| Save translated pages as well | Select Translation in addition to the comparison format |
| Convert a paired attachment offline | Right-click and choose Export selected formats without translating |

## What changed in 4.0.6?

- **Built-in DeepSeek (`deepseek-flash`) provider**: Separates DeepSeek from the generic OpenAI-compatible option with its official endpoint (`https://api.deepseek.com/chat/completions`) and `deepseek-flash` pre-filled—paste your API key and click **Save and use**. The original **OpenAI compatible** provider remains intact.
- **Unified folder-only kit picker**: Removes the confusing script picker button. **Choose folder and test** now accepts the extracted folder, an outer wrapper directory, or the `structure` subfolder directly.
- **Streamlined Apple silicon Mac guide**: Condenses macOS setup into 3 clear steps (install & paste API key → drag folder into `xattr -dr com.apple.quarantine ` → choose the folder and test) with clearer Gatekeeper error hints.

## What changed in 4.0.5?

When 3.0 launched, the test folder held 24 papers. By 4.0.5, we tested and refined across **147 English papers (1,401 pages, 742 equation bands)** spanning materials, thermodynamics, XPS, and machine learning—fixing the subtle glitches that interrupt a researcher’s train of thought: keeping `Fe2p` and `Fig. 4 b` upright, preserving original bold weights and multi-piece delimiters in printed equations, and reconnecting short column tails, unclosed instrument parentheses, and wide-table footnotes.

- **Source-faithful printed equations & scientific notation**: Preserves bold/italic weights and 3-piece extensible delimiters; keeps XPS orbitals (`Fe2p`, `Cr2p`, `Cu 2p₃/₂`), ion charges (`H⁺`, `Fe²⁺`), diameter `φ`, carbonyl double bonds `C=O`, and sub-panel labels (`Fig. 4 b`, `Fig. 5 a, b`) upright; recovers truncated Springer / MathTime math glyphs (`Δ`, `β`, `ε`).
- **Cross-column, cross-page & document-zone continuity**: Fixes 1–3 word column tails, unclosed cross-page parentheses, superscript citation tails around floats (`[22].`) with relocated links, and inline bold instrument parentheses; extracts individual footnotes under wide and rotated tables, restores bullet hanging indents, translates trailing `Disclaimer` notices, and protects `Further reading` and page-1 numbered affiliations.
- **Optional vision-assisted analysis & page-batch context translation**: Adds opt-in vision-model page detection for OpenAI-compatible and Ollama endpoints (with automatic local fallback), alongside page-batch context translation, a reasoning-mode toggle, and custom glossaries.
- **Offline format conversion & Apple silicon all-in-one bundle**: Converts between side-by-side and paired-pages PDFs offline; ships `zotero-bilingual-pdf-macos-arm64-trial-4.0.6.tar.gz` bundling the universal XPI, native ARM64 ONNX CPU 2.8.0 runtime, and self-check scripts for macOS 14+.

## What changed in 3.0.1?

- A throttled batch waits before retrying. Papers using the same provider share the wait. If Zotero offers to reuse translated segments after a temporary failure, leave it open and retry the same attachment within an hour.
- Author names, contact details and publisher notices stay in their original type. Author biographies after references can be translated as prose.
- The reader now distinguishes more legacy encodings for °C, ε∞, μ′, μ″, reaction arrows and equation labels. It also handles more column breaks, subscripts and reference ranges such as [19–23].

## What changed in 3.0.0?

- Chinese and English menus, preferences, progress and output labels follow Zotero.
- Quick setup guides provider selection, optional recognition and output. The kit picker shows the platform-specific filename and verifies both text and an equation before saving a new folder.
- Session counters track requests, automatic retries, review, equation processing and connection tests. They separate loopback traffic from other hosts. Byte counts are estimates.
- Existing features include seven provider types, three recognition modes, six layouts, scientific typography, Simplified Chinese review and continuity across columns and pages. Translate up to ten documents concurrently, starting with one by default.

## Local recognition

Built-in English OCR is included. For difficult layouts and equations, extract one trusted CPU kit and select **Choose folder and test** in PDF recognition, choosing the extracted folder directly. The worker runs on demand. The kit includes Python and ONNX models. No GPU or NPU configuration is needed.

| Platform | Kit | Validation scope |
| --- | --- | --- |
| Windows 10/11 x64, Intel or AMD | [`windows-x64`](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v3.0.0/zotero-bilingual-pdf-onnx-windows-x64-2.8.0.zip) | Requires x86-64-v2. Desktop tests on Intel x64. AMD hardware testing is pending. |
| Windows 11 ARM64 | [`windows-arm64`](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v3.0.0/zotero-bilingual-pdf-onnx-windows-arm64-2.8.0.zip) | Archive and platform checks. Hardware test pending. |
| Apple silicon (ARM64), macOS 14+ | [`macos-arm64`](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v3.0.0/zotero-bilingual-pdf-onnx-macos-arm64-2.8.0.tar.gz) | Package architecture and dependencies checked. Testing on an Apple silicon Mac is still pending. |
| Intel Mac, macOS 13.4+ | [`macos-x64`](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v3.0.0/zotero-bilingual-pdf-onnx-macos-x64-2.8.0.tar.gz) | Archive and platform checks. Hardware test pending. |

The Mac kits are unsigned and have not been notarized. If a browser-downloaded kit is blocked by Gatekeeper, run `xattr -dr com.apple.quarantine ` in Terminal, drag the extracted folder in, and press Enter. See the [Apple silicon Mac guide (Chinese)](tools/Mac试用.md), the [setup guide](docs/User-Guide.md), or the [offline PDF guide](https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v4.0.6/User-Guide.en.pdf), and verify the origin of any local kit before running its code.

## Data and maintenance

Translation uses your own service. Remote providers receive the text to translate. Model review may include the source and first translation. Optional upload of an entire equation page is off by default. For private work, use a trusted local model, local review, and check your sync settings. A provider such as Ollama must be running if you select it. Check important numerical values, signs and equations against the paper.

Updates are manual. Keep the last working installer and run `python -B tools/verify_release.py` from a trusted source tree for offline checks. See [build and acceptance](docs/发布与验收.md) and [maintenance](docs/维护流程.md) for details in Chinese.

The original project code is provided with all rights reserved. No open-source license has been selected. See [project rights](RIGHTS.md) and [third-party notices](THIRD_PARTY.md).

This is an independent project, unaffiliated with and not endorsed or sponsored by OpenAI. Codex and GPT-6.3 Astra assisted with development. You choose your translation provider. No ChatGPT subscription is required.

---

## The Twenty-Fifth Paper

> The saturation magnetization of pure CoFe₂O₄ is usually below

Below what?

**80 emu/g.**

The answer was right there on page three. A stray line break in the translation had stranded the number on its own.

By the time I reached the word “below,” I was already thinking about the last batch of samples I’d made. Now I had to go back to the English original. Did that number belong to this sentence? Had the translation dropped a few words in between?

By the time I’d worked it out, where had I been going with that thought about my experiment?

After more than a month of working on this Zotero plugin, I know exactly what I wanted back. The rest of that thought.

### It started with Shift + P

On November 22, I asked Codex for what I thought was a small favor. Could we change what happened when I pressed **Shift + P** in Zotero’s Style plugin? I liked the way Translate for Zotero handled individual passages. Could we use it for the whole paper and save a bilingual PDF as an attachment?

With my setup at the time, what I got from full-text translation was mostly text. I study materials. As I read an author’s explanation, I often trace the hysteresis loop in the figure with my eyes. When the text says “as shown in Fig. 5,” I want Fig. 5 right there.

There’s a screenshot in one of our earliest exchanges. A fifteen-page paper. A timer in the corner reading “1 second.” Below it, in red, a message saying the file exceeded the lightweight API’s 10 MB limit. For larger files, I was looking at paying for extra capacity.

Several revisions later, I could read the translation, but I still couldn’t get the layout right. I even set Zotero to open PDFs in WPS and used its translation feature to show Codex what I had in mind. Then I hurried to explain that WPS was just for the demonstration. I still wanted to read the paper in Zotero.

### A few papers and nearly 20 GB

Then I found [zotero-pdf2zh](https://github.com/guaguastandup/zotero-pdf2zh) on GitHub. The results looked good. Seeing the original and the translation neatly lined up side by side, I thought, *That’s it. That’s what I want.*

It took me a while to get the local server running. In the papers I tried, a sentence that began at the foot of the left column and continued at the top of the right sometimes came back as two unrelated fragments. The same thing could happen at a page break.

After setting everything up and translating a few papers, I checked my data usage for that stretch of time. It was nearly **20 GB**. I’d gone over my monthly allowance and ended up paying extra.

I’d set out to save a little time reading papers. Somehow I’d ended up with a bigger bill.

So I decided to give my plugin another try. I still had a very particular routine in mind. Install the plugin, pick a translation provider and read the paper in front of me from start to finish in Zotero.

### “Done.” “Keep going.”

Looking back through a month of conversations, I keep seeing two replies of mine.

**“Done.”** At one point I got impatient watching Codex operate my computer. I proposed a division of labor. Tell me what to click and I’ll do the clicking. Install the plugin, open the paper, translate it again. Then I’d type that one word.

**“Keep going.”** We’d fix a missing passage, open a paper from a different journal and find that the primes in ε′ and ε″ had turned into zeros. Papers that worked individually stalled at number seven in a batch of 24. One alloy composition came back with so many literal `<sub>` tags that I had to mentally strip them out before I could read it.

I spent several versions working with Antigravity, too. For the kind of work that kept taking me back to the same stack of papers, I found my rhythm with **GPT-6.3 Astra in OpenAI Codex**. I upgraded from ChatGPT Plus to Pro 100 and turned on [Persistent mode](https://developers.openai.com/api/docs/guides/persistent-reasoning).

To explain why I liked working this way, I need to tell you about two square roots on page eight.

### Page eight, equation (15)

The first paper in my test folder ran to 74 pages. My bug report for one of its equations was a single line.

> Equation (15) wasn’t recognized.

On page eight you could follow the bars over the two square roots and see at a glance which terms belonged under each one. Inside the PDF, those two bars were drawn in **19 separate pieces**. Extract the text in the order it was stored and the square root signs came *after* the terms they were supposed to cover.

Codex helped the plugin follow each bar the way a reader would. The code locates and measures the pieces, joins the ones that line up, then checks which letters and parentheses fall under the bar.

I thought I could finally say goodbye to that equation.

Then I came across this line in my notes from the very next review.

> Equation (15) still has problems with the square root and the italics.

That message covered papers one through nine. For the first paper alone, my notes went from the square roots on page eight all the way to a missing line break after “CST/DFT simulation” on page 62. At the end of that very long message, I’d written this.

> I’ll be back tomorrow to check your work. You’ve got this!

I was cheering on an AI. Reading those words now, I think half of that encouragement was meant for me. Codex still had work to do, and when I sat down at my computer the next day, I’d be turning back to page eight.

### The one that wasn’t in the folder

There were **24 papers in that folder, 347 pages in all**. After receiving a carefully corrected set of PDFs, I had one more question.

> Could we build the methods we used for these corrections into the plugin? I want the next paper I translate on my own to come out as well as these did.

By then I knew where to look in those 24 papers. I knew which equation to check, which column had lost half a sentence and which caption spilled onto the next line. How was I going to know where to look in a paper I hadn’t downloaded yet?

This is what I’m most grateful to GPT-6.3 Astra for. In Persistent mode, I could hand over a backlog of chemical formulas broken across lines, sentences split across columns and pages, and smooth, convincing translations that turned out to be missing half a sentence when I checked the original.

Codex could trace one example back to its cause, try a change, export the PDF again, check it and try another approach. Once we had a way to handle a whole class of problems, we could run the earlier papers again to see if the fixes we’d worked so hard for still held.

As the plugin took shape, I started thinking about other people’s computers. What about an AMD processor? An older Intel laptop without an NPU? Windows on ARM? And what about both generations of Macs?

We settled on CPU-based local recognition and prepared kits for x64 and ARM64 on both Windows and macOS. If your PDF already has a usable text layer, you can start with the plugin and a translation provider. You can skip the recognition kit and the whole business of setting up a separate PDF conversion server.

For 3.0.0, we exported those 347 pages again using the same translations and compared the layouts page by page. The build also passed 484 automated tests.

Another journal will probably surprise us. If it does, please tell me. A note as short as “Page three. The line breaks after ‘below’” will do. I’ll understand why it matters.

What I hope, though, is that one day you’ll open a paper and read straight through this sentence.

> The saturation magnetization of pure CoFe₂O₄ is usually below 80 emu/g.

And you’ll be thinking about your own experiment.

**You may never read any of the 24 papers in my folder.**

**The twenty-fifth is the one you just added to Zotero. Yours is the one I wanted to get right.**

[Back to setup](#first-translation) · [阅读中文故事](README.md#我最想译好的是第-25-篇论文)
