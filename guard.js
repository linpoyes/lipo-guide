// 防點擊劫持（2026-12-03 安全審查，同 shop-core.js 開頭）：GitHub Pages 不能設 X-Frame-Options／frame-ancestors，
// 頁面被別人用 iframe 包起來就整頁隱藏再嘗試跳出（Chrome 會擋 iframe 改上層網址，所以先隱藏）。給沒有載入 shop-core.js 的頁面用。
if (window.top !== window.self) { document.documentElement.style.display = "none"; try { window.top.location.replace(window.location.href); } catch (e) {} }
