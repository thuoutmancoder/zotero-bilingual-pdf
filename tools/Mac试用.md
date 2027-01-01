# Apple 芯片 Mac（ARM64）· 4.0.5 安装与操作指南

适用于 **Apple 芯片 Mac（M1 / M2 / M3 / M4 系列）**、**macOS 14.0（Sonoma）及以上**与 **Zotero 10 或 11**。包内使用原生 ARM64 推理库，无需安装系统 Python、Homebrew 或额外的 OCR API。

> **为什么浏览器下载后直接测试会提示 `python3.12` 有问题？**
> Mac 识别包目前仅做本地 ad-hoc 签名，尚未经过 Apple 开发者公证（Notarization）。通过 Safari / Chrome 下载并解压时，macOS 会给 `structure/python/bin/python3.12` 及包内 **112 个 `.dylib` / `.so` 动态库**全部打上 `com.apple.quarantine` 隔离标记，导致 Zotero 调用测试时被 Gatekeeper 拦截。下面提供两种 1 分钟搞定的方法。

---

## 方式一（推荐）：终端一键下载解压，免除 `python3.12` 拦截

在终端中用 `curl` 下载到个人主目录 `~/ZBPDF`，可自动校验 SHA-256、保留执行权限，并且**不会**被浏览器打上隔离标记：

```zsh
mkdir -p ~/ZBPDF && cd ~/ZBPDF
curl -fLO https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v4.0.5/zotero-bilingual-pdf-macos-arm64-trial-4.0.5.tar.gz
echo "08a033df2e20a3df119f9742bb3bbd5a35cbcf4fa95ded3d2bd2160898e4a2e2  zotero-bilingual-pdf-macos-arm64-trial-4.0.5.tar.gz" | shasum -a 256 -c -
tar -xzf zotero-bilingual-pdf-macos-arm64-trial-4.0.5.tar.gz
~/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.5/SelfCheck.command
```

如果你已经单独安装了插件，只需要下载独立识别包（`zotero-bilingual-pdf-onnx-macos-arm64-2.8.0.tar.gz`），改用：

```zsh
mkdir -p ~/ZBPDF && cd ~/ZBPDF
curl -fLO https://github.com/thuoutmancoder/zotero-bilingual-pdf/releases/download/v3.0.0/zotero-bilingual-pdf-onnx-macos-arm64-2.8.0.tar.gz
echo "65eca73d04d2a3c9a641a33627a63f9d6a34c6c5d82c267ed4654ff4f6b431ef  zotero-bilingual-pdf-onnx-macos-arm64-2.8.0.tar.gz" | shasum -a 256 -c -
tar -xzf zotero-bilingual-pdf-onnx-macos-arm64-2.8.0.tar.gz
~/ZBPDF/ZBPDF-macos-arm64-2.8.0/SelfCheck.command
```

看到终端输出 `PASS` 即表示本机版面、文字与公式模型全部就绪。

---

## 方式二：已用 Safari / Chrome 下载，10 秒解除拦截

1. 将解压后的识别包文件夹移到个人主目录固定位置（例如 `~/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.5`）。**不要**放在「下载 / 桌面 / iCloud 云盘」临时目录，也**不要**在 Windows 上解压后用 U 盘拷过来。
2. 打开 Mac 的「终端（Terminal）」，执行以下命令清除 `com.apple.quarantine` 隔离属性并补齐执行权限（也可以只输入前半段，再从访达把文件夹直接拖进终端自动补全路径）：

```zsh
xattr -dr com.apple.quarantine ~/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.5
chmod +x ~/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.5/structure/python/bin/python3.12 ~/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.5/*.command
~/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.5/SelfCheck.command
```

> 若使用的是独立识别包，把上面的 `ZBPDF-Trial-macos-arm64-4.0.5` 换成 `ZBPDF-macos-arm64-2.8.0` 即可。

3. **为什么不建议去「系统设置 → 隐私与安全性」逐个点“仍要打开”？**
   包内共含 113 个原生 `arm64` 二进制与动态库，逐个放行 `python3.12` 后，后续加载 `libpython3.12.dylib`、`libonnxruntime`、NumPy 和 Pillow 时还会继续弹窗拦截几十次。用 `xattr -dr` 一次性解除即可。

