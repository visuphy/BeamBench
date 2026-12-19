# BeamBench

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)

**BeamBench** is a free, open-source 3D optical bench that runs in your web browser. Place lasers, lenses, mirrors, prisms, polarization optics and gratings on a 3D table, and see how the beam's size, focus, polarization and colour change as you move them. It is made for students, teachers, and anyone who plans or explains an optical setup.

### [🚀 Open BeamBench](https://visuphy.org/BeamBench/beambench.html) · [About BeamBench](https://visuphy.org/BeamBench/)

![A prism directs white light onto a grating in BeamBench. Two rainbow spectra flank the white central beam. The Inspector shows the central detector’s beam profile and spectrum.](Screenshot.webp)

## Features

*   **Build setups in 3D.** Drop an optical component from the Library onto a beam to center it at 0° incidence. Where several beams overlap, the nearest axis wins and the stronger beam breaks a tie. After placement you can move or rotate the component freely or type exact positions and angles.
*   **Follow laser beams.** See where a Gaussian beam focuses and how large it is anywhere along its path, also after mirrors and beam splitters. Set the wavelength, waist, M² and astigmatism, or switch a source to a bundle of geometric rays.
*   **Read exact values.** Select any component to see the beam it sends on: radius, wavefront curvature, waist size and position, Rayleigh range, wavelength, relative intensity and polarization (azimuth Ψ and ellipticity χ). Plot the beam caustic of a source in a dockable window.
*   **Explore polarization.** Combine polarizers, half- and quarter-wave plates, Faraday rotators and polarizing beam splitters. Press **P** or use **Show polarization arrows** in the Inspector of a source or polarization optic to see polarization along all beams. The arrows start hidden in the demo. Polarization is calculated either way.
*   **Model prisms and glass.** Draw any glass shape, such as a prism, wedge or block, and choose its material: a glass catalogue (N-BK7, N-F2, N-SF6, N-SF11, fused silica, CaF₂, sapphire, PMMA, water), your own Sellmeier coefficients, or measured index data from a CSV/text file. Each face uses a fixed reflection/transmission ratio or the Fresnel equations, with s/p polarization, total internal reflection and its phase shift. Flat mirrors, beam splitters, polarizers, waveplates, gratings and Faraday rotators can also get a real glass substrate.
*   **See colour and dispersion.** Give a source a bandwidth and watch prisms and diffraction gratings spread it into a spectrum, or separate wavelength bands with dichroic mirrors.
*   **Make figures.** Export a to-scale top-view sketch of your setup, add arrows, lines, boxes, text and images, and save it as SVG or PNG for reports, theses and slides.
*   **Save and share setups.** Save your optics, display settings and ray-tracing limits in a JSON file. You can undo and redo opening a setup.
*   **Zero installation.** Runs entirely in your browser with WebGL and three.js. No account, no plugins.

## Components

| Group | Components |
| --- | --- |
| Sources | Gaussian beam (bandwidth, M², astigmatism, polarization), ray bundle |
| Lenses & mirrors | Thin lens, thick lens, flat / spherical / dichroic mirror, beam splitter, custom glass shape |
| Polarization | Polarizer, half-wave / quarter-wave / custom waveplate, Faraday rotator, polarizing beam splitter |
| Apertures & diffraction | Beam block, iris, reflective and transmissive grating |
| Measurement | Detector, three-point ruler for distances and angles |

## How It Works

BeamBench traces every beam through the setup in 3D, including folded paths through mirrors and beam splitters.

