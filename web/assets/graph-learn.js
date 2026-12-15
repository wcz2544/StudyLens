import {el, openDocument} from "./source.js";
import {types, searchNodes} from "./graph-core.js?v=22";
import {markStudy} from "./graph-store.js?v=23";
import {requestLesson} from "./graph-request.js?v=23";
import {studyScope, planRoute, routeRequest, routePrompt, validateRoute} from "./graph-route.js";
import {indexNotes, retrieveGraph, answerPrompt, checkAnswer} from "./graph-qa.js";

const $ = id => document.getElementById(id);
const statuses = [["", "未学习"], ["learning", "学习中"], ["mastered", "已掌握"]];
const btn = (name, cls, action) => {
  const button = el("button", cls, name);
  button.onclick = action;
  return button;
};

function options(select, nodes, empty) {
  select.replaceChildren();
  if (empty) select.append(new Option(empty, ""));
  for (const n of nodes) select.append(new Option(n.label + " · " + types[n.type], n.id));
}

function meter(nodes) {
  const mastered = nodes.filter(n => n.study === "mastered").length;
  const learning = nodes.filter(n => n.study === "learning").length;
  const bar = el("div", "study-track");
  for (const [name, count] of [["mastered", mastered], ["learning", learning]]) {
    const part = el("span", name);
    part.style.width = (count * 100 / nodes.length) + "%";
    bar.append(part);
  }
  const box = el("div", "study-meter");
  const caption = el("div", "row");
  caption.append(el("b", "", "已掌握 " + mastered + " / " + nodes.length), el("span", "", "学习中 " + learning));
  box.append(caption, bar);
  return box;
}

