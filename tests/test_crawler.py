"""爬蟲測試：不連網、不呼叫 AI。用法：python -m unittest discover tests

網頁用自己寫的迷你 HTML 模擬兩家來源的版型（不把真的新聞內文存進 repo），
AI 用假的 client 回固定 JSON；資料庫用 LocalStore 寫暫存資料夾，或用 sqlite3 跑真的 schema.sql 模擬 D1。
"""

import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from crawler import crawl as crawl_mod  # noqa: E402
from crawler.extract import validate  # noqa: E402
from crawler.prefilter import looks_like_deal  # noqa: E402
from crawler.sources import Fetcher  # noqa: E402
from crawler.store import LocalStore, content_hash  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent

NOW = datetime.now(timezone(timedelta(hours=8)))
RECENT = NOW.isoformat(timespec="seconds")
OLD = (NOW - timedelta(days=10)).isoformat(timespec="seconds")

PAGES = {
    "https://www.nownews.com/robots.txt": "User-agent: *\nDisallow: /post/\n",
    "https://www.setn.com/robots.txt": "User-agent: *\nDisallow: /search/\n",
    "https://www.nownews.com/cat/life/smart-life/": """<html><body>
      <a href="https://www.nownews.com/news/1001"><h3>全家拿鐵25元只有5天！寄杯咖啡10元多一杯</h3><p>摘要</p></a>
      <a href="https://www.nownews.com/news/1001">重複的連結</a>
      <a href="https://www.nownews.com/news/1002"><h3>大樂透頭獎飆1.6億！最新獎號一次看</h3></a>
      <a href="https://www.nownews.com/news/1003"><h3>停水公告：新北10區</h3></a>
      <a href="https://www.nownews.com/post/9"><h3>不是新聞的連結</h3></a>
    </body></html>""",
    "https://www.nownews.com/news/1001": f"""<html><head>
      <meta property="article:published_time" content="{RECENT}"></head><body>
      <div id="articleContent"><p>全家本週拿鐵第二杯 25 元。</p><script>ads()</script>
      <p>我是廣告 請繼續往下閱讀</p><p>7-11 美式買 2 送 2。</p></div></body></html>""",
    "https://www.setn.com/sitemapGoogleNews.xml": f"""<?xml version="1.0" encoding="utf-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
        <url><loc>https://www.setn.com/news/2001</loc><news:news>
          <news:publication_date>{RECENT}</news:publication_date>
          <news:title>5大手搖飲「買1送1、現折10元」！</news:title>
          <news:keywords><![CDATA[CoCo都可,茉香凍奶綠]]></news:keywords></news:news></url>
        <url><loc>https://www.setn.com/news/2002</loc><news:news>
          <news:publication_date>{OLD}</news:publication_date>
          <news:title>麥當勞大薯買一送一</news:title></news:news></url>
        <url><loc>https://www.setn.com/news/2003</loc><news:news>
          <news:publication_date>{RECENT}</news:publication_date>
          <news:title>立法院今天三讀通過預算</news:title></news:news></url>
      </urlset>""",
    "https://www.setn.com/news/2001": '<html><body><div id="newsContent"><p>CoCo 茉香凍奶綠買1送1，限今天。</p></div></body></html>',
}


class FakeResp:
    def __init__(self, url):
        self.url = url
        # 特賣會來源（台北世貿、Accupass）：測試裡當作今天沒有新東西，回空頁，不算來源壞掉
        empty = any(h in url for h in ("www.twtc.com.tw/exhibition?", "www.accupass.com/search")) or (
            not url.endswith("/robots.txt") and any(url.startswith(s.list_url) for s in crawl_mod.OFFICIAL))
        self.ok = url in PAGES or empty
        self.status_code = 200 if self.ok else 404
        self.text = PAGES.get(url, "")
        self.encoding = "utf-8"

    def raise_for_status(self):
        if not self.ok:
            raise RuntimeError(f"404 {self.url}")


class FakeSession:
    def __init__(self):
        self.headers = {}
        self.calls = []

    def get(self, url, timeout=None, **kw):
        self.calls.append(url)
        return FakeResp(url)


def fake_fetcher():
    return Fetcher(session=FakeSession(), delay=0)


class FakeClient:
    """假的 anthropic client。回傳依文章標題決定，記下每次呼叫的參數。"""

    def __init__(self, by_title):
        self.by_title = by_title
        self.calls = []
        self.messages = SimpleNamespace(create=self._create)
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        prompt = kw["messages"][0]["content"]
        offers = next((v for k, v in self.by_title.items() if k in prompt), [])
        return SimpleNamespace(
            stop_reason="end_turn",
            usage=SimpleNamespace(input_tokens=1000, output_tokens=200),
            content=[SimpleNamespace(type="text", text=json.dumps({"offers": offers}, ensure_ascii=False))],
        )


def offer(**kw):
    base = dict(brand="全家", category="超商", title="拿鐵第二杯25元", detail="", deal_type="discount",
                payment_req="", membership="", starts_at="2026-11-06", ends_at="2026-11-10", regions=["全台"])
    base.update(kw)
    return base


def args(**kw):
    base = dict(dry_run=False, source=None, limit=30, max_age_days=3, verbose=False)
    base.update(kw)
    return SimpleNamespace(**base)


class PrefilterTest(unittest.TestCase):
    def test_deal_titles(self):
        for t in ["全家拿鐵25元「只有5天」！寄杯咖啡10元多一杯", "5大手搖飲「買1送1、現折10元」",
                  "超商雙11出手了！萊爾富咖啡+茶葉蛋免30元", "星巴克那堤半價多1杯",
                  # 2026-11-10 之前漏掉的
                  "貴族世家個人燒肉即將開幕 最低199元就能吃到飽（貴族世家個人燒肉,萬家福）",
                  "生日這樣過！老井麻神推「擲筊挑戰」拚優惠 最高可享整桌5折大放送（老井麻神,壽星優惠,餐飲集團）"]:
            self.assertTrue(looks_like_deal(t), t)

    def test_consumer_category_needs_only_deal_word(self):
        t = "老井麻神開幕慶 全品項買一送一"           # 只有店名，沒有「餐廳」這種字
        self.assertFalse(looks_like_deal(t))                         # 一般來源（三立全站）還是要有店家字眼
        self.assertTrue(looks_like_deal(t, need_store_word=False))
        self.assertFalse(looks_like_deal("台股大漲 ETF買一送一", need_store_word=False))   # 排除字眼照樣擋
        self.assertFalse(looks_like_deal("黃仁勳新聞", need_store_word=False))             # 沒有優惠字眼不收

    def test_counter_and_drugstore_deals(self):
        # 2026-11-13：專櫃滿額禮、買多少打折也要收
        for t in ["SOGO週年慶開跑 滿3000送300", "屈臣氏指定商品任選2件75折", "蘭蔻專櫃滿額禮送7件組", "康是美保養品第二件5折"]:
            self.assertTrue(looks_like_deal(t), t)

    def test_not_deal_titles(self):
        for t in ["0050跌破百元！郭哲榮賭年底沒5萬點發萬份雞排", "大樂透頭獎飆1.6億",
                  "麥當勞奶昔大哥雲朵包11/4開賣", "白蘿蔔、香菜農藥超標！北市抽驗蔬果不合格"]:
            self.assertFalse(looks_like_deal(t), t)


class ValidateTest(unittest.TestCase):
    def test_ok_and_cleanup(self):
        v = validate(offer(regions=["臺中市"], starts_at="", ends_at=""))
        self.assertEqual(v["regions"], ["台中市"])            # 臺 → 台
        self.assertIsNone(v["starts_at"])                    # 空字串 → None
        self.assertEqual(v["brand_name"], "全家")

    def test_rejects(self):
        bad = [offer(category="百貨"), offer(deal_type="lottery"), offer(starts_at="11/6"),
               offer(starts_at="2026-02-30"), offer(starts_at="2026-11-10", ends_at="2026-11-01"),
               offer(brand=""), offer(regions=["火星"])]
        for o in bad:
            with self.assertRaises(ValueError, msg=o):
                validate(o)

    def test_regions_default_all(self):
        self.assertEqual(validate(offer(regions=[]))["regions"], ["全台"])
        self.assertEqual(validate(offer(regions=["台北市", "全台"]))["regions"], ["全台"])


class MealSlotTest(unittest.TestCase):
    def test_window_decides_slots(self):
        v = validate(offer(time_from="17:00", time_to="20:59", meal_slots=["breakfast"]))
        self.assertEqual((v["meal_slots"], v["time_from"], v["time_to"]), (["dinner"], "17:00", "20:59"))

    def test_window_across_midnight(self):
        self.assertEqual(validate(offer(time_from="22:00", time_to="02:00"))["meal_slots"], ["late"])
        self.assertEqual(validate(offer(time_from="10:00", time_to="15:00"))["meal_slots"],
                         ["breakfast", "lunch", "afternoon"])

    def test_no_window_uses_ai_slots(self):
        v = validate(offer(time_from="", time_to="", meal_slots=["dinner", "lunch", "bogus"]))
        self.assertEqual(v["meal_slots"], ["lunch", "dinner"])     # 照固定順序、丟掉不認得的
        self.assertIsNone(v["time_from"])

    def test_all_slots_means_unrestricted(self):
        self.assertEqual(validate(offer(meal_slots=["breakfast", "lunch", "afternoon", "dinner", "late"]))["meal_slots"], [])
        self.assertEqual(validate(offer(time_from="00:00", time_to="24:00"))["meal_slots"], [])

    def test_half_window_ignored_and_bad_time_rejected(self):
        v = validate(offer(time_from="17:00", time_to="", meal_slots=["lunch"]))
        self.assertEqual((v["time_from"], v["meal_slots"]), (None, ["lunch"]))
        with self.assertRaises(ValueError):
            validate(offer(time_from="5pm", time_to="9pm"))


class KindPayTest(unittest.TestCase):
    def test_guess_kind_counter_and_drugstore(self):
        from crawler.kinds import guess_kind
        self.assertEqual(guess_kind("屈臣氏", "指定商品任選2件75折"), "美妝藥妝")
        self.assertEqual(guess_kind("SOGO", "週年慶滿3000送300"), "百貨專櫃")
        self.assertEqual(guess_kind("蘭蔻", "專櫃滿額禮送7件組"), "百貨專櫃")

    def test_guess_kind_by_brand_first(self):
        from crawler.kinds import guess_kind
        self.assertEqual(guess_kind("全家", "拿鐵第二杯半價"), "超商")            # 超商的咖啡算超商
        self.assertEqual(guess_kind("全聯", "美式14杯369元"), "量販超市")
        self.assertEqual(guess_kind("德克士", "黑金紅茶買一送一"), "速食")        # 品牌先比，不被「紅茶」拉去手搖
        self.assertEqual(guess_kind("吉豚屋", "雙11套餐611元"), "日式")
        self.assertEqual(guess_kind("不知名小店", "珍奶買一送一"), "手搖飲")
        self.assertEqual(guess_kind("不知名小店", "主餐加購"), "其他餐廳")

    def test_validate_kinds(self):
        self.assertEqual(validate(offer(category="手搖飲"))["category"], "手搖飲")
        self.assertEqual(validate(offer(brand="CoCo都可", category="餐飲"))["category"], "手搖飲")   # 舊分類：用猜的
        self.assertNotIn("pay_methods", validate(offer()))
        with self.assertRaises(ValueError):
            validate(offer(category="百貨"))


