// 兩種後端（試算表／Supabase）跑同一個情境，逐步比對回應、最後逐表逐欄比對資料。
// 用法：source supabase/test/env.sh && GAS_DIR=<含 Code.gs、Db.gs 的資料夾> node supabase/test/parity.js
// ⚠️ 會清空並重灌 Supabase 的資料表（只能在切換正式前、或對測試專案跑）。
"use strict";
const { createGas, makeSpreadsheet } = require("./gasmock");
const fs = require("fs"), os = require("os");
const SB = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SERVICE_KEY: process.env.SUPABASE_SERVICE_KEY };
if (!SB.SUPABASE_URL || !SB.SUPABASE_SERVICE_KEY) throw new Error("source supabase/test/env.sh first");
const MYSHIP_KEY = fs.readFileSync(os.homedir() + "/myship-bot/.key", "utf8").trim();
const BASE = Date.parse("2026-12-03T10:00:00+08:00");

// ── 種子資料（刻意放進容易出錯的值：前導 0、公式字串、負數、小數、JSON 鍵順序、空白、Unicode）──
function seed(sp, g) {
  const S = g.ctx.SHEETS === undefined ? g.run("SHEETS") : g.ctx.SHEETS, TAB = g.run("TAB");
  const put = (k, objs) => { const sh = sp.insertSheet(TAB[k]); const cols = S[k]; sh.getRange(1, 1, 1, cols.length).setValues([cols]);
    if (objs.length) sh.getRange(2, 1, objs.length, cols.length).setValues(objs.map(o => cols.map(c => o[c] === undefined ? "" : String(o[c])))); };
  const cat = JSON.parse(fs.readFileSync(__dirname + "/catalog-sample.json", "utf8"));
  const prods = cat.products.map((p, i) => ({ id: p.id, name: p.name, category: p.category, price: p.price, listPrice: p.listPrice || "", desc: p.desc, images: JSON.stringify(p.images), tiers: JSON.stringify(p.tiers),
    stock: i % 4 === 0 ? 24 : i % 4 === 1 ? "" : i % 4 === 2 ? -1 : 0, active: i === 3 ? "FALSE" : "TRUE", hot: p.hot ? "TRUE" : "FALSE", sort: p.sort, updatedAt: "2026-12-01T00:00:00.000Z", cvsOk: p.cvsOk ? "TRUE" : "FALSE", brand: p.brand,
    supplier: i % 2 ? "赤貧軍團（老闆）" : "", commission: i % 2 ? 5 : "", preorder: p.preorder ? "TRUE" : "FALSE", cvsPer: p.cvsPer || "", homePer: "0", dims: "", weight: "", cost: i % 3 ? "724.5" : "", splitMode: i % 2 ? "commission" : "profit", costBy: i % 2 ? "owner" : "us",
    group: p.group, groupLabel: p.groupLabel, salePrice: i === 5 ? 999 : 0, saleStart: i === 5 ? "2026-12-01 00:00" : "", saleEnd: i === 5 ? "2026-12-31 23:59" : "", related: i === 2 ? cat.products[0].id + "," + cat.products[1].id : "" }));
  prods[0].stock = 24; prods[0].active = "TRUE"; prods[0].preorder = "FALSE"; prods[0].cvsOk = "TRUE"; prods[0].cvsPer = 6;
  prods[1].stock = 10; prods[1].active = "TRUE"; prods[1].preorder = "FALSE"; prods[1].cvsOk = "TRUE"; prods[1].cvsPer = 6; prods[1].desc = "=IMPORTXML(\"http://x\",\"//a\")";
  put("products", prods);
  put("videos", cat.videos.map((v, i) => ({ id: v.id, title: v.title, src: v.src, poster: v.poster, productId: v.productId, active: "TRUE", sort: v.sort, updatedAt: "2026-11-09T00:00:00.000Z", kind: v.kind })));
  put("codes", [{ code: "WELCOME50", type: "amount", value: 50, minSpend: 0, limit: 0, used: 3, active: "TRUE", note: "入會禮", member: "TRUE" },
    { code: "OLD10", type: "percent", value: 10, minSpend: 500, startAt: "2026-01-01", endAt: "2026-12-31", limit: 100, used: "", active: "TRUE", note: "-負號開頭備註", member: "FALSE" }]);
  const set = { ordersOpen: "TRUE", requireLine: "FALSE", shipFee: "150", shipFeeCvs: "38", homeOn: "FALSE", homeCod: "TRUE", welcomeCode: "WELCOME50", notice: "**公告** +1 測試", hotWords: "", pointsOn: "TRUE", cartRemindOn: "TRUE" };
  put("settings", Object.keys(set).map(k => ({ key: k, value: set[k] })));
  const orders = [];
  for (let i = 0; i < 40; i++) {
    const p = cat.products[i % 6], q = 1 + i % 3, d = new Date(BASE - (40 - i) * 86400000 / 2);
    const items = [{ id: p.id, name: p.name, qty: q, retail: p.price, price: p.price, unit: p.price, total: p.price * q, supplier: "", commission: 0, cost: 0, splitMode: "profit", costBy: "us" }];
    orders.push({ orderNo: "CP2611" + String(100000 + i), createdAt: g.ctx.Utilities.formatDate(d, "Asia/Taipei", "yyyy-MM-dd HH:mm"), name: i % 5 ? "王小明" : "Mary Lee", phone: "09" + String(12345678 + i).padStart(8, "0"),
      line: "", shipMethod: "7-11 店到店", address: i === 7 ? "=HYPERLINK(\"x\")" : "7-11 福龍門市（店號 259002）桃園市", note: i % 9 === 0 ? "【測試單】" : "", items: JSON.stringify(items), subtotal: p.price * q, tierSaving: 0, code: i % 6 === 0 ? "WELCOME50" : "",
      codeDiscount: i % 6 === 0 ? 50 : 0, shipping: 38, total: p.price * q + 38 - (i % 6 === 0 ? 50 : 0), status: ["新訂單", "已確認", "已出貨", "已完成", "已取消"][i % 5], payStatus: i % 5 === 3 ? "paid" : "unpaid",
      clientId: "cid" + i, packages: "1", lineUid: i % 4 === 0 ? "Uaaaa" + (i % 8) : "", lineName: i % 4 === 0 ? "會員" + (i % 8) : "", payMethod: "COD", ecpayNo: "", payFee: i % 7 === 0 ? "31.5" : "", paidAt: "",
      vaBank: "", vaAccount: i === 11 ? "0012345678901234" : "", vaExpire: "", pointsUsed: "0", shipments: i % 5 === 1 ? JSON.stringify([{ id: "CM" + i, no: "J1" + i, sub: "MYSHIP", at: "2026-11-30 10:00:00", st: "待寄件", auto: true, due: "2026/12/04 23:59", cost: 38 }]) : "",
      restocked: i % 5 === 4 ? "TRUE" : "", feeSrc: "", payRef: i === 12 ? "01234" : "" });
  }
  put("orders", orders);
  const tr = [];
  for (let i = 0; i < 3000; i++) { const d = new Date(BASE - (3000 - i) * 400000); tr.push({ ts: g.ctx.Utilities.formatDate(d, "Asia/Taipei", "yyyy-MM-dd HH:mm:ss"), vid: "v" + String(i % 300).padStart(8, "0"), sid: "s" + String(Math.floor(i / 5)).padStart(8, "0"),
    type: ["view", "product", "cart", "search", "order", "checkout", "cmp"][i % 7], page: "shop", pid: cat.products[i % 10].id, q: i % 7 === 3 ? ["supra", "=cmd", "攀爬"][i % 3] : "", n: String(i % 3), src: ["", "facebook", "LINE", "google"][i % 4], ref: "", dev: i % 2 ? "手機" : "電腦", os: "iOS" }); }
  put("traffic", tr);
  put("members", [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ uid: "Uaaaa" + i, name: "會員" + i, pic: "", friend: i % 2 ? "TRUE" : "FALSE", firstAt: "2026-11-0" + (i + 1) + " 12:00", lastAt: "2026-12-01 12:00", logins: String(i + 1), birthday: i === 2 ? "12-25" : "" })));
  put("expenses", [{ id: "e1", date: "2026-11-30", item: "包材", amount: 350, note: "", scope: "all" }]);
  put("purchases", [{ id: "b1", date: "2026-12-01", vendor: "狗狗雞", item: "EVO9", productId: "", qty: 10, unitCost: "359.5", arrivals: JSON.stringify([{ date: "2026-12-02", qty: 4 }]), note: "", updatedAt: "2026-12-02 10:00:00", poNo: "PO1" }]);
  put("logilog", [{ ts: "2026-11-10 10:00:00", orderNo: "CP1", id: "1", code: "300", msg: "-退貨" }]);
  put("audit", Array.from({ length: 30 }, (_, i) => ({ ts: "2026-12-01 10:" + String(i).padStart(2, "0") + ":00", user: "彥", role: "owner", action: "儲存商品", detail: i === 3 ? "+1 測試" : "售價 1200→1100", target: "p" + i })));
  put("restock", [{ id: "r1", productId: cat.products[3].id, uid: "Uaaaa1", name: "會員1", at: "2026-12-01 10:00:00", notifiedAt: "" }]);
  put("carts", [{ uid: "Uaaaa3", items: JSON.stringify([{ id: cat.products[0].id, qty: 2 }]), at: String(BASE - 30 * 3600000), remindedAt: "" }]);
  put("reviews", [{ id: "rv1", orderNo: "CP2611100003", productId: cat.products[3].id, uid: "Uaaaa3", name: "會員3", stars: 5, text: "很好", at: "2026-12-01 10:00", hidden: "FALSE", reply: "" }]);
  put("pushes", [{ id: "m1", at: "2026-12-01 10:00:00", by: "彥", segment: "全部", count: 3, text: "測試" }]);
  put("linestats", [{ date: "2026-12-01", followers: 50, reach: 40, blocks: 2, delivery: JSON.stringify({ push: 3, reply: 5 }) }]);
  put("fbstats", [{ date: "2026-12-01", follows: 1200, newFollows: 3, reach: 900, views: 1500, engage: 40, pageViews: 22 }]);
  put("fbposts", [{ id: "104_1", at: "2026-12-01T12:00:00+0000", msg: "貼文", pic: "", url: "", reach: 0, views: 100, clicks: 3, reacts: 5, upd: "2026-12-02 10:00:00" }]);
}

