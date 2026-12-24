# 第三方组件说明

项目原创部分的权利说明见 [RIGHTS.md](RIGHTS.md)。第三方文件适用其各自的许可与声明。

| 分发位置 | 上游项目 | 随包许可与说明 |
| --- | --- | --- |
| `src/vendor/pdf-lib.min.js` | [pdf-lib](https://github.com/Hopding/pdf-lib) | [MIT 许可与原始署名](src/vendor/pdf-lib.LICENSE.md) |
| `src/vendor/ocr/tesseract-core-lstm.js`、`.wasm` | [Tesseract.js-core 6.1.2](https://github.com/naptha/tesseract.js-core) | [Apache-2.0](src/vendor/ocr/LICENSE) 与[来源及校验值](src/vendor/ocr/NOTICE.md) |
| `src/vendor/ocr/eng.traineddata` | [tessdata_fast 英文模型](https://github.com/tesseract-ocr/tessdata_fast) | [Apache-2.0](src/vendor/ocr/LICENSE) 与[来源及校验值](src/vendor/ocr/NOTICE.md) |
| 本地增强识别包 | CPython、ONNX Runtime、NumPy、Pillow、版面、文字及公式模型 | [模型与运行环境出处](local-ai/portable/NOTICE.md)、[运行库固定版本](local-ai/portable/runtimes.json)、[模型输入清单](local-ai/portable/inputs.json)及识别包内的许可文件 |

Zotero 主程序与其自带的阅读器由用户另行安装。译文字体使用本机可用的字体，本发布包没有附带操作系统字体文件。外部翻译服务、模型服务和访问凭据由使用者自行配置。
