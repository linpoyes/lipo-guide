// 防點擊劫持（弱掃 2026-12-01）：GitHub Pages 不能設 X-Frame-Options／frame-ancestors，網頁被別人用 iframe 包起來就跳出來（跳不出就整頁隱藏）
if (window.top !== window.self) { document.documentElement.style.display = "none"; try { window.top.location.replace(window.location.href); } catch (e) {} } // Chrome 會擋 iframe 改上層網址，所以先整頁隱藏
// 賣場前台 shop.html 與後台 admin.html 共用：後端呼叫、計價、媒體網址。
// 計價邏輯必須跟 gas/Code.gs 的 unitPrice_／quote_ 一致——前端只是預覽，成交金額一律以後端為準。

// 2027-01-02 使用者：哪個穩就用哪個 → 主後端＝Workspace 付費專案（1-02 使用者：已付費就用它），備援＝Gmail 專案（兩邊程式同版、資料同一個資料庫）。
// 主後端回「系統維護中」（額度用完）或連不上時，自動改打備援並記在 sessionStorage（同一次開啟期間都走備援）
const API_A = "https://script.google.com/macros/s/AKfycbxP2DBVCbbuRwotj83_yuENcmueyP3XxsemnDVqsqSAI5sueNiLHPTHZnW4_BGDnGVv/exec";
const API_B = "https://script.google.com/macros/s/AKfycbxtUHvT661QSFsB8ACP0QSMq-8PCR9GIxFzXRFzArl4vswAy2YBd5ZbaSIrfGtcKls/exec";
let API = (() => { try { return sessionStorage.getItem("cp-api-b2") ? API_B : API_A; } catch (e) { return API_A; } })();
function apiFailover() { if (API === API_B) return false; API = API_B; try { sessionStorage.setItem("cp-api-b2", "1"); } catch (e) {} return true; }

const CATEGORIES = [
  ["battery", "鋰電池"], ["car", "遙控車"], ["parts", "改裝配件"], ["wheel", "輪胎輪框"], ["motor", "馬達電變"],
  ["radio", "遙控器"], ["tool", "工具周邊"], ["body", "車殼外觀"], ["charger", "充電設備"], ["fun", "趣味模型"], // 12-31 機械仿生獸等非遙控趣味商品
];
const catName = id => (CATEGORIES.find(c => c[0] === id) || [, "其他"])[1];

// Apps Script /exec 會間歇回 404 或 HTML（冷啟動、併發），所以：
// 一定要解析得出 JSON 才算成功；tries > 1 只給冪等的動作用。
// 12-29 使用者：額度爆了客人按不下去 → 後端回「系統維護中…」時，頁面頂端固定一條維護公告（瀏覽商品照常，下單／登入暫停）
function cpMaint(msg) {
  if (document.getElementById("cpMaint")) return;
  const d = document.createElement("div"); d.id = "cpMaint"; d.setAttribute("role", "alert");
  d.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:9999;background:#C9362C;color:#fff;font:700 15px/1.4 -apple-system,'PingFang TC',sans-serif;padding:calc(10px + env(safe-area-inset-top)) 16px 10px;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.25)";
  // 2027-01-01 審查：橫幅會蓋住頁首購物車與會員鈕 → 可關閉；用語專業
  d.innerHTML = '<span></span><button type="button" aria-label="關閉" style="margin-left:10px;background:none;border:1px solid rgba(255,255,255,.7);color:#fff;border-radius:8px;font:inherit;padding:2px 10px">關閉</button>';
  d.firstChild.textContent = String(msg).replace(/\s*🙏/g, "") + "　商品可照常瀏覽、加入購物車，恢復後即可結帳"; d.lastChild.onclick = () => d.remove(); document.body.appendChild(d);
}
async function api(body, {tries = 1, timeout} = {}) {
  // 12-10：Apps Script 會隨機卡住不回應（正常 2–4 秒）。可重試的請求每次最多等 25 秒就重來，不要卡 60 秒；呼叫端有指定 timeout（如儀表板）照指定
  if (!timeout) timeout = tries > 1 ? 25000 : 60000;
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
      const res = body
        ? await fetch(API, {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "text/plain;charset=utf-8"}, signal: ctl.signal})
        : await fetch(API + "?action=catalog&_=" + Date.now(), {signal: ctl.signal});
      clearTimeout(t);
      const data = JSON.parse(await res.text());
      if (data.ok === false && data.error) { if (/^系統維護中/.test(data.error)) { if (apiFailover()) { i--; continue; } cpMaint(data.error); } const e = new Error(data.error); e.server = true; throw e; }
      return data;
    } catch (e) {
      last = e;
      if (e.server) throw e;
      if (i < tries - 1) await new Promise(r => setTimeout(r, 800 * (i + 1)));
      else if (e.name !== "AbortError" && apiFailover()) { i--; } // 主後端完全連不上（不是逾時）→ 改打備援再試一次
    }
  }
  throw new Error(last && last.name === "AbortError" ? "連線逾時，請再試一次" : "連線失敗，請再試一次");
}

