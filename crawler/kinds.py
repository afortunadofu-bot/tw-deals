"""分類跟付款方式：爬蟲、匯入、預覽、前端都用同一份（前端的 KINDS／PAYS 要跟這裡一致）。

2026-11-09 celine：「餐廳飲料」太粗，要分成手搖、大賣場、不同類型的餐廳，可以複選；
「任何付款都能用」很怪，要的話就乾脆讓人選付款方式。

guess_kind／guess_pays 是關鍵字猜法，只用在「AI 沒給」的情況：
加分類之前就抓好的舊資料（data/crawled/），還有 AI 回了不認得的值。正常情況以 AI 判斷為準。
"""

from __future__ import annotations

import re

KINDS = ("超商", "量販超市", "手搖飲", "咖啡", "速食", "早餐早午餐", "火鍋燒肉", "日式", "吃到飽", "甜點麵包", "其他餐廳")
PAYS = ("LINE Pay", "街口支付", "全支付", "悠遊付", "icash Pay", "iPASS MONEY", "台灣 Pay", "Apple Pay", "信用卡", "店家 App 支付")

# 照順序比對，先中先贏：品牌比品項準，所以品牌規則放前面
_KIND_RULES = [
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
_PAY_RULES = [
    ("LINE Pay", r"LINE ?Pay"),
    ("街口支付", r"街口"),
    ("全支付", r"全支付|PX ?Pay"),
    ("悠遊付", r"悠遊付|Easy ?Wallet"),
    ("icash Pay", r"icash ?Pay"),
    ("iPASS MONEY", r"iPASS ?MONEY|一卡通"),
    ("台灣 Pay", r"台灣 ?Pay|臺灣 ?Pay"),
    ("Apple Pay", r"Apple ?Pay"),
    ("信用卡", r"信用卡|銀行卡|聯名卡"),
    ("店家 App 支付", r"OPENPOINT|全家 ?Pay|My ?FamiPay|Hi ?Point|App ?支付|APP ?付款"),
]


def guess_kind(brand: str, title: str = "", detail: str = "", old: str = "") -> str:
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


def guess_pays(payment_req: str) -> list[str]:
    return [name for name, pat in _PAY_RULES if re.search(pat, payment_req or "", re.I)]
