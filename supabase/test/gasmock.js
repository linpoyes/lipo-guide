// 在 Node 裡模擬 Apps Script 執行環境，直接跑 gas/Code.gs＋gas/Db.gs（不必部署、不耗 Apps Script 版本數）。
// - 試算表：記憶體假試算表（純文字格式語意：setValue("'=x") 讀回 "=x"）
// - UrlFetchApp：只有 Supabase 網址真的打（用 curl；Cloudflare 會擋 Python urllib），其他外部呼叫一律攔下記錄
// - Date／Math.random：可固定（兩種後端跑同一個情境時，訂單編號、時間戳要一致才能逐欄比對）
// 用法見 parity.js。金鑰由環境變數 SUPABASE_URL／SUPABASE_SERVICE_KEY 帶入（env.sh 從 Supabase 管理 API 現取，不落地）。
"use strict";
const fs = require("fs"), vm = require("vm"), crypto = require("crypto"), path = require("path"), { execFileSync } = require("child_process");

function makeSpreadsheet(id) {
  const sheets = {};
  const mkSheet = name => {
    const data = []; // data[r][c]（0 起算；第 0 列＝表頭）
    const sh = {
      _data: data, getName: () => name,
      getLastRow: () => { let n = data.length; while (n > 0 && !(data[n - 1] || []).some(v => v !== "" && v !== undefined)) n--; return n; },
      getLastColumn: () => data.reduce((m, r) => { let n = (r || []).length; while (n > 0 && (r[n - 1] === "" || r[n - 1] === undefined)) n--; return Math.max(m, n); }, 0),
      getRange: (r, c, nr, nc) => {
        if (typeof r === "string") return { setNumberFormat() { return this; } };
        nr = nr || 1; nc = nc || 1;
        const rg = {
          getValues: () => { const out = []; for (let i = 0; i < nr; i++) { const row = data[r - 1 + i] || []; const o = []; for (let j = 0; j < nc; j++) o.push(row[c - 1 + j] === undefined ? "" : row[c - 1 + j]); out.push(o); } return out; },
          setValues: vals => { vals.forEach((row, i) => { const R = data[r - 1 + i] || (data[r - 1 + i] = []); for (let k = 0; k < r - 1 + i; k++) if (!data[k]) data[k] = []; row.forEach((v, j) => R[c - 1 + j] = norm(v)); }); return rg; },
          setValue: v => rg.setValues([[v]]),
          setNumberFormat: () => rg, setFontWeight: () => rg,
          clearContent: () => { for (let i = 0; i < nr; i++) { const R = data[r - 1 + i]; if (R) for (let j = 0; j < nc; j++) R[c - 1 + j] = ""; } return rg; },
        };
        return rg;
      },
      deleteRow: r => { data.splice(r - 1, 1); }, deleteRows: (r, n) => { data.splice(r - 1, n); },
      setFrozenRows: () => sh, setName: n => { delete sheets[name]; name = n; sheets[n] = sh; return sh; },
    };
    return sh;
  };
  // 試算表純文字格式：' 開頭的字串存成去掉 ' 的文字
  const norm = v => typeof v === "string" && v[0] === "'" ? v.slice(1) : v;
  return {
    id, _sheets: sheets,
    getId: () => id,
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = mkSheet(n)),
    getSheets: () => Object.values(sheets),
  };
}

function curlFetch(url, opt, log) {
  opt = opt || {};
  const method = String(opt.method || "get").toUpperCase();
  const args = ["-s", "-X", method, "-w", "\n%{http_code}", "--max-time", "60"];
  const h = Object.assign({}, opt.headers || {});
  if (opt.contentType) h["Content-Type"] = opt.contentType;
  Object.keys(h).forEach(k => { if (h[k] !== "") args.push("-H", k + ": " + h[k]); });
  let input;
  if (opt.payload !== undefined) {
    input = typeof opt.payload === "string" ? opt.payload : Object.keys(opt.payload).map(k => encodeURIComponent(k) + "=" + encodeURIComponent(opt.payload[k])).join("&");
    args.push("--data-binary", "@-");
  }
  args.push(url);
  const t0 = Date.now();
  const out = execFileSync("curl", args, { input: input || "", maxBuffer: 256 * 1024 * 1024 }).toString("utf8");
  const i = out.lastIndexOf("\n"), code = Number(out.slice(i + 1)), body = out.slice(0, i);
  if (log) log.push({ method, url: url.replace(/\?.*/, ""), code, ms: Date.now() - t0, bytes: body.length });
  return { getResponseCode: () => code, getContentText: () => body, getHeaders: () => ({}), getBlob: () => ({ getBytes: () => Buffer.from(body) }) };
}

