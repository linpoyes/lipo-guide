-- 12-23 營運費用記錄付款人
alter table public.expenses add column if not exists "payer" text default '';
