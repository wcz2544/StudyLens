import {splitLinesKeepEnds} from "./core.js";

const byId = (id) => document.getElementById(id);

export function el(tag, classes = "", content = null) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (content !== null) node.textContent = content;
  return node;
}

// 各入口按同一份原文行号定位，仅对公开 FPGA 笔记启用外部参考链接。
export function openDocument(doc, chunk) {
  const dialog = byId("document-dialog");
  byId("document-title").textContent = doc.name;
  const location = chunk ? " · 定位到第 " + chunk.startLine +
    (chunk.startLine === chunk.endLine ? "" : "–" + chunk.endLine) + " 行" : "";
  byId("document-meta").textContent = doc.path + location;
  const lines = splitLinesKeepEnds(doc.text);
  const list = byId("document-lines");
  // 逐行写入片段，避免把长文的全部行作为参数展开导致栈溢出。
  const content = document.createDocumentFragment();
  lines.forEach((text, index) => {
    const number = index + 1;
    const focused = chunk && number >= chunk.startLine && number <= chunk.endLine;
    const node = el("li", focused ? "line focused" : "line");
    const lineNumber = el("span", "ln", number);
    lineNumber.setAttribute("aria-hidden", "true");
    const line = text.replace(/\n$/, "");
    const contents = el("span");
    const reference = /^- \[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/.exec(line);
    if (reference && doc.origin === "FPGA 工程笔记") {
      const link = el("a", "", reference[1]);
      link.href = reference[2];
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      contents.append("- ", link);
    } else if (focused && chunk.quote && line.includes(chunk.quote)) {
      // 精确引句保留上下文，按文本节点写入，避免把笔记内容解释成 HTML。
      const start = line.indexOf(chunk.quote);
      contents.append(line.slice(0, start), el("mark", "", chunk.quote), line.slice(start + chunk.quote.length));
    } else {
      contents.textContent = line;
    }
    node.append(lineNumber, contents);
    content.append(node);
  });
  list.replaceChildren(content);
  dialog.showModal();
  dialog.scrollTop = 0;
  if (chunk) list.querySelector(".focused")?.scrollIntoView({block: "center"});
}

byId("document-close").addEventListener("click", () => byId("document-dialog").close());
