/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// main.js — scene, GUI, multi-source Gaussian propagation with multimeter, gratings, PBS, unified mirror, dichroic, blocks, broadband sources
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js?v=1.1.0';

// Interface modules
import { Panel, h, captureFocus, restoreFocus, formatNumber } from './ui-kit.js?v=1.1.0';
import * as Shell from './ui-shell.js?v=1.1.0';
import { setupExampleGallery } from './example-gallery.js?v=1.1.0';
import { icon, describeElement, CATEGORIES } from './ui-icons.js?v=1.1.0';

// Import local modules
import * as GizmoUI from './gizmo-ui.js?v=1.1.0';
import * as Ruler from './ruler.js?v=1.1.0';
import * as State from './state.js?v=1.1.0';
import * as Sources from './sources.js?v=1.1.0';
import {
  clampToPlaneXZ,
  makeLens, validFocalLength, makeThickLens, makeMirror, makeMultimeter,
  makePolarizer, makeWaveplate, makeFaraday,
  makeBeamSplitter, makeBeamBlock, makeIris, makeGrating,
  updateElementLabel,
  refreshMirrorVisual, refreshMirrorCoating, refreshThickLensVisual,
  thickLensRadius, THICK_LENS_MIN_RADIUS,
  makeCustomShape, refreshCustomShapeVisual,
  refreshSubstrate, supportsSubstrate, copySubstrateProps, customShapeMaterialName
} from './elements.js?v=1.1.0';
import * as pol from './polarization.js?v=1.1.0';
import * as Propagation from './propagation.js?v=1.1.0';
import { alignDroppedElement } from './beam-placement.js?v=1.1.0';
import { renderDetectorPlot } from './detector-plot.js?v=1.1.0';
import { DEFAULT_INTENSITY_THRESHOLD_PERCENT } from './ray-sampling.js?v=1.1.0';
import * as BeamCaustic from './beam-caustic.js?v=1.1.0';
import * as SetupSketch from './setup-sketch.js?v=1.1.0';
import * as ShapeEditor from './shape-editor.js?v=1.1.0';
import {
    SELLMEIER_MATERIALS, CUSTOM_SELLMEIER, FRAUNHOFER, shapeIndex, sellmeierOf, abbeNumber, rangeWarning, parseDispersionData
} from './dispersion.js?v=1.1.0';
import { buildTransverseBasis } from './beam-frame.js?v=1.1.0';

/* ========= Scene ========= */
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(app.clientWidth, app.clientHeight);
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x252a32, 0.3, 1.2);

// Workspace backdrops: clear/fog color plus minor (10 mm) and major (100 mm) grid opacity.
const BACKDROPS = {
    graphite: { label: 'Graphite', color: 0x252a32, minor: 0.11, major: 0.17 },
    studio:   { label: 'Studio',   color: 0x535353, minor: 0.2,  major: 0.28 },
    midnight: { label: 'Midnight', color: 0x0d1015, minor: 0.075, major: 0.14 },
};

const defaultCameraPosition = new THREE.Vector3(0.06, 0.04, 0.08);
const camera = new THREE.PerspectiveCamera(60, app.clientWidth / app.clientHeight, 0.01, 1000);
camera.position.copy(defaultCameraPosition);

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;

function setOrbitView(position, target) {
    const damping = orbit.enableDamping;
    orbit.enableDamping = false;
    orbit.update(); // Clear any residual motion from the previous view.
    camera.position.copy(position);
    orbit.target.copy(target);
    orbit.update();
    orbit.enableDamping = damping;
}

/* ========= Transform Controls & Gizmo Mode UI ========= */
GizmoUI.setup({
    camera,
    domElement: renderer.domElement,
    scene,
    orbit,
    recomputeFn: doRecompute,
    pushHistoryFn: () => State.pushHistory(),
    refreshSelectedUIFn: refreshSelectedUI,
    applyDirectTransformFn: applyDirectFromUI
});
const tcontrols = GizmoUI.tcontrols.main;

// Ground grid (10 mm cells with 100 mm major lines) and axes.
// Minor and major lines come from the same 10 mm lattice as the original GridHelper(120, 12000), but never
// share a position: coincident transparent lines z-fight and flicker as their draw order changes.
function buildGridLines({ size, divisions, keep, opacity, renderOrder }) {
    const half = size / 2;
    const step = size / divisions;
    const vertices = [];
    for (let i = 0; i <= divisions; i++) {
        if (!keep(i)) continue;
        const k = -half + i * step;
        vertices.push(-half, 0, k, half, 0, k, k, 0, -half, k, 0, half);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    // The grid draws first. It must not cut dark lines into beams or windows
    // behind the bench plane when viewing a reflection through an optic.
    const material = new THREE.LineBasicMaterial({
        color: 0xffffff, transparent: true, opacity, depthWrite: false, toneMapped: false
    });
    const lines = new THREE.LineSegments(geometry, material);
    lines.renderOrder = renderOrder; // fixed order: grid first, then beams and labels
    return lines;
}
const grid = new THREE.Group();
const minorGrid = buildGridLines({ size: 120, divisions: 12000, keep: i => i % 10 !== 0, opacity: 0.2, renderOrder: -2 });
const majorGrid = buildGridLines({ size: 120, divisions: 12000, keep: i => i % 10 === 0, opacity: 0.3, renderOrder: -1 });
grid.add(minorGrid, majorGrid);
scene.add(grid);

function readBackdropPref() {
    try { return localStorage.getItem('beambench.backdrop'); } catch { return null; }
}

// Major lines only help up close. Zoomed out, the 10 mm lines blur into an even haze while brighter
// 100 mm lines would crawl across pixels, so their extra brightness fades out with camera distance.
function updateGridEmphasis() {
    const gridPreset = BACKDROPS[params.backdrop];
    const t = THREE.MathUtils.smoothstep(camera.position.distanceTo(orbit.target), 0.2, 0.6);
    majorGrid.material.opacity = THREE.MathUtils.lerp(gridPreset.major, gridPreset.minor, t);
}

function applyBackdrop(name) {
    params.backdrop = typeof name === 'string' && Object.hasOwn(BACKDROPS, name) ? name : 'graphite';
    const preset = BACKDROPS[params.backdrop];
    renderer.setClearColor(preset.color, 1);
    scene.fog.color.setHex(preset.color);
    minorGrid.material.opacity = preset.minor;
    updateGridEmphasis();
    document.querySelectorAll('[data-backdrop]').forEach(button => {
        button.setAttribute('aria-checked', String(button.dataset.backdrop === params.backdrop));
    });
}
const axes = new THREE.AxesHelper(0.025);
scene.add(axes);

// Lights
scene.add(new THREE.HemisphereLight(0xffffff, 0x9ca3af, 0.9));
const dir = new THREE.DirectionalLight(0xffffff, 0.7);
dir.position.set(0.04, 0.07, 0.05);
scene.add(dir);

/* ========= Polarization Group ========= */
const polGroup = pol.createPolGroup(scene);

/* ========= App params ========= */
const params = {
    maxSegments: 60,
    unlimitedInteractions: true,
    intensityThresholdPercent: DEFAULT_INTENSITY_THRESHOLD_PERCENT,
    beamWidthScale: 1,
    mixBeamColors: true,
    showPolarization: true,
    showGrid: true,
    originAxes: 'followGrid',
    showLabels: true,
    labelFontSize: 1.0,
    backdrop: readBackdropPref() ?? 'graphite',
    resetView: () => setOrbitView(defaultCameraPosition, new THREE.Vector3())
};

// Track pointer for click-vs-drag selection
let _ptrDown = { x: 0, y: 0, active: false };
let _viewDragging = false;
const _dragPX_THRESH2 = 16;

/* ========= UI helpers ========= */
let _recomputePending = false;
let _sketchRequested = false;
let updateSelectedPlot = null;
function doRecompute() {
    if (_recomputePending) return;
    _recomputePending = true;
    requestAnimationFrame(() => {
        _recomputePending = false;
        for (const el of elements) {
            if (el.type === 'iris') el.refreshVisual();
        }
        const causticSource = BeamCaustic.getSource();
        const sketchSegments = _sketchRequested ? [] : null;
        _sketchRequested = false;
        const causticPaths = Propagation.recompute({
            sources: Sources.sources, elements, params,
            beamGroup, polGroup, tcontrols,
            ribbonMeshes, gratingLastInfo, meterLastInfo, elementLastInfo,
            syncSourceW0ZR: Sources.syncSourceW0ZR,
            clampToPlaneXZ, refreshAfterRecompute, causticSource, sketchSegments, reportInteractionCount
        });
        if (causticSource) BeamCaustic.update(causticPaths);
        // The rest of the Inspector is debounced. Keep both plots live while dragging.
        if (updateSelectedPlot) updateSelectedPlot(meterLastInfo.get(tcontrols.object?.userData?.element?.id));
        if (sketchSegments) SetupSketch.open(Sources.sources, elements, sketchSegments);
    });
}

let _uiRefreshTimer = null;
function refreshAfterRecompute() {
    if (_uiRefreshTimer) clearTimeout(_uiRefreshTimer);
    _uiRefreshTimer = setTimeout(() => {
        _uiRefreshTimer = null;
        // Wait for a queued recompute so the inspector shows fresh beam data.
        if (_recomputePending) { refreshAfterRecompute(); return; }
        refreshSelectedUI();
    }, 120);
}

function live(ctrl, handler) {
    ctrl.onChange(handler);
    ctrl.onFinishChange(v => { handler(v); refreshAfterRecompute(); State.pushHistory(); });
    return ctrl;
}

function clampMirrorSizeToR(mesh, R) {
  if (!mesh?.geometry?.parameters) return;
  const Ra = Math.abs(R);
  if (!Number.isFinite(Ra) || Ra <= 0) return;

  const baseW = mesh.geometry.parameters.width  || 0.004;
  const baseH = mesh.geometry.parameters.height || 0.004;
  const maxWorld = 2 * Ra;

  // convert to max scale on each axis
  const maxScaleX = Math.max(1e-6, maxWorld / baseW);
  const maxScaleY = Math.max(1e-6, maxWorld / baseH);

  const signX = Math.sign(mesh.scale.x) || 1;
  const signY = Math.sign(mesh.scale.y) || 1;

  const absX = Math.min(Math.abs(mesh.scale.x), maxScaleX);
  const absY = Math.min(Math.abs(mesh.scale.y), maxScaleY);

  mesh.scale.x = signX * absX;
  mesh.scale.y = signY * absY;
}

// Effective surface radii of a thick lens (Infinity for a flat surface).
const lensRadii = el => [thickLensRadius(el, 'front'), thickLensRadius(el, 'back')];

function clampThickLensSizeToR(mesh, R1, R2) {
  if (!mesh?.geometry?.parameters) return;

  const radii = [R1, R2]
    .map(r => Math.abs(Number(r)))
    .filter(r => Number.isFinite(r) && r > 1e-9);
  if (!radii.length) return;

  const minR = Math.min(...radii);
  const baseW = mesh.geometry.parameters.width || 0.004;
  const baseH = mesh.geometry.parameters.height || 0.004;

  const signX = Math.sign(mesh.scale.x) || 1;
  const signY = Math.sign(mesh.scale.y) || 1;
  const absX = Math.abs(mesh.scale.x);
  const absY = Math.abs(mesh.scale.y);

  const halfDiag = 0.5 * Math.hypot(baseW * absX, baseH * absY);
  if (!Number.isFinite(halfDiag) || halfDiag <= minR || halfDiag <= 0) return;

  const scaleFactor = minR / halfDiag;
  mesh.scale.x = signX * absX * scaleFactor;
  mesh.scale.y = signY * absY * scaleFactor;
}



/* ========= App shell ========= */
Shell.initShell({
    onSpawnAt: dropComponent,
    onSpawnCenter: type => spawnAtViewCenter(type),
    onOpen: () => State.loadState(),
    onSave: saveSetup,
    onUndo: () => State.undo(),
    onRedo: () => State.redo(),
    onSketch: requestSketch,
    onView: kind => ({ home: resetView, fit: frameAll, top: topView })[kind]?.(),
    onToggle: key => toggleParam(key),
    onOutlinerSelect: (id, additive) => {
        const obj = findSceneObject(id);
        if (obj) _toggleSelection(obj, additive);
    },
    onOutlinerFocus: id => {
        const obj = findSceneObject(id);
        if (!obj) return;
        _replaceSelection([obj]);
        centerViewOnSelection();
    }
});

let activeExample = null;
setupExampleGallery(openExample);

function openExample(example) {
    try {
        // A fresh identity distinguishes reopening the same example from editing it.
        State.openSetup(example.build(), { example: { ...example } });
        if (!Shell.isInspectorVisible()) Shell.toast(example.tip, { duration: 6500 }).classList.add('example-toast');
    } catch (error) {
        console.error(error);
        Shell.toast('Could not open this example.', { tone: 'error' });
    }
}

function saveSetup() {
    State.saveState();
    Shell.toast('Setup saved as optical_setup.json', { tone: 'ok' });
}

function requestSketch() {
    _sketchRequested = true;
    doRecompute();
}

/* ========= Camera views ========= */
function resetView() {
    setOrbitView(defaultCameraPosition, new THREE.Vector3());
}

function sceneBounds() {
    const box = new THREE.Box3();
    const point = new THREE.Vector3();
    for (const el of elements) box.expandByObject(el.mesh);
    for (const src of Sources.sources) box.expandByPoint(src.group.getWorldPosition(point));
    const ruler = Ruler.getRuler();
    if (ruler) Object.values(ruler.points).forEach(p => box.expandByPoint(p.getWorldPosition(point)));
    return box;
}

function frameAll() {
    const box = sceneBounds();
    if (box.isEmpty()) { resetView(); return; }
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getBoundingSphere(new THREE.Sphere()).radius, 0.01);
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
    const distance = (radius / Math.sin(Math.min(vFov, hFov) / 2)) * 1.1;
    const direction = camera.position.clone().sub(orbit.target).normalize();
    setOrbitView(center.clone().addScaledVector(direction, distance), center);
}

