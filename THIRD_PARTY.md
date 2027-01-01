# 第三方组件说明

项目原创部分的权利说明见 [RIGHTS.md](RIGHTS.md)。第三方文件适用其各自的许可与声明。

| 分发位置 | 上游项目 | 随包许可与说明 |
| --- | --- | --- |
| `src/vendor/pdf-lib.min.js` | [pdf-lib](https://github.com/Hopding/pdf-lib) | [MIT 许可与原始署名](src/vendor/pdf-lib.LICENSE.md) |
| `src/vendor/ocr/tesseract-core-lstm.js`、`.wasm` | [Tesseract.js-core 6.1.2](https://github.com/naptha/tesseract.js-core) | [Apache-2.0](src/vendor/ocr/LICENSE) 与[来源及校验值](src/vendor/ocr/NOTICE.md) |
| `src/vendor/ocr/eng.traineddata` | [tessdata_fast 英文模型](https://github.com/tesseract-ocr/tessdata_fast) | [Apache-2.0](src/vendor/ocr/LICENSE) 与[来源及校验值](src/vendor/ocr/NOTICE.md) |
| 本地增强识别包 | CPython、ONNX Runtime、NumPy、Pillow、版面、文字及公式模型 | [模型与运行环境出处](local-ai/portable/NOTICE.md)、[运行库固定版本](local-ai/portable/runtimes.json)、[模型输入清单](local-ai/portable/inputs.json)及识别包内的许可文件 |

本项目对随包的 pdf-lib 做了两处解析修正。PDF 名称中的十六进制转义同时接受大小写。线性化文件的辅助交叉引用流省略文档根节点时，保留主索引已提供且未被显式覆盖的文件信息。原始许可和署名保留在包内。原始文件 SHA-256 为 `0f9a5cad07941f0826586c94e089d89b918c46e5c17cf2d5a3c6f666e3bc694f`。可用 [构建测试](tests/test_release.py) 在内存中撤销这两处改动并验证原始校验值。

Zotero 主程序与其自带的阅读器由用户另行安装。译文字体使用本机可用的字体，本发布包没有附带操作系统字体文件。外部翻译服务、模型服务和访问凭据由使用者自行配置。
