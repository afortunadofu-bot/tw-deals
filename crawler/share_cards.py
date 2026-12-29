"""分享出去的預覽（LINE、Threads、FB 貼連結時出現的標題、說明、圖）每天跟著當天的好康換。

2026-11-17 使用者：「網站誘因不夠大，沒什麼人想點進來」。原本分享預覽永遠是同一張 logo 圖＋「全台優惠整理」，
看不出今天有什麼，別人沒理由點。改成：
- 首頁：標題、說明寫今天幾個好康、幾個買一送一、今天最後一天幾個，說明列出今天最划算的三個；
  og.png 換成當天的圖（大大的數字＋三個好康），網址加 ?v= 讓 LINE 不要一直用舊圖
- 每個優惠：site/og/<編號>.png，分享 /o/<編號>（functions/o/[id].js）時預覽就是這個優惠的圖

圖要 Pillow 跟中文字型：Windows 用微軟正黑體，GitHub Actions 用 deploy.yml 下載的思源黑體（TWDEALS_FONT）。
沒有就只改文字、圖沿用 logo 那張，不擋住匯出。
"""

from __future__ import annotations

import html
import os
import re
from pathlib import Path

KIND_LABEL = {"discount": "特價", "spend_gift": "滿額送", "bogo": "買一送一", "gift": "免費送", "card_cashback": "刷卡回饋",
              "points": "點數加倍"}
CN = {"一": 1, "二": 2, "兩": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10}


def _num(s: str) -> str:
    return str(CN.get(s, s))


