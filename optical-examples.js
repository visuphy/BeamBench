/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Layout dimensions are in mm. Heading is measured from +X towards +Z
// in the top view. Each builder returns a fresh, editable BeamBench setup.
const rad = Math.PI / 180;
function pose(x, z, heading = 0, width = 8, height = width, y = 0, pitch = 0) {
  const a = (90 - heading) * rad / 2, b = pitch * rad / 2;
  const c = Math.cos, s = Math.sin;
  return {
    position: [x / 1000, y / 1000, z / 1000],
    quaternion: [c(a)*s(b), s(a)*c(b), -s(a)*s(b), c(a)*c(b)],
    scale: [width / 4, height / 4, 2]
  };
}

function source(label, x, z, length, wavelength, waist, heading = 0, bandwidth = 0, samples = 9) {
  return {
    props: { label, beamMode: 'gaussian', wavelength_nm: wavelength, bandwidth_nm: bandwidth,
      specSamples: samples, forward_cm: length / 10, backward_cm: 0, waist_w0_um: waist,
      intensity_rel: 1, M2: 1, polPreset: 'Linear X' },
    lastEdited: 'w0', ...pose(x, z, heading)
  };
}

function optic(type, label, props, ...placement) {
  return { type, props: { label, ...props }, ...pose(...placement) };
}
const detector = (label, x, z, heading = 0, width = 10, y = 0) =>
  optic('multimeter', label, {}, x, z, heading, width, 9, y);
const pbs = (x, z) => optic('beamSplitter', 'PBS', { polarizing: true, polTransmit: 'Horizontal' }, x, z, 45, 16, 11);
const mirror = (label, ...placement) => optic('mirror', label, { flat: true, refl: 1 }, ...placement);

// Keep every example to scale. The source waist sets the physical beam size.
function setup(sources, elements, showPolarization = false) {
  return {
    params: { beamWidthScale: 1, showGrid: false, showLabels: true, labelFontSize: 1, showPolarization, mixBeamColors: true },
    sources, elements, ruler: null
  };
}

function prism() {
  // The central wavelength crosses the prism nearly parallel to its base.
  const h = 18 * Math.sqrt(3), a = 34, z = 6 - h / 2;
  const point = distance => [9 + distance * Math.cos(a * rad), z + distance * Math.sin(a * rad)];
  const [x0, z0] = point(52);
  return setup([source('Spectrum', -x0, z0, 149, 550, 500, -a, 260, 17)], [
    optic('customShape', 'Prism', {
      points: [[.006, -.018], [.006, .018], [(6 - h) / 1000, 0]],
      n: 1.78, dispersion: 'sellmeier', sellmeierMaterial: 'N-SF11',
      thickness: .012, curvedFaces: false, surface: 'ratio', reflectance: 0
    }, 0, 0, 90),
    detector('Spectrum out', ...point(68), a, 23)
  ]);
}

function diffraction() {
  const pitch = 1000 / 600;
  const detectors = [-2, -1, 0, 1, 2].map(m => {
    const angle = Math.asin(m * .55 / pitch);
    return detector(m === 0 ? 'Zero' : (m > 0 ? '+' : '') + m,
      -27 + 71 * Math.cos(angle), 71 * Math.sin(angle), angle / rad, [10, 17, 35][Math.abs(m)]);
  });
  return setup([source('Spectrum', -64, 0, 117, 550, 600, 0, 220, 9)], [
    optic('grating', 'Grating', { mode: 'transmissive', d_um: pitch, orders: 2 }, -27, 0, 0, 21, 12),
    ...detectors
  ]);
}

