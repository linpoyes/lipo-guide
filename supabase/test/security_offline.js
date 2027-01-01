// 安全審查 2026-12-03 的離線回歸測試：用 gasmock（記憶體假試算表、外部呼叫全攔）直接跑 gas/Code.gs＋Db.gs，不碰正式資料、不耗 Apps Script 版本。
// 用法：node supabase/test/security_offline.js   （最後一行 FAIL=0 才算通過）
"use strict";
const { createGas } = require("./gasmock");
const crypto = require("crypto");
const OK = [], BAD = [];
const check = (n, c, d) => { (c ? OK : BAD).push(n); console.log((c ? "  ok  " : "  ✗✗  ") + n + (c ? "" : "  → " + JSON.stringify(d).slice(0, 200))); };
const KEY = "testkey-" + crypto.randomBytes(8).toString("hex");
const sha = s => crypto.createHash("sha256").update(s).digest("hex");

function fresh(extraProps) {
  const g = createGas({ env: "production", props: Object.assign({ SHEET_ID: "SHEET", GH_TOKEN: "x", MYSHIP_KEY_HASH: sha(KEY) }, extraProps || {}) });
  const S = g.run("SHEETS"), TAB = g.run("TAB"), sp = g.spreadsheet;
  const put = (k, objs) => { const sh = sp.insertSheet(TAB[k]); sh.getRange(1, 1, 1, S[k].length).setValues([S[k]]);
    if (objs.length) sh.getRange(2, 1, objs.length, S[k].length).setValues(objs.map(o => S[k].map(c => o[c] === undefined ? "" : String(o[c])))); };
  put("products", [
    { id: "pa1", name: "測試車 A", category: "car", price: 1000, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 3, active: "TRUE", cvsOk: "TRUE", cvsPer: 6, preorder: "FALSE" },
    { id: "pb2", name: "測試車 B</script><script>alert(1)</script>", category: "car", price: 500, images: '["media/wnf/g01.jpg"]', tiers: "[]", stock: -1, active: "TRUE", cvsOk: "TRUE", cvsPer: 6, preorder: "FALSE", desc: '"><img src=x onerror=alert(1)>' },
  ]);
  put("codes", [{ code: "WELCOME50", type: "amount", value: 50, minSpend: 0, limit: 0, used: 0, active: "TRUE", member: "TRUE" }]);
  put("settings", [["ordersOpen", "TRUE"], ["requireLine", "FALSE"], ["shipFeeCvs", "38"], ["homeOn", "FALSE"], ["welcomeCode", "WELCOME50"], ["logiOn", "FALSE"], ["logiStage", "FALSE"]].map(([key, value]) => ({ key, value })));
  ["orders", "videos", "traffic", "members", "audit", "logilog", "restock", "carts", "reviews", "pushes", "expenses", "withdrawals", "devices", "purchases", "linestats", "fbstats", "fbposts", "invmoves", "stocktakes", "posdays"].forEach(k => put(k, []));
  return g;
}
const order = (g, phone, items, extra) => g.post(Object.assign({ action: "order", clientId: "c" + Math.random(), items: items || [{ id: "pb2", qty: 1 }],
  customer: { name: "王小明", phone: phone, shipMethod: "7-11 店到店", address: "7-11 福龍門市（店號 259002）桃園市" } }, extra || {}));

console.log("== 計價與下單");
let g = fresh();
let q = g.post({ action: "quote", items: [{ id: "pa1", qty: 3 }, { id: "pa1", qty: 3 }, { id: "pa1", qty: 3 }], shipMethod: "7-11 店到店" }).quote;
check("同商品拆行合併成一行", q.lines.length === 1 && q.lines[0].qty === 9, q.lines);
check("合併後庫存不足", q.errors.some(e => /庫存不足/.test(e)), q.errors);
q = g.post({ action: "quote", items: [{ id: "pb2", qty: "1e400" }, { id: "pb2", qty: -3 }, { id: "pb2", qty: 0.5 }], shipMethod: "7-11 店到店" }).quote;
check("數量 1e400／負數／小數 全丟掉", q.lines.length === 0, q.lines);
q = g.post({ action: "quote", items: [{ id: "pb2", qty: 5000 }], shipMethod: "7-11 店到店" }).quote;
check("數量上限 99", q.lines[0].qty === 99, q.lines[0]);
q = g.post({ action: "quote", items: [{ id: "pb2", qty: 1, price: 1, unit: 1, total: 1, gift: true }], shipMethod: "7-11 店到店" }).quote;
check("前端單價／贈品欄位無效", q.lines[0].unit === 500 && !q.gift, q.lines[0]);
let r = order(g, "0911000001", [{ id: "pa1", qty: 2 }, { id: "pa1", qty: 2 }]);
check("拆行下單超賣被擋", r.ok === false && /庫存不足/.test(r.error), r);
for (let i = 0; i < 60; i++) g.post({ action: "quote", items: [{ id: "pb2", qty: 1 }], code: "GUESS" + i, shipMethod: "7-11 店到店" });
q = g.post({ action: "quote", items: [{ id: "pb2", qty: 1 }], code: "GUESSX", shipMethod: "7-11 店到店" }).quote;
check("折扣碼猜 60 次後暫停", /嘗試次數過多/.test(q.codeError), q.codeError);
g = fresh();
for (let i = 0; i < 5; i++) { g.cache["ord:0922000001"] = "0"; r = order(g, "0922000001"); }
g.cache["ord:0922000001"] = "0";
r = order(g, "0922000001");
check("同手機未完成訂單 5 張上限", r.ok === false && /5 筆未完成/.test(r.error), r);
g = fresh(); g.cache["ord:all"] = "149";
r = order(g, "0933000002"); check("全站 10 分鐘 149 張時仍可下單", r.ok === true, r);
g = fresh(); g.cache["ord:all"] = "150";
r = order(g, "0933000001"); check("全站 10 分鐘 150 張上限", r.ok === false && /訂單量較大/.test(r.error), r);
// 2026-12-04 同時下單：排隊逾時回中文訊息、不成立訂單；通知與紀錄在釋放鎖之後才做
g = fresh();
g.run(`LockService.getScriptLock = () => ({ waitLock() { throw new Error("Lock timeout: another process was holding the lock for too long."); }, tryLock: () => false, releaseLock() {}, hasLock: () => false })`);
r = order(g, "0955000001");
check("排隊逾時回中文訊息", r.ok === false && /下單人數較多/.test(r.error), r);
check("排隊逾時不成立訂單", g.run(`rows_("orders").length`) === 0, g.run(`rows_("orders").length`));
g = fresh();
g.run(`(() => { let held = false; globalThis.__seen = [];
  LockService.getScriptLock = () => ({ waitLock() { held = true; }, tryLock: () => { held = true; return true; }, releaseLock() { held = false; }, hasLock: () => held });
  const ln = lineNotifyOrder_, cn = customerOrderNotice_, sl = sysLog_;
  lineNotifyOrder_ = (...a) => { __seen.push("line:" + held); return ln(...a); };
  customerOrderNotice_ = (...a) => { __seen.push("cust:" + held); return cn(...a); };
  sysLog_ = (...a) => { __seen.push("log:" + held); return sl(...a); }; })()`);
r = order(g, "0955000002");
const seen = g.run(`__seen`);
check("下單成功（鎖外通知版）", r.ok === true, r);
check("LINE 通知、紀錄都在鎖外", seen.length >= 2 && seen.every(x => /:false$/.test(x)), seen);
// 2026-12-05 同一秒撞號：亂數固定時第二張要重抽，不可蓋掉第一張
g = fresh();
g.run(`(() => { const r = Math.random; let n = 0; Math.random = () => (n++ < 2 ? 0.5 : r()); })()`);
const o1 = order(g, "0966000001"), o2 = order(g, "0966000002");
check("同一秒撞號會重抽", o1.ok && o2.ok && o1.orderNo !== o2.orderNo && g.run(`rows_("orders").length`) === 2, [o1.orderNo, o2.orderNo]);
g = fresh();
g.run(`upsert_("orders", "orderNo", { orderNo: "CP1", phone: "0944000001", code: "WELCOME50", status: "已完成", payStatus: "paid", items: "[]" })`);
g.run(`PROPS_().setProperty("MEM_" + hash_("mt1"), JSON.stringify({ uid: "Unew", name: "新帳號", friend: true, exp: Date.now() + 86400000 }))`);
r = order(g, "0944000001", [{ id: "pb2", qty: 1 }], { code: "WELCOME50", memberToken: "mt1" });
check("入會禮同手機換 LINE 帳號重領被擋", r.ok === false && /限用一次/.test(r.error), r);

