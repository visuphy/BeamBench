/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as THREE from 'three';
import { beamSectionAxes, curveFaceOffset } from './beam-frame.js?v=1.1.0';

const EPS = 1e-9; // mm

// A tilted face cuts the two sides of the beam at different axial positions.
// Keep the cut itself in preference to any nearby transverse sample that
// would place an edge on the wrong side of the glass.
function outline(nodes, side) {
  const edge = [];
  for (const node of nodes) {
    const point = node[side];
    const { face } = node;
    if (face) {
      while (edge.length && edge.at(-1).z >= point.z - EPS && !edge.at(-1).face) edge.pop();
    }
    if (edge.length && edge.at(-1).z >= point.z - EPS) {
      if (face) return null;
      continue;
    }
    edge.push(point);
  }
  if (edge.length < 2 || edge[0].z > nodes[0].z + EPS || edge.at(-1).z < nodes.at(-1).z - EPS) return null;

  // Intersect successive parallel planes with this side of the ribbon.
  let i = 0;
  return z => {
    while (i + 2 < edge.length && edge[i + 1].z < z) i++;
    const a = edge[i], b = edge[i + 1];
    return THREE.MathUtils.lerp(a.h, b.h, (z - a.z) / (b.z - a.z));
  };
}

function sectionRun(path, samples, joins, start, end) {
  const { pts, dirs, widths } = path;
  const axis = dirs[start];
  const sag = new THREE.Vector3().crossVectors(axis, joins.values().next().value.normal).normalize();
  const tan = new THREE.Vector3().crossVectors(sag, axis);
  const nodes = [];
  for (let i = start; i <= end; i++) {
    const d = dirs[i];
    // Keep both measurement axes fixed to the first plane of incidence.
    // This also covers a decentered lens whose exit bends out of that plane.
    if (d.dot(axis) < 1e-6) return null;
    const face = joins.get(i);
    const { xAxis, yAxis } = beamSectionAxes(widths[i], d, face?.normal ?? axis);
    const delta = (face?.point ?? pts[i]).clone().sub(pts[start]).multiplyScalar(1000);
    const z = delta.dot(axis);
    // Find the two extremes of the projected ellipse along each plot axis.
    // Each edge meets the curved surface at its own axial position.
    const edges = direction => {
      const a = xAxis.dot(direction), b = yAxis.dot(direction);
      const length = Math.hypot(a, b) || 1;
      const offset = xAxis.clone().multiplyScalar(a / length).addScaledVector(yAxis, b / length);
      const h = delta.dot(direction);
      return [1, -1].map(sign => {
        const shift = curveFaceOffset(face, offset.clone().multiplyScalar(sign));
        return { z: z + shift.dot(axis) * 1000, h: h + shift.dot(direction) * 1000, face };
      });
    };
    const [right, left] = edges(tan), [upper, lower] = edges(sag);
    nodes.push({
      z, right, left, upper, lower, face, sample: samples[i],
      startZ: Math.min(z, right.z, left.z, upper.z, lower.z),
      endZ: Math.max(z, right.z, left.z, upper.z, lower.z),
      intensity: samples[face ? i + 1 : i].intensity
    });
    if (face) i++; // Both local radii project to the same footprint.
  }

  const right = outline(nodes, 'right'), left = outline(nodes, 'left');
  const upper = outline(nodes, 'upper'), lower = outline(nodes, 'lower');
  if (!right || !left || !upper || !lower) return null;
  const cuts = [];
  for (const node of nodes) {
    if (!node.face) continue;
    // Include each change in slope, even when the sagittal and tangential
    // edges cross at different positions within the shaded interval.
    cuts.push(node.left.z, node.right.z, node.upper.z, node.lower.z);
    for (let step = 1; step <= 4; step++) {
      cuts.push(THREE.MathUtils.lerp(node.z, node.startZ, step / 4),
                THREE.MathUtils.lerp(node.z, node.endZ, step / 4));
    }
  }
  cuts.sort((a,b) => a - b);

  const result = [];
  function measure(z, sample) {
    const tangentialUm = (right(z) - left(z)) * 500;
    const sagittalUm = (upper(z) - lower(z)) * 500;
    result.push({ ...sample, tangentialUm, sagittalUm, split: true });
  }
  let cut = 0;
  for (const [i, node] of nodes.entries()) {
    const { z, sample } = node;
    const prev = nodes[i - 1];
    while (cut < cuts.length && cuts[cut] < z - EPS) {
      const at = cuts[cut++];
      if (!prev || at <= prev.z + EPS || (cut > 1 && at - cuts[cut - 2] < EPS)) continue;
      const t = (at - prev.z) / (z - prev.z);
      measure(at, {
        distanceMm: THREE.MathUtils.lerp(prev.sample.distanceMm, sample.distanceMm, t),
        intensity: prev.intensity, event: ''
      });
    }
    measure(z, sample);
    if (node.face) {
      const next = nodes[i + 1];
      if (!prev || !next || z - prev.z < EPS || next.z - z < EPS) return null;
      const slope = (a,b) => (b.sample.distanceMm - a.sample.distanceMm) / (b.z - a.z);
      Object.assign(result.at(-1), {
        event: 'Face centre',
        startMm: sample.distanceMm + (node.startZ - z) * slope(prev, node),
        endMm: sample.distanceMm + (node.endZ - z) * slope(node, next)
      });
    }
  }
  return result;
}

// Keep local Gaussian radii in the trace. The optional envelope measures the
// half-span of the 1/e² outline in planes normal to the incoming axis of a run.
export function sectionEnvelope(path, samples, faces) {
  const result = [];
  let start = 0, changed = false;
  const joins = new Map();
  for (let i = 0; i < samples.length; i++) {
    if (i + 1 < samples.length) {
      const a = path.dirs[i], b = path.dirs[i + 1];
      if (a.distanceToSquared(b) < 1e-18) continue;
      const face = faces.get(path.pts[i]);
      // Grating orders share a 3D footprint but start separate caustic axes.
      if (face && !face.diffractive && face === faces.get(path.pts[i + 1]) && a.dot(face.normal) * b.dot(face.normal) > 0) {
        joins.set(i, face);
        continue;
      }
    }
    if (joins.size) {
      const section = sectionRun(path, samples, joins, start, i);
      if (!section) return null;
      for (const sample of section) result.push(sample);
      changed = true;
      joins.clear();
    } else {
      for (let j = start; j <= i; j++) result.push(samples[j]);
    }
    start = i + 1;
  }
  return changed ? { samples: result, axes: ['T', 'S'] } : null;
}
