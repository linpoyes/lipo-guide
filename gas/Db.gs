/**
 * 資料存取層（2026-12-03 資料庫遷移：Google 試算表 → Supabase Postgres）
 *
 * 同一套程式可以跑兩種後端，切換只要改指令碼屬性，不必重新部署：
 *   DB_BACKEND = sheets（預設、沒設也是）｜supabase
 * 正式部署讀 DB_BACKEND；測試部署（DEPLOY_ENV = "staging"，由 supabase/deploy_staging.py 部署時替換）
 * 一律用 Supabase，除非測試屬性 STG_DB_BACKEND = sheets（此時只讀寫 STG_SHEET_ID 那份試算表副本）。
 *
 * 程式其他地方只透過下面這幾個函式碰資料，兩種後端行為一致：
 *   rows_(k)                     整張表（每列都是字串，跟試算表 "@" 純文字格式讀出來一樣）
 *   rowsBy_(k, col, vals)        依某欄等於某些值取列（Supabase 只查需要的列）
 *   upsert_(k, keyCol, obj)      依主鍵寫入（只寫 obj 有給的欄位，其餘保留）
 *   remove_(k, keyCol, key)      刪除
 *   setCell_(k, row, col, value) 改一格（原本 sheet.getRange(r._row, col).setValue）
 *   appendRows_(k, arrays)       追加多列（流量、操作紀錄、物流紀錄、採購匯入）
 *   trafficAppend_／trafficWindow_／trafficPurge_／auditRecent_
 *
 * 金鑰：SUPABASE_URL、SUPABASE_SERVICE_KEY 只存指令碼屬性（維運 op maint act=dbConfig 設定），不進 repo。
 * Supabase 那邊全表 RLS、沒有 policy；只有 service key（這支程式）讀寫得到。賣場只讀得到 catalog_snapshot 的公開列。
 */
const DEPLOY_ENV = "production";
const IS_STG_ = DEPLOY_ENV === "staging";
// 由 supabase/gen_schema.py 產生：n＝numeric、j＝json，其餘 text
const DB_TYPES = {"kv":{},"msess":{"exp":"n"},"products":{"price":"n","listPrice":"n","images":"j","tiers":"j","stock":"n","sort":"n","commission":"n","cvsPer":"n","homePer":"n","weight":"n","cost":"n","salePrice":"n","i18n":"j"},"videos":{"sort":"n"},"codes":{"value":"n","minSpend":"n","limit":"n","used":"n"},"orders":{"items":"j","subtotal":"n","tierSaving":"n","codeDiscount":"n","shipping":"n","total":"n","packages":"n","payFee":"n","pointsUsed":"n","shipments":"j","bundleDiscount":"n","refPts":"n","refNewPts":"n","invInfo":"j","cashIn":"n"},"settings":{},"traffic":{"n":"n"},"linestats":{"followers":"n","reach":"n","blocks":"n","delivery":"j"},"fbstats":{"follows":"n","newFollows":"n","reach":"n","views":"n","engage":"n","pageViews":"n"},"fbposts":{"reach":"n","views":"n","clicks":"n","reacts":"n"},"members":{"logins":"n"},"expenses":{"amount":"n"},"withdrawals":{"amount":"n"},"devices":{},"purchases":{"qty":"n","unitCost":"n","arrivals":"j"},"logilog":{},"audit":{},"restock":{},"carts":{"items":"j"},"reviews":{"stars":"n"},"pushes":{"count":"n"},"invmoves":{"delta":"n","after":"n"},"stocktakes":{"lines":"j"},"posdays":{"float":"n","cashNet":"n","mobileNet":"n","count":"n","expected":"n","counted":"n","diff":"n"}};
const DB_KEYS = {"kv":"k","msess":"id","products":"id","videos":"id","codes":"code","orders":"orderNo","settings":"key","traffic":null,"linestats":"date","fbstats":"date","fbposts":"id","members":"uid","expenses":"id","withdrawals":"id","devices":"token","purchases":"id","logilog":null,"audit":null,"restock":"id","carts":"uid","reviews":"id","pushes":"id","invmoves":"id","stocktakes":"id","posdays":"date"};
const CAT_KEY_ = "catalogJson27"; // 型錄 CacheService 鍵（改 catalog_ 輸出格式時換鍵）

/* ───────────── 服務包裝：測試部署不可影響正式部署 ─────────────
   指令碼屬性、快取是兩個部署共用的。測試部署寫入一律加前綴（屬性 STG_、快取 stg:），讀取先看前綴、沒有再看正式值；
   對外送出的東西（LINE 推播、FB 發文、GitHub commit、綠界建單）在測試部署一律攔下來只記錄，不會傳給客人。 */
