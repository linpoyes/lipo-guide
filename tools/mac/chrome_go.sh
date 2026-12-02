#!/bin/zsh
# 先把「使用者的 Chrome」（排除賣貨便專用 Chrome）帶到最前面並確認，才操作；$1＝網址（可省略＝只截圖）
S="$HOME/.chipin-work"; T="$(cd "$(dirname "$0")" && pwd)"
PID=$(pgrep -fl "Google Chrome.app/Contents/MacOS/Google Chrome" | grep -v Helper | grep -v myship-bot | awk '{print $1}' | head -1)
front() { osascript -e 'tell application "System Events" to get unix id of first process whose frontmost is true'; }
for i in 1 2 3 4 5; do
  osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $PID) to true" >/dev/null; sleep 0.6
  [ "$(front)" = "$PID" ] && break
done
[ "$(front)" = "$PID" ] || { echo NOT_USER_CHROME（若有 headless Chrome 在跑先 pkill -f remote-debugging-port=9444）; exit 1; }
if [ -n "$1" ]; then $T/u click 600 95; sleep 0.3; [ "$(front)" = "$PID" ] || { echo LOST_FOCUS; exit 1; }
  $T/u key 0 cmd; printf '%s' "$1" | pbcopy; $T/u key 9 cmd; sleep 0.3; $T/u key 36; sleep 8; fi
mkdir -p $S/fb; WID=$("$S/qv/bin/python" "$T/win.py" | awk '$2 != "Facebook" {print $1; exit}'); $T/u shot $WID $S/fb/w.png; $S/qv/bin/python -c "
from PIL import Image;im=Image.open('$S/fb/w.png');im.resize((im.size[0]//2,im.size[1]//2)).save('$S/fb/fullh.png')"
echo ok
