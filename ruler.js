/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// ruler.js — A self-contained 3-point measurement tool for a Three.js scene.
import * as THREE from 'three';
import { renderLabel, LABEL_ACCENTS } from './label-sprite.js?v=1.1.0';

let ruler = null;
let rulerFolder = null;
let rulerReadouts = null;
const rulerUIState = {
    p1: { x: 0, y: 0, z: 0 },
    p2: { x: 0, y: 0, z: 0 },
    p3: { x: 0, y: 0, z: 0 },
    readouts: {
        dist12: '0.00',
        dist23: '0.00',
        angle: '0.00'
    }
};

/**
 * Creates a 3D text label sprite in the workspace label style.
 * @param {string} text - The initial text for the label.
 * @param {string|null} accent - Accent dot color, or null for none.
 * @returns {THREE.Sprite} - The created sprite with an `updateText` method.
 */
function makeRulerLabel(text, accent = LABEL_ACCENTS.ruler) {
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, transparent: true }));
    spr.renderOrder = 10;
    // Replaces the texture on every change; resizing an existing canvas texture can trigger WebGL errors.
    spr.updateText = function (newText) {
        if (this.userData.text === newText) return;
        const { texture, worldWidth, worldHeight } = renderLabel(newText, { accent });
        this.material.map?.dispose();
        this.material.map = texture;
        this.material.needsUpdate = true;
        this.scale.set(worldWidth, worldHeight, 1);
        this.userData.text = newText;
    };
    spr.updateText(text);
    return spr;
}


/**
 * Adds the measurement ruler to the scene.
 * @param {object} context - Main app context: { scene, selectable, tcontrols, pushHistory, isRestoringState }.
 * @param {THREE.Vector3} position - The initial center position for the ruler.
 * @returns {object|null} The created ruler object or null if it already exists.
 */
export function addRuler(context, position = new THREE.Vector3(0, 0, 0)) {
    if (ruler) return null;
    const { scene, selectable, tcontrols, pushHistory, isRestoringState } = context;

    const group = new THREE.Group();
    group.name = "Ruler";

    const pointGeo = new THREE.SphereGeometry(0.0015, 16, 12);
    const p1Mat = new THREE.MeshStandardMaterial({ color: 0xff8080 });
    const p2Mat = new THREE.MeshStandardMaterial({ color: 0x80ff80 });
    const p3Mat = new THREE.MeshStandardMaterial({ color: 0x8080ff });

    const p1 = new THREE.Mesh(pointGeo, p1Mat);
    p1.position.copy(position).add(new THREE.Vector3(-0.02, 0, 0));
    p1.userData = { isRulerPoint: true, pointId: 'p1' };

    const p2 = new THREE.Mesh(pointGeo, p2Mat);
    p2.position.copy(position);
    p2.userData = { isRulerPoint: true, pointId: 'p2' };

    const p3 = new THREE.Mesh(pointGeo, p3Mat);
    p3.position.copy(position).add(new THREE.Vector3(0, 0, 0.02));
    p3.userData = { isRulerPoint: true, pointId: 'p3' };

    const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 });
    const l1 = new THREE.Line(new THREE.BufferGeometry(), lineMat);
    const l2 = new THREE.Line(new THREE.BufferGeometry(), lineMat);

    const p1Label = makeRulerLabel('P1', '#ff8080'); p1.add(p1Label); p1Label.position.set(0, 0.0025, 0);
    const p2Label = makeRulerLabel('P2', '#80ff80'); p2.add(p2Label); p2Label.position.set(0, 0.0025, 0);
    const p3Label = makeRulerLabel('P3', '#8080ff'); p3.add(p3Label); p3Label.position.set(0, 0.0025, 0);

    const dist12Label = makeRulerLabel('0.00 mm');
    const dist23Label = makeRulerLabel('0.00 mm');
    const angleLabel = makeRulerLabel('0.00°');

    group.add(p1, p2, p3, l1, l2, dist12Label, dist23Label, angleLabel);
    scene.add(group);
    selectable.push(p1, p2, p3);

    ruler = {
        group,
        points: { p1, p2, p3 },
        lines: { l1, l2 },
        labels: { dist12: dist12Label, dist23: dist23Label, angle: angleLabel }
    };

    updateRuler();
    if (!isRestoringState) pushHistory();
    return ruler;
}

/**
 * Removes the measurement ruler from the scene and cleans up resources.
 * @param {object} context - Main app context: { scene, selectable, tcontrols, pushHistory, isRestoringState }.
 */
export function removeRuler(context) {
    if (!ruler) return;
    const { scene, selectable, tcontrols, pushHistory, isRestoringState } = context;
    
    tcontrols.detach();
    scene.remove(ruler.group);

    Object.values(ruler.points).forEach(p => {
        const index = selectable.indexOf(p);
        if (index > -1) selectable.splice(index, 1);
        p.geometry.dispose();
        p.material.dispose();
    });

    ruler.lines.l1.geometry.dispose();
    ruler.lines.l2.geometry.dispose();
    ruler.lines.l1.material.dispose();
    Object.values(ruler.labels).forEach(label => {
        label.material.map?.dispose();
        label.material.dispose();
    });

    ruler = null;
    if (rulerFolder) {
        rulerFolder.destroy();
        rulerFolder = null;
    }
    if (!isRestoringState) pushHistory();
}

