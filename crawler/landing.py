"""各店、各主題的優惠頁：/deals/（目錄）、/deals/7-eleven、/deals/coffee……給搜尋引擎跟從搜尋來的人看。

2026-12-29 celine：「確定我這個網頁要比市面上其他人的作品更多人使用」。查了搜尋結果，「7-11 優惠」「元旦優惠」前面全是新聞懶人包，
那些文章過幾天就過期；我們每天更新，但整個網站只有首頁一頁有優惠，搜尋引擎沒有頁面可以收。
網址固定（同一頁一直更新，不要每個月開新網址）；優惠不到 MIN 個的頁面還在，但請搜尋引擎先不要收，也不列進目錄跟 sitemap。
只用真的優惠（publish 的 payload，不含蜜罐）。每次匯出優惠時重做。
"""

from __future__ import annotations

import html
import re
from datetime import date
from pathlib import Path

from .share_cards import headline

MIN = 2
# (網址, 顯示名稱, 店名的規則, 首頁 ?b= 用的品牌)
BRANDS = [
    ("7-eleven", "7-11", r"^7-11$"), ("familymart", "全家", r"^全家$"), ("hilife", "萊爾富", r"^萊爾富$"), ("okmart", "OK超商", r"^OK超商$"),
    ("pxmart", "全聯", r"^(全聯|大全聯)$"), ("simplemart", "美廉社", r"^美廉社$"), ("costco", "好市多", r"^好市多$"), ("carrefour", "家樂福", r"^家樂福$"),
    ("starbucks", "星巴克", r"^星巴克$"), ("louisa", "路易莎", r"^路易莎$"), ("85cafe", "85度C", r"^85度C$"),
    ("mcdonalds", "麥當勞", r"^麥當勞$"), ("kfc", "肯德基", r"^肯德基$"), ("mosburger", "摩斯漢堡", r"^摩斯漢堡$"), ("burgerking", "漢堡王", r"^漢堡王$"),
    ("pizzahut", "必勝客", r"^必勝客$"), ("dominos", "達美樂", r"^達美樂$"),
    ("coco", "CoCo都可", r"^CoCo都可$"), ("50lan", "50嵐", r"^50嵐$"), ("dq", "DQ", r"^DQ$"), ("haidilao", "海底撈", r"^海底撈$"),
    ("watsons", "屈臣氏", r"^屈臣氏$"), ("cosmed", "康是美", r"^康是美$"), ("poya", "寶雅", r"^寶雅"), ("ikea", "IKEA", r"^IKEA"), ("hola", "HOLA", r"^HOLA"),
    ("hanshin", "漢神百貨、漢神巨蛋", r"^漢神(百貨|巨蛋|洲際)"), ("qsquare", "京站", r"^京站"), ("skm", "新光三越", r"^新光三越"),
    ("foodpanda", "foodpanda", r"^foodpanda$"), ("ubereats", "Uber Eats", r"^Uber ?Eats$"),
    ("farglory-ocean-park", "遠雄海洋公園", r"^遠雄海洋公園"), ("edathemepark", "義大遊樂世界", r"^義大遊樂世界"),
]
# (網址, 顯示名稱, 怎麼挑, 首頁 ?q= 用的字)
_text = lambda pat: (lambda o: bool(re.search(pat, f"{o['title']} {o.get('detail') or ''}")))
_kind = lambda *k: (lambda o: o["category"] in k)
_coffee = re.compile(r"咖啡|拿鐵|美式(?!炸)|卡布奇諾")
TOPICS = [
    ("new-year", "跨年、元旦", lambda o: bool(re.search(r"跨年|元旦|新年(?!禮盒)", f"{o['title']} {o.get('detail') or ''}"))
     or (o.get("starts_at") or "")[5:] in ("12-30", "12-31", "01-01"), "跨年"),
    ("lunar-new-year", "年菜、春節禮盒、福袋", _text(r"年菜|春節|年節|除夕|福袋|春聯|紅包袋|新春"), "年菜"),
    ("coffee", "咖啡", lambda o: bool(_coffee.search(o["title"])) or o["category"] == "咖啡", "咖啡"),
    ("buy-one-get-one", "買一送一", lambda o: headline(o) in ("買 1 送 1", "買大送大"), "買一送一"),
    ("convenience-store", "超商", _kind("超商"), "超商"),
    ("bubble-tea", "手搖飲", _kind("手搖飲"), "手搖飲"),
    ("fast-food", "速食、披薩、炸雞", _kind("速食"), "速食"),
    ("hotpot", "火鍋燒肉", _kind("火鍋燒肉"), "火鍋燒肉"),
    ("buffet", "吃到飽", lambda o: o["category"] == "吃到飽" or "吃到飽" in o["title"], "吃到飽"),
    ("dessert", "甜點、冰淇淋", _kind("甜點麵包"), "甜點麵包"),
    ("supermarket", "量販超市", _kind("量販超市"), "量販超市"),
    ("department-store", "百貨專櫃", _kind("百貨專櫃"), "百貨專櫃"),
    ("beauty", "美妝藥妝", _kind("美妝藥妝"), "美妝藥妝"),
    ("kids", "親子、樂園、尿布", _kind("親子"), "親子"),
    ("birthday", "壽星", _text(r"壽星|生日"), "生日"),
    ("freebies", "免費領贈品、小樣", _kind("贈品小樣"), "贈品小樣"),
    ("sale", "特賣會", _kind("特賣會"), "特賣會"),
    ("delivery", "外送", _kind("外送"), "外送"),
    ("travel", "住宿、交通、旅遊", _kind("交通旅遊"), "交通旅遊"),
]