function compressor() {
  // Opposite normals select the same local order on the two parallel
  // gratings. A pair of 45° mirrors lifts the return path by 16 mm.
  const grating = (label, x, z, heading) => optic('grating', label, {
    mode: 'reflective', d_um: 1, orders: 1,
    visibleOrders: { '-1': true, '0': false, '1': false }
  }, x, z, heading, 31, 26, 8);
  return setup([source('Input', -53, 22, 498, 550, 500, 0, 200, 9)], [
    grating('G1', 45, 22, 0), grating('G2', -12, -18, 180),
    mirror('Lift', 50, -18, 0, 30, 12, 0, 45),
    mirror('Return', 50, -18, 0, 30, 12, 16, -45),
    detector('Output', -42, 22, 180, 10, 16),
    optic('beamBlock', 'Stop', {}, -62, 22, 180, 8, 8, 16)
  ]);
}

function expanders() {
  const sources = [], elements = [];
  for (const [label, z, f, wavelength] of [['Galilean', -17, -16, 532], ['Keplerian', 17, 16, 635]]) {
    sources.push(source(label, -72, z, 135, wavelength, 800));
    for (const [x, focal] of [[-40, f], [-40 + f + 48, 48]]) {
      elements.push(optic('lens', (focal > 0 ? '+' : '') + focal + ' mm', { f: focal / 1000 }, x, z, 0, 17, 13));
    }
    elements.push(detector(label + ' out', 55, z, 0, 16));
  }
  return setup(sources, elements);
}

function attenuator() {
  return setup([source('Laser', -55, 14, 116, 532, 1000)], [
    optic('waveplate', 'Half-wave plate', { type: 'HWP', delta: Math.PI, axisDeg: 22.5 }, -22, 14),
    pbs(15, 14), detector('Through', 54, 14), detector('Side', 15, -22, -90)
  ], true);
}

function faraday() {
  return setup([source('Laser', -58, -14, 226, 633, 1000)], [
    pbs(-16, -14), optic('faraday', 'Rotator', { phiDeg: 45 }, 18, -14),
    mirror('Mirror', 52, -14, 0, 12), detector('Return port', -16, 25, 90)
  ], true);
}

function dichroicCombiner() {
  // The two side inputs join the red axis from opposite sides. All three
  // paths end at x = 70 mm, just beyond the common detector.
  const addColor = (label, x, heading, min, max) => optic('mirror', label, {
    flat: true, dichroic: true, reflBand_nm: { min, max }, transBand_nm: { min: max + 1, max: 800 }
  }, x, 0, heading, 16, 12);
  return setup([
    source('Red', -66, 0, 136, 650, 1200),
    source('Green', -24, -42, 136, 532, 1200, 90),
    source('Blue', 24, 42, 88, 450, 1200, -90)
  ], [
    addColor('Green mirror', -24, -45, 500, 570),
    addColor('Blue mirror', 24, 45, 400, 490),
    detector('RGB out', 60, 0)
  ]);
}

function thickLenses() {
  const sources = [], elements = [];
  for (const [label, z, flat1] of [['Curved first', -18, false], ['Flat first', 18, true]]) {
    sources.push(source(flat1 ? 'Laser B' : 'Laser A', -55, z, 110, 532, 1600));
    elements.push(optic('thickLens', label, {
      R1: .016, R2: -.016, flat1, flat2: !flat1, thickness: .012, n: 1.5
    }, -18, z, 0, 20, 12));
    elements.push(detector(flat1 ? 'B out' : 'A out', 44, z, 0, 14));
  }
  return setup(sources, elements);
}

function sphericalMirror() {
  // At 45° the tangential and sagittal focal lengths are R cos(i)/2
  // and R/(2 cos(i)). Both detectors sample the same reflected beam.
  const x = 24, z = -27, radius = 80;
  const f = radius / (2 * Math.SQRT2);
  return setup([source('Laser', -54, z, 143, 488, 400)], [
    optic('mirror', 'Concave', { flat: false, R: radius / 1000, thickness: .002, refl: 1 },
      x, z, -45, 26, 18),
    detector('Tangential', x, z + f, 90, 12),
    detector('Sagittal', x, z + 2 * f, 90, 12)
  ]);
}

