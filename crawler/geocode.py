"""特賣會、展覽、單店活動這種「只有一個地點」的優惠：把地點換成經緯度，地圖上才看得到、才能照遠近排。

用 OpenStreetMap 的 Nominatim（免費、不用金鑰）。照它的使用規定：
- 一秒最多一次（這裡每次之間隔 1.1 秒），一次匯出最多查 LIMIT 次
- User-Agent 寫清楚是誰
- 查過的（不管有沒有查到）都記在 geocode_cache，不重查；網路錯誤不記，下次匯出再試

怎麼查才準（2026-11-13 實測：「台北市信義路五段 5 號」會被模糊比對到忠孝東路五段的大樓）：
1. 先查場地名稱（「台北世貿一館」），查到的地方要跟地址在同一個縣市才算
2. 查不到再查地址，但查到的地方要有地址裡的那條路（「信義路五段」）才算
兩個都不合就當作查不到，寧可不放地圖也不要放錯地方。
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timezone

import requests

NOMINATIM = "https://nominatim.openstreetmap.org/search"
UA = "tw-deals-geocoder/0.1 (+https://tw-deals.pages.dev)"
LIMIT = 15
KEY = "v2|"          # 快取的版本：v1 只照地址查，有放錯的，換 v2 全部重查
COUNTY_RE = re.compile(r"(台北|臺北|新北|基隆|桃園|新竹|苗栗|台中|臺中|彰化|南投|雲林|嘉義|台南|臺南|高雄|屏東|宜蘭|花蓮|台東|臺東|澎湖|金門|連江)[市縣]")
ROAD_RE = re.compile(r"([一-鿿]{1,6}(?:路|街|大道)(?:[一二三四五六七八九十]段)?)")


def split_venue(venue: str) -> tuple[str, str]:
    """「台北世貿一館（台北市信義路五段 5 號）」→（場地名稱, 地址）。沒有括號的：看起來像地址就當地址。"""
    venue = (venue or "").strip()
    m = re.search(r"[（(]([^（）()]+)[）)]\s*$", venue)
    if m:
        return venue[:m.start()].strip(), m.group(1).strip()
    return ("", venue) if COUNTY_RE.match(venue) else (venue, "")


def _n(s: str) -> str:
    return (s or "").replace("臺", "台").replace(" ", "")


def lookup(q: str, get=requests.get) -> tuple[float, float, str] | None:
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
    return lat, lng, d[0].get("display_name", "")


def locate(venue: str, get=requests.get, sleep=time.sleep, budget: list | None = None) -> tuple[float, float] | None | bool:
    """回傳 (lat, lng)、None（查不到）、False（這次額度用完或網路錯誤，下次再查）。"""
    name, addr = split_venue(venue)
    county = COUNTY_RE.search(addr)
    rest = re.sub(r"^.*?[市縣]", "", addr) if county else addr
    # 拿掉「北區」「新市區」「竹北市」跟「豐華里」，只留路名
    rest, k = re.subn(r"^[一-鿿]{1,3}?[區鄉鎮](?=[一-鿿])", "", rest)
    if not k:
        rest = re.sub(r"^[一-鿿]{1,3}?市(?=[一-鿿])", "", rest)
    rest = re.sub(r"^[一-鿿]{1,3}?[里村](?=[一-鿿])", "", rest)
    road = ROAD_RE.search(rest)
    budget = budget if budget is not None else [LIMIT]
    tries = []
    if name:
        tries.append((name, lambda disp: not county or _n(county.group(0)) in _n(disp)))
    if addr:
        tries.append((addr, lambda disp: bool(road) and _n(road.group(1)) in _n(disp)))
    for q, ok in tries:
        if budget[0] <= 0:
            return False
        if budget[0] < LIMIT:
            sleep(1.1)
        budget[0] -= 1
        try:
            res = lookup(q, get)
        except Exception:
            return False
        if res and ok(res[2]):
            return res[0], res[1]
    return None


def geocode_venues(db, limit: int = LIMIT, get=requests.get, sleep=time.sleep) -> int:
    """還沒有經緯度、有寫地點的優惠（上架中、待審）補上經緯度。回傳補了幾筆。"""
    if not db.rows("select 1 as x from geocode_cache where q like ? limit 1", [KEY + "%"]):
        db.query("update offers set lat = null, lng = null where coalesce(venue_name, '') != ''")   # 換版本：舊的全部重查
    rows = db.rows("select id, venue_name from offers where status in ('approved', 'pending') "
                   "and coalesce(venue_name, '') != '' and lat is null order by id desc limit 200")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    budget = [limit]
    done = 0
    for r in rows:
        key = KEY + r["venue_name"].strip()
        c = db.rows("select lat, lng from geocode_cache where q = ?", [key])
        if c:
            hit = (c[0]["lat"], c[0]["lng"]) if c[0]["lat"] is not None else None
        else:
            hit = locate(r["venue_name"], get, sleep, budget)
            if hit is False:
                if budget[0] <= 0:
                    break
                continue
            db.query("insert or replace into geocode_cache(q, lat, lng, at) values (?, ?, ?, ?)",
                     [key, hit[0] if hit else None, hit[1] if hit else None, now])
        if hit:
            db.query("update offers set lat = ?, lng = ? where id = ?", [hit[0], hit[1], r["id"]])
            done += 1
    return done
