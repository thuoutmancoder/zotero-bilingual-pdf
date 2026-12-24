# Bilingual PDF for Zotero

Version **3.0.1 for Zotero 10 and 11**. Translate an English research paper, keep its original PDF and save a searchable translation or a comparison copy. Start with the extension and a translation provider. An existing ONNX CPU 2.8.0 kit can stay in place.

## 1. Translate your first paper

![Quick setup starts with the provider and target language](images/en_setup.png)

1. In Zotero, open **Tools → Plugins**. From the gear menu choose **Install Plugin From File** and select `zotero-bilingual-pdf-3.0.1.xpi`. Leave the XPI compressed. Enable one copy per profile.
2. Open **Settings → Bilingual PDF**. Quick setup opens on first use. The interface follows Zotero. Source and target are separate settings. They start at `auto` and `zh-CN`. Change the target if you want another language.
3. Choose the provider and enter its settings. **Test connection** sends a sample sentence and may use quota. **Save and use** advances to step two. See chapter 2 for provider details.
4. For ordinary text PDFs, skip the optional recognition kit. Select **Next**, choose **Keep current settings** or a single format and finish. Use **Output files** below for multiple formats.
5. Right-click a downloaded source PDF or its parent item and choose **Translate PDF**. Open the new attachment. Start with a short paper and check the abstract, a column break and an equation.

**Upgrading**　Quick setup stays closed if a provider is already selected. Choosing Keep preserves multiple outputs and auto-open preferences. A new preset saves and opens only the chosen format.

### Which files do I need?

| File | Use |
| --- | --- |
| `zotero-bilingual-pdf-3.0.1.xpi` | Extension, built-in English OCR, provider settings and PDF export |
| Archive with `onnx` in its name | Optional CPU recognition kit for your platform |
| `zotero-bilingual-pdf-3.0.1-source.zip` | Developer sources and tests |
| `User-Guide.html` and `User-Guide.pdf` | Offline guide and bookmarked print copy |
| `demo-bilingual.pdf` | Synthetic example with a fixed comparison layout |
| `SHA256SUMS.txt` | Compare against a trusted release checksum before installation |

Install updates manually with the same extension ID. A different ID keeps separate settings. Wait for running jobs to finish before upgrading.

## 2. Connect a translation provider

![Provider settings in Zotero with no saved credentials](images/en_service.png)

The extension calls the selected provider directly. Use an HTTPS endpoint for remote services. A loopback service can use `http://127.0.0.1` or `http://localhost`. Provider access, pricing and limits depend on your account.

| Provider | What to enter |
| --- | --- |
| OpenAI compatible | Provider URL, model name and key if required. A base URL, `/v1` or a full `/chat/completions` endpoint works. |
| Ollama | A running Ollama endpoint, typically `http://127.0.0.1:11434/api/chat`, and an installed model name. |
| Custom DeepL / DeepLX | Full address accepting `text`, `source_lang` and `target_lang`. Use only an endpoint you trust. |
| DeepL API | A key and the endpoint for your Free or Pro account. |
| Google Translate compatible | An unofficial query endpoint. Text travels in the URL. Availability may change. |
| Google Cloud Translation v2 | The v2 translation endpoint and a suitable API key. |
| Microsoft Translator | Translation endpoint, key and region when required. |

One profile is stored per provider type. Viewing another profile keeps the current primary service. Use **Save and use** to switch. A blank key field reuses the saved key on the same host unless you select Clear key. Check the destination before replacing a key.

### Terminology and context

For compatible chat models and Ollama, batch related text to share context. Incomplete responses may be retried individually. For a glossary, put one source and target pair on each line.

```text
permeability=磁导率
coercivity=矫顽力
reflection loss=反射损耗
```

## 3. Choose how to read the PDF

![Recognition modes and CPU kit controls](images/en_recognition.png)

| Mode | Best for | What happens |
| --- | --- | --- |
| Fast | Clean text layers | Uses the original text and coordinates. Image-only areas stay as images. |
| Smart | Most papers | Starts with native text. Rechecks suspect glyphs, equations and scans. |
| Thorough | Scans and missing text | Analyzes every page. More work can help recover paragraphs, but a clearer source still matters. |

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
2. In Quick setup step two, or in **PDF recognition** under Smart or Thorough, select **Choose folder and test**. Select the extracted folder or its `structure` subfolder. This runs the bundled Python and script. Choose a trusted kit only.
3. Wait for **ONNX CPU 2.8.0 passed** and counts for text lines and equations. The extension saves the path and enables the kit only when both checks pass. Cancelling or a failed test keeps the previous path. Quick setup switches Fast to Smart after a successful test.
4. For older kits use **Choose script** and select `structure/SFB-Structure.py`. To recheck an existing installation, select **Test local kit**. After moving the kit, choose the folder again.

### If the test fails

Run `SelfCheck.cmd` on Windows or `SelfCheck.command` on macOS from the extracted kit. Check for `PASS` and read the report in `Results`. It uses a synthetic page and no translation quota. Older x64 processors may lack required CPU features. The Mac kits are unsigned and have not been notarized. If the OS blocks a kit, verify its source and continue with built-in OCR until you can run it safely.

## 5. Equations and review

![Local equation recognition with optional page upload off](images/en_equations.png)

Keep LaTeX recognition on to try local extraction. If a display equation cannot be reconstructed reliably, the output may retain the printed artwork. Check signs, powers, radical bars, charges and equation numbers against the original.

The extension aims to preserve figures, table cells, authors and references while translating the prose and captions. Source pages are kept. Difficult layouts may still need review.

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

Both interfaces recognize existing paired files. Reopening a paired attachment in Zotero applies the filter for false automatic citations over some equation digits. Real PDF links remain in place.

### Convert without translating again

Right-click an existing Paired pages attachment. Choose **Save a side-by-side PDF** or configure additional formats and select **Export selected formats without translating**. To change the language or translated fonts, start a new translation from the original PDF.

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
- **Manual updates** should use the same plugin ID. Keep the previous installer. Finish running jobs, install the update and test one paper. If necessary, reinstall the previous compatible version.
