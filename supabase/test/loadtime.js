// 量賣場／後台開頁速度（headless Chrome、CDP，port 9444；不用 iframe——防點擊劫持會整頁隱藏）
//   node loadtime.js <網址> [次數] [--throttle] [--warm] [--admin]
// 量：商品卡第一次出現（gridAt）、開場動畫淡出（splashAt）、型錄資料抵達（dataAt：攔 fetch）、console 錯誤、CSP 違規。
// --throttle＝Lighthouse 手機規格（RTT 150ms、下行 1.6Mbps、CPU 4 倍慢）；預設首次造訪（清 localStorage、停用快取），--warm＝第二次造訪
// --admin＝後台：先把 token 放進 localStorage（環境變數 ADMIN_TOKEN），量商品清單出現、搜尋反應
"use strict";
const { spawn } = require("child_process"), fs = require("fs"), os = require("os");
const url = process.argv[2], runs = Number(process.argv[3]) || 3, FAST4G = process.argv.includes("--fast4g"), THROTTLE = process.argv.includes("--throttle") || FAST4G, WARM = process.argv.includes("--warm"), ADMIN = process.argv.includes("--admin");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", PORT = 9444;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  const prof = fs.mkdtempSync(os.tmpdir() + "/cdp-");
  const ch = spawn(CHROME, ["--headless=new", "--disable-gpu", "--remote-debugging-port=" + PORT, "--user-data-dir=" + prof, "--no-first-run", "about:blank"], { stdio: "ignore" });
  let ver; for (let i = 0; i < 50; i++) { try { ver = await (await fetch("http://127.0.0.1:" + PORT + "/json/version")).json(); break; } catch (e) { await sleep(200); } }
  const tgt = await (await fetch("http://127.0.0.1:" + PORT + "/json/new?about:blank", { method: "PUT" })).json();
  const ws = new WebSocket(tgt.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = {}, events = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; } else events.push(d); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable"); await send("Log.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  // --throttle：Lighthouse「慢速 4G」（RTT 150ms、1.6Mbps）；--fast4g：一般 4G（RTT 60ms、9Mbps）；兩者 CPU 都 4 倍慢（模擬中階手機）
  if (THROTTLE) { await send("Network.emulateNetworkConditions", FAST4G ? { offline: false, latency: 60, downloadThroughput: 9000 * 1024 / 8, uploadThroughput: 1500 * 1024 / 8 } : { offline: false, latency: 150, downloadThroughput: 1638.4 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 }); await send("Emulation.setCPUThrottlingRate", { rate: 4 }); }
  const tok = process.env.ADMIN_TOKEN || "";
  // 每頁載入前：不記流量、記錄商品卡出現時間與型錄抵達時間
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    try { localStorage.setItem("cp-notrack", "1"); ${ADMIN ? `localStorage.setItem("cp-admin", JSON.stringify(${JSON.stringify(tok)})); sessionStorage.setItem("cp-tab", "products");` : ""} } catch (e) {}
    window.__t = {};
    const of = window.fetch; window.fetch = function (u) { const p = of.apply(this, arguments); const s = String(u);
      if (/catalog_snapshot|action=catalog/.test(s)) p.then(r => r.clone().text()).then(t => { if (!window.__t.dataAt) { window.__t.dataAt = performance.now(); window.__t.src = /catalog_snapshot/.test(s) ? "supabase" : "gas"; window.__t.bytes = t.length; } }).catch(() => {});
      if (/admin_all/.test(String(arguments[1] && arguments[1].body))) p.then(r => r.clone().text()).then(t => { window.__t.dataAt = window.__t.dataAt || performance.now(); window.__t.bytes = t.length; }).catch(() => {});
      return p; };
    new MutationObserver(() => {
      if (!window.__t.gridAt && document.querySelector("#grid .pcard, #plist .row, .list .row")) window.__t.gridAt = performance.now();
      if (!window.__t.splashAt && document.getElementById("splash") === null && document.readyState !== "loading") window.__t.splashAt = performance.now();
    }).observe(document, { childList: true, subtree: true });` });
  const out = [];
  for (let i = 0; i < runs + (WARM ? 1 : 0); i++) {
    if (!WARM || i === 0) { await send("Network.clearBrowserCache"); await send("Storage.clearDataForOrigin", { origin: new URL(url).origin, storageTypes: "local_storage,session_storage,cache_storage" }); }
    await send("Network.setCacheDisabled", { cacheDisabled: !WARM });
    events.length = 0;
    const t0 = Date.now();
    await send("Page.navigate", { url: url + (url.includes("?") ? "&" : "?") + "r=" + Date.now() });
    let t;
    for (let k = 0; k < 300; k++) { await sleep(100); t = await ev("JSON.stringify(window.__t||{})").catch(() => "{}"); t = JSON.parse(t || "{}"); if (t.gridAt && (t.splashAt || ADMIN) && Date.now() - t0 > 500) break; }
    await sleep(300);
    const errs = events.filter(e => e.method === "Runtime.exceptionThrown").map(e => e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description || e.params.exceptionDetails.text)
      .concat(events.filter(e => e.method === "Log.entryAdded" && e.params.entry.level === "error").map(e => e.params.entry.text))
      .concat(events.filter(e => e.method === "Runtime.consoleAPICalled" && e.params.type === "error").map(e => e.params.args.map(a => a.value || a.description).join(" ")));
    const n = ADMIN ? await ev("document.querySelectorAll('#plist .row, .list .row').length") : await ev("document.querySelectorAll('#grid .pcard').length");
    const total = ADMIN ? await ev("(document.querySelector('#main h2')||{}).textContent||''") : await ev("typeof catalog !== 'undefined' && catalog ? catalog.products.length : 0");
    const rt = await ev(`JSON.stringify(performance.getEntriesByType("resource").filter(r => /catalog_snapshot|action=catalog/.test(r.name)).map(r => [r.name.includes("snapshot") ? "snap" : "gas", Math.round(r.startTime), Math.round(r.responseEnd), r.transferSize, r.encodedBodySize]))`).catch(() => "[]");
    if (process.env.DEBUG) { const fin = {}; events.filter(e => e.method === "Network.loadingFinished").forEach(e => fin[e.params.requestId] = e.params);
      const rs = events.filter(e => e.method === "Network.responseReceived").map(e => { const f = fin[e.params.requestId] || {}; return [Math.round(((f.timestamp || 0) - (events.find(x => x.method === "Network.requestWillBeSent") || {params:{timestamp:0}}).params.timestamp) * 1000), Math.round((f.encodedDataLength || 0) / 1024) + "KB", (e.params.response.headers["content-encoding"] || e.params.response.headers["Content-Encoding"] || ""), e.params.response.url.replace(/\?.*/, "").slice(-60)]; });
      console.log(rs.sort((a, b) => a[0] - b[0]).map(r => r.join(" ")).join("\n")); }
    let search = null;
    if (ADMIN) search = await ev(`(async () => { const q = document.getElementById("pq"); const t0 = performance.now();
      if (!q) { // 舊版沒有搜尋：量重畫整個清單
        drawProducts(); return { mode: "full redraw", ms: Math.round(performance.now() - t0), rows: document.querySelectorAll(".list .row").length }; }
      q.value = "#50"; q.dispatchEvent(new Event("input"));
      for (let k = 0; k < 100; k++) { await new Promise(r => setTimeout(r, 20)); const n = document.querySelectorAll("#plist .row").length; if (n < 60) return { mode: "search", ms: Math.round(performance.now() - t0), rows: n, count: document.getElementById("pcount").textContent }; }
      return { mode: "search", ms: -1 }; })()`).catch(e => String(e));
    if (!(WARM && i === 0)) out.push({ search, req: JSON.parse(rt || "[]"), gridAt: Math.round(t.gridAt || -1), splashAt: Math.round(t.splashAt || -1), dataAt: Math.round(t.dataAt || -1), src: t.src, bytes: t.bytes, cards: n, total, errors: errs.filter(e => !/favicon/.test(e)).slice(0, 5) });
  }
  console.log(JSON.stringify({ url, profile: FAST4G ? "4G 9Mbps/60ms CPUx4" : THROTTLE ? "慢速4G 1.6Mbps/150ms CPUx4" : "無節流", throttle: THROTTLE, warm: WARM, runs: out }, null, 0));
  if (ADMIN && process.argv.includes("--search")) { // 後台搜尋反應：輸入關鍵字到清單更新
    await send("Runtime.evaluate", { expression: `(async()=>{ document.querySelector('[data-tab="products"],[data-g="products"]')?.click(); })()`, awaitPromise: true });
  }
  ws.close(); ch.kill(); try { fs.rmSync(prof, { recursive: true, force: true }); } catch (e) {}
}
main().catch(e => { console.error(e); process.exit(1); });
