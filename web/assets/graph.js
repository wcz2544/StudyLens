import {el, openDocument} from "./source.js";
import {types, defaultTypes, withSources, filterGraph, searchNodes, neighborhood, related, namesNode} from "./graph-core.js?v=22";
import {createView} from "./graph-view.js?v=22";
import {getGraph, exportGraph, saveGraph, updateGraph, undoGraph} from "./graph-store.js?v=23";
import {editRecord} from "./graph-edit.js?v=23";
import {changeMaterials, expandNode} from "./graph-update.js?v=23";
import {createStudy} from "./graph-learn.js";
import {exampleGraph, examples} from "./graph-examples.js";

const $ = (id) => document.getElementById(id);
const sidebar = $("sidebar");
const inspector = $("inspector");
const workspace = $("workspace");
const search = $("search");

function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#i-" + name);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}

// 无法写入浏览器偏好时，仍允许在当前页面切换主题。
function setTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  const title = dark ? "切换到浅色模式" : "切换到深色模式";
  $("theme").title = title;
  $("theme").setAttribute("aria-label", title);
  $("theme").replaceChildren(icon(dark ? "sun" : "moon"));
  document.querySelector('meta[name="theme-color"]').content = dark ? "#111729" : "#f5f7fb";
}
const themeKey = "studylens.graph.theme";
try { setTheme(localStorage.getItem(themeKey) === "dark"); } catch { setTheme(false); }
$("theme").disabled = false;
$("theme").onclick = () => {
  const dark = !document.documentElement.classList.contains("dark");
  setTheme(dark);
  try { localStorage.setItem(themeKey, dark ? "dark" : "light"); } catch { /* 仅当前页面 */ }
};
$("help").disabled = false;
$("help").onclick = () => $("guide").showModal();
$("close-guide").onclick = () => $("guide").close();

function button(label, cls, action) {
  const item = el("button", cls, label);
  item.addEventListener("click", action);
  return item;
}

function dot(type) {
  const icon = el("span", "dot");
  icon.dataset.type = type;
  return icon;
}

function popover(trigger, content, open) {
  trigger.setAttribute("aria-expanded", String(open));
  content.hidden = !open;
}

