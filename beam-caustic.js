/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { setupCausticWindow } from './caustic-window.js?v=1.1.0';

const panel = document.getElementById('beam-caustic');
const title = document.getElementById('caustic-title');
const exportButton = document.getElementById('caustic-export');
const empty = document.getElementById('caustic-empty');
const content = document.getElementById('caustic-content');
const pathControl = document.getElementById('caustic-path-control');
const pathSelect = document.getElementById('caustic-path');
const primary = document.getElementById('caustic-primary');
const sagittal = document.getElementById('caustic-sagittal');
const AXIS_NAMES = { T: 'Tangential', S: 'Sagittal', H: 'Horizontal', V: 'Vertical' };
const chart = document.getElementById('caustic-chart');
const ctx = chart.getContext('2d');
const readout = document.getElementById('caustic-readout');
const hitTable = document.getElementById('caustic-hits');
const hitHeading = document.getElementById('caustic-hit-radius');
const hitRows = document.getElementById('caustic-hit-rows');

const typeNames = {
  lens: 'Thin Lens', thickLens: 'Thick Lens', mirror: 'Mirror', polarizer: 'Polarizer',
  waveplate: 'Waveplate', faraday: 'Faraday Rotator', beamSplitter: 'Beam Splitter',
  beamBlock: 'Beam Block', iris: 'Iris', grating: 'Grating', multimeter: 'Detector'
};
const blue = '#79c0ff';
const orange = '#ffa657';
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3, useGrouping: false });
const format = value => value !== 0 && (Math.abs(value) < 0.001 || Math.abs(value) >= 1e6)
  ? value.toExponential(3) : decimal.format(value);

let source = null;
let traces = [];
let trace = null;
let hits = [];
let split = false;
let peakRadius = 0;
let hover = null;
let axes = null;

function elementName(hit){
  return String(hit.label ?? '').trim() || typeNames[hit.type] || hit.type;
}

function hitName(hit){
  return hit.surface ? `${elementName(hit)} (${hit.surface})` : elementName(hit);
}

function radiusText(sample){
  const tangential = format(sample.tangentialUm);
  return split ? `${tangential} / ${format(sample.sagittalUm)}` : tangential;
}

export function getSource(){
  return panel.hidden ? null : source;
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
  showPath();
}

function showPath(){
  trace = traces[Number(pathSelect.value)];
  empty.hidden = Boolean(trace);
  content.hidden = !trace;
  exportButton.disabled = !trace;
  pathControl.hidden = traces.length < 2;
  if (!trace) return;

  split = trace.samples.some(sample => sample.split);
  hits = trace.samples.filter(sample => sample.event === 'Incident');
  peakRadius = trace.samples.reduce((max, sample) => Math.max(max, sample.tangentialUm, sample.sagittalUm), 0);
  hover = null;
  readout.textContent = '';
  const [first, second] = trace.axes ?? ['T', 'S'];
  primary.textContent = split ? AXIS_NAMES[first] : '1/e² radius';
  sagittal.textContent = AXIS_NAMES[second];
  sagittal.hidden = !split;
  hitHeading.textContent = split ? `Radius ${first} / ${second} (µm)` : 'Radius (µm)';
  hitTable.hidden = hits.length === 0;
  hitRows.replaceChildren();
  for (const [i, sample] of trace.samples.entries()) {
    if (sample.event !== 'Incident') continue;
    const outgoing = trace.samples[i + 1];
    const incidentRadius = radiusText(sample);
    const outputRadius = outgoing?.hit === sample.hit ? radiusText(outgoing) : incidentRadius;
    const radius = incidentRadius === outputRadius ? incidentRadius : `${incidentRadius} → ${outputRadius}`;
    const row = hitRows.insertRow();
    for (const value of [hitName(sample.hit), format(sample.distanceMm), radius]) {
      row.insertCell().textContent = value;
    }
  }
  draw();
}

