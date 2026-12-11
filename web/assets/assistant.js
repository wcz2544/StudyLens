import {loadDocuments, Retriever, splitLinesKeepEnds} from "./core.js";

const byId = (id) => document.getElementById(id);
const docs = new Map();
const scopes = new Map();
const indexes = new Map();
let cases = [];
let session = null;
let serviceAvailable = false;
let localReady = false;
let pendingModelQuery = null;
const visibleScopes = ["communication", "fpga", "polar"];
const threshold = 0.08;
const actionNames = {answer: "给出带来源的回答", clarify: "先澄清问题", refuse: "说明证据不足"};

function el(tag, classes = "", content = null) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (content !== null) node.textContent = content;
  return node;
}

function button(label, classes, handler) {
  const node = el("button", classes, label);
  node.type = "button";
  node.addEventListener("click", handler);
  return node;
}

function badge(text, tone = "") {
  return el("span", "badge " + tone, text);
}

function fillScope(id, selected) {
  const field = byId(id);
  for (const scopeId of visibleScopes) {
    field.add(new Option(scopes.get(scopeId).label, scopeId));
  }
  field.value = selected;
}

function openPanel(name) {
  document.querySelectorAll("[data-view]").forEach((node) => {
    node.hidden = node.id !== "panel-" + name;
  });
  document.querySelectorAll("[data-panel]").forEach((node) => {
    if (node.dataset.panel === name) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  });
}

// 各范围分别建立索引。同一个范围首次检索后复用，切换范围不会沿用其他范围的词权重。
function getIndex(scopeId) {
  if (indexes.has(scopeId)) return indexes.get(scopeId);
  const scope = scopes.get(scopeId);
  const encoder = new TextEncoder();
  const scopeDocs = scope.docs.map((id) => docs.get(id));
  const chunks = loadDocuments(scopeDocs.map((doc) => ({name: doc.name, bytes: encoder.encode(doc.text)})));
  const index = {retriever: new Retriever(chunks), scopeDocs};
  indexes.set(scopeId, index);
  return index;
}

function search(question, scopeId, limit) {
  const {retriever, scopeDocs} = getIndex(scopeId);
  return retriever.search(question, limit, threshold).map((hit) => {
    const ordinal = Number(hit.chunk.id.split('-')[0].slice(1));
    return {...hit, doc: scopeDocs[ordinal - 1]};
  });
}

