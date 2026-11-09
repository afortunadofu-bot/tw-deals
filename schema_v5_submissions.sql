-- ===========================================================================
-- tw-deals schema v5：網友投稿
--
-- 為什麼：爬蟲只看得到新聞有報的優惠，店家自己在 IG、LINE 發的活動抓不到。
-- 讓登入的人可以投稿，跟爬蟲抓到的一樣進「審核」，管理員看過才上架。
--
-- 防呆都放在資料庫，改前端繞不過去（跟壽星日同樣的做法）：
--   - 投稿一律是 pending，不能自己設成已上架
--   - submitted_by 一律是投稿的那個人，不能冒用別人
--   - 來源可信度固定 4（網友分享）
--   - 每人每天最多 10 筆，超過會擋（錯誤訊息直接寫中文，前端的 zhErr 會原樣顯示）
--   - 投稿的人看得到自己投的（含審核中、沒通過的），看不到別人還沒上架的
-- 管理員（admins 表）跟爬蟲（service_role，沒有 auth.uid()）不受這些限制。
-- 可重複執行。
-- ===========================================================================

alter table public.offers add column if not exists submitted_by uuid references auth.users(id) on delete set null;
create index if not exists offers_submitted_by_idx on public.offers(submitted_by, created_at desc);

create or replace function public.guard_submission() returns trigger
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null or public.is_admin() then
    return new;                                   -- 爬蟲、管理員：照原樣
  end if;
  new.status       := 'pending';
  new.submitted_by := uid;
  new.source_tier  := 4;
  new.content_hash := null;
  new.crawled_at   := null;
  if (select count(*) from public.offers
      where submitted_by = uid and created_at > now() - interval '1 day') >= 10 then
    raise exception '今天投稿太多次了，明天再來' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists offers_guard_submission on public.offers;
create trigger offers_guard_submission before insert on public.offers
  for each row execute function public.guard_submission();

drop policy if exists offers_submit on public.offers;
create policy offers_submit on public.offers for insert to authenticated
  with check (status = 'pending' and submitted_by = auth.uid());
grant insert on public.offers to authenticated;

-- 讀取：已上架的大家都看得到；管理員看全部；投稿的人看得到自己投的
drop policy if exists offers_read on public.offers;
create policy offers_read on public.offers for select
  using (status = 'approved' or public.is_admin() or submitted_by = auth.uid());
