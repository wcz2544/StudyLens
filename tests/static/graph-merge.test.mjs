import test from "node:test";
import assert from "node:assert/strict";
import {mergeDocuments, mergeExpansion} from "../../web/assets/graph-merge.js";
import {exportGraph, importGraph} from "../../web/assets/graph-store.js";

// 新一轮抽取总是从 d1、n1 开始，模拟生成器返回的局部编号。
function batch(left = "机器学习", right = "监督学习", aliases = ["ML"]) {
  const quote = left + aliases.join("、") + "包含" + right + "。";
  const doc = {id: "d1", name: left + ".md", title: left, text: "# 课堂\r\n\u2028" + quote};
  const ref = () => [{doc: doc.id, line: 3, quote, section: "课堂"}];
  const nodes = [left, right].map((label, i) => ({
    id: "n" + (i + 1), type: "concept", label, aliases: i ? [] : aliases, description: quote, evidence: ref(),
  }));
  const edge = {source: "n1", target: "n2", relation: "包含", description: quote, evidence: ref()};
  return {nodes, edges: [edge], documents: [doc], warnings: []};
}

function graph() {
  return {id: "local", updatedAt: 123, title: "课程", mode: "documents", ...batch()};
}

function expansion(center = "机器学习", leaf = "无监督学习") {
  const data = batch(center, leaf, []);
  data.documents = [];
  data.nodes[0].type = "topic";
  for (const item of [...data.nodes, ...data.edges]) item.evidence = [];
  return data;
}

function checkBackup(result) {
  // 保存会按数组顺序重编节点编号，借此检查是否有悬空关系、丢失来源或无效引文。
  const backup = exportGraph(result);
  assert.equal(exportGraph(importGraph(backup)), backup);
}

test("增量抽取重编来源和端点，按类型、名称与唯一别名匹配，原图和本批结果都不变", () => {
  const old = {...graph(), mode: "library"};
  const incoming = batch("m l", "分类", []);
  const before = structuredClone([old, incoming]);
  const result = mergeDocuments(old, incoming);
  assert.deepEqual([old, incoming], before);
  assert.equal(result.id, old.id);
  assert.equal(result.updatedAt, old.updatedAt);
  assert.equal(result.mode, old.mode);
  assert.deepEqual(result.documents.map(d => d.id), ["d1", "d2"]);
  assert.deepEqual(result.nodes.map(n => n.label), ["机器学习", "监督学习", "分类"]);
  assert.deepEqual(result.nodes[0].evidence.map(ref => ref.doc), ["d1", "d2"]);
  assert.deepEqual(result.nodes[0].aliases, ["ML"]);
  assert.deepEqual(result.edges.map(e => [e.source, e.target, e.evidence[0].doc]),
    [["n1", "n2", "d1"], ["n1", "n3", "d2"]]);
  assert.equal(result.nodes[2].origin, undefined);
  checkBackup(result);
});

test("同向同名关系合并并去重引文，反向关系独立，合并形成的自环跳过并提示", () => {
  const incoming = batch();
  const edge = incoming.edges[0];
  incoming.edges.push({...edge, relation: "包 含"}, {...edge, source: "n2", target: "n1"});
  incoming.nodes.push({...incoming.nodes[0], id: "n3", label: "ML", aliases: []});
  incoming.edges.push({...edge, target: "n3"});
  const result = mergeDocuments(graph(), incoming);
  assert.equal(result.nodes.length, 2);
  assert.equal(result.nodes[0].evidence.length, 2);
  assert.deepEqual(result.edges.map(e => [e.source, e.target, e.evidence.length]),
    [["n1", "n2", 2], ["n2", "n1", 1]]);
  assert.match(result.warnings.join(), /指向自身/);
  checkBackup(result);
});

test("不混合同名异类节点、共用 ML 的两个全称及归属冲突的缩写", () => {
  const incoming = batch("最大似然", "监督学习");
  incoming.nodes[1].type = "method";
  const first = mergeDocuments(graph(), incoming);
  const result = mergeDocuments(first, batch("ML", "新词", []));
  assert.deepEqual(result.nodes.map(n => n.label), ["机器学习", "监督学习", "最大似然", "监督学习", "ML", "新词"]);
  assert.match(result.warnings.join(), /歧义/);
  checkBackup(result);
});

