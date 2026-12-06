alter table public.products add column if not exists "barcode" text default '';
alter table public.products add column if not exists "storeOnly" text default '';
create index if not exists products_barcode_idx on public.products ("barcode");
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
create or replace function public.rows_json(p_table text)
returns json language plpgsql stable security invoker set search_path = public as $$
declare r json;
begin
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes') then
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
  if p_table not in ('products','videos','codes','orders','settings','traffic','linestats','fbstats','fbposts','members','expenses','purchases','logilog','audit','restock','carts','reviews','pushes','invmoves','stocktakes') then
    raise exception 'bad table %', p_table;
  end if;
  execute format('truncate table public.%I restart identity', p_table);
end $$;
revoke all on function public.truncate_table(text) from public, anon, authenticated;
grant execute on function public.truncate_table(text) to service_role;
revoke all on all sequences in schema public from anon, authenticated, public;
revoke all on all functions in schema public from anon, authenticated, public;
grant execute on all functions in schema public to service_role;