class HashTest(unittest.TestCase):
    def test_same_deal_same_hash(self):
        a = validate(offer(title="拿鐵第二杯25元！"))
        b = validate(offer(title="拿鐵第二杯２５元"))   # 全形數字、少了驚嘆號
        self.assertEqual(content_hash(a), content_hash(b))

    def test_different_dates_different_hash(self):
        a = validate(offer())
        b = validate(offer(ends_at="2026-11-30"))
        self.assertNotEqual(content_hash(a), content_hash(b))


class FetcherTest(unittest.TestCase):
    def test_canary_offers_registry(self):
        from crawler.publish import load_canary_offers, prerender
        cs = load_canary_offers()
        self.assertTrue(cs and all(c["id"] >= 9000000 for c in cs))              # 蜜罐假優惠，id 都在 9000000 以上
        self.assertIn("沐野山丘咖啡", {c["brand_name"] for c in cs})            # 生造的假店名＝浮水印
        self.assertTrue(all("沐野" not in h for h in [prerender([{"id": 1, "brand_name": "星巴克", "category": "咖啡",
            "title": "拿鐵第二杯半價", "ends_at": None}])]))                     # 真資料的預渲染裡不會有蜜罐（蜜罐不進 payload）

    def test_robots_blocks(self):
        f = fake_fetcher()
        with self.assertRaises(PermissionError):
            f.get("https://www.nownews.com/post/9")

    def test_robots_404_means_allowed(self):
        f = fake_fetcher()
        self.assertTrue(f.allowed("https://unknown.example.com/x"))    # 網站沒放 robots.txt（404）＝沒有限制，這是慣例

    def test_robots_unreachable_means_no(self):
        import requests

        class Down(FakeSession):
            def get(self, url, timeout=None, **kw):
                raise requests.ConnectionError("down")
        f = Fetcher(session=Down(), delay=0)
        self.assertFalse(f.allowed("https://down.example.com/x"))      # 連 robots.txt 都讀不到 → 保守不抓


class CrawlRunTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_dry_run_lists_only_recent_deal_titles(self):
        client = FakeClient({})
        rep = crawl_mod.run(args(dry_run=True), fetcher=fake_fetcher(), client=client, store=LocalStore(self.root))
        urls = [u for _, _, u in rep["candidates"]]
        self.assertEqual(urls, ["https://www.nownews.com/news/1001", "https://www.setn.com/news/2001"])
        self.assertEqual(client.calls, [])                    # 試跑不呼叫 AI
        self.assertFalse((self.root / "crawl_out").exists())

    def test_all_articles_failing_is_reported(self):
        class BadKey(FakeClient):
            def _create(self, **kw):
                raise RuntimeError("401 invalid x-api-key")
        rep = crawl_mod.run(args(), fetcher=fake_fetcher(), client=BadKey({}), store=LocalStore(self.root))
        self.assertEqual((rep["tried"], rep["failed"]), (2, 2))
        self.assertFalse(crawl_mod.all_failed(rep))                               # 才 2 篇，不算
        self.assertTrue(crawl_mod.all_failed({"tried": 25, "failed": 25}))        # 金鑰失效那 20 天的樣子
        self.assertFalse(crawl_mod.all_failed({"tried": 25, "failed": 24}))
        self.assertEqual(LocalStore(self.root).is_seen(["https://www.nownews.com/news/1001"]), set())   # 失敗的不記成看過，下次會重試

    def test_full_run_saves_dedupes_and_remembers(self):
        client = FakeClient({
            "全家拿鐵25元": [offer(), offer(brand="7-11", title="美式買2送2", deal_type="bogo"),
                         offer(brand="全家", category="百貨")],   # 最後一筆分類不對，要被擋
            "5大手搖飲": [offer(brand="CoCo都可", category="餐飲", title="茉香凍奶綠買1送1", deal_type="bogo"),
                       offer(title="拿鐵第二杯25元！")],   # 跟 nownews 那篇同一檔，要去重
        })
        rep = crawl_mod.run(args(), fetcher=fake_fetcher(), client=client, store=LocalStore(self.root))
        self.assertEqual(len(client.calls), 2)
        self.assertEqual(sorted(o["title"] for o in rep["offers"]), ["拿鐵第二杯25元", "美式買2送2", "茉香凍奶綠買1送1"])
        self.assertEqual(len(rep["rejected"]), 1)
        self.assertEqual([e for e in rep["errors"] if "找不到活動清單" not in e], [])      # 假網站沒有這幾家的首頁
        saved = json.loads(next((self.root / "crawl_out").glob("*.json")).read_text("utf-8"))
        self.assertEqual(len(saved), 3)
        cocoa = next(o for o in saved if o["brand_name"] == "CoCo都可")
        self.assertEqual((cocoa["source_url"], cocoa["source_tier"]), ("https://www.setn.com/news/2001", 2))
        # 送給 AI 的內文已經清掉廣告字樣跟 script
        sent = client.calls[0]["messages"][0]["content"]
        self.assertIn("7-11 美式買 2 送 2", sent)
        self.assertNotIn("我是廣告", sent)
        self.assertNotIn("ads()", sent)

        # 第二天再跑：同樣的文章不會再送 AI
        client2 = FakeClient({})
        rep2 = crawl_mod.run(args(), fetcher=fake_fetcher(), client=client2, store=LocalStore(self.root))
        self.assertEqual(client2.calls, [])
        self.assertEqual(rep2["skipped_seen"], 2)

    def test_limit_caps_ai_calls(self):
        client = FakeClient({})
        crawl_mod.run(args(limit=1), fetcher=fake_fetcher(), client=client, store=LocalStore(self.root))
        self.assertEqual(len(client.calls), 1)

    def test_opus_uses_fallbacks_and_structured_output(self):
        client = FakeClient({})
        crawl_mod.run(args(limit=1), fetcher=fake_fetcher(), client=client, store=LocalStore(self.root))
        kw = client.calls[0]
        self.assertEqual(kw["model"], "claude-opus-5-5")
        self.assertEqual(kw["fallbacks"], "default")
        self.assertEqual(kw["output_config"]["format"]["type"], "json_schema")

    def test_report_is_chinese_markdown(self):
        client = FakeClient({"全家拿鐵25元": [offer()]})
        rep = crawl_mod.run(args(), fetcher=fake_fetcher(), client=client, store=LocalStore(self.root))
        md = crawl_mod.report_md(rep)
        self.assertIn("整理出優惠：1 筆", md)
        self.assertIn("| 全家 | 超商 | 拿鐵第二杯25元 | 2026-11-06 ～ 2026-11-10 | 全台 |", md)


class ManualModeTest(unittest.TestCase):
    def test_url_mode_ignores_seen_and_writes_separate_file(self):
        import os
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            old_root, crawl_mod.ROOT = crawl_mod.ROOT, root
            os.environ["TW_DEALS_MODEL"] = "claude-haiku-5-5"
            try:
                LocalStore(root).mark_seen("https://www.nownews.com/news/1001", 1)   # 就算記過也要重跑
                client = FakeClient({"全家": [offer()]})
                rep = crawl_mod.run(args(url=["https://www.nownews.com/news/1001", "https://nope.example.com/1"]),
                                    fetcher=fake_fetcher(), client=client)
                self.assertEqual(len(client.calls), 1)
                self.assertEqual(client.calls[0]["model"], "claude-haiku-5-5")
                self.assertNotIn("fallbacks", client.calls[0])                     # Haiku 不帶 fallbacks
                self.assertEqual(rep["listed"], 0)                                 # 沒去列分類頁
                self.assertTrue(any("不認得" in e for e in rep["errors"]))
                self.assertTrue((root / "crawl_out" / "manual-claude-haiku-5-5-low.json").exists())
                self.assertEqual(client.calls[0]["output_config"]["effort"], "low")
                self.assertFalse((root / "crawl_state").exists())                  # 沒記錄看過
            finally:
                crawl_mod.ROOT = old_root
                del os.environ["TW_DEALS_MODEL"]


class MaybeDupesTest(unittest.TestCase):
    def test_same_brand_dates_different_articles(self):
        def o(title, url, **kw):
            kw = {"starts_at": "2026-11-04", "ends_at": "2026-11-09", **kw}
            v = validate(offer(brand="7-11", title=title, **kw))
            v["source_url"] = url
            return v
        offers = [o("門市濃萃美式買2送2", "a"), o("門市現煮咖啡買2送2", "b"),
                  o("雪淋霜買一送一", "a"), o("酷聖霜買一送一", "a"),          # 同一篇的不算
                  o("沒檔期", "c", starts_at="", ends_at="")]                   # 沒日期的不比
        groups = crawl_mod.maybe_dupes(offers)
        self.assertEqual(len(groups), 1)
        self.assertEqual(len(groups[0]), 4)                                    # 整組列出，含同篇的
        md = crawl_mod.report_md({"dry": False, "listed": 0, "candidates": [], "skipped_seen": 0,
                                  "offers": offers, "rejected": [], "errors": [], "saved": 0,
                                  "usage": [{"model": "claude-haiku-5-5", "input_tokens": 1_000_000,
                                             "output_tokens": 1_000_000}],
                                  "maybe_dupes": groups})
        self.assertIn("可能重複：1 組", md)
        self.assertIn("約 US$0.600", md)


class SqliteD1:
    """假的 D1：跟 crawler/d1.py 的 D1 一樣有 query/rows/changes，底下用 sqlite3 跑真的 schema.sql。"""

    def __init__(self):
        import sqlite3
        self.con = sqlite3.connect(":memory:")
        self.con.row_factory = sqlite3.Row
        self.con.executescript((ROOT / "schema.sql").read_text("utf-8"))

    def query(self, sql, params=()):
        cur = self.con.execute(sql, list(params))
        rows = [dict(r) for r in cur.fetchall()] if cur.description else []
        self.con.commit()
        return {"results": rows, "meta": {"changes": cur.rowcount if cur.rowcount > 0 else 0}}

    def rows(self, sql, params=()):
        return self.query(sql, params)["results"]

    def changes(self, sql, params=()):
        return self.query(sql, params)["meta"]["changes"]


def saved_offer(**kw):
    o = validate(offer(**kw))
    o.update(source_url="https://www.nownews.com/news/1", source_tier=2)
    o["content_hash"] = content_hash(o)
    return o


