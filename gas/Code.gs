/**
 * 赤貧軍團賣場 — Apps Script 後端（資料存在 Google 試算表，媒體存在 Google 雲端硬碟）
 *
 * 前台 shop.html／後台 admin.html 都打這支 web app 的 /exec：
 *   GET  ?action=catalog              公開：上架商品、影片、設定（不含折扣碼）
 *   POST {action:"quote"|"order",…}   公開：試算／送出訂單（金額一律由這裡重算，前端算的只是預覽）
 *   POST {action:"admin_…",token,…}   後台：先 login 拿 token
 *
 * 請求一律用 text/plain 送 JSON（簡單請求，不觸發 CORS preflight）。
 * 帳密只存「加鹽雜湊」在指令碼屬性，不寫在程式碼或試算表裡。
 * 結帳目前只收單（payStatus = unpaid）；之後接綠界時在 order 之後導去付款、callback 改 payStatus。
 */

const SHEETS = {
  products: ["id", "name", "category", "price", "listPrice", "desc", "images", "tiers", "stock", "active", "hot", "sort", "updatedAt", "cvsOk", "brand", "supplier", "commission", "preorder", "cvsPer", "homePer", "dims", "weight", "cost", "splitMode", "costBy", "group", "groupLabel", "salePrice", "saleStart", "saleEnd", "related", "preorderOpen", "preorderEta", "scale", "barcode", "storeOnly", "i18n", "cvsBig", "kit", "preMode"],
  videos:   ["id", "title", "src", "poster", "productId", "active", "sort", "updatedAt", "kind"],
  codes:    ["code", "type", "value", "minSpend", "startAt", "endAt", "limit", "used", "active", "note", "member"],
  orders:   ["orderNo", "createdAt", "name", "phone", "line", "shipMethod", "address", "note", "items", "subtotal", "tierSaving", "code", "codeDiscount", "shipping", "total", "status", "payStatus", "clientId", "packages", "lineUid", "lineName", "payMethod", "ecpayNo", "payFee", "paidAt", "vaBank", "vaAccount", "vaExpire", "pointsUsed", "shipments", "restocked", "feeSrc", "payRef", "preHold", "preAt", "bundleDiscount", "refBy", "refAt", "refPts", "refNewPts", "invInfo", "invNo", "invDate", "invRand", "invState", "channel", "staff", "cashIn", "refOrder", "splitOf", "payAcct", "shipper", "tag", "modBy", "shipAfter"], // modBy：刷機送改（boss／me），12-31
  settings: ["key", "value"],
  // 流量（2026-11-08）：前台 track.js 送來的事件，一列一筆；ts＝台北時間 yyyy-MM-dd HH:mm:ss
  traffic:  ["ts", "vid", "sid", "type", "page", "pid", "q", "n", "src", "ref", "dev", "os"],
  // LINE 官方帳號每日統計（insight API；2026-11-30 比照總覽系統「LINE 數據」）
  linestats: ["date", "followers", "reach", "blocks", "delivery"],
  // FB 粉絲專頁每日統計與貼文成效（Graph API；2026-12-01 使用者：「後台也新增 FB 的觸擊率等數據」）
  fbstats: ["date", "follows", "newFollows", "reach", "views", "engage", "pageViews"],
  fbposts: ["id", "at", "msg", "pic", "url", "reach", "views", "clicks", "reacts", "upd"],
  // LINE 會員名冊：登入時寫入／更新（uid＝LINE userId）
  members:  ["uid", "name", "pic", "friend", "firstAt", "lastAt", "logins", "birthday"],
  // 其他支出（報表拆帳用；scope＝all 全部商品分攤，或貨主名稱只攤該貨主）
  expenses: ["id", "date", "item", "amount", "note", "scope", "payer", "cat"], // cat：hr＝人事費用（12-30），空白＝營運費用
  // 提領紀錄（12-22 使用者：老闆代售貨款、合售合夥人提領，記帳用）：book＝consign 代售（who＝貨主）｜partner 合售（who＝合夥人）
  withdrawals: ["id", "date", "book", "who", "amount", "method", "note", "user", "at"],
  // App 推播裝置（12-22）：token＝APNs 裝置代碼、user＝後台帳號、kinds＝要收的類別（逗號分隔，見 Push.gs）
  devices: ["token", "user", "kinds", "at", "lastAt"],
  // 合夥帳採購單（2026-12-01 使用者：初始資金、叫貨成本、餘額；幾號到貨、到幾個、還缺多少、多少錢）
  // arrivals＝到貨紀錄 JSON [{date, qty}]；已到貨＝合計、未到貨＝qty − 已到貨
  purchases: ["id", "date", "vendor", "item", "productId", "qty", "unitCost", "arrivals", "note", "updatedAt", "poNo", "book", "pay"],
  // 綠界物流貨態回報原始紀錄（核對貨態判斷用）
  logilog:  ["ts", "orderNo", "id", "code", "msg"],
  // 後台操作紀錄（2026-11-09 使用者：超級管理員要看得到每個人的每個動作）
  audit:    ["ts", "user", "role", "action", "detail", "target"],
  // 2026-11-30 新功能：到貨通知訂閱、會員購物車（提醒用）、商品評價、LINE 分眾推播紀錄
  restock:  ["id", "productId", "uid", "name", "at", "notifiedAt", "kind"],
  // 庫存系統（2026-12-06）：每次庫存加減一筆（進貨／盤點／網路訂單／取消退回／手動修改…）；盤點單 lines＝[{id,counted,sys,diff}]
  invmoves: ["id", "at", "productId", "name", "delta", "after", "type", "ref", "note", "user"],
  stocktakes: ["id", "at", "status", "scope", "user", "note", "lines", "doneAt", "doneBy"],
  // 收銀日結（12-06）：一天一筆；expected＝零用金＋現金淨額，diff＝實點－應有
  posdays: ["date", "float", "cashNet", "mobileNet", "count", "expected", "counted", "diff", "note", "user", "at"],
  carts:    ["uid", "items", "at", "remindedAt"],
  kv:       ["k", "v"], // 12-31 會持續增加的小紀錄（入會禮 WELCOMED_、加好友追蹤 FOL_）改存資料庫，指令碼屬性 500KB 上限不再被撐滿
  msess:    ["id", "uid", "rec", "exp"], // 12-31 會員登入工作階段（原本存指令碼屬性 MEM_，500KB 上限會爆）
  reviews:  ["id", "orderNo", "productId", "uid", "name", "stars", "text", "at", "hidden", "reply"],
  pushes:   ["id", "at", "by", "segment", "count", "text"],
};
// 試算表分頁的中文名稱（給使用者自己打開試算表時看得懂）
const TAB = { products: "商品", videos: "影片", codes: "折扣碼", orders: "訂單", settings: "設定", traffic: "流量", members: "會員", expenses: "支出", withdrawals: "提領", devices: "推播裝置", purchases: "採購", logilog: "物流紀錄", audit: "操作紀錄", restock: "到貨通知", carts: "購物車", reviews: "評價", pushes: "推播紀錄", invmoves: "庫存異動", stocktakes: "盤點", posdays: "收銀日結", linestats: "LINE 數據", fbstats: "FB 數據", fbposts: "FB 貼文" };
// 寄送只有兩種（使用者 2026-10-31 定）：黑貓宅配（大件、遙控車）／7-11 店到店（商品勾「可超商寄送」的小件才可選）
const SHIP_HOME = "郵局寄送", SHIP_CVS = "7-11 店到店"; // 12-20 使用者：大件改郵局寄送（運費 80、先匯款後出貨）；舊訂單的 shipMethod 仍可能是「黑貓宅配」
// ordersOpen：全站是否開放下單（2026-11-07 使用者：商品先上架、先不開放下單）
const DEFAULT_SETTINGS = { lowStock: 2, refOn: "FALSE", refPts: 100, refNewPts: 50, refCap: 10, invoiceOn: "FALSE", giftOn: "FALSE", homeOn: "TRUE", shipFee: 150, shipFeeCvs: 60, shipFeeCvsBig: 125, freeShipOver: 0, lineUrl: "", notice: "", ordersOpen: "FALSE", requireLine: "TRUE", shipBarOn: "TRUE", shipBar: "",
  // LINE 入會禮（2026-11-08）：指定一組折扣碼；LINE 登入＋加好友的會員才能用、每人限一次，加好友時用 LINE 送到對方手機。空白＝不送
  welcomeCode: "",
  // 賣場熱門搜尋關鍵字（逗號分隔）；空白＝前台依品牌與分類自動產生
  hotWords: "",
  // 入會禮有效天數（自領取起算）與到期前幾天提醒（2026-11-08 使用者：要有期限、要提醒）
  welcomeDays: "30", welcomeRemind: "3",
  // 會員積分（2026-11-08）：已付款訂單每消費 pointRate 元回饋 1 點；1 點折抵 1 元；單筆最多折抵商品金額的 pointMaxPct %
  pointsOn: "TRUE", pointRate: "100", pointMaxPct: "50",
  // 綠界物流（2026-11-08）：寄件人資料、預設材積（0001=60cm…0004=150cm）、付款後自動建寄件單、測試模式
  logiOn: "FALSE", logiStage: "TRUE", logiAuto: "TRUE", senderName: "", senderPhone: "", senderZip: "", senderAddr: "", logiSize: "0001", homeBox: "40,30,20",
  capital: "0", // 初始資金（報表顯示回本進度）
  // 不走綠界時（2026-11-19 使用者）：7-11＝賣貨便取貨付款、黑貓＝銀行轉帳。bankInfo＝轉帳資訊（多行），transferDays＝幾天內未入帳自動取消
  bankInfo: "", transferDays: "3",
  homeCod: "FALSE", // 與黑貓簽代收契約後打勾：黑貓單改貨到付款（司機代收），不必轉帳
  // 物流成本（未稅，綠界一般會員 2026-11 公告；記帳時 ×1.05）：交貨便每件、黑貓 60/90/120/150cm
  logiFeeCvs: "65", logiFeeHome: "130,170,210,250",
  // 綠界手續費（2026-11 查證，綠界官網服務費率表・一般會員，未稅＋5% 營業稅）：
  //   信用卡一次付清 2.75%、每筆最低 5 元，另加訂單處理費 1 元（含稅）；ATM 虛擬帳號 1%、每筆最低 15 元
  feeCardPct: "2.75", feeCardMin: "5", feeCardOrder: "1", feeAtmPct: "1", feeAtmMin: "15",
  // 手續費分攤：ratio＝先從營收扣手續費再依分潤比例拆（雙方按比例負擔）；us＝我方全付；owner＝貨主全付
  feeSplit: "ratio",
  // 2026-11-30 自動推播開關（每則都吃 LINE 官方帳號每月免費額度）＋生日禮折扣碼（空白＝不送）
  cartRemindOn: "TRUE", reviewOn: "TRUE", reviewShow: "FALSE", restockOn: "TRUE", birthdayCode: "", joinRemindOn: "TRUE", orderNoticeOn: "FALSE", shipNoticeOn: "FALSE", arriveNoticeOn: "FALSE", welcomeMsgOn: "FALSE", refNoticeOn: "FALSE", noPickLimit: 2 };
const ECPAY_STAGE = { mid: "3002607", key: "pwFHCqoQZGmho4w6", iv: "EkRm7iFT261dpevs" }; // 綠界公開的測試帳號（非機密）
// 登入有效 10 天（使用者 2026-10-31：登入過的裝置不要一直登出）。
// CacheService 最長只存 6 小時，所以 session 存在指令碼屬性：SESS_<token 雜湊> = 到期毫秒。
const SESSION_DAYS = 30; // 2027-01-01 使用者：記住登入、不用一直按登入 → 10 天改 30 天，且存資料庫 kv（兩個後端共用、換後端不必重登），使用中自動延長

/* ───────────── 初始化（第一次在編輯器手動執行一次，順便完成授權） ───────────── */
function setup() {
  const p = PROPS_();
  if (!p.getProperty("SHEET_ID")) {
    const ss = SpreadsheetApp.create("赤貧軍團賣場資料庫");
    Object.keys(SHEETS).forEach((k, i) => {
      const sh = i === 0 ? ss.getSheets()[0].setName(TAB[k]) : ss.insertSheet(TAB[k]);
      sh.getRange(1, 1, 1, SHEETS[k].length).setValues([SHEETS[k]]).setFontWeight("bold");
      sh.setFrozenRows(1);
      sh.getRange("A:Z").setNumberFormat("@"); // 全部純文字：避免日期被時區平移、代碼前導 0 被吃掉
    });
    p.setProperty("SHEET_ID", ss.getId());
    Object.keys(DEFAULT_SETTINGS).forEach(k => setSetting_(k, DEFAULT_SETTINGS[k]));
  }
  if (!p.getProperty("MEDIA_FOLDER")) {
    p.setProperty("MEDIA_FOLDER", DriveApp.createFolder("赤貧軍團賣場媒體").getId());
  }
  if (!p.getProperty("ADMIN_HASH")) setAdmin_("01", "01"); // 初始帳密，後台「設定」可改
  return "OK " + p.getProperty("SHEET_ID");
}

/* ───────────── 進入點 ───────────── */
function doGet0_(e) {
  const a = (e.parameter || {}).action;
  if (a === "catalog") return out_(catalogCached_());
  if (a === "catalogKick") return out_(catalogKick_());
  if (a === "ping") return out_({ ok: true });
  if (a === "cron") return out_(cron_()); // GitHub Actions 每小時呼叫（.github/workflows/cron.yml）
  if (a === "lineSetup") return out_(lineSetup_());
  if (a === "liffSetup") return out_(liffSetup_());
  if (a === "orderStatus") return out_(orderStatus_(e.parameter));
  if ((e.parameter || {}).cb === "linelogin") return lineLoginReturn_(e.parameter);
  if (a === "member") return out_(memberCheck_(e.parameter.mt));
  if (a === "loginUrl") return out_({ ok: true, url: loginUrl_() });
  if (a === "store") { // 賣場輪詢：選門市的結果（sk 是賣場產生的一次性亂數）
    const v = CACHE_().get("store:" + String((e.parameter || {}).sk || ""));
    return out_({ ok: true, store: v ? JSON.parse(v) : null });
  }
  return out_({ ok: false, error: "unknown action" });
}

// 12-29：Google 每日額度用完時給客人看的訊息（額度約早上 9:30 重置）
function maintMsg_() { const t = Utilities.formatDate(new Date(), "Asia/Taipei", "HHmm"); return "系統維護中，暫停下單與登入，將儘速恢復，造成不便敬請見諒"; } // 2027-01-01 審查：額度是首次呼叫後 24 小時重置、時間不固定，不寫預計恢復時間 // 12-30：過了 9 點原本會寫成「明天」
function doPost0_(e) {
  // 7-11 電子地圖選完門市後，會把門市資料以表單 POST 回這裡（?cb=711），轉交回賣場
  if (e.parameter && e.parameter.cb === "711") return storeReturn_(e.parameter);
  // 綠界通知：付款結果（server→server）、ATM 取號結果、取號後導回客人
  if (e.parameter && e.parameter.cb === "ecpay") return ecpayReturn_(e.parameter);
  if (e.parameter && e.parameter.cb === "line") return lineWebhook_(e);
  if (e.parameter && e.parameter.cb === "ecpayinfo") return ecpayInfo_(e.parameter);
  if (e.parameter && e.parameter.cb === "ecpayback") return ecpayBack_(e.parameter);
  if (e.parameter && e.parameter.cb === "logi") return logiReply_(e.parameter);
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: "格式錯誤" }); }
  { const qa = String(req.action || ""); if (qa && qa !== "track" && qa.indexOf("admin_") !== 0 && qa !== "myship" && CacheService.getScriptCache().get("quotaOut")) return out_({ ok: false, error: maintMsg_() }); } // 額度用完期間：客人端動作直接回維護中
  const T0_ = Date.now(); if (/^(liffLogin|lineLogin)$/.test(String(req.action || ""))) LOGIN_T0_ = T0_;
  try {
    const a = req.action;
    if (a === "quote") { // 公開試算：品項不回傳成本、貨主、分潤
      const q = quote_(req.items, req.code, req.shipMethod, req.memberToken ? memberOf_(req.memberToken) : null, !!req.usePoints, req.homePay);
      q.lines = q.lines.map(l => ({ id: l.id, name: l.name, qty: l.qty, price: l.price, unit: l.unit, total: l.total }));
      return out_({ ok: true, quote: q });
    }
    if (a === "memberCenter") return out_(memberCenter_(req));
    if (a === "transferReport") return out_(transferReport_(req));
    if (a === "order") return out_(placeOrder_(req));
    if (a === "myship") return out_(myship_(req));
    if (a === "station") return out_(station_(req)); // 12-25 老闆自己的感熱機（Windows 印單小程式）
    if (a === "restockSub") return out_(restockSub_(req));
    if (a === "cartSync") return out_(cartSync_(req));
    if (a === "reviewSubmit") return out_(reviewSubmit_(req));
    if (a === "orderLookup") return out_(orderLookup_(req));
    if (a === "setBirthday") return out_(setBirthday_(req));
    if (a === "adminLine") {
      const hid = /^[0-9a-f]{64}$/.test(String(req.handoff || "")) ? String(req.handoff) : "";
      const r = adminLine_(req);
      if (hid) { // 主畫面 App 交接：登入結果暫存 10 分鐘，只能取一次；Safari 這邊不拿權杖
        // 安全審查 2026-12-03：交接碼在網址裡，攻擊者可自己做一條 LINE 登入連結騙管理者點 → 權杖要再加一組只顯示在管理者 Safari 畫面的 6 位數確認碼，
        // 主畫面 App 輸入正確才交出（錯 5 次作廢）
        const cc = r.ok === false ? "" : String(100000 + parseInt(Utilities.getUuid().replace(/-/g, "").slice(0, 8), 16) % 900000);
        CACHE_().put("ho:" + hid, JSON.stringify(r.ok === false ? { error: r.error } : { token: r.token, cc: cc, n: 0 }), 600);
        return out_(r.ok === false ? r : { ok: true, handoff: true, confirm: cc });
      }
      return out_(r);
    }
    if (a === "adminHandoff") {
      const hid = String(req.hid || ""); if (!/^[0-9a-f]{64}$/.test(hid)) return out_({ ok: false, error: "格式錯誤" });
      const c = CACHE_(), v = c.get("ho:" + hid); if (!v) return out_({ ok: true, wait: true });
      const h = JSON.parse(v);
      if (h.error) { c.remove("ho:" + hid); return out_({ ok: true, error: h.error }); }
      const code = String(req.code || "").replace(/\D/g, "");
      if (!code) return out_({ ok: true, need: "code" });
      if (code !== h.cc) {
        h.n = (h.n || 0) + 1;
        if (h.n >= 5) { c.remove("ho:" + hid); return out_({ ok: true, error: "確認碼錯誤次數過多，請重新以 LINE 登入" }); }
        c.put("ho:" + hid, JSON.stringify(h), 600); return out_({ ok: true, need: "code", wrong: true });
      }
      // 2027-01-01：送出確認碼若回應在路上掉了、前端重送，同一組碼 2 分鐘內仍回同一個權杖（不會變成「等待中」）
      if (!h.used) { h.used = 1; c.put("ho:" + hid, JSON.stringify(h), 120); }
      return out_({ ok: true, token: h.token });
    }
    if (a === "login") { const r = login_(req.user, req.pass); audit_({ user: String(req.user || "").normalize("NFKC").trim(), role: r.role || "" }, r.ok ? "login" : "loginFail", req, null); return out_(r); }
    if (a === "track") return out_(track_(req));
    if (a === "cartStash") return out_(cartStash_(req)); // 12-06：LINE 登入跨瀏覽器保留購物車
    if (a === "lineLogin") { const r = lineLoginPost_(req); loginTime_("oauth"); return out_(r); }
    // 12-31 手機（FB／Safari／Chrome）→ LINE App（LIFF）登入後，原本的頁面也要登入：原頁先登記一次性碼（handoffStart），
    //   LINE 裡登入完成、客人按「同步登入原本的頁面」→ handoffBind 用 LINE 那邊的會員權杖另發一組給原頁；原頁 handoffPoll 取回（碼 15 分鐘、取一次即失效）
    if (a === "handoffStart" || a === "handoffBind" || a === "handoffPoll") {
      const code = String(req.code || ""); if (!/^[0-9a-f]{24}$/.test(code)) return out_({ ok: false });
      const c = CacheService.getScriptCache(), k = "hof:" + hash_(code), v = c.get(k);
      if (a === "handoffStart") { const n = Number(c.get("hofN") || 0); if (n > 600) return out_({ ok: false }); c.put("hofN", String(n + 1), 600); if (!v) c.put(k, "w", 900); return out_({ ok: true }); }
      if (a === "handoffBind") { if (v !== "w") return out_({ ok: false, error: "已逾時，請回到原本的頁面重新登入" }); const m = memberOf_(String(req.mt || "")); if (!m) return out_({ ok: false, error: "請重新登入" });
        const mt2 = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, ""); memSave_(hash_(mt2), Object.assign({}, m, { pic: "", exp: Date.now() + 30 * 86400000 })); c.put(k, "mt:" + mt2, 900); return out_({ ok: true }); }
      if (!v || v === "w") return out_({ ok: true, wait: !!v }); c.remove(k); const mt = v.slice(3); return out_({ ok: true, mt: mt, member: memberCheck_(mt).member });
    }
    if (a === "lineHandoff") { const st = String(req.state || ""); if (!/^[0-9a-f]{32}[0-9a-zn]{0,80}$/.test(st)) return out_({ ok: false }); const c = CacheService.getScriptCache(), k = "lho:" + hash_(st), mt = c.get(k);
      if (!mt) return out_({ ok: true, wait: true }); c.remove(k); return out_({ ok: true, mt: mt, member: memberCheck_(mt).member }); }
    if (a === "lineLoginErr") { const c = CacheService.getScriptCache(), n = Number(c.get("llerrN") || 0); if (n < 200) { c.put("llerrN", String(n + 1), 3600); lineErrLog_("front:" + String(req.why || "").slice(0, 80) + "｜" + String(req.ua || "").replace(/Mozilla\/5\.0 /, "").slice(0, 90)); } return out_({ ok: true }); }
    if (a === "liffLogin") { const r = liffLogin_(req); loginTime_("liff"); return out_(r); }
    if (a && a.indexOf("admin_") === 0) {
      const me = checkToken_(req.token);
      if (!me) return out_({ ok: false, error: "auth" });
      const fn = ADMIN[a] || (typeof PUSH_ADMIN !== "undefined" && PUSH_ADMIN[a]); // 推播動作在 Push.gs
      if (!fn) return out_({ ok: false, error: "unknown action" });
      if (!can_(me, a)) return out_({ ok: false, error: "此帳號沒有權限" });
      req.me = me;
      const write = !(a === "admin_ezLogin" && req.code === undefined) && !/^admin_(all|me|users|orders|dashboard|expenses|fixedExps|ecpayStatus|lineStatus|logiStatus|audit|reviews|pushPreview|pushLog|pushMembers|invList|invLookup|restockList|invMoves|stocktakes|stocktakeGet|purchases|withdrawals|pushReg|pushPrefs|pushTest|pushUnreg|posSales|posDay|reorder|infra|printStatus|stationStatus|printPreviewGet|printPreview)$/.test(a);
      const before = write ? auditBefore_(a, req) : null;
      let out;
      try { out = Object.assign({ ok: true }, fn(req) || {}); }
      catch (err) { if (write) audit_(me, a, req, before, String(err && err.message || err)); throw err; }
      if (write) { if (!/^admin_(logiPrint|ezLogin)/.test(a)) dropCatalog_(false, a); audit_(me, a, req, before, "", out); } // 後台有寫入就讓型錄快取失效＋記錄
      return out_(out);
    }
    return out_({ ok: false, error: "unknown action" });
  } catch (err) {
    // 安全審查 2026-12-03：資料庫／外部服務的原始錯誤（含網址、回應內容）不回給前端，只記在執行紀錄
    const m = String(err && err.message || err);
    // 12-29 使用者：額度爆了客人按不下去 → 偵測到 Google 每日額度用完，回「系統維護中」，10 分鐘內同類請求直接回、不再白跑
    if (/too many times|invoked too many|單日叫用|次數過多/i.test(m)) { try { const c = CacheService.getScriptCache(); c.put("quotaOut", "1", 600); c.put("quotaOutMsg", ts_(new Date()) + " " + String(req && req.action || "") + "｜" + m.slice(0, 200), 21600); } catch (e) {} return out_({ ok: false, error: maintMsg_() }); }
    if (/^資料庫錯誤|https?:\/\/|Exception|TypeError|ReferenceError|Cannot read/.test(m)) { console.error(m); return out_({ ok: false, error: "系統忙碌，請稍後再試" }); }
    return out_({ ok: false, error: m });
  }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ───────────── 試算表存取：sheet_／rows_／upsert_／remove_ 在 Db.gs（試算表或 Supabase） ───────────── */
// 弱掃 2026-11-06：以 = + - @ 開頭的字串會被試算表當公式（公式注入），一律加 ' 前綴存成文字（讀出時 ' 不會出現）
function safeCell_(v) { return /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? "'" + v : v; }
// 讀出時把已被轉成日期／數字的舊資料還原成文字
function cell_(v) {
  if (v instanceof Date) {
    const t = Utilities.formatDate(v, "Asia/Taipei", "HH:mm");
    return Utilities.formatDate(v, "Asia/Taipei", t === "00:00" ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm");
  }
  return v;
}
// 12-28：額度事故——感熱機每 6 秒 printPull 都讀兩次設定（各一次 UrlFetch 到 Supabase），一天 2.8 萬次，超過 Apps Script 每日 UrlFetch 上限 → 全站「系統忙碌」。
//   設定改放快取 2 分鐘（寫入 settings 時 dbFlush_ 會清掉），同一次執行也只讀一次
let SETTINGS_ROWS_ = null;
function settingsRows_() {
  if (!SB_()) return rows_("settings"); // 試算表模式不需要（沒有 UrlFetch）
  if (SETTINGS_ROWS_) return SETTINGS_ROWS_;
  const c = CacheService.getScriptCache(), hit = c.get("settingsV1");
  if (hit) try { return (SETTINGS_ROWS_ = JSON.parse(hit)); } catch (e) {}
  const rows = rows_("settings").map(r => ({ key: String(r.key), value: r.value }));
  try { const j = JSON.stringify(rows); if (j.length < 90000) c.put("settingsV1", j, 600); } catch (e) {} // 2027-01-01 額度：120→600 秒（寫入設定時 dbFlush_ 會清快取）
  return (SETTINGS_ROWS_ = rows);
}
function getSettings_() {
  const s = Object.assign({}, DEFAULT_SETTINGS);
  settingsRows_().forEach(r => s[r.key] = r.value);
  s.shipFee = Number(s.shipFee) || 0;
  s.shipFeeCvs = Number(s.shipFeeCvs) || 0; s.shipFeeCvsBig = Number(s.shipFeeCvsBig) || 0;
  s.ordersOpen = bool_(s.ordersOpen);
  s.freeShipOver = Number(s.freeShipOver) || 0;
  return s;
}
function setSetting_(key, value) { upsert_("settings", "key", { key: key, value: String(value) }); SETTINGS_ROWS_ = null; }

const bool_ = v => v === true || String(v).toUpperCase() === "TRUE" || v === "1";
const json_ = (v, d) => { try { return v ? JSON.parse(v) : d; } catch (e) { return d; } };
function scale_(t) { const m = String(t || "").normalize("NFKC").match(/(?:^|[^\d.])1\s*[:/]\s*(\d{1,3})(?!\d)/); return m ? "1/" + m[1] : ""; } // 12-19：比例一律存 1/43
// ── 庫存系統 helper（2026-12-06）──
// 條碼：只留英數與 -（掃描槍有時會帶空白或換行），最長 32
const barcodeClean_ = v => String(v || "").normalize("NFKC").replace(/[^0-9A-Za-z-]/g, "").slice(0, 32);
// 12-28 使用者：有原廠條碼的商品直接用盒子上的條碼，只有配件才印 → 一個商品可有兩個條碼「店內碼,原廠碼」（第一個是印貼紙用），已印的店內碼貼紙繼續有效
const barcodeList_ = v => String(v || "").split(/[,\s]+/).map(barcodeClean_).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 3);
const barcodeOwner_ = (bc, exceptId) => rows_("products").find(x => barcodeList_(x.barcode).indexOf(bc) >= 0 && String(x.id) !== String(exceptId));
function nextStoreBarcode_(taken) { // 店內條碼 EAN-13：「20」＋10 碼亂數＋檢查碼（12-24 使用者：不要連號，比較不規則）；taken＝這次已用掉的號碼
  const used = new Set([].concat(...rows_("products").map(x => barcodeList_(x.barcode))).concat(taken || []));
  for (let i = 0; i < 50; i++) { let d = "20"; for (let k = 0; k < 10; k++) d += Math.floor(Math.random() * 10); const b = ean13_(d); if (!used.has(b)) return b; }
  throw new Error("產生條碼失敗，請再試一次");
}
function ean13_(d12) { const s = String(d12).split("").reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0); return d12 + ((10 - s % 10) % 10); }
// 寫庫存異動（一次一批）；entries＝[{productId,name,delta,after,type,ref,note,user}]
function invLog_(entries) {
  if (!entries || !entries.length) return;
  const at = ts_(new Date());
  appendRows_("invmoves", entries.map((e, i) => SHEETS.invmoves.map(c => c === "id" ? "m" + Date.now().toString(36) + i + Math.random().toString(36).slice(2, 5) : c === "at" ? at
    : e[c] === undefined || e[c] === null ? "" : String(e[c]))));
}
// 點貨同時登記採購單到貨：該商品還沒到齊的採購單依日期先後填滿；回傳實際登記的筆數
function purchaseArrive_(productId, qty) {
  const today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd");
  const open = rows_("purchases").filter(x => String(x.productId) === productId).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let left = qty, n = 0;
  open.forEach(x => { if (left <= 0) return; const arr = json_(x.arrivals, []), got = arr.reduce((a, y) => a + (Number(y.qty) || 0), 0), rem = (Number(x.qty) || 0) - got;
    if (rem <= 0) return; const take = Math.min(rem, left); arr.push({ date: today, qty: take }); left -= take; n++;
    upsert_("purchases", "id", { id: String(x.id), arrivals: JSON.stringify(arr), updatedAt: new Date().toISOString() }); });
  return n;
}
// 代售品（有貨主＋銷售抽成）：12-06 使用者「庫存跟門市都不會是代銷的商品」→ 庫存、點貨、盤點、店內條碼、收銀一律排除
const CATS_ = ["battery", "car", "parts", "wheel", "motor", "radio", "tool", "body", "charger", "fun"]; // 與 shop-core.js CATEGORIES 一致
const isConsign_ = p => !!(p && String(p.supplier || "").trim() && String(p.splitMode) === "commission");
const stLines_ = lines => { const m = {}; (lines || []).forEach(l => { const id = String(l && l.id || ""), c = Math.floor(Number(l && l.counted));
  if (/^p[0-9a-z]{1,20}$/.test(id) && c >= 0 && c <= 99999) m[id] = c; }); return Object.keys(m).slice(0, 2000).map(id => ({ id: id, counted: m[id] })); };
// 收銀當日彙總：現金淨額（銷售－退款）、行動支付淨額、筆數（不含退貨單）
function posSum_(d) {
  const L = rows_("orders").filter(o => String(o.channel) === "pos" && String(o.createdAt).slice(0, 10) === d);
  const net = m => L.filter(o => String(o.payMethod) === m).reduce((a, o) => a + (Number(o.total) || 0), 0);
  const ret = L.filter(o => String(o.refOrder));
  return { cashNet: net("Cash"), mobileNet: net("Mobile"), count: L.length - ret.length, returns: ret.length, refund: -ret.reduce((a, o) => a + (Number(o.total) || 0), 0), total: L.reduce((a, o) => a + (Number(o.total) || 0), 0) };
}
// LINE 登入跨瀏覽器保留購物車（2026-12-06）：在 FB／Safari 按 LINE 登入，回來常開在另一個瀏覽器 → 購物車不見、客人放棄。
// 登入前把購物車（只有商品編號與數量，不含姓名電話）暫存 30 分鐘，暫存碼帶在 OAuth state 裡；回來後讀一次就刪。
function cartStash_(req) {
  const c = CACHE_();
  if (req.op === "get") {
    const k = String(req.k || ""); if (!/^[0-9a-f]{24}$/.test(k)) return { ok: false, error: "bad" };
    const v = c.get("cst:" + k); if (!v) return { ok: true, items: [] };
    c.remove("cst:" + k); return { ok: true, items: json_(v, []) };
  }
  const n = Number(c.get("cst:all") || 0); if (n > 600) return { ok: false, error: "busy" }; // 全站 10 分鐘上限
  c.put("cst:all", String(n + 1), 600);
  const items = (Array.isArray(req.items) ? req.items : []).slice(0, 50).map(l => ({ id: String(l && l.id || ""), qty: Math.floor(Number(l && l.qty)) }))
    .filter(l => /^p[0-9a-z]{1,20}$/.test(l.id) && l.qty >= 1 && l.qty <= 99);
  if (!items.length) return { ok: false, error: "empty" };
  const k = Utilities.getUuid().replace(/-/g, "").slice(0, 24);
  c.put("cst:" + k, JSON.stringify(items), 1800);
  return { ok: true, k: k };
}
function stocktake_(x) { return { id: String(x.id), at: String(x.at), status: String(x.status), scope: String(x.scope || ""), user: String(x.user || ""), note: String(x.note || ""),
  lines: json_(x.lines, []), doneAt: String(x.doneAt || ""), doneBy: String(x.doneBy || "") }; }
// ── 多國語言（2026-12-09）：商品名稱與說明自動翻譯（Apps Script 內建 Google 翻譯）──
const I18N_LANGS_ = ["en", "zh-CN", "vi", "th"];
// 品牌名不給 Google 逐字翻（12-09：「問南風」被翻成 Ask the South Wind）→ 翻譯前換成代號、翻完換回各語言的固定寫法
const I18N_TERMS_ = [["問南風", { en: "問南風", "zh-CN": "问南风", vi: "問南風", th: "問南風" }], ["美嘉欣", { en: "MJX", "zh-CN": "美嘉欣", vi: "MJX", th: "MJX" }],
  ["匯納", { en: "HUINA", "zh-CN": "汇纳", vi: "HUINA", th: "HUINA" }], ["赤貧軍團", { en: "赤貧軍團", "zh-CN": "赤贫军团", vi: "赤貧軍團", th: "赤貧軍團" }]];
function i18nTr_(text, to) {
  if (!text) return "";
  let t = String(text).replace(/（[\u3400-\u9fff]+）/g, m => to === "zh-CN" ? m : " "); // 搜尋用的中文括號註記（路華、雪鐵龍…）外文版拿掉
  I18N_TERMS_.forEach(([k], i) => { t = t.split(k).join(" BRANDX" + "ABCDEFGH"[i] + " "); });
  let out = LanguageApp.translate(t, "zh-TW", to);
  if (/[\u0400-\u04ff]/.test(out) && to !== "ru") out = LanguageApp.translate(t, "zh-TW", to); // 偶爾夾俄文字母（12-09 泰文實例），重翻一次
  I18N_TERMS_.forEach(([, v], i) => { out = out.split("BRANDX" + "ABCDEFGH"[i]).join(v[to]); });
  if (to === "th") out = out.replace(/ลิ[\u0400-\u04ff]+ส์/g, "ลิขสิทธิ์"); // Google 固定翻錯的「授權」（ลิценส์）
  return out.replace(/\s{2,}/g, " ").trim();
}
const i18nSrc_ = r => "v4" + hash_(String(r.name || "") + "\n" + String(r.desc || "")).slice(0, 12);
const i18nStale_ = r => { const v = json_(typeof r.i18n === "string" ? r.i18n : JSON.stringify(r.i18n || {}), {}); return v.src !== i18nSrc_(r); };
function i18nMake_(r) {
  const o = { src: i18nSrc_(r) }, name = String(r.name || ""), desc = String(r.desc || "");
  I18N_LANGS_.forEach(l => { try { o[l] = { n: i18nTr_(name, l), d: i18nTr_(desc, l) }; } catch (e) {} });
  return o;
}
function product_(r) {
  const o = {
    id: String(r.id), name: String(r.name), category: String(r.category || ""),
    price: Number(r.price) || 0, listPrice: Number(r.listPrice) || 0, desc: String(r.desc || ""),
    images: json_(r.images, []), tiers: json_(r.tiers, []),
    stock: r.stock === "" || r.stock === null ? -1 : Number(r.stock),
    active: bool_(r.active), hot: bool_(r.hot), sort: Number(r.sort) || 0, cvsOk: bool_(r.cvsOk), brand: String(r.brand || "").trim(),
    // 代銷：supplier＝供貨商（空白＝自有商品）、commission＝我方抽成 %、preorder＝此商品暫不開放下單（即將開賣）
    supplier: String(r.supplier || "").trim(), commission: Number(r.commission) || 0, preorder: bool_(r.preorder),
    // 拆帳（2026-11-09）：cost＝每件成本；splitMode＝profit 淨利分成（扣成本與所有支出後依成數拆）／commission 銷售抽成（我方淨賺售價的 X%，支出由貨主負擔）；
    // costBy＝成本誰出資（us 我方／owner 貨主；貨主出資時成本先還給貨主）。成本只給後台，型錄會拿掉。
    cost: Number(r.cost) || 0, splitMode: String(r.splitMode || "profit") === "commission" ? "commission" : "profit", costBy: String(r.costBy || "us") === "owner" ? "owner" : "us",
    // 包裝：一個 7-11 交貨便／一箱黑貓宅急便各可裝幾件（0＝不限，整單一個包裹）
    cvsPer: Number(r.cvsPer) || 0, homePer: Number(r.homePer) || 0,
    // 12-19 使用者：大件走 7-11「120cm 大材積」（45×40×35 專用箱、每件一包、運費 shipFeeCvsBig）
    cvsBig: bool_(r.cvsBig),
    dims: String(r.dims || ""), weight: Number(r.weight) || 0,
    // 同款多色（2026-11-30）：group 相同的商品在賣場合成一張卡，商品頁切換 groupLabel（例：飆速黃）
    group: String(r.group || "").trim(), groupLabel: String(r.groupLabel || "").trim(),
    // 限時特價：salePrice 在 saleStart～saleEnd（台北時間 yyyy-MM-dd HH:mm，空白＝不限）之間生效
    salePrice: Number(r.salePrice) || 0, saleStart: String(r.saleStart || ""), saleEnd: String(r.saleEnd || ""),
    related: String(r.related || "").split(",").map(x => x.trim()).filter(Boolean), // 搭配推薦（手動指定的商品編號）
    kit: String(r.kit || "").split(",").map(x => x.trim()).filter(x => /^p[0-9a-z]{1,20}$/.test(x)), // 12-27 套裝內容：買 1 組＝各單品扣 1（例：工程五兄弟）
    // 預購收單（2026-12-03）：preorderOpen＝缺貨中／庫存不足時仍可下單（到貨後出貨）；preorderEta＝預計到貨（自由文字，例：12 月中）
    preorderOpen: bool_(r.preorderOpen), preorderEta: String(r.preorderEta || "").trim(), preMode: preModeOf_(r), // 2027-01-01 預購方式：pay 預購收款／confirm 到貨確認
    // 比例（12-03 規格篩選）：後台可填；空白時從品名／說明的「1:64」自動帶出（舊商品不必回填）。scaleAuto＝目前是自動帶出的
    scale: scale_(r.scale) || scale_(String(r.name || "") + " " + String(r.desc || "")), scaleAuto: !scale_(r.scale),
    // 庫存系統（12-06）：barcode＝條碼（原廠或店內碼）、storeOnly＝門市限定（不上網路賣場、網路不能下單）。兩者只給後台
    barcode: String(r.barcode || "").trim(), storeOnly: bool_(r.storeOnly),
    // 多國語言（12-09）：{en:{n,d},"zh-CN":{n,d},vi:{n,d},th:{n,d},src:原文雜湊}，存商品時自動翻譯
    i18n: (v => (v && typeof v === "object" ? v : json_(v, {})))(r.i18n),
  };
  // 寄送方式由使用者自己決定（2026-11-30：小件 7-11、大件黑貓，不量尺寸）；舊的尺寸資料由 migrateSimpleShip_ 換成 cvsOk／cvsPer
  return o;
}
function video_(r) {
  return { id: String(r.id), title: String(r.title || ""), src: String(r.src || ""), poster: String(r.poster || ""),
           productId: String(r.productId || ""), active: bool_(r.active), sort: Number(r.sort) || 0,
           kind: String(r.kind || "boss") === "product" ? "product" : "boss" }; // boss＝老闆開箱（首頁橫滑）／product＝商品影片（只在商品頁）
}
function code_(r) {
  return { code: String(r.code), type: String(r.type || "percent"), value: Number(r.value) || 0,
           minSpend: Number(r.minSpend) || 0, startAt: String(r.startAt || ""), endAt: String(r.endAt || ""),
           limit: r.limit === "" ? 0 : Number(r.limit) || 0, used: Number(r.used) || 0,
           active: bool_(r.active), note: String(r.note || ""), member: bool_(r.member) };
}

/* ───────────── 公開：型錄 ───────────── */
// 已售數量＝未取消訂單的件數加總（賣場「熱門」排序用）
function withSold_(products) {
  const sold = {};
  rows_("orders").forEach(o => {
    if (String(o.status) === "已取消") return;
    json_(o.items, []).forEach(i => sold[i.id] = (sold[i.id] || 0) + (Number(i.qty) || 0));
  });
  products.forEach(p => p.sold = sold[p.id] || 0);
  return products;
}
// 近 7 天看過的人數（12-14 使用者：讓客人看到人氣，用真實流量）：商品頁瀏覽 distinct 訪客，同款群組合併計算；弱掃流量不算
function withViews_(products) {
  try {
    const from = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), "Asia/Taipei", "yyyy-MM-dd HH:mm:ss");
    const key = {}; products.forEach(p => key[p.id] = p.group ? "g:" + p.group : p.id);
    const seen = {};
    trafficWindow_(from).ev.forEach(e => {
      if (e.type !== "product" || !key[e.pid] || /^pentest/.test(e.vid)) return;
      (seen[key[e.pid]] = seen[key[e.pid]] || {})[e.vid] = 1;
    });
    products.forEach(p => p.views7 = Object.keys(seen[key[p.id]] || {}).length);
  } catch (e) {}
  // 2027-01-02 首批額滿後顯示「第二批預購」：有 preCap 的商品帶 preLeft（首批剩餘台數）
  try { const cap = json_(getSettings_().preCap, {}), ids = Object.keys(cap); if (ids.length) { const used = {}; rows_("orders").forEach(o => { if (String(o.status) === "已取消") return; json_(o.items, []).forEach(i => { if (i.pre && cap[i.id] > 0) used[i.id] = (used[i.id] || 0) + (Number(i.qty) || 0); }); });
    products.forEach(p => { if (cap[p.id] > 0) p.preLeft = Math.max(0, cap[p.id] - (used[p.id] || 0)); }); } } catch (e) {}
  // 2027-01-02 使用者：缺貨商品顯示「已有 N 人登記到貨通知」→ 尚未通知的登記人數（同一人不重複；真實數字）
  try { const w = {}; rows_("restock").forEach(r => { if (String(r.notifiedAt || "")) return; (w[String(r.productId)] = w[String(r.productId)] || {})[String(r.uid)] = 1; });
    products.forEach(p => { const n = Object.keys(w[p.id] || {}).length; if (n) p.waitN = n; }); } catch (e) {}
  return products;
}
// 一次性資料調整（只跑一次，用指令碼屬性記號）：2026-11-08 建立入會禮折扣碼 WELCOME50（折 $50）並設為 LINE 入會禮
function migrate_() {
  const p = PROPS_();
  if (p.getProperty("MIG_WELCOME50")) return;
  p.setProperty("MIG_WELCOME50", "1");
  if (!rows_("codes").some(c => String(c.code).toUpperCase() === "WELCOME50"))
    upsert_("codes", "code", { code: "WELCOME50", type: "amount", value: "50", minSpend: "0", startAt: "", endAt: "", limit: "0", used: "0", active: "TRUE", note: "LINE 入會禮", member: "TRUE" });
  if (!String(getSettings_().welcomeCode || "")) setSetting_("welcomeCode", "WELCOME50");
}
// 2026-11-08：AE86 加一張繁體中文版的「配件內容」圖（原圖簡體，重製後放網站 media/），排第 2 張
function migrateAe86_() {
  const p = PROPS_();
  if (p.getProperty("MIG_AE86PACK")) return;
  p.setProperty("MIG_AE86PACK", "1");
  const r = rows_("products").find(x => /AE86/.test(String(x.name))); if (!r) return;
  const imgs = json_(r.images, []), src = "media/ae86-pack.jpg";
  if (imgs.indexOf(src) >= 0) return;
  imgs.splice(Math.min(1, imgs.length), 0, src);
  upsert_("products", "id", { id: String(r.id), images: JSON.stringify(imgs), updatedAt: new Date().toISOString() });
}
// 2026-11-09：迷你甩尾車九款填入包裝尺寸（網路查證：JXC SP4301 盒裝 23×19×10 cm、約 468 g，rc-wing／arrishobby 商品頁）
function migrateDims_() {
  const p = PROPS_(); if (p.getProperty("MIG_JXCDIMS")) return; p.setProperty("MIG_JXCDIMS", "1");
  rows_("products").filter(r => /迷你漂移遙控車|JXC/.test(String(r.name)) && !String(r.dims || "")).forEach(r =>
    upsert_("products", "id", { id: String(r.id), dims: "23,19,10", weight: "0.47", updatedAt: new Date().toISOString() }));
}
// 2026-11-09 使用者：目前不設免運 → 門檻歸零（之後要再開，到後台「免運門檻」填金額即可）
function migrateNoFreeShip_() {
  const p = PROPS_(); if (p.getProperty("MIG_NOFREESHIP")) return; p.setProperty("MIG_NOFREESHIP", "1");
  setSetting_("freeShipOver", "0");
}
// 2026-11-09：Supra 性能白原廣告圖下半被截斷 → 換成 JXC 官網（jxcmodel.com/product/toyota-supra）的完整原廠圖（前側＋後側）
function migrateSupraWhite_() {
  const p = PROPS_(); if (p.getProperty("MIG_SUPRAWHITE")) return; p.setProperty("MIG_SUPRAWHITE", "1");
  const r = rows_("products").find(x => /Supra/.test(String(x.name)) && /性能白/.test(String(x.name))); if (!r) return;
  const imgs = json_(r.images, []);
  const out = [imgs[0], "media/supra-white-front.jpg", "media/supra-white-rear.jpg"].concat(imgs.slice(2)).filter(Boolean);
  upsert_("products", "id", { id: String(r.id), images: JSON.stringify(out), updatedAt: new Date().toISOString() });
}
// 2026-11-09：其餘車款也補 JXC 官網原廠圖（jxcmodel.com：PO4302 GT3 RS、Toyota Supra、Supra 1087X、AE4386），插在封面後面
function migrateOfficialImgs_() {
  const p = PROPS_(); if (p.getProperty("MIG_OFFICIAL")) return; p.setProperty("MIG_OFFICIAL", "1");
  const M = [[/GT3RS 競速黃/, ["gt3rs-yellow-front", "gt3rs-yellow-rear"]], [/GT3RS 競速紅/, ["gt3rs-red-front", "gt3rs-red-rear"]],
    [/GT3RS 賽車彩繪/, ["gt3rs-livery-front", "gt3rs-livery-rear"]], [/1087X/, ["1087x-side", "1087x-alt", "1087x-box"]],
    [/Supra 飆速黃/, ["supra-yellow-front", "supra-yellow-rear"]], [/Supra 飆速紅/, ["supra-red-front"]],
    [/Supra 經典白/, ["supra-white-front", "supra-white-rear"]], [/AE86/, ["ae86-white-front", "ae86-white-rear"]]];
  rows_("products").forEach(r => {
    const m = M.find(x => x[0].test(String(r.name))); if (!m) return;
    const imgs = json_(r.images, []), add = m[1].map(n => "media/" + n + ".jpg").filter(x => imgs.indexOf(x) < 0); if (!add.length) return;
    upsert_("products", "id", { id: String(r.id), images: JSON.stringify([imgs[0]].concat(add, imgs.slice(1))), updatedAt: new Date().toISOString() });
  });
}
// 2026-11-09：1087X 實際是 Supra 車身 → 封面改用原廠 Supra 1087X 重製（media/1087x-cover.jpg），拿掉舊的 GT3RS 外型廣告圖；
// 全系列九宮格也重做（media/series.jpg）取代各商品原本雲端硬碟那張
function migrate1087_() {
  const p = PROPS_(); if (p.getProperty("MIG_1087SUPRA")) return; p.setProperty("MIG_1087SUPRA", "1");
  const OLD_SERIES = "drive:1IeQcnaVxbYqbR8-z_dE1Ov6WZNOhcf38";
  rows_("products").forEach(r => {
    let imgs = json_(r.images, []);
    if (/1087X/.test(String(r.name))) imgs = ["media/1087x-cover.jpg", "media/1087x-side.jpg", "media/1087x-alt.jpg", "media/1087x-box.jpg", "media/series.jpg"];
    else imgs = imgs.map(x => x === OLD_SERIES ? "media/series.jpg" : x);
    upsert_("products", "id", { id: String(r.id), images: JSON.stringify(imgs), updatedAt: new Date().toISOString() });
  });
}
// 2026-11-09 使用者：「直接幫我做」→ 正式開賣：開放下單、九款迷你甩尾車取消即將開賣
function migrateGoLive_() {
  const p = PROPS_(); if (p.getProperty("MIG_GOLIVE")) return; p.setProperty("MIG_GOLIVE", "1");
  setSetting_("ordersOpen", "TRUE");
  rows_("products").filter(r => bool_(r.preorder)).forEach(r => upsert_("products", "id", { id: String(r.id), preorder: "FALSE", updatedAt: new Date().toISOString() }));
}
// 2026-11-09：老闆 IG @haolaba 的 12 支開箱 Reels 加進賣場「老闆開箱」（封面 media/ig/<代碼>.jpg；排在原本短影音之後）
function migrateIg_() {
  const p = PROPS_(); if (p.getProperty("MIG_IG")) return; p.setProperty("MIG_IG", "1");
  const R = [["DfCvJhwAVW-", "SCANIA 大拖車頭上線"], ["DdjUHulgwbU", "問南風 EVO 迷你甩尾車上線"], ["DdbouYwgKgb", "SCANIA 甩尾拖車頭上線"], ["DezCPOyAzoH", "1/43 暴力鴨改殼套件"],
    ["Deo-rdggD6l", "性價比最高的拖車頭"], ["Deo7Lc0ApQN", "問南風垃圾桶上線"], ["DemgOZqgf_A", "打造蜘蛛人專屬遙控車"], ["DeZeR3ugLuh", "問南風甩尾車系列大補貨"],
    ["DeZbTgTAnRN", "問南風系列再次大補貨"], ["DeWvyuDAkxW", "幫爸爸介紹遙控車"], ["DePERnfgRM_", "跌倒會自己起來的車"], ["DeMYtyAAwGr", "TOYOTA Yaris 1/43 甩尾車上線"]];
  const have = rows_("videos").map(v => String(v.src));
  R.forEach((r, i) => { const src = "https://www.instagram.com/reel/" + r[0] + "/"; if (have.indexOf(src) >= 0) return;
    upsert_("videos", "id", { id: "ig" + r[0].replace(/[^\w]/g, ""), title: r[1], src: src, poster: "media/ig/" + r[0] + ".jpg", productId: "", active: "TRUE", sort: String(100 + i), updatedAt: new Date().toISOString() }); });
}
// 2026-11-09 使用者：老闆開箱只要影片（不要 IG 介面）→ 改用下載的原始 MP4（media/ig/<代碼>.mp4，老闆本人授權）；焦點推薦停用、九款宣傳影片下架
function migrateIgMp4_() {
  const p = PROPS_(); if (p.getProperty("MIG_IGMP4")) return; p.setProperty("MIG_IGMP4", "1");
  rows_("videos").forEach(v => {
    const m = String(v.src).match(/instagram\.com\/(?:[\w.]+\/)?(?:reel|reels|p)\/([\w-]+)/);
    if (m) upsert_("videos", "id", { id: String(v.id), src: "media/ig/" + m[1] + ".mp4", updatedAt: new Date().toISOString() });
    else if (/九款登場/.test(String(v.title))) upsert_("videos", "id", { id: String(v.id), active: "FALSE", updatedAt: new Date().toISOString() });
  });
}
// 2026-11-09 使用者：沒有 LINE 會員也能下單（結帳時提醒一次，不強制）
function migrateNoRequireLine_() { const p = PROPS_(); if (p.getProperty("MIG_NOREQLINE")) return; p.setProperty("MIG_NOREQLINE", "1"); setSetting_("requireLine", "FALSE"); }
// 2026-11-09 使用者：保時捷（GT3RS 三款）與 1087X 不賣，只賣 5 款 → 下架（不刪除，訂單與報表保留）
function migrateNoPorsche_() {
  const p = PROPS_(); if (p.getProperty("MIG_NOPORSCHE2")) return; p.setProperty("MIG_NOPORSCHE2", "1");
  rows_("products").filter(r => /GT3RS|1087X/.test(String(r.name))).forEach(r => upsert_("products", "id", { id: String(r.id), active: "FALSE", updatedAt: new Date().toISOString() }));
}
// 2026-11-10 使用者：還沒跟老闆談好，先不賣 → 關閉下單（商品照常展示、顯示即將開賣）；要開賣到後台「設定 → 賣場 → 開放下單」打勾
function migrateCloseOrders_() { const p = PROPS_(); if (p.getProperty("MIG_CLOSE1110")) return; p.setProperty("MIG_CLOSE1110", "1"); setSetting_("ordersOpen", "FALSE"); }
// 2026-11-15 使用者：老闆 IG 有新的開箱 → 3 支加進「老闆開箱」最前面（MP4＋封面放 media/ig/）
function migrateIg1115_() {
  const p = PROPS_(); if (p.getProperty("MIG_IG1115")) return; p.setProperty("MIG_IG1115", "1");
  const R = [["Dfw66zdALML", "姪女來遙控車店直接混熟"], ["Dfw4PH0gtE1", "甩尾拖車頭三兄弟上線"], ["DfpYclvAoL2", "時速 100 公里"]];
  const have = rows_("videos").map(v => String(v.src));
  R.forEach((r, i) => { const src = "media/ig/" + r[0] + ".mp4"; if (have.indexOf(src) >= 0) return;
    upsert_("videos", "id", { id: "ig" + r[0].replace(/[^\w]/g, ""), title: r[1], src: src, poster: "media/ig/" + r[0] + ".jpg", productId: "", active: "TRUE", sort: String(97 + i), kind: "boss", updatedAt: new Date().toISOString() }); });
}
// 2026-11-19 使用者：不串綠界金流與物流；7-11 改賣貨便取貨付款、黑貓改銀行轉帳，寄件代碼手動建（只跑一次）
function migrateNoEcpay_() {
  const p = PROPS_(); if (p.getProperty("MIG_NOECPAY1119")) return; p.setProperty("MIG_NOECPAY1119", "1");
  p.setProperty("ECPAY_ON", "FALSE"); p.setProperty("MIG_LOGILIVE", "1");
  setSetting_("logiOn", "FALSE"); setSetting_("logiAuto", "FALSE");
  setSetting_("logiFeeCvs", "36.2"); // 賣貨便常溫店取 2026 優惠運費 38 元（含稅；logiFee_ 會 ×1.05）
}
// 2026-11-19 使用者：運費「是多少就收多少」由客人付 → 7-11 賣貨便照實際 38 元收（黑貓等簽約價再改）
function migrateCvs38_() { const p = PROPS_(); if (p.getProperty("MIG_CVS38")) return; p.setProperty("MIG_CVS38", "1"); setSetting_("shipFeeCvs", "38"); }
// 2026-11-30 寄送簡化：有填尺寸的商品，把當時算出的結果（可否 7-11、7-11 一單幾件）寫成手動設定，清掉尺寸；黑貓一律一單一箱運費
function migrateSimpleShip_() {
  const p = PROPS_(); if (p.getProperty("MIG_SIMPLESHIP")) return; p.setProperty("MIG_SIMPLESHIP", "1");
  rows_("products").forEach(r => {
    const c = packCaps_(String(r.dims || ""), Number(r.weight) || 0);
    upsert_("products", "id", Object.assign({ id: String(r.id), dims: "", weight: "0", homePer: "0" }, c ? { cvsOk: c.cvs > 0 ? "TRUE" : "FALSE", cvsPer: String(c.cvs) } : {}));
  });
}

// 2026-11-30 同款多色：四款 Supra 迷你漂移車合成一張卡（AE86 車型不同，單獨一張）
function migrateGroupSupra_() {
  const p = PROPS_(); if (p.getProperty("MIG_GROUP_SUPRA")) return; p.setProperty("MIG_GROUP_SUPRA", "1");
  rows_("products").forEach(r => { const m = String(r.name).match(/迷你漂移遙控車｜Supra (.+)$/); if (m && !String(r.group || "")) upsert_("products", "id", { id: String(r.id), group: "Supra 迷你漂移車", groupLabel: m[1].trim() }); });
}
// 2026-11-30 使用者：7-11 取貨免運（賣貨便 38 元由我方吸收，報表記物流成本）、大件黑貓照收運費
function migrateCapital_() { // 2026-12-02：合夥初始資金 20 萬（兩人各出資 10 萬，見合夥議定表）；已有設定就不動
  const p = PROPS_(); if (p.getProperty("MIG_CAPITAL")) return; p.setProperty("MIG_CAPITAL", "1");
  if (!(Number(getSettings_().capital) > 0)) setSetting_("capital", "200000");
}
function migrateNoHome_() { // 2026-12-01 使用者：黑貓暫時先不用 → 只開 7-11（後台 設定 → 賣場 可再打開）
  const p = PROPS_(); if (p.getProperty("MIG_NOHOME")) return; p.setProperty("MIG_NOHOME", "1"); setSetting_("homeOn", "FALSE");
}
function migrateHomeCod_() { // 2026-11-30：黑貓一律貨到付款，不再顯示轉帳
  const p = PROPS_(); if (p.getProperty("MIG_HOMECOD")) return; p.setProperty("MIG_HOMECOD", "1");
  setSetting_("homeCod", "TRUE"); setSetting_("bankInfo", "");
}
function migrateCvsFree_() {
  const p = PROPS_(); if (p.getProperty("MIG_CVSFREE")) return; p.setProperty("MIG_CVSFREE", "1");
  setSetting_("shipFeeCvs", "0"); setSetting_("shipBarOn", "TRUE"); setSetting_("shipBar", "7-11 取貨免運");
}
function kitFill_(all) { const by = {}; all.forEach(p => by[p.id] = p); all.forEach(p => { if (p.kit && p.kit.length) p.stock = kitStock_(p, by); }); return all; }
function catalog_() {
  migrateNoEcpay_(); migrateCvs38_();
  migrateCloseOrders_();
  migrateNoPorsche_();
  migrateNoRequireLine_();
  migrateIg_(); migrateIgMp4_(); migrateIg1115_();
  migrateGoLive_();
  migrateSimpleShip_(); migrateGroupSupra_(); migrateCvsFree_(); migrateHomeCod_(); migrateNoHome_(); migrateCapital_();
  migrate_(); migrateAe86_(); migrateDims_(); migrateNoFreeShip_(); migrateSupraWhite_(); migrateOfficialImgs_(); migrate1087_();
  try { expireOrders_(); } catch (e) {}
  try { remindWelcome_(); } catch (e) {}
  const bySort = (a, b) => a.sort - b.sort;
  const s = getSettings_();
  return {
    ok: true,
    products: withExtras_(withViews_(withSold_(kitFill_(rows_("products").map(product_)).filter(p => p.active && !p.storeOnly))).sort(bySort)).map(p => { delete p.cost; delete p.splitMode; delete p.costBy; delete p.supplier; delete p.commission; delete p.dims; delete p.weight; delete p.barcode; delete p.storeOnly; return p; }),
    videos: rows_("videos").map(video_).filter(v => v.active && v.src).sort(bySort),
    settings: { catKick: s.catKick === "TRUE", ordersOpen: s.ordersOpen, requireLine: s.requireLine !== "FALSE", payReady: ecpayCfg_().ready, bankInfo: String(s.bankInfo || ""), transferDays: Number(s.transferDays) || 3, homeCod: s.homeCod === "TRUE", payTest: ecpayCfg_().stage, homeOn: s.homeOn !== "FALSE", shipFee: s.shipFee, postFeeBy: json_(s.postFeeBy, {}), shipFeeCvs: s.shipFeeCvs, shipFeeCvsBig: s.shipFeeCvsBig, freeShipOver: s.freeShipOver, lineUrl: s.lineUrl, notice: s.notice, noticeTitle: String(s.noticeTitle || ""), noticeImg: String(s.noticeImg || ""), noticeUntil: String(s.noticeUntil || ""), shipBarOn: bool_(s.shipBarOn), shipBar: s.shipBar, hotWords: s.hotWords, points: pointCfg_(), welcome: (w => w && { label: w.label, minSpend: w.minSpend })(welcomeInfo_()), birthday: !!birthdayInfo_(), now: Date.now(),
      bundles: bundlesOn_(), gift: (g => g && { min: g.min, text: g.text, pid: g.pid, end: g.end })(giftCfg_()), fbPixelId: String(s.fbPixelId || "").replace(/\D/g, "").slice(0, 20), invoiceOn: bool_(s.invoiceOn), refOn: bool_(s.refOn) },
  };
}

/* ───────────── 計價（前台 shop.html 的 price() 必須跟這裡一致） ───────────── */
// 數量優惠：tiers = [{qty, price}]，買到 qty 件以上，每件都用該單價；取符合的最低單價。
const tpe_ = s => s ? Date.parse(String(s).replace(" ", "T") + (String(s).length <= 16 ? ":00" : "") + "+08:00") || 0 : 0;
function onSale_(p, now) { now = now || Date.now();
  return p.salePrice > 0 && p.salePrice < p.price && (!p.saleStart || now >= tpe_(p.saleStart)) && (!p.saleEnd || now < tpe_(p.saleEnd)); }
const effPrice_ = p => onSale_(p) ? p.salePrice : p.price;
function unitPrice_(p, qty) {
  let u = effPrice_(p);
  (p.tiers || []).forEach(t => { if (qty >= Number(t.qty) && Number(t.price) > 0 && Number(t.price) < u) u = Number(t.price); });
  return u;
}
function today_() { return Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"); }
function codeCheck_(c, subtotal) {
  if (!c || !c.active) return "折扣碼無效";
  const d = today_();
  if (c.startAt && d < c.startAt) return "折扣碼尚未開始";
  if (c.endAt && d > c.endAt) return "折扣碼已過期";
  if (c.limit > 0 && c.used >= c.limit) return "折扣碼已用完";
  if (subtotal < c.minSpend) return "未達最低消費 $" + c.minSpend;
  return "";
}
/* ── 套組價／滿額贈（2026-12-03，使用者：「先做，先不要使用」→ 兩者預設關閉）──
   套組存設定 bundles（JSON 陣列）：{id, name, on, items:[{id, qty}], price（套組價）或 pct（折扣 %）}。
   計算（shop.html 的 bundleCalc 必須一致）：
   ① 每個品項先照原規則算單價（限時特價、多件優惠，取最低）＝ line.unit
   ② 一組的「原價」＝Σ 套組數量 × line.unit；套組價＝price，或 Σ 套組數量 × 特價後單價 ×（100−pct）%
   ③ 每組折扣＝原價 − 套組價（≤0 不套用，所以多件優惠已經比套組便宜時不會再折）
   ④ 多個套組：依每組折扣大到小，各自套用最多組數，用掉的件數不重複使用
   ⑤ 折扣碼、免運門檻、積分上限、滿額贈都以「扣掉套組折扣後」的金額計算；報表把套組折扣跟折扣碼一樣依品項金額比例分攤
   滿額贈存設定 giftOn／giftMin／giftText／giftPid（選填，贈品商品編號）／giftStart／giftEnd。 */
function bundlesAll_() { return json_(getSettings_().bundles, []).filter(b => b && Array.isArray(b.items)); }
function bundlesOn_() { return bundlesAll_().filter(b => b.on && b.items.length >= 2); }
function bundleApply_(lines, prods) {
  const unit = {}, left = {}, used = []; let discount = 0;
  lines.forEach(l => { unit[l.id] = l.unit; left[l.id] = (left[l.id] || 0) + l.qty; });
  const cands = bundlesOn_().filter(b => b.items.every(i => unit[i.id] !== undefined)).map(b => {
    const reg = b.items.reduce((a, i) => a + i.qty * unit[i.id], 0);
    const price = Number(b.price) > 0 ? Number(b.price) : Math.round(b.items.reduce((a, i) => a + i.qty * effPrice_(prods[i.id]), 0) * (100 - (Number(b.pct) || 0)) / 100);
    return { b: b, per: reg - price };
  }).filter(x => x.per > 0).sort((a, b) => b.per - a.per);
  cands.forEach(x => {
    const k = Math.min.apply(null, x.b.items.map(i => Math.floor((left[i.id] || 0) / i.qty))); if (k <= 0) return;
    x.b.items.forEach(i => left[i.id] -= k * i.qty);
    discount += k * x.per; used.push({ id: x.b.id, name: x.b.name, sets: k, discount: k * x.per });
  });
  return { discount: discount, used: used };
}
function giftCfg_() {
  const s = getSettings_(); if (!bool_(s.giftOn)) return null;
  const min = Number(s.giftMin) || 0, text = String(s.giftText || "").trim(), now = Date.now();
  if (min <= 0 || !text || (s.giftStart && now < tpe_(s.giftStart)) || (s.giftEnd && now >= tpe_(s.giftEnd))) return null;
  const pid = String(s.giftPid || "").trim();
  if (pid) { const p = rowsBy_("products", "id", [pid]).map(product_)[0]; if (!p || p.stock === 0) return null; } // 贈品送完＝活動自動停止
  return { min: min, text: text, pid: pid, end: String(s.giftEnd || "") };
}
function giftLine_(g) {
  const p = g.id ? rowsBy_("products", "id", [g.id]).map(product_)[0] : null;
  return { id: g.id || "gift", name: "【贈品】" + g.text, qty: 1, retail: 0, price: 0, unit: 0, total: 0, gift: true,
    supplier: p ? p.supplier : "", commission: p ? p.commission : 0, cost: p ? p.cost : 0, splitMode: p ? p.splitMode : "profit", costBy: p ? p.costBy : "us" };
}
// 後台存設定時驗證套組（防止格式錯誤讓賣場計價壞掉）
function cleanBundles_(v) {
  const arr = json_(typeof v === "string" ? v : JSON.stringify(v || []), []);
  if (!Array.isArray(arr)) throw new Error("套組格式錯誤");
  return JSON.stringify(arr.slice(0, 30).map((b, n) => {
    const items = (Array.isArray(b.items) ? b.items : []).map(i => ({ id: String(i.id || ""), qty: Math.max(1, Math.min(20, Math.floor(Number(i.qty) || 1))) }))
      .filter((i, k, a) => /^p[0-9a-z]+$/.test(i.id) && a.findIndex(x => x.id === i.id) === k).slice(0, 6);
    const price = Math.max(0, Math.round(Number(b.price) || 0)), pct = price ? 0 : Math.max(0, Math.min(90, Number(b.pct) || 0));
    if (items.length < 2) throw new Error("套組「" + (b.name || n + 1) + "」至少要 2 項商品");
    if (!price && !pct) throw new Error("套組「" + (b.name || n + 1) + "」請填套組價或折扣 %");
    return { id: /^b[0-9a-z]+$/.test(String(b.id || "")) ? String(b.id) : "b" + (Date.now() + n).toString(36), name: String(b.name || "").normalize("NFKC").trim().slice(0, 30) || "套組優惠",
      on: !!b.on, items: items, price: price, pct: pct };
  }));
}
/* 7-11 自動拆單（12-23 使用者：購物車超過一個 7-11 包裹 → 客人按一次送出，後台自動拆成多張單，每張一個包裹）
   一件一件裝箱：一般商品依「每包可裝幾件」占比，由大到小放進第一個裝得下的包裹；配件（cvsPer≥30）另有自己的 30 件空間、
   不佔一般商品的位置；cvsPer 0（不佔空間）放第一包。前台 shop.html packCvs 同一算法。回傳 [[{id,qty}], …]，一個陣列＝一個包裹 */
// 一件分兩包（12-23 使用者：1/24 拖車一組裝不進一個賣貨便，要拆兩筆）：cvsPer＝-2，每組拆成「拖車頭」「拖板」各佔一整包；
// 價格拖車頭 2/3、拖板 1/3，兩包各收運費、各自貨到付款。前台 shop.html 的 SPLIT2／packCvs 要一致
const SPLIT2 = [["拖車頭", 2], ["拖板", 1]];
function packCvs_(lines, perOf) {
  const units = [];
  lines.forEach(l => { const per = Number(perOf(l.id)) || 0; for (let i = 0; i < l.qty; i++) {
    if (per < 0) SPLIT2.forEach((x, k) => units.push({ id: l.id, s: 1, acc: false, part: k + 1 }));
    else units.push({ id: l.id, s: per > 0 ? 1 / per : 0, acc: per >= 30 }); } });
  units.sort((a, b) => (a.acc - b.acc) || (b.s - a.s));
  const gs = [];
  units.forEach(u => { const k = u.acc ? "a" : "m", key = u.part ? u.id + "|" + u.part : u.id; let g = gs.find(x => x[k] + u.s <= 1 + 1e-9); if (!g) gs.push(g = { m: 0, a: 0, q: {} }); g[k] += u.s; g.q[key] = (g.q[key] || 0) + 1; });
  return gs.map(g => [].concat.apply([], lines.map(l => Object.keys(g.q).filter(key => key === l.id || key.indexOf(l.id + "|") === 0)
    .map(key => Object.assign({ id: l.id, qty: g.q[key] }, key === l.id ? {} : { part: Number(key.split("|")[1]) })))));
}
// 一件分兩包的品項：第 1 包沿用商品編號（庫存、已售照算一次）；第 2 包編號加 ~2（不扣庫存、不重複算已售、取消不回補），成本全算在第 1 包
function partLine_(l, part, qty) {
  const w = SPLIT2.reduce((a, x) => a + x[1], 0), u1 = Math.round(l.unit * SPLIT2[0][1] / w), p1 = Math.round(l.price * SPLIT2[0][1] / w);
  const u = part === 1 ? u1 : l.unit - u1, pr = part === 1 ? p1 : l.price - p1;
  return Object.assign({}, l, { qty: qty, unit: u, price: pr, total: u * qty, name: "【" + SPLIT2[part - 1][0] + "】" + l.name, part: part },
    part === 1 ? {} : { id: l.id + "~2", cost: 0 });
}
/* 郵局寄送（12-23 使用者給的規則）：120／150 公分、跨縣市窗口 $80；支援先匯款與貨到付款。
   貨到付款的代收手續費依代收金額：2,000 內 30／5,000 內 50／10,000 內 80／20,000 內 110（超過 2 萬只能匯款）；使用者：運費都是客人出 → 手續費也加在客人的運費 */
const POST_COD_MAX = 20000;
function postCodFee_(amt) { return amt <= 2000 ? 30 : amt <= 5000 ? 50 : amt <= 10000 ? 80 : 110; }
// 郵局每箱運費：預設 shipFee；購物車有設個別郵局運費的商品就取最高的（12-31）
function postFeeOf_(s, ids) { const m = json_(s.postFeeBy, {}); return Math.max(Number(s.shipFee) || 0, ...ids.map(id => Number(m[id]) || 0)); }
function quote_(items, codeStr, shipMethod, mem, usePoints, homePay) {
  // 安全審查 2026-12-03：同一商品拆成多行會繞過逐行的庫存檢查（庫存 3 送 50 行×3 件）、套組單價也會取錯 → 先依商品合併；
  // 數量限 1–99 的整數（1e400＝Infinity、負數、小數一律擋），最多 50 種商品
  const qm = {}, qo = [];
  (Array.isArray(items) ? items : []).slice(0, 50).forEach(it => {
    const id = String(it && it.id || "").slice(0, 40), q = Math.floor(Number(it && it.qty));
    if (!id || !isFinite(q) || q <= 0) return;
    if (!(id in qm)) { qm[id] = 0; qo.push(id); }
    qm[id] = Math.min(99, qm[id] + q);
  });
  items = qo.map(id => ({ id: id, qty: qm[id] }));
  const prods = {};
  rowsBy_("products", "id", (items || []).map(it => String(it && it.id))).map(product_).forEach(p => prods[p.id] = p); // 只讀購物車裡的商品（1000 項時不必整張讀）
  { const kids = [].concat(...Object.values(prods).map(p => p.kit || [])).filter(id => !prods[id]), kp = {};
    if (kids.length) rowsBy_("products", "id", kids).map(product_).forEach(p => kp[p.id] = p);
    Object.values(prods).forEach(p => { if (p.kit && p.kit.length) p.stock = kitStock_(p, Object.assign({}, prods, kp)); }); } // 套裝庫存＝組成單品中最少的
  const lines = [], errors = [];
  let subtotal = 0, tierSaving = 0;
  (items || []).forEach(it => {
    const p = prods[it.id], qty = Math.max(0, Math.floor(Number(it.qty) || 0));
    if (!p || !p.active || p.storeOnly) { errors.push("商品已下架"); return; } // 門市限定商品網路不能下單
    if (!qty) return;
    // 預購收單（12-03）：商品開了「開放預購下單」→ 缺貨中或庫存不足也能下單，整行記 pre＝到貨後出貨（下單時不扣庫存，到貨時 preRelease_ 才扣）
    const short = p.stock >= 0 && qty > p.stock, pre = p.preorderOpen && (p.preorder || short);
    if (short && !pre) errors.push(p.name + " 庫存不足（剩 " + p.stock + "）");
    const u = unitPrice_(p, qty);
    if (p.preorder && !pre) errors.push(p.name + " 即將開賣，尚未開放訂購");
    // 供貨商與抽成在下單當下記進訂單（之後改商品設定不影響舊單的報表）
    lines.push(Object.assign({ id: p.id, name: p.name, qty: qty, retail: Number(p.price) || 0, price: effPrice_(p), unit: u, total: u * qty, supplier: p.supplier, commission: p.commission, cost: p.cost, splitMode: p.splitMode, costBy: p.costBy },
      pre ? { pre: true, eta: p.preorderEta, pm: preModeOf_(p) } : {}, p.kit && p.kit.length ? { kit: p.kit.slice() } : {}));
    subtotal += u * qty;
    tierSaving += (effPrice_(p) - u) * qty;
  });
  // 套組價（12-03，預設關閉）：見 bundleApply_；套組折扣先扣，折扣碼、免運、積分、滿額贈都以扣掉套組後的金額計算
  const bq = bundleApply_(lines, prods), bundleDiscount = bq.discount, base = subtotal - bundleDiscount;
  let code = "", codeDiscount = 0, codeError = "";
  if (codeStr) {
    const c = rows_("codes").map(code_).find(x => x.code.toUpperCase() === String(codeStr).trim().toUpperCase());
    codeError = codeCheck_(c, base);
    // 安全審查 2026-12-03：折扣碼不可被暴力猜（試算是公開的）→ 全站 10 分鐘內無效碼超過 60 次就暫停驗證
    if (!c || !c.active) { const cc = CACHE_(), nf = Number(cc.get("codefail") || 0); if (nf >= 60) codeError = "嘗試次數過多，請稍後再試"; else cc.put("codefail", String(nf + 1), 600); }
    if (!codeError && c.member && !isWelcome_(c.code) && (!mem || !mem.friend)) codeError = "此為會員專屬優惠，請先以 LINE 登入並加入官方帳號好友";
    if (!codeError && isWelcome_(c.code)) {
      if (!mem || !mem.friend) codeError = "此為 LINE 會員入會禮，請先以 LINE 登入並加入官方帳號好友";
      else if (welcomeUsed_(mem.uid)) codeError = "入會禮每位會員限用一次";
      else if (welcomeGrant_(mem.uid, true).expired) codeError = "入會禮已超過使用期限";
    }
    if (!codeError && isBirthday_(c.code)) codeError = birthdayCheck_(mem);
    if (!codeError) {
      code = c.code;
      codeDiscount = c.type === "amount" ? Math.min(c.value, base) : Math.round(base * c.value / 100);
    }
  }
  const s = getSettings_();
  const cvs = shipMethod === SHIP_CVS;
  // 12-23 使用者：大件用賣貨便 $38 寄會超材被退／被罰 → 大材積商品（cvsBig）一律走郵局，不走 7-11
  const cvsOk = id => prods[id].cvsOk && !prods[id].cvsBig;
  if (cvs) lines.forEach(l => { if (!cvsOk(l.id)) errors.push(l.name + " 無法寄 7-11，請改選郵局寄送"); else if (l.pre && l.pm === "pay") errors.push(l.name + " 為預購收款商品，需先匯款，請改選郵局寄送"); });
  const after = base - codeDiscount;
  // 滿額贈（12-03，預設關閉）：折扣後商品金額（扣套組、折扣碼，不扣積分）達門檻就送；贈品是商品時下單扣它的庫存
  const gc = giftCfg_(), giftOk = gc && after >= gc.min && lines.length;
  // 包裹數：每項商品依「每個包裹可裝幾件」換算成包裹占比後加總、無條件進位（有設 0＝不限的商品不另佔包裹）
  // 12-22 使用者：一個 7-11 包裹另外可放 30 個配件（尺寸「配件」cvsPer≥30）→ 配件與一般商品分開算，各自不超過一包就好（田軒豪三台車塞滿一包後加不了配件）
  // 2026-11-19 使用者：7-11 賣貨便取貨付款，一張訂單只寄一個包裹 → 12-23 起超過一包就自動拆單（packCvs_），每包一張訂單、各自取貨付款
  let share = 0, groups = null;
  if (cvs) groups = lines.length ? packCvs_(lines, id => prods[id].cvsPer) : [];
  else lines.forEach(l => { const per = prods[l.id].homePer; if (per > 0) share += l.qty / per; });
  const packages = cvs ? groups.length : lines.length ? Math.max(1, Math.ceil(share - 1e-9)) : 0;
  if (cvs && packages > 1 && ecpayCfg_().ready) errors.push("數量超過一個 7-11 包裹，請分開下單或聯絡客服"); // 線上付款一單一次刷卡，拆單只支援取貨付款
  // 12-22 使用者：郵局只寄「限郵局」的商品（尺寸特大＝不能 7-11，目前只有 1/18 砂石斗），其他商品一律 7-11 賣貨便
  if (!cvs && lines.length && !lines.some(l => !cvsOk(l.id) || (l.pre && l.pm === "pay"))) errors.push("購物車的商品僅提供 7-11 取貨，請改選 7-11 店到店");
  // 運費＝每包運費 × 包裹數（達免運門檻全免）
  // 7-11 每包各算運費：該包有大材積商品就用大材積運費；免運門檻看整車金額（拆單後每包都免運）
  const free = !lines.length || (s.freeShipOver > 0 && after >= s.freeShipOver);
  const split = cvs ? groups.map(g => ({ items: g, ship: free ? 0 : g.some(x => prods[x.id].cvsBig) ? Number(s.shipFeeCvsBig) || 0 : Number(s.shipFeeCvs) || 0 })) : null;
  let shipping = free ? 0 : cvs ? split.reduce((a, g) => a + g.ship, 0) : postFeeOf_(s, lines.map(l => l.id)) * packages;
  // 積分折抵：在運費之後扣，最多折到商品金額（折扣後）的 pointMaxPct %
  let pointsDiscount = 0, pointsBalance = 0;
  const pc = pointCfg_();
  if (pc.on && mem && mem.friend) {
    pointsBalance = pointsOf_(mem.uid).balance;
    if (usePoints) pointsDiscount = Math.max(0, Math.min(pointsBalance, Math.floor(after * pc.maxPct / 100)));
  }
  // 郵局貨到付款：代收手續費算在運費裡（客人付），依代收金額分級
  let codFee = 0;
  // 12-31 使用者：預購（CC110）郵局一律先匯款，三天內未匯款取消、重新預購要重新排隊 → 購物車有預購品項就不提供貨到付款
  if (!cvs && homePay === "COD" && lines.some(l => l.pre && l.pm === "pay")) homePay = "Transfer"; // 2027-01-01：只有「預購收款」強制匯款；到貨確認可貨到付款
  // 預購上限 preCap＝{商品編號: 可接單總數}（依叫貨數，避免超賣）：已成立未取消的預購量＋這次 > 上限 → 擋
  { const cap = json_(s.preCap, {}), capIds = lines.filter(l => l.pre && cap[l.id] > 0).map(l => l.id);
    if (capIds.length) { const used = {}; rows_("orders").forEach(o => { if (String(o.status) === "已取消") return; json_(o.items, []).forEach(i => { if (i.pre && capIds.indexOf(String(i.id)) >= 0) used[i.id] = (used[i.id] || 0) + (Number(i.qty) || 0); }); });
      // 2027-01-02 使用者：首批額滿後仍可預購（一樣先匯款），到 1 月底依訂單陸續到貨 → 不再擋，品項標 b2（後台區分首批／後續）
      lines.forEach(l => { if (capIds.indexOf(l.id) >= 0 && (used[l.id] || 0) + l.qty > cap[l.id]) { l.b2 = true; } }); } }
  if (!cvs && homePay === "COD" && lines.length && s.homeCod === "TRUE") {
    codFee = postCodFee_(after + shipping - pointsDiscount);
    if (after + shipping + codFee - pointsDiscount > POST_COD_MAX) errors.push("貨到付款金額上限 NT$20,000，請改選匯款");
    shipping += codFee;
  }
  return { split: split && split.length > 1 ? split : null, packages: packages, lines: lines, subtotal: subtotal, tierSaving: tierSaving, code: code, codeDiscount: codeDiscount,
           codeError: codeError, shipping: shipping, codFee: codFee, pointsDiscount: pointsDiscount, pointsBalance: pointsBalance, pointsMax: pc.on ? Math.floor(after * pc.maxPct / 100) : 0,
           total: after + shipping - pointsDiscount, errors: errors, preorder: lines.some(l => l.pre),
           bundleDiscount: bundleDiscount, bundles: bq.used, gift: giftOk ? { text: gc.text, id: gc.pid } : null, giftGap: gc && !giftOk && lines.length ? gc.min - after : 0 };
}

/* ───────────── 公開：送出訂單 ───────────── */
// 收件人姓名＝取貨時核對證件用（規則同綠界物流：中文 2–5 字、英文 4–10 字母，不可有數字與符號）；前台 checkName 要一致
function checkName_(n) {
  if (!n) return "請填寫收件人真實姓名";
  if (/[0-9]/.test(n)) return "姓名不可包含數字";
  if (/^[\u4e00-\u9fff]+$/.test(n)) return n.length >= 2 && n.length <= 5 ? "" : "中文姓名需 2–5 字";
  if (/^[A-Za-z][A-Za-z .]*$/.test(n)) { const l = n.replace(/[ .]/g, "").length; return l >= 4 && l <= 10 ? "" : "英文姓名需 4–10 個字母"; }
  return "姓名請填寫與證件相同的中文或英文，不可有符號";
}
// 12-30 使用者：盤點時實際比帳上多，常是「已下單扣了庫存、還沒寄出」→ 待寄出＝新訂單／已確認、尚未寄件的合售品項
// 完成盤點時：帳上庫存＝實際數到的 − 待寄出（那些車還在店裡、但已經賣掉了）
function pendingShip_() {
  const P = rows_("products"), byId = {}, out = {}; P.forEach(p => byId[String(p.id)] = p);
  rows_("orders").forEach(o => {
    if (["新訂單", "已確認"].indexOf(String(o.status)) < 0 || String(o.channel) === "pos" || String(o.preHold) === "1" || String(o.restocked) === "TRUE") return;
    if (json_(o.shipments, []).some(s => /已寄件|已送達|已取件|已交寄|郵局已寄/.test(String(s.st || "")) || s.sentAt)) return;
    json_(o.items, []).forEach(i => { if (String(i.supplier || "").trim()) return;
      let pr = byId[String(i.id).split("~")[0]]; if (!pr) return;
      // 刷機版這類（老闆不限量款、用合售原廠版改的）不算：改好的車外觀不同，盤點時不會算進原廠版（12-30 挖土機實點 4 台已不含黃炳坤那台）
      if (Number(pr.stock) >= 0) out[String(pr.id)] = (out[String(pr.id)] || 0) + (Number(i.qty) || 0); });
  });
  return out;
}
function partnerAllLocked_(no, me, onlyId) {
  const o = rows_("orders").find(x => String(x.orderNo) === no); if (!o) return {};
  const items = json_(o.items, []), C = items.filter(i => String(i.supplier || "").trim() && !/~/.test(String(i.id)) && (!onlyId || String(i.id) === String(onlyId)));
  if (!C.length) return { converted: 0 };
  const live = String(o.status) !== "已取消" && String(o.restocked) !== "TRUE" && String(o.preHold) !== "1", taken = [], bought = [];
  const P = {}; rowsBy_("products", "id", C.map(i => String(i.id))).forEach(p => P[String(p.id)] = p);
  const ALLP = rows_("products");
  C.forEach(it => {
    let pr = P[String(it.id)], st = pr ? Number(pr.stock) : -1, partnerStock = pr && st >= 0 && !String(pr.supplier || "").trim();
    // 12-30 使用者：刷機版也算合售（是拿合售的原廠版去刷）→ 老闆的不限量款改伯彥出貨時，扣同款裡有合售庫存的那一款（例：1/50 挖土機原廠版），不記向老闆採購
    // 2027-01-01 審查：只限「刷機版」找同款原廠版（原本任何同群組都會找，工程五兄弟的挖土機被扣成推土機的庫存）；原廠版優先
    if (pr && !partnerStock && String(pr.group || "").trim() && /刷機/.test(String(pr.name))) { const sibs = ALLP.filter(x => String(x.id) !== String(pr.id) && String(x.group) === String(pr.group) && !String(x.supplier || "").trim() && Number(x.stock) >= 0 && !/刷機/.test(String(x.name))), sib = sibs.find(x => /原廠/.test(String(x.name))) || sibs[0];
      if (sib) { pr = sib; st = Number(sib.stock); partnerStock = true; } }
    Object.assign(it, { supplier: "", commission: 0, splitMode: "profit", costBy: "us" });
    if (pr && Number(pr.cost)) it.cost = Number(pr.cost);
    // 2027-01-01 審查：同一張單同一商品已因「改合售」扣過庫存就不再扣（1/50 挖土機刷機版 12-30、12-31 各扣一次）
    const already = live && partnerStock && pr && rowsBy_("invmoves", "ref", [no]).some(m => String(m.productId) === String(pr.id) && Number(m.delta) < 0 && /改伯彥|改合售|算合售/.test(String(m.note || "")));
    if (already) taken.push(it.name + "（已扣過，不重複扣）");
    else if (live && partnerStock) { const q = Number(it.qty) || 0, nv = st - q; setCell_("products", pr, "stock", String(nv)); taken.push(it.name);
      try { invLog_([{ productId: pr.id, name: pr.name, delta: -q, after: nv, type: "手動修改", ref: no, note: String(pr.id) === String(it.id) ? (onlyId ? "品項改合售，扣合售庫存" : "出貨人改伯彥（整單合售），扣合售庫存") : "出貨人改伯彥（整單合售）：" + String(it.name).replace(/^.*[｜|]\s*/, "") + "用合售" + String(pr.name).replace(/^.*[｜|]\s*/, "") + "，扣它的庫存", user: (me || {}).user || "" }]); } catch (e) {} }
    else if (live) { bought.push(it);
      upsert_("purchases", "id", { id: "b" + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), poNo: "PO" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyMMdd") + "BOSS" + no.slice(-4), date: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"),
        vendor: "拉霸豪（老闆）", item: String(it.name).slice(0, 60), productId: String(it.id), qty: String(Number(it.qty) || 1), unitCost: String(Number(it.cost) || 0),
        arrivals: JSON.stringify([{ date: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"), qty: Number(it.qty) || 1 }]), note: "訂單 " + no + " 出貨人改伯彥，向老闆拿貨（未結帳）", updatedAt: ts_(new Date()), book: "partner", pay: "cod" }); }
  });
  setOrderField_(no, { items: JSON.stringify(items) });
  dropCatalog_(); return { converted: C.length, taken: taken, bought: bought.map(i => i.name) };
}
function itemConsignLocked_(r) {
    const o = rows_("orders").find(x => String(x.orderNo) === String(r.orderNo)); if (!o) throw new Error("查無訂單");
    const items = json_(o.items, []), it = items.find(i => String(i.id) === String(r.itemId) && !String(i.supplier || "").trim());
    if (!it) throw new Error("此品項已是代售或不存在");
    Object.assign(it, { supplier: "赤貧軍團(老闆)", commission: 5, splitMode: "commission", costBy: "owner" });
    setOrderField_(String(o.orderNo), { items: JSON.stringify(items) });
    let back = 0;
    if (String(o.status) !== "已取消" && String(o.restocked) !== "TRUE" && String(o.preHold) !== "1") {
      const pr = rowsBy_("products", "id", [String(it.id)])[0], st = pr ? Number(pr.stock) : -1;
      if (pr && st >= 0 && !String(pr.supplier || "").trim()) { back = Number(it.qty) || 0; setCell_("products", pr, "stock", String(st + back));
        try { invLog_([{ productId: it.id, name: it.name, delta: back, after: st + back, type: "手動修改", ref: o.orderNo, note: "改由老闆庫存出貨（算代售），合售庫存退回", user: (r.me || {}).user || "" }]); } catch (e) {} }
    }
    dropCatalog_(); return { items: items, back: back };
}
function placeOrder_(req) {
  const c = req.customer || {};
  c.name = String(c.name || "").normalize("NFKC").replace(/\s+/g, " ").trim();
  c.phone = String(c.phone || "").replace(/[-\s]/g, "");
  const nameErr = checkName_(c.name);
  if (nameErr) return { ok: false, error: nameErr };
  if (!/^09\d{8}$/.test(c.phone)) return { ok: false, error: "手機格式為 09 開頭 10 碼" };
  c.line = String(c.line || "").slice(0, 40); c.address = String(c.address || "").slice(0, 150); c.note = String(c.note || "").slice(0, 300);
  // 2027-01-02 使用者：客人可指定出貨日（沒選＝盡快）；庫存照常下單即保留，到指定日才取號
  { const d = String(c.shipAfter || "").trim(), today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"), max = Utilities.formatDate(new Date(Date.now() + 30 * 86400000), "Asia/Taipei", "yyyy-MM-dd");
    c.shipAfter = /^\d{4}-\d{2}-\d{2}$/.test(d) && d > today ? (d > max ? max : d) : ""; }
  if (!Array.isArray(req.items) || req.items.length > 50) return { ok: false, error: "購物車內容有誤" };
  const cache = CACHE_();
  // 頻率限制的計數在鎖內讀寫（安全審查 2026-12-03：鎖外讀、鎖內寫，同時送出的請求會一起繞過）
  const rateCheck = () => {
    const nPhone = Number(cache.get("ord:" + c.phone) || 0), nAll = Number(cache.get("ord:all") || 0);
    if (!req.clientId || !cache.get("ordc:" + req.clientId)) { // 重送同一張不算
      if (nPhone >= 5) return "下單次數過多，請稍後再試或與我們聯絡";
      if (nAll >= 150) return "目前訂單量較大，請稍後再試"; // 全站 10 分鐘上限（防灌單；12-04 參展前由 30 調高，同手機 1 小時 5 張的限制不變）
    }
    return "";
  };
  if (rateCheck()) return { ok: false, error: rateCheck() };
  // admin 帶 token＋test 可在未開放時測試下單（只給後台測試用）
  // LINE 會員：必須用 LINE 登入且已加入官方帳號好友才能下單（設定 requireLine，預設開）
  const mem = memberOf_(req.memberToken);
  const tester = !getSettings_().ordersOpen && mem && isTester_(mem.uid);
  if (!getSettings_().ordersOpen && !tester && !(req.test && (checkToken_(req.token) || {}).role === "owner")) return { ok: false, error: "目前尚未開放下單，敬請期待" };
  if (tester) c.note = ("【測試單】" + c.note).slice(0, 300);
  if (getSettings_().requireLine !== "FALSE" && !(req.test && (checkToken_(req.token) || {}).role === "owner")) {
    if (!mem) return { ok: false, error: "請先用 LINE 登入會員", needLogin: true };
    if (!mem.friend) return { ok: false, error: "請先加入赤貧軍團官方帳號好友", needFriend: true };
  }
  // 未取貨 N 次以上不能下單（12-16 使用者：2 次；設定 noPickLimit，0＝不限），同手機或同 LINE 帳號合併計算
  { const lim = Number(getSettings_().noPickLimit); if (lim > 0) {
    const seen = {}, mine = rowsBy_("orders", "phone", [String(c.phone || "")]).concat(mem ? rowsBy_("orders", "lineUid", [mem.uid]) : []);
    const n = mine.filter(o => !seen[o.orderNo] && (seen[o.orderNo] = 1) && noPickOf_(o)).length;
    if (n >= lim) return { ok: false, error: "您有 " + n + " 次未取貨紀錄，已暫停網路下單。如有疑問請聯絡客服。" }; } }
  if (c.shipMethod !== SHIP_HOME && c.shipMethod !== SHIP_CVS) return { ok: false, error: "請選擇寄送方式" };
  if (c.shipMethod === SHIP_HOME && getSettings_().homeOn === "FALSE") return { ok: false, error: "目前暫停郵局寄送，請選擇 7-11 取貨" };
  // 線上付款（綠界）關閉時：7-11 賣貨便＝取貨付款（COD）、黑貓＝銀行轉帳（Transfer）
  const online = ecpayCfg_().ready;
  // 2026-11-30 使用者：不提供銀行帳號（有風險），一律貨到付款：7-11 取貨付款、黑貓司機代收
  // 12-20 使用者：郵局寄送＝先匯款（銀行轉帳）再出貨；7-11 照舊取貨付款
  // 12-23：郵局可選貨到付款（設定 homeCod 開啟時；代收手續費由 quote_ 加進運費）
  const homeCod = c.shipMethod === SHIP_HOME && req.homePay === "COD" && getSettings_().homeCod === "TRUE";
  let pay = online ? String(req.payMethod || "") : c.shipMethod === SHIP_HOME ? (homeCod ? "COD" : "Transfer") : "COD";
  if (online && pay !== "Credit" && pay !== "ATM") return { ok: false, error: "請選擇付款方式" };
  if (!c.address) return { ok: false, error: c.shipMethod === SHIP_CVS ? "請選擇 7-11 門市" : "請填寫收件地址" };
  let invInfo = ""; // 電子發票（12-03，預設關閉）：開啟時才收發票資料
  if (bool_(getSettings_().invoiceOn)) { try { invInfo = JSON.stringify(invClean_(req.invoice)); } catch (e) { return { ok: false, error: e.message }; } }
  // 2026-12-04 同時下單（使用者：參展時 20 人同時下單會不會當掉）：鎖內只做「查重、檢查、寫訂單、扣庫存」，
  // LINE 通知、紀錄、低庫存檢查移到鎖外（after），每張單佔鎖時間縮短；排隊最久 45 秒（前端逾時 60 秒），等不到回中文訊息（clientId 冪等，重按不會重複下單）
  const lock = LOCK_();
  try { lock.waitLock(45000); } catch (e) { return { ok: false, error: "目前下單人數較多，請稍候幾秒再按一次送出" }; }
  let after = null;
  try {
    // 冪等：同一個 clientId 只成立一張單（前端重送不會重複下單）
    const dup = req.clientId && rowsBy_("orders", "clientId", [req.clientId])[0];
    if (dup) return Object.assign({ ok: true, orderNo: String(dup.orderNo), total: Number(dup.total), payMethod: String(dup.payMethod || "") }, offlinePay_(dup), splitRes_(dup, req.clientId),
      dup.payStatus === "awaiting" && /^(Credit|ATM)/.test(String(dup.payMethod)) ? { pay: ecpayForm_(dup, dup.payMethod) } : {});
    const rl = rateCheck(); if (rl) return { ok: false, error: rl };
    // 同一支手機未完成（未取貨／未付款）的訂單最多 5 張：擋匿名貨到付款單把庫存全部佔住（安全審查 2026-12-03）
    const open = rowsBy_("orders", "phone", [c.phone]).filter(o => /^(新訂單|已確認|已出貨)$/.test(String(o.status)) && String(o.payStatus) !== "paid").length;
    if (open >= 5) return { ok: false, error: "此手機尚有 5 筆未完成的訂單，請取貨後再下單或與我們聯絡" };
    const q = quote_(req.items, req.code, c.shipMethod, mem, !!req.usePoints, homeCod ? "COD" : "");
    if (pay === "COD" && c.shipMethod === SHIP_HOME && (q.lines || []).some(l => l.pre && l.pm === "pay")) pay = "Transfer"; // 12-31 預購郵局先匯款；2027-01-01 只限預購收款
    if (q.split && q.split.length > 8) return { ok: false, error: "數量超過 8 個 7-11 包裹，請分開下單或聯絡客服" };
    if (q.split && open + q.split.length > 5 + 3) return { ok: false, error: "此手機尚有未完成的訂單，請取貨後再下單或與我們聯絡" };
    if (!q.lines.length) return { ok: false, error: q.errors[0] || "購物車是空的" }; // 全部品項都被擋（下架／門市限定）時講原因
    if (q.errors.length) return { ok: false, error: q.errors.join("；") };
    if (req.code && q.codeError) return { ok: false, error: q.codeError };
    // 入會禮另以手機比對（安全審查 2026-12-03：同一人換 LINE 帳號重複領）
    if (q.code && isWelcome_(q.code) && rowsBy_("orders", "phone", [c.phone]).some(o => String(o.code).toUpperCase() === String(q.code).toUpperCase() && String(o.status) !== "已取消"))
      return { ok: false, error: "入會禮每位會員限用一次" };
    // 編號＝秒＋2 位亂數；同一秒多張單可能撞號（upsert 會蓋掉前一張）→ 鎖內檢查、撞到就重抽（2026-12-05）
    // 拆單（12-23）：每個包裹一張訂單，編號各自不同；splitOf＝同批第一張的編號（每張都記，後台與會員中心靠它串起來）
    const parts = q.split || [{ items: q.lines.map(l => ({ id: l.id, qty: l.qty })), ship: q.shipping }], nos = [];
    for (let k = 0; k < parts.length; k++) {
      let no = "";
      for (let i = 0; i < 8; i++) {
        no = "CP" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyMMddHHmmss") + Math.floor(Math.random() * 90 + 10);
        if (nos.indexOf(no) < 0 && !rowsBy_("orders", "orderNo", [no]).length) break;
        if (i === 7) return { ok: false, error: "目前下單人數較多，請稍候幾秒再按一次送出" };
      }
      nos.push(no);
    }
    const orderNo = nos[0], refBy = refFor_(req.ref, c.phone, mem), now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm");
    // 金額分配：品項沿用整車試算的單價（多件優惠照整車件數）；套組、折扣碼、積分依序從第一包扣起（扣不完才往下一包），運費每包各算；
    // 折扣碼、推薦人、滿額贈只記在第一張（取消第一張才會退回入會禮，避免重複退）
    let rb = q.bundleDiscount || 0, rc = q.codeDiscount || 0, rp = q.pointsDiscount || 0;
    // 12-27 使用者：一張單只要有代售商品，整張都算代售（老闆出貨、記代售帳）；合售品項改代售快照、不扣合售庫存（跟後台「整單改由老闆出貨」相同）
    const conv = {};
    const made = parts.map((g, k) => {
      const ls = g.items.map(x => { const l = q.lines.find(y => y.id === x.id); return x.part ? partLine_(l, x.part, x.qty) : Object.assign({}, l, { qty: x.qty, total: l.unit * x.qty }); });
      if (ls.some(l => String(l.supplier || "").trim() && l.splitMode === "commission")) ls.forEach(l => {
        if (String(l.supplier || "").trim() || /~/.test(String(l.id))) return;
        Object.assign(l, { supplier: "赤貧軍團(老闆)", commission: 5, splitMode: "commission", costBy: "owner", mixConv: 1 }); if (!l.pre) conv[l.id] = (conv[l.id] || 0) + l.qty; });
      const sub = ls.reduce((a, l) => a + l.total, 0), tier = ls.reduce((a, l) => a + (l.price - l.unit) * l.qty, 0);
      const b = Math.min(rb, sub); rb -= b; const cd = Math.min(rc, sub - b); rc -= cd; const pt = Math.min(rp, sub - b - cd); rp -= pt;
      const total = sub - b - cd + g.ship - pt;
      upsert_("orders", "orderNo", {
        orderNo: nos[k], createdAt: now,
        name: c.name, phone: c.phone, line: c.line || "", shipMethod: c.shipMethod, address: c.address || "", note: c.note || "", shipAfter: c.shipAfter || "",
        items: JSON.stringify(q.gift && k === 0 ? ls.concat([giftLine_(q.gift)]) : ls), bundleDiscount: b || "", subtotal: sub, tierSaving: tier, code: k === 0 ? q.code : "", codeDiscount: cd,
        shipping: g.ship, packages: q.split ? "1" : String(q.packages || 1), lineUid: mem ? mem.uid : "", lineName: mem ? mem.name : "", total: total, status: "新訂單", payStatus: online ? "awaiting" : "unpaid",
        clientId: req.clientId ? (k ? req.clientId + "#" + (k + 1) : req.clientId) : "",
        payMethod: pay, payFee: k === 0 && q.codFee ? String(q.codFee) : "", feeSrc: k === 0 && q.codFee ? "postcod" : "", pointsUsed: String(pt), preHold: ls.some(l => l.pre) ? "1" : "", refBy: k === 0 ? refBy : "", invInfo: invInfo, splitOf: parts.length > 1 ? orderNo : "",
      });
      return { orderNo: nos[k], total: total, pre: ls.some(l => l.pre), items: ls.map(l => ({ name: l.name, qty: l.qty })) };
    });
    if (!q.split) made[0].total = q.total; // 沒拆單：照原本整張的金額（含郵局多箱）
    // 扣庫存（-1 = 不限量）；預購行（pre）不扣，到貨時 preRelease_ 再扣
    const stockL = kitExpand_(q.lines.filter(x => !x.pre)).concat(q.gift && q.gift.id ? [{ id: q.gift.id, qty: 1 }] : []); // 套裝換算成單品
    const invL = [];
    rowsBy_("products", "id", stockL.map(l => l.id)).forEach(r => {
      const l = { id: String(r.id), qty: stockL.filter(x => x.id === String(r.id)).reduce((a, x) => a + x.qty, 0) - (conv[String(r.id)] || 0) }; if (!(l.qty > 0)) return;
      if (l && r.stock !== "" && Number(r.stock) >= 0) { const nv = Math.max(0, Number(r.stock) - l.qty); setCell_("products", r, "stock", String(nv));
        invL.push({ productId: String(r.id), name: String(r.name), delta: nv - Number(r.stock), after: nv, type: "網路訂單", ref: orderNo, user: "顧客" }); }
    });
    if (q.code) {
      const cr = rows_("codes").find(x => String(x.code) === q.code);
      if (cr) setCell_("codes", cr, "used", String((Number(cr.used) || 0) + 1));
    }
    cache.put("ord:" + c.phone, String(Number(cache.get("ord:" + c.phone) || 0) + 1), 3600);
    cache.put("ord:all", String(Number(cache.get("ord:all") || 0) + 1), 600);
    if (req.clientId) cache.put("ordc:" + req.clientId, "1", 3600);
    dropCatalog_(true); // 庫存、已售數字變了（Supabase 模式：只標記，不讓客人多等重建型錄）
    const res = Object.assign({ ok: true, orderNo: orderNo, total: q.total, payMethod: pay }, made.length > 1 ? { orders: made.map(m => ({ orderNo: m.orderNo, total: m.total, items: m.items })) } : {}, offlinePay_({ payMethod: pay, createdAt: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm") }));
    if (online) res.pay = ecpayForm_(rowsBy_("orders", "orderNo", [orderNo])[0], pay);
    // 以下不影響庫存與訂單正確性，放鎖外做
    after = () => {
      try { invLog_(invL); } catch (e) {}
      if (mem) try { remove_("carts", "uid", mem.uid); } catch (e) {}
      if (!online) { // Mac 的賣貨便自動取號 30 分鐘內有上線＝幾分鐘後會再推寄件代碼
        const msAuto = c.shipMethod === SHIP_CVS && Date.now() - Number(PROPS_().getProperty("MYSHIP_SEEN") || 0) < 1800000;
        made.forEach(m => {
          try {
            if (m.pre) lineNotifyOrder_(m.orderNo, "預購訂單通知・到貨後出貨"); // 含預購商品：自動取號會等到貨才做，所以下單當下一定通知
            else if (!msAuto) lineNotifyOrder_(m.orderNo, "新訂單通知"); // 會自動取號的單只發一則「寄件代碼已產生」（使用者 12-01：不要傳兩次）；20 分鐘沒取到號由 cron_ 補發
          } catch (e) { console.error("下單通知失敗 " + m.orderNo + "：" + e); }
          pushOrder_(m.orderNo, "order", (m.pre ? "預購訂單" : "新訂單") + (made.length > 1 ? "・拆單 " + (made.indexOf(m) + 1) + "/" + made.length : "")); // App 推播免費 → 每張網路單都推（不受「只發一則」限制）
          try { customerOrderNotice_(m.orderNo); } catch (e) {}
        });
        if (made.length > 1 && mem) try { splitNotice_(mem.uid, made); } catch (e) {} } // 線上付款的單等付款成功才通知
      try { lowStockCheck_(); } catch (e) {}
      try { sysLog_("顧客", "customer", "顧客下單", orderNo + "・" + c.name + "・" + q.lines.map(l => String(l.name).replace(/\s*[｜|]\s*/g, " ") + "×" + l.qty).join("、") + "・$" + q.total + "（" + PAY_NAME_(pay) + "）" + (made.length > 1 ? "・自動拆成 " + made.length + " 單：" + nos.join("、") : ""), orderNo); } catch (e) {}
    };
    return res;
  } finally {
    lock.releaseLock();
    if (after) after();
  }
}

// 拆單重送（clientId 冪等）：把同批其他張（clientId#2…）一起回給前台
function splitRes_(dup, cid) {
  if (!dup.splitOf || !cid) return {};
  const sib = [dup].concat(rowsBy_("orders", "clientId", [2, 3, 4, 5, 6, 7, 8].map(k => cid + "#" + k))).sort((a, b) => (Number(String(a.clientId).split("#")[1]) || 1) - (Number(String(b.clientId).split("#")[1]) || 1));
  return { orders: sib.map(o => ({ orderNo: String(o.orderNo), total: Number(o.total), items: json_(o.items, []).map(i => ({ name: i.name, qty: i.qty })) })) };
}
// 拆單提醒客人（12-23 使用者：要提醒客人）：LINE 會員下單後傳一則，列出每包的訂單編號、品項與金額（不受 orderNoticeOn 限制）
function splitNotice_(uid, made) {
  const text = ["【赤貧軍團】您的訂單已拆成 " + made.length + " 個包裹寄出", "購物車商品超過一個 7-11 包裹，系統已自動拆成 " + made.length + " 張訂單，每個包裹會分別收到到店通知，請分別取貨付款。", ""]
    .concat(made.map((m, k) => "包裹 " + (k + 1) + "／" + m.orderNo + "\n" + m.items.map(i => "・" + String(i.name).replace(/\s*[｜|]\s*/g, " ") + " ×" + i.qty).join("\n") + "\n取貨付款 NT$" + Number(m.total).toLocaleString())).join("\n");
  lineApi_("message/push", { to: String(uid), messages: [{ type: "text", text: text.slice(0, 4900) }] });
}
const PAY_NAME_ = m => /^Credit/.test(m) ? "信用卡" : /^ATM/.test(m) ? "ATM 轉帳" : m === "COD" ? "取貨付款" : m === "Transfer" ? "銀行轉帳" : m === "Cash" ? "現金" : m === "Mobile" ? "行動支付／轉帳" : "未線上付款";
// 轉帳單：回給客人的匯款資訊與期限（下單完成頁、會員中心、LINE 都用這份）
/* 12-20 使用者：匯款提醒 — 郵局寄送（匯款）的未付款訂單，期限前 24 小時內還沒回報末五碼 → LINE 提醒客人一次（附匯款資訊）。cron 每小時跑 */
function remindTransfers_() {
  const now = Date.now(); let n = 0;
  rows_("orders").filter(o => String(o.payMethod) === "Transfer" && String(o.payStatus) !== "paid" && String(o.status) === "新訂單" && o.lineUid && !String(o.payRef || "")).forEach(o => {
    // 12-31：提醒兩次——下單 6 小時後仍未回報（第一次）、到期前 24 小時內（第二次）；已回報末五碼就不提醒
    const due = Date.parse(transferDue_(o).replace(" ", "T") + ":00+08:00"), made = Date.parse(String(o.createdAt).replace(" ", "T") + ":00+08:00") || now;
    const k1 = "TRREM1_" + o.orderNo, k = "TRREM_" + o.orderNo, first = now - made >= 6 * 3600000 && due - now > 86400000 && !KV_.getProperty(k1), last = due > now && due - now <= 86400000 && !KV_.getProperty(k);
    if (!first && !last) return;
    KV_.setProperty(first ? k1 : k, String(now));
    try { lineApi_("message/push", { to: String(o.lineUid), messages: [{ type: "text", text: ["【赤貧軍團】" + (last ? "匯款期限提醒" : "匯款回報提醒"), "訂單編號：" + o.orderNo, "", last ? "您的訂單將於 " + transferDue_(o) + " 到期，逾期將自動取消。" : "系統尚未收到您的匯款回報。", "",
      "・已匯款：請直接在此對話輸入「帳號末五碼」（例如：12345）", "・尚未匯款：請匯款 NT$" + Number(o.total).toLocaleString() + " 至下列任一帳戶", "", String(getSettings_().bankInfo || "").replace(/^匯款帳戶[^\n]*\n+/, "").trim(), "",
      "如有任何問題，請直接於此留言，我們將依序回覆。"].join("\n") }] }); n++; } catch (e) {}
  });
  return n;
}
// 12-31 使用者：預購 13 筆沒回報末五碼 → 付款說明改成步驟式，回報方式放最明顯（直接在 LINE 輸入 5 位數字即可）
function trSteps_(o) {
  return ["付款方式：銀行匯款（確認入帳後出貨）", "",
    "【付款步驟】", "① 匯款 NT$" + Number(o.total).toLocaleString() + " 至下列任一帳戶", String(getSettings_().bankInfo || "").replace(/^匯款帳戶[^\n]*\n+/, "").trim(), "",
    "② 匯款完成後，請直接在此對話輸入「帳號末五碼」", "　 例如：12345（只要輸入 5 位數字）", "　 或至會員中心「我的訂單」填寫：" + SHOP_PAGE + "#orders", "",
    "③ 確認入帳後，" + (String(o.preHold) === "1" ? "預購商品到貨依付款順序出貨" : "儘速以郵局寄出"), "",
    "付款期限：" + transferDue_(o) + "（逾期訂單自動取消）"].join("\n");
}
function transferDue_(o) {
  const t = Date.parse(String(o.createdAt).replace(" ", "T") + ":00+08:00") || Date.now();
  return Utilities.formatDate(new Date(t + (Number(getSettings_().transferDays) || 3) * 86400000), "Asia/Taipei", "yyyy-MM-dd HH:mm");
}
function offlinePay_(o) {
  return String(o.payMethod) === "Transfer" ? { bankInfo: String(getSettings_().bankInfo || ""), payDue: transferDue_(o) } : {};
}
// 下單後通知客人（有 LINE 會員才送）：轉帳單附匯款資訊，取貨付款單提醒取件時付款
function customerOrderNotice_(orderNo) {
  try {
    const o = rows_("orders").find(x => String(x.orderNo) === orderNo); if (!o || !o.lineUid) return;
    if (getSettings_().orderNoticeOn !== "TRUE" && String(o.payMethod) !== "Transfer") return; // 12-16：預設不發；12-20：匯款單一律發（客人要看到匯款資訊）
    const items = json_(o.items, []).map(i => "・" + String(i.name).replace(/\s*[｜|]\s*/g, " ") + " ×" + i.qty).join("\n");
    const tr = String(o.payMethod) === "Transfer";
    const text = ["【赤貧軍團】訂單成立通知", "訂單編號：" + o.orderNo, items, "應付金額：NT$" + Number(o.total).toLocaleString(),
      tr ? trSteps_(o)
         : String(o.shipMethod) === SHIP_CVS ? "付款方式：7-11 取貨付款\n商品到店後 7-11 會以簡訊通知您，請於取件時付款並出示證件。" : "付款方式：郵局貨到付款\n郵差送達時付款（運費已含代收手續費）。",
      String(o.preHold) === "1" ? "本訂單含預購商品，全部到貨後一起出貨，到貨時將另行通知。" : ""].filter(Boolean).join("\n");
    lineApi_("message/push", { to: String(o.lineUid), messages: [{ type: "text", text: text.slice(0, 4900) }] });
  } catch (e) {}
}
// 匯款資訊裡的【銀行名】＝可選的匯入帳戶（去掉「銀行」兩字；後台入帳按鈕 trAccts、賣場 transferBox 同規則）
// 2027-01-01：客人看到的帳戶只剩玉山，但昨天的訊息裡「匯入中國信託」按鈕、已匯中信的回報仍要接受 → 接受清單另外保留中信
function acceptAccts_() { return [...new Set(transferAccts_().concat(["玉山", "中國信託"]))]; }
function transferAccts_() { return [...String(getSettings_().bankInfo || "").matchAll(/【([^】]{1,12})】/g)].map(x => x[1].replace(/銀行$/, "")); }
// 客人回報轉帳末五碼：訂單編號＋下單時的 clientId，或本人的會員權杖
function transferReport_(req) {
  const o = rows_("orders").find(x => String(x.orderNo) === String(req.no || ""));
  const mem = memberOf_(req.memberToken);
  if (!o || !((req.cid && String(o.clientId) === String(req.cid)) || (mem && String(o.lineUid) === mem.uid))) return { ok: false, error: "查無訂單" };
  const v = String(req.last5 || "").normalize("NFKC").replace(/\D/g, "");
  if (!/^\d{5}$/.test(v)) return { ok: false, error: "請輸入轉帳帳號末五碼" };
  // 12-28 使用者：末五碼也要知道匯到哪個帳戶（匯款資訊有兩個以上【銀行】時客人要選）→ 存成 payRef「12345｜玉山」
  const accts = transferAccts_(), acct = String(req.acct || "").normalize("NFKC").trim();
  if (accts.length > 1 && accts.indexOf(acct) < 0) return { ok: false, error: "請選擇匯入的帳戶" };
  const ref = v + (acceptAccts_().indexOf(acct) >= 0 ? "｜" + acct : "");
  if (String(o.payMethod) !== "Transfer" || String(o.payStatus) === "paid" || String(o.status) === "已取消") return { ok: false, error: "此訂單不需回報" };
  const ck = CACHE_(), k = "trep:" + o.orderNo, n = Number(ck.get(k) || 0);
  if (n >= 5) return { ok: false, error: "回報次數過多，請透過 LINE 與我們聯絡" };
  ck.put(k, String(n + 1), 3600);
  setOrderField_(String(o.orderNo), { payRef: ref });
  const at = ref.indexOf("｜") > 0 ? "・匯入" + acct : "";
  sysLog_(String(o.name), "customer", "回報轉帳", o.orderNo + "・末五碼 " + v + at + "・$" + o.total, String(o.orderNo));
  appPush_("pay", "匯款回報 $" + Number(o.total).toLocaleString(), o.name + "・末五碼 " + v + at + "・確認入帳後請標記已付款", "admin.html#order=" + o.orderNo);
  linePush_(["【赤貧軍團】轉帳回報", "訂單編號：" + o.orderNo, "收件人：" + o.name, "金額：$" + Number(o.total).toLocaleString(), "帳號末五碼：" + v + (at ? "（匯入" + acct + "）" : ""),
    "確認入帳後請到後台標記已付款：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo].join("\n"), "pay");
  return { ok: true, payRef: ref };
}

/* ───────────── 後台登入 ───────────── */
function hash_(s) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));
}
/* ── 帳號與分級權限（2026-11-07）──
   帳號存在指令碼屬性 USERS（JSON：名稱 → {salt, hash, role}），密碼只存加鹽雜湊。
   角色：owner 管理者（全部）／staff 營運（訂單、商品、短影音、折扣碼）／shipper 出貨（看訂單、改出貨狀態）／viewer 報表（看報表）。
   權限一律在後端檢查（ROLE_ACTIONS），前端只是把看不到的分頁藏起來。 */
const ROLES = { owner: "超級管理員", staff: "營運", shipper: "出貨", viewer: "報表", custom: "自訂" };
/* 權限項目（2026-11-08 使用者：超級管理員可逐項設定權限，並分類）。
   超級管理員（owner）永遠全部權限，另外獨有：帳號管理、重設他人密碼。
   其他帳號＝角色預設（ROLE_PERMS）或「自訂」逐項勾選（USERS[name].perms）。前端 PERMS 要跟這裡一致。 */
const PERMS = [
  ["營運總覽", [["dash", "儀表板", ["admin_dashboard", "admin_health"]], ["report", "報表", ["admin_orders", "admin_expenses", "admin_purchases", "admin_withdrawals", "admin_usage"]], ["expense", "登錄支出與採購", ["admin_expenses", "admin_saveExpense", "admin_deleteExpense", "admin_fixedExps", "admin_saveFixedExp", "admin_fixedExpAct", "admin_purchases", "admin_savePurchase", "admin_deletePurchase", "admin_importPurchases", "admin_purchasePay", "admin_withdrawals", "admin_saveWithdrawal", "admin_deleteWithdrawal"]]]],
  ["訂單", [["orders", "查看訂單", ["admin_orders"]], ["ship", "出貨處理", ["admin_setShipAfter", "admin_preConfirm", "admin_modFee", "admin_itemPartner", "admin_setTag", "admin_orderStatus", "admin_preRelease", "admin_invIssue", "admin_invVoid", "admin_setTracking", "admin_postSent", "admin_returnCollected", "admin_itemConsign", "admin_setShipper", "admin_consignAll", "admin_logiCreate", "admin_logiPrint", "admin_logiPrintBatch", "admin_myshipLabel", "admin_printLabels", "admin_printStatus", "admin_savePrinter", "admin_printTest", "admin_ezLogin", "admin_printPreview", "admin_printPreviewGet", "admin_shipPaidBy", "admin_stationStatus", "admin_stationPush"]],
            ["pay", "標記付款", ["admin_orderStatus", "admin_trRemind"]], ["orderDel", "刪除訂單", ["admin_deleteOrder"]]]],
  ["商品與行銷", [["products", "商品", ["admin_restockList", "admin_restockPickPush", "admin_restockEdit", "admin_saveProduct", "admin_deleteProduct", "admin_upload", "admin_trashFile", "admin_bulkProducts", "admin_sortProducts"]],
                ["videos", "影片", ["admin_saveVideo", "admin_deleteVideo", "admin_upload", "admin_trashFile"]], ["codes", "折扣碼", ["admin_saveCode", "admin_deleteCode"]],
                ["reviews", "評價管理", ["admin_reviews", "admin_reviewSet", "admin_reviewDelete"]], ["push", "LINE 推播", ["admin_pushPreview", "admin_pushSend", "admin_pushLog", "admin_pushMembers"]]]],
  // 庫存系統（12-06）：點貨與條碼＝查條碼、入庫、產生店內條碼、看異動；盤點＝建立／完成盤點單（完成時依實際數量調整庫存）
  ["庫存", [["inventory", "點貨與條碼", ["admin_purchaseArrive", "admin_printStickers", "admin_saveStickerLayout", "admin_invList", "admin_invLookup", "admin_invReceive", "admin_invMoves", "admin_barcodeAssign", "admin_barcodeSet", "admin_reorder", "admin_importPurchases"]],
           ["stocktake", "盤點", ["admin_invList", "admin_invLookup", "admin_invMoves", "admin_stocktakes", "admin_stocktakeGet", "admin_stocktakeSave", "admin_stocktakeFinish", "admin_stocktakeDelete"]]]],
  // 門市收銀（12-06）：結帳、退貨、看當天銷售、日結
  ["門市", [["pos", "收銀", ["admin_invList", "admin_invLookup", "admin_posSale", "admin_posReturn", "admin_posSales", "admin_posDay", "admin_posClose"]]]],
  ["系統設定", [["settings", "賣場設定", ["admin_saveSettings", "admin_referrals"]],
              ["integrations", "金流與物流設定", ["admin_ecpayStatus", "admin_saveEcpay", "admin_logiStatus", "admin_lineStatus", "admin_lineSave", "admin_lineBind", "admin_lineUnbind", "admin_lineTest", "admin_saveSettings", "admin_invoiceStatus", "admin_saveInvoiceKeys"]]]],
];
const PERM_KEYS = [].concat.apply([], PERMS.map(g => g[1].map(p => p[0])));
const ROLE_PERMS = { staff: ["dash", "orders", "ship", "pay", "products", "videos", "codes", "reviews", "push", "inventory", "stocktake", "pos"], shipper: ["orders", "ship"], viewer: ["dash", "report"] };
const BASE_ACTIONS = ["admin_all", "admin_me", "admin_changeLogin", "admin_lineInviteSelf", "admin_pushReg", "admin_pushPrefs", "admin_pushTest", "admin_pushUnreg"]; // 推播：只能動自己帳號的裝置
function permsOf_(rec) {
  if (!rec) return [];
  if (rec.role === "owner") return PERM_KEYS.slice();
  return (rec.role === "custom" && Array.isArray(rec.perms) ? rec.perms : ROLE_PERMS[rec.role] || []).filter(k => PERM_KEYS.indexOf(k) >= 0);
}
const has_ = (me, p) => me.role === "owner" || (me.perms || []).indexOf(p) >= 0;
function can_(me, action) {
  if (me.role === "owner") return true;
  if (BASE_ACTIONS.indexOf(action) >= 0) return true;
  return PERMS.some(g => g[1].some(p => (me.perms || []).indexOf(p[0]) >= 0 && p[2].indexOf(action) >= 0));
}
function users_() {
  const p = PROPS_();
  let u = json_(p.getProperty("USERS"), null);
  if (!u) { // 舊版單一帳號 → 轉成管理者
    u = {};
    if (p.getProperty("ADMIN_HASH")) u[p.getProperty("ADMIN_USER")] = { salt: p.getProperty("ADMIN_SALT"), hash: p.getProperty("ADMIN_HASH"), role: "owner" };
    p.setProperty("USERS", JSON.stringify(u));
  }
  return u;
}
function saveUsers_(u) { PROPS_().setProperty("USERS", JSON.stringify(u)); }
function setAdmin_(user, pass, role) {
  const u = users_(), salt = Utilities.getUuid();
  u[user] = Object.assign({}, u[user] || {}, { salt: salt, hash: hash_(salt + ":" + pass), role: role || (u[user] && u[user].role) || "owner" });
  saveUsers_(u);
}
// 讓某帳號的所有登入失效（刪帳號、改密碼時用）；keepToken＝保留目前這台
function revokeUser_(user, keepToken) {
  const p = PROPS_(), all = Object.assign({}, KV_.list("SESS_"), p.getProperties()), keep = keepToken ? "SESS_" + hash_(keepToken) : "";
  Object.keys(all).forEach(k => {
    if (k.indexOf("SESS_REVOKED_") === 0) { if (Number(all[k + "_AT"] || 0) < Date.now() - 86400000) { p.deleteProperty(k); p.deleteProperty(k + "_AT"); } return; }
    if (k.indexOf("SESS_") !== 0 || k === keep) return;
    const owner = String(all[k]).split("|")[1] || "";
    if (owner === user || (!owner && user === "*legacy")) {
      p.deleteProperty(k); try { KV_.deleteProperty(k); } catch (e) {} p.setProperty("SESS_REVOKED_" + k.slice(5), "1"); p.setProperty("SESS_REVOKED_" + k.slice(5) + "_AT", String(Date.now()));
    }
  });
}
function login_(user, pass) {
  const cache = CACHE_();
  const fails = Number(cache.get("loginFails") || 0);
  if (fails >= 8) return { ok: false, error: "嘗試次數過多，請 10 分鐘後再試" };
  user = String(user || "").normalize("NFKC").trim(); pass = String(pass || "").normalize("NFKC").trim(); // 全形「０１」也能登入
  const rec = users_()[user];
  if (!rec || hash_(rec.salt + ":" + pass) !== rec.hash) {
    cache.put("loginFails", String(fails + 1), 600);
    return { ok: false, error: "帳號或密碼錯誤" };
  }
  return Object.assign(issueSession_(user), { role: rec.role, isDefault: pass === "01" });
}
function issueSession_(user) {
  const cache = CACHE_();
  const token = Utilities.getUuid() + Utilities.getUuid();
  const props = PROPS_(), now = Date.now();
  Object.keys(props.getProperties()).forEach(k => { if (k.indexOf("SESS_") === 0 && k.indexOf("SESS_REVOKED_") < 0 && Number(String(props.getProperty(k)).split("|")[0]) < now) props.deleteProperty(k); });
  KV_.setProperty("SESS_" + hash_(token), (now + SESSION_DAYS * 86400000) + "|" + user);
  // 指令碼屬性剛寫入時，下一個請求偶爾讀不到（10-31 實測：登入後第一個動作回 auth），所以同時放快取（最長 6 小時）
  cache.put("tok:" + token, user, 21600);
  return { ok: true, token: token, user: user };
}
// 回傳 {user, role}；無效回 null。角色每次即時查，所以改權限、刪帳號立刻生效
function checkToken_(t) {
  if (!t) return null;
  const p = PROPS_(), h = hash_(t);
  let user = CACHE_().get("tok:" + t);
  if (user && p.getProperty("SESS_REVOKED_" + h) === "1") user = null;
  if (!user) {
    let v = String(p.getProperty("SESS_" + h) || ""), inKv = false;
    if (!v) { v = String(KV_.getProperty("SESS_" + h) || ""); inKv = !!v; }
    const parts = v.split("|");
    if (!(Number(parts[0]) > Date.now())) return null;
    // 使用中自動延長：剩不到 20 天就續成 30 天（快取查不到時才會走到這裡，最多約 6 小時寫一次）
    if (Number(parts[0]) - Date.now() < 20 * 86400000) try { KV_.setProperty("SESS_" + h, (Date.now() + SESSION_DAYS * 86400000) + "|" + (parts[1] || "")); if (!inKv) p.deleteProperty("SESS_" + h); } catch (e) {}
    CACHE_().put("tok:" + t, parts[1] || p.getProperty("ADMIN_USER") || "", 21600);
    user = parts[1] || p.getProperty("ADMIN_USER") || ""; // 舊格式 session 沒記帳號 → 視為原本的管理者
  }
  if (user === "1") user = p.getProperty("ADMIN_USER") || ""; // 舊快取值
  const rec = users_()[user];
  return rec ? { user: user, role: rec.role, perms: permsOf_(rec), title: String(rec.title || "") } : null;
}

/* ───────────── 後台動作 ───────────── */
const ADMIN = {
  admin_all: r => ({
    products: withSold_(rows_("products").map(product_)).sort((a, b) => a.sort - b.sort),
    videos: rows_("videos").map(video_).sort((a, b) => a.sort - b.sort),
    codes: rows_("codes").map(code_),
    settings: getSettings_(), me: r.me,
  }),
  admin_me: r => ({ me: r.me, roles: ROLES }),
  admin_dashboard: r => { // 12-24 使用者：統計中有點慢 → 同一個期間 5 分鐘內直接用算好的
    const k = "dash:" + (Number(r.days) || 7), c = CACHE_(), hit = c.get(k); if (hit) try { return JSON.parse(hit); } catch (e) {}
    const d = dashboard_(r); try { const s = JSON.stringify(d); if (s.length < 95000) c.put(k, s, 300); } catch (e) {} return d;
  },
  admin_health: r => { const c = CACHE_(), hit = !r.fresh && c.get("admHealth"); if (hit) return { items: JSON.parse(hit), cached: true }; // 12-30 載入加速：45 秒內直接用
    const items = health_(); try { c.put("admHealth", JSON.stringify(items), 45); } catch (e) {} return { items: items }; },
  // LINE 授權（只有超級管理員；不在任何權限項目）：產生一次性邀請連結、解除綁定
  admin_lineInvite: r => {
    const name = String(r.name || ""); if (!users_()[name]) throw new Error("查無此帳號");
    if (name !== r.me.user && users_()[name].role === "owner" && r.me.role !== "owner") throw new Error("此帳號沒有權限");
    const p = PROPS_(), all = p.getProperties();
    Object.keys(all).filter(k => k.indexOf("INV_") === 0 && json_(all[k], {}).user === name).forEach(k => p.deleteProperty(k)); // 舊邀請作廢
    const t = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, "");
    const exp = Date.now() + 7 * 86400000;
    p.setProperty("INV_" + hash_(t), JSON.stringify({ user: name, exp: exp, by: r.me.user }));
    return { url: "https://pianyi.tw/admin.html#inv=" + t, exp: Utilities.formatDate(new Date(exp), "Asia/Taipei", "yyyy/MM/dd HH:mm") };
  },
  admin_lineInviteSelf: r => ADMIN.admin_lineInvite(Object.assign({}, r, { name: r.me.user })), // 每個帳號都能綁定自己的 LINE
  admin_lineUnbindUser: r => {
    const u = users_(), name = String(r.name || ""); if (!u[name]) throw new Error("查無此帳號");
    ["lineUid", "lineName", "linePic", "lineAt"].forEach(k => delete u[name][k]); saveUsers_(u);
    if (name !== r.me.user) revokeUser_(name);
  },
  // 操作紀錄只有超級管理員（不在任何權限項目裡，can_ 只放行 owner）
  admin_audit: r => {
    return { logs: auditRecent_(1000).map(a => ({ ts: a.ts, user: a.user, role: a.role, action: a.action, detail: a.detail, target: a.target })) };
  },
  admin_logiCreate: r => ({ shipments: logiCreate_(String(r.orderNo), !!r.again) }),
  admin_logiPrint: r => logiPrint_(String(r.orderNo)),
  // 賣貨便官方寄件單（10×14cm，含寄件 QR）：Mac 取號後自動產生 PDF 存雲端硬碟，這裡回傳給後台列印，貼包裹直接到 7-11 櫃台寄
  admin_myshipLabel: r => {
    const o = rows_("orders").find(x => String(x.orderNo) === String(r.orderNo)); if (!o) throw new Error("查無訂單");
    if (String(o.status) === "已取消") throw new Error("此訂單已取消，請勿寄出"); // 12-22：已取號的取消單賣貨便不能取消，擋列印避免誤寄
    const sh = json_(o.shipments, []).filter(x => x.auto && x.label);
    if (!sh.length) throw new Error("寄件單產生中，請 5 分鐘後再試");
    return { files: sh.map(x => ({ no: x.no, b64: Utilities.base64Encode(DriveApp.getFileById(x.label).getBlob().getBytes()) })) };
  },
  // 12-24 感熱機：後台按「列印」只是排進佇列，負責取號的 Mac（printd）每 15 秒來拿、直接印 100×150 標籤；手機 App 上按也一樣
  admin_printLabels: r => {
    stationOnly_(r.me);
    if (!printerOnline_()) throw new Error("感熱機離線：請確認取號電腦開著、感熱機 USB 已接上並開機");
    const want = [...new Set((r.orderNos || []).map(String))].slice(0, 50), all = rows_("orders"), ok = [], skip = [];
    want.forEach(no => { const o = all.find(x => String(x.orderNo) === no);
      if (!o || String(o.status) === "已取消" || !json_(o.shipments, []).some(x => x.auto && x.label)) skip.push(no); else ok.push(no); });
    printQAdd_(ok, r.me.user, !!r.reprint, labelSize_(r.size));
    return { queued: ok.length, skipped: skip };
  },
  // 12-25 老闆的感熱機（他自己地方的 Windows 印單小程式）
  admin_stationStatus: () => { const s = json_(PROPS_().getProperty("STATION_B"), null); return { online: !!stationOnline_(), msg: s ? String(s.msg || "") : "", seen: s ? s.at : 0, queue: json_(PROPS_().getProperty("STATIONQ_B"), []).length }; },
  admin_stationPush: r => {
    if (!stationOnline_()) throw new Error("你的感熱機沒有連線：請確認電腦開著、印單小程式在執行、感熱機已接上");
    const jobs = (r.jobs || []).slice(0, 30), c = CACHE_(), p = PROPS_(), q = json_(p.getProperty("STATIONQ_B"), []), out = [];
    jobs.forEach((j, i) => { const data = String(j.data || ""); if (!data || data.length > 99000 || !/^[A-Za-z0-9+/=]+$/.test(data)) return;
      const id = "SB" + Date.now().toString(36) + i; c.put("sb:" + id, data, 21600); q.push({ id: id, orderNo: String(j.orderNo || "").slice(0, 30), nos: (j.nos || []).map(String).slice(0, 10), at: Date.now(), by: r.me.user }); out.push(id); });
    p.setProperty("STATIONQ_B", JSON.stringify(q.slice(-60))); return { queued: out.length };
  },
  // 12-24 條碼貼紙 40×30：品名＋價格＋條碼（盤點刷條碼用），一樣排進感熱機佇列
  admin_printStickers: r => {
    stationOnly_(r.me);
    if (!printerOnline_()) throw new Error("感熱機離線：請確認取號電腦開著、感熱機 USB 已接上並開機");
    const items = (Array.isArray(r.items) ? r.items : []).slice(0, 60).map(x => ({ name: String(x.name || "").normalize("NFKC").slice(0, 40), barcode: (barcodeList_(x.barcode)[0] || "").slice(0, 20), price: Math.max(0, Math.round(Number(x.price) || 0)), qty: Math.max(1, Math.min(200, Math.floor(Number(x.qty) || 1))) })).filter(x => x.barcode);
    if (!items.length) throw new Error("沒有可列印的條碼");
    const f = String(r.fields || getSettings_().stickerFields || "name,price,barcode,digits").split(",").filter(x => ["name", "price", "barcode", "digits"].indexOf(x) >= 0);
    const lay = r.layout ? stickerLayout_(r.layout) : json_(getSettings_().stickerLayout, null); // 版面編輯器「印一張試試」帶目前拖拉的版面
    const so = String(getSettings_().stickerOffset || "0,0").split(",").map(Number);
    const q = printQ_(); q.push({ no: "ST" + Date.now().toString(36), kind: "sticker", items: items, fields: f.join(","), layout: lay, off: so, spec: stickerSpec_(), at: Date.now(), by: r.me.user });
    PROPS_().setProperty("PRINTQ", JSON.stringify(q.slice(-40)));
    return { queued: items.reduce((a, x) => a + x.qty, 0) };
  },
  // 12-24 使用者：感熱機設定集中在「設定 → 感熱機」（出貨權限就能改，不必有賣場設定權限）
  admin_savePrinter: r => {
    stationOnly_(r.me);
    const v = r.v || {}, n = (x, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(x) || 0)));
    if ("printerOn" in v) { if (v.printerOn) PROPS_().deleteProperty("PRINTER_OFF"); else PROPS_().setProperty("PRINTER_OFF", String(Date.now())); } // 12-31 使用者：老闆按列印沒反應 → 感熱機預設常開，只有按「關閉」才關
    if ("labelAuto" in v) setSetting_("labelAuto", v.labelAuto ? "TRUE" : "FALSE");
    if ("labelSize" in v) setSetting_("labelSize", labelSize_(v.labelSize));
    if ("labelOffset" in v) setSetting_("labelOffset", n((v.labelOffset || [])[0], -40, 40) + "," + n((v.labelOffset || [])[1], -40, 40));
    // 12-28：貼紙尺寸寫死又用猜的（間隙 0.5 公分被當成 0.5mm／2mm）→ 跳張、越印越偏浪費一堆紙。改成實量後填在設定，列印與換紙校正都用這組
    if ("stickerSpec" in v) setSetting_("stickerSpec", n((v.stickerSpec || [])[0], 15, 60) + "," + n((v.stickerSpec || [])[1], 1, 10));
    if ("stickerOffset" in v) setSetting_("stickerOffset", n((v.stickerOffset || [])[0], -40, 40) + "," + n((v.stickerOffset || [])[1], -40, 40));
    if ("stickerFields" in v) setSetting_("stickerFields", ["name", "price", "barcode", "digits"].filter(k => (v.stickerFields || []).indexOf(k) >= 0 || k === "barcode").join(","));
    return {};
  },
  // 測試列印／校正：寄件單測試框（含位置微調）、條碼貼紙測試、10×15 校正（窄紙不要校正，會把機器設定弄亂）
  // 12-28 郵局半自動登入（後台／App）：讀目前的驗證碼圖與狀態；code＝送出驗證碼、refresh＝換一張、want＝沒有郵局單也要現在登入（取號電腦下一輪處理）
  admin_ezLogin: r => {
    stationOnly_(r.me);
    const ck = CACHE_();
    if (r.code !== undefined) { const c = String(r.code || "").normalize("NFKC").replace(/\s/g, ""); if (!/^[0-9A-Za-z]{3,8}$/.test(c)) throw new Error("請輸入圖上的驗證碼"); ck.put("ezcode", c, 300); }
    if (r.refresh) ck.put("ezrefresh", "1", 300);
    if (r.want) ck.put("ezwant", "1", 900);
    const cap = json_(ck.get("ezcap"), null), out = PROPS_().getProperty("POST_EZ_OUT");
    return { cap: cap, waiting: !!ck.get("ezcode"), want: !!ck.get("ezwant"), loggedOut: !!out };
  },
  admin_printTest: r => { // what：label 測試框／calib 10×15 校正／stkcal 貼紙換紙校正（用設定的貼紙高度＋間隙）
    stationOnly_(r.me);
    if (!printerOnline_()) throw new Error("感熱機離線：請確認取號電腦開著、感熱機 USB 已接上並開機");
    const what = ["label", "calib", "stkcal"].indexOf(r.what) >= 0 ? r.what : "label";
    const q = printQ_(); q.push({ no: "TS" + Date.now().toString(36), kind: what === "label" ? "test" : what, size: labelSize_(r.size), spec: stickerSpec_(), at: Date.now(), by: r.me.user });
    PROPS_().setProperty("PRINTQ", JSON.stringify(q.slice(-40))); return {};
  },
  // 12-24 使用者：列印前預覽 → 請取號電腦用跟感熱機一樣的裁切／轉向／微調產生圖片，後台輪詢拿圖
  admin_printPreview: r => {
    if (!printerOnline_()) throw new Error("感熱機離線，無法產生預覽");
    const id = "PV" + Date.now().toString(36), q = printQ_(); q.push({ no: id, kind: "preview", orderNo: String(r.orderNo || ""), size: labelSize_(r.size), at: Date.now(), by: r.me.user });
    PROPS_().setProperty("PRINTQ", JSON.stringify(q.slice(-40))); return { id: id };
  },
  admin_printPreviewGet: r => { const c = CACHE_(); return { png: c.get("pv:" + String(r.id || "")) || "", err: c.get("pverr:" + String(r.id || "")) || "" }; },
  // 12-24 使用者：郵局寄件要先付郵資，記下是誰付的（報表營運費用的付款人加總會算進去；郵資本身已在物流成本，不另外新增支出）
  admin_shipPaidBy: r => {
    const o = rowsBy_("orders", "orderNo", [String(r.orderNo || "")])[0]; if (!o) throw new Error("查無訂單");
    const who = String(r.who || "").normalize("NFKC").replace(/[<>"'`]/g, "").trim().slice(0, 20), list = json_(o.shipments, []), sh = list.find(x => x.no === String(r.no || ""));
    if (!sh) throw new Error("查無寄件單"); if (who) { sh.paidBy = who; sh.paidByAt = ts_(new Date()); } else { delete sh.paidBy; delete sh.paidByAt; }
    setOrderField_(String(o.orderNo), { shipments: JSON.stringify(list) }); return {};
  },
  admin_saveStickerLayout: r => { setSetting_("stickerLayout", JSON.stringify(stickerLayout_(r.layout))); return {}; },
  admin_printStatus: () => { const s = json_(PROPS_().getProperty("PRINTER"), null), pw = PROPS_().getProperty("PRINTER_OFF") ? 0 : Date.now(); return { online: !!printerOnline_(), msg: s ? String(s.msg || "") : "", seen: s ? s.at : 0, host: s ? String(s.host || "") : "", queue: printQ_().length, want: pw > 0 && Date.now() - pw < 3 * 3600000, wantAt: pw }; },
  admin_logiPrintBatch: r => logiPrintBatch_((r.orderNos || []).map(String)),
  admin_logiStatus: () => ({ logi: logiCfg_().public }),
  // 用正式商店代號送一張「故意缺門市」的單：只看綠界回什麼錯（金鑰錯／未開通物流／參數錯），不會真的成立
  admin_logiProbe: () => { const c = logiCfg_(true); const p = { MerchantID: c.mid, MerchantTradeDate: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss"),
    LogisticsType: "CVS", LogisticsSubType: "UNIMARTC2C", GoodsAmount: "100", CollectionAmount: "100", IsCollection: "N", GoodsName: "測試", SenderName: "測試人員", SenderCellPhone: "0912345678",
    ReceiverName: "測試人員", ReceiverCellPhone: "0912345678", ServerReplyURL: EXEC_URL + "?cb=logi" };
    p.CheckMacValue = logiMac_(p, c); return { live: !c.stage, reply: logiPost_(c.host + "/Express/Create", p).slice(0, 200) }; },
  // 清掉某個訪客碼的流量（測試用資料）；只有管理者
  admin_trafficPurge: r => ({ removed: trafficPurge_(r.vid) }),
  admin_users: () => { const u = users_(); return { users: Object.keys(u).map(n => ({ name: n, role: u[n].role, perms: permsOf_(u[n]), title: String(u[n].title || ""),
      line: u[n].lineUid ? { name: u[n].lineName || "", pic: u[n].linePic || "", at: u[n].lineAt || "" } : null, invite: inviteOf_(n) })), roles: ROLES,
    perms: PERMS.map(g => [g[0], g[1].map(p => [p[0], p[1]])]), rolePerms: ROLE_PERMS }; },
  admin_saveUser: r => {
    // 帳號名稱留空＝邀請制（12-01 使用者：「新增帳號要有網址，我開權限、出網址」）：先建待綁定帳號，對方用邀請網址以 LINE 綁定時改成 LINE 名稱
    if (!String(r.name || "").trim()) {
      const u0 = users_(); let tmp; do { tmp = "待綁定-" + Utilities.getUuid().slice(0, 4); } while (u0[tmp]);
      r = Object.assign({}, r, { name: tmp }); ADMIN_SAVE_PENDING_ = tmp;
    }
    const name = String(r.name || "").normalize("NFKC").trim(), role = String(r.role || ""), pass = String(r.pass || "").normalize("NFKC").trim();
    if (!/^[\w.@\-\u3400-\u9fff]{2,20}$/.test(name)) throw new Error("帳號限中英數字 2–20 字");
    if (!ROLES[role]) throw new Error("請選擇權限");
    const u = users_(), isNew = !u[name];
    if (isNew && pass && pass.length < 4) throw new Error("密碼至少 4 碼");
    if (isNew && !pass) { setAdmin_(name, Utilities.getUuid() + Utilities.getUuid(), role); } // 只用 LINE 登入的帳號：隨機密碼，無法用密碼登入
    if (!isNew && u[name].role === "owner" && role !== "owner" && Object.keys(u).filter(n => u[n].role === "owner").length < 2) throw new Error("至少要保留一個超級管理員");
    if (name === r.me.user && role !== "owner") throw new Error("不能降低自己的權限");
    if (pass) { setAdmin_(name, pass, role); if (!isNew) revokeUser_(name); }
    else if (!isNew) { u[name].role = role; saveUsers_(u); } // 新帳號上面 setAdmin_ 已寫入（12-01：u 是舊快照，u[name] 不存在 → Cannot set properties of undefined）
    // 自訂權限：只存合法的項目；改回預設角色就清掉
    const u2 = users_();
    if (role === "custom") u2[name].perms = (Array.isArray(r.perms) ? r.perms : []).filter(k => PERM_KEYS.indexOf(k) >= 0); else delete u2[name].perms;
    if (ADMIN_SAVE_PENDING_ === name) u2[name].pending = true;
    // 12-27 職稱（顯示用，例：負責人）：空白＝顯示角色名稱。使用者：老闆看到「自訂」不好看
    if (r.title !== undefined) { const t = String(r.title || "").normalize("NFKC").replace(/[<>"'`]/g, "").trim().slice(0, 12); if (t) u2[name].title = t; else delete u2[name].title; }
    saveUsers_(u2);
    if (ADMIN_SAVE_PENDING_ === name || (isNew && !pass)) { ADMIN_SAVE_PENDING_ = ""; return Object.assign({ name: name }, ADMIN.admin_lineInvite(Object.assign({}, r, { name: name }))); } // 新帳號一律直接回邀請網址
    return { name: name };
  },
  // 帳號改名（12-02 使用者：自訂帳號要能取名字）：搬 USERS 的鍵、邀請連結跟著改；該帳號既有登入失效（session 存帳號名稱）
  admin_renameUser: r => {
    const u = users_(), from = String(r.name || ""), to = String(r.newName || "").normalize("NFKC").trim();
    if (!u[from]) throw new Error("查無此帳號");
    if (from === r.me.user) throw new Error("自己的帳號請在「我的帳號」變更");
    if (!/^[\w.@\-\u3400-\u9fff]{2,20}$/.test(to)) throw new Error("名稱限中英數字 2–20 字");
    if (u[to]) throw new Error("已有同名帳號");
    u[to] = u[from]; delete u[to].pending; delete u[from]; saveUsers_(u); revokeUser_(from);
    const p = PROPS_(), all = p.getProperties();
    Object.keys(all).forEach(k => { if (k.indexOf("INV_") !== 0) return; const v = json_(all[k], null); if (v && v.user === from) { v.user = to; p.setProperty(k, JSON.stringify(v)); } });
    return { name: to };
  },
  admin_deleteUser: r => {
    const u = users_(), name = String(r.name || "");
    if (!u[name]) return;
    if (name === r.me.user) throw new Error("不能刪除自己");
    if (u[name].role === "owner" && Object.keys(u).filter(n => u[n].role === "owner").length < 2) throw new Error("至少要保留一個超級管理員");
    delete u[name]; saveUsers_(u); revokeUser_(name);
  },
  // 12-30 使用者：後台載入慢 → 量測 admin_orders 5.5 秒，其中強制檢查過期 1.2 秒、物流紀錄 0.7 秒：過期改 10 分鐘一次（排程也會跑），物流時間軸快取 3 分鐘
  admin_orders: () => { expireOrders_(false); const all = rows_("orders"), np = noPickMap_(all);
    // 物流紀錄（12-16 使用者：未取貨也要看得到物流狀態）：操作紀錄裡的「賣貨便取號」「物流狀態」依訂單整理成時間軸
    const cLg = CACHE_(), hitLg = json_(cLg.get("admLogi"), null);
    const lg = hitLg || {}; if (!hitLg) try { rowsBy_("audit", "action", ["賣貨便取號", "物流狀態"]).forEach(a => { const no = String(a.target || ""); if (!no) return;
      const d = String(a.detail || "").split("・"); (lg[no] = lg[no] || []).push({ at: String(a.ts).slice(5, 16), st: a.action === "賣貨便取號" ? "取號 " + (d[1] || "") : (d[1] || "").slice(0, 20) }); }); ; try { const j = JSON.stringify(lg); if (j.length < 90000) cLg.put("admLogi", j, 180); } catch (e) {} } catch (e) {}
    return {
    orders: all.map(o => ({ noPick: noPickOf_(o), noPickN: np(o), logi: (lg[String(o.orderNo)] || []).sort((a, b) => a.at < b.at ? -1 : 1),
      orderNo: String(o.orderNo), createdAt: String(o.createdAt), name: String(o.name), phone: String(o.phone),
      line: String(o.line), shipMethod: String(o.shipMethod), address: String(o.address), note: String(o.note),
      items: json_(o.items, []), subtotal: Number(o.subtotal), tierSaving: Number(o.tierSaving), code: String(o.code),
      codeDiscount: Number(o.codeDiscount), bundleDiscount: Number(o.bundleDiscount) || 0, shipping: Number(o.shipping), packages: Number(o.packages) || 1, total: Number(o.total),
      status: String(o.status), payStatus: String(o.payStatus), lineName: String(o.lineName || ""), lineUid: String(o.lineUid || ""), payMethod: String(o.payMethod || ""), payFee: Number(o.payFee) || 0,
      feeSrc: String(o.feeSrc || ""), paidAt: String(o.paidAt || ""), shipAfter: String(o.shipAfter || ""), vaBank: String(o.vaBank || ""), vaAccount: String(o.vaAccount || ""), vaExpire: String(o.vaExpire || ""), pointsUsed: Number(o.pointsUsed) || 0, shipments: json_(o.shipments, []), logiCost: logiCostOf_(o), preHold: String(o.preHold || ""), preAt: String(o.preAt || ""), refBy: o.refBy ? 1 : 0, refAt: String(o.refAt || ""),
      invInfo: json_(o.invInfo, null), invNo: String(o.invNo || ""), invDate: String(o.invDate || ""), invState: String(o.invState || ""), payRef: String(o.payRef || ""),
      channel: String(o.channel || ""), staff: String(o.staff || ""), cashIn: Number(o.cashIn) || 0, refOrder: String(o.refOrder || ""), splitOf: String(o.splitOf || ""), payAcct: String(o.payAcct || ""), shipper: String(o.shipper || ""), tag: String(o.tag || ""), modBy: String(o.modBy || ""),
    })).reverse(),
    unclaimed: unclaimed_(),
    shippers: Object.keys(users_()).filter(n => users_()[n].role !== "owner" && n !== "老闆" && !/^待綁定-/.test(n)), // 12-27 出貨人選項：老闆、我＋夥伴帳號
  }; },
  admin_saveProduct: r => {
    const p = r.product || {};
    if (!p.name) throw new Error("請填寫商品名稱");
    // 安全審查 2026-12-03：商品編號會進分享頁路徑 p/<id>.html 與 HTML 屬性 → 只收 p＋英數；售價不可負；庫存只收 -1（不限）或 ≥0 整數；
    // 圖片一律是網站上的檔案（media/…，所有素材自架；不收外部網址）
    const id = p.id || "p" + Date.now().toString(36);
    if (!/^p[0-9a-z]{1,20}$/.test(String(id))) throw new Error("商品編號格式錯誤");
    if (!(Number(p.price) >= 0) || !(Number(p.listPrice || 0) >= 0)) throw new Error("售價不可為負數");
    if (!(p.stock === "" || p.stock === null || p.stock === undefined) && !(Number.isInteger(Number(p.stock)) && Number(p.stock) >= -1)) throw new Error("庫存請填整數（空白＝不限）");
    if ((p.images || []).some(x => !MEDIA_IMG_RE_.test(String(x)))) throw new Error("商品圖片請用上傳（不接受外部網址）");
    // 12-18 使用者：合夥商品的庫存要照實際到貨數量，不可不限量（不限量＝貨還沒到、其實是老闆出貨，應為代售）
    if (!String(p.supplier || "").trim() && !p.storeOnly && (p.stock === "" || p.stock === null || p.stock === undefined || Number(p.stock) < 0)) throw new Error("合售商品請依實際到貨數量填寫庫存；貨還沒到請先設為代售");
    const old = rowsBy_("products", "id", [id])[0];
    let bc;
    if (p.barcode !== undefined) { const L = barcodeList_(p.barcode); L.forEach(c => { if (barcodeOwner_(c, id)) throw new Error("條碼 " + c + " 已被「" + barcodeOwner_(c, id).name + "」使用"); }); bc = L.join(","); }
    if (!old && !bc) bc = nextStoreBarcode_(); // 12-24 使用者：新增商品自動產生店內條碼
    upsert_("products", "id", {
      id: id, name: p.name, category: p.category || "", price: String(Number(p.price) || 0),
      listPrice: String(Number(p.listPrice) || 0), desc: p.desc || "", images: JSON.stringify(p.images || []),
      tiers: JSON.stringify((p.tiers || []).filter(t => Number(t.qty) > 1 && Number(t.price) > 0)
        .map(t => ({ qty: Number(t.qty), price: Number(t.price) })).sort((a, b) => a.qty - b.qty)),
      stock: p.stock === "" || p.stock === null || p.stock === undefined ? "-1" : String(Number(p.stock)),
      active: p.active ? "TRUE" : "FALSE", hot: p.hot ? "TRUE" : "FALSE", sort: String(Number(p.sort) || 0),
      updatedAt: new Date().toISOString(), cvsOk: p.cvsOk ? "TRUE" : "FALSE", brand: String(p.brand || "").normalize("NFKC").trim(),
      supplier: String(p.supplier || "").normalize("NFKC").trim(), commission: String(Math.max(0, Math.min(100, Number(p.commission) || 0))),
      cost: String(Math.max(0, Number(p.cost) || 0)), splitMode: p.splitMode === "commission" || String(p.supplier || "").trim() ? "commission" : "profit", costBy: p.costBy === "owner" ? "owner" : "us", // 12-22：有貨主＝代售，一律銷售抽成（雷拉洛曾被設成淨利分成、不進代售帳）
      preorder: p.preorder ? "TRUE" : "FALSE", dims: dims_(p.dims).join(","), weight: String(Math.max(0, Number(p.weight) || 0)), cvsBig: p.cvsBig ? "TRUE" : "FALSE", cvsPer: String(Number(p.cvsPer) === -2 ? -2 : Math.max(0, Math.floor(Number(p.cvsPer) || 0))), // -2＝一件分兩包（12-23） homePer: String(Math.max(0, Math.round((Number(p.homePer) || 0) * 2) / 2)),
      group: String(p.group || "").normalize("NFKC").trim().slice(0, 40), groupLabel: String(p.groupLabel || "").normalize("NFKC").trim().slice(0, 20),
      salePrice: String(Math.max(0, Number(p.salePrice) || 0)), saleStart: tpeStr_(p.saleStart), saleEnd: tpeStr_(p.saleEnd),
      related: (Array.isArray(p.related) ? p.related : []).map(String).filter(x => /^p[0-9a-z]+$/.test(x) && x !== id).slice(0, 8).join(","),
      kit: (p.kit === undefined ? String((rowsBy_("products", "id", [id])[0] || {}).kit || "").split(",") : Array.isArray(p.kit) ? p.kit : String(p.kit || "").split(",")).map(x => String(x).trim()).filter(x => /^p[0-9a-z]{1,20}$/.test(x) && x !== id).slice(0, 12).join(","),
      preorderOpen: p.preorderOpen ? "TRUE" : "FALSE", preorderEta: String(p.preorderEta || "").normalize("NFKC").trim().slice(0, 20), preMode: p.preMode === "pay" || p.preMode === "confirm" ? p.preMode : "",
      scale: scale_(p.scale),
      barcode: bc, storeOnly: p.storeOnly === undefined ? undefined : (p.storeOnly ? "TRUE" : "FALSE"),
    });
    // 多國語言（12-09）：名稱或說明有變才重翻（失敗不影響存檔）
    try { const cur = rowsBy_("products", "id", [id])[0]; if (cur && i18nStale_(cur)) setCell_("products", cur, "i18n", JSON.stringify(i18nMake_(cur))); } catch (e) {}
    // 後台手動改庫存也記一筆異動（12-06）
    { const was = old ? (old.stock === "" ? -1 : Number(old.stock)) : -1, now = p.stock === "" || p.stock === null || p.stock === undefined ? -1 : Number(p.stock);
      if (old && was !== now) try { invLog_([{ productId: id, name: p.name, delta: now < 0 || was < 0 ? "" : now - was, after: now, type: "手動修改", note: (was < 0 ? "不限量" : was) + " → " + (now < 0 ? "不限量" : now), user: r.me.user }]); } catch (e) {} }
    try { restockNotify_(); } catch (e) {}
    try { preRelease_(); } catch (e) {}
    try { lowStockCheck_(); } catch (e) {}
    let share = "";
    try { share = sharePage_(id); } catch (e) {}
    return { id: id, share: share };
  },
  admin_deleteProduct: r => { remove_("products", "id", r.id); },
  // ── 商品批次編輯（2026-12-09）：一次改多個商品的售價／上下架／缺貨中／熱銷／分類 ──
  // set＝{price?, priceMode?("set"|"pct"|"add"), active?, preorder?, hot?, category?}；每件寫一筆操作紀錄差異
  // 合售商品改由老闆庫存出貨（12-19 使用者）：該品項改代售（赤貧軍團(老闆)・5%），沒動用的合售庫存加回去並記異動
  // 12-27 出貨人：空白＝自動（有代售品項＝老闆、全合售＝我）；boss／me／u:<帳號名>
  // 12-30 使用者：訂單多、分享給夥伴時要有自己好辨識的標記 → 每張訂單一個短標記（12 字內），列表、預覽圖、分享文字都顯示
  admin_setTag: r => {
    const o = rowsBy_("orders", "orderNo", [String(r.orderNo || "")])[0]; if (!o) throw new Error("查無訂單");
    const t = String(r.tag || "").normalize("NFKC").replace(/[<>"'`\r\n\t]/g, "").trim().slice(0, 12);
    setOrderField_(String(o.orderNo), { tag: t }); return { tag: t };
  },
  // 12-31 使用者：1/50 挖土機改三菱手（刷機版）由老闆拿去改，每台費用 $400 → 訂單按「老闆送改／我送改」＝記一筆合售營運費用（付款人＝送改的人），再按一次取消
  // 2027-01-01 使用者：待對帳沒回報末五碼的單，後台按一下就傳 LINE 提醒（同一張單 10 分鐘內只能傳一次）
  admin_trRemind: r => {
    const o = rowsBy_("orders", "orderNo", [String(r.orderNo || "")])[0]; if (!o) throw new Error("查無訂單");
    if (String(o.payMethod) !== "Transfer" || String(o.payStatus) === "paid" || String(o.status) === "已取消") throw new Error("此訂單不需提醒");
    if (!o.lineUid) throw new Error("這位客人沒有 LINE，請改用電話聯絡");
    const c = CACHE_(), k = "trm:" + o.orderNo; if (c.get(k)) throw new Error("10 分鐘內已提醒過");
    const ok = pushTo_(String(o.lineUid), [{ type: "text", text: ["【赤貧軍團】匯款回報提醒", String(o.name || "").trim() + " 您好，", "", "訂單編號：" + o.orderNo, /* 2027-01-01 使用者：依訂單上的姓名稱呼客人 */ "應付金額：NT$" + Number(o.total).toLocaleString(), "",
      "・已匯款：請直接在此對話輸入「帳號末五碼」（例如：12345）", "・尚未匯款：請匯款至下列帳戶，並於 " + transferDue_(o) + " 前完成（逾期訂單將自動取消）", "", String(getSettings_().bankInfo || "").replace(/^匯款帳戶[^\n]*\n+/, "").trim(), "",
      "如有任何問題，請直接於此留言，我們將依序回覆。"].join("\n") }]);
    if (!ok) throw new Error("LINE 傳送失敗（客人可能已封鎖官方帳號）");
    c.put(k, "1", 600); KV_.setProperty("TRREMM_" + o.orderNo, ts_(new Date())); sysLog_(r.me.user, "admin", "匯款回報提醒", o.orderNo + "・" + o.name, String(o.orderNo));
    return { at: ts_(new Date()) };
  },
  admin_setShipAfter: r => { // 2027-01-02 後台修改指定出貨日（空＝盡快）
    const o = rowsBy_("orders", "orderNo", [String(r.orderNo || "")])[0]; if (!o) throw new Error("查無訂單");
    const d = String(r.date || ""); if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error("日期格式錯誤");
    setOrderField_(String(o.orderNo), { shipAfter: d }); sysLog_(r.me.user, "admin", "指定出貨日", o.orderNo + "・" + (d || "盡快出貨"), String(o.orderNo)); return { shipAfter: d };
  },
  admin_modFee: r => {
    const o = rowsBy_("orders", "orderNo", [String(r.orderNo || "")])[0]; if (!o) throw new Error("查無訂單");
    const by = String(r.by || ""), qty = json_(o.items, []).filter(i => /刷機|改三菱手/.test(String(i.name))).reduce((a, i) => a + (Number(i.qty) || 0), 0);
    if (!qty) throw new Error("這張訂單沒有刷機版商品");
    const eid = "mod_" + String(o.orderNo);
    if (!by || by === String(o.modBy || "")) { try { remove_("expenses", "id", eid); } catch (e) {} setOrderField_(String(o.orderNo), { modBy: "" }); return { modBy: "" }; }
    if (by !== "boss" && by !== "me") throw new Error("參數錯誤");
    const fee = Number(getSettings_().modFee) || 400;
    upsert_("expenses", "id", { id: eid, date: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"), item: "1/50 挖土機改三菱手（刷機）×" + qty, amount: String(fee * qty),
      note: "訂單 " + o.orderNo + " " + String(o.name) + "・" + (by === "boss" ? "老闆" : "伯彥") + "送改・每台 $" + fee, scope: "all", payer: by === "boss" ? "拉霸豪" : "林伯彥", cat: "" });
    setOrderField_(String(o.orderNo), { modBy: by }); return { modBy: by, amount: fee * qty };
  },
  admin_setShipper: r => {
    const o = rows_("orders").find(x => String(x.orderNo) === String(r.orderNo)); if (!o) throw new Error("查無訂單");
    const v = String(r.value || ""), U = users_();
    if (!(v === "" || v === "boss" || v === "me" || (/^u:/.test(v) && U[v.slice(2)]))) throw new Error("出貨人不存在");
    setOrderField_(String(o.orderNo), { shipper: v });
    // 12-29 使用者：出貨人改成我（伯彥）＝整單改合售 —— 代售品項改合售；合售有庫存的扣合售庫存（記異動）；只有老闆有的貨（不限量代售品）記一筆向老闆拿貨的採購（未結帳）
    if (v === "me") { const lk = LockService.getScriptLock(); if (lk.tryLock(20000)) try { return Object.assign({ shipper: v }, partnerAllLocked_(String(o.orderNo), r.me)); } finally { lk.releaseLock(); } }
    // 12-30 使用者：改由老闆出貨但單品沒跟著轉代售 → 點貨會少 → 出貨人改老闆＝整單改代售（合售品項改代售、合售庫存退回），跟「改伯彥＝整單合售」對稱
    if (v === "boss") { const ids = [...new Set(json_(o.items, []).filter(i => !String(i.supplier || "").trim() && !/~/.test(String(i.id))).map(i => String(i.id)))];
      let back = 0; ids.forEach(id => { try { back += ADMIN.admin_itemConsign({ orderNo: o.orderNo, itemId: id, me: r.me }).back; } catch (e) {} });
      return { shipper: v, consigned: ids.length, back: back }; }
    return { shipper: v };
  },
  // 12-27 混合單一鍵改由老闆出貨：合售品項全部改代售（同 admin_itemConsign，合售庫存退回），出貨人回到自動（＝老闆）
  admin_consignAll: r => {
    const o = rows_("orders").find(x => String(x.orderNo) === String(r.orderNo)); if (!o) throw new Error("查無訂單");
    const ids = [...new Set(json_(o.items, []).filter(i => !String(i.supplier || "").trim() && !/~/.test(String(i.id))).map(i => String(i.id)))];
    if (!ids.length) throw new Error("這張單已經都是代售");
    let back = 0, items = null; ids.forEach(id => { const x = ADMIN.admin_itemConsign({ orderNo: o.orderNo, itemId: id, me: r.me }); back += x.back; items = x.items; });
    setOrderField_(String(o.orderNo), { shipper: "" }); return { items: items, back: back, n: ids.length };
  },
  // 12-30 使用者：單一品項改合售（例：合售的黑色攀爬車交給老闆一起出貨）→ 同「出貨人改伯彥」的規則，只處理這一項、不改出貨人
  admin_itemPartner: r => {
    const lk = LockService.getScriptLock(); if (!lk.tryLock(20000)) throw new Error("系統忙碌，請稍後再試");
    try { const x = partnerAllLocked_(String(r.orderNo || ""), r.me, String(r.itemId || "")); if (!x.converted) throw new Error("此品項已是合售或不存在");
      return Object.assign(x, { items: json_((rowsBy_("orders", "orderNo", [String(r.orderNo)])[0] || {}).items, []) }); } finally { lk.releaseLock(); } },
  admin_itemConsign: r => { // 12-27：連按兩個品項會兩支同時讀舊 items 互蓋（庫存退了、品項沒改到）→ 排隊執行
    const lk = LockService.getScriptLock(); if (!lk.tryLock(20000)) throw new Error("系統忙碌，請稍後再試");
    try { return itemConsignLocked_(r); } finally { lk.releaseLock(); } },

  // 系統儀表板（12-19 使用者：傳輸量、預估費用、伺服器、資料庫）：只有超級管理員（不在 PERMS）
  admin_infra: () => {
    const out = { at: ts_(new Date()) }, c = CacheService.getScriptCache();
    out.uf = { today: ufToday_(), limit: UF_LIMIT, days: [0, 1, 2, 3, 4, 5, 6].map(i => { const d = Utilities.formatDate(new Date(Date.now() - i * 86400000), "Asia/Taipei", "yyyyMMdd"); return { d: d, n: Number(c.get("uf:" + d)) || 0 }; }) };
    try { out.db = SB_() ? sbRpc_("infra_stats", {}) : null; } catch (e) { out.db = null; }
    try { const r = UrlFetchApp.fetch("https://api.github.com/repos/linpoyes/lipo-guide", { headers: { Authorization: "Bearer " + PROPS_().getProperty("GH_TOKEN"), "User-Agent": "chipin" }, muteHttpExceptions: true });
      out.repoKB = r.getResponseCode() === 200 ? Number(JSON.parse(r.getContentText()).size) || 0 : null; } catch (e) { out.repoKB = null; }
    const days = []; for (let i = 0; i < 7; i++) days.push(Utilities.formatDate(new Date(Date.now() - i * 86400000), "Asia/Taipei", "yyyyMMdd"));
    try { const g = c.getAll(days.map(d => "rqd:" + d)); out.req = days.map(d => ({ d: d, n: Number(g["rqd:" + d]) || 0 })); } catch (e) { out.req = []; }
    try { const from = Utilities.formatDate(new Date(Date.now() - 30 * 86400000), "Asia/Taipei", "yyyy-MM-dd HH:mm:ss"), ev = trafficWindow_(from).ev.filter(x => !/^pentest/.test(x.vid));
      const byDay = {}, vis = {}; ev.forEach(x => { if (x.type !== "view" && x.type !== "product") return; const d = String(x.ts).slice(0, 10); byDay[d] = (byDay[d] || 0) + 1; vis[x.vid] = 1; });
      out.traffic = { views: Object.values(byDay).reduce((a, b) => a + b, 0), visitors: Object.keys(vis).length, byDay: byDay }; } catch (e) { out.traffic = null; }
    try { out.line = lineQuota_(); } catch (e) { out.line = null; }
    try { const m = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM"); out.ordersMonth = rows_("orders").filter(o => String(o.createdAt).slice(0, 7) === m && String(o.channel || "") !== "pos").length; } catch (e) {}
    return out;
  },
  // 商品排序（12-19 老闆：順序沒辦法調整、同款要讓 9900 那款當封面）：ids 依新順序，sort 依序寫 1、2、3…
  admin_sortProducts: r => {
    const ids = [...new Set((r.ids || []).map(String))].filter(x => /^p[0-9a-z]{1,20}$/.test(x)).slice(0, 2000);
    if (!ids.length) throw new Error("沒有商品");
    // 12-29：商品多了以後 rowsBy_ 把一百多個編號塞進網址 → 「超過上限：UrlFetch URL 長度」儲存失敗；而且逐筆 setCell_ 一筆一次 UrlFetch。
    //   改成讀全部商品（一次 RPC）＋有變動的整批 upsert（只送 id、sort，一次 POST）
    const byId = {}; rows_("products").forEach(x => byId[String(x.id)] = x);
    const ch = ids.map((id, i) => ({ id: id, sort: String(i + 1), row: byId[id] })).filter(x => x.row && String(x.row.sort) !== x.sort);
    if (ch.length && SB_()) { for (let i = 0; i < ch.length; i += 200) sb_("post", "products?on_conflict=id", ch.slice(i, i + 200).map(x => dbRow_("products", { id: x.id, sort: x.sort })), "resolution=merge-duplicates,return=minimal"); dbFlush_("products"); }
    else ch.forEach(x => setCell_("products", x.row, "sort", x.sort));
    dropCatalog_(); return { changed: ch.length };
  },
  admin_bulkProducts: r => {
    const ids = [...new Set((r.ids || []).map(String))].filter(x => /^p[0-9a-z]{1,20}$/.test(x)).slice(0, 300);
    if (!ids.length) throw new Error("請先勾選商品");
    const st = r.set || {}, rows = rowsBy_("products", "id", ids), out = [];
    if (st.category !== undefined && !CATS_.some(c => c === st.category)) throw new Error("分類錯誤");
    const pv = Number(st.price), mode = st.priceMode || "set";
    if (st.price !== undefined && st.price !== "" && !(isFinite(pv))) throw new Error("價格請填數字");
    rows.forEach(row => {
      const ch = {};
      if (st.price !== undefined && st.price !== "") {
        const cur = Number(row.price) || 0, np = Math.round(mode === "pct" ? cur * (1 + pv / 100) : mode === "add" ? cur + pv : pv);
        if (!(np >= 0)) throw new Error(String(row.name) + "：價格不可為負數");
        if (np !== cur) ch.price = String(np);
      }
      ["active", "preorder", "hot"].forEach(k => { if (st[k] !== undefined && st[k] !== null) { const v = st[k] ? "TRUE" : "FALSE"; if (String(row[k]).toUpperCase() !== v) ch[k] = v; } });
      if (st.category !== undefined && String(row.category) !== st.category) ch.category = st.category;
      Object.keys(ch).forEach(k => setCell_("products", row, k, ch[k]));
      if (Object.keys(ch).length) { setCell_("products", row, "updatedAt", new Date().toISOString()); out.push({ id: String(row.id), name: String(row.name), before: Object.keys(ch).reduce((a, k) => (a[k] = String(row[k]), a), {}), after: ch }); }
    });
    try { restockNotify_(); } catch (e) {}
    try { preRelease_(); } catch (e) {}
    try { lowStockCheck_(); } catch (e) {}
    // 分享頁（價格、上下架會顯示在預覽上）：最多更新 30 頁，其餘等每日排程
    out.slice(0, 30).forEach(x => { try { sharePage_(x.id); } catch (e) {} });
    return { changed: out.length, items: out };
  },
  // ── 補貨建議（2026-12-09）：近 N 天銷量（網路＋門市，不含已取消與退貨）→ 每日速度、可賣天數、建議叫貨量 ──
  // 只算有實際庫存數的非代售商品；在途量＝採購單還沒到齊的數量
  admin_reorder: r => {
    const days = Math.max(7, Math.min(180, Number(r.days) || 30)), cover = Math.max(7, Math.min(180, Number(r.cover) || 30));
    const since = Utilities.formatDate(new Date(Date.now() - days * 86400000), "Asia/Taipei", "yyyy-MM-dd");
    const sold = {};
    rows_("orders").forEach(o => { if (String(o.status) === "已取消" || String(o.createdAt).slice(0, 10) < since) return;
      json_(o.items, []).forEach(i => { if (i && i.id) sold[i.id] = (sold[i.id] || 0) + (Number(i.qty) || 0); }); });
    const onOrder = {}, model = {};
    rows_("purchases").sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(x => {
      const pid = String(x.productId || ""), m = String(x.item || "").match(/^([A-Z]\d{5})/); if (!pid) return;
      if (m) model[pid] = m[1];
      const got = json_(x.arrivals, []).reduce((a, y) => a + (Number(y.qty) || 0), 0), left = (Number(x.qty) || 0) - got;
      if (left > 0) onOrder[pid] = (onOrder[pid] || 0) + left;
    });
    const items = rows_("products").map(product_).filter(p => !isConsign_(p) && p.stock >= 0).map(p => {
      const s = Math.max(0, sold[p.id] || 0), rate = s / days, oo = onOrder[p.id] || 0;
      const need = Math.max(0, Math.ceil(rate * cover) - p.stock - oo);
      return { id: p.id, name: p.name, image: (p.images || [])[0] || "", stock: p.stock, sold: s, rate: Math.round(rate * 100) / 100,
        daysLeft: rate ? Math.floor(p.stock / rate) : null, onOrder: oo, suggest: need, cost: p.cost, model: model[p.id] || "", active: p.active };
    }).sort((a, b) => (b.suggest > 0) - (a.suggest > 0) || ((a.daysLeft === null ? 1e9 : a.daysLeft) - (b.daysLeft === null ? 1e9 : b.daysLeft)) || b.sold - a.sold);
    return { days: days, cover: cover, items: items };
  },
  // ── 庫存系統（2026-12-06）──
  admin_invList: () => { const pd = pendingShip_(); return { items: rows_("products").map(product_).filter(p => !isConsign_(p)).map(p => ({ id: p.id, name: p.name, barcode: p.barcode, stock: p.stock, price: p.price, category: p.category,
    image: (p.images || [])[0] || "", active: p.active, storeOnly: p.storeOnly, supplier: p.supplier, group: p.group, groupLabel: p.groupLabel, preorder: p.preorder, pend: pd[p.id] || 0 })) }; },
  admin_invLookup: r => {
    const c = barcodeClean_(r.code); if (!c) return { found: false };
    const rows = rows_("products").filter(x => !isConsign_(x)), hit = rows.find(x => barcodeList_(x.barcode).indexOf(c) >= 0) || rows.find(x => String(x.id) === c.toLowerCase());
    return hit ? { found: true, item: (p => ({ id: p.id, name: p.name, barcode: p.barcode, stock: p.stock, price: p.price, image: (p.images || [])[0] || "", active: p.active, storeOnly: p.storeOnly }))(product_(hit)) } : { found: false, code: c };
  },
  admin_barcodeSet: r => {
    const id = String(r.id || ""), L = barcodeList_(r.barcode), bc = L.join(","), row = rowsBy_("products", "id", [id])[0];
    if (!row) throw new Error("找不到商品");
    L.forEach(c => { if (barcodeOwner_(c, id)) throw new Error("條碼 " + c + " 已被「" + barcodeOwner_(c, id).name + "」使用"); });
    setCell_("products", row, "barcode", bc); return { id: id, barcode: bc };
  },
  // 店內碼：EAN-13，20 開頭（GS1 保留給店內自用，不會跟原廠條碼撞）＋10 碼流水號＋檢查碼
  admin_barcodeAssign: r => {
    const lock = LOCK_(); lock.waitLock(20000);
    try {
      const rows = rows_("products"), ids = new Set((r.ids || []).map(String));
      const out = {}, taken = [];
      rows.filter(x => ids.has(String(x.id)) && !String(x.barcode || "").trim()).forEach(x => { const b = nextStoreBarcode_(taken); taken.push(b); setCell_("products", x, "barcode", b); out[x.id] = b; });
      return { assigned: out };
    } finally { lock.releaseLock(); }
  },
  // 點貨入庫：lines＝[{id, qty}]；不限量（-1）的商品第一次入庫＝直接變成實際數量（使用者 12-06：代售品貨到才建庫存）
  // applyPurchase＝同時登記到採購單的到貨（依日期先後，填到該商品還沒到齊的採購單）
  // 12-28 點貨：訂貨單上還沒建成商品的品項（未連結商品）也要能登記到貨 → 只記到該筆採購的 arrivals（不動庫存）
  // 12-29 使用者：預購介面看數據 → 到貨通知／預購登記明細（含已通知），依商品群組彙總在前端做
  admin_restockList: () => { const P = {}; rows_("products").map(product_).forEach(p => P[p.id] = p);
    return { list: rows_("restock").filter(r => P[String(r.productId)]).map(r => { const p = P[String(r.productId)];
      return { pid: p.id, group: p.group || p.name, label: p.groupLabel || String(p.name).replace(/^.*[｜|]\s*/, ""), img: (p.images || [])[0] || "", price: p.price, cost: Number(p.cost) || 0, stock: p.stock, preorder: !!p.preorder,
        name: String(r.name || ""), at: String(r.at || ""), notified: String(r.notifiedAt || ""), u: String(r.uid || ""), kind: String(r.kind || "") || (p.preorder ? "pre" : "") }; }) }; },
  // 12-29 使用者：後台預購可以搜尋客人、發改規格通知 → 傳「目前登記的款式＋可點選改款式的卡片」給這位客人（一則推播＋你的 LINE 收副本）
  // 12-29 使用者：後台預購要能幫客人增減款式 → on=true 加登記、false 取消（只動尚未通知的；同 id 規則 hash(uid:pid)）
  admin_restockEdit: r => {
    const uid = String(r.uid || ""), p = rows_("products").map(product_).find(x => x.id === String(r.pid || "")); if (!/^U[0-9a-f]{32}$/.test(uid) || !p) throw new Error("參數錯誤");
    const id = hash_(uid + ":" + p.id).replace(/[^A-Za-z0-9]/g, "").slice(0, 16), old = rowsBy_("restock", "id", [id])[0];
    if (r.on) { if (!old || String(old.notifiedAt || "")) { const nm = (rows_("restock").find(x => String(x.uid) === uid && x.name) || {}).name || (rows_("members").find(x => String(x.uid) === uid) || {}).name || "";
        upsert_("restock", "id", { id: id, productId: p.id, uid: uid, name: String(nm), at: ts_(new Date()), notifiedAt: "", kind: p.preorder ? "pre" : "" }); } }
    else if (old && !String(old.notifiedAt || "")) remove_("restock", "id", id);
    return { ok: true };
  },
  admin_restockPickPush: r => {
    const uid = String(r.uid || ""), P = rows_("products").map(product_), p = P.find(x => x.id === String(r.pid || "")); if (!/^U[0-9a-f]{32}$/.test(uid) || !p) throw new Error("參數錯誤");
    const sib = P.filter(x => p.group ? x.group === p.group : x.id === p.id), mine = rows_("restock").filter(x => String(x.uid) === uid && sib.some(s => s.id === String(x.productId)) && !String(x.notifiedAt || ""));
    const cur = mine.map(x => (sib.find(s => s.id === String(x.productId)) || {}).groupLabel || "").filter(Boolean).join("、") || "（尚未登記）", who = String((mine[0] || {}).name || "");
    const text = "你好～這裡是赤貧軍團🙂\n你目前登記的「" + String(p.group || p.name).slice(0, 30) + "」是：" + cur + "\n想改的話，直接點下面卡片上的新款式，系統會問你「改成這個」還是「兩個都要」，選一下就完成囉！";
    return lineSegPush_({ text: text, productId: sib[0].id, pick: true, segment: { type: "one", uid: uid }, me: r.me, _who: who });
  },
  admin_purchaseArrive: r => {
    const lines = (Array.isArray(r.lines) ? r.lines : []).map(l => ({ id: String(l.id || ""), qty: Math.floor(Number(l.qty)) })).filter(l => l.id && l.qty >= 1 && l.qty <= 9999).slice(0, 100);
    if (!lines.length) throw new Error("沒有要登記的到貨");
    const today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"), lock = LOCK_(); lock.waitLock(30000);
    try { const rows = rowsBy_("purchases", "id", lines.map(l => l.id)), out = [];
      lines.forEach(l => { const x = rows.find(y => String(y.id) === l.id); if (!x) throw new Error("找不到採購單品項");
        const arr = json_(x.arrivals, []), rem = (Number(x.qty) || 0) - arr.reduce((a, y) => a + (Number(y.qty) || 0), 0), take = Math.min(rem, l.qty); if (take <= 0) return;
        arr.push({ date: today, qty: take }); upsert_("purchases", "id", { id: l.id, arrivals: JSON.stringify(arr), updatedAt: new Date().toISOString() }); out.push({ id: l.id, item: x.item, qty: take, left: rem - take }); });
      dbFlush_("purchases"); return { lines: out };
    } finally { lock.releaseLock(); }
  },
  admin_invReceive: r => {
    const lines = (r.lines || []).map(l => ({ id: String(l.id || ""), qty: Math.floor(Number(l.qty)) })).filter(l => l.id);
    if (!lines.length) throw new Error("沒有要入庫的商品");
    if (lines.some(l => !(l.qty >= 1 && l.qty <= 9999))) throw new Error("數量請填 1～9999");
    const note = String(r.note || "").slice(0, 100), ref = "R" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyMMddHHmmss");
    const lock = LOCK_(); lock.waitLock(30000);
    const L = [], res = [];
    try {
      const qty = {}; lines.forEach(l => qty[l.id] = (qty[l.id] || 0) + l.qty);
      const rows = rowsBy_("products", "id", Object.keys(qty));
      Object.keys(qty).forEach(id => {
        const row = rows.find(x => String(x.id) === id); if (!row) throw new Error("找不到商品 " + id);
        if (isConsign_(row)) throw new Error("代售商品不入庫存：" + String(row.name).replace(/\s*[｜|]\s*/g, " "));
        const was = row.stock === "" ? -1 : Number(row.stock), nv = (was < 0 ? 0 : was) + qty[id];
        setCell_("products", row, "stock", String(nv));
        L.push({ productId: id, name: String(row.name), delta: qty[id], after: nv, type: "進貨", ref: ref, note: (was < 0 ? "首次入庫（原為不限量）" : "") + (note ? (was < 0 ? "・" : "") + note : ""), user: r.me.user });
        res.push({ id: id, name: String(row.name), qty: qty[id], before: was, after: nv });
      });
      if (r.applyPurchase) res.forEach(x => { x.purchased = purchaseArrive_(x.id, x.qty); });
      invLog_(L);
    } finally { lock.releaseLock(); }
    dropCatalog_();
    try { restockNotify_(); } catch (e) {}
    try { preRelease_(); } catch (e) {}
    return { ref: ref, lines: res };
  },
  admin_invMoves: r => {
    let L = rows_("invmoves");
    if (r.productId) L = L.filter(x => String(x.productId) === String(r.productId));
    return { moves: L.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, Math.min(500, Number(r.limit) || 200)) };
  },
  admin_stocktakes: () => ({ list: rows_("stocktakes").map(stocktake_).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50).map(x => Object.assign({}, x, { lines: undefined, n: x.lines.length })) }),
  admin_stocktakeGet: r => { const x = rowsBy_("stocktakes", "id", [String(r.id)])[0]; if (!x) throw new Error("找不到盤點單"); return { take: stocktake_(x) }; },
  admin_stocktakeSave: r => {
    const id = String(r.id || "") || "st" + Date.now().toString(36);
    if (!/^st[0-9a-z]{1,20}$/.test(id)) throw new Error("盤點單編號錯誤");
    const old = rowsBy_("stocktakes", "id", [id])[0];
    if (old && String(old.status) === "已完成") throw new Error("盤點單已完成，不能再修改");
    const lines = stLines_(r.lines);
    upsert_("stocktakes", "id", { id: id, at: old ? String(old.at) : ts_(new Date()), status: "盤點中", scope: String(r.scope || "").slice(0, 40), user: old ? String(old.user) : r.me.user,
      note: String(r.note || "").slice(0, 200), lines: JSON.stringify(lines) });
    return { id: id, n: lines.length };
  },
  // 完成盤點：有填實際數量的品項 → 庫存改成實際數量（不限量的也一起建立庫存），差異記異動；沒盤到的品項不動
  admin_stocktakeFinish: r => {
    const id = String(r.id || ""), lock = LOCK_(); lock.waitLock(30000);
    try {
      const x = rowsBy_("stocktakes", "id", [id])[0]; if (!x) throw new Error("找不到盤點單");
      if (String(x.status) === "已完成") throw new Error("盤點單已完成");
      const lines = r.lines ? stLines_(r.lines) : json_(x.lines, []);
      const rows = rowsBy_("products", "id", lines.map(l => l.id)), L = [], PD = pendingShip_();
      lines.forEach(l => {
        const row = rows.find(p => String(p.id) === l.id); if (!row || isConsign_(row)) { l.missing = true; return; }
        const sys = row.stock === "" ? -1 : Number(row.stock), pend = PD[l.id] || 0, want = Math.max(0, l.counted - pend); l.sys = sys; l.pend = pend; l.diff = sys < 0 ? null : want - sys; l.name = String(row.name);
        if (sys !== want) { setCell_("products", row, "stock", String(want));
          L.push({ productId: l.id, name: String(row.name), delta: sys < 0 ? "" : want - sys, after: want, type: "盤點", ref: id, note: (sys < 0 ? "盤點建立庫存（原為不限量）" : "") + (pend ? "實際 " + l.counted + "－待寄出 " + pend : ""), user: r.me.user }); }
      });
      invLog_(L);
      upsert_("stocktakes", "id", { id: id, status: "已完成", lines: JSON.stringify(lines), doneAt: ts_(new Date()), doneBy: r.me.user });
      dropCatalog_();
      return { id: id, changed: L.length, lines: lines };
    } finally { lock.releaseLock(); }
  },
  // ── 門市收銀（2026-12-06）：跟網路下單完全分開的流程（不走 placeOrder_／quote_，不發 LINE、不進賣貨便）──
  // 銷售存成訂單 channel=pos、已完成、已付款（報表、代售抽成、合夥帳自動算進去）；退貨＝負數的退貨單（refOrder 指回原單）
  admin_posSale: r => {
    const pay = r.payMethod === "Mobile" ? "Mobile" : r.payMethod === "Cash" ? "Cash" : "";
    if (!pay) throw new Error("請選擇付款方式");
    const want = {}; (r.lines || []).forEach(l => { const id = String(l && l.id || ""), q = Math.floor(Number(l && l.qty)); if (/^p[0-9a-z]{1,20}$/.test(id) && q > 0) want[id] = Math.min(999, (want[id] || 0) + q); });
    const ids = Object.keys(want); if (!ids.length) throw new Error("沒有商品");
    const price = {}; (r.lines || []).forEach(l => { if (l && l.price !== undefined && l.price !== "" && Number(l.price) >= 0) price[String(l.id)] = Math.round(Number(l.price)); });
    const lock = LOCK_(); try { lock.waitLock(30000); } catch (e) { throw new Error("系統忙碌，請再按一次結帳"); }
    let invL = [], res;
    try {
      const cid = String(r.clientId || "").slice(0, 60);
      if (cid) { const dup = rowsBy_("orders", "clientId", [cid])[0]; if (dup) return { orderNo: String(dup.orderNo), total: Number(dup.total), change: Math.max(0, (Number(dup.cashIn) || 0) - Number(dup.total)), dup: true }; }
      const rows = rowsBy_("products", "id", ids), lines = [], short = [];
      ids.forEach(id => {
        const row = rows.find(x => String(x.id) === id); if (!row) throw new Error("找不到商品 " + id);
        const p = product_(row), q = want[id];
        if (isConsign_(p)) throw new Error("代售商品不能在門市收銀：" + p.name.replace(/\s*[｜|]\s*/g, " "));
        if (p.stock >= 0 && q > p.stock) short.push(p.name.replace(/\s*[｜|]\s*/g, " ") + "（剩 " + p.stock + "）");
        const auto = unitPrice_(p, q), u = price[id] !== undefined ? price[id] : auto;
        lines.push(Object.assign({ id: p.id, name: p.name, qty: q, retail: Number(p.price) || 0, price: effPrice_(p), unit: u, total: u * q, supplier: p.supplier, commission: p.commission, cost: p.cost, splitMode: p.splitMode, costBy: p.costBy, _stock: p.stock, _row: row },
          u !== auto ? { manual: 1 } : {})); // manual＝收銀手動改價（報表活動折扣分開列）
      });
      if (short.length && !r.force) return { ok: false, needForce: true, error: "庫存不足：" + short.join("、") };
      const sub = lines.reduce((a, l) => a + l.total, 0), disc = Math.max(0, Math.min(sub, Math.round(Number(r.discount) || 0))), total = sub - disc;
      const cashIn = pay === "Cash" ? Math.round(Number(r.cashIn) || 0) : 0;
      if (pay === "Cash" && cashIn < total) throw new Error("收現金額不足");
      let orderNo = "";
      for (let i = 0; i < 8; i++) { orderNo = "PS" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyMMddHHmmss") + Math.floor(Math.random() * 90 + 10); if (!rowsBy_("orders", "orderNo", [orderNo]).length) break; if (i === 7) throw new Error("系統忙碌，請再按一次結帳"); }
      const now = ts_(new Date()).slice(0, 16);
      lines.forEach(l => { if (l._stock >= 0) { const nv = Math.max(0, l._stock - l.qty); setCell_("products", l._row, "stock", String(nv)); invL.push({ productId: l.id, name: l.name, delta: nv - l._stock, after: nv, type: "門市銷售", ref: orderNo, user: r.me.user }); } delete l._stock; delete l._row; });
      upsert_("orders", "orderNo", { orderNo: orderNo, createdAt: now, name: "門市客人", phone: "", line: "", shipMethod: "門市", address: "", note: String(r.note || "").slice(0, 200),
        items: JSON.stringify(lines), subtotal: sub, tierSaving: 0, code: "", codeDiscount: disc, shipping: 0, total: total, status: "已完成", payStatus: "paid", paidAt: now,
        clientId: cid, packages: "0", payMethod: pay, pointsUsed: "0", channel: "pos", staff: r.me.user, cashIn: String(cashIn) });
      res = { orderNo: orderNo, total: total, change: pay === "Cash" ? cashIn - total : 0 };
    } finally { lock.releaseLock(); }
    try { invLog_(invL); } catch (e) {}
    dropCatalog_(true);
    try { lowStockCheck_(); } catch (e) {}
    return res;
  },
  // 退貨：只限門市銷售單；每項可退數量＝原本數量－已退；退款金額＝單價×數量－依比例分攤的折扣；商品加回庫存
  admin_posReturn: r => {
    const no = String(r.orderNo || ""), pay = r.payMethod === "Mobile" ? "Mobile" : "Cash";
    const lock = LOCK_(); try { lock.waitLock(30000); } catch (e) { throw new Error("系統忙碌，請再試一次"); }
    let invL = [], res;
    try {
      const o = rowsBy_("orders", "orderNo", [no])[0];
      if (!o || String(o.channel) !== "pos" || String(o.refOrder)) throw new Error("只能對門市銷售單退貨");
      const items = json_(o.items, []), sub = items.reduce((a, i) => a + (Number(i.total) || 0), 0) || 1, disc = Number(o.codeDiscount) || 0;
      const done = {}; rows_("orders").filter(x => String(x.refOrder) === no).forEach(x => json_(x.items, []).forEach(i => done[i.id] = (done[i.id] || 0) - Number(i.qty)));
      const want = {}; (r.lines || []).forEach(l => { const q = Math.floor(Number(l && l.qty)); if (q > 0) want[String(l.id)] = (want[String(l.id)] || 0) + q; });
      const back = [];
      Object.keys(want).forEach(id => {
        const it = items.find(i => String(i.id) === id); if (!it) throw new Error("原單沒有這個商品");
        const left = Number(it.qty) - (done[id] || 0); if (want[id] > left) throw new Error(it.name + " 最多可退 " + left + " 件");
        const amt = Number(it.unit) * want[id], share = Math.round(disc * amt / sub);
        back.push(Object.assign({}, it, { qty: -want[id], total: -amt, _share: share }));
      });
      if (!back.length) throw new Error("請選擇要退的商品");
      const share = back.reduce((a, l) => a + l._share, 0), refund = back.reduce((a, l) => a - l.total, 0) - share;
      back.forEach(l => delete l._share);
      let rno = "";
      for (let i = 0; i < 8; i++) { rno = "PR" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyMMddHHmmss") + Math.floor(Math.random() * 90 + 10); if (!rowsBy_("orders", "orderNo", [rno]).length) break; }
      const now = ts_(new Date()).slice(0, 16);
      const rows = rowsBy_("products", "id", back.map(l => String(l.id)));
      back.forEach(l => { const row = rows.find(x => String(x.id) === String(l.id)); if (row && row.stock !== "" && Number(row.stock) >= 0) { const nv = Number(row.stock) - l.qty; setCell_("products", row, "stock", String(nv));
        invL.push({ productId: String(l.id), name: l.name, delta: -l.qty, after: nv, type: "門市退貨", ref: rno, note: "原單 " + no, user: r.me.user }); } });
      upsert_("orders", "orderNo", { orderNo: rno, createdAt: now, name: "門市退貨", phone: "", line: "", shipMethod: "門市", address: "", note: String(r.note || "").slice(0, 200),
        items: JSON.stringify(back), subtotal: -back.reduce((a, l) => a - l.total, 0), tierSaving: 0, code: "", codeDiscount: -share, shipping: 0, total: -refund, status: "已完成", payStatus: "paid", paidAt: now,
        clientId: "", packages: "0", payMethod: pay, pointsUsed: "0", channel: "pos", staff: r.me.user, cashIn: "0", refOrder: no });
      res = { orderNo: rno, refund: refund };
    } finally { lock.releaseLock(); }
    try { invLog_(invL); } catch (e) {}
    dropCatalog_(true);
    return res;
  },
  admin_posSales: r => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) ? String(r.date) : ts_(new Date()).slice(0, 10);
    return { date: d, sales: rows_("orders").filter(o => String(o.channel) === "pos" && String(o.createdAt).slice(0, 10) === d).map(o => ({ orderNo: String(o.orderNo), createdAt: String(o.createdAt),
      total: Number(o.total) || 0, payMethod: String(o.payMethod), cashIn: Number(o.cashIn) || 0, staff: String(o.staff || ""), note: String(o.note || ""), refOrder: String(o.refOrder || ""),
      codeDiscount: Number(o.codeDiscount) || 0, items: json_(o.items, []) })).reverse() };
  },
  admin_posDay: r => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) ? String(r.date) : ts_(new Date()).slice(0, 10);
    return { date: d, sum: posSum_(d), close: (rowsBy_("posdays", "date", [d])[0] || null), recent: rows_("posdays").sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 14) };
  },
  admin_posClose: r => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) ? String(r.date) : ts_(new Date()).slice(0, 10);
    const fl = Math.max(0, Math.round(Number(r.float) || 0)), counted = Math.round(Number(r.counted));
    if (!(counted >= 0)) throw new Error("請填實點現金");
    const s = posSum_(d), expected = fl + s.cashNet;
    upsert_("posdays", "date", { date: d, float: fl, cashNet: s.cashNet, mobileNet: s.mobileNet, count: s.count, expected: expected, counted: counted, diff: counted - expected,
      note: String(r.note || "").slice(0, 200), user: r.me.user, at: ts_(new Date()) });
    return { date: d, expected: expected, diff: counted - expected };
  },
  admin_stocktakeDelete: r => {
    const x = rowsBy_("stocktakes", "id", [String(r.id)])[0]; if (!x) return {};
    if (String(x.status) === "已完成") throw new Error("已完成的盤點單不能刪除");
    remove_("stocktakes", "id", String(r.id)); return {};
  },
  admin_saveVideo: r => {
    const v = r.video || {};
    if (!v.src) throw new Error("請上傳影片");
    // 安全審查 2026-12-03：所有素材自架 → 影片與封面只收網站上的檔案（不再接受 YouTube／IG／雲端硬碟外部嵌入）
    if (!/^media\/[\w\/.-]+\.(mp4|mov|m4v|webm)$/i.test(String(v.src)) || /\.\./.test(String(v.src))) throw new Error("請上傳影片檔（不接受外部網址）");
    if (v.poster && !MEDIA_IMG_RE_.test(String(v.poster))) throw new Error("封面請用上傳");
    const id = v.id || "v" + Date.now().toString(36);
    upsert_("videos", "id", { id: id, title: v.title || "", src: v.src, poster: v.poster || "", productId: v.productId || "",
      active: v.active ? "TRUE" : "FALSE", sort: String(Number(v.sort) || 0), updatedAt: new Date().toISOString(), kind: v.kind === "product" ? "product" : "boss" });
    return { id: id };
  },
  admin_deleteVideo: r => { remove_("videos", "id", r.id); },
  admin_saveCode: r => {
    const c = r.codeObj || {};
    const code = String(c.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{2,20}$/.test(code)) throw new Error("折扣碼限英數字 2–20 碼");
    if (c.type === "percent" && !(c.value > 0 && c.value < 100)) throw new Error("折扣 % 需介於 1–99");
    if (c.type === "amount" && !(c.value > 0)) throw new Error("折抵金額需大於 0");
    upsert_("codes", "code", { code: code, type: c.type === "amount" ? "amount" : "percent", value: String(Number(c.value)),
      minSpend: String(Number(c.minSpend) || 0), startAt: c.startAt || "", endAt: c.endAt || "",
      limit: String(Number(c.limit) || 0), active: c.active ? "TRUE" : "FALSE", note: c.note || "", member: c.member ? "TRUE" : "FALSE" });
    if (c.renamedFrom && String(c.renamedFrom).toUpperCase() !== code) remove_("codes", "code", c.renamedFrom);
    return { code: code };
  },
  admin_deleteCode: r => { remove_("codes", "code", r.code); },
  admin_orderStatus: r => {
    if (!has_(r.me, r.field === "payStatus" ? "pay" : "ship")) throw new Error("此帳號沒有權限");
    const nos = r.orderNos || [r.orderNo];
    const col = r.field === "payStatus" ? "payStatus" : "status";
    if (col === "status" ? ["新訂單", "已確認", "已出貨", "已完成", "已取消"].indexOf(String(r.value)) < 0 : ["unpaid", "paid", "awaiting", "failed"].indexOf(String(r.value)) < 0) throw new Error("狀態值錯誤");
    // 12-20 使用者：等待自動取號的 7-11 取貨付款新訂單不可改「已確認」（改了取號程式會跳過）
    if (col === "status" && String(r.value) === "已確認" && rows_("orders").some(o => nos.indexOf(String(o.orderNo)) >= 0 && String(o.shipMethod) === SHIP_CVS && String(o.payMethod) === "COD" && String(o.status) === "新訂單" && !json_(o.shipments, []).length && String(o.preHold) !== "1"))
      throw new Error("這張訂單正在等待自動取號，系統會自動建立寄件單，請勿改為已確認");
    rows_("orders").forEach(o => {
      if (nos.indexOf(String(o.orderNo)) < 0) return;
      setCell_("orders", o, col, String(r.value));
      // 12-24 使用者：匯款單入帳時記下是匯到哪個帳戶（玉山／中信）
      // 12-31 預購依付款完成順序出貨 → 標記入帳時記下入帳時間 paidAt（已有就不改）
      if (r.field === "payStatus" && String(r.value) === "paid" && !String(o.paidAt || "")) setCell_("orders", o, "paidAt", Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm"));
      if (r.field === "payStatus" && String(r.value) === "paid" && r.acct) setCell_("orders", o, "payAcct", String(r.acct).normalize("NFKC").replace(/[<>"'`]/g, "").slice(0, 20));
      // 改成已取消＝退回庫存與折扣碼次數；從已取消改回來＝重新扣
      if (r.field !== "payStatus" && String(r.value) === "已取消" && String(o.status) !== "已取消") { releaseOrder_(o); if (o.code && o.lineUid && isWelcome_(String(o.code))) try { extendWelcome_(String(o.lineUid)); } catch (e) {} } // 入會禮退回：取消的單不算用過，效期至少再留 7 天
      if (r.field !== "payStatus" && String(r.value) !== "已取消" && String(o.status) === "已取消") reclaimOrder_(o);
      if (r.field !== "payStatus" && String(r.value) === "已完成" && String(o.status) !== "已完成") reviewInvite_(o);
      // 2027-01-02 使用者：以後不能再這樣（郵局件直接改「已出貨」→ 寄件單停在待寄件、客人沒收到郵件號碼）→ 改已出貨／已完成時，郵局寄件單一併標已寄件並比照「郵局已寄出」通知客人
      if (r.field !== "payStatus" && /^(已出貨|已完成)$/.test(String(r.value)) && json_(o.shipments, []).some(x => x.sub === "POST" && !x.sentAt)) try { ACTIONS_POSTSENT_(Object.assign({}, o, { status: String(r.value) })); } catch (e) {}
      // 轉帳單確認入帳：通知客人（只在由未付款改成已付款時送一次）
      if (r.field === "payStatus" && String(r.value) === "paid" && String(o.payStatus) !== "paid" && String(o.payMethod) === "Transfer" && o.lineUid)
        try { lineApi_("message/push", { to: String(o.lineUid), messages: [{ type: "text", text: "【赤貧軍團】已確認收款\n訂單編號：" + o.orderNo + "\n金額：NT$" + Number(o.total).toLocaleString() + (String(o.preHold) === "1" ? "\n感謝您的付款，預購商品將於到貨後依付款完成順序以郵局寄出，寄出後會再通知您郵件號碼。" : "\n感謝您的付款，我們將儘速以郵局寄出，寄出後會再通知您郵件號碼。") }] }); } catch (e) {}
    });
  },
  // 手動寄件（賣貨便／黑貓，2026-11-19）：填入寄件代碼或託運單號 → 存進 shipments、訂單改已出貨、LINE 通知客人
  admin_referrals: () => { // 推薦統計：每位推薦人的推薦數、已完成、已發點數
    const all = rows_("orders"), mem = {}; rows_("members").forEach(m => mem[String(m.uid)] = String(m.name));
    const by = {};
    all.filter(o => o.refBy && String(o.status) !== "已取消").forEach(o => { const k = String(o.refBy), x = by[k] = by[k] || { name: mem[k] || "（會員）", code: refCode_(k), n: 0, done: 0, pts: 0, newPts: 0 };
      x.n++; if (o.refAt) { x.done++; x.pts += Number(o.refPts) || 0; x.newPts += Number(o.refNewPts) || 0; } });
    return { list: Object.values(by).sort((a, b) => b.n - a.n) };
  },
  admin_preConfirm: r => { const x = preConfirm_(String(r.orderNo || ""), !!r.ok, (r.me || {}).user); if (!x.ok) throw new Error(x.error); return x; },
  admin_preRelease: r => { // 預購單手動「到貨・開始出貨」：強制配貨（庫存最少扣到 0）、清 preHold，之後照一般單取號出貨
    const o = rowsBy_("orders", "orderNo", [String(r.orderNo || "")])[0]; if (!o) throw new Error("查無訂單");
    if (String(o.preHold) !== "1") throw new Error("此訂單沒有待到貨的預購商品");
    if (!preRelease_(String(o.orderNo), true)) throw new Error("處理中，請稍後再試");
    return { ok: true };
  },
  // 退件已取回（12-17 使用者：未取貨／物流異常退回的包裹，老闆到門市取回後後台要連動）：寄件資料記 retAt，物流紀錄加一筆
  admin_returnCollected: r => {
    const o = rows_("orders").find(x => String(x.orderNo) === String(r.orderNo)); if (!o) throw new Error("查無訂單");
    const list = json_(o.shipments, []), sh = list.find(x => x.noPick || /物流異常|未取|退回/.test(String(x.st || "")));
    if (!sh) throw new Error("此訂單沒有退回的包裹");
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) ? String(r.date) : Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd");
    sh.retAt = d; setOrderField_(String(o.orderNo), { shipments: JSON.stringify(list) });
    appendRows_("audit", [[d + " " + Utilities.formatDate(new Date(), "Asia/Taipei", "HH:mm:ss"), String((r.me || {}).user || "管理者").slice(0, 40), "system", "物流狀態", o.orderNo + "・退件已取回", String(o.orderNo)]]);
    return { shipments: list };
  },
  // 12-29 使用者：郵局的單寄出了還掛在訂單 → 郵局沒有自動貨態，按「郵局已寄出」：郵件號碼標已寄件、訂單改已出貨、LINE 把郵件號碼傳給客人（只傳一次）
  admin_postSent: r => {
    const o = rows_("orders").find(x => String(x.orderNo) === String(r.orderNo)); if (!o) throw new Error("查無訂單");
    return ACTIONS_POSTSENT_(o);
  },
  admin_setTracking: r => {
    const o = rows_("orders").find(x => String(x.orderNo) === String(r.orderNo)); if (!o) throw new Error("查無訂單");
    if (json_(o.shipments, []).some(x => x.auto)) throw new Error("此訂單由賣貨便自動取號，寄件代碼與貨態由系統更新，不需手動填寫"); // 覆寫會讓 Mac 端停止追蹤貨態
    const nos = String(r.tracking || "").normalize("NFKC").split(/[\s,、，]+/).map(x => x.replace(/[^0-9A-Za-z-]/g, "").slice(0, 30)).filter(x => x.length >= 6).slice(0, 10);
    const cvs = String(o.shipMethod) === SHIP_CVS, sub = cvs ? "MYSHIP" : "TCAT_MANUAL", at = ts_(new Date());
    const list = nos.map(no => ({ id: "", no: no, sub: sub, at: at, st: "已寄出", manual: true, cost: logiFee_(cvs) }));
    const first = !json_(o.shipments, []).length && list.length;
    setOrderField_(String(o.orderNo), Object.assign({ shipments: JSON.stringify(list) }, list.length && ["新訂單", "已確認"].indexOf(String(o.status)) >= 0 ? { status: "已出貨" } : {}));
    if (first && o.lineUid && (getSettings_().shipNoticeOn === "TRUE" || !cvs)) try { lineApi_("message/push", { to: String(o.lineUid), messages: [{ type: "text", text: "【赤貧軍團】出貨通知\n訂單編號：" + o.orderNo + "\n" +
      (cvs ? "7-11 賣貨便寄件代碼：" : "郵件號碼：") + nos.join("、") + "\n" + (cvs ? "商品寄達門市後將再通知您，取件時請付款並出示證件。" : "可至中華郵政郵件查詢網站以號碼查詢配送進度：https://postserv.post.gov.tw/pstmail/main_mail.html") }] }); } catch (e) {}
    return { shipments: list, status: list.length && ["新訂單", "已確認"].indexOf(String(o.status)) >= 0 ? "已出貨" : String(o.status) };
  },
  admin_expenses: () => ({ expenses: rows_("expenses").map(x => ({ id: String(x.id), date: String(x.date), item: String(x.item), amount: Number(x.amount) || 0, note: String(x.note || ""), scope: String(x.scope || "all"), payer: String(x.payer || ""), cat: String(x.cat || "") })) }),
  admin_saveExpense: r => {
    const x = r.expense || {}, amt = Math.round(Number(x.amount) || 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.date || ""))) throw new Error("請選擇日期");
    if (!String(x.item || "").trim()) throw new Error("請填寫項目");
    if (!(amt > 0)) throw new Error("金額需大於 0");
    const id = x.id || "e" + Date.now().toString(36);
    upsert_("expenses", "id", { id: id, date: x.date, item: String(x.item).trim().slice(0, 40), amount: String(amt), note: String(x.note || "").slice(0, 100), scope: String(x.scope || "all").slice(0, 40),
      payer: String(x.payer || "").normalize("NFKC").trim().slice(0, 20), cat: x.cat === "hr" ? "hr" : "" }); // 12-23 使用者：營運費用要記是誰付的；12-30 類別 hr＝人事費用
    return { id: id };
  },
  admin_deleteExpense: r => { // 刪掉固定費用自動產生的那筆＝該月略過（不然排程會再補回來）
    const m = /^fx_(f[0-9a-z]+)_(\d{4})(\d{2})$/.exec(String(r.id || ""));
    if (m) { const L = fixedExps_(), f = L.find(x => x.id === m[1]); if (f) { const ym = m[2] + "-" + m[3]; if (f.skip.indexOf(ym) < 0) f.skip.push(ym); fixedExpsSave_(L); } }
    remove_("expenses", "id", r.id);
  },
  // 12-25 使用者：固定支出比照門市排班表「營運費用」——固定費用從起始月份起每月自動列入（到了設定的日子由排程產生一筆支出）、可本月略過／停止
  admin_fixedExps: () => ({ fixed: fixedExps_(), month: tpeYm_() }),
  admin_usage: () => ({ months: usageMonths_(), today: ufToday_(), limit: UF_LIMIT }), // 12-28 報表「系統用量與費用」
  admin_saveFixedExp: r => {
    const x = r.fixed || {}, amt = Math.round(Number(x.amount) || 0), L = fixedExps_();
    if (!String(x.item || "").trim()) throw new Error("請填寫項目");
    if (!(amt > 0)) throw new Error("金額需大於 0");
    if (!/^\d{4}-\d{2}$/.test(String(x.from || ""))) throw new Error("請選擇起始月份");
    const day = Math.max(1, Math.min(28, Math.round(Number(x.day) || 1))), old = L.find(f => f.id === x.id);
    const f = { id: old ? old.id : "f" + Date.now().toString(36), item: String(x.item).trim().slice(0, 40), amount: amt, payer: String(x.payer || "").normalize("NFKC").trim().slice(0, 20),
      day: day, from: String(x.from), to: old ? old.to : "", skip: old ? old.skip : [], note: String(x.note || "").slice(0, 100), cat: x.cat === "hr" ? "hr" : "" };
    if (old) L[L.indexOf(old)] = f; else L.push(f);
    fixedExpsSave_(L.slice(0, 50)); return { id: f.id, made: fixedExpRun_() };
  },
  admin_fixedExpAct: r => {
    const L = fixedExps_(), f = L.find(x => x.id === String(r.id || "")); if (!f) throw new Error("查無此固定費用");
    const ym = tpeYm_(), gid = "fx_" + f.id + "_" + ym.replace("-", ""), made = rowsBy_("expenses", "id", [gid]).length > 0;
    if (r.act === "skip") { if (f.skip.indexOf(ym) < 0) f.skip.push(ym); if (made) remove_("expenses", "id", gid); }
    else if (r.act === "unskip") { f.skip = f.skip.filter(m => m !== ym); }
    else if (r.act === "stop") { f.to = made ? ym : prevYm_(ym); } // 本月已列入就算到本月，否則到上個月
    else if (r.act === "resume") { f.to = ""; }
    else if (r.act === "delete") { L.splice(L.indexOf(f), 1); } // 已產生的支出保留（報表照舊）
    else throw new Error("不支援的動作");
    fixedExpsSave_(L); if (r.act === "unskip" || r.act === "resume") fixedExpRun_(); return { ok: true };
  },
  admin_withdrawals: () => ({ withdrawals: rows_("withdrawals").map(x => ({ id: String(x.id), date: String(x.date), book: ["partner", "invest"].indexOf(String(x.book)) >= 0 ? String(x.book) : "consign", who: String(x.who || ""), amount: Number(x.amount) || 0, method: String(x.method || ""), note: String(x.note || ""), user: String(x.user || ""), at: String(x.at || "") })) }),
  admin_saveWithdrawal: r => {
    const x = r.withdrawal || {}, amt = Math.round(Number(x.amount) || 0), who = String(x.who || "").normalize("NFKC").trim().slice(0, 40);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.date || ""))) throw new Error("請選擇日期");
    // 12-28 使用者：資金概況新增「增資」→ 同一張表 book=invest（合夥人再投入的錢，加進資金餘額）
    if (["consign", "partner", "invest", "prepay"].indexOf(String(x.book)) < 0) throw new Error("請選擇帳別"); // 2027-01-01 prepay＝以預購預收款支付貨款（method＝銀行）
    if (!who) throw new Error(x.book === "consign" ? "請選擇貨主" : x.book === "invest" ? "請填寫出資人" : "請填寫提領人");
    if (!(amt > 0) || amt > 10000000) throw new Error("金額需大於 0");
    const id = /^w[0-9a-z]{4,20}$/.test(String(x.id || "")) ? String(x.id) : "w" + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
    upsert_("withdrawals", "id", { id: id, date: x.date, book: x.book, who: who, amount: String(amt), method: ["現金", "匯款", "玉山", "中國信託"].indexOf(String(x.method)) >= 0 ? String(x.method) : (x.book === "prepay" ? "玉山" : "現金"),
      note: String(x.note || "").slice(0, 100), user: String((r.me || {}).user || "").slice(0, 40), at: new Date().toISOString() });
    return { id: id };
  },
  admin_deleteWithdrawal: r => { remove_("withdrawals", "id", String(r.id || "")); },
  // 帳別 book（12-11 使用者：合夥帳與代售帳的貨款要分開）：partner＝合夥資金進貨、consign＝代售（貨主的貨）。舊資料空白 → 依對應商品判斷，沒對應商品算合夥
  admin_purchases: () => { const pm = {}; rows_("products").forEach(p => pm[String(p.id)] = isConsign_(product_(p)));
    return { purchases: rows_("purchases").map(x => ({ book: /^(partner|consign)$/.test(String(x.book)) ? String(x.book) : (pm[String(x.productId)] ? "consign" : "partner"), id: String(x.id), date: String(x.date), vendor: String(x.vendor || ""), item: String(x.item), productId: String(x.productId || ""),
    qty: Number(x.qty) || 0, unitCost: Number(x.unitCost) || 0, arrivals: json_(x.arrivals, []), note: String(x.note || ""), poNo: String(x.poNo || ""), pay: String(x.pay) === "cod" ? "cod" : "paid" })).sort((a, b) => b.date.localeCompare(a.date)) }; },
  admin_savePurchase: r => {
    const x = r.purchase || {}, qty = Math.round(Number(x.qty) || 0), unit = Math.round((Number(x.unitCost) || 0) * 100) / 100;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(x.date || ""))) throw new Error("請選擇採購日期");
    if (!String(x.item || "").trim()) throw new Error("請填寫品項");
    if (!(qty > 0)) throw new Error("採購數量需大於 0");
    if (!(unit >= 0)) throw new Error("進貨單價不正確");
    const arr = (Array.isArray(x.arrivals) ? x.arrivals : []).map(a => ({ date: String(a.date || "").slice(0, 10), qty: Math.round(Number(a.qty) || 0) }))
      .filter(a => /^\d{4}-\d{2}-\d{2}$/.test(a.date) && a.qty > 0).slice(0, 50);
    if (arr.reduce((t, a) => t + a.qty, 0) > qty) throw new Error("到貨數量超過採購數量");
    const id = x.id || "b" + Date.now().toString(36);
    // 12-28 使用者：報表採購明細照採購單號分卡片，手動登錄的沒有單號就看不到 → 新的（或舊的沒單號）自動給「PO＋日期＋6 碼」
    const old = x.id ? rowsBy_("purchases", "id", [String(x.id)])[0] : null, po = String((old && old.poNo) || x.poNo || "").trim().slice(0, 30) ||
      "PO" + String(x.date).slice(2).replace(/-/g, "") + Utilities.getUuid().replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase();
    upsert_("purchases", "id", { id: id, poNo: po, date: x.date, vendor: String(x.vendor || "").trim().slice(0, 40), item: String(x.item).trim().slice(0, 60), productId: String(x.productId || "").slice(0, 20),
      qty: String(qty), unitCost: String(unit), arrivals: JSON.stringify(arr), note: String(x.note || "").slice(0, 100), updatedAt: ts_(new Date()), book: x.book === "consign" ? "consign" : "partner", pay: x.pay === "cod" ? "cod" : "paid" });
    return { id: id };
  },
  admin_deletePurchase: r => { remove_("purchases", "id", r.id); },
  // 貼上供應商採購單匯入（12-02 使用者）：前端解析成多筆，一次寫入；同一張單號已匯入過就擋下
  // 12-19 使用者：付款方式要記清楚（第一張採購單已付清；之後的可貨到付款）→ 整張採購單一起改
  admin_purchasePay: r => {
    const po = String(r.poNo || "").trim(), pay = r.pay === "cod" ? "cod" : "paid"; if (!po) throw new Error("缺少採購單號");
    const L = rows_("purchases").filter(x => String(x.poNo) === po); if (!L.length) throw new Error("找不到採購單 " + po);
    L.forEach(x => upsert_("purchases", "id", { id: String(x.id), pay: pay, updatedAt: ts_(new Date()) })); return { n: L.length };
  },
  admin_importPurchases: r => {
    const po = String(r.poNo || "").trim().slice(0, 40), list = Array.isArray(r.items) ? r.items.slice(0, 200) : [];
    if (!list.length) throw new Error("沒有可匯入的品項");
    const exist = rows_("purchases"); // 同時補上新欄位表頭
    if (po && exist.some(x => String(x.poNo) === po)) throw new Error("採購單 " + po + " 已匯入過");
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || "")) ? String(r.date) : Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd");
    const cols = SHEETS.purchases, now = ts_(new Date()), base = Date.now();
    const vals = list.map((x, i) => {
      const qty = Math.round(Number(x.qty) || 0), unit = Math.round((Number(x.unitCost) || 0) * 100) / 100, item = String(x.item || "").trim().slice(0, 80);
      if (!item || !(qty > 0) || !(unit >= 0)) throw new Error("第 " + (i + 1) + " 項資料不完整");
      const pid = /^p[0-9a-z]{1,20}$/.test(String(x.productId || "")) ? String(x.productId) : ""; // 12-09：補貨建議產生的叫貨單直接連到商品（點貨入庫會自動登記到貨）
      const o = { id: "b" + (base + i).toString(36), date: date, vendor: String(r.vendor || "").trim().slice(0, 40), item: item, productId: pid, qty: String(qty), unitCost: String(unit),
        arrivals: "[]", note: po ? "採購單 " + po : "", updatedAt: now, poNo: po, book: (x.book || r.book) === "consign" ? "consign" : "partner", pay: r.pay === "cod" ? "cod" : "paid" };
      return cols.map(c => String(o[c] === undefined ? "" : o[c]));
    });
    appendRows_("purchases", vals); // 試算表模式會加公式注入防護
    return { n: vals.length };
  },
  // 一次性設定 GitHub 權杖（只存在指令碼屬性，不進版控）；需要 repo contents 寫入權限
  admin_setGithubToken: r => { PROPS_().setProperty("GH_TOKEN", String(r.ghToken || "")); },
  admin_deleteOrder: r => { remove_("orders", "orderNo", r.orderNo); },
  // 只刪媒體資料夾裡的檔案（避免拿 token 刪到雲端硬碟其他東西）
  admin_trashFile: r => {
    const folder = PROPS_().getProperty("MEDIA_FOLDER");
    const f = DriveApp.getFileById(r.fileId);
    const parents = f.getParents();
    while (parents.hasNext()) if (parents.next().getId() === folder) { f.setTrashed(true); return; }
    throw new Error("非賣場媒體檔案");
  },
  // 綠界金鑰：只寫不讀（後台只顯示「已設定」與商店代號）
  admin_saveEcpay: r => {
    const p = PROPS_(), e = r.ecpay || {};
    if (e.mid !== undefined && e.mid !== "") p.setProperty("ECPAY_MID", String(e.mid).trim());
    if (e.key) p.setProperty("ECPAY_KEY", String(e.key).trim());
    if (e.iv) p.setProperty("ECPAY_IV", String(e.iv).trim());
    if (e.stage !== undefined) p.setProperty("ECPAY_STAGE", e.stage ? "TRUE" : "FALSE");
    if (e.enabled !== undefined) p.setProperty("ECPAY_ON", e.enabled ? "TRUE" : "FALSE");
    return { ecpay: ecpayCfg_().public };
  },
  admin_ecpayStatus: () => ({ ecpay: ecpayCfg_().public }),
  // 電子發票（12-03，預設關閉）：金鑰只寫不讀；測試模式用綠界公開測試帳號
  admin_invoiceStatus: () => ({ invoice: invCfg_().public }),
  admin_saveInvoiceKeys: r => { const p = PROPS_(), e = r.invoice || {};
    if (e.mid) p.setProperty("ECINV_MID", String(e.mid).trim()); if (e.key) p.setProperty("ECINV_KEY", String(e.key).trim()); if (e.iv) p.setProperty("ECINV_IV", String(e.iv).trim());
    if (e.stage !== undefined) p.setProperty("ECINV_STAGE", e.stage ? "TRUE" : "FALSE");
    return { invoice: invCfg_().public }; },
  admin_invIssue: r => invIssue_(String(r.orderNo || "")),
  admin_invVoid: r => invVoid_(String(r.orderNo || ""), r.reason),
  // ── LINE 官方帳號通知 ──
  admin_lineStatus: () => lineStatus_(),
  admin_setLoginSecret: r => { PROPS_().setProperty("LINE_LOGIN_SECRET", String(r.secret || "").trim()); },
  admin_lineSave: r => { if (r.lineToken) PROPS_().setProperty("LINE_TOKEN", String(r.lineToken).trim()); return lineStatus_(); },
  admin_lineBind: () => {  // 產生 6 碼綁定碼（10 分鐘有效），在 LINE 傳給官方帳號就完成綁定
    const code = String(Math.floor(100000 + Math.random() * 900000));
    CACHE_().put("lineBind", code, 600);
    return { code: code };
  },
  admin_lineUnbind: r => { const p = PROPS_(), l = json_(p.getProperty("LINE_USERS"), []).filter(x => x.id !== r.id); p.setProperty("LINE_USERS", JSON.stringify(l)); return lineStatus_(); },
  admin_lineTest: () => { const n = linePush_("【赤貧軍團】LINE 通知測試成功"); if (!n) throw new Error("沒有已綁定的 LINE 或權杖無效"); return { sent: n }; },
  admin_saveSettings: r => {
    const s = r.settings || {};
    const integ = ["logiOn", "logiStage", "logiAuto", "senderName", "senderPhone", "senderZip", "senderAddr", "logiSize", "logiFeeCvs", "logiFeeHome", "homeBox"];
    const keys = Object.keys(s);
    if (s.bundles !== undefined) s.bundles = cleanBundles_(s.bundles);
    if (s.fbPixelId !== undefined) { s.fbPixelId = String(s.fbPixelId).replace(/\s/g, ""); if (s.fbPixelId && !/^\d{10,20}$/.test(s.fbPixelId)) throw new Error("像素 ID 應為 10–20 位數字"); }
    // 12-31 使用者：1/14 小綠郵局要 $100 → 個別商品郵局運費 postFeeBy＝{商品編號: 金額}，只收 p 開頭編號與 0–2000 的整數
    if (s.noticeUntil !== undefined) { s.noticeUntil = /^\d{4}-\d{2}-\d{2}$/.test(String(s.noticeUntil)) ? String(s.noticeUntil) : ""; } // 12-31 公告顯示到哪一天（空白＝一直顯示）
    if (s.preCap !== undefined) { const m = typeof s.preCap === "string" ? json_(s.preCap, {}) : (s.preCap || {}), o = {};
      Object.keys(m).forEach(k => { const n = Math.round(Number(m[k])); if (/^p[0-9a-z]{1,20}$/.test(k) && n > 0 && n <= 9999) o[k] = n; }); s.preCap = JSON.stringify(o); }
    if (s.postFeeBy !== undefined) { const m = typeof s.postFeeBy === "string" ? json_(s.postFeeBy, {}) : (s.postFeeBy || {}), o = {};
      Object.keys(m).forEach(k => { const n = Math.round(Number(m[k])); if (/^p[0-9a-z]{1,20}$/.test(k) && n > 0 && n <= 2000) o[k] = n; }); s.postFeeBy = JSON.stringify(o); }
    if (s.giftText !== undefined) s.giftText = String(s.giftText).trim().slice(0, 40);
    if (s.giftPid !== undefined) s.giftPid = /^p[0-9a-z]+$/.test(String(s.giftPid)) ? String(s.giftPid) : "";
    // 安全審查 2026-12-03：連結只收 https；公告圖只收網站上的檔案；費率等數字欄存成數字（避免後台屬性注入）
    if (s.lineUrl !== undefined) { s.lineUrl = String(s.lineUrl).trim(); if (s.lineUrl && !/^https:\/\/[^\s"'<>]+$/.test(s.lineUrl)) throw new Error("LINE 聯絡網址需以 https:// 開頭"); }
    if (s.noticeImg !== undefined) { s.noticeImg = String(s.noticeImg).trim(); if (s.noticeImg && !MEDIA_IMG_RE_.test(s.noticeImg)) throw new Error("公告圖片請用上傳（不接受外部網址）"); }
    ["feeCardPct", "feeCardMin", "feeCardOrder", "feeAtmPct", "feeAtmMin", "shipFee", "shipFeeCvs", "shipFeeCvsBig", "freeShipOver", "capital", "pointRate", "pointMaxPct", "welcomeDays", "welcomeRemind", "transferDays", "lowStock", "giftMin", "refPts", "refNewPts", "refCap"]
      .forEach(k => { if (s[k] !== undefined && s[k] !== "") { const n = Number(s[k]); if (!isFinite(n) || n < 0) throw new Error("數字欄位格式錯誤"); s[k] = String(n); } });
    if (s.feeSplit !== undefined && ["ratio", "us", "owner"].indexOf(String(s.feeSplit)) < 0) s.feeSplit = "ratio";
    if (keys.some(k => integ.indexOf(k) < 0) && !has_(r.me, "settings")) throw new Error("此帳號沒有權限");
    ["homeOn", "homeCod", "adminLineOff", "arriveNoticeOn", "welcomeMsgOn", "refNoticeOn", "labelAuto", "labelSize", "stickerFields", "lineAdminViaApp", "cartRemindOn", "reviewOn", "reviewShow", "restockOn", "joinRemindOn", "orderNoticeOn", "shipNoticeOn", "noPickLimit", "payoutThru", "birthdayCode", "shipFee", "shipFeeCvs", "freeShipOver", "lineUrl", "notice", "noticeTitle", "noticeImg", "ordersOpen", "requireLine", "shipBarOn", "shipBar", "feeCardPct", "feeCardMin", "feeCardOrder", "feeAtmPct", "feeAtmMin", "feeSplit", "welcomeCode", "welcomeDays", "welcomeRemind", "hotWords", "capital", "pointsOn", "pointRate", "pointMaxPct", "bankInfo", "transferDays", "homeCod", "logiOn", "logiStage", "logiAuto", "senderName", "senderPhone", "senderZip", "senderAddr", "logiSize", "logiFeeCvs", "logiFeeHome", "homeBox", "lowStock",
      "bundles", "giftOn", "giftMin", "giftText", "giftPid", "giftStart", "giftEnd", "fbPixelId", "refOn", "refPts", "refNewPts", "refCap", "invoiceOn", "postFeeBy", "preCap", "noticeUntil"].forEach(k => { if (s[k] !== undefined) setSetting_(k, s[k]); });
    if (s.lowStock !== undefined) try { lowStockCheck_(); } catch (e) {}
    if (s.ordersOpen === "TRUE" || s.restockOn === "TRUE") try { restockNotify_(); } catch (e) {}
    if (s.ordersOpen === "TRUE") try { preRelease_(); } catch (e) {}
  },
  admin_changeLogin: r => {
    const nf = v => String(v || "").normalize("NFKC").trim(); // 跟登入一樣正規化
    const me = r.me.user, u = users_(), rec = u[me];
    if (hash_(rec.salt + ":" + nf(r.oldPass)) !== rec.hash) throw new Error("目前密碼錯誤");
    const newUser = nf(r.newUser) || me, newPass = nf(r.newPass);
    if (newPass.length < 2) throw new Error("新密碼至少 2 碼");
    if (newUser !== me) { if (u[newUser]) throw new Error("帳號名稱已被使用"); delete u[me]; saveUsers_(u); }
    setAdmin_(newUser, newPass, rec.role);
    revokeUser_(me, r.token); // 其他裝置登出、保留目前這台
    if (newUser !== me) { const p = PROPS_(), k = "SESS_" + hash_(r.token), old = String(p.getProperty(k) || KV_.getProperty(k) || ""); KV_.setProperty(k, old.split("|")[0] + "|" + newUser); p.deleteProperty(k); CACHE_().put("tok:" + r.token, newUser, 21600); }
  },
  admin_reviews: () => ({ reviews: rows_("reviews").map(review_).reverse() }),
  admin_reviewSet: r => { const v = rows_("reviews").find(x => String(x.id) === String(r.id)); if (!v) throw new Error("查無評價");
    upsert_("reviews", "id", { id: String(v.id), hidden: r.hidden ? "TRUE" : "FALSE", reply: String(r.reply === undefined ? v.reply || "" : r.reply).slice(0, 300) }); dropCatalog_(); },
  admin_reviewDelete: r => { remove_("reviews", "id", r.id); dropCatalog_(); },
  admin_pushPreview: r => ({ count: segment_(r.segment || {}).length, quota: lineQuota_() }),
  admin_pushSend: r => lineSegPush_(r),
  // 12-19 使用者：要能單獨傳給某一位會員 → 會員清單（好友才收得到）附最近訂單收件人／手機末三碼方便認人
  admin_pushMembers: () => {
    const last = {}; rows_("orders").forEach(o => { if (!o.lineUid) return; const u = String(o.lineUid); if (!last[u] || String(o.createdAt) > last[u].at) last[u] = { at: String(o.createdAt), nm: String(o.name || ""), ph: String(o.phone || "").slice(-3), n: 0 }; });
    rows_("orders").forEach(o => { if (o.lineUid && last[o.lineUid] && String(o.status) !== "已取消") last[o.lineUid].n++; });
    return { members: rows_("members").filter(r => bool_(r.friend)).map(r => { const u = String(r.uid), o = last[u] || {};
      return { uid: u, name: String(r.name || ""), pic: String(r.pic || ""), recv: o.nm || "", ph: o.ph || "", orders: o.n || 0, lastAt: String(r.lastAt || "").slice(0, 10) }; })
      .sort((a, b) => b.orders - a.orders || (b.lastAt > a.lastAt ? 1 : -1)) };
  },
  admin_pushLog: () => ({ log: rows_("pushes").map(x => ({ at: String(x.at), by: String(x.by), segment: String(x.segment), count: Number(x.count) || 0, text: String(x.text) })).reverse().slice(0, 50), quota: lineQuota_() }),
  admin_shareAll: () => { let n = 0; rows_("products").forEach(x => { if (bool_(x.active)) try { sharePage_(String(x.id)); n++; } catch (e) {} }); return { pages: n }; },
  // 上傳（安全審查 2026-12-03：所有素材自架在 pianyi.tw）：影片、圖片都直接 commit 到網站 repo 的 media/（GitHub Pages 同網域）。
  // 圖片不再放雲端硬碟（原本是「知道連結的人可檢視」＋lh3 外部網址）；後台在瀏覽器先縮成 1600px JPEG，另附 640px 小圖存 media/u/s/（列表用）。
  // 為什麼影片不能放雲端硬碟：Drive 直連沒有給外站的 CORS 標頭、又帶 CORP same-site，瀏覽器一律擋（2026-10-31 實測 error 4）。
  // 剛上傳的檔案要等 GitHub Pages 建置（1–5 分鐘）才看得到；後台預覽用本機圖（admin.html LOCAL_PREV）。
  admin_upload: r => {
    const gh = PROPS_().getProperty("GH_TOKEN"); if (!gh) throw new Error("尚未設定 GitHub 權杖，無法上傳");
    const mime = String(r.mime || ""), data = String(r.data || "");
    if (!/^[A-Za-z0-9+/=]+$/.test(data)) throw new Error("檔案格式錯誤");
    const put = (path, content, msg) => {
      const res = UF_.fetch("https://api.github.com/repos/" + GH_REPO + "/contents/" + path, {
        method: "put", contentType: "application/json", muteHttpExceptions: true,
        headers: { Authorization: "Bearer " + gh, Accept: "application/vnd.github+json" },
        payload: JSON.stringify({ message: msg + " " + path, content: content, branch: "main" }),
      });
      if (res.getResponseCode() >= 300) throw new Error("上傳失敗（GitHub " + res.getResponseCode() + "）");
    };
    const stamp = Date.now().toString(36) + Utilities.getUuid().replace(/-/g, "").slice(0, 4);
    if (/^video\/(mp4|quicktime|x-m4v|webm)$/.test(mime)) {
      if (data.length > 41 * 1024 * 1024) throw new Error("影片超過 30MB，請先壓縮");
      const ext = (String(r.name || "").match(/\.(mp4|mov|m4v|webm)$/i) || [, "mp4"])[1].toLowerCase();
      const path = "media/v" + stamp + "." + ext;
      put(path, data, "賣場短影音上傳");
      return { src: path };
    }
    if (mime !== "image/jpeg") throw new Error("只接受 JPEG 圖片與 MP4 影片");
    if (data.length > 8 * 1024 * 1024) throw new Error("圖片超過 6MB");
    const name = "u" + stamp + ".jpg", path = "media/u/" + name;
    if (r.small && /^[A-Za-z0-9+/=]+$/.test(String(r.small)) && String(r.small).length < 2 * 1024 * 1024) put("media/u/s/" + name, String(r.small), "賣場圖片上傳（小圖）");
    put(path, data, "賣場圖片上傳");
    return { src: path };
  },
};

/* ───────────── 7-11 電子地圖回傳 ───────────── */
// 7-11 交貨便電子地圖（emap.presco.com.tw/c2cemap.ashx）選完門市會 POST：storeid／storename／storeaddress（大小寫不一，全部容錯）。
// 回一個小頁面把門市帶回賣場網址的 #store=…；Apps Script 頁面在 iframe 裡，跳轉要用使用者點擊（target=_top），自動跳轉當備援。
const SHOP_PAGE = "https://pianyi.tw/"; // 12-19 首頁＝賣場
const GH_REPO = "linpoyes/lipo-guide";
// 網站上的圖片檔（商品圖、封面、公告圖；安全審查 2026-12-03：所有素材自架，不收外部網址）
const MEDIA_IMG_RE_ = /^media\/(?!.*\.\.)[\w\/.-]+\.(jpe?g|png|webp)$/i;
const EXEC_URL = PropertiesService.getScriptProperties().getProperty("EXEC_URL") || "https://script.google.com/macros/s/AKfycbxtUHvT661QSFsB8ACP0QSMq-8PCR9GIxFzXRFzArl4vswAy2YBd5ZbaSIrfGtcKls/exec"; // 12-30 搬到 Workspace：網址改由指令碼屬性 EXEC_URL 決定 // 固定部署網址（綠界回呼用）
function storeReturn_(p) {
  const pick = keys => { for (const k in p) if (keys.indexOf(k.toLowerCase()) >= 0 && p[k]) return String(p[k]); return ""; };
  const clean = (v, n) => v.replace(/[<>"'`\\]/g, "").slice(0, n);
  const store = { id: clean(pick(["storeid", "cvsstoreid"]), 10).replace(/\D/g, ""), name: clean(pick(["storename", "cvsstorename"]), 20), addr: clean(pick(["storeaddress", "cvsaddress"]), 80) };
  const url = SHOP_PAGE + "#store=" + encodeURIComponent(JSON.stringify(store));
  if (p.sk && /^\d{8,60}$/.test(String(p.sk))) CACHE_().put("store:" + p.sk, JSON.stringify(store), 1800);
  const safe = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const label = (store.name ? "7-11 " + store.name + "門市" : "門市").replace(/[<>&]/g, "");
  return HtmlService.createHtmlOutput(
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<div style="font-family:-apple-system,sans-serif;text-align:center;padding:40px 16px">' +
    '<p style="font-size:18px;font-weight:700">已選擇 ' + label + '</p>' +
    '<a href="' + safe + '" target="_top" style="display:inline-block;margin-top:12px;padding:12px 28px;border-radius:12px;background:#D7261E;color:#fff;font-weight:800;text-decoration:none;font-size:17px">回到賣場</a></div>' +
    // 新分頁模式：賣場會自己帶回門市，這一頁直接關掉；同頁模式才跳轉
    '<script>' + (p.sk ? 'try{window.top.close()}catch(e){}' : 'try{window.top.location.href=' + JSON.stringify(url) + '}catch(e){}') + '</script>'
  ).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ───────────── 綠界金流（信用卡＋ATM 虛擬帳號）──────────────
   與欣瀚賣場共用同一組綠界特店（使用者 2026-11-07）。正式金鑰只存指令碼屬性，後台只能寫入不能讀出。
   流程：下單 → 回傳簽好章的表單 → 前端自動送到綠界 → 客人付款
         ReturnURL（?cb=ecpay）     付款結果，server→server，驗章後標記 paid 並記手續費，回 1|OK
         PaymentInfoURL（?cb=ecpayinfo） ATM 取號結果，存虛擬帳號
         ClientRedirectURL（?cb=ecpayback） ATM 取號後把客人帶回賣場
         ClientBackURL                  付款完成後回賣場（不代表付款成功，賣場會再查一次狀態） */
function ecpayCfg_() {
  const p = PROPS_();
  const stage = p.getProperty("ECPAY_STAGE") !== "FALSE"; // 預設測試模式，確認正式金鑰後才關
  const on = p.getProperty("ECPAY_ON") === "TRUE";
  const mid = stage ? ECPAY_STAGE.mid : p.getProperty("ECPAY_MID") || "";
  const key = stage ? ECPAY_STAGE.key : p.getProperty("ECPAY_KEY") || "";
  const iv = stage ? ECPAY_STAGE.iv : p.getProperty("ECPAY_IV") || "";
  const host = stage ? "https://payment-stage.ecpay.com.tw" : "https://payment.ecpay.com.tw";
  return { ready: on && !!(mid && key && iv), stage, mid, key, iv, host,
    public: { enabled: on, stage, mid: p.getProperty("ECPAY_MID") || "", keySet: !!p.getProperty("ECPAY_KEY"), ivSet: !!p.getProperty("ECPAY_IV") } };
}
function dotNetEncode_(s) {
  return encodeURIComponent(s).replace(/%20/g, "+").replace(/%21/g, "!").replace(/%27/g, "'").replace(/%28/g, "(")
    .replace(/%29/g, ")").replace(/%2a/gi, "*").replace(/%2d/gi, "-").replace(/%2e/gi, ".").replace(/%5f/gi, "_");
}
function checkMac_(params, cfg) {
  const sorted = Object.keys(params).filter(k => k !== "CheckMacValue")
    .sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0)
    .map(k => k + "=" + params[k]).join("&");
  const raw = dotNetEncode_("HashKey=" + cfg.key + "&" + sorted + "&HashIV=" + cfg.iv).toLowerCase();
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8)
    .map(b => ((b + 256) % 256).toString(16).padStart(2, "0")).join("").toUpperCase();
}
function ecpayForm_(order, method) {
  const cfg = ecpayCfg_(), exec = EXEC_URL;
  // 綠界不收重複單號：每次付款用新的綠界單號（訂單編號＋2 碼），記在 ecpayNo
  const tradeNo = String(order.orderNo) + Utilities.getUuid().replace(/\D/g, "").slice(0, 2);
  setOrderField_(String(order.orderNo), { ecpayNo: tradeNo, payMethod: method });
  const items = json_(order.items, []).map(i => i.name.replace(/[#&]/g, " ") + " x" + i.qty).join("#").slice(0, 200);
  const p = {
    MerchantID: cfg.mid, MerchantTradeNo: tradeNo,
    MerchantTradeDate: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss"),
    PaymentType: "aio", TotalAmount: String(Math.round(Number(order.total))), TradeDesc: "赤貧軍團線上訂單", ItemName: items,
    ReturnURL: exec + "?cb=ecpay", ClientBackURL: SHOP_PAGE + "#paid=" + order.orderNo,
    ChoosePayment: method, EncryptType: "1",
  };
  // 只開信用卡與 ATM 虛擬帳號（使用者 2026-11-07）：其他電子支付一律隱藏
  p.IgnorePayment = "WebATM#CVS#BARCODE#ApplePay#TWQR#BNPL";
  if (method === "ATM") { p.PaymentInfoURL = exec + "?cb=ecpayinfo"; p.ClientRedirectURL = exec + "?cb=ecpayback"; p.ExpireDate = "3"; }
  p.CheckMacValue = checkMac_(p, cfg);
  return { url: cfg.host + "/Cashier/AioCheckOut/V5", fields: p };
}
function setOrderField_(orderNo, obj) {
  const o = rowsBy_("orders", "orderNo", [orderNo])[0]; if (!o) return null;
  upsert_("orders", "orderNo", Object.assign({ orderNo: orderNo }, obj));
  return o;
}
// 綠界單號＝訂單編號＋2 碼。客人重送結帳會換新單號，但若在舊分頁付款，通知帶的是舊單號 → 依前綴找回訂單（通知已驗章，不會被偽造）
function orderByTrade_(tradeNo) {
  const t = String(tradeNo || ""), list = rows_("orders");
  // 前綴找回只限線上付款的單（貨到付款單沒有綠界單號，不可被「訂單編號＋2 碼」對到）
  return list.find(o => String(o.ecpayNo) === t) || (t.length > 2 ? list.find(o => String(o.orderNo) === t.slice(0, -2) && /^(Credit|ATM)/.test(String(o.payMethod)) && String(o.ecpayNo)) : null);
}
// 手續費估算（依後台設定的費率；含 5% 營業稅；信用卡另加每筆處理費）
function payFee_(method, amount) {
  const s = getSettings_(), n = x => Number(x) || 0;
  if (/^Credit/.test(method)) return Math.round(Math.max(amount * n(s.feeCardPct) / 100, n(s.feeCardMin)) * 1.05) + n(s.feeCardOrder);
  if (/^ATM/.test(method)) return Math.round(Math.max(amount * n(s.feeAtmPct) / 100, n(s.feeAtmMin)) * 1.05);
  return 0;
}
// 網址上的 ?cb= 會混進 e.parameter，算章前要拿掉（只算綠界送來的欄位）
// 安全審查 2026-12-03：金流停用（ECPAY_ON≠TRUE）或金鑰不完整時一律不收回呼——否則可用綠界公開的測試金鑰（或空金鑰）偽造「已付款」
function verified_(p) {
  const q = Object.assign({}, p); delete q.cb;
  const cfg = ecpayCfg_(); if (!cfg.ready) return false;
  return !!q.CheckMacValue && String(q.CheckMacValue).toUpperCase() === checkMac_(q, cfg);
}
function ecpayReturn_(p) {
  const text = t => ContentService.createTextOutput(t);
  if (!verified_(p)) return text("0|CheckMacValue Error");
  const o = orderByTrade_(p.MerchantTradeNo); if (!o) return text("1|OK");
  if (String(p.RtnCode) === "1" && p.TradeAmt !== undefined && p.TradeAmt !== "") markPaid_(o, p); // 付款通知一定要有金額（markPaid_ 會比對訂單總額）
  else if (String(o.payStatus) !== "paid" && !/^ATM/.test(String(p.PaymentType))) {
    setOrderField_(String(o.orderNo), { payStatus: "failed" });
  }
  return text("1|OK");
}
// 標記付款完成（綠界通知 ecpayReturn_ 與排程對帳 syncPaid_ 共用；p＝綠界欄位 MerchantTradeNo／TradeAmt／PaymentType）
function markPaid_(o, p) {
  // 通知、客人回來查詢、排程對帳可能同時到：上鎖後重讀，已付款就不再建寄件單與通知
  const lock = LOCK_(); try { lock.waitLock(20000); } catch (e) { return; }
  try {
    o = rows_("orders").find(x => String(x.orderNo) === String(o.orderNo)) || o;
    if (String(o.payStatus) === "paid") return;
    if (p.TradeAmt !== undefined && Math.round(Number(p.TradeAmt)) !== Math.round(Number(o.total))) { // 金額對不上不自動出貨，留紀錄給管理者人工確認
      sysLog_("綠界", "system", "付款金額不符", o.orderNo + "・訂單 $" + o.total + "・綠界 $" + p.TradeAmt + "・" + p.MerchantTradeNo, String(o.orderNo));
      return;
    }
    markPaidLocked_(o, p);
  } finally { lock.releaseLock(); }
}
function markPaidLocked_(o, p) {
  const amt = Number(p.TradeAmt) || Number(o.total);
  setOrderField_(String(o.orderNo), { payStatus: "paid", payMethod: String(p.PaymentType || o.payMethod), payFee: String(payFee_(String(p.PaymentType || o.payMethod), amt)),
    paidAt: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm") });
  if (String(o.status) === "已取消" && String(o.restocked) === "TRUE") { // 逾期取消後才付款成功：恢復訂單、重新扣庫存
    reclaimOrder_(o); setOrderField_(String(o.orderNo), { status: "新訂單" });
  }
  try { const real = ecpayFee_(String(p.MerchantTradeNo)); if (real !== null) setOrderField_(String(o.orderNo), { payFee: String(real), feeSrc: "ecpay" }); } catch (e) {} // 換成綠界實際扣的手續費
  if (String(o.payStatus) !== "paid") {
    if (logiCfg_().auto) try { logiCreate_(String(o.orderNo)); } catch (err) {} // 付款成功自動建綠界寄件單，通知裡就有交貨便代號／託運單號
    lineNotifyOrder_(String(o.orderNo), "付款完成・待出貨");
    sysLog_("綠界", "system", "付款完成", o.orderNo + "・$" + (Number(p.TradeAmt) || o.total) + "・" + (/^Credit/.test(String(p.PaymentType)) ? "信用卡" : "ATM"), String(o.orderNo));
  }
}
function ecpayInfo_(p) {
  const text = t => ContentService.createTextOutput(t);
  if (!verified_(p)) return text("0|CheckMacValue Error");
  const o = orderByTrade_(p.MerchantTradeNo);
  if (o && String(p.RtnCode) === "2") setOrderField_(String(o.orderNo), { vaBank: String(p.BankCode || ""), vaAccount: String(p.vAccount || ""), vaExpire: String(p.ExpireDate || "") });
  return text("1|OK");
}
function ecpayBack_(p) {
  const o = verified_(p) ? orderByTrade_(p.MerchantTradeNo) : null;
  if (o && p.vAccount) setOrderField_(String(o.orderNo), { vaBank: String(p.BankCode || ""), vaAccount: String(p.vAccount || ""), vaExpire: String(p.ExpireDate || "") });
  const url = SHOP_PAGE + "#paid=" + (o ? o.orderNo : "");
  return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1"><div style="font-family:-apple-system,sans-serif;text-align:center;padding:40px 16px">' +
    '<p style="font-size:18px;font-weight:700">已取得轉帳帳號</p><a href="' + url + '" target="_top" style="display:inline-block;margin-top:12px;padding:12px 28px;border-radius:12px;background:#C9362C;color:#fff;font-weight:800;text-decoration:none;font-size:17px">回到賣場查看帳號</a></div>' +
    '<script>try{window.top.location.href=' + JSON.stringify(url) + '}catch(e){}</script>').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
// 賣場查自己訂單的付款狀態：要訂單編號＋下單時的 clientId（存在客人瀏覽器），別人猜不到
function orderStatus_(q) {
  let o = rowsBy_("orders", "orderNo", [String(q.no || "")])[0];
  if (!o || !q.cid || String(o.clientId) !== String(q.cid)) return { ok: false, error: "查無訂單" };
  const ck = CACHE_(), qk = "payq:" + o.orderNo;
  if (String(o.payStatus) === "awaiting" && o.ecpayNo && /^Credit/.test(String(o.payMethod)) && !ck.get(qk)) { // 客人付完回來時通知可能還沒到：直接問綠界（同一張 15 秒最多一次，避免狂刷耗配額）
    ck.put(qk, "1", 15);
    try { const t = ecpayQuery_(String(o.ecpayNo)); if (t && String(t.TradeStatus) === "1") { markPaid_(o, t); o = rows_("orders").find(x => String(x.orderNo) === String(q.no)); } } catch (e) {}
  }
  return Object.assign({ ok: true, orderNo: String(o.orderNo), total: Number(o.total), payStatus: String(o.payStatus), payMethod: String(o.payMethod || ""),
    vaBank: String(o.vaBank || ""), vaAccount: String(o.vaAccount || ""), vaExpire: String(o.vaExpire || ""), payRef: String(o.payRef || "") }, offlinePay_(o));
}

/* ───────────── LINE 官方帳號：新訂單／付款通知（2026-11-07）─────────────
   官方帳號「赤貧軍團」@552xxfur，Messaging API channel 2012454428（provider 赤貧軍團）。
   權杖存指令碼屬性 LINE_TOKEN（只寫不讀）；收通知的人存 LINE_USERS [{id, name}]。
   綁定：後台按「產生綁定碼」→ 在 LINE 對官方帳號傳那 6 碼。
   GAS 讀不到 X-Line-Signature 標頭，無法驗章 → 只處理「傳對綁定碼」這一種事件，其他一律忽略，偽造請求也綁不進來。 */
function lineStatus_() {
  const p = PROPS_();
  return { line: { tokenSet: !!p.getProperty("LINE_TOKEN"), users: json_(p.getProperty("LINE_USERS"), []) } };
}
// 2027-01-01 使用者：對客人的訊息要有大企業感、並註明由哪個部門通知 → 依標題在結尾加「赤貧軍團 ○○部 敬上」（只比對客人訊息的標題；管理者通知不加）
const DEPT_ = [[/^【赤貧軍團】(匯款回報提醒|已確認收款|已收到您的匯款資訊)/, "財務部"],
  [/^【赤貧軍團】(出貨通知|到店通知|取件完成|您的訂單已拆成|預購商品已到貨|提醒：預購商品保留中)/, "物流部"],
  [/^【赤貧軍團】(訂單成立通知|訂單取消通知|訂單處理完成)/, "訂單服務部"],
  [/^【赤貧軍團】(歡迎加入會員|加入會員|生日快樂|點數即將到期|入會禮即將到期|新朋友獎勵|推薦好友獎勵|購物車提醒|已幫你登記)/, "會員服務部"]];
function deptSign_(t) { t = String(t || ""); if (/敬上\s*$/.test(t)) return t; const d = DEPT_.find(x => x[0].test(t)); return d ? t.replace(/\s+$/, "") + "\n\n赤貧軍團 " + d[1] + " 敬上" : t; }
function lineApi_(path, body) {
  const tk = PROPS_().getProperty("LINE_TOKEN"); if (!tk) return null;
  if (body && /^message\/(push|reply|multicast|broadcast)/.test(path) && Array.isArray(body.messages)) body.messages = body.messages.map(m => m && m.type === "text" ? Object.assign({}, m, { text: deptSign_(m.text).slice(0, 5000) }) : m);
  const res = UF_.fetch("https://api.line.me/v2/bot/" + path, { method: body ? "post" : "get", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + tk }, payload: body ? JSON.stringify(body) : undefined });
  return res;
}
// 12-22 使用者：管理通知有 App 了 → 帶類別（kind）的通知，收件人的後台帳號已在 App 登記且勾了這一類（30 天內有開過）就不再傳 LINE，省額度；
//   沒裝 App、沒勾、設定 lineAdminViaApp＝FALSE 時照傳 LINE。對應方式：LINE_USERS 的 userId ＝ 後台帳號綁定的 lineUid（同一個 provider）
function lineSkip_(kind) {
  const skip = {}; if (!kind) return skip;
  try { if (getSettings_().lineAdminViaApp === "FALSE") return skip;
    const users = users_(), devs = rows_("devices"), cut = ts_(new Date(Date.now() - 30 * 864e5));
    Object.keys(users).forEach(n => { const uid = users[n].lineUid; if (!uid || !pushAllowed_(pushMe_(users[n]), kind)) return;
      if (devs.some(d => String(d.user) === n && String(d.kinds || "").split(",").indexOf(kind) >= 0 && String(d.lastAt) >= cut)) skip[uid] = 1; });
  } catch (e) {}
  return skip;
}
// 12-24 使用者：官方 LINE 已升級、系統相關的通知都不走官方 LINE → 管理通知一律改 App 推播（設定 adminLineOff，預設開）
//   有 kind 的呼叫端本來就另外送 appPush_；沒有 kind 的（後台操作、LINE 綁定、取號機切換、FB 排程…）這裡補送一則 App 推播
function adminLineOff_() { try { return getSettings_().adminLineOff !== "FALSE"; } catch (e) { return true; } }
function adminAppFallback_(text, kind) { if (kind) return 0; const t = String(text || "").replace(/^【赤貧軍團】/, ""), i = t.indexOf("\n"); try { appPush_("alert", (i > 0 ? t.slice(0, i) : t).slice(0, 60), (i > 0 ? t.slice(i + 1) : "").slice(0, 200), "admin.html"); } catch (e) {} return 0; }
// 12-30 使用者：我跟老闆的通知一小時一次就好 → 新訂單／寄件代碼／匯款回報／預購登記（kind order・ship・pay）先排隊（指令碼屬性 NQ_，不耗額度），
//   排程每小時彙整成一則 LINE＋一則 App 推播；異常（alert／logi）與每日摘要照舊立即送。設定 digestOn＝FALSE 可回到即時
const DIGEST_KINDS_ = { order: "新訂單", ship: "寄件代碼", pay: "匯款回報" };
let DIGEST_FLUSH_ = false;
function digestOn_(kind) { return !DIGEST_FLUSH_ && !!DIGEST_KINDS_[kind] && getSettings_().digestOn !== "FALSE"; }
function digestQ_(ch, kind, a, b, url) { try { PROPS_().setProperty("NQ_" + ch + "_" + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36), JSON.stringify({ k: kind, a: String(a || "").slice(0, 600), b: String(b || "").slice(0, 300), u: String(url || "").slice(0, 120), t: Date.now() })); } catch (e) {} return 1; }
function digestFlush_(force) {
  const p = PROPS_(), last = Number(p.getProperty("NQ_LAST") || 0);
  if (!force && Date.now() - last < 55 * 60000) return "wait";
  const all = p.getProperties(), ks = Object.keys(all).filter(k => /^NQ_[LA]_/.test(k)); p.setProperty("NQ_LAST", String(Date.now()));
  if (!ks.length) return "empty";
  const L = {}, A = {}; ks.forEach(k => { const v = json_(all[k], null), box = k[3] === "L" ? L : A; if (v) (box[v.k] = box[v.k] || []).push(v); p.deleteProperty(k); });
  DIGEST_FLUSH_ = true;
  try {
    // App 彙整用結構化摘要（新訂單筆數與金額、預購各色增加數、寄件代碼期限、匯款末五碼）；LINE 用同一份內容但不限長度
    Object.keys(A).forEach(kind => { const d = digestFmt_(kind, A[kind], 1000); appPush_(kind, d.title, d.body, "admin.html"); });
    Object.keys(L).forEach(kind => { const d = digestFmt_(kind, (A[kind] && A[kind].length ? A[kind] : L[kind].map(x => ({ t: x.t, a: x.a.replace(/^【赤貧軍團】/, "").split("\n")[0], b: x.a.split("\n").slice(1, 4).join("・") }))), 4000);
      linePush_("【赤貧軍團】" + d.title + "\n" + d.body + "\n\n後台：https://pianyi.tw/admin.html?openExternalBrowser=1", kind); });
  } finally { DIGEST_FLUSH_ = false; }
  return ks.length;
}
// 12-30 使用者：App 通知要仔細 → 一小時彙整整理成重點：xs＝[{t, a: 原標題, b: 原內文}]
function digestFmt_(kind, xs, max) {
  // 12-31 使用者：通知要專業、簡單明瞭、不口語 → 標題＝類別＋筆數＋金額；內文一行一筆「時間 姓名 金額｜品項」，品名去掉宣傳詞只留比例起的短名＋款式
  xs = xs.slice().sort((a, b) => a.t - b.t);
  const hm = t => Utilities.formatDate(new Date(t), "Asia/Taipei", "HH:mm"), m$ = n => "$" + Math.round(n).toLocaleString();
  const amt = s => { const m = String(s).match(/\$([\d,]+)/); return m ? Number(m[1].replace(/,/g, "")) : 0; };
  const nm = b => String(b || "").split("・")[0].slice(0, 8);
  const short = n => { const parts = String(n).split(/\s*[｜|]\s*/), v = parts.length > 1 ? parts.pop() : "", base0 = parts.join(" ").replace(/×\d+$/, "");
    const at = base0.search(/\d+\s*[\/:]\s*\d+/), base = (at > 0 ? base0.slice(at) : base0).replace(/\s+/g, " ").trim();
    return (base.length > 12 ? base.slice(0, 12) + "…" : base) + (v ? " " + v.slice(0, 8) : ""); };
  const what = b => { const it = String(b || "").split("・").slice(1).join("・").split("、").map(x => x.trim()).filter(Boolean); if (!it.length) return "";
    return short(it[0]) + (it.length > 1 ? " 等 " + it.length + " 項" : ""); };
  const lines = [], fit = () => { let out = ""; for (const l of lines) { if ((out + l).length > max - 20) { out += "\n其餘請至後台查看"; break; } out += (out ? "\n" : "") + l; } return out; };
  if (kind === "order") {
    const O = xs.filter(x => /^(新訂單|預購訂單)/.test(x.a)), P = xs.filter(x => /^預購登記/.test(x.a)), R = xs.filter(x => /^預購到貨/.test(x.a)), etc = xs.filter(x => O.indexOf(x) < 0 && P.indexOf(x) < 0 && R.indexOf(x) < 0);
    const tot = O.reduce((a, x) => a + amt(x.a), 0), parts = [], multi = [O, P, R].filter(g => g.length).length > 1;
    if (O.length) parts.push("新訂單 " + O.length + " 筆・" + m$(tot));
    if (P.length) parts.push("預購登記 " + P.length + " 筆");
    if (R.length) parts.push("預購到貨 " + R.length + " 筆");
    if (O.length) { if (multi) lines.push("【新訂單】"); O.forEach(x => lines.push(hm(x.t) + " " + nm(x.b) + " " + m$(amt(x.a)) + "｜" + what(x.b) + (/預購/.test(x.a) ? "（預購）" : ""))); }
    if (P.length) { const by = {}; P.forEach(x => { const k = String(x.a).replace(/^預購登記\s*/, "").trim() || "—"; by[k] = (by[k] || 0) + 1; });
      const last = String(P[P.length - 1].b || ""), cum = (last.match(/共\s*(\d+)/) || [])[1];
      if (multi) lines.push("【預購登記】"); lines.push(Object.keys(by).sort((a, b) => by[b] - by[a]).map(k => k + " " + by[k] + " 筆").join("、") + (cum ? "（累計 " + cum + " 筆）" : "")); }
    if (R.length) { lines.push("【預購到貨・待出貨】"); R.forEach(x => lines.push(nm(x.b) + " " + m$(amt(x.a)) + "｜" + what(x.b))); }
    etc.forEach(x => lines.push(hm(x.t) + " " + x.a + (x.b ? "｜" + String(x.b).slice(0, 30) : "")));
    return { title: parts.join("・") || "訂單通知 " + xs.length + " 則", body: fit() };
  }
  if (kind === "ship") {
    xs.forEach(x => { const code = (String(x.a).match(/([A-Z0-9]{6,})/) || [])[1] || "", due = (String(x.b).match(/(\d{1,2}\/\d{1,2}|\d{2}-\d{2}) 前/) || [])[1] || "";
      lines.push(nm(x.b) + "｜" + (/郵件/.test(x.a) ? "郵局" : "7-11") + (code ? " " + code.slice(-6) : "") + (due ? "｜" + due.replace("-", "/") + " 前寄件" : "")); });
    return { title: "待寄件 " + xs.length + " 件", body: fit() };
  }
  if (kind === "pay") {
    const tot = xs.reduce((a, x) => a + amt(x.a), 0);
    xs.forEach(x => lines.push(hm(x.t) + " " + nm(x.b) + " " + m$(amt(x.a)) + "｜末五碼 " + ((String(x.b).match(/[後末]五碼\s*(\d{5})/) || [])[1] || "—")));
    lines.push("請確認入帳後於後台標記已付款");
    return { title: "匯款待確認 " + xs.length + " 筆・" + m$(tot), body: fit() };
  }
  xs.forEach(x => lines.push(hm(x.t) + " " + x.a + (x.b ? "｜" + x.b : "")));
  return { title: (DIGEST_KINDS_[kind] || kind) + " " + xs.length + " 則", body: fit() };
}
function linePush_(text, kind) {
  if (digestOn_(kind)) return digestQ_("L", kind, text);
  if (adminLineOff_()) return adminAppFallback_(text, kind);
  const skip = lineSkip_(kind), users = json_(PROPS_().getProperty("LINE_USERS"), []).filter(u => !skip[u.id]);
  let n = 0;
  users.forEach(u => { const r = lineApi_("message/push", { to: u.id, messages: [{ type: "text", text: text.slice(0, 4900) }] }); if (r && r.getResponseCode() === 200) n++; });
  return n;
}
function linePushMsg_(messages, kind) {
  if (digestOn_(kind)) return digestQ_("L", kind, (messages && messages[0] && (messages[0].altText || messages[0].text)) || "");
  if (adminLineOff_()) { adminAppFallback_((messages && messages[0] && (messages[0].altText || messages[0].text)) || "", kind); return 1; } // 回 1：呼叫端的「Flex 失敗改送文字」不要再走一次
  const skip = lineSkip_(kind), users = json_(PROPS_().getProperty("LINE_USERS"), []).filter(u => !skip[u.id]);
  let n = 0;
  users.forEach(u => { const r = lineApi_("message/push", { to: u.id, messages: messages }); if (r && r.getResponseCode() === 200) n++; });
  return n;
}
// 寄件資料（跟後台「寄件資料」同一套欄位）：賣貨便寄件要 收件人／手機／取件門市；黑貓要 收件人／手機／地址
function shipFields_(o) {
  const goods = json_(o.items, []).map(i => (String(i.name).replace(/\s*[｜|]\s*/g, " ") || i.name) + (i.qty > 1 ? "×" + i.qty : "")).join("、");
  const name = goods.length > 30 ? goods.slice(0, 29) + "…" : goods;
  if (String(o.shipMethod) === SHIP_CVS) {
    const m = String(o.address).match(/^7-11 (.+?)門市（店號 (\w*)）(.*)$/) || [];
    return [["訂單編號", String(o.orderNo)], ["收件人", String(o.name)], ["手機", String(o.phone)], ["門市店號", m[2] || ""], ["門市", m[1] ? m[1].replace(/門市$/, "") + "門市" : String(o.address)], ["品名", name],
      ["代收金額", String(o.payMethod) === "COD" ? String(Number(o.total)) : "0"]];
  }
  const m = String(o.address).match(/^(\d{3})(.*)$/) || [];
  return [["訂單編號", String(o.orderNo)], ["收件人", String(o.name)], ["手機", String(o.phone)], ["郵遞區號", m[1] || ""], ["地址", m[2] || String(o.address)], ["品名", name],
    ["代收金額", String(o.payMethod) === "COD" ? String(Number(o.total)) : ""], ["備註", String(o.note || "")]];
}
// 新訂單（不走綠界）：LINE 卡片，每一列點一下就複製，貼進賣貨便／黑貓寄件（LINE 14 以上支援複製動作）
// 未取貨註記（12-16 使用者）：賣貨便已送達門市後被退回＝客人沒來取 → 寄件資料記 noPick；同手機或同 LINE 帳號的其他訂單都會帶出累計次數
const noPickOf_ = o => json_(o.shipments, []).some(x => x.noPick);
function noPickMap_(all) {
  const ph = {}, uid = {};
  (all || rows_("orders")).forEach(o => { if (!noPickOf_(o)) return; const a = String(o.phone || ""), b = String(o.lineUid || "");
    if (a) ph[a] = (ph[a] || 0) + 1; if (b) uid[b] = (uid[b] || 0) + 1; });
  return o => Math.max(ph[String(o.phone || "")] || 0, uid[String(o.lineUid || "")] || 0);
}
const noPickLine_ = o => { const n = noPickMap_()(o); return n ? "⚠ 此客人曾未取貨 " + n + " 次" : ""; };
function shipFlex_(o, title) {
  const cvs = String(o.shipMethod) === SHIP_CVS, f = shipFields_(o).filter(x => x[1]);
  const row = (k, v) => ({ type: "box", layout: "horizontal", spacing: "md", paddingTop: "8px", paddingBottom: "8px",
    action: { type: "clipboard", label: "複製", clipboardText: String(v).slice(0, 1000) },
    contents: [{ type: "text", text: k, size: "sm", color: "#8A8F99", flex: 3 }, { type: "text", text: String(v), size: "md", weight: "bold", color: "#2A2F3A", flex: 7, wrap: true },
      { type: "text", text: "複製", size: "xs", color: "#C9362C", flex: 2, align: "end", gravity: "center" }] });
  const all = f.map(x => x[0] + "：" + x[1]).join("\n");
  const payTxt = String(o.payMethod) === "COD" ? (cvs ? "取貨付款 $" : "貨到付款 $") + Number(o.total).toLocaleString() : String(o.payMethod) === "Transfer" ? "銀行轉帳 $" + Number(o.total).toLocaleString() + "・待入帳" : "$" + Number(o.total).toLocaleString();
  return { type: "flex", altText: "【赤貧軍團】" + title + " " + o.orderNo + "・" + o.name + "・" + payTxt, contents: { type: "bubble",
    header: { type: "box", layout: "vertical", backgroundColor: "#2B2F38", paddingAll: "16px", contents: [
      { type: "text", text: "【赤貧軍團】" + title, color: "#FFFFFF", weight: "bold", size: "lg" },
      ...(w => w ? [{ type: "text", text: w, color: "#FFB4A8", weight: "bold", size: "sm", margin: "sm" }] : [])(noPickLine_(o)),
      { type: "text", text: (cvs ? "7-11 賣貨便" : String(o.shipMethod)) + "・" + (Number(o.packages) || 1) + (cvs ? " 件" : " 箱") + "・" + payTxt, color: "#E6E1D8", size: "sm", margin: "sm", wrap: true }] },
    body: { type: "box", layout: "vertical", paddingAll: "12px", contents: f.map(x => row(x[0], x[1])).reduce((a, r, i) => a.concat(i ? [{ type: "separator", color: "#EEEAE2" }, r] : [r]), []).concat(
      String(o.payMethod) === "Transfer" ? [{ type: "text", text: "確認入帳後再寄出；客人回報末五碼時會另外通知。", size: "xs", color: "#B4691F", wrap: true, margin: "md" }] : []) },
    footer: { type: "box", layout: "horizontal", spacing: "sm", contents: [
      { type: "button", style: "primary", color: "#C9362C", height: "sm", action: { type: "clipboard", label: "全部複製", clipboardText: all.slice(0, 1000) } },
      { type: "button", style: "secondary", height: "sm", action: { type: "uri", label: "填寄件代碼", uri: "https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo } }] } } };
}
function lineNotifyOrder_(orderNo, title, kind) {
  kind = kind || "order";
  try {
    const o = rows_("orders").find(x => String(x.orderNo) === orderNo); if (!o) return;
    if (/^(COD|Transfer)$/.test(String(o.payMethod)) && linePushMsg_([shipFlex_(o, title)], kind)) return; // 卡片送不出去（舊版 LINE 或格式錯）就退回下面的純文字
    const items = json_(o.items, []).map(i => "・" + i.name.replace(/^JXC 1\/43 迷你漂移遙控車｜/, "") + " ×" + i.qty).join("\n");
    const cvs = String(o.shipMethod).indexOf("7-11") === 0;
    const pay = PAY_NAME_(String(o.payMethod || ""));
    linePush_(["【赤貧軍團】" + title, "訂單編號：" + o.orderNo, items,
      "金額：$" + Number(o.total).toLocaleString() + "（" + pay + "）",
      "寄送方式：" + o.shipMethod + "・" + (Number(o.packages) || 1) + (cvs ? " 個交貨便" : " 箱宅急便"),
      "收件人：" + o.name + "　" + o.phone, (cvs ? "門市：" : "地址：") + o.address, o.note ? "備註：" + o.note : "",
      shipLines_(o),
      json_(o.shipments, []).length ? "列印託運單：https://pianyi.tw/admin.html?openExternalBrowser=1#print=" + o.orderNo : "",
      "訂單明細：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo].filter(Boolean).join("\n"), kind);
  } catch (e) {}
}
function lineWebhook_(e) {
  const ok = ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
  let body; try { body = JSON.parse(e.postData.contents); } catch (err) { return ok; }
  const code = CACHE_().get("lineBind");
  // 安全審查 2026-12-03：GAS 讀不到 X-Line-Signature → 一次最多處理 10 個事件（擋一個請求塞幾十萬組綁定碼）；
  // 綁定碼要先 reply 成功（＝LINE 真的送來、replyToken 有效）才寫入；6 位數猜錯 10 次就作廢
  const events = (body.events || []).slice(0, 10);
  events.forEach(ev => { try { lineEvent_(ev); } catch (err) {} });
  events.forEach(ev => {
    if (!code || ev.type !== "message" || !ev.message || ev.message.type !== "text" || !ev.source || !ev.source.userId) return;
    const txt = String(ev.message.text).trim();
    if (txt !== code) {
      if (/^\d{6}$/.test(txt)) { const c = CACHE_(), n = Number(c.get("lineBindFail") || 0) + 1; if (n >= 10) { c.remove("lineBind"); c.remove("lineBindFail"); } else c.put("lineBindFail", String(n), 600); }
      return;
    }
    const rr = lineApi_("message/reply", { replyToken: ev.replyToken, messages: [{ type: "text", text: "綁定完成。之後有新訂單或付款完成時，將於此通知您。" }] });
    if (!rr || rr.getResponseCode() !== 200) return;
    const p = PROPS_(), users = json_(p.getProperty("LINE_USERS"), []);
    let name = "";
    try { const r = lineApi_("profile/" + ev.source.userId); if (r && r.getResponseCode() === 200) name = JSON.parse(r.getContentText()).displayName || ""; } catch (err) {}
    if (!users.some(u => u.id === ev.source.userId)) users.push({ id: ev.source.userId, name: name });
    p.setProperty("LINE_USERS", JSON.stringify(users));
    CACHE_().remove("lineBind"); CACHE_().remove("lineBindFail");
  });
  return ok;
}

/* ───────────── LINE 會員登入（2026-11-08）─────────────
   LINE Login channel 2012457738（provider 赤貧軍團，已連結官方帳號 @552xxfur）。
   流程：賣場按「LINE 登入」→ access.line.me（bot_prompt=aggressive，登入時一併邀請加好友）
        → 回到這裡 ?cb=linelogin&code&state → 用 secret 換 token、驗 id_token、查好友狀態
        → 發一組會員權杖（存 SESS 類屬性 MEM_<雜湊>，30 天）→ 帶 #lm=<權杖> 回賣場。
   channel secret 存指令碼屬性 LINE_LOGIN_SECRET（不進版控）。 */
const LINE_LOGIN_ID = "2012457738";
const LOGIN_CB = EXEC_URL + "?cb=linelogin";
function lineLoginReturn_(q) {
  const back = (frag) => HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1"><div style="font-family:-apple-system,sans-serif;text-align:center;padding:40px 16px"><p style="font-size:18px;font-weight:700">' +
    (frag.indexOf("lm=") === 0 ? "登入成功" : "登入未完成") + '</p><a href="' + SHOP_PAGE + "#" + frag + '" target="_top" style="display:inline-block;margin-top:12px;padding:12px 28px;border-radius:12px;background:#06C755;color:#fff;font-weight:800;text-decoration:none;font-size:17px">回到賣場</a></div><script>try{window.top.location.href=' +
    JSON.stringify(SHOP_PAGE + "#" + frag) + '}catch(e){}</script>').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  try {
    if (!q.code) return back("lmerr=cancel");
    const r = lineExchange_(q.code, q.state, LOGIN_CB);
    return back(r.mt ? "lm=" + r.mt : "lmerr=" + r.err);
  } catch (e) { return back("lmerr=fail"); }
}
// 2026-11-08：LINE 改為直接導回賣場（shop.html?code&state），賣場在背景 POST lineLogin 換會員權杖——不再經過 Apps Script 頁面（那頁無法自動跳轉、上方還有 Google 提示列）。
// 舊的 ?cb=linelogin 回呼保留，登入到一半的人不受影響。
// LINE Login channel 只登記了舊網址的 Callback：登入一律回舊網址，GitHub Pages 會 301 轉到 pianyi.tw（保留 ?code&state）
const LOGIN_SHOP = "https://linpoyes.github.io/lipo-guide/shop.html";
// 2027-01-01 登入耗時記錄（maint loginTimes）：liffLogin／lineLogin 從進入到回傳的毫秒數，最近 30 筆
let LOGIN_T0_ = 0, LOGIN_ST_ = [];
const lstep_ = k => { if (LOGIN_T0_) LOGIN_ST_.push(k + (Date.now() - LOGIN_T0_)); };
function loginTime_(a) { if (!LOGIN_T0_) return; try { const c = CacheService.getScriptCache(), L = json_(c.get("LGT"), []); L.unshift(ts_(new Date()).slice(11) + " " + a + " " + (Date.now() - LOGIN_T0_) + "ms " + LOGIN_ST_.join(" ")); c.put("LGT", JSON.stringify(L.slice(0, 30)), 21600); } catch (e) {} }
// 12-31 LINE 登入失敗原因記錄（快取 LLERR，最近 20 筆；maint lineErrs 讀）
function lineErrLog_(m) { try { const c = CacheService.getScriptCache(), L = json_(c.get("LLERR"), []); L.unshift(ts_(new Date()) + " " + m); c.put("LLERR", JSON.stringify(L.slice(0, 20)), 21600); } catch (e) {} }
function lineLoginPost_(req) {
  try {
    const r = lineExchange_(String(req.code || ""), String(req.state || ""), LOGIN_SHOP, String(req.nonce || ""));
    // 一併回傳會員資料，賣場不必再查一次（2026-11-08：從 LINE 進來登入要等太久）
    if (!r.mt) lineErrLog_("exchange:" + (r.err || "?") + (r.detail ? ":" + r.detail : ""));
    // 12-31 手機 App 內瀏覽器（Google App、FB 等）：LINE 登入完回到別的瀏覽器 → 權杖暫存 10 分鐘，原本的頁面用 state 取回（lineHandoff），客人留在原本的瀏覽器
    if (r.mt && /^[0-9a-f]{32}/.test(String(req.state || ""))) try { CacheService.getScriptCache().put("lho:" + hash_(String(req.state)), r.mt, 600); } catch (e) {}
    return r.mt ? { ok: true, mt: r.mt, member: memberCheck_(r.mt, r.rec).member } : { ok: false, error: "LINE 登入未完成，請再試一次" };
  } catch (e) { lineErrLog_("throw:" + String(e && e.message || e).slice(0, 160)); return { ok: false, error: "LINE 登入未完成，請再試一次" }; }
}
// state／nonce：舊流程由後端產生存快取；新流程由賣場產生（state 由賣場自行比對防 CSRF），nonce 隨 code 送來，交給 LINE 驗 id_token
function lineExchange_(code, state, redirect, nonce) {
  const cache = CACHE_(), st = cache.get("lls:" + state) || nonce;
  if (!st) return { err: "state" };
  cache.remove("lls:" + state);
  const secret = PROPS_().getProperty("LINE_LOGIN_SECRET");
  const tok = JSON.parse(UF_.fetch("https://api.line.me/oauth2/v2.1/token", { method: "post", muteHttpExceptions: true,
    payload: { grant_type: "authorization_code", code: code, redirect_uri: redirect, client_id: LINE_LOGIN_ID, client_secret: secret } }).getContentText());
  if (!tok.id_token) return { err: "token", detail: String(tok.error || "") + " " + String(tok.error_description || "").slice(0, 80) };
  const idt = JSON.parse(UF_.fetch("https://api.line.me/oauth2/v2.1/verify", { method: "post", muteHttpExceptions: true,
    payload: { id_token: tok.id_token, client_id: LINE_LOGIN_ID, nonce: st } }).getContentText());
  if (!idt.sub) return { err: "verify", detail: String(idt.error || "") + " " + String(idt.error_description || "").slice(0, 80) };
  return memberFromLine_(idt, tok.access_token);
}
// 用 LINE 身分（id_token 驗證結果＋access token）發會員權杖：OAuth 登入與 LIFF 共用
function memberFromLine_(idt, accessToken, frPre) {
  const fr = frPre || JSON.parse(UF_.fetch("https://api.line.me/friendship/v1/status", { muteHttpExceptions: true, headers: { Authorization: "Bearer " + accessToken } }).getContentText());
  const mt = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  const rec = { uid: idt.sub, name: idt.name || "", pic: idt.picture || "", friend: !!fr.friendFlag, at: accessToken, exp: Date.now() + 30 * 86400000 };
  const props = PROPS_();
  memSave_(hash_(mt), Object.assign({}, rec, { pic: "" })); lstep_("save");
  if (Math.random() < 0.2) try { // 同一個 LINE 只保留最新 3 組登入（12-31 加速：五次登入清一次即可）
    rowsBy_("msess", "uid", [rec.uid]).sort((a, b) => Number(b.exp) - Number(a.exp)).slice(3).forEach(x => remove_("msess", "id", String(x.id)));
  } catch (e) {}
  welcomePush_(rec); lstep_("wel");
  memberLog_(rec, true); lstep_("log");
  sysLog_(rec.name || "LINE 會員", "customer", "會員登入", (rec.name || "LINE 會員") + (rec.friend ? "・已加好友" : "・未加好友"), "");
  return { mt: mt, rec: rec };
}
// 12-31：會員工作階段存資料庫 msess（id＝權杖雜湊）；舊的還在指令碼屬性 MEM_ 的照樣讀得到（maint memMigrate 搬過去）
// 12-31 鍵值紀錄：資料庫 kv 表（沒接資料庫時退回指令碼屬性）。list 一次讀整張表再依前綴篩（一次 UrlFetch）
const KV_ = {
  get: k => SB_() ? ((rowsBy_("kv", "k", [k])[0] || {}).v ?? null) : PROPS_().getProperty(k),
  set: (k, v) => SB_() ? upsert_("kv", "k", { k: k, v: String(v) }) : PROPS_().setProperty(k, String(v)),
  del: k => SB_() ? remove_("kv", "k", k) : PROPS_().deleteProperty(k),
  list: pf => { if (!SB_()) { const a = PROPS_().getProperties(), o = {}; Object.keys(a).forEach(k => { if (k.indexOf(pf) === 0) o[k] = a[k]; }); return o; }
    const o = {}; rows_("kv").forEach(r => { if (String(r.k).indexOf(pf) === 0) o[String(r.k)] = String(r.v); }); return o; },
  // 跟指令碼屬性同名的介面：原本 PROPS_() 的地方直接換成 KV_
  getProperty: k => KV_.get(k), setProperty: (k, v) => KV_.set(k, v), deleteProperty: k => KV_.del(k), getProperties: () => KV_.list("")
};
function memSave_(h, rec) { if (SB_()) upsert_("msess", "id", { id: h, uid: String(rec.uid || ""), rec: JSON.stringify(rec), exp: String(rec.exp || 0) }); else PROPS_().setProperty("MEM_" + h, JSON.stringify(rec)); }
function memberOf_(mt) {
  if (!mt) return null;
  const p = PROPS_(), h = hash_(String(mt)), k = "MEM_" + h;
  let rec = json_(p.getProperty(k), null);
  if (!rec && SB_()) { const r = rowsBy_("msess", "id", [h])[0]; rec = r ? json_(r.rec, null) : null; }
  if (!rec || rec.exp < Date.now()) return null;
  if (!rec.pic) try { const mr = rowsBy_("members", "uid", [String(rec.uid)])[0]; if (mr) rec.pic = String(mr.pic || ""); } catch (e) {}
  if (!rec.friend) { // 剛加好友：重查一次（access token 有效 30 天）
    try { const fr = JSON.parse(UF_.fetch("https://api.line.me/friendship/v1/status", { muteHttpExceptions: true, headers: { Authorization: "Bearer " + rec.at } }).getContentText());
      if (fr.friendFlag) { rec.friend = true; memSave_(h, Object.assign({}, rec, { pic: "" })); p.deleteProperty(k); welcomePush_(rec); memberLog_(rec, false); } } catch (e) {}
  }
  return rec;
}
// 測試下單（2026-11-19 使用者要自己下單試流程）：後台帳號綁定的 LINE＝測試者，未開放下單時仍可下單，訂單備註自動標【測試單】
// 同一個 provider（赤貧軍團）下 LINE Login 與 Messaging API 的 userId 相同，所以「收訂單通知的 LINE」也算
function isTester_(uid) {
  if (!uid) return false;
  const u = users_();
  return Object.keys(u).some(k => u[k].lineUid === uid) || json_(PROPS_().getProperty("LINE_USERS"), []).some(x => x.id === uid);
}
function memberCheck_(mt, pre) {
  const m = pre || memberOf_(mt); // 2027-01-01 登入當下剛存好的工作階段直接帶進來，不再回資料庫讀一次
  if (!m) return { ok: true, member: null };
  const w = m.friend ? welcomeInfo_() : null;
  // 12-22：帶回自己的雲端購物車（30 天內），手機本機購物車不見時（清快取、換手機、換瀏覽器）可還原
  const cc = rows_("carts").find(x => String(x.uid) === m.uid), cart = cc && Date.now() - Number(cc.at) < 30 * 864e5 ? { at: Number(cc.at), items: json_(cc.items, []) } : null;
  return { ok: true, member: { name: m.name, pic: m.pic, friend: m.friend, tester: isTester_(m.uid), cart: cart,
    welcome: w ? (g => ({ code: w.code, used: welcomeUsed_(m.uid), label: w.label, minSpend: w.minSpend, expires: g.date, daysLeft: g.left, expired: g.expired }))(welcomeGrant_(m.uid, true)) : null } };
}
/* 入會禮期限：每位會員從「領取」起算 welcomeDays 天。領取時間存 WELCOMED_<uid 雜湊>＝JSON {t: 毫秒, uid, r: 已提醒}；
   舊資料只有 "1" 的，以會員名冊的加入時間為準。到期前 welcomeRemind 天推播提醒一次（remindWelcome_，型錄載入時最多每 6 小時檢查一次）。 */
function welcomeDays_() { return Math.max(1, Number(getSettings_().welcomeDays) || 30); }
function welcomeGrant_(uid, create) {
  const p = KV_, k = "WELCOMED_" + hash_(uid);
  let v = json_(p.get(k), null);
  if (v === 1 || (v && !v.t)) { // 舊格式
    const m = rows_("members").find(x => String(x.uid) === uid);
    const t = m ? Date.parse(String(m.firstAt).replace(" ", "T") + ":00+08:00") || Date.now() : Date.now();
    v = { t: t, uid: uid, r: 0 }; p.setProperty(k, JSON.stringify(v));
  }
  if (!v && create) { v = { t: Date.now(), uid: uid, r: 0 }; p.setProperty(k, JSON.stringify(v)); }
  if (!v) return { date: "", left: welcomeDays_(), expired: false };
  const end = v.t + welcomeDays_() * 86400000;
  return { date: Utilities.formatDate(new Date(end), "Asia/Taipei", "yyyy/MM/dd"), left: Math.max(0, Math.ceil((end - Date.now()) / 86400000)), expired: Date.now() > end, end: end };
}
function remindWelcome_() {
  if (quotaLow_()) return;
  const cache = CACHE_(); if (cache.get("wrem")) return; cache.put("wrem", "1", 21600);
  if (getSettings_().welcomeMsgOn !== "TRUE") return;
  const w = welcomeInfo_(); if (!w) return;
  const p = KV_, all = p.list("WELCOMED_"), before = Math.max(1, Number(getSettings_().welcomeRemind) || 3) * 86400000, now = Date.now();
  Object.keys(all).filter(k => k.indexOf("WELCOMED_") === 0).forEach(k => {
    const v = json_(all[k], null); if (!v || !v.t || !v.uid || v.r) return;
    const end = v.t + welcomeDays_() * 86400000;
    if (now < end - before || now > end || welcomeUsed_(v.uid)) return;
    v.r = 1; p.setProperty(k, JSON.stringify(v));
    lineApi_("message/push", { to: v.uid, messages: [{ type: "text", text: "【赤貧軍團】入會禮即將到期\n您的入會禮 " + w.label + " 將於 " + Utilities.formatDate(new Date(end), "Asia/Taipei", "yyyy/MM/dd") +
      " 到期，提醒您把握使用。\n折扣碼：" + w.code + (w.minSpend ? "\n使用條件：消費滿 $" + w.minSpend : "") + "\n\n立即選購：" + SHOP_PAGE }] });
  });
}
/* ── LINE 入會禮 ──
   設定 welcomeCode 指向折扣碼分頁的一組碼；這組碼只限「LINE 登入＋已加好友」的會員、每個 LINE 帳號限用一次（用訂單的 lineUid 判斷）。
   會員第一次確認是好友時，用官方帳號推播把折扣碼送到對方 LINE（WELCOMED_<uid 雜湊> 記錄已送過，不重送）。 */
function welcomeInfo_() {
  const wc = String(getSettings_().welcomeCode || "").trim().toUpperCase(); if (!wc) return null;
  const c = rows_("codes").map(code_).find(x => x.code.toUpperCase() === wc);
  if (!c || !c.active || (c.endAt && today_() > c.endAt)) return null;
  const off = 100 - c.value;
  return { code: c.code, minSpend: c.minSpend,
    label: c.type === "amount" ? "$" + c.value + " 購物金" : (off % 10 === 0 ? off / 10 : off) + " 折優惠券" };
}
function isWelcome_(codeStr) {
  const wc = String(getSettings_().welcomeCode || "").trim().toUpperCase();
  return !!wc && String(codeStr || "").trim().toUpperCase() === wc;
}
// 已用過＝有用這組碼的訂單，且不是已取消／付款失敗；待付款的單 3 天內算（ATM 繳費期限），逾期沒付就釋放
function welcomeUsed_(uid) {
  const wc = String(getSettings_().welcomeCode || "").trim().toUpperCase(); if (!wc || !uid) return false;
  const cutoff = Utilities.formatDate(new Date(Date.now() - 3 * 86400000), "Asia/Taipei", "yyyy-MM-dd HH:mm");
  return rows_("orders").some(o => String(o.lineUid) === uid && String(o.code).toUpperCase() === wc && String(o.status) !== "已取消" &&
    String(o.payStatus) !== "failed" && !(String(o.payStatus) === "awaiting" && String(o.createdAt) < cutoff));
}
function welcomePush_(rec) {
  try {
    const w = welcomeInfo_(); if (!w || !rec || !rec.uid || !rec.friend) return;
    const p = KV_, k = "WELCOMED_" + hash_(rec.uid);
    if (p.getProperty(k)) return;
    const g = welcomeGrant_(rec.uid, true);
    if (getSettings_().welcomeMsgOn === "TRUE") lineApi_("message/push", { to: rec.uid, messages: [{ type: "text", text:
      "【赤貧軍團】歡迎加入會員\n" + (rec.name ? rec.name + " 您好，" : "您好，") + "感謝您加入赤貧軍團會員。\n\n入會禮：" + w.label + "\n折扣碼：" + w.code +
      (w.minSpend ? "\n使用條件：消費滿 $" + w.minSpend : "") + "\n使用期限：" + g.date + " 前\n每位會員限用一次，結帳時輸入折扣碼即可折抵。\n\n" + SHOP_PAGE }] });
  } catch (e) {}
}
// 產生登入網址（含一次性 state／nonce）
function loginUrl_() {
  const state = Utilities.getUuid().replace(/-/g, ""), nonce = Utilities.getUuid().replace(/-/g, "");
  CACHE_().put("lls:" + state, nonce, 900);
  return "https://access.line.me/oauth2/v2.1/authorize?response_type=code&client_id=" + LINE_LOGIN_ID + "&redirect_uri=" + encodeURIComponent(LOGIN_SHOP) +
    "&state=" + state + "&scope=openid%20profile&nonce=" + nonce + "&bot_prompt=aggressive";
}


/* ───────────── 流量追蹤與儀表板（2026-11-08）─────────────
   前台 track.js 把事件批次送來（action:"track"）：view 瀏覽頁面／product 看商品／cart 加購物車／checkout 前往結帳／
   order 送出訂單／search 搜尋（n＝結果數）／video 看影片／login 按 LINE 登入。
   不存個資：vid＝瀏覽器隨機碼（localStorage）、sid＝工作階段（30 分鐘無動作換新）。自動化瀏覽器（navigator.webdriver）前台就不送。
   超過 TRAFFIC_KEEP_DAYS 的舊資料在寫入時順手刪掉，避免試算表越長越慢。 */
const TRAFFIC_TYPES = ["view", "product", "cart", "checkout", "order", "search", "video", "login", "cmp"];
const ts_ = d => Utilities.formatDate(d, "Asia/Taipei", "yyyy-MM-dd HH:mm:ss");
function track_(req) {
  const id = v => /^[a-z0-9]{8,40}$/.test(String(v || "")) ? String(v) : "";
  const vid = id(req.vid), sid = id(req.sid);
  if (!vid || !sid || !Array.isArray(req.ev)) return { ok: false };
  const cache = CACHE_(), rk = "trk:" + vid, n = Number(cache.get(rk) || 0);
  if (n > 120) return { ok: true }; // 同一訪客 10 分鐘內超過 120 批＝異常，丟掉
  cache.put(rk, String(n + 1), 600);
  const g = Number(cache.get("trk:all") || 0); if (g > 600) return { ok: true }; // 全站 10 分鐘 600 批上限（換訪客碼灌資料；12-03 由 3000 降，正常流量遠低於此）
  cache.put("trk:all", String(g + 1), 600);
  const clip = (v, k) => String(v == null ? "" : v).replace(/[\r\n\t]/g, " ").slice(0, k);
  const now = Date.now(), sent = Number(req.sent) || now;
  const rows = req.ev.slice(0, 20).filter(e => e && TRAFFIC_TYPES.indexOf(e.t) >= 0).map(e => {
    const at = Math.min(now, Math.max(now - 86400000, now - (sent - (Number(e.at) || sent))));
    return [ts_(new Date(at)), vid, sid, e.t, clip(e.page, 30), clip(e.pid, 30), clip(e.q, 40), String(Math.round(Number(e.n) || 0)),
            clip(req.src, 20), clip(req.ref, 60), clip(req.dev, 6), clip(req.os, 10)]; // 公式注入防護在 appendRows_（試算表模式）
  });
  if (!rows.length) return { ok: true };
  // 12-29 額度：影片爆紅，流量紀錄一批一次 UrlFetch 佔了一半額度 → 先存快取，滿 80 列或超過 3 分鐘才一次寫進資料庫
  const lock = LOCK_();
  if (!lock.tryLock(8000)) return { ok: true };
  try {
    const buf = json_(cache.get("trkbuf"), { at: now, rows: [] }); buf.rows = buf.rows.concat(rows);
    if (buf.rows.length >= 80 || now - (buf.at || now) > 180000) { trafficAppend_(buf.rows); cache.remove("trkbuf"); }
    else cache.put("trkbuf", JSON.stringify(buf), 900);
  } finally { lock.releaseLock(); }
  return { ok: true };
}
function memberLog_(rec, isLogin) {
  try {
    const now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm");
    const old = rows_("members").find(m => String(m.uid) === rec.uid);
    upsert_("members", "uid", { uid: rec.uid, name: rec.name || "", pic: rec.pic || "", friend: rec.friend ? "TRUE" : "FALSE",
      firstAt: old ? old.firstAt : now, lastAt: isLogin || !old ? now : old.lastAt, logins: String((old ? Number(old.logins) || 0 : 0) + (isLogin ? 1 : 0)) });
  } catch (e) {}
}
// 會員名冊上線前就登入過的人：從 MEM_ 權杖補進名冊（只補一次）
function backfillMembers_() {
  const p = PROPS_();
  if (p.getProperty("MEMBERS_BACKFILLED")) return;
  const all = p.getProperties(), seen = {};
  Object.keys(all).filter(k => k.indexOf("MEM_") === 0).forEach(k => {
    const r = json_(all[k], null); if (!r || !r.uid) return;
    if (!seen[r.uid] || r.exp > seen[r.uid].exp) seen[r.uid] = r;
  });
  Object.keys(seen).forEach(u => { const r = seen[u], at = Utilities.formatDate(new Date(r.exp - 30 * 86400000), "Asia/Taipei", "yyyy-MM-dd HH:mm");
    upsert_("members", "uid", { uid: u, name: r.name || "", pic: r.pic || "", friend: r.friend ? "TRUE" : "FALSE", firstAt: at, lastAt: at, logins: "1" }); });
  p.setProperty("MEMBERS_BACKFILLED", "1");
}
// 儀表板：所有彙總在後端算好，前端只畫圖。days＝1（今日）/7/30/90；同時算前一段同長度期間做比較。
function dashboard_(r) {
  backfillMembers_();
  const days = [1, 7, 30, 90].indexOf(Number(r.days)) >= 0 ? Number(r.days) : 7;
  const day0 = d => Utilities.formatDate(d, "Asia/Taipei", "yyyy-MM-dd");
  const today = day0(new Date());
  const from = day0(new Date(Date.now() - (days - 1) * 86400000)), prevFrom = day0(new Date(Date.now() - (2 * days - 1) * 86400000));
  // 流量：只讀需要的那一段（資料依時間排序，先讀 ts 欄找起點）
  const tw = trafficWindow_(prevFrom), total = tw.total;
  const ev = tw.ev.filter(o => o.vid.indexOf("pentest") !== 0); // 弱掃腳本（tools/pentest.py）的測試流量不算
  const cur = ev.filter(e => e.ts >= from), prev = ev.filter(e => e.ts < from);
  // 新訪客：全部資料裡第一次出現在本期間（只看保留期間內）
  const firstSeen = tw.firstSeen;
  const uniq = (list, k) => { const s = {}; list.forEach(e => s[e[k]] = 1); return Object.keys(s).length; };
  const cnt = (list, t) => list.filter(e => e.type === t).length;
  // 訂單（排除已取消）
  // 2027-01-01 使用者：預購款不算當天營業額、出貨才算 → 待到貨的預購單（preHold 1）不計入營業額，另回傳預收款
  const ords = rows_("orders").filter(o => String(o.status) !== "已取消").map(o => ({ at: String(o.createdAt), total: Number(o.total) || 0, paid: String(o.payStatus) === "paid" && String(o.preHold) !== "1", pre: String(o.preHold) === "1",
    items: json_(o.items, []), uid: String(o.lineUid || ""), code: String(o.code || "") }));
  const oCur = ords.filter(o => o.at.slice(0, 10) >= from), oPrev = ords.filter(o => o.at.slice(0, 10) >= prevFrom && o.at.slice(0, 10) < from);
  const paidRev = list => list.filter(o => o.paid).reduce((a, o) => a + o.total, 0);
  const mem = rows_("members");
  const kpi = list => {
    const sess = {}; list.forEach(e => { const s = sess[e.sid] || (sess[e.sid] = { n: 0, types: {} }); if (e.type === "view") s.n++; s.types[e.type] = 1; });
    const sids = Object.keys(sess), bounce = sids.filter(k => sess[k].n <= 1 && Object.keys(sess[k].types).length <= 1).length;
    return { visitors: uniq(list, "vid"), sessions: sids.length, views: cnt(list, "view"), productViews: cnt(list, "product"), carts: cnt(list, "cart"),
      bounce: sids.length ? Math.round(bounce / sids.length * 100) : 0, ppv: sids.length ? Math.round(cnt(list, "view") / sids.length * 10) / 10 : 0 };
  };
  const K = kpi(cur), P = kpi(prev);
  K.newVisitors = Object.keys(cur.reduce((s, e) => (s[e.vid] = 1, s), {})).filter(v => (firstSeen[v] || "") >= from).length;
  K.orders = oCur.length; K.paidOrders = oCur.filter(o => o.paid).length; K.revenue = paidRev(oCur); K.preIn = oCur.filter(o => o.pre).reduce((t, o) => t + o.total, 0); K.preN = oCur.filter(o => o.pre).length;
  K.aov = K.paidOrders ? Math.round(K.revenue / K.paidOrders) : 0; K.conv = K.visitors ? Math.round(K.orders / K.visitors * 1000) / 10 : 0;
  P.orders = oPrev.length; P.revenue = paidRev(oPrev); P.conv = P.visitors ? Math.round(P.orders / P.visitors * 1000) / 10 : 0;
  K.members = mem.length; K.newMembers = mem.filter(m => String(m.firstAt).slice(0, 10) >= from).length;
  P.newMembers = mem.filter(m => String(m.firstAt).slice(0, 10) >= prevFrom && String(m.firstAt).slice(0, 10) < from).length;
  K.friends = mem.filter(m => bool_(m.friend)).length;
  const nowTs = ts_(new Date(Date.now() - 5 * 60000));
  K.online = uniq(ev.filter(e => e.ts >= nowTs), "vid");
  // 回購：本期下單的會員中，之前也下過單的比例
  const buyers = {}; ords.forEach(o => { if (o.uid) (buyers[o.uid] = buyers[o.uid] || []).push(o.at); });
  const curBuyers = Object.keys(buyers).filter(u => buyers[u].some(a => a.slice(0, 10) >= from));
  K.repeat = curBuyers.length ? Math.round(curBuyers.filter(u => buyers[u].some(a => a.slice(0, 10) < from) || buyers[u].filter(a => a.slice(0, 10) >= from).length > 1).length / curBuyers.length * 100) : 0;
  // 每日走勢（今日＝每小時）
  const series = [];
  if (days === 1) {
    for (let h = 0; h < 24; h++) { const hh = (h < 10 ? "0" : "") + h, l = cur.filter(e => e.ts.slice(11, 13) === hh);
      series.push({ k: hh + ":00", visitors: uniq(l, "vid"), views: cnt(l, "view"), orders: oCur.filter(o => o.at.slice(11, 13) === hh).length, revenue: paidRev(oCur.filter(o => o.at.slice(11, 13) === hh)) }); }
  } else {
    for (let i = days - 1; i >= 0; i--) { const d = day0(new Date(Date.now() - i * 86400000)), l = cur.filter(e => e.ts.slice(0, 10) === d), od = oCur.filter(o => o.at.slice(0, 10) === d);
      series.push({ k: d.slice(5).replace("-", "/"), visitors: uniq(l, "vid"), views: cnt(l, "view"), orders: od.length, revenue: paidRev(od) }); }
  }
  // 來源、裝置、系統（以工作階段計）
  const bySess = (k) => { const first = {}; cur.forEach(e => { if (!first[e.sid]) first[e.sid] = e[k] || "其他"; }); const c = {}; Object.keys(first).forEach(s => c[first[s]] = (c[first[s]] || 0) + 1); return top_(c, 8); };
  // 熱門商品：瀏覽、加購物車、售出件數
  const prodName = {}; rows_("products").forEach(p => prodName[String(p.id)] = String(p.name));
  const pv = {}; const bump = (id, k, v) => { if (!id) return; const x = pv[id] || (pv[id] = { id: id, views: 0, carts: 0, sold: 0, rev: 0 }); x[k] += v; };
  cur.forEach(e => { if (e.type === "product") bump(e.pid, "views", 1); if (e.type === "cart") bump(e.pid, "carts", Number(e.n) || 1); });
  oCur.forEach(o => o.items.forEach(i => { bump(String(i.id), "sold", Number(i.qty) || 0); bump(String(i.id), "rev", Number(i.total) || 0); }));
  const products = Object.keys(pv).map(k => Object.assign(pv[k], { id: k, name: prodName[k] || k })).sort((a, b) => b.views + b.sold * 5 - (a.views + a.sold * 5)).slice(0, 60); // 12-06：前台可依瀏覽／售出／營收／加購率排序，多給一些
  // 搜尋關鍵字＋搜不到的字（找貨源的線索）
  const sq = {}, zero = {};
  // 熱門搜尋只算像關鍵字的：去掉公式／網址／程式符號與超長字串（12-01 弱掃測試的 =importxml 出現在熱門搜尋）
  const okQ = q => q.length <= 30 && !/^['=+\-@]|https?:|[<>{}()"\\]/.test(q);
  cur.filter(e => e.type === "search" && e.q && okQ(e.q.trim())).forEach(e => { const q = e.q.toLowerCase().trim(); sq[q] = (sq[q] || 0) + 1; if (e.n === "0") zero[q] = (zero[q] || 0) + 1; });
  // 轉換漏斗（以工作階段計）
  const st = {}; cur.forEach(e => (st[e.sid] = st[e.sid] || {})[e.type] = 1);
  const sv = Object.keys(st).map(k => st[k]);
  const funnel = [["進站", sv.length], ["看商品", sv.filter(x => x.product).length], ["加入購物車", sv.filter(x => x.cart).length], ["前往結帳", sv.filter(x => x.checkout).length], ["送出訂單", sv.filter(x => x.order).length]];
  // 星期 × 時段熱度（瀏覽次數）
  const heat = []; for (let i = 0; i < 7; i++) heat.push(new Array(24).fill(0));
  cur.filter(e => e.type === "view").forEach(e => { const dd = (new Date(Date.parse(e.ts.replace(" ", "T") + "+08:00") + 8 * 3600000)).getUTCDay(); heat[dd][Number(e.ts.slice(11, 13))]++; });
  const pages = {}; cur.filter(e => e.type === "view").forEach(e => pages[e.page] = (pages[e.page] || 0) + 1);
  const vids = {}; cur.filter(e => e.type === "video").forEach(e => vids[e.pid] = (vids[e.pid] || 0) + 1);
  const vName = {}; rows_("videos").forEach(v => vName[String(v.id)] = String(v.title || v.id));
  const latestMembers = mem.slice().sort((a, b) => String(b.firstAt).localeCompare(String(a.firstAt))).slice(0, 12)
    .map(m => ({ name: String(m.name), pic: String(m.pic), friend: bool_(m.friend), firstAt: String(m.firstAt), lastAt: String(m.lastAt), orders: (buyers[String(m.uid)] || []).length }));
  const welcome = String(getSettings_().welcomeCode || "").toUpperCase();
  return { days: days, from: from, to: today, kpi: K, prev: P, series: series, sources: bySess("src"), devices: bySess("dev"), os: bySess("os"),
    products: products, searches: top_(sq, 12), zero: top_(zero, 8), funnel: funnel, heat: heat, pages: top_(pages, 6),
    videos: top_(Object.keys(vids).reduce((o, k) => (o[vName[k] || k] = vids[k], o), {}), 6), members: latestMembers,
    welcomeUsed: welcome ? ords.filter(o => o.code.toUpperCase() === welcome).length : null, tracked: total, line: lineDash_(cur, from), fb: fbDash_(ev, from, prevFrom) };
}
function top_(obj, n) { return Object.keys(obj).map(k => [k, obj[k]]).sort((a, b) => b[1] - a[1]).slice(0, n); }


/* ───────────── 會員中心：訂單紀錄、積分、等級、優惠券（2026-11-08）─────────────
   積分不另開帳本，一律由訂單即時算：
     獲得＝已付款且未取消的訂單，(商品金額 − 折扣碼 − 積分折抵) ÷ pointRate 無條件捨去
     使用＝訂單的 pointsUsed（未取消、未付款失敗；待付款超過 3 天視為放棄，點數退回）
   訂單取消或付款失敗，獲得與使用的點數都自動還原，不必人工處理。
   等級依累積已付款消費（商品金額）：一般 → 銀卡 3,000 → 金卡 10,000 → 黑卡 30,000。 */
const TIERS = [["一般會員", 0], ["銀卡會員", 3000], ["金卡會員", 10000], ["黑卡會員", 30000]];
function pointCfg_() {
  const s = getSettings_();
  return { on: s.pointsOn !== "FALSE", rate: Math.max(1, Number(s.pointRate) || 100), maxPct: Math.max(0, Math.min(100, Number(s.pointMaxPct) || 50)) };
}
function orderLive_(o) {
  if (String(o.status) === "已取消" || String(o.payStatus) === "failed") return false;
  const cutoff = Utilities.formatDate(new Date(Date.now() - 3 * 86400000), "Asia/Taipei", "yyyy-MM-dd HH:mm");
  return !(String(o.payStatus) === "awaiting" && String(o.createdAt) < cutoff);
}
const goods_ = o => Math.max(0, (Number(o.subtotal) || 0) - (Number(o.bundleDiscount) || 0) - (Number(o.codeDiscount) || 0) - (Number(o.pointsUsed) || 0));
/* 點數效期（2026-11-10 使用者）：一年；只要有新增點數，全部點數的效期就從最新一次入帳日重新起算一年。
   依時間順序重算：入帳時若距上次入帳已超過一年，先前餘額歸零（已過期）；最後若距最近入帳超過一年，目前餘額也歸零。 */
const POINT_DAYS = 365;
function pointsOf_(uid, list) {
  const pc = pointCfg_(), t = v => Date.parse(String(v || "").replace(" ", "T") + ":00+08:00") || 0;
  const ev = []; let pending = 0, earned = 0, used = 0;
  (list || rows_("orders")).forEach(o => {
    // 推薦好友（12-03）：被推薦人的第一張單「已完成」時發放（refGrant_），點數記在那張訂單上：推薦人 refPts、被推薦人 refNewPts
    if (o.refAt && String(o.status) !== "已取消") { const ra = t(String(o.refAt).slice(0, 16)); // 推薦點數：完成後又取消（退貨）就不算（安全審查 2026-12-03）
      if (String(o.refBy) === uid && Number(o.refPts) > 0) { ev.push({ at: ra, d: Number(o.refPts), earn: true }); earned += Number(o.refPts); }
      if (String(o.lineUid) === uid && Number(o.refNewPts) > 0) { ev.push({ at: ra, d: Number(o.refNewPts), earn: true }); earned += Number(o.refNewPts); } }
    if (String(o.lineUid) !== uid || !orderLive_(o)) return;
    const pts = Math.floor(goods_(o) / pc.rate), u = Number(o.pointsUsed) || 0;
    if (u) { ev.push({ at: t(o.createdAt), d: -u }); used += u; }
    if (String(o.payStatus) === "paid") { ev.push({ at: t(o.paidAt || o.createdAt), d: pts, earn: true }); earned += pts; } else pending += pts;
  });
  ev.sort((a, b) => a.at - b.at);
  let bal = 0, last = 0, expired = 0;
  ev.forEach(e => {
    if (e.earn) { if (last && e.at - last > POINT_DAYS * 86400000) { expired += Math.max(0, bal); bal = 0; } last = e.at; }
    bal = Math.max(0, bal + e.d);
  });
  const exp = last ? last + POINT_DAYS * 86400000 : 0;
  if (exp && Date.now() > exp) { expired += bal; bal = 0; }
  return { earned: earned, used: used, pending: pending, balance: bal, expired: expired,
    expires: exp && bal ? Utilities.formatDate(new Date(exp), "Asia/Taipei", "yyyy/MM/dd") : "", expMs: exp };
}
// 點數到期前 30 天提醒一次（排程呼叫）；PTREM_<uid 雜湊>＝已提醒的到期日，續期後到期日變了會再提醒
function remindPoints_() {
  if (quotaLow_()) return;
  const all = rows_("orders"), uids = {}, p = PROPS_(), now = Date.now();
  all.forEach(o => { if (o.lineUid) uids[String(o.lineUid)] = 1; });
  Object.keys(uids).forEach(uid => {
    const pt = pointsOf_(uid, all); if (!pt.balance || !pt.expMs) return;
    if (pt.expMs - now > 30 * 86400000 || pt.expMs < now) return;
    const k = "PTREM_" + hash_(uid); if (p.getProperty(k) === pt.expires) return; p.setProperty(k, pt.expires);
    lineApi_("message/push", { to: uid, messages: [{ type: "text", text: "【赤貧軍團】點數即將到期\n您目前有 " + pt.balance + " 點（可折抵 $" + pt.balance + "），將於 " + pt.expires + " 到期。\n再次消費即可延長一年，歡迎選購：" + SHOP_PAGE }] });
  });
}
function memberCenter_(req) {
  const m = memberOf_(req.memberToken);
  if (!m) return { ok: false, error: "請先以 LINE 登入", needLogin: true };
  const all = rows_("orders"), mine = all.filter(o => String(o.lineUid) === m.uid).reverse();
  const pc = pointCfg_(), pts = pointsOf_(m.uid, all);
  const spend = mine.filter(o => String(o.payStatus) === "paid" && String(o.status) !== "已取消").reduce((a, o) => a + goods_(o), 0);
  let ti = 0; TIERS.forEach((t, i) => { if (spend >= t[1]) ti = i; });
  const next = TIERS[ti + 1];
  const rvd = reviewedOf_(m.uid);
  const orders = mine.slice(0, 50).map(o => ({ orderNo: String(o.orderNo), createdAt: String(o.createdAt), status: String(o.status), payStatus: String(o.payStatus),
    payMethod: String(o.payMethod || ""), shipMethod: String(o.shipMethod), address: String(o.address), total: Number(o.total) || 0, shipping: Number(o.shipping) || 0,
    codeDiscount: Number(o.codeDiscount) || 0, bundleDiscount: Number(o.bundleDiscount) || 0, pointsUsed: Number(o.pointsUsed) || 0, items: json_(o.items, []).map(i => Object.assign({ id: i.id, name: i.name, qty: i.qty, unit: i.unit, total: i.total }, i.pre ? { pre: true, eta: i.eta || "" } : {}, i.gift ? { gift: true } : {})), preHold: String(o.preHold || ""),
    earn: orderLive_(o) ? Math.floor(goods_(o) / pc.rate) : 0, vaBank: String(o.vaBank || ""), vaAccount: String(o.vaAccount || ""), vaExpire: String(o.vaExpire || ""),
    payRef: String(o.payRef || ""), ...(String(o.payStatus) !== "paid" && String(o.status) !== "已取消" ? offlinePay_(o) : {}),
    ...custNote_(o), tracking: json_(o.shipments, []).map(x => String(x.no)).join("、"), reviewed: (rv => json_(o.items, []).filter(i => rv[o.orderNo + "_" + i.id]).map(i => String(i.id)))(rvd) }));
  // 優惠券：入會禮（未用過）＋後台勾「會員中心顯示」且仍有效的折扣碼
  const d = today_(), coupons = [], w = welcomeInfo_();
  if (w && m.friend) { const g = welcomeGrant_(m.uid, true); coupons.push({ code: w.code, label: w.label, minSpend: w.minSpend, endAt: g.date.replace(/\//g, "-"), note: "入會禮・限用一次", used: welcomeUsed_(m.uid), expired: g.expired, daysLeft: g.left }); }
  rows_("codes").map(code_).filter(c => c.member && c.active && !isWelcome_(c.code) && !isBirthday_(c.code) && !(c.endAt && d > c.endAt) && !(c.limit > 0 && c.used >= c.limit)).forEach(c => {
    const off = 100 - c.value;
    coupons.push({ code: c.code, label: c.type === "amount" ? "折 $" + c.value : (off % 10 === 0 ? off / 10 : off) + " 折", minSpend: c.minSpend, startAt: c.startAt, endAt: c.endAt, note: c.note, used: false });
  });
  const bday = birthdayOf_(m.uid), bi = birthdayInfo_();
  if (bi && m.friend && bday && bday.slice(0, 2) === d.slice(5, 7)) coupons.unshift({ code: bi.code, label: bi.label, minSpend: bi.minSpend, endAt: d.slice(0, 8) + String(new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0).getDate()), note: "生日禮・生日當月限用一次", used: birthdayUsed_(m.uid) });
  return { ok: true, member: { name: m.name, pic: m.pic, friend: m.friend, birthday: bday, birthdayGift: !!bi }, orders: orders, points: Object.assign(pts, { rate: pc.rate, maxPct: pc.maxPct, on: pc.on }),
    tier: { name: TIERS[ti][0], level: ti, spend: spend, next: next ? next[0] : "", nextAt: next ? next[1] : 0 }, coupons: coupons,
    ref: refInfo_(m.uid, all) };
}


/* ───────────── 綠界物流：7-11 交貨便（UNIMARTC2C）／黑貓宅急便（TCAT）（2026-11-08）─────────────
   與金流同一組特店（ECPAY_MID/KEY/IV）；測試模式改用綠界公開的物流測試帳號（C2C 與宅配各一組）。
   流程：付款成功（或後台按「建立寄件單」）→ Express/Create，一個包裹一張單 → 存 shipments：
         [{id: AllPayLogisticsID, no: 交貨便代號／託運單號, vno: 驗證碼, sub, trade, at, st: 最新貨態}]
   列印：後台拿簽好章的表單，新分頁 POST 到綠界列印頁（綠界要求不要用 iframe）。
   貨態：綠界 POST 到 ?cb=logi（MD5 驗章）→ 更新 st；出貨／到店／取件時自動改訂單狀態並 LINE 通知客人。
   CheckMacValue 與金流同算法，只是雜湊用 MD5。 */
const LOGI_STAGE = { C2C: { mid: "2000933", key: "XBERn1YOvpM9nfZc", iv: "h1ONHk4P4yqbl5LK" }, HOME: { mid: "2000132", key: "5294y06JbISpM5x9", iv: "v77hoKGq4kWxNNIS" } }; // 綠界公開測試帳號
function logiCfg_(forceLive, kind, forceStage) {
  const s = getSettings_(), p = PROPS_();
  const stage = !!forceStage || (!forceLive && s.logiStage !== "FALSE");
  const t = LOGI_STAGE[kind === "HOME" ? "HOME" : "C2C"];
  const mid = stage ? t.mid : p.getProperty("ECPAY_MID") || "", key = stage ? t.key : p.getProperty("ECPAY_KEY") || "", iv = stage ? t.iv : p.getProperty("ECPAY_IV") || "";
  const sender = { name: String(s.senderName || "").trim(), phone: String(s.senderPhone || "").replace(/\D/g, ""), zip: String(s.senderZip || "").trim(), addr: String(s.senderAddr || "").trim() };
  const senderOk = !checkName_(sender.name) && /^09\d{8}$/.test(sender.phone) && /^\d{3,6}$/.test(sender.zip) && sender.addr.length >= 6;
  const on = s.logiOn === "TRUE" && !!(mid && key && iv) && senderOk;
  return { on: on, auto: on && s.logiAuto !== "FALSE", stage: stage, mid: mid, key: key, iv: iv, sender: sender, size: homeSpec_() || (/^000[1-4]$/.test(s.logiSize) ? s.logiSize : "0001"),
    host: stage ? "https://logistics-stage.ecpay.com.tw" : "https://logistics.ecpay.com.tw",
    public: { enabled: s.logiOn === "TRUE", stage: stage, auto: s.logiAuto !== "FALSE", senderOk: senderOk, keySet: !!p.getProperty("ECPAY_KEY") } };
}
function logiMac_(params, cfg) {
  const sorted = Object.keys(params).filter(k => k !== "CheckMacValue")
    .sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0).map(k => k + "=" + params[k]).join("&");
  const raw = dotNetEncode_("HashKey=" + cfg.key + "&" + sorted + "&HashIV=" + cfg.iv).toLowerCase();
  return Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, raw, Utilities.Charset.UTF_8).map(b => ((b + 256) % 256).toString(16).padStart(2, "0")).join("").toUpperCase();
}
function logiPost_(url, p) {
  return UF_.fetch(url, { method: "post", payload: p, muteHttpExceptions: true }).getContentText();
}
// 綠界品名不可有 ^ ' ` ! @ # % & * + \ " < > | _ [ ]，最多 50 字
const logiText_ = (t, n) => String(t || "").replace(/[\^'`!@#%&*+\\"<>|_\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const ISLAND_ZIP = /^(209|21[0-2]|88[0-5]|89[0-6])/;
function logiCreate_(orderNo, again) {
  const o = rows_("orders").find(x => String(x.orderNo) === orderNo); if (!o) throw new Error("查無訂單");
  const old = json_(o.shipments, []);
  if (old.length && !again) return old;
  const cvs = String(o.shipMethod) === SHIP_CVS, kind = cvs ? "C2C" : "HOME", cfg = logiCfg_(false, kind);
  if (!cfg.on) throw new Error("綠界物流尚未啟用或寄件人資料不完整（設定 → 物流）");
  const n = Math.max(1, Number(o.packages) || 1), items = json_(o.items, []);
  const amt = Math.max(1, Math.min(20000, Math.round(Number(o.total) / n)));
  const goods = logiText_(items.map(i => String(i.name).replace(/\s*[｜|]\s*/g, " ") + "x" + i.qty).join(" "), 25) || "RC 商品";
  const base = { MerchantID: cfg.mid, MerchantTradeDate: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm:ss"),
    GoodsAmount: String(amt), GoodsName: goods, SenderName: cfg.sender.name, SenderCellPhone: cfg.sender.phone,
    ReceiverName: String(o.name), ReceiverCellPhone: String(o.phone), ServerReplyURL: EXEC_URL + "?cb=logi", Remark: logiText_(orderNo, 60) };
  if (cvs) {
    const sid = (String(o.address).match(/店號\s*(\d{6})/) || [])[1];
    if (!sid) throw new Error("訂單沒有 7-11 店號，無法建立交貨便");
    Object.assign(base, { LogisticsType: "CVS", LogisticsSubType: "UNIMARTC2C", CollectionAmount: String(amt), IsCollection: "N", ReceiverStoreID: sid });
  } else {
    const m = String(o.address).match(/^(\d{3,6})(.+)$/);
    if (!m || m[2].length < 6) throw new Error("收件地址缺郵遞區號或太短");
    const city = a => a.replace(/^臺/, "台").slice(0, 3);
    const dist = ISLAND_ZIP.test(m[1]) ? "02" : city(m[2]) === city(cfg.sender.addr) ? "00" : "01";
    Object.assign(base, { LogisticsType: "HOME", LogisticsSubType: "TCAT", SenderZipCode: cfg.sender.zip, SenderAddress: cfg.sender.addr,
      ReceiverZipCode: m[1], ReceiverAddress: m[2].slice(0, 60), Temperature: "0001", Distance: dist, Specification: cfg.size, ScheduledPickupTime: "4", ScheduledDeliveryTime: "4" });
  }
  const list = again ? [] : old.slice();
  for (let i = list.length; i < n; i++) {
    const p = Object.assign({}, base, { MerchantTradeNo: ("L" + orderNo.replace(/\D/g, "") + i + Utilities.getUuid().replace(/\D/g, "")).slice(0, 20) });
    p.CheckMacValue = logiMac_(p, cfg);
    const res = logiPost_(cfg.host + "/Express/Create", p);
    if (res.indexOf("1|") !== 0) { if (list.length) break; throw new Error("綠界建單失敗：" + res.replace(/^0\|/, "").slice(0, 120)); }
    const r = {}; res.slice(2).split("&").forEach(kv => { const j = kv.indexOf("="); r[kv.slice(0, j)] = kv.slice(j + 1); });
    list.push({ id: r.AllPayLogisticsID, no: cvs ? r.CVSPaymentNo + (r.CVSValidationNo || "") : r.BookingNote, pno: r.CVSPaymentNo || "", vno: r.CVSValidationNo || "",
      sub: cvs ? "UNIMARTC2C" : "TCAT", trade: p.MerchantTradeNo, cost: logiFee_(cvs, cvs ? "" : base.Specification, !cvs && base.Distance === "02"), at: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm"), st: r.RtnMsg || "", stage: cfg.stage });
  }
  setOrderField_(orderNo, { shipments: JSON.stringify(list) });
  return list;
}
// 批次列印（2026-11-08：收到訂單自動建單，管理者一次印完）：同類（交貨便／黑貓）同環境的寄件單合併成一張表單
function logiPrintBatch_(orderNos) {
  const all = rows_("orders").filter(o => orderNos.indexOf(String(o.orderNo)) >= 0);
  const groups = {};
  all.forEach(o => json_(o.shipments, []).forEach(x => { const k = x.sub + (x.stage ? "_t" : ""); (groups[k] = groups[k] || []).push(x); }));
  return { forms: Object.keys(groups).map(k => { const list = groups[k], f = logiForm_(list); f.kind = list[0].sub === "UNIMARTC2C" ? "7-11 交貨便" : "黑貓宅急便"; f.count = list.length; return f; }) };
}
function logiForm_(list) {
  const cvs = list[0].sub === "UNIMARTC2C", cfg = logiCfg_(!list[0].stage, cvs ? "C2C" : "HOME", !!list[0].stage);
  const p = { MerchantID: cfg.mid, AllPayLogisticsID: list.map(x => x.id).join(",") };
  if (cvs) { p.CVSPaymentNo = list.map(x => x.pno).join(","); p.CVSValidationNo = list.map(x => x.vno).join(","); }
  p.CheckMacValue = logiMac_(p, cfg);
  return { url: cfg.host + (cvs ? "/Express/PrintUniMartC2COrderInfo" : "/helper/printTradeDocument"), fields: p };
}
function logiPrint_(orderNo) {
  const o = rows_("orders").find(x => String(x.orderNo) === orderNo); if (!o) throw new Error("查無訂單");
  const list = json_(o.shipments, []); if (!list.length) throw new Error("尚未建立寄件單");
  return logiForm_(list);
  const cvs = list[0].sub === "UNIMARTC2C", cfg = logiCfg_(!list[0].stage, cvs ? "C2C" : "HOME", !!list[0].stage); // 依建單當時是測試或正式
  const p = { MerchantID: cfg.mid, AllPayLogisticsID: list.map(x => x.id).join(",") };
  if (cvs) { p.CVSPaymentNo = list.map(x => x.pno).join(","); p.CVSValidationNo = list.map(x => x.vno).join(","); }
  p.CheckMacValue = logiMac_(p, cfg);
  return { url: cfg.host + (cvs ? "/Express/PrintUniMartC2COrderInfo" : "/helper/printTradeDocument"), fields: p };
}
// 綠界貨態通知：驗章（依 MerchantID 判斷是正式或測試帳號）→ 更新 st；出貨／到店／取件時改訂單狀態並通知客人
function logiReply_(q) {
  const text = t => ContentService.createTextOutput(t);
  const p = Object.assign({}, q); delete p.cb;
  // 安全審查 2026-12-03：測試帳號的金鑰是綠界公開的 → 只有後台開著「物流測試模式」才接受；金鑰空白（未設定）不可驗章；
  // 物流單號必填，且只對綠界建的寄件單（UNIMARTC2C／TCAT），手動填的賣貨便代碼（id 空白）不會被對到
  if (getSettings_().logiOn !== "TRUE") return text("0|CheckMacValue Error"); // 綠界物流停用（2026-11-19 起）時不收任何貨態回呼
  const stageOk = getSettings_().logiStage !== "FALSE";
  const cand = [logiCfg_(true)].concat(stageOk ? [logiCfg_(false, "C2C", true), logiCfg_(false, "HOME", true)] : [])
    .find(c => c.mid && c.key && c.iv && c.mid === String(p.MerchantID));
  if (!cand || String(p.CheckMacValue || "").toUpperCase() !== logiMac_(p, cand)) return text("0|CheckMacValue Error");
  const lid = String(p.AllPayLogisticsID || ""); if (!lid) return text("1|OK");
  const ecShip = s => String(s.id) === lid && /^(UNIMARTC2C|TCAT)$/.test(String(s.sub || ""));
  const all = rows_("orders"), o = all.find(x => json_(x.shipments, []).some(ecShip));
  if (!o) return text("1|OK");
  const list = json_(o.shipments, []), sh = list.find(ecShip);
  const msg = String(p.RtnMsg || ""); sh.st = msg; sh.code = String(p.RtnCode || ""); sh.upd = String(p.UpdateStatusDate || "");
  try { appendRows_("logilog", [[ts_(new Date()), String(o.orderNo), String(sh.id), sh.code, msg]]); } catch (e) {}
  const upd = { shipments: JSON.stringify(list) };
  // 綠界沒有公開完整貨態代碼表（各處說法矛盾），以訊息文字判斷；原始回報都記在「物流紀錄」分頁供核對
  const back = /退|拒收|未取|逾期|異常|遺失|取消|閉店|無法/.test(msg);
  const done = !back && /(成功|已)取(件|貨)|取(件|貨)成功|到店取(件|貨)|順利送達|配達完成|已配達(?!.*門市)|簽收/.test(msg);
  const arrived = !back && !done && /取貨門市|取件門市|送達門市|到達門市|抵達門市|已到店|配達.*門市/.test(msg);
  const shipped = !back && !done && !arrived && /寄件|收件|配送中|出貨|轉運|集貨|出庫|物流中心|運送中/.test(msg);
  const st = String(o.status), uid = String(o.lineUid || "");
  const push = t => { if (uid) lineApi_("message/push", { to: uid, messages: [{ type: "text", text: t }] }); };
  if (done && st !== "已完成" && st !== "已取消") upd.status = "已完成";
  if ((shipped || arrived) && (st === "新訂單" || st === "已確認")) upd.status = "已出貨";
  setOrderField_(String(o.orderNo), upd);
  try {
    const key = "LGN_" + sh.id + "_" + (done ? "d" : arrived ? "a" : shipped ? "s" : back ? "b" + hash_(msg).slice(0, 6) : "");
    if (shipped || arrived || done || back) sysLog_("綠界物流", "system", "物流狀態", o.orderNo + "・" + msg, String(o.orderNo));
    if (back && !PROPS_().getProperty(key)) { // 退件、門市閉店等異常：通知管理者處理
      PROPS_().setProperty(key, String(Date.now()));
      appPush_("logi", "物流異常", o.orderNo + "・" + String(msg).slice(0, 80), "admin.html#order=" + o.orderNo);
      linePush_("【赤貧軍團】物流異常通知\n訂單編號：" + o.orderNo + "\n物流狀態：" + msg + "\n物流單號：" + sh.no + "\n請盡速處理：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo, "logi");
    }
    const pp = PROPS_();
    if ((shipped || arrived || done) && !pp.getProperty(key)) {
      pp.setProperty(key, String(Date.now()));
      const cvs = sh.sub === "UNIMARTC2C";
      if (shipped) push("【赤貧軍團】出貨通知\n訂單編號：" + o.orderNo + "\n您訂購的商品已寄出。\n" + (cvs ? "7-11 交貨便代號：" : "黑貓宅急便託運單號：") + sh.no + (cvs ? "\n商品送達取貨門市後，將再次通知您。" : "\n可至黑貓宅急便官網查詢配送進度。"));
      if (arrived && getSettings_().arriveNoticeOn === "TRUE") push("【赤貧軍團】到店通知\n訂單編號：" + o.orderNo + "\n商品已送達取貨門市：" + String(o.address).replace(/門市門市/, "門市").replace(/（店號.*?）/, "") + "\n請於 7 日內攜帶身分證件至門市取貨。");
      if (done && !reviewInvite_(o)) push("【赤貧軍團】取件完成\n訂單編號：" + o.orderNo + "\n感謝您的訂購，期待再次為您服務。");
    }
  } catch (e) {}
  return text("1|OK");
}
function shipLines_(o) {
  const list = json_(o.shipments, []); if (!list.length) return "";
  const cvs = list[0].sub === "UNIMARTC2C" || list[0].sub === "MYSHIP";
  return (list[0].sub === "MYSHIP" ? "賣貨便寄件代碼：" : cvs ? "交貨便代號：" : "黑貓託運單號：") + list.map(s => s.no).join("、") + (list[0].stage ? "（測試）" : "");
}

/* ───────────── 賣貨便自動取號（2026-11-30）─────────────
   賣貨便沒有對外 API，但後台有官方「訂單匯入」（店取＋取貨付款）。使用者 Mac 上的 ~/myship-bot 每幾分鐘：
     pending → 把待取號的 7-11 單填進官方範例檔匯入、取號 → done 寫回寄件代碼（訂單改已確認＝待寄件，LINE 通知管理者）
     state   → 同步賣貨便貨態（已寄件／已送達／已取件／取消退回），通知客人
     fail    → 匯入或取號失敗，通知管理者改用手動
   金鑰只存在 Mac 的 ~/myship-bot/.key，這裡只放 SHA-256（公開 repo 也無法反推）。
   注意：賣貨便取號後不能取消，4 天內沒寄出會自動取消；客人在賣場取消的單，不寄就好。 */
const MYSHIP_KEY_HASH = "fcd2566c4655f9f95aafc658452f78083a3f240a5e821d5b58955c574284a371";
// 賣貨便待取號清單（12-06 抽出，離線測試可直接驗；條件不變）
// 12-28 使用者：沒單時取號也在燒額度 → 訂單表有寫入才標記 msDirty（dbFlush_）；沒標記且 30 分鐘內完整查過、當時是空的 → 直接回空，不讀訂單
function msQuiet_(t) { if (!SB_()) return false; const c = CacheService.getScriptCache(); return !c.get("msDirty" + t) && !!c.get("msFull" + t); } // t＝C 賣貨便／P 郵局
function msBegin_(t) { if (SB_()) CacheService.getScriptCache().remove("msDirty" + t); } // 先清記號再讀：讀的期間有新訂單寫入會重新標記
function msDone_(t, empty) { if (!SB_()) return; const c = CacheService.getScriptCache(); if (empty) c.put("msFull" + t, "1", 1800); else c.remove("msFull" + t); }
let SHIP_DEFER_ = false; // 有指定出貨日還沒到的單：不可標「空」（否則到日子沒有寫入就一直不取號）
const shipDue_ = o => { const d = String(o.shipAfter || ""); if (!d) return true; const ok = d <= Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"); if (!ok) SHIP_DEFER_ = true; return ok; };
function myshipPending_() { if (msQuiet_("C")) return []; msBegin_("C"); SHIP_DEFER_ = false; const L = myshipPending0_(); msDone_("C", !L.length && !SHIP_DEFER_); return L; }
function myshipPending0_() {
  const p = PROPS_(), since = Date.now() - 10 * 86400000;
  // 預購單（preHold＝1）等到貨才取號：賣貨便取號後 4 天沒寄就自動取消，不能先取號；到貨（preRelease_）後以到貨時間 preAt 起算
  return rows_("orders").filter(o => String(o.shipMethod) === SHIP_CVS && String(o.payMethod) === "COD" && String(o.status) === "新訂單" && !String(o.preHold || "") &&
    !json_(o.shipments, []).length && String(o.note || "").indexOf("【測試單】") < 0 && Number(p.getProperty("MSF_" + o.orderNo) || 0) < 3 && shipDue_(o) &&
    (String(o.shipAfter || "") || (Date.parse(String(o.preAt || o.createdAt).replace(" ", "T").slice(0, 16) + ":00+08:00") || 0) > since));
}
/* 郵局自動取號（12-23 使用者：郵局也要自動取號，跟賣貨便放在一起）：同一台 Mac 的取號程式操作 EZPost 郵寄便「單筆寄件」。
   先匯款的單＝標記已付款後才取號（沒付錢不建單）；郵局貨到付款要寄件人的郵局帳戶（POST_COD_ACCT，未設定前 homeCod 關閉）。
   託運單只保留 30 天（EZPost 規定），所以寄件期限＝取號後 30 天。 */
function postPending_() { if (msQuiet_("P")) return []; msBegin_("P"); SHIP_DEFER_ = false; const L = postPending0_(); msDone_("P", !L.length && !SHIP_DEFER_); return L; }
function postPending0_() {
  const p = PROPS_(), since = Date.now() - 10 * 86400000, acct = p.getProperty("POST_COD_ACCT") || "";
  return rows_("orders").filter(o => String(o.shipMethod) === SHIP_HOME && /^(新訂單|已確認)$/.test(String(o.status)) && !String(o.preHold || "") &&
    postNeed_(o) > 0 && String(o.note || "").indexOf("【測試單】") < 0 && Number(p.getProperty("MSF_" + o.orderNo) || 0) < 3 && shipDue_(o) &&
    ((String(o.payMethod) === "Transfer" && String(o.payStatus) === "paid") || (String(o.payMethod) === "COD" && acct)) &&
    (Date.parse(String(o.preAt || o.createdAt).replace(" ", "T").slice(0, 16) + ":00+08:00") || 0) > since);
}
// 一張郵局單要建幾個包裹（12-23 使用者：1/18 拖車頭跟拖板要分開寄）：packages（下單時依 homePer 算好）扣掉已取號的；手動填過其他寄件代碼就不再自動建
function postNeed_(o) { const sh = json_(o.shipments, []); if (sh.some(x => x.sub !== "POST")) return 0; return Math.max(1, Number(o.packages) || 1) - sh.length; }
function postOrder_(o) {
  const m = String(o.address || "").match(/^(\d{3})?\s*(.{2}[縣市])(.*)$/) || [], items = json_(o.items, []);
  const ids = items.map(i => String(i.id || "").replace(/~\d$/, "")), prods = {}; rowsBy_("products", "id", ids).forEach(r => prods[String(r.id)] = r);
  const kg = items.reduce((a, i) => a + (Number((prods[String(i.id)] || {}).weight) || 0) * (Number(i.qty) || 0), 0);
  const cod = String(o.payMethod) === "COD";
  const pk = Math.max(1, Number(o.packages) || 1);
  return { orderNo: String(o.orderNo), name: String(o.name), phone: String(o.phone), zip: m[1] || "", city: (m[2] || "").replace(/^台/, "臺"), rest: (m[3] || String(o.address)).trim(),
    packages: pk, have: json_(o.shipments, []).length, weight: Math.max(1, Math.min(20, Math.ceil(kg / pk || 3))), cod: cod ? Number(o.total) : 0, codAcct: cod ? PROPS_().getProperty("POST_COD_ACCT") || "" : "", codName: cod ? PROPS_().getProperty("POST_COD_NAME") || "" : "" };
}
// 12-25 使用者：老闆在自己地方，用他 Windows 電腦接的感熱機自動印。印單小程式用「專用金鑰」只能拿老闆的列印工作、回報結果，做不了別的事
// （跟取號電腦的 Mac 金鑰分開，老闆電腦外流也動不到賣場）。工作由老闆帳號在後台送：瀏覽器裁好寄件單 → TSPL → 壓縮，內容放快取 6 小時
function station_(req) {
  const p = PROPS_(), h = p.getProperty("STATION_B_KEY");
  if (!h || hash_(String(req.key || "")) !== h) return { ok: false, error: "auth" };
  p.setProperty("STATION_B", JSON.stringify({ at: Date.now(), ok: !!req.ok, msg: String(req.msg || "").slice(0, 80), host: String(req.host || "").slice(0, 60) }));
  const q = json_(p.getProperty("STATIONQ_B"), []);
  if (req.op === "pull") { const c = CACHE_(); return { ok: true, jobs: q.slice(0, 3).map(j => ({ id: j.id, data: c.get("sb:" + j.id) || "" })) }; }
  if (req.op === "done") {
    const id = String(req.id || ""), j = q.find(x => x.id === id);
    p.setProperty("STATIONQ_B", JSON.stringify(q.filter(x => x.id !== id)));
    if (j && j.orderNo) {
      const o = rowsBy_("orders", "orderNo", [j.orderNo])[0];
      if (o && req.ok) { const list = json_(o.shipments, []), at = ts_(new Date()); list.forEach(x => { if ((j.nos || []).indexOf(x.no) >= 0) x.printedAt = at; }); setOrderField_(j.orderNo, { shipments: JSON.stringify(list) }); }
      sysLog_("老闆的感熱機", "system", req.ok ? "列印寄件單" : "列印寄件單失敗", j.orderNo + (req.ok ? "・" + (j.nos || []).length + " 張" : "・" + String(req.msg || "").slice(0, 100)), j.orderNo);
    }
    return { ok: true };
  }
  return { ok: true };
}
function stationOnline_() { const s = json_(PROPS_().getProperty("STATION_B"), null); return s && s.ok && Date.now() - s.at < 90000 ? s : null; }
function myship_(req) {
  const hex = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(req.key || ""), Utilities.Charset.UTF_8)
    .map(b => ("0" + (b & 255).toString(16)).slice(-2)).join("");
  if (hex !== MYSHIP_KEY_HASH) return { ok: false, error: "auth" };
  const p = PROPS_();
  // 換電腦（12-14 使用者：一鍵搬家）：同時只能一台取號。新電腦以 takeover 接手 → 記 MYSHIP_HOST；
  // 其他電腦之後的請求一律回 handoff，bot 收到就自行停用（不會兩台重複取號）。maint 是維運工具，不受限。
  if (req.op !== "maint") {
    const host = String(req.host || "").slice(0, 80), owner = p.getProperty("MYSHIP_HOST") || "";
    if (req.takeover && host) {
      if (owner !== host) { p.setProperty("MYSHIP_HOST", host); try { linePush_("【赤貧軍團】賣貨便自動取號已改由這台電腦負責\n" + host + (owner ? "\n原本那台（" + owner + "）會自動停用。" : "")); } catch (e) {} }
    } else if (owner && host !== owner) return { ok: false, error: "handoff", owner: owner };
  }
  p.setProperty("MYSHIP_SEEN", String(Date.now()));
  const find = no => rowsBy_("orders", "orderNo", [String(no || "")])[0];
  if (req.op === "postPending") return { ok: true, orders: postPending_().map(postOrder_), ezWant: !!CACHE_().get("ezwant") };
  // 12-28 使用者：郵局 EZPost 半自動登入 —— 驗證碼只能人看：取號電腦填好帳密後把驗證碼圖傳上來（ezCap），後台／App 顯示給店長輸入（admin_ezLogin），
  //   取號電腦每 4 秒來拿（ezCapPoll），送出後回報結果（ezCapDone）。圖與碼只放快取（10 分鐘／5 分鐘），不落資料庫
  if (req.op === "ezCap") {
    const ck = CACHE_(), png = String(req.png || ""); if (!/^[A-Za-z0-9+/=]{100,90000}$/.test(png)) return { ok: false, error: "驗證碼圖片格式不符" };
    ck.put("ezcap", JSON.stringify({ png: png, at: Date.now(), err: String(req.err || "").slice(0, 80), n: Number(req.n) || 0 }), 600); ck.remove("ezcode"); ck.remove("ezrefresh"); ck.remove("ezwant");
    if (!ck.get("ezcapPush")) { ck.put("ezcapPush", "1", 1800); appPush_("alert", "郵局需要登入", (Number(req.n) ? "有 " + Number(req.n) + " 張郵局訂單等待取號・" : "") + "點這裡輸入驗證碼，系統自動登入", "admin.html#ezlogin"); }
    return { ok: true };
  }
  if (req.op === "ezCapPoll") { const ck = CACHE_(), c = ck.get("ezcode"); if (c) { ck.remove("ezcode"); return { ok: true, code: c }; } if (ck.get("ezrefresh")) { ck.remove("ezrefresh"); return { ok: true, refresh: true }; } return { ok: true }; }
  if (req.op === "ezCapDone") { const ck = CACHE_(), cur = json_(ck.get("ezcap"), {}); ck.put("ezcap", JSON.stringify({ at: Date.now(), done: true, ok: !!req.ok, err: String(req.msg || "").slice(0, 80), n: cur.n || 0 }), 600); ck.remove("ezcapPush"); return { ok: true }; }
  if (req.op === "pending") {
    const list = myshipPending_(), pw = PROPS_().getProperty("PRINTER_OFF") ? 0 : Date.now(); // 12-29：感熱機需要才開 → 取號程式每 5 分鐘順便看要不要啟動／關閉列印程式（開啟 3 小時後自動關）
    return { ok: true, printerOn: pw > 0 && Date.now() - pw < 3 * 3600000, orders: list.map(o => {
      const f = Object.fromEntries(shipFields_(o)), ship = Math.min(100, Math.max(0, Number(o.shipping) || 0));
      const goods = json_(o.items, []).map(i => (String(i.name).replace(/\s*[｜|]\s*/g, " ") || i.name) + "×" + i.qty).join("、");
      // 賣貨便會擋「違規字」（12-01 完整車名被退：名稱含有違規字），所以只送訂單編號＋件數；完整品名在 LINE 通知與後台
      const qty = json_(o.items, []).reduce((a, i) => a + (Number(i.qty) || 0), 0);
      return { orderNo: String(o.orderNo), name: String(o.name), phone: String(o.phone), store: f["門市店號"], goods: o.orderNo + " 共" + qty + "件",
        amount: Number(o.total) - ship, ship: ship, date: String(o.createdAt).slice(0, 10).replace(/-/g, "/") };
    }) };
  }
  // 維運通道（12-03）：Apps Script 每個專案只能留 200 個版本，過去每次「暫時 op」要部署兩次很快就滿。
  // 改成固定的維運 op（同一把 Mac 金鑰保護，金鑰只在這台 Mac），不再為了單次作業改程式碼部署。
  if (req.op === "maint") {
    const me = { user: "maint", role: "owner" }, act = String(req.act || "");
    const ALLOW = ["admin_orderStatus", "admin_saveProduct", "admin_purchases", "admin_savePurchase", "admin_orders", "admin_expenses", "admin_myshipLabel", "admin_infra", "admin_pushMembers"];
    if (ALLOW.indexOf(act) >= 0) { const r = ADMIN[act](Object.assign({}, req.args || {}, { me: me })); dropCatalog_(); return Object.assign({ ok: true }, r || {}); }
    if (act === "dropCatalog") { dropCatalog_(); return { ok: true }; }
    if (act === "health") return { ok: true, items: health_() }; // 12-23 系統狀態燈號（唯讀）
    // 12-23 版面檢查用（使用者：手機版面都幫我檢查一下）：發一組 1 小時就失效的管理者登入，給這台 Mac 的無頭瀏覽器截圖用。
    // 同一把 Mac 金鑰本來就能做 maint 的寫入操作，權限沒有擴大；不放快取（過期即失效），只用來瀏覽、不做修改
    if (act === "qaToken") { const u = Object.keys(users_()).find(k => users_()[k].role === "owner"); if (!u) return { ok: false, error: "no owner" };
      const t = Utilities.getUuid() + Utilities.getUuid(); p.setProperty("SESS_" + hash_(t), (Date.now() + 3600000) + "|" + u); return { ok: true, token: t }; }
    if (act === "reqStats") return { ok: true, stats: reqStats_() };
    if (act === "ufReset") { const c = CacheService.getScriptCache(), k = "uf:" + Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd"); c.put(k + ":before", String(c.get(k) || 0), 172800); c.put(k, "0", 172800); c.remove(k + ":warn"); c.remove("quotaOut"); return { ok: true }; } // 12-30：Google 額度重置時把我方計數歸零（停擺期間的失敗嘗試也被算進去）
    if (act === "digestNow") return { ok: true, n: digestFlush_(true) };
    if (act === "driveCheck") { try { const f = DriveApp.getFolderById(PROPS_().getProperty("MEDIA_FOLDER")); const t = f.createFile(Utilities.newBlob("ok", "text/plain", "drivecheck.txt")); t.setTrashed(true); return { ok: true, folder: f.getName() }; } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 120) }; } }
    if (act === "lineWebhook") { const tk = PROPS_().getProperty("LINE_TOKEN"); const h = { Authorization: "Bearer " + tk };
      if (req.set) { const r = UrlFetchApp.fetch("https://api.line.me/v2/bot/channel/webhook/endpoint", { method: "put", contentType: "application/json", headers: h, payload: JSON.stringify({ endpoint: String(req.set) }), muteHttpExceptions: true }); return { ok: r.getResponseCode() === 200, code: r.getResponseCode() }; }
      if (req.test) { const r = UrlFetchApp.fetch("https://api.line.me/v2/bot/channel/webhook/test", { method: "post", contentType: "application/json", headers: h, payload: "{}", muteHttpExceptions: true }); return { ok: true, res: r.getContentText().slice(0, 200) }; }
      const r = UrlFetchApp.fetch("https://api.line.me/v2/bot/channel/webhook/endpoint", { headers: h, muteHttpExceptions: true }); return { ok: true, res: r.getContentText().slice(0, 300) }; }
    // 12-30 指令碼屬性總量上限 500KB 爆了（MEM_ 會員登入 378KB）→ 清掉過期／同一會員多餘的登入、30 天前的物流去重紀錄
    if (act === "propsPrune") { const pp = PROPS_(), all = pp.getProperties(), now = Date.now(), del = []; const byU = {};
      Object.keys(all).forEach(k => { if (k.indexOf("MEM_") === 0) { const v = json_(all[k], null); if (!v || !v.exp || v.exp < now) del.push(k); else (byU[v.uid] = byU[v.uid] || []).push({ k: k, exp: v.exp }); }
        else if (k.indexOf("LGN_") === 0 && now - Number(all[k]) > 30 * 864e5) del.push(k); });
      Object.keys(byU).forEach(u => byU[u].sort((a, b) => b.exp - a.exp).slice(2).forEach(x => del.push(x.k)));
      del.forEach(k => pp.deleteProperty(k));
      const slim = {}; Object.keys(all).forEach(k => { if (k.indexOf("MEM_") !== 0 || del.indexOf(k) >= 0) return; const v = json_(all[k], null); if (v && v.pic) { v.pic = ""; slim[k] = JSON.stringify(v); } });
      if (Object.keys(slim).length) pp.setProperties(slim, false); const left = pp.getProperties(); return { ok: true, deleted: del.length, n: Object.keys(left).length, bytes: Object.keys(left).reduce((a, k) => a + k.length + left[k].length, 0) }; }
    if (act === "lineProfiles") { const out = {}; (req.uids || []).slice(0, 80).forEach(u => { if (!/^U[0-9a-f]{32}$/.test(String(u))) return; const r = lineApi_("profile/" + u); out[u] = r ? r.getResponseCode() : 0; }); return { ok: true, codes: out }; } // 12-30：查哪些客人封鎖了官方帳號（404）
    if (act === "lineErrs") return { ok: true, errs: json_(CacheService.getScriptCache().get("LLERR"), []) };
    // 12-31 設定空間用量（只回前綴的筆數與大小，不回內容）
    if (act === "propsTop") { const all = PROPS_().getProperties(), T = {}; Object.keys(all).forEach(k => { const pf = (k.match(/^[A-Za-z]+_?/) || [k])[0]; T[pf] = T[pf] || [0, 0]; T[pf][0]++; T[pf][1] += k.length + String(all[k]).length; });
      return { ok: true, top: Object.keys(T).map(k => [k, T[k][0], T[k][1]]).sort((a, b) => b[2] - a[2]).slice(0, 15) }; }
    // 舊的 MEM_ 會員工作階段搬到資料庫 msess 後刪除（只搬未過期的）；del＝已確定在 msess 有副本（12-30 搬過），只刪不搬（每筆 upsert 都吃一次 UrlFetch）
    if (act === "memMove") { const pp = PROPS_(), all = pp.getProperties(); let mv = 0, del = 0; Object.keys(all).filter(k => /^MEM_/.test(k)).slice(0, Number(req.n) || 400).forEach(k => { const rec = json_(all[k], null);
        if (!req.del && rec && rec.exp > Date.now() && SB_()) { upsert_("msess", "id", { id: k.slice(4), uid: String(rec.uid || ""), rec: JSON.stringify(Object.assign({}, rec, { pic: "" })), exp: String(rec.exp || 0) }); mv++; } pp.deleteProperty(k); del++; });
      return { ok: true, moved: mv, deleted: del }; }
    // 12-31 把指令碼屬性裡的 WELCOMED_／FOL_ 一次搬到資料庫 kv（批次寫入一次 UrlFetch），寫入成功才刪屬性
    // 2027-01-01 後台登入搬到資料庫（兩個後端共用）：把本專案還有效的 SESS_ 複製進 kv（已有的不覆蓋）
    if (act === "sessMove") { const all = PROPS_().getProperties(), now = Date.now(), rows = Object.keys(all).filter(k => /^SESS_[^R]/.test(k) && k.indexOf("SESS_REVOKED_") < 0 && Number(String(all[k]).split("|")[0]) > now).map(k => ({ k: k, v: String(all[k]) }));
      if (rows.length && SB_()) { sb_("post", "kv?on_conflict=k", rows, "resolution=ignore-duplicates,return=minimal"); dbFlush_("kv"); } return { ok: true, moved: rows.length }; }
    // 2027-01-01 使用者：待確認的預購到貨單重新傳一次 LINE 確認卡（12-31 切換後端時可能沒送到）；確認期限從重傳時重新起算
    if (act === "preResend") { const out = []; rows_("orders").filter(o => String(o.preHold) === "2" && String(o.status) !== "已取消").forEach(o => {
        const ok = o.lineUid ? pushTo_(String(o.lineUid), [preConfirmFlex_(o)]) : false; if (ok) { setOrderField_(String(o.orderNo), { preAt: ts_(new Date()) }); PROPS_().deleteProperty("PCR_" + o.orderNo); }
        out.push(o.orderNo + " " + o.name + (ok ? " 已送達" : o.lineUid ? " 傳送失敗" : " 沒有 LINE")); });
      return { ok: true, res: out }; }
    // 2027-01-01 依 LINE 名稱找好友（客人沒登入過會員、只在官方 LINE 聊天時用）：followers ids → 批次查 profile
    if (act === "findFollower") { const q = String(req.name || "").trim(); if (!q) return { ok: false }; const tk = PROPS_().getProperty("LINE_TOKEN"), h = { Authorization: "Bearer " + tk };
      let ids = [], start = ""; for (let i = 0; i < 10; i++) { const r = UrlFetchApp.fetch("https://api.line.me/v2/bot/followers/ids?limit=1000" + (start ? "&start=" + start : ""), { headers: h, muteHttpExceptions: true }); if (r.getResponseCode() !== 200) return { ok: false, code: r.getResponseCode(), body: r.getContentText().slice(0, 200) };
        const j = JSON.parse(r.getContentText()); ids = ids.concat(j.userIds || []); if (!j.next) break; start = j.next; }
      const known = {}; rows_("members").forEach(m => known[String(m.uid)] = 1); const cand = ids.filter(u => !known[u]), hit = [];
      for (let i = 0; i < cand.length; i += 50) { const rs = UrlFetchApp.fetchAll(cand.slice(i, i + 50).map(u => ({ url: "https://api.line.me/v2/bot/profile/" + u, headers: h, muteHttpExceptions: true }))); ufCount_(rs.length);
        rs.forEach(r => { if (r.getResponseCode() === 200) { const p = JSON.parse(r.getContentText()); if (String(p.displayName || "").indexOf(q) >= 0) hit.push({ uid: p.userId, name: p.displayName }); } }); }
      return { ok: true, total: ids.length, scanned: cand.length, hit: hit }; }
    if (act === "kvMove") { const pf = String(req.prefix || ""); if (!/^(WELCOMED_|FOL_)$/.test(pf) || !SB_()) return { ok: false, error: "prefix" };
      const pp = PROPS_(), all = pp.getProperties(), ks = Object.keys(all).filter(k => k.indexOf(pf) === 0);
      for (let i = 0; i < ks.length; i += 300) { const part = ks.slice(i, i + 300); sb_("post", "kv?on_conflict=k", part.map(k => ({ k: k, v: String(all[k]) })), "resolution=ignore-duplicates,return=minimal"); } // 12-31：資料庫已有的不覆蓋（另一個專案的屬性可能是舊副本）
      dbFlush_("kv"); const have = {}; rows_("kv").forEach(r => have[String(r.k)] = 1); let del = 0; ks.forEach(k => { if (have[k]) { pp.deleteProperty(k); del++; } });
      return { ok: true, found: ks.length, moved: del }; }
    if (act === "loginTimes") return { ok: true, times: json_(CacheService.getScriptCache().get("LGT"), []) };
    if (act === "propsCount") return { ok: true, n: Object.keys(PROPS_().getProperties()).length };
    if (act === "quotaState") return { ok: true, uf: ufToday_(), out: !!CacheService.getScriptCache().get("quotaOut"), msg: CacheService.getScriptCache().get("quotaOutMsg") || "" }; // 12-29 不用 UrlFetch 的額度查詢（監看用）
    if (act === "ufStats") { const c = CacheService.getScriptCache(), now = Date.now(), ks = [0, 1, 2].map(i => "ufa:" + Utilities.formatDate(new Date(now - i * 3600000), "Asia/Taipei", "HH")), g = c.getAll(ks), out = {}; ks.forEach(k => { if (g[k]) out[k.slice(4)] = JSON.parse(g[k]); }); return { ok: true, stats: out }; }
    if (act === "loginOk") { p.deleteProperty("MYSHIP_ALERT"); return { ok: true }; } // 12-26 bot 偵測到重新登入：清掉賣貨便紅燈
    if (act === "stationKey") { const k = String(req.newKey || ""); if (k.length < 32) return { ok: false, error: "key" }; p.setProperty("STATION_B_KEY", hash_(k)); return { ok: true }; } // 12-25 老闆感熱機專用金鑰
    // 12-14：維運確認訊息（推給管理者 LINE，吃 1 則額度）
    // 12-18：維運代發 LINE 給單一會員（例如物流異常致歉）；吃 1 則額度
    if (act === "pushUser") { if (!/^U[0-9a-f]{32}$/.test(String(req.uid || ""))) return { ok: false, error: "uid" }; return { ok: pushTo_(String(req.uid), [{ type: "text", text: String(req.msg || "").slice(0, 2000) }]) }; }
    // 12-18：取號失敗 3 次後 bot 不再重試；賣貨便重新登入後用這個把單放回待取號
    if (act === "retryOrder") { const no = String(req.orderNo || ""); if (!/^CP\d{14,16}$/.test(no)) return { ok: false, error: "orderNo" }; p.deleteProperty("MSF_" + no); p.deleteProperty("MSW_" + no); return { ok: true }; }
    // 12-26：排程推播（使用者核准文案後排進來，cron 到時間自動發）
    if (act === "pushSched") { const L = json_(p.getProperty("PUSH_SCHED"), []); (req.items || []).forEach(x => { if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(String(x.at || ""))) throw new Error("at 格式 yyyy-MM-dd HH:mm");
        const it = { id: String(x.id || ("s" + Date.now().toString(36) + L.length)), at: String(x.at), text: String(x.text || "").slice(0, 1000), productId: String(x.productId || ""), segment: x.segment || { type: "all" }, dropIfSoldOut: x.dropIfSoldOut || null, sent: "" };
        const i = L.findIndex(y => y.id === it.id); if (i >= 0) L[i] = it; else L.push(it); }); p.setProperty("PUSH_SCHED", JSON.stringify(L)); return { ok: true, items: L }; }
    if (act === "pushSchedList") return { ok: true, items: json_(p.getProperty("PUSH_SCHED"), []), count: segment_({ type: "all" }).length };
    if (act === "pushSchedDel") { const L = json_(p.getProperty("PUSH_SCHED"), []).filter(y => y.id !== String(req.id)); p.setProperty("PUSH_SCHED", JSON.stringify(L)); return { ok: true, items: L }; }
    if (act === "pushTest") return Object.assign({ ok: true }, lineSegPush_({ text: pushSchedText_({ text: req.text, dropIfSoldOut: req.dropIfSoldOut }), productId: req.productId, test: true, me: { user: "排程推播" } }));
    if (act === "dailyNow") { const d = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"), m = dailySummary_(d); return { ok: true, title: m[0], body: m[1], sent: req.send ? appPush_("daily", m[0], m[1], "admin.html") : 0 }; } // 12-27：預覽／立即推每日摘要
    if (act === "lineInfo") { const r = lineApi_("info"); const j = r ? JSON.parse(r.getContentText()) : {}; return { ok: true, basicId: j.basicId || "", premiumId: j.premiumId || "", name: j.displayName || "" }; } // 12-26：查官方帳號一般／專屬 ID
    if (act === "lineQuota") return { ok: true, quota: lineQuota_(), admins: json_(p.getProperty("LINE_USERS"), []).length };
    if (act === "pushConfig") { const v = String(req.value || ""); if (!/^[0-9a-f]{48}$/.test(v)) return { ok: false, error: "格式錯誤" }; PROPS_().setProperty("PUSH_SECRET", v); return { ok: true }; } // App 推播（12-22）：與 Supabase 雲端函式 apns 共用的密鑰
    if (act === "mailConfig") { const k = String(req.value || ""); if (!/^re_[A-Za-z0-9_]{20,}$/.test(k)) return { ok: false, error: "格式錯誤" }; PROPS_().setProperty("RESEND_KEY", k); return { ok: true }; } // 12-24：月報寄信（Resend，noreply@pianyi.tw）
    if (act === "mailTest") return { ok: true, r: sendMail_(REPORT_TO, "【赤貧軍團】寄信測試", "<p>這是 noreply@pianyi.tw 的寄信測試。</p>", []) };
    if (act === "postCod") { const a = String(req.acct || "").replace(/\D/g, ""), n = String(req.name || "").normalize("NFKC").trim(); if (!/^(\d{14}|\d{8})$/.test(a) || !n || n.length > 20 || /[<>"'`]/.test(n)) return { ok: false, error: "格式錯誤" }; PROPS_().setProperties({ POST_COD_ACCT: a, POST_COD_NAME: n }); return { ok: true }; } // 12-23：郵局貨到付款撥款帳戶（寄件人姓名＝戶名）
    if (act === "pushStat") return { ok: true, secret: !!PROPS_().getProperty("PUSH_SECRET"), devices: rows_("devices").map(d => ({ user: String(d.user), kinds: String(d.kinds), lastAt: String(d.lastAt) })) };
    if (act === "pushKind") return { ok: true, sent: appPush_(String(req.kind || ""), String(req.title || "測試").slice(0, 60), String(req.body || "").slice(0, 200), "admin.html") };
    if (act === "linePing") { linePush_("【赤貧軍團】" + String(req.msg || "").slice(0, 400)); return { ok: true }; }
    // 12-11：使用者在對話中回報到貨數量，由維運代為「點貨入庫」（同後台流程：加庫存、記異動、登記採購單到貨）
    if (act === "invReceive") return { ok: true, res: ADMIN.admin_invReceive({ lines: req.lines, applyPurchase: true, note: String(req.note || "維運代入庫").slice(0, 100), me: { user: "系統（依使用者回報）" } }) };
    // 多國語言（12-09）：translate＝產生介面翻譯初稿（Google 翻譯，一次一批）；i18nFill＝補商品翻譯（每次最多 n 件）
    if (act === "translate") { const to = String(req.to || ""); if (I18N_LANGS_.indexOf(to) < 0) return { ok: false, error: "lang" };
      return { ok: true, out: (req.texts || []).slice(0, 200).map(t => { try { return LanguageApp.translate(String(t), "zh-TW", to); } catch (e) { return ""; } }) }; }
    if (act === "i18nFill") { let n = 0, left = 0; const max = Math.min(30, Number(req.n) || 10);
      rows_("products").forEach(r => { const need = i18nStale_(r); if (!need) return; if (n >= max) { left++; return; } setCell_("products", r, "i18n", JSON.stringify(i18nMake_(r))); n++; });
      if (n) dropCatalog_(); return { ok: true, done: n, left: left }; }
    if (act === "setCost") { const col = String(req.field || "cost"); if (SHEETS.products.indexOf(col) < 0) return { ok: false, error: "field" };
      let n = 0; rows_("products").forEach(r => { const v = (req.values || {})[r.id]; if (v !== undefined) { setCell_("products", r, col, String(v)); n++; } }); dropCatalog_(); return { ok: true, n: n }; }
    if (/^(db|stg)[A-Z]/.test(act)) return dbMaint_(act, req); // 資料庫遷移、對帳、切換（Db.gs）
    const pid = p.getProperty("FB_PAGE_ID");
    if (act === "fbScheduled") return { ok: true, posts: (fbApi_(pid + "/scheduled_posts?limit=80&fields=" + encodeURIComponent("id,scheduled_publish_time,message")).data || []).map(x => [x.id, Utilities.formatDate(new Date(Number(x.scheduled_publish_time) * 1000), "Asia/Taipei", "yyyy-MM-dd HH:mm"), String(x.message || "").slice(0, 40)]) };
    // 12-20：粉專影片清單（同步到賣場短影音前先看有哪些）
    if (act === "fbVideos") { const out = [];
      ["video_reels", "videos"].forEach(ed => { try { (fbApi_(pid + "/" + ed + "?limit=" + Math.min(50, Number(req.n) || 25) + "&fields=" + encodeURIComponent("id,created_time,description,length,picture,source,permalink_url")).data || []).forEach(v => { if (!out.some(x => x.id === v.id)) out.push({ edge: ed, id: v.id, at: v.created_time, len: v.length, desc: String(v.description || "").slice(0, 60), hasSrc: !!v.source, link: v.permalink_url }); }); } catch (e) { out.push({ edge: ed, error: String(e.message || e).slice(0, 120) }); } });
      return { ok: true, videos: out }; }
    if (act === "fbvSync") return Object.assign({ ok: true }, { r: syncFbVideos_() });
    // 12-20：讀某則貼文／影片的留言（回覆客人詢問用）
    if (act === "fbComments") { const id = String(req.id || ""); if (!/^[\d_]+$/.test(id)) return { ok: false, error: "id" };
      return { ok: true, comments: (fbApi_(id + "/comments?limit=100&filter=stream&fields=" + encodeURIComponent("id,message,created_time,from,comment_count,comments.limit(5){from,message}")).data || []).map(c => ({ id: c.id, at: c.created_time, from: (c.from || {}).name || "", msg: String(c.message || "").slice(0, 100), replies: ((c.comments || {}).data || []).map(r => ((r.from || {}).name || "") + "：" + String(r.message || "").slice(0, 60)) })) }; }
    if (act === "fbDelete") return { ok: true, r: fbPost_(String(req.id), {}, "delete") };
    // 12-29 使用者：影片爆了、私訊太多 → 用 API 讀對話與回覆（需權杖有 pages_messaging；只能回 24 小時內有互動的客人＝messaging_type RESPONSE）
    if (act === "fbConvs") { const r = fbApi_(pid + "/conversations?platform=messenger&limit=" + Math.min(100, Number(req.limit) || 50) + "&fields=" + encodeURIComponent("id,updated_time,participants,messages.limit(4){message,from,created_time}"));
      return { ok: true, convs: (r.data || []).map(c => ({ id: c.id, at: c.updated_time, who: ((c.participants || {}).data || []).filter(x => x.id !== pid).map(x => ({ id: x.id, name: x.name }))[0] || null,
        msgs: ((c.messages || {}).data || []).map(m => ({ at: m.created_time, from: (m.from || {}).id === pid ? "page" : "user", text: String(m.message || "").slice(0, 200) })) })) }; }
    if (act === "fbSend") { const to = String(req.to || ""), text = String(req.text || "").slice(0, 1900); if (!/^\d+$/.test(to) || !text) return { ok: false, error: "參數" };
      return { ok: true, r: fbPost_("me/messages", { recipient: JSON.stringify({ id: to }), messaging_type: "RESPONSE", message: JSON.stringify({ text: text }) }) }; }
    if (act === "fbPost") { // 一次一篇（避免逾時重試造成重複）；ts 省略＝立即發
      const m = []; (req.images || []).slice(0, 6).forEach(u => m.push(fbPost_(pid + "/photos", { url: u, published: "false", temporary: req.ts ? "true" : "false" }).id));
      const pl = { message: String(req.message || "") }; if (req.ts) { pl.published = "false"; pl.scheduled_publish_time = String(req.ts); }
      m.forEach((id, i) => pl["attached_media[" + i + "]"] = JSON.stringify({ media_fbid: id }));
      return { ok: true, id: fbPost_(pid + "/feed", pl).id };
    }
    // 12-13：連結放留言（內文放外部連結會降觸及）
    if (act === "fbComment") { if (!/^\d+_\d+$/.test(String(req.postId || ""))) return { ok: false, error: "postId" }; return { ok: true, id: fbPost_(String(req.postId) + "/comments", { message: String(req.message || "").slice(0, 500) }).id }; }
    if (act === "fbInsights") { const posts = fbApi_(pid + "/published_posts?limit=" + Math.min(30, Number(req.n) || 14) + "&fields=" + encodeURIComponent("id,created_time,message,attachments{media_type}")).data || [];
      return { ok: true, posts: posts.map(x => { const ins = {}; try { (fbApi_(x.id + "/insights?metric=post_media_view,post_clicks,post_reactions_by_type_total").data || []).forEach(q => ins[q.name] = q.values[0].value); } catch (e) {}
        const re = ins.post_reactions_by_type_total || {}; return [String(x.created_time).slice(0, 10), ((x.attachments || {}).data || [{}])[0].media_type || "", ins.post_media_view || 0, ins.post_clicks || 0, Object.keys(re).reduce((a, k) => a + re[k], 0), String(x.message || "").slice(0, 24)]; }) }; }
    return { ok: false, error: "unknown act" };
  }
  // 2027-01-02 使用者：郵局寄件要能及時發現 → Mac 讀 EZPost「已寄郵件」清單（郵件編號＋狀態），回報有郵局寄件單的訂單
  if (req.op === "postActive") { const out = []; rows_("orders").forEach(o => { if (String(o.status) === "已取消") return;
      json_(o.shipments, []).forEach(x => { if (x.sub === "POST" && x.no && !/投遞成功|退回/.test(String(x.pst || ""))) out.push({ orderNo: String(o.orderNo), no: String(x.no), st: String(x.st || ""), pst: String(x.pst || ""), at: String(x.at || "") }); }); });
    // 2027-01-02：取號超過 2 天、郵局清單仍查不到（可能還沒拿去寄、或郵局沒入帳）→ App 推播提醒一次
    try { const now = Date.now(); out.forEach(w => { if (w.pst) return; const t = Date.parse(String(w.at).replace(" ", "T") + "+08:00") || now; if (now - t < 48 * 3600000) return;
      const k = "POSTLATE_" + w.no; if (KV_.getProperty(k)) return; KV_.setProperty(k, ts_(new Date()));
      appPush_("logi", "郵局件尚未查到寄出紀錄", w.orderNo + "・郵件號碼 " + w.no + "・取號已超過 2 天，請確認是否已寄出", "admin.html#order=" + w.orderNo); }); } catch (e) {}
    return { ok: true, orders: out }; }
  if (req.op === "active") { // 已自動取號、還沒取件完成的單 → Mac 去賣貨便查貨態
    const since = Date.now() - 30 * 86400000, out = [];
    rows_("orders").forEach(o => {
      if (["已完成", "已取消"].indexOf(String(o.status)) >= 0) return;
      json_(o.shipments, []).forEach(s => { if (s.sub === "MYSHIP" && s.auto && s.id && !/取件|取消|退/.test(String(s.st)) && (Date.parse(String(s.at).replace(" ", "T") + "+08:00") || 0) > since)
        out.push({ orderNo: String(o.orderNo), cm: s.id, code: s.no, st: String(s.st), label: !!s.label, qr: !!s.qr }); });
    });
    return { ok: true, orders: out };
  }
  if (req.op === "alert") { // Mac 端登入失效等狀況：同一種訊息 6 小時內只通知一次
    const c = CACHE_(), k = "msal:" + hash_(String(req.msg || "")).slice(0, 10), post = !!req.post; // 12-24：郵局 EZPost 的警示另外記，燈號不再算到賣貨便
    PROPS_().setProperty(post ? "POST_ALERT" : "MYSHIP_ALERT", JSON.stringify({ at: Date.now(), msg: String(req.msg || "").slice(0, 120) })); // 系統狀態燈號用
    const ttl = post ? "郵局訂單等待取號" : "賣貨便自動取號暫停";
    if (!c.get(k)) { c.put(k, "1", 21600); linePush_("【赤貧軍團】" + ttl + "\n" + String(req.msg || "").slice(0, 300), "alert"); appPush_("alert", ttl, String(req.msg || "").slice(0, 200), "admin.html"); }
    return { ok: true };
  }
  if (req.op === "printPull") { // 12-24 感熱機：printd 每 15 秒回報狀態並拿要印的單
    PROPS_().setProperty("PRINTER", JSON.stringify({ at: Date.now(), ok: !!req.ok, msg: String(req.msg || "").slice(0, 80), host: String(req.host || "").slice(0, 60) }));
    return { ok: true, jobs: printQ_().slice(0, 10), size: labelSize_(), offset: String(getSettings_().labelOffset || "0,0").split(",").map(Number) };
  }
  if (req.op === "monthlyReport") { // 12-24 使用者：月底結算、每月 1 號寄給我 → 取號電腦用後台同一套報表產生 PDF，這裡負責寄出
    const att = (Array.isArray(req.files) ? req.files : []).slice(0, 4).filter(f => /^[\w\u4e00-\u9fff（）()\-. ]{1,60}\.pdf$/.test(String(f.name || "")) && String(f.b64 || "").length < 12000000).map(f => ({ filename: String(f.name), content: String(f.b64) }));
    const month = String(req.month || "").replace(/[^0-9-]/g, "").slice(0, 7);
    const html = "<div style=\"font-family:-apple-system,'PingFang TC',sans-serif;font-size:15px;color:#222;line-height:1.7\"><h2 style=\"margin:0 0 8px\">赤貧軍團 " + month + " 月結算</h2><p>附件是 " + month + " 的報表（依後台「報表」同一套計算，只算已收款、排除已取消）：</p><ul>" + att.map(a => "<li>" + a.filename + "</li>").join("") + "</ul><p style=\"color:#888;font-size:13px\">每月 1 號由取號電腦自動產生寄出。後台：https://pianyi.tw/admin.html</p></div>";
    const r = sendMail_(REPORT_TO, "【赤貧軍團】" + month + " 月結算報表", html, att);
    sysLog_("月報", "system", r.ok ? "寄出月結算報表" : "月結算報表寄送失敗", month + "・" + (r.ok ? att.length + " 份" : String(r.error || "").slice(0, 80)), "");
    return { ok: !!r.ok, error: r.error || "" };
  }
  if (req.op === "printPreviewPut") { // 取號電腦產生的預覽圖（1 位元 PNG，base64）
    const id = String(req.id || ""); if (!/^PV[0-9a-z]+$/.test(id)) return { ok: false, error: "id" };
    if (req.png && String(req.png).length < 95000) CACHE_().put("pv:" + id, String(req.png), 600); else CACHE_().put("pverr:" + id, String(req.err || "預覽產生失敗").slice(0, 100), 600);
    PROPS_().setProperty("PRINTQ", JSON.stringify(printQ_().filter(x => x.no !== id))); return { ok: true };
  }
  if (req.op === "printJobDone") { // 不屬於訂單的列印工作（條碼貼紙）印完
    PROPS_().setProperty("PRINTQ", JSON.stringify(printQ_().filter(x => x.no !== String(req.id || ""))));
    sysLog_("感熱機", "system", req.ok ? "列印條碼貼紙" : "列印條碼貼紙失敗", String(req.msg || "").slice(0, 100), "");
    return { ok: true };
  }
  if (req.op === "ezState") { // 12-24：EZPost 登入狀態（每天會被郵局登出；沒有郵局單時不提醒，只在燈號顯示）
    const pp = PROPS_(); if (req.ok) { pp.deleteProperty("POST_EZ_OUT"); pp.deleteProperty("POST_ALERT"); } else pp.setProperty("POST_EZ_OUT", String(Date.now()));
    return { ok: true };
  }
  const o = find(req.orderNo); if (!o) return { ok: false, error: "查無訂單" };
  if (req.op === "postState") { // {orderNo, no, pst:郵局狀態文字} 狀態變了才回報
    const list = json_(o.shipments, []), sh = list.find(x => x.sub === "POST" && x.no === String(req.no)); if (!sh) return { ok: false, error: "查無郵件" };
    const pst = String(req.pst || "").trim().slice(0, 20); if (!pst || sh.pst === pst) return { ok: true, dup: true };
    sh.pst = pst; sh.upd = ts_(new Date()); setOrderField_(String(o.orderNo), { shipments: JSON.stringify(list) });
    sysLog_("郵局", "system", "物流狀態", o.orderNo + "・" + pst, String(o.orderNo));
    const cur = rowsBy_("orders", "orderNo", [String(o.orderNo)])[0] || o;
    if (!sh.sentAt) try { ACTIONS_POSTSENT_(cur); } catch (e) {} // 郵局已收件＝已寄出：寄件單標已寄件、訂單改已出貨、通知客人郵件號碼
    if (/投遞成功|已妥投|已領取/.test(pst) && ["已取消", "已完成"].indexOf(String(cur.status)) < 0) { setOrderField_(String(o.orderNo), { status: "已完成" }); try { reviewInvite_(cur); } catch (e) {} }
    if (/退回|招領逾期|拒收/.test(pst)) { appPush_("logi", "郵局包裹異常", o.name + "・" + pst + "・" + o.orderNo, "admin.html#order=" + o.orderNo);
      linePush_("【赤貧軍團】郵局物流異常通知\n訂單編號：" + o.orderNo + "\n郵局狀態：" + pst + "\n郵件號碼：" + sh.no + "\n請確認：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo, "logi"); }
    return { ok: true };
  }
  if (req.op === "done") {
    const code = String(req.code || "").replace(/[^0-9A-Za-z]/g, "").slice(0, 20); if (code.length < 8) return { ok: false, error: "代碼格式錯誤" };
    const cur = json_(o.shipments, []); if (cur.some(s => s.no === code)) return { ok: true, dup: true };
    PROPS_().setProperty("MYSHIP_DONE", String(Date.now())); // 系統狀態燈號：最後一次成功取號
    const list = cur.concat([{ id: String(req.cm || "").slice(0, 30), no: code, sub: "MYSHIP", at: ts_(new Date()), st: "待寄件", auto: true, due: String(req.due || "").slice(0, 20), cost: logiFee_(true) }]);
    setOrderField_(String(o.orderNo), Object.assign({ shipments: JSON.stringify(list) }, String(o.status) === "新訂單" ? { status: "已確認" } : {}));
    sysLog_("賣貨便", "system", "賣貨便取號", o.orderNo + "・" + code + (req.cm ? "・" + req.cm : ""), String(o.orderNo));
    linePush_(["【赤貧軍團】寄件代碼已產生", noPickLine_(o), "訂單編號：" + o.orderNo, "收件人：" + o.name + "　" + o.phone, "門市：" + String(o.address).replace(/門市門市/, "門市").replace(/（店號.*?）.*$/, ""),
      "品名：" + json_(o.items, []).map(i => String(i.name).replace(/\s*[｜|]\s*/g, " ") + "×" + i.qty).join("、"), "代收金額：$" + Number(o.total).toLocaleString(),
      "寄件代碼：" + code, (req.due ? "請於 " + req.due + " 前寄出，逾期訂單將自動取消。" : "") + "可直接列印寄件單貼在包裹上，到 7-11 櫃台寄件（或至 ibon 輸入寄件代碼列印）。",
      "列印寄件單：https://pianyi.tw/admin.html?openExternalBrowser=1#label=" + o.orderNo,
      "訂單明細：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo].filter(Boolean).join("\n"), "ship");
    appPush_("ship", "寄件代碼已產生 " + code, pushOrderLine_(o) + (req.due ? "・" + String(req.due).slice(5, 10) + " 前寄出" : ""), "admin.html#order=" + o.orderNo);
    return { ok: true };
  }
  if (req.op === "postDone") { // 郵局 EZPost 取號完成：20 碼郵件號碼
    const code = String(req.code || "").replace(/\D/g, ""); if (code.length !== 20) return { ok: false, error: "郵件號碼格式錯誤" };
    const cur = json_(o.shipments, []); if (cur.some(s => s.no === code)) return { ok: true, dup: true };
    PROPS_().setProperty("MYSHIP_DONE", String(Date.now()));
    const due = Utilities.formatDate(new Date(Date.now() + 29 * 86400000), "Asia/Taipei", "yyyy/MM/dd");
    const list = cur.concat([{ id: String(req.mailId || "").replace(/\D/g, "").slice(0, 20), no: code, sub: "POST", at: ts_(new Date()), st: "待寄件", auto: true, due: due, cost: Number(req.fee) || Number(getSettings_().shipFee) || 80 }]);
    setOrderField_(String(o.orderNo), Object.assign({ shipments: JSON.stringify(list) }, String(o.status) === "新訂單" ? { status: "已確認" } : {}));
    const pk = Math.max(1, Number(o.packages) || 1), box = pk > 1 ? "（第 " + list.length + "／" + pk + " 箱）" : "";
    sysLog_("郵局", "system", "郵局取號", o.orderNo + "・" + code + box, String(o.orderNo));
    appPush_("ship", "郵件號碼已產生 " + code.slice(-6) + box, pushOrderLine_(o) + "・" + due.slice(5) + " 前至郵局寄出", "admin.html#order=" + o.orderNo);
    linePush_(["【赤貧軍團】郵件號碼已產生", "訂單編號：" + o.orderNo, "收件人：" + o.name + "　" + o.phone, "地址：" + o.address,
      "品名：" + json_(o.items, []).map(i => String(i.name).replace(/\s*[｜|]\s*/g, " ") + "×" + i.qty).join("、"), "郵件號碼：" + code + box,
      "請列印託運單貼在包裹上，於 " + due + " 前至郵局櫃檯寄件。", "列印託運單：https://pianyi.tw/admin.html?openExternalBrowser=1#label=" + o.orderNo].join("\n"), "ship");
    return { ok: true };
  }
  if (req.op === "printFetch") { // 要印的寄件單 PDF：自動列印只給還沒印過的，手動（all）全部重印
    if (String(o.status) === "已取消") return { ok: true, files: [], skip: "訂單已取消" };
    const sh = json_(o.shipments, []).filter(x => x.auto && x.label && (req.all || !x.printedAt));
    return { ok: true, files: sh.map(x => ({ no: x.no, b64: Utilities.base64Encode(DriveApp.getFileById(x.label).getBlob().getBytes()) })) };
  }
  if (req.op === "printDone") {
    const pp = PROPS_(); pp.setProperty("PRINTQ", JSON.stringify(printQ_().filter(x => x.no !== String(o.orderNo))));
    if (req.ok) { const list = json_(o.shipments, []), nos = (req.nos || []).map(String), at = ts_(new Date()); list.forEach(x => { if (nos.indexOf(x.no) >= 0) x.printedAt = at; }); setOrderField_(String(o.orderNo), { shipments: JSON.stringify(list) }); }
    else appPush_("alert", "寄件單列印失敗", o.orderNo + "・" + String(req.msg || "").slice(0, 100), "admin.html#order=" + o.orderNo);
    sysLog_("感熱機", "system", req.ok ? "列印寄件單" : "列印寄件單失敗", o.orderNo + (req.ok ? "・" + (req.nos || []).length + " 張" : "・" + String(req.msg || "").slice(0, 100)), String(o.orderNo));
    return { ok: true };
  }
  if (req.op === "label") { // Mac 從賣貨便產生的官方寄件單 PDF → 存媒體資料夾（只有擁有者可讀），記在 shipments[].label
    const code = String(req.code || ""), list = json_(o.shipments, []), sh = list.find(x => x.no === code && x.auto);
    if (!sh) return { ok: false, error: "no shipment" };
    const bytes = Utilities.base64Decode(String(req.pdf || "")); if (bytes.length < 1000 || bytes.length > 5000000) return { ok: false, error: "pdf size" };
    const folder = DriveApp.getFolderById(p.getProperty("MEDIA_FOLDER"));
    if (sh.label) try { DriveApp.getFileById(sh.label).setTrashed(true); } catch (e) {}
    sh.label = folder.createFile(Utilities.newBlob(bytes, "application/pdf", (sh.sub === "POST" ? "郵局託運單-" : "賣貨便寄件單-") + code + ".pdf")).getId();
    // 寄件 QR（7-11 POS 掃的 JSON，Mac 從寄件單解碼）：後台訂單與出貨單顯示，手機出示即可寄件（12-14）
    const qr = String(req.qr || ""); if (qr.length <= 400 && /^\{"Utility":\[\{"Ordinary":/.test(qr) && !/[<>]/.test(qr)) { try { JSON.parse(qr); sh.qr = qr; } catch (e) {} }
    setOrderField_(String(o.orderNo), { shipments: JSON.stringify(list) });
    if (getSettings_().labelAuto === "TRUE" && String(o.status) !== "已取消") printQAdd_([String(o.orderNo)], "自動列印", false); // 12-24：取號後自動用感熱機印
    return { ok: true };
  }
  if (req.op === "fail") {
    const msg = String(req.msg || "").slice(0, 200);
    // 12-19：只因「賣貨便登入失效」失敗的單不放棄 → 不計入 MSF，重新登入後自動取號；第 3 次只通知一次（不叫使用者手動建單，避免重複寄件單）
    if (/登入失效/.test(msg) && !req.final) {
      const k = "MSL_" + o.orderNo, m = Number(p.getProperty(k) || 0) + 1; p.setProperty(k, String(m));
      const cn = req.post ? "郵局 EZPost" : "賣貨便"; // 12-23：郵局自動取號共用這段
      sysLog_(cn, "system", cn + "取號失敗", o.orderNo + "・登入失效（重新登入後自動取號）", String(o.orderNo));
      if (m === 3) appPush_("alert", "訂單待自動取號", o.orderNo + "・" + cn + "登入已失效，重新登入後會自動取號", "admin.html#order=" + o.orderNo);
      if (m === 3) linePush_("【赤貧軍團】訂單待自動取號\n訂單編號：" + o.orderNo + "\n收件人：" + o.name + "\n" + cn + "登入已失效，重新登入後系統會自動取號，請勿手動建立寄件單（避免重複）。", "alert");
      return { ok: true, tries: m, wait: true };
    }
    const n = Number(p.getProperty("MSF_" + o.orderNo) || 0) + 1; p.setProperty("MSF_" + o.orderNo, String(n));
    sysLog_("賣貨便", "system", "賣貨便取號失敗", o.orderNo + "・第 " + n + " 次・" + msg, String(o.orderNo));
    if (n >= 3 || req.final) { p.setProperty("MSF_" + o.orderNo, "3"); appPush_("alert", "自動取號失敗", o.orderNo + "・" + String(msg).slice(0, 80) + "・請手動建立寄件單", "admin.html#order=" + o.orderNo); linePushMsg_([shipFlex_(o, "自動取號失敗，請手動建立寄件單")], "alert") || linePush_("【赤貧軍團】自動取號失敗\n訂單編號：" + o.orderNo + "\n原因：" + msg + "\n請至賣貨便手動建立寄件單。", "alert"); }
    return { ok: true, tries: n };
  }
  if (req.op === "state") { // 賣貨便貨態：shipped 已寄件／arrived 已送達門市／done 已取件／back 取消或退回
    const s = String(req.state || ""), list = json_(o.shipments, []), sh = list.find(x => x.sub === "MYSHIP" && (x.no === String(req.code) || x.id === String(req.cm)));
    if (!sh || ["shipped", "arrived", "done", "back"].indexOf(s) < 0) return { ok: false, error: "查無寄件資料" };
    const key = "LGN_" + sh.no + "_" + s[0];
    if (p.getProperty(key)) return { ok: true, dup: true };
    p.setProperty(key, String(Date.now()));
    const wasArrived = sh.st === "已送達門市";
    if (s === "back" && (wasArrived || /未取/.test(String(req.msg || "")))) sh.noPick = true;
    sh.st = { shipped: "已寄件", arrived: "已送達門市", done: "已取件", back: sh.noPick ? "未取件退回" : String(req.msg || "取消或退回").slice(0, 40) }[s]; sh.upd = ts_(new Date());
    const st = String(o.status), upd = { shipments: JSON.stringify(list) };
    if (s === "done" && st !== "已取消") upd.status = "已完成";
    // 取貨付款：客人取件＝已在門市付款 → 標記已付款（會員積分、等級、報表都看已付款）
    if (s === "done" && String(o.payMethod) === "COD" && String(o.payStatus) !== "paid") { upd.payStatus = "paid"; upd.paidAt = pickAt_(req.msg) || ts_(new Date()); } // 2027-01-02：收款時間＝7-11 實際取件時間（bot 回報 msg "at=MM/DD HH:MM"）
    if ((s === "shipped" || s === "arrived") && (st === "新訂單" || st === "已確認")) upd.status = "已出貨";
    if (sh.noPick && st !== "已取消") upd.status = "已取消"; // 未取貨退回＝訂單結束（後台顯示「未取貨」），退回庫存與折扣碼次數
    setOrderField_(String(o.orderNo), upd);
    if (sh.noPick && st !== "已取消") try { releaseOrder_(o); } catch (e) {}
    sysLog_("賣貨便", "system", "物流狀態", o.orderNo + "・" + sh.st, String(o.orderNo));
    const uid = String(o.lineUid || ""), push = t => { if (uid) try { lineApi_("message/push", { to: uid, messages: [{ type: "text", text: t }] }); } catch (e) {} };
    if (s === "shipped" && getSettings_().shipNoticeOn === "TRUE") push("【赤貧軍團】出貨通知\n訂單編號：" + o.orderNo + "\n您訂購的商品已寄出。\n7-11 賣貨便寄件代碼：" + sh.no + "\n商品送達取貨門市後，將再次通知您。");
    if (s === "arrived" && getSettings_().arriveNoticeOn === "TRUE") push("【赤貧軍團】到店通知\n訂單編號：" + o.orderNo + "\n商品已送達取貨門市：" + String(o.address).replace(/門市門市/, "門市").replace(/（店號.*?）.*$/, "").replace(/^7-11 /, "") + "\n請於 7 日內攜帶身分證件至門市取貨並付款 $" + Number(o.total).toLocaleString() + "。");
    if (s === "done") reviewInvite_(o); // 12-16：沒有發評價邀請時不再另發「取件完成」（省額度）
    // 2027-01-01 使用者：退貨寄回單（買家是自己、沒有 LINE）到店時推播給管理者 → kv WATCH_ARR_<訂單編號> 指定追蹤，到店／取件時 App 推播一次
    if ((s === "arrived" || s === "done") && KV_.getProperty("WATCH_ARR_" + o.orderNo)) { try { appPush_("logi", s === "arrived" ? "退貨包裹已到店" : "退貨包裹已取件", String(o.address).replace(/（店號.*?）.*$/, "") + "・寄件代碼 " + sh.no + "・" + o.orderNo, "admin.html#order=" + o.orderNo); } catch (e) {} if (s === "done") KV_.deleteProperty("WATCH_ARR_" + o.orderNo); }
    if (s === "back" && sh.noPick) { o.shipments = JSON.stringify(list); const n = noPickMap_()(o);
      appPush_("logi", "客人未取貨・包裹退回", o.name + "・累計未取貨 " + n + " 次・" + o.orderNo, "admin.html#order=" + o.orderNo);
      linePush_("【赤貧軍團】客人未取貨（包裹退回）\n訂單編號：" + o.orderNo + "\n客人：" + o.name + "　" + o.phone + (o.lineUid ? "（LINE 會員）" : "（非會員）") + "\n此客人累計未取貨 " + n + " 次\n包裹會退回寄件門市，請留意賣貨便通知取回。\n訂單明細：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo, "logi"); }
    else if (s === "back") { appPush_("logi", "物流異常", o.orderNo + "・" + String(sh.st).slice(0, 60), "admin.html#order=" + o.orderNo);
      linePush_("【赤貧軍團】物流異常通知\n訂單編號：" + o.orderNo + "\n賣貨便狀態：" + sh.st + "\n寄件代碼：" + sh.no + "\n請確認：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo, "logi"); }
    return { ok: true };
  }
  return { ok: false, error: "unknown op" };
}


/* ───────────── 逾期未付款自動取消、退回庫存（2026-11-08）─────────────
   下單當下就扣庫存（避免超賣），所以沒付款的單要放掉：
     付款失敗 → 30 分鐘後取消；信用卡待付款 → 2 小時；ATM → 繳費期限過後 1 小時（沒取到帳號比照 2 小時）
   取消時退回庫存與折扣碼次數，restocked＝TRUE 防止重複；之後若綠界仍通知付款成功（reclaimOrder_）會恢復訂單並重新扣庫存。
   檢查時機：賣場載入型錄、後台讀訂單時順便做，10 分鐘最多一次（不需要額外授權觸發器）。 */
function adjustStock_(items, sign, ref) {
  dropCatalog_();
  const L = [];
  rowsBy_("products", "id", items.map(i => String(i.id))).forEach(r => {
    const qty = items.filter(i => String(i.id) === String(r.id)).reduce((a, i) => a + (Number(i.qty) || 0), 0);
    if (qty && r.stock !== "" && Number(r.stock) >= 0) { const nv = Math.max(0, Number(r.stock) + sign * qty); setCell_("products", r, "stock", String(nv));
      L.push({ productId: String(r.id), name: String(r.name), delta: nv - Number(r.stock), after: nv, type: sign > 0 ? "訂單取消退回" : "訂單恢復", ref: ref || "", user: "系統" }); }
  });
  try { invLog_(L); } catch (e) {}
}
function adjustCode_(code, sign) {
  if (!code) return;
  const cr = rows_("codes").find(x => String(x.code) === String(code));
  if (cr) setCell_("codes", cr, "used", String(Math.max(0, (Number(cr.used) || 0) + sign)));
}
// 實際扣過庫存的品項：一般品項＋已到貨配貨（alloc）的預購品項；未到貨的預購品項從沒扣過，取消時不可加回
// 12-27 套裝（kit）：訂單品項快照記 kit＝組成的單品編號；庫存一律換算成單品（套裝本身不管庫存）
const kitExpand_ = lines => { const out = []; (lines || []).forEach(l => { const k = Array.isArray(l.kit) ? l.kit : []; if (k.length) k.forEach(id => out.push({ id: id, qty: Number(l.qty) || 0 })); else out.push(l); }); return out; };
const kitStock_ = (p, byId) => { if (!p.kit || !p.kit.length) return p.stock; const ss = p.kit.map(id => byId[id] ? byId[id].stock : -1).filter(x => x >= 0); return ss.length ? Math.min.apply(null, ss) : -1; };
const stockLines_ = items => kitExpand_((items || []).filter(i => !i.pre || i.alloc));
function releaseOrder_(o) {
  if (String(o.restocked) === "TRUE") return;
  adjustStock_(stockLines_(json_(o.items, [])), +1, String(o.orderNo)); adjustCode_(String(o.code || ""), -1);
  setOrderField_(String(o.orderNo), { restocked: "TRUE" });
}
function reclaimOrder_(o) {
  if (String(o.restocked) !== "TRUE") return;
  adjustStock_(stockLines_(json_(o.items, [])), -1, String(o.orderNo)); adjustCode_(String(o.code || ""), +1);
  setOrderField_(String(o.orderNo), { restocked: "" });
}
function expireOrders_(force) {
  const cache = CACHE_();
  if (!force && cache.get("expchk")) return;
  cache.put("expchk", "1", 600);
  const lock = LOCK_(); if (!lock.tryLock(5000)) return;
  try {
    const now = Date.now(), t = s => Date.parse(String(s).replace(" ", "T") + ":00+08:00") || 0;
    rows_("orders").forEach(o => {
      const ps = String(o.payStatus), tr = String(o.payMethod) === "Transfer" && ps === "unpaid" && String(o.status) === "新訂單";
      if (String(o.status) === "已取消" || (ps !== "awaiting" && ps !== "failed" && !tr)) return;
      const made = t(o.createdAt); if (!made) return;
      let deadline;
      if (tr) deadline = made + (Number(getSettings_().transferDays) || 3) * 86400000; // 銀行轉帳：期限內沒標記已付款就取消
      else if (ps === "failed") deadline = made + 30 * 60000;
      else if (/^ATM/.test(String(o.payMethod)) && o.vaExpire) deadline = (Date.parse(String(o.vaExpire).replace(/\//g, "-").slice(0, 10) + "T23:59:59+08:00") || made + 3 * 86400000) + 3600000;
      else deadline = made + 2 * 3600000;
      if (now < deadline) return;
      // 2027-01-01 審查：客人已回報末五碼、只是還沒對帳（連假、老闆忙）→ 不自動取消，改通知管理者對帳（每張單只通知一次）
      if (tr && /^\d{5}/.test(String(o.payRef || ""))) {
        const k = "TRDUE_" + o.orderNo; if (!KV_.getProperty(k)) { KV_.setProperty(k, ts_(new Date())); try { appPush_("alert", "匯款已逾期限・待對帳", o.name + "・" + o.orderNo + " 已回報末五碼 " + String(o.payRef).slice(0, 5) + "，請確認入帳", "admin.html"); } catch (e) {} }
        return;
      }
      setOrderField_(String(o.orderNo), { status: "已取消" });
      sysLog_("系統", "system", "逾期取消訂單", o.orderNo + "・未於期限內付款，已退回庫存", String(o.orderNo));
      releaseOrder_(o);
      if (o.lineUid) try { lineApi_("message/push", { to: String(o.lineUid), messages: [{ type: "text", text: "【赤貧軍團】訂單取消通知\n訂單編號：" + o.orderNo + "\n因未於付款期限內完成付款，本訂單已自動取消。" + (String(o.payMethod) === "Transfer" ? "若您已轉帳，請透過 LINE 與我們聯絡。" : "") + backNote_(o) + "\n如仍有需要，歡迎重新下單：" + SHOP_PAGE }] }); } catch (e) {}
    });
  } finally { lock.releaseLock(); }
}

/* ───────────── 物流成本（報表用，2026-11-08）─────────────
   已建綠界寄件單：用建單當下記的 cost；沒建單（手動寄）：依包裹數與設定費率估算。費率未稅，×1.05 營業稅。 */
function logiFee_(cvs, spec, island) {
  const s = getSettings_(), tax = v => Math.round((Number(v) || 0) * 1.05);
  if (cvs) return tax(s.logiFeeCvs || 65);
  const list = String(s.logiFeeHome || "130,170,210,250").split(",").map(Number), i = Math.max(0, ["0001", "0002", "0003", "0004"].indexOf(spec || homeSpec_() || s.logiSize || "0001"));
  return tax((list[i] || list[0] || 130) + (island ? 90 : 0));
}
// 賣貨便未取件運費（2026-11-30 使用者）：照賣貨便 2026-08 起的規則，每月前 10 件未取包裹由平台補貼，第 11 件起賣家付一次運費。
// 未取件＝賣貨便貨態 back 且文字含「未取／退回／退貨」（只寫「取消」的是取號後沒寄出、自動取消，不收費）。月份看貨態時間。
// 報表把收費的那幾件當成「其他支出」攤到各商品（訂單本身可能已取消或沒付款，不能掛在訂單上）。
const UNCLAIMED_FREE = 10;
function unclaimed_() {
  const by = {};
  rows_("orders").forEach(o => json_(o.shipments, []).forEach(sh => {
    if (sh.sub !== "MYSHIP" || sh.stage || !/未取|退回|退貨/.test(String(sh.st || ""))) return;
    const d = String(sh.upd || o.createdAt).slice(0, 10);
    (by[d.slice(0, 7)] = by[d.slice(0, 7)] || []).push({ orderNo: String(o.orderNo), date: d, code: String(sh.no || ""), ret: !!sh.retAt });
  }));
  const fee = logiFee_(true), out = [];
  Object.keys(by).forEach(m => by[m].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0)
    .forEach((x, i) => out.push(Object.assign(x, { nth: i + 1, cost: i >= UNCLAIMED_FREE ? fee : 0 }))));
  return out;
}
function logiCostOf_(o) {
  if (String(o.channel) === "pos") return 0; // 門市銷售沒有物流
  const list = json_(o.shipments, []), cvs = String(o.shipMethod) === SHIP_CVS;
  // 12-23 使用者：郵局運費客人付給我們、但寄件時我們先付郵局 → 報表要扣這筆。自動取號記的是 EZPost 實際郵資；還沒取號或手動填號碼的照每箱郵局運費（設定 shipFee，預設 80）估，不可套黑貓價
  const post = String(o.shipMethod) === SHIP_HOME, postFee = postFeeOf_(getSettings_(), json_(o.items, []).map(x => x.id)) || 80;
  if (list.length) return list.reduce((a, x) => a + (Number(x.cost) || (post || x.sub === "POST" ? postFee : logiFee_(x.sub === "UNIMARTC2C" || x.sub === "MYSHIP"))), 0) + (post ? Math.max(0, (Number(o.packages) || 1) - list.length) * postFee : 0);
  return (Number(o.packages) || 1) * (post ? postFee : logiFee_(cvs));
}


/* ───────────── LINE 官方帳號：歡迎詞、客服、圖文選單（2026-11-08）─────────────
   歡迎詞：加好友（follow 事件）時回覆一張卡片（主視覺、入會禮、按鈕）；官方帳號後台內建的「加入好友的歡迎訊息」已關閉，避免重複。
   客服：圖文選單「聯絡客服」送出固定文字 → 自動回覆客人，並推播通知管理者到官方帳號後台回覆。
   圖文選單：?action=lineSetup 只會建立一次（RICHMENU_V 記版本；改版就把 RICH_VER 加一），圖在網站 media/richmenu.jpg。
   follow／message 事件的 replyToken 只有 LINE 真的發出的才能用，所以偽造的請求不會讓我們亂發訊息。 */
const LINE_SITE = "https://pianyi.tw/";
const UTM = "?utm_source=LINE&utm_medium=oa";
const LIFF_URL = "https://liff.line.me/2012457738-sW2OqmOO"; // 從 LINE 開賣場一律走 LIFF（免跳轉登入）
const CS_TEXT = "聯絡客服";
const CS_OLD = ["我要聯絡客服"]; // 舊版選單送出的文字，仍視為聯絡客服
function lineEvent_(ev) {
  const uid = ev.source && ev.source.userId; if (!uid || !ev.replyToken) return;
  if (ev.type === "follow") {
    if (getSettings_().welcomeMsgOn !== "TRUE") return; // 12-24 使用者：入會歡迎不需要
    let name = ""; try { const r = lineApi_("profile/" + uid); if (r && r.getResponseCode() === 200) name = JSON.parse(r.getContentText()).displayName || ""; } catch (e) {}
    const w = welcomeInfo_();
    if (w) w.expires = Utilities.formatDate(new Date(Date.now() + welcomeDays_() * 86400000), "Asia/Taipei", "yyyy/MM/dd");
    const rr = lineApi_("message/reply", { replyToken: ev.replyToken, messages: welcomeMessages_(name, w) });
    // GAS 讀不到簽章標頭：只有 LINE 真的發出的事件 replyToken 才有效，回覆成功才記錄入會禮（擋偽造請求灌資料）
    if (w && rr && rr.getResponseCode() === 200) welcomeGrant_(uid, true);
    if (rr && rr.getResponseCode() === 200) try { KV_.setProperty("FOL_" + hash_(uid).replace(/[^A-Za-z0-9]/g, "").slice(0, 16), JSON.stringify({ uid: uid, t: Date.now() })); } catch (e) {}
    return;
  }
  // 12-28 使用者：LINE 回覆末五碼也要知道匯到哪個帳戶 → 確認訊息附快速回覆按鈕（postback tacc=單號|帳戶），點了把 payRef 補成「12345｜玉山」
  // 12-29 使用者：預購（CC110）要知道客人想要哪個顏色、到貨用官方 LINE 通知 → 推播裡的顏色按鈕（postback rs=商品編號）直接登記到貨通知，跟商品頁「到貨通知我」同一張表
  // 12-29 使用者：客人要能自己改顏色 → 已登記同款別的顏色時，先問「改成這個（取消原本的）」或「兩個都要」；rsx＝改、rs2＝都要
  // 12-30 預購到貨確認：只有下單本人可以按（lineUid 比對），回覆成功才處理
  if (ev.type === "postback" && ev.postback && /^pc=(ok|no):CP\d{10,16}$/.test(String(ev.postback.data || ""))) {
    const m = String(ev.postback.data).match(/^pc=(ok|no):(CP\d+)$/), o = rowsBy_("orders", "orderNo", [m[2]])[0];
    const say = t => lineApi_("message/reply", { replyToken: ev.replyToken, messages: [{ type: "text", text: t }] });
    if (!o || String(o.lineUid) !== uid) { say("查無此訂單，如有疑問請直接傳訊息給我們。"); return; }
    if (String(o.preHold) !== "2" || String(o.status) === "已取消") { say(String(o.status) === "已取消" ? "此訂單已取消。" : "此訂單已確認，將盡快為您出貨。"); return; }
    const rr = say(m[1] === "ok" ? "已確認，將盡快為您出貨；寄出後會再以 LINE 通知取件資訊 🙏" : "已為您取消訂單 " + m[2] + "，謝謝告知。");
    if (rr && rr.getResponseCode() === 200) preConfirm_(m[2], m[1] === "ok", "客人（LINE）");
    return;
  }
  // 12-30 客人反應誤觸 → 第一次點顏色也要確認（rsc＝確認登記、rsn＝取消）
  if (ev.type === "postback" && ev.postback && /^rs[x2cnd]?=p[0-9a-z]{1,20}$/.test(String(ev.postback.data || ""))) {
    const dat = String(ev.postback.data), mode = dat[2] === "=" ? "" : dat[2], pidr = dat.slice(dat.indexOf("=") + 1), P = rows_("products").map(product_), p = P.find(x => x.id === pidr); if (!p) return;
    if (!memRate_(uid, "rs", 30)) return;
    const mem = rows_("members").find(x => String(x.uid) === uid) || {}, rid = hash_(uid + ":" + p.id).replace(/[^A-Za-z0-9]/g, "").slice(0, 16);
    const lab = x => x.groupLabel || String(x.name).replace(/^.*[｜|]\s*/, ""), label = lab(p);
    const sib = P.filter(x => p.group ? x.group === p.group : x.id === p.id).map(x => x.id);
    const mine = rows_("restock").filter(r => String(r.uid) === uid && sib.indexOf(String(r.productId)) >= 0 && !String(r.notifiedAt || ""));
    const same = mine.find(r => String(r.productId) === p.id), others = mine.filter(r => String(r.productId) !== p.id), othersTxt = others.map(r => lab(P.find(x => x.id === String(r.productId)) || {})).join("、");
    const reply = (text, qr) => lineApi_("message/reply", { replyToken: ev.replyToken, messages: [Object.assign({ type: "text", text: text }, qr ? { quickReply: { items: qr } } : {})] });
    if (mode === "n") { reply("好的，沒有變更 👌" + (mine.length ? "\n目前登記：" + mine.map(r => lab(P.find(x => x.id === String(r.productId)) || {})).join("、") : "")); return; }
    const cancelQ = { type: "action", action: { type: "postback", label: "取消", data: "rsn=" + p.id, displayText: "取消" } };
    if (!mine.length && !mode) { reply("要登記「" + label + "」嗎？", [{ type: "action", action: { type: "postback", label: ("確定登記" + label).slice(0, 20), data: "rsc=" + p.id, displayText: "確定登記" + label } }, cancelQ]); return; }
    // 12-31 使用者：客人可以自己取消其中一個顏色 → 點已登記的顏色：問要不要取消這一色（rsd＝確定取消）
    if (mode === "d") { if (!same) { reply("目前沒有登記「" + label + "」。"); return; }
      const rr2 = reply("已取消「" + label + "」的預購登記 👌" + (others.length ? "\n仍保留：" + othersTxt : ""));
      if (rr2 && rr2.getResponseCode() === 200) try { remove_("restock", "id", String(same.id)); } catch (e) {} return; }
    if (same && !mode) { reply("你已經登記「" + label + "」囉 ✅" + (others.length ? "（另外也登記了：" + othersTxt + "）" : "") + "\n到貨會用 LINE 第一時間通知你～\n不要這個顏色了嗎？", [
        { type: "action", action: { type: "postback", label: ("取消" + label).slice(0, 20), data: "rsd=" + p.id, displayText: "取消" + label } },
        { type: "action", action: { type: "postback", label: "保留", data: "rsn=" + p.id, displayText: "保留" } }]); return; }
    if (others.length && !mode) {
      reply("你之前登記的是「" + othersTxt + "」\n要改成「" + label + "」，還是兩個都要？", [
        { type: "action", action: { type: "postback", label: ("改成" + label).slice(0, 20), data: "rsx=" + p.id, displayText: "改成" + label } },
        { type: "action", action: { type: "postback", label: "兩個都要", data: "rs2=" + p.id, displayText: "兩個都要" } }, cancelQ]); return; }
    const rr = reply(mode === "x" ? "已幫你改成「" + label + "」✅（已取消：" + othersTxt + "）\n到貨會用 LINE 第一時間通知你～" : "已幫你登記「" + label + "」✅\n到貨會用 LINE 第一時間通知你下單～\n想改顏色，直接點其他顏色就可以喔！");
    if (rr && rr.getResponseCode() === 200) {
      if (mode === "x") others.forEach(r => { try { remove_("restock", "id", String(r.id)); } catch (e) {} });
      if (!same) { upsert_("restock", "id", { id: rid, productId: p.id, uid: uid, name: String(mem.name || ""), at: ts_(new Date()), notifiedAt: "", kind: p.preorder ? "pre" : "" }); restockNotice_(p, uid, String(mem.name || ""), false); }
    }
    return;
  }
  if (ev.type === "postback" && ev.postback && /^tacc=/.test(String(ev.postback.data || ""))) {
    const [no, acct] = String(ev.postback.data).slice(5).split("|"), accts = acceptAccts_();
    const o = rows_("orders").find(x => String(x.orderNo) === no && String(x.lineUid) === uid && String(x.payMethod) === "Transfer" && String(x.payStatus) !== "paid" && String(x.status) !== "已取消");
    if (!o || accts.indexOf(acct) < 0 || !/^\d{5}/.test(String(o.payRef || ""))) return;
    const ref = String(o.payRef).slice(0, 5) + "｜" + acct;
    const rr = lineApi_("message/reply", { replyToken: ev.replyToken, messages: [{ type: "text", text: "已記錄：匯入" + acct + "（末五碼 " + ref.slice(0, 5) + "），確認入帳後儘速寄出，謝謝。" }] });
    if (rr && rr.getResponseCode() === 200) { setOrderField_(no, { payRef: ref }); sysLog_(String(o.name), "customer", "回報轉帳", no + "・匯入" + acct + "（LINE 按鈕）", no); }
    return;
  }
  // 12-20：客人在官方帳號直接回覆匯款帳號末五碼（郵局寄送＝先匯款）→ 記到他最近一張待付款的匯款單，回覆確認（reply 不吃額度）並通知管理者
  if (ev.type === "message" && ev.message && ev.message.type === "text") {
    // 12-31：客人常打「末五碼是 12345 謝謝」「已匯款 12345」→ 短訊息（≤40 字）裡只有一組 5 位數字也算；含其他長數字（電話、訂單號）就不猜
    const t5 = String(ev.message.text).normalize("NFKC").replace(/[\s-]/g, ""), nums = t5.replace(/(NT)?\$\d[\d,]*|\d[\d,]*(元|塊)/gi, "").match(/\d+/g) || []; // 2027-01-01 審查：「已匯12000元」這類金額不當成末五碼
    const m5 = t5.match(/^(?:後五碼|末五碼|帳號後五碼|帳號末五碼|後5碼|末5碼)?[:：]?(\d{5})$/) || (t5.length <= 40 && nums.length === 1 && nums[0].length === 5 ? [nums[0], nums[0]] : null);
    if (m5) {
      const o = rows_("orders").filter(x => String(x.lineUid) === uid && String(x.payMethod) === "Transfer" && String(x.payStatus) !== "paid" && String(x.status) !== "已取消")
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
      if (o) {
        const accts = transferAccts_(), ask = accts.length > 1;
        const msg = { type: "text", text: "【赤貧軍團】已收到您的匯款資訊\n訂單編號：" + o.orderNo + "\n帳號末五碼：" + m5[1] + "\n金額：NT$" + Number(o.total).toLocaleString() + "\n\n" + (ask ? "請點下方按鈕告訴我們匯到哪個帳戶 👇" : "我們確認入帳後將儘速以郵局寄出，寄出時會再通知您郵件號碼，謝謝。") };
        if (ask) msg.quickReply = { items: accts.slice(0, 13).map(a => ({ type: "action", action: { type: "postback", label: a.slice(0, 20), data: "tacc=" + o.orderNo + "|" + a, displayText: "匯入" + a } })) };
        const rr = lineApi_("message/reply", { replyToken: ev.replyToken, messages: [msg] });
        if (rr && rr.getResponseCode() === 200) {
          setOrderField_(String(o.orderNo), { payRef: m5[1] });
          sysLog_(String(o.name), "customer", "回報轉帳", o.orderNo + "・末五碼 " + m5[1] + "・$" + o.total + "（LINE 回覆）", String(o.orderNo));
          appPush_("pay", "匯款回報 $" + Number(o.total).toLocaleString(), o.name + "・末五碼 " + m5[1] + "・確認入帳後請標記已付款", "admin.html#order=" + o.orderNo);
          linePush_(["【赤貧軍團】匯款回報", "訂單編號：" + o.orderNo, "收件人：" + o.name, "金額：NT$" + Number(o.total).toLocaleString(), "帳號末五碼：" + m5[1], "確認入帳後請到後台標記已付款：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + o.orderNo].join("\n"), "pay");
        }
        return;
      }
    }
  }
  // 非會員在聊天室傳訊息（不是客服）：用 reply 回一張入會卡（reply 不吃每月額度），每人每天一次；客服照常在聊天室回覆
  if (ev.type === "message" && ev.message && !(ev.message.type === "text" && (String(ev.message.text).trim() === CS_TEXT || CS_OLD.indexOf(String(ev.message.text).trim()) >= 0)) && !isMember_(uid)) {
    const c = CACHE_(), k = "jn:" + hash_(uid).slice(0, 16);
    if (!c.get(k)) { c.put(k, "1", 21600); const w = welcomeInfo_(); lineApi_("message/reply", { replyToken: ev.replyToken, messages: [joinFlex_(w)] }); }
    return;
  }
  if (ev.type === "message" && ev.message && ev.message.type === "text" && (String(ev.message.text).trim() === CS_TEXT || CS_OLD.indexOf(String(ev.message.text).trim()) >= 0)) {
    let name = ""; try { const r = lineApi_("profile/" + uid); if (r && r.getResponseCode() === 200) name = JSON.parse(r.getContentText()).displayName || ""; } catch (e) {}
    const rr = lineApi_("message/reply", { replyToken: ev.replyToken, messages: [{ type: "text", text: "您好，感謝您聯繫赤貧軍團。\n\n請直接於此留言說明您的需求；如為訂單相關問題，請一併提供訂單編號或商品名稱。\n客服人員看到留言後將儘速回覆您，謝謝。" }] }); // 12-06 使用者：用語專業、請客人直接留言
    // 2026-11-10 使用者：客服直接在官方帳號聊天室回覆即可，不再推播到管理者私人 LINE；只留紀錄（回覆成功＝真事件才記）
    if (rr && rr.getResponseCode() === 200) { sysLog_(name || "LINE 使用者", "customer", "聯絡客服", "透過官方帳號選單要求客服", ""); cmpLog_(ev.source && ev.source.userId, "richmenu:cs"); }
  }
}
// 歡迎訊息＝主卡片＋熱門商品圖卡（可左右滑，最多 6 件：熱銷優先、再依後台排序，排除售完）
function welcomeMessages_(name, w) {
  const msgs = [welcomeFlex_(name, w)], car = productCarousel_(6);
  if (car) msgs.push(car);
  return msgs;
}
function productCarousel_(n) {
  const ps = rows_("products").map(product_).filter(p => p.active && p.stock !== 0 && p.images.length).sort((a, b) => (b.hot - a.hot) || a.sort - b.sort).slice(0, n);
  if (!ps.length) return null;
  // 12-14：同款實際已售未滿 5 件的「熱銷」改稱「老闆推薦」（同賣場 hotWord）
  const sold = {}; withSold_(rows_("products").map(product_)).forEach(p => { const k = p.group || p.id; sold[k] = (sold[k] || 0) + (p.sold || 0); });
  const img = src => /^drive:/.test(src) ? "https://lh3.googleusercontent.com/d/" + src.slice(6) + "=w1000" : /^https:/.test(src) ? src : LINE_SITE + src;
  const short = nm => String(nm).replace(/\s*[｜|]\s*/g, " ") || nm;
  const bubble = p => ({ type: "bubble", size: "kilo",
    hero: { type: "image", url: img(p.images[0]), size: "full", aspectRatio: "4:3", aspectMode: "cover", action: { type: "uri", uri: LIFF_URL + UTM + "#p=" + p.id } },
    body: { type: "box", layout: "vertical", spacing: "xs", paddingAll: "14px", contents: [
      { type: "text", text: short(p.name), weight: "bold", size: "md", color: "#1A2130", wrap: true, maxLines: 2 },
      p.brand ? { type: "text", text: p.brand, size: "xxs", color: "#C9362C", weight: "bold" } : { type: "filler" },
      { type: "box", layout: "baseline", spacing: "sm", contents: [
        { type: "text", text: "$" + p.price.toLocaleString(), weight: "bold", size: "lg", color: "#D7261E", flex: 0 },
        p.listPrice > p.price ? { type: "text", text: "$" + p.listPrice.toLocaleString(), size: "xs", color: "#8C8880", decoration: "line-through", flex: 0 } : { type: "filler" },
        p.preorder ? { type: "text", text: "即將開賣", size: "xxs", color: "#575D69", align: "end" } : (p.hot ? { type: "text", text: (sold[p.group || p.id] || 0) >= 5 ? "熱銷" : "老闆推薦", size: "xxs", color: "#D7261E", weight: "bold", align: "end" } : { type: "filler" })] }] },
    footer: { type: "box", layout: "vertical", paddingAll: "10px", contents: [{ type: "button", style: "secondary", height: "sm", action: { type: "uri", label: "查看商品", uri: LIFF_URL + UTM + "#p=" + p.id } }] } });
  const more = { type: "bubble", size: "kilo", body: { type: "box", layout: "vertical", justifyContent: "center", alignItems: "center", spacing: "md", paddingAll: "20px", backgroundColor: "#1D2129", contents: [
    { type: "image", url: LINE_SITE + "badge.png", size: "sm", aspectRatio: "1:1" },
    { type: "text", text: "看更多商品", weight: "bold", size: "lg", color: "#FFFFFF", align: "center" },
    { type: "text", text: "遙控車・鋰電池・改裝配件", size: "xs", color: "#B4AFA6", align: "center" },
    { type: "button", style: "primary", color: "#D7261E", height: "sm", margin: "md", action: { type: "uri", label: "前往賣場", uri: LIFF_URL + UTM } }] } };
  return { type: "flex", altText: "熱門商品推薦", contents: { type: "carousel", contents: ps.map(bubble).concat([more]) } };
}
function welcomeFlex_(name, w) {
  const btn = (label, uri, primary) => ({ type: "button", style: primary ? "primary" : "secondary", color: primary ? "#D7261E" : undefined, height: "sm", action: { type: "uri", label: label, uri: uri } });
  const body = [
    { type: "text", text: w ? "一鍵加入會員，領取 " + w.label : "一鍵加入赤貧軍團會員", weight: "bold", size: "xl", color: "#1A2130", wrap: true },
    { type: "text", text: (name ? name + " 您好，" : "您好，") + "感謝您加入官方帳號。按下方按鈕以 LINE 一鍵成為會員，免填資料。", size: "sm", color: "#575D69", wrap: true, margin: "md" },
    { type: "box", layout: "vertical", margin: "md", spacing: "xs", contents: [w ? "・入會禮 " + w.label : "", "・消費累積積分，1 點折 1 元", "・出貨、到店即時 LINE 通知", "・會員專屬優惠券與生日禮"].filter(Boolean)
      .map(t => ({ type: "text", text: t, size: "sm", color: "#1A2130", wrap: true })) }];
  if (w) body.push({ type: "box", layout: "vertical", margin: "lg", paddingAll: "14px", cornerRadius: "10px", backgroundColor: "#FFF1EF", borderColor: "#D7261E", borderWidth: "1px", contents: [
    { type: "text", text: "入會禮　" + w.label, weight: "bold", size: "lg", color: "#D7261E" },
    { type: "text", text: "折扣碼 " + w.code + (w.minSpend ? "・滿 $" + w.minSpend + " 可用" : "") + "・限用一次", size: "xs", color: "#575D69", margin: "sm", wrap: true },
    { type: "text", text: "使用期限：" + (w.expires || Utilities.formatDate(new Date(Date.now() + welcomeDays_() * 86400000), "Asia/Taipei", "yyyy/MM/dd")) + " 前", size: "xs", color: "#D7261E", weight: "bold", wrap: true },
    { type: "text", text: "以 LINE 登入賣場會員後，結帳時即可使用", size: "xs", color: "#575D69", wrap: true }] });
  return { type: "flex", altText: "歡迎加入赤貧軍團" + (w ? "，入會禮 " + w.label + " 已送上" : ""), contents: { type: "bubble",
    hero: { type: "image", url: LINE_SITE + "media/welcome.jpg?v=2", size: "full", aspectRatio: "3:2", aspectMode: "cover", action: { type: "uri", uri: LIFF_URL + UTM } },
    body: { type: "box", layout: "vertical", contents: body },
    footer: { type: "box", layout: "vertical", spacing: "sm", contents: [
      btn(w ? "一鍵加入會員・領 " + w.label.replace(/ ?(折價券|購物金)$/, "") : "一鍵加入會員", LIFF_URL + "?utm_source=LINE&utm_medium=join&utm_content=welcome#member", true), btn("先逛逛賣場", LIFF_URL + UTM)] } } };
}
const RICH_VER = "9"; // 9：各格帶 utm_content 記點擊（2026-11-30）
function lineSetup_() {
  const p = PROPS_();
  if (p.getProperty("RICHMENU_V") === RICH_VER) return { ok: true, done: true, result: p.getProperty("RICHMENU_RESULT") || "" };
  p.setProperty("RICHMENU_V", RICH_VER);
  const tk = p.getProperty("LINE_TOKEN"); if (!tk) return { ok: false, error: "no token" };
  const H = { Authorization: "Bearer " + tk };
  const W = 2500, Hh = 1686, cw = Math.floor(W / 3), rh = Math.floor(Hh / 2);
  const area = (c, r, action) => ({ bounds: { x: c * cw, y: r * rh, width: c === 2 ? W - 2 * cw : cw, height: r === 1 ? Hh - rh : rh }, action: action });
  const uri = (label, u) => ({ type: "uri", label: label, uri: u });
  const menu = { size: { width: W, height: Hh }, selected: true, name: "赤貧軍團主選單 v" + RICH_VER, chatBarText: "選單", areas: [
    area(0, 0, uri("逛賣場", LIFF_URL + "?utm_source=LINE&utm_medium=richmenu&utm_content=shop")),
    area(1, 0, uri("新品上架", LIFF_URL + "?utm_source=LINE&utm_medium=richmenu&utm_content=new#new")),
    area(2, 0, uri("入會禮", LIFF_URL + "?utm_source=LINE&utm_medium=richmenu&utm_content=gift#member")),
    area(0, 1, uri("我的訂單", LIFF_URL + "?utm_source=LINE&utm_medium=richmenu&utm_content=orders#orders")),
    area(1, 1, uri("電池充電", LINE_SITE + "?utm_source=LINE&utm_medium=richmenu&utm_content=battery#calc")),
    area(2, 1, { type: "message", label: "聯絡客服", text: CS_TEXT })] };
  const log = [];
  try {
    const old = p.getProperty("RICHMENU_ID");
    const c = UF_.fetch("https://api.line.me/v2/bot/richmenu", { method: "post", contentType: "application/json", headers: H, payload: JSON.stringify(menu), muteHttpExceptions: true });
    log.push("create " + c.getResponseCode());
    const id = JSON.parse(c.getContentText()).richMenuId; if (!id) throw new Error(c.getContentText().slice(0, 200));
    const img = UF_.fetch(LINE_SITE + "media/richmenu.jpg?v=" + RICH_VER).getBlob().getBytes();
    const u = UF_.fetch("https://api-data.line.me/v2/bot/richmenu/" + id + "/content", { method: "post", contentType: "image/jpeg", headers: H, payload: img, muteHttpExceptions: true });
    log.push("image " + u.getResponseCode());
    const d = UF_.fetch("https://api.line.me/v2/bot/user/all/richmenu/" + id, { method: "post", headers: H, muteHttpExceptions: true });
    log.push("default " + d.getResponseCode());
    p.setProperty("RICHMENU_ID", id);
    if (old && old !== id) { const x = UF_.fetch("https://api.line.me/v2/bot/richmenu/" + old, { method: "delete", headers: H, muteHttpExceptions: true }); log.push("delete old " + x.getResponseCode()); }
  } catch (e) { log.push("error " + String(e.message || e).slice(0, 200)); p.deleteProperty("RICHMENU_V"); }
  p.setProperty("RICHMENU_RESULT", log.join(", "));
  return { ok: true, result: log.join(", ") };
}

// 驗證歡迎卡片格式，並（只一次）推一則預覽給已綁定通知的管理者
function welcomePreview_() {
  const p = PROPS_(), msgs = welcomeMessages_("", welcomeInfo_());
  const v = lineApi_("message/validate/push", { messages: msgs });
  const res = { ok: true, validate: v ? v.getResponseCode() + " " + v.getContentText().slice(0, 200) : "no token" };
  if (v && v.getResponseCode() === 200 && !p.getProperty("WELCOME_PREVIEWED_2")) {
    p.setProperty("WELCOME_PREVIEWED_2", "1");
    json_(p.getProperty("LINE_USERS"), []).forEach(u => lineApi_("message/push", { to: u.id, messages: [{ type: "text", text: "【預覽】新版歡迎訊息（新好友加入時自動送出）" }].concat(msgs) }));
    res.sent = true;
  }
  return res;
}

// 客服通知（給管理者）：卡片顯示顧客、時間、來源；不附網址（使用者 11-08）
function csNotify_(name, preview) {
  const t = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy/MM/dd HH:mm");
  const row = (k, v) => ({ type: "box", layout: "baseline", spacing: "md", contents: [{ type: "text", text: k, size: "sm", color: "#8C8880", flex: 2 }, { type: "text", text: v, size: "sm", color: "#1A2130", weight: "bold", flex: 5, wrap: true }] });
  const msg = { type: "flex", altText: "【客服通知】顧客 " + name + " 等候回覆", contents: { type: "bubble", size: "kilo",
    header: { type: "box", layout: "vertical", backgroundColor: "#D7261E", paddingAll: "14px", contents: [{ type: "text", text: "客服通知", color: "#FFFFFF", weight: "bold", size: "lg" }, { type: "text", text: "顧客正在等候回覆", color: "#FFE3DF", size: "xs" }] },
    body: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "16px", contents: [row("顧客", name), row("時間", t), row("來源", "聯絡客服"),
      { type: "separator", margin: "md" }, { type: "text", text: "請至官方帳號聊天室回覆顧客", size: "xs", color: "#8C8880", margin: "md", wrap: true }] } } };
  if (preview) return msg;
  json_(PROPS_().getProperty("LINE_USERS"), []).forEach(u => lineApi_("message/push", { to: u.id, messages: [msg] }));
}
function csPreview_() {
  const p = PROPS_(), msg = csNotify_("（範例顧客）", true);
  const v = lineApi_("message/validate/push", { messages: [msg] }), res = { ok: true, validate: v ? v.getResponseCode() + " " + v.getContentText().slice(0, 200) : "" };
  if (v && v.getResponseCode() === 200 && !p.getProperty("CS_PREVIEWED")) {
    p.setProperty("CS_PREVIEWED", "1");
    json_(p.getProperty("LINE_USERS"), []).forEach(u => lineApi_("message/push", { to: u.id, messages: [{ type: "text", text: "【預覽】客服通知樣式" }, msg] }));
    res.sent = true;
  }
  return res;
}


/* ───────────── 裝箱計算（2026-11-09）─────────────
   商品填「包裝後」長寬高（公分）＋重量（公斤）→ 依各種擺放方向算一個箱子能裝幾件（取最多的方向），再受重量上限限制。
   7-11 賣貨便：包裹最長邊 45、三邊合計 105、10 公斤內（2026-11-25 改成照規定算，不再用 45×30×30 箱子近似）→ 把商品排成 a×b×c，找符合規定的最多件數。
   黑貓：用設定的紙箱內尺寸（homeBox，預設 40×30×20＝90 材），每箱 20 公斤內；材積級距由紙箱三邊合計決定。
   前台 admin.html 的 packCaps 必須跟這裡一致。 */
const CVS_MAX = 45, CVS_SUM = 105, CVS_KG = 10, HOME_KG = 20, PACK_PAD = 1; // 每邊多留 1 公分給包材／緩衝，不必塞到剛好
function dims_(v) { const a = String(v || "").split(/[,x×*\s]+/).map(Number).filter(n => n > 0); return a.length === 3 ? a : []; }
function fit_(box, d) {
  const P = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
  return Math.max.apply(null, P.map(p => Math.floor(box[0] / d[p[0]]) * Math.floor(box[1] / d[p[1]]) * Math.floor(box[2] / d[p[2]])));
}
let HOMEBOX_ = null; // 同一次執行只讀一次設定（product_ 每列都會用到）
function homeBox_() { if (!HOMEBOX_) { const b = dims_(getSettings_().homeBox); HOMEBOX_ = b.length ? b : [40, 30, 20]; } return HOMEBOX_; }
function homeSpec_() { const b = dims_(getSettings_().homeBox); if (!b.length) return ""; const t = b[0] + b[1] + b[2]; return t <= 60 ? "0001" : t <= 90 ? "0002" : t <= 120 ? "0003" : "0004"; }
function cvsFit_(d) { // 賣貨便規定：最長邊 ≤45、三邊合計 ≤105
  const P = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]; let best = 0;
  P.forEach(p => { const x = d[p[0]], y = d[p[1]], z = d[p[2]];
    for (let a = 1; a * x <= CVS_MAX; a++) for (let b = 1; b * y <= CVS_MAX; b++) for (let c = 1; c * z <= CVS_MAX; c++)
      if (a * x + b * y + c * z <= CVS_SUM) best = Math.max(best, a * b * c); });
  return best;
}
function packCaps_(dimsStr, kg) {
  const d = dims_(dimsStr).map(n => n + PACK_PAD); if (d.length < 3) return null;
  const byKg = (lim) => kg > 0 ? Math.floor(lim / kg) : Infinity;
  return { cvs: Math.min(cvsFit_(d), byKg(CVS_KG)), home: Math.max(1, Math.min(fit_(homeBox_(), d), byKg(HOME_KG))) }; // 放不進紙箱＝自己一箱
}

// 排程工作（2026-11-09）：逾期未付款取消、入會禮到期提醒。原本只在有人逛賣場時順便跑，改由 GitHub Actions 每小時打一次，不需要 Apps Script 觸發器授權。
// 兩個工作本身都冪等（restocked／r 記號），重複呼叫無害；15 分鐘內只會真的跑一次。
// 2026-11-09 使用者已填寄件人、要求直接處理 → 物流正式啟用（關測試模式、付款後自動建單），只跑一次
function migrateLogiLive_() {
  const p = PROPS_(); if (p.getProperty("MIG_LOGILIVE")) return; p.setProperty("MIG_LOGILIVE", "1");
  if (!logiCfg_().public.senderOk) { p.deleteProperty("MIG_LOGILIVE"); return; }
  setSetting_("logiOn", "TRUE"); setSetting_("logiStage", "FALSE"); setSetting_("logiAuto", "TRUE");
}
// 指令碼屬性清理（上限 500KB）：過期會員權杖、過期邀請、90 天前的物流通知記號；回報目前用量
function cleanProps_() {
  const p = PROPS_(), all = p.getProperties(), now = Date.now(); let del = 0, size = 0;
  Object.keys(all).forEach(k => {
    const v = all[k]; size += k.length + String(v).length;
    let drop = false;
    if (k.indexOf("MEM_") === 0) drop = (json_(v, {}).exp || 0) < now;
    else if (k.indexOf("INV_") === 0) drop = (json_(v, {}).exp || 0) < now;
    else if (k.indexOf("LGN_") === 0) drop = v === "1" || Number(v) < now - 90 * 86400000;
    if (drop) { p.deleteProperty(k); del++; }
  });
  return { deleted: del, kb: Math.round(size / 1024) };
}
// 7-11 取貨付款的單下單時不通知、等 Mac 取號後才推「寄件代碼已產生」；超過 20 分鐘還沒取到號（Mac 關機、斷網）就補發新訂單通知，請手動建單
function myshipWatch_() {
  const p = PROPS_(), now = Date.now(); let n = 0;
  // Mac 離線警報（12-01 使用者：「幫我隨時關注」）：bot 每 5 分鐘回報 MYSHIP_SEEN，超過 30 分鐘沒消息就推一次（6 小時內不重複），恢復時再推一次
  const seen = Number(p.getProperty("MYSHIP_SEEN") || 0), down = p.getProperty("MYSHIP_DOWN");
  if (seen && now - seen > 1800000 && !down) {
    p.setProperty("MYSHIP_DOWN", String(now));
    appPush_("alert", "賣貨便自動取號離線", "最後連線 " + ts_(new Date(seen)).slice(5, 16) + "・請確認 Mac 開機並連上網路", "admin.html");
    linePush_("【赤貧軍團】賣貨便自動取號離線\n最後連線：" + ts_(new Date(seen)).slice(5, 16) + "\n可能是 Mac 斷網、關機或睡眠，期間的新訂單不會自動取號。\n請確認 Mac 開機並連上網路；恢復後會自動補取號並通知。", "alert");
  } else if (down && now - seen < 600000) {
    p.deleteProperty("MYSHIP_DOWN"); linePush_("【赤貧軍團】賣貨便自動取號已恢復\n離線期間的訂單會自動補取號。", "alert"); appPush_("alert", "賣貨便自動取號已恢復", "離線期間的訂單會自動補取號", "admin.html");
  }
  rows_("orders").forEach(o => {
    if (String(o.shipMethod) !== SHIP_CVS || String(o.payMethod) !== "COD" || String(o.status) !== "新訂單" || !!String(o.preHold || "") || json_(o.shipments, []).length) return;
    const age = now - (Date.parse(String(o.preAt || o.createdAt).replace(" ", "T").slice(0, 16) + ":00+08:00") || 0);
    // 已因取號失敗 3 次發過手動卡片（MSF_≥3）就不再重發（12-18 同一張單收到兩張卡片）
    if (age < 1200000 || age > 10800000 || p.getProperty("MSW_" + o.orderNo) || Number(p.getProperty("MSF_" + o.orderNo) || 0) >= 3) return;
    p.setProperty("MSW_" + o.orderNo, "1"); lineNotifyOrder_(String(o.orderNo), "新訂單・自動取號未完成，請手動建立寄件單", "alert"); pushOrder_(String(o.orderNo), "alert", "自動取號未完成"); n++;
  });
  try { n += splitWatch_(rows_("orders"), now); } catch (e) { console.error("拆單監看 " + e); }
  return n;
}
/* 系統狀態燈號（12-23 使用者：LINE 官方通知額度滿了，後台放一個儀表板，綠燈正常、黃燈留意、紅燈異常）
   每項 { k, name, lv: g｜y｜r, text, go }；go＝點了要去的後台位置。只讀屬性與已載入的表，不打外部 API（LINE 額度快取 10 分鐘）。 */
function health_() {
  const p = PROPS_(), now = Date.now(), out = [], ago = t => { const m = Math.round((now - t) / 60000); return m < 1 ? "剛剛" : m < 60 ? m + " 分鐘前" : m < 1440 ? Math.round(m / 60) + " 小時前" : Math.round(m / 1440) + " 天前"; };
  const add = (k, name, lv, text, go) => out.push({ k: k, name: name, lv: lv, text: text, go: go || "" });
  const tOf = o => Date.parse(String(o.preAt || o.createdAt).replace(" ", "T").slice(0, 16) + ":00+08:00") || 0;
  // 1 自動取號電腦：bot 每 5 分鐘回報
  const seen = Number(p.getProperty("MYSHIP_SEEN") || 0), host = String(p.getProperty("MYSHIP_HOST") || "").replace(/\.local$/, "");
  add("bot", "自動取號電腦", !seen || now - seen > 1800000 ? "r" : now - seen > 600000 ? "y" : "g",
    (!seen ? "從未連線" : (now - seen > 1800000 ? "離線・最後連線 " : "連線正常・") + ago(seen)) + (host ? "・" + host : ""));
  // 2 賣貨便登入：bot 回報警示（登入失效等）之後還沒成功取過號＝紅燈
  const al = json_(p.getProperty("MYSHIP_ALERT"), null), done = Number(p.getProperty("MYSHIP_DONE") || 0);
  if (al && al.at > done && now - al.at < 86400000 && !/EZPost|郵局/.test(String(al.msg || ""))) add("login", "賣貨便登入", "r", "自動取號暫停・" + String(al.msg || "請在負責的電腦點「賣貨便重新登入」").slice(0, 60));
  else add("login", "賣貨便登入", "g", done ? "正常・最後取號 " + ago(done) : "正常");
  // 2b 郵局 EZPost：每天會被登出；有郵局單在等才是紅燈，沒有單只是黃燈提示
  const ezOut = Number(p.getProperty("POST_EZ_OUT") || 0), postWait = postPending_().length;
  if (ezOut && postWait) add("post", "郵局 EZPost", "r", postWait + " 張郵局訂單等待取號・點這裡輸入驗證碼登入", "ezlogin");
  else if (ezOut) add("post", "郵局 EZPost", "y", "未登入・" + ago(ezOut) + "被登出・有郵局訂單時才需要登入", "ezlogin");
  else add("post", "郵局 EZPost", "g", postWait ? postWait + " 張郵局訂單取號中" : "登入中");
  // 2c 感熱機（12-24）：printd 每 6 秒回報；取號電腦在線但感熱機沒接＝黃燈（手動印單不受影響）
  const pr = json_(p.getProperty("PRINTER"), null), prLive = pr && now - pr.at < 90000;
  // 12-29 使用者：感熱機平常不開、需要才開 → 沒在跑＝綠燈「未開啟・需要列印時再開」，不再顯示黃燈提醒；開著但印表機有問題才黃燈
  { const want = !p.getProperty("PRINTER_OFF");
    add("printer", "感熱機", !prLive && !want || prLive && pr && pr.ok ? "g" : "y", prLive ? (pr.ok ? "已連線" : "未連線・" + String(pr.msg || "請檢查 USB 與電源").slice(0, 40)) : want ? "啟動中・約 5 分鐘內連線" : "未開啟・需要列印時在訂單頁按「開啟感熱機」"); }
  // 3 待取號訂單
  // 郵局先匯款的單付款後才取號 → 從付款時間起算
  const tReady = o => (String(o.paidAt || "") && Date.parse(String(o.paidAt).replace(" ", "T").slice(0, 19) + "+08:00")) || tOf(o);
  const all = rows_("orders"), pend = myshipPending_().concat(postPending_()), late = pend.filter(o => now - tReady(o) > 1200000);
  add("pend", "待取號訂單", late.length ? "r" : pend.length ? "y" : "g", late.length ? late.length + " 張超過 20 分鐘未取號，請手動建立寄件單" : pend.length ? pend.length + " 張取號中" : "沒有待取號的訂單", "orders:新訂單");
  // 4 拆單
  const gs = {}; all.forEach(o => { const k = String(o.splitOf || ""); if (k && now - tOf(o) < 3 * 86400000) gs[k] = 1; });
  const ks = Object.keys(gs), bad = ks.filter(k => p.getProperty("MSSPLIT_" + k) === "bad"), wait = ks.filter(k => !p.getProperty("MSSPLIT_" + k));
  add("split", "7-11 拆單", bad.length ? "r" : wait.length ? "y" : "g", bad.length ? bad.length + " 批取號不完整，請手動補建" : wait.length ? wait.length + " 批取號確認中" : ks.length ? "近 3 天 " + ks.length + " 批・全部已取號" : "近 3 天沒有拆單", bad.length ? "order:" + bad[0] : "");
  // 5 LINE 官方帳號額度
  const c = CACHE_(); let q = json_(c.get("hq_line"), null); if (!q) { q = lineQuota_(); c.put("hq_line", JSON.stringify(q), 600); }
  if (q.limit < 0) add("line", "LINE 官方額度", "g", "不限量・本月已用 " + q.used + " 則");
  else if (!q.limit) add("line", "LINE 官方額度", "y", "查詢失敗");
  else add("line", "LINE 官方額度", q.used >= q.limit ? "r" : q.used >= q.limit * 0.8 ? "y" : "g", (q.used >= q.limit ? "本月已用完（" : "本月已用 ") + q.used + "／" + q.limit + (q.used >= q.limit ? "）・通知改看 App 推播與這裡，下個月 1 日恢復" : ""));
  // 6 App 推播：有沒有裝置在收
  const dev = rows_("devices"), recent = dev.filter(d => now - (Date.parse(String(d.lastAt || d.at).replace(" ", "T") + "+08:00") || 0) < 30 * 86400000);
  add("push", "App 推播", !dev.length ? "r" : recent.length ? "g" : "y", !dev.length ? "沒有裝置開啟通知（LINE 額度用完時會收不到任何通知）" : recent.length + " 台裝置接收中" + (recent.length < dev.length ? "・" + (dev.length - recent.length) + " 台超過 30 天沒開 App" : ""));
  // 7 匯款待確認（郵局寄送：客人回報末五碼、還沒標已付款）
  const tr = all.filter(o => String(o.payMethod) === "Transfer" && String(o.payStatus) !== "paid" && String(o.status) !== "已取消" && String(o.payRef || ""));
  add("pay", "匯款待確認", tr.length ? "y" : "g", tr.length ? tr.length + " 筆客人已回報末五碼，確認入帳後請標記已付款" : "沒有待確認的匯款", tr.length ? "order:" + tr[0].orderNo : "");
  // 8 未取貨／退件（近 7 天）
  const d7 = Utilities.formatDate(new Date(now - 7 * 86400000), "Asia/Taipei", "yyyy-MM-dd"), unc = unclaimed_().filter(x => x.date >= d7 && !x.ret); // 12-24：已標「退件已取回」的不再提醒
  add("back", "未取貨・退件", unc.length ? "y" : "g", unc.length ? "近 7 天 " + unc.length + " 件，記得到門市取回" : "近 7 天沒有", unc.length ? "order:" + unc[unc.length - 1].orderNo : "");
  // 9 系統排程（每 15 分鐘）
  const ca = Number(p.getProperty("CRON_AT") || 0);
  add("cron", "系統排程", !ca ? "y" : now - ca > 3600000 ? "r" : now - ca > 1800000 ? "y" : "g", ca ? "最後執行 " + ago(ca) : "等待第一次執行");
  { const u = ufToday_(), pc = Math.round(u / UF_LIMIT * 100); // 12-28：Apps Script 每日對外連線額度（用完全站停擺到隔天）
    add("quota", "系統每日額度", pc >= 90 ? "r" : pc >= 70 ? "y" : "g", "今天已用 " + u.toLocaleString() + "／" + UF_LIMIT.toLocaleString() + "（" + pc + "%）"); }
  // 12-31：指令碼屬性總量 Google 固定上限 500KB（無法調高）→ 系統狀態顯示用量，70% 黃燈、90% 紅燈
  try { const all = PROPS_().getProperties(), kb = Math.round(Object.keys(all).reduce((a, k) => a + k.length + String(all[k]).length, 0) / 1024), pc = Math.round(kb / 500 * 100);
    add("props", "後端設定空間", pc >= 90 ? "r" : pc >= 70 ? "y" : "g", kb + " KB／500 KB（" + pc + "%）"); } catch (e) {}
  return out;
}
/* 拆單監看（12-23 使用者：「拆單監控放進自動取號裡」）：同批（splitOf）要寄的每張（7-11、取貨付款、非預購、未取消）都要取到號。
   下單 30 分鐘後：全部取到＝記操作紀錄（第一次另推 App 通知「首例驗證通過」）；只取到一部分＝推 App＋LINE 警示，請手動補建；
   同批品項空白或包裹數不是 1＝資料異常也警示。每批只判定一次（MSSPLIT_<第一張編號>），3 天前的不再看。 */
function splitWatch_(all, now) {
  const p = PROPS_(), g = {}; let n = 0;
  all.forEach(o => { const k = String(o.splitOf || ""); if (k) (g[k] = g[k] || []).push(o); });
  Object.keys(g).forEach(k => {
    if (p.getProperty("MSSPLIT_" + k)) return;
    const sib = g[k], t0 = Date.parse(String(sib[0].createdAt).replace(" ", "T").slice(0, 16) + ":00+08:00") || 0, age = now - t0;
    if (age < 1800000 || age > 3 * 86400000) return;
    const ship = sib.filter(o => String(o.status) !== "已取消" && String(o.shipMethod) === SHIP_CVS && String(o.payMethod) === "COD" && !String(o.preHold || ""));
    const got = ship.filter(o => json_(o.shipments, []).length), bad = sib.filter(o => !json_(o.items, []).length || String(o.packages) !== "1");
    const who = String(sib[0].name) + "・" + sib.length + " 張（" + sib.map(o => String(o.orderNo).slice(-6)).join("、") + "）";
    if (bad.length || (got.length && got.length < ship.length)) {
      p.setProperty("MSSPLIT_" + k, "bad");
      const msg = bad.length ? "拆單資料異常：" + bad.map(o => o.orderNo).join("、") : "已取號 " + got.length + "／" + ship.length + " 張，未取號：" + ship.filter(o => !json_(o.shipments, []).length).map(o => o.orderNo).join("、") + "，請手動建立寄件單";
      appPush_("alert", "拆單取號不完整", who + "・" + msg, "admin.html#order=" + k);
      linePush_("【赤貧軍團】拆單取號不完整\n客人：" + who + "\n" + msg + "\n訂單：https://pianyi.tw/admin.html?openExternalBrowser=1#order=" + k, "alert");
      sysLog_("系統", "system", "拆單監看", who + "・" + msg, k); n++;
    } else if (ship.length && got.length === ship.length) {
      p.setProperty("MSSPLIT_" + k, "ok");
      sysLog_("系統", "system", "拆單監看", who + "・全部已取號", k);
      if (!p.getProperty("MSSPLIT_FIRST")) { p.setProperty("MSSPLIT_FIRST", k); appPush_("logi", "拆單首例驗證通過", who + "・每張都已取到寄件代碼", "admin.html#order=" + k); }
    } // 全部都還沒取號：由上面單張的 20 分鐘警示處理（Mac 離線另有警報），這裡等下一輪
  });
  return n;
}
/* ── 粉專影片同步到賣場短影音（12-20 使用者：賣場的短影片也要跟粉專同步）──
   每次排程看粉專 Reels／影片：11-15 之後新發、5～90 秒、還沒同步過的 → 下載 MP4＋封面 commit 到 media/fb/，
   先建成未上架（GitHub Pages 要 1–5 分鐘才看得到檔案），下一輪（≥10 分鐘後）才上架，客人不會看到壞掉的影片。
   文案裡有 pianyi.tw/p/<商品編號> 就自動連到那個商品。每輪最多 2 支（Apps Script 執行時間有限）。 */
function syncFbVideos_() {
  const pp = PROPS_(), pid = pp.getProperty("FB_PAGE_ID"), gh = pp.getProperty("GH_TOKEN"); if (!pid || !gh) return "no-config";
  const since = pp.getProperty("FBV_SINCE") || "2026-11-15T14:30:00+0000", done = json_(pp.getProperty("FBV_DONE"), ["1149342444560702", "1789965312083066"]);
  const vids = rows_("videos"), now = Date.now(); let n = 0, on = 0;
  // 上一輪建好、已超過 10 分鐘的 → 上架
  vids.filter(v => /^fb\d+$/.test(String(v.id)) && !bool_(v.active) && now - Date.parse(String(v.updatedAt || "")) > 600000).forEach(v => { upsert_("videos", "id", { id: String(v.id), active: "TRUE", updatedAt: new Date().toISOString() }); on++; });
  const list = [];
  ["video_reels", "videos"].forEach(ed => { try { (fbApi_(pid + "/" + ed + "?limit=10&fields=" + encodeURIComponent("id,created_time,description,length,source")).data || []).forEach(v => { if (!list.some(x => x.id === v.id) && (ed === "video_reels" || String(v.description || "").trim())) list.push(v); }); } catch (e) {} }); // 沒文案的「影片」多半是 FB 自動把相片貼文做成的動態，不收
  const put = (path, b64) => { const r = UF_.fetch("https://api.github.com/repos/" + GH_REPO + "/contents/" + path, { method: "put", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + gh, Accept: "application/vnd.github+json" }, payload: JSON.stringify({ message: "粉專影片同步 " + path, content: b64, branch: "main" }) });
    if (r.getResponseCode() >= 300 && r.getResponseCode() !== 422) throw new Error("GitHub " + r.getResponseCode()); };
  list.filter(v => /^\d{5,25}$/.test(String(v.id)) && String(v.created_time) > since && done.indexOf(String(v.id)) < 0 && v.source && Number(v.length) >= 5 && Number(v.length) <= 90 && !vids.some(x => String(x.id) === "fb" + v.id))
    .sort((a, b) => String(a.created_time).localeCompare(String(b.created_time))).slice(0, 2).forEach(v => {
      const blob = UF_.fetch(String(v.source), { muteHttpExceptions: true }).getBlob(); if (blob.getBytes().length > 30 * 1024 * 1024) { done.push(String(v.id)); return; }
      put("media/fb/" + v.id + ".mp4", Utilities.base64Encode(blob.getBytes()));
      let poster = ""; try { const t = (fbApi_(v.id + "?fields=" + encodeURIComponent("thumbnails{uri,is_preferred}")).thumbnails || {}).data || []; const u = (t.find(x => x.is_preferred) || t[0] || {}).uri;
        if (u) { put("media/fb/" + v.id + ".jpg", Utilities.base64Encode(UF_.fetch(u).getBlob().getBytes())); poster = "media/fb/" + v.id + ".jpg"; } } catch (e) {}
      const desc = String(v.description || ""), title = (desc.split("\n").map(x => x.replace(/#\S+/g, "").replace(/https?:\/\/\S+/g, "").replace(/[👉🔥]+/g, "").trim()).filter(Boolean)[0] || "老闆新影片").slice(0, 30);
      const m = desc.match(/pianyi\.tw\/p\/(p[0-9a-z]{1,20})/), minSort = Math.min(90, ...vids.map(x => Number(x.sort) || 0));
      upsert_("videos", "id", { id: "fb" + v.id, title: title, src: "media/fb/" + v.id + ".mp4", poster: poster, productId: m ? m[1] : "", active: "FALSE", sort: String(minSort - 1 - n), updatedAt: new Date().toISOString(), kind: "boss" });
      done.push(String(v.id)); n++;
    });
  pp.setProperty("FBV_DONE", JSON.stringify(done.slice(-200)));
  if (n || on) dropCatalog_();
  return { added: n, published: on };
}
/* 12-24 使用者：日結功能目前不需要 → 後台收銀拿掉「日結」分頁，改由排程自動日結。
   過午夜後的排程把前 7 天內有門市交易、還沒日結的日子補記一筆（零用金 0、實點＝應有現金、差額 0、備註「系統自動日結」），報表與紀錄照舊可查。 */
const REPORT_TO = "jerry0928211793@gmail.com"; // 12-24 使用者指定：月結算報表寄到這裡
function sendMail_(to, subject, html, attachments) { // Resend（網域 pianyi.tw，寄件人 noreply@pianyi.tw）
  const key = PROPS_().getProperty("RESEND_KEY"); if (!key) return { ok: false, error: "尚未設定寄信金鑰" };
  const res = UF_.fetch("https://api.resend.com/emails", { method: "post", contentType: "application/json", muteHttpExceptions: true, headers: { Authorization: "Bearer " + key },
    payload: JSON.stringify({ from: "赤貧軍團 <noreply@pianyi.tw>", to: [to], subject: subject, html: html, attachments: attachments && attachments.length ? attachments : undefined }) });
  const code = res.getResponseCode(); return code < 300 ? { ok: true } : { ok: false, error: "Resend " + code + " " + res.getContentText().slice(0, 120) };
}
function printQ_() { return json_(PROPS_().getProperty("PRINTQ"), []); }
const LABEL_SIZES = ["100x150", "80x120"]; // 12-24：100×150 標準、80×120（超商店家常用 8×12 公分）
function labelSize_(v) { v = String(v || getSettings_().labelSize || ""); return LABEL_SIZES.indexOf(v) >= 0 ? v : "100x150"; }
function printQAdd_(nos, by, all, size) { // 同一張單排隊中就不重複；all＝手動重印全部寄件單；size＝這次用的標籤尺寸（沒給＝設定的預設）
  if (!nos.length) return;
  const q = printQ_(); nos.forEach(no => { const x = q.find(y => y.no === no); if (x) { if (all) x.all = true; if (size) x.size = size; } else q.push({ no: no, at: Date.now(), by: String(by || ""), all: !!all, size: size || "" }); });
  PROPS_().setProperty("PRINTQ", JSON.stringify(q.slice(-100)));
}
function stickerLayout_(v) { // 貼紙版面（單位：點，8 點＝1mm；40×30 貼紙＝320×240）
  const n = (x, lo, hi, d) => { x = Math.round(Number(x)); return isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d; }, o = v || {};
  const t = (k, d) => ({ x: n((o[k] || {}).x, 0, 320, d.x), y: n((o[k] || {}).y, 0, 230, d.y), size: n((o[k] || {}).size, 12, 60, d.size) });
  const b = o.barcode || {};
  return { name: t("name", { x: 152, y: 0, size: 24 }), price: t("price", { x: 152, y: 32, size: 30 }), barcode: { x: n(b.x, 0, 320, 144), y: n(b.y, 0, 230, 66), h: n(b.h, 16, 200, 64), n: n(b.n, 1, 4, 2) } };
}
// 12-25 使用者：店裡感熱機（取號電腦）只給店長帳號用；老闆在自己地方，用自己電腦的印表機印（後台改開 PDF）
function stationOnly_(me) { if (!me || (me.role !== "owner" && me.user !== "maint")) throw new Error("店裡的感熱機只限店長帳號使用，請按「列印」用自己電腦的印表機印"); }
function printerOnline_() { const s = json_(PROPS_().getProperty("PRINTER"), null); return s && s.ok && Date.now() - s.at < 90000 ? s : null; }
function posAutoClose_() {
  const today = ts_(new Date()).slice(0, 10), done = {}, out = [];
  rows_("posdays").forEach(x => done[String(x.date)] = 1);
  for (let i = 1; i <= 7; i++) {
    const d = Utilities.formatDate(new Date(Date.now() - i * 86400000), "Asia/Taipei", "yyyy-MM-dd");
    if (d >= today || done[d]) continue;
    const s = posSum_(d); if (!s.count) continue;
    upsert_("posdays", "date", { date: d, float: 0, cashNet: s.cashNet, mobileNet: s.mobileNet, count: s.count, expected: s.cashNet, counted: s.cashNet, diff: 0, note: "系統自動日結", user: "系統", at: ts_(new Date()) });
    out.push(d);
  }
  return out.length ? out.join(",") : "none";
}
function tpeYm_() { return Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM"); }
function prevYm_(ym) { const [y, m] = ym.split("-").map(Number); return m === 1 ? (y - 1) + "-12" : y + "-" + ("0" + (m - 1)).slice(-2); }
// 12-28 使用者：伺服器、資料庫費用每月算進合售，使用量也要放進報表（含月報）。
//   每天一次（排程）記下：前一天的對外連線次數、資料庫大小、LINE 本月則數、網站空間 → 指令碼屬性 USAGE_yyyyMM。
//   自動化原則：一天只跑一次、約 4 次 UrlFetch（infra_stats、GitHub、LINE 額度 2）
function stickerSpec_() { const a = String(getSettings_().stickerSpec || "30,5").split(",").map(Number); return [a[0] >= 15 && a[0] <= 60 ? a[0] : 30, a[1] >= 1 && a[1] <= 10 ? a[1] : 5]; } // [高 mm, 間隙 mm]，寬固定 40
function usageSnap_() {
  const c = CacheService.getScriptCache(), today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMMdd");
  if (c.get("usnap:" + today)) return "skip"; c.put("usnap:" + today, "1", 90000);
  const p = PROPS_(), y = Utilities.formatDate(new Date(Date.now() - 86400000), "Asia/Taipei", "yyyyMMdd"), now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyyMM");
  const ym = y.slice(0, 6), u = json_(p.getProperty("USAGE_" + ym), { days: {} }); u.days = u.days || {};
  const uf = Number(c.get("uf:" + y)); if (uf) u.days[y.slice(6)] = uf;
  const cur = ym === now ? u : json_(p.getProperty("USAGE_" + now), { days: {} });
  try { const db = SB_() ? sbRpc_("infra_stats", {}) : null; if (db && db.db_bytes) { cur.dbLast = Number(db.db_bytes); cur.dbMax = Math.max(Number(cur.dbMax) || 0, cur.dbLast); } } catch (e) {}
  try { const q = lineQuota_(); if (q && q.limit) { cur.lineUsed = q.used; cur.lineLimit = q.limit; } } catch (e) {}
  try { const r = UF_.fetch("https://api.github.com/repos/" + GH_REPO, { headers: { Authorization: "Bearer " + p.getProperty("GH_TOKEN"), "User-Agent": "chipin" }, muteHttpExceptions: true });
    if (r.getResponseCode() === 200) cur.repoKB = Number(JSON.parse(r.getContentText()).size) || 0; } catch (e) {}
  cur.at = ts_(new Date());
  p.setProperty("USAGE_" + ym, JSON.stringify(u)); if (cur !== u) p.setProperty("USAGE_" + now, JSON.stringify(cur));
  return "ok";
}
function usageMonths_() { const all = PROPS_().getProperties(), out = {}; Object.keys(all).filter(k => /^USAGE_\d{6}$/.test(k)).forEach(k => out[k.slice(6)] = json_(all[k], {})); return out; }
function fixedExps_() { return json_(PROPS_().getProperty("FIXED_EXP"), []).map(f => Object.assign({ to: "", skip: [] }, f, { skip: Array.isArray(f.skip) ? f.skip : [] })); }
function fixedExpsSave_(L) { PROPS_().setProperty("FIXED_EXP", JSON.stringify(L)); }
// 固定費用自動列入：每項從起始月份（最多回補 3 個月）到本月，到了設定的日子就產生一筆支出；id 固定（fx_<項目>_<年月>）所以重跑不會重複
function fixedExpRun_() {
  const L = fixedExps_(); if (!L.length) return 0;
  const today = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd"), cur = tpeYm_(), have = {}; let n = 0;
  rows_("expenses").forEach(x => { if (/^fx_/.test(String(x.id))) have[String(x.id)] = 1; });
  let oldest = cur; for (let i = 0; i < 3; i++) oldest = prevYm_(oldest);
  L.forEach(f => {
    for (let ym = f.from > oldest ? f.from : oldest; ym <= cur; ym = (([y, m]) => m === 12 ? (y + 1) + "-01" : y + "-" + ("0" + (m + 1)).slice(-2))(ym.split("-").map(Number))) {
      if ((f.to && ym > f.to) || f.skip.indexOf(ym) >= 0) continue;
      const date = ym + "-" + ("0" + f.day).slice(-2), id = "fx_" + f.id + "_" + ym.replace("-", "");
      if (date > today || have[id]) continue;
      upsert_("expenses", "id", { id: id, date: date, item: f.item, amount: String(f.amount), note: f.note ? "固定費用・" + f.note : "固定費用", scope: "all", payer: f.payer, cat: f.cat === "hr" ? "hr" : "" }); n++;
    }
  });
  return n;
}
function cron_() {
  try { migrateNoEcpay_(); migrateLogiLive_(); } catch (e) {}
  const c = CACHE_(); if (c.get("cronRan3")) return { ok: true, skipped: true }; c.put("cronRan3", "1", 900);
  const res = { ok: true, at: ts_(new Date()) };
  try { PROPS_().setProperty("CRON_AT", String(Date.now())); } catch (e) {} // 系統狀態燈號：排程最後執行時間
  try { res.msWatch = myshipWatch_(); } catch (e) { res.msWatch = String(e.message || e).slice(0, 80); }
  try { const c = CACHE_(), b = json_(c.get("trkbuf"), null); if (b && b.rows && b.rows.length) { const lk = LOCK_(); if (lk.tryLock(5000)) try { const b2 = json_(c.get("trkbuf"), null); if (b2 && b2.rows.length) { trafficAppend_(b2.rows); c.remove("trkbuf"); } } finally { lk.releaseLock(); } } } catch (e) {} // 12-29 流量緩衝沒滿也要寫進去
  try { res.preConfirm = preConfirmSweep_(); } catch (e) { res.preConfirm = String(e.message || e).slice(0, 80); }
  try { res.digest = digestFlush_(); } catch (e) { res.digest = String(e.message || e).slice(0, 80); }
  // 12-30：額度超過 85% 時排程只做必要的（過期訂單、排程推播、到貨通知），其餘留到明天，保留額度給客人下單
  // Google 的額度是「第一次呼叫後 24 小時」才重置（不是半夜），我們的計數半夜歸零 → 前一天超過 85% 的話，早上 10 點前也維持節省模式
  const ufY = Number(CacheService.getScriptCache().get("uf:" + Utilities.formatDate(new Date(Date.now() - 86400000), "Asia/Taipei", "yyyyMMdd"))) || 0, hr = Number(Utilities.formatDate(new Date(), "Asia/Taipei", "H"));
  if (ufToday_() > UF_LIMIT * 0.85 || (hr < 10 && ufY > UF_LIMIT * 0.85)) {
    try { expireOrders_(true); res.expire = "ok"; } catch (e) {}
    try { res.pushSched = pushSchedRun_(); } catch (e) {}
    try { res.restock = restockNotify_(); } catch (e) {}
    res.saver = "額度節省模式"; return res;
  }
  try { res.usage = usageSnap_(); } catch (e) { res.usage = String(e.message || e).slice(0, 80); }
  try { res.fixedExp = fixedExpRun_(); } catch (e) { res.fixedExp = String(e.message || e).slice(0, 80); }
  try { expireOrders_(true); res.expire = "ok"; } catch (e) { res.expire = String(e.message || e).slice(0, 100); }
  try { CACHE_().remove("wrem"); remindWelcome_(); res.remind = "ok"; } catch (e) { res.remind = String(e.message || e).slice(0, 100); }
  try { catalogCached_(); res.warm = SB_() ? snapCron_() : "ok"; } catch (e) {} // 順便預熱型錄快取（Supabase 模式：快照超過 25 分鐘就重建）
  try { if (!c.get("ptrem")) { c.put("ptrem", "1", 21600); remindPoints_(); } res.ptrem = "ok"; } catch (e) { res.ptrem = String(e.message || e).slice(0, 80); }
  try { if (!c.get("clean")) { c.put("clean", "1", 21600); res.props = cleanProps_(); } } catch (e) {}
  try { const l = logiCfg_().public; res.logi = (l.enabled ? "on" : "off") + "/" + (l.stage ? "stage" : "live") + "/" + (l.auto ? "auto" : "manual") + "/" + (l.senderOk ? "senderOk" : "senderMissing"); } catch (e) {} // 只回狀態，不含寄件人資料
  try { res.posAuto = posAutoClose_(); } catch (e) { res.posAuto = String(e.message || e).slice(0, 80); }
  try { res.fbv = syncFbVideos_(); } catch (e) { res.fbv = String(e.message || e).slice(0, 100); }
  try { res.pushDaily = pushDaily_(); } catch (e) { res.pushDaily = String(e.message || e).slice(0, 80); }
  try { res.pushSched = pushSchedRun_(); } catch (e) { res.pushSched = String(e.message || e).slice(0, 80); }
  try { res.trRemind = remindTransfers_(); } catch (e) { res.trRemind = String(e.message || e).slice(0, 80); }
  try { res.paid = syncPaid_(); } catch (e) { res.paid = String(e.message || e).slice(0, 100); }
  try { res.fees = syncFees_(); } catch (e) { res.fees = String(e.message || e).slice(0, 100); }
  // 2026-11-30 新功能的排程：購物車提醒、生日禮（每天一次）、到貨通知補送、商品分享頁初次建立
  try { res.cart = remindCarts_(); } catch (e) { res.cart = String(e.message || e).slice(0, 80); }
  try { if (!c.get("bday")) { const n = remindBirthdays_(); if (Number(Utilities.formatDate(new Date(), "Asia/Taipei", "H")) >= 10) c.put("bday", "1", 21600); res.bday = n; } } catch (e) { res.bday = String(e.message || e).slice(0, 80); }
  try { res.restock = restockNotify_(); } catch (e) {}
  try { res.preRel = preRelease_(); } catch (e) { res.preRel = String(e.message || e).slice(0, 80); }
  try { res.lowStock = lowStockCheck_(); } catch (e) { res.lowStock = String(e.message || e).slice(0, 80); }
  try { res.ref = refGrant_(); } catch (e) { res.ref = String(e.message || e).slice(0, 80); }
  try { res.inv = invAuto_(); } catch (e) { res.inv = String(e.message || e).slice(0, 80); }
  try { res.join = remindJoin_(); } catch (e) { res.join = String(e.message || e).slice(0, 80); }
  try { if (!c.get("lstat")) { c.put("lstat", "1", 10800); res.linestats = lineStatsSync_(); } } catch (e) { res.linestats = String(e.message || e).slice(0, 80); }
  try { if (!c.get("fbstat")) { c.put("fbstat", "1", 10800); res.fbstats = fbStatsSync_(); } } catch (e) { res.fbstats = String(e.message || e).slice(0, 80); }
  try { res.fbNew = fbNewProductPost_(); } catch (e) { res.fbNew = String(e.message || e).slice(0, 120); }
  try { const pp = PROPS_(); if (!pp.getProperty("MIG_SHARE1")) { pp.setProperty("MIG_SHARE1", "1"); res.share = ADMIN.admin_shareAll().pages; } } catch (e) { res.share = String(e.message || e).slice(0, 80); }
  return res;
}

/* 型錄快取（2026-11-09 使用者：從 LINE 點進賣場要等很久）：
   catalog_ 每次要讀商品、影片、設定、訂單（算已售）四張表，加上冷啟動要 4–8 秒。結果放 CacheService 1 小時；
   後台任何寫入、下單、庫存變動都會清掉，所以不會看到舊資料。單一快取值上限 100KB，超過就不快取。 */
// catalogCached_／dropCatalog_／型錄快照在 Db.gs


/* ───────────── 後台操作紀錄（2026-11-09）─────────────
   每個後台寫入動作（含失敗與登入）都記一列：時間、帳號、角色、動作、白話內容、對象。密碼、金鑰、權杖一律不記。
   商品、設定、訂單狀態、權限這幾類會比對修改前後，寫出「售價 1200→1100」這種差異。
   非超級管理員做了敏感動作（刪除、付款狀態、權限、金流物流設定）會即時推 LINE 給管理者。 */
const AUDIT_NAME = {
  login: "登入", loginFail: "登入失敗", admin_saveProduct: "儲存商品", admin_deleteProduct: "刪除商品", admin_invReceive: "點貨入庫", admin_ezLogin: "郵局登入（輸入驗證碼）", admin_purchaseArrive: "登記到貨（未建商品）", admin_barcodeAssign: "產生店內條碼", admin_barcodeSet: "設定條碼", admin_stocktakeSave: "儲存盤點單", admin_stocktakeFinish: "完成盤點", admin_stocktakeDelete: "刪除盤點單", admin_posSale: "門市結帳", admin_bulkProducts: "批次編輯商品", admin_posReturn: "門市退貨", admin_posClose: "收銀日結", admin_saveVideo: "儲存短影音", admin_deleteVideo: "刪除短影音",
  admin_setTag: "訂單標記", admin_modFee: "刷機送改費用", admin_trRemind: "匯款回報提醒", admin_setShipAfter: "指定出貨日", admin_preConfirm: "預購確認／取消", admin_itemPartner: "品項改合售", admin_saveCode: "儲存折扣碼", admin_deleteCode: "刪除折扣碼", admin_orderStatus: "變更訂單", admin_deleteOrder: "刪除訂單", admin_saveSettings: "修改設定",
  admin_saveUser: "帳號權限", admin_deleteUser: "刪除帳號", admin_renameUser: "帳號改名", admin_changeLogin: "變更自己的帳號密碼", admin_saveEcpay: "修改金流設定", admin_upload: "上傳檔案",
  admin_trashFile: "刪除檔案", admin_logiCreate: "建立寄件單", admin_setTracking: "填寄件代碼", admin_postSent: "郵局已寄出", admin_sortProducts: "調整商品順序", admin_returnCollected: "退件已取回", admin_itemConsign: "品項改由老闆出貨（代售）", admin_setShipper: "設定出貨人", admin_consignAll: "整單改由老闆出貨（代售）", admin_preRelease: "預購到貨出貨", admin_invIssue: "開立發票", admin_invVoid: "作廢發票", admin_saveInvoiceKeys: "修改發票金鑰", admin_logiPrint: "列印託運單", admin_myshipLabel: "列印賣貨便寄件單", admin_printLabels: "感熱機列印寄件單", admin_saveFixedExp: "設定固定費用", admin_fixedExpAct: "固定費用略過／停止", admin_stationPush: "老闆感熱機列印寄件單", admin_printStickers: "感熱機列印條碼貼紙", admin_saveStickerLayout: "調整條碼貼紙版面", admin_savePrinter: "修改感熱機設定", admin_printTest: "感熱機測試列印", admin_printPreview: "寄件單預覽", admin_shipPaidBy: "記錄郵資付款人", admin_logiPrintBatch: "批次列印託運單", admin_saveExpense: "登錄／修改支出", admin_saveWithdrawal: "登錄提領", admin_deleteWithdrawal: "刪除提領",
  admin_deleteExpense: "刪除支出", admin_savePurchase: "登錄採購／到貨", admin_deletePurchase: "刪除採購單", admin_importPurchases: "匯入採購單", admin_purchasePay: "採購單付款方式", admin_lineInvite: "產生 LINE 授權邀請", admin_lineInviteSelf: "綁定自己的 LINE", admin_lineUnbindUser: "解除 LINE 綁定", lineBind: "LINE 綁定帳號", lineLogin: "LINE 登入後台", lineLoginFail: "LINE 登入後台失敗", admin_lineSave: "修改 LINE 權杖", admin_lineBind: "產生 LINE 綁定碼", admin_lineUnbind: "移除 LINE 接收者", admin_lineTest: "傳送 LINE 測試",
  admin_setGithubToken: "設定 GitHub 權杖", admin_setLoginSecret: "設定 LINE 登入金鑰", admin_trafficPurge: "清除測試流量", admin_logiProbe: "物流連線測試",
  admin_reviewSet: "管理評價", admin_reviewDelete: "刪除評價", admin_pushSend: "LINE 推播", admin_shareAll: "重建商品分享頁" };
const SET_NAME = { homeOn: "郵局寄送", arriveNoticeOn: "到店通知", welcomeMsgOn: "入會歡迎與入會禮通知", refNoticeOn: "推薦獎勵通知", adminLineOff: "管理通知不傳 LINE", labelAuto: "取號後自動列印寄件單", labelSize: "寄件單標籤尺寸", stickerFields: "條碼貼紙內容", lineAdminViaApp: "管理通知改用 App", homeCod: "郵局貨到付款", bankInfo: "轉帳資訊", transferDays: "轉帳期限天數", shipFee: "郵局運費", shipFeeCvs: "7-11 運費", shipFeeCvsBig: "7-11 大材積運費", freeShipOver: "免運門檻", lineUrl: "LINE 聯絡網址", notice: "公告內容", noticeTitle: "公告標題", noticeImg: "公告圖片", ordersOpen: "開放下單", requireLine: "需 LINE 會員",
  shipBarOn: "免運公告條", shipBar: "免運公告文字", feeCardPct: "信用卡費率", feeCardMin: "信用卡最低", feeCardOrder: "信用卡處理費", feeAtmPct: "ATM 費率", feeAtmMin: "ATM 最低", feeSplit: "手續費分攤",
  welcomeCode: "入會禮", birthdayCode: "生日禮", cartRemindOn: "購物車提醒", reviewShow: "賣場顯示評價", joinRemindOn: "入會提醒", orderNoticeOn: "訂單成立通知", shipNoticeOn: "出貨通知", noPickLimit: "未取貨停權次數", payoutThru: "賣貨便已撥款至", reviewOn: "取件後邀請評價", restockOn: "到貨通知", welcomeDays: "入會禮天數", welcomeRemind: "到期提醒天數", hotWords: "熱門搜尋", capital: "初始資金", pointsOn: "會員積分", pointRate: "積分比例", pointMaxPct: "積分折抵上限",
  logiOn: "綠界物流", logiStage: "物流測試模式", logiAuto: "自動建單", senderName: "寄件人", senderPhone: "寄件手機", senderZip: "寄件郵遞區號", senderAddr: "寄件地址", logiSize: "黑貓材積",
  logiFeeCvs: "交貨便運費成本", logiFeeHome: "黑貓運費成本", homeBox: "黑貓紙箱", lowStock: "低庫存提醒門檻", bundles: "套組優惠", giftOn: "滿額贈", giftMin: "滿額贈門檻", giftText: "滿額贈贈品", giftPid: "滿額贈商品", giftStart: "滿額贈開始", giftEnd: "滿額贈結束", fbPixelId: "FB 像素 ID", refOn: "推薦好友", refPts: "推薦人獎勵", refNewPts: "新客獎勵", refCap: "推薦每月上限", invoiceOn: "電子發票" };
const AUDIT_ALERT = /^admin_(lineInvite|lineUnbindUser|deleteOrder|deleteProduct|deleteCode|deleteUser|saveUser|saveEcpay|lineSave|setGithubToken|setLoginSecret|deleteExpense)$/;
const PROD_FIELDS = { name: "名稱", price: "售價", listPrice: "原價", stock: "庫存", active: "上架", preorder: "即將開賣", hot: "熱銷", cost: "成本", commission: "分潤%", splitMode: "拆帳方式", supplier: "貨主", category: "分類" };
function auditBefore_(a, r) {
  try {
    if (a === "admin_saveProduct" && r.product && r.product.id) return rows_("products").map(product_).find(p => p.id === String(r.product.id)) || null;
    if (a === "admin_deleteProduct") return rows_("products").map(product_).find(p => p.id === String(r.id)) || null;
    if (a === "admin_saveSettings") return getSettings_();
    if (a === "admin_orderStatus") { const nos = r.orderNos || [r.orderNo]; return rows_("orders").filter(o => nos.indexOf(String(o.orderNo)) >= 0).map(o => ({ no: String(o.orderNo), status: String(o.status), pay: String(o.payStatus) })); }
    if (a === "admin_saveUser" || a === "admin_deleteUser") { const u = users_()[String(r.name || "")]; return u ? { role: u.role, perms: permsOf_(u) } : null; }
  } catch (e) {}
  return null;
}
function auditDetail_(a, r, b, out) {
  const v = x => x === true ? "是" : x === false ? "否" : String(x === undefined || x === null || x === "" ? "（空）" : x);
  const PAY = { paid: "已付款", unpaid: "未付款", awaiting: "待付款", failed: "付款失敗" };
  switch (a) {
    case "admin_saveProduct": {
      const p = r.product || {};
      if (!b) return ["新增商品「" + p.name + "」售價 $" + p.price, String(out && out.id || "")];
      const ch = Object.keys(PROD_FIELDS).filter(k => p[k] !== undefined && String(p[k] === true ? "true" : p[k] === false ? "false" : p[k]) !== String(b[k] === true ? "true" : b[k] === false ? "false" : b[k]))
        .map(k => PROD_FIELDS[k] + " " + v(b[k]) + "→" + v(p[k]));
      if (JSON.stringify(p.images || []) !== JSON.stringify(b.images || [])) ch.push("圖片 " + (b.images || []).length + "→" + (p.images || []).length + " 張");
      if (String(p.desc || "") !== String(b.desc || "")) ch.push("商品介紹");
      return ["「" + b.name + "」" + (ch.length ? ch.join("、") : "無變更"), String(p.id)];
    }
    case "admin_deleteProduct": return ["「" + (b ? b.name : r.id) + "」", String(r.id)];
    case "admin_saveSettings": {
      const SECRET = /^(sender(Phone|Addr|Name))$/;
      const ch = Object.keys(r.settings || {}).filter(k => b && String(r.settings[k]) !== String(b[k] === true ? "TRUE" : b[k] === false ? "FALSE" : b[k]))
        .map(k => (SET_NAME[k] || k) + (SECRET.test(k) ? "（已修改）" : " " + v(b[k]) + "→" + v(r.settings[k])));
      return [ch.join("、") || "無變更", ""];
    }
    case "admin_orderStatus": {
      const nos = r.orderNos || [r.orderNo];
      return [(b || []).map(o => o.no + " " + (r.field === "payStatus" ? "付款 " + (PAY[o.pay] || o.pay) + "→" + (PAY[r.value] || r.value) : o.status + "→" + r.value)).join("；") || nos.join("、"), nos.join(",")];
    }
    case "admin_deleteOrder": return ["訂單 " + r.orderNo, String(r.orderNo)];
    case "admin_saveCode": return ["折扣碼 " + ((r.codeObj || {}).code || "") + "・" + (((r.codeObj || {}).type === "amount") ? "折 $" : "打折 ") + ((r.codeObj || {}).value || "") + ((r.codeObj || {}).active ? "" : "（停用）"), String((r.codeObj || {}).code || "")];
    case "admin_deleteCode": return ["折扣碼 " + r.code, String(r.code)];
    case "admin_renameUser": return ["帳號 " + r.name + " → " + r.newName, String(r.newName || "")];
    case "admin_saveUser": return ["帳號 " + (r.name || "（邀請網址）") + "：" + (b ? (ROLES[b.role] || b.role) + "→" : "新增 ") + (ROLES[r.role] || r.role) + (r.role === "custom" ? "（" + (r.perms || []).join("、") + "）" : "") + (r.pass ? "・重設密碼" : ""), String(r.name)];
    case "admin_deleteUser": return ["帳號 " + r.name, String(r.name)];
    case "admin_lineInvite": case "admin_lineUnbindUser": return ["帳號 " + r.name, String(r.name)];
    case "admin_changeLogin": return [r.newUser && r.newUser !== r.me.user ? "帳號改名為 " + r.newUser + "・變更密碼" : "變更密碼", ""];
    case "admin_logiCreate": case "admin_logiPrint": return ["訂單 " + r.orderNo + (r.again ? "（重新建單）" : ""), String(r.orderNo)];
    case "admin_logiPrintBatch": return [(r.orderNos || []).length + " 筆訂單", (r.orderNos || []).join(",")];
    case "admin_importPurchases": return ["採購單 " + (r.poNo || "") + "・" + (r.items || []).length + " 項・$" + (r.items || []).reduce((t, x) => t + (Number(x.qty) || 0) * (Number(x.unitCost) || 0), 0), String(r.poNo || "")];
    case "admin_savePurchase": { const x = r.purchase || {}; return [(x.item || "") + " ×" + (x.qty || "") + " @" + (x.unitCost || "") + "・到貨 " + (x.arrivals || []).reduce((t, v) => t + (Number(v.qty) || 0), 0), String(x.id || "")]; }
    case "admin_saveWithdrawal": { const x = r.withdrawal || {}; return [({ partner: "合售・", prepay: "預收款支付貨款・", invest: "增資・" }[x.book] || "代售・") + (x.who || "") + " $" + (x.amount || "") + (x.method ? "・" + x.method : ""), String(x.id || "")]; }
    case "admin_saveExpense": return [((r.expense || {}).item || "") + " $" + ((r.expense || {}).amount || ""), String((r.expense || {}).id || "")];
    case "admin_saveVideo": return ["「" + ((r.video || {}).title || "") + "」", String((r.video || {}).id || "")];
    case "admin_upload": return [String(r.name || "") + "（" + String(r.mime || "") + "）", ""];
    case "admin_saveEcpay": return ["金鑰／模式（內容不記錄）", ""];
    case "loginFail": return ["帳號「" + String(r.user || "") + "」", ""];
    case "admin_ezLogin": return ["送出驗證碼", ""];
    default: { const t = r.id || r.orderNo || r.code || r.name || ""; return [t ? String(t) : "", String(t)]; }
  }
}
function audit_(me, a, r, before, err, out) {
  try {
    const d = auditDetail_(a, r, before, out), detail = (err ? "【失敗】" + err + "　" : "") + d[0];
    appendRows_("audit", [[ts_(new Date()), String(me.user || ""), String(me.role || ""), AUDIT_NAME[a] || a, detail.slice(0, 500), String(d[1] || "").slice(0, 200)]]);
    if (!err && me.role !== "owner" && AUDIT_ALERT.test(a))
      linePush_("【赤貧軍團】後台操作通知\n帳號：" + me.user + "（" + (ROLES[me.role] || me.role) + "）\n動作：" + (AUDIT_NAME[a] || a) + "\n內容：" + d[0]);
  } catch (e) {}
}


/* ───────────── 綠界實際手續費（2026-11-09，比照欣瀚賣場）─────────────
   原本用公式估（費率×1.05＋固定處理費 1 元），但綠界實際每筆處理費是 1～2 元，報表會跟綠界對不上。
   付款成功當下與每次排程，用 QueryTradeInfo 查 HandlingCharge（綠界實際扣的手續費，含稅）寫回 payFee，feeSrc＝ecpay；
   查不到的維持估算（feeSrc 空），報表會標「估算」。 */
function ecpayQuery_(tradeNo) {
  const cfg = ecpayCfg_(); if (!cfg.mid || !tradeNo) return null;
  const p = { MerchantID: cfg.mid, MerchantTradeNo: tradeNo, TimeStamp: String(Math.floor(Date.now() / 1000)) };
  p.CheckMacValue = checkMac_(p, cfg);
  const res = UF_.fetch(cfg.host + "/Cashier/QueryTradeInfo/V5", { method: "post", payload: p, muteHttpExceptions: true }).getContentText();
  const q = {}; res.split("&").forEach(kv => { const i = kv.indexOf("="); if (i > 0) q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, " ")); });
  return q;
}
function ecpayFee_(tradeNo) {
  const q = ecpayQuery_(tradeNo);
  if (!q || String(q.TradeStatus) !== "1" || q.HandlingCharge === undefined || q.HandlingCharge === "") return null;
  return Math.round(Number(q.HandlingCharge) || 0);
}
// 對帳：綠界付款通知若沒送達（網路、Apps Script 冷啟動），排程向綠界查詢待付款訂單，已付款就補標記（2026-11-10 測試站實測過通知未送達）
function syncPaid_() {
  let n = 0, done = 0; const since = Date.now() - 5 * 86400000;
  rows_("orders").reverse().forEach(o => { // 新的先查；刷卡失敗後重刷成功也要補（failed 一併查）
    if (n >= 10 || !o.ecpayNo || String(o.payStatus) === "paid" || String(o.status) === "已取消" && String(o.restocked) !== "TRUE") return;
    if (new Date(String(o.createdAt).replace(" ", "T") + ":00+08:00").getTime() < since) return;
    n++;
    const q = ecpayQuery_(String(o.ecpayNo));
    if (q && String(q.TradeStatus) === "1") { markPaid_(o, q); done++; }
  });
  return done + "/" + n;
}
function syncFees_() {
  let n = 0, done = 0;
  rows_("orders").forEach(o => {
    if (n >= 15 || String(o.payStatus) !== "paid" || String(o.feeSrc) === "ecpay" || !o.ecpayNo) return;
    n++;
    const real = ecpayFee_(String(o.ecpayNo));
    if (real !== null) { setOrderField_(String(o.orderNo), { payFee: String(real), feeSrc: "ecpay" }); done++; }
  });
  return done + "/" + n;
}

// 顧客與系統事件也寫進操作紀錄（2026-11-09 使用者：超級管理員要看到任何人留下的紀錄）
function sysLog_(who, role, action, detail, target) {
  try { appendRows_("audit", [[ts_(new Date()), String(who).slice(0, 40), role, action, String(detail).slice(0, 500), String(target || "")]]); } catch (e) {}
}


/* ───────────── 後台 LINE 授權（2026-11-09）─────────────
   超級管理員在「帳號與權限」對某帳號按「LINE 授權邀請」→ 一次性連結（7 天、用過即失效）傳給對方 →
   對方用 LINE 登入一次就綁定，之後後台按「LINE 登入」免密碼。誰綁定、何時、LINE 名稱都存在帳號上，紀錄頁也有，並 LINE 通知超級管理員。
   LINE Login 的 Callback 只登記了 shop.html，所以 state 以 a_ 開頭，賣場頁一載入就把 ?code&state 轉給 admin.html。 */
function inviteOf_(name) {
  const all = PROPS_().getProperties(); let best = null;
  Object.keys(all).forEach(k => { if (k.indexOf("INV_") !== 0) return; const v = json_(all[k], null); if (v && v.user === name && v.exp > Date.now()) best = Utilities.formatDate(new Date(v.exp), "Asia/Taipei", "MM/dd HH:mm"); });
  return best;
}
function lineIdent_(code, nonce) {
  const secret = PROPS_().getProperty("LINE_LOGIN_SECRET");
  const tok = JSON.parse(UF_.fetch("https://api.line.me/oauth2/v2.1/token", { method: "post", muteHttpExceptions: true,
    payload: { grant_type: "authorization_code", code: code, redirect_uri: LOGIN_SHOP, client_id: LINE_LOGIN_ID, client_secret: secret } }).getContentText());
  if (!tok.id_token) return null;
  const idt = JSON.parse(UF_.fetch("https://api.line.me/oauth2/v2.1/verify", { method: "post", muteHttpExceptions: true,
    payload: { id_token: tok.id_token, client_id: LINE_LOGIN_ID, nonce: nonce } }).getContentText());
  return idt.sub ? { uid: idt.sub, name: idt.name || "", pic: idt.picture || "" } : null;
}
let ADMIN_SAVE_PENDING_ = "";
function adminLine_(req) {
  const id = String(req.code || "") && String(req.nonce || "") ? lineIdent_(String(req.code), String(req.nonce)) : null;
  if (!id) return { ok: false, error: "LINE 驗證失敗，請再試一次" };
  const p = PROPS_(), u = users_();
  let name = Object.keys(u).find(n => u[n].lineUid === id.uid);
  if (req.invite) {
    const k = "INV_" + hash_(String(req.invite)), inv = json_(p.getProperty(k), null);
    if (!inv || inv.exp < Date.now() || !u[inv.user]) return { ok: false, error: "邀請連結無效或已過期，請向超級管理員索取新連結" };
    if (name && name !== inv.user) return { ok: false, error: "此 LINE 已綁定帳號「" + name + "」，一個 LINE 只能綁定一個帳號" };
    name = inv.user;
    if (u[name].pending) { // 邀請制建立的帳號：改用對方的 LINE 名稱（重名就加數字）
      const base = (String(id.name || "").normalize("NFKC").replace(/[^\w.@\-\u3400-\u9fff]/g, "").slice(0, 16) || "成員");
      let nn = base.length >= 2 ? base : base + "01", i = 2; while (u[nn]) nn = base.slice(0, 16) + (i++);
      u[nn] = u[name]; delete u[nn].pending; delete u[name]; name = nn;
    }
    Object.assign(u[name], { lineUid: id.uid, lineName: id.name, linePic: id.pic, lineAt: Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm") });
    saveUsers_(u); p.deleteProperty(k);
    try { sysLogDetail_(name, u[name].role, "LINE 綁定帳號", "帳號 " + name + " 綁定 LINE「" + id.name + "」（邀請人 " + inv.by + "）", name); } catch (e) {}
    linePush_("【赤貧軍團】後台 LINE 綁定通知\n帳號：" + name + "（" + (ROLES[u[name].role] || u[name].role) + "）\nLINE 名稱：" + id.name + "\n邀請人：" + inv.by);
  }
  if (!name) { sysLog_(id.name || "LINE 使用者", "", "LINE 登入後台失敗", "LINE「" + id.name + "」尚未授權", ""); return { ok: false, error: "此 LINE 尚未授權登入後台，請向超級管理員索取邀請連結" }; }
  if (!req.invite) sysLog_(name, u[name].role, "LINE 登入後台", "LINE「" + id.name + "」", name);
  return Object.assign(issueSession_(name), { role: u[name].role, isDefault: false, lineName: id.name });
}
function sysLogDetail_(who, role, action, detail, target) { sysLog_(who, role, action, detail, target); }


/* ───────────── LIFF（2026-11-09）─────────────
   在 LINE 裡開賣場改走 LIFF：不必跳轉 LINE 登入頁，LIFF SDK 直接給 id_token＋access token，後端驗證後發會員權杖（liffLogin_）。
   LIFF app 建在 LINE Login channel 2012457738，endpoint＝shop.html，botPrompt aggressive（同時邀加好友）。liffSetup_ 只建一次，ID 存 LIFF_ID。 */
function liffSetup_() {
  const p = PROPS_();
  const secret = p.getProperty("LINE_LOGIN_SECRET");
  // 2026-12-01 改正式網域 pianyi.tw：LIFF 端點要跟賣場網域一致（liff.init 要求網址以端點開頭），端點不同就更新一次
  if (p.getProperty("LIFF_ID")) {
    if (p.getProperty("LIFF_ENDPOINT") === SHOP_PAGE) return { ok: true, liffId: p.getProperty("LIFF_ID") };
    const t2 = JSON.parse(UF_.fetch("https://api.line.me/oauth2/v3/token", { method: "post", muteHttpExceptions: true,
      payload: { grant_type: "client_credentials", client_id: LINE_LOGIN_ID, client_secret: secret } }).getContentText());
    const u = UF_.fetch("https://api.line.me/liff/v1/apps/" + p.getProperty("LIFF_ID"), { method: "put", contentType: "application/json", muteHttpExceptions: true,
      headers: { Authorization: "Bearer " + t2.access_token }, payload: JSON.stringify({ view: { type: "full", url: SHOP_PAGE } }) });
    if (u.getResponseCode() === 200) p.setProperty("LIFF_ENDPOINT", SHOP_PAGE);
    return { ok: u.getResponseCode() === 200, liffId: p.getProperty("LIFF_ID"), updated: SHOP_PAGE, code: u.getResponseCode(), detail: u.getContentText().slice(0, 200) };
  }
  const tk = JSON.parse(UF_.fetch("https://api.line.me/oauth2/v3/token", { method: "post", muteHttpExceptions: true,
    payload: { grant_type: "client_credentials", client_id: LINE_LOGIN_ID, client_secret: secret } }).getContentText());
  if (!tk.access_token) return { ok: false, error: "token", detail: JSON.stringify(tk).slice(0, 200) };
  const r = UF_.fetch("https://api.line.me/liff/v1/apps", { method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + tk.access_token },
    payload: JSON.stringify({ view: { type: "full", url: SHOP_PAGE }, description: "赤貧軍團賣場", features: { qrCode: false }, permanentLinkPattern: "concat", scope: ["openid", "profile"], botPrompt: "aggressive" }) });
  const j = json_(r.getContentText(), {});
  if (!j.liffId) return { ok: false, error: "create " + r.getResponseCode(), detail: r.getContentText().slice(0, 300) };
  p.setProperty("LIFF_ID", j.liffId);
  return { ok: true, liffId: j.liffId };
}
function liffLogin_(req) {
  try {
    // 2027-01-01 使用者：登入中跑太久 → 驗證 id_token、比對 profile、查好友狀態三個 LINE API 改成一次平行送出（原本依序三趟）
    let at = String(req.accessToken || "");
    const reqs = [{ url: "https://api.line.me/oauth2/v2.1/verify", method: "post", muteHttpExceptions: true, payload: { id_token: String(req.idToken || ""), client_id: LINE_LOGIN_ID } }];
    if (at) reqs.push({ url: "https://api.line.me/v2/profile", muteHttpExceptions: true, headers: { Authorization: "Bearer " + at } }, { url: "https://api.line.me/friendship/v1/status", muteHttpExceptions: true, headers: { Authorization: "Bearer " + at } });
    lstep_("in"); ufCount_(reqs.length); const rs = UrlFetchApp.fetchAll(reqs); lstep_("line");
    const idt = JSON.parse(rs[0].getContentText());
    if (!idt.sub) return { ok: false, error: "LINE 驗證失敗" };
    // 安全審查 2026-12-03：access token 要是同一個 LINE 使用者的（否則可借別人已加好友的 token 冒充「已加好友」領入會禮）
    let fr = null;
    if (at) { if (rs[1].getResponseCode() === 200) { if (JSON.parse(rs[1].getContentText()).userId !== idt.sub) return { ok: false, error: "LINE 驗證失敗" }; fr = json_(rs[2].getContentText(), null); } else at = ""; }
    const r = memberFromLine_(idt, at, fr); lstep_("mem");
    const mc = memberCheck_(r.mt, r.rec && Object.assign({}, r.rec, { pic: r.rec.pic || String(idt.picture || "") })).member; lstep_("chk"); return { ok: true, mt: r.mt, member: mc };
  } catch (e) { lineErrLog_("liff:" + String(e && e.message || e).slice(0, 160)); return { ok: false, error: "LINE 驗證失敗" }; }
}

// 取消通知附註：入會禮折扣碼、積分已退回（取消的訂單不算使用，系統自動恢復可用）
function backNote_(o) {
  const n = [];
  if (o.code && isWelcome_(o.code)) { extendWelcome_(String(o.lineUid)); const g = welcomeGrant_(String(o.lineUid), false); n.push("入會禮 " + o.code + " 已退回，可於 " + g.date + " 前再次使用"); }
  if (Number(o.pointsUsed) > 0) n.push("折抵的 " + o.pointsUsed + " 點已退回");
  return n.length ? "\n" + n.join("\n") : "";
}

// 入會禮因訂單取消退回時，效期至少再給 7 天（2026-11-10：避免退回時已到期或只剩一兩天）
function extendWelcome_(uid) {
  if (!uid) return;
  const p = KV_, k = "WELCOMED_" + hash_(uid), v = json_(p.getProperty(k), null);
  if (!v || !v.t) return;
  const minEnd = Date.now() + 7 * 86400000, end = v.t + welcomeDays_() * 86400000;
  if (end < minEnd) { v.t = minEnd - welcomeDays_() * 86400000; v.r = 0; p.setProperty(k, JSON.stringify(v)); }
}


/* ═════════════ 2026-11-30 賣場新功能（使用者：「別人有的我沒有的，都幫我做」）═════════════
   到貨通知、購物車提醒、取件後邀評價＋商品評價、同款多色、限時特價、搭配推薦、非會員查訂單、LINE 分眾推播、商品分享預覽、生日禮。
   ⚠️ LINE 官方帳號免費方案每月 200 則（2026-11-30 查：limited 200，已用 18）；所有自動推播都吃這個額度，設定裡可個別關閉。 */
const tpeStr_ = v => { const t = String(v || "").trim().replace("T", " ").slice(0, 16); return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) ? t : ""; };
const maskName_ = n => { n = String(n || "").trim(); return !n ? "會員" : n.length <= 1 ? n : n.length === 2 ? n[0] + "*" : n[0] + "*".repeat(Math.min(3, n.length - 2)) + n.slice(-1); };
const gkey_ = p => p.group ? "g:" + p.group : p.id;
function pushTo_(uid, messages) { try { const r = lineApi_("message/push", { to: uid, messages: messages }); return !!(r && r.getResponseCode() === 200); } catch (e) { return false; } }
// 額度保護（12-16 使用者：LINE 額度快用完）：剩不到 30 則時，行銷類推播（評價邀請、購物車、到貨、入會、生日、到期提醒）自動暫停，
// 只留管理者通知與到店通知。結果快取 1 小時。
function quotaLow_() {
  const c = CACHE_(); let v = c.get("lq");
  if (v === null) { const q = lineQuota_(); v = q.limit > 0 && q.limit - q.used < 30 ? "1" : "0"; c.put("lq", v, 3600); }
  return v === "1";
}
function lineQuota_() {
  try { const a = JSON.parse(lineApi_("message/quota").getContentText()), b = JSON.parse(lineApi_("message/quota/consumption").getContentText());
    return { limit: a.type === "limited" ? Number(a.value) : -1, used: Number(b.totalUsage) || 0 }; } catch (e) { return { limit: 0, used: 0 }; }
}

/* ── 型錄附加：評價摘要、搭配推薦 ── */
function review_(r) { return { id: String(r.id), orderNo: String(r.orderNo), productId: String(r.productId), name: String(r.name), stars: Number(r.stars) || 0,
  text: String(r.text || ""), at: String(r.at), hidden: bool_(r.hidden), reply: String(r.reply || "") }; }
function withExtras_(list) {
  const byId = {}; list.forEach(p => byId[p.id] = p);
  // 評價：同款多色共用一組評價
  const rv = {}; rows_("reviews").map(review_).filter(x => !x.hidden && byId[x.productId]).forEach(x => { const k = gkey_(byId[x.productId]); (rv[k] = rv[k] || []).push(x); });
  // 一起買：訂單裡同時出現的商品次數
  const pair = {};
  rows_("orders").forEach(o => { if (String(o.status) === "已取消") return; const ids = [...new Set(json_(o.items, []).map(i => String(i.id)))];
    ids.forEach(a => ids.forEach(b => { if (a !== b) { pair[a] = pair[a] || {}; pair[a][b] = (pair[a][b] || 0) + 1; } })); });
  // 12-19 使用者：評價數量夠了再開放顯示（reviewShow）；關閉時照常收集，只是賣場不顯示
  const showRv = String(getSettings_().reviewShow) === "TRUE";
  const rsC = {}; try { rows_("restock").forEach(r => { if (!String(r.notifiedAt || "")) rsC[String(r.productId)] = (rsC[String(r.productId)] || 0) + 1; }); } catch (e) {} // 12-29 預購登記人數（賣場預購橫幅顯示）
  list.forEach(p => {
    if (p.preorder) p.rsN = rsC[p.id] || 0;
    const r = showRv ? (rv[gkey_(p)] || []) : [].sort((a, b) => a.at < b.at ? 1 : -1);
    p.rating = r.length ? { avg: Math.round(r.reduce((a, x) => a + x.stars, 0) / r.length * 10) / 10, n: r.length } : null;
    p.reviews = r.slice(0, 8).map(x => ({ name: maskName_(x.name), stars: x.stars, text: x.text.slice(0, 300), at: x.at.slice(0, 10), reply: x.reply }));
    const same = q => q.id === p.id || (p.group && q.group === p.group);
    // 依序：手動指定 → 常一起買 → 其他分類 → 同分類；湊滿 6 個就停（2026-12-03：1000 項商品時原本整串組出來是 O(n²)，結果相同）
    const seen = {}, out = [];
    const take = id => { if (out.length >= 6) return; const q = byId[id]; if (!q || same(q) || q.stock === 0) return; const k = gkey_(q); if (seen[k]) return; seen[k] = 1; out.push(id); };
    p.related.forEach(take);
    if (out.length < 6) Object.keys(pair[p.id] || {}).sort((a, b) => pair[p.id][b] - pair[p.id][a]).forEach(take);
    for (let i = 0; i < list.length && out.length < 6; i++) if (list[i].category !== p.category && !same(list[i])) take(list[i].id);
    for (let i = 0; i < list.length && out.length < 6; i++) if (list[i].category === p.category) take(list[i].id);
    p.rel = out;
  });
  return list;
}

/* ── 到貨通知：售完或即將開賣的商品，會員按「到貨通知我」→ 可以買的時候推一次 LINE ── */
// 弱掃 2026-12-01：會員寫入動作加頻率上限（同一會員每小時 n 次），避免登入後狂送灌爆試算表
function memRate_(uid, kind, n) {
  const c = CACHE_(), k = "mr:" + kind + ":" + hash_(uid).slice(0, 16), v = Number(c.get(k) || 0);
  if (v >= n) return false; c.put(k, String(v + 1), 3600); return true;
}
// 12-29 使用者：預購登記要有通知 → 客人收到 LINE 確認（商品頁登記才推；推播按鈕登記已用 reply 回覆）、店長收到 App 推播（含各款目前人數）
function restockNotice_(p, uid, name, pushCustomer) {
  const label = p.groupLabel || String(p.name).replace(/^.*[｜|]\s*/, "");
  if (pushCustomer) try { pushTo_(uid, [{ type: "text", text: "【赤貧軍團】已幫你登記「" + (p.group || p.name).slice(0, 30) + "・" + label + "」✅\n到貨會用 LINE 第一時間通知你下單，請留意訊息喔～" }]); } catch (e) {}
  try { const sib = rows_("products").map(product_).filter(x => p.group ? x.group === p.group : x.id === p.id), ids = sib.map(x => x.id), R = rows_("restock").filter(r => ids.indexOf(String(r.productId)) >= 0 && !String(r.notifiedAt || ""));
    const cnt = sib.map(x => (x.groupLabel || x.name.slice(-4)) + " " + R.filter(r => String(r.productId) === x.id).length).filter(t => !/ 0$/.test(t)).join("・");
    appPush_("order", "預購登記 " + label, (name || "客人") + "・目前 " + cnt + "（共 " + R.length + "）", "admin.html"); } catch (e) {}
}
function restockSub_(req) {
  const m = memberOf_(req.memberToken); if (!m) return { ok: false, error: "請先以 LINE 登入", needLogin: true };
  if (!memRate_(m.uid, "rs", 30)) return { ok: false, error: "操作過於頻繁，請稍後再試" };
  if (!m.friend) return { ok: false, error: "請先加入赤貧軍團官方帳號好友" };
  const p = rows_("products").map(product_).find(x => x.id === String(req.productId || "")); if (!p) return { ok: false, error: "查無商品" };
  const id = hash_(m.uid + ":" + p.id).replace(/[^A-Za-z0-9]/g, "").slice(0, 16);
  const isNew = !rowsBy_("restock", "id", [id]).length;
  upsert_("restock", "id", { id: id, productId: p.id, uid: m.uid, name: m.name || "", at: ts_(new Date()), notifiedAt: "", kind: p.preorder ? "pre" : "" });
  if (isNew) restockNotice_(p, m.uid, m.name || "", true);
  return { ok: true };
}
function restockNotify_() {
  if (quotaLow_()) return 0;
  const s = getSettings_(); if (!s.ordersOpen || s.restockOn === "FALSE") return 0;
  const prods = {}; rows_("products").map(product_).forEach(p => prods[p.id] = p);
  let n = 0;
  rows_("restock").forEach(r => {
    const p = prods[String(r.productId)]; if (r.notifiedAt || !p || !p.active || p.preorder || p.stock === 0) return;
    upsert_("restock", "id", { id: String(r.id), notifiedAt: ts_(new Date()) });
    // 12-30 使用者：補貨通知與預購通知要區分 → 登記時記 kind（pre＝預購登記），到貨訊息不同
    const pre = String(r.kind) === "pre";
    if (pushTo_(String(r.uid), [productFlex_(p, pre ? "預購到貨" : "補貨通知", pre ? "您預購登記的商品已到貨，現貨可下單，數量有限，請盡早訂購。" : "您關注的商品已補貨，現貨可下單，數量有限，歡迎選購。", "restock")])) n++;
  });
  return n;
}
/* ── 推薦好友（2026-12-03，預設關閉 refOn＝FALSE）──
   每位 LINE 會員有固定推薦碼（R＋uid 雜湊 7 碼，不可反推 uid）；連結 shop.html?ref=碼，賣場存 30 天並隨訂單送出。
   下單時（refFor_）只在推薦開啟、碼有效、不是自己（同 LINE 或推薦人用過的手機）、這支手機／這個 LINE 第一次下單時，訂單記 refBy＝推薦人 uid。
   發放（refGrant_，排程每 30 分）：refBy 的訂單變「已完成」（取件＝付款完成，不是下單）才發；同一支手機只發一次；推薦人每月上限 refCap 次（超過只發新客）。
   獎勵用積分（1 點＝$1，沿用會員積分的折抵上限與一年效期），記在該訂單 refAt／refPts／refNewPts；新客沒有 LINE 會員就只發推薦人。
   新客選「完成後給積分」而不是「首單直接折抵」：首單折抵要在下單當下判斷是否首購，換手機、換 LINE 就能重複折；完成後再發，取消、未取件都拿不到，也不必改計價。 */
const refCode_ = uid => "R" + Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, "chipin-ref:" + uid, Utilities.Charset.UTF_8)
  .map(b => ("0" + (b & 255).toString(16)).slice(-2)).join("").slice(0, 7).toUpperCase();
function refUidOf_(code) {
  code = String(code || "").normalize("NFKC").trim().toUpperCase(); if (!/^R[0-9A-F]{7}$/.test(code)) return "";
  const c = CACHE_(), hit = c.get("ref:" + code); if (hit) return hit;
  const m = rows_("members").find(r => refCode_(String(r.uid)) === code); if (!m) return "";
  c.put("ref:" + code, String(m.uid), 21600); return String(m.uid);
}
function refFor_(code, phone, mem) {
  try {
    const s = getSettings_(); if (!bool_(s.refOn) || !code) return "";
    const ru = refUidOf_(code); if (!ru || (mem && mem.uid === ru)) return "";
    const prev = rowsBy_("orders", "phone", [phone]).filter(o => String(o.status) !== "已取消");
    if (prev.length || (mem && rowsBy_("orders", "lineUid", [mem.uid]).some(o => String(o.status) !== "已取消"))) return ""; // 不是第一次下單
    if (rowsBy_("orders", "lineUid", [ru]).some(o => String(o.phone) === phone)) return ""; // 推薦人自己用過的手機
    return ru;
  } catch (e) { return ""; }
}
function refGrant_() {
  const s = getSettings_(); if (!bool_(s.refOn)) return 0;
  const all = rows_("orders"), month = today_().slice(0, 7), cap = Math.max(0, Number(s.refCap) || 0);
  const grantedPhone = {}, monthN = {};
  all.forEach(o => { if (!o.refAt) return; grantedPhone[String(o.phone)] = 1; if (String(o.refAt).slice(0, 7) === month && Number(o.refPts) > 0) monthN[String(o.refBy)] = (monthN[String(o.refBy)] || 0) + 1; });
  let n = 0;
  all.filter(o => o.refBy && !o.refAt && String(o.status) === "已完成").forEach(o => {
    const ru = String(o.refBy), dup = grantedPhone[String(o.phone)];
    const rp = dup || (cap && (monthN[ru] || 0) >= cap) ? 0 : Math.max(0, Math.floor(Number(s.refPts) || 0));
    const np = dup || !o.lineUid || String(o.lineUid) === ru ? 0 : Math.max(0, Math.floor(Number(s.refNewPts) || 0));
    setOrderField_(String(o.orderNo), { refAt: ts_(new Date()), refPts: String(rp), refNewPts: String(np) });
    grantedPhone[String(o.phone)] = 1; if (rp) monthN[ru] = (monthN[ru] || 0) + 1; n++;
    const refOn = getSettings_().refNoticeOn === "TRUE";
    if (rp && refOn) pushTo_(ru, [{ type: "text", text: "【赤貧軍團】推薦好友獎勵\n您推薦的好友已完成第一筆訂單，獲得 " + rp + " 點購物金（1 點折抵 $1）。\n查看：" + liffLink_("ref", "coupons") }]);
    if (np && refOn) pushTo_(String(o.lineUid), [{ type: "text", text: "【赤貧軍團】新朋友獎勵\n感謝您完成第一筆訂單，已獲得 " + np + " 點購物金，下次購物可折抵。" }]);
    sysLog_("系統", "system", "推薦獎勵", o.orderNo + "・推薦人 " + rp + " 點・新客 " + np + " 點" + (dup ? "（手機已領過）" : ""), String(o.orderNo));
  });
  return n;
}
function refInfo_(uid, all) {
  if (!bool_(getSettings_().refOn)) return null;
  const mine = (all || rows_("orders")).filter(o => String(o.refBy) === uid && String(o.status) !== "已取消");
  return { code: refCode_(uid), link: "https://pianyi.tw/?ref=" + refCode_(uid), friends: mine.length, done: mine.filter(o => o.refAt).length,
    pts: mine.reduce((a, o) => a + (Number(o.refPts) || 0), 0), give: Number(getSettings_().refPts) || 0, get: Number(getSettings_().refNewPts) || 0 };
}
/* ── 預購收單（2026-12-03）──
   商品勾「開放預購下單」後，缺貨中或庫存不足也能下單：該品項記 pre＝true（下單時不扣庫存）、訂單 preHold＝1。
   preHold＝1 的訂單：Mac 賣貨便 bot 的 pending 不會列出（賣貨便取號後 4 天沒寄出會自動取消，所以不能先取號）、myshipWatch_ 也不催。
   到貨判定（preRelease_：存商品、改設定、cron 都會跑）：訂單裡每個未配貨的預購品項，商品已取消「缺貨中」且庫存足夠（或不限量）
   → 依下單先後扣庫存、品項標 alloc、清 preHold、記 preAt（之後取號期限以 preAt 起算）→ LINE 通知下單會員「預購商品已到貨」，自動取號沒上線時通知管理者出貨。
   後台也可以對單筆按「預購到貨・開始出貨」（admin_preRelease，強制配貨，庫存最少扣到 0）。 */
// 2027-01-01 使用者：預購分兩種要區分好 → pay＝預購收款（先匯款、限郵局、依付款順序出貨；例 CC110）／confirm＝到貨確認（免預付、到貨傳 LINE 確認卡 48 小時；例 雙層拖車）
//   商品沒設定時：只能郵局寄（不可 7-11）→ pay；可 7-11 → confirm（＝原本依寄送方式的行為）
function ACTIONS_POSTSENT_(o) { // 郵局已寄出：寄件單標已寄件、訂單改已出貨、第一次通知客人郵件號碼（admin_postSent 與改狀態共用）
    const list = json_(o.shipments, []), post = list.filter(x => x.sub === "POST"); if (!post.length) throw new Error("這張訂單沒有郵局郵件號碼");
    const first = post.some(x => !x.sentAt), at = ts_(new Date());
    post.forEach(x => { x.st = "已寄件"; x.sentAt = x.sentAt || at; });
    setOrderField_(String(o.orderNo), Object.assign({ shipments: JSON.stringify(list) }, ["新訂單", "已確認"].indexOf(String(o.status)) >= 0 ? { status: "已出貨" } : {}));
    if (first && o.lineUid) try { lineApi_("message/push", { to: String(o.lineUid), messages: [{ type: "text", text: "【赤貧軍團】出貨通知\n訂單編號：" + o.orderNo + "\n已由郵局寄出" + (post.length > 1 ? "（共 " + post.length + " 箱）" : "") + "\n郵件號碼：" + post.map(x => x.no).join("\n") + "\n可至中華郵政郵件查詢網站輸入號碼查詢配送進度：https://postserv.post.gov.tw/pstmail/main_mail.html" }] }); } catch (e) {}
    return { shipments: list, status: ["新訂單", "已確認"].indexOf(String(o.status)) >= 0 ? "已出貨" : String(o.status), notified: first && !!o.lineUid };
}
// 「at=12/31 23:10」→「2026-12-31 23:10」（年份：月份大於現在月份＝去年；只接受 45 天內）
function pickAt_(msg) { const m = String(msg || "").match(/at=(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2})/); if (!m) return "";
  const now = new Date(), y0 = +Utilities.formatDate(now, "Asia/Taipei", "yyyy"), mo0 = +Utilities.formatDate(now, "Asia/Taipei", "MM"), y = +m[1] > mo0 ? y0 - 1 : y0;
  const p2 = v => String(v).padStart(2, "0"), v = y + "-" + p2(m[1]) + "-" + p2(m[2]) + " " + p2(m[3]) + ":" + m[4], t = Date.parse(v.replace(" ", "T") + ":00+08:00");
  return t && t <= now.getTime() + 600000 && now.getTime() - t < 45 * 86400000 ? v : ""; }
function preModeOf_(p) { const m = String(p && p.preMode || ""); if (m === "pay" || m === "confirm") return m; return bool_(p && p.cvsOk) && !bool_(p && p.cvsBig) ? "confirm" : "pay"; }
const itemPreMode_ = (i, o) => i.pm === "pay" || i.pm === "confirm" ? i.pm : String(o && o.payMethod) === "Transfer" ? "pay" : "confirm";
function preAlloc_(o, prods, force) {
  const items = json_(o.items, []), need = {};
  items.forEach(i => { if (i.pre && !i.alloc) need[i.id] = (need[i.id] || 0) + (Number(i.qty) || 0); });
  const ids = Object.keys(need);
  if (!force && ids.some(id => { const p = prods[id]; return !p || !p.active || p.preorder || (p.stock >= 0 && p.stock < need[id]); })) return false;
  // 2027-01-01：預購收款的單未付款前不配貨（付款後下一輪再依付款順序配）
  if (!force && String(o.payStatus) !== "paid" && items.some(i => i.pre && !i.alloc && itemPreMode_(i, o) === "pay")) return false;
  const invL = [];
  ids.forEach(id => { const r = prods[id]; if (r && r.stock >= 0) { const was = r.stock; r.stock = Math.max(0, r.stock - need[id]); setCell_("products", r.raw, "stock", String(r.stock));
    invL.push({ productId: id, name: String(r.raw.name || ""), delta: r.stock - was, after: r.stock, type: "預購配貨", ref: String(o.orderNo), user: "系統" }); } });
  try { invLog_(invL); } catch (e) {}
  items.forEach(i => { if (i.pre) i.alloc = true; });
  // 12-30 使用者：預購到貨先問客人要不要，按確認才取號；48 小時沒回自動取消 → 未付款（貨到付款）的單到貨後 preHold＝2（已保留、待確認），已付款的直接出貨
  const ask = String(o.payStatus) !== "paid" && getSettings_().preConfirm !== "FALSE" && items.some(i => i.pre && itemPreMode_(i, o) === "confirm");
  setOrderField_(String(o.orderNo), { items: JSON.stringify(items), preHold: ask ? "2" : "", preAt: ts_(new Date()) });
  return true;
}
const PC_HOURS_ = 48;
function preConfirmFlex_(o, remind) {
  const names = json_(o.items, []).filter(i => i.pre).map(i => String(i.name).replace(/\s*[｜|]\s*/g, " ") + " ×" + i.qty).join("\n");
  const due = Utilities.formatDate(new Date((Date.parse(String(o.preAt).replace(" ", "T") + "+08:00") || Date.now()) + PC_HOURS_ * 3600000), "Asia/Taipei", "M/d HH:mm");
  return { type: "flex", altText: "【赤貧軍團】預購商品已到貨，請確認是否出貨", contents: { type: "bubble", body: { type: "box", layout: "vertical", spacing: "sm", contents: [
    { type: "text", text: remind ? "【赤貧軍團】提醒：預購商品保留中" : "【赤貧軍團】預購商品已到貨", weight: "bold", color: "#C9362C", size: "sm" },
    { type: "text", text: names.slice(0, 300), wrap: true, weight: "bold", size: "md" },
    { type: "text", text: "訂單編號：" + o.orderNo + "\n金額：$" + Number(o.total).toLocaleString() + "（" + PAY_NAME_(String(o.payMethod || "")) + "）", wrap: true, size: "sm", color: "#555555" },
    { type: "text", text: "商品已為您保留至 " + due + "，請確認是否出貨；逾期未確認將自動取消並釋出給下一位。", wrap: true, size: "sm", color: "#6B7280" }] },
    footer: { type: "box", layout: "horizontal", spacing: "sm", contents: [
      { type: "button", style: "primary", color: "#C9362C", height: "sm", action: { type: "postback", label: "確認出貨", data: "pc=ok:" + o.orderNo, displayText: "確認出貨" } },
      { type: "button", style: "secondary", height: "sm", action: { type: "postback", label: "取消訂單", data: "pc=no:" + o.orderNo, displayText: "取消訂單" } }] } } };
}
// 確認／取消（客人按 LINE 按鈕或後台代按）：ok＝清 preHold、取號期限從現在起算、通知出貨；no＝取消訂單（庫存退回）並配給下一位
function preConfirm_(no, ok, by) {
  const o = rowsBy_("orders", "orderNo", [String(no)])[0]; if (!o || String(o.preHold) !== "2" || String(o.status) === "已取消") return { ok: false, error: "此訂單不在待確認狀態" };
  if (ok) { setOrderField_(String(no), { preHold: "", preAt: ts_(new Date()) }); sysLog_(by || "客人", "customer", "預購確認出貨", String(no) + "・" + o.name, String(no));
    const msAuto = String(o.shipMethod) === SHIP_CVS && Date.now() - Number(PROPS_().getProperty("MYSHIP_SEEN") || 0) < 1800000;
    if (!msAuto) lineNotifyOrder_(String(no), "預購確認出貨・請出貨"); pushOrder_(String(no), "order", "預購確認出貨"); return { ok: true }; }
  ADMIN.admin_orderStatus({ orderNo: String(no), field: "status", value: "已取消", me: { user: by || "系統", role: "owner", perms: [] } });
  sysLog_(by || "客人", "customer", "預購取消", String(no) + "・" + o.name, String(no));
  try { preRelease_(); } catch (e) {} pushOrder_(String(no), "alert", "預購取消・已釋出"); return { ok: true, cancelled: true };
}
// 排程：待確認超過 24 小時提醒一次、超過 48 小時自動取消
function preConfirmSweep_() {
  const now = Date.now(), p = PROPS_(); let n = 0;
  rows_("orders").filter(o => String(o.preHold) === "2" && String(o.status) !== "已取消").forEach(o => {
    const t = Date.parse(String(o.preAt).replace(" ", "T") + "+08:00") || now, k = "PCR_" + o.orderNo;
    if (now - t > PC_HOURS_ * 3600000) { preConfirm_(String(o.orderNo), false, "系統（逾期未確認）"); p.deleteProperty(k);
      if (o.lineUid) try { pushTo_(String(o.lineUid), [{ type: "text", text: "【赤貧軍團】訂單 " + o.orderNo + " 預購商品保留期限已過，訂單已取消。如仍需要，歡迎再次下單。" }]); } catch (e) {} n++; }
    else if (now - t > 24 * 3600000 && !p.getProperty(k) && o.lineUid) { try { pushTo_(String(o.lineUid), [preConfirmFlex_(o, true)]); } catch (e) {} p.setProperty(k, "1"); }
  });
  return n;
}
function preArrivedNotice_(o) {
  if (String(o.preHold) === "2") { // 待客人確認：只發確認卡片；沒有 LINE 的通知管理者以電話確認
    if (o.lineUid) try { pushTo_(String(o.lineUid), [preConfirmFlex_(o)]); } catch (e) {}
    pushOrder_(String(o.orderNo), "order", o.lineUid ? "預購到貨・待客人確認" : "預購到貨・請電話確認（無 LINE）"); return;
  }
  if (o.lineUid) try {
    const names = json_(o.items, []).filter(i => i.pre).map(i => "・" + String(i.name).replace(/\s*[｜|]\s*/g, " ") + " ×" + i.qty).join("\n");
    pushTo_(String(o.lineUid), [{ type: "text", text: ["【赤貧軍團】預購商品已到貨", "訂單編號：" + o.orderNo, names, "您預購的商品已到貨，即將為您出貨；寄出後將再以 LINE 通知取件資訊。"].join("\n").slice(0, 4900) }]);
  } catch (e) {}
  // 7-11 單且 Mac 自動取號在線：bot 取號後會推「寄件代碼已產生」，這裡不重複通知（使用者 12-01：通知只發一次）
  const msAuto = String(o.shipMethod) === SHIP_CVS && Date.now() - Number(PROPS_().getProperty("MYSHIP_SEEN") || 0) < 1800000;
  if (!msAuto) lineNotifyOrder_(String(o.orderNo), "預購到貨・請出貨");
  pushOrder_(String(o.orderNo), "order", "預購到貨・請出貨");
}
function preRelease_(orderNo, force) {
  const heldOf = () => rows_("orders").filter(o => String(o.preHold) === "1" && ["已取消", "已出貨", "已完成"].indexOf(String(o.status)) < 0 && (!orderNo || String(o.orderNo) === String(orderNo)))
    .sort((a, b) => { const k = o => String(o.payStatus) === "paid" && String(o.paidAt || "") ? String(o.paidAt) : String(o.createdAt); return k(a) < k(b) ? -1 : 1; }); // 2027-01-01：已付款的依付款時間（預購收款＝依付款順序出貨），其餘依下單時間
  if (!heldOf().length) return 0;
  const lock = LOCK_(); if (!lock.tryLock(15000)) return 0;
  let n = 0;
  try {
    const held = heldOf(); // 上鎖後重讀（LOCK_ 會清本次讀取快取），避免兩個請求同時配貨
    const prods = {}; rows_("products").forEach(r => { const p = product_(r); p.raw = r; prods[p.id] = p; });
    held.forEach(o => { if (preAlloc_(o, prods, !!force)) { n++; try { preArrivedNotice_(rowsBy_("orders", "orderNo", [String(o.orderNo)])[0] || o); } catch (e) {} } });
  } finally { lock.releaseLock(); }
  if (n) { dropCatalog_(); try { lowStockCheck_(); } catch (e) {} }
  return n;
}
/* ── 低庫存提醒（2026-12-03）：庫存降到門檻（設定 lowStock，預設 2）以下時 LINE 通知管理者（LINE_USERS）一次。
   每個商品記 LOWS_<id>，補貨到門檻以上才清掉、下次再跌破才會再通知。不限量（-1）、下架、缺貨中不通知。
   第一次執行（LOWS_INIT 不存在）只記下目前已偏低的商品、不推播，避免上線當下一次推一串。 */
function lowStockCheck_() {
  const s = getSettings_(), th = Number(s.lowStock);
  if (String(s.lowStock).trim() === "" || !isFinite(th) || th < 0) return 0;
  const pp = PROPS_(), all = pp.getProperties(), init = !all.LOWS_INIT, hit = [];
  rows_("products").map(product_).forEach(p => {
    const k = "LOWS_" + p.id;
    if (p.stock < 0 || p.stock > th || !p.active) { if (all[k]) pp.deleteProperty(k); return; }
    if (all[k] || p.preorder) return;
    pp.setProperty(k, String(Date.now())); hit.push(p);
  });
  if (init) { pp.setProperty("LOWS_INIT", String(Date.now())); return 0; }
  // 12-19 使用者：低庫存不要用 LINE 官方通知（新增商品時一直推、浪費額度）→ 只記錄，後台商品列表的「低庫存」標籤照常顯示
  return hit.length;
}
// 商品卡片（推播用）：圖、名稱、價格、立即選購
const liffLink_ = (medium, hash) => LIFF_URL + "?utm_source=LINE&utm_medium=" + medium + (hash ? "#" + hash : "");
function productFlex_(p, title, text, medium) {
  const img = absImg_(p.images[0]), price = effPrice_(p), link = liffLink_(medium || "push", "p=" + p.id);
  return { type: "flex", altText: "【赤貧軍團】" + title + "：" + p.name, contents: { type: "bubble",
    hero: img ? { type: "image", url: img, size: "full", aspectRatio: "4:3", aspectMode: "fit", backgroundColor: "#FFFFFF", action: { type: "uri", uri: link } } : undefined,
    body: { type: "box", layout: "vertical", spacing: "sm", contents: [
      { type: "text", text: "【赤貧軍團】" + title, size: "sm", color: "#C9362C", weight: "bold" },
      { type: "text", text: p.name, weight: "bold", size: "md", wrap: true },
      { type: "text", text: "NT$" + price.toLocaleString() + (price < p.price ? "（原價 $" + p.price.toLocaleString() + "）" : ""), size: "md", color: "#2A2F3A" }].concat(text ? [{ type: "text", text: text, size: "sm", color: "#6B7280", wrap: true }] : []) },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: "#C9362C", action: { type: "uri", label: "立即選購", uri: link } }] } } };
}
function absImg_(src) {
  src = String(src || ""); if (!src) return "";
  if (src.indexOf("drive:") === 0) return "https://lh3.googleusercontent.com/d/" + src.slice(6) + "=w1200";
  return /^https:\/\//.test(src) ? src : "https://pianyi.tw/" + src.replace(/^\.?\//, "");
}

/* ── 購物車提醒：會員的購物車同步到後端；放了 20 小時沒結帳 → 推一次 LINE（10:00–21:00 才送） ── */
function cartSync_(req) {
  const m = memberOf_(req.memberToken); if (!m) return { ok: true };
  if (!memRate_(m.uid, "cs", 120)) return { ok: true };
  const items = (Array.isArray(req.items) ? req.items : []).slice(0, 50).map(i => ({ id: String(i.id || "").slice(0, 20), qty: Math.max(1, Math.min(99, Math.floor(Number(i.qty) || 1))) })).filter(i => /^p[0-9a-z]+$/.test(i.id));
  const cur = rows_("carts").find(x => String(x.uid) === m.uid);
  if (!items.length) { if (cur) remove_("carts", "uid", m.uid); return { ok: true }; }
  const j = JSON.stringify(items);
  if (cur && String(cur.items) === j) return { ok: true };
  upsert_("carts", "uid", { uid: m.uid, items: j, at: String(Date.now()), remindedAt: "" });
  return { ok: true };
}
function remindCarts_() {
  if (quotaLow_()) return 0;
  const s = getSettings_(); if (!s.ordersOpen || s.cartRemindOn === "FALSE") return 0;
  const h = Number(Utilities.formatDate(new Date(), "Asia/Taipei", "H")); if (h < 10 || h >= 21) return 0;
  const prods = {}; rows_("products").map(product_).forEach(p => prods[p.id] = p);
  const now = Date.now(); let n = 0;
  rows_("carts").forEach(c => {
    const at = Number(c.at) || 0; if (c.remindedAt || now - at < 20 * 3600000 || now - at > 72 * 3600000) return;
    const items = json_(c.items, []).filter(i => prods[i.id] && prods[i.id].active && prods[i.id].stock !== 0 && !prods[i.id].preorder); if (!items.length) return;
    upsert_("carts", "uid", { uid: String(c.uid), remindedAt: ts_(new Date()) });
    const list = items.slice(0, 5).map(i => "・" + String(prods[i.id].name).replace(/\s*[｜|]\s*/g, " ") + " ×" + i.qty).join("\n");
    if (pushTo_(String(c.uid), [{ type: "text", text: "【赤貧軍團】購物車提醒\n您的購物車還有商品尚未結帳：\n" + list + (items.length > 5 ? "\n…等 " + items.length + " 項" : "") + "\n\n完成結帳：" + liffLink_("cart", "cart") }])) n++;
  });
  return n;
}

/* ── 評價：訂單完成（取件）後推一次邀請；會員在賣場對自己的訂單評 1–5 星＋心得 ── */
function reviewInvite_(o) {
  try {
    if (!o || !o.lineUid || getSettings_().reviewOn === "FALSE" || quotaLow_()) return false;
    const p = PROPS_(), k = "RVI_" + o.orderNo; if (p.getProperty(k)) return true;
    p.setProperty(k, String(Date.now()));
    return pushTo_(String(o.lineUid), [{ type: "text", text: "【赤貧軍團】取件完成\n訂單編號：" + o.orderNo + "\n感謝您的訂購。歡迎分享使用心得，您的評價是其他車友最好的參考：\n" + liffLink_("review", "review=" + o.orderNo) }]);
  } catch (e) { return false; }
}
function reviewSubmit_(req) {
  const m = memberOf_(req.memberToken); if (!m) return { ok: false, error: "請先以 LINE 登入", needLogin: true };
  if (!memRate_(m.uid, "rv", 20)) return { ok: false, error: "操作過於頻繁，請稍後再試" };
  const o = rows_("orders").find(x => String(x.orderNo) === String(req.orderNo || ""));
  if (!o || String(o.lineUid) !== m.uid) return { ok: false, error: "查無訂單" };
  if (String(o.status) !== "已完成") return { ok: false, error: "訂單完成後才能評價" };
  const pid = String(req.productId || ""); if (!json_(o.items, []).some(i => String(i.id) === pid)) return { ok: false, error: "此訂單沒有這項商品" };
  const stars = Math.round(Number(req.stars) || 0); if (stars < 1 || stars > 5) return { ok: false, error: "請選擇 1 到 5 顆星" };
  const text = String(req.text || "").normalize("NFKC").replace(/[<>]/g, "").trim().slice(0, 300);
  const id = o.orderNo + "_" + pid, old = rows_("reviews").find(x => String(x.id) === id);
  upsert_("reviews", "id", { id: id, orderNo: String(o.orderNo), productId: pid, uid: m.uid, name: m.name || "", stars: String(stars), text: text, at: ts_(new Date()), hidden: old ? String(old.hidden) : "FALSE", reply: old ? String(old.reply || "") : "" });
  dropCatalog_();
  sysLog_(m.name || "會員", "customer", "商品評價", o.orderNo + "・" + "★".repeat(stars) + (text ? "・" + text.slice(0, 40) : ""), String(o.orderNo));
  return { ok: true };
}
const reviewedOf_ = uid => { const m = {}; rows_("reviews").forEach(r => { if (String(r.uid) === uid) m[String(r.orderNo) + "_" + String(r.productId)] = Number(r.stars) || 0; }); return m; };

/* ── 非會員查訂單：訂單編號＋下單手機 ── */
// 給客人看的退回說明（12-18 使用者：物流異常不是客人的問題，訂單查詢要看得出來）
function custNote_(o) {
  const sh = json_(o.shipments, []);
  if (sh.some(x => /物流異常/.test(String(x.st || "")))) return { logiErr: true, note: "物流端異常，包裹未能送達取貨門市，已退回並取消訂單，您不需付款。此為物流問題，不影響您的會員權益，如仍需要歡迎重新下單。" };
  if (sh.some(x => x.noPick)) return { note: "包裹逾期未取，已退回寄件門市，訂單已取消。" };
  return {};
}
function orderLookup_(req) {
  const no = String(req.no || "").trim().toUpperCase(), ph = String(req.phone || "").replace(/\D/g, "");
  const c = CACHE_(), k = "olk:" + ph, n = Number(c.get(k) || 0), g = Number(c.get("olk:all") || 0);
  if (n >= 10 || g >= 300) return { ok: false, error: "查詢次數過多，請稍後再試" };
  c.put(k, String(n + 1), 3600); c.put("olk:all", String(g + 1), 600);
  const o = rowsBy_("orders", "orderNo", [no]).find(x => String(x.phone) === ph);
  if (!o) return { ok: false, error: "查無訂單，請確認訂單編號與下單手機" };
  const sh = json_(o.shipments, []);
  return Object.assign({ ok: true, order: { orderNo: String(o.orderNo), createdAt: String(o.createdAt), status: String(o.status), payStatus: String(o.payStatus), payMethod: String(o.payMethod || ""),
    shipMethod: String(o.shipMethod), store: String(o.shipMethod) === SHIP_CVS ? String(o.address).replace(/（店號.*?）.*$/, "").replace(/^7-11 /, "") : String(o.address).replace(/^(\d{3})?(.{0,6}).*$/, "$2…"),
    total: Number(o.total) || 0, shipping: Number(o.shipping) || 0, items: json_(o.items, []).map(i => Object.assign({ name: i.name, qty: i.qty, total: i.total }, i.pre ? { pre: true, eta: i.eta || "" } : {})), preHold: String(o.preHold || ""),
    tracking: sh.map(x => String(x.no)).join("、"), shipState: sh.length ? String(sh[sh.length - 1].st || "") : "", payRef: String(o.payRef || ""), ...custNote_(o) } },
    String(o.payStatus) !== "paid" && String(o.status) !== "已取消" ? { pay: offlinePay_(o) } : {});
}

/* ── 生日禮：會員在會員中心設定生日（設定後不可改）；生日當月推折扣碼，當月內限用一次 ── */
function birthdayInfo_() {
  const bc = String(getSettings_().birthdayCode || "").trim().toUpperCase(); if (!bc) return null;
  const c = rows_("codes").map(code_).find(x => x.code.toUpperCase() === bc);
  if (!c || !c.active || (c.endAt && today_() > c.endAt)) return null;
  const off = 100 - c.value;
  return { code: c.code, minSpend: c.minSpend, label: c.type === "amount" ? "$" + c.value + " 生日禮" : (off % 10 === 0 ? off / 10 : off) + " 折生日禮" };
}
const isBirthday_ = codeStr => { const bc = String(getSettings_().birthdayCode || "").trim().toUpperCase(); return !!bc && String(codeStr || "").trim().toUpperCase() === bc; };
const birthdayOf_ = uid => { const r = rows_("members").find(x => String(x.uid) === uid); return r ? String(r.birthday || "") : ""; };
function birthdayUsed_(uid) {
  const bc = String(getSettings_().birthdayCode || "").trim().toUpperCase(), y = today_().slice(0, 4);
  return rows_("orders").some(o => String(o.lineUid) === uid && String(o.code).toUpperCase() === bc && String(o.createdAt).slice(0, 4) === y && String(o.status) !== "已取消");
}
function birthdayCheck_(mem) {
  if (!mem || !mem.friend) return "生日禮限 LINE 會員使用，請先以 LINE 登入並加入官方帳號好友";
  const b = birthdayOf_(mem.uid); if (!b) return "請先在會員中心設定生日";
  if (b.slice(0, 2) !== today_().slice(5, 7)) return "生日禮限生日當月使用";
  if (birthdayUsed_(mem.uid)) return "生日禮每年限用一次";
  return "";
}
function setBirthday_(req) {
  const m = memberOf_(req.memberToken); if (!m) return { ok: false, error: "請先以 LINE 登入", needLogin: true };
  if (!memRate_(m.uid, "bd", 5)) return { ok: false, error: "操作過於頻繁，請稍後再試" };
  const md = String(req.md || ""), mm = Number(md.slice(0, 2)), dd = Number(md.slice(3, 5));
  if (!/^\d{2}-\d{2}$/.test(md) || mm < 1 || mm > 12 || dd < 1 || dd > [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm - 1]) return { ok: false, error: "請選擇正確的月份與日期" };
  const r = rows_("members").find(x => String(x.uid) === m.uid);
  if (r && r.birthday) return { ok: false, error: "生日設定後無法修改，如需更正請聯絡客服" };
  upsert_("members", "uid", Object.assign({ uid: m.uid, birthday: md }, r ? {} : { name: m.name || "", pic: m.pic || "", friend: m.friend ? "TRUE" : "FALSE", firstAt: ts_(new Date()).slice(0, 16), lastAt: ts_(new Date()).slice(0, 16), logins: "1" }));
  // 設定時剛好是生日月：直接送
  try { if (md.slice(0, 2) === today_().slice(5, 7)) birthdayPush_(m.uid); } catch (e) {}
  return { ok: true, birthday: md };
}
function birthdayPush_(uid) {
  const b = birthdayInfo_(); if (!b) return false;
  const p = PROPS_(), k = "BDAY_" + hash_(uid).slice(0, 16) + "_" + today_().slice(0, 4);
  if (p.getProperty(k)) return false; p.setProperty(k, "1");
  return pushTo_(uid, [{ type: "text", text: "【赤貧軍團】生日快樂\n祝您生日快樂！送上 " + b.label + "，生日當月使用。\n折扣碼：" + b.code + (b.minSpend ? "\n使用條件：消費滿 $" + b.minSpend : "") + "\n\n立即選購：" + liffLink_("birthday") }]);
}
function remindBirthdays_() {
  if (quotaLow_()) return 0;
  if (!birthdayInfo_()) return 0;
  const h = Number(Utilities.formatDate(new Date(), "Asia/Taipei", "H")); if (h < 10 || h >= 21) return 0;
  const mm = today_().slice(5, 7); let n = 0;
  rows_("members").forEach(r => { if (bool_(r.friend) && String(r.birthday || "").slice(0, 2) === mm && birthdayPush_(String(r.uid))) n++; });
  return n;
}

/* ── LINE 分眾推播（後台「推播」）──
   對象：all 全部好友／bought 買過某商品／inactive N 天沒下單／tier 累積消費達 N 元／birthday 本月壽星／cart 購物車未結帳 */
function segment_(seg) {
  const mem = rows_("members").filter(r => bool_(r.friend)).map(r => String(r.uid));
  const orders = rows_("orders").filter(o => o.lineUid && String(o.status) !== "已取消");
  const t = String(seg.type || "all");
  let set = mem;
  if (t === "bought") { const pid = String(seg.productId || ""), grp = (rows_("products").map(product_).find(p => p.id === pid) || {}).group;
    const ids = grp ? rows_("products").map(product_).filter(p => p.group === grp).map(p => p.id) : [pid];
    const u = {}; orders.forEach(o => { if (json_(o.items, []).some(i => ids.indexOf(String(i.id)) >= 0)) u[o.lineUid] = 1; }); set = mem.filter(x => u[x]); }
  if (t === "inactive") { const cut = Utilities.formatDate(new Date(Date.now() - Math.max(1, Number(seg.days) || 30) * 86400000), "Asia/Taipei", "yyyy-MM-dd HH:mm");
    const recent = {}; orders.forEach(o => { if (String(o.createdAt) >= cut) recent[o.lineUid] = 1; }); set = mem.filter(x => !recent[x]); }
  if (t === "tier") { const sp = {}; orders.filter(o => String(o.payStatus) === "paid").forEach(o => sp[o.lineUid] = (sp[o.lineUid] || 0) + goods_(o)); set = mem.filter(x => (sp[x] || 0) >= (Number(seg.min) || 0)); }
  if (t === "birthday") { const mm = today_().slice(5, 7), b = {}; rows_("members").forEach(r => { if (String(r.birthday || "").slice(0, 2) === mm) b[String(r.uid)] = 1; }); set = mem.filter(x => b[x]); }
  if (t === "one") { const u = String(seg.uid || ""); set = mem.filter(x => x === u); }
  // 12-31：預購登記者（指定商品的同款全部顏色、尚未通知、kind＝pre）
  if (t === "pre") { const pid = String(seg.productId || ""), grp = (rows_("products").map(product_).find(p => p.id === pid) || {}).group;
    const ids = grp ? rows_("products").map(product_).filter(p => p.group === grp).map(p => p.id) : [pid];
    const u = {}; rows_("restock").forEach(r => { if (String(r.kind) === "pre" && !String(r.notifiedAt || "") && ids.indexOf(String(r.productId)) >= 0) u[String(r.uid)] = 1; });
    // 2027-01-01：noOrder＝只發給登記了但還沒下單的人（避免已下單的客人重複收到）
    if (seg.noOrder) orders.forEach(o => { if (json_(o.items, []).some(i => ids.indexOf(String(i.id)) >= 0)) delete u[String(o.lineUid)]; });
    set = mem.filter(x => u[x]); }
  if (t === "cart") { const c = {}; rows_("carts").forEach(r => c[String(r.uid)] = 1); set = mem.filter(x => c[x]); }
  return [...new Set(set)];
}
const SEG_NAME_ = seg => ({ all: "全部會員", bought: "買過指定商品", inactive: (Number(seg.days) || 30) + " 天未下單", tier: "累積消費滿 $" + (Number(seg.min) || 0), birthday: "本月壽星", cart: "購物車未結帳", pre: seg.noOrder ? "預購登記・尚未下單" : "預購登記者", one: "指定會員" + (seg.label ? "・" + String(seg.label).slice(0, 30) : "") })[String(seg.type || "all")] || "全部會員";
// 12-26 排程推播：PUSH_SCHED＝[{id, at "yyyy-MM-dd HH:mm"（台北）, text, productId, segment, dropIfSoldOut:{line, ids}, sent}]
//   dropIfSoldOut：ids 任一已售完（stock 0）就把 line 那一行拿掉（避免寫「只剩最後幾台」卻已賣完）
function pushSchedText_(x) {
  let t = String(x.text || ""); const d = x.dropIfSoldOut;
  if (d && d.line && (d.ids || []).length) { const P = rows_("products").map(product_); if (d.ids.some(id => { const q = P.find(z => z.id === id); return !q || Number(q.stock) === 0; })) t = t.split("\n").filter(l => l !== d.line).join("\n"); }
  return t;
}
function pushSchedRun_() {
  const p = PROPS_(), L = json_(p.getProperty("PUSH_SCHED"), []); if (!L.length) return "none";
  const now = Utilities.formatDate(new Date(), "Asia/Taipei", "yyyy-MM-dd HH:mm"); let n = 0;
  L.forEach(x => { if (x.sent || x.at > now) return;
    if (x.at < Utilities.formatDate(new Date(Date.now() - 3600000), "Asia/Taipei", "yyyy-MM-dd HH:mm")) { x.sent = "skip:逾時 1 小時未發"; return; } // 12-28 使用者：停擺錯過的排程不自動補發（原 6 小時），恢復後再由人決定
    x.sent = "sending"; p.setProperty("PUSH_SCHED", JSON.stringify(L)); // 先標記，避免重疊的排程重發
    try { const r = lineSegPush_({ text: pushSchedText_(x), productId: x.productId, segment: x.segment || { type: "all" }, me: { user: "排程推播" } }); x.sent = now + " 送出 " + r.sent + " 位"; n++;
      linePush_("【赤貧軍團】排程推播已送出\n" + x.at + "・" + r.sent + " 位\n" + String(x.text).split("\n")[0].slice(0, 40)); }
    catch (e) { x.sent = "fail:" + String(e.message || e).slice(0, 80); linePush_("【赤貧軍團】排程推播失敗\n" + x.at + "\n" + x.sent); } });
  p.setProperty("PUSH_SCHED", JSON.stringify(L)); return n;
}
// 12-27：原名 pushSend_，跟 Push.gs 的 App 推播 pushSend_(tokens…) 撞名；Push.gs 後載入把它蓋掉 → 12-22 起 LINE 分眾推播、排程推播都沒送出。所有 .gs 共用全域，函式名不可重複
// 12-29：同款各色「點顏色登記到貨通知」卡片：商品圖＋售價＋每色一顆 postback 按鈕（rs=商品編號）＋看商品頁
function pickFlex_(prod) {
  const L = rows_("products").map(product_).filter(x => prod.group ? x.group === prod.group : x.id === prod.id).sort((a, b) => a.sort - b.sort);
  const img = (fbImgUrl_((prod.images || [])[0] || "")), url = "https://pianyi.tw/p/" + prod.id + ".html";
  const btn = x => ({ type: "button", style: "secondary", height: "sm", action: { type: "postback", label: (x.groupLabel || x.name.replace(/^.*[｜|]\s*/, "")).slice(0, 20), data: "rs=" + x.id, displayText: "我要登記 " + (x.groupLabel || "") } });
  const rows = []; for (let i = 0; i < L.length; i += 2) rows.push({ type: "box", layout: "horizontal", spacing: "sm", contents: L.slice(i, i + 2).map(btn) });
  return { type: "flex", altText: "選顏色登記到貨通知：" + (prod.group || prod.name), contents: { type: "bubble",
    hero: img ? { type: "image", url: img, size: "full", aspectRatio: "1:1", aspectMode: "cover", action: { type: "uri", uri: url } } : undefined,
    body: { type: "box", layout: "vertical", spacing: "sm", contents: [{ type: "text", text: String(prod.group || prod.name).slice(0, 60), weight: "bold", wrap: true, size: "md" },
      { type: "text", text: "NT$" + Number(prod.price).toLocaleString() + "・點顏色登記，到貨通知你", size: "sm", color: "#C9362C", wrap: true }] },
    footer: { type: "box", layout: "vertical", spacing: "sm", contents: rows.concat([{ type: "button", style: "link", height: "sm", action: { type: "uri", label: "看商品頁", uri: url } }]) } } };
}
function lineSegPush_(r) {
  const text = String(r.text || "").trim().slice(0, 1000), pid = String(r.productId || "");
  const prod = pid ? rows_("products").map(product_).find(p => p.id === pid) : null;
  if (!text && !prod) throw new Error("請輸入訊息內容或選擇商品");
  const msgs = []; if (text) msgs.push({ type: "text", text: "【赤貧軍團】" + text });
  if (prod && r.pick) msgs.push(pickFlex_(prod)); else if (prod) msgs.push(productFlex_(prod, "推薦商品", "", "push"));
  if (r.test) { const me = users_()[r.me.user] || {}, to = me.lineUid || (json_(PROPS_().getProperty("LINE_USERS"), [])[0] || {}).id;
    if (!to) throw new Error("請先在「我的帳號」綁定 LINE"); if (!pushTo_(to, msgs)) throw new Error("傳送失敗，請確認 LINE 設定"); return { sent: 1, test: true }; }
  const to = segment_(r.segment || {}); if (!to.length) throw new Error("沒有符合條件的會員");
  const q = lineQuota_(); if (q.limit >= 0 && q.used + to.length * msgs.length > q.limit) throw new Error("本月 LINE 免費訊息剩 " + Math.max(0, q.limit - q.used) + " 則，不足以傳送 " + to.length * msgs.length + " 則");
  let sent = 0;
  for (let i = 0; i < to.length; i += 500) { const chunk = to.slice(i, i + 500), res = lineApi_("message/multicast", { to: chunk, messages: msgs }); if (res && res.getResponseCode() === 200) sent += chunk.length; }
  upsert_("pushes", "id", { id: "m" + Date.now().toString(36), at: ts_(new Date()), by: r.me.user, segment: SEG_NAME_(r.segment || {}) + (prod ? "・" + prod.name : ""), count: String(sent), text: text.slice(0, 300) });
  // 12-28 使用者：程式傳給單一客人的訊息在 OA 聊天室看不到 → 同時複製一份到操作者的 LINE（沒綁就用管理通知的第一位）
  if (sent && String((r.segment || {}).type) === "one" && text) try {
    const me = users_()[r.me.user] || {}, cc = me.lineUid || (json_(PROPS_().getProperty("LINE_USERS"), [])[0] || {}).id, who = (rows_("members").find(x => String(x.uid) === to[0]) || {}).name || "客人";
    if (cc && cc !== to[0]) pushTo_(cc, [{ type: "text", text: "【副本】已傳給 " + who + "：\n\n" + text }]);
  } catch (e) {}
  return { sent: sent, quota: lineQuota_() };
}

/* ── 商品分享頁：每個商品一個 p/<id>.html（2026-12-03 改成可被 Google 收錄的商品頁）──
   以前是 meta refresh 0 秒轉 shop.html#p=<id>：Google 把它當成轉址、#p= 又會被丟掉 → 全部商品都收成同一個 shop.html，搜不到單一商品。
   現在頁面本身就有商品內容（名稱、圖、價格、說明、JSON-LD Product），canonical 指向自己；
   只有從 LINE／FB／IG 內建瀏覽器、或從這些網站點進來（p/go.js 判斷）才立刻轉到賣場商品頁，維持分享連結原本的體驗。
   sharePageHtml_ 是純函式（不呼叫任何 Apps Script API）：tools/seo.js 會從這個檔案取出同一段程式，
   在本機／GitHub Actions 用公開型錄重產全部分享頁與 sitemap.xml，兩邊輸出逐字相同。改這段要維持「純函式、無外部相依」。 */
/*SHARE_BEGIN*/
function sharePageHtml_(p, s, now) {
  const e = v => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const nt = n => "NT$" + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const abs = src => { src = String(src || ""); if (!src) return "";
    if (!/^media\/(?!.*\.\.)[\w\/.-]+$/.test(src)) return ""; // 安全審查 2026-12-03：分享頁只用網站上的圖（自架）
    return "https://pianyi.tw/" + src; };
  const tpe = t => t ? Date.parse(String(t).replace(" ", "T") + (String(t).length <= 16 ? ":00" : "") + "+08:00") || 0 : 0;
  const id = String(p.id); if (!/^p[0-9a-z]{1,20}$/.test(id)) throw new Error("bad id"); // 編號會進檔名與屬性（安全審查 2026-12-03）
  const url = "https://pianyi.tw/p/" + id + ".html", go = "../shop.html#p=" + encodeURIComponent(id);
  const LINE_CS = "https://line.me/R/ti/p/@552xxfur";
  const CSP = "default-src 'self'; img-src 'self' https://pianyi.tw data:; style-src 'self'; script-src 'self'; script-src-attr 'none'; frame-src 'none'; connect-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'; upgrade-insecure-requests";
  const head = (title, desc) => '<!doctype html>\n<html lang="zh-Hant-TW"><head><meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="' + CSP + '">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="strict-origin-when-cross-origin">\n' +
    '<title>' + e(title) + '</title>\n<meta name="description" content="' + e(desc) + '">\n';
  const foot = '<footer class="ft"><b>赤貧軍團</b><span>桃園市桃園區福林街 31 號</span><nav><a href="../shop.html">網路賣場</a><a href="../policy.html#return">退換貨政策</a><a href="../policy.html#privacy">隱私權政策</a><a href="../policy.html#about">商家資訊</a></nav></footer>\n';
  const top = '<header class="hd"><a class="br" href="../shop.html"><img src="../badge.png?v=1" alt="" width="40" height="40"><span><b>赤貧軍團</b><small>RC 玩車商城</small></span></a></header>\n';
  if (!p.active || !p.name) {
    const t = (p.name ? p.name + "｜" : "") + "商品已下架｜赤貧軍團";
    return head(t, "此商品目前已下架，歡迎到赤貧軍團網路賣場看看其他商品。") + '<meta name="robots" content="noindex">\n<link rel="icon" type="image/png" href="../favicon.png?v=2">\n<link rel="stylesheet" href="p.css?v=1">\n</head><body>\n' + top +
      '<main class="pd gone"><h1>' + e(p.name || "商品") + '</h1><p>此商品目前已下架。</p><a class="buy" href="../shop.html">逛逛其他商品</a></main>\n' + foot + '</body></html>\n';
  }
  now = now || Date.now();
  const price = Number(p.price) || 0, sale = Number(p.salePrice) > 0 && Number(p.salePrice) < price && (!p.saleStart || now >= tpe(p.saleStart)) && (!p.saleEnd || now < tpe(p.saleEnd));
  const eff = sale ? Number(p.salePrice) : price, was = sale ? price : (Number(p.listPrice) > eff ? Number(p.listPrice) : 0);
  const open = s.ordersOpen === true || String(s.ordersOpen).toUpperCase() === "TRUE";
  const homeOn = !(s.homeOn === false || String(s.homeOn).toUpperCase() === "FALSE"), cvsFee = Number(s.shipFeeCvs) || 0, homeFee = Number(s.shipFee) || 0;
  const stock = p.stock === "" || p.stock == null ? -1 : Number(p.stock);
  const av = stock === 0 ? ["OutOfStock", "已售完", "no"] : (p.preorder || !open) ? ["OutOfStock", p.preorder ? "缺貨中・敬請期待" : "暫停接單", "no"] : ["InStock", "現貨供應", "ok"];
  const imgs = (Array.isArray(p.images) ? p.images : []).map(abs).filter(Boolean).slice(0, 8);
  const img0 = imgs[0] || "https://pianyi.tw/og.png?v=5";
  const desc1 = String(p.desc || "").replace(/\s+/g, " ").trim();
  const title = p.name + "｜赤貧軍團";
  const mdesc = nt(eff) + (was ? "（原價 " + nt(was) + "）" : "") + "・" + (desc1 ? desc1.slice(0, 90) : (p.brand ? p.brand + " " : "") + p.name) + "｜7-11 取貨付款・便宜治百病";
  const ship = p.cvsOk ? "7-11 取貨付款" + (cvsFee ? "・運費 " + nt(cvsFee) : "・免運") : (homeOn ? "郵局寄送・先匯款後出貨・運費 " + nt(homeFee) : "目前暫停宅配，請聯絡客服");
  const shipLd = rate => ({ "@type": "OfferShippingDetails", shippingRate: { "@type": "MonetaryAmount", value: rate, currency: "TWD" },
    shippingDestination: { "@type": "DefinedRegion", addressCountry: "TW" },
    deliveryTime: { "@type": "ShippingDeliveryTime", handlingTime: { "@type": "QuantitativeValue", minValue: 1, maxValue: 3, unitCode: "DAY" }, transitTime: { "@type": "QuantitativeValue", minValue: 2, maxValue: 4, unitCode: "DAY" } } });
  const offer = { "@type": "Offer", url: url, priceCurrency: "TWD", price: eff, availability: "https://schema.org/" + av[0], itemCondition: "https://schema.org/NewCondition",
    seller: { "@type": "Organization", name: "赤貧軍團", url: "https://pianyi.tw/" } };
  // 12-10 使用者：退換貨政策先不公開 → 拿掉 hasMerchantReturnPolicy（要恢復見 git 歷史）
  if (sale && p.saleEnd) offer.priceValidUntil = String(p.saleEnd).slice(0, 10);
  if (p.cvsOk) offer.shippingDetails = shipLd(cvsFee); else if (homeOn) offer.shippingDetails = shipLd(homeFee);
  const ld = { "@context": "https://schema.org", "@type": "Product", name: p.name, sku: id, productID: id, url: url, image: imgs.length ? imgs : [img0], description: desc1 || p.name, offers: offer };
  if (p.brand) ld.brand = { "@type": "Brand", name: p.brand };
  const ldTxt = JSON.stringify(ld).replace(/</g, "\\u003c");
  const thumbs = imgs.length > 1 ? '<div class="th">' + imgs.slice(1).map((u, i) => '<img src="' + e(u.replace(/^(https:\/\/pianyi\.tw\/media\/wnf\/)([^/]+\.jpg)$/, "$1s/$2")) + '" alt="' + e(p.name) + ' 圖 ' + (i + 2) + '" loading="lazy" width="120" height="120">').join("") + '</div>' : "";
  return head(title, mdesc) +
    '<link rel="canonical" href="' + url + '">\n' +
    '<meta property="og:type" content="product"><meta property="og:site_name" content="赤貧軍團"><meta property="og:locale" content="zh_TW"><meta property="og:title" content="' + e(title) + '"><meta property="og:description" content="' + e(mdesc) + '">' +
    '<meta property="og:image" content="' + e(img0) + '"><meta property="og:url" content="' + url + '"><meta property="product:price:amount" content="' + eff + '"><meta property="product:price:currency" content="TWD"><meta name="twitter:card" content="summary_large_image">\n' +
    '<link rel="icon" type="image/png" href="../favicon.png?v=2">\n<link rel="stylesheet" href="p.css?v=1">\n<script src="go.js?v=2"></script>\n' +
    '<script type="application/ld+json">' + ldTxt + '</script>\n</head><body>\n' + top +
    '<main class="pd"><div class="gal"><img class="main" src="' + e(img0) + '" alt="' + e(p.name) + '" width="800" height="800">' + thumbs + '</div>\n' +
    '<div class="info">' + (p.brand ? '<div class="bn">' + e(p.brand) + '</div>' : "") + '<h1>' + e(p.name) + '</h1>' +
    '<div class="pr"><b>' + nt(eff) + '</b>' + (was ? '<s>' + nt(was) + '</s>' : "") + (sale ? '<i>限時特價</i>' : "") + '</div>' +
    '<div class="av ' + av[2] + '">' + av[1] + '</div>' +
    (p.desc ? '<p class="ds">' + e(String(p.desc).trim()) + '</p>' : "") +
    '<ul class="sv"><li>' + e(ship) + '</li></ul>' + // 12-06 使用者：不標鑑賞期（政策頁保留法定說明）
    '<a class="buy" href="' + go + '">' + (av[0] === "InStock" ? "前往賣場購買" : "到賣場查看") + '</a><a class="ln" href="' + LINE_CS + '" rel="noopener">LINE 客服</a></div></main>\n' +
    foot + '</body></html>\n';
}
/*SHARE_END*/
function sharePage_(id) {
  const gh = PROPS_().getProperty("GH_TOKEN"); if (!gh) return "";
  const p = rows_("products").map(product_).find(x => x.id === id); if (!p) return "";
  if (p.storeOnly) p.active = false; // 門市限定（12-06）：分享頁一律當已下架（noindex、不顯示價格），不公開
  const html = sharePageHtml_(p, getSettings_(), Date.now()), url = "https://pianyi.tw/p/" + id + ".html";
  const path = "p/" + id + ".html", api = "https://api.github.com/repos/" + GH_REPO + "/contents/" + path, hd = { Authorization: "Bearer " + gh, Accept: "application/vnd.github+json" };
  const cur = UF_.fetch(api, { headers: hd, muteHttpExceptions: true }); let sha = "";
  if (cur.getResponseCode() === 200) { const j = JSON.parse(cur.getContentText()); sha = j.sha; if (Utilities.newBlob(Utilities.base64Decode(String(j.content).replace(/\s/g, ""))).getDataAsString() === html) return url; }
  const res = UF_.fetch(api, { method: "put", contentType: "application/json", muteHttpExceptions: true, headers: hd,
    payload: JSON.stringify(Object.assign({ message: "商品分享頁 " + path, content: Utilities.base64Encode(html, Utilities.Charset.UTF_8), branch: "main" }, sha ? { sha: sha } : {})) });
  if (res.getResponseCode() >= 300) throw new Error("分享頁更新失敗 " + res.getResponseCode());
  return url;
}


/* ═════════════ LINE 數據（2026-11-30，比照總覽系統「LINE 數據」）═════════════
   ① 官方帳號每日統計：insight/followers（好友、可觸及、封鎖）＋ insight/message/delivery（各類訊息送出則數），每天 cron 存一列；缺的日子每次補最多 10 天
     （insight API 每小時 60 次共用、資料隔天才 ready）
   ② 圖文選單點擊：LINE API 拿不到 → 每格網址帶 utm_content，track.js 記 cmp 事件 "richmenu:<格>"；客服格是傳訊息，webhook 收到時記一筆
   ③ 推播成效：各種推播連結帶 utm_medium（push／cart／restock／review／birthday），點進來記 cmp
   ④ 週報：2026-11-30 使用者說不需要（看後台儀表板就好）→ 排程已拿掉，weeklyReport_ 保留未使用 */
function cmpLog_(uid, q) {
  try { const v = "line" + hash_(String(uid || "x")).replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 12);
    appendRows_("traffic", [[ts_(new Date()), v, v, "cmp", "line", "", q, "0", "LINE", "", "手機", ""]]); } catch (e) {}
}
/* ── FB 粉絲專頁數據（2026-12-01）──
   Meta App「赤貧軍團數據」(1896776598123072，只有 read_insights／pages_read_engagement／pages_show_list 讀取權限，未發布＝開發模式即可讀自己的粉專)。
   粉專權杖（不會過期）存指令碼屬性 FB_PAGE_TOKEN、FB_PAGE_ID；權杖失效（改密碼、移除 App）時重新產生即可。
   2025-11 起 Meta 停用 impressions 系列，改用 media_view：觸及＝page_total_media_view_unique、瀏覽＝page_media_view。
   日期：Graph 的 end_time 是太平洋時間午夜，值屬於前一天 → 存 end_time 日期 −1。 */
/* 新品自動發文（2026-12-02 使用者：上架新商品要自動發 FB）
   cron 每 30 分鐘檢查：上架中、非缺貨中、庫存不為 0、且不在 FB_SEEN_IDS 的商品 → 排程「隔天 12:30」一篇新品貼文（避開每日 20:00 的排程文）。
   同一天陸續上架的會合併成一篇（刪掉已排的那篇、重排）。第一次執行只把現有商品記為已發。關閉：指令碼屬性 FB_AUTOPOST=OFF。
   貼文不放網址（FB 會壓低外連），結尾「留言 +1 私訊連結」。需要 FB_PAGE_TOKEN 有 pages_manage_posts（12-02 已換永不過期的發文權杖）。 */
function fbPost_(path, payload, method) {
  const tk = PROPS_().getProperty("FB_PAGE_TOKEN");
  const r = UF_.fetch("https://graph.facebook.com/v21.0/" + path, { method: method || "post", muteHttpExceptions: true, payload: Object.assign({ access_token: tk }, payload || {}) });
  const j = json_(r.getContentText(), {}); if (j.error) throw new Error("FB：" + String(j.error.message).slice(0, 160)); return j;
}
function fbImgUrl_(src) {
  src = String(src || ""); if (/^https?:/.test(src)) return src;
  const m = src.match(/^drive:(.+)$/); if (m) return "https://lh3.googleusercontent.com/d/" + m[1] + "=w1200";
  return "https://pianyi.tw/" + src.replace(/^\//, "");
}
function fbNewProductPost_(opts) {
  opts = opts || {};
  // 2026-12-05 使用者：FB 改口語、新品文由人寫；自動新品文（含通知管理者的 LINE）可用賣場設定 fbAutoPost=FALSE 關閉（存資料庫，不必動指令碼屬性）
  const p = PROPS_(); if (!p.getProperty("FB_PAGE_ID") || p.getProperty("FB_AUTOPOST") === "OFF" || getSettings_().fbAutoPost === "FALSE") return "off";
  const all = rows_("products").map(product_);
  const seen = json_(p.getProperty("FB_SEEN_IDS"), null);
  if (!seen) { p.setProperty("FB_SEEN_IDS", JSON.stringify(all.map(x => x.id))); return "seeded " + all.length; }
  const ok = x => x.active && !x.preorder && x.stock !== 0;
  const fresh = opts.forceIds ? all.filter(x => opts.forceIds.indexOf(x.id) >= 0) : all.filter(x => ok(x) && seen.indexOf(x.id) < 0);
  if (!fresh.length) return "none";
  const day = Utilities.formatDate(new Date(Date.now() + 86400000), "Asia/Taipei", "yyyy-MM-dd");
  const ts = Math.floor(Date.parse(day + "T12:30:00+08:00") / 1000);
  const pend = opts.forceIds ? null : json_(p.getProperty("FB_NEWPOST"), null);
  let ids = fresh.map(x => x.id);
  if (pend && pend.day === day && pend.postId) { try { fbPost_(pend.postId, {}, "delete"); } catch (e) {} ids = pend.ids.filter(id => ids.indexOf(id) < 0).concat(ids); }
  const list = ids.map(id => all.find(x => x.id === id)).filter(Boolean);
  const nm = x => String(x.name).replace(/\s*[｜|]\s*/g, " "), price = x => "$" + Number(effPrice_(x) || x.price).toLocaleString();
  const CTA = "\n\n📦 7-11 取貨付款，不用先匯款\n💬 想要賣場連結？留言「+1」小編馬上私訊給你（附 LINE 會員 $50 購物金）";
  const msg = list.length === 1
    ? "【新品上架】" + nm(list[0]) + " 🆕\n\n" + String(list[0].desc || "").trim() + "\n\n💰 " + price(list[0]) + CTA
    : "【新品上架】這次上架 " + list.length + " 款新車 🆕\n\n" + list.map(x => "・" + nm(x) + "　" + price(x)).join("\n") + CTA;
  const imgs = (list.length === 1 ? list[0].images.slice(0, 4) : list.map(x => x.images[0])).filter(Boolean).slice(0, 6).map(fbImgUrl_);
  const media = [];
  imgs.forEach(u => { try { media.push(fbPost_(p.getProperty("FB_PAGE_ID") + "/photos", { url: u, published: "false", temporary: "true" }).id); } catch (e) {} });
  const pl = { message: msg, published: "false", scheduled_publish_time: String(ts) };
  media.forEach((id, i) => pl["attached_media[" + i + "]"] = JSON.stringify({ media_fbid: id }));
  const r = fbPost_(p.getProperty("FB_PAGE_ID") + "/feed", pl);
  if (opts.forceIds) return { postId: r.id, day: day, msg: msg, imgs: media.length };
  p.setProperty("FB_NEWPOST", JSON.stringify({ day: day, postId: r.id, ids: ids }));
  p.setProperty("FB_SEEN_IDS", JSON.stringify(seen.concat(fresh.map(x => x.id))));
  linePush_("【赤貧軍團】已排新品 FB 貼文\n發文時間：" + day.slice(5).replace("-", "/") + " 12:30\n商品：" + list.map(nm).join("、") + "\n要修改請到 FB 粉專的規劃工具。");
  return "scheduled " + ids.length;
}
function fbApi_(path) {
  const p = PROPS_(), tk = p.getProperty("FB_PAGE_TOKEN"); if (!tk) return null;
  let r; try { r = UF_.fetch("https://graph.facebook.com/v21.0/" + path + (path.indexOf("?") < 0 ? "?" : "&") + "access_token=" + encodeURIComponent(tk), { muteHttpExceptions: true }); } catch (e) { throw new Error("FB 連線失敗（網址格式）"); } // 不把含權杖的網址帶進錯誤訊息
  const j = json_(r.getContentText(), {}); if (j.error) throw new Error("FB：" + String(j.error.message).slice(0, 120)); return j;
}
function fbStatsSync_() {
  const pid = PROPS_().getProperty("FB_PAGE_ID"); if (!pid) return "未設定";
  const day = d => Utilities.formatDate(d, "Asia/Taipei", "yyyy-MM-dd");
  const M = { page_follows: "follows", page_daily_follows_unique: "newFollows", page_total_media_view_unique: "reach", page_media_view: "views", page_post_engagements: "engage", page_views_total: "pageViews" };
  const j = fbApi_(pid + "/insights?period=day&metric=" + Object.keys(M).join(",") + "&since=" + day(new Date(Date.now() - (rows_("fbstats").length < 80 ? 90 : 7) * 86400000)) + "&until=" + day(new Date(Date.now() + 86400000)));
  const rows = {};
  (j.data || []).forEach(m => (m.values || []).forEach(v => {
    const d = day(new Date(Date.parse(v.end_time) - 86400000)); (rows[d] = rows[d] || { date: d })[M[m.name]] = String(Number(v.value) || 0);
  }));
  Object.keys(rows).forEach(d => upsert_("fbstats", "date", rows[d]));
  let n = 0;
  const posts = fbApi_(pid + "/published_posts?limit=12&fields=id,created_time,message,full_picture,permalink_url").data || [];
  posts.forEach(p => {
    const ins = {}; try { (fbApi_(p.id + "/insights?metric=post_total_media_view_unique,post_media_view,post_clicks,post_reactions_by_type_total").data || []).forEach(m => ins[m.name] = (m.values[0] || {}).value); } catch (e) {}
    const re = ins.post_reactions_by_type_total || {};
    upsert_("fbposts", "id", { id: p.id, at: ts_(new Date(p.created_time)), msg: String(p.message || "").slice(0, 120), pic: String(p.full_picture || ""), url: String(p.permalink_url || ""),
      reach: String(Number(ins.post_total_media_view_unique) || 0), views: String(Number(ins.post_media_view) || 0), clicks: String(Number(ins.post_clicks) || 0),
      reacts: String(Object.keys(re).reduce((a, k) => a + (Number(re[k]) || 0), 0)), upd: ts_(new Date()) }); n++;
  });
  return Object.keys(rows).length + " 天・" + n + " 篇";
}
function fbDash_(ev, from, prevFrom) {
  if (!PROPS_().getProperty("FB_PAGE_ID")) return null;
  const st = rows_("fbstats").map(r => ({ date: String(r.date), follows: Number(r.follows) || 0, newFollows: Number(r.newFollows) || 0, reach: Number(r.reach) || 0, views: Number(r.views) || 0, engage: Number(r.engage) || 0, pageViews: Number(r.pageViews) || 0 }))
    .sort((a, b) => a.date < b.date ? -1 : 1);
  const inP = st.filter(x => x.date >= from), prev = st.filter(x => x.date >= prevFrom && x.date < from), sum = (a, k) => a.reduce((t, x) => t + x[k], 0);
  const K = {}, P = {}; ["newFollows", "reach", "views", "engage", "pageViews"].forEach(k => { K[k] = sum(inP, k); P[k] = sum(prev, k); });
  const last = st.filter(x => x.follows).slice(-1)[0], before = st.filter(x => x.date < from && x.follows).slice(-1)[0];
  // 從 FB 進賣場：utm_source=facebook（粉專連結、貼文）或 FB 內建瀏覽器
  const fbEv = ev.filter(e => /facebook/i.test(e.src)), sess = (a, f) => Object.keys(a.filter(e => e.ts.slice(0, 10) >= f[0] && e.ts.slice(0, 10) < f[1]).reduce((o, e) => (o[e.sid] = 1, o), {})).length;
  const far = "9999", visits = sess(fbEv, [from, far]), visitsPrev = sess(fbEv, [prevFrom, from]);
  const orders = fbEv.filter(e => e.type === "order" && e.ts.slice(0, 10) >= from).length;
  const posts = rows_("fbposts").map(r => ({ id: String(r.id), at: String(r.at), msg: String(r.msg), pic: String(r.pic), url: String(r.url), reach: Number(r.reach) || 0, views: Number(r.views) || 0, clicks: Number(r.clicks) || 0, reacts: Number(r.reacts) || 0 }))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);
  return { last: last || null, change: last && before ? last.follows - before.follows : null, kpi: K, prev: P, visits: visits, visitsPrev: visitsPrev, orders: orders,
    series: inP.map(x => ({ k: x.date.slice(5).replace("-", "/"), reach: x.reach, views: x.views, engage: x.engage })), posts: posts, days: inP.length };
}
function lineStatsSync_() {
  const have = {}; rows_("linestats").forEach(r => have[String(r.date)] = 1);
  let n = 0;
  for (let i = 1; i <= 30 && n < 10; i++) {
    const d = Utilities.formatDate(new Date(Date.now() - i * 86400000), "Asia/Taipei", "yyyyMMdd"), key = d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6);
    if (have[key]) continue;
    n++;
    try {
      const f = JSON.parse(lineApi_("insight/followers?date=" + d).getContentText()), m = JSON.parse(lineApi_("insight/message/delivery?date=" + d).getContentText());
      if (f.status !== "ready") continue;
      const del = {}; ["broadcast", "targeting", "autoResponse", "welcomeResponse", "chat", "apiBroadcast", "apiPush", "apiMulticast", "apiNarrowcast", "apiReply"].forEach(k => { if (m[k]) del[k] = Number(m[k]); });
      upsert_("linestats", "date", { date: key, followers: String(f.followers || 0), reach: String(f.targetedReaches || 0), blocks: String(f.blocks || 0), delivery: JSON.stringify(del) });
    } catch (e) {}
  }
  return n;
}
const MENU_NAME_ = { shop: "逛賣場", "new": "新品上架", gift: "入會禮", orders: "我的訂單", battery: "電池充電", cs: "聯絡客服" };
const CMP_NAME_ = { join: "入會引導", push: "分眾推播", cart: "購物車提醒", restock: "到貨通知", review: "評價邀請", birthday: "生日禮", welcome: "歡迎訊息" };
function lineDash_(cur, from) {
  const st = rows_("linestats").map(r => ({ date: String(r.date), followers: Number(r.followers) || 0, reach: Number(r.reach) || 0, blocks: Number(r.blocks) || 0, del: json_(r.delivery, {}) })).sort((a, b) => a.date < b.date ? -1 : 1);
  const inP = st.filter(x => x.date >= from), before = st.filter(x => x.date < from).slice(-1)[0], last = st.slice(-1)[0];
  const menu = {}, camp = {};
  cur.filter(e => e.type === "cmp").forEach(e => { const [m, c] = String(e.q).split(":");
    if (m === "richmenu") { const k = MENU_NAME_[c] || "其他"; menu[k] = (menu[k] || 0) + 1; } else { const k = CMP_NAME_[m] || m; camp[k] = (camp[k] || 0) + 1; } });
  const sent = {}; inP.forEach(x => Object.keys(x.del).forEach(k => sent[k] = (sent[k] || 0) + x.del[k]));
  const SENT_NAME = { apiPush: "自動通知", apiMulticast: "分眾推播", apiReply: "自動回覆", apiBroadcast: "群發（API）", broadcast: "群發（後台）", targeting: "分眾（後台）", autoResponse: "自動回應", welcomeResponse: "歡迎訊息", chat: "聊天", apiNarrowcast: "分眾（API）" };
  return { last: last || null, change: last && before ? last.followers - before.followers : null, blocksChange: last && before ? last.blocks - before.blocks : null,
    series: inP.map(x => ({ k: x.date.slice(5).replace("-", "/"), followers: x.followers, blocks: x.blocks })), quota: lineQuota_(),
    menu: Object.keys(MENU_NAME_).map(k => [MENU_NAME_[k], menu[MENU_NAME_[k]] || 0]), campaigns: top_(camp, 8),
    sent: top_(Object.keys(sent).reduce((o, k) => (o[SENT_NAME[k] || k] = sent[k], o), {}), 10), days: inP.length };
}
function weeklyReport_() {
  const now = new Date(), dow = Number(Utilities.formatDate(now, "Asia/Taipei", "u")), h = Number(Utilities.formatDate(now, "Asia/Taipei", "H"));
  if (dow !== 1 || h < 10) return "skip";
  const p = PROPS_(), wk = "WREP_" + Utilities.formatDate(now, "Asia/Taipei", "yyyy-MM-dd"); if (p.getProperty(wk)) return "done";
  p.setProperty(wk, "1");
  const d = dashboard_({ days: 7 }), k = d.kpi, L = d.line, money = n => "$" + Math.round(n).toLocaleString();
  const menuTop = L.menu.filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0] + " " + x[1]).join("、") || "無";
  const text = ["【赤貧軍團】上週營運週報", d.from.replace(/-/g, "/") + "－" + d.to.replace(/-/g, "/"),
    "訪客 " + k.visitors + " 人・瀏覽 " + k.views + " 次", "訂單 " + k.orders + " 筆・營收 " + money(k.revenue), "新會員 " + k.newMembers + " 人",
    L.last ? "LINE 好友 " + L.last.followers + " 人" + (L.change !== null ? "（" + (L.change >= 0 ? "+" : "") + L.change + "）" : "") + "・封鎖 " + L.last.blocks : "",
    "圖文選單點擊：" + menuTop, L.quota.limit > 0 ? "本月訊息額度剩 " + Math.max(0, L.quota.limit - L.quota.used) + " 則" : "",
    "完整報表：https://pianyi.tw/admin.html"].filter(Boolean).join("\n");
  return linePush_(text);
}


/* ── 引導加好友的人成為會員（2026-11-30 使用者：「加入 LINE 官方，想要讓客人引導變成會員」）──
   官方帳號好友≠賣場會員（要用 LINE 登入過賣場才知道是誰、才能對到訂單）。從 LIFF 進賣場會自動登入＝一按就成為會員。
   ① 歡迎訊息主按鈕改「一鍵加入會員」（reply，不吃額度）
   ② 非會員在聊天室傳訊息 → reply 入會卡（不吃額度，每人 6 小時一次）
   ③ 加好友 24 小時後仍未入會 → 推一次入會提醒（吃 1 則額度；設定 joinRemindOn 可關） */
const isMember_ = uid => rows_("members").some(r => String(r.uid) === String(uid));
function joinFlex_(w) {
  return { type: "flex", altText: "加入赤貧軍團會員" + (w ? "，領取 " + w.label : ""), contents: { type: "bubble", size: "kilo",
    body: { type: "box", layout: "vertical", spacing: "sm", contents: [
      { type: "text", text: "【赤貧軍團】加入會員", size: "sm", color: "#C9362C", weight: "bold" },
      { type: "text", text: w ? "一鍵入會，領取 " + w.label : "一鍵入會，享會員優惠", weight: "bold", size: "lg", wrap: true },
      { type: "text", text: "以 LINE 登入即完成，免填資料。訂單出貨、到店都會在這裡通知您。", size: "sm", color: "#575D69", wrap: true }] },
    footer: { type: "box", layout: "vertical", contents: [{ type: "button", style: "primary", color: "#C9362C", action: { type: "uri", label: "一鍵加入會員", uri: LIFF_URL + "?utm_source=LINE&utm_medium=join&utm_content=chat#member" } }] } } };
}
function remindJoin_() {
  if (quotaLow_()) return 0;
  if (getSettings_().joinRemindOn === "FALSE") return 0;
  const h = Number(Utilities.formatDate(new Date(), "Asia/Taipei", "H")); if (h < 10 || h >= 21) return 0;
  const p = KV_, all = p.list("FOL_"), now = Date.now(), mem = {}; rows_("members").forEach(r => mem[String(r.uid)] = 1);
  let n = 0;
  Object.keys(all).filter(k => k.indexOf("FOL_") === 0).forEach(k => {
    const v = json_(all[k], null); if (!v || !v.uid) { p.deleteProperty(k); return; }
    if (mem[v.uid] || now - v.t > 7 * 86400000) { p.deleteProperty(k); return; } // 已入會或超過 7 天：不再追
    if (v.r || now - v.t < 24 * 3600000) return;
    v.r = now; p.setProperty(k, JSON.stringify(v));
    if (pushTo_(v.uid, [joinFlex_(welcomeInfo_())])) n++;
  });
  return n;
}

// 12-30 搬到 Workspace：新帳號第一次在編輯器執行這個，跳出授權畫面（外部連線、雲端硬碟、試算表）；不做任何事
function authorize() { return [typeof UrlFetchApp, typeof DriveApp, typeof SpreadsheetApp].join(","); }
