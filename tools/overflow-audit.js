(() => { const out = [];
  document.querySelectorAll("input,select,textarea,button,.btn,.f,.f2>*,.card,.panel *").forEach(e => {
    const r = e.getBoundingClientRect(); if (!r.width) return;
    const p = e.parentElement; if (!p) return; const pr = p.getBoundingClientRect();
    const st = getComputedStyle(p); if (/auto|scroll/.test(st.overflowX)) return;
    if (r.right > pr.right + 2 && pr.width > 40) out.push((e.tagName + "." + (e.className || "") + "#" + (e.id || "")).slice(0, 40) + " +" + Math.round(r.right - pr.right));
  });
  return [...new Set(out)].slice(0, 20); })()
