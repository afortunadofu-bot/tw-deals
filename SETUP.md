# 好康地圖－全台優惠整理 上線步驟（Cloudflare）

從零到網站上線，照順序做，全部約 40 分鐘。每一步最後都有「做完會看到什麼」，對得上再往下。

整個站都放在 Cloudflare，**不用 Supabase**。為什麼這樣選見 [FREE_TIER_PLAN.md](FREE_TIER_PLAN.md)。
Cloudflare 帳號可以跟壽星日用同一個，tw-deals 是另外一個 Pages 專案、另外一個資料庫，互不影響。

| 步驟 | 做什麼 | 誰做 | 時間 |
|---|---|---|---|
| 0 | 看一下免費額度 | 看就好 | 3 分 |
| 1 | 拿 Cloudflare 帳號編號 | 你 | 2 分 |
| 2 | 建 D1 資料庫 | 你 → 編號貼給 Claude | 3 分 |
| 3 | 建 API Token，放進 GitHub | 你 | 8 分 |
| 4 | 第一次部署 | 按一個鈕 | 3 分 |
| 5 | Google 登入 | 你 → 用戶端 ID 貼給 Claude | 15 分 |
| 6 | 匯入已經抓到的優惠 | 按一個鈕 | 2 分 |
| 7 | 把自己設成管理員 | 你 | 2 分 |
| 8 | 上線後檢查 | 你 | 5 分 |
| 9 | Google Search Console（SEO） | 你 → 驗證碼貼給 Claude | 10 分 |

可以貼給 Claude 的：帳號編號、資料庫編號、Google 用戶端 ID、網站網址，這些本來就不是祕密。
**不要貼給 Claude 的**：Cloudflare API Token、Google 用戶端密鑰（這個站根本用不到密鑰）。

---

## 0. 免費額度

