import {MAX_FILES, splitLinesKeepEnds} from "./core.js";
import {namesNode} from "./graph-core.js?v=22";

const normalized = (text) => text.toLowerCase().replace(/\s+/g, "");
const nodeKey = (node, name = node.label) => node.type + ":" + normalized(name);
const edgeKey = (edge) => JSON.stringify([edge.source, edge.target, normalized(edge.relation)]);

function nextId(items, prefix) {
  const used = new Set(items.map((item) => item.id));
  let counter = 0;
  return () => {
    while (used.has(prefix + ++counter)) { /* 导入的旧图谱可能有编号空缺。 */ }
    return prefix + counter;
  };
}

function finish(graph, warnings) {
  if (!graph.nodes.length) throw new Error("移除后图谱将没有知识点，请先添加其他资料。");
  if (graph.nodes.length > 300 || graph.edges.length > 600) {
    throw new Error("合并后超过 300 个知识点或 600 条关系，请缩小范围。");
  }
  graph.warnings = [...new Set([...(graph.warnings ?? []), ...warnings])].slice(-32);
  return graph;
}

// 只与已有知识点匹配。先统计两边的所有别名，避免按顺序将 ML 归给第一个全称。
function matcher(nodes, additions, warnings) {
  const names = new Map(), owners = new Map();
  function index(map, key, item) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(item);
  }
  for (const node of nodes) index(names, nodeKey(node), node);
  for (const node of [...nodes, ...additions]) {
    for (const alias of node.aliases) {
      const key = nodeKey(node, alias);
      if (key !== nodeKey(node)) index(owners, key, nodeKey(node));
    }
  }
  const ambiguous = "部分同名知识点或别名存在歧义，已保留为独立节点，请核对。";
  if ([...owners.values()].some((set) => set.size > 1)) warnings.add(ambiguous);
  return (node) => {
    const key = nodeKey(node);
    const candidates = new Set(names.get(key));
    if (!candidates.size) {
      // 仅接受一方的主名称是另一方明确且唯一的别名，两个全称共用缩写不能合并。
      const targets = owners.get(key);
      if (targets?.size === 1) {
        for (const match of names.get([...targets][0]) ?? []) candidates.add(match);
      }
      for (const alias of node.aliases) {
        const term = nodeKey(node, alias);
        if (owners.get(term)?.size !== 1) continue;
        for (const match of names.get(term) ?? []) candidates.add(match);
      }
    }
    if (candidates.size > 1) warnings.add(ambiguous);
    return candidates.size === 1 ? [...candidates][0] : null;
  };
}

function addEvidence(record, item, warnings) {
  for (const ref of item.evidence) {
    if (record.evidence.some((other) => other.doc === ref.doc && other.line === ref.line
      && other.quote === ref.quote)) continue;
    if (record.evidence.length >= 40) warnings.add("部分记录已达 40 处引文上限，未收录超出的新引文。");
    else record.evidence.push(ref);
  }
}

// 与旧图的编号可以相同，但本次抽取内部的编号必须唯一，关系不能借用旧图的端点。
function checkBatch({nodes, edges}) {
  const ids = new Set();
  for (const node of nodes) {
    if (!node.id || ids.has(node.id)) throw new Error("新增知识点编号无效或重复。");
    if (node.aliases.length > 20) throw new Error("新增知识点的别名超过 20 个。");
    ids.add(node.id);
  }
  if (!ids.size) throw new Error("未提取到有效的知识点。");
  if (edges.some((edge) => !ids.has(edge.source) || !ids.has(edge.target))) {
    throw new Error("新增关系缺少有效的知识点。");
  }
}