def headline(o: dict) -> str:
    """跟網頁的 dealHeadline 同一套規則、同一份考題（tests/headline_cases.json），改一邊要改另一邊。"""
    import unicodedata
    # 6,999 元 → 6999 元（以前逗號沒拿掉，會被看成 999 元）
    t = unicodedata.normalize("NFKC", re.sub(r"(\d)[,，](?=\d{3}(?!\d))", r"\1", str(o.get("title") or "")))
    t = re.sub(r"(^|[^一二三四五六七八九十])([一二三四五六七八九])\s*折(?![抵價扣])", lambda m: f"{m[1]}{CN[m[2]]}折", t)
    kind = o.get("deal_type")

    def up(m, s=t):
        return "起" if re.match(r"\s*起", s[m.end():]) else ""

    n = r"(\d+|[一二兩三四五六七八九十])"
    if m := re.search(rf"買\s*{n}\s*送\s*{n}", t):
        return f"買 {_num(m[1])} 送 {_num(m[2])}"
    if "買大送大" in t:
        return "買大送大"
    if m := re.search(r"第\s*(\d+|[一二兩三])\s*(杯|件|份|個|支|瓶|盒|片)?\s*(?:(半價)|(\d+(?:\.\d+)?)\s*(折|元))", t):
        return f"第 {_num(m[1])} {m[2] or '件'}" + (m[3] or f" {m[4]} {m[5]}")
    many = list(re.finditer(r"(\d+)\s*(件|組|盒|包|瓶|入)(?:以上)?\s*(\d{1,2}(?:\.\d+)?)\s*折(?![\d抵價扣])", t))
    if many:
        m = min(many, key=lambda x: float(x[3]) / 10 if float(x[3]) >= 10 else float(x[3]))
        return f"{m[1]} {m[2]} {m[3]} 折{up(m)}"
    if "滿千送百" in t:
        return "滿千送百"
    if re.search(r"滿額(禮|贈)", t):
        return "滿額禮"
    if m := re.search(r"(\d+)\s*(件|組|盒|包|瓶|入)\s*現?折\s*(\d+)", t):
        return f"{m[1]} {m[2]}折 {m[3]} 元"
    if m := re.search(r"滿\s*(\d+)\s*元?\s*(?:現折|折抵|現抵|折|減)\s*(\d+)", t):
        return f"滿 {m[1]} 折 {m[2]}"
    if m := re.search(r"滿\s*(\d+)\s*元?\s*[享打]\s*(\d{1,2}(?:\.\d+)?)\s*折", t):
        return f"滿 {m[1]} 打 {m[2]} 折"
    if m := re.search(r"滿\s*(\d+)\s*(?:元[^滿折]{0,8}?)?\s*(?:加贈|贈送|就送|送|贈)\s*"
                      r"(?:(\d+)\s*(?:元|(?:電子)?(?:商品|折價|抵用|現金|禮)券|$|(?=[、,;)])))?", t):
        return f"滿 {m[1]} 送" + (f" {m[2]}" if m[2] else "點數" if kind == "points" else "禮")
    if m := re.search(r"(?:^|[^\d.])(\d{1,2}(?:\.\d+)?)\s*折(?![\d抵價扣])", t):
        return f"{m[1]} 折{up(m)}"
    if "半價" in t:
        return "半價"
    if m := re.search(r"加\s*(\d+)\s*元\s*多\s*(\d+)\s*件", t):
        return f"加 {m[1]} 元多 {m[2]} 件"
    if m := re.search(r"加\s*(\d+)\s*元([^,、]{0,4}升級)?", t):
        return f"加 {m[1]} 元{'升級' if m[2] else ''}"
    if m := re.search(r"(?:現折|折抵|折價|現抵|折|減)\s*(\d+)\s*(萬?)\s*元", t):
        return f"折 {m[1]} {m[2]}元"
    if m := re.search(r"(?:^|[^送贈領\d\s])\s*(\d+)\s*元(?:電子)?(?:折價|抵用|現金|優惠)券", t):
        return f"折 {m[1]} 元"
    # 不是要付的錢：原價、價值多少、點多少以上才有
    p = re.sub(r"原價\s*\d+(?:\.\d+)?\s*元?", " ", t)
    p = re.sub(r"總?價值(?:超過)?\s*\d+\s*元(?:以上)?", " ", p)
    p = re.sub(r"(?:[點含]|點購)\s*\d+\s*元以上", " ", p)
    if m := re.search(r"(\d+)\s*大?(杯|組|入|個|份|件|顆|瓶|片|支|盒|包|雙|套)\s*(\d+(?:\.\d+)?)\s*元", p):
        return f"{m[1]} {m[2]} {m[3]} 元{up(m, p)}"
    if m := re.search(r"(?:^|[^滿加折減抵送贈領回饋\d.\s])\s*(\d+(?:\.\d+)?)\s*元", p):
        return f"{m[1]} 元{up(m, p)}"
    if m := re.search(r"(最高)?\s*[送贈領]\s*(\d+)\s*元", p):
        return f"{m[1] or ''}送 {m[2]} 元"
    if "回饋" in t and (m := re.search(r"(\d+(?:\.\d+)?)\s*%", t)):
        return f"回饋 {m[1]}%"
    if m := re.search(r"[送贈領]\s*(\d+)\s*點", t):
        return f"送 {m[1]} 點"
    if m := re.search(r"(\d+)\s*點\s*兌?換", t):
        return f"{m[1]} 點換"
    if m := re.search(r"(兒童|孩童|小孩|毛孩)[^,、\s]{0,2}免費", t):
        return f"{m[1]}免費"
    if "免費升級" in t:
        return "免費升級"
    if "免費" in t:
        return "免費"
    if "不限時" in t:
        return "不限時"
    if kind == "gift":
        return "送好禮"
    return KIND_LABEL.get(kind, "優惠")


def _md(d: str | None) -> str:
    return f"{int(d[5:7])}/{int(d[8:10])}" if d else ""


def active(offers: list[dict], today: str) -> list[dict]:
    return [o for o in offers if (o.get("starts_at") or "") <= today and (not o.get("ends_at") or o["ends_at"] >= today)]


