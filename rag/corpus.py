"""Load crawled offers into a de-duplicated corpus for retrieval.

Each crawled day is a JSON list in data/crawled/YYYY-MM-DD.json. The same offer
can show up on several days, so offers are keyed by content_hash (or, for older
rows without one, by brand + title) and the latest copy wins.
"""
from __future__ import annotations

import glob
import hashlib
import json
import os
from dataclasses import dataclass
from datetime import date

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CRAWLED_GLOB = os.path.join(ROOT, "data", "crawled", "*.json")


@dataclass(frozen=True)
class Offer:
    id: str
    brand: str
    category: str
    title: str
    detail: str
    deal_type: str
    payment_req: str
    membership: str
    starts_at: str | None
    ends_at: str | None
    regions: tuple[str, ...]
    source_url: str

    def text(self) -> str:
        """The passage that gets indexed and shown to the model."""
        when = f"{self.starts_at or '?'} 至 {self.ends_at or '未定'}"
        parts = [
            f"{self.brand}｜{self.category}｜{self.title}",
            self.detail,
            f"期間：{when}",
            f"地區：{'、'.join(self.regions) or '未註明'}",
        ]
        if self.payment_req:
            parts.append(f"付款條件：{self.payment_req}")
        if self.membership:
            parts.append(f"會員條件：{self.membership}")
        return "\n".join(p for p in parts if p)

    def active_on(self, day: date) -> bool:
        d = day.isoformat()
        if self.starts_at and self.starts_at > d:
            return False
        if self.ends_at and self.ends_at < d:
            return False
        return True

    def in_region(self, region: str) -> bool:
        return not self.regions or "全台" in self.regions or any(region in r or r in region for r in self.regions)

    def to_dict(self) -> dict:
        return {
            "id": self.id, "brand": self.brand, "category": self.category, "title": self.title,
            "detail": self.detail, "deal_type": self.deal_type, "starts_at": self.starts_at,
            "ends_at": self.ends_at, "regions": list(self.regions), "source_url": self.source_url,
        }


def _offer_id(row: dict) -> str:
    key = row.get("content_hash") or f"{row.get('brand_name')}|{row.get('title')}"
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:10]


def from_row(row: dict) -> Offer:
    return Offer(
        id=_offer_id(row),
        brand=(row.get("brand_name") or "").strip(),
        category=row.get("category") or "其他",
        title=(row.get("title") or "").strip(),
        detail=(row.get("detail") or "").strip(),
        deal_type=row.get("deal_type") or "",
        payment_req=row.get("payment_req") or "",
        membership=row.get("membership") or "",
        starts_at=row.get("starts_at"),
        ends_at=row.get("ends_at"),
        regions=tuple(row.get("regions") or ()),
        source_url=row.get("source_url") or "",
    )


def load(pattern: str = CRAWLED_GLOB) -> list[Offer]:
    by_id: dict[str, Offer] = {}
    for path in sorted(glob.glob(pattern)):  # oldest first, so later days overwrite
        with open(path, encoding="utf-8") as f:
            for row in json.load(f):
                if row.get("title"):
                    o = from_row(row)
                    by_id[o.id] = o
    return list(by_id.values())


def fingerprint(offers: list[Offer]) -> str:
    """Changes whenever the corpus changes; used to invalidate the embedding cache."""
    h = hashlib.sha1()
    for o in offers:
        h.update(o.id.encode())
        h.update(o.text().encode("utf-8"))
    return h.hexdigest()[:12]
