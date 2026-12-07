/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// shape-editor.js — draw a top-view outline (in mm) for a custom element that is extruded into the scene.
// Coordinates: x runs along the beam (left → right, the element's +z), y across it (down = the element's +x).

import { cornerAngles, cornerArc, formatAngle, polygonArea } from './shape-geometry.js?v=1.1.0';

const SVG_NS = 'http://www.w3.org/2000/svg';
const byId = id => document.getElementById(id);
const dialog = byId('shape-editor');
const svg = byId('shape-canvas');
const titleEl = byId('shape-title');
const applyButton = byId('shape-apply');
const messageEl = byId('shape-message');
const hintEl = byId('shape-hint');
const coordsEl = byId('shape-coords');
const sizeEl = byId('shape-size');
const vertexBox = byId('shape-vertex');
const vertexX = byId('shape-vx');
const vertexY = byId('shape-vy');
const thicknessInput = byId('shape-thickness');
const nInput = byId('shape-n');
const rInput = byId('shape-r');
const nNote = byId('shape-n-note');
const ratioRows = byId('shape-ratio-rows');
const tNote = byId('shape-t');
const surfaceNote = byId('shape-surface-note');
const snapInput = byId('shape-snap');
const undoButton = byId('shape-undo');
const redoButton = byId('shape-redo');
const toolButtons = [...dialog.querySelectorAll('[data-shape-tool]')];
const surfaceInputs = [...dialog.querySelectorAll('input[name="shape-surface"]')];
const SURFACE_NOTES = {
  ratio: 'Each face reflects R and transmits the rest, whatever the angle or polarization. Total internal reflection still applies.',
  fresnel: 'Each face reflects and transmits by the Fresnel equations: R and T follow from n, the angle of incidence and the s/p polarization of the beam.',
};

const node = (tag, attrs = {}, text) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (text !== undefined) el.textContent = text;
  return el;
};
const gridLayer = node('g'), axisLayer = node('g'), bodyLayer = node('g'), angleLayer = node('g'), draftLayer = node('g'), handleLayer = node('g');
svg.append(gridLayer, axisLayer, bodyLayer, angleLayer, draftLayer, handleLayer);

const SNAP_MM = 0.5;
const round2 = v => Math.round(v * 100) / 100;
const clone = points => points.map(p => [...p]);
const HINTS = {
  polygon: 'Click to place corners · click the first corner (or press Enter) to close · Backspace removes the last corner',
  freehand: 'Drag to draw the outline in one stroke; it closes itself when you let go',
  edit: 'Drag a corner or the whole shape · double-click an edge to add a corner · Delete removes the selected corner · arrows nudge',
};

function circle(diameter, segments = 72) {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * 2 * Math.PI;
    return [diameter / 2 * Math.cos(a), diameter / 2 * Math.sin(a)].map(v => Math.round(v * 1e4) / 1e4);
  });
}
const PRESETS = {
  rect: () => [[-3, -5], [3, -5], [3, 5], [-3, 5]],
  prism: () => [[0, -5.77], [5, 2.89], [-5, 2.89]],                 // equilateral, 10 mm sides
  right: () => [[-5, -5], [5, -5], [-5, 5]],                         // 45° hypotenuse: turns the beam by total internal reflection
  wedge: () => [[-1.5, -6], [0.44, -6], [2.56, 6], [-1.5, 6]],       // 3 mm thick in the middle, 10° wedge
  circle: () => circle(10),
};

let state = { points: [], thickness: 5, n: 1.5, surface: 'ratio', reflectance: 0 };
let mode = 'create';
let onApply = null;
let tool = 'polygon';
let draft = null;
let selected = -1;
let hover = null;
let drag = null;
let view = { x: -15, y: -10, w: 30, h: 20 };
let history = [], future = [];
let frame = 0;

/* ---------------------------------------------------------------- geometry */

function segmentsCross([ax, ay], [bx, by], [cx, cy], [dx, dy]) {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function selfIntersects(points) {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbours share a corner
      if (segmentsCross(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) return true;
    }
  }
  return false;
}

function problem(points) {
  if (points.length < 3) return 'Draw at least three corners, or start from a preset.';
  if (Math.abs(polygonArea(points)) < 0.01) return 'The outline has no area.';
  if (selfIntersects(points)) return 'Edges cross each other. Move a corner so the outline doesn’t cross itself.';
  return '';
}

