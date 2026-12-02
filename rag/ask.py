"""Command line: ask a question, get a cited answer.

    python -m rag.ask "現在有哪些咖啡買一送一？"
    python -m rag.ask "台北百貨週年慶" --mode bm25 --k 8 --date 2026-12-05
    python -m rag.ask "生日優惠" --retrieve-only     # no API call, just show what was found

Needs ANTHROPIC_API_KEY (or another Anthropic credential) unless --retrieve-only.
"""
from __future__ import annotations

import argparse
import sys
from datetime import date

from . import corpus
from .retrieve import Retriever


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("question")
    p.add_argument("--mode", choices=["hybrid", "bm25", "dense"], default="hybrid")
    p.add_argument("--k", type=int, default=6)
    p.add_argument("--date", help="treat this ISO date as today (default: real today)")
    p.add_argument("--all-dates", action="store_true", help="include expired and future offers")
    p.add_argument("--retrieve-only", action="store_true")
    a = p.parse_args(argv)

    today = date.fromisoformat(a.date) if a.date else date.today()
    r = Retriever(corpus.load(), use_dense=None if a.mode != "bm25" else False)
    hits = r.search(a.question, k=a.k, mode=a.mode, active_on=None if a.all_dates else today)

    if a.retrieve_only or not hits:
        for i, h in enumerate(hits, 1):
            o = h.offer
            print(f"{i}. {o.brand}｜{o.title}（{o.starts_at}～{o.ends_at or '未定'}）  {o.source_url}")
        if not hits:
            print("找不到相關優惠。")
        return 0

    import anthropic
    from .answer import answer

    try:
        ans = answer(anthropic.Anthropic(), a.question, hits, today)
    except anthropic.AuthenticationError:
        print("沒有可用的 Anthropic API 金鑰。設定 ANTHROPIC_API_KEY，或加 --retrieve-only。", file=sys.stderr)
        return 2
    print(ans.text)
    if ans.sources:
        print("\n來源：")
        for s in ans.sources:
            print(f"[{s['n']}] {s['title']}  {s['url']}")
    print(f"\n（tokens in/out：{ans.usage.get('input_tokens')}/{ans.usage.get('output_tokens')}）", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
