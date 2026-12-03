# 部署「測試部署」（staging）：跟正式部署同一個 Apps Script 專案，但是另一個 deploymentId／網址。
#   python3 supabase/deploy_staging.py <gas 資料夾> "說明"
# - 程式裡的 DEPLOY_ENV 換成 "staging"（測試部署：一律用 Supabase、寫入屬性加 STG_ 前綴、LINE／FB／GitHub 寫入全部攔下）
# - 每次會用掉 1 個版本（專案上限 200）；剩不到 4 個就不部署（留給正式部署）
# - 部署完把專案 HEAD 還原成正式程式（gas/Code.gs），避免有人從編輯器「新增部署」時拿到測試版
# 測試部署的 deploymentId 記在 supabase/staging.json（不是機密）。
import json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "gas"))
import importlib.util
def load_gas(dirpath):
    spec = importlib.util.spec_from_file_location("gasmod_" + str(abs(hash(dirpath))), os.path.join(dirpath, "gas.py"))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m
src_dir = os.path.abspath(sys.argv[1]); desc = sys.argv[2] if len(sys.argv) > 2 else "staging"
G = load_gas(src_dir)                                     # 新版 gas.py（會打包所有 .gs）
PROD = os.path.join(HERE, "..", "gas")                    # 正式程式所在
tk = G.token(); SID = G.SID
def versions():
    out, pt = [], ""
    while True:
        r = G.call("GET", f"projects/{SID}/versions?pageSize=50" + (f"&pageToken={pt}" if pt else ""), None, tk)
        out += r.get("versions", []); pt = r.get("nextPageToken")
        if not pt: return out
n = len(versions())
print("versions in use:", n, "/ 200")
if 200 - n < 4: sys.exit("剩餘版本不足 4 個，停止（到 script.google.com 專案記錄刪舊版本）")
G.call("PUT", f"projects/{SID}/content", {"files": G.gs_files(env="staging")}, tk)
v = G.call("POST", f"projects/{SID}/versions", {"description": "staging: " + desc}, tk)["versionNumber"]
cfgp = os.path.join(HERE, "staging.json"); cfg = json.load(open(cfgp)) if os.path.exists(cfgp) else {}
dc = {"deploymentConfig": {"scriptId": SID, "versionNumber": v, "manifestFileName": "appsscript", "description": "staging（測試部署，Supabase）"}}
if cfg.get("deploymentId"):
    G.call("PUT", f"projects/{SID}/deployments/{cfg['deploymentId']}", dc, tk)
else:
    d = G.call("POST", f"projects/{SID}/deployments", dc["deploymentConfig"], tk)
    cfg["deploymentId"] = d["deploymentId"]; json.dump(cfg, open(cfgp, "w"), indent=1)
# HEAD 還原成正式程式（只有 Code.gs＋appsscript.json，跟正式 gas.py 推的一樣）
prod_files = [{"name": "Code", "type": "SERVER_JS", "source": open(os.path.join(PROD, "Code.gs")).read()},
              {"name": "appsscript", "type": "JSON", "source": open(os.path.join(PROD, "appsscript.json")).read()}]
G.call("PUT", f"projects/{SID}/content", {"files": prod_files}, tk)
print("staging version", v, "deploymentId", cfg["deploymentId"])
print("exec:", "https://script.google.com/macros/s/%s/exec" % cfg["deploymentId"])
print("versions left:", 200 - n - 1)
