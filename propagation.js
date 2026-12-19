/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// propagation.js - handles ray marching, Gaussian beam physics, and ribbon generation
import * as THREE from 'three';
import { AstigmaticBeam, Complex, abcd, refractQ, jNorm, parseJonesComponent } from './optics.js?v=1.1.0';
import { buildRibbon } from './ribbon.js?v=1.1.0';
import { sectionEnvelope } from './caustic-envelope.js?v=1.1.0';
import { buildTransverseBasis, projectBeamEllipse } from './beam-frame.js?v=1.1.0';
import { createDetectorProfile, addDetectorHit } from './detector-profile.js?v=1.1.0';
import * as pol from './polarization.js?v=1.1.0';
import { shapeIndex } from './dispersion.js?v=1.1.0';
import { pointInPolygon } from './shape-geometry.js?v=1.1.0';
import { curvedPrism, cylinderAtHit, insideOutline } from './curved-outline.js?v=1.1.0';
import { DEFAULT_INTENSITY_THRESHOLD_PERCENT, sampleRayDisk, spectralSampleCount } from './ray-sampling.js?v=1.1.0';

const POL_SPACING = 0.005;
const LAMBDA_KEY = "\u03bb";
const FACE_EPS = 1e-8; // metres, also the near limit for the next raycast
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
// erf(x) via its positive-term series after factoring out exp(-x²).
// Beyond six, the difference from ±1 is below double precision.
function erf(x) {
  if (Math.abs(x) >= 6) return Math.sign(x);
  const x2 = x * x;
  let term = x, sum = x;
  for (let k = 1; k < 120; k++) {
    term *= 2 * x2 / (2 * k + 1);
    sum += term;
    if (Math.abs(term) <= Math.abs(sum) * Number.EPSILON) break;
  }
  return 2 / Math.sqrt(Math.PI) * Math.exp(-x2) * sum;
}

function gaussianIrisTransmission(radius, width, offset, normal, direction){
  const cosine = normal.dot(direction);
  if (!cosine || radius <= 0) return 0;
  const circular = typeof width === 'number';
  const xx = circular ? width * width : width.xx;
  const xy = circular ? 0 : width.xy;
  const yy = circular ? xx : width.yy;
  const distance = offset.length();
  if ((radius - distance) * Math.abs(cosine) > 5 * Math.sqrt(xx + yy)) return 1;
  if (distance === 0 && Math.abs(cosine) === 1 && xx === yy && xy === 0) {
    return -Math.expm1(-2 * radius * radius / xx);
  }

  // Project the beam ellipse along the propagation direction onto the iris.
  // Its principal radii are the square roots of the projected matrix's eigenvalues.
  const { v: ex, u: ey } = buildTransverseBasis(normal);
  const { xx: a, xy: b, yy: c, det } = projectBeamEllipse(width, direction, normal, ex, ey);
  const angle = 0.5 * Math.atan2(2 * b, a - c);
  const wide = Math.sqrt((a + c + Math.hypot(a - c, 2 * b)) / 2);
  const narrow = Math.sqrt(det) / wide;
  const x = offset.dot(ex) * Math.cos(angle) + offset.dot(ey) * Math.sin(angle);
  const y = offset.dot(ey) * Math.cos(angle) - offset.dot(ex) * Math.sin(angle);

  // Integrate each chord analytically along the wide axis. Sampling the other
  // axis in units of its own radius keeps even extremely thin beams resolved.
  const lo = Math.max(-5, (-radius - y) / narrow);
  const hi = Math.min(5, (radius - y) / narrow);
  if (!(hi > lo)) return 0;
  const mid = (hi + lo) / 2, half = (hi - lo) / 2;
  const k = Math.SQRT2 / wide;
  let previous = 0;
  for (let count = 32; count <= 1024; count *= 2) {
    const step = Math.PI / count;
    let sum = 0;
    for (let i = 0; i < count; i++) {
      // Cosine substitution smooths the square-root endpoints of the aperture.
      const theta = (i + 0.5) * step;
      const t = mid + half * Math.cos(theta);
      const h = Math.sqrt(Math.max(0, radius ** 2 - (y + narrow * t) ** 2));
      const mass = 0.5 * (erf(k * (h - x)) + erf(k * (h + x)));
      sum += Math.exp(-2 * t * t) * mass * Math.sin(theta);
    }
    const power = sum * step * half * Math.sqrt(2 / Math.PI);
    if (count > 32 && Math.abs(power - previous) < 1e-10) return THREE.MathUtils.clamp(power, 0, 1);
    previous = power;
  }
  return THREE.MathUtils.clamp(previous, 0, 1);
}

function mediumIndex(el, wavelengthNm){
  if (!el) return 1;
  if (el.type === 'customShape') return shapeIndex(el.props, wavelengthNm);
  const n = Number(el._substrateMesh ? el.props.substrateN : el.props.n);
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
    return hit.face.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld));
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

function _reflectVectorAcrossNormal(vec, normal){
  return vec.clone().sub(normal.clone().multiplyScalar(2 * vec.dot(normal)));
}

// Carry the transverse axes with the ray. Projecting the old vertical onto
// the new section would add a spurious rotation on a compound tilt.
function turnBeam(path, newDir, rotation = new THREE.Quaternion().setFromUnitVectors(path.dir, newDir)){
  if (path.beamUp) path.beamUp = path.beamUp.clone().applyQuaternion(rotation);
  path.basisUp = path.basisUp.clone().applyQuaternion(rotation);
  path.dir = newDir;
}

function sphericalMirrorFocalLengths(radius, incoming, normal){
  if (!Number.isFinite(radius) || Math.abs(radius) < 1e-9) return null;
  const cosine = Math.abs(incoming.dot(normal));
  if (cosine === 0) return null;
  const c = cosine >= 1 - 4 * Number.EPSILON ? 1 : cosine;
  return [radius * c / 2, radius / (2 * c)];
}

function beamInFrame(input, sagittal){
  if (input.q instanceof AstigmaticBeam) {
    const basis = buildTransverseBasis(input.dir, input.beamUp);
    const tangential = new THREE.Vector3().crossVectors(sagittal, input.dir);
    return input.q.rotate(tangential.dot(basis.v), tangential.dot(basis.u));
  }
  return AstigmaticBeam.fromQ(input.q);
}

function incidenceFrame(input, output, normal){
  const sagittal = new THREE.Vector3().crossVectors(input.dir, normal).normalize();
  const beam = beamInFrame(input, sagittal);
  output.beamUp = sagittal;
  output.astigmaticAxes = ['T', 'S'];
  return beam;
}

