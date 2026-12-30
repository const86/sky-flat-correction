# Design notes

Everything needed to change this project without redoing the work behind it. [README.md](../README.md) is the user guide; read it first. "DN" is 16-bit, at 0.25 e⁻/DN unless noted.

Contents: 1 Problem · 2 Solver · 3 PixInsight script · 4 Patches, offsets and planner · 5 Evidence from simulations · 6 Conclusions that were wrong at first · 7 Rejected ideas

Ekos is covered in [ekos/README.md](../ekos/README.md), measured results in [examples](../examples/edgehd925-poseidon).

## 1. Problem

After normal calibration of deep-sky images, a large-scale, roughly round residual remained, apparently different per filter. Panel flats, bias/dark behaviour, amplifier modes, USB, heater and fan settings were examined and did not explain it. The remaining cause is that flat light and sky light do not take the same path (reflections, stray light).

Approach: self-calibration on night-sky subs at several offsets (Kuhn, Lin & Loranz 1991, "KLL"). The solution separates a map fixed to the sensor (error of the master flat) from maps fixed to the sky. The sensor map is multiplied into the master flat.

Sign: subs are calibrated with master flat `F`; if the solver finds that they still contain a factor `G`, the true flat is `F * G`.

## 2. Solver

`solve(P, opt, log, checkAbort)`, pure JavaScript, no PixInsight calls.

### Model

Frame `i` in run `r`, binned sensor cell `k`:

```
f_ik = G_k * [ L_i + (a_r + tau_i b_r + tau_i^2 c_r) . x_k + S(X_ik) + (q_i - 1) C(X_ik) ]
```

| Symbol | Meaning | Held by |
|---|---|---|
| `G_k` | sensor map; solved as `g = ln G` | curvature smoothness; mean and plane pinned to 0 |
| `L_i` | foreground level of each frame (airglow, glow, moonlight) | free |
| `a_r`, `b_r`, `c_r` | gradient of each run and its drift; `tau` runs −1..1 over the run. Number of drift terms = `driftOrder` | prior `gradPrior` toward 0 |
| `S(X)` | celestial sky on a tangent-plane grid per patch, bilinear | gradient smoothness `smoothSky` |
| `q_i` | transparency | prior `transpPrior` toward 1; mean exactly 1 |
| `C` | `S` of the previous pass without its plane | |
| `X_ik` | sky position of the cell, from the frame's own plate solution | known |

Why it looks like this:

- **The foreground adds, transparency scales.** A purely multiplicative model fails when the Moon rises or sets, because the contrast of the fixed sky changes.
- **Gradients per run, not per frame.** A free gradient in every frame, combined with the offsets, can imitate a bowl in `G`. This is the central degeneracy of the method. For the same reason `C` has no plane, and runs with 1–2 frames need the gradient prior.
- **The plane of `G` cannot be determined** from shifted frames, rotated ones (meridian flip) included in practice. It is removed.
- **The mean of `g` must be pinned**, otherwise the sky smoothness shrinks the contrast of `S` to zero.

### Steps

1. `prepare()` groups frames into fields (centres linked when closer than `fieldSepFov` field widths, connected components, so file order is irrelevant), projects every cell centre onto the field's tangent plane, and splits runs at a gap over `runGapMin`, a change of field, or a meridian flip. It throws on a mirrored solution. It warns about runs under 3 frames, and when pointing order follows time (regression R² > 0.8).
2. First pass: log model (linear without a starting guess), LSQR with column scaling. Stops when the residual improves by less than 1e-5 in 25 iterations.
3. `robustPasses` passes: relinearise the additive model, set weights, solve again. Weights combine frame noise, Huber (`robustK`) and rejection (`clip`).
4. Frame noise comes from differences of neighbouring cells, not from residuals: residuals would favour frames that overlap little with the others.
5. Output: `G` with the plane removed, sky maps, and per frame level, transparency, residual RMS and noise.

`smoothSensor` is scaled by `(w/97)^2`, so it means the same at any bin size.

`jackknife()`: delete-a-group over frames in time order, interleaved. Gives the uncertainty map and the uncertainty of the bowl. **It cannot see errors common to all subs**, in particular errors of one patch.

### Defaults

`split 0, parts 3, driftOrder 1, jackknife 5, bin 64, binClip 4, smoothSensor 10, smoothSky 0.3, clip 5, robustK 1.5, robustPasses 3, iterations 3000, transpPrior 0.5, gradPrior 3, runGapMin 90, fieldSepFov 1.0`; outputs: correction, binned and uncertainty on, sky map and superflat off.

