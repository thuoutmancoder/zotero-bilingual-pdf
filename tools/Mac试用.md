# Apple 芯片 Mac（ARM64）· 4.0.6 快速配置指南

适用于 **Apple 芯片 Mac（M1–M4）**、**macOS 14.0（Sonoma）及以上**与 **Zotero 10 或 11**。

只需 **3 步**即可完成全部配置：

## 第 1 步：安装插件并填入 DeepSeek 密钥

1. 打开 Zotero「工具 → 插件」，点击右上角齿轮 → **「从文件安装插件…」**，选中 `zotero-bilingual-pdf-4.0.6.xpi`。
2. 打开「Zotero → 设置 → 双语全文翻译」。服务默认已预填 **DeepSeek** 官方地址与最新 `deepseek-flash` 模型（1M 上下文，输入 1–2 元 / 百万 tokens、缓存命中仅 0.02–0.04 元，空闲时段半价，翻完一整篇英文论文通常只需几分钱）。
3. 只需粘贴你的 API Key，点击 **「保存并使用」**。原有的「OpenAI 兼容接口」完整保留，可随时切换。

## 第 2 步：双击解压识别包，一行命令解除苹果拦截

将 `zotero-bilingual-pdf-macos-arm64-trial-4.0.6.tar.gz`（或独立识别包 `zotero-bilingual-pdf-onnx-macos-arm64-2.8.0.tar.gz`）双击解压到固定目录（例如主目录 `~/ZBPDF`）。

由于 Mac 识别包未做 Apple 付费公证，浏览器下载会给 `python3.12` 及包内动态库打上隔离标记。打开「终端（Terminal）」，输入下面命令（**末尾留一个空格**），**把解压出来的文件夹直接拖进终端窗口**并回车：

```zsh
xattr -dr com.apple.quarantine 
```

## 第 3 步：点击「选择文件夹并测试…」

回到 Zotero「设置 → 双语全文翻译 → PDF 识别」，将识别模式设为 **「智能 · 按需识别（推荐）」**，点击 **「选择文件夹并测试…」**，**直接选中刚才解压出来的整个文件夹**即可。

几秒后界面显示 **`ONNX CPU 2.8.0 可用`**，即配置完成。回到文库右键任意英文 PDF，选择「全文翻译 PDF」。

---

## 可选离线自检（SelfCheck.command / CheckPlugin.command）

- 双击解压目录内的 `SelfCheck.command`，可离线核对随包文件与模型，终端显示 `PASS` 即表示本机版面、文字与公式模型就绪。
- 双击 `CheckPlugin.command` 可在独立、离线测试配置中用内附两页样稿验证六种输出格式，完成后自动退出；反馈问题时只需提供 `Results` 最新目录下的 `Summary.json`。

## 常见问题

| 现象 | 解决办法 |
| --- | --- |
| 提示 `python3.12` 被拦截或无法验证开发者 | 执行第 2 步的 `xattr -dr com.apple.quarantine `，拖入解压文件夹后回车即可 |
| 提示 `Permission denied` | 若经 Windows/U 盘中转丢失了执行权限，执行 `chmod +x <文件夹>/structure/python/bin/python3.12 <文件夹>/*.command` |
| 加载 `onnxruntime` 时闪退 | 本地识别包最低要求 **macOS 14.0（Sonoma）**；macOS 13 及更早版本请关闭「启用本地增强识别」，改用内置英文 OCR |
| 核对安全性 | 先核对官方 Release 的 SHA-256 校验值再解除隔离，无需关闭系统 SIP 或 Gatekeeper。参见 [Apple 官方说明](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac) |

如暂不需要本地增强识别，只安装 XPI 也能直接使用原生文字提取与内置英文 OCR。
