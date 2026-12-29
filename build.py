#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 offers.json 注入 template.html，產生可以直接雙擊開啟的 index.html。

跟壽星日的 build.py 一樣：template.html 是唯一的前端原始碼，index.html 是成品，
不要手改（下次 build 會被蓋掉）。

示範資料的日期寫成「距離今天幾天」（startOffset / endOffset），這裡換算成真的日期。
壽星日的種子資料是常態優惠，寫死日期沒關係；這個站的優惠都有檔期，寫死日期的話
示範資料放兩個月就全部過期，打開來一張卡片都沒有。
「今天」用台灣時間算，在 UTC 的機器（GitHub Actions）上 build 也不會差一天。
"""

import json
import re
import shutil
import sys
import tomllib

from crawler.kinds import BRAND_ALIASES, KIND_HINTS, canon_brand
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
TW = timezone(timedelta(hours=8))


def crawled_offers(today) -> list[dict]:
    """--preview 用：把 data/crawled/ 裡爬蟲抓到、還沒審核的真實優惠，轉成前端的格式。"""
    rows = {}
    for f in sorted((HERE / "data" / "crawled").glob("*.json")):
        for o in json.loads(f.read_text(encoding="utf-8")):
            if o.get("ends_at") and o["ends_at"] < today.isoformat():
                continue
            rows[o["content_hash"]] = {
                "id": "c-" + o["content_hash"][:10], "brand": o["brand_name"], "category": o["category"],
                "title": o["title"], "detail": o.get("detail", ""), "dealType": o.get("deal_type", "discount"),
                "paymentReq": o.get("payment_req", ""), "membership": o.get("membership", ""),
                "startsAt": o.get("starts_at"), "endsAt": o.get("ends_at"), "regions": o.get("regions") or ["全台"],
                "venueName": None, "lat": None, "lng": None, "sourceUrl": o.get("source_url"),
                "sourceTier": o.get("source_tier", 2), "mealSlots": o.get("meal_slots", []),
                "timeFrom": o.get("time_from"), "timeTo": o.get("time_to"),
            }
    return list(rows.values())


SITE_FILES = ["index.html", "privacy.html", "about.html", "terms.html", "updates.html", "guide.html", "logo.svg", "og.png", "icon-180.png",
              "icon-192.png", "icon-512.png", "icon-maskable-512.png", "sw.js"]
AI_TRAIN_BOTS = ("GPTBot", "ClaudeBot", "CCBot", "Google-Extended", "Applebot-Extended", "Bytespider", "Amazonbot", "meta-externalagent")
INFO_PAGES = {   # 檔名：（標題, 說明）。內文在 pages/，更新紀錄從 site_updates.json 產生
    "about": ("關於好康地圖", "好康地圖的優惠從哪裡來、怎麼審核、怎麼養著。"),
    "terms": ("服務條款", "使用好康地圖要知道的事：優惠以品牌公告為準、投稿跟回報的規則。"),
    "updates": ("更新紀錄", "好康地圖每次改了什麼，由新到舊。"),
    "guide": ("常見優惠：超商即期品幾點打折、優惠代碼去哪找",
              "全家友善食光、7-11 i珍食、萊爾富惜福食堂、OK 超商、全聯、家樂福即期品幾點打折、打幾折；肯德基等優惠代碼、外送新用戶優惠去哪裡找。"),
}
GUIDE = json.loads((HERE / "guide.json").read_text(encoding="utf-8"))
FOOT_NAV = '<nav class="foot-nav" aria-label="網站資訊"><a href="/deals/">各店優惠</a><a href="/guide">常見優惠</a><a href="/privacy">隱私權政策</a><a href="/terms">服務條款</a><a href="/updates">更新紀錄</a><a href="/about">關於</a></nav>'


def info_page(title: str, desc: str, body: str) -> str:
    """關於、服務條款、更新紀錄共用的外框，樣子跟 privacy.html 一樣。"""
    css = (HERE / "privacy.html").read_text(encoding="utf-8").split("<style>", 1)[1].split("</style>", 1)[0]
    # 在網站「我的」選了深色：說明頁也跟著（privacy.html 的深色只跟系統，這裡多一份「選了深色」的）
    m = re.search(r':root:not\(\[data-theme="light"\]\)\{([^}]*)\}', css)
    dark_override = f':root[data-theme="dark"]{{{m.group(1)}}}' if m else ""
    return f"""<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}｜好康地圖－全台優惠整理</title>
