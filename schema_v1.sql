-- ===========================================================================
-- tw-deals schema v1：品牌、分店、優惠、自動過期
--
-- 為什麼不沿用壽星日的資料表：壽星日的優惠一年到頭不太變，一個品牌就一筆，
-- 所以分店（offer_stores）是掛在「優惠」底下。這個站的優惠有檔期，同一個品牌
-- 一年會換十幾檔活動；分店掛在優惠底下的話，每來一檔新活動就要重抓一次分店、
-- 重付一次 Google Places 的錢。所以拆成三張：
--   brands  品牌（麥當勞）
--   stores  分店，掛在品牌底下，抓一次用很久
--   offers  優惠，掛在品牌底下，有 starts_at / ends_at
-- 單點活動（市集、快閃店）沒有品牌分店，座標直接存在 offers.lat / lng。
--
-- 這支要能整支重貼（create ... if not exists / create or replace / drop ... if exists），
-- 跟壽星日的慣例一樣。
-- ===========================================================================

-- ---- 品牌 -----------------------------------------------------------------
create table if not exists public.brands (
  id          bigint generated always as identity primary key,
  name        text not null unique,
  category    text not null check (category in ('餐飲','超商')),   -- 第一批只收這兩類（2026-11-04 決定）
  aliases     text[] not null default '{}',   -- 爬蟲比對用：「7-ELEVEN」「小七」「統一超商」
  website     text,
  created_at  timestamptz not null default now()
);

-- ---- 分店 -----------------------------------------------------------------
create table if not exists public.stores (
  id          bigint generated always as identity primary key,
  brand_id    bigint not null references public.brands(id) on delete cascade,
  name        text not null,
  address     text,
  county      text,              -- 22 縣市之一，篩選用
  lat         double precision not null,
  lng         double precision not null,
  place_id    text unique,       -- Google Places 的 id，重抓時 upsert 用
  hidden      boolean not null default false,   -- 管理員手動藏掉（抓錯店）；重抓不會蓋掉
  fetched_at  timestamptz not null default now()
);
create index if not exists stores_brand_idx  on public.stores(brand_id);
create index if not exists stores_latlng_idx on public.stores(lat, lng);

-- ---- 優惠 -----------------------------------------------------------------
create table if not exists public.offers (
  id            bigint generated always as identity primary key,
  brand_id      bigint references public.brands(id) on delete set null,
  brand_name    text not null,          -- 冗存一份：爬蟲抓到的品牌還沒對上 brands 時也能顯示
  category      text not null check (category in ('餐飲','超商')),
  title         text not null,          -- 一句話：「大杯拿鐵第二杯半價」
  detail        text not null default '',
  deal_type     text not null default 'discount'
                check (deal_type in ('discount','spend_gift','bogo','gift','card_cashback','points')),
  payment_req   text not null default '',   -- 空字串＝不限付款方式；否則寫「限 LINE Pay」「限 OO 銀行信用卡」
  membership    text not null default '',   -- 空字串＝不用加會員
  starts_at     date,                   -- null＝已經開始
  ends_at       date,                   -- null＝沒寫結束日（常態），前端會標「結束日未公布」
  regions       text[] not null default '{全台}',
  venue_name    text,                   -- 單點活動用；品牌分店的優惠留空
  lat           double precision,
  lng           double precision,
  source_url    text,
  source_tier   smallint not null default 3 check (source_tier between 1 and 4),  -- 1 官方 2 媒體 3 部落格 4 社群
  status        text not null default 'pending'
                check (status in ('pending','approved','rejected','expired')),
  crawled_at    timestamptz,
  content_hash  text unique,            -- 爬蟲去重：品牌＋標題＋檔期正規化後的 hash，同一檔活動不會重複進來
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint offers_dates_ok check (starts_at is null or ends_at is null or starts_at <= ends_at)
);
create index if not exists offers_status_ends_idx on public.offers(status, ends_at);
create index if not exists offers_brand_idx       on public.offers(brand_id);

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

drop trigger if exists offers_touch on public.offers;
create trigger offers_touch before update on public.offers
  for each row execute function public.touch_updated_at();

-- ---- 前端讀的 view：已核可、還沒過期 ---------------------------------------
-- 「今天」一律用台灣時間算。Supabase 的資料庫時區是 UTC，直接用 current_date
-- 的話，台灣凌晨 0 點到 8 點之間會把「昨天就結束」的優惠多顯示 8 小時。
create or replace view public.offers_active
with (security_invoker = true) as
select o.id, o.brand_id, o.brand_name, o.category, o.title, o.detail, o.deal_type,
       o.payment_req, o.membership, o.starts_at, o.ends_at, o.regions,
       o.venue_name, o.lat, o.lng, o.source_url, o.source_tier, o.updated_at
from public.offers o
where o.status = 'approved'
  and (o.ends_at is null or o.ends_at >= (now() at time zone 'Asia/Taipei')::date);

-- ---- 權限 -----------------------------------------------------------------
-- 前端只用 anon key 讀；寫入一律走後端（爬蟲用 service_role，繞過 RLS）。
-- 投稿、回報那些要等 P4 登入功能做好才開。
alter table public.brands enable row level security;
alter table public.stores enable row level security;
alter table public.offers enable row level security;

drop policy if exists brands_read on public.brands;
create policy brands_read on public.brands for select using (true);

drop policy if exists stores_read on public.stores;
create policy stores_read on public.stores for select using (not hidden);

drop policy if exists offers_read on public.offers;
create policy offers_read on public.offers for select using (status = 'approved');

grant select on public.brands, public.stores, public.offers, public.offers_active to anon, authenticated;

-- ---- 自動過期 -------------------------------------------------------------
-- view 本來就會把過期的濾掉，這支是把狀態真的改成 expired：
-- 審核後台、爬蟲去重都看得到「這檔已經結束」，不用每次都重算日期。
create or replace function public.expire_offers() returns integer
language sql security definer set search_path = public as $$
  with x as (
    update public.offers set status = 'expired'
    where status = 'approved'
      and ends_at < (now() at time zone 'Asia/Taipei')::date
    returning 1
  ) select count(*)::int from x;
$$;
revoke all on function public.expire_offers() from public, anon, authenticated;

-- 每天台灣時間 00:05 跑一次（pg_cron 用 UTC：16:05 UTC = 隔天 00:05 台灣）。
-- Supabase 要先在 Dashboard → Database → Extensions 打開 pg_cron；
-- 沒開的話下面這段會略過，不會讓整支失敗。
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'tw-deals-expire';
    perform cron.schedule('tw-deals-expire', '5 16 * * *', 'select public.expire_offers()');
  else
    raise notice 'pg_cron 沒開，自動過期排程略過（view 照樣會濾掉過期的）';
  end if;
end $$;