### Derived figures

- **Excess** = residual RMS / the frame's own cell noise, computed per frame within the joint solve. Usually below 1, because the fit absorbs part of the noise. Note "uneven sky?" above 1.05.
- **Transparency** is relative to the subs solved together and is only a rough number in empty patches. A warning on it was removed: unchecking the flagged subs shifted the average and flagged the next ones.
- **Centre-corner (bowl)** = mean `ln G` where r² < 0.09 minus mean where r² > 0.72, in percent; r = 1 at the corner.
- **Additive error estimate** in Compare: `e = Δbowl / (100 (1/L_a − 1/L_b))` DN, signed. Shown only if the levels differ by more than 10% and the change exceeds 2 sigma. A genuine dark or bias error must give the same value, sign included, for every pair of results.

## 3. PixInsight script

`main()` loop: `dialog.execute()` returns, work runs with the dialog hidden, then the same dialog object is executed again. This is what makes the console and its Pause/Abort button usable. Results and loaded subs live in the dialog and are lost on Close.

- **Abort:** `console.abortRequested` stays set after an abort. `console.resetStatus()` clears it; without that the next run stops at once.
- **Loading** (`loadFrame`): needs `DATE-OBS` and an astrometric solution; removes `PEDESTAL`; uses `imageToCelestial` per cell centre, so spline solutions count in full. Subs are cached by path until `bin` or `binClip` changes.
- **Binning** (`binClipped`): 4-sigma clipped mean starting from median and MAD. A median is biased for skewed low-count noise, and by different amounts at the corners, which creates a false bowl.
- **Outputs:** `flat_correction_rN`, `flat_correction_bin_rN`, `flat_correction_error_rN`, `sky_map_rN[_patch]`, `plain_superflat_rN`, `difference_rA_rB` (0.5 = equal). Maps are scaled to maximum 1. The full-size map is bilinear, extrapolated at the edges.
- Settings are stored under `SkyFlatCorrection/parameters`.
- Console text is HTML: use `<br>`. `<br/>` is ignored there but fine in labels; `compare()` converts it.
- Errors: unsolved sub, no `DATE-OBS`, different image sizes, fewer than 4 subs in a group, mirrored solution. Warnings: short run, pointing order follows time, "uneven sky?".

Change the solver only with `tests/test_solver.js` green, and compare a real run before and after.

## 4. Patches, offsets and planner

Candidates on a grid over Dec +14 to +62, |b| > 20°, were scored on: bright stars in and near the field, listed nebulae and large galaxies, dust level and unevenness (SFD 1998), and Hα (Finkbeiner 2003). Star and object lists came from the d3-celestial package. They were then spread over the year. Nobody has checked the fields on photographs. Hα was read off an image, so it is approximate; the star list is complete to about mag 7.5.

Grades: **A** Hα ≤ 0.6 R and E(B−V) ≤ 0.022; **B** ≤ 1.2 R and ≤ 0.06; **C** the rest.
A = N7–N12, W5–W10. B = N1–N6, N13, W1–W4, W11. C = N14, N15, W12, W13.

The workbook computes everything with formulas (low-precision Sun and Moon). Longitude is taken as the middle of the time zone, which moves the clock times by up to about half an hour and changes nothing else. Against astropy with the same longitude: dusk and dawn within about 2 minutes, altitudes within 0.4°, Moon distance within about 1°. It has not been opened in Google Sheets.

To rebuild: `build_planner.py`, then **recalculate the file** (open and save in LibreOffice or Excel; `xlsxwriter` stores no results; headless LibreOffice must be set to always recalculate on load, or it does only a part), then `verify_planner.py` on it.

### Offsets

Fractions of sensor width and height, in shooting order, stored in `planner/patches.json`:

```
(0,0) (-.24,.28) (.33,.10) (-.28,-.22) (-.10,.33) (.22,-.30) (-.33,-.10) (.04,-.03) (.10,-.33) (.30,.22)
```

Up to a third of the field, no regular grid, and an order that is uncorrelated with time: a raster order cannot be told from a drifting gradient. A mirrored or 180° rotated pattern works equally well, so a wrong camera angle by 180° does not matter. With field `W, H` in radians and the image top at position angle θ:

```
xi  = -cosθ fx W - sinθ fy H        eta = sinθ fx W - cosθ fy H        then inverse gnomonic
```

## 5. Evidence from simulations

