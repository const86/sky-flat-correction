# Sky flat correction

Measures the large-scale error of a master flat from ordinary sub-exposures of the night sky, and removes it.

| Folder | What it is |
|---|---|
| [`pixinsight/`](pixinsight) | PixInsight script that turns sky subs into a correction for the master flat |
| [`planner/`](planner) | which sky patch is up tonight, and for how long; coordinates of the positions to shoot |
| [`ekos/`](ekos) | makes a schedule for Ekos/KStars that shoots the subs |
| [`examples/`](examples/edgehd925-poseidon) | measured results from a real rig |

The internals, evidence and design decisions are in [docs/design.md](docs/design.md).

## Why

A panel or twilight flat does not light the telescope the way the night sky does. Reflections and stray light differ, so the flat is slightly wrong: by about 1% between centre and corners and 2% overall in the example below, and possibly by a different amount for each filter. That is invisible in one sub, but it is as large as the faint nebulosity and dust you are after, and gradient removal cannot tell the two apart.

The night sky itself is the right light source. The trouble is that the sky is not even: it has gradients, stars and faint structure.

The way out is to shoot the same area at several offsets. What moves with the stars is **sky**. What stays put on the sensor is **flat error**. With about ten offsets the two can be separated, and the changing gradient of the night along with them. The method comes from solar astronomy (Kuhn, Lin & Loranz 1991).

![Two measured corrections](examples/edgehd925-poseidon/comparison.png)

*Real corrections from [one rig](examples/edgehd925-poseidon): O (A) and S (B), on different patches. Both show the same bright centre and dark corners. The smaller lumps do not agree, so they are measurement error.*

One thing cannot be measured this way: a plain **tilt** across the frame. It looks exactly like a sky gradient. It is left out of the correction, and ordinary gradient removal deals with it.

## Quick start

1. Open `planner/night_flat_planner.xlsx`, enter the date, your latitude and time zone, and pick a patch marked OK.
2. Shoot at least 10 subs at the offsets given on the *KLL positions* tab, in that order. With Ekos, [`nf_schedule.py`](ekos) does this for you.
3. Calibrate the subs with the usual darks and **the master flat you want to fix**. Plate-solve them. Do **not** register them.
4. In PixInsight run *Script > Utilities > SkyFlatCorrection*, add the subs, press **Run**, then **Create images**.
5. Multiply the correction into the master flat with PixelMath, and save the result as a new master flat:

   ```
   master_flat * flat_correction_r1
   ```

6. Calibrate your lights with the new flat.

## Shooting the subs

Any capture software will do. The script only needs calibrated, plate-solved subs with `DATE-OBS`.

### What to shoot

- **10 subs of 5 minutes** make one round. Two rounds are better. One filter per solve.
- **One sub per position, then on to the next.** The order looks random on purpose: moving steadily across the patch could not be told apart from a changing gradient.
- **Two patches with one round each beat one patch with two rounds.** Every patch has its own small error, and more subs of the same patch do not reduce it.
- Aim for a sky of at least **1.3–2 e⁻ per pixel** above the dark. The script shows the sky in 16-bit DN: multiply by your gain in e⁻/DN. At 0.25 e⁻/DN that is 5–8 DN. Much fainter subs make the result worse, even mixed with good ones.
- Clear sky matters. Seeing, focus and guiding do not, as long as the subs plate-solve. Throw away subs with dew or frost.

### Which filter when

| Filter | Dark site | City |
|---|---|---|
| L, R, G, B | Moonless nights | Moonless nights |
| S, H, O (3 nm) | Moon **up**, but far from the patch. Without it there is almost no light to measure. | The city lights the sky, so the Moon should not be needed. Not tried yet. |

Keep the Moon more than **90°** away if the telescope has no dew shield: nearer than that, moonlight falls on the front glass. With a shield, 60° is usually fine. The front glass is fully shaded beyond `atan((shield inner diameter + aperture) / 2 / shield depth)`.

`python3 planner/moon_windows.py` lists the hours in the coming month with the Moon up and far enough away. Set your latitude and time zone at its top.

### How low

| Field of view | Dark site | City, away from the glow |
|---|---|---|
| about 1° | 35° | 45° |
| 3–6° | 40° | 50° |

These come from simulations. Higher is always safe; the planner starts at 60°.

### Choosing a patch

There are 15 narrow patches (`N1`–`N15`, for fields up to about 1.25° in diagonal) and 13 wide ones (`W1`–`W13`, up to about 6.5°). They are areas without bright stars, dust or nebulae. Grades: **A** suits everything, **B** is good, **C** is for O and broadband rather than H and S.

In the planner, change only the yellow cells, and put your own rig on the *Rigs* tab. Its times are winter time for the middle of your time zone, so expect up to about half an hour of difference, and add an hour in summer time.

![When each patch is up](planner/night_flat_patches.png)

## Using the PixInsight script

**Install once:** *Script > Feature Scripts > Add*, choose the `pixinsight` folder. It then appears under *Script > Utilities*. Needs PixInsight 1.9.6 or later.

**Run.** Add the subs and press Run. The window hides while it works, and progress appears in the process console; Pause/Abort there stops it. The defaults are fine.

**Check the subs.** The one column to watch is **Excess**: how badly a sub fits, compared with its own noise. Below 1 is normal. Above 1.05 the sub gets the note "uneven sky?", usually from cloud. *Uncheck noted* and Run again. An even loss of transparency does no harm, so ignore that column.

**Check the result.**

| Column | Meaning | Good |
|---|---|---|
| Range | darkest to brightest part of the correction | whatever it is; about 2% in the example |
| Centre-corner | how much brighter the centre is | the same between results, within the ± |
| Uncertainty | typical error from noise and sky changes | below about 0.05% |

The uncertainty is optimistic: it cannot see an error that all subs of one patch share. Between patches, expect 0.2–0.3% difference.

**Test it.** Set *Groups* to *By time* or *By patch* and Run. You get one result per group. Select two and press **Compare**. If they agree, the correction is real.

**Create images.** *Correction* is the full-size map to use. The rest is for checking.

**Combine several patches.** Either solve them together, or average their corrections in PixelMath:

```
(flat_correction_r1 + flat_correction_r2) / 2
```

## Good to know

- A correction belongs to **one master flat**. Make a new one when you make a new flat, or when the optics, spacing or camera angle change.
- To check a corrected flat, calibrate the same subs with it and run again. The new correction should be close to nothing.
- Don't remove the stars first. The script ignores them, and star removal could leave traces of its own.
- Don't use a sub's own target data (nebulae, galaxies filling the frame) unless you have no choice. Empty patches work best.
- The correction is smooth. It fixes broad errors, not dust spots. Those are the ordinary flat's job.

## Limits

- The patches lie between Dec +14° and +62°, so they suit the northern hemisphere. Elsewhere, pick an empty field yourself; the script does not care.
- Measured so far with [one telescope and a mono camera](examples/edgehd925-poseidon). A corrected flat has not been verified on the sky yet.
- Whether the correction really differs between filters is still open.

## License

Copyright (C) 2026 Konstantin Baranov. [GPL-3.0-or-later](LICENSE).
