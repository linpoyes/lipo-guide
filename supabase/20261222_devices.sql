-- 12-22 App 推播裝置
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

create or replace function public.truncate_table(p_table text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','withdrawals','devices','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes','posdays') then
    raise exception 'bad table %', p_table;
  end if;
  execute format('truncate table public.%I restart identity', p_table);
end $$;
revoke all on function public.rows_json(text) from public, anon, authenticated;
grant execute on function public.rows_json(text) to service_role;
revoke all on function public.truncate_table(text) from public, anon, authenticated;
grant execute on function public.truncate_table(text) to service_role;
notify pgrst, 'reload schema';