*   **Gaussian beams** are propagated with the **ABCD matrix formalism**. The beam is described by the complex beam parameter $q$, which encodes the spot size $w(z)$ and the wavefront radius of curvature $R(z)$; each element is a 2×2 ABCD matrix.
*   **Polarization** uses Jones calculus. Each beam carries its own horizontal and vertical axes, which rotate as the beam bends. The Inspector reports azimuth in those axes. A polarizing beam splitter (PBS) resolves the field in its own frame. **Vertical** follows the splitter’s local Y axis projected perpendicular to the incoming ray. **Horizontal** is the orthogonal direction in that plane.
*   **Polarizers** transmit the field along the selected axis and reflect the rejected polarization by default. At normal incidence the reflection retraces the incoming beam, so a detector on that path can count both passes. Tilt the polarizer to separate the paths. Turn off **Show reflected beam** in its Inspector to absorb the rejected light instead.
*   **Glass surfaces** use Snell’s law. Fresnel mode calculates the reflected and transmitted power for each polarization. Total internal reflection applies the relative phase shift between s and p even for fixed-ratio surfaces, substrates and thick lenses. The refractive index can be constant or come from the Sellmeier equation or tabulated data.
*   **Nested glass** uses the innermost material at the source and restores the surrounding material as the beam leaves each solid.
*   **Curved faces** is on by default for custom shapes. BeamBench recognises the Circle preset and fits short arcs to smoothly turning sections of an outline. At each hit, the local radius determines how reflection or refraction changes the Gaussian beam. The shape is extruded, so the curved side acts like a cylindrical mirror or lens. Straight sections and the top and bottom faces stay flat. **Surface hits** shows the local radius in mm, positive when the centre of curvature lies ahead of the incident beam. For a faceted polygon, switch **Curved faces** off in the Inspector. This approximation works best when the spot is small compared with the radius and stays clear of corners.
*   **Beam caustic** offers two measurements for tilted plates and thick lenses. **Envelope** shows half the width of the sampled 1/e² beam outline in parallel planes perpendicular to the incoming beam. The axes follow the first plane of incidence. The plot and 3D beam share the same footprint on each flat or spherical lens face. Use the magnifier beside a face to see the shaded interval where the beam edges cross it. **Local radii** measures each Gaussian beam perpendicular to its own direction, so the tangential radius can change at refraction. CSV export uses the selected measurement over the full path. If the outline folds back and cannot be measured in successive parallel planes, the plot uses local radii.
    *   Use the wheel to zoom around the pointer, or scroll over one axis to zoom just that axis. Drag a box to zoom into an area, or drag horizontally to fit the height to a distance interval. Right-drag to pan a zoomed view. Double-click or select **Full path** to reset.
    *   Each hit is numbered in path order, including repeated passes through an element. Click a dashed line or its number to highlight the matching table row. Click a row to bring its marker into view. The magnifier beside a tilted face zooms to the beam footprint.
    *   The table follows the selected path. **From previous** measures the distance travelled since the preceding element or face, including reflections. Each row describes the outgoing Gaussian beam in its current medium, assuming it continues without another optical change. The waist distance follows the Inspector convention, negative for a waist ahead and positive for one behind. **Waist w₀** is the 1/e² radius at that waist. Divergence is the far-field half-angle in mrad. A blocked beam has no outgoing values.
*   In **Export sketch**, turn on **Beam caustics** to show soft Gaussian profiles and blend overlapping wavelengths in the preview and SVG or PNG exports. At 1×, the shading follows each beam’s physical 1/e² radius. **Beam scale** changes only the drawn width, keeping the focus positions and path lengths fixed. The scale bar reports the multiplier when it differs from 1×. Turn off **Beam arrows** to hide both the arrows and centerlines. Ray bundles keep their individual lines.
*   **Irises** integrate the Gaussian intensity over the opening, including elliptical beams, offsets and tilted apertures. This models transmitted power only. It does not simulate diffraction at the rim.
*   **Gratings** preserve the direction component along the grooves. The listed angles are measured in the plane perpendicular to the grooves. For incidence in that plane, each order scales the Gaussian radius across the grooves by $\cos(\beta)/\cos(\alpha)$ and preserves the radius along them. The zero order keeps both radii. Exactly grazing orders are excluded from the paraxial model.
    *   The ideal grating splits power equally among propagating orders. The reflected zero order follows the same polarization rule as a mirror. The transmitted zero order preserves the incident polarization. Higher orders rotate the corresponding zero-order field into the diffracted direction. The model omits polarization-dependent groove efficiencies and phase delays.