class D1StoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.db = SqliteD1()

    def tearDown(self):
        self.tmp.cleanup()

    def test_ensure_columns_adds_new_code_fields_to_old_table(self):
        from crawler.d1 import ensure_columns
        db = SqliteD1()
        db.con.executescript("drop table codes; create table codes (id integer primary key, brand text, code text, up integer default 0, down integer default 0);"
                             "insert into codes(id, brand, code) values (1, '肯德基', '26851');")
        self.assertEqual(sorted(ensure_columns(db)), ["codes.kind", "codes.last_down", "codes.last_up", "codes.owner"])
        self.assertEqual(db.rows("select kind, last_up from codes")[0], {"kind": "public", "last_up": None})   # 舊資料都算大家能用的
        self.assertEqual(ensure_columns(db), [])                                                            # 第二次不再補

    def test_seed_codes_once_and_skip_expired(self):
        import tempfile
        from crawler.publish import seed_codes
        f = Path(tempfile.mkdtemp()) / "seed.json"
        f.write_text(json.dumps({"codes": [{"brand": "肯德基", "code": "16411", "what": "QQ 球", "ends_at": "2099-01-31"},
                                           {"brand": "肯德基", "code": "OLD", "what": "過期", "ends_at": "2000-01-01"}]}, ensure_ascii=False), "utf-8")
        self.assertEqual(seed_codes(self.db, f, "2026-11-12"), 1)
        self.assertEqual(seed_codes(self.db, f, "2026-11-12"), 0)                                   # 第二次不重複
        row = self.db.rows("select status, kind, submitted_by from codes")[0]
        self.assertEqual((row["status"], row["kind"], row["submitted_by"]), ("approved", "public", None))
        self.db.query("update codes set status = 'rejected'")
        self.assertEqual(seed_codes(self.db, f, "2026-11-12"), 0)                                   # 管理員拿掉的不會又放回去

    def test_kfc_official_codes_sync(self):
        from crawler.kfc_codes import parse, sync
        data = [{"CouponCode": "50541", "NewName": "50541-原味蛋撻買6顆送6顆", "Intro": "原味蛋撻x12 $294(原價$588)", "Category": "嗑翻雙12"},
                {"CouponCode": "50446", "NewName": "50446-APP限定", "Intro": "雞塊x8 $99", "Category": "APP專屬優惠"},
                {"CouponCode": "50541", "NewName": "重複", "Intro": "", "Category": ""}, {"CouponCode": "", "NewName": "沒代碼"}]
        items = parse(data)
        self.assertEqual([c["code"] for c in items], ["50541", "50446"])
        self.assertEqual(items[0]["what"], "原味蛋撻買6顆送6顆：原味蛋撻x12 $294(原價$588)")
        self.assertEqual((items[0]["channel"], items[1]["channel"]), ("網路訂餐", "App"))
        self.db.query("insert into codes(brand, code, what, status) values ('肯德基', '50446', '網友寫的', 'approved')")
        self.assertEqual(sync(self.db, items)["added"], 1)                                            # 網友先放的不重複、不改
        self.assertEqual(self.db.rows("select what from codes where code = '50446'")[0]["what"], "網友寫的")
        self.assertEqual(sync(self.db, items)["added"], 0)
        self.assertEqual(sync(self.db, items[1:])["gone"], 1)                                         # 官網拿掉：收起來
        self.assertEqual(self.db.rows("select status from codes where code = '50541'")[0]["status"], "rejected")
        self.assertEqual(sync(self.db, items)["back"], 1)                                             # 官網放回來：再上架
        self.db.query("update codes set status = 'rejected' where code = '50541'")                    # 管理員拿掉的
        self.assertEqual(sync(self.db, items), {"added": 0, "back": 0, "updated": 0, "gone": 0})
        self.assertEqual(sync(self.db, [])["gone"], 0)                                                # 官網沒回東西：不動
        self.db.query("insert into codes(brand, code, what, status, ends_at) values ('肯德基', '50521', '舊的', 'approved', '2000-01-01')")
        self.assertEqual(sync(self.db, parse([{"CouponCode": "50521", "NewName": "50521-中可買一送一", "Intro": "百事可樂(中)x2 $38"}]))["back"], 1)
        r = self.db.rows("select ends_at, submitted_by from codes where code = '50521'")[0]
        self.assertEqual((r["ends_at"], r["submitted_by"]), (None, "kfc-official"))                   # 範例過期了但官網還有：改成官網的

    def test_seed_offers_travel(self):
        import tempfile
        from crawler.publish import seed_offers
        f = Path(tempfile.mkdtemp()) / "seed.json"
        f.write_text(json.dumps({"offers": [
            {"brand_name": "Taiwan PASS", "category": "交通旅遊", "title": "台鐵版周遊券五折 1250 元", "ends_at": "2099-12-31", "source_tier": 2},
            {"brand_name": "舊的", "category": "外送", "title": "過期", "ends_at": "2000-01-01"}]}, ensure_ascii=False), "utf-8")
        self.assertEqual(seed_offers(self.db, f, "2026-11-19"), 1)                                  # 新分類「交通旅遊」資料庫收得下
        self.assertEqual(seed_offers(self.db, f, "2026-11-19"), 0)                                  # 第二次不重複
        row = self.db.rows("select status, category, regions, reviewed_at from offers where brand_name = 'Taiwan PASS'")[0]
        self.assertEqual((row["status"], row["category"], row["regions"]), ("approved", "交通旅遊", '["全台"]'))
        self.assertTrue(row["reviewed_at"])
        self.db.query("update offers set status = 'rejected' where brand_name = 'Taiwan PASS'")
        self.assertEqual(seed_offers(self.db, f, "2026-11-19"), 0)                                  # 管理員拿掉的不會又放回去

    def test_travel_and_delivery_kinds(self):
        from crawler.kinds import guess_kind, KINDS
        from crawler.prefilter import looks_like_deal
        self.assertIn("交通旅遊", KINDS)
        self.assertEqual(guess_kind("Taiwan PASS", "台鐵版五折"), "交通旅遊")
        self.assertEqual(guess_kind("Uber", "新用戶首趟折200"), "交通旅遊")
        self.assertEqual(guess_kind("foodpanda", "滿 299 折 100"), "外送")
        self.assertTrue(looks_like_deal("TPASS常客優惠加碼3%回饋 年底前註冊"))
        self.assertTrue(looks_like_deal("Taiwan PASS台鐵版5折再加碼"))

    def test_twtc_and_accupass_sources(self):
        from crawler.sources import Twtc, Accupass, Article
        from datetime import datetime
        y = datetime.now().year
        from datetime import timedelta
        nxt = datetime.now().date() + timedelta(days=3)      # 不要寫死 28 日：每月 29 日之後就壞
        old = datetime.now().date() - timedelta(days=20)
        when = f"{nxt.month:02d}/{nxt.day:02d}"
        twtc_list = f"""<table><tr><td>{when} ~ {when}</td><td><a href="http://x">第十七屆台北國際冬季旅展</a><br><a href="exhibition_more.aspx?p=home&id=1">more</a></td><td>觀光協會</td><td>02</td><td>世貿一館</td></tr>
          <tr><td>{when} ~ {when}</td><td><a href="http://x">台灣電路板產業國際展覽會</a><br><a href="exhibition_more.aspx?p=home&id=2">more</a></td><td>協會</td><td>02</td><td>南港展覽館1館</td></tr>
          <tr><td>{old.month:02d}/{old.day:02d} ~ {old.month:02d}/{old.day:02d}</td><td><a href="http://x">早就結束的家具展</a><br><a href="exhibition_more.aspx?p=home&id=3">more</a></td><td>某</td><td>02</td><td>世貿一館</td></tr></table>"""
        detail = "<div>展覽館別：</div><div>世貿一館</div><div>主辦單位：</div><div>台灣觀光協會</div><div>展出日期：</div><div>2026/12/25 ~ 2026/12/28</div><div>展出時間：</div><div>10:00 ~ 18:00</div>"
        search = '<a href="/event/111?utm=x"><img alt="event-banner-AJ2 限時開倉特賣會"></a><a href="/event/222"><img alt="event-banner-銷售溝通講座"></a>'
        ev = lambda end: ('<script type="application/ld+json">{"@type":"Event","name":"AJ2 限時開倉特賣會","startDate":"2099-01-01T10:00:00+08:00",'
                          f'"endDate":"{end}","description":"服飾\n全面1折起","location":{{"@type":"Place","name":"AJ2 倉庫","address":"新北市五股區"}},"organizer":{{"name":"AJ2"}}}}</script>')

        class F:
            def __init__(self, pages): self.pages = pages
            def get(self, url): return next(v for k, v in self.pages.items() if k in url)

        tw = Twtc()
        arts = tw.list_articles(F({"exhibition?p=home": twtc_list}))
        self.assertEqual([a.url.endswith(("id=1", "id=2")) for a in arts], [True, True])          # 結束的不列
        self.assertEqual([tw.wants(a.title) for a in arts], [True, False])                          # 只收消費展
        body = tw.fetch_body(F({"exhibition_more": detail}), arts[0]).body
        self.assertIn("消費展", body); self.assertIn("台北市信義路五段 5 號", body); self.assertIn("10:00 ~ 18:00", body)

        ac = Accupass()
        arts = ac.list_articles(F({"search": search}))
        self.assertEqual([(a.url, a.title) for a in arts][:2], [("https://www.accupass.com/event/111", "AJ2 限時開倉特賣會"), ("https://www.accupass.com/event/222", "銷售溝通講座")])
        self.assertEqual([ac.wants(a.title) for a in arts[:2]], [True, False])                      # 講座不收
        a = ac.fetch_body(F({"event/111": ev("2099-01-05T20:00:00+08:00")}), Article("accupass", "https://www.accupass.com/event/111", "AJ2"))
        self.assertIn("地點：AJ2 倉庫 新北市五股區", a.body); self.assertIn("全面1折起", a.body)
        old = ac.fetch_body(F({"event/111": ev("2000-01-05T20:00:00+08:00")}), Article("accupass", "https://www.accupass.com/event/111", "AJ2"))
        self.assertEqual(old.body, "")                                                              # 結束的不送 AI

    def test_sale_and_freebie_prefilter_and_validate(self):
        for t in ["Nike倉庫特賣會下殺3折 世貿登場", "保養品小樣免費領！門市限量 3000 份", "知名美妝清倉特賣 全面1折起"]:
            self.assertTrue(looks_like_deal(t), t)                      # 不是吃的也收
        self.assertFalse(looks_like_deal("樂透頭獎特賣"))                  # 排除字眼照舊
        sale = validate(offer(brand="Nike", category="特賣會", title="倉庫特賣會 3 折起", venue="台北世貿一館", regions=["台北市"],
                              meal_slots=["lunch"]))
        self.assertEqual((sale["venue_name"], sale["meal_slots"]), ("台北世貿一館", []))   # 不分用餐時段
        with self.assertRaisesRegex(ValueError, "沒寫地點"):
            validate(offer(brand="Nike", category="特賣會", title="特賣會", venue=""))
        gift = validate(offer(brand="康是美", category="贈品小樣", title="免費領保養小樣", deal_type="gift"))
        self.assertEqual((gift["category"], gift["venue_name"]), ("贈品小樣", None))
        from crawler.kinds import guess_kind
        self.assertEqual(guess_kind("全家", "全家倉庫特賣會"), "特賣會")
        self.assertEqual(guess_kind("康是美", "免費領小樣"), "贈品小樣")
        self.assertEqual(guess_kind("全家", "買咖啡送贈品"), "超商")           # 要消費才送的不算贈品小樣

    def test_sale_and_freebie_saved_with_venue(self):
        from crawler.store import D1Store
        st = D1Store(self.db, self.root)
        sale = saved_offer(brand="Nike", category="特賣會", title="Nike 倉庫特賣會 全面 3 折起", venue="台北世貿一館（台北市信義路五段 5 號）",
                           regions=["台北市"], starts_at="2099-01-01", ends_at="2099-01-05")
        self.assertEqual(st.save_offers([sale]), 1)
        row = self.db.rows("select category, venue_name, meal_slots from offers")[0]
        self.assertEqual((row["category"], row["venue_name"], row["meal_slots"]), ("特賣會", "台北世貿一館（台北市信義路五段 5 號）", "[]"))

    def test_migrate_old_offers_table_keeps_data(self):
        import sqlite3
        from crawler.d1 import ensure_schema, migrate_offers_categories
        db = SqliteD1()
        # 弄成舊的表：分類只收餐飲
        from crawler.d1 import schema_statements
        create = next(x for x in schema_statements() if x.lower().startswith("create table if not exists offers ("))
        db.con.executescript("drop table offers;" + create.replace(",'特賣會','贈品小樣'", "") + ";")
        db.query("insert into offers(id, brand_name, category, title, status) values (42, '全家', '超商', '拿鐵', 'approved')")
        with self.assertRaises(sqlite3.IntegrityError):
            db.query("insert into offers(brand_name, category, title) values ('Nike', '特賣會', '特賣')")
        ensure_schema(db)
        self.assertEqual(db.rows("select id, title from offers"), [{"id": 42, "title": "拿鐵"}])          # 資料、編號都在
        db.query("insert into offers(brand_name, category, title) values ('Nike', '特賣會', '特賣')")      # 新分類可以存了
        self.assertGreater(db.rows("select id from offers where category = '特賣會'")[0]["id"], 42)      # 編號接著往下
        self.assertTrue(db.rows("select 1 as x from sqlite_master where name = 'offers_status_end'"))     # 索引也在
        self.assertFalse(migrate_offers_categories(db))                                                     # 第二次不會再搬
        # 上次刪了舊表、還沒改名就斷了：下次接著做完
        db.con.executescript("alter table offers rename to offers_v2;")
        ensure_schema(db)
        self.assertEqual(len(db.rows("select * from offers")), 2)
        self.assertFalse(db.rows("select 1 as x from sqlite_master where name = 'offers_v2'"))

    def test_save_dedupe_seen_and_backup(self):
        from crawler.store import D1Store
        st = D1Store(self.db, self.root)
        a, b = saved_offer(ends_at="2099-01-01"), saved_offer(title="美式買2送2", ends_at="2099-01-01")
        self.assertEqual(st.save_offers([a, b]), 2)
        self.assertEqual(st.save_offers([a]), 0)                         # 同一筆不重複寫
        row = self.db.rows("select * from offers where title = '拿鐵第二杯25元'")[0]
        self.assertEqual(row["status"], "pending")
        self.assertEqual(json.loads(row["regions"]), ["全台"])
        self.assertEqual(row["submitted_by"], None)
        self.assertEqual(len(json.loads(next((self.root / "crawl_out").glob("*.json")).read_text("utf-8"))), 2)   # git 備份
        st.mark_seen("https://a", 2)
        st.mark_seen("https://a", 3)
        self.assertEqual(st.is_seen(["https://a", "https://b"]), {"https://a"})
        self.assertEqual(self.db.rows("select offers_found from crawl_articles")[0]["offers_found"], 3)

    def test_crawl_auto_publish_when_admin_turns_it_on(self):
        from crawler.store import D1Store
        st = D1Store(self.db, self.root)
        self.db.query("insert into meta(key, value) values ('crawl_auto', '1')")
        self.assertEqual(st.save_offers([saved_offer(ends_at="2099-01-01")]), 1)
        row = self.db.rows("select id, status, reviewed_at from offers")[0]
        self.assertEqual(row["status"], "approved")                      # 打開了：直接上架
        self.assertRegex(row["reviewed_at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")   # 網頁拿來標「新」、/api/changes 馬上看得到
        self.assertEqual([r["offer_id"] for r in self.db.rows("select offer_id from auto_published")], [row["id"]])
        self.db.query("update meta set value = '0' where key = 'crawl_auto'")
        st.save_offers([saved_offer(title="美式買2送2", ends_at="2099-01-01")])
        self.assertEqual(self.db.rows("select status from offers where title = '美式買2送2'")[0]["status"], "pending")   # 關掉：照舊待審
        self.assertEqual(len(self.db.rows("select * from auto_published")), 1)

    def test_crawl_run_writes_to_d1(self):
        from crawler.store import D1Store
        client = FakeClient({"全家拿鐵25元": [offer(ends_at="2099-01-01")]})
        rep = crawl_mod.run(args(), fetcher=fake_fetcher(), client=client, store=D1Store(self.db, self.root))
        self.assertEqual(rep["saved"], 1)
        self.assertEqual(len(self.db.rows("select * from crawl_articles")), 2)
        rep2 = crawl_mod.run(args(), fetcher=fake_fetcher(), client=FakeClient({}), store=D1Store(self.db, self.root))
        self.assertEqual(rep2["skipped_seen"], 2)                          # 看過的不再送 AI

    def test_import_backlog_twice(self):
        from crawler.import_backlog import run
        (self.root / "data" / "crawled").mkdir(parents=True)
        rows = [saved_offer(ends_at="2099-01-01"), saved_offer(title="美式買2送2", ends_at="2099-01-01")]
        (self.root / "data" / "crawled" / "2026-11-05.json").write_text(json.dumps(rows, ensure_ascii=False), "utf-8")
        self.assertEqual(run(self.db, self.root), 2)
        self.assertEqual(run(self.db, self.root), 0)
        self.assertEqual(self.db.rows("select offers_found from crawl_articles")[0]["offers_found"], 2)
        self.assertFalse((self.root / "crawl_out").exists())                # 匯入不再多寫一份備份

    def test_publish_exports_only_live_and_expires(self):
        from crawler.publish import export, last_published, mark_published
        st_rows = [("上架中", "approved", "2026-11-20"), ("昨天結束", "approved", "2026-11-09"), ("今天最後一天", "approved", "2026-11-10"),
                   ("待審", "pending", "2026-11-20"), ("沒寫結束", "approved", None), ("不要的", "rejected", None)]
        for t, status, end in st_rows:
            self.db.query("insert into offers(brand_name, category, title, status, ends_at, regions, meal_slots) "
                          "values ('全家', '超商', ?, ?, ?, '[]', ?)", [t, status, end, '["dinner"]'])
        now = datetime(2026, 11, 10, 9, 0, tzinfo=timezone(timedelta(hours=8)))
        payload, digest, expired = export(self.db, now)
        self.assertEqual([o["title"] for o in payload["offers"]], ["上架中", "今天最後一天", "沒寫結束"])
        self.assertEqual(expired, 1)
        self.assertEqual(self.db.rows("select status from offers where title = '昨天結束'")[0]["status"], "expired")
        o = payload["offers"][0]
        self.assertEqual((o["regions"], o["meal_slots"]), (["全台"], ["dinner"]))    # JSON 字串轉回陣列，空的當全台
        self.assertNotIn("submitted_by", o)                                         # 不露出投稿人
        self.assertEqual(payload["builtAt"], "2026-11-10T09:00")
        self.assertEqual(payload["since"], "2026-11-10T01:00:00.000Z")                 # UTC、到毫秒，跟 reviewed_at 同格式
        _, digest2, _ = export(self.db, now + timedelta(minutes=30))
        self.assertEqual(digest, digest2)                                           # 只差匯出時間：當成沒變，不重新部署
        self.assertIsNone(last_published(self.db))
        mark_published(self.db, digest)
        self.assertEqual(last_published(self.db), digest)
        self.db.query("update offers set status = 'approved' where title = '待審'")
        _, digest3, _ = export(self.db, now)
        self.assertNotEqual(digest, digest3)                                        # 有新上架：要重新部署

    def test_publish_unifies_brand_names(self):
        from crawler.publish import export
        for b in ("OKmart", "OK超商", "統一超商", "沒在別名表的店"):
            self.db.query("insert into offers(brand_name, category, title, status, regions, meal_slots) "
                          "values (?, '超商', ?, 'approved', '[]', '[]')", [b, b + "的優惠"])
        payload, _, _ = export(self.db, datetime(2026, 11, 10, 9, 0, tzinfo=timezone(timedelta(hours=8))))
        self.assertEqual([o["brand_name"] for o in payload["offers"]], ["OK超商", "OK超商", "7-11", "沒在別名表的店"])

    def test_prerender_for_search_engines(self):
        from crawler.publish import inject
        offers = [{"id": 2, "title": "<script>x</script>買一送一", "brand_name": "全家", "category": "超商", "deal_type": "bogo",
                   "ends_at": "2026-11-20", "regions": ["台北市"], "detail": ""},
                  {"id": 1, "title": "拿鐵半價", "brand_name": "7-11", "category": "超商", "deal_type": "discount",
                   "ends_at": "2026-11-12", "regions": [], "detail": "限 App"}]
        page = inject('<main id="list"><!--__PRERENDER__--></main>', offers)
        self.assertNotIn("<script>x", page)                                         # 標題裡的 HTML 要轉義
        self.assertIn("&lt;script&gt;x&lt;/script&gt;買一送一", page)
        self.assertLess(page.index("拿鐵半價"), page.index("買一送一"))               # 快結束的排前面
        self.assertIn("到 11/12", page)
        self.assertIn("全台", page)                                                  # 沒寫地區當全台
        self.assertNotIn("__PRERENDER__", page)


class DedupeTest(unittest.TestCase):
    def o(self, title, brand="OK超商", s="2026-11-05", e="2026-11-11", **kw):
        return {"brand_name": brand, "title": title, "starts_at": s, "ends_at": e, **kw}

    def test_same_offer(self):
        from crawler.dedupe import same_offer
        base = self.o("指定飲品39元、2杯69元")
        self.assertTrue(same_offer(base, self.o("指定飲品單杯39元、2杯69元")))      # 2026-11-10 截圖的情況
        self.assertTrue(same_offer(base, self.o("指定飲品39元，2杯69元", brand="OKmart")))   # 品牌別名
        self.assertFalse(same_offer(base, self.o("指定飲品39元、2杯59元")))          # 價錢不同
        self.assertFalse(same_offer(base, self.o("指定飲品39元、2杯69元", e="2026-11-18")))   # 檔期不同
        self.assertTrue(same_offer(base, self.o("指定飲品39元、2杯69元", s="2026-11-07")))     # 別篇新聞開始日寫晚兩天
        self.assertTrue(same_offer(base, self.o("指定飲品39元、2杯69元", s=None)))             # 別篇沒寫開始日
        self.assertFalse(same_offer(base, self.o("指定飲品39元、2杯69元", s="2026-10-01")))    # 開始日差太多：可能是上一檔
        self.assertTrue(same_offer(self.o("門市指定咖啡買1送1"), self.o("門市指定咖啡買一送一")))   # 中文數字
        self.assertTrue(same_offer(self.o("湖池屋指定洋芋片加11元多1件"), self.o("湖池屋指定洋芋片加價11元多1件")))
        self.assertFalse(same_offer(self.o("雪淋霜霜淇淋買一送一", brand="7-11"),
                                    self.o("酷聖霜霜淇淋買一送一", brand="7-11")))   # 同天同品牌但不同活動
        self.assertFalse(same_offer(self.o("門市濃萃美式、精品咖啡買2送2", brand="7-11"),
                                    self.o("門市現煮咖啡飲品買2送2", brand="7-11")))  # 不確定的留給人判斷

    def test_same_story_different_wording(self):
        from crawler.dedupe import groups, same_offer
        tea = "門市；周五熱白烏龍茶／熱鮮露紅茶、周六熱五窨茉莉綠茶、周日熱金焙蕎麥茶29元"
        a = self.o("熱茶飲單杯29元", brand="全家", detail=tea, source_url="https://a/1")
        b = self.o("熱白烏龍茶等熱茶29元", brand="全家", detail=tea, source_url="https://b/2")
        self.assertTrue(same_offer(a, b))
        self.assertFalse(same_offer(a, {**b, "source_url": "https://a/1"}))          # 同一頁列的是不同商品
        self.assertFalse(same_offer(a, {**b, "title": "熱白烏龍茶等熱茶25元"}))        # 價錢不同
        self.assertFalse(same_offer(a, {**b, "ends_at": "2026-11-18"}))              # 檔期不同
        self.assertFalse(same_offer(a, {**b, "detail": "指定麵包、三明治、飯糰與熱狗任選一件"}))   # 講的不是同一件事
        free = "1/1 凌晨 0 時至 6 時，從南京三民站、台北小巨蛋站進站，當趟車資免費"
        self.assertTrue(same_offer(self.o("跨年夜南京三民、小巨蛋站進站免費", brand="台北捷運", detail=free, source_url="https://a/3"),
                                   self.o("跨年南京三民、小巨蛋站進站免費搭", brand="台北捷運", detail=free, source_url="https://b/4")))
        # LINE禮物每週一篇、沒寫結束日：同一檔，留最新的
        cups = "7-11電子票券：特大杯熱厚乳拿鐵、大杯熱琥珀小葉奶茶、大杯熱精品美式買1送1"
        old = self.o("LINE禮物咖啡茶飲買一送一", brand="7-11", s="2026-11-11", e=None, detail=cups + "，注意兌換期限", source_url="https://a/5", id=1)
        new = self.o("LINE禮物大杯熱咖啡買1送1", brand="7-11", s="2026-12-26", e=None, detail=cups, source_url="https://b/6", id=2)
        self.assertEqual([[o["id"] for o in g] for g in groups([old, new])], [[2, 1]])

    def test_same_story_end_dates(self):
        from crawler.dedupe import groups, same_offer
        d = "門市出示會員頁面；中杯美式第2杯28元、中杯拿鐵第2杯38元，咖啡飲品適用"
        a = self.o("上午11點前咖啡第2杯5折", brand="路易莎", s="2026-11-29", e=None, detail=d, source_url="https://a/1", id=1)
        b = self.o("早上11點前咖啡第2杯5折", brand="路易莎", s="2026-12-01", e="2026-12-31", detail=d, source_url="https://b/2", id=2)
        self.assertEqual([[o["id"] for o in g] for g in groups([a, b])], [[2, 1]])             # 留有寫結束日的
        self.assertFalse(same_offer(a, {**b, "starts_at": "2026-12-01", "ends_at": "2026-12-01"}))   # 只有一天的加碼不算
        self.assertFalse(same_offer(a, {**b, "starts_at": "2026-12-20"}))                      # 沒寫結束日的，開始日差太多不算
        c = {**b, "id": 3, "starts_at": "2026-12-20", "source_url": "https://c/3"}
        self.assertEqual([[o["id"] for o in g] for g in groups([c, b])], [[2, 3]])             # 結束日一樣、中途才報的：留早的
        lst = "白蝦30/40每公斤399元、冷藏豬梅花火鍋片、台灣桂丁土雞切塊、美國洋蔥39元、柳丁1.2公斤65元、台灣木耳、蘿美心、韓國麝香葡萄"
        x = self.o("美國洋蔥39元", brand="大全聯", detail=lst, source_url="https://a/4")
        y = self.o("台灣柳丁特價65元", brand="大全聯", detail=lst, source_url="https://b/5")
        self.assertTrue(same_offer(x, y))
        self.assertFalse(same_offer(x, {**y, "source_url": "https://a/4"}))                    # 同一頁列的是不同商品

    def test_store_fills_end_date(self):
        from crawler.store import D1Store
        db = SqliteD1()
        d = "門市出示會員頁面；中杯美式第2杯28元、中杯拿鐵第2杯38元，咖啡飲品適用"
        with tempfile.TemporaryDirectory() as tmp:
            st = D1Store(db, Path(tmp))
            a = saved_offer(brand="路易莎", title="上午11點前咖啡第2杯5折", detail=d, starts_at="2026-11-29", ends_at=None)
            b = saved_offer(brand="路易莎", title="早上11點前咖啡第2杯5折", detail=d, starts_at="2026-12-01", ends_at="2099-12-31")
            b["source_url"] = "https://b/6"
            self.assertEqual([st.save_offers([a]), st.save_offers([b])], [1, 0])
        self.assertEqual(db.rows("select ends_at from offers"), [{"ends_at": "2099-12-31"}])

    def test_west_year(self):
        from crawler.publish import west_year
        self.assertEqual(west_year("116/1/1 至 116.01.03 全民699元"), "2027/1/1 至 2027/1/3 全民699元")
        for same in ("2026/12/31", "電話 115/12", "115元", "1115/12/31", None, ""):
            self.assertEqual(west_year(same), same)

    def test_expire_stale(self):
        from datetime import date
        from crawler.stale import expire_stale
        db = SqliteD1()
        def add(i, title, start, detail="", end=None, by=None, tier=2):
            db.query("insert into offers(id, brand_name, category, title, detail, status, source_tier, starts_at, ends_at, submitted_by, created_at) "
                     "values (?, '美廉社', '量販超市', ?, ?, 'approved', ?, ?, ?, ?, '2026-11-01T00:00:00Z')", [i, title, detail, tier, start, end, by])
        add(1, "布丁第2件15元", "2026-11-27"); add(2, "布丁第2件10元", "2026-11-28")           # 31 天、30 天
        add(3, "週週超瘋價 炊粉19元", "2026-12-20"); add(4, "週週超瘋價 蘋果汁15元", "2026-12-21")   # 8 天、7 天
        add(5, "每週三會員日咖啡買1送1", "2026-11-01"); add(6, "平日午餐9折", "2026-11-01", "開幕優惠")  # 固定日子留；開幕是短期
        add(7, "老優惠", "2026-11-01", end="2099-01-01"); add(8, "投稿的", "2026-11-01", by="u"); add(9, "官方的", "2026-11-01", tier=1)
        add(10, "剛有人說還能用", "2026-11-01"); add(11, "很久以前說能用", "2026-11-01"); add(12, "沒寫開始日", None)
        db.query("insert into votes(offer_id, up, down, last_up) values (10, 2, 0, '2026-12-20T00:00:00Z'), (11, 2, 0, '2026-11-20T00:00:00Z')", [])
        self.assertEqual([o["id"] for o in expire_stale(db, date(2026, 12, 28))], [1, 3, 6, 11, 12])
        self.assertEqual(expire_stale(db, date(2026, 12, 28)), [])
        self.assertTrue(all(r["reviewed_at"] for r in db.rows("select reviewed_at from offers where status = 'expired'")))

    def test_store_refreshes_undated_offer(self):
        from crawler.store import D1Store
        db = SqliteD1()
        cups = "電子票券：特大杯熱厚乳拿鐵、大杯熱琥珀小葉奶茶、大杯熱精品美式買1送1"
        with tempfile.TemporaryDirectory() as tmp:
            st = D1Store(db, Path(tmp))
            a = saved_offer(brand="7-11", title="LINE禮物咖啡茶飲買一送一", detail=cups, starts_at="2026-11-11", ends_at=None)
            b = saved_offer(brand="7-11", title="LINE禮物大杯熱咖啡買1送1", detail=cups, starts_at="2026-12-26", ends_at=None)
            b["source_url"] = "https://b/6"
            self.assertEqual([st.save_offers([a]), st.save_offers([b])], [1, 0])         # 不算新增
        self.assertEqual(db.rows("select starts_at, source_url from offers"), [{"starts_at": "2026-12-26", "source_url": "https://b/6"}])

    def test_dedupe_db_keeps_approved_and_longest(self):
        from crawler.dedupe import dedupe_db
        db = SqliteD1()
        for t, st, d in [("指定飲品39元、2杯69元", "pending", "很長的說明很長的說明"), ("指定飲品單杯39元、2杯69元", "approved", ""),
                         ("指定飲品39元，2杯69元", "pending", "短"), ("霜淇淋買一送一", "approved", "")]:
            db.query("insert into offers(brand_name, category, title, detail, status, starts_at, ends_at) "
                     "values ('OK超商', '超商', ?, ?, ?, '2026-11-05', '2026-11-11')", [t, d, st])
        self.assertEqual(dedupe_db(db), 2)
        left = [r["title"] for r in db.rows("select title from offers where status in ('approved', 'pending') order by id")]
        self.assertEqual(left, ["指定飲品單杯39元、2杯69元", "霜淇淋買一送一"])          # 已上架的那筆留下
        self.assertTrue(all(r["reviewed_at"] for r in db.rows("select reviewed_at from offers where status = 'rejected'")))
        self.assertEqual(dedupe_db(db), 0)

    def test_store_skips_near_duplicate(self):
        from crawler.store import D1Store
        db = SqliteD1()
        with tempfile.TemporaryDirectory() as tmp:
            st = D1Store(db, Path(tmp))
            a = saved_offer(brand="OK超商", title="指定飲品39元、2杯69元", starts_at="2026-11-05", ends_at="2099-11-11")
            b = saved_offer(brand="OKmart", title="指定飲品單杯39元、2杯69元", starts_at="2026-11-05", ends_at="2099-11-11")
            self.assertEqual(st.save_offers([a]), 1)
            self.assertEqual(st.save_offers([b]), 0)


class D1ClientTest(unittest.TestCase):
    def test_ensure_schema_statement_by_statement_twice(self):
        import sqlite3
        from crawler.d1 import ensure_schema, schema_statements
        db = SqliteD1.__new__(SqliteD1)
        db.con = sqlite3.connect(":memory:")
        db.con.row_factory = sqlite3.Row
        ensure_schema(db)
        ensure_schema(db)                                                            # 重複跑不會出錯
        tables = {r["name"] for r in db.rows("select name from sqlite_master where type = 'table'")}
        self.assertTrue({"offers", "crawl_articles", "users", "sessions", "favorites", "admins", "meta"} <= tables, tables)
        self.assertTrue(all(";" not in s for s in schema_statements()))

    def test_configured_needs_token_account_and_real_db_id(self):
        import os
        from unittest import mock
        from crawler import d1
        env = {"CLOUDFLARE_API_TOKEN": "t", "CLOUDFLARE_ACCOUNT_ID": "a", "D1_DATABASE_ID": ""}
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            toml = '[[d1_databases]]\nbinding = "DB"\ndatabase_id = "%s"\n'
            (root / "wrangler.toml").write_text(toml % d1.PLACEHOLDER, "utf-8")
            with mock.patch.dict(os.environ, env):
                self.assertFalse(d1.configured(root))                               # wrangler.toml 還是預設的 0000…
            (root / "wrangler.toml").write_text(toml % "9425381e-real", "utf-8")
            with mock.patch.dict(os.environ, env):
                self.assertTrue(d1.configured(root))
            with mock.patch.dict(os.environ, {**env, "CLOUDFLARE_API_TOKEN": ""}):
                self.assertFalse(d1.configured(root))                               # 沒有 Token 不算接上
            with mock.patch.dict(os.environ, {**env, "D1_DATABASE_ID": "abc"}):
                self.assertEqual(d1.database_id(root), "abc")                       # 環境變數可以蓋過

    def test_query_sends_token_and_reports_errors_in_chinese(self):
        from crawler.d1 import D1, D1Error

        class S:
            def __init__(self, status, body):
                self.headers, self.sent, self.status, self.body = {}, None, status, body

            def post(self, url, json=None, timeout=None):
                self.sent = (url, json)
                return SimpleNamespace(status_code=self.status, json=lambda: self.body)

        ok = S(200, {"success": True, "result": [{"results": [{"n": 1}], "meta": {"changes": 0}}]})
        db = D1("acc", "dbid", "tok", session=ok)
        self.assertEqual(db.rows("select ? as n", [1]), [{"n": 1}])
        self.assertEqual(ok.headers["Authorization"], "Bearer tok")
        self.assertEqual(ok.sent[0], "https://api.cloudflare.com/client/v4/accounts/acc/d1/database/dbid/query")
        self.assertEqual(ok.sent[1], {"sql": "select ? as n", "params": [1]})
        bad = D1("acc", "dbid", "tok", session=S(400, {"success": False, "errors": [{"message": "no such table: offers"}]}))
        with self.assertRaisesRegex(D1Error, "D1 查詢失敗：no such table"):
            bad.rows("select * from offers")


class ArchiveImportTest(unittest.TestCase):
    def test_archive_merges_without_duplicates_and_skips_manual(self):
        from crawler.archive import archive
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "crawl_out").mkdir()
            a, b = validate(offer()), validate(offer(title="美式買2送2"))
            for v in (a, b):
                v["content_hash"] = content_hash(v)
            (root / "crawl_out" / "2026-11-09.json").write_text(json.dumps([a, b], ensure_ascii=False), "utf-8")
            (root / "crawl_out" / "manual-claude-haiku-5-5-low.json").write_text("[]", "utf-8")
            self.assertEqual(archive(root), 2)
            self.assertEqual(archive(root), 0)                       # 再跑一次不會重複
            self.assertEqual(sorted(p.name for p in (root / "data" / "crawled").iterdir()), ["2026-11-09.json"])

    def test_import_skips_expired_and_fills_new_columns(self):
        from crawler.import_backlog import load_backlog
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data" / "crawled").mkdir(parents=True)
            old = {**validate(offer(starts_at="2026-10-25", ends_at="2026-11-01")), "content_hash": "old", "source_url": "u", "source_tier": 2}
            live = {**validate(offer(ends_at="2026-11-30")), "content_hash": "live", "source_url": "u", "source_tier": 2}
            for k in ("meal_slots", "time_from", "time_to"):
                live.pop(k)                                          # 模擬加時段之前存的舊資料
            (root / "data" / "crawled" / "2026-11-05.json").write_text(json.dumps([old, live]), "utf-8")
            rows, expired = load_backlog(root, today="2026-11-09")
            self.assertEqual((len(rows), expired), (1, 1))
            self.assertEqual(rows[0]["meal_slots"], [])
            self.assertNotIn("brand", rows[0])                        # 只送資料表有的欄位


