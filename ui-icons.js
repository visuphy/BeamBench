/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// ui-icons.js — SVG icon set and the optical component catalog used by the interface.

// 24×24 stroke icons. Paths inherit `currentColor`.
const PATHS = {
    // ---- Optical components ----
    gaussian: '<rect x="2" y="8" width="7.5" height="8" rx="1.6"/><path d="M9.5 10.4c4 .9 7.2.9 12.5-2.2M9.5 13.6c4-.9 7.2-.9 12.5 2.2"/><path d="M11.5 12h9.5" stroke-dasharray="1.4 2.2" opacity=".55"/>',
    rays: '<rect x="2" y="6.5" width="7" height="11" rx="1.6"/><path d="M9 9h12.5M9 12h12.5M9 15h12.5"/><path d="M19.5 7.4 21.5 9l-2 1.6M19.5 13.4l2 1.6-2 1.6" opacity=".7"/>',
    lens: '<path d="M12 2.6c2.9 3.1 2.9 15.7 0 18.8-2.9-3.1-2.9-15.7 0-18.8Z"/><path d="M2 12h5.5M16.5 12H22" stroke-dasharray="1.4 2.2" opacity=".55"/>',
    thickLens: '<path d="M8.6 3h6.8c2.5 3.3 2.5 14.7 0 18H8.6c-2.5-3.3-2.5-14.7 0-18Z"/><path d="M2 12h3.4M18.6 12H22" stroke-dasharray="1.4 2.2" opacity=".55"/>',
    mirror: '<path d="M9 3c3.1 5.4 3.1 12.6 0 18"/><path d="m11.4 6.2 3.1-1.8M12.3 10.2l3.2-1.8M12.3 14.4l3.2-1.8M11.4 18.6l3.1-1.8" opacity=".6"/><path d="M2.5 12h7" stroke-dasharray="1.4 2.2" opacity=".55"/>',
    polarizer: '<circle cx="12" cy="12" r="9"/><path d="M8.4 4.4v15.2M12 3v18M15.6 4.4v15.2" opacity=".75"/>',
    waveplate: '<rect x="5" y="3" width="14" height="18" rx="2.2"/><path d="m8.5 16.5 7-9"/><path d="M12.4 7.4h3.1v3.1"/>',
    faraday: '<rect x="3" y="6" width="18" height="12" rx="3"/><path d="M15.4 9.2a3.6 3.6 0 1 0 .9 3.6"/><path d="M16.6 7.9v2.6H14"/>',
    pbs: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4.8 19.2 19.2 4.8"/>',
    block: '<rect x="13" y="3.5" width="7" height="17" rx="1.6"/><path d="M14.5 7l4 4M14.5 11.5l4 4" opacity=".6"/><path d="M2 12h8.5"/><path d="M10.5 9.6v4.8"/>',
    iris: '<circle cx="12" cy="12" r="9"/><path d="M12 7.4l4 2.3v4.6l-4 2.3-4-2.3V9.7Z"/><path d="M12 7.4 9.6 3.3M16 9.7l4.6-1.1M16 14.3l2.3 4.1M12 16.6l2.4 4.1M8 14.3l-4.6 1.1M8 9.7 5.7 5.6" opacity=".6"/>',
    grating: '<path d="m3 20 3-3v3l3-3v3l3-3v3l3-3v3l3-3v3l3-3"/><path d="M12 14 5.5 4.5M12 14V3.5M12 14l6.5-9.5" opacity=".7"/>',
    customShape: '<path d="M4 16.5 6.5 5l9 2.5 4.5 8-8.5 4Z" fill="currentColor" fill-opacity=".12"/><circle cx="4" cy="16.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="6.5" cy="5" r="1.4" fill="currentColor" stroke="none"/><circle cx="15.5" cy="7.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="20" cy="15.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="11.5" cy="19.5" r="1.4" fill="currentColor" stroke="none"/>',
    detector: '<rect x="3.5" y="3.5" width="17" height="17" rx="3.2"/><circle cx="12" cy="12" r="4.6"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>',
    ruler: '<path d="M4 18.5 12 6l8 12.5"/><circle cx="4" cy="18.5" r="1.7"/><circle cx="12" cy="6" r="1.7"/><circle cx="20" cy="18.5" r="1.7"/><path d="M9.8 9.6a4.2 4.2 0 0 0 4.4 0" opacity=".7"/>',

    // ---- Interface ----
    open: '<path d="M3 7.5V18a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9.5a2 2 0 0 0-2-2h-6.6L10.6 5H5a2 2 0 0 0-2 2.5Z"/>',
    save: '<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4 16.5V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-2.5"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
    sketch: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="m7 14 3.5-4 2.5 2.5L15.5 9 18 14"/><path d="M8 21h8"/>',
    home: '<path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H5.5A1.5 1.5 0 0 1 4 19Z"/>',
    fit: '<path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.2"/>',
    topView: '<rect x="4" y="10" width="16" height="10.5" rx="2"/><path d="M8 15.25h8" opacity=".55"/><path d="M12 2.5v5"/><path d="m9.5 5.5 2.5 2.5 2.5-2.5"/>',
    sideView: '<rect x="3" y="7" width="18" height="10" rx="1.6"/><path d="M3 12h18" opacity=".55"/><path d="M12 7v10" opacity=".55"/>',
    book: '<path d="M12 6Q8 3 2 4.5v14Q8 17 12 20q4-3 10-1.5v-14Q16 3 12 6v14"/>',
    grid: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17M14.8 3.5v17" opacity=".7"/>',
    label: '<path d="M3.5 12.2V5a1.5 1.5 0 0 1 1.5-1.5h7.2a1.5 1.5 0 0 1 1 .44l7.4 7.4a1.5 1.5 0 0 1 0 2.12l-7.2 7.2a1.5 1.5 0 0 1-2.12 0l-7.4-7.4a1.5 1.5 0 0 1-.44-1.06Z"/><circle cx="8.2" cy="8.2" r="1.4"/>',
    polarization: '<ellipse cx="12" cy="12" rx="9" ry="4.6" transform="rotate(-30 12 12)"/><path d="M12 3v18" opacity=".45"/><path d="M3 12h18" opacity=".45"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.7"/><circle cx="12" cy="17" r=".9" fill="currentColor" stroke="none"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9.3 10h.01M12.6 10h.01M15.9 10h.01M18 10h.01M7.5 14h9"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronLeft: '<path d="m15 6-6 6 6 6"/>',
    chevronRight: '<path d="m9 6 6 6-6 6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    trash: '<path d="M4 7h16"/><path d="M9.5 7V4.8a.8.8 0 0 1 .8-.8h3.4a.8.8 0 0 1 .8.8V7"/><path d="M6.2 7l.9 12.1a1.5 1.5 0 0 0 1.5 1.4h6.8a1.5 1.5 0 0 0 1.5-1.4L17.8 7"/><path d="M10 11v5.5M14 11v5.5"/>',
    duplicate: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 8.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h3.5"/>',
    focus: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
    target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M2 12h3.5M18.5 12H22"/>',
    move: '<path d="M12 3v18M3 12h18"/><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
    rotate: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/>',
    resize: '<path d="M14 4h6v6M10 20H4v-6"/><path d="m20 4-7 7M4 20l7-7"/>',
    reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    layers: '<path d="M12 3 3 8l9 5 9-5Z"/><path d="m3 12.5 9 5 9-5" opacity=".7"/><path d="m3 17 9 5 9-5" opacity=".45"/>',
    components: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><path d="M17 13.5v7M13.5 17h7"/>',
    panelLeft: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    panelRight: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
    chart: '<path d="M3.5 20.5h17"/><path d="M4.5 6c3 0 4 6.5 7.5 6.5S16.5 6 19.5 6M4.5 18c3 0 4-5.5 7.5-5.5s4.5 5.5 7.5 5.5"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    cursor: '<path d="m5 3.5 13.5 6-5.8 1.9-1.9 5.8Z"/><path d="m13 13 6 6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".9" fill="currentColor" stroke="none"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    warn: '<path d="M12 4 2.8 19.5h18.4Z"/><path d="M12 10v4.5"/><circle cx="12" cy="17" r=".9" fill="currentColor" stroke="none"/>',
    sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    mouseLeft: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7H6.2" /><path d="M6.4 9.5V8.6A5.6 5.6 0 0 1 12 3.2V10Z" fill="currentColor" stroke="none" opacity=".55"/>',
    mouseRight: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7h5.8" /><path d="M17.6 9.5V8.6A5.6 5.6 0 0 0 12 3.2V10Z" fill="currentColor" stroke="none" opacity=".55"/>',
    mouseWheel: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 6.5v3.5"/>',

    // ---- Sketch editor ----
    pen: '<path d="M4 20c2.6-.4 3.6-1.5 4.6-3.2l9.6-9.6a2 2 0 0 0-2.8-2.8l-9.6 9.6C4.1 15 3.6 17.2 4 20Z"/><path d="m14 6.6 3.4 3.4"/>',
    line: '<path d="M5 19 19 5"/><circle cx="5" cy="19" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="5" r="1.6" fill="currentColor" stroke="none"/>',
    arrowTool: '<path d="M5 19 18.5 5.5"/><path d="M10.5 5.5h8v8"/>',
    direction: '<path d="M3 12h4.5M16.5 12H21" opacity=".55"/><path d="m9 6.5 7 5.5-7 5.5Z" fill="currentColor" fill-opacity=".25"/>',
    box: '<rect x="4" y="5.5" width="16" height="13" rx="1.6"/>',
    text: '<path d="M5 6.5V5h14v1.5M12 5v14M9.5 19h5"/>',
    image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m4 17.5 5-4.5 3.5 3 3-2.5 4.5 4"/>',
    download: '<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 19.5h15"/>',
    bold: '<path d="M7 5h5.5a3.5 3.5 0 0 1 0 7H7Z" stroke-width="2.2"/><path d="M7 12h6.5a3.5 3.5 0 0 1 0 7H7Z" stroke-width="2.2"/>',
    textSmaller: '<path d="M3 19 8.4 6h1.2L15 19M5.3 14.5h7.4"/><path d="M16.5 8h5"/>',
    textLarger: '<path d="M3 19 8.4 6h1.2L15 19M5.3 14.5h7.4"/><path d="M16.5 8h5M19 5.5v5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    rotateCw: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4v4.6h-4.6"/>',
    rotateCcw: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4v4.6h4.6"/>',
};

