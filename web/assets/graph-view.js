import {radialLayout} from "./graph-core.js";

// 画布颜色取自侧栏图例。聚焦模式只对直接关系常显文字，避免二跳标签压住节点。
const style = [
  {selector: "*", style: {"font-family": '"Segoe UI","Microsoft YaHei",sans-serif', "overlay-opacity": 0}},
  {selector: "node", style: {
    "label": "data(label)", "color": "#344e71", "font-size": 15, "font-weight": 600,
    "width": "data(size)", "height": "data(size)", "background-color": "data(color)",
    "border-width": 2, "border-color": "#fff", "text-margin-y": -5,
    "text-background-color": "#f9fbff", "text-background-opacity": .9, "text-background-padding": 2,
    "text-wrap": "wrap", "text-max-width": 126, "text-overflow-wrap": "anywhere",
    "underlay-opacity": .11, "underlay-color": "data(color)", "underlay-padding": 4, "underlay-shape": "ellipse",
  }},
  {selector: "node.far", style: {"opacity": .72}},
  {selector: "node.main", style: {
    "text-valign": "center", "text-margin-y": 0, "text-background-opacity": 0,
    "font-size": 16, "font-weight": 700, "text-max-width": 84, "line-height": 1.17,
    "background-color": "data(tint)", "color": "data(ink)", "border-color": "data(color)",
    "border-width": 2.2, "underlay-padding": 5,
  }},
  {selector: "node.center", style: {
    "background-color": "data(color)", "color": "#fff", "border-color": "#fff",
    "border-width": 3, "underlay-padding": 12, "underlay-opacity": .18, "font-size": 20, "text-max-width": 94,
  }},
  {selector: "node.overview", style: {"font-size": 23, "text-max-width": 214}},
  {selector: "node.long", style: {"font-size": 13, "text-max-width": 80}},
  {selector: "node.selected", style: {
    "underlay-padding": 9, "underlay-opacity": .28, "font-weight": 700, "color": "data(ink)",
  }},
  {selector: "edge", style: {
    "curve-style": "bezier", "width": 1.65, "line-color": "#b5c6de", "target-arrow-color": "#a5b8d4",
    "target-arrow-shape": "triangle", "arrow-scale": .94, "line-cap": "round",
    "text-background-color": "#fff", "text-background-opacity": .96, "text-background-padding": 3,
    "text-background-shape": "roundrectangle", "font-size": 14, "font-weight": 600,
    "color": "#415b81", "text-events": "yes", "text-wrap": "wrap", "text-max-width": 96,
  }},
  {selector: "edge.direct", style: {
    "width": 2.4, "line-color": "#7f9fd2", "target-arrow-color": "#6a8fc9", "label": "data(relation)",
  }},
  {selector: "edge.cites", style: {"line-style": "dashed"}},
  {selector: "edge.highlight,edge.hover", style: {
    "label": "data(relation)", "line-color": "#235bcc", "target-arrow-color": "#235bcc",
    "color": "#1449ae", "width": 3.3, "z-index": 9, "text-border-color": "#adcbff",
    "text-border-width": 1, "text-border-opacity": 1,
  }},
  {selector: "node.hover", style: {"underlay-opacity": .26, "opacity": 1}},
];

export function createView(container, palette, onNode, onEdge, onZoom) {
  const cy = window.cytoscape({container, style, layout: {name: "preset"},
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
    const positions = focused ? radialLayout(graph, id) : {};
    const degree = new Map(graph.nodes.map((n) => [n.id, 0]));
    const direct = new Set();
    const edges = graph.edges.map(({source, target, relation, id: key}) => {
      degree.set(source, degree.get(source) + 1);
      degree.set(target, degree.get(target) + 1);
      const near = source === id || target === id;
      if (near) direct.add(source === id ? target : source);
      return {data: {source, target, relation, id: key}, classes:
        (near && focused ? "direct " : "") + (source.startsWith("doc-") ? "cites" : "")};
    });
    const nodes = graph.nodes.map((n) => {
      const main = focused && (n.id === id || direct.has(n.id));
      const size = main ? (n.id === id ? 114 : 87) : 27 + Math.min(degree.get(n.id), 7) * 4;
      let classes = main ? (n.id === id ? "main center" : "main") : focused ? "" : "overview";
      let label = n.label;
      if (main && label.length > 8) {
        classes += " long";
        label = label.replace(" ", "\n").replace("AXI4-Stream", "AXI4-\nStream");
      } else if (main && /^[\u4e00-\u9fa5]{5,}$/.test(label)) {
        label = label.replace(/(吞吐量|帧间隔|信息位数|寄存器链|延时|公式|实验|路径|信号)$/, "\n$1");
      }
      return {data: {id: n.id, label, size, ...palette[n.type]}, classes, position: positions[n.id]};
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
    zoom(factor) {
      cy.zoom({level: cy.zoom() * factor, renderedPosition: {x: cy.width() / 2, y: cy.height() / 2}});
    },
    png: () => cy.png({output: "blob", full: true, maxWidth: 3200, maxHeight: 2600, bg: "#f9fbff"}),
  };
}