class StoresTest(unittest.TestCase):
    def test_canon_brand(self):
        from crawler.kinds import canon_brand
        self.assertEqual([canon_brand(x) for x in ["OKmart", "7-Eleven", "全家便利商店", "福勝亭"]],
                         ["OK超商", "7-11", "全家", "福勝亭"])

    def test_osm_build_keeps_known_brands_and_fills_county(self):
        from crawler.osm_stores import build
        el = lambda i, brand, lat, lng, **t: {"type": "node", "id": i, "lat": lat, "lon": lng,
                                              "tags": {"brand": brand, **t}}
        raw = {"elements": [
            el(1, "7-Eleven", 25.0478, 121.5170, name="7-ELEVEN 北車門市", **{"addr:city": "臺北市"}),
            el(2, "7-Eleven", 25.0480, 121.5172),                                   # 沒寫縣市，旁邊那家是台北
            el(3, "蝦皮店到店", 25.05, 121.52),                                       # 不是吃的，不收
            el(4, "隔壁小吃", 25.05, 121.52),                                         # 小店不收
        ]}
        rows = build(raw)
        self.assertEqual([r["brand"] for r in rows], ["7-11", "7-11"])
        self.assertEqual(rows[0]["name"], "北車門市")
        self.assertEqual({r["county"] for r in rows}, {"台北市"})


