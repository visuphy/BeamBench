// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { pointInPolygon } from './shape-geometry.js?v=1.1.0';

// Shape coordinates are [along, across] in nominal metres, before the
// element transform. Reject corners and poorly supported changes of slope.
function vertexCurvature(a, b, c) {
  const x = b[0] - a[0], y = b[1] - a[1], u = c[0] - b[0], v = c[1] - b[1];
  const l = Math.hypot(x, y), r = Math.hypot(u, v);
  if (!l || !r || Math.max(l, r) > 3 * Math.min(l, r)) return 0;
  if (x * u + y * v < Math.cos(Math.PI / 9) * l * r) return 0;
  return 2 * (x * v - y * u) / (l * r * Math.hypot(x + u, y + v));
}

// A complete, regularly sampled circle has one centre and radius. This
// also recognises the 72-point preset in older files rounded to 0.01 mm.
function wholeCircle(points, turns) {
  const n = points.length;
  if (n < 20 || !turns.every(k => k * turns[0] > 0)) return null;
  const x = points.reduce((s, p) => s + p[0], 0) / n;
  const y = points.reduce((s, p) => s + p[1], 0) / n;
  const distances = points.map(([a, b]) => Math.hypot(a - x, b - y));
  const tolerance = n === 72 ? 0.0015 : 1e-6;
  const r = distances[0];
  if (!distances.every(d => Math.abs(d - r) <= tolerance * r)) return null;
  return { x, y, r };
}

// The editor rounds coordinates to 0.01 mm. On a circular run, three
// neighbouring points amplify that rounding into large power errors.
// Fit through the endpoints and middle, keeping the corners fixed. Accept
// the fit only when the other samples agree within the rounding error.
function fitCircularRuns(points, turns) {
  const n = points.length, arcs = [];
  for (let i = 0; i < n; i++) {
    if (turns[i] || !turns[(i + 1) % n]) continue;
    const turn = turns[(i + 1) % n];
    let end = i + 2;
    while (turns[end % n] * turn > 0) end++;
    if (turns[end % n] || end - i < 4 || end === i + n) continue;
    const [x, y] = points[i];
    const [mx, my] = points[Math.floor((i + end) / 2) % n], [ex, ey] = points[end % n];
    const a = mx - x, b = my - y, c = ex - x, d = ey - y;
    const det = 2 * (a * d - b * c);
    if (!det) continue;
    const u = ((a*a + b*b) * d - (c*c + d*d) * b) / det;
    const v = ((c*c + d*d) * a - (a*a + b*b) * c) / det;
    const arc = { x: x + u, y: y + v, r: Math.hypot(u, v) };
    const tolerance = Math.min(7.1e-6, arc.r * 0.0015, Math.hypot(a, b) * 0.01);
    const project = ([px, py]) => {
      const dx = px - arc.x, dy = py - arc.y, r = Math.hypot(dx, dy);
      if (Math.abs(r - arc.r) > tolerance) return null;
      return [arc.x + dx * arc.r / r, arc.y + dy * arc.r / r];
    };
    const adjusted = Array.from({ length: end - i - 1 }, (_, j) => project(points[(i + j + 1) % n]));
    if (adjusted.includes(null)) continue;
    adjusted.forEach((p, j) => { points[(i + j + 1) % n] = p; });
    for (let j = i; j < end; j++) arcs[j % n] = arc;
  }
  return arcs;
}

// For variable curvature, interpolate between smoothly turning vertices
// with consistent signed curvature. A lone bend cannot round a polygon.
export function curvedOutline(points) {
  const n = points.length;
  if (n < 5) return null;
  const turns = points.map((p, i) => vertexCurvature(points[(i+n-1)%n], p, points[(i+1)%n]));
  const circle = wholeCircle(points, turns);
  if (circle) return { circle, renderPoints: sampleArc(circle, 0, 2 * Math.PI) };
  points = points.slice();
  const arcs = fitCircularRuns(points, turns);
  const edges = points.map(([x, y], i) => {
    const j = (i + 1) % n;
    const dx = points[j][0] - x, dy = points[j][1] - y;
    const length = Math.hypot(dx, dy);
    const edge = { x, y, dx, dy, arc: arcs[i] };
    if (edge.arc) return edge;
    const a = turns[i], b = turns[j];
    if (a * b <= 0 || Math.abs(a - b) > 0.35 * Math.abs(a + b)) return edge;
    const k = (a + b) / 2;
    if (Math.abs(k) * length < 1e-5 || Math.abs(k) * length > 0.55) return edge;
    const r = 1 / Math.abs(k);
    const h = Math.sign(k) * Math.sqrt(r * r - length * length / 4) / length;
    edge.arc = { x: x + dx / 2 - h * dy, y: y + dy / 2 + h * dx, r };
    return edge;
  });
  if (!edges.some(e => e.arc)) return null;
  const renderPoints = edges.flatMap(({ x, y, dx, dy, arc }) => {
    if (!arc) return [[x, y]];
    const u = x - arc.x, v = y - arc.y;
    const angle = Math.atan2(u * dy - v * dx, u * (u + dx) + v * (v + dy));
    return sampleArc(arc, Math.atan2(v, u), angle);
  });
  return { edges, points, renderPoints };
}

