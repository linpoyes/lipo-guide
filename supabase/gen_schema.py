# 由同一份欄位定義產生：supabase/schema.sql（建表、索引、RLS、公開檢視）與 Db.gs 用的欄位型別表（DB_TYPES）。
# 欄位名稱與順序＝Code.gs 的 SHEETS（一欄都不改名，程式碼照舊用 r.orderNo 這種駝峰名）。
# 型別：t＝text（預設；時間也用 text，因為程式一律用「yyyy-MM-dd HH:mm(:ss)」字串比較，換 timestamptz 反而要改格式）
#       n＝numeric（金額、數量；寫入時 "" → null，讀出時 null → ""）
#       j＝json（試算表裡存 JSON 字串的欄位；用 json 不用 jsonb，才會保留原本的鍵順序，讀回 JSON.stringify 跟原字串一致）
# 用法：python3 supabase/gen_schema.py  → 覆寫 supabase/schema.sql，並印出 DB_TYPES（貼進 gas/Db.gs）
import json, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
T = {
  "products": ("id", "id name category price:n listPrice:n desc images:j tiers:j stock:n active hot sort:n updatedAt cvsOk brand supplier commission:n preorder cvsPer:n cvsBig homePer:n dims weight:n cost:n splitMode costBy group groupLabel salePrice:n saleStart saleEnd related preorderOpen preorderEta scale barcode storeOnly i18n:j kit"),
  "videos":   ("id", "id title src poster productId active sort:n updatedAt kind"),
  "codes":    ("code", "code type value:n minSpend:n startAt endAt limit:n used:n active note member"),
  "orders":   ("orderNo", "orderNo createdAt name phone line shipMethod address note items:j subtotal:n tierSaving:n code codeDiscount:n shipping:n total:n status payStatus clientId packages:n lineUid lineName payMethod ecpayNo payFee:n paidAt vaBank vaAccount vaExpire pointsUsed:n shipments:j restocked feeSrc payRef preHold preAt bundleDiscount:n refBy refAt refPts:n refNewPts:n invInfo:j invNo invDate invRand invState channel staff cashIn:n refOrder splitOf payAcct shipper tag modBy"),
  "settings": ("key", "key value"),
  "traffic":  (None, "ts vid sid type page pid q n:n src ref dev os"),
  "linestats": ("date", "date followers:n reach:n blocks:n delivery:j"),
  "fbstats":  ("date", "date follows:n newFollows:n reach:n views:n engage:n pageViews:n"),
  "fbposts":  ("id", "id at msg pic url reach:n views:n clicks:n reacts:n upd"),
  "members":  ("uid", "uid name pic friend firstAt lastAt logins:n birthday"),
  "expenses": ("id", "id date item amount:n note scope payer cat"),
  "withdrawals": ("id", "id date book who amount:n method note user at"),
  "devices": ("token", "token user kinds at lastAt"),
  "purchases": ("id", "id date vendor item productId qty:n unitCost:n arrivals:j note updatedAt poNo book pay"),
  "logilog":  (None, "ts orderNo id code msg"),
  "audit":    (None, "ts user role action detail target"),
  "restock":  ("id", "id productId uid name at notifiedAt kind"),
  "carts":    ("uid", "uid items:j at remindedAt"),
  "reviews":  ("id", "id orderNo productId uid name stars:n text at hidden reply"),
  "pushes":   ("id", "id at by segment count:n text"),
  "invmoves": ("id", "id at productId name delta:n after:n type ref note user"),
  "stocktakes": ("id", "id at status scope user note lines:j doneAt doneBy"),
  "posdays": ("date", "date float:n cashNet:n mobileNet:n count:n expected:n counted:n diff:n note user at"),
}
# 查詢用索引（主鍵自動有索引）
IDX = {
  "orders": ["createdAt", "phone", "clientId", "lineUid", "status", "ecpayNo", "channel", "refOrder"],
  "products": ["active", "group", "barcode"],
  "invmoves": ["productId", "at"],
  "traffic": ["ts", "vid"],
  "members": ["firstAt"],
  "reviews": ["productId", "orderNo"],
  "restock": ["productId", "uid"],
  "audit": ["ts"],
  "logilog": ["orderNo"],
}
SQLT = {"t": "text", "n": "numeric", "j": "json"}
q = lambda c: '"%s"' % c

