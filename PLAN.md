> **2026-11-10 更新**：後端從 Supabase 改成 Cloudflare（Pages＋Functions＋D1），原因跟比較見 [FREE_TIER_PLAN.md](FREE_TIER_PLAN.md)。
> 下面提到 Supabase、RLS、pg_cron 的地方是當初的規劃，實作以 README 跟 SETUP.md 為準。

# 好康地圖（全台優惠整理站）：規劃

寫於 2026-11-04。從「壽星日」（birthday-deals）分出來的新站，暫定名稱 `tw-deals`，正式名稱未定。

## 為什麼開獨立 repo

資料表跟功能跟壽星日差很多（檔期、自動下架、爬蟲每天跑）。放在同一個 repo 很容易把新站的東西誤傳到壽星日的線上站。
壽星日的 `publish.py` 是把整個 `birthday-deals/` 資料夾傳上 Cloudflare，所以這個 repo 刻意放在 `birthday deals` 資料夾外面。

## 跟壽星日最大的不同

| | 壽星日 | 全台優惠站 |
|---|---|---|
| 優惠壽命 | 常態，一年才改一次 | 多半有檔期（週年慶、節日、限時、刷卡活動） |
| 資料量 | 約 300 筆，人工維護得來 | 可能幾千筆，主要得靠爬蟲 |
| 過期處理 | 剩 14 天轉紅色就夠 | 一定要自動下架 |
| 地點 | 品牌分店 | 品牌分店，加上單點活動（市集、快閃店、展覽） |
| 條件 | 會員種類 | 會員、信用卡／行動支付、滿額、限時段 |

注意：壽星日的爬蟲（`scraper.py`、`fetch_stores.py`）都是手動跑，從來沒有排程過。這裡的排程是從頭做。

## 從壽星日沿用

- 前端：`template.html` + `build.py` 單檔架構、PWA、篩選與卡片、「我用過了」回報、留言、投稿、審核後台
- 地圖：Leaflet + OpenStreetMap、`offer_stores` 分店表、`nearest_offer_stores()`、`offer_stores_in_bounds()`、`fetch_stores.py` + 品牌別名檔
- 後端：Supabase RLS、投稿一律 pending、每日上限、自動核可（壽星日 v144）
- 部署：Cloudflare Worker、邊緣快取（`worker/offers-cache.js`）、`publish.py`
- 測試：`jstest/` harness 跟 mock
- 慣例：錯誤訊息一律中文（`zhErr()`）、使用者看得到的改動要寫更新紀錄、系統掛了先上「系統更新中」banner、SQL migration 可重複執行

## 新做或改的

### 1. 資料欄位

新的 schema 從 v1 開始，不接續壽星日那 170 版 migration。

- `starts_at` / `ends_at`：檔期，到期自動隱藏
- `category`：餐飲、百貨、超商、美妝、交通、旅遊、3C 等
- `deal_type`：折扣、滿額送、買一送一、贈品、刷卡回饋、點數加倍
- `payment_req`：限哪張信用卡或哪種行動支付
- `source_url`、`source_tier`、`crawled_at`、`content_hash`：爬蟲比對「新的還是改過的」

### 2. 定期爬蟲

```
GitHub Actions cron（每天早上）
  → 各來源一支 adapter（規則各自獨立）
  → LLM 把文章整理成固定欄位（Haiku）
  → 去重：品牌＋檔期＋內容 hash
  → 寫進 crawl_queue（pending）
  → 官方來源（tier 1）自動核可，其他進審核後台
Supabase pg_cron（每天半夜）
  → ends_at 已過的標成過期
```

所有來源遵守 robots.txt、限制抓取頻率（照 `scraper.py` 的寫法）。

### 3. 地圖

- 有分店的優惠：`offer_stores`
- 單點活動：offer 本身存座標
- 新增：「今天有效／這週有效」篩選、點太多時合併顯示（clustering）

## 資料來源候選

2026-11-04 查各家新聞 robots.txt 的結果：聯合新聞網明文禁止 LLM 使用、自由時報跟中時封鎖 ClaudeBot、
ETtoday 的 AI 使用要付費授權，所以新聞來源先只收三立新聞網（明確允許 ClaudeBot）跟 NOWnews（沒有限制）。


1. 品牌官網或官方 LINE 活動頁（最可信，每個品牌一支 adapter）
2. 新聞媒體的優惠分類
3. 各銀行信用卡優惠專區
4. PTT 省錢版、Dcard 優惠版（量大、雜訊多）
5. 政府開放資料（文化活動、市集）

## 分階段

| 階段 | 內容 | 做完的樣子 |
|---|---|---|
| P0 | 定名稱、優惠範圍、要不要開新的 Supabase 專案 | 規劃定案 |
| P1 ✅ | 另寫精簡版前端（2026-11-04 決定不從壽星日刪減）、新 schema | 可以瀏覽和篩選種子資料，還不能登入 |
| P2 🚧 | 爬蟲 MVP：三立、NOWnews（2026-11-04 寫好，待接 AI 金鑰跟資料庫）+ GitHub Actions 排程 + 自動過期 | 每天自動進新優惠，過期自動下架 |
| P3 | 地圖：分店、單點活動、照有效日期篩選 | 地圖看得到「附近今天有的優惠」 |
| P4 | 投稿、回報、審核後台、上線、更新紀錄 | 公開網址 |

## P0 待決定

- [x] 網站名稱 → 先用 tw-deals 做，正式名稱之後再定（2026-11-04）
- [x] 優惠範圍 → 第一批只收餐飲＋超商，其他分類等爬蟲穩定再加（2026-11-04）
- [ ] Supabase：免費方案最多兩個專案，確認第二個名額還在
- [ ] 要不要用 Claude API 整理爬到的文章（每月約幾美元；不用就得每個來源手寫解析規則）
- [x] GitHub repo 公開或私人 → 私人（2026-11-04）
