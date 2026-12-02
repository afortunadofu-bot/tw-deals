"""Retrieval eval: how often does the right offer show up in the top k?

Each query in eval_queries.json defines its correct offers with a rule, so the
answer key is reproducible instead of hand-picked:
  gold_any  - offer text contains at least one of these strings
  gold_all  - and every entry matches ("a|b" means a or b)
  category  - and the offer is in this category
Queries are phrased differently from the rule on purpose ("生日" vs "壽星"),
which is where keyword search tends to fail.

Metrics per retrieval mode:
  hit@k     - share of queries with at least one correct offer in the top k
  precision@k - share of the top k that are correct
  MRR       - mean of 1 / rank of the first correct offer

    python -m rag.evals            # all modes, k=5
    python -m rag.evals --k 3 --show-misses
"""
from __future__ import annotations

import argparse
import json
import os

from . import corpus
from .retrieve import Retriever, dense_available

HERE = os.path.dirname(os.path.abspath(__file__))


def gold_ids(item: dict, offers: list[corpus.Offer]) -> set[str]:
    out = set()
    for o in offers:
        text = f"{o.brand} {o.title} {o.detail}"
        if item.get("category") and o.category != item["category"]:
            continue
        if item.get("gold_any") and not any(s in text for s in item["gold_any"]):
            continue
        if any(not any(alt in text for alt in clause.split("|")) for clause in item.get("gold_all", [])):
            continue
        out.add(o.id)
    return out


def run(retriever: Retriever, queries: list[dict], mode: str, k: int) -> dict:
    hits = prec = rr = 0.0
    misses = []
    for item in queries:
        gold = gold_ids(item, retriever.offers)
        got = [h.offer.id for h in retriever.search(item["q"], k=k, mode=mode)]
        correct = [i for i in got if i in gold]
        hits += bool(correct)
        prec += len(correct) / k
        first = next((r for r, i in enumerate(got, 1) if i in gold), None)
        rr += 1 / first if first else 0
        if not correct:
            misses.append(item["q"])
    n = len(queries)
    return {"mode": mode, "hit@k": hits / n, "precision@k": prec / n, "mrr": rr / n, "misses": misses}


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--k", type=int, default=5)
    p.add_argument("--show-misses", action="store_true")
    a = p.parse_args(argv)

    with open(os.path.join(HERE, "eval_queries.json"), encoding="utf-8") as f:
        queries = json.load(f)
    offers = corpus.load()
    empty = [q["q"] for q in queries if not gold_ids(q, offers)]
    if empty:
        print("warning: no gold offers for:", empty)
        queries = [q for q in queries if q["q"] not in empty]

    r = Retriever(offers)
    modes = ["bm25", "dense", "hybrid"] if dense_available() else ["bm25"]
    print(f"{len(offers)} offers, {len(queries)} queries, k={a.k}")
    print(f"{'mode':<8}{'hit@k':>8}{'prec@k':>9}{'MRR':>7}")
    for m in modes:
        res = run(r, queries, m, a.k)
        print(f"{m:<8}{res['hit@k']:>8.0%}{res['precision@k']:>9.0%}{res['mrr']:>7.2f}")
        if a.show_misses and res["misses"]:
            print("   misses:", "、".join(res["misses"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
