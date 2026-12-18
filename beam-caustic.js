/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { setupCausticWindow } from './caustic-window.js?v=1.1.0';
import { markerBadges, panView, plotSamples, selectedRange, zoomView } from './caustic-plot.js?v=1.1.0';
import { icon } from './ui-icons.js?v=1.1.0';

const panel = document.getElementById('beam-caustic');
const title = document.getElementById('caustic-title');
const exportButton = document.getElementById('caustic-export');
const empty = document.getElementById('caustic-empty');
const content = document.getElementById('caustic-content');
const pathControl = document.getElementById('caustic-path-control');
const pathSelect = document.getElementById('caustic-path');
const viewControl = document.getElementById('caustic-view-control');
const viewSelect = document.getElementById('caustic-view');
const note = document.getElementById('caustic-note');
const fullPath = document.getElementById('caustic-full');
const primary = document.getElementById('caustic-primary');
const sagittal = document.getElementById('caustic-sagittal');
const AXIS_NAMES = { T: 'Tangential', S: 'Sagittal', H: 'Horizontal', V: 'Vertical' };
const chart = document.getElementById('caustic-chart');
const ctx = chart.getContext('2d');
const readout = document.getElementById('caustic-readout');
const results = document.getElementById('caustic-results');
const axisHeading = document.getElementById('caustic-hit-axis');
const hitRows = document.getElementById('caustic-hit-rows');

const typeNames = {
  lens: 'Thin Lens', thickLens: 'Thick Lens', mirror: 'Mirror', polarizer: 'Polarizer',
  waveplate: 'Waveplate', faraday: 'Faraday Rotator', beamSplitter: 'Beam Splitter',
  beamBlock: 'Beam Block', iris: 'Iris', grating: 'Grating', multimeter: 'Detector', customShape: 'Glass'
};
const blue = '#79c0ff';
const orange = '#ffa657';
const envelopeNote = '1/e² half-width in parallel planes perpendicular to the incoming beam. Use the magnifier beside a face to zoom.';
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3, useGrouping: false });
const format = value => value !== 0 && (Math.abs(value) < 0.001 || Math.abs(value) >= 1e6)
  ? value.toExponential(3) : decimal.format(value);

let source = null;
let traces = [];
let trace = null;
let hits = [];
let split = false;
let visible = [];
let hover = null;
let axes = null;
let envelope = false;
let zoom = null;
let drag = null;
let selected = -1;
let preview = -1;
let markers = [];
let badges = [];
let peakRadius = 0;

function elementName(hit){
  return String(hit.label ?? '').trim() || typeNames[hit.type] || hit.type;
}

function hitName(hit){
  return hit.surface ? `${elementName(hit)} (${hit.surface})` : elementName(hit);
}

function radiusText(sample){
  const tangential = tickLabel(sample.tangentialUm, axes.yStep / 100);
  return split ? `${tangential} / ${tickLabel(sample.sagittalUm, axes.yStep / 100)}` : tangential;
}

export function getSource(){
  return panel.hidden ? null : source;
}

export function close(){
  if (!panel.hidden) causticWindow.close();
}

export function open(selectedSource){
  if (source !== selectedSource) {
    resetChart();
    content.hidden = true;
    empty.hidden = true;
    exportButton.disabled = true;
  }
  source = selectedSource;
  updateTitle();
  causticWindow.show();
}

function updateTitle(){
  const label = source.props.label?.trim();
  const text = label ? `Beam Caustic · ${label}` : 'Beam Caustic';
  if (title.textContent === text) return;
  title.textContent = text;
  title.title = text;
  if (title.ownerDocument !== document) title.ownerDocument.title = text;
}

