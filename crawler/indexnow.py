"""部署完通知搜尋引擎「這些頁面更新了」（IndexNow：Bing 等，一次通知大家都收到；Google 不參加）。

2026-12-29：Search Console 讀不到 sitemap（狀態「無法擷取」），檔案沒問題，是 pages.dev 這種免費共用網址常見的狀況，重送也沒用。
所以改走兩條：Google 靠首頁的文字連結找到 /deals/ 各頁，Bing 直接通知。
KEY 不是祕密：規定要公開放在 /<KEY>.txt，證明網站是我們的。只送公開頁面的網址，一天一次。
用法：python -m crawler.indexnow（deploy.yml 部署成功後跑）
"""

from __future__ import annotations

import json
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

KEY = "c3f1a86e5b7d4920a1e8d6f7b2094c5e"
ENDPOINT = "https://api.indexnow.org/indexnow"
SITEMAP = Path(__file__).resolve().parent.parent / "site" / "sitemap.xml"


def payload(sitemap: str) -> dict:
    urls = re.findall(r"<loc>([^<]+)</loc>", sitemap)
    host = urls[0].split("/")[2]
    return {"host": host, "key": KEY, "keyLocation": f"https://{host}/{KEY}.txt",
            "urlList": [u for u in urls if not re.search(r"/(privacy|terms|about|updates)$", u)]}


def post(data: dict) -> int:
    req = urllib.request.Request(ENDPOINT, json.dumps(data).encode("utf-8"), {"Content-Type": "application/json; charset=utf-8"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as err:
        return err.code


def run(db, sitemap: str, today: str, send=post) -> str:
    if db.rows("select 1 as x from meta where key = 'indexnow_day' and value = ?", [today]):
        return "今天通知過 Bing 了"
    data = payload(sitemap)
    code = send(data)
    if code not in (200, 202):                 # 200 收到、202 收到但還在驗證 KEY
        return f"通知 Bing 沒成功（{code}），下次部署再試"
    db.query("insert into meta(key, value) values ('indexnow_day', ?) on conflict(key) do update set value = excluded.value", [today])
    return f"通知 Bing 更新了 {len(data['urlList'])} 頁（{code}）"


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    from . import d1
    print(run(d1.D1.from_env(), SITEMAP.read_text("utf-8"), datetime.now(timezone(timedelta(hours=8))).date().isoformat()))
