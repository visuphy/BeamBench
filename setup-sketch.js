/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { buildDiagram, captureDiagram, sketchSize, svgNode } from './sketch-diagram.js?v=1.1.0';
import { GAUSSIAN_EXTENT } from './beam-frame.js?v=1.1.0';
import { addHitArea, causticDirections, markFontSize, markGroup, markRotation, markScales, setMarkTransform } from './sketch-marks.js?v=1.1.0';
import { layoutLabels } from './sketch-label-layout.js?v=1.1.0';
import { icon } from './ui-icons.js?v=1.1.0';

const { width, height } = sketchSize;
const byId = id => document.getElementById(id);
const dialog = byId('setup-sketch');
const preview = byId('sketch-preview');
const colorInput = byId('sketch-color');
const customSwatch = colorInput.closest('.sketch-custom');
const swatches = [...dialog.querySelectorAll('.sketch-swatch')];
const subtitle = byId('sketch-subtitle');
const hint = byId('sketch-hint');
const copyButton = byId('sketch-copy');
const rebuildButton = byId('sketch-rebuild');
const arrowsOption = byId('sketch-show-arrows');
const causticsOption = byId('sketch-show-caustics');
const beamScaleControl = byId('sketch-beam-scale-control');
const beamScaleInput = byId('sketch-beam-scale');
const anglesOption = byId('sketch-show-angles');
const fontSmaller = byId('sketch-font-smaller');
const fontLarger = byId('sketch-font-larger');
const fontReset = byId('sketch-font-reset');
const textInput = byId('sketch-text');
const fontSizeInput = byId('sketch-font-size');
const fontSizeControl = byId('sketch-font-size-control');
const angleInput = byId('sketch-angle');
const angleControl = byId('sketch-angle-control');
const imageInput = byId('sketch-image-file');
const undoButton = byId('sketch-undo');
const redoButton = byId('sketch-redo');
const deleteButton = byId('sketch-delete');
const pngButton = byId('sketch-png');
const zoomButton = byId('sketch-zoom-reset');
const scaleOption = byId('sketch-show-scale');
const creditOption = byId('sketch-show-credit');
const boldButton = byId('sketch-bold');
const message = byId('sketch-message');
const toolButtons = [...dialog.querySelectorAll('[data-sketch-tool]')];

