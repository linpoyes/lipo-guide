# Apps Script REST 小工具（不含任何金鑰；token 由 ~/.clasprc.json 的 refresh_token 現換）
# 用法：python3 gas/gas.py deploy "說明"   → push＋建版本＋更新固定部署
import json, os, sys, urllib.request, urllib.parse
# 12-30 改到 Workspace 帳號（jerry0928211793@pianyi.tw，額度 5 倍）的新專案；舊專案（Gmail 擁有）SID 1l19CVil…、DID AKfycbxtUHvT… 保留不刪
SID = "1hsnAd5WDz5Vo1BUO60VfkTY4x-Slnc3c2w9KuyBXkZ38A4yi928qMcCe"
DID = "AKfycbxP2DBVCbbuRwotj83_yuENcmueyP3XxsemnDVqsqSAI5sueNiLHPTHZnW4_BGDnGVv"
PROFILE = os.environ.get("GAS_PROFILE", "ws")  # ~/.clasprc.json 的 tokens.<PROFILE>；舊專案用 GAS_PROFILE=default
HERE = os.path.dirname(os.path.abspath(__file__))
def token():
    d = json.load(open(os.path.expanduser("~/.clasprc.json")))
    t = d["tokens"][PROFILE] if "tokens" in d else {**d["token"], "client_id": d["oauth2ClientSettings"]["clientId"], "client_secret": d["oauth2ClientSettings"]["clientSecret"]}
    body = urllib.parse.urlencode({"client_id": t["client_id"], "client_secret": t["client_secret"], "refresh_token": t["refresh_token"], "grant_type": "refresh_token"}).encode()
    return json.load(urllib.request.urlopen("https://oauth2.googleapis.com/token", body))["access_token"]
def call(method, path, data=None, tk=None):
    req = urllib.request.Request("https://script.googleapis.com/v1/" + path, method=method,
        data=None if data is None else json.dumps(data).encode(),
        headers={"Authorization": "Bearer " + tk, "Content-Type": "application/json"})
    try: return json.load(urllib.request.urlopen(req))
    except urllib.error.HTTPError as e: print(e.read().decode()); raise
# 專案裡所有 .gs（Code 先、其餘依檔名；2026-12-03 起資料存取層在 Db.gs）＋ appsscript.json
def gs_files(env=None):
    names = ["Code"] + sorted(f[:-3] for f in os.listdir(HERE) if f.endswith(".gs") and f != "Code.gs")
    out = []
    for n in names:
        src = open(f"{HERE}/{n}.gs").read()
        if env: src = src.replace('const DEPLOY_ENV = "production";', 'const DEPLOY_ENV = "%s";' % env)
        out.append({"name": n, "type": "SERVER_JS", "source": src})
    return out + [{"name": "appsscript", "type": "JSON", "source": open(f"{HERE}/appsscript.json").read()}]
if __name__ == "__main__" and sys.argv[1:2] == ["deploy"]:
    tk = token()
    files = gs_files()
    call("PUT", f"projects/{SID}/content", {"files": files}, tk)
    v = call("POST", f"projects/{SID}/versions", {"description": sys.argv[2] if len(sys.argv) > 2 else "update"}, tk)["versionNumber"]
    call("PUT", f"projects/{SID}/deployments/{DID}", {"deploymentConfig": {"scriptId": SID, "versionNumber": v, "manifestFileName": "appsscript", "description": "shop"}}, tk)
    print("deployed version", v)