export function update(paths){
  updateTitle();
  const pathKey = path => JSON.stringify([path.launch, path.wavelengthNm, path.route]);
  const activeKey = trace && pathKey(trace);
  const center = source.props.wavelength_nm;
  const lastDistance = path => path.samples.at(-1).distanceMm;
  traces = paths.sort((a, b) => (a.launch === 'Backward') - (b.launch === 'Backward')
    || Math.abs(a.wavelengthNm - center) - Math.abs(b.wavelengthNm - center)
    || lastDistance(b) - lastDistance(a));
  const choice = activeKey ? traces.findIndex(path => pathKey(path) === activeKey) : 0;
  pathSelect.replaceChildren(...traces.map((path, i) => {
    const name = [path.launch, ...path.route, `${format(path.wavelengthNm)} nm`].join(' · ');
    const option = new Option(name, String(i));
    option.title = name;
    return option;
  }));
  pathSelect.value = String(Math.max(0, choice));
  showPath(choice >= 0 ? zoom : null, choice >= 0);
}

function showPath(previousZoom = null, keepSelection = false){
  const raw = traces[Number(pathSelect.value)];
  viewControl.hidden = !raw?.envelope;
  const wasEnvelope = envelope;
  envelope = !!raw?.envelope && viewSelect.value === 'envelope';
  trace = envelope ? { ...raw, ...raw.envelope } : raw;
  empty.hidden = Boolean(trace);
  content.hidden = !trace;
  exportButton.disabled = !trace;
  pathControl.hidden = traces.length < 2;
  if (!trace) {
    zoom = drag = axes = hover = null;
    selected = preview = -1;
    hits = [];
    return;
  }

  const previous = keepSelection && hits[selected]?.hit;
  split = trace.samples.some(sample => sample.split);
  hits = trace.samples.filter(sample => sample.event === 'Incident' || sample.event === 'Face centre');
  if (!previous || !hits[selected] || hitName(previous) !== hitName(hits[selected].hit)) selected = -1;
  peakRadius = trace.samples.reduce((max, s) => Math.max(max, s.tangentialUm, s.sagittalUm), 0);
  const [first, second] = trace.axes ?? ['T', 'S'];
  primary.textContent = split ? AXIS_NAMES[first] : '1/e² radius';
  sagittal.textContent = AXIS_NAMES[second];
  sagittal.hidden = !split;
  const quantity = envelope ? 'Half-width' : 'Radius';
  chart.setAttribute('aria-label', `${quantity} versus distance along the traced path`);
  renderHits();
  const keep = wasEnvelope === envelope && previousZoom?.face == null && previousZoom?.end <= trace.samples.at(-1).distanceMm;
  setZoom(keep ? previousZoom : null);
}

function renderHits(){
  results.hidden = hits.length === 0;
  const showAxes = hits.some(sample => sample.hit.waists?.length === 2);
  axisHeading.hidden = !showAxes;
  hitRows.replaceChildren();
  for (const [i, sample] of hits.entries()) {
    const row = hitRows.insertRow();
    const doc = panel.ownerDocument;
    const name = doc.createElement('div');
    name.className = 'caustic-hit-name';
    const id = doc.createElement('button');
    id.type = 'button';
    id.className = 'caustic-id';
    id.textContent = String(i + 1);
    id.title = `Highlight #${i + 1} · ${hitName(sample.hit)} on the plot`;
    id.setAttribute('aria-label', id.title);
    id.setAttribute('aria-pressed', String(i === selected));
    if (i === selected) row.setAttribute('aria-current', 'true');
    name.append(id, hitName(sample.hit));
    row.insertCell().append(name);
    row.addEventListener('click', () => selectHit(i, true));
    row.addEventListener('pointerenter', () => previewHit(i));
    row.addEventListener('pointerleave', () => previewHit(-1));
    if (sample.startMm != null) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'caustic-face';
      button.innerHTML = icon('search', { size: 15, strokeWidth: 2 });
      button.title = `Zoom to ${hitName(sample.hit)} · ${format(sample.startMm)}–${format(sample.endMm)} mm`;
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', event => {
        event.stopPropagation();
        selectHit(i);
        const pad = Math.max(sample.endMm - sample.startMm, 0.002);
        setZoom(zoom?.face === sample ? null : {
          start: Math.max(0, sample.startMm - pad),
          end: Math.min(trace.samples.at(-1).distanceMm, sample.endMm + pad),
          face: sample
        });
      });
      name.append(button);
    }
    row.insertCell().textContent = format(sample.distanceMm);
    row.insertCell().textContent = i ? format(sample.distanceMm - hits[i - 1].distanceMm) : '—';
    const waists = sample.hit.waists;
    const fields = ['offsetMm', 'waistUm', 'rayleighMm', 'divergenceMrad'];
    if (showAxes) fields.unshift('axis');
    for (const field of fields) {
      const cell = row.insertCell();
      if (field === 'axis') cell.className = 'caustic-axis';
      if (!waists) {
        cell.textContent = '—';
        continue;
      }
      for (const w of waists) {
        const value = panel.ownerDocument.createElement('span');
        if (field === 'axis') {
          value.textContent = w.axis ?? '—';
          value.title = AXIS_NAMES[w.axis] ?? 'Circular beam';
        } else {
          value.textContent = Number.isFinite(w[field]) ? format(w[field]) : '—';
        }
        cell.append(value);
      }
    }
  }
}

