-- 赤貧軍團賣場 Supabase 結構（由 supabase/gen_schema.py 產生，不要手改；改欄位請改產生器再重跑）
-- 每張表都有 _seq（插入順序＝試算表列順序，rows_ 依此排序）；沒有自然主鍵的表（traffic／logilog／audit）以 _seq 為主鍵。
-- RLS 全開＋FORCE，每張表一條 restrictive「deny_client」policy（anon／authenticated 一律 false）；只有 service_role（Apps Script，BYPASSRLS）能存取。
-- 對外只開：catalog_snapshot 的 list／reviews 兩列（型錄快照，唯讀）。2026-12-03 安全審查：shop_products 檢視已移除（security definer、沒有程式在用）。

create table if not exists public.products (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "name" text default '',
  "category" text default '',
  "price" numeric,
  "listPrice" numeric,
  "desc" text default '',
  "images" json,
  "tiers" json,
  "stock" numeric,
  "active" text default '',
  "hot" text default '',
  "sort" numeric,
  "updatedAt" text default '',
  "cvsOk" text default '',
  "brand" text default '',
  "supplier" text default '',
  "commission" numeric,
  "preorder" text default '',
  "cvsPer" numeric,
  "cvsBig" text default '',
  "homePer" numeric,
  "dims" text default '',
  "weight" numeric,
  "cost" numeric,
  "splitMode" text default '',
  "costBy" text default '',
  "group" text default '',
  "groupLabel" text default '',
  "salePrice" numeric,
  "saleStart" text default '',
  "saleEnd" text default '',
  "related" text default '',
  "preorderOpen" text default '',
  "preorderEta" text default '',
  "scale" text default '',
  "barcode" text default '',
  "storeOnly" text default '',
  "i18n" json,
  "kit" text default ''
);
create index if not exists products_active_idx on public.products ("active");
create index if not exists products_group_idx on public.products ("group");
create index if not exists products_barcode_idx on public.products ("barcode");
alter table public.products enable row level security;
alter table public.products force row level security;
revoke all on public.products from anon, authenticated, public;
drop policy if exists deny_client on public.products;
create policy deny_client on public.products as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.videos (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "title" text default '',
  "src" text default '',
  "poster" text default '',
  "productId" text default '',
  "active" text default '',
  "sort" numeric,
  "updatedAt" text default '',
  "kind" text default ''
);
alter table public.videos enable row level security;
alter table public.videos force row level security;
revoke all on public.videos from anon, authenticated, public;
drop policy if exists deny_client on public.videos;
create policy deny_client on public.videos as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.codes (
  "_seq" bigint generated always as identity unique,
  "code" text default '' primary key,
  "type" text default '',
  "value" numeric,
  "minSpend" numeric,
  "startAt" text default '',
  "endAt" text default '',
  "limit" numeric,
  "used" numeric,
  "active" text default '',
  "note" text default '',
  "member" text default ''
);
alter table public.codes enable row level security;
alter table public.codes force row level security;
revoke all on public.codes from anon, authenticated, public;
drop policy if exists deny_client on public.codes;
create policy deny_client on public.codes as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.orders (
  "_seq" bigint generated always as identity unique,
  "orderNo" text default '' primary key,
  "createdAt" text default '',
  "name" text default '',
  "phone" text default '',
  "line" text default '',
  "shipMethod" text default '',
  "address" text default '',
  "note" text default '',
  "items" json,
  "subtotal" numeric,
  "tierSaving" numeric,
  "code" text default '',
  "codeDiscount" numeric,
  "shipping" numeric,
  "total" numeric,
  "status" text default '',
  "payStatus" text default '',
  "clientId" text default '',
  "packages" numeric,
  "lineUid" text default '',
  "lineName" text default '',
  "payMethod" text default '',
  "ecpayNo" text default '',
  "payFee" numeric,
  "paidAt" text default '',
  "vaBank" text default '',
  "vaAccount" text default '',
  "vaExpire" text default '',
  "pointsUsed" numeric,
  "shipments" json,
  "restocked" text default '',
  "feeSrc" text default '',
  "payRef" text default '',
  "preHold" text default '',
  "preAt" text default '',
  "bundleDiscount" numeric,
  "refBy" text default '',
  "refAt" text default '',
  "refPts" numeric,
  "refNewPts" numeric,
  "invInfo" json,
  "invNo" text default '',
  "invDate" text default '',
  "invRand" text default '',
  "invState" text default '',
  "channel" text default '',
  "staff" text default '',
  "cashIn" numeric,
  "refOrder" text default '',
  "splitOf" text default '',
  "payAcct" text default '',
  "shipper" text default '',
  "tag" text default ''
);
create index if not exists orders_createdat_idx on public.orders ("createdAt");
create index if not exists orders_phone_idx on public.orders ("phone");
create index if not exists orders_clientid_idx on public.orders ("clientId");
create index if not exists orders_lineuid_idx on public.orders ("lineUid");
create index if not exists orders_status_idx on public.orders ("status");
create index if not exists orders_ecpayno_idx on public.orders ("ecpayNo");
create index if not exists orders_channel_idx on public.orders ("channel");
create index if not exists orders_reforder_idx on public.orders ("refOrder");
alter table public.orders enable row level security;
alter table public.orders force row level security;
revoke all on public.orders from anon, authenticated, public;
drop policy if exists deny_client on public.orders;
create policy deny_client on public.orders as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.settings (
  "_seq" bigint generated always as identity unique,
  "key" text default '' primary key,
  "value" text default ''
);
alter table public.settings enable row level security;
alter table public.settings force row level security;
revoke all on public.settings from anon, authenticated, public;
drop policy if exists deny_client on public.settings;
create policy deny_client on public.settings as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.traffic (
  "_seq" bigint generated always as identity primary key,
  "ts" text default '',
  "vid" text default '',
  "sid" text default '',
  "type" text default '',
  "page" text default '',
  "pid" text default '',
  "q" text default '',
  "n" numeric,
  "src" text default '',
  "ref" text default '',
  "dev" text default '',
  "os" text default ''
);
create index if not exists traffic_ts_idx on public.traffic ("ts");
create index if not exists traffic_vid_idx on public.traffic ("vid");
alter table public.traffic enable row level security;
alter table public.traffic force row level security;
revoke all on public.traffic from anon, authenticated, public;
drop policy if exists deny_client on public.traffic;
create policy deny_client on public.traffic as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.linestats (
  "_seq" bigint generated always as identity unique,
  "date" text default '' primary key,
  "followers" numeric,
  "reach" numeric,
  "blocks" numeric,
  "delivery" json
);
alter table public.linestats enable row level security;
alter table public.linestats force row level security;
revoke all on public.linestats from anon, authenticated, public;
drop policy if exists deny_client on public.linestats;
create policy deny_client on public.linestats as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.fbstats (
  "_seq" bigint generated always as identity unique,
  "date" text default '' primary key,
  "follows" numeric,
  "newFollows" numeric,
  "reach" numeric,
  "views" numeric,
  "engage" numeric,
  "pageViews" numeric
);
alter table public.fbstats enable row level security;
alter table public.fbstats force row level security;
revoke all on public.fbstats from anon, authenticated, public;
drop policy if exists deny_client on public.fbstats;
create policy deny_client on public.fbstats as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.fbposts (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "at" text default '',
  "msg" text default '',
  "pic" text default '',
  "url" text default '',
  "reach" numeric,
  "views" numeric,
  "clicks" numeric,
  "reacts" numeric,
  "upd" text default ''
);
alter table public.fbposts enable row level security;
alter table public.fbposts force row level security;
revoke all on public.fbposts from anon, authenticated, public;
drop policy if exists deny_client on public.fbposts;
create policy deny_client on public.fbposts as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.members (
  "_seq" bigint generated always as identity unique,
  "uid" text default '' primary key,
  "name" text default '',
  "pic" text default '',
  "friend" text default '',
  "firstAt" text default '',
  "lastAt" text default '',
  "logins" numeric,
  "birthday" text default ''
);
create index if not exists members_firstat_idx on public.members ("firstAt");
alter table public.members enable row level security;
alter table public.members force row level security;
revoke all on public.members from anon, authenticated, public;
drop policy if exists deny_client on public.members;
create policy deny_client on public.members as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.expenses (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "date" text default '',
  "item" text default '',
  "amount" numeric,
  "note" text default '',
  "scope" text default '',
  "payer" text default ''
);
alter table public.expenses enable row level security;
alter table public.expenses force row level security;
revoke all on public.expenses from anon, authenticated, public;
drop policy if exists deny_client on public.expenses;
create policy deny_client on public.expenses as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.withdrawals (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "date" text default '',
  "book" text default '',
  "who" text default '',
  "amount" numeric,
  "method" text default '',
  "note" text default '',
  "user" text default '',
  "at" text default ''
);
alter table public.withdrawals enable row level security;
alter table public.withdrawals force row level security;
revoke all on public.withdrawals from anon, authenticated, public;
drop policy if exists deny_client on public.withdrawals;
create policy deny_client on public.withdrawals as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.devices (
  "_seq" bigint generated always as identity unique,
  "token" text default '' primary key,
  "user" text default '',
  "kinds" text default '',
  "at" text default '',
  "lastAt" text default ''
);
alter table public.devices enable row level security;
alter table public.devices force row level security;
revoke all on public.devices from anon, authenticated, public;
drop policy if exists deny_client on public.devices;
create policy deny_client on public.devices as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.purchases (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "date" text default '',
  "vendor" text default '',
  "item" text default '',
  "productId" text default '',
  "qty" numeric,
  "unitCost" numeric,
  "arrivals" json,
  "note" text default '',
  "updatedAt" text default '',
  "poNo" text default '',
  "book" text default '',
  "pay" text default ''
);
alter table public.purchases enable row level security;
alter table public.purchases force row level security;
revoke all on public.purchases from anon, authenticated, public;
drop policy if exists deny_client on public.purchases;
create policy deny_client on public.purchases as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.logilog (
  "_seq" bigint generated always as identity primary key,
  "ts" text default '',
  "orderNo" text default '',
  "id" text default '',
  "code" text default '',
  "msg" text default ''
);
create index if not exists logilog_orderno_idx on public.logilog ("orderNo");
alter table public.logilog enable row level security;
alter table public.logilog force row level security;
revoke all on public.logilog from anon, authenticated, public;
drop policy if exists deny_client on public.logilog;
create policy deny_client on public.logilog as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.audit (
  "_seq" bigint generated always as identity primary key,
  "ts" text default '',
  "user" text default '',
  "role" text default '',
  "action" text default '',
  "detail" text default '',
  "target" text default ''
);
create index if not exists audit_ts_idx on public.audit ("ts");
alter table public.audit enable row level security;
alter table public.audit force row level security;
revoke all on public.audit from anon, authenticated, public;
drop policy if exists deny_client on public.audit;
create policy deny_client on public.audit as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.restock (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "productId" text default '',
  "uid" text default '',
  "name" text default '',
  "at" text default '',
  "notifiedAt" text default ''
);
create index if not exists restock_productid_idx on public.restock ("productId");
create index if not exists restock_uid_idx on public.restock ("uid");
alter table public.restock enable row level security;
alter table public.restock force row level security;
revoke all on public.restock from anon, authenticated, public;
drop policy if exists deny_client on public.restock;
create policy deny_client on public.restock as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.carts (
  "_seq" bigint generated always as identity unique,
  "uid" text default '' primary key,
  "items" json,
  "at" text default '',
  "remindedAt" text default ''
);
alter table public.carts enable row level security;
alter table public.carts force row level security;
revoke all on public.carts from anon, authenticated, public;
drop policy if exists deny_client on public.carts;
create policy deny_client on public.carts as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.reviews (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "orderNo" text default '',
  "productId" text default '',
  "uid" text default '',
  "name" text default '',
  "stars" numeric,
  "text" text default '',
  "at" text default '',
  "hidden" text default '',
  "reply" text default ''
);
create index if not exists reviews_productid_idx on public.reviews ("productId");
create index if not exists reviews_orderno_idx on public.reviews ("orderNo");
alter table public.reviews enable row level security;
alter table public.reviews force row level security;
revoke all on public.reviews from anon, authenticated, public;
drop policy if exists deny_client on public.reviews;
create policy deny_client on public.reviews as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.pushes (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "at" text default '',
  "by" text default '',
  "segment" text default '',
  "count" numeric,
  "text" text default ''
);
alter table public.pushes enable row level security;
alter table public.pushes force row level security;
revoke all on public.pushes from anon, authenticated, public;
drop policy if exists deny_client on public.pushes;
create policy deny_client on public.pushes as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.invmoves (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "at" text default '',
  "productId" text default '',
  "name" text default '',
  "delta" numeric,
  "after" numeric,
  "type" text default '',
  "ref" text default '',
  "note" text default '',
  "user" text default ''
);
create index if not exists invmoves_productid_idx on public.invmoves ("productId");
create index if not exists invmoves_at_idx on public.invmoves ("at");
alter table public.invmoves enable row level security;
alter table public.invmoves force row level security;
revoke all on public.invmoves from anon, authenticated, public;
drop policy if exists deny_client on public.invmoves;
create policy deny_client on public.invmoves as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.stocktakes (
  "_seq" bigint generated always as identity unique,
  "id" text default '' primary key,
  "at" text default '',
  "status" text default '',
  "scope" text default '',
  "user" text default '',
  "note" text default '',
  "lines" json,
  "doneAt" text default '',
  "doneBy" text default ''
);
alter table public.stocktakes enable row level security;
alter table public.stocktakes force row level security;
revoke all on public.stocktakes from anon, authenticated, public;
drop policy if exists deny_client on public.stocktakes;
create policy deny_client on public.stocktakes as restrictive for all to anon, authenticated using (false) with check (false);

create table if not exists public.posdays (
  "_seq" bigint generated always as identity unique,
  "date" text default '' primary key,
  "float" numeric,
  "cashNet" numeric,
  "mobileNet" numeric,
  "count" numeric,
  "expected" numeric,
  "counted" numeric,
  "diff" numeric,
  "note" text default '',
  "user" text default '',
  "at" text default ''
);
alter table public.posdays enable row level security;
alter table public.posdays force row level security;
revoke all on public.posdays from anon, authenticated, public;
drop policy if exists deny_client on public.posdays;
create policy deny_client on public.posdays as restrictive for all to anon, authenticated using (false) with check (false);

-- 型錄快照：Apps Script 在後台寫入／下單／排程時把 catalog_() 的結果整包寫進來，賣場直接向 Supabase 讀（不經 Apps Script 冷啟動）。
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
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','withdrawals','devices','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes','posdays') then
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
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','withdrawals','devices','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes','posdays') then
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
