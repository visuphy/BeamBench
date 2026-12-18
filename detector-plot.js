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

function renderProfile(inspector, detector, profile) {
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

// Each line represents the sum of all arrivals at one sampled wavelength.
// Leave gaps between lines so separate lasers never imply a continuous band.
const SPEC_H = 190, SPEC_L = 62, SPEC_R = W - 20, BASE = SPEC_H - 42;
function numberText(value, digits) {
  const rounded = Number(value.toPrecision(digits));
  return rounded > 0 && rounded < .0001 ? rounded.toExponential() : String(rounded);
}

function spectrumColor(nm) {
  // Use a neutral marker outside the visible band.
  if (nm < 380 || nm > 780) return '#c6d7f0';
  const hue = Math.min(275, Math.max(0, (650 - nm) * 1.12));
  return `hsl(${hue}, 95%, 68%)`;
}

function drawSpectrum(ctx, samples, peak, selected) {
  ctx.fillStyle = '#111824';
  ctx.fillRect(0, 0, W, SPEC_H);
  ctx.fillStyle = colors[0];
  ctx.fillRect(SPEC_L, T, SPEC_R - SPEC_L, BASE - T);
  ctx.textBaseline = 'middle';
  ctx.font = '12px system-ui, sans-serif';
  ctx.textAlign = 'right';

  // Use the same relative intensity scale as the detector reading.
  const maximum = samples[peak].intensity;
  const target = Math.max(Number.MIN_VALUE, maximum / 4);
  const unit = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= target) ?? maximum;
  const ticks = Math.ceil(maximum / step - 1e-12);
  const y = value => BASE - value / step / ticks * (BASE - T - 5);
  for (let i = 0; i <= ticks; i++) {
    const row = y(i * step);
    ctx.strokeStyle = '#243140';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(SPEC_L, row); ctx.lineTo(SPEC_R, row); ctx.stroke();
    ctx.fillStyle = '#b2bfd0';
    ctx.fillText(numberText(i * step, 4), SPEC_L - 6, row, 37);
  }
  ctx.strokeStyle = '#3b4658';
  ctx.strokeRect(SPEC_L, T, SPEC_R - SPEC_L, BASE - T);
  ctx.textAlign = 'center';
  const first = samples[0], last = samples.at(-1);
  const tick = (nm, x) => ctx.fillText(numberText(nm, 14), x, BASE + 12, 56);
  tick(first.nm, first.x);
  if (samples.length > 2) tick((first.nm + last.nm) / 2, (first.x + last.x) / 2);
  if (samples.length > 1) tick(last.nm, last.x);
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText('Wavelength (nm)', (SPEC_L + SPEC_R) / 2, SPEC_H - 11);
  ctx.save();
  ctx.translate(11, (T + BASE) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('Relative intensity', 0, 0);
  ctx.restore();

  for (const { nm, intensity, x } of samples) {
    const top = y(intensity);
    ctx.strokeStyle = ctx.fillStyle = spectrumColor(nm);
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, BASE); ctx.lineTo(x, top); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, top, 2.6, 0, Math.PI * 2); ctx.fill();
  }
  const point = samples[selected];
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(point.x, y(point.intensity), 4.7, 0, Math.PI * 2); ctx.stroke();
}

function renderSpectrum(inspector, reading) {
  const section = inspector.addFolder('Spectrum', { key: 'detector-spectrum' });
  const canvas = h('canvas', 'spectrum-chart', { width: W * 2, height: SPEC_H * 2,
    role: 'slider', tabindex: 0, 'aria-label': 'Probe relative intensity by wavelength',
    'aria-valuemin': 1, title: 'Point at a line or use the arrow keys to inspect its intensity.' });
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const readout = h('div', 'profile-readout spectrum-readout');
  section.addNode(h('div', 'detector-spectrum', {}, [canvas, readout]));

  let samples, peak, selected, total;
  function show(index) {
    if (!samples.length || selected === index) return;
    selected = index;
    drawSpectrum(ctx, samples, peak, index);
    const { nm, intensity } = samples[index];
    const share = numberText(intensity / total * 100, 4);
    const value = numberText(intensity, 6);
    readout.replaceChildren(...[index === peak ? 'Peak' : 'Probe', nm + ' nm', 'I = ' + value,
      share + '% of total'].map(text => h('span', '', { text })));
    canvas.setAttribute('aria-valuenow', index + 1);
    canvas.setAttribute('aria-valuetext', `${nm} nm, relative intensity ${value}, ${share}% of total`);
  }
  function update(next) {
    samples = Array.from(next?.spectrum ?? [], ([nm, intensity]) => ({ nm, intensity }));
    samples.sort((a, b) => a.nm - b.nm);
    section.show(samples.length > 0);
    if (!samples.length) return;
    total = next.Irel;
    peak = 0;
    const min = samples[0].nm, span = samples.at(-1).nm - min;
    for (const [i, sample] of samples.entries()) {
      sample.x = SPEC_L + 10 + (span ? (sample.nm - min) / span : .5) * (SPEC_R - SPEC_L - 20);
      if (sample.intensity > samples[peak].intensity) peak = i;
    }
    section.badge(samples.length + (samples.length === 1 ? ' wavelength' : ' wavelengths'));
    canvas.setAttribute('aria-valuemax', samples.length);
    selected = -1;
    show(peak);
  }
  function probe(event) {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * W;
    const y = (event.clientY - rect.top) / rect.height * SPEC_H;
    if (x < SPEC_L || x > SPEC_R || y < T || y > BASE) return show(peak);
    let nearest = 0;
    for (let i = 1; i < samples.length; i++) {
      if (Math.abs(samples[i].x - x) < Math.abs(samples[nearest].x - x)) nearest = i;
    }
    show(nearest);
  }
  canvas.addEventListener('pointermove', probe);
  canvas.addEventListener('pointerdown', probe);
  canvas.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') show(peak); });
  canvas.addEventListener('keydown', event => {
    const index = { ArrowRight: selected + 1, ArrowUp: selected + 1, ArrowLeft: selected - 1,
      ArrowDown: selected - 1, Home: 0, End: samples.length - 1 }[event.key];
    if (index === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    show(Math.max(0, Math.min(index, samples.length - 1)));
  });
  update(reading);
  return update;
}

export function renderDetectorPlot(inspector, detector, reading) {
  const profile = reading.profile?.spots.length ? renderProfile(inspector, detector, reading.profile) : null;
  const spectrum = renderSpectrum(inspector, reading);
  return next => {
    profile?.(next?.profile);
    spectrum(next);
  };
}