function relay() {
  // Each symmetric lens has a 6 mm center thickness, n = 1.5 and
  // R = ±30 mm. Its paraxial focal planes lie 840/29 mm from the vertices.
  const gap = 840 / 29, thickness = 6;
  const lens = (label, x) => optic('thickLens', label, {
    R1: .030, R2: -.030, thickness: thickness / 1000, n: 1.5
  }, x, 0, 0, 22, 12);
  const end = 2 * gap + thickness;
  return setup([
    source('Red', -end, -3, 2 * end + 8, 650, 900),
    source('Blue', -end, 3, 2 * end + 8, 470, 900)
  ], [
    lens('L1', -gap - thickness), lens('L2', gap), detector('Image', end, 0, 0, 16)
  ]);
}

function rightAnglePrism() {
  // Reflection-free entrance and exit faces isolate the critical-angle
  // transition at the hypotenuse. The second detector catches n = 1.30.
  const angle = 45 - Math.asin(1.3 / Math.SQRT2) / rad;
  return setup([source('Input', -55, 0, 116, 532, 1200)], [
    optic('customShape', 'Prism', {
      points: [[-.008, -.008], [-.008, .024], [.024, -.008]],
      n: 1.5, thickness: .012, curvedFaces: false, surface: 'ratio', reflectance: 0
    }, -8, -8, 90),
    detector('Reflected', 0, -50, -90, 13),
    detector('Transmitted', 50 * Math.cos(angle * rad), 50 * Math.sin(angle * rad), angle, 13)
  ]);
}

function threePolarizers() {
  // Tilt the outer plates to separate the returns without changing their projected axes.
  const polarizer = (label, x, axisDeg, heading) => optic('polarizer', label, { axisDeg }, x, 0, heading, 14);
  return setup([source('Laser', -64, 0, 132, 633, 1000)], [
    polarizer('First', -34, 0, 45), polarizer('Middle', -4, 45, 0), polarizer('Crossed', 26, 90, 45),
    detector('Output', 56, 0, 0, 12)
  ], true);
}

