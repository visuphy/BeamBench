/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// elements.js — Three.js optics elements, labels, and helpers
import * as THREE from 'three';
import { Complex, Rtheta, MWaveplate, MPol, jNorm, abcd, refractQ } from './optics.js?v=1.1.0';
import { buildTransverseBasis } from './beam-frame.js?v=1.1.0';
import { curvedOutline } from './curved-outline.js?v=1.1.0';
import { renderLabel, LABEL_ACCENTS } from './label-sprite.js?v=1.1.0';
import { SELLMEIER_MATERIALS, CUSTOM_SELLMEIER, DEFAULT_CUSTOM_SELLMEIER } from './dispersion.js?v=1.1.0';

let ELEMENT_ID = 1;

// Shared materials
const commonSide = THREE.DoubleSide;
// The diagonal hatching also identifies a mirror seen edge-on in top view.
const matMirrorSide = new THREE.ShaderMaterial({
  side: commonSide, extensions: { derivatives: true },
  vertexShader: `
    varying vec3 localMm;
    varying vec3 wallNormal;
    void main() {
      localMm = position * 1000.0;
      wallNormal = normalMatrix * normal;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    varying vec3 localMm;
    varying vec3 wallNormal;
    void main() {
      float s = dot(localMm, vec3(1.0, 1.0, 0.84)) / 0.82;
      float pixel = fwidth(s);
      float hatch = 1.0 - smoothstep(0.035, 0.09 + pixel * 0.5, abs(fract(s) - 0.5));
      hatch *= 1.0 - smoothstep(0.15, 0.55, pixel);
      float shine = abs(dot(normalize(wallNormal), vec3(0.36, 0.76, 0.54)));
      vec3 steel = mix(vec3(0.012, 0.024, 0.05), vec3(0.13, 0.21, 0.30), shine * shine);
      gl_FragColor = vec4(mix(steel, vec3(0.5, 0.74, 0.9), 0.45 * hatch), 1.0);
      #include <colorspace_fragment>
    }`
});
const mirrorEdge = new THREE.LineBasicMaterial({ color: 0xc4e4ff });
const matBlock   = new THREE.MeshStandardMaterial({ color:0x444b5a, metalness:0.2, roughness:0.6, side: THREE.DoubleSide });
const matIris    = new THREE.MeshStandardMaterial({ color:0x778596, metalness:0.35, roughness:0.5 });
const matSubstrate = new THREE.MeshStandardMaterial({
  color: 0x9bd8ff, metalness: 0.05, roughness: 0.15, transparent: true, opacity: 0.3, depthWrite: false, side: commonSide
});

// Thin optics have transparent working faces and a solid, color-coded rim.
function windowMaterials(color, { opacity = 0.16, rimColor = color, edgeColor = color } = {}) {
  const face = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: commonSide });
  const rim = new THREE.MeshStandardMaterial({ color: rimColor, metalness: 0.12, roughness: 0.5, side: commonSide });
  const edge = new THREE.LineBasicMaterial({ color: edgeColor });
  // BoxGeometry groups its faces by axis in pairs, X, Y, then Z.
  return { material: [rim, rim, rim, rim, face, face], edge };
}
const lensWindow = windowMaterials(0x9bd8ff);
const polarizerWindow = windowMaterials(0x91f5c0);
const waveplateWindow = windowMaterials(0xffbf89);
const faradayWindow = windowMaterials(0xe6adff);
const splitterWindow = windowMaterials(0xa6b8ff);
const gratingWindow = windowMaterials(0xc29dff);
const meterWindow = windowMaterials(0xffdb82, { opacity: 0.1, rimColor: 0xffce6b, edgeColor: 0xffdf8f });

function addOutline(mesh, material, angle = 1) {
  // EdgesGeometry rounds coordinates to four decimals. Work in mm so it
  // doesn't merge adjacent samples along the rim of a small curved lens.
  const mm = new THREE.BufferGeometry();
  mm.setAttribute('position', mesh.geometry.getAttribute('position').clone());
  mm.setIndex(mesh.geometry.index);
  mm.scale(1000, 1000, 1000);
  const outline = new THREE.LineSegments(new THREE.EdgesGeometry(mm, angle), material);
  outline.scale.setScalar(0.001);
  outline.userData.isVisualOnly = true;
  outline.raycast = () => {};
  mesh.add(outline);
  return outline;
}

