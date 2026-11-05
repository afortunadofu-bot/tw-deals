-- ===========================================================================
-- tw-deals schema v4：登入後的收藏、管理員審核
--
-- 為什麼：celine（2026-11-05）：「有收藏就代表要有登入功能」。收藏只存在瀏覽器的話，
-- 換手機、清快取就不見了，所以收藏改成跟著 Google 帳號走。
-- 爬蟲寫進來的優惠都是 pending，要有人核可才會上架；之前只能進 Supabase 後台改欄位，
-- 這裡加上管理員身分，網站上就能直接審核。
--
--   favorites   誰收藏了哪一筆優惠（只看得到、改得到自己的）
--   admins      管理員名單。網站上沒有任何地方能把自己加進去，只能在 SQL Editor 加：
--                 insert into public.admins(user_id)
--                 select id from auth.users where email = '你的 Gmail';
--   is_admin()  前端用來判斷要不要顯示「審核」按鈕；RLS 也用它
-- 可重複執行。
-- ===========================================================================

create table if not exists public.favorites (
  user_id    uuid not null references auth.users(id) on delete cascade,
  offer_id   bigint not null references public.offers(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, offer_id)
);
alter table public.favorites enable row level security;

drop policy if exists favorites_own_select on public.favorites;
create policy favorites_own_select on public.favorites for select to authenticated using (user_id = auth.uid());
drop policy if exists favorites_own_insert on public.favorites;
create policy favorites_own_insert on public.favorites for insert to authenticated with check (user_id = auth.uid());
drop policy if exists favorites_own_delete on public.favorites;
create policy favorites_own_delete on public.favorites for delete to authenticated using (user_id = auth.uid());
grant select, insert, delete on public.favorites to authenticated;
revoke all on public.favorites from anon;

create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;   -- 沒有 policy＝前端完全碰不到

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

-- 管理員看得到全部優惠（含待審核、退回、過期），也能改；一般人照舊只看得到已上架的
drop policy if exists offers_read on public.offers;
create policy offers_read on public.offers for select using (status = 'approved' or public.is_admin());

drop policy if exists offers_admin_update on public.offers;
create policy offers_admin_update on public.offers for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
grant update on public.offers to authenticated;
