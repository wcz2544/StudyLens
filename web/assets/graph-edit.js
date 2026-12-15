import {defaultTypes, types} from "./graph-core.js?v=22";

// 与生成时的同类同名判定一致，保留 C++、C# 等名称中的标点。
const key = (value) => value.toLowerCase().replace(/\s+/g, "");

// 将校验错误定位到表单控件。弹窗内容在小屏幕上可单独滚动。
function invalid(field, message) {
  throw Object.assign(new Error(message), {field});
}

function text(value, field, name, max, optional = false) {
  const result = typeof value === "string" ? value.trim() : "";
  if (!result && !optional) invalid(field, "请填写" + name + "。");
  if (result.length > max) invalid(field, name + "不能超过 " + max + " 个字符。");
  return result;
}

function aliasesOf(value, label, previous = []) {
  const seen = new Set([key(label)]);
  const aliases = [];
  for (const line of (value ?? "").split(/\r?\n/)) {
    // 从旧图谱导入的单个别名可能自带逗号，编辑其他字段时不拆开它。
    for (const term of previous.includes(line) ? [line] : line.split(/[,，、]/)) {
      const alias = text(term, "aliases", "单个别名", 200, true);
      if (!alias || seen.has(key(alias))) continue;
      seen.add(key(alias));
      aliases.push(alias);
    }
  }
  if (aliases.length > 20) invalid("aliases", "每个节点最多填写 20 个别名。");
  return aliases;
}

function recordOf({graph, kind, index}) {
  if (kind !== "node" && kind !== "edge") throw new Error("请选择节点或关系。");
  if (index === -1) return null;
  const item = (kind === "node" ? graph.nodes : graph.edges)[index];
  if (!Number.isInteger(index) || !item) throw new Error("找不到要编辑的内容，请重新选择。");
  return item;
}

function putEdge(graph, index, {source, target, relation, description}) {
  if (!graph.nodes.some(n => n.id === source)) invalid("source", "请选择有效的起点。");
  if (!graph.nodes.some(n => n.id === target)) invalid("target", "请选择有效的终点。");
  if (source === target) invalid("target", "起点和终点不能是同一个节点。");
  relation = text(relation, "relation", "关系名称", 64);
  if (graph.edges.some((e, i) => i !== index && e.source === source && e.target === target &&
      key(e.relation) === key(relation))) invalid("relation", "这两个节点之间已有相同方向的同名关系。");
  if (index === -1 && graph.edges.length >= 600) throw new Error("每张图谱最多保存 600 条关系。");
  // 换端点或反转方向都会改变原陈述，不能沿用之前的原文作为新关系的依据。
  const old = graph.edges[index];
  const evidence = old?.source === source && old.target === target ? old.evidence : [];
  graph.edges[index === -1 ? graph.edges.length : index] = {
    source, target, relation, description: text(description, "description", "关系说明", 1024, true), origin: "manual", evidence,
  };
}

// 只修改副本，节点与可选连线作为一次操作交给调用方保存。保存前保持原编号和版本时间。
export function changeRecord(context, values) {
  const {graph, kind, index, centerId} = context;
  const old = recordOf(context);
  const next = {...graph, nodes: [...graph.nodes], edges: [...graph.edges]};
  if (kind === "edge") {
    putEdge(next, index, values);
    return {graph: next, focusId: centerId === values.target ? centerId : values.source};
  }

  const label = text(values.label, "label", "节点名称", 128);
  const type = values.type;
  if (!defaultTypes.includes(type)) invalid("type", "请选择有效的节点类型。");
  if (graph.nodes.some((n, i) => i !== index && n.type === type && key(n.label) === key(label))) {
    invalid("label", "这个类型下已有同名节点，请修改名称或类型。");
  }
  if (!old && graph.nodes.length >= 300) throw new Error("每张图谱最多保存 300 个节点。");
  let number = graph.nodes.length + 1;
  while (graph.nodes.some(n => n.id === "n" + number)) number++;
  const id = old?.id ?? "n" + number;
  next.nodes[old ? index : next.nodes.length] = {
    id, type, label, aliases: aliasesOf(values.aliases, label, old?.aliases),
    ...(old?.study ? {study: old.study} : {}),
    description: text(values.description, "description", "节点说明", 1024, true), origin: "manual", evidence: old?.evidence ?? [],
  };
  if (!old && values.connect) {
    const [source, target] = values.direction === "in" ? [id, centerId] : [centerId, id];
    putEdge(next, -1, {source, target, relation: values.relation});
  }
  return {graph: next, focusId: id};
}

