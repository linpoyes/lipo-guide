-- 12-22 提領紀錄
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

create or replace function public.rows_json(p_table text)
returns json language plpgsql stable security invoker set search_path = public as $$
declare r json;
begin
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','withdrawals','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes','posdays') then
    raise exception 'bad table %', p_table;
  end if;
  execute format('select coalesce(json_agg(t order by t._seq), ''[]''::json) from public.%I t', p_table) into r;
  return r;
end $$;

create or replace function public.truncate_table(p_table text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','withdrawals','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes','posdays') then
    raise exception 'bad table %', p_table;
  end if;
  execute format('truncate table public.%I restart identity', p_table);
end $$;
revoke all on function public.rows_json(text) from public, anon, authenticated;
grant execute on function public.rows_json(text) to service_role;
revoke all on function public.truncate_table(text) from public, anon, authenticated;
grant execute on function public.truncate_table(text) to service_role;
notify pgrst, 'reload schema';