const paper = svgNode('rect', { fill: '#ffffff' });
const scene = svgNode('g');
// Mix the wavelength colors together before placing them on white paper.
// Keep a little contrast even where the full spectrum adds up to white.
const envelopes = svgNode('g', { id: 'beam-envelopes', style: 'isolation:isolate;filter:brightness(0.82)' });
const beams = svgNode('g', { id: 'optical-beams' });
const labelLeaders = svgNode('g', { id: 'label-leaders', fill: 'none', stroke: '#748398', 'stroke-width': 1.2,
  'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'pointer-events': 'none' });
const optics = svgNode('g', { id: 'optical-components' });
const scaleBars = svgNode('g', { id: 'scale-bars' });
const annotations = svgNode('g', { id: 'annotations' });
const footer = svgNode('g', { id: 'sketch-footer', 'pointer-events': 'none' });
const credit = svgNode('text', { 'text-anchor': 'end', 'font-size': 14, fill: '#52627a' }, 'BeamBench · VisuPhy');
// Text fields inside the dialog take keystrokes; tool shortcuts must not.
const isTextField = node => node instanceof Element && node.matches('textarea, input:not([type="checkbox"])');
const guides = svgNode('g', { 'data-sketch-guide': '' });
const draftLayer = svgNode('g', { 'data-sketch-guide': '', 'pointer-events': 'none' });
scene.append(envelopes, beams, labelLeaders, optics, scaleBars, annotations, draftLayer);
preview.append(svgNode('title', {}, 'BeamBench optical setup · top view'), paper, scene, footer, guides);
preview.setAttribute('font-family', 'Arial, Helvetica, sans-serif');
preview.setAttribute('tabindex', '0');

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const round = value => Math.round(value * 100) / 100;
const degrees = radians => radians * 180 / Math.PI;
function normalizeAngle(angle) {
  const wrapped = angle % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped <= -180 ? wrapped + 360 : wrapped;
}
const position = point => ({ x: round(point.x), y: round(point.y) });
const pointIn = (matrix, { x, y }) => new DOMPoint(x, y).matrixTransform(matrix);
const pageAngle = () => state.turns * 90;
const pageSize = (turns = state.turns) => turns % 2 ? { width: height, height: width } : { width, height };
function pageTransform(turns) {
  const page = pageSize(turns);
  return new DOMMatrix().translate(page.width / 2, page.height / 2).rotate(turns * 90).translate(-width / 2, -height / 2);
}

let signature;
let snapshot = null;
let state = {
  marks: [], turns: 0, showScale: true, showCredit: true, showArrows: true, showAngles: true,
  showCaustics: false, beamScale: 1, fontScale: 1
};
const hasCaustics = () => state.marks.some(mark => mark.caustics?.length);
let scaleTemplate = null;
// Rapid repeats of one action (nudges, text size steps) collapse into a single undo step.
let coalesce = { kind: '', time: 0 };
const FONT_SCALE = { min: 0.5, max: 3, step: 1.1 };
const fontScale = () => state.fontScale ?? 1;
let messageTimer = 0;
const SHORTCUT_TOOLS = { v: 'select', p: 'pen', l: 'line', a: 'arrow', d: 'direction', b: 'box', t: 'text' };
const HINTS = {
  select: 'Click an item to select · Shift+click adds · Drag the background to pan · Scroll to zoom',
  selected: 'Drag to move · Handles resize and rotate · Arrow keys nudge (Shift ×10) · Del removes',
  pen: 'Drag to draw freehand',
  line: 'Drag to draw a line · Shift snaps to 15°',
  arrow: 'Drag to draw an arrow · Shift snaps to 15°',
  direction: 'Click to place a direction marker · Drag to aim it · Shift snaps to 15°',
  box: 'Drag to draw a box · Shift draws a square',
  text: 'Type the text above, then click the sketch where it goes'
};
// Annotations are the user's own marks; everything else is generated from the 3D scene.
const isAnnotation = mark => mark.id.startsWith('mark-');
let fittedScale = null;
const fittedLabels = new Map();
let sheet = { x: 0, y: 0, width, height };
let undo = [];
let redo = [];
let tool = 'select';
let nextMark = 1;
let gesture = null;
let camera = { x: width / 2, y: height / 2, zoom: 1, fit: true };
let sceneToPage = new DOMMatrix();
let pageToScene = new DOMMatrix();
let drawColor = colorInput.value;
let textToPlace = '';
let fontSizeToPlace = markFontSize();
let boldToPlace = false;
let imageRequest = 0;
const selected = new Set();
const nodes = new Map();
const beamAxes = new Map();

export function open(sources, elements, segments) {
  snapshot = captureDiagram(sources, elements, segments);
  const key = JSON.stringify(snapshot);
  let updated = false;
  if (signature !== key) {
    const marks = buildDiagram(snapshot);
    scaleTemplate = marks.find(mark => mark.kind === 'scale') ?? null;
    const annotations = state.marks.filter(isAnnotation);
    if (signature && annotations.length) {
      // The scene changed: redraw it but keep the user's annotations (Undo restores the previous sketch).
      undo.push(state);
      redo = [];
      state = { ...state, marks: [...marks, ...annotations] };
      updated = true;
    } else {
      state = { ...state, marks, turns: 0 };
      undo = [];
      redo = [];
      nextMark = 1;
    }
    signature = key;
    camera = { ...camera, zoom: 1, fit: true };
    imageRequest++;
  }
  const count = snapshot.items.length;
  subtitle.textContent = `Top view · ${count} component${count === 1 ? '' : 's'}`;
  selected.clear();
  gesture = null;
  hideMessage();
  if (!dialog.open) dialog.showModal();
  setTool('select');
  render();
  if (updated) notify('Updated from the scene. Your annotations were kept.', 'success');
}

function rebuild() {
  if (!snapshot) return;
  const marks = buildDiagram(snapshot);
  scaleTemplate = marks.find(mark => mark.kind === 'scale') ?? null;
  selected.clear();
  commit({ ...state, marks: [...marks, ...state.marks.filter(isAnnotation)] });
  notify('Sketch redrawn from the scene', 'success');
}

function hideMessage() {
  clearTimeout(messageTimer);
  message.hidden = true;
}

function notify(text, tone = 'info') {
  clearTimeout(messageTimer);
  message.dataset.tone = tone;
  message.innerHTML = tone === 'success' ? icon('check', { size: 15, strokeWidth: 2 }) : tone === 'error' ? icon('warn', { size: 15 }) : '';
  message.append(text);
  message.hidden = false;
  messageTimer = setTimeout(hideMessage, tone === 'error' ? 6000 : 2600);
}

function applyCamera() {
  const viewWidth = sheet.width / camera.zoom, viewHeight = sheet.height / camera.zoom;
  if (camera.fit) {
    camera.x = sheet.x + sheet.width / 2;
    camera.y = sheet.y + sheet.height / 2;
  } else {
    camera.x = clamp(camera.x, sheet.x, sheet.x + sheet.width);
    camera.y = clamp(camera.y, sheet.y, sheet.y + sheet.height);
  }
  preview.setAttribute('viewBox', `${camera.x - viewWidth / 2} ${camera.y - viewHeight / 2} ${viewWidth} ${viewHeight}`);
  zoomButton.textContent = `${Math.round(camera.zoom * 100)}%`;
  refreshSelection();
}

function fitView() {
  camera = { ...camera, zoom: 1, fit: true };
  applyCamera();
}

function zoomBy(factor, anchor = camera) {
  const zoom = clamp(camera.zoom * factor, 0.4, 8);
  const t = 1 - camera.zoom / zoom;
  camera = { x: camera.x + (anchor.x - camera.x) * t, y: camera.y + (anchor.y - camera.y) * t, zoom, fit: false };
  applyCamera();
}

function render() {
  sceneToPage = pageTransform(state.turns);
  pageToScene = sceneToPage.inverse();
  scene.setAttribute('transform', sceneToPage.toString());
  for (const layer of [envelopes, beams, optics, scaleBars, annotations, draftLayer]) layer.replaceChildren();
  nodes.clear();
  beamAxes.clear();
  const layers = { beam: beams, optic: optics, scale: scaleBars };
  const beamScale = state.showCaustics && hasCaustics() ? state.beamScale : 0;
  for (const mark of state.marks) {
    if (mark.kind === 'scale' && !state.showScale) continue;
    if (mark.angleLabel && state.showAngles === false) continue;
    const group = markGroup(mark, pageAngle(), fontScale(), beamScale, state.showArrows);
    if (mark.kind === 'optic' && state.showAngles === false) group.querySelectorAll('[data-angle-arc]').forEach(arc => arc.remove());
    if (beamScale && mark.caustics?.length) {
      envelopes.append(group);
      if (state.showArrows) {
        const axes = causticDirections(mark, pageAngle());
        beams.append(axes);
        beamAxes.set(mark.id, axes);
      }
    } else {
      (layers[mark.kind] ?? annotations).append(group);
    }
    nodes.set(mark.id, group);
    if (mark.kind === 'text' || mark.kind === 'optic') addHitArea(group);
  }
  for (const id of selected) {
    if (!nodes.has(id)) selected.delete(id);
  }
  fitLabels(beamScale);
  fitSheet();
  applyCamera();
  refreshControls();
}

function boundsFor(ids, strokePadding = 0, frame = null) {
  const screen = preview.getScreenCTM();
  if (!screen) return null;
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const id of ids) {
    const group = nodes.get(id);
    if (!group) continue;
    const box = boundsOf(group, strokePadding, frame);
    bounds.left = Math.min(bounds.left, box.left);
    bounds.right = Math.max(bounds.right, box.right);
    bounds.top = Math.min(bounds.top, box.top);
    bounds.bottom = Math.max(bounds.bottom, box.bottom);
  }
  if (!Number.isFinite(bounds.left)) return null;
  return { ...bounds, units: 1 / Math.hypot(screen.a, screen.b) };
}

function markMatrix(group) {
  const transforms = group.transform.baseVal;
  let matrix = sceneToPage;
  for (let i = 0; i < transforms.numberOfItems; i++) matrix = matrix.multiply(transforms.getItem(i).matrix);
  return matrix;
}

function boundsOf(group, padding, frame = null) {
  const { x, y, width, height } = group.getBBox();
  const mark = markMatrix(group);
  const matrix = frame ? frame.multiply(mark) : mark;
  const corners = [x - padding, x + width + padding].flatMap(px =>
    [y - padding, y + height + padding].map(py => pointIn(matrix, { x: px, y: py })));
  return { left: Math.min(...corners.map(p => p.x)), right: Math.max(...corners.map(p => p.x)),
    top: Math.min(...corners.map(p => p.y)), bottom: Math.max(...corners.map(p => p.y)) };
}

function fitLabels(beamScale) {
  fittedLabels.clear();
  labelLeaders.replaceChildren();
  labelLeaders.removeAttribute('visibility');
  if (!state.marks.some(mark => mark.owner)) return;

  const records = [], beamSegments = [];
  for (const mark of state.marks) {
    const group = nodes.get(mark.id);
    if (!group || (mark.kind === 'scale' && mark.pinned)) continue;
    if (mark.kind === 'beam') {
      const matrix = markMatrix(group);
      if (beamScale && mark.caustics.length) {
        for (const { line: [x, y, x2, y2], waist, z0, z1 } of mark.caustics) {
          const dx = x2 - x, dy = y2 - y;
          const across = Math.hypot(matrix.c * dx - matrix.a * dy, matrix.d * dx - matrix.b * dy) / Math.hypot(dx, dy);
          const radius = t => GAUSSIAN_EXTENT * beamScale * across * waist * Math.hypot(1, z0 + (z1 - z0) * t);
          const at = t => pointIn(matrix, { x: x + t * dx, y: y + t * dy });
          // Use local widths so a broad end doesn't push labels away from a narrow waist.
          const steps = Math.min(24, Math.max(1, Math.ceil(Math.max(radius(0), radius(1)) / 6)));
          for (let i = 0; i < steps; i++) {
            const a = i / steps, b = (i + 1) / steps;
            beamSegments.push([at(a), at(b), Math.max(radius(a), radius(b))]);
          }
        }
      } else {
        for (const [x1, y1, x2, y2] of mark.segments) {
          beamSegments.push([pointIn(matrix, { x: x1, y: y1 }), pointIn(matrix, { x: x2, y: y2 })]);
        }
      }
    } else {
      records.push({ mark, box: boundsOf(group, 2) });
    }
  }
  const { placements, leaders } = layoutLabels(records, beamSegments);
  for (const { mark } of records) {
    const offset = placements.get(mark.id);
    if (!offset) continue;
    const point = pointIn(sceneToPage, mark);
    const anchor = pointIn(pageToScene, { x: point.x + offset.x, y: point.y + offset.y });
    const fitted = { ...mark, ...position(anchor) };
    setMarkTransform(nodes.get(mark.id), fitted, pageAngle());
    fittedLabels.set(mark.id, fitted);
  }
  for (const { id, path } of leaders) {
    const points = path.map(point => pointIn(pageToScene, point));
    labelLeaders.append(svgNode('polyline', { 'data-label-leader': id,
      points: points.map(point => `${round(point.x)},${round(point.y)}`).join(' ') }));
  }
}

function fitSheet() {
  const pin = state.marks.find(mark => mark.kind === 'scale' && mark.pinned && nodes.has(mark.id));
  const scaleNode = pin && nodes.get(pin.id);
  const scaleBounds = scaleNode?.getBBox();
  footer.replaceChildren();
  let creditBounds;
  if (state.showCredit) {
    credit.setAttribute('x', 0);
    credit.setAttribute('y', 0);
    credit.setAttribute('font-size', round(14 * fontScale()));
    footer.append(credit);
    creditBounds = credit.getBBox();
  }

  const ids = [...nodes.keys()].filter(id => id !== pin?.id);
  const page = pageSize();
  const art = boundsFor(ids, 2) ?? { left: 0, top: 0, right: page.width, bottom: page.height };
  if (labelLeaders.childElementCount) {
    const lines = boundsOf(labelLeaders, 1);
    art.left = Math.min(art.left, lines.left);
    art.right = Math.max(art.right, lines.right);
    art.top = Math.min(art.top, lines.top);
    art.bottom = Math.max(art.bottom, lines.bottom);
  }
  const margin = 14;
  const footerGap = 24;
  const legendWidth = (scaleBounds?.width ?? 0) + (creditBounds?.width ?? 0) + (scaleBounds && creditBounds ? 22 : 0);
  const legendHeight = Math.max(scaleBounds?.height ?? 0, creditBounds?.height ?? 0);
  const contentWidth = Math.max(art.right - art.left, legendWidth);
  const x = Math.round((art.left + art.right - contentWidth) / 2 - margin);
  const y = Math.round(art.top - margin);
  const right = Math.round((art.left + art.right + contentWidth) / 2 + margin);
  const legendTop = art.bottom + footerGap;
  const bottom = Math.round((legendHeight ? legendTop + legendHeight : art.bottom) + margin);
  sheet = { x, y, width: right - x, height: bottom - y };
  for (const [key, value] of Object.entries(sheet)) paper.setAttribute(key, value);

  fittedScale = null;
  if (pin) {
    const anchor = pointIn(pageToScene, { x: x + margin - scaleBounds.x,
      y: legendTop + (legendHeight - scaleBounds.height) / 2 - scaleBounds.y });
    fittedScale = { ...pin, ...position(anchor) };
    setMarkTransform(scaleNode, fittedScale, pageAngle());
  }
  if (creditBounds) {
    credit.setAttribute('x', right - margin - creditBounds.x - creditBounds.width);
    credit.setAttribute('y', legendTop + (legendHeight - creditBounds.height) / 2 - creditBounds.y);
  }
}

function selectionFrame() {
  if (!selected.size) return null;
  const mark = oneSelected();
  const visible = mark && (gesture?.updates?.get(mark.id) ?? mark);
  const angle = visible ? displayedAngle(visible) : 0;
  const matrix = new DOMMatrix().rotate(angle);
  const box = boundsFor(selected, 0, matrix.inverse());
  if (!box) return null;
  const minimum = 16 * box.units;
  const x = Math.max(0, minimum - (box.right - box.left)) / 2;
  const y = Math.max(0, minimum - (box.bottom - box.top)) / 2;
  return { ...box, left: box.left - x, right: box.right + x, top: box.top - y, bottom: box.bottom + y, angle, matrix };
}

function refreshSelection() {
  guides.replaceChildren();
  if (tool !== 'select') return;
  const box = selectionFrame();
  if (!box) return;
  const pad = box.units * 6;
  const x = box.left - pad, y = box.top - pad;
  const w = box.right - box.left + 2 * pad, h = box.bottom - box.top + 2 * pad;
  const stem = 19 * box.units;
  const middle = x + w / 2;
  const outline = { fill: 'none', stroke: '#1976cc', 'stroke-width': 1.4, 'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none' };
  const frame = svgNode('g', { transform: box.matrix.toString() });
  frame.append(svgNode('rect', { ...outline, x, y, width: w, height: h, 'stroke-dasharray': '5 4' }),
    svgNode('path', { ...outline, d: `M ${middle} ${y} v ${-stem}` }));
  const size = 6 * box.units;
  const rotate = svgNode('circle', { cx: middle, cy: y - stem, r: size + box.units,
    fill: gesture?.snappedAngle == null ? '#e1f0ff' : '#79b8ff', stroke: '#1976cc',
    'vector-effect': 'non-scaling-stroke', 'data-sketch-handle': 'rotate' });
  rotate.append(svgNode('title', {}, 'Drag to rotate. Hold Alt to bypass snapping.'));
  frame.append(rotate);
  const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
  for (const [signX, signY] of [[1, 1], [-1, 1], [-1, -1], [1, -1], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const corner = signX && signY;
    const radius = corner ? size : size * 0.85;
    const resize = svgNode('rect', { x: middle + signX * w / 2 - radius, y: y + (1 + signY) * h / 2 - radius,
      width: 2 * radius, height: 2 * radius, rx: 2 * box.units, fill: '#e1f0ff', stroke: '#1976cc',
      'vector-effect': 'non-scaling-stroke', 'data-sketch-handle': 'resize', 'data-resize-x': signX, 'data-resize-y': signY });
    const cursorIndex = Math.round((degrees(Math.atan2(signY, signX)) + box.angle) / 45);
    resize.style.cursor = cursors[((cursorIndex % 4) + 4) % 4];
    resize.append(svgNode('title', {}, corner ? 'Resize proportionally' : signX ? 'Adjust width' : 'Adjust height'));
    frame.append(resize);
  }
  guides.append(frame);
}

function oneSelected() {
  return selected.size === 1 ? state.marks.find(mark => selected.has(mark.id)) : null;
}

function selectedText() {
  return state.marks.filter(mark => mark.kind === 'text' && selected.has(mark.id));
}

function displayedAngle(mark) {
  return markRotation(mark, pageAngle()) + pageAngle();
}

function refreshAngleControl(mark) {
  const visible = mark && (gesture?.updates?.get(mark.id) ?? mark);
  angleControl.hidden = !visible;
  angleInput.value = visible ? Number(normalizeAngle(displayedAngle(visible)).toPrecision(14)) : '';
  angleInput.toggleAttribute('data-snapped', gesture?.snappedAngle != null);
}

function selectedColored() {
  return state.marks.filter(mark => selected.has(mark.id) && mark.color);
}

function syncSwatches(color) {
  const value = color?.toLowerCase() ?? null;
  let preset = false;
  for (const swatch of swatches) {
    const on = swatch.dataset.color === value;
    preset ||= on;
    swatch.setAttribute('aria-checked', String(on));
  }
  const custom = value !== null && !preset;
  customSwatch.toggleAttribute('data-active', custom);
  customSwatch.style.setProperty('--swatch', custom ? value : 'transparent');
  if (value) colorInput.value = value;
}

function applyColor(color) {
  const colored = new Set(selectedColored().map(mark => mark.id));
  if (colored.size) updateMarks(state.marks.map(mark => colored.has(mark.id) ? { ...mark, color } : mark));
  else {
    drawColor = color;
    refreshControls();
  }
}

function refreshControls() {
  const mark = oneSelected();
  undoButton.disabled = undo.length === 0;
  redoButton.disabled = redo.length === 0;
  deleteButton.disabled = selected.size === 0;
  scaleOption.disabled = !scaleTemplate;
  scaleOption.checked = state.showScale && state.marks.some(mark => mark.kind === 'scale');
  creditOption.checked = state.showCredit;
  arrowsOption.checked = state.showArrows;
  fontReset.textContent = `${Math.round(fontScale() * 100)}%`;
  fontSmaller.disabled = fontScale() <= FONT_SCALE.min + 1e-9;
  fontLarger.disabled = fontScale() >= FONT_SCALE.max - 1e-9;
  causticsOption.disabled = !hasCaustics();
  causticsOption.checked = state.showCaustics && !causticsOption.disabled;
  arrowsOption.disabled = !causticsOption.checked && !state.marks.some(mark => mark.arrows);
  beamScaleControl.hidden = !causticsOption.checked;
  if (beamScaleInput.valueAsNumber !== state.beamScale) beamScaleInput.value = state.beamScale;
  anglesOption.checked = state.showAngles !== false;
  anglesOption.closest('label').hidden = !state.marks.some(mark => mark.angleLabel);
  rebuildButton.disabled = !snapshot;
  const colored = selectedColored();
  syncSwatches(colored.length ? colored[0].color : drawColor);
  hint.textContent = HINTS[tool === 'select' && selected.size ? 'selected' : tool] ?? '';
  textInput.hidden = tool !== 'text' && mark?.kind !== 'text';
  textInput.value = tool === 'text' ? textToPlace : mark?.text ?? '';
  const sizes = selectedText().map(mark => Number((markFontSize(mark) * markScales(mark)[1] * fontScale()).toPrecision(10)));
  const mixed = sizes.some(size => size !== sizes[0]);
  fontSizeControl.hidden = tool !== 'text' && sizes.length === 0;
  boldButton.hidden = fontSizeControl.hidden;
  boldButton.setAttribute('aria-pressed', String(tool === 'text' ? boldToPlace
    : selectedText().length > 0 && selectedText().every(mark => mark.bold)));
  fontSizeInput.value = tool === 'text' ? fontSizeToPlace : mixed ? '' : sizes[0] ?? '';
  fontSizeInput.placeholder = mixed ? 'Mixed' : '';
  refreshAngleControl(mark);
}

function setTool(next) {
  const interrupted = gesture !== null;
  gesture = null;
  delete preview.dataset.panning;
  tool = next;
  preview.dataset.tool = next;
  if (next !== 'select') selected.clear();
  for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.sketchTool === next));
  if (interrupted) render();
  else {
    refreshSelection();
    refreshControls();
  }
}