function scenario(g, log) {
  let step = 0;
  const S = (name, fn) => { step++; g.clockSet(BASE + step * 61000); g.reseed(step); let r; try { r = fn(); } catch (e) { r = { THROWN: String(e.message || e) }; } log.push([step, name, r]); return r; };
  const P = g.props, cat = JSON.parse(fs.readFileSync(__dirname + "/catalog-sample.json", "utf8")), p0 = cat.products[0].id, p1 = cat.products[1].id;
  P.USERS = JSON.stringify({ owner1: { salt: "s", hash: g.run('hash_("s:pw1")'), role: "owner" }, ship1: { salt: "t", hash: g.run('hash_("t:pw2")'), role: "shipper" } });
  const mt = "memtoken0000000000000000000000000000";
  P["MEM_" + g.run('hash_("' + mt + '")')] = JSON.stringify({ uid: "Uaaaa3", name: "會員3", pic: "", friend: true, at: "x", exp: BASE + 30 * 86400000 });
  S("catalog", () => g.get({ action: "catalog" }));
  const tok = S("login", () => g.post({ action: "login", user: "owner1", pass: "pw1" })).token;
  S("loginFail", () => g.post({ action: "login", user: "owner1", pass: "bad" }));
  const shipTok = S("login2", () => g.post({ action: "login", user: "ship1", pass: "pw2" })).token;
  S("admin_all", () => g.post({ action: "admin_all", token: tok }));
  const np = S("saveProduct new", () => g.post({ action: "admin_saveProduct", token: tok, product: { name: "新商品｜紅", price: 1200, stock: 5, active: true, cvsOk: true, cvsPer: 3, images: ["media/wnf/g00.jpg"], tiers: [{ qty: 2, price: 1100 }], brand: " 問南風 ", supplier: "", cost: 800 } }));
  S("saveProduct edit", () => g.post({ action: "admin_saveProduct", token: tok, product: { id: np.id, name: "新商品｜紅", price: 1250, stock: 5, active: true, cvsOk: true, cvsPer: 3, images: ["media/wnf/g00.jpg", "drive:abc"], tiers: [], group: "新群組", groupLabel: "紅", salePrice: 999, saleStart: "2026-12-01T00:00" } }));
  S("saveProduct unlimited", () => g.post({ action: "admin_saveProduct", token: tok, product: { name: "不限量", price: 300, stock: "", active: true, cvsOk: true } }));
  S("shipper cannot save", () => g.post({ action: "admin_saveProduct", token: shipTok, product: { name: "x" } }));
  S("saveCode", () => g.post({ action: "admin_saveCode", token: tok, codeObj: { code: "test10", type: "percent", value: 10, minSpend: 0, active: true } }));
  S("saveCode amt", () => g.post({ action: "admin_saveCode", token: tok, codeObj: { code: "AMT50", type: "amount", value: 50, minSpend: 100, limit: 5, active: true, member: true } }));
  S("quote", () => g.post({ action: "quote", items: [{ id: p0, qty: 2 }, { id: np.id, qty: 1 }], code: "TEST10", shipMethod: "7-11 店到店" }));
  S("quote member", () => g.post({ action: "quote", items: [{ id: p0, qty: 1 }], code: "AMT50", shipMethod: "7-11 店到店", memberToken: mt, usePoints: true }));
  S("quote bad", () => g.post({ action: "quote", items: [{ id: "nope", qty: 1 }, { id: p1, qty: 99 }], shipMethod: "黑貓宅配" }));
  const cust = { name: "王小明", phone: "0912345678", shipMethod: "7-11 店到店", address: "7-11 福龍門市（店號 259002）", note: "=SUM(1)" };
  const oA = S("order A", () => g.post({ action: "order", items: [{ id: p0, qty: 2 }, { id: np.id, qty: 1 }], code: "TEST10", customer: Object.assign({}, cust), clientId: "c-A" }));
  S("order A dup", () => g.post({ action: "order", items: [{ id: p0, qty: 2 }], customer: Object.assign({}, cust), clientId: "c-A" }));
  const oB = S("order B member", () => g.post({ action: "order", items: [{ id: p1, qty: 1 }], code: "AMT50", customer: Object.assign({}, cust, { name: "Mary Lee" }), clientId: "c-B", memberToken: mt, usePoints: true }));
  S("order bad name", () => g.post({ action: "order", items: [{ id: p1, qty: 1 }], customer: Object.assign({}, cust, { name: "A1" }), clientId: "c-X" }));
  S("admin_orders", () => g.post({ action: "admin_orders", token: tok }));
  S("cancel A", () => g.post({ action: "admin_orderStatus", token: tok, orderNo: oA.orderNo, field: "status", value: "已取消" }));
  S("restore A", () => g.post({ action: "admin_orderStatus", token: tok, orderNo: oA.orderNo, field: "status", value: "新訂單" }));
  S("paid B", () => g.post({ action: "admin_orderStatus", token: tok, orderNos: [oB.orderNo], field: "payStatus", value: "paid" }));
  S("shipper cannot pay", () => g.post({ action: "admin_orderStatus", token: shipTok, orderNo: oB.orderNo, field: "payStatus", value: "paid" }));
  S("setTracking A", () => g.post({ action: "admin_setTracking", token: tok, orderNo: oA.orderNo, tracking: "J1234567890" }));
  const ms = (op, o) => g.post(Object.assign({ action: "myship", key: MYSHIP_KEY, op: op }, o || {}));
  S("myship bad key", () => g.post({ action: "myship", key: "x", op: "pending" }));
  S("myship pending", () => ms("pending"));
  S("myship done B", () => ms("done", { orderNo: oB.orderNo, code: "J99887766554", cm: "CM26120399", due: "2026/12/07 23:59" }));
  S("myship done B dup", () => ms("done", { orderNo: oB.orderNo, code: "J99887766554", cm: "CM26120399" }));
  S("myship active", () => ms("active"));
  S("myship shipped", () => ms("state", { orderNo: oB.orderNo, code: "J99887766554", state: "shipped" }));
  S("myship arrived", () => ms("state", { orderNo: oB.orderNo, code: "J99887766554", state: "arrived" }));
  S("myship done state", () => ms("state", { orderNo: oB.orderNo, code: "J99887766554", state: "done" }));
  S("myship fail", () => ms("fail", { orderNo: "CP2611100000", msg: "測試失敗" }));
  S("myship alert", () => ms("alert", { msg: "測試" }));
  S("maint setCost", () => ms("maint", { act: "setCost", field: "cost", values: { [p0]: "700", [p1]: "650.5" } }));
  S("maint savePurchase", () => ms("maint", { act: "admin_savePurchase", args: { purchase: { date: "2026-12-03", vendor: "狗狗雞", item: "SCANIA", qty: 3, unitCost: 1200.4, arrivals: [{ date: "2026-12-03", qty: 1 }] } } }));
  S("importPurchases", () => g.post({ action: "admin_importPurchases", token: tok, poNo: "PO2612", vendor: "狗狗雞", date: "2026-12-03", items: [{ item: "=A1", qty: 2, unitCost: 100 }, { item: "坦克", qty: 1, unitCost: 394 }] }));
  S("importPurchases dup", () => g.post({ action: "admin_importPurchases", token: tok, poNo: "PO2612", items: [{ item: "x", qty: 1, unitCost: 1 }] }));
  S("purchases", () => g.post({ action: "admin_purchases", token: tok }));
  S("deletePurchase", () => g.post({ action: "admin_deletePurchase", token: tok, id: "b1" }));
  S("saveExpense", () => g.post({ action: "admin_saveExpense", token: tok, expense: { date: "2026-12-03", item: "廣告", amount: 500, scope: "all" } }));
  S("expenses", () => g.post({ action: "admin_expenses", token: tok }));
  S("deleteExpense", () => g.post({ action: "admin_deleteExpense", token: tok, id: "e1" }));
  S("track", () => g.post({ action: "track", vid: "vtest00001", sid: "stest00001", src: "facebook", dev: "手機", os: "iOS", sent: BASE + 999, ev: [{ t: "view", page: "shop", at: BASE + 900 }, { t: "search", q: "=evil", n: 0, at: BASE + 950 }, { t: "product", pid: p0 }] }));
  S("dashboard 7", () => g.post({ action: "admin_dashboard", token: tok, days: 7 }));
  S("dashboard 1", () => g.post({ action: "admin_dashboard", token: tok, days: 1 }));
  S("memberCenter", () => g.post({ action: "memberCenter", memberToken: mt }));
  S("cartSync", () => g.post({ action: "cartSync", memberToken: mt, items: [{ id: p0, qty: 1 }] }));
  S("cartSync same", () => g.post({ action: "cartSync", memberToken: mt, items: [{ id: p0, qty: 1 }] }));
  S("restockSub", () => g.post({ action: "restockSub", memberToken: mt, productId: cat.products[3].id }));
  S("reviewSubmit", () => g.post({ action: "reviewSubmit", memberToken: mt, orderNo: oB.orderNo, productId: p1, stars: 4, text: "不錯 -好" }));
  S("setBirthday", () => g.post({ action: "setBirthday", memberToken: mt, md: "03-15" }));
  S("setBirthday again", () => g.post({ action: "setBirthday", memberToken: mt, md: "04-15" }));
  S("orderLookup", () => g.post({ action: "orderLookup", no: oA.orderNo, phone: "0912345678" }));
  S("orderLookup bad", () => g.post({ action: "orderLookup", no: oA.orderNo, phone: "0900000000" }));
  S("orderStatus", () => g.get({ action: "orderStatus", no: oA.orderNo, cid: "c-A" }));
  S("reviews", () => g.post({ action: "admin_reviews", token: tok }));
  S("reviewSet", () => g.post({ action: "admin_reviewSet", token: tok, id: "rv1", hidden: true, reply: "謝謝" }));
  S("reviewDelete", () => g.post({ action: "admin_reviewDelete", token: tok, id: "rv1" }));
  S("trafficPurge", () => g.post({ action: "admin_trafficPurge", token: tok, vid: "v00000007" }));
  S("audit", () => g.post({ action: "admin_audit", token: tok }));
  S("saveSettings", () => g.post({ action: "admin_saveSettings", token: tok, settings: { notice: "新公告", shipFeeCvs: "40" } }));
  S("pushLog", () => g.post({ action: "admin_pushLog", token: tok }));
  S("deleteOrder A", () => g.post({ action: "admin_deleteOrder", token: tok, orderNo: oA.orderNo }));
  S("deleteProduct", () => g.post({ action: "admin_deleteProduct", token: tok, id: np.id }));
  S("deleteCode", () => g.post({ action: "admin_deleteCode", token: tok, code: "TEST10" }));
  S("cron", () => g.get({ action: "cron" }));
  S("webhook follow", () => g.postRaw({ cb: "line" }, JSON.stringify({ events: [{ type: "follow", replyToken: "r1", source: { userId: "Ufollow1" } }, { type: "message", replyToken: "r2", source: { userId: "Uaaaa5" }, message: { type: "text", text: "聯絡客服" } }] })));
  S("catalog end", () => g.get({ action: "catalog" }));
  S("admin_all end", () => g.post({ action: "admin_all", token: tok }));
}

