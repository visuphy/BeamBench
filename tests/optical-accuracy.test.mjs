import assert from 'node:assert/strict';
import test from 'node:test';
import { recompute, example } from './bench.mjs';
const { makeBeamSplitter, makeCustomShape, makeGrating, makeIris, makeLens, refreshSubstrate } = await import('../elements.js');

function bench() {
  const ctx = example('01-source-inside-glass');
  const [glass, meter] = ctx.elements;
  glass.mesh.position.z = 0;
  ctx.params.unlimitedInteractions = true;
  return { ctx, glass, meter, source: ctx.sources[0] };
}

function place(element, z) {
  element.mesh.scale.setScalar(2);
  element.mesh.position.z = z;
  return element;
}

const close = (x, y, tolerance = 1e-8) => assert.ok(Math.abs(x - y) < tolerance, `${x} vs ${y}`);
const airRange = Math.PI * 200 ** 2 / 530;

test('Iris resolves a very narrow Gaussian in either orientation and at oblique incidence', () => {
  const { ctx, source, meter } = bench();
  const iris = place(makeIris({ apertureDiameter: .004 }), -.0999);
  ctx.elements = [iris, meter];
  for (const [h, v, tilt] of [[1000, 10, 0], [10, 1000, 0], [1000, 10, .6]]) {
    Object.assign(source.props, { astigmatic: true, waistH_um: h, waistV_um: v });
    iris.mesh.rotation.y = tilt;
    const [trace] = recompute(ctx);
    const input = trace.samples.find(s => s.event === 'Incident');
    // Independent reference by radial integration in normalized beam coordinates.
    const wx = input.tangentialUm / Math.cos(tilt), wy = input.sagittalUm;
    let reference = 0;
    for (let i = 0; i < 2048; i++) {
      const t = (i + .5) * Math.PI / 4096;
      const r2 = (wx * Math.cos(t)) ** 2 + (wy * Math.sin(t)) ** 2;
      reference += -Math.expm1(-2 * 2000 ** 2 / r2) / 2048;
    }
    close(ctx.meterLastInfo.get(meter.id).Irel, reference);
  }
});

test('Nested glass restores the surrounding medium, including a launch inside both solids', () => {
  const { ctx, glass, meter, source } = bench();
  const outer = place(makeCustomShape({
    points: [[-.02, -.01], [.02, -.01], [.02, .01], [-.02, .01]],
    thickness: .01, n: 1.33, reflectance: 0
  }), 0);
  for (const n of [1.33, 1.5]) {
    glass.props.n = n;
    for (const startInside of [false, true]) {
      source.group.position.z = startInside ? 0 : -.1;
      const effective = (160 + 34 / 1.33 + 6 / n) / (startInside ? 2 : 1);
      for (const pair of [[glass, outer], [outer, glass]]) {
        ctx.elements = [...pair, meter];
        recompute(ctx);
        const reading = ctx.meterLastInfo.get(meter.id);
        close(source.mediumIndex, startInside ? n : 1);
        close(reading.w_um, 200 * Math.hypot(1, effective / airRange), 1e-6);
        close(reading.zR_mm, airRange);
        assert.deepEqual(ctx.elementLastInfo.get(outer.id).faces.map(f => f.entering),
          startInside ? [false] : [true, false]);
      }
    }
  }
});

test('Inspector retains the main transmitted beam when weaker Fresnel echoes arrive', () => {
  const { ctx, glass, meter, source } = bench();
  glass.mesh.position.z = -.03;
  glass.props.surface = 'fresnel';
  const lens = place(makeLens({ f: .05 }), 0);
  meter.mesh.position.z = .05;
  ctx.elements = [glass, lens, meter];
  for (const length of [16, 21, 30]) {
    source.props.forward_cm = length;
    recompute(ctx);
    const info = ctx.elementLastInfo.get(lens.id);
    close(info.Irel, .96 ** 2);
    // The thin lens is hit 1 µm before its centre. The slab replaces 6 mm of air.
    const effective = 99.999 - 6 + 6 / 1.5;
    close(info.w0_um, 200 * 50 / Math.hypot(effective - 50, airRange));
    const slab = ctx.elementLastInfo.get(glass.id);
    close(slab.Irel, info.Irel);
    assert.deepEqual(slab.faces.map(f => f.entering), [true, false]);
    close(ctx.meterLastInfo.get(meter.id).peakIrel, info.Irel);
  }
});

