"""爬蟲結果存到哪裡：接上 Cloudflare D1（crawler/d1.py）就寫進資料庫，沒有就寫本機檔案。

兩邊都要記「哪些文章已經整理過」：同一篇新聞每天都還掛在分類頁上，不記的話每天都會
重新送 AI 整理一次，白花錢。資料庫那邊的表是 schema.sql 的 crawl_articles。

優惠一律以 pending 寫入，等管理員在網站的「審核」上架。
同一檔活動被兩家媒體都報導的話，content_hash 一樣，第二筆會被略過。
"""

from __future__ import annotations

import hashlib
import json
import unicodedata
from datetime import datetime, timezone
from pathlib import Path


def _norm(s: str | None) -> str:
    s = unicodedata.normalize("NFKC", s or "").lower()
    return "".join(ch for ch in s if ch.isalnum())


def content_hash(o: dict) -> str:
    """品牌＋標題＋檔期。標題只差標點、全半形、大小寫的視為同一筆。"""
    key = "|".join([_norm(o["brand_name"]), _norm(o["title"]), o.get("starts_at") or "", o.get("ends_at") or ""])
    return hashlib.sha1(key.encode("utf-8")).hexdigest()


class LocalStore:
    def __init__(self, root: Path):
        self.state = root / "crawl_state" / "seen.json"
        self.out_dir = root / "crawl_out"
        self.seen: dict[str, str] = json.loads(self.state.read_text("utf-8")) if self.state.exists() else {}

    def is_seen(self, urls: list[str]) -> set[str]:
        return {u for u in urls if u in self.seen}

    def mark_seen(self, url: str, n_offers: int) -> None:
        self.seen[url] = datetime.now(timezone.utc).isoformat()

    def save_offers(self, offers: list[dict]) -> int:
        self.out_dir.mkdir(exist_ok=True)
        path = self.out_dir / f"{datetime.now(timezone.utc).date().isoformat()}.json"
        old = json.loads(path.read_text("utf-8")) if path.exists() else []
        have = {o["content_hash"] for o in old}
        new = [o for o in offers if o["content_hash"] not in have]
        path.write_text(json.dumps(old + new, ensure_ascii=False, indent=1), "utf-8")
        return len(new)

    def expire_missing(self, src, urls: list[str]) -> int:
        return 0

    def close(self) -> None:
        self.state.parent.mkdir(exist_ok=True)
        self.state.write_text(json.dumps(self.seen, ensure_ascii=False, indent=0), "utf-8")