// 型錄快照（2026-12-03 資料庫遷移）：賣場直接向 Supabase 讀後端整理好的型錄（catalog_snapshot），不必等 Apps Script 冷啟動。
// 公開金鑰（publishable）只讀得到這張快照的公開列，訂單、會員、成本一律讀不到（RLS）。
// 後端還在用試算表時沒有快照 → 照舊向 Apps Script 要；快照標記 dirty（剛有人下單）或超過 2 小時 → 先用快照畫、背景向 Apps Script 要新的。
const SB_URL = "https://flbeejzexavjescmonlr.supabase.co", SB_KEY = "sb_publishable_pbrbuuIN3voI3yRkV-Ixhg_vuzsM5nR", SB_SNAP = "list";
async function sbSnap(id, timeout = 8000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(SB_URL + "/rest/v1/catalog_snapshot?select=body,built_at,dirty&id=eq." + id, {headers: {apikey: SB_KEY}, signal: ctl.signal});
    if (!r.ok) return null;
    const a = await r.json(); return a && a[0] && a[0].body ? a[0] : null;
  } catch (e) { return null; } finally { clearTimeout(t); }
}
async function loadCatalog(opt = {}) {
  const early = window.__snapP; window.__snapP = null; // shop.html <head> 已先發出的請求
  const s = early ? await early : await sbSnap(SB_SNAP);
  if (s && Array.isArray(s.body.products)) {
    const d = s.body, at = Date.parse(s.built_at) || 0;
    if (d.reviewsSplit) { // 評價很多時另存：先給空陣列，背景補上
      d.products.forEach(p => { if (!p.reviews) p.reviews = []; });
      delete d.reviewsSplit;
      sbSnap(SB_SNAP.replace("list", "reviews")).then(r => { const rv = (r && r.body) || {}; d.products.forEach(p => { if (rv[p.id]) p.reviews = rv[p.id]; }); }).catch(() => {});
    }
    d.stale = !!s.dirty || Date.now() - at > 2 * 3600000;
    return d;
  }
  return api(null, opt);
}

const money = n => (Math.round(n) < 0 ? "−$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US"); // 12-27：負數顯示 −$6,740（原本 $-6,740）

// 限時特價（2026-11-30）：salePrice 在 saleStart～saleEnd（台北時間 yyyy-MM-dd HH:mm）之間生效，與後端 onSale_ 一致
const tpe = s => s ? Date.parse(String(s).replace(" ", "T") + (String(s).length <= 16 ? ":00" : "") + "+08:00") || 0 : 0;
const onSale = (p, now = Date.now()) => p.salePrice > 0 && p.salePrice < p.price && (!p.saleStart || now >= tpe(p.saleStart)) && (!p.saleEnd || now < tpe(p.saleEnd));
const effPrice = p => onSale(p) ? p.salePrice : p.price;
function unitPrice(p, qty) {
  let u = effPrice(p);
  for (const t of p.tiers || []) if (qty >= t.qty && t.price > 0 && t.price < u) u = t.price;
  return u;
}