class ShareCardsTest(unittest.TestCase):
    """分享預覽每天跟著今天的好康換（crawler/share_cards.py）。"""
    T = "2026-11-17"

    def offers(self):
        o = lambda i, b, t, cat="咖啡", dt="discount", **kw: {"id": i, "brand_name": b, "title": t, "category": cat, "deal_type": dt,
                                                              "starts_at": None, "ends_at": "2026-11-20", "regions": ["全台"], **kw}
        return [o(1, "全家", "霜淇淋買一送一", "超商", "bogo"), o(2, "星巴克", "大杯指定飲品買一送一", dt="bogo"),
                o(3, "路易莎", "拿鐵第二杯半價"), o(4, "星巴克", "星冰樂買一送一", dt="bogo"),
                o(5, "麥當勞", "大薯買一送一", "速食", "bogo", ends_at="2026-11-17"),
                o(6, "還沒開始", "下週買一送一", dt="bogo", starts_at="2026-11-25", ends_at="2026-11-30")]

    def test_headline_same_as_web(self):
        from crawler.share_cards import headline
        for title, kind, want in json.loads((ROOT / "tests" / "headline_cases.json").read_text("utf-8")):
            self.assertEqual(headline({"title": title, "deal_type": kind}), want, title)

    def test_headline(self):
        from crawler.share_cards import headline
        self.assertEqual(headline({"title": "大杯買一送一"}), "買 1 送 1")
        self.assertEqual(headline({"title": "拿鐵第二杯半價"}), "第 2 杯半價")
        self.assertEqual(headline({"title": "全品項6折"}), "6 折")

    def test_top_picks_skip_store_and_same_brand(self):
        from crawler.share_cards import top_picks
        picks = [o["brand_name"] for o in top_picks(self.offers(), self.T)]
        self.assertEqual(len(picks), 3)
        self.assertEqual(len(set(picks)), 3)                       # 同一家只放一個
        self.assertEqual(picks[-1], "全家")                          # 超商同樣買一送一也排在後面
        self.assertNotIn("還沒開始", picks)                          # 今天還不能用的不放

    def test_home_meta_and_inject(self):
        from crawler.share_cards import home_meta, inject_meta
        m = home_meta(self.offers(), self.T)
        self.assertEqual(m["count"], 5)
        self.assertIn("今天 5 個好康：買一送一 4 個、今天最後一天 1 個", m["og_title"])
        page = ('<title>舊</title><meta name="description" content="舊"><meta property="og:title" content="舊">'
                '<meta property="og:description" content="舊"><meta property="og:image" content="https://x/og.png">')
        out = inject_meta(page, m, "20261117abc")
        self.assertIn("<title>今天 5 個好康｜", out)
        self.assertIn('og.png?v=20261117abc"', out)
        self.assertNotIn('content="舊"', out)
        self.assertIn('content="https://x/og.png"', inject_meta(page, m, ""))   # 沒畫圖：圖網址不動

    def test_images(self):
        from crawler.share_cards import can_draw, write_images
        if not can_draw():
            self.skipTest("沒有 Pillow 或中文字型")
        with tempfile.TemporaryDirectory() as d:
            n = write_images(self.offers(), self.T, Path(d))
            self.assertEqual(n, 8)
            self.assertTrue((Path(d) / "og.png").exists() and (Path(d) / "og" / "2.png").exists() and (Path(d) / "post.png").exists())
            page = (Path(d) / "post.html").read_text("utf-8")
            self.assertIn("noindex", page)
            self.assertIn("複製文字", page)
            self.assertIn("post.png?v=", page)

    def test_post_caption_and_variety(self):
        from crawler.share_cards import post_caption, top_picks
        cap = post_caption(self.offers(), self.T)
        self.assertIn("11/17", cap.split("\n")[0])
        self.assertIn("\n星巴克 大杯指定飲品買一送一\n", cap)            # 品牌＋標題就好，不加 emoji、｜、到幾號
        self.assertIn("麥當勞 大薯買一送一，今天最後一天", cap)          # 只有快結束的才補一句
        self.assertIn("今天一共整理了 5 個，其他的放這\ntw-deals.pages.dev", cap)
        for ai in ("🔥", "👉", "光買一送一就", "#", "IG", "｜"):        # 2026-11-18：不要 AI 文、預設發 Threads
            self.assertNotIn(ai, cap)
        self.assertNotIn("下週買一送一", cap)
        many = [{"id": i, "brand_name": f"速食{i}", "title": "買一送一", "category": "速食", "deal_type": "bogo", "regions": ["全台"]}
                for i in range(5)] + [{"id": 9, "brand_name": "路易莎", "title": "拿鐵第二杯半價", "category": "咖啡",
                                        "deal_type": "discount", "regions": ["全台"]}]
        cats = [o["category"] for o in top_picks(many, self.T, 3)]
        self.assertEqual(cats.count("速食"), 2)                       # 同一類最多兩個，留位子給別的
        self.assertEqual(len(top_picks(many, self.T, 6)), 6)          # 不夠的話放寬補滿


