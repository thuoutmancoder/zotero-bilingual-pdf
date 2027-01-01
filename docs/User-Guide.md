# Bilingual PDF for Zotero

Version **4.0.6 for Zotero 10 and 11**. Translate an English research paper, keep its original PDF and save a searchable translation or a comparison copy. Start with the extension and a translation provider. An existing ONNX CPU 2.8.0 kit can stay in place.

## 1. Translate your first paper

![Quick setup starts with the provider and target language](images/en_setup.png)

1. In Zotero, open **Tools → Plugins**. From the gear menu choose **Install Plugin From File** and select `zotero-bilingual-pdf-4.0.6.xpi`. Leave the XPI compressed. Enable one copy per profile.
2. Open **Settings → Bilingual PDF**. Quick setup opens on first use. The interface follows Zotero. Source and target are separate settings. They start at `auto` and `zh-CN`. Change the target if you want another language.
3. Choose the provider and enter its settings. **Test connection** sends a sample sentence and may use quota. **Save and use** advances to step two. See chapter 2 for provider details.
4. For ordinary text PDFs, skip the optional recognition kit. Select **Next**, choose **Keep current settings** or a single format and finish. Use **Output files** below for multiple formats.
5. Right-click a downloaded source PDF or its parent item and choose **Translate PDF**. Open the new attachment. Start with a short paper and check the abstract, a column break and an equation.

**Upgrading**　Quick setup stays closed if a provider is already selected. Choosing Keep preserves multiple outputs and auto-open preferences. A new preset saves and opens only the chosen format.

### Which files do I need?

| File | Use |
| --- | --- |
| `zotero-bilingual-pdf-4.0.6.xpi` | Extension, built-in English OCR, eight provider options and PDF export |
| Archive with `onnx` in its name | Optional CPU recognition kit for your platform |
| `zotero-bilingual-pdf-4.0.6-source.zip` | Developer sources and tests |
| `User-Guide.html` and `User-Guide.pdf` | Offline guide and bookmarked print copy |
| `demo-bilingual.pdf` | Synthetic example with a fixed comparison layout |
| `SHA256SUMS.txt` | Compare against a trusted release checksum before installation |

Install updates manually with the same extension ID. A different ID keeps separate settings. Wait for running jobs to finish before upgrading.

## 2. Connect a translation provider

![Provider settings in Zotero with no saved credentials](images/en_service.png)

The extension calls the selected provider directly. Use an HTTPS endpoint for remote services. A loopback service can use `http://127.0.0.1` or `http://localhost`. Provider access, pricing and limits depend on your account.

| Provider | What to enter |
| --- | --- |
| DeepSeek | Pre-filled with the official endpoint and `deepseek-flash` (ultra-low cost: \$0.15–\$0.30/1M input tokens, \$0.003–\$0.006 on cache hits; typically under a cent per paper). Just paste your API key and select Save and use. |
| OpenAI compatible | Provider URL, model name and key if required. A base URL, `/v1` or a full `/chat/completions` endpoint works. |
| Ollama | A running Ollama endpoint, typically `http://127.0.0.1:11434/api/chat`, and an installed model name. |
| Custom DeepL / DeepLX | Full address accepting `text`, `source_lang` and `target_lang`. Use only an endpoint you trust. |
| DeepL API | A key and the endpoint for your Free or Pro account. |
| Google Translate compatible | An unofficial query endpoint. Text travels in the URL. Availability may change. |
| Google Cloud Translation v2 | The v2 translation endpoint and a suitable API key. |
| Microsoft Translator | Translation endpoint, key and region when required. |

One profile is stored per provider type. Viewing another profile keeps the current primary service. Use **Save and use** to switch. A blank key field reuses the saved key on the same host unless you select Clear key. Check the destination before replacing a key.

### Terminology and context

For DeepSeek, compatible chat models and Ollama, batch related text to share context. Incomplete responses may be retried individually. For a glossary, put one source and target pair on each line.

```text
permeability=磁导率
coercivity=矫顽力
reflection loss=反射损耗
```

## 3. Choose how to read the PDF

![Recognition modes and CPU kit controls](images/en_recognition.png)

**Full-text translation of image-only PDFs is not yet supported.** If the whole article consists of scanned images, the extension shows a message and skips it. It sends no translation request and creates no attachment. Hidden OCR text does not count as visible print. The extension also recognises some publisher cover sheets and download stamps. Batch translation continues and lists the skipped items by their selection numbers.

