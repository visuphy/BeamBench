/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

const center = box => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const gap = (a, b) => Math.hypot(Math.max(0, b.left - a.right, a.left - b.right),
  Math.max(0, b.top - a.bottom, a.top - b.bottom));
const grow = (box, amount) => ({ left: box.left - amount, right: box.right + amount,
  top: box.top - amount, bottom: box.bottom + amount });
const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

function segmentHits(box, a, b) {
  if (Math.max(a.x, b.x) < box.left || Math.min(a.x, b.x) > box.right ||
      Math.max(a.y, b.y) < box.top || Math.min(a.y, b.y) > box.bottom) return false;
  let start = 0, end = 1;
  for (const [origin, delta, low, high] of [
    [a.x, b.x - a.x, box.left, box.right], [a.y, b.y - a.y, box.top, box.bottom]
  ]) {
    if (!delta) continue;
    const t1 = (low - origin) / delta, t2 = (high - origin) / delta;
    start = Math.max(start, Math.min(t1, t2));
    end = Math.min(end, Math.max(t1, t2));
  }
  return start <= end;
}

function positionsAround(box, w, h, space, shift, anchor = center(box)) {
  const x = anchor.x - w / 2 + shift, y = anchor.y - h / 2 + shift;
  return [[x, box.bottom + space], [x, box.top - space - h],
    [box.right + space, y], [box.left - space - w, y]];
}