function makePanel(w, h, { material, edge } = {}) {
  const visualThickness = 0.0004;
  const collisionThickness = 1e-6;
  const group = new THREE.Group();
  
  // Thick lenses and mirrors build their own surfaces in this group.
  if (material) {
    const visualMesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, visualThickness), material);
    visualMesh.userData.isVisualOnly = true;
    if (edge) addOutline(visualMesh, edge);
    group.add(visualMesh);
  }
  
  // Collision mesh (thin, invisible, for ray tracing)
  const collisionGeometry = new THREE.BoxGeometry(w, h, collisionThickness);
  const collisionMesh = new THREE.Mesh(
    collisionGeometry,
    new THREE.MeshBasicMaterial({ visible: false })
  );
  collisionMesh.userData.isCollisionMesh = true;
  
  // Return the collision mesh but keep the visual as a child
  collisionMesh.add(group);
  return collisionMesh;
}
// --- helpers: plano-spherical visual geometry ---
function _buildSphericalPatchGeometry(worldW, worldH, R, segs = 96) {
  // worldW/worldH are the *actual* visible size in meters (base size × scale).
  const sgn = (R >= 0 ? 1 : -1);
  const Ra  = Math.abs(R);

  if (!Number.isFinite(Ra) || Ra < 1e-9) {
    // fallback to flat plane if R is not valid
    return new THREE.PlaneGeometry(worldW, worldH, segs, segs);
  }

  const gx = segs, gy = segs;
  const vx = (gx + 1), vy = (gy + 1);
  const positions = new Float32Array(vx * vy * 3);
  const normals   = new Float32Array(vx * vy * 3);
  const uvs       = new Float32Array(vx * vy * 2);

  const halfW = worldW * 0.5, halfH = worldH * 0.5;

  let ip = 0, iu = 0;
  for (let j = 0; j <= gy; j++) {
    const ty = j / gy, y = THREE.MathUtils.lerp(-halfH, halfH, ty);
    for (let k = 0; k <= gx; k++) {
      const tx = k / gx, x = THREE.MathUtils.lerp(-halfW, halfW, tx);
      const r2 = x*x + y*y;
      const inside = r2 <= Ra*Ra + 1e-12;

      // sagitta on the sphere; if outside, place it *on the rim* (projection),
      // so edge is circular even when the grid is rectangular.
      let px = x, py = y, pz = 0;
      if (inside) {
        pz = sgn * (Ra - Math.sqrt(Math.max(0, Ra*Ra - r2)));
      } else {
        // project to rim: scale (x,y) to length R
        const invLen = 1.0 / Math.max(1e-12, Math.hypot(x, y));
        px = x * Ra * invLen;
        py = y * Ra * invLen;
        pz = sgn * Ra; // rim z at hemisphere boundary
      }

      positions[ip+0] = px;
      positions[ip+1] = py;
      positions[ip+2] = pz;

      // normal from sphere center (0,0,sgn*R) to point
      let nx = px, ny = py, nz = (pz - sgn*Ra);
      const inv = 1.0 / Math.max(1e-12, Math.hypot(nx, ny, nz));
      normals[ip+0] = nx * inv;
      normals[ip+1] = ny * inv;
      normals[ip+2] = nz * inv;

      uvs[iu+0] = tx; uvs[iu+1] = ty;
      ip += 3; iu += 2;
    }
  }

  // indices — add a cell's two triangles only if the *cell center* is inside the circle
  const idx = [];
  for (let j = 0; j < gy; j++) {
    for (let k = 0; k < gx; k++) {
      const a = j * (gx+1) + k;
      const b = a + 1;
      const c = a + (gx+1);
      const d = c + 1;

      // cell center (average of its four corners)
      const cx = 0.25 * (positions[3*a] + positions[3*b] + positions[3*c] + positions[3*d]);
      const cy = 0.25 * (positions[3*a+1] + positions[3*b+1] + positions[3*c+1] + positions[3*d+1]);
      if ((cx*cx + cy*cy) <= Ra*Ra + 1e-9) {
        idx.push(a, c, b, b, c, d);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('normal',   new THREE.BufferAttribute(normals, 3));
  geom.setAttribute('uv',       new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(idx);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function _geometryZRange(geom){
  const pos = geom?.getAttribute?.('position');
  if (!pos) return { min: 0, max: 0 };
  const arr = pos.array;
  let zMin = Infinity;
  let zMax = -Infinity;
  for (let i = 2; i < arr.length; i += 3) {
    const z = arr[i];
    if (z < zMin) zMin = z;
    if (z > zMax) zMax = z;
  }
  if (!Number.isFinite(zMin) || !Number.isFinite(zMax)) return { min: 0, max: 0 };
  return { min: zMin, max: zMax };
}

// Rationalised sag keeps a shallow face accurate even for very large radii.
function _surfaceSag(r2, R) {
  if (!Number.isFinite(R)) return 0;
  return Math.sign(R) * r2 / (Math.abs(R) + Math.sqrt(Math.max(0, R * R - r2)));
}

function _surfaceSagAndNormal(x, y, R){
  if (!Number.isFinite(R) || Math.abs(R) < 1e-9) {
    return { x, y, z: 0, nx: 0, ny: 0, nz: 1 };
  }

  const Ra = Math.abs(R);
  let px = x;
  let py = y;
  let r2 = px * px + py * py;

  if (r2 > Ra * Ra) {
    const s = Ra / Math.sqrt(r2);
    px *= s;
    py *= s;
    r2 = px * px + py * py;
  }

  const sgn = (R >= 0 ? 1 : -1);
  const z = _surfaceSag(r2, R);
  const cx = 0;
  const cy = 0;
  const cz = sgn * Ra;

  let nx = px - cx;
  let ny = py - cy;
  let nz = z - cz;
  const invLen = 1.0 / Math.max(1e-12, Math.hypot(nx, ny, nz));
  nx *= invLen;
  ny *= invLen;
  nz *= invLen;

  return { x: px, y: py, z, nx, ny, nz };
}

function _applySurfaceProfile(geom, R){
  const posAttr = geom.getAttribute('position');
  const posArr = posAttr.array;
  const nArr = new Float32Array(posArr.length);

  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i + 0];
    const y = posArr[i + 1];
    const s = _surfaceSagAndNormal(x, y, R);

    posArr[i + 0] = s.x;
    posArr[i + 1] = s.y;
    posArr[i + 2] = s.z;

    nArr[i + 0] = s.nx;
    nArr[i + 1] = s.ny;
    nArr[i + 2] = s.nz;
  }

  posAttr.needsUpdate = true;
  geom.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
  geom.getAttribute('normal').needsUpdate = true;
}

function _shiftGeometryZ(geom, dz){
  const posAttr = geom.getAttribute('position');
  const posArr = posAttr.array;
  for (let i = 2; i < posArr.length; i += 3) posArr[i] += dz;
  posAttr.needsUpdate = true;
}

function _buildSideWallFromMatchedSurfaces(frontGeom, backGeom){
  const idxAttr = frontGeom.getIndex();
  if (!idxAttr) return null;

  const idx = idxAttr.array;
  const posFront = frontGeom.getAttribute('position').array;
  const posBack = backGeom.getAttribute('position').array;

  const edgeMap = new Map();
  const addEdge = (i1, i2) => {
    const a = Math.min(i1, i2);
    const b = Math.max(i1, i2);
    const key = a + "_" + b;
    const e = edgeMap.get(key);
    if (e) e.count++;
    else edgeMap.set(key, { a, b, count: 1 });
  };

  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i];
    const b = idx[i + 1];
    const c = idx[i + 2];
    addEdge(a, b);
    addEdge(b, c);
    addEdge(c, a);
  }

  const sidePositions = [];
  const sideIndices = [];
  let vBase = 0;

  edgeMap.forEach(e => {
    if (e.count !== 1) return;

    const a = e.a;
    const b = e.b;

    const ax = posFront[3 * a], ay = posFront[3 * a + 1], az = posFront[3 * a + 2];
    const bx = posFront[3 * b], by = posFront[3 * b + 1], bz = posFront[3 * b + 2];
    const axb = posBack[3 * a], ayb = posBack[3 * a + 1], azb = posBack[3 * a + 2];
    const bxb = posBack[3 * b], byb = posBack[3 * b + 1], bzb = posBack[3 * b + 2];

    sidePositions.push(
      ax, ay, az,
      bx, by, bz,
      axb, ayb, azb,
      bxb, byb, bzb
    );

    sideIndices.push(
      vBase, vBase + 1, vBase + 3,
      vBase, vBase + 3, vBase + 2
    );
    vBase += 4;
  });

  if (!sidePositions.length) return null;

  const sideGeom = new THREE.BufferGeometry();
  sideGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sidePositions), 3));
  sideGeom.setIndex(sideIndices);
  sideGeom.computeVertexNormals();
  sideGeom.computeBoundingBox();
  sideGeom.computeBoundingSphere();

  return sideGeom;
}


// Solve a*t² + 2*b*t + c = 0 without subtracting nearly equal numbers
// at the near intersection. A tangent touches the surface without crossing.
function _crossings(a, b, c) {
  const disc = b * b - a * c;
  if (!(a > 0 && disc > 0)) return [];
  const root = Math.sqrt(disc);
  const q = -b - (b < 0 ? -root : root);
  const t0 = q / a, t1 = c / q;
  return t0 < t1 ? [t0, t1] : [t1, t0];
}

// Work in the surface's local frame, where the design dimensions are in
// metres. Keep the ray parameter in world metres for the near/far limits.
function _surfaceRaycast(intersect) {
  return function (raycaster, intersections) {
    const inverse = this.matrixWorld.clone().invert();
    const origin = raycaster.ray.origin.clone().applyMatrix4(inverse);
    const direction = raycaster.ray.direction.clone().applyMatrix3(new THREE.Matrix3().setFromMatrix4(inverse));
    const emit = (distance, normal) => {
      if (!(distance >= raycaster.near && distance <= raycaster.far)) return;
      const point = raycaster.ray.at(distance, new THREE.Vector3());
      intersections.push({ distance, point, object: this, face: { normal } });
    };
    intersect(origin, direction, emit);
  };
}

// A signed radius places the sphere centre at vertex + R. Only the cap
// containing the vertex belongs to the optic, even on reverse traversal.
function _opticalFaceRaycast(vertex, R, inAperture) {
  return _surfaceRaycast((p, d, emit) => {
    const z = p.z - vertex;
    if (!Number.isFinite(R)) {
      if (!d.z) return;
      const t = -z / d.z;
      if (inAperture(p.x + t * d.x, p.y + t * d.y)) emit(t, new THREE.Vector3(0, 0, 1));
      return;
    }
    const b = p.x * d.x + p.y * d.y + (z - R) * d.z;
    const c = p.x * p.x + p.y * p.y + z * (z - 2 * R);
    for (const t of _crossings(d.lengthSq(), b, c)) {
      if (t < 0) continue;
      const nz = z + t * d.z - R;
      if (nz * R > 0) continue;
      const x = p.x + t * d.x, y = p.y + t * d.y;
      if (inAperture(x, y)) emit(t, new THREE.Vector3(x, y, nz).normalize());
    }
  });
}

