import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {
  deleteGraph, exportGraph, getGraph, importGraph, listGraphs, markStudy, renameGraph, saveGraph, undoGraph, updateGraph,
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
  Object.assign(value, {id: "old", updatedAt: 123, canUndo: true, undo: graph(), config: {apiKey: "test-key"}});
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

test("人工和 AI 扩展内容可独立于原文，已有引文仍需核对", () => {
  for (const origin of ["manual", "expansion"]) {
    for (const key of ["nodes", "edges"]) {
      const value = graph();
      const item = value[key][0];
      item.origin = origin;
      assert.deepEqual(importGraph(exportGraph(value)), value);
      item.evidence[0].quote = "原文并无这句话";
      assert.throws(() => importGraph(JSON.stringify(value)), /原文或行号/);
      item.evidence = [];
      assert.deepEqual(importGraph(exportGraph(value)), value);
      delete item.origin;
      assert.throws(() => exportGraph(value), /原文引用/);
    }
  }
});

test("未知来源不能绕过引文校验，主题图谱的手动内容也不能引用资料", () => {
  const value = graph();
  for (const item of [...value.nodes, ...value.edges]) {
    for (const origin of ["", "document", "Manual", null, true, ["manual"]]) {
      item.origin = origin;
      assert.throws(() => importGraph(JSON.stringify(value)), /未知的内容来源/);
    }
    item.origin = "manual";
  }
  value.mode = "topic";
  value.documents = [];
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

function mockStorage(t, descriptor) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", {configurable: true, ...descriptor});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete globalThis.indexedDB;
  });
}

// Node 没有 IndexedDB。这里模拟单个事务内的请求和结构化克隆，只测试业务读写顺序。
function memoryStore(t) {
  const tables = new Map();
  function read(result) {
    const request = {result};
    queueMicrotask(() => request.onsuccess?.());
    return request;
  }
  function objectStore(name) {
    const rows = tables.get(name);
    const put = (row) => rows.set(row.id, structuredClone(row));
    return {
      put, add: put, delete: (id) => rows.delete(id),
      getAll: () => read(structuredClone([...rows.values()])),
      get: (id) => read(structuredClone(rows.get(id))),
    };
  }
  const db = {
    close() {},
    transaction(names) {
      for (const name of names) if (!tables.has(name)) tables.set(name, new Map());
      const tx = {objectStore};
      setImmediate(() => tx.oncomplete());
      return tx;
    },
  };
  mockStorage(t, {value: {open: () => read(db)}});
  return tables;
}

test("连续编辑只保留上一步，重命名后撤销恢复正文和摘要并保留新名称", async (t) => {
  memoryStore(t);
  t.mock.method(Date, "now", () => 100);
  const saved = await saveGraph(graph());
  assert.equal(saved.canUndo, false);
  await assert.rejects(undoGraph(saved), /没有可撤销/);
  const first = await updateGraph({...saved, edges: []});
  const second = await updateGraph({...first, nodes: first.nodes.slice(1)});
  assert.equal(second.id, saved.id);
  assert.equal(second.nodes[0].id, "n1");
  assert.equal((await listGraphs())[0].nodeCount, 1);
  const renamed = await renameGraph(saved.id, "新名称");
  assert.equal((await getGraph(saved.id)).canUndo, true);
  const restored = await undoGraph(renamed);
  assert.deepEqual(restored, {...first, title: "新名称", updatedAt: 104, canUndo: false});
  assert.deepEqual(await getGraph(saved.id), restored);
  const [row] = await listGraphs();
  assert.equal(row.nodeCount, 2);
  assert.equal(row.edgeCount, 0);
  assert.equal(row.updatedAt, restored.updatedAt);
  await assert.rejects(undoGraph(restored), /没有可撤销/);
});

test("旧版本不能覆盖新改动或消耗撤销，删除后不再保留快照", async (t) => {
  const tables = memoryStore(t);
  const saved = await saveGraph(graph());
  const current = await updateGraph({...saved, edges: []});
  await assert.rejects(updateGraph(saved), /其他页面更新/);
  await assert.rejects(undoGraph(saved), /其他页面更新/);
  assert.deepEqual(await getGraph(saved.id), current);
  assert.equal(tables.get("undo").size, 1);
  await deleteGraph(saved.id);
  assert.equal(tables.get("undo").size, 0);
  assert.deepEqual(await listGraphs(), []);
  await assert.rejects(updateGraph(current), /已被删除/);
  await assert.rejects(undoGraph(current), /已被删除/);
});

test("删除后重编号，随后标记进度，撤销能找回原节点并保留正确的进度", async (t) => {
  memoryStore(t);
  let saved = await saveGraph(graph());
  saved = await markStudy(saved, "n1", "learning");
  assert.equal(saved.canUndo, false);
  const edited = await updateGraph({...saved, nodes: saved.nodes.slice(1), edges: []});
  const studied = await markStudy(edited, "n1", "mastered");
  await assert.rejects(markStudy(edited, "n1", "learning"), /其他页面更新/);
  const restored = await undoGraph(studied);
  assert.deepEqual(restored.nodes.map(n => [n.label,n.study]), [["线性代数","learning"],["向量","mastered"]]);
  assert.equal(restored.canUndo, false);
  assert.deepEqual(importGraph(exportGraph(restored)).nodes, restored.nodes);
  assert.equal((await listGraphs())[0].mastered, 1);
  const reset = await markStudy(restored, "n2", undefined);
  assert.equal(reset.nodes[1].study, undefined);
  assert.equal((await listGraphs())[0].learning, 1);
  await assert.rejects(markStudy(reset, "n9", "mastered"), /不存在/);
  await assert.rejects(markStudy(reset, "n1", "unknown"), /学习状态/);
});

test("拒绝更新缺少本地编号、版本或引文失效的图谱", async () => {
  for (const fields of [{}, {id: "id"}, {updatedAt: 1}, {id: "id", updatedAt: "1"}]) {
    const value = {...graph(), ...fields};
    await assert.rejects(updateGraph(value), /编号或版本/);
    await assert.rejects(undoGraph(value), /编号或版本/);
  }
  const value = {...graph(), id: "id", updatedAt: 1};
  value.documents[0].text = "已经改变的原文";
  await assert.rejects(updateGraph(value), /原文或行号/);
});

test("浏览器不允许持久化时明确报告，拒绝把写入失败当作成功", async (t) => {
  mockStorage(t, {get() { throw new Error("SecurityError"); }});
  for (const operation of [
    () => saveGraph(graph()), () => listGraphs(), () => getGraph("id"),
    () => renameGraph("id", "新名称"), () => deleteGraph("id"),
    () => updateGraph({...graph(), id: "id", updatedAt: 1}), () => undoGraph({id: "id", updatedAt: 1}),
  ]) await assert.rejects(operation, /站点存储/);
  await assert.rejects(renameGraph("id", ""), /图谱名称/);
});
