# 建 Supabase 資料庫（約 15 分鐘）

這是 tw-deals 自己的專案，**跟壽星日那個 Supabase 專案分開**，不要把 SQL 貼到壽星日那邊。

`schema_v1.sql`、`schema_v2_crawl.sql` 已經在本機的 Postgres 實際跑過（`cd dbtest && npm install && node run.mjs`）：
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

1. 把 `schema_v1.sql` 整個貼上 → **Run**。最下面應該顯示 `Success. No rows returned`
2. 再開一個新 query，貼 `schema_v2_crawl.sql` → **Run**

檢查：
- **Table Editor** 看得到 `brands`、`stores`、`offers`、`crawl_articles` 四張表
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

## 7. 核可優惠（審核後台做好之前）

爬蟲寫進來的優惠都是 `pending`。在 **Table Editor → offers** 把確認過的那筆 `status` 改成 `approved`，網站上就看得到了。