// The absorbing edge is the rectangular aperture clipped by the smaller
// sphere. Only the part between the two optical faces belongs to the lens.
function _lensSideRaycast(halfW, halfH, radius, betweenFaces) {
  const radiusSq = radius * radius;
  return _surfaceRaycast((p, d, emit) => {
    for (const sign of [-1, 1]) {
      if (d.x) {
        const t = (sign * halfW - p.x) / d.x;
        const y = p.y + t * d.y, r2 = halfW * halfW + y * y;
        if (Math.abs(y) <= halfH && r2 <= radiusSq && betweenFaces(r2, p.z + t * d.z)) {
          emit(t, new THREE.Vector3(sign, 0, 0));
        }
      }
      if (d.y) {
        const t = (sign * halfH - p.y) / d.y;
        const x = p.x + t * d.x, r2 = x * x + halfH * halfH;
        if (Math.abs(x) <= halfW && r2 <= radiusSq && betweenFaces(r2, p.z + t * d.z)) {
          emit(t, new THREE.Vector3(0, sign, 0));
        }
      }
    }
    if (radiusSq >= halfW * halfW + halfH * halfH) return;
    const a = d.x * d.x + d.y * d.y, b = p.x * d.x + p.y * d.y;
    for (const t of _crossings(a, b, p.x * p.x + p.y * p.y - radiusSq)) {
      const x = p.x + t * d.x, y = p.y + t * d.y;
      if (Math.abs(x) <= halfW && Math.abs(y) <= halfH && betweenFaces(radiusSq, p.z + t * d.z)) {
        emit(t, new THREE.Vector3(x, y, 0).normalize());
      }
    }
  });
}

// A virtual studio light gives a flat mirror a moving sheen and reveals the
// curvature of a spherical mirror. No scene reflection or extra render pass.
function makeMirrorCoating() {
  return new THREE.ShaderMaterial({
    side: commonSide, forceSinglePass: true, extensions: { derivatives: true },
    uniforms: {
      aspect: { value: new THREE.Vector2() },
      curvatureSign: { value: 0 },
      dichroic: { value: false },
      opacity: { value: 1 }
    },
    vertexShader: `
      varying vec2 faceUV;
      varying vec3 eye;
      varying vec3 faceNormal;
      void main() {
        faceUV = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        eye = -mv.xyz;
        faceNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec2 aspect;
      uniform float curvatureSign;
      uniform bool dichroic;
      uniform float opacity;
      varying vec2 faceUV;
      varying vec3 eye;
      varying vec3 faceNormal;

      void main() {
        vec3 n = normalize(faceNormal), v = normalize(eye);
        vec3 r = reflect(-v, n);
        float grazing = 1.0 - abs(dot(n, v));
        float u = dot(faceUV - 0.5, vec2(0.82, -0.56)) + dot(r.xy, vec2(0.26, -0.18));
        float light = 0.07 + 0.48 * smoothstep(-0.48, 0.38, u)
                    + 0.34 * smoothstep(0.34, 0.68, u);
        vec3 face = mix(vec3(0.025, 0.064, 0.125), vec3(0.7, 0.85, 0.98), light);
        if (dichroic) {
          // A visual cue for the coating, independent of the traced bands.
          float phase = 3.8 * grazing + 3.3 * u;
          face = (0.50 + 0.45 * cos(phase + vec3(3.2, 1.3, -0.55))) * (0.55 + light);
        }
        float sweep = smoothstep(-0.30, -0.10, u) * (1.0 - smoothstep(-0.10, -0.065, u));
        float glint = 1.0 - smoothstep(0.005, 0.024, abs(u + 0.025));
        face = mix(face, vec3(0.96, 0.99, 1.0), 0.78 * sweep + 0.54 * glint);
        face = mix(face, vec3(0.74, 0.91, 1.0), 0.45 * grazing * grazing);
        // Distinguish the matte rear of a spherical mirror from its coated
        // face. Flat mirrors reflect from both sides in BeamBench.
        if (curvatureSign * dot(n, v) > 0.0) {
          face = mix(vec3(0.025, 0.044, 0.073), vec3(0.13, 0.2, 0.3), faceUV.y);
        }

        // A narrow bevel and dark inset follow the aperture at any aspect ratio.
        vec2 edge = min(faceUV, 1.0 - faceUV) * aspect;
        float d = min(edge.x, edge.y);
        float aa = max(0.001, 0.5 * fwidth(d));
        vec3 rim = mix(vec3(0.84, 0.96, 1.0), vec3(0.018, 0.052, 0.095),
                       smoothstep(0.012 - aa, 0.012 + aa, d));
        float inside = smoothstep(0.029 - aa, 0.029 + aa, d);
        gl_FragColor = vec4(mix(rim, face, inside), mix(1.0, opacity, inside));
        #include <colorspace_fragment>
      }`
  });
}

// Updating a coating during a slider drag never rebuilds the optical surfaces.
export function refreshMirrorCoating(el) {
  const coating = el._coating;
  const { dichroic, refl } = el.props;
  const opacity = dichroic ? 0.64 : 0.16 + 0.84 * THREE.MathUtils.clamp(refl ?? 1, 0, 1);
  coating.uniforms.dichroic.value = !!dichroic;
  coating.uniforms.opacity.value = opacity;
  coating.transparent = opacity < 1;
  coating.depthWrite = !coating.transparent;
}

