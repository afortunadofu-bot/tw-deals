"""Retrieval: keyword (BM25), dense embeddings, and a hybrid of the two.

- BM25 is pure Python. Chinese has no spaces, so text is split into single
  characters plus overlapping 2-character pairs ("買一送一" -> 買 一 送 一 買一 一送 送一).
  It is exact and fast, but misses paraphrases ("生日" vs "壽星").
- Dense retrieval embeds every passage with a small multilingual model
  (fastembed, runs locally, no API key) and ranks by cosine similarity.
  It catches paraphrases but can drift on exact names and numbers.
- Hybrid merges both rankings with Reciprocal Rank Fusion (RRF): each list
  contributes 1 / (60 + rank), so an offer ranked well by either method rises.
"""
from __future__ import annotations

import math
import os
import re
from collections import Counter
from dataclasses import dataclass
from datetime import date

from .corpus import Offer, fingerprint

CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache")
EMBED_MODEL = os.environ.get("RAG_EMBED_MODEL", "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
RRF_K = 60

_CJK = re.compile(r"[㐀-鿿豈-﫿]+")
_WORD = re.compile(r"[a-z0-9]+(?:\.[0-9]+)?")


def tokenize(text: str) -> list[str]:
    text = text.lower()
    tokens: list[str] = []
    for run in _CJK.findall(text):
        tokens.extend(run)
        tokens.extend(run[i:i + 2] for i in range(len(run) - 1))
    tokens.extend(_WORD.findall(text))
    return tokens


class BM25:
    def __init__(self, docs: list[str], k1: float = 1.5, b: float = 0.75):
        self.k1, self.b = k1, b
        self.tfs = [Counter(tokenize(d)) for d in docs]
        self.lens = [sum(tf.values()) for tf in self.tfs]
        self.avg = sum(self.lens) / max(len(self.lens), 1)
        df = Counter(t for tf in self.tfs for t in tf)
        n = len(docs)
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}

    def scores(self, query: str) -> list[float]:
        q = Counter(tokenize(query))
        out = []
        for tf, ln in zip(self.tfs, self.lens):
            s = 0.0
            norm = self.k1 * (1 - self.b + self.b * ln / self.avg)
            for t, qn in q.items():
                f = tf.get(t)
                if f:
                    s += self.idf[t] * f * (self.k1 + 1) / (f + norm) * qn
            out.append(s)
        return out


class Dense:
    """Embeds passages once and caches the matrix on disk, keyed by corpus fingerprint."""

    def __init__(self, offers: list[Offer], model: str = EMBED_MODEL):
        import numpy as np
        from fastembed import TextEmbedding

        self.np = np
        os.makedirs(CACHE_DIR, exist_ok=True)
        self.model = TextEmbedding(model, cache_dir=os.path.join(CACHE_DIR, "models"))
        path = os.path.join(CACHE_DIR, f"emb_{fingerprint(offers)}_{model.split('/')[-1]}.npy")
        if os.path.exists(path):
            self.matrix = np.load(path)
        else:
            self.matrix = self._normed(list(self.model.embed([o.text() for o in offers])))
            np.save(path, self.matrix)

    def _normed(self, vecs):
        m = self.np.asarray(vecs, dtype="float32")
        return m / self.np.linalg.norm(m, axis=1, keepdims=True)

    def scores(self, query: str) -> list[float]:
        q = self._normed(list(self.model.query_embed([query])))[0]
        return (self.matrix @ q).tolist()


def dense_available() -> bool:
    try:
        import fastembed  # noqa: F401
        import numpy  # noqa: F401
        return True
    except ImportError:
        return False


@dataclass
class Hit:
    offer: Offer
    score: float


class Retriever:
    def __init__(self, offers: list[Offer], use_dense: bool | None = None):
        self.offers = offers
        self.by_id = {o.id: o for o in offers}
        self.bm25 = BM25([o.text() for o in offers])
        if use_dense is None:
            use_dense = dense_available()
        self.dense = Dense(offers) if use_dense else None

    def _ranked(self, scores: list[float], allowed: list[int]) -> list[int]:
        return sorted((i for i in allowed if scores[i] > 0), key=lambda i: -scores[i])

    def search(self, query: str, k: int = 5, mode: str = "hybrid", active_on: date | None = None,
               category: str | None = None, region: str | None = None) -> list[Hit]:
        if mode in ("dense", "hybrid") and self.dense is None:
            mode = "bm25"
        allowed = [
            i for i, o in enumerate(self.offers)
            if (active_on is None or o.active_on(active_on))
            and (category is None or o.category == category)
            and (region is None or o.in_region(region))
        ]
        if mode == "bm25":
            s = self.bm25.scores(query)
            return [Hit(self.offers[i], s[i]) for i in self._ranked(s, allowed)[:k]]
        if mode == "dense":
            s = self.dense.scores(query)
            return [Hit(self.offers[i], s[i]) for i in self._ranked(s, allowed)[:k]]
        if mode != "hybrid":
            raise ValueError(f"unknown mode: {mode}")
        fused: dict[int, float] = {}
        for ranking in (self._ranked(self.bm25.scores(query), allowed)[:50],
                        self._ranked(self.dense.scores(query), allowed)[:50]):
            for rank, i in enumerate(ranking):
                fused[i] = fused.get(i, 0.0) + 1.0 / (RRF_K + rank + 1)
        top = sorted(fused, key=lambda i: -fused[i])[:k]
        return [Hit(self.offers[i], fused[i]) for i in top]
