#!/usr/bin/env python3
"""
nf_schedule.py - Ekos schedule for night-sky flats (sub-exposures for SkyFlatCorrection).

    cd ~/Ekos
    python3 nf_schedule.py W7 > W7.esl
    python3 nf_schedule.py N3 N4 > tonight.esl

Writes the schedule to stdout and a list of the targets to stderr: 10 targets per
patch (NF-N3-1 ... NF-N3-10, group NF-N3) that take turns, 1 frame each, until
stopped. Run it on the computer that runs Ekos: the schedule holds the full path
of the sequence file, looked up from the current folder. That file is only
referred to, never changed.

Patches are sorted in the order they cross the sky on the coming night. An
earlier one has priority: the next one runs when the first is outside its limits.

Ekos must have "Remember job progress" and "Use greedy scheduling" on (both are
the defaults): targets take turns by the number of files each has on disk.

The offsets are in an irregular order on purpose, so that they do not follow time
(see README.md in this folder).

Copyright (C) 2026 Konstantin Baranov. SPDX-License-Identifier: GPL-3.0-or-later
"""
import datetime, math, os, sys
from xml.sax.saxutils import escape

# ----------------------------------------------------------------- configuration
SEQUENCE       = "camera/NF.esq"  # 1 light frame; relative to the current folder, or a full path

FOCAL_LENGTH   = 1645             # mm, with reducer. This and the next three: set them for your rig
PIXEL_SIZE     = 3.76             # um
SENSOR         = (6252, 4176)     # pixels
POSITION_ANGLE = 0                # of the top edge of the image, degrees from North through East

# Limits, on top of astronomical twilight and the KStars artificial horizon
MIN_ALTITUDE   = 60               # degrees
MOON_DISTANCE  = 90               # degrees; 60 is enough with a dew shield. Applies even when the Moon is down. 0 = off
MOON_MAX_ALT   = 90               # run only while the Moon is below this altitude. 90 = off

FOCUS_AT       = [1]              # positions with the Focus step. The refocus settings in SEQUENCE work as well
RETRY_DELAY    = 300              # s before a failed target is tried again. Ekos also applies it after every
                                  # switch, so keep it well below the length of a round
# -------------------------------------------------------------------------------

# Copies of planner/patches.json, so that this file works alone. test_nf_schedule.py compares them.
PATCHES = {   # centre J2000: RA h, m; Dec deg
    "N1":  (23, 56.9, 17.0),  "N2":  ( 0, 57.6, 20.25), "N3":  ( 1, 46.5, 14.5),
    "N4":  ( 7,  3.4, 56.0),  "N5":  ( 7, 55.8, 53.25), "N6":  ( 8, 46.9, 50.5),
    "N7":  (10, 11.4, 56.75), "N8":  (12, 14.0, 45.25), "N9":  (13, 13.3, 31.0),
    "N10": (14,  9.0, 29.5),  "N11": (15, 31.2, 48.75), "N12": (16, 29.7, 36.75),
    "N13": (17, 24.2, 43.25), "N14": (18,  9.6, 46.5),  "N15": (22, 37.3, 18.5),
    "W1":  (23, 36.3, 15.0),  "W2":  ( 0, 44.1, 22.0),  "W3":  ( 7, 32.7, 54.0),
    "W4":  ( 8, 39.9, 37.0),  "W5":  ( 9, 57.8, 48.0),  "W6":  (11, 49.3, 27.0),
    "W7":  (13, 35.9, 31.0),  "W8":  (14, 52.6, 33.0),  "W9":  (15, 32.8, 46.0),
    "W10": (16,  7.7, 38.0),  "W11": (17,  0.5, 47.0),  "W12": (18, 16.7, 46.0),
    "W13": (22, 29.5, 19.0),
}

# offsets as fractions of the sensor (width, height), in shooting order
PATTERN = [(0, 0), (-.24, .28), (.33, .10), (-.28, -.22), (-.10, .33),
           (.22, -.30), (-.33, -.10), (.04, -.03), (.10, -.33), (.30, .22)]