export function refreshMirrorVisual(el) {
    if (!el?.mesh) return;
    refreshSubstrate(el);   // flat mirrors may carry a substrate; curved ones model their own
    const collisionMesh = el.mesh;
    const group = collisionMesh.children.find(c => c.isGroup);
    if (!group) return;

    group.traverse(child => child.geometry?.dispose());
    group.clear();
    // reset stored physical surfaces for propagation
    el._surfaceMeshes = [];

    // IMPORTANT: reset visual rotation so we don't accumulate transforms
    group.rotation.set(0, 0, 0);

    // base geometry * |scale| = world size
    const base = collisionMesh.geometry?.parameters || {};
    const baseW = base.width  ?? 0.004;
    const baseH = base.height ?? 0.004;

    // Use absolute value so negative scales don't explode
    const sx = collisionMesh.scale.x || 0;
    const sy = collisionMesh.scale.y || 0;
    const sz = collisionMesh.scale.z || 0;

    const absSx = Math.abs(sx);
    const absSy = Math.abs(sy);
    const absSz = Math.abs(sz);

    const worldW = baseW * absSx;
    const worldH = baseH * absSy;

    // Inverse scales to neutralize the parent's non-uniform scaling
    // (use magnitude so negative scales behave like positive)
    const invScaleX = 1 / Math.max(1e-9, absSx);
    const invScaleY = 1 / Math.max(1e-9, absSy);
    const invScaleZ = 1 / Math.max(1e-9, absSz);


    const coating = el._coating ??= makeMirrorCoating();
    const span = Math.max(1e-9, Math.min(worldW, worldH));
    coating.uniforms.aspect.value.set(worldW / span, worldH / span);
    refreshMirrorCoating(el);
    const isCurved = !el.props.flat && Number.isFinite(el.props.R);
    coating.uniforms.curvatureSign.value = isCurved ? Math.sign(el.props.R) : 0;

    // The thin coating sits at the actual reflection plane. Only the rim
    // has visual thickness, so it cannot hide the beam at the hit point.
    if (!isCurved) {
        const face = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldH), coating);
        const frame = new THREE.BoxGeometry(worldW, worldH, Math.min(0.00046, span * 0.07));
        frame.setDrawRange(0, 24); // First four sides, leaving both Z faces open.
        const rim = new THREE.Mesh(frame, matMirrorSide);
        addOutline(rim, mirrorEdge);
        for (const part of [rim, face]) {
            part.userData.isVisualOnly = true;
            part.userData.element = el;
            part.scale.set(invScaleX, invScaleY, invScaleZ);
            group.add(part);
        }
        return;
    }

    // --- SPHERICAL MIRROR: curved front + planar back with adjustable thickness ---

    // Thickness bookkeeping (meters): distance along local +z between curved vertex
    // and planar back surface.
    const DEFAULT_THICKNESS = 1.8e-4; // ~0.18 mm (matches previous visual)
    if (!Number.isFinite(el.props.thickness) || el.props.thickness <= 0) {
        el.props.thickness = DEFAULT_THICKNESS;
    }

    // Invert R for visual convention (user wants R>0 concave, R<0 convex)
    const R_visual = -el.props.R;
    const isVisuallyConvex = R_visual > 0;

    // Rotate visuals so that for convex (R<0) the planar back ends up behind
    // the curved face, matching the flat-mirror convention.
    group.rotation.y = isVisuallyConvex ? Math.PI : 0;

    // Create the base curved geometry
    const capGeom = _buildSphericalPatchGeometry(worldW, worldH, R_visual, 128);
    const posAttr = capGeom.getAttribute('position');
    const posArr = posAttr.array;

    // Clone geometry for the flat back before modifying the front
    const backGeom = capGeom.clone();

    let thicknessMin = 1e-6; // geometry-based minimum so surfaces never overlap

    if (isVisuallyConvex) {
        // ==== CONVEX (user R < 0) ====
        // The builder gives z>=0, with z=0 at center (thinnest point). We must flip this profile.
        const normAttr = capGeom.getAttribute('normal');
        const normArr = normAttr.array;
        let z_max = 0;
        for (let i = 2; i < posArr.length; i += 3) {
            if (posArr[i] > z_max) z_max = posArr[i];
        }

        // Transform z -> z_max - z. This puts the peak (z=z_max) at the center
        // and the base (z≈0) at the edge. Also flip normals to match.
        for (let i = 0; i < posArr.length; i += 3) {
            posArr[i + 2] = z_max - posArr[i + 2];
            normArr[i + 2] *= -1;
        }
        posAttr.needsUpdate = true;
        normAttr.needsUpdate = true;

        // Now the front surface lives in [zMin, zMax], with zMax at the vertex
        // along the optical axis and zMin near the rim.
        let zMin = +Infinity, zMax = -Infinity;
        for (let i = 2; i < posArr.length; i += 3) {
            const z = posArr[i];
            if (z < zMin) zMin = z;
            if (z > zMax) zMax = z;
        }

        // To keep the planar back behind the *entire* spherical patch we require:
        //   planeZ <= zMin
        // and thickness = zMax - planeZ  ≥  zMax - zMin
        thicknessMin = Math.max(1e-6, zMax - zMin);
        el.props._thicknessMin = thicknessMin;

        let thickness = el.props.thickness;
        if (!Number.isFinite(thickness) || thickness < thicknessMin) {
            thickness = thicknessMin;
            el.props.thickness = thickness;
        }

        const planeZ = zMax - thickness;
        const safePlaneZ = Math.min(planeZ, zMin); // numeric safety

        const backPosAttr = backGeom.getAttribute('position');
        const backPosArr = backPosAttr.array;
        for (let i = 2; i < backPosArr.length; i += 3) {
            backPosArr[i] = safePlaneZ;
        }
        backPosAttr.needsUpdate = true;
    } else {
        // ==== CONCAVE (user R > 0) ====
        // The builder gives z<=0, with z=0 at the center (vertex) and negative
        // sag towards the rim. Putting the planar back at z = +thickness keeps it
        // behind the entire curved surface for any thickness > 0.
        thicknessMin = 1e-6;
        el.props._thicknessMin = thicknessMin;

        let thickness = el.props.thickness;
        if (!Number.isFinite(thickness) || thickness < thicknessMin) {
            thickness = Math.max(thicknessMin, DEFAULT_THICKNESS);
            el.props.thickness = thickness;
        }

        const backPosAttr = backGeom.getAttribute('position');
        const backPosArr = backPosAttr.array;
        for (let i = 2; i < backPosArr.length; i += 3) {
            backPosArr[i] = thickness; // plane behind vertex at z=0
        }
        backPosAttr.needsUpdate = true;
    }

    const sideGeom = _buildSideWallFromMatchedSurfaces(capGeom, backGeom);
    if (sideGeom) {
        const side = new THREE.Mesh(sideGeom, matMirrorSide);
        addOutline(side, mirrorEdge, 25);
        side.userData.isVisualOnly = true;
        side.userData.element = el;
        side.userData.surfaceKind = 'side';
        side.scale.set(invScaleX, invScaleY, invScaleZ);
        group.add(side);
        el._surfaceMeshes.push(side);
    }

    // --- Finalize and add meshes (front + back) ---

    // Front mesh (curved)
    capGeom.computeBoundingBox();
    capGeom.computeBoundingSphere();
    const cap = new THREE.Mesh(capGeom, coating);
    cap.userData.isVisualOnly = true;
    cap.userData.element = el;
    cap.userData.surfaceKind = 'front';
    if (Math.abs(el.props.R) >= 1e-9) {
        const { min, max } = capGeom.boundingBox;
        cap.raycast = _opticalFaceRaycast(max.z, -Math.abs(el.props.R),
            (x, y) => x >= min.x && x <= max.x && y >= min.y && y <= max.y);
    }
    cap.scale.set(invScaleX, invScaleY, invScaleZ);
    group.add(cap);

    el._surfaceMeshes.push(cap);

    
    // Back mesh (flat, with constant normals)
    const nSign = isVisuallyConvex ? 1 : -1; // Pointing away from the mirror's interior
    const backPosAttrFinal = backGeom.getAttribute('position');
    const nArr = new Float32Array(backPosAttrFinal.array.length);
    for (let i = 0; i < nArr.length; i += 3) {
        nArr[i + 0] = 0;
        nArr[i + 1] = 0;
        nArr[i + 2] = nSign;
    }
    backGeom.setAttribute('normal', new THREE.BufferAttribute(nArr, 3));
    backGeom.computeBoundingBox();
    backGeom.computeBoundingSphere();
    
    const back = new THREE.Mesh(backGeom, matSubstrate);
    back.userData.isVisualOnly = true;
    back.userData.element = el;
    back.userData.surfaceKind = 'back';
    back.scale.set(invScaleX, invScaleY, invScaleZ);
    group.add(back);

    el._surfaceMeshes.push(back);

}

