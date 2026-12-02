# 操作使用者的 Chrome（Quartz）：shot <wid> <out> ｜ click x y（邏輯座標）｜ scroll dy x y ｜ key code [cmd] ｜ paste text
import Quartz,sys,subprocess,time
a=sys.argv
def post(e): Quartz.CGEventPost(Quartz.kCGHIDEventTap,e)
if a[1]=="shot": subprocess.run(["screencapture","-x","-o","-l"+a[2],a[3]])
elif a[1]=="click":
    x,y=float(a[2]),float(a[3])
    for t in (Quartz.kCGEventMouseMoved,Quartz.kCGEventLeftMouseDown,Quartz.kCGEventLeftMouseUp):
        post(Quartz.CGEventCreateMouseEvent(None,t,(x,y),Quartz.kCGMouseButtonLeft)); time.sleep(0.05)
elif a[1]=="scroll":
    post(Quartz.CGEventCreateMouseEvent(None,Quartz.kCGEventMouseMoved,(float(a[3]),float(a[4])),0))
    for _ in range(abs(int(a[2]))//50 or 1):
        post(Quartz.CGEventCreateScrollWheelEvent(None,Quartz.kCGScrollEventUnitPixel,1,-50 if int(a[2])>0 else 50)); time.sleep(0.02)
elif a[1]=="key":
    code=int(a[2]); fl=(Quartz.kCGEventFlagMaskCommand if "cmd" in a[3:] else 0)|(Quartz.kCGEventFlagMaskShift if "shift" in a[3:] else 0)
    for down in (True,False):
        e=Quartz.CGEventCreateKeyboardEvent(None,code,down); Quartz.CGEventSetFlags(e,fl); post(e); time.sleep(0.03)
