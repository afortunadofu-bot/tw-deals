# 好康地圖－全台優惠整理（repo：tw-deals）

從「壽星日」分出來的新站：整理全台灣各種有檔期的優惠，每天自動爬蟲更新、過期自動下架，並在地圖上顯示附近有哪些優惠。

規劃見 [PLAN.md](PLAN.md)，上線步驟見 [SETUP.md](SETUP.md)。整個站放在 Cloudflare 的免費方案（為什麼見 [FREE_TIER_PLAN.md](FREE_TIER_PLAN.md)）。

## 架構

```
GitHub Actions
  crawl.yml（每天）   新聞 → Claude 整理 → D1（待審核）＋ data/crawled/（git 備份）
  deploy.yml（每小時） D1 已上架、沒過期的 → offers.json → 有變才部署到 Cloudflare Pages

Cloudflare Pages
  index.html、offers.json、stores.json   靜態檔，流量不限：看清單完全不經過後端
  /api/*（functions/ → worker/api.mjs）  Google 登入、收藏、投稿、審核 → D1
```

## 檔案

| 檔案 | 用途 |
|---|---|
| `template.html` | 前端原始碼，改畫面改這裡 |
| `build.py` | `offers.json`（示範資料）+ `template.html` → `index.html`；`--site` 產生要部署的 `site/`；`--preview` 用真實爬蟲資料 |
| `index.html` | 成品（build.py 產生，不要手改） |
| `offers.json` | 示範資料，品牌和優惠都是虛構的（線上的 `site/offers.json` 是另一個，從資料庫匯出） |
| `logo.svg` | logo：地圖釘＋％ |
| `pages/`、`site_updates.json` | 關於、服務條款的內文；站上「更新紀錄」的內容（給一般人看的白話版，使用者看得到的改動都要補一筆） |
| `privacy.html` | 隱私權政策，網址是 `/privacy`（Google 登入的「品牌」頁要填） |
| `og.png`、`icon-*.png` | 分享預覽圖、手機主畫面圖示（`python tools/make_images.py` 產生） |
| `schema.sql` | D1 資料表（全部 if not exists，部署、爬蟲時自動執行） |
| `worker/api.mjs` | 後端：Google 登入驗證、收藏、投稿（每天 10 筆、一律待審）、審核（只有管理員）。權限都在這裡檢查 |
| `functions/api/[[path]].js` | Cloudflare Pages 把 `/api/*` 交給 `worker/api.mjs` |
| `wrangler.toml` | Cloudflare 設定：D1 資料庫編號、Google 用戶端 ID（都不是祕密） |
| `crawler/` | 新聞優惠爬蟲：`sources.py` 來源、`prefilter.py` 標題初篩、`extract.py` AI 整理、`store.py` 寫入、`crawl.py` 入口 |
| `crawler/kinds.py` | 分類清單、品牌別名（前端、後端同一份，有測試檢查） |
| `crawler/d1.py` | Python 連 D1（Cloudflare REST API）、自動建表 |
| `crawler/publish.py` | 從 D1 匯出 `site/offers.json`、把過期的改成 expired |
| `crawler/import_backlog.py` | 資料庫剛開好時跑一次，把 `data/crawled/` 匯進去待審核 |
| `crawler/osm_stores.py` | 從 OpenStreetMap 抓全台連鎖店位置 → `data/stores_osm.json`（每季重抓） |
| `data/crawled/` | 爬蟲每天整理出的優惠（GitHub Actions 自動存回來，等於免費備份） |
| `jstest/` | 前端 jsdom 測試（假後端 `fake_api.js`、假 Google 登入） |
| `worker/test.mjs` | 後端測試：Node 內建 SQLite 跑真的 `schema.sql`，自己產 RSA 金鑰簽假的 Google token |
| `tests/` | 爬蟲測試（不連網、不呼叫 AI；用 sqlite3 模擬 D1） |
| `.github/workflows/crawl.yml` | 每天自動跑爬蟲（排程寫 07:30，GitHub 常延遲，實際約 10:40～12:40）；也能手動匯入舊資料 |
| `.github/workflows/deploy.yml` | 每小時匯出優惠、有變才部署；推程式上 main 也會部署 |

## 開發

```bash
python build.py
cd jstest && npm install && node run_all.js     # 前端
```

```bash
node worker/test.mjs                             # 後端（Node 22.13 以上）
```

```bash
pip install -r crawler/requirements.txt
python -m unittest discover tests                # 爬蟲
python -m crawler.crawl --dry-run                # 試跑：只列出會送去整理的文章，不花錢
```

跑起跟線上一樣的環境（網頁＋/api＋本機 D1）：`npm install`，再 `npm run dev`，打開 http://localhost:8788 。
只看畫面的話 `python -m http.server 8766` 也可以（沒有 offers.json，會顯示示範資料）。

用真實爬蟲資料預覽（還沒審核的）：`python build.py --preview` → `preview.html`

## 資料授權

分店位置來自 OpenStreetMap（© OpenStreetMap contributors，ODbL 授權）。網站地圖右下角已標出處；
網站上的 `stores.json` 就是這份資料的公開版本，檔案裡標了 ODbL 授權跟出處；之後改格式也要保留。

## 目標使用者（TA）與首頁安排

**主要 TA**（2026-11-13 改）：20–40 歲上班族為主、學生為輔。不是只找最便宜的，是台灣人愛「賺到」的感覺：買一送一、第二件折、滿額禮、滿千送百、買多少打折、週年慶。預算可以高，會為了滿額禮多買一點、也願意吃好一點，只要划算。常揪朋友同事一起買，多半從 Threads／IG／Dcard 點進來。
**次要 TA**：家裡負責採買的人，看量販、即期品、特賣會。

**他們打開的時間**：早餐、午餐前、下午茶（飲料買一送一）、晚餐、宵夜（超商即期品）。

