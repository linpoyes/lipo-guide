-- 2026-12-03 安全審查：RLS／權限強化（已套用到正式 flbeejzexavjescmonlr；schema.sql 由 gen_schema.py 同步產生相同內容）
-- 1) 每張業務表：RLS ENABLE＋FORCE、收回 anon／authenticated／PUBLIC 全部權限、加 restrictive deny_client policy（顧問 rls_enabled_no_policy 的修法，明示「客戶端一律拒絕」）
-- 2) 移除 shop_products（security definer 檢視＝顧問 ERROR security_definer_view；沒有任何程式在用，公開型錄只走 catalog_snapshot）
-- 3) catalog_snapshot：只公開 list／reviews 兩列（測試部署已刪，stg_ 列不再公開）
-- 4) identity 序列原本 anon／authenticated 有 USAGE/SELECT/UPDATE → 收回；函式一律只給 service_role
-- 5) 預設權限：之後 postgres 建立的表／序列／函式也不給 anon／authenticated／PUBLIC
-- 回退：本檔都是收權限，沒有資料異動；Apps Script 用 service_role（BYPASSRLS）不受影響。
begin;
drop view if exists public.shop_products;
do $$ declare t text; begin
  foreach t in array array['products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','purchases','logilog','audit','restock','carts','reviews','pushes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('drop policy if exists deny_client on public.%I', t);
    execute format('create policy deny_client on public.%I as restrictive for all to anon, authenticated using (false) with check (false)', t);
  end loop;
end $$;
alter table public.catalog_snapshot force row level security;
revoke all on public.catalog_snapshot from anon, authenticated, public;
grant select on public.catalog_snapshot to anon;
drop policy if exists catalog_snapshot_public on public.catalog_snapshot;
create policy catalog_snapshot_public on public.catalog_snapshot for select to anon using (id in ('list', 'reviews'));
revoke all on all sequences in schema public from anon, authenticated, public;
revoke all on all functions in schema public from anon, authenticated, public;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated, public;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
commit;
