// 商品分享頁 p/<id>.html 與 sitemap.xml 產生器（2026-12-03）
// 用法：node tools/seo.js              重產全部分享頁（公開型錄快照）＋ sitemap.xml
//       node tools/seo.js --sitemap-only  只依 repo 裡的 p/*.html 更新 sitemap.xml（GitHub Actions 在後端 commit 分享頁後跑）
// 分享頁的 HTML 由 gas/Code.gs 的 sharePageHtml_ 產生（/*SHARE_BEGIN*/～/*SHARE_END*/），這裡取出同一段程式執行，
// 所以後台存商品（Apps Script commit）與這裡重產的輸出逐字相同，不會互相覆寫。
// 型錄快照 dirty（後端剛改過、快照還沒重建）時不重產分享頁，避免把剛存好的頁面蓋回舊資料；sitemap 照樣更新。
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, ".."), SITE = "https://pianyi.tw/";
const SB = "https://flbeejzexavjescmonlr.supabase.co/rest/v1/catalog_snapshot?select=body,built_at,dirty&id=eq.list";
const SB_KEY = "sb_publishable_pbrbuuIN3voI3yRkV-Ixhg_vuzsM5nR"; // 公開金鑰（賣場頁面同一把，RLS 下只讀得到型錄快照）
const sitemapOnly = process.argv.includes("--sitemap-only");

function builder() {
  const src = fs.readFileSync(path.join(ROOT, "gas/Code.gs"), "utf8");
  const m = src.match(/\/\*SHARE_BEGIN\*\/([\s\S]*?)\/\*SHARE_END\*\//);
  if (!m) throw new Error("Code.gs 找不到 SHARE_BEGIN／SHARE_END");
  return new Function(m[1] + "\nreturn sharePageHtml_;")();
}
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); // 台北日期
function gitDate(rel) {
  try { return execFileSync("git", ["log", "-1", "--format=%cs", "--", rel], { cwd: ROOT, encoding: "utf8" }).trim(); } catch (e) { return ""; }
}

(async () => {
  const pdir = path.join(ROOT, "p"), changed = new Set();
  if (!sitemapOnly) {
    const res = await fetch(SB, { headers: { apikey: SB_KEY } });
    if (!res.ok) throw new Error("型錄快照讀取失敗 " + res.status);
    const row = (await res.json())[0]; if (!row) throw new Error("沒有型錄快照");
    const body = typeof row.body === "string" ? JSON.parse(row.body) : row.body;
    if (row.dirty) console.log("型錄快照 dirty（後端剛改過），本次不重產分享頁");
    else {
      const make = builder(), now = Date.now(), active = new Set();
      for (const p of body.products) {
        if (!/^p[0-9a-z]{1,20}$/.test(String(p.id))) { console.log("略過格式不符的商品編號：" + JSON.stringify(p.id)); continue; } // 編號進檔名（安全審查 2026-12-03：防路徑穿越）
        active.add(p.id);
        const f = path.join(pdir, p.id + ".html"), html = make(p, body.settings, now);
        if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== html) { fs.writeFileSync(f, html); changed.add(p.id); }
      }
      // 已下架／刪除的商品：舊連結保留，但改成「已下架」頁並 noindex（後端存成下架時也是這個做法）
      for (const fn of fs.readdirSync(pdir).filter(x => /^p[0-9a-z]+\.html$/.test(x))) {
        const id = fn.slice(0, -5), f = path.join(pdir, fn);
        if (active.has(id) || /name="robots" content="noindex"/.test(fs.readFileSync(f, "utf8"))) continue;
        fs.writeFileSync(f, make({ id: id, active: false }, body.settings, now)); changed.add(id);
      }
      console.log("分享頁：" + body.products.length + " 個上架商品，更新 " + changed.size + " 頁");
    }
  }
  // sitemap：首頁、賣場、政策頁＋所有可收錄的分享頁（沒有 noindex 的）；lastmod＝檔案最後一次 commit 日期（這次有改的＝今天）
  const urls = [["", "index.html"], ["shop.html", "shop.html"], ["policy.html", "policy.html"]].filter(([, f]) => fs.existsSync(path.join(ROOT, f)))
    .map(([u, f]) => [SITE + u, gitDate(f) || today()]);
  fs.readdirSync(pdir).filter(x => /^p[0-9a-z]+\.html$/.test(x)).sort().forEach(fn => {
    if (/name="robots" content="noindex"/.test(fs.readFileSync(path.join(pdir, fn), "utf8"))) return;
    const id = fn.slice(0, -5);
    urls.push([SITE + "p/" + fn, changed.has(id) ? today() : gitDate("p/" + fn) || today()]);
  });
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(([u, d]) => "  <url><loc>" + u + "</loc><lastmod>" + d + "</lastmod></url>").join("\n") + "\n</urlset>\n";
  const sf = path.join(ROOT, "sitemap.xml");
  if (!fs.existsSync(sf) || fs.readFileSync(sf, "utf8") !== xml) { fs.writeFileSync(sf, xml); console.log("sitemap.xml 更新：" + urls.length + " 個網址"); }
  else console.log("sitemap.xml 無變更（" + urls.length + " 個網址）");
})().catch(e => { console.error(e.message || e); process.exit(1); });