// Fit the layout between the panels. A lower angle reveals the mirror
// coatings and the height difference between passes in the compressor.
function frameExample(example) {
    const box = sceneBounds();
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const direction = new THREE.Vector3(0, 1, example.viewSlope ?? .38).normalize();
    const rect = app.getBoundingClientRect();
    const library = document.getElementById('library');
    // Measure the final panel width even when a phone is collapsing the library.
    library.getAnimations().find(animation => animation.transitionProperty === 'width')?.finish();
    const left = library.getBoundingClientRect().right - rect.left;
    const tools = document.getElementById('view-tools').getBoundingClientRect();
    const right = tools.bottom < rect.height / 2 ? rect.width - 8 : tools.left - rect.left;
    const availableRight = Math.min(right, Shell.isInspectorVisible()
        ? document.getElementById('inspector').getBoundingClientRect().left - rect.left : rect.width);
    const height = Math.max(
        (size.x + .028) * rect.height / Math.max(130, availableRight - left),
        (size.z * direction.y + size.y * direction.z + .022) * rect.height / Math.max(130, rect.height - 155)
    );
    const slope = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const distance = height / slope + (size.y * direction.y + size.z * direction.z) / 2;
    center.x += (rect.width - left - availableRight) / 2 * slope * distance / rect.height;
    setOrbitView(center.clone().addScaledVector(direction, distance), center);
}

function restoreView(view) {
    const example = view?.example ?? null;
    if (activeExample === example) return; // Ordinary edits keep the current camera.
    activeExample = example;
    document.querySelector('.example-toast')?.remove();
    BeamCaustic.close();
    if (view?.library) {
        Shell.setLibraryMode(view.library, false);
        Shell.setInspectorVisible(view.inspector, false);
    }
    if (example) Shell.showInspectorTab('selection');
    if (view?.position) {
        setOrbitView(view.position, view.target);
    } else if (example) {
        if (window.matchMedia('(max-width: 1000px)').matches) Shell.setLibraryMode('rail', false);
        if (window.matchMedia('(max-width: 760px)').matches) {
            Shell.setInspectorVisible(false, false);
        }
        frameExample(example);
    }
}

function topView() {
    const target = orbit.target.clone();
    const distance = Math.max(camera.position.distanceTo(target), 0.02);
    setOrbitView(new THREE.Vector3(target.x, target.y + distance, target.z + distance * 1e-3), target);
}

/* ========= Scene settings panel ========= */
function applyLabelAppearance(object) {
    const label = object.children.find(child => child.isSprite);
    if (!label) return;
    label.visible = params.showLabels;
    GizmoUI.correctLabelScale(object, params.labelFontSize);
}

function refreshLabels() {
    elements.forEach(el => applyLabelAppearance(el.mesh));
    Sources.sources.forEach(src => applyLabelAppearance(src.group));
    syncViewToggles();
}

function syncViewToggles() {
    grid.visible = params.showGrid;
    axes.visible = params.originAxes === 'followGrid' ? params.showGrid : params.originAxes === 'show';
    pol.setVisible(polGroup, params.showPolarization);
    for (const key of ['showGrid', 'showLabels', 'showPolarization']) Shell.setViewToggle(key, params[key]);
}

// Apply a complete setup after its objects exist, without firing individual edit handlers.
function refreshSceneSettings() {
    for (const controller of scenePanel.controllersRecursive()) controller.updateDisplay(true);
    interactionLimit.disable(params.unlimitedInteractions);
    applyBackdrop(params.backdrop);
    refreshLabels();
}

function toggleParam(key) {
    fDisplay.controllers.find(c => c.property === key)?.setValue(!params[key]);
}

const scenePanel = new Panel(document.getElementById('pane-scene'), { key: 'scene' });

const fTrace = scenePanel.addFolder('Ray tracing');
const intensityThresholdController = live(
    fTrace.add(params, 'intensityThresholdPercent').min(0).name('Intensity threshold (%)'),
    doRecompute
);
intensityThresholdController.hint('Applies to tracing and display. Set to 0 to disable the cutoff.');
intensityThresholdController.title('Minimum relative intensity per ray or spectral sample. Beams below this limit cannot reach a detector.');
const unlimitedInteractions = live(fTrace.add(params, "unlimitedInteractions").name("Unlimited interactions"), () => {
    interactionLimit.disable(params.unlimitedInteractions);
    doRecompute();
});
unlimitedInteractions.hint('Trace until the path length or branch budget is used up');
unlimitedInteractions.title('Remove the per-path hit limit. Tracing uses the source path length and branch budget.');
const interactionLimit = live(fTrace.add(params, "maxSegments", 1, 200, 1).name("Max interactions"), doRecompute);
interactionLimit.title('Maximum optical surface hits per beam path. Reflections and split branches carry the count forward.');
interactionLimit.disable(params.unlimitedInteractions);

const interactionUsage = h('div', 'usage', { title: 'Highest surface-hit count across the illuminated beam paths.' });
const interactionCount = h('output', '', { id: 'interaction-count' });
const interactionBar = h('span');
interactionUsage.append(
    h('div', 'usage-head', {}, [h('span', '', { text: 'Current interactions' }), interactionCount]),
    h('div', 'usage-bar', {}, [interactionBar])
);
fTrace.addNode(interactionUsage);

function reportInteractionCount(count, limit, branchLimitReached) {
    const limited = Number.isFinite(limit) && limit > 0;
    const reached = limited && count >= limit;
    const near = limited && count >= limit * 0.8;
    const status = reached || branchLimitReached ? 'reached' : near ? 'near' : '';
    const note = reached ? ' · limit reached' : near ? ' · near limit' : '';
    const text = `${count} / ${limited ? limit : '∞'}` + (branchLimitReached ? ' · branch limit' : '');
    if (interactionCount.value !== text + note) interactionCount.value = text + note;
    interactionUsage.dataset.status = status;
    interactionBar.style.width = limited ? `${Math.min(100, (count / limit) * 100).toFixed(1)}%` : `${Math.min(100, count * 4)}%`;
    Shell.setInteractionStatus(text, status);
}

const fDisplay = scenePanel.addFolder('Display');
const beamWidthScaleController = live(fDisplay.add(params, "beamWidthScale", 0.01, 300, 0.01).name("Beam width scale (x)"), doRecompute);
beamWidthScaleController.title('Visual magnification of the drawn beam width. Does not change the physics.');
const mixBeamColorsController = fDisplay.add(params, 'mixBeamColors').name('Blend overlapping beams').onChange(doRecompute);
mixBeamColorsController.title('Show soft Gaussian profiles and add overlapping colors in 3D. Bright regions can saturate. Detector readings stay the same.');
fDisplay.add(params, 'showPolarization').name('Polarization markers').onChange(() => { syncViewToggles(); doRecompute(); });
fDisplay.add(params, 'showGrid').name('Grid').onChange(syncViewToggles);
fDisplay.add(params, 'originAxes', { Show: 'show', Hide: 'hide', 'Follow grid': 'followGrid' })
    .name('Origin axes').onChange(syncViewToggles);
fDisplay.add(params, 'showLabels').name('Labels').onChange(refreshLabels);
fDisplay.add(params, 'labelFontSize', 0.1, 5, 0.1).name('Label size (x)').onChange(refreshLabels);

const fBackdrop = scenePanel.addFolder('Backdrop');
const swatches = h('div', 'swatches', { role: 'radiogroup', 'aria-label': 'Workspace backdrop' });
for (const [name, preset] of Object.entries(BACKDROPS)) {
    const button = h('button', 'swatch', { type: 'button', role: 'radio', 'data-backdrop': name, 'aria-checked': 'false' });
    const sample = h('span');
    sample.style.setProperty('--swatch', `#${preset.color.toString(16).padStart(6, '0')}`);
    sample.style.backgroundColor = `#${preset.color.toString(16).padStart(6, '0')}`;
    button.append(sample, document.createTextNode(preset.label));
    button.addEventListener('click', () => {
        applyBackdrop(name);
        // Loading someone else's setup must leave the browser's preferred backdrop alone.
        try { localStorage.setItem('beambench.backdrop', name); } catch { /* storage unavailable */ }
    });
    swatches.append(button);
}
fBackdrop.addNode(swatches);
applyBackdrop(params.backdrop);

const fCamera = scenePanel.addFolder('Camera');
fCamera.addButtons([
    { label: 'Reset', icon: 'home', title: 'Reset camera (Home)', onClick: resetView },
    { label: 'Frame all', icon: 'fit', title: 'Frame all objects (Shift+F)', onClick: frameAll },
    { label: 'Top', icon: 'topView', title: 'Top view (T)', onClick: topView },
]);
syncViewToggles();

/* ========= Drag & Drop Palette ========= */
function tablePoint(ray) {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    return ray.intersectPlane(plane, hit) ?? hit;
}

function dropComponent(type, clientX, clientY) {
    const { ray } = _raycasterFromEvent({ clientX, clientY });
    spawnAt(type, tablePoint(ray), ray);
}

function spawnAt(type, pos, dropRay = null) {
    pos = pos || new THREE.Vector3(0, 0, 0);
    const place = el => addElement(el, pos, { dropRay }).mesh;
    let newObject = null; // Store the mesh/group to select

    switch (type) {
        case 'source': 
            const src = Sources.addSource({ position: pos.clone(), yawRad: 0 }); 
            newObject = src.group;
            break;
        case 'raysSource':
            const raysSrc = Sources.addSource({ position: pos.clone(), yawRad: 0, mode: 'rays' });
            newObject = raysSrc.group;
            break;
        case 'lens': 
            newObject = place(makeLens({ f: 1.0 }));
            break;
        case 'thickLens':
            newObject = place(makeThickLens({ R1: 0.05, R2: -0.05, n: 1.5, thickness: 0.004 }));
            break;
        case 'mirror': 
            newObject = place(makeMirror({ flat: true, R: 2.0, refl: 1.0 }));
            break;
        case 'polarizer': 
            newObject = place(makePolarizer({ axisDeg: 0 }));
            break;
        case 'waveplate': 
            newObject = place(makeWaveplate({ type: 'HWP', delta: Math.PI }));
            break;
        case 'faraday': 
            newObject = place(makeFaraday({ phiDeg: 45 }));
            break;
        case 'pbs': 
            newObject = place(makeBeamSplitter({ R: 0.5, polarizing: false, polTransmit: 'Vertical' }));
            break;
        case 'beamblock': 
            newObject = place(makeBeamBlock());
            break;
        case 'iris':
            newObject = place(makeIris());
            break;
        case 'grating':
            const el = makeGrating({ mode: 'reflective', d_um: 1.0, orders: 1 });
            el.props.visibleOrders = {};
            newObject = place(el);
            break;
        case 'multimeter': 
            newObject = place(makeMultimeter());
            break;
        case 'customShape':
            // Draw first; the element is added only when the outline is confirmed.
            ShapeEditor.open({}, shape => {
                const mesh = place(makeCustomShape(customShapeProps(shape)));
                _toggleSelection(mesh, false);
                refreshSelectedUI();
            });
            break;
        case 'ruler':
            if (!Ruler.doesRulerExist()) {
                const rulerContext = { scene, selectable, tcontrols, pushHistory: State.pushHistory, isRestoringState: State.isRestoring() };
                const newRuler = Ruler.addRuler(rulerContext, pos);
                if (newRuler) {
                    // Rulers are special; select the endpoint to enable deletion
                    newObject = newRuler.points.p2;
                }
            } else {
                newObject = Ruler.getRuler()?.points.p2 ?? null;
                Shell.toast('Only one measurement tool fits on the table, so the existing one is selected.', { tone: 'warn' });
            }
            break;
    }

    // IMMEDIATELY SELECT THE NEW OBJECT
    // This ensures it is added to the 'selected' Set so Backspace/Delete works immediately.
    if (newObject) {
        _toggleSelection(newObject, false); // false = clear previous selection
    }
}

// --- Drop target (drag start, touch and click are handled by ui-shell.js) ---
renderer.domElement.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
renderer.domElement.addEventListener('drop', e => {
    e.preventDefault();
    const type = e.dataTransfer.getData('text/plain');
    if (type) dropComponent(type, e.clientX, e.clientY);
});

// Click-to-place: drop at the center of the unobstructed part of the view, nudged off existing parts.
function spawnAtViewCenter(type) {
    const canvasRect = renderer.domElement.getBoundingClientRect();
    const libraryRect = document.getElementById('library').getBoundingClientRect();
    const inspectorRect = document.getElementById('inspector').getBoundingClientRect();
    const left = Math.max(canvasRect.left, libraryRect.right);
    const right = Shell.isInspectorVisible() ? Math.min(canvasRect.right, inspectorRect.left) : canvasRect.right;
    const x = right > left ? (left + right) / 2 : canvasRect.left + canvasRect.width / 2;
    const { ray } = _raycasterFromEvent({ clientX: x, clientY: canvasRect.top + canvasRect.height / 2 });
    const pos = tablePoint(ray);
    const occupied = [...elements.map(el => el.mesh.position), ...Sources.sources.map(src => src.group.position)];
    for (let i = 0; i < 16 && occupied.some(p => p.distanceTo(pos) < 0.007); i++) pos.x += 0.01;
    spawnAt(type, pos);
}

/* ========= Custom shapes ========= */
// The editor works in world millimetres; props store metres at the element's nominal scale (×2).
function customShapeProps(shape) {
    return {
        points: shape.points.map(([along, across]) => [along * 1e-3, across * 1e-3]),
        thickness: shape.thickness * 1e-3, n: shape.n, surface: shape.surface, reflectance: shape.reflectance
    };
}

function editCustomShape(el) {
    const s = el.mesh.scale;
    const [sx, sy, sz] = [Math.abs(s.x), Math.abs(s.y), Math.abs(s.z)].map(v => (v || 2) / 2);
    ShapeEditor.open({
        points: el.props.points.map(([along, across]) => [along * sz * 1e3, across * sx * 1e3].map(v => Math.round(v * 1000) / 1000)),
        thickness: Math.round(el.props.thickness * sy * 1e6) / 1000,
        n: el.props.n, surface: el.props.surface, reflectance: el.props.reflectance,
        indexNote: el.props.dispersion !== 'constant'
            ? `Index from ${customShapeMaterialName(el.props)} (dispersion). Change it in the Inspector’s Dispersion section.` : null
    }, shape => {
        // The outline now carries the world size, so the element returns to its nominal scale.
        Object.assign(el.props, customShapeProps(shape));
        el.mesh.scale.set(2, 2, 2);
        refreshCustomShapeVisual(el);
        updateElementLabel(el);
        GizmoUI.correctLabelScale(el.mesh, params.labelFontSize);
        doRecompute();
        refreshAfterRecompute();
        State.pushHistory();
    }, { edit: true });
}