The modes below apply to PDFs with visible article text. They can include scanned pages.

| Mode | Best for | What happens |
| --- | --- | --- |
| Fast | Clean text layers | Uses the original text and coordinates. Image-only areas stay as images. |
| Smart | Most papers | Starts with native text. Rechecks suspect glyphs, equations and scans. |
| Thorough | Mixed text and scan pages, missing passages | Analyzes every page. More work can help recover paragraphs, but a clearer source still matters. |

Start at **300 dpi**. Use 200 dpi to reduce memory or try 450 dpi on small type. The OCR cache lives in this session and can be cleared in Settings. Built-in OCR reads English and needs no separate installation.

### A quick check before a long job

1. Select a short sentence containing a negative sign, numbers or a chemical expression in the source.
2. Paste it into a text editor. If nothing is selectable or whole words are missing, try Thorough and the local kit.
3. If only superscript positions are lost, check the rendered PDF. Plain text copying may flatten formatting even when the page looks correct.

## 4. Set up local recognition

The optional kit handles page layout, text and equations on the CPU. It includes its own Python runtime and models. The extension starts the worker as needed. You do not have to start a separate translation server for this feature.

| Platform | Archive identifier | Target system |
| --- | --- | --- |
| Windows, Intel or AMD | `onnx-windows-x64` | 64-bit Windows 10 or 11 |
| Windows on ARM | `onnx-windows-arm64` | Windows 11 ARM64 |
| Apple silicon Mac | `onnx-macos-arm64` | macOS 14 or later |
| Intel Mac | `onnx-macos-x64` | macOS 13.4 or later |

For example, an Intel or AMD Windows PC shows `zotero-bilingual-pdf-onnx-windows-x64-2.8.0.zip`. One kit serves both integrated and discrete graphics configurations. Archive and extension versions can differ.

![Quick setup shows the matching archive name for the current computer](images/en_kit.png)

### Extract, test and enable

1. Match the suggested filename to the trusted release. Verify the checksum. Extract the entire archive to a stable local folder. Keep the Python runtime, models and `structure` folder together. On macOS use Archive Utility to preserve executable permissions.
2. In Quick setup step two, or in **PDF recognition** under Smart or Thorough, select **Choose folder and test** and pick the extracted folder directly. This runs the bundled Python and script. Choose a trusted kit only.
3. Wait for **ONNX CPU 2.8.0 passed** and counts for text lines and equations. The extension saves the path and enables the kit only when both checks pass. Cancelling or a failed test keeps the previous path. Quick setup switches Fast to Smart after a successful test.
4. To recheck an existing installation, select **Test local kit**. After moving the kit, choose the folder again.

### If the test fails

Run `SelfCheck.cmd` on Windows or `SelfCheck.command` on macOS from the extracted kit. Check for `PASS` and read the report in `Results`. It uses a synthetic page and no translation quota. Older x64 processors may lack required CPU features. The Mac kits are unsigned and have not been notarized. If Gatekeeper blocks `python3.12`, run `xattr -dr com.apple.quarantine ` in Terminal, drag the extracted folder in, and press Enter.

## 5. Equations and review

![Local equation recognition with optional page upload off](images/en_equations.png)

Keep LaTeX recognition on to try local extraction. If a display equation cannot be reconstructed reliably, the output may retain the printed artwork. Check signs, powers, radical bars, charges and equation numbers against the original.

**How source pages are saved** The extension reads the original attachment directly. Paired pages insert translations between the existing pages. A side-by-side PDF embeds each original page's drawing instructions and resources in a wider page. The extension moves links and annotations with the panel and updates internal destinations. Original text, fonts, images and equations remain in the source panel. A scan stays a scan. Highlights and notes stored separately in Zotero are merged into the copy. The source attachment stays unchanged.

The translation keeps figures, table cells, bylines and references where possible. It translates prose, author biographies, figure captions and table titles. Single-column output rearranges the page and may need review.

**Optional page upload is off by default.** If enabled and the primary OpenAI-compatible provider supports file parsing, an entire PDF page may be sent when local equation recognition fails. This can incur additional charges.

### Review for Simplified Chinese

![Review mode and recent history](images/en_proof.png)

