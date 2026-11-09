-- ===========================================================================
-- tw-deals schema v6：分類分細一點、付款方式變成可以篩的欄位
--
-- 為什麼（celine 2026-11-09）：
--   1.「餐廳飲料」太粗，要分成手搖飲、量販超市、不同類型的餐廳，而且可以複選。
--      量販超市（全聯、家樂福、好市多…）也一起收進來。
--   2.「任何付款都能用」這個按鈕很怪。改成讓人選自己有的付款方式。
--
-- 分類（offers.category、brands.category，一筆優惠一個分類）：
--   超商、量販超市、手搖飲、咖啡、速食、早餐早午餐、火鍋燒肉、日式、吃到飽、甜點麵包、其他餐廳
-- 付款方式（offers.pay_methods，這筆優惠「限定」要用哪些付款，任一種都可以；空陣列＝不限）：
--   LINE Pay、街口支付、全支付、悠遊付、icash Pay、iPASS MONEY、台灣 Pay、Apple Pay、信用卡、店家 App 支付
-- payment_req 這個文字欄位留著，寫細節（「限玉山銀行信用卡」「限 OPENPOINT 付款」）。
-- 舊的「餐飲」改成「其他餐廳」，之後審核時再改成對的分類。
-- 可重複執行。
-- ===========================================================================

alter table public.offers drop constraint if exists offers_category_check;
alter table public.brands drop constraint if exists brands_category_check;
update public.offers set category = '其他餐廳' where category = '餐飲';
update public.brands set category = '其他餐廳' where category = '餐飲';

do $$
declare cats text[] := array['超商','量販超市','手搖飲','咖啡','速食','早餐早午餐','火鍋燒肉','日式','吃到飽','甜點麵包','其他餐廳'];
begin
  if not exists (select 1 from pg_constraint where conname = 'offers_category_ok') then
    execute format('alter table public.offers add constraint offers_category_ok check (category = any (%L::text[]))', cats);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'brands_category_ok') then
    execute format('alter table public.brands add constraint brands_category_ok check (category = any (%L::text[]))', cats);
  end if;
end $$;

alter table public.offers add column if not exists pay_methods text[] not null default '{}';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'offers_pay_methods_ok') then
    alter table public.offers add constraint offers_pay_methods_ok check (pay_methods <@ array[
      'LINE Pay','街口支付','全支付','悠遊付','icash Pay','iPASS MONEY','台灣 Pay','Apple Pay','信用卡','店家 App 支付']::text[]);
  end if;
end $$;

-- view 只能在最後面加欄位
create or replace view public.offers_active
with (security_invoker = true) as
select o.id, o.brand_id, o.brand_name, o.category, o.title, o.detail, o.deal_type,
       o.payment_req, o.membership, o.starts_at, o.ends_at, o.regions,
       o.venue_name, o.lat, o.lng, o.source_url, o.source_tier, o.updated_at,
       o.meal_slots, o.time_from, o.time_to,
       o.pay_methods
from public.offers o
where o.status = 'approved'
  and (o.ends_at is null or o.ends_at >= (now() at time zone 'Asia/Taipei')::date);

grant select on public.offers_active to anon, authenticated;
