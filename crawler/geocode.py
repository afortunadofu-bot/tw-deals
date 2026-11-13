"""特賣會、展覽、單店活動這種「只有一個地點」的優惠：把地址換成經緯度，地圖上才看得到、才能照遠近排。

用 OpenStreetMap 的 Nominatim（免費、不用金鑰）。照它的使用規定：
- 一秒最多一次（這裡每次之間隔 1.1 秒），一次匯出最多查 LIMIT 個
- User-Agent 寫清楚是誰
- 查過的（不管有沒有查到）都記在 geocode_cache，不重查
網路錯誤不記，下次匯出再試。
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timezone

import requests

NOMINATIM = "https://nominatim.openstreetmap.org/search"
UA = "tw-deals-geocoder/0.1 (+https://tw-deals.pages.dev)"
LIMIT = 15


def queries_for(venue: str) -> list[str]:
    """「台北世貿一館（台北市信義路五段 5 號）」→ 先查括號裡的地址，查不到再查場地名稱。"""
    venue = (venue or "").strip()
    m = re.search(r"[（(]([^（）()]+)[）)]\s*$", venue)
    out = []
    if m:
        out.append(m.group(1).strip())
        name = venue[:m.start()].strip()
        if name:
            out.append(name)
    elif venue:
        out.append(venue)
    return out


def lookup(q: str, get=requests.get) -> tuple[float, float] | None:
    r = get(NOMINATIM, params={"q": q, "format": "json", "limit": 1, "countrycodes": "tw", "accept-language": "zh-TW"},
            headers={"User-Agent": UA}, timeout=20)
    if r.status_code != 200:
        raise RuntimeError(f"Nominatim 回 {r.status_code}")
    d = r.json()
    if not d:
        return None
    lat, lng = float(d[0]["lat"]), float(d[0]["lon"])
    if not (21 < lat < 26.6 and 118 < lng < 122.5):      # 不在台灣（含金馬）就當作沒查到
        return None
    return lat, lng


def geocode_venues(db, limit: int = LIMIT, get=requests.get, sleep=time.sleep) -> int:
    """還沒有經緯度、有寫地點的優惠（上架中、待審）補上經緯度。回傳補了幾筆。"""
    rows = db.rows("select id, venue_name from offers where status in ('approved', 'pending') "
                   "and coalesce(venue_name, '') != '' and lat is null order by id desc limit 200")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    asked = done = 0
    for r in rows:
        hit = None
        for q in queries_for(r["venue_name"]):
            c = db.rows("select lat, lng from geocode_cache where q = ?", [q])
            if c:
                res = (c[0]["lat"], c[0]["lng"]) if c[0]["lat"] is not None else None
            else:
                if asked >= limit:
                    break
                if asked:
                    sleep(1.1)
                asked += 1
                try:
                    res = lookup(q, get)
                except Exception:
                    break                       # 網路、伺服器問題：不記，下次再查
                db.query("insert or replace into geocode_cache(q, lat, lng, at) values (?, ?, ?, ?)",
                         [q, res[0] if res else None, res[1] if res else None, now])
            if res:
                hit = res
                break
        if hit:
            db.query("update offers set lat = ?, lng = ? where id = ?", [hit[0], hit[1], r["id"]])
            done += 1
    return done
