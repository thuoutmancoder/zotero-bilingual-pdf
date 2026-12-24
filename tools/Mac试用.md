# Apple 芯片 Mac · 3.0.0 试用

适用于 macOS 14.0 及以上与 Zotero 10 或 11。请保留整个文件夹。此包使用原生 ARM64 推理库，不需要安装系统 Python、Homebrew 或额外的 OCR API。

## 先检查，再决定是否安装

1. 在 Mac 的「关于本机」确认芯片和系统版本。核对压缩包的 SHA-256，用归档实用工具完整解压到可写目录。可将文件夹放在个人主目录，避免放在临时位置。
2. 双击 **SelfCheck.command**。程序会核对随包文件，用合成图检查版面、文字、公式和 20 处 `300 K`。看到 `PASS` 即通过本地识别自检。报告保存在 Results 中。
3. 可选的 **CheckPlugin.command** 会在独立、离线测试配置中启动已安装的 Zotero。请先保存正在编辑的内容。测试只使用随包的两页样稿和预设译文，不需要翻译密钥。它会生成六种 PDF 并检查原文、搜索、左右对照与格式转换，再通过 Zotero 测试本地识别。测试进程完成后自动退出。
4. 在 `Results` 最新的 `check-…` 文件夹打开 `Spread.pdf` 和 `Dual.pdf`。前者为固定并排，后者为交替页。样稿的翻译页排在前面，方便检查字号、上下标和图注。检查后的测试文件夹可自行移除。
5. 反馈时只需提供 `Summary.json`。它只收录版本、平台、选用字体、识别测试结果和文件摘要。请不要分享整个测试配置、个人文库或密钥。

## 安装到自己的 Zotero

- 在「工具 → 插件」中选择从文件安装，打开这里唯一的 `zotero-bilingual-pdf-3.0.0.xpi`。若此前已经使用同标识的通用版，直接覆盖更新。避免同时开启两个版本。
- 在「设置 → 双语全文翻译 → PDF 识别」选择智能模式，点「选择文件夹并测试…」，选择解压后含有 structure 的目录。看到「ONNX CPU 2.8.0 可用」后插件会保存并启用该路径。
- 主翻译服务需要单独配置。试译一篇短文，再批量处理。翻译可能发送论文文本并产生费用。详见《使用指南》。

## 遇到问题

- 本地包尚未经过 Apple 开发者签名和公证。若被系统阻止，请先确认文件来源和摘要，按 [Apple 说明](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac) 决定是否允许单个文件运行，无需关闭安全保护。
- 如果双击无法打开脚本，可在**试用目录**中打开终端运行 `./structure/python/bin/python3.12 -I -B ./structure/check.py CPU --verify --report`。
- 验收工具默认在「应用程序」中寻找 Zotero。安装在别处时，可执行 `./structure/python/bin/python3.12 -I -B ./Check/desktop_check.py --app "/实际路径/Zotero.app/Contents/MacOS/zotero"`。验收工具无需在 Zotero 里安装。若未通过，请查看测试目录中的最后阶段及错误信息，分享时遮盖本机路径。
- 如不能运行本地识别包，XPI 仍可独立进行原生文字提取、内置 OCR 与翻译。Mac 版的识别与 PDF 输出需以本机结果为准。
