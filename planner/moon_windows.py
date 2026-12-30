#!/usr/bin/env python3
"""
moon_windows.py - when can S and H flats be shot with the Moon up but behind the telescope?

    python3 moon_windows.py                      next 31 evenings, narrow patches
    python3 moon_windows.py 2027-01-15 10 W      10 evenings from a date, wide patches

Prints, per evening, the patches that are above MIN_ALTITUDE in full darkness for at least MIN_HOURS
while the Moon is up and more than MOON_DISTANCE away. Times are standard (winter) time for the middle
of the time zone, so about half an hour off at its edges. Needs numpy and astropy.
"""
import datetime, json, os, sys, warnings
import numpy as np
import astropy.units as u
from astropy.coordinates import AltAz, EarthLocation, SkyCoord, get_body, get_sun
from astropy.time import Time
from astropy.utils import iers

LATITUDE, UTC_OFFSET = 35, 0      # degrees north; hours, west is negative
MIN_ALTITUDE, MOON_DISTANCE, MOON_ALTITUDE, MIN_HOURS = 35, 90, 20, 1

warnings.filterwarnings("ignore")
iers.conf.auto_download = False
iers.conf.iers_degraded_accuracy = "warn"
patches = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "patches.json")))["patches"]

first = datetime.date.fromisoformat(sys.argv[1]) if len(sys.argv) > 1 else datetime.date.today()
nights = int(sys.argv[2]) if len(sys.argv) > 2 else 31
kind = sys.argv[3].upper() if len(sys.argv) > 3 else "N"
site = EarthLocation(lat=LATITUDE * u.deg, lon=15 * UTC_OFFSET * u.deg)

for k in range(nights):
    day = first + datetime.timedelta(k)
    t = Time(f"{day}T16:50:00") - UTC_OFFSET * u.h + np.arange(0, 14 * 60, 10) * u.min
    frame = AltAz(obstime=t, location=site)
    sun, moon = get_sun(t), get_body("moon", t, site)
    up = (sun.transform_to(frame).alt.deg < -18) & (moon.transform_to(frame).alt.deg > MOON_ALTITUDE)
    lit = 50 * (1 - np.cos(moon.separation(sun, origin_mismatch="ignore").rad))[len(t) // 2]
    found = []
    for p in patches:
        if p["id"][0] != kind:
            continue
        h, m = map(float, p["ra"].split())
        c = SkyCoord((h + m / 60) * 15 * u.deg, p["dec"] * u.deg)
        ok = up & (c.transform_to(frame).alt.deg > MIN_ALTITUDE) & (moon.separation(c, origin_mismatch="ignore").deg > MOON_DISTANCE)
        if ok.sum() >= MIN_HOURS * 6:
            a, b = ((x + UTC_OFFSET * u.h).strftime("%H:%M") for x in (t[ok][0], t[ok][-1]))
            found.append(f"{p['id']} {ok.sum() / 6:.1f}h {a}-{b}")
    print(day, f"Moon {lit:3.0f}% ", " | ".join(found) or "-")
