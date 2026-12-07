/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// dispersion.js — refractive index versus wavelength for custom shapes.
//
// Sellmeier equation (λ in µm, C in µm²):   n²(λ) = 1 + Σ Bᵢ λ² / (λ² − Cᵢ)
// Tabulated data (from a CSV / text file) is interpolated linearly in λ and held constant outside its range.

/** Glass catalogue: Sellmeier coefficients, validity range (µm) and source. */
export const SELLMEIER_MATERIALS = {
  'N-BK7':        { B: [1.03961212, 0.231792344, 1.01046945], C: [0.00600069867, 0.0200179144, 103.560653], range: [0.3, 2.5], source: 'SCHOTT' },
  'N-F2':         { B: [1.39757037, 0.159201403, 1.2686543], C: [0.00995906143, 0.0546931752, 119.248346], range: [0.32, 2.5], source: 'SCHOTT' },
  'N-SF6':        { B: [1.77931763, 0.338149866, 2.08734474], C: [0.0133714182, 0.0617533621, 174.01759], range: [0.37, 2.5], source: 'SCHOTT' },
  'N-SF11':       { B: [1.73759695, 0.313747346, 1.89878101], C: [0.013188707, 0.0623068142, 155.23629], range: [0.37, 2.5], source: 'SCHOTT' },
  'Fused silica': { B: [0.6961663, 0.4079426, 0.8974794], C: [0.0684043 ** 2, 0.1162414 ** 2, 9.896161 ** 2], range: [0.21, 3.71], source: 'Malitson 1965' },
  'CaF₂':         { B: [0.5675888, 0.4710914, 3.8484723], C: [0.050263605 ** 2, 0.1003909 ** 2, 34.64904 ** 2], range: [0.23, 9.7], source: 'Malitson 1963' },
  'Sapphire (o)': { B: [1.4313493, 0.65054713, 5.3414021], C: [0.0726631 ** 2, 0.1193242 ** 2, 18.028251 ** 2], range: [0.2, 5.0], source: 'Malitson & Dodge 1972, ordinary ray' },
  'PMMA':         { B: [1.1819], C: [0.011313], range: [0.437, 1.052], source: 'Sultanova 2009' },
  'Water (20 °C)': { B: [0.5684027565, 0.1726177391, 0.02086189578, 0.1130748688], C: [0.005101829712, 0.01821153936, 0.02620722293, 10.69792721], range: [0.182, 1.129], source: 'Daimon & Masumura 2007' },
};
export const CUSTOM_SELLMEIER = 'Custom coefficients';
export const DEFAULT_CUSTOM_SELLMEIER = { B: [1.03961212, 0.231792344, 1.01046945], C: [0.00600069867, 0.0200179144, 103.560653] };

/** Fraunhofer lines used for n_d and the Abbe number (nm). */
export const FRAUNHOFER = { F: 486.1327, d: 587.5618, C: 656.2725 };

/** n from Sellmeier coefficients at a wavelength in nm (NaN at a pole or where n² ≤ 0). */
export function sellmeierIndex({ B, C }, lambdaNm) {
  const l2 = (lambdaNm / 1000) ** 2;
  let n2 = 1;
  B.forEach((b, i) => { n2 += (Number(b) || 0) * l2 / (l2 - (Number(C[i]) || 0)); });
  return n2 > 0 ? Math.sqrt(n2) : NaN;
}

/** Linear interpolation in a sorted [[λ nm, n], …] table; constant beyond the ends. */
export function tableIndex(table, lambdaNm) {
  if (!table?.length) return NaN;
  if (lambdaNm <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (lambdaNm >= last[0]) return last[1];
  let lo = 0, hi = table.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (table[mid][0] <= lambdaNm) lo = mid; else hi = mid; }
  const [l0, n0] = table[lo], [l1, n1] = table[hi];
  return n0 + (n1 - n0) * (lambdaNm - l0) / (l1 - l0);
}

/** The Sellmeier coefficients a shape uses (catalogue entry or its own custom set). */
export function sellmeierOf(props) {
  if (props.sellmeierMaterial === CUSTOM_SELLMEIER) return props.sellmeierCustom ?? DEFAULT_CUSTOM_SELLMEIER;
  return SELLMEIER_MATERIALS[props.sellmeierMaterial] ?? SELLMEIER_MATERIALS['N-BK7'];
}

