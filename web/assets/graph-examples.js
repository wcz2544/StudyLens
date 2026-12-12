import {splitLinesKeepEnds} from "./core.js";

// 示例只维护讲解和定位短语。展示与导出的原文、行号和章节都取自站点的公开资料。
function node(label, type, aliases, description, ...refs) {
  return {label, type, aliases, description, refs};
}

export const examples = {
  python: {
    title: "Python 列表",
    name: "04_Python_数据结构.md",
    anchors: {
      sequence: "列表和字符串有很多共性",
      mutable: "列表是 mutable",
      stack: "最后添加的元素会最先被取出",
      queue: "首先添加的元素将被首先提取",
      deque: "实现队列最好用",
      comprehension: "列表推导式创建列表的方式更简洁",
      append: "在列表末尾添加一项",
      pop: "移除列表中给定位置上的条目",
      positive: "[x for x in vec if x >= 0]",
      copy: "返回列表的浅拷贝",
    },
    nodes: [
      node("Python 列表", "topic", ["list", "列表"], "列表是一种可变序列。你可以按索引访问元素，用切片取出一段，也可以逐个遍历。", "sequence", "mutable"),
      node("栈", "application", ["堆栈", "后进先出", "LIFO"], "最后放进去的元素最先取出。用列表实现栈时，把列表末尾当作栈顶。", "stack", "append"),
      node("队列", "application", ["先进先出", "FIFO"], "先加入的元素先取出。如果从列表开头取出一项，其余元素都要移动一位。", "queue"),
      node("列表推导式", "method", ["list comprehension"], "在一个表达式里遍历数据，逐项计算或筛选，把结果收集到新列表中。", "comprehension"),
      node("切片", "concept", ["slice"], "切片可以取出序列的一段。省略两端的边界，a[:] 就取出整个列表。", "sequence", "copy"),
      node("append()", "method", ["list.append", "入栈"], "调用 append() 会在列表末尾添加一项。", "append", "stack"),
      node("pop()", "method", ["list.pop", "出栈"], "不指定索引时，a.pop() 会移除并返回末尾元素。如果列表为空，会引发 IndexError。", "pop"),
      node("双端队列", "concept", ["deque", "collections.deque"], "collections.deque 能在两端快速添加或删除元素，适合实现队列。", "deque"),
      node("条件筛选", "application", ["if 子句"], "在推导式中写入 if x >= 0，可以保留零和正数，排除负数。", "positive"),
      node("浅拷贝", "concept", ["copy()", "list.copy"], "对列表 a 调用 a.copy() 可以得到浅拷贝，写成 a[:] 也有同样的效果。", "copy"),
    ],
    // 前两个数字是节点在上表中的序号，从 1 开始。首层控制在四到五个分支。
    edges: [
      [1, 2, "可实现", "列表末尾既能添加元素也能弹出元素，恰好符合栈的后进先出顺序。", "stack"],
      [1, 3, "可实现", "列表可以按先进先出的顺序使用，但从开头移除元素会拖慢操作。", "queue"],
      [4, 1, "创建", "列表推导式把对每个元素的处理结果放在一个新列表里。", "comprehension"],
      [1, 5, "支持", "列表和字符串都属于序列，都支持索引和切片操作。", "sequence"],
      [2, 6, "入栈用", "将栈顶设在列表末尾，调用 append() 就能把新元素放到栈顶。", "stack", "append"],
      [2, 7, "出栈用", "调用不带索引的 pop() 就能取出最后压入的元素。", "stack", "pop"],
      [3, 8, "适合用", "队列需要从一端添加、从另一端取出，deque 支持快速操作这两端。", "queue", "deque"],
      [4, 9, "支持", "在列表推导式中加入条件，就能只收集满足条件的元素。", "comprehension", "positive"],
      [5, 10, "可生成", "对列表使用完整切片 a[:] 可以得到浅拷贝。", "copy"],
    ],
  },
  retrieval: {
    title: "信息检索",
    name: "02_检索实验.md",
    anchors: {
      features: "本项目的基线采用字符 TF-IDF",
      similarity: "两个向量的点积等于余弦相似度",
      chunks: "相邻窗口重叠八十个字符",
      candidates: "默认最多取三个相关段落",
      evaluation: "先固定问题集和参考证据",
    },
    nodes: [
      node("信息检索", "topic", ["检索实验", "文本检索"], "这次实验把资料切成段落，比较文本的匹配程度，再把相关段落交给模型。", "chunks", "similarity", "candidates"),
      node("字符 TF-IDF", "method", ["TF-IDF", "TFIDF"], "实验基线从文本里提取字符特征，无需下载嵌入模型。", "features"),
      node("余弦相似度", "metric", ["相似度", "cosine similarity"], "分数反映两段文本有多匹配。单凭这个分数，无法判断模型答对的概率。", "similarity"),
      node("候选数量", "parameter", ["候选段落", "Top K"], "本次实验默认最多取三个相关段落。增加候选可能补充信息，也可能带来噪声并拉长模型输入。", "candidates"),
      node("分段长度", "parameter", ["分段设置", "窗口长度"], "实验起初把每段长度设为五百个字符，让相邻窗口共享八十个字符。", "chunks"),
      node("检索评测", "method", ["评测原则"], "先固定问题集和参考证据，再比较不同的检索配置。", "evaluation"),
      node("字符片段", "concept", ["字符特征", "单字"], "这里的特征既有单字，也有连续两个或三个字符组成的片段。", "features"),
      node("归一化后的点积", "formula", ["向量点积", "dot product", "L2 归一化"], "当两个文本向量都经过 L2 归一化，它们的点积就等于余弦相似度。", "similarity"),
      node("滑动窗口", "method", ["窗口重叠"], "处理 Markdown 时先按标题划分小节。遇到过长的小节，再用重叠的窗口继续切分。", "chunks"),
      node("独立测试集", "concept", ["测试集"], "用开发集调参，把独立测试集留给最终报告。反复根据测试结果调参会破坏这项分工。", "evaluation"),
    ],
    edges: [
      [1, 2, "基线采用", "这套检索实验用字符 TF-IDF 表示文本。", "features"],
      [1, 3, "使用", "实验用余弦相似度衡量文本匹配程度。", "similarity"],
      [1, 4, "限制", "送给模型的相关段落有数量上限，默认最多三段。", "candidates"],
      [1, 5, "设置", "分段长度决定窗口覆盖范围，实验的初始值是五百个字符。", "chunks"],
      [1, 6, "需要", "比较不同检索配置时，应让它们使用相同的问题集和参考证据。", "evaluation"],
      [2, 7, "提取", "这套字符 TF-IDF 基线使用一至三个字符的连续片段。", "features"],
      [3, 8, "等于", "先对两个向量做 L2 归一化，再求点积，就能得到余弦相似度。", "similarity"],
      [9, 5, "依照", "对过长的小节，滑动窗口按设定长度取段，并保留相邻段之间的重叠。", "chunks"],
      [6, 10, "最终使用", "调参阶段使用开发集。最终报告采用独立测试集的结果。", "evaluation"],
    ],
  },
};