function commit(next) {
  gesture = null;
  coalesce = { kind: '', time: 0 };
  delete preview.dataset.panning;
  undo.push(state);
  redo = [];
  const turned = state.turns !== next.turns;
  state = next;
  if (turned) fitView();
  render();
}

function updateMarks(marks) {
  commit({ ...state, marks });
}

function turnSketch(step) {
  const turns = (state.turns + step + 4) % 4;
  commit({ ...state, turns });
}

function moveInHistory(from, to) {
  if (!from.length) return;
  gesture = null;
  delete preview.dataset.panning;
  to.push(state);
  const next = from.pop();
  const turned = next.turns !== state.turns;
  state = next;
  if (turned) fitView();
  render();
}

function updateSelected(values) {
  updateMarks(state.marks.map(mark => selected.has(mark.id) ? { ...mark, ...values } : mark));
}

function commitCoalesced(next, kind) {
  const now = performance.now();
  if (coalesce.kind === kind && now - coalesce.time < 900) {
    state = next;
    render();
  } else {
    commit(next);
  }
  coalesce = { kind, time: now };
}

// Arrow keys move the selection.
function nudgeSelection(dx, dy) {
  if (!selected.size || gesture) return;
  const updates = transformMarks(affectedMarks(), new DOMMatrix().translate(dx, dy), 0);
  commitCoalesced({ ...state, marks: state.marks.map(mark => updates.get(mark.id) ?? mark) }, 'nudge');
}

