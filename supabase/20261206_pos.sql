alter table public.orders add column if not exists "channel" text default '';
alter table public.orders add column if not exists "staff" text default '';
alter table public.orders add column if not exists "cashIn" numeric;
alter table public.orders add column if not exists "refOrder" text default '';
create index if not exists orders_channel_idx on public.orders ("channel");
create index if not exists orders_reforder_idx on public.orders ("refOrder");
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
create or replace function public.rows_json(p_table text)
returns json language plpgsql stable security invoker set search_path = public as $$
declare r json;
begin
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes','posdays') then
    raise exception 'bad table %', p_table;
  end if;
  execute format('select coalesce(json_agg(t order by t._seq), ''[]''::json) from public.%I t', p_table) into r;
  return r;
end $$;
revoke all on function public.rows_json(text) from public, anon, authenticated;
grant execute on function public.rows_json(text) to service_role;
create or replace function public.truncate_table(p_table text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes','posdays') then
    raise exception 'bad table %', p_table;
  end if;
  execute format('truncate table public.%I restart identity', p_table);
end $$;
revoke all on function public.truncate_table(text) from public, anon, authenticated;
grant execute on function public.truncate_table(text) to service_role;
revoke all on all sequences in schema public from anon, authenticated, public;
revoke all on all functions in schema public from anon, authenticated, public;
grant execute on all functions in schema public to service_role;