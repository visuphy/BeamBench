/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// shape-geometry.js — polygon helpers shared by the shape editor and the setup sketch.

export function pointInPolygon([x, y], points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i], [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Signed area (shoelace); the sign tells the winding in the points' own coordinate system. */
export function polygonArea(points) {
  let sum = 0;
  points.forEach(([x1, y1], i) => { const [x2, y2] = points[(i + 1) % points.length]; sum += x1 * y2 - x2 * y1; });
  return sum / 2;
}

/**
 * Interior angle (degrees) at every corner, the unit bisector pointing into the shape, and the shorter of the
 * two adjacent edge lengths. Corners within `straight`° of a straight line (e.g. the facets of a drawn curve) are skipped.
 */
export function cornerAngles(points, straight = 10) {
  if (points.length < 3) return [];
  const ccw = polygonArea(points) > 0;
  const corners = [];
  points.forEach((v, i) => {
    const a = points[(i + points.length - 1) % points.length], b = points[(i + 1) % points.length];
    const e1 = [a[0] - v[0], a[1] - v[1]], e2 = [b[0] - v[0], b[1] - v[1]];
    const l1 = Math.hypot(...e1), l2 = Math.hypot(...e2);
    if (l1 < 1e-12 || l2 < 1e-12) return;
    // Turning angle from the incoming edge (a → v) to the outgoing edge (v → b).
    const turn = Math.atan2(-e1[0] * e2[1] + e1[1] * e2[0], -e1[0] * e2[0] - e1[1] * e2[1]);
    const interior = 180 - (ccw ? 1 : -1) * turn * 180 / Math.PI;
    if (Math.abs(interior - 180) < straight) return;
    let bx = e1[0] / l1 + e2[0] / l2, by = e1[1] / l1 + e2[1] / l2;
    const length = Math.hypot(bx, by);
    if (length < 1e-12) return;
    bx /= length; by /= length;
    if (interior > 180) { bx = -bx; by = -by; }            // reflex corner: the inside lies the other way
    corners.push({ index: i, point: v, angle: interior, inward: [bx, by], toPrev: [e1[0] / l1, e1[1] / l1],
      toNext: [e2[0] / l2, e2[1] / l2], reach: Math.min(l1, l2) });
  });
  return corners;
}

/** "45°", "36.9°": one decimal only when needed. */
export function formatAngle(deg) {
  const rounded = Math.round(deg * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}°`;
}

/** SVG arc inside a corner, from the edge towards the previous point to the edge towards the next one. */
export function cornerArc(corner, radius) {
  const [vx, vy] = corner.point, [ax, ay] = corner.toPrev, [bx, by] = corner.toNext;
  const reflex = corner.angle > 180;
  const sweep = (ax * by - ay * bx > 0) !== reflex ? 1 : 0;
  return `M ${vx + ax * radius} ${vy + ay * radius} A ${radius} ${radius} 0 ${reflex ? 1 : 0} ${sweep} ${vx + bx * radius} ${vy + by * radius}`;
}