2026-11 查的。服務商隨時會改，有疑問就看官方頁面：
[Cloudflare Pages](https://developers.cloudflare.com/pages/platform/limits/)、
[D1](https://developers.cloudflare.com/d1/platform/pricing/)、
[Workers](https://developers.cloudflare.com/workers/platform/pricing/)。

以一天 2,000 次打開網頁、200 人登入估（比現在預期的多很多）：

| 項目 | 免費額度 | 估計用量 | 用掉幾成 |
|---|---|---|---|
| 網頁、優惠清單、分店（靜態檔） | 流量不限 | 一次約 0.3 MB（壓縮後） | 不限 |
| 部署次數 | 一個月 500 次 | 有新上架、有過期才部署，一個月約 60～100 次 | 約 2 成 |
| 後端（登入、收藏、投稿、審核） | 一天 10 萬次 | 一天約 1,000 次 | 1% |
| D1 讀取 | 一天 500 萬列 | 一天幾萬列 | 1% 以下 |
| D1 寫入 | 一天 10 萬列 | 一天幾百列 | 1% 以下 |
| D1 容量 | 一個資料庫 500 MB | 一年約 10 MB | 一年 2% |
| GitHub Actions（私人 repo） | 一個月 2,000 分鐘 | 爬蟲＋每小時檢查，一個月約 600 分鐘 | 3 成 |
| Claude API | **要錢** | 一個月約 US$5 | 從 Anthropic 帳戶扣 |

- **不會暫停**：Cloudflare 沒有「7 天沒人用就暫停」這種事。
- **超過額度**：當天停止服務，隔天（台灣早上 8 點，UTC 0 點）恢復，**不會自動扣錢**。
  就算後端額度用完，大家還是看得到優惠清單（清單是靜態檔），只是暫時不能登入、收藏。
- **GitHub Actions 最吃**：每小時檢查有沒有新上架要部署，一次算 1 分鐘。要省可以把 `deploy.yml` 改成兩小時一次。

---

## 1. 拿 Cloudflare 帳號編號（Account ID）

1. 打開 https://dash.cloudflare.com ，用壽星日那個帳號登入
2. 左邊 **Workers & Pages** → 右邊欄位有 **Account ID**，按旁邊的複製
   （或看網址列：`dash.cloudflare.com/` 後面那串 32 個英數字就是）

做完會看到：一串 32 個字的英數字。先記著，步驟 3 要用。

## 2. 建 D1 資料庫

1. 左邊 **Storage & Databases → D1 SQL Database**（舊介面在 **Workers & Pages → D1**）→ **Create Database**
2. **Name**：`tw-deals`（一定要這個名字）
3. **Location**：選 **Asia-Pacific (APAC)**，離台灣近
4. **Create**

做完會看到：資料庫的頁面，上面有 **Database ID**（`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`）。

**把 Database ID 貼給 Claude**，請它填進 `wrangler.toml` 並推上 GitHub。
（自己改也可以：`wrangler.toml` 裡 `database_id = "0000…"` 換成你的，commit、push。）

資料表不用自己建：第一次部署時會自動建好。

## 3. 建 API Token，放進 GitHub

GitHub Actions 每天要用這把鑰匙寫資料庫、部署網站。**這把是祕密**，只放 GitHub Secrets。

### 3-1. 建 Token

1. Cloudflare 右上角頭像 → **My Profile → API Tokens** → **Create Token**
2. 最下面 **Custom token → Get started**
3. **Token name**：`tw-deals-github`
4. **Permissions**，按 **+ Add more** 加兩列：
   | 第一格 | 第二格 | 第三格 |
   |---|---|---|
   | Account | D1 | Edit |
   | Account | Cloudflare Pages | Edit |
5. **Account Resources**：Include → 你的帳號
6. 其他不用動 → **Continue to summary → Create Token**
7. 畫面上的 Token **只會顯示這一次**，直接複製去下一步，不要存在檔案裡、不要貼給任何人

### 3-2. 放進 GitHub

打開 https://github.com/afortunadofu-bot/tw-deals/settings/secrets/actions

- **Secrets** 分頁 → **New repository secret**：Name `CLOUDFLARE_API_TOKEN`，Secret 貼上 Token → **Add secret**
- **Variables** 分頁 → **New repository variable**：Name `CLOUDFLARE_ACCOUNT_ID`，Value 貼步驟 1 的帳號編號 → **Add variable**

或在終端機（會問你值，貼上按 Enter，畫面不會顯示）：

```bash
gh secret set CLOUDFLARE_API_TOKEN --repo afortunadofu-bot/tw-deals
```

```bash
gh variable set CLOUDFLARE_ACCOUNT_ID --repo afortunadofu-bot/tw-deals
```

做完會看到：Secrets 有 `ANTHROPIC_API_KEY`、`CLOUDFLARE_API_TOKEN`；Variables 有 `CLOUDFLARE_ACCOUNT_ID`。

Token 不小心外流的話：回 **My Profile → API Tokens**，那一列按 **⋯ → Roll**（換一把新的），再更新 GitHub Secret。

## 4. 第一次部署

**這一步做完網站就公開了**。repo 還是私人的，公開的只有網頁、優惠清單、分店位置。

1. 打開 https://github.com/afortunadofu-bot/tw-deals/actions
2. 左邊 **deploy** → 右邊 **Run workflow** → 綠色 **Run workflow**
3. 等 2～3 分鐘，變綠勾

做完會看到：

- 點進那次執行，Summary 寫「部署完成：0 筆優惠上架中」（資料庫剛開，還沒有上架的）
- Cloudflare → **Workers & Pages** 多了一個 **tw-deals**，點進去上面有網址，像 `https://tw-deals.pages.dev`
  （名字被別人用走的話會是 `tw-deals-xxx.pages.dev`）。**記下網址**，步驟 5 要用，也可以貼給 Claude
- 打開網址：有「登入」按鈕、清單是空的，沒有「示範資料」的字樣

紅叉的話：點進去看哪一步紅了，截圖貼給 Claude。最常見的是 Token 權限少勾了一個。

## 5. 開 Google 登入（收藏、投稿要用）

為 tw-deals **另外開一個 Google Cloud 專案**，不要跟壽星日共用：
Google 登入畫面上的應用程式名稱是整個專案共用的，共用的話大家登入 tw-deals 會看到「壽星日」。

1. 打開 https://console.cloud.google.com ，上方專案選單 → **新增專案** → 名稱 `tw-deals` → **建立**，建好後切到這個專案
2. 左邊選單 → **API 和服務 → OAuth 同意畫面**（新介面叫 **Google Auth Platform**）→ **開始使用**：
   - **應用程式名稱**：`好康地圖－全台優惠整理`（大家登入時會看到這個名字）
   - **使用者支援電子郵件**：你的 Gmail
   - **目標對象**：**外部**
   - **聯絡資訊**：你的 Gmail
   - 勾同意 → **建立**
3. **目標對象**（Audience）→ **發布應用程式** → 確認。
   不發布的話只有你加的「測試使用者」能登入，最多 100 人。這個站只拿 email、名字、大頭照，發布不用送 Google 審查
4. **用戶端**（Clients）→ **建立用戶端**：
   - **應用程式類型**：網頁應用程式
   - **名稱**：`tw-deals web`
   - **已授權的 JavaScript 來源**：加步驟 4 的網址（例如 `https://tw-deals.pages.dev`）。之後有自己的網域也要加進來
   - **已授權的重新導向 URI**：不用填
   - **建立**
5. 跳出的視窗有 **用戶端 ID**（`…apps.googleusercontent.com`）跟用戶端密鑰。
   **把用戶端 ID 貼給 Claude**，請它填進 `wrangler.toml` 的 `GOOGLE_CLIENT_ID` 推上去（推上去會自動重新部署）。
   用戶端密鑰這個站用不到，不用存、不要貼

做完檢查（等部署跑完，約 3 分鐘）：打開網站 → 右上角 **登入** → 框裡出現藍色的「使用 Google 帳戶登入」→ 選帳號 → 右上角變成你的大頭照。

## 6. 匯入已經抓到的優惠

資料庫開好之前爬蟲每天都在跑，整理好的優惠存在 repo 的 `data/crawled/`，匯一次進資料庫（都是「待審核」）：

1. https://github.com/afortunadofu-bot/tw-deals/actions → 左邊 **crawl** → **Run workflow**
2. 勾 **這次不爬，把 data/crawled 的舊優惠匯進資料庫** → **Run workflow**

做完會看到：綠勾；點進去「把舊優惠匯進資料庫」那一步寫「新寫入 N 筆」。

從這天起，爬蟲每天會直接寫進資料庫（紀錄裡寫「寫到：Cloudflare D1 資料庫」）。

## 7. 把自己設成管理員（審核優惠要用）

1. Cloudflare → **D1 SQL Database → tw-deals → Console**
2. 貼上（換成你登入網站用的 Gmail）→ **Execute**：

```sql
insert into admins(email) values ('你的 Gmail');
```

不用先登入過網站。之後要加別人當管理員也是這樣。

做完檢查：重新整理網站（有登入），右上角多一個 **審核**，數字是等你看的優惠。
按「上架」之後，**一小時內**會出現在網站上（清單每小時匯出一次）。

## 8. 上線後檢查

用手機打開網站，一項一項試：

- [ ] 清單有你上架的優惠，最下面寫「優惠每小時更新…（最後更新 幾月幾日 幾點）」
- [ ] 選「離我最近」→ 允許定位 → 卡片上出現「📍 幾百公尺・某某門市」
- [ ] 切到「地圖」→ 看得到附近的店，點一家會列出能用的優惠跟「導航」
- [ ] 登入 → 按卡片上的 ♡ → 換一台裝置登入同一個帳號，收藏還在
- [ ] 右下「＋ 投稿優惠」送一筆 → 審核頁看得到它，標「網友投稿」
- [ ] 隔天中午前：GitHub Actions 的 crawl 是綠勾，審核頁有新的待審核

有一項不對，把畫面截圖貼給 Claude。

## 9. Google Search Console（讓 Google 搜得到）

網站已經有的 SEO（不用動）：網頁標題跟說明、分享到 LINE／FB 的預覽圖（`og.png`）、sitemap、robots.txt、
結構化資料、404 頁，還有每次部署會把上架中的優惠直接寫進網頁，搜尋引擎不跑 JavaScript 也讀得到。

還差的是跟 Google 說「這個網站是我的，來收錄」：

1. 打開 https://search.google.com/search-console ，用你的 Gmail 登入
2. 左上角 **新增資源** → 右邊 **網址前置字元** → 填 `https://tw-deals.pages.dev/` → **繼續**
3. 驗證方式選 **HTML 標記**，會給你一行 `<meta name="google-site-verification" content="一串字">`
4. **把 content 裡那串字貼給 Claude**（不是祕密），它會填進 `wrangler.toml` 的 `GOOGLE_SITE_VERIFICATION` 推上去，自動重新部署
5. 等部署完（約 3 分鐘）回到 Search Console 按 **驗證**
6. 左邊 **Sitemap** → 填 `sitemap.xml` → **提交**

做完會看到：Sitemap 狀態「成功」。Google 收錄要幾天到幾週，之後可以在 **成效** 看到大家搜什麼字找到網站。

之後買了自己的網域：`wrangler.toml` 的 `SITE_URL` 改成新網址，Search Console 再加一次新網址。

---

## 管理優惠怎麼用（管理員）

網站右上角 **審核** → 「管理優惠」，六個分頁：

| 分頁 | 做什麼 |
|---|---|
| 待審核 | 爬蟲抓到的、網友投稿的。每筆可以 **上架**、**編輯**、**不要**；左邊勾選可以一次處理好幾筆。標「可能是同一檔」的是同品牌同檔期，看一下是不是重複 |
| 已上架 | 網站上看得到的。內容有錯直接 **編輯**，活動取消了就 **下架** |
| 不要的 | 按過「不要」、下架的、自動去重拿掉的。按錯了可以 **改回上架** |
| 網友提議 | 網友提議修改內容、回報要下架的，會列出原本的跟想改成的差在哪、理由、資料來源、誰提的。按 **採用** 就套用到網站上 |
| 折扣碼 | 大家分享的折扣碼。看是不是真的，按 **公開** 就會出現在首頁；標「個人推薦碼」的會另外列一列（一個人同一家只能放一個）；已公開的也可以 **拿掉** |
| 意見回饋 | 大家從「我的 → 回報問題／給建議」或頁尾送來的問題跟建議，有留聯絡方式的可以回覆；看完按 **處理好了** |
| 點閱人數 | 今天／7／30／90 天內：每天來過幾人、各品牌幾人打開過它的優惠（OKmart、OK超商合在一起算）、各按鈕幾人按過、最多人看的優惠。同一台裝置同一天同一項只算一次，你自己點的不算 |
| 信任名單 | 打開之後，投稿上架＋提議被採用達 N 次的人，之後的投稿、提議直接通過，不用等你審。自動通過的會列在「網友提議」，標「信任名單自動通過」，有問題按 **復原**。也可以把特定的人設成一律通過／一律要審 |

按了上架、編輯、下架，**一分鐘內**網站上就會更新。

按「不要」「下架」「拿掉」之前會先跳確認；按完提示旁邊有 **復原**（8 秒內），過了也能到「不要的」分頁按 **改回上架**，折扣碼則在「折扣碼」分頁最下面「已拿掉」按 **救回來**。

最上面一排：**← 回到優惠**、**👀 看使用者畫面**（登入的一般人看到的樣子，審核按鈕會藏起來）、**🙈 看沒登入的畫面**（沒登入的人看到的樣子，你不會真的被登出）。畫面下方按「回到管理員」就回來。

「點閱人數」分頁：各按鈕旁邊的 % 是**觸擊率**（按過的人 ÷ 來過的人）；下面「轉換漏斗」看咖啡、壽星日、折扣碼每一步掉多少。

分頁上面有 **爬蟲來的自動上架** 開關：打開之後，爬蟲整理出的優惠不進「待審核」、直接上架（爬蟲跑完、網站更新時就出現），在「已上架」標「爬蟲自動上架」，有錯再編輯或下架。網友投稿不受影響，照信任名單的規則。關掉就恢復成先審再上架。打開時已經在待審核的那些不會自動上架，要的話全選按上架。

**資料庫用量**：點閱併在每 5 分鐘一次的「在線人數」請求裡送，不多花 Workers 請求；寫入是一台裝置一天每一項一筆，表只留 180 天。

重複的優惠（同品牌、同檔期、價錢一樣、標題幾乎一樣）爬蟲寫入前會先擋，每次部署也會清一次，留已上架、說明比較完整的那筆。

## 之後的例行工作

| 多久 | 做什麼 |
|---|---|
| 每天（有空時） | **審核** → 待審核、網友提議，把爬蟲抓到的、網友投稿和提議的看過 |
| 每月 | Cloudflare → **Workers & Pages → tw-deals** 看請求數；Anthropic Console 看花費；GitHub → Settings → Billing 看 Actions 分鐘數 |
| 每季 | 重抓分店：`python -m crawler.osm_stores`，commit、push（會自動部署） |

## 出事的時候

| 狀況 | 怎麼辦 |
|---|---|
| 網站打不開 | Cloudflare → tw-deals → **Deployments**，找上一個正常的版本 → **⋯ → Rollback** |
| 能看清單、不能登入 | 多半是後端額度用完（隔天恢復），或 `GOOGLE_CLIENT_ID`、Google 的「已授權 JavaScript 來源」沒對上網址 |
| 資料庫被改壞 | D1 有 Time Travel：Cloudflare → D1 → tw-deals → **Time Travel**，可以還原到過去 7 天內的任何時間點（免費版） |
| 爬蟲紅叉 | 點進去看哪一步，截圖給 Claude；常見的是 Anthropic 帳戶沒餘額 |
| Token 外流 | 步驟 3 最後一段：Roll 換新的、更新 GitHub Secret |

## 本機開發（Claude 用）

```bash
npm install
```

```bash
npm run dev
```

會在 http://localhost:8788 跑起跟線上一樣的環境（網頁＋/api＋本機 D1，資料在 `.wrangler/`，不會碰到線上資料庫）。
測試：`python build.py && cd jstest && node run_all.js`（前端）、`npm run test:worker`（後端）、`python -m unittest discover tests`（爬蟲）。
