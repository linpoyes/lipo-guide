(() => {
  const vis = e => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== "hidden"; };
  const bad = [];
  document.querySelectorAll("button, a.btn, .btn").forEach(b => {
    if (!vis(b) || !b.textContent.trim() || b.closest("[hidden],select")) return;
    const r = b.getBoundingClientRect(), rg = document.createRange(); rg.selectNodeContents(b); const t = rg.getBoundingClientRect();
    if (!t.width) return;
    const st = getComputedStyle(b), ta = st.textAlign, jc = st.justifyContent;
    const leftAligned = /left|start/.test(ta) && !/center/.test(jc);
    const dy = Math.abs((t.top + t.bottom) / 2 - (r.top + r.bottom) / 2), dx = Math.abs((t.left + t.right) / 2 - (r.left + r.right) / 2);
    if (dy > 4 && t.height < r.height - 4) bad.push("V " + b.textContent.trim().slice(0, 14) + " dy=" + dy.toFixed(1));
    if (!leftAligned && dx > 6 && t.width < r.width - 12 && !b.querySelector("small,b,span,img,svg,i")) bad.push("H " + b.textContent.trim().slice(0, 14) + " dx=" + dx.toFixed(1));
  });
  document.querySelectorAll(".btns").forEach(g => { const kids = [...g.children].filter(vis); const tops = kids.map(k => Math.round(k.getBoundingClientRect().top)), hs = kids.map(k => Math.round(k.getBoundingClientRect().height));
    const rows = {}; kids.forEach((k, i) => (rows[tops[i]] = rows[tops[i]] || []).push(hs[i]));
    Object.values(rows).forEach(h => { if (h.length > 1 && Math.max(...h) - Math.min(...h) > 2) bad.push("ROW " + g.textContent.trim().replace(/\s+/g, " ").slice(0, 24) + " h=" + h.join("/")); }); });
  return [...new Set(bad)];
})()