export function createStudy({graph, demo, jump, icon, notify}) {
  const panel = $("study-panel"), body = $("study-content");
  let data = graph, scope, record, savedPath, lastQA, saving = false;
  const key = id => "studylens.study." + demo + "." + id;
  // 示例不修改公共数据。固定示例的进度只在当前浏览器保存，个人图谱则跟随 IndexedDB 事务。
  if (demo) {
    try {
      for (const n of data.nodes) {
        const value = localStorage.getItem(key(n.id));
        if (value === "mastered" || value === "learning") n.study = value;
      }
    } catch { /* 仍可浏览示例。尝试保存时说明存储限制。 */ }
  }
  const origin = id => data.nodes.find(n => n.id === id);

  function message(text = "") {
    if (!panel.open) return notify(text, true);
    $("study-error").hidden = !text;
    $("study-error").textContent = text;
    if (text) panel.scrollTop = 0;
  }

  function summary() {
    const heading = el("div", "row");
    heading.append(el("strong", "", "学习进度"), icon("arrow"));
    $("study-summary").replaceChildren(heading, meter(data.nodes));
  }

  async function mark(id, value, refresh) {
    const n = origin(id);
    if (saving || !n || (n.study || "") === value) return;
    saving = true;
    const current = data;
    try {
      if (panel.open) message();
      if (current.id) {
        const saved = await markStudy(current, id, value || undefined);
        current.updatedAt = saved.updatedAt;
      } else if (demo) {
        try {
          if (value) localStorage.setItem(key(id), value);
          else localStorage.removeItem(key(id));
        } catch { throw new Error("请允许浏览器保存站点数据后再记录进度。"); }
      } else notify("临时图谱的进度仅本页有效，请导出 JSON 备份。");
      if (value) n.study = value;
      else delete n.study;
      if (data !== current) return;
      summary();
      for (const item of document.querySelectorAll(".study-status")) {
        if (item.dataset.id !== id) continue;
        item.dataset.state = value;
        for (const b of item.children) b.setAttribute("aria-pressed", b.value === value);
      }
      if (panel.open) refresh?.();
    } catch (error) { message(error.message); }
    finally { saving = false; }
  }

  function status(id, refresh) {
    const n = origin(id);
    const row = el("div", "study-status");
    row.dataset.id = id;
    row.dataset.state = n.study || "";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", n.label + "的学习状态");
    for (const [value, label] of statuses) {
      const item = btn(label, "", () => mark(id, value, refresh));
      item.value = value;
      item.setAttribute("aria-pressed", row.dataset.state === value);
      row.append(item);
    }
    return row;
  }

  function open(mode, title, symbol) {
    $("study-title").replaceChildren(icon(symbol), title);
    body.className = "study-" + mode;
    body.replaceChildren(...(mode === "all" ? [] : [$(mode + "-template").content.cloneNode(true)]));
    if (!panel.open) panel.showModal();
    message();
    panel.scrollTop = 0;
  }

  function visit(id) {
    panel.close();
    jump(id);
  }

  function allProgress() {
    $("filters").close();
    open("all", "学习进度", "chart");
    const filter = el("select"), search = el("input");
    filter.setAttribute("aria-label", "按学习状态筛选");
    filter.append(new Option("全部状态", "all"), ...statuses.map(([value,label]) => new Option(label, value)));
    search.type = "search";
    search.placeholder = "搜索知识点或别名";
    search.setAttribute("aria-label", "查找学习记录");
    const controls = el("div", "study-tools");
    controls.append(search, filter);
    const summary = el("div"), list = el("div", "study-list");
    body.append(summary, controls, list);
    const update = () => {
      summary.replaceChildren(meter(data.nodes));
      list.replaceChildren();
      for (const n of searchNodes(data.nodes, search.value)) {
        if (filter.value !== "all" && (n.study || "") !== filter.value) continue;
        const row = el("div", "study-entry");
        const label = btn(n.label, "study-link", () => visit(n.id));
        label.prepend(icon("focus"));
        row.append(label, status(n.id, update));
        list.append(row);
      }
      if (!list.childElementCount) list.append(el("p", "study-hint", "没有符合筛选条件的知识点。"));
    };
    search.oninput = filter.onchange = update;
    update();
  }

  function route() {
    const id = record?.target || record?.id;
    if (!scope.nodes.some(n => n.id === id)) return;
    open("path", "学习路径", "compass");
    const start = $("path-start"), target = $("path-target"), goal = $("path-goal"), output = $("path-result");
    const resume = $("resume-path"), send = $("plan-ai");
    options(start, scope.nodes, "自动选择起点");
    options(target, scope.nodes);
    target.value = id;
    let plan;
    const show = () => {
      const nodes = plan.order.map(step => origin(step.id));
      const header = el("div", "row");
      header.append(el("h3", "", plan.ai ? "AI 学习计划" : "图谱推荐路径"), btn("全部进度", "study-link", allProgress));
      const hint = plan.ai ? "任务与自测题由 AI 生成，请结合原文核对。" : "仅标注图中明确写出的先修关系。其他步骤按已有连线推荐。";
      const notice = el("p", "study-hint", nodes.length === 1 ? "当前为单点学习。可更换起点或目标，探索更多连线。" : hint);
      const list = el("ol", "route-steps");
      const next = nodes.find(n => n.study !== "mastered");
      const go = btn(next ? "继续学习 · " + next.label : "本路径已全部掌握", "study-next", () => visit(next.id));
      go.disabled = !next;
      output.replaceChildren(header, meter(nodes), notice, list, go);
      plan.order.forEach(({id, edge, task, check}, index) => {
        const n = origin(id);
        const row = el("li", "route-step");
        row.dataset.state = n.study || "";
        const number = el("span", "route-number", n.study === "mastered" ? "✓" : String(index + 1));
        const head = el("div", "row");
        const label = btn(n.label, "study-link", () => visit(n.id));
        label.append(icon("arrow"));
        head.append(label, el("small", "", id === plan.target ? "目标" : types[n.type]));
        row.append(number, head);
        const prior = plan.constraints.filter(([,after]) => after === id).map(([before]) => origin(before).label);
        if (prior.length) row.append(el("p", "route-reason", "图中先修 · " + prior.join("、")));
        else if (edge) row.append(el("p", "route-reason", [origin(edge.source).label, edge.relation, origin(edge.target).label].join(" → ")));
        row.append(el("p", "", task || n.description || "查看这个知识点与相邻节点的联系。"));
        if (check) row.append(el("p", "route-check", "自测 · " + check));
        row.append(status(id, show));
        list.append(row);
      });
      resume.hidden = !savedPath || plan === savedPath.plan;
    };
    function preview() {
      message();
      try {
        plan = planRoute(scope, target.value, start.value);
        send.disabled = false;
        show();
      } catch (error) {
        plan = null;
        send.disabled = true;
        output.replaceChildren(el("p", "study-hint", error.message));
        resume.hidden = !savedPath;
      }
    }
    const restore = () => {
      plan = savedPath.plan;
      start.value = plan.start;
      target.value = plan.target;
      goal.value = savedPath.goal;
      send.disabled = false;
      message();
      show();
    };
    start.onchange = target.onchange = preview;
    resume.onclick = restore;
    send.onclick = async () => {
      send.disabled = true;
      message();
      try {
        const payload = routeRequest(scope, plan, goal.value);
        const result = await requestLesson("route", routePrompt, payload);
        if (result === null) return;
        plan = validateRoute(result, plan, payload);
        savedPath = {plan, goal: goal.value};
        show();
        output.scrollTop = 0;
        reveal(output);
      } catch (error) { message(error.message); }
      finally { send.disabled = false; }
    };
    if (savedPath?.plan.target === id) restore();
    else preview();
  }

  function reveal(output) {
    if (matchMedia("(max-width: 700px)").matches) output.scrollIntoView({block: "start"});
  }

  function evidenceLink(item) {
    const doc = scope.documents.find(d => d.id === item.doc);
    if (!doc) return btn(item.kind, "study-link", () => visit(item.nodeId));
    const name = doc.name + " · 第 " + item.startLine + (item.endLine !== item.startLine ? "–" + item.endLine : "") + " 行";
    const link = btn(name, "study-link", () =>
      openDocument({...doc, path: "问答依据"}, {...item, quote: item.kind === "图谱引文" ? item.text : ""}));
    link.prepend(icon("file"));
    return link;
  }

  function question() {
    const initial = record.source ? [record.source, record.target] : [record.id];
    const selected = initial.slice();
    open("qa", "图谱问答", "chat");
    const picked = $("qa-picked"), add = $("qa-add"), input = $("qa-text"), presets = $("qa-presets");
    const output = $("qa-result"), answer = $("qa-answer"), findings = $("qa-findings");
    const hint = $("qa-hint"), send = $("qa-send");
    const compare = "对比所选知识点的主要区别，并说明它们之间的联系。";
    const explain = "请解释所选知识点，以及它和相邻知识点的联系。";
    const prompts = [["解释", explain], ["对比", compare], ["通俗讲解", "用初学者能听懂的话讲解所选内容，举一个简单的例子。"],
      ["面试题", "围绕所选知识点设计两道面试题，并给出参考答案。"]];
    let index, result, response;
    function picks() {
      picked.replaceChildren();
      $("qa-count").textContent = selected.length + " / 4";
      selected.forEach(id => {
        const n = origin(id);
        const chip = btn(n.label, "qa-chip", () => {
          selected.splice(selected.indexOf(id), 1);
          if (selected.length === 1 && input.value === compare) input.value = explain;
          picks();
          lookup();
        });
        chip.setAttribute("aria-label", "移除" + n.label);
        chip.disabled = selected.length === 1;
        chip.dataset.type = n.type;
        if (!chip.disabled) chip.append(icon("close"));
        picked.append(chip);
      });
      const remaining = scope.nodes.filter(n => !selected.includes(n.id));
      options(add, remaining, "＋ 添加知识点");
      add.hidden = selected.length >= 4 || !remaining.length;
      presets.replaceChildren();
      for (const [name, text] of prompts) {
        const action = btn(name, "", () => { input.value = text; lookup(); });
        action.disabled = name === "对比" && selected.length < 2;
        if (action.disabled) action.title = "请先添加一个知识点";
        presets.append(action);
      }
    }
    function drawAnswer() {
      answer.hidden = !response;
      answer.replaceChildren();
      if (!response) return;
      const heading = el("h3", "", "AI 回答");
      heading.prepend(icon("spark"));
      answer.append(heading, el("p", "qa-prose", response.answer));
      if (response.insufficient) return;
      const cited = el("div", "qa-cited");
      for (const item of response.cited) {
        const link = evidenceLink(item);
        link.prepend("[" + item.id + "] ");
        cited.append(link);
      }
      answer.append(cited, el("p", "study-hint", response.cited.some(e => !e.doc)
        ? "本回答引用了无原文依据的图谱说明，请自行核实。" : "引用编号已经核对，请打开原文确认结论。"));
    }
    function results(vectorOnly = false) {
      const tabs = el("div", "qa-tabs");
      for (const [text, baseline] of [["图谱增强", false], ["仅正文", true]]) {
        const tab = btn(text, "", () => results(baseline));
        tab.setAttribute("aria-pressed", baseline === vectorOnly);
        tab.disabled = baseline && !scope.documents.length;
        tabs.append(tab);
      }
      const items = vectorOnly ? result.vector : result.evidence;
      const head = el("div", "row");
      head.append(el("h3", "", "检索依据 · " + items.length), tabs);
      findings.replaceChildren(head);
      if (vectorOnly) {
        findings.append(el("p", "study-hint", "只用知识点名称和问题检索相似正文，使用字符 TF-IDF。AI 回答始终使用图谱增强结果。"));
      } else {
        const context = el("div", "qa-map");
        for (const {from, to, steps} of result.paths) {
          const title = el("strong", "", from.label + " 与 " + to.label + (steps ? " · " + steps.length + " 跳" : ""));
          context.append(title);
          if (!steps) context.append(el("p", "", "当前筛选中，四跳以内未找到连线。"));
          else for (const {edge} of steps) {
            context.append(el("p", "", [origin(edge.source).label, edge.relation, origin(edge.target).label].join(" → ")));
          }
        }
        if (!result.paths.length) {
          const root = origin(selected[0]);
          context.append(el("strong", "", root.label), el("p", "", root.description || "暂无说明。"));
        }
        const neighbors = el("div", "qa-near");
        for (const n of result.context.filter(n => !selected.includes(n.id)).slice(0, 6)) {
          const select = btn("＋ " + n.label, "", () => include(n.id));
          select.title = "加入提问范围";
          neighbors.append(select);
        }
        if (selected.length < 4 && neighbors.childElementCount) context.append(neighbors);
        findings.append(context);
      }
      if (!items.length) findings.append(el("p", "study-hint", "没有找到匹配的依据。请调整问题或资料范围。"));
      for (const item of items) {
        const block = el("article", "qa-source");
        const meta = el("div", "qa-meta");
        meta.append(el("span", "", (item.id ? item.id + " · " : "") + item.kind), evidenceLink(item));
        block.append(meta, el("p", "", item.text));
        findings.append(block);
      }
    }
    function lookup() {
      message();
      response = null;
      drawAnswer();
      findings.replaceChildren();
      try {
        index ??= indexNotes(scope.documents);
        result = retrieveGraph(scope, selected, input.value, index, record.source ? record.id : null);
        results();
        hint.textContent = scope.documents.length
          ? "当前范围含 " + scope.documents.length + " 份资料。查找依据在本地完成，AI 回答前可预览发送内容。"
          : "当前范围没有文档。回答只能引用图谱说明，请自行核实。";
        output.scrollTop = 0;
        return true;
      } catch (error) { message(error.message); return false; }
    }
    function include(id) {
      if (!id || selected.includes(id) || selected.length >= 4) return;
      selected.push(id);
      if (input.value === explain) input.value = compare;
      picks();
      lookup();
    }
    add.onchange = () => include(add.value);
    input.oninput = () => {
      answer.hidden = true;
      findings.replaceChildren(el("p", "study-hint", "问题已修改，点击「查找依据」更新检索结果。"));
    };
    $("qa-lookup").onclick = () => { if (lookup()) reveal(output); };
    send.onclick = async () => {
      if (!lookup()) return;
      send.disabled = true;
      try {
        const raw = await requestLesson("question", answerPrompt, result.payload);
        if (raw === null) return;
        response = checkAnswer(raw, result.evidence);
        lastQA = {initial, focus: record.id, selected: selected.slice(), text: input.value, response};
        drawAnswer();
        reveal(output);
      } catch (error) { message(error.message); }
      finally { send.disabled = false; }
    };
    const resume = lastQA && lastQA.focus === record.id && lastQA.initial.join() === initial.join();
    if (resume) selected.splice(0, selected.length, ...lastQA.selected);
    input.value = resume ? lastQA.text : selected.length > 1 ? compare : explain;
    picks();
    lookup();
    if (resume) {
      response = lastQA.response;
      drawAnswer();
    }
  }

  $("study-close").onclick = () => panel.close();
  $("study-summary").onclick = allProgress;
  $("graph-ask").onclick = question;
  $("learn-path").onclick = route;
  return {
    // 不复用旧筛选范围或旧版本的证据、路径和模型回答。
    reset(graph, filtered, sources) {
      data = graph;
      scope = studyScope(data, filtered, sources);
      savedPath = lastQA = record = null;
      $("graph-ask").disabled = $("learn-path").disabled = true;
      summary();
    },
    select(item) {
      record = item;
      const synthetic = item.type === "document" || item.source?.startsWith("doc-");
      $("graph-ask").disabled = $("learn-path").disabled = !!synthetic;
      if (!synthetic && !item.source) return status(item.id);
      return null;
    },
  };
}
