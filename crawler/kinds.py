"""分類：爬蟲、匯入、預覽、前端都用同一份（前端的 KINDS 要跟這裡一致）。

2026-11-09 celine：「餐廳飲料」太粗，要分成手搖、大賣場、不同類型的餐廳，可以複選；
（付款方式篩選做過又拿掉了：celine 說先不用加。）

guess_kind 是關鍵字猜法，只用在「AI 沒給」的情況：
加分類之前就抓好的舊資料（data/crawled/），還有 AI 回了不認得的值。正常情況以 AI 判斷為準。
"""

from __future__ import annotations

import re

# 2026-11-12 celine：「哪裡有特賣會、哪裡有贈品或小樣拿」也要收 → 加「特賣會」「贈品小樣」（不限餐飲）
# 2026-11-13 celine：TA 不是只有窮學生，台灣人愛「賺到」的感覺，專櫃滿額禮、買多少打折也要 → 加「百貨專櫃」「美妝藥妝」
# 2026-11-13 celine：類型、優惠種類都要有「其他」
# 2026-11-19 celine：省錢懶人包那種 TPASS、Taiwan PASS、外送平台、叫車優惠碼也要 → 加「外送」「交通旅遊」
KINDS = ("超商", "量販超市", "手搖飲", "咖啡", "速食", "早餐早午餐", "火鍋燒肉", "日式", "吃到飽", "甜點麵包", "其他餐廳", "特賣會", "贈品小樣",
         "百貨專櫃", "美妝藥妝", "親子", "外送", "交通旅遊", "其他")
# 2026-12-28：加「親子」：尿布奶粉、童裝玩具、樂園門票、小孩的免費活動
TRAVEL_RE = r"TPASS|Taiwan ?PASS|周遊券|週遊券|高鐵|台鐵|捷運|客運|公車|悠遊卡|一卡通|iPASS|機票|航空|虎航|長榮|華航|星宇|樂桃|酷航|Uber(?! ?Eats)|小黃|計程車|叫車|飯店|住宿|訂房|旅展|Klook|KKday|Agoda"
DELIVERY_RE = r"foodpanda|熊貓|Uber ?Eats|外送"
KIDS_RE = r"尿布|紙尿褲|奶粉|嬰兒|嬰幼兒|童裝|玩具反斗城|麗嬰房|親子(?!丼|餐|蓋飯)|兒童(?!餐)|婦幼|遊樂世界|海洋公園|六福村|麗寶樂園"
SALE_RE = r"特賣會|特賣|倉庫拍賣|倉拍|清倉|開倉|暢貨|Outlet|outlet|員購"
FREEBIE_RE = r"小樣|試用品|試用包|試用裝|免費領|免費索取|免費兌換|贈品|體驗包"

# 照順序比對，先中先贏：品牌比品項準，所以品牌規則放前面
_KIND_RULES = [
    # 名字裡的字會誤判的品牌，直接指定（「胖老爹美式炸雞」不是咖啡、「弘爺漢堡」是早餐店不是速食）
    ("早餐早午餐", r"弘爺|拉亞|麥味登|早安美芝城|呷尚寶|Qburger|美而美|永和豆漿"),
    ("美妝藥妝", r"屈臣氏|康是美|寶雅|Tomod'?s|日藥本舖|松本清|札幌藥粧|唐吉訶德|小三美日|美華泰|藥妝"),
    ("百貨專櫃", r"SOGO|新光三越|遠百|遠東百貨|大遠百|微風|統一時代|京站|漢神|夢時代|三井|台茂|大江|環球購物|百貨|專櫃"),
    ("速食", r"胖老爹|繼光香香雞|丹丹"),
    ("手搖飲", r"茶的魔手|茶湯會|鮮茶道|天仁茗茶|五桐號|春水堂"),
    ("火鍋燒肉", r"臭臭鍋|涮涮鍋|六扇門|築間|石二鍋"),
    ("日式", r"食其家|大戶屋"),
    ("量販超市", r"里仁|楓康"),
    ("超商", r"7-?11|7-?ELEVEN|統一超|全家|萊爾富|OK ?超商|OK mart"),
    ("量販超市", r"全聯|家樂福|好市多|Costco|大潤發|愛買|美廉社|楓康|頂好|量販|超市"),
    ("速食", r"麥當勞|肯德基|摩斯|漢堡王|頂呱呱|拿坡里|必勝客|達美樂|德克士|丹丹|Subway"),
    ("日式", r"福勝亭|吉豚屋|樂雅樂|勝博殿|杏子|吉野家|松屋|藏壽司|爭鮮"),
    ("咖啡", r"星巴克|路易莎|cama|85度C|伯朗|丹堤|咖啡|拿鐵|美式"),
    ("手搖飲", r"50嵐|五十嵐|清心|迷客夏|CoCo|可不可|麻古|萬波|大苑子|珍煮丹|鶴茶樓|得正|一沐日|手搖|珍奶|奶茶|茶飲|紅茶|飲品"),
    ("速食", r"麥當勞|肯德基|摩斯|漢堡王|頂呱呱|拿坡里|必勝客|達美樂|德克士|丹丹|Subway|速食|漢堡|炸雞|薯條|披薩|比薩"),
    ("早餐早午餐", r"早餐|早午餐|拉亞|麥味登|美而美|晨間"),
    ("吃到飽", r"吃到飽|buffet|饗食天堂|欣葉"),
    ("火鍋燒肉", r"火鍋|鍋物|燒肉|烤肉|海底撈|石二鍋|築間|乾杯|老四川"),
    ("日式", r"福勝亭|吉豚屋|樂雅樂|勝博殿|杏子|吉野家|松屋|拉麵|壽司|丼|藏壽司|爭鮮|定食|烏龍麵|日式"),
    ("甜點麵包", r"甜點|蛋糕|麵包|烘焙|霜淇淋|冰淇淋|甜甜圈|Mister Donut|鬆餅"),
]

