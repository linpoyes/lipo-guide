/* ── App 推播（2026-12-22，使用者：App 想做通知）──
   後台帳號在 App 裡登入時登記裝置（devices 表），各自勾要收哪幾類；權限不夠的類別收不到。
   Apps Script 沒有 ES256，簽不出 APNs 的 JWT → 實際送出交給 Supabase 雲端函式 apns（supabase/functions/apns），
   用指令碼屬性 PUSH_SECRET 驗證。推播免費、不吃 LINE 額度；失敗一律吞掉，不能讓下單、取號跟著失敗。 */
const PUSH_URL = "https://flbeejzexavjescmonlr.supabase.co/functions/v1/apns";
// [類別, 名稱, 需要的權限]（名稱：書面語、四到六字，同排班表推播的用語慣例）
const PUSH_KINDS = [["order", "新訂單", "orders"], ["ship", "寄件代碼", "ship"], ["alert", "取號異常", "ship"], ["pay", "匯款回報", "pay"], ["logi", "物流異常", "orders"], ["daily", "每日摘要", "dash"]];
const pushMe_ = rec => rec ? { role: rec.role, perms: permsOf_(rec) } : null;
function pushAllowed_(me, kind) { const k = PUSH_KINDS.find(x => x[0] === kind); return !!(me && k && (me.role === "owner" || (me.perms || []).indexOf(k[2]) >= 0)); }
const pushTok_ = t => /^[0-9a-f]{32,200}$/i.test(String(t || "")) ? String(t).toLowerCase() : "";

function pushSend_(tokens, title, body, url, kind) {
  const sec = PROPS_().getProperty("PUSH_SECRET"); if (!sec || !tokens.length) return 0;
  const r = UF_.fetch(PUSH_URL, { method: "post", contentType: "application/json", muteHttpExceptions: true, headers: { "x-push-secret": sec },
    payload: JSON.stringify({ tokens: tokens, title: String(title).slice(0, 80), body: String(body || "").slice(0, 400), url: url || "admin.html", kind: kind || "" }) });
  const j = json_(r.getContentText(), {});
  (j.gone || []).forEach(t => { try { remove_("devices", "token", String(t)); } catch (e) {} });
  return Number(j.sent) || 0;
}
// 推給所有勾了這一類、而且權限夠的裝置
function appPush_(kind, title, body, url) {
  try {
    const users = users_();
    const toks = rows_("devices").filter(d => String(d.kinds || "").split(",").indexOf(kind) >= 0 && pushAllowed_(pushMe_(users[String(d.user)]), kind)).map(d => String(d.token));
    return pushSend_(toks, title, body, url, kind);
  } catch (e) { console.error("App 推播失敗 " + kind + "：" + e); return 0; }
}
// 推播用的訂單摘要：收件人・品項
function pushOrderLine_(o) {
  const items = json_(o.items, []).map(i => String(i.name).replace(/\s*[｜|]\s*/g, " ") + (i.qty > 1 ? "×" + i.qty : "")).join("、");
  return String(o.name || "") + "・" + (items.length > 60 ? items.slice(0, 59) + "…" : items);
}
function pushOrder_(orderNo, kind, title) {
  try { const o = rowsBy_("orders", "orderNo", [String(orderNo)])[0]; if (!o) return;
    appPush_(kind, title + " $" + Number(o.total).toLocaleString(), pushOrderLine_(o), "admin.html#order=" + o.orderNo); } catch (e) {}
}
// 每日摘要：21:00 後第一次排程送一次
function pushDaily_() {
  const now = new Date(), day = Utilities.formatDate(now, "Asia/Taipei", "yyyy-MM-dd"), p = PROPS_();
  if (Number(Utilities.formatDate(now, "Asia/Taipei", "H")) < 21 || p.getProperty("PUSHDAY") === day) return "skip";
  p.setProperty("PUSHDAY", day);
  const os = rows_("orders").filter(o => String(o.status) !== "已取消"), today = os.filter(o => String(o.createdAt).slice(0, 10) === day);
  const rev = today.reduce((a, o) => a + (Number(o.total) || 0), 0), web = today.filter(o => String(o.channel) !== "pos").length;
  const nNew = os.filter(o => String(o.channel) !== "pos" && String(o.status) === "新訂單").length, nShip = os.filter(o => String(o.channel) !== "pos" && String(o.status) === "已確認").length;
  return appPush_("daily", "今日營業摘要 $" + rev.toLocaleString(), "訂單 " + today.length + " 筆（網路 " + web + "・門市 " + (today.length - web) + "）・待確認 " + nNew + "・待出貨 " + nShip, "admin.html");
}

const PUSH_ADMIN = {
  // App 開啟並登入後台時登記（裝置代碼放 device：token 欄位是後台登入權杖）（同一支手機換帳號登入＝改歸新帳號，類別重設成新帳號的預設）
  admin_pushReg: r => {
    const t = pushTok_(r.device); if (!t) throw new Error("裝置代碼錯誤");
    const me = r.me, cur = rows_("devices").find(d => String(d.token) === t), mine = cur && String(cur.user) === me.user;
    const avail = PUSH_KINDS.filter(k => pushAllowed_(me, k[0])).map(k => k[0]);
    const kinds = mine ? String(cur.kinds || "").split(",").filter(k => avail.indexOf(k) >= 0) : avail;
    upsert_("devices", "token", { token: t, user: me.user, kinds: kinds.join(","), at: mine ? String(cur.at) : ts_(new Date()), lastAt: ts_(new Date()) });
    // 同一帳號最多保留 10 台（換手機、重裝留下的舊代碼）
    rows_("devices").filter(d => String(d.user) === me.user).sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))).slice(10).forEach(d => remove_("devices", "token", String(d.token)));
    return { kinds: kinds, avail: avail };
  },
  admin_pushPrefs: r => {
    const t = pushTok_(r.device), cur = rows_("devices").find(d => String(d.token) === t);
    if (!cur || String(cur.user) !== r.me.user) throw new Error("請重新開啟 App 後再試");
    const kinds = (Array.isArray(r.kinds) ? r.kinds : []).map(String).filter(k => pushAllowed_(r.me, k));
    upsert_("devices", "token", { token: t, kinds: kinds.join(",") });
    return { kinds: kinds };
  },
  admin_pushTest: r => {
    const t = pushTok_(r.device), cur = rows_("devices").find(d => String(d.token) === t);
    if (!cur || String(cur.user) !== r.me.user) throw new Error("請重新開啟 App 後再試");
    const n = pushSend_([t], "測試通知", "App 通知設定完成，" + r.me.user + " 之後會在這支手機收到後台通知。", "admin.html", "test");
    if (!n) throw new Error("推播送出失敗，請確認手機的通知設定已允許赤貧軍團");
    return { sent: n };
  },
  admin_pushUnreg: r => { const t = pushTok_(r.device), cur = rows_("devices").find(d => String(d.token) === t); if (cur && String(cur.user) === r.me.user) remove_("devices", "token", t); },
};
