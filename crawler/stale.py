"""沒寫結束日的新聞優惠，太久沒有新的報導就下架，不然會一直掛著（2026-12-28 查到 39 筆是 12 月以前開始的）。

  - 每週換一檔的（週週超瘋價）、門市出清：開始後 7 天
  - 其他：開始後 30 天。同一個活動又有新聞寫到時，store.py 會把開始日換成新的，等於重新算
  - 不動：寫明固定日子或常駐的（每週三會員日、每月 11 日、平日 7 折、充電費率）、最近 14 天有人說還能用的、
    網友投稿的、官方活動頁的（那些由 store.py expire_missing 跟著官網下架）
  - 固定日子但寫了「週年慶、開幕、限時、送完為止」的，還是短期活動，照 30 天算
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone

WEEKLY = re.compile(r"週週|周周|本週|本周|出清")
REGULAR = re.compile(r"每個?月|每[週周]|[週周]一至[週周]?[五日]|平日|會員日|常駐|長期|費率")
LIMITED = re.compile(r"[週周]年慶|開幕|限時特價|[售送換用兌贈]完為止|數量有限")
DAYS, WEEKLY_DAYS, VOTE_DAYS = 30, 7, 14


def is_stale(o: dict, today: date) -> bool:
    text = f"{o.get('title') or ''} {o.get('detail') or ''}"
    start = date.fromisoformat((o.get("starts_at") or o["created_at"])[:10])
    age = (today - start).days
    if WEEKLY.search(text):
        return age > WEEKLY_DAYS
    if REGULAR.search(text) and not LIMITED.search(text):
        return False
    return age > DAYS


def expire_stale(db, today: date) -> list[dict]:
    """改成 expired，回傳下架了哪些。reviewed_at 寫現在，網站一分鐘內就會拿掉（/api/changes）。"""
    since = (today - timedelta(days=VOTE_DAYS)).isoformat()
    rows = db.rows("select id, brand_name, title, detail, starts_at, created_at from offers where status = 'approved' "
                   "and ends_at is null and submitted_by is null and source_tier <> 1 "
                   "and id not in (select offer_id from votes where up > down and last_up >= ?)", [since])
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"
    old = [r for r in rows if is_stale(r, today)]
    for r in old:
        db.query("update offers set status = 'expired', reviewed_at = ? where id = ?", [now, r["id"]])
    return old