---

## 在 Zotero 中安装插件并启用本地识别（三步完成）

1. 打开 Zotero「工具 → 插件」，点击右上角齿轮菜单选择「从文件安装插件…」，选中包内的 `zotero-bilingual-pdf-4.0.5.xpi`。若此前已安装同标识通用版，直接覆盖更新；切勿同时启用两份本插件。
2. 打开「Zotero → 设置 → 双语全文翻译」：
   - 在「内置翻译服务」配置你的接口（如 DeepSeek / OpenAI 兼容接口，或本机 Ollama `http://127.0.0.1:11434/api/chat`），点击「测试连接」通过后点 **「保存并使用」**。
   - 在「PDF 识别」将识别模式设为 **「智能 · 按需识别（推荐）」**，勾选「启用本地增强识别」，点击 **「选择文件夹并测试…」**，选中 `~/ZBPDF/ZBPDF-Trial-macos-arm64-4.0.5`（或其中的 `structure` 文件夹）。
3. 等待几秒合成样页自检，界面显示 **`ONNX CPU 2.8.0 可用`**（含区域、文字行与公式候选计数）即配置完成，路径自动保存。回到文库右键任意英文 PDF，选择「全文翻译 PDF」即可开始。

---

## 可选进阶验收（CheckPlugin.command）

1. 运行 `SelfCheck.command` 时会核对随包文件，用合成图检查版面、文字、公式和 20 处 `300 K`，报告保存在 `Results` 中。
2. 可选运行 **CheckPlugin.command**，它会在独立、离线测试配置中启动已安装的 Zotero（请先保存正在编辑的内容）。测试只使用随包的两页样稿和预设译文，不需要翻译密钥，会生成六种 PDF 并检查原文、搜索、左右对照与格式转换，完成后自动退出。
3. 在 `Results` 最新的 `check-…` 文件夹打开 `Spread.pdf` 和 `Dual.pdf`。前者为固定并排，后者为交替页。样稿的翻译页排在前面，方便检查字号、上下标和图注。检查后的测试文件夹可自行移除。
4. 反馈时只需提供 `Summary.json`。它只收录版本、平台、选用字体、识别测试结果和文件摘要。请不要分享整个测试配置、个人文库或密钥。

## 常见问题排查

| 现象 | 原因与解决办法 |
| --- | --- |
| 弹出“未打开 python3.12 / 无法验证开发者 / 文件已损坏” | 浏览器下载附加了 `com.apple.quarantine`。按上文方式二执行 `xattr -dr com.apple.quarantine <文件夹>` |
| 提示 `Permission denied` 或找不到可执行文件 | 在 Windows 解压或经 U 盘复制丢失了执行权限。请直接在 Mac 上用 `tar -xzf` 解压，或执行 `chmod +x` |
| `SelfCheck.command` 通过，但在加载 `onnxruntime` 时闪退 | 包内原生 ONNX Runtime 最低要求 **macOS 14.0（Sonoma）**。请在「关于本机」确认系统版本；macOS 13 及更早版本请先关闭「启用本地增强识别」，使用插件内置英文 OCR |
| 双击 `.command` 无法打开终端 | 在**解压目录**打开终端执行 `./structure/python/bin/python3.12 -I -B ./structure/check.py CPU --verify --report` |
| `CheckPlugin.command` 找不到 Zotero | 验收工具默认在 `/Applications` 中寻找 Zotero。安装在别处时，可执行 `./structure/python/bin/python3.12 -I -B ./Check/desktop_check.py --app "/实际路径/Zotero.app/Contents/MacOS/zotero"` |
| 想先确认安全来源 | 核对官方 SHA-256 校验值后再解除隔离，无需关闭系统 SIP 或 Gatekeeper。参见 [Apple 官方说明](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac) |

如暂不运行本地识别包，XPI 仍可独立进行原生文字提取、内置英文 OCR 与翻译。