export function removeRecord(context) {
  const {graph, kind, index, centerId} = context;
  const item = recordOf(context);
  if (!item) throw new Error("请选择要删除的内容。");
  if (kind === "edge") {
    return {graph: {...graph, edges: graph.edges.filter((_, i) => i !== index)},
      focusId: centerId === item.target ? centerId : item.source};
  }
  if (graph.nodes.length <= 1) throw new Error("图谱至少要保留一个节点。");
  const nodes = graph.nodes.filter((_, i) => i !== index);
  const edges = graph.edges.filter(e => e.source !== item.id && e.target !== item.id);
  const neighbor = graph.edges.find(e => e.source === item.id || e.target === item.id);
  const other = neighbor?.source === item.id ? neighbor.target : neighbor?.source;
  const focusId = nodes.some(n => n.id === centerId) ? centerId : other ?? nodes[0].id;
  return {graph: {...graph, nodes, edges}, focusId};
}

// 用户输入和图谱内容只作为文本节点或表单值使用。
function el(tag, cls, ...children) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...children);
  return node;
}

function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#i-" + name);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}

function button(id, cls, label, action) {
  const btn = el("button", cls, label);
  btn.type = action ? "button" : "submit";
  btn.dataset.edit = id;
  if (action) btn.onclick = action;
  return btn;
}

function field(name, title, value = "", attrs = {}, choices) {
  const control = el(choices ? "select" : attrs.rows ? "textarea" : "input");
  if (choices) for (const [id, caption] of choices) control.add(new Option(caption, id));
  Object.assign(control, attrs, {name, value});
  const caption = el("span", "", title);
  if (!choices && !attrs.required) caption.append(el("small", "", "选填"));
  return el("label", "edit-field", caption, control);
}

const relationField = (value) => field("relation", "关系名称", value,
  {maxLength: 64, placeholder: "例如「包含」「依赖」", required: true});

function nodeFields(panel, node, center) {
  const name = field("label", "节点名称", node?.label,
    {maxLength: 128, autofocus: true, required: true, placeholder: "输入知识点名称"});
  const type = field("type", "节点类型", node?.type ?? "concept", {}, defaultTypes.map(id => [id, types[id]]));
  panel.append(el("div", "edit-pair", name, type),
    field("aliases", "别名", node?.aliases.join("\n"), {rows: 2, placeholder: "多个别名用逗号或换行分隔"}),
    field("description", "节点说明", node?.description, {rows: 3, maxLength: 1024, placeholder: "简要说明这个知识点"}));
  if (node?.evidence.length) panel.append(el("p", "edit-note", "修改后将保留原文引用，并标记为手动编辑。"));
  if (node || !center) return;
  const check = Object.assign(el("input"), {type: "checkbox", name: "connect"});
  const direction = field("direction", "方向", "out", {}, [["out", "当前节点 → 新节点"], ["in", "新节点 → 当前节点"]]);
  const connection = el("div", "edit-pair", direction, relationField());
  connection.hidden = true;
  check.onchange = () => {
    connection.hidden = !check.checked;
    if (check.checked) connection.scrollIntoView({block: "nearest"});
  };
  panel.append(el("div", "edit-connect",
    el("label", "", check, el("span", "", "连接到当前节点「" + center.label + "」")), connection));
}

function edgeFields(panel, edge, nodes, center) {
  const start = edge?.source ?? center?.id ?? nodes[0].id;
  const end = edge?.target ?? nodes.find(n => n.id !== start)?.id;
  const options = nodes.map(n => [n.id, n.label + " · " + types[n.type]]);
  const from = field("source", "起点", start, {}, options);
  const to = field("target", "终点", end, {}, options);
  const source = from.querySelector("select"), target = to.querySelector("select");
  const relation = relationField(edge?.relation);
  const input = relation.querySelector("input");
  input.autofocus = true;
  const preview = el("div", "edit-preview");
  const notice = el("p", "edit-note");
  function endpoint(id) {
    const node = nodes.find(n => n.id === id);
    const tag = el("span", "", node?.label ?? "未选择");
    tag.dataset.type = node?.type ?? "document";
    tag.title = tag.textContent;
    return tag;
  }
  function update() {
    const label = input.value.trim() || "关系";
    const verb = el("strong", "", label);
    verb.title = label;
    preview.replaceChildren(endpoint(source.value), el("b", "", verb, icon("arrow")), endpoint(target.value));
    const changed = edge && (source.value !== edge.source || target.value !== edge.target);
    notice.hidden = !edge?.evidence.length;
    notice.classList.toggle("edit-caution", Boolean(changed));
    notice.textContent = changed ? "起点或终点已变更，保存后会移除这条关系原有的引用。"
      : "修改后将保留原文引用，并标记为手动编辑。";
  }
  const swap = button("swap", "icon-button", "⇄", () => {
    [source.value, target.value] = [target.value, source.value];
    update();
  });
  swap.title = "交换起点和终点";
  swap.setAttribute("aria-label", swap.title);
  panel.append(el("div", "edit-ends", from, swap, to), relation, preview,
    field("description", "关系说明", edge?.description, {rows: 3, maxLength: 1024, placeholder: "补充两个知识点之间的联系"}), notice);
  panel.oninput = update;
  update();
}

