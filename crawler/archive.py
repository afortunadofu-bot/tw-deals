"""把這次爬蟲的結果（crawl_out/日期.json）併進 repo 的 data/crawled/日期.json。

為什麼：資料庫還沒開之前，爬蟲整理出的優惠只存在 GitHub Actions 的 artifact，30 天後就被刪掉；
可是那些文章已經記成「整理過了」，之後不會再送 AI。不存進 repo 的話，這些優惠就永遠找不回來。
（2026-11-09 發現：11/5～11/9 已經累積 166 筆。）

資料庫開好之後跑一次 `python -m crawler.import_backlog`，就會把這些全部匯進去待審核。
比較模式（--url）產生的 manual-*.json 不收：那是拿來比較模型的，不是正式結果。

    python -m crawler.archive        # GitHub Actions 每次跑完會自動執行
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def archive(root: Path = ROOT) -> int:
    dest_dir = root / "data" / "crawled"
    added = 0
    for f in sorted((root / "crawl_out").glob("2*.json")):
        dest = dest_dir / f.name
        old = {o["content_hash"]: o for o in json.loads(dest.read_text("utf-8"))} if dest.exists() else {}
        for o in json.loads(f.read_text("utf-8")):
            if o["content_hash"] not in old:
                old[o["content_hash"]] = o
                added += 1
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(list(old.values()), ensure_ascii=False, indent=1), "utf-8")
    return added


if __name__ == "__main__":
    import sys
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    print(f"併進 data/crawled：新增 {archive()} 筆")
