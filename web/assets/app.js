/**
 * 静态版页面逻辑：全部在浏览器内完成，不向本项目自己的服务器发送任何数据。
 * 只有主动选择 AI 问答时，问题与检索片段才会直接发给你填写的模型服务商。
 */
import { loadDocuments, Retriever, isSupportedTextFile } from "./core.js";
import { ModelError, generateAnswer } from "./model.js";

const $ = (selector) => document.querySelector(selector);

const dom = {
  status: $("#status"),
  alerts: $("#alerts"),
  workspace: $("#workspace"),
  sourceRadios: [...document.querySelectorAll('input[name="source-mode"]')],
  corpusHint: $("#corpus-hint"),
  uploadArea: $("#upload-area"),
  fileInput: $("#file-input"),
  fileList: $("#file-list"),
  modeRadios: [...document.querySelectorAll('input[name="run-mode"]')],
  aiSettings: $("#ai-settings"),
  apiKey: $("#api-key"),
  baseUrl: $("#base-url"),
  modelName: $("#model-name"),
  consent: $("#consent"),
  topK: $("#top-k"),
  topKValue: $("#top-k-value"),
  minScore: $("#min-score"),
  minScoreValue: $("#min-score-value"),
  clearButton: $("#clear-button"),
  form: $("#question-form"),
  question: $("#question"),
  submit: $("#ask-submit"),
  submitLabel: $("#submit-label"),
  suggestions: $("#suggestions"),
  emptyState: $("#empty-state"),
  sampleQuestions: $("#sample-questions"),
  moreSuggestions: $("#more-suggestions"),
  extraQuestions: $("#extra-questions"),
  result: $("#result"),
  feedback: $("#feedback"),
};

const state = {
  corpora: new Map(),
  retriever: null,
  corpusHash: null,
  corpusNames: [],
  chunkCount: 0,
  result: null,
  resultContext: null,
  feedback: [],
  busy: false,
};

