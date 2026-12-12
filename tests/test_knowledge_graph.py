"""图谱发布检查只使用公开笔记与本地 JSON。"""
import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import build_site
from scripts.knowledge_graph import graph_payload, public_documents, validate_graph


class KnowledgeGraphTests(unittest.TestCase):
    def setUp(self):
        self.docs = public_documents()
        # 最小候选测试增量验证，不依赖完整图谱中的节点顺序。
        self.proof = {"doc": "03_译码入门", "line": 9, "quote": "SCL 在译码过程中最多保留 L 条候选路径"}
        self.nodes = [
            {"id": "scl", "type": "method", "label": "SCL 译码", "aliases": ["SCL"],
             "description": "逐次消除列表译码。", "evidence": [self.proof]},
            {"id": "list", "type": "parameter", "label": "列表大小", "aliases": ["L"],
             "description": "候选路径数量的上限。", "evidence": [self.proof]},
        ]
        self.edge = {"source": "scl", "target": "list", "relation": "受限于",
                     "description": "最多保留 L 条候选路径。", "evidence": [self.proof]}
        self.graph = {"versions": {doc["id"]: doc["version"] for doc in self.docs},
                      "nodes": self.nodes, "edges": [self.edge]}

    def test_published_graph_has_verifiable_sections_and_covers_every_note(self):
        published = graph_payload()
        docs = {doc["id"]: doc for doc in published["documents"]}
        self.assertEqual(len(docs), 9)
        self.assertEqual(published["documents"], self.docs)
        for doc in docs.values():
            self.assertNotIn("\r", doc["text"])
            self.assertEqual(hashlib.sha256(doc["text"].encode("utf-8")).hexdigest(), doc["version"])
        self.assertEqual({ref["doc"] for edge in published["edges"] for ref in edge["evidence"]}, set(docs))
        for record in published["nodes"] + published["edges"]:
            for ref in record["evidence"]:
                lines = docs[ref["doc"]]["text"].splitlines()
                self.assertIn(ref["quote"], lines[ref["line"] - 1])
                heading = next(line for line in reversed(lines[:ref["line"]]) if line.startswith("#"))
                self.assertEqual(ref["section"], heading.lstrip("# ").strip())

    def test_candidate_can_be_partial_but_cannot_be_published(self):
        validate_graph(self.graph, self.docs, require_coverage=False)
        with self.assertRaisesRegex(ValueError, "没有关系证据"):
            validate_graph(self.graph, self.docs)
        # 只有一个节点、没有边的增量也必须检查文档版本。
        self.graph.update(edges=[], nodes=self.nodes[:1])
        validate_graph(self.graph, self.docs, require_coverage=False)
        self.graph["versions"]["03_译码入门"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "版本"):
            validate_graph(self.graph, self.docs, require_coverage=False)

    def test_rejects_bad_evidence_on_nodes_and_edges(self):
        for changed in ({"quote": "SCL 可以提升 2 dB"}, {"line": 8}, {"line": True},
                        {"doc": "private"}, {"quote": " "}, {"line": 0}, {"line": -1},
                        {"doc": "01_vivado_flow", "line": 17, "quote": "UG900"}):
            for record in (self.nodes[0], self.edge):
                with self.subTest(changed=changed, record=record):
                    with patch.dict(record, evidence=[{**self.proof, **changed}]), self.assertRaises(ValueError):
                        validate_graph(self.graph, self.docs, require_coverage=False)
        with patch.dict(self.edge, evidence=[]), self.assertRaisesRegex(ValueError, "原文依据"):
            validate_graph(self.graph, self.docs, require_coverage=False)

    def test_cross_document_evidence_must_cover_both_endpoints(self):
        other = {"doc": "08_polar_measurement", "line": 13, "quote": "SCL 列表大小"}
        self.nodes[1]["evidence"] = [other]
        with self.assertRaisesRegex(ValueError, "出处不匹配"):
            validate_graph(self.graph, self.docs, require_coverage=False)
        self.edge["evidence"].append(other)
        validate_graph(self.graph, self.docs, require_coverage=False)

    def test_rejects_ambiguous_or_invalid_records(self):
        for changed in ({"id": "list"}, {"id": "bad id"}, {"label": "列表 大小"}, {"type": "unknown"},
                        {"aliases": "SCL"}, {"description": ""}, {"other": "unpublished"}):
            with self.subTest(changed=changed), patch.dict(self.nodes[0], changed), self.assertRaises(ValueError):
                validate_graph(self.graph, self.docs, require_coverage=False)
        for changed in ({"source": "unknown"}, {"target": "scl"}, {"relation": "x" * 25}):
            with self.subTest(changed=changed), patch.dict(self.edge, changed), self.assertRaises(ValueError):
                validate_graph(self.graph, self.docs, require_coverage=False)
        self.graph["edges"].append(self.edge.copy())
        with self.assertRaisesRegex(ValueError, "重复关系"):
            validate_graph(self.graph, self.docs, require_coverage=False)

    def test_failed_validation_preserves_existing_site(self):
        with tempfile.TemporaryDirectory() as directory:
            previous = Path(directory) / "index.html"
            previous.write_text("上次构建", encoding="utf-8")
            with patch.object(build_site, "graph_payload", side_effect=ValueError("引用失效")):
                with self.assertRaisesRegex(ValueError, "引用失效"):
                    build_site.build(previous.parent)
            self.assertEqual(previous.read_text(encoding="utf-8"), "上次构建")


if __name__ == "__main__":
    unittest.main()
