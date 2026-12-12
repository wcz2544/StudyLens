// 灰色来源节点仅反映引用，不参与知识关系统计。
export const types = {
  topic: "核心主题", concept: "基础概念", method: "方法与技术", formula: "公式与定理",
  parameter: "关键参数", metric: "性能指标", entity: "人物与组织", event: "事件与时间",
  application: "应用与案例", document: "文档来源",
};
export const defaultTypes = Object.keys(types).filter((type) => type !== "document");

// 英文缩写按完整术语匹配，避免把 SCL 当作 SC 的证据。
export function namesNode(text, node) {
  return [node.label, ...node.aliases].some(term => /^[a-z0-9_-]+$/i.test(term)
    ? new RegExp("(^|[^a-z0-9_])" + term + "($|[^a-z0-9_])", "i").test(text)
    : text.toLowerCase().replace(/\s+/g, "").includes(term.toLowerCase().replace(/\s+/g, "")));
}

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
    // 上传资料的标题可能来自文件名。文档节点直接展示第一条有内容的行。
    const lines = doc.text?.split("\n");
    const first = lines?.findIndex((line) => line.trim()) ?? -1;
    const quote = first === -1 || lines[first].replace(/^#{1,6}\s+/, "").trim() === doc.title
      ? doc.title : lines[first].trim().slice(0, 120);
    nodes.push({id, label, type: "document", description: doc.title, aliases: [doc.name, doc.title],
      evidence: [{doc: doc.id, line: first + 1 || 1, quote, section: doc.title}]});
    for (const node of graph.nodes) {
      const evidence = node.evidence.filter((ref) => ref.doc === doc.id);
      if (evidence.length) edges.push({source: id, target: node.id, relation: "收录", evidence,
        description: "《" + doc.title + "》提供了与“" + node.label + "”相关的原文。"});
    }
  }
  const result = {nodes, edges: edges.map((edge, i) => ({...edge, id: "link:" + i}))};
  if (graph.mode === "topic") result.topic = true;
  return result;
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

export function filterGraph(graph, docs, categories, supplements = true) {
  // 手动补充与 AI 扩展可以没有文档来源。主题图谱本身就没有原文。
  const independent = item => supplements && item.origin && item.evidence.length === 0;
  const nodes = graph.nodes.filter((node) =>
    categories.has(node.type) && (graph.topic || independent(node) || node.evidence.some((ref) => docs.has(ref.doc))));
  const ids = new Set(nodes.map((node) => node.id));
  // 跨文档的关系需要完整证据链，不能仅凭其中一份资料保留结论。
  const edges = graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)
    && (graph.topic || independent(edge) || (edge.evidence.length && edge.evidence.every((ref) => docs.has(ref.doc)))));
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
  scl: [-38, 26], sc: [-259, -67], crc: [-248, 134], paths: [-71, 215],
  "list-size": [128, 162], polar: [67, -120], comparison: [275, 82],
  "first-latency": [-164, -201], "frame-latency": [-8, -249],
  throughput: [156, -240], handshake: [295, -158], backpressure: [302, -44],
};

export function labelWidth(label) {
  // 英文与中文混排时按近似字宽预留内边距，绘制和排布使用同一尺寸。
  const units = [...label].reduce((total, c) => total + (c.charCodeAt(0) > 127 ? 1 : .56), 0);
  return Math.min(168, Math.round(units * 15 + 30));
}

export function radialLayout(graph, center, aspect = 1) {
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
  const radius = Math.max(191, sum * 10);
  const stretch = Math.min(1.5, Math.max(1, aspect));
  function place(id, angle, distance) {
    pos[id] = {x: distance * Math.cos(angle) * stretch, y: distance * Math.sin(angle)};
  }
  let start = inner.length === 2 && graph.nodes.length === 3 ? -Math.PI / 4 : -Math.PI / 2;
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
  // 显示文档来源时，同一扇区可能挤入多条长标签。只向外让开，保证处理过的标签不再重叠。
  const placed = inner.map((id) => ({...pos[id], w: 90, h: 90}));
  const outer = graph.nodes.filter((n) => n.id !== center && !inner.includes(n.id));
  outer.sort((a, b) => Math.abs(pos[a.id].y) - Math.abs(pos[b.id].y));
  for (const node of outer) {
    const p = pos[node.id];
    const w = labelWidth(node.label);
    const sign = p.y < 0 ? -1 : 1;
    let obstacle;
    while ((obstacle = placed.find((q) => Math.abs(q.x - p.x) < (q.w + w) / 2 + 8 &&
        Math.abs(q.y - p.y) < (q.h + 39) / 2 + 8))) {
      p.y = obstacle.y + sign * ((obstacle.h + 39) / 2 + 9);
    }
    placed.push({...p, w, h: 39});
  }
  return pos;
}
