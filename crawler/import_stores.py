"""（選用，網站不需要）把 data/stores_osm.json（OpenStreetMap 的連鎖店位置）匯進 Supabase 的 brands、stores。

2026-11-10 起網站的分店改讀網站自己的 stores.json（build.py --site 產生、放 Cloudflare），
不從 Supabase 讀，免得吃掉免費版一個月 5 GB 的流量。這支留著給之後想在資料庫裡查分店、做後台時用。

    $env:SUPABASE_URL="https://xxxx.supabase.co"; $env:SUPABASE_SERVICE_KEY="sb_secret_…"
    python -m crawler.import_stores --dry-run
    python -m crawler.import_stores

- 品牌用統一後的名字（crawler/kinds.py 的 canon_brand），分類用 guess_kind 猜，之後可以在後台改
- 分店用 OpenStreetMap 的編號當 place_id（osm:n123…），重跑只會更新、不會重複；
  管理員手動藏掉的分店（hidden）不會被打開，因為匯入時不送 hidden 這個欄位
- 前端是用品牌名字對分店，不靠 offers.brand_id，所以優惠那邊不用改
- 每季重抓一次：先 python -m crawler.osm_stores，再跑這支
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import requests

from .kinds import guess_kind

ROOT = Path(__file__).resolve().parent.parent


def plan(stores: list[dict]) -> tuple[list[dict], list[dict]]:
    """回傳（要 upsert 的品牌, 要 upsert 的分店，brand_id 先放品牌名字，拿到 id 再換）。"""
    brands = sorted({s["brand"] for s in stores})
    brand_rows = [{"name": b, "category": guess_kind(b)} for b in brands]
    store_rows = [{"brand": s["brand"], "name": s.get("name") or "", "county": s.get("county"),
                   "lat": s["lat"], "lng": s["lng"], "place_id": "osm:" + s["osm"]} for s in stores]
    return brand_rows, store_rows


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="把 OpenStreetMap 的連鎖店位置匯進 Supabase")
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args(argv)

    stores = json.loads((ROOT / "data" / "stores_osm.json").read_text("utf-8"))
    brand_rows, store_rows = plan(stores)
    print(f"要匯入 {len(brand_rows)} 個品牌、{len(store_rows)} 家分店")
    if args.dry_run:
        return 0
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if not url or not key:
        print("要先設定 SUPABASE_URL 跟 SUPABASE_SERVICE_KEY（Secret key）")
        return 1
    base = url.rstrip("/") + "/rest/v1"
    s = requests.Session()
    s.headers.update({"apikey": key, "Content-Type": "application/json"})
    if key.startswith("eyJ"):
        s.headers["Authorization"] = f"Bearer {key}"

    r = s.post(f"{base}/brands", params={"on_conflict": "name"},
               headers={"Prefer": "resolution=merge-duplicates,return=representation"},
               data=json.dumps(brand_rows, ensure_ascii=False).encode("utf-8"), timeout=60)
    r.raise_for_status()
    ids = {b["name"]: b["id"] for b in r.json()}
    done = 0
    for i in range(0, len(store_rows), 1000):
        chunk = [{**{k: v for k, v in row.items() if k != "brand"}, "brand_id": ids[row["brand"]]}
                 for row in store_rows[i:i + 1000]]
        r = s.post(f"{base}/stores", params={"on_conflict": "place_id"},
                   headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
                   data=json.dumps(chunk, ensure_ascii=False).encode("utf-8"), timeout=120)
        r.raise_for_status()
        done += len(chunk)
        print(f"  分店 {done}/{len(store_rows)}")
    print("完成。網站上的「離我最近」跟地圖會用這些分店。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