function markerReadout(){
  if (!axes) return '';
  const index = preview >= 0 ? preview : selected;
  const sample = hits[index];
  return sample ? `#${index + 1} · ${hitName(sample.hit)} · ${format(sample.distanceMm)} mm · ${radiusText(sample)} µm` : '';
}

function previewHit(index){
  if (preview === index) return;
  hitRows.rows[preview]?.classList.remove('is-preview');
  preview = index;
  hitRows.rows[preview]?.classList.add('is-preview');
  hover = null;
  readout.textContent = markerReadout();
  draw();
}

function selectHit(index, fromTable = false){
  const old = hitRows.rows[selected];
  old?.removeAttribute('aria-current');
  old?.querySelector('.caustic-id').setAttribute('aria-pressed', 'false');
  selected = index;
  const row = hitRows.rows[index];
  if (row) {
    row.setAttribute('aria-current', 'true');
    row.querySelector('.caustic-id').setAttribute('aria-pressed', 'true');
    if (!fromTable) {
      // Scroll just the table so the chart stays under the pointer.
      const container = hitRows.closest('.caustic-hits');
      const header = hitRows.closest('table').tHead;
      const bounds = row.getBoundingClientRect();
      const box = container.getBoundingClientRect();
      const top = box.top + header.offsetHeight + 1, bottom = box.top + container.clientHeight;
      if (bounds.top < top) container.scrollTop += bounds.top - top;
      else if (bounds.bottom > bottom) container.scrollTop += bounds.bottom - bottom;
    } else if (zoom && axes) {
      const { view, limits } = axes;
      const { distanceMm, tangentialUm, sagittalUm } = hits[index];
      const dx = distanceMm < view.start || distanceMm > view.end ? distanceMm - (view.start + view.end) / 2 : 0;
      const inView = r => r >= view.low && r <= view.high;
      const dy = inView(tangentialUm) || inView(sagittalUm) ? 0 : tangentialUm - (view.low + view.high) / 2;
      if (dx || dy) return setZoom(panView(view, limits, dx, dy));
    }
  }
  hover = null;
  readout.textContent = markerReadout();
  draw();
}

