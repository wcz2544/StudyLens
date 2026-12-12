import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  deleteGraph, exportGraph, getGraph, importGraph, listGraphs, renameGraph, saveGraph,
} from "../../web/assets/graph-store.js";

function graph() {
  const doc = {id: "d1", name: "课堂.md", title: "代数", text: "# 代数\r\n线性代数研究向量。"};
  const ref = {doc: "d1", line: 2, quote: "线性代数研究向量", section: "代数"};
  const nodes = ["线性代数", "向量"].map((label, index) => ({
    id: "n" + (index + 1), label, type: index ? "concept" : "topic",
    description: label, aliases: [], evidence: [{...ref}],
  }));
  const edges = [{
    source: "n1", target: "n2", relation: "研究", description: doc.text, evidence: [{...ref}],
  }];
  return {mode: "documents", title: "数学", documents: [doc], nodes, edges, warnings: []};
}

test("备份仅保留图谱字段，导入后可重新建立独立副本", () => {
  const value = graph();
  Object.assign(value, {id: "old", updatedAt: 123, config: {apiKey: "test-key"}});
  value.documents[0].path = "D:/private";
  value.documents[0].origin = "FPGA 工程笔记";
  value.edges[0].evidence[0].apiKey = "secret";
  value.nodes[0].html = "<script>bad()</script>";
  assert.deepEqual(JSON.parse(exportGraph(value)), graph());
  assert.deepEqual(importGraph("\uFEFF" + JSON.stringify(value)), graph());
});

test("标题、模式、节点类型、编号和图谱边界在导入时检查", () => {
  for (const corrupt of [
    (g) => { g.title = "   "; },
    (g) => { g.mode = "topic"; },
    (g) => { g.mode = "other"; },
    (g) => { g.nodes[0].type = "__proto__"; },
    (g) => { g.nodes[0].aliases = "不是数组"; },
    (g) => { g.nodes[1].id = "n1"; },
    (g) => { g.documents.push(g.documents[0]); },
    (g) => { g.edges[0].target = "n9"; },
    (g) => { g.edges[0].target = "n1"; },
    (g) => { g.nodes[0].evidence = []; },
    (g) => { g.edges[0].evidence[0].line = 1; },
    (g) => { g.edges[0].evidence[0].line = "2"; },
    (g) => { g.edges[0].evidence[0].quote = "无此引文"; },
    (g) => { g.edges[0].evidence[0] = {doc: "d1", line: 1, quote: "# 代数\r\n"}; },
    (g) => { g.nodes[1].evidence[0].doc = "d2"; },
  ]) {
    const value = graph();
    corrupt(value);
    assert.throws(() => importGraph(JSON.stringify(value)), /图谱/, String(corrupt));
  }
  for (const value of ["{", "[]", "null"]) assert.throws(() => importGraph(value), /图谱/);
});

test("主题生成允许空证据，拒绝附带伪造的原文", () => {
  const value = graph();
  value.mode = "topic";
  value.documents = [];
  for (const item of [...value.nodes, ...value.edges]) item.evidence = [];
  assert.deepEqual(importGraph(exportGraph(value)), value);
  value.edges[0].evidence = graph().edges[0].evidence;
  assert.throws(() => exportGraph(value), /原文引用/);
});

test("支持 300 个知识点和长文档，拒绝超限图谱", () => {
  const value = graph();
  const doc = value.documents[0];
  doc.text = doc.text.padEnd(320000, "。");
  const node = value.nodes[0];
  value.nodes = Array.from({length: 300}, (_, i) => ({...node, id: "n" + (i + 1)}));
  assert.deepEqual(importGraph(exportGraph(value)), value);
  value.nodes.push({...node, id: "n301"});
  assert.throws(() => exportGraph(value), /图谱/);
});

test("V2.0 通信示例可导入，旧 ID 与来源路径不会进入个人图谱", () => {
  const read = (path) => readFileSync(new URL("../../data/" + path, import.meta.url), "utf8");
  const example = JSON.parse(read("graph/communications.json"));
  example.documents = Object.keys(example.versions).map((id) => {
    const path = (id.startsWith("03_译码") ? "sample_notes/" : "fpga_notes/") + id + ".md";
    return {id, path, text: read(path), name: id + ".md", title: id};
  });
  const copy = importGraph(JSON.stringify(example));
  assert.equal(copy.mode, "library");
  assert.deepEqual(copy.nodes.map((n) => n.label), example.nodes.map((n) => n.label));
  assert.ok(copy.edges.length && copy.edges.length === example.edges.length);
  assert.equal(copy.nodes[0].id, "n1");
  assert.equal(copy.edges[0].source, "n1");
  assert.ok(copy.documents.every((d) => /^d\d+$/.test(d.id) && !d.path));
  assert.deepEqual(importGraph(exportGraph(copy)), copy);
});

test("浏览器不允许持久化时明确报告，拒绝把写入失败当作成功", async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true, get() { throw new Error("SecurityError"); },
  });
  try {
    for (const operation of [
      () => saveGraph(graph()), () => listGraphs(), () => getGraph("id"),
      () => renameGraph("id", "新名称"), () => deleteGraph("id"),
    ]) await assert.rejects(operation, /站点存储/);
    await assert.rejects(renameGraph("id", ""), /图谱名称/);
  } finally {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete globalThis.indexedDB;
  }
});
