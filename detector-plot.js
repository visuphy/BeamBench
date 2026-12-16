// SPDX-License-Identifier: GPL-3.0-or-later
import { h } from './ui-kit.js?v=1.1.0';
import { intensityAt, sampleDetectorProfile } from './detector-profile.js?v=1.1.0';

// Keep display choices across Inspector refreshes without saving them into the optical setup.
const preferences = new WeakMap();
const colors = ['#070d1d', '#163976', '#195c9f', '#1685a7', '#10b59b', '#64d777', '#bbeb65', '#ffe568', '#fff8d5'];
const palette = colors.map(color => color.slice(1).match(/../g).map(hex => parseInt(hex, 16)));
const W = 320, H = 264, L = 54, T = 12, SIDE = 210;
const signed = n => String(n).replace('-', '−');
const coord = n => signed(Number(n.toFixed(2)));

function heatmap(grid) {
  const { size, values, peak, firstX, lastX, firstY, lastY } = grid;
  const canvas = h('canvas', '', { width: size, height: size });
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  for (let j = firstY; j <= lastY; j++) {
    for (let i = firstX; i <= lastX; i++) {
      const index = j * size + i;
      const t = Math.min(1, values[index] / peak.value) * (palette.length - 1);
      const k = Math.min(Math.floor(t), palette.length - 2);
      for (let c = 0; c < 3; c++) {
        image.data[4 * index + c] = palette[k][c] + (t - k) * (palette[k + 1][c] - palette[k][c]);
      }
      image.data[4 * index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function drawChart(ctx, grid, mode, profile) {
  const { size, step, left, top, peak } = grid;
  const map = mode === 'Map', vertical = mode === 'Y cut';
  const span = (size - 1) * step;
  const width = map ? SIDE : 242;
  const unit = span >= 2000 ? 'mm' : 'µm';
  const tick = value => Math.abs(value) < 1e-8 ? '0' : signed(Number((unit === 'mm' ? value / 1000 : value).toPrecision(4)));
  const label = (text, x, y, align = 'center', color = '#b2bfd0') => {
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(text, x, y, align === 'right' ? 30 : align === 'left' ? 31 : 95);
  };
  ctx.font = '12px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#111824';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#3b4658';
  ctx.lineWidth = 1;
  ctx.strokeRect(L - .5, T - .5, width + 1, SIDE + 1);
  if (map) {
    ctx.drawImage(heatmap(grid), L, T, width, SIDE);
    const legend = ctx.createLinearGradient(0, T + SIDE, 0, T);
    colors.forEach((color, i) => legend.addColorStop(i / (colors.length - 1), color));
    ctx.fillStyle = legend;
    ctx.fillRect(275, T, 8, SIDE);
    for (const n of [0, 25, 50, 75, 100]) label(n + '%', 287, T + SIDE * (1 - n / 100), 'left');
    for (const t of [0, .5, 1]) label(tick(top - t * span), L - 6, T + t * SIDE, 'right');
  } else {
    ctx.fillStyle = colors[0];
    ctx.fillRect(L, T, width, SIDE);
    for (const level of [0, Math.exp(-2), .25, .5, .75, 1]) {
      const y = T + SIDE * (1 - level);
      const reference = level === Math.exp(-2);
      ctx.strokeStyle = reference ? '#fbb661' : '#243140';
      ctx.setLineDash(reference ? [4, 4] : []);
      ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + width, y); ctx.stroke();
      label(reference ? '1/e²' : Math.round(100 * level) + '%', L - 6, y, 'right', reference ? '#fbb661' : '#b2bfd0');
    }
    ctx.setLineDash([]);
    ctx.beginPath();
    const start = vertical ? top - span : left;
    const peakOffset = (vertical ? peak.y : peak.x) - start;
    const plotPoint = offset => {
      const value = vertical ? intensityAt(profile, peak.x, start + offset) : intensityAt(profile, start + offset, peak.y);
      const x = L + offset / span * width;
      const y = T + SIDE * (1 - Math.min(1, value / peak.value));
      ctx.lineTo(x, y);
    };
    for (let i = 0; i < size; i++) {
      if ((i - 1) * step < peakOffset && peakOffset < i * step) plotPoint(peakOffset);
      plotPoint(i * step);
    }
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = vertical ? '#65bfff' : '#57e9b3';
    ctx.stroke();
    ctx.lineTo(L + width, T + SIDE); ctx.lineTo(L, T + SIDE);
    ctx.globalAlpha = .13; ctx.fillStyle = ctx.strokeStyle; ctx.fill(); ctx.globalAlpha = 1;
  }
  for (const t of [0, .5, 1]) {
    const value = (vertical ? top - span : left) + span * t;
    label(tick(value), L + width * t, T + SIDE + 12);
  }
  ctx.font = '600 12px system-ui, sans-serif';
  label((vertical ? 'Y' : 'X') + ' (' + unit + ')', L + width / 2, H - 11);
  ctx.save();
  ctx.translate(10, T + SIDE / 2);
  ctx.rotate(-Math.PI / 2);
  label(map ? 'Y (' + unit + ')' : 'Relative intensity', 0, 0);
  ctx.restore();
  return width;
}

export function renderDetectorPlot(inspector, detector, profile) {
  const section = inspector.addFolder('Transverse profile');
  section.badge('Peak = 100%');
  const state = preferences.get(detector) ?? { mode: 'Map', full: false };
  preferences.set(detector, state);
  const modes = h('div', 'bb-segmented', { role: 'group', 'aria-label': 'Profile view' });
  const full = h('input', 'bb-switch', { type: 'checkbox', checked: state.full });
  const toolbar = h('div', 'profile-toolbar', {}, [modes,
    h('label', '', { title: 'Switch between a fitted view of the spots and the entire detector face' }, [full, 'Full sensor'])
  ]);
  const canvas = h('canvas', 'profile-chart', { width: W * 2, height: H * 2, role: 'img',
    'aria-description': 'Detector-local coordinates. Intensity is normalized to the highest point on the sensor.' });
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const readout = h('div', 'profile-readout');
  section.addNode(h('div', 'detector-profile', {}, [toolbar, canvas, readout]));
  if (profile.spots.some(spot => spot.ray)) {
    section.addNote('Ray hits use uniform disks at the configured ray radius.', 'muted');
  }
  let grid, width, lastDraw = 0;
  function show(x, y, probing) {
    const percent = 100 * Math.min(1, intensityAt(profile, x, y) / grid.peak.value);
    readout.replaceChildren(...[probing ? 'Probe' : 'Peak', 'X ' + coord(x) + ' µm',
      'Y ' + coord(y) + ' µm', Number(percent.toFixed(2)) + '%'].map(text => h('span', '', { text })));
  }
  function draw() {
    lastDraw = performance.now();
    for (const button of modes.children) button.setAttribute('aria-pressed', button.textContent === state.mode);
    if (profile?.spots.length) grid ??= sampleDetectorProfile(profile, state.full);
    if (!(grid?.peak.value > 0)) {
      ctx.clearRect(0, 0, W, H);
      readout.textContent = 'No intensity on the detector face.';
      canvas.setAttribute('aria-label', readout.textContent);
      return;
    }
    width = drawChart(ctx, grid, state.mode, profile);
    show(grid.peak.x, grid.peak.y, false);
    canvas.setAttribute('aria-label', state.mode + ' of detector intensity. ' +
      [...readout.children].map(node => node.textContent).join(' ') + '.');
  }
  for (const mode of ['Map', 'X cut', 'Y cut']) {
    const button = h('button', 'bb-seg', { type: 'button', text: mode,
      title: mode === 'Map' ? 'Intensity on the detector face' : mode + ' through the intensity peak' });
    button.addEventListener('click', () => { state.mode = mode; draw(); });
    modes.append(button);
  }
  full.addEventListener('change', () => { state.full = full.checked; grid = null; draw(); });
  const reset = () => { if (grid?.peak.value > 0) show(grid.peak.x, grid.peak.y, false); };
  function probe(event) {
    if (!(grid?.peak.value > 0)) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width * W - L) / width;
    const y = ((event.clientY - rect.top) / rect.height * H - T) / SIDE;
    if (x < 0 || x > 1 || y < 0 || y > 1) return reset();
    const span = grid.step * (grid.size - 1);
    const px = state.mode === 'Y cut' ? grid.peak.x : grid.left + x * span;
    const py = state.mode === 'X cut' ? grid.peak.y : grid.top - (state.mode === 'Y cut' ? 1 - x : y) * span;
    show(px, py, true);
  }
  canvas.addEventListener('pointermove', probe);
  canvas.addEventListener('pointerdown', probe);
  canvas.addEventListener('pointerleave', reset);
  draw();
  return nextProfile => {
    if (nextProfile === profile || !canvas.offsetWidth) return;
    if (nextProfile && profile && performance.now() - lastDraw < 66) return;
    profile = nextProfile;
    grid = null;
    draw();
  };
}