function openDocument(doc, chunk) {
  const dialog = byId("document-dialog");
  byId("document-title").textContent = doc.name;
  const location = chunk ? " · 定位到第 " + chunk.startLine + "–" + chunk.endLine + " 行" : "";
  byId("document-meta").textContent = doc.path + location;
  const lines = splitLinesKeepEnds(doc.text);
  const list = byId("document-lines");
  list.replaceChildren(...lines.map((text, index) => {
    const number = index + 1;
    const focused = chunk && number >= chunk.startLine && number <= chunk.endLine;
    const node = el("li", focused ? "line focused" : "line");
    const lineNumber = el("span", "ln", number);
    lineNumber.setAttribute("aria-hidden", "true");
    const line = text.replace(/\n$/, "");
    const contents = el("span");
    const reference = /^- \[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/.exec(line);
    if (reference && doc.origin === "FPGA 工程笔记") {
      const link = el("a", "", reference[1]);
      link.href = reference[2];
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      contents.append("- ", link);
    } else {
      contents.textContent = line;
    }
    node.append(lineNumber, contents);
    return node;
  }));
  dialog.showModal();
  dialog.scrollTop = 0;
  if (chunk) list.querySelector(".focused")?.scrollIntoView({block: "center"});
}

function empty(message) {
  return el("div", "empty", message);
}

function resultsList(hits, prefix = "") {
  const list = el("div", "sources");
  if (!hits.length) {
    list.append(empty("没有找到匹配段落。可以试试术语全称、文件里的关键词或切换资料范围。"));
    return list;
  }
  hits.forEach(({doc, chunk, score}, index) => {
    const item = el("details", "hit");
    item.open = index === 0;
    const title = el("summary", "", (index + 1) + ". " + doc.name);
    title.append(el("span", "score", score.toFixed(3)));
    title.append(el("span", "meta", chunk.section + " · " + chunk.startLine + "–" + chunk.endLine + " 行"));
    const body = el("div", "hit-body");
    body.append(el("p", "", chunk.text.trim()));
    const sourceButton = button("查看原文", "subtle compact", () => openDocument(doc, chunk));
    sourceButton.setAttribute("aria-label", prefix + "查看原文 " + doc.name + " 第 " + chunk.startLine + " 行");
    body.append(sourceButton);
    item.append(title, body);
    list.append(item);
  });
  return list;
}

function renderLibrary() {
  const key = byId("library-scope").value;
  const records = scopes.get(key).docs.map((id) => docs.get(id));
  byId("library-list").replaceChildren(...records.map((doc) => {
    const card = el("article", "card file");
    const title = doc.text.match(/^#\s+(.+)$/m)?.[1] || doc.name;
    card.append(el("h3", "", title), el("p", "meta", doc.name + " · " + doc.origin));
    card.append(button("打开原文", "subtle", () => openDocument(doc)));
    return card;
  }));
}

function renderComparison() {
  const target = byId("compare-result");
  const query = byId("compare-query").value.trim();
  if (!query) {
    target.replaceChildren(empty("请先输入对比问题。"));
    return;
  }
  const limit = Number(byId("compare-k").value);
  const variants = [byId("compare-a").value, byId("compare-b").value];
  const columns = variants.map((scope, index) => {
    const label = index === 0 ? "左侧" : "右侧";
    const hits = search(query, scope, limit);
    const card = el("article", "card");
    const title = el("div", "row");
    title.append(el("h2", "", scopes.get(scope).label), badge(label));
    const hint = el("p", "hint", getIndex(scope).scopeDocs.length + " 份资料 · 命中 " + hits.length + " 条");
    card.append(title, hint, resultsList(hits, label));
    return card;
  });
  target.replaceChildren(...columns);
}


const caseNames = {
  C03: ["跨文件找条件", "实验 A / B 教学资料"],
  C05: ["遇到歧义", "上限设置教学资料"],
  C06: ["缺少实测数据", "丢包复测教学资料"],
};

function initExamples({polar: polarNote, cases: fixtures, fpga}) {
  const polar = "polar:" + polarNote.name;
  docs.set(polar, {...polarNote, id: polar, path: polarNote.name, origin: "Polar 译码笔记"});
  scopes.set("polar", {label: "Polar 译码笔记", docs: [polar]});
  cases = [{
    scope: "polar", title: "查译码概念", question: "SC 和 SCL 译码有什么区别？",
    action: "answer", reference: "SC 逐次判决，保留一条判决路径。SCL 在译码过程中最多保留 L 条候选路径。",
    evidence: ["SC 是 successive cancellation", "最多保留 L 条候选路径"].map((quote) => ({id: polar, quote})),
  }];

  for (const fixture of fixtures) {
    const [title, label] = caseNames[fixture.id];
    const sourceIds = [];
    for (const source of fixture.documents) {
      const id = fixture.id + ":" + source.source_id;
      docs.set(id, {...source, id, path: "引用评测题集 · " + fixture.id, origin: "评测教学样例"});
      sourceIds.push(id);
    }
    scopes.set(fixture.id, {label, docs: sourceIds});
    cases.push({
      scope: fixture.id, title, question: fixture.question, action: fixture.expected_action,
      reference: fixture.rubric, evidence: fixture.expected_evidence.map((key) => ({
        id: fixture.id + ":" + key.source_id, quote: key.quote,
      })),
    });
  }

  // FPGA 专题与原语料分别索引，同一个文档只存一份。
  const fpgaIds = fpga.documents.map((source) => {
    const id = "fpga:" + source.source_id;
    docs.set(id, {...source, id, path: source.name, origin: "FPGA 工程笔记"});
    return id;
  });
  scopes.set("fpga", {label: "FPGA 工程笔记", docs: fpgaIds});
  scopes.set("communication", {label: "全部通信资料", docs: [polar, ...fpgaIds]});
  for (const item of fpga.cases) {
    cases.push({
      scope: "fpga", title: item.title, question: item.question, action: item.expected_action,
      reference: item.rubric, evidence: item.expected_evidence.map((key) => ({
        id: "fpga:" + key.source_id, quote: key.quote,
      })),
    });
  }

  fillScope("library-scope", "communication");
  fillScope("compare-a", "communication");
  fillScope("compare-b", "polar");
  renderLibrary();
  renderComparison();
  renderEval();
  byId("run-eval").textContent = "复跑 " + cases.length + " 个案例";
  for (const id of ["library-scope", "compare-submit", "run-eval"]) byId(id).disabled = false;
  localReady = true;
  updateAskMode();
}

function showCase(item, hits) {
  const panel = byId("case-detail");
  const title = el("h2", "", item.title);
  title.id = "case-title";
  title.tabIndex = -1;
  const ref = el("div", "ref");
  ref.append(el("p", "", item.reference), el("p", "meta", "预设参考 · 内置评测案例"));
  const actions = el("div", "row");
  actions.append(title, button("带入提问框", "secondary compact", () => {
    openPanel("ask");
    byId("query").value = item.question;
    byId("query").focus();
  }));
  panel.replaceChildren(actions, el("p", "", item.question), ref, resultsList(hits));
  panel.hidden = false;
  title.focus({preventScroll: true});
  panel.scrollIntoView({block: "start"});
}

function renderEval() {
  byId("case-detail").hidden = true;
  const generalCards = [];
  const fpgaCards = [];
  const fpgaRecall = [];
  for (const item of cases) {
    const hits = search(item.question, item.scope, 3);
    const matched = item.evidence.filter((key) => hits.some((hit) =>
      hit.doc.id === key.id && hit.chunk.text.includes(key.quote)
    )).length;
    const card = el("article", "card eval-card");
    const heading = el("div", "row");
    heading.append(el("h3", "", item.title));
    if (item.evidence.length) {
      heading.append(badge(matched + " / " + item.evidence.length + " 条证据命中",
        matched === item.evidence.length ? "good" : "warn"));
    } else {
      heading.append(badge("仅展示召回"));
    }
    const origin = [...new Set(hits.map((hit) => hit.doc.name))].join("、") || "无";
    card.append(heading, el("p", "", item.question), el("p", "small", "预期处理 · " + actionNames[item.action]));
    card.append(el("p", "meta", "实际检索 · " + hits.length + " 条段落 · 来源 " + origin));
    if (!item.evidence.length) card.append(el("p", "meta", "预期处理方式可在案例原文中核对。"));
    card.append(button("打开此案例", "secondary", () => showCase(item, hits)));
    if (item.scope === "fpga" && item.evidence.length) {
      fpgaRecall.push(matched / item.evidence.length);
    }
    const group = item.scope === "fpga" ? fpgaCards : generalCards;
    group.push(card);
  }
  if (fpgaRecall.length) {
    const complete = fpgaRecall.filter((recall) => recall === 1).length;
    const average = fpgaRecall.reduce((sum, recall) => sum + recall, 0) / fpgaRecall.length;
    const pct = average.toLocaleString("zh-CN", {style: "percent", maximumFractionDigits: 1});
    byId("fpga-eval-summary").textContent =
      "有答案题 " + complete + " / " + fpgaRecall.length + " 找齐证据 · 平均证据召回 " + pct;
  }
  byId("fpga-eval-result").replaceChildren(...fpgaCards);
  byId("eval-result").replaceChildren(...generalCards);
}

const stageLabels = {
  route: "判断是否需要检索", plan: "规划检索", retrieve: "检索资料", assess: "判断证据是否充分",
  rewrite: "改写检索词", draft: "整理答案", audit: "复核答案与引用",
  answer: "返回答案", freshness: "核对资料版本", budget: "检查处理预算",
  validation: "检查输出格式", model: "调用模型", pipeline: "处理请求",
};

const statusLabels = {
  completed: "完成", failed: "失败",
  clarification_required: "需要澄清", smalltalk_without_search: "直接回复", smalltalk: "直接回复",
  empty_stop: "未找到相关证据", insufficient_stop: "证据不足", no_new_evidence_stop: "没有新增证据",
  query_budget_reached: "达到检索次数上限", duplicate_skipped: "跳过重复检索",
  changed: "资料已更新", unsupported_stop: "引用未通过检查",
  verified_structure_and_reviewed: "已检查引用", exhausted: "达到处理上限",
  invalid_model_output: "输出格式未通过检查",
};

const noEvidenceCodes = new Set(["no_evidence", "insufficient_evidence", "unsupported_answer"]);

function renderAnswer(answer, question) {
  const panel = el("article", "card");
  const heading = el("div", "row");
  const label = answer.needs_clarification ? "需要你补充"
    : answer.error && !noEvidenceCodes.has(answer.error) ? "本次未完成"
    : answer.insufficient ? "证据不足" : "知识库回答";
  heading.append(el("h2", "", label), badge("服务端返回"));
  panel.append(heading, el("p", "hint", question));

  const cited = new Map();
  const citedIds = new Set(answer.citations ?? []);
  for (const evidence of answer.evidence ?? []) {
    if (citedIds.has(evidence.id)) {
      const ordinal = cited.size + 1;
      const section = [evidence.section, evidence.metadata?.page ? "第 " + evidence.metadata.page + " 页" : ""].filter(Boolean).join(" · ");
      const source = el("details", "hit");
      const title = el("summary", "", "[" + ordinal + "] " + evidence.source);
      if (section) title.append(el("span", "meta", section));
      const body = el("div", "hit-body");
      body.append(el("p", "", evidence.text));
      source.append(title, body);
      cited.set(evidence.id, {ordinal, source, title});
    }
  }

  if (answer.claims?.length) {
    const list = el("ul", "claim-list");
    for (const claim of answer.claims) {
      const row = el("li", "", claim.text);
      for (const citation of claim.citations) {
        const reference = cited.get(citation.id);
        if (!reference) continue;
        const jump = button("查看 [" + reference.ordinal + "]", "subtle compact", () => {
          reference.source.open = true;
          reference.title.focus();
        });
        jump.title = citation.quote;
        row.append(" ", jump);
      }
      list.append(row);
    }
    panel.append(list);
  } else {
    panel.append(el("p", "answer-text", answer.answer));
  }

  if (cited.size) {
    const evidenceList = el("div", "sources");
    evidenceList.append(el("h3", "", "本次引用"));
    evidenceList.append(...[...cited.values()].map((reference) => reference.source));
    panel.append(evidenceList);
  }

  if (answer.trace?.length) {
    const steps = el("details", "steps");
    const list = el("ol", "trace-list");
    for (const step of answer.trace) {
      const stage = stageLabels[step.stage] ?? "处理";
      const status = statusLabels[step.status] ?? "已记录";
      const row = el("li", "", stage + " · " + status);
      if (typeof step.query === "string") {
        row.append(el("span", "meta", "检索词 · " + step.query + (Number.isInteger(step.hits) ? " · " + step.hits + " 条" : "")));
      }
      list.append(row);
    }
    steps.append(el("summary", "", "本次处理步骤"), list);
    panel.append(steps);
  }
  byId("result").replaceChildren(panel);
}

// 凭据只保存在本页会话中。拒绝重定向，避免把访问凭据转发到其他地址。
async function requestJson(path, {token, body, signal, timeout = 10000} = {}) {
  const headers = new Headers({Accept: "application/json"});
  if (token) headers.set("Authorization", "Bearer " + token);
  if (body) headers.set("Content-Type", "application/json");
  const deadline = AbortSignal.timeout(timeout);
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    headers,
    redirect: "error",
    credentials: "omit",
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    cache: "no-store",
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const detail = typeof payload?.detail === "string" ? payload.detail : "服务暂时无法完成请求。";
    const requestId = response.headers.get("X-Request-ID");
    const error = new Error(detail + (requestId ? " 请求编号 " + requestId : ""));
    error.httpStatus = response.status;
    throw error;
  }
  return response.json();
}

function message(error) {
  if (error.httpStatus) return error.message;
  if (error.name === "TimeoutError") return "等待服务返回超时。请先确认上一次处理状态，再决定是否重试。";
  return "连接未完成，请检查服务是否正在运行。";
}

function renderWorkspace(records) {
  const panel = byId("workspace-library");
  if (!records) {
    panel.replaceChildren(empty("连接工作区后可查看已导入的资料。"));
  } else if (!records.length) {
    panel.replaceChildren(empty("当前工作区还没有资料。导入后可在这里刷新。"));
  } else {
    const list = el("ul");
    for (const record of records) {
      const row = el("li", "", record.name);
      const updated = record.updated_at ? " · 更新于 " + record.updated_at : "";
      row.append(el("span", "meta", " · 编号 " + record.source_id + updated));
      list.append(row);
    }
    panel.replaceChildren(list);
  }
}

function updateAskMode() {
  const submit = byId("ask-submit");
  submit.disabled = !session && !localReady;
  submit.textContent = session ? "查找依据并回答" : "查找依据";
  byId("ask-hint").textContent = session
    ? "根据工作区资料生成带出处的回答。"
    : "从 Polar 和 FPGA 笔记中查找原文。";
}

function renderLocalResult(question) {
  // 标题和参考链接可帮助检索，但原文摘录应优先显示包含正文的段落。
  const hits = search(question, "communication", 10).filter(({chunk}) =>
    chunk.section !== "原始资料" && chunk.text.split("\n").some((line) =>
      line.trim() && !/^#{1,6}\s/.test(line.trim())
    )
  ).slice(0, 3);
  const panel = el("article", "card");
  const heading = el("div", "row");
  heading.append(el("h2", "", "原文摘录"), badge("本地检索"));
  panel.append(heading, el("p", "hint", question), resultsList(hits));
  byId("result").replaceChildren(panel);
}

function disconnect(note = "") {
  const wasConnected = session !== null;
  session?.controller.abort();
  session = null;
  pendingModelQuery = null;
  if (byId("model-dialog").open) byId("model-dialog").close();
  byId("reader-key").value = "";
  updateAskMode();
  byId("refresh-library").disabled = true;
  byId("disconnect").hidden = true;
  byId("connection-form").hidden = !serviceAvailable;
  byId("workspace-card").hidden = !serviceAvailable;
  byId("connection-title").textContent = serviceAvailable ? "工作区连接" : "资料范围";
  byId("connection-state").textContent = serviceAvailable
    ? "连接工作区可启用模型问答。" : "Polar 译码与 FPGA 工程笔记。";
  byId("connection-error").textContent = note;
  if (wasConnected) byId("result").replaceChildren();
  renderWorkspace(null);
}

async function detectService() {
  try {
    const health = await requestJson("./health", {timeout: 4500});
    serviceAvailable = health.status === "alive" && health.assistant === true;
  } catch {
    serviceAvailable = false;
  }
  disconnect();
}

async function connect() {
  const form = byId("connection-form");
  const submit = form.querySelector("button");
  const key = byId("reader-key").value.trim();
  if (key.length < 32) {
    byId("connection-error").textContent = "请输入至少 32 个字符的只读凭据。";
    return;
  }
  submit.disabled = true;
  byId("connection-error").textContent = "";
  byId("connection-state").textContent = "正在检查工作区…";
  const controller = new AbortController();
  try {
    const {documents} = await requestJson("./v1/documents", {token: key, signal: controller.signal});
    if (!Array.isArray(documents)) throw new Error("invalid documents response");
    session = {key, controller};
    byId("reader-key").value = "";
    form.hidden = true;
    byId("disconnect").hidden = false;
    byId("connection-state").textContent = "已连接 · " + documents.length + " 份资料";
    updateAskMode();
    byId("result").replaceChildren();
    byId("refresh-library").disabled = false;
    renderWorkspace(documents);
  } catch (error) {
    disconnect(message(error));
  } finally {
    submit.disabled = false;
  }
}

async function refreshLibrary() {
  if (!session) return;
  const active = session;
  const button = byId("refresh-library");
  button.disabled = true;
  try {
    const {documents} = await requestJson("./v1/documents", {token: active.key, signal: active.controller.signal});
    if (session !== active) return;
    if (!Array.isArray(documents)) throw new Error("invalid documents response");
    renderWorkspace(documents);
    byId("connection-state").textContent = "已连接 · " + documents.length + " 份资料";
  } catch (error) {
    if (session === active) {
      if (error.httpStatus === 401) disconnect("访问凭据已失效，请重新连接。");
      else {
        const panel = byId("workspace-library");
        panel.querySelector(".feedback")?.remove();
        panel.append(el("p", "feedback", message(error)));
      }
    }
  } finally {
    if (session === active) button.disabled = false;
  }
}

function startQuestion() {
  if (byId("ask-submit").disabled) return;
  const question = byId("query").value.trim();
  if (!question) {
    byId("result").replaceChildren(empty("请输入问题。"));
    return;
  }
  if (!session) {
    renderLocalResult(question);
    return;
  }
  pendingModelQuery = {active: session, question};
  byId("model-dialog").showModal();
}

// 确认框里的发送按钮授权本次模型调用。关闭或取消时不会发出问答请求。
function sendModelQuestion() {
  const request = pendingModelQuery;
  pendingModelQuery = null;
  byId("model-dialog").close();
  if (request && session === request.active) query(request.active, request.question);
}

async function query(active, question) {
  const submit = byId("ask-submit");
  submit.disabled = true;
  byId("result").replaceChildren(empty("正在查找资料并核对依据…"));
  try {
    const answer = await requestJson("./v1/query", {
      token: active.key, body: {question, consent_external: true},
      signal: active.controller.signal, timeout: 240000,
    });
    if (session !== active) return;
    if (typeof answer.answer !== "string") throw new Error("invalid answer response");
    renderAnswer(answer, question);
  } catch (error) {
    if (session === active) {
      if (error.httpStatus === 401) disconnect("访问凭据已失效，请重新连接。");
      else byId("result").replaceChildren(empty(message(error)));
    }
  } finally {
    if (session === active) submit.disabled = false;
  }
}

function drawSignal() {
  const canvas = byId("signal");
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(canvas.clientWidth * ratio);
  canvas.height = Math.round(canvas.clientHeight * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const fade = ctx.createLinearGradient(0, 0, w, 0);
  fade.addColorStop(0, "#76a6e300");
  fade.addColorStop(.34, "#76a6e345");
  fade.addColorStop(1, "#76a6e331");
  ctx.strokeStyle = fade;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x < w; x += 24) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = 12; y < h; y += 24) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();

  function signal(values, color, low, high, width) {
    const ink = ctx.createLinearGradient(0, 0, w, 0);
    ink.addColorStop(0, color + "00");
    ink.addColorStop(.39, color + "b5");
    ink.addColorStop(1, color);
    ctx.strokeStyle = ink;
    ctx.lineWidth = width;
    ctx.beginPath();
    values.forEach((level, index) => {
      const left = w * index / values.length;
      const y = h * (level ? high : low);
      if (index === 0) ctx.moveTo(left, y);
      else ctx.lineTo(left, y);
      ctx.lineTo(w * (index + 1) / values.length, y);
    });
    ctx.stroke();
  }
  signal([0,1,1,0,1,0,0,1,0,1,1,0,1,1], "#79a8f0", .58, .31, 1.7);
  signal([0,0,1,0,0,1,1,0,1,0,0,1,1,0], "#79e2d3", .74, .51, 2.1);
}