const STG_DEL_ = "\u0000del";
let PROPS_W_ = null;
function PROPS_() {
  const real = PropertiesService.getScriptProperties();
  if (!IS_STG_) return real;
  if (PROPS_W_) return PROPS_W_;
  const w = {
    getProperty: k => { const v = real.getProperty("STG_" + k); return v === STG_DEL_ ? null : v !== null ? v : real.getProperty(k); },
    setProperty: (k, v) => { real.setProperty("STG_" + k, String(v)); return w; },
    deleteProperty: k => { if (real.getProperty(k) !== null) real.setProperty("STG_" + k, STG_DEL_); else real.deleteProperty("STG_" + k); return w; },
    getProperties: () => {
      const all = real.getProperties(), out = {};
      Object.keys(all).forEach(k => { if (k.indexOf("STG_") !== 0) out[k] = all[k]; });
      Object.keys(all).forEach(k => { if (k.indexOf("STG_") !== 0) return; const kk = k.slice(4); if (all[k] === STG_DEL_) delete out[kk]; else out[kk] = all[k]; });
      return out;
    },
  };
  return PROPS_W_ = w;
}
function CACHE_() {
  const c = CacheService.getScriptCache();
  if (!IS_STG_) return c;
  return { get: k => c.get("stg:" + k), remove: k => c.remove("stg:" + k), put: (k, v, t) => t === undefined ? c.put("stg:" + k, v) : c.put("stg:" + k, v, t) };
}
// 取得鎖之後清掉本次執行的讀取快取：鎖內「上鎖重讀」一定要讀到最新資料（防重複下單、重複付款處理）
// （設定表除外：鎖內的判斷不看設定，少讀一次）
function LOCK_() {
  const l = LockService.getScriptLock(), flush = () => { const s = DBC_.settings; dbFlush_(); if (s) DBC_.settings = s; };
  return { waitLock: ms => { l.waitLock(ms); flush(); }, tryLock: ms => { const ok = l.tryLock(ms); if (ok) flush(); return ok; }, releaseLock: () => l.releaseLock(), hasLock: () => l.hasLock() };
}
const STG_BLOCK_ = /api\.line\.me\/v2\/bot\/(message|richmenu|user)|api-data\.line\.me|api\.line\.me\/liff\/|api\.github\.com|graph\.facebook\.com|ecpay\.com\.tw\/(Express|Cashier\/AioCheckOut)|functions\/v1\/apns/;
// 12-28 額度事故：每次 UrlFetch 記一筆（台北日期），後台「系統狀態」與燈號顯示；Apps Script 一般帳號每日上限約 2 萬次；12-30 起 Workspace 帳號 10 萬次（UF_LIMIT 指令碼屬性）
const UF_LIMIT = Number(PropertiesService.getScriptProperties().getProperty("UF_LIMIT")) || 20000; // 12-30 Workspace 帳號設 100000
let CUR_ACT_ = "?"; // 12-29：額度依功能統計（ufa:HH 快取），找出誰在吃額度
function ufCount_(n) { try { const c = CacheService.getScriptCache(), k = "uf:" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd"), v = (Number(c.get(k)) || 0) + (n || 1); c.put(k, String(v), 172800);
  try { const hk = "ufa:" + Utilities.formatDate(new Date(), "Asia/Taipei", "HH"), h = json_(c.get(hk), {}); h[CUR_ACT_] = (h[CUR_ACT_] || 0) + (n || 1); c.put(hk, JSON.stringify(h), 90000); } catch (e) {}
  if (v >= UF_LIMIT * 0.8 && !c.get(k + ":warn")) { c.put(k + ":warn", "1", 86400); try { appPush_("alert", "系統額度快用完", "今天對外連線已用 " + v + "／" + UF_LIMIT + "，用完後下單與後台會停擺到隔天", "admin.html"); } catch (e) {} } } catch (e) {} }
