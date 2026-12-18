/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// ribbon.js — gaussian beam ribbon mesh
import * as THREE from 'three';
import { beamSectionAxes, curveFaceOffset, GAUSSIAN_EXTENT } from './beam-frame.js?v=1.1.0';

const MAX_FLOAT32 = 3.4028234663852886e38;

function blendedGaussianMaterial() {
  return new THREE.ShaderMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute vec3 sectionCenter;
      attribute vec3 acrossX;
      attribute vec3 acrossY;
      attribute vec3 disk;
      attribute vec4 firstCut;
      attribute vec4 lastCut;
      varying vec4 cuts;
      varying float depth;
      varying vec2 radius;
      varying vec3 beamColor;

      void main() {
        // Project the two ellipse axes perpendicular to the line of sight
        // and beam direction. This keeps the falloff correct as the camera
        // orbits, even for an elliptical beam or a slanted interface.
        vec3 eye = normalize(cameraPosition - sectionCenter);
        vec2 lateral = vec2(dot(eye, acrossX), dot(eye, acrossY));
        float rate = length(lateral);
        vec2 side = rate > 1e-10 ? lateral / rate : vec2(1.0, 0.0);
        radius = vec2(dot(disk.xy, side), 0.0);
        depth = dot(disk.xy, vec2(-side.y, side.x));
        // A cut stores its inward normal and the vertex's distance to it.
        // Convert that distance to transverse beam radii along the sightline.
        cuts = vec4(dot(eye, firstCut.xyz), firstCut.w * rate,
                    dot(eye, lastCut.xyz), lastCut.w * rate);
        if (disk.z > 0.0) {
          // A free end seen head-on shows the whole transverse profile.
          vec3 axis = normalize(cross(acrossX, acrossY));
          float facing = abs(dot(eye, axis));
          // On the near half of the disk the sightline still crosses the
          // beam core. Round off the far half, or the full disk end-on.
          radius.y = mix(min(0.0, depth), depth, smoothstep(0.995, 1.0, facing)) * facing;
        }
        beamColor = color;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      } `,
    fragmentShader: `
      varying vec2 radius;
      varying vec3 beamColor;
      varying vec4 cuts;
      varying float depth;

      // Approximate the normal CDF at 2t for a profile exp(-2t²).
      float cumulative(float t) {
        t = clamp(t, -3.0, 3.0);
        return 1.0 / (1.0 + exp(-t * (3.19154 + 0.57084 * t * t)));
      }

      void clipAt(vec2 cut, inout float lo, inout float hi) {
        if (cut.x > 1e-6) lo = max(lo, depth - cut.y / cut.x);
        if (cut.x < -1e-6) hi = min(hi, depth - cut.y / cut.x);
      }

      void main() {
        float intensity = exp(-2.0 * dot(radius, radius));
        // A pixel can see through both media. Accumulate only the part
        // of this section's Gaussian between its two boundary planes.
        float lo = -3.0, hi = 3.0;
        clipAt(cuts.xy, lo, hi);
        clipAt(cuts.zw, lo, hi);
        intensity *= max(0.0, cumulative(hi) - cumulative(lo));
        gl_FragColor = vec4(beamColor, 0.9 * intensity);
        #include <colorspace_fragment>
      } `
  });
}

// The tracer places two coincident samples at each hit. Keep the two
// optical sections separate when their directions or interface frames
// differ. A pass-through detector does not break the section.
function assignSectionCuts(rings, points, dirs) {
  function inwardPlane(index, sign) {
    const ring = rings[index];
    if (!ring?.face || (ring.face.sphereRadius && !ring.face.reflective)) return null;
    const normal = ring.face.normal.clone();
    if (normal.dot(dirs[index]) * sign < 0) normal.negate();
    // At a curved reflector use the central tangent for the falloff.
    // Its vertices still meet on the actual spherical surface.
    // A fan of triangles spanning a convex rim can stick through the back
    // of an opaque coating. Only a transparent surface needs that view.
    if (!ring.face.opaque) ring.cutWinding = -sign;
    return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, ring.center);
  }
  let first = 0;
  for (let i = 0; i < rings.length; i++) {
    if (i < rings.length - 1) {
      if (points[i].distanceToSquared(points[i + 1]) >= 1e-20) continue;
      if (!rings[i]?.face && !rings[i + 1]?.face && dirs[i].dot(dirs[i + 1]) > 1 - 1e-12) continue;
    }
    const start = inwardPlane(first, 1), end = inwardPlane(i, -1);
    for (let j = first; j <= i; j++) {
      if (!rings[j]) continue;
      rings[j].firstCut = start;
      rings[j].lastCut = end;
    }
    first = i + 1;
  }
}

// Build a colored, cylindrical ribbon from centerline samples
export function buildRibbon(points, dirs, widths, amps, beamWidthScale=120, baseColor=0x58a6ff, radialSegments=16, faces,
    { capStart = true, capEnd = true, blend = false, gaussian = true } = {}){
  if (points.length < 2 || !amps.some(amp => amp > 0)) return null;

  const soft = blend && gaussian;
  const scale = beamWidthScale * (soft ? GAUSSIAN_EXTENT : 1);
  const disk = [], centers = [], acrossX = [], acrossY = [], firstCut = [], lastCut = [];
  const circle = Array.from({ length: radialSegments }, (_, j) => {
    const angle = j * 2 * Math.PI / radialSegments;
    return [Math.cos(angle), Math.sin(angle)];
  });
  
  // Pre-calculate the transverse cross-section vertices.
  const rings = [];
  for(let i=0; i<points.length; i++){
    const currentRing = [];
    const face = faces?.get(points[i]);
    const p = face?.point ?? points[i];
    const d = face?.dir ?? dirs[i];
    const width = face?.width ?? widths[i];
    const displayWidth = typeof width === 'number' ? Math.max(1e-6, width) : width;
    const { xAxis, yAxis } = beamSectionAxes(displayWidth, d, face?.normal);
    // Reflection reverses its winding as seen along the outgoing direction.
    const reflected = face && d.dot(face.normal) * dirs[i].dot(face.normal) < 0;
    if (reflected) yAxis.negate();

    // If magnification takes part of the footprint past the sphere's
    // silhouette, magnify the last complete ring instead of bending some
    // vertices around the sphere while leaving others on the tangent plane.
    let cutScale = scale;
    if (face?.sphereRadius && scale > 1) {
      const cos = Math.abs(d.dot(face.normal));
      const sin = Math.sqrt(Math.max(0, 1 - cos * cos));
      const limit = face.sphereRadius * cos / (1 + sin);
      const extent = Math.hypot(xAxis.length(), yAxis.length());
      cutScale = Math.min(scale, Math.max(1, limit / extent));
    }

    // Sample the circular or elliptical ring.
    let sag = 0;
    for(let j=0; j<radialSegments; j++){
      const [cosAngle, sinAngle] = circle[j];

      const offset = xAxis.clone().multiplyScalar(cosAngle * cutScale).addScaledVector(yAxis, sinAngle * cutScale);
      if (face?.sphereRadius) {
        curveFaceOffset(face, offset);
        if (cutScale !== scale) offset.multiplyScalar(scale / cutScale);
        sag = Math.max(sag, Math.abs(offset.dot(face.normal)));
      }
      currentRing.push(offset.add(p));
    }
    // Keep colors within the Float32 range even at high source intensities.
    const brightness = 0.06 + 0.94 * Math.min(amps[i] ** 2, MAX_FLOAT32);
    const ring = { vertices: currentRing, xAxis, yAxis, face, sag, center: p, brightness };
    if (soft) {
      // At a plane the two sides share a rim but use their own directions.
      // Curved cuts retain their common surface frame.
      const axis = face?.sphereRadius && !reflected ? d : dirs[i];
      ring.acrossX = new THREE.Vector3().crossVectors(axis, xAxis);
      ring.acrossY = new THREE.Vector3().crossVectors(axis, yAxis);
      // The reciprocal basis converts a view displacement to units of
      // the local Gaussian radii, also for oblique and elliptical sections.
      const area = beamWidthScale * ring.acrossX.dot(yAxis);
      if (area > 0) {
        ring.acrossX.divideScalar(area);
        ring.acrossY.divideScalar(area);
      }
      ring.end = (capStart && i === 0) || (capEnd && i === points.length - 1);
    }
    rings.push(ring);
  }

  // A transverse ring close to an oblique cut can protrude through the
  // interface, particularly at large display scales. Span it in one step.
  for (const [i, ring] of rings.entries()) {
    if (!ring?.face) continue;
    const { normal } = ring.face;
    for (const step of [-1, 1]) {
      for (let j = i + step; j > 0 && j < rings.length - 1; j += step) {
        const near = rings[j];
        if (!near || near.face || points[j].distanceToSquared(points[j + step]) < 1e-20) break;
        const gap = Math.abs(points[j].clone().sub(points[i]).dot(normal));
        if (gap > ring.sag + scale * Math.hypot(near.xAxis.dot(normal), near.yAxis.dot(normal))) break;
        rings[j] = null;
      }
    }
  }

  const base = new THREE.Color(baseColor);
  const verts = [], cols = [], indices = [];
  function addCut(values, plane, p) {
    if (plane) values.push(plane.normal.x, plane.normal.y, plane.normal.z, Math.max(0, plane.distanceToPoint(p)));
    else values.push(0, 0, 0, 0);
  }
  function addVertex(ring, j) {
    const p = ring.vertices[j] ?? ring.center;
    verts.push(p.x, p.y, p.z);
    cols.push(base.r * ring.brightness, base.g * ring.brightness, base.b * ring.brightness);
    if (!soft) return;
    const [x, y] = circle[j] ?? [0, 0];
    disk.push(x * GAUSSIAN_EXTENT, y * GAUSSIAN_EXTENT, Number(ring.end));
    centers.push(ring.center.x, ring.center.y, ring.center.z);
    acrossX.push(ring.acrossX.x, ring.acrossX.y, ring.acrossX.z);
    acrossY.push(ring.acrossY.x, ring.acrossY.y, ring.acrossY.z);
    addCut(firstCut, ring.firstCut, p);
    addCut(lastCut, ring.lastCut, p);
  }
  // Share the additional profile attributes between adjacent triangles.
  // For a capped ring, the vertex after the perimeter is the disk center.
  if (soft) {
    assignSectionCuts(rings, points, dirs);
    for (const ring of rings) {
      if (!ring) continue;
      ring.start = verts.length / 3;
      for (let j = 0; j < radialSegments; j++) addVertex(ring, j);
      if (ring.end) addVertex(ring, radialSegments);
      // Sightlines can enter a section through its oblique cut instead
      // of the side wall. Rasterize that boundary with the same integral.
      if (ring.cutWinding) {
        const a = ring.start;
        for (let b = a + 1; b < a + radialSegments - 1; b++) {
          if (ring.cutWinding > 0) indices.push(a, b, b + 1);
          else indices.push(a, b + 1, b);
        }
      }
    }
  }
  const corner = soft ? (ring, j) => indices.push(ring.start + j) : addVertex;

  // Build the cylindrical mesh by connecting the rings
  for(let i=0, next; i<points.length-1; i=next){
    next = i + 1;
    while (!rings[next]) next++;
    // The two coincident centre samples delimit consecutive optical segments.
    if (points[i].distanceToSquared(points[next]) < 1e-20) continue;
    const ring0 = rings[i], ring1 = rings[next];
    if (amps[i] === 0 && amps[next] === 0) continue;

    // A new incidence plane may rotate the transverse basis. Match the
    // closest angular indices so a basis flip cannot pinch the beam shut.
    let shift = 0;
    if (ring0.face || ring1.face) {
      const { xAxis: x0, yAxis: y0 } = ring0;
      const { xAxis: x1, yAxis: y1 } = ring1;
      const d = dirs[i];
      const dot = (a,b) => a.dot(b) - a.dot(d) * b.dot(d);
      const angle = Math.atan2(dot(x0,y1) - dot(y0,x1), dot(x0,x1) + dot(y0,y1));
      shift = radialSegments + Math.round(angle * radialSegments / (2 * Math.PI));
    }
    for(let j=0; j<radialSegments; j++){
      const k = (j + 1) % radialSegments;
      const u = (j + shift) % radialSegments, v = (u + 1) % radialSegments;
      corner(ring0, j); corner(ring0, k); corner(ring1, u);
      corner(ring0, k); corner(ring1, v); corner(ring1, u);
    }
    // From behind a transparent reflector we see the open end of the
    // incident tube. Close it once on the same rim as the reflected beam.
    if (!soft && ring1.face?.reflective && !ring1.face.opaque) cap(next, 1);
  }

  // Soft profiles use the indexed boundary integral at optical surfaces.
  // Their full transverse intensity disks are reserved for free ends.
  function cap(index, winding) {
    const ring = rings[index];
    for (let j = 0; j < radialSegments; j++) {
      const k = (j + winding + radialSegments) % radialSegments;
      corner(ring, radialSegments); corner(ring, j); corner(ring, k);
    }
  }
  if (capStart) cap(0, -1);
  if (capEnd) cap(points.length - 1, 1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts,3));
  geo.setAttribute('color',    new THREE.Float32BufferAttribute(cols,3));
  if (soft) {
    geo.setIndex(indices);
    geo.setAttribute('disk', new THREE.Float32BufferAttribute(disk, 3));
    geo.setAttribute('sectionCenter', new THREE.Float32BufferAttribute(centers, 3));
    geo.setAttribute('acrossX', new THREE.Float32BufferAttribute(acrossX, 3));
    geo.setAttribute('acrossY', new THREE.Float32BufferAttribute(acrossY, 3));
    geo.setAttribute('firstCut', new THREE.Float32BufferAttribute(firstCut, 4));
    geo.setAttribute('lastCut', new THREE.Float32BufferAttribute(lastCut, 4));
  }
  const material = soft ? blendedGaussianMaterial() : new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.9, side: THREE.FrontSide,
    blending: blend ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: !blend
  });
  const ribbon = new THREE.Mesh(geo, material);
  // Draw all wavelengths together, after transparent windows and before labels.
  ribbon.renderOrder = 1;
  // Keep the sampled centreline for placement without raycasting every triangle.
  ribbon.userData.beamPath = { points, widths, amps, scale: beamWidthScale };
  return ribbon;
}