function setZoom(range, panning = false){
  if (!trace) return;
  const oldFace = zoom?.face;
  zoom = range;
  if (!panning) drag = null;
  fullPath.hidden = !zoom;
  const face = zoom?.face;
  note.hidden = viewControl.hidden;
  const help = face
    ? `The shaded interval marks where the beam edges cross ${hitName(face.hit)}, from ${format(face.startMm)} to ${format(face.endMm)} mm along the path.`
    : envelope ? envelopeNote : '1/e² radii perpendicular to the local beam direction. Refraction changes the measurement plane.';
  if (note.textContent !== help) note.textContent = help;
  if (oldFace || face) {
    hitRows.querySelector('.caustic-face[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    hitRows.rows[hits.indexOf(face)]?.querySelector('.caustic-face')?.setAttribute('aria-pressed', 'true');
  }
  visible = plotSamples(trace, envelope, zoom?.start ?? 0, zoom?.end ?? trace.samples.at(-1).distanceMm);
  hover = null;
  hitRows.rows[preview]?.classList.remove('is-preview');
  preview = -1;
  chart.style.cursor = panning ? 'grabbing' : '';
  draw();
  readout.textContent = markerReadout();
}

function tickStep(span, divisions){
  const target = span / divisions;
  const scale = 10 ** Math.floor(Math.log10(target));
  return scale * ([1, 2, 2.5, 5].find(step => step * scale >= target) ?? 10);
}

// Show enough decimals to distinguish neighbouring ticks at high zoom.
function tickLabel(value, step){
  if (value === 0) return '0';
  if (step >= 0.001 && Math.abs(value) < 1e6) return format(value);
  const places = Math.min(12, Math.max(0, 1 - Math.floor(Math.log10(step))));
  return String(Number(value.toFixed(places)));
}

const markerColor = index => index === selected ? '#3ddc97' : index === preview ? '#98efd1' : '#788697';

function drawNumbers(width){
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = '600 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  for (const { index, x, center } of badges) {
    ctx.strokeStyle = markerColor(index);
    ctx.beginPath();
    ctx.moveTo(x, axes.top);
    ctx.lineTo(center, 24);
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(center - width / 2, 6, width, 18, 5);
    ctx.fillStyle = index === selected ? markerColor(index) : '#222c39';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = index === selected ? '#08251d' : index === preview ? '#98efd1' : '#d3deed';
    ctx.fillText(String(index + 1), center, 15);
  }
  ctx.restore();
}

