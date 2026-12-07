/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// propagation.js - handles ray marching, Gaussian beam physics, and ribbon generation
import * as THREE from 'three';
import { AstigmaticBeam, Complex, abcd, jNorm, parseJonesComponent } from './optics.js?v=1.1.0';
import { buildRibbon } from './ribbon.js?v=1.1.0';
import { buildTransverseBasis } from './beam-frame.js?v=1.1.0';
import * as pol from './polarization.js?v=1.1.0';
import { shapeIndex } from './dispersion.js?v=1.1.0';

const POL_SPACING = 0.005;
const LAMBDA_KEY = "\u03bb";
const MAX_RAY_SEEDS = 800;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/* ========= Wavelength to Color Helper ========= */
function wavelengthNmToHex(nm){
  const min = 400, max = 800, span = max - min;
  if (!Number.isFinite(nm)) nm = 550;
  const lambdaNm = min + ((nm - min) % span + span) % span;
  let R=0, G=0, B=0;
  if (lambdaNm < 450) { R=(450-lambdaNm)/50; B=1; }
  else if (lambdaNm < 490) { G=(lambdaNm-450)/40; B=1; }
  else if (lambdaNm < 540) { G=1; B=(540-lambdaNm)/50; }
  else if (lambdaNm < 590) { R=(lambdaNm-540)/50; G=1; }
  else if (lambdaNm < 650) { R=1; G=(650-lambdaNm)/60; }
  else { R=1; }
  const g=v=>Math.pow(Math.max(0,v),0.8), b=x=>Math.round(g(x)*255);
  return (b(R)<<16)|(b(G)<<8)|b(B);
}

/* ========= Polarization Helpers ========= */
function jonesFrom(preset, exStr, eyStr){
  if(preset==="Linear X") return [new Complex(1,0), new Complex(0,0)];
  if(preset==="Linear Y") return [new Complex(0,0), new Complex(1,0)];
  if(preset==="+45Â°" || preset==="+45°"){ const a=1/Math.sqrt(2); return [new Complex(a,0), new Complex(a,0)]; }
  if(preset==="-45Â°" || preset==="-45°"){ const a=1/Math.sqrt(2); return [new Complex(a,0), new Complex(-a,0)]; }
  if(preset==="RHC"){ const a=1/Math.sqrt(2); return [new Complex(a,0), new Complex(0,-a)]; }
  if(preset==="LHC"){ const a=1/Math.sqrt(2); return [new Complex(a,0), new Complex(0,a)]; }
  return [parseJonesComponent(exStr), parseJonesComponent(eyStr)];
}

function polEllipseAngles(J){
  // Normalize before squaring so the polarization angles stay independent of intensity.
  const norm = jNorm(J) || 1;
  const ar = J[0].re / norm, ai = J[0].im / norm;
  const br = J[1].re / norm, bi = J[1].im / norm;
  const ax2 = ar*ar + ai*ai, ay2 = br*br + bi*bi;
  const re_abStar = ar*br + ai*bi, im_abStar = -ar*bi + ai*br;
  const S0 = ax2 + ay2, S1 = ax2 - ay2, S2 = 2 * re_abStar, S3 = 2 * im_abStar;
  return {
    psiDeg: 0.5 * Math.atan2(S2, S1) * 180/Math.PI,
    chiDeg: 0.5 * Math.asin(Math.max(-1, Math.min(1, S0 ? S3/S0 : 0))) * 180/Math.PI
  };
}

/* ========= Physics Helpers ========= */
function gaussianIrisTransmission(radius, width, offset, normal, direction){
  const cosine = Math.abs(normal.dot(direction));
  if (cosine === 0) return 0;
  const offsetLength = offset.length();
  const circular = typeof width === 'number';
  const radialScale = circular ? width : Math.sqrt(width.xx + width.yy);
  // Gaussian power beyond five beam radii is below floating-point precision.
  if ((radius - offsetLength) * cosine > 5 * radialScale) return 1;

  // The opening projects to an ellipse in the plane perpendicular to the beam.
  const major = new THREE.Vector3().crossVectors(normal, direction).normalize();
  if (!circular && major.lengthSq() === 0) major.copy(buildTransverseBasis(direction, width.up).v);
  const minor = new THREE.Vector3().crossVectors(normal, major);
  const x = (major.lengthSq() ? offset.dot(major) : offsetLength) / radialScale;
  const y = offset.dot(minor) / radialScale;
  const aperture = radius / radialScale;

  let projectedWidth = (dx, dy) => Math.hypot(dx, cosine * dy);
  let areaScale = 1;
  if (!circular) {
    const { u, v } = buildTransverseBasis(direction, width.up);
    const mx = major.dot(v), my = major.dot(u), nx = minor.dot(v), ny = minor.dot(u);
    const norm = radialScale * radialScale;
    const xx = width.xx / norm, xy = width.xy / norm, yy = width.yy / norm;
    const det = xx * yy - xy * xy;
    if (det <= 0) return 0;
    areaScale = Math.sqrt(det);
    projectedWidth = (dx, dy) => {
      const vx = mx * dx + nx * dy;
      const vy = my * dx + ny * dy;
      return Math.sqrt(Math.max(0, (yy * vx * vx - 2 * xy * vx * vy + xx * vy * vy) / det));
    };
  }
  const distance = Math.hypot(x, y);
  const halfSpan = distance > aperture ? Math.asin(aperture / distance) : Math.PI;
  const startAngle = Math.atan2(-y, -x) - halfSpan;
  const samples = 64;
  const step = 2 * halfSpan / samples;
  let power = 0;

  // Integrate the radial Gaussian exactly along each sampled direction.
  for (let i = 0; i < samples; i++) {
    const theta = startAngle + (i + 0.5) * step;
    const dx = Math.cos(theta), dy = Math.sin(theta);
    const cross = x * dy - y * dx;
    const discriminant = aperture * aperture - cross * cross;
    if (discriminant <= 0) continue;

    const along = x * dx + y * dy;
    const root = Math.sqrt(discriminant);
    const projection = projectedWidth(dx, dy);
    const far = (root - along) * projection;
    const near = Math.max(0, (-root - along) * projection);
    if (far > near) {
      const radialPower = Math.exp(-2 * near * near) * -Math.expm1(-2 * (far - near) * (far + near));
      power += radialPower * cosine / (areaScale * projection * projection);
    }
  }
  return THREE.MathUtils.clamp(power * step / (2 * Math.PI), 0, 1);
}

function getThickLensIndex(el){
  const n = Number(el.props.n ?? 1.5);
  return (Number.isFinite(n) && n > 0) ? n : 1.5;
}

function _elementWorldNormal(el){
  const worldQ = el.mesh.getWorldQuaternion(new THREE.Quaternion());
  return new THREE.Vector3(0,0,1).applyQuaternion(worldQ).normalize();
}

function reflectAcrossElementNormal(dirv, el){
  const nWorld = _elementWorldNormal(el);
  return dirv.clone().sub(nWorld.clone().multiplyScalar(2 * dirv.dot(nWorld))).normalize();
}
function _hitWorldNormal(hit, el){
  if (hit && hit.face && hit.object) {
    const n = hit.face.normal.clone();
    n.transformDirection(hit.object.matrixWorld).normalize();
    return n;
  }
  // Fallback: element's +z normal in world space
  return _elementWorldNormal(el);
}

function reflectAcrossHitNormal(dirv, hit, el){
  const nWorld = _hitWorldNormal(hit, el);
  const n = nWorld.clone();
  // Ensure normal points against incoming direction
  if (dirv.dot(n) > 0) n.multiplyScalar(-1);
  return dirv.clone().sub(n.multiplyScalar(2 * dirv.dot(n))).normalize();
}

function refractAcrossHitNormal(dirv, hit, n1, n2, el){
  const nWorld = _hitWorldNormal(hit, el);
  let n = nWorld.clone();
  // Normal should point against incoming ray
  if (dirv.dot(n) > 0) n.multiplyScalar(-1);

  const eta  = n1 / n2;
  const cosI = -dirv.dot(n);               // > 0 by construction
  const sin2T = eta * eta * (1 - cosI * cosI);

  if (sin2T > 1) {
    // Total internal reflection: return *reflected* direction and flag it.
    const reflDir = dirv.clone()
      .sub(n.multiplyScalar(2 * dirv.dot(n)))
      .normalize();
    return { dir: reflDir, tir: true };
  }

  const cosT = Math.sqrt(1 - sin2T);
  const dirOut = dirv.clone().multiplyScalar(eta)
    .add(n.multiplyScalar(eta * cosI - cosT))
    .normalize();

  return { dir: dirOut, tir: false };
}

function _reflectVectorAcrossNormal(vec, normal){
  return vec.clone().sub(normal.clone().multiplyScalar(2 * vec.dot(normal)));
}

function turnBeam(path, newDir, oldDir = path.dir){
  if (path.beamUp) {
    const rotation = new THREE.Quaternion().setFromUnitVectors(oldDir, newDir);
    path.beamUp = path.beamUp.clone().applyQuaternion(rotation);
  }
  path.dir = newDir;
}

function sphericalMirrorFocalLengths(radius, incoming, normal){
  if (!Number.isFinite(radius) || Math.abs(radius) < 1e-9) return null;
  const cosine = Math.abs(incoming.dot(normal));
  if (cosine === 0) return null;
  const c = cosine >= 1 - 4 * Number.EPSILON ? 1 : cosine;
  return [radius * c / 2, radius / (2 * c)];
}

