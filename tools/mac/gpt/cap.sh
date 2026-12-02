#!/bin/zsh
# 檢視器開著時：直接從視窗截圖裁出圖片（約 1450px）存成 gpt/<名>.png
S="$HOME/.chipin-work"; T="$(cd "$(dirname "$0")" && pwd)"
$T/../chrome_go.sh >/dev/null || exit 1
$S/qv/bin/python - "$1" <<'PY'
import sys
from PIL import Image
import os; S=os.path.expanduser("~/.chipin-work")
im=Image.open(S+"/fb/w.png").convert("RGB"); W,H=im.size
# 找圖片邊界：中間那一列／那一行裡非深色的範圍
cy=H//2; row=[x for x in range(W) if sum(im.getpixel((x,cy)))>90]
xs=[x for x in row if 700<x<2700]; x0,x1=min(xs),max(xs)
cx=(x0+x1)//2; col=[y for y in range(200,H-200) if sum(im.getpixel((cx,y)))>90]; y0,y1=min(col),max(col)
c=im.crop((x0,y0,x1+1,y0+(x1-x0)+1)); c.save(f"{S}/gpt/{sys.argv[1]}.png"); print(sys.argv[1],c.size)
PY
