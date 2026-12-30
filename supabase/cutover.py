# 切換／回退工具（試算表 ⇄ Supabase）。步驟與說明見 工作手冊/資料庫遷移.md。
#   python3 supabase/cutover.py <staging|production> <status|sync|flip|verify|rollback> [--yes-production]
# - 呼叫的是 Apps Script 的維運 op（myship maint，金鑰 ~/myship-bot/.key），不需要 Supabase 金鑰。
# - production 一律要加 --yes-production 才會動；flip／rollback 會改正式後端。
# - 逾時不要重送寫入動作：先 status 看狀態再決定（Apps Script 客戶端 60 秒逾時但伺服器會跑完）。
import json, os, subprocess, sys, time, urllib.request, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__))
target, cmd = sys.argv[1], sys.argv[2]
PROD = "AKfycbxP2DBVCbbuRwotj83_yuENcmueyP3XxsemnDVqsqSAI5sueNiLHPTHZnW4_BGDnGVv"
DID = PROD if target == "production" else json.load(open(os.path.join(HERE, "staging.json")))["deploymentId"]
if target == "production" and "--yes-production" not in sys.argv: sys.exit("正式部署要加 --yes-production")
EXEC = "https://script.google.com/macros/s/%s/exec" % DID
KEY = open(os.path.expanduser("~/myship-bot/.key")).read().strip()
def anon_key():  # 公開金鑰（publishable）：合併後在 shop-core.js；合併前用環境變數 SUPABASE_ANON_KEY
    try: return anon_key()
    except Exception: return os.environ.get("SUPABASE_ANON_KEY", "")
SNAP = "list" if target == "production" else "stg_list"
SB_URL = "https://flbeejzexavjescmonlr.supabase.co"
class NR(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
def post(body, timeout=360):
    try: urllib.request.build_opener(NR).open(urllib.request.Request(EXEC, data=json.dumps(body).encode(), headers={"Content-Type": "text/plain"}), timeout=timeout); raise RuntimeError("no redirect")
    except urllib.error.HTTPError as e: return json.load(urllib.request.urlopen(e.headers["Location"], timeout=timeout))
def maint(act, **kw):
    t = time.time(); r = post(dict(action="myship", key=KEY, op="maint", act=act, **kw)); print("  [%s %.1fs]" % (act, time.time() - t), file=sys.stderr); return r
def get(params): return json.load(urllib.request.urlopen(EXEC + "?" + urllib.parse.urlencode(params), timeout=120))
def show(r): print(json.dumps(r, ensure_ascii=False, indent=1)[:6000])
def parity():
    r = maint("dbParity"); bad = {k: v for k, v in r["tables"].items() if v["diffs"]}
    print("對帳：", "全部一致" if not bad else json.dumps(bad, ensure_ascii=False, indent=1)); return bad
def sync(mode="replace", tables=None):
    r = maint("dbSync", mode=mode, **({"tables": tables} if tables else {})); show(r)
    for k, v in r["tables"].items():  # 大表分段
        while isinstance(v, dict) and v.get("next"):
            v = maint("dbSync", mode=mode, tables=[k], offset=v["next"], limit=20000)["tables"][k]; print(" ", k, v)
    return r
if cmd == "status": show(maint("dbStatus"))
elif cmd == "sync":
    sync("replace"); parity()
elif cmd == "flip":
    st = maint("dbStatus"); print("切換前：", st["mode"])
    if target == "production":  # 測試部署切換後會跟正式共用同一個資料庫 → 先刪掉測試部署（不耗版本）
        cfgp = os.path.join(HERE, "staging.json")
        if os.path.exists(cfgp):
            sys.path.insert(0, os.path.join(HERE, "..", "gas")); import gas as G
            sdid = json.load(open(cfgp))["deploymentId"]
            try: G.call("DELETE", "projects/%s/deployments/%s" % (G.SID, sdid), None, G.token())
            except json.JSONDecodeError: pass  # DELETE 回空內容＝成功
            except Exception as e: print("刪測試部署：", e)
            os.rename(cfgp, cfgp + ".deleted"); print("已刪除測試部署", sdid[:20])
    show(maint("dbBackend", value="supabase"))
    bad = parity()  # 同步之後、切換之前寫進試算表的列（只在試算表）→ 補同步（upsert 不會刪掉切換後新寫入資料庫的列）
    fix = [k for k, v in bad.items() if v.get("onlySheet") and k not in ("traffic", "audit", "logilog")]
    if fix: print("補同步：", fix); sync("upsert", fix); parity()
elif cmd == "verify":
    t = time.time(); c = get({"action": "catalog"}); print("Apps Script 型錄 %.2fs，%d 件" % (time.time() - t, len(c.get("products", []))))
    anon = subprocess.run(["curl", "-s", "-w", "\n%{time_total}s %{size_download}B", "--compressed", "-H", "apikey: " + anon_key(),
        SB_URL + "/rest/v1/catalog_snapshot?select=built_at,dirty&id=eq." + SNAP], capture_output=True, text=True).stdout
    print("賣場讀快照（公開金鑰）：", anon.replace("\n", "  "))
    for t_ in ["orders", "members", "products"]:
        r = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", "apikey: " + anon_key(), SB_URL + "/rest/v1/" + t_ + "?select=*&limit=1"], capture_output=True, text=True).stdout
        print("RLS 公開金鑰讀 %s → HTTP %s（應為 401／403）" % (t_, r))
    print("賣貨便 bot active：", len(post(dict(action="myship", key=KEY, op="active"))["orders"]), "筆追蹤中")
    print("後台未登入：", post({"action": "admin_orders"}))
    show(maint("dbStatus"))
elif cmd == "rollback":
    print("1) 資料庫 → 試算表（含切換期間的新資料）"); show(maint("dbToSheets", confirm="overwrite-sheets"))
    print("2) 切回試算表（賣場快照撤掉，改回向 Apps Script 要型錄）"); show(maint("dbBackend", value="sheets"))
    print("3) 對帳"); parity()
else: sys.exit("unknown cmd")
