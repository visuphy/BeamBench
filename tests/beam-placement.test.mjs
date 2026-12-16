import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE, example, recompute } from './bench.mjs';
const { alignDroppedElement } = await import('../beam-placement.js');
const { makeBeamBlock, makeCustomShape, makeLens, makeMirror, makeMultimeter, makeThickLens } = await import('../elements.js');

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, b) => assert.ok(a.distanceTo(b) < 1e-8, `${a.toArray()} vs ${b.toArray()}`);
const axis = el => v(0, 0, 1).applyQuaternion(el.mesh.quaternion);
function at(el, position) {
  el.mesh.scale.setScalar(2);
  el.mesh.position.copy(position);
  return el;
}

function bench() {
  const ctx = example('01-source-inside-glass');
  ctx.causticSource = null;
  ctx.elements = [];
  ctx.params.beamWidthScale = 1;
  return ctx;
}

test('A drop on the reflected arm centres the element and yields zero incidence', () => {
  const ctx = bench();
  const mirror = at(makeMirror(), v(0, 0, 0));
  mirror.mesh.rotation.y = Math.PI / 4;
  ctx.elements = [mirror];
  recompute(ctx);
  const lens = at(makeLens(), v(-.05, 0, .002));
  assert.ok(alignDroppedElement(lens, ctx.ribbonMeshes));
  near(axis(lens), v(-1, 0, 0));
  assert.equal(lens.mesh.position.x, -.05);
  assert.ok(Math.abs(lens.mesh.position.z) < .00001);
  ctx.elements.push(lens);
  recompute(ctx);
  assert.ok(ctx.elementLastInfo.get(lens.id).aoi_deg < 1e-8);
  lens.mesh.position.z += .001;
  lens.mesh.rotation.y += .2;
  const manual = lens.mesh.position.clone();
  recompute(ctx);
  near(lens.mesh.position, manual);
  assert.ok(ctx.elementLastInfo.get(lens.id).aoi_deg > 10);
});

test('Misses, drops beyond a blocker and below-threshold beams leave placement alone', () => {
  const ctx = bench();
  ctx.elements = [at(makeBeamBlock(), v(0, 0, 0))];
  recompute(ctx);
  for (const pos of [v(.009, 0, -.05), v(0, 0, .01), v(0, 0, -.11)]) {
    const lens = at(makeLens(), pos);
    assert.equal(alignDroppedElement(lens, ctx.ribbonMeshes), false);
    near(lens.mesh.position, pos);
  }
  ctx.sources[0].props.intensity_rel = .00001;
  recompute(ctx);
  assert.equal(alignDroppedElement(at(makeLens(), v(.001, 0, -.05)), ctx.ribbonMeshes), false);
});

test('An elevated beam under the pointer snaps in 3D even when the table lies far behind it', () => {
  const ctx = bench();
  const source = ctx.sources[0];
  const target = v(.01, .025, 0);
  source.group.rotation.set(-.35, .7, 0, 'YXZ');
  const dir = v(0, 0, 1).applyQuaternion(source.group.quaternion);
  source.group.position.copy(target).addScaledVector(dir, -.08);
  recompute(ctx);
  const eye = v(.06, .12, .15);
  const ray = new THREE.Ray(eye, target.clone().sub(eye).normalize());
  const table = ray.intersectPlane(new THREE.Plane(v(0, 1, 0), 0), new THREE.Vector3());
  const meter = at(makeMultimeter(), table);
  assert.ok(alignDroppedElement(meter, ctx.ribbonMeshes, ray));
  near(meter.mesh.position, target);
  near(axis(meter), dir);
  ctx.elements.push(meter);
  recompute(ctx);
  assert.ok(ctx.meterLastInfo.get(meter.id).aoi_deg < 1e-8);
});

test('Overlapping beams use the closest axis, with intensity breaking a tie', () => {
  const ctx = bench();
  const [source] = ctx.sources;
  source.props.intensity_rel = .1;
  const second = { ...source, group: new THREE.Group(), props: { ...source.props, intensity_rel: 1 } };
  second.group.position.x = -.1;
  second.group.rotation.y = Math.PI / 2;
  ctx.sources.push(second);
  for (let i = 0; i < 2; i++) {
    recompute(ctx);
    const lens = at(makeThickLens(), v(.001, 0, .002));
    assert.ok(alignDroppedElement(lens, ctx.ribbonMeshes));
    near(lens.mesh.position, v(0, 0, .002));
    near(axis(lens), v(0, 0, 1));
    lens.mesh.position.set(0, 0, 0);
    assert.ok(alignDroppedElement(lens, ctx.ribbonMeshes));
    near(axis(lens), v(1, 0, 0));
    ctx.sources.reverse();
  }
});

test('An overlapping beam edge counts, including the displayed astigmatic width', () => {
  const ctx = bench();
  Object.assign(ctx.sources[0].props, { astigmatic: true, waistH_um: 500, waistV_um: 100 });
  recompute(ctx);
  const lens = at(makeLens(), v(.004, 0, -.05));
  assert.ok(alignDroppedElement(lens, ctx.ribbonMeshes));
  near(lens.mesh.position, v(0, 0, -.05));
  lens.mesh.position.set(0, .004, -.05);
  assert.equal(alignDroppedElement(lens, ctx.ribbonMeshes), false);
});

test('A drop inside glass follows the refracted axis for Gaussian and ray sources', () => {
  for (const beamMode of ['gaussian', 'rays']) {
    const ctx = bench();
    Object.assign(ctx.sources[0].props, { beamMode, rays_aperture_radius_mm: 0 });
    const glass = at(makeCustomShape({ points: [
      [-.02, -.03], [-.02, .03], [.02, .03], [.02, -.03]
    ], n: 1.5 }), v(0, 0, 0));
    const angle = .4;
    glass.mesh.rotation.y = angle;
    ctx.elements = [glass];
    recompute(ctx);
    const theta = angle - Math.asin(Math.sin(angle) / 1.5);
    const direction = v(Math.sin(theta), 0, Math.cos(theta));
    const entry = v(0, 0, -.02 / Math.cos(angle));
    const target = entry.addScaledVector(direction, .02);
    const meter = at(makeMultimeter(), target.clone().add(v(0, .001, 0)));
    assert.ok(alignDroppedElement(meter, ctx.ribbonMeshes));
    near(meter.mesh.position, target);
    near(axis(meter), direction);
    ctx.elements.push(meter);
    recompute(ctx);
    assert.ok(ctx.meterLastInfo.get(meter.id).aoi_deg < 1e-8);
  }
});

test('Custom glass aligns the sloping entrance face to the incoming beam', () => {
  const ctx = bench();
  recompute(ctx);
  const glass = at(makeCustomShape({ points: [
    [-.005, -.005], [-.003, .005], [.005, .005], [.005, -.005]
  ] }), v(.002, 0, .02));
  assert.ok(alignDroppedElement(glass, ctx.ribbonMeshes));
  near(glass.mesh.position, v(0, 0, .02));
  ctx.elements.push(glass);
  recompute(ctx);
  const [entry] = ctx.elementLastInfo.get(glass.id).faces;
  assert.ok(entry.aoi_deg < .00001);
});