class D1Store(LocalStore):
    """Cloudflare D1（crawler/d1.py）。優惠預設 pending（管理員打開 meta.crawl_auto 就直接上架），同一筆（content_hash 一樣）重送會略過。

    也照 LocalStore 寫一份 crawl_out/日期.json：GitHub Actions 會把它存進 repo 的 data/crawled/，
    等於每天在 git 裡多一份免費備份。「看過哪些文章」記在 D1 的 crawl_articles，不靠 cache。"""

    COLUMNS = ("brand_name", "category", "title", "detail", "deal_type", "payment_req", "membership", "starts_at",
               "ends_at", "regions", "meal_slots", "time_from", "time_to", "source_url", "source_tier", "content_hash", "venue_name")

    def __init__(self, db, root: Path):
        super().__init__(root)
        self.db = db

    def is_seen(self, urls: list[str]) -> set[str]:
        seen: set[str] = set()
        for i in range(0, len(urls), 50):
            chunk = urls[i:i + 50]
            rows = self.db.rows(f"select url from crawl_articles where url in ({','.join('?' * len(chunk))})", chunk)
            seen |= {r["url"] for r in rows}
        return seen

    def mark_seen(self, url: str, n_offers: int) -> None:
        self.db.query("insert into crawl_articles(url, offers_found) values (?, ?) "
                      "on conflict(url) do update set offers_found = excluded.offers_found", [url, n_offers])

    def save_offers(self, offers: list[dict]) -> int:
        if not offers:
            return 0
        super().save_offers(offers)      # crawl_out/ 的備份
        saved = 0
        cols = ", ".join(self.COLUMNS)
        marks = ", ".join("?" * len(self.COLUMNS))
        from .dedupe import same_offer
        # 管理員打開「爬蟲來的自動上架」：直接上架，記在 auto_published（管理員「已上架」會標出來）
        auto = any(r.get("value") == "1" for r in self.db.rows("select value from meta where key = 'crawl_auto'"))
        status = "approved" if auto else "pending"
        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{datetime.now(timezone.utc).microsecond // 1000:03d}Z"
        for o in offers:
            # 同一檔活動被別篇新聞寫過（標題差一兩個字）就不再寫一筆，見 crawler/dedupe.py
            near = self.db.rows("select id, brand_name, title, detail, starts_at, ends_at, source_url from offers "
                                "where (ends_at is ? or ends_at is null or ? is null) and status in ('approved', 'pending')", [o.get("ends_at")] * 2)
            same = next((r for r in near if same_offer(o, r)), None)
            if same:
                # 沒寫結束日、過一陣子又有新聞寫到：還在辦，換成新的那篇（不算新增，通知不會重複說）
                if o.get("ends_at") and not same["ends_at"]:      # 新的這篇有寫結束日：補上去，到期會自己下架
                    self.db.query("update offers set ends_at = ? where id = ? and submitted_by is null", [o["ends_at"], same["id"]])
                elif not o.get("ends_at") and not same["ends_at"] and (o.get("starts_at") or "") > (same["starts_at"] or ""):
                    self.db.query("update offers set starts_at = ?, detail = ?, source_url = ? where id = ? "
                                  "and submitted_by is null and coalesce(source_tier, 0) <> 1",
                                  [o["starts_at"], o.get("detail") or same["detail"], o.get("source_url") or same["source_url"], same["id"]])
                continue
            vals = [json.dumps(o.get(c) or (["全台"] if c == "regions" else []), ensure_ascii=False)
                    if c in ("regions", "meal_slots") else o.get(c) for c in self.COLUMNS]
            vals = ["" if v is None and c in ("detail", "payment_req", "membership") else v for c, v in zip(self.COLUMNS, vals)]
            n = self.db.changes(f"insert or ignore into offers({cols}, status, reviewed_at) values ({marks}, ?, ?)",
                                vals + [status, now if auto else None])
            if n and auto and o.get("content_hash"):
                self.db.query("insert or ignore into auto_published(offer_id, at) select id, ? from offers where content_hash = ?",
                              [now, o["content_hash"]])
            saved += n
        return saved

    def expire_missing(self, src, urls: list[str]) -> int:
        """官方活動頁：沒寫截止日的優惠，官網清單上已經沒有那一頁了就下架，不然會永遠掛著。
        只動爬蟲從這張清單抓的（submitted_by 是空的、網址是這個來源的內頁）；有寫截止日的照日期走。"""
        import re
        from .official import same_page
        live = {same_page(u) for u in urls}
        n = 0
        for r in self.db.rows("select id, source_url from offers where status in ('approved', 'pending') and ends_at is null "
                              "and submitted_by is null and source_tier = 1 and source_url like ?", [src.host + "%"]):
            if src.link and not re.search(src.link, r["source_url"]):
                continue                       # 同一個網站的另一張清單（寶雅有兩張）
            if same_page(r["source_url"]) not in live:
                n += self.db.changes("update offers set status = 'expired', reviewed_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') where id = ?", [r["id"]])
        return n

    def close(self) -> None:
        pass


class ManualStore:
    """--url 指定文章時用：不查、不記「整理過了沒」，結果寫到 crawl_out/manual-模型.json。"""

    def __init__(self, root: Path, model: str):
        self.path = root / "crawl_out" / f"manual-{model}.json"

    def is_seen(self, urls: list[str]) -> set[str]:
        return set()

    def mark_seen(self, url: str, n_offers: int) -> None:
        pass

    def save_offers(self, offers: list[dict]) -> int:
        self.path.parent.mkdir(exist_ok=True)
        self.path.write_text(json.dumps(offers, ensure_ascii=False, indent=1), "utf-8")
        return len(offers)

    def close(self) -> None:
        pass
