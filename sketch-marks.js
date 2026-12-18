/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { causticPaths, sketchTextLineHeight, svgNode } from './sketch-diagram.js?v=1.1.0';
import { GAUSSIAN_EXTENT } from './beam-frame.js?v=1.1.0';

export function markFontSize(mark = {}) {
  return mark.fontSize ?? (mark.centered ? 17 : 22);
}

export function markRotation(mark, pageAngle) {
  const keepUpright = mark.kind === 'text' || mark.kind === 'scale';
  return (mark.angle ?? 0) - (keepUpright ? pageAngle : 0);
}

export function markScales(mark) {
  return [mark.scaleX ?? mark.scale ?? 1, mark.scaleY ?? mark.scale ?? 1];
}

export function setMarkTransform(group, mark, pageAngle) {
  const angle = markRotation(mark, pageAngle);
  const [sx, sy] = markScales(mark);
  const skew = mark.skewX ? ` skewX(${mark.skewX})` : '';
  group.setAttribute('transform', `translate(${mark.x} ${mark.y}) rotate(${angle}) scale(${sx} ${sy})${skew}`);
}

function addStroke(group, d, color, width) {
  const stroke = { d, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  group.append(svgNode('path', { ...stroke, stroke: 'transparent', 'stroke-width': 14, 'data-sketch-guide': '' }));
  group.append(svgNode('path', { ...stroke, stroke: color, 'stroke-width': width }));
}

// Sample equal intensity increments of exp(-2r²), outside in. Account
// for the color already laid down by the wider paths underneath.
const contourCount = 48;
const tail = Math.exp(-2 * GAUSSIAN_EXTENT ** 2);
const step = (1 - tail) / (contourCount - 0.5);
const contours = Array.from({ length: contourCount }, (_, i) => {
  const level = tail + i * step;
  const target = 0.9 * (level + step / 2);
  const previous = i ? target - 0.9 * step : 0;
  return { radius: Math.sqrt(-0.5 * Math.log(level)), opacity: (target - previous) / (1 - previous) };
});

// Nested vector contours follow each waist and meet on the same oblique
// cuts. Reuse the paths when only annotations or mark transforms change.
const envelopeCache = new WeakMap();
function gaussianEnvelope(mark, scale) {
  const cached = envelopeCache.get(mark.caustics);
  if (cached?.scale === scale) return cached.envelope.cloneNode(true);
  const envelope = svgNode('g', { fill: mark.beamColor, 'data-beam-envelope': '', style: 'mix-blend-mode:screen' });
  for (const { radius, opacity } of contours) {
    const { area } = causticPaths(mark.caustics, scale * radius);
    envelope.append(svgNode('path', { d: area, 'fill-opacity': opacity.toFixed(5) }));
  }
  envelopeCache.set(mark.caustics, { scale, envelope });
  return envelope.cloneNode(true);
}

// Keep arrows above the mixed wavelengths so a second color cannot wash
// out the direction of the first one on a shared path.
export function causticDirections(mark, pageAngle) {
  const group = svgNode('g', { 'pointer-events': 'none' });
  setMarkTransform(group, mark, pageAngle);
  const ink = '#192943';
  group.append(svgNode('path', { d: mark.graphic.getAttribute('d'), fill: 'none',
    stroke: ink, 'stroke-width': 0.9, 'stroke-opacity': 0.38, 'data-beam-axis': '' }));
  const d = mark.causticArrows;
  if (d) group.append(svgNode('path', { d, fill: ink, 'data-beam-arrows': '' }));
  return group;
}

// `fontScale` is the sketch-wide text size multiplier applied on top of each mark's own size.
export function markGroup(mark, pageAngle, fontScale = 1, beamScale = 0, showArrows = true) {
  const { kind, color } = mark;
  const group = kind === 'optic' ? mark.graphic.cloneNode(true) : svgNode('g');
  group.setAttribute('data-sketch-mark', mark.id);
  setMarkTransform(group, mark, pageAngle);

  if (kind === 'optic') {
    if (beamScale && mark.transmissive) group.setAttribute('fill-opacity', 0.35);
    return group;
  }
  if (kind === 'beam') {
    const hit = mark.graphic.cloneNode(true);
    hit.setAttribute('stroke', 'transparent');
    hit.setAttribute('stroke-width', 12);
    hit.setAttribute('data-sketch-guide', '');
    group.append(hit);
    if (beamScale && mark.caustics.length) {
      group.append(gaussianEnvelope(mark, beamScale));
    } else {
      group.append(mark.graphic.cloneNode(true));
      if (showArrows && mark.arrows) group.append(mark.arrows.cloneNode(true));
    }
    return group;
  }
  if (kind === 'scale') {
    const graphic = mark.graphic.cloneNode(true);
    if (beamScale && beamScale !== 1) graphic.querySelector('text').textContent += ` · Beam width ×${beamScale}`;
    graphic.setAttribute('font-size', Number(graphic.getAttribute('font-size') || 15) * fontScale);
    group.append(graphic);
    return group;
  }
  if (kind === 'image') {
    group.append(svgNode('image', { x: -mark.width / 2, y: -mark.height / 2,
      width: mark.width, height: mark.height, href: mark.src }));
    group.append(svgNode('title', {}, mark.name));
    return group;
  }
  if (kind === 'text') {
    const fontSize = markFontSize(mark) * fontScale;
    const lines = mark.text.split(/\r\n?|\n/);
    const text = svgNode('text', {
      fill: color, 'font-size': fontSize, 'font-weight': mark.bold ? 700 : 400,
      'text-anchor': mark.centered ? 'middle' : 'start', stroke: '#ffffff',
      'stroke-width': 3.5, 'stroke-linejoin': 'round', 'paint-order': 'stroke'
    });
    if (lines.length === 1) text.textContent = lines[0];
    else {
      lines.forEach((line, i) => {
        if (line) text.append(svgNode('tspan', { x: 0, y: i * fontSize * sketchTextLineHeight }, line));
      });
    }
    group.append(text);
    return group;
  }

  const { dx, dy } = mark;
  let path = `M 0 0 L ${dx} ${dy}`;
  if (kind === 'box') {
    path = `M 0 0 H ${dx} V ${dy} H 0 Z`;
  } else if (kind === 'pen') {
    path = mark.points.length ? `M 0 0 L ${mark.points.map(point => `${point.x} ${point.y}`).join(' ')}` : 'M 0 0 h 0.1';
  } else if (kind === 'direction') {
    path = 'M -7 -8 L 7 0 L -7 8';
  } else if (kind === 'arrow') {
    const length = Math.hypot(dx, dy) || 1;
    const size = Math.min(length * 0.5, 15);
    const ux = dx / length, uy = dy / length;
    const backX = dx - ux * size, backY = dy - uy * size;
    const wing = size * 0.45;
    path += ` M ${backX - uy * wing} ${backY + ux * wing} L ${dx} ${dy} L ${backX + uy * wing} ${backY - ux * wing}`;
  }
  addStroke(group, path, color, 2.7);
  return group;
}

export function addHitArea(group) {
  const { x, y, width, height } = group.getBBox();
  group.prepend(svgNode('rect', { x, y, width, height, fill: 'transparent', 'data-sketch-guide': '' }));
}