def appeal(o: dict, today: str) -> float:
    """分享預覽挑哪三個：划算感（買一送一、半價、幾折）優先；超商、量販、特賣會往後（TA：上班族，不是窮學生）。"""
    h = headline(o)
    s = {"bogo": 3, "gift": 2.2, "spend_gift": 1.5, "discount": 1.2}.get(o.get("deal_type"), 0.5)
    if re.match(r"買 \d 送 \d|第 \d .半價|半價|買大送大", h):
        s += 1.5
    elif m := re.match(r"(\d+(?:\.\d+)?) 折", h):
        s += 1.2 if float(m[1]) <= 6 else 0.4
    s += {"超商": -1.2, "量販": -1.5, "超市": -1.2, "特賣會": -2.5}.get(o.get("category"), 0)
    if o.get("ends_at") == today:
        s += 0.6                                  # 今天最後一天：比較急
    if "全台" in (o.get("regions") or ["全台"]):
        s += 1.0                                  # 大家都用得到（高雄限定的吃到飽不要排第一）
    return s


def top_picks(offers: list[dict], today: str, n: int = 3) -> list[dict]:
    """同一家只放一個；同一類（速食、咖啡…）最多兩個、同一種（買 1 送 1）最多三個，不要整張都是速食買一送一。
    不夠的話再放寬補滿。"""
    ranked = sorted(active(offers, today), key=lambda o: (-appeal(o, today), o.get("ends_at") or "9999", o["id"]))
    out, brands, cats, heads = [], set(), {}, {}
    for strict in (True, False):
        for o in ranked:
            if len(out) == n:
                return out
            if o["brand_name"] in brands:
                continue
            c, h = o.get("category"), headline(o)
            if strict and (cats.get(c, 0) >= 2 or heads.get(h, 0) >= 3):
                continue
            out.append(o)
            brands.add(o["brand_name"])
            cats[c] = cats.get(c, 0) + 1
            heads[h] = heads.get(h, 0) + 1
    return out


def home_meta(offers: list[dict], today: str) -> dict:
    act = active(offers, today)
    bogo = sum(1 for o in act if o.get("deal_type") == "bogo" or headline(o).startswith("買 "))
    last = sum(1 for o in act if o.get("ends_at") == today)
    bits = [f"買一送一 {bogo} 個"] if bogo else []
    if last:
        bits.append(f"今天最後一天 {last} 個")
    picks = "・".join(f"{o['brand_name']} {headline(o)}" for o in top_picks(offers, today))
    return {
        "count": len(act), "bogo": bogo, "last": last,
        "title": f"今天 {len(act)} 個好康｜好康地圖－全台優惠整理",
        "og_title": f"今天 {len(act)} 個好康" + (f"：{'、'.join(bits)}" if bits else "") + "｜好康地圖",
        "desc": (f"{picks}…" if picks else "") + "全台手搖、咖啡、餐廳、百貨專櫃的限時優惠，每天整理、過期自動拿掉。",
    }


def inject_meta(page: str, meta: dict, image_ver: str = "") -> str:
    e = lambda s: html.escape(s, quote=True)
    page = re.sub(r"<title>[^<]*</title>", f"<title>{e(meta['title'])}</title>", page, count=1)
    page = re.sub(r'(<meta name="description" content=")[^"]*', lambda m: m[1] + e(meta["desc"]), page, count=1)
    page = re.sub(r'(<meta property="og:title" content=")[^"]*', lambda m: m[1] + e(meta["og_title"]), page, count=1)
    page = re.sub(r'(<meta property="og:description" content=")[^"]*', lambda m: m[1] + e(meta["desc"]), page, count=1)
    if image_ver:
        page = re.sub(r'(<meta property="og:image" content="[^"?]*og\.png)[^"]*', lambda m: f"{m[1]}?v={image_ver}", page, count=1)
    return page


# ---- 圖 ----
BRAND = (255, 90, 54)
HOT = (226, 52, 40)
INK = (28, 28, 30)
MUTED = (110, 110, 115)
BG = (255, 248, 243)
FONTS = [os.environ.get("TWDEALS_FONT", ""), "C:/Windows/Fonts/msjhbd.ttc",
         "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", str(Path(__file__).resolve().parent.parent / ".fonts" / "NotoSansTC-Bold.otf")]


def _font_path() -> str | None:
    return next((f for f in FONTS if f and Path(f).exists()), None)


def can_draw() -> bool:
    try:
        import PIL  # noqa: F401
    except ImportError:
        return False
    return _font_path() is not None


