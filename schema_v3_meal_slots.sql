-- ===========================================================================
-- tw-deals schema v3：用餐時段（早餐／午餐／下午茶／晚餐／宵夜）
--
-- 為什麼：celine 看到別的優惠站可以照時段篩（2026-11-05），想要「現在要吃午餐，
-- 有哪些優惠」。真的每家分店的營業時間要重抓 Google Places，貴又慢，所以先做
-- 「時段標籤」：
--   brands.meal_slots   這個品牌通常在哪些時段有在賣（早餐店只有早餐、火鍋沒有早餐）
--   offers.meal_slots   這筆優惠適用的時段
--   offers.time_from / time_to   優惠本身限定的時間（「每天 17:00–20:59」），沒有就 null
-- 有寫 time_from / time_to 的，時段由爬蟲照時間算；沒寫的照品牌類型標。
-- 空陣列＝不限時段（全天都能用），前端選任何時段都會出現。
--
-- 時段的切法（前端、爬蟲都用同一份）：
--   breakfast 05:00–10:30、lunch 10:30–14:00、afternoon 14:00–17:00、
--   dinner 17:00–21:00、late 21:00–05:00
-- 可重複執行。
-- ===========================================================================

alter table public.brands add column if not exists meal_slots text[] not null default '{}';
alter table public.offers add column if not exists meal_slots text[] not null default '{}';
alter table public.offers add column if not exists time_from time;
alter table public.offers add column if not exists time_to time;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'offers_meal_slots_ok') then
    alter table public.offers add constraint offers_meal_slots_ok
      check (meal_slots <@ array['breakfast','lunch','afternoon','dinner','late']::text[]);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'brands_meal_slots_ok') then
    alter table public.brands add constraint brands_meal_slots_ok
      check (meal_slots <@ array['breakfast','lunch','afternoon','dinner','late']::text[]);
  end if;
end $$;

create index if not exists offers_meal_slots_idx on public.offers using gin (meal_slots);

-- view 只能在最後面加欄位（加在中間會 42P16），所以新欄位接在 updated_at 後面
create or replace view public.offers_active
with (security_invoker = true) as
select o.id, o.brand_id, o.brand_name, o.category, o.title, o.detail, o.deal_type,
       o.payment_req, o.membership, o.starts_at, o.ends_at, o.regions,
       o.venue_name, o.lat, o.lng, o.source_url, o.source_tier, o.updated_at,
       o.meal_slots, o.time_from, o.time_to
from public.offers o
where o.status = 'approved'
  and (o.ends_at is null or o.ends_at >= (now() at time zone 'Asia/Taipei')::date);

grant select on public.offers_active to anon, authenticated;
