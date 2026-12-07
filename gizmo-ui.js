/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// gizmo-ui.js — Manages TransformControls and the transform dock (mode switcher + numeric fields).
import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js?v=1.1.0';
import { icon } from './ui-icons.js?v=1.1.0';
import { evaluateExpression, makeStepper } from './ui-kit.js?v=1.1.0';

let currentGizmoMode = 'translate'; // 'translate', 'rotate', or 'scale'
let gizmoControlsUI = null;
let _gizmoPointerDown = false;
let _applyDirectTransformFn = null;

// All transform controls are created here but exported for main.js to use
export const tcontrols = {};

/**
 * Corrects the scale of a child label sprite so it maintains a constant
 * apparent size in the world, regardless of its parent's scale.
 * @param {THREE.Object3D} scaledObject - The object whose label needs correction.
 * @param {number} globalFontSize - A global font size multiplier.
 */
export function correctLabelScale(scaledObject, globalFontSize = 1.0) {
    if (!scaledObject) return;

    const label = scaledObject.children.find(child => child.isSprite);
    if (label) {
        // Store the desired world-space scale on first run
        if (!label.userData.desiredWorldScale) {
             const initialParentScale = new THREE.Vector3(2, 2, 2); // Default initial scale
             label.userData.desiredWorldScale = label.scale.clone().multiply(initialParentScale);
        }

        scaledObject.updateMatrixWorld(true);

        const position = new THREE.Vector3();
        const quaternion = new THREE.Quaternion();
        const worldScale = new THREE.Vector3();
        scaledObject.matrixWorld.decompose(position, quaternion, worldScale);

        const desired = label.userData.desiredWorldScale.clone().multiplyScalar(globalFontSize);

        // Avoid division by zero if scale is tiny
        if (Math.abs(worldScale.x) > 1e-9 && Math.abs(worldScale.y) > 1e-9) {
             label.scale.x = desired.x / worldScale.x;
             label.scale.y = desired.y / worldScale.y;
        }
    }
}

/**
 * Builds the transform dock: mode switcher plus numeric fields for the active mode.
 * Styles live in beambench.html. Element ids are stable and read by main.js.
 * @param {function} recomputeFn - The main recompute function to call on changes.
 * @param {function} pushHistoryFn - The function to call to save an undo state.
 * @param {function} refreshSelectedUIFn - The function to refresh the inspector.
 * @param {function} applyDirectTransformFn - Applies a typed transform to the selection.
 */
