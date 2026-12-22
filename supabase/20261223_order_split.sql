-- 12-23 7-11 自動拆單：同批訂單以 splitOf（第一張的編號）串起來
alter table public.orders add column if not exists "splitOf" text default '';