*   **Component readouts** show the strongest individual output beam. For components with a substrate, the comparison includes losses at the back face. Thin lenses accept positive and negative focal lengths. A zero value restores the last valid setting, and opening a file with a zero focal length leaves the current bench intact.
*   **Intensity threshold** in **Scene settings → Ray tracing** controls both calculation and display. The default is **0.04%** (relative intensity 0.0004). Each ray or spectral sample at or above the threshold continues. Weaker paths stop and contribute nothing to downstream detectors. Set the threshold to **0** to trace all nonzero paths within the other tracing limits. The setting is saved with each setup. Older files use the default.
*   **Detectors** sum the relative intensities of all arriving paths and spectral samples without interference. Select a detector to see its **Transverse profile** in the Inspector. The map shows intensity on the detector face, normalized to its peak. Use **X cut** or **Y cut** for a slice through the peak, or **Full sensor** to check centering. Move the pointer over the plot to read coordinates and intensity. The numerical beam properties, wavelength, polarization and alignment describe the strongest individual arrival. In ray mode the source intensity is per ray and the plot represents each hit as a uniform disk at its configured radius.
*   **Spectrum** below the transverse profile plots relative intensity against wavelength in nm. Each line sums all detected arrivals at that wavelength. The line values add up to the detector's total relative intensity. Point at a line, tap it or focus the chart and use the arrow keys to read its wavelength, intensity and share of the total.
*   **Ray bundles** share up to 800 launches per source across wavelengths and directions. The Inspector flags sampled grids and shows the number of rays traced per wavelength and direction. A separate branch limit bounds repeated splitting. If the status bar reports a branch limit, detector totals can be incomplete.

The beam model is paraxial, so BeamBench is meant for learning, planning and quick checks rather than final optical design.

## How to Use

Open **Examples** in the top bar to try twelve editable setups. Each opens at **1× beam width** and includes a short experiment in the Inspector. Deselect components to see the guide again. Use **Save** to keep your version or **Undo** to step back through edits and return to your previous bench.

| Explore | Examples |
| --- | --- |
| Color and dispersion | Prism dispersion, diffraction orders, a double-pass grating compressor and an RGB dichroic combiner |
| Focusing and imaging | 3× beam expanders, a thick lens in two orientations, an off-axis spherical mirror and an inverting lens relay |
| Reflection and polarization | Total internal reflection in a right-angle prism, a variable beam splitter, a Faraday return path and three polarizers |

Try **Off-axis spherical mirror** and compare the transverse profiles at the two detectors. The narrow axis of the spot rotates by 90°. For **RGB dichroic combiner**, inspect the spectrum at **RGB out** to see all three lasers in one spot. The grating compressor illustrates how the wavelengths separate and recombine. BeamBench does not calculate pulse duration.

Gaussian beams have soft edges by default, and overlapping colors blend in the 3D view. Tinted optics let you follow the beam through the glass. Detectors have a transparent window and a solid gold rim. Bright colors can saturate, so use the detector’s **Spectrum** and **Transverse profile** to measure intensity.

For solid beams, turn off **Scene settings → Display → Blend overlapping beams**. Older files without this setting use the new default.

Under **Scene settings → Display → Origin axes**, choose **Show** or **Hide** to control the axes independently. The default **Follow grid** toggles the axes with the grid.

**Save** remembers the origin axes mode, beam blending, beam width scale, label size, the backdrop and whether the grid, labels and polarization markers are visible. Opening a file applies its backdrop without changing your browser’s preferred backdrop for future sessions.

Orbit the bench to see the highlight follow each mirror’s curvature. A matte back distinguishes the uncoated side of a spherical mirror. Lower **Reflectance** to see through a partially reflecting mirror. **Dichroic** mirrors have an iridescent tint. The tint is a visual cue only. The wavelength bands in the Inspector determine which beams reflect.