test("替换保留原文档编号，撤下旧说明、失效别名和不完整的跨文档关系", () => {
  const old = mergeDocuments(graph(), batch("机器学习", "监督学习", []));
  const incoming = batch("植物", "蕨类", []);
  const result = mergeDocuments(old, incoming, "d1");
  assert.deepEqual(result.documents.map(d => d.id), ["d1", "d2"]);
  assert.equal(result.documents[0].text, incoming.documents[0].text);
  assert.deepEqual(result.nodes[0].aliases, []);
  assert.equal(result.nodes[0].description, "");
  assert.deepEqual(result.nodes[0].evidence.map(ref => ref.doc), ["d2"]);
  assert.deepEqual(result.edges.map(e => e.description), [incoming.edges[0].description]);
  assert.match(result.warnings.join(), /跨文档/);
  checkBackup(result);

  const replaced = mergeDocuments(graph(), incoming, "d1");
  assert.ok(replaced.nodes.every(n => !["n1", "n2"].includes(n.id)));
  assert.equal(replaced.nodes[0].evidence[0].doc, "d1");
  checkBackup(replaced);
});

test("增量抽取只补充人工内容的引文，删除文档后仍保留手动关系和必要端点", () => {
  const old = graph();
  Object.assign(old.nodes[0], {origin: "manual", description: "手写说明", aliases: ["手写别名"]});
  Object.assign(old.edges[0], {origin: "manual", description: "手写关系"});
  const merged = mergeDocuments(old, batch());
  assert.deepEqual(merged.nodes[0].aliases, ["手写别名"]);
  assert.equal(merged.nodes[0].evidence.length, 2);
  assert.equal(merged.edges[0].evidence.length, 2);
  const extra = mergeDocuments(merged, batch("植物", "蕨类", []));
  const result = mergeDocuments(mergeDocuments(extra, null, "d1"), null, "d2");
  assert.equal(result.nodes[0].description, "手写说明");
  assert.equal(result.nodes[1].description, "");
  assert.equal(result.edges[0].description, "手写关系");
  for (const record of [result.nodes[0], result.nodes[1], result.edges[0]]) {
    assert.equal(record.origin, "manual");
    assert.deepEqual(record.evidence, []);
  }
  checkBackup(result);
});

test("删除资料后只保留仍有依据的记录和 AI 分支，失效引文不会残留", () => {
  const old = mergeExpansion(graph(), "n1", expansion());
  const extra = mergeDocuments(old, batch("植物", "蕨类", []));
  const result = mergeDocuments(extra, null, "d1");
  assert.deepEqual(result.nodes.map(n => n.label), ["机器学习", "无监督学习", "植物", "蕨类"]);
  assert.equal(result.nodes[0].description, "");
  for (const record of [result.nodes[0], result.nodes[1], result.edges[0]]) {
    assert.equal(record.origin, "expansion");
    assert.deepEqual(record.evidence, []);
  }
  checkBackup(result);
});

test("拒绝错误的文档编号、跨批次引用、损坏引文和无效端点，失败不影响原图", () => {
  const old = graph();
  const duplicate = batch();
  duplicate.documents.push({...duplicate.documents[0]});
  assert.throws(() => mergeDocuments(old, duplicate), /编号无效或重复/);
  assert.throws(() => mergeDocuments(old, duplicate, "d1"), /只能选择一份/);
  for (const corrupt of [
    g => { g.documents[0].id = "d2"; },
    g => { g.nodes[1].evidence = []; },
    g => { g.nodes[1].aliases = Array(21).fill("超限"); },
    g => { g.edges[0].evidence = Array(41).fill(g.edges[0].evidence[0]); },
    g => { g.edges[0].evidence[0].line = "3"; },
    g => { g.nodes[0].evidence[0].line = 2; },
    g => { g.edges[0].evidence[0].quote = "杜撰"; },
    g => { g.nodes[1].id = "n1"; },
    g => { g.edges[0].source = "未知"; },
  ]) {
    const incoming = batch();
    corrupt(incoming);
    assert.throws(() => mergeDocuments(old, incoming, "d1"), /新增/, String(corrupt));
  }
  assert.throws(() => mergeDocuments(old, null, "d1"), /至少/);
  assert.throws(() => mergeDocuments(old, batch(), "d5"), /不存在/);
  assert.throws(() => mergeDocuments({...old, mode: "topic"}, batch()), /仅文档/);
  assert.deepEqual(old, graph());
});

