# Gaussian beam checks

Save any setup you want to keep. In BeamBench, choose **Open** (Ctrl+O) and load one JSON file at a time. Press **Shift+F** to frame the scene, then **T** for a top view. Use **Objects** to select a source or detector by name when labels overlap.

Each setup uses a 530 nm beam and glass with refractive index 1.5. The drawing magnifies beam widths by 4×. The Inspector and Beam caustic show physical 1/e² radii in µm.

| Setup | What to select | Before the fix | Corrected reading |
| --- | --- | --- | --- |
| [01 · Source inside glass](01-source-inside-glass.json) | **Exit check** detector | 229.869 µm | 261.108 µm |
| [02 · Touching blocks](02-touching-blocks.json) | **Pair output** and **Single output** detectors | 245.239 and 259.487 µm | Both 259.488 µm |
| [03 · Tilted plate](03-tilted-plate.json) | **Inside** detector | 216.799 µm on both axes | Tangential 270.152 µm and sagittal 216.799 µm |
| [04 · Waist and Rayleigh range](04-waist-and-rayleigh.json) | **Set waist** and **Set range** sources | The first displayed 237.101 mm and the second displayed 244.949 µm | Both show a 200 µm waist and a 355.652 mm Rayleigh range |

The files contain the optical geometry and inputs. The table records measurements from the two versions of the simulator. Opening a file in the corrected version shows the corrected result.

## What to look for

1. The source starts halfway through a 6 mm block. Select **6 mm** and check that its only recorded encounter is an exit.
2. The two 6 mm blocks touch. Their shared face has no index change, so the pair should behave like the single 12 mm block.
3. Select **45 deg test** and open **Beam caustic**. At the entrance, the tangential radius changes from 216.255 to 269.718 µm. The sagittal radius stays at 216.255 µm. The detector sits farther inside the plate, where the beam has spread slightly.
4. Both sources sit inside flat-faced thick lenses. One source was configured by waist, the other by Rayleigh range. Both detectors should read 261.108 µm. The original discrepancy was in the source controls.
