import {labelWidth, radialLayout} from "./graph-core.js?v=22";

// 节点色取自左侧图例。画布上的深浅主题需要单独更新，CSS 不会改变 Canvas 内的文字。
function graphStyle() {
  const dark = document.documentElement.classList.contains("dark");
  const paper = dark ? "#202c46" : "#ffffff";
  const line = dark ? "#4c628a" : "#bccbe3";
  const active = dark ? "#a4b9ff" : "#455ade";
  return [
    {selector: "*", style: {"font-family": '"Segoe UI","Microsoft YaHei",sans-serif', "overlay-opacity": 0}},
    {selector: "node", style: {
      "label": "data(label)", "color": dark ? "#e3ebff" : "#304466", "font-size": 16, "font-weight": 600,
      "width": "data(size)", "height": "data(size)", "background-color": "data(color)",
      "border-width": 2, "border-color": paper, "text-margin-y": -5,
      "text-background-color": dark ? "#17233c" : "#f6f9ff", "text-background-opacity": .9, "text-background-padding": 2,
      "text-wrap": "wrap", "text-max-width": 150, "text-overflow-wrap": "anywhere",
      "underlay-opacity": .12, "underlay-color": "data(color)", "underlay-padding": 5, "underlay-shape": "ellipse",
    }},
    {selector: "node.far", style: {"opacity": .75}},
    {selector: "node.main,node.outer", style: {
      "text-valign": "center", "text-margin-y": 0, "text-background-opacity": 0,
      "color": "data(ink)", "border-color": "data(color)", "background-color": "data(tint)",
    }},
    {selector: "node.outer", style: {
      "shape": "roundrectangle", "width": "data(labelWidth)", "height": 39,
      "font-size": 15, "border-width": 1.2, "border-opacity": .65, "underlay-opacity": 0, "opacity": 1,
    }},
    {selector: "node.main", style: {
      "font-size": 16, "font-weight": 700, "text-max-width": 86, "line-height": 1.2,
      "background-fill": "linear-gradient", "background-gradient-direction": "to-bottom-right",
      "background-gradient-stop-colors": n => [paper, n.data("tint")],
      "border-width": 2, "underlay-padding": 5,
    }},
    {selector: "node.center", style: {
      "background-gradient-stop-colors": n => [n.data("color"), n.data("deep")],
      "color": "#fff", "border-color": paper, "border-width": 3, "underlay-padding": 13,
      "underlay-opacity": .19, "font-size": 21, "text-max-width": 96,
      "outline-width": 1.5, "outline-color": "data(color)", "outline-offset": 10, "outline-opacity": .35,
    }},
    {selector: "node.long", style: {"font-size": 13, "text-max-width": 82}},
    {selector: "node.center.long", style: {"font-size": 16, "text-max-width": 101}},
    {selector: "node.overview", style: {"font-size": 29, "text-max-width": 255}},
    // 全图缩小时优先展示枢纽和当前概念附近的标签，放大后自动展开其余标签。
    {selector: "node.overview.leaf.far", style: {"min-zoomed-font-size": 12}},
    {selector: "node.overview.hub", style: {"font-size": 36, "opacity": 1}},
    {selector: "node.overview.selected,node.overview.hover", style: {
      "underlay-padding": 10, "underlay-opacity": .3, "font-weight": 700, "color": "data(ink)",
      "min-zoomed-font-size": 0, "font-size": 40, "z-index": 10,
    }},
    {selector: "edge", style: {
      "curve-style": "bezier", "width": 1.65, "line-color": line, "target-arrow-color": line,
      "target-arrow-shape": "triangle", "arrow-scale": .94, "line-cap": "round",
      "text-background-color": paper, "text-background-opacity": 1, "text-background-padding": 4,
      "text-background-shape": "roundrectangle", "text-border-opacity": 1, "text-border-width": 1,
      "text-border-color": dark ? "#3f5173" : "#dce5f3", "font-size": 14, "font-weight": 600,
      "color": dark ? "#ccd9f7" : "#405375", "text-events": "yes", "line-height": 1.2,
      "text-wrap": "wrap", "text-max-width": 90,
    }},
    {selector: "edge.direct", style: {
      "width": 2.3, "line-color": "#859fdb", "target-arrow-color": "#7896da", "label": "data(relation)",
      "curve-style": "unbundled-bezier", "control-point-distances": 16, "control-point-weights": .5,
    }},
    // 同一对节点可有多条手动或扩展关系，按方向分开曲线与可点击的标签。
    {selector: "edge.parallel", style: {"curve-style": "bezier", "control-point-step-size": 120}},
    {selector: "edge.cites", style: {"line-style": "dashed"}},
    {selector: "edge.expansion", style: {"line-style": "dashed", "line-color": "#9685ee",
      "target-arrow-color": "#9685ee", "line-dash-pattern": [7, 4]}},
    {selector: "edge.highlight,edge.hover", style: {
      "label": "data(relation)", "line-color": active, "target-arrow-color": active,
      "color": active, "width": 3.3, "z-index": 9, "text-border-color": active,
    }},
    {selector: "node.hover", style: {"underlay-opacity": .27, "opacity": 1}},
    {selector: "node.outer.hover", style: {"underlay-opacity": 0, "border-width": 2}},
  ];
}

// 只在词组边界断行，避免“信息吞 / 吐量”等不自然的切分。
function splitRelation(text) {
  if (text.length < 5) return text;
  return text.replace(/^(据此|列为|按公式|完成后|通过后|借助报告|可优先|可能|比较|安排|核对|传输|同步|检查|记录|评估|提供)/, "$1\n");
}

