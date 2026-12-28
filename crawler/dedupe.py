"""同一個優惠被好幾篇新聞各寫一次（標題差一點點），只留一筆。

2026-11-10 使用者截圖：OK超商「指定飲品39元、2杯69元」在網站上出現 6 次——6 篇新聞、AI 每次取的標題
差一兩個字（「指定飲品單杯39元、2杯69元」），content_hash 擋不掉。

判斷「是同一筆」要很保守，因為同品牌、同檔期也可能真的是不同活動
（2026-11-05：7-11 雪淋霜、酷聖霜霜淇淋都買一送一、都是 11/4～11/9，是兩個活動）：
  - 品牌一樣（用 canon_brand 統一，OKmart＝OK超商）
  - 結束日一樣；開始日一樣、或其中一篇沒寫、或差 7 天以內（不同新聞報的開始日常常差兩三天，2026-11-10 實際資料）
  - 標題裡的數字一樣（39、2、69）
  - 標題字面很像：有 10 以上的數字（價錢）時兩字一組重疊 ≥ 50%，其他要 ≥ 80%
都符合才算重複。
標題寫法差很多、但說明在講同一件事的，另外看（2026-12-28，全家「熱茶飲單杯29元」「熱白烏龍茶等熱茶29元」），要全部符合：
  - 品牌、結束日、開始日同上；兩篇都沒寫結束日的（LINE禮物每週一篇）不管開始日差多久，留最新的
  - 不是同一個網址（同一頁列好幾款尿布，說明很像但是不同商品）
  - 標題有同一個優惠（買1送1、第2杯5折、39 元），而且標題加說明的字（不算數字）較短那篇有 55% 出現在另一篇
  - 兩邊標題都沒有數字的（免費進站）：重疊 80%，或標題、說明都像 45%
不確定的還是交給審核頁的「可能是同一檔」讓人判斷。
"""

from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime, timezone

from .kinds import canon_brand


CN_DIGITS = str.maketrans("一二兩三四五六七八九", "1223456789")


def _norm(s: str | None) -> str:
    """全半形、大小寫、標點不管；中文數字換成阿拉伯數字（買一送一＝買1送1）。"""
    s = unicodedata.normalize("NFKC", s or "").lower().translate(CN_DIGITS)
    return "".join(ch for ch in s if ch.isalnum())


def _close_start(a: str | None, b: str | None) -> bool:
    if not a or not b or a == b:
        return True
    return abs((date.fromisoformat(a) - date.fromisoformat(b)).days) <= 7


def _bigrams(s: str) -> set[str]:
    return {s[i:i + 2] for i in range(len(s) - 1)} or {s}


def _deals(title: str) -> set[str]:
    """標題（_norm 過）裡的優惠：買1送1、第2杯5折、兩位數以上的數字。"""
    return set(re.findall(r"買\d+送\d+|第\d+[杯件]\d+[折元]|\d{2,}", title))


def _words(o: dict) -> set[str]:
    """標題加說明的兩字一組，不算數字和價錢（每篇列的價錢多寡不同）。"""
    return {g for g in _bigrams(_norm(f"{o.get('title') or ''} {o.get('detail') or ''}")) if not re.search(r"[\d元]", g)}


def _same_story(a: dict, b: dict, ta: str, tb: str, need: float = 0.55) -> bool:
    """標題寫法不同，但說明講的是同一件事。品牌、檔期由 same_offer 先比過。"""
    if not a.get("source_url") or not b.get("source_url") or a["source_url"] == b["source_url"]:
        return False
    wa, wb = _words(a), _words(b)
    small = min(len(wa), len(wb))
    if small < 8:                          # 字太少，看不出來
        return False
    share = len(wa & wb) / small
    da, db = _deals(ta), _deals(tb)
    if da or db:
        return bool(da & db) and share >= need
    if re.search(r"\d", f"{a.get('title')}{b.get('title')}"):     # 看原本的標題：_norm 會把「南京三民站」的三變成 3
        return False
    ga, gb = _bigrams(ta), _bigrams(tb)
    return share >= 0.8 or (need < 0.65 and share >= 0.45 and len(ga & gb) / len(ga | gb) >= 0.45)