/* ========= Elements & selection ========= */
const elements = [];
const selectable = [];
const ugiPickables = [];

// === Multi-selection state ===
const selected = new Set();          // THREE.Object3D selected (meshes or source groups)
let lastClicked = null;              // for focus when needed
const multiPivot = new THREE.Object3D(); // invisible gizmo pivot
scene.add(multiPivot);

function isRulerPointObject(obj) {
    return !!obj?.userData?.isRulerPoint;
}

function applySelectionScale(obj, scaleVec) {
    if (!obj || !scaleVec) return;
    if (isRulerPointObject(obj)) {
        obj.scale.set(1, 1, 1);
        return;
    }
    obj.scale.set(scaleVec.x, scaleVec.y, 2);
    GizmoUI.correctLabelScale(obj, params.labelFontSize);
}

function resetSelectionScale(obj) {
    if (!obj) return;
    if (isRulerPointObject(obj)) {
        obj.scale.set(1, 1, 1);
        return;
    }
    obj.scale.set(2, 2, 2);
    GizmoUI.correctLabelScale(obj, params.labelFontSize);
}

// === Apply transforms from bottom HUD inputs to single or multi-selection ===
function applyDirectFromUI(op) {
    const gizObj = GizmoUI.tcontrols.main.object;
    if (!gizObj) return;

    const isMulti = (typeof selected !== 'undefined') && (selected.size > 1) && (gizObj === multiPivot);

    // Helper: decompose/move all selected by world-space delta
    const applyDeltaToSelection = (oldPivotWorld, newPivotWorld) => {
        const delta = new THREE.Matrix4().multiplyMatrices(newPivotWorld.clone(), oldPivotWorld.clone().invert());
        const tmp = new THREE.Matrix4(), local = new THREE.Matrix4();
        const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();

        for (const obj of selected) {
            const startWorld = obj.matrixWorld.clone();
            const newWorld = tmp.multiplyMatrices(delta, startWorld);
            const parentInv = obj.parent.matrixWorld.clone().invert();
            local.multiplyMatrices(parentInv, newWorld);
            local.decompose(pos, quat, scl);
            obj.position.copy(pos);
            obj.quaternion.copy(quat);
            applySelectionScale(obj, scl);
        }
        doRecompute();
        refreshAfterRecompute();
        if (op.record !== false) State.pushHistory(); // steppers record once, on release
        refreshSelectedUI();
    };

    if (!isMulti) {
        // ---- Single selection: behave as before ----
        if (op.kind === 'translate') {
            gizObj.position[op.axis] = op.value;
        } else if (op.kind === 'rotate') {
            const e = new THREE.Euler().setFromQuaternion(gizObj.quaternion, 'YXZ');
            if (op.axis === 'yaw') e.y = THREE.MathUtils.degToRad(op.value);
            if (op.axis === 'tilt') e.x = THREE.MathUtils.degToRad(op.value);
            gizObj.setRotationFromEuler(e);
        } else if (op.kind === 'scale') {
            if (isRulerPointObject(gizObj)) {
                gizObj.scale.setScalar(1);
            } else {
                if (op.axis === 'x') gizObj.scale.x = op.value;
                if (op.axis === 'y') gizObj.scale.y = op.value;
                GizmoUI.correctLabelScale(gizObj, params.labelFontSize);
            }
        } else if (op.kind === 'scaleReset') {
            resetSelectionScale(gizObj);
        }

        if (op.kind === 'scale' || op.kind === 'scaleReset') {
            const tag = gizObj.userData?.element;
            if (tag?.type === 'mirror') {
                if (!tag.props.flat && Number.isFinite(tag.props.R)) {
                    clampMirrorSizeToR(gizObj, tag.props.R);
                }
                refreshMirrorVisual(tag);
            }
            if (tag?.type === 'thickLens') {
                clampThickLensSizeToR(gizObj, ...lensRadii(tag));
                refreshThickLensVisual(tag);
            }
        }

        doRecompute(); refreshAfterRecompute();
        if (op.record !== false) State.pushHistory(); // steppers record once, on release
        refreshSelectedUI();
        return;
    }

    // ---- Multi selection: pivot-delta math ----
    const oldPivotWorld = multiPivot.matrixWorld.clone();

    if (op.kind === 'translate') {
        multiPivot.position[op.axis] = op.value;
    } else if (op.kind === 'rotate') {
        const e = new THREE.Euler().setFromQuaternion(multiPivot.quaternion, 'YXZ');
        if (op.axis === 'yaw') e.y = THREE.MathUtils.degToRad(op.value);
        if (op.axis === 'tilt') e.x = THREE.MathUtils.degToRad(op.value);
        multiPivot.setRotationFromEuler(e);
    } else if (op.kind === 'scale') {
        if (op.axis === 'x') multiPivot.scale.x = op.value;
        if (op.axis === 'y') multiPivot.scale.y = op.value;
    } else if (op.kind === 'scaleReset') {
        multiPivot.scale.set(2,2,2);
    }

    multiPivot.updateMatrixWorld(true);
    const newPivotWorld = multiPivot.matrixWorld.clone();
    applyDeltaToSelection(oldPivotWorld, newPivotWorld);
}

function _selectionMeshes(obj) {
  const type = obj.userData.element?.type;
  const substrate = obj.userData.element?._substrateMesh;
  const extra = substrate ? [substrate] : [];
  if (type === 'thickLens' || type === 'mirror' || type === 'iris') {
    const visualGroup = obj.children.find(child => child.isGroup);
    if (visualGroup?.children.length) return [...visualGroup.children, ...extra];
  }
  return [obj, ...extra];
}

// Utility: pick main target from a raycast hit
function _hitTarget(obj) {
  return obj.userData.attachTarget || obj.userData.element?.mesh || obj;
}

// Utility: attach gizmo to either single object or the multi pivot
function _attachGizmoForSelection() {
  if (selected.size === 0) { tcontrols.detach(); return; }
  if (selected.size === 1) {
    const only = [...selected][0];
    tcontrols.attach(only);
    return;
  }
  // Place pivot at centroid of selection (world space)
  const pts = [...selected].map(o => o.getWorldPosition(new THREE.Vector3()));
  const c = pts.reduce((a,b)=>a.add(b), new THREE.Vector3()).multiplyScalar(1/pts.length);
  multiPivot.position.copy(c);
  multiPivot.quaternion.identity();
  multiPivot.scale.set(1,1,1);
  tcontrols.attach(multiPivot);
}

// Utility: toggle selection of an object, respecting sources vs elements
function _toggleSelection(obj, additive) {
  if (!additive) selected.clear();
  if (obj) {
    if (selected.has(obj) && additive) selected.delete(obj);
    else selected.add(obj);
    lastClicked = obj;
  }
  _attachGizmoForSelection();
  refreshSelectedUI();
}

function _replaceSelection(objects) {
  selected.clear();
  for (const obj of objects) selected.add(obj);
  _attachGizmoForSelection();
  refreshSelectedUI();
}

function _clearSelection() { _replaceSelection([]); }

// Expose a small helper for UI (count/type)
function getSelectionInfo() {
  const size = selected.size;
  if (size <= 1) {
    const o = [...selected][0];
    const tag = o?.userData?.element;
    return { size, label: tag?.type ?? "--" };
  }
  return { size, label: `${size} objects` };
}

// Initialize Sources module
Sources.init({ scene, selectable, tcontrols, doRecompute, refreshAfterRecompute, applyLabelAppearance, State });

function addElement(el, pos, { recordHistory = true, dropRay = null } = {}) {
    elements.push(el);
    selectable.push(el.mesh);
    scene.add(el.mesh);
    el.mesh.scale.set(2, 2, 2);
    if (pos) {
        el.mesh.position.copy(pos);
        // clampToPlaneXZ(el.mesh); // allow y-positioning
    } else if (el.mesh.position.lengthSq() === 0) {
        const k = elements.length;
        el.mesh.position.set((k % 3 - 1) * 0.006, 0, -0.01 + 0.009 * k);
    }
    if (el.type === 'thickLens') {
        clampThickLensSizeToR(el.mesh, ...lensRadii(el));
        refreshThickLensVisual(el);
    }
    refreshSubstrate(el);
    if (dropRay) alignDroppedElement(el, ribbonMeshes, dropRay);
    tcontrols.attach(el.mesh);
    if (el.ugi?.handle) { ugiPickables.push(el.ugi.handle); }

    applyLabelAppearance(el.mesh);

    doRecompute();
    refreshAfterRecompute();
    if (recordHistory && !State.isRestoring()) State.pushHistory();

    return el;
}

// Raycast selection
let _ugiDrag = null;

function _raycasterFromEvent(e) {
    const rc = new THREE.Raycaster();
    const rect = renderer.domElement.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    rc.setFromCamera({ x, y }, camera);
    return rc;
}

function setIrisAperture(el, diameter) {
    const next = THREE.MathUtils.clamp(diameter, 0, el.maxApertureDiameter);
    if (next === el.apertureDiameter) return false;
    el.props.apertureDiameter = next;
    if (tcontrols.object === el.mesh) {
        ui.iris_diameter_mm = next * 1000;
        elFolder?.controllers.find(ctrl => ctrl.property === 'iris_diameter_mm')?.updateDisplay();
    }
    doRecompute();
    return true;
}

function _updateUGIAngleFromEvent(e) {
    const drag = _ugiDrag;
    const rc = _raycasterFromEvent(e);
    const hitPoint = new THREE.Vector3();
    if (!rc.ray.intersectPlane(drag.plane, hitPoint)) return;
    const { el } = drag;
    const { x, y } = el.mesh.worldToLocal(hitPoint);

    if (el.type === 'iris') {
        if (x === 0 && y === 0) return;
        const angle = THREE.MathUtils.radToDeg(Math.atan2(y, Math.abs(x)));
        if (drag.angleOffset === null) {
            drag.angleOffset = THREE.MathUtils.radToDeg(el.ugi.group.rotation.z) - angle;
            return;
        }
        const limit = el.ugi.angleLimitDeg;
        const fraction = (angle + drag.angleOffset + limit) / (2 * limit);
        if (setIrisAperture(el, fraction * el.maxApertureDiameter)) drag.changed = true;
        return;
    }

    const angle = THREE.MathUtils.radToDeg(Math.atan2(y, x));
    if (angle === el.props.axisDeg) return;
    el.props.axisDeg = angle;
    el.ugi.setAngle(angle);
    drag.changed = true;
    doRecompute();
}

renderer.domElement.addEventListener('pointerdown', e => {
    if (_ugiDrag || e.button !== 0) return;
    const [hit] = _raycasterFromEvent(e).intersectObjects(ugiPickables, false);
    const el = hit?.object.userData.element;
    if (!el) return;

    const q = el.mesh.getWorldQuaternion(new THREE.Quaternion());
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const center = el.mesh.getWorldPosition(new THREE.Vector3());
    if (e.isTrusted) renderer.domElement.setPointerCapture(e.pointerId);
    _ugiDrag = {
        el, pointerId: e.pointerId, angleOffset: null, changed: false,
        plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center),
        orbitEnabled: orbit.enabled
    };
    orbit.enabled = false;
    _updateUGIAngleFromEvent(e);
    e.preventDefault();
    e.stopPropagation();
}, { capture: true });

window.addEventListener('pointermove', e => {
    if (!_ugiDrag || _ugiDrag.pointerId !== e.pointerId) return;
    _updateUGIAngleFromEvent(e);
    e.preventDefault();
}, { capture: true });

function _finishUGIDrag(e) {
    if (!_ugiDrag || _ugiDrag.pointerId !== e.pointerId) return;
    const { changed, orbitEnabled } = _ugiDrag;
    _ugiDrag = null;
    orbit.enabled = orbitEnabled;
    if (changed) {
        refreshAfterRecompute();
        State.pushHistory();
    }
    e.preventDefault();
    e.stopPropagation();
}

window.addEventListener('pointerup', _finishUGIDrag, { capture: true });
window.addEventListener('pointercancel', _finishUGIDrag, { capture: true });
renderer.domElement.addEventListener('lostpointercapture', _finishUGIDrag);

renderer.domElement.addEventListener('pointerdown', e => {
    _ptrDown.x = e.clientX; _ptrDown.y = e.clientY; _ptrDown.active = true; _viewDragging = false;
});
renderer.domElement.addEventListener('pointermove', e => {
    if (!_ptrDown.active) return;
    const dx = e.clientX - _ptrDown.x, dy = e.clientY - _ptrDown.y;
    if ((dx * dx + dy * dy) > _dragPX_THRESH2) _viewDragging = true;
});
renderer.domElement.addEventListener('pointerup', e => {
  const wasDragging = _viewDragging; _ptrDown.active = false; _viewDragging = false;
  if (GizmoUI.isGizmoPointerDown() || _ugiDrag || wasDragging) { setTimeout(refreshSelectedUI, 0); return; }

  const [hit] = _raycasterFromEvent(e).intersectObjects(selectable.flatMap(_selectionMeshes), false);
  const additive = e.ctrlKey || e.metaKey;  // Ctrl on Win/Linux, ⌘ on macOS
  if (hit) {
    _toggleSelection(_hitTarget(hit.object), additive);
  } else {
    if (additive) { /* keep current selection */ }
    else _clearSelection();
  }
  setTimeout(refreshSelectedUI, 0);
});

// === Multi-transform application ===
// On gizmo drag, compute delta from start and apply to every selected object
let _multiStart = null;

function _captureStartState(ctrl) {
  if (selected.size <= 1) { _multiStart = null; return; }
  // Capture starting world matrices
  _multiStart = {
    gizmoStart: ctrl.object.matrixWorld.clone(),
    entries: [...selected].map(o => ({
      obj: o,
      parent: o.parent,
      worldStart: o.matrixWorld.clone()
    }))
  };
}

