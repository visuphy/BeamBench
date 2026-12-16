import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE, recompute, example } from './bench.mjs';
const { makeBeamSplitter, makeGrating, makeIris, makePolarizer } = await import('../elements.js');
const { sampleRayDisk } = await import('../ray-sampling.js');

function bench() {
  const ctx = example('01-source-inside-glass');
  const [glass, meter] = ctx.elements;
  ctx.elements = [meter];
  ctx.causticSource = null;
  const read = () => {
    recompute(ctx);
    return ctx.meterLastInfo.get(meter.id);
  };
  return { ctx, glass, meter, source: ctx.sources[0], read };
}

const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, `${x} vs ${y}`);

test('Recomputing an empty import leaves sources and history untouched', () => {
  const { ctx, read } = bench();
  read();
  ctx.sources.length = 0;
  assert.equal(read(), undefined);
  assert.equal(ctx.sources.length, 0);
  assert.equal(ctx.ribbonMeshes.length, 0);
});

test('Detector sums spectral power independently of sampling density', () => {
  const { source, read } = bench();
  const mono = read();
  for (const specSamples of [3, 9, 31]) {
    Object.assign(source.props, { bandwidth_nm: 40, specSamples });
    const data = read();
    close(data.Irel, 1);
    assert.equal(data.contributions, specSamples);
    close(data.wavelength_nm, 530);
    close(data.w_um, mono.w_um);
  }
});

test('A weaker beam cannot replace the main beam, regardless of tracing order', () => {
  const { ctx, source, read } = bench();
  const mono = read();
  ctx.sources.push({ ...source, group: new THREE.Group(),
    props: { ...source.props, wavelength_nm: 650, intensity_rel: 0.01 } });
  for (let i = 0; i < 2; i++) {
    const data = read();
    close(data.Irel, 1.01);
    close(data.peakIrel, 1);
    close(data.wavelength_nm, 530);
    close(data.w_um, mono.w_um);
    ctx.sources.reverse();
  }
});

test('Fresnel echoes contribute to total intensity while preserving the main profile', () => {
  const { ctx, source, glass, meter, read } = bench();
  glass.mesh.position.z = 0;
  glass.props.surface = 'fresnel';
  meter.mesh.position.z = 0.05;
  ctx.elements.unshift(glass);
  source.props.forward_cm = 16;
  const main = read();
  close(main.Irel, 0.96 ** 2);
  source.props.forward_cm = 17;
  const both = read();
  assert.equal(both.contributions, 2);
  close(both.Irel, 0.96 ** 2 * (1 + 0.04 ** 2));
  close(both.peakIrel, main.Irel);
  close(both.w_um, main.w_um);
});

test('The default 0.04% threshold includes equality and stops weaker split paths in all views', () => {
  const { ctx, source, read } = bench();
  const splitter = makeBeamSplitter({ R: .9996 });
  ctx.elements.unshift(splitter);
  close(read().Irel, .0004);
  assert.equal(ctx.ribbonMeshes.length, 3);
  splitter.props.R = .9999;
  ctx.causticSource = source;
  ctx.sketchSegments = [];
  const traces = recompute(ctx);
  assert.equal(ctx.meterLastInfo.size, 0);
  assert.equal(ctx.ribbonMeshes.length, 2);
  assert.equal(ctx.sketchSegments.length, 2);
  assert.deepEqual(traces.map(t => t.route), [['Reflected']]);
  ctx.params.intensityThresholdPercent = .005;
  close(read().Irel, .0001);
  assert.equal(ctx.ribbonMeshes.length, 3);
});

test('Below-threshold sources generate no rays or Gaussian beams', () => {
  const { ctx, source, read } = bench();
  ctx.params.intensityThresholdPercent = 1;
  for (const beamMode of ['rays', 'gaussian']) {
    Object.assign(source.props, { beamMode, intensity_rel: .009 });
    assert.equal(read(), undefined);
    assert.equal(ctx.ribbonMeshes.length, 0);
    source.props.intensity_rel = .01;
    close(read().peakIrel, .01);
    assert.ok(ctx.ribbonMeshes.length > 0);
  }
});

