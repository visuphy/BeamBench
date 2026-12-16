/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// optics.js — math + Jones/ABCD utilities
export class Complex{
  constructor(re=0, im=0){ this.re=re; this.im=im; }
  static from(x){ return x instanceof Complex ? x : new Complex(x,0); }
  clone(){ return new Complex(this.re, this.im); }
  add(b){ b=Complex.from(b); return new Complex(this.re+b.re, this.im+b.im); }
  mul(b){ b=Complex.from(b); return new Complex(this.re*b.re - this.im*b.im, this.re*b.im + this.im*b.re); }
  div(b){ b=Complex.from(b); const d=b.re*b.re + b.im*b.im || 1e-18; return new Complex((this.re*b.re + this.im*b.im)/d, (this.im*b.re - this.re*b.im)/d); }
  inv(){ const d=this.re*this.re + this.im*this.im || 1e-18; return new Complex(this.re/d, -this.im/d); }
  static expi(th){ return new Complex(Math.cos(th), Math.sin(th)); }
  get im(){ return this._im ?? this.__proto__._im ?? 0; } // dummy to silence linters if any tooling inspects
  set im(v){ this._im = v; }
}

export class C2{
  constructor(a,b,c,d){ this.a=a; this.b=b; this.c=c; this.d=d; }
  mul(m){
    return new C2(
      this.a.mul(m.a).add(this.b.mul(m.c)),
      this.a.mul(m.b).add(this.b.mul(m.d)),
      this.c.mul(m.a).add(this.d.mul(m.c)),
      this.c.mul(m.b).add(this.d.mul(m.d))
    );
  }
  mulVec(v){ return [ this.a.mul(v[0]).add(this.b.mul(v[1])), this.c.mul(v[0]).add(this.d.mul(v[1])) ]; }
}

// Jones helpers
const DECIMAL = String.raw`(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?`;
const JONES_COMPONENT = new RegExp(`^([+-]?${DECIMAL})(?:([+-]${DECIMAL})i)?$`, 'i');

export function parseJonesComponent(value){
  const match = JONES_COMPONENT.exec(String(value ?? '').trim());
  if (!match) return new Complex(1, 0);
  const re = Number(match[1]);
  const im = Number(match[2] ?? 0);
  if (!Number.isFinite(re) || !Number.isFinite(im)) return new Complex(1, 0);
  return new Complex(re, im);
}

export function Rtheta(th){
  const c = new Complex(Math.cos(th),0), s = new Complex(Math.sin(th),0);
  return new C2(c, s, new Complex(-s.re,-s.im), c);
}
export function MWaveplate(delta){ return new C2(new Complex(1,0), new Complex(0,0), new Complex(0,0), Complex.expi(delta)); }
export const MPol = new C2(new Complex(1,0), new Complex(0,0), new Complex(0,0), new Complex(0,0));
export function MFaraday(phi){ return Rtheta(phi); } // rotation in beam basis

function combineMatrices(m, a, n, b){
  return new C2(
    m.a.mul(a).add(n.a.mul(b)), m.b.mul(a).add(n.b.mul(b)),
    m.c.mul(a).add(n.c.mul(b)), m.d.mul(a).add(n.d.mul(b))
  );
}

function realDot(a, b){ return a.re * b.re + a.im * b.im; }

function projectedWaist(x0, x1, slope0, slope1){
  const slopeSq = realDot(slope0, slope0) + realDot(slope1, slope1);
  const positionSlope = realDot(x0, slope0) + realDot(x1, slope1);
  const offset = positionSlope / slopeSq;
  const waist0 = x0.add(slope0.mul(-offset));
  const waist1 = x1.add(slope1.mul(-offset));
  const waistSq = realDot(waist0, waist0) + realDot(waist1, waist1);
  const widthSq = realDot(x0, x0) + realDot(x1, x1);
  return { offset, widthSq, waistSq, rayleigh: Math.sqrt(waistSq / slopeSq), curvature: widthSq / positionSlope };
}

// Complex position and slope matrices of a paraxial Gaussian beam.
// The columns represent the two independent source axes. Their positions' Gram matrix gives the output profile.
export class AstigmaticBeam {
  constructor(position, slope){
    this.position = position;
    this.slope = slope;
  }