// Sketch-wide text size: scales every label, annotation, the scale bar and the credit together.
function setFontScale(value) {
  const next = Math.round(clamp(value, FONT_SCALE.min, FONT_SCALE.max) * 100) / 100;
  if (gesture || next === fontScale()) return;
  commitCoalesced({ ...state, fontScale: next }, 'font');
}

function stepFontScale(direction) {
  setFontScale(direction > 0 ? fontScale() * FONT_SCALE.step : fontScale() / FONT_SCALE.step);
}

function updateBeamScale(event) {
  const value = beamScaleInput.valueAsNumber;
  const beamScale = clamp(value, Number(beamScaleInput.min), Number(beamScaleInput.max));
  // Allow incomplete decimals while typing. Apply the limits on commit.
  if (event.type === 'input' && value !== beamScale) return;
  if (Number.isFinite(beamScale) && beamScale !== state.beamScale) {
    commitCoalesced({ ...state, beamScale }, 'beam-scale');
  }
  if (event.type === 'change') beamScaleInput.value = state.beamScale;
}

function toggleBold() {
  if (tool === 'text') {
    boldToPlace = !boldToPlace;
    refreshControls();
    return;
  }
  const texts = selectedText();
  if (!texts.length) return;
  const bold = !texts.every(mark => mark.bold);
  const ids = new Set(texts.map(mark => mark.id));
  updateMarks(state.marks.map(mark => ids.has(mark.id) ? { ...mark, bold } : mark));
}

