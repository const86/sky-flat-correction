# EdgeHD 9.25" with a Poseidon-M

EdgeHD 9.25" with 0.7x reducer (1645 mm), no dew shield; Player One Poseidon-M (6252 x 4176, 3.76 µm, 0.25 e⁻/DN in 16-bit DN); 3 nm S and O filters. Dark site, 35° N. December 2026, 5 min subs, dates in UTC.

| Filter, patch, date | Subs | Sky (DN) | Moon distance | Centre-corner | Uncertainty |
|---|---|---|---|---|---|
| O, N9, 12/23 | 28 | 60 → 27 | 97° | 1.03 ± 0.01% | 0.029% |
| S, N15, 12/24 | 15 | 16.7 | 102° | 1.10 ± 0.02% | 0.062% |
| S, N11, 12/27 | 17 | 6.9 | 78° | 0.97 ± 0.06% | |
| S, N9, 12/26 | 25 | 12.6 | 62° | 0.67 ± 0.03% | |
| S, N15, 12/26, Moon down | 5 | 1.2 | – | useless | |

![O and S](comparison.png)

*O on N9 (A) and S on N15 (B), from `tools/compare_maps.py`.*

## What it shows

- **S reads lower the closer the Moon was.** Stray moonlight in the unshielded telescope is the likely cause, not proven. That is where the 90° rule comes from.
- S patches differ from each other by 0.24–0.29% RMS, far more than the uncertainty predicts. The three pairs imply dark errors of 0.05, 0.02 and 0.21 DN, which disagree, so a dark error is not the explanation.
- O against S: difference 0.224% RMS, up to 1.00%, where 0.068% was predicted. Whole maps correlate 0.80; without the round part 0.15. Common to both: the round falloff, dark top-left and bottom-right corners, a steep left edge. The other lumps are errors of the single maps, about 0.15% each.
- So a real difference between O and S has **not** been shown. For now the average of O (N9) and S (N15) serves for both, and for H until it is measured.
- The O set in three rounds: range 2.15 / 2.35 / 2.35%, centre-corner 0.99 / 1.05 / 1.08%; all together 2.30%.

## Still to do

1. More S patches with the Moon beyond 90°, and a first H. A smaller centre-corner figure at a smaller Moon distance on the same patch would settle the stray-light question.
2. L, R, G, B on moonless nights. 5 min at the narrowband gain lets the 5 min darks be reused; the sky level is not measured yet.
3. Verify a corrected flat: calibrate the same subs with it, run again, expect a map near 1.
