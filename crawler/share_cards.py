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
    """跟網頁的 dealHeadline 同一套（簡化）：「買 1 送 1」「第 2 杯半價」「6 折」。"""
    import unicodedata
    t = unicodedata.normalize("NFKC", str(o.get("title") or ""))
    n = r"(\d+|[一二兩三四五六七八九十])"
    if m := re.search(rf"買\s*{n}\s*送\s*{n}", t):
        return f"買 {_num(m[1])} 送 {_num(m[2])}"
    if "買大送大" in t:
        return "買大送大"
    if m := re.search(r"(\d+)\s*件\s*(\d+(?:\.\d+)?)\s*折", t):
        return f"{m[1]} 件 {m[2]} 折"
    if re.search(r"滿額(禮|贈)", t):
        return "滿額禮"
    if m := re.search(r"滿\s*(\d+)\s*元?\s*(?:現折|折抵|折|減)\s*(\d+)", t):
        return f"滿 {m[1]} 折 {m[2]}"
    if m := re.search(r"第\s*(\d+|[一二兩三])\s*(杯|件|份|個|支|瓶|盒|片)?\s*半價", t):
        return f"第 {_num(m[1])} {m[2] or '件'}半價"
    if m := re.search(r"(\d+(?:\.\d+)?)\s*折", t):
        return f"{m[1]} 折"
    if "半價" in t:
        return "半價"
    if m := re.search(r"(?:現折|折抵|折價|現抵|減)\s*(\d+)\s*元", t):
        return f"折 {m[1]} 元"
    if o.get("deal_type") == "gift" and re.search(r"免費|送", t):
        return "免費送"
    return KIND_LABEL.get(o.get("deal_type"), "優惠")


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
    out, brands = [], set()
    for o in sorted(active(offers, today), key=lambda o: (-appeal(o, today), o.get("ends_at") or "9999", o["id"])):
        if o["brand_name"] in brands:
            continue
        out.append(o)
        brands.add(o["brand_name"])
        if len(out) == n:
            break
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


def write_images(offers: list[dict], today: str, site: Path) -> int:
    """畫首頁 og.png 跟每個優惠的 og/<編號>.png。回傳畫了幾張；沒有 Pillow 或字型回傳 0。"""
    if not can_draw():
        return 0
    draw_home(offers, today, site / "og.png")
    for o in offers:
        draw_offer(o, site / "og" / f"{o['id']}.png")
    return len(offers) + 1
