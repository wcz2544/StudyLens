import {el, openDocument} from "./source.js";
import {readGraphFile} from "./graph-files.js";
import {mergeDocuments, mergeExpansion} from "./graph-merge.js";
import {requestGraph} from "./graph-request.js?v=23";
import {types} from "./graph-core.js?v=22";

const $ = (id) => document.getElementById(id);
const dialog = $("changes"), content = $("changes-content"), apply = $("apply-changes");
const cancel = $("cancel-changes"), close = $("close-changes");

function report(text = "") {
  $("changes-error").textContent = text;
  $("changes-error").hidden = !text;
  if (text) $("changes-error").scrollIntoView({block: "center"});
}

// 候选只驻留在当前对话框。关闭时释放上传正文及未保存的结果。
function open(title, confirm, action) {
  if (dialog.open) dialog.close();
  $("changes-title").textContent = title;
  content.replaceChildren();
  report();
  apply.textContent = confirm;
  apply.disabled = false;
  cancel.disabled = close.disabled = false;
  cancel.onclick = close.onclick = () => dialog.close();
  dialog.oncancel = event => { if (cancel.disabled) event.preventDefault(); };
  dialog.onclose = () => {
    if (dialog.open) return;
    content.replaceChildren();
    apply.onclick = null;
  };
  const handler = async () => {
    report();
    apply.disabled = cancel.disabled = close.disabled = true;
    try { await action(); }
    catch (error) { report(error.message); }
    finally {
      if (dialog.open && apply.onclick === handler) apply.disabled = cancel.disabled = close.disabled = false;
    }
  };
  apply.onclick = handler;
  dialog.showModal();
  dialog.scrollTop = 0;
}

function info(text) {
  return el("p", "change-hint", text);
}

function sourceButton(doc) {
  const button = el("button", "material-name", doc.name);
  button.title = "查看提取正文";
  button.onclick = () => openDocument({...doc, path: "原文预览"});
  return button;
}

// 预览阶段旧编号仍然稳定。用编号区分导入的同名节点，同向同名连线则逐条计数。
function records(graph) {
  const result = new Map();
  const ids = new Map();
  const counts = new Map();
  const add = (item, key, label, kind) => {
    const index = counts.get(key) ?? 0;
    counts.set(key, index + 1);
    const signature = JSON.stringify([item.description, item.aliases, item.origin, item.evidence]);
    result.set(key + ":" + index, {label, kind, item, signature});
  };
  for (const node of graph.nodes) {
    ids.set(node.id, node.label);
    add(node, node.id, node.label, types[node.type]);
  }
  for (const edge of graph.edges) {
    const key = JSON.stringify([edge.source, edge.relation, edge.target]);
    add(edge, key, ids.get(edge.source) + " → " + ids.get(edge.target), edge.relation);
  }
  return result;
}

function preview(graph, next, title, subtitle, focusId, onSave) {
  open(title, "保存修改", async () => {
    await onSave(next, focusId);
    dialog.close();
  });
  const stats = el("div", "change-stats");
  for (const [field,name] of [["documents","资料"],["nodes","知识点"],["edges","关系"]]) {
    if (graph.mode === "topic" && field === "documents") continue;
    const cell = el("div");
    cell.append(el("small", "", name), el("strong", "", graph[field].length + " → " + next[field].length));
    stats.append(cell);
  }
  content.append(info(subtitle), stats);
  for (const warning of next.warnings.filter(s => !graph.warnings.includes(s))) content.append(info(warning));
  const before = records(graph), after = records(next);
  const lists = [
    ["移除", [...before].filter(([key]) => !after.has(key))],
    ["新增", [...after].filter(([key]) => !before.has(key))],
    ["更新内容或引文", [...after].filter(([key, item]) => before.has(key) && before.get(key).signature !== item.signature)],
  ];
  for (const [name, list] of lists) {
    if (!list.length) continue;
    const group = el("details", "change-list");
    group.open = true;
    group.append(el("summary", "", name + " · " + list.length));
    for (const [key, {label, kind, item}] of list) {
      const row = el("div", "change-row");
      row.append(el("b", "", label), el("span", "", kind));
      if (item.description) row.append(el("p", "", item.description));
      // 先展示新增的引文，便于保存前直接对照模型给出的解释。
      const old = before.get(key)?.item.evidence ?? [];
      const ref = item.evidence.find(r => !old.some(o => o.doc === r.doc && o.line === r.line && o.quote === r.quote))
        ?? item.evidence[0];
      if (ref) {
        const source = after.has(key) ? next : graph;
        const doc = source.documents.find(d => d.id === ref.doc);
        row.append(el("blockquote", "", doc.name + " · 第 " + ref.line + " 行「" + ref.quote + "」"));
      }
      group.append(row);
    }
    content.append(group);
  }
  content.append(info("保存后可以撤销本次修改。下一次修改会替换这份撤销记录。"));
}

