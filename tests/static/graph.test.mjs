import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  defaultTypes, filterGraph, labelWidth, neighborhood, radialLayout, related, searchNodes, withSources, namesNode,
} from "../../web/assets/graph-core.js";

// 直接读取仓库里的公开图谱，Pages 在构建站点前就能执行这些检查。
const readData = (file) => readFileSync(new URL("../../data/" + file, import.meta.url), "utf8");
const graph = JSON.parse(readData("graph/communications.json"));
const docs = new Set(Object.keys(graph.versions));
const documents = [...docs].map((id) => {
  const name = id + ".md";
  const folder = id === "03_译码入门" ? "sample_notes/" : "fpga_notes/";
  const title = readData(folder + name).split(/\r?\n/)[0].replace(/^# /, "");
  return {id, name, title};
});
const expanded = withSources({...graph, documents});
const categories = new Set(defaultTypes);
const visible = filterGraph(expanded, docs, categories);
const ids = (nodes) => nodes.map((node) => node.id);

test("主题图谱不依赖文档引用，筛选后隐藏缺少端点的边", () => {
  const data = {mode: "topic", documents: [],
    nodes: ["topic", "event", "entity"].map((type, i) => ({id: "n" + i, type, evidence: []})),
    edges: [{source: "n0", target: "n1", evidence: []}]};
  const all = withSources(data);
  assert.equal(filterGraph(all, new Set(), categories).nodes.length, 3);
  const people = filterGraph(all, new Set(), new Set(["entity"]));
  assert.deepEqual(ids(people.nodes), ["n2"]);
  assert.equal(people.edges.length, 0);
});

test("无原文的手动与 AI 补充可独立隐藏，关系仍要求两端可见", () => {
  const evidence = [{doc: "d1"}];
  const nodes = [
    {id: "a", type: "topic", evidence},
    {id: "b", type: "concept", evidence, origin: "manual"},
    {id: "c", type: "method", evidence: [], origin: "expansion"},
    {id: "d", type: "concept", evidence: [], origin: "manual"},
  ];
  const edges = [
    {source: "a", target: "b", evidence: [], origin: "manual"},
    {source: "a", target: "c", evidence: [], origin: "expansion"},
    {source: "c", target: "d", evidence: [], origin: "manual"},
  ];
  const selected = new Set(["d1"]);
  assert.equal(filterGraph({nodes, edges}, selected, categories).edges.length, 3);
  const sourced = filterGraph({nodes, edges}, selected, categories, false);
  assert.deepEqual(ids(sourced.nodes), ["a", "b"]);
  assert.deepEqual(sourced.edges, []);
  const extras = filterGraph({nodes, edges}, new Set(), categories);
  assert.deepEqual(ids(extras.nodes), ["c", "d"]);
  assert.deepEqual(extras.edges, [edges[2]]);
});

test("个人文档来源使用真实首行，英文缩写不从其他术语中误匹配", () => {
  const doc = {id: "d1", name: "学习.txt", title: "学习", text: "\n  机器学习（ML）包含监督学习。"};
  const node = withSources({documents: [doc], nodes: [], edges: []}).nodes[0];
  assert.equal(node.evidence[0].line, 2);
  assert.equal(node.evidence[0].quote, "机器学习（ML）包含监督学习。");
  const term = {label: "机器学习", aliases: ["ML"]};
  assert.ok(namesNode("ML 是一个缩写", term));
  assert.ok(!namesNode("HTML 文档", term));
});

test("名称和中英文别名均可定位，SC 的精确匹配排在 SCL 前面", () => {
  for (const [query, id] of [
    [" sc ", "sc"], ["SCL译码", "scl"], ["逐次消除列表译码", "scl"],
    ["successive cancellation LIST", "scl"], ["axi4_stream", "handshake"],
  ]) {
    assert.equal(searchNodes(visible.nodes, query)[0]?.id, id, query);
  }
  assert.deepEqual(searchNodes(visible.nodes, "没有这个术语"), []);
  assert.deepEqual(searchNodes(visible.nodes, "  "), visible.nodes);
});

test("文档默认隐藏，按每个知识点的实际出处生成收录关系", () => {
  assert.deepEqual(visible.nodes, graph.nodes);
  assert.equal(visible.edges.length, graph.edges.length);
  const sources = expanded.nodes.filter((n) => n.type === "document");
  assert.equal(sources.length, 9);
  assert.equal(new Set(ids(expanded.edges)).size, expanded.edges.length);
  for (const doc of documents) {
    const source = sources.find((n) => n.evidence[0].doc === doc.id);
    assert.equal(source.evidence[0].quote, doc.title);
    const links = related(expanded.edges, source.id);
    const expected = graph.nodes.filter((n) => n.evidence.some((r) => r.doc === doc.id));
    assert.deepEqual(links.map((link) => link.other).sort(), ids(expected).sort());
    for (const {edge} of links) {
      assert.equal(edge.relation, "收录");
      assert.ok(edge.evidence.length && edge.evidence.every((r) => r.doc === doc.id));
    }
  }
});

test("筛选时即便两端仍可见，也隐藏证据不完整的跨文档关系", () => {
  const one = filterGraph(expanded, new Set(["03_译码入门"]), categories);
  const pair = (edge) => edge.source === "scl" && edge.target === "list-size";
  assert.ok(visible.edges.some(pair));
  assert.ok(ids(one.nodes).includes("scl") && ids(one.nodes).includes("list-size"));
  assert.ok(!one.edges.some(pair));
  assert.ok(one.edges.some((edge) => edge.source === "scl" && edge.target === "sc"));
  assert.deepEqual(filterGraph(expanded, new Set(), categories), {nodes: [], edges: []});
  const methods = filterGraph(expanded, docs, new Set(["method"]));
  const kept = new Set(ids(methods.nodes));
  assert.ok(methods.nodes.length && methods.nodes.every((node) => node.type === "method"));
  assert.ok(methods.edges.every((edge) => kept.has(edge.source) && kept.has(edge.target)));
});

test("聚焦按双向邻接保留两跳，公共邻居只出现一次", () => {
  const focus = neighborhood(visible, "scl");
  const kept = new Set(ids(focus.nodes));
  assert.equal(kept.size, focus.nodes.length);
  // Polar → SCL 是入边，Polar → 信息吞吐量 是第二跳，吞吐量公式在第三跳。
  for (const id of ["scl", "sc", "polar", "throughput", "paths"]) assert.ok(kept.has(id), id);
  assert.ok(!kept.has("formula"));
  assert.deepEqual(focus.edges, visible.edges.filter((e) => kept.has(e.source) && kept.has(e.target)));
});

test("每个聚焦视图均有完整、有限且互不重合的坐标，包括文档和单篇筛选后的孤立点", () => {
  const views = [visible, expanded, ...[...docs].map((id) => filterGraph(expanded, new Set([id]), categories))];
  for (const view of views) {
    for (const {id} of view.nodes) {
      const focus = neighborhood(view, id);
      const positions = radialLayout(focus, id);
      assert.deepEqual(Object.keys(positions).sort(), ids(focus.nodes).sort(), id);
      const points = Object.values(positions);
      assert.ok(points.every(({x, y}) => Number.isFinite(x) && Number.isFinite(y)), id);
      assert.equal(new Set(points.map(({x, y}) => [Math.round(x), Math.round(y)].join(","))).size,
        points.length, id);
    }
  }
});

test("展开文档来源时，二跳标签和圆形节点保留间距", () => {
  for (const {id} of expanded.nodes) {
    const focus = neighborhood(expanded, id);
    const neighbors = new Set(related(focus.edges, id).map(({other}) => other));
    const positions = radialLayout(focus, id);
    const boxes = focus.nodes.map((node) => {
      const size = node.id === id ? 114 : neighbors.has(node.id) ? 90 : 0;
      return {...positions[node.id], w: size || labelWidth(node.label), h: size || 39, id: node.id};
    });
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2,
          [id, a.id, b.id].join(" / "));
      }
    }
  }
});