function setupGizmoUI(recomputeFn, pushHistoryFn, refreshSelectedUIFn, applyDirectTransformFn) {
    _applyDirectTransformFn = applyDirectTransformFn;

    const container = document.createElement('div');
    container.id = 'gizmo-controls';
    container.className = 'bb-glass';
    container.setAttribute('role', 'toolbar');
    container.setAttribute('aria-label', 'Transform selection');
    gizmoControlsUI = container;

    // --- Mode switcher ---
    const modes = document.createElement('div');
    modes.className = 'gizmo-modes gizmo-btn-container';
    const modeButton = (mode, label, iconName, key) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.id = `gizmo-btn-${mode}`;
        button.className = `gizmo-btn${mode === currentGizmoMode ? ' active' : ''}`;
        button.title = `${label} (${key})`;
        button.setAttribute('aria-pressed', String(mode === currentGizmoMode));
        button.innerHTML = `${icon(iconName, { size: 16 })}<span class="gm-label">${label}</span><kbd>${key}</kbd>`;
        button.onclick = () => setGizmoMode(mode);
        modes.append(button);
    };
    modeButton('translate', 'Move', 'move', 'W');
    modeButton('rotate', 'Rotate', 'rotate', 'E');
    modeButton('scale', 'Resize', 'resize', 'R');
    container.append(modes);

    // --- Numeric field factory ---
    const fmt = v => String(Number(v.toFixed(6)));
    const field = ({ id, badge, axis, unit, unitId, labelId, title, step, min, onCommit }) => {
        const group = document.createElement('div');
        group.className = 'gizmo-input-group';
        const wrap = document.createElement('label');
        wrap.className = `bb-field gizmo-field bb-axis--${axis}`;
        wrap.title = title;
        const badgeEl = document.createElement('span');
        badgeEl.className = 'bb-axis-badge';
        if (labelId) badgeEl.id = labelId;
        badgeEl.textContent = badge;
        const input = document.createElement('input');
        input.id = id;
        input.className = 'bb-input';
        input.type = 'text';
        input.inputMode = 'decimal';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('aria-label', title);
        const unitEl = document.createElement('span');
        unitEl.className = 'bb-unit';
        if (unitId) unitEl.id = unitId;
        unitEl.textContent = unit;
        const commit = (value, record = true) => {
            wrap.classList.remove('is-invalid');
            onCommit(value, record);
        };

        // Up/down arrows: each step moves the selection live; one undo step is recorded per press.
        let stepped = false;
        const stepper = makeStepper((direction, multiplier) => {
            const current = evaluateExpression(input.value) ?? 0;
            const next = Number((current + direction * step * multiplier).toPrecision(12));
            if (min !== undefined && next < min) return false;
            input.value = fmt(next);
            commit(next, false);
            stepped = true;
            return true;
        }, () => {
            if (stepped) pushHistoryFn();
            stepped = false;
        });
        wrap.append(badgeEl, input, unitEl, stepper);
        group.append(wrap);
        input.addEventListener('focus', () => input.select());
        input.addEventListener('blur', () => wrap.classList.remove('is-invalid'));
        input.addEventListener('change', () => {
            const value = evaluateExpression(input.value);
            if (value === null) { wrap.classList.add('is-invalid'); return; }
            commit(value);
        });
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); input.blur(); return; }
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const current = evaluateExpression(input.value) ?? 0;
            const delta = step * (event.shiftKey ? 10 : event.altKey ? 0.1 : 1) * (event.key === 'ArrowUp' ? 1 : -1);
            const next = Number((current + delta).toPrecision(12));
            if (min !== undefined && next < min) return;
            input.value = fmt(next);
            commit(next);
            input.select();
        });
        return group;
    };

    const inputRow = (id, ...groups) => {
        const row = document.createElement('div');
        row.id = id;
        row.className = 'gizmo-input-container';
        row.append(...groups);
        container.append(row);
        return row;
    };

    // --- Translate ---
    inputRow('gizmo-translate-inputs', ...['x', 'y', 'z'].map(axis => field({
        id: `gizmo-pos-${axis}`, badge: axis.toUpperCase(), axis, unit: 'mm', step: 1,
        title: `${axis.toUpperCase()} position (mm)`,
        onCommit: (value, record) => {
            const val = value / 1000;
            if (_applyDirectTransformFn) {
                _applyDirectTransformFn({ kind: 'translate', axis, value: val, record });
            } else {
                const selObj = tcontrols.main.object; if (!selObj) return;
                selObj.position[axis] = val;
                recomputeFn(); if (record) pushHistoryFn();
            }
        }
    })));

    // --- Rotate ---
    const rotate = (axisName, eulerKey) => (value, record) => {
        if (_applyDirectTransformFn) {
            _applyDirectTransformFn({ kind: 'rotate', axis: axisName, value, record });
        } else {
            const selObj = tcontrols.main.object; if (!selObj) return;
            const e = new THREE.Euler().setFromQuaternion(selObj.quaternion, 'YXZ');
            e[eulerKey] = THREE.MathUtils.degToRad(value);
            selObj.setRotationFromEuler(e);
            recomputeFn(); if (record) pushHistoryFn();
        }
    };
    inputRow('gizmo-rotate-inputs',
        field({ id: 'gizmo-rot-yaw', badge: 'Yaw', axis: 'yaw', unit: '°', step: 1, title: 'Yaw: rotation about the vertical axis (deg)', onCommit: rotate('yaw', 'y') }),
        field({ id: 'gizmo-rot-tilt', badge: 'Tilt', axis: 'tilt', unit: '°', step: 1, title: 'Tilt: rotation about the local X axis (deg)', onCommit: rotate('tilt', 'x') })
    );

    // --- Scale ---
    const resize = (axis, dimension) => (value, record) => {
        if (!Number.isFinite(value) || value <= 0) return;
        const selObj = tcontrols.main.object;
        if (!selObj) return;
        const base = selObj.geometry?.parameters?.[dimension];
        const newScale = base ? (value / 1000) / base : value;
        if (_applyDirectTransformFn) {
            _applyDirectTransformFn({ kind: 'scale', axis, value: newScale, record });
        } else {
            selObj.scale[axis] = newScale;
            correctLabelScale(selObj);
            recomputeFn(); if (record) pushHistoryFn();
        }
    };
    const resetSizeBtn = document.createElement('button');
    resetSizeBtn.type = 'button';
    resetSizeBtn.className = 'bb-btn gizmo-reset';
    resetSizeBtn.title = 'Restore the default size';
    resetSizeBtn.innerHTML = `${icon('reset', { size: 15 })}<span>Reset</span>`;
    resetSizeBtn.onclick = () => {
        if (_applyDirectTransformFn) {
            _applyDirectTransformFn({ kind: 'scaleReset' });
        } else {
            const selObj = tcontrols.main.object;
            if (selObj) {
                selObj.scale.set(2, 2, 2);
                correctLabelScale(selObj);
                recomputeFn(); pushHistoryFn(); refreshSelectedUIFn();
            }
        }
    };
    inputRow('gizmo-scale-inputs',
        field({ id: 'gizmo-scale-width', badge: 'W', axis: 'w', unit: 'mm', unitId: 'gizmo-scale-width-unit', labelId: 'gizmo-scale-width-label', step: 0.1, min: 0.1, title: 'Width', onCommit: resize('x', 'width') }),
        field({ id: 'gizmo-scale-height', badge: 'H', axis: 'h', unit: 'mm', unitId: 'gizmo-scale-height-unit', labelId: 'gizmo-scale-height-label', step: 0.1, min: 0.1, title: 'Height', onCommit: resize('y', 'height') }),
        resetSizeBtn
    );

    document.body.appendChild(container);
}

