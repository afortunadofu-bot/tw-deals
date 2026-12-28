"""每天跑一次的爬蟲入口。

    python -m crawler.crawl --dry-run          # 只列出會送去整理的文章，不呼叫 AI、不花錢
    python -m crawler.crawl --limit 5          # 最多整理 5 篇（先小量試）
    python -m crawler.crawl --source nownews   # 只跑一個來源

需要的環境變數：
  ANTHROPIC_API_KEY        沒有的話自動變成 --dry-run
  CLOUDFLARE_API_TOKEN     有這兩個（加上 wrangler.toml 的 database_id）就寫進 D1 資料庫，
  CLOUDFLARE_ACCOUNT_ID    沒有就只寫 crawl_out/日期.json。Token 只能放 GitHub Secrets 或本機環境變數
  TW_DEALS_MODEL           換模型用，預設 claude-opus-5-5

每次跑完都會寫 crawl_report.md：看了幾篇、整理出幾筆、哪幾筆被擋掉、為什麼、花了多少 token。
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .extract import extract, validate
from .prefilter import looks_like_deal
from urllib.parse import urlparse

from .official import OFFICIAL, today_tw
from .sources import SOURCES, Article, Fetcher, parse_iso
from . import d1
from .store import D1Store, LocalStore, ManualStore, content_hash

SOURCES.update({s.name: s for s in OFFICIAL})
ROOT = Path(__file__).resolve().parent.parent
TW = timezone(timedelta(hours=8))


def run(args, fetcher=None, client=None, store=None) -> dict:
    fetcher = fetcher or Fetcher()
    dry = args.dry_run or (client is None and not os.environ.get("ANTHROPIC_API_KEY"))
    if client is None and not dry:
        import anthropic
        client = anthropic.Anthropic()
    manual = bool(getattr(args, "url", None))
    if manual:
        # 指定文章模式（比較模型、重跑某一篇用）：不看也不記「整理過了沒」，結果只寫檔，
        # 不寫資料庫，免得同一篇用兩個模型各寫一份進去
        store = ManualStore(ROOT, f'{os.environ.get("TW_DEALS_MODEL") or "default"}-{os.environ.get("TW_DEALS_EFFORT") or "low"}')
    elif store is None:
        if d1.configured():
            db = d1.D1.from_env()
            d1.ensure_schema(db)
            store = D1Store(db, ROOT)
        else:
            store = LocalStore(ROOT)
    # SETUP.md 步驟 6-3 靠這行確認有沒有接上資料庫
    print("寫到：" + {"D1Store": "Cloudflare D1 資料庫", "LocalStore": "本機檔案（還沒接上 Cloudflare D1，見 SETUP.md）",
                    "ManualStore": "本機檔案（指定文章模式）"}.get(type(store).__name__, type(store).__name__))

    rep = {"dry": dry, "listed": 0, "candidates": [], "skipped_seen": 0, "offers": [], "rejected": [],
           "errors": [], "usage": [], "saved": 0, "source_ok": 0, "tried": 0, "failed": 0, "expired": 0}
    cutoff = datetime.now(timezone.utc) - timedelta(days=args.max_age_days)
    names = [args.source] if args.source else list(SOURCES)

    todo = []
    for url in getattr(args, "url", None) or []:
        src = next((x for x in SOURCES.values() if urlparse(x.list_url).netloc == urlparse(url).netloc), None)
        if src is None:
            rep["errors"].append(f"不認得這個網址的來源：{url}")
        else:
            todo.append((src, Article(src.name, url, "")))
    if manual:
        names = []
        rep["source_ok"] = 1
    for name in names:
        src = SOURCES[name]
        try:
            arts = src.list_articles(fetcher)
            rep["source_ok"] += 1
        except Exception as e:   # 一個來源掛掉不影響另一個
            rep["errors"].append(f"{name} 列文章失敗：{e}")
            continue
        rep["listed"] += len(arts)
        if src.official and arts and not dry:
            try:
                rep["expired"] += store.expire_missing(src, [a.url for a in arts])
            except Exception as e:
                rep["errors"].append(f"{name} 下架不見的活動失敗：{e}")
        for a in arts:
            pub = parse_iso(a.published)
            if pub and pub < cutoff:
                continue
            if src.wants(a.title):
                todo.append((src, a))

    seen = store.is_seen([a.url for _, a in todo]) if todo else set()
    rep["skipped_seen"] = sum(1 for _, a in todo if a.url in seen)
    todo = cap([(s, a) for s, a in todo if a.url not in seen], args.limit)
    rep["candidates"] = [(s.name, a.title or a.url, a.url) for s, a in todo]

    if not dry:
        for src, a in todo:
            rep["tried"] += 1
            try:
                src.fetch_body(fetcher, a)
                if not a.body:               # 來源自己判斷不用整理（例如活動已經結束）：記成看過，不花 AI 的錢
                    store.mark_seen(a.url, 0)
                    continue
                # 官方活動頁固定用便宜的模型；手動指定 --model 時照指定的
                raw, usage = extract(client, a.title, a.published, a.body, model=None if getattr(args, "model", None) else src.model)
                rep["usage"].append(usage)
                if usage["stop_reason"] in ("refusal", "max_tokens"):
                    rep["errors"].append(f"AI 沒有整理完（{usage['stop_reason']}）：{a.title}")
                    continue
                good = []
                for o in raw:
                    try:
                        v = validate(o)
                    except ValueError as e:
                        rep["rejected"].append((a.title, o.get("brand"), o.get("title"), str(e)))
                        continue
                    if src.official and v["ends_at"] and v["ends_at"] < today_tw().isoformat():
                        rep["rejected"].append((a.title, v["brand_name"], v["title"], f"已經在 {v['ends_at']} 結束"))
                        continue
                    if src.official:
                        v = src.tidy(v, a.title)
                    v.update(source_url=a.url, source_tier=src.tier)
                    v["content_hash"] = content_hash(v)
                    if src.official and not v["ends_at"]:      # 沒寫截止日的下架後，同一檔又出現（換一頁）要能再上架
                        v["content_hash"] = hashlib.sha1(f'{v["content_hash"]}|{a.url}'.encode()).hexdigest()
                    good.append(v)
                rep["offers"].extend(good)
                store.mark_seen(a.url, len(good))
            except Exception as e:
                rep["failed"] += 1
                rep["errors"].append(f"{a.title}：{type(e).__name__}: {e}")
                if args.verbose:
                    traceback.print_exc()
        # 同一次跑裡兩家媒體報同一檔活動：先在這裡去重，再交給資料庫的 unique 擋第二層
        # 留第一次看到的那筆（來源順序就是優先順序）
        uniq: dict[str, dict] = {}
        for o in rep["offers"]:
            uniq.setdefault(o["content_hash"], o)
        rep["offers"] = list(uniq.values())
        rep["maybe_dupes"] = maybe_dupes(rep["offers"])
        rep["saved"] = store.save_offers(rep["offers"])
    store.close()
    return rep


def cap(todo: list, limit: int) -> list:
    """新聞共用 limit；有自己上限的來源（官方活動頁）各算各的，不會把新聞擠掉。"""
    n, out = {}, []
    for s, a in todo:
        key, top = (s.name, s.max_per_run) if s.max_per_run else ("", limit)
        if n.get(key, 0) < min(top, limit):
            n[key] = n.get(key, 0) + 1
            out.append((s, a))
    return out


def maybe_dupes(offers: list[dict]) -> list[list[dict]]:
    """同品牌、同檔期、但來自不同文章的優惠，列出來給審核的人看是不是同一檔。

    為什麼不直接合併：2026-11-05 第一次真的跑，NOWnews 兩篇文章都寫了 7-11 門市咖啡
    買 2 送 2（11/4～11/9），AI 一篇取名「門市濃萃美式、精品咖啡買2送2」、另一篇
    「門市現煮咖啡飲品買2送2」，標題不同所以 content_hash 擋不掉。但同一天同品牌同檔期
    的也可能真的是不同活動（同一批還有雪淋霜、酷聖霜霜淇淋買一送一，也是 11/4～11/9），
    自動合併會誤刪，所以只標記、交給人判斷。
    """
    groups: dict[tuple, list[dict]] = {}
    for o in offers:
        if o.get("starts_at") or o.get("ends_at"):
            groups.setdefault((o["brand_name"], o.get("starts_at"), o.get("ends_at")), []).append(o)
    return [g for g in groups.values() if len({o["source_url"] for o in g}) > 1]


# 每百萬 token 美元（輸入, 輸出），報告裡估費用用；沒列到的模型就不估
PRICES = {"claude-opus-5-5": (4.0, 20.0), "claude-sonnet-5-5": (2.0, 10.0), "claude-haiku-5-5": (0.10, 0.50)}


def report_md(rep: dict) -> str:
    now = datetime.now(TW).strftime("%Y-%m-%d %H:%M")
    L = [f"# 爬蟲報告 {now}（台灣時間）", ""]
    if rep["dry"]:
        L += ["**試跑模式**：只列出會送去整理的文章，沒有呼叫 AI。", ""]
    L += [f"- 列出文章：{rep['listed']} 篇",
          f"- 標題像優惠、還沒整理過：{len(rep['candidates'])} 篇（已經整理過而略過 {rep['skipped_seen']} 篇）"]
    if not rep["dry"]:
        L += [f"- 整理出優惠：{len(rep['offers'])} 筆，新寫入 {rep['saved']} 筆（其他是重複的）",
              f"- 被擋掉：{len(rep['rejected'])} 筆；可能重複：{len(rep.get('maybe_dupes', []))} 組",
              f"- 官網已經拿掉、跟著下架：{rep.get('expired', 0)} 筆"]
        for model in dict.fromkeys(u["model"] for u in rep["usage"]):      # 新聞跟官方活動頁用的模型不同，分開算
            us = [u for u in rep["usage"] if u["model"] == model]
            tin, tout = sum(u["input_tokens"] for u in us), sum(u["output_tokens"] for u in us)
            price = PRICES.get(model)
            cost = f"，約 US${(tin * price[0] + tout * price[1]) / 1e6:.3f}" if price else ""
            L.append(f"- AI 用量：{model}（effort {us[0].get('effort', '')}）{len(us)} 篇，輸入 {tin:,} token、輸出 {tout:,} token{cost}")
    L += ["", "## 文章", ""] + [f"- [{s}] [{t}]({u})" for s, t, u in rep["candidates"]]
    if rep["offers"]:
        L += ["", "## 整理出的優惠（待審核）", "", "| 品牌 | 分類 | 優惠 | 檔期 | 地區 |", "|---|---|---|---|---|"]
        for o in rep["offers"]:
            when = f"{o['starts_at'] or '?'} ～ {o['ends_at'] or '未公布'}"
            L.append(f"| {o['brand_name']} | {o['category']} | {o['title']} | {when} | {'、'.join(o['regions'])} |")
    if rep.get("maybe_dupes"):
        L += ["", "## 可能重複（同品牌同檔期、來自不同文章，審核時看一下是不是同一檔）", ""]
        for g in rep["maybe_dupes"]:
            L.append(f"- {g[0]['brand_name']} {g[0]['starts_at'] or '?'}～{g[0]['ends_at'] or '未公布'}：" +
                     "／".join(f"「{o['title']}」" for o in g))
    if rep["rejected"]:
        L += ["", "## 被擋掉的", ""] + [f"- {b} {t}（{why}）← {art}" for art, b, t, why in rep["rejected"]]
    if rep["errors"]:
        L += ["", "## 錯誤", ""] + [f"- {e}" for e in rep["errors"]]
    return "\n".join(L) + "\n"


def all_failed(rep: dict) -> bool:
    """每一篇都整理失敗（至少 3 篇，免得剛好只有一篇連不上就誤報）：多半是 AI 金鑰失效或沒額度。
    2026-12-05 起金鑰失效 20 天，排程一直顯示成功，沒人發現，所以加這個。"""
    return rep.get("tried", 0) >= 3 and rep["failed"] == rep["tried"]


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description="tw-deals 新聞優惠爬蟲")
    p.add_argument("--dry-run", action="store_true", help="只列文章，不呼叫 AI")
    p.add_argument("--source", choices=sorted(SOURCES), help="只跑一個來源")
    p.add_argument("--limit", type=int, default=30, help="這次最多整理幾篇（控制費用），預設 30")
    p.add_argument("--max-age-days", type=int, default=3, help="只看幾天內發布的文章，預設 3")
    p.add_argument("--url", action="append", help="只整理指定的文章（可重複），不記錄、不寫資料庫；比較模型用")
    p.add_argument("--model", help="這次用的模型，蓋過 TW_DEALS_MODEL")
    p.add_argument("--effort", choices=["low", "medium", "high"], help="這次的 effort，蓋過 TW_DEALS_EFFORT")
    p.add_argument("--verbose", action="store_true")
    args = p.parse_args(argv)
    if args.model:
        os.environ["TW_DEALS_MODEL"] = args.model
    if args.effort:
        os.environ["TW_DEALS_EFFORT"] = args.effort

    rep = run(args)
    md = report_md(rep)
    (ROOT / "crawl_report.md").write_text(md, "utf-8")
    print(md)
    if all_failed(rep):
        print(f"::error::{rep['tried']} 篇全部整理失敗，今天沒有新優惠。先檢查 GitHub Secret 的 ANTHROPIC_API_KEY 是不是失效、帳號有沒有額度")
        return 1
    # 來源都列不出文章、或每一篇都整理失敗才算失敗（GitHub Actions 會亮紅燈寄信通知）；單篇失敗只記在報告裡
    return 0 if rep["source_ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
