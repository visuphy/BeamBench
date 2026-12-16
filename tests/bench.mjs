import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// Match the browser's import map without installing another copy of Three.js.
const three = new URL('../vendor/three-0.161.0/three.module.min.js', import.meta.url);
registerHooks({
  resolve(id, context, next) {
    // Element labels are the only part of these factories that needs a canvas.
    if (id.startsWith('./label-sprite.js')) {
      return { shortCircuit: true, url: 'data:text/javascript,export const LABEL_ACCENTS={},renderLabel=()=>({worldWidth:1,worldHeight:1})' };
    }
    return id === 'three' ? { url: three.href, shortCircuit: true } : next(id, context);
  }
});
export const THREE = await import('three');
export const { recompute } = await import('../propagation.js');

// Recreate the saved examples using the same factories as the Open command.
const { makeCustomShape, makeThickLens, makeMultimeter, refreshThickLensVisual } = await import('../elements.js');
const { syncSourceW0ZR } = await import('../sources.js');

export function example(name) {
  const data = JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url)));
  const place = (obj, item) => {
    obj.position.fromArray(item.position);
    obj.quaternion.fromArray(item.quaternion);
    obj.scale.fromArray(item.scale);
    return obj;
  };
  const factories = { customShape: makeCustomShape, thickLens: makeThickLens, multimeter: makeMultimeter };
  const sources = data.sources.map(s => ({ ...s, group: place(new THREE.Group(), s) }));
  const elements = data.elements.map(item => {
    const el = factories[item.type](item.props);
    place(el.mesh, item);
    if (el.type === 'thickLens') refreshThickLensVisual(el);
    return el;
  });
  return {
    sources, elements, causticSource: sources[0], params: { ...data.params, maxSegments: 30 },
    beamGroup: new THREE.Group(), ribbonMeshes: [], tcontrols: {}, meterLastInfo: new Map(),
    elementLastInfo: new Map(), gratingLastInfo: new Map(), syncSourceW0ZR, clampToPlaneXZ() {}
  };
}
