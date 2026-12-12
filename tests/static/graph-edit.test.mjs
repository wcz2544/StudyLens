import test from "node:test";
import assert from "node:assert/strict";
import {changeRecord, removeRecord} from "../../web/assets/graph-edit.js";
import {exportGraph, importGraph} from "../../web/assets/graph-store.js";

function context(kind = "node", index = -1, centerId = "n1") {
  const doc = {id: "d1", name: "笔记.md", title: "语言", text: "C++ 和 C# 都支持类。"};
  const evidence = [{doc: "d1", line: 1, quote: doc.text, section: "语言"}];
  const nodes = ["C++", "类", "C#"].map((label, i) => ({
    id: "n" + (i + 1), type: i === 1 ? "concept" : "topic", label, aliases: [], description: label, evidence,
  }));
  const edges = ["n1", "n3"].map(source => ({source, target: "n2", relation: "支持", description: "", evidence}));
  const graph = {id: "my-graph", updatedAt: 100, mode: "documents", title: "编程", documents: [doc], nodes, edges};
  return {graph, kind, index, centerId};
}

const values = {label: " 接口 ", type: "concept", description: " 对外约定 "};

test("新增节点可单独保存，也可一次性连入或连出，跨导出仍标为手动添加", () => {
  const ctx = context();
  const before = structuredClone(ctx.graph);
  for (const direction of ["in", "out", null]) {
    const {graph, focusId} = changeRecord(ctx, {...values, connect: !!direction, direction, relation: " 定义 "});
    assert.equal(focusId, "n4");
    const clean = importGraph(exportGraph(graph));
    assert.deepEqual(clean.nodes.at(-1), {...values, id: "n4", label: "接口", description: "对外约定",
      aliases: [], origin: "manual", evidence: []});
    if (!direction) {
      assert.deepEqual(clean.edges, before.edges);
    } else {
      assert.deepEqual(clean.edges.at(-1), {
        source: direction === "in" ? "n4" : "n1", target: direction === "in" ? "n1" : "n4",
        relation: "定义", description: "", origin: "manual", evidence: [],
      });
    }
  }
  assert.deepEqual(ctx.graph, before);
});

test("修改节点保留原编号、图谱版本与引用，旧别名内的逗号不会被拆开", () => {
  const ctx = context("node", 0);
  ctx.graph.nodes[0].aliases = ["A,B"];
  const before = structuredClone(ctx.graph);
  const {graph, focusId} = changeRecord(ctx, {...values, aliases: "A,B\nAPI，a pi、接口, 标准 \n 标准"});
  assert.equal(focusId, "n1");
  assert.equal(graph.id, before.id);
  assert.equal(graph.updatedAt, before.updatedAt);
  assert.deepEqual(graph.edges, before.edges);
  assert.deepEqual(graph.nodes[0].evidence, before.nodes[0].evidence);
  assert.deepEqual(graph.nodes[0].aliases, ["A,B", "API", "标准"]);
  assert.equal(graph.nodes[0].origin, "manual");
  assert.deepEqual(ctx.graph, before);
});

test("节点同类型同名判重忽略大小写和空格，保留标点及不同类型", () => {
  const ctx = context();
  assert.throws(() => changeRecord(ctx, {type: "topic", label: "c + +"}), /已有同名节点/);
  assert.doesNotThrow(() => changeRecord(ctx, {type: "topic", label: "C"}));
  assert.doesNotThrow(() => changeRecord(ctx, {type: "concept", label: "C++"}));
  assert.doesNotThrow(() => changeRecord({...ctx, index: 0}, {type: "topic", label: "C++"}));
});

test("节点校验与导入限制一致，连线失败不留下半成品", () => {
  const ctx = context();
  const before = structuredClone(ctx.graph);
  for (const [input, field] of [
    [{type: "document"}, "type"], [{label: " "}, "label"], [{label: "a".repeat(129)}, "label"],
    [{aliases: "a".repeat(201)}, "aliases"], [{aliases: Array.from({length: 21}, (_, i) => i).join(",")}, "aliases"],
    [{description: "文".repeat(1025)}, "description"], [{connect: true, relation: "  "}, "relation"],
  ]) assert.throws(() => changeRecord(ctx, {...values, ...input}), {field});
  assert.deepEqual(ctx.graph, before);
});

