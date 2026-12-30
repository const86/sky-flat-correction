#!/usr/bin/env python3
"""Checks nf_schedule.py: patches and offsets against planner/patches.json, XML, limits, positions, order, and that the targets take turns.

The rotation test repeats the logic of KStars' GreedyScheduler::selectNextJob (commit 55a0bd64,
December 2026) for one group; it does not run Ekos. Standard library only.
"""
import contextlib, datetime, importlib.util, io, json, math, os, re, sys, tempfile
import xml.etree.ElementTree as ET

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
spec = importlib.util.spec_from_file_location("nf", os.path.join(ROOT, "ekos", "nf_schedule.py"))
nf = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(nf)


def run(*patches):
    out, err, argv, cwd = io.StringIO(), io.StringIO(), sys.argv, os.getcwd()
    with tempfile.TemporaryDirectory() as d:
        os.mkdir(os.path.join(d, "camera"))
        seq = os.path.join(os.path.realpath(d), "camera", "NF.esq")
        open(seq, "w").write("untouched")
        os.chdir(d)
        try:
            sys.argv = ["nf_schedule.py", *patches]
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                nf.main()
            assert open(seq).read() == "untouched" and os.listdir(d) == ["camera"], "only stdout is written"
        finally:
            sys.argv = argv
            os.chdir(cwd)
    return ET.fromstring(out.getvalue()), seq


with open(os.path.join(ROOT, "planner", "patches.json")) as f:
    data = json.load(f)
assert nf.PATCHES == {p["id"]: (*(g(x) for g, x in zip((int, float), p["ra"].split())), p["dec"]) for p in data["patches"]}, "same patches"
assert nf.PATTERN == [tuple(o) for o in data["offsets"]], "same offsets, same order"

root, seq = run("n4", "N3")
jobs = root.findall("Job")
text = lambda j, tag: j.find(tag).text
assert len(jobs) == 20 and {text(j, "Sequence") for j in jobs} == {seq}
assert {text(j, "Group") for j in jobs} == {"NF-N3", "NF-N4"} and len({text(j, "Name") for j in jobs}) == 20
for j in jobs:
    limits = {c.text: c.get("value") for c in j.find("Constraints")}
    assert limits["MinimumAltitude"] == str(nf.MIN_ALTITUDE) and "EnforceTwilight" in limits and "EnforceArtificialHorizon" in limits
    assert text(j, "PositionAngle") == "-181" and j.find("CompletionCondition/Condition").text == "Loop"
    assert ("Focus" in [s.text for s in j.find("Steps")]) == (int(text(j, "Name").split("-")[-1]) in nf.FOCUS_AT)
assert root.find("ErrorHandlingStrategy/delay").text == str(nf.RETRY_DELAY)
for bad in (["Z9"], []):
    try:
        run(*bad)
        raise AssertionError("must stop on " + repr(bad))
    except SystemExit:
        pass

# positions: project the target back onto the tangent plane of the patch and compare with the pattern
for angle in (0, 30, 181):
    nf.POSITION_ANGLE = angle
    for p, (h, m, dec) in nf.PATCHES.items():
        for fx, fy in nf.PATTERN:
            ra, de = (math.radians(x) for x in (lambda q: (q[0] * 15, q[1]))(nf.pointing(p, fx, fy)))
            a0, d0 = math.radians((h + m / 60) * 15), math.radians(dec)
            q = math.sin(d0) * math.sin(de) + math.cos(d0) * math.cos(de) * math.cos(ra - a0)
            xi, eta = math.cos(de) * math.sin(ra - a0) / q, (math.cos(d0) * math.sin(de) - math.sin(d0) * math.cos(de) * math.cos(ra - a0)) / q
            t = math.radians(angle)            # image top at position angle t, right edge at t - 90 deg
            right, up = -math.cos(t) * xi + math.sin(t) * eta, math.sin(t) * xi + math.cos(t) * eta
            fw, fh = (n * nf.PIXEL_SIZE / 1000 / nf.FOCAL_LENGTH for n in nf.SENSOR)
            assert abs(right - fx * fw) < 1e-9 and abs(up + fy * fh) < 1e-9, (p, fx, fy, angle)
nf.POSITION_ANGLE = 0


class April(datetime.date):
    @classmethod
    def today(cls):
        return cls(2027, 4, 15)


nf.datetime.date, keep = April, nf.datetime.date
assert sorted(["N12", "N4", "N14", "N8", "N7"], key=nf.night_order) == ["N4", "N7", "N8", "N12", "N14"], "evening to morning"
nf.datetime.date = keep


def rotation(n, cycle, delay, failing=None):
    """Position numbers in the order Ekos would shoot them; negative = failed attempt."""
    done, ready, now, t, log = [0] * 10, [0] * 10, None, 0, []
    ok = lambda i: i == now or ready[i] <= t + 30
    for _ in range(n):
        pick = next(i for i in range(10) if ok(i))
        for i in range(pick + 1, 10):
            if done[i] < done[pick] and ok(i):
                pick = i
        if now is not None and pick != now:    # the target left behind is marked aborted and gets the retry delay
            ready[now] = t + delay
        now, t = pick, t + cycle
        if pick == failing:
            ready[pick], now = t + delay, None
            log.append(-pick - 1)
        else:
            done[pick] += 1
            log.append(pick + 1)
    return log


assert rotation(20, 390, nf.RETRY_DELAY) == [*range(1, 11)] * 2
assert rotation(20, 390, 4200) != [*range(1, 11)] * 2, "a retry delay longer than a round breaks the order"
r = rotation(30, 390, nf.RETRY_DELAY, failing=3)
assert {1, 2, 3, 5, 6, 7, 8, 9, 10} <= set(r[:20]), "one failing target does not block the others"
assert max(map(len, "".join("x" if i < 0 else " " for i in r).split())) == 1, "never two failures in a row"
print("schedule: all passed")
