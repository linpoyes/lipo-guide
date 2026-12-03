// 版面／CSP／錯誤檢查：headless Chrome（CDP 9444）開頁面，在 320／390／1280 寬跑 tools/text-audit.js、align-audit.js、overflow-audit.js
//   node audit.js <站台根網址> [--admin]   （後台需環境變數 ADMIN_TOKEN）
// 賣場：列表、商品頁、購物車、結帳表單；後台：商品清單（含搜尋列）、商品編輯（搭配推薦搜尋）
"use strict";
const { spawn } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");
const base = process.argv[2].replace(/\/$/, ""), ADMIN = process.argv.includes("--admin");
const TOOLS = process.env.TOOLS || path.join(__dirname, "..", "..", "tools");
const A = ["text-audit.js", "align-audit.js", "overflow-audit.js"].map(f => [f, fs.readFileSync(path.join(TOOLS, f), "utf8")]);
const sleep = ms => new Promise(r => setTimeout(r, ms)), PORT = 9444;
(async () => {
  const prof = fs.mkdtempSync(os.tmpdir() + "/cdp-");
  const ch = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--remote-debugging-port=" + PORT, "--user-data-dir=" + prof, "about:blank"], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) { try { await fetch("http://127.0.0.1:" + PORT + "/json/version"); break; } catch (e) { await sleep(200); } }
  const tgt = await (await fetch("http://127.0.0.1:" + PORT + "/json/new?about:blank", { method: "PUT" })).json();
  const ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = {}, logs = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; }
    else if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception || {}).description);
    else if (d.method === "Runtime.consoleAPICalled" && /error|warn/.test(d.params.type)) logs.push("CONSOLE " + d.params.args.map(a => a.value || a.description).join(" "));
    else if (d.method === "Log.entryAdded" && /error|warning/.test(d.params.entry.level)) logs.push("LOG " + d.params.entry.text); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async e => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); return r.result.result ? r.result.result.value : r.result; };
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `try{localStorage.setItem("cp-notrack","1");localStorage.setItem("cp-join-at",JSON.stringify(Date.now()));localStorage.setItem("cp-notice-hide",JSON.stringify({date:new Date().toLocaleDateString("sv-SE"),sig:"x"}));${ADMIN ? `localStorage.setItem("cp-admin",JSON.stringify(${JSON.stringify(process.env.ADMIN_TOKEN || "")}));sessionStorage.setItem("cp-tab","products");` : ""}}catch(e){}` });
  const report = {};
  const audit = async label => { for (const [n, src] of A) { const r = await ev(src); const list = Array.isArray(r) ? r : []; if (list.length) report[label + " " + n] = list; } };
  for (const w of [320, 390, 1280]) {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: 900, deviceScaleFactor: 2, mobile: w < 900 });
    await send("Page.navigate", { url: base + (ADMIN ? "/admin.html" : "/shop.html") + "?r=" + Date.now() });
    for (let k = 0; k < 120; k++) { await sleep(250); if (await ev(ADMIN ? `!!document.querySelector("#plist .row")` : `!!document.querySelector("#grid .pcard") && !document.getElementById("splash")`)) break; }
    await sleep(800);
    if (!ADMIN) {
      await audit(w + " 列表");
      await ev(`document.querySelector("#grid .pcard").click()`); await sleep(1200); await audit(w + " 商品頁");
      await ev(`(document.querySelector("#pSheet [data-add], #pSheet .btn") || {click(){}}).click()`); await sleep(600);
      await ev(`typeof openCart === "function" && openCart()`); await sleep(1200); await audit(w + " 購物車");
      await ev(`(document.querySelector('[data-step="form"]') || {click(){}}).click()`); await sleep(1200); await audit(w + " 結帳");
    } else {
      await audit(w + " 商品清單");
      await ev(`(()=>{const q=document.getElementById("pq"); if(q){q.value="壓測 #1"; q.dispatchEvent(new Event("input"));}})()`); await sleep(600); await audit(w + " 商品搜尋");
      await ev(`document.querySelector("#plist .row").click()`); await sleep(1000);
      await ev(`(()=>{const q=document.getElementById("prq"); if(q){q.value="SCANIA"; q.dispatchEvent(new Event("input",{bubbles:true}));}})()`); await sleep(600); await audit(w + " 商品編輯");
      report[w + " 搭配推薦膠囊數"] = [await ev(`document.querySelectorAll("#prel [data-rel]").length`)];
    }
  }
  const csp = logs.filter(l => /Content Security Policy|Refused/.test(l));
  console.log(JSON.stringify({ base, admin: ADMIN, issues: report, csp, errors: logs.filter(l => !/Content Security Policy|Refused|favicon|DevTools/.test(l)).slice(0, 20) }, null, 1));
  ws.close(); ch.kill(); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {}
})().catch(e => { console.error(e); process.exit(1); });