function reflectBeamProfile(input, output, normal, focalLengths = null){
  if (input.beamModel === "rays") return;
  const q = input.q;
  if (focalLengths && focalLengths[0] !== focalLengths[1]) {
    const sagittal = new THREE.Vector3().crossVectors(input.dir, normal).normalize();
    let beam = q;
    if (q instanceof AstigmaticBeam) {
      const basis = buildTransverseBasis(input.dir, input.beamUp);
      const tangential = new THREE.Vector3().crossVectors(sagittal, input.dir);
      beam = q.rotate(tangential.dot(basis.v), tangential.dot(basis.u));
    } else {
      beam = AstigmaticBeam.fromQ(q);
    }
    output.beamUp = sagittal;
    output.astigmaticAxes = ['T', 'S'];
    output.q = beam.reflect().focus(1 / focalLengths[0], 1 / focalLengths[1]);
    return;
  }

  if (q instanceof AstigmaticBeam) {
    output.beamUp = _reflectVectorAcrossNormal(input.beamUp, normal);
    // The reflected transverse frame reverses its tangential coordinate to stay right-handed.
    output.q = q.reflect();
  }
  if (focalLengths) output.q = abcd(output.q, 1, 0, -1 / focalLengths[0], 1);
}

function collectCaustic(path, wavelengthNm){
  const { launch, hits, route } = path.caustic;
  const hitsAt = new Map(hits.map(hit => [hit.index, hit]));
  const samples = [];
  let distance = 0;
  let previousPoint = path.pts[0];
  for (let i = 0; i < path.pts.length && path.amps[i] > 0; i++) {
    const inputHit = hitsAt.get(i);
    const point = inputHit?.point ?? path.pts[i];
    const step = point.distanceTo(previousPoint);
    const outputHit = !inputHit && step < 1e-10 ? hitsAt.get(i - 1) : undefined;
    if (!outputHit) distance += step;
    previousPoint = point;
    const width = path.widths[i];
    const split = typeof width !== 'number';
    samples.push({
      distanceMm: distance * 1e3,
      tangentialUm: (split ? Math.sqrt(width.xx) : width) * 1e6,
      sagittalUm: (split ? Math.sqrt(width.yy) : width) * 1e6,
      split,
      intensity: path.amps[i] ** 2,
      hit: inputHit || outputHit,
      event: inputHit ? 'Incident' : outputHit ? 'Outgoing' : ''
    });
  }
  return { launch, wavelengthNm, route, samples, axes: path.astigmaticAxes ?? ['T', 'S'] };
}

function _cloneBasisUp(path){
  return path?.basisUp?.isVector3 ? path.basisUp.clone() : WORLD_UP.clone();
}

function _projectBasisUp(dir, basisUp){
  return buildTransverseBasis(dir, basisUp || WORLD_UP).u.clone();
}

function _jonesToWorldField(J, dir, basisUp){
  const { u, v } = buildTransverseBasis(dir, basisUp);
  return {
    real: new THREE.Vector3()
      .addScaledVector(v, J[0].re)
      .addScaledVector(u, J[1].re),
    imag: new THREE.Vector3()
      .addScaledVector(v, J[0].im)
      .addScaledVector(u, J[1].im)
  };
}

function _worldFieldToJones(field, dir, basisUp){
  const { u, v } = buildTransverseBasis(dir, basisUp);
  return [
    new Complex(field.real.dot(v), field.imag.dot(v)),
    new Complex(field.real.dot(u), field.imag.dot(u))
  ];
}

function _reflectJonesWithBasis(J, inDir, outDir, normal, amplitude=1, inBasisUp=null){
  const inBasis = buildTransverseBasis(inDir, inBasisUp || WORLD_UP);
  const field = _jonesToWorldField(J, inDir, inBasis.u);
  const outBasisUp = _reflectVectorAcrossNormal(inBasis.u, normal);
  const reflectedField = {
    real: _reflectVectorAcrossNormal(field.real, normal).multiplyScalar(-amplitude),
    imag: _reflectVectorAcrossNormal(field.imag, normal).multiplyScalar(-amplitude)
  };
  return {
    J: _worldFieldToJones(reflectedField, outDir, outBasisUp),
    basisUp: _projectBasisUp(outDir, outBasisUp)
  };
}


/* ---------- Dielectric interface (custom shapes) ----------
 * Fields are complex 3D vectors { real, imag }. For every wave (incident, reflected, transmitted) the
 * s unit vector is ŝ = k̂ × n̂ (normal to the plane of incidence) and the p unit vector is p̂ = ŝ × k̂.
 * Matching tangential E and H at the interface gives, with cos θt from Snell's law (n1 sin θi = n2 sin θt):
 *   rs = (n1 cos θi − n2 cos θt) / (n1 cos θi + n2 cos θt)      ts = 2 n1 cos θi / (n1 cos θi + n2 cos θt)
 *   rp = (n2 cos θi − n1 cos θt) / (n2 cos θi + n1 cos θt)      tp = 2 n1 cos θi / (n2 cos θi + n1 cos θt)
 * Power: R = |r|², T = (n2 cos θt / n1 cos θi)·|t|², so R + T = 1. Beam power is carried by |J|², so the
 * transmitted amplitudes are scaled by √(n2 cos θt / n1 cos θi). Beyond the critical angle
 * cos θt = +i·√(sin² θt − 1) (an evanescent wave for exp(−iωt)): |rs| = |rp| = 1 and s and p pick up
 * different phases, which is what makes a Fresnel rhomb a quarter-wave retarder.
 */
function fresnelCoefficients(n1, n2, cosI) {
  const sinT2 = (n1 / n2) ** 2 * Math.max(0, 1 - cosI * cosI);
  const tir = sinT2 > 1;
  const cosT = tir ? new Complex(0, Math.sqrt(sinT2 - 1)) : new Complex(Math.sqrt(1 - sinT2), 0);
  const a = new Complex(n1 * cosI, 0), b = cosT.mul(n2);
  const c = new Complex(n2 * cosI, 0), d = cosT.mul(n1);
  const twoN1CosI = new Complex(2 * n1 * cosI, 0);
  return {
    rs: a.add(b.mul(-1)).div(a.add(b)),
    rp: c.add(d.mul(-1)).div(c.add(d)),
    ts: twoN1CosI.div(a.add(b)),
    tp: twoN1CosI.div(c.add(d)),
    // Power transmission factor n2 cos θt / (n1 cos θi); zero beyond the critical angle.
    flux: tir || cosI <= 0 ? 0 : (n2 * cosT.re) / (n1 * cosI),
    tir
  };
}

const _fieldAlong = (coefficient, axis) => ({
  real: axis.clone().multiplyScalar(coefficient.re),
  imag: axis.clone().multiplyScalar(coefficient.im)
});
const _addFields = (a, b) => ({ real: a.real.clone().add(b.real), imag: a.imag.clone().add(b.imag) });
const _project = (field, axis) => new Complex(field.real.dot(axis), field.imag.dot(axis));
const _abs2 = c => c.re * c.re + c.im * c.im;
const _phaseDeg = c => THREE.MathUtils.radToDeg(Math.atan2(c.im, c.re));

/**
 * Splits a beam at a flat dielectric face into reflected and transmitted parts.
 * mode 'fresnel' uses the Fresnel equations for the beam's own polarization; mode 'ratio' reflects a fixed
 * power fraction R (mirror-like, as BeamBench's mirrors) and transmits the rest unchanged.
 * Total internal reflection always reflects everything.
 */
function dielectricFace({ J, dir, basisUp, normal, n1, n2, mode, ratio }) {
  const k = dir.clone().normalize();
  const n = normal.clone().normalize();
  if (k.dot(n) > 0) n.negate();                       // n̂ points back into the incident medium
  const cosI = THREE.MathUtils.clamp(-k.dot(n), 0, 1);
  const aoi_deg = THREE.MathUtils.radToDeg(Math.acos(cosI));
  const kr = k.clone().addScaledVector(n, 2 * cosI).normalize();
  const eta = n1 / n2;
  const sinT2 = eta * eta * (1 - cosI * cosI);
  const tir = sinT2 > 1;
  const kt = tir ? null : k.clone().multiplyScalar(eta).addScaledVector(n, eta * cosI - Math.sqrt(1 - sinT2)).normalize();

  const inBasis = buildTransverseBasis(k, basisUp);
  const reflectedUp = _reflectVectorAcrossNormal(inBasis.u, n);
  const transmittedUp = inBasis.u;
  const power = Math.max(1e-300, _abs2(J[0]) + _abs2(J[1]));
  const out = { aoi_deg, tir, kr, kt, reflected: null, transmitted: null };

  if (mode === 'fresnel') {
    const f = fresnelCoefficients(n1, n2, cosI);
    let s = new THREE.Vector3().crossVectors(k, n);
    if (s.lengthSq() < 1e-20) s = inBasis.u.clone();  // normal incidence: any transverse axis
    s.normalize();
    const field = _jonesToWorldField(J, k, inBasis.u);
    const Es = _project(field, s), Ep = _project(field, new THREE.Vector3().crossVectors(s, k));
    const rField = _addFields(_fieldAlong(f.rs.mul(Es), s), _fieldAlong(f.rp.mul(Ep), new THREE.Vector3().crossVectors(s, kr)));
    out.reflected = { J: _worldFieldToJones(rField, kr, reflectedUp), basisUp: _projectBasisUp(kr, reflectedUp) };
    if (!tir) {
      const scale = Math.sqrt(f.flux);
      const tField = _addFields(_fieldAlong(f.ts.mul(Es).mul(scale), s), _fieldAlong(f.tp.mul(Ep).mul(scale), new THREE.Vector3().crossVectors(s, kt)));
      out.transmitted = { J: _worldFieldToJones(tField, kt, transmittedUp), basisUp: _projectBasisUp(kt, transmittedUp) };
    }
    out.Rs = _abs2(f.rs);
    out.Rp = _abs2(f.rp);
    if (tir) out.phase_deg = Math.abs(((_phaseDeg(f.rp) - _phaseDeg(f.rs) + 540) % 360) - 180);
  } else {
    const R = tir ? 1 : Math.min(1, Math.max(0, ratio));
    if (R > 0) out.reflected = { ..._reflectJonesWithBasis(J, k, kr, n, Math.sqrt(R), inBasis.u) };
    if (R < 1) out.transmitted = { J: J.map(c => c.mul(Math.sqrt(1 - R))), basisUp: _projectBasisUp(kt, transmittedUp) };
    out.Rs = out.Rp = R;
  }
  out.R = out.reflected ? (_abs2(out.reflected.J[0]) + _abs2(out.reflected.J[1])) / power : 0;
  out.T = out.transmitted ? (_abs2(out.transmitted.J[0]) + _abs2(out.transmitted.J[1])) / power : 0;
  return out;
}