class OfficialTest(unittest.TestCase):
    """官方活動頁（crawler/official.py）：用迷你 HTML 模擬版型。"""

    def fetcher(self, pages):
        return SimpleNamespace(get=lambda url: pages[url])

    def test_body_needs_a_deal_and_drops_menu(self):
        from crawler.official import EdaPark, Qsquare
        from crawler.sources import Article
        p = EdaPark()
        page = '<title>口腔商品</title><nav>選單 買一送一</nav><div class="news-content">{}</div><div>相關活動 5折</div>'
        f = self.fetcher({"u1": page.format("滿$299，贈送濕巾"), "u2": page.format("歡迎光臨")})
        a, b = p.fetch_body(f, Article("edapark", "u1", "口腔商品")), p.fetch_body(f, Article("edapark", "u2", "新店開幕"))
        self.assertIn("滿$299", a.body)
        self.assertNotIn("5折", a.body)
        self.assertEqual(b.body, "")                       # 沒寫優惠：不送 AI
        q = Qsquare()
        a = q.fetch_body(self.fetcher({"u": "<p>選單 週年慶滿額</p><h3>聖誕</h3>分享活動 全館滿4800送500 更多活動情報推薦 別的 9折"}), Article("qsquare", "u", "聖誕"))
        self.assertTrue(a.body.endswith("全館滿4800送500 "[:-1]) or a.body.rstrip().endswith("全館滿4800送500"))
        self.assertNotIn("週年慶", a.body)

    def test_woodpecker_one_article_babies_only(self):
        from crawler.official import Woodpecker
        w = Woodpecker()
        f = self.fetcher({w.list_url: '<a href="/activity_specify/1/1">滿意寶寶任買2包折60</a><a href="/activity_specify/2/1">科研成人尿布折20</a>'})
        arts = w.list_articles(f)
        self.assertEqual(len(arts), 1)
        body = w.fetch_body(f, arts[0]).body
        self.assertIn("滿意寶寶任買2包折60", body)
        self.assertNotIn("科研", body)
        self.assertIsNotNone(crawl_mod.parse_iso(arts[0].published).tzinfo)     # 跟 cutoff 比日期要有時區

    def test_counter_deal_is_not_a_sale_event(self):
        from crawler.official import Hanshin
        h = Hanshin()
        self.assertEqual(h.tidy({"category": "特賣會", "title": "GU 190 元起"}, "年終折扣")["category"], "百貨專櫃")
        self.assertEqual(h.tidy({"category": "特賣會", "title": "5 折起"}, "犒賞首選聯合特賣會")["category"], "特賣會")

    def test_conditions_nobody_meets_are_skipped(self):
        from crawler.official import Hanshin, Qsquare
        self.assertFalse(Hanshin().wants("漢神巨蛋, 全館活動 票根狂享Encore好康"))
        self.assertFalse(Qsquare().wants("2026京里程回饋禮 全館"))
        self.assertTrue(Hanshin().wants("漢神巨蛋, 全館活動 年終折扣"))

    def test_fix_offers_only_once(self):
        from crawler.publish import fix_offers
        db = SqliteD1()
        db.query("insert into offers(id, brand_name, category, title, status) values (1, '京站', '百貨專櫃', '滿 3000 折 300', 'approved')")
        db.query("insert into offers(id, brand_name, category, title, status) values (2, '漢神', '特賣會', 'GU', 'approved')")
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "f.json"
            p.write_text(json.dumps({"fixes": [{"id": 1, "title": "滿 3000 折 300", "set": {"title": "VACANZA 滿 3000 折 300"}},
                                               {"id": 2, "title": "GU", "set": {"category": "百貨專櫃"}},
                                               {"id": 2, "title": "別的標題", "set": {"status": "rejected"}}]}), "utf-8")
            self.assertEqual(fix_offers(db, p), 2)
            self.assertEqual(fix_offers(db, p), 0)
        self.assertEqual([(r["title"], r["category"], r["status"]) for r in db.rows("select * from offers order by id")],
                         [("VACANZA 滿 3000 折 300", "百貨專櫃", "approved"), ("GU", "百貨專櫃", "approved")])

    def test_fix_offers_detail(self):
        from crawler.publish import fix_offers
        db = SqliteD1()
        db.query("insert into offers(id, brand_name, category, title, detail, status) values (1, '京站', '百貨專櫃', 'ZARA 6 折起', '童裝 6 折。文章未指明哪一店。', 'approved')")
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "f.json"
            p.write_text(json.dumps({"fixes": [{"id": 1, "title": "ZARA 6 折起", "detail": {"文章未指明哪一店。": "先問一下。"}},
                                               {"id": 1, "title": "別的標題", "detail": {"童裝": "錯"}}]}), "utf-8")
            self.assertEqual([fix_offers(db, p), fix_offers(db, p)], [1, 0])
        self.assertEqual(db.rows("select detail from offers"), [{"detail": "童裝 6 折。先問一下。"}])

    def test_cap_keeps_news_budget(self):
        news, off = SimpleNamespace(name="n", max_per_run=None), SimpleNamespace(name="o", max_per_run=2)
        got = crawl_mod.cap([(off, i) for i in range(5)] + [(news, i) for i in range(5)], 3)
        self.assertEqual([s.name for s, _ in got], ["o", "o", "n", "n", "n"])

    def test_kinds_same_everywhere(self):
        from crawler.kinds import KINDS, guess_kind
        import re
        for path in ("worker/api.mjs", "template.html"):
            m = re.search(r"const KINDS = \[(.*?)\]", (ROOT / path).read_text("utf-8"))
            self.assertEqual(re.findall(r"'(.*?)'", m.group(1)), list(KINDS), path)
        self.assertEqual(guess_kind("啄木鳥藥局", "滿意寶寶尿布2包折100"), "親子")
        self.assertNotEqual(guess_kind("吉野家", "親子丼 99 元"), "親子")

    def test_expire_missing(self):
        from crawler.official import EdaPark
        from crawler.store import D1Store
        db = SqliteD1()
        add = lambda i, url, end, by=None: db.query("insert into offers(id, brand_name, category, title, status, source_tier, source_url, ends_at, submitted_by) "
                                                    "values (?, '寶雅', '美妝藥妝', 't', 'approved', 1, ?, ?, ?)", [i, url, end, by])
        base = "https://www.edathemepark.com.tw/News/"
        add(1, base + "1", None); add(2, base + "2", None); add(3, base + "3", "2099-01-01")
        add(4, "https://www.edathemepark.com.tw/EDM/", None); add(5, base + "5", None, "user")
        with tempfile.TemporaryDirectory() as t:
            self.assertEqual(D1Store(db, Path(t)).expire_missing(EdaPark(), [base + "1"]), 1)
        self.assertEqual([r["id"] for r in db.rows("select id from offers where status = 'expired'")], [2])


