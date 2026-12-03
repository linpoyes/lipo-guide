# 測試部署（Supabase）端對端回歸：下單、會員、後台、賣貨便 bot 介面、排程、LINE webhook、7-11 回呼、型錄快照。
# 只動 Supabase 裡的資料（正式仍是試算表）；LINE／FB／GitHub 寫入在測試部署一律被攔下（最後列出被攔下的呼叫）。
#   source supabase/test/env.sh && python3 supabase/test/staging_regress.py
import json, os, sys, time, urllib.request, stg
OK, BAD = [], []
def check(name, cond, info=""):
    (OK if cond else BAD).append(name); print(("✔ " if cond else "✘ ") + name, ("" if cond else "  → " + str(info)[:300]))
def timed(f):
    t = time.time(); r = f(); return r, round(time.time() - t, 2)
SB, ANON = os.environ["SUPABASE_URL"], os.environ["SUPABASE_ANON_KEY"]
def anon(path):
    req = urllib.request.Request(SB + "/rest/v1/" + path, headers={"apikey": ANON})
    try: return json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as e: return {"status": e.code, "body": e.read().decode()[:200]}
def curl_snapshot():
    import subprocess
    out = subprocess.run(["curl", "-s", "-H", "apikey: " + ANON, SB + "/rest/v1/catalog_snapshot?select=body,built_at,dirty&id=eq.stg_list"], capture_output=True).stdout
    return json.loads(out)

stg.maint("stgClearBlocked")
tok = stg.maint("stgToken")["token"]
adm = lambda a, **kw: stg.post(dict(action=a, token=tok, **kw))
mem = stg.maint("stgMember", name="測試會員甲")
mt, uid = mem["mt"], mem["uid"]
cat, t = timed(lambda: stg.get({"action": "catalog"}))
check("GAS 型錄（Supabase）", cat.get("ok") and len(cat["products"]) > 0, cat); print("   catalog via GAS %.2fs, %d products" % (t, len(cat["products"])))
buy = [p for p in cat["products"] if p.get("cvsOk") and not p.get("preorder") and p.get("stock") != 0][:2]
check("有可測試的商品", len(buy) >= 1, [p["id"] for p in cat["products"]])
p0 = buy[0]; pid = p0["id"]
before_stock = p0["stock"]
q = stg.post({"action": "quote", "items": [{"id": pid, "qty": 1}], "shipMethod": "7-11 店到店"})
check("試算", q.get("ok") and q["quote"]["total"] > 0, q)
check("試算不回成本／貨主", all(set(l) <= {"id", "name", "qty", "price", "unit", "total"} for l in q["quote"]["lines"]), q["quote"]["lines"])
import random
ph = lambda: "09" + "".join(random.choice("0123456789") for _ in range(8))  # 同手機 1 小時限 5 張，每張用不同號碼
cust = {"name": "測試員", "phone": ph(), "shipMethod": "7-11 店到店", "address": "7-11 福龍門市（店號 259002）桃園市桃園區福林街", "note": "STAGING"}
o1 = stg.post({"action": "order", "test": True, "token": tok, "items": [{"id": pid, "qty": 1}], "customer": cust, "clientId": "stg-c1-%d" % time.time()})
check("後台測試下單（test:true）", o1.get("ok") and o1.get("orderNo"), o1)
cid1 = None
o2cid = "stg-c2-%d" % time.time()
o2 = stg.post({"action": "order", "test": True, "token": tok, "items": [{"id": pid, "qty": 1}], "customer": dict(cust, name="測試乙", phone="0911222333"), "clientId": o2cid, "memberToken": mt})
check("會員下單", o2.get("ok"), o2)
o2b = stg.post({"action": "order", "test": True, "token": tok, "items": [{"id": pid, "qty": 1}], "customer": dict(cust, name="測試乙", phone="0911222333"), "clientId": o2cid, "memberToken": mt})
check("同 clientId 重送不重複", o2b.get("orderNo") == o2.get("orderNo"), (o2, o2b))
snap = curl_snapshot()
check("下單後快照標記 dirty（不讓客人多等重建）", snap and snap[0]["dirty"] is True, snap and snap[0]["dirty"])
cat2 = stg.get({"action": "catalog"})
p_after = next(p for p in cat2["products"] if p["id"] == pid)
check("扣庫存（-1＝不限不扣）", (before_stock < 0 and p_after["stock"] < 0) or p_after["stock"] == before_stock - 2, (before_stock, p_after["stock"]))
snap = curl_snapshot()
check("GAS 型錄請求後快照重建、dirty 清除", snap and snap[0]["dirty"] is False, snap and snap[0]["dirty"])
st = stg.get({"action": "orderStatus", "no": o2["orderNo"], "cid": o2cid})
check("訂單狀態（orderNo＋clientId）", st.get("ok") and st["orderNo"] == o2["orderNo"], st)
check("訂單狀態錯 cid 查無", not stg.get({"action": "orderStatus", "no": o2["orderNo"], "cid": "x"}).get("ok"))
lk = stg.post({"action": "orderLookup", "no": o2["orderNo"], "phone": "0911222333"})
check("非會員查訂單", lk.get("ok") and lk["order"]["orderNo"] == o2["orderNo"], lk)
mc = stg.post({"action": "memberCenter", "memberToken": mt})
check("會員中心有自己的訂單", mc.get("ok") and any(o["orderNo"] == o2["orderNo"] for o in mc["orders"]), mc)
check("購物車同步", stg.post({"action": "cartSync", "memberToken": mt, "items": [{"id": pid, "qty": 2}]}).get("ok"))
check("到貨通知訂閱", stg.post({"action": "restockSub", "memberToken": mt, "productId": pid}).get("ok"))
bd = stg.post({"action": "setBirthday", "memberToken": mt, "md": "12-25"})
check("生日設定", bd.get("ok"), bd)
check("會員檢查", stg.get({"action": "member", "mt": mt}).get("member", {}).get("name") == "測試會員甲")
# 後台
for a in ["admin_all", "admin_orders", "admin_users", "admin_reviews", "admin_pushLog", "admin_expenses", "admin_purchases", "admin_audit", "admin_me"]:
    r, t = timed(lambda: adm(a)); check("後台 " + a + " (%.1fs)" % t, r.get("ok"), r)