export function refreshThickLensVisual(el) {
    if (!el?.mesh) return;
    const collisionMesh = el.mesh;
    const group = collisionMesh.children.find(c => c.isGroup);
    if (!group) return;

    group.traverse(child => child.geometry?.dispose());
    group.clear();
    el._surfaceMeshes = [];
    group.rotation.set(0, 0, 0);

    const base = collisionMesh.geometry?.parameters || {};
    const baseW = base.width ?? 0.004;
    const baseH = base.height ?? 0.004;

    const sx = collisionMesh.scale.x || 0;
    const sy = collisionMesh.scale.y || 0;
    const sz = collisionMesh.scale.z || 0;
    const absSx = Math.abs(sx);
    const absSy = Math.abs(sy);
    const absSz = Math.abs(sz);

    const worldW = baseW * absSx;
    const worldH = baseH * absSy;

    const invScaleX = 1 / Math.max(1e-9, absSx);
    const invScaleY = 1 / Math.max(1e-9, absSy);
    const invScaleZ = 1 / Math.max(1e-9, absSz);

    const DEFAULT_THICKNESS = 0.004;
    if (!Number.isFinite(el.props.thickness) || el.props.thickness <= 0) {
        el.props.thickness = DEFAULT_THICKNESS;
    }

    const R1 = thickLensRadius(el, 'front');
    const R2 = thickLensRadius(el, 'back');

    const finiteRadii = [R1, R2]
        .filter(r => Number.isFinite(r) && Math.abs(r) >= 1e-9)
        .map(r => Math.abs(r));
    const apertureRadius = finiteRadii.length ? Math.min(...finiteRadii) : Number.POSITIVE_INFINITY;
    const inAperture = (x, y) => Math.abs(x) <= worldW / 2 && Math.abs(y) <= worldH / 2 &&
        x * x + y * y <= apertureRadius * apertureRadius;

    const baseGeom = Number.isFinite(apertureRadius)
        ? _buildSphericalPatchGeometry(worldW, worldH, apertureRadius, 128)
        : _buildSphericalPatchGeometry(worldW, worldH, 1e12, 128);

    const frontGeom = baseGeom.clone();
    const backGeom = baseGeom.clone();

    _applySurfaceProfile(frontGeom, R1);
    _applySurfaceProfile(backGeom, R2);

    const frontRange = _geometryZRange(frontGeom);
    const backRange = _geometryZRange(backGeom);
    const thicknessMin = Math.max(1e-6, frontRange.max - backRange.min + 1e-6);
    el.props._thicknessMin = thicknessMin;

    let thickness = Number(el.props.thickness);
    if (!Number.isFinite(thickness) || thickness < thicknessMin) {
        thickness = Math.max(thicknessMin, DEFAULT_THICKNESS);
        el.props.thickness = thickness;
    }

    _shiftGeometryZ(backGeom, thickness);

    const betweenFaces = (r2, z) => z >= _surfaceSag(r2, R1) && z <= thickness + _surfaceSag(r2, R2);
    el.containsLocalPoint = ({ x, y, z }) => inAperture(x, y) && betweenFaces(x * x + y * y, z);
    const sideGeom = _buildSideWallFromMatchedSurfaces(frontGeom, backGeom);
    if (sideGeom) {
        const side = new THREE.Mesh(sideGeom, matSubstrate);
        addOutline(side, lensWindow.edge, 25);
        side.raycast = _lensSideRaycast(worldW / 2, worldH / 2, apertureRadius, betweenFaces);
        side.userData.isVisualOnly = true;
        side.userData.element = el;
        side.userData.surfaceKind = 'side';
        side.scale.set(invScaleX, invScaleY, invScaleZ);
        group.add(side);
        el._surfaceMeshes.push(side);
    }

    frontGeom.computeBoundingBox();
    frontGeom.computeBoundingSphere();
    const front = new THREE.Mesh(frontGeom, matSubstrate);
    front.raycast = _opticalFaceRaycast(0, R1, inAperture);
    front.userData.isVisualOnly = true;
    front.userData.element = el;
    front.userData.surfaceKind = 'front';
    front.scale.set(invScaleX, invScaleY, invScaleZ);
    group.add(front);
    el._surfaceMeshes.push(front);

    backGeom.computeBoundingBox();
    backGeom.computeBoundingSphere();
    const back = new THREE.Mesh(backGeom, matSubstrate);
    back.raycast = _opticalFaceRaycast(thickness, R2, inAperture);
    back.userData.isVisualOnly = true;
    back.userData.element = el;
    back.userData.surfaceKind = 'back';
    back.scale.set(invScaleX, invScaleY, invScaleZ);
    group.add(back);
    el._surfaceMeshes.push(back);
}



function setLabelText(spr, text, accent = spr.userData.labelAccent ?? null){
  const { texture, worldWidth, worldHeight } = renderLabel(text, { accent });
  spr.material.map?.dispose();
  spr.material.map = texture;
  spr.material.needsUpdate = true;
  spr.scale.set(worldWidth, worldHeight, 1);
  spr.userData.labelText = text;
  spr.userData.labelAccent = accent;
  delete spr.userData.desiredWorldScale;
}

export function makeLabel(text, accent = null){
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest:false, transparent:true }));
  setLabelText(spr, text, accent);
  spr.position.set(0, 0.0025, 0.00021);
  spr.renderOrder=10;
  return spr;
}

export function updateObjectLabel(object, text){
  const spr = object.children.find(child => child.isSprite);
  if (!text) {
    if (spr) {
      spr.visible = false;
      spr.userData.labelText = '';
    }
    return false;
  }
  if (!spr) {
    object.add(makeLabel(text, LABEL_ACCENTS[object.userData?.element?.type] ?? null));
    return true;
  }
  if (spr.userData.labelText === text) return false;
  if (spr.userData.labelText === '') spr.visible = true;
  setLabelText(spr, text);
  return true;
}

export function clampToPlaneXZ(obj){
  obj.rotation.order = 'YXZ';
  const e = new THREE.Euler().setFromQuaternion(obj.quaternion, 'YXZ');
  obj.rotation.set(e.x, e.y, 0);
}

function axisAngleInUV(el, ctx, axisDeg){
  const qW = el.mesh.getWorldQuaternion(new THREE.Quaternion());
  const xW = new THREE.Vector3(1,0,0).applyQuaternion(qW).normalize();
  const yW = new THREE.Vector3(0,1,0).applyQuaternion(qW).normalize();
  const thL = THREE.MathUtils.degToRad(axisDeg);
  const aW = xW.clone().multiplyScalar(Math.cos(thL)).add(yW.clone().multiplyScalar(Math.sin(thL))).normalize();
  const { u, v } = buildTransverseBasis(ctx?.dir || new THREE.Vector3(0,0,1), ctx?.basisUp);
  return Math.atan2(aW.dot(u), aW.dot(v));
}

function attachUGIAxis(el, rodStart = 0){
  const g = new THREE.Group(); g.name = 'UGI';
  // CHANGED: Increased rod radius and ball size for better visibility
  const zOff = 0.00012, stalkLen = 0.0045, extraReach = 0.0018, rodRad = 0.0001; // Was 0.00004
  const rod = new THREE.Mesh( new THREE.CylinderGeometry(rodRad, rodRad, stalkLen - rodStart, 16), new THREE.MeshStandardMaterial({ color:0xe6edf3, metalness:0.6, roughness:0.35 }) );
  rod.rotation.z = Math.PI/2; rod.position.set((stalkLen + rodStart)/2, 0, zOff);
  const ball = new THREE.Mesh( new THREE.SphereGeometry(0.0004, 24, 16), new THREE.MeshStandardMaterial({ color:0x7ee787, metalness:0.4, roughness:0.4 }) ); // Was 0.0002
  ball.position.set(stalkLen + extraReach, 0, zOff);
  const hit = new THREE.Mesh( new THREE.SphereGeometry(0.0012, 24, 16), new THREE.MeshBasicMaterial({ transparent:true, opacity:0.0, depthWrite:false }) ); // Was 0.0008
  hit.position.copy(ball.position);
  ball.userData.isUGI = true; ball.userData.element = el; hit.userData.isUGI = true; hit.userData.element = el;
  g.add(rod); g.add(ball); g.add(hit); g.renderOrder = 20;
  el.mesh.add(g);
  const setAngle = (deg)=>{ g.rotation.z = THREE.MathUtils.degToRad(deg||0); };
  setAngle(el.props.axisDeg || 0);
  el.ugi = { group:g, handle:hit, ball, setAngle };
  return el.ugi;
}

/* ----------------- Factories ----------------- */
export function validFocalLength(f){
  return Number.isFinite(f) && Number.isFinite(1 / f);
}

export function makeLens({f=1.0, label}={}){
  if (!validFocalLength(f)) throw new RangeError('A thin lens needs a finite, nonzero focal length.');
  const mesh = makePanel(0.0036, 0.0036, lensWindow);
  const el = {
    id: ELEMENT_ID++, type:"lens", mesh, props:{
      label,
      get f(){ return f; },
      set f(value){ if (validFocalLength(value)) f = value; }
    },
    abcd(q){ return abcd(q, 1, 0, -1 / this.props.f, 1); },
    jones(j){ return j; }
  };
  mesh.userData.element = el; updateElementLabel(el); return el;
}

// Smallest |R| (m) a curved thick-lens surface may have. R = 0 is not allowed: flat surfaces use flat1/flat2.
export const THICK_LENS_MIN_RADIUS = 1e-4;