export function createView(container, palette, onNode, onEdge, onZoom) {
  const cy = window.cytoscape({container, style: graphStyle(), layout: {name: "preset"},
    autounselectify: true, boxSelectionEnabled: false, minZoom: .04, maxZoom: 5});
  let initialZoom = 1;
  cy.on("tap", "node", (e) => onNode(e.target.id()));
  cy.on("tap", "edge", (e) => onEdge(e.target.id()));
  cy.on("mouseover mouseout", "node,edge", (e) => {
    const hover = e.type === "mouseover";
    e.target.toggleClass("hover", hover);
    container.style.cursor = hover ? "pointer" : "grab";
  });
  cy.on("zoom", () => onZoom(Math.round(100 * cy.zoom() / initialZoom)));

  // 上下各留出一条工具栏。用相对比例显示缩放，换屏后重新适配可用空间。
  function fit() {
    cy.resize();
    if (!cy.nodes().length) return;
    const box = cy.elements().boundingBox();
    const narrow = cy.width() < 580;
    initialZoom = Math.min((cy.width() - (narrow ? 28 : 48)) / box.w,
      (cy.height() - (narrow ? 116 : 148)) / box.h, 1.5);
    cy.zoom(initialZoom);
    cy.center();
    onZoom(100);
  }
  new ResizeObserver(fit).observe(container);

  function select(id, edgeId) {
    const selected = cy.getElementById(id);
    const edge = cy.getElementById(edgeId || "");
    const focus = edge.length ? edge.connectedNodes() : selected.closedNeighborhood().nodes();
    cy.batch(() => {
      cy.elements().removeClass("highlight selected far");
      cy.nodes().difference(focus).addClass("far");
      if (edge.length) edge.addClass("highlight");
      else selected.filter(".overview").addClass("selected");
    });
  }

  function draw(graph, id, focused) {
    const aspect = (cy.width() - 48) / Math.max(1, cy.height() - 148);
    const positions = focused ? radialLayout(graph, id, aspect) : {};
    const degree = new Map(graph.nodes.map((n) => [n.id, 0]));
    const direct = new Map();
    for (const {source, target} of graph.edges) {
      if (source !== id && target !== id) continue;
      const other = source === id ? target : source;
      direct.set(other, (direct.get(other) ?? 0) + 1);
    }
    const edges = graph.edges.map(({source, target, relation, id: key, origin}) => {
      degree.set(source, degree.get(source) + 1);
      degree.set(target, degree.get(target) + 1);
      const near = source === id || target === id;
      const other = source === id ? target : source;
      return {data: {source, target, relation: splitRelation(relation), id: key}, classes:
        (near && focused ? "direct " : "") + (near && focused && direct.get(other) > 1 ? "parallel " : "")
        + (source.startsWith("doc-") ? "cites" : origin || "")};
    });
    const nodes = graph.nodes.map((n) => {
      const main = focused && (n.id === id || direct.has(n.id));
      const size = main ? (n.id === id ? 114 : 90) : 27 + Math.min(degree.get(n.id), 7) * 5;
      let classes = main ? (n.id === id ? "main center" : "main") : focused ? "outer" : "overview";
      if (degree.get(n.id) <= 2 && graph.nodes.length > 20) classes += " leaf";
      if (degree.get(n.id) >= 4) classes += " hub";
      // 画布标签限制在节点范围内，侧栏和搜索保留完整名称。
      const chars = [...n.label];
      const max = main ? 15 : 18;
      let label = chars.length > max ? chars.slice(0, max - 1).join("") + "…" : n.label;
      if (main && label.length > 8) {
        classes += " long";
        label = label.replace(" ", "\n");
      } else if (main && label.includes(" ") && labelWidth(label) > 98 && n.id === id) {
        label = label.replace(" ", "\n");
      } else if (main && /^[\u4e00-\u9fa5]{5,}$/.test(label)) {
        label = label.replace(/(吞吐量|帧间隔|信息位数|寄存器链|延时|公式|实验|路径|信号)$/, "\n$1");
      }
      return {data: {id: n.id, type: n.type, label, size, labelWidth: labelWidth(n.label), ...palette[n.type]},
        classes, position: positions[n.id]};
    });
    cy.batch(() => {
      cy.elements().remove();
      cy.add([...nodes, ...edges]);
    });
    if (!nodes.length) return;
    if (!focused) {
      // 网格初值与组件排布同时照顾筛选后出现的孤点。
      cy.layout({name: "grid", fit: false, avoidOverlapPadding: 70}).run();
      if (edges.length) cy.layout({name: "cose", animate: false, fit: false,
        idealEdgeLength: () => 82, nodeRepulsion: () => 13000, componentSpacing: 100,
        nodeDimensionsIncludeLabels: true, randomize: false}).run();
      const box = cy.nodes().boundingBox();
      if (box.h > box.w && cy.width() > cy.height() - 148) {
        cy.nodes().positions((n) => ({x: n.position("y"), y: n.position("x")}));
      }
    }
    select(id);
    fit();
  }
  return {
    draw, select,
    recolor() {
      cy.batch(() => cy.nodes().forEach((n) => n.data(palette[n.data("type")])));
      cy.style(graphStyle());
    },
    zoom(factor) {
      cy.zoom({level: cy.zoom() * factor, renderedPosition: {x: cy.width() / 2, y: cy.height() / 2}});
    },
    png: () => cy.png({output: "blob", full: true, maxWidth: 3200, maxHeight: 2600,
      bg: getComputedStyle(container).getPropertyValue("--canvas").trim()}),
  };
}
