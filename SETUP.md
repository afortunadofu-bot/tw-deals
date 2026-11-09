# 建 Supabase 資料庫（約 15 分鐘）

這是 tw-deals 自己的專案，**跟壽星日那個 Supabase 專案分開**，不要把 SQL 貼到壽星日那邊。

`schema_v1.sql` 到 `schema_v6_kinds.sql` 都已經在本機的 Postgres 實際跑過（`cd dbtest && npm install && node run.mjs`）：
重複貼不會出錯、過期判斷用台灣時間、前端的金鑰讀不到待審核的優惠，也寫不進任何東西。

## 1. 開新專案

1. 到 https://supabase.com/dashboard → **New project**
2. 名稱填 `tw-deals`，Region 選 **Northeast Asia (Tokyo)**，離台灣最近
3. 資料庫密碼按 **Generate a password**，存進你的密碼管理工具。這組密碼之後用不太到，但不要弄丟，也不要貼給任何人（包括 Claude）
4. 等一兩分鐘，專案建好

## 2. 打開 pg_cron（每天自動下架過期優惠要用）

左邊 **Database → Extensions**，搜尋 `pg_cron` → 打開。

沒打開也能用，只是過期的優惠不會自動改成「已過期」。前端本來就不會顯示過期的，差別只在資料庫裡的狀態欄位。

## 3. 建資料表

左邊 **SQL Editor → New query**：

照順序，一支一個新 query，整個貼上 → **Run**。每支最下面應該顯示 `Success. No rows returned`：

1. `schema_v1.sql`：品牌、分店、優惠
2. `schema_v2_crawl.sql`：爬蟲記錄看過哪些文章
3. `schema_v3_meal_slots.sql`：用餐時段
4. `schema_v4_auth_favorites.sql`：收藏、管理員
5. `schema_v5_submissions.sql`：網友投稿（每人每天最多 10 筆、一律待審核）
6. `schema_v6_kinds.sql`：細分類（手搖飲、量販超市、各類餐廳…）

檢查：
- **Table Editor** 看得到 `brands`、`stores`、`offers`、`crawl_articles`、`favorites`、`admins` 六張表
- **Database → Cron Jobs**（或 **Integrations → Cron**）看得到 `tw-deals-expire`，排程 `5 16 * * *`（台灣時間每天 00:05）

## 4. 拿網站要用的兩個值

左邊 **Project Settings → API Keys**（舊版介面叫 **Data API**）：

| 要拿的 | 在哪裡 | 給誰 |
|---|---|---|
| Project URL | `https://xxxx.supabase.co` | 網站（`config.js`）、爬蟲（GitHub Secret） |
| Publishable key | `sb_publishable_…`（舊版叫 anon key，`eyJ…` 開頭） | 網站（`config.js`）。這把本來就公開，可以貼給 Claude |
| Secret key | `sb_secret_…`（舊版叫 service_role key） | **只放 GitHub Secret**，不要貼到任何地方 |

## 5. 接上網站

把 `config.example.js` 複製成 `config.js`，填 Project URL 和 Publishable key，然後 `python build.py`。
（或是把這兩個值貼給 Claude，請它填。）

打開網站，上面的「示範資料」提示消失、變成「共 0 筆優惠」，就是接上了：資料庫是空的，等爬蟲把優惠寫進來、你核可之後才會出現。

## 6. 接上爬蟲

到 https://github.com/afortunadofu-bot/tw-deals/settings/secrets/actions 加兩個 Secret：

- `SUPABASE_URL`：Project URL
- `SUPABASE_SERVICE_KEY`：Secret key

或在終端機（會問你值，貼上按 Enter）：

```bash
gh secret set SUPABASE_URL --repo afortunadofu-bot/tw-deals
```

```bash
gh secret set SUPABASE_SERVICE_KEY --repo afortunadofu-bot/tw-deals
```

爬蟲還要有 `ANTHROPIC_API_KEY` 才會真的整理文章、寫進資料庫；沒有的話只會試跑。

資料庫開好之前爬蟲已經在跑，整理出的優惠都存在 repo 的 `data/crawled/`。接上資料庫後，在本機跑一次把它們匯進去（Secret key 只放環境變數）：

```bash
python -m crawler.import_backlog --dry-run
```

```bash
python -m crawler.import_backlog
```

分店位置（地圖、離我最近要用）也匯一次，同樣只放環境變數：

```bash
python -m crawler.import_stores
```

## 7. 開 Google 登入（收藏要用）

步驟跟壽星日一樣（壽星日的 SETUP.md「步驟 3：開啟 Google 登入」），差別只有網址：

1. Supabase → **Authentication → Sign In / Providers → Google**，打開，先記下畫面上的 **Callback URL**
2. Google Cloud Console → **API 和服務 → 憑證 → 建立 OAuth 用戶端 ID**（網頁應用程式），
   「已授權的重新導向 URI」貼上一步的 Callback URL
3. 把 Client ID、Client Secret 貼回 Supabase 的 Google 設定 → Save
4. Supabase → **Authentication → URL Configuration**：Site URL 填網站網址；
   Redirect URLs 加上網站網址，本機測試再加 `http://localhost:8766/`

壽星日已經有一組 Google OAuth 用戶端，可以在同一個 Google Cloud 專案裡再建一組給 tw-deals，不要共用同一組。

## 8. 把自己設成管理員（審核優惠要用）

先在網站上用 Google 登入一次（資料庫才會有你的帳號），再到 SQL Editor 跑：

```sql
insert into public.admins(user_id)
select id from auth.users where email = '你的 Gmail';
```

重新整理網站，右上角會多一個「審核」按鈕，數字是等你看的優惠筆數。
每一筆可以按「上架」或「不要」；同品牌、同檔期的會標「可能是同一檔」，提醒你是不是兩篇新聞寫了同一檔活動。