Run with `node simulations/<name>.js`. Numbers are map errors in percent.

The flat error in them is synthetic: about 2.3% from darkest to brightest, like the measured ones, but rounder: its bowl is 2.3% where the measured ones have about 1%.

**`altitude.js`**: peak-to-peak error, one round of 10 x 5 min, by lowest altitude reached, at 35° N:

| Focal length, sky | 49° | 39° | 29° | 19° |
|---|---|---|---|---|
| 1645 mm, dark | 0.02 | 0.03 | 0.03 | 0.03 |
| 1645 mm, city | 0.02 | 0.03 | 0.05 | 0.09 |
| 1645 mm, toward the glow | 0.03 | 0.05 | 0.11 | 0.27 |
| 250 mm, dark | 0.04 | 0.04 | 0.07 | 0.14 |
| 250 mm, city | 0.06 | 0.10 | 0.22 | 0.81 |
| 250 mm, toward the glow | 0.10 | 0.22 | 0.98 | 4.3 |

**`moon.js`**: the gradient of moonlight in the sky is fitted away: error 0.02–0.07% from 40° to 90°, no trend with distance. Moonlight supplies over 90% of the dark-site sky near full Moon. Distance matters only for **light entering the telescope**, which is not simulated. A shield shades the front glass fully beyond `atan((shield inner diameter + aperture) / 2 / depth)`: 50° for a 203 mm aperture with an 18 cm shield, 52–58° for 51 mm with 4–5 cm at 75 mm inner diameter. Without a shield the limit is 90°.

**`clouds.js`**: RMS error when every sub has a random gradient and curvature (5 trials, so the figures scatter by up to 30%):

| Per-sub unevenness (tilt, bend) | 10 subs | 20 subs |
|---|---|---|
| none | 0.03 | 0.02 |
| 0.5%, 0.1% | 0.11 | 0.08 |
| 1%, 0.2% | 0.22 | 0.16 |
| 2%, 0.5% | 0.45 | 0.34 |
| 5%, 1.5% | 1.1 | 1.0 |
| 5%, 1.5% in a fifth of the subs | 0.19 | 0.10 |

**`excess.js`**: good subs 0.5–0.94; subs with a 1% tilt 1.03–1.30, with 2% 1.4–2.0. A 0.5% tilt (0.85–1.00) is not reliably caught. Basis of the 1.05 limit.

**`faint_subs.js`**: true bowl 2.30%. Subs of 1.2–2 DN (0.3–0.5 e⁻) alone: error 0.31% with a perfect dark, 0.98% (bowl 5.3%) with a 0.07 DN dark error. Added to 18 good subs they raise the error from 0.05 to 0.10%. So leave them out.

**Earlier studies, scripts not kept:**

- Exact per-cell astrometry against an affine fit, 2% distortion: 0.0025% against 0.0079%. A linear plate solution is good enough; registering or distortion-correcting the subs is not needed.
- Projecting before binning, a finer sky grid, or area weighting: at most 0.016% better for 3–5 times the work. Left out.
- Binning error about 0.001%.
- Seeing, 4″ of defocus, 10″ trails: no effect while the sub plate-solves.

## 6. Conclusions that were wrong at first

These come from the [first measurements](../examples/edgehd925-poseidon). Do not bring them back without new evidence:

- "0.07 DN dark error in O", from the trend over the three rounds. Not supported by other pairs.
- "N9 is an odd patch" and "N11 is the cleanest". The Moon distance explains the pattern better.
- "60° from the Moon is fine everywhere". Only with a shield.
- "Shoot S and H in dark nights". The sky is then too faint in 3 nm at a dark site.
- "LRGB at gain 0, 30 s". Gives 1–2 DN in R, G, B. Longer subs at a higher gain are needed.

## 7. Rejected ideas

- **Star removal** before solving: clipping already handles stars, and the removal may leave its own large-scale traces.
- **Registering subs**: destroys the sensor frame, which is what is measured.
- **Local Normalization scale maps, MMT or other smoothing of one residual image**: cannot separate sky from flat. Star halos and real structure go into the flat.
- **Plain superflat** (average of the subs): keeps sky structure. Available as an output, for comparison only.
- **Median binning**: biased, see section 3.
- **Free gradient per frame**: degenerate with the bowl, see section 2.
- **A 3x3 raster of offsets**: order follows time, and the regular spacing leaves patterns.
- **A separate PixInsight script for targets**: positions belong to the planner and to the capture software.
