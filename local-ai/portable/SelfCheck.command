#!/bin/sh
set -eu
cd "$(dirname "$0")/structure"
printf '%s\n' 'ZBPDF · 本地自检，只用合成测试页。'
if ./python/bin/python3.12 -I -B -u ./check.py CPU --verify --report; then
    printf '%s\n' '自检完成。请在 Zotero 设置中选择此目录下的 SFB-Structure.py。'
else
    code=$?
    if [ "$code" = 2 ]; then
        printf '%s\n' '样稿有差异，请核对 Results 下的自检报告。' >&2
    else
        printf '%s\n' '自检未通过。请检查 Mac 芯片类型、系统版本和运行权限。' >&2
    fi
    exit "$code"
fi
