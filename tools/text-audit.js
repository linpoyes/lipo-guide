// 版面文字檢查（12-02）：在頁面 evaluate，回傳「吃字」「該一行卻折行」「超出外框」「頁面左右溢出」
(() => {
  const out = [], vw = document.documentElement.clientWidth;
  const vis = e => { const r = e.getBoundingClientRect(), st = getComputedStyle(e); return r.width > 2 && r.height > 2 && st.visibility !== "hidden" && st.display !== "none" && !e.closest("[hidden],details:not([open])>*:not(summary)"); };
  const own = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").trim();
  const name = e => (e.textContent || e.value || "").trim().replace(/\s+/g, " ").slice(0, 18);
  if (document.documentElement.scrollWidth > vw + 1) out.push("PAGE 左右溢出 " + document.documentElement.scrollWidth + ">" + vw);
  document.querySelectorAll("body *").forEach(e => {
    if (!vis(e) || ["SCRIPT", "STYLE", "SVG", "PATH", "RECT", "IMG", "VIDEO", "IFRAME", "SELECT", "OPTION", "TEXTAREA"].includes(e.tagName.toUpperCase())) return;
    const st = getComputedStyle(e), r = e.getBoundingClientRect();
    if (r.right > vw + 1 && st.position !== "fixed" && !e.closest(".tscroll,.scroller,[class*=scroll],.lr,.rail,.reels,.promos,.mcgrid,.hscroll") && getComputedStyle(e.parentElement).overflowX === "visible") out.push("EDGE 超出畫面 " + e.tagName + "." + e.className.toString().slice(0, 20) + " " + name(e));
    const txt = own(e); if (!txt || e.closest(".sr")) return;
    const clamp = st.webkitLineClamp && st.webkitLineClamp !== "none";
    // 吃字：內容比框寬，且被 hidden 切掉（ellipsis 是刻意的就略過）
    if (e.scrollWidth > e.clientWidth + 2 && /hidden|clip/.test(st.overflowX + st.overflow) && st.textOverflow !== "ellipsis" && !clamp && !e.closest(".tscroll")) out.push("CUT 吃字 " + e.tagName + "." + e.className.toString().slice(0, 20) + " 「" + name(e) + "」");
    if (e.scrollHeight > e.clientHeight + 2 && /hidden|clip/.test(st.overflowY + st.overflow) && !clamp && !/-webkit-box/.test(st.display) && st.textOverflow !== "ellipsis" && e.clientHeight > 0 && !/auto|scroll/.test(st.overflowY)) out.push("CUTV 上下被切 " + e.tagName + "." + e.className.toString().slice(0, 20) + " 「" + name(e) + "」");
    // 該一行卻折行：按鈕、膠囊、標籤、表頭、價格、短標題（≤12 字）
    const lh = parseFloat(st.lineHeight) || parseFloat(st.fontSize) * 1.4;
    const short = txt.length <= 12 && e.textContent.trim().length <= 14;
    const isUi = /^(BUTTON|A|TH|LABEL|B|STRONG|EM|SMALL|SPAN|H\d|DT|LEGEND|SUMMARY|I)$/.test(e.tagName) || /btn|pill|tag|chip|price|num|tab/.test(e.className);
    const textH = (() => { const rg = document.createRange(); rg.selectNodeContents(e); const rs = [...rg.getClientRects()]; const tops = new Set(rs.map(x => Math.round(x.top / 4))); return tops.size; })();
    if (short && isUi && e.children.length === 0 && textH > 1 && st.whiteSpace !== "pre-line") out.push("WRAP 折成兩行 " + e.tagName + "." + e.className.toString().slice(0, 20) + " 「" + name(e) + "」");
  });
  return [...new Set(out)].slice(0, 60);
})()
