/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// state.js — Manages history (undo/redo) and save/load functionality.
import * as THREE from 'three';
import { DEFAULT_INTENSITY_THRESHOLD_PERCENT } from './ray-sampling.js?v=1.1.0';

const history = [];
let historyIndex = -1;
const MAX_HISTORY = 50;
let isRestoringState = false;
let fileInput = null;
// Keep the example guide and camera in undo history, out of saved JSON.
const VIEW = Symbol('view');
const SWITCHES = ['showGrid', 'showLabels', 'showPolarization', 'mixBeamColors', 'unlimitedInteractions'];
const DISPLAY_SCALES = ['beamWidthScale', 'labelFontSize'];

// Use the same keys for files and history, in both directions. Older setups
// keep the current settings for missing fields except for the defaults below.
function setupParams(params) {
    const saved = { intensityThresholdPercent: DEFAULT_INTENSITY_THRESHOLD_PERCENT, mixBeamColors: true, originAxes: 'followGrid' };
    for (const key of [...SWITCHES, ...DISPLAY_SCALES, 'backdrop', 'originAxes', 'intensityThresholdPercent', 'maxSegments']) {
        if (params?.[key] !== undefined) saved[key] = params[key];
    }
    return saved;
}

// This context object will be populated by main.js on initialization.
// It holds all the necessary functions and references to manipulate the scene.
let _context = {};

/**
 * Initializes the state manager with the application's context.
 * This must be called once from main.js after the scene is set up.
 * @param {object} context - An object containing functions and data arrays from the main app.
 */
export function init(context) {
    _context = context;

    // Create the hidden file input for loading states
    fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.style.display = 'none';
    document.body.appendChild(fileInput);

    fileInput.addEventListener('change', (event) => {
        const file = event.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                openSetup(JSON.parse(e.target.result));
                notify('ok', `Loaded ${file.name}`);
            } catch (error) {
                notify('error', 'Could not load that file. Make sure it is a BeamBench setup (.json).');
                console.error(error);
            }
        };
        reader.onerror = () => notify('error', 'Could not read the selected setup.');
        reader.readAsText(file);
        fileInput.value = ''; // Reset input so the same file can be loaded again
    });
}

/** Opening a file or a built-in example is a single undoable action. */
export function openSetup(state, view) {
    const previous = restoreState({ ...state, [VIEW]: view });
    // Include unsaved edits since the last history entry in the undo target.
    if (historyIndex < 0) historyIndex = 0;
    history[historyIndex] = previous;
    recordHistory();
}

/** Reports a message through the app's notifier, falling back to alert() for errors. */
function notify(tone, message) {
    if (_context.notify) _context.notify(tone, message);
    else if (tone === 'error') alert(message);
}

function historyChanged() {
    _context.onHistoryChange?.();
}

/** True when there is an earlier state to return to. */
export function canUndo() {
    return historyIndex > 0;
}

/** True when there is an undone state to re-apply. */
export function canRedo() {
    return historyIndex < history.length - 1;
}

/**
 * Returns true if the application is currently in the process of restoring a state.
 * This is used to prevent actions like pushing to history during a restore.
 * @returns {boolean}
 */
export function isRestoring() {
    return isRestoringState;
}

/**
 * Captures the current state of the entire simulation.
 * @returns {object} A serializable object representing the scene state.
 */
function captureState() {
    const state = {
        [VIEW]: _context.captureView?.(),
        params: setupParams(_context.params),
        sources: [],
        elements: [],
        ruler: null
    };
    
    const ruler = _context.Ruler.getRuler();
    if (ruler) {
        state.ruler = {
            p1: ruler.points.p1.position.toArray(),
            p2: ruler.points.p2.position.toArray(),
            p3: ruler.points.p3.position.toArray()
        };
    }

    _context.sources.forEach(src => {
        state.sources.push({
            props: JSON.parse(JSON.stringify(src.props)),
            lastEdited: src.lastEdited,
            position: src.group.position.toArray(),
            quaternion: src.group.quaternion.toArray(),
            scale: src.group.scale.toArray()
        });
    });

    _context.elements.forEach(el => {
        state.elements.push({
            type: el.type,
            props: JSON.parse(JSON.stringify(el.props)),
            position: el.mesh.position.toArray(),
            quaternion: el.mesh.quaternion.toArray(),
            scale: el.mesh.scale.toArray()
        });
    });

    return state;
}