function deleteSelected() {
  if (!selected.size) return;
  const remaining = state.marks.filter(mark => !selected.has(mark.id) && !selected.has(mark.owner));
  selected.clear();
  updateMarks(remaining);
}

function pagePoint(event) {
  const matrix = preview.getScreenCTM();
  return matrix ? pointIn(matrix.inverse(), { x: event.clientX, y: event.clientY }) : null;
}

function drawingPoint(point) {
  return position(pointIn(pageToScene, point));
}

function affectedMarks() {
  return state.marks.filter(mark => selected.has(mark.id) || selected.has(mark.owner))
    .map(mark => mark.id === fittedScale?.id ? fittedScale : fittedLabels.get(mark.id) ?? mark);
}

function frameCenter(frame) {
  return { x: (frame.left + frame.right) / 2, y: (frame.top + frame.bottom) / 2 };
}

function startTransform(event, mode, handle = null) {
  const frame = selectionFrame();
  const start = pagePoint(event);
  if (!frame || !start) return;
  const center = frameCenter(frame);
  const [axisX, axisY] = mode === 'resize' ? [Number(handle.dataset.resizeX), Number(handle.dataset.resizeY)] : [0, 0];
  const pad = frame.units * 6;
  const anchor = { x: axisX > 0 ? frame.left - pad : axisX < 0 ? frame.right + pad : center.x,
    y: axisY > 0 ? frame.top - pad : axisY < 0 ? frame.bottom + pad : center.y };
  const pivot = pointIn(frame.matrix, anchor);
  gesture = { pointerId: event.pointerId, mode, start, pivot, affected: affectedMarks(), frame, axisX, axisY,
    clientX: event.clientX, clientY: event.clientY };
}

function startDrawing(event) {
  if (gesture || event.button > 2) return;
  const target = event.target.closest('[data-sketch-mark]')?.dataset.sketchMark;
  const handle = event.target.closest('[data-sketch-handle]');
  if (isTextField(document.activeElement)) document.activeElement.blur();
  const point = pagePoint(event);
  if (!point) return;
  preview.focus({ preventScroll: true });
  event.preventDefault();
  const background = tool === 'select' && !target && !handle;
  if (background || event.button !== 0) {
    const matrix = preview.getScreenCTM();
    gesture = { pointerId: event.pointerId, mode: 'pan', camera,
      clearOnClick: background && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey,
      clientX: event.clientX, clientY: event.clientY, units: 1 / Math.hypot(matrix.a, matrix.b) };
  } else if (handle) {
    startTransform(event, handle.dataset.sketchHandle, handle);
  } else {
    const hit = target && state.marks.find(mark => mark.id === target);
    const pick = hit && (hit.kind !== 'beam' || tool === 'select');
    if (tool === 'select' || pick) {
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      if (tool !== 'select') setTool('select');
      if (hit && additive && selected.has(hit.id)) selected.delete(hit.id);
      else if (hit) {
        if (!additive && !selected.has(hit.id)) selected.clear();
        selected.add(hit.id);
      }
      refreshSelection();
      refreshControls();
      if (hit && selected.has(hit.id)) {
        startTransform(event, 'move');
        if (gesture && !additive && selected.size > 1) gesture.singleOnClick = hit.id;
      }
    } else {
      const start = drawingPoint(point);
      const mark = { ...start, id: `mark-${nextMark++}`, kind: tool, color: drawColor, dx: 0, dy: 0, points: [] };
      if (tool === 'text') {
        const text = textToPlace.trim();
        if (text) updateMarks([...state.marks, { ...mark, text, fontSize: fontSizeToPlace / fontScale(), bold: boldToPlace }]);
        else textInput.focus();
        return;
      }
      if (tool === 'direction') mark.angle = -pageAngle();
      gesture = { pointerId: event.pointerId, mode: 'draw', start, mark };
      draftLayer.replaceChildren(markGroup(mark, pageAngle()));
    }
  }
  if (gesture) preview.setPointerCapture(event.pointerId);
}

