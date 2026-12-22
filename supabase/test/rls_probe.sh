#!/bin/zsh
# 用公開金鑰（shop-core.js 同一把）對每張表、檢視、RPC、寫入、Auth 打一輪：只有 catalog_snapshot 的 list／reviews 可讀，其餘全擋。
# 用法：zsh supabase/test/rls_probe.sh   （不需要任何秘密）
U=https://flbeejzexavjescmonlr.supabase.co; PK=sb_publishable_pbrbuuIN3voI3yRkV-Ixhg_vuzsM5nR
H=(-H "apikey: $PK" -H "Authorization: Bearer $PK")
bad=0; ok(){ printf "%-46s %s\n" "$1" "$2"; }
for t in products videos codes orders settings traffic linestats fbstats fbposts members expenses withdrawals devices purchases logilog audit restock carts reviews pushes invmoves stocktakes posdays shop_products; do  # 12-11 確認：資料庫 22 張表都在這份清單（catalog_snapshot 另外測）
  c=$(curl -s -o /tmp/.rp -w "%{http_code}" $H "$U/rest/v1/$t?select=*&limit=1"); b=$(head -c 60 /tmp/.rp)
  if [ "$c" = 200 ] && [ "$b" != "[]" ]; then bad=$((bad+1)); ok "讀 $t" "✗ $c $b"; else ok "讀 $t" "擋 $c"; fi
  c=$(curl -s -o /dev/null -w "%{http_code}" $H -H "Content-Type: application/json" -X POST -d '{}' "$U/rest/v1/$t"); [[ "$c" = 2* ]] && { bad=$((bad+1)); ok "寫 $t" "✗ $c"; } || ok "寫 $t" "擋 $c"
  c=$(curl -s -o /dev/null -w "%{http_code}" $H -H "Content-Type: application/json" -X PATCH -d '{}' "$U/rest/v1/$t?_seq=gt.0"); [[ "$c" = 2* ]] && { bad=$((bad+1)); ok "改 $t" "✗ $c"; } || ok "改 $t" "擋 $c"
  c=$(curl -s -o /dev/null -w "%{http_code}" $H -X DELETE "$U/rest/v1/$t?_seq=gt.0"); [[ "$c" = 2* ]] && { bad=$((bad+1)); ok "刪 $t" "✗ $c"; } || ok "刪 $t" "擋 $c"
done
c=$(curl -s -o /tmp/.rp -w "%{http_code}" $H "$U/rest/v1/catalog_snapshot?select=id"); ok "讀 catalog_snapshot（應只有 list／reviews）" "$c $(cat /tmp/.rp | head -c 80)"
grep -q stg_ /tmp/.rp && bad=$((bad+1))
for m in POST PATCH DELETE; do c=$(curl -s -o /dev/null -w "%{http_code}" $H -H "Content-Type: application/json" -X $m -d '{"id":"x","body":{}}' "$U/rest/v1/catalog_snapshot?id=eq.list"); [[ "$c" = 2* ]] && [ "$m" != DELETE ] && { bad=$((bad+1)); ok "$m catalog_snapshot" "✗ $c"; } || ok "$m catalog_snapshot" "$c"; done
c=$(curl -s -o /tmp/.rp -w "%{http_code}" $H "$U/rest/v1/catalog_snapshot?select=id,built_at&id=eq.list"); ok "快照 list 仍可讀" "$c"
for f in rows_json table_counts traffic_window traffic_first_seen truncate_table; do
  c=$(curl -s -o /dev/null -w "%{http_code}" $H -H "Content-Type: application/json" -X POST -d '{"p_table":"orders","p_from":"2000"}' "$U/rest/v1/rpc/$f"); [[ "$c" = 2* ]] && { bad=$((bad+1)); ok "RPC $f" "✗ $c"; } || ok "RPC $f" "擋 $c"
done
c=$(curl -s -o /dev/null -w "%{http_code}" -H "apikey: $PK" -H "Content-Profile: graphql_public" "$U/rest/v1/"); ok "graphql_public schema" "$c"
c=$(curl -s -o /dev/null -w "%{http_code}" -H "apikey: $PK" -H "Accept-Profile: storage" "$U/rest/v1/objects?select=*"); ok "storage schema 經 REST" "$c"
c=$(curl -s -o /tmp/.rp -w "%{http_code}" -H "apikey: $PK" "$U/storage/v1/bucket"); ok "storage 列 bucket" "$c $(head -c 60 /tmp/.rp)"
c=$(curl -s -o /tmp/.rp -w "%{http_code}" -H "apikey: $PK" -H "Content-Type: application/json" -X POST -d '{"email":"probe-'$RANDOM'@example.com","password":"Pr0be-pass-123456"}' "$U/auth/v1/signup"); ok "Auth 註冊" "$c $(head -c 80 /tmp/.rp)"
[[ "$c" = 2* ]] && bad=$((bad+1))
c=$(curl -s -o /dev/null -w "%{http_code}" -H "apikey: $PK" -H "Content-Type: application/json" -X POST -d '{}' "$U/auth/v1/signup?anonymous=true"); ok "Auth 匿名登入" "$c"
c=$(curl -s -o /dev/null -w "%{http_code}" -H "apikey: $PK" "$U/rest/v1/"); ok "OpenAPI 結構描述（公開金鑰）" "$c"
echo "FAIL=$bad"