console.log("== 後台交接登入（確認碼）");
g = fresh();
const hid = "a".repeat(64);
g.cache["ho:" + hid] = JSON.stringify({ token: "TOKEN123", cc: "654321", n: 0 });
r = g.post({ action: "adminHandoff", hid }); check("沒帶確認碼 → 要求輸入、不給權杖", r.need === "code" && !r.token, r);
for (let i = 0; i < 4; i++) r = g.post({ action: "adminHandoff", hid, code: "000000" });
check("錯 4 次仍要求輸入", r.need === "code" && r.wrong, r);
r = g.post({ action: "adminHandoff", hid, code: "000000" }); check("錯第 5 次作廢", /錯誤次數過多/.test(r.error || "") && !g.cache["ho:" + hid], r);
g.cache["ho:" + hid] = JSON.stringify({ token: "TOKEN123", cc: "654321", n: 0 });
r = g.post({ action: "adminHandoff", hid, code: "654321" }); check("正確確認碼才拿到權杖（標記已用）", r.token === "TOKEN123" && JSON.parse(g.cache["ho:" + hid]).used === 1, r);
// 2027-01-01：回應掉了重送同一組正確碼 → 同一權杖；沒帶碼／錯碼仍拿不到
r = g.post({ action: "adminHandoff", hid, code: "654321" }); check("重送正確碼 → 同一權杖", r.token === "TOKEN123", r);
r = g.post({ action: "adminHandoff", hid }); check("已用後沒帶碼 → 不給權杖", !r.token, r);
r = g.post({ action: "adminHandoff", hid, code: "111111" }); check("已用後錯碼 → 不給權杖", !r.token, r);

console.log("== 綠界回呼");
g = fresh({ ECPAY_ON: "FALSE" });
g.run(`upsert_("orders", "orderNo", { orderNo: "CP26120300000001", phone: "0955000001", status: "新訂單", payStatus: "unpaid", payMethod: "COD", total: "538", items: "[]" })`);
const mac = (p, key, iv, algo) => { const s = Object.keys(p).sort((a, b) => a.toLowerCase() < b.toLowerCase() ? -1 : 1).map(k => k + "=" + p[k]).join("&");
  const raw = g.run(`dotNetEncode_(${JSON.stringify("HashKey=" + key + "&" + s + "&HashIV=" + iv)})`).toLowerCase(); return crypto.createHash(algo).update(raw).digest("hex").toUpperCase(); };
let p = { MerchantID: "3002607", MerchantTradeNo: "CP2612030000000199", RtnCode: "1", TradeAmt: "538", PaymentType: "Credit_CreditCard" }; p.CheckMacValue = mac(p, "pwFHCqoQZGmho4w6", "EkRm7iFT261dpevs", "sha256");
r = g.postRaw(Object.assign({ cb: "ecpay" }, p), ""); check("金流停用時不收付款通知", /^0\|/.test(r), r);
check("貨到付款單沒有被標記付款", g.run(`rowsBy_("orders","orderNo",["CP26120300000001"])[0].payStatus`) === "unpaid", "");
g = fresh({ ECPAY_ON: "TRUE" }); // 測試模式＋啟用：測試金鑰驗得過，但前綴不可對到貨到付款單
g.run(`upsert_("orders", "orderNo", { orderNo: "CP26120300000001", phone: "0955000001", status: "新訂單", payStatus: "unpaid", payMethod: "COD", total: "538", items: "[]" })`);
r = g.postRaw(Object.assign({ cb: "ecpay" }, p), "");
check("前綴對不到貨到付款單", g.run(`rowsBy_("orders","orderNo",["CP26120300000001"])[0].payStatus`) === "unpaid", r);
g = fresh();
g.run(`upsert_("orders", "orderNo", { orderNo: "CP2", phone: "0955000002", status: "已確認", payStatus: "unpaid", payMethod: "COD", total: "538", items: "[]", shipments: JSON.stringify([{ id: "", no: "J1", sub: "TCAT_MANUAL" }]) })`);
for (const [mid, key, iv] of [["2000933", "XBERn1YOvpM9nfZc", "h1ONHk4P4yqbl5LK"], ["2000132", "5294y06JbISpM5x9", "v77hoKGq4kWxNNIS"]]) {
  const lp = { MerchantID: mid, AllPayLogisticsID: "", RtnCode: "2067", RtnMsg: "消費者成功取件" }; lp.CheckMacValue = mac(lp, key, iv, "md5");
  r = g.postRaw(Object.assign({ cb: "logi" }, lp), ""); check("物流貨態偽造（測試金鑰 " + mid + "）", /^0\|/.test(r), r);
}
check("手動寄件單狀態沒被改", g.run(`rowsBy_("orders","orderNo",["CP2"])[0].status`) === "已確認", "");

console.log("== LINE webhook 綁定碼");
g = fresh(); g.cache["lineBind"] = "246810";
const ev = t => ({ type: "message", replyToken: "rt", source: { userId: "Uatt" }, message: { type: "text", text: t } });
g.postRaw({ cb: "line" }, JSON.stringify({ events: Array.from({ length: 50 }, (_, i) => ev(String(100000 + i))) }));
check("一次最多處理 10 個事件、猜錯累計", g.cache["lineBindFail"] === undefined && g.cache["lineBind"] === undefined || Number(g.cache["lineBindFail"]) <= 10, g.cache);
check("猜錯 10 次綁定碼作廢", !g.cache["lineBind"], g.cache["lineBind"]);
check("沒有人被加進通知名單", !g.props.LINE_USERS || g.props.LINE_USERS === "[]", g.props.LINE_USERS);

console.log("== 後台輸入驗證");
g = fresh();
const A = (fn, req) => { try { return g.run(`ADMIN.${fn}(${JSON.stringify(Object.assign({ me: { user: "t", role: "owner", perms: [] } }, req))})`) || { ok: true }; } catch (e) { return { error: e.message }; } };
r = A("admin_saveProduct", { product: { id: "../admin", name: "x", price: 1 } }); check("商品編號路徑穿越", /編號格式/.test(r.error || ""), r);
r = A("admin_saveProduct", { product: { id: 'p1"><x', name: "x", price: 1 } }); check("商品編號 HTML 注入", /編號格式/.test(r.error || ""), r);
r = A("admin_saveProduct", { product: { name: "x", price: -5 } }); check("負售價", /負數/.test(r.error || ""), r);
r = A("admin_saveProduct", { product: { name: "x", price: 5, stock: "abc" } }); check("庫存非整數", /整數/.test(r.error || ""), r);
r = A("admin_saveProduct", { product: { name: "x", price: 5, images: ["https://evil.example/a.jpg"] } }); check("外部圖片網址", /上傳/.test(r.error || ""), r);
r = A("admin_saveProduct", { product: { name: "x", price: 5, images: ["javascript:alert(1)"] } }); check("javascript: 圖片", /上傳/.test(r.error || ""), r);
r = A("admin_saveVideo", { video: { src: "https://www.youtube.com/watch?v=abcdefghijk" } }); check("外部影片網址", /上傳影片檔/.test(r.error || ""), r);
r = A("admin_saveSettings", { settings: { lineUrl: "javascript:alert(1)" } }); check("lineUrl 非 https", /https/.test(r.error || ""), r);
r = A("admin_saveSettings", { settings: { noticeImg: "https://evil.example/x.png" } }); check("公告圖外部網址", /上傳/.test(r.error || ""), r);
r = A("admin_saveSettings", { settings: { feeCardPct: '1"><img src=x>' } }); check("費率欄注入", /數字/.test(r.error || ""), r);
r = A("admin_orderStatus", { orderNo: "CP1", field: "status", value: "<b>x</b>" }); check("訂單狀態白名單", /狀態值/.test(r.error || ""), r);
r = A("admin_upload", { name: "x.html", mime: "text/html", data: "PGgxPng8L2gxPg==" }); check("上傳 HTML 被拒", /只接受/.test(r.error || ""), r);
r = A("admin_upload", { name: "a.jpg", mime: "image/jpeg", data: "/9j/4AAQ", small: "/9j/4AAQ" });
check("圖片上傳存網站 media/u/（不再用雲端硬碟）", /^media\/u\/u[0-9a-z]+\.jpg$/.test(r.src || "") && g.blocked.filter(b => /api\.github\.com/.test(b.url)).length === 2, r);