// mode：baseline＝改版前的正式程式（只有 Code.gs，試算表）／sheets＝新程式、正式環境、試算表／supabase＝新程式、測試環境、Supabase
function runMode(mode) {
  let now = BASE;
  const sp = makeSpreadsheet("SHEET");
  const props = Object.assign({ SHEET_ID: "SHEET", MEDIA_FOLDER: "F", LINE_TOKEN: "x", LINE_USERS: JSON.stringify([{ id: "Uadmin", name: "管理者" }]), GH_TOKEN: "x" }, SB);
  const g = createGas(mode === "baseline" ? { env: "production", props, spreadsheet: sp, clock: () => now, files: [process.env.BASELINE] }
    : mode === "prodsb" ? { env: "production", props: Object.assign(props, { DB_BACKEND: "supabase" }), spreadsheet: sp, clock: () => now }
    : { env: mode === "sheets" ? "production" : "staging", props, spreadsheet: sp, clock: () => now });
  g.clockSet = t => { now = t; }; g.reseed = s => { g.ctx.Math.random = (() => { let r = s * 7919; return () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; }; })(); };
  seed(sp, g);
  if (mode === "supabase" || mode === "prodsb") {
    g.run('sb_("delete", "catalog_snapshot?id=like.stg_*")'); g.run('sb_("delete", "catalog_snapshot?id=in.(list,reviews)")');
    const t0 = Date.now(), r = g.post({ action: "myship", key: MYSHIP_KEY, op: "maint", act: "dbSync", mode: "replace" });
    console.log("dbSync", JSON.stringify(r).slice(0, 400), Date.now() - t0, "ms");
    const par = g.post({ action: "myship", key: MYSHIP_KEY, op: "maint", act: "dbParity" });
    console.log("parity after sync:", Object.entries(par.tables).filter(([k, v]) => v.diffs || v.sheet !== v.db).map(([k, v]) => k + JSON.stringify(v)).join("\n") || "all equal");
    g.run("dbFlush_()");
  }
  const log = [], t0 = Date.now();
  scenario(g, log);
  console.log(mode, "scenario", Date.now() - t0, "ms; supabase calls", g.sbLog.length, "blocked outbound", g.blocked.length);
  const tables = {};
  if (mode !== "baseline") g.run("DB_MODE_ = ''; dbFlush_()");
  g.run("Object.keys(SHEETS)").forEach(k => { tables[k] = g.run('rows_("' + k + '")').map(r => { delete r._row; return r; }); });
  if (mode === "prodsb") g.run('sb_("delete", "catalog_snapshot?id=in.(list,reviews)")'); // 正式快照列不留（切換時由 dbBackend 重建）
  const blockedCache = mode === "supabase" ? g.run('json_(CACHE_().get("blocked"), [])') : [];
  return { log, tables, blocked: g.blocked.map(b => String(b.method).toUpperCase() + " " + b.url.replace(/\?.*/, "")), stgBlocked: blockedCache.map(b => b.url.replace(/\?.*/, "")), sbLog: g.sbLog };
}