export const examples = [
  {
    id: 'prism', title: 'Prism dispersion', build: prism,
    summary: 'Split a visible spectrum with a 60° flint glass prism.',
    detail: 'The prism bends violet light more than red. Select Spectrum out to see where the 17 wavelengths land on the detector.',
    tip: 'Change the prism glass from N-SF11 to N-BK7. Watch the spectrum narrow and shift away from the detector.',
    target: 'Prism'
  },
  {
    id: 'grating', title: 'Diffraction orders', build: diffraction,
    summary: 'Compare five orders of a transmission grating.',
    detail: 'The central beam goes straight through. Red bends farther than violet in each side order. The second orders spread the colors further apart.',
    tip: 'Increase the groove density from 600 to 800 lines/mm. The red end of each second order disappears above 625 nm.',
    target: 'Grating'
  },
  {
    id: 'compressor', title: 'Grating compressor', build: compressor, viewSlope: .85,
    summary: 'Follow a spectrum through a double pass between two gratings.',
    detail: 'G1 separates the colors and G2 makes them parallel. Two mirrors lift the return beam so the gratings recombine it above the input. Each grating splits power among orders, but this setup follows only order −1. BeamBench traces these paths without calculating pulse duration.',
    tip: 'Inspect Output to find all nine wavelengths in one spot. Orbit the view to see the two passes.',
    target: 'Output'
  },
  {
    id: 'expanders', title: '3× beam expanders', build: expanders,
    summary: 'Compare Galilean and Keplerian telescopes side by side.',
    detail: 'Both expand an 800 µm radius to about 2.4 mm. The Galilean pair uses a negative first lens. The Keplerian pair forms a real focus between two positive lenses.',
    tip: 'Select Keplerian and open Beam caustic to locate the internal waist. Compare the radii at the two output detectors.',
    target: 'Keplerian'
  },
  {
    id: 'splitter', title: 'Variable beam splitter', build: attenuator,
    summary: 'Control two output powers with a half-wave plate.',
    detail: 'The half-wave plate rotates linear polarization by twice its axis angle. The polarizing beam splitter sends half the power to each detector at 22.5°.',
    tip: 'Set the fast axis to 0° and then 45°. The beam switches from Through to Side.',
    target: 'Half-wave plate'
  },
  {
    id: 'faraday', title: 'Faraday return path', build: faraday,
    summary: 'Route a reflected beam to a separate detector.',
    detail: 'The beam passes twice through a 45° Faraday rotator. The rotations add to 90°, so the polarizing beam splitter directs the returning light to the side port.',
    tip: 'Change the rotation to 22.5° for half power at Return port, then to 0° to send all the light back to the laser.',
    target: 'Rotator'
  },
  {
    id: 'dichroic', title: 'RGB dichroic combiner', build: dichroicCombiner, viewSlope: .75,
    summary: 'Combine three lasers on one axis with two dichroic mirrors.',
    detail: 'Red passes through both mirrors. The first reflects green onto the red beam. The second adds blue. Select RGB out to see one spot and three spectral peaks.',
    tip: 'Lower the upper limit of the blue reflection band from 490 to 440 nm. Blue now travels straight through the mirror. Check which peaks remain at RGB out.',
    target: 'Blue mirror'
  },
  {
    id: 'thick-lenses', title: 'Flipping a thick lens', build: thickLenses,
    summary: 'Find the focus with the curved face first or last.',
    detail: 'Two identical plano-convex lenses face opposite ways. With the curved face first, the beam focuses about 24 mm beyond the glass. With the flat face first, it focuses about 32 mm beyond it.',
    tip: 'Reduce the center thickness of the first lens from 12 to 6 mm. Its waist now sits about 28 mm beyond the exit face. Check Beam caustic on Laser A.',
    target: 'Curved first'
  },
  {
    id: 'spherical', title: 'Off-axis spherical mirror', build: sphericalMirror, viewSlope: .72,
    summary: 'See one concave mirror form two perpendicular line foci.',
    detail: 'At 45° incidence, the 80 mm radius mirror focuses the tangential axis about 28 mm after reflection and the sagittal axis about 57 mm after reflection.',
    tip: 'Compare the transverse profiles at Tangential and Sagittal. The narrow axis switches by 90°. Open Beam caustic on Laser to see both waists.',
    target: 'Tangential'
  },
  {
    id: 'relay', title: 'Inverting lens relay', build: relay,
    summary: 'Swap the positions of two beams with a pair of thick lenses.',
    detail: 'Two biconvex lenses share a focal plane. The red and blue beams cross between the lenses and reach the image plane on opposite sides of the axis.',
    tip: 'Select Image to see both spots. Change the refractive index of L2 from 1.5 to 1.3 and watch the output beams spread apart.',
    target: 'Image'
  },
  {
    id: 'tir', title: 'Total internal reflection', build: rightAnglePrism,
    summary: 'Turn a beam through 90° inside a right-angle prism.',
    detail: 'The beam hits the diagonal face from inside at 45°. At index 1.50 all the light reflects. The other two faces are set for full transmission.',
    tip: 'Lower the prism index to 1.30. The beam now exits through the diagonal face and reaches Transmitted. Sweep the index across 1.414 to find the switch.',
    target: 'Prism'
  },
  {
    id: 'polarizers', title: 'Three polarizers', build: threePolarizers,
    summary: 'Let light through crossed polarizers by adding a third.',
    detail: 'The middle polarizer at 45° transmits half the power between crossed polarizers. The last passes half of that, so 25% reaches Output. The two tilted plates send rejected light sideways.',
    tip: 'Set the middle transmission axis to 0° or 90° to extinguish the output. Try 22.5° for 12.5% transmission.',
    target: 'Middle'
  }
];
