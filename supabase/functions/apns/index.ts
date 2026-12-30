// 赤貧軍團 App 推播（APNs）送出服務 —— 2026-12-22
//
// 為什麼在這裡：Apps Script 沒有 ES256（ECDSA P-256）簽章，簽不出 APNs 的 JWT。
// 所以 Apps Script 決定「推給誰、推什麼」，這支只負責簽章與送出，本身不讀資料庫。
//
// 呼叫：POST，標頭 x-push-secret＝PUSH_SECRET（Apps Script 指令碼屬性同一把）
//   { tokens: ["…"], title, body, url?, kind? }
// 回應：{ ok, sent, gone: [失效的裝置代碼，呼叫端要刪掉] }
//
// 祕密（supabase secrets）：APNS_KEY_P8、APNS_KEY_ID、APNS_TEAM_ID、PUSH_SECRET
// TestFlight 與正式版都走 production（api.push.apple.com），不是 sandbox。
// 坑（排班表 2026-09 踩過）：JWT 要快取 20～60 分鐘，每則重簽會被 Apple 判定 TooManyProviderTokenUpdates。

const TOPIC = "com.linpoyes.chipin";
const HOST = "https://api.push.apple.com";

const b64u = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b as ArrayBuffer);
  let s = ""; bytes.forEach((x) => s += String.fromCharCode(x));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

let jwt = "", jwtAt = 0;
async function token(): Promise<string> {
  if (jwt && Date.now() - jwtAt < 30 * 60 * 1000) return jwt;
  const pem = (Deno.env.get("APNS_KEY_P8") || "").replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64u(JSON.stringify({ alg: "ES256", kid: Deno.env.get("APNS_KEY_ID") }));
  const body = b64u(JSON.stringify({ iss: Deno.env.get("APNS_TEAM_ID"), iat: Math.floor(Date.now() / 1000) }));
  // WebCrypto 的 ECDSA 簽章本來就是 raw r||s（JWS 要的格式），不必轉 DER
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(head + "." + body));
  jwt = head + "." + body + "." + b64u(sig); jwtAt = Date.now();
  return jwt;
}

const ok = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return ok({ ok: false }, 405);
  const secret = Deno.env.get("PUSH_SECRET") || "";
  if (!secret || req.headers.get("x-push-secret") !== secret) return ok({ ok: false }, 401);
  let p: { tokens?: string[]; title?: string; body?: string; url?: string; kind?: string };
  try { p = await req.json(); } catch { return ok({ ok: false, error: "bad json" }, 400); }
  const tokens = [...new Set((p.tokens || []).filter((t) => /^[0-9a-f]{32,200}$/i.test(String(t))))].slice(0, 200);
  if (!tokens.length) return ok({ ok: true, sent: 0, gone: [] });
  const payload = JSON.stringify({
    aps: { alert: { title: String(p.title || "赤貧軍團").slice(0, 80), body: String(p.body || "").slice(0, 1000) }, sound: "default" },
    url: /^admin\.html(#[\w=:%.-]*)?$/.test(String(p.url || "")) ? p.url : "admin.html", kind: String(p.kind || "").slice(0, 20),
  });
  const auth = await token();
  const gone: string[] = [], errs: string[] = [];
  let sent = 0;
  await Promise.all(tokens.map(async (t) => {
    try {
      const r = await fetch(`${HOST}/3/device/${t}`, { method: "POST", body: payload, headers: {
        authorization: `bearer ${auth}`, "apns-topic": TOPIC, "apns-push-type": "alert", "apns-priority": "10", "content-type": "application/json" } });
      if (r.status === 200) { sent++; await r.body?.cancel(); return; }
      const txt = await r.text();
      if (r.status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(txt)) gone.push(t);
      else errs.push(r.status + " " + txt.slice(0, 80));
      if (/ProviderToken/.test(txt)) jwt = "";
    } catch (e) { errs.push(String(e).slice(0, 80)); }
  }));
  return ok({ ok: true, sent, gone, errs: errs.slice(0, 5) });
});
