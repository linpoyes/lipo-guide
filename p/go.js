// 商品分享頁的轉址（2026-12-03）：頁面本身是完整的商品頁（給 Google 收錄）；
// 只有從 LINE／FB／IG 內建瀏覽器開啟、從這些網站點進來，或網址帶 #go 時，才立刻轉到賣場的商品視窗（維持分享連結原本的體驗）。
// 搜尋引擎爬蟲不符合以上條件，看到的就是同一頁商品內容（不是依爬蟲另給內容，不算偽裝）。
(function () {
  try {
    var m = location.pathname.match(/\/p\/([0-9a-z]+)\.html$/i); if (!m) return;
    var ua = navigator.userAgent || "", r = document.referrer || "";
    if (/^#go\b/.test(location.hash) || /\bLine\/|FBAN|FBAV|FB_IAB|Instagram/i.test(ua) || /^https?:\/\/([^\/]*\.)?(facebook\.com|instagram\.com|line\.me|lin\.ee)\//i.test(r))
      location.replace("../shop.html#p=" + m[1]);
  } catch (e) {}
})();
