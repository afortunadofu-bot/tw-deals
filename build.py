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
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
TW = timezone(timedelta(hours=8))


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

    payload = {
        "meta": {**data["meta"], "builtOn": today.isoformat()},
        "offers": offers,
        # 分店：照品牌名稱對到優惠，地圖跟「離我最近」用
        "stores": [{"brand": s["brand"], "name": s["name"], "county": s.get("county"),
                    "lat": s["lat"], "lng": s["lng"]} for s in data.get("stores", [])],
    }
    html = (HERE / "template.html").read_text(encoding="utf-8")
    if "/*__OFFERS_DATA__*/" not in html:
        raise SystemExit("template.html 裡找不到 /*__OFFERS_DATA__*/，沒辦法注入資料")
    html = html.replace("/*__OFFERS_DATA__*/",
                        json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    (HERE / "index.html").write_text(html, encoding="utf-8")
    print(f"index.html 已產生，共 {len(offers)} 筆優惠（{today.isoformat()} 台灣時間）。")


if __name__ == "__main__":
    main()
