"""生成体检台离线报告。默认对比整题检索和分问检索，指定 --base-root 可对比两次提交。"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TOP_K, MIN_SCORE = 3, 0.08
CITATION_IDS = ("C01", "C02", "C03", "C04", "C05", "C06", "C07", "C08")
FPGA_IDS = ("F01", "F03", "F05", "F07", "F08")
MODEL_IDS = ("C01", "C03", "C05", "C06", "C07")
MODEL_ARCHIVE = ROOT / "evaluation/checkup/model_run.json"
LABELS = {"improved": "有改善", "regressed": "有退步", "same": "覆盖持平", "observe": "仅观察"}
VIEWS = {"body": "仅正文", "raw": "全部段落"}


def fingerprint(value) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def selected_cases(filename: str, ids: tuple) -> list[dict]:
    lines = (ROOT / "evaluation" / filename).read_text(encoding="utf-8").splitlines()
    rows = [json.loads(line) for line in lines if line.strip()]
    by_id = {row["id"]: row for row in rows}
    if len(by_id) != len(rows):
        raise ValueError(f"{filename} 中有重复题号")
    return [by_id[key] for key in ids]


def load_suite() -> dict:
    """按原题规定的资料范围建快照。题目和两个检索器共享同一份原文。"""
    sources, cases = {}, []
    fpga_dir = ROOT / "data/fpga_notes"
    fpga = {p.stem: {"name": p.name, "text": p.read_text(encoding="utf-8")}
            for p in sorted(fpga_dir.glob("*.md")) if p.name.lower() != "readme.md"}
    source_sets = {"fpga": fpga}
    citation = selected_cases("citation_cases.jsonl", CITATION_IDS)
    for row in citation:
        docs = {doc["source_id"]: doc for doc in row["documents"]}
        # 更新题先重放资料变化，旧文件与新文件不能同时参与本次检索。
        for op in row["operations"]:
            if op["action"] != "upsert":
                raise ValueError(f"尚未支持该资料操作 {op['action']}")
            docs[op["source_id"]] = op
        source_sets[row["id"]] = docs
    for scope, docs in source_sets.items():
        for key, doc in docs.items():
            sources[f"{scope}/{key}"] = {"name": doc["name"], "text": doc["text"]}

    for row in citation + selected_cases("fpga_cases.jsonl", FPGA_IDS):
        scope = row["id"] if row["id"] in source_sets else "fpga"
        evidence = []
        for label in row["expected_evidence"]:
            source = scope + "/" + label["source_id"]
            text = sources[source]["text"]
            quote = label["quote"]
            if not quote or quote not in text:
                raise ValueError(f"{row['id']} 的标注缺少原文依据")
            start = text[:text.index(quote)].count("\n") + 1
            evidence.append({"source": source, "quote": quote, "start": start,
                             "end": start + quote.count("\n")})
        cases.append({"id": row["id"], "question": row["question"], "scope": scope,
                      "action": row["expected_action"], "rubric": row["rubric"], "evidence": evidence})
    return {"sources": sources, "cases": cases}


def is_body(chunk) -> bool:
    """纯 Markdown 标题和参考链接不参与正文组的索引，两种策略采用同一规则。"""
    return chunk.section != "原始资料" and any(
        line.strip() and not re.match(r"^#+\s", line.strip()) for line in chunk.text.splitlines()
    )


def run_view(suite: dict, strategy: str, retrieve, view: str) -> dict:
    from studylens.documents import load_documents
    from studylens.retrieval import Retriever

    indexes, names, results = {}, {}, {}
    for case in suite["cases"]:
        scope = case["scope"]
        if scope not in indexes:
            docs = {key: doc for key, doc in suite["sources"].items() if key.split("/")[0] == scope}
            names[scope] = {doc["name"]: key for key, doc in docs.items()}
            if len(names[scope]) != len(docs):
                raise ValueError("同一资料范围内存在重名文件")
            files = [(doc["name"], doc["text"].encode("utf-8")) for doc in docs.values()]
            chunks = load_documents(files)
            if view == "body":
                chunks = [chunk for chunk in chunks if is_body(chunk)]
            indexes[scope] = Retriever(chunks)
        queries, hits = retrieve(indexes[scope], case["question"], strategy, TOP_K, MIN_SCORE)
        matches = []
        for hit in hits:
            chunk = hit.chunk
            matches.append({"id": chunk.id, "source": names[scope][chunk.source],
                            "section": chunk.section, "start": chunk.start_line, "end": chunk.end_line,
                            "text": chunk.text, "score": round(hit.score, 6)})
        # 即便未来改变切块编号，原始文件与证据引句仍然可以跨版本判分。
        covered = [any(h["source"] == e["source"] and e["quote"] in h["text"] for h in matches)
                   for e in case["evidence"]]
        results[case["id"]] = {"queries": queries, "hits": matches, "covered": covered}
    return results


def run_variant(suite: dict, strategy: str, engine_root: Path) -> dict:
    # 跨提交一侧在独立进程中执行，模块路径属于被测版本，题目则由调用方提供。
    if sys.path[0] != str(engine_root):
        sys.path.insert(0, str(engine_root))
    if (engine_root / "studylens/checkup_search.py").is_file():
        from studylens.checkup_search import retrieve
    else:
        # 首次引入体检台之前，原检索器接收整题。
        strategy = "whole"

        def retrieve(index, question, strategy, top_k, min_score):
            return [question], index.search(question, top_k, min_score)

    return {"strategy": strategy,
            "results": {key: run_view(suite, strategy, retrieve, key) for key in VIEWS}}


def baseline_process(suite: dict, base: Path) -> dict:
    if not (base / "studylens/retrieval.py").is_file():
        raise ValueError("基准目录缺少 StudyLens 检索代码")
    result = subprocess.run(
        [sys.executable, "-B", "-X", "utf8", str(Path(__file__).resolve()), "--worker", str(base.resolve())],
        input=json.dumps(suite, ensure_ascii=False), text=True, encoding="utf-8", capture_output=True,
    )
    if result.returncode:
        raise RuntimeError("基准检索执行失败\n" + result.stderr)
    return json.loads(result.stdout)


def git_ref(directory: Path) -> str:
    try:
        result = subprocess.run(["git", "-C", str(directory), "rev-parse", "HEAD"],
                                capture_output=True, text=True, check=True)
        return result.stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "工作目录"


def compare(cases: list[dict], a: dict, b: dict) -> dict:
    counts = dict.fromkeys(LABELS, 0)
    rows = []
    for case in cases:
        left, right = a[case["id"]], b[case["id"]]
        delta = sum(right["covered"]) - sum(left["covered"])
        outcome = "same"
        if not case["evidence"]:
            outcome = "observe"
        elif delta != 0:
            outcome = "improved" if delta > 0 else "regressed"
        counts[outcome] += 1
        swapped = outcome == "same" and left["covered"] != right["covered"]
        rows.append({**case, "a": left, "b": right, "outcome": outcome, "swapped": swapped})
    return {"rows": rows, "counts": counts}


def build_report(base: Path | None = None) -> dict:
    suite = load_suite()
    a = baseline_process(suite, base) if base else run_variant(suite, "whole", ROOT)
    b = run_variant(suite, "parts", ROOT)
    ref = git_ref(ROOT)
    views = {key: compare(suite["cases"], a["results"][key], b["results"][key]) for key in VIEWS}
    return {"schema": 1, "generated_at": timestamp(), "dataset": fingerprint(suite),
            "mode": "commits" if base else "strategies", "top_k": TOP_K, "min_score": MIN_SCORE,
            "a": {"strategy": a["strategy"], "ref": git_ref(base) if base else ref},
            "b": {"strategy": b["strategy"], "ref": ref},
            "sources": suite["sources"], "views": views}


def model_input_id(row: dict) -> str:
    # 复核绑定本次的提问、评分依据与送模型的具体片段；不同输入不得沿用旧判断。
    return fingerprint([row["question"], row["rubric"], row["b"]["hits"]])


def attach_model_run(report: dict, archive: Path = MODEL_ARCHIVE) -> None:
    """只在网页构建时附上已审核的公开记录。检索或题目改变时，过期记录退出展示。"""
    run = json.loads(archive.read_text(encoding="utf-8"))
    records = {item["id"]: item for item in run["records"]}
    if set(records) != set(MODEL_IDS) or len(records) != len(run["records"]):
        raise ValueError("实测记录的题号需要与五道公开题一一对应")
    report["model"] = {key: run[key] for key in ("run_id", "recorded_at", "model", "strategy")}
    for view in report["views"].values():
        for row in view["rows"]:
            record = records.get(row["id"])
            if not record:
                continue
            if run["strategy"] != report["b"]["strategy"] or model_input_id(row) != record["input_id"]:
                row["model"] = {"status": "stale"}
                continue
            fields = ["status", "elapsed_ms"]
            if record["status"] == "completed":
                if not set(record["citations"]) <= {h["id"] for h in row["b"]["hits"]}:
                    raise ValueError("实测回答引用了本次检索范围外的资料")
                fields.extend(("answer", "citations", "insufficient"))
            elif record["status"] in {"failed", "no_evidence"}:
                fields.append("error")
            else:
                raise ValueError("不支持的实测记录状态")
            row["model"] = {key: record[key] for key in fields}


def summary(report: dict) -> str:
    strategy = {"whole": "整题检索", "parts": "分问检索"}
    a, b = report["a"], report["b"]
    title = "提交前后对比" if report["mode"] == "commits" else "检索策略对比"
    lines = ["## StudyLens · " + title, "",
             f"A {strategy[a['strategy']]} ({a['ref'][:12]}) → B {strategy[b['strategy']]} ({b['ref'][:12]})",
             "", f"同一资料快照及题集 `{report['dataset'][:12]}`，每题最多 {TOP_K} 段，最低匹配分数 {MIN_SCORE}。",
             "", "按命中的标准引句数判断改善与退步。需澄清和资料不足的题单列观察。"]
    for view, label in VIEWS.items():
        rows = report["views"][view]["rows"]
        lines.extend(["", f"### {label}", "", "| 结果 | 题数 | 题号 |", "|---|---:|---|"])
        for key, outcome in LABELS.items():
            ids = [row["id"] for row in rows if row["outcome"] == key]
            lines.append(f"| {outcome} | {len(ids)} | {', '.join(ids) or '—'} |")
        lines.extend(["", "| 题号 | 问题 | A 命中 | B 命中 | 变化 |", "|---|---|---:|---:|---|"])
        for row in rows:
            n = len(row["evidence"])
            cells = [f"{sum(row[key]['covered'])}/{n}" if n else "观察" for key in ("a", "b")]
            change = "证据互换" if row["swapped"] else LABELS[row["outcome"]]
            question = row["question"].replace("|", "\\|").replace("\n", " ")
            lines.append(f"| {row['id']} | {question} | {cells[0]} | {cells[1]} | {change} |")
    return "\n".join(lines) + "\n"


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "evaluation/generated/checkup.json")
    parser.add_argument("--summary", type=Path, help="写出供 GitHub Actions 展示的 Markdown")
    parser.add_argument("--base-root", type=Path, help="使用另一份 Git 检出作为 A 版本")
    parser.add_argument("--worker", type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        print(json.dumps(run_variant(json.load(sys.stdin), "parts", args.worker), ensure_ascii=False))
        return
    report = build_report(args.base_root)
    write_json(args.output, report)
    markdown = summary(report)
    if args.summary:
        with args.summary.open("a", encoding="utf-8") as stream:
            stream.write(markdown)
    print(markdown)


if __name__ == "__main__":
    main()
