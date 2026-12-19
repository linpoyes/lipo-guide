#!/bin/zsh
# 批次生成：batch.sh k1 k2 …（每個 k 需要 ~/.chipin-work/gpt/u<k>.txt 與 refu<k>.jpg）→ 每張存 u<k>.png
# 流程：送出 → 輪詢到「最後一則回覆出現圖片且不再生成」→ 點開 → cap.sh 截圖存檔 → Esc
S="$HOME/.chipin-work"; T="$(cd "$(dirname "$0")" && pwd)"; G=$S/gpt
for k in "$@"; do
  [ -s $G/u$k.png ] && { echo "skip $k"; continue; }
  $T/send2.sh $G/refu$k.jpg $G/u$k.txt >/dev/null || { echo "send fail $k"; exit 1; }
  sleep 85; ok=0  # 太短會把上一張當成新圖（12-02 06 號截到 03 的圖）
  for i in $(seq 1 30); do
    sleep 8; $T/../chrome_go.sh >/dev/null || continue
    for j in 1 2 3; do $T/../u scroll 1500 1000 600; sleep 0.2; done; sleep 0.8; $T/../chrome_go.sh >/dev/null
    # 送出鈕是藍色「停止」方塊＝還在生成；圖出現在 693–1013 區塊（半尺寸）
    st=$($S/qv/bin/python - <<'PY'
import os
from PIL import Image
im=Image.open(os.path.expanduser("~/.chipin-work/fb/w.png")).convert("RGB")
busy = False
# 找最後一張圖：x 700–1000，自下而上第一段大多為非深色的列
xs=range(720*2,1000*2,16); y=None
for yy in range(1860,300,-6):
    if sum(1 for x in xs if sum(im.getpixel((x,yy))[:3])>180)>len(xs)*0.7: y=yy//2-33-60; break
print(("busy" if busy else "idle"), y if y else "none")
PY
)
    set -- $st
    if [ "$2" != none ]; then
      # 圖出現後會先模糊再變清楚：等 25 秒，連續兩次截圖該區塊相同才算完成
      h1=""; for r in 1 2 3 4 5 6; do sleep 12; $T/../chrome_go.sh >/dev/null
        h2=$($S/qv/bin/python -c "
import os,hashlib;from PIL import Image;im=Image.open(os.path.expanduser('~/.chipin-work/fb/w.png')).convert('L').resize((300,200));print(hashlib.md5(im.tobytes()).hexdigest())")
        [ "$h1" = "$h2" ] && break; h1=$h2; done
      for j in 1 2 3; do $T/../u scroll 1500 1000 600; sleep 0.2; done; sleep 0.8; $T/../chrome_go.sh >/dev/null
      Y=$($S/qv/bin/python - <<'PY'
import os
from PIL import Image
im=Image.open(os.path.expanduser("~/.chipin-work/fb/w.png")).convert("RGB")
xs=range(720*2,1000*2,16)
for yy in range(1860,300,-6):
    if sum(1 for x in xs if sum(im.getpixel((x,yy))[:3])>180)>len(xs)*0.7: print(yy//2-33-60); break
PY
); ok=1; break; fi
  done
  [ $ok = 1 ] || { echo "timeout $k"; continue; }
  sleep 3; $T/../wc 850 $Y; sleep 3
  $T/cap.sh u$k && $T/../u key 53; sleep 1.5
  echo "done $k $(date +%H:%M)"
done