| Mode | When to use | Extra requests |
| --- | --- | --- |
| Local checks | Numbers, units, charges, abbreviations, references and omissions | None |
| Retry missing text | A passage may have been cut short | Selected fragments go back to the primary provider |
| Chat model or Ollama | Titles, abstracts, captions, biographies and flagged passages | Source and draft go to the saved review model |
| Off | Examine the first translation | No separate review pass |

For a separate editor, save the main service, select a different model provider and choose **Save for editing only**. The default extra request limit is 30 per paper, adjustable from 1 to 500. **Review history** holds excerpts for this session. Clear it separately from usage counters.

### Check the printed pages

Version 4.0.6 checks the printed pages locally. Checking and reflowing a page use no additional translation requests. Optional repair and model review follow the settings above.

**Short lines near equations.** If a sentence stops at an equation, a table or a column break, locate the page in the review log and compare it with the original. The extension uses the surrounding sentences to reconnect short endings, mixture ratios and citations. With local recognition enabled, it also checks paragraph regions for skipped lines. Where the evidence is inconclusive, the extension leaves the source glyphs in place and flags the gap for review.

**Subscripts and superscripts.** A translation service may turn the subscript ₙ in `(SiO₂)ₙ` into a regular n. The extension protects supported chemical structures as a unit before translation and restores the original notation when typesetting the result. Zoom in to check repeat counts, ionic charges and raised citations after punctuation.

**Citation numbers** If an individual translation changes or drops a citation such as `[31,32]`, the extension protects the labels and retries that passage once through the same provider. Usage records this as an automatic retry and the provider may charge for it. The extension checks the references, protected formulas and quantities before using the new answer. Check the source if a warning remains. Links for consecutive figure and table numbers follow the individual labels present in the source.

**Check the title, abstract and tables.** The extension separates the title from names and affiliations and fits continuous text within its column. Compare table captions with the first row of headers. Captions are translated separately. Data and column headings keep their original appearance. The extension accounts for rotation when locating cells in sideways tables.

**Check quantities and formulas.** Some fonts draw variables, scripts and radical signs as separate fragments. The extension checks their printed positions before protecting the complete expression, including ranges such as `1∼2 GHz`. On scanned pages without native glyphs, valid LaTeX can still contain a misread symbol. Use the review log to compare unconfirmed equations with the original. A retained image may have no copyable equation text.

**Review flagged formulas.** The extension protects short expressions such as `PV=nRT` as a unit. With local recognition enabled, the layout model can flag possible equation regions. If readings disagree, the extension compares variables, signs and index positions. When the review log reports an unmatched opening delimiter, zoom in on the original. The extension preserves the printed delimiter without guessing where to add a closing one.

**Distinguish citations from powers.** Some PDFs store the numbers and dash of a superscript citation separately. When translating into Chinese, the extension checks the range against the source and tries to keep both ends on the same line. It keeps a separator next to quantities or units when a citation could look like a power. Translate the original again to see the change. Existing attachments stay as they are.

**Retrying an interrupted export.** If the PDF reader stops while drawing a page, the extension reopens the page and collects its selectable text again. If a font still prevents rendering, it tries to keep the original glyphs and use the available text layer for selection. Cancelling stops further attempts. Redrawing a page is local and makes no additional translation requests.

If the local print window fails to load the current page or opens a different one, the extension recreates the window and retries up to twice. After three failed attempts it stops the export and reports the page number. Reloading uses the existing translation and costs no extra provider requests.

Check both the printed equation and the LaTeX you copy. A raised fraction should remain an exponent even after a tall closing delimiter. The extension uses the positions of delimiters, the embedded font, visible strokes and surrounding text to distinguish some ambiguous symbols. When a final bracketed number matches a link to the corresponding bibliography entry, the reference remains clickable in the PDF and stays out of the copied equation. Uncertain symbols are left in place.

**Early breaks within paragraphs**. A journal may use large type for its body text. Version 4.0.6 checks the surrounding type size, alignment, indentation and heading markers before balancing a title. Ordinary prose flows across the column. A single line break added by a provider inside a Chinese clause can be rejoined. In narrow columns, a Chinese paragraph may end with a break between short phrases so that a long group of characters does not move to the last line all at once. The extension also tests word boundaries in body text. For a long expression, it can try a break before a top-level operator while keeping indices and grouped terms together. Lists, explicit paragraph boundaries and captions retain their structure. Some space at the end of a line is normal when the next formula, unit or citation needs to stay intact.

