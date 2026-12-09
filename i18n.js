// 多國語言（2026-12-09）：繁體中文以外的語言，載入 i18n/<語言>.js 的對照表，把畫面上的中文換成該語言。
// 只改「顯示的文字」與 placeholder／aria-label／title／alt，不動任何程式邏輯（結帳、下單照舊）。
// 對照規則：①整段完全相同 ②數字換成 {1}{2}… 後相同 ③長度 ≥3 的片段逐一替換。商品名稱與說明用型錄裡的 i18n（cpI18nCat）。
(function () {
  var LANGS = [["zh-Hant", "繁體中文"], ["en", "English"], ["zh-CN", "简体中文"], ["vi", "Tiếng Việt"], ["th", "ภาษาไทย"]];
  var saved = ""; try { saved = localStorage.getItem("cp-lang") || ""; } catch (e) {}
  var pick = function () {
    var ls = (navigator.languages || [navigator.language || ""]).map(function (x) { return String(x).toLowerCase(); });
    for (var i = 0; i < ls.length; i++) {
      var l = ls[i];
      if (/^zh-(tw|hk|mo|hant)/.test(l)) return "zh-Hant";
      if (/^zh/.test(l)) return "zh-CN";
      if (/^vi/.test(l)) return "vi";
      if (/^th/.test(l)) return "th";
      if (/^en/.test(l)) return "en";
    }
    return "zh-Hant";
  };
  var LANG = LANGS.some(function (x) { return x[0] === saved; }) ? saved : pick();
  window.CP_LANG = LANG;
  window.CP_LANGS = LANGS;
  document.documentElement.lang = LANG === "zh-Hant" ? "zh-Hant" : LANG === "zh-CN" ? "zh-Hans" : LANG;
  // 型錄在地化：商品名稱、說明換成該語言（原文留在 _zh，搜尋仍可用中文）
  window.cpI18nCat = function (c) {
    if (!c || LANG === "zh-Hant" || !c.products) return c;
    var o = Object.assign({}, c);
    o.products = c.products.map(function (p) {
      var x = p.i18n && p.i18n[LANG]; if (!x) return p;
      return Object.assign({}, p, { name: x.n || p.name, desc: x.d || p.desc, _zh: p.name });
    });
    return o;
  };
  window.cpSetLang = function (l) { try { localStorage.setItem("cp-lang", l); } catch (e) {} location.reload(); };
  if (LANG === "zh-Hant") { document.addEventListener("DOMContentLoaded", langButton); return; }
  // 對照表同步載入（同網域，CSP script-src 'self'），在網頁內容出現前就緒
  document.write('<script src="i18n/' + LANG + '.js?v=' + ((document.querySelector('script[src*="i18n.js?v="]') || {}).src || "").split("v=")[1] + '"><\/script>'); // 對照表跟 i18n.js 同一個版本號（deploy.sh 會更新）

  var CJK = /[㐀-鿿]/, D = null, FRAG = null, cache = new Map();
  function init() {
    if (D) return true;
    D = window.__I18N; if (!D) return false;
    var keys = Object.keys(D).filter(function (k) { return k.length >= 3 && !/\{\d+\}/.test(k); }).sort(function (a, b) { return b.length - a.length; });
    FRAG = keys.length ? new RegExp(keys.map(function (k) { return k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|"), "g") : null;
    return true;
  }
  function tr(s) {
    if (!s || !CJK.test(s) || !init()) return s;
    if (cache.has(s)) return cache.get(s);
    var m = s.match(/^(\s*)([\s\S]*?)(\s*)$/), core = m[2], out = null;
    if (D[core] !== undefined) out = D[core];
    else {
      var nums = [], i = 0;
      var tpl = core.replace(/NT\$|\$/g, "$").replace(/\d[\d,]*(\.\d+)?/g, function (x) { nums.push(x); return "{" + (++i) + "}"; });
      if (i && D[tpl] !== undefined) out = D[tpl].replace(/\{(\d+)\}/g, function (_, n) { return nums[n - 1] !== undefined ? nums[n - 1] : ""; });
      else if (FRAG) out = core.replace(FRAG, function (f) { return D[f]; });
    }
    var r = out === null || out === core ? s : m[1] + out + m[3];
    if (cache.size > 5000) cache.clear();
    cache.set(s, r); return r;
  }
  window.cpTr = tr;
  var ATTRS = ["placeholder", "aria-label", "title", "alt"];
  function skip(el) { return !el || /^(SCRIPT|STYLE|TEXTAREA|NOSCRIPT)$/.test(el.tagName) || (el.closest && el.closest("[data-noi18n]")); }
  function doText(n) {
    if (n.__i18n === n.nodeValue) return;
    var v = n.nodeValue; if (!CJK.test(v) || skip(n.parentElement)) return;
    var t = tr(v); n.__i18n = t; if (t !== v) n.nodeValue = t;
  }
  function doAttrs(el) {
    for (var i = 0; i < ATTRS.length; i++) { var a = el.getAttribute && el.getAttribute(ATTRS[i]); if (a && CJK.test(a)) { var t = tr(a); if (t !== a) el.setAttribute(ATTRS[i], t); } }
  }
  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 || skip(root)) return;
    doAttrs(root);
    var w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) doText(n); else if (!skip(n)) doAttrs(n); }
  }
  function start() {
    if (!init()) return;
    if (document.title && CJK.test(document.title)) document.title = tr(document.title);
    walk(document.body);
    new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        if (m.type === "characterData") doText(m.target);
        else if (m.type === "attributes") doAttrs(m.target);
        else for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    langButton();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();

  // 語言切換：頁面上有 [data-langbtn] 就用它，沒有就在右下角放一顆小按鈕
  function langButton() {
    if (!document.getElementById("cplangcss")) { var st = document.createElement("style"); st.id = "cplangcss";
      st.textContent = ".cplangfab{position:fixed;left:12px;bottom:calc(14px + env(safe-area-inset-bottom));z-index:60;display:inline-flex;align-items:center;gap:5px;height:38px;padding:0 12px;border:1.5px solid #D8D0C2;border-radius:999px;background:#FFFDF9;color:#2A2F3A;font:800 14px -apple-system,'PingFang TC',sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.12)}" +
        "[data-langbtn]{display:inline-flex;align-items:center;justify-content:center;gap:4px;cursor:pointer}[data-langbtn] span{font-weight:800;font-size:13px}" +
        "#cplangmenu{position:fixed;z-index:200;width:170px;background:#FFFDF9;border:1px solid #D8D0C2;border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.2);padding:6px;display:flex;flex-direction:column}" +
        "#cplangmenu button{border:0;background:none;text-align:left;padding:11px 12px;border-radius:8px;font:700 16px -apple-system,'PingFang TC',sans-serif;color:#2A2F3A}#cplangmenu button[aria-current]{background:#17181D;color:#fff}";
      document.head.appendChild(st); }
    var b = document.querySelector("[data-langbtn]");
    if (!b) {
      b = document.createElement("button"); b.type = "button"; b.className = "cplangfab"; b.setAttribute("data-langbtn", "1");
      document.body.appendChild(b);
    }
    b.setAttribute("data-noi18n", "1");
    b.setAttribute("aria-label", "Language / 語言");
    b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg><span>' +
      ({ "zh-Hant": "中", en: "EN", "zh-CN": "简", vi: "VI", th: "TH" })[LANG] + "</span>";
    b.onclick = function (e) {
      e.preventDefault(); e.stopPropagation();
      var old = document.getElementById("cplangmenu"); if (old) { old.remove(); return; }
      var m = document.createElement("div"); m.id = "cplangmenu"; m.setAttribute("data-noi18n", "1"); m.setAttribute("role", "menu");
      m.innerHTML = LANGS.map(function (x) { return '<button type="button" role="menuitem" data-l="' + x[0] + '"' + (x[0] === LANG ? ' aria-current="true"' : "") + ">" + x[1] + "</button>"; }).join("");
      document.body.appendChild(m);
      var r = b.getBoundingClientRect(), mw = 170;
      m.style.top = (r.bottom + 6) + "px"; m.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + "px";
      if (r.bottom + 230 > innerHeight) { m.style.top = "auto"; m.style.bottom = (innerHeight - r.top + 6) + "px"; }
      m.onclick = function (ev) { var t = ev.target.closest("[data-l]"); if (t) window.cpSetLang(t.getAttribute("data-l")); };
      setTimeout(function () { document.addEventListener("click", function c(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener("click", c); } }); }, 0);
    };
  }
})();
