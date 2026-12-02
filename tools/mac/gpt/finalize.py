# finalize.py <cap.sh 截下的 png> <輸出 media/wnf/gNN.jpg>
# 檢視器背景是近黑 (14,14,14)：找出不是背景的最大正方區塊＝圖片本體，裁成 1200px，另存 s/ 640px 小圖
import sys, os
from PIL import Image, ImageChops
src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert("RGB"); W, H = im.size
top = 70  # 上方瀏覽器殘留列不算
bg = Image.new("RGB", (W, H - top), (14, 14, 14))
diff = ImageChops.difference(im.crop((0, top, W, H)), bg).convert("L").point(lambda v: 255 if v > 18 else 0)
x0, y0, x1, y1 = diff.getbbox(); y0 += top; y1 += top
s = min(x1 - x0, y1 - y0); m = max(4, int(s * 0.022))
c = im.crop((x0 + m, y0 + m, x0 + s - m, y0 + s - m)).resize((1200, 1200), Image.LANCZOS)
c.save(out, quality=88)
os.makedirs(os.path.join(os.path.dirname(out), "s"), exist_ok=True)
t = c.copy(); t.thumbnail((640, 640)); t.save(os.path.join(os.path.dirname(out), "s", os.path.basename(out)), quality=85)
print(os.path.basename(out), "src box", (x0, y0, x1, y1), "size", s)