/**
 * Updates the ruler's lines, labels, and UI readouts based on point positions.
 */
export function updateRuler() {
    if (!ruler) return;

    const { p1, p2, p3 } = ruler.points;
    const { l1, l2 } = ruler.lines;
    const { dist12: dist12Label, dist23: dist23Label, angle: angleLabel } = ruler.labels;

    l1.geometry.setFromPoints([p1.position, p2.position]);
    l2.geometry.setFromPoints([p2.position, p3.position]);

    const dist12 = p1.position.distanceTo(p2.position);
    const dist23 = p2.position.distanceTo(p3.position);

    const v1 = new THREE.Vector3().subVectors(p1.position, p2.position);
    const v2 = new THREE.Vector3().subVectors(p3.position, p2.position);
    const angle = THREE.MathUtils.radToDeg(v1.angleTo(v2));

    dist12Label.updateText(`${(dist12 * 1000).toFixed(2)} mm`);
    dist12Label.position.lerpVectors(p1.position, p2.position, 0.5).add(new THREE.Vector3(0, 0.0015, 0));
    dist23Label.updateText(`${(dist23 * 1000).toFixed(2)} mm`);
    dist23Label.position.lerpVectors(p2.position, p3.position, 0.5).add(new THREE.Vector3(0, 0.0015, 0));
    angleLabel.updateText(`${angle.toFixed(2)}°`);
    const bisector = v1.clone().normalize().add(v2.clone().normalize()).normalize();
    if (bisector.lengthSq() < 0.01) {
        bisector.crossVectors(v1, new THREE.Vector3(0, 1, 0)).normalize();
        if (bisector.lengthSq() < 0.01) bisector.set(1, 0, 0);
    }
    angleLabel.position.copy(p2.position).add(bisector.multiplyScalar(0.005));

    rulerUIState.readouts.dist12 = (dist12 * 1000).toFixed(2);
    rulerUIState.readouts.dist23 = (dist23 * 1000).toFixed(2);
    rulerUIState.readouts.angle = angle.toFixed(2);

    ['p1', 'p2', 'p3'].forEach(p => {
        rulerUIState[p].x = ruler.points[p].position.x * 1000;
        rulerUIState[p].y = ruler.points[p].position.y * 1000;
        rulerUIState[p].z = ruler.points[p].position.z * 1000;
    });

    if (rulerFolder && !rulerFolder._destroyed) {
        rulerFolder.foldersRecursive().forEach(folder => folder.controllers.forEach(c => c.updateDisplay()));
        rulerReadouts?.set('dist12', (dist12 * 1000).toFixed(2))
            .set('dist23', (dist23 * 1000).toFixed(2))
            .set('angle', angle.toFixed(2));
    }
}

/**
 * Creates or recreates the inspector sections for the measurement ruler.
 * @param {Section} panel - The inspector root (ui-kit Panel).
 * @param {function} pushHistory - The function to call to save an undo state.
 * @param {object} context - The main app context (kept for API compatibility).
 */
export function buildRulerUI(panel, pushHistory, context) {
    if (rulerFolder) rulerFolder.destroy();
    void context;

    rulerFolder = panel.addFolder('Measurements');
    rulerReadouts = rulerFolder.addMetrics()
        .add('dist12', { label: 'P1 → P2', value: rulerUIState.readouts.dist12, unit: 'mm' })
        .add('dist23', { label: 'P2 → P3', value: rulerUIState.readouts.dist23, unit: 'mm' })
        .add('angle', { label: 'Angle at P2', value: rulerUIState.readouts.angle, unit: '°', wide: true });

    const points = rulerFolder.addFolder('Points');
    for (const pointName of ['p1', 'p2', 'p3']) {
        const pointObject = ruler.points[pointName];
        points.addVector(rulerUIState[pointName], ['x', 'y', 'z'], `${pointName.toUpperCase()} position (mm)`)
            .onChange((value, axis) => {
                // Live preview while a stepper is held; history is recorded on release.
                pointObject.position[axis] = value / 1000;
                updateRuler();
            })
            .onFinishChange((value, axis) => {
                pointObject.position[axis] = value / 1000;
                updateRuler();
                pushHistory();
            });
    }
    points.addNote('Drag the colored points in the workspace, or type exact coordinates.', 'muted');
}

/**
 * Checks if a ruler exists in the scene.
 * @returns {boolean}
 */
export function doesRulerExist() {
    return !!ruler;
}

/**
 * Returns the current ruler instance.
 * @returns {object|null}
 */
export function getRuler() {
    return ruler;
}

/**
 * Destroys any existing ruler GUI folder.
 */
export function destroyRulerUI() {
    if (rulerFolder) {
        rulerFolder.destroy();
        rulerFolder = null;
    }
}