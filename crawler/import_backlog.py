"""資料庫開好之後跑一次：把 data/crawled/ 裡存著的優惠匯進 Supabase（一律待審核）。

    $env:SUPABASE_URL="https://xxxx.supabase.co"; $env:SUPABASE_SERVICE_KEY="sb_secret_…"
    python -m crawler.import_backlog --dry-run     # 先看會匯幾筆
    python -m crawler.import_backlog

- 已經過期的不匯（結束日在今天之前），審了也沒用
- 同一筆（content_hash 一樣）重跑不會重複寫入，可以放心跑兩次
- 來源文章也會記進 crawl_articles，爬蟲之後不會再把同一篇送 AI
- Secret key 只放環境變數，不要寫進任何檔案
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .store import SupabaseStore

ROOT = Path(__file__).resolve().parent.parent
TW = timezone(timedelta(hours=8))
COLUMNS = ("brand_name", "category", "title", "detail", "deal_type", "payment_req", "pay_methods", "membership", "starts_at",
           "ends_at", "regions", "meal_slots", "time_from", "time_to", "source_url", "source_tier", "content_hash")


def load_backlog(root: Path = ROOT, today: str | None = None) -> tuple[list[dict], int]:
    today = today or datetime.now(TW).date().isoformat()
    rows, expired = {}, 0
    for f in sorted((root / "data" / "crawled").glob("*.json")):
        for o in json.loads(f.read_text("utf-8")):
            if o.get("ends_at") and o["ends_at"] < today:
                expired += 1
                continue
            # 舊資料（加用餐時段之前抓的）沒有這三欄，補成空的；只送資料表有的欄位
            o.setdefault("meal_slots", [])
            o.setdefault("time_from", None)
            o.setdefault("time_to", None)
            o.setdefault("pay_methods", [])
            rows[o["content_hash"]] = {k: o.get(k) for k in COLUMNS}
    return list(rows.values()), expired


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="把 data/crawled 的優惠匯進 Supabase")
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args(argv)

    rows, expired = load_backlog()
    print(f"要匯入 {len(rows)} 筆（已過期略過 {expired} 筆）")
    if args.dry_run:
        return 0
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if not url or not key:
        print("要先設定 SUPABASE_URL 跟 SUPABASE_SERVICE_KEY（Secret key）")
        return 1
    store = SupabaseStore(url, key)
    saved = 0
    for i in range(0, len(rows), 100):
        saved += store.save_offers(rows[i:i + 100])
    for u in sorted({r["source_url"] for r in rows if r.get("source_url")}):
        store.mark_seen(u, sum(1 for r in rows if r["source_url"] == u))
    print(f"新寫入 {saved} 筆（其他是之前匯過的），都在網站的「審核」等你看")
    return 0


if __name__ == "__main__":
    sys.exit(main())
