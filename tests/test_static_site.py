"""静态站构建脚本的离线测试：内置语料、产物完整性与路径保护。"""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "build_site.py"


def load_build_site():
    spec = importlib.util.spec_from_file_location("build_site", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class BuildSiteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.build_site = load_build_site()

    def test_payload_merges_every_bundled_source(self):
        payload = self.build_site._corpora_payload()
        self.assertEqual(len(payload["corpora"]), 1, "网页只保留一个内置入口")
        corpus = payload["corpora"][0]
        self.assertEqual(corpus["label"], "内置示例笔记")
        self.assertEqual(len(corpus["files"]), 13)
        names = {file["name"] for file in corpus["files"]}
        for expected in ("01_学习方法.md", "01_术语与角色.md", "01_Rust_所有权.md", "05_Python_控制流.md"):
            self.assertIn(expected, names)
        self.assertTrue(corpus["questions"])
        self.assertEqual(len(corpus["questions"]), len(set(corpus["questions"])))

    def test_build_writes_deployable_site(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "site"
            self.build_site.build(output)
            for name in self.build_site.REQUIRED:
                self.assertTrue((output / name).is_file(), name)
            self.assertTrue((output / ".nojekyll").is_file())
            samples = json.loads((output / "samples.json").read_text(encoding="utf-8"))
            self.assertEqual([item["id"] for item in samples["corpora"]], ["sample_notes"])
            published = samples["corpora"][0]
            self.assertEqual(len(published["files"]), 13)
            fixtures = json.loads((output / "assistant-cases.json").read_text(encoding="utf-8"))
            self.assertEqual(fixtures["polar"]["name"], "03_译码入门.md")
            self.assertEqual([item["id"] for item in fixtures["cases"]], ["C03", "C05", "C06"])
            self.assertTrue(all(item["documents"] for item in fixtures["cases"]))
            fpga = fixtures["fpga"]
            self.assertEqual(len(fpga["documents"]), 8)
            self.assertEqual(len(fpga["cases"]), 10)
            notes = {doc["source_id"]: doc["text"] for doc in fpga["documents"]}
            for case in fpga["cases"]:
                self.assertEqual(case["document_set"], "fpga")
                for evidence in case["expected_evidence"]:
                    self.assertIn(evidence["quote"], notes[evidence["source_id"]])
            # 构建输出只含网页、资源和指定的公开数据。
            self.assertFalse((output / "notes").exists())
            self.assertFalse(any(output.rglob("*.py")))

    def test_notes_normalise_line_endings(self):
        """Windows 检出是 CRLF、CI 是 LF，必须归一到同一种换行，分段才可跨平台复现。"""
        with tempfile.TemporaryDirectory() as directory:
            (Path(directory) / "笔记.md").write_bytes("# 标题\r\n正文\r\n".encode("utf-8"))
            (Path(directory) / "README.md").write_bytes(b"# readme\r\n")
            files = self.build_site._read_notes(Path(directory))
            self.assertEqual([file["name"] for file in files], ["笔记.md"])
            self.assertNotIn("\r", files[0]["text"])
            self.assertEqual(files[0]["text"], "# 标题\n正文\n")

    def test_refuses_to_overwrite_repository_or_web_sources(self):
        for target in (ROOT, ROOT / "web"):
            with self.assertRaises(SystemExit):
                self.build_site._check_target(target)
        self.assertTrue((ROOT / "web" / "index.html").is_file(), "拒绝写入时不能破坏源文件")


if __name__ == "__main__":
    unittest.main()