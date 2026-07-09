/**
 * circuit.js
 * -----------------------------------------------------------------------
 * Turns a Boolean AST into a gate-level netlist, applies the selected
 * gate-set transform (Standard / NAND-only / NOR-only / XOR-allowed /
 * XNOR-allowed), lays the netlist out into columns, and renders it as an
 * interactive SVG circuit diagram.
 * ------------------------------------------------------------------- */

(function () {
'use strict';

let __nodeIdCounter = 0;
function nextId() { return 'n' + (__nodeIdCounter++); }

/* ------------------------- Step 1: Desugar the AST ------------------------- */

/**
 * Rewrites an AST so that it contains only VAR / CONST / NOT / binary AND /
 * binary OR nodes (n-ary AND/OR are folded into left-leaning binary
 * chains), expanding XOR/XNOR using their AND/OR/NOT identities unless
 * `keepXor` / `keepXnor` is set.
 */
function desugar(node, opts) {
  switch (node.type) {
    case 'VAR': case 'CONST':
      return node;
    case 'NOT':
      return { type: 'NOT', child: desugar(node.child, opts) };
    case 'AND': case 'OR': {
      const kids = node.operands.map(o => desugar(o, opts));
      return foldBinary(node.type, kids);
    }
    case 'XOR': {
      const l = desugar(node.left, opts);
      const r = desugar(node.right, opts);
      if (opts.keepXor) return { type: 'XOR', left: l, right: r };
      // A xor B = AB' + A'B
      return {
        type: 'OR',
        operands: [
          { type: 'AND', operands: [l, { type: 'NOT', child: r }] },
          { type: 'AND', operands: [{ type: 'NOT', child: l }, r] }
        ]
      };
    }
    case 'XNOR': {
      const l = desugar(node.left, opts);
      const r = desugar(node.right, opts);
      if (opts.keepXnor) return { type: 'XNOR', left: l, right: r };
      // A xnor B = AB + A'B'
      return {
        type: 'OR',
        operands: [
          { type: 'AND', operands: [l, r] },
          { type: 'AND', operands: [{ type: 'NOT', child: l }, { type: 'NOT', child: r }] }
        ]
      };
    }
  }
  return node;
}

function foldBinary(type, kids) {
  if (kids.length === 1) return kids[0];
  let acc = kids[0];
  for (let i = 1; i < kids.length; i++) {
    acc = { type, operands: [acc, kids[i]] };
  }
  return acc;
}

/* ---------------- Step 2: Gate-set transform (NAND-only / NOR-only) ---------------- */

function toNandOnly(node) {
  switch (node.type) {
    case 'VAR': case 'CONST': return node;
    case 'NOT': {
      const x = toNandOnly(node.child);
      return { type: 'NAND', operands: [x, x] };
    }
    case 'AND': {
      const [a, b] = node.operands.map(toNandOnly);
      const nand = { type: 'NAND', operands: [a, b] };
      return { type: 'NAND', operands: [nand, nand] };
    }
    case 'OR': {
      const [a, b] = node.operands.map(toNandOnly);
      const na = { type: 'NAND', operands: [a, a] };
      const nb = { type: 'NAND', operands: [b, b] };
      return { type: 'NAND', operands: [na, nb] };
    }
  }
  throw new Error('Unsupported node in NAND conversion: ' + node.type);
}

function toNorOnly(node) {
  switch (node.type) {
    case 'VAR': case 'CONST': return node;
    case 'NOT': {
      const x = toNorOnly(node.child);
      return { type: 'NOR', operands: [x, x] };
    }
    case 'OR': {
      const [a, b] = node.operands.map(toNorOnly);
      const nor = { type: 'NOR', operands: [a, b] };
      return { type: 'NOR', operands: [nor, nor] };
    }
    case 'AND': {
      const [a, b] = node.operands.map(toNorOnly);
      const na = { type: 'NOR', operands: [a, a] };
      const nb = { type: 'NOR', operands: [b, b] };
      return { type: 'NOR', operands: [na, nb] };
    }
  }
  throw new Error('Unsupported node in NOR conversion: ' + node.type);
}

/* ------------------------ Step 3: Build the gate netlist ------------------------ */

const GATE_LABELS = {
  AND: 'AND', OR: 'OR', NOT: 'NOT', NAND: 'NAND', NOR: 'NOR', XOR: 'XOR', XNOR: 'XNOR'
};

/**
 * Converts a (desugared / transformed) AST into a flat netlist of gate
 * nodes with shared input nodes (fan-out) for repeated variables.
 * Returns { nodes: Map(id -> nodeObj), rootId, inputIds: [id,...] }
 */
function buildNetlist(ast) {
  const nodes = new Map();
  const inputMap = new Map(); // variable name -> node id (single shared input per variable)
  const inputOrder = [];
  const refCache = new WeakMap(); // AST object identity -> netlist id (enables fan-out sharing)

  function build(node) {
    if (refCache.has(node)) return refCache.get(node);
    const id = buildFresh(node);
    refCache.set(node, id);
    return id;
  }

  function buildFresh(node) {
    if (node.type === 'VAR') {
      if (inputMap.has(node.name)) return inputMap.get(node.name);
      const id = nextId();
      nodes.set(id, { id, type: 'INPUT', label: node.name, inputs: [], expr: node.name });
      inputMap.set(node.name, id);
      inputOrder.push(id);
      return id;
    }
    if (node.type === 'CONST') {
      const id = nextId();
      nodes.set(id, { id, type: 'CONST', label: String(node.value), inputs: [], expr: String(node.value) });
      return id;
    }
    if (node.type === 'NOT') {
      const childId = build(node.child);
      const id = nextId();
      nodes.set(id, { id, type: 'NOT', label: 'NOT', inputs: [childId], expr: null });
      return id;
    }
    if (['AND', 'OR', 'NAND', 'NOR'].includes(node.type)) {
      const ids = node.operands.map(build);
      const id = nextId();
      nodes.set(id, { id, type: node.type, label: GATE_LABELS[node.type], inputs: ids, expr: null });
      return id;
    }
    if (node.type === 'XOR' || node.type === 'XNOR') {
      const l = build(node.left), r = build(node.right);
      const id = nextId();
      nodes.set(id, { id, type: node.type, label: GATE_LABELS[node.type], inputs: [l, r], expr: null });
      return id;
    }
    throw new Error('Unsupported netlist node: ' + node.type);
  }

  const rootId = build(ast);
  return { nodes, rootId, inputIds: inputOrder };
}

/** Fills in a readable Boolean sub-expression string for every gate (for the click/inspect panel). */
function labelExpressions(nodes, rootId) {
  const memo = new Map();
  function textOf(id) {
    if (memo.has(id)) return memo.get(id);
    const n = nodes.get(id);
    let s;
    if (n.type === 'INPUT') s = n.label;
    else if (n.type === 'CONST') s = n.label;
    else if (n.type === 'NOT') s = overline(textOf(n.inputs[0]));
    else if (n.type === 'AND') s = wrapAnd(n.inputs.map(textOf));
    else if (n.type === 'NAND') s = overline(wrapAnd(n.inputs.map(textOf)));
    else if (n.type === 'OR') s = n.inputs.map(textOf).join(' + ');
    else if (n.type === 'NOR') s = overline(n.inputs.map(textOf).join(' + '));
    else if (n.type === 'XOR') s = n.inputs.map(textOf).join(' \u2295 ');
    else if (n.type === 'XNOR') s = n.inputs.map(textOf).join(' \u2299 ');
    else s = '?';
    memo.set(id, s);
    n.expr = s;
    return s;
  }
  nodes.forEach((n, id) => textOf(id));
}
function wrapAnd(parts) { return parts.map(p => (p.includes('+') || p.includes('\u2295') || p.includes('\u2299')) ? `(${p})` : p).join(''); }
function overline(s) {
  const stripped = s.replace(/\u0305/g, '');
  const needsParen = /[+\u2295\u2299]| /.test(stripped);
  return needsParen ? `(${s})\u0305` : s.split('').map(c => c + '\u0305').join('');
}

/* --------------------------------- Layout --------------------------------- */

const GATE_W = 64, GATE_H = 44, ROW_GAP = 26, COL_GAP = 96, MARGIN = 50;

function layoutNetlist(nodes, rootId) {
  // Level = longest distance from an input.
  const level = new Map();
  function levelOf(id) {
    if (level.has(id)) return level.get(id);
    const n = nodes.get(id);
    if (n.type === 'INPUT' || n.type === 'CONST') { level.set(id, 0); return 0; }
    const l = 1 + Math.max(...n.inputs.map(levelOf));
    level.set(id, l);
    return l;
  }
  nodes.forEach((n, id) => levelOf(id));

  const maxLevel = Math.max(...[...level.values()]);
  const columns = [];
  for (let i = 0; i <= maxLevel; i++) columns.push([]);
  // Preserve a stable order: DFS from root gives a natural top-to-bottom read order.
  const visited = new Set();
  const order = [];
  (function dfs(id) {
    if (visited.has(id)) return;
    visited.add(id);
    const n = nodes.get(id);
    n.inputs.forEach(dfs);
    order.push(id);
  })(rootId);
  order.forEach(id => columns[level.get(id)].push(id));

  // Assign y within each column: leaves spread evenly; gates barycenter of inputs, then resolve overlaps.
  const pos = new Map();
  columns[0].forEach((id, idx) => pos.set(id, { x: MARGIN, y: MARGIN + idx * (GATE_H + ROW_GAP) }));

  for (let c = 1; c <= maxLevel; c++) {
    const colX = MARGIN + c * (GATE_W + COL_GAP);
    const items = columns[c].map(id => {
      const n = nodes.get(id);
      const ys = n.inputs.map(iid => pos.get(iid).y);
      const y = ys.reduce((a, b) => a + b, 0) / ys.length;
      return { id, y };
    });
    items.sort((a, b) => a.y - b.y);
    // Enforce minimum vertical spacing to avoid gate overlap.
    const minGap = GATE_H + ROW_GAP;
    for (let i = 1; i < items.length; i++) {
      if (items[i].y - items[i - 1].y < minGap) items[i].y = items[i - 1].y + minGap;
    }
    items.forEach(it => pos.set(it.id, { x: colX, y: it.y }));
  }

  // Normalize so the smallest y sits at MARGIN.
  let minY = Infinity;
  pos.forEach(p => { if (p.y < minY) minY = p.y; });
  const shift = MARGIN - minY;
  pos.forEach(p => { p.y += shift; });

  let maxY = 0, maxX = 0;
  pos.forEach(p => { maxY = Math.max(maxY, p.y); maxX = Math.max(maxX, p.x); });

  return { pos, width: maxX + GATE_W + MARGIN + 60, height: maxY + GATE_H + MARGIN };
}

/* --------------------------------- SVG rendering --------------------------------- */

function svgEl(tag, attrs) {
  let s = `<${tag}`;
  for (const k in attrs) s += ` ${k}="${attrs[k]}"`;
  return s + '/>';
}

function gateBodyPath(type, w, h) {
  const bodyW = w * 0.62;
  switch (type) {
    case 'AND': case 'NAND':
      return `M0,0 H${bodyW * 0.55} A${h / 2},${h / 2} 0 0 1 ${bodyW * 0.55},${h} H0 Z`;
    case 'OR': case 'NOR': case 'XOR': case 'XNOR':
      return `M0,0 Q${bodyW * 0.45},0 ${bodyW},${h / 2} Q${bodyW * 0.45},${h} 0,${h} Q${bodyW * 0.25},${h / 2} 0,0 Z`;
    case 'NOT':
      return `M0,0 L${bodyW * 0.85},${h / 2} L0,${h} Z`;
    default:
      return `M0,0 H${bodyW} V${h} H0 Z`;
  }
}

const GATE_HAS_BUBBLE = { NAND: true, NOR: true, NOT: true, XNOR: true };

function renderGate(node, x, y, w, h) {
  const id = node.id;
  const nIn = Math.max(node.inputs.length, 1);
  const bodyW = w * 0.62;
  const bubble = GATE_HAS_BUBBLE[node.type];
  const outX = bubble ? bodyW + 10 : bodyW;

  let extra = '';
  if (node.type === 'XOR' || node.type === 'XNOR') {
    extra = svgEl('path', { d: `M-7,0 Q${bodyW * 0.2},${h / 2} -7,${h}`, class: 'gate-extra-curve', fill: 'none' });
  }

  const bubbleMark = bubble ? svgEl('circle', { cx: bodyW + 5, cy: h / 2, r: 5, class: 'gate-bubble' }) : '';

  let inputStubs = '';
  const stubY = [];
  for (let i = 0; i < nIn; i++) {
    const yy = nIn === 1 ? h / 2 : (h / (nIn + 1)) * (i + 1);
    stubY.push(yy);
    inputStubs += svgEl('line', { x1: -14, y1: yy, x2: 0, y2: yy, class: 'wire-stub' });
  }

  const label = (node.type === 'INPUT' || node.type === 'CONST') ? '' :
    `<text x="${bodyW / 2 - 4}" y="${h / 2 + 4}" class="gate-label" text-anchor="middle">${escapeXml(node.label)}</text>`;

  const bodyClass = `gate-body gate-${node.type.toLowerCase()}`;

  const group =
    `<g class="gate" data-id="${id}" data-type="${node.type}" transform="translate(${x},${y})" tabindex="0" role="button" aria-label="${node.type} gate">` +
      extra +
      svgEl('path', { d: gateBodyPath(node.type, w, h), class: bodyClass }) +
      bubbleMark +
      inputStubs +
      svgEl('line', { x1: bodyW, y1: h / 2, x2: outX + 14, y2: h / 2, class: 'wire-stub' }) +
      label +
    `</g>`;

  return { svg: group, outPoint: { x: x + outX + 14, y: y + h / 2 }, inPoints: stubY.map(yy => ({ x: x - 14, y: y + yy })) };
}

function renderInput(node, x, y, w, h) {
  const id = node.id;
  const cy = y + h / 2;
  const group =
    `<g class="gate input-gate" data-id="${id}" data-type="INPUT" transform="translate(${x},0)" tabindex="0" role="button" aria-label="Input ${escapeXml(node.label)}">` +
    svgEl('rect', { x: 0, y: y + h * 0.15, width: w * 0.5, height: h * 0.7, rx: 8, class: 'input-box' }) +
    `<text x="${w * 0.25}" y="${cy + 5}" class="input-label" text-anchor="middle">${escapeXml(node.label)}</text>` +
    svgEl('line', { x1: w * 0.5, y1: cy, x2: w * 0.5 + 24, y2: cy, class: 'wire-stub' }) +
    `</g>`;
  return { svg: group, outPoint: { x: x + w * 0.5 + 24, y: cy } };
}

function escapeXml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/**
 * Builds the full interactive SVG string for a netlist, wiring gates
 * together with orthogonal (elbow) routed connections.
 */
function renderCircuitSvg(nodes, rootId, layout) {
  const { pos, width, height } = layout;
  let gatesSvg = '';
  let wiresSvg = '';
  const outPoints = new Map();
  const inPointsMap = new Map();

  nodes.forEach((n, id) => {
    const p = pos.get(id);
    if (n.type === 'INPUT') {
      const r = renderInput(n, p.x, p.y, GATE_W, GATE_H);
      gatesSvg += r.svg;
      outPoints.set(id, r.outPoint);
    } else if (n.type === 'CONST') {
      const cy = p.y + GATE_H / 2;
      gatesSvg += `<g class="gate const-gate" data-id="${id}" data-type="CONST" transform="translate(${p.x},0)">` +
        svgEl('rect', { x: 0, y: p.y + GATE_H * 0.15, width: GATE_W * 0.5, height: GATE_H * 0.7, rx: 8, class: 'const-box' }) +
        `<text x="${GATE_W * 0.25}" y="${cy + 5}" class="input-label" text-anchor="middle">${escapeXml(n.label)}</text>` +
        svgEl('line', { x1: GATE_W * 0.5, y1: cy, x2: GATE_W * 0.5 + 24, y2: cy, class: 'wire-stub' }) +
        `</g>`;
      outPoints.set(id, { x: p.x + GATE_W * 0.5 + 24, y: cy });
    } else {
      const r = renderGate(n, p.x, p.y, GATE_W, GATE_H);
      gatesSvg += r.svg;
      outPoints.set(id, r.outPoint);
      inPointsMap.set(id, r.inPoints);
    }
  });

  // Output stub past the root gate.
  const rootOut = outPoints.get(rootId);
  gatesSvg += svgEl('line', { x1: rootOut.x, y1: rootOut.y, x2: rootOut.x + 40, y2: rootOut.y, class: 'wire-stub output-stub' });
  gatesSvg += `<text x="${rootOut.x + 46}" y="${rootOut.y + 5}" class="output-label">Y</text>`;

  // Draw wires from each gate's inputs back to its source's output point.
  nodes.forEach((n, id) => {
    if (n.type === 'INPUT' || n.type === 'CONST') return;
    const inPts = inPointsMap.get(id);
    n.inputs.forEach((srcId, idx) => {
      const from = outPoints.get(srcId);
      const to = inPts[idx];
      const midX = from.x + (to.x - from.x) * (0.5 + (idx % 3) * 0.06);
      const path = `M${from.x},${from.y} H${midX} V${to.y} H${to.x}`;
      wiresSvg += `<path d="${path}" class="wire" data-target="${id}" data-source="${srcId}" fill="none"/>`;
    });
  });

  const finalWidth = Math.max(width, rootOut.x + 120);
  return {
    svg: `<svg viewBox="0 0 ${finalWidth} ${height}" xmlns="http://www.w3.org/2000/svg" class="circuit-svg">` +
         `<g class="wires-layer">${wiresSvg}</g>` +
         `<g class="gates-layer">${gatesSvg}</g>` +
         `</svg>`,
    width: finalWidth, height
  };
}

/* ------------------------------- Public entry point ------------------------------- */

/**
 * Builds a complete circuit render from a Boolean AST and a gate mode.
 * gateMode: 'standard' | 'nand' | 'nor' | 'xor' | 'xnor'
 */
function buildCircuit(ast, gateMode) {
  __nodeIdCounter = 0;
  const opts = { keepXor: gateMode === 'xor' || gateMode === 'xnor', keepXnor: gateMode === 'xnor' };
  let desugared = desugar(ast, opts);

  if (gateMode === 'nand' || gateMode === 'nor') {
    desugared = desugar(ast, { keepXor: false, keepXnor: false });
    desugared = gateMode === 'nand' ? toNandOnly(desugared) : toNorOnly(desugared);
  }

  const { nodes, rootId, inputIds } = buildNetlist(desugared);
  labelExpressions(nodes, rootId);
  const layout = layoutNetlist(nodes, rootId);
  const rendered = renderCircuitSvg(nodes, rootId, layout);

  return { nodes, rootId, inputIds, layout, ...rendered };
}

window.BoolCircuit = { buildCircuit, desugar, toNandOnly, toNorOnly, buildNetlist, layoutNetlist, renderCircuitSvg };

})();