export function exampleGraph(key, files) {
  if (!Object.hasOwn(examples, key)) throw new Error("未找到这个示例图谱。");
  const {title, name, anchors, nodes, edges} = examples[key];
  const text = files.find((file) => file.name === name)?.text;
  if (!text) throw new Error("缺少示例资料 " + name);
  const lines = splitLinesKeepEnds(text).map((line) => line.trimEnd());
  const document = {id: "d1", name, title: lines[0].replace(/^#\s+/, ""), text};
  const citations = new Map();
  let section = document.title;
  // 不依赖固定行号。若出处失效或出现歧义，提示重新核对，避免静默指向另一段文字。
  lines.forEach((quote, index) => {
    const heading = /^#{1,6}\s+(.+)$/.exec(quote);
    if (heading) section = heading[1];
    for (const [id, phrase] of Object.entries(anchors)) {
      if (!quote.includes(phrase)) continue;
      if (citations.has(id)) throw new Error("示例引文位置不唯一，请核对 " + name);
      citations.set(id, {doc: document.id, line: index + 1, section, quote});
    }
  });
  const evidence = (refs) => refs.map((ref) => {
    if (!citations.has(ref)) throw new Error("示例引文与原文不符，请核对 " + name);
    return citations.get(ref);
  });
  return {
    title, mode: "library", documents: [document], warnings: [],
    nodes: nodes.map(({refs, ...n}, i) => ({id: "n" + (i + 1), ...n, evidence: evidence(refs)})),
    edges: edges.map(([from, to, relation, description, ...refs]) => ({
      source: "n" + from, target: "n" + to, relation, description, evidence: evidence(refs),
    })),
  };
}