**首頁怎麼排（預設「為你推薦」）**
1. 最上面第一列跟著時段換：早餐划算吃、午餐划算吃（買送、第二份折）、下午茶買一送一揪同事、晚餐吃好一點（聚餐、吃到飽）、宵夜超商速食。
2. 清單分數：現在這個時段用得到 > 大家點開／收藏／說還能用 > 上次來之後才上架 > 今天最後一天 > 划算感（買送、滿額送、多件折、折很多）> 自己常看的那一類（只記在自己手機）。便宜只小加一點。
3. 另外收「百貨專櫃」（週年慶、專櫃滿額禮）跟「美妝藥妝」（屈臣氏、康是美、寶雅買多少打折），首頁有一列「專櫃滿額禮、美妝買多打折」。每天微微洗牌，同一家不連著、同一類不連三張。
3. 滑下去一直有新東西：第 10 張後面「你常看的〇〇」（還沒有就放「大家說還能用的」），第 24 張後面「滑這麼多還沒決定？抽一個」，滑到底寫接下來一週還有幾個要開始。
4. 超商、量販的打折對 TA 比較沒感覺：分類按鈕放後面、推薦分數扣一點、不連著出現；超商即期品那列白天放在後面，傍晚 5 點後才放前面。
5. 特賣會照「有沒有人想去」：美妝、服飾、3C、零食、咖啡、酒、旅展、開倉、知名品牌加分；玉石、古董、名床家具、專業展、公會辦的 B2B 展扣分，太冷門的不放首頁。
6. 護城河靠時間累積的資料：大家回報的「還能用」、點開熱度、每個人的偏好，別人抄不走。

## 版本紀錄

