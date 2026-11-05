"""爬蟲結果存到哪裡：有 Supabase 的 service_role key 就寫進資料庫，沒有就寫本機檔案。

兩邊都要記「哪些文章已經整理過」：同一篇新聞每天都還掛在分類頁上，不記的話每天都會
重新送 AI 整理一次，白花錢。資料庫那邊的表在 schema_v2_crawl.sql。

優惠一律以 pending 寫入，等管理員審核（P4 做審核後台之前，先在 Supabase 後台直接改 status）。
同一檔活動被兩家媒體都報導的話，content_hash 一樣，第二筆會被略過。
"""

from __future__ import annotations

import hashlib
import json
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

import requests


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

    def close(self) -> None:
        self.state.parent.mkdir(exist_ok=True)
        self.state.write_text(json.dumps(self.seen, ensure_ascii=False, indent=0), "utf-8")


class SupabaseStore:
    """用 PostgREST 直接打，不裝 supabase-py：只用到 select / insert 兩個動作。"""

    def __init__(self, url: str, service_key: str, session: requests.Session | None = None):
        self.base = url.rstrip("/") + "/rest/v1"
        self.s = session or requests.Session()
        self.s.headers.update({"apikey": service_key, "Content-Type": "application/json"})
        # 新格式的 sb_secret_… 不是 JWT，放進 Authorization 會被擋；舊格式（eyJ…）才兩個都帶
        if service_key.startswith("eyJ"):
            self.s.headers["Authorization"] = f"Bearer {service_key}"

    def is_seen(self, urls: list[str]) -> set[str]:
        seen: set[str] = set()
        for i in range(0, len(urls), 50):   # 網址太長會被擋，分批問
            chunk = urls[i:i + 50]
            inlist = ",".join('"' + u.replace('"', "") + '"' for u in chunk)
            r = self.s.get(f"{self.base}/crawl_articles", params={"select": "url", "url": f"in.({inlist})"}, timeout=30)
            r.raise_for_status()
            seen |= {row["url"] for row in r.json()}
        return seen

    def mark_seen(self, url: str, n_offers: int) -> None:
        r = self.s.post(f"{self.base}/crawl_articles", params={"on_conflict": "url"},
                        headers={"Prefer": "resolution=merge-duplicates,return=minimal"},
                        data=json.dumps({"url": url, "offers_found": n_offers}), timeout=30)
        r.raise_for_status()

    def save_offers(self, offers: list[dict]) -> int:
        if not offers:
            return 0
        rows = [{**o, "status": "pending", "crawled_at": datetime.now(timezone.utc).isoformat()} for o in offers]
        r = self.s.post(f"{self.base}/offers", params={"on_conflict": "content_hash"},
                        headers={"Prefer": "resolution=ignore-duplicates,return=representation"},
                        data=json.dumps(rows, ensure_ascii=False).encode("utf-8"), timeout=30)
        r.raise_for_status()
        return len(r.json())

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
