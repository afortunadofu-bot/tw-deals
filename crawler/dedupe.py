"""同一個優惠被好幾篇新聞各寫一次（標題差一點點），只留一筆。

2026-11-10 使用者截圖：OK超商「指定飲品39元、2杯69元」在網站上出現 6 次——6 篇新聞、AI 每次取的標題
差一兩個字（「指定飲品單杯39元、2杯69元」），content_hash 擋不掉。

判斷「是同一筆」要很保守，因為同品牌、同檔期也可能真的是不同活動
（2026-11-05：7-11 雪淋霜、酷聖霜霜淇淋都買一送一、都是 11/4～11/9，是兩個活動）：
  - 品牌一樣（用 canon_brand 統一，OKmart＝OK超商）
  - 開始、結束日都一樣
  - 標題裡的數字一樣（39、2、69）
  - 標題字面很像：有數字時兩字一組重疊 ≥ 50%，沒有數字時要 ≥ 80%
都符合才算重複。不確定的還是交給審核頁的「可能是同一檔」讓人判斷。
"""

from __future__ import annotations

import re
import unicodedata
from datetime import datetime, timezone

from .kinds import canon_brand


def _norm(s: str | None) -> str:
    s = unicodedata.normalize("NFKC", s or "").lower()
    return "".join(ch for ch in s if ch.isalnum())


def _bigrams(s: str) -> set[str]:
    return {s[i:i + 2] for i in range(len(s) - 1)} or {s}


def same_offer(a: dict, b: dict) -> bool:
    if canon_brand(a.get("brand_name")) != canon_brand(b.get("brand_name")):
        return False
    if (a.get("starts_at") or None) != (b.get("starts_at") or None) or (a.get("ends_at") or None) != (b.get("ends_at") or None):
        return False
    ta, tb = _norm(a.get("title")), _norm(b.get("title"))
    if ta == tb:
        return True
    na, nb = re.findall(r"\d+", ta), re.findall(r"\d+", tb)
    if sorted(na) != sorted(nb):
        return False
    ga, gb = _bigrams(ta), _bigrams(tb)
    sim = len(ga & gb) / len(ga | gb)
    return sim >= (0.5 if na else 0.8)


def _rank(o: dict) -> tuple:
    """同一組裡留哪一筆：已上架的優先，再來說明寫比較多的，再來比較早的。"""
    return (0 if o.get("status") == "approved" else 1, -len(o.get("detail") or ""), o.get("id") or 0)


def groups(rows: list[dict]) -> list[list[dict]]:
    out: list[list[dict]] = []
    for r in rows:
        for g in out:
            if same_offer(g[0], r):
                g.append(r)
                break
        else:
            out.append([r])
    return [sorted(g, key=_rank) for g in out if len(g) > 1]


def dedupe_db(db) -> int:
    """資料庫裡上架中、待審核的重複優惠，每組只留一筆，其他改成 rejected（審核頁「不要的」看得到，按錯可以改回）。
    reviewed_at 寫現在，網站一分鐘內就會拿掉（/api/changes）。回傳拿掉幾筆。"""
    rows = db.rows("select id, brand_name, title, detail, starts_at, ends_at, status from offers "
                   "where status in ('approved', 'pending') order by id")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    n = 0
    for g in groups(rows):
        for o in g[1:]:
            n += db.changes("update offers set status = 'rejected', reviewed_at = ? where id = ?", [now, o["id"]])
    return n