function _applyDelta(ctrl) {
  if (!_multiStart || selected.size <= 1) return;

  // Delta = currentGizmo * inverse(startGizmo)
  const gizmoNow = ctrl.object.matrixWorld.clone();
  const gizmoInv = _multiStart.gizmoStart.clone().invert();
  const delta = gizmoNow.multiply(gizmoInv); // world-space delta

  const tmp = new THREE.Matrix4(), local = new THREE.Matrix4();
  const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();

    for (const ent of _multiStart.entries) {
    // newWorld = delta * startWorld
    const newWorld = tmp.multiplyMatrices(delta, ent.worldStart);
    // Convert world matrix to local under current parent
    const parentInv = ent.parent.matrixWorld.clone().invert();
    local.multiplyMatrices(parentInv, newWorld);
    local.decompose(pos, quat, scl);
    ent.obj.position.copy(pos);
    ent.obj.quaternion.copy(quat);
    if (ctrl.mode === 'scale') {
      applySelectionScale(ent.obj, scl);
    } else {
      ent.obj.scale.copy(scl);
    }
  }
  // Keep recomputation/UI in sync (full inspector refresh is debounced)
  syncGizmoInputs();
  doRecompute();
  refreshAfterRecompute();
}

Object.values(GizmoUI.tcontrols).forEach(ctrl => {
  ctrl.addEventListener('mouseDown', () => {
    _captureStartState(ctrl);
    refreshSelectedUI(); // (existing)
  });

  ctrl.addEventListener('change', () => {
  if (!ctrl.object) return;
  if (ctrl.object) {

      if (selected.size > 1 && ctrl.object === multiPivot) {

        _applyDelta(ctrl);

      } else {

        // (existing single-object behavior)

        if (ctrl.object.userData?.isRulerPoint) {
          ctrl.object.scale.set(1, 1, 1);

          Ruler.updateRuler();

        } else {

          // clampToPlaneXZ(ctrl.object); // allow y-movement

          if (ctrl.mode === 'scale') {

            ctrl.object.scale.z = 2;

            GizmoUI.correctLabelScale(ctrl.object, params.labelFontSize);

          }}}}
  if (ctrl.mode === 'scale') {
    applySelectionScale(ctrl.object, ctrl.object.scale);

    const tag = ctrl.object.userData?.element;
    if (tag?.type === 'mirror') {
      if (!tag.props.flat && Number.isFinite(tag.props.R)) {
        clampMirrorSizeToR(ctrl.object, tag.props.R);
      }
      // rebuild from *current* world size every time we scale
      refreshMirrorVisual(tag);
    }
    if (tag?.type === 'thickLens') {
      clampThickLensSizeToR(ctrl.object, ...lensRadii(tag));
      refreshThickLensVisual(tag);
    }
  }
  syncGizmoInputs();
  doRecompute();
  refreshAfterRecompute();
});


  ctrl.addEventListener('mouseUp', () => {
    if (ctrl.object?.userData?.isRulerPoint) Ruler.updateRuler();
    refreshSelectedUI();
    refreshAfterRecompute();
    State.pushHistory();
    _multiStart = null;
  });
});


// Text-entry fields keep their keys; sliders, switches and buttons do not block shortcuts.
const TEXT_ENTRY = 'textarea, select, input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="button"])';
window.addEventListener('keydown', e => {
  const target = e.target;
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest(TEXT_ENTRY))) return;

  // Modal dialogs own the keyboard (the shortcuts sheet also closes with "?").
  const openDialog = document.querySelector('dialog[open]');
  if (openDialog) {
    if (openDialog.id === 'shortcuts-dialog' && e.key === '?') { e.preventDefault(); Shell.toggleShortcuts(); }
    return;
  }

  if ((e.key === 'Delete' || e.key === 'Backspace')) {
    deleteSelectedElements();
  }

  const mod = e.ctrlKey || e.metaKey;
  if (!mod && !e.altKey) {
    if (e.repeat) return;
    if (e.key === '?') { e.preventDefault(); Shell.toggleShortcuts(); return; }
    if (e.key === 'Escape') { if (selected.size || tcontrols.object) _clearSelection(); return; }
    if (e.key === 'Home') { e.preventDefault(); resetView(); return; }
    switch (e.key.toLowerCase()) {
      case 'w': GizmoUI.setGizmoMode('translate'); break;
      case 'e': GizmoUI.setGizmoMode('rotate'); break;
      case 'r': GizmoUI.setGizmoMode('scale'); break;
      case 'f': if (e.shiftKey) frameAll(); else centerViewOnSelection(); break;
      case 't': topView(); break;
      case 'g': toggleParam('showGrid'); break;
      case 'l': toggleParam('showLabels'); break;
      case 'p': toggleParam('showPolarization'); break;
    }
    return;
  }
  if (!mod || e.altKey) return;

  const key = e.key.toLowerCase();
  if (key === 'z') {
    e.preventDefault();
    if (e.shiftKey) State.redo();
    else State.undo();
    return;
  }
  if (key === 'y') {
    e.preventDefault();
    State.redo();
    return;
  }
  if (e.shiftKey) return;

  if (key === 'a') {
    e.preventDefault();
    _replaceSelection([...elements.map(el => el.mesh), ...Sources.sources.map(src => src.group)]);
  } else if ((key === 'c' || key === 'd') && duplicateSelectedElements()) {
    e.preventDefault();
  } else if (key === 'd') {
    e.preventDefault();
  } else if (key === 's') {
    e.preventDefault();
    saveSetup();
  } else if (key === 'o') {
    e.preventDefault();
    State.loadState();
  }
});


function deleteSelectedElements() {
  if (selected.size === 0) return;

  for (const obj of [...selected]) {
    if (obj.userData?.isRulerPoint) {
      const rulerContext = { scene, selectable, tcontrols, pushHistory: State.pushHistory, isRestoringState: State.isRestoring() };
      Ruler.removeRuler(rulerContext);
      continue;
    }
    if (obj.userData?.element?.type === 'source') {
      Sources.removeSourceByGroup(obj);
    } else {
      const i = elements.findIndex(el => el.mesh === obj);
      if (i >= 0) {
        scene.remove(obj);
        const si = selectable.indexOf(obj); if (si >= 0) selectable.splice(si, 1);
        const uh = elements[i]?.ugi?.handle;
        if (uh) { const ui = ugiPickables.indexOf(uh); if (ui >= 0) ugiPickables.splice(ui, 1); }
        elements.splice(i, 1);
      }
    }
  }
  selected.clear();
  tcontrols.detach();
  doRecompute();
  refreshAfterRecompute();
  State.pushHistory();
}


function duplicateSelectedElements() {
  const offset = new THREE.Vector3(0.01, 0, 0.005);
  const duplicates = [];
  const objects = selected.size ? selected : [tcontrols.object];
  for (const obj of objects) {
    const isSource = obj?.userData.element?.type === 'source';
    const original = isSource
      ? Sources.sources.find(src => src.group === obj)
      : elements.find(el => el.mesh === obj);
    if (!original) continue;
    const position = obj.position.clone().add(offset);
    const props = structuredClone(original.props);
    let duplicate;
    if (isSource) {
      const src = Sources.addSource({ position, mode: props.beamMode, recordHistory: false });
      Object.assign(src.props, props);
      src.lastEdited = original.lastEdited;
      Sources.syncSourceW0ZR(src);
      duplicate = src.group;
    } else {
      const el = addElement(copySubstrateProps(recreateFuncs[original.type](props), props), position, { recordHistory: false });
      if (el.type === 'grating') el.props.visibleOrders = props.visibleOrders ?? {};
      duplicate = el.mesh;
    }
    duplicate.quaternion.copy(obj.quaternion);
    duplicate.scale.copy(obj.scale);

    const el = duplicate.userData.element;
    refreshSubstrate(el);
    if (el.type === 'mirror') refreshMirrorVisual(el);
    if (el.type === 'thickLens') refreshThickLensVisual(el);
    applyLabelAppearance(duplicate);
    duplicates.push(duplicate);
  }

  if (!duplicates.length) return false;
  _replaceSelection(duplicates);
  doRecompute();
  refreshAfterRecompute();
  State.pushHistory();
  return true;
}


function centerSelectedElementToBeam() {
  if (selected.size === 0) return;
  let any = false;
  for (const selObj of selected) {
    const tag = selObj.userData.element;
    if (!tag) continue;
    const info = elementLastInfo.get(tag.id) || meterLastInfo.get(tag.id);
    if (info && info.x_mm !== undefined) {
      selObj.position.set(info.x_mm/1000, info.y_mm/1000, info.z_mm/1000);
      any = true;
    }
  }
  if (any) { doRecompute(); refreshAfterRecompute(); State.pushHistory(); }
}

function centerViewOnSelection() {
    const obj = tcontrols.object;
    if (!obj) return;

    const target = obj.getWorldPosition(new THREE.Vector3());
    const meshes = _selectionMeshes(obj);
    if (meshes[0] !== obj) {
        obj.updateWorldMatrix(false, true);
        const bounds = new THREE.Box3();
        for (const mesh of meshes) bounds.expandByObject(mesh);
        bounds.getCenter(target);
    }

    const position = camera.position.clone().sub(orbit.target).add(target);
    setOrbitView(position, target);
}


/* ========= Ribbons & Readouts ========= */
let ribbonMeshes = [];
const beamGroup = new THREE.Group(); scene.add(beamGroup);
const gratingLastInfo = new Map();
const meterLastInfo = new Map();
const elementLastInfo = new Map();

/* ========= Polarization ellipse ========= */
function dominantAxisLabel(vec) {
    const comps = [
        { label: vec.x >= 0 ? '+X' : '-X', mag: Math.abs(vec.x) },
        { label: vec.y >= 0 ? '+Y' : '-Y', mag: Math.abs(vec.y) },
        { label: vec.z >= 0 ? '+Z' : '-Z', mag: Math.abs(vec.z) }
    ];
    comps.sort((a, b) => b.mag - a.mag);
    return comps[0].label;
}

function polarizationEllipseSvg(info) {
    const J = info?.jones;
    const dir = info?.outgoingDir;
    const radius = 50;
    let shape;
    if (!Array.isArray(J) || J.length < 2) {
        const psiDeg = info?.psi_deg ?? info?.psiDeg ?? 0;
        const chiDeg = info?.chi_deg ?? info?.chiDeg ?? 0;
        const b = Math.max(1, radius * Math.abs(Math.tan(chiDeg * Math.PI / 180)));
        shape = `<ellipse cx="0" cy="0" rx="${radius}" ry="${b.toFixed(2)}" transform="rotate(${(-psiDeg).toFixed(2)})"/>`;
    } else {
        const samples = 96;
        const points = [];
        let maxAbs = 1e-6;
        for (let i = 0; i <= samples; i++) {
            const phase = (i / samples) * Math.PI * 2;
            const c = Math.cos(phase);
            const s = Math.sin(phase);
            const x = J[0].re * c + J[0].im * s;
            const y = J[1].re * c + J[1].im * s;
            points.push([x, y]);
            maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y));
        }
        const scale = radius / maxAbs;
        const pathD = points.map(([x, y], idx) =>
            `${idx === 0 ? 'M' : 'L'} ${(x * scale).toFixed(2)} ${(-y * scale).toFixed(2)}`
        ).join(' ');
        shape = `<path d="${pathD} Z"/>`;
    }

    let axisLabels = '';
    if (dir?.isVector3) {
        const { u, v } = buildTransverseBasis(dir, info?.basisUp);
        axisLabels = `<text x="63" y="-5" text-anchor="end">H&#8776;${dominantAxisLabel(v)}</text>`
            + `<text x="5" y="-55" text-anchor="start">V&#8776;${dominantAxisLabel(u)}</text>`;
    }

    return `<svg viewBox="-66 -66 132 132" role="img" aria-label="Polarization ellipse of the output beam">
      <defs><filter id="bb-pol-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4"/></filter></defs>
      <circle r="58" fill="none" stroke="rgba(255,255,255,.08)"/>
      <circle r="29" fill="none" stroke="rgba(255,255,255,.06)" stroke-dasharray="2 3"/>
      <path d="M-62 0H62M0 -62V62" stroke="rgba(255,255,255,.15)" stroke-width="1"/>
      <g fill="rgba(180,140,255,.13)" stroke="#b48cff" stroke-width="2.2" stroke-linejoin="round">
        <g opacity=".6" filter="url(#bb-pol-glow)">${shape}</g>${shape}
      </g>
      <g fill="#8a94a3" font-size="9" font-weight="600" font-family="Inter, system-ui, sans-serif">${axisLabels}</g>
    </svg>`;
}

function polarizationKind(chiDeg) {
    if (!Number.isFinite(chiDeg)) return '';
    const a = Math.abs(chiDeg);
    if (a < 0.5) return 'Linear';
    if (a > 44.5) return 'Circular';
    return 'Elliptical';
}

/* ========= Scene object descriptions (outliner, status, inspector) ========= */
function categoryTitle(cat) {
    return CATEGORIES.find(c => c.id === cat)?.title ?? '';
}

function specSummary(type, p = {}, el = null) {
    const num = (v, digits = 1) => Number.isFinite(v) ? formatNumber(Number(v.toFixed(digits))) : '';
    switch (type) {
        case 'source': return `${num(p.wavelength_nm, 1)} nm${p.beamMode === 'rays' ? ' · rays' : ''}`;
        case 'lens': return Number.isFinite(p.f) ? `f ${num(p.f * 1000)} mm` : '';
        case 'thickLens': return Number.isFinite(p.n) ? `n ${num(p.n, 3)}` : '';
        case 'mirror': return p.dichroic ? 'dichroic' : p.flat ? 'flat' : Number.isFinite(p.R) ? `R ${num(p.R * 1000)} mm` : '';
        case 'polarizer': return Number.isFinite(p.axisDeg) ? `${num(p.axisDeg)}°` : '';
        case 'waveplate': return p.type === 'HWP' ? 'λ/2' : p.type === 'QWP' ? 'λ/4' : `Δ ${num(THREE.MathUtils.radToDeg(p.delta ?? 0))}°`;
        case 'faraday': return Number.isFinite(p.phiDeg) ? `${num(p.phiDeg)}°` : '';
        case 'beamSplitter': return p.polarizing ? `PBS · ${String(p.polTransmit ?? 'Vertical')[0]}` : `R ${num((p.R ?? 0.5) * 100, 0)}%`;
        case 'grating': return p.d_um > 0 ? `${num(1000 / p.d_um, 0)} l/mm` : '';
        case 'customShape': return `${p.dispersion && p.dispersion !== 'constant' ? customShapeMaterialName(p) : `n ${num(p.n, 3)}`} · ${p.surface === 'fresnel' ? 'Fresnel' : `R ${num((p.reflectance ?? 0) * 100, 0)}%`}`;
        case 'iris': {
            const d = el?.apertureDiameter ?? p.apertureDiameter;
            return Number.isFinite(d) ? `⌀ ${num(d * 1000, 2)} mm` : '';
        }
        default: return '';
    }
}

