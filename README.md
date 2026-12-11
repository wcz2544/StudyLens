# StudyLens

StudyLens 有两个独立入口。**查笔记**适合临时查找 TXT 或 Markdown 中的相关段落。**通信实验助手**适合查询长期维护的实验知识库，并核对回答引用，也可以试用示例资料、检索对比和评测案例。

[在线体验](https://wcz2544.github.io/StudyLens/) · [自建评测集](#自建评测集) · [部署与运维](docs/部署与运维.md)

## 试一下

打开在线版，保留 **内置示例**，输入「SC 和 SCL 译码有什么区别？」然后点 **检索原文**。在结果里展开 `03_译码入门.md`，就能看到对应的译码说明。这个过程不需要 API Key。

改用 **我的笔记** 可以检索自己的文件。原文检索在浏览器里完成。开启 AI 问答并同意发送资料后，浏览器会把问题和检索到的片段发给配置的模型服务商。

在 **通信实验助手 → 资料库** 里选择 **FPGA 工程笔记**，可阅读 Vivado 流程、AXI4-Stream、CDC、XDC、时序、资源推断、ILA 和 Polar 译码性能测量 8 篇笔记。每篇保留官方参考链接。**评测案例** 里的 10 道 FPGA 题直接查询这组资料。[FPGA 笔记](data/fpga_notes/) · [FPGA 题集](evaluation/fpga_cases.jsonl)

## 自建评测集

我给 StudyLens 做了两类评测：一类测网页能不能找到原文，另一类测引用与问答在容易出错的情况下该怎么处理。题目、资料和预期出处都在仓库里。

**网页检索有 97 道题。** 题目来自[项目笔记（30 题）](evaluation/questions.csv)、[虚构课程（36 题）](data/open_corpus/questions.csv)和[公开文档（31 题）](evaluation/public_notes_questions.csv)。复跑时把 13 份资料放进同一个索引，和在线版的内置示例使用同一份资料。取前 3 个匹配段落，最低匹配分数为 0.08。[基线记录](evaluation/bundled_baseline.json)

- 单段题 **55/56** 找到了指定章节。
- 多段题 **23/24** 找全了指定章节。
- 无答案题 **3/17** 没返回任何段落。其余题仍可能匹配到相似文字。

**引用专项有 8 道题。** [题集](evaluation/citation_cases.jsonl)逐题给出原文、参考引句和评分要点，覆盖相似资料、跨文档取证、表格、歧义、缺证、版本更新和跨语言检索。相同参数下，6 道有答案题有 **5 道找全证据**。漏掉的那题询问中文的线下答疑地点。检索只返回了中文线上通知，漏掉了写有房间号的英文原文。另有 [18 道 RAG 开发题](evaluation/rag_cases.jsonl)，按各自口径评分。

这些分数来自离线检索。真实模型的回答准确率、引用支持率和拒答表现需要另跑问答并人工评分。[评测说明](docs/评测说明.md)

## 本地运行

在仓库根目录执行。下面以 Windows PowerShell 和 Python 3.10 或 3.11 为例。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe scripts\build_site.py --serve
```

终端显示的静态预览包含两个入口。查笔记、评测和通信资料检索可直接使用。连接工作区后，通信实验助手可以请模型生成带出处的回答。

### 接入实验知识库

在已有 RAG 运行环境和 `.env.rag` 的情况下，在仓库根目录运行下列命令。先结束占用该端口的静态预览，或给 API 选一个可用端口。

```powershell
.\.venv\Scripts\python.exe -B scripts\build_site.py
.\.venv\Scripts\python.exe -B -m uvicorn studylens.api:app --env-file .env.rag --host 127.0.0.1 --port 8000 --workers 1 --no-access-log --limit-concurrency 16
```

在浏览器访问 `http://127.0.0.1:8000/assistant.html`，输入只读访问凭据并连接资料库。先通过管理入口导入可用于实验问答的资料。[知识库配置与部署](docs/部署与运维.md)

### 使用 Streamlit

要管理持久知识库或使用 PDF、Word、图片解析，可运行 Streamlit。图片和扫描 PDF 需要 [Tesseract](docs/部署与运维.md)。

```powershell
.\.venv\Scripts\python.exe -m streamlit run app.py
```

也可以打开 [Streamlit 演示](https://studylens-mqwruhmf4vdeystbecevds.streamlit.app/)。如需保存和更新知识库，按部署文档连接 FastAPI、Milvus 和模型服务。这个模式会合并 BM25 与向量检索，再重排候选段落，最后用原文校验回答中的引句。当前部署按单工作区运行。[部署与运维](docs/部署与运维.md) · [项目流程讲解](docs/项目流程讲解_非技术版.md)

## 复跑评测

用上面的 Python 环境，在仓库根目录运行。两条命令都不调用模型，输出文件放在 `evaluation/generated/`。

```powershell
.\.venv\Scripts\python.exe -B scripts/evaluate_bundled.py --check-baseline evaluation/bundled_baseline.json
.\.venv\Scripts\python.exe -B evaluate_rag.py --backend baseline --cases evaluation/citation_cases.jsonl --top-k 3 --output evaluation/generated/citation_eval.json
```

GitHub Pages 发布前会复查 97 题基线和浏览器端检索一致性。引用专项可用第二条命令单独运行。[发布流水线](https://github.com/wcz2544/StudyLens/actions/workflows/pages.yml) · [验证记录](docs/升级验证记录.md)

反馈问题时，给出复现步骤和实际结果即可。私密原文和 API Key 请留在本地。
