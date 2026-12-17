/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// ribbon.js — gaussian beam ribbon mesh
import * as THREE from 'three';
import { beamSectionAxes, curveFaceOffset } from './beam-frame.js?v=1.1.0';

const MAX_FLOAT32 = 3.4028234663852886e38;

// Build a colored, cylindrical ribbon from centerline samples
export function buildRibbon(points, dirs, widths, amps, beamWidthScale=120, baseColor=0x58a6ff, radialSegments=16, faces){
  if (points.length < 2 || !amps.some(amp => amp > 0)) return null;

  const scale = beamWidthScale;
  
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
    if (face && d.dot(face.normal) * dirs[i].dot(face.normal) < 0) yAxis.negate();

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
      const angle = (j / radialSegments) * 2 * Math.PI;
      const cosAngle = Math.cos(angle);
      const sinAngle = Math.sin(angle);

      const offset = xAxis.clone().multiplyScalar(cosAngle * cutScale).addScaledVector(yAxis, sinAngle * cutScale);
      if (face?.sphereRadius) {
        curveFaceOffset(face, offset);
        if (cutScale !== scale) offset.multiplyScalar(scale / cutScale);
        sag = Math.max(sag, Math.abs(offset.dot(face.normal)));
      }
      currentRing.push(offset.add(p));
    }
    rings.push({ vertices: currentRing, xAxis, yAxis, face, sag });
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
  const verts = [], cols = [];
  const pushTri = (pA, pB, pC, aA, aB, aC) => {
    verts.push(pA.x,pA.y,pA.z, pB.x,pB.y,pB.z, pC.x,pC.y,pC.z);
    // Vertex colors use Float32 buffers even when simulated intensities are larger.
    const b = a => 0.06 + 0.94 * Math.min(a*a, MAX_FLOAT32);
    const bA=b(aA), bB=b(aB), bC=b(aC);
    cols.push(base.r*bA, base.g*bA, base.b*bA,
              base.r*bB, base.g*bB, base.b*bB,
              base.r*bC, base.g*bC, base.b*bC);
  };

  // Build the cylindrical mesh by connecting the rings
  for(let i=0, next; i<points.length-1; i=next){
    next = i + 1;
    while (!rings[next]) next++;
    // The two coincident centre samples delimit consecutive optical segments.
    if (rings[i].face && points[i].distanceToSquared(points[next]) < 1e-20) continue;
    const { vertices: ring0, xAxis: x0, yAxis: y0 } = rings[i];
    const { vertices: ring1, xAxis: x1, yAxis: y1 } = rings[next];
    const amp0 = amps[i];
    const amp1 = amps[next];
    if (amp0 === 0 && amp1 === 0) continue;

    // A new incidence plane may rotate the transverse basis. Match the
    // closest angular indices so a basis flip cannot pinch the beam shut.
    let shift = 0;
    if (rings[i].face || rings[next].face) {
      const d = dirs[i];
      const dot = (a,b) => a.dot(b) - a.dot(d) * b.dot(d);
      const angle = Math.atan2(dot(x0,y1) - dot(y0,x1), dot(x0,x1) + dot(y0,y1));
      shift = radialSegments + Math.round(angle * radialSegments / (2 * Math.PI));
    }
    for(let j=0; j<radialSegments; j++){
      // Get the 4 vertices that form the quad face on the cylinder's side
      const p0 = ring0[j];
      const p1 = ring0[(j + 1) % radialSegments]; // Wrap around for the last segment
      const p2 = ring1[(j + shift) % radialSegments];
      const p3 = ring1[(j + 1 + shift) % radialSegments];

      // Create two triangles for the quad face, ensuring correct winding order
      // so the normals point outwards.
      pushTri(p0, p1, p2, amp0, amp0, amp1);
      pushTri(p1, p3, p2, amp0, amp1, amp1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts,3));
  geo.setAttribute('color',    new THREE.Float32BufferAttribute(cols,3));
  geo.computeVertexNormals();

  const ribbon = new THREE.Mesh(
    geo,
    new THREE.MeshBasicMaterial({ vertexColors:true, transparent:true, opacity:0.9, side:THREE.FrontSide })
  );
  // Keep the sampled centreline for placement without raycasting every triangle.
  ribbon.userData.beamPath = { points, widths, amps, scale };
  return ribbon;
}