export function editRecord(context) {
  const {graph, kind, centerId, onSave} = context;
  const item = recordOf(context);
  const name = kind === "node" ? "节点" : "关系";
  const title = (item ? "编辑" : "新增") + name;
  const dialog = el("dialog");
  dialog.id = "graph-edit";
  dialog.setAttribute("aria-labelledby", "graph-edit-title");
  const heading = el("h2", "", icon(kind === "node" ? "graph" : "link"), title);
  heading.id = "graph-edit-title";
  const close = button("close", "icon-button", icon("close"), () => dialog.close());
  close.setAttribute("aria-label", "关闭");
  const panel = el("div", "edit-fields");
  const center = graph.nodes.find(n => n.id === centerId);
  if (kind === "node") nodeFields(panel, item, center);
  else edgeFields(panel, item, graph.nodes, center);

  const error = el("p");
  error.setAttribute("role", "alert");
  error.id = "graph-edit-error";
  const warning = el("p", "edit-warning");
  warning.hidden = true;
  const remove = button("delete", "", "删除" + name, () => {
    try {
      const {graph: next} = removeRecord(context);
      const count = graph.edges.length - next.edges.length;
      warning.textContent = kind === "node"
        ? "确定删除「" + item.label + "」吗？将同时删除与它相连的 " + count + " 条关系。"
        : "确定删除「" + item.relation + "」这条关系吗？两端的节点都会保留。";
      confirmDeletion(true);
    } catch (err) { error.textContent = err.message; }
  });
  remove.hidden = !item;
  const cancel = button("cancel", "subtle", "取消", () => {
    if (warning.hidden) dialog.close();
    else confirmDeletion(false);
  });
  const save = button("save", "primary", item ? "保存修改" : "添加" + name);
  function clearError() {
    error.textContent = "";
    const control = panel.querySelector("[aria-invalid]");
    control?.removeAttribute("aria-invalid");
    control?.removeAttribute("aria-describedby");
  }
  // 确认时保留已填写的表单，取消删除可以继续编辑。
  function confirmDeletion(active) {
    clearError();
    panel.hidden = remove.hidden = active;
    warning.hidden = !active;
    heading.lastChild.textContent = active ? "删除" + name : title;
    save.textContent = active ? "确认删除" : "保存修改";
    save.dataset.edit = active ? "confirm" : "save";
    (active ? cancel : remove).focus();
  }
  const footer = el("footer", "", error, el("div", "edit-actions", remove, cancel, save));
  const form = el("form", "", el("header", "row dialog-head", heading, close), panel, warning, footer);
  form.noValidate = true;
  form.autocomplete = "off";
  form.oninput = clearError;
  // 未修改就保存时直接关闭，避免覆盖来源标记和上一次撤销记录。
  const values = () => Object.fromEntries(new FormData(form));
  const initial = item && values();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (form.inert) return;
    clearError();
    try {
      const current = values();
      if (initial && warning.hidden && Object.keys(initial).every(key => initial[key] === current[key])) {
        dialog.close();
        return;
      }
      const result = warning.hidden ? changeRecord(context, current) : removeRecord(context);
      form.inert = true;
      await onSave(result.graph, result.focusId);
      dialog.close();
    } catch (err) {
      form.inert = false;
      error.textContent = err?.message || "保存失败，请重试。";
      const control = err?.field && form.elements.namedItem(err.field);
      if (control) {
        control.setAttribute("aria-invalid", "true");
        control.setAttribute("aria-describedby", error.id);
        control.focus();
      }
    }
  };
  dialog.oncancel = (event) => {
    if (form.inert || !warning.hidden) event.preventDefault();
    if (!form.inert && !warning.hidden) confirmDeletion(false);
  };
  dialog.onclose = () => dialog.remove();
  dialog.append(form);
  (document.fullscreenElement || document.body).append(dialog);
  dialog.showModal();
}
