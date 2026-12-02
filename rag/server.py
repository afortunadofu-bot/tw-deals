"""MCP server: lets any MCP client (Claude Code, Claude Desktop, ...) search the offers.

The server only retrieves; the client's own model writes the answer, so no
API key is needed here. Run it over stdio:

    python -m rag.server

and register it in Claude Code with:

    claude mcp add tw-deals -- python -m rag.server   (from the tw-deals folder)
"""
from __future__ import annotations

from collections import Counter
from datetime import date
from functools import lru_cache

from mcp.server.mcpserver import MCPServer

from . import corpus
from .retrieve import Retriever

server = MCPServer(
    "tw-deals",
    instructions=(
        "Search Taiwan deals (convenience stores, coffee, fast food, department stores). "
        "Use search_offers first, then cite each offer's source_url in the answer. "
        "Dates are ISO (YYYY-MM-DD); pass active_on to hide expired offers."
    ),
)


@lru_cache(maxsize=1)
def retriever() -> Retriever:
    return Retriever(corpus.load())


@server.tool()
def search_offers(query: str, k: int = 8, active_on: str | None = None, category: str | None = None,
                  region: str | None = None) -> list[dict]:
    """Find offers matching a natural-language query (Chinese or English).

    Args:
        query: what the user is looking for, e.g. "生日優惠" or "咖啡買一送一".
        k: number of offers to return (1-20).
        active_on: ISO date; only offers running on that day. Use today's date for "現在有什麼".
        category: exact category from list_categories, e.g. "超商" or "咖啡".
        region: city or county, e.g. "台北市". Nationwide offers always match.
    """
    day = date.fromisoformat(active_on) if active_on else None
    hits = retriever().search(query, k=max(1, min(k, 20)), active_on=day, category=category, region=region)
    return [{**h.offer.to_dict(), "score": round(h.score, 4)} for h in hits]


@server.tool()
def get_offer(offer_id: str) -> dict:
    """Return one offer by the id that search_offers gave."""
    o = retriever().by_id.get(offer_id)
    if o is None:
        raise ValueError(f"no offer with id {offer_id}")
    return o.to_dict()


@server.tool()
def list_categories() -> dict[str, int]:
    """Categories in the corpus and how many offers each has."""
    return dict(Counter(o.category for o in retriever().offers).most_common())


if __name__ == "__main__":
    server.run("stdio")
