# Windows x64 · 3.0.0 试用

适用于 Intel 或 AMD 处理器的 Windows 10 或 11 x64 电脑，需支持 x86-64-v2。第 12 代酷睿 i7 搭配独显与单核显电脑使用同一包。统一通过 CPU 识别，无须配置显卡或安装 Python。Windows ARM64 请使用单独的原生包。

## 第一步　检查本地识别

1. 核对压缩包 SHA-256，完整解压到可写的本地短目录，保留目录结构。避免与旧识别包混放。如缺少微软 Visual C++ v14 运行库，按系统架构安装 x64 版本。
2. 双击 **SelfCheck.cmd**。程序会校验文件，检查版面、文字和公式，用合成样稿核对 20 处 300 K。看到 PASS 即通过。无需翻译密钥。
3. 在 Results 中查看 CPU-Check 开头的中文 TXT 和同名 JSON。若出现 REVIEW，报告会列出样稿有差异的项目。出现 FAIL 时，核对系统架构、解压位置和运行库。

## 第二步　测 Zotero

1. 如果已安装 Zotero 10 或 11，可双击 **CheckPlugin.cmd**。它会创建独立的离线测试配置，用两页合成论文和预设译文检查插件、六种输出、原文保护、搜索和转换。不会向日常文库安装插件。
2. 打开 Results 下最新的 check-… 文件夹。Summary.json 的 ok 应为 true。打开 Spread.pdf 核对固定并排样稿，再用 Dual.pdf 看交替页。样稿按译文在前导出。只需要反馈 CPU-Check 报告和 Summary.json，不要发送整份测试配置。
3. 若 Zotero 位于自定义目录，可在试用目录打开 PowerShell 运行下列命令，把参数中的程序路径换成实际位置。

```powershell
.\structure\python\python.exe -I -B .\Check\desktop_check.py --app 'D:\Zotero\zotero.exe'
```

## 试用后安装

在 Zotero 的「工具 → 插件」从文件安装随包的通用 XPI。若同一文库里已有早期本机升级版，请使用与原版标识一致的升级包，避免同时启用两套插件。

在「设置 → 双语全文翻译 → PDF 识别」选智能模式，点「选择文件夹并测试…」，选择解压后含有 structure 的目录。看到「ONNX CPU 2.8.0 可用」后插件会保存并启用该路径。已有可用识别包的用户可以原样沿用。

真实论文翻译需要另行配置主服务，可能发送论文文本并产生费用。更多操作请打开同目录中的《使用指南.html》。
