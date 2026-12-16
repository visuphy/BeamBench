import assert from 'node:assert/strict';
import test from 'node:test';
import { THREE } from './bench.mjs';
const state = await import('../state.js');
const { makeLens } = await import('../elements.js');

const item = {
  props: { label: 'New source' }, position: [0, 0, 0],
  quaternion: [0, 0, 0, 1], scale: [2, 2, 2]
};

function scene(t) {
  let onFile;
  globalThis.document = {
    createElement: () => ({ style: {}, addEventListener(type, fn) { onFile = fn; } }),
    body: { appendChild() {} }
  };
  globalThis.FileReader = class {
    readAsText(file) { this.onload({ target: { result: JSON.stringify(file) } }); }
  };
  t.after(() => { delete globalThis.document; delete globalThis.FileReader; });
  t.mock.method(console, 'error', () => {});
  const sources = [{ group: new THREE.Group(), props: { label: 'Original' } }];
  const messages = [];
  const ctx = {
    sources, elements: [], params: { showGrid: true }, grid: {}, tcontrols: { detach() {} },
    recreateFuncs: {}, Ruler: { getRuler: () => null, doesRulerExist: () => false },
    removeSourceByGroup() { sources.shift(); },
    addSource() {
      const source = { group: new THREE.Group(), props: {} };
      sources.push(source);
      return source;
    },
    notify(tone) { messages.push(tone); },
    syncSourceW0ZR() {}, refreshLabels() {}, clearSelection() {}, doRecompute() {}
  };
  state.init(ctx);
  state.resetHistory();
  sources[0].props.label = 'Unsaved';
  return { ctx, sources, messages, load: file => onFile({ target: { files: [file] } }) };
}

test('Invalid imports leave live objects, parameters and history intact', t => {
  const { ctx, sources, messages, load } = scene(t);
  const original = sources[0];
  ctx.recreateFuncs.lens = makeLens;
  for (const bad of [
    { sources: [], elements: [], params: { intensityThresholdPercent: -1 } },
    { sources: [], elements: [], params: { intensityThresholdPercent: '0.04' } },
    { sources: [], elements: [{ ...item, type: 'lens', props: { f: 0 } }] },
    { elements: [] },
    { sources: [{ ...item, quaternion: [0, 0] }], elements: [] },
    { sources: [], elements: [{ ...item, type: 'unsupported' }] },
    { sources: [], elements: [], ruler: { p1: [] } }
  ]) {
    load({ ...bad, params: { showGrid: false, ...bad.params } });
    assert.equal(messages.at(-1), 'error');
    assert.equal(sources[0], original);
    assert.equal(ctx.params.showGrid, true);
    assert.equal(state.isRestoring(), false);
    assert.equal(state.canUndo(), false);
  }
  state.pushHistory();
  assert.ok(state.canUndo());
  state.undo();
  assert.equal(sources[0].props.label, 'Original');
});

test('Threshold survives history and imports, and legacy setups restore the default', t => {
  const { ctx, load } = scene(t);
  ctx.params.intensityThresholdPercent = .005;
  state.pushHistory();
  load({ sources: [item], elements: [], params: { intensityThresholdPercent: 0 } });
  assert.equal(ctx.params.intensityThresholdPercent, 0);
  state.undo();
  assert.equal(ctx.params.intensityThresholdPercent, .005);
  state.redo();
  assert.equal(ctx.params.intensityThresholdPercent, 0);
  load({ sources: [item], elements: [] });
  assert.equal(ctx.params.intensityThresholdPercent, .04);
});

test('Failed scene attachment rolls back and the next valid import supports Undo and Redo', t => {
  const { ctx, sources, messages, load } = scene(t);
  ctx.syncSourceW0ZR = src => {
    if (src.props.label === 'Failed') throw Error('Simulated attachment error');
  };
  load({ sources: [{ ...item, props: { label: 'Failed' } }], elements: [], params: { showGrid: false } });
  assert.equal(messages.at(-1), 'error');
  assert.equal(sources[0].props.label, 'Unsaved');
  assert.equal(ctx.params.showGrid, true);
  assert.equal(state.isRestoring(), false);
  assert.equal(state.canUndo(), false);
  load({ sources: [item], elements: [] });
  assert.equal(messages.at(-1), 'ok');
  assert.equal(sources[0].props.label, 'New source');
  state.undo();
  assert.equal(sources[0].props.label, 'Unsaved');
  state.redo();
  assert.equal(sources[0].props.label, 'New source');
});