/**
 * Updates the visibility and enabled state of all gizmos and the UI panel.
 * Called when the selection changes or the mode is switched.
 */
export function updateGizmoState() {
    const objectIsAttached = !!tcontrols.main.object;

    // Show/hide the entire UI container
    if (gizmoControlsUI) {
        gizmoControlsUI.style.display = objectIsAttached ? 'flex' : 'none';
    }

    // Determine visibility of the 3D gizmos based on current mode
    const isTranslateMode = currentGizmoMode === 'translate';
    const isRotateMode = currentGizmoMode === 'rotate';
    const isScaleMode = currentGizmoMode === 'scale';

    // Main Translation Gizmo
    tcontrols.main.enabled = objectIsAttached && isTranslateMode;
    tcontrols.main.visible = objectIsAttached && isTranslateMode;

    // Yaw and Tilt Gizmos (only visible in Rotate mode)
    const rotateEnabled = objectIsAttached && isRotateMode;
    tcontrols.yaw.enabled = rotateEnabled;
    tcontrols.yaw.visible = rotateEnabled;
    tcontrols.tilt.enabled = rotateEnabled;
    tcontrols.tilt.visible = rotateEnabled;

    // Scale Gizmo
    const scaleEnabled = objectIsAttached && isScaleMode;
    tcontrols.scale.enabled = scaleEnabled;
    tcontrols.scale.visible = scaleEnabled;

    // Show/hide the input containers based on the current mode
    document.getElementById('gizmo-translate-inputs').style.display = isTranslateMode ? 'flex' : 'none';
    document.getElementById('gizmo-rotate-inputs').style.display = isRotateMode ? 'flex' : 'none';
    document.getElementById('gizmo-scale-inputs').style.display = isScaleMode ? 'flex' : 'none';
}


/**
 * Changes the active gizmo mode ('translate', 'rotate', or 'scale').
 * @param {string} mode - The new mode to activate.
 */
export function setGizmoMode(mode) {
    if (mode === currentGizmoMode) return;
    currentGizmoMode = mode;
    
    for (const name of ['translate', 'rotate', 'scale']) {
        const button = document.getElementById(`gizmo-btn-${name}`);
        button.classList.toggle('active', mode === name);
        button.setAttribute('aria-pressed', String(mode === name));
    }

    updateGizmoState();
}

