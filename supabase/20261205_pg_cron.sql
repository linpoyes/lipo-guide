-- 2026-12-05：GitHub Actions 排程實際一天只跑 1–2 次（免費帳號被節流）→ 改由 Supabase pg_cron 每 30 分鐘呼叫後端 ?action=cron（GitHub 留著當備援；後端 15 分鐘內只跑一次）
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('shop-cron', '7,37 * * * *', $$select net.http_get(url := 'https://script.google.com/macros/s/AKfycbxtUHvT661QSFsB8ACP0QSMq-8PCR9GIxFzXRFzArl4vswAy2YBd5ZbaSIrfGtcKls/exec?action=cron', timeout_milliseconds := 120000)$$);
-- 安全：一般訪客／登入者不可用資料庫對外連線（排程以 postgres 身分執行，不受影響）
revoke all on all functions in schema net from anon, authenticated, public;
revoke usage on schema net from anon, authenticated, public;
alter default privileges in schema net revoke all on functions from anon, authenticated, public;
-- 查執行紀錄：select * from cron.job_run_details order by start_time desc limit 5;  回應：select * from net._http_response order by id desc limit 5;
