# 本地识别包的来源与许可

随附独立解释器和运行库的版本、原始 URL 及 SHA-256 见 `structure/sources.json`。模型文件的 SHA-256 见 `structure/models.json`。项目自有代码的权利声明见同级文件《项目权利说明》。下列组件的许可分别适用。

## 模型

模型来自 PaddlePaddle 生态，按 Apache-2.0 随附协议全文。项目保留权重，调整部署图、前后处理与推理方式。

- [PP-DocLayout-S](https://huggingface.co/PaddlePaddle/PP-DocLayout-S) 使用 [stefanj0 转换的 ONNX 文件](https://huggingface.co/stefanj0/PP-DocLayout-S-ONNX/tree/7e851b9e5ad66613d7318a3213ab3336ebe0a514)。固定输入尺寸，将候选框的分布权重显式转换为列向量，候选框后处理由本地 Python 完成。
- [PP-OCRv5_mobile_det](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx) 和 [PP-OCRv5_mobile_rec](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx) 使用原 ONNX 模型和配套字符表。文字行检测、裁切和 CTC 解码由本项目实现。
- [PP-FormulaNet_plus-S](https://huggingface.co/PaddlePaddle/PP-FormulaNet_plus-S) 从 Paddle PIR 导出编码器和带缓存的解码步骤，使用随模型提供的分词表。公式仅作为识别候选，原始页面保留。

## 运行环境

- [CPython](https://www.python.org/) 来自 [python-build-standalone](https://github.com/astral-sh/python-build-standalone/releases/tag/20261215)，已精简开发工具、安装器、Tk 界面和测试文件。Python 的许可位于 `structure/python/LICENSE.txt` 或 `structure/python/lib/python3.12/LICENSE.txt`。
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) 使用 MIT 许可。上游的 `LICENSE`、`ThirdPartyNotices.txt` 在 `site-packages/onnxruntime` 目录。
- NumPy、Pillow、protobuf、flatbuffers、packaging 等依赖的许可、声明和元数据随相应程序包或 `.dist-info` 目录保留。Intel Mac 包还包含 SymPy、mpmath、coloredlogs 和 humanfriendly。导入所需文件位于 Python 的 `Lib/site-packages` 或 `lib/python3.12/site-packages`。未保留分发包的安装工具、额外命令行入口和大部分测试资源。
- Windows 上使用系统安装的 Microsoft Visual C++ 运行库。识别包不包含系统软件的安装程序。
- 四个平台的模型相同，均指定 ONNX Runtime 的 CPUExecutionProvider。Intel Mac 使用 ONNX Runtime 1.23.2，其他三个平台使用 1.32.0。识别进程在建立会话前请求停用 ONNX Runtime 遥测。平台诊断由系统管理。自检脚本不会提交文献、硬件信息或测试报告。