// Tessellate for the mesh and sketch only. Keep the editable points intact.
function sampleArc({ x, y, r }, start, angle) {
  const count = Math.max(1, Math.ceil(Math.abs(angle) / (Math.PI / 90)));
  return Array.from({ length: count }, (_, i) => {
    const a = start + i * angle / count;
    return [x + r * Math.cos(a), y + r * Math.sin(a)];
  });
}

// A point between an arc and its chord lies on the opposite side of the
// outline from the polygon test. Use the same boundary for launches and caps.
export function insideOutline(outline, x, y) {
  const c = outline.circle;
  if (c) return Math.hypot(x - c.x, y - c.y) < c.r;
  let inside = pointInPolygon([x, y], outline.points);
  for (const { x: a, y: b, dx, dy, arc } of outline.edges) {
    if (!arc || Math.hypot(x - arc.x, y - arc.y) >= arc.r) continue;
    const side = (u, v) => dx * (v - b) - dy * (u - a);
    if (side(x, y) * side(arc.x, arc.y) < 0) inside = !inside;
  }
  return inside;
}

// Test a radial vector against the minor arc subtended by the chord.
export function onMinorArc(edge, u, v) {
  const { x, y, dx, dy, arc } = edge;
  const mx = x + dx / 2 - arc.x, my = y + dy / 2 - arc.y;
  return mx * u + my * v >= mx * mx + my * my - 1e-12 * arc.r ** 2;
}

// Intersect the actual outline in local coordinates. Using polygon hits
// with corrected normals would re-hit the same chord after refraction.
export function curvedPrism(el, inverse) {
  const { mesh, outline } = el;
  const half = el.props.thickness / 2;
  const linear = new THREE.Matrix3().setFromMatrix4(inverse).multiplyScalar(2);
  const target = new THREE.Object3D();
  target.raycast = ({ ray, near, far }, hits) => {
    const p = ray.origin.clone().applyMatrix4(inverse).multiplyScalar(2);
    // Keep the direction unnormalised so t stays a world distance.
    const d = ray.direction.clone().applyMatrix3(linear);
    const emit = (t, normal, radius) => {
      hits.push({ object: mesh, distance: t, point: ray.at(t, new THREE.Vector3()), face: { normal }, radius });
    };
    if (d.y) {
      for (const sign of [-1, 1]) {
        const t = (sign * half - p.y) / d.y;
        if (t >= near && t <= far && insideOutline(outline, p.z + t * d.z, p.x + t * d.x)) {
          emit(t, new THREE.Vector3(0, sign, 0));
        }
      }
    }
    const a = d.z * d.z + d.x * d.x;
    if (!a) return;
    const onSide = t => t >= near && t <= far && Math.abs(p.y + d.y * t) <= half;
    const intersectArc = (circle, edge) => {
      const x = p.z - circle.x, y = p.x - circle.y;
      const cross = x * d.x - y * d.z;
      const disc = a * circle.r ** 2 - cross * cross;
      if (disc <= 0) return; // A tangent touches the glass without crossing it.
      const centre = -(x * d.z + y * d.x) / a;
      const delta = Math.sqrt(disc) / a;
      for (const t of [centre - delta, centre + delta]) {
        if (!onSide(t)) continue;
        const u = x + d.z * t, v = y + d.x * t;
        if (edge && !onMinorArc(edge, u, v)) continue;
        emit(t, new THREE.Vector3(v, 0, u).normalize(), circle.r);
      }
    };
    if (outline.circle) return intersectArc(outline.circle);
    for (const edge of outline.edges) {
      if (edge.arc) {
        intersectArc(edge.arc, edge);
        continue;
      }
      const { x, y, dx, dy } = edge;
      const det = d.z * dy - d.x * dx;
      if (!det) continue;
      const t = ((x - p.z) * dy - (y - p.x) * dx) / det;
      if (!onSide(t)) continue;
      const s = ((x - p.z) * d.x - (y - p.x) * d.z) / det;
      if (s >= -1e-10 && s <= 1 + 1e-10) emit(t, new THREE.Vector3(dx, 0, -dy).normalize());
    }
  };
  return target;
}

// Local curvature transforms with the square of the tangent stretch
// divided by the normal stretch. A stretched circle becomes an ellipse.
export function cylinderAtHit(hit, normal, incoming) {
  if (!hit.radius) return null;
  const world = new THREE.Matrix3().setFromMatrix4(hit.object.matrixWorld).multiplyScalar(0.5);
  const radial = hit.face.normal;
  const axis = new THREE.Vector3(0, 1, 0).applyMatrix3(world).normalize();
  const tangent = new THREE.Vector3(radial.z, 0, -radial.x).applyMatrix3(world);
  tangent.addScaledVector(axis, -tangent.dot(axis));
  const stretch = normal.dot(radial.clone().applyMatrix3(world));
  const radius = hit.radius * tangent.lengthSq() / stretch;
  if (!(radius > 0) || !Number.isFinite(radius)) return null;
  const cosine = incoming.dot(normal);
  return { axis, radius: cosine < 0 ? radius : -radius, cosI: Math.abs(cosine) };
}
