"""特賣會、展覽、單店活動這種「只有一個地點」的優惠：把地點換成經緯度，地圖上才看得到、才能照遠近排。

用 OpenStreetMap 的 Nominatim（免費、不用金鑰）。照它的使用規定：
- 一秒最多一次（這裡每次之間隔 1.1 秒），一次匯出最多查 LIMIT 次
- User-Agent 寫清楚是誰
- 查過的（不管有沒有查到）都記在 geocode_cache，不重查；網路錯誤不記，下次匯出再試

怎麼查才準（2026-11-13 實測：「台北市信義路五段 5 號」會被模糊比對到忠孝東路五段的大樓）：
1. 先查場地名稱（「台北世貿一館」），查到的地方要跟地址在同一個縣市才算
2. 名稱有樓層、棟別的（「中友百貨C棟13F國際大廳」），去掉再查一次（「中友百貨」）
3. 再查地址（去掉幾樓），查到的地方要有地址裡的那條路（「信義路五段」）才算
4. 最後用門牌結構化查（street=「20 民權西路」、city=「臺北市」），第一段要剛好是「20號」才算（不然會比對到「262之20號」）
都不合就當作查不到，寧可不放地圖也不要放錯地方。
"""

from __future__ import annotations

import re
import time
from datetime import datetime, timezone

import requests

NOMINATIM = "https://nominatim.openstreetmap.org/search"
UA = "tw-deals-geocoder/0.1 (+https://tw-deals.pages.dev)"
LIMIT = 15
KEY = "v3|"          # 快取的版本：v1 只照地址查，有放錯的，換 v2 全部重查；v3 多試去掉樓層的名稱、門牌號碼查，v2 沒查到的重查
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


def clean_name(name: str) -> str:
    """「中友百貨C棟13F國際大廳」→「中友百貨」：OpenStreetMap 只認得建築物，樓層、棟別、廳名都查不到。"""
    m = re.search(r"[A-Za-z]?棟|\d+\s*[Ff](?![A-Za-z])|\d+\s*樓|[Bb]\d+|地下", name or "")
    return (name[:m.start()] if m else name or "").strip()


def lookup(q, get=requests.get) -> tuple[float, float, str] | None:
    """q 是字串：自由搜尋；是 dict：結構化搜尋（street、city）。"""
    params = {"format": "json", "limit": 1, "countrycodes": "tw", "accept-language": "zh-TW"}
    params.update(q if isinstance(q, dict) else {"q": q})
    r = get(NOMINATIM, params=params, headers={"User-Agent": UA}, timeout=20)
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
    num = re.search(r"(\d+(?:之\d+)?)\s*號", rest)
    budget = budget if budget is not None else [LIMIT]
    same_county = lambda disp: not county or _n(county.group(0)) in _n(disp)
    has_road = lambda disp: bool(road) and _n(road.group(1)) in _n(disp)
    tries = []
    if name:
        tries.append((name, same_county))                          # 1. 場地名稱，縣市要對
        short = clean_name(name)
        if short and short != name:
            tries.append((short, same_county))                     # 2. 去掉樓層、棟別的名稱
    if addr:
        tries.append((re.sub(r"號.*$", "號", addr), has_road))      # 3. 地址（去掉幾樓），路名要對
        if county and road and num:                                # 4. 門牌結構化查詢：第一段要剛好是這個門牌號碼
            tries.append(({"street": f"{num.group(1)} {road.group(1)}", "city": county.group(0).replace("台", "臺")},
                          lambda disp: has_road(disp) and _n(disp).split(",")[0] == f"{num.group(1)}號"))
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
        if db.rows("select 1 as x from geocode_cache where q like 'v2|%' limit 1"):
            # v2 → v3：v2 查到的都對，搬過來沿用；v2 沒查到的丟掉，用新方法重查
            db.query("insert or ignore into geocode_cache(q, lat, lng, at) select 'v3|' || substr(q, 4), lat, lng, at from geocode_cache "
                     "where q like 'v2|%' and lat is not null")
            db.query("delete from geocode_cache where q like 'v2|%'")
        else:
            db.query("update offers set lat = null, lng = null where coalesce(venue_name, '') != ''")   # v1 有放錯的：全部重查
    rows = db.rows("select id, venue_name from offers where status in ('approved', 'pending') "
                   "and coalesce(venue_name, '') != '' and lat is null order by id desc limit 200")
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    budget = [limit]
    done = 0
    for r in rows:
        if re.search(r"[、，,／/]|等\s*\d*\s*[家間]", split_venue(r["venue_name"])[0] or r["venue_name"]):
            continue                            # 「愛買水湳店、愛買桃園店」這種好幾個地點的：不放成一個點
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
