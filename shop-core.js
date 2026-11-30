// 賣場前台 shop.html 與後台 admin.html 共用：後端呼叫、計價、媒體網址。
// 計價邏輯必須跟 gas/Code.gs 的 unitPrice_／quote_ 一致——前端只是預覽，成交金額一律以後端為準。

const API = "https://script.google.com/macros/s/AKfycbxtUHvT661QSFsB8ACP0QSMq-8PCR9GIxFzXRFzArl4vswAy2YBd5ZbaSIrfGtcKls/exec";

const CATEGORIES = [
  ["battery", "鋰電池"], ["car", "遙控車"], ["parts", "改裝配件"], ["wheel", "輪胎輪框"], ["motor", "馬達電變"],
  ["radio", "遙控器"], ["tool", "工具周邊"], ["body", "車殼外觀"], ["charger", "充電設備"],
];
const catName = id => (CATEGORIES.find(c => c[0] === id) || [, "其他"])[1];

// Apps Script /exec 會間歇回 404 或 HTML（冷啟動、併發），所以：
// 一定要解析得出 JSON 才算成功；tries > 1 只給冪等的動作用。
async function api(body, {tries = 1, timeout = 60000} = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
      const res = body
        ? await fetch(API, {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "text/plain;charset=utf-8"}, signal: ctl.signal})
        : await fetch(API + "?action=catalog&_=" + Date.now(), {signal: ctl.signal});
      clearTimeout(t);
      const data = JSON.parse(await res.text());
      if (data.ok === false && data.error) { const e = new Error(data.error); e.server = true; throw e; }
      return data;
    } catch (e) {
      last = e;
      if (e.server) throw e;
      if (i < tries - 1) await new Promise(r => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw new Error(last && last.name === "AbortError" ? "連線逾時，請再試一次" : "連線失敗，請再試一次");
}

const money = n => "$" + Math.round(n).toLocaleString("en-US");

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
const SIZES = [["S", "小", 6], ["M", "中", 3], ["L", "大", 1], ["X", "特大", 0]];
const sizeOf = p => !p.cvsOk ? "X" : !p.cvsPer || p.cvsPer >= 6 ? "S" : p.cvsPer >= 3 ? "M" : "L";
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
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

// 按鈕在等待時變灰、擋連點（使用者的固定要求）
async function busy(btn, fn) {
  if (!btn || btn.disabled) return;
  btn.disabled = true; btn.setAttribute("aria-busy", "true");
  try { return await fn(); } finally { btn.disabled = false; btn.removeAttribute("aria-busy"); }
}

// 自動換新版（同 index.html）：手機與 LINE 內建瀏覽器會暫存舊頁面，開頁時不經快取比對線上 build，不同就重載一次。
(async () => {
  try {
    const mine = (document.querySelector('meta[name="build"]') || {}).content;
    if (!mine) return;
    const res = await fetch(location.pathname + "?_=" + Date.now(), {cache: "no-store"});
    const live = ((await res.text()).match(/<meta name="build" content="(\d+)"/) || [])[1];
    if (!live || live === mine) return;
    const k = "cp-reload-" + location.pathname + live;
    if (sessionStorage.getItem(k)) return;
    sessionStorage.setItem(k, "1");
    location.replace(location.pathname + "?v=" + live + location.hash);
  } catch (e) {}
})();

// 雲端硬碟圖片偶爾載入失敗（lh3 一次抓太多張會被擋）：失敗就改走 Drive 縮圖網址重試一次
document.addEventListener("error", e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || img.dataset.retry) return;
  const m = img.src.match(/lh3\.googleusercontent\.com\/d\/([\w-]+)=w(\d+)/);
  if (!m) return;
  img.dataset.retry = "1";
  img.src = `https://drive.google.com/thumbnail?id=${m[1]}&sz=w${m[2]}`;
}, true);
