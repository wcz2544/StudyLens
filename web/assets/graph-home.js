import {el, openDocument} from "./source.js";
import {examples} from "./graph-examples.js";
import {readGraphFile} from "./graph-files.js";
import {generateGraph, planGraph, batchLimit} from "./graph-generate.js";
import {listGraphs, saveGraph, getGraph, renameGraph, deleteGraph, importGraph} from "./graph-store.js";
import {DEFAULT_MODEL_BASE_URLS} from "./model.js?v=2.1";

const $ = (id) => document.getElementById(id);
function message(id, text = "") {
  $(id).textContent = text;
  $(id).hidden = !text;
}

function svg(tag, attrs) {
  const item = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, value);
  return item;
}

// 卡片以头几个知识点的类型配色作示意。完整连线在交互画布上按数据绘制。
function cover(types, variant) {
  const art = svg("svg", {class: "tile-art", "aria-hidden": "true", viewBox: "0 0 300 110"});
  const points = [
    [[144,52],[80,30],[210,28],[202,83],[98,84],[39,62],[64,90],[247,58],[274,31],[133,15],[163,93],[228,12]],
    [[151,56],[88,48],[132,19],[202,26],[214,78],[94,88],[43,72],[52,22],[262,42],[167,96],[235,88]],
    [[150,49],[98,27],[85,79],[169,90],[215,55],[191,14],[57,43],[41,86],[252,85],[248,22],[114,90]],
  ][variant % 3].slice(0, types.length);
  const links = [
    [0,1],[0,2],[0,3],[0,4],[1,5],[4,6],[1,4],[2,7],[7,8],[2,3],[2,9],[3,10],[2,11],
  ];
  if (variant % 3) links.push([0,5],[5,6],[3,8],[4,8],[3,9]);
  for (const [a,b] of links) {
    if (!points[b]) continue;
    art.append(svg("line", {x1: points[a][0], y1: points[a][1], x2: points[b][0], y2: points[b][1]}));
  }
  points.forEach(([cx,cy], i) => {
    art.append(svg("circle", {cx,cy,r: i === 0 ? 14 : i < 5 ? 8 : 5, "data-type": types[i]}));
  });
  return art;
}

