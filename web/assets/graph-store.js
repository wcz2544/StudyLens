import {splitLinesKeepEnds} from "./core.js";
import {defaultTypes} from "./graph-core.js?v=21";

const nodeTypes = new Set(defaultTypes);

function check(ok, message = "图谱格式不正确，请选择由 StudyLens 导出的 JSON 文件。") {
  if (!ok) throw new Error(message);
}

function list(items, max) {
  check(Array.isArray(items) && items.length <= max);
  return items;
}

function text(value, max, optional = false) {
  check(typeof value === "string" && value.length <= max && (optional || value.trim()));
  return value;
}

function titleOf(title) {
  check(typeof title === "string" && title.trim() && title.trim().length <= 120, "图谱名称请填写 1 至 120 个字符。");
  return title.trim();
}

// 统一重编文档和节点编号。旧版公开图谱使用文件名、术语等作 ID，
// 新图谱只向视图传递短编号，也避免把导入文件内的任意字符串放入 URL。
function assign(ids, key, prefix) {
  text(key, 256);
  check(!ids.has(key), "图谱中有重复编号。");
  const id = prefix + (ids.size + 1);
  ids.set(key, id);
  return id;
}

// 保存和导入都走同一份字段白名单，不复制模型配置、文件路径、旧记录 ID 等。
function cleanGraph(value) {
  check(value && typeof value === "object");
  const legacy = value.mode === undefined && value.versions && typeof value.versions === "object";
  const mode = legacy ? "library" : value.mode;
  check(["topic", "documents", "library"].includes(mode));
  const title = titleOf(legacy ? "通信与 FPGA" : value.title);
  const topic = mode === "topic";
  const docIds = new Map(), nodeIds = new Map(), lines = new Map();
  let characters = 0;
  const documents = list(value.documents, 20).map((doc) => {
    const id = assign(docIds, doc?.id, "d");
    characters += text(doc.text, 320000).length;
    check(characters <= 320000, "图谱原文过长。");
    lines.set(id, splitLinesKeepEnds(doc.text));
    return {id, name: text(doc.name, 1024), title: text(doc.title, 2048), text: doc.text};
  });
  check(topic === (documents.length === 0), "图谱模式和来源文档不匹配。");

  function evidence(refs) {
    check((list(refs, 40).length === 0) === topic, "图谱模式和原文引用不匹配。");
    return refs.map((ref) => {
      const doc = docIds.get(ref?.doc);
      const line = ref?.line;
      const quote = text(ref?.quote, 800);
      check(Number.isInteger(line) && line >= 1 && lines.get(doc)?.[line - 1]?.trimEnd().includes(quote),
        "图谱引用与文档原文或行号不符。");
      return {doc, line, quote, section: text(ref.section ?? "", 512, true)};
    });
  }

  const nodes = list(value.nodes, 300).map((n) => {
    const id = assign(nodeIds, n?.id, "n");
    check(nodeTypes.has(n.type), "图谱包含未知的节点类型。");
    return {
      id, label: text(n.label, 128), type: n.type,
      aliases: list(n.aliases ?? [], 20).map((a) => text(a, 200)),
      description: text(n.description, 1024, true), evidence: evidence(n.evidence),
    };
  });
  check(nodes.length, "图谱中没有知识点。");
  const edges = list(value.edges, 600).map((e) => {
    const source = nodeIds.get(e?.source), target = nodeIds.get(e?.target);
    check(source && target && source !== target, "图谱关系引用了无效的节点。");
    return {
      source, target, relation: text(e.relation, 64),
      description: text(e.description, 1024, true), evidence: evidence(e.evidence),
    };
  });
  const warnings = list(value.warnings ?? [], 32).map((w) => text(w, 1024));
  return {title, mode, documents, nodes, edges, warnings};
}

export function importGraph(jsonString) {
  text(jsonString, 64 * 1024 * 1024);
  let value;
  try {
    value = JSON.parse(jsonString.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("无法读取图谱，请检查 JSON 文件是否完整。");
  }
  return cleanGraph(value);
}

export function exportGraph(graph) {
  return JSON.stringify(cleanGraph(graph));
}

// 列表只读摘要，避免每次打开首页都把所有历史文档加载进内存。
function summary({id, title, mode, updatedAt, nodes, edges, documents}) {
  return {
    id, title, mode, updatedAt, nodeCount: nodes.length, edgeCount: edges.length,
    docCount: documents.length, preview: nodes.slice(0, 12).map((n) => n.type),
  };
}

const stores = ["graphs", "summaries"];
const unavailable = "无法访问本地图谱，请检查浏览器的站点存储权限和可用空间。";

function openStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("studylens.graphs", 1);
    request.onupgradeneeded = () => {
      for (const name of stores) request.result.createObjectStore(name, {keyPath: "id"});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// 正文与摘要必须同时提交。仅当事务完成才返回，避免写入请求成功后因配额不足而丢失数据。
async function transaction(mode, action) {
  let db;
  try {
    db = await openStore();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      tx.onabort = () => reject(tx.error);
      const request = action(tx.objectStore("graphs"), tx.objectStore("summaries"));
      tx.oncomplete = () => resolve(request?.result);
    });
  } catch {
    throw new Error(unavailable);
  } finally {
    db?.close();
  }
}

export async function saveGraph(graph) {
  const record = {...cleanGraph(graph), id: crypto.randomUUID(), updatedAt: Date.now()};
  await transaction("readwrite", (graphs, summaries) => {
    graphs.add(record);
    summaries.add(summary(record));
  });
  return record;
}

export async function listGraphs() {
  const rows = await transaction("readonly", (_, summaries) => summaries.getAll());
  return rows.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getGraph(id) {
  return transaction("readonly", (graphs) => graphs.get(id));
}

export async function renameGraph(id, title) {
  const name = titleOf(title);
  const record = await transaction("readwrite", (graphs, summaries) => {
    const request = graphs.get(id);
    request.onsuccess = () => {
      const current = request.result;
      if (!current) return;
      current.title = name;
      current.updatedAt = Date.now();
      graphs.put(current);
      summaries.put(summary(current));
    };
    return request;
  });
  if (!record) throw new Error("这张图谱已被删除。");
  return record;
}

export async function deleteGraph(id) {
  await transaction("readwrite", (graphs, summaries) => {
    graphs.delete(id);
    summaries.delete(id);
  });
}