function rotateDelta(delta, event) {
  const baseline = gesture.frame.angle;
  const angle = baseline + delta;
  if (event.altKey) {
    gesture.snappedAngle = null;
    return round(normalizeAngle(delta));
  }
  if (event.shiftKey) {
    gesture.snappedAngle = Math.round(angle / 15) * 15;
  } else if (gesture.snappedAngle == null || Math.abs(normalizeAngle(angle - gesture.snappedAngle)) > 6) {
    const thirties = Math.round(angle / 30) * 30;
    const diagonals = Math.round(angle / 45) * 45;
    const nearest = Math.abs(angle - thirties) <= Math.abs(angle - diagonals) ? thirties : diagonals;
    gesture.snappedAngle = Math.abs(angle - nearest) <= 3 ? nearest : null;
  }
  const exact = normalizeAngle((gesture.snappedAngle ?? angle) - baseline);
  return gesture.snappedAngle == null ? round(exact) : exact;
}

function resizeFactors(initial, current) {
  const { frame, axisX, axisY, affected } = gesture;
  const inverse = frame.matrix.inverse();
  const a = pointIn(inverse, initial), b = pointIn(inverse, current);
  const proportional = axisX && axisY;
  const value = proportional ? (a.x * b.x + a.y * b.y) / (a.x * a.x + a.y * a.y)
    : axisX ? b.x / a.x : b.y / a.y;
  const scales = affected.filter(mark => selected.has(mark.id)).flatMap(mark => {
    const [sx, sy] = markScales(mark);
    return proportional || selected.size > 1 ? [sx, sy] : [axisX ? sx : sy];
  });
  const factor = clamp(value, 0.08 / Math.min(...scales), 12 / Math.max(...scales));
  return [axisX ? factor : 1, axisY ? factor : 1];
}

function transformMarks(affected, matrix, angle, sx = 1, sy = 1, axes = 0) {
  const sketchTransform = pageToScene.multiply(matrix).multiply(sceneToPage);
  const stretch = sx === sy ? null : new DOMMatrix().rotate(axes).scale(sx, sy).rotate(-axes);
  const updates = new Map();
  for (const mark of affected) {
    const changes = position(pointIn(sketchTransform, mark));
    if (selected.has(mark.id)) {
      const [originalX, originalY] = markScales(mark);
      changes.scaleX = originalX * sx;
      changes.scaleY = originalY * sy;
      if (stretch) {
        // Keep a group stretch exact, including objects rotated relative to the selection axes.
        const visibleAngle = displayedAngle(mark);
        const linear = stretch.rotate(visibleAngle).scale(originalX, originalY).skewX(mark.skewX ?? 0);
        changes.scaleX = Math.hypot(linear.a, linear.b);
        changes.scaleY = (linear.a * linear.d - linear.b * linear.c) / changes.scaleX;
        changes.skewX = degrees(Math.atan((linear.a * linear.c + linear.b * linear.d) / changes.scaleX ** 2));
        changes.angle = normalizeAngle((mark.angle ?? 0) + degrees(Math.atan2(linear.b, linear.a)) - visibleAngle);
      } else {
        changes.angle = normalizeAngle((mark.angle ?? 0) + angle);
      }
      if (mark.kind === 'scale') changes.pinned = false;
      if (mark.owner) changes.automatic = false;
    }
    updates.set(mark.id, { ...mark, ...changes });
  }
  return updates;
}

function transformAt(point, event) {
  const { mode, start, pivot, affected, frame } = gesture;
  if (!gesture.changed && Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) < 2) return;
  const dx = mode === 'move' ? point.x - start.x : 0;
  const dy = mode === 'move' ? point.y - start.y : 0;
  const initial = { x: start.x - pivot.x, y: start.y - pivot.y };
  const current = { x: point.x - pivot.x, y: point.y - pivot.y };
  const angle = mode === 'rotate' ? rotateDelta(degrees(Math.atan2(current.y, current.x) - Math.atan2(initial.y, initial.x)), event) : 0;
  const [sx, sy] = mode === 'resize' ? resizeFactors(initial, current) : [1, 1];
  const matrix = new DOMMatrix().translate(pivot.x + dx, pivot.y + dy).rotate(angle)
    .rotate(frame.angle).scale(sx, sy).rotate(-frame.angle).translate(-pivot.x, -pivot.y);
  gesture.updates = transformMarks(affected, matrix, angle, sx, sy, frame.angle);
  gesture.changed = Math.hypot(dx, dy) >= 0.5 || Math.abs(angle) >= 0.25 || Math.abs(sx - 1) >= 0.005 || Math.abs(sy - 1) >= 0.005;
  if (gesture.changed) labelLeaders.setAttribute('visibility', 'hidden');
  for (const [id, mark] of gesture.updates) {
    setMarkTransform(nodes.get(id), mark, pageAngle());
    if (beamAxes.has(id)) setMarkTransform(beamAxes.get(id), mark, pageAngle());
  }
  refreshSelection();
  if (mode === 'rotate') refreshAngleControl(oneSelected());
}

function applyEditedAngle() {
  const mark = oneSelected();
  const value = angleInput.valueAsNumber;
  const frame = selectionFrame();
  if (!mark || !frame || !Number.isFinite(value)) {
    refreshAngleControl(mark);
    return;
  }
  const angle = normalizeAngle(normalizeAngle(value) - displayedAngle(mark));
  if (!angle) {
    refreshAngleControl(mark);
    return;
  }
  const pivot = pointIn(frame.matrix, frameCenter(frame));
  const matrix = new DOMMatrix().translate(pivot.x, pivot.y).rotate(angle).translate(-pivot.x, -pivot.y);
  const updates = transformMarks(affectedMarks(), matrix, angle);
  updateMarks(state.marks.map(item => updates.get(item.id) ?? item));
}

