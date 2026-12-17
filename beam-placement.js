// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import { buildTransverseBasis } from './beam-frame.js?v=1.1.0';
import { onMinorArc } from './curved-outline.js?v=1.1.0';

// Radius of a circular or elliptical beam in the direction of a transverse offset.
function radiusAlong(width, dir, offset) {
  if (typeof width === 'number') return width;
  const { u, v } = buildTransverseBasis(dir, width.up);
  const x = offset.dot(v), y = offset.dot(u);
  const { xx, xy, yy } = width;
  const denominator = yy * x * x - 2 * xy * x * y + xx * y * y;
  return denominator > 0 ? Math.sqrt(Math.max(0, xx * yy - xy * xy) * (x * x + y * y) / denominator) : 0;
}

// A drawn prism can have a sloping entrance face. Find the face normal
// nearest local +Z whose perpendicular through the centre lands on that face.
function entranceAngle({ props, outline }) {
  const points = outline?.points ?? props.points;
  let best = Math.PI;
  const consider = (z, x) => {
    const angle = Math.atan2(-x, -z);
    if (Math.abs(angle) < Math.abs(best)) best = angle;
  };
  for (let i = 0; i < points.length; i++) {
    const edge = outline?.edges?.[i];
    const arc = outline?.circle ?? edge?.arc;
    if (arc) {
      // The normal to an arc must pass through its centre of curvature.
      const { x: z, y: x, r } = arc;
      const d = Math.hypot(z, x);
      if (d < 1e-12) {
        if (!edge || onMinorArc(edge, -r, 0)) return 0;
        consider(edge.x + edge.dx / 2, edge.y + edge.dy / 2);
      } else {
        for (const sign of [-1, 1]) {
          const u = sign * r * z / d, v = sign * r * x / d;
          if (!edge || onMinorArc(edge, u, v)) consider(z + u, x + v);
        }
      }
      if (!edge) break;
      continue;
    }
    const [z, x] = points[i], [z2, x2] = points[(i + 1) % points.length];
    const dz = z2 - z, dx = x2 - x;
    const t = -(x * dx + z * dz) / (dx * dx + dz * dz);
    if (!(t >= 0 && t <= 1)) continue;
    consider(z + t * dz, x + t * dx);
  }
  return best === Math.PI ? 0 : best;
}

/** One-time placement against the finite beam sections visible before this drop. */
export function alignDroppedElement(el, ribbons, pointerRay) {
  const { mesh } = el;
  const { width, height } = mesh.geometry.parameters;
  const halfX = width * Math.abs(mesh.scale.x) / 2;
  const halfY = height * Math.abs(mesh.scale.y) / 2;
  const dir = new THREE.Vector3(), delta = new THREE.Vector3();
  const point = new THREE.Vector3(), offset = new THREE.Vector3();
  let best = null;

  for (const ribbon of ribbons) {
    const { points, widths, amps, scale } = ribbon.userData.beamPath;
    for (let i = 1; i < points.length; i++) {
      const start = points[i - 1], end = points[i];
      const length = dir.subVectors(end, start).length();
      if (length < 1e-10) continue; // incoming and outgoing samples share the hit point
      dir.divideScalar(length);
      const consider = (distance, onScreen) => {
        if (distance < -1e-10 || distance > length + 1e-10) return;
        point.copy(start).addScaledVector(dir, THREE.MathUtils.clamp(distance, 0, length));
        if (onScreen) pointerRay.closestPointToPoint(point, offset).sub(point);
        else offset.subVectors(mesh.position, point);
        const distanceSq = offset.lengthSq();
        // A direct pointer hit on an elevated beam takes precedence over the
        // table behind it. At a crossing prefer the strongest equally close beam.
        if (best && !onScreen && best.onScreen) return;
        if (best && onScreen === best.onScreen && (distanceSq > best.distanceSq + 1e-18 ||
            (Math.abs(distanceSq - best.distanceSq) <= 1e-18 && amps[i] <= best.amplitude))) return;

        if (!onScreen) {
          // Test the footprint the optic will have when perpendicular to this path.
          const { u, v } = buildTransverseBasis(dir);
          offset.addScaledVector(v, -THREE.MathUtils.clamp(offset.dot(v), -halfX, halfX));
          offset.addScaledVector(u, -THREE.MathUtils.clamp(offset.dot(u), -halfY, halfY));
        }
        if (offset.lengthSq() > 1e-22) {
          const radius = THREE.MathUtils.lerp(radiusAlong(widths[i - 1], dir, offset),
            radiusAlong(widths[i], dir, offset), distance / length);
          if (offset.length() > scale * radius) return;
        }
        best = { point: point.clone(), dir: dir.clone(), distanceSq, amplitude: amps[i], onScreen };
      };

      consider(delta.subVectors(mesh.position, start).dot(dir), false);
      if (pointerRay && (Math.abs(start.y) > 1e-9 || Math.abs(end.y) > 1e-9)) {
        // Closest point between the camera ray and the beam axis, restricted
        // to this section so a drop cannot snap past a blocker or a bend.
        const cosine = dir.dot(pointerRay.direction);
        delta.subVectors(pointerRay.origin, start);
        if (1 - cosine * cosine > 1e-12) {
          consider((delta.dot(dir) - cosine * delta.dot(pointerRay.direction)) / (1 - cosine * cosine), true);
        }
      }
    }
  }

  if (!best) return false;
  const { x, y, z } = best.dir;
  mesh.position.copy(best.point);
  mesh.rotation.set(-Math.atan2(y, Math.hypot(x, z)), Math.atan2(x, z), 0, 'YXZ');
  if (el.type === 'customShape') mesh.rotateY(-entranceAngle(el));
  mesh.updateMatrixWorld(true);
  return true;
}