/** Radius the optics and geometry use for one thick-lens surface: Infinity when that surface is flat. */
export function thickLensRadius(el, surface) {
  const front = surface !== 'back';
  if (front ? el.props.flat1 : el.props.flat2) return Infinity;
  return Number(front ? el.props.R1 : el.props.R2);
}

export function makeThickLens({
  R1 = 0.05,
  R2 = -0.05,
  flat1 = false,
  flat2 = false,
  n = 1.5,
  thickness = 0.004,
  label
} = {}) {
  // Older setups stored a flat surface as R = 0 (or an unusable radius): convert it to the Flat option
  // and keep a usable radius for when the surface is made curved again.
  const surface = (R, flat, fallback) => {
    const r = Number(R);
    const unusable = !Number.isFinite(r) || Math.abs(r) < THICK_LENS_MIN_RADIUS;
    return [unusable ? fallback : r, !!flat || unusable];
  };
  [R1, flat1] = surface(R1, flat1, 0.05);
  [R2, flat2] = surface(R2, flat2, -0.05);

  const mesh = makePanel(0.004, 0.004);
  const el = {
    id: ELEMENT_ID++, type: "thickLens", mesh,
    props: { R1, R2, flat1, flat2, n, thickness, label },
    abcd(q){ return q; },
    abcdTransmit(q, ctx = {}) {
      const surfaceKind = ctx.surfaceKind || "front";
      const n1 = Number.isFinite(ctx.n1) ? Number(ctx.n1) : 1.0;
      const n2Raw = Number.isFinite(ctx.n2) ? Number(ctx.n2) : Number(this.props.n ?? 1.5);
      const n2 = (Number.isFinite(n2Raw) && Math.abs(n2Raw) > 1e-12) ? n2Raw : 1.0;
      const dirSign = Number.isFinite(ctx.dirSign) ? Number(ctx.dirSign) : 1;

      const Rsurf = thickLensRadius(this, surfaceKind);
      const radius = dirSign >= 0 ? Rsurf : -Rsurf;
      return refractQ(q, n1, n2, radius, ctx.cosI, ctx.cosT);
    },
    jones(j){ return j; }
  };

  mesh.userData.element = el;
  updateElementLabel(el);
  refreshThickLensVisual(el);
  return el;
}

export function makeMirror({
  flat = true,
  R = 2.0,
  refl = 1.0,
  n = 1.5,
  dichroic = false,
  reflBand_nm = { min: 400, max: 700 },
  transBand_nm = { min: 700, max: 1100 },
  thickness = 1.8e-4,
  label
} = {}) {
  const mesh = makePanel(0.004, 0.004);
  const el = {
    id: ELEMENT_ID++, type: "mirror", mesh,
    props: { flat, R, refl, n, dichroic, reflBand_nm, transBand_nm, thickness, label },

    abcd(q){
      if (this.props.flat) return q;
      return abcd(q, 1, 0, -2 / this.props.R, 1);
    },

    // Transmission through spherical mirror substrate:
    // - correct sign of R
    // - uses n1 -> n2 at each surface
    // - thickness enters because front/back surfaces are separated in space
    abcdTransmit(q, ctx = {}) {
      if (this.props.flat) return q;

      const R = this.props.R;
      const nGlass = this.props.n ?? 1.5;

      // If no good radius, nothing to do
      if (!Number.isFinite(R) || Math.abs(R) < 1e-9) return q;

      const surfaceKind = ctx.surfaceKind || "front";
      const n1 = Number.isFinite(ctx.n1) ? ctx.n1 : 1.0;
      const n2 = Number.isFinite(ctx.n2) ? ctx.n2 : nGlass;

      const exiting = ctx.exiting ?? (Math.abs(n1 - nGlass) < 1e-6);
      const radius = surfaceKind === "front" ? (exiting ? R : -R) : Infinity;
      return refractQ(q, n1, n2, radius, ctx.cosI, ctx.cosT);
    },

    jones(j){ return j; }
  };

  mesh.userData.element = el;
  updateElementLabel(el);

  // initial visual shape
  refreshMirrorVisual(el);
  return el;
}

export function makePolarizer({axisDeg=0, label}={}){
  const mesh = makePanel(0.0036, 0.0036, polarizerWindow);
  const el = {
    id: ELEMENT_ID++, type:"polarizer", mesh, props:{ axisDeg, label },
    abcd(q){ return q; },
    jones(j, ctx) {
      const th = axisAngleInUV(this, ctx, this.props.axisDeg);
      const transmitted = Rtheta(-th).mul(MPol).mul(Rtheta(th)).mulVec(j);
      // An orthogonal field can leave a roundoff residual after the projection.
      if (jNorm(transmitted) <= 8 * Number.EPSILON * jNorm(j)) {
        return [new Complex(), new Complex()];
      }
      return transmitted;
    }
  };
  mesh.userData.element = el; updateElementLabel(el); attachUGIAxis(el); return el;
}

export function makeWaveplate({type="HWP", delta=Math.PI, axisDeg = 0, label}={}){
  const mesh = makePanel(0.0036, 0.0036, waveplateWindow);
  const el = {
    id: ELEMENT_ID++, type:"waveplate", mesh, props:{ delta, type, axisDeg, label },
    abcd(q){ return q; },
    jones(j, ctx){ const th = axisAngleInUV(this, ctx, this.props.axisDeg); return Rtheta(-th).mul(MWaveplate(this.props.delta)).mul(Rtheta(th)).mulVec(j); }
  };
  mesh.userData.element = el; updateElementLabel(el); attachUGIAxis(el); return el;
}

export function makeFaraday({phiDeg=45, label}={}){
  const mesh = makePanel(0.0036, 0.0036, faradayWindow);
  const el = {
    id: ELEMENT_ID++, type:"faraday", mesh, props:{ phiDeg, label },
    abcd(q){ return q; },
    jones(j, ctx){ const phi = THREE.MathUtils.degToRad(this.props.phiDeg || 0); const qW = this.mesh.getWorldQuaternion(new THREE.Quaternion()); const nW = new THREE.Vector3(0,0,1).applyQuaternion(qW).normalize(); const k  = (ctx && ctx.dir ? ctx.dir.clone().normalize() : new THREE.Vector3(0,0,1)); const sameFace = nW.dot(k) >= 0; const sgn = sameFace ? 1 : -1; return Rtheta(-sgn * phi).mulVec(j); }
  };
  mesh.userData.element = el; updateElementLabel(el); return el;
}

export function makeBeamSplitter({R=0.5, polarizing=false, polTransmit="Vertical", label} = {}) {
  const mesh = makePanel(0.0036, 0.0036, splitterWindow);
  const el = {
    id: ELEMENT_ID++, type:"beamSplitter", mesh, props:{ R, polarizing, polTransmit, label },
    abcd(q){ return q; }, jones(j){ return j; }
  };
  mesh.userData.element = el; updateElementLabel(el); return el;
}

export function makeBeamBlock({label} = {}) {
  const mesh = makePanel(0.0042, 0.0042, { material: matBlock });
  const el = {
    id: ELEMENT_ID++, type:"beamBlock", mesh, props:{ label },
    abcd(q){ return q; }, jones(j){ return j; }
  };
  mesh.userData.element = el; updateElementLabel(el); return el;
}

