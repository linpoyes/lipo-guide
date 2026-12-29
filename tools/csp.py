# 依目前頁面內容產生 CSP（內容安全政策）meta：inline <script> 以 sha256 雜湊放行，不用 'unsafe-inline'。
# deploy.sh 每次部署都會跑，所以改了 inline 程式不必手動更新雜湊。用法：python3 tools/csp.py index.html shop.html admin.html policy.html
#
# 2026-12-03 安全審查：依頁面分開白名單（每頁只放自己真的用到的外部來源），所有素材（圖片、影片、字型、程式庫）一律放在 pianyi.tw 自己的 repo。
# 允許的外部來源（理由見 工作手冊/安全審查-20261203.md「外部來源白名單」）：
#   script.google.com／script.googleusercontent.com  後端 API（Apps Script；POST 後 302 到 googleusercontent 取回應）
#   flbeejzexavjescmonlr.supabase.co                  型錄快照（公開金鑰，RLS 下只讀得到快照）
#   static.line-scdn.net                              LINE LIFF SDK（LINE 內登入必需；官方要求從 CDN 載入最新版）
#   api.line.me／liffsdk.line-scdn.net／access.line.me LIFF SDK 執行時連線
#   profile.line-scdn.net                             會員 LINE 大頭貼（LINE 使用者的媒體，只能從 LINE 取）
#   connect.facebook.net／www.facebook.com             Meta 像素（後台填像素 ID 才載入；預設關閉）
#   *.fbcdn.net                                       後台儀表板「FB 粉絲專頁」貼文縮圖（Graph API 回傳的 FB 圖片）
#   emap.presco.com.tw                                7-11 電子地圖選門市（表單／視窗導向）
#   payment(-stage).ecpay.com.tw／logistics(-stage)   綠界金流付款頁、物流託運單列印（表單 POST；目前停用但程式保留）
# 新增外部服務要加在下面對應頁面，否則會被瀏覽器擋（而且不報錯、只是沒反應）。
import base64, hashlib, re, sys

API = ["https://script.google.com", "https://script.googleusercontent.com"]
BASE = {
  "default-src": ["'self'"],
  "style-src": ["'self'", "'unsafe-inline'"],  # 版面大量 style 屬性；樣式無法執行程式，風險低
  "img-src": ["'self'", "data:"],
  "media-src": ["'self'"],
  "font-src": ["'self'"],
  "connect-src": ["'self'"],
  "frame-src": ["'none'"],
  "worker-src": ["'none'"],
  "manifest-src": ["'self'"],
  "object-src": ["'none'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
}
PAGES = {
  "shop.html": {
    # 12-11 安全審查：程式碼一律本站（LIFF SDK 自架在 vendor/liff/，FB 像素移除）；以下只剩資料連線與 LINE 頭像
    "img-src": ["https://profile.line-scdn.net"],
    "connect-src": ["https://flbeejzexavjescmonlr.supabase.co"] + API + ["https://api.line.me", "https://liffsdk.line-scdn.net", "https://access.line.me", "https://liff.line.me", "https://liff-subwindow.line.me"],
    "form-action": ["https://emap.presco.com.tw", "https://payment.ecpay.com.tw", "https://payment-stage.ecpay.com.tw"],
  },
  "admin.html": {
    "img-src": ["blob:", "https://profile.line-scdn.net", "https://*.fbcdn.net"],
    "media-src": ["blob:", "data:"],
    "connect-src": API,
    "frame-src": ["'self'", "blob:"],  # 出貨單／報表列印用隱藏 iframe
    "worker-src": ["'self'"],  # 12-25 老闆電腦列印寄件單：自架 pdf.js 的 worker（vendor/pdfjs）
    "form-action": ["https://logistics.ecpay.com.tw", "https://logistics-stage.ecpay.com.tw"],
  },
  "lipo.html": {"connect-src": API + ["https://flbeejzexavjescmonlr.supabase.co"]},  # 12-29 track.js 改送 Supabase Edge Function  # 鋰電池頁（12-19 前是 index.html）；track.js 流量統計
  "policy.html": {"form-action": ["'none'"]},
}
PAGES["index.html"] = PAGES["shop.html"]  # 12-19 首頁＝賣場（deploy.sh 從 shop.html 複製）
for f in sys.argv[1:]:
    s = open(f).read()
    body = re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n?', "", s)
    hashes = ["'sha256-%s'" % base64.b64encode(hashlib.sha256(m.encode()).digest()).decode()
              for m in re.findall(r"<script>(.*?)</script>", body, re.S)]
    extra = PAGES.get(f.split("/")[-1], {})
    pol = {k: list(v) for k, v in BASE.items()}
    for k, v in extra.items():
        pol[k] = [x for x in pol.get(k, []) if x != "'none'"] + v if v != ["'none'"] else v
        if k == "frame-src" and "'none'" in pol[k] and len(pol[k]) > 1: pol[k].remove("'none'")
    pol["script-src"] = ["'self'"] + extra.get("script-src", []) + hashes
    pol["script-src-attr"] = ["'none'"]  # 不可有 inline 事件（onclick= 等）
    meta = '<meta http-equiv="Content-Security-Policy" content="%s; upgrade-insecure-requests">' % "; ".join(k + " " + " ".join(v) for k, v in pol.items())
    body = body.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n' + meta, 1)
    open(f, "w").write(body)
    print(f, len(hashes), "inline scripts")
