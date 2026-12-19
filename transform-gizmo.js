/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Project the selection into a small SVG overlay. Only the handles receive
// pointer events, leaving the rest of the canvas available for orbit and picking.
import * as THREE from 'three';

const { Vector2, Vector3, Matrix4, Euler, MathUtils } = THREE;
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const reach = 66;
const tip = 'Shift for fine adjustment · Esc to cancel';

function handle(key, title, content) {
    return `<g data-handle="${key}" class="bb-axis--${key}"><title>${title} · ${tip}</title>${content}</g>`;
}

function line() {
    return '<path class="gh-outline"/><path class="gh-line"/><path class="gh-hit"/>';
}

function grip(label, square = false) {
    const wide = label.length > 1;
    const w = wide ? 20 : 11;
    return `<g class="gh-end">
        <rect class="gh-pad" x="${-w-6}" y="-17" width="${2*w+12}" height="34" rx="14"/>
        <rect class="gh-cap" x="${-w}" y="-11" width="${2*w}" height="22" rx="${square ? 5 : 11}"/>
        <text y=".35em">${label}</text></g>`;
}

function rotationHandles() {
    return '<circle class="gh-pivot" r="4"/>' + ['yaw', 'tilt'].map(key =>
        handle(key, key === 'yaw' ? 'Rotate about vertical' : 'Rotate about local X',
            line() + '<path class="gh-arrow"/>' + grip(key === 'yaw' ? 'Yaw' : 'Tilt'))
    ).join('');
}

function linearHandles(resize) {
    const axes = resize ? { w: 'Width', h: 'Height' } : { x: 'Move along local X', y: 'Move along local Y', z: 'Move along local Z' };
    const center = resize
        ? '<circle class="gh-pivot" r="4"/>'
        : handle('plane', 'Move on the XZ table · Alt for XY · Ctrl for YZ',
            '<circle class="gh-pad" r="15"/><circle class="gh-cap" r="9"/>' +
            '<path class="gh-line" d="M-5 0L0 -3.5L5 0L0 3.5Z"/>');
    const corner = resize ? handle('both', 'Resize proportionally',
        `<path class="gh-guide"/><g class="gh-end">
            <circle class="gh-pad" r="17"/>
            <rect class="gh-cap" x="-11" y="-11" width="22" height="22" rx="5"/>
            <path class="gh-line" d="M-6 0H6M-3 -3L-6 0L-3 3M3 -3L6 0L3 3"/>
        </g>`) : '';
    return corner + Object.entries(axes).map(([key, title]) =>
        handle(key, title, `<g class="gh-arm">${line()}
            ${resize ? '' : '<path class="gh-arrow" d="M-8 -4L0 0L-8 4Z"/>'}</g>
            ${grip(key.toUpperCase(), resize)}`)
    ).join('') + center;
}

function setPath(group, d) {
    for (const stroke of group.querySelectorAll('.gh-line, .gh-outline, .gh-hit')) stroke.setAttribute('d', d);
}

function placeGrip(group, p, direction) {
    group.querySelector('.gh-end').setAttribute('transform', `translate(${p.x} ${p.y})`);
    group.style.cursor = ['ew', 'nwse', 'ns', 'nesw'][Math.round(direction.angle() * 4 / Math.PI) % 4] + '-resize';
}

// Fade end-on handles as they approach another grip, keeping them on their axes.
function showGrip(group, clearance, minimum) {
    group.style.display = clearance <= minimum ? 'none' : '';
    group.setAttribute('opacity', MathUtils.smoothstep(clearance, minimum, minimum + 6));
}

