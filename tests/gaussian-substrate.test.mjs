// Run with Node 22.15+ using node --test tests/gaussian-substrate.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE, recompute, example } from './bench.mjs';
const { refreshCustomShapeVisual, makeWaveplate, refreshSubstrate } = await import('../elements.js');

function trace(astigmatic, maxSegments) {
  const source = {
    group: new THREE.Group(), lastEdited: 'w0',
    props: {
      wavelength_nm: 530, waist_w0_um: 200, forward_cm: 20, backward_cm: 0,
      polPreset: 'Linear X', astigmatic, waistH_um: 200, waistV_um: 130
    }
  };
  const plate = {
    id: 1, type: 'customShape', mesh: new THREE.Mesh(),
    props: {
      n: 1.5, reflectance: 0,
      points: [[-0.003, -0.005], [0.003, -0.005], [0.003, 0.005], [-0.003, 0.005]]
    }
  };
  plate.mesh.position.z = 0.10175940466765558;
  plate.mesh.scale.setScalar(2);
  plate.mesh.userData.element = plate;
  refreshCustomShapeVisual(plate);

  const elementLastInfo = new Map();
  const [path] = recompute({
    sources: [source], causticSource: source, elements: [plate], params: { maxSegments },
    beamGroup: new THREE.Group(), ribbonMeshes: [], tcontrols: {}, meterLastInfo: new Map(),
    elementLastInfo, syncSourceW0ZR() {}, clampToPlaneXZ() {}
  });
  return { samples: path.samples, output: elementLastInfo.get(plate.id) };
}

for (const astigmatic of [false, true]) {
  test(`${astigmatic ? 'Astigmatic' : 'Circular'} Gaussian through a 6 mm glass plate`, () => {
    const { samples } = trace(astigmatic, 2);
    const faces = samples.filter(sample => sample.event);
    assert.deepEqual(faces.map(s => s.event), ['Incident', 'Outgoing', 'Incident', 'Outgoing']);
    const { output } = trace(astigmatic, 1); // Inspector values just inside the glass
    const axes = output.astigmatism ?? [output];
    assert.equal(axes.length, astigmatic ? 2 : 1);
    for (const [i, axis] of axes.entries()) {
      const key = i === 0 ? 'tangentialUm' : 'sagittalUm';
      const waist = i === 0 ? 200 : 130;
      const rayleighMm = Math.PI * waist ** 2 / 530;
      assert.ok(Math.abs(axis.w0_um - waist) < 1e-9);
      assert.ok(Math.abs(axis.zR_mm - 1.5 * rayleighMm) < 1e-9);
      assert.ok(Math.abs(axis.w_um - faces[0][key]) < 1e-9);
      assert.ok(Math.abs(faces[0][key] - faces[1][key]) < 1e-9);
      assert.ok(Math.abs(faces[2][key] - faces[3][key]) < 1e-9);
      // The glass contributes its thickness divided by n to the free-space distance.
      const equivalentMm = faces[0].distanceMm + 6 / 1.5;
      const expected = waist * Math.hypot(1, equivalentMm / rayleighMm);
      assert.ok(Math.abs(faces[2][key] - expected) < 0.001);
    }
  });
}

const airRange = Math.PI * 200 ** 2 / 530;
const radius = distanceMm => 200 * Math.hypot(1, distanceMm / airRange);
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} vs ${expected}`);

test('Launch inside a solid and exit to air, including an optional substrate', () => {
  const ctx = example('01-source-inside-glass');
  const [glass, meter] = ctx.elements;
  recompute(ctx);
  assert.deepEqual(ctx.elementLastInfo.get(glass.id).faces.map(f => f.entering), [false]);
  close(ctx.meterLastInfo.get(meter.id).w_um, radius(197 + 3 / 1.5));

  const plate = makeWaveplate();
  plate.mesh.position.z = -0.103005; // 5 µm from the thin element to the substrate
  Object.assign(plate.props, { substrate: true, substrateThickness: 0.006, substrateN: 1.6 });
  refreshSubstrate(plate);
  ctx.elements[0] = plate;
  recompute(ctx);
  close(ctx.meterLastInfo.get(meter.id).w_um, radius(197 + 3 / 1.6));
});

test('Touching blocks share one boundary, including unequal indices and reversed list order', () => {
  const ctx = example('02-touching-blocks');
  const [a, b, , pair, single] = ctx.elements;
  recompute(ctx);
  close(ctx.meterLastInfo.get(pair.id).w_um, radius(188 + 12 / 1.5));
  close(ctx.meterLastInfo.get(pair.id).w_um, ctx.meterLastInfo.get(single.id).w_um);
  for (const el of [a, b]) {
    assert.deepEqual(ctx.elementLastInfo.get(el.id).faces.map(f => f.entering), [true, false]);
  }
  ctx.elements.reverse();
  b.props.n = 1.4;
  recompute(ctx);
  close(ctx.meterLastInfo.get(pair.id).w_um, radius(188 + 6 / 1.5 + 6 / 1.4));
});

test('Oblique transmission projects the tangential radius and preserves the sagittal radius', () => {
  const ctx = example('03-tilted-plate');
  const [trace] = recompute(ctx);
  const [incident, inside, , , beforeExit, outside] = trace.samples.filter(s => s.event);
  const cosI = Math.SQRT1_2;
  const cosT = Math.sqrt(1 - (Math.SQRT1_2 / 1.5) ** 2);
  const m = cosT / cosI;
  close(inside.tangentialUm, incident.tangentialUm * m);
  close(inside.sagittalUm, incident.sagittalUm);
  close(outside.tangentialUm, beforeExit.tangentialUm / m);
  close(outside.sagittalUm, beforeExit.sagittalUm);
  const [t, s] = ctx.meterLastInfo.get(ctx.elements[1].id).astigmatism;
  close(t.zR_mm, airRange * 1.5 * m ** 2);
  close(s.zR_mm, airRange * 1.5);
  close(t.w_um, 270.152284);
  close(s.w_um, 216.798763);
});

test('Fresnel branches use the incident direction and the glass index of each spectral sample', () => {
  const ctx = example('03-tilted-plate');
  Object.assign(ctx.sources[0].props, { bandwidth_nm: 40, specSamples: 3 });
  Object.assign(ctx.elements[0].props, {
    surface: 'fresnel', dispersion: 'table', dispersionTable: [[510, 1.6], [550, 1.5]]
  });
  const traces = recompute(ctx);
  for (const nm of [510, 530, 550]) {
    const sample = traces.filter(t => Math.round(t.wavelengthNm) === nm);
    const reflected = sample.find(t => t.route[0] === 'Reflected');
    const transmitted = sample.find(t => t.route[0] === 'Transmitted');
    const [before, after] = transmitted.samples.filter(s => s.event);
    const n = 1.6 - (nm - 510) / 400;
    close(after.tangentialUm, before.tangentialUm * Math.sqrt(2 - 1 / (n * n)));
    close(reflected.samples.filter(s => s.event)[1].tangentialUm, before.tangentialUm);
  }
});

test('Source waist and Rayleigh range stay consistent when changing the launch medium', () => {
  const ctx = example('04-waist-and-rayleigh');
  recompute(ctx);
  for (const src of ctx.sources) {
    close(src.props.waist_w0_um, 200);
    close(src.props.rayleigh_mm, airRange * 1.5);
  }
  for (const src of ctx.sources) src.group.position.z = -0.12;
  recompute(ctx);
  close(ctx.sources[0].props.rayleigh_mm, airRange);
  close(ctx.sources[1].props.waist_w0_um, 200 * Math.sqrt(1.5));
});
