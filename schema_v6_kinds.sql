-- ===========================================================================
-- tw-deals schema v6：分類分細一點
--
-- 為什麼（celine 2026-11-09）：
--   1.「餐廳飲料」太粗，要分成手搖飲、量販超市、不同類型的餐廳，而且可以複選。
--      量販超市（全聯、家樂福、好市多…）也一起收進來。
--   （付款方式篩選做過又拿掉了：celine 說先不用加，付款限制照舊寫在 payment_req 文字欄位。）
--
-- 分類（offers.category、brands.category，一筆優惠一個分類）：
--   超商、量販超市、手搖飲、咖啡、速食、早餐早午餐、火鍋燒肉、日式、吃到飽、甜點麵包、其他餐廳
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