function describeObject(obj) {
    if (obj?.userData?.isRulerPoint) {
        const d = describeElement('ruler');
        return { ...d, name: d.title, meta: '3-point', type: 'ruler' };
    }
    const tag = obj?.userData?.element;
    if (tag?.type === 'source') {
        const src = Sources.sources.find(s => s.group === obj);
        const d = describeElement('source', src?.props);
        return { ...d, name: src?.props.label?.trim() || d.title, meta: specSummary('source', src?.props), type: 'source' };
    }
    const el = elements.find(x => x.mesh === obj);
    const type = el?.type ?? tag?.type ?? 'lens';
    const d = describeElement(type, el?.props);
    return { ...d, name: el?.props.label?.trim() || d.title, meta: specSummary(type, el?.props, el), type };
}

function findSceneObject(id) {
    const ruler = Ruler.getRuler();
    return Sources.sources.find(s => s.group.uuid === id)?.group
        ?? elements.find(el => el.mesh.uuid === id)?.mesh
        ?? (ruler && ruler.points.p2.uuid === id ? ruler.points.p2 : null);
}

function renderOutliner() {
    const focused = tcontrols.object && tcontrols.object !== multiPivot ? [tcontrols.object] : [];
    const highlighted = selected.size ? selected : new Set(focused);
    const isRulerSelected = [...highlighted].some(o => o?.userData?.isRulerPoint);
    const items = [];
    const push = (obj, group, selectedFlag) => {
        const d = describeObject(obj);
        items.push({ id: obj.uuid, name: d.name, meta: d.meta, icon: d.icon, cat: d.cat, group, selected: selectedFlag });
    };
    for (const src of Sources.sources) push(src.group, 'Sources', highlighted.has(src.group));
    for (const el of elements) push(el.mesh, 'Components', highlighted.has(el.mesh));
    const ruler = Ruler.getRuler();
    if (ruler) push(ruler.points.p2, 'Tools', isRulerSelected);
    Shell.renderOutliner(items);
}

function updateSelectionStatus() {
    const obj = tcontrols.object;
    let text = 'Nothing selected';
    if (selected.size > 1) text = `${selected.size} objects selected`;
    else if (obj) text = describeObject(obj).name;
    Shell.setSelectionStatus(text);
}

/* ========= Inspector ========= */
const inspectorPane = document.getElementById('pane-selection');
const inspectorHeader = document.getElementById('inspector-header');
const inspectorFooter = document.getElementById('inspector-footer');
const insp = new Panel(document.getElementById('inspector-body'), { key: 'inspector' });
let elFolder = null;
const ui = { kind: "--" };
let _inspectorKey = null;

const PROPERTY_SECTIONS = {
    lens: 'Lens', thickLens: 'Lens geometry', mirror: 'Mirror', polarizer: 'Polarizer', waveplate: 'Retarder',
    faraday: 'Faraday rotation', beamSplitter: 'Splitting', iris: 'Aperture', grating: 'Grating', customShape: 'Shape'
};

function syncGizmoInputs(selObj = tcontrols.object) {
    if (!selObj) return;
    const set = (id, value, digits = 4) => {
        const input = document.getElementById(id);
        if (input) input.value = Number.isFinite(value) ? String(Number(value.toFixed(digits))) : '';
    };
    set('gizmo-pos-x', selObj.position.x * 1000);
    set('gizmo-pos-y', selObj.position.y * 1000);
    set('gizmo-pos-z', selObj.position.z * 1000);

    selObj.rotation.order = 'YXZ';
    set('gizmo-rot-yaw', THREE.MathUtils.radToDeg(selObj.rotation.y), 3);
    set('gizmo-rot-tilt', THREE.MathUtils.radToDeg(selObj.rotation.x), 3);

    const baseWidth = selObj.geometry?.parameters?.width;
    const baseHeight = selObj.geometry?.parameters?.height;
    set('gizmo-scale-width', baseWidth ? selObj.scale.x * baseWidth * 1000 : selObj.scale.x, baseWidth ? 2 : 3);
    set('gizmo-scale-height', baseHeight ? selObj.scale.y * baseHeight * 1000 : selObj.scale.y, baseHeight ? 2 : 3);
    const widthUnit = document.getElementById('gizmo-scale-width-unit');
    const heightUnit = document.getElementById('gizmo-scale-height-unit');
    if (widthUnit) widthUnit.textContent = baseWidth ? 'mm' : '×';
    if (heightUnit) heightUnit.textContent = baseHeight ? 'mm' : '×';
}

function inspectorKey(selObj) {
    if (!selObj) return '';
    if (selected.size > 1) return `multi:${[...selected].map(o => o.uuid).sort().join(',')}`;
    return selObj.uuid;
}

function refreshSelectedUI() {
    updateSelectedPlot = null;
    const selObj = tcontrols.object;
    syncGizmoInputs(selObj);
    syncViewToggles();
    renderOutliner();
    updateSelectionStatus();

    const key = inspectorKey(selObj);
    const sameTarget = key === _inspectorKey;
    const focus = sameTarget ? captureFocus(inspectorPane) : null;
    const scrollTop = inspectorPane.scrollTop;
    if (key && !sameTarget) Shell.showInspectorTab('selection');
    _inspectorKey = key;

    Ruler.destroyRulerUI();
    insp.clear();
    elFolder = null;
    inspectorHeader.replaceChildren();
    inspectorFooter.replaceChildren();

    if (!selObj) renderEmptyInspector();
    else if (selObj.userData.isRulerPoint) renderRulerInspector();
    else if (selected.size > 1) renderMultiInspector();
    else renderElementInspector(selObj);

    inspectorPane.scrollTop = sameTarget ? scrollTop : 0;
    restoreFocus(inspectorPane, focus);
}

function footerButton({ label, iconName, title, onClick, disabled = false, tone = '' }) {
    const button = h('button', `bb-btn${tone ? ` bb-btn--${tone}` : ''}`, { type: 'button', title });
    button.innerHTML = `${icon(iconName, { size: 16 })}<span></span>`;
    button.lastChild.textContent = label;
    button.disabled = disabled;
    button.addEventListener('click', onClick);
    inspectorFooter.append(button);
    return button;
}

function renderHeader({ iconName, cat, kicker, title, labeled = null, onLabel = null, placeholder = '', actions = [], chips = [] }) {
    const head = h('div', 'insp-head');
    const row = h('div', 'insp-head-row');
    const chip = h('div', 'insp-chip', { html: icon(iconName, { size: 22 }) });
    if (cat) chip.dataset.cat = cat;
    const titles = h('div', 'insp-titles', {}, [
        h('div', 'insp-kicker', { text: kicker }),
        h('div', 'insp-title', { text: title, title })
    ]);
    const actionBar = h('div', 'insp-actions');
    for (const action of actions) {
        const button = h('button', `bb-icon-btn${action.danger ? ' is-danger' : ''}`, {
            type: 'button', title: action.title, 'aria-label': action.title, html: icon(action.icon, { size: 17 })
        });
        button.disabled = !!action.disabled;
        button.addEventListener('click', action.onClick);
        actionBar.append(button);
    }
    row.append(chip, titles, actionBar);
    head.append(row);

    if (labeled && onLabel) {
        const wrap = h('div', 'insp-name', { 'data-bb-key': 'header/label', html: icon('label', { size: 15 }) });
        const input = h('input', '', {
            type: 'text', placeholder, 'aria-label': 'Label shown in the workspace', spellcheck: 'false', autocomplete: 'off',
            title: 'Label shown next to the component in the workspace. Leave empty for the automatic label.'
        });
        input.value = labeled.props.label || '';
        input.addEventListener('change', () => onLabel(input.value));
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
            if (event.key === 'Escape') { input.value = labeled.props.label || ''; input.blur(); }
        });
        wrap.append(input);
        head.append(wrap);
    }

    if (chips.length) {
        const list = h('div', 'insp-chips');
        for (const c of chips) {
            const pill = h('span', 'bb-pill', { html: icon(c.icon, { size: 13 }) });
            if (c.cat) pill.dataset.cat = c.cat;
            pill.append(document.createTextNode(c.text));
            list.append(pill);
        }
        head.append(list);
    }
    inspectorHeader.append(head);
}

const commonActions = () => [
    { icon: 'focus', title: 'Focus view on selection (F)', onClick: centerViewOnSelection },
    { icon: 'duplicate', title: 'Duplicate (Ctrl+D)', onClick: duplicateSelectedElements },
    { icon: 'trash', title: 'Delete (Del)', danger: true, onClick: deleteSelectedElements },
];

function renderExampleGuide(example) {
    const node = h('div', 'example-guide', {}, [
        h('div', 'insp-kicker', { text: 'Optical example' }),
        h('h3', '', { text: example.title }),
        h('p', '', { text: example.detail }),
        h('p', 'example-tip', {}, [h('strong', '', { text: 'Try this' }), example.tip])
    ]);
    const target = elements.find(el => el.props.label === example.target)?.mesh
        ?? Sources.sources.find(src => src.props.label === example.target)?.group;
    if (target) {
        const inspect = h('button', 'bb-btn bb-btn--primary', { type: 'button', text: 'Inspect ' + example.target });
        inspect.addEventListener('click', () => _replaceSelection([target]));
        node.append(inspect);
    }
    const restart = h('button', 'bb-btn', { type: 'button', text: 'Restart example' });
    restart.addEventListener('click', () => openExample(example));
    node.append(restart, h('small', '', { text: 'Deselect components to return to this guide.' }));
    insp.addNode(node);
}

function renderEmptyInspector() {
    if (activeExample) return renderExampleGuide(activeExample);
    const node = h('div', 'insp-empty');
    node.innerHTML = `<div class="insp-empty-art">${icon('cursor', { size: 30 })}</div>
        <h3>Nothing selected</h3>
        <p>Click a component on the table to inspect and tune it, or add a new one from the library.</p>`;
    const browse = h('button', 'bb-btn', { type: 'button' });
    browse.innerHTML = `${icon('components', { size: 16 })}<span>Browse components</span>`;
    browse.addEventListener('click', () => Shell.revealLibrary());
    const list = h('div', 'shortcut-list');
    const rows = [
        ['Select everything', ['Ctrl', 'A']],
        ['Add to selection', ['Ctrl', '+click']],
        ['Duplicate selection', ['Ctrl', 'D']],
        ['Delete selection', ['Del']],
        ['Undo', ['Ctrl', 'Z']],
        ['Frame all objects', ['Shift', 'F']],
        ['All shortcuts', ['?']],
    ];
    for (const [label, keys] of rows) {
        const keyBox = h('span');
        for (const k of keys) keyBox.append(k.startsWith('+') ? document.createTextNode(k) : h('kbd', '', { text: k }));
        list.append(h('div', '', {}, [h('span', '', { text: label }), keyBox]));
    }
    node.append(browse, list);
    insp.addNode(node);
}

function renderRulerInspector() {
    const rulerContext = { scene, selectable, tcontrols, pushHistory: State.pushHistory, isRestoringState: State.isRestoring() };
    const removeTool = () => {
        Ruler.removeRuler(rulerContext);
        _clearSelection();
    };
    renderHeader({
        iconName: 'ruler', cat: 'measure', kicker: 'Measurement', title: 'Measurement Tool',
        actions: [
            { icon: 'focus', title: 'Focus view on selection (F)', onClick: centerViewOnSelection },
            { icon: 'trash', title: 'Remove measurement tool', danger: true, onClick: removeTool },
        ]
    });
    Ruler.buildRulerUI(insp, State.pushHistory, rulerContext);
    Ruler.updateRuler();
    footerButton({ label: 'Remove tool', iconName: 'trash', title: 'Remove the measurement tool', onClick: removeTool, tone: 'danger' });
}

function renderMultiInspector() {
    const objects = [...selected];
    const groups = new Map();
    for (const obj of objects) {
        const d = describeObject(obj);
        const entry = groups.get(d.entry.name) ?? { d, n: 0 };
        entry.n++;
        groups.set(d.entry.name, entry);
    }
    renderHeader({
        iconName: 'layers', cat: null, kicker: 'Multiple selection', title: `${objects.length} objects selected`,
        actions: commonActions(),
        chips: [...groups.values()].map(({ d, n }) => ({ icon: d.icon, cat: d.cat, text: `${n} × ${d.entry.name}` }))
    });

    const list = insp.addFolder('Selected objects');
    list.badge(String(objects.length));
    const ul = h('div', 'outliner');
    for (const obj of objects) {
        const d = describeObject(obj);
        const button = h('button', 'outliner-item', { type: 'button', title: 'Select only this object' });
        button.dataset.cat = d.cat;
        button.innerHTML = `<span class="oi-icon">${icon(d.icon, { size: 14 })}</span><span class="oi-name"></span><span class="oi-meta"></span>`;
        button.querySelector('.oi-name').textContent = d.name;
        button.querySelector('.oi-meta').textContent = d.meta;
        button.addEventListener('click', () => _replaceSelection([obj]));
        ul.append(button);
    }
    ul.style.padding = '0 0 6px';
    list.addNode(ul);
    list.addNote('Move, rotate or resize the whole group with the transform dock, or type exact values into its fields.', 'muted');

    const anyBeam = objects.some(obj => {
        const id = obj.userData.element?.id;
        return id !== undefined && (elementLastInfo.has(id) || meterLastInfo.has(id));
    });
    footerButton({ label: 'Center on beam', iconName: 'target', title: 'Move each selected component onto the beam that hits it', onClick: centerSelectedElementToBeam, disabled: !anyBeam });
}

