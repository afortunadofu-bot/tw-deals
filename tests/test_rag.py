"""RAG / MCP 測試：不連網、不呼叫 AI、不下載 embedding 模型（只測 BM25）。

用法：python -m unittest tests.test_rag
"""

import asyncio
import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from rag import corpus  # noqa: E402
from rag.answer import answer, build_messages  # noqa: E402
from rag.evals import gold_ids, run  # noqa: E402
from rag.retrieve import BM25, Retriever, tokenize  # noqa: E402


def row(brand, title, detail="", category="咖啡", starts="2026-11-01", ends="2026-11-30", regions=("全台",), h=None):
    return {"brand_name": brand, "title": title, "detail": detail, "category": category, "deal_type": "discount",
            "starts_at": starts, "ends_at": ends, "regions": list(regions),
            "source_url": f"https://news.example/{brand}", "content_hash": h or f"{brand}-{title}"}


ROWS = [
    row("路易莎", "咖啡第2杯5折"),
    row("全家", "大杯美式買一送一", category="超商"),
    row("SOGO", "週年慶滿5000送500", category="百貨專櫃", regions=("台北市",), starts="2026-12-02", ends="2026-12-13"),
    row("福勝亭", "壽星送金黃脆薯", category="日式", ends=None),
    row("必勝客", "外帶大比薩199元", category="速食", starts="2026-10-01", ends="2026-10-31"),
]


def load_rows(rows):
    tmp = tempfile.mkdtemp()
    p = Path(tmp) / "2026-11-20.json"
    p.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return corpus.load(str(Path(tmp) / "*.json"))


class TestCorpus(unittest.TestCase):
    def test_dedupes_same_offer_across_days_latest_wins(self):
        tmp = Path(tempfile.mkdtemp())
        (tmp / "2026-11-01.json").write_text(json.dumps([row("A", "舊", h="x")], ensure_ascii=False), encoding="utf-8")
        (tmp / "2026-11-02.json").write_text(json.dumps([row("A", "新", h="x")], ensure_ascii=False), encoding="utf-8")
        offers = corpus.load(str(tmp / "*.json"))
        self.assertEqual(len(offers), 1)
        self.assertEqual(offers[0].title, "新")

    def test_active_on_handles_open_end(self):
        o = corpus.from_row(row("福勝亭", "壽星", ends=None))
        self.assertTrue(o.active_on(date(2027, 5, 1)))
        self.assertFalse(o.active_on(date(2026, 10, 31)))

    def test_nationwide_matches_any_region(self):
        self.assertTrue(corpus.from_row(row("A", "x")).in_region("高雄市"))
        self.assertFalse(corpus.from_row(row("A", "x", regions=("台北市",))).in_region("高雄市"))


class TestRetrieval(unittest.TestCase):
    def setUp(self):
        self.r = Retriever(load_rows(ROWS), use_dense=False)

    def test_tokenize_makes_cjk_bigrams_and_keeps_numbers(self):
        t = tokenize("買一送一 199元")
        self.assertIn("送一", t)
        self.assertIn("199", t)

    def test_bm25_ranks_exact_match_first(self):
        hits = self.r.search("美式買一送一", k=3)
        self.assertEqual(hits[0].offer.brand, "全家")

    def test_filters_by_date_category_region(self):
        self.assertEqual([h.offer.brand for h in self.r.search("比薩", active_on=date(2026, 11, 15))], [])
        self.assertEqual([h.offer.brand for h in self.r.search("比薩")], ["必勝客"])
        self.assertEqual([h.offer.brand for h in self.r.search("送", region="高雄市", category="百貨專櫃")], [])

    def test_hybrid_falls_back_to_bm25_without_embeddings(self):
        self.assertEqual(self.r.search("咖啡", mode="hybrid")[0].offer.brand, "路易莎")

    def test_bm25_ignores_query_with_no_overlap(self):
        self.assertEqual(BM25(["咖啡"]).scores("火鍋"), [0.0])


class TestEval(unittest.TestCase):
    def test_gold_rules_and_metrics(self):
        r = Retriever(load_rows(ROWS), use_dense=False)
        q = [{"q": "壽星優惠", "gold_any": ["壽星"]}, {"q": "美式", "gold_any": ["美式"], "category": "超商"}]
        self.assertEqual(len(gold_ids(q[0], r.offers)), 1)
        res = run(r, q, "bm25", k=2)
        self.assertEqual(res["hit@k"], 1.0)
        self.assertEqual(res["mrr"], 1.0)


class FakeClient:
    """Mimics client.beta.messages.create and records the request."""

    def __init__(self, content, stop_reason="end_turn"):
        self.sent = None
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))
        self._resp = SimpleNamespace(content=content, stop_reason=stop_reason,
                                     usage=SimpleNamespace(input_tokens=100, output_tokens=20))

    def _create(self, **kw):
        self.sent = kw
        return self._resp


def text(t, *doc_indexes):
    cites = [SimpleNamespace(document_index=i) for i in doc_indexes]
    return SimpleNamespace(type="text", text=t, citations=cites or None)


class TestAnswer(unittest.TestCase):
    def setUp(self):
        self.r = Retriever(load_rows(ROWS), use_dense=False)
        self.hits = self.r.search("咖啡 美式", k=2)
        self.assertEqual(len(self.hits), 2)

    def test_sends_one_cited_document_per_hit(self):
        msgs = build_messages("咖啡", self.hits, date(2026, 11, 20))
        docs = [b for b in msgs[0]["content"] if b["type"] == "document"]
        self.assertEqual(len(docs), len(self.hits))
        self.assertTrue(all(d["citations"]["enabled"] for d in docs))
        self.assertIn("2026-11-20", msgs[0]["content"][-1]["text"])

    def test_maps_citations_to_numbered_sources(self):
        c = FakeClient([text("路易莎第二杯五折", 0), text("。全家美式買一送一", 1), text("。")])
        ans = answer(c, "咖啡", self.hits, date(2026, 11, 20))
        self.assertIn("[1]", ans.text)
        self.assertIn("[2]", ans.text)
        self.assertEqual([s["n"] for s in ans.sources], [1, 2])
        self.assertEqual(ans.sources[0]["url"], self.hits[0].offer.source_url)
        self.assertEqual(c.sent["fallbacks"], "default")

    def test_refusal_and_no_hits(self):
        self.assertEqual(answer(FakeClient([], "refusal"), "x", self.hits).stop_reason, "refusal")
        self.assertIn("找不到", answer(FakeClient([]), "x", []).text)


class TestMCPServer(unittest.TestCase):
    def test_tools_return_offers(self):
        from rag import server

        offers = load_rows(ROWS)
        server.retriever.cache_clear()
        orig = server.corpus.load
        server.corpus.load = lambda: offers
        try:
            import rag.retrieve as rr
            orig_avail = rr.dense_available
            rr.dense_available = lambda: False
            res = server.search_offers("壽星", k=3)
            self.assertEqual(res[0]["brand"], "福勝亭")
            self.assertEqual(server.get_offer(res[0]["id"])["title"], "壽星送金黃脆薯")
            self.assertEqual(server.list_categories()["咖啡"], 1)
            with self.assertRaises(ValueError):
                server.get_offer("nope")
            names = {t.name for t in asyncio.run(server.server.list_tools())}
            self.assertEqual(names, {"search_offers", "get_offer", "list_categories"})
        finally:
            server.corpus.load = orig
            rr.dense_available = orig_avail
            server.retriever.cache_clear()


if __name__ == "__main__":
    unittest.main()