// 尺寸等級（2026-11-30 使用者：小件 7-11、大件黑貓，不量尺寸）：存在 cvsOk／cvsPer（一個 7-11 包裹可放幾件）
// 小＝6 件、中＝3 件、大＝1 件、特大＝限黑貓；購物車依占比加總，超過一個包裹只能黑貓
// P＝配件（12-22 使用者：一個 7-11 包裹可放 30 個配件，大件配件也一樣）；B＝7-11 120cm 大材積（12-19）
// 12-23 使用者：大件用賣貨便會超材被退／被罰、7-11 大材積要 $125 先匯款 → 不再用大材積，裝不進賣貨便的一律「特大」走郵局 $80
// D＝一件分兩包（12-23 使用者：1/24 拖車一組裝不進一個賣貨便 → 拖車頭、拖板各一包，cvsPer＝-2）
const SIZES = [["P", "配件", 30], ["S", "小", 6], ["M", "中", 3], ["L", "大", 1], ["D", "大・分兩包", -2], ["X", "特大", 0]];
const SPLIT2 = [["拖車頭", 2], ["拖板", 1]]; // 與後端 Code.gs SPLIT2 一致：分包名稱與價格比例
const sizeOf = p => !p.cvsOk || p.cvsBig ? "X" : p.cvsPer < 0 ? "D" : p.cvsPer >= 30 ? "P" : !p.cvsPer || p.cvsPer >= 6 ? "S" : p.cvsPer >= 3 ? "M" : "L";
const sizeName = p => SIZES.find(s => s[0] === sizeOf(p))[1];

// 折數顯示：單價 / 原價 → 9 折、85 折
function zhe(part, whole) {
  if (!whole || part >= whole) return "";
  const r = Math.round(part / whole * 100);
  return (r % 10 === 0 ? r / 10 : r) + " 折";
}

// 媒體：後台上傳存 "drive:<fileId>"，也可直接貼網址（mp4／圖片／YouTube）
function imgUrl(src, w = 800) {
  if (!src) return "";
  if (src.startsWith("drive:")) return `https://lh3.googleusercontent.com/d/${src.slice(6)}=w${w}`;
  // 放在網站上的商品圖（2026-12-01）：列表、縮圖用 640px 小圖（media/<資料夾>/s/），商品頁大圖才用原圖
  const m = src.match(/^(media\/(?:wnf|u)\/)([^/]+\.jpg)$/); // u＝後台上傳（2026-12-03 起圖片直接存網站，附 640px 小圖）
  if (m && w <= 700) return m[1] + "s/" + m[2];
  return src;
}
function videoInfo(src) {
  if (!src) return null;
  const yt = src.match(/(?:youtube\.com\/(?:shorts\/|watch\?v=|embed\/)|youtu\.be\/)([\w-]{11})/);
  if (yt) return {kind: "youtube", id: yt[1], thumb: `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg`};
  // Instagram Reels／貼文（2026-11-09：老闆的 IG @haolaba）：用 IG 官方嵌入播放；封面放 media/ig/<代碼>.jpg（後台可另傳封面）
  const ig = src.match(/instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p)\/([\w-]+)/);
  if (ig) return {kind: "instagram", id: ig[1], url: `https://www.instagram.com/reel/${ig[1]}/embed/`, link: `https://www.instagram.com/reel/${ig[1]}/`, thumb: `media/ig/${ig[1]}.jpg`};
  if (/^media\//.test(src)) return {kind: "file", url: src}; // 後台上傳的影片：存在網站 repo，同網域直接播
  if (src.startsWith("drive:")) {
    const id = src.slice(6);
    // 直連檔案（支援分段讀取，<video> 可直接播）；/preview 是 Drive 播放器，只在直連失敗時退回
    return {kind: "drive", id, url: `https://drive.usercontent.google.com/download?id=${id}&export=download`,
            preview: `https://drive.google.com/file/d/${id}/preview`, thumb: `https://lh3.googleusercontent.com/d/${id}=w600`};
  }
  return {kind: "file", url: src};
}

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
// 12-21 使用者：App 登入後一直要重登入 → 疑似儲存空間滿（iOS 每個網站約 5MB，型錄＋後台快取很大），登入權杖寫不進去、下次開 App 就沒了。
// 寫入失敗時先清掉可重建的大快取（型錄、後台資料、儀表板、商品草稿）再重試一次；後台載入時也會先清。
const LS_BIG = k => /^cp-(catalog\d*|adm-all|dash-\d+|pdraft-.*|alstate)$/.test(k);
const lsFree = keep => { try { Object.keys(localStorage).forEach(x => { if (x !== keep && LS_BIG(x)) localStorage.removeItem(x); }); } catch (e) {} };
const lsSet = (k, v) => { const s = JSON.stringify(v); try { localStorage.setItem(k, s); } catch (e) { lsFree(k); try { localStorage.setItem(k, s); } catch (e2) {} }
  if (LS_NATIVE.includes(k)) try { const kv = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KV; if (kv) kv.set({key: k, value: v ? s : ""}).catch(() => {}); } catch (e) {} };