/**
 * Refractive index of a custom shape at a wavelength (nm). Falls back to the constant n when the dispersion
 * model gives nothing usable (no table loaded, a Sellmeier pole, n < 1).
 */
export function shapeIndex(props, lambdaNm) {
  const constant = Number(props.n) >= 1 ? Number(props.n) : 1.5;
  let n = NaN;
  if (props.dispersion === 'sellmeier') n = sellmeierIndex(sellmeierOf(props), lambdaNm);
  else if (props.dispersion === 'table') n = tableIndex(props.dispersionTable, lambdaNm);
  return Number.isFinite(n) && n >= 1 ? n : constant;
}

/** Where a wavelength lies relative to the model's validity range: null inside, otherwise a short warning. */
export function rangeWarning(props, lambdaNm) {
  let range = null;
  if (props.dispersion === 'sellmeier' && props.sellmeierMaterial !== CUSTOM_SELLMEIER) {
    range = sellmeierOf(props).range?.map(um => um * 1000);
  } else if (props.dispersion === 'table' && props.dispersionTable?.length) {
    range = [props.dispersionTable[0][0], props.dispersionTable[props.dispersionTable.length - 1][0]];
  }
  if (!range || (lambdaNm >= range[0] && lambdaNm <= range[1])) return null;
  return props.dispersion === 'table'
    ? `${round(lambdaNm, 1)} nm is outside the data (${round(range[0], 1)}–${round(range[1], 1)} nm): the nearest value is used.`
    : `${round(lambdaNm, 1)} nm is outside the fit’s range (${round(range[0], 0)}–${round(range[1], 0)} nm).`;
}

/** Abbe number V_d = (n_d − 1) / (n_F − n_C). */
export function abbeNumber(indexAt) {
  const d = indexAt(FRAUNHOFER.d), F = indexAt(FRAUNHOFER.F), C = indexAt(FRAUNHOFER.C);
  return F !== C ? (d - 1) / (F - C) : Infinity;
}

const round = (v, digits) => Number(v.toFixed(digits));

/**
 * Parses dispersion data: two numeric columns, wavelength then n (a third column such as k is ignored),
 * separated by commas, semicolons, tabs or spaces; header and comment lines are skipped. Reading stops at the
 * first non-numeric line after the data (refractiveindex.info files list n, then k). Wavelengths up to 50 are
 * taken as µm, larger ones as nm. Returns { table: [[λ nm, n], …], unit } or throws with a readable message.
 */
export function parseDispersionData(text) {
  const rows = [];
  let started = false;
  for (const raw of String(text).split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    // A decimal comma ("1,5168") only when another separator splits the columns.
    const normalized = /[;\t]/.test(line) ? line.replace(/(\d),(\d)/g, '$1.$2') : line;
    const cells = normalized.split(/[\s,;]+/).filter(Boolean);
    const numbers = cells.map(Number);
    if (numbers.length >= 2 && Number.isFinite(numbers[0]) && Number.isFinite(numbers[1])) {
      rows.push([numbers[0], numbers[1]]);
      started = true;
    } else if (started) {
      break;
    }
  }
  if (rows.length < 2) throw new Error('No data found: expected two columns, wavelength and n.');
  const unit = Math.max(...rows.map(r => r[0])) <= 50 ? 'µm' : 'nm';
  const table = rows
    .map(([l, n]) => [unit === 'µm' ? l * 1000 : l, n])
    .filter(([l, n]) => l > 0 && n > 0)
    .sort((a, b) => a[0] - b[0])
    .filter((row, i, all) => i === 0 || row[0] !== all[i - 1][0]);
  if (table.length < 2) throw new Error('Need at least two distinct wavelengths.');
  if (table.some(([, n]) => n < 1)) throw new Error('Some n values are below 1: check that the second column is n.');
  if (table.length > 5000) throw new Error('Too many rows (over 5000).');
  return { table: table.map(([l, n]) => [Number(l.toPrecision(10)), Number(n.toPrecision(10))]), unit };
}
