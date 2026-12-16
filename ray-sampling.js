// SPDX-License-Identifier: GPL-3.0-or-later

const MAX_RAY_SEEDS = 800;
// The original field-amplitude cutoff of 0.02, expressed as intensity in percent.
export const DEFAULT_INTENSITY_THRESHOLD_PERCENT = 0.04;

export function spectralSampleCount(props) {
  if (!(props.bandwidth_nm > 0)) return 1;
  const count = Math.max(1, Math.floor(Number(props.specSamples) || 1));
  return count % 2 ? count : count + 1; // keep the centre wavelength
}

// Use the same disk in the source inspector and in the tracer. A dense grid
// can contain billions of points, so bound the work before allocating offsets.
export function sampleRayDisk(props) {
  const directions = Number(props.forward_cm > 0) + Number(props.backward_cm > 0);
  const limit = Math.max(1, Math.floor(MAX_RAY_SEEDS / (Math.max(1, directions) * spectralSampleCount(props))));
  const r = Math.max(0, Number(props.rays_aperture_radius_mm ?? 1)) * 1e-3;
  const spacing = Math.max(1, Number(props.rays_spacing_um ?? 600)) * 1e-6;
  const stride = Math.max(1, Math.floor(r / spacing / Math.sqrt(limit)));
  const step = spacing * stride;
  const last = Math.floor((2 * r + 1e-12) / step);
  const points = [];
  for (let row = 0; row <= last; row++) {
    const y = row * step - r;
    for (let col = 0; col <= last; col++) {
      const x = col * step - r;
      if (x * x + y * y <= r * r + 1e-15) points.push({ x, y });
    }
  }
  if (!points.length) points.push({ x: 0, y: 0 });
  if (points.length <= limit) return { offsets: points, sampled: stride > 1 };
  const offsets = Array.from({ length: limit }, (_, i) =>
    points[Math.floor((i + 0.5) * points.length / limit)]);
  return { offsets, sampled: true };
}
