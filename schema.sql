-- tw-deals 的 Cloudflare D1（SQLite）資料表。
-- 部署時 GitHub Actions 會自動執行這支（deploy.yml），全部是 if not exists，重複跑不會出錯、不會清資料。
-- 要加欄位：另外寫 alter table，並先確認重跑不會失敗（SQLite 沒有 add column if not exists，要寫在 migrate 步驟）。
--
-- 權限不靠資料庫（D1 沒有 Supabase 的 RLS），全部在 worker/api.mjs 檢查：
-- 只能讀寫自己的收藏、投稿一律待審核、只有管理員能審核。網頁上的清單讀的是匯出的 offers.json，碰不到這裡。

create table if not exists offers (
  id           integer primary key autoincrement,
  brand_name   text not null,
  category     text not null check (category in ('超商','量販超市','手搖飲','咖啡','速食','早餐早午餐','火鍋燒肉','日式','吃到飽','甜點麵包','其他餐廳','特賣會','贈品小樣','百貨專櫃','美妝藥妝','親子','外送','交通旅遊','其他')),
  title        text not null,
  detail       text not null default '',
  deal_type    text not null default 'discount' check (deal_type in ('discount','spend_gift','bogo','gift','card_cashback','points','other')),
  payment_req  text not null default '',
  membership   text not null default '',
  starts_at    text,                         -- 'YYYY-MM-DD'，台灣日期
  ends_at      text,
  regions      text not null default '["全台"]',   -- JSON 陣列
  meal_slots   text not null default '[]',         -- JSON 陣列：breakfast/lunch/afternoon/dinner/late
  time_from    text,                         -- 'HH:MM'
  time_to      text,
  venue_name   text,
  lat          real,
  lng          real,
  source_url   text,
  source_tier  integer not null default 2,   -- 1 官方、2 新聞、3 示範、4 網友投稿
  status       text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  content_hash text unique,                  -- 爬蟲去重用；網友投稿是 null
  submitted_by text,                         -- 投稿人的 users.id；爬蟲抓的是 null
  created_at   text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  reviewed_at  text
);
create index if not exists offers_status_end on offers(status, ends_at);
create index if not exists offers_submitter on offers(submitted_by, created_at);