def cols(spec):
    out = []
    for x in spec.split():
        n, _, t = x.partition(":")
        out.append((n, t or "t"))
    return out

sql = ["-- 赤貧軍團賣場 Supabase 結構（由 supabase/gen_schema.py 產生，不要手改；改欄位請改產生器再重跑）",
       "-- 每張表都有 _seq（插入順序＝試算表列順序，rows_ 依此排序）；沒有自然主鍵的表（traffic／logilog／audit）以 _seq 為主鍵。",
       "-- RLS 全開＋FORCE，每張表一條 restrictive「deny_client」policy（anon／authenticated 一律 false）；只有 service_role（Apps Script，BYPASSRLS）能存取。",
       "-- 對外只開：catalog_snapshot 的 list／reviews 兩列（型錄快照，唯讀）。2026-12-03 安全審查：shop_products 檢視已移除（security definer、沒有程式在用）。", ""]
for t, (pk, spec) in T.items():
    cs = cols(spec)
    lines = ['  "_seq" bigint generated always as identity' + (" primary key" if pk is None else " unique")]
    for n, ty in cs:
        d = " default ''" if ty == "t" else ""
        lines.append("  %s %s%s%s" % (q(n), SQLT[ty], d, " primary key" if n == pk else ""))
    sql.append("create table if not exists public.%s (\n%s\n);" % (t, ",\n".join(lines)))
    for c in IDX.get(t, []):
        sql.append('create index if not exists %s_%s_idx on public.%s (%s);' % (t, c.lower(), t, q(c)))
    sql.append("alter table public.%s enable row level security;" % t)
    sql.append("alter table public.%s force row level security;" % t)
    sql.append("revoke all on public.%s from anon, authenticated, public;" % t)
    sql.append("drop policy if exists deny_client on public.%s;" % t)
    sql.append("create policy deny_client on public.%s as restrictive for all to anon, authenticated using (false) with check (false);" % t)
    sql.append("")