test("仅扩展与所选节点双向连通的分支，保留原节点与原文，不采纳模型编造的出处", () => {
  const old = graph();
  const incoming = expansion("ML");
  for (const [id, label] of [["x", "聚类"], ["y", "植物"], ["z", "蕨类"]]) {
    incoming.nodes.push({...incoming.nodes[1], id, label});
  }
  incoming.edges.unshift({...incoming.edges[0], source: "x", target: "n2"});
  incoming.edges.push({...incoming.edges[0], source: "y", target: "z"});
  incoming.nodes[1].evidence = [{doc: "d1", line: 1, quote: "伪造"}];
  const before = structuredClone(incoming);
  const result = mergeExpansion(old, "n1", incoming);
  assert.deepEqual(incoming, before);
  assert.deepEqual(old, graph());
  assert.deepEqual(result.nodes.slice(0, 2), old.nodes);
  assert.deepEqual(result.nodes.slice(2).map(n => n.label), ["无监督学习", "聚类"]);
  assert.deepEqual(result.edges.slice(1).map(e => [e.source, e.target]), [["n4", "n3"], ["n1", "n3"]]);
  for (const item of [...result.nodes.slice(2), ...result.edges.slice(1)]) {
    assert.equal(item.origin, "expansion");
    assert.deepEqual(item.evidence, []);
  }
  assert.match(result.warnings.join(), /独立分支/);
  assert.throws(() => mergeExpansion(result, "n1", incoming), /没有与中心相连/);
  checkBackup(result);
});

test("主题图谱可扩展，中心不存在、歧义、名称无关或带文档的结果均拒绝", () => {
  const old = {mode: "topic", title: "课题", ...expansion()};
  checkBackup(mergeExpansion(old, "n1", expansion("机器学习", "新分支")));
  assert.throws(() => mergeExpansion(old, "n9", expansion()), /不存在/);
  assert.throws(() => mergeExpansion(old, "n1", expansion("植物")), /中心/);
  assert.throws(() => mergeExpansion(old, "n1", expansion("机器学习", "机器学习")), /中心/);
  assert.throws(() => mergeExpansion(old, "n1", batch()), /仅接受主题/);
  const ambiguous = mergeDocuments(graph(), batch("最大似然", "估计方法"));
  assert.throws(() => mergeExpansion(ambiguous, "n1", expansion("ML")), /中心/);
});

test("合并后校验文档数、总字符数、节点和关系容量，允许恰好达到上限", () => {
  const full = graph();
  for (let i = 2; i <= 20; i++) full.documents.push({...full.documents[0], id: "d" + i});
  assert.throws(() => mergeDocuments(full, batch()), /20 份/);
  checkBackup(mergeDocuments(full, batch(), "d20"));
  const old = graph();
  old.documents[0].text = old.documents[0].text.padEnd(320000);
  assert.throws(() => mergeDocuments(old, batch()), /32 万/);
  for (let i = 3; i <= 299; i++) old.nodes.push({...old.nodes[1], id: "n" + i, label: "节点" + i});
  const result = mergeExpansion(old, "n1", expansion());
  assert.equal(result.nodes.length, 300);
  checkBackup(result);
  assert.throws(() => mergeExpansion(result, "n1", expansion("机器学习", "新分支")), /300/);
  for (let i = 2; i <= 600; i++) old.edges.push({...old.edges[0], relation: "关系" + i});
  assert.throws(() => mergeExpansion(old, "n1", expansion()), /600/);
});

test("追加后别名与引文超限时保留旧记录并提示，历史提示也有上限", () => {
  const old = graph();
  const node = old.nodes[0];
  node.aliases = Array.from({length: 20}, (_, i) => "名称" + i);
  const ref = node.evidence[0];
  old.documents[0].text += ("\n" + ref.quote).repeat(39);
  node.evidence = Array.from({length: 40}, (_, i) => ({...ref, line: i + 3}));
  old.warnings = Array.from({length: 32}, (_, i) => "历史提示" + i);
  const result = mergeDocuments(old, batch("机器学习", "分类"));
  assert.deepEqual(result.nodes[0], node);
  assert.equal(result.warnings.length, 32);
  assert.match(result.warnings.join(), /40 处引文/);
  assert.match(result.warnings.join(), /20 个别名/);
  checkBackup(result);
});
