# StudyLens

StudyLens 帮你从笔记中找到证据、梳理知识关系、核对模型回答。**查笔记**支持临时查询 TXT 和 Markdown。**通信实验助手**提供通信资料库和实验问答。**AI 知识图谱**把概念、关系和原文连在一起。**问答体检台**可以逐题对比两种检索策略。

[查笔记](https://wcz2544.github.io/StudyLens/) · [通信实验助手](https://wcz2544.github.io/StudyLens/assistant.html) · [AI 知识图谱](https://wcz2544.github.io/StudyLens/graph.html) · [问答体检台](https://wcz2544.github.io/StudyLens/checkup.html) · [部署与运维](docs/部署与运维.md)

## 用自己的资料生成知识图谱

进入 [AI 知识图谱](https://wcz2544.github.io/StudyLens/graph.html)，选择一种方式开始。

- **文档生成**　拖入 PDF、DOCX、Markdown 或 TXT。点文件名预览解析结果，生成后点知识点或关系，沿着引句回到原文。
- **主题生成**　输入“机器学习的基础概念与常见方法”等主题。模型生成的内容带有 AI 标识，没有文献出处。
- **知识库生成**　从内置笔记、通信与 FPGA 资料、已保存的个人图谱中选择一组文档，重新组织知识点。

每次调用模型前，页面都会显示发送范围和预计请求次数。填写自己的 API Key 并确认后，浏览器才会向选定的服务商发送内容，可能产生费用。个人图谱和原文保存在当前浏览器，可在「我的图谱」重命名或删除。清理网站数据或换设备前，先导出 JSON 备份。

## V2.3 用图谱学习

在 [SCL 译码示例](https://wcz2544.github.io/StudyLens/graph.html#scl) 点「对比」连线，再打开「图谱问答」。它会带上 SC 和 SCL 两个知识点。点「查找依据」可在浏览器里核对图谱引文和正文检索结果，也可以确认后请 AI 作答。

打开「学习路径」，选择起点和目标，在每一步记录「未学习」「学习中」或「已掌握」。AI 可以根据目标调整路径顺序，为每步生成任务和自测题。学习进度存于当前浏览器，个人图谱的 JSON 备份也会保留进度。

## 持续完善一张图谱

打开 [Python 列表示例](https://wcz2544.github.io/StudyLens/graph.html?demo=python)，点「存为我的图谱」。试着选中“栈”，点「新增」添加一个应用案例，再连到“栈”。这些操作无需密钥，也不会改动公开示例。

- **手动编辑**　点知识点或连线就能修改或删除。误操作时可撤销最近一次修改，刷新后仍然有效。
- **更新资料**　文档和知识库图谱可以追加、替换或移除资料。只对新增或替换的文档做抽取，移除时无需调用模型。先看变动清单和引句，再决定是否保存。
- **AI 扩展**　选中一个知识点，确认后只发送这个名称。预览新分支后再合入图谱。紫色虚线表示 AI 扩展的关系，阅读时请自行核实。

## 免密钥探索示例

打开 [SCL 译码](https://wcz2544.github.io/StudyLens/graph.html#scl)，点它和 SC 之间的“对比”，再点“查看原文”。第 9 行会高亮两种算法各自保留多少条路径。想知道怎么测完整帧的延时，可以从 [Polar 译码](https://wcz2544.github.io/StudyLens/graph.html#polar) 沿着连线找到“完成延时”和“AXI4-Stream 握手”。

通信示例覆盖 9 篇笔记、54 个知识点和 67 条关系。也可以从 [Python 列表](https://wcz2544.github.io/StudyLens/graph.html?demo=python) 或 [信息检索](https://wcz2544.github.io/StudyLens/graph.html?demo=retrieval) 开始。支持按文档与类型筛选、搜索别名、拖动、缩放、全屏和导出。[图谱数据与抽取说明](docs/知识图谱.md)

## 用一分钟体验问答体检台

1. 打开 [F08 双证据题](https://wcz2544.github.io/StudyLens/checkup.html#body/F08/all)。同一道题要求解释怎样认定帧尾，以及完整帧延时量到哪里。点任一标准依据可以定位到原文。
2. 在“仅正文”下，整题检索找到了帧尾条件，分问检索还找到了延时终点。切换到“全部段落”，两边都只命中 1 条，但漏掉的恰好相反。
3. 进入 [模型实测](https://wcz2544.github.io/StudyLens/checkup.html#body/C07/model)，核对报告格式更新后引用的通知。可以标记“通过”或“需改进”，点击“导出报告”保存两组证据和自己的判断。

首版共 13 题，11 题有标注原句，另外 2 题观察澄清与拒答。正文组中，A 整题检索找全 8/11 题，B 分问检索找全 9/11 题。5 道真实模型问答供人工复核。访问页面无需密钥。[计分方法与复跑命令](docs/评测说明.md#问答体检台)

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

根据终端显示的地址打开静态预览，选择顶部的“问答体检台”。构建时会重新执行本地检索并附上已保存的模型记录。连接工作区后，通信实验助手可以请模型生成带出处的回答。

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
