#!/bin/zsh
# 一張：送出 → 等 130 秒 → 捲到底 → 找最後一張圖點開 → 存檔
S="$HOME/.chipin-work"; T="$(cd "$(dirname "$0")" && pwd)"; G=$S/gpt; k=$1
ref=$G/ref$k.jpg; [ -f $ref ] || ref=-
$T/send.sh $ref $G/p$k.txt || exit 1
sleep 130
$T/../chrome_go.sh >/dev/null || exit 1
for i in 1 2 3 4; do $T/../u scroll 1500 1000 600; sleep 0.4; done; sleep 1.5
$T/../chrome_go.sh >/dev/null
Y=$($S/qv/bin/python - <<PY
from PIL import Image
im=Image.open("$S/fb/w.png").convert("RGB")
# 最後一張生成圖：x 700–1010（半尺寸）區域內，從下往上第一段「多數像素不是深色」的列
xs=range(720*2,1000*2,16)
for y in range(1880,200,-6):
    if sum(1 for x in xs if sum(im.getpixel((x,y))[:3])>180)>len(xs)*0.7: print(y//2-60); break
PY
)
[ -z "$Y" ] && { echo NO_IMAGE; exit 1; }
$T/../wc 850 $Y; sleep 2.5
$T/save.sh gpt$k
