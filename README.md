# tw-deals（暫定名）— 全台優惠整理站

從「壽星日」分出來的新站：整理全台灣各種有檔期的優惠，每天自動爬蟲更新、過期自動下架，並在地圖上顯示附近有哪些優惠。

規劃見 [PLAN.md](PLAN.md)。目前做完 P1（可以瀏覽、篩選示範資料，還不能登入），P2 爬蟲程式寫好了，還沒接上 AI 跟資料庫。

## 檔案

| 檔案 | 用途 |
|---|---|
| `template.html` | 前端原始碼，改畫面改這裡 |
| `build.py` | `offers.json` + `template.html` → `index.html` |
| `index.html` | 成品（build.py 產生，不要手改） |
| `offers.json` | 示範資料，品牌和優惠都是虛構的 |
| `schema_v1.sql` | 資料表、權限、自動過期，貼進 Supabase SQL Editor 跑 |
| `config.example.js` | 複製成 `config.js` 填 Supabase 網址和 anon key；沒有的話用示範資料 |
| `jstest/` | jsdom 測試 |
| `schema_v2_crawl.sql` | 記錄爬蟲整理過哪些文章 |
| `schema_v3_meal_slots.sql` | 用餐時段（早餐／午餐／下午茶／晚餐／宵夜）跟優惠限定時間 |
| `schema_v4_auth_favorites.sql` | 收藏（跟著帳號）、管理員、審核權限 |
| `schema_v5_submissions.sql` | 網友投稿：一律待審核、記到投稿人名下、每天 10 筆上限 |
| `schema_v6_kinds.sql` | 11 種分類 |
| `crawler/kinds.py` | 分類清單（跟前端同一份），舊資料用關鍵字猜分類 |
| `vendor/supabase.min.js` | Supabase SDK（登入用，跟壽星日同一版 2.117.3） |
| `logo.svg` | logo：地圖釘＋％ |
| `crawler/` | 新聞優惠爬蟲：`sources.py` 來源、`prefilter.py` 標題初篩、`extract.py` AI 整理、`store.py` 寫入、`crawl.py` 入口 |
| `tests/` | 爬蟲測試（不連網、不呼叫 AI） |
| `data/crawled/` | 爬蟲每天整理出的優惠（資料庫開好前的備份，GitHub Actions 自動存回來） |
| `crawler/osm_stores.py` | 從 OpenStreetMap 抓全台連鎖店位置 → `data/stores_osm.json`（每季重抓） |
| `crawler/import_stores.py` | （選用）把分店匯進資料庫；網站不需要，網站讀 `stores.json` |
| `crawler/import_backlog.py` | 資料庫開好後跑一次，把 `data/crawled/` 匯進去待審核 |
| `dbtest/` | 用 PGlite 實際執行 schema，檢查可重複執行、過期判斷、權限（`cd dbtest && npm install && node run.mjs`） |
| `FREE_TIER_PLAN.md` | 長期免費方案規劃：Supabase 還是 Cloudflare |
| `SETUP.md` | 上線步驟：Supabase、Cloudflare、Google 登入、管理員，含免費額度估算 |
| `site/` | `python build.py --site` 產生，整個資料夾上傳 Cloudflare（不進 git） |
| `.github/workflows/crawl.yml` | 每天自動跑爬蟲（排程寫 07:30，GitHub 常延遲，實際約 10:40～12:40） |

## 改前端的流程

```bash
python build.py
cd jstest && npm install && node run_all.js
```

爬蟲：

```bash
pip install -r crawler/requirements.txt
python -m unittest discover tests        # 測試
python -m crawler.crawl --dry-run        # 試跑：只列出會送去整理的文章，不花錢
python -m crawler.crawl --limit 3        # 真的整理 3 篇（需要 ANTHROPIC_API_KEY）
```

用真實爬蟲資料預覽（還沒審核的）：`python build.py --preview` → `preview.html`

本機預覽：`python -m http.server 8766`，打開 http://localhost:8766/ 。

## 資料授權