export function startHome({icon, button, resource, openTemporary}) {
  $("home").hidden = false;
  // 原文对话框原本位于可全屏的画布中，首页预览时需要移出隐藏的阅读页。
  $("home").append($("document-dialog"));
  let mode = "documents";
  let uploads = [], saved = [], library = [];
  let reading = false, loading = false;
  const shelf = (mine) => {
    $("saved").hidden = !mine;
    $("demos").hidden = mine;
    $("mine").setAttribute("aria-pressed", mine);
    $("examples").setAttribute("aria-pressed", !mine);
  };

  function tile(graph, variant, href) {
    const item = el("article", "tile");
    const link = el("a");
    link.href = href;
    link.dataset.art = variant % 3;
    const head = el("div", "tile-text");
    head.append(el("strong", "", graph.title), icon("arrow"));
    const counts = [graph.nodeCount + " 个知识点", graph.edgeCount + " 条关系"];
    if (graph.mode === "topic") counts.push("AI 生成");
    else if (graph.docCount > 1) counts.push(graph.docCount + " 篇资料");
    link.append(cover(graph.preview, variant), head, el("p", "", counts.join(" · ")));
    item.append(link);
    if (graph.id) {
      const footer = el("div", "tile-footer");
      const actions = el("div", "tile-actions");
      actions.append(button("重命名", "", () => manage(graph, false)), button("删除", "", () => manage(graph, true)));
      footer.append(new Date(graph.updatedAt).toLocaleDateString("zh-CN"), actions);
      item.append(footer);
    }
    return item;
  }

  const comm = {title: "通信与 FPGA", nodeCount: 54, edgeCount: 67, docCount: 9,
    preview: ["topic","method","formula","parameter","topic","concept","application","metric","topic","method","formula","application"]};
  $("demos").append(tile(comm, 0, "graph.html#scl"));
  Object.entries(examples).forEach(([key, g], i) => {
    $("demos").append(tile({title: g.title, nodeCount: g.nodes.length, edgeCount: g.edges.length,
      preview: g.nodes.map(n => n.type)}, i + 1, "graph.html?demo=" + key));
  });

  async function refresh() {
    try {
      saved = await listGraphs();
      $("saved").replaceChildren(...saved.map((graph,i) => tile(graph, i, "graph.html?id=" + graph.id)));
      $("total").textContent = saved.length;
      message("shelf-status");
    } catch (error) { message("shelf-status", error.message); }
    const previous = $("collection").value;
    $("collection").replaceChildren(new Option("内置学习笔记", "samples"), new Option("通信与 FPGA", "public"));
    for (const graph of saved.filter(g => g.docCount)) {
      $("collection").append(new Option("本地 · " + graph.title, graph.id));
    }
    if (previous && [...$("collection").options].some(o => o.value === previous)) $("collection").value = previous;
    else {
      selection++;
      library = [];
      loading = false;
      $("library-items").replaceChildren();
      if (mode === "library") loadLibrary();
    }
  }

  function manage(graph, remove) {
    $("manage-title").textContent = remove ? "删除图谱" : "重命名图谱";
    $("manage-message").textContent = remove ? "将删除《" + graph.title + "》和其中保存的原文，此操作无法撤销。" : "新名称只影响本浏览器中的这份图谱。";
    $("new-name").hidden = remove;
    $("new-name").value = graph.title;
    $("apply").textContent = remove ? "确认删除" : "保存";
    message("manage-error");
    $("apply").onclick = async () => {
      try {
        if (remove) await deleteGraph(graph.id);
        else await renameGraph(graph.id, $("new-name").value);
        $("manage").close();
        await refresh();
      } catch (error) { message("manage-error", error.message); }
    };
    $("manage").showModal();
    if (remove) $("dismiss").focus();
    else $("new-name").select();
  }

  $("dismiss").onclick = () => $("manage").close();
  $("mine").onclick = () => shelf(true);
  $("examples").onclick = () => shelf(false);
  $("restore").onclick = () => $("import-file").click();
  $("import-file").onchange = async () => {
    const file = $("import-file").files[0];
    $("import-file").value = "";
    if (!file) return;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error("JSON 文件不能超过 64 MB。");
      const data = importGraph(await file.text());
      await saveGraph(data);
      await refresh();
      shelf(true);
    } catch (error) { message("shelf-status", error.message); }
  };
  refresh();
  // 后退恢复页面时重新读取索引，防止出现已经删除的卡片。
  window.addEventListener("pageshow", e => { if (e.persisted) refresh(); });

  function row(doc, uploaded) {
    const item = el("div", "doc-row");
    const preview = button(doc.name, "", () => openDocument({...doc, path: "发送前预览"}));
    preview.title = "查看原文 · " + doc.name;
    if (uploaded) item.append(icon("file"));
    else {
      const check = el("input");
      check.type = "checkbox";
      check.setAttribute("aria-label", "选择 " + doc.name);
      check.onchange = () => { doc.selected = check.checked; updateCount(); };
      item.append(check);
    }
    item.append(preview, el("small", "", doc.text.length.toLocaleString("zh-CN") + " 字符"));
    if (uploaded) {
      const remove = button("", "icon-button", () => {
        uploads = uploads.filter(d => d !== doc);
        item.remove();
        message("input-status");
      });
      remove.append(icon("close"));
      remove.setAttribute("aria-label", "移除 " + doc.name);
      item.append(remove);
    }
    return item;
  }

  function updateCount() {
    const count = library.filter(doc => doc.selected).length;
    $("chosen").textContent = "已选 " + count + "/" + library.length;
    $("toggle-docs").textContent = count === library.length ? "清空" : "全选";
  }

  let selection = 0;
  async function loadLibrary() {
    // 切换资料库时清除旧选择。迟到的响应不能覆盖当前选择。
    const token = ++selection;
    const value = $("collection").value;
    library = [];
    loading = true;
    $("library-items").textContent = "正在读取资料…";
    $("chosen").textContent = "";
    $("toggle-docs").disabled = true;
    try {
      const docs = value === "samples" ? (await resource("./samples.json")).corpora[0].files :
        value === "public" ? (await resource("./graph.json")).documents : (await getGraph(value))?.documents;
      if (token !== selection) return;
      if (!docs?.length) throw new Error();
      library = docs.map(({name,title,text}) => ({name, title: title || name.replace(/\.md$/, ""), text}));
      $("library-items").replaceChildren(...library.map(doc => row(doc, false)));
      updateCount();
    } catch {
      if (token === selection) $("library-items").textContent = "无法读取这组资料，请切换知识库或刷新后重试。";
    } finally {
      if (token === selection) {
        loading = false;
        $("toggle-docs").disabled = false;
      }
    }
  }
  $("collection").onchange = loadLibrary;
  $("toggle-docs").onclick = () => {
    const checked = !library.every(d => d.selected);
    for (const d of library) d.selected = checked;
    for (const input of $("library-items").querySelectorAll("input")) input.checked = checked;
    updateCount();
  };

  async function addFiles(files) {
    if (reading || !files.length) return;
    if (uploads.length + files.length > 20) return message("input-status", "一次最多选择 20 份资料。");
    reading = true;
    $("drop").disabled = true;
    const errors = [];
    for (const file of files) {
      $("drop").querySelector("strong").lastChild.textContent = " · 本地解析中…";
      try {
        const doc = await readGraphFile(file);
        if (uploads.some(d => d.text === doc.text)) throw new Error("已选择相同内容的文档。");
        if (uploads.reduce((sum, d) => sum + d.text.length, doc.text.length) > 320000)
          throw new Error("正文总计超过 32 万字符，请减少文件或拆分章节。");
        uploads.push(doc);
        $("uploads").append(row(doc, true));
      } catch (error) { errors.push(file.name + "　" + error.message); }
    }
    reading = false;
    $("drop").disabled = false;
    $("drop").querySelector("strong").lastChild.textContent = " 或拖拽文件到这里";
    if (mode === "documents") message("input-status", errors.join(" "));
  }

  $("drop").onclick = () => $("files").click();
  $("files").onchange = () => {
    addFiles([...$("files").files]);
    $("files").value = "";
  };
  for (const event of ["dragover", "dragleave", "drop"]) {
    $("drop").addEventListener(event, e => {
      e.preventDefault();
      $("drop").classList.toggle("dragging", event === "dragover");
      if (event === "drop") addFiles([...e.dataTransfer.files]);
    });
  }
  $("topic").oninput = () => { $("length").textContent = $("topic").value.length + " / 500"; };
  for (const suggestion of document.querySelectorAll(".suggestions button")) {
    suggestion.onclick = () => {
      $("topic").value = suggestion.textContent;
      $("topic").oninput();
      $("topic").focus();
    };
  }
  for (const item of $("input-modes").children) {
    item.onclick = () => {
      mode = item.dataset.mode;
      for (const other of $("input-modes").children) {
        other.setAttribute("aria-pressed", item === other);
        $("from-" + other.dataset.mode).hidden = item !== other;
      }
      message("input-status");
      if (mode === "library" && !library.length && !loading && $("collection").value) loadLibrary();
    };
  }

  // 用已选择的模式创建发送快照，不把其他面板内容或模型配置保存进图谱。
  function prepare() {
    if ((mode === "documents" && reading) || (mode === "library" && loading)) throw new Error("请等资料读取完毕。");
    const selected = mode === "documents" ? uploads : mode === "library" ? library.filter(d => d.selected) : [];
    const documents = selected.map(({name,title,text}, i) => ({id: "d" + (i + 1), name, title: title.slice(0, 256), text}));
    const topic = mode === "topic" ? $("topic").value.trim() : "";
    const depth = document.querySelector('[name="depth"]:checked').value;
    return {mode, documents, topic, depth};
  }

  const names = ["DeepSeek", "OpenAI", "硅基流动"];
  const models = ["deepseek-flash", "gpt-4o-mini", "Qwen/Qwen2.5-72B-Instruct"];
  DEFAULT_MODEL_BASE_URLS.forEach((url,i) => $("provider").append(new Option(names[i], url)));
  $("model").value = models[0];
  let pending;
  function disclose() {
    $("consent").checked = false;
    const provider = new URL($("provider").value).hostname;
    const what = pending?.mode === "topic" ? "输入的主题" : "所选资料的正文";
    const saved = pending?.mode === "topic" ? "主题图谱" : "图谱和所选原文";
    $("disclosure").textContent = "同意将" + what + "发送至 " + provider + "，可能产生 API 费用。" + saved + "将保存在本浏览器。";
  }
  $("provider").onchange = () => {
    $("key").value = "";
    $("model").value = models[$("provider").selectedIndex];
    disclose();
  };
  function configure(input) {
    pending = input;
    $("review").hidden = $("consent-row").hidden = !input;
    $("settings-title").textContent = input ? "确认生成" : "模型配置";
    $("proceed").textContent = input ? "立即生成" : "使用此配置";
    if (input) {
      const {requests,characters,limit} = planGraph(input);
      const size = input.documents.length;
      const title = input.topic || input.documents[0].title + (size > 1 ? " 等 " + size + " 份资料" : "");
      $("map-name").value = title.replace(/\s+/g, " ").slice(0, 120);
      const source = input.topic ? "主题生成 · 无原文依据" : size + " 份资料";
      const volume = requests === 1 ? "建议模型生成不超过 " + batchLimit(input) + " 个节点"
        : "每批建议 " + batchLimit(input) + " 个节点，整图最多 " + limit + " 个";
      $("plan").textContent = [source, characters.toLocaleString("zh-CN") + " 字符", "预计 " + requests + " 次请求", volume].join(" · ");
    }
    disclose();
    message("config-error");
    $("settings").showModal();
    if (!$("key").value) $("key").focus();
  }
  $("configure").onclick = () => configure(null);
  $("close-settings").onclick = () => $("settings").close();
  $("generate").onclick = () => {
    message("input-status");
    try { configure(prepare()); } catch (error) { message("input-status", error.message); }
  };
  $("proceed").onclick = async () => {
    const config = {baseUrl: $("provider").value, apiKey: $("key").value.trim(), model: $("model").value.trim()};
    if (!config.model || !config.apiKey) return message("config-error", "请填写模型名称和 API Key。");
    if (!pending) {
      $("settings").close();
      $("configure").querySelector("span").textContent = names[$("provider").selectedIndex];
      return;
    }
    const title = $("map-name").value.trim();
    if (!title) return message("config-error", "请填写图谱名称。");
    if (!$("consent").checked) return message("config-error", "请先确认发送的内容和可能产生的费用。");
    $("settings").close();
    const controller = new AbortController();
    const onProgress = (done,total) => {
      $("progress").max = total;
      if (done) $("progress").value = done;
      else $("progress").removeAttribute("value");
      $("working-info").textContent = "已完成 " + done + " / " + total + " 次请求，停止后已发送的请求仍可能计费。";
    };
    $("stop").onclick = () => controller.abort();
    $("working").oncancel = e => { e.preventDefault(); controller.abort(); };
    $("working").showModal();
    onProgress(0, planGraph(pending).requests);
    try {
      const graph = await generateGraph({...pending, config, signal: controller.signal, onProgress});
      const result = {...graph, mode: pending.mode, title};
      $("key").value = "";
      $("stop").disabled = true;
      $("working-info").textContent = "正在保存到本浏览器…";
      try {
        const record = await saveGraph(result);
        location.assign("graph.html?id=" + record.id);
      } catch {
        // 浏览器存储空间不足时仍可阅读和备份，避免再次调用模型。
        result.warnings.unshift("此图谱未能保存，请在离开页面前导出 JSON。");
        $("working").close();
        $("workspace").append($("document-dialog"));
        openTemporary(result);
      }
    } catch (error) {
      $("working").close();
      message("input-status", controller.signal.aborted ? "已停止生成，未继续发送资料。" : error.message);
    }
  };
  window.addEventListener("pagehide", () => {
    $("key").value = "";
    $("working").close();
    $("stop").disabled = false;
  });
}