**Bonds and nearby equations**. A double bond may copy as `]` in a legacy font. The extension checks the font, width, baseline and neighboring elements before interpreting it as a bond. For example, printed `C=O` should be searchable as `C=O` in the translation. It reassigns symbols between overlapping displays only when their clipping frames and complete parses agree. Check ambiguous marks against the original.

1. **Source regions**. The extension checks for prose omitted at a line break, conclusions mistaken for references and short units or material names separated from their sentence. It compares the size, spacing and alignment of title lines to distinguish them from author names. If it detects an untranslated line between two parts of a title, the review log identifies the page.
2. **Formula boundaries and passage continuity**. A font change can conceal a word break. The extension separates words from adjacent symbols before translation. In `tan δₑ and tan δₘ`, it protects the two expressions separately so the provider can translate “and.” After assigning a passage to columns or pages, it rejoins the text and scripts and compares them with the complete translation. Moving a whole sentence into the next column is valid.
3. **Print verification**. The reader reopens each new page of translated text to check words, number order, decimal points and selected symbols. It checks the size and position of simple superscripts and subscripts where it can identify the adjacent baseline. It also checks for substantial overlaps between horizontal words in the new layout, even when all the text is present. The overlap check excludes rotated axes, original headers and formula graphics. Suspect boxes get one local layout adjustment. The second print is accepted only if the whole page passes.
4. **Link placement**. When a sentence moves across columns or pages, its citations and figure links should move with it. The extension checks the clickable area against the newly printed text and distinguishes equation (5) from citation [5]. A linked title can wrap to a different length when one URL covers all its original glyphs. A year inside a DOI is treated as part of the identifier. The check does not open external websites.
5. **Background strokes**. A PDF can draw a fraction bar, an underscore in an index or a crystallographic overline separately from its text. The extension checks the source glyphs and positions before removing a stroke from a reflowed line. It then examines the background pixels of selected lines. If a short stroke remains ambiguous, the review history shows where to compare the two pages. Check nearby table borders as well.

**If review history flags a symbol**, compare it with the printed source. A legacy PDF may copy a printed δ as `d`. The bar in the space group `Pm3̅m` can be a separate mark. The extension consults the font encoding, glyph position or a small image of the character. It also compares selected Greek letters, primes and operators across each complete passage before splitting it into columns. A warning identifies the suspect symbol or character code and its source location. Matching counts alone cannot establish scientific meaning.

**Source value check** compares some repeated measurements of an extremum. When the magnitudes match, the signs differ and the paper gives a common test condition, the review history can show both readings and page numbers. Check the sample, frequency and thickness before citing either value. This notice alone never changes a sign.

**Copying chart labels.** The translated page keeps the printed figure. You can select some axis titles and legends when the original font codes and positions support them. A degree mark may be a separate drawing. In that case, only the axis name may be selectable. Check the printed unit, especially °C, μm and negative powers.

Some references look correct but copy as garbled text. For supported legacy fonts, the extension can repair the search and copy mapping on the translated page while keeping the printed glyphs intact. If search results differ between the two pages, zoom in to compare the originals. This check cannot recover text from an image alone.

When copying a DOI from a footer, try searching for its last few digits on the translated page. Where a separate text layer is needed, the extension measures the replacement font and fits the selection to the original line. This helps keep the final characters from being clipped. A symbol drawn as artwork, such as a correspondence star, may still be visible only.

In Chinese output, a raised reference immediately after a value can look like an exponent. For example, reference 5 after “below 10” can make the limit look like 10⁵. When the source places the citation after a full stop and the number has a unique match, the extension restores the separator. Numerical lists may use bracketed superscripts where a conjunction has replaced a comma. If the same digits also appear as an exponent, this automatic correction is skipped.

With Chinese proofreading enabled, the extension also checks for reversed variable and value order. It moves the variable back before the value only when the source confirms the variable, sign, number and unit together. In axis labels, it can rejoin a split unit such as “em u/g” when the source consistently prints that parenthesized unit as “emu/g”.