function combine(graph, incoming, warnings, allocate, anchor = null, centerId = null) {
  const match = matcher(graph.nodes, incoming.nodes, warnings);
  const ids = new Map();
  for (const node of incoming.nodes) {
    const id = node.id;
    if (node === anchor) {
      ids.set(id, centerId);
      continue;
    }
    const existing = match(node);
    if (!existing) {
      node.id = allocate();
      graph.nodes.push(node);
      ids.set(id, node.id);
      continue;
    }
    ids.set(id, existing.id);
    // 扩展只新增分支。文档可以补充引文，但不能用模型输出覆盖人工说明和别名。
    if (anchor) continue;
    addEvidence(existing, node, warnings);
    if (existing.origin) continue;
    if (!existing.description) existing.description = node.description;
    const names = new Set([existing.label, ...existing.aliases].map(normalized));
    for (const name of [node.label, ...node.aliases]) {
      if (names.has(normalized(name))) continue;
      if (existing.aliases.length >= 20) {
        warnings.add("部分知识点已达 20 个别名上限，未收录超出的新别名。");
        break;
      }
      existing.aliases.push(name);
      names.add(normalized(name));
    }
  }
  const edges = new Map(graph.edges.map((edge) => [edgeKey(edge), edge]));
  for (const edge of incoming.edges) {
    edge.source = ids.get(edge.source);
    edge.target = ids.get(edge.target);
    if (edge.source === edge.target) {
      warnings.add("已过滤合并后指向自身的关系。");
      continue;
    }
    const key = edgeKey(edge);
    if (edges.has(key)) addEvidence(edges.get(key), edge, warnings);
    else {
      graph.edges.push(edge);
      edges.set(key, edge);
    }
  }
}

function detach(graph, doc, warnings) {
  // 跨文档关系可能由多篇原文共同推导。任何一段缺失都不能沿用旧结论。
  const protectedIds = new Map();
  graph.edges = graph.edges.filter((edge) => {
    const kept = edge.evidence.filter((ref) => ref.doc !== doc);
    if (!edge.origin && kept.length !== edge.evidence.length) {
      if (kept.length) warnings.add("部分跨文档关系的依据不再完整，已撤下这些关系。");
      return false;
    }
    edge.evidence = kept;
    if (edge.origin) {
      for (const id of [edge.source, edge.target]) {
        if (!protectedIds.has(id) || edge.origin === "manual") protectedIds.set(id, edge.origin);
      }
    }
    return true;
  });
  graph.nodes = graph.nodes.filter((node) => {
    const count = node.evidence.length;
    node.evidence = node.evidence.filter((ref) => ref.doc !== doc);
    if (node.origin || node.evidence.length === count) return true;
    if (!node.evidence.length && !protectedIds.has(node.id)) return false;
    // 旧说明可能引用刚撤下的资料。若新资料再次提到同名节点，合并时再补说明。
    node.description = "";
    // 别名若只出现在已撤下的文档里，不能再作为匹配下一批资料的依据。
    node.aliases = node.aliases.filter((label) =>
      node.evidence.some((ref) => namesNode(ref.quote, {label, aliases: []})));
    return true;
  });
  const ids = new Set(graph.nodes.map((node) => node.id));
  graph.edges = graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  return protectedIds;
}

