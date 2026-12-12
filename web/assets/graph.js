import {el, openDocument} from "./source.js";
import {types, defaultTypes, withSources, filterGraph, searchNodes, neighborhood, related} from "./graph-core.js?v=2";
import {createView} from "./graph-view.js?v=2";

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
  link.download = "StudyLens-通信与FPGA." + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function init(data) {
  const all = withSources(data);
  const docs = new Map(data.documents.map((doc) => [doc.id, doc]));
  const nodes = new Map(all.nodes.map((n) => [n.id, n]));
  let sources = new Set(docs.keys());
  let categories = new Set(defaultTypes);
  let filtered, visible;
  let current = location.hash.slice(1) || "scl";
  if (current.startsWith("doc-")) {
    current = all.nodes.find((n) => encodeURIComponent(n.id) === current)?.id;
    categories.add("document");
  }
  let focused = true;
  const palette = {};
  const compact = matchMedia("(max-width: 1130px)");
  const narrow = matchMedia("(max-width: 580px)");
  narrow.addEventListener("change", render);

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
  $("stats").replaceChildren();
  for (const [name, count, unit] of [
    ["book", docs.size, "篇资料"], ["layers", data.nodes.length, "个知识点"], ["link", data.edges.length, "条关系"],
  ]) {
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
    label.append(icon("file"), nodes.get("doc-" + doc.id).label, check);
    $("documents").append(label);
  }
  for (const [key, label] of Object.entries(types)) {
    const item = button("", "type-key", () => {
      if (categories.has(key)) categories.delete(key);
      else categories.add(key);
      applyFilters();
    });
    item.dataset.type = key;
    item.append(dot(key), label, el("span", "type-count"), icon("eye"));
    $("types").append(item);
  }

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
  $("theme").onclick = () => {
    const dark = !document.documentElement.classList.contains("dark");
    setTheme(dark);
    readColors();
    view.recolor();
    try { localStorage.setItem(themeKey, dark ? "dark" : "light"); } catch { /* 仅当前页面 */ }
  };
  $("theme").disabled = false;

  function applyFilters(initial = false) {
    for (const check of $("documents").querySelectorAll("input")) check.checked = sources.has(check.value);
    const complete = sources.size === docs.size;
    $("all-docs").textContent = complete ? "清空" : "全选";
    const available = filterGraph(all, sources, new Set(Object.keys(types)));
    for (const item of $("types").children) {
      const type = item.dataset.type;
      const enabled = categories.has(type);
      item.setAttribute("aria-pressed", String(enabled));
      item.title = (enabled ? "隐藏" : "显示") + types[type];
      item.querySelector("use").setAttribute("href", enabled ? "#i-eye" : "#i-hide");
      item.querySelector(".type-count").textContent = available.nodes.filter((n) => n.type === type).length;
    }
    filtered = filterGraph(all, sources, categories);
    // 切换资料后优先选择有邻居的概念，避免聚焦在筛选产生的孤点上。
    if (!filtered.nodes.some((n) => n.id === current) ||
        (!initial && filtered.edges.length && !related(filtered.edges, current).length)) {
      current = filtered.edges[0]?.source || filtered.nodes[0]?.id;
    }
    if (!initial && !filtered.edges.length) focused = false;
    popover(search, $("results"), false);
    render();
  }

  function render() {
    visible = focused && current ? neighborhood(filtered, current, narrow.matches) : filtered;
    $("focus").setAttribute("aria-pressed", String(focused));
    $("overview").setAttribute("aria-pressed", String(!focused));
    $("visible-count").textContent = visible.nodes.length + " 节点 · " + visible.edges.length + " 连线";
    $("empty").hidden = Boolean(current);
    $("ask").parentElement.hidden = !current;
    for (const id of ["png", "focus", "overview", "minus", "plus", "fit"]) $(id).disabled = !current;
    view.draw(visible, current, focused);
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
    const section = group("原文出处", record.evidence.length, "book");
    for (const ref of record.evidence) {
      const doc = docs.get(ref.doc);
      const link = button("", "citation", () => {
        openDocument({...doc, origin: doc.path.startsWith("data/fpga_notes/") ? "FPGA 工程笔记" : "译码入门"},
          {startLine: ref.line, endLine: ref.line, quote: ref.quote});
      });
      const head = el("div", "citation-head");
      head.append(icon("file"), el("span", "", doc.name), el("span", "", "第 " + ref.line + " 行"));
      const foot = el("div", "citation-head");
      foot.append(el("small", "", ref.section), el("b", "", "查看原文 ↗"));
      link.append(head, el("p", "", ref.quote), foot);
      section.append(link);
    }
    $("ask").href = "assistant.html#question=" + encodeURIComponent(question);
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
    history.replaceState(null, "", "#" + (n.type === "document" ? encodeURIComponent(n.id) : n.id));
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
    top.append(el("h3", "", n.label), jump);
    inspector.replaceChildren(heading, top);
    const aliases = n.aliases.filter((s) => !n.label.toLowerCase().includes(s.toLowerCase()));
    if (aliases.length) {
      const names = el("p", "aliases");
      names.append(...aliases.map((name) => el("span", "", name)));
      inspector.append(names);
    }
    inspector.append(el("p", "description", n.description));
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
      relation.title = "查看关系依据";
      relation.setAttribute("aria-label", [nodes.get(edge.source).label, edge.relation, nodes.get(edge.target).label, "查看依据"].join(" "));
      row.append(nodeButton(other), relation);
      connections.append(row);
    }
    if (!neighbors.length) connections.append(el("p", "small", "当前筛选范围内没有相连的知识点。"));
    showEvidence(n, "请根据笔记解释" + n.label + "。");
  }

  function showEdge(id) {
    const edge = visible.edges.find((e) => e.id === id);
    if (!edge) return;
    view.select(current, id);
    const heading = el("div", "detail-heading");
    const title = el("h2");
    title.append(icon("link"), "关系依据");
    heading.append(title, button("返回知识点", "link", () => choose(current)));
    const flow = el("div", "edge-flow");
    const relation = el("span", "kind");
    relation.append(icon("arrow"), edge.relation);
    flow.append(nodeButton(edge.source), relation, nodeButton(edge.target));
    inspector.replaceChildren(heading, flow, el("p", "description", edge.description));
    showEvidence(edge, nodes.get(edge.source).label + "和" + nodes.get(edge.target).label + "有什么关系？");
  }

  function reset() {
    sources = new Set(docs.keys());
    categories = new Set(defaultTypes);
    current = "scl";
    focused = true;
    applyFilters(true);
  }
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
  $("json").onclick = () => download(new Blob([JSON.stringify(data, null, 2)], {type: "application/json"}), "json");
  $("help").onclick = () => $("guide").showModal();
  $("close-guide").onclick = () => $("guide").close();
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".search-bar")) popover(search, results, false);
    if (!event.target.closest("#export")) popover($("export"), $("downloads"), false);
  });
  document.addEventListener("keydown", (event) => {
    if (document.querySelector("dialog[open]")) return;
    if (event.key === "/" && !event.ctrlKey && !event.altKey && !event.metaKey && event.target !== search) {
      event.preventDefault();
      search.focus();
    }
    if (event.key !== "Escape") return;
    if (results.hidden && !document.fullscreenElement) fullscreen(false);
    popover(search, results, false);
    popover($("export"), $("downloads"), false);
  });
  applyFilters(true);
  $("export").disabled = false;
  $("help").disabled = false;
}

try {
  const response = await fetch("./graph.json");
  if (!response.ok) throw new Error("HTTP " + response.status);
  init(await response.json());
} catch (error) {
  console.error(error);
  workspace.hidden = true;
  $("stats").textContent = "图谱加载失败，请刷新页面后重试。";
}