if __name__ == "__main__":
    unittest.main()



class GeocodeTest(unittest.TestCase):
    def test_split_venue(self):
        from crawler.geocode import split_venue
        self.assertEqual(split_venue("台北世貿一館（台北市信義路五段 5 號）"), ("台北世貿一館", "台北市信義路五段 5 號"))
        self.assertEqual(split_venue("南港展覽館"), ("南港展覽館", ""))
        self.assertEqual(split_venue("新北市板橋區長江路二段 183 號"), ("", "新北市板橋區長江路二段 183 號"))

    def _fake(self, table, calls):
        class R:
            def __init__(self, data): self.status_code, self._d = 200, data
            def json(self): return self._d

        def get(url, params=None, headers=None, timeout=None):
            q = params.get("q") or f"{params.get('street')}|{params.get('city')}"
            calls.append(q)
            self.assertIn("tw-deals", headers["User-Agent"])
            self.assertEqual(params["countrycodes"], "tw")
            hit = table.get(q)
            return R([{"lat": str(hit[0]), "lon": str(hit[1]), "display_name": hit[2]}] if hit else [])
        return get

    def test_name_first_and_reject_wrong_address_match(self):
        from crawler.geocode import geocode_venues
        db = SqliteD1()
        db.query("insert into offers(id, brand_name, category, title, status, venue_name) values (1, '台北世貿', '特賣會', '旅展', 'approved', '台北世貿一館（台北市信義路五段 5 號）')")
        db.query("insert into offers(id, brand_name, category, title, status, venue_name) values (2, 'x', '特賣會', '地址模糊比對錯', 'approved', '小倉庫（台北市信義路五段 5 號）')")
        db.query("insert into offers(id, brand_name, category, title, status) values (3, '全家', '超商', '連鎖店沒有地點', 'approved')")
        calls = []
        table = {"台北世貿一館": (25.034, 121.5623, "展覽大樓, 5, 信義路五段, 信義區, 臺北市, 臺灣"),
                 "台北市信義路五段 5 號": (25.0434, 121.5816, "廣成頂好名邸, 忠孝東路五段, 信義區, 臺北市, 臺灣")}
        n = geocode_venues(db, get=self._fake(table, calls), sleep=lambda s: None)
        self.assertEqual(n, 1)
        self.assertEqual(db.rows("select lat, lng from offers where id = 1"), [{"lat": 25.034, "lng": 121.5623}])   # 照名稱查到、縣市對
        self.assertIsNone(db.rows("select lat from offers where id = 2")[0]["lat"])                                 # 地址查到別條路：不算
        calls.clear()
        geocode_venues(db, get=self._fake(table, calls), sleep=lambda s: None)        # 查過的（查不到的也是）不重查
        self.assertEqual(calls, [])

    def test_name_in_other_county_rejected(self):
        from crawler.geocode import locate
        table = {"誠品書店": (25.04, 121.56, "誠品書店, 信義區, 臺北市, 臺灣"),
                 "台中市北區三民路三段161號": (24.155, 120.685, "中友百貨, 三民路三段, 北區, 臺中市, 臺灣")}
        self.assertEqual(locate("誠品書店（台中市北區三民路三段161號）", get=self._fake(table, []), sleep=lambda s: None), (24.155, 120.685))

    def test_floor_name_and_house_number(self):
        from crawler.geocode import locate, clean_name
        self.assertEqual(clean_name("中友百貨C棟13F國際大廳"), "中友百貨")
        self.assertEqual(clean_name("小樹屋 大葉桉"), "小樹屋 大葉桉")
        table = {"中友百貨": (24.1522, 120.6847, "中友百貨, 161, 三民路三段, 北區, 臺中市, 臺灣")}
        self.assertEqual(locate("中友百貨C棟13F國際大廳（台中市北區三民路三段161號）", get=self._fake(table, []), sleep=lambda s: None), (24.1522, 120.6847))
        calls = []

        class R:
            def __init__(self, data): self.status_code, self._d = 200, data
            def json(self): return self._d

        def get(url, params=None, headers=None, timeout=None):
            calls.append(params.get("q") or (params.get("street"), params.get("city")))
            if params.get("street") == "20 民權西路" and params.get("city") == "臺北市":
                return R([{"lat": "25.0625", "lon": "121.5218", "display_name": "20號, 民權西路, 中山區, 臺北市, 臺灣"}])
            return R([])
        self.assertEqual(locate("小樹屋 大葉桉（台北市民權西路20號2樓）", get=get, sleep=lambda s: None), (25.0625, 121.5218))
        self.assertIn("台北市民權西路20號", calls)                     # 地址去掉「2樓」再查

        def get_wrong_number(url, params=None, headers=None, timeout=None):
            if params.get("street"):
                return R([{"lat": "24.15", "lon": "120.68", "display_name": "262之20號, 三民路三段, 北區, 臺中市, 臺灣"}])
            return R([])
        self.assertIsNone(locate("某處（台中市北區三民路三段20號）", get=get_wrong_number, sleep=lambda s: None))   # 門牌對不上：不算

    def test_multi_venue_skipped(self):
        from crawler.geocode import geocode_venues
        db = SqliteD1()
        db.query("insert into offers(id, brand_name, category, title, status, venue_name) values (1, '愛買', '量販超市', 't', 'approved', '愛買水湳店、愛買桃園店')")
        calls = []
        self.assertEqual(geocode_venues(db, get=self._fake({}, calls), sleep=lambda s: None), 0)
        self.assertEqual(calls, [])

    def test_v2_cache_migrates_keeps_hits(self):
        from crawler.geocode import geocode_venues
        db = SqliteD1()
        db.query("insert into offers(id, brand_name, category, title, status, venue_name, lat, lng) values (1, 'a', '特賣會', 't', 'approved', '台北世貿一館', 25.03, 121.56)")
        db.query("insert into offers(id, brand_name, category, title, status, venue_name) values (2, 'b', '特賣會', 't', 'approved', '中友百貨C棟13F')")
        db.query("insert into geocode_cache(q, lat, lng, at) values ('v2|台北世貿一館', 25.03, 121.56, 'x'), ('v2|中友百貨C棟13F', null, null, 'x')")
        calls = []
        table = {"中友百貨": (24.15, 120.68, "中友百貨, 臺中市, 臺灣")}
        self.assertEqual(geocode_venues(db, get=self._fake(table, calls), sleep=lambda s: None), 1)
        self.assertEqual(db.rows("select lat from offers where id = 1"), [{"lat": 25.03}])          # v2 查到的沿用，不重查
        self.assertEqual(db.rows("select lat from offers where id = 2"), [{"lat": 24.15}])          # v2 沒查到的用新方法重查
        self.assertNotIn("台北世貿一館", calls)

    def test_geocode_network_error_not_cached(self):
        from crawler.geocode import geocode_venues
        db = SqliteD1()
        db.query("insert into offers(id, brand_name, category, title, status, venue_name) values (1, 'x', '特賣會', 't', 'approved', '南港展覽館')")

        def boom(*a, **k): raise OSError("連不上")
        self.assertEqual(geocode_venues(db, get=boom, sleep=lambda s: None), 0)
        self.assertEqual(db.rows("select * from geocode_cache"), [])