/**
 * Initializes all TransformControls gizmos and attaches them to the scene.
 * @param {THREE.Camera} camera - The main scene camera.
 * @param {HTMLElement} domElement - The renderer's DOM element.
 * @param {THREE.Scene} scene - The main scene.
 * @param {THREE.OrbitControls} orbit - The orbit controls instance.
 */
export function initGizmos(camera, domElement, scene, orbit) {
    // Main Translation Gizmo (handles X, Y, Z translation)
    const mainControls = new TransformControls(camera, domElement);
    mainControls.setMode('translate');
    mainControls.addEventListener('dragging-changed', e => orbit.enabled = !e.value);
    scene.add(mainControls);

    // Yaw Rotation Gizmo (handles World Y rotation)
    const yawControls = new TransformControls(camera, domElement);
    yawControls.setMode('rotate');
    yawControls.setSpace('world');
    yawControls.showX = false; yawControls.showZ = false; yawControls.showY = true;
    yawControls.addEventListener('dragging-changed', e => orbit.enabled = !e.value);
    scene.add(yawControls);

    // Tilt Rotation Gizmo (handles Local X rotation)
    const tiltControls = new TransformControls(camera, domElement);
    tiltControls.setMode('rotate');
    tiltControls.setSpace('local');
    tiltControls.showX = true; tiltControls.showZ = false; tiltControls.showY = false;
    tiltControls.addEventListener('dragging-changed', e => orbit.enabled = !e.value);
    scene.add(tiltControls);

    // Scaling Gizmo (handles Local X and Y scaling)
    const scaleControls = new TransformControls(camera, domElement);
    scaleControls.setMode('scale');
    scaleControls.setSpace('local');
    scaleControls.showZ = false; // Disable thickness scaling
    scaleControls.addEventListener('dragging-changed', e => orbit.enabled = !e.value);
    scene.add(scaleControls);

    // Assign to exported object
    tcontrols.main = mainControls;
    tcontrols.yaw = yawControls;
    tcontrols.tilt = tiltControls;
    tcontrols.scale = scaleControls;

    // Mark gizmo interaction to suppress click-based deselection
    const setGizmoPointerDown = () => { _gizmoPointerDown = true; };
    const setGizmoPointerUp = () => { _gizmoPointerDown = false; };

    Object.values(tcontrols).forEach(ctrl => {
        ctrl.addEventListener('mouseDown', setGizmoPointerDown);
        ctrl.addEventListener('mouseUp', setGizmoPointerUp);
    });
    window.addEventListener('pointerup', setGizmoPointerUp);

    // Keep all gizmos in sync with selection, then update their visibility
    const _attach0 = tcontrols.main.attach.bind(tcontrols.main);
    tcontrols.main.attach = function(obj) {
      if (obj?.rotation) obj.rotation.order = 'YXZ';
      _attach0(obj);
      try { tcontrols.yaw.attach(obj); } catch(e) {}
      try { tcontrols.tilt.attach(obj); } catch(e) {}
      try { tcontrols.scale.attach(obj); } catch(e) {}
      updateGizmoState();
    };
    
    const _detach0 = tcontrols.main.detach.bind(tcontrols.main);
    tcontrols.main.detach = function() {
        try { tcontrols.yaw.detach(); } catch(e) {}
        try { tcontrols.tilt.detach(); } catch(e) {}
        try { tcontrols.scale.detach(); } catch(e) {}
        _detach0();
        updateGizmoState();
    };
}

/**
 * Returns whether a gizmo is currently being interacted with.
 * Used to prevent deselection during a gizmo drag.
 * @returns {boolean}
 */
export function isGizmoPointerDown() {
    return _gizmoPointerDown;
}

/**
 * A wrapper to initialize the entire UI module.
 * @param {object} options - Contains camera, domElement, scene, orbit, and callback functions.
 */
export function setup({ camera, domElement, scene, orbit, recomputeFn, pushHistoryFn, refreshSelectedUIFn, applyDirectTransformFn }) {
    initGizmos(camera, domElement, scene, orbit);
    setupGizmoUI(recomputeFn, pushHistoryFn, refreshSelectedUIFn, applyDirectTransformFn);
    updateGizmoState(); // Initial call to ensure gizmos and UI are hidden
}
