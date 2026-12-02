#!/bin/zsh
# 第一次（或工作資料夾被清掉）執行：建立 ~/.chipin-work 與 Python 環境（Quartz 截圖／點擊、Pillow 影像處理）
set -e
W="$HOME/.chipin-work"; mkdir -p "$W/fb" "$W/gpt"
[ -x "$W/qv/bin/python" ] || { uv venv -q "$W/qv"; uv pip install -q --python "$W/qv/bin/python" pyobjc-framework-Quartz pillow; }
chmod +x "$(cd "$(dirname "$0")" && pwd)"/*.sh "$(cd "$(dirname "$0")" && pwd)"/u "$(cd "$(dirname "$0")" && pwd)"/wc "$(cd "$(dirname "$0")" && pwd)"/gpt/*.sh
echo "ok：$W"