sql.append("""-- 型錄快照：Apps Script 在後台寫入／下單／排程時把 catalog_() 的結果整包寫進來，賣場直接向 Supabase 讀（不經 Apps Script 冷啟動）。
-- id：list＝正式、stg_list＝測試部署；reviews／stg_reviews＝評價（評價多時才拆出來）。
create table if not exists public.catalog_snapshot (
  id text primary key,
  body json not null,
  built_at timestamptz not null default now(),
  build_ms integer,
  dirty boolean not null default false
);
alter table public.catalog_snapshot enable row level security;
alter table public.catalog_snapshot force row level security;
revoke all on public.catalog_snapshot from anon, authenticated, public;
grant select on public.catalog_snapshot to anon;
drop policy if exists catalog_snapshot_public on public.catalog_snapshot;
create policy catalog_snapshot_public on public.catalog_snapshot for select to anon using (id in ('list', 'reviews'));  -- 測試部署已刪（12-03 切換），stg_ 列不再公開

-- （舊的 shop_products 公開檢視已於 2026-12-03 安全審查移除：security definer 會繞過 RLS，且沒有任何程式在用）
drop view if exists public.shop_products;

-- 儀表板「新訪客」：每個訪客第一次出現的時間（只回傳第一次出現在 p_from 之後的，資料量小）
create or replace function public.traffic_first_seen(p_from text)
returns table(vid text, first_ts text) language sql stable security invoker set search_path = public as $$
  select t.vid, min(t.ts) from public.traffic t group by t.vid having min(t.ts) >= p_from
$$;
revoke all on function public.traffic_first_seen(text) from public, anon, authenticated;
grant execute on function public.traffic_first_seen(text) to service_role;

-- Apps Script 一次讀整張表（json_agg 單一回應，不受 PostgREST 每次 1000 列上限、不必分頁）
create or replace function public.rows_json(p_table text)
returns json language plpgsql stable security invoker set search_path = public as $$
declare r json;
begin
  if p_table not in (__TABLES__) then
    raise exception 'bad table %', p_table;
  end if;
  execute format('select coalesce(json_agg(t order by t._seq), ''[]''::json) from public.%I t', p_table) into r;
  return r;
end $$;
revoke all on function public.rows_json(text) from public, anon, authenticated;
grant execute on function public.rows_json(text) to service_role;

-- 儀表板流量：p_from 之後的事件（依寫入順序）＋總筆數＋第一次出現在 p_from 之後的訪客，一次回傳
create or replace function public.traffic_window(p_from text)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'total', (select count(*) from public.traffic),
    'ev', (select coalesce(json_agg(json_build_array(ts, vid, sid, type, page, pid, q, n, src, ref, dev, os) order by _seq), '[]'::json) from public.traffic where ts >= p_from),
    'first', (select coalesce(json_object_agg(vid, f), '{}'::json) from (select vid, min(ts) f from public.traffic group by vid having min(ts) >= p_from) x))
$$;
revoke all on function public.traffic_window(text) from public, anon, authenticated;
grant execute on function public.traffic_window(text) to service_role;

-- 遷移與對帳用：每張表的筆數
create or replace function public.table_counts()
returns json language sql stable security invoker set search_path = public as $$
  select json_object_agg(t, n) from (
    select 'products' t, count(*) n from products union all select 'videos', count(*) from videos union all
    select 'codes', count(*) from codes union all select 'orders', count(*) from orders union all
    select 'settings', count(*) from settings union all select 'traffic', count(*) from traffic union all
    select 'linestats', count(*) from linestats union all select 'fbstats', count(*) from fbstats union all
    select 'fbposts', count(*) from fbposts union all select 'members', count(*) from members union all
    select 'expenses', count(*) from expenses union all select 'purchases', count(*) from purchases union all
    select 'logilog', count(*) from logilog union all select 'audit', count(*) from audit union all
    select 'restock', count(*) from restock union all select 'carts', count(*) from carts union all
    select 'reviews', count(*) from reviews union all select 'pushes', count(*) from pushes) x
$$;
revoke all on function public.table_counts() from public, anon, authenticated;
grant execute on function public.table_counts() to service_role;

-- 整表清空（遷移 replace 模式用；identity 一併重設，_seq 會照試算表順序重新編號）。
-- security definer：重設 identity 要序列擁有者權限；只授權給 service_role，表名白名單。
create or replace function public.truncate_table(p_table text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_table not in (__TABLES__) then
    raise exception 'bad table %', p_table;
  end if;
  execute format('truncate table public.%I restart identity', p_table);
end $$;
revoke all on function public.truncate_table(text) from public, anon, authenticated;
grant execute on function public.truncate_table(text) to service_role;

-- 預設權限：之後新建的表也不給 anon／authenticated（Supabase 預設會給）
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
-- 既有的 identity 序列與函式也收回（Supabase 建表時序列預設給 anon／authenticated USAGE/SELECT/UPDATE；12-03 安全審查發現）
revoke all on all sequences in schema public from anon, authenticated, public;
revoke all on all functions in schema public from anon, authenticated, public;
grant execute on all functions in schema public to service_role;
""")
# 表名白名單（rows_json／truncate_table）由 T 自動產生（12-06：原本寫死，新表會讀不到）
TABLES = ",".join("'%s'" % t for t in T)
open(os.path.join(HERE, "schema.sql"), "w").write("\n".join(sql).replace("__TABLES__", TABLES))
types = {t: {n: ty for n, ty in cols(spec) if ty != "t"} for t, (pk, spec) in T.items()}
keys = {t: pk for t, (pk, spec) in T.items()}
print("const DB_TYPES = " + json.dumps(types, separators=(",", ":")) + ";")
print("const DB_KEYS = " + json.dumps(keys, separators=(",", ":")) + ";")