// Validate the full setup and build detached components before touching the live scene.
function prepareState(state) {
    const vector = (v, size) => Array.isArray(v) && v.length === size && v.every(Number.isFinite);
    const object = v => v && typeof v === 'object' && !Array.isArray(v);
    if (!Array.isArray(state?.sources) || !Array.isArray(state.elements) ||
        (state.params != null && !object(state.params))) throw new Error('Invalid BeamBench setup');
    const threshold = state.params?.intensityThresholdPercent;
    if (threshold !== undefined && (!Number.isFinite(threshold) || threshold < 0)) {
        throw new Error('Invalid intensity threshold');
    }
    const limit = state.params?.maxSegments;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 200)) {
        throw new Error('Invalid interaction limit');
    }
    const originAxes = state.params?.originAxes;
    if (originAxes !== undefined && !['show', 'hide', 'followGrid'].includes(originAxes)) {
        throw new Error('Invalid origin axes mode');
    }
    for (const key of SWITCHES) {
        if (state.params?.[key] !== undefined && typeof state.params[key] !== 'boolean') {
            throw new Error(`Invalid setting: ${key}`);
        }
    }
    for (const key of DISPLAY_SCALES) {
        if (state.params?.[key] !== undefined && !Number.isFinite(state.params[key])) {
            throw new Error('Invalid display scale');
        }
    }
    for (const item of [...state.sources, ...state.elements]) {
        if (!object(item?.props) || !vector(item.position, 3) || !vector(item.quaternion, 4) ||
            (item.scale != null && !vector(item.scale, 3))) throw new Error('Invalid object or transform');
        if (item.props.label != null && typeof item.props.label !== 'string') throw new Error('Invalid label');
    }
    if (state.ruler != null && !['p1', 'p2', 'p3'].every(k => vector(state.ruler[k], 3))) {
        throw new Error('Invalid ruler');
    }
    for (const { type } of state.elements) {
        if (typeof type !== 'string' || !Object.hasOwn(_context.recreateFuncs, type) ||
            typeof _context.recreateFuncs[type] !== 'function') {
            throw new Error(`Unsupported component: ${type}`);
        }
    }
    return state.elements.map(({ type, props }) => {
        const element = _context.recreateFuncs[type](structuredClone(props));
        if (!element?.mesh) throw new Error(`Could not create ${type}`);
        return element;
    });
}

function restoreState(state) {
    const components = prepareState(state);
    const previous = captureState();
    isRestoringState = true;
    try {
        applyState(state, components);
        return previous;
    } catch (error) {
        // A failure while attaching a component must not leave a partial setup.
        applyState(previous, prepareState(previous));
        throw error;
    } finally {
        isRestoringState = false;
    }
}