<meta name="description" content="{desc}">
<link rel="icon" href="icon-180.png">
<!-- 由 build.py 產生，不要手改：內文改 pages/ 或 site_updates.json -->
<style>{css}.foot-nav{{display:flex;flex-wrap:wrap;gap:6px 16px;margin-bottom:8px}}.foot-nav a{{color:var(--muted)}}
.upd h2{{font-size:1.02rem}}.upd .d{{color:var(--muted);font-size:13px;font-weight:600}}
.ufb{{border:1px solid var(--line, #e6e2dc);border-radius:14px;padding:12px 14px;margin:14px 0 22px}}.ufb h2{{font-size:1.02rem;margin:0 0 4px}}
.ufb-sub{{color:var(--muted);font-size:14px;margin:0 0 8px}}.ufb-k{{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:14px;margin-bottom:8px}}
.ufb textarea{{box-sizing:border-box;width:100%;font:inherit;font-size:16px;padding:8px 10px;border:1px solid var(--line, #e6e2dc);border-radius:10px;background:transparent;color:inherit;resize:vertical}}
.ufb-row{{display:flex;align-items:center;gap:10px;margin-top:8px;font-size:14px}}
.ufb button{{font:inherit;font-weight:700;border:0;border-radius:999px;padding:7px 18px;background:#f0562f;color:#fff;cursor:pointer}}.ufb button:disabled{{opacity:.6}}
#ufbMsg.err{{color:#d33}}#ufbMsg.ok{{color:#1a8a4a}}
.tbl{{overflow-x:auto;margin:8px 0 14px}}.guide-t{{border-collapse:collapse;width:100%;min-width:560px;font-size:14px}}
.guide-t th,.guide-t td{{border-bottom:1px solid var(--line, #e6e2dc);padding:8px 6px;text-align:left;vertical-align:top}}
.guide-t thead th{{font-size:13px;color:var(--muted)}}.guide-t small{{color:var(--muted)}}
.guide-t tr.now{{background:rgba(240,86,47,.08)}}.now-tag{{display:inline-block;margin-left:6px;font-size:12px;font-weight:700;color:#fff;background:#f0562f;border-radius:999px;padding:0 8px}}.now-tag[hidden]{{display:none}}
@media (max-width:640px){{.tbl{{overflow:visible}}.guide-t{{min-width:0}}.guide-t thead{{display:none}}
.guide-t,.guide-t tbody,.guide-t tr,.guide-t th,.guide-t td{{display:block;width:auto}}
.guide-t tr{{border:1px solid var(--line, #e6e2dc);border-radius:14px;padding:10px 14px;margin-bottom:10px}}
.guide-t th,.guide-t td{{border:0;padding:3px 0}}.guide-t th{{font-size:17px}}
.guide-t td[data-label]::before{{content:attr(data-label) "　";color:var(--muted);font-size:12.5px;font-weight:700}}}}
{dark_override}</style>
<script>try{{var t=localStorage.getItem('twdeals.theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}}catch(e){{}}</script>
</head>
<body>
<header><div class="wrap">
  <a class="home" href="/"><img src="icon-180.png" alt="">好康地圖</a>
  <a class="back" href="/">← 回首頁</a>
</div></header>
<main class="wrap">
{body}
</main>
<script>function twTheme(){{try{{var t=localStorage.getItem('twdeals.theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;else delete document.documentElement.dataset.theme}}catch(e){{}}}}
addEventListener('pageshow',twTheme);addEventListener('storage',function(e){{if(e.key==='twdeals.theme')twTheme()}});document.addEventListener('visibilitychange',function(){{if(!document.hidden)twTheme()}});</script>
<footer class="wrap">{FOOT_NAV}好康地圖・小數據所・分店位置資料 © OpenStreetMap contributors（ODbL）</footer>
</body>
</html>
"""


# 2026-11-23：更新紀錄頁可以直接寫回饋（送到 /api/feedback，跟首頁「回報問題／給建議」同一個地方，管理員在「意見回饋」看）
UPD_FEEDBACK = """<section class="ufb" id="ufb"><h2>對這些改動有想法？</h2>
<p class="ufb-sub">好用、不好用、想要什麼，直接寫在這裡。不用登入，每一則都會看。</p>
<div class="ufb-k" role="radiogroup" aria-label="回饋種類">
<label><input type="radio" name="ufbKind" value="idea" checked> 建議</label>
<label><input type="radio" name="ufbKind" value="bug"> 有問題</label>
<label><input type="radio" name="ufbKind" value="other"> 其他</label></div>
<textarea id="ufbText" rows="3" maxlength="1000" placeholder="例如：新的回報按鈕很好按／希望可以…" aria-label="回饋內容"></textarea>
<div class="ufb-row"><button type="button" id="ufbSend">送出</button><span id="ufbMsg" role="status"></span></div>
</section>
<script>(function(){
var btn=document.getElementById('ufbSend'),txt=document.getElementById('ufbText'),msg=document.getElementById('ufbMsg');
btn.addEventListener('click',function(){
  var m=txt.value.trim(),k=(document.querySelector('input[name="ufbKind"]:checked')||{}).value||'idea';
  msg.className='';
  if(m.length<5){msg.textContent='多寫幾個字，我才看得懂';msg.className='err';return}
  btn.disabled=true;msg.textContent='送出中…';
  fetch('/api/feedback',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({kind:k,message:m,contact:'',page:'/updates',ua:''})})
  .then(function(r){return r.json().catch(function(){return {}}).then(function(d){if(!r.ok)throw new Error(d.error||'伺服器暫時有問題，等一下再試');return d})})
  .then(function(){txt.value='';msg.textContent='收到了，謝謝你！';msg.className='ok'})
  .catch(function(e){var t=String(e&&e.message||'');msg.textContent='沒送出去：'+(/[\\u4e00-\\u9fff]/.test(t)?t:'網路好像斷了，等一下再試');msg.className='err'})
  .then(function(){btn.disabled=false});
});})();</script>
"""


def build_info_pages() -> None:
    from html import escape
    for slug in ("about", "terms"):
        title, desc = INFO_PAGES[slug]
        body = (HERE / "pages" / f"{slug}.html").read_text(encoding="utf-8")
        (HERE / f"{slug}.html").write_text(info_page(title, desc, body), encoding="utf-8")
    ups = json.loads((HERE / "site_updates.json").read_text(encoding="utf-8"))
    body = '<h1>更新紀錄</h1>\n<p class="updated">好康地圖每次改了什麼，都記在這裡。由新到舊。</p>\n' + UPD_FEEDBACK + "\n".join(
        f'<section class="upd"><div class="d">{escape(u["date"])}</div><h2>{escape(u["title"])}</h2><ul>'
        + "".join(f"<li>{escape(i)}</li>" for i in u["items"]) + "</ul></section>" for u in ups)
    title, desc = INFO_PAGES["updates"]
    (HERE / "updates.html").write_text(info_page(title, desc, body), encoding="utf-8")
    title, desc = INFO_PAGES["guide"]
    (HERE / "guide.html").write_text(info_page(title, desc, guide_body()), encoding="utf-8")


def guide_body() -> str:
    """常見優惠頁：超商、量販即期品時段（表格），優惠代碼、外送新戶去哪找。資料在 guide.json，首頁「現在超商打折中」也用同一份。"""
    from html import escape as e
    g = GUIDE
    slot = lambda ss: "、".join(f"{a}～{'隔天 ' + b if b < a else b}" for a, b in ss)
    rows = "".join(
        f'<tr data-slots="{e(json.dumps(x["slots"]))}"><th scope="row">{e(x["brand"])} <small>{e(x["name"])}</small><span class="now-tag" hidden>現在打折中</span></th>'
        f'<td data-label="時段">{e(slot(x["slots"]))}</td><td data-label="折扣"><b>{e(x["off"])}</b></td>'
        f'<td data-label="什麼東西">{e(x["items"])}<br><small>怎麼查：{e(x["how"])}・<a href="{e(x["src"])}" target="_blank" rel="noopener">資料來源</a></small></td></tr>'
        for x in g["expiring"])
    codes = "".join(
        f'<li><b>{e(c["brand"])}</b>：{e(c["what"])}。{e(c["how"])}。<a href="{e(c["url"])}" target="_blank" rel="noopener">{e(c["label"])} ↗</a></li>'
        for c in g["codes"])
    deliv = "".join(f'<li><b>{e(d["brand"])}</b>：{e(d["what"])}。{e(d["how"])}。</li>' for d in g["delivery"])
    return f"""<h1>常見優惠整理</h1>
<p class="updated">最後整理：{e(g["checked"])}。{e(g["note"])}</p>
<h2>超商、量販即期品幾點打折</h2>
<p>快到期的便當、飯糰、麵包，每天固定時段打折。下面是各家的時段跟折扣，<b>標「現在打折中」的就是這個時間去買有折</b>。</p>
<div class="tbl"><table class="guide-t"><thead><tr><th>哪一家</th><th>時段</th><th>折扣</th><th>什麼東西、怎麼查</th></tr></thead><tbody>{rows}</tbody></table></div>
<h2>優惠代碼去哪裡找</h2>
<p>代碼常常換，網路上的整理很多已經過期。下面是各家自己公布優惠的地方，比較準：</p>
<ul>{codes}</ul>
<h2>外送新用戶優惠</h2>
<ul>{deliv}</ul>
<h2>每週固定的優惠</h2>
<p>像「小北百貨每週三會員日」這種每週固定的，首頁卡片會標「📅 週三才有」，首頁也有一列「每週固定」。今天能用的、哪天才有，一眼就看得到。</p>
<p>大家分享、確認過的折扣碼在<a href="/">首頁</a>「大家分享的折扣碼」，一按就能複製；用過還能用的話按 👍，其他人會更放心。</p>
<p>看到這裡沒寫到的常見優惠或好用的代碼？到<a href="/">首頁</a>「我的 → 投稿優惠」或「回報問題／給建議」告訴我。</p>
<script>
(function(){{
  var d = new Date(Date.now() + 8 * 3600e3), m = d.getUTCHours() * 60 + d.getUTCMinutes();
  var mm = function(s){{ var p = s.split(':'); return +p[0] * 60 + +p[1]; }};
  document.querySelectorAll('tr[data-slots]').forEach(function(tr){{
    var on = JSON.parse(tr.dataset.slots).some(function(s){{ var a = mm(s[0]), b = mm(s[1]); return a <= b ? (m >= a && m < b) : (m >= a || m < b); }});
    if (on) {{ tr.classList.add('now'); tr.querySelector('.now-tag').hidden = false; }}
  }});
}})();
</script>"""


def site_vars() -> dict:
    """wrangler.toml 的 [vars]：Google 登入用戶端 ID（後端驗證用同一個）、網站網址、Search Console 驗證碼。都不是祕密。"""
    return tomllib.loads((HERE / "wrangler.toml").read_text(encoding="utf-8")).get("vars", {})


def google_client_id() -> str:
    return site_vars().get("GOOGLE_CLIENT_ID", "")


def seo_files(site: Path, url: str, today: str) -> None:
    """robots.txt、sitemap.xml、manifest、404 頁。沒有 404.html 的話 Cloudflare 會把亂打的網址都回首頁，
    搜尋引擎會當成一堆重複頁面。"""
    # 網頁開放索引，但整包資料檔（優惠、分店）不給任何機器人抓——那是彙整成果，搜尋引擎讀預渲染的 HTML 就夠了
    (site / "robots.txt").write_text(
        f"User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /offers.json\nDisallow: /stores.json\n\n"
        # 拿內容去訓練 AI 的不給抓；AI 搜尋（OAI-SearchBot、PerplexityBot）會帶人來，不擋
        + "".join(f"User-agent: {b}\n" for b in AI_TRAIN_BOTS) + f"Disallow: /\n\nSitemap: {url}sitemap.xml\n", "utf-8")
    # 安全標頭（OWASP A05）：不准別的網站用 iframe 包（點擊劫持）、不載 Flash 之類的外掛、<base> 不能被改、
    # 表單只能送回自己；鏡頭、麥克風、付款都用不到，位置只給自己（「離我最近」）。
    # 網頁的程式是寫在 HTML 裡的，script-src 還是要允許 inline，所以這裡不限制 script 來源（擋 XSS 靠全部輸出都 esc()）
    (site / "_headers").write_text(
        "/*\n"
        "  X-Frame-Options: DENY\n"
        "  Content-Security-Policy: frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'\n"
        "  X-Content-Type-Options: nosniff\n"
        "  Referrer-Policy: strict-origin-when-cross-origin\n"
        "  Permissions-Policy: camera=(), microphone=(), payment=(), usb=(), geolocation=(self)\n", "utf-8")
    (site / "sitemap.xml").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
        f'  <url><loc>{url}</loc><lastmod>{today}</lastmod><changefreq>hourly</changefreq></url>\n'
        + "".join(f'  <url><loc>{url}{p}</loc></url>\n' for p in ("guide", "privacy", "about", "terms", "updates")) + '</urlset>\n', "utf-8")
    manifest = {"name": "好康地圖－全台優惠整理", "short_name": "好康地圖", "start_url": "/", "display": "standalone",
                "lang": "zh-Hant-TW", "background_color": "#f7f5f2", "theme_color": "#ff5a36",
                "icons": [{"src": "icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
                          {"src": "icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
                          {"src": "icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}]}
    (site / "manifest.webmanifest").write_text(json.dumps(manifest, ensure_ascii=False), "utf-8")
    from crawler.indexnow import KEY            # 公開檔案：讓 Bing 確認通知是我們送的
    (site / f"{KEY}.txt").write_text(KEY, "utf-8")
    (site / "404.html").write_text(
        '<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">'
        '<title>找不到這一頁｜好康地圖－全台優惠整理</title><style>body{font-family:system-ui,sans-serif;background:#f7f5f2;color:#1c1c1e;'
        'display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;text-align:center}a{color:#ff5a36}</style></head>'
        '<body><div><h1>找不到這一頁</h1><p><a href="/">回到好康地圖</a></p></div></body></html>', "utf-8")


def compact_stores(osm: list[dict]) -> dict:
    """stores.json 的格式：品牌、縣市各存一次，分店只存序號，整包小一半多。"""
    brands = sorted({s["brand"] for s in osm})
    counties = sorted({s["county"] for s in osm if s.get("county")})
    bi = {b: i for i, b in enumerate(brands)}
    ci = {c: i for i, c in enumerate(counties)}
    # 這份檔案放上網站就是公開了 OpenStreetMap 的衍生資料，ODbL 要求標出處、用同樣授權
    return {"license": "Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)",
            "b": brands, "c": counties,
            "s": [[bi[s["brand"]], s.get("name") or "", ci.get(s.get("county")), s["lat"], s["lng"]] for s in osm]}


ESBUILD = "esbuild@0.28.2"


def slim(html: str) -> str:
    """上線的首頁拿掉所有註解、把程式壓縮。註解裡寫了蜜罐在哪、哪些是假資料，公開出去等於教人避開；順便讓檔案變小、不好抄。
    <!--__XXX__--> 是 publish.py 要塞東西的位置，要留著。函式、變數最外層的名字不變（esbuild 對一般 script 不會改）。"""
    import re
    import subprocess

    def mini(code: str, loader: str) -> str:
        r = subprocess.run(["npx", "--yes", ESBUILD, "--minify", "--charset=utf8", f"--loader={loader}"], input=code.encode("utf-8"),
                           capture_output=True, shell=sys.platform == "win32", timeout=120)
        if r.returncode or not r.stdout.strip():
            raise RuntimeError(r.stderr.decode("utf-8", "replace")[-500:])
        return r.stdout.decode("utf-8").strip()

    out = []
    for part in re.split(r"(<style>.*?</style>|<script>.*?</script>)", html, flags=re.S):
        if part.startswith("<style>"):
            out.append("<style>" + mini(part[7:-8], "css") + "</style>")
        elif part.startswith("<script>") and len(part) > 2000:
            out.append("<script>" + mini(part[8:-9], "js") + "</script>")
        elif part.startswith("<script>"):
            out.append(part)
        else:
            out.append(re.sub(r"<!--(?!__).*?-->\s*", "", part, flags=re.S))
    return "".join(out)


def build_site() -> None:
    """--site：把要部署到 Cloudflare Pages 的靜態檔放進 site/。
    只放公開的東西：網頁、logo、分店位置。優惠清單 offers.json 由 crawler/publish.py 從資料庫匯出後放進來。
    後端（/api）是 functions/ 跟 worker/，wrangler 部署時自己會帶，不放這裡。爬蟲程式、SQL、測試、預覽檔都不放。"""
    site = HERE / "site"
    if site.exists():
        shutil.rmtree(site)
    site.mkdir()
    for f in SITE_FILES:
        shutil.copy2(HERE / f, site / f)
    page = (site / "index.html").read_text(encoding="utf-8")
    try:
        small = slim(page)
        (site / "index.html").write_text(small, encoding="utf-8")
        print(f"首頁拿掉註解、壓縮：{len(page) // 1000}K → {len(small) // 1000}K 字")
    except Exception as e:                      # 壓縮失敗還是要能上線
        print(f"::warning::首頁沒壓縮成功，註解會留在上線的網頁裡：{e}")
    osm = json.loads((HERE / "data" / "stores_osm.json").read_text(encoding="utf-8"))
    (site / "stores.json").write_text(json.dumps(compact_stores(osm), ensure_ascii=False, separators=(",", ":")),
                                      encoding="utf-8")
    seo_files(site, site_vars().get("SITE_URL", "/"), datetime.now(TW).date().isoformat())
    files = [p for p in site.rglob("*") if p.is_file()]
    size = sum(p.stat().st_size for p in files)
    print(f"site/ 已產生：{len(files)} 個檔案、{size / 1e6:.1f} MB（offers.json 由 crawler.publish 補上）。")


def main() -> None:
    # Windows 的 PowerShell 預設不是 UTF-8，中文訊息會印成亂碼
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    data = json.loads((HERE / "offers.json").read_text(encoding="utf-8"))
    today = datetime.now(TW).date()

    def day(offset):
        return None if offset is None else (today + timedelta(days=offset)).isoformat()

    offers = []
    for i, o in enumerate(data["offers"], 1):
        offers.append({
            "id": f"seed-{i}",
            "brand": o["brand"],
            "category": o["category"],
            "title": o["title"],
            "detail": o.get("detail", ""),
            "dealType": o.get("dealType", "discount"),
            "paymentReq": o.get("paymentReq", ""),
            "membership": o.get("membership", ""),
            # 真資料（之後從爬蟲進來的）直接寫 startsAt / endsAt；示範資料寫 offset
            "startsAt": o.get("startsAt") or day(o.get("startOffset")),
            "endsAt": o.get("endsAt") or day(o.get("endOffset")),
            "regions": o.get("regions") or ["全台"],
            "venueName": o.get("venueName"),
            "lat": o.get("lat"),
            "lng": o.get("lng"),
            "sourceUrl": o.get("sourceUrl"),
            "sourceTier": o.get("sourceTier", 3),
            "mealSlots": o.get("mealSlots", []),
            "timeFrom": o.get("timeFrom"),
            "timeTo": o.get("timeTo"),
        })

    preview = "--preview" in sys.argv
    stores = data.get("stores", [])
    if preview:
        offers = crawled_offers(today)
        # 預覽用 OpenStreetMap 的真實分店，只放這批優惠有用到的品牌（全部 2 萬多家塞進去太大）
        brands = {canon_brand(o["brand"]) for o in offers}
        osm = json.loads((HERE / "data" / "stores_osm.json").read_text(encoding="utf-8"))
        stores = [s for s in osm if s["brand"] in brands]
    payload = {
        "meta": {**data["meta"], "builtOn": today.isoformat(), "preview": preview},
        "offers": offers,
        # 分店：照品牌名稱對到優惠，地圖跟「離我最近」用
        "stores": [{"brand": s["brand"], "name": s["name"], "county": s.get("county"),
                    "lat": s["lat"], "lng": s["lng"]} for s in stores],
    }
    html = (HERE / "template.html").read_text(encoding="utf-8")
    if "/*__OFFERS_DATA__*/" not in html:
        raise SystemExit("template.html 裡找不到 /*__OFFERS_DATA__*/，沒辦法注入資料")
    html = html.replace("/*__OFFERS_DATA__*/",
                        json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    html = html.replace("/*__BRAND_ALIASES__*/", json.dumps(BRAND_ALIASES, ensure_ascii=False, separators=(",", ":")))
    html = html.replace("/*__KIND_RULES__*/", json.dumps(KIND_HINTS, ensure_ascii=False, separators=(",", ":")))
    html = html.replace("/*__GUIDE__*/", json.dumps(GUIDE["expiring"], ensure_ascii=False, separators=(",", ":")))
    html = html.replace("/*__GOOGLE_CLIENT_ID__*/''", json.dumps(google_client_id()))
    v = site_vars()
    html = html.replace("/*__VAPID_PUBLIC_KEY__*/''", json.dumps(v.get("VAPID_PUBLIC_KEY", "")))
    html = html.replace("__SITE_URL__", v.get("SITE_URL", "/"))
    # 首頁上面那行「🆕 最近更新：…」：放最新一筆更新紀錄的標題（2026-11-23：更新紀錄只在頁尾，找不到）
    from html import escape as _esc
    ups = json.loads((HERE / "site_updates.json").read_text(encoding="utf-8"))
    html = html.replace("__LATEST_UPDATE__", _esc(ups[0]["title"]) if ups else "看好康地圖改了什麼")
    if v.get("GOOGLE_SITE_VERIFICATION"):
        html = html.replace("<!--__SITE_VERIFICATION__-->",
                            f'<meta name="google-site-verification" content="{v["GOOGLE_SITE_VERIFICATION"]}">')
    out = "preview.html" if preview else "index.html"
    (HERE / out).write_text(html, encoding="utf-8")
    print(f"{out} 已產生，共 {len(offers)} 筆優惠、{len(stores)} 家分店（{today.isoformat()} 台灣時間）。")
    build_info_pages()
    if "--site" in sys.argv and not preview:
        build_site()


if __name__ == "__main__":
    main()
