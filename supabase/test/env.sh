# source supabase/test/env.sh → 匯出 SUPABASE_URL／SUPABASE_SERVICE_KEY／SUPABASE_ANON_KEY（從 Supabase 管理 API 現取，不寫進檔案）
REF=flbeejzexavjescmonlr
_T=$(security find-generic-password -s "Supabase CLI" -w)
_K=$(curl -s -H "Authorization: Bearer $_T" "https://api.supabase.com/v1/projects/$REF/api-keys?reveal=true")
export SUPABASE_URL="https://$REF.supabase.co"
export SUPABASE_SERVICE_KEY=$(printf '%s' "$_K" | python3 -c "import json,sys;print([k['api_key'] for k in json.load(sys.stdin) if k['type']=='secret'][0])")
export SUPABASE_ANON_KEY=$(printf '%s' "$_K" | python3 -c "import json,sys;print([k['api_key'] for k in json.load(sys.stdin) if k['type']=='publishable'][0])")
unset _T _K
