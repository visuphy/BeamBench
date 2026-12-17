// SPDX-License-Identifier: GPL-3.0-or-later

// Refine the displayed interval even when it falls entirely between two
// traced samples. Keep both sides of each face and the original CSV data.
// The envelope is the sampled ribbon, whereas local radii follow Gaussian
// propagation in the medium of the outgoing segment.
export function plotSamples(trace, envelope, start, end) {
  const { samples, launchWaists } = trace;
  const result = [];
  let waists = launchWaists, origin = 0;
  const spacing = (end - start) / 600;
  if (!(spacing > 0)) return result;
  for (const [i, a] of samples.entries()) {
    if (a.distanceMm > end) break;
    if (a.event === 'Outgoing') {
      waists = a.hit.waists;
      origin = a.distanceMm;
    }
    if (a.distanceMm >= start) result.push(a);
    const b = samples[i + 1];
    if (!b || b.distanceMm <= start || a.distanceMm >= end || b.distanceMm <= a.distanceMm) continue;
    const left = Math.max(start, a.distanceMm);
    const right = Math.min(end, b.distanceMm);
    const count = Math.ceil((right - left) / spacing);
    for (let j = 0; j <= count; j++) {
      const distanceMm = j === count ? right : left + (right - left) * j / count;
      if (distanceMm <= a.distanceMm || distanceMm >= b.distanceMm) continue;
      const t = (distanceMm - a.distanceMm) / (b.distanceMm - a.distanceMm);
      const radius = (key, axis) => {
        if (envelope) return a[key] + t * (b[key] - a[key]);
        const w = waists[axis] ?? waists[0];
        return Math.hypot(w.waistUm, (distanceMm - origin + w.offsetMm) * w.divergenceMrad);
      };
      result.push({ distanceMm, tangentialUm: radius('tangentialUm', 0), sagittalUm: radius('sagittalUm', 1) });
    }
  }
  return result;
}

// A nearly horizontal drag selects a distance interval with automatic
// vertical limits. Dragging a box selects both axes, in either direction.
export function selectedRange(axes, drag) {
  const { x0, y0, x1, y1 } = drag;
  const { distance, radius } = axes;
  if (Math.abs(x1 - x0) < 5) return null;
  const start = distance(Math.min(x0, x1)), end = distance(Math.max(x0, x1));
  if (end - start < Math.max(1e-8, Math.abs(end) * 1e-12)) return null;
  if (Math.abs(y1 - y0) < 5) return { start, end };
  const low = radius(Math.max(y0, y1)), high = radius(Math.min(y0, y1));
  if (high - low < Math.max(1e-8, Math.abs(high) * 1e-12)) return null;
  return { start, end, low, high };
}

// Keep the span when crossing an edge. A null result restores the full plot.
function fitView(x, y, width, height, limits) {
  const w = Math.min(width, limits.end), h = Math.min(height, limits.high);
  if (w === limits.end && h === limits.high) return null;
  const start = Math.max(0, Math.min(x, limits.end - w));
  const low = Math.max(0, Math.min(y, limits.high - h));
  return { start, end: start + w, low, high: low + h };
}

export function panView(view, limits, dx, dy) {
  return fitView(view.start + dx, view.low + dy, view.end - view.start, view.high - view.low, limits);
}

// Scale about the pointer in physical units. Bound the smallest span so
// neighbouring tick indices remain distinct even after repeated wheel input.
export function zoomView(view, limits, x, y, factorX, factorY) {
  const w = view.end - view.start, h = view.high - view.low;
  const width = Math.max(w * factorX, Math.min(w, Math.max(1e-8, view.end * 1e-12)));
  const height = Math.max(h * factorY, Math.min(h, Math.max(1e-8, view.high * 1e-12)));
  return fitView(x + (view.start - x) * width / w, y + (view.low - y) * height / h, width, height, limits);
}

// The dashed lines stay at their exact path positions. Spread the numbers
// above neighbouring lines and reserve space for the selected hit in a crowd.
export function markerBadges(markers, left, right, pitch, selected) {
  const slots = [];
  for (const { index, x } of markers) {
    const prev = slots.at(-1);
    // Reserve the earliest possible slot without stretching a leader more
    // than two pitches. Nearby groups can share the space between them.
    const min = Math.max(prev ? prev.min + pitch : left, x - 2 * pitch);
    if (min > Math.min(right, x + 2 * pitch)) {
      if (index === selected && prev) Object.assign(prev, { index, x });
      continue;
    }
    slots.push({ index, x, min, center: Math.max(x, prev ? prev.center + pitch : left) });
  }
  // Balance each run around its lines, working back from the right edge.
  for (let i = slots.length - 1; i >= 0; i--) {
    const slot = slots[i];
    const max = i + 1 < slots.length ? slots[i + 1].center - pitch : right;
    slot.center = Math.max(slot.min, Math.min(max, (slot.center + slot.x) / 2));
  }
  return slots;
}
