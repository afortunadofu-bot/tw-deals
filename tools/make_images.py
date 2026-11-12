"""產生分享預覽圖（og.png，1200×630）跟手機加到主畫面的圖示（icon-180.png、icon-512.png）。

改了網站名字或 logo 再跑一次：python tools/make_images.py（要 Pillow，Windows 用微軟正黑體）。
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
NAME = "好康地圖"
TAG = ("全台優惠整理", "超商、手搖飲、速食、餐廳今天的好康")
BRAND = (255, 90, 54)
INK = (28, 28, 30)
MUTED = (110, 110, 115)
BG = (247, 245, 242)
FONT_BOLD = "C:/Windows/Fonts/msjhbd.ttc"
FONT = "C:/Windows/Fonts/msjh.ttc"


def pin(size: int) -> Image.Image:
    """logo：地圖釘＋％（跟網頁上的 SVG 同一個形狀），畫 4 倍大再縮小，邊緣比較平滑。"""
    s = size * 4
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    k = s / 32
    # 圓頂＋往下收的尖角
    d.ellipse([3.5 * k, 1.5 * k, 28.5 * k, 26.5 * k], fill=BRAND)
    d.polygon([(5.2 * k, 19 * k), (26.8 * k, 19 * k), (16 * k, 30.5 * k)], fill=BRAND)
    r = 2.4 * k
    for cx, cy in ((12, 10.2), (20, 17.6)):
        d.ellipse([cx * k - r, cy * k - r, cx * k + r, cy * k + r], fill="white")
    d.line([(20.6 * k, 8.6 * k), (11.4 * k, 19.2 * k)], fill="white", width=int(2.4 * k))
    return img.resize((size, size), Image.LANCZOS)


def og() -> None:
    img = Image.new("RGB", (1200, 630), BG)
    d = ImageDraw.Draw(img)
    logo = pin(220)
    img.paste(logo, (90, 205), logo)
    d.text((350, 180), NAME, font=ImageFont.truetype(FONT_BOLD, 112), fill=INK)
    d.text((356, 335), TAG[0], font=ImageFont.truetype(FONT_BOLD, 56), fill=BRAND)
    d.text((358, 420), TAG[1], font=ImageFont.truetype(FONT, 36), fill=MUTED)
    d.rectangle([0, 600, 1200, 630], fill=BRAND)
    img.save(ROOT / "og.png", optimize=True)


ICON_BG = (255, 241, 235)   # 很淡的橘，跟 logo 同色系；純白在手機桌面上太突兀


def icon(size: int, name: str, kind: str = "any") -> None:
    """手機主畫面圖示（2026-11-12 celine：方角太突兀）。
    any：圓角方形、角落透明（電腦、舊手機直接顯示這張）；
    maskable：整張填滿底色、logo 縮在中間安全區（Android 會自己裁成圓形／圓角，不會再出現方形白底）；
    apple：iPhone 自己會切圓角，給滿版不透明的圖。"""
    s = size * 4
    if kind == "any":
        img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
        ImageDraw.Draw(img).rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.23), fill=ICON_BG)
        ratio = 0.66
    else:
        img = Image.new("RGBA", (s, s), ICON_BG)
        ratio = 0.56 if kind == "maskable" else 0.68
    logo = pin(int(s * ratio))
    off = (s - logo.width) // 2
    img.paste(logo, (off, off + int(s * 0.01)), logo)
    img = img.resize((size, size), Image.LANCZOS)
    (img if kind == "any" else img.convert("RGB")).save(ROOT / name, optimize=True)


if __name__ == "__main__":
    og()
    icon(180, "icon-180.png", "apple")
    icon(192, "icon-192.png")
    icon(512, "icon-512.png")
    icon(512, "icon-maskable-512.png", "maskable")
    print("og.png、icon-180.png、icon-192.png、icon-512.png、icon-maskable-512.png 已產生")
