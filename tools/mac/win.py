import Quartz,sys
for w in Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly,Quartz.kCGNullWindowID):
    if w.get("kCGWindowOwnerName")=="Google Chrome" and w.get("kCGWindowLayer")==0:
        b=w["kCGWindowBounds"]; print(w["kCGWindowNumber"], w.get("kCGWindowName",""), int(b["X"]),int(b["Y"]),int(b["Width"]),int(b["Height"]))