function applyState(state, components) {
    Object.assign(_context.params, setupParams(state.params));

    // Clear the scene
    _context.tcontrols.detach();
    while (_context.sources.length) _context.removeSourceByGroup(_context.sources[0].group);
    while (_context.elements.length) {
        const el = _context.elements[0];
        const obj = el.mesh;
        _context.scene.remove(obj);
        _context.selectable.splice(_context.selectable.indexOf(obj), 1);
        const uh = el.ugi?.handle;
        if (uh) _context.ugiPickables.splice(_context.ugiPickables.indexOf(uh), 1);
        _context.elements.shift();
    }
    
    // Re-create sources
    state.sources.forEach(sState => {
        const newSource = _context.addSource({ 
            position: new THREE.Vector3().fromArray(sState.position),
        });
        newSource.group.quaternion.fromArray(sState.quaternion);
        Object.assign(newSource.props, structuredClone(sState.props));
        newSource.lastEdited = sState.lastEdited;
        if (sState.scale) newSource.group.scale.fromArray(sState.scale);
        _context.syncSourceW0ZR(newSource);
    });

    // Re-create elements
    state.elements.forEach((eState, index) => {
        const newEl = components[index];
        if (newEl) {
            if (newEl.type === 'grating') {
                newEl.props.visibleOrders = { ...eState.props.visibleOrders };
            }
            _context.copySubstrateProps?.(newEl, eState.props);
            const newPos = new THREE.Vector3().fromArray(eState.position);
            _context.addElement(newEl, newPos);
            newEl.mesh.quaternion.fromArray(eState.quaternion);

            if (eState.scale) {
                newEl.mesh.scale.fromArray(eState.scale);
                _context.GizmoUI.correctLabelScale(newEl.mesh, _context.params.labelFontSize);
            }

            // ⭐ Ensure mirrors (flat or spherical) rebuild their visuals
            if (newEl.type === 'mirror' && typeof _context.refreshMirrorVisual === 'function') {
                _context.refreshMirrorVisual(newEl);
            }
            if (newEl.type === 'thickLens' && typeof _context.refreshThickLensVisual === 'function') {
                _context.refreshThickLensVisual(newEl);
            }
            _context.refreshSubstrate?.(newEl);
        }
    });


    // Restore ruler
    const rulerContext = { scene: _context.scene, selectable: _context.selectable, tcontrols: _context.tcontrols, pushHistory, isRestoringState: true };
    if (_context.Ruler.doesRulerExist() && !state.ruler) {
        _context.Ruler.removeRuler(rulerContext);
    } else if (!_context.Ruler.doesRulerExist() && state.ruler) {
        _context.Ruler.addRuler(rulerContext, new THREE.Vector3().fromArray(state.ruler.p2));
    }
    const currentRuler = _context.Ruler.getRuler();
    if (currentRuler && state.ruler) {
        currentRuler.points.p1.position.fromArray(state.ruler.p1);
        currentRuler.points.p2.position.fromArray(state.ruler.p2);
        currentRuler.points.p3.position.fromArray(state.ruler.p3);
        _context.Ruler.updateRuler();
    }

    _context.refreshSceneSettings();
    _context.restoreView?.(state[VIEW]);
    _context.clearSelection();
    _context.doRecompute();
}

/**
 * Pushes the current application state onto the history stack.
 */
export function pushHistory() {
    if (isRestoringState) return;
    recordHistory();
}

function recordHistory() {
    if (historyIndex < history.length - 1) {
        history.splice(historyIndex + 1);
    }

    const currentState = captureState();
    history.push(currentState);

    if (history.length > MAX_HISTORY) {
        history.shift();
    }

    historyIndex = history.length - 1;
    historyChanged();
}

/**
 * Discards the undo history and records the current scene as the new baseline.
 */
export function resetHistory() {
    history.length = 0;
    historyIndex = -1;
    pushHistory();
}

/**
 * Reverts the application to the previous state in the history stack.
 */
export function undo() {
    if (historyIndex > 0) {
        restoreState(history[historyIndex - 1]);
        historyIndex--;
        historyChanged();
    }
}

/**
 * Advances the application to the next state in the history stack.
 */
export function redo() {
    if (historyIndex < history.length - 1) {
        restoreState(history[historyIndex + 1]);
        historyIndex++;
        historyChanged();
    }
}

/**
 * Triggers a file download of the current application state.
 */
export function saveState() {
    const state = captureState();
    const jsonString = JSON.stringify(state, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'optical_setup.json';
    a.click();
    URL.revokeObjectURL(url);
}

/**
 * Opens a file dialog to load a previously saved state.
 */
export function loadState() {
    if (fileInput) {
        fileInput.click();
    }
}
