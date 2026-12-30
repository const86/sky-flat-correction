# Schedule for Ekos

`nf_schedule.py` writes an Ekos scheduler file that shoots a [patch](../README.md#choosing-a-patch) at ten offsets, one sub each in turn. It needs only Python 3 and works as a single file: copy it to the computer that runs Ekos.

## Use

You need a sequence file, by default `camera/NF.esq` in the folder you run the script from, with:

- **one** light frame of the filter you want,
- the target name (`%t`) in the file name, for example `/%F/%t_%F_%e_%D`,
- refocusing by time or temperature if you like; HFR refocusing off, since the field changes every sub.

Settings are at the top of the script: focal length, camera, camera angle, altitude, Moon, focusing. **Set them for your rig.**

```
cd ~/Ekos
python3 nf_schedule.py N9 > N9.esl          # one patch
python3 nf_schedule.py N3 N4 > tonight.esl  # two; the next starts when the first gets too low
```

Load the file in the Ekos scheduler and let it run for at least 10 subs. Each patch becomes ten targets (`NF-N9-1` … `NF-N9-10`) that take turns until you stop them or the night ends. The schedule has no date and works on any night.

- Keep **Remember job progress** and **Use greedy scheduling** on (both are by default). The targets take turns by counting files on disk, so moving files away during the night upsets the order.
- A target shown as "aborted" just means that the next one had its turn.
- If one position keeps failing to plate-solve, the others carry on, but Ekos retries it after every sub and loses time. Delete that target from the list, or raise `RETRY_DELAY` to 900.
- `MOON_DISTANCE` counts even when the Moon is below the horizon. Set it to 0 on moonless nights if it gets in the way.

## How Ekos behaves

Read from the KStars source, commit `55a0bd645d3fd01e00a974dc0f2f72599e9ba057` (22 December 2026), mainly `kstars/ekos/scheduler/greedyscheduler.cpp`, `schedulerprocess.cpp` and `schedulerutils.cpp`. Re-check after major updates.

- Members of a group take turns by **number of completed iterations, counted from files on disk**.
- Progress is keyed on the output path. Targets with the same name and sequence would share one count and never rotate; hence the index in the name and `%t` in the file name.
- Every switch marks the target left behind as *aborted*, and the retry delay then applies to it. The delay must be **shorter than a round** (about an hour at 5 min per sub, 20 min at 1 min).
- With `RETRY_DELAY = 300`, a position that always fails is retried after every good sub, up to half the time. 900 makes it every fourth.
- A looping group blocks later rows while its constraints hold. So the first patch has priority and the next one starts when it drops out.
- `<PositionAngle>-181</PositionAngle>` means "not set". Leaving the tag out means PA 0 and would rotate.
- RA is in hours, J2000. A missing `MinimumAltitude` means 0°.
- The *Focus* step runs at every switch to that target. The refocus rules inside the sequence (time, temperature) work without the step; the timer survives target switches. An "Autofocus aborted" message at a switch is normal. The temperature rule needs one earlier autofocus.
- Relative sequence paths are not resolved, so the script writes the full path.
- The scheduler's open dialog lists only `.esl` files.
- Alignment to about 1′ is enough: the solver uses the actual positions.

## Test

`python3 ekos/test_nf_schedule.py`, from the repository. It checks the file, the projection at three camera angles, the order and the rotation, and that the script's patches and offsets match `planner/patches.json`. The rotation test repeats the logic of KStars; it does not run Ekos.