-- 爬蟲看過哪些新聞（看過就不再送 AI，省錢）
create table if not exists crawl_articles (
  url          text primary key,
  offers_found integer not null default 0,
  seen_at      text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- 用 Google 登入過的人。id 是 Google 帳號的編號（sub），不會變
create table if not exists users (
  id          text primary key,
  email       text not null,
  name        text,
  picture     text,
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  last_login  text
);

-- 登入狀態。存的是 token 的 SHA-256，資料外流也拿不到能用的 token
create table if not exists sessions (
  token_hash  text primary key,
  user_id     text not null,
  expires_at  text not null
);
create index if not exists sessions_user on sessions(user_id);

create table if not exists favorites (
  user_id     text not null,
  offer_id    integer not null,
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  primary key (user_id, offer_id)
);

-- 管理員用 Gmail 指定，不用先登入過
create table if not exists admins (
  email text primary key
);

-- 雜項：上次發布的 offers.json 長怎樣（沒變就不重新部署，省 Cloudflare 部署次數）
create table if not exists meta (
  key   text primary key,
  value text
);

-- 目前約幾人在看：每 5 分鐘一格，開著網頁的人每格送一次「我在」（/api/ping）。只記次數，不記是誰
create table if not exists presence (
  bucket integer primary key,   -- unix 秒 / 300
  n      integer not null default 0
);

-- 每天有幾人來過（同一個瀏覽器一天只算一次）
create table if not exists daily_visits (
  day    text primary key,      -- 台灣日期
  visits integer not null default 0
);

-- 網友提議：修改某個優惠的內容、或回報要下架（已結束、不存在、重複）。一定要寫理由跟資料來源
create table if not exists proposals (
  id          integer primary key autoincrement,
  offer_id    integer not null,
  user_id     text not null,
  kind        text not null check (kind in ('edit', 'remove')),
  payload     text,                       -- edit：想改成的欄位（JSON）
  before      text,                       -- 採用時原本的欄位（JSON），按「復原」用
  reason      text not null,
  source      text not null,              -- 網址或「在哪裡看到的」
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  auto        integer not null default 0, -- 1＝信任名單自動通過
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  reviewed_at text
);
create index if not exists proposals_status on proposals(status, created_at);
create index if not exists proposals_user on proposals(user_id, status);

-- 信任名單的例外：always＝一律自動通過、never＝一律要審（其他人照「通過幾次」自動判斷）
create table if not exists trust (
  user_id text primary key,
  mode    text not null check (mode in ('always', 'never'))
);

-- 「這個優惠還能用嗎？」不用登入就能按。只記次數，不記是誰（同一台裝置重複按由網頁擋）
create table if not exists votes (
  offer_id  integer primary key,
  up        integer not null default 0,
  down      integer not null default 0,
  last_up   text,
  last_down text
);

-- 爬蟲自動上架（管理員打開 meta.crawl_auto 時）的是哪幾筆：管理員「已上架」標出來，方便事後看
create table if not exists auto_published (
  offer_id integer primary key,
  at       text not null
);

-- 大家分享的折扣碼（肯德基代碼、外送新戶碼…）。登入才能分享，管理員看過才公開（信任名單的人直接公開）。
-- up／down＝還能用／不能用了的次數（不記是誰，同一台裝置由網頁記著）
create table if not exists codes (
  id           integer primary key autoincrement,
  brand        text not null,
  code         text not null,
  what         text not null,                -- 這個代碼可以拿到什麼
  channel      text not null default '',     -- 現場／App／網路訂餐／外送
  ends_at      text,                         -- 'YYYY-MM-DD'，不知道就 null
  source_url   text not null default '',
  status       text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_by text,
  up           integer not null default 0,
  down         integer not null default 0,
  created_at   text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  reviewed_at  text,
  kind         text not null default 'public',   -- public 大家都能用／referral 個人推薦碼（另外列）
  last_up      text,                             -- 最近一次有人說還能用
  last_down    text,                             -- 最近一次有人說不能用了
  owner        text not null default ''          -- 推薦碼是誰的（投稿的人自己、網紅、KOL…），不知道就空白
);
create index if not exists codes_status on codes(status, ends_at);

-- 特賣會這種單一地點的：地址 → 經緯度（OpenStreetMap Nominatim 查的），查過就記著，不重查。查不到的 lat/lng 是 null
create table if not exists geocode_cache (
  q    text primary key,
  lat  real,
  lng  real,
  at   text not null
);

-- 意見回饋：網站有問題、建議、其他。不用登入；聯絡方式自己填才有。只有管理員看得到
create table if not exists feedback (
  id         integer primary key autoincrement,
  kind       text not null check (kind in ('bug','idea','other')),
  message    text not null,
  contact    text not null default '',
  page       text not null default '',          -- 勾了「附上我現在看的頁面和裝置」才有
  ua         text not null default '',
  user_id    text,                              -- 有登入才有
  status     text not null default 'new' check (status in ('new','done')),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
create index if not exists feedback_status on feedback(status, created_at);

-- 點閱人數：一天一格，每個「東西」一列。同一台裝置同一天同一個東西只算一次（網頁記著），所以 n 約等於人數。
-- key：o:優惠id（打開詳細頁；品牌在讀的時候再對 offers 加總）、btn:按鈕名稱（固定清單，見 worker/api.mjs TRACK_BUTTONS）。
-- 網頁把要記的併在每 5 分鐘一次的 /api/ping 裡送，不多花一次請求；只留 180 天
-- 不用登入就能按的（還能用嗎、折扣碼還能用嗎、沒登入的意見回饋）防程式灌：who＝「IP＋日期」雜湊的前 6 碼（反推不回某個人），
-- 同一天同一個 who 同一筆只算一次；兩天前的刪掉（worker/api.mjs voteLog）
create table if not exists vote_log (
  day    text not null,
  who    text not null,
  target text not null,          -- o:優惠id、c:折扣碼id、f:回饋
  v      text not null,
  primary key (day, who, target)
) without rowid;

create table if not exists stats (
  day text not null,
  key text not null,
  n   integer not null default 0,
  primary key (day, key)
) without rowid;

-- 反爬偵測（護城河 A1，2026-12-22）：記錄誤觸蜜罐（A2 隱藏連結 /api/offers-all 等）的請求，拿來看誰在爬、當舉證基礎。
-- 不存原始 IP（隱私）：ip_hash＝IP＋固定鹽的雜湊前 16 碼，同一個 IP 會對到同一個 hash、但反推不回來。只留 30 天（worker/api.mjs logBot 會清）。
create table if not exists bot_hits (
  id         integer primary key autoincrement,
  ip_hash    text not null,
  ua         text,                         -- User-Agent 前 200 字
  path       text not null,
  note       text not null default '',     -- honeypot:<名稱> 等
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
create index if not exists bot_hits_time on bot_hits(created_at);

-- 一天讀了幾次優惠清單（護城河 L2，worker/gate.mjs）：讀太多次的先擋。who＝「IP＋日期」雜湊的前 6 碼，隔天就換、反推不回某個人；留 30 天
create table if not exists data_reads (
  day text not null,
  who text not null,
  n   integer not null default 0,
  primary key (day, who)
);

-- 網友在每個優惠下面留的現場情報（社群 B1，2026-12-23）：要登入才能留，管理員／信任名單看過才公開（信任名單的人直接公開）。
-- 對外只顯示「網友」跟相對時間，不露出真名（跟折扣碼一樣）。helpful＝覺得有幫助的人數（不登入也能按，同一台裝置由 vote_log 擋）。
create table if not exists tips (
  id          integer primary key autoincrement,
  offer_id    integer not null,
  user_id     text not null,
  text        text not null,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  auto        integer not null default 0,   -- 1＝信任名單自動公開
  helpful     integer not null default 0,
  created_at  text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  reviewed_at text
);
create index if not exists tips_offer on tips(offer_id, status);
create index if not exists tips_status on tips(status, created_at);

-- 好康通知（Web Push，B3，2026-12-24）：打開通知的瀏覽器。只存瀏覽器給的推播位址跟加密用的公鑰，不記是哪個帳號、不記 IP。
-- 關掉通知就刪；發送時對方已經失效的也刪（crawler/push.py）
create table if not exists push_subs (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