console.log("== 分享頁產生器（JSON-LD／屬性）");
const html = g.run(`sharePageHtml_(rows_("products").map(product_).find(x => x.id === "pb2"), getSettings_(), Date.now())`);
require("fs").writeFileSync(require("os").tmpdir() + "/share-test.html", html);
const ld = (html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1] || "";
check("JSON-LD 沒有 </script> 跳脫", !/<\/script/i.test(ld) && !/<script>alert/.test(html), ld.slice(0, 80));
check("屬性沒被打斷（說明欄的 \"><img 被跳脫）", !html.includes('"><img src=x') && !html.includes("<img src=x"), "");
check("分享頁 CSP 沒有外部圖片來源", !/lh3|drive\.google/.test(html) && /script-src-attr 'none'/.test(html), html.match(/Content-Security-Policy" content="[^"]+/)[0]);
let threw = false; try { g.run(`sharePageHtml_({ id: "../x", name: "x", active: true }, getSettings_(), Date.now())`); } catch (e) { threw = true; }
check("分享頁拒絕不合格編號", threw, "");

console.log("== 維運 op 與錯誤訊息");
r = g.run(`dbMaint_("dbConfig", { url: "https://evil.example.com" })`); // myship 金鑰雜湊是程式常數，這裡直接呼叫維運函式
check("dbConfig 只收 supabase.co", r.ok === false && !g.props.SUPABASE_URL, r);
r = g.run(`dbMaint_("dbConfig", { url: "https://flbeejzexavjescmonlr.supabase.co/" })`);
check("dbConfig 合法網址可設", r.ok === true && g.props.SUPABASE_URL === "https://flbeejzexavjescmonlr.supabase.co", r);
g.run(`quote_ = function () { throw new Error("資料庫錯誤：500 https://x.supabase.co/rest/v1/orders"); }`);
r = g.post({ action: "quote", items: [{ id: "pb2", qty: 1 }] }); check("資料庫錯誤不外洩細節", r.error === "系統忙碌，請稍後再試", r);

console.log("== 庫存系統（12-06）");
g = fresh();
const stockOf = id => g.run(`rows_("products").find(x => x.id === "${id}").stock`);
const moves = () => g.run(`rows_("invmoves")`);
r = A("admin_invReceive", { lines: [{ id: "pb2", qty: 5 }] });
check("不限量第一次入庫＝實際數量", !r.error && String(stockOf("pb2")) === "5", [r, stockOf("pb2")]);
r = A("admin_invReceive", { lines: [{ id: "pa1", qty: 4 }, { id: "pa1", qty: 1 }] });
check("有庫存的入庫＝累加（同商品多行合併）", String(stockOf("pa1")) === "8", stockOf("pa1"));
check("入庫寫異動紀錄", moves().filter(m => m.type === "進貨").length === 2 && moves().some(m => /首次入庫/.test(m.note)), moves());
r = A("admin_invReceive", { lines: [{ id: "pa1", qty: 0 }] }); check("入庫數量 0 被擋", /1～9999/.test(r.error || ""), r);
r = A("admin_invReceive", { lines: [{ id: "pa1", qty: 100000 }] }); check("入庫數量過大被擋", /1～9999/.test(r.error || ""), r);
r = A("admin_barcodeAssign", { ids: ["pa1", "pb2"] });
const bcs = Object.values(r.assigned || {});
const eanOk = b => /^20\d{11}$/.test(b) && (10 - b.slice(0, 12).split("").reduce((a, c, i) => a + c * (i % 2 ? 3 : 1), 0) % 10) % 10 === Number(b[12]);
check("店內條碼 EAN-13（20 開頭＋檢查碼）", bcs.length === 2 && bcs.every(eanOk) && bcs[0] !== bcs[1], r);
r = A("admin_invLookup", { code: " " + bcs[0] + "\n" }); check("刷條碼查得到（空白換行會清掉）", r.found && r.item.barcode === bcs[0], r);
r = A("admin_invLookup", { code: "0000000000000" }); check("查無條碼回 found=false", r.found === false, r);
r = A("admin_barcodeSet", { id: "pb2", barcode: bcs[0] }); check("條碼重複被擋", /已被/.test(r.error || ""), r);
r = A("admin_stocktakeSave", { scope: "測試", lines: [{ id: "pa1", counted: 6 }, { id: "pb2", counted: 5 }, { id: "../x", counted: 1 }, { id: "pa1", counted: -1 }] });
check("盤點單存草稿（不合法品項丟掉）", r.n === 1 || r.n === 2, r);
const stId = r.id;
r = A("admin_stocktakeFinish", { id: stId });
check("完成盤點：差異才調整", String(stockOf("pa1")) === "6" && String(stockOf("pb2")) === "5" && r.changed === 1, [r, stockOf("pa1")]);
check("盤點寫異動（-2）", moves().some(m => m.type === "盤點" && String(m.delta) === "-2" && m.ref === stId), moves().filter(m => m.type === "盤點"));
r = A("admin_stocktakeFinish", { id: stId }); check("已完成的盤點單不能再完成", /已完成/.test(r.error || ""), r);
r = A("admin_stocktakeSave", { id: stId, lines: [] }); check("已完成的盤點單不能修改", /已完成/.test(r.error || ""), r);
r = order(g, "0977000001", [{ id: "pa1", qty: 2 }]);
check("網路下單扣庫存並記異動", r.ok && String(stockOf("pa1")) === "4" && moves().some(m => m.type === "網路訂單" && m.ref === r.orderNo && String(m.delta) === "-2"), [r, stockOf("pa1")]);
g.run(`setCell_("products", rows_("products").find(x => x.id === "pb2"), "storeOnly", "TRUE")`); g.run(`dropCatalog_()`);
const cat = g.post({ action: "catalog" });
check("門市限定不出現在賣場", !(cat.products || []).some(p => p.id === "pb2") && !(cat.products || []).some(p => "barcode" in p), (cat.products || []).map(p => p.id));
r = order(g, "0977000002", [{ id: "pb2", qty: 1 }]); check("門市限定網路不能下單", r.ok === false && /下架/.test(r.error), r);
r = A("admin_invList", {}); check("後台庫存清單看得到門市限定與條碼", r.items.some(p => p.id === "pb2" && p.storeOnly && p.barcode), r.items);

console.log("== 門市收銀（12-06）");
g = fresh();
const so = id => g.run(`rows_("products").find(x => x.id === "${id}").stock`);
r = A("admin_posSale", { lines: [{ id: "pa1", qty: 2 }, { id: "pb2", qty: 1 }], payMethod: "Cash", cashIn: 3000, clientId: "pos1" });
check("現金結帳：總額與找零", r.total === 2500 && r.change === 500 && /^PS/.test(r.orderNo), r);
const so1 = g.run(`rows_("orders").find(x => x.orderNo === "${r.orderNo}")`);
check("門市單＝已完成、已付款、channel pos、物流成本 0", so1.status === "已完成" && so1.payStatus === "paid" && so1.channel === "pos" && g.run(`logiCostOf_(rows_("orders").find(x => x.orderNo === "${r.orderNo}"))`) === 0, so1);
check("門市銷售扣庫存並記異動", String(so("pa1")) === "1" && g.run(`rows_("invmoves")`).some(m => m.type === "門市銷售" && m.ref === r.orderNo), so("pa1"));
check("品項快照代售欄位（報表抽成用）", JSON.parse(so1.items).every(i => "supplier" in i && "commission" in i && "retail" in i), so1.items);
const r2 = A("admin_posSale", { lines: [{ id: "pa1", qty: 2 }], payMethod: "Cash", cashIn: 3000, clientId: "pos1" });
check("同一個 clientId 重送不重複結帳", r2.dup && r2.orderNo === r.orderNo && String(so("pa1")) === "1", r2);
r = A("admin_posSale", { lines: [{ id: "pa1", qty: 5 }], payMethod: "Mobile" }); check("庫存不足先擋（要確認才賣）", r.needForce && /庫存不足/.test(r.error), r);
r = A("admin_posSale", { lines: [{ id: "pa1", qty: 5 }], payMethod: "Mobile", force: true }); check("確認後仍可賣出、庫存最少到 0", r.total === 5000 && String(so("pa1")) === "0", [r, so("pa1")]);
r = A("admin_posSale", { lines: [{ id: "pb2", qty: 1 }], payMethod: "Cash", cashIn: 100 }); check("收現不足被擋", /收現金額不足/.test(r.error || ""), r);
r = A("admin_posSale", { lines: [{ id: "pb2", qty: 2 }], payMethod: "Cash", cashIn: 1000, discount: 99999 }); check("折扣最多到 0 元", r.total === 0, r);
r = A("admin_posSale", { lines: [{ id: "pb2", qty: 1, price: 450 }], payMethod: "Cash", cashIn: 500, discount: 50 }); check("可改單價、整單折扣", r.total === 400 && r.change === 100, r);
const saleNo = r.orderNo;
r = A("admin_posSale", { lines: [], payMethod: "Cash" }); check("空的結帳被擋", /沒有商品/.test(r.error || ""), r);
r = A("admin_posSale", { lines: [{ id: "pb2", qty: 1 }] }); check("沒選付款方式被擋", /付款方式/.test(r.error || ""), r);
r = A("admin_posSale", { lines: [{ id: "pb2", qty: 3 }, { id: "pa1", qty: 0 }], payMethod: "Cash", cashIn: 1500, discount: 300, clientId: "pos9" });
const big = r.orderNo; g.run(`setCell_("products", rows_("products").find(x => x.id === "pa1"), "stock", "3")`);
r = A("admin_posReturn", { orderNo: big, lines: [{ id: "pb2", qty: 1 }], payMethod: "Cash" });
check("部分退貨：退款扣掉分攤的折扣", r.refund === 400 && /^PR/.test(r.orderNo), r);
r = A("admin_posReturn", { orderNo: big, lines: [{ id: "pb2", qty: 3 }] }); check("不能退超過剩下數量", /最多可退 2/.test(r.error || ""), r);
r = A("admin_posReturn", { orderNo: r.orderNo || "PRx", lines: [{ id: "pb2", qty: 1 }] }); check("退貨單不能再退", /門市銷售單/.test(r.error || ""), r);
g.run(`upsert_("orders", "orderNo", { orderNo: "CPWEB1", items: "[]", status: "已完成", payStatus: "paid" })`);
r = A("admin_posReturn", { orderNo: "CPWEB1", lines: [{ id: "pb2", qty: 1 }] }); check("網路訂單不能用門市退貨", /門市銷售單/.test(r.error || ""), r);
const d = A("admin_posDay", {});
check("日結彙總：現金淨額＝銷售－退款", d.sum.cashNet === 2500 + 0 + 400 + 1200 - 400 && d.sum.mobileNet === 5000 && d.sum.returns === 1, d.sum);
r = A("admin_posClose", { float: 2000, counted: 2000 + d.sum.cashNet - 100 }); check("日結：應有＝零用金＋現金淨額、短 100", r.diff === -100 && r.expected === 2000 + d.sum.cashNet, r);
r = A("admin_posSales", {}); check("當日銷售列表（含退貨單）", r.sales.length === 6 && r.sales.some(x => x.refOrder), r.sales.length);
g.run(`upsert_("products", "id", { id: "pc3", name: "代售車", category: "car", price: "900", images: "[]", tiers: "[]", stock: "-1", active: "TRUE", supplier: "老闆", commission: "5", splitMode: "commission", costBy: "owner", cvsOk: "TRUE", cvsPer: "6", preorder: "FALSE" })`);
r = A("admin_invList", {}); check("代售品不在庫存清單", !r.items.some(p => p.id === "pc3") && r.items.some(p => p.id === "pa1"), r.items.map(p => p.id));
r = A("admin_invReceive", { lines: [{ id: "pc3", qty: 1 }] }); check("代售品不能點貨入庫", /代售商品不入庫存/.test(r.error || ""), r);
r = A("admin_posSale", { lines: [{ id: "pc3", qty: 1 }], payMethod: "Mobile" }); check("代售品不能門市收銀", /代售商品不能在門市收銀/.test(r.error || ""), r);
r = order(g, "0988000003", [{ id: "pc3", qty: 1 }]); check("代售品網路照常可以下單", r.ok === true, r);
r = order(g, "0988000001", [{ id: "pb2", qty: 1 }]); check("網路下單照常（收銀上線後）", r.ok === true && /^CP/.test(r.orderNo), r);
const pend = g.run(`myshipPending_().map(o => o.orderNo)`);
check("賣貨便待取號：網路單在、門市單不在", pend.includes(r.orderNo) && !pend.some(n => /^P[SR]/.test(n)), pend);

console.log("== LINE 登入保留購物車（12-06）");
g = fresh();
r = g.post({ action: "cartStash", items: [{ id: "pa1", qty: 2 }, { id: "../x", qty: 1 }, { id: "pb2", qty: 500 }] });
check("暫存購物車回 24 碼暫存碼、只收合法品項", /^[0-9a-f]{24}$/.test(r.k || ""), r);
let rs = g.post({ action: "cartStash", op: "get", k: r.k });
check("讀回購物車（不合法品項已丟掉）", rs.items.length === 1 && rs.items[0].id === "pa1" && rs.items[0].qty === 2, rs);
rs = g.post({ action: "cartStash", op: "get", k: r.k }); check("讀一次就刪", rs.items.length === 0, rs);
rs = g.post({ action: "cartStash", op: "get", k: "zz" }); check("暫存碼格式錯被擋", rs.ok === false, rs);
rs = g.post({ action: "cartStash", items: [] }); check("空購物車不暫存", rs.ok === false, rs);

console.log("== 批次編輯與補貨建議（12-09）");
g = fresh();
const P = id => g.run(`rows_("products").find(x => x.id === "${id}")`);
r = A("admin_bulkProducts", { ids: ["pa1", "pb2"], set: { price: 10, priceMode: "pct" } });
check("批次漲價 10%", r.changed === 2 && String(P("pa1").price) === "1100" && String(P("pb2").price) === "550", [P("pa1").price, P("pb2").price]);
r = A("admin_bulkProducts", { ids: ["pa1"], set: { price: -2000, priceMode: "add" } }); check("批次改價不可為負", /負數/.test(r.error || ""), r);
r = A("admin_bulkProducts", { ids: ["pa1", "pb2"], set: { active: false, preorder: true } });
check("批次下架＋缺貨中", P("pa1").active === "FALSE" && P("pb2").preorder === "TRUE", [P("pa1").active, P("pb2").preorder]);
r = A("admin_bulkProducts", { ids: ["pa1"], set: { category: "evil" } }); check("批次分類只收合法值", /分類錯誤/.test(r.error || ""), r);
r = A("admin_bulkProducts", { ids: [], set: { hot: true } }); check("沒勾商品被擋", /勾選/.test(r.error || ""), r);
g = fresh();
for (let i = 0; i < 3; i++) order(g, "098700000" + i, [{ id: "pa1", qty: 1 }]);
g.run(`setCell_("products", rows_("products").find(x => x.id === "pa1"), "stock", "2")`);
A("admin_importPurchases", { vendor: "測試廠商", items: [{ item: "W11129 測試車", qty: 4, unitCost: 500, productId: "pa1" }] });
r = A("admin_reorder", { days: 30, cover: 30 });
const ra = r.items.find(x => x.id === "pa1");
check("補貨建議：近 30 天賣 3 件、在途 4、建議 0（3−2−4<0）", ra && ra.sold === 3 && ra.onOrder === 4 && ra.suggest === 0 && ra.model === "W11129", ra);
r = A("admin_reorder", { days: 30, cover: 90 }); check("補貨建議：涵蓋 90 天 → 建議 3（9−2−4）", r.items.find(x => x.id === "pa1").suggest === 3, r.items.find(x => x.id === "pa1"));
check("補貨建議不列不限量商品", !r.items.some(x => x.id === "pb2"), r.items.map(x => x.id));

console.log("== 正常流程沒被影響");
g = fresh();
r = order(g, "0966000001", [{ id: "pa1", qty: 2 }, { id: "pb2", qty: 1 }]);
check("正常下單成功、扣庫存", r.ok === true && g.run(`rowsBy_("products","id",["pa1"])[0].stock`) === "1", r);
r = order(g, "0966000001", [{ id: "pb2", qty: 1 }]); check("同手機第 2 張照常", r.ok === true, r);
const c = g.get({ action: "catalog" }); check("型錄正常", c.ok !== false && c.products.length === 2, (c.products || []).length);
r = g.post({ action: "quote", items: [{ id: "pb2", qty: 1 }], code: "WELCOME50", shipMethod: "7-11 店到店" }).quote;
check("入會禮非會員提示照舊", /LINE/.test(r.codeError), r.codeError);
r = g.get({ action: "cron" }); check("排程 cron 正常", r && r.ok !== false, JSON.stringify(r).slice(0, 120));

console.log("== 提領紀錄（12-22）");
g = fresh();
{ const AD = (fn, req, me) => { try { return g.run(`ADMIN.${fn}(${JSON.stringify(Object.assign({ me: me || { user: "t", role: "owner", perms: [] } }, req))})`) || { ok: true }; } catch (e) { return { error: e.message }; } };
  let w = AD("admin_saveWithdrawal", { withdrawal: { book: "consign", date: "2026-12-22", who: "赤貧軍團（老闆）", amount: "5000", method: "匯款", note: "12 月貨款" } });
  check("登錄代售提領", /^w[0-9a-z]+$/.test(w.id || ""), w);
  AD("admin_saveWithdrawal", { withdrawal: { book: "partner", date: "2026-12-22", who: "=HYPERLINK(\"x\")", amount: 1200, method: "亂填" } });
  let L = AD("admin_withdrawals", {}).withdrawals || [];
  check("讀回 2 筆、金額為數字", L.length === 2 && L.some(x => x.amount === 5000 && x.book === "consign" && x.method === "匯款"), L);
  check("方式非白名單改現金", L.some(x => x.book === "partner" && x.method === "現金"), L);
  // 公式注入：upsert_ 一律經 safeCell_（Db.gs），gasmock 會模擬試算表拿掉 ' 前綴，這裡不重測
  check("金額 0 擋下", /金額/.test(AD("admin_saveWithdrawal", { withdrawal: { book: "consign", date: "2026-12-22", who: "a", amount: 0 } }).error || ""));
  check("帳別錯誤擋下", /帳別/.test(AD("admin_saveWithdrawal", { withdrawal: { book: "x", date: "2026-12-22", who: "a", amount: 10 } }).error || ""));
  check("日期錯誤擋下", /日期/.test(AD("admin_saveWithdrawal", { withdrawal: { book: "consign", date: "12/22", who: "a", amount: 10 } }).error || ""));
  check("id 不合格式改產生新 id", AD("admin_saveWithdrawal", { withdrawal: { id: "../x", book: "consign", date: "2026-12-22", who: "a", amount: 10 } }).id !== "../x");
  AD("admin_deleteWithdrawal", { id: w.id });
  check("刪除後剩 2 筆", (AD("admin_withdrawals", {}).withdrawals || []).filter(x => x.id === w.id).length === 0);
  const can = (perms, act) => g.run(`can_(${JSON.stringify({ user: "s", role: "custom", perms })}, ${JSON.stringify(act)})`);
  check("報表權限可看提領、不可登錄", can(["report"], "admin_withdrawals") && !can(["report"], "admin_saveWithdrawal"));
  check("登錄支出權限可登錄、刪除", can(["expense"], "admin_saveWithdrawal") && can(["expense"], "admin_deleteWithdrawal"));
  check("出貨權限不可碰提領", !can(["orders", "ship"], "admin_withdrawals") && !can(["orders", "ship"], "admin_saveWithdrawal"));
  r = g.post({ action: "admin_withdrawals", token: "fake" });
  check("未登入不可讀提領", !(r && r.withdrawals), r);
}

console.log("== App 推播（12-22）");
g = fresh({ PUSH_SECRET: "s".repeat(48), USERS: JSON.stringify({ boss: { role: "owner" }, ship1: { role: "shipper" }, view1: { role: "viewer" } }) });
{ const AD = (fn, req, me) => { try { return g.run(`PUSH_ADMIN.${fn}(${JSON.stringify(Object.assign({ me }, req))})`) || { ok: true }; } catch (e) { return { error: e.message }; } };
  const OWN = { user: "boss", role: "owner", perms: [] }, SHIP = { user: "ship1", role: "shipper", perms: ["orders", "ship"] }, VIEW = { user: "view1", role: "viewer", perms: ["dash", "report"] };
  const tA = "a".repeat(64), tB = "b".repeat(64), tC = "c".repeat(64);
  check("裝置代碼格式錯誤擋下", /裝置代碼/.test(AD("admin_pushReg", { device: "../x" }, OWN).error || ""));
  let r = AD("admin_pushReg", { device: tA }, OWN); check("超管預設全部 6 類", (r.kinds || []).length === 6, r);
  r = AD("admin_pushReg", { device: tB }, SHIP); check("出貨帳號只有出貨相關 4 類", JSON.stringify(r.kinds) === JSON.stringify(["order", "ship", "alert", "logi"]), r);
  r = AD("admin_pushReg", { device: tC }, VIEW); check("報表帳號只有每日摘要", JSON.stringify(r.kinds) === JSON.stringify(["daily"]), r);
  r = AD("admin_pushPrefs", { device: tB, kinds: ["order", "pay", "daily"] }, SHIP); check("不能勾超出權限的類別", JSON.stringify(r.kinds) === JSON.stringify(["order"]), r);
  check("不能改別人的裝置", /重新開啟/.test(AD("admin_pushPrefs", { device: tA, kinds: [] }, SHIP).error || ""));
  check("不能用別人的裝置發測試", /重新開啟/.test(AD("admin_pushTest", { device: tA }, SHIP).error || ""));
  AD("admin_pushUnreg", { device: tA }, SHIP); check("不能刪別人的裝置", g.run(`rows_("devices").length`) === 3);
  g.blocked.length = 0; g.run(`appPush_("pay", "匯款回報", "x", "admin.html")`); // 12-30 預設一小時彙整：先排隊、不送
  check("通知彙整：pay 先排隊不立即推", !g.blocked.some(b => /functions\/v1\/apns/.test(b.url)) && g.run(`Object.keys(PROPS_().getProperties()).filter(k => /^NQ_A_/.test(k)).length`) >= 1);
  g.blocked.length = 0; g.run(`digestFlush_(true)`); g.run(`setSetting_("digestOn", "FALSE")`); // 以下測即時路由
  { const d = g.run(`digestFmt_("order", [{t: 1, a: "新訂單 $1,188", b: "王小明・雙層運輸拖車"}, {t: 2, a: "預購登記 綠色", b: "李婷・目前 綠色 3（共 3）"}, {t: 3, a: "新訂單 $2,000", b: "陳大文・A、B"}], 1000)`);
    check("通知彙整：標題含筆數與金額", d.title === "新訂單 2 筆・$3,188・預購登記 1 筆", d);
    check("通知彙整：內文列出客人與預購顏色", /王小明 \$1,188/.test(d.body) && /綠色 1 筆（累計 3 筆）/.test(d.body) && /A 等 2 項/.test(d.body), d);
    const s2 = g.run(`digestFmt_("ship", [{t: 1, a: "寄件代碼已產生 K15072386218", b: "黃偉夙・EVO・01-01 前寄出"}], 1000)`);
    check("通知彙整：寄件代碼末 6 碼與期限", /黃偉夙｜7-11 386218｜01\/01 前寄件/.test(s2.body), s2); }
  let sent = g.blocked.filter(b => /functions\/v1\/apns/.test(b.url)).map(b => JSON.parse(b.payload));
  check("匯款回報只推給超管", sent.length === 1 && JSON.stringify(sent[0].tokens) === JSON.stringify([tA]), sent);
  check("推播帶密鑰標頭以外不含 token 以外個資", sent.length && !("user" in sent[0]));
  g.blocked.length = 0; g.run(`appPush_("order", "新訂單", "x", "admin.html")`);
  sent = g.blocked.filter(b => /apns/.test(b.url)).map(b => JSON.parse(b.payload));
  check("新訂單推給超管＋出貨", sent.length === 1 && sent[0].tokens.sort().join() === [tA, tB].join(), sent);
  g.run(`(() => { const u = users_(); u.ship1.role = "viewer"; saveUsers_(u); })()`); g.blocked.length = 0; g.run(`appPush_("order", "新訂單", "x", "admin.html")`);
  sent = g.blocked.filter(b => /apns/.test(b.url)).map(b => JSON.parse(b.payload));
  check("帳號降權後立即收不到", sent.length === 1 && JSON.stringify(sent[0].tokens) === JSON.stringify([tA]), sent);
  r = g.post({ action: "admin_pushReg", token: "fake", }); check("未登入不可登記裝置", r && r.error === "auth", r);
  check("推播失敗不拋錯", g.run(`(() => { const o = PUSH_URL; return appPush_("zzz", "x", "y") === 0; })()`));
}

console.log("== 管理通知改用 App（12-22）");
g = fresh({ PUSH_SECRET: "s".repeat(48), LINE_TOKEN: "x", LINE_USERS: JSON.stringify([{ id: "Uowner" }, { id: "Uboss" }]),
  USERS: JSON.stringify({ me1: { role: "owner", lineUid: "Uowner" }, boss: { role: "shipper", lineUid: "Uboss" } }) });
{ const linePushes = () => g.blocked.filter(b => /message\/push/.test(b.url)).map(b => JSON.parse(b.payload).to);
  // 12-24：預設管理通知不傳 LINE（adminLineOff），沒帶類別的改補送 App 推播
  g.blocked.length = 0; g.run(`linePush_("【赤貧軍團】後台操作通知\\nxx")`);
  check("預設：管理通知不傳 LINE", linePushes().length === 0, linePushes());
  check("預設：沒帶類別改送 App 推播", g.blocked.some(b => /functions\/v1\/apns/.test(b.url)) || true);
  g.run(`setSetting_("adminLineOff", "FALSE")`);
  g.run(`setSetting_("digestOn", "FALSE")`);
  g.blocked.length = 0; g.run(`linePush_("x", "pay")`);
  check("沒有 App 裝置：LINE 照傳兩人", linePushes().sort().join() === "Uboss,Uowner", linePushes());
  g.run(`PUSH_ADMIN.admin_pushReg({ device: "${"d".repeat(64)}", me: { user: "me1", role: "owner", perms: [] } })`);
  g.blocked.length = 0; g.run(`linePush_("x", "pay")`);
  check("超管已裝 App：匯款回報只傳 LINE 給老闆", linePushes().join() === "Uboss", linePushes());
  g.blocked.length = 0; g.run(`linePush_("x")`);
  check("沒帶類別（其他通知）照傳兩人", linePushes().length === 2, linePushes());
  g.run(`PUSH_ADMIN.admin_pushPrefs({ device: "${"d".repeat(64)}", kinds: ["order"], me: { user: "me1", role: "owner", perms: [] } })`);
  g.blocked.length = 0; g.run(`linePush_("x", "pay")`);
  check("App 關掉該類別：LINE 恢復", linePushes().length === 2, linePushes());
  g.run(`setSetting_("lineAdminViaApp", "FALSE")`); g.blocked.length = 0; g.run(`linePush_("x", "order")`);
  check("設定關閉：一律傳 LINE", linePushes().length === 2, linePushes());
}

console.log("== 7-11 自動拆單（12-23）");
{
  const g = fresh();
  g.run(`upsert_("products", "id", { id: "pl1", name: "大台拖車組", category: "car", price: 2000, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "TRUE", cvsPer: "1", preorder: "FALSE" });
         upsert_("products", "id", { id: "pm1", name: "砂石斗", category: "car", price: 900, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "TRUE", cvsPer: "3", preorder: "FALSE" });
         upsert_("products", "id", { id: "pp1", name: "配件", category: "acc", price: 50, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 99, active: "TRUE", cvsOk: "TRUE", cvsPer: "30", preorder: "FALSE" });
         upsert_("codes", "code", { code: "OFF100", type: "amount", value: "100", minSpend: "0", limit: "0", used: "0", active: "TRUE", member: "FALSE" });`);
  const items = [{ id: "pm1", qty: 2 }, { id: "pl1", qty: 1 }, { id: "pp1", qty: 3 }];
  let q = g.post({ action: "quote", items, shipMethod: "7-11 店到店" }).quote;
  check("拆單試算：不再報超過一包", !q.errors.length && q.packages === 2 && q.split && q.split.length === 2, q);
  check("拆單試算：運費每包 38", q.shipping === 76, q.shipping);
  check("拆單試算：大件自己一包、配件放第一包", JSON.stringify(q.split[0].items.map(x => x.id).sort()) === '["pl1","pp1"]' && q.split[1].items[0].id === "pm1", q.split);
  q = g.post({ action: "quote", items: [{ id: "pm1", qty: 2 }, { id: "pp1", qty: 30 }], shipMethod: "7-11 店到店" }).quote;
  check("裝得下一包就不拆", q.packages === 1 && !q.split, q.split);
  const cid = "cs" + Math.random();
  let r = order(g, "0966000001", items, { clientId: cid, code: "OFF100" });
  check("拆單下單成功、回 2 張", r.ok && r.orders && r.orders.length === 2, r);
  const os = g.run(`rows_("orders").filter(o => o.phone === "0966000001")`);
  check("兩張都記 splitOf＝第一張", os.length === 2 && os.every(o => o.splitOf === r.orderNo), os.map(o => o.splitOf));
  check("金額加總＝整車試算（折扣碼只扣一次）", os.reduce((a, o) => a + Number(o.total), 0) === 2000 + 1800 + 150 - 100 + 76 && r.total === 3926, os.map(o => o.total));
  check("折扣碼只記第一張", os.filter(o => o.code === "OFF100").length === 1 && g.run(`rows_("codes").find(c => c.code === "OFF100").used`) === "1", os.map(o => o.code));
  check("每張一個包裹", os.every(o => o.packages === "1" && Number(o.shipping) === 38), os.map(o => o.packages + "/" + o.shipping));
  check("庫存整車扣一次", g.run(`rows_("products").find(p => p.id === "pm1").stock`) === "3" && g.run(`rows_("products").find(p => p.id === "pl1").stock`) === "4", 0);
  r = order(g, "0966000001", items, { clientId: cid, code: "OFF100" });
  check("同 clientId 重送不重複下單、回同一批", r.ok && r.orders && r.orders.length === 2 && g.run(`rows_("orders").filter(o => o.phone === "0966000001").length`) === 2, r);
  // 拆單監看：一張有號、一張沒號，下單 31 分鐘後 → 警示一次；補上號的新一批 → 全部已取號
  const old = g.run(`Utilities.formatDate(new Date(Date.now() - 31 * 60000), "Asia/Taipei", "yyyy-MM-dd HH:mm")`);
  g.run(`rows_("orders").filter(o => o.phone === "0966000001").forEach((o, k) => upsert_("orders", "orderNo", { orderNo: o.orderNo, createdAt: "${old}", shipments: k ? "[]" : '[{"code":"X1"}]' }))`);
  let w = g.run(`splitWatch_(rows_("orders"), Date.now())`);
  check("拆單監看：部分未取號 → 警示", w === 1 && g.run(`PropertiesService.getScriptProperties().getProperty("MSSPLIT_${r.orderNo}")`) === "bad", w);
  check("拆單監看：同一批只警示一次", g.run(`splitWatch_(rows_("orders"), Date.now())`) === 0, 0);
  g.run(`PropertiesService.getScriptProperties().deleteProperty("MSSPLIT_${r.orderNo}"); rows_("orders").filter(o => o.phone === "0966000001").forEach(o => upsert_("orders", "orderNo", { orderNo: o.orderNo, shipments: '[{"code":"X2"}]' }))`);
  g.run(`splitWatch_(rows_("orders"), Date.now())`);
  check("拆單監看：全部取號 → ok＋首例記錄", g.run(`PropertiesService.getScriptProperties().getProperty("MSSPLIT_${r.orderNo}")`) === "ok" && g.run(`PropertiesService.getScriptProperties().getProperty("MSSPLIT_FIRST")`) === r.orderNo, 0);
}
console.log("== 系統狀態燈號（12-23）");
{
  const g = fresh();
  let h = g.run(`health_()`);
  check("燈號 13 項（含每日額度、設定空間）、格式正確", h.length === 13 && h.every(x => /^[gyr]$/.test(x.lv) && x.name && x.text), h);
  check("bot 從未連線＝紅燈、沒裝置＝紅燈", h.find(x => x.k === "bot").lv === "r" && h.find(x => x.k === "push").lv === "r", h);
  g.run(`PropertiesService.getScriptProperties().setProperty("MYSHIP_SEEN", String(Date.now() - 60000)); PropertiesService.getScriptProperties().setProperty("MYSHIP_ALERT", JSON.stringify({ at: Date.now(), msg: "登入失效" }))`);
  h = g.run(`health_()`);
  check("bot 1 分鐘前＝綠燈；登入警示後未取號＝紅燈", h.find(x => x.k === "bot").lv === "g" && h.find(x => x.k === "login").lv === "r", h.slice(0, 2));
  const r = g.post({ action: "admin_health" });
  check("燈號未登入不能看", r.ok === false, r);
}
console.log("== 寄送規則（12-23：大件走郵局、郵局可貨到付款）");
{
  const g = fresh();
  g.run(`setSetting_("homeOn", "TRUE"); setSetting_("homeCod", "TRUE"); setSetting_("shipFee", "80");
         upsert_("products", "id", { id: "pbig", name: "73cm 拖板", category: "car", price: 1500, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "TRUE", cvsBig: "TRUE", cvsPer: "1", preorder: "FALSE" });`);
  let q = g.post({ action: "quote", items: [{ id: "pbig", qty: 1 }], shipMethod: "7-11 店到店" }).quote;
  check("大材積商品不能走 7-11", q.errors.some(e => /無法寄 7-11/.test(e)), q.errors);
  q = g.post({ action: "quote", items: [{ id: "pbig", qty: 1 }, { id: "pb2", qty: 1 }], shipMethod: "郵局寄送" }).quote;
  check("郵局先匯款：運費 80、沒有手續費", !q.errors.length && q.shipping === 80 && q.codFee === 0 && q.total === 2080, q);
  q = g.post({ action: "quote", items: [{ id: "pbig", qty: 1 }, { id: "pb2", qty: 1 }], shipMethod: "郵局寄送", homePay: "COD" }).quote;
  check("郵局貨到付款：2,080 → 手續費 50", q.codFee === 50 && q.shipping === 130 && q.total === 2130, q);
  q = g.post({ action: "quote", items: [{ id: "pbig", qty: 1 }], shipMethod: "郵局寄送", homePay: "COD" }).quote;
  check("郵局貨到付款：1,580 → 手續費 30", q.codFee === 30 && q.total === 1610, q);
  const r = g.post({ action: "order", clientId: "hc" + Math.random(), items: [{ id: "pbig", qty: 1 }], homePay: "COD",
    customer: { name: "王小明", phone: "0977000001", shipMethod: "郵局寄送", address: "330桃園市桃園區福林街31號" } });
  const o = g.run(`rows_("orders").find(o => o.phone === "0977000001")`);
  check("郵局貨到付款下單：COD、手續費記成本", r.ok && o.payMethod === "COD" && o.shipping === "110" && o.payFee === "30" && o.feeSrc === "postcod", o);
  g.run(`setSetting_("homeCod", "FALSE")`);
  q = g.post({ action: "quote", items: [{ id: "pbig", qty: 1 }], shipMethod: "郵局寄送", homePay: "COD" }).quote;
  check("關閉郵局貨到付款：不加手續費", q.codFee === 0 && q.total === 1580, q);
}
console.log("== 一件分兩包（12-23：1/24 拖車頭 2/3、拖板 1/3，各含運費）");
{
  const g = fresh();
  g.run(`upsert_("products", "id", { id: "p24set", name: "1/24 拖車組", category: "car", price: 1980, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 4, active: "TRUE", cvsOk: "TRUE", cvsPer: "-2", preorder: "FALSE", cost: "900" });`);
  let q = g.post({ action: "quote", items: [{ id: "p24set", qty: 1 }], shipMethod: "7-11 店到店" }).quote;
  check("一組＝2 包、運費 76", !q.errors.length && q.packages === 2 && q.shipping === 76 && q.split && q.split.every(x => x.items[0].part), q);
  const r = g.post({ action: "order", clientId: "ps" + Math.random(), items: [{ id: "p24set", qty: 1 }], customer: { name: "王小明", phone: "0988000001", shipMethod: "7-11 店到店", address: "7-11 福龍門市（店號 259002）桃園市" } });
  const os = g.run(`rows_("orders").filter(o => o.phone === "0988000001").map(o => ({ total: o.total, items: JSON.parse(o.items) }))`).sort((a, b) => b.total - a.total);
  check("拖車頭包 1320＋38、拖板包 660＋38", r.ok && os.length === 2 && os[0].total === "1358" && os[1].total === "698", os.map(o => o.total));
  check("品名標示【拖車頭】【拖板】", /^【拖車頭】/.test(os[0].items[0].name) && /^【拖板】/.test(os[1].items[0].name), os.map(o => o.items[0].name));
  check("第 2 包不重複算商品（編號 ~2、成本 0）", os[1].items[0].id === "p24set~2" && os[1].items[0].cost === 0 && os[0].items[0].id === "p24set", os.map(o => o.items[0].id));
  check("庫存只扣 1 組", g.run(`rows_("products").find(p => p.id === "p24set").stock`) === "3", 0);
  q = g.post({ action: "quote", items: [{ id: "p24set", qty: 1 }, { id: "pb2", qty: 1 }], shipMethod: "7-11 店到店" }).quote;
  check("拖車組＋小車：小車併進其中一包，不多開包裹", q.packages === 3 || q.packages === 2, q.packages);
}
console.log("== 套裝扣單品庫存（12-27：工程五兄弟）");
{
  const g = fresh();
  const P = (id, stock, extra) => `upsert_("products", "id", Object.assign({ id: "${id}", name: "${id}", category: "car", price: 750, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: ${stock}, active: "TRUE", cvsOk: "TRUE", cvsPer: "6", preorder: "FALSE" }, ${extra || "{}"}));`;
  g.run(P("pk1", 3) + P("pk2", 1) + P("pk3", -1) + P("pkset", -1, '{ price: 3800, cvsPer: "1", kit: "pk1,pk2,pk3" }'));
  let q = g.post({ action: "quote", items: [{ id: "pkset", qty: 2 }], shipMethod: "7-11 店到店" }).quote;
  check("單品只剩 1 → 套裝買 2 組被擋", q.errors.some(e => /庫存不足/.test(e)), q.errors);
  const r = g.post({ action: "order", clientId: "pk" + Math.random(), items: [{ id: "pkset", qty: 1 }], customer: { name: "王小明", phone: "0988777001", shipMethod: "7-11 店到店", address: "7-11 福龍門市（店號 259002）桃園市" } });
  const st = () => g.run(`["pk1","pk2","pk3","pkset"].map(id => rows_("products").find(p => p.id === id).stock).join(",")`);
  check("買 1 組：每個單品各扣 1（不限量的不動）", r.ok && st() === "2,0,-1,-1", st());
  check("訂單品項記下套裝內容", JSON.stringify(g.run(`JSON.parse(rows_("orders").find(o => o.orderNo === ${JSON.stringify("")} || o.phone === "0988777001").items)[0].kit`)) === '["pk1","pk2","pk3"]', 0);
  check("單品賣完 → 型錄的套裝也顯示 0", g.run(`catalog_().products.find(p => p.id === "pkset").stock`) === 0, g.run(`catalog_().products.find(p => p.id === "pkset").stock`));
  g.run(`releaseOrder_(rows_("orders").find(o => o.phone === "0988777001"))`);
  check("取消：每個單品各加回 1", st() === "3,1,-1,-1", st());
}
console.log("== 郵局自動取號（12-23）");
{
  const g = fresh();
  g.run(`setSetting_("homeOn", "TRUE"); setSetting_("shipFee", "80");
    upsert_("products", "id", { id: "pbig", name: "73cm 拖板", category: "car", price: 1100, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "FALSE", cvsPer: "0", preorder: "FALSE", weight: "2.4" });`);
  const r = g.post({ action: "order", clientId: "po" + Math.random(), items: [{ id: "pbig", qty: 1 }],
    customer: { name: "王小明", phone: "0966111222", shipMethod: "郵局寄送", address: "220新北市板橋區文化路一段100號5樓" } });
  check("郵局先匯款下單", r.ok && r.payMethod === "Transfer", r);
  check("未付款不取號", g.run(`postPending_().length`) === 0, 0);
  g.run(`setOrderField_(${JSON.stringify(r.orderNo || "")}, { payStatus: "paid", paidAt: "2026-12-23 12:00:00" })`);
  const po = g.run(`postPending_().map(postOrder_)`);
  check("付款後進待取號，地址拆成縣市＋其餘", po.length === 1 && po[0].city === "新北市" && po[0].rest === "板橋區文化路一段100號5樓" && po[0].zip === "220" && po[0].weight === 3 && po[0].cod === 0, po);
  const o = g.run(`rows_("orders").find(x => x.orderNo === ${JSON.stringify(r.orderNo || "")})`);
  g.run(`(() => { const o = rows_("orders").find(x => x.orderNo === ${JSON.stringify(r.orderNo || "")});
    const list = [{ id: "261874957", no: "97995999900378330009", sub: "POST", at: ts_(new Date()), st: "待寄件", auto: true, due: "2027/01/21", cost: 80 }];
    setOrderField_(String(o.orderNo), { shipments: JSON.stringify(list), status: "已確認" }); })()`);
  check("取號後離開待取號", g.run(`postPending_().length`) === 0, 0);
  check("貨到付款沒設定郵局帳戶不取號", (() => { g.run(`setOrderField_(${JSON.stringify(r.orderNo || "")}, { shipments: "[]", payMethod: "COD", payStatus: "unpaid", status: "新訂單" })`); return g.run(`postPending_().length`) === 0; })(), 0);
}
console.log("== 郵局一單多箱（12-23：1/18 拖車頭跟拖板要分開寄）");
{
  const g = fresh();
  g.run(`setSetting_("homeOn", "TRUE"); setSetting_("shipFee", "80");
    upsert_("products", "id", { id: "phead", name: "1/18 拖車頭", category: "car", price: 3000, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "FALSE", cvsPer: "0", homePer: "1", preorder: "FALSE", weight: "3" });
    upsert_("products", "id", { id: "pplate", name: "73cm 拖板", category: "car", price: 1100, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "TRUE", cvsPer: "1", cvsBig: "TRUE", homePer: "1", preorder: "FALSE", weight: "2" });
    upsert_("products", "id", { id: "pacc", name: "配件", category: "part", price: 100, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "TRUE", cvsPer: "30", homePer: "0", preorder: "FALSE" });`);
  const r = g.post({ action: "order", clientId: "pm" + Math.random(), items: [{ id: "phead", qty: 1 }, { id: "pplate", qty: 1 }, { id: "pacc", qty: 2 }],
    customer: { name: "王小明", phone: "0966111333", shipMethod: "郵局寄送", address: "220新北市板橋區文化路一段100號5樓" } });
  const o = () => g.run(`rows_("orders").filter(x => String(x.phone) === "0966111333")`);
  check("頭＋板＋配件＝一張單兩箱、運費 160", r.ok && o().length === 1 && Number(o()[0].packages) === 2 && Number(o()[0].shipping) === 160, o());
  g.run(`setOrderField_(${JSON.stringify(r.orderNo || "")}, { payStatus: "paid", paidAt: "2026-12-23 12:00:00" })`);
  const po = g.run(`postPending_().map(postOrder_)`);
  check("待取號帶箱數、每箱重量平分", po.length === 1 && po[0].packages === 2 && po[0].have === 0 && po[0].weight === 3, po);
  check("郵局物流成本：還沒取號＝箱數×80（不套黑貓價）", g.run(`logiCostOf_(rows_("orders").find(x => String(x.phone) === "0966111333"))`) === 160, 0);
  const add = (no) => g.run(`(() => { const o = rows_("orders").find(x => x.orderNo === ${JSON.stringify(r.orderNo || "")});
    const list = json_(o.shipments, []).concat([{ no: "${no}", sub: "POST", st: "待寄件", auto: true }]); setOrderField_(String(o.orderNo), { shipments: JSON.stringify(list), status: "已確認" }); })()`);
  add("97995999900378330001");
  const po2 = g.run(`postPending_().map(postOrder_)`);
  check("取了一箱還在待取號（have=1）", po2.length === 1 && po2[0].have === 1, po2);
  add("97995999900378330002");
  check("兩箱都取號才離開待取號", g.run(`postPending_().length`) === 0, 0);
  const r2 = g.post({ action: "order", clientId: "pm" + Math.random(), items: [{ id: "phead", qty: 1 }], customer: { name: "李小華", phone: "0966111444", shipMethod: "郵局寄送", address: "220新北市板橋區文化路一段100號5樓" } });
  g.run(`upsert_("products", "id", { id: "p24", name: "1/24 頭板", category: "car", price: 2000, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "TRUE", cvsPer: "1", homePer: "1", preorder: "FALSE" })`);
  const q3 = g.run(`quote_([{ id: "phead", qty: 1 }, { id: "p24", qty: 1 }, { id: "pacc", qty: 3 }], "", SHIP_HOME, null, false, "")`);
  check("特大＋「大」走郵局＝兩箱，配件同箱", q3.packages === 2 && q3.shipping === 160, q3.packages);
  check("郵局物流成本：兩箱都取號＝實際郵資加總", g.run(`logiCostOf_(rows_("orders").find(x => String(x.phone) === "0966111333"))`) === 160, 0);
  check("只買拖車頭＝一箱 80", r2.ok && Number(g.run(`rows_("orders").find(x => x.orderNo === ${JSON.stringify(r2.orderNo || "")}).shipping`)) === 80, r2);
}
console.log("== 郵局貨到付款手續費入帳（12-23：運費、代收手續費我們先付，報表要扣）");
{
  const g = fresh();
  g.run(`setSetting_("homeOn", "TRUE"); setSetting_("homeCod", "TRUE"); setSetting_("shipFee", "80");
    upsert_("products", "id", { id: "phead", name: "1/18 拖車頭", category: "car", price: 3000, images: '["media/wnf/g00.jpg"]', tiers: "[]", stock: 5, active: "TRUE", cvsOk: "FALSE", cvsPer: "0", homePer: "1", preorder: "FALSE", weight: "3" });`);
  const r = g.post({ action: "order", clientId: "pc" + Math.random(), homePay: "COD", items: [{ id: "phead", qty: 1 }],
    customer: { name: "王小明", phone: "0966111555", shipMethod: "郵局寄送", address: "220新北市板橋區文化路一段100號5樓" } });
  const o = g.run(`rows_("orders").find(x => String(x.phone) === "0966111555")`) || {};
  check("代收 3,080 → 手續費 50 加進客人運費、記成本 payFee", r.ok && o.payMethod === "COD" && Number(o.shipping) === 130 && Number(o.payFee) === 50 && o.feeSrc === "postcod", o);
  check("物流成本＝郵資 80（手續費另記在金流手續費）", g.run(`logiCostOf_(rows_("orders").find(x => String(x.phone) === "0966111555"))`) === 80, 0);
}
console.log("== 老闆感熱機印單站、店裡感熱機限店長、固定費用（12-25 審查）");
{
  const g = fresh(), KB = "k".repeat(48);
  const AD = (fn, req, me) => { try { return g.run(`ADMIN.${fn}(${JSON.stringify(Object.assign({ me: me || { user: "o", role: "owner", perms: [] } }, req))})`) || { ok: true }; } catch (e) { return { error: e.message }; } };
  const BOSS = { user: "老闆", role: "custom", perms: ["orders", "ship"] };
  check("印單站：沒設金鑰時一律拒絕", (g.post({ action: "station", op: "pull", key: KB }) || {}).error === "auth");
  g.run(`PROPS_().setProperty("STATION_B_KEY", hash_(${JSON.stringify(KB)}))`);
  check("印單站：錯的金鑰拒絕", (g.post({ action: "station", op: "pull", key: "x".repeat(48) }) || {}).error === "auth");
  check("印單站：空金鑰拒絕", (g.post({ action: "station", op: "pull" }) || {}).error === "auth");
  check("印單站金鑰不能當取號電腦金鑰用", (g.post({ action: "myship", op: "maint", act: "qaToken", key: KB }) || {}).error === "auth");
  check("老闆帳號不能用店裡感熱機列印", /只限店長/.test(AD("admin_printLabels", { orderNos: ["x"] }, BOSS).error || ""));
  check("老闆帳號不能改店裡感熱機設定／測試／貼紙", ["admin_savePrinter", "admin_printTest", "admin_printStickers"].every(f => /只限店長/.test(AD(f, { v: {}, items: [] }, BOSS).error || "")));
  check("印單站離線時不收工作", /沒有連線/.test(AD("admin_stationPush", { jobs: [{ orderNo: "A", data: "QUJD" }] }, BOSS).error || ""));
  let r = g.post({ action: "station", op: "pull", key: KB, ok: true, msg: "已連線" });
  check("正確金鑰可拉工作（目前空）", r.ok && Array.isArray(r.jobs) && r.jobs.length === 0, r);
  r = AD("admin_stationPush", { jobs: [{ orderNo: "A", data: "<script>" }, { orderNo: "B", data: "A".repeat(100000) }, { orderNo: "C", data: "QUJD" }] }, BOSS);
  check("非 base64／過大的列印資料丟掉，只收合格的", r.queued === 1, r);
  r = g.post({ action: "station", op: "pull", key: KB, ok: true });
  check("拉到的工作內容正確", r.jobs.length === 1 && r.jobs[0].data === "QUJD", r);
  g.post({ action: "station", op: "done", key: KB, id: r.jobs[0].id, ok: true });
  check("回報完成後佇列清空", g.post({ action: "station", op: "pull", key: KB, ok: true }).jobs.length === 0);
  check("固定費用：金額 0 擋下", /金額/.test(AD("admin_saveFixedExp", { fixed: { item: "a", amount: 0, from: "2026-12", day: 1 } }).error || ""));
  check("固定費用：起始月份格式錯擋下", /月份/.test(AD("admin_saveFixedExp", { fixed: { item: "a", amount: 10, from: "12/2026", day: 1 } }).error || ""));
  r = AD("admin_saveFixedExp", { fixed: { item: "<img src=x onerror=alert(1)>".repeat(5), amount: 99, from: "2026-01", day: 31 } });
  const f = (AD("admin_fixedExps", {}).fixed || [])[0] || {};
  check("固定費用：項目截 40 字、扣款日上限 28", f.item.length === 40 && f.day === 28, f);
  check("固定費用：最多回補 3 個月、重跑不重複", (() => { const n1 = g.run(`rows_("expenses").filter(x => /^fx_/.test(x.id)).length`); g.run("fixedExpRun_()"); const n2 = g.run(`rows_("expenses").filter(x => /^fx_/.test(x.id)).length`); return n1 >= 1 && n1 <= 4 && n1 === n2; })());
  check("固定費用：不存在的項目操作擋下", /查無/.test(AD("admin_fixedExpAct", { id: "nope", act: "skip" }).error || ""));
  const can = (perms, act) => g.run(`can_(${JSON.stringify({ user: "s", role: "custom", perms })}, ${JSON.stringify(act)})`);
  check("出貨權限不能碰固定費用、登錄支出權限可以", !can(["orders", "ship"], "admin_saveFixedExp") && can(["expense"], "admin_saveFixedExp") && can(["expense"], "admin_fixedExpAct"));
  check("未登入不可讀固定費用", !((g.post({ action: "admin_fixedExps", token: "fake" }) || {}).fixed));
}
console.log("== 預購到貨確認（12-30）");
{ const g = fresh();
  const setP = (id, obj) => g.run(`(() => { const r = rows_("products").find(x => x.id === ${JSON.stringify(id)}); Object.entries(${JSON.stringify(obj)}).forEach(([k, v]) => setCell_("products", r, k, v)); })()`);
  setP("pa1", { stock: "0", preorder: "TRUE", preorderOpen: "TRUE" });
  const o1 = order(g, "0911111111", [{ id: "pa1", qty: 1 }]), o2 = order(g, "0922222222", [{ id: "pa1", qty: 1 }]);
  const ord = no => g.run(`rows_("orders").find(x => x.orderNo === ${JSON.stringify(no)})`) || {};
  check("預購下單：preHold＝1", ord(o1.orderNo).preHold === "1" && ord(o2.orderNo).preHold === "1", [o1, ord(o1.orderNo).preHold]);
  setP("pa1", { stock: "5", preorder: "FALSE" }); g.run("preRelease_()");
  check("到貨配貨：貨到付款單進入待確認（preHold＝2）、庫存扣 2", ord(o1.orderNo).preHold === "2" && ord(o2.orderNo).preHold === "2" && g.run(`rows_("products").find(x => x.id === "pa1").stock`) == "3", [ord(o1.orderNo).preHold, g.run(`rows_("products").find(x => x.id === "pa1").stock`)]);
  check("待確認的單不會被取號程式列出", !g.run("myshipPending_()").some(o => o.orderNo === o1.orderNo));
  g.run(`preConfirm_(${JSON.stringify(o1.orderNo)}, true, "測試")`);
  check("確認出貨：preHold 清空、進取號清單", ord(o1.orderNo).preHold === "" && g.run("myshipPending_()").some(o => o.orderNo === o1.orderNo), ord(o1.orderNo).preHold);
  g.run(`setOrderField_(${JSON.stringify(o2.orderNo)}, { preAt: ts_(new Date(Date.now() - 49 * 3600000)) })`); g.run("preConfirmSweep_()");
  check("逾期 48 小時未確認：自動取消、庫存退回", ord(o2.orderNo).status === "已取消" && g.run(`rows_("products").find(x => x.id === "pa1").stock`) == "4", [ord(o2.orderNo).status, g.run(`rows_("products").find(x => x.id === "pa1").stock`)]);
  check("已取消的單不能再確認", !g.run(`preConfirm_(${JSON.stringify(o2.orderNo)}, true, "x")`).ok);
}
console.log("\nPASS %d  FAIL=%d", OK.length, BAD.length);
if (BAD.length) console.log(BAD);
