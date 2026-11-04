# tw-deals（暫定名）— 全台優惠整理站

從「壽星日」分出來的新站：整理全台灣各種有檔期的優惠，每天自動爬蟲更新、過期自動下架，並在地圖上顯示附近有哪些優惠。

規劃見 [PLAN.md](PLAN.md)。目前做完 P1：可以瀏覽、篩選示範資料，還不能登入。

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

## 改前端的流程

```bash
python build.py
cd jstest && npm install && node run_all.js
```

本機預覽：`python -m http.server 8766`，打開 http://localhost:8766/ 。

## 版本紀錄

- 2026-11-04：P1 骨架：精簡版前端（分類、有效時間、縣市、類型、付款方式、搜尋、排序）、schema_v1（品牌／分店／優惠分開、台灣時間過期、pg_cron 每天自動下架）、示範資料、38 條測試
- 2026-11-04：開 repo，寫規劃；推上 GitHub（私人 repo）；第一批範圍定為餐飲＋超商
