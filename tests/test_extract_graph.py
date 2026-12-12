"""离线模拟结构化抽取。测试不会读取真实密钥或调用模型。"""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import requests

from scripts import extract_graph as graph
from studylens.llm import ModelConfig, ModelError

CONFIG = ModelConfig("mock-secret", "https://api.deepseek.com", "mock-model")


def examples():
    """每篇模拟一条关系，第一篇和最后一篇中的 SCL 使用不同局部编号。"""
    pairs = [
        (9, "SC", "SCL", "对比"), (5, "行为仿真", "RTL", "检查"),
        (5, "TVALID", "TREADY", "共同决定传输"), (9, "持续跨域数据流", "异步 FIFO", "宜使用"),
        (5, "create_clock", "外部主时钟", "描述"), (5, "WNS", "建立时序裕量", "表示最差值"),
        (5, "BRAM", "同步读", "使用"), (5, "ILA", "内部信号", "采集"),
        (13, "SCL", "列表大小", "对比时列出"),
    ]
    results = []
    for i, (doc, (line, a, b, relation)) in enumerate(zip(graph.public_documents(), pairs)):
        evidence = {"line": line, "quote": doc["text"].splitlines()[line - 1]}
        nodes = [{"id": f"term-{i}-{j}", "label": label, "type": "topic",
                  "aliases": [], "description": label, **evidence} for j, label in enumerate((a, b))]
        edge = {"source": nodes[0]["id"], "target": nodes[1]["id"],
                "relation": relation, "description": relation, **evidence}
        results.append({"nodes": nodes, "edges": [edge]})
    return results


def response(data, reason="stop"):
    reply = Mock(status_code=200)
    reply.json.return_value = {"choices": [{"finish_reason": reason,
                                            "message": {"content": json.dumps(data, ensure_ascii=False)}}]}
    return reply