test("改写关系说明保留原文，反向和更换端点清空原文，焦点优先保留当前节点", () => {
  const ctx = context("edge", 0, "n2");
  const before = structuredClone(ctx.graph);
  const input = {source: "n1", target: "n2", relation: "允许定义", description: "类是一种数据类型"};
  const edit = changeRecord(ctx, input);
  assert.equal(edit.focusId, "n2");
  assert.deepEqual(edit.graph.edges[0], {...input, evidence: before.edges[0].evidence, origin: "manual"});
  for (const fields of [{source: "n2", target: "n1"}, {target: "n3"}]) {
    const {graph, focusId} = changeRecord(ctx, {...input, ...fields});
    assert.equal(focusId, fields.source ?? input.source);
    assert.deepEqual(importGraph(exportGraph(graph)).edges[0].evidence, []);
    assert.equal(graph.edges[0].origin, "manual");
  }
  assert.deepEqual(ctx.graph, before);
});

test("禁止无效端点、自环、重复和空关系，允许反向或不同关系", () => {
  const ctx = context("edge");
  const add = (overrides) => changeRecord(ctx, {source: "n1", target: "n2", relation: "支持", ...overrides});
  assert.throws(() => add({source: "n9"}), /起点/);
  assert.throws(() => add({target: ""}), /终点/);
  assert.throws(() => add({source: "n2"}), /同一个节点/);
  assert.throws(() => add({relation: "支 持"}), /同名关系/);
  assert.throws(() => add({relation: ""}), /关系名称/);
  assert.throws(() => add({relation: "字".repeat(65)}), /64/);
  assert.doesNotThrow(() => add({source: "n2", target: "n1"}));
  assert.doesNotThrow(() => add({relation: "包含"}));
});

test("删除节点清理双向连线并回到邻居，删除关系保留两端节点", () => {
  const ctx = context("node", 1, "n2");
  const [a, b, c] = ctx.graph.nodes;
  ctx.graph.edges.push({source: b.id, target: a.id, relation: "用于"}, {source: c.id, target: a.id, relation: "对比"});
  const before = structuredClone(ctx.graph);
  const removed = removeRecord(ctx);
  assert.deepEqual(removed.graph.nodes, [a, c]);
  assert.deepEqual(removed.graph.edges, [before.edges.at(-1)]);
  assert.equal(removed.focusId, a.id);
  const unlinked = removeRecord({...ctx, kind: "edge"});
  assert.deepEqual(unlinked.graph.nodes, before.nodes);
  assert.deepEqual(unlinked.graph.edges, before.edges.filter((_, i) => i !== 1));
  assert.equal(unlinked.focusId, b.id);
  assert.deepEqual(ctx.graph, before);
});

test("旧编号有空缺时添加节点不冲突，删除孤立节点回到其他节点，禁止删空", () => {
  const ctx = context("node", 0);
  ctx.graph.nodes.splice(1, 1);
  ctx.graph.edges = [];
  const {graph, focusId} = changeRecord({...ctx, index: -1}, values);
  assert.ok(!ctx.graph.nodes.some(n => n.id === focusId));
  assert.equal(new Set(graph.nodes.map(n => n.id)).size, 3);
  const removed = removeRecord(ctx);
  assert.equal(removed.focusId, "n3");
  assert.throws(() => removeRecord({...ctx, graph: removed.graph}), /保留一个节点/);
  assert.throws(() => removeRecord({...ctx, index: -1}), /选择/);
  assert.throws(() => changeRecord({...ctx, index: 22}, values), /重新选择/);
});

test("容量已满时禁止追加，允许修改既有节点和关系", () => {
  const ctx = context();
  const {nodes, edges} = ctx.graph;
  while (nodes.length < 300) nodes.push({...nodes[0], id: "n" + (nodes.length + 1), label: String(nodes.length)});
  while (edges.length < 600) edges.push({...edges[0], relation: String(edges.length)});
  assert.throws(() => changeRecord(ctx, values), /300/);
  assert.doesNotThrow(() => changeRecord({...ctx, index: 0}, values));
  const rel = {source: "n1", target: "n2", relation: "包含"};
  assert.throws(() => changeRecord({...ctx, kind: "edge"}, rel), /600/);
  assert.doesNotThrow(() => changeRecord({...ctx, kind: "edge", index: 0}, rel));
});