// A unit in this frame is one handle length at the pivot's depth. Project
// the actual 3D endpoints, including perspective when the optic is off center.
function layoutHandles(root, mode, pose, view, center, pixelSize, sides, dragging) {
    const frame = new Matrix4().multiplyMatrices(view, pose);
    const axis = i => new Vector3().setFromMatrixColumn(frame, i).normalize();
    const x = axis(0), y = axis(1), z = axis(2);
    const toEye = center.clone().normalize().negate();
    const handles = {};
    const groupFor = key => root.querySelector(`[data-handle="${key}"]`);
    function nearer(key, vector) {
        const dot = vector.dot(toEye);
        // Keep the same end during a drag and near a tie between the two ends.
        if (sides[key] === undefined || (!dragging && Math.abs(dot) > .012)) sides[key] = dot < 0 ? -1 : 1;
        return vector.clone().multiplyScalar(sides[key]);
    }
    function project(v) {
        const factor = reach / (1 + reach * pixelSize * v.z / center.z);
        return new Vector2(v.x - center.x * v.z / center.z, -v.y + center.y * v.z / center.z).multiplyScalar(factor);
    }

    if (mode === 'rotate') {
        const up = Y.clone().transformDirection(view);
        const forward = new Vector3().crossVectors(x, up).normalize();
        for (const [key, normal, radius] of [
            ['yaw', up, x.clone().add(forward).normalize()],
            ['tilt', x, y.clone().sub(z).normalize()]
        ]) {
            const radial = nearer(key, radius);
            const tangent = new Vector3().crossVectors(normal, radial);
            const group = groupFor(key);
            const point = angle => project(radial.clone().multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle)));
            const points = Array.from({ length: 17 }, (_, i) => point((i - 8) * Math.PI / 40));
            const direction = points[9].clone().sub(points[7]).normalize();
            setPath(group, 'M' + points.map(p => p.x + ' ' + p.y).join('L'));
            group.querySelector('.gh-arrow').setAttribute('d',
                arrowHead(points[0], points[1]) + arrowHead(points[16], points[15]));
            placeGrip(group, points[8], direction);
            handles[key] = { direction };
        }
        return handles;
    }

    const resize = mode === 'scale';
    for (const [axis, vector] of Object.entries({ x, y, z })) {
        if (resize && axis === 'z') continue;
        const key = resize ? (axis === 'x' ? 'w' : 'h') : axis;
        const v = nearer(axis, vector);
        const point = project(v);
        const direction = point.clone().normalize();
        const length = point.length();
        const group = groupFor(key);
        const arm = group.querySelector('.gh-arm');
        arm.setAttribute('transform', `rotate(${MathUtils.radToDeg(direction.angle())})`);
        setPath(arm, `M10 0H${Math.max(10, length - 12)}`);
        const arrow = arm.querySelector('.gh-arrow');
        if (arrow) arrow.setAttribute('transform', `translate(${length - 13} 0)`);
        showGrip(group, length, 26);
        placeGrip(group, point, direction);
        handles[key] = { point, direction, v, side: sides[axis],
            slope: length * (1 / reach + pixelSize * v.z / center.z) };
    }
    if (resize) {
        const { w, h } = handles;
        const group = groupFor('both');
        const p = project(w.v.clone().add(h.v));
        const direction = p.clone().normalize();
        showGrip(group, Math.min(p.distanceTo(w.point), p.distanceTo(h.point), p.length()), 28);
        group.querySelector('.gh-guide').setAttribute('d', `M${w.point.x} ${w.point.y}L${p.x} ${p.y}L${h.point.x} ${h.point.y}`);
        group.querySelector('.gh-line').setAttribute('transform', `rotate(${MathUtils.radToDeg(direction.angle())})`);
        placeGrip(group, p, direction);
        handles.both = { direction };
    }
    return handles;
}

function arrowHead(tip, previous) {
    const d = tip.clone().sub(previous).normalize();
    const x = tip.x - 9 * d.x, y = tip.y - 9 * d.y;
    return `M${x - 4 * d.y} ${y + 4 * d.x}L${tip.x} ${tip.y}L${x + 4 * d.y} ${y - 4 * d.x}Z`;
}

// Intersect the ray through the moved pivot with its starting plane. Close
// to an edge-on view, map the second screen direction to depth instead.
function planeOffset(drag, camera) {
    const { normal, delta, start, pixelSize } = drag;
    const eye = start.clone().sub(camera.position);
    const offset = new Vector3(delta.x, -delta.y, 0).applyQuaternion(camera.quaternion).multiplyScalar(pixelSize);
    const incidence = eye.dot(normal);
    if (Math.abs(incidence) < .15 * drag.distance) {
        const depth = eye.projectOnPlane(normal).normalize();
        return offset.addScaledVector(depth, offset.dot(normal)).projectOnPlane(normal);
    }
    const ratio = offset.dot(normal) / incidence;
    return offset.addScaledVector(eye, -ratio).divideScalar(Math.max(.3, 1 + ratio));
}