export function makeIris({ apertureDiameter = 0.002, label } = {}) {
  const size = 0.0042;
  const depth = 0.0004;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
  );
  const visualGroup = new THREE.Group();
  const housing = new THREE.Mesh(undefined, matIris);
  visualGroup.add(housing);
  mesh.add(visualGroup);

  let previousRadiusX, previousRadiusY;
  const el = {
    id: ELEMENT_ID++, type: "iris", mesh,
    props: { apertureDiameter: Number.isFinite(apertureDiameter) ? Math.max(0, apertureDiameter) : 0.002, label },
    get maxApertureDiameter() {
      // Leave a rim around the widest opening so the housing remains visible.
      return 0.9 * size * Math.min(Math.abs(mesh.scale.x), Math.abs(mesh.scale.y));
    },
    get apertureDiameter() {
      return Math.min(this.props.apertureDiameter, this.maxApertureDiameter);
    },
    refreshVisual() {
      const diameter = this.apertureDiameter;
      const max = this.maxApertureDiameter;
      const fraction = max > 0 ? diameter / max : 0;
      this.ugi.setAngle((2 * fraction - 1) * this.ugi.angleLimitDeg);
      const radius = diameter / 2;
      const radiusX = radius ? radius / Math.abs(mesh.scale.x) : 0;
      const radiusY = radius ? radius / Math.abs(mesh.scale.y) : 0;
      if (radiusX === previousRadiusX && radiusY === previousRadiusY) return;

      const half = size / 2;
      const outline = new THREE.Shape();
      outline.moveTo(-half, -half).lineTo(half, -half).lineTo(half, half).lineTo(-half, half).closePath();
      if (radius > 0) {
        const hole = new THREE.Path();
        hole.absellipse(0, 0, radiusX, radiusY, 0, 2 * Math.PI, true);
        outline.holes.push(hole);
      }
      housing.geometry.dispose();
      housing.geometry = new THREE.ExtrudeGeometry(outline, { depth, bevelEnabled: false, curveSegments: 32 });
      housing.geometry.translate(0, 0, -depth / 2);
      previousRadiusX = radiusX;
      previousRadiusY = radiusY;
    }
  };
  mesh.userData.element = el;
  housing.userData.element = el;
  const control = attachUGIAxis(el, size / 2);
  control.angleLimitDeg = 60;
  el.refreshVisual();
  updateElementLabel(el);
  return el;
}

export function makeGrating({mode="reflective", d_um=1.0, orders=1, label} = {}) {
  const mesh = makePanel(0.0042, 0.0042, gratingWindow);
  const el = {
    id: ELEMENT_ID++, type:"grating", mesh, props:{ mode, d_um, orders, label },
    abcd(q){ return q; }, jones(j){ return j; }
  };
  mesh.userData.element = el; updateElementLabel(el); return el;
}

/* ---------- Optional glass substrate behind thin transmissive elements ----------
 * The element itself (coating, grating, polarizing film…) stays an infinitely thin surface at its origin.
 * With a substrate, a glass slab of the chosen thickness and index sits right behind it, along the element's
 * facing direction (+z), so transmitted light refracts in and out: a tilted plate shifts the beam sideways and
 * moves its focus, just like a real plate beam splitter, dichroic or grating substrate.
 */
export const SUBSTRATE_TYPES = new Set(['beamSplitter', 'grating', 'mirror', 'polarizer', 'waveplate', 'faraday']);
const SUBSTRATE_GAP = 5e-6;   // world metres between the thin surface and the slab, so both are hit in order

export const SUBSTRATE_PROPS = ['substrate', 'substrateThickness', 'substrateN', 'substrateFresnel'];

/** Element makers only keep their own parameters; this carries the substrate settings over (load, undo, duplicate). */
export function copySubstrateProps(el, props) {
  for (const key of SUBSTRATE_PROPS) if (props && key in props) el.props[key] = props[key];
  return el;
}

/** Whether this element can carry a substrate (curved mirrors already model their own substrate). */
export function supportsSubstrate(el) {
  return SUBSTRATE_TYPES.has(el?.type) && !(el.type === 'mirror' && !el.props.flat);
}

/** True when the element currently has a substrate slab. */
export function hasSubstrate(el) {
  return supportsSubstrate(el) && !!el.props.substrate && Number(el.props.substrateThickness) > 0;
}

/** Builds, resizes or removes the substrate slab to match the element's props. */
export function refreshSubstrate(el) {
  if (!el?.mesh) return;
  const p = el.props;
  if (SUBSTRATE_TYPES.has(el.type)) {
    p.substrate = !!p.substrate;
    p.substrateThickness = Number(p.substrateThickness) > 0 ? Number(p.substrateThickness) : 0.002;
    p.substrateN = Number(p.substrateN) >= 1 ? Number(p.substrateN) : 1.5;
    p.substrateFresnel = !!p.substrateFresnel;
  }
  const old = el._substrateMesh;
  if (old) {
    el.mesh.remove(old);
    old.geometry.dispose();
    old.children.forEach(child => { child.geometry?.dispose(); child.material?.dispose(); });
    el._substrateMesh = null;
  }
  if (!hasSubstrate(el)) return;

  // Local units: the slab is a child of the (scaled) element, so divide world sizes by the element's z scale.
  const params = el.mesh.geometry?.parameters ?? {};
  const w = params.width ?? 0.004, h = params.height ?? 0.004;
  const sz = Math.abs(el.mesh.scale.z) || 2;
  const depth = p.substrateThickness / sz, gap = SUBSTRATE_GAP / sz;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), matSubstrate);
  slab.position.z = gap + depth / 2;
  slab.userData.element = el;
  slab.userData.isSubstrate = true;
  addOutline(slab, new THREE.LineBasicMaterial({ color: 0x9bd8ff, transparent: true, opacity: 0.6 }));
  el.mesh.add(slab);
  el._substrateMesh = slab;
}

/* ---------- Custom shape: a drawn top-view outline extruded vertically ---------- */

// Surface models: a fixed reflectance R per face ('ratio') or the Fresnel equations ('fresnel').
export const CUSTOM_SHAPE_SURFACES = ['ratio', 'fresnel'];
const DEFAULT_CUSTOM_OUTLINE = [[-0.003, -0.005], [0.003, -0.005], [0.003, 0.005], [-0.003, 0.005]];

