// 全部模型请求在内存中拦截，不使用真实密钥或发送资料。
import test from "node:test";
import assert from "node:assert/strict";
import {generateGraph, planGraph} from "../../web/assets/graph-generate.js";
import {requestModelJson} from "../../web/assets/model.js";

const config = {apiKey: "sk-unit-test", baseUrl: "https://api.deepseek.com", model: "deepseek-chat"};
const quote = "机器学习（ML）包含监督学习。";
const document = {id: "d1", name: "姓名-笔记.md", title: "笔记", text: "# 入门\r\n\r\n" + quote};
const input = {mode: "documents", documents: [document], depth: "standard", config};
const topic = {...input, mode: "topic", topic: "机器学习"};

function graph(text = quote, line = 3) {
  const ref = {line, quote: text, doc: "fake", section: "假的标题"};
  return {
    nodes: [
      {...ref, id: "a", type: "topic", label: "机器学习", aliases: ["ML"], description: "一种技术"},
      {...ref, id: "b", type: "concept", label: "监督学习", description: "一种学习方式"},
    ],
    edges: [{...ref, source: "a", target: "b", relation: "包含", description: "一种应用"}],
  };
}

function answer(data, finish = "stop") {
  return Response.json({choices: [{finish_reason: finish, message: {content: JSON.stringify(data)}}]});
}

function stub(t, handler) {
  return t.mock.method(globalThis, "fetch", (url, init) => handler(JSON.parse(init.body), init, url)).mock;
}

test("费用预览与深度上限，忽略非当前模式的输入", () => {
  assert.deepEqual(planGraph(topic), {requests: 1, characters: 4, limit: 100});
  assert.deepEqual(planGraph({...input, topic: "忽略", depth: "detailed"}), {
    requests: 1, characters: document.text.length, limit: 300,
  });
  assert.equal(planGraph({...input, depth: "compact"}).limit, 30);
  assert.equal(planGraph({...input, documents: [{...document, text: "资料\n".repeat(501)}]}).requests, 2);
});

test("拒绝空主题、重复编号及超出规模的资料", () => {
  for (const field of [
    {mode: "topic", topic: "  "}, {mode: "topic", topic: "A".repeat(501)},
    {depth: "unknown"}, {documents: []}, {documents: [document, document]},
    {documents: [{...document, text: "a".repeat(320001)}]},
    {documents: [{...document, text: "a\n".repeat(20001)}]},
  ]) assert.throws(() => planGraph({...input, ...field}));
});

test("主题不发送文件，不保留模型编造的引文和来源", async (t) => {
  const mock = stub(t, (body, init, url) => {
    assert.equal(url, "https://api.openai.com/v1/chat/completions");
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.headers.Authorization, "Bearer " + config.apiKey);
    assert.ok(body.max_completion_tokens);
    assert.deepEqual(JSON.parse(body.messages[1].content), {topic: "机器学习", limit: 20});
    return answer(graph());
  });
  const result = await generateGraph({...topic, config: {...config, baseUrl: "https://api.openai.com/v1"}});
  assert.equal(mock.callCount(), 1);
  assert.deepEqual(result.documents, []);
  assert.deepEqual(result.nodes.map((n) => n.id), ["n1", "n2"]);
  for (const item of [...result.nodes, ...result.edges]) assert.deepEqual(item.evidence, []);
  assert.ok(!JSON.stringify(result).includes(config.apiKey));
});

test("扩展只发送所选名称与数量限制，手动填写的长名称可以作为中心", async (t) => {
  const name = "机器学习".repeat(16);
  const mock = stub(t, body => {
    assert.deepEqual(JSON.parse(body.messages[1].content), {topic: name, limit: 10});
    assert.match(body.messages[0].content, /中心节点/);
    const data = graph();
    data.nodes[0].label = name;
    return answer(data);
  });
  const result = await generateGraph({...topic, topic: name, depth: "compact", expand: true});
  assert.equal(mock.callCount(), 1);
  assert.equal(result.nodes[0].label, name);
  assert.deepEqual(result.documents, []);
  for (const item of [...result.nodes, ...result.edges]) assert.deepEqual(item.evidence, []);
});

test("多份资料按文档分批，合并同类同义词及同向关系并保留独立引句", async (t) => {
  const text = "ML包含监督学习。";
  const second = {...document, id: "d2", text: "# 第二篇\u2028" + text};
  const progress = [];
  const mock = stub(t, (body) => {
    assert.ok(!JSON.stringify(body).includes(document.name));
    assert.ok(body.max_tokens);
    const {lines} = JSON.parse(body.messages[1].content);
    if (lines[0].text === "# 入门") {
      assert.deepEqual(lines[1], {line: 3, text: quote});
      return answer(graph());
    }
    const data = graph(text, 2);
    data.nodes[0].label = "ML";
    data.nodes[0].aliases = [];
    return answer(data);
  });
  const result = await generateGraph({...input, mode: "library", documents: [document, second],
    onProgress: (...args) => progress.push(args)});
  assert.equal(mock.callCount(), 2);
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  assert.equal(result.nodes.length, 2);
  assert.equal(result.edges.length, 1);
  assert.deepEqual(result.nodes[0].aliases, ["ML"]);
  for (const item of [...result.nodes, ...result.edges]) {
    assert.deepEqual(item.evidence, [
      {doc: "d1", line: 3, quote, section: "入门"},
      {doc: "d2", line: 2, quote: text, section: "第二篇"},
    ]);
  }
  assert.deepEqual(result.warnings, []);
});

