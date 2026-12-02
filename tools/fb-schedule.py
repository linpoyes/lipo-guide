import json,sys,urllib.request,urllib.parse,datetime,os
S=os.path.expanduser("~/.chipin-work")  # 粉專權杖暫存 ~/.chipin-work/fb/pt2.txt（用完刪）
W=os.path.expanduser("~/Library/Mobile Documents/com~apple~CloudDocs/文案專案/赤貧軍團")
TK=open(S+"/fb/pt2.txt").read().strip(); PID="104009381651710"
def post(path,data):
    data=dict(data,access_token=TK)
    r=urllib.request.urlopen(urllib.request.Request("https://graph.facebook.com/v21.0/"+path,data=urllib.parse.urlencode(data).encode()),timeout=120)
    return json.load(r)
PLAN=W+"/行銷/FB每日商品/"+next((a for a in sys.argv[1:] if a.endswith(".json")),"排程-1203-1214.json")
plan=json.load(open(PLAN))
only=[a for a in sys.argv[1:] if not a.endswith(".json")]
for o in plan:
    if only and o["time"] not in only: continue
    if o.get("postId"): print("skip",o["time"]); continue
    ts=int(datetime.datetime.strptime(o["time"],"%Y-%m-%d %H:%M").replace(tzinfo=datetime.timezone(datetime.timedelta(hours=8))).timestamp())
    ids=[post(PID+"/photos",{"url":u,"published":"false","temporary":"true"})["id"] for u in o["images"]]
    d={"message":o["message"],"published":"false","scheduled_publish_time":str(ts)}
    for i,x in enumerate(ids): d["attached_media[%d]"%i]=json.dumps({"media_fbid":x})
    r=post(PID+"/feed",d); o["postId"]=r.get("id"); print(o["time"],r)
    json.dump(plan,open(PLAN,"w"),ensure_ascii=False,indent=1)