def _fit(d, text: str, size: int, width: int, font_path: str, min_size: int = 28):
    from PIL import ImageFont
    while True:
        f = ImageFont.truetype(font_path, size)
        if d.textlength(text, font=f) <= width or size <= min_size:
            return f
        size -= 4


def _clip(d, text: str, f, width: int) -> str:
    if d.textlength(text, font=f) <= width:
        return text
    while text and d.textlength(text + "…", font=f) > width:
        text = text[:-1]
    return text + "…"


def pin(size: int):
    """logo：地圖釘＋％（跟 tools/make_images.py 同一個形狀）。"""
    from PIL import Image, ImageDraw
    s = size * 4
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = s / 32
    d.ellipse([3.5 * k, 1.5 * k, 28.5 * k, 26.5 * k], fill=BRAND)
    d.polygon([(5.2 * k, 19 * k), (26.8 * k, 19 * k), (16 * k, 30.5 * k)], fill=BRAND)
    r = 2.4 * k
    for cx, cy in ((12, 10.2), (20, 17.6)):
        d.ellipse([cx * k - r, cy * k - r, cx * k + r, cy * k + r], fill="white")
    d.line([(20.6 * k, 8.6 * k), (11.4 * k, 19.2 * k)], fill="white", width=int(2.4 * k))
    return img.resize((size, size), Image.LANCZOS)


def _frame(fp):
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new("RGB", (1200, 630), BG)
    d = ImageDraw.Draw(img)
    logo = pin(64)
    img.paste(logo, (60, 532), logo)
    d.text((138, 540), "好康地圖", font=ImageFont.truetype(fp, 40), fill=INK)
    d.text((1140, 548), "tw-deals.pages.dev", font=ImageFont.truetype(fp, 30), fill=MUTED, anchor="ra")
    d.rectangle([0, 0, 1200, 14], fill=BRAND)
    return img, d


def draw_offer(o: dict, path: Path) -> None:
    from PIL import ImageFont
    fp = _font_path()
    img, d = _frame(fp)
    d.text((70, 60), _clip(d, o["brand_name"], ImageFont.truetype(fp, 50), 1060), font=ImageFont.truetype(fp, 50), fill=MUTED)
    h = headline(o)
    d.text((66, 128), h, font=_fit(d, h, 150, 1070, fp, 80), fill=BRAND)
    tf = ImageFont.truetype(fp, 52)
    d.text((70, 320), _clip(d, o["title"], tf, 1060), font=tf, fill=INK)
    when = f"到 {_md(o['ends_at'])}" if o.get("ends_at") else "現在就能用"
    if o.get("starts_at") and o.get("ends_at") and o["starts_at"] != o["ends_at"]:
        when = f"{_md(o['starts_at'])}～{_md(o['ends_at'])}"
    where = "全台" if "全台" in (o.get("regions") or ["全台"]) else "、".join(o["regions"][:3])
    wf = ImageFont.truetype(fp, 42)
    d.text((70, 410), _clip(d, f"{when}・{where}", wf, 1060), font=wf, fill=HOT)
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)


def draw_home(offers: list[dict], today: str, path: Path) -> None:
    from PIL import ImageFont
    fp = _font_path()
    meta = home_meta(offers, today)
    img, d = _frame(fp)
    big = ImageFont.truetype(fp, 96)
    d.text((66, 44), "今天", font=big, fill=INK)
    x = 66 + d.textlength("今天 ", font=big)
    num = ImageFont.truetype(fp, 120)
    d.text((x, 28), str(meta["count"]), font=num, fill=BRAND)
    x += d.textlength(str(meta["count"]) + " ", font=num)
    d.text((x, 44), "個好康", font=big, fill=INK)
    y = 200
    hf, bf = ImageFont.truetype(fp, 56), ImageFont.truetype(fp, 44)
    for o in top_picks(offers, today):
        h = headline(o)
        d.rounded_rectangle([60, y, 1140, y + 92], radius=22, fill=(255, 255, 255), outline=(240, 220, 210), width=2)
        d.text((88, y + 46), h, font=hf, fill=BRAND, anchor="lm")
        x = 88 + d.textlength(h, font=hf) + 28
        d.text((x, y + 48), _clip(d, f"{o['brand_name']}｜{o['title']}", bf, 1110 - x), font=bf, fill=INK, anchor="lm")
        y += 106
    img.save(path, optimize=True)