// 12-21 使用者：App 重開後一直要重新登入 → iOS App 內的 localStorage 重開後會不見；登入權杖另存一份在原生 UserDefaults（App 的 KVPlugin），開啟時若網頁那份不見就還原
const LS_NATIVE = ["cp-admin", "cp-mem"];
async function lsRestore() {
  const kv = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KV; if (!kv) return false; let got = false;
  for (const k of LS_NATIVE) { try { const cur = localStorage.getItem(k); if (cur && cur !== '""' && cur !== "null") continue;
    const r = await Promise.race([kv.get({key: k}), new Promise(res => setTimeout(() => res(null), 1500))]); if (r && r.value) { localStorage.setItem(k, r.value); got = true; } } catch (e) {} }
  return got;
}

/* ── App 推播（12-22）──
   外掛一律從 window.Capacitor.Plugins 取：registerPlugin 的代理呼叫不到原生、Promise 停住不 reject（排班表 2026-09 踩過兩次）。
   點通知：App 可能是被通知喚醒（先開賣場首頁），所以兩頁都要接，再導到後台那一頁。 */
const cpPushP = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications) || null;
(function () {
  const P = cpPushP(); if (!P) return;
  try { P.addListener("pushNotificationActionPerformed", a => {
    const u = String(((a && a.notification && a.notification.data) || {}).url || "admin.html"); if (!/^admin\.html(#[\w=:%.-]*)?$/.test(u)) return;
    if (/admin\.html$/.test(location.pathname) && typeof openFromHash === "function") { history.replaceState(null, "", u); openFromHash(); } else location.href = u;
  }); } catch (e) {}
})();
// 取得裝置代碼。每段等待都有自己的逾時與理由；逾時只回覆呼叫端、監聽器繼續掛著（Apple 第一次發代碼可能要十幾秒）
let cpPushTok = "", cpPushWait = [], cpPushOn = false;
function cpPushToken(timeout = 20000) {
  const P = cpPushP(); if (!P) return Promise.resolve({err: "noplugin"});
  if (cpPushTok) return Promise.resolve({token: cpPushTok});
  return new Promise(async res => {
    cpPushWait.push(res); setTimeout(() => res({err: "regtimeout"}), timeout);
    if (!cpPushOn) { cpPushOn = true;
      P.addListener("registration", t => { cpPushTok = t.value; cpPushWait.splice(0).forEach(f => f({token: t.value})); });
      P.addListener("registrationError", () => cpPushWait.splice(0).forEach(f => f({err: "regerror"}))); }
    try {
      let st = await Promise.race([P.checkPermissions(), new Promise(r => setTimeout(() => r(null), 4000))]);
      if (!st) return res({err: "permtimeout"});
      if (/^prompt/.test(st.receive)) st = await Promise.race([P.requestPermissions(), new Promise(r => setTimeout(() => r(null), 60000))]);
      if (!st) return res({err: "asktimeout"});
      if (st.receive !== "granted") return res({err: "denied"});
      await Promise.race([P.register(), new Promise(r => setTimeout(r, 4000))]);
    } catch (e) { res({err: "register"}); }
  });
}

// 按鈕在等待時變灰、擋連點（使用者的固定要求）
async function busy(btn, fn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true; btn.setAttribute("aria-busy", "true");
  try { return await fn(); } finally { btn.disabled = false; btn.removeAttribute("aria-busy"); }
}

// 自動換新版（同 index.html）：手機與 LINE 內建瀏覽器會暫存舊頁面，開頁時不經快取比對線上 build，不同就重載一次。
// 12-27：iOS App 常駐背景好幾天都不會重開頁 → 使用者一直看到舊版（出貨人重複列出拉霸豪）。回到前景時也檢查（最多每分鐘一次）；
//        正在打字或開著後台視窗就先不換，避免打一半的資料不見
let cpBuildAt = 0;
// 12-31 真因：LINE 登入回來時 shop.html 會先把 ?code 從網址清掉並送出登入請求，這裡的換版檢查晚一步回來就整頁重載 → 登入請求被中斷、code 也沒了（客人拿到舊快取頁時必中）。
//   → 網址帶登入參數的那次開頁不換版；登入進行中（cpLoginBusy）也不換
const CP_BOOT_LOGIN = /[?&](code|liff\.state|liffClientId)=/.test(location.search);
async function cpBuildCheck(resume) {
  try {
    const mine = (document.querySelector('meta[name="build"]') || {}).content;
    if (!mine || (resume && Date.now() - cpBuildAt < 60000)) return; cpBuildAt = Date.now();
    if ((!resume && CP_BOOT_LOGIN) || window.cpLoginBusy) return;
    const res = await fetch(location.pathname + "?_=" + Date.now(), {cache: "no-store"});
    const live = ((await res.text()).match(/<meta name="build" content="(\d+)"/) || [])[1];
    if (!live || live === mine || window.cpLoginBusy) return;
    if (resume) { const a = document.activeElement; if ((a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || document.querySelector("#modal.open")) return; }
    const k = "cp-reload-" + location.pathname + live;
    if (sessionStorage.getItem(k)) return;
    sessionStorage.setItem(k, "1");
    // 12-31：原本換網址時把 ?code&state 丟掉 → LINE 登入回來剛好遇到新版本（部署後 10 分鐘內，舊頁面還在快取）就登入失敗。保留原本所有參數，只換 v
    const q = new URLSearchParams(location.search); q.set("v", live);
    location.replace(location.pathname + "?" + q.toString() + location.hash);
  } catch (e) {}
}
cpBuildCheck(false);
document.addEventListener("visibilitychange", () => { if (!document.hidden) cpBuildCheck(true); });

// （2026-12-03 安全審查：圖片已全部自架在 media/，移除雲端硬碟 lh3 失敗改走 drive.google.com 縮圖的重試）

// 賣場公告彈窗（2026-11-30 照欣瀚賣場的做法）：圖片＋標題＋內文（**粗體**），8 秒自動關（客人碰到或捲動就不關），
// 底部「今日不再顯示」「確認」。同一則公告按過「今日不再顯示」當天不再跳；內容改了會再跳。後台預覽傳 preview:true（不自動關、不記錄）。
function noticePopup(n, {preview = false, onClose} = {}) {
  const title = String(n.title || "").trim(), text = String(n.text || "").trim(), img = String(n.img || "").trim();
  if (!title && !text && !img) return;
  const KEY = "cp-notice-hide", sig = title + "|" + text + "|" + img, today = new Date().toLocaleDateString("sv-SE");
  if (!preview) { try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); if (v && v.date === today && v.sig === sig) return; } catch (e) {} }
  if (document.getElementById("noticePop")) return;
  if (!document.getElementById("noticeCss")) { const st = document.createElement("style"); st.id = "noticeCss"; st.textContent = `
.npop2{position:fixed;inset:0;z-index:90;background:rgba(20,18,16,.58);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;padding:16px;transition:opacity .2s}
.npop2 .nc{position:relative;width:100%;max-width:460px;max-height:88vh;display:flex;flex-direction:column;background:var(--card,#fff);color:var(--text,#222);border-radius:16px;overflow:hidden;box-shadow:0 24px 70px rgba(0,0,0,.35);transition:opacity .2s,transform .2s}
.npop2 .nx{position:absolute;top:12px;right:12px;z-index:2;width:44px;height:44px;border-radius:50%;border:0;background:rgba(0,0,0,.5);color:#fff;font-size:22px;line-height:1}
.npop2 .nb{overflow-y:auto;-webkit-overflow-scrolling:touch}.npop2 .nb img{display:block;width:100%;height:auto}
.npop2 .nt{padding:24px 24px 26px;text-align:center}.npop2 .nt.ntnoimg{padding:44px 26px 30px}
.npop2 .nt h3{margin:0 0 12px;font-size:21px;line-height:1.4;text-wrap:balance}.npop2 .nt h3:last-child{margin:0}
.npop2 .nt p{margin:0;font-size:16px;line-height:1.85;white-space:pre-wrap;text-wrap:pretty;color:var(--dim,#555)}.npop2 .nt p b{color:var(--text,#222)}
.npop2 .nf{display:flex;justify-content:space-between;gap:12px;padding:12px 16px;border-top:1px solid var(--line,#e5e5e5);flex-shrink:0}
.npop2 .nf button{border-radius:10px;padding:11px 18px;font-size:15px;font-weight:700;white-space:nowrap}
.npop2 .nf .h{background:transparent;color:var(--dim,#555);border:1px solid var(--line,#ddd)}.npop2 .nf .ok{background:var(--red,#C9362C);color:#fff;border:0;padding:11px 26px}`; document.head.appendChild(st); }
  const esc2 = v => String(v).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
  const rich = t => esc2(t).replace(/\*\*([^*\n][^*]*?)\*\*/g, "<b>$1</b>").replace(/\*\*/g, "");
  const d = document.createElement("div"); d.id = "noticePop"; d.className = "npop2";
  d.innerHTML = `<div class="nc" role="dialog" aria-modal="true" aria-label="${esc2(title || "公告")}"><button class="nx" data-nc aria-label="關閉">×</button>
    <div class="nb">${img ? `<img src="${esc2(imgUrl(img, 1200))}" alt="">` : ""}${title || text ? `<div class="nt${img ? "" : " ntnoimg"}">${title ? `<h3>${esc2(title)}</h3>` : ""}${text ? `<p>${rich(text)}</p>` : ""}</div>` : ""}</div>
    <div class="nf"><button class="h" data-nh>今日不再顯示</button><button class="ok" data-nc>確認</button></div></div>`;
  document.body.appendChild(d);
  let t = null;
  const done = hide => { clearTimeout(t); if (hide && !preview) try { localStorage.setItem(KEY, JSON.stringify({date: today, sig})); } catch (e) {}
    d.style.opacity = 0; setTimeout(() => { d.remove(); if (onClose) onClose(); }, 200); };
  if (!preview) t = setTimeout(() => done(false), 8000);
  const hold = () => clearTimeout(t);
  const card = d.querySelector(".nc"); ["pointerdown", "touchstart", "wheel"].forEach(ev => card.addEventListener(ev, hold, {passive: true})); d.querySelector(".nb").addEventListener("scroll", hold, {passive: true});
  d.onclick = e => { if (e.target.closest("[data-nh]")) return done(true); if (e.target === d || e.target.closest("[data-nc]")) done(false); };
}

// 載入中動畫（2026-11-30 使用者：「所有的載入中都換掉」）：徽章在紅日上浮動＋三顆朱紅點，賣場與後台共用；
// cpLoader("文字")＝區塊版，cpLoader("文字", true)＝行內小版（試算、計數這類一行的地方）。CSS 第一次呼叫時注入。
function cpLoader(text = "載入中", inline = false) {
  if (!document.getElementById("cplCss")) { const st = document.createElement("style"); st.id = "cplCss"; st.textContent = `
.cpl{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:28px 10px;color:var(--dim,#777);font-weight:800;font-size:14px;letter-spacing:.06em;grid-column:1/-1}
.cpl-ic{position:relative;width:64px;height:64px;margin:18px 0 8px}
.cpl-ic img{position:relative;width:64px;height:64px;border-radius:16px;box-shadow:0 6px 18px rgba(0,0,0,.25);animation:cplBob 1.6s ease-in-out infinite}
.cpl-sun{position:absolute;inset:-14px;border-radius:50%;background:radial-gradient(circle,rgba(215,38,30,.55) 0 45%,rgba(215,38,30,.18) 46% 66%,transparent 67%);animation:cplSun 1.6s ease-in-out infinite}
.cpl-sun::after{content:"";position:absolute;inset:-4px;border-radius:50%;border:2px dashed rgba(215,38,30,.55);animation:cplSpin 6s linear infinite}
.cpl-dots{display:flex;gap:5px}.cpl-dots i{width:7px;height:7px;border-radius:50%;background:#D7261E;animation:cplDot 1s ease-in-out infinite}
.cpl-dots i:nth-child(2){animation-delay:.15s}.cpl-dots i:nth-child(3){animation-delay:.3s}
.cpl.in{flex-direction:row;display:inline-flex;padding:0;gap:8px;font-size:inherit;vertical-align:middle}
.cpl.in .cpl-ic{width:20px;height:20px;margin:6px}.cpl.in .cpl-ic img{width:20px;height:20px;border-radius:6px;box-shadow:none}.cpl.in .cpl-sun{inset:-5px}.cpl.in .cpl-sun::after{border-width:1.5px}
@keyframes cplBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}
@keyframes cplSun{0%,100%{transform:scale(.9);opacity:.75}50%{transform:scale(1.06);opacity:1}}
@keyframes cplSpin{to{transform:rotate(360deg)}}
@keyframes cplDot{0%,80%,100%{transform:translateY(0);opacity:.35}40%{transform:translateY(-6px);opacity:1}}
@media (prefers-reduced-motion:reduce){.cpl *,.cpl *::after{animation:none!important}}`; (document.head || document.documentElement).appendChild(st); }
  const t = String(text).replace(/[&<>]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;"}[c]));
  return `<div class="cpl${inline ? " in" : ""}" role="status" aria-live="polite"><div class="cpl-ic"><span class="cpl-sun"></span><img src="badge.png?v=1" alt=""></div><b>${t}</b>${inline ? "" : '<span class="cpl-dots"><i></i><i></i><i></i></span>'}</div>`;
}

/* ── FB 廣告追蹤像素（Meta Pixel，2026-12-03，預設關閉）──
   後台「設定 → 賣場 → 行銷追蹤」填像素 ID（catalog.settings.fbPixelId）才會載入；空白＝完全不載入、不送任何資料。
   不寫 inline 程式（CSP 以雜湊放行 inline），所以 fbq 的初始化放在這個外部檔。自動化瀏覽器與登入過後台的裝置不載入（同 track.js）。
   事件：PageView、ViewContent（商品）、AddToCart、InitiateCheckout、Purchase（value／currency TWD／content_ids）。 */
let cpPxOn = false;
function cpPixel() {} // 12-11 安全審查：不再從 connect.facebook.net 載入外部程式；要恢復需重新評估並改 tools/csp.py
function cpPx(ev, data) { if (cpPxOn && window.fbq) try { fbq("track", ev, Object.assign({currency: "TWD"}, data || {})); } catch (e) {} }
