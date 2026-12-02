#!/bin/zsh
# 在圖片檢視器開著時：按下載→存成 gpt/<檔名>.png→關掉檢視器
S="$HOME/.chipin-work"; T="$(cd "$(dirname "$0")" && pwd)"
$T/../chrome_go.sh >/dev/null || exit 1
$S/qv/bin/python -c "
from PIL import Image;import sys;im=Image.open('$S/fb/w.png').convert('RGB')
sys.exit(0 if sum(im.getpixel((1520*2,170*2-66)))<120 and sum(im.getpixel((300*2,500*2)))<120 else 1)" || { echo NOVIEWER; exit 1; }
$T/../wc 1570 141; sleep 3
$T/../u key 0 cmd; printf '%s' "$1" | pbcopy; $T/../u key 9 cmd; sleep 0.3; $T/../u key 5 cmd shift; sleep 1
printf '%s' "$S/gpt" | pbcopy; $T/../u key 9 cmd; sleep 0.5; $T/../u key 36; sleep 1; $T/../u key 36; sleep 3
$T/../u key 53; sleep 1; ls -la $S/gpt/$1.png 2>/dev/null || echo MISSING
