# 多國語言（2026-12-09）：從 shop.html／shop-core.js／index.html／policy.html 抽出所有會顯示的中文片段
# 片段＝HTML 文字、屬性（placeholder/aria-label/title/alt）、JS 字串與樣板字串（以 ${…}、標籤切開）裡含中文的部分
import re, json, sys, os
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CJK = re.compile(r'[㐀-鿿]')
def clean(s):
    s = re.sub(r'<style[\s\S]*?</style>', '', s)
    s = re.sub(r'<script type="application/ld\+json">[\s\S]*?</script>', '', s)
    s = re.sub(r'<!--[\s\S]*?-->', '', s)
    s = re.sub(r'/\*[\s\S]*?\*/', '', s)
    s = re.sub(r'(?m)(^|[^:"\'`\\])//[^\n]*', r'\1', s)       # 註解（避開 https://）
    s = re.sub(r'console\.\w+\([^)]*\)', '', s)
    return s
out = set()
for f in ["shop.html", "shop-core.js", "index.html", "policy.html"]:
    s = clean(open(os.path.join(ROOT, f)).read())
    s = re.sub(r'\$\{[^{}]*(\{[^{}]*\}[^{}]*)*\}', '\x00', s)  # 樣板插值
    for piece in re.split(r'<[^<>]*>|\x00|["\'`]|\\n', s):
        for seg in re.split(r'\s{2,}|\n', piece):
            seg = seg.strip(" \t:：,，;；()（）")
            if CJK.search(seg) and len(seg) <= 400 and not re.search(r'[=+{}\[\]]|=>|\|\||&&|\.test\(|\.replace\(', seg):
                out.add(seg)
json.dump(sorted(out), open(os.path.join(ROOT, "tools/i18n/static.json"), "w"), ensure_ascii=False, indent=0)
print(len(out))