// Custom-shape glass: constant n, a Sellmeier fit (catalogue or custom coefficients) or an n(λ) data file.
const dispersionFileInput = h('input', '', { type: 'file', accept: '.csv,.txt,.tsv,.dat,text/csv,text/plain', hidden: true });
document.body.append(dispersionFileInput);
let _dispersionTarget = null;
dispersionFileInput.addEventListener('change', async () => {
    const file = dispersionFileInput.files[0];
    const el = _dispersionTarget;
    dispersionFileInput.value = '';
    if (!file || !el) return;
    try {
        const { table, unit } = parseDispersionData(await file.text());
        Object.assign(el.props, { dispersion: 'table', dispersionTable: table, dispersionSource: file.name });
        refreshCustomShapeVisual(el);
        updateElementLabel(el);
        GizmoUI.correctLabelScale(el.mesh, params.labelFontSize);
        doRecompute();
        refreshAfterRecompute();
        State.pushHistory();
        Shell.toast(`Loaded ${table.length} points, ${formatNumber(table[0][0])}–${formatNumber(table.at(-1)[0])} nm (wavelengths read as ${unit})`, { tone: 'ok' });
    } catch (error) {
        Shell.toast(`Could not read ${file.name}: ${error.message}`, { tone: 'error', duration: 6000 });
    }
});

function renderDispersion(e, info) {
    const section = insp.addFolder('Dispersion');
    const p = e.props;
    const apply = (record = true) => {
        refreshCustomShapeVisual(e);
        updateElementLabel(e);
        GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
        doRecompute();
        if (record) { refreshAfterRecompute(); State.pushHistory(); }
    };
    const MODELS = { constant: 'Constant', sellmeier: 'Sellmeier', table: 'File' };
    ui.cs_dispersion = MODELS[p.dispersion] ?? MODELS.constant;
    section.add(ui, "cs_dispersion", Object.values(MODELS)).name("Index model").onChange(v => {
        p.dispersion = Object.keys(MODELS).find(key => MODELS[key] === v) ?? 'constant';
        apply();
    }).title('Constant: one n for every wavelength. Sellmeier: n(λ) from a glass catalogue or your own coefficients. From file: measured n(λ) data.');

    if (p.dispersion === 'constant') {
        ui.cs_n = p.n;
        live(section.add(ui, "cs_n", 1, 4, 0.001).name("Refractive index n"), v => { p.n = Math.max(1, Number(v) || 1.5); apply(false); });
    } else if (p.dispersion === 'sellmeier') {
        ui.cs_glass = p.sellmeierMaterial;
        section.add(ui, "cs_glass", [...Object.keys(SELLMEIER_MATERIALS), CUSTOM_SELLMEIER]).name("Material")
            .onChange(v => { p.sellmeierMaterial = v; apply(); });
        if (p.sellmeierMaterial === CUSTOM_SELLMEIER) {
            section.addNote('n²(λ) = 1 + Σ Bᵢ λ² / (λ² − Cᵢ), with λ in µm and Cᵢ in µm².', 'muted');
            for (const [key, index] of [['B', 0], ['C', 0], ['B', 1], ['C', 1], ['B', 2], ['C', 2]]) {
                const field = `cs_${key}${index}`;
                ui[field] = p.sellmeierCustom[key][index];
                live(section.add(ui, field).name(`${key}${index + 1}${key === 'C' ? ' (µm²)' : ''}`),
                    v => { p.sellmeierCustom[key][index] = Number(v) || 0; apply(false); });
            }
        } else {
            const glass = SELLMEIER_MATERIALS[p.sellmeierMaterial];
            section.addNote(`${glass.source} · fit valid ${formatNumber(glass.range[0] * 1000)}–${formatNumber(glass.range[1] * 1000)} nm`, 'muted');
        }
    } else {
        section.addButtons([{
            label: p.dispersionTable.length ? 'Replace n(λ) data…' : 'Load n(λ) data…', icon: 'open',
            title: 'CSV or text file with two columns: wavelength (nm or µm) and n',
            onClick: () => { _dispersionTarget = e; dispersionFileInput.click(); }
        }]);
        if (p.dispersionTable.length) {
            const t = p.dispersionTable;
            const ns = t.map(row => row[1]);
            section.addNote(`${p.dispersionSource || 'Data'} · ${t.length} points · ${formatNumber(t[0][0])}–${formatNumber(t.at(-1)[0])} nm · n ${Math.min(...ns).toFixed(4)}–${Math.max(...ns).toFixed(4)}. Linear between points, the end values beyond them.`, 'muted');
        } else {
            section.addNote('Two columns, wavelength then n, separated by commas, tabs or spaces. Header lines are skipped; wavelengths up to 50 are read as µm, larger ones as nm. refractiveindex.info CSV files work as they are. Until data is loaded the constant n is used.', 'muted');
        }
    }

    // Index at the Fraunhofer lines and the Abbe number, and at the wavelength of the beam that reaches the shape.
    if (p.dispersion !== 'constant' && (p.dispersion !== 'table' || p.dispersionTable.length)) {
        const at = lambda => shapeIndex(p, lambda);
        const metrics = section.addMetrics();
        metrics.add('nF', { label: `n_F · ${FRAUNHOFER.F.toFixed(1)} nm`, value: at(FRAUNHOFER.F).toFixed(5) });
        metrics.add('nd', { label: `n_d · ${FRAUNHOFER.d.toFixed(1)} nm`, value: at(FRAUNHOFER.d).toFixed(5) });
        metrics.add('nC', { label: `n_C · ${FRAUNHOFER.C.toFixed(1)} nm`, value: at(FRAUNHOFER.C).toFixed(5) });
        const abbe = abbeNumber(at);
        metrics.add('vd', { label: 'Abbe number V_d', value: Number.isFinite(abbe) ? abbe.toFixed(2) : '∞', title: '(n_d − 1) / (n_F − n_C)' });
    }
    if (info?.glass) {
        section.addNote(`The beam reaching the shape: n = ${info.glass.n.toFixed(5)} at ${info.glass.lambda_nm.toFixed(1)} nm.`, '');
        const warning = rangeWarning(p, info.glass.lambda_nm);
        if (warning) section.addNote(warning, 'warn');
    }
}

// Optional glass plate behind a thin transmissive element (beam splitter, grating, flat or dichroic mirror,
// polarizer, waveplate, Faraday rotator).
function renderSubstrate(e) {
    const section = insp.addFolder('Substrate');
    const rebuild = () => { refreshSubstrate(e); doRecompute(); refreshAfterRecompute(); State.pushHistory(); };
    ui.sub_on = !!e.props.substrate;
    section.add(ui, "sub_on").name("Glass substrate").hint('A real plate behind the surface')
        .onChange(v => { e.props.substrate = !!v; rebuild(); })
        .title('Transmitted beams refract through a glass plate of this thickness: a tilted plate shifts the beam sideways and moves its focus.');
    if (!e.props.substrate) return;
    ui.sub_t = e.props.substrateThickness * 1e3;
    live(section.add(ui, "sub_t", 0.1, 25, 0.1).name("Thickness (mm)"),
        v => { e.props.substrateThickness = Math.max(0.01, Number(v) || 0) * 1e-3; refreshSubstrate(e); doRecompute(); });
    ui.sub_n = e.props.substrateN;
    live(section.add(ui, "sub_n", 1, 4, 0.001).name("Refractive index n"),
        v => { e.props.substrateN = Math.max(1, Number(v) || 1.5); doRecompute(); });
    ui.sub_fresnel = !!e.props.substrateFresnel;
    section.add(ui, "sub_fresnel").name("Back-face Fresnel reflection")
        .onChange(v => { e.props.substrateFresnel = !!v; doRecompute(); refreshAfterRecompute(); State.pushHistory(); })
        .title('Off: the back face is anti-reflection coated. On: it reflects by the Fresnel equations, which adds the usual ghost beam.');
    section.addNote('The plate sits behind the element’s surface, along its facing direction (rotate the element by 180° to put it in front).', 'muted');
}

// Faces met by the main beam in a custom shape: angle of incidence, reflected / transmitted power and,
// with Fresnel surfaces, the s and p reflectances and the s–p phase difference under total internal reflection.
function renderSurfaceHits(faces, fresnel) {
    const section = insp.addFolder('Surface hits');
    const pct = v => `${(v * 100).toFixed(v < 0.001 && v > 0 ? 3 : 2)}%`;
    const head = h('tr', '', {}, ['#', 'AOI', 'R', 'T', ...(fresnel ? ['Rs', 'Rp'] : [])].map(text => h('th', '', { text })));
    const rows = faces.map((face, i) => h('tr', face.tir ? 'is-tir' : '', {}, [
        h('td', '', { text: `${i + 1}${face.entering ? ' in' : ' out'}` }),
        h('td', '', { text: `${face.aoi_deg.toFixed(2)}°` }),
        h('td', '', { text: face.tir ? 'TIR' : pct(face.R) }),
        h('td', '', { text: pct(face.T) }),
        ...(fresnel ? [h('td', '', { text: pct(face.Rs) }), h('td', '', { text: pct(face.Rp) })] : [])
    ]));
    section.addNode(h('table', 'bb-hits', {}, [h('thead', '', {}, head), h('tbody', '', {}, rows)]));
    const radii = faces.flatMap((f, i) => Number.isFinite(f.radiusMm)
        ? [`#${i + 1} (${f.radiusMm > 0 ? '+' : ''}${Number(f.radiusMm.toPrecision(5))} mm)`] : []);
    if (radii.length) {
        section.addNote(`Local radius · ${radii.join(' · ')}. Positive when the centre of curvature is ahead of the incoming beam.`, 'muted');
    }
    const tir = faces.filter(face => face.tir && Number.isFinite(face.phase_deg));
    if (tir.length) {
        section.addNote(`Total internal reflection shifts p against s by ${tir.map(face => `${face.phase_deg.toFixed(2)}°`).join(', ')} (face ${tir.map(face => faces.indexOf(face) + 1).join(', ')}).`, 'muted');
    }
    section.addNote(`${fresnel ? 'R and T for this beam’s polarization; Rs and Rp for pure s and p light. ' : ''}“in” enters the glass, “out” leaves it. Weaker reflected or transmitted beams are traced too.`, 'muted');
}

function renderOutput(info, tag) {
    const isMeter = tag?.type === 'multimeter';
    if (isMeter) updateSelectedPlot = renderDetectorPlot(insp, tag, info);
    const section = insp.addFolder(isMeter ? 'Detector reading' : 'Output beam');
    if (info.branchLimitReached) section.addNote('Branch limit reached. This reading may be incomplete.');
    const multiple = isMeter && info.contributions > 1;
    if (multiple) {
        section.badge(`${info.contributions} contributions`);
        section.addNote('Both plots and the total intensity add all arrivals without interference. Beam properties, polarization and alignment describe the strongest contribution.', 'muted');
    }
    const metrics = section.addMetrics();
    const fixed = (value, digits) => Number.isFinite(value) ? value.toFixed(digits) : "—";
    const AXIS_NAMES = { T: 'Tangential', S: 'Sagittal', H: 'Horizontal', V: 'Vertical' };
    const axes = info.astigmatismAxes ?? ['T', 'S'];
    const intensityText = value => value > 0 && value < 0.001 ? value.toExponential(2) : fixed(value, 3);
    const formatWaist = position => {
        const xyz = position?.toArray();
        return xyz?.every(Number.isFinite) ? xyz.map(v => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3)).join(', ') : "—";
    };

    metrics.add('I', { label: multiple ? 'Total relative intensity' : 'Relative intensity', value: intensityText(info.Irel), wide: true, bar: Number.isFinite(info.Irel) ? Math.min(1, info.Irel) : 0 });
    if (multiple) metrics.add('peak', { label: 'Strongest contribution', value: intensityText(info.peakIrel), wide: true });
    if (info.mirrorFocalLengths_mm) {
        metrics.add('f', { label: 'Focal length', tags: ['T', 'S'], unit: 'mm', value: info.mirrorFocalLengths_mm.map(f => fixed(f, 3)) });
    }
    if (info.astigmatism) {
        const [tangential, sagittal] = info.astigmatism;
        const pair = (key, digits) => [tangential, sagittal].map(axis => fixed(axis[key], digits));
        metrics.add('w', { label: 'Beam radius', tags: axes, unit: 'µm', value: pair('w_um', 3) });
        if (isMeter) {
            metrics.add('R', { label: 'Curvature radius', tags: axes, unit: 'mm', value: pair('R_mm', 2) });
            metrics.add('lambda', { label: 'Wavelength', unit: 'nm', value: fixed(info.wavelength_nm, 2) });
        }
        metrics.add('w0', { label: 'Waist w₀', tags: axes, unit: 'µm', value: pair('w0_um', 3) });
        metrics.add('z', { label: 'Distance to waist', tags: axes, unit: 'mm', value: pair('z_to_waist_mm', 2) });
        metrics.add('zR', { label: 'Rayleigh range', tags: axes, unit: 'mm', value: pair('zR_mm', 2) });
        metrics.add('tw', { label: `${AXIS_NAMES[axes[0]]} waist (x, y, z)`, unit: 'mm', value: formatWaist(tangential.waistPosition_mm), wide: true });
        metrics.add('sw', { label: `${AXIS_NAMES[axes[1]]} waist (x, y, z)`, unit: 'mm', value: formatWaist(sagittal.waistPosition_mm), wide: true });
    } else if (isMeter) {
        metrics.add('w', { label: 'Beam radius w', unit: 'µm', value: fixed(info.w_um, 3) });
        metrics.add('R', { label: 'Curvature radius', unit: 'mm', value: fixed(info.R_mm, 2) });
        metrics.add('lambda', { label: 'Wavelength', unit: 'nm', value: fixed(info.wavelength_nm, 2) });
    } else {
        metrics.add('w0', { label: 'Waist w₀', unit: 'µm', value: fixed(info.w0_um, 3) });
        metrics.add('z', { label: 'Distance to waist', unit: 'mm', value: fixed(info.z_to_waist_mm, 2) });
        metrics.add('zR', { label: 'Rayleigh range', unit: 'mm', value: fixed(info.zR_mm, 2) });
        metrics.add('wp', { label: 'Waist position (x, y, z)', unit: 'mm', value: formatWaist(info.waistPosition_mm), wide: true });
    }
    metrics.balance();

    // Polarization angles and ellipse
    const psi = info.psi_deg ?? info.psiDeg;
    const chi = info.chi_deg ?? info.chiDeg;
    const polSection = insp.addFolder('Polarization state');
    const card = h('div', 'pol-card', { html: polarizationEllipseSvg(info) });
    const stats = h('div', 'pol-stats');
    const kind = polarizationKind(chi);
    if (kind) stats.append(h('span', 'pol-kind', { text: kind }));
    const stat = (label, value) => {
        const valueEl = h('div', 'pol-stat-value', { text: value });
        if (value !== '—') valueEl.append(h('small', '', { text: '°' }));
        return h('div', '', {}, [h('div', 'pol-stat-label', { text: label }), valueEl]);
    };
    stats.append(stat('Azimuth Ψ', isFinite(psi) ? psi.toFixed(2) : "—"), stat('Ellipticity χ', isFinite(chi) ? chi.toFixed(2) : "—"));
    card.append(stats);
    polSection.addNode(card);
}

