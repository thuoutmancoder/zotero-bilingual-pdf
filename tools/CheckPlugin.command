#!/bin/sh
set -eu
cd "$(dirname "$0")"
printf '%s\n' '将用两页样稿和预设译文测试独立的 Zotero 配置。不会把插件安装到日常文库。'
exec ./structure/python/bin/python3.12 -I -B -u ./Check/desktop_check.py