function transform(object, drag, camera) {
    const { mode, key, delta, start, rotation, scale, handle } = drag;
    if (mode === 'rotate') {
        const angles = rotation.clone();
        const angle = MathUtils.degToRad(delta.dot(handle.direction));
        if (key === 'yaw') angles.y += angle;
        else angles.x = MathUtils.clamp(angles.x + angle, -Math.PI / 2, Math.PI / 2);
        object.quaternion.setFromEuler(angles);
    } else if (mode === 'scale') {
        // Equal outward and inward travel cancel, without crossing through zero.
        const factor = 2 ** MathUtils.clamp(delta.dot(handle.direction) / 72, -10, 10);
        if (key !== 'h') object.scale.x = scale.x * factor;
        if (key !== 'w') object.scale.y = scale.y * factor;
    } else if (key === 'plane') {
        object.position.copy(start).add(planeOffset(drag, camera));
    } else {
        const projected = delta.dot(handle.direction) * drag.pixelSize;
        const travel = projected / Math.max(.25, handle.slope + projected * handle.v.z / drag.distance);
        object.position.copy(start).addScaledVector(drag.axis, travel);
    }
}

export function createTransformGizmo({ camera, domElement, orbit, onAttach, onStart, onTransform, onFinish }) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.id = 'transform-handles';
    svg.setAttribute('aria-hidden', 'true'); // Equivalent numeric controls are in the dock.
    svg.innerHTML = '<g></g>';
    const root = svg.firstElementChild;
    const value = document.createElement('div');
    value.id = 'transform-value';
    value.hidden = true;
    domElement.parentElement.append(svg, value);

    let object, mode = 'translate', drawnMode, drag, handles, sides = {};
    const view = new Matrix4(), pose = new Matrix4(), projection = new Matrix4(), labelPose = new Matrix4();
    let label;
    // A sprite's anchor is in fractions of its screen height. Shift the selected
    // tag above the handles without changing its world position or saved pose.
    function placeLabel(pivot) {
        if (!label) return;
        labelPose.copy(label.matrixWorld);
        const p = new Vector3().setFromMatrixPosition(labelPose).applyMatrix4(view);
        const pixelHeight = new Vector3().setFromMatrixColumn(labelPose, 1).length()
            * projection.elements[5] * height / (-2 * p.z);
        if (pixelHeight <= 0) return;
        p.applyMatrix4(projection);
        const above = (p.y - pivot.y) * height / 2;
        const margin = mode === 'scale' ? 110 : 85;
        label.center.y = .5 - Math.max(0, margin + pixelHeight / 2 - above) / pixelHeight;
    }
    let width, height, distance, pixelSize;
    function update() {
        if (!object) return;
        const w = domElement.clientWidth, h = domElement.clientHeight;
        if (mode === drawnMode && width === w && height === h && view.equals(camera.matrixWorldInverse)
            && projection.equals(camera.projectionMatrix) && pose.equals(object.matrixWorld)
            && (!label || labelPose.equals(label.matrixWorld))) return;
        width = w;
        height = h;
        pose.copy(object.matrixWorld);
        view.copy(camera.matrixWorldInverse);
        projection.copy(camera.projectionMatrix);
        const center = new Vector3().setFromMatrixPosition(pose).applyMatrix4(view);
        distance = -center.z;
        pixelSize = 2 * distance / (h * projection.elements[5]);
        svg.style.display = distance < camera.near || distance > camera.far ? 'none' : '';
        if (mode !== drawnMode) {
            root.innerHTML = mode === 'rotate' ? rotationHandles() : linearHandles(mode === 'scale');
            drawnMode = mode;
        }
        if (svg.style.display === 'none') return;
        handles = layoutHandles(root, mode, pose, view, center, pixelSize, sides, !!drag);
        center.applyMatrix4(projection);
        placeLabel(center);
        root.setAttribute('transform', `translate(${(1 + center.x) * w / 2} ${(1 - center.y) * h / 2})`);
    }

    svg.addEventListener('pointerdown', event => {
        const grip = event.target.closest('[data-handle]');
        if (!grip || event.button !== 0 || drag || !object) return;
        event.preventDefault();
        document.activeElement?.blur();
        const key = grip.dataset.handle;
        const normal = event.altKey ? Z : event.ctrlKey || event.metaKey ? X : Y;
        const handle = handles[key];
        const axis = mode === 'translate' && key !== 'plane'
            ? new Vector3().setComponent('xyz'.indexOf(key), handle.side).applyQuaternion(object.quaternion) : null;
        const axes = axis ? ['x', 'y', 'z'].filter(k => Math.abs(axis[k]) > 1e-8)
            : key === 'plane' ? ['x', 'y', 'z'].filter(axis => !normal[axis])
            : key === 'both' ? ['w', 'h'] : [key];
        const fields = axes.map(axis => document.querySelector(`#gizmo-controls .bb-axis--${axis}`));
        fields.forEach(field => field.classList.add('is-adjusting'));
        drag = {
            key, mode, grip, fields, normal, id: event.pointerId, x: event.clientX, y: event.clientY,
            handle, axis, distance, pixelSize, delta: new Vector2(),
            start: object.position.clone(), rotation: new Euler().setFromQuaternion(object.quaternion, 'YXZ'),
            quaternion: object.quaternion.clone(), scale: object.scale.clone(),
            selection: onStart(object), orbitEnabled: orbit.enabled
        };
        orbit.enabled = false;
        grip.classList.add('is-active');
        svg.classList.add('dragging');
        svg.setPointerCapture(event.pointerId);
    });

    svg.addEventListener('pointermove', event => {
        if (!drag || drag.id !== event.pointerId) return;
        const sensitivity = event.shiftKey ? .1 : 1;
        drag.delta.x += (event.clientX - drag.x) * sensitivity;
        drag.delta.y += (event.clientY - drag.y) * sensitivity;
        drag.x = event.clientX;
        drag.y = event.clientY;
        if (!drag.moved && drag.delta.lengthSq() < .01) return;
        drag.moved = true;
        transform(object, drag, camera);
        onTransform(object, mode, drag.selection);
        value.textContent = drag.fields.map(field => {
            const axis = field.querySelector('.bb-axis-badge').textContent;
            return axis + ' ' + field.querySelector('input').value + field.querySelector('.bb-unit').textContent;
        }).join('   ');
        value.hidden = false;
        value.style.left = MathUtils.clamp(event.clientX, value.offsetWidth / 2 + 5, innerWidth - value.offsetWidth / 2 - 5) + 'px';
        value.style.top = Math.max(4, event.clientY - (event.pointerType === 'touch' ? 82 : 50)) + 'px';
    });

    function finish(cancel) {
        if (!drag) return;
        const d = drag;
        drag = null;
        if (svg.hasPointerCapture(d.id)) svg.releasePointerCapture(d.id);
        svg.classList.remove('dragging');
        d.grip.classList.remove('is-active');
        d.fields.forEach(field => field.classList.remove('is-adjusting'));
        value.hidden = true;
        orbit.enabled = d.orbitEnabled;
        width = null;
        if (!d.moved) return;
        if (cancel) {
            object.position.copy(d.start);
            object.quaternion.copy(d.quaternion);
            object.scale.copy(d.scale);
            onTransform(object, mode, d.selection);
        }
        const changed = !object.position.equals(d.start) || !object.scale.equals(d.scale)
            || object.quaternion.angleTo(d.quaternion) > 1e-7;
        onFinish(!cancel && changed);
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        svg.addEventListener(type, event => {
            if (drag?.id === event.pointerId) finish(type !== 'pointerup');
        });
    }
    window.addEventListener('blur', () => finish(true));
    svg.addEventListener('wheel', event => {
        event.preventDefault();
        if (!drag) domElement.dispatchEvent(new WheelEvent('wheel', event));
    }, { passive: false });

    return {
        get object() { return object; },
        get dragging() { return !!drag; },
        update,
        cancel() { finish(true); },
        setMode(next) { if (!drag) mode = next; },
        attach(target) {
            finish(true);
            if (target !== object) sides = {};
            if (label) label.center.y = .5;
            object = target;
            label = target.children.find(child => child.isSprite && child.userData.labelText);
            width = null;
            onAttach();
        },
        detach() {
            finish(true);
            if (label) label.center.y = .5;
            label = null;
            object = null;
            svg.style.display = 'none';
            onAttach();
        }
    };
}
