import test from "node:test";
import assert from "node:assert/strict";
import {planRoute, routeRequest, studyScope, validateRoute} from "../../web/assets/graph-route.js";
import {checkAnswer, retrieveGraph} from "../../web/assets/graph-qa.js";

const doc = {id: "d1", name: "线性代数.md", text: "# 基础\n向量可用坐标表示。\n向量和矩阵可以用来表示线性变换。"};
const cite = {doc: doc.id, line: 3, quote: "向量和矩阵可以用来表示线性变换。"};
const node = (id, label, evidence = [cite]) => ({id, label, description: label, aliases: [], type: "concept", evidence});
const arrow = (source, relation, target, id = relation) => ({id, source, target, relation, description: relation, evidence: [cite]});
const nodes = [node("v", "向量"), node("m", "矩阵"), node("t", "线性变换")];
const edges = [arrow("v", "相关", "m"), arrow("m", "表示", "t"), arrow("m", "乘积表示", "t")];
const graph = {nodes, edges, documents: [doc]};

test("多跳检索保留端点与方向，关系详情优先使用指定连线", () => {
  const result = retrieveGraph(graph, ["t", "v"], "解释");
  assert.deepEqual(result.paths[0].steps.map(({edge}) => [edge.source,edge.target]), [["m","t"],["v","m"]]);
  const compare = retrieveGraph(graph, ["m", "t"], "比较两者", query => {
    assert.equal(query, "矩阵 线性变换 比较两者");
    return [];
  }, "乘积表示");
  assert.equal(compare.paths[0].steps[0].edge.id, "乘积表示");
  assert.deepEqual(Object.keys(compare.payload.evidence[0]), ["id","kind","text"]);
  assert.doesNotMatch(JSON.stringify(compare.payload), /线性代数\.md/);
  assert.throws(() => checkAnswer({answer: "答案", citations: ["E999"], insufficient: false}, compare.evidence), /不存在/);
  assert.throws(() => checkAnswer({answer: "答案", citations: [], insufficient: false}, compare.evidence), /引用/);
  assert.equal(checkAnswer({answer: "无法判断", citations: [], insufficient: true}, []).insufficient, true);
});

test("隐藏资料的引文和文档节点不进入图谱上下文，主题图谱可引用已标注的图谱说明", () => {
  const outside = {id: "d2", name: "未选中.md", text: "未选正文"};
  const scoped = studyScope({...graph, documents: [doc, outside]}, {
    nodes: [nodes[0], {...nodes[1], evidence: [cite, {doc: "d2", quote: outside.text}]},
      {...node("doc-d1", "资料"), type: "document"}],
    edges: [edges[0], arrow("doc-d1", "收录", "v")],
  }, new Set(["d1"]));
  assert.equal(scoped.nodes.length, 2);
  assert.equal(scoped.edges.length, 1);
  assert.ok(!JSON.stringify(scoped).includes(outside.text));
  const topic = {nodes:[{...node("p","列表",[]),origin:"manual",study:"mastered"}],edges:[],documents:[]};
  const result = retrieveGraph(topic, ["p"], "什么是列表？");
  assert.equal(result.evidence[0].kind, "手动说明");
  assert.ok(!JSON.stringify(result.payload).includes("mastered"));
});

test("从多个先修分支合并共同节点，普通连线只给推荐顺序", () => {
  const added = node("d", "坐标");
  const input = {...graph, nodes:[...nodes,added], edges:[
    arrow("t", "需要先学", "m"), arrow("v", "是前置知识", "m"),
    arrow("t", "需要先学", "d"), arrow("d", "需先掌握", "v"),
  ]};
  const route = planRoute(input, "t");
  assert.deepEqual(route.order.map(s=>s.id), ["v","m","d","t"]);
  assert.equal(route.constraints.length, 4);
  assert.equal(planRoute(graph, "t", "v").constraints.length, 0);
  const cycle = {...input, edges:[...input.edges,arrow("v","需先掌握","t")]};
  assert.throws(() => planRoute(cycle,"t"), /循环/);
  assert.throws(() => planRoute({...graph,edges:[]},"t","v"), /没有连线/);
  assert.throws(() => planRoute(input,"t","m"), /顺序冲突/);
});

test("AI 路径只能用本图编号，顺序须符合先修要求及起点和目标", () => {
  const input = {...graph,edges:[arrow("v","是前置知识","m"),arrow("m","是前置知识","t")]};
  const route = planRoute(input, "t");
  const payload = routeRequest(input, route, "看懂线性变换");
  assert.equal(payload.nodes.length, 3);
  assert.ok(!JSON.stringify(payload).includes(cite.quote));
  const reply = ids => ({steps: ids.map(id=>({id, task:"读本节点的说明", check:"怎样举例？"}))});
  assert.equal(validateRoute(reply(["v","m","t"]),route,payload).ai, true);
  for (const ids of [["m","v","t"],["v","m","u"],["v","m","m"],["v","t","m"]]) {
    assert.throws(() => validateRoute(reply(ids),route,payload), /不符/);
  }
});