1.  **Open the [Live Demo](https://visuphy.org/BeamBench/beambench.html).**
2.  **Add Components:** Drag a component from the **Library** on the left onto the workspace, or click it to place it at the center of the view. The **Objects** tab lists everything on the table. **Custom Shape** opens a drawing editor first: draw any top-view outline (polygon, freehand or a preset such as a prism or wedge), with its corner angles shown, then set its thickness, refractive index (constant, a Sellmeier fit for catalogue glasses such as N-BK7, fused silica, CaF₂ or sapphire, custom Sellmeier coefficients, or n(λ) data loaded from a CSV/text file, so a broadband beam disperses) and surface: a fixed reflection/transmission ratio, or the Fresnel equations (reflection and transmission per face from the angle of incidence and the beam's s/p polarization, including total internal reflection and its phase shift). It is extruded into the scene, and the Inspector lists every face the beam meets with its angle, R and T. **Edit shape…** reopens the outline. Beam splitters, gratings, flat and dichroic mirrors, polarizers, waveplates and Faraday rotators can also get an optional **glass substrate** (thickness, index, optional back-face Fresnel reflection) so transmitted beams refract through a real plate.
3.  **Select & Modify:** Click any component in the scene (or in the Objects list) to select it. Ctrl+click adds to the selection.
4.  **Adjust Properties:**
    *   The handles follow the selected component. As you orbit, each arrow switches to the end of its axis closer to you.
    *   **Move** (`W`) along the component's local axes by dragging X, Y or Z. The dock shows positions in bench coordinates. Drag the center grip to slide along the XZ table. Start a center drag with Alt for XY or Ctrl for YZ.
    *   **Rotate** (`E`) by dragging along the Yaw or Tilt arc.
    *   **Resize** (`R`) with W for width, H for height, or the diagonal handle to keep the aspect ratio. Drag outward to enlarge or inward to shrink.
    *   Hold Shift while dragging for fine adjustments. Press Esc to cancel the drag. You can also type exact values in the transform dock at the bottom.
    *   Use the **Inspector** on the right to fine-tune its physical properties (e.g., focal length, reflectance, axis angle). Numeric fields accept arithmetic such as `50*2` or `pi/4`, step with ↑/↓, and can be scrubbed by dragging their label.
5.  **Analyze:** The Inspector's **Output beam** and **Polarization state** sections give a live readout of the beam just after the selected component. Sources offer a **Beam caustic** plot.
6.  **Tune the View:** The **Scene settings** tab and the view toolbar control ray-tracing limits, beam width, grid, labels, polarization markers, backdrop and camera.
7.  **Export a Figure:** **Export sketch** opens a top-view diagram of the setup with labeled components and beam direction arrows. Annotate it with pen, lines, arrows, boxes, text or images (shortcuts `V P L A D B T I`, Shift snaps angles, arrow keys nudge, `[` / `]` resize all text), then copy it to the clipboard or download it as SVG or PNG. Your annotations are kept when you change the scene and reopen the sketch.
8.  **Save Your Work:** Use **Open** and **Save** in the top bar (Ctrl+O / Ctrl+S). Press `?` for all keyboard shortcuts.

## Running Locally

BeamBench is a static web application with no build step. Because it uses ES modules, the files must be served by a local web server rather than opened directly.

1.  **Clone the repository:**
    ```sh
    git clone https://github.com/visuphy/BeamBench.git
    cd BeamBench
    ```

2.  **Start a local server**, for example with Python 3:
    ```sh
    python -m http.server
    ```

3.  **Open** `http://localhost:8000/beambench.html` in your browser.

## Author & License

*   **Original Author:** [Hussein-Tofaili](https://github.com/Hussein-Tofaili)
*   **Maintained by:** [VisuPhy](https://github.com/visuphy)

This project is licensed under the **GNU General Public License v3.0 or later**. See the `LICENSE` file for details.

## Contributing

Welcome, contributors! This web application is still in its beta phase, and we welcome your help in making it better.

*   **Found a bug or have a feature request?** Please [report it on our GitHub Issues page](https://github.com/visuphy/BeamBench/issues).
*   **Want to contribute code?** We are happy to review and accept pull requests. Feel free to fork the repository and submit your changes.

Your feedback and contributions are greatly appreciated.