r, t = timed(lambda: adm("admin_dashboard", days=7)); check("後台儀表板 (%.1fs)" % t, r.get("ok") and "kpi" in r, r)
ao = adm("admin_orders")
check("後台訂單看得到測試單", any(o["orderNo"] == o1["orderNo"] for o in ao["orders"]))
check("取消訂單（退庫存）", adm("admin_orderStatus", orderNo=o1["orderNo"], field="status", value="已取消").get("ok"))
check("恢復訂單（重扣）", adm("admin_orderStatus", orderNo=o1["orderNo"], field="status", value="新訂單").get("ok"))
check("標記已付款", adm("admin_orderStatus", orderNos=[o1["orderNo"]], field="payStatus", value="paid").get("ok"))
o3 = stg.post({"action": "order", "test": True, "token": tok, "items": [{"id": pid, "qty": 1}], "customer": dict(cust, name="測試丙", phone=ph()), "clientId": "stg-c3-%d" % time.time()})
tr = adm("admin_setTracking", orderNo=o3["orderNo"], tracking="J00011122233")
check("手動填寄件代碼", tr.get("ok") and tr.get("status") == "已出貨", tr)
# 賣貨便 bot 介面（同 ~/myship-bot/bot.py 的 gas()；只換網址）
sys.path.insert(0, os.path.expanduser("~/myship-bot")); import bot; bot.EXEC = stg.EXEC
CODE = "J9" + str(int(time.time()))[-10:]  # 貨態防重送記號以寄件代碼為鍵，每次用新代碼
pend = bot.gas("pending")
check("bot pending 列出測試單", any(o["orderNo"] == o2["orderNo"] for o in pend["orders"]), [o["orderNo"] for o in pend["orders"]])
check("bot done", bot.gas("done", orderNo=o2["orderNo"], code=CODE, cm="CMSTG0001", due="2026/12/07 23:59").get("ok"))
check("bot done 重送＝dup", bot.gas("done", orderNo=o2["orderNo"], code=CODE, cm="CMSTG0001").get("dup"))
act = bot.gas("active")
check("bot active 有追蹤", any(x["orderNo"] == o2["orderNo"] for x in act["orders"]), act)
pdf = ("%PDF-1.4\n" + "0" * 2000 + "\n%%EOF").encode()
import base64
lb = bot.gas("label", orderNo=o2["orderNo"], code=CODE, pdf=base64.b64encode(pdf).decode())
check("bot label（寄件單 PDF 存雲端硬碟）", lb.get("ok"), lb)
ml = adm("admin_myshipLabel", orderNo=o2["orderNo"])
check("後台取寄件單 PDF", ml.get("ok") and ml["files"][0]["b64"], str(ml)[:200])
for s in ["shipped", "arrived", "done"]:
    check("bot state " + s, bot.gas("state", orderNo=o2["orderNo"], code=CODE, state=s).get("ok"))
