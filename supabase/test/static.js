// 本機靜態站（模擬 GitHub Pages：文字檔 gzip、Cache-Control max-age=600），量速度用。node static.js <資料夾> <port>
const http = require("http"), fs = require("fs"), path = require("path"), zlib = require("zlib");
const root = path.resolve(process.argv[2]), port = Number(process.argv[3]) || 8765;
const T = { ".html": "text/html; charset=utf-8", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webmanifest": "application/manifest+json" };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p.endsWith("/")) p += "index.html";
  const f = path.join(root, p); if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404); return res.end("404"); }
    const ext = path.extname(f), type = T[ext] || "application/octet-stream", h = { "Content-Type": type, "Cache-Control": "max-age=600", "Accept-Ranges": "bytes" };
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range && ext === ".mp4") { const s = Number(range[1] || 0), en = range[2] ? Number(range[2]) : st.size - 1; res.writeHead(206, Object.assign(h, { "Content-Range": `bytes ${s}-${en}/${st.size}`, "Content-Length": en - s + 1 })); return fs.createReadStream(f, { start: s, end: en }).pipe(res); }
    if (/text|javascript|json|svg|manifest/.test(type) && /gzip/.test(req.headers["accept-encoding"] || "")) { res.writeHead(200, Object.assign(h, { "Content-Encoding": "gzip" })); return fs.createReadStream(f).pipe(zlib.createGzip()).pipe(res); }
    res.writeHead(200, Object.assign(h, { "Content-Length": st.size })); fs.createReadStream(f).pipe(res);
  });
}).listen(port, "127.0.0.1");
