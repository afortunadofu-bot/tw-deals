# tw-deals 上線步驟

> **2026-11-10 暫停**：壽星日把 Supabase 免費額度用爆了，正在考慮 tw-deals 改放 Cloudflare、不用 Supabase，見 [FREE_TIER_PLAN.md](FREE_TIER_PLAN.md)。
> 決定之前先不要照這份開 Supabase 專案。

從零到網站上線的完整步驟，照順序做，全部約 1 小時。每一步最後都有「做完會看到什麼」，對得上再往下。

這個站用的服務都跟壽星日**分開**：Supabase 開新專案、Cloudflare 開新的 Pages 專案、Google 登入建新的 Google Cloud 專案。
不要把 SQL 貼到壽星日的資料庫，也不要把檔案傳到壽星日的 Cloudflare 專案。

| 步驟 | 做什麼 | 誰做 | 時間 |
|---|---|---|---|
| 0 | 先看免費額度夠不夠 | 看就好 | 5 分 |
| 1～4 | 開 Supabase 專案、建資料表 | 你 | 15 分 |
| 5 | 填 `config.js` | 你或 Claude | 2 分 |
| 6 | 接上爬蟲、匯入已經抓到的優惠 | 你 | 10 分 |
| 7 | 放上 Cloudflare | 你 | 10 分 |
| 8 | 開 Google 登入 | 你 | 20 分 |
| 9 | 把自己設成管理員 | 你 | 2 分 |
| 10 | 上線後檢查 | 你或 Claude | 5 分 |

---

## 0. 免費額度夠不夠

