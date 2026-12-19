/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Transform dock and selection handles.
import * as THREE from 'three';
import { createTransformGizmo } from './transform-gizmo.js?v=1.1.0';
import { icon } from './ui-icons.js?v=1.1.0';
import { evaluateExpression, makeStepper } from './ui-kit.js?v=1.1.0';

let currentGizmoMode = 'translate';
let gizmoControlsUI, controls;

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

function setupGizmoUI(pushHistoryFn, apply) {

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
        button.setAttribute('aria-label', label);
        button.setAttribute('aria-keyshortcuts', key);
        button.setAttribute('aria-pressed', String(mode === currentGizmoMode));
        button.innerHTML = `${icon(iconName, { size: 17 })}<span class="gm-label">${label}</span>`;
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
        onCommit: (value, record) => apply({ kind: 'translate', axis, value: value / 1000, record })
    })));

    const rotate = axis => (value, record) => apply({ kind: 'rotate', axis, value, record });
    inputRow('gizmo-rotate-inputs',
        field({ id: 'gizmo-rot-yaw', badge: 'Yaw', axis: 'yaw', unit: '°', step: 1, title: 'Yaw about the vertical axis (deg)', onCommit: rotate('yaw') }),
        field({ id: 'gizmo-rot-tilt', badge: 'Tilt', axis: 'tilt', unit: '°', step: 1, title: 'Tilt about the local X axis (deg)', onCommit: rotate('tilt') })
    );

    // --- Scale ---
    const resize = (axis, dimension) => (value, record) => {
        if (!Number.isFinite(value) || value <= 0) return;
        const selObj = controls.object;
        if (!selObj) return;
        const base = selObj.geometry?.parameters?.[dimension];
        apply({ kind: 'scale', axis, value: base ? value / (1000 * base) : value, record });
    };
    const resetSizeBtn = document.createElement('button');
    resetSizeBtn.type = 'button';
    resetSizeBtn.className = 'bb-icon-btn gizmo-reset';
    resetSizeBtn.title = 'Restore the default size';
    resetSizeBtn.setAttribute('aria-label', resetSizeBtn.title);
    resetSizeBtn.innerHTML = icon('reset', { size: 16 });
    resetSizeBtn.onclick = () => apply({ kind: 'scaleReset' });
    inputRow('gizmo-scale-inputs',
        field({ id: 'gizmo-scale-width', badge: 'W', axis: 'w', unit: 'mm', unitId: 'gizmo-scale-width-unit', labelId: 'gizmo-scale-width-label', step: 0.1, min: 0.1, title: 'Width', onCommit: resize('x', 'width') }),
        field({ id: 'gizmo-scale-height', badge: 'H', axis: 'h', unit: 'mm', unitId: 'gizmo-scale-height-unit', labelId: 'gizmo-scale-height-label', step: 0.1, min: 0.1, title: 'Height', onCommit: resize('y', 'height') }),
        resetSizeBtn
    );

    document.body.appendChild(container);
}

function updateGizmoState() {
    const rulerPoint = controls.object?.userData.isRulerPoint;
    if (rulerPoint) currentGizmoMode = 'translate';
    controls.setMode(currentGizmoMode);
    gizmoControlsUI.hidden = !controls.object;
    for (const name of ['translate', 'rotate', 'scale']) {
        const active = name === currentGizmoMode;
        const button = document.getElementById(`gizmo-btn-${name}`);
        button.disabled = !!rulerPoint && name !== 'translate';
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
        document.getElementById(`gizmo-${name}-inputs`).hidden = !active;
    }
}

export function setGizmoMode(mode) {
    if (mode === currentGizmoMode || controls.dragging) return;
    currentGizmoMode = mode;
    updateGizmoState();
}

export function setup(options) {
    setupGizmoUI(options.pushHistoryFn, options.applyDirectTransformFn);
    controls = createTransformGizmo({ ...options, onAttach: updateGizmoState });
    updateGizmoState();
    return controls;
}
