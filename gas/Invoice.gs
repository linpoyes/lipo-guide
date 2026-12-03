/* ═════════════ 電子發票（綠界 B2C，2026-12-03，預設關閉 invoiceOn＝FALSE）═════════════
   使用者 12-03：「先做，先不要使用」。小規模營業人（月營業額 20 萬以下）可免用統一發票，要不要開由使用者確認稅籍後決定。
   API：https://einvoice(-stage).ecpay.com.tw/B2CInvoice/Issue（開立）、/Invalid（作廢）。
   請求 JSON：{ MerchantID, RqHeader: { Timestamp }, Data: AES-128-CBC(PKCS7, key＝HashKey, iv＝HashIV)( URL 編碼(JSON) ) 的 base64 }；回應 Data 同法解密。
   Apps Script 沒有 AES，下面 aes128_ 是純 JS 實作，已用綠界文件的範例（{"Name":"Test","ID":"A123456789"}）與 Node crypto 交叉驗證。
   金鑰：指令碼屬性 ECINV_MID／ECINV_KEY／ECINV_IV（後台只寫不讀）；ECINV_STAGE（預設 TRUE）＝測試站＋綠界公開測試帳號 2000132。
   開立時機：訂單變「已完成」（取貨付款＝取件時付款）後由排程 invAuto_ 自動開立；後台訂單也可手動「開立發票」、「作廢」。
   金額一律含稅（應稅 TaxType 1）；折扣（套組、折扣碼、積分）依品項金額比例攤進品項金額，不出現負數行；運費另列一行；$0 贈品不列。 */
