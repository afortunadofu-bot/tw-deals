"""把資料庫裡「已上架、還沒過期」的優惠匯出成 site/offers.json，網站的清單就讀這個檔。

GitHub Actions（deploy.yml）每小時跑一次：
    python build.py --site              # 先產生 site/
    python -m crawler.publish           # 寫 site/offers.json；印出 changed=true/false
    （changed 才部署到 Cloudflare）
    python -m crawler.publish --mark 雜湊   # 部署成功後記下這次部署的內容，下次沒變就不部署

為什麼匯出靜態檔、不讓網頁直接讀資料庫：靜態檔在 Cloudflare 流量不限、不會因為額度用完而看不到；
後端（Workers）一天 10 萬次的免費額度只留給登入、收藏、投稿、審核。
過期的順便改成 expired（取代 Supabase 時代的 pg_cron）。
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import d1
from .kinds import canon_brand
from .share_cards import home_meta, inject_meta, write_images

ROOT = Path(__file__).resolve().parent.parent
TW = timezone(timedelta(hours=8))
OUT = ROOT / "site" / "offers.json"
FIELDS = ("id", "brand_name", "category", "title", "detail", "deal_type", "payment_req", "membership", "starts_at",
          "ends_at", "regions", "venue_name", "lat", "lng", "source_url", "source_tier", "meal_slots", "time_from", "time_to",
          "reviewed_at")   # reviewed_at：上架時間，網頁拿來標「新」


def _arr(s) -> list:
    try:
        v = json.loads(s or "[]")
    except (TypeError, ValueError):
        return []
    return v if isinstance(v, list) else []


def west_year(s: str | None) -> str | None:
    """官方頁常寫民國年（115/12/31），跟其他優惠的寫法不一樣：換成西元（2026/12/31）。只認 114～119，後面要是合理的月/日。"""
    return s and re.sub(r"(?<![\d/.])(11[4-9])([/.])(0?[1-9]|1[0-2])\2(0?[1-9]|[12]\d|3[01])(?![\d/])",
                        lambda m: f"{int(m[1]) + 1911}/{int(m[3])}/{int(m[4])}", s)


def export(db, now: datetime | None = None) -> tuple[dict, str, int]:
    """回傳（offers.json 內容, 內容雜湊, 這次改成過期的筆數）。雜湊不含匯出時間，內容沒變就一樣。"""
    now = now or datetime.now(TW)
    today = now.date().isoformat()
    expired = db.changes("update offers set status = 'expired' where status = 'approved' and ends_at is not null and ends_at < ?", [today])
    rows = db.rows("select * from offers where status = 'approved' and (ends_at is null or ends_at >= ?) order by id", [today])
    offers = []
    for r in rows:
        o = {k: r.get(k) for k in FIELDS}
        o["brand_name"] = canon_brand(o["brand_name"])   # OKmart、OK超商 顯示成同一家
        o["regions"] = _arr(r.get("regions")) or ["全台"]
        o["meal_slots"] = _arr(r.get("meal_slots"))
        o["title"], o["detail"] = west_year(o["title"]), west_year(o["detail"])
        offers.append(o)
    digest = hashlib.sha256(json.dumps(offers, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()
    # since：這份清單是什麼時候從資料庫拿的（UTC，到毫秒，跟 reviewed_at 同格式）。網頁會拿它去問 /api/changes
    # 「這之後上架、改過、下架了哪些」，所以按了上架馬上看得到，不用等下一次匯出。取在查詢之前，寧可重複不要漏
    since = now.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{now.microsecond // 1000:03d}Z"
    return {"builtAt": now.strftime("%Y-%m-%dT%H:%M"), "since": since, "offers": offers}, digest, expired


KIND_LABEL = {"discount": "特價", "spend_gift": "滿額送", "bogo": "買一送一", "gift": "免費送", "card_cashback": "刷卡回饋", "points": "點數加倍"}


def prerender(offers: list[dict], limit: int = 120) -> str:
    """上架中的優惠先寫成 HTML，塞進 index.html 的清單位置：搜尋引擎不跑 JavaScript 也讀得到內容。
    網頁載入後 render() 會用完整的卡片換掉這裡，所以一般人看不到差別。快結束的排前面。"""
    e = lambda s: html.escape(str(s or ""))
    md = lambda d: f"{int(d[5:7])}/{int(d[8:10])}" if d else ""
    rows = sorted(offers, key=lambda o: (o.get("ends_at") or "9999", o["id"]))[:limit]
    out = []
    for o in rows:
        when = f"到 {md(o['ends_at'])}" if o.get("ends_at") else "沒寫結束日"
        out.append(f'<article class="card"><h3>{e(o["title"])}</h3><p class="meta">{e(o["brand_name"])}・{e(o["category"])}・'
                   f'{e(KIND_LABEL.get(o.get("deal_type"), "優惠"))}・{e(when)}・{e("、".join(o.get("regions") or ["全台"]))}</p>'
                   + (f'<p class="detail">{e(o["detail"])}</p>' if o.get("detail") else "") + "</article>")
    return "".join(out)


def inject(index_html: str, offers: list[dict]) -> str:
    return index_html.replace("<!--__PRERENDER__-->", prerender(offers), 1)


def load_canary_offers() -> list[dict]:
    """蜜罐浮水印（data/canary.json）：捏造的假優惠，混進公開 offers.json。真人看不到（前端濾掉 id >= 9000000），
    爬蟲整包抄走就留下記號。這裡只回假優惠清單，不碰資料庫。"""
    path = ROOT / "data" / "canary.json"
    if not path.exists():
        return []
    return json.loads(path.read_text("utf-8")).get("offers", [])


def last_published(db) -> str | None:
    rows = db.rows("select value from meta where key = 'published_hash'")
    return rows[0]["value"] if rows else None


def mark_published(db, digest: str) -> None:
    db.query("insert into meta(key, value) values ('published_hash', ?) on conflict(key) do update set value = excluded.value", [digest])


def seed_codes(db, path: Path | None = None, today: str | None = None) -> int:
    """data/seed_codes.json 裡的折扣碼範例：同一家同一個代碼已經有了（含被拿掉的）就略過，過期的不放。回傳放了幾個。"""
    path = path or (ROOT / "data" / "seed_codes.json")
    if not path.exists():
        return 0
    today = today or datetime.now(TW).date().isoformat()
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    n = 0
    for c in json.loads(path.read_text("utf-8")).get("codes", []):
        if c.get("ends_at") and c["ends_at"] < today:
            continue
        if db.rows("select 1 as x from codes where lower(brand) = lower(?) and lower(code) = lower(?)", [c["brand"], c["code"]]):
            continue
        n += db.changes("insert into codes(brand, code, what, channel, ends_at, source_url, status, reviewed_at, kind) "
                        "values (?, ?, ?, ?, ?, ?, 'approved', ?, 'public')",
                        [c["brand"], c["code"], c["what"], c.get("channel", ""), c.get("ends_at"), c.get("source_url", ""), now])
    return n


def seed_offers(db, path: Path | None = None, today: str | None = None) -> int:
    """data/seed_offers.json 裡管理員查證過的優惠（2026-11-19 起：TPASS、Taiwan PASS 這種爬蟲來源沒寫到的）：
    同一家同一個標題已經有了（含被拿掉的）就略過，過期的不放。直接上架，記上架時間。回傳放了幾個。"""
    path = path or (ROOT / "data" / "seed_offers.json")
    if not path.exists():
        return 0
    today = today or datetime.now(TW).date().isoformat()
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    n = 0
    for o in json.loads(path.read_text("utf-8")).get("offers", []):
        if o.get("ends_at") and o["ends_at"] < today:
            continue
        if db.rows("select 1 as x from offers where lower(brand_name) = lower(?) and title = ?", [o["brand_name"], o["title"]]):
            continue
        n += db.changes("insert into offers(brand_name, category, title, detail, deal_type, starts_at, ends_at, regions, meal_slots, "
                        "source_url, source_tier, status, reviewed_at) values (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, 'approved', ?)",
                        [o["brand_name"], o["category"], o["title"], o.get("detail", ""), o.get("deal_type", "discount"), o.get("starts_at"),
                         o.get("ends_at"), json.dumps(o.get("regions") or ["全台"], ensure_ascii=False), o.get("source_url"),
                         o.get("source_tier", 2), now])
    return n


def fix_offers(db, path: Path | None = None) -> int:
    """data/offer_fixes.json：對照原文後要改的優惠（標題補品牌、換分類、不要的）。編號跟原本的標題都對上才改，
    改過就對不上了，所以每次部署都跑也不會蓋掉後來在審核頁改的。不要的改成 rejected，審核頁按得回來。"""
    path = path or (ROOT / "data" / "offer_fixes.json")
    if not path.exists():
        return 0
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    n = 0
    for x in json.loads(path.read_text("utf-8")).get("fixes", []):
        for old, text in x.get("detail", {}).items():      # 說明裡的一段換掉；那段不在了就不動
            n += db.changes("update offers set detail = replace(detail, ?, ?), reviewed_at = ? "
                            "where id = ? and title = ? and status = 'approved' and instr(detail, ?) > 0",
                            [old, text, now, x["id"], x["title"], old])
        new = {k: v for k, v in x.get("set", {}).items() if k in ("title", "category", "status")}
        if not new:
            continue
        same = " and ".join(f"{k} = ?" for k in new)
        n += db.changes(f"update offers set {', '.join(f'{k} = ?' for k in new)}, reviewed_at = ? "
                        f"where id = ? and title = ? and status = 'approved' and not ({same})",
                        [*new.values(), now, x["id"], x["title"], *new.values()])
    return n


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="匯出已上架的優惠成 site/offers.json")
    p.add_argument("--mark", metavar="DIGEST", help="部署成功後執行：記下部署出去的那份內容（用匯出時印的 digest，"
                   "不重算：匯出到部署之間剛好有人上架的話，重算會記成沒部署到的版本）")
    args = p.parse_args(argv)
    db = d1.D1.from_env()
    d1.ensure_schema(db)
    seeded = seed_codes(db)
    if seeded:
        print(f"放上折扣碼範例 {seeded} 個（data/seed_codes.json）")
    from .kfc_codes import run as kfc_codes   # 肯德基官網的優惠代碼，每次部署同步一次（2026-12-11）
    print(kfc_codes(db))
    so = seed_offers(db)
    if so:
        print(f"放上管理員查證過的優惠 {so} 個（data/seed_offers.json）")
    fx = fix_offers(db)
    if fx:
        print(f"照原文修正了 {fx} 個優惠（data/offer_fixes.json）")
    if args.mark:
        mark_published(db, args.mark)
        print("記下了這次部署的內容")
        return 0
    from .geocode import geocode_venues
    try:
        geo = geocode_venues(db)
        if geo:
            print(f"查到 {geo} 個地點的經緯度（特賣會這種單一地點的，地圖上看得到）")
    except Exception as e:                     # 查地點失敗不要擋住匯出
        print(f"查地點經緯度沒成功，下次再查：{e}")
    from .dedupe import dedupe_db
    dup = dedupe_db(db)
    if dup:
        print(f"拿掉重複的優惠 {dup} 筆（同品牌、同檔期、標題幾乎一樣，見 crawler/dedupe.py）")
    from .stale import expire_stale
    old = expire_stale(db, datetime.now(TW).date())
    for o in old:
        print(f"  太久：#{o['id']} {o['brand_name']} {o['title']}（{o['starts_at'] or o['created_at'][:10]} 開始）")
    if old:
        print(f"下架沒寫結束日、太久沒有新報導的優惠 {len(old)} 筆（見 crawler/stale.py）")
    payload, digest, expired = export(db)
    OUT.parent.mkdir(exist_ok=True)
    # 蜜罐浮水印：寫進 offers.json 的那份才加假優惠；payload 本身（預渲染、meta、分享圖、/api/changes）都用真資料
    file_payload = {**payload, "offers": payload["offers"] + load_canary_offers()}
    OUT.write_text(json.dumps(file_payload, ensure_ascii=False, separators=(",", ":")), "utf-8")
    index = OUT.parent / "index.html"
    today = datetime.now(TW).date().isoformat()
    try:                                       # 分享預覽每天跟著今天的好康換（crawler/share_cards.py）；畫不出來不要擋住匯出
        drawn = write_images(payload["offers"], today, OUT.parent)
        print(f"分享預覽圖：畫了 {drawn} 張" if drawn else "分享預覽圖：沒有 Pillow 或中文字型，沿用原本的 og.png")
    except Exception as e:
        drawn = 0
        print(f"分享預覽圖沒畫成功：{e}")
    if index.exists():
        page = inject(index.read_text("utf-8"), payload["offers"])
        page = inject_meta(page, home_meta(payload["offers"], today), (today.replace("-", "") + digest[:6]) if drawn else "")
        index.write_text(page, "utf-8")
    try:                                       # 各店、各主題的優惠頁（crawler/landing.py）；做不出來不要擋住匯出
        from .landing import write as write_landing
        print(f"各店、各主題優惠頁：{write_landing(payload['offers'], today, OUT.parent)} 頁給搜尋引擎收")
    except Exception as e:
        print(f"::warning::各店、各主題優惠頁沒做成：{e}")
    changed = digest != last_published(db)
    print(f"offers.json：{len(payload['offers'])} 筆上架中；這次改成過期 {expired} 筆；{'有變動' if changed else '跟上次一樣'}")
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as f:
            f.write(f"changed={'true' if changed else 'false'}\ndigest={digest}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