o2s = stg.get({"action": "orderStatus", "no": o2["orderNo"], "cid": o2cid})
check("取件後＝已付款", o2s.get("payStatus") == "paid", o2s)
rv = stg.post({"action": "reviewSubmit", "memberToken": mt, "orderNo": o2["orderNo"], "productId": pid, "stars": 5, "text": "測試評價"})
check("會員評價", rv.get("ok"), rv)
revs = adm("admin_reviews")["reviews"]; mine = [x for x in revs if x["orderNo"] == o2["orderNo"]]
check("後台看得到評價", mine, revs[:2])
if mine:
    check("評價回覆", adm("admin_reviewSet", id=mine[0]["id"], hidden=False, reply="感謝").get("ok"))
check("bot fail", bot.gas("fail", orderNo=o3["orderNo"], msg="測試").get("ok"))
check("bot alert", bot.gas("alert", msg="staging 測試").get("ok"))
o2full = next(o for o in adm("admin_orders")["orders"] if o["orderNo"] == o2["orderNo"])
LABEL = [s.get("label") for s in o2full["shipments"] if s.get("label")]
check("寄件單 PDF 移到垃圾桶（測試檔）", LABEL and adm("admin_trashFile", fileId=LABEL[0]).get("ok"), LABEL)
nm = adm("admin_saveProduct", product={"name": "【測試】不影響型錄", "price": 1, "stock": 1, "active": False})
adm("admin_deleteProduct", id=nm["id"]); stg.get({"action": "catalog"})
s0 = curl_snapshot()[0]["built_at"]; adm("admin_saveExpense", expense={"date": "2026-12-03", "item": "測試支出", "amount": 1})
check("不影響型錄的後台動作不標 dirty", curl_snapshot()[0]["dirty"] is False)
ex = [x for x in adm("admin_expenses")["expenses"] if x["item"] == "測試支出"]
for x in ex: adm("admin_deleteExpense", id=x["id"])
# 商品寫入 → 快照立即更新
np = adm("admin_saveProduct", product={"name": "【測試】快照商品", "price": 123, "stock": 3, "active": True, "cvsOk": True, "images": []})
snap = curl_snapshot()
check("後台存商品 → 快照標記 dirty", snap and snap[0]["dirty"] is True)
stg.get({"action": "catalog"})  # 後台頁存檔後會在背景打一次型錄（admin.html CAT_WRITE）
snap = curl_snapshot()
check("背景型錄請求後快照含新商品", np.get("ok") and snap and any(p["id"] == np["id"] for p in snap[0]["body"]["products"]), np)
check("刪除測試商品", adm("admin_deleteProduct", id=np["id"]).get("ok"))
stg.get({"action": "catalog"}); snap = curl_snapshot()
check("刪商品 → 快照移除", snap and not any(p["id"] == np["id"] for p in snap[0]["body"]["products"]))
check("快照不含成本／貨主／分潤", snap and not any(k in p for p in snap[0]["body"]["products"] for k in ("cost", "supplier", "commission", "splitMode", "costBy", "dims", "weight")))
# 流量、排程、webhook、7-11
check("流量事件", stg.post({"action": "track", "vid": "stgtestvid01", "sid": "stgtestsid01", "src": "staging", "ev": [{"t": "view", "page": "shop"}, {"t": "product", "pid": pid}]}).get("ok"))
r, t = timed(lambda: stg.get({"action": "cron"}))
check("排程 cron (%.1fs)" % t, r.get("ok"), r); print("   cron:", json.dumps(r, ensure_ascii=False)[:400])
def raw_post(params, body, ctype):
    class NR(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k): return None
    try:
        urllib.request.build_opener(NR).open(urllib.request.Request(stg.EXEC + "?" + params, data=body, headers={"Content-Type": ctype}), timeout=120); return None
    except urllib.error.HTTPError as e: return urllib.request.urlopen(e.headers["Location"], timeout=120).read().decode()