function download(blob, extension) {
  const url = URL.createObjectURL(blob);
  const link = el("a");
  link.href = url;
  link.download = "StudyLens-" + $("graph-title").textContent.replace(/[\\/:*?"<>|]/g, "-").slice(0, 80) + "." + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function init(data, personal = false) {
  $("home").hidden = true;
  $("reader").hidden = false;
  const topic = data.mode === "topic";
  const communication = !data.mode;
  const title = data.title || "通信与 FPGA";
  $("graph-title").textContent = title;
  $("graph-title").title = title;
  document.title = title + " · StudyLens 知识图谱";
  const editable = personal && Boolean(data.id);
  $("duplicate").hidden = personal;
  $("create-menu").hidden = $("undo").hidden = !editable;
  $("materials").hidden = !editable || topic;
  for (const id of ["settings", "working", "changes", "feedback"]) workspace.append($(id));
  if (topic) {
    $("source-heading").hidden = $("documents").hidden = true;
    $("origin").hidden = false;
    $("origin").append(icon("spark"), el("b", "", "主题图谱"), el("p", "", "这张图谱没有关联原文，使用前请核实 AI 生成的内容。"));
  }
  let all, docs, nodes, sources, categories, filtered, visible, start, current;
  const supplements = $("unlinked").querySelector("input");
  let focused = true;
  const palette = {};
  const compact = matchMedia("(max-width: 1130px)");
  const narrow = matchMedia("(max-width: 580px)");
  // 切换设备宽度时重排画布，保留读者正在核对的关系和引文。
  narrow.addEventListener("change", () => render(true));

  // 移动端沿用同一套筛选控件，切换屏幕方向不会丢失选择。
  function moveFilters() {
    if (compact.matches) $("filter-content").append(sidebar);
    else {
      $("filters").close();
      workspace.prepend(sidebar);
    }
  }
  moveFilters();
  compact.addEventListener("change", moveFilters);
  workspace.hidden = false;

  // 仅在数据库事务成功后重建索引和筛选项，复用现有画布与事件监听器。
  function indexGraph(record, focusId) {
    data = record;
    all = withSources(data);
    docs = new Map(data.documents.map((doc) => [doc.id, doc]));
    nodes = new Map(all.nodes.map((n) => [n.id, n]));
    sources = new Set(docs.keys());
    categories = new Set(defaultTypes);
    start = communication ? "scl" : data.nodes.find(n => n.type === "topic" && related(data.edges, n.id).length)?.id
      || data.edges[0]?.source || data.nodes[0].id;
    current = focusId || start;
    if (current.startsWith("doc-")) {
      current = all.nodes.find((n) => encodeURIComponent(n.id) === current)?.id;
      categories.add("document");
    }
    $("undo").disabled = !data.canUndo;
    $("add-edge").disabled = data.nodes.length < 2;
    $("unlinked").hidden = topic || ![...data.nodes, ...data.edges].some(x => x.origin && !x.evidence.length);
    supplements.checked = true;
    const remarks = $("remarks");
    remarks.hidden = !data.warnings?.length;
    remarks.open = false;
    if (!remarks.hidden) {
      remarks.querySelector("summary").textContent = "查看 " + data.warnings.length + " 条生成提示";
      remarks.querySelector("ul").replaceChildren(...data.warnings.map((warning) => el("li", "", warning)));
    }
    $("documents").replaceChildren();
    $("types").replaceChildren();
    $("stats").replaceChildren();
    if (topic) {
      const badge = el("span", "ai-badge");
      badge.append(icon("spark"), "主题图谱");
      $("stats").append(badge);
    }
    for (const [name, count, unit] of [
      ["book", docs.size, "篇资料"], ["layers", data.nodes.length, "个知识点"], ["link", data.edges.length, "条关系"],
    ]) {
      if (topic && name === "book") continue;
      const item = el("span");
      item.append(icon(name), el("b", "", count), unit);
      $("stats").append(item);
    }
    for (const doc of docs.values()) {
      const label = el("label");
      const check = el("input");
      check.type = "checkbox";
      check.value = doc.id;
      check.addEventListener("change", () => {
        if (check.checked) sources.add(doc.id);
        else sources.delete(doc.id);
        applyFilters();
      });
      label.title = doc.title;
      label.append(icon("file"), el("span", "", nodes.get("doc-" + doc.id).label), check);
      $("documents").append(label);
    }
    for (const [key, label] of Object.entries(types)) {
      if (!all.nodes.some(n => n.type === key)) continue;
      const item = button("", "type-key", () => {
        if (categories.has(key)) categories.delete(key);
        else categories.add(key);
        applyFilters();
      });
      item.dataset.type = key;
      item.append(dot(key), label, el("span", "type-count"), icon("eye"));
      $("types").append(item);
    }
  }
  indexGraph(data, location.hash.slice(1));
  const study = createStudy({
    graph: data, demo: personal ? null : communication ? "communication" : demo, icon, notify,
    jump(id) {
      focused = true;
      if (filtered.nodes.some(n => n.id === id)) choose(id);
      else {
        // 全部进度允许定位被筛选隐藏的节点。恢复可见范围后再展示详情。
        sources = new Set(docs.keys());
        categories = new Set(defaultTypes);
        supplements.checked = true;
        current = id;
        applyFilters(true);
      }
    },
  });

  function readColors() {
    for (const item of $("types").children) {
      const css = getComputedStyle(item);
      const color = (name) => css.getPropertyValue("--" + name).trim();
      palette[item.dataset.type] = {color: color("dot"), tint: color("tint"), ink: color("text"), deep: color("deep")};
    }
  }
  readColors();
  const view = createView($("network"), palette, choose, showEdge, (percent) => {
    $("scale").textContent = percent + "%";
  });
  $("theme").addEventListener("click", () => {
    readColors();
    view.recolor();
  });

  let feedbackTimer;
  function notify(text, failed = false) {
    const message = $("feedback");
    message.textContent = text;
    message.hidden = false;
    message.classList.toggle("failed", failed);
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => { message.hidden = true; }, failed ? 6500 : 2700);
  }
  function refresh(record, focusId, text) {
    indexGraph(record, focusId);
    search.value = "";
    readColors();
    applyFilters(true);
    notify(text);
  }
  async function save(next, focusId) {
    // 存储层会重新编号。用数组下标找回已保存的节点，尤其是删除或替换资料后。
    const index = next.nodes.findIndex(n => n.id === focusId);
    const saved = await updateGraph(next);
    refresh(saved, saved.nodes[index]?.id, "已保存到我的图谱");
  }
  function edit(kind, index = -1) {
    editRecord({graph: data, kind, index, centerId: current, onSave: save});
  }
  $("duplicate").onclick = async () => {
    $("duplicate").disabled = true;
    try {
      const index = data.nodes.findIndex(n => n.id === current);
      const copy = await saveGraph(data);
      const focus = copy.nodes[index]?.id;
      location.assign("graph.html?id=" + copy.id + (focus ? "#" + focus : ""));
    } catch (e) { notify(e.message, true); }
    finally { $("duplicate").disabled = false; }
  };
  $("undo").onclick = async () => {
    $("undo").disabled = true;
    try {
      const selected = nodes.get(current);
      const restored = await undoGraph(data);
      const match = restored.nodes.find(n => n.label === selected?.label && n.type === selected?.type);
      refresh(restored, match?.id, "已撤销上次修改");
    } catch (e) { notify(e.message, true); }
    finally { $("undo").disabled = !data.canUndo; }
  };
  $("add-record").onclick = () => popover($("add-record"), $("add-list"), $("add-list").hidden);
  $("add-node").onclick = () => edit("node");
  $("add-edge").onclick = () => edit("edge");
  $("materials").onclick = () => changeMaterials(data, current, save);
  $("expand").onclick = () => expandNode(data, current, save).catch(e => notify(e.message, true));

  function applyFilters(initial = false) {
    for (const check of $("documents").querySelectorAll("input")) check.checked = sources.has(check.value);
    const complete = sources.size === docs.size;
    $("all-docs").textContent = complete ? "清空" : "全选";
    const available = filterGraph(all, sources, new Set(Object.keys(types)), supplements.checked);
    for (const item of $("types").children) {
      const type = item.dataset.type;
      const enabled = categories.has(type);
      item.setAttribute("aria-pressed", String(enabled));
      item.title = (enabled ? "隐藏" : "显示") + types[type];
      item.querySelector("use").setAttribute("href", enabled ? "#i-eye" : "#i-hide");
      item.querySelector(".type-count").textContent = available.nodes.filter((n) => n.type === type).length;
    }
    filtered = filterGraph(all, sources, categories, supplements.checked);
    study.reset(data, filtered, sources);
    // 切换资料后优先选择有邻居的概念，避免聚焦在筛选产生的孤点上。
    if (!filtered.nodes.some((n) => n.id === current) ||
        (!initial && filtered.edges.length && !related(filtered.edges, current).length)) {
      current = filtered.edges[0]?.source || filtered.nodes[0]?.id;
    }
    if (!initial && !filtered.edges.length) focused = false;
    popover(search, $("results"), false);
    render();
  }

  function render(keepDetails = false) {
    visible = focused && current ? neighborhood(filtered, current, narrow.matches) : filtered;
    $("focus").setAttribute("aria-pressed", String(focused));
    $("overview").setAttribute("aria-pressed", String(!focused));
    $("visible-count").textContent = visible.nodes.length + " 节点 · " + visible.edges.length + " 连线";
    $("empty").hidden = Boolean(current);
    if (!current) $("edit-bar").hidden = true;
    $("ask").parentElement.hidden = !current || !communication;
    for (const id of ["png", "focus", "overview", "minus", "plus", "fit"]) $(id).disabled = !current;
    view.draw(visible, current, focused);
    if (current && keepDetails === true) return;
    if (current) showNode();
    else inspector.replaceChildren(el("p", "small", "选择资料与节点类型后，即可查看知识点和关联依据。"));
  }

  function choose(id) {
    current = id;
    if (focused) render();
    else {
      view.select(id);
      showNode();
    }
  }

  function group(name, count, symbol) {
    const section = el("section", "group");
    const title = el("h3");
    title.append(icon(symbol), name, el("span", "", count));
    section.append(title);
    inspector.append(section);
    return section;
  }

  function showEvidence(record, question) {
    const isEdge = Boolean(record.source);
    const synthetic = record.type === "document" || record.source?.startsWith("doc-");
    $("edit-bar").hidden = !editable || synthetic;
    if (editable && !synthetic) {
      $("expand").hidden = isEdge;
      $("modify").querySelector("span").textContent = isEdge ? "编辑关系" : "编辑知识点";
      $("modify").onclick = () => edit(isEdge ? "edge" : "node",
        isEdge ? Number(record.id.slice(5)) : data.nodes.indexOf(record));
    }
    if (record.origin) {
      const from = record.origin === "manual" ? "手动编辑" : "AI 扩展";
      const note = record.evidence.length ? "保留了相关原文，请核对当前表述。" : "无原文依据";
      inspector.append(el("p", "ai-note " + record.origin, from + " · " + note));
    } else if (topic) inspector.append(el("p", "ai-note", "AI 生成 · 此内容没有关联原文，请自行核实。"));
    else if (personal && record.source && !record.source.startsWith("doc-")) {
      const missing = [record.source, record.target].map(id => nodes.get(id))
        .filter(node => !record.evidence.some(ref => namesNode(ref.quote, node)));
      if (missing.length) {
        const names = missing.map(node => "“" + node.label + "”").join("和");
        inspector.append(el("p", "ai-note", "引文未直接提及" + names + "。请打开原文，结合上下文核对这条关系。"));
      }
    }
    const section = record.evidence.length ? group("原文出处", record.evidence.length, "book") : null;
    for (const ref of record.evidence) {
      const doc = docs.get(ref.doc);
      const link = button("", "citation", () => {
        openDocument({...doc, path: doc.path || (personal ? "本地图谱" : "公开笔记"),
          origin: communication && doc.path.startsWith("data/fpga_notes/") ? "FPGA 工程笔记" : ""},
          {startLine: ref.line, endLine: ref.line, quote: ref.quote});
      });
      const head = el("div", "citation-head");
      head.append(icon("file"), el("span", "", doc.name), el("span", "", "第 " + ref.line + " 行"));
      const foot = el("div", "citation-head");
      foot.append(el("small", "", ref.section), el("b", "", "查看原文 ↗"));
      link.append(head, el("p", "", ref.quote), foot);
      section.append(link);
    }
    if (communication) $("ask").href = "assistant.html#question=" + encodeURIComponent(question);
    inspector.scrollTop = 0;
    if (matchMedia("(max-width: 780px)").matches && inspector.getBoundingClientRect().top < 0) {
      inspector.scrollIntoView({block: "start"});
    }
  }

  function nodeButton(id) {
    const n = nodes.get(id);
    const link = button("", "node-link", () => choose(id));
    link.append(dot(n.type), n.label);
    return link;
  }

  function showNode() {
    const n = nodes.get(current);
    if (!personal || data.id) history.replaceState(null, "", "#" + encodeURIComponent(n.id));
    const heading = el("div", "detail-heading");
    const badge = el("span", "kind");
    badge.append(dot(n.type), types[n.type]);
    badge.dataset.type = n.type;
    const title = el("h2");
    title.append(icon("info"), "知识点详情");
    heading.append(title, badge);
    const top = el("div", "detail-top");
    const jump = button("查看出处", "link jump", () => {
      const first = inspector.querySelector(".citation");
      first.focus({preventScroll: true});
      first.parentElement.scrollIntoView({block: "start"});
    });
    jump.append(icon("down"));
    jump.hidden = !n.evidence.length;
    top.append(el("h3", "", n.label), jump);
    inspector.replaceChildren(heading, top);
    const aliases = n.aliases.filter((s) => !n.label.toLowerCase().includes(s.toLowerCase()));
    if (aliases.length) {
      const names = el("p", "aliases");
      names.append(...aliases.map((name) => el("span", "", name)));
      inspector.append(names);
    }
    inspector.append(el("p", "description", n.description));
    const status = study.select(n);
    if (status) inspector.append(status);
    const neighbors = related(filtered.edges, current);
    const connections = group("关联知识", neighbors.length, "graph");
    for (const {edge, other} of neighbors) {
      const row = el("div", "related");
      const forward = edge.source === current;
      const relation = button(edge.relation, "relation", () => showEdge(edge.id));
      if (forward) relation.append(icon("arrow"));
      else {
        relation.prepend(icon("arrow"));
        relation.classList.add("incoming");
      }
      relation.title = edge.evidence.length ? "查看关系依据" : "查看关系解释";
      if (edge.origin) relation.classList.add(edge.origin);
      relation.setAttribute("aria-label", [nodes.get(edge.source).label, edge.relation, nodes.get(edge.target).label, relation.title].join(" "));
      row.append(nodeButton(other), relation);
      connections.append(row);
    }
    if (!neighbors.length) connections.append(el("p", "small", "当前筛选范围内没有相连的知识点。"));
    showEvidence(n, "请根据笔记解释" + n.label + "。");
  }

  function showEdge(id) {
    const edge = visible.edges.find((e) => e.id === id);
    if (!edge) return;
    study.select(edge);
    view.select(current, id);
    const heading = el("div", "detail-heading");
    const title = el("h2");
    title.append(icon("link"), edge.evidence.length ? "关系依据" : "关系解释");
    heading.append(title, button("返回知识点", "link", () => choose(current)));
    const flow = el("div", "edge-flow");
    const relation = el("span", "kind");
    relation.append(icon("arrow"), edge.relation);
    flow.append(nodeButton(edge.source), relation, nodeButton(edge.target));
    inspector.replaceChildren(heading, flow, el("p", "description", edge.description));
    showEvidence(edge, nodes.get(edge.source).label + "和" + nodes.get(edge.target).label + "有什么关系？");
  }

  function reset() {
    supplements.checked = true;
    sources = new Set(docs.keys());
    categories = new Set(defaultTypes);
    current = start;
    focused = true;
    applyFilters(true);
  }
  supplements.onchange = () => applyFilters();
  $("all-docs").onclick = () => {
    sources = sources.size === docs.size ? new Set() : new Set(docs.keys());
    applyFilters();
  };
  $("all-types").onclick = () => { categories = new Set(defaultTypes); applyFilters(); };
  $("reset").onclick = reset;
  $("focus").onclick = () => { focused = true; render(); };
  $("overview").onclick = () => { focused = false; render(); };
  $("filter").onclick = () => $("filters").showModal();
  $("done").onclick = () => $("filters").close();
  $("plus").onclick = () => view.zoom(1.25);
  $("minus").onclick = () => view.zoom(.8);
  $("fit").onclick = render;

  // 无原生全屏支持时使用铺满视口的布局，保留触摸与原文对话框。
  function fullscreen(active) {
    workspace.classList.toggle("expanded", active);
    $("full").title = active ? "退出全屏" : "全屏";
    $("full").setAttribute("aria-label", $("full").title);
    $("full").querySelector("use").setAttribute("href", active ? "#i-small" : "#i-full");
  }
  $("full").onclick = async () => {
    if (document.fullscreenElement) return document.exitFullscreen();
    if (workspace.classList.contains("expanded")) return fullscreen(false);
    if (workspace.requestFullscreen) {
      try { await workspace.requestFullscreen(); return; } catch { /* 嵌入页面可能不允许原生全屏 */ }
    }
    fullscreen(true);
  };
  document.addEventListener("fullscreenchange", () => fullscreen(document.fullscreenElement === workspace));

  const results = $("results");
  function find() {
    const matches = searchNodes(filtered.nodes, search.value);
    results.replaceChildren();
    for (const n of matches) {
      const result = button("", "item-button", () => {
        search.value = "";
        popover(search, results, false);
        focused = true;
        choose(n.id);
      });
      result.append(dot(n.type), n.label, el("small", "", types[n.type]));
      results.append(result);
    }
    if (!matches.length) results.append(el("p", "", "当前筛选中没有匹配的知识点"));
    popover(search, results, true);
  }
  search.addEventListener("input", find);
  search.addEventListener("focus", find);
  search.addEventListener("click", find);
  search.parentElement.addEventListener("keydown", (event) => {
    const buttons = [...results.querySelectorAll("button")];
    if (event.key === "Enter" && event.target === search && !results.hidden) buttons[0]?.click();
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.hidden) find();
      const index = buttons.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1);
      (buttons[index] || search).focus();
    }
  });
  $("export").onclick = () => popover($("export"), $("downloads"), $("downloads").hidden);
  $("png").onclick = () => download(view.png(), "png");
  $("json").onclick = () => download(new Blob([communication ? JSON.stringify(data, null, 2) : exportGraph(data)], {type: "application/json"}), "json");
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".search-bar")) popover(search, results, false);
    if (!event.target.closest("#add-record")) popover($("add-record"), $("add-list"), false);
    if (!event.target.closest("#export")) popover($("export"), $("downloads"), false);
  });
  document.addEventListener("keydown", (event) => {
    if (document.querySelector("dialog[open]")) return;
    if (event.key === "/" && !event.ctrlKey && !event.altKey && !event.metaKey && event.target !== search) {
      event.preventDefault();
      search.focus();
    }
    if (event.key !== "Escape") return;
    popover($("add-record"), $("add-list"), false);
    if (results.hidden && !document.fullscreenElement) fullscreen(false);
    popover(search, results, false);
    popover($("export"), $("downloads"), false);
  });
  applyFilters(true);
  $("export").disabled = false;
}

async function resource(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}

// 地址只含随机记录号和节点编号。旧版 #scl、#polar 等链接仍直达通信示例。
const query = new URLSearchParams(location.search);
const demo = query.get("demo");
const id = query.get("id");
window.addEventListener("hashchange", () => location.reload());
try {
  if (id) {
    $("reader").hidden = false;
    const graph = await getGraph(id);
    if (!graph) throw new Error("missing");
    init(graph, true);
  } else if (demo || location.hash) {
    $("reader").hidden = false;
    if (Object.hasOwn(examples, demo)) {
      init(exampleGraph(demo, (await resource("./samples.json")).corpora[0].files));
    } else init(await resource("./graph.json"));
  } else {
    const {startHome} = await import("./graph-home.js?v=23");
    startHome({icon, button, resource, openTemporary: graph => init(graph, true)});
  }
} catch {
  $("reader").hidden = false;
  workspace.hidden = true;
  $("stats").textContent = id ? "本浏览器中未找到这张图谱，请返回首页查看或导入备份。" : "图谱加载失败，请刷新页面后重试。";
}