function transmitBeam(path, face, nextMedia, surface, context){
  const { normal, n2, kt: newDir } = face;
  const n1 = path.nMedium;
  if (path.beamModel !== 'rays' && n1 !== n2) {
    let cosI = THREE.MathUtils.clamp(Math.abs(path.dir.dot(normal)), 1e-12, 1);
    let cosT = THREE.MathUtils.clamp(Math.abs(newDir.dot(normal)), 1e-12, 1);
    if (Math.abs(cosI - cosT) < 1e-12) cosI = cosT = 1;
    else path.q = incidenceFrame(path, path, normal);
    path.q = surface?.abcdTransmit
      ? surface.abcdTransmit(path.q, { ...context, n1, n2, cosI, cosT })
      : refractQ(path.q, n1, n2, Infinity, cosI, cosT);
  }
  turnBeam(path, newDir, face.transmitted.rotation);
  path.J = face.transmitted.J;
  path.media = nextMedia;
  path.nMedium = n2;
}

function reflectBeamProfile(input, output, normal, focalLengths = null){
  if (input.beamModel === "rays") return;
  const q = input.q;
  if (focalLengths && focalLengths[0] !== focalLengths[1]) {
    const beam = incidenceFrame(input, output, normal);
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

// Apply the surface power after the plane-interface transform. The
// projection of the cylinder axis has zero power. Its perpendicular
// maps to the curved direction on the interface with stretch sin(a)/cos(t),
// where a is the angle between the outgoing ray and the cylinder axis.
function focusCylinder(path, surface, normal, n1, n2, reflected) {
  if (!surface || path.beamModel === 'rays' || (!reflected && n1 === n2)) return;
  const { axis, cosI, radius } = surface;
  const cosOut = Math.abs(path.dir.dot(normal));
  if (cosOut < 1e-10) return;
  const up = axis.clone().addScaledVector(path.dir, -axis.dot(path.dir));
  const stretchSq = up.lengthSq() / (cosOut * cosOut);
  const power = (reflected ? -2 * cosI : cosOut - n1 / n2 * cosI) * stretchSq / radius;
  up.normalize();
  const focused = beamInFrame(path, up).focus(power, 0);
  if (path.q instanceof AstigmaticBeam) {
    // Keep an existing measurement frame. A rolled cylinder must not swap
    // the two plotted radii at the interface by changing the axis labels.
    const basis = buildTransverseBasis(path.dir, path.beamUp);
    const across = new THREE.Vector3().crossVectors(up, path.dir);
    path.q = focused.rotate(across.dot(basis.v), -across.dot(basis.u));
    return;
  }
  path.q = focused;
  path.beamUp = up;
  path.astigmaticAxes = ['T', 'S'];
}

function collectCaustic(path, wavelengthNm, faces){
  const { launch, hits, route, launchWaists } = path.caustic;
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
  const envelope = sectionEnvelope(path, samples, faces);
  return { launch, wavelengthNm, route, launchWaists, samples, envelope, axes: path.astigmaticAxes ?? ['T', 'S'] };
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
 * Splits a beam at the local tangent plane into reflected and transmitted parts.
 * In ratio mode the amplitudes are polarization independent. Total internal
 * reflection still uses the complex Fresnel phases in both modes.
 */
function dielectricFace({ J, dir, basisUp, nMedium: n1 }, normal, n2, mode = 'ratio', ratio = 0) {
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

  // Rotating k to kt about the s axis leaves s fixed and carries p into p'.
  const rotation = kt && new THREE.Quaternion().setFromUnitVectors(k, kt);
  const out = { normal, n2, aoi_deg, tir, kr, kt, reflected: null, transmitted: null };

  if (mode === 'fresnel' || tir) {
    const inBasis = buildTransverseBasis(k, basisUp);
    const reflectedUp = _reflectVectorAcrossNormal(inBasis.u, n);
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
      const transmittedUp = inBasis.u.clone().applyQuaternion(rotation);
      out.transmitted = { J: _worldFieldToJones(tField, kt, transmittedUp), rotation };
    }
    out.Rs = _abs2(f.rs);
    out.Rp = _abs2(f.rp);
    if (tir) out.phase_deg = Math.abs(((_phaseDeg(f.rp) - _phaseDeg(f.rs) + 540) % 360) - 180);
  } else {
    const R = Math.min(1, Math.max(0, ratio));
    if (R > 0) out.reflected = _reflectJonesWithBasis(J, k, kr, n, Math.sqrt(R), basisUp);
    if (R < 1) out.transmitted = { J: R === 0 ? J : J.map(c => c.mul(Math.sqrt(1 - R))), rotation };
    out.Rs = out.Rp = out.R = R;
    out.T = 1 - R;
    return out;
  }
  const power = Math.max(1e-300, _abs2(J[0]) + _abs2(J[1]));
  out.R = out.reflected ? (_abs2(out.reflected.J[0]) + _abs2(out.reflected.J[1])) / power : 0;
  out.T = out.transmitted ? (_abs2(out.transmitted.J[0]) + _abs2(out.transmitted.J[1])) / power : 0;
  return out;
}

// Apply one outgoing wave. A lens or a mirror substrate uses the same
// dielectric interface as a glass block, with no ordinary surface loss.
function applyDielectric(path, face, nextMedia, { reflected = face.tir, surface, ...context }) {
  const { normal, n2 } = face;
  const n1 = path.nMedium;
  if (reflected) {
    reflectBeamProfile(path, path, normal);
    path.dir = face.kr;
    path.J = face.reflected.J;
    path.basisUp = face.reflected.basisUp;
  } else {
    transmitBeam(path, face, nextMedia, surface, context);
  }
  focusCylinder(path, face.cylinder, normal, n1, n2, reflected);
}

// The polarizer projects onto its transmission axis in the incoming beam's
// basis. Subtract that complex field before rotating the remainder on reflection.
function splitPolarizer(path, el) {
  const transmitted = el.jones(path.J, path);
  const reflected = path.J.map((c, i) => new Complex(c.re - transmitted[i].re, c.im - transmitted[i].im));
  // Suppress roundoff for aligned input even when the intensity threshold is zero.
  if (jNorm(reflected) <= 8 * Number.EPSILON * jNorm(path.J)) return null;
  return { up: path.basisUp, transmitted, reflected };
}

// Resolve the complex field in the splitter's own transverse frame. The
// incident beam may have acquired a different vertical after any 3D fold.
function splitPolarization(path, panelUp, transmitVertical) {
  const up = buildTransverseBasis(path.dir, panelUp).u;
  const field = _jonesToWorldField(path.J, path.dir, path.basisUp);
  const [h, v] = _worldFieldToJones(field, path.dir, up);
  const residual = 8 * Number.EPSILON * jNorm(path.J);
  const horizontal = [Math.hypot(h.re, h.im) <= residual ? new Complex() : h, new Complex()];
  const vertical = [new Complex(), Math.hypot(v.re, v.im) <= residual ? new Complex() : v];
  return { up, transmitted: transmitVertical ? vertical : horizontal, reflected: transmitVertical ? horizontal : vertical };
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
    syncSourceW0ZR,
    refreshAfterRecompute, causticSource, sketchSegments, reportInteractionCount
  } = context;

  const selectedMeter = tcontrols.object?.userData?.element;
  const hadMeterReading = selectedMeter?.type === 'multimeter' && meterLastInfo.has(selectedMeter.id);
  meterLastInfo.clear();
  elementLastInfo.clear();
  gratingLastInfo?.clear();
  // clear old ribbons & pol markers
  ribbonMeshes.forEach(m => { beamGroup.remove(m); m.geometry.dispose(); m.material.dispose(); });
  ribbonMeshes.length = 0; // Clear the array in place
  pol.beginFrame(polGroup);

  const meshes = [];
  const volumes = [];
  const volumeFaces = new Map();
  const volumeRay = new THREE.Raycaster();
  const registerVolume = (el, faces, bounds, contains) => {
    for (const mesh of faces) volumeFaces.set(mesh, el);
    const size = bounds.getSize(new THREE.Vector3());
    volumes.push({ el, contains, volume: size.x * size.y * size.z });
  };
  const registerPrism = (el, mesh) => {
    const inverse = mesh.matrixWorld.clone().invert();
    const outline = el.type === 'customShape' && el.outline;
    meshes.push(outline ? curvedPrism(el, inverse) : mesh);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    registerVolume(el, [mesh], bounds, origin => {
      const p = origin.clone().applyMatrix4(inverse);
      if (outline) return Math.abs(p.y) <= el.props.thickness / 4 && insideOutline(outline, 2 * p.z, 2 * p.x);
      if (!mesh.geometry.boundingBox.containsPoint(p)) return false;
      // The extruded outline is stored at half scale in the local z,x plane.
      return mesh.userData.isSubstrate || pointInPolygon([2 * p.z, 2 * p.x], el.props.points);
    });
  };
  for (const e of elements) {
    e.mesh.updateWorldMatrix(true, true);
    if ((e.type === "thickLens" || (e.type === "mirror" && !e.props.flat)) &&
        Array.isArray(e._surfaceMeshes) &&
        e._surfaceMeshes.length) {

      meshes.push(...e._surfaceMeshes);
      const front = e._surfaceMeshes.find(mesh => mesh.userData.surfaceKind === "front");
      const back = e._surfaceMeshes.find(mesh => mesh.userData.surfaceKind === "back");
      if (front && back) {
        const bounds = front.geometry.boundingBox.clone().union(back.geometry.boundingBox).applyMatrix4(front.matrixWorld);
        const inverse = e.type === 'thickLens' ? front.matrixWorld.clone().invert() : null;
        const axis = _elementWorldNormal(e);
        registerVolume(e, [front, back], bounds, origin => {
          if (inverse) return e.containsLocalPoint(origin.clone().applyMatrix4(inverse));
          if (!bounds.containsPoint(origin)) return false;
          volumeRay.set(origin, axis);
          const [hit] = volumeRay.intersectObjects([front, back], false);
          return hit?.object === back;
        });
      }
    } else if (e.type === 'customShape') {
      registerPrism(e, e.mesh);
    } else {
      meshes.push(e.mesh);
    }
    if (e._substrateMesh) registerPrism(e, e._substrateMesh);
  }

  // For nested solids, an enclosing world bounding box is at least as large
  // as the enclosed one. Keep the innermost medium last, regardless of load order.
  volumes.sort((a, b) => b.volume - a.volume);
  const initialMediaAt = origin => volumes.filter(v => v.contains(origin)).map(v => v.el);


  const maxInteractions = params.unlimitedInteractions ? Infinity : params.maxSegments;
  // Stop before sampling a segment so ribbons, sketches, caustics and detectors
  // all use the same paths. Allow roundoff at equality (e.g. T = 1 - 0.9996).
  const threshold = params.intensityThresholdPercent ?? DEFAULT_INTENSITY_THRESHOLD_PERCENT;
  const minAmplitude = Math.sqrt(threshold / 100) * (1 - 1e-12);
  const canTrace = amplitude => amplitude > 0 && amplitude >= minAmplitude;
  let highestInteractionCount = 0;

  const completedPaths = [];
  const queue = [];
  // Incident and outgoing samples have separate positions, even at the same
  // centreline hit. Share their physical face across split and unsplit paths.
  const beamFaces = new WeakMap();
  function markFace(path, normal, { sphereRadius = 0, reflective = false, diffractive = false, opaque = false } = {}) {
    // At a split even a normally incident beam can turn back or fan out.
    // Its branches must all start at the incoming spot on the optic.
    const turns = reflective || diffractive;
    if (!turns && path.beamModel === 'rays') return;
    const cosine = Math.abs(path.dir.dot(normal));
    if (cosine < 1e-8 || (!turns && !sphereRadius && cosine > 1 - 1e-12)) return;
    const face = { normal, point: path.pos, dir: path.dir, width: path.widths.at(-1),
      sphereRadius, reflective, diffractive, opaque };
    beamFaces.set(path.pts.at(-1), face);
    return face;
  }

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
  const getPathLambda = (p) => {
    const lambda = p?.[LAMBDA_KEY];
    return Number.isFinite(lambda) ? lambda : 532e-9;
  };
  // Refraction scales q by n2/n1 at a plane face. Use the local wavelength
  // for radii so the beam stays continuous, keeping the vacuum wavelength for dispersion.
  const gaussianWidthScale = p => (getPathLambda(p) / p.nMedium) * p.M2 / Math.PI;
  // Use the Gaussian leaving this particular face, before the next optic
  // changes it. The Inspector also measures z from the waist to the face.
  const causticWaists = p => {
    const scale = gaussianWidthScale(p);
    const axes = p.q instanceof AstigmaticBeam ? p.q.waists()
      : [{ offset: p.q.re, waistSq: p.q.im, rayleigh: p.q.im }];
    return axes.map(({ offset, waistSq, rayleigh }, i) => {
      const waistUm = Math.sqrt(waistSq * scale) * 1e6;
      const rayleighMm = rayleigh * 1e3;
      return {
        axis: axes.length === 2 ? (p.astigmaticAxes ?? ['T', 'S'])[i] : null,
        offsetMm: offset * 1e3, waistUm, rayleighMm,
        divergenceMrad: waistUm / rayleighMm
      };
    });
  };
  // The sketch looks down the world Y axis. Resolve the beam in this
  // frame before finding the horizontal waist, including rolled ellipses.
  function sketchCaustic(path, length, hit) {
    const { dir } = path;
    const { u, v } = buildTransverseBasis(dir);
    const { offset, rayleigh, waistSq } = beamInFrame(path, u).waists()[0];
    const w0 = Math.sqrt(waistSq * gaussianWidthScale(path));
    const startFace = path.sketchFace;
    let endFace;
    if (hit && Math.hypot(dir.x, dir.z) > 1e-6) {
      // Share the two extremes of the projected footprint across a
      // reflection, refraction or split, including the oblique cut.
      const normal = _hitWorldNormal(hit, hit.object.userData.element);
      if (Math.abs(dir.dot(normal)) > 1e-6) {
        const along = new THREE.Vector3(dir.x, 0, dir.z).normalize();
        const spot = projectBeamEllipse(path.widths.at(-1), dir, normal, v, along);
        const radius = Math.sqrt(spot.xx);
        if (radius > 0) {
          const edge = v.multiplyScalar(radius).addScaledVector(along, spot.xy / radius);
          endFace = { x: hit.point.z, y: hit.point.x, dx: edge.z, dy: edge.x };
        }
      }
    }
    path.sketchFace = endFace;
    return { length, offset, rayleigh, w0, startFace, endFace };
  }

  const widthFor = (p, qOverride = null) => {
    if (p?.beamModel === "rays") {
      return Math.max(1e-9, Number(p.rayRadius_m) || 1e-6);
    }
    const q = qOverride || p.q;
    const scale = gaussianWidthScale(p);
    if (q instanceof AstigmaticBeam) {
      const { xx, xy, yy } = q.profile();
      return { xx: xx * scale, xy: xy * scale, yy: yy * scale, up: p.beamUp };
    }
    return Math.sqrt(scale / (Math.abs(q.inv().im) || 1e-18));
  };
  function appendOutputSample(p, footprint = null, width = widthFor(p)) {
    const point = p.pos.clone();
    p.pts.push(point);
    if (footprint) beamFaces.set(point, footprint);
    p.dirs.push(p.dir.clone());
    p.widths.push(width);
    p.amps.push(jNorm(p.J) / p.Jnorm);
    if (p.caustic) {
      // Sibling branches share the incident hit. Give each its own output.
      const { hits } = p.caustic;
      hits[hits.length - 1] = { ...hits.at(-1), waists: causticWaists(p) };
    }
  }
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

    const scale = gaussianWidthScale(p);
    if (p.q instanceof AstigmaticBeam) {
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
    const w_um = widthFor(p) * 1e6;
    const w0_um = Math.sqrt(zR_m * scale) * 1e6;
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
  // An entry-face reading is useful only until a beam leaves the component.
  // Keep the entire winning sample together, including its polarization.
  const provisional = new Set();
  const recordOutput = (el, p, extra, internal = p.media.includes(el), point = p.pos, gratingInfo) => {
    const previous = elementLastInfo.get(el.id);
    const Irel = (jNorm(p.J) / p.Jnorm) ** 2;
    if (previous) {
      const wasInternal = provisional.has(el.id);
      if (internal && !wasInternal) return;
      if (internal === wasInternal && Irel <= previous.Irel) return;
    }
    const reading = beamReadout(p, computeBeamMetrics(p, point), { ...extra, Irel });
    if (internal) provisional.add(el.id);
    else provisional.delete(el.id);
    elementLastInfo.set(el.id, reading);
    if (gratingInfo) gratingLastInfo?.set(el.id, gratingInfo);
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

  // Trace the saved source orientation directly, including its transverse axes.
  for (const s of sources) {
    const media = initialMediaAt(s.group.position);
    syncSourceW0ZR(s, mediumIndex(media.at(-1), s.props.wavelength_nm));

    const beamMode = (s.props.beamMode === "rays") ? "rays" : "gaussian";
    const lambda0 = Number(s.props.wavelength_nm) * 1e-9;
    const bandwidthNm = Math.max(0, Number(s.props.bandwidth_nm || 0));
    const intensityRel = Math.max(0, Number(s.props.intensity_rel ?? 1));
    const m2 = Math.max(1.0, Number(s.props.M2 ?? 1.0));
    const jSrc0 = jonesFrom(s.props.polPreset, s.props.customPolEx, s.props.customPolEy);
    const sourceNorm = jNorm(jSrc0);
    const jNorm0 = Math.max(1e-12, sourceNorm);

    const originCenter = s.group.position.clone();
    const qSrc = s.group.getWorldQuaternion(new THREE.Quaternion());
    const axisX = new THREE.Vector3(1, 0, 0).applyQuaternion(qSrc).normalize();
    const axisY = new THREE.Vector3(0, 1, 0).applyQuaternion(qSrc).normalize();
    const dirF = new THREE.Vector3(0, 0, 1).applyQuaternion(qSrc).normalize();
    const dirB = dirF.clone().multiplyScalar(-1);

    // Build spectral samples
    const sampleCount = spectralSampleCount(s.props);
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
    // Apply the cutoff after weighting, without redistributing discarded power.
    const activeSamples = samples.filter(sample =>
      canTrace(Math.sqrt(sample.weight * intensityRel) * (sourceNorm / jNorm0)));
    if (!activeSamples.length) continue;

    const forwardLen = Math.max(0, Number(s.props.forward_cm) * 0.01);
    const backwardLen = Math.max(0, Number(s.props.backward_cm) * 0.01);
    const dirCount = (forwardLen > 0 ? 1 : 0) + (backwardLen > 0 ? 1 : 0);
    if (dirCount === 0) continue;

    if (beamMode === "rays") {
      const rayRadiusM = Math.max(1, Number(s.props.rays_radius_um ?? 50)) * 1e-6;
      const { offsets } = sampleRayDisk(s.props);
      const rayOrigins = offsets.map(({ x, y }) => {
        const origin = originCenter.clone().addScaledVector(axisX, x).addScaledVector(axisY, y);
        return { origin, media: initialMediaAt(origin) };
      });

      const makeRaySeed = (rayOrigin, media, dir, maxLen, sample) => {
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
          media, nMedium: mediumIndex(media.at(-1), sample.lambda * 1e9),
          basisUp: axisY.clone(),
        };
      };

      for (const sample of activeSamples) {
        for (const { origin, media } of rayOrigins) {
          if (forwardLen > 0) queue.push(makeRaySeed(origin, media, dirF, forwardLen, sample));
          if (backwardLen > 0) queue.push(makeRaySeed(origin, media, dirB, backwardLen, sample));
        }
      }
      continue;
    }

    const w0M = Math.max(1e-9, Number(s.props.waist_w0_um) * 1e-6);
    const zRCenterM = Math.max(1e-12, Number(s.props.rayleigh_mm) * 1e-3);
    const astigmatic = !!s.props.astigmatic;
    const makeGaussianSeed = (dir, maxLen, sample, launch) => {
      const nMedium = mediumIndex(media.at(-1), sample.lambda * 1e9);
      const localLambda = sample.lambda / nMedium;
      const zR = (s.lastEdited === 'w0') ? (Math.PI * w0M * w0M / localLambda) / m2 : zRCenterM;
      // Astigmatic sources: axis 0 is horizontal, axis 1 vertical (the source's up, used as beamUp).
      // A waist `offset` mm in front of the source gives Re(q) = -offset there; a backward launch sees it behind.
      const sign = launch === 'Backward' ? -1 : 1;
      const axisQ = (waistUm, offsetMm) => {
        const w0 = Math.max(1e-9, Number(waistUm) * 1e-6);
        return new Complex(-sign * (Number(offsetMm) || 0) * 1e-3, (Math.PI * w0 * w0 / localLambda) / m2);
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
        media, nMedium,
        basisUp: axisY.clone(),
        caustic: s === causticSource ? { launch, hits: [], route: [] } : null,
        waistTrail: [originCenter.clone()],
        pendingWaists: [],
        hitContext: null,
        beamUp: astigmatic ? axisY.clone() : undefined,
        astigmaticAxes: astigmatic ? ['H', 'V'] : undefined,
      };
      seed.widths.push(widthFor(seed));
      if (seed.caustic) seed.caustic.launchWaists = causticWaists(seed);
      return seed;
    };

    for (const sample of activeSamples) {
      if (forwardLen > 0) queue.push(makeGaussianSeed(dirF, forwardLen, sample, 'Forward'));
      if (backwardLen > 0) queue.push(makeGaussianSeed(dirB, backwardLen, sample, 'Backward'));
    }
  }
  // Limit the growth of split paths, never the processing of paths already
  // queued. Reserve enough space for every seed to pass through two splitters.
  let branchesLeft = Math.max(600, 6 * queue.length);
  let branchLimitReached = false;

  // The component parallel to the grooves is conserved. The grating changes
  // only the across-groove component, then the unit-length constraint fixes z.
  function computeGratingOrders(el, inDir, lambda, nMedium){
    const qW = el.mesh.getWorldQuaternion(new THREE.Quaternion());
    const local = inDir.clone().applyQuaternion(qW.clone().invert()).normalize();
    const alphaDeg = THREE.MathUtils.radToDeg(Math.atan2(local.x, Math.abs(local.z)));

    const d = el.props.d_um * 1e-6 * nMedium; // lambda is the vacuum wavelength
    const M = Math.max(0, Math.floor(el.props.orders));
    const side = (Math.sign(local.z) || 1) * (el.props.mode === 'reflective' ? -1 : 1);
    const projectedSq = local.x ** 2 + local.z ** 2;

    const out = [];
    for(let m=-M; m<=M; m++){
      const x = local.x - m * lambda / d;
      const zSq = projectedSq - x * x;
      // Exactly grazing orders have no finite paraxial output profile.
      if (m !== 0 && zSq <= 1e-14) continue;
      const z = Math.sqrt(Math.max(0, zSq));
      const betaDeg = THREE.MathUtils.radToDeg(Math.atan2(x, z));
      const dirOut = new THREE.Vector3(x, local.y, side * z).applyQuaternion(qW).normalize();
      const disp_deg_per_nm = m === 0 ? 0 : THREE.MathUtils.radToDeg(Math.abs(m) / (d * z)) * 1e-9;
      // Project the same illuminated footprint into both transverse frames.
      // Local y follows the grooves. Conical incidence also shears the spot.
      const magnification = side * z / local.z;
      const shear = (local.x - x) * local.y / local.z;
      out.push({ m, dir: dirOut, betaDeg, disp_deg_per_nm, magnification, shear });
    }
    const info = {
      alphaDeg,
      entries: out.map(o => ({ m:o.m, thetaDeg:o.betaDeg, disp_deg_per_nm:o.disp_deg_per_nm }))
    };
    const grooves = new THREE.Vector3(0, 1, 0).applyQuaternion(qW);
    return { orders: out, info, grooves };
  }

  const cloneBranch = (path, routeStep) => {
    const parent = path.caustic;
    return {
      pos: path.pos.clone(), dir: path.dir.clone(), q: path.q, traveled: path.traveled, lastHit: null,
      interactions: path.interactions,
      maxLen: path.maxLen, [LAMBDA_KEY]: getPathLambda(path), Jnorm: path.Jnorm, M2: path.M2,
      beamModel: path.beamModel, rayRadius_m: path.rayRadius_m,
      // Only caustic readouts need the complete history. Render the new section of each branch.
      isBranch: true,
      drawStart: parent ? path.pts.length : 0,
      pts: parent ? path.pts.slice() : [], dirs: parent ? path.dirs.slice() : [],
      widths: parent ? path.widths.slice() : [], amps: parent ? path.amps.slice() : [],
      polSamples: [],
      polSampleCountdown: path.polSampleCountdown,
      media: path.media, nMedium: path.nMedium,
      faceLogs: path.faceLogs && new Map(path.faceLogs),
      substrateInput: path.substrateInput,
      sketchFace: path.sketchFace,
      beamUp: path.beamUp,
      basisUp: _cloneBasisUp(path),
      waistTrail: path.waistTrail,
      hitContext: path.hitContext,
      astigmaticAxes: path.astigmaticAxes,
      pendingWaists: (path.pendingWaists ?? []).map(req => ({ ...req })),
      caustic: parent && {
        parent, launch: parent.launch, launchWaists: parent.launchWaists, hits: parent.hits.slice(),
        route: routeStep ? [...parent.route, routeStep] : parent.route
      }
    };
  };

  /**
   * Sends a beam through a dielectric face computed by dielectricFace(): one outgoing part continues on
   * this path (returns true); two parts split into branches (returns false).
   * Record each candidate so an internal reflection cannot hide an exit.
   */
  const passDielectricFace = (path, hit, face, nextMedia, record) => {
    const footprint = (face.reflected || path.nMedium !== face.n2 || face.cylinder) &&
      markFace(path, face.normal, { reflective: !!face.reflected });
    const configure = (target, kind) => {
      applyDielectric(target, face, nextMedia, { reflected: kind === 'reflected' });
      target.lastHit = hit.object;
      appendOutputSample(target, footprint);
    };
    const parts = [['transmitted', face.transmitted], ['reflected', face.reflected]]
      .filter(([, part]) => part && jNorm(part.J) > 0)
      .sort((a, b) => jNorm(b[1].J) - jNorm(a[1].J));   // strongest first
    if (parts.length === 1) {
      if (!canTrace(jNorm(parts[0][1].J) / path.Jnorm)) return false;
      configure(path, parts[0][0]);
      record(path);
      return true;
    }
    parts.forEach(([kind]) => {
      const branch = cloneBranch(path, kind === 'reflected' ? 'Reflected' : 'Transmitted');
      configure(branch, kind);
      record(branch);
      enqueueBranch(branch);
    });
    return false;
  };

  const enqueueBranch = branch => {
    if (branch.interactions >= maxInteractions || !canTrace(branch.amps.at(-1))) return;
    if (!branchesLeft) { branchLimitReached = true; return; }
    branchesLeft--;
    queue.push(branch);
  };

  for (const path of queue) {

    while(path.interactions < maxInteractions && path.traveled < path.maxLen){
      settleTrail(path);
      const rc = new THREE.Raycaster(path.pos, path.dir, FACE_EPS, path.maxLen - path.traveled);
      const hits = rc.intersectObjects(meshes, false).filter(h =>
        h.object !== path.lastHit || h.distance > 1e-7);

      const aHere = jNorm(path.J) / path.Jnorm;
      // Sample each waist explicitly when it falls inside the free-space segment.
      const sampleSegment = (L, hit = null)=>{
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
        if (sketchSegments && aHere > 0 && L > 0) {
          const rays = path.beamModel === 'rays';
          sketchSegments.push({
            from: path.pos.clone(), to: path.pos.clone().addScaledVector(path.dir, L),
            color: wavelengthNmToHex(getPathLambda(path) * 1e9), rays,
            caustic: rays ? null : sketchCaustic(path, L, hit)
          });
        }
      };


      if(!hits.length){
        const L = path.maxLen - path.traveled;
        advancePendingWaists(path, L);
        sampleSegment(L);
        path.freeEnd = true;
        path.traveled += L;
        break;
      }

      // Cross coincident faces once, including a direct transition between
      // touching blocks. Only transmitted branches adopt the new set of media.
      let hit = hits[0];
      const currentMedium = path.media.at(-1);
      let nextMedia = path.media;
      if (volumeFaces.has(hit.object)) {
        const coincident = hits.filter(h => h.distance - hit.distance <= FACE_EPS && volumeFaces.has(h.object));
        const crossed = new Set(coincident.map(h => volumeFaces.get(h.object)));
        nextMedia = path.media.filter(el => !crossed.has(el));
        for (const { el } of volumes) {
          if (crossed.has(el) && !path.media.includes(el)) nextMedia.push(el);
        }
        hit = coincident.find(h => volumeFaces.get(h.object) === currentMedium) ?? hit;
      }
      const nextMedium = nextMedia.at(-1);
      const L = hit.distance;
      path.interactions++;
      if (aHere > 0) highestInteractionCount = Math.max(highestInteractionCount, path.interactions);

      // propagate to plane
      advancePendingWaists(path, L);
      sampleSegment(L, hit);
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
          surface: hit.object.userData.surfaceKind ?? (el.type === 'customShape' || hit.object.userData.isSubstrate
            ? (nextMedium === el ? 'entry' : 'exit') : undefined)
        });
      }

      // Calculate Angle of Incidence (AOI) for any element hit
      const qW_hit = el.mesh.getWorldQuaternion(new THREE.Quaternion());
      const nWorld_hit = new THREE.Vector3(0,0,1).applyQuaternion(qW_hit).normalize();
      const cosTheta = Math.abs(path.dir.dot(nWorld_hit));
      const sinTheta = new THREE.Vector3().crossVectors(path.dir, nWorld_hit).length();
      const aoi_deg_hit = THREE.MathUtils.radToDeg(Math.atan2(sinTheta, cosTheta));
      const incomingDir_hit = path.dir.clone();
      const recordComponent = (beam, details = {}, gratingInfo) => {
        const extra = { aoi_deg: aoi_deg_hit, incomingDir: incomingDir_hit, ...details };
        const towardSlab = !!el._substrateMesh && beam.dir.dot(nWorld_hit) > 0;
        if (towardSlab) beam.substrateInput = { el, extra, gratingInfo };
        recordOutput(el, beam, extra, towardSlab || beam.media.includes(el), hit.point, gratingInfo);
      };

      /* ---------- Beam Block ---------- */
      if(el.type === "beamBlock"){ break; }

      /* ---------- Glass substrate behind a thin element ---------- */
      if (hit.object.userData.isSubstrate) {
        // Faces by their local normal: −z touches the thin surface, +z is the back face, the rest are edges.
        const localZ = hit.face?.normal?.z ?? 0;
        if (Math.abs(localZ) < 0.5) break;                   // edge of the slab: absorbed, like lens edges
        const n2 = mediumIndex(nextMedium, getPathLambda(path) * 1e9);
        const backFace = localZ > 0;
        const normal = _hitWorldNormal(hit, el);
        // The face touching the thin element is reflection-free below the critical angle.
        const face = dielectricFace(path, normal, n2, backFace && el.props.substrateFresnel ? 'fresnel' : 'ratio');
        const leaving = currentMedium === el;
        const continues = passDielectricFace(path, hit, face, nextMedia, target => {
          // The element's readout shows the beam once it has left the substrate.
          if (!leaving || target.media.includes(el)) return;
          const input = target.substrateInput?.el === el ? target.substrateInput : null;
          target.substrateInput = null;
          // On reverse traversal the thin element is still ahead of the beam.
          recordOutput(el, target, input?.extra, !backFace, hit.point, input?.gratingInfo);
        });
        if (continues) continue;
        break;
      }

      /* ---------- Custom shape: dielectric faces with a fixed R/T ratio or Fresnel R/T ---------- */
      if (el.type === "customShape") {
        // n at this beam's own wavelength, so spectral samples disperse.
        const lambdaNm = getPathLambda(path) * 1e9;
        const n2 = mediumIndex(nextMedium, lambdaNm);
        const normal = _hitWorldNormal(hit, el);
        const face = dielectricFace(path, normal, n2, el.props.surface, Number(el.props.reflectance) || 0);
        face.cylinder = cylinderAtHit(hit, normal, path.dir);

        // Each split inherits its own surface history. Older readings must
        // stay unchanged if a weaker reflection crosses another face.
        path.faceLogs ??= new Map();
        const logFace = (shape, entering) => {
          const previous = path.faceLogs.get(shape.id) ?? [];
          if (previous.length >= 12) return previous;
          const faces = [...previous, { aoi_deg: face.aoi_deg, R: face.R, T: face.T, Rs: face.Rs, Rp: face.Rp,
            tir: face.tir, phase_deg: face.phase_deg, entering,
            radiusMm: face.cylinder ? face.cylinder.radius * 1e3 : null }];
          path.faceLogs.set(shape.id, faces);
          return faces;
        };
        const faces = logFace(el, nextMedium === el);
        if (nextMedium !== el && nextMedium?.type === 'customShape' && !path.media.includes(nextMedium) && face.T > 0) logFace(nextMedium, true);
        const continues = passDielectricFace(path, hit, face, nextMedia, target => {
          recordOutput(el, target, { incidence_deg: face.aoi_deg, faces,
            glass: { lambda_nm: lambdaNm, n: mediumIndex(el, lambdaNm) } });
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

        recordComponent(path);
        if (!canTrace(jNorm(path.J) / path.Jnorm)) break;

        path.lastHit = hit.object;
        appendOutputSample(path);
        continue;
      }

      /* ---------- Beam splitter, PBS or reflective polarizer ---------- */
      const polarizerSplit = el.type === 'polarizer' && el.props.reflectRejected && splitPolarizer(path, el);
      if (el.type === 'beamSplitter' || polarizerSplit) {
        const R = Math.min(1, Math.max(0, el.props.R ?? 0.5));
        const split = polarizerSplit || (el.props.polarizing && splitPolarization(path,
          new THREE.Vector3(0, 1, 0).applyQuaternion(qW_hit), el.props.polTransmit === 'Vertical'));
        const footprint = markFace(path, nWorld_hit, { reflective: split ? jNorm(split.reflected) > 0 : R > 0 });

        const transmitted = cloneBranch(path, 'Transmitted');
        transmitted.lastHit = hit.object;
        if (split) transmitted.basisUp = split.up;
        transmitted.J = split ? split.transmitted : path.J.map(c => c.mul(Math.sqrt(1 - R)));
        appendOutputSample(transmitted, footprint);

        const reflected = cloneBranch(path, 'Reflected');
        reflected.dir = path.dir.clone().reflect(nWorld_hit).normalize();
        reflected.lastHit = hit.object;
        reflectBeamProfile(path, reflected, nWorld_hit);
        const reflectedPol = _reflectJonesWithBasis(split ? split.reflected : path.J,
          path.dir, reflected.dir, nWorld_hit, split ? 1 : Math.sqrt(R), transmitted.basisUp);
        reflected.J = reflectedPol.J;
        reflected.basisUp = reflectedPol.basisUp;
        appendOutputSample(reflected, footprint);

        if (jNorm(transmitted.J) > 0) recordComponent(transmitted, polarizerSplit ? { polarizerPort: 'Transmitted' } : {});
        if (jNorm(reflected.J) > 0) recordComponent(reflected, polarizerSplit ? { polarizerPort: 'Reflected' } : {});

        enqueueBranch(transmitted);
        enqueueBranch(reflected);
        break;
      }

      /* ---------- Unified Mirror (flat/spherical) with dichroic bands ---------- */
      if (el.type === "mirror") {
      const isCurvedMirror = !el.props.flat && Number.isFinite(el.props.R);
      const nCurr = path.nMedium ?? 1.0;
      const isInsideMirror = isCurvedMirror && currentMedium === el;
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
  // Cut all branches at the same spot on the coating. A transverse cut
  // would poke through the back of an oblique mirror.
  const normal = isCurvedMirror ? _hitWorldNormal(hit, el) : nWorld_hit;
  const footprint = markFace(path, normal, {
    sphereRadius: isCurvedMirror && isFront ? Math.abs(el.props.R) : 0,
    reflective: refl > 0, opaque: T === 0 && !el.props.dichroic
  });
  let transmitted, reflected;
  let reflectedFocalLengths = null;

  // ===== Transmitted branch (Snell) =====
  if (T > 0) {
    transmitted = cloneBranch(path, refl > 0 ? 'Transmitted' : undefined);
    transmitted.J = path.J.map(c => c.mul(Math.sqrt(T)));
    if (isCurvedMirror) {
      const n2 = mediumIndex(nextMedium, getPathLambda(path) * 1e9);
      const face = dielectricFace(transmitted, normal, n2);
      applyDielectric(transmitted, face, nextMedia, { surface: el, surfaceKind, exiting: isInsideMirror });
    }
    transmitted.lastHit = hit.object;
    appendOutputSample(transmitted, footprint);
    enqueueBranch(transmitted);
  }


  // ===== Reflected branch =====
  if (refl > 0) {
    reflected = cloneBranch(path, T > 0 ? 'Reflected' : undefined);
    if (isCurvedMirror) {
      reflected.dir = reflectAcrossHitNormal(path.dir, hit, el);
      reflected.nMedium = nCurr; // stay in same medium
    } else {
      reflected.dir = reflectAcrossElementNormal(path.dir, el);
      reflected.nMedium = path.nMedium;
    }

    reflected.lastHit = hit.object;
    if (isCurvedMirror) reflectedFocalLengths = sphericalMirrorFocalLengths(el.props.R, path.dir, normal);
    reflectBeamProfile(path, reflected, normal, reflectedFocalLengths);

    const reflectedPol = _reflectJonesWithBasis(path.J, path.dir, reflected.dir, normal, Math.sqrt(refl), _cloneBasisUp(path));
    reflected.J = reflectedPol.J;
    reflected.basisUp = reflectedPol.basisUp;
    appendOutputSample(reflected, footprint);
    enqueueBranch(reflected);
  }

  if (transmitted) recordComponent(transmitted);
  if (reflected) recordComponent(reflected, {
    mirrorFocalLengths_mm: reflectedFocalLengths?.map(f => f * 1e3)
  });
  break;
}

      /* ---------- Thick Lens (transmissive; side absorbed) ---------- */
      if (el.type === "thickLens") {
        const surfaceKind = hit.object?.userData?.surfaceKind || "front";
        if (surfaceKind === "side") {
          break;
        }

        const nCurr = path.nMedium ?? 1.0;
        const n2 = mediumIndex(nextMedium, getPathLambda(path) * 1e9);

        const qW = el.mesh.getWorldQuaternion(new THREE.Quaternion());
        const lensPlusZ = new THREE.Vector3(0, 0, 1).applyQuaternion(qW).normalize();
        const dirSign = (path.dir.dot(lensPlusZ) >= 0) ? 1 : -1;

        const normal = _hitWorldNormal(hit, el);
        // The analytic face normal points away from the sphere centre on
        // either cap. Keep the incident footprint before changing the beam.
        const front = surfaceKind === 'front';
        const flat = front ? el.props.flat1 : el.props.flat2;
        const radius = flat ? 0 : Math.abs(front ? el.props.R1 : el.props.R2);
        const face = dielectricFace(path, normal, n2);
        const footprint = nCurr !== n2 && markFace(path, normal, { sphereRadius: radius, reflective: face.tir });
        applyDielectric(path, face, nextMedia, { surface: el, surfaceKind, dirSign });

        recordComponent(path);

        path.lastHit = hit.object;
        appendOutputSample(path, footprint);
        continue;
      }


      /* ---------- Diffraction grating ---------- */
      if (el.type === "grating") {
        const { orders, info, grooves } = computeGratingOrders(el, path.dir, getPathLambda(path), path.nMedium);
        if (!orders.length) { break; }
        // Keep the visibility controls available even if all orders are hidden.
        if (!gratingLastInfo?.has(el.id)) gratingLastInfo?.set(el.id, info);

        const isReflective = (el.props.mode === "reflective");
        const footprint = markFace(path, nWorld_hit, { reflective: isReflective, diffractive: true });
        const gain = 1 / Math.sqrt(orders.length);
        const inputBeam = path.beamModel === 'rays' ? null
          : beamInFrame(path, buildTransverseBasis(path.dir, grooves).u);

        // Start from the ideal zero order, then rotate its transverse frame
        // into each diffracted direction. Reflective order zero acts as a mirror.
        const referenceDir = isReflective ? path.dir.clone().reflect(nWorld_hit).normalize() : path.dir;
        const reference = isReflective
          ? _reflectJonesWithBasis(path.J, path.dir, referenceDir, nWorld_hit, gain, path.basisUp)
          : { J: path.J.map(c => c.mul(gain)), basisUp: path.basisUp };

        for (const o of orders) {
          // If the visibility for this order is explicitly set to false, skip it.
          // If it's undefined, it defaults to visible.
          if (el.props.visibleOrders?.[o.m] === false) {
              continue;
          }
          const branch = cloneBranch(path, `Order ${o.m}`);
          branch.dir = referenceDir;
          branch.basisUp = reference.basisUp;
          branch.J = reference.J;
          if (o.m === 0) {
            if (isReflective) reflectBeamProfile(path, branch, nWorld_hit);
          } else {
            turnBeam(branch, o.dir);
            if (inputBeam) {
              branch.beamUp = buildTransverseBasis(branch.dir, grooves).u;
              branch.astigmaticAxes = ['T', 'S'];
              branch.q = inputBeam.stretchTangential(o.magnification, o.shear);
            }
          }
          branch.lastHit = hit.object;

          appendOutputSample(branch, footprint);

          recordComponent(branch, {}, info);
          enqueueBranch(branch);
        }
        break;
      }
      
      /* ---------- Multimeter (read-only; pass-through) ---------- */
      if(el.type === "multimeter"){
        const metrics = computeBeamMetrics(path);
        const lambdaNm = getPathLambda(path) * 1e9;

        // Detector power adds incoherently across rays, wavelengths and paths.
        // The map and spectrum include every arrival. Scalar beam properties stay tied to one real beam.
        const previous = meterLastInfo.get(el.id);
        const spectrum = previous?.spectrum ?? new Map();
        if (metrics.Irel > 0) {
          // Remove roundoff from nm -> m -> nm, including samples shared by different sources.
          const nm = Number(lambdaNm.toPrecision(14));
          spectrum.set(nm, (spectrum.get(nm) ?? 0) + metrics.Irel);
        }
        const profile = previous?.profile ?? createDetectorProfile(el.mesh);
        const width = widthFor(path);
        addDetectorHit(profile, hit.point, path.dir, width, metrics.Irel, path.beamModel === 'rays');
        const total = (previous?.Irel ?? 0) + metrics.Irel;
        const count = (previous?.contributions ?? 0) + Number(metrics.Irel > 0);
        const strongest = !previous || metrics.Irel > previous.peakIrel ||
          (metrics.Irel === previous.peakIrel && lambdaNm < previous.wavelength_nm);
        const reading = strongest ? beamReadout(path, metrics, {
          aoi_deg: aoi_deg_hit, incomingDir: incomingDir_hit,
          peakIrel: metrics.Irel, wavelength_nm: lambdaNm
        }) : previous;
        reading.Irel = total;
        reading.contributions = count;
        reading.spectrum = spectrum;
        reading.profile = profile;
        meterLastInfo.set(el.id, reading);
        // continue propagation straight through (no change to q or J)
        path.lastHit = hit.object;
        appendOutputSample(path, null, width);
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
        const f = el.props.f;                 // meters; sign handles converging/diverging
        const su2 = su - (ru / f);
        const sv2 = sv - (rv / f);

        // Rebuild a unit direction; only the n-component gets the sign
        const newDir = n.clone().multiplyScalar(sgn)
          .add(u.clone().multiplyScalar(su2))
          .add(v.clone().multiplyScalar(sv2))
          .normalize();
        turnBeam(path, newDir);

        
        recordComponent(path);

        // The raycaster's near limit already excludes the current plane.
        // Moving the origin here would shorten the next Gaussian segment.
        path.lastHit = hit.object;
        appendOutputSample(path);
        continue; // skip the generic block
      }


      /* ---------- Other elements ---------- */
      const footprint = el._substrateMesh && markFace(path, nWorld_hit);
      if (path.beamModel !== "rays") {
        path.q = el.abcd(path.q);
      }
      path.J = (el.jones ? el.jones(path.J, { dir: path.dir.clone(), basisUp: _cloneBasisUp(path) }) : path.J);

      recordComponent(path);
      if (!canTrace(jNorm(path.J) / path.Jnorm)) break;

      path.lastHit = null;
      appendOutputSample(path, footprint);
    }

    finalizePendingWaists(path);
    completedPaths.push(path);
  }

  reportInteractionCount?.(highestInteractionCount, maxInteractions, branchLimitReached);
  if (branchLimitReached) {
    for (const reading of meterLastInfo.values()) reading.branchLimitReached = true;
  }

  // Draw ribbons
  completedPaths.forEach(p=>{
    const nm = getPathLambda(p) * 1e9;
    const colorHex = wavelengthNmToHex(nm);
    const start = p.drawStart ?? 0;
    const section = values => start ? values.slice(start) : values;
    const mesh = buildRibbon(section(p.pts), section(p.dirs), section(p.widths), section(p.amps),
      params.beamWidthScale, colorHex, 16, beamFaces, {
        capStart: !p.isBranch, capEnd: !!p.freeEnd,
        blend: params.mixBeamColors, gaussian: p.beamModel !== 'rays'
      });
    if (mesh) {
      ribbonMeshes.push(mesh);
      beamGroup.add(mesh);
    }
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

  if (causticSource) {
    const continued = new Set(completedPaths.map(path => path.caustic?.parent));
    return completedPaths
      .filter(path => path.caustic && !continued.has(path.caustic))
      .map(path => collectCaustic(path, getPathLambda(path) * 1e9, beamFaces))
      .filter(trace => trace.samples.length > 1);
  }
}

