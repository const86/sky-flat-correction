# Notes for contributors and agents

[README.md](README.md) is the user guide, [docs/design.md](docs/design.md) the reasoning and the evidence. Read both before changing the solver or the advice.

## Files

| Path | What it is |
|---|---|
| `pixinsight/SkyFlatCorrection.js` | the PixInsight script: solver, image layer and dialog. Source of truth, not generated |
| `planner/patches.json` | the patches and the offset pattern. Source of truth for everything else |
| `planner/build_planner.py`, `verify_planner.py`, `build_chart.py` | regenerate and check the workbook, chart and CSV |
| `planner/night_flat_planner.xlsx`, `night_flat_patches.csv`, `.png` | generated |
| `planner/moon_windows.py` | hours with the Moon up and far enough away, per patch and night |
| `ekos/` | everything specific to Ekos/KStars: schedule generator, its guide and its test |
| `tools/compare_maps.py` | splits two saved maps into shapes and correlates the rest |
| `tests/` | solver and dialog tests; `lib.js` loads the solver out of the script and builds synthetic subs |
| `simulations/` | the studies behind the advice |
| `examples/` | measured results, one folder per rig |

## Rules

- **Keep the parts separate.** `pixinsight/` and `planner/` know nothing about capture software. What concerns one capture program stays in its own folder, and nothing outside imports from it.
- **Self-contained scripts.** The PixInsight script and `nf_schedule.py` are one file each, without shared libraries; `nf_schedule.py` uses the standard library only. It therefore holds copies of the patches and offsets, and its test compares them with `patches.json`.
- **No fallbacks** for missing PixInsight features. Assume the current version has what it normally has.
- **Settings at the top**, few and commented. No wrapper function around the script.
- Modern PJSR: V8 engine, `class`, no `#include`, no deprecated calls. References in the header. Raise `VERSION` with every release.
- **Never modify the user's files**, such as Ekos sequences. The schedule goes to stdout.
- Prefer removing a confusing warning to explaining it. Only warn about something the user can act on.
- State what is measured, what is simulated and what is guessed.
- Rig-specific results and advice go to `examples/`. General advice is given by field of view, aperture and electrons, not by product. No exact site locations.
- No third-party code.

## Tests

`tests/run_all.sh`: about 2 minutes, Node 18+ and Python 3.9+, no packages. The three tests run side by side.

| Test | Covers |
|---|---|
| `tests/test_solver.js` | recovery of a known map under drift, falling foreground, transparency loss, meridian flip, distortion, wide field, 5 offsets; run and patch splitting; warnings; jackknife size; flagging of uneven subs; signs in the comparison text |
| `tests/test_dialog.js` (`-v` for the log) | the whole dialog with stand-ins for PixInsight classes: run, split, compare, images, abort and rerun, bad files, patches, bin change, reset |
| `ekos/test_nf_schedule.py` | patches and offsets, XML, limits, that the sequence file is untouched, projection at three camera angles, night order, rotation, retry delay, a failing target |

`tests/lib.js` cuts the script at `class SkyFlatDialog` and exports functions by name. Keep that boundary, or update the loader.

The stand-ins accept whatever the script does, so **a green dialog test does not prove that the PixInsight API is used correctly**, and the layout is not checked. The rotation test repeats KStars logic; it is not KStars. Changes to either need a run in the real program.

The planner scripts and tools need `numpy`, `astropy`, `matplotlib`, `scipy`, `xlsxwriter`, `openpyxl`. Simulations: `node simulations/<name>.js`, one to three minutes each; `clouds.js` takes six, or one with its cases side by side.