function onSubmit(form, render) {
  byId(form).addEventListener("submit", (event) => {
    event.preventDefault();
    render();
  });
}

document.querySelectorAll("[data-panel]").forEach((node) => {
  node.addEventListener("click", () => openPanel(node.dataset.panel));
});
byId("document-close").addEventListener("click", () => byId("document-dialog").close());
onSubmit("connection-form", connect);
onSubmit("ask-form", startQuestion);
byId("model-cancel").addEventListener("click", () => byId("model-dialog").close());
byId("model-send").addEventListener("click", sendModelQuestion);
byId("model-dialog").addEventListener("close", () => {
  if (!byId("model-dialog").open) pendingModelQuery = null;
});
onSubmit("compare-form", renderComparison);
byId("disconnect").addEventListener("click", () => disconnect());
byId("refresh-library").addEventListener("click", refreshLibrary);
byId("library-scope").addEventListener("change", renderLibrary);
byId("run-eval").addEventListener("click", renderEval);

drawSignal();
window.addEventListener("resize", drawSignal);
renderWorkspace(null);
detectService();
requestJson("./assistant-cases.json")
  .then(initExamples)
  .catch(() => {
    if (!session) byId("result").replaceChildren(empty("公开资料加载失败，请刷新页面后重试。"));
    for (const id of ["library-list", "compare-result", "eval-result", "fpga-eval-result"]) {
      byId(id).replaceChildren(empty("示例资料加载失败，请刷新页面。"));
    }
  });