function ufToday_() { try { return Number(CacheService.getScriptCache().get("uf:" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd"))) || 0; } catch (e) { return 0; } }
const UF_ = {
  fetch: (url, opt) => {
    const m = String((opt && opt.method) || "get").toLowerCase();
    if (IS_STG_ && m !== "get" && STG_BLOCK_.test(String(url))) { // 測試部署：寫入型外部呼叫只記錄、不送出
      try {
        const c = CACHE_(), list = json_(c.get("blocked"), []);
        list.unshift({ at: ts_(new Date()), m: m, url: String(url).replace(/access_token=[^&]+/, "access_token=…").slice(0, 160), body: String((opt && opt.payload && typeof opt.payload === "string") ? opt.payload : JSON.stringify((opt && opt.payload) || "")).replace(/"access_token":"[^"]+"/, "").slice(0, 400) });
        c.put("blocked", JSON.stringify(list.slice(0, 40)), 21600);
      } catch (e) {}
      return { getResponseCode: () => 200, getContentText: () => "{}", getBlob: () => Utilities.newBlob(""), getHeaders: () => ({}) };
    }
    ufCount_(1); return opt === undefined ? UrlFetchApp.fetch(url) : UrlFetchApp.fetch(url, opt);
  },
};

/* ───────────── 後端選擇 ───────────── */
let DB_MODE_ = "";
function dbMode_() {
  if (DB_MODE_) return DB_MODE_;
  const p = PropertiesService.getScriptProperties();
  DB_MODE_ = IS_STG_ ? (p.getProperty("STG_DB_BACKEND") === "sheets" ? "sheets" : "supabase") : (p.getProperty("DB_BACKEND") === "supabase" ? "supabase" : "sheets");
  return DB_MODE_;
}
const SB_ = () => dbMode_() === "supabase";

/* ───────────── 試算表後端（原本的 sheet_／rows_／upsert_／remove_，邏輯不變） ───────────── */
let SS_ = null;
function sheetId_() {
  const p = PropertiesService.getScriptProperties();
  if (IS_STG_) { const id = p.getProperty("STG_SHEET_ID"); if (!id) throw new Error("測試部署沒有試算表副本（STG_SHEET_ID），不可寫正式試算表"); return id; }
  return p.getProperty("SHEET_ID");
}
function sheet_(k) {
  SS_ = SS_ || SpreadsheetApp.openById(sheetId_());
  let sh = SS_.getSheetByName(TAB[k]);
  if (!sh) { // 後來新增的分頁：第一次用到時自動建立
    sh = SS_.insertSheet(TAB[k]);
    sh.getRange(1, 1, 1, SHEETS[k].length).setValues([SHEETS[k]]).setFontWeight("bold");
    sh.setFrozenRows(1); sh.getRange("A:Z").setNumberFormat("@");
  }
  return sh;
}
function sheetRows_(k) {
  const sh = sheet_(k), n = sh.getLastRow() - 1, cols = SHEETS[k];
  if (sh.getLastColumn() < cols.length) sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold"); // 新增欄位時補表頭
  if (n < 1) return [];
  return sh.getRange(2, 1, n, cols.length).getValues().map((r, i) => {
    const o = { _row: i + 2 };
    cols.forEach((c, j) => o[c] = cell_(r[j]));
    return o;
  });
}
// 依主鍵寫入一列（有就覆蓋、沒有就新增）。寫入前先設成純文字再 setValues，並一律轉成字串：
// appendRow 會自行解析，曾把「0912345678」吃掉前導 0、把「2020-01-01」變成日期物件（2026-10-31 實測）。
function sheetUpsert_(k, keyCol, obj) {
  const cols = SHEETS[k], sh = sheet_(k);
  const found = sheetRows_(k).find(r => String(r[keyCol]) === String(obj[keyCol]));
  const vals = [cols.map(c => safeCell_(String(obj[c] === undefined ? (found ? found[c] : "") : obj[c] === null ? "" : obj[c])))];
  const row = found ? found._row : sh.getLastRow() + 1;
  const rg = sh.getRange(row, 1, 1, cols.length);
  rg.setNumberFormat("@");
  rg.setValues(vals);
}
function sheetRemove_(k, keyCol, key) {
  const r = sheetRows_(k).find(x => String(x[keyCol]) === String(key));
  if (r) sheet_(k).deleteRow(r._row);
}
// 唯讀開某一份試算表讀某張表（遷移、對帳用；不補表頭、不建分頁）
function sheetRowsFrom_(ss, k) {
  const sh = ss.getSheetByName(TAB[k]); if (!sh) return [];
  const n = sh.getLastRow() - 1, cols = SHEETS[k]; if (n < 1) return [];
  const w = Math.min(cols.length, sh.getLastColumn());
  return sh.getRange(2, 1, n, w).getValues().map(r => { const o = {}; cols.forEach((c, j) => o[c] = j < w ? cell_(r[j]) : ""); return o; });
}

/* ───────────── Supabase 後端 ───────────── */
function sbCfg_() {
  const p = PropertiesService.getScriptProperties(), url = p.getProperty("SUPABASE_URL"), key = p.getProperty("SUPABASE_SERVICE_KEY");
  if (!url || !key) throw new Error("資料庫尚未設定");
  return { url: url.replace(/\/$/, ""), key: key };
}
// 冪等（GET／upsert／PATCH／DELETE）遇到連線失敗或 5xx 重試 2 次；純新增（追加紀錄）不重試，避免重複
const SB_STAT_ = { n: 0, ms: 0 };
function sb_(method, path, body, prefer, retry) {
  const t0 = Date.now(); try { return sb0_(method, path, body, prefer, retry); } finally { SB_STAT_.n++; SB_STAT_.ms += Date.now() - t0; }
}
function sb0_(method, path, body, prefer, retry) {
  const c = sbCfg_(), opt = { method: method, muteHttpExceptions: true, contentType: "application/json",
    headers: { apikey: c.key, Authorization: "Bearer " + c.key, Prefer: prefer || "return=minimal" } };
  if (body !== undefined) opt.payload = JSON.stringify(body);
  const tries = retry === false ? 1 : 3;
  let last = "";
  for (let i = 0; i < tries; i++) {
    let r;
    try { ufCount_(1); r = UrlFetchApp.fetch(c.url + "/rest/v1/" + path, opt); } catch (e) { last = String(e.message || e); Utilities.sleep(400 * (i + 1)); continue; }
    const code = r.getResponseCode(), t = r.getContentText();
    if (code < 300) return t ? JSON.parse(t) : null;
    last = code + " " + t.slice(0, 200);
    if (code < 500 && code !== 429) break;
    Utilities.sleep(400 * (i + 1));
  }
  throw new Error("資料庫錯誤：" + last);
}
const sbRpc_ = (fn, args) => sb_("post", "rpc/" + fn, args || {}, "return=representation");
const sbEq_ = (col, v) => encodeURIComponent(col) + "=eq." + encodeURIComponent(String(v));
const sbIn_ = (col, vals) => encodeURIComponent(col) + "=in.(" + encodeURIComponent(vals.map(v => '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"').join(",")) + ")";
// 資料庫值 → 試算表讀出來的樣子（一律字串；null＝空字串；json 欄位轉回 JSON 字串）
function fromDb_(k, r) {
  const ty = DB_TYPES[k], o = {};
  SHEETS[k].forEach(c => {
    const v = r[c];
    o[c] = v === null || v === undefined ? "" : ty[c] === "j" ? (typeof v === "string" ? v : JSON.stringify(v)) : String(v);
  });
  return o;
}
// 試算表要寫的字串 → 資料庫值
function toDb_(k, c, v) {
  const t = DB_TYPES[k][c], s = v === null || v === undefined ? "" : String(v);
  if (t === "n") { if (s.trim() === "") return null; const n = Number(s); return isFinite(n) ? n : null; }
  if (t === "j") { if (s === "") return null; try { return JSON.parse(s); } catch (e) { return s; } } // 不是 JSON 的舊值原樣存成 JSON 字串，讀回一樣
  return s;
}
const dbRow_ = (k, obj) => { const o = {}; SHEETS[k].forEach(c => { if (obj[c] !== undefined) o[c] = toDb_(k, c, obj[c]); }); return o; };

// 本次執行的讀取快取（同一個請求常常讀同一張表好幾次）；寫入該表或取得鎖時清掉。回傳複本，呼叫端改了也不會污染快取
let DBC_ = {};
// 12-28：設定有快取（settingsV1），寫入 settings 就清掉
function dbFlush_(k) { if (k === "orders") { try { CacheService.getScriptCache().putAll({ msDirtyC: "1", msDirtyP: "1" }, 21600); } catch (e) {} } if (!k || k === "settings") { try { SETTINGS_ROWS_ = null; CacheService.getScriptCache().remove("settingsV1"); } catch (e) {} } if (k) delete DBC_[k]; else DBC_ = {}; }
function sbAll_(k) { return (sbRpc_("rows_json", { p_table: k }) || []).map(r => fromDb_(k, r)); }
// 一次平行讀好幾張表（UrlFetchApp.fetchAll），放進本次執行快取；失敗的表之後照常逐張讀
function dbPrefetch_(tables) {
  if (!SB_()) return;
  const need = (tables || []).filter((k, i, a) => !DBC_[k] && a.indexOf(k) === i && DB_TYPES[k]); if (!need.length) return;
  const c = sbCfg_(), t0 = Date.now();
  const reqs = need.map(k => ({ url: c.url + "/rest/v1/rpc/rows_json", method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { apikey: c.key, Authorization: "Bearer " + c.key }, payload: JSON.stringify({ p_table: k }) }));
  try { ufCount_(reqs.length); UrlFetchApp.fetchAll(reqs).forEach((r, i) => { if (r.getResponseCode() < 300) DBC_[need[i]] = (JSON.parse(r.getContentText()) || []).map(x => fromDb_(need[i], x)); }); } catch (e) {}
  SB_STAT_.n += need.length; SB_STAT_.ms += Date.now() - t0;
}
// 各動作會用到的表（進入點先平行讀）
const PREFETCH_ = {
  // 2027-01-01 額度：設定表本身有 10 分鐘快取（settingsRows_），預讀清單拿掉 settings（每個請求省 1 次）；只留 admin_all／admin_saveSettings 要回傳整份設定的
  cron: ["orders", "products", "carts", "members", "codes", "restock", "linestats", "fbstats", "fbposts", "reviews", "videos"],
  admin_all: ["products", "orders", "videos", "codes", "settings"], admin_orders: ["orders"],
  admin_health: ["orders", "devices"],
  admin_dashboard: ["orders", "members", "products", "videos", "linestats", "fbstats", "fbposts", "codes"],
  memberCenter: ["orders", "codes", "members", "reviews"],
  // 12-31 LINE 登入加速：登入時要讀的表一次平行讀（原本逐張讀，約 7 秒）
  lineLogin: ["orders", "codes", "members", "carts", "kv"], liffLogin: ["orders", "codes", "members", "carts", "kv"], member: ["orders", "codes", "members", "carts"], quote: ["codes"], order: ["codes"],
  admin_saveProduct: ["products", "restock"], admin_saveSettings: ["settings", "products", "restock"], admin_reviews: ["reviews"],
};
const CATALOG_TABLES_ = ["products", "videos", "settings", "orders", "reviews", "restock"]; // 2027-01-02：拿掉 codes／members（型錄用不到），加 restock（到貨登記人數）

/* ───────────── 對外統一介面 ───────────── */
function rows_(k) {
  if (!SB_()) return sheetRows_(k);
  if (!DBC_[k]) DBC_[k] = sbAll_(k);
  return DBC_[k].map(r => Object.assign({}, r));
}
// 只取某欄等於指定值的列（順序同 rows_）。試算表＝讀整張再篩；Supabase＝只查那幾列
function rowsBy_(k, col, vals) {
  vals = (Array.isArray(vals) ? vals : [vals]).map(String);
  if (!SB_() || DBC_[k]) return rows_(k).filter(r => vals.indexOf(String(r[col])) >= 0);
  if (!vals.length) return [];
  const q = sbIn_(col, vals);
  if (q.length > 1500) return rows_(k).filter(r => vals.indexOf(String(r[col])) >= 0); // 12-29：編號太多網址會超過 UrlFetch 上限（排序儲存失敗）→ 改讀全表再篩
  return (sb_("get", k + "?select=*&order=_seq.asc&" + q, undefined, "") || []).map(r => fromDb_(k, r));
}
function upsert_(k, keyCol, obj) {
  if (!SB_()) return sheetUpsert_(k, keyCol, obj);
  if (DB_KEYS[k] !== keyCol) throw new Error("upsert_ 主鍵不符：" + k + "." + keyCol);
  const row = dbRow_(k, Object.assign({}, obj, SHEETS[k].reduce((a, c) => (obj[c] === null && (a[c] = ""), a), {})));
  sb_("post", k + "?on_conflict=" + encodeURIComponent(keyCol), [row], "resolution=merge-duplicates,return=minimal");
  dbFlush_(k);
}
function remove_(k, keyCol, key) {
  if (!SB_()) return sheetRemove_(k, keyCol, key);
  if (DB_KEYS[k] !== keyCol) throw new Error("remove_ 主鍵不符：" + k + "." + keyCol);
  sb_("delete", k + "?" + sbEq_(keyCol, key));
  dbFlush_(k);
}
function setCell_(k, row, col, value) {
  if (!SB_()) { sheet_(k).getRange(row._row, SHEETS[k].indexOf(col) + 1).setNumberFormat("@").setValue(safeCell_(String(value))); return; } // 公式注入防護（安全審查 2026-12-03）
  const key = DB_KEYS[k], o = {}; o[col] = toDb_(k, col, value);
  sb_("patch", k + "?" + sbEq_(key, row[key]), o);
  dbFlush_(k);
}
// 追加多列（arrays：每列依 SHEETS[k] 欄位順序的原始值；試算表一律加公式注入防護）
function appendRows_(k, arrays) {
  if (!arrays.length) return;
  const cols = SHEETS[k];
  if (!SB_()) {
    const sh = sheet_(k);
    sh.getRange(sh.getLastRow() + 1, 1, arrays.length, cols.length).setNumberFormat("@").setValues(arrays.map(a => cols.map((c, j) => safeCell_(String(a[j] === undefined || a[j] === null ? "" : a[j])))));
    return;
  }
  const body = arrays.map(a => { const o = {}; cols.forEach((c, j) => o[c] = toDb_(k, c, a[j])); return o; });
  sb_("post", k, body, "return=minimal", false);
  dbFlush_(k);
}

/* ── 流量（量大，個別處理） ── */
const TRAFFIC_PRUNE_DAYS_ = 400;
function trafficAppend_(rows) {
  appendRows_("traffic", rows);
  if (!SB_()) { const sh = sheet_("traffic"), r1 = sh.getLastRow(); if (r1 % 500 < rows.length) pruneTraffic_(sh); return; } // 大約每 500 筆檢查一次舊資料
  const c = CACHE_(); if (c.get("trkPrune")) return; c.put("trkPrune", "1", 21600);
  try { sb_("delete", "traffic?ts=lt." + encodeURIComponent(ts_(new Date(Date.now() - TRAFFIC_PRUNE_DAYS_ * 86400000)))); } catch (e) {}
}
function pruneTraffic_(sh) {
  const n = sh.getLastRow() - 1; if (n < 1000) return;
  const cut = ts_(new Date(Date.now() - TRAFFIC_PRUNE_DAYS_ * 86400000));
  const col = sh.getRange(2, 1, n, 1).getValues();
  let k = 0; while (k < col.length && String(col[k][0]) < cut) k++;
  if (k > 0) sh.deleteRows(2, k);
}
// 儀表板：from 之後的事件（物件、欄位皆字串）、總筆數、各訪客第一次出現時間（只需 from 之後的）
function trafficWindow_(from) {
  const C = SHEETS.traffic;
  if (SB_()) {
    const r = sbRpc_("traffic_window", { p_from: from }) || {};
    return { total: Number(r.total) || 0, firstSeen: r.first || {},
      ev: (r.ev || []).map(a => { const o = {}; C.forEach((c, j) => o[c] = a[j] === null || a[j] === undefined ? "" : String(a[j])); return o; }) };
  }
  const sh = sheet_("traffic"), total = sh.getLastRow() - 1;
  let ev = []; const firstSeen = {};
  if (total > 0) {
    const tsCol = sh.getRange(2, 1, total, 1).getValues();
    let lo = 0; while (lo < total && String(tsCol[lo][0]) < from) lo++;
    if (lo < total) ev = sh.getRange(2 + lo, 1, total - lo, C.length).getValues().map(a => { const o = {}; C.forEach((c, j) => o[c] = String(a[j])); return o; });
    sh.getRange(2, 1, total, 2).getValues().forEach(a => { const v = String(a[1]); if (!firstSeen[v]) firstSeen[v] = String(a[0]); });
  }
  return { total: total, ev: ev, firstSeen: firstSeen };
}
function trafficPurge_(vid) {
  vid = String(vid || ""); if (!vid) return 0;
  if (SB_()) return (sb_("delete", "traffic?" + sbEq_("vid", vid), undefined, "return=representation") || []).length;
  const sh = sheet_("traffic"), n = sh.getLastRow() - 1; if (n < 1) return 0;
  const col = sh.getRange(2, 2, n, 1).getValues(); let removed = 0;
  for (let i = n - 1; i >= 0; i--) if (String(col[i][0]) === vid) { sh.deleteRow(i + 2); removed++; }
  return removed;
}
// 最近 n 筆操作紀錄（新的在前）
function auditRecent_(n) {
  const C = SHEETS.audit;
  if (SB_()) return (sb_("get", "audit?select=" + C.join(",") + "&order=_seq.desc&limit=" + n, undefined, "") || []).map(r => fromDb_("audit", r));
  const sh = sheet_("audit"), total = sh.getLastRow() - 1; if (total < 1) return [];
  const take = Math.min(total, n);
  return sh.getRange(total - take + 2, 1, take, C.length).getValues().reverse().map(a => { const o = {}; C.forEach((c, j) => o[c] = String(a[j])); return o; });
}

/* ───────────── 型錄快照 ─────────────
   Supabase 模式：catalog_() 的結果整包寫進 catalog_snapshot（id＝list；測試部署 stg_list），賣場直接向 Supabase 讀，
   不必等 Apps Script 冷啟動；1000 項商品的型錄超過 CacheService 單值 100KB 上限也沒關係。
   後台寫入 → 請求結束前重建並發佈；顧客下單 → 只標 dirty（不讓客人多等），賣場看到 dirty 會在背景向 Apps Script 要新的（順便重建）；
   排程每 30 分鐘也會重建一次。試算表模式照舊只用 CacheService。 */
const SNAP_ = IS_STG_ ? "stg_" : "";
let CAT_DIRTY_ = false;
// 不會改到型錄內容的後台動作：不必標記快照（2027-01-01 額度：補上訂單標記、匯款提醒、送改費用、感熱機、提領、固定費用等）（試算表模式照舊清 CacheService）
const NO_CAT_ = /^admin_(upload|trashFile|myshipLabel|logiPrint.*|logiCreate|logiProbe|setTracking|saveExpense|deleteExpense|savePurchase|deletePurchase|importPurchases|purchases|trafficPurge|saveUser|deleteUser|renameUser|changeLogin|lineInvite.*|lineUnbindUser|lineBind|lineTest|lineSave|lineUnbind|setLoginSecret|setGithubToken|pushSend|shareAll|invIssue|invVoid|saveInvoiceKeys|invoiceStatus|referrals|setTag|trRemind|modFee|shipPaidBy|savePrinter|printLabels|printStickers|printTest|printPreview.*|stationPush|saveStickerLayout|logiPrintBatch|ezLogin|saveWithdrawal|deleteWithdrawal|saveFixedExp|fixedExpAct|purchasePay|postSent|audit|dashboard|health|me|pushPreview)$/;
function dropCatalog_(defer, action) {
  try { CACHE_().remove(CAT_KEY_); } catch (e) {}
  if (SB_() && !(action && NO_CAT_.test(action))) CAT_DIRTY_ = true; // 請求結束時只標 dirty（不讓這個請求多等重建）；下一個型錄請求或排程重建
}
function catalogCached_() {
  const c = CACHE_(), hit = c.get(CAT_KEY_);
  if (hit) return JSON.parse(hit);
  if (SB_()) {
    const s = snapRead_();
    if (s && !s.dirty && Date.now() - Date.parse(s.built_at) < 3600000) return snapMerge_(s);
    // 同時很多人要重建時只讓一個做，其他人先拿舊快照（60 秒內）
    if (s && c.get("catBuild")) return snapMerge_(s);
    c.put("catBuild", "1", 60);
    try { return catalogPublish_(); } finally { c.remove("catBuild"); }
  }
  const d = catalog_(), j = JSON.stringify(d);
  if (j.length < 95000) c.put(CAT_KEY_, j, 3600);
  return d;
}
function snapRead_() {
  const r = sb_("get", "catalog_snapshot?select=id,body,built_at,dirty&" + sbIn_("id", [SNAP_ + "list", SNAP_ + "reviews"]), undefined, "") || [];
  const l = r.find(x => x.id === SNAP_ + "list"); if (!l) return null;
  const rv = r.find(x => x.id === SNAP_ + "reviews");
  return { body: l.body, reviews: rv ? rv.body : null, built_at: l.built_at, dirty: l.dirty };
}
// 評價拆出去的快照合回去（Apps Script 的 ?action=catalog 回傳格式跟原本一模一樣）
function snapMerge_(s) {
  const d = s.body;
  if (d.reviewsSplit) { const rv = s.reviews || {}; d.products.forEach(p => p.reviews = rv[p.id] || []); delete d.reviewsSplit; }
  return d;
}
function catalogPublish_() {
  CAT_DIRTY_ = false;
  const t0 = Date.now(); dbPrefetch_(CATALOG_TABLES_);
  const d = catalog_(), at = new Date(t0).toISOString();
  const rv = {}; d.products.forEach(p => { if (p.reviews && p.reviews.length) rv[p.id] = p.reviews; });
  const split = JSON.stringify(rv).length > 40000; // 評價很多時另存一列，賣場開頁不必下載
  const list = split ? Object.assign({}, d, { reviewsSplit: true, products: d.products.map(p => { const q = Object.assign({}, p); delete q.reviews; return q; }) }) : d;
  const ms = Date.now() - t0;
  // 只蓋掉比自己舊的快照（兩個請求同時重建時，較早開始的那個不能蓋掉較新的）
  const upd = sb_("patch", "catalog_snapshot?" + sbEq_("id", SNAP_ + "list") + "&built_at=lt." + encodeURIComponent(at), { body: list, built_at: at, build_ms: ms, dirty: false }, "return=representation") || [];
  if (!upd.length) try { sb_("post", "catalog_snapshot?on_conflict=id", [{ id: SNAP_ + "list", body: list, built_at: at, build_ms: ms, dirty: false }], "resolution=ignore-duplicates,return=minimal"); } catch (e) {}
  try { sb_("post", "catalog_snapshot?on_conflict=id", [{ id: SNAP_ + "reviews", body: split ? rv : {}, built_at: at }], "resolution=merge-duplicates,return=minimal"); } catch (e) {}
  try { const j = JSON.stringify(d); if (j.length < 95000) CACHE_().put(CAT_KEY_, j, 3600); } catch (e) {}
  return d;
}
// 12-30：額度最大宗是「每個訪客在快照 dirty 時都來 ?action=catalog 拿整份型錄」（每次至少讀一次快照＝UrlFetch）
//   → 賣場改呼叫 catalogKick（不回型錄、2 分鐘內只有第一個人會真的檢查／重建），自己再向 Supabase 讀新快照
function catalogKick_() {
  const c = CACHE_(); if (c.get("catKick")) return { ok: true, skip: true };
  c.put("catKick", "1", 120);
  const l = (sb_("get", "catalog_snapshot?select=built_at,dirty&" + sbEq_("id", SNAP_ + "list"), undefined, "") || [])[0];
  if (l && !l.dirty && Date.now() - Date.parse(l.built_at) < 2 * 3600000) return { ok: true, fresh: true };
  if (c.get("catBuild")) return { ok: true, building: true };
  c.put("catBuild", "1", 60);
  try { catalogPublish_(); } finally { c.remove("catBuild"); }
  return { ok: true, rebuilt: true };
}
function snapDirty_() { try { sb_("patch", "catalog_snapshot?" + sbEq_("id", SNAP_ + "list"), { dirty: true }); } catch (e) {} }
// 排程：快照超過 25 分鐘就重建（逾期取消、特價起訖、已售數字）
function snapCron_() {
  if (!SB_()) return "sheets";
  const s = snapRead_();
  if (s && !s.dirty && Date.now() - Date.parse(s.built_at) < 25 * 60000) return "fresh";
  catalogPublish_(); return "rebuilt";
}
// 每個請求結束時：有改到型錄就把快照標 dirty（賣場看到 dirty 會在背景向 Apps Script 要新的，後台存檔後也會觸發一次重建）
function dbFinish_() {
  if (!CAT_DIRTY_ || !SB_()) return;
  CAT_DIRTY_ = false; snapDirty_();
}
function doGet(e) {
  try { const a = (e && e.parameter || {}).action; CUR_ACT_ = "G " + (a || "") + "(預讀)"; if (a && PREFETCH_[a] && SB_()) dbPrefetch_(PREFETCH_[a]); } catch (err) {} // 12-30：預讀也記到動作名下（原本歸「?」）
  reqCount_(e, "G"); try { return doGet0_(e); } finally { dbFinish_(); }
}
function doPost(e) {
  try { const m = String(e && e.postData && e.postData.contents || "").slice(0, 300).match(/"action"\s*:\s*"(\w+)"/), a = m && m[1];
    CUR_ACT_ = "P " + (a || "") + "(預讀)"; if (a && PREFETCH_[a] && SB_() && !(a === "admin_health" && CacheService.getScriptCache().get("admHealth"))) (a !== "admin_dashboard" || !CacheService.getScriptCache().get("dash:" + ((String(e.postData.contents).match(/"days"\s*:\s*(\d+)/) || [])[1] || 7))) && dbPrefetch_(PREFETCH_[a]); /* 12-30：系統狀態有快取就不必預讀；2027-01-01 儀表板命中快取也不預讀 */ } catch (err) {}
  reqCount_(e, "P"); try { return doPost0_(e); } finally { dbFinish_(); }
}

/* ───────────── 維運：遷移、對帳、切換（myship op "maint"，Mac 金鑰保護） ───────────── */
const dbTables_ = () => Object.keys(SHEETS); // 函式：Db.gs 可能比 Code.gs 先載入
function dbMaint_(act, req) {
  const real = PropertiesService.getScriptProperties();
  // 設定 Supabase 連線（只存指令碼屬性；兩個部署共用）
  if (act === "dbConfig") {
    // 安全審查 2026-12-03：只接受 Supabase 專案網址（Mac 金鑰外洩時，不能把資料庫連線改到別人的主機、帶走 service key 與全部資料）
    if (req.url) { const u = String(req.url).trim().replace(/\/$/, ""); if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(u)) return { ok: false, error: "url 只接受 https://<ref>.supabase.co" }; real.setProperty("SUPABASE_URL", u); }
    if (req.serviceKey) real.setProperty("SUPABASE_SERVICE_KEY", String(req.serviceKey).trim());
    return { ok: true, url: real.getProperty("SUPABASE_URL") || "", keySet: !!real.getProperty("SUPABASE_SERVICE_KEY"), env: DEPLOY_ENV, mode: dbMode_() };
  }
  if (act === "dbStatus") {
    const out = { ok: true, env: DEPLOY_ENV, mode: dbMode_(), backendProp: IS_STG_ ? real.getProperty("STG_DB_BACKEND") || "" : real.getProperty("DB_BACKEND") || "" };
    try { out.counts = sbRpc_("table_counts"); } catch (e) { out.countsErr = String(e.message || e); }
    try { const s = snapRead_(); out.snapshot = s ? { at: s.built_at, dirty: s.dirty, products: (s.body.products || []).length } : null; } catch (e) {}
    return out;
  }
  // 切換後端（正式部署：DB_BACKEND；測試部署：STG_DB_BACKEND）。切回試算表時把賣場快照撤掉，賣場會改回向 Apps Script 要型錄
  if (act === "dbBackend") {
    const v = String(req.value || ""); if (v !== "sheets" && v !== "supabase") return { ok: false, error: "value" };
    real.setProperty(IS_STG_ ? "STG_DB_BACKEND" : "DB_BACKEND", v); DB_MODE_ = ""; dbFlush_();
    try { CacheService.getScriptCache().remove(CAT_KEY_); CACHE_().remove(CAT_KEY_); } catch (e) {}
    if (v === "sheets") { try { sb_("delete", "catalog_snapshot?" + sbIn_("id", [SNAP_ + "list", SNAP_ + "reviews"])); } catch (e) {} return { ok: true, mode: dbMode_() }; }
    const d = catalogPublish_(); return { ok: true, mode: dbMode_(), products: d.products.length };
  }
  // 試算表 → Supabase。mode：replace（整表清空重灌，順序與試算表一致；切換當下的最後同步用這個）／upsert（只覆蓋與新增，有主鍵的表）
  // 大表（流量）可分段：offset、limit；回傳 next 表示還有。
  if (act === "dbSync") {
    const ss = SpreadsheetApp.openById(real.getProperty("SHEET_ID")), mode = req.mode === "upsert" ? "upsert" : "replace";
    const tables = (Array.isArray(req.tables) && req.tables.length ? req.tables : dbTables_()).filter(t => dbTables_().indexOf(t) >= 0);
    const out = {}, t0 = Date.now();
    tables.forEach(k => {
      if (Date.now() - t0 > 240000) { out[k] = "skipped(time)"; return; }
      let rows = sheetRowsFrom_(ss, k); const total = rows.length, key = DB_KEYS[k];
      let dup = 0;
      if (key) { // 主鍵重複：設定表以最後一列為準（getSettings_ 後蓋前），其他表以第一列為準（程式一律 find 第一筆）
        const seen = {}, keep = [];
        (k === "settings" ? rows.slice().reverse() : rows).forEach(r => { const v = String(r[key]); if (seen[v]) { dup++; return; } seen[v] = 1; keep.push(r); });
        rows = k === "settings" ? keep.reverse() : keep;
        const before = rows.length; rows = rows.filter(r => String(r[key]) !== ""); var empty = before - rows.length;
      }
      const off = Number(req.offset) || 0, lim = Number(req.limit) || 1e9, part = rows.slice(off, off + lim);
      if (mode === "replace" && off === 0) sbRpc_("truncate_table", { p_table: k });
      const body = part.map(r => dbRow_(k, r));
      for (let i = 0; i < body.length; i += 500) {
        const chunk = body.slice(i, i + 500);
        if (key) sb_("post", k + "?on_conflict=" + encodeURIComponent(key), chunk, "resolution=merge-duplicates,return=minimal");
        else if (mode === "replace") sb_("post", k, chunk, "return=minimal", false);
      }
      out[k] = { sheet: total, written: key || mode === "replace" ? body.length : 0, dupKeys: dup, emptyKeys: key ? empty : 0, next: off + lim < rows.length ? off + lim : null };
    });
    dbFlush_(); return { ok: true, mode: mode, tables: out, ms: Date.now() - t0 };
  }
  // 對帳：試算表 vs Supabase 逐列逐欄比（數字欄位比數值、JSON 欄位比內容）
  if (act === "dbParity") {
    const ss = SpreadsheetApp.openById(real.getProperty("SHEET_ID")), out = {};
    const tables = (Array.isArray(req.tables) && req.tables.length ? req.tables : dbTables_()).filter(t => dbTables_().indexOf(t) >= 0);
    tables.forEach(k => {
      const a = sheetRowsFrom_(ss, k), b = sbAll_(k), ty = DB_TYPES[k], diffs = [];
      const norm = (c, v) => { v = String(v); if (ty[c] === "n") return v.trim() === "" || !isFinite(Number(v)) ? "" : String(Number(v)); if (ty[c] === "j") { try { return JSON.stringify(JSON.parse(v)); } catch (e) { return v; } } return v; };
      let raw = 0;
      const key = DB_KEYS[k], bm = {}; if (key) b.forEach(r => bm[String(r[key])] = bm[String(r[key])] || r);
      if (key) { const am = {}; a.forEach(r => am[String(r[key])] = 1); b.forEach(r => { if (!am[String(r[key])]) diffs.push([r[key], "(只在資料庫)"]); }); }
      a.forEach((r, i) => {
        const s = key ? bm[String(r[key])] : b[i]; if (!s) { if (!key || String(r[key]) !== "") diffs.push([key ? r[key] : i, "(只在試算表)"]); return; }
        SHEETS[k].forEach(c => { if (norm(c, r[c]) !== norm(c, s[c])) diffs.push([key ? r[key] : i, c, String(r[c]).slice(0, 60), String(s[c]).slice(0, 60)]); else if (String(r[c]) !== String(s[c])) raw++; });
      });
      out[k] = { sheet: a.length, db: b.length, diffs: diffs.length, onlySheet: diffs.filter(d => d[1] === "(只在試算表)").length, onlyDb: diffs.filter(d => d[1] === "(只在資料庫)").length, rawTextDiffs: raw, sample: diffs.slice(0, 5) };
    });
    return { ok: true, tables: out };
  }
  // 回退用：Supabase → 試算表（整表覆寫，含切換期間的新訂單）。回退順序：dbToSheets → 立刻 dbBackend value=sheets → dbParity 確認
  if (act === "dbToSheets") {
    if (req.confirm !== "overwrite-sheets") return { ok: false, error: "會整表覆寫試算表，請帶 confirm=overwrite-sheets" };
    const ss = SpreadsheetApp.openById(sheetId_()), out = {}, t0 = Date.now();
    const tables = (Array.isArray(req.tables) && req.tables.length ? req.tables : dbTables_()).filter(t => dbTables_().indexOf(t) >= 0);
    tables.forEach(k => {
      if (Date.now() - t0 > 240000) { out[k] = "skipped(time)"; return; }
      const rows = sbAll_(k), cols = SHEETS[k];
      let sh = ss.getSheetByName(TAB[k]); if (!sh) { sh = ss.insertSheet(TAB[k]); sh.setFrozenRows(1); }
      sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold");
      const last = sh.getLastRow(); if (last > 1) sh.getRange(2, 1, last - 1, Math.max(cols.length, sh.getLastColumn())).clearContent();
      for (let i = 0; i < rows.length; i += 2000) {
        const part = rows.slice(i, i + 2000).map(r => cols.map(c => safeCell_(String(r[c]))));
        sh.getRange(2 + i, 1, part.length, cols.length).setNumberFormat("@").setValues(part);
      }
      out[k] = rows.length;
    });
    return { ok: true, tables: out, ms: Date.now() - t0 };
  }
  if (!IS_STG_) return { ok: false, error: "unknown act" };
  /* ── 以下只有測試部署有 ── */
  // 測試用後台權杖：在測試屬性（STG_USERS）加一個超級管理員帳號「stg-tester」，正式部署看不到
  if (act === "stgToken") {
    const u = users_(); if (!u["stg-tester"]) { u["stg-tester"] = { salt: "x", hash: "x", role: "owner" }; saveUsers_(u); }
    return { ok: true, token: issueSession_("stg-tester").token };
  }
  // 測試會員（LINE 會員權杖，只存在測試屬性）：會員中心、到貨通知、購物車、評價、生日、會員專屬折扣碼測試用
  if (act === "stgMember") {
    const mt = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
    const rec = { uid: "Ustg" + Utilities.getUuid().replace(/-/g, "").slice(0, 29), name: String(req.name || "測試會員"), pic: "", friend: req.friend !== false, at: "stg", exp: Date.now() + 2 * 86400000 };
    PROPS_().setProperty("MEM_" + hash_(mt), JSON.stringify(rec)); memberLog_(rec, true);
    return { ok: true, mt: mt, uid: rec.uid };
  }
  if (act === "stgBlocked") return { ok: true, blocked: json_(CACHE_().get("blocked"), []) };
  if (act === "stgClearBlocked") { CACHE_().remove("blocked"); return { ok: true }; }
  // 試算表副本（測試部署的 sheets 模式用；量「改版前」的速度、驗證試算表路徑）
  if (act === "stgSheetCopy") {
    const f = DriveApp.getFileById(real.getProperty("SHEET_ID")).makeCopy("【測試副本・可刪】赤貧軍團賣場資料庫 " + ts_(new Date()));
    real.setProperty("STG_SHEET_ID", f.getId()); return { ok: true, id: f.getId() };
  }
  if (act === "stgSheetTrash") { const id = real.getProperty("STG_SHEET_ID"); if (id) { DriveApp.getFileById(id).setTrashed(true); real.deleteProperty("STG_SHEET_ID"); } return { ok: true, trashed: id || "" }; }
  // 清掉所有測試屬性（STG_ 開頭），保留 STG_SHEET_ID 由 stgSheetTrash 處理
  if (act === "stgCleanup") {
    const all = real.getProperties(); let n = 0;
    Object.keys(all).forEach(k => { if (k.indexOf("STG_") === 0 && k !== "STG_SHEET_ID") { real.deleteProperty(k); n++; } });
    return { ok: true, deleted: n };
  }
  // 壓力測試：產生／刪除假商品（id 以 pzz 開頭、名稱【壓測】），只寫 Supabase 或試算表副本
  if (act === "stgLoad") {
    const n = Math.min(2000, Number(req.n) || 1000), base = rows_("products").filter(r => String(r.id).indexOf("pzz") !== 0 && bool_(r.active));
    if (!base.length) return { ok: false, error: "no base" };
    const brands = ["問南風", "美嘉欣", "JXC", "HUINA", "Gens Ace", "WLtoys", "MJX", "Traxxas"], cats = ["car", "battery", "parts", "wheel", "motor", "radio", "tool", "body", "charger"];
    const rows = [];
    for (let i = 0; i < n; i++) {
      const b = base[i % base.length], g = i % 10 < 3;
      const o = Object.assign({}, b, { id: "pzz" + (1000000 + i).toString(36), name: "【壓測】" + String(b.name).slice(0, 40) + " #" + (i + 1), category: cats[i % cats.length], brand: brands[i % brands.length],
        price: String(300 + (i * 37) % 4000), stock: String(i % 7 === 0 ? 0 : (i % 3 === 0 ? -1 : 5 + i % 40)), active: "TRUE", hot: i % 25 === 0 ? "TRUE" : "FALSE", sort: String(1000 + i),
        group: g ? "壓測群組" + Math.floor(i / 10) : "", groupLabel: g ? "款式" + (i % 10) : "", salePrice: i % 15 === 0 ? String(250 + (i * 37) % 3000) : "0",
        updatedAt: new Date().toISOString(), related: "", preorder: i % 50 === 0 ? "TRUE" : "FALSE" });
      rows.push(SHEETS.products.map(c => o[c] === undefined ? "" : String(o[c])));
    }
    appendRows_("products", rows); dropCatalog_();
    return { ok: true, added: rows.length };
  }
  if (act === "stgUnload") {
    if (SB_()) { const r = sb_("delete", "products?id=like.pzz*", undefined, "return=representation") || []; dbFlush_(); dropCatalog_(); return { ok: true, removed: r.length }; }
    const sh = sheet_("products"), ids = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 1).getValues(); let n = 0;
    for (let i = ids.length - 1; i >= 0; i--) if (String(ids[i][0]).indexOf("pzz") === 0) { sh.deleteRow(i + 2); n++; }
    dropCatalog_(); return { ok: true, removed: n };
  }
  // 計時：在伺服器端跑某些讀取，回傳毫秒（比較兩種後端）
  if (act === "stgTime") {
    const t = {}, m = (k, f) => { const s = Date.now(), n0 = SB_STAT_.n, ms0 = SB_STAT_.ms; f(); t[k] = Date.now() - s; t[k + "_db"] = (SB_STAT_.n - n0) + "/" + (SB_STAT_.ms - ms0) + "ms"; };
    m("props20", () => { const p = PropertiesService.getScriptProperties(); for (let i = 0; i < 20; i++) p.getProperty("MIG_WELCOME50"); });
    m("prefetchCatalog", () => dbPrefetch_(CATALOG_TABLES_));
    m("catalogBuildWarm", () => catalog_()); dbFlush_();
    m("catalogBuild", () => catalog_()); dbFlush_();
    m("publish", () => catalogPublish_()); dbFlush_();
    m("rowsProducts", () => rows_("products")); dbFlush_();
    m("rowsOrders", () => rows_("orders")); dbFlush_();
    m("quote1", () => quote_([{ id: String(rows_("products")[0].id), qty: 1 }], "", SHIP_CVS, null, false)); dbFlush_();
    m("adminAll", () => ADMIN.admin_all({ me: { user: "t", role: "owner" } }));
    return { ok: true, mode: dbMode_(), ms: t };
  }
  return { ok: false, error: "unknown act" };
}

// 2026-12-10 排查：每分鐘各動作的請求次數（快取 20 分鐘），maint act=reqStats 讀；用來找是誰一直打後端
function reqCount_(e, m) {
  try {
    let a = (e.parameter && (e.parameter.cb ? "cb:" + e.parameter.cb : e.parameter.action)) || "";
    if (!a && m === "P") { const t = String((e.postData && e.postData.contents) || ""), x = t.match(/"action"\s*:\s*"([^"]{1,40})"/); a = x ? x[1] : "?"; const o = t.match(/"op"\s*:\s*"([^"]{1,20})"/); if (o) a += ":" + o[1]; }
    CUR_ACT_ = m + " " + a;
    const c = CacheService.getScriptCache(), k = "rq:" + Utilities.formatDate(new Date(), "Asia/Taipei", "HH:mm"), v = JSON.parse(c.get(k) || "{}");
    v[m + " " + a] = (v[m + " " + a] || 0) + 1; c.put(k, JSON.stringify(v), 1200);
    const dk = "rqd:" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd"); c.put(dk, String((Number(c.get(dk)) || 0) + 1), 90000); // 12-19 系統儀表板：當日請求數
  } catch (err) {}
}
function reqStats_() {
  const c = CacheService.getScriptCache(), now = Date.now(), keys = [];
  for (let i = 0; i < 20; i++) keys.push("rq:" + Utilities.formatDate(new Date(now - i * 60000), "Asia/Taipei", "HH:mm"));
  const got = c.getAll(keys), out = {};
  keys.forEach(k => { if (got[k]) out[k.slice(3)] = JSON.parse(got[k]); });
  return out;
}