function h(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value !== null && value !== undefined && value !== false) {
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  for (const child of [].concat(children)) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

function formatBytes(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}

function setStatus(message, tone = "") {
  dom.status.textContent = message;
  if (tone) dom.status.dataset.tone = tone;
  else delete dom.status.dataset.tone;
}

function clearAlerts() {
  dom.alerts.replaceChildren();
}

function showAlert(kind, message) {
  const node = h("p", { class: `alert alert--${kind}`, role: "alert", text: message });
  dom.alerts.append(node);
}

function setBusy(message) {
  state.busy = Boolean(message);
  dom.workspace.setAttribute("aria-busy", state.busy ? "true" : "false");
  dom.submit.disabled = state.busy;
  dom.clearButton.disabled = state.busy || (!state.result && state.feedback.length === 0);
  if (message) setStatus(message, "busy");
}

const paint = () => new Promise((resolve) => { setTimeout(resolve, 20); });

function selectedSource() {
  return dom.sourceRadios.find((radio) => radio.checked)?.value || "sample_notes";
}

function selectedMode() {
  return dom.modeRadios.find((radio) => radio.checked)?.value || "search";
}

function modeLabel() {
  return selectedMode() === "ai" ? "AI 问答（需要 API）" : "只检索原文（无需 API）";
}

function currentContext() {
  return JSON.stringify([
    state.corpusHash,
    selectedMode(),
    dom.topK.value,
    dom.minScore.value,
    dom.baseUrl.value,
    dom.modelName.value,
    dom.apiKey.value.length > 0,
  ]);
}

function syncContext() {
  if (state.result && state.resultContext !== currentContext()) {
    state.result = null;
    renderResult();
    renderFeedback();
  }
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 打开 file:// 时 secure context 不成立，退化哈希只用于判断资料是否变化。 */
function fallbackHash(bytes) {
  let hash = 2166136261;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

async function digest(bytes) {
  if (globalThis.crypto?.subtle) return sha256Hex(bytes);
  return fallbackHash(bytes);
}

async function corpusHash(records) {
  const encoder = new TextEncoder();
  const parts = [];
  for (const record of records) {
    parts.push(`${record.name}\u0000${await digest(record.bytes)}`);
  }
  return digest(encoder.encode(parts.join("\n")));
}

function updateStatus() {
  if (!state.retriever) {
    setStatus("请选择内置语料，或上传自己的笔记。");
    return;
  }
  setStatus(`已载入 ${state.corpusNames.length} 份笔记 · ${state.chunkCount} 个段落`, "ready");
}

function clearCorpus() {
  state.retriever = null;
  state.corpusHash = null;
  state.corpusNames = [];
  state.chunkCount = 0;
  state.result = null;
  state.resultContext = null;
  renderResult();
  renderFeedback();
}

async function toRecords(fileList) {
  const files = [...fileList];
  const unsupported = files.find((file) => !isSupportedTextFile(file.name));
  if (unsupported) {
    throw new Error(
      `静态版只支持 UTF-8 的 .txt / .md；${unsupported.name} 需要服务端解析，请使用仓库里的 Streamlit 或 Docker 版本。`,
    );
  }
  return Promise.all(files.map(async (file) => ({
    name: file.name,
    bytes: new Uint8Array(await file.arrayBuffer()),
  })));
}

async function applyCorpus(records) {
  const hash = await corpusHash(records);
  if (state.retriever && state.corpusHash === hash) {
    updateStatus();
    return;
  }
  setBusy("正在建立索引…");
  try {
    await paint();
    const chunks = loadDocuments(records);
    // 新索引完整生成后再替换；失败导入不会破坏原有可用资料。
    const retriever = new Retriever(chunks);
    state.retriever = retriever;
    state.corpusHash = hash;
    state.corpusNames = records.map((record) => record.name);
    state.chunkCount = chunks.length;
    state.result = null;
    state.resultContext = null;
    clearAlerts();
    renderResult();
    renderFeedback();
  } catch (error) {
    showAlert("error", error.message);
  } finally {
    setBusy(null);
    updateStatus();
  }
}

async function loadCorpusFromUI() {
  clearAlerts();
  const source = selectedSource();
  if (source !== "upload") {
    const corpus = state.corpora.get(source);
    if (!corpus) {
      clearCorpus();
      showAlert("warn", "内置语料没有加载成功，请上传自己的 .md / .txt 笔记。");
      return;
    }
    await applyCorpus(corpus.files);
    return;
  }
  const files = dom.fileInput.files;
  if (!files || files.length === 0) {
    clearCorpus();
    updateStatus();
    return;
  }
  try {
    await applyCorpus(await toRecords(files));
  } catch (error) {
    showAlert("error", error.message);
  }
}

function renderAnswer(text) {
  const lines = text.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  const marker = /^(?:\d{1,2}[.)]\s+|\d{1,2}[、）]\s*|[-*]\s+)(\S.*)$/u;
  const points = lines.map((line) => marker.exec(line)?.[1]);
  if (points.length > 1 && points.every(Boolean)) {
    return h("ol", { class: "answer answer--list" }, points.map((point) => h("li", { text: point })));
  }
  return h("p", { class: "answer", text });
}

function renderExcerpt(text) {
  const plain = text.trim().replace(/^(?: {0,3}#{1,6}[ \t]+[^\n]+\n\s*)+/u, "");
  // 只排版格式明确的单段正文。引文、代码和表格等继续按原样显示。
  if (/[\n\r\[\]()（）【】{}<>|$`"'“”‘’「」『』]/u.test(plain)) {
    return h("pre", { text });
  }
  const points = plain.split("；").map((part) => part.trim());
  if (points.length < 2 || points.some((part) => !part)) return h("pre", { text });

  return h("div", { class: "hit__reading" }, [
    h("ol", { class: "excerpt-points", "aria-label": "原文分点" }, points.map((part) => h("li", { text: part }))),
    h("details", { class: "hit__original" }, [
      h("summary", { text: "查看完整原文" }),
      h("pre", { text }),
    ]),
  ]);
}

function renderResult() {
  dom.result.replaceChildren();
  const result = state.result;
  dom.emptyState.hidden = Boolean(result);
  dom.result.hidden = !result;
  if (!result) return;

  const title = result.answer ? "AI 回答" : "检索结果";
  dom.result.append(
    h("header", { class: "result__header" }, [
      h("h2", { class: "result__title", text: title }),
      h("p", { class: "result__meta", text: `耗时 ${result.seconds.toFixed(2)} 秒` }),
    ]),
    h("p", { class: "result__question", text: result.question }),
  );

  if (result.error) {
    dom.result.append(h("p", { class: "alert alert--error", role: "alert", text: result.error }));
  } else if (result.answer) {
    dom.result.append(renderAnswer(result.answer.answer));
    if (result.answer.citations.length > 0) {
      const citationList = h("p", { class: "citations" }, ["回答引用"]);
      // 引用跳至本次结果对应的原文卡片。用 DOM 节点显示内容，避免解释上传文本或模型输出中的 HTML。
      for (const id of result.answer.citations) {
        const index = result.hits.findIndex(({ chunk }) => chunk.id === id);
        if (index < 0) continue;
        const target = `evidence-${index + 1}`;
        citationList.append(h("a", {
          href: `#${target}`,
          text: `[${id}]`,
          onclick: (event) => {
            event.preventDefault();
            const evidence = document.getElementById(target);
            evidence.open = true;
            evidence.querySelector("summary").focus({ preventScroll: true });
            evidence.scrollIntoView({ block: "nearest" });
          },
        }));
      }
      dom.result.append(citationList);
    }
    dom.result.append(h("p", { class: "citations", text: "请对照引用原文，核对它是否支持回答。" }));
  } else if (result.hits.length === 0) {
    dom.result.append(h("p", {
      class: "alert alert--info",
      text: "没有匹配的段落。试试改写问题、补充笔记，或在检索参数里调低最低匹配分数。",
    }));
  }

  if (result.hits.length > 0) {
    dom.result.append(h("div", { class: "result__sources" }, [
      h("h3", { text: "相关原文" }),
      h("p", { class: "result__meta", text: `${result.hits.length} 个匹配段落` }),
    ]));
  }
  for (const [index, { chunk, score }] of result.hits.entries()) {
    dom.result.append(h("details", { id: `evidence-${index + 1}`, class: "hit", open: index === 0 }, [
      h("summary", {}, [
        h("span", { class: "hit__number", text: `${index + 1}` }),
        h("span", { class: "hit__caption" }, [
          h("strong", { class: "hit__title", text: chunk.source }),
          h("span", {
            class: "hit__meta",
            text: `${chunk.section} · 行 ${chunk.startLine}–${chunk.endLine} · 匹配 ${score.toFixed(3)} · [${chunk.id}]`,
          }),
        ]),
      ]),
      renderExcerpt(chunk.text),
    ]));
  }
}

