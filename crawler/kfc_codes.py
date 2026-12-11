"""肯德基官網的優惠代碼（2026-12-11 celine：「優惠代碼沒有爬蟲完全」）。

官網優惠券頁 https://www.kfcclub.com.tw/coupon 是網頁自己去問 olo-api.kfcclub.com.tw/menu/v1/QueryCoupons 拿清單
（代碼寫在圖片上，HTML 裡沒有字），這裡問同一支、一小時一次（跟著 deploy.yml 的 crawler.publish 跑），不登入、不帶個資。
官網 robots.txt 沒有擋（兩個網域都 404）。

規則：
  - 官網有、我們沒有的：直接上架（submitted_by = 'kfc-official'），來源寫官網優惠券頁
  - 官網拿掉的：我們也收起來（status = 'rejected'、submitted_by 改 'kfc-official-gone'）；之後官網又放回來就再上架
  - 管理員自己拿掉的（status rejected 但 submitted_by 還是 'kfc-official'）不會被放回去
  - 網友或範例先放的同一個代碼：不動；只有範例寫的到期日已經過了、官網還列著的，改成官網這份
  - 官網問不到、或一個都沒回：什麼都不改（不會因為官網掛了就把代碼全收掉）
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

API = "https://olo-api.kfcclub.com.tw/menu/v1/QueryCoupons"
PAGE = "https://www.kfcclub.com.tw/coupon"
BRAND = "肯德基"
MARK, GONE = "kfc-official", "kfc-official-gone"
TW = timezone(timedelta(hours=8))


def fetch(session=None, today: str | None = None) -> list[dict]:
    import requests
    s = session or requests
    day = (today or datetime.now(TW).date().isoformat()).replace("-", "/")
    r = s.post(API, json={"mealPeriod": "", "orderType": "0", "orderDate": day}, timeout=20,
               headers={"User-Agent": "Mozilla/5.0 (compatible; tw-deals)", "Origin": "https://www.kfcclub.com.tw", "Referer": PAGE})
    r.raise_for_status()
    d = r.json()
    if not d.get("Success"):
        raise RuntimeError(f"肯德基官網回傳失敗：{d.get('Message')}")
    return parse(d.get("Data") or [])


def parse(data: list[dict]) -> list[dict]:
    out, seen = [], set()
    for x in data:
        code = str(x.get("CouponCode") or "").strip()
        if not re.fullmatch(r"[0-9A-Za-z]{3,10}", code) or code in seen:
            continue
        seen.add(code)
        name = re.sub(rf"^{re.escape(code)}\s*[-－]\s*", "", str(x.get("NewName") or "")).strip()
        intro = re.sub(r"\s+", " ", str(x.get("Intro") or "")).strip()
        if name in ("優惠券", "優惠", "折價券"):        # App 專屬的名字都叫「優惠券」，沒意義
            name = ""
        what = f"{name}：{intro}" if name and intro and name not in intro else (intro or name or "肯德基優惠")
        price = str(x.get("Price") or "").strip()
        if "$" not in what and price.isdigit():
            what += f" ${price}"
        app = "APP" in str(x.get("Category") or "").upper()
        out.append({"brand": BRAND, "code": code, "what": what[:200], "channel": "App" if app else "網路訂餐", "source_url": PAGE})
    return out


def sync(db, items: list[dict]) -> dict:
    """把官網清單同步進 codes 表，回傳 {'added': n, 'back': n, 'updated': n, 'gone': n}。"""
    res = {"added": 0, "back": 0, "updated": 0, "gone": 0}
    if not items:
        return res
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    codes = {c["code"] for c in items}
    today = datetime.now(TW).date().isoformat()
    for c in items:
        rows = db.rows("select id, status, submitted_by, what, channel, ends_at from codes where brand in ('肯德基', 'KFC') and lower(code) = lower(?)", [c["code"]])
        if not rows:
            res["added"] += db.changes(
                "insert into codes(brand, code, what, channel, ends_at, source_url, status, submitted_by, reviewed_at, kind) "
                "values (?, ?, ?, ?, null, ?, 'approved', ?, ?, 'public')",
                [c["brand"], c["code"], c["what"], c["channel"], c["source_url"], MARK, now])
            continue
        for r in rows:
            if r["submitted_by"] not in (MARK, GONE) and r["status"] == "approved" and r["ends_at"] and r["ends_at"] < today:
                # 新聞懶人包寫的到期日過了，但官網還列著：改成官網這份（不寫到期日，官網拿掉就收）
                res["back"] += db.changes("update codes set submitted_by = ?, what = ?, channel = ?, ends_at = null, source_url = ?, reviewed_at = ? where id = ?",
                                          [MARK, c["what"], c["channel"], c["source_url"], now, r["id"]])
            elif r["submitted_by"] == GONE:
                res["back"] += db.changes("update codes set status = 'approved', submitted_by = ?, what = ?, channel = ?, reviewed_at = ? where id = ?",
                                          [MARK, c["what"], c["channel"], now, r["id"]])
            elif r["submitted_by"] == MARK and r["status"] == "approved" and (r["what"] != c["what"] or r["channel"] != c["channel"]):
                res["updated"] += db.changes("update codes set what = ?, channel = ? where id = ?", [c["what"], c["channel"], r["id"]])
    for r in db.rows("select id, code from codes where submitted_by = ? and status = 'approved'", [MARK]):
        if r["code"] not in codes:
            res["gone"] += db.changes("update codes set status = 'rejected', submitted_by = ? where id = ?", [GONE, r["id"]])
    return res


def run(db) -> str:
    """crawler.publish 叫這個；失敗只回訊息、不丟例外（不能擋住部署）。"""
    try:
        items = fetch()
    except Exception as e:
        return f"肯德基官網代碼這次沒抓到，下次再試：{e}"
    r = sync(db, items)
    return f"肯德基官網代碼 {len(items)} 個：新上架 {r['added']}、重新上架 {r['back']}、內容更新 {r['updated']}、官網拿掉所以收起來 {r['gone']}"