test("拒绝错误行号、杜撰引句、数值、未通过校验的端点和自环", async (t) => {
  const data = graph();
  data.nodes.push({...data.nodes[1], id: "c", type: "document"});
  data.nodes.push({...data.nodes[1], id: "d", label: "M"});
  for (const changes of [
    {line: 4}, {quote: "伪造"}, {description: "提高了 2 dB"}, {target: "c"}, {target: "d"}, {target: "a"},
  ]) data.edges.push({...data.edges[0], ...changes});
  stub(t, () => answer(data));
  const result = await generateGraph(input);
  assert.equal(result.nodes.length, 2);
  assert.equal(result.edges.length, 1);
  assert.match(result.warnings[0], /过滤 8 条/);
});

test("后续资料暴露缩写歧义时，不将先出现的 ML 并入多个全称", async (t) => {
  const samples = [
    ["ML", "术语", "ML 是术语。"],
    ["机器学习", "监督学习", quote],
    ["最大似然", "估计方法", "最大似然（ML）是估计方法。"],
  ];
  const documents = samples.map(([, , text], index) => ({...document, id: "d" + index, text}));
  let i = 0;
  stub(t, () => {
    const [label, sub, text] = samples[i++];
    const data = graph(text, 1);
    data.nodes[0].label = label;
    data.nodes[0].aliases = label === "ML" ? [] : ["ML"];
    data.nodes[1].label = sub;
    return answer(data);
  });
  const result = await generateGraph({...input, documents});
  assert.deepEqual(result.nodes.filter((n) => n.type === "topic").map((n) => n.label), ["ML", "机器学习", "最大似然"]);
  assert.match(result.warnings[0], /别名/);
});

test("关系引句至少要出现一端，缺少另一端时提示复核", async (t) => {
  const doc = {...document, text: document.text + "\n无关原句。\n机器学习是其中之一。"};
  const data = graph();
  data.edges.push({...data.edges[0], quote: "无关原句。", line: 4, relation: "错误关系"});
  data.edges.push({...data.edges[0], quote: "机器学习是其中之一。", line: 5, relation: "属于"});
  stub(t, () => answer(data));
  const result = await generateGraph({...input, documents: [doc]});
  assert.equal(result.edges.length, 2);
  assert.match(result.warnings[0], /过滤 1 条/);
  assert.match(result.warnings[1], /只出现一端/);
});

test("跨段不允许引用未发送的文字，超长单行保持原始行号和完整码点", async (t) => {
  const text = "a".repeat(7999) + "📕" + quote;
  const doc = {...document, text};
  const parts = [];
  stub(t, (body) => {
    parts.push(JSON.parse(body.messages[1].content).lines[0]);
    return answer(graph(quote, 1));
  });
  const result = await generateGraph({...input, documents: [doc]});
  assert.equal(parts.length, 2);
  assert.equal(parts[1].text, "📕" + quote);
  assert.deepEqual(result.edges[0].evidence, [{doc: "d1", quote, line: 1, section: "笔记"}]);
  assert.match(result.warnings[0], /过滤 3 条/);
});

test("达到节点上限时不会保留悬空关系", async (t) => {
  const nodes = Array.from({length: 32}, (_, i) => ({id: "x" + i, label: "概念" + i, type: "concept", description: "中文"}));
  const edges = nodes.slice(1).map(({id}) => ({source: "x0", target: id, relation: "包含", description: "中文"}));
  stub(t, () => answer({nodes, edges}));
  const result = await generateGraph({...topic, depth: "compact"});
  assert.equal(result.nodes.length, 30);
  assert.equal(result.edges.length, 29);
  assert.match(result.warnings[0], /上限/);
});

test("未批准的模型、空密钥和预先取消均不发送请求", async (t) => {
  const mock = stub(t, () => answer(graph()));
  await assert.rejects(generateGraph({...input, config: {...config, baseUrl: "https://unknown.example.com"}}), /未获允许/);
  await assert.rejects(generateGraph({...input, config: {...config, apiKey: " "}}), /API Key/);
  await assert.rejects(generateGraph({...input, signal: AbortSignal.abort()}), {name: "AbortError"});
  assert.equal(mock.callCount(), 0);
});

test("失败、截断、泄密、不可用数据均不自动重试或暴露原始响应", async (t) => {
  const results = [
    new Response(config.apiKey, {status: 429}), answer(graph(), "length"), answer({secret: config.apiKey}),
    answer({nodes: []}), answer({nodes: [], edges: []}),
  ];
  const mock = stub(t, () => results.shift());
  for (const expected of [/HTTP 429/, /被截断/, /预期的 JSON/, /图谱 JSON/, /没有可用/]) {
    await assert.rejects(generateGraph(input), expected);
  }
  assert.equal(mock.callCount(), 5);
});

test("取消后不再继续发送剩余文档", async (t) => {
  const controller = new AbortController();
  const mock = stub(t, () => answer(graph()));
  await assert.rejects(generateGraph({...input, documents: [document, {...document, id: "d2"}],
    signal: controller.signal, onProgress: () => controller.abort()}), {name: "AbortError"});
  assert.equal(mock.callCount(), 1);
});

test("模型请求在读响应体时仍可超时或取消", async (t) => {
  const controller = new AbortController();
  stub(t, (_, init) => ({
    status: 200,
    json: () => new Promise((resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(init.signal.reason), {once: true});
    }),
  }));
  await assert.rejects(requestModelJson(config, {}, {timeout: 5}), /超时/);
  const pending = generateGraph({...topic, signal: controller.signal});
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending, {name: "AbortError"});
});