const aes128_ = (() => {
  const S = new Array(256), SI = new Array(256), x2 = a => ((a << 1) ^ (a & 0x80 ? 0x11b : 0)) & 255;
  const mul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; a = x2(a); b >>= 1; } return r; };
  (() => { let p = 1, q = 1; do { p = p ^ x2(p); q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 0x09;
      const v = q ^ ((q << 1 | q >> 7) & 255) ^ ((q << 2 | q >> 6) & 255) ^ ((q << 3 | q >> 5) & 255) ^ ((q << 4 | q >> 4) & 255) ^ 0x63; S[p] = v; SI[v] = p; } while (p !== 1); S[0] = 0x63; SI[0x63] = 0; })();
  function expand(key) {
    const w = key.slice(); let rc = 1;
    for (let i = 16; i < 176; i += 4) {
      let t = w.slice(i - 4, i);
      if (i % 16 === 0) { t = [S[t[1]] ^ rc, S[t[2]], S[t[3]], S[t[0]]]; rc = x2(rc); }
      for (let j = 0; j < 4; j++) w[i + j] = w[i - 16 + j] ^ t[j];
    }
    return w;
  }
  function enc(b, w) {
    let s = b.map((v, i) => v ^ w[i]);
    for (let r = 1; r <= 10; r++) {
      const t = s.map(v => S[v]), u = new Array(16);
      for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) u[c * 4 + rr] = t[((c + rr) % 4) * 4 + rr]; // ShiftRows
      if (r < 10) for (let c = 0; c < 4; c++) { const a = u.slice(c * 4, c * 4 + 4);
        u[c * 4] = mul(a[0], 2) ^ mul(a[1], 3) ^ a[2] ^ a[3]; u[c * 4 + 1] = a[0] ^ mul(a[1], 2) ^ mul(a[2], 3) ^ a[3];
        u[c * 4 + 2] = a[0] ^ a[1] ^ mul(a[2], 2) ^ mul(a[3], 3); u[c * 4 + 3] = mul(a[0], 3) ^ a[1] ^ a[2] ^ mul(a[3], 2); }
      s = u.map((v, i) => v ^ w[r * 16 + i]);
    }
    return s;
  }
  function dec(b, w) {
    let s = b.map((v, i) => v ^ w[160 + i]);
    for (let r = 9; r >= 0; r--) {
      const u = new Array(16);
      for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) u[((c + rr) % 4) * 4 + rr] = s[c * 4 + rr]; // InvShiftRows
      let t = u.map(v => SI[v]).map((v, i) => v ^ w[r * 16 + i]);
      if (r > 0) for (let c = 0; c < 4; c++) { const a = t.slice(c * 4, c * 4 + 4);
        t[c * 4] = mul(a[0], 14) ^ mul(a[1], 11) ^ mul(a[2], 13) ^ mul(a[3], 9); t[c * 4 + 1] = mul(a[0], 9) ^ mul(a[1], 14) ^ mul(a[2], 11) ^ mul(a[3], 13);
        t[c * 4 + 2] = mul(a[0], 13) ^ mul(a[1], 9) ^ mul(a[2], 14) ^ mul(a[3], 11); t[c * 4 + 3] = mul(a[0], 11) ^ mul(a[1], 13) ^ mul(a[2], 9) ^ mul(a[3], 14); }
      s = t;
    }
    return s;
  }
  const bytes = str => String(str).split("").map(ch => ch.charCodeAt(0) & 255); // 只處理 ASCII（URL 編碼後一定是 ASCII）
  return {
    encrypt: (plain, key, iv) => { const w = expand(bytes(key)); let prev = bytes(iv), d = bytes(plain); const pad = 16 - d.length % 16; for (let i = 0; i < pad; i++) d.push(pad);
      const out = []; for (let i = 0; i < d.length; i += 16) { prev = enc(d.slice(i, i + 16).map((v, k) => v ^ prev[k]), w); out.push.apply(out, prev); } return out; },
    decrypt: (data, key, iv) => { const w = expand(bytes(key)); let prev = bytes(iv); const out = [];
      for (let i = 0; i < data.length; i += 16) { const blk = data.slice(i, i + 16); out.push.apply(out, dec(blk, w).map((v, k) => v ^ prev[k])); prev = blk; }
      const pad = out[out.length - 1]; return out.slice(0, out.length - (pad > 0 && pad <= 16 ? pad : 0)).map(c => String.fromCharCode(c)).join(""); },
  };
})();
const INV_TEST_ = { mid: "2000132", key: "ejCk326UnaZWKisg", iv: "q9jcZX8Ib9LM8wYk" }; // 綠界文件公開的測試站帳號（只能用在測試站）
function invCfg_() {
  const p = PROPS_(), stage = p.getProperty("ECINV_STAGE") !== "FALSE";
  const c = stage ? INV_TEST_ : { mid: p.getProperty("ECINV_MID") || "", key: p.getProperty("ECINV_KEY") || "", iv: p.getProperty("ECINV_IV") || "" };
  const on = bool_(getSettings_().invoiceOn), ready = !!(c.mid && c.key && c.iv);
  return Object.assign({}, c, { on: on, stage: stage, ready: ready, base: stage ? "https://einvoice-stage.ecpay.com.tw" : "https://einvoice.ecpay.com.tw",
    public: { on: on, stage: stage, ready: ready, mid: (p.getProperty("ECINV_MID") || "").replace(/^(.{2}).*(.{2})$/, "$1•••$2"), keySet: !!p.getProperty("ECINV_KEY"), ivSet: !!p.getProperty("ECINV_IV") } });
}
const invEnc_ = s => encodeURIComponent(s).replace(/[!'()*]/g, ch => "%" + ch.charCodeAt(0).toString(16).toUpperCase());
function invCall_(path, data, cfg) {
  cfg = cfg || invCfg_();
  if (!cfg.ready) throw new Error("電子發票金鑰未設定");
  const enc = Utilities.base64Encode(aes128_.encrypt(invEnc_(JSON.stringify(data)), cfg.key, cfg.iv).map(b => b > 127 ? b - 256 : b));
  const res = UF_.fetch(cfg.base + path, { method: "post", contentType: "application/json", muteHttpExceptions: true,
    payload: JSON.stringify({ MerchantID: cfg.mid, RqHeader: { Timestamp: Math.floor(Date.now() / 1000) }, Data: enc }) });
  const j = json_(res.getContentText(), {});
  if (Number(j.TransCode) !== 1 || !j.Data) throw new Error("綠界發票連線失敗：" + (j.TransMsg || res.getResponseCode()));
  const raw = aes128_.decrypt(Utilities.base64Decode(j.Data).map(b => b & 255), cfg.key, cfg.iv);
  return json_(decodeURIComponent(raw.replace(/\+/g, " ")), {});
}
// 統一編號檢查碼（財政部 2023 起改為能被 5 整除；第 7 碼為 7 時另一種算法也可）
function taxIdOk_(v) {
  if (!/^\d{8}$/.test(v)) return false;
  const w = [1, 2, 1, 2, 1, 2, 4, 1]; let sum = 0;
  v.split("").forEach((d, i) => { const p = Number(d) * w[i]; sum += Math.floor(p / 10) + p % 10; });
  return sum % 5 === 0 || (v[6] === "7" && (sum + 1) % 5 === 0);
}
// 結帳送來的發票資料 → 驗證後存到訂單 invInfo（前台 invoiceCheck 同規則）
function invClean_(v) {
  v = v || {}; const t = String(v.type || "cloud"), s = x => String(x || "").normalize("NFKC").trim();
  if (t === "cloud") return { type: t };
  if (t === "mobile") { const c = s(v.carrier).toUpperCase(); if (!/^\/[0-9A-Z+\-.]{7}$/.test(c)) throw new Error("手機條碼格式為「/」加 7 碼"); return { type: t, carrier: c }; }
  if (t === "cert") { const c = s(v.carrier).toUpperCase(); if (!/^[A-Z]{2}\d{14}$/.test(c)) throw new Error("自然人憑證條碼為 2 個英文字母加 14 個數字"); return { type: t, carrier: c }; }
  if (t === "donate") { const c = s(v.love); if (!/^\d{3,7}$/.test(c)) throw new Error("愛心碼為 3–7 位數字"); return { type: t, love: c }; }
  if (t === "company") { const id = s(v.taxId), ti = s(v.title).slice(0, 60); if (!taxIdOk_(id)) throw new Error("統一編號不正確"); if (!ti) throw new Error("請填寫發票抬頭"); return { type: t, taxId: id, title: ti }; }
  throw new Error("發票類型不正確");
}
// 依訂單組出開立資料：品項金額扣掉折扣（依金額比例，最後一項補差額），運費一行，總和＝訂單總額
function invPayload_(o, mid) {
  const info = json_(o.invInfo, { type: "cloud" }), items = json_(o.items, []).filter(i => Number(i.total) > 0);
  const goods = items.reduce((a, i) => a + Number(i.total), 0), ship = Number(o.shipping) || 0, total = Number(o.total) || 0;
  let left = total - ship; const lines = [];
  items.forEach((i, k) => {
    const amt = k === items.length - 1 ? left : Math.round((total - ship) * Number(i.total) / (goods || 1)); left -= amt;
    lines.push({ ItemSeq: k + 1, ItemName: String(i.name).replace(/\s*[｜|]\s*/g, " ").slice(0, 100), ItemCount: Number(i.qty), ItemWord: "件",
      ItemPrice: Math.round(amt / Number(i.qty) * 1e7) / 1e7, ItemTaxType: "1", ItemAmount: amt });
  });
  if (ship > 0) lines.push({ ItemSeq: lines.length + 1, ItemName: "運費", ItemCount: 1, ItemWord: "式", ItemPrice: ship, ItemTaxType: "1", ItemAmount: ship });
  const d = { MerchantID: mid, RelateNumber: String(o.orderNo) + Date.now().toString(36).toUpperCase().slice(-5), CustomerPhone: String(o.phone), CustomerEmail: "",
    Print: "0", Donation: "0", LoveCode: "", CarrierType: "", CarrierNum: "", TaxType: "1", SalesAmount: total, InvType: "07", vat: "1", Items: lines, InvoiceRemark: "赤貧軍團訂單 " + o.orderNo };
  if (info.type === "cloud") { d.CarrierType = "1"; }
  else if (info.type === "mobile") { d.CarrierType = "3"; d.CarrierNum = info.carrier; }
  else if (info.type === "cert") { d.CarrierType = "2"; d.CarrierNum = info.carrier; }
  else if (info.type === "donate") { d.Donation = "1"; d.LoveCode = info.love; }
  else if (info.type === "company") { d.CustomerIdentifier = info.taxId; d.CustomerName = info.title; d.Print = "1"; d.CustomerAddr = String(o.address).slice(0, 100); }
  if (d.Print === "0" && d.CarrierType === "" && d.Donation === "0") d.CarrierType = "1";
  return d;
}
function invIssue_(orderNo, cfg) {
  cfg = cfg || invCfg_();
  const o = rowsBy_("orders", "orderNo", [String(orderNo)])[0]; if (!o) throw new Error("查無訂單");
  if (String(o.invState) === "issued") throw new Error("此訂單已開立發票 " + o.invNo);
  if (String(o.status) === "已取消") throw new Error("已取消的訂單不能開立發票");
  const r = invCall_("/B2CInvoice/Issue", invPayload_(o, cfg.mid), cfg);
  if (Number(r.RtnCode) !== 1) { setOrderField_(String(o.orderNo), { invState: "error" }); sysLog_("系統", "system", "發票開立失敗", o.orderNo + "・" + r.RtnMsg, String(o.orderNo)); throw new Error("發票開立失敗：" + r.RtnMsg); }
  setOrderField_(String(o.orderNo), { invNo: r.InvoiceNo, invDate: String(r.InvoiceDate).replace(/\//g, "-"), invRand: String(r.RandomNumber || ""), invState: "issued" });
  sysLog_("系統", "system", "開立發票", o.orderNo + "・" + r.InvoiceNo + (cfg.stage ? "（測試）" : ""), String(o.orderNo));
  return { invNo: r.InvoiceNo, invDate: r.InvoiceDate, stage: cfg.stage };
}
function invVoid_(orderNo, reason, cfg) {
  cfg = cfg || invCfg_();
  const o = rowsBy_("orders", "orderNo", [String(orderNo)])[0]; if (!o) throw new Error("查無訂單");
  if (String(o.invState) !== "issued") throw new Error("此訂單沒有已開立的發票");
  reason = String(reason || "").trim().slice(0, 20); if (!reason) throw new Error("請填寫作廢原因");
  const r = invCall_("/B2CInvoice/Invalid", { MerchantID: cfg.mid, InvoiceNo: String(o.invNo), InvoiceDate: String(o.invDate).slice(0, 10), Reason: reason }, cfg);
  if (Number(r.RtnCode) !== 1) throw new Error("發票作廢失敗：" + r.RtnMsg);
  setOrderField_(String(o.orderNo), { invState: "void" });
  sysLog_("系統", "system", "作廢發票", o.orderNo + "・" + o.invNo + "・" + reason, String(o.orderNo));
  return { ok: true };
}
// 排程：已完成、有發票資料、還沒開的單自動開立（每次最多 10 張；失敗的標 error 不重試，後台手動處理）
function invAuto_() {
  const cfg = invCfg_(); if (!cfg.on || !cfg.ready) return "off";
  let n = 0;
  rows_("orders").filter(o => String(o.status) === "已完成" && o.invInfo && !o.invState).slice(0, 10).forEach(o => { try { invIssue_(String(o.orderNo), cfg); n++; } catch (e) {} });
  return n;
}
