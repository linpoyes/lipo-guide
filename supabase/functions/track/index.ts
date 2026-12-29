// 赤貧軍團 訪客流量紀錄 —— 2026-12-29
//
// 為什麼搬來這裡：影片爆紅那晚，track（每個訪客每幾秒一批）佔了 Apps Script 每日 UrlFetch 額度（一般帳號 2 萬次）的一半，
// 差點讓下單也停擺。搬到 Edge Function 後完全不吃 Apps Script 額度。
//
// 呼叫：POST（track.js 用 sendBeacon，text/plain），body 同 Apps Script 舊版 track_：
//   { vid, sid, src, ref, dev, os, sent, ev: [{ t, page, at, pid?, q?, n? }] }
// 驗證規則照搬 track_：vid/sid 8～40 位英數、事件類型白名單、一批最多 20 筆、時間不超過 24 小時前、欄位截斷。
// 濫用：同一 isolate 內同訪客 10 分鐘 120 批、全站 10 分鐘 3000 批（盡力而為；資料只是統計用）。
// 舊資料：約每 500 次請求刪一次 400 天前的（同 Apps Script TRAFFIC_PRUNE_DAYS_）。

const TYPES = ["view", "product", "cart", "checkout", "order", "search", "video", "login", "cmp"];
const ORIGINS = ["https://pianyi.tw", "https://www.pianyi.tw", "https://linpoyes.github.io"];
const URL_ = Deno.env.get("SUPABASE_URL")!, KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const hits = new Map<string, number[]>(); let all: number[] = [];

const cors = (o: string | null) => ({
  "Access-Control-Allow-Origin": o && ORIGINS.includes(o) ? o : ORIGINS[0],
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Vary": "Origin",
});
const pad = (n: number) => String(n).padStart(2, "0");
const ts = (ms: number) => { const d = new Date(ms + 8 * 3600000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; };
const clip = (v: unknown, k: number) => String(v == null ? "" : v).replace(/[\r\n\t]/g, " ").slice(0, k);
const id = (v: unknown) => /^[a-z0-9]{8,40}$/.test(String(v || "")) ? String(v) : "";
const rate = (arr: number[], now: number, max: number) => { const a = arr.filter((t) => now - t < 600000); if (a.length >= max) return [a, false] as const; a.push(now); return [a, true] as const; };

Deno.serve(async (req) => {
  const o = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(o) });
  const ok = () => new Response('{"ok":true}', { headers: { ...cors(o), "content-type": "application/json" } });
  if (req.method !== "POST" || (o && !ORIGINS.includes(o))) return ok();
  let b: any; try { b = JSON.parse((await req.text()).slice(0, 20000)); } catch { return ok(); }
  const vid = id(b.vid), sid = id(b.sid); if (!vid || !sid || !Array.isArray(b.ev)) return ok();
  const now = Date.now();
  { const [a, pass] = rate(hits.get(vid) || [], now, 120); hits.set(vid, a); if (!pass) return ok(); if (hits.size > 5000) hits.clear(); }
  { const [a, pass] = rate(all, now, 3000); all = a; if (!pass) return ok(); }
  const sent = Number(b.sent) || now;
  const rows = b.ev.slice(0, 20).filter((e: any) => e && TYPES.includes(e.t)).map((e: any) => {
    const at = Math.min(now, Math.max(now - 86400000, now - (sent - (Number(e.at) || sent))));
    return { ts: ts(at), vid, sid, type: e.t, page: clip(e.page, 30), pid: clip(e.pid, 30), q: clip(e.q, 40), n: Math.round(Number(e.n) || 0),
      src: clip(b.src, 20), ref: clip(b.ref, 60), dev: clip(b.dev, 6), os: clip(b.os, 10) };
  });
  if (!rows.length) return ok();
  const h = { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" };
  try { await fetch(`${URL_}/rest/v1/traffic`, { method: "POST", headers: h, body: JSON.stringify(rows) }); } catch { /* 統計資料，失敗就算了 */ }
  if (Math.random() < 0.002) try { await fetch(`${URL_}/rest/v1/traffic?ts=lt.${encodeURIComponent(ts(now - 400 * 86400000))}`, { method: "DELETE", headers: h }); } catch { /* */ }
  return ok();
});