function bounds(points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function pointInPolygon([x, y], points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function closestOnSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ((dx * dx + dy * dy) || 1)));
  return [a[0] + t * dx, a[1] + t * dy];
}
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Ramer–Douglas–Peucker: keep the corners of a freehand stroke.
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const keep = points.map((_, i) => i === 0 || i === points.length - 1);
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = 0, index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distance(points[i], closestOnSegment(points[i], points[a], points[b]));
      if (d > max) { max = d; index = i; }
    }
    if (max > tolerance) { keep[index] = true; stack.push([a, index], [index, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

/* ---------------------------------------------------------------- view */
const mmPerPx = () => view.w / Math.max(1, svg.clientWidth);

function setView(cx, cy, w) {
  const aspect = Math.max(1, svg.clientHeight) / Math.max(1, svg.clientWidth);
  w = Math.max(2, Math.min(2000, w));
  view = { x: cx - w / 2, y: cy - (w * aspect) / 2, w, h: w * aspect };
  svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
}

function fitView() {
  const points = state.points.length ? state.points : [[-12, -8], [12, 8]];
  const b = bounds([...points, [0, 0]]);
  const aspect = Math.max(1, svg.clientHeight) / Math.max(1, svg.clientWidth);
  const w = Math.max(12, (b.right - b.left) * 1.6, ((b.bottom - b.top) * 1.6) / aspect);
  setView((b.left + b.right) / 2, (b.top + b.bottom) / 2, w);
}

function toMm(event) {
  const m = svg.getScreenCTM();
  if (!m) return null;
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(m.inverse());
  return [p.x, p.y];
}

const snapOn = event => snapInput.checked && !event?.altKey;
function snapPoint(p, event) {
  if (!snapOn(event)) return [round2(p[0]), round2(p[1])];
  return [Math.round(p[0] / SNAP_MM) * SNAP_MM, Math.round(p[1] / SNAP_MM) * SNAP_MM].map(round2);
}

/* ---------------------------------------------------------------- history */
function commit(points) {
  history.push(clone(state.points));
  if (history.length > 200) history.shift();
  future = [];
  state.points = points;
  if (selected >= points.length) selected = -1;
  render();
}

function stepHistory(from, to) {
  if (!from.length) return;
  to.push(clone(state.points));
  state.points = from.pop();
  selected = -1;
  draft = null;
  render();
}

/* ---------------------------------------------------------------- rendering */
const MATERIAL_STYLES = {
  glass: { fill: 'rgba(155, 216, 255, 0.22)', stroke: '#9bd8ff' },
  mirror: { fill: 'rgba(223, 231, 240, 0.28)', stroke: '#eef3f8' },
};

function gridStep() {
  const px = mmPerPx();
  return [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].find(step => step / px >= 9) ?? 100;
}

function drawGrid() {
  gridLayer.replaceChildren();
  const step = gridStep();
  const major = [0.1, 0.5, 1, 5, 10, 50, 100, 500].find(m => m >= step * 5 - 1e-9) ?? step * 5;
  let minor = '', majorPath = '';
  const x0 = Math.floor(view.x / step) * step, y0 = Math.floor(view.y / step) * step;
  for (let x = x0; x <= view.x + view.w; x += step) {
    const line = `M ${x} ${view.y} V ${view.y + view.h} `;
    if (Math.abs(x / major - Math.round(x / major)) < 1e-6) majorPath += line; else minor += line;
  }
  for (let y = y0; y <= view.y + view.h; y += step) {
    const line = `M ${view.x} ${y} H ${view.x + view.w} `;
    if (Math.abs(y / major - Math.round(y / major)) < 1e-6) majorPath += line; else minor += line;
  }
  const common = { fill: 'none', 'vector-effect': 'non-scaling-stroke' };
  gridLayer.append(node('path', { ...common, d: minor, stroke: 'rgba(255,255,255,0.05)', 'stroke-width': 1 }),
    node('path', { ...common, d: majorPath, stroke: 'rgba(255,255,255,0.11)', 'stroke-width': 1 }));
  return { step, major };
}

function drawAxis() {
  axisLayer.replaceChildren();
  const px = mmPerPx();
  const right = view.x + view.w;
  axisLayer.append(
    node('path', { d: `M ${view.x} 0 H ${right - 10 * px}`, stroke: 'rgba(61, 220, 151, 0.55)', 'stroke-width': 1.4,
      'stroke-dasharray': '6 5', fill: 'none', 'vector-effect': 'non-scaling-stroke' }),
    node('path', { d: `M ${right - 18 * px} ${-5 * px} L ${right - 6 * px} 0 L ${right - 18 * px} ${5 * px} Z`, fill: 'rgba(61, 220, 151, 0.8)' }),
    node('text', { x: right - 22 * px, y: -8 * px, 'text-anchor': 'end', 'font-size': 11 * px, fill: 'rgba(61, 220, 151, 0.85)' }, 'beam'),
    node('circle', { cx: 0, cy: 0, r: 4 * px, fill: 'none', stroke: '#e8ecf2', 'stroke-width': 1.2, 'vector-effect': 'non-scaling-stroke' }),
    node('path', { d: `M ${-8 * px} 0 H ${8 * px} M 0 ${-8 * px} V ${8 * px}`, stroke: '#e8ecf2', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }));
  axisLayer.lastChild.append(node('title', {}, 'Element origin: its position in the scene'));
}

function render() {
  cancelAnimationFrame(frame);
  frame = 0;
  const px = mmPerPx();
  const { step } = drawGrid();
  drawAxis();

  bodyLayer.replaceChildren();
  angleLayer.replaceChildren();
  handleLayer.replaceChildren();
  draftLayer.replaceChildren();
  const issue = state.points.length ? problem(state.points) : '';
  if (state.points.length) {
    const style = state.surface === 'ratio' && state.reflectance >= 0.5 ? MATERIAL_STYLES.mirror : MATERIAL_STYLES.glass;
    bodyLayer.append(node('polygon', {
      points: state.points.map(p => p.join(',')).join(' '), fill: style.fill,
      stroke: issue ? '#ff6b70' : style.stroke, 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke',
      'data-shape-body': ''
    }));
    if (!issue) drawAngles(px);
    const big = tool === 'edit';
    state.points.forEach((p, i) => handleLayer.append(node('circle', {
      cx: p[0], cy: p[1], r: (big ? 5 : 2.6) * px, 'data-vertex': i,
      fill: i === selected ? '#3ddc97' : big ? '#141821' : style.stroke,
      stroke: i === selected ? '#ffffff' : style.stroke, 'stroke-width': 1.4, 'vector-effect': 'non-scaling-stroke'
    })));
  }

  if (draft?.length) {
    const points = tool === 'polygon' && hover ? [...draft, hover] : draft;
    draftLayer.append(node('polyline', { points: points.map(p => p.join(',')).join(' '), fill: 'none', stroke: '#3ddc97',
      'stroke-width': 1.6, 'stroke-dasharray': tool === 'polygon' ? '5 4' : 'none', 'vector-effect': 'non-scaling-stroke' }));
    if (tool === 'polygon') {
      const closable = draft.length >= 3 && hover && distance(hover, draft[0]) / px < 10;
      draft.forEach((p, i) => draftLayer.append(node('circle', { cx: p[0], cy: p[1], r: (i === 0 && closable ? 7 : 3.5) * px,
        fill: i === 0 && closable ? 'rgba(61,220,151,.35)' : '#3ddc97', stroke: '#ffffff', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' })));
    }
  }

  // Side panel and footer
  if (state.points.length) {
    const b = bounds(state.points);
    sizeEl.textContent = `${round2(b.right - b.left)} × ${round2(b.bottom - b.top)} mm · ${state.points.length} corners`;
  } else {
    sizeEl.textContent = 'No outline yet';
  }
  vertexBox.hidden = selected < 0;
  if (selected >= 0 && ![vertexX, vertexY].includes(document.activeElement)) {
    vertexX.value = state.points[selected][0];
    vertexY.value = state.points[selected][1];
  }
  for (const input of surfaceInputs) input.checked = input.value === state.surface;
  ratioRows.hidden = state.surface !== 'ratio';
  tNote.textContent = `Transmittance T = ${round2(100 - state.reflectance * 100)} %`;
  surfaceNote.textContent = SURFACE_NOTES[state.surface];
  undoButton.disabled = !history.length;
  redoButton.disabled = !future.length;
  for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.shapeTool === tool));
  dialog.dataset.tool = tool;
  hintEl.textContent = HINTS[tool];
  coordsEl.textContent = hover ? `x ${round2(hover[0])} · y ${round2(hover[1])} mm · grid ${step} mm` : `grid ${step} mm`;
  const blocking = problem(state.points);
  messageEl.hidden = !(state.points.length && issue);
  messageEl.textContent = issue;
  applyButton.disabled = !!blocking || !!draft?.length;
}

// Corner angles: a small arc inside each corner and its value just beyond the arc.
function drawAngles(px) {
  for (const corner of cornerAngles(state.points)) {
    const [vx, vy] = corner.point;
    const radius = Math.min(14 * px, corner.reach * 0.4);
    angleLayer.append(node('path', { d: cornerArc(corner, radius), fill: 'none', stroke: 'rgba(139, 238, 194, 0.75)',
      'stroke-width': 1.2, 'vector-effect': 'non-scaling-stroke' }));
    const text = formatAngle(corner.angle);
    const distance = radius + 12 * px;
    const tx = vx + corner.inward[0] * distance, ty = vy + corner.inward[1] * distance;
    const width = (text.length * 6.4 + 8) * px, height = 15 * px;
    angleLayer.append(
      node('rect', { x: tx - width / 2, y: ty - height / 2, width, height, rx: 4 * px, fill: 'rgba(11, 14, 19, 0.82)' }),
      node('text', { x: tx, y: ty + 4 * px, 'text-anchor': 'middle', 'font-size': 11 * px, fill: '#8beec2',
        'font-family': 'JetBrains Mono, ui-monospace, Consolas, monospace', 'data-corner-angle': corner.index }, text));
  }
}

function scheduleRender() {
  if (!frame) frame = requestAnimationFrame(render);
}

/* ---------------------------------------------------------------- tools */
function setTool(next) {
  tool = next;
  draft = null;
  drag = null;
  if (tool !== 'edit') selected = -1;
  render();
}

function closeDraft() {
  if (!draft || draft.length < 3) return;
  const points = draft;
  draft = null;
  commit(points);
  tool = 'edit';
  render();
}

function hitVertex(p) {
  const radius = 9 * mmPerPx();
  let best = -1, bestDistance = radius;
  state.points.forEach((v, i) => { const d = distance(v, p); if (d <= bestDistance) { best = i; bestDistance = d; } });
  return best;
}

function hitEdge(p) {
  const radius = 7 * mmPerPx();
  let best = null;
  state.points.forEach((a, i) => {
    const b = state.points[(i + 1) % state.points.length];
    const q = closestOnSegment(p, a, b);
    const d = distance(p, q);
    if (d <= radius && (!best || d < best.d)) best = { index: i, point: q, d };
  });
  return best;
}

function deleteSelected() {
  if (selected < 0 || state.points.length <= 3) return;
  const points = clone(state.points);
  points.splice(selected, 1);
  selected = -1;
  commit(points);
}

svg.addEventListener('pointerdown', event => {
  const p = toMm(event);
  if (!p) return;
  svg.setPointerCapture(event.pointerId);
  event.preventDefault();
  if (document.activeElement?.matches?.('input')) document.activeElement.blur();
  svg.focus({ preventScroll: true });
  const pan = () => { drag = { kind: 'pan', x: event.clientX, y: event.clientY, view: { ...view }, moved: false }; };
  if (event.button !== 0) { pan(); return; }

  if (tool === 'polygon') {
    const q = snapPoint(p, event);
    draft ??= [];
    if (draft.length >= 3 && distance(q, draft[0]) / mmPerPx() < 10) { closeDraft(); return; }
    if (draft.length && distance(q, draft.at(-1)) < 1e-9) return;
    draft.push(q);
    render();
  } else if (tool === 'freehand') {
    draft = [p];
    drag = { kind: 'freehand' };
  } else {
    const vertex = hitVertex(p);
    if (vertex >= 0) {
      selected = vertex;
      drag = { kind: 'vertex', start: clone(state.points), changed: false };
    } else if (state.points.length && pointInPolygon(p, state.points)) {
      drag = { kind: 'move', from: p, start: clone(state.points), changed: false };
    } else {
      selected = -1;
      pan();
    }
    render();
  }
});

svg.addEventListener('pointermove', event => {
  const p = toMm(event);
  if (!p) return;
  hover = tool === 'polygon' ? snapPoint(p, event) : p;
  if (drag?.kind === 'pan') {
    const px = drag.view.w / Math.max(1, svg.clientWidth);
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    drag.moved ||= Math.hypot(dx, dy) > 2;
    setView(drag.view.x + drag.view.w / 2 - dx * px, drag.view.y + drag.view.h / 2 - dy * px, drag.view.w);
  } else if (drag?.kind === 'vertex') {
    state.points[selected] = snapPoint(p, event);
    drag.changed = true;
  } else if (drag?.kind === 'move') {
    let dx = p[0] - drag.from[0], dy = p[1] - drag.from[1];
    if (snapOn(event)) { dx = Math.round(dx / SNAP_MM) * SNAP_MM; dy = Math.round(dy / SNAP_MM) * SNAP_MM; }
    state.points = drag.start.map(([x, y]) => [round2(x + dx), round2(y + dy)]);
    drag.changed = dx !== 0 || dy !== 0;
  } else if (drag?.kind === 'freehand') {
    if (distance(p, draft.at(-1)) / mmPerPx() >= 3) draft.push(p);
  }
  scheduleRender();
});

function endDrag() {
  if (!drag) return;
  const finished = drag;
  drag = null;
  if ((finished.kind === 'vertex' || finished.kind === 'move') && finished.changed) {
    const points = state.points;
    state.points = finished.start;
    commit(points);
  } else if (finished.kind === 'freehand') {
    const tolerance = 2 * mmPerPx();
    let points = simplify(draft ?? [], tolerance).map(([x, y]) => [round2(x), round2(y)]);
    if (points.length > 3 && distance(points[0], points.at(-1)) < 4 * tolerance) points = points.slice(0, -1);
    draft = null;
    if (points.length >= 3) { commit(points); tool = 'edit'; }
  }
  render();
}
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);
svg.addEventListener('pointerleave', () => { if (!drag) { hover = null; scheduleRender(); } });
svg.addEventListener('contextmenu', event => event.preventDefault());

svg.addEventListener('dblclick', event => {
  const p = toMm(event);
  if (!p) return;
  if (tool === 'polygon') { closeDraft(); return; }
  if (tool !== 'edit') return;
  const edge = hitEdge(p);
  if (!edge) return;
  const points = clone(state.points);
  points.splice(edge.index + 1, 0, snapPoint(edge.point, event));
  selected = edge.index + 1;
  commit(points);
});

svg.addEventListener('wheel', event => {
  event.preventDefault();
  const p = toMm(event);
  if (!p) return;
  const factor = event.deltaY < 0 ? 1 / 1.15 : 1.15;
  const w = Math.max(2, Math.min(2000, view.w * factor));
  const k = w / view.w;
  setView(p[0] + (view.x + view.w / 2 - p[0]) * k, p[1] + (view.y + view.h / 2 - p[1]) * k, w);
  render();
}, { passive: false });

new ResizeObserver(() => {
  if (!dialog.open) return;
  setView(view.x + view.w / 2, view.y + view.h / 2, view.w);
  render();
}).observe(svg);

/* ---------------------------------------------------------------- controls */
for (const button of toolButtons) button.addEventListener('click', () => setTool(button.dataset.shapeTool));
for (const button of dialog.querySelectorAll('[data-shape-preset]')) {
  button.addEventListener('click', () => {
    draft = null;
    commit(PRESETS[button.dataset.shapePreset]());
    tool = 'edit';
    fitView();
    render();
  });
}
undoButton.addEventListener('click', () => stepHistory(history, future));
redoButton.addEventListener('click', () => stepHistory(future, history));
byId('shape-center').addEventListener('click', () => {
  if (!state.points.length) return;
  const b = bounds(state.points);
  const cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
  commit(state.points.map(([x, y]) => [round2(x - cx), round2(y - cy)]));
});
byId('shape-fit').addEventListener('click', () => { fitView(); render(); });
byId('shape-clear').addEventListener('click', () => { selected = -1; commit([]); setTool('polygon'); });

function editVertex() {
  if (selected < 0) return;
  const x = vertexX.valueAsNumber, y = vertexY.valueAsNumber;
  if (!Number.isFinite(x) || !Number.isFinite(y)) { render(); return; }
  const points = clone(state.points);
  points[selected] = [round2(x), round2(y)];
  commit(points);
}
vertexX.addEventListener('change', editVertex);
vertexY.addEventListener('change', editVertex);
thicknessInput.addEventListener('change', () => {
  const t = thicknessInput.valueAsNumber;
  if (Number.isFinite(t) && t >= 0.1) state.thickness = t;
  thicknessInput.value = state.thickness;
});
nInput.addEventListener('change', () => {
  const n = nInput.valueAsNumber;
  if (Number.isFinite(n) && n >= 1) state.n = n;
  nInput.value = state.n;
});
for (const input of surfaceInputs) input.addEventListener('change', () => { if (input.checked) { state.surface = input.value; render(); } });
rInput.addEventListener('change', () => {
  const r = rInput.valueAsNumber;
  if (Number.isFinite(r)) state.reflectance = Math.min(100, Math.max(0, r)) / 100;
  rInput.value = round2(state.reflectance * 100);
  render();
});
snapInput.addEventListener('change', render);

applyButton.addEventListener('click', () => {
  if (problem(state.points) || draft?.length) return;
  let points = clone(state.points);
  if (mode === 'create') {
    // New elements are positioned by their centre.
    const b = bounds(points);
    const cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
    points = points.map(([x, y]) => [round2(x - cx), round2(y - cy)]);
  }
  const result = { points, thickness: state.thickness, n: state.n, surface: state.surface, reflectance: state.reflectance };
  const apply = onApply;
  onApply = null;
  dialog.close();
  apply?.(result);
});
byId('shape-cancel').addEventListener('click', () => dialog.close());

dialog.addEventListener('cancel', event => {
  // Esc first abandons an outline in progress, then closes.
  if (draft?.length) { event.preventDefault(); draft = null; render(); }
});
dialog.addEventListener('close', () => { onApply = null; drag = null; draft = null; });

dialog.addEventListener('keydown', event => {
  event.stopPropagation(); // keep scene shortcuts (Delete, W/E/R…) away from the editor
  if (event.target.matches('input:not([type="checkbox"]):not([type="radio"]), textarea')) {
    // Commit and hand the keyboard back to the canvas, so shortcuts keep working inside the dialog.
    if (event.key === 'Enter') { event.target.blur(); svg.focus({ preventScroll: true }); }
    return;
  }
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
  if (command && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) stepHistory(future, history); else stepHistory(history, future);
  } else if (command && key === 'y') {
    event.preventDefault();
    stepHistory(future, history);
  } else if (key === 'enter' && draft?.length) {
    event.preventDefault();
    closeDraft();
  } else if (key === 'backspace' || key === 'delete') {
    event.preventDefault();
    if (draft?.length) { draft.pop(); render(); } else deleteSelected();
  } else if (nudge && selected >= 0) {
    event.preventDefault();
    const step = (snapInput.checked ? SNAP_MM : 0.1) * (event.shiftKey ? 10 : 1);
    const points = clone(state.points);
    points[selected] = [round2(points[selected][0] + nudge[0] * step), round2(points[selected][1] + nudge[1] * step)];
    commit(points);
  } else if (!command && !event.altKey && { p: 'polygon', f: 'freehand', v: 'edit' }[key]) {
    event.preventDefault();
    setTool({ p: 'polygon', f: 'freehand', v: 'edit' }[key]);
  }
});

/**
 * Opens the editor. `shape` uses millimetres: { points: [[x, y], ...], thickness, n, surface, reflectance (0–1) }.
 * `apply(result)` receives the same structure when the user confirms.
 */
export function open(shape = {}, apply, { edit = false } = {}) {
  mode = edit ? 'edit' : 'create';
  onApply = apply;
  state = {
    points: clone(shape.points ?? []),
    thickness: Number(shape.thickness) > 0 ? Number(shape.thickness) : 5,
    n: Number(shape.n) >= 1 ? Number(shape.n) : 1.5,
    surface: shape.surface === 'fresnel' ? 'fresnel' : 'ratio',
    reflectance: Math.min(1, Math.max(0, Number(shape.reflectance) || 0)),
  };
  history = [];
  future = [];
  draft = null;
  drag = null;
  selected = -1;
  hover = null;
  tool = state.points.length ? 'edit' : 'polygon';
  titleEl.textContent = edit ? 'Edit shape' : 'Draw a shape';
  applyButton.textContent = edit ? 'Apply' : 'Add to scene';
  thicknessInput.value = state.thickness;
  nInput.value = state.n;
  rInput.value = round2(state.reflectance * 100);
  // A dispersive shape takes its index from the Inspector's Dispersion section, not from this field.
  nInput.disabled = !!shape.indexNote;
  nNote.hidden = !shape.indexNote;
  nNote.textContent = shape.indexNote ?? '';
  if (!dialog.open) dialog.showModal();
  requestAnimationFrame(() => { fitView(); render(); });
  fitView();
  render();
}
