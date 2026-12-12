"""对五道公开题执行候选策略的真实问答，保存供人复核的记录。仅显式运行时调用模型。"""
import argparse
import os
from pathlib import Path
import sys
from time import perf_counter
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from scripts.checkup import MODEL_IDS, build_report, model_input_id, timestamp, write_json
from studylens.documents import Chunk
from studylens.llm import ModelConfig, ModelError, generate_answer
from studylens.retrieval import Hit
from studylens.security import validate_model_base_url


def capture(report: dict, config: ModelConfig) -> dict:
    rows = {row["id"]: row for row in report["views"]["body"]["rows"]}
    result = {"run_id": uuid4().hex, "recorded_at": timestamp(), "model": config.model,
              "strategy": "parts", "records": []}
    for key in MODEL_IDS:
        row = rows[key]
        hits = []
        for item in row["b"]["hits"]:
            chunk = Chunk(item["id"], report["sources"][item["source"]]["name"], item["section"],
                          item["start"], item["end"], item["text"])
            hits.append(Hit(chunk, item["score"]))
        record = {"id": key, "input_id": model_input_id(row)}
        started = perf_counter()
        if not hits:
            record.update(status="no_evidence", error="检索为空，未发送模型请求。")
        else:
            try:
                answer = generate_answer(row["question"], hits, config)
                record.update(status="completed", **answer)
            except ModelError as exc:
                # 公共报告只记录客户端归一后的错误，不包含请求头、地址或服务商响应体。
                record.update(status="failed", error=str(exc))
        record["elapsed_ms"] = round((perf_counter() - started) * 1000)
        result["records"].append(record)
        print(f"{key}  {record['status']}  {record['elapsed_ms']} ms", flush=True)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "evaluation/generated/checkup_models.json")
    args = parser.parse_args()
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env")
    config = ModelConfig(*(os.environ.get(name, "").strip()
                           for name in ("LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL")))
    if not all((config.api_key, config.base_url, config.model)):
        parser.error("请配置 LLM_API_KEY、LLM_BASE_URL 和 LLM_MODEL")
    validate_model_base_url(config.base_url)
    result = capture(build_report(), config)
    write_json(args.output, result)
    if any(record["status"] == "failed" for record in result["records"]):
        raise SystemExit("本次包含模型失败记录，已随成功记录一并保存。")


if __name__ == "__main__":
    main()