test('A polarizer or iris can stop a beam without a branch split', () => {
  const { ctx, source, meter, read } = bench();
  ctx.causticSource = source;
  for (const element of [makePolarizer({ axisDeg: 89.5 }), makeIris({ apertureDiameter: .0001 })]) {
    ctx.elements = [element, meter];
    ctx.params.intensityThresholdPercent = 20;
    const [trace] = recompute(ctx);
    assert.equal(ctx.meterLastInfo.size, 0);
    assert.equal(trace.samples.at(-1).event, 'Incident');
    assert.equal(ctx.ribbonMeshes.length, 1);
    ctx.params.intensityThresholdPercent = 0;
    const reading = read();
    assert.ok(reading.Irel > 0 && reading.Irel < .2);
  }
});

test('Disabling the threshold restores very weak beams and individual spectral samples', () => {
  const { ctx, source, read } = bench();
  const splitter = makeBeamSplitter({ R: 0 });
  ctx.elements.unshift(splitter);
  source.props.intensity_rel = 1e-8;
  assert.equal(read(), undefined);
  ctx.params.intensityThresholdPercent = 0;
  close(read().Irel, 1e-8);
  splitter.props.R = 0.999;
  Object.assign(source.props, { intensity_rel: 1, bandwidth_nm: 40, specSamples: 31 });
  ctx.params.intensityThresholdPercent = .04;
  assert.equal(read(), undefined);
  ctx.params.intensityThresholdPercent = 0;
  const result = read();
  close(result.Irel, 0.001);
  assert.equal(result.contributions, 31);
});

test('Dense ray bundles trace every accepted seed, including branches', () => {
  const { ctx, source, read } = bench();
  Object.assign(source.props, { beamMode: 'rays', rays_aperture_radius_mm: 1, rays_spacing_um: 70 });
  assert.equal(read().contributions, 638);
  assert.equal(ctx.ribbonMeshes.length, 638);
  ctx.elements.unshift(makeBeamSplitter({ R: 0.5 }));
  const data = read();
  assert.equal(data.contributions, 638);
  close(data.Irel, 319);
  const dense = sampleRayDisk({ rays_aperture_radius_mm: 200, rays_spacing_um: 1, forward_cm: 10 });
  assert.equal(dense.sampled, true);
  assert.equal(dense.offsets.length, 800);
  assert.ok(dense.offsets.every(p => Math.hypot(p.x, p.y) <= 0.2000001));
});

test('Repeated splitting reports truncation while finishing previously queued paths', () => {
  const { ctx, read } = bench();
  for (const z of [-0.009, -0.003, 0.003, 0.009]) {
    const splitter = makeBeamSplitter({ R: 0.5 });
    splitter.mesh.position.z = z;
    ctx.elements.push(splitter);
  }
  let limited;
  ctx.reportInteractionCount = (hits, max, reached) => { limited = reached; };
  read();
  assert.equal(limited, false);
  ctx.params.intensityThresholdPercent = 0;
  const data = read();
  assert.equal(limited, true);
  assert.equal(data.branchLimitReached, true);
  close(data.peakIrel, 0.5 ** 4);
});

test('Tilted grating preserves the component along grooves and rejects evanescent orders', () => {
  const { ctx, read } = bench();
  const grating = makeGrating({ mode: 'transmissive', orders: 0, d_um: 1 });
  grating.mesh.rotation.x = Math.PI / 6;
  ctx.elements.unshift(grating);
  const incident = new THREE.Vector3(0, 0, 1);
  close(read().incomingDir.distanceTo(incident), 0);
  ctx.elements = [grating];
  grating.props.orders = 2;
  for (const mode of ['reflective', 'transmissive']) {
    grating.props.mode = mode;
    ctx.sketchSegments = [];
    recompute(ctx);
    const inverse = grating.mesh.quaternion.clone().invert();
    const localIn = incident.clone().applyQuaternion(inverse);
    const orders = ctx.gratingLastInfo.get(grating.id).entries;
    const outgoing = ctx.sketchSegments.slice(1);
    assert.equal(orders.length, 3);
    assert.equal(outgoing.length, 3);
    for (const [i, { from, to }] of outgoing.entries()) {
      const dir = to.clone().sub(from).normalize().applyQuaternion(inverse);
      close(dir.y, localIn.y);
      close(dir.x, localIn.x - orders[i].m * 0.53);
      assert.equal(Math.sign(dir.z), mode === 'reflective' ? -1 : 1);
    }
  }
  grating.props.d_um = 0.6; // 0.53 / 0.6 exceeds cos(30 degrees)
  recompute(ctx);
  assert.equal(ctx.gratingLastInfo.get(grating.id).entries.length, 1);
});