/**
 * Main propagation function.
 * @param {object} context - An object containing all necessary scene and state info.
 */
export function recompute(context) {
  const {
    sources, elements, params,
    beamGroup, polGroup, tcontrols,
    ribbonMeshes, gratingLastInfo, meterLastInfo, elementLastInfo,
    addSource, removeSourceByGroup, syncSourceW0ZR,
    clampToPlaneXZ, refreshAfterRecompute, causticSource, sketchSegments, reportInteractionCount
  } = context;

  const selectedMeter = tcontrols.object?.userData?.element;
  const hadMeterReading = selectedMeter?.type === 'multimeter' && meterLastInfo.has(selectedMeter.id);
  meterLastInfo.clear();
  elementLastInfo.clear();
  // clear old ribbons & pol markers
  ribbonMeshes.forEach(m => { beamGroup.remove(m); m.geometry.dispose(); m.material.dispose(); });
  ribbonMeshes.length = 0; // Clear the array in place
  pol.beginFrame(polGroup);

  // If no sources, add a temporary one
  const activeSources = sources.length ? sources : [addSource({ position:new THREE.Vector3(0.0, 0.0, -0.0004), yawRad:0 })];
  const removeImplicitAfter = sources.length===0 ? activeSources[0] : null;

  const meshes = [];
  const lensVolumes = [];
  for (const e of elements) {
    e.mesh.updateWorldMatrix(true, true);
    if ((e.type === "thickLens" || (e.type === "mirror" && !e.props.flat)) &&
        Array.isArray(e._surfaceMeshes) &&
        e._surfaceMeshes.length) {

      meshes.push(...e._surfaceMeshes);
      if (e.type === "thickLens") {
        const front = e._surfaceMeshes.find(mesh => mesh.userData.surfaceKind === "front");
        const back = e._surfaceMeshes.find(mesh => mesh.userData.surfaceKind === "back");
        if (front && back) {
          lensVolumes.push({
            faces: [front, back],
            bounds: front.geometry.boundingBox.clone().union(back.geometry.boundingBox).applyMatrix4(front.matrixWorld),
            axis: new THREE.Vector3(0, 0, 1).transformDirection(front.matrixWorld),
            n: getThickLensIndex(e)
          });
        }
      }
    } else {
      meshes.push(e.mesh);
    }
    if (e._substrateMesh) meshes.push(e._substrateMesh);
  }

  const volumeRay = new THREE.Raycaster();
  const initialMediumAt = (origin) => {
    for (const { faces, bounds, axis, n } of lensVolumes) {
      if (!bounds.containsPoint(origin)) continue;
      volumeRay.set(origin, axis);
      // Along the local +z axis, the back face comes first only from inside the lens.
      const [hit] = volumeRay.intersectObjects(faces, false);
      if (hit?.object.userData.surfaceKind === "back") return n;
    }
    return 1.0;
  };


  const maxInteractions = params.unlimitedInteractions ? Infinity : params.maxSegments;
  let highestInteractionCount = 0;

  const completedPaths = [];
  const queue = [];

  const freeSpace = (q, L) => q instanceof AstigmaticBeam ? q.advance(L) : q.add(L);

  /* ---- Waist location along the real beam path ----
   * A beam's waist lies |Re(q)| along the beam: behind the output point when Re(q) > 0, ahead when < 0.
   * Folds (flat mirrors, splitters, gratings, polarizers…) redirect the beam without reshaping it, so the
   * waist must be found by following the traced segments, not by extrapolating the outgoing direction.
   * Each path keeps `waistTrail`: the points where it was folded since it was last reshaped (or launched).
   * Waists ahead of an element are resolved as the beam propagates (`pendingWaists`). A waist that lies
   * beyond the element that formed it, or that the beam never reaches, is virtual and is placed on the
   * straight continuation of the beam at that element. */
  const beamAxes = q => q instanceof AstigmaticBeam
    ? q.waists().map(axis => [axis.offset, axis.rayleigh])
    : [[q.re, q.im]];
  const sameBeam = (a, b) => {
    if (a === b) return true;
    if (!a || !b) return false;
    const A = beamAxes(a), B = beamAxes(b);
    for (let i = 0; i < Math.max(A.length, B.length); i++) {
      const x = A[Math.min(i, A.length - 1)], y = B[Math.min(i, B.length - 1)];
      for (let k = 0; k < 2; k++) {
        const u = x[k], v = y[k];
        if (!Number.isFinite(u) || !Number.isFinite(v)) { if (u !== v) return false; continue; }
        if (Math.abs(u - v) > 1e-12 + 1e-7 * Math.max(Math.abs(u), Math.abs(v))) return false;
      }
    }
    return true;
  };
  // Fold points of `p` including the element it is currently interacting with.
  const effectiveTrail = p => {
    const ctx = p.hitContext;
    if (!ctx) return p.waistTrail ?? [p.pos.clone()];
    return sameBeam(ctx.qAtHit, p.q) ? [...(ctx.trail ?? []), ctx.point] : [ctx.point];
  };
  const setWaistTarget = (state, pointM) => { state.target.copy(pointM).multiplyScalar(1e3); };
  // Commit the current interaction: extend or restart the fold trail, and settle waists the beam can no longer reach.
  const settleTrail = p => {
    const ctx = p.hitContext;
    if (!ctx) return;
    const reshaped = !sameBeam(ctx.qAtHit, p.q);
    p.waistTrail = effectiveTrail(p);
    if (reshaped && p.pendingWaists?.length) {
      p.pendingWaists = p.pendingWaists.filter(req => {
        if (req.origin === ctx) return true; // formed by this element: describes the new beam
        if (!req.state.resolved) setWaistTarget(req.state, ctx.point.clone().addScaledVector(ctx.incomingDir, req.remaining));
        return false;
      });
    }
    p.hitContext = null;
  };
  // Move pending (downstream) waists along a straight segment of length L starting at p.pos.
  const advancePendingWaists = (p, L) => {
    if (!p.pendingWaists?.length) return;
    p.pendingWaists = p.pendingWaists.filter(req => {
      if (req.state.resolved) return false;
      if (req.remaining <= L) {
        setWaistTarget(req.state, p.pos.clone().addScaledVector(p.dir, req.remaining));
        req.state.resolved = true;
        return false;
      }
      req.remaining -= L;
      return true;
    });
  };
  // The path ended before reaching these waists: place them on the straight continuation.
  // Not marked resolved, so a sibling branch that does reach the waist still wins.
  const finalizePendingWaists = p => {
    for (const req of p.pendingWaists ?? []) {
      if (!req.state.resolved) setWaistTarget(req.state, p.pos.clone().addScaledVector(p.dir, req.remaining));
    }
    p.pendingWaists = [];
  };
  // Waist position (mm) for a beam leaving `outputPoint` whose waist is `offset` (= Re(q)) behind it.
  const locateWaist = (p, outputPoint, offset) => {
    if (!Number.isFinite(offset)) return null;
    if (offset < 0) {
      // Ahead: straight-line estimate now; refined along the real path as the beam propagates.
      const state = { target: outputPoint.clone().addScaledVector(p.dir, -offset).multiplyScalar(1e3), resolved: false };
      (p.pendingWaists ??= []).push({ state, remaining: -offset, origin: p.hitContext });
      return state.target;
    }
    // Behind: walk back through the fold points.
    const trail = effectiveTrail(p);
    let remaining = offset;
    let from = outputPoint;
    for (let i = trail.length - 1; i >= 0; i--) {
      const to = trail[i];
      const length = from.distanceTo(to);
      if (length < 1e-12) { from = to; continue; }
      if (remaining <= length) return from.clone().lerp(to, remaining / length).multiplyScalar(1e3);
      remaining -= length;
      from = to;
    }
    // Beyond the element that formed this beam: virtual waist on the beam's straight line behind it.
    const back = trail.length >= 2 ? trail[0].clone().sub(trail[1]).normalize() : p.dir.clone().negate();
    return from.clone().addScaledVector(back, remaining).multiplyScalar(1e3);
  };
  const wFromQ = (qval, wavelength, M2=1.0)=>{
    const inv = qval.inv();
    const denom = Math.abs(inv.im) * Math.PI || 1e-18;
    return Math.sqrt(M2) * Math.sqrt( wavelength / denom );
  };
  const getPathLambda = (p) => {
    const lambda = p?.[LAMBDA_KEY];
    return Number.isFinite(lambda) ? lambda : 532e-9;
  };
  const widthFor = (p, qOverride = null) => {
    if (p?.beamModel === "rays") {
      return Math.max(1e-9, Number(p.rayRadius_m) || 1e-6);
    }
    const q = qOverride || p.q;
    if (q instanceof AstigmaticBeam) {
      const { xx, xy, yy } = q.profile();
      const scale = getPathLambda(p) * p.M2 / Math.PI;
      return { xx: xx * scale, xy: xy * scale, yy: yy * scale, up: p.beamUp };
    }
    return wFromQ(q, getPathLambda(p), p.M2);
  };
  const computeBeamMetrics = (p, outputPoint = p.pos) => {
    const aRel = jNorm(p.J) / p.Jnorm;
    const Irel = aRel * aRel;
    const polAngles = polEllipseAngles(p.J);

    if (p?.beamModel === "rays") {
      const w_um = widthFor(p) * 1e6;
      return {
        w_um,
        w0_um: w_um,
        R_mm: Infinity,
        Irel,
        psi_deg: polAngles.psiDeg,
        chi_deg: polAngles.chiDeg,
        z_to_waist_mm: Infinity,
        waistPosition_mm: null,
        zR_mm: Infinity
      };
    }

    if (p.q instanceof AstigmaticBeam) {
      const scale = getPathLambda(p) * p.M2 / Math.PI;
      const astigmatism = p.q.waists().map(axis => ({
        w_um: Math.sqrt(axis.widthSq * scale) * 1e6,
        w0_um: Math.sqrt(axis.waistSq * scale) * 1e6,
        R_mm: axis.curvature * 1e3,
        z_to_waist_mm: axis.offset * 1e3,
        waistPosition_mm: locateWaist(p, outputPoint, axis.offset),
        zR_mm: axis.rayleigh * 1e3
      }));
      return { Irel, psi_deg: polAngles.psiDeg, chi_deg: polAngles.chiDeg, astigmatism, astigmatismAxes: p.astigmaticAxes ?? ['T', 'S'], waistPosition_mm: null };
    }

    const invq = p.q.inv();
    const zR_m = p.q.im;
    const lambda = getPathLambda(p);
    const w_um = widthFor(p) * 1e6;
    const w0_um = Math.sqrt(zR_m * lambda * p.M2 / Math.PI) * 1e6;
    const R_mm = (Math.abs(invq.re) < 1e-12) ? Infinity : (1 / invq.re) * 1e3;
    // Re(q) is the signed distance from the waist to the output point, measured along the beam.
    const waistPosition_mm = locateWaist(p, outputPoint, p.q.re);
    return {
      w_um,
      w0_um,
      R_mm,
      Irel,
      psi_deg: polAngles.psiDeg,
      chi_deg: polAngles.chiDeg,
      z_to_waist_mm: p.q.re * 1e3,
      waistPosition_mm,
      zR_mm: zR_m * 1e3
    };
  };
  const beamReadout = (p, metrics, extra = {}) => ({
    x_mm: p.pos.x * 1e3,
    y_mm: p.pos.y * 1e3,
    z_mm: p.pos.z * 1e3,
    w_um: metrics.w_um,
    w0_um: metrics.w0_um,
    R_mm: metrics.R_mm,
    psi_deg: metrics.psi_deg,
    chi_deg: metrics.chi_deg,
    z_to_waist_mm: metrics.z_to_waist_mm,
    waistPosition_mm: metrics.waistPosition_mm,
    zR_mm: metrics.zR_mm,
    astigmatism: metrics.astigmatism,
    astigmatismAxes: metrics.astigmatismAxes,
    outgoingDir: p.dir.clone(),
    basisUp: _projectBasisUp(p.dir, _cloneBasisUp(p)),
    jones: [p.J[0].clone(), p.J[1].clone()],
    ...extra
  });
  const buildRayOffsets = (apertureRadiusM, spacingM) => {
    const r = Math.max(0, Number(apertureRadiusM));
    const s = Math.max(1e-9, Number(spacingM));
    if (r <= 0) return [{ x: 0, y: 0 }];

    const out = [];
    for (let y = -r; y <= r + 1e-12; y += s) {
      for (let x = -r; x <= r + 1e-12; x += s) {
        if ((x * x + y * y) <= (r * r + 1e-15)) out.push({ x, y });
      }
    }
    if (!out.length) out.push({ x: 0, y: 0 });
    return out;
  };
  const capOffsets = (offsets, maxCount) => {
    if (offsets.length <= maxCount) return offsets;
    const n = Math.max(1, maxCount);
    const step = offsets.length / n;
    const out = [];
    for (let i = 0; i < n; i++) out.push(offsets[Math.floor(i * step)]);
    return out;
  };

  // Seed paths per source (forward & backward) â€” with broadband spectral sampling
  for (const s of activeSources) {
    clampToPlaneXZ(s.group);
    syncSourceW0ZR(s);

    const beamMode = (s.props.beamMode === "rays") ? "rays" : "gaussian";
    const lambda0 = Number(s.props.wavelength_nm) * 1e-9;
    const bandwidthNm = Math.max(0, Number(s.props.bandwidth_nm || 0));
    const intensityRel = Math.max(0, Number(s.props.intensity_rel ?? 1));
    const m2 = Math.max(1.0, Number(s.props.M2 ?? 1.0));
    const jSrc0 = jonesFrom(s.props.polPreset, s.props.customPolEx, s.props.customPolEy);
    const jNorm0 = Math.max(1e-12, jNorm(jSrc0));

    const originCenter = s.group.position.clone();
    const qSrc = s.group.getWorldQuaternion(new THREE.Quaternion());
    const axisX = new THREE.Vector3(1, 0, 0).applyQuaternion(qSrc).normalize();
    const axisY = new THREE.Vector3(0, 1, 0).applyQuaternion(qSrc).normalize();
    const dirF = new THREE.Vector3(0, 0, 1).applyQuaternion(qSrc).normalize();
    const dirB = dirF.clone().multiplyScalar(-1);

    // Build spectral samples
    let sampleCount = Math.max(1, Math.floor(Number(s.props.specSamples || 1)));
    if (bandwidthNm > 0 && (sampleCount % 2 === 0)) sampleCount += 1;
    const samples = [];
    if (bandwidthNm <= 0 || sampleCount === 1) {
      samples.push({ lambda: lambda0, weight: 1 });
    } else {
      const half = (sampleCount - 1) / 2;
      for (let i = 0; i < sampleCount; i++) {
        const frac = (i - half) / half;
        const dnm = frac * bandwidthNm * 0.5;
        const lambdaNm = (lambda0 * 1e9) + dnm;
        const lambda = Math.max(1e-12, lambdaNm * 1e-9);
        const w = Math.exp(-4 * Math.log(2) * Math.pow(dnm / bandwidthNm, 2));
        samples.push({ lambda, weight: w });
      }
      const sumW = samples.reduce((a, b) => a + b.weight, 0) || 1;
      samples.forEach(smp => smp.weight /= sumW);
    }

    const forwardLen = Math.max(0, Number(s.props.forward_cm) * 0.01);
    const backwardLen = Math.max(0, Number(s.props.backward_cm) * 0.01);
    const dirCount = (forwardLen > 0 ? 1 : 0) + (backwardLen > 0 ? 1 : 0);
    if (dirCount === 0) continue;

    if (beamMode === "rays") {
      const apertureRadiusM = Math.max(0, Number(s.props.rays_aperture_radius_mm ?? 1.0)) * 1e-3;
      const spacingM = Math.max(1, Number(s.props.rays_spacing_um ?? 600)) * 1e-6;
      const rayRadiusM = Math.max(1, Number(s.props.rays_radius_um ?? 50)) * 1e-6;

      let offsets = buildRayOffsets(apertureRadiusM, spacingM);
      const maxOffsets = Math.max(1, Math.floor(MAX_RAY_SEEDS / Math.max(1, dirCount * samples.length)));
      offsets = capOffsets(offsets, maxOffsets);
      const rayOrigins = offsets.map(({ x, y }) => {
        const origin = originCenter.clone().addScaledVector(axisX, x).addScaledVector(axisY, y);
        return { origin, nMedium: initialMediumAt(origin) };
      });

      const makeRaySeed = (rayOrigin, nMedium, dir, maxLen, sample) => {
        const scale = Math.sqrt(sample.weight * intensityRel);
        const jScaled = [
          jSrc0[0].mul(scale),
          jSrc0[1].mul(scale)
        ];
        const amp0 = jNorm(jScaled) / jNorm0;
        return {
          pos: rayOrigin.clone(),
          dir: dir.clone(),
          q: new Complex(0, 1e9), // placeholder q; rays mode keeps fixed radius
          J: [jScaled[0].clone(), jScaled[1].clone()],
          Jnorm: jNorm0,
          [LAMBDA_KEY]: sample.lambda,
          M2: m2,
          beamModel: "rays",
          rayRadius_m: rayRadiusM,
          traveled: 0,
          interactions: 0,
          lastHit: null,
          maxLen,
          pts: [rayOrigin.clone()],
          dirs: [dir.clone()],
          widths: [rayRadiusM],
          amps: [amp0],
          polSamples: [],
          polSampleCountdown: POL_SPACING / 2.0,
          nMedium,
          basisUp: axisY.clone(),
        };
      };

      for (const sample of samples) {
        for (const { origin, nMedium } of rayOrigins) {
          if (forwardLen > 0) queue.push(makeRaySeed(origin, nMedium, dirF, forwardLen, sample));
          if (backwardLen > 0) queue.push(makeRaySeed(origin, nMedium, dirB, backwardLen, sample));
        }
      }
      continue;
    }

    const w0M = Math.max(1e-9, Number(s.props.waist_w0_um) * 1e-6);
    const zRCenterM = Math.max(1e-12, Number(s.props.rayleigh_mm) * 1e-3);
    const nMedium = initialMediumAt(originCenter);
    const astigmatic = !!s.props.astigmatic;
    const makeGaussianSeed = (dir, maxLen, sample, launch) => {
      const zR = (s.lastEdited === 'w0') ? (Math.PI * w0M * w0M / sample.lambda) / m2 : zRCenterM;
      // Astigmatic sources: axis 0 is horizontal, axis 1 vertical (the source's up, used as beamUp).
      // A waist `offset` mm in front of the source gives Re(q) = -offset there; a backward launch sees it behind.
      const sign = launch === 'Backward' ? -1 : 1;
      const axisQ = (waistUm, offsetMm) => {
        const w0 = Math.max(1e-9, Number(waistUm) * 1e-6);
        return new Complex(-sign * (Number(offsetMm) || 0) * 1e-3, (Math.PI * w0 * w0 / sample.lambda) / m2);
      };
      const q0 = astigmatic
        ? AstigmaticBeam.fromAxes(axisQ(s.props.waistH_um, s.props.waistOffsetH_mm), axisQ(s.props.waistV_um, s.props.waistOffsetV_mm))
        : new Complex(0, zR);
      const jScaled = [
        jSrc0[0].mul(Math.sqrt(sample.weight * intensityRel)),
        jSrc0[1].mul(Math.sqrt(sample.weight * intensityRel))
      ];
      const amp0 = jNorm(jScaled) / jNorm0;
      const seed = {
        pos: originCenter.clone(),
        dir: dir.clone(),
        q: astigmatic ? q0 : q0.clone(),
        J: [jScaled[0].clone(), jScaled[1].clone()],
        Jnorm: jNorm0,
        [LAMBDA_KEY]: sample.lambda,
        M2: m2,
        beamModel: "gaussian",
        rayRadius_m: 0,
        traveled: 0,
        interactions: 0,
        lastHit: null,
        maxLen,
        pts: [originCenter.clone()],
        dirs: [dir.clone()],
        widths: [],
        amps: [amp0],
        polSamples: [],
        polSampleCountdown: POL_SPACING / 2.0,
        nMedium,
        basisUp: axisY.clone(),
        caustic: s === causticSource ? { launch, hits: [], route: [] } : null,
        waistTrail: [originCenter.clone()],
        pendingWaists: [],
        hitContext: null,
        beamUp: astigmatic ? axisY.clone() : undefined,
        astigmaticAxes: astigmatic ? ['H', 'V'] : undefined,
      };
      seed.widths.push(widthFor(seed));
      return seed;
    };

    for (const sample of samples) {
      if (forwardLen > 0) queue.push(makeGaussianSeed(dirF, forwardLen, sample, 'Forward'));
      if (backwardLen > 0) queue.push(makeGaussianSeed(dirB, backwardLen, sample, 'Backward'));
    }
  }
  const AMP_CUTOFF = 0.02;
  const MAX_BEAMS  = 600;

  // Grating orders using demo convention: sin(beta) = sin(alpha) - m * lambda / d
  function computeGratingOrders(el, inDir, lambda){
    const qW = el.mesh.getWorldQuaternion(new THREE.Quaternion());
    const n = new THREE.Vector3(0,0,1).applyQuaternion(qW).normalize(); // full normal
    let t  = new THREE.Vector3(1,0,0).applyQuaternion(qW);              // local +X
    t = t.sub(n.clone().multiplyScalar(t.dot(n))).normalize();          // Gramâ€“Schmidt into the grating plane
    const sinAlpha = THREE.MathUtils.clamp(inDir.dot(t), -1, 1);
    const cosAlpha = Math.abs(THREE.MathUtils.clamp(inDir.dot(n), -1, 1));
    const alpha = Math.atan2(sinAlpha, cosAlpha);
    const alphaDeg = THREE.MathUtils.radToDeg(alpha);

    const d = el.props.d_um * 1e-6;
    const M = Math.max(0, Math.floor(el.props.orders));
    const fromSide = Math.sign(inDir.dot(n)) || 1;

    const out = [];
    for(let m=-M; m<=M; m++){
      const sinBeta = sinAlpha - (m * lambda / d);
      if(Math.abs(sinBeta) > 1) continue;
      const cosBeta = Math.sqrt(Math.max(0, 1 - sinBeta*sinBeta));
      const beta = Math.atan2(sinBeta, cosBeta);
      const betaDeg = THREE.MathUtils.radToDeg(beta);
      const nComp = (el.props.mode === "reflective" ? -fromSide : fromSide) * cosBeta;
      const dirOut = n.clone().multiplyScalar(nComp).add( t.clone().multiplyScalar(sinBeta) ).normalize();
      const disp_deg_per_nm = (cosBeta > 1e-12) ? Math.abs(-m / (d * cosBeta)) * (180/Math.PI) * 1e-9 : Infinity;
      out.push({ m, dir: dirOut, betaDeg, disp_deg_per_nm });
    }
    gratingLastInfo.set(el.id, {
      alphaDeg,
      entries: out.map(o => ({ m:o.m, thetaDeg:o.betaDeg, disp_deg_per_nm:o.disp_deg_per_nm }))
    });
    return { orders: out };
  }

  const cloneBranch = (path, routeStep) => {
    const parent = path.caustic;
    return {
      pos: path.pos.clone(), q: path.q, traveled: path.traveled, lastHit: null,
      interactions: path.interactions,
      maxLen: path.maxLen, [LAMBDA_KEY]: getPathLambda(path), Jnorm: path.Jnorm, M2: path.M2,
      beamModel: path.beamModel, rayRadius_m: path.rayRadius_m,
      // Only caustic readouts need the complete history. Render the new section of each branch.
      drawStart: parent ? path.pts.length : 0,
      pts: parent ? path.pts.slice() : [], dirs: parent ? path.dirs.slice() : [],
      widths: parent ? path.widths.slice() : [], amps: parent ? path.amps.slice() : [],
      polSamples: [],
      polSampleCountdown: path.polSampleCountdown,
      nMedium: path.nMedium,
      beamUp: path.beamUp,
      basisUp: _cloneBasisUp(path),
      waistTrail: path.waistTrail,
      hitContext: path.hitContext,
      astigmaticAxes: path.astigmaticAxes,
      pendingWaists: (path.pendingWaists ?? []).map(req => ({ ...req })),
      caustic: parent && {
        parent, launch: parent.launch, hits: parent.hits.slice(),
        route: routeStep ? [...parent.route, routeStep] : parent.route
      }
    };
  };

  /**
   * Sends a beam through a flat dielectric face computed by dielectricFace(): one outgoing part continues on
   * this path (returns true); two parts split into branches, the stronger keeping the lineage (returns false).
   * `record(target)` is called with the strongest outgoing beam.
   */
  const passDielectricFace = (path, hit, face, normal, n1, n2, record) => {
    const configure = (target, part, kind) => {
      if (kind === 'reflected') {
        reflectBeamProfile(path, target, normal);
        target.dir = face.kr.clone();
        target.nMedium = n1;
      } else {
        turnBeam(target, face.kt.clone(), path.dir);
        target.nMedium = n2;
        // Flat interface: no focusing, only the index step (same convention as the thick lens faces).
        if (path.beamModel !== "rays") target.q = abcd(path.q, 1, 0, 0, n1 / n2);
      }
      target.J = part.J;
      target.basisUp = part.basisUp;
      target.lastHit = hit.object;
      target.pts.push(target.pos.clone());
      target.dirs.push(target.dir.clone());
      target.widths.push(widthFor(target));
      target.amps.push(jNorm(target.J) / target.Jnorm);
      target.pos.add(target.dir.clone().multiplyScalar(1e-6));
    };
    const parts = [['transmitted', face.transmitted], ['reflected', face.reflected]]
      .filter(([, part]) => part && jNorm(part.J) > 0)
      .sort((a, b) => jNorm(b[1].J) - jNorm(a[1].J));   // strongest first
    if (parts.length === 1) {
      configure(path, parts[0][1], parts[0][0]);
      record(path);
      return true;
    }
    parts.forEach(([kind, part], index) => {
      const branch = cloneBranch(path, kind === 'reflected' ? 'Reflected' : 'Transmitted');
      branch.traceId = index === 0 ? path.traceId : -1;
      configure(branch, part, kind);
      if (index === 0) record(branch);
      enqueueBranch(branch);
    });
    return false;
  };

  // Custom-shape surface logs (element id → faces met by the first beam lineage that reaches it).
  const shapeLogs = new Map();
  let traceCounter = 0;

  const enqueueBranch = branch => {
    if (branch.interactions < maxInteractions && jNorm(branch.J) / branch.Jnorm >= AMP_CUTOFF) {
      queue.push(branch);
    }
  };

  while(queue.length && (completedPaths.length + queue.length) < MAX_BEAMS){
    const path = queue.shift();
    path.traceId ??= ++traceCounter;

    while(path.interactions < maxInteractions && path.traveled < path.maxLen){
      settleTrail(path);
      const rc = new THREE.Raycaster(path.pos, path.dir, 1e-8, Math.max(1e-5, path.maxLen - path.traveled));
      const hits = rc.intersectObjects(meshes, false).filter(h => {
  // Only skip the *immediate* self-intersection at the same point
  if (!path.lastHit) return true;
  if (h.object !== path.lastHit) return true;
  return h.distance > 1e-7;  // tweak epsilon if needed
});

      const aHere = jNorm(path.J) / path.Jnorm;
      // Sample each waist explicitly when it falls inside the free-space segment.
      const sampleSegment = (L)=>{
        if (sketchSegments && !removeImplicitAfter && aHere > 0 && L > 0) {
          sketchSegments.push({
            from: path.pos.clone(), to: path.pos.clone().addScaledVector(path.dir, L),
            color: wavelengthNmToHex(getPathLambda(path) * 1e9), rays: path.beamModel === 'rays'
          });
        }
        // Uniformly sample polarization markers based on distance
        if (params.showPolarization && aHere > 0) {
            path.polSampleCountdown -= L;
            while(path.polSampleCountdown <= 0){
                const sampleDistInSeg = L + path.polSampleCountdown;
                const p = path.pos.clone().add(path.dir.clone().multiplyScalar(sampleDistInSeg));
                const k_phase = (2 * Math.PI) / getPathLambda(path);
                const totalDist = path.traveled + sampleDistInSeg;
                const spatialPhase = k_phase * totalDist;
                path.polSamples.push({
                  p,
                  dir: path.dir.clone(),
                  basisUp: _cloneBasisUp(path),
                  j: [path.J[0].clone(), path.J[1].clone()],
                  phase: spatialPhase,
                  wavelength: getPathLambda(path)
                });
                path.polSampleCountdown += POL_SPACING;
            }
        }

        // q(z) = q0 + z in free space for Gaussian mode. Rays mode keeps fixed radius.
        const q0 = path.q;
        const cuts = [0, L];
        if (path.beamModel !== "rays") {
          const waists = q0 instanceof AstigmaticBeam ? q0.waists().map(axis => -axis.offset) : [-q0.re];
          for (const zWaist of waists) {
            if (!Number.isFinite(zWaist) || zWaist <= 0 || zWaist >= L) continue;
            const eps = Math.max(L*1e-4, 1e-6);   // tiny guard to avoid a degenerate strip
            cuts.push(Math.max(0, zWaist - eps));
            cuts.push(zWaist);
            cuts.push(Math.min(L, zWaist + eps));
          }
        }
        cuts.sort((a,b)=>a-b);

        for (let k=0; k<cuts.length-1; k++){
          const a = cuts[k], b = cuts[k+1];
          const subL = Math.max(0, b - a);
          if (subL <= 0) continue;

          const N = Math.min(160, Math.max(10, Math.floor(subL*50)));
          for (let i=1; i<=N; i++){
            const t = a + (i/N)*subL;               // distance from current path.pos
            const qHere = (path.beamModel === "rays") ? q0 : freeSpace(q0, t);
            const p = path.pos.clone().add(path.dir.clone().multiplyScalar(t));
            path.pts.push(p);
            path.dirs.push(path.dir.clone());
            path.widths.push(widthFor(path, qHere));
            path.amps.push(aHere);
          }
        }
      };


      if(!hits.length){
        const L = path.maxLen - path.traveled;
        advancePendingWaists(path, L);
        sampleSegment(L);
        path.traveled += L;
        break;
      }

      const hit = hits[0];
      const L = hit.distance;
      path.interactions++;
      if (aHere > 0) highestInteractionCount = Math.max(highestInteractionCount, path.interactions);

      // propagate to plane
      advancePendingWaists(path, L);
      sampleSegment(L);
      path.traveled += L;
      path.pos = hit.point.clone();
      if (path.beamModel !== "rays") {
        path.q = freeSpace(path.q, L);
        path.hitContext = { qAtHit: path.q, trail: path.waistTrail, point: hit.point.clone(), incomingDir: path.dir.clone() };
      }

      const el = hit.object.userData.element;
      if (path.caustic) {
        path.caustic.hits.push({
          index: path.pts.length - 1,
          point: hit.point,
          label: el.props.label,
          type: el.type,
          surface: hit.object.userData.surfaceKind
        });
      }

      // Calculate Angle of Incidence (AOI) for any element hit
      const qW_hit = el.mesh.getWorldQuaternion(new THREE.Quaternion());
      const nWorld_hit = new THREE.Vector3(0,0,1).applyQuaternion(qW_hit).normalize();
      const cosTheta = Math.abs(path.dir.dot(nWorld_hit));
      const sinTheta = new THREE.Vector3().crossVectors(path.dir, nWorld_hit).length();
      const aoi_deg_hit = THREE.MathUtils.radToDeg(Math.atan2(sinTheta, cosTheta));
      const incomingDir_hit = path.dir.clone();

      /* ---------- Beam Block ---------- */
      if(el.type === "beamBlock"){ break; }

      /* ---------- Glass substrate behind a thin element ---------- */
      if (hit.object.userData.isSubstrate) {
        // Faces by their local normal: −z touches the thin surface, +z is the back face, the rest are edges.
        const localZ = hit.face?.normal?.z ?? 0;
        if (Math.abs(localZ) < 0.5) break;                   // edge of the slab: absorbed, like lens edges
        const nSub = Number(el.props.substrateN) >= 1 ? Number(el.props.substrateN) : 1.5;
        const n1 = path.nMedium ?? 1.0;
        const n2 = Math.abs(n1 - nSub) < 1e-6 ? 1.0 : nSub;
        const backFace = localZ > 0;
        const normal = _hitWorldNormal(hit, el);
        const face = dielectricFace({
          J: path.J, dir: path.dir, basisUp: _cloneBasisUp(path), normal, n1, n2,
          // The face against the thin surface is optically in contact with it: no reflection there.
          mode: backFace && el.props.substrateFresnel ? 'fresnel' : 'ratio', ratio: 0
        });
        const leaving = n2 < n1;
        const continues = passDielectricFace(path, hit, face, normal, n1, n2, target => {
          // The element's readout shows the beam once it has left the substrate.
          if (!leaving) return;
          try {
            const metrics = computeBeamMetrics(target);
            if (metrics.Irel >= (elementLastInfo.get(el.id)?.Irel ?? -1) - 1e-9) {
              elementLastInfo.set(el.id, { ...elementLastInfo.get(el.id), ...beamReadout(target, metrics, { Irel: metrics.Irel }) });
            }
          } catch (e) {}
        });
        if (continues) continue;
        break;
      }

      /* ---------- Custom shape: dielectric faces with a fixed R/T ratio or Fresnel R/T ---------- */
      if (el.type === "customShape") {
        // n at this beam's own wavelength, so spectral samples disperse.
        const lambdaNm = getPathLambda(path) * 1e9;
        const nGlass = shapeIndex(el.props, lambdaNm);
        const n1 = path.nMedium ?? 1.0;
        const n2 = Math.abs(n1 - nGlass) < 1e-6 ? 1.0 : nGlass;   // a beam at the glass index is inside
        const normal = _hitWorldNormal(hit, el);
        const face = dielectricFace({
          J: path.J, dir: path.dir, basisUp: _cloneBasisUp(path), normal, n1, n2,
          mode: el.props.surface === 'fresnel' ? 'fresnel' : 'ratio', ratio: Number(el.props.reflectance) || 0
        });

        // Surface log for the Inspector: the faces met by the first beam lineage that reaches this shape.
        let log = shapeLogs.get(el.id);
        if (!log) { log = { trace: path.traceId, faces: [], lambda_nm: lambdaNm, n: nGlass }; shapeLogs.set(el.id, log); }
        const logging = log.trace === path.traceId;
        if (logging && log.faces.length < 12) {
          log.faces.push({ aoi_deg: face.aoi_deg, R: face.R, T: face.T, Rs: face.Rs, Rp: face.Rp, tir: face.tir,
            phase_deg: face.phase_deg, entering: n2 > n1 });
        }
        const continues = passDielectricFace(path, hit, face, normal, n1, n2, target => {
          if (!logging && elementLastInfo.has(el.id)) return;
          try {
            const metrics = computeBeamMetrics(target);
            elementLastInfo.set(el.id, beamReadout(target, metrics, { incidence_deg: face.aoi_deg, Irel: metrics.Irel, faces: log.faces,
              glass: { lambda_nm: log.lambda_nm, n: log.n } }));
          } catch (e) {}
        });
        if (continues) continue;
        break;
      }

      if (el.type === "iris") {
        const radius = el.apertureDiameter / 2;
        const offset = hit.point.clone().sub(el.mesh.getWorldPosition(new THREE.Vector3()));
        let power = 0;
        if (radius > 0) {
          power = path.beamModel === "rays"
            ? Number(offset.lengthSq() <= radius * radius)
            : gaussianIrisTransmission(radius, widthFor(path), offset, nWorld_hit, path.dir);
        }
        if (power < 1) {
          const amplitude = Math.sqrt(power);
          path.J = path.J.map(component => component.mul(amplitude));
        }

        const metrics = computeBeamMetrics(path);
        if (metrics.Irel >= (elementLastInfo.get(el.id)?.Irel ?? -1)) {
          elementLastInfo.set(el.id, beamReadout(path, metrics, {
            aoi_deg: aoi_deg_hit,
            incomingDir: incomingDir_hit,
            Irel: metrics.Irel
          }));
        }
        if (power === 0 || metrics.Irel === 0) break;

        path.lastHit = hit.object;
        path.pts.push(path.pos.clone());
        path.dirs.push(path.dir.clone());
        path.widths.push(widthFor(path));
        path.amps.push(jNorm(path.J) / path.Jnorm);
        continue;
      }

      /* ---------- Beam Splitter / PBS ---------- */
      if(el.type === "beamSplitter"){
        const isPBS = !!el.props.polarizing;
        const wantTransmit = (el.props.polTransmit === "Vertical");

        const transmitted = cloneBranch(path, 'Transmitted');
        transmitted.dir = path.dir.clone();
        transmitted.lastHit = hit.object; // Prevent back-face reflection
        if(isPBS){
          transmitted.J = wantTransmit ? [ new Complex(0,0), path.J[1].clone() ]
                                       : [ path.J[0].clone(), new Complex(0,0) ];
        } else {
          const R = Math.min(1, Math.max(0, el.props.R ?? 0.5));
          const T = 1 - R;
          transmitted.J = [ path.J[0].mul(Math.sqrt(T)), path.J[1].mul(Math.sqrt(T)) ];
        }
        transmitted.pts.push(transmitted.pos.clone());
        transmitted.dirs.push(transmitted.dir.clone());
        transmitted.widths.push(widthFor(transmitted));
        transmitted.amps.push( jNorm(transmitted.J) / transmitted.Jnorm );
        transmitted.pos.add(transmitted.dir.clone().multiplyScalar(1e-6));

        const reflected = cloneBranch(path, 'Reflected');
        reflected.dir = reflectAcrossElementNormal(path.dir, el);
        reflected.lastHit = hit.object;
        const reflectNormal = _elementWorldNormal(el);
        reflectBeamProfile(path, reflected, reflectNormal);
        if(isPBS){
          const reflectedInputJ = wantTransmit ? [ path.J[0].clone(), new Complex(0,0) ]
                                               : [ new Complex(0,0), path.J[1].clone() ];
          const reflectedPol = _reflectJonesWithBasis(reflectedInputJ, path.dir, reflected.dir, reflectNormal, 1, _cloneBasisUp(path));
          reflected.J = reflectedPol.J;
          reflected.basisUp = reflectedPol.basisUp;
        } else {
          const R = Math.min(1, Math.max(0, el.props.R ?? 0.5));
          const reflectedPol = _reflectJonesWithBasis(path.J, path.dir, reflected.dir, reflectNormal, Math.sqrt(R), _cloneBasisUp(path));
          reflected.J = reflectedPol.J;
          reflected.basisUp = reflectedPol.basisUp;
        }
        reflected.pts.push(reflected.pos.clone());
        reflected.dirs.push(reflected.dir.clone());
        reflected.widths.push(widthFor(reflected));
        reflected.amps.push( jNorm(reflected.J) / reflected.Jnorm );
        reflected.pos.add(reflected.dir.clone().multiplyScalar(1e-6));

        // Record the stronger output branch for this splitter element
        try {
          const tI = Math.pow(jNorm(transmitted.J) / transmitted.Jnorm, 2);
          const rI = Math.pow(jNorm(reflected.J)   / reflected.Jnorm,   2);
          const best = (tI >= rI) ? transmitted : reflected;
          const metrics = computeBeamMetrics(best, hit.point);
          elementLastInfo.set(el.id, beamReadout(best, metrics, {
            aoi_deg: aoi_deg_hit,
            incomingDir: incomingDir_hit,
            Irel: (tI >= rI) ? tI : rI,
          }));
        } catch(e) {}


        enqueueBranch(transmitted);
        enqueueBranch(reflected);
        break;
      }

      /* ---------- Unified Mirror (flat/spherical) with dichroic bands ---------- */
      if (el.type === "mirror") {
      const isCurvedMirror = !el.props.flat && Number.isFinite(el.props.R);
      const nMirror = el.props.n ?? 1.5;
      const nCurr = path.nMedium ?? 1.0;
      const isInsideMirror = isCurvedMirror && (Math.abs(nCurr - nMirror) < 1e-6);
      const surfaceKind = isCurvedMirror ? (hit.object?.userData?.surfaceKind || null) : 'front';
      const isFront = (surfaceKind === 'front');

      // NEW: side wall of a spherical mirror is purely opaque (absorbing)
      if (isCurvedMirror && surfaceKind === 'side') {
        // Do not reflect or transmit; just terminate this path.
        break;
      }

  // Base reflectance from slider
  let refl = Math.min(1, Math.max(0, el.props.refl ?? 1));
  let T = 1 - refl;

  // Dichroic behavior (still defined the same way)
  if (el.props.dichroic) {
    const nm = getPathLambda(path) * 1e9;
    const inBand = (nm, band) => Number.isFinite(nm) && band && nm >= band.min && nm <= band.max;
    if (inBand(nm, el.props.reflBand_nm))      { refl = 1; T = 0; }
    else if (inBand(nm, el.props.transBand_nm)){ refl = 0; T = 1; }
    else                                       { refl = 0; T = 1; } // outside bands -> transmit
  }

  // === Only the front **curved** surface uses refl slider ===
  if (isCurvedMirror) {
    // Back and side surfaces: 100% transmissive
    // Also: front surface hit from *inside* -> no coating, transmit only
    if (!isFront || isInsideMirror) {
      refl = 0;
      T = 1;
    }
  }
  // Flat mirrors keep their original behavior (they use panel normal & refl).

  let transmitted, reflected;
  let reflectedFocalLengths = null;

  // ===== Transmitted branch (Snell) =====
    if (T > 0) {
  transmitted = cloneBranch(path, refl > 0 ? 'Transmitted' : undefined);

  if (isCurvedMirror) {
    // Use Snell's law through the local spherical surface,
    // but handle total internal reflection when it occurs.
    const n2 = isInsideMirror ? 1.0 : nMirror; // inside->air or air->mirror
    const { dir: newDir, tir } = refractAcrossHitNormal(path.dir, hit, nCurr, n2, el);
    turnBeam(transmitted, newDir, path.dir);

    if (tir) {
      // TIR: stay in the same medium (inside the mirror substrate)
      transmitted.nMedium = nCurr;
      reflectBeamProfile(path, transmitted, _hitWorldNormal(hit, el));
      // No transmission ABCD here because there is no transmitted beam.
    } else {
      transmitted.nMedium = n2;

      // Gaussian-beam update at EACH physical surface, with proper n1/n2 and R sign
      if (path.beamModel !== "rays" && typeof el.abcdTransmit === "function") {
        transmitted.q = el.abcdTransmit(transmitted.q, {
          surfaceKind: surfaceKind,
          n1: nCurr,   // index on incident side of this surface
          n2: n2       // index on transmitted side
        });
      }
    }
  } else {
    // Flat mirror transmission: no refraction or focusing
    transmitted.dir = path.dir.clone();
    transmitted.nMedium = path.nMedium;
  }

  transmitted.basisUp = _projectBasisUp(transmitted.dir, transmitted.basisUp);
  transmitted.lastHit = hit.object;
  transmitted.J = [
    path.J[0].mul(Math.sqrt(T)),
    path.J[1].mul(Math.sqrt(T))
  ];
  transmitted.pts.push(transmitted.pos.clone());
  transmitted.dirs.push(transmitted.dir.clone());
    transmitted.widths.push(widthFor(transmitted));
    transmitted.amps.push( jNorm(transmitted.J) / transmitted.Jnorm );
    transmitted.pos.add(transmitted.dir.clone().multiplyScalar(1e-6));
    enqueueBranch(transmitted);
  }


  // ===== Reflected branch =====
  if (refl > 0) {
    reflected = cloneBranch(path, T > 0 ? 'Reflected' : undefined);
    let reflectNormal;

    if (isCurvedMirror) {
      // Reflect around local surface normal
      reflectNormal = _hitWorldNormal(hit, el);
      reflected.dir = reflectAcrossHitNormal(path.dir, hit, el);
      reflected.nMedium = nCurr; // stay in same medium
    } else {
      // Flat mirror: keep old planar normal behavior
      reflectNormal = _elementWorldNormal(el);
      reflected.dir = reflectAcrossElementNormal(path.dir, el);
      reflected.nMedium = path.nMedium;
    }

    reflected.lastHit = hit.object;
    if (isCurvedMirror) reflectedFocalLengths = sphericalMirrorFocalLengths(el.props.R, path.dir, reflectNormal);
    reflectBeamProfile(path, reflected, reflectNormal, reflectedFocalLengths);

    const reflectedPol = _reflectJonesWithBasis(path.J, path.dir, reflected.dir, reflectNormal, Math.sqrt(refl), _cloneBasisUp(path));
    reflected.J = reflectedPol.J;
    reflected.basisUp = reflectedPol.basisUp;
    reflected.pts.push(reflected.pos.clone());
    reflected.dirs.push(reflected.dir.clone());
    reflected.widths.push(widthFor(reflected));
    reflected.amps.push( jNorm(reflected.J) / reflected.Jnorm );
    reflected.pos.add(reflected.dir.clone().multiplyScalar(1e-6));
    enqueueBranch(reflected);
  }

  // ===== Record strongest branch (unchanged logic) =====
  try {
    let best = null, bestI = -1;
    if (transmitted) {
      const It = Math.pow(jNorm(transmitted.J) / transmitted.Jnorm, 2);
      if (It > bestI) { best = transmitted; bestI = It; }
    }
    if (reflected) {
      const Ir = Math.pow(jNorm(reflected.J) / path.Jnorm, 2);
      if (Ir > bestI) { best = reflected; bestI = Ir; }
    }
    if (best) {
      const metrics = computeBeamMetrics(best, hit.point);
      elementLastInfo.set(el.id, beamReadout(best, metrics, {
        aoi_deg: aoi_deg_hit,
        incomingDir: incomingDir_hit,
        mirrorFocalLengths_mm: reflectedFocalLengths?.map(f => f * 1e3),
        Irel: bestI,
      }));
    }
  } catch (e) {}
  break;
}

      /* ---------- Thick Lens (transmissive; side absorbed) ---------- */
      if (el.type === "thickLens") {
        const surfaceKind = hit.object?.userData?.surfaceKind || "front";
        if (surfaceKind === "side") {
          break;
        }

        const nLens = getThickLensIndex(el);
        const nCurr = path.nMedium ?? 1.0;
        const isInsideLens = Math.abs(nCurr - nLens) < 1e-6;
        const n2 = isInsideLens ? 1.0 : nLens;

        const qW = el.mesh.getWorldQuaternion(new THREE.Quaternion());
        const lensPlusZ = new THREE.Vector3(0, 0, 1).applyQuaternion(qW).normalize();
        const dirSign = (path.dir.dot(lensPlusZ) >= 0) ? 1 : -1;

        const { dir: newDir, tir } = refractAcrossHitNormal(path.dir, hit, nCurr, n2, el);
        if (tir) {
          reflectBeamProfile(path, path, _hitWorldNormal(hit, el));
          path.dir = newDir;
        } else {
          turnBeam(path, newDir);
        }
        path.basisUp = _projectBasisUp(path.dir, _cloneBasisUp(path));

        if (!tir) {
          path.nMedium = n2;
          if (path.beamModel !== "rays" && typeof el.abcdTransmit === "function") {
            path.q = el.abcdTransmit(path.q, {
              surfaceKind: surfaceKind,
              n1: nCurr,
              n2: n2,
              dirSign: dirSign
            });
          }
        } else {
          path.nMedium = nCurr;
        }

        try {
          const metrics = computeBeamMetrics(path);
          elementLastInfo.set(el.id, beamReadout(path, metrics, {
            aoi_deg: aoi_deg_hit,
            incomingDir: incomingDir_hit,
            Irel: metrics.Irel,
          }));
        } catch (e) {}

        path.lastHit = hit.object;
        path.pts.push(path.pos.clone());
        path.dirs.push(path.dir.clone());
        path.widths.push(widthFor(path));
        path.amps.push(jNorm(path.J) / path.Jnorm);
        path.pos.add(path.dir.clone().multiplyScalar(1e-6));
        continue;
      }


      /* ---------- Diffraction grating ---------- */
      if (el.type === "grating") {
        const { orders } = computeGratingOrders(el, path.dir, getPathLambda(path));
        if (!orders.length) { break; }

        const isReflective = (el.props.mode === "reflective");
        const gain = 1 / Math.sqrt(orders.length);

        let _bestForThisGrating = null;
        for (const o of orders) {
          // If the visibility for this order is explicitly set to false, skip it.
          // If it's undefined, it defaults to visible.
          if (el.props.visibleOrders?.[o.m] === false) {
              continue;
          }
          const branch = cloneBranch(path, `Order ${o.m}`);
          if (isReflective && path.beamUp) {
            reflectBeamProfile(path, branch, _elementWorldNormal(el));
            turnBeam(branch, o.dir.clone(), reflectAcrossElementNormal(path.dir, el));
          } else {
            turnBeam(branch, o.dir.clone(), path.dir);
          }
          branch.basisUp = _projectBasisUp(branch.dir, branch.basisUp);
          branch.lastHit = hit.object; // Prevent back-face reflection/transmission

          if (isReflective) {
            // Mirror-like polarization behavior on reflection:
            // Ex gets a - sign, Ey gets a + sign (same as your mirror block)
            const phase = 1;
            branch.J = [
              path.J[0].mul(gain * phase),
              path.J[1].mul(gain * (-1 * phase))
            ];
          } else {
            // Transmissive: pass Jones unchanged (just scale amplitude)
            branch.J = [
              path.J[0].mul(gain),
              path.J[1].mul(gain)
            ];
          }

          branch.pts.push(branch.pos.clone());
          branch.dirs.push(branch.dir.clone());
          branch.widths.push(widthFor(branch));
          branch.amps.push(jNorm(branch.J) / branch.Jnorm);
          branch.pos.add(branch.dir.clone().multiplyScalar(1e-6));

          // track strongest branch for element readout
          try {
            const I = Math.pow(jNorm(branch.J) / branch.Jnorm, 2);
            if(!_bestForThisGrating || I > _bestForThisGrating.Irel){
              const metrics = computeBeamMetrics(branch, hit.point);
              _bestForThisGrating = beamReadout(branch, metrics, { Irel: I });
            }
          } catch(e) {}


          enqueueBranch(branch);
        }
        try{
          if(_bestForThisGrating){
            const infoToSet = {
              ..._bestForThisGrating,
              aoi_deg: aoi_deg_hit,
              incomingDir: incomingDir_hit,
            };
            elementLastInfo.set(el.id, infoToSet);
          }
        } catch(e) {}
        break;
      }
      
      /* ---------- Multimeter (read-only; pass-through) ---------- */
      if(el.type === "multimeter"){
        const metrics = computeBeamMetrics(path);
        const lambdaNm = getPathLambda(path) * 1e9;

        meterLastInfo.set(el.id, beamReadout(path, metrics, {
          aoi_deg: aoi_deg_hit,
          incomingDir: incomingDir_hit,
          Irel: metrics.Irel,
          wavelength_nm: lambdaNm,
        }));
        // continue propagation straight through (no change to q or J)
        path.lastHit = hit.object;
        path.pts.push(path.pos.clone());
        path.dirs.push(path.dir.clone());
        path.widths.push(widthFor(path));
        path.amps.push( jNorm(path.J) / path.Jnorm );
        path.pos.add(path.dir.clone().multiplyScalar(1e-6));
        continue; // next step
      }
      
      /* ---------- Lens (thin): symmetric 2D angular kick + q-update ---------- */
      if (el.type === "lens") {
        // Update Gaussian envelope (keep your thin-lens ABCD)
        if (path.beamModel !== "rays") {
          path.q = el.abcd(path.q);
        }

        // World-space orthonormal frame tied to the lens: (u,v) in-plane, n = normal
        const qW = el.mesh.getWorldQuaternion(new THREE.Quaternion());
        const n  = new THREE.Vector3(0,0,1).applyQuaternion(qW).normalize();

        // Pick an in-plane "seed" that isn't parallel to n, then Gram-Schmidt it
        let uSeed = new THREE.Vector3(0,1,0);                       // prefer world +Y
        if (Math.abs(uSeed.dot(n)) > 0.999) uSeed.set(1,0,0);       // fallback if near-parallel
        const u = uSeed.clone().sub(n.clone().multiplyScalar(uSeed.dot(n))).normalize();
        const v = new THREE.Vector3().crossVectors(n, u).normalize(); // completes the triad

        // Signed in-plane hit coordinates (meters) from lens center
        const c  = el.mesh.getWorldPosition(new THREE.Vector3());
        const r  = path.pos.clone().sub(c);
        const ru = r.dot(u);
        const rv = r.dot(v);

        // Paraxial slopes referenced to |dirÂ·n|  (this is what fixes the side/yaw asymmetry)
        const denom = path.dir.dot(n);
        const denomAbs = Math.max(1e-6, Math.abs(denom));
        const sgn = (denom >= 0 ? 1 : -1);     // keeps the ray going the same physical way through the plate
        const su = path.dir.dot(u) / denomAbs;
        const sv = path.dir.dot(v) / denomAbs;

        // Thin-lens map: s' = s - x/f in BOTH in-plane directions
        const f = el.props.f || 1.0;           // meters; sign handles converging/diverging
        const su2 = su - (ru / f);
        const sv2 = sv - (rv / f);

        // Rebuild a unit direction; only the n-component gets the sign
        const newDir = n.clone().multiplyScalar(sgn)
          .add(u.clone().multiplyScalar(su2))
          .add(v.clone().multiplyScalar(sv2))
          .normalize();
        turnBeam(path, newDir);
        path.basisUp = _projectBasisUp(path.dir, _cloneBasisUp(path));

        
        // Record output beam state for lens
        try{
          const metrics = computeBeamMetrics(path);
          elementLastInfo.set(el.id, beamReadout(path, metrics, {
            aoi_deg: aoi_deg_hit,
            incomingDir: incomingDir_hit,
            Irel: metrics.Irel,
          }));
        } catch(e){}

        // Record + tiny step to avoid immediately re-hitting the same plane
        path.lastHit = hit.object;
        path.pts.push(path.pos.clone());
        path.dirs.push(path.dir.clone());
        path.widths.push(widthFor(path));
        path.amps.push(jNorm(path.J) / path.Jnorm);
        path.pos.add(path.dir.clone().multiplyScalar(1e-6));
        continue; // skip the generic block
      }


      /* ---------- Other elements ---------- */
      if (path.beamModel !== "rays") {
        path.q = el.abcd(path.q);
      }
      path.J = (el.jones ? el.jones(path.J, { dir: path.dir.clone(), basisUp: _cloneBasisUp(path) }) : path.J);

      // Record output beam state for this element
      try {
        const metrics = computeBeamMetrics(path);
        elementLastInfo.set(el.id, beamReadout(path, metrics, {
          aoi_deg: aoi_deg_hit,
          incomingDir: incomingDir_hit,
          Irel: metrics.Irel,
        }));
      } catch(e) {}

      path.lastHit = null;
      path.pts.push(path.pos.clone());
      path.dirs.push(path.dir.clone());
      path.widths.push(widthFor(path));
      path.amps.push( jNorm(path.J) / path.Jnorm );
    }

    finalizePendingWaists(path);
    completedPaths.push(path);
  }

  reportInteractionCount?.(highestInteractionCount, maxInteractions);

  // Draw ribbons
  completedPaths.forEach(p=>{
    const nm = getPathLambda(p) * 1e9;
    const colorHex = wavelengthNmToHex(nm);
    const start = p.drawStart ?? 0;
    const mesh = start
      ? buildRibbon(p.pts.slice(start), p.dirs.slice(start), p.widths.slice(start), p.amps.slice(start), params.beamWidthScale, colorHex)
      : buildRibbon(p.pts, p.dirs, p.widths, p.amps, params.beamWidthScale, colorHex);
    if(mesh){ ribbonMeshes.push(mesh); beamGroup.add(mesh); }
    if(params.showPolarization){
      for (const s of p.polSamples){
        if (!pol.addMarker(polGroup, s.p, s.dir, s.j, { phase: s.phase, wavelength: s.wavelength, basisUp: s.basisUp })) break;
      }
    }
  });

  // Refresh the selected meter when it receives a beam or loses its previous reading.
  if (selectedMeter?.type === 'multimeter' && (hadMeterReading || meterLastInfo.has(selectedMeter.id))) {
    refreshAfterRecompute();
  }

  if(removeImplicitAfter){
    removeSourceByGroup(removeImplicitAfter.group);
    tcontrols.detach();
  }

  if (causticSource) {
    const continued = new Set(completedPaths.map(path => path.caustic?.parent));
    return completedPaths
      .filter(path => path.caustic && !continued.has(path.caustic))
      .map(path => collectCaustic(path, getPathLambda(path) * 1e9))
      .filter(trace => trace.samples.length > 1);
  }
}