2026-11 查的免費方案。這些數字服務商隨時會改，開專案前再到各家價目頁看一眼：
[Supabase](https://supabase.com/pricing)、[Cloudflare Pages](https://developers.cloudflare.com/pages/platform/limits/)。

| 服務 | 免費額度 | 這個站大概用多少 | 夠不夠 |
|---|---|---|---|
| Supabase 資料庫大小 | 每個專案 500 MB | 一個月新增約 1,000 筆優惠、約 1 MB | 很夠，用好幾十年 |
| Supabase 流量（egress） | 一個月 5 GB | 每打開一次網頁約讀 0.2 MB 的優惠清單（以架上 400 筆估） | **最先會滿的就是這個**，保守估一天約 700 次打開網頁 |
| Supabase 登入人數 | 一個月 5 萬人 | 只有要收藏、投稿的人才登入 | 很夠 |
| Supabase 專案數 | 2 個（壽星日已經用 1 個） | 1 個 | 剛好，**之後就沒有第三個免費名額了** |
| Supabase 閒置暫停 | 7 天沒人用就暫停 | 爬蟲每天會寫資料庫，不會暫停 | 夠（爬蟲停了一週才會停） |
| Cloudflare Pages 流量 | 靜態檔不限 | 網頁 70 KB、分店資料 770 KB（傳輸時壓縮成 240 KB） | 不限 |
| Cloudflare Pages 檔案 | 20,000 個、每個 25 MB | 5 個檔、1.1 MB | 很夠 |
| Cloudflare Pages 部署 | 一個月 500 次 | 手動上傳，平常一個月幾次 | 很夠 |
| GitHub Actions（私人 repo） | 一個月 2,000 分鐘 | 爬蟲每天約 2 分鐘，一個月約 60 分鐘 | 很夠 |
| Claude API | **要錢，沒有免費額度** | 實測一個月約 US$5（每天 1～6 篇新文章） | 從你 Anthropic 帳戶的儲值扣 |
| Google 登入 | 免費 | | |

**為了省 Supabase 流量已經做的事**

- 分店位置（2 萬多家）不放資料庫，放在網站自己的 `stores.json`，走 Cloudflare 的靜態檔，流量不限。
  如果從 Supabase 讀，一個人讀一次就要約 2～3 MB，5 GB 大概一千多次就用完了。
- 分店等到有人按「離我最近」或打開地圖才載，只看清單的人不會載。
- 讀優惠只拿網頁用得到的欄位。

**流量快滿了怎麼辦**

- 看用量：Supabase → 左下 **Organization → Usage**，看 **Egress**。每個月初會歸零。
- 免費版超過不會自動扣錢，但專案可能被限制使用，網站會讀不到優惠（畫面會改顯示示範資料跟「連不上資料庫」）。
- 真的不夠時有兩條路：升級 Pro（一個月 US$25，流量 250 GB）；或請 Claude 改成「爬蟲每天把架上的優惠存成靜態檔、放 Cloudflare」，
  這樣看清單完全不吃 Supabase 流量，只有登入、收藏、投稿、審核才會用到。

---

## 1. 開 Supabase 專案

1. 打開 https://supabase.com/dashboard ，用跟壽星日同一個帳號登入
2. 按 **New project**
3. 填：
   - **Name**：`tw-deals`
   - **Database Password**：按 **Generate a password**，存進你的密碼管理工具。之後幾乎用不到，但不要弄丟，也不要貼給任何人（包括 Claude）
   - **Region**：**Northeast Asia (Tokyo)**，離台灣最近
   - **Plan**：Free
4. 按 **Create new project**，等一兩分鐘

做完會看到：專案首頁，左上角寫 `tw-deals`。

## 2. 打開 pg_cron（每天自動下架過期優惠）

1. 左邊 **Database → Extensions**
2. 搜尋 `pg_cron`，把開關打開，跳出視窗直接按 **Enable extension**

做完會看到：`pg_cron` 那一列的開關是綠的。

沒打開也能用，只是過期的優惠在資料庫裡不會改成「已過期」。網站本來就不會顯示過期的，差別只在後台。

## 3. 建資料表

1. 左邊 **SQL Editor**
2. 照下面的順序，**一支一個新 query**：按左上 **＋ → Create a new snippet**，把檔案內容整個貼上，按右下 **Run**（或 Ctrl+Enter）
3. 每支跑完，下面應該寫 `Success. No rows returned`。跳出「這段 SQL 有破壞性操作」的確認，按 **Run this query**（裡面有 `drop … if exists`，是為了重複貼也不會出錯）

| 順序 | 檔案 | 做什麼 |
|---|---|---|
| 1 | `schema_v1.sql` | 品牌、分店、優惠三張表，每天自動下架 |
| 2 | `schema_v2_crawl.sql` | 記錄爬蟲看過哪些新聞 |
| 3 | `schema_v3_meal_slots.sql` | 用餐時段 |
| 4 | `schema_v4_auth_favorites.sql` | 收藏、管理員 |
| 5 | `schema_v5_submissions.sql` | 網友投稿（每人每天最多 10 筆、一律待審核） |
| 6 | `schema_v6_kinds.sql` | 11 種分類（手搖飲、量販超市、各類餐廳…） |

這 6 支都已經在本機的 Postgres 實際跑過（`cd dbtest && npm install && node run.mjs`）：重複貼不會出錯、過期判斷用台灣時間、
網頁用的公開金鑰讀不到待審核的優惠，也寫不進任何東西。

做完檢查：

- 左邊 **Table Editor** 看得到 `admins`、`brands`、`crawl_articles`、`favorites`、`offers`、`stores` 六張表
- 左邊 **Integrations → Cron**（舊介面在 **Database → Cron Jobs**）看得到 `tw-deals-expire`，排程是 `5 16 * * *`（台灣時間每天 00:05）

`stores` 表會是空的，正常：網站的分店讀的是 `stores.json`，不是這張表（見步驟 0）。

## 4. 拿網站跟爬蟲要用的值

左邊 **Project Settings**（齒輪）→ **API Keys**；Project URL 在 **Project Settings → Data API**（新版介面也可能直接在首頁的 **Connect**）。

| 要拿的 | 長怎樣 | 放哪裡 | 可以給 Claude 嗎 |
|---|---|---|---|
| Project URL | `https://xxxx.supabase.co` | `config.js`、GitHub Secret | 可以 |
| Publishable key | `sb_publishable_…`（舊版叫 anon key，`eyJ…` 開頭） | `config.js` | 可以，這把本來就會放在網頁上公開 |
| Secret key | `sb_secret_…`（舊版叫 service_role key） | **只放 GitHub Secret 跟你自己電腦的環境變數** | **不行**，這把可以繞過所有權限 |

Secret key 預設是遮起來的，按眼睛圖示或 **Reveal** 才看得到。如果不小心貼到別的地方，到同一頁把它刪掉重建一把，再更新 GitHub Secret。

## 5. 填 config.js

把 Project URL 跟 Publishable key 貼給 Claude，請它填；或自己做：

1. 把 `config.example.js` 複製一份，改名成 `config.js`
2. 把裡面的 `url`、`anonKey` 換成步驟 4 的 Project URL 跟 Publishable key，存檔

`config.js` 不會進 git（`.gitignore` 擋掉了），每台電腦自己放一份。

做完檢查：在 tw-deals 資料夾跑 `python -m http.server 8766`，打開 http://localhost:8766/ 。
上面的「示範資料」提示不見了、清單是空的，就是接上了。資料庫現在沒有優惠，下一步匯進去、你核可之後才會出現。

## 6. 接上爬蟲

### 6-1. GitHub Secrets

打開 https://github.com/afortunadofu-bot/tw-deals/settings/secrets/actions → **New repository secret**，加兩個：

| Name | Secret |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_SERVICE_KEY` | Secret key |

或在終端機跑（會問你值，貼上按 Enter，畫面上不會顯示）：

```bash
gh secret set SUPABASE_URL --repo afortunadofu-bot/tw-deals
```

```bash
gh secret set SUPABASE_SERVICE_KEY --repo afortunadofu-bot/tw-deals
```

`ANTHROPIC_API_KEY` 之前已經加過了，不用動。

做完檢查：Secrets 頁面看得到 `ANTHROPIC_API_KEY`、`SUPABASE_URL`、`SUPABASE_SERVICE_KEY` 三個。

### 6-2. 匯入已經抓到的優惠

資料庫開好之前爬蟲每天都在跑，整理好的優惠存在 repo 的 `data/crawled/`。在自己電腦跑一次匯進資料庫（全部是「待審核」，你核可才會上架）。

Secret key 只放在這個終端機視窗的環境變數，關掉視窗就沒了，不會存進任何檔案。在 PowerShell：

```powershell
cd "C:\Users\user\Desktop\工作\9私\tw-deals"
$env:SUPABASE_URL = "https://xxxx.supabase.co"
$env:SUPABASE_SERVICE_KEY = Read-Host "貼上 Secret key"
python -m crawler.import_backlog --dry-run
```

`--dry-run` 只列出會匯入幾筆，不會真的寫。數字看起來對，再跑：

```powershell
python -m crawler.import_backlog
```

做完檢查：Supabase **Table Editor → offers** 有資料，`status` 都是 `pending`。

### 6-3. 手動跑一次爬蟲確認接上了

https://github.com/afortunadofu-bot/tw-deals/actions → 左邊 **crawl** → 右邊 **Run workflow** → 綠色 **Run workflow**。

做完檢查：跑完是綠勾；點進去 → **crawl** → 展開跑爬蟲那一步，開頭寫「寫到：Supabase 資料庫」。
寫的是「本機檔案」就是 6-1 的 Secret 名字打錯了。

第一次接上資料庫那天，以前看過、但沒整理出優惠的幾篇新聞可能會再送 AI 看一次，多花幾毛美金，之後就不會了。之後每天會自己跑（排程寫 07:30，GitHub 常延遲，實際大約 10:40～12:40）。

## 7. 放上 Cloudflare

**這一步做完網站就公開了**。repo 還是私人的，公開的只有 `site/` 資料夾裡的 5 個檔。

### 7-1. 產生要上傳的資料夾

```bash
python build.py --site
```

會產生 `site/` 資料夾，裡面只有：`index.html`、`config.js`、`logo.svg`、`vendor/supabase.min.js`、`stores.json`。
爬蟲程式、SQL、測試、預覽檔都不會放進去。沒有 `config.js` 會直接報錯停下來，先回去做步驟 5。

### 7-2. 第一次上傳

1. 打開 https://dash.cloudflare.com ，用跟壽星日同一個帳號登入
2. 左邊 **Workers & Pages** → **Create** → 選 **Pages** 分頁 → **Upload assets**（**不要**選 Connect to Git，repo 是私人的、也不需要）
3. **Project name** 填 `tw-deals`（被用走了就填 `tw-deals-tw` 之類），按 **Create project**
4. 把整個 `site` 資料夾拖進虛線框，等它列出 5 個檔案，按 **Deploy site**

做完會看到：一個網址，像 `https://tw-deals.pages.dev`。**記下來，步驟 8 要用。**

### 7-3. 之後更新網站

改了畫面、或每季重抓分店之後：

```bash
python build.py --site
```

Cloudflare → **Workers & Pages → tw-deals → Create deployment**（或 **Deployments → Upload**）→ 把 `site` 資料夾拖進去 → **Save and Deploy**。

**每天的新優惠不用重新上傳**：優惠在資料庫裡，網頁打開時直接讀。

### 7-4. 自己的網域（選用）

Cloudflare → tw-deals → **Custom domains → Set up a custom domain**。換網域之後，步驟 8 的網址也要跟著加上新網域。

## 8. 開 Google 登入（收藏、投稿要用）

建議為 tw-deals **另外開一個 Google Cloud 專案**，不要跟壽星日共用：
Google 登入畫面上寫的應用程式名稱、logo 是整個 Google Cloud 專案共用的，共用的話大家登入 tw-deals 時會看到「壽星日」。

### 8-1. 先拿 Supabase 的 Callback URL

Supabase → **Authentication → Sign In / Providers**（舊介面叫 **Providers**）→ 點 **Google** → 把 **Callback URL (for OAuth)** 複製下來，
長這樣：`https://xxxx.supabase.co/auth/v1/callback`。這個頁面先不要關。

### 8-2. Google Cloud 專案

1. 打開 https://console.cloud.google.com ，上方專案選單 → **新增專案** → 名稱 `tw-deals` → **建立**，建好後切到這個專案
2. 左邊選單 → **API 和服務 → OAuth 同意畫面**（新介面叫 **Google Auth Platform**）→ **開始使用**：
   - **應用程式名稱**：網站要叫的名字（暫定 tw-deals，定名後可以改）
   - **使用者支援電子郵件**：選你的 Gmail
   - **目標對象**：**外部**
   - **聯絡資訊**：你的 Gmail
   - 勾同意 → **建立**
3. **目標對象**（Audience）頁 → **發布應用程式** → 確認。
   沒發布的話只有你加進「測試使用者」的人能登入，最多 100 人。
   這個站只拿 email、名字、大頭照（基本範圍），發布不用送 Google 審查。
4. **用戶端**（Clients）→ **建立用戶端**：
   - **應用程式類型**：網頁應用程式
   - **名稱**：`tw-deals web`
   - **已授權的 JavaScript 來源**：加步驟 7 的網址（例如 `https://tw-deals.pages.dev`），本機測試再加 `http://localhost:8766`
   - **已授權的重新導向 URI**：貼 8-1 的 Callback URL
   - **建立**
5. 跳出 **用戶端 ID** 跟 **用戶端密鑰**。密鑰只會完整顯示這一次，直接貼到下一步的 Supabase，不要貼給 Claude、不要存在檔案裡

### 8-3. 回 Supabase 填好

1. 8-1 那個 Google 設定頁：打開 **Enable Sign in with Google**，貼上 **Client ID**、**Client Secret** → **Save**
2. **Authentication → URL Configuration**：
   - **Site URL**：步驟 7 的網址
   - **Redirect URLs** → **Add URL**：步驟 7 的網址加上 `/**`（例如 `https://tw-deals.pages.dev/**`），本機測試再加 `http://localhost:8766/**`
   - **Save**

做完檢查：打開網站 → 右上角 **登入** → 跳到 Google 選帳號 → 回到網站，右上角變成你的大頭照或名字。

## 9. 把自己設成管理員（審核優惠要用）

1. 先在網站上用 Google 登入一次（資料庫才會有你的帳號）
2. Supabase → **SQL Editor** → 新 query，貼上（把 Gmail 換成你登入用的那個）→ **Run**：

```sql
insert into public.admins(user_id)
select id from auth.users where email = '你的 Gmail';
```

應該寫 `Success. 1 rows affected`。寫 `0 rows` 代表 Gmail 打錯、或還沒在網站上登入過。

做完檢查：重新整理網站，右上角多一個 **審核** 按鈕，數字是等你看的優惠筆數。
每一筆可以按「上架」或「不要」。同品牌、同檔期的會標「可能是同一檔」，提醒你是不是兩篇新聞寫了同一檔活動。

## 10. 上線後檢查

用手機打開網站，一項一項試：

- [ ] 清單有你核可過的優惠，最下面寫「每天早上更新，過期的會自動拿掉。」
- [ ] 選「離我最近」→ 允許定位 → 卡片上出現「📍 幾百公尺・某某門市」
- [ ] 切到「地圖」→ 看得到附近的店，點一家會列出能用的優惠跟「導航」
- [ ] 登入 → 按卡片上的 ♡ → 換一台裝置登入同一個帳號，收藏還在
- [ ] 右下「＋ 投稿優惠」送一筆 → 審核頁看得到它
- [ ] 隔天早上：GitHub Actions 的 crawl 是綠勾，審核頁有新的待審核
- [ ] 一週後：Supabase **Usage** 的 Egress 用了多少，乘 4 不到 5 GB 就沒問題

有一項不對，把畫面截圖貼給 Claude。

## 之後的例行工作

| 多久 | 做什麼 |
|---|---|
| 每天（有空時） | 網站右上角 **審核**，把爬蟲抓到的優惠上架或丟掉 |
| 每月 | 看一眼 Supabase **Usage** 的 Egress、Anthropic Console 的花費 |
| 每季 | 重抓分店：`python -m crawler.osm_stores` → `python build.py --site` → 上傳 Cloudflare（步驟 7-3） |
| 爬蟲連續一週沒跑 | Supabase 會暫停專案。到 Supabase 首頁按 **Restore project**，資料不會掉；再看 GitHub Actions 為什麼沒跑 |