const runs = { baseline: runMode("baseline"), sheets: runMode("sheets"), supabase: runMode("supabase") };
if (process.env.PRODSB) { runs.prodsb = runMode("prodsb"); }
const strip = o => JSON.parse(JSON.stringify(o, (k, v) => k === "build_ms" ? undefined : v));
let bad = 0;
function compare(an, bn, a, b) {
  let n = 0;
  a.log.forEach((x, i) => { const y = b.log[i]; const sa = JSON.stringify(strip(x[2])), sb = JSON.stringify(strip(y[2]));
    if (sa !== sb) { n++; console.log("RESP DIFF " + an + "/" + bn + " step", x[0], x[1], "\n  " + an + ":", sa.slice(0, 500), "\n  " + bn + ":", sb.slice(0, 500)); } });
  Object.keys(a.tables).forEach(k => {
    const A = a.tables[k], B = b.tables[k];
    if (A.length !== B.length) { n++; console.log("TABLE", an, bn, k, "rows", A.length, "vs", B.length); }
    A.forEach((r, i) => { const s = B[i] || {}; Object.keys(r).forEach(c => { if (String(r[c]) !== String(s[c])) { n++; if (n < 60) console.log("CELL", an, bn, k, i, c, String(JSON.stringify(r[c])).slice(0, 80), "≠", String(JSON.stringify(s[c])).slice(0, 80)); } }); });
  });
  console.log("== " + an + " vs " + bn + ": " + (n ? n + " differences" : "identical"));
  bad += n;
}
compare("baseline", "sheets", runs.baseline, runs.sheets);
compare("sheets", "supabase", runs.sheets, runs.supabase);
if (runs.prodsb) compare("sheets", "prodsb", runs.sheets, runs.prodsb);
const a = runs.sheets, b = runs.supabase;
console.log("steps", a.log.length, "responses errors:", a.log.filter(x => x[2] && (x[2].THROWN || x[2].ok === false)).map(x => x[0] + ":" + x[1] + ":" + (x[2].THROWN || x[2].error)).join(" | "));
console.log("staging guard blocked (supabase run):", [...new Set(b.stgBlocked)].join(", "));
const leaks = [...new Set(b.blocked)].filter(x => !/^GET /.test(x));
console.log("staging: non-GET external calls that reached UrlFetchApp (must be none except LINE login/verify):", leaks.join(", ") || "none");
const slow = b.sbLog.slice().sort((x, y) => y.ms - x.ms).slice(0, 5).map(x => x.method + " " + x.url.replace(/^https:\/\/[^/]+/, "") + " " + x.ms + "ms");
console.log("slowest supabase calls:", slow.join(" | "));
console.log("baseline outbound calls:", [...new Set(runs.baseline.blocked)].join(", "));
console.log(bad ? "TOTAL: " + bad + " differences" : "TOTAL: identical");
fs.writeFileSync((process.env.OUT || "/tmp") + "/parity-log.json", JSON.stringify({ sheets: a.log, supabase: b.log }, null, 1));