function renderFeedback(message = "") {
  dom.feedback.replaceChildren();
  const result = state.result;
  const hasResult = Boolean(result && !result.error);
  const hasFeedback = state.feedback.length > 0;
  dom.clearButton.disabled = state.busy || (!result && !hasFeedback);
  dom.feedback.hidden = !hasResult && !hasFeedback;
  if (dom.feedback.hidden) return;

  const row = h("div", { class: "feedback__row" });
  const notice = h("p", { class: "feedback__notice", role: "status", text: message });
  dom.feedback.append(row, notice);

  if (hasResult) {
    const comment = h("input", { type: "text", id: "feedback-comment", maxlength: 300 });
    const reason = h("div", { class: "feedback__reason", id: "feedback-reason", hidden: true }, [
      h("label", { class: "field__label", for: "feedback-comment", text: "原因（可选）" }),
      comment,
    ]);
    const reasonButton = h("button", {
      class: "feedback__link",
      type: "button",
      "aria-expanded": "false",
      "aria-controls": "feedback-reason",
      text: "补充原因",
      onclick: () => {
        reason.hidden = !reason.hidden;
        reasonButton.setAttribute("aria-expanded", String(!reason.hidden));
        reasonButton.textContent = reason.hidden ? "补充原因" : "收起原因";
        if (!reason.hidden) comment.focus();
      },
    });
    const ratings = h("div", { class: "feedback__ratings", role: "group", "aria-labelledby": "feedback-label" }, [
      h("span", { id: "feedback-label", text: "结果有帮助吗？" }),
      ...["有帮助", "没帮助"].map((rating) => h("label", { class: "choice" }, [
        h("input", { type: "radio", name: "feedback-rating", value: rating }),
        h("span", { text: rating }),
      ])),
    ]);
    const save = h("button", {
      class: "button button--ghost button--small",
      type: "button",
      text: "记录反馈",
      onclick: () => {
        const selected = ratings.querySelector("input:checked");
        if (!selected) {
          notice.dataset.tone = "warn";
          notice.textContent = "请先选择有帮助或没帮助。";
          ratings.querySelector("input").focus();
          return;
        }
        state.feedback.push({
          time_utc: new Date().toISOString(),
          question: result.question,
          mode: result.mode,
          corpus_hash: result.corpusHash,
          answer: result.answer,
          error: result.error,
          retrieved_ids: result.hits.map((hit) => hit.chunk.id),
          seconds: result.seconds,
          rating: selected.value,
          comment: comment.value,
        });
        renderFeedback("已记录，可在刷新前下载。");
        $("#download-feedback").focus();
      },
    });
    row.append(ratings, reasonButton, reason, save);
  }

  if (hasFeedback) {
    row.append(h("button", {
      class: "feedback__link",
      type: "button",
      text: "下载反馈",
      "aria-label": "下载本次会话反馈 JSON",
      id: "download-feedback",
      onclick: downloadFeedback,
    }));
  }
}