With Simplified Chinese review enabled, open **Settings → Bilingual PDF → Review history**, refresh the list and select the paper. Expand flagged items first. Page numbers count from the first page of the source PDF. Locations are in points from its top left corner. For example, source page 6 normally has its translation on page 12 of a paired file or on the right of side-by-side page 6. Use the excerpt to locate the passage in a split layout.

Only pages with newly printed text count toward print verification. An unchanged page of references or copyright information may be omitted from this count. Check meaning, complex equations, image text and ambiguous source values against the original. An unavailable readback leaves the page unverified.

## 6. Pick fonts

![Chinese and Latin fonts with an inline scientific preview](images/en_fonts.png)

On Windows the defaults are SimSun and Times New Roman. On macOS they are Songti SC and Times New Roman. When a requested face or weight is unavailable, the system may substitute a font for headings and figure numbers. Only new translations change. Existing attachments keep their fonts.

## 7. Read and export six layouts

![Output choices, auto-open and comparison controls](images/en_files.png)

**For a draggable divider**, use Paired pages, enable automatic opening and turn on comparison in the Zotero reader. Drag the center line to change the ratio. Use **Exit split view** to return to one pane.

**For a portable comparison**, choose Side by side. It puts both pages on one wide sheet with a fixed split.

| Format | Result |
| --- | --- |
| Translation | Translated pages with figures and references |
| Paired pages | Original and translated pages alternate. Default for the Zotero reader. |
| Side by side | A fixed wide page per pair |
| Single column | Translated columns stacked in reading order |
| Paired columns | Separate columns with alternating original and translated pages |
| Columns side by side | Each source column beside its translation |

Select multiple formats to reuse one translation. Each format has its own auto-open setting. Translation first also puts the translation on the left of a wide page. A page stays whole if it cannot be split safely.

**Why a footnote or equation can look clickable** Zotero infers citations and URLs from the whole document in addition to displaying embedded links. A DOI repeated in two panels can make an entire footnote jump to its translation. The extension filters these guesses in the built-in reader while retaining embedded links, publisher buttons and citations.

For ordinary paired and side-by-side files, the extension can record the source reader's inferred hit areas in a PDF information field. The field contains a format marker, dimensions, types and coordinates only. It contains no paper text, URLs or library identifiers. If the reader is still scanning, the extension checks again before saving. For up to 100 original pages, a missing or oversized scan can be deferred by saving just the page boxes and checking the originals when you open the file. Local rules still apply if the page geometry is incomplete, a page is rotated or the check fails. Other PDF readers may produce different automatic links.

**A citation opens the wrong page**. A decimal in a methods section can look like the start of a reference when Zotero analyzes two copies of the text together. For standard output with complete page information, the extension gives Zotero an in-memory view of the original pages alone. It then maps citation previews and destinations back to the bilingual document. A reference on original page 8 belongs on page 15 in an original-first paired PDF and page 8 in side-by-side output.

**Grouped citations and links back to the text**. Some publishers link to the first mention of a reference in the body. When several links and printed entries confirm this pattern, new translated pages get corrected destinations. An embedded PDF link points to one location, the first entry in a group. With the extension enabled, Zotero can display a grouped preview at the correct location on each side of supported files. Other readers still follow the publisher’s original links in the source panel. Translate from the source again to update the links embedded in translated pages.

You can read while the references load. The extra scan runs locally, without a translation or OCR request or a temporary PDF on disk. It handles one file at a time, up to 100 original pages, 48 MiB for each of the input and in-memory PDFs, and 90 seconds per scan. Closing the tab cancels the work. Larger files, unsupported layouts and single-column reflow retain their embedded PDF links. Incorrect citations in the source and unavailable websites may still need manual checks.

Close and reopen older files after updating the extension to apply the checks available for those files. Regenerate from the original attachment to recover a button that an older export already omitted.

### Convert without translating again

Expand the library item and right-click one PDF attachment. The same commands are available by right-clicking a page in the Zotero reader.

| Existing attachment | Command | New PDF |
| --- | --- | --- |
| Side by side | Save a paired-pages PDF | Alternating original and translated pages for adjustable comparison |
| Columns side by side | Save a paired-columns PDF | Alternating pages with the existing column layout |
| Paired pages | Save a side-by-side PDF | One wide page per pair |

For example, a nine-page side-by-side PDF yields 18 alternating pages. The new attachment stays with the same item. The selected file remains unchanged. **Translation first** controls the new page order. An extra translation at the end of an older file appears only once.

