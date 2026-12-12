import {el, openDocument} from "./source.js";

const byId = (id) => document.getElementById(id);
const filters = {
  all: "全部", improved: "有改善", regressed: "有退步", same: "持平",
  observe: "仅观察", model: "模型实测",
};
const actionNames = {answer: "应回答", clarify: "应先澄清", refuse: "应说明资料不足"};
const verdicts = {pass: "通过", fix: "需改进"};
const date = (value) => new Date(value).toLocaleDateString("zh-CN");
const matched = (row, side) => row[side].covered.filter(Boolean).length;
let report;
let view = "body";
let filter = "all";
let selected;
let reviews = {};
let storageKey;

function button(text, classes, handler) {
  const node = el("button", classes, text);
  node.type = "button";
  node.addEventListener("click", handler);
  return node;
}

function priority(row) {
  if (row.outcome === "regressed") return 0;
  if (row.outcome === "improved") return 1;
  if (row.swapped) return 2;
  if (row.outcome === "same" && !row.b.covered.every(Boolean)) return 3;
  return 4;
}

function statusText(row) {
  if (row.swapped) return "证据互换";
  return filters[row.outcome];
}

function sourceButton(hit, label) {
  const doc = report.sources[hit.source];
  const lines = hit.start === hit.end ? hit.start : hit.start + "–" + hit.end;
  const location = doc.name + " · 第 " + lines + " 行";
  const link = button(label || location, "source-link", () => {
    const origin = hit.source.startsWith("fpga/") ? "FPGA 工程笔记" : "评测教学样例";
    openDocument({...doc, path: origin, origin}, {startLine: hit.start, endLine: hit.end});
  });
  link.title = "查看原文 · " + location;
  return link;
}

function renderMatrix(rows) {
  const scored = rows.filter((row) => row.evidence.length);
  const matrix = byId("matrix");
  const labels = el("div", "matrix-labels");
  const totals = [];
  for (const side of ["a", "b"]) {
    const total = scored.filter((row) => row[side].covered.every(Boolean)).length;
    totals.push(total);
    const label = el("div", "strategy " + side);
    const score = el("strong", "", total);
    score.append(el("small", "", " / " + scored.length));
    label.append(el("span", "letter", side.toUpperCase()), side === "a" ? "整题检索" : "分问检索", score);
    labels.append(label);
  }
  matrix.replaceChildren(labels);
  for (const row of scored) {
    const col = button("", "matrix-question", () => {
      filter = "all";
      selectRow(row.id);
    });
    col.dataset.id = row.id;
    col.title = row.id + " · " + row.question;
    col.append(el("span", "matrix-id", row.id));
    const counts = [];
    for (const side of ["a", "b"]) {
      const n = matched(row, side);
      const size = row.evidence.length;
      const tone = n === size ? "full" : n ? "partial" : "miss";
      col.append(el("span", "cell " + tone, n + "/" + size));
      counts.push(n + "/" + size);
    }
    col.setAttribute("aria-label", col.title + "，A 和 B 分别命中 " + counts.join("、"));
    matrix.append(col);
  }
  const delta = totals[1] - totals[0];
  const text = delta ? "分问检索" + (delta > 0 ? "多" : "少") + "找全 " + Math.abs(delta) + " 道题的证据" :
    "两种查法找全证据的题数相同";
  const swapped = rows.filter((row) => row.swapped).map((row) => row.id);
  byId("finding").textContent = text + (swapped.length ? "，" + swapped.join("、") + " 命中的原句有变化" : "");
}

function renderFilters(rows) {
  const counts = report.views[view].counts;
  const models = rows.filter((row) => row.model);
  const nav = byId("filters");
  nav.replaceChildren();
  for (const [key, label] of Object.entries(filters)) {
    const size = {all: rows.length, model: models.length, ...counts}[key];
    const item = button(label, "filter", () => {
      filter = key;
      selectRow(null);
      byId("filters").querySelector('[aria-pressed="true"]').focus({preventScroll: true});
    });
    item.setAttribute("aria-pressed", String(filter === key));
    item.append(el("span", "", size));
    nav.append(item);
  }
  const summary = byId("review-summary");
  summary.hidden = filter !== "model";
  if (!summary.hidden) {
    const count = (status) => models.filter((row) => row.model.status === status).length;
    const completed = models.filter((row) => row.model.status === "completed");
    const graded = completed.filter((row) => reviews[row.id]);
    const passed = graded.filter((row) => reviews[row.id] === "pass");
    const stats = [
      "B 版模型实测", "完成 " + completed.length + "/" + models.length,
      "失败 " + count("failed"), "未调用 " + count("no_evidence"), "待重跑 " + count("stale"),
      "已复核 " + graded.length + "/" + completed.length, "通过 " + passed.length + " 题",
    ];
    summary.replaceChildren(...stats.map((text) => el("span", "", text)));
  }
}

