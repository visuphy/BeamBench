/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { examples } from './optical-examples.js?v=1.1.0';

// Small schematics for the chooser. All dimensions here are in SVG units.
const colors = ['#b589ff', '#659fff', '#46e7ff', '#54f1a4', '#f8e561', '#ffa357', '#ff6467'];
const ray = (path, color = '#f3f7ff', width = 1.6) =>
    `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
const glass = path => `<path d="${path}" fill="#9ad7ff" fill-opacity=".17" stroke="#abdafa" stroke-width="1.3"/>`;
const spectrum = draw => colors.map((color, i) => ray(draw(i), color, 1.35)).join('');
const grating = (x, y) => `<g transform="translate(${x} ${y})">${glass('M-3 -18h6v36h-6Z')}
    ${ray('M-3 -14L3 -17M-3 -8L3 -11M-3 -2L3 -5M-3 4L3 1M-3 10L3 7M-3 16L3 13', '#91bddd', 1)}</g>`;
const splitter = (x, y) => `<g transform="translate(${x} ${y})">${glass('M-12 -12h24v24h-24ZM-12 12L12 -12')}</g>`;
const plate = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="5" ry="15" fill="#bdd9ff" fill-opacity=".22" stroke="#addaff"/>`;
const lens = (x, y) => `<g transform="translate(${x} ${y})">${glass('M0 -16Q12 0 0 16Q-12 0 0 -16Z')}</g>`;
const beam = (d, color) => `<path d="${d}" stroke="${color}" stroke-width="1.2" fill="${color}" fill-opacity=".29"/>`;

const previews = {
    prism: () => ray('M20 68L91 37', undefined, 2.5) +
        spectrum(i => `M91 37L${132-i} ${42-i}L220 ${78-6*i}`) +
        glass('M71 72L110 5L149 72Z') + ray('M81 67L110 16', '#cceaff', .7),
    grating: () => ray('M18 45H222', undefined, 2) +
        [1, -1].map(sign => [1, 2].map(m =>
            spectrum(i => `M69 45L222 ${45 + sign*(m === 1 ? 9+i*1.35 : 23+i*2.7)}`)
        ).join('')).join('') + grating(69, 45),
    compressor: () => ray('M18 68H180M180 58H18M26 54L18 58L26 62') +
        spectrum(i => `M180 68L65 ${32-i*2.6}H212V${42-i*2.6}H65L180 58`) +
        grating(180, 62) + grating(65, 29) + glass('M209 12H215V46H209Z'),
    expanders: () => {
        return beam('M18 22H64L114 13H222V37H114L64 28H18Z', '#55ec96') +
            beam('M18 62H64L89 65L164 77H222V53H164L89 65L64 68H18Z', '#ff7676') +
            glass('M58 10H70Q63 25 70 40H58Q65 25 58 10Z') + lens(114, 25) + lens(64, 65) + lens(164, 65);
    },
    splitter: () => ray('M18 60H137', '#62f598', 3) + ray('M137 60H222M137 60V9', '#62f598', 2) +
        plate(76, 60) + splitter(137, 60) + ray('M62 35Q76 22 90 35L89 28M90 35L83 34', '#9ad9ef'),
    faraday: () => ray('M18 30H207V39H78V79M33 26L40 30L33 34M113 35L106 39L113 43', '#ff7877', 2) +
        splitter(78, 35) + glass('M135 19H162Q174 35 162 51H135Q123 35 135 19Z') +
        plate(135, 35) + glass('M207 14H213V56H207Z'),
    dichroic: () => ray('M18 45H82', '#ff6467', 3) + ray('M82 9V45', '#55ec96', 3) +
        ray('M82 45H156', '#ffeb70', 3) + ray('M156 81V45', '#659fff', 3) +
        ray('M156 45H222', '#f3f7ff', 3) + glass('M68 34L71 31L96 56L93 59ZM142 56L145 59L170 34L167 31Z'),
    'thick-lenses': () => beam('M18 19H86L148 25L222 18V32L148 25L86 31H18Z', '#55ec96') +
        beam('M18 59H102L186 65L222 62V68L186 65L102 71H18Z', '#55ec96') +
        glass('M102 10H94Q77 25 94 40H102ZM86 50H94Q111 65 94 80H86Z'),
    spherical: () => beam('M22 18H167L179 30H22Z', '#46e7ff') +
        beam('M167 18L173 47L164 82H182L173 47L179 30Z', '#46e7ff') +
        glass('M151 7Q176 20 191 46L197 40L157 1Z') +
        ray('M159 47H187M159 70H187', '#f4cd72', 2),
    relay: () => ray('M18 34H68L172 56H222', '#ff6467', 2.5) +
        ray('M18 56H68L172 34H222', '#659fff', 2.5) +
        [68,172].map(x => `<g transform="translate(${x} 45)">${glass('M-3 -26H3Q18 0 3 26H-3Q-18 0 -3 -26Z')}</g>`).join(''),
    tir: () => ray('M18 55H120V9', '#55ec96', 3) +
        glass('M91 26H149L91 84Z') + ray('M106 9H134M207 6L217 32', '#f4cd72', 2) +
        '<path d="M120 55L212 19" fill="none" stroke="#55ec96" stroke-opacity=".55" stroke-dasharray="4 5"/>',
    polarizers: () => ray('M18 45H120', '#ff7477', 3) + ray('M120 45H180', '#ff7477', 2) +
        ray('M180 45H222M60 45V82M180 45V8', '#ff7477', 1.3) +
        [0,45,90].map((angle, i) => `<g transform="translate(${60+60*i} 45) rotate(${-angle})">
            <circle r="17" fill="#222f3f" stroke="#91f5c0"/>${ray('M-11 0H11M-9 -6H9M-9 6H9', '#91f5c0')}</g>`).join('')
};

export function setupExampleGallery(openExample) {
    const dialog = document.getElementById('examples-dialog');
    const grid = document.getElementById('examples-grid');
    document.getElementById('btn-examples').addEventListener('click', () => dialog.showModal());
    for (const example of examples) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'example-card';
        button.dataset.example = example.id;
        button.innerHTML = `<svg viewBox="0 0 240 90" aria-hidden="true" stroke-linejoin="round" stroke-linecap="round">
            ${previews[example.id]()}</svg><strong>${example.title}</strong><span>${example.summary}</span>`;
        button.addEventListener('click', () => {
            dialog.close();
            openExample(example);
        });
        grid.append(button);
    }
}
