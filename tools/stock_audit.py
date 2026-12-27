#!/usr/bin/env python3
# 庫存對帳（12-26 使用者：庫存有沒有入錯、扣錯）：合售商品「採購單到貨 − 合售賣出（未取消、品項快照 supplier 空白，含門市）」＝應有庫存，跟系統 stock 比對。
# 同一商品對到多個採購品項（拖車頭＋拖板）以「組」計＝取最小到貨數。代售且有採購單的（貨還沒到、算老闆出貨）標「目前代售」不算錯。
# 用法：python3 tools/stock_audit.py（只讀，資料由 ~/.chipin-work/q.sh 打 Supabase 管理 API）
import json, subprocess, os
def q(sql): return json.loads(subprocess.run([os.path.expanduser("~/.chipin-work/q.sh"), sql], capture_output=True, text=True).stdout)
P = {p["id"]: p for p in q("select id,name,stock,supplier,\"splitMode\" from products")}
PU = q("select \"productId\",item,qty,arrivals,book,\"poNo\" from purchases")
O = q("select \"orderNo\",status,items,\"preHold\" from orders")
arr, sold = {}, {}
for u in PU:
    if not u["productId"] or u["book"] != "partner": continue
    a = u["arrivals"]; a = json.loads(a) if isinstance(a, str) else (a or [])
    arr.setdefault(u["productId"], {}).setdefault(u.get("poNo") or u["item"], []).append(sum(int(z["qty"]) for z in a))
for o in O:
    if o["status"] == "已取消": continue
    it = o["items"]; it = json.loads(it) if isinstance(it, str) else (it or [])
    for i in it:
        iid = str(i.get("id", ""))
        if "~" in iid or (i.get("supplier") or "") != "": continue
        if str(o.get("preHold")) == "1" and i.get("pre"): continue
        sold[iid] = sold.get(iid, 0) + int(i.get("qty", 0))
bad = 0
for pid, p in P.items():
    con = (p["supplier"] or "") != "" and p["splitMode"] == "commission"; st = int(p["stock"] or -1)
    G = arr.get(pid, {}); s = sold.get(pid, 0)
    if not G and (con or (st < 0 and not s)): continue
    exp = sum(min(v) for v in G.values()) - s  # 12-27：同一張採購單內多品項對同商品（拖車頭＋拖板）取最小＝組數；不同採購單相加
    if st == exp: continue
    if con: print(f"[正常・貨未到算代售] {p['name'][:40]}  系統 {st}"); continue
    bad += 1; print(f"★ 不一致 {p['name'][:40]}  到貨−合售賣出＝{exp}  系統 {st}")
print("對帳完成：", "全部一致" if not bad else f"{bad} 項不一致")
