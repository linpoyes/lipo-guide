# 呼叫測試部署（或正式部署）的小工具：python3 stg.py <op> [json 參數]   例：python3 stg.py maint '{"act":"dbStatus"}'
# 金鑰用 ~/myship-bot/.key（同 Mac bot）。逾時設 360 秒（Apps Script 單次最長 6 分鐘），寫入動作逾時不要重送，先查狀態。
import json, os, sys, time, urllib.request, urllib.parse
HERE = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(HERE, "..", "staging.json")))
EXEC = os.environ.get("EXEC") or "https://script.google.com/macros/s/%s/exec" % CFG["deploymentId"]
KEY = open(os.path.expanduser("~/myship-bot/.key")).read().strip()
class NoRedir(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
def post(body, timeout=360):
    data = json.dumps(body).encode()
    try:
        urllib.request.build_opener(NoRedir).open(urllib.request.Request(EXEC, data=data, headers={"Content-Type": "text/plain"}), timeout=timeout)
        raise RuntimeError("no redirect")
    except urllib.error.HTTPError as e:
        loc = e.headers.get("Location")
        if not loc: raise RuntimeError("HTTP %s %s" % (e.code, e.read()[:200]))
    return json.load(urllib.request.urlopen(loc, timeout=timeout))
def get(params, timeout=120):
    return json.load(urllib.request.urlopen(EXEC + "?" + urllib.parse.urlencode(params), timeout=timeout))
def gas(op, **kw): return post(dict(action="myship", key=KEY, op=op, **kw))
def maint(act, **kw): return gas("maint", act=act, **kw)
if __name__ == "__main__":
    import urllib.parse
    t = time.time(); r = gas(sys.argv[1], **(json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}))
    print(json.dumps(r, ensure_ascii=False)[:4000]); print("%.1fs" % (time.time() - t), file=sys.stderr)
