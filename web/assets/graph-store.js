import {splitLinesKeepEnds} from "./core.js";
import {defaultTypes} from "./graph-core.js?v=22";

const nodeTypes = new Set(defaultTypes);

// 未学习是默认值，旧备份和没有学习记录的节点仍使用原来的结构。
function studyFields(study) {
  if (study === undefined) return {};
  check(study === "learning" || study === "mastered", "图谱包含未知的学习状态。");
  return {study};
}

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

  // 来源只允许这两种显式标记。手动编辑或 AI 扩展可以没有引用，
  // 但一旦附带引用，就必须像原始抽取结果一样逐条核对。
  function provenance({origin, evidence: refs}) {
    check(origin === undefined || origin === "manual" || origin === "expansion", "图谱包含未知的内容来源。");
    const count = list(refs, 40).length;
    check(topic ? count === 0 : count > 0 || origin !== undefined, "图谱模式和原文引用不匹配。");
    const evidence = refs.map((ref) => {
      const doc = docIds.get(ref?.doc);
      const line = ref?.line;
      const quote = text(ref?.quote, 800);
      check(Number.isInteger(line) && line >= 1 && lines.get(doc)?.[line - 1]?.trimEnd().includes(quote),
        "图谱引用与文档原文或行号不符。");
      return {doc, line, quote, section: text(ref.section ?? "", 512, true)};
    });
    return origin === undefined ? {evidence} : {origin, evidence};
  }

  const nodes = list(value.nodes, 300).map((n) => {
    const id = assign(nodeIds, n?.id, "n");
    check(nodeTypes.has(n.type), "图谱包含未知的节点类型。");
    return {
      id, label: text(n.label, 128), type: n.type,
      aliases: list(n.aliases ?? [], 20).map((a) => text(a, 200)),
      description: text(n.description, 1024, true), ...provenance(n), ...studyFields(n.study),
    };
  });
  check(nodes.length, "图谱中没有知识点。");
  const edges = list(value.edges, 600).map((e) => {
    const source = nodeIds.get(e?.source), target = nodeIds.get(e?.target);
    check(source && target && source !== target, "图谱关系引用了无效的节点。");
    return {
      source, target, relation: text(e.relation, 64),
      description: text(e.description, 1024, true), ...provenance(e),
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
    mastered: nodes.filter(n => n.study === "mastered").length,
    learning: nodes.filter(n => n.study === "learning").length,
  };
}

const stores = ["graphs", "summaries", "undo"];
const unavailable = "无法访问本地图谱，请检查浏览器的站点存储权限和可用空间。";
const blocked = new Error("本地图谱正在升级，请关闭其他 StudyLens 标签页后重试。");

function openStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("studylens.graphs", 2);
    let cancelled = false;
    request.onblocked = () => {
      cancelled = true;
      reject(blocked);
    };
    request.onupgradeneeded = () => {
      // 旧标签页关闭后，已向用户报告失败的请求仍可能继续，交给下次重试升级。
      if (cancelled) return request.transaction.abort();
      const db = request.result;
      for (const name of stores) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, {keyPath: "id"});
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (cancelled) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
  });
}

// 正文、摘要与撤销记录必须同时提交。仅当事务完成才返回，避免配额不足导致部分写入。
async function transaction(mode, action) {
  let db;
  try {
    db = await openStore();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      tx.onabort = () => reject(tx.error);
      let request;
      try {
        request = action(...stores.map((name) => tx.objectStore(name)));
      } catch (error) {
        tx.abort();
        reject(error);
      }
      tx.oncomplete = () => resolve(request?.result);
    });
  } catch (error) {
    if (error === blocked) throw error;
    throw new Error(unavailable);
  } finally {
    db?.close();
  }
}

export async function saveGraph(graph) {
  const record = {...cleanGraph(graph), id: crypto.randomUUID(), updatedAt: Date.now(), canUndo: false};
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
  const graph = await transaction("readonly", (graphs) => graphs.get(id));
  if (graph) graph.canUndo ??= false;
  return graph;
}

// 在同一个读写事务内比较版本并落盘，避免两个标签页同时修改时后者覆盖前者。
async function changeGraph({id, updatedAt}, operation, value) {
  check(typeof id === "string" && id && (operation === "rename" || Number.isSafeInteger(updatedAt)),
    "缺少本地图谱编号或版本，请刷新后重试。");
  let record, error;
  await transaction("readwrite", (graphs, summaries, undo) => {
    const request = graphs.get(id);
    request.onsuccess = () => {
      const current = request.result;
      if (!current) {
        error = "这张图谱已被删除。";
        return;
      }
      if (operation !== "rename" && current.updatedAt !== updatedAt) {
        error = "图谱已在其他页面更新，请刷新后重试。";
        return;
      }

      function write(content, canUndo) {
        // 同一毫秒连续写入或系统时钟回拨时，版本也必须严格递增。
        const next = Math.max(Date.now(), current.updatedAt + 1);
        record = {...content, id, updatedAt: next, canUndo};
        graphs.put(record);
        summaries.put(summary(record));
      }
      if (operation === "rename") {
        write({...current, title: value}, current.canUndo ?? false);
      } else if (operation === "study") {
        const node = current.nodes.find(n => n.id === value.nodeId);
        if (!node) { error = "知识点已不存在，请刷新后重试。"; return; }
        if (value.study) node.study = value.study;
        else delete node.study;
        write(current, current.canUndo ?? false);
      } else if (operation === "update") {
        // 内容保存后节点按数组位置重新编号。保留反向映射，使撤销内容时仍能沿用后续学习进度。
        undo.put({...current, previousIds: value.ids});
        write(value.content, true);
      } else {
        const previous = undo.get(id);
        previous.onsuccess = () => {
          if (!previous.result) {
            error = "这张图谱没有可撤销的改动。";
            return;
          }
          // 重命名独立于内容编辑。撤销只恢复上一份内容，并消费掉这次机会。
          const {previousIds, ...restored} = previous.result;
          if (previousIds) {
            const byId = new Map(restored.nodes.map(n => [n.id, n]));
            current.nodes.forEach((n, i) => {
              const target = byId.get(previousIds[i]);
              if (!target) return;
              if (n.study) target.study = n.study;
              else delete target.study;
            });
          }
          write({...restored, title: current.title}, false);
          undo.delete(id);
        };
      }
    };
  });
  if (error) throw new Error(error);
  return record;
}

export async function updateGraph(graph) {
  return changeGraph(graph, "update", {content: cleanGraph(graph), ids: graph.nodes.map(n => n.id)});
}

export async function markStudy(graph, nodeId, study) {
  return changeGraph(graph, "study", {nodeId, ...studyFields(study)});
}

export async function undoGraph(graph) {
  return changeGraph(graph, "undo");
}

export async function renameGraph(id, title) {
  return changeGraph({id}, "rename", titleOf(title));
}

export async function deleteGraph(id) {
  await transaction("readwrite", (graphs, summaries, undo) => {
    graphs.delete(id);
    summaries.delete(id);
    undo.delete(id);
  });
}