test('Back-face Fresnel loss can make the reflected splitter output stronger', () => {
  const { ctx, meter } = bench();
  const splitter = place(makeBeamSplitter({ R: .495 }), 0);
  Object.assign(splitter.props, { substrate: true, substrateThickness: .006, substrateN: 1.5 });
  ctx.elements = [splitter, meter];
  for (const fresnel of [false, true]) {
    splitter.props.substrateFresnel = fresnel;
    refreshSubstrate(splitter);
    recompute(ctx);
    const reading = ctx.elementLastInfo.get(splitter.id);
    close(ctx.meterLastInfo.get(meter.id).peakIrel, .505 * (fresnel ? .96 : 1));
    close(reading.Irel, fresnel ? .495 : .505);
    close(reading.outgoingDir.z, fresnel ? -1 : 1);
  }
});

test('Zero focal length cannot corrupt a thin lens or its detector', () => {
  const { ctx, meter } = bench();
  for (const f of [0, -0, NaN, Infinity, null]) assert.throws(() => makeLens({ f }), RangeError);
  const lens = makeLens({ f: .05 });
  ctx.elements = [lens, meter];
  for (const f of [.05, -.075]) {
    lens.props.f = f;
    lens.props.f = 0;
    assert.equal(structuredClone(lens.props).f, f);
    recompute(ctx);
    const info = ctx.meterLastInfo.get(meter.id);
    assert.ok([info.w_um, info.w0_um, info.zR_mm].every(Number.isFinite));
  }
});

test('Grating scales Gaussian width and Rayleigh range only across the grooves at normal incidence', () => {
  const { ctx } = bench();
  for (const mode of ['transmissive', 'reflective']) {
    const grating = place(makeGrating({ mode, orders: 1, d_um: .6 }), -.099);
    ctx.elements = [grating];
    const traces = recompute(ctx);
    assert.equal(traces.length, 3);
    for (const trace of traces) {
      const [input, output] = trace.samples.filter(s => s.event);
      const m = Number(trace.route[0].split(' ')[1]);
      const scale = Math.sqrt(1 - (m * .53 / .6) ** 2);
      close(output.tangentialUm, input.tangentialUm * scale);
      close(output.sagittalUm, input.sagittalUm);
      const end = trace.samples.at(-1);
      const distance = end.distanceMm - output.distanceMm;
      const range = airRange * scale ** 2;
      close(end.tangentialUm, 200 * scale * Math.hypot(1, input.distanceMm / airRange + distance / range));
      close(end.sagittalUm, 200 * Math.hypot(1, end.distanceMm / airRange));
    }
  }
});

test('Conical grating diffraction preserves the footprint projected onto the grating', () => {
  const { ctx } = bench();
  const grating = place(makeGrating({ mode: 'transmissive', orders: 1, d_um: 1 }), 0);
  const tilt = .4;
  grating.mesh.rotation.x = tilt;
  ctx.elements = [grating];
  for (const trace of recompute(ctx)) {
    const [input, output] = trace.samples.filter(s => s.event);
    const m = Number(trace.route[0].split(' ')[1]);
    const dx = m * .53;
    close(output.tangentialUm, input.tangentialUm * Math.sqrt(1 - (dx / Math.cos(tilt)) ** 2));
    close(output.sagittalUm, input.sagittalUm * Math.hypot(1, dx * Math.tan(tilt)));
  }
  grating.props.visibleOrders = { '-1': false, '0': false, '1': false };
  recompute(ctx);
  assert.equal(ctx.gratingLastInfo.get(grating.id).entries.length, 3);
  assert.equal(ctx.elementLastInfo.has(grating.id), false);
});

test('Grating angles and beam profile follow the same strongest wavelength regardless of source order', () => {
  const { ctx, source } = bench();
  const grating = place(makeGrating({ mode: 'transmissive', orders: 1, d_um: .6 }), 0);
  ctx.elements = [grating];
  ctx.sources.push({ ...source, group: source.group.clone(),
    props: { ...source.props, intensity_rel: .01, wavelength_nm: 650 } });
  for (let i = 0; i < 2; i++) {
    recompute(ctx);
    close(ctx.elementLastInfo.get(grating.id).Irel, 1 / 3);
    assert.equal(ctx.gratingLastInfo.get(grating.id).entries.length, 3);
    ctx.sources.reverse();
  }
});
