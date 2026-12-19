#!/bin/zsh
# 用法：send.sh <參考圖或-> <提示文字檔>  → 貼圖（可省略）＋貼提示＋送出
S="$HOME/.chipin-work"; T="$(cd "$(dirname "$0")" && pwd)"
$T/../chrome_go.sh >/dev/null || exit 1
$T/../wc 1000 1043; sleep 0.4
if [ "$1" != "-" ]; then osascript -e "set the clipboard to (read (POSIX file \"$1\") as JPEG picture)"; $T/../u key 9 cmd; sleep 2.5; fi
cat "$2" | pbcopy; $T/../u key 9 cmd; sleep 0.8; $T/../u key 36; echo sent