function surroundingBox(records) {
  return records.reduce((extents, { box }) => ({
    left: Math.min(extents.left, box.left), right: Math.max(extents.right, box.right),
    top: Math.min(extents.top, box.top), bottom: Math.max(extents.bottom, box.bottom)
  }), { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
}

function closestOther(point, owner, optics) {
  let closest = Infinity;
  for (const optic of optics) {
    if (optic !== owner) closest = Math.min(closest, distance(point, optic.center));
  }
  return closest;
}

function fitLabel(label, owner, obstacles, optics, beams) {
  const w = label.box.right - label.box.left, h = label.box.bottom - label.box.top;
  let best, bestScore = Infinity;
  function tryPositions(positions) {
    positions.forEach(([left, top], side) => {
      const box = { left, top, right: left + w, bottom: top + h };
      const point = center(box);
      const ownDistance = distance(point, owner.center);
      let score = gap(box, owner.box) + ownDistance * 0.22 + (side < 2 ? 0 : 3);
      if (score >= bestScore) return;
      const padded = grow(box, 5);
      if (obstacles.some(obstacle => overlaps(padded, obstacle.box))) return;

      // Prefer positions that are easy to associate with the owning component.
      score += Math.min(60, Math.max(0, ownDistance + 10 - closestOther(point, owner, optics)) * 1.4);
      if (score >= bestScore) return;
      if (beams.some(([a, b, radius]) => segmentHits(radius ? grow(padded, radius) : padded, a, b))) score += 38;
      if (score + 0.01 < bestScore) {
        best = box;
        bestScore = score;
      }
    });
  }

  for (let ring = 0; ring < 9; ring++) {
    const space = 9 + ring * 15;
    if (space >= bestScore) break;
    for (const shift of [0, space, -space, 2 * space, -2 * space]) {
      tryPositions(positionsAround(owner.box, w, h, space, shift));
    }
  }
  // The export frame can expand, so even a tightly packed diagram has room outside the cluster.
  if (!best) tryPositions(positionsAround(surroundingBox(obstacles), w, h, 12, 0, owner.center));
  return best;
}

function edgeToward(box, from, toward) {
  const dx = toward.x - from.x, dy = toward.y - from.y;
  const t = Math.min(1, (box.right - box.left) / (2 * Math.abs(dx)), (box.bottom - box.top) / (2 * Math.abs(dy)));
  return { x: from.x + dx * t, y: from.y + dy * t };
}

function detour(owner, label, obstacles) {
  const a = owner.center, b = center(label.box);
  const region = grow({ left: Math.min(a.x, b.x), right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) }, 50);
  const points = [a, b];
  for (const box of obstacles) {
    if (!overlaps(box, region)) continue;
    const margin = grow(box, 3);
    for (const x of [margin.left, margin.right]) {
      for (const y of [margin.top, margin.bottom]) {
        const point = { x, y };
        if (!obstacles.some(other => segmentHits(other, point, point))) points.push(point);
      }
    }
  }

  const cost = points.map((_, index) => index ? Infinity : 0);
  const previous = points.map(() => -1);
  const visited = new Set();
  while (!visited.has(1)) {
    let current = -1;
    for (let i = 0; i < points.length; i++) {
      if (!visited.has(i) && Number.isFinite(cost[i]) && (current < 0 || cost[i] < cost[current])) current = i;
    }
    if (current < 0) return undefined;
    visited.add(current);
    if (current === 1) break;
    for (let next = 1; next < points.length; next++) {
      if (visited.has(next)) continue;
      const start = current === 0 ? edgeToward(owner.box, a, points[next]) : points[current];
      const end = next === 1 ? edgeToward(label.box, b, points[current]) : points[next];
      const total = cost[current] + distance(start, end) + 4;
      if (total < cost[next] && !obstacles.some(box => segmentHits(box, start, end))) {
        cost[next] = total;
        previous[next] = current;
      }
    }
  }
  const path = [];
  for (let i = 1; i >= 0; i = previous[i]) path.unshift(points[i]);
  path[0] = edgeToward(owner.box, a, path[1]);
  path[path.length - 1] = edgeToward(label.box, b, path.at(-2));
  return path;
}

function leaderFor(label, owner, obstacles) {
  const a = owner.center, b = center(label.box);
  const offset = 12;
  const blockers = obstacles.filter(obstacle => obstacle !== owner && obstacle !== label).map(obstacle => obstacle.box);
  const paths = [[a, b], [a, { x: a.x, y: b.y }, b], [a, { x: b.x, y: a.y }, b]];
  for (const x of [Math.min(a.x, b.x) - offset, Math.max(a.x, b.x) + offset]) {
    paths.push([a, { x, y: a.y }, { x, y: b.y }, b]);
  }
  for (const y of [Math.min(a.y, b.y) - offset, Math.max(a.y, b.y) + offset]) {
    paths.push([a, { x: a.x, y }, { x: b.x, y }, b]);
  }

  let best, bestDistance = Infinity;
  for (const path of paths) {
    const points = path.filter((point, i) => i === 0 || distance(path[i - 1], point) > 0.1);
    if (points.length < 2) continue;
    points[0] = edgeToward(owner.box, a, points[1]);
    points[points.length - 1] = edgeToward(label.box, b, points.at(-2));
    const length = points.slice(1).reduce((sum, point, i) => sum + distance(points[i], point), 0);
    if (length >= bestDistance || length < 2) continue;
    const blocked = blockers.some(box => points.slice(1).some((point, i) => segmentHits(box, points[i], point)));
    if (!blocked) {
      best = points;
      bestDistance = length;
    }
  }
  return best ?? detour(owner, label, blockers);
}

export function layoutLabels(records, beams) {
  const byId = new Map(records.map(record => [record.mark.id, record]));
  const optics = records.filter(record => record.mark.kind === 'optic');
  for (const optic of optics) optic.center = center(optic.box);
  // Text pinned to its owner (e.g. a shape's corner angles) stays put and only acts as an obstacle.
  const labels = records.filter(record => byId.has(record.mark.owner) && !record.mark.fixedToOwner);
  const waiting = labels.filter(record => record.mark.automatic);
  const pending = new Set(waiting);
  const obstacles = records.filter(record => !pending.has(record));
  const area = ({ box }) => (box.right - box.left) * (box.bottom - box.top);
  waiting.sort((a, b) => area(b) - area(a));

  const placements = new Map();
  for (const label of waiting) {
    const owner = byId.get(label.mark.owner);
    const box = fitLabel(label, owner, obstacles, optics, beams);
    placements.set(label.mark.id, { x: box.left - label.box.left, y: box.top - label.box.top });
    label.box = box;
    obstacles.push(label);
  }

  const leaders = [];
  for (const label of labels) {
    const owner = byId.get(label.mark.owner);
    const point = center(label.box);
    const ambiguous = closestOther(point, owner, optics) < distance(point, owner.center) + 14;
    if (ambiguous || gap(label.box, owner.box) > 23) {
      const path = leaderFor(label, owner, obstacles);
      if (path) leaders.push({ id: label.mark.id, path });
    }
  }
  return { placements, leaders };
}
