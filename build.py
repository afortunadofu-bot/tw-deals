#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 offers.json 注入 template.html，產生可以直接雙擊開啟的 index.html。

跟壽星日的 build.py 一樣：template.html 是唯一的前端原始碼，index.html 是成品，
不要手改（下次 build 會被蓋掉）。

示範資料的日期寫成「距離今天幾天」（startOffset / endOffset），這裡換算成真的日期。
壽星日的種子資料是常態優惠，寫死日期沒關係；這個站的優惠都有檔期，寫死日期的話
示範資料放兩個月就全部過期，打開來一張卡片都沒有。
「今天」用台灣時間算，在 UTC 的機器（GitHub Actions）上 build 也不會差一天。
"""

import json
import shutil
import sys
import tomllib

from crawler.kinds import BRAND_ALIASES, canon_brand
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
TW = timezone(timedelta(hours=8))


def crawled_offers(today) -> list[dict]:
    """--preview 用：把 data/crawled/ 裡爬蟲抓到、還沒審核的真實優惠，轉成前端的格式。"""
    rows = {}
    for f in sorted((HERE / "data" / "crawled").glob("*.json")):
        for o in json.loads(f.read_text(encoding="utf-8")):
            if o.get("ends_at") and o["ends_at"] < today.isoformat():
                continue
            rows[o["content_hash"]] = {
                "id": "c-" + o["content_hash"][:10], "brand": o["brand_name"], "category": o["category"],
                "title": o["title"], "detail": o.get("detail", ""), "dealType": o.get("deal_type", "discount"),
                "paymentReq": o.get("payment_req", ""), "membership": o.get("membership", ""),
                "startsAt": o.get("starts_at"), "endsAt": o.get("ends_at"), "regions": o.get("regions") or ["全台"],
                "venueName": None, "lat": None, "lng": None, "sourceUrl": o.get("source_url"),
                "sourceTier": o.get("source_tier", 2), "mealSlots": o.get("meal_slots", []),
                "timeFrom": o.get("time_from"), "timeTo": o.get("time_to"),
            }
    return list(rows.values())


SITE_FILES = ["index.html", "logo.svg"]


def google_client_id() -> str:
    """Google 登入的用戶端 ID 寫在 wrangler.toml（後端驗證用同一個），這裡塞進網頁給登入按鈕用。不是祕密。"""
    return tomllib.loads((HERE / "wrangler.toml").read_text(encoding="utf-8"))["vars"].get("GOOGLE_CLIENT_ID", "")


def compact_stores(osm: list[dict]) -> dict:
    """stores.json 的格式：品牌、縣市各存一次，分店只存序號，整包小一半多。"""
    brands = sorted({s["brand"] for s in osm})
    counties = sorted({s["county"] for s in osm if s.get("county")})
    bi = {b: i for i, b in enumerate(brands)}
    ci = {c: i for i, c in enumerate(counties)}
    # 這份檔案放上網站就是公開了 OpenStreetMap 的衍生資料，ODbL 要求標出處、用同樣授權
    return {"license": "Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)",
            "b": brands, "c": counties,
            "s": [[bi[s["brand"]], s.get("name") or "", ci.get(s.get("county")), s["lat"], s["lng"]] for s in osm]}


def build_site() -> None:
    """--site：把要部署到 Cloudflare Pages 的靜態檔放進 site/。
    只放公開的東西：網頁、logo、分店位置。優惠清單 offers.json 由 crawler/publish.py 從資料庫匯出後放進來。
    後端（/api）是 functions/ 跟 worker/，wrangler 部署時自己會帶，不放這裡。爬蟲程式、SQL、測試、預覽檔都不放。"""
    site = HERE / "site"
    if site.exists():
        shutil.rmtree(site)
    site.mkdir()
    for f in SITE_FILES:
        shutil.copy2(HERE / f, site / f)
    osm = json.loads((HERE / "data" / "stores_osm.json").read_text(encoding="utf-8"))
    (site / "stores.json").write_text(json.dumps(compact_stores(osm), ensure_ascii=False, separators=(",", ":")),
                                      encoding="utf-8")
    files = [p for p in site.rglob("*") if p.is_file()]
    size = sum(p.stat().st_size for p in files)
    print(f"site/ 已產生：{len(files)} 個檔案、{size / 1e6:.1f} MB（offers.json 由 crawler.publish 補上）。")


def main() -> None:
    # Windows 的 PowerShell 預設不是 UTF-8，中文訊息會印成亂碼
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    data = json.loads((HERE / "offers.json").read_text(encoding="utf-8"))
    today = datetime.now(TW).date()

    def day(offset):
        return None if offset is None else (today + timedelta(days=offset)).isoformat()

    offers = []
    for i, o in enumerate(data["offers"], 1):
        offers.append({
            "id": f"seed-{i}",
            "brand": o["brand"],
            "category": o["category"],
            "title": o["title"],
            "detail": o.get("detail", ""),
            "dealType": o.get("dealType", "discount"),
            "paymentReq": o.get("paymentReq", ""),
            "membership": o.get("membership", ""),
            # 真資料（之後從爬蟲進來的）直接寫 startsAt / endsAt；示範資料寫 offset
            "startsAt": o.get("startsAt") or day(o.get("startOffset")),
            "endsAt": o.get("endsAt") or day(o.get("endOffset")),
            "regions": o.get("regions") or ["全台"],
            "venueName": o.get("venueName"),
            "lat": o.get("lat"),
            "lng": o.get("lng"),
            "sourceUrl": o.get("sourceUrl"),
            "sourceTier": o.get("sourceTier", 3),
            "mealSlots": o.get("mealSlots", []),
            "timeFrom": o.get("timeFrom"),
            "timeTo": o.get("timeTo"),
        })

    preview = "--preview" in sys.argv
    stores = data.get("stores", [])
    if preview:
        offers = crawled_offers(today)
        # 預覽用 OpenStreetMap 的真實分店，只放這批優惠有用到的品牌（全部 2 萬多家塞進去太大）
        brands = {canon_brand(o["brand"]) for o in offers}
        osm = json.loads((HERE / "data" / "stores_osm.json").read_text(encoding="utf-8"))
        stores = [s for s in osm if s["brand"] in brands]
    payload = {
        "meta": {**data["meta"], "builtOn": today.isoformat(), "preview": preview},
        "offers": offers,
        # 分店：照品牌名稱對到優惠，地圖跟「離我最近」用
        "stores": [{"brand": s["brand"], "name": s["name"], "county": s.get("county"),
                    "lat": s["lat"], "lng": s["lng"]} for s in stores],
    }
    html = (HERE / "template.html").read_text(encoding="utf-8")
    if "/*__OFFERS_DATA__*/" not in html:
        raise SystemExit("template.html 裡找不到 /*__OFFERS_DATA__*/，沒辦法注入資料")
    html = html.replace("/*__OFFERS_DATA__*/",
                        json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    html = html.replace("/*__BRAND_ALIASES__*/", json.dumps(BRAND_ALIASES, ensure_ascii=False, separators=(",", ":")))
    html = html.replace("/*__GOOGLE_CLIENT_ID__*/''", json.dumps(google_client_id()))
    out = "preview.html" if preview else "index.html"
    (HERE / out).write_text(html, encoding="utf-8")
    print(f"{out} 已產生，共 {len(offers)} 筆優惠、{len(stores)} 家分店（{today.isoformat()} 台灣時間）。")
    if "--site" in sys.argv and not preview:
        build_site()


if __name__ == "__main__":
    main()