function createGas({ env = "staging", props = {}, spreadsheet, clock, seed = 1, files } = {}) {
  const P = Object.assign({}, props), C = {}, blocked = [], sbLog = [];
  const sp = spreadsheet || makeSpreadsheet("SHEET");
  const ssById = { [sp.getId()]: sp };
  let rnd = seed;
  const rand = () => { rnd = (rnd * 1103515245 + 12345) % 2147483648; return rnd / 2147483648; };
  const nowFn = clock || (() => Date.now());
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(nowFn()); } static now() { return nowFn(); } }
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const ctx = {
    console, JSON, Math: Object.assign(Object.create(Math), { random: clock ? rand : Math.random }), Date: clock ? FakeDate : Date,
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => Object.prototype.hasOwnProperty.call(P, k) ? P[k] : null,
      setProperty(k, v) { P[k] = String(v); return this; }, deleteProperty(k) { delete P[k]; return this; },
      getProperties: () => Object.assign({}, P),
    }) },
    CacheService: { getScriptCache: () => ({ get: k => Object.prototype.hasOwnProperty.call(C, k) ? C[k] : null, put: (k, v) => { C[k] = String(v); }, remove: k => { delete C[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {}, hasLock: () => true }) },
    Utilities: {
      formatDate: (d, tz, f) => { const x = new Date(d.getTime() + 8 * 3600000), Y = x.getUTCFullYear();
        return f.replace(/yyyy|yy|MM|dd|HH|H|mm|ss|E/g, t => ({ yyyy: Y, yy: pad(Y % 100), MM: pad(x.getUTCMonth() + 1), dd: pad(x.getUTCDate()), HH: pad(x.getUTCHours()), H: x.getUTCHours(), mm: pad(x.getUTCMinutes()), ss: pad(x.getUTCSeconds()), E: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][x.getUTCDay()] })[t]); },
      DigestAlgorithm: { SHA_256: "sha256", MD5: "md5", SHA_1: "sha1" }, Charset: { UTF_8: "utf8" },
      computeDigest: (alg, s) => Array.from(crypto.createHash(alg).update(Buffer.isBuffer(s) ? s : String(s), "utf8").digest()).map(b => b > 127 ? b - 256 : b),
      computeHmacSha256Signature: (s, k) => Array.from(crypto.createHmac("sha256", k).update(s).digest()).map(b => b > 127 ? b - 256 : b),
      base64Encode: s => Buffer.from(Array.isArray(s) ? s.map(b => b & 255) : String(s)).toString("base64"),
      base64Decode: s => Array.from(Buffer.from(String(s), "base64")).map(b => b > 127 ? b - 256 : b),
      base64EncodeWebSafe: s => Buffer.from(String(s)).toString("base64url"),
      getUuid: () => clock ? "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, () => Math.floor(rand() * 16).toString(16)) : crypto.randomUUID(),
      newBlob: (d, mime, name) => ({ getBytes: () => d, getDataAsString: () => Buffer.from((d || []).map(b => b & 255)).toString("utf8"), getContentType: () => mime, getName: () => name }),
      sleep: () => {},
    },
    UrlFetchApp: { fetchAll: reqs => reqs.map(r => ctx.UrlFetchApp.fetch(r.url, r)), fetch: (url, opt) => {
      if (P.SUPABASE_URL && String(url).indexOf(P.SUPABASE_URL) === 0) return curlFetch(url, opt, sbLog);
      blocked.push({ url, method: (opt && opt.method) || "get", payload: opt && opt.payload });
      return { getResponseCode: () => 200, getContentText: () => "{}", getHeaders: () => ({}), getBlob: () => ({ getBytes: () => [] }) };
    } },
    ContentService: { MimeType: { JSON: "json", TEXT: "text" }, createTextOutput: t => ({ _t: t, setMimeType() { return this; }, getContent() { return this._t; } }) },
    HtmlService: { XFrameOptionsMode: { ALLOWALL: 1 }, createHtmlOutput: h => ({ _t: h, setXFrameOptionsMode() { return this; }, getContent() { return this._t; } }) },
    SpreadsheetApp: { openById: id => { if (!ssById[id]) throw new Error("no spreadsheet " + id); return ssById[id]; }, create: () => sp },
    DriveApp: {
      getFileById: id => ({ getId: () => id, setTrashed() {}, getParents: () => ({ hasNext: () => false }), getBlob: () => ({ getBytes: () => [37, 80, 68, 70] }), makeCopy: n => { const c = makeSpreadsheet("COPY_" + id); ssById[c.getId()] = c; return { getId: () => c.getId() }; } }),
      getFolderById: () => ({ createFile: b => ({ getId: () => "file_" + Math.floor(rand() * 1e9), setSharing() {} }) }),
      Access: { ANYONE_WITH_LINK: 1 }, Permission: { VIEW: 1 },
    },
    Logger: { log() {} }, Session: { getScriptTimeZone: () => "Asia/Taipei" },
  };
  vm.createContext(ctx);
  const dir = path.join(__dirname, "..", "..", "gas");
  (files || ["Code.gs", "Db.gs", "Push.gs", "Invoice.gs"].filter(f => require("fs").existsSync(require("path").join(__dirname, "..", "..", "gas", f)))).forEach(f => {
    let src = fs.readFileSync(path.isAbsolute(f) ? f : path.join(process.env.GAS_DIR || dir, f), "utf8");
    src = src.replace('const DEPLOY_ENV = "production";', 'const DEPLOY_ENV = "' + env + '";');
    vm.runInContext(src, ctx, { filename: f });
  });
  return { ctx, props: P, cache: C, blocked, sbLog, spreadsheet: sp, ssById,
    get: params => JSON.parse(ctx.doGet({ parameter: params }).getContent()),
    post: body => { const r = ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(body) } }); const t = r.getContent(); try { return JSON.parse(t); } catch (e) { return t; } },
    postRaw: (parameter, contents) => ctx.doPost({ parameter, postData: { contents } }).getContent(),
    run: code => vm.runInContext(code, ctx),
  };
}
module.exports = { createGas, makeSpreadsheet, curlFetch };
