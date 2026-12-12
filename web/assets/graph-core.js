// 图上概念来自已审核的 JSON。灰色来源节点仅反映引用，不参与知识关系统计。
export const types = {
  topic: "核心主题", method: "算法方法", formula: "数学公式",
  parameter: "关键参数", metric: "性能指标", document: "文档来源",
};
export const defaultTypes = Object.keys(types).filter((type) => type !== "document");

const shortTitles = {
  "03_译码入门": "译码入门", "01_vivado_flow": "Vivado 验证流程",
  "02_axi_stream": "AXI4-Stream", "03_cdc_fifo": "CDC 与异步 FIFO",
  "04_xdc_clocks": "XDC 时钟约束", "05_timing_summary": "时序报告",
  "06_memory_dsp": "存储与 DSP", "07_ila_debug": "ILA 调试",
  "08_polar_measurement": "Polar 译码测量",
};

export function withSources(graph) {
  const nodes = [...graph.nodes];
  const edges = [...graph.edges];
  for (const doc of graph.documents) {
    const id = "doc-" + doc.id;
    const label = shortTitles[doc.id] || doc.title;
    nodes.push({id, label, type: "document", description: doc.title, aliases: [doc.name, doc.title],
      evidence: [{doc: doc.id, line: 1, quote: doc.title, section: doc.title}]});
    for (const node of graph.nodes) {
      const evidence = node.evidence.filter((ref) => ref.doc === doc.id);
      if (evidence.length) edges.push({source: id, target: node.id, relation: "收录", evidence,
        description: "《" + doc.title + "》提供了与“" + node.label + "”相关的原文。"});
    }
  }
  return {nodes, edges: edges.map((edge, i) => ({...edge, id: "link:" + i}))};
}

const normalize = (s) => s.toLowerCase().replace(/[\s_-]/g, "");

export function searchNodes(nodes, query) {
  const term = normalize(query);
  if (!term) return nodes;
  // 短缩写优先精确匹配（SC 和 SCL），其后才是前缀和子串。
  return nodes.map((node) => {
    const names = [node.label, ...node.aliases].map(normalize);
    const score = Math.min(...names.map((name) =>
      name === term ? 0 : name.startsWith(term) ? 1 : name.includes(term) ? 2 : 3));
    return {node, score};
  }).filter((r) => r.score < 3).sort((a, b) => a.score - b.score).map((r) => r.node);
}

export function filterGraph(graph, docs, categories) {
  const nodes = graph.nodes.filter((node) =>
    categories.has(node.type) && node.evidence.some((ref) => docs.has(ref.doc)));
  const ids = new Set(nodes.map((node) => node.id));
  // 跨文档的关系需要完整证据链，不能仅凭其中一份资料保留结论。
  const edges = graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)
    && edge.evidence.every((ref) => docs.has(ref.doc)));
  return {nodes, edges};
}

export function related(edges, id) {
  return edges.filter((e) => e.source === id || e.target === id)
    .map((e) => ({edge: e, other: e.source === id ? e.target : e.source}));
}

export function neighborhood(graph, center, directOnly = false) {
  const ids = new Set([center]);
  const first = related(graph.edges, center);
  for (const {other} of first) {
    ids.add(other);
    if (directOnly) continue;
    for (const next of related(graph.edges, other)) ids.add(next.other);
  }
  return {nodes: graph.nodes.filter((n) => ids.has(n.id)),
    edges: graph.edges.filter((e) => ids.has(e.source) && ids.has(e.target))};
}

// 为初始示例预留连线文字空间。其余视图按邻接关系动态排布。
const intro = {
  scl: [-42, 18], sc: [-239, -71], crc: [-223, 121], paths: [-62, 209],
  "list-size": [124, 148], polar: [60, -111], comparison: [267, 72],
  "first-latency": [-137, -202], "frame-latency": [5, -242],
  throughput: [157, -233], handshake: [282, -144], backpressure: [280, -42],
};

export function radialLayout(graph, center) {
  if (center === "scl" && graph.nodes.length === Object.keys(intro).length &&
      graph.nodes.every((n) => Object.hasOwn(intro, n.id))) {
    return Object.fromEntries(graph.nodes.map(({id}) => [id, {x: intro[id][0], y: intro[id][1]}]));
  }
  const pos = {[center]: {x: 0, y: 0}};
  const inner = [...new Set(related(graph.edges, center).map((r) => r.other))];
  // 同层间也有连线时，把相邻节点排在一起，以免连线穿过圆心。
  for (let i = 0; i < inner.length - 1; i++) {
    const connected = new Set(related(graph.edges, inner[i]).map((r) => r.other));
    const next = inner.findIndex((key, j) => j > i && connected.has(key));
    if (next > i + 1) inner.splice(i + 1, 0, ...inner.splice(next, 1));
  }
  const seen = new Set([center, ...inner]);
  // 共同邻居只放一次。为每个分支按二跳节点数量分配外环扇区。
  const branches = inner.map((id) => {
    const children = [];
    for (const {other} of related(graph.edges, id)) {
      if (seen.has(other)) continue;
      children.push(other);
      seen.add(other);
    }
    return {id, children, weight: Math.max(2, children.length)};
  });
  const sum = branches.reduce((n, b) => n + b.weight, 0);
  const radius = Math.max(183, sum * 10);
  function place(id, angle, distance) {
    pos[id] = {x: distance * Math.cos(angle), y: distance * Math.sin(angle)};
  }
  let start = -Math.PI / 2;
  for (const {id, children, weight} of branches) {
    const arc = 2 * Math.PI * weight / sum;
    const mid = start + arc / 2;
    place(id, mid, radius);
    const step = Math.min(arc / weight, 0.52);
    children.forEach((child, i) => {
      const offset = (i - (children.length - 1) / 2) * step;
      place(child, mid + offset, radius + 155);
    });
    start += arc;
  }
  return pos;
}