function renderQuestions(rows) {
  const list = byId("question-list");
  const mobile = byId("mobile-list");
  const position = rows.findIndex((row) => row.id === selected) + 1;
  byId("position").textContent = position + " / " + rows.length;
  list.replaceChildren();
  mobile.replaceChildren();
  for (const row of rows) {
    const item = button("", "question-item", () => {
      selectRow(row.id);
      list.querySelector('[aria-current="true"]').focus({preventScroll: true});
    });
    item.setAttribute("aria-current", String(selected === row.id));
    const top = el("span", "item-top");
    const label = filter === "model" ? verdicts[reviews[row.id]] || actionNames[row.action] : statusText(row);
    top.append(el("span", "code", row.id), el("span", "status " + row.outcome, label));
    item.append(top, el("span", "item-question", row.question));
    list.append(item);
    mobile.add(new Option(row.id + " · " + row.question, row.id, false, selected === row.id));
  }
  const current = list.querySelector('[aria-current="true"]');
  if (current && current.offsetHeight) {
    const top = current.offsetTop;
    const bottom = top + current.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }
}

function renderEvidence(row) {
  const section = el("div", "standards");
  if (!row.evidence.length) {
    section.append(el("strong", "", actionNames[row.action]), el("p", "", row.rubric));
    return section;
  }
  const header = el("div", "standard heading");
  header.append(el("strong", "", "标准依据"), el("span", "", "A 整题"), el("span", "", "B 分问"));
  section.append(header);
  row.evidence.forEach((evidence, index) => {
    const line = el("div", "standard");
    const quote = sourceButton(evidence, evidence.quote);
    quote.append(el("span", "open", " ↗"));
    line.append(quote);
    for (const side of ["a", "b"]) {
      const found = row[side].covered[index];
      line.append(el("span", found ? "yes" : "no", found ? "✓ 命中" : "未命中"));
    }
    section.append(line);
  });
  return section;
}

function renderHits(row, side) {
  const result = row[side];
  const pane = el("section", "pane");
  const heading = el("h3", "strategy " + side);
  heading.append(el("span", "letter", side.toUpperCase()), side === "a" ? "整题检索" : "分问检索");
  heading.append(el("small", "", result.hits.length + " 段"));
  pane.append(heading);
  const queries = el("details", "queries");
  queries.append(el("summary", "", "检索词 · " + result.queries.length + " 次查询"));
  for (const term of result.queries) queries.append(el("p", "", term));
  pane.append(queries);
  if (!result.hits.length) pane.append(el("p", "muted", "没有达到最低匹配分数的段落。"));
  for (const hit of result.hits) {
    const item = el("div", "passage-block");
    const title = el("div", "hit-title");
    title.append(sourceButton(hit), el("span", "value", hit.score.toFixed(3)));
    const content = el("p", "passage");
    // 只高亮同时符合来源与原句的文字，所有片段均作为纯文本展现。
    const quotes = row.evidence.filter((e) => e.source === hit.source && hit.text.includes(e.quote))
      .sort((a, b) => hit.text.indexOf(a.quote) - hit.text.indexOf(b.quote));
    let offset = 0;
    for (const {quote} of quotes) {
      const start = hit.text.indexOf(quote, offset);
      if (start < 0) continue;
      content.append(hit.text.slice(offset, start), el("mark", "", quote));
      offset = start + quote.length;
    }
    content.append(hit.text.slice(offset).trimEnd());
    item.append(title, content);
    pane.append(item);
  }
  return pane;
}

function saveReview(row, verdict) {
  if (verdict === null) delete reviews[row.id];
  else reviews[row.id] = verdict;
  let saved = true;
  try {
    localStorage.setItem(storageKey, JSON.stringify(reviews));
  } catch {
    saved = false;
  }
  selectRow(row.id);
  byId("storage-note").textContent = saved ? "复核结果已保存到本浏览器。" : "浏览器存储不可用，请在关闭页面前导出报告。";
  const choices = byId("review-actions");
  (choices.querySelector('[aria-pressed="true"]') || choices.querySelector("button")).focus({preventScroll: true});
}