def _same_list(a: dict, b: dict) -> bool:
    """同一份特價清單，兩篇各挑不同的當標題（大全聯「美國洋蔥39元」「柳丁65元」）：檔期完全一樣、說明九成一樣、說明夠長。"""
    if not a.get("ends_at") or a.get("starts_at") != b.get("starts_at") or not a.get("source_url") or not b.get("source_url") \
            or a["source_url"] == b["source_url"]:
        return False
    wa, wb = _words(a), _words(b)
    small = min(len(wa), len(wb))
    return small >= 30 and len(wa & wb) / small >= 0.9


def same_offer(a: dict, b: dict) -> bool:
    if canon_brand(a.get("brand_name")) != canon_brand(b.get("brand_name")):
        return False
    ta, tb = _norm(a.get("title")), _norm(b.get("title"))
    close = _close_start(a.get("starts_at"), b.get("starts_at"))
    if (a.get("ends_at") or None) != (b.get("ends_at") or None):
        # 一篇有寫結束日、一篇沒寫：同一件事就算。有寫的那篇只有一天的不算（LINE禮物長期有，另外加碼一天）
        if a.get("ends_at") and b.get("ends_at"):
            return False
        d = a if a.get("ends_at") else b
        return close and d.get("starts_at") != d["ends_at"] and _same_story(a, b, ta, tb)
    if _same_list(a, b):
        return True
    # 結束日一樣、優惠一樣、說明大半一樣（65%）：開始日差很多也是同一檔（一篇是活動中途才報的）
    if (close or not a.get("ends_at")) and _same_story(a, b, ta, tb) or _same_story(a, b, ta, tb, 0.65):
        return True
    if not close:
        return False
    if ta == tb:
        return True
    na, nb = re.findall(r"\d+", ta), re.findall(r"\d+", tb)
    if sorted(na) != sorted(nb):
        return False
    ga, gb = _bigrams(ta), _bigrams(tb)
    sim = len(ga & gb) / len(ga | gb)
    # 有價錢這種 10 以上的數字，標題就很具體，字面像一半就夠；只有「買1送1」這種小數字的要像八成
    #（雪淋霜霜淇淋買1送1、酷聖霜霜淇淋買1送1 是兩個活動）
    return sim >= (0.5 if any(int(x) >= 10 for x in na) else 0.8)


def _rank(o: dict) -> tuple:
    """同一組裡留哪一筆：已上架的優先；沒寫結束日的留最新的（舊的那篇可能早就過了）；再來說明寫比較多的，再來比較早的。"""
    newest = -date.fromisoformat(o["starts_at"]).toordinal() if o.get("starts_at") and not o.get("ends_at") else 0
    # 有寫結束日的比沒寫的好；開始日差很多時留早的（活動中途才報的那篇，開始日寫的是報導那天）
    return (0 if o.get("status") == "approved" else 1, 0 if o.get("ends_at") else 1, newest, -len(o.get("detail") or ""), o.get("id") or 0)


def groups(rows: list[dict]) -> list[list[dict]]:
    out: list[list[dict]] = []
    for r in rows:
        hit = [g for g in out if any(same_offer(o, r) for o in g)]
        out = [g for g in out if g not in hit] + [[o for g in hit for o in g] + [r]]   # 跟兩組都像＝那兩組也是同一件
    return [sorted(g, key=_rank) for g in out if len(g) > 1]


def dedupe_db(db) -> int:
    """資料庫裡上架中、待審核的重複優惠，每組只留一筆，其他改成 rejected（審核頁「不要的」看得到，按錯可以改回）。
    reviewed_at 寫現在，網站一分鐘內就會拿掉（/api/changes）。回傳拿掉幾筆。"""
    rows = db.rows("select id, brand_name, title, detail, starts_at, ends_at, status, source_url from offers "
                   "where status in ('approved', 'pending') order by id")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    n = 0
    for g in groups(rows):
        for o in g[1:]:
            print(f"  重複：#{o['id']} {o['title']} → 留 #{g[0]['id']} {g[0]['title']}（{o['brand_name']}）")
            n += db.changes("update offers set status = 'rejected', reviewed_at = ? where id = ?", [now, o["id"]])
    return n