function renderElementInspector(selObj) {
    const tag = selObj.userData.element || null;
    const e = elements.find(x => x.mesh === selObj) || (tag?.type === 'source' ? null : elements.find(x => x.id === tag?.id));
    const src = tag?.type === 'source' ? Sources.sources.find(s => s.group === selObj) : null;
    const info = e ? (elementLastInfo.get(e.id) || meterLastInfo.get(e.id)) : null;
    const type = tag?.type ?? '--';
    ui.kind = type;

    const labeled = src ?? e;
    const d = describeElement(type === '--' ? 'lens' : type, labeled?.props);
    const autoLabel = selObj.children.find(child => child.isSprite)?.userData.labelText;
    renderHeader({
        iconName: d.icon, cat: d.cat, kicker: categoryTitle(d.cat), title: d.title,
        labeled,
        placeholder: labeled?.props.label ? 'Automatic label' : (autoLabel || 'Automatic label'),
        onLabel: value => {
            labeled.props.label = value;
            if (src) Sources.refreshSourceVisual(src);
            else {
                updateElementLabel(e);
                applyLabelAppearance(e.mesh);
            }
            if (BeamCaustic.getSource()) doRecompute();
            State.pushHistory();
            renderOutliner();
            updateSelectionStatus();
        },
        actions: commonActions()
    });

    const isMeter = type === 'multimeter';
    if (info && isMeter) renderOutput(info, tag);

    // ----- Source: per-source controls (bandwidth included) -----
    if (src) {
        Sources.buildSourceUI(insp, src, live, ui);
        if (src.props.beamMode !== 'rays') {
            footerButton({
                label: 'Beam caustic', iconName: 'chart', title: 'Plot the beam radius along every traced path',
                onClick: () => { BeamCaustic.open(src); doRecompute(); }
            });
        }
    }

    const sectionTitle = PROPERTY_SECTIONS[type];
    const hasAoi = !!(info && info.aoi_deg !== undefined && info.incomingDir);
    if (e && (sectionTitle || hasAoi)) elFolder = insp.addFolder(sectionTitle ?? 'Alignment');

    // ----- Angle of Incidence (editable if beam is hitting) -----
    if (hasAoi) {
        ui.aoi_deg = info.aoi_deg;
        live(
            elFolder.add(ui, "aoi_deg", 0, 90).name("Incidence angle (deg)"),
            v => {
                // Find the most up-to-date info, as it might have changed since the panel was built
                const currentInfo = elementLastInfo.get(tag.id) || meterLastInfo.get(tag.id);
                if (!currentInfo || !currentInfo.incomingDir || !tcontrols.object) return;

                const selObj = tcontrols.object;
                const incoming = currentInfo.incomingDir;
                const nOld = new THREE.Vector3(0, 0, 1).applyQuaternion(selObj.quaternion);
                const axis = new THREE.Vector3().crossVectors(incoming, nOld);
                const cosAngle = incoming.dot(nOld);
                const currentAngle = Math.atan2(axis.length(), Math.abs(cosAngle));
                const deltaAngleRad = THREE.MathUtils.degToRad(v) - currentAngle;
                if (cosAngle < 0) axis.negate();

                // Handle case where vectors are parallel (axis is zero vector)
                if (axis.lengthSq() === 0) {
                    // This happens at near-normal incidence. Any rotation axis in the element's plane is valid.
                    // We'll use the element's local X-axis (world-transformed) as a stable default.
                    axis.set(1, 0, 0).applyQuaternion(selObj.quaternion).normalize();
                }

                const rotQuat = new THREE.Quaternion().setFromAxisAngle(axis.normalize(), deltaAngleRad);

                // Apply rotation: q_new = rotQuat * q_old
                selObj.quaternion.premultiply(rotQuat);

                // Ensure there's no "roll" (rotation about Z in local YXZ frame)
                const euler = new THREE.Euler().setFromQuaternion(selObj.quaternion, 'YXZ');
                euler.z = 0;
                selObj.setRotationFromEuler(euler);

                doRecompute();
            }
        ).title('Angle between the incoming beam and the surface normal. Editing it rotates the component.');
    }

    // Lens
    if (type === "customShape" && e) {
        const refreshShape = () => {
            refreshCustomShapeVisual(e);
            updateElementLabel(e);
            GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
            doRecompute();
        };
        const SURFACES = { ratio: 'R / T ratio', fresnel: 'Fresnel' };
        ui.cs_surface = SURFACES[e.props.surface] ?? SURFACES.ratio;
        elFolder.add(ui, "cs_surface", Object.values(SURFACES)).name("Surface").onChange(v => {
            e.props.surface = v === SURFACES.fresnel ? 'fresnel' : 'ratio';
            refreshShape();
            refreshAfterRecompute();
            State.pushHistory();
        }).title('R / T ratio: every face reflects a fixed fraction. Fresnel: R and T follow from n, the angle of incidence and the s/p polarization.');
        if (e.props.surface !== 'fresnel') {
            ui.cs_R = (e.props.reflectance ?? 0) * 100;
            const tRow = { T: 100 - ui.cs_R };
            live(elFolder.add(ui, "cs_R", 0, 100, 0.1).name("Reflectance R (%)"), v => {
                e.props.reflectance = Math.min(100, Math.max(0, Number(v) || 0)) / 100;
                tRow.T = Number((100 - e.props.reflectance * 100).toFixed(3));
                tCtrl.updateDisplay();
                refreshShape();
            }).title('Fraction of the power reflected at every face; the rest is transmitted. Total internal reflection still reflects everything.');
            const tCtrl = elFolder.add(tRow, "T").name("Transmittance T (%)").readonly();
        }
        // World thickness = props × scale.y / 2 (elements sit at scale 2).
        const scaleY = () => (Math.abs(e.mesh.scale.y) || 2) / 2;
        ui.cs_thickness_mm = e.props.thickness * scaleY() * 1e3;
        live(elFolder.add(ui, "cs_thickness_mm", 0.1, 100, 0.1).name("Thickness (mm)"),
            v => { e.props.thickness = Math.max(0.1, Number(v)) * 1e-3 / scaleY(); refreshShape(); });
        ui.cs_curved = e.props.curvedFaces !== false;
        elFolder.add(ui, "cs_curved").name("Curved faces").onChange(v => {
            e.props.curvedFaces = !!v;
            refreshShape();
            refreshAfterRecompute();
            State.pushHistory();
        }).title('Fit arcs to smooth parts of the outline. Their local curvature focuses or spreads the beam in one direction. Switch off to keep every face flat.');
        elFolder.addButtons([{ label: 'Edit shape…', icon: 'customShape', title: 'Redraw or adjust the outline', onClick: () => editCustomShape(e) }]);
    }

    if (type === "lens" && e) {
        let committed = e.props.f;
        ui.f_mm = committed * 1e3;
        const applyFocalLength = f => {
            e.props.f = f;
            updateElementLabel(e);
            GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
            doRecompute();
        };
        const ctrl = elFolder.add(ui, "f_mm", -10000, 10000, 0.1).name("Focal length f (mm)")
            .onChange(v => {
                const f = Number(v) * 1e-3;
                if (validFocalLength(f)) applyFocalLength(f);
            })
            .onFinishChange(v => {
                const f = Number(v) * 1e-3;
                if (!validFocalLength(f)) {
                    ui.f_mm = committed * 1e3;
                    ctrl.updateDisplay();
                    applyFocalLength(committed);
                    Shell.toast('Focal length cannot be zero. The previous value was restored.', { tone: 'warn' });
                    return;
                }
                committed = f;
                applyFocalLength(f);
                refreshAfterRecompute();
                State.pushHistory();
            });
    }

    // Thick Lens
    if (type === "thickLens" && e) {
        refreshThickLensVisual(e);

        ui.tl_n = Number.isFinite(Number(e.props.n)) ? Number(e.props.n) : 1.5;

        let tMin_m = Math.max(1e-6, Number(e.props._thicknessMin) || 1e-6);
        let tCur_m = Number(e.props.thickness);
        if (!Number.isFinite(tCur_m) || tCur_m < tMin_m) {
            tCur_m = Math.max(tMin_m, 0.004);
            e.props.thickness = tCur_m;
            refreshThickLensVisual(e);
            tMin_m = Math.max(1e-6, Number(e.props._thicknessMin) || 1e-6);
        }
        const tCur_mm = tCur_m * 1e3;
        const tMin_mm = tMin_m * 1e3;
        const tMax_mm = Math.max(tCur_mm * 3, tMin_mm + 0.1, 50);
        ui.tl_thick_mm = tCur_mm;

        const applyLensShape = () => {
            clampThickLensSizeToR(e.mesh, ...lensRadii(e));
            refreshThickLensVisual(e);
            updateElementLabel(e);
            GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
            doRecompute();
        };
        const minRadius_mm = THICK_LENS_MIN_RADIUS * 1e3;

        // One surface: a Flat switch, then its radius (hidden while flat). R = 0 is never accepted:
        // while typing, a zero is simply not applied; committing it restores the last valid radius.
        const surfaceRows = (flatKey, radiusKey, uiKey, flatLabel, radiusLabel) => {
            ui[flatKey] = !!e.props[flatKey];
            elFolder.add(ui, flatKey).name(flatLabel).onChange(v => {
                e.props[flatKey] = !!v;
                applyLensShape();
                refreshAfterRecompute();
                State.pushHistory();
            });
            if (e.props[flatKey]) return;

            let committed = Number(e.props[radiusKey]);
            ui[uiKey] = committed * 1e3;
            const usable = mm => Number.isFinite(mm) && Math.abs(mm) >= minRadius_mm;
            const ctrl = elFolder.add(ui, uiKey).name(radiusLabel)
                .onChange(v => {
                    if (!usable(Number(v))) return;
                    e.props[radiusKey] = Number(v) * 1e-3;
                    applyLensShape();
                })
                .onFinishChange(v => {
                    if (!usable(Number(v))) {
                        e.props[radiusKey] = committed;
                        ui[uiKey] = committed * 1e3;
                        ctrl.updateDisplay();
                        applyLensShape();
                        Shell.toast('A radius can’t be 0. Turn on Flat for a flat surface.', { tone: 'warn' });
                        return;
                    }
                    e.props[radiusKey] = Number(v) * 1e-3;
                    committed = e.props[radiusKey];
                    applyLensShape();
                    refreshAfterRecompute();
                    State.pushHistory();
                });
            ctrl.title('R₁ > 0 and R₂ < 0 make a biconvex lens. R can’t be 0: use Flat for a flat surface.');
        };
        surfaceRows('flat1', 'R1', 'tl_R1_mm', 'Flat front (R₁ = ∞)', 'Front radius R₁ (mm)');
        surfaceRows('flat2', 'R2', 'tl_R2_mm', 'Flat back (R₂ = ∞)', 'Back radius R₂ (mm)');

        live(elFolder.add(ui, "tl_n").name("Refractive index n"),
            v => {
                const nVal = Number(v);
                e.props.n = (Number.isFinite(nVal) && nVal > 0) ? nVal : 1.5;
                updateElementLabel(e);
                GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                doRecompute();
            });

        live(elFolder.add(ui, "tl_thick_mm", tMin_mm, tMax_mm, 0.01).name("Center thickness (mm)"),
            v => {
                const tMinLocal_m = Math.max(1e-6, Number(e.props._thicknessMin) || 1e-6);
                let t_m = Number(v) * 1e-3;
                t_m = Math.max(tMinLocal_m, t_m);
                e.props.thickness = t_m;
                refreshThickLensVisual(e);
                updateElementLabel(e);
                GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                doRecompute();
            });
    }

    // Unified Mirror + Dichroic UI
    if (type === "mirror" && e) {
        ui.m_flat = !!e.props.flat;
        ui.R_mm = e.props.R * 1e3;
        ui.m_refl = (e.props.refl ?? 1);
        ui.m_dich = !!e.props.dichroic;
        // Material index of refraction for spherical mirror substrate
        ui.m_n = (e.props.n ?? 1.5);

        ui.reflMin_nm = e.props.reflBand_nm?.min ?? 400;
        ui.reflMax_nm = e.props.reflBand_nm?.max ?? 700;
        ui.transMin_nm = e.props.transBand_nm?.min ?? 700;
        ui.transMax_nm = e.props.transBand_nm?.max ?? 1100;

        elFolder.add(ui, "m_flat").name("Flat (R = ∞)").onChange(v => {
            e.props.flat = !!v;
            updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
            refreshMirrorVisual(e);
            doRecompute(); refreshAfterRecompute(); State.pushHistory();
        });

        // R change (mm → m)
        const rCtrl = elFolder.add(ui, "R_mm", -20000, 20000, 0.1).name("Radius of curvature R (mm)")
            .onFinishChange(v => {
                e.props.R = Number(v) * 1e-3;
                if (!e.props.flat) clampMirrorSizeToR(e.mesh, e.props.R);
                updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                refreshMirrorVisual(e);
                doRecompute(); refreshAfterRecompute(); State.pushHistory();
            });
        rCtrl.title('R > 0 is concave, R < 0 is convex.');

        // --- Thickness (spherical only): distance from vertex to planar back (mm) ---
        if (!e.props.flat && Number.isFinite(e.props.R)) {
            const isConvex = e.props.R < 0;   // R < 0  → convex

            // Geometry-based minimum only matters for convex mirrors (R < 0)
            const tGeomMin_m = (isConvex ? e.props._thicknessMin : 0) || 0;

            let tCur_m = e.props.thickness;
            if (!Number.isFinite(tCur_m) || tCur_m < tGeomMin_m) {
                // Default to something sensible if missing / too small
                tCur_m = Math.max(tGeomMin_m, 1.8e-4); // ~0.18 mm
                e.props.thickness = tCur_m;
            }

            const tCur_mm = tCur_m * 1e3;
            const tMin_mm = tGeomMin_m * 1e3;   // 0 for concave, geom-min for convex
            const tMax_mm = Math.max(tCur_mm * 3, tMin_mm + 0.1, 50);

            ui.m_thick_mm = tCur_mm;

            live(
                elFolder.add(ui, "m_thick_mm", tMin_mm, tMax_mm, 0.01).name("Thickness (mm)"),
                v => {
                    let t_m = Number(v) * 1e-3;

                    if (isConvex) {
                        // For convex, enforce the geometric minimum so surfaces never overlap
                        const min_m = (e.props._thicknessMin || 0);
                        t_m = Math.max(min_m, t_m);
                    } else {
                        // For concave, user can choose any thickness ≥ 0 freely
                        t_m = Math.max(0, t_m);
                    }

                    e.props.thickness = t_m;
                    refreshMirrorVisual(e);
                    doRecompute();
                }
            );

            // Substrate index (stored for future upgrades; not used in the ray trace yet)
            live(
                elFolder.add(ui, "m_n").name("Substrate index n"),
                v => {
                    const nVal = Number(v);
                    e.props.n = (Number.isFinite(nVal) && nVal > 0) ? nVal : 1.5;
                    doRecompute();
                }
            );
        }

        const reflCtrl = live(elFolder.add(ui, "m_refl", 0, 1, 0.01).name("Reflectance"),
            v => {
                e.props.refl = Math.min(1, Math.max(0, Number(v)));
                refreshMirrorCoating(e);
                updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                doRecompute();
            });

        elFolder.add(ui, "m_dich").name("Dichroic")
            .onChange(v => {
                e.props.dichroic = !!v;
                refreshMirrorCoating(e);
                updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                reflCtrl.disable(!!v);
                doRecompute(); refreshAfterRecompute();
                State.pushHistory();
            })
            .hint('Reflect or transmit by wavelength band');

        const fr = elFolder.addFolder("Dichroic bands");
        const clampRange = (minKey, maxKey, apply) => (() => {
            const minV = Number(ui[minKey]), maxV = Number(ui[maxKey]);
            if (Number.isFinite(minV) && Number.isFinite(maxV)) {
                if (minV > maxV) { const t = ui[minKey]; ui[minKey] = ui[maxKey]; ui[maxKey] = t; }
                apply();
            }
        });
        const applyReflBand = () => {
            e.props.reflBand_nm = { min: Number(ui.reflMin_nm), max: Number(ui.reflMax_nm) };
            updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize); doRecompute(); refreshAfterRecompute(); State.pushHistory();
        };
        const applyTransBand = () => {
            e.props.transBand_nm = { min: Number(ui.transMin_nm), max: Number(ui.transMax_nm) };
            updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize); doRecompute(); refreshAfterRecompute(); State.pushHistory();
        };
        fr.add(ui, "reflMin_nm").name("Reflect from (nm)").onFinishChange(clampRange("reflMin_nm", "reflMax_nm", applyReflBand));
        fr.add(ui, "reflMax_nm").name("Reflect to (nm)").onFinishChange(clampRange("reflMin_nm", "reflMax_nm", applyReflBand));
        fr.add(ui, "transMin_nm").name("Transmit from (nm)").onFinishChange(clampRange("transMin_nm", "transMax_nm", applyTransBand));
        fr.add(ui, "transMax_nm").name("Transmit to (nm)").onFinishChange(clampRange("transMin_nm", "transMax_nm", applyTransBand));

        if (e.props.flat) rCtrl.disable();
        if (e.props.dichroic) reflCtrl.disable();
        fr.show(!!e.props.dichroic);
    }

    // Polarization elements
    if (type === "polarizer" && e) {
        ui.axis_deg = e.props.axisDeg;
        live(elFolder.add(ui, "axis_deg", -180, 180).name("Transmission axis (deg)"),
            v => {
                e.props.axisDeg = Number(v);
                if (e.ugi && e.ugi.setAngle) e.ugi.setAngle(Number(v));
                doRecompute();
            });
    }
    if (type === "waveplate" && e) {
        ui.axis_deg = e.props.axisDeg;
        ui.waveplate_type = e.props.type || "HWP";
        ui.delta_deg = THREE.MathUtils.radToDeg(e.props.delta);
        let deltaCtrl = null;

        elFolder.add(ui, "waveplate_type", ["HWP", "QWP", "Custom"]).name("Type")
            .onChange(v => {
                e.props.type = v;
                if (v === "HWP") e.props.delta = Math.PI;
                else if (v === "QWP") e.props.delta = Math.PI / 2;
                deltaCtrl.disable(v !== "Custom");

                ui.delta_deg = THREE.MathUtils.radToDeg(e.props.delta);
                deltaCtrl.updateDisplay();

                updateElementLabel(e);
                GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                doRecompute();
                refreshAfterRecompute();
                State.pushHistory();
            });

        live(elFolder.add(ui, "axis_deg", -180, 180).name("Fast axis (deg)"),
            v => {
                e.props.axisDeg = Number(v);
                if (e.ugi && e.ugi.setAngle) e.ugi.setAngle(Number(v));
                doRecompute();
            });

        deltaCtrl = live(elFolder.add(ui, "delta_deg", 0, 720).name("Retardance Δ (deg)"),
            v => {
                e.props.delta = THREE.MathUtils.degToRad(Number(v));
                updateElementLabel(e);
                GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                doRecompute();
            });

        deltaCtrl.disable(e.props.type !== 'Custom');
    }
    if (type === "faraday" && e) {
        ui.faraday_deg = e.props.phiDeg;
        live(elFolder.add(ui, "faraday_deg", -180, 180).name("Rotation angle (deg)"),
            v => { e.props.phiDeg = Number(v); updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize); doRecompute(); });
    }

    if (type === 'iris' && e) {
        ui.iris_diameter_mm = e.apertureDiameter * 1000;
        live(elFolder.add(ui, 'iris_diameter_mm', 0, e.maxApertureDiameter * 1000).name('Aperture diameter (mm)'),
            v => setIrisAperture(e, v * 1e-3));
        elFolder.addNote('Tip: drag the iris lever in the workspace to open or close it.', 'muted');
    }

    // Beam Splitter / PBS
    if (type === "beamSplitter" && e) {
        ui.bs_polarizing = e.props.polarizing;
        ui.bs_transmit = e.props.polTransmit || "Vertical";
        ui.bs_R = e.props.R ?? 0.5;

        const polCtrl = elFolder.add(ui, "bs_polarizing").name("Polarizing (PBS)");

        ui._bsRController = live(elFolder.add(ui, "bs_R", 0, 1, 0.01).name("Reflectance R"),
            v => { e.props.R = Math.min(1, Math.max(0, Number(v))); updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize); doRecompute(); });

        const transmitCtrl = elFolder.add(ui, "bs_transmit", ["Vertical", "Horizontal"]).name("PBS transmits")
            .onChange(v => { e.props.polTransmit = v; updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize); doRecompute(); refreshAfterRecompute(); State.pushHistory(); });
        transmitCtrl.title('Vertical follows the splitter’s local Y axis projected perpendicular to the incoming beam. Horizontal is perpendicular to both the beam and that vertical.');

        polCtrl.onChange(v => {
            e.props.polarizing = !!v;
            updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
            ui._bsRController.disable(!!v);
            transmitCtrl.disable(!v);
            doRecompute(); refreshAfterRecompute(); State.pushHistory();
        });

        ui._bsRController.disable(!!e.props.polarizing);
        transmitCtrl.disable(!e.props.polarizing);
    }

    // ----- Diffraction Grating -----
    if (type === "grating" && e) {
        ui.gr_mode = (e.props.mode === "transmissive") ? "Transmissive" : "Reflective";

        // Initialize both values based on the source of truth (e.props.d_um)
        ui.gr_d_um = e.props.d_um;
        ui.gr_lines_mm = 1000 / e.props.d_um; // 1 mm = 1000 microns

        ui.gr_orders = e.props.orders;

        elFolder.add(ui, "gr_mode", ["Reflective", "Transmissive"]).name("Type")
            .onChange(v => {
                e.props.mode = (v === "Transmissive" ? "transmissive" : "reflective");
                updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
                doRecompute(); refreshAfterRecompute();
                State.pushHistory();
            });

        // Define controllers for Spacing (d) and Density (Lines/mm)
        const cD = elFolder.add(ui, "gr_d_um", 0.05, 50, 0.001).name("Groove spacing d (µm)");
        const cL = elFolder.add(ui, "gr_lines_mm", 20, 4000, 1).name("Groove density (lines/mm)");

        // Helper to sync visuals after property change
        const updateGratingVisuals = () => {
            updateElementLabel(e);
            GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
            doRecompute();
        };

        // Handle Spacing Slider Change (Drive lines/mm)
        live(cD, v => {
            const d = Math.max(1e-6, Number(v));
            e.props.d_um = d;

            // Update coupled slider
            ui.gr_lines_mm = 1000 / d;
            cL.updateDisplay();

            updateGratingVisuals();
        });

        // Handle Lines/mm Slider Change (Drive d)
        live(cL, v => {
            const lines = Math.max(1, Number(v));
            const d = 1000 / lines;
            e.props.d_um = d;

            // Update coupled slider
            ui.gr_d_um = d;
            cD.updateDisplay();

            updateGratingVisuals();
        });

        const cM = elFolder.add(ui, "gr_orders", 0, 10, 1).name("Diffraction orders ±m");
        live(cM, v => {
            e.props.orders = Math.max(0, Math.floor(Number(v)));
            updateElementLabel(e); GizmoUI.correctLabelScale(e.mesh, params.labelFontSize);
            doRecompute();
        });

        const gratingInfo = gratingLastInfo.get(e.id);
        const fr = elFolder.addFolder("Orders");
        if (gratingInfo) {
            fr.badge(`α ≈ ${gratingInfo.alphaDeg.toFixed(2)}°`);

            if (!e.props.visibleOrders) e.props.visibleOrders = {};

            for (const ent of gratingInfo.entries) {
                const m = String(ent.m);
                if (e.props.visibleOrders[m] === undefined) {
                    e.props.visibleOrders[m] = true;
                }
                const signed = Number(ent.m) > 0 ? `+${ent.m}` : `${ent.m}`;
                const dispersion = ent.disp_deg_per_nm === Infinity ? '∞' : ent.disp_deg_per_nm.toFixed(4);
                fr.add(e.props.visibleOrders, m).name(`Order m = ${signed}`)
                    .hint(`θ ${ent.thetaDeg.toFixed(2)}° · D ${dispersion} °/nm`)
                    .onFinishChange(() => {
                        doRecompute();
                        State.pushHistory();
                    });
            }
        } else {
            fr.addNote('Aim a beam at this grating to list its diffraction orders, angles and dispersion.', 'muted');
        }
    }

    if (e && supportsSubstrate(e)) renderSubstrate(e);
    if (e && type === "customShape") renderDispersion(e, info);

    if (info && !isMeter) renderOutput(info, tag);
    if (info?.faces?.length && type === "customShape") renderSurfaceHits(info.faces, e?.props.surface === 'fresnel');
    if (!info && e) {
        const section = insp.addFolder(isMeter ? 'Detector reading' : 'Output beam');
        section.addNote(isMeter
            ? 'No beam reaches this detector yet. Point a source at it to see a reading.'
            : 'No beam reaches this component yet. Point a source at it to see the output beam.', 'muted');
    }

    if (e) {
        footerButton({
            label: 'Center on beam', iconName: 'target', disabled: !info,
            title: info ? 'Move this component onto the point where the beam hits it' : 'No beam hits this component',
            onClick: centerSelectedElementToBeam
        });
    }
}