class PushTest(unittest.TestCase):
    """每天一則好康通知（crawler/push.py，2026-12-24）"""
    NOON = datetime(2026, 12, 24, 11, 0, tzinfo=timezone(timedelta(hours=8)))
    FCM = "https://fcm.googleapis.com/fcm/send/"

    def _db(self, subs=("a",)):
        db = SqliteD1()
        for s in subs:
            db.query("insert into push_subs(endpoint, p256dh, auth) values (?, 'p', 'k')", [self.FCM + s])
        return db

    def _offer(self, db, i, title, reviewed="2026-12-24T01:00:00.000Z", ends=None, starts=None, deal="discount"):
        db.query("insert into offers(id, brand_name, category, title, status, reviewed_at, ends_at, starts_at, deal_type) "
                 "values (?, '全家', '超商', ?, 'approved', ?, ?, ?, ?)", [i, title, reviewed, ends, starts, deal])

    def test_pick(self):
        from crawler.push import pick
        db, old = self._db(), "2026-12-01T00:00:00.000Z"
        self.assertIsNone(pick(db, self.NOON))
        self._offer(db, 1, "舊的", old)
        self._offer(db, 2, "還沒開始", starts="2026-12-30")
        self.assertIsNone(pick(db, self.NOON))                          # 舊的、還沒開始的都不推
        self._offer(db, 3, "最後一天", old, ends="2026-12-24")
        self.assertEqual(pick(db, self.NOON), {"title": "1 個好康今天最後一天", "body": "全家：最後一天", "url": "/?o=3"})
        self._offer(db, 4, "新的")
        self._offer(db, 5, "買一送一", deal="bogo")
        self._offer(db, 6, "一堆人說不能用", deal="bogo")
        db.query("insert into votes(offer_id, up, down) values (6, 0, 5)")
        m = pick(db, self.NOON)                                         # 有新的先推新的，買一送一排第一
        self.assertEqual((m["title"], m["url"]), ("今天新增 2 個好康", "/?o=5"))
        self.assertIn("還有 1 個", m["body"])

    def test_once_a_day_and_cleanup(self):
        from crawler.push import run
        db, sent = self._db(("ok", "gone", "boom", "busy")), []
        db.query("insert into push_subs(endpoint, p256dh, auth) values ('https://evil.example/x', 'p', 'k')")
        self._offer(db, 1, "新的")

        def send(sub, data, key):
            sent.append(sub["endpoint"])
            if sub["endpoint"].endswith("boom"):
                raise ValueError("金鑰壞掉")
            return {"gone": 410, "busy": 503}.get(sub["endpoint"].rsplit("/", 1)[1], 201)
        self.assertIn("發給 1 人", run(db, "k", self.NOON, send))
        self.assertNotIn("https://evil.example/x", sent)                # 不是瀏覽器廠商的位址不打
        left = {r["endpoint"].rsplit("/", 1)[1] for r in db.rows("select endpoint from push_subs")}
        self.assertEqual(left, {"ok", "boom", "busy"})                  # 失效的拿掉，暫時送不到的留著
        self.assertEqual(run(db, "k", self.NOON, send), "今天發過了")
        self.assertEqual(len(sent), 4)
        self._offer(db, 2, "隔天的", "2026-12-25T01:00:00.000Z")
        self.assertIn("發給 1 人", run(db, "k", self.NOON + timedelta(days=1), send))

    def test_nobody_subscribed_keeps_today_open(self):
        from crawler.push import run
        db = self._db(())
        self._offer(db, 1, "新的")
        db.query("insert into vote_log(day, who, target, v) values ('2026-12-24', 'x', 'p:abc', 'on')")
        db.query("insert into stats(day, key, n) values ('2026-12-24', 'btn:push_tap', 2), ('2026-12-24', 'btn:push_slow', 1)")
        self.assertIn("按開 2 次、連推播伺服器超過 20 秒 1 次", run(db, "k", self.NOON, lambda *a: self.fail("不該發")))
        self.assertIn("今天有 1 個瀏覽器登記過", run(db, "k", self.NOON, lambda *a: self.fail("不該發")))
        db.query("insert into push_subs(endpoint, p256dh, auth) values (?, 'p', 'k')", [self.FCM + "late"])
        self.assertIn("發給 1 人", run(db, "k", self.NOON, lambda *a: 201))     # 沒人時不算發過，後來有人打開還能發

    def test_test_mode_does_not_use_up_today(self):
        from crawler.push import run, run_test
        db = self._db()
        self._offer(db, 1, "新的")
        self.assertIn("201", run_test(db, "k", lambda *a: 201))
        ends = [r["endpoint"] for r in self._db("abcdef").rows("select endpoint from push_subs")]
        self.assertEqual(run_test(self._db("abcdef"), "k", lambda *a: 201, only=ends[0]).count("201"), 1)    # 實測只發給自己
        self.assertIn("發給 1 人", run(db, "k", self.NOON, lambda *a: 201))
        self.assertIn("不發測試", run_test(self._db("abcdef"), "k", lambda *a: self.fail("不該發")))

    def test_quiet_hours(self):
        from crawler.push import run
        db = self._db()
        self._offer(db, 1, "新的")
        for h in (3, 9, 21, 23):
            self.assertIn("不是發通知的時間", run(db, "k", self.NOON.replace(hour=h), lambda *a: self.fail("不該發")))

    def test_endpoint_allowlist(self):
        from crawler.push import allowed_endpoint as ok
        for u in ("https://fcm.googleapis.com/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/x", "https://wns2-sg2p.notify.windows.com/x"):
            self.assertTrue(ok(u), u)
        for u in ("http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "https://evilpush.apple.com/x", "https://a@fcm.googleapis.com/x",
                  "https://fcm.googleapis.com:8080/x", "https://127.0.0.1/x", "https://fcm.googleapis.com:abc/", ""):
            self.assertFalse(ok(u), u)

    def test_setup_keys_format(self):
        from tools.setup_push import make_keys
        private, public = make_keys()
        self.assertEqual((len(private), len(public), public[0]), (43, 87, "B"))


class LandingTest(unittest.TestCase):
    """各店、各主題的優惠頁（2026-12-29）"""
    def o(self, i, brand, title, cat="超商", **k):
        return {"id": i, "brand_name": brand, "category": cat, "title": title, "detail": "", "deal_type": "discount", "starts_at": "2026-12-01", "ends_at": None, "regions": ["全台"], **k}

    def test_pages(self):
        from crawler.landing import pages
        off = [self.o(1, "7-11", "大杯拿鐵買1送1", ends_at="2026-12-31"), self.o(2, "7-11", "<b>飯糰</b>39元"), self.o(3, "全家", "美式第2杯半價"),
               self.o(4, "7-11", "元旦買7送7", starts_at="2027-01-01"), self.o(5, "7-11", "舊的飲料", ends_at="2026-12-28")]
        files, urls = pages(off, "2026-12-29", "https://x.tw/")
        p = files["deals/7-eleven.html"]
        self.assertIn("7-11優惠整理 2026年12月、2027年1月：買 1 送 1", p)
        self.assertIn('<link rel="canonical" href="https://x.tw/deals/7-eleven">', p)
        self.assertIn("&lt;b&gt;飯糰", p); self.assertNotIn("<b>飯糰", p); self.assertNotIn("舊的飲料", p)
        self.assertLess(p.index("現在能用的"), p.index("快要開始的")); self.assertIn("1/1 開始", p)
        self.assertNotIn("noindex", p); self.assertIn('href="/icon-180.png"', p)
        self.assertIn("deals/coffee", urls); self.assertIn("deals/", urls)
        self.assertIn("noindex", files["deals/familymart.html"]); self.assertNotIn("deals/familymart", urls)    # 只有一個：先不給收
        self.assertIn("目前沒有收到麥當勞的優惠", files["deals/mcdonalds.html"])
        self.assertNotIn("/deals/mcdonalds", files["deals/index.html"])
        self.assertIn('<b>7-11</b><i>3 個</i><span>買 1 送 1</span>', files["deals/index.html"])
        self.assertIn('<b>咖啡</b><i>2 個</i><span>7-11 買 1 送 1</span>', files["deals/index.html"])

    def test_sitemap(self):
        from crawler.landing import write
        with tempfile.TemporaryDirectory() as t:
            (Path(t) / "index.html").write_text("<main></main><!--__DEAL_LINKS__--><footer>", "utf-8")
            (Path(t) / "sitemap.xml").write_text("<urlset>\n</urlset>\n", "utf-8")
            write([self.o(1, "7-11", "拿鐵買1送1"), self.o(2, "7-11", "飯糰39元")], "2026-12-29", Path(t))
            sm = (Path(t) / "sitemap.xml").read_text("utf-8")
            self.assertIn("deals/7-eleven</loc><lastmod>2026-12-29", sm); self.assertTrue(sm.rstrip().endswith("</urlset>"))
            self.assertTrue((Path(t) / "deals" / "index.html").exists())
            home = (Path(t) / "index.html").read_text("utf-8")
            self.assertIn('<a href="/deals/7-eleven">7-11優惠</a>', home); self.assertNotIn("__DEAL_LINKS__", home)
            self.assertFalse((Path(t) / "home_links").exists())

    def test_indexnow_once_a_day(self):
        from crawler.indexnow import KEY, run
        db, sent = SqliteD1(), []
        sm = "<loc>https://x.tw/</loc><loc>https://x.tw/deals/coffee</loc><loc>https://x.tw/privacy</loc>"
        self.assertIn("下次部署再試", run(db, sm, "2026-12-29", lambda d: 429))
        self.assertIn("更新了 2 頁", run(db, sm, "2026-12-29", lambda d: sent.append(d) or 202))
        self.assertIn("今天通知過", run(db, sm, "2026-12-29", lambda d: self.fail("一天只送一次")))
        self.assertIn("2 頁", run(db, sm, "2026-12-30", lambda d: 200))
        self.assertEqual((sent[0]["host"], sent[0]["keyLocation"]), ("x.tw", f"https://x.tw/{KEY}.txt"))


class UpdatesFeedbackTest(unittest.TestCase):
    """更新紀錄頁有寫回饋的表單，送到 /api/feedback（2026-11-23）"""
    def test_form_on_updates_page(self):
        import build
        build.build_info_pages()
        html = (build.HERE / "updates.html").read_text(encoding="utf-8")
        self.assertIn('id="ufbText"', html)
        self.assertIn("/api/feedback", html)
        self.assertLess(html.index('id="ufb"'), html.index('class="upd"'))   # 在紀錄上面，一打開就看得到
