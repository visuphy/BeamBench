/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { cornerAngles, cornerArc, formatAngle } from './shape-geometry.js?v=1.1.0';
import { SUBSTRATE_TYPES } from './elements.js?v=1.1.0';

export const sketchSize = { width: 1120, height: 720 };
export const sketchTextLineHeight = 1.2;
const { width, height } = sketchSize;
const colors = { ink: '#192943', label: '#000000', muted: '#52627a', blue: '#176485', glass: '#ddf2fb', violet: '#6d43a4' };
const GLASS_FILL_OPACITY = 0.55;
const shortNumber = value => String(Number(Number(value).toPrecision(5)));

export function svgNode(tag, attributes = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

// Short names only; a custom label set in the Inspector always wins.
function labelFor(type, props) {
  if (props.label?.trim()) return props.label.trim();
  switch (type) {
    case 'source': return props.beamMode === 'rays' ? 'Source' : 'Laser';
    case 'lens':
    case 'thickLens': return 'Lens';
    case 'mirror': return props.dichroic ? 'Dichroic' : 'Mirror';
    case 'iris': return 'Iris';
    case 'beamSplitter': return props.polarizing ? 'PBS' : 'BS';
    case 'polarizer': return 'Polarizer';
    case 'waveplate': return props.type === 'HWP' ? 'λ/2' : props.type === 'QWP' ? 'λ/4' : 'Waveplate';
    case 'faraday': return 'Faraday';
    case 'grating': return 'Grating';
    case 'beamBlock': return 'Beam block';
    case 'multimeter': return 'Detector';
    case 'customShape': return 'Shape';
    default: return type;
  }
}

// Half the element's width as seen from above (m): its face (width × height, after scaling and any roll)
// projected on the horizontal line across the face.
function faceHalfWidth(object, facing) {
  const params = object.geometry?.parameters;
  const w = params?.width ?? 0.004, h = params?.height ?? 0.004;
  const m = object.matrixWorld.elements; // columns 0 and 1: the scaled local X and Y axes
  const horizontal = Math.hypot(facing.x, facing.z);
  const ax = horizontal > 1e-9 ? facing.z / horizontal : 1, az = horizontal > 1e-9 ? -facing.x / horizontal : 0;
  const along = i => Math.abs(m[i] * ax + m[i + 2] * az);
  return along(0) * w / 2 + along(4) * h / 2;
}

// Surface radius (m) the 3D model uses; null for a flat surface.
const curvedRadius = (radius, flat) => !flat && Number.isFinite(Number(radius)) && Number(radius) !== 0 ? Number(radius) : null;

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => list.reduce((hull, p) => {
    while (hull.length >= 2 && cross(hull.at(-2), hull.at(-1), p) <= 0) hull.pop();
    hull.push(p);
    return hull;
  }, []);
  const lower = half(sorted), upper = half([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

// A custom shape's top-view outline (m) in the symbol frame (x along the element's facing, y across it).
// Upright shapes show their drawn outline; tilted ones the hull of both faces as seen from above.
function shapeOutline(object, props, center, angleDeg) {
  const half = props.thickness / 4; // local half-height: the geometry is built at half size
  const a = angleDeg * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  const toSymbol = (along, across, y) => {
    const world = center.clone().set(across / 2, y, along / 2).applyMatrix4(object.matrixWorld);
    const dz = world.z - center.z, dx = world.x - center.x;
    return [dz * cos + dx * sin, -dz * sin + dx * cos];
  };
  const m = object.matrixWorld.elements;
  const upright = Math.abs(m[5]) / (Math.hypot(m[4], m[5], m[6]) || 1) > 0.9999;
  if (upright) return { upright, points: props.points.map(([along, across]) => toSymbol(along, across, 0)) };
  return { upright, points: convexHull(props.points.flatMap(([along, across]) => [toSymbol(along, across, -half), toSymbol(along, across, half)])) };
}

function opticalItem(type, object, props) {
  object.updateWorldMatrix(true, false);
  const center = object.getWorldPosition(object.position.clone());
  const facing = object.getWorldDirection(object.position.clone());
  const angle = Math.atan2(facing.x, facing.z) * 180 / Math.PI;
  return {
    type, label: labelFor(type, props), x: center.z, y: center.x, angle,
    halfWidth: faceHalfWidth(object, facing),
    outline: type === 'customShape' ? shapeOutline(object, props, center, angle) : null,
    mirrorLike: type === 'customShape' && props.surface !== 'fresnel' && Number(props.reflectance) >= 0.5,
    // Glass plate behind a thin element (m); curved mirrors draw their own substrate.
    substrate: SUBSTRATE_TYPES.has(type) && props.substrate && (type !== 'mirror' || props.flat)
      ? Math.max(0, Number(props.substrateThickness) || 0) : 0,
    diverging: type === 'lens' && props.f < 0,
    radius: type === 'mirror' ? curvedRadius(props.R, props.flat) : null,
    radii: type === 'thickLens' ? [curvedRadius(props.R1, props.flat1), curvedRadius(props.R2, props.flat2)] : null,
    thickness: type === 'thickLens' || type === 'mirror' ? Number(props.thickness) || 0 : 0,
    apertureDiameter: type === 'iris' ? Number(props.apertureDiameter) || 0 : 0,
    polarizing: type === 'beamSplitter' && !!props.polarizing,
    reflective: type === 'grating' ? props.mode === 'reflective' : undefined
  };
}

export function captureDiagram(sources, elements, segments) {
  return {
    items: [
      ...sources.map(source => opticalItem('source', source.group, source.props)),
      ...elements.map(element => {
        if (element.type === 'customShape' && element.outline) {
          return opticalItem(element.type, element.mesh, { ...element.props, points: element.outline.renderPoints });
        }
        const props = element.type === 'iris' ? { ...element.props, apertureDiameter: element.apertureDiameter } : element.props;
        return opticalItem(element.type, element.mesh, props);
      })
    ],
    beams: segments.map(({ from, to, color, rays, caustic }) => ({
      x1: from.z, y1: from.x, x2: to.z, y2: to.x, color, rays, caustic
    }))
  };
}

function frameFor(items) {
  const points = items.length ? items : [{ x: 0, y: 0 }];
  const bounds = points.reduce((box, { x, y }) => ({
    left: Math.min(box.left, x), right: Math.max(box.right, x),
    top: Math.min(box.top, y), bottom: Math.max(box.bottom, y)
  }), { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
  const scale = Math.min((width - 248) / Math.max(0.040, bounds.right - bounds.left),
    (height - 248) / Math.max(0.035, bounds.bottom - bounds.top));
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;
  return { scale, x: x => width / 2 + (x - cx) * scale, y: y => height / 2 + (y - cy) * scale };
}

// Beams that leave the setup are cut to a short tail past the outermost component, so open-ended
// outputs do not stretch the drawing to the page edge.
function beamBox(projected, scale) {
  if (!projected.length) return { left: 18, top: 18, right: width - 18, bottom: height - 18 };
  // Measured from the elements' outer edges, so beams leaving a large part still get a visible tail.
  const reach = item => Math.max(item.length ?? 0,
    ...(item.outline?.points ?? []).map(([x, y]) => Math.hypot(x, y) * scale));
  const box = projected.reduce((b, item) => {
    const r = reach(item);
    return { left: Math.min(b.left, item.x - r), right: Math.max(b.right, item.x + r),
      top: Math.min(b.top, item.y - r), bottom: Math.max(b.bottom, item.y + r) };
  }, { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
  const tail = Math.max(80, Math.min(160, 0.16 * Math.max(box.right - box.left, box.bottom - box.top)));
  return { left: Math.max(18, box.left - tail), right: Math.min(width - 18, box.right + tail),
    top: Math.max(18, box.top - tail), bottom: Math.min(height - 18, box.bottom + tail) };
}

function clipBeam(x1, y1, x2, y2, box) {
  const dx = x2 - x1, dy = y2 - y1;
  let start = 0, end = 1;
  for (const [delta, distance] of [[-dx, x1 - box.left], [dx, box.right - x1], [-dy, y1 - box.top], [dy, box.bottom - y1]]) {
    if (delta === 0) {
      if (distance < 0) return null;
    } else if (delta < 0) {
      start = Math.max(start, distance / delta);
    } else {
      end = Math.min(end, distance / delta);
    }
  }
  if (start >= end || Math.hypot(dx, dy) * (end - start) < 0.1) return null;
  const line = [x1 + dx * start, y1 + dy * start, x1 + dx * end, y1 + dy * end];
  return { line, start, end };
}

const round = value => Math.round(value * 100) / 100;

// Convert only the drawing coordinates to pixels. The two axial distances
// in Rayleigh ranges use the actual 3D path, including any clipped tail.
function clippedCaustic(profile, frame, { line, start, end }) {
  const { offset, length, rayleigh, w0, startFace, endFace } = profile;
  const face = f => f && {
    x: frame.x(f.x), y: frame.y(f.y), dx: frame.scale * f.dx, dy: frame.scale * f.dy
  };
  return {
    line, waist: w0 * frame.scale,
    z0: (offset + start * length) / rayleigh, z1: (offset + end * length) / rayleigh,
    first: start === 0 ? face(startFace) : null, last: end === 1 ? face(endFace) : null
  };
}

// One contour of the Gaussian profile. At factor 1 this is the physical
// 1/e² envelope. Keep shared cuts in the fill and out of the side edges.
export function causticPaths(profiles, factor) {
  const areas = [], edges = [];
  for (const { line, waist, z0, z1, first, last } of profiles) {
    const [x, y, x2, y2] = line;
    const dx = x2 - x, dy = y2 - y, length = Math.hypot(dx, dy);
    const nx = -dy / length, ny = dx / length;
    const radius = t => factor * waist * Math.hypot(1, z0 + (z1 - z0) * t);
    const left = [], right = [];
    const point = (px, py) => `${round(px)} ${round(py)}`;
    const overhang = face => face ? factor * Math.abs(face.dx * dx + face.dy * dy) / length : 0;
    const start = overhang(first), end = length - overhang(last);
    function section(t, r) {
      // Omit transverse sections that would fold over the tilted end cuts.
      if (t > 0 && t < 1 && (t * length <= start || t * length >= end)) return;
      const face = t === 0 ? first : t === 1 ? last : null;
      const cx = face ? face.x : x + dx * t, cy = face ? face.y : y + dy * t;
      const sign = face && face.dx * nx + face.dy * ny < 0 ? -1 : 1;
      const rx = face ? sign * factor * face.dx : nx * r;
      const ry = face ? sign * factor * face.dy : ny * r;
      left.push(point(cx + rx, cy + ry));
      right.push(point(cx - rx, cy - ry));
    }

    // Include the waist exactly, then refine curved portions to subpixel
    // accuracy even if a narrow focus occupies very little of the segment.
    function trace(a, ra, b, rb, depth = 0) {
      const mid = (a + b) / 2, rm = radius(mid);
      if (depth < 12 && (ra + rb) / 2 - rm > 0.06) {
        trace(a, ra, mid, rm, depth + 1);
        trace(mid, rm, b, rb, depth + 1);
      } else {
        section(b, rb);
      }
    }
    section(0, radius(0));
    if (z0 < 0 && z1 > 0) {
      const focus = -z0 / (z1 - z0);
      trace(0, radius(0), focus, radius(focus));
      trace(focus, radius(focus), 1, radius(1));
    } else {
      trace(0, radius(0), 1, radius(1));
    }
    const a = left.join(' L '), b = right.reverse().join(' L ');
    areas.push(`M ${a} L ${b} Z`);
    edges.push(`M ${a} M ${b}`);
  }
  return { area: areas.join(' '), edges: edges.join(' ') };
}

const ARROW_MIN_SEGMENT = 70;
const ARROW_OFFSET = 14; // 18 px clear between two 10 px chevrons

function placeBeamArrows(groups) {
  const unique = new Map();
  for (const { segments, rays, arrows } of groups.values()) {
    if (rays) continue;
    for (const [x1, y1, x2, y2] of segments.values()) {
      const length = Math.hypot(x2 - x1, y2 - y1);
      if (length < ARROW_MIN_SEGMENT) continue;
      const ux = (x2 - x1) / length, uy = (y2 - y1) / length;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const key = `${Math.round(mx)},${Math.round(my)},${Math.round(ux * 8)},${Math.round(uy * 8)}`;
      if (unique.has(key)) continue;
      const arrow = { mx, my, ux, uy, half: length / 2 };
      unique.set(key, arrow);
      arrows.push(arrow);
    }
  }

  // Process full passes first. A beam bouncing between two mirrors can
  // also have shorter first and last passes along the same path.
  const candidates = [...unique.values()].sort((a, b) => b.half - a.half);
  for (const [i, a] of candidates.entries()) {
    if (a.hidden) continue;
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j];
      const alignment = a.ux * b.ux + a.uy * b.uy;
      if (b.hidden || b.offset != null || Math.abs(alignment) < 0.9999) continue;
      const dx = b.mx - a.mx, dy = b.my - a.my;
      if (Math.abs(dx * a.uy - dy * a.ux) > 2 || Math.abs(dx * b.uy - dy * b.ux) > 2) continue;
      const distance = dx * a.ux + dy * a.uy;
      if (alignment > 0) {
        // A shorter pass can retrace a whole section or just its arrow.
        const contained = Math.abs(distance) + b.half <= a.half + 0.5;
        if (a.offset != null && (contained || Math.abs(distance - a.offset) + 5 <= b.half)) b.hidden = true;
        continue;
      }

      // Place each arrow on its incoming side of the shared midpoint.
      // The return arrow then sits closer to the reflector in any orientation.
      if (a.offset != null) continue;
      const start = Math.max(-a.half, distance - b.half);
      const end = Math.min(a.half, distance + b.half);
      if (end - start < 2 * ARROW_OFFSET + 20) continue;
      const middle = (start + end) / 2;
      a.offset = middle - ARROW_OFFSET;
      b.offset = distance - middle - ARROW_OFFSET;
    }
  }
}

function directionArrows(arrows, occupied) {
  let d = '';
  for (const arrow of arrows) {
    if (arrow.hidden) continue;
    const { ux, uy, offset = 0 } = arrow;
    const mx = arrow.mx + ux * offset, my = arrow.my + uy * offset;
    // A fan of nearby wavelengths can otherwise look like a solid bar.
    if (occupied) {
      if (occupied.some(([x, y]) => Math.hypot(x - mx, y - my) < 14)) continue;
      occupied.push([mx, my]);
    }
    const tip = [mx + ux * 5, my + uy * 5], back = [mx - ux * 5, my - uy * 5];
    d += `M ${round(tip[0])} ${round(tip[1])} L ${round(back[0] - uy * 4.6)} ${round(back[1] + ux * 4.6)} `
      + `L ${round(back[0] + ux * 1.6)} ${round(back[1] + uy * 1.6)} L ${round(back[0] + uy * 4.6)} ${round(back[1] - ux * 4.6)} Z `;
  }
  return d.trim();
}

function beamMarks(beams, frame, box) {
  const groups = new Map();
  for (const beam of beams) {
    const clip = clipBeam(frame.x(beam.x1), frame.y(beam.y1), frame.x(beam.x2), frame.y(beam.y2), box);
    if (!clip) continue;
    const segment = clip.line.map(round);
    const key = `${beam.color}:${beam.rays}`;
    if (!groups.has(key)) groups.set(key, { segments: new Map(), profiles: new Map(), color: beam.color, rays: beam.rays, arrows: [] });
    const group = groups.get(key);
    group.segments.set(segment.join(','), segment);
    if (beam.caustic && !beam.rays) {
      // Coincident centre lines can have different waists on separate passes.
      const profile = clippedCaustic(beam.caustic, frame, clip);
      group.profiles.set(JSON.stringify(profile), profile);
    }
  }
  placeBeamArrows(groups);
  const occupied = [];
  return [...groups.values()].map(({ segments, profiles, color, rays, arrows: positions }, index) => {
    // Darken the viewport's wavelength colors for legibility on white paper.
    const rgb = `rgb(${[16, 8, 0].map(shift => Math.round(((color >> shift) & 255) * 0.65)).join(',')})`;
    const lines = [...segments.values()];
    const graphic = svgNode('path', {
      d: lines.map(([x1, y1, x2, y2]) => `M ${x1} ${y1} L ${x2} ${y2}`).join(' '),
      fill: 'none', 'stroke-linecap': 'round', stroke: rgb,
      'stroke-width': rays ? 1.15 : 2.4, 'stroke-opacity': rays ? 0.5 : 0.88
    });
    const arrowPath = directionArrows(positions);
    const arrows = arrowPath ? svgNode('path', { d: arrowPath, fill: rgb, stroke: 'none', 'data-beam-arrows': '' }) : null;
    const causticArrows = profiles.size ? directionArrows(positions, occupied) : '';
    const beamColor = '#' + color.toString(16).padStart(6, '0');
    return { id: `beam-${index}`, kind: 'beam', x: 0, y: 0, graphic, beamColor, arrows, causticArrows,
      segments: lines, caustics: [...profiles.values()] };
  });
}

// Spherical sag (px) at height y (px) for a surface of radius R (m), drawn at `scale` px/m; 0 when flat.
// Same convention as the 3D model: z = sign(R)·(|R| − √(R² − y²)).
function sagPx(y, radius, scale) {
  if (radius === null) return 0;
  const r = Math.abs(radius) * scale;
  const h = Math.min(Math.abs(y), r);
  return Math.sign(radius) * (r - Math.sqrt(Math.max(0, r * r - h * h)));
}

// Points along a surface x = f(y) from y = from to y = to, as SVG path coordinates.
function surfacePoints(f, from, to, steps = 24) {
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const y = from + (to - from) * i / steps;
    points.push(`${round(f(y))} ${round(y)}`);
  }
  return points;
}

// Symbols are drawn to the scene's scale: `s` is the true half-width of the element's face (px) and
// `scale` the drawing's px per metre. Only parts thinner than a few pixels keep a legible minimum.
function componentSymbol(item, scale) {
  const { type, length: s } = item;
  const group = svgNode('g', {
    'data-optic': type, 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
  });
  group.append(svgNode('title', {}, item.label));
  const path = (d, stroke = colors.ink, fill = 'none', extra = {}) => group.append(svgNode('path', { d, stroke, fill, ...extra }));
  const rect = (x, y, w, h, fill, stroke = colors.ink, extra = {}) =>
    group.append(svgNode('rect', { x, y, width: w, height: h, rx: 2, fill, stroke, ...extra }));
  if (item.substrate > 0) {
    // The substrate plate, to scale, behind the element's surface (its facing side, +x here).
    rect(0, -s, Math.max(1, item.substrate * scale), 2 * s, colors.glass, colors.blue, { rx: 0.5, 'stroke-width': 1.2, 'fill-opacity': GLASS_FILL_OPACITY, 'data-substrate': '' });
  }
  switch (type) {
    case 'source': {
      // Laser head as long as the source's 6 mm direction arrow in the 3D view; output aperture at the origin.
      const k = Math.max(0.45, 0.006 * scale / 44);
      rect(-44 * k, -13 * k, 37 * k, 26 * k, '#eef2f7', colors.ink, { rx: 3.5 * k });
      rect(-7 * k, -7 * k, 7 * k, 14 * k, colors.ink, colors.ink, { rx: 1.5 * k });
      path(`M ${-38 * k} ${6 * k} H ${-14 * k}`, colors.muted, 'none', { 'stroke-width': 1.3, opacity: 0.6 });
      group.append(svgNode('circle', { cx: -36 * k, cy: -5 * k, r: 2.6 * k, fill: '#e5484d', stroke: 'none' }));
      break;
    }
    case 'lens': {
      // A thin lens has no real thickness: conventional outline at the true aperture.
      const shoulder = item.diverging ? Math.max(2, 0.2 * s) : 1.6;
      const bulge = item.diverging ? -0.3 * s : 0.45 * s;
      path(`M ${-shoulder} ${-s} Q ${-shoulder - bulge} 0 ${-shoulder} ${s} H ${shoulder} Q ${shoulder + bulge} 0 ${shoulder} ${-s} Z`, colors.blue, colors.glass);
      break;
    }
    case 'thickLens': {
      // True profile: front vertex at the element's origin, back vertex one centre thickness behind it.
      const [front, back] = item.radii;
      const t = item.thickness * scale;
      const frontEdge = surfacePoints(y => sagPx(y, front, scale), -s, s);
      const backEdge = surfacePoints(y => t + sagPx(y, back, scale), s, -s);
      path(`M ${frontEdge.join(' L ')} L ${backEdge.join(' L ')} Z`, colors.blue, colors.glass, { 'fill-opacity': GLASS_FILL_OPACITY });
      break;
    }
    case 'mirror': {
      // Symmetric glassy plate (both faces reflect) following the mirror's true curvature.
      const half = Math.max(2.6, item.thickness * scale / 2);
      const surface = y => -sagPx(y, item.radius, scale);
      const shell = offset => {
        const near = surfacePoints(y => surface(y) - offset, -s, s);
        const far = surfacePoints(y => surface(y) + offset, s, -s);
        return `M ${near.join(' L ')} L ${far.join(' L ')} Z`;
      };
      path(shell(half), '#3d4f66', '#bfd0e1', { 'stroke-width': 1.3 });
      path(shell(half * 0.38), 'none', '#f5f9fd', { opacity: 0.95 });
      break;
    }
    case 'customShape': {
      // The drawn outline at true scale; mostly reflecting shapes take the mirror's silver look.
      const [stroke, fill] = item.mirrorLike ? ['#3d4f66', '#bfd0e1'] : [colors.blue, colors.glass];
      const points = item.outline.points.map(([x, y]) => [x * scale, y * scale]);
      path(`${points.map(([x, y], i) => `${i ? 'L' : 'M'} ${round(x)} ${round(y)}`).join(' ')} Z`, stroke, fill,
        { 'stroke-width': 1.6, 'fill-opacity': GLASS_FILL_OPACITY });
      // Corner arcs (their values are separate text marks, so they stay upright and movable).
      if (item.outline.upright) {
        for (const corner of cornerAngles(points)) {
          path(cornerArc(corner, Math.min(9, corner.reach * 0.3)), colors.muted, 'none', { 'stroke-width': 1, 'data-angle-arc': '' });
        }
      }
      break;
    }
    case 'iris': {
      // Housing at its true width with the true opening.
      const gap = Math.min(s - 1, item.apertureDiameter / 2 * scale);
      path(`M 0 ${-s} V ${-gap} M 0 ${gap} V ${s} M 4 ${-s} V ${-gap - 2} M 4 ${gap + 2} V ${s}`, colors.ink, 'none', { 'stroke-width': 3 });
      break;
    }
    case 'multimeter': {
      // Detector head: sensitive face toward the beam, housing and cable behind.
      const h = s;
      rect(-6, -h, 18, h * 2, '#254669', colors.ink, { rx: 3 });
      path(`M -6 ${-h * 0.62} V ${h * 0.62}`, '#7fd0ff', 'none', { 'stroke-width': 3.2 });
      path('M 12 0 h 7', colors.ink);
      break;
    }
    case 'beamBlock':
      rect(-4, -s, 8, s * 2, colors.ink);
      for (let i = 1; i < 4; i++) path(`M -4 ${-s + i * s * 0.5 + 3} l 8 -6`, '#8a96a8', 'none', { 'stroke-width': 1.2 });
      break;
    case 'beamSplitter':
      if (item.polarizing) {
        // Cube: the coated diagonal lies on the splitting surface and spans its true width.
        const a = s;
        path(`M 0 ${-a} L ${a} 0 L 0 ${a} L ${-a} 0 Z`, colors.blue, '#e9f7fc');
        path(`M 0 ${-a} V ${a}`, colors.blue, 'none', { 'stroke-width': 1.6 });
      } else {
        // Plate: glass substrate with the partially reflective coating on its front face.
        rect(-2.5, -s, 5, s * 2, colors.glass, colors.blue, { rx: 1 });
        path(`M -2.5 ${-s} V ${s}`, colors.blue, 'none', { 'stroke-width': 2.6 });
      }
      break;
    case 'grating': {
      // Substrate with a blazed (sawtooth) ruled face.
      rect(-1, -s, 6, s * 2, '#eef2fb', colors.ink, { rx: 1 });
      const teeth = 6, step = (2 * s) / teeth;
      let d = `M -1 ${-s}`;
      for (let i = 0; i < teeth; i++) d += ` L -5.5 ${round(-s + (i + 0.75) * step)} L -1 ${round(-s + (i + 1) * step)}`;
      path(d, colors.ink, 'none', { 'stroke-width': 1.3 });
      break;
    }
    case 'polarizer':
      // Thin violet plate crossed by wire-grid ticks.
      rect(-2.5, -s, 5, s * 2, '#f1ecfa', colors.violet, { rx: 1 });
      for (let i = 1; i < 5; i++) path(`M -6 ${round(-s + i * s * 0.4)} h 12`, colors.violet, 'none', { 'stroke-width': 1.3 });
      break;
    case 'waveplate':
      // Thicker retarder plate with diagonal hatching.
      rect(-4.5, -s, 9, s * 2, '#f1ecfa', colors.violet, { rx: 1.5 });
      for (let i = 1; i < 4; i++) path(`M -4.5 ${round(-s + i * s * 0.5 + 4)} l 9 -8`, colors.violet, 'none', { 'stroke-width': 1.2 });
      break;
    case 'faraday': {
      // Rotator housing with a circular rotation arrow.
      const h = s, r = Math.min(7.5, h * 0.55);
      rect(-11, -h, 22, h * 2, '#f1ecfa', colors.violet, { rx: 3 });
      path(`M ${r} 0 A ${r} ${r} 0 1 1 0 ${-r}`, colors.violet, 'none', { 'stroke-width': 1.6 });
      path(`M ${-2.6} ${-r - 2.8} L 0 ${-r} L ${-2.6} ${-r + 2.8}`, colors.violet, 'none', { 'stroke-width': 1.6 });
      break;
    }
    default:
      rect(-4, -s, 8, s * 2, '#eee9f8', colors.violet);
  }
  return group;
}

// Corner angles of an upright custom shape, placed just outside each corner. They belong to the shape
// (move and delete with it) but are not re-laid out like the component labels.
const ANGLE_FONT = 12;
function angleMarks(item, index, scale) {
  if (item.type !== 'customShape' || !item.outline?.upright) return [];
  const a = item.angle * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
  const points = item.outline.points.map(([x, y]) => [x * scale, y * scale]);
  return cornerAngles(points).map((corner, k) => {
    const reach = 9 + ANGLE_FONT * 0.9;
    const lx = corner.point[0] - corner.inward[0] * reach, ly = corner.point[1] - corner.inward[1] * reach;
    return {
      id: `angle-${index}-${k}`, owner: `optic-${index}`, kind: 'text', angleLabel: true, fixedToOwner: true,
      x: round(item.x + lx * cos - ly * sin), y: round(item.y + lx * sin + ly * cos + ANGLE_FONT * 0.35),
      text: formatAngle(corner.angle), color: colors.label, centered: true, fontSize: ANGLE_FONT
    };
  });
}

function scaleBar(frame) {
  const target = 130 / frame.scale * 1000;
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const scaleMm = ([5, 2, 1].find(step => step * magnitude <= target) ?? 1) * magnitude;
  const end = scaleMm / 1000 * frame.scale;
  const group = svgNode('g', { fill: colors.muted, 'font-size': 15 });
  group.append(svgNode('path', { d: `M 0 -4 v 8 M 0 0 H ${end} M ${end} -4 v 8`, fill: 'none', stroke: colors.muted, 'stroke-width': 1.7 }));
  group.append(svgNode('text', { x: end + 8, y: 5 }, `${shortNumber(scaleMm)} mm`));
  return group;
}

export function buildDiagram({ items, beams }) {
  const frame = frameFor(items);
  // True face width at the drawing's scale; a tiny floor keeps very small parts visible.
  const projected = items.map(item => ({ ...item, x: frame.x(item.x), y: frame.y(item.y),
    length: Math.max(3, item.halfWidth * frame.scale) }));
  const marks = beamMarks(beams, frame, beamBox(projected, frame.scale));
  marks.push(...projected.map((item, index) => ({
    id: `optic-${index}`, kind: 'optic', x: round(item.x), y: round(item.y), angle: round(item.angle),
    transmissive: ['lens', 'beamSplitter', 'waveplate', 'polarizer', 'faraday'].includes(item.type)
      || (item.type === 'grating' && !item.reflective),
    graphic: componentSymbol(item, frame.scale)
  })));
  if (items.length) marks.push({ id: 'scale-bar', kind: 'scale', pinned: true, x: 30, y: height - 40, graphic: scaleBar(frame) });
  marks.push(...projected.map((item, index) => ({
    id: `label-${index}`, owner: `optic-${index}`, kind: 'text', x: item.x, y: item.y,
    text: item.label, color: colors.label, centered: true, automatic: true
  })));
  projected.forEach((item, index) => marks.push(...angleMarks(item, index, frame.scale)));
  return marks;
}