// A map of functions for recreating elements from their type string, needed by state.js
const recreateFuncs = {
    'lens': makeLens, 'thickLens': makeThickLens, 'mirror': makeMirror, 'polarizer': makePolarizer,
    'waveplate': makeWaveplate, 'faraday': makeFaraday, 'beamSplitter': makeBeamSplitter,
    'beamBlock': makeBeamBlock, 'iris': makeIris, 'grating': makeGrating, 'multimeter': makeMultimeter,
    'customShape': makeCustomShape
};

State.init({
    params, sources: Sources.sources, elements, selectable, ugiPickables, scene, tcontrols,
    addSource: Sources.addSource, addElement, removeSourceByGroup: Sources.removeSourceByGroup, syncSourceW0ZR: Sources.syncSourceW0ZR,
    doRecompute, clearSelection: _clearSelection, refreshSceneSettings,
    captureView: () => ({
        example: activeExample, position: camera.position.clone(), target: orbit.target.clone(),
        library: document.documentElement.dataset.library, inspector: Shell.isInspectorVisible()
    }),
    restoreView,
    notify: (tone, message) => Shell.toast(message, { tone }),
    onHistoryChange: () => Shell.setHistoryState({ canUndo: State.canUndo(), canRedo: State.canRedo() }),
    Ruler, GizmoUI,
    recreateFuncs, refreshMirrorVisual, refreshThickLensVisual, refreshSubstrate, copySubstrateProps
});

/* ========= Demo ========= */
addElement(makeLens({ f: 0.05 }), new THREE.Vector3(0, 0, 0.05));
const mirrorEl = addElement(makeMirror({ flat: true, refl: 1.0 }), new THREE.Vector3(0, 0, 0.135));
mirrorEl.mesh.rotation.y = Math.PI / 4;
const source = Sources.addSource({ position: new THREE.Vector3(0, 0, 0) });
source.props.wavelength_nm = 530;
source.props.waist_w0_um = 200;
Sources.syncSourceW0ZR(source);
_replaceSelection([source.group]);

/* ========= First compute ========= */
doRecompute();
State.resetHistory(); // the demo scene is the undo baseline

/* ========= Animation ========= */
const clock = new THREE.Clock();
function animate() {
    pol.animate(polGroup, clock.getElapsedTime());
    orbit.update();
    updateGridEmphasis();
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
}
animate();

/* ========= Resize ========= */
new ResizeObserver(([{ contentRect: { width, height } }]) => {
    if (width === 0 || height === 0) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
}).observe(app);

/* ========= Warn Before Unload ========= */
window.addEventListener('beforeunload', e => { e.preventDefault(); e.returnValue = ''; });