e = lambda s: html.escape(str(s or ""))
_md = lambda d: f"{int(d[5:7])}/{int(d[8:10])}"


def months(today: str) -> str:
    """12/29 的人在找的是 1 月的優惠：月底最後一週把下個月也寫出來。"""
    y, m, d = map(int, today.split("-"))
    if d < 25:
        return f"{y}年{m}月"
    return f"{y}年{m}月、{y + 1}年1月" if m == 12 else f"{y}年{m}、{m + 1}月"


def _cut(s: str, n: int = 90) -> str:
    s = (s or "").strip()
    if len(s) <= n:
        return s
    k = max(s.rfind(c, 0, n) for c in "。；，、")
    return (s[:k] if k > n // 3 else s[:n]) + "…"


def _row(o: dict, today: str) -> str:
    start, end = o.get("starts_at"), o.get("ends_at")
    when = f"{_md(start)} 開始" + (f"，到 {_md(end)}" if end else "") if (start or "") > today else \
        ("今天最後一天" if end == today else f"到 {_md(end)}" if end else "沒寫結束日")
    where = "、".join(o.get("regions") or ["全台"])
    limit = "・".join(x for x in (o.get("payment_req"), o.get("membership")) if x)
    return (f'<li data-end="{e(end)}"><a href="/?o={int(o["id"])}"><b class="big">{e(headline(o))}</b><span class="t">{e(o["brand_name"])}：{e(o["title"])}</span></a>'
            f'<p>{e(_cut(o.get("detail")))}</p><small>{e(when)}・{e(where)}{"・" + e(limit) if limit else ""}</small></li>')


def _list(rows: list[dict], today: str) -> str:
    return '<ul class="dl">' + "".join(_row(o, today) for o in rows) + "</ul>"


CSS = """<style>.dl{list-style:none;padding:0;margin:10px 0 22px}.dl li{border:1px solid var(--line,#e6e2dc);border-radius:14px;padding:12px 14px;margin-bottom:10px}
.dl a{color:inherit;text-decoration:none;display:block}.dl .big{display:block;color:#d9441f;font-size:1.25rem}.dl .t{font-weight:700}.dl p{margin:4px 0;font-size:14px}.dl small{color:var(--muted)}
.go{display:inline-block;background:#d9441f;color:#fff!important;text-decoration:none;font-weight:700;border-radius:999px;padding:10px 20px;margin:4px 0 14px}
.lk{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px;padding:0;margin:10px 0 28px;list-style:none}.lk li{margin:0}
.lk a{display:grid;grid-template-columns:1fr auto;gap:2px 8px;align-content:start;height:100%;background:var(--card);border:1px solid var(--line,#e6e2dc);border-radius:12px;padding:12px 14px;text-decoration:none;color:inherit;line-height:1.45}
.lk b{font-size:15px}.lk i{font-style:normal;font-size:13px;color:var(--muted);white-space:nowrap}.lk span{grid-column:1/-1;font-size:13px;font-weight:700;color:#d9441f}
@media (hover:hover){.lk a:hover{border-color:#d9441f}}@media (max-width:480px){.lk{grid-template-columns:1fr 1fr;gap:8px}.lk a{padding:11px 12px}}
main.wrap{padding-top:24px}h1{line-height:1.4}:root[data-theme="dark"] .lk span,:root[data-theme="dark"] .dl .big{color:#ff7a59}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .lk span,:root:not([data-theme="light"]) .dl .big{color:#ff7a59}}</style>"""
# 頁面是上次更新時做好的，過了午夜結束的先藏起來
HIDE = """<script>(function(){var t=new Date(Date.now()+288e5).toISOString().slice(0,10);document.querySelectorAll('.dl li[data-end]').forEach(function(x){if(x.dataset.end&&x.dataset.end<t)x.hidden=true})})()</script>"""


def _page(site: str, path: str, title: str, desc: str, body: str, index: bool = True) -> str:
    import build                                # 外框跟 /guide、/about 同一個
    p = build.info_page(e(title), e(desc), body + HIDE).replace('"icon-180.png"', '"/icon-180.png"').replace("｜好康地圖－全台優惠整理</title>", "｜好康地圖</title>")
    url = f"{site}{path}"
    head = (f'<link rel="canonical" href="{e(url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="好康地圖">'
            f'<meta property="og:title" content="{e(title)}"><meta property="og:description" content="{e(desc)}"><meta property="og:url" content="{e(url)}">'
            f'<meta property="og:image" content="{e(site)}og.png"><meta property="og:locale" content="zh_TW"><meta name="twitter:card" content="summary_large_image">'
            + ("" if index else '<meta name="robots" content="noindex,follow">') + CSS)
    return p.replace("</head>", head + "</head>", 1)


def _links(items: list[tuple[str, str, int, str]]) -> str:
    return '<ul class="lk">' + "".join(f'<li><a href="/deals/{s}"><b>{e(n)}</b><i>{c} 個</i><span>{e(best)}</span></a></li>' for s, n, c, best in items) + "</ul>"


def home_links(ok: dict) -> str:
    """首頁最下面的文字連結：Search Console 讀不到 sitemap（免費共用網址常見），Google 靠這些連結找到每一頁。"""
    ul = lambda items: "<ul>" + "".join(f'<li><a href="/deals/{s}">{e(n)}優惠</a></li>' for s, n, _, _ in items) + "</ul>"
    return f'<nav class="deal-links" aria-label="照主題、店家看優惠"><h2>照主題看</h2>{ul(ok["topic"])}<h2>照店家看</h2>{ul(ok["brand"])}</nav>'


def pages(offers: list[dict], today: str, site: str, expiring: list[dict] | None = None) -> tuple[dict[str, str], list[str]]:
    """回傳（{檔案路徑: HTML}, 要放進 sitemap 的網址）。"""
    from urllib.parse import quote
    offers = [o for o in offers if not o.get("ends_at") or o["ends_at"] >= today]
    from .share_cards import appeal
    order = lambda o: (-appeal(o, today), o.get("ends_at") or "9999", o["id"])
    specs = []
    for slug, name, pat in BRANDS:
        rows = [o for o in offers if re.search(pat, o["brand_name"])]
        specs.append(("brand", slug, name, rows, f"/?b={quote(rows[0]['brand_name'])}" if len({o['brand_name'] for o in rows}) == 1 else f"/?q={quote(re.split('[、]', name)[0][:2] if slug == 'hanshin' else name)}"))
    for slug, name, pick, q in TOPICS:
        specs.append(("topic", slug, name, [o for o in offers if pick(o)], f"/?q={quote(q)}"))
    def top(rows, kind):                            # 主題的帶店名：不然整排都是「買 1 送 1」
        o = min(rows, key=lambda o: ((o.get("starts_at") or "") > today, *order(o)))
        return (o["brand_name"] + " " if kind == "topic" else "") + headline(o)
    ok = {k: [(s, n, len(r), top(r, k)) for kind, s, n, r, _ in specs if kind == k and len(r) >= MIN] for k in ("topic", "brand")}
    mon, out, urls = months(today), {}, []
    for kind, slug, name, rows, go in specs:
        rows = sorted(rows, key=order)
        now = [o for o in rows if (o.get("starts_at") or "") <= today]
        soon = sorted((o for o in rows if (o.get("starts_at") or "") > today), key=lambda o: o["starts_at"])
        good = len(rows) >= MIN
        pick = {}                                    # 標題寫三個：同一家的寫不同折扣，主題的寫不同店
        for o in now + soon:
            pick.setdefault(headline(o) if kind == "brand" else o["brand_name"], f"{o['brand_name']} {headline(o)}" if kind == "topic" else headline(o))
        best = "、".join(list(pick.values())[:3])
        title = f"{name}優惠整理 {mon}" + (f"：{best}" if best else "")
        desc = (f"{name}現在有 {len(now)} 個優惠能用" + (f"、{len(soon)} 個快開始" if soon else "") + f"：{best}。每天更新，過期的自動拿掉。") if rows \
            else f"目前沒有收到{name}的優惠。好康地圖每天更新，有新的就會出現在這裡。"
        body = f'<h1>{e(name)}優惠整理（{e(mon)}）</h1><p class="updated">{_md(today)} 更新。{e(desc)}</p><a class="go" href="{e(go) if rows else "/"}">打開好康地圖，看離你最近的店</a>'
        if now:
            body += f"<h2>現在能用的{e(name)}優惠</h2>" + _list(now, today)
        if soon:
            body += "<h2>快要開始的</h2>" + _list(soon, today)
        for g in expiring or []:
            if kind == "brand" and re.sub(r"\s", "", g["brand"]).startswith(re.sub(r"\s", "", name)):
                slot = "、".join(f"{a}～{b}" for a, b in g["slots"])
                body += f'<h2>{e(name)}即期品幾點打折</h2><p>{e(g["name"])}：{e(slot)}，{e(g["off"])}（{e(g["items"])}）。<a href="/guide">看所有超商、量販的時段</a></p>'
        body += "<h2>其他人也在找</h2>" + _links([x for x in ok["topic"] if x[0] != slug][:8] + [x for x in ok["brand"] if x[0] != slug][:8]) + '<p><a href="/deals/">看全部店家、主題</a></p>'
        out[f"deals/{slug}.html"] = _page(site, f"deals/{slug}", title, desc, body, good)
        if good:
            urls.append(f"deals/{slug}")
    t = f"各店優惠目錄 {mon}：超商、咖啡、速食、百貨"
    d = f"照店家、主題看今天的優惠，現在整理了 {len(offers)} 個，每天更新。"
    body = f'<h1>照店家、主題看優惠</h1><p class="updated">{_md(today)} 更新。{e(d)}</p><h2>主題</h2>{_links(ok["topic"])}<h2>店家</h2>{_links(ok["brand"])}'
    out["home_links"] = home_links(ok)
    out["deals/index.html"] = _page(site, "deals/", t, d, body)
    return out, ["deals/"] + urls


def write(offers: list[dict], today: str, folder: Path) -> int:
    import build
    site = build.site_vars().get("SITE_URL", "/")
    files, urls = pages(offers, today, site, build.GUIDE["expiring"])
    links, index = files.pop("home_links"), folder / "index.html"
    if index.exists():
        index.write_text(index.read_text("utf-8").replace("<!--__DEAL_LINKS__-->", links, 1), "utf-8")
    (folder / "deals").mkdir(exist_ok=True)
    for path, page in files.items():
        (folder / path).write_text(page, "utf-8")
    sm = folder / "sitemap.xml"
    if sm.exists():
        add = "".join(f"  <url><loc>{site}{u}</loc><lastmod>{date.fromisoformat(today)}</lastmod><changefreq>daily</changefreq></url>\n" for u in urls)
        sm.write_text(sm.read_text("utf-8").replace("</urlset>", add + "</urlset>"), "utf-8")
    return len(urls)
