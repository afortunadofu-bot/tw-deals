# 長期免費方案規劃

2026-11-10 寫。起因：壽星日已經把 Supabase 免費額度用爆了，tw-deals 原本規劃也放 Supabase，在考慮另開一個新帳號。
這份比較幾條路，給一個建議。

> **2026-11-10 決定走 A，已經做完**。上線步驟見 [SETUP.md](SETUP.md)。實作跟這份規劃的差別：
> 清單每小時匯出一次（不是審核當下立刻重產，Cloudflare Pages 沒辦法從後端觸發部署）；資料表由部署、爬蟲自動建，不用手動貼 SQL。

## 先講結論

**建議走 A：tw-deals 不用 Supabase，整個放 Cloudflare。**

- 清單（每個人都會看的部分）每天由爬蟲產生成靜態檔，放 Cloudflare，流量不限、不會暫停
- 只有登入、收藏、投稿、審核才需要後端，用 Cloudflare 的 Workers（小程式）＋ D1（資料庫），免費額度比這個站會用到的大幾十倍
- 不用再開 Supabase 帳號，也不會跟壽星日搶額度

代價：Supabase 那套（SQL、登入）要改寫成 Cloudflare 版，大約要做 1～2 天。

## 為什麼不建議另開 Supabase 帳號

1. **額度是算在「組織」上的**。Supabase 的流量（一個月 5 GB）、登入人數是整個組織共用；同一個組織裡壽星日用爆了，tw-deals 放進去也一起被限制。
   這就是為什麼不能直接在原帳號開第二個專案。
2. **開新帳號拿免費額度，條款上是灰色地帶**。我沒找到 Supabase 明文寫「可以」或「不行」，但它有合理使用政策（Fair Use Policy），
   超用的組織會被限制；用多個帳號繞過額度，被認定違規的風險在你身上，被停的時候兩個站可能一起出事。
   如果真的要走這條，開之前請你自己讀一次 Supabase 的服務條款跟 Fair Use Policy，或寫信問客服。
3. **就算開了，問題還在**：
   - 流量 5 GB 一樣會滿（tw-deals 每打開一次網頁要讀優惠清單）
   - 7 天沒人用會暫停
   - 超過額度後的寬限期只有一次，第二次直接限制（網站會讀不到資料）
   - 免費專案只有 2 個，以後再有新站還是同樣的問題

## 三條路比一比

| | A. 全放 Cloudflare（建議） | B. 新 Supabase 帳號 | C. 完全不要後端 |
|---|---|---|---|
| 清單 | 每天產生靜態檔，Cloudflare 流量不限 | 每次打開網頁從 Supabase 讀 | 每天產生靜態檔 |
| 登入 | Google 登入，Worker 驗證 | Supabase 登入 | **沒有** |
| 收藏 | 跟著帳號，換手機還在 | 跟著帳號 | 只存在這支手機的瀏覽器 |
| 投稿 | 網站上填，存 D1 | 網站上填，存 Supabase | 連到 Google 表單 |
| 審核 | 網站上的審核頁 | 網站上的審核頁（已經做好） | 在 GitHub 上看檔案、改狀態 |
| 會不會暫停 | 不會 | 7 天沒人用會 | 不會 |
| 流量上限 | 清單不限；登入相關一天 10 萬次請求 | 一個月 5 GB | 不限 |
| 條款風險 | 無（正常用一個帳號） | 灰色 | 無 |
| 要做多久 | 1～2 天 | 照 SETUP.md，約 1 小時 | 半天 |
| 之後的新站 | 同一套可以照抄 | 沒有名額了 | 同一套可以照抄 |

C 最省事，但你之前說「有收藏就要有登入」，C 做不到換裝置同步收藏，所以不建議。

## A 的架構

```
GitHub Actions（每天）
  爬蟲 → 新優惠寫進 D1（待審核）
  → 把「已上架、還沒過期」的優惠匯出成 offers.json
  → 連同網頁一起部署到 Cloudflare Pages

使用者打開網頁
  → 讀 Cloudflare 上的 offers.json、stores.json（靜態檔，不限流量）
  → 要登入、收藏、投稿、審核時，才打 /api/…（Cloudflare Worker → D1）
```

