"""Generation: answer a question from retrieved offers, with citations.

Each retrieved offer is sent as its own document block with citations enabled.
Claude's reply comes back split into text blocks; a block that relies on an
offer carries a citation pointing at that document's index, which maps back to
the offer and its source URL. Claims without a citation are visible as such.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from .retrieve import Hit

MODEL = "claude-opus-5-5"

SYSTEM = (
    "你是台灣優惠查詢助理。只根據提供的優惠文件回答，每個優惠都要引用來源文件。"
    "文件裡沒有的資訊就說找不到，不要猜。注意優惠期間：今天已結束的優惠要明講已結束。"
    "用繁體中文、台灣用語回答，條列重點：品牌、內容、期間、條件。"
)


@dataclass
class Answer:
    text: str
    sources: list[dict] = field(default_factory=list)  # [{n, id, title, url}]
    stop_reason: str | None = None
    usage: dict = field(default_factory=dict)


def build_messages(question: str, hits: list[Hit], today: date) -> list[dict]:
    docs = [
        {
            "type": "document",
            "source": {"type": "content", "content": [{"type": "text", "text": h.offer.text()}]},
            "title": f"{h.offer.brand}｜{h.offer.title}",
            "context": f"來源：{h.offer.source_url}",
            "citations": {"enabled": True},
        }
        for h in hits
    ]
    question_block = {"type": "text", "text": f"今天是 {today.isoformat()}。\n問題：{question}"}
    return [{"role": "user", "content": [*docs, question_block]}]


def render(response, hits: list[Hit]) -> Answer:
    """Turn the response into text with [n] markers and a numbered source list."""
    if response.stop_reason == "refusal":
        return Answer(text="（模型拒絕回答這個問題）", stop_reason="refusal")
    numbers: dict[int, int] = {}  # document_index -> footnote number
    out: list[str] = []
    for block in response.content:
        if block.type != "text":
            continue
        out.append(block.text)
        marks = []
        for c in getattr(block, "citations", None) or []:
            idx = c.document_index
            if idx not in numbers:
                numbers[idx] = len(numbers) + 1
            if f"[{numbers[idx]}]" not in marks:
                marks.append(f"[{numbers[idx]}]")
        out.append("".join(marks))
    sources = [
        {"n": n, "id": hits[idx].offer.id, "title": f"{hits[idx].offer.brand}｜{hits[idx].offer.title}",
         "url": hits[idx].offer.source_url}
        for idx, n in sorted(numbers.items(), key=lambda kv: kv[1])
        if idx < len(hits)
    ]
    usage = {"input_tokens": response.usage.input_tokens, "output_tokens": response.usage.output_tokens}
    return Answer(text="".join(out).strip(), sources=sources, stop_reason=response.stop_reason, usage=usage)


def answer(client, question: str, hits: list[Hit], today: date | None = None, model: str = MODEL) -> Answer:
    today = today or date.today()
    if not hits:
        return Answer(text="資料庫裡找不到相關優惠。")
    response = client.beta.messages.create(
        model=model,
        max_tokens=4000,
        system=SYSTEM,
        messages=build_messages(question, hits, today),
        output_config={"effort": "low"},  # short grounded Q&A; low effort keeps it fast and cheap
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",  # if the model declines, the API retries on a fallback model
    )
    return render(response, hits)