/** Sanitized outline: [[along, across], ...] in metres, at least three finite points. */
function customOutline(points) {
  const outline = Array.isArray(points)
    ? points.map(p => [Number(p?.[0]), Number(p?.[1])]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    : [];
  return outline.length >= 3 ? outline : DEFAULT_CUSTOM_OUTLINE.map(p => [...p]);
}

/**
 * Outline points are [along, across] in metres as drawn in the shape editor's top view: `along` follows the
 * element's +z (the beam direction when unrotated), `across` its +x. The geometry is built at half size because
 * every element is placed at scale 2, so the default scale shows the true size.
 */
export function refreshCustomShapeVisual(el) {
  const p = el.props;
  p.points = customOutline(p.points);
  p.curvedFaces = p.curvedFaces !== false;
  el.outline = p.curvedFaces ? curvedOutline(p.points) : null;
  p.thickness = Math.max(1e-4, Number(p.thickness) || 0.005);
  p.n = Number(p.n) >= 1 ? Number(p.n) : 1.5;
  // Older shapes had a material: a mirror becomes R = 100 %, glass (and the retired absorber) R = 0 %.
  if (p.material !== undefined) {
    if (p.reflectance === undefined) p.reflectance = p.material === 'mirror' ? 1 : 0;
    delete p.material;
  }
  p.surface = CUSTOM_SHAPE_SURFACES.includes(p.surface) ? p.surface : 'ratio';
  p.reflectance = Math.min(1, Math.max(0, Number(p.reflectance) || 0));
  // Dispersion: a constant n, a Sellmeier fit (catalogue glass or custom coefficients) or a loaded n(λ) table.
  p.dispersion = ['constant', 'sellmeier', 'table'].includes(p.dispersion) ? p.dispersion : 'constant';
  p.sellmeierMaterial = p.sellmeierMaterial === CUSTOM_SELLMEIER || SELLMEIER_MATERIALS[p.sellmeierMaterial] ? p.sellmeierMaterial : 'N-BK7';
  const custom = p.sellmeierCustom ?? DEFAULT_CUSTOM_SELLMEIER;
  p.sellmeierCustom = { B: [0, 1, 2].map(i => Number(custom.B?.[i]) || 0), C: [0, 1, 2].map(i => Number(custom.C?.[i]) || 0) };
  p.dispersionTable = Array.isArray(p.dispersionTable) ? p.dispersionTable.filter(r => Number.isFinite(r?.[0]) && Number.isFinite(r?.[1])) : [];
  p.dispersionSource = typeof p.dispersionSource === 'string' ? p.dispersionSource : '';

  const half = p.thickness / 2;
  const points = el.outline?.renderPoints ?? p.points;
  const shape = new THREE.Shape(points.map(([along, across]) => new THREE.Vector2(across / 2, along / 2)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: half, bevelEnabled: false, curveSegments: 1 });
  geometry.rotateX(Math.PI / 2);          // shape (x, y) → local (x, ·, z); extrusion runs down local y
  geometry.translate(0, half / 2, 0);     // centred on the beam plane
  geometry.computeBoundingBox();
  // The transform dock reads width/height from the geometry parameters (local size × scale = world size).
  geometry.parameters = { ...geometry.parameters, width: geometry.boundingBox.max.x - geometry.boundingBox.min.x, height: half };

  const mesh = el.mesh;
  mesh.geometry?.dispose();
  mesh.geometry = geometry;
  // Glass that turns more mirror-like as the fixed reflectance rises. Every face is hit from either side
  // (light leaves through a back face), hence DoubleSide.
  const r = p.surface === 'ratio' ? p.reflectance : 0.04;
  mesh.material?.dispose?.();
  mesh.material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x9bd8ff).lerp(new THREE.Color(0xdfe7f0), r), metalness: 0.05 + 0.9 * r, roughness: 0.15 - 0.03 * r,
    transparent: r < 0.99, opacity: 0.38 + 0.6 * r, depthWrite: r >= 0.99, side: THREE.DoubleSide
  });

  const oldEdges = mesh.children.find(child => child.userData.isShapeEdges);
  if (oldEdges) { mesh.remove(oldEdges); oldEdges.geometry.dispose(); oldEdges.material.dispose(); }
  const edges = addOutline(mesh, new THREE.LineBasicMaterial({
    color: new THREE.Color(0x9bd8ff).lerp(new THREE.Color(0xffffff), r), transparent: true, opacity: 0.85 - 0.3 * r
  }), 25);
  edges.userData.isShapeEdges = true;

  placeCustomShapeLabel(el);
}

/** Short material description: "n=1.50", "N-BK7", "Sellmeier" (custom) or the data file's name. */
export function customShapeMaterialName(p) {
  if (p.dispersion === 'sellmeier') return p.sellmeierMaterial === CUSTOM_SELLMEIER ? 'Sellmeier' : p.sellmeierMaterial;
  if (p.dispersion === 'table' && p.dispersionTable?.length) return p.dispersionSource?.replace(/\.[^.]+$/, '') || 'n(λ) data';
  return `n=${(Number(p.n) || 1.5).toFixed(2)}`;
}

// Keep the label above the top face (label offsets are in the element's local, half-size units).
function placeCustomShapeLabel(el) {
  const label = el.mesh.children.find(child => child.isSprite);
  if (label) label.position.y = Math.max(0.0025, el.props.thickness / 4 + 0.0012);
}

export function makeCustomShape({ points, thickness = 0.005, n = 1.5, surface = 'ratio', curvedFaces, reflectance, material, label,
  dispersion, sellmeierMaterial, sellmeierCustom, dispersionTable, dispersionSource } = {}) {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  const el = {
    id: ELEMENT_ID++, type: 'customShape', mesh,
    props: { points: customOutline(points), thickness, n, surface, curvedFaces, reflectance, material, label,
      dispersion, sellmeierMaterial, sellmeierCustom, dispersionTable, dispersionSource },
    abcd(q){ return q; }, jones(j){ return j; }
  };
  mesh.userData.element = el;
  refreshCustomShapeVisual(el);
  updateElementLabel(el);
  placeCustomShapeLabel(el);
  return el;
}

export function makeMultimeter({label} = {}){
  const mesh = makePanel(0.0034, 0.0034, meterWindow);
  const el = {
    id: ELEMENT_ID++, type:"multimeter", mesh, props:{ label },
    abcd(q){ return q; }, jones(j){ return j; }
  };
  mesh.userData.element = el;
  updateElementLabel(el);
  // Keep the label off the middle of the sensing window in a top view.
  mesh.children.find(child => child.isSprite).position.set(0.0022, 0.0007, 0);
  return el;
}

export function updateElementLabel(el){
    const customLabel = el.props.label;
    const hasCustomLabel = customLabel != null && customLabel.trim() !== '';
    const fmtMm = (m, digits = 1) => Number.isFinite(m) ? (m * 1000).toFixed(digits) : "inf";
    const fmtNum = (v, digits = 2, fallback = "inf") => Number.isFinite(v) ? Number(v).toFixed(digits) : fallback;
    const fmtRadius = r => Number.isFinite(r) ? `${fmtMm(r)} mm` : "flat";

    const defaultText =
        el.type === "lens" ? `Thin Lens f=${(el.props.f * 1000).toFixed(1)} mm` :
        el.type === "thickLens" ? `Thick Lens (R1=${fmtRadius(thickLensRadius(el, 'front'))}, R2=${fmtRadius(thickLensRadius(el, 'back'))}, n=${fmtNum(el.props.n, 2, "1.50")}, t=${fmtMm(el.props.thickness, 2)} mm)` :
        el.type === "mirror" ? (
            el.props.dichroic ?
            (el.props.flat ? `Mirror (Dichroic)` : `Mirror (R=${(el.props.R * 1000).toFixed(1)} mm, Dichroic)`) :
            (el.props.flat ? `Mirror (flat, R=${Math.round((el.props.refl ?? 1) * 100)}%)` : `Mirror (R=${(el.props.R * 1000).toFixed(1)} mm, R=${Math.round((el.props.refl ?? 1) * 100)}%)`)
        ) :
        el.type === "polarizer" ? `Polarizer` :
        el.type === "waveplate" ? (el.props.type === 'Custom' ? `Waveplate (Δ=${THREE.MathUtils.radToDeg(el.props.delta || 0).toFixed(1)}°)`: `Waveplate (${el.props.type})`) :
        el.type === "beamSplitter" ? (el.props.polarizing ? `PBS (T=${el.props.polTransmit[0]})` : `Beam Splitter R=${Math.round(el.props.R * 100)}%`) :
        el.type === "beamBlock" ? `Beam Block` :
        el.type === "iris" ? `Iris` :
        el.type === "grating" ? `Grating (${el.props.mode === "reflective" ? "R" : "T"}, d=${(el.props.d_um).toFixed(3)}µm, ±${el.props.orders|0})` :
        el.type === "multimeter" ? `Detector` :
        el.type === "faraday" ? `Faraday (${el.props.phiDeg}°)` :
        el.type === "customShape" ? `Shape (${customShapeMaterialName(el.props)}, ${el.props.surface === 'fresnel' ? 'Fresnel' : `R=${Math.round((el.props.reflectance ?? 0) * 100)}%`})` : "";

    updateObjectLabel(el.mesh, hasCustomLabel ? customLabel : defaultText);
    // Keep the beam visible through the window when looking down on the bench.
    if (['lens', 'thickLens', 'polarizer', 'waveplate', 'faraday', 'beamSplitter', 'grating'].includes(el.type)) {
        const { width, height } = el.mesh.geometry.parameters;
        const label = el.mesh.children.find(child => child.isSprite);
        // A reflective grating fans orders out along both sides of the plate.
        if (el.type === 'grating' && el.props.mode === 'reflective') label.position.set(0, height * 0.6, 0);
        else label.position.set(width * 0.62, height * 0.8, 0);
    }
}
