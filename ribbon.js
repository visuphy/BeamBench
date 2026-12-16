/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// ribbon.js — gaussian beam ribbon mesh
import * as THREE from 'three';
import { buildTransverseBasis } from './beam-frame.js?v=1.1.0';

const MAX_FLOAT32 = 3.4028234663852886e38;

// Build a colored, cylindrical ribbon from centerline samples
export function buildRibbon(points, dirs, widths, amps, beamWidthScale=120, baseColor=0x58a6ff, radialSegments=16){
  if (points.length < 2 || !amps.some(amp => amp > 0)) return null;

  const scale = beamWidthScale;
  
  // Pre-calculate the transverse cross-section vertices.
  const rings = [];
  for(let i=0; i<points.length; i++){
    const currentRing = [];
    const p = points[i];
    const d = dirs[i].clone().normalize();
    const width = widths[i];
    let xAxis, yAxis;
    if (typeof width === 'number') {
      const radius = Math.max(1e-6, width);
      xAxis = new THREE.Vector3(-d.z, 0, d.x).normalize().multiplyScalar(radius);
      yAxis = new THREE.Vector3().crossVectors(d, xAxis);
    } else {
      const { u, v } = buildTransverseBasis(d, width.up);
      const { xx, xy, yy } = width;
      // The positive square root maps the unit circle to the intensity ellipse.
      const root = Math.sqrt(Math.max(0, xx * yy - xy * xy));
      const factor = 1 / (Math.sqrt(xx + yy + 2 * root) || 1);
      xAxis = v.clone().multiplyScalar((xx + root) * factor).addScaledVector(u, xy * factor);
      yAxis = u.clone().multiplyScalar((yy + root) * factor).addScaledVector(v, xy * factor);
    }

    // Sample the circular or elliptical ring.
    for(let j=0; j<radialSegments; j++){
      const angle = (j / radialSegments) * 2 * Math.PI;
      const cosAngle = Math.cos(angle);
      const sinAngle = Math.sin(angle);

      const vertex = p.clone().addScaledVector(xAxis, cosAngle * scale).addScaledVector(yAxis, sinAngle * scale);
      currentRing.push(vertex);
    }
    rings.push(currentRing);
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
  for(let i=0; i<points.length-1; i++){
    const ring0 = rings[i];
    const ring1 = rings[i+1];
    const amp0 = amps[i];
    const amp1 = amps[i+1];
    if (amp0 === 0 && amp1 === 0) continue;

    for(let j=0; j<radialSegments; j++){
      // Get the 4 vertices that form the quad face on the cylinder's side
      const p0 = ring0[j];
      const p1 = ring0[(j + 1) % radialSegments]; // Wrap around for the last segment
      const p2 = ring1[j];
      const p3 = ring1[(j + 1) % radialSegments];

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