# ---- 每日貼文（2026-11-17）：一張 4:5 的圖＋貼文文字，預設發 Threads。網站 /post.html 打開就能存圖、複製文字 ----
WEEK = "一二三四五六日"
EMOJI = {"咖啡": "☕", "手搖飲": "🧋", "速食": "🍔", "超商": "🏪", "量販超市": "🛒", "量販": "🛒", "餐廳": "🍽️", "吃到飽": "🍽️",
         "甜點": "🍰", "麵包": "🥐", "百貨專櫃": "🛍️", "美妝藥妝": "💄", "親子": "🧸", "特賣會": "🏷️", "贈品小樣": "🎁"}
POST_N = 6


def _day(today: str) -> str:
    from datetime import date
    return f"{_md(today)} 週{WEEK[date.fromisoformat(today).weekday()]}"


def _till(o: dict, today: str) -> str:
    if not o.get("ends_at"):
        return ""
    return "今天最後一天" if o["ends_at"] == today else f"到 {_md(o['ends_at'])}"


# 2026-11-18 使用者：貼文「很 AI 文」（每行同一個格式、emoji 開頭、🔥、👉、「光買一送一就」、一排 hashtag），以後都不要；預設發 Threads。
# 所以寫得像真人隨手整理：一行一個、品牌＋標題就好、只有快結束的才補一句，結尾一句話＋網址（Threads 連結點得到）。
OPENERS = ("{d} 今天可以撿的好康", "{d} 整理到這些", "今天 {d}，這幾個比較划算", "{d} 有在找優惠的可以看一下")


def _plain_title(o: dict) -> str:
    t = re.sub(r"\s+", " ", str(o.get("title") or "")).strip()
    t = re.sub(r"買\s*1\s*送\s*1", "買一送一", t)
    b = o["brand_name"]
    return t if t.startswith(b) else f"{b} {t}"


def post_caption(offers: list[dict], today: str, site_url: str = "https://tw-deals.pages.dev/") -> str:
    from datetime import date, timedelta
    meta = home_meta(offers, today)
    tomorrow = (date.fromisoformat(today) + timedelta(days=1)).isoformat()
    opener = OPENERS[date.fromisoformat(today).toordinal() % len(OPENERS)].format(d=_md(today))
    lines = [opener, ""]
    for o in top_picks(offers, today, POST_N):
        end = "，今天最後一天" if o.get("ends_at") == today else "，明天截止" if o.get("ends_at") == tomorrow else ""
        lines.append(_plain_title(o) + end)
    lines += ["", f"今天一共整理了 {meta['count']} 個，其他的放這", site_url.replace("https://", "").rstrip("/")]
    return "\n".join(lines)


