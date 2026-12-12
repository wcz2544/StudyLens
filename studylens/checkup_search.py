"""体检台的两组检索策略。使用同一索引、分数门槛和最终段落预算。"""
import re

from .retrieval import Hit, Retriever


def retrieve(index: Retriever, question: str, strategy: str,
             top_k: int, min_score: float) -> tuple[list[str], list[Hit]]:
    if strategy not in {"whole", "parts"}:
        raise ValueError("未知的体检台检索策略")
    queries = [question]
    if strategy == "parts":
        parts = [part.strip() for part in re.split(r"[？?；;]+", question) if part.strip()]
        if len(parts) > 1:
            queries = parts[:top_k]

    lists = [index.search(query, top_k, min_score) for query in queries]
    # 轮流从各子问取一条。跨子问分数不可直接比较，同一段只占一个名额。
    seen = set()
    result = []
    for rank in range(top_k):
        for hits in lists:
            if rank < len(hits) and hits[rank].chunk.id not in seen:
                hit = hits[rank]
                seen.add(hit.chunk.id)
                result.append(hit)
                if len(result) == top_k:
                    return queries, result
    return queries, result
