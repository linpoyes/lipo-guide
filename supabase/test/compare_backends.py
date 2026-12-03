# 測試部署：同一批讀取在 Supabase 與「試算表副本」各跑一次，比對回應（驗證切換後後台看到的東西一樣）
import json, sys, time, stg
def admin(tok, action, **kw): return stg.post(dict(action=action, token=tok, **kw))
def collect(tok):
    out = {}, {}
    for a, kw in [("admin_all", {}), ("admin_orders", {}), ("admin_dashboard", {"days": 30}), ("admin_dashboard", {"days": 1}), ("admin_audit", {}),
                  ("admin_reviews", {}), ("admin_purchases", {}), ("admin_expenses", {}), ("admin_users", {}), ("admin_me", {})]:
        t = time.time(); r = admin(tok, a, **kw); out[0][a + json.dumps(kw)] = r; out[1][a + json.dumps(kw)] = round(time.time() - t, 2)
    t = time.time(); out[0]["catalog"] = stg.get({"action": "catalog"}); out[1]["catalog"] = round(time.time() - t, 2)
    return out
if __name__ == "__main__":
    tok = stg.maint("stgToken")["token"]
    if "--copy" in sys.argv: print(stg.maint("stgSheetCopy"))
    print(stg.maint("dbBackend", value="supabase"))
    sb, sbt = collect(tok)
    print(stg.maint("dbBackend", value="sheets"))
    sh, sht = collect(tok)
    print(stg.maint("dbBackend", value="supabase"))
    drop = lambda o: json.loads(json.dumps(o), object_hook=lambda d: {k: v for k, v in d.items() if k not in ("now", "online", "quota", "tracked")})
    for k in sb:
        a, b = json.dumps(drop(sb[k]), sort_keys=True, ensure_ascii=False), json.dumps(drop(sh[k]), sort_keys=True, ensure_ascii=False)
        print(("SAME " if a == b else "DIFF ") + k, "supabase %.2fs  sheets %.2fs" % (sbt[k], sht[k]), "" if a == b else "\n   sb:" + a[:300] + "\n   sh:" + b[:300])
        if a != b:
            import difflib
            for i, (x, y) in enumerate(zip(a, b)):
                if x != y: print("   first diff at", i, "sb:", a[max(0, i-120):i+120], "\n   sh:", b[max(0, i-120):i+120]); break