def night_order(patch):
    """Hours of RA east of the Sun: small = evening sky, large = morning sky."""
    today = datetime.date.today()
    sun = (today - datetime.date(today.year, 3, 20)).days / 365.25 * 24
    h, m, _ = PATCHES[patch]
    return (h + m / 60 - sun) % 24


def pointing(patch, fx, fy):
    """RA (hours), Dec (degrees) of the frame centre, offset by fractions of the field."""
    w, h = (n * PIXEL_SIZE / 1000 / FOCAL_LENGTH for n in SENSOR)
    s, c = math.sin(math.radians(POSITION_ANGLE)), math.cos(math.radians(POSITION_ANGLE))
    xi, eta = -c * fx * w - s * fy * h, s * fx * w - c * fy * h      # east, north
    ra_h, ra_m, dec = PATCHES[patch]
    d0 = math.radians(dec)
    ra = ra_h + ra_m / 60 + math.degrees(math.atan2(xi, math.cos(d0) - eta * math.sin(d0))) / 15
    dec = math.asin((math.sin(d0) + eta * math.cos(d0)) / math.sqrt(1 + xi * xi + eta * eta))
    return ra % 24, math.degrees(dec)


def job(name, group, ra, dec, sequence, focus):
    limits = f"<Constraint value='{MIN_ALTITUDE}'>MinimumAltitude</Constraint>\n"
    if MOON_DISTANCE > 0:
        limits += f"<Constraint value='{MOON_DISTANCE}'>MoonSeparation</Constraint>\n"
    if MOON_MAX_ALT < 90:
        limits += f"<Constraint value='{MOON_MAX_ALT}'>MoonMaxAltitude</Constraint>\n"
    # PositionAngle -181 = "not set": leaves the camera rotation alone
    return f"""<Job>
<JobType lead='true'/>
<Name>{name}</Name>
<Group>{group}</Group>
<Coordinates>
<J2000RA>{ra:.7f}</J2000RA>
<J2000DE>{dec:.6f}</J2000DE>
</Coordinates>
<PositionAngle>-181</PositionAngle>
<Sequence>{escape(sequence)}</Sequence>
<StartupCondition>
<Condition>ASAP</Condition>
</StartupCondition>
<Constraints>
{limits}<Constraint>EnforceTwilight</Constraint>
<Constraint>EnforceArtificialHorizon</Constraint>
</Constraints>
<CompletionCondition>
<Condition>Loop</Condition>
</CompletionCondition>
<Steps>
<Step>Track</Step>
{"<Step>Focus</Step>" + chr(10) if focus else ""}<Step>Align</Step>
<Step>Guide</Step>
</Steps>
</Job>
"""


def main():
    patches = {p.upper() for p in sys.argv[1:]}
    if not patches:
        sys.exit(__doc__)
    if patches - PATCHES.keys():
        sys.exit("Unknown patch: " + " ".join(sorted(patches - PATCHES.keys())))
    patches = sorted(patches, key=night_order)

    sequence = os.path.abspath(os.path.expanduser(SEQUENCE))
    if not os.path.isfile(sequence):
        sys.exit(f"Sequence file not found: {sequence}")

    jobs = ""
    for patch in patches:
        for n, (fx, fy) in enumerate(PATTERN, 1):
            ra, dec = pointing(patch, fx, fy)
            name, focus = f"NF-{patch}-{n}", n in FOCUS_AT
            jobs += job(name, f"NF-{patch}", ra, dec, sequence, focus)
            print(f"{name:<10} RA {ra:8.5f} h   Dec {dec:+8.4f}" + ("   focus" if focus else ""), file=sys.stderr)

    print(f"""<?xml version="1.0" encoding="UTF-8"?>
<SchedulerList version='2.2'>
{jobs}<SchedulerAlgorithm value='1'/>
<ErrorHandlingStrategy value='1'>
<RescheduleErrors />
<delay>{RETRY_DELAY}</delay>
</ErrorHandlingStrategy>
</SchedulerList>""")


if __name__ == "__main__":
    main()
