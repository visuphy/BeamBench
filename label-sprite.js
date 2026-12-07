/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// label-sprite.js — Draws the workspace label tags (rounded pill, category accent dot).
import * as THREE from 'three';

/** Accent colors by element type; they match the component library categories. */
export const LABEL_ACCENTS = {
    source: '#ff6b6b',
    lens: '#4fc3ff', thickLens: '#4fc3ff', mirror: '#4fc3ff', beamSplitter: '#4fc3ff', customShape: '#4fc3ff',
    polarizer: '#b48cff', waveplate: '#b48cff', faraday: '#b48cff',
    beamBlock: '#ffb547', iris: '#ffb547', grating: '#ffb547',
    multimeter: '#3edc97', ruler: '#3edc97'
};

const RES = 2;               // canvas pixels per legacy label pixel (sharper text)
const BASE_HEIGHT = 64;      // legacy label height in pixels; keeps world size unchanged
const WORLD_PER_PX = 1 / 40000;
const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif';

function roundRect(ctx, x, y, w, h, r) {
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

/**
 * Renders a label to a texture.
 * @param {string} text
 * @param {{ accent?: string|null, fontScale?: number }} [opts]
 * @returns {{ texture: THREE.CanvasTexture, worldWidth: number, worldHeight: number }}
 */
export function renderLabel(text, { accent = null, fontScale = 1 } = {}) {
    const h = BASE_HEIGHT * RES;
    const fontSize = Math.round(40 * RES * fontScale);
    const font = `600 ${fontSize}px ${FONT}`;
    const canvas = document.createElement('canvas');
    let ctx = canvas.getContext('2d');
    ctx.font = font;
    const textWidth = Math.ceil(ctx.measureText(text).width);
    const padRight = Math.round(h * 0.3);
    const padLeft = accent ? Math.round(h * 0.56) : padRight;
    const w = Math.max(h, padLeft + textWidth + padRight);
    canvas.width = w;
    canvas.height = h;
    ctx = canvas.getContext('2d');

    const inset = 2 * RES;
    const radius = (h - 2 * inset) * 0.32;
    ctx.beginPath();
    roundRect(ctx, inset, inset, w - 2 * inset, h - 2 * inset, radius);
    ctx.fillStyle = 'rgba(13, 16, 22, 0.84)';
    ctx.fill();
    ctx.lineWidth = 1.5 * RES;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.stroke();

    if (accent) {
        const cx = padLeft * 0.52, cy = h / 2, r = h * 0.1;
        ctx.save();
        ctx.shadowColor = accent;
        ctx.shadowBlur = 10 * RES;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();
        ctx.restore();
    }

    ctx.font = font;
    ctx.fillStyle = '#f1f4f8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, padLeft, h / 2 + RES);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    return {
        texture,
        worldWidth: (w / RES) * WORLD_PER_PX,
        worldHeight: (h / RES) * WORLD_PER_PX
    };
}
