# 多國語言（2026-12-09）：用 headless Chrome 實際操作正式站，收集畫面上出現過的中文（數字換成 {1}{2}…）→ tools/i18n/runtime.json
import json,urllib.request,websocket,time,subprocess,os,sys,tempfile
C="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; HERE=os.path.dirname(os.path.abspath(__file__))
COLLECT = r"""(() => { const out = new Set(), CJK = /[㐀-鿿]/;
  const norm = t => { let i = 0; return t.replace(/\s+/g, " ").trim().replace(/NT\$|\$/g, "$").replace(/\d[\d,]*(\.\d+)?/g, () => "{" + (++i) + "}"); };
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) { const p = n.parentElement; if (!p || /SCRIPT|STYLE|TEXTAREA/.test(p.tagName)) continue; const t = n.nodeValue; if (CJK.test(t)) out.add(norm(t)); }
  document.querySelectorAll("[placeholder],[aria-label],[title],[alt]").forEach(e => ["placeholder", "aria-label", "title", "alt"].forEach(a => { const v = e.getAttribute(a); if (v && CJK.test(v)) out.add(norm(v)); }));
  document.querySelectorAll("option").forEach(o => { if (CJK.test(o.textContent)) out.add(norm(o.textContent)); });
  return [...out]; })()"""
prof=tempfile.mkdtemp()
p=subprocess.Popen([C,"--headless=new","--remote-debugging-port=9250","--remote-allow-origins=*","--user-data-dir="+prof,"about:blank"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(3)
t=json.load(urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:9250/json/new?about:blank",method="PUT")))
ws=websocket.create_connection(t["webSocketDebuggerUrl"],suppress_origin=True); n=[0]
def send(m,pr={}):
    n[0]+=1; i=n[0]; ws.send(json.dumps({"id":i,"method":m,"params":pr}))
    while True:
        r=json.loads(ws.recv())
        if r.get("id")==i: return r.get("result")
def ev(e):
    r=send("Runtime.evaluate",{"expression":e,"returnByValue":True}); return (r.get("result") or {}).get("value")
send("Page.enable"); send("Emulation.setDeviceMetricsOverride",{"width":390,"height":844,"deviceScaleFactor":2,"mobile":True})
got=set()
def grab(label): v=ev(COLLECT) or []; got.update(v); print(label, len(v), file=sys.stderr)
def nav(u,w=9): send("Page.navigate",{"url":u}); time.sleep(w)
nav("https://pianyi.tw/shop.html?v=%d"%time.time(),11); grab("shop"); time.sleep(3); grab("shop join/notice")
ev("document.querySelectorAll('#joinPop,.npop').forEach(e=>e.remove());1")
ev("openProduct(catalog.products.find(p=>p.stock!==0&&!p.preorder&&p.group).id);1"); time.sleep(2); grab("product")
ev("close('pSheet');openProduct(catalog.products.find(p=>p.preorder).id);1"); time.sleep(2); grab("product-soon")
ev("close('pSheet');openKit();1"); time.sleep(1.5); grab("kit"); ev("close('kSheet');1")
ev("cart=[{id:catalog.products.find(p=>p.stock!==0&&!p.preorder).id,qty:2}];saveCart();openCart();1"); time.sleep(4); grab("cart")
ev("step='form';drawCart();refreshQuote();1"); time.sleep(5); grab("checkout")
ev("close('cSheet');openMember();1"); time.sleep(3); grab("member")
ev("document.querySelectorAll('.sheet.open').forEach(s=>s.classList.remove('open'));openLookup();1"); time.sleep(2); grab("lookup")
ev("document.querySelectorAll('.sheet.open').forEach(s=>s.classList.remove('open'));document.querySelector('[data-sf],#specBtn,.specb')&&document.querySelector('[data-sf],#specBtn,.specb').click();1"); time.sleep(1.5); grab("spec")
ev("document.querySelectorAll('.sheet.open').forEach(s=>s.classList.remove('open'));document.querySelector('.promos button').click();1"); time.sleep(2); grab("zone")
ev("localStorage.removeItem('cp-join-at');joinPrompt&&joinPrompt();1"); time.sleep(4); grab("join")
ev("cart=[];saveCart();1")
nav("https://pianyi.tw/?v=%d"%time.time()); grab("index")
for tab in ["volt","know","safe"]:
    ev(f"(document.querySelector('[data-tab={tab}],[href=\"#{tab}\"]')||{{}}).click&&document.querySelector('[data-tab={tab}],[href=\"#{tab}\"]').click();1"); time.sleep(1); grab("index-"+tab)
nav("https://pianyi.tw/policy.html?v=1",5); grab("policy")
p.kill()
json.dump(sorted(got),open(os.path.join(HERE,"runtime.json"),"w"),ensure_ascii=False,indent=0); print(len(got))