export function mergeDocuments(graph, incoming, replaceId = null) {
  if (!["documents", "library"].includes(graph.mode)) throw new Error("仅文档或知识库图谱可以更新资料。");
  const result = structuredClone(graph);
  const warnings = new Set(incoming?.warnings);
  const replacing = replaceId !== null;
  const index = result.documents.findIndex((doc) => doc.id === replaceId);
  if (replacing && index < 0) throw new Error("要更新的资料已不存在。");
  if (!incoming && (!replacing || graph.documents.length === 1)) {
    throw new Error("图谱至少需要保留一份资料。");
  }
  const protectedIds = replacing && detach(result, replaceId, warnings);
  if (!incoming) result.documents.splice(index, 1);
  else {
    const added = structuredClone(incoming);
    checkBatch(added);
    if (!added.documents.length || (replacing && added.documents.length !== 1)) {
      throw new Error("请选择资料，替换时只能选择一份。");
    }
    // 每次生成都可能从 d1 开始编号。先建立本批映射，禁止引用旧图中的同号原文。
    const allocate = nextId(result.documents, "d");
    const sources = new Map();
    for (const doc of added.documents) {
      if (!doc.id || sources.has(doc.id)) throw new Error("新增资料编号无效或重复。");
      const id = replacing ? replaceId : allocate();
      sources.set(doc.id, {id, lines: splitLinesKeepEnds(doc.text)});
      doc.id = id;
      if (replacing) result.documents[index] = doc;
      else result.documents.push(doc);
    }
    if (result.documents.length > MAX_FILES || result.documents.reduce((n, d) => n + d.text.length, 0) > 320000) {
      throw new Error("合并后资料超过 20 份或 32 万字符，请减少资料。");
    }
    for (const item of [...added.nodes, ...added.edges]) {
      if (!item.evidence.length) throw new Error("新增记录缺少原文引用。");
      if (item.evidence.length > 40) throw new Error("新增记录的原文引用超过 40 处。");
      // 此入口只接收从本次文档提取的内容，不能借用手动或 AI 扩展的来源标记。
      delete item.origin;
      item.evidence = item.evidence.map((ref) => {
        const source = sources.get(ref.doc);
        if (!Number.isInteger(ref.line) || typeof ref.quote !== "string" || !ref.quote.trim()
            || !source?.lines[ref.line - 1]?.trimEnd().includes(ref.quote)) {
          throw new Error("新增记录的引文与资料原文或行号不符。");
        }
        return {...ref, doc: source.id};
      });
    }
    // 预览阶段保留原图的全部编号，防止替换后把当前选中的节点指向无关的新节点。
    combine(result, added, warnings, nextId(graph.nodes, "n"));
  }
  // 人工或扩展关系即使失去最后一份原文也应能打开，只保留必要的端点名称。
  if (protectedIds) {
    for (const node of result.nodes) {
      if (node.origin || node.evidence.length) continue;
      node.origin = protectedIds.get(node.id);
      warnings.add("为保留手动编辑或 AI 扩展的关系，部分知识点仅保留名称，已移除失效的原文与说明。");
    }
  }
  return finish(result, warnings);
}

function findAnchor(nodes, center, existing) {
  const same = nodes.filter((node) => normalized(node.label) === normalized(center.label));
  if (same.length === 1) return same[0];
  // 模型可能返回唯一但完全无关的核心主题。只有名称或明确别名唯一命中时才连接。
  const aliases = nodes.filter((node) => node.aliases.some((name) => normalized(name) === normalized(center.label))
    || center.aliases.some((name) => normalized(name) === normalized(node.label)));
  if (!same.length && aliases.length === 1) {
    const candidate = aliases[0];
    const keys = new Set([center.label, candidate.label].map(normalized));
    // 新批次中的唯一缩写，在原图里也可能同时属于两个不同的概念。
    const ambiguous = existing.some((node) => node !== center &&
      [node.label, ...node.aliases].some((name) => keys.has(normalized(name))));
    if (!ambiguous) return candidate;
  }
  throw new Error("无法确定扩展的中心知识点，未合并本次结果。");
}

export function mergeExpansion(graph, centerId, incoming) {
  const center = graph.nodes.find((node) => node.id === centerId);
  if (!center) throw new Error("要扩展的知识点已不存在。");
  if (incoming.documents.length) throw new Error("AI 扩展仅接受主题生成的结果。");
  const warnings = new Set(incoming.warnings);
  const added = structuredClone(incoming);
  checkBatch(added);
  const anchor = findAnchor(added.nodes, center, graph.nodes);
  // 顺着关系双向遍历，只保留模型确实连接到中心的分支，不编造连线。
  const connected = new Set([anchor.id]);
  for (const id of connected) {
    for (const edge of added.edges) {
      if (edge.source === id) connected.add(edge.target);
      if (edge.target === id) connected.add(edge.source);
    }
  }
  if (connected.size < added.nodes.length) warnings.add("已跳过与扩展中心无关的独立分支。");
  added.nodes = added.nodes.filter((node) => connected.has(node.id));
  added.edges = added.edges.filter((edge) => connected.has(edge.source) && connected.has(edge.target));
  for (const item of [...added.nodes, ...added.edges]) {
    item.origin = "expansion";
    item.evidence = [];
  }
  const result = structuredClone(graph);
  combine(result, added, warnings, nextId(graph.nodes, "n"), anchor, centerId);
  if (result.edges.length === graph.edges.length) throw new Error("没有与中心相连的新关系，当前图谱未变更。");
  return finish(result, warnings);
}
