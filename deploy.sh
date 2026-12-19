#!/bin/zsh
# 部署：蓋上新的 build 編號（頁面靠它判斷要不要自動換新版）→ commit → push
set -e
cd "${0:A:h}"
b=$(date +%Y%m%d%H%M)
sed -i '' -E "s/<meta name=\"build\" content=\"[0-9]+\">/<meta name=\"build\" content=\"$b\">/" lipo.html shop.html admin.html policy.html
# 共用 js 也換版本號，避免手機拿到舊的 shop-core.js
sed -i '' -E "s/(shop-core|tw-zip|track|i18n)\.js\?v=[0-9]+/\1.js?v=$b/g" shop.html admin.html lipo.html policy.html
# 12-19：首頁＝賣場（網址只要 pianyi.tw）。index.html 一律由 shop.html 複製，不要直接改 index.html
cp shop.html index.html
# CSP：重新計算 inline script 雜湊（必須在蓋完 build 號之後，build 號不在 script 裡所以順序其實無妨）
python3 tools/csp.py index.html shop.html admin.html lipo.html policy.html
# 後台上傳影片會由 Apps Script 直接 commit 到 media/，推之前先拉下來
git pull -q --rebase --autostash
git add -A
git commit -qm "${1:-更新}

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
git push -q
echo "build $b pushed"