- **過期下架**：offers.json 每天重新產生時就濾掉過期的；網頁本身也會濾（現在就有），所以不需要 pg_cron
- **審核後多久上架**：你在審核頁按「上架」，Worker 會立刻重新產生 offers.json，不用等隔天
- **Google 登入**：用 Google 官方的登入按鈕拿到身分證明（ID token），Worker 用 Google 公開的金鑰驗證，再發一個登入 cookie。
  Google Cloud 那邊的設定跟 SETUP.md 步驟 8 差不多，只是不經過 Supabase
- **權限**：Supabase 靠資料庫規則（RLS）擋，D1 沒有這個功能，改成 Worker 程式裡檢查：只能讀寫自己的收藏、投稿一律待審核、每天 10 筆、
  只有管理員能審核。這些規則現在都有測試，改寫後照樣要測
- **爬蟲寫資料庫**：從 GitHub Actions 用 Cloudflare 的 API Token 寫 D1（取代 SUPABASE_SERVICE_KEY）

## A 的用量估算

以一天 2,000 次打開網頁、其中 200 人有登入估（比現在預期的多很多）：

| 項目 | 免費額度 | 估計用量 | 用到幾成 |
|---|---|---|---|
| Cloudflare Pages 靜態檔流量 | 不限 | 一次約 0.3 MB（壓縮後），一天約 0.6 GB | 不限 |
| Pages 部署次數 | 一個月 500 次 | 每天 1 次＋審核上架時重產，一個月約 60～100 次 | 約 2 成 |
| Workers 請求 | 一天 10 萬次 | 登入的人一人約 5 次，一天約 1,000 次 | 1% |
| D1 讀取 | 一天 500 萬列 | 一天幾萬列 | 1% 以下 |
| D1 寫入 | 一天 10 萬列 | 一天幾百列（新優惠約 36 筆＋收藏、投稿） | 1% 以下 |
| D1 容量 | 一個資料庫 500 MB、帳號總共 5 GB | 一年約 10 MB（一天約 36 筆優惠） | 2%／年 |
| GitHub Actions | 一個月 2,000 分鐘 | 爬蟲＋部署一天約 3 分鐘，一個月約 90 分鐘 | 5% |
| Claude API | 要錢 | 一個月約 US$5 | |

最先會碰到的是 Pages 每月 500 次部署，但要一天部署十幾次才會到。
Cloudflare 這些免費額度用完是「當天停止服務」，不會自動扣錢（沒綁信用卡就不可能扣）。

D1 讀寫額度是 2026 年 9 月起才開始嚴格執行，數字以 Cloudflare 官方頁面為準。

## A 要做的事（等你說好）

1. D1 資料表：把 `schema_v1`～`v6` 改寫成 SQLite 版（優惠、品牌、爬蟲紀錄、收藏、管理員、投稿）
2. Worker：`/api/me`、`/api/favorites`、`/api/submit`、`/api/review`，Google 登入驗證、權限規則
3. 前端：拿掉 supabase-js，改讀 `offers.json`、打 `/api/…`
4. 爬蟲：寫 D1、匯出 offers.json、部署（GitHub Actions 用 Cloudflare API Token）
5. 測試：現有前端、權限測試改成對 Worker 跑
6. SETUP.md 改寫：Cloudflare 帳號裡開 D1、建 API Token、Google 登入、設管理員

你要做的事會變少：不用開 Supabase、不用貼 SQL；改成在 Cloudflare 建一個 API Token 貼到 GitHub Secrets、Google 登入設定、把自己設成管理員。

## 壽星日

這份只規劃 tw-deals，壽星日不動。如果之後壽星日也想脫離 Supabase 的限制，同一套做法可以用，到時候另外評估。

## 資料來源

- [Supabase 帳單 FAQ（寬限期、超用後限制）](https://supabase.com/docs/guides/platform/billing-faq)
- [Supabase 流量額度](https://www.supabase.com/docs/guides/platform/manage-your-usage/egress)
- [Cloudflare D1 價格與免費額度](https://developers.cloudflare.com/d1/platform/pricing/)
- [Cloudflare Pages 限制](https://developers.cloudflare.com/pages/platform/limits)
