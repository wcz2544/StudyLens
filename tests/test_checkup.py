"""对比报告的计分、历史结果绑定和模型异常。所有测试都离线执行。"""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import checkup, checkup_models
from studylens.llm import ModelConfig, ModelError


class CheckupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = checkup.build_report()

    def test_compare_scores_evidence_not_hit_count(self):
        cases = [{"id": "pair", "evidence": ["a", "b"]}, {"id": "unknown", "evidence": []}]
        for before, after, label, swap in [
            ([True, False], [True, True], "improved", False),
            ([True, True], [False, True], "regressed", False),
            ([True, False], [False, True], "same", True),
            ([False, False], [False, False], "same", False),
        ]:
            with self.subTest(label=label, swap=swap):
                a = {"pair": {"covered": before}, "unknown": {"covered": []}}
                b = {"pair": {"covered": after}, "unknown": {"covered": []}}
                view = checkup.compare(cases, a, b)
                self.assertEqual(view["counts"][label], 1)
                self.assertEqual(view["counts"]["observe"], 1)
                self.assertEqual(view["rows"][0]["swapped"], swap)

    def test_common_sources_update_and_line_anchors(self):
        report = self.report
        self.assertNotIn("PDF", report["sources"]["C07/notice"]["text"])
        self.assertIn("Markdown", report["sources"]["C07/notice"]["text"])
        for name, view in report["views"].items():
            self.assertEqual(len(view["rows"]), 13)
            self.assertEqual(view["counts"]["observe"], 2)
            for row in view["rows"]:
                for label in row["evidence"]:
                    text = report["sources"][label["source"]]["text"]
                    lines = text.splitlines()[label["start"] - 1:label["end"]]
                    self.assertIn(label["quote"], "\n".join(lines))
                for side in ("a", "b"):
                    hits = row[side]["hits"]
                    self.assertLessEqual(len(hits), report["top_k"])
                    self.assertEqual(len(hits), len({h["id"] for h in hits}))
                    for hit in hits:
                        self.assertEqual(hit["source"].split("/")[0], row["scope"])
                        if name == "body":
                            self.assertNotEqual(hit["section"], "原始资料")
                            self.assertTrue(any(line.strip() and not line.startswith("#")
                                                for line in hit["text"].splitlines()))

    def test_split_compound_question_and_keep_frozen_evidence(self):
        rows = {row["id"]: row for row in self.report["views"]["body"]["rows"]}
        self.assertEqual(len(rows["F08"]["a"]["queries"]), 1)
        self.assertEqual(len(rows["F08"]["b"]["queries"]), 2)
        self.assertEqual(rows["F08"]["b"]["covered"], [True, True])
        self.assertEqual(rows["C01"]["a"], rows["C01"]["b"])

    def test_old_model_answers_expire_when_input_changes(self):
        report = deepcopy(self.report)
        row = report["views"]["body"]["rows"][0]
        row["question"] += "不同的问题"
        checkup.attach_model_run(report)
        self.assertEqual(row["model"], {"status": "stale"})
        self.assertEqual(report["views"]["raw"]["rows"][0]["model"]["status"], "completed")

    def test_model_failure_is_distinct_from_empty_search(self):
        report = deepcopy(self.report)
        report["views"]["body"]["rows"][0]["b"]["hits"] = []
        config = ModelConfig("dummy", "https://api.deepseek.com", "test-model")
        with patch("scripts.checkup_models.generate_answer", side_effect=ModelError("测试超时")) as fake:
            archive = checkup_models.capture(report, config)
        self.assertEqual(fake.call_count, 4)
        self.assertNotIn("dummy", json.dumps(archive))
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "run.json"
            checkup.write_json(path, archive)
            checkup.attach_model_run(report, path)
        models = [r["model"] for r in report["views"]["body"]["rows"] if "model" in r]
        self.assertEqual(models[0]["status"], "no_evidence")
        self.assertEqual([m["status"] for m in models[1:]], ["failed"] * 4)
        self.assertNotIn("answer", models[1])

    def test_old_checkout_isolated_from_current_imports(self):
        # 即使主进程已经导入新版检索器，子进程也必须执行基准目录中的文件。
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            package = base / "studylens"
            package.mkdir()
            (package / "__init__.py").write_text("", encoding="utf-8")
            (package / "documents.py").write_text(
                "def load_documents(files):\n    return []\n", encoding="utf-8")
            (package / "retrieval.py").write_text(
                "class Retriever:\n    def __init__(self, chunks): pass\n"
                "    def search(self, question, k, threshold): return []\n", encoding="utf-8")
            baseline = checkup.baseline_process(checkup.load_suite(), base)
        self.assertEqual(baseline["strategy"], "whole")
        self.assertEqual(baseline["results"]["body"]["C01"]["hits"], [])
        self.assertEqual(baseline["results"]["raw"]["F08"]["covered"], [False, False])


if __name__ == "__main__":
    unittest.main()
