/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import * as THREE from 'three';

// Both views draw the Gaussian tails down to about 0.6% of peak intensity.
// The physical 1/e² radius and the display magnification stay independent.
export const GAUSSIAN_EXTENT = 1.6;

const BASIS_EPS = 1e-12;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_X = new THREE.Vector3(1, 0, 0);
const WORLD_Z = new THREE.Vector3(0, 0, 1);

export function buildTransverseBasis(dir, preferredUp = WORLD_UP){
  const k = dir.clone();
  if (!Number.isFinite(k.lengthSq()) || k.lengthSq() < BASIS_EPS) k.set(0, 0, 1);
  k.normalize();

  let u = null;
  for (const ref of [preferredUp, WORLD_X, WORLD_Z]) {
    const candidate = ref.clone().sub(k.clone().multiplyScalar(ref.dot(k)));
    if (candidate.lengthSq() > BASIS_EPS) {
      u = candidate.normalize();
      break;
    }
  }

  if (!u) {
    const fallback = (Math.abs(k.x) < 0.9 ? WORLD_X : WORLD_Z);
    u = fallback.clone().sub(k.clone().multiplyScalar(fallback.dot(k))).normalize();
  }

  const v = new THREE.Vector3().crossVectors(u, k).normalize();
  return { k, u, v };
}

// Map a unit circle to the beam's 1/e² ellipse, then project its two
// generating vectors along the beam onto the requested section plane.
export function beamSectionAxes(width, dir, normal) {
  const { u, v } = buildTransverseBasis(dir, width.up);
  let xAxis, yAxis;
  if (typeof width === 'number') {
    xAxis = v.multiplyScalar(width);
    yAxis = u.multiplyScalar(width);
  } else {
    // Positive square root of the transverse width matrix.
    const { xx, xy, yy } = width;
    const root = Math.sqrt(Math.max(0, xx * yy - xy * xy));
    const factor = 1 / (Math.sqrt(xx + yy + 2 * root) || 1);
    xAxis = v.clone().multiplyScalar((xx + root) * factor).addScaledVector(u, xy * factor);
    yAxis = u.clone().multiplyScalar((yy + root) * factor).addScaledVector(v, xy * factor);
  }
  if (normal) {
    const cosine = dir.dot(normal);
    xAxis.addScaledVector(dir, -xAxis.dot(normal) / cosine);
    yAxis.addScaledVector(dir, -yAxis.dot(normal) / cosine);
  }
  return { xAxis, yAxis };
}

// Starting on the tangent plane, move the beam edge along the incident
// direction to the spherical cap. The near root vanishes at the central hit.
// Both the 3D ribbon and the caustic section use this same surface cut.
export function curveFaceOffset(face, offset) {
  if (!face?.sphereRadius) return offset;
  const { dir, normal, sphereRadius } = face;
  const axial = sphereRadius * dir.dot(normal);
  const b = axial + dir.dot(offset);
  const c = offset.lengthSq();
  const disc = b * b - c;
  // An exaggerated display width can miss the sphere entirely. Continue
  // the tangent plane there instead of wrapping onto the opposite cap.
  if (disc <= 0 || b * axial <= 0) return offset;
  return offset.addScaledVector(dir, -c / (b + Math.sign(b) * Math.sqrt(disc)));
}

// Project a transverse 1/e² radius ellipse onto a plane with orthonormal
// axes ex and ey. The determinant gives the squared product of the radii.
export function projectBeamEllipse(width, direction, normal, ex, ey) {
  const cosine = normal.dot(direction);
  if (!cosine) return null;
  const circular = typeof width === 'number';
  const xx = circular ? width * width : width.xx;
  const xy = circular ? 0 : width.xy;
  const yy = circular ? xx : width.yy;
  const { v, u } = buildTransverseBasis(direction, circular ? WORLD_UP : width.up);
  v.addScaledVector(direction, -v.dot(normal) / cosine);
  u.addScaledVector(direction, -u.dot(normal) / cosine);
  const vx = v.dot(ex), vy = v.dot(ey), ux = u.dot(ex), uy = u.dot(ey);
  return {
    xx: xx * vx * vx + 2 * xy * vx * ux + yy * ux * ux,
    xy: xx * vx * vy + xy * (vx * uy + ux * vy) + yy * ux * uy,
    yy: xx * vy * vy + 2 * xy * vy * uy + yy * uy * uy,
    det: Math.max(0, xx * yy - xy * xy) / (cosine * cosine)
  };
}
