"""通信与 FPGA 图谱的公开资料、逐行证据检查与静态发布。"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
GRAPH_PATH = ROOT / "data/graph/communications.json"
# 生成模型输入和网页原文使用同一份白名单，目录中新加入的文件不会自动发送或发布。
PUBLIC_PATHS = (
    "data/sample_notes/03_译码入门.md",
    "data/fpga_notes/01_vivado_flow.md",
    "data/fpga_notes/02_axi_stream.md",
    "data/fpga_notes/03_cdc_fifo.md",
    "data/fpga_notes/04_xdc_clocks.md",
    "data/fpga_notes/05_timing_summary.md",
    "data/fpga_notes/06_memory_dsp.md",
    "data/fpga_notes/07_ila_debug.md",
    "data/fpga_notes/08_polar_measurement.md",
)
NODE_TYPES = ("topic", "method", "formula", "parameter", "metric")


def public_documents() -> list[dict]:
    documents = []
    for relative in PUBLIC_PATHS:
        path = ROOT / relative
        # read_text 的通用换行模式将 CRLF、CR 统一为 LF，版本与浏览器行号都基于该文本。
        text = path.read_text(encoding="utf-8")
        documents.append({
            "id": path.stem, "name": path.name, "path": relative,
            "title": text.partition("\n")[0].removeprefix("# ").strip(), "text": text,
            "version": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        })
    return documents


def _source_lines(documents: list[dict]) -> dict[tuple[str, int], tuple[str, str]]:
    lines = {}
    for doc in documents:
        section = doc["title"]
        for number, text in enumerate(doc["text"].split("\n"), 1):
            heading = re.match(r"^#{1,6}\s+(.+)$", text)
            if heading:
                section = heading[1].strip()
                if section == "原始资料":
                    break  # 链接标题不能证明笔记中未陈述的事实。
            lines[doc["id"], number] = (text, section)
    return lines


def _fields(record, expected: set[str], where: str) -> None:
    if not isinstance(record, dict) or record.keys() != expected:
        raise ValueError(f"{where} 字段不符，应为 {sorted(expected)}")


def _text(value, limit: int, where: str) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f"{where} 须为 1 到 {limit} 字符的非空文本。")
    return value


def validate_graph(graph: dict, documents: list[dict], *, require_coverage: bool = True) -> None:
    """校验结构、版本和引文位置。语义仍须审核，候选片段可关闭全图覆盖检查。"""
    _fields(graph, {"versions", "nodes", "edges"}, "图谱")
    if graph["versions"] != {doc["id"]: doc["version"] for doc in documents}:
        raise ValueError("图谱与公开笔记版本不一致，请重新核对变动资料的节点和关系。")
    nodes, edges = graph["nodes"], graph["edges"]
    if not isinstance(nodes, list) or not isinstance(edges, list) or len(nodes) > 300:
        raise ValueError("nodes 和 edges 必须为数组，节点上限为 300。")
    lines = _source_lines(documents)

    def check_evidence(record: dict, where: str) -> set[str]:
        _text(record["description"], 500, f"{where}.description")
        evidence = record["evidence"]
        if not isinstance(evidence, list) or not evidence:
            raise ValueError(f"{where} 缺少原文依据。")
        sources = set()
        for item in evidence:
            _fields(item, {"doc", "line", "quote"}, f"{where}.evidence")
            doc = _text(item["doc"], 128, f"{where}.doc")
            number = item["line"]
            quote = _text(item["quote"], 800, f"{where}.quote")
            if type(number) is not int or quote not in lines.get((doc, number), ("", ""))[0]:
                raise ValueError(f"{where} 引句与 {doc} 第 {number} 行不符，或不是可引用的正文。")
            sources.add(doc)
        return sources

    node_docs, labels = {}, set()
    for index, node in enumerate(nodes):
        where = f"nodes[{index}]"
        _fields(node, {"id", "label", "type", "aliases", "description", "evidence"}, where)
        key = _text(node["id"], 64, f"{where}.id")
        label = "".join(_text(node["label"], 48, f"{where}.label").casefold().split())
        if not re.fullmatch("[a-z][a-z0-9-]*", key) or key in node_docs or label in labels:
            raise ValueError(f"{where} 节点编号无效或重复，或名称重复：{key}")
        if node["type"] not in NODE_TYPES or not isinstance(node["aliases"], list):
            raise ValueError(f"{where} 节点类型或别名数组无效。")
        for alias in node["aliases"]:
            _text(alias, 100, f"{where}.aliases")
        node_docs[key] = check_evidence(node, where)
        labels.add(label)

    triples, connected, cited = set(), set(), set()
    for index, edge in enumerate(edges):
        where = f"edges[{index}]"
        _fields(edge, {"source", "target", "relation", "description", "evidence"}, where)
        source = _text(edge["source"], 64, f"{where}.source")
        target = _text(edge["target"], 64, f"{where}.target")
        relation = _text(edge["relation"], 24, f"{where}.relation")
        if source == target or source not in node_docs or target not in node_docs:
            raise ValueError(f"{where} 关系端点不存在或相同：{source} → {target}")
        triple = (source, target, relation)
        if triple in triples:
            raise ValueError(f"{where} 重复关系：{triple}")
        # 跨文档连线须保留两端各自的依据，防止筛选某篇笔记后显示无关的关系。
        sources = check_evidence(edge, where)
        left, right = node_docs[source], node_docs[target]
        if sources - (left | right) or sources.isdisjoint(left) or sources.isdisjoint(right):
            raise ValueError(f"{where} 关系出处与节点出处不匹配：{source} → {target}")
        triples.add(triple)
        connected.update((source, target))
        cited.update(sources)

    if require_coverage:
        if missing := graph["versions"].keys() - cited:
            raise ValueError(f"下列笔记没有关系证据：{sorted(missing)}")
        if isolated := node_docs.keys() - connected:
            raise ValueError(f"下列节点没有关系：{sorted(isolated)}")


def graph_payload() -> dict:
    """只发布已复核的固定数据，章节标题从校验过的文档逐行派生。"""
    graph = json.loads(GRAPH_PATH.read_text(encoding="utf-8"))
    documents = public_documents()
    validate_graph(graph, documents)
    lines = _source_lines(documents)
    for record in graph["nodes"] + graph["edges"]:
        for item in record["evidence"]:
            item["section"] = lines[item["doc"], item["line"]][1]
    return {"documents": documents, **graph}
