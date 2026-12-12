import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {examples, exampleGraph} from "../../web/assets/graph-examples.js";
import {labelWidth, neighborhood, radialLayout, related} from "../../web/assets/graph-core.js";
import {exportGraph, importGraph} from "../../web/assets/graph-store.js";

// 构建站点前即可测试。只锁定用作证据的句子，教材增加其他内容时允许行号变动。
const sources = {
  python: ["public_notes", "48641740ede33102e04659f84d732ea02253409568c336678301134c3b681c31"],
  retrieval: ["sample_notes", "0cb4606b212f4b366ba2ab244c0c0740ed29cac6a76aa137eb844b4050e5e2ce"],
};
const files = Object.entries(sources).map(([key, [folder]]) => {
  const {name} = examples[key];
  const path = new URL("../../data/" + folder + "/" + name, import.meta.url);
  return {name, text: readFileSync(path, "utf8")};
});

for (const [key, example] of Object.entries(examples)) {
  test(example.title + "的节点与关系均可回到已核对的原句，JSON 可往返", () => {
    const graph = exampleGraph(key, files);
    assert.equal(graph.mode, "library");
    assert.deepEqual(importGraph(exportGraph(graph)), graph);
    const [doc] = graph.documents;
    assert.equal(doc.name, example.name);
    const lines = doc.text.split(/\r?\n/);
    const quotes = new Set();
    for (const record of [...graph.nodes, ...graph.edges]) {
      assert.ok(record.evidence.length);
      for (const ref of record.evidence) {
        assert.equal(ref.doc, doc.id);
        assert.equal(ref.quote, lines[ref.line - 1].trimEnd());
        assert.ok(ref.section);
        quotes.add(ref.quote);
      }
    }
    const digest = createHash("sha256").update([...quotes].sort().join("\n"), "utf8").digest("hex");
    assert.equal(digest, sources[key][1], "引文已变动，请核对节点和关系说明后再更新摘要");
  });

  test(example.title + "首屏从主题出发，所有知识点都在两跳内", () => {
    const graph = exampleGraph(key, files);
    const [center] = graph.nodes;
    assert.equal(center.id, "n1");
    assert.equal(center.label, example.title);
    const direct = new Set(related(graph.edges, center.id).map(({other}) => other));
    assert.ok(direct.size >= 3 && direct.size <= 5);
    assert.ok(graph.nodes.length >= 6 && graph.nodes.length <= 10);
    assert.deepEqual(neighborhood(graph, center.id), {nodes: graph.nodes, edges: graph.edges});
    for (const aspect of [1, 1.5]) {
      const positions = radialLayout(graph, center.id, aspect);
      const boxes = graph.nodes.map(({id, label}) => {
        const size = id === center.id ? 114 : direct.has(id) ? 90 : 0;
        return {...positions[id], w: size || labelWidth(label), h: size || 39};
      });
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) {
          assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2);
        }
      }
    }
  });
}

test("新行插入后重新定位出处，拒绝未知示例、缺失资料或不唯一的引用", () => {
  const [file] = files;
  const read = (text) => exampleGraph("python", [{...file, text}]);
  const firstLine = (text) => read(text).nodes[0].evidence[0].line;
  assert.equal(firstLine(file.text.replace("\n", "\n补充说明\n")), firstLine(file.text) + 1);
  assert.throws(() => exampleGraph("__proto__", files), /未找到/);
  assert.throws(() => exampleGraph("retrieval", [file]), /缺少/);
  assert.throws(() => read("# 教材已替换"), /不符/);
  assert.throws(() => read(file.text + "\n" + file.text), /不唯一/);
});
