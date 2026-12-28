"""每天一則好康通知（Web Push，護城河 B3，2026-12-24）。用法：python -m crawler.push [--dry-run]

deploy.yml 每次部署完跑一次，中午前後那次（爬蟲剛跑完）會發，之後的看到「今天發過了」就跳過。
GitHub 的定時排程會晚 6 小時（2026-12-25～27 都是 17 點多），所以不另外排；push.yml 留著手動補發。訂閱名單在 D1 的 push_subs（網頁「我的 → 好康通知」打開的人）。
挑法：最近 24 小時新上架的 → 沒有的話挑今天最後一天的 → 都沒有就不發，不硬推。
一天最多一則：先記下「今天發過了」再發，中途斷掉寧可少發，也不要同一個人收到兩次。
私鑰只從環境變數 VAPID_PRIVATE_KEY 讀（GitHub Secret，tools/setup_push.py 產生），不寫進任何檔案、不印出來。
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from . import d1

TW = timezone(timedelta(hours=8))
CONTACT = "mailto:dayscount.tw@gmail.com"      # Web Push 規定要附聯絡方式，網站上本來就公開的信箱
# 只發給瀏覽器廠商的推播伺服器（跟 worker/api.mjs 的 PUSH_HOSTS 同一份）：網址是使用者送來的，不能讓人拿來亂打別的網站
PUSH_HOSTS = ("fcm.googleapis.com", "jmt17.google.com", ".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com")


def allowed_endpoint(url: str) -> bool:
    try:
        u = urlsplit(url)
        host, port = u.hostname or "", u.port
    except ValueError:
        return False
    return u.scheme == "https" and port in (None, 443) and not u.username and any(
        host.endswith(h) if h.startswith(".") else host == h for h in PUSH_HOSTS)


def pick(db, now: datetime) -> dict | None:
    """今天要推什麼：{title, body, url}；沒有值得推的回 None。"""
    today = now.astimezone(TW).date().isoformat()
    since = (now.astimezone(timezone.utc) - timedelta(hours=24)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    base = """select o.id, o.brand_name, o.title from offers o left join votes v on v.offer_id = o.id
        where o.status = 'approved' and (o.starts_at is null or o.starts_at <= ?) and (o.ends_at is null or o.ends_at >= ?)
        and not (coalesce(v.down, 0) >= 3 and coalesce(v.down, 0) > coalesce(v.up, 0)) and {cond}
        order by o.deal_type = 'bogo' desc, (select count(*) from favorites f where f.offer_id = o.id) desc, o.id desc"""
    rows, head = db.rows(base.format(cond="o.reviewed_at >= ?"), [today, today, since]), "今天新增 {n} 個好康"
    if not rows:
        rows, head = db.rows(base.format(cond="o.ends_at = ?"), [today, today, today]), "{n} 個好康今天最後一天"
    if not rows:
        return None
    top = rows[0]
    more = f"，還有 {len(rows) - 1} 個" if len(rows) > 1 else ""
    return {"title": head.format(n=len(rows)), "body": f"{top['brand_name']}：{top['title'][:60]}{more}", "url": f"/?o={top['id']}"}


def send_one(sub: dict, data: str, key: str) -> int:
    """發給一個人，回 HTTP 狀態碼。"""
    from pywebpush import WebPushException, webpush
    try:
        r = webpush({"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}}, data=data,
                    vapid_private_key=key, vapid_claims={"sub": CONTACT}, ttl=8 * 3600, timeout=10)
        return r.status_code
    except WebPushException as e:
        return e.response.status_code if e.response is not None else 0


FUNNEL = {"push_tap": "按開", "push_ok": "成功", "push_denied": "不允許通知", "push_unsup": "瀏覽器不支援", "push_inapp": "在 App 裡面開",
          "push_slow": "連推播伺服器超過 20 秒", "push_err_abort": "推播服務沒回應", "push_err_perm": "手機擋通知",
          "push_err_state": "金鑰對不上", "push_err_api": "網站沒登記到", "push_err_other": "其他錯誤"}


def funnel(db, today: str) -> str:
    """今天有人按「開」的話，卡在哪一步（只有次數）。"""
    got = {r["key"][4:]: r["n"] for r in db.rows("select key, n from stats where day = ? and key like 'btn:push%'", [today])}
    return "；今天：" + "、".join(f"{zh} {got[k]} 次" for k, zh in FUNNEL.items() if got.get(k)) if got else ""


def run(db, key: str, now: datetime | None = None, send=send_one) -> str:
    now = now or datetime.now(TW)
    local = now.astimezone(TW)
    if not 10 <= local.hour < 21:              # GitHub 排程偶爾會晚好幾個小時，太晚就不吵人
        return "現在不是發通知的時間（10～21 點），今天不發"
    today = local.date().isoformat()
    msg = pick(db, now)
    if not msg:
        return "今天沒有值得推的，不發"
    subs = db.rows("select endpoint, p256dh, auth from push_subs")
    if not subs:
        # 有登記過卻沒有名單，就是登記後又關掉（或被刪掉）；0 次是手機根本沒送到。查問題用，只有次數
        n = db.rows("select count(distinct target) as n from vote_log where day = ? and target like 'p:%'", [today])[0]["n"]
        return f"還沒有人打開通知（今天有 {n} 個瀏覽器登記過）{funnel(db, today)}"
    if not db.changes("insert into meta(key, value) values ('push_day', ?) on conflict(key) do update set value = excluded.value "
                      "where meta.value <> excluded.value", [today]):
        return "今天發過了"
    data, ok, gone, bad = json.dumps(msg, ensure_ascii=False), 0, 0, 0
    for s in subs:
        try:
            code = send(s, data, key) if allowed_endpoint(s["endpoint"]) else 410
        except Exception:                      # 一個人的資料壞掉或連不上，不要擋住其他人
            code = 0
        if code in (404, 410):                 # 對方關掉通知或移除瀏覽器了：從名單拿掉
            db.query("delete from push_subs where endpoint = ?", [s["endpoint"]])
            gone += 1
        elif 200 <= code < 300:
            ok += 1
        else:
            bad += 1
    return f"「{msg['title']}」發給 {ok} 人；拿掉失效的 {gone} 個；沒送到 {bad} 個"


def run_test(db, key: str, send=send_one, only: str = "") -> str:
    """only：只發給這個推播位址（push_e2e.mjs 用，不吵到別人）。沒給就發給全部。
    測試用：發一則「測試通知」，不算今天那一則。名單超過 5 個就不發，免得吵到真的使用者。"""
    subs = db.rows("select endpoint, p256dh, auth from push_subs")
    if only:
        subs = [s for s in subs if s["endpoint"] == only]
    if not subs or len(subs) > 5:
        return f"名單有 {len(subs)} 個，不發測試（要 1～5 個才發）"
    data = json.dumps({"title": "好康地圖測試通知", "body": "看得到這則，之後每天的好康就收得到", "url": "/"}, ensure_ascii=False)
    return "測試通知，推播伺服器回：" + "、".join(str(send(s, data, key)) if allowed_endpoint(s["endpoint"]) else "位址不對" for s in subs)


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="每天一則好康通知")
    p.add_argument("--dry-run", action="store_true", help="只看今天會推什麼，不真的發")
    p.add_argument("--test", action="store_true", help="發一則測試通知，不算今天那一則（名單 5 個以內才發）")
    args = p.parse_args(argv)
    key = os.environ.get("VAPID_PRIVATE_KEY", "")
    if not args.dry_run and not key:
        print("還沒設定推播金鑰（tools/setup_push.py），這次跳過")
        return 0
    db = d1.D1.from_env()
    d1.ensure_schema(db)
    print(pick(db, datetime.now(TW)) if args.dry_run else run_test(db, key, only=os.environ.get("PUSH_ONLY", "")) if args.test else run(db, key))
    return 0


if __name__ == "__main__":
    sys.exit(main())