wh = raw_post("cb=line", json.dumps({"events": [{"type": "follow", "replyToken": "stg-r1", "source": {"userId": "Ustgfollow000000000000000000001"}},
    {"type": "message", "replyToken": "stg-r2", "source": {"userId": "Ustgfollow000000000000000000001"}, "message": {"type": "text", "text": "聯絡客服"}}]}).encode(), "application/json")
check("LINE webhook（follow／客服）", wh is not None, wh)
sk = str(int(time.time() * 1000))
sr = raw_post("cb=711&sk=" + sk, b"storeid=259002&storename=%E7%A6%8F%E9%BE%8D&storeaddress=%E6%A1%83%E5%9C%92", "application/x-www-form-urlencoded")
st7 = stg.get({"action": "store", "sk": sk})
check("7-11 門市回呼＋輪詢", st7.get("store") and st7["store"].get("id") == "259002", (sr and sr[:100], st7))
# RLS（公開金鑰）
for t in ["orders", "members", "products", "carts", "reviews", "audit", "settings", "traffic"]:
    r = anon(t + "?select=*&limit=1")
    check("RLS：公開金鑰讀不到 " + t, isinstance(r, dict) and r.get("status") in (401, 403), r)
sp = anon("shop_products?select=*&limit=3")
check("公開檢視 shop_products 沒有敏感欄位", isinstance(sp, list) and not any(k in (sp[0] if sp else {}) for k in ("cost", "supplier", "commission", "splitMode", "costBy")), sp[:1] if isinstance(sp, list) else sp)
r = anon("catalog_snapshot?select=id")
check("公開金鑰只看得到型錄快照列", isinstance(r, list) and all(x["id"] in ("list", "reviews", "stg_list", "stg_reviews") for x in r), r)
# 被攔下的外部呼叫
bl = stg.maint("stgBlocked")["blocked"]
print("   攔下的外部寫入：", len(bl)); [print("     ", b["m"], b["url"][:90]) for b in bl[:15]]
check("LINE 推播在測試部署被攔下（沒有送出）", any("message/push" in b["url"] or "message/reply" in b["url"] for b in bl), bl[:3])
print("\nPASS %d  FAIL %d" % (len(OK), len(BAD)))
json.dump({"orders": [o1.get("orderNo"), o2.get("orderNo"), o3.get("orderNo")], "fail": BAD}, open(os.environ.get("OUT", "/tmp") + "/regress.json", "w"))