  static fromQ(q){
    const zero = new Complex();
    const slope = new Complex(1 / Math.sqrt(q.im));
    const position = q.mul(slope);
    return new AstigmaticBeam(new C2(position, zero, zero, position), new C2(slope, zero, zero, slope));
  }

  /** Simple astigmatic beam with independent q parameters along the frame's x and y axes. */
  static fromAxes(qx, qy){
    const zero = new Complex();
    const sx = new Complex(1 / Math.sqrt(qx.im));
    const sy = new Complex(1 / Math.sqrt(qy.im));
    return new AstigmaticBeam(new C2(qx.mul(sx), zero, zero, qy.mul(sy)), new C2(sx, zero, zero, sy));
  }

  transform(A, B, C, D){
    // Preserve the scalar q beam-width convention for refractive ABCD matrices.
    const scale = 1 / Math.sqrt(A * D - B * C);
    return new AstigmaticBeam(
      combineMatrices(this.position, A * scale, this.slope, B * scale),
      combineMatrices(this.position, C * scale, this.slope, D * scale)
    );
  }

  advance(distance){
    return new AstigmaticBeam(combineMatrices(this.position, 1, this.slope, distance), this.slope);
  }

  rotate(cos, sin){
    const rotation = new C2(new Complex(cos), new Complex(sin), new Complex(-sin), new Complex(cos));
    return new AstigmaticBeam(rotation.mul(this.position), rotation.mul(this.slope));
  }

  reflect(){
    const flip = m => new C2(m.a.mul(-1), m.b.mul(-1), m.c, m.d);
    return new AstigmaticBeam(flip(this.position), flip(this.slope));
  }

  stretchTangential(m, shear = 0){
    // Positions transform by [[m, 0], [shear, 1]]. Slopes transform by its
    // inverse transpose so a narrower beam has a larger angular spread.
    const p = this.position, s = this.slope;
    return new AstigmaticBeam(
      new C2(p.a.mul(m), p.b.mul(m), p.c.add(p.a.mul(shear)), p.d.add(p.b.mul(shear))),
      new C2(s.a.add(s.c.mul(-shear)).mul(1/m), s.b.add(s.d.mul(-shear)).mul(1/m), s.c, s.d)
    );
  }

  focus(powerX, powerY){
    const p = this.position, s = this.slope;
    return new AstigmaticBeam(p, new C2(
      s.a.add(p.a.mul(-powerX)), s.b.add(p.b.mul(-powerX)),
      s.c.add(p.c.mul(-powerY)), s.d.add(p.d.mul(-powerY))
    ));
  }

  profile(){
    const { a, b, c, d } = this.position;
    return { xx: realDot(a, a) + realDot(b, b), xy: realDot(a, c) + realDot(b, d), yy: realDot(c, c) + realDot(d, d) };
  }

  waists(){
    const p = this.position, s = this.slope;
    return [projectedWaist(p.a, p.b, s.a, s.b), projectedWaist(p.c, p.d, s.c, s.d)];
  }
}

// ABCD for q
export function abcd(q, A,B,C,D){
  if (q instanceof AstigmaticBeam) return q.transform(A, B, C, D);
  const Aq = Complex.from(A).mul(q);
  const num = Aq.add(B);
  const Cq = Complex.from(C).mul(q);
  const den = Cq.add(D);
  return num.div(den);
}

// Paraxial refraction in the tangential/sagittal frame. The signed radius
// is measured along propagation, with infinity denoting a planar face.
export function refractQ(q, n1, n2, radius = Infinity, cosI = 1, cosT = 1){
  if (n1 === n2) return q;
  const eta = n1 / n2;
  const power = (cosT - eta * cosI) / radius;
  if (cosI === cosT) return abcd(q, 1, 0, -power, eta);
  const beam = q instanceof AstigmaticBeam ? q : AstigmaticBeam.fromQ(q);
  // The footprint on the interface is common to both beams. Project it
  // onto the outgoing transverse plane and apply the two surface powers.
  return beam.transform(1, 0, 0, eta)
    .stretchTangential(cosT / cosI)
    .focus(power / (cosT * cosT), power);
}

// norm of Jones vector
export function jNorm(J){
  return Math.hypot(J[0].re, J[0].im, J[1].re, J[1].im);
}
