# 多國語言（2026-12-09）：mt.json（Google 初稿）＋ en_fix.json（人工修正）→ i18n/<語言>.js（window.__I18N）
# 規則：英文以 en_fix 為準；越南文／泰文缺翻、或含品牌名但沒保住品牌 → 用英文；簡體缺翻 → 保留原文
import json, os, re
H = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(H))
mt = json.load(open(f"{H}/mt.json")); fix = json.load(open(f"{H}/en_fix.json"))
BR = {"赤貧軍團": "赤貧軍團", "問南風": "問南風", "美嘉欣": "MJX", "匯納": "HUINA", "欣瀚資訊": "欣瀚資訊"}
en = dict(mt["en"]); en.update(fix)
MAN = json.load(open(f"{H}/manual.json"))   # 人工翻譯（12-09：Google 用量用完的泰文、越泰含品牌名的句子），優先順序最高
for k, v in MAN.items():
    if v.get("en"): en[k] = v["en"]
KEEP = {"便宜治百病"}  # 越南文／泰文保留中文原樣（直譯成「便宜藥治百病」意思不對、也太長）
def ph_ok(k, v):  # {1}{2} 佔位數量要一致
    return sorted(re.findall(r"\{\d+\}", k)) == sorted(re.findall(r"\{\d+\}", v))
out = {"en": en}
for lang in ["zh-CN", "vi", "th"]:
    d = {}
    for k in en:
        v = mt[lang].get(k, "")
        if lang != "zh-CN":
            if not v or any(b in k and BR[b] not in v for b in BR): v = en[k]
            if k in fix and len(k) == 1: v = en[k]          # 單一個字（尺寸 S/M/L、件、點…）跟英文一致
            if k in KEEP: v = k                               # 品牌標語保留中文
        if k in MAN and MAN[k].get(lang): v = MAN[k][lang]
        if v and not ph_ok(k, v) and ph_ok(k, en[k]): v = en[k]   # 數字佔位被弄掉 → 用英文
        if v and ph_ok(k, v): d[k] = v
    out[lang] = d
os.makedirs(f"{ROOT}/i18n", exist_ok=True)
for lang, d in out.items():
    d = {k: v for k, v in d.items() if ph_ok(k, v)}
    open(f"{ROOT}/i18n/{lang}.js", "w").write("window.__I18N=" + json.dumps(d, ensure_ascii=False, separators=(",", ":")) + ";\n")
    print(lang, len(d), os.path.getsize(f"{ROOT}/i18n/{lang}.js"))
