"""資料庫開好之後跑一次：把 data/crawled/ 裡存著的優惠匯進 Cloudflare D1（一律待審核）。

不用在自己電腦跑：GitHub → Actions → crawl → Run workflow → 勾「把 data/crawled 匯進資料庫」（SETUP.md 步驟 6）。
在自己電腦跑也可以，要先設 CLOUDFLARE_API_TOKEN、CLOUDFLARE_ACCOUNT_ID 環境變數：

    python -m crawler.import_backlog --dry-run     # 先看會匯幾筆
    python -m crawler.import_backlog

- 已經過期的不匯（結束日在今天之前），審了也沒用
- 同一筆（content_hash 一樣）重跑不會重複寫入，可以放心跑兩次
- 來源文章也會記進 crawl_articles，爬蟲之後不會再把同一篇送 AI
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import d1
from .store import D1Store

ROOT = Path(__file__).resolve().parent.parent
TW = timezone(timedelta(hours=8))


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
            rows[o["content_hash"]] = {k: o.get(k) for k in D1Store.COLUMNS}
    return list(rows.values()), expired


def run(db, root: Path = ROOT) -> int:
    rows, _ = load_backlog(root)
    with tempfile.TemporaryDirectory() as tmp:      # 不要再寫一份 crawl_out（已經在 data/crawled 了）
        store = D1Store(db, Path(tmp))
        saved = store.save_offers(rows)
        for u in sorted({r["source_url"] for r in rows if r.get("source_url")}):
            store.mark_seen(u, sum(1 for r in rows if r["source_url"] == u))
    return saved


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="把 data/crawled 的優惠匯進 Cloudflare D1")
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args(argv)

    rows, expired = load_backlog()
    print(f"要匯入 {len(rows)} 筆（已過期略過 {expired} 筆）")
    if args.dry_run:
        return 0
    try:
        db = d1.D1.from_env()
    except d1.D1Error as e:
        print(e)
        return 1
    d1.ensure_schema(db)
    print(f"新寫入 {run(db)} 筆（其他是之前匯過的），都在網站的「審核」等你看")
    return 0


if __name__ == "__main__":
    sys.exit(main())
