"""從 OpenStreetMap 抓全台連鎖店的位置，給地圖跟「離我最近」用。

為什麼用 OpenStreetMap：壽星日用 Google Places 抓分店，要錢又要金鑰；這個站的優惠八成是超商、
量販超市，OpenStreetMap 上這些店都有座標（2026-11-09 抓：7-Eleven 5,954 家、全家 3,630、萊爾富 1,723、
全聯 1,072…），免費，網站地圖本來就用 OpenStreetMap 的圖磚，也已經標了出處。

授權：OpenStreetMap 資料是 ODbL。網站上要標「© OpenStreetMap contributors」（地圖右下角已經有）；
如果之後把這份店家資料整包公開出去，也要用 ODbL 公開。

    python -m crawler.osm_stores                 # 抓一次（Overpass API，約 1～2 分鐘），寫 data/stores_osm.json
    python -m crawler.osm_stores --raw raw.json  # 用已經下載的 Overpass 回應重算，不連網

只留「有對到別名表」或「全台超過 20 家」的品牌：小店一兩家的資料品質不穩，也用不到。
每季重抓一次就好，連鎖店開關店沒那麼快。
"""

from __future__ import annotations

import argparse
import collections
import json
import sys
from pathlib import Path

import requests

from .kinds import BRAND_ALIASES, canon_brand, guess_kind

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "stores_osm.json"
QUERY = """[out:json][timeout:240];
area["ISO3166-1"="TW"][admin_level=2]->.tw;
(
  nwr["shop"~"convenience|supermarket|department_store|wholesale"]["brand"](area.tw);
  nwr["amenity"~"fast_food|cafe|restaurant"]["brand"](area.tw);
);
out center tags;"""
MIN_STORES = 20
EXCLUDE = {"蝦皮店到店"}   # 取貨店，不是吃的
COUNTIES = ("台北市", "新北市", "基隆市", "桃園市", "新竹市", "新竹縣", "苗栗縣", "台中市", "彰化縣", "南投縣",
            "雲林縣", "嘉義市", "嘉義縣", "台南市", "高雄市", "屏東縣", "宜蘭縣", "花蓮縣", "台東縣", "澎湖縣", "金門縣", "連江縣")


def fetch() -> dict:
    r = requests.post("https://overpass-api.de/api/interpreter", data={"data": QUERY},
                      headers={"User-Agent": "tw-deals-store-import/0.1"}, timeout=300)
    r.raise_for_status()
    return r.json()


def county_of(tags: dict) -> str | None:
    for k in ("addr:city", "addr:county", "addr:province", "is_in:city"):
        v = (tags.get(k) or "").replace("臺", "台")
        for c in COUNTIES:
            if c in v:
                return c
    return None


def branch_name(tags: dict, canon: str) -> str:
    """「7-ELEVEN 忠孝門市」→「忠孝門市」；沒有分店名就用品牌名。"""
    name = tags.get("name:zh") or tags.get("name") or ""
    for n in BRAND_ALIASES.get(canon, []) + [tags.get("brand", ""), canon]:
        if n and name.startswith(n):
            name = name[len(n):]
    name = name.strip(" -‧·()（）")
    return name or tags.get("branch") or ""


def build(raw: dict) -> list[dict]:
    rows = []
    for e in raw.get("elements", []):
        t = e.get("tags", {})
        lat = e.get("lat") or (e.get("center") or {}).get("lat")
        lng = e.get("lon") or (e.get("center") or {}).get("lon")
        if lat is None or lng is None or not t.get("brand"):
            continue
        canon = canon_brand(t.get("brand:zh") or t["brand"])
        rows.append({"brand": canon, "name": branch_name(t, canon), "county": county_of(t),
                     "lat": round(lat, 5), "lng": round(lng, 5), "osm": f"{e['type'][0]}{e['id']}"})
    count = collections.Counter(r["brand"] for r in rows)
    keep = {b for b, n in count.items() if (b in BRAND_ALIASES or n >= MIN_STORES) and b not in EXCLUDE}
    rows = [r for r in rows if r["brand"] in keep]
    fill_county(rows)
    rows.sort(key=lambda r: (r["brand"], r["osm"]))
    return rows


def fill_county(rows: list[dict]) -> None:
    """OpenStreetMap 上約四成的店沒寫縣市。限定縣市的優惠要靠縣市篩分店，所以用「附近有寫縣市的店」補：
    地圖切成約 3 公里的格子，看同一格（沒有就往外一圈）裡最多店寫的是哪個縣市。縣市交界偶爾會錯，夠用了。"""
    cell = lambda r: (round(r["lat"] / 0.03), round(r["lng"] / 0.03))
    votes: dict[tuple, collections.Counter] = collections.defaultdict(collections.Counter)
    for r in rows:
        if r["county"]:
            votes[cell(r)][r["county"]] += 1
    for r in rows:
        if r["county"]:
            continue
        cx, cy = cell(r)
        for ring in (0, 1, 2):
            c = collections.Counter()
            for dx in range(-ring, ring + 1):
                for dy in range(-ring, ring + 1):
                    c.update(votes.get((cx + dx, cy + dy), {}))
            if c:
                r["county"] = c.most_common(1)[0][0]
                break


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="從 OpenStreetMap 抓連鎖店位置")
    p.add_argument("--raw", help="用已經下載的 Overpass 回應（JSON 檔），不連網")
    args = p.parse_args(argv)
    raw = json.loads(Path(args.raw).read_text("utf-8")) if args.raw else fetch()
    rows = build(raw)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), "utf-8")
    count = collections.Counter(r["brand"] for r in rows)
    print(f"寫入 {OUT.relative_to(ROOT)}：{len(rows)} 家店、{len(count)} 個品牌")
    for b, n in count.most_common(25):
        print(f"  {b}（{guess_kind(b)}）{n}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