/**
 * Returns an inline SVG string for a named icon.
 * @param {string} name
 * @param {{ size?: number, className?: string, strokeWidth?: number }} [opts]
 */
export function icon(name, { size = 18, className = '', strokeWidth = 1.6 } = {}) {
    const body = PATHS[name] ?? PATHS.info;
    return `<svg class="bb-icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** Brand mark: a green Gaussian beam envelope focused to a red waist, on a white optical axis. */
export function brandMark(size = 28) {
    return `<svg class="bb-brand-mark" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="bb-brand-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#1d2430"/><stop offset="1" stop-color="#10141b"/>
        </linearGradient>
      </defs>
      <rect x=".5" y=".5" width="31" height="31" rx="8.5" fill="url(#bb-brand-bg)" stroke="rgba(255,255,255,.12)"/>
      <path d="M4 9.5c6 3.6 18 3.6 24 0M4 22.5c6-3.6 18-3.6 24 0" fill="none" stroke="#3ddc97" stroke-width="2.2" stroke-linecap="round"/>
      <path d="M5 16h22" stroke="rgba(255,255,255,.45)" stroke-width="1" stroke-dasharray="1.6 2.2" stroke-linecap="round"/>
      <circle cx="16" cy="16" r="3.2" fill="#ff5f6d" opacity=".28"/>
      <circle cx="16" cy="16" r="1.8" fill="#ff5f6d"/>
    </svg>`;
}

/** Component categories, in library order. */
export const CATEGORIES = [
    { id: 'sources', title: 'Sources', items: ['source', 'raysSource'] },
    { id: 'optics', title: 'Lenses & Mirrors', items: ['lens', 'thickLens', 'mirror', 'pbs', 'customShape'] },
    { id: 'polarization', title: 'Polarization', items: ['polarizer', 'waveplate', 'faraday'] },
    { id: 'apertures', title: 'Apertures & Diffraction', items: ['beamblock', 'iris', 'grating'] },
    { id: 'measure', title: 'Measurement', items: ['multimeter', 'ruler'] },
];

/** Library entries keyed by the palette `data-type` used by `spawnAt`. */
export const COMPONENTS = {
    source:     { name: 'Gaussian Beam',   icon: 'gaussian',  cat: 'sources',      desc: 'Laser source with a Gaussian profile, M², bandwidth and polarization.' },
    raysSource: { name: 'Rays Beam',       icon: 'rays',      cat: 'sources',      desc: 'Bundle of geometric rays filling a circular aperture.' },
    lens:       { name: 'Thin Lens',       icon: 'lens',      cat: 'optics',       desc: 'Ideal thin lens defined by its focal length.' },
    thickLens:  { name: 'Thick Lens',      icon: 'thickLens', cat: 'optics',       desc: 'Spherical lens with radii R₁, R₂, index n and thickness.' },
    mirror:     { name: 'Mirror',          icon: 'mirror',    cat: 'optics',       desc: 'Flat or spherical mirror, optionally dichroic.' },
    pbs:        { name: 'Beam Splitter',   icon: 'pbs',       cat: 'optics',       desc: 'Polarizing (PBS) or non-polarizing beam splitter.' },
    customShape: { name: 'Custom Shape',   icon: 'customShape', cat: 'optics',     desc: 'Draw any outline (prism, wedge, block…) and drop it in as glass with a fixed R/T ratio or Fresnel faces.' },
    polarizer:  { name: 'Polarizer',       icon: 'polarizer', cat: 'polarization', desc: 'Linear polarizer with an adjustable transmission axis.' },
    waveplate:  { name: 'Waveplate',       icon: 'waveplate', cat: 'polarization', desc: 'Half-wave, quarter-wave or custom retarder.' },
    faraday:    { name: 'Faraday Rotator', icon: 'faraday',   cat: 'polarization', desc: 'Non-reciprocal rotation of the polarization plane.' },
    beamblock:  { name: 'Beam Block',      icon: 'block',     cat: 'apertures',    desc: 'Absorbs every beam that hits it.' },
    iris:       { name: 'Iris',            icon: 'iris',      cat: 'apertures',    desc: 'Adjustable circular aperture.' },
    grating:    { name: 'Grating',         icon: 'grating',   cat: 'apertures',    desc: 'Reflective or transmissive diffraction grating.' },
    multimeter: { name: 'Detector',        icon: 'detector',  cat: 'measure',      desc: 'Reads beam radius, curvature, wavelength and intensity.' },
    ruler:      { name: 'Measure',         icon: 'ruler',     cat: 'measure',      desc: 'Three-point distance and angle measurement tool.' },
};

/** Maps a runtime element type (userData.element.type) to its library entry key. */
const RUNTIME_TO_COMPONENT = {
    source: 'source', lens: 'lens', thickLens: 'thickLens', mirror: 'mirror', beamSplitter: 'pbs',
    polarizer: 'polarizer', waveplate: 'waveplate', faraday: 'faraday', beamBlock: 'beamblock',
    iris: 'iris', grating: 'grating', multimeter: 'multimeter', ruler: 'ruler', customShape: 'customShape'
};

/**
 * Describes a scene object for display: catalog entry, a specific title and the category.
 * @param {string} type - runtime element type, or 'ruler'
 * @param {object} [props] - element props (used to refine the title)
 */
export function describeElement(type, props = {}) {
    let key = RUNTIME_TO_COMPONENT[type] ?? 'source';
    if (type === 'source' && props.beamMode === 'rays') key = 'raysSource';
    const entry = COMPONENTS[key];
    let title = entry.name;
    switch (type) {
        case 'mirror':
            title = props.dichroic ? 'Dichroic Mirror' : props.flat ? 'Flat Mirror' : 'Spherical Mirror';
            break;
        case 'beamSplitter':
            title = props.polarizing ? 'Polarizing Beam Splitter' : 'Beam Splitter';
            break;
        case 'waveplate':
            title = props.type === 'HWP' ? 'Half-Wave Plate' : props.type === 'QWP' ? 'Quarter-Wave Plate' : 'Waveplate';
            break;
        case 'grating':
            title = props.mode === 'transmissive' ? 'Transmission Grating' : 'Reflection Grating';
            break;
        case 'ruler':
            title = 'Measurement Tool';
            break;
    }
    return { key, title, icon: entry.icon, cat: entry.cat, entry };
}