分店位置來自 OpenStreetMap（© OpenStreetMap contributors，ODbL 授權）。網站地圖右下角已標出處；
網站上的 `stores.json` 就是這份資料的公開版本，檔案裡標了 ODbL 授權跟出處；之後改格式也要保留。

## 版本紀錄

- 2026-11-10：長期免費方案規劃（FREE_TIER_PLAN.md）：壽星日 Supabase 額度用爆，比較另開 Supabase 帳號、全放 Cloudflare（Workers＋D1）、完全不要後端三條路，建議全放 Cloudflare；SETUP.md 先標暫停
- 2026-11-10：為了不超過免費額度：分店改放網站自己的 `stores.json`（Cloudflare 靜態檔，流量不限），不從 Supabase 讀；讀優惠只拿要用的欄位；`python build.py --site` 產生要上傳的 `site/` 資料夾；SETUP.md 改寫成完整上線步驟，附 Supabase、Cloudflare、GitHub、Claude API 的用量估算

- 2026-11-09：真實分店位置：從 OpenStreetMap 抓全台 80 個連鎖品牌、21,209 家店（7-11 5,954、全家 3,629、萊爾富 1,723、全聯 1,073…），沒寫縣市的用附近的店補；品牌別名統一（7-Eleven／OKmart…）；地圖一家店一個點、點下去列出能用的優惠；線上模式分店要用才載；預覽版用真實分店；import_stores 匯入資料庫
- 2026-11-09：付款方式篩選先拿掉（篩選列、投稿勾選、爬蟲、資料庫欄位都拿掉；卡片上的付款限制文字照舊）；schema_v6 改名 schema_v6_kinds.sql、只留分類
- 2026-11-09：分類細分成 11 種（超商、量販超市、手搖飲、咖啡、速食、早餐早午餐、火鍋燒肉、日式、吃到飽、甜點麵包、其他餐廳），可以複選；拿掉「任何付款都能用」；網友投稿表單＋「你最近投稿的」；審核頁標網友投稿；爬蟲也收量販超市；data/crawled 舊資料重新分類；schema_v5、v6
- 2026-11-09：爬蟲結果每天存回 repo（data/crawled，先補回 11/5～11/9 共 166 筆）；資料庫開好後用 import_backlog 匯入；build.py --preview 用真實資料預覽
- 2026-11-05：新 logo（地圖釘＋％）；Google 登入，收藏改成跟著帳號；管理員審核頁（上架／不要／全部上架，標出可能重複）；schema_v4
- 2026-11-05：篩選區改版（每行一個問題：吃什麼／幾點吃／哪一天／其他，按鈕樣式統一、選中用深色）；加地圖（Leaflet＋OpenStreetMap）、收藏（存在這台裝置）、離我最近＋導航；介面用字改白話；拿掉「優惠類型」下拉
- 2026-11-05：用餐時段篩選（早餐 05:00–10:30、午餐、下午茶、晚餐、宵夜 21:00 以後，標出「現在」）；卡片顯示優惠限定時間；爬蟲讓 AI 抽出限定時間、照時間算時段；schema_v3
- 2026-11-05：第一次真的用 AI 整理（3 篇 → 24 筆，對照原文日期價格全對）；報告加「可能重複」標記跟費用估算
- 2026-11-04：寫好 Supabase 建置步驟（SETUP.md）；schema 用 PGlite 實際跑過（15 條檢查）；前端、爬蟲支援新格式金鑰（sb_publishable／sb_secret）
- 2026-11-04：P2 爬蟲：三立新聞網、NOWnews 兩個來源（其他家 robots.txt 不允許 AI 使用）、標題初篩、Claude 整理成結構化優惠、去重、記錄看過的文章、GitHub Actions 每天跑、15 條測試
- 2026-11-04：P1 骨架：精簡版前端（分類、有效時間、縣市、類型、付款方式、搜尋、排序）、schema_v1（品牌／分店／優惠分開、台灣時間過期、pg_cron 每天自動下架）、示範資料、38 條測試
- 2026-11-04：開 repo，寫規劃；推上 GitHub（私人 repo）；第一批範圍定為餐飲＋超商