def draw_post(offers: list[dict], today: str, path: Path) -> None:
    from PIL import Image, ImageDraw, ImageFont
    fp = _font_path()
    F = lambda n: ImageFont.truetype(fp, n)
    W, H = 1080, 1350
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 200], fill=BRAND)
    d.text((60, 52), f"{_day(today)} 今天的好康", font=F(68), fill="white")
    meta = home_meta(offers, today)
    sub = f"今天一共 {meta['count']} 個" + (f"・買一送一 {meta['bogo']} 個" if meta["bogo"] else "")
    d.text((62, 140), sub, font=F(36), fill=(255, 228, 218))
    y, rh = 236, 158
    for o in top_picks(offers, today, POST_N):
        d.rounded_rectangle([40, y, W - 40, y + rh - 16], radius=26, fill="white", outline=(240, 220, 210), width=2)
        h = headline(o)
        hf = _fit(d, h, 60, 330, fp, 36)
        d.text((72, y + (rh - 16) // 2), h, font=hf, fill=BRAND, anchor="lm")
        x = 72 + max(d.textlength(h, font=hf), 200) + 30
        bf, tf = F(40), F(32)
        d.text((x, y + 30), _clip(d, o["brand_name"], bf, W - 80 - x), font=bf, fill=INK)
        t = _till(o, today)
        line2 = o["title"] + (f"・{t}" if t else "")
        d.text((x, y + 84), _clip(d, line2, tf, W - 80 - x), font=tf, fill=HOT if t == "今天最後一天" else MUTED)
        y += rh
    logo = pin(76)
    img.paste(logo, (60, H - 118), logo)
    d.text((150, H - 108), "好康地圖", font=F(46), fill=INK)
    d.text((W - 60, H - 98), "全部好康 → tw-deals.pages.dev", font=F(34), fill=MUTED, anchor="ra")
    img.save(path, optimize=True)


def post_page(caption: str, ver: str) -> str:
    """/post.html：手機打開，長按圖存起來、按鈕複製文字，直接貼到 Threads。不給搜尋引擎收。"""
    e = html.escape
    return f"""<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>今天的貼文｜好康地圖</title>
<style>:root{{--bg:#fff8f3;--ink:#1c1c1e;--muted:#6e6e73;--brand:#ff5a36;--card:#fff;--line:#f0dcd2}}
@media (prefers-color-scheme:dark){{:root{{--bg:#1c1c1e;--ink:#f2f2f7;--muted:#a1a1a6;--card:#2c2c2e;--line:#3a3a3c}}}}
body{{margin:0;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Noto Sans TC",sans-serif}}
main{{max-width:560px;margin:0 auto;padding:16px}}h1{{font-size:20px;margin:4px 0 4px}}p{{color:var(--muted);font-size:14px;margin:0 0 12px}}
img{{width:100%;border-radius:14px;border:1px solid var(--line);display:block}}
textarea{{width:100%;box-sizing:border-box;min-height:300px;margin-top:12px;padding:12px;border-radius:12px;border:1px solid var(--line);
background:var(--card);color:var(--ink);font:inherit;font-size:15px;line-height:1.6}}
.row{{display:flex;gap:8px;margin-top:10px}}.row a,.row button{{flex:1;height:46px;border-radius:999px;border:0;background:var(--brand);color:#fff;
font:inherit;font-size:16px;font-weight:700;display:flex;align-items:center;justify-content:center;text-decoration:none;cursor:pointer}}
.row .alt{{background:var(--card);color:var(--brand);border:1.5px solid var(--brand)}}</style></head>
<body><main><h1>今天的貼文</h1><p>每小時跟著網站更新。手機長按圖片存起來，再按「複製文字」，貼到 Threads。</p>
<img src="post.png?v={e(ver)}" alt="今天的好康整理圖" width="1080" height="1350">
<div class="row"><a class="alt" href="post.png?v={e(ver)}" download="好康地圖-今天的好康.png">下載圖片</a><button id="cp" type="button">複製文字</button></div>
<div class="row"><a href="https://www.threads.com/" target="_blank" rel="noopener">打開 Threads</a></div>
<textarea id="cap" readonly>{e(caption)}</textarea>
<script>document.getElementById('cp').onclick=async()=>{{const t=document.getElementById('cap');
try{{await navigator.clipboard.writeText(t.value)}}catch{{t.select();document.execCommand('copy')}}
document.getElementById('cp').textContent='複製好了 ✓';}};</script></main></body></html>"""


def write_images(offers: list[dict], today: str, site: Path) -> int:
    """畫首頁 og.png、每個優惠的 og/<編號>.png、每日貼文 post.png（＋post.html）。回傳畫了幾張；沒有 Pillow 或字型回傳 0。"""
    if not can_draw():
        return 0
    draw_home(offers, today, site / "og.png")
    for o in offers:
        draw_offer(o, site / "og" / f"{o['id']}.png")
    draw_post(offers, today, site / "post.png")
    import hashlib
    cap = post_caption(offers, today)
    ver = hashlib.sha1((today + cap).encode("utf-8")).hexdigest()[:8]
    (site / "post.html").write_text(post_page(cap, ver), "utf-8")
    (site / "post.txt").write_text(cap, "utf-8")
    return len(offers) + 2
