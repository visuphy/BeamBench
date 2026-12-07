# BeamBench

[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)

BeamBench is an interactive, browser-based 3D sandbox for designing and simulating optical systems. It provides real-time visualization of Gaussian beam propagation and polarization effects, making it an ideal tool for students, educators, and researchers to prototype and understand complex optical setups.

### [🚀 Launch the Live Demo 🚀](https://visuphy.github.io/BeamBench/)

![BeamBench Screenshot](Screenshot.webp)

## Key Features

*   **Interactive 3D Workspace:** Drag, drop, and manipulate optical components with intuitive on-screen gizmos for translation, rotation, and scaling.
*   **Comprehensive Component Library:** Build your system with a wide range of elements:
    *   Gaussian Beam Sources (including broadband)
    *   Lenses and Mirrors (flat, curved, and dichroic)
    *   Polarizers and Waveplates (HWP, QWP, custom)
    *   Faraday Rotators
    *   Beam Splitters (polarizing and non-polarizing)
    *   Diffraction Gratings (reflective and transmissive)
    *   Detectors, Beam Blocks, and a 3-Point Measurement Tool.
*   **Accurate Physics Engine:** The simulation is built on a robust physics engine that models:
    *   **Gaussian Beam Propagation** using the ABCD matrix formalism.
    *   **Polarization Transformations** using Jones calculus.
*   **Real-Time Analytics:** Select any component to view detailed readouts of the output beam's intensity, waist size, radius of curvature, polarization state (Ψ and χ), and other key parameters.
*   **Broadband Source Simulation:** Model sources with a defined spectral bandwidth and observe chromatic effects like dispersion from gratings.
*   **Save & Load:** Save your entire optical setup to a JSON file and load it back anytime. Full undo/redo history is supported.
*   **Zero Installation:** Runs entirely in your browser using WebGL and Three.js. No installation or plugins are required.

## Core Principles

The simulation is built on two fundamental methods used in optical physics: the ABCD matrix formalism for Gaussian beams and Jones calculus for polarization.

#### ABCD Matrix Formalism
This powerful technique describes the propagation of a Gaussian beam through an optical system. The state of the beam is captured by the complex beam parameter $q$, which encodes the beam's spot size $w(z)$ and wavefront radius of curvature $R(z)$. Each optical element is represented by a 2x2 "ABCD" matrix. By multiplying these matrices, we can accurately trace the evolution of the beam's properties throughout the entire system.

#### Jones Calculus
To model polarization, BeamBench uses Jones calculus. The polarization state of light is represented by a 2-element Jones vector. Optical elements that affect polarization, such as polarizers and waveplates, are represented by 2x2 Jones matrices. Applying an element's matrix to an incoming beam's vector precisely calculates the output polarization state.

By combining these methods, BeamBench offers a physically accurate and quantitative simulation of complex optical phenomena directly in your browser.

## How to Use

1.  **Open the [Live Demo](https://visuphy.github.io/BeamBench/).**
2.  **Add Components:** Drag a component from the **Library** on the left onto the workspace, or click it to place it at the center of the view. The **Objects** tab lists everything on the table. **Custom Shape** opens a drawing editor first: draw any top-view outline (polygon, freehand or a preset such as a prism or wedge), with its corner angles shown, then set its thickness, refractive index (constant, a Sellmeier fit for catalogue glasses such as N-BK7, fused silica, CaF₂ or sapphire, custom Sellmeier coefficients, or n(λ) data loaded from a CSV/text file, so a broadband beam disperses) and surface: a fixed reflection/transmission ratio, or the Fresnel equations (reflection and transmission per face from the angle of incidence and the beam's s/p polarization, including total internal reflection and its phase shift). It is extruded into the scene, and the Inspector lists every face the beam meets with its angle, R and T. **Edit shape…** reopens the outline. Beam splitters, gratings, flat and dichroic mirrors, polarizers, waveplates and Faraday rotators can also get an optional **glass substrate** (thickness, index, optional back-face Fresnel reflection) so transmitted beams refract through a real plate.
3.  **Select & Modify:** Click any component in the scene (or in the Objects list) to select it. Ctrl+click adds to the selection.
4.  **Adjust Properties:**
    *   Use the on-screen gizmos and the **transform dock** at the bottom (Move `W`, Rotate `E`, Resize `R`) to position the selected component, or type exact values.
    *   Use the **Inspector** on the right to fine-tune its physical properties (e.g., focal length, reflectance, axis angle). Numeric fields accept arithmetic such as `50*2` or `pi/4`, step with ↑/↓, and can be scrubbed by dragging their label.
5.  **Analyze:** The Inspector's **Output beam** and **Polarization state** sections give a live readout of the beam just after the selected component. Sources offer a **Beam caustic** plot.
6.  **Tune the View:** The **Scene settings** tab and the view toolbar control ray-tracing limits, beam width, grid, labels, polarization markers, backdrop and camera.
7.  **Export a Figure:** **Export sketch** opens a top-view diagram of the setup with labeled components and beam direction arrows. Annotate it with pen, lines, arrows, boxes, text or images (shortcuts `V P L A D B T I`, Shift snaps angles, arrow keys nudge, `[` / `]` resize all text), then copy it to the clipboard or download it as SVG or PNG. Your annotations are kept when you change the scene and reopen the sketch.
8.  **Save Your Work:** Use **Open** and **Save** in the top bar (Ctrl+O / Ctrl+S). Press `?` for all keyboard shortcuts.

## Running Locally

BeamBench is a static web application and does not require a complex build process. However, due to browser security policies regarding ES Modules (`import`/`export`), you must serve the files from a local web server.

1.  **Clone the repository:**
    ```sh
    git clone https://github.com/visuphy/BeamBench.git
    cd BeamBench
    ```

2.  **Start a local server:** A simple one-liner using Python is sufficient.
    *   If you have Python 3:
        ```sh
        python -m http.server
        ```
    *   If you have Python 2:
        ```sh
        python -m SimpleHTTPServer
        ```

3.  **Open in your browser:** Navigate to `http://localhost:8000` (or the address provided by your server).

## Author & License

*   **Original Author:** [Hussein-Tofaili](https://github.com/Hussein-Tofaili)
*   **Maintained by:** [VisuPhy](https://github.com/visuphy)

This project is licensed under the **GNU General Public License v3.0 or later**. See the `LICENSE` file for details.

## Contributing

Welcome, contributors! This web application is still in its beta phase, and we welcome your help in making it better.

*   **Found a bug or have a feature request?** Please [report it on our GitHub Issues page](https://github.com/visuphy/BeamBench/issues).
*   **Want to contribute code?** We are happy to review and accept pull requests. Feel free to fork the repository and submit your changes.

Your feedback and contributions are greatly appreciated