function tickStep(span, divisions){
  const target = span / divisions;
  const scale = 10 ** Math.floor(Math.log10(target));
  return scale * ([1, 2, 2.5, 5].find(step => step * scale >= target) ?? 10);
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

  const left = 79, right = width - 14, top = 16, bottom = height - 42;
  const endDistance = trace.samples.at(-1).distanceMm || 1;
  const xStep = tickStep(endDistance, width >= 460 ? 5 : 3);
  const yStep = tickStep(peakRadius || 1, 5);
  const endRadius = Math.ceil((peakRadius * 1.04 || 1) / yStep) * yStep;
  const x = distance => left + distance / endDistance * (right - left);
  const y = radius => bottom - radius / endRadius * (bottom - top);
  axes = { x, y, left, right, top, bottom };

  ctx.fillStyle = '#b1bac4';
  ctx.font = '11px system-ui, sans-serif';
  ctx.lineWidth = 1;
  ctx.strokeStyle = '#30363d';
  ctx.beginPath();
  for (let i = 0; i <= Math.floor(endDistance / xStep + 1e-9); i++) {
    const value = i * xStep;
    const px = x(value);
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    ctx.textAlign = right - px < 25 ? 'right' : 'center';
    ctx.fillText(format(value), px, bottom + 16);
  }
  ctx.textAlign = 'right';
  for (let i = 0; i <= Math.round(endRadius / yStep); i++) {
    const value = i * yStep;
    const py = y(value);
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.fillText(format(value), left - 7, py + 4);
  }
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillText('Path distance (mm)', (left + right) / 2, height - 7);
  ctx.save();
  ctx.translate(13, (top + bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Beam radius (µm)', 0, 0);
  ctx.restore();

  ctx.setLineDash([3, 4]);
  ctx.strokeStyle = '#6e7681';
  ctx.beginPath();
  for (const hit of hits) {
    const px = x(hit.distanceMm);
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
  }
  ctx.stroke();

  for (const [key, color, dash] of split
    ? [['sagittalUm', orange, [6, 4]], ['tangentialUm', blue, []]]
    : [['tangentialUm', blue, []]]) {
    ctx.setLineDash(dash);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    trace.samples.forEach((sample, i) => {
      const px = x(sample.distanceMm), py = y(sample[key]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.fillStyle = color;
    for (const sample of hits) {
      ctx.beginPath();
      ctx.arc(x(sample.distanceMm), y(sample[key]), 3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  if (hover) {
    const px = x(hover.distanceMm);
    ctx.strokeStyle = '#e6edf3';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    ctx.stroke();
  }
}

function inspect(event){
  if (!trace || !axes) return;
  const { left, top } = chart.getBoundingClientRect();
  const px = event.clientX - left, py = event.clientY - top;
  if (px < axes.left || px > axes.right || py < axes.top || py > axes.bottom) {
    clearHover();
    return;
  }
  let closest = Infinity;
  for (const sample of trace.samples) {
    const dx = Math.abs(axes.x(sample.distanceMm) - px);
    const dy = Math.min(Math.abs(axes.y(sample.tangentialUm) - py), Math.abs(axes.y(sample.sagittalUm) - py));
    const score = dx * 2 + Math.min(dy, 10) * 0.1;
    if (score < closest) {
      closest = score;
      hover = sample;
    }
  }
  const marker = hover.hit ? `${hitName(hover.hit)} · ${hover.event} · ` : '';
  readout.textContent = `${marker}${format(hover.distanceMm)} mm · ${radiusText(hover)} µm`;
  draw();
}

function clearHover(){
  if (!hover) return;
  hover = null;
  readout.textContent = '';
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
  const header = ['distance_mm', 'radius_um', `${first}_radius_um`, `${second}_radius_um`,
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
  link.download = 'beam-caustic.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

pathSelect.addEventListener('change', showPath);
chart.addEventListener('pointermove', inspect);
chart.addEventListener('pointerleave', clearHover);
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
  axes = null;
  hover = null;
  pathSelect.replaceChildren();
}

const causticWindow = setupCausticWindow(panel, { onClose: resetChart, onDocumentChange: observeChart });
observeChart();