# 前端搜尋找不到的時候猜是哪一類（build.py 塞進 template.html 的 /*__KIND_RULES__*/）；Python 跟 JavaScript 的正規式這幾條寫法一樣
KIND_HINTS = [[k, p] for k, p in _KIND_RULES]


def guess_kind(brand: str, title: str = "", detail: str = "", old: str = "") -> str:
    if re.search(SALE_RE, title or ""):      # 標題寫特賣會的，不管是哪個牌子都放特賣會
        return "特賣會"
    if re.search(FREEBIE_RE, title or "") and not re.search(r"買|滿|加價", title or ""):
        return "贈品小樣"
    if re.search(KIDS_RE, f"{brand} {title}"):
        return "親子"
    if re.search(r"週年慶|滿額禮|滿額贈|專櫃", title or ""):
        return "百貨專櫃"
    if re.search(DELIVERY_RE, f"{brand} {title}", re.I):
        return "外送"
    if re.search(TRAVEL_RE, f"{brand} {title}", re.I):
        return "交通旅遊"
    for kind, pat in _KIND_RULES:           # 先只看品牌
        if re.search(pat, brand or "", re.I):
            return kind
    if old == "超商":
        return "超商"
    text = f"{title} {detail}"
    for kind, pat in _KIND_RULES:
        if re.search(pat, text, re.I):
            return kind
    return "其他餐廳"


# ---- 品牌別名：新聞、OpenStreetMap、網友投稿寫法都不一樣，比對前先換成同一個名字 ----
# 前端也用這一份（build.py 塞進 template.html 的 /*__BRAND_ALIASES__*/）。
BRAND_ALIASES = {
    "7-11": ["7-Eleven", "7-ELEVEN", "7-11", "711", "統一超商", "小七"],
    "全家": ["全家便利商店", "全家", "FamilyMart", "Family Mart"],
    "萊爾富": ["萊爾富", "Hi-Life", "HiLife"],
    "OK超商": ["OK超商", "OKmart", "OK mart", "OK便利商店"],
    "全聯": ["全聯福利中心", "全聯", "PX Mart"],
    "家樂福": ["家樂福", "家樂福超市", "家樂福量販", "Carrefour"],
    "美廉社": ["美廉社", "Simple Mart"],
    "好市多": ["好市多", "Costco"],
    "大潤發": ["大潤發", "RT-Mart"],
    "星巴克": ["星巴克", "Starbucks", "星巴克 Starbucks"],
    "路易莎": ["路易莎", "路易莎咖啡", "Louisa Coffee"],
    "85度C": ["85度C", "85°C"],
    "麥當勞": ["麥當勞", "McDonald's"],
    "肯德基": ["肯德基", "KFC"],
    "摩斯漢堡": ["摩斯漢堡", "MOS Burger", "摩斯"],
    "漢堡王": ["漢堡王", "Burger King"],
    "必勝客": ["必勝客", "Pizza Hut"],
    "達美樂": ["達美樂", "Domino's", "達美樂披薩"],
    "拿坡里": ["拿坡里", "拿坡里披薩", "拿坡里披薩·炸雞"],
    "頂呱呱": ["頂呱呱", "TKK"],
    "CoCo都可": ["CoCo都可", "CoCo", "COCO都可"],
    "50嵐": ["50嵐", "五十嵐"],
    "清心福全": ["清心福全", "清心"],
}
_ALIAS_INDEX = {}


def _nb(s: str) -> str:
    import unicodedata
    return "".join(ch for ch in unicodedata.normalize("NFKC", s or "").lower() if ch.isalnum())


for _canon, _names in BRAND_ALIASES.items():
    for _n in _names:
        _ALIAS_INDEX[_nb(_n)] = _canon


def canon_brand(name: str) -> str:
    """「OKmart」「OK超商」都變成「OK超商」；不在表上的照原樣（去頭尾空白）。"""
    return _ALIAS_INDEX.get(_nb(name), (name or "").strip())