function continueDrawing(event) {
  if (gesture?.pointerId !== event.pointerId) return;
  if (gesture.mode === 'pan') {
    const dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY;
    if (!gesture.panned && Math.hypot(dx, dy) < 3) return;
    gesture.panned = true;
    preview.dataset.panning = '';
    camera = { ...gesture.camera, fit: false, x: gesture.camera.x - dx * gesture.units, y: gesture.camera.y - dy * gesture.units };
    applyCamera();
    return;
  }
  const point = pagePoint(event);
  if (!point) return;
  if (gesture.mode !== 'draw') {
    transformAt(point, event);
    return;
  }
  const { start, mark } = gesture;
  const where = drawingPoint(point);
  mark.dx = round(where.x - start.x);
  mark.dy = round(where.y - start.y);
  if (event.shiftKey && ['line', 'arrow', 'direction'].includes(mark.kind)) {
    // The page turns in 90° steps, so 15° steps in the drawing are 15° steps on the page too.
    const length = Math.hypot(mark.dx, mark.dy);
    const snapped = Math.round(Math.atan2(mark.dy, mark.dx) / (Math.PI / 12)) * (Math.PI / 12);
    mark.dx = round(length * Math.cos(snapped));
    mark.dy = round(length * Math.sin(snapped));
  } else if (event.shiftKey && mark.kind === 'box') {
    const side = Math.max(Math.abs(mark.dx), Math.abs(mark.dy));
    mark.dx = Math.sign(mark.dx || 1) * side;
    mark.dy = Math.sign(mark.dy || 1) * side;
  }
  if (mark.kind === 'pen') {
    const last = mark.points.at(-1);
    if (!last || Math.hypot(mark.dx - last.x, mark.dy - last.y) >= 1) mark.points.push({ x: mark.dx, y: mark.dy });
  } else if (mark.kind === 'direction' && Math.hypot(mark.dx, mark.dy) >= 2) {
    mark.angle = round(Math.atan2(mark.dy, mark.dx) * 180 / Math.PI);
  }
  draftLayer.replaceChildren(markGroup(mark, pageAngle()));
}

function finishDrawing(event) {
  if (gesture?.pointerId !== event.pointerId) return;
  if (event.type === 'pointerup') continueDrawing(event);
  const { mode, mark, changed, updates, singleOnClick, clearOnClick, panned } = gesture;
  gesture = null;
  if (mode === 'pan') {
    delete preview.dataset.panning;
    if (event.type === 'pointerup' && clearOnClick && !panned) {
      selected.clear();
      refreshSelection();
      refreshControls();
    }
    return;
  }
  if (event.type === 'pointerup') {
    if (mode === 'draw' && (['pen', 'direction'].includes(mark.kind) || Math.hypot(mark.dx, mark.dy) >= 2)) {
      updateMarks([...state.marks, mark]);
      return;
    }
    if (changed) {
      updateMarks(state.marks.map(mark => updates.get(mark.id) ?? mark));
      return;
    }
    if (singleOnClick) {
      selected.clear();
      selected.add(singleOnClick);
    }
    if (mode !== 'draw' && !updates) {
      refreshSelection();
      refreshControls();
      return;
    }
  }
  render();
}