class GraphExtractionTests(unittest.TestCase):
    def test_only_public_body_and_line_numbers_sent_with_mode_budgets(self):
        for mode, limit in graph.LIMITS.items():
            with self.subTest(mode=mode), patch.object(
                requests, "post", side_effect=[response(row) for row in examples()]
            ) as post:
                result, review = graph.extract(CONFIG, mode)
                self.assertEqual(review["mode"], mode)
                self.assertEqual(review["status"], "needs_review")
                for key in ("rejected", "check_edges", "isolated_nodes"):
                    self.assertEqual(review[key], [])
                self.assertEqual((len(result["nodes"]), len(result["edges"])), (17, 9))
                self.assertEqual(len(result["nodes"][1]["evidence"]), 2)
                self.assertEqual(result["edges"][-1]["source"], result["nodes"][1]["id"])
                self.assertEqual(post.call_count, 9)
                total = 0
                for call, doc in zip(post.call_args_list, graph.public_documents()):
                    self.assertFalse(call.kwargs["allow_redirects"])
                    body = call.kwargs["json"]["messages"][1]["content"]
                    self.assertNotIn("https://", body)
                    self.assertNotIn("#", body)
                    self.assertNotIn(CONFIG.api_key, body)
                    payload = json.loads(body)
                    total += payload["limit"]
                    for key, text in payload["lines"].items():
                        self.assertEqual(text, doc["text"].splitlines()[int(key) - 1])
                self.assertEqual(total, limit)

    def test_bad_evidence_unsupported_figures_and_foreign_endpoints_rejected(self):
        rows = examples()
        first = rows[0]
        node, edge = first["nodes"][0], first["edges"][0]
        first["nodes"].extend([{**node, "id": "unknown", "label": "没有出现的术语"},
                               {**node, "id": "bad-type", "type": []}])
        first["edges"] = [{**edge, **bad} for bad in (
            {"line": True}, {"line": 8, "quote": "SCL"}, {"quote": "原文没有这句话"},
            {"description": "SCL 提升 2 dB"}, {"target": "unknown"}, {"target": []},
        )]
        rows[1]["edges"].append({**rows[1]["edges"][0], "source": "term-0-1"})
        with patch.object(graph, "request_graph", side_effect=rows):
            result, review = graph.extract(CONFIG, "standard")
        self.assertEqual(review["status"], "incomplete")
        self.assertEqual(len(review["rejected"]), 9)
        self.assertEqual([item["label"] for item in review["isolated_nodes"]], ["SC"])
        self.assertEqual(len(result["edges"]), 8)
        self.assertNotIn("2 dB", json.dumps(result))

    def test_no_retry_for_network_error_truncation_or_invalid_response(self):
        for failure in (requests.Timeout(CONFIG.api_key), response({}, "length"),
                        response([]), response({"nodes": [], "edges": [CONFIG.api_key]}),
                        Mock(status_code=401)):
            with patch.object(requests, "post", side_effect=[failure]) as post:
                with self.assertRaises(ModelError) as error:
                    graph.extract(CONFIG, "compact")
                self.assertNotIn(CONFIG.api_key, str(error.exception))
                self.assertEqual(post.call_count, 1)
        with patch.object(requests, "post") as post:
            with self.assertRaises(ValueError):
                graph.extract(ModelConfig("dummy", "http://127.0.0.1", "model"), "standard")
            post.assert_not_called()

    def test_cli_writes_candidate_and_review_only(self):
        env = dict(LLM_API_KEY=CONFIG.api_key, LLM_BASE_URL=CONFIG.base_url, LLM_MODEL=CONFIG.model)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            with (patch.object(graph, "OUTPUT", output), patch.dict(os.environ, env, clear=True),
                  patch("dotenv.load_dotenv"), patch("sys.argv", ["extract_graph.py"]),
                  patch.object(graph, "request_graph", side_effect=examples())):
                graph.main()
            self.assertEqual({p.name for p in output.iterdir()}, {"graph_candidate.json", "graph_review.json"})
            data = json.loads((output / "graph_candidate.json").read_text(encoding="utf-8"))
            self.assertNotIn(CONFIG.api_key, json.dumps(data))
            graph.validate_graph(data, graph.public_documents())

    def test_review_only_flags_missing_term_keeps_rejections_and_candidate(self):
        with patch.object(graph, "request_graph", side_effect=examples()):
            data, _ = graph.extract(CONFIG, "compact")
        # 名称 SC 不能因引句中存在 SCL 而视为显式出现。
        data["edges"][0]["evidence"][0]["quote"] = "SCL 在译码过程中最多保留 L 条候选路径。"
        original = {"mode": "compact", "rejected": [{"reason": "抽取时的拦截记录"}], "reason": "旧警告"}
        with (tempfile.TemporaryDirectory() as directory, patch.object(graph, "OUTPUT", Path(directory)),
              patch("dotenv.load_dotenv") as dotenv, patch.object(requests, "post") as post,
              patch("sys.argv", ["extract_graph.py", "--review-only"])):
            candidate = graph.OUTPUT / "graph_candidate.json"
            review = graph.OUTPUT / "graph_review.json"
            graph.write_json(candidate, data)
            graph.write_json(review, original)
            before = candidate.read_bytes()
            graph.main()
            result = json.loads(review.read_text(encoding="utf-8"))
            self.assertEqual(candidate.read_bytes(), before)
            self.assertEqual(result["rejected"], original["rejected"])
            self.assertEqual(result["mode"], original["mode"])
            self.assertEqual(result["status"], "needs_review")
            self.assertNotIn("reason", result)
            self.assertEqual(len(result["check_edges"]), 1)
            check = result["check_edges"][0]
            self.assertEqual(check["index"], 1)
            self.assertEqual(check["check_quotes"][0]["missing"], ["SC"])
            self.assertEqual(check["check_quotes"][0]["line"], 9)
            # 离线重查也必须阻止篡改引文，不能破坏上次审核清单。
            data["edges"][0]["evidence"][0]["line"] = 8
            graph.write_json(candidate, data)
            with self.assertRaisesRegex(SystemExit, "引句"):
                graph.main()
            self.assertEqual(json.loads(review.read_text(encoding="utf-8")), result)
            dotenv.assert_not_called()
            post.assert_not_called()


if __name__ == "__main__":
    unittest.main()