function downloadFeedback() {
  const blob = new Blob([JSON.stringify(state.feedback, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: "studylens_feedback.json" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function handleSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  clearAlerts();
  const question = dom.question.value.trim();
  if (!question) {
    showAlert("warn", "请先输入问题。");
    return;
  }
  if (!state.retriever) {
    showAlert("error", "请先载入笔记。");
    return;
  }
  if (selectedMode() === "ai" && !dom.consent.checked) {
    showAlert("warn", "使用 AI 问答前，请确认发送资料片段。");
    return;
  }
  const topK = Number(dom.topK.value);
  const minScore = Number(dom.minScore.value);
  const started = performance.now();
  setBusy("正在检索原文…");
  try {
    await paint();
    const hits = state.retriever.search(question, topK, minScore);
    let answer = null;
    let error = null;
    if (selectedMode() === "ai") {
      setBusy("正在根据原文组织回答…");
      try {
        answer = await generateAnswer(question, hits, {
          apiKey: dom.apiKey.value,
          baseUrl: dom.baseUrl.value,
          model: dom.modelName.value,
        });
      } catch (issue) {
        error = issue instanceof ModelError ? issue.message : "模型请求失败，请稍后重试。";
      }
    }
    state.result = {
      question,
      hits,
      answer,
      error,
      seconds: (performance.now() - started) / 1000,
      mode: modeLabel(),
      corpusHash: state.corpusHash,
    };
    state.resultContext = currentContext();
  } finally {
    setBusy(null);
    updateStatus();
  }
  renderResult();
  renderFeedback();
}

function renderChips() {
  dom.sampleQuestions.replaceChildren();
  dom.extraQuestions.replaceChildren();
  dom.moreSuggestions.open = false;
  const corpus = state.corpora.get(selectedSource());
  const questions = corpus?.questions || [];
  dom.suggestions.hidden = questions.length === 0;
  const visibleCount = 3;
  dom.moreSuggestions.hidden = questions.length <= visibleCount;
  // 先展示少量示例，避免小屏上示例列表把检索结果推到页面下方。
  for (const [index, question] of questions.entries()) {
    const container = index < visibleCount ? dom.sampleQuestions : dom.extraQuestions;
    container.append(h("button", {
      class: "chip",
      type: "button",
      text: question,
      onclick: () => {
        dom.question.value = question;
        dom.question.focus();
      },
    }));
  }
}

function syncSourceControls() {
  const source = selectedSource();
  const upload = source === "upload";
  dom.uploadArea.hidden = !upload;
  dom.fileInput.disabled = !upload;
  dom.corpusHint.textContent = upload
    ? "支持 UTF-8 的 TXT 和 Markdown。"
    : (state.corpora.get(source)?.description || "正在准备内置语料…");
}

function syncModeControls() {
  const useAI = selectedMode() === "ai";
  dom.aiSettings.hidden = !useAI;
  dom.submitLabel.textContent = useAI ? "生成回答" : "检索原文";
}

function bindEvents() {
  for (const radio of dom.sourceRadios) {
    radio.addEventListener("change", async () => {
      syncSourceControls();
      renderChips();
      await loadCorpusFromUI();
    });
  }
  dom.fileInput.addEventListener("change", async () => {
    const files = [...dom.fileInput.files];
    dom.fileList.textContent = files.length === 0
      ? "尚未选择文件。"
      : files.map((file) => `${file.name}（${formatBytes(file.size)}）`).join("、");
    await loadCorpusFromUI();
  });
  for (const radio of dom.modeRadios) {
    radio.addEventListener("change", () => {
      syncModeControls();
      syncContext();
    });
  }
  for (const input of [dom.topK, dom.minScore, dom.baseUrl, dom.modelName, dom.apiKey]) {
    input.addEventListener("input", syncContext);
  }
  dom.topK.addEventListener("input", () => { dom.topKValue.textContent = dom.topK.value; });
  dom.minScore.addEventListener("input", () => { dom.minScoreValue.textContent = dom.minScore.value; });
  dom.consent.addEventListener("change", syncContext);
  dom.form.addEventListener("submit", handleSubmit);
  dom.clearButton.addEventListener("click", () => {
    state.result = null;
    state.feedback = [];
    clearAlerts();
    renderResult();
    renderFeedback();
    dom.question.focus();
  });
}

async function loadCorpora() {
  const encoder = new TextEncoder();
  try {
    const response = await fetch("samples.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    for (const item of data.corpora || []) {
      if (typeof item?.id !== "string" || !Array.isArray(item.files)) continue;
      const files = item.files
        .filter((file) => typeof file?.name === "string" && typeof file?.text === "string")
        .map((file) => ({ name: file.name, bytes: encoder.encode(file.text) }));
      if (files.length === 0) continue;
      state.corpora.set(item.id, {
        label: item.label || item.id,
        description: item.description || "",
        questions: Array.isArray(item.questions) ? item.questions : [],
        files,
      });
    }
    if (state.corpora.size === 0) throw new Error("内置语料为空");
    // 配置里没有的语料（例如旧版构建）就不要出现在选择项里，避免点开是空的。
    for (const radio of dom.sourceRadios) {
      if (radio.value !== "upload" && !state.corpora.has(radio.value)) {
        radio.disabled = true;
        radio.checked = false;
      }
    }
    if (!dom.sourceRadios.some((radio) => radio.checked)) {
      dom.sourceRadios.find((radio) => radio.value === "upload").checked = true;
    }
  } catch {
    state.corpora.clear();
    for (const radio of dom.sourceRadios) {
      if (radio.value !== "upload") {
        radio.disabled = true;
        radio.checked = false;
      }
    }
    dom.sourceRadios.find((radio) => radio.value === "upload").checked = true;
    showAlert("warn", "内置语料没有加载成功。你仍然可以上传自己的 TXT 或 Markdown 笔记。");
  }
}

async function init() {
  syncModeControls();
  setBusy("正在准备示例笔记…");
  bindEvents();
  await loadCorpora();
  syncSourceControls();
  renderChips();
  setBusy(null);
  // 保留内置资料加载失败的提示，用户仍可自行选择文件。
  if (state.corpora.size > 0 || dom.fileInput.files.length > 0) await loadCorpusFromUI();
  else updateStatus();
}

init();