// 模型只接收所选节点名称。确认与结果预览分开，放弃候选不会写入图谱。
export async function expandNode(graph, centerId, onSave) {
  const node = graph.nodes.find(n => n.id === centerId);
  if (!node) throw new Error("请先选中一个知识点。");
  if (graph.nodes.length >= 300 || graph.edges.length >= 600) throw new Error("图谱已达容量上限，请先精简内容。");
  const incoming = await requestGraph({mode: "topic", topic: node.label, documents: [], depth: "compact", expand: true}, "expand");
  if (!incoming) return;
  const next = mergeExpansion(graph, centerId, incoming);
  preview(graph, next, "AI 扩展预览", "围绕「" + node.label + "」生成。紫色虚线代表 AI 扩展关系，请自行核实。", centerId, onSave);
}

export function changeMaterials(graph, centerId, onSave) {
  const selected = graph.nodes.find(n => n.id === centerId);
  const focusAfter = next => next.nodes.find(n => n.label === selected?.label && n.type === selected?.type)?.id;
  const choose = el("input");
  choose.type = "file";
  choose.accept = ".pdf,.docx,.md,.markdown,.txt";
  choose.id = "change-files";
  choose.hidden = true;
  const pending = el("div", "pending-materials");
  const current = el("div", "current-materials");
  const picker = el("button", "choose-files", "＋ 追加资料");
  let added = [], replacing = null;
  function select(doc) {
    choose.multiple = !doc;
    choose.value = "";
    choose.onchange = () => read([...choose.files], doc);
    choose.click();
  }
  function reset() {
    replacing = null;
    added = [];
    pending.replaceChildren();
    apply.disabled = true;
    report();
  }
  async function read(files, doc) {
    if (!files.length) return;
    reset();
    current.inert = picker.disabled = true;
    try {
      if ((doc ? 0 : files.length) + graph.documents.length > 20) throw new Error("整张图谱最多保留 20 份资料。");
      let length = graph.documents.reduce((total,d) => total + (d === doc ? 0 : d.text.length), 0);
      const seen = new Set(graph.documents.map(d => d.text));
      const batch = [];
      for (const file of files) {
        pending.textContent = "正在本地读取 " + file.name;
        const item = await readGraphFile(file);
        if (seen.has(item.text)) throw new Error(file.name + " 的正文没有变化或已存在，无需重复抽取。");
        seen.add(item.text);
        length += item.text.length;
        if (length > 320000) throw new Error("更新后总正文超过 32 万字符，请减少资料。");
        batch.push({...item, title: item.title.slice(0,256), id: "d" + (batch.length + 1)});
      }
      if (!pending.isConnected) return;
      added = batch;
      replacing = doc;
      const clear = el("button", "link", "取消选择");
      clear.onclick = reset;
      const head = el("div", "row");
      head.append(el("b", "", doc ? "替换「" + doc.name + "」" : "待追加 " + batch.length + " 份"), clear);
      pending.replaceChildren(head, ...batch.map(sourceButton));
      apply.disabled = false;
    } catch (error) {
      pending.replaceChildren();
      if (pending.isConnected) report(error.message);
    } finally {
      current.inert = picker.disabled = false;
    }
  }
  open("更新资料", "下一步", async () => {
    const incoming = await requestGraph({mode: "documents", documents: added, depth: "standard"}, "update");
    if (!incoming) return;
    const next = mergeDocuments(graph, incoming, replacing?.id ?? null);
    const label = replacing ? "替换「" + replacing.name + "」为「" + added[0].name + "」" : "追加 " + added.length + " 份资料";
    const ids = new Set(next.documents.filter(d => added.some(item => item.text === d.text)).map(d => d.id));
    const changed = next.nodes.find(n => n.evidence.some(r => ids.has(r.doc)));
    preview(graph, next, "更新预览", label + "。其余文档未重新发送。", changed?.id || focusAfter(next), onSave);
  });
  picker.onclick = () => select(null);
  for (const doc of graph.documents) {
    const row = el("div", "material-row");
    const replace = el("button", "link", "替换");
    replace.onclick = () => select(doc);
    const remove = el("button", "link", "移除");
    remove.disabled = graph.documents.length < 2;
    remove.title = remove.disabled ? "至少保留一份资料" : "预览移除的影响";
    remove.onclick = () => {
      try {
        const next = mergeDocuments(graph, null, doc.id);
        preview(graph, next, "移除预览", "移除「" + doc.name + "」及失效的引用。本次操作不调用模型。", focusAfter(next), onSave);
      } catch (e) { report(e.message); }
    };
    row.append(sourceButton(doc), replace, remove);
    current.append(row);
  }
  content.append(info("只抽取追加或替换的资料。点击文件名预览正文，移除资料无需调用模型。"),
    current, choose, picker, pending, info("支持 PDF、DOCX、Markdown 和 TXT。每份最多 20 MB。"));
  reset();
}
