-- ===========================================================================
-- tw-deals schema v2：記錄爬蟲整理過哪些文章
--
-- 為什麼要有：新聞分類頁上的文章會掛好幾天，爬蟲每天跑都會看到同一批。
-- 沒記下來的話，同一篇每天都會再送一次 AI 整理，錢白花、也會重複寫入優惠
-- （重複的會被 content_hash 擋掉，但 AI 的錢已經花了）。
-- 只有爬蟲（service_role）會讀寫，前端用不到，所以 RLS 打開、不給 anon 任何 policy。
-- 可重複執行。
-- ===========================================================================

create table if not exists public.crawl_articles (
  url           text primary key,
  offers_found  integer not null default 0,
  crawled_at    timestamptz not null default now()
);

alter table public.crawl_articles enable row level security;
revoke all on public.crawl_articles from anon, authenticated;
