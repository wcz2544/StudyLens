"""把 web/ 静态页面组装成可直接发布的站点目录（默认 _site/）。

GitHub Actions 会在部署前执行本脚本；本地预览同样先构建再启动静态服务器：

    python scripts/build_site.py --serve

构建从仓库中的公开资料和评测用例生成 JSON，不执行任何网络请求。
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.checkup import attach_model_run, build_report, write_json
from scripts.knowledge_graph import graph_payload

WEB = ROOT / "web"
SAMPLE_NOTES = ROOT / "data" / "sample_notes"
OPEN_CORPUS = ROOT / "data" / "open_corpus"
PUBLIC_NOTES = ROOT / "data" / "public_notes"
FPGA_NOTES = ROOT / "data" / "fpga_notes"
NOTE_DIRS = (SAMPLE_NOTES, OPEN_CORPUS / "notes", PUBLIC_NOTES)
CASE_SET = ROOT / "evaluation" / "citation_cases.jsonl"
PUBLISHED_CASE_IDS = ("C03", "C05", "C06")
FPGA_CASE_SET = ROOT / "evaluation" / "fpga_cases.jsonl"
REQUIRED = (
    "index.html", "assistant.html", "samples.json", "assistant-cases.json",
    "assets/app.js", "assets/core.js", "assets/model.js", "assets/styles.css",
    "assets/assistant.js", "assets/assistant.css",
    "checkup.html", "checkup.json", "assets/checkup.js", "assets/checkup.css", "assets/source.js",
    "graph.html", "graph.json", "assets/graph.js", "assets/graph-core.js", "assets/graph.css",
    "assets/graph-view.js", "assets/vendor/cytoscape-3.35.1.min.js",
    "assets/graph-home.js", "assets/graph-home.css", "assets/graph-examples.js",
    "assets/graph-generate.js", "assets/graph-store.js", "assets/graph-files.js",
    "assets/graph-update.js", "assets/graph-update.css", "assets/graph-request.js",
    "assets/graph-merge.js", "assets/graph-edit.js", "assets/graph-edit.css",
    "assets/graph-learn.js", "assets/graph-learn.css", "assets/graph-route.js", "assets/graph-qa.js",
    "assets/vendor/document-readers.min.js", "assets/vendor/document-readers-LICENSE.txt",
    "assets/vendor/pdf-6.5.438.min.js", "assets/vendor/pdf.worker-6.5.438.min.js",
    "assets/vendor/pdf-cmaps-6.5.438.zip",
)

# 前三条直接展示，选用内置笔记中有出处的日常问题。
SUGGESTED_QUESTIONS = (
    "复习卡片要写哪些内容？",
    "周报的截止时间是什么时候？",
    "怎样保存这次反馈？",
    "环境信息需要记录哪些内容？",
    "当面答疑在哪间教室？",
    "调度员、值守员和审核员分别负责什么？",
)


def _check_target(output: Path) -> None:
    resolved = output.resolve()
    if resolved == ROOT or resolved == WEB or WEB in resolved.parents or resolved in WEB.parents:
        raise SystemExit(f"拒绝写入 {resolved}：输出目录不能是仓库根目录或 web/ 本身。")


def _read_notes(directory: Path) -> list[dict]:
    if not directory.is_dir():
        raise SystemExit(f"找不到笔记目录：{directory}")
    files = [
        # 按字节读取再解码：避免 Windows 的 read_text 把 CRLF 改成 LF，导致浏览器
        # 分段的字符偏移与 Python 基线不一致。
        {"name": path.name, "text": path.read_bytes().decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")}
        for path in sorted(directory.glob("*.md"))
        if path.name.lower() != "readme.md"
    ]
    if not files:
        raise SystemExit(f"笔记目录为空：{directory}")
    return files


def _corpora_payload() -> dict:
    """网页只提供一套内置语料：示例笔记、虚构语料与公开资料合并成一个索引。"""
    files: list[dict] = []
    for directory in NOTE_DIRS:
        if directory.is_dir():
            files.extend(_read_notes(directory))
    if not files:
        raise SystemExit("内置语料为空，静态版的默认体验会失效。")
    return {
        "generated_from": " + ".join(str(directory.relative_to(ROOT)).replace("\\", "/") for directory in NOTE_DIRS),
        "corpora": [
            {
                "id": "sample_notes",
                "label": "内置示例笔记",
                "description": "项目自带的示例笔记与公开资料：学习方法、检索实验、译码入门、灯塔调度、Rust 与 Python 教程。",
                "questions": list(SUGGESTED_QUESTIONS),
                "files": files,
            }
        ],
    }


def _assistant_cases() -> list[dict]:
    """只发布交互所用的三个教学案例及其资料。"""
    selected = {}
    for line in CASE_SET.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        case = json.loads(line)
        if case["id"] in PUBLISHED_CASE_IDS:
            selected[case["id"]] = {
                key: case[key] for key in (
                    "id", "question", "documents", "expected_action", "expected_evidence", "rubric",
                )
            }
    return [selected[case_id] for case_id in PUBLISHED_CASE_IDS]


def fpga_documents() -> list[dict]:
    """用实际公开笔记索引 FPGA 专题案例，同时保留固定来源编号。"""
    return [{"source_id": Path(note["name"]).stem, **note} for note in _read_notes(FPGA_NOTES)]


def _assistant_payload() -> dict:
    documents = fpga_documents()
    cases = [json.loads(line) for line in FPGA_CASE_SET.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not cases or len({case["id"] for case in cases}) != len(cases):
        raise ValueError("FPGA 评测集为空或题号重复。")
    by_source = {doc["source_id"]: doc["text"] for doc in documents}
    for case in cases:
        if case["document_set"] != "fpga":
            raise ValueError(f'{case["id"]} 未使用 FPGA 资料组。')
        for key in case["expected_evidence"]:
            if not key["quote"] or key["quote"] not in by_source.get(key["source_id"], ""):
                raise ValueError(f'{case["id"]} 的标注引句未出现在 FPGA 原文。')
    polar = next(note for note in _read_notes(SAMPLE_NOTES) if note["name"] == "03_译码入门.md")
    return {"polar": polar, "cases": _assistant_cases(), "fpga": {"documents": documents, "cases": cases}}


def build(output: Path) -> int:
    _check_target(output)
    assistant_payload = _assistant_payload()
    # 先核对公开图谱的文档版本与所有引文，失败时保留上次构建的可用站点。
    graph = graph_payload()
    # 构建只复跑离线检索。真实模型结果来自固定的公开记录，网页与 CI 都不调用模型。
    checkup = build_report()
    attach_model_run(checkup)
    if not (WEB / "index.html").is_file():
        raise SystemExit(f"找不到静态页面入口：{WEB / 'index.html'}")
    if output.exists():
        shutil.rmtree(output)
    shutil.copytree(WEB, output)
    write_json(output / "checkup.json", checkup)
    write_json(output / "graph.json", graph)

    payload = _corpora_payload()
    (output / "samples.json").write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (output / "assistant-cases.json").write_text(
        json.dumps(assistant_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    # 部署产物不经过 Jekyll；保留该标记，便于改用分支发布时行为一致。
    (output / ".nojekyll").write_text("", encoding="utf-8")

    missing = [name for name in REQUIRED if not (output / name).is_file()]
    if missing:
        raise SystemExit(f"构建产物缺少文件：{', '.join(missing)}")

    count = sum(1 for path in output.rglob("*") if path.is_file())
    summary = "、".join(f"{item['label']} {len(item['files'])} 份" for item in payload["corpora"])
    print(f"已生成 {output}：{count} 个文件；{summary}、FPGA 工程笔记 {len(assistant_payload['fpga']['documents'])} 份，"
          f"图谱含 {len(graph['nodes'])} 个节点、{len(graph['edges'])} 条关系。")
    return count


def serve(output: Path, port: int) -> None:
    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(output), **kwargs)

        def log_message(self, format, *args):  # noqa: A002 - 保持父类签名
            sys.stderr.write("%s %s\n" % (self.address_string(), format % args))

    url = f"http://127.0.0.1:{port}/"
    print(f"本地预览：{url}（Ctrl+C 停止）")
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\n已停止本地预览。")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "_site", help="输出目录，默认 _site/")
    parser.add_argument("--serve", action="store_true", help="构建后启动本地静态服务器")
    parser.add_argument("--port", type=int, default=8000, help="本地预览端口，默认 8000")
    args = parser.parse_args()
    build(args.output)
    if args.serve:
        serve(args.output, args.port)


if __name__ == "__main__":
    main()