Conversion works offline with the selected attachment alone. You can also choose **Export selected formats without translating** on a paired file to save multiple formats. Conversion preserves the existing layout. Translate the source PDF again to change the language or fonts, or to apply the changes to paragraph wrapping, formula recognition, chemical bonds and embedded links in 4.0.6.

Use a side-by-side PDF produced by this extension. Reprinting, flattening or cropping can remove the independent panels. If the extension cannot separate them safely, try an unmodified copy. Split any annotation crossing the divider into two separate marks first.

## 8. Batch jobs and usage

![Concurrent papers, pages and requests](images/en_limits.png)

Select several items with local PDFs and choose **Translate PDF**. Try one short paper before a large batch.

| Setting | Default | Range | Meaning |
| --- | --- | --- | --- |
| Documents | 1 | 1–10 | Papers in progress |
| Pages | 10 | 1–10 | Translation pages per paper |
| Requests per page | 3 | 1–100 | Concurrent segments within a page |
| Total requests in flight | 10 | 1–100 | Shared request budget |
| Timeout | 60 s | 5–300 s | Wait per translation request |

For rate limits, try one paper and 2–4 total requests. The local worker count stays separate. Mac and Windows ARM64 use one worker. Windows x64 uses at most two and normally one below 12 GB of memory.

### Read the counters

![Session usage with a sample connection test](images/en_usage.png)

Open **Settings → Bilingual PDF → Usage**. One batch may cover many segments. Automatic retries, review, equation requests and connection tests have separate rows. Uploading, parsing and deleting a page each count as a request. A completed job shows its total and estimated bytes sent and received.

Loopback includes localhost and local loopback IPs. Other hosts include LAN addresses. Estimates cover request bodies, GET queries and responses. They exclude protocol overhead. Use your provider’s dashboard for billing and tokens.

The panel shows active jobs and the last 12 finished jobs by number. Resetting counters leaves work running and counts only new requests. Restarting Zotero or disabling the add-on clears the session.

## 9. Troubleshoot a problem

| Symptom | What to check first |
| --- | --- |
| Missing translation menu | Enable the plugin, then select a source PDF or its parent. Generated copies have different actions. |
| No provider selected | Check the language, URL and model. Choose Save and use after testing. |
| Test failed | Confirm the exact endpoint, key, model and quota. HTTP is allowed only on loopback. |
| A long paper stalls | Review failure and retry counts. Transient failures get up to five retries. Lower concurrency and check the timeout. |
| Missing text | Try Smart or Thorough and test local OCR. Compare a source sentence with a pasted copy. |
| Kit not found | Check platform and extraction. Select the folder containing structure or the structure directory itself. |
| Divider cannot move | Use Paired pages in the built-in Zotero reader. A single wide page has a fixed split. |
| No new attachment | Check the local source, disk space and library write permissions. |
| Some bold text differs | Check installed fonts and the preview. A missing weight may use a fallback. |
| Reporting a defect | Give versions, OS, architecture, mode, output format and page number. Use a small synthetic example or a redacted crop. |

**Rate limits**　Papers on the same provider wait together. A batch can be retried up to five times. If the service asks for more than five minutes, wait for that interval before restarting.

**Resume after a temporary failure**　If the message offers to reuse segments, keep Zotero open and retry the same source attachment within an hour. Keep the same provider and language settings. Recognition may run again. Only exact matches still in memory can be reused. Restarting Zotero or changing providers clears the cache.

## 10. Privacy and updates

- **Recognition** runs locally with the bundled OCR or the optional CPU kit. This does not make a remote translation provider local.
- **Translation** sends text to the selected provider. A model can receive the title, glossary and context. Model review can include original and draft text. Page upload is separately controlled and off by default.
- **Local-only work** requires a trusted local translation model and endpoint. Use local checks, keep page uploads off and check Zotero’s own sync and storage settings.
- **Settings** use Zotero’s login manager for endpoints and credentials. Do not post keys, complete URLs, logins, private PDFs or profile directories in public reports.
- **Usage** keeps counters only. Review history can contain text excerpts and has its own Clear button.
- **Manual updates** should use the same plugin ID. Keep the previous installer. Finish running jobs, install the update and test one paper. If necessary, reinstall the previous compatible version. This plugin and its local recognition kits are free from the official GitHub repository and never sold through third-party stores.
