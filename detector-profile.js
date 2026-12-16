// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { projectBeamEllipse } from './beam-frame.js?v=1.1.0';

// Coordinates are in physical micrometres, relative to the centre of the
// detector. No scene magnification or camera transform enters this calculation.
export function createDetectorProfile(mesh) {
  const x = new THREE.Vector3().setFromMatrixColumn(mesh.matrixWorld, 0);
  const y = new THREE.Vector3().setFromMatrixColumn(mesh.matrixWorld, 1);
  const { width, height } = mesh.geometry.parameters;
  return {
    halfX: width * x.length() * 5e5, halfY: height * y.length() * 5e5,
    origin: new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld),
    ex: x.normalize(), ey: y.normalize(),
    normal: new THREE.Vector3().crossVectors(x, y).normalize(),
    spots: []
  };
}

export function addDetectorHit(profile, point, direction, width, power, ray) {
  const { origin, normal, ex, ey } = profile;
  const ellipse = projectBeamEllipse(width, direction, normal, ex, ey);
  if (!ellipse || !(ellipse.det > 0) || !(power > 0)) return;
  const { xx, xy, yy, det } = ellipse;
  const offset = point.clone().sub(origin).multiplyScalar(1e6);
  // A Gaussian integrates to pi*wx*wy/2. Render geometrical rays as
  // uniformly filled disks at their assigned radius, projected onto the sensor.
  const peak = power * (ray ? 1 : 2) / (Math.PI * Math.sqrt(det) * 1e12);
  if (!(peak > 0) || !Number.isFinite(peak)) return;
  profile.spots.push({
    x: offset.dot(ex), y: offset.dot(ey), ray, peak,
    wx: Math.sqrt(xx) * 1e6, wy: Math.sqrt(yy) * 1e6,
    a: yy / det * 1e-12, b: -2 * xy / det * 1e-12, c: xx / det * 1e-12
  });
}

function spotIntensity(spot, dx, dy) {
  const r2 = spot.a * dx * dx + spot.b * dx * dy + spot.c * dy * dy;
  return spot.ray ? (r2 <= 1 ? spot.peak : 0) : spot.peak * Math.exp(-2 * r2);
}

export function intensityAt(profile, x, y) {
  if (Math.abs(x) > profile.halfX || Math.abs(y) > profile.halfY) return 0;
  let sum = 0;
  for (const spot of profile.spots) sum += spotIntensity(spot, x - spot.x, y - spot.y);
  return sum;
}

// The maximum of overlapping beams can lie between their centres. Refine
// the sampled maximum in physical coordinates so the readout and both cuts
// use the same subpixel position. A single beam has a known exact centre.
function findPeak(profile, x, y, step) {
  const strongest = profile.spots.reduce((a, b) => a.peak >= b.peak ? a : b);
  let best = { x: strongest.x, y: strongest.y, value: intensityAt(profile, strongest.x, strongest.y) };
  if (profile.spots.length === 1 && best.value > 0) return best;
  function check(x, y) {
    const value = intensityAt(profile, x, y);
    if (value > best.value) best = { x, y, value };
  }
  check(x, y);
  if (profile.spots.some(spot => !spot.ray)) {
    for (let d = step / 2; d > .0005; d /= 2) {
      const { x, y } = best;
      for (const dx of [-d, 0, d]) for (const dy of [-d, 0, d]) {
        if (dx || dy) check(x + dx, y + dy);
      }
    }
  }
  return best;
}

function viewBounds(profile, full) {
  const { spots, halfX, halfY } = profile;
  const sensor = 2 * Math.max(halfX, halfY);
  if (full || !spots.length) return { x: 0, y: 0, span: sensor };
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const { x, y, wx, wy, ray } of spots) {
    const margin = ray ? 1.2 : 1.75;
    left = Math.min(left, x - margin * wx);
    right = Math.max(right, x + margin * wx);
    bottom = Math.min(bottom, y - margin * wy);
    top = Math.max(top, y + margin * wy);
  }
  const span = Math.min(sensor, Math.max(right - left, top - bottom));
  const centre = (mid, half) => {
    const limit = Math.max(0, half - span / 2);
    return THREE.MathUtils.clamp(mid, -limit, limit);
  };
  return { x: centre((left + right) / 2, halfX), y: centre((bottom + top) / 2, halfY), span };
}

// Rasterize only when inspecting a detector. Each contribution visits just
// its footprint. Beyond 3 Gaussian radii its intensity is below 1.6e-8 of peak.
export function sampleDetectorProfile(profile, full = false, size = 321) {
  const { x, y, span } = viewBounds(profile, full);
  const step = span / (size - 1);
  const left = x - span / 2, top = y + span / 2;
  const values = new Float64Array(size * size);
  const col = x => (x - left) / step;
  const row = y => (top - y) / step;
  const firstX = Math.max(0, Math.ceil(col(-profile.halfX) - 1e-9));
  const lastX = Math.min(size - 1, Math.floor(col(profile.halfX) + 1e-9));
  const firstY = Math.max(0, Math.ceil(row(profile.halfY) - 1e-9));
  const lastY = Math.min(size - 1, Math.floor(row(-profile.halfY) + 1e-9));
  let max = 0, peakX = 0, peakY = 0;
  for (const spot of profile.spots) {
    const extent = spot.ray ? 1 : 3;
    const i0 = Math.max(firstX, Math.floor(col(spot.x - extent * spot.wx)));
    const i1 = Math.min(lastX, Math.ceil(col(spot.x + extent * spot.wx)));
    const j0 = Math.max(firstY, Math.floor(row(spot.y + extent * spot.wy)));
    const j1 = Math.min(lastY, Math.ceil(row(spot.y - extent * spot.wy)));
    // Keep an unresolved spot visible in the full-sensor overview.
    const ix = Math.round(col(spot.x)), iy = Math.round(row(spot.y));
    for (let j = j0; j <= j1; j++) {
      const dy = top - j * step - spot.y;
      for (let i = i0; i <= i1; i++) {
        const dx = left + i * step - spot.x;
        const value = values[j * size + i] += (i === ix && j === iy && Math.min(spot.wx, spot.wy) < step)
          ? spot.peak : spotIntensity(spot, dx, dy);
        if (value > max) {
          max = value;
          peakX = i;
          peakY = j;
        }
      }
    }
  }
  const peak = findPeak(profile, left + peakX * step, top - peakY * step, step);
  return { size, values, peak, left, top, step, firstX, lastX, firstY, lastY };
}