function renderModel(row) {
  const model = row.model;
  const panel = el("section", "model-result");
  const header = el("div", "bar");
  header.append(el("h3", "", "B 版实际回答"));
  panel.append(header);
  if (model.status === "stale") {
    panel.append(el("p", "", "检索输入有变化，这道题需要重新运行模型。"));
    return panel;
  }
  const info = [report.model.model, date(report.model.recorded_at), model.elapsed_ms + " ms"];
  header.append(el("span", "muted", info.join(" · ")));
  if (model.status !== "completed") {
    panel.append(el("p", "no", model.error));
    return panel;
  }
  panel.append(el("p", "answer", model.answer));
  if (model.insufficient) panel.append(el("p", "muted", "应用已将资料不足的结果转换成统一提示。"));
  if (model.citations.length) {
    const citations = el("div", "citations", "引用");
    for (const id of model.citations) citations.append(sourceButton(row.b.hits.find((hit) => hit.id === id)));
    panel.append(citations);
  }
  if (row.evidence.length) panel.append(el("p", "rubric", "复核要点　" + row.rubric));
  const actions = el("div", "actions", "人工复核");
  actions.id = "review-actions";
  for (const [key, label] of Object.entries(verdicts)) {
    const choice = button(label, "subtle compact", () => saveReview(row, key));
    choice.setAttribute("aria-pressed", String(reviews[row.id] === key));
    actions.append(choice);
  }
  if (reviews[row.id]) actions.append(button("撤销", "source-link", () => saveReview(row, null)));
  const hint = el("p", "muted", reviews[row.id] ? "已在本浏览器复核。" : "尚未复核。选择后保存在本浏览器。");
  hint.id = "storage-note";
  hint.setAttribute("role", "status");
  panel.append(actions, hint);
  return panel;
}

function renderDetail(row) {
  const panel = byId("detail");
  const header = el("div", "item-top");
  header.append(el("span", "code", row.id), el("span", "status " + row.outcome, statusText(row)));
  const question = el("h2", "", row.question);
  question.id = "question";
  panel.replaceChildren(header, question, renderEvidence(row));
  if (row.model) panel.append(renderModel(row));
  const panes = el("div", "panes");
  panes.append(renderHits(row, "a"), renderHits(row, "b"));
  panel.append(panes);
}

function selectRow(id) {
  const rows = report.views[view].rows;
  const visible = rows.filter((row) => filter === "all" || row.outcome === filter ||
    (filter === "model" && row.model)).sort((a, b) => priority(a) - priority(b));
  const row = visible.find((item) => item.id === id) || visible[0];
  selected = row?.id;
  renderFilters(rows);
  byId("workspace").hidden = !row;
  byId("empty").hidden = Boolean(row);
  for (const node of byId("matrix").querySelectorAll("button")) {
    node.setAttribute("aria-current", String(node.dataset.id === selected));
  }
  if (row) {
    renderQuestions(visible);
    renderDetail(row);
  } else {
    byId("empty-title").textContent = "当前范围里没有“" + filters[filter] + "”的题目";
  }
  history.replaceState(null, "", "#" + [view, selected || "", filter].join("/"));
}

function showView(name) {
  view = name;
  for (const node of byId("views").children) {
    node.setAttribute("aria-pressed", String(node.dataset.view === view));
  }
  renderMatrix(report.views[view].rows);
  selectRow(selected);
}

function download() {
  const data = {...report, human_reviews: reviews, active_view: view};
  const blob = new Blob([JSON.stringify(data, null, 2)], {type: "application/json"});
  const link = el("a");
  link.href = URL.createObjectURL(blob);
  link.download = "StudyLens-" + report.dataset.slice(0, 8) + ".json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function start() {
  const response = await fetch("./checkup.json");
  if (!response.ok) throw new Error("报告加载失败");
  report = await response.json();
  const rows = report.views.body.rows;
  const model = report.model;
  // 人工判断只属于某一次实测。只读取当前报告中已完成题目的合法选项。
  storageKey = "studylens.checkup." + model.run_id;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    for (const row of rows) {
      if (row.model?.status === "completed" && Object.hasOwn(verdicts, saved[row.id])) reviews[row.id] = saved[row.id];
    }
  } catch {
    reviews = {};
  }
  const context = [
    date(report.generated_at), rows.length + " 道公开题", "每题最多 " + report.top_k + " 段",
    "最低匹配分数 " + report.min_score,
  ];
  byId("subtitle").replaceChildren(...context.map((text) => el("span", "", text)));
  byId("version").textContent = "题集 " + report.dataset.slice(0, 10) + "　版本 " + report.b.ref.slice(0, 8);
  const [scope, id, mode] = location.hash.slice(1).split("/");
  selected = id;
  if (Object.hasOwn(filters, mode)) filter = mode;
  byId("dashboard").hidden = false;
  showView(scope === "raw" ? "raw" : "body");
  byId("mobile-list").addEventListener("change", (event) => selectRow(event.target.value));
  for (const node of byId("views").children) node.addEventListener("click", () => showView(node.dataset.view));
  byId("reset-filter").addEventListener("click", () => {
    filter = "all";
    selectRow(null);
  });
  byId("download").disabled = false;
  byId("download").addEventListener("click", download);
}

byId("method").addEventListener("click", () => byId("method-dialog").showModal());
byId("method-close").addEventListener("click", () => byId("method-dialog").close());
byId("method").disabled = false;
start().catch(() => {
  byId("dashboard").hidden = true;
  byId("subtitle").replaceChildren("评测报告未能加载。", button("重试", "source-link", () => location.reload()));
});