- 2026-11-13：體驗檢查：加到主畫面改成看完 2 個優惠／滑三個畫面後才問；地圖 fitBounds 只用台灣本島的點、按地圖分頁捲到地圖；小連結加大點擊範圍；flabel 不斷行；跑馬燈熱門排除冷門特賣會、非食物；詳細頁 0 票改成請大家回報；miniWhen 小卡日期短寫
- 2026-11-13：地點查經緯度 v3：名稱有樓層、棟別的去掉再查（中友百貨C棟13F → 中友百貨）、地址去掉幾樓、最後用門牌結構化查（第一段要剛好是那個號碼）；v2 查到的沿用、沒查到的重查
- 2026-11-13：地點查經緯度改 v2：先查場地名稱（縣市要對）、再查地址（路名要對），都不合就不放地圖；v1 只照地址查會放錯（世貿被比對到忠孝東路），換版本時全部重查
- 2026-11-13：類型加「其他」、優惠種類加 other（migrate 檢查分類＋優惠種類）；投稿表單「要投稿什麼」（一般／特賣會／贈品／每週固定／折扣碼）、哪裡複選（chips）、地點 venue_name（特賣會必填、Google 地圖確認、地址自動選縣市）、每週幾（加在說明前面）；後端 submit/編輯/提議存 venue_name；crawler/geocode.py 匯出時用 OpenStreetMap Nominatim 把地點換成經緯度（一次最多 15 個、隔 1.1 秒、geocode_cache 不重查）；卡片、詳細頁 Google 地圖／導航連結
- 2026-11-13：TA 第二版（上班族為主、愛賺到感）；KINDS 加「百貨專櫃」「美妝藥妝」（schema check、kinds.py、worker、前端；migrate_offers_categories 改成檢查全部分類都在才跳過）；prefilter 收滿額／多件折／週年慶與百貨藥妝店名；extract 提示改收週年慶、專櫃滿額禮、藥妝買多折；forYouScore 改用 dealFeel、便宜只 +0.4；首頁 counterHtml 一列；時段列改划算感
- 2026-11-13：推薦碼不預設是投稿者自己的：codes 加 owner 欄位（ensure_columns 自動補），表單選推薦碼才出現「誰的」；拿掉一人一家一個的限制；首頁、管理員顯示「〇〇的推薦碼」
- 2026-11-13：KINDS_SHOW（按鈕順序，手搖咖啡在前、超商量販在後）；forYouScore 超商 −0.6、量販 −1.2、非食物 −3、特賣會 +saleInterest；diversify 超商量販不連著；即期品列白天往後；saleInterest（熱門／冷門關鍵字＋熱度）< 0 的特賣會不上首頁
- 2026-11-13：重新定義 TA（見上方「目標使用者」）；預設排序改「為你推薦」（forYouScore＋diversify）、首頁第一列照時段換（slotRailHtml）、清單穿插（withBreaks）、滑到底（endHtml）、偏好 twdeals.aff 只存在手機
- 2026-11-13：卡片縮小：card-foot 跟 .meta 包進 .card-bot 同一排（放不下才換行），回報按鈕改短字「👍 還能用｜👎 不能用｜✏️ 有錯」＋人數，完整文字放 aria-label
- 2026-11-12：抽一個骰子動畫（rollDice，window.__PICK_MS 給測試設 0）；即期品卡片改 .mini 樣式（即期品打折中、幾折、到幾點剩多久）；.rail／.now-row 加 scroll-padding 不貼邊；/api/pulse 多回 hot（最近 7 天 o: 點開最多 5 個），跑馬燈 feedItems() 跟最近動態輪流、第一名每隔一則出現；投稿快捷按鈕實心品牌色；說明頁拿掉自己的深淺色按鈕
- 2026-11-12：修正管理員切換使用者／沒登入畫面回來收藏被舊快照蓋掉（切換時重新抓 /api/me，收藏變動同步 REAL_ME）
- 2026-11-12：詳細頁推薦卡片等高（grid-auto-rows:1fr、標題最多兩行、日期一行省略）
- 2026-11-12：回報表單拿掉聯絡欄位，登入的自動附帳號（表單上寫出是哪個信箱）；`GET /api/my-feedback` 我的回報（處理進度）；管理員意見回饋顯示名字＋信箱；深淺色在頁面之間同步（pageshow／storage／visibilitychange 重新套用，說明頁一樣）
- 2026-11-12：防呆：審核的「不要／下架」、折扣碼「不要／拿掉」先跳確認視窗（`confirmBox`，寫是哪一筆、可以救回來）；做完提示旁邊「復原」（`toastUndo`，8 秒）；折扣碼管理也列出已拿掉的（排最後、有「救回來」）。說明頁（常見優惠等）右上角「◐ 深淺色」切換，跟網站的 `twdeals.theme` 同步
- 2026-11-12：骰子面板 `#pickSheet`：底部骰子先打開面板（從哪裡抽：全部／收藏／附近；吃什麼、預算，跟清單篩選同一套 state），顯示從幾個裡面抽，按「🎲 抽一個」才抽；從收藏抽也套用吃什麼／預算／縣市／還能用／搜尋（`pickFilterOk`）
- 2026-11-12：主畫面圖示：`tools/make_images.py` 產生圓角透明角的 icon-192／512（any）、滿版底色＋logo 縮在安全區的 icon-maskable-512（Android 自己裁形狀）、滿版不透明的 icon-180（iPhone 自己切圓角）；底色改淡橘 #FFF1EB；manifest 帶 purpose
- 2026-11-12：外觀可選（跟手機／淺色／深色，`html[data-theme]`＋localStorage `twdeals.theme`，head 先套用不閃；build 時把所有 `prefers-color-scheme: dark` 規則改成「沒選淺色就跟系統」＋「選了深色」兩份，說明頁也跟）；加到主畫面彈出視窗（第二次來、4 秒後、一週最多一次、不要再問，Android 叫系統安裝、iPhone／其他寫步驟，我的 → 加到主畫面也開它）；常見優惠頁手機上表格改卡片；問候改早安／午安／晚安
- 2026-11-12：地圖下面「離你由近到遠」清單（照目前篩選、每個優惠取最近的分店、最多 40 個，沒位置先請他給）；`data/seed_codes.json` 折扣碼範例（整理自 TVBS 11 月懶人包，publish 每次部署放一次：同店同碼有了就略過、含被拿掉的，過期不放）；咖啡說明拿掉 Claude、Cloudflare 字樣；壽星日卡片按鈕改成等高網格
- 2026-11-12：店家頁：`state.brand`（照 `brandKey` 合併別名），卡片店名變成按鈕、詳細頁「看這家的全部 N 個優惠」，店家頁不管「哪一天」（之後開始的也列），上面一塊店名＋今天能用／之後開始／收藏／分店數＋分享；網址 `?b=店名`（pushState，返回鍵回全部，分享連結直接打開）。`/api/pulse` 多 `totals`（累計整理的優惠、會員、來過人次、收藏、回報次數，跟熱度一起快取 60 秒），首頁「好康地圖到現在」數字卡
- 2026-11-12：首頁「今天有 N 個好康」下面一排快捷：投稿優惠、分享折扣碼、請我喝咖啡（點閱 qa_*）。管理員「🙈 看沒登入的畫面」：onMe 記住真正的登入（REAL_ME／REAL_ADMIN），畫面上當作沒登入、不會真的登出，localStorage `twdeals.asUser=guest`；看別人畫面時點閱也不算。點閱人數：各按鈕加觸擊率（按過的人 ÷ 來過的人），「看到」類不列；加轉換漏斗（咖啡：看到提示＋清單卡→打開說明→點去 BMC；壽星日；折扣碼），清單咖啡卡記 coffee_card_seen
- 2026-11-12：請喝咖啡文案改得自然一點：拿掉「每個月都是我自己出」，咖啡卡改成「覺得好用的話，請我喝杯咖啡」，說明改「每個月的開銷大概是這些」
- 2026-11-12：折扣碼 v2：`codes` 加 `kind`（public／referral）、`last_up`、`last_down`（舊表由 `crawler/d1.py ensure_columns` 補欄位）；投票時記最近回報時間，卡片寫「最近回報：還能用／不能用了・多久前」；拿掉一人一天 10 個（只留一天 200 個防程式灌）；個人推薦碼另外一列、標出來，一個人同一家只能放一個；審核頁標推薦碼
- 2026-11-12：特賣會來源：`crawler/sources.py` 加 `Twtc`（台北世貿展覽行事曆表格，只挑消費展 `CONSUMER_EXPO`，已結束的不列，內頁只取日期、時間、館別、主辦，body 標明「消費展」）、`Accupass`（搜 特賣／特賣會／開倉／清倉／出清／員購 各 12 筆，標題要像特賣會才收，內文只用 schema.org Event 的名稱、起訖、地點、說明，已結束的不送 AI）；`Source.wants()` 取代直接呼叫 prefilter；`fetch_body` 回空內文＝記成看過、不花 AI 錢。AI 說明加消費展、Accupass 的收法（說明用自己的話整理、不照抄）。不收新光三越（隱私權政策第十條禁止爬蟲、AI 擷取）。請喝咖啡說明改成列 Claude API、AI 開發工具訂閱、Cloudflare（人多要升級），不寫金額
- 2026-11-12：特賣會、贈品小樣：分類加「特賣會」「贈品小樣」（kinds.py、worker、前端、schema.sql 的 check）；offers 表的 check 改不了，`crawler/d1.py migrate_offers_categories` 在 ensure_schema 一開始照新 schema 建 offers_v2、整批搬、筆數對才刪舊表改名（中斷了下次接著做；沒有外鍵；D1 Time Travel 可還原）；先篩標題加特賣／清倉／小樣／試用品／免費領等字（不要求餐飲字眼）；AI 說明加兩種的收法、新欄位 venue（特賣會沒地點不收，兩種都不分用餐時段），寫進 venue_name；首頁「近期特賣會」「免費領贈品、小樣」兩列
- 2026-11-12：分享折扣碼：新表 `codes`（店名、代碼、說明、在哪用、到期、來源、狀態、還能用／不能用了次數）；`POST /api/code`（要登入、一天 10 個、同店同碼擋重複、管理員與信任名單直接公開）、`GET /api/codes`（公開、快取 60 秒、過期不列、不露出分享人）、`POST /api/code-vote`（不用登入、可收回）、`GET /api/codes-admin`、`POST /api/code-review`（管理員）。首頁「大家分享的折扣碼」一列（一按複製、👍👎、分享卡），我的 → 分享折扣碼，審核頁多「折扣碼」分頁；/guide 指到首頁；隱私權政策補上
- 2026-11-12：常見優惠：`guide.json`（超商／量販即期品時段、折扣、怎麼查、資料來源；優惠代碼官方頁；外送新戶）由 build.py 產生 `/guide`（進 sitemap，頁面上用台灣時間標「現在打折中」），也塞進首頁 `/*__GUIDE__*/`：首頁最上面「現在 N 家超商即期品打折中」（跨午夜的時段也算），沒有的話寫下一個幾點開始；首頁多「每週固定」一列（`weekdaysOf` 挑出來，今天能用的排前面）；「我的」加常見優惠。時段是整理 2025～2026 的公告與報導，`guide.json` 的 `checked` 記最後確認日期
- 2026-11-11：預計花費篩選（`priceOf`：滿 N 元→N、N 杯 M 元→M、M 元→M，「加／折／送 N 元」不算；標題沒有再看說明；四級 $～$$$$，可複選，沒寫價錢的不列）；配色統一橘紅（--brand #f0562f、--hot #d9381e），深色模式整組重調；`dealHeadline` 補「滿 N 折 M」「滿 N 送」「加 N 元升級」「折 N 元」「N 杯 M 元」；推薦改成同一家最多 4、你可能也會喜歡 6（同類型、同品牌最多 2，不夠補熱門），列表帶品牌圓跟優惠大字；副標拿掉「過期拿掉」；跑馬燈改成標籤＋整行，放不下就捲完（7 秒換一則，reduced-motion 改兩行）；電腦版底部那排變浮動膠囊、面板改置中
- 2026-11-11：QA 一輪修正：toast 被底部那排蓋住（bottom 改 96px）；篩選／我的面板打開時 pushState，手機返回鍵是收面板不是離開網站，焦點移進面板、關掉回到原按鈕，詳細頁打開焦點到「關掉」；分享、收藏 40px、卡片下面按鈕 36px；清單說明兩行；上方提示用 `:has()` 一次只顯示一條（收藏快結束＞新上架＞加到主畫面）；清單一次畫 40 張，IntersectionObserver／「再看 N 個」補，換條件重來，分享連結指到後面的會先畫到它。請喝咖啡：清單第 20 張後一張咖啡卡＋說明裡的花費表，金額寫在 `COST`（AI 每月約 NT$300，照爬蟲每天印出的用量 US$0.25～0.30／天換算；想做的一天三次約 NT$900）
- 2026-11-11：App 版首頁第一階段：「好康地圖」那條照舊固定在最上面，下面「今天有 N 個好康」跟著捲；搜尋＋「篩選」按鈕、吃什麼一排留在首頁，幾點吃／哪一天／縣市／收藏／還能用收進從下面滑上來的面板（`.filters.sheet`，按鈕上寫選了幾個、面板下面寫看幾個結果）；沒選條件時首頁多兩列「今天最後一天」（橫滑）、「大家都在收藏」（前三）；卡片加品牌圓形縮寫與優惠大字（`dealHeadline` 從標題抓買 N 送 N、第 N 杯 X 折、X 元…）；底部一排優惠／地圖／抽一個／收藏／我的，投稿、請喝咖啡、加到主畫面、分享、壽星日都收進「我的」，原本的浮動按鈕藏起來。意見回饋：新表 `feedback`，`POST /api/feedback`（不用登入，5～1000 字，全站一天 300、登入的人一天 10 則）、`GET /api/feedback`、`POST /api/feedback-done`（管理員），審核頁多「意見回饋」分頁；隱私權政策補上
- 2026-11-11：選日期改成自己畫的兩週格子（不再 showPicker＋scrollIntoView，手機上那樣會一捲就關掉），更後面的日期用原生 input；「選日期」按鈕寫出選了哪天。請喝咖啡：角落改成有字的「☕ 請喝咖啡」，說明寫清楚錢花在哪（AI 整理新聞、升級付費方案、做新功能）；在剛幫到人的時候輕輕問一次（收藏到第 3 個、按還能用、抽第 3 次），第一次來不問、一週最多一次；詳細頁最下面也有。點閱新增 coffee_seen／coffee_nudge／coffee_go，看得到「看到→打開→真的點去 BMC」三段轉換。小數據所導流：清單第 6 張後面一張壽星日介紹（可 ✕ 兩週）、詳細頁最下面一行，連結帶 utm_source=tw-deals；點閱 promo_seen／promo_bday／promo_brand
- 2026-11-11：修「選日期」：日曆 input 也有 .chip，點它被 bindChips 當成選了 data-when=undefined，日曆馬上被藏起來；改成只認 `.chip[data-when]`，按「選日期」時直接 showPicker()、不能選過去。新上架提示列出最新 3 個（點了開詳細頁），最近動態那行改成可以點；點閱記 `feed`
- 2026-11-11：🎲 抽一個分三種：從清單（照目前篩選）、從收藏（收藏裡今天能用的，不管篩選；沒登入先請他登入）、從附近（目前清單裡 2 公里內，沒有放寬到 5 公里；沒位置先問位置、載分店）；再抽一次沿用同一種；點閱分開記 pick／pick_fav／pick_near
- 2026-11-11：🎲 幫我抽一個（從目前篩出來、今天能用的隨機抽，詳細頁可再抽一次）；🔥 熱門前 3 名（收藏×2＋👍−👎，至少 3 分）；今天最後一天寫還剩幾小時；「👍 有人說還能用」篩選、很多人說不能用的排到後面；我的收藏改成照樣套用吃什麼／幾點吃／縣市／搜尋（「哪一天」不套用），被藏起來的寫出幾個、可一鍵清掉；卡片下面「有錯／結束了」放不下就自己一整行。管理員：審核頁打開會捲到最上面，「← 回到優惠」改成黑底，爬蟲自動上架改成開關樣式放在分頁上面；「👀 看使用者畫面」暫時藏起審核（記在 localStorage `twdeals.asUser`），下面一顆「回到管理員」
- 2026-11-11：Google Search Console 用「HTML 檔案」驗證：`functions/google63fde25685d9acd8.html.js` 在那個網址直接回驗證內容（Pages 會把 .html 靜態檔轉址，Google 不吃轉址）。驗證通過後要一直留著
- 2026-11-11：管理員「爬蟲來的自動上架」開關（`meta.crawl_auto`，`POST /api/crawl-auto`）：打開時爬蟲寫入直接 approved、`reviewed_at` 填當下，記在新表 `auto_published`，「已上架」標「爬蟲自動上架」。點閱人數：新表 `stats(day, key, n)`，key 是 `o:優惠id`（打開詳細頁）或 `btn:按鈕`（固定清單 `TRACK_BUTTONS`），網頁同一台裝置同一天同一項只送一次，併在每 5 分鐘的 `/api/ping` 裡、關網頁前剩的走 `/api/track`（keepalive），管理員自己不記、示範模式不記；`GET /api/stats?days=` 給管理員，品牌在前端照別名表加總；整點順便刪 180 天前的。審核頁多「點閱人數」分頁（今天／7／30／90 天：每天來過幾人、各品牌、各按鈕、最多人看的優惠）。隱私權政策、SETUP.md 一起更新
- 2026-11-11：星期幾才有：前端從標題、條件找「每週三」「週一至五」「平日」「週末」（日期後面括號裡的星期不算），卡片標「週三才有」，今天不是那天另外提醒；沒寫結束日又上架滿 30 天的卡片提醒「可能已經結束」，管理員「已上架」排在說不能用的後面、其他的前面；店名照 `crawler/kinds.py` 的別名表統一（publish 匯出跟前端都換，OKmart→OK超商），同一家的其他優惠才找得齊
- 2026-11-11：詳細頁整理：手機上按鈕兩個一排、提議修改／回報下架各自一整行；內容太長可以在裡面捲（後面的清單不跟著捲）；下面列出同一家的其他優惠（不夠再補同類型的，照收藏數排），點了直接換過去；點開時記一筆上一頁，手機按「返回」是關掉詳細頁不是離開網站；分享連結進來的關掉後網址整理乾淨；「什麼時候」不再重複寫剩幾天
- 2026-11-11：提議修改、回報下架改得很明顯：每張卡片下面一排「👍 還能用／👎 不能用了／✏️ 有錯／結束了」，取代原本右上角小小的 ⚑。「還能用嗎」不用登入（`/api/vote`、votes 表，只記次數；同一台裝置由網頁記著只算一次），票數放在 /api/pulse 一起快取；👎 多於 👍 且至少 3 人時卡片標警告，管理員「已上架」分頁排到最前面；登入的人按 👎 直接打開回報下架。點卡片打開詳細頁（條件、付款、來源、最近 3 家分店、收藏、分享、投票、提議、回報；分享連結打開也直接顯示）。清單上方列出目前的篩選條件，按 ✕ 拿掉
- 2026-11-11：站上多了「關於」「服務條款」「更新紀錄」三頁（照壽星日的寫法；內文在 `pages/`、站上更新紀錄寫在 `site_updates.json`，build.py 套共用外框產生），首頁頁尾一排導覽；收藏的優惠明天前結束會在上面提醒（一天按掉一次）；來第二次以上會問要不要加到主畫面（Android／電腦叫出系統安裝視窗，iPhone 寫出要按哪裡），`sw.js` 只為了能安裝，不快取任何東西，沒網路時給一頁中文說明
- 2026-11-10：小數據所品牌頁（afortunadofu-bot/celinefubrandpage）產品列表加上好康地圖；SETUP.md 補「管理優惠怎麼用」；審核頁裡把咖啡按鈕也藏起來（會蓋到字）
- 2026-11-10：去重補強：不同新聞寫的開始日常差兩三天，改成結束日相同、開始日差 7 天內就比對；「買一送一」＝「買1送1」。只有「買1送1」這種小數字的標題要像八成才算同一筆（避免把不同口味的霜淇淋活動合併）。線上資料預估再清掉 23 筆重複
- 2026-11-10：所有登入的人都能「提議修改」或「回報下架」（卡片右上角 ⚑），一定要寫理由跟資料來源；管理員在「管理優惠 → 網友提議」看到原本的跟想改成的差在哪、理由、來源、誰提的、被採用過幾次，可以採用、不採用。「信任名單」：管理員打開後，投稿上架＋提議被採用達 N 次（預設 3）的人，之後的投稿、提議自動通過，自動通過的列在提議分頁、可以復原；也能把特定的人設成一律通過／一律要審。「你最近投稿的」也列出提議跟被採用次數；投稿表單的來源提示加上 FB、IG、PTT、Dcard
- 2026-11-10：參照壽星日補細節：上方那條一直留在畫面上、回到最上方、「♥ 我的收藏」（不管條件，收藏的全部列出來）、請我喝咖啡（Buy Me a Coffee）、每張卡片可以分享（手機用系統分享、電腦複製連結，連結打開直接跳到那張卡片並閃一下）、分享整個網站。篩選：幾點吃可以複選、哪一天可以選日期、排序多「最多人收藏」。留存與互動：卡片寫幾人收藏、上次來之後新上架的標「新」並可「只看新的」、上方顯示目前約幾人在看＋今天幾人來過＋最近動態（有人收藏了／新上架）。在線人數用 5 分鐘一格計數（/api/ping、/api/pulse，熱度一分鐘快取），不記是誰；隱私權政策跟著更新
- 2026-11-10：重複的優惠只留一筆：同品牌、同檔期、價錢數字一樣、標題幾乎一樣的視為同一筆（`crawler/dedupe.py`）。爬蟲寫入前先比對，每次部署也會清一次現有的重複（留已上架、說明較完整的那筆，其他改成「不要的」，按錯可以改回）。PTT、Dcard 省錢版評估後不收：PTT 的 robots.txt 封鎖 Claude 的爬蟲、內容只授權「參考」用途；Dcard 直接擋自動程式（403），繞過去等於規避防護
- 2026-11-10：審核頁改成「管理優惠」：待審核／已上架／不要的三個分頁、搜尋、篩類型、勾選批次處理、每筆都能編輯（借用投稿表單）、已上架的可以下架；管理員自己投稿直接上架。按了上架一分鐘內網站就看得到（網頁讀完 offers.json 再問 /api/changes，不用等每小時匯出）。爬蟲補漏：NOWnews 看前 3 頁（原本 1 頁）、標題篩選多收「最低199元」「整桌5折」這類寫法，NOWnews 消費分類有優惠字眼就收
- 2026-11-10：頁面最下面加上小數據所的品牌頁尾（跟壽星日同一個，連到品牌頁、壽星日、Bandary、RelateStats、Threads），頁尾加問題回報信箱
- 2026-11-10：站名改成「好康地圖－全台優惠整理」：好記的「好康地圖」加上說明在做什麼的「全台優惠整理」（手機主畫面短名還是「好康地圖」）
- 2026-11-10：填上 Google 登入用戶端 ID（登入開始能用）；新增隱私權政策頁 `privacy.html`（Google 登入要發布給所有人用，必填），頁尾加連結、放進 sitemap
- 2026-11-10：站名改成「好康地圖」（比「全台優惠整理」好記；網路上沒找到同名，haokangmap.com／.tw 當時都還沒人註冊）；標題、分享預覽圖、主畫面圖示跟著換
- 2026-11-10：站名定為「全台優惠整理」；SEO：網頁標題跟說明、canonical、分享預覽（og.png）、結構化資料、robots.txt、sitemap.xml、404 頁、手機主畫面圖示；部署時把上架中的優惠先寫進網頁（搜尋引擎不跑 JavaScript 也讀得到）；Search Console 驗證碼可以在 wrangler.toml 設
- 2026-11-10：開好 Cloudflare D1 資料庫 tw-deals，`wrangler.toml` 填上 database_id
- 2026-11-10：後端從 Supabase 改成 Cloudflare（Pages＋Functions＋D1）：清單改讀每小時匯出的 `offers.json`（靜態檔，流量不限、不會暫停）；Google 登入改用 Google 官方按鈕＋後端驗證，不用用戶端密鑰；收藏、投稿、審核改打 `/api`，權限在 `worker/api.mjs` 檢查（後端測試 54 項）；爬蟲改寫 D1；新增 `deploy.yml` 自動部署；拿掉 Supabase 的 schema、SDK、config.js；SETUP.md 改寫成 Cloudflare 版
- 2026-11-10：長期免費方案規劃（FREE_TIER_PLAN.md）：壽星日 Supabase 額度用爆，比較另開 Supabase 帳號、全放 Cloudflare（Workers＋D1）、完全不要後端三條路，建議全放 Cloudflare；SETUP.md 先標暫停
- 2026-11-10：為了不超過免費額度：分店改放網站自己的 `stores.json`（Cloudflare 靜態檔，流量不限），不從 Supabase 讀；讀優惠只拿要用的欄位；`python build.py --site` 產生要上傳的 `site/` 資料夾；SETUP.md 改寫成完整上線步驟，附 Supabase、Cloudflare、GitHub、Claude API 的用量估算
- 2026-11-17：分享預覽跟著今天換（crawler/share_cards.py）：publish 改首頁 title／description／og（今天幾個好康、買一送一幾個、最划算三個），畫 og.png 跟 og/<編號>.png（Pillow＋deploy.yml 快取的思源黑體，沒有就沿用舊圖）；分享單一優惠改用 /o/<編號>（functions/o/[id].js 回預覽 meta 再跳 /?o=）
- 2026-11-17：每日貼文：share_cards 畫 post.png（1080×1350，今天最划算 6 個，同類最多 2、同種最多 3）＋ post.txt／post.html（noindex，存圖、複製文字）；審核頁「📣 今天的貼文」
- 2026-11-18：每日貼文文字改成真人口吻（她說很 AI 文）：開頭四句輪流、一行「品牌 標題」、只有今天最後一天／明天截止才補一句，拿掉 emoji 開頭、🔥、👉、hashtag、IG 那句；post.html 預設發 Threads、加「打開 Threads」
- 2026-11-18：OWASP Top 10 檢查：不用登入的回報加 vote_log（IP＋日期雜湊前 6 碼，同人同日同筆一次、一天 60 次、只能收回自己今天按的、匿名回饋一天 5 則、ping 每分鐘 10 次）；/api/changes 沒上架的只回 id、status；build.py 產生 _headers（X-Frame-Options、CSP frame-ancestors／object-src／base-uri／form-action、Permissions-Policy）；Leaflet 加 SRI
- 2026-11-19：分類加「外送」「交通旅遊」（kinds.py、worker、template、schema；d1 遷移自動重建 check）；prefilter 收 TPASS／Taiwan PASS／機票／叫車，EXCLUDE 拿掉「補助」「國道」；extract 提示寫收錄規則；data/seed_offers.json＋publish.seed_offers 放管理員查證過的優惠；seed_codes 加 Uber 930回家
- 2026-11-23：更新紀錄頁（/updates）加寫回饋的表單（build.py UPD_FEEDBACK，送 /api/feedback，page=/updates，沒登入照樣有每日上限）
- 2026-11-23：回報問題、更新紀錄搬到首頁上面：常用那排加「💬 回報問題／建議」（data-qa=feedback）、加「🆕 最近更新」那行（build.py 換 __LATEST_UPDATE__ 成 site_updates.json 第一筆標題）；jstest t36
- 2026-12-02：折扣碼卡片點店名打開詳細（#codeInfo：代碼、出處、官方代碼頁、看這家全部優惠）；OFFICIAL_CODE_PAGES 放查證過的官方代碼頁（肯德基 kfcclub.com.tw/coupon）；搜尋／店家頁清單最上面列出符合的折扣碼（codeHitsHtml）；jstest t37
- 2026-12-08：折扣碼改成照店家分組（codeGroupsHtml／codeRow）：店名一次、每個代碼一行可直接複製、代碼多的店家排前面；首頁、搜尋、店家頁共用；拿掉 codeCard
- 2026-12-09：loading 頁（#splash，body 開頭 inline script 加 html.splash-on，資料到了或 2.5 秒淡出，sessionStorage 一次開站一次）；小彩蛋 8 個（eggOnce day/week/session/ever 記在 twdeals.eggSeen、twdeals.eggs=off 關掉、「我的」有開關、reduced-motion 不放動畫）；jstest t38
- 2026-12-11：搜尋改寫（qMatch：空白分詞全部要中、BRAND_ALIASES＋SYN_GROUPS 同義字、fold 統一 臺/台 撻/塔、比對分類；找不到用 KIND_HINTS 猜類別給 #qKind 按鈕）；crawler/kfc_codes.py 每次 publish 同步肯德基官網 QueryCoupons（submitted_by kfc-official／kfc-official-gone）；jstest t39、test_kfc_official_codes_sync
- 2026-12-22：護城河 L0+L1+L4。robots 擋 offers.json/stores.json；terms 06 補彙編著作；頁尾轉載提醒。蜜罐浮水印 data/canary.json：假優惠進 offers.json（publish.py load_canary_offers，只進檔案不進預渲染/meta）、假代碼進 /api/codes（worker CANARY_CODES），前端 id>=9000000（CANARY_MIN）一律濾掉。Cloudflare 後台清單見 防爬設定.md。jstest t40、test_canary_offers_registry
- 2026-12-22：護城河 A1+A2。A2 蜜罐：首頁藏一個人眼看不到的連結 a.trap→/api/offers-all（.trap 移出畫面、tabindex -1、aria-hidden、nofollow；robots 已擋 /api/），worker HONEYPOTS 誤觸就記一筆回 404。A1 偵測：schema bot_hits（ip_hash 鹽過雜湊不存原始 IP、留 30 天），worker logBot，管理員看 /api/bot-hits（總數、同 IP 併組、最近 50 筆）。只記蜜罐、不記一般請求。jstest t41、worker 蜜罐＋報表測試
- 2026-12-22：有人爬就通知。worker maybeAlert：踩蜜罐時發 env.BOT_ALERT_WEBHOOK（Discord content／Slack text 都吃），meta bot_alert_at 節流 10 分鐘、只報數量不含 IP；functions onRequest 傳 waitUntil 不擋回應。設定見 防爬設定.md
- 2026-12-23：護城河 B1 社群。每個優惠可以留現場情報（tips 表）：要登入才能留、信任名單直接公開、其他人管理員看過才公開（沿用 proposals/codes 的信任名單機制）。worker 端點 tip（投稿）、tips?offer_id=（公開清單，對外只給「網友」＋時間不露真名）、tip-vote（有幫助，vote_log key t:）、tips-admin／tip-review（管理員）；pulse 多帶 tips{id:n}、review counts 多帶 tips。前端：詳細頁 d-tips 區塊＋留言框（loadTips/submitTip/tipHelpful）、卡片「💬 N 則情報」、管理員「情報」分頁（renderTipsAdmin、data-tipreview）。測試：jstest t42、fake_api tips、worker 情報留言區塊
- 2026-12-24：服務條款「彙編著作」補上線。12-22 改到 terms.html（build.py 的產物，每次 build 會蓋掉），線上其實一直沒有；改在源頭 pages/terms.html。about／terms 的內文只改 pages/，不要改根目錄那份。隱私權政策補上現場情報、好康通知、蜜罐紀錄
- 2026-12-24：護城河 B3 好康通知（Web Push）。網頁「我的 → 好康通知」開關（initPush/setPush），worker push-sub／push-unsub（只收瀏覽器廠商的推播位址，不記帳號、不記 IP），D1 push_subs。crawler/push.py＋.github/workflows/push.yml 每天台灣 11 點發一則：24 小時內新上架 → 今天最後一天 → 都沒有就不發；meta push_day 擋重複；21 點後不發；404/410 從名單拿掉。金鑰：tools/setup_push.py（私鑰進 GitHub Secrets、公鑰進 wrangler.toml VAPID_PUBLIC_KEY）；公鑰空白時網站不顯示開關、排程直接跳過。開通時再寫 site_updates.json。jstest t43、worker 好康通知、PushTest
- 2026-12-24：好康通知開通：VAPID 金鑰設好（公鑰在 wrangler.toml、私鑰在 GitHub Secrets），「我的」出現開關
- 2026-12-24：push.py 沒有名單時印出「今天有幾個瀏覽器登記過」（vote_log 的 p: 紀錄），分辨手機沒送到還是登記後被刪
- 2026-12-29：Search Console sitemap「無法擷取」：檔案正常，是 pages.dev 共用網址常見狀況。改走：首頁最下面的文字連結（`landing.home_links` 塞進 `<!--__DEAL_LINKS__-->`）讓 Google 順著找到每一頁；`crawler/indexnow.py` 部署後通知 Bing（一天一次，KEY 本來就要公開）
- 2026-12-29：各店、各主題優惠頁 `crawler/landing.py`：`/deals/`（目錄）、`/deals/7-eleven`、`/deals/coffee`、`/deals/new-year`…，每次匯出優惠時重做，進 sitemap、有 canonical 跟分享資訊；網址固定、不到 2 個優惠的先 noindex。首頁支援 `/?q=`；頁尾加「各店優惠」。店家、主題連結用格子（名稱、幾個、最划算的一句），不用圓框（celine：醜）
- 2026-12-29：優惠大字重寫：dealHeadline（網頁）跟 share_cards.headline（分享圖）同一套規則、同一份考題 tests/headline_cases.json。修掉千分位逗號（6,999 元變 999 元）、小數、原價、「點 N 元以上」、第 2 杯 N 元；priceOf 一起修。搜尋加單向同義字 SYN_ONEWAY（尿布、珍奶、冰淇淋、飯店…）；會員／付款標籤用 limitT，不再出現「限需…」
- 2026-12-28：上線的網站不再出現示範優惠：#list 有預先放好的就設 WAITING，render() 先不畫，讀到 offers.json 才換；讀不到留著預先放好的。offers.json 在 <head> 就先抓（window.__early）；initLive 不等登入狀態。dedupe：有寫／沒寫結束日的合併（留有寫的，store 會補上結束日）、同結束日但中途才報的、同一份特價清單挑不同標題的。publish.west_year 民國年換西元。fix_offers 可以改說明裡的一段（detail）；拿掉一筆要演唱會票根的
- 2026-12-28：護城河 L2（worker/gate.mjs）。offers.json、stores.json 改先過 functions/*.json.js：程式 UA、不是從本站網頁讀的 403，每分鐘 20 次／每天 300 次 429（data_reads），放行那份的假優惠帶券號「月日＋代號」；/api/changes 最多回頭 3 天（原本填 2000 年能拉走整個資料庫）；/o/<編號> 擋程式、不再露出假優惠；上線的首頁用 esbuild 拿掉註解（原本註解寫了蜜罐在哪），測上線那份：`JSTEST_HTML=site/index.html`；robots 擋 AI 訓練爬蟲、不擋 AI 搜尋；管理員「點閱人數」最下面看誰在爬。之前寫的 Cloudflare Bot Fight Mode／限速要有自己的網域才有，pages.dev 用不了
- 2026-12-28：總瀏覽人次：#liveNow、頁尾 #footVisits（pulse totals.visits，daily_visits 加總）
- 2026-12-28：太舊的自動下架（crawler/stale.py，每次匯出時跑）：沒寫結束日的新聞優惠 30 天、週週檔期／出清 7 天；固定日子、最近 14 天有人說還能用、網友投稿、官方頁不動。部署紀錄會列出每一筆
- 2026-12-28：重複優惠合併放寬（crawler/dedupe.py _same_story）：不同網址、標題有同一個優惠、說明重疊 55% 以上就算同一件；沒寫結束日的留最新的，新一篇來時更新原本那筆、不算新增。線上 305 筆試跑合併 35 筆，部署紀錄會列出每一筆
- 2026-12-28：push-e2e.yml：手動按一次就用真的 Chrome 把「打開通知→收到→關掉」走一遍（tools/push_e2e.mjs）；push.py --test 發測試通知不佔今天那一則
- 2026-12-28：好康通知：改由 deploy.yml 部署完順便發（GitHub 定時排程晚 6 小時）；開通知每一步記次數（btn:push_*，管理員也算，push.py 沒名單時會印出來）；initPush 登記失敗不再顯示開著、每天重新登記一次
- 2026-12-28：data/offer_fixes.json：對照原文後要修的優惠，部署時由 publish.py fix_offers 套用（編號＋原標題都對上才改）
- 2026-12-28：補類別。新增「親子」分類（首頁一列、rail_kids 統計）；新增官方活動頁來源 crawler/official.py（漢神、京站、啄木鳥藥局、ORBIS、THE BODY SHOP、遠雄海洋公園、義大；遠百、寶雅對 GitHub 主機回 403，不收），用 Haiku 整理、各有每日上限不佔新聞額度，沒寫截止日的在官網消失就自動下架；about 改掉「每一筆都有人看過」（爬蟲來的其實是自動上架）
- 2026-12-28：好康通知的開關把結果留在下面（#pushMsg，不只跳小提示），LINE／FB／IG／Threads 內建瀏覽器會說要用瀏覽器開；打開成功時用 showNotification 跳一則確認。她的 Android 一直沒登記到（vote_log 0 次），真 Chrome 對線上實測登記正常
- 2026-12-28：pushManager.subscribe 在連不上 FCM 時會一直等、不報錯（全新 Chrome 設定檔 3 次都卡超過 40 秒）。加「設定中」、20 秒逾時說明，晚點連上由 pushDone 自動補登記
- 2026-12-24：發現 12/5 起 ANTHROPIC_API_KEY 失效（401），每篇都整理失敗、20 天沒有新優惠，但排程顯示成功。crawl.py 加 all_failed：3 篇以上全部失敗就回 1，GitHub 會亮紅燈寄信。金鑰要換 Secret 才會恢復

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