async function insertImage(file) {
  const request = ++imageRequest;
  const url = URL.createObjectURL(file);
  hideMessage();
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (request !== imageRequest || !dialog.open) return;
    const { naturalWidth: w, naturalHeight: h } = image;
    if (!w || !h) throw new Error('Empty image');
    const rasterScale = Math.min(1, 2400 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * rasterScale));
    canvas.height = Math.max(1, Math.round(h * rasterScale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const displayScale = Math.min(300 / w, 210 / h);
    const center = position(pointIn(pageToScene, camera));
    const mark = { ...center, id: `mark-${nextMark++}`, kind: 'image', name: file.name,
      width: w * displayScale, height: h * displayScale, angle: -pageAngle(), src: canvas.toDataURL('image/png') };
    setTool('select');
    selected.clear();
    selected.add(mark.id);
    updateMarks([...state.marks, mark]);
    preview.focus({ preventScroll: true });
  } catch {
    if (request === imageRequest && dialog.open) notify('This image could not be opened.', 'error');
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sketchBlob(pixelWidth = sheet.width, pixelHeight = sheet.height) {
  const svg = preview.cloneNode(true);
  for (const attr of ['id', 'data-tool', 'data-panning', 'tabindex']) svg.removeAttribute(attr);
  svg.setAttribute('viewBox', `${sheet.x} ${sheet.y} ${sheet.width} ${sheet.height}`);
  svg.setAttribute('width', pixelWidth);
  svg.setAttribute('height', pixelHeight);
  svg.querySelectorAll('[data-sketch-guide]').forEach(node => node.remove());
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' });
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

async function renderPng() {
  const scale = Math.min(2, 4096 / Math.max(sheet.width, sheet.height));
  const pixelWidth = Math.max(1, Math.round(sheet.width * scale));
  const pixelHeight = Math.max(1, Math.round(sheet.height * scale));
  const url = URL.createObjectURL(sketchBlob(pixelWidth, pixelHeight));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('PNG encoding failed');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function savePng() {
  pngButton.disabled = true;
  hideMessage();
  try {
    download(await renderPng(), 'beam-bench-setup.png');
  } catch {
    notify('The PNG could not be created. SVG export is still available.', 'error');
  } finally {
    pngButton.disabled = false;
  }
}

async function copyImage() {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    notify('This browser cannot copy images. Use PNG export instead.', 'error');
    return;
  }
  copyButton.disabled = true;
  hideMessage();
  try {
    // Hand the clipboard a pending blob so the copy keeps the click's user activation.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderPng() })]);
    notify('Copied to the clipboard as an image', 'success');
  } catch {
    notify('The sketch could not be copied. Use PNG export instead.', 'error');
  } finally {
    copyButton.disabled = false;
  }
}

for (const button of toolButtons) {
  button.addEventListener('click', () => {
    setTool(button.dataset.sketchTool);
    if (tool === 'text') textInput.focus();
  });
}
for (const swatch of swatches) swatch.addEventListener('click', () => applyColor(swatch.dataset.color));
colorInput.addEventListener('change', () => applyColor(colorInput.value.toLowerCase()));
textInput.addEventListener('input', () => { if (tool === 'text') textToPlace = textInput.value; });
textInput.addEventListener('change', () => {
  const text = textInput.value.trim(), mark = oneSelected();
  if (tool === 'select' && text && mark?.kind === 'text' && mark.text !== text) updateSelected({ text });
});
fontSizeInput.addEventListener('change', () => {
  const size = fontSizeInput.valueAsNumber;
  if (!Number.isFinite(size) || size <= 0) {
    refreshControls();
  } else if (tool === 'text') {
    fontSizeToPlace = size;
  } else {
    const text = new Set(selectedText().map(mark => mark.id));
    if (text.size) updateMarks(state.marks.map(mark => text.has(mark.id)
      ? { ...mark, fontSize: size / (markScales(mark)[1] * fontScale()) } : mark));
  }
});
textInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return;
  event.preventDefault();
  preview.focus({ preventScroll: true });
});
fontSizeInput.addEventListener('keydown', event => { if (event.key === 'Enter') fontSizeInput.blur(); });
angleInput.addEventListener('change', applyEditedAngle);
angleInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') preview.focus({ preventScroll: true });
});
undoButton.addEventListener('click', () => moveInHistory(undo, redo));
redoButton.addEventListener('click', () => moveInHistory(redo, undo));
deleteButton.addEventListener('click', deleteSelected);
scaleOption.addEventListener('change', () => {
  const showScale = scaleOption.checked;
  const marks = showScale && scaleTemplate && !state.marks.some(mark => mark.kind === 'scale')
    ? [...state.marks, scaleTemplate] : state.marks;
  commit({ ...state, marks, showScale });
});
creditOption.addEventListener('change', () => commit({ ...state, showCredit: creditOption.checked }));
boldButton.addEventListener('click', toggleBold);
arrowsOption.addEventListener('change', () => commit({ ...state, showArrows: arrowsOption.checked }));
causticsOption.addEventListener('change', () => commit({ ...state, showCaustics: causticsOption.checked }));
beamScaleInput.addEventListener('input', updateBeamScale);
beamScaleInput.addEventListener('change', updateBeamScale);
beamScaleInput.addEventListener('keydown', event => { if (event.key === 'Enter') beamScaleInput.blur(); });
anglesOption.addEventListener('change', () => commit({ ...state, showAngles: anglesOption.checked }));
byId('sketch-svg').addEventListener('click', () => download(sketchBlob(), 'beam-bench-setup.svg'));
pngButton.addEventListener('click', savePng);
copyButton.addEventListener('click', copyImage);
fontSmaller.addEventListener('click', () => stepFontScale(-1));
fontLarger.addEventListener('click', () => stepFontScale(1));
fontReset.addEventListener('click', () => setFontScale(1));
rebuildButton.addEventListener('click', rebuild);
byId('sketch-zoom-in').addEventListener('click', () => zoomBy(1.25));
byId('sketch-zoom-out').addEventListener('click', () => zoomBy(0.8));
zoomButton.addEventListener('click', fitView);
byId('sketch-rotate-cw').addEventListener('click', () => turnSketch(1));
byId('sketch-rotate-ccw').addEventListener('click', () => turnSketch(-1));
byId('sketch-insert-image').addEventListener('click', () => imageInput.click());
imageInput.addEventListener('change', () => {
  if (imageInput.files[0]) void insertImage(imageInput.files[0]);
  imageInput.value = '';
});
preview.addEventListener('pointerdown', startDrawing);
preview.addEventListener('contextmenu', event => event.preventDefault());
preview.addEventListener('wheel', event => {
  event.preventDefault();
  if (!gesture) zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15, pagePoint(event) ?? camera);
}, { passive: false });
window.addEventListener('pointermove', continueDrawing, { capture: true });
window.addEventListener('pointerup', finishDrawing, { capture: true });
window.addEventListener('pointercancel', finishDrawing, { capture: true });
new ResizeObserver(() => { if (dialog.open) refreshSelection(); }).observe(preview);
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  gesture = null;
  delete preview.dataset.panning;
  imageRequest++;
});

dialog.addEventListener('keydown', event => {
  event.stopPropagation();
  if (isTextField(event.target)) return;
  const command = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  const plain = !command && !event.altKey;
  const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
  if (command && key === 'a') {
    event.preventDefault();
    setTool('select');
    for (const id of nodes.keys()) selected.add(id);
    refreshSelection();
    refreshControls();
  } else if (command && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) moveInHistory(redo, undo);
    else moveInHistory(undo, redo);
  } else if (command && key === 'b' && !boldButton.hidden) {
    event.preventDefault();
    toggleBold();
  } else if (command && key === 'y') {
    event.preventDefault();
    moveInHistory(redo, undo);
  } else if (command && key === 'c' && !window.getSelection()?.toString()) {
    event.preventDefault();
    void copyImage();
  } else if (nudge && plain && selected.size) {
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    nudgeSelection(nudge[0] * step, nudge[1] * step);
  } else if (plain && !event.shiftKey && SHORTCUT_TOOLS[key] && !event.repeat) {
    event.preventDefault();
    setTool(SHORTCUT_TOOLS[key]);
    if (tool === 'text') textInput.focus();
  } else if (plain && key === 'i' && !event.repeat) {
    event.preventDefault();
    imageInput.click();
  } else if (plain && (key === '+' || key === '=')) {
    event.preventDefault();
    zoomBy(1.25);
  } else if (plain && (key === '-' || key === '_')) {
    event.preventDefault();
    zoomBy(0.8);
  } else if (plain && (key === ']' || key === '[')) {
    event.preventDefault();
    stepFontScale(key === ']' ? 1 : -1);
  } else if (plain && key === '0') {
    event.preventDefault();
    fitView();
  } else if (key === 'delete' || key === 'backspace') {
    event.preventDefault();
    deleteSelected();
  } else if (key === 'escape' && (tool !== 'select' || selected.size)) {
    event.preventDefault();
    selected.clear();
    setTool('select');
  }
});