function draw(){
  if (!trace || panel.hidden) return;
  const { width, height } = chart.getBoundingClientRect();
  if (width === 0 || height === 0) return;
  const pixelRatio = chart.ownerDocument.defaultView.devicePixelRatio || 1;
  const pixelsWide = Math.round(width * pixelRatio);
  const pixelsHigh = Math.round(height * pixelRatio);
  if (chart.width !== pixelsWide) chart.width = pixelsWide;
  if (chart.height !== pixelsHigh) chart.height = pixelsHigh;
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const startDistance = zoom?.start ?? 0;
  const endDistance = zoom?.end ?? (trace.samples.at(-1).distanceMm || 1);
  const divisions = height >= 180 ? 5 : 3;
  const fullHigh = peakRadius * 1.04 || 1;
  const fullStep = tickStep(fullHigh, divisions);
  const limits = { end: trace.samples.at(-1).distanceMm || 1, high: Math.ceil(fullHigh / fullStep) * fullStep };
  let low = zoom?.low ?? 0, high = zoom?.high ?? fullHigh;
  if (zoom && zoom.low == null) {
    low = Infinity;
    high = 0;
    for (const sample of visible) {
      low = Math.min(low, sample.tangentialUm, sample.sagittalUm);
      high = Math.max(high, sample.tangentialUm, sample.sagittalUm);
    }
    const margin = Math.max((high - low) * 0.12, high * 1e-10, 0.002);
    low = Math.max(0, low - margin);
    high += margin;
  }
  const yStep = tickStep(high - low, divisions);
  const startRadius = zoom?.low ?? Math.floor(low / yStep) * yStep;
  const endRadius = zoom?.high ?? Math.min(limits.high, Math.ceil(high / yStep) * yStep);
  ctx.font = '11px system-ui, sans-serif';
  const labelWidth = ctx.measureText(tickLabel(Math.ceil(endRadius / yStep) * yStep, yStep)).width;
  const left = Math.max(79, labelWidth + 34), right = width - 14, top = hits.length ? 35 : 16, bottom = height - 42;
  if (right <= left || bottom <= top) { axes = null; return; }
  const xStep = tickStep(endDistance - startDistance, Math.min(8, Math.max(2, Math.floor((right - left) / 95))));
  const x = distance => left + (distance - startDistance) / (endDistance - startDistance) * (right - left);
  const y = radius => bottom - (radius - startRadius) / (endRadius - startRadius) * (bottom - top);
  const distance = px => startDistance + (px - left) / (right - left) * (endDistance - startDistance);
  const radius = py => startRadius + (bottom - py) / (bottom - top) * (endRadius - startRadius);
  const view = { start: startDistance, end: endDistance, low: startRadius, high: endRadius };
  const badgeWidth = Math.max(20, String(hits.length).length * 7 + 9);
  axes = { x, y, distance, radius, left, right, top, bottom, xStep, yStep, view, limits, badgeWidth };
  markers = [];
  for (const [index, hit] of hits.entries()) {
    if (hit.distanceMm >= startDistance && hit.distanceMm <= endDistance) markers.push({ index, x: x(hit.distanceMm) });
  }
  badges = markerBadges(markers, left, right, badgeWidth + 4, selected);

  ctx.fillStyle = '#b1bac4';
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#30363d';
  ctx.beginPath();
  for (let i = Math.ceil(startDistance / xStep); i <= Math.floor(endDistance / xStep + 1e-9); i++) {
    const value = i * xStep;
    const px = x(value);
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    const label = tickLabel(value, xStep);
    ctx.textAlign = right - px < ctx.measureText(label).width / 2 ? 'right' : 'center';
    ctx.fillText(label, px, bottom + 16);
  }
  ctx.textAlign = 'right';
  for (let i = Math.ceil(startRadius / yStep - 1e-9); i <= Math.floor(endRadius / yStep + 1e-9); i++) {
    const value = i * yStep;
    const py = y(value);
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.fillText(tickLabel(value, yStep), left - 7, py + 4);
  }
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillText('Path distance (mm)', (left + right) / 2, height - 7);
  ctx.save();
  ctx.translate(13, (top + bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(envelope ? 'Half-width (µm)' : 'Beam radius (µm)', 0, 0);
  ctx.restore();
  drawNumbers(badgeWidth);

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();
  ctx.fillStyle = 'rgba(121,192,255,0.12)';
  for (const hit of hits) {
    if (hit.startMm != null) ctx.fillRect(x(hit.startMm), top, x(hit.endMm) - x(hit.startMm), bottom - top);
  }
  ctx.setLineDash([3, 4]);
  for (const { index, x: px } of markers) {
    const active = index === selected || index === preview;
    if (active) {
      ctx.fillStyle = 'rgba(61,220,151,.10)';
      ctx.fillRect(px - 5, top, 10, bottom - top);
    }
    ctx.lineWidth = active ? 2 : 1;
    ctx.strokeStyle = markerColor(index);
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    ctx.stroke();
  }

  for (const [key, color, dash] of split
    ? [['sagittalUm', orange, [6, 4]], ['tangentialUm', blue, []]]
    : [['tangentialUm', blue, []]]) {
    ctx.setLineDash(dash);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    visible.forEach((sample, i) => {
      const px = x(sample.distanceMm), py = y(sample[key]);
      const prev = visible[i - 1];
      if (!prev || (prev.distanceMm === sample.distanceMm && prev[key] !== sample[key])) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.fillStyle = color;
    for (const sample of visible) {
      if (!sample.hit) continue;
      ctx.beginPath();
      ctx.arc(x(sample.distanceMm), y(sample[key]), 3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  if (drag?.mode === 'box') {
    const { x0, y0, x1, y1 } = drag;
    const auto = Math.abs(y1 - y0) < 5;
    const rect = [x0, auto ? top : y0, x1 - x0, auto ? bottom - top : y1 - y0];
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(61,220,151,.15)';
    ctx.strokeStyle = '#3ddc97';
    ctx.lineWidth = 1;
    ctx.fillRect(...rect);
    ctx.strokeRect(...rect);
  } else if (hover && preview < 0) {
    ctx.setLineDash([]);
    const px = x(hover.distanceMm);
    ctx.strokeStyle = '#e6edf3';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    ctx.stroke();
  }
  ctx.restore();
}

function pointerPosition(event){
  const { left, top } = chart.getBoundingClientRect();
  return { x: event.clientX - left, y: event.clientY - top };
}

function markerAt(x, y){
  if (y >= 4 && y <= 26) {
    return badges.find(m => Math.abs(m.center - x) <= axes.badgeWidth / 2 + 1)?.index ?? -1;
  }
  if (y < axes.top || y > axes.bottom) return -1;
  let best = -1, distance = 7;
  for (const marker of markers) {
    const dx = Math.abs(marker.x - x);
    if (dx < distance) {
      best = marker.index;
      distance = dx;
    }
  }
  return best;
}

function wheelZoom(event){
  if (!trace || !axes || drag) return;
  const { x, y } = pointerPosition(event);
  const { left, right, top, bottom, distance, radius, view, limits } = axes;
  const horizontal = x >= left && x <= right;
  const vertical = y >= top && y <= bottom;
  if (!horizontal && !vertical) return;
  event.preventDefault();
  const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bottom - top : 1;
  const delta = (event.deltaY || event.deltaX) * units;
  const factor = Math.exp(Math.max(-1, Math.min(1, delta * 0.002)));
  const range = zoomView(view, limits, distance(x), radius(y), horizontal ? factor : 1, vertical ? factor : 1);
  setZoom(range);
  inspect(event);
}

function startGesture(event){
  if (!trace || !axes || drag || ![0, 2].includes(event.button) || !event.isPrimary) return;
  const { x, y } = pointerPosition(event);
  const index = markerAt(x, y);
  const inside = x >= axes.left && x <= axes.right && y >= axes.top && y <= axes.bottom;
  if (!inside && (index < 0 || event.button !== 0)) return;
  const mode = event.button === 2 ? 'pan' : inside ? 'box' : 'badge';
  chart.setPointerCapture(event.pointerId);
  drag = { id: event.pointerId, mode, index, x0: x, y0: y, x1: x, y1: y, axes, zoom };
  clearHover();
  chart.style.cursor = mode === 'pan' ? 'grabbing' : mode === 'badge' ? 'pointer' : 'crosshair';
}

function moveGesture(event){
  if (drag?.id !== event.pointerId || !axes) return;
  if (drag.mode === 'badge') return;
  const { x, y } = pointerPosition(event);
  if (drag.mode === 'pan') {
    // Measure against the original viewport so earlier moves never accumulate.
    const { distance, radius, view, limits } = drag.axes;
    const dx = distance(drag.x0) - distance(x), dy = radius(drag.y0) - radius(y);
    setZoom(dx || dy ? panView(view, limits, dx, dy) : drag.zoom, true);
    return;
  }
  drag.x1 = Math.min(axes.right, Math.max(axes.left, x));
  drag.y1 = Math.min(axes.bottom, Math.max(axes.top, y));
  const range = selectedRange(axes, drag);
  if (!range) { readout.textContent = ''; return; }
  const mm = v => tickLabel(v, axes.xStep / 100);
  const um = v => tickLabel(v, axes.yStep / 100);
  readout.textContent = `${mm(range.start)}–${mm(range.end)} mm · ` +
    (range.low == null ? 'Auto height' : `${um(range.low)}–${um(range.high)} µm`);
}

function finishGesture(event){
  if (drag?.id !== event.pointerId) return;
  moveGesture(event);
  const gesture = drag;
  drag = null;
  chart.style.cursor = '';
  if (gesture.mode === 'pan') return;
  const range = axes && gesture.mode === 'box' && selectedRange(axes, gesture);
  if (range) setZoom(range);
  else {
    const { x, y } = pointerPosition(event);
    if (Math.hypot(x - gesture.x0, y - gesture.y0) < 5) selectHit(gesture.index);
    else {
      readout.textContent = markerReadout();
      draw();
    }
  }
}

function cancelGesture(){
  if (!drag) return;
  const gesture = drag;
  drag = null;
  chart.style.cursor = '';
  if (gesture.mode === 'pan') return setZoom(gesture.zoom);
  readout.textContent = markerReadout();
  draw();
}

function inspect(event){
  if (!trace || !axes) return;
  if (drag) {
    moveGesture(event);
    if (drag.mode === 'box') draw();
    return;
  }
  const { x: px, y: py } = pointerPosition(event);
  const index = markerAt(px, py);
  chart.style.cursor = index >= 0 ? 'pointer' : '';
  previewHit(index);
  if (index >= 0) return;
  if (px < axes.left || px > axes.right || py < axes.top || py > axes.bottom) {
    clearHover();
    return;
  }
  let closest = Infinity, nearest = null;
  for (const sample of visible) {
    const x = axes.x(sample.distanceMm);
    if (x < axes.left || x > axes.right) continue;
    const dx = Math.abs(x - px);
    const delta = y => y < axes.top || y > axes.bottom ? Infinity : Math.abs(y - py);
    const dy = Math.min(delta(axes.y(sample.tangentialUm)), delta(axes.y(sample.sagittalUm)));
    if (!Number.isFinite(dy)) continue;
    const score = dx * 2 + Math.min(dy, 10) * 0.1;
    if (score < closest) {
      closest = score;
      nearest = sample;
    }
  }
  if (!nearest) return clearHover();
  hover = nearest;
  const marker = hover.hit ? `${hitName(hover.hit)} · ${hover.event} · ` : '';
  readout.textContent = `${marker}${tickLabel(hover.distanceMm, axes.xStep / 100)} mm · ${radiusText(hover)} µm`;
  draw();
}

function clearHover(){
  previewHit(-1);
  if (!drag) chart.style.cursor = '';
  if (!hover) return;
  hover = null;
  readout.textContent = markerReadout();
  draw();
}

function csvCell(value){
  if (typeof value === 'number') return String(value);
  let text = String(value ?? '');
  // Keep a custom element label from being evaluated as a spreadsheet formula.
  if (/^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function exportCsv(){
  const [first, second] = (trace.axes ?? ['T', 'S']).map(axis => AXIS_NAMES[axis].toLowerCase());
  const quantity = envelope ? 'half_width_um' : 'radius_um';
  const header = ['distance_mm', quantity, `${first}_${quantity}`, `${second}_${quantity}`,
    'element', 'element_type', 'surface', 'event', 'relative_intensity', 'launch', 'wavelength_nm', 'route'];
  const lines = trace.samples.map(sample => [
    sample.distanceMm, split ? '' : sample.tangentialUm, split ? sample.tangentialUm : '',
    split ? sample.sagittalUm : '', sample.hit && elementName(sample.hit), sample.hit?.type,
    sample.hit?.surface, sample.event, sample.intensity, trace.launch, trace.wavelengthNm,
    trace.route.join(' > ')
  ].map(csvCell).join(','));
  const csv = [header.join(','), ...lines].join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = panel.ownerDocument.createElement('a');
  link.href = url;
  link.download = envelope ? 'beam-envelope.csv' : 'beam-caustic.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

pathSelect.addEventListener('change', () => showPath());
viewSelect.addEventListener('change', () => showPath(null, true));
fullPath.addEventListener('click', () => setZoom(null));
chart.addEventListener('dblclick', event => { if (event.button === 0) setZoom(null); });
chart.addEventListener('contextmenu', event => event.preventDefault());
chart.addEventListener('wheel', wheelZoom, { passive: false });
chart.addEventListener('pointerdown', startGesture);
chart.addEventListener('pointermove', inspect);
chart.addEventListener('pointerup', finishGesture);
chart.addEventListener('lostpointercapture', cancelGesture);
chart.addEventListener('pointercancel', cancelGesture);
chart.addEventListener('pointerleave', clearHover);
panel.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (drag || selected >= 0)) {
    event.stopImmediatePropagation();
    if (drag) cancelGesture();
    else selectHit(-1);
  }
}, true);
exportButton.addEventListener('click', exportCsv);
let chartObserver;
function observeChart(){
  chartObserver?.disconnect();
  chartObserver = new chart.ownerDocument.defaultView.ResizeObserver(draw);
  chartObserver.observe(chart);
  draw();
}

function resetChart(){
  source = null;
  trace = null;
  traces = [];
  hits = [];
  visible = [];
  markers = [];
  badges = [];
  selected = preview = -1;
  drag = zoom = null;
  axes = null;
  hover = null;
  pathSelect.replaceChildren();
}

const causticWindow = setupCausticWindow(panel, { onClose: resetChart, onDocumentChange: observeChart });
observeChart();
