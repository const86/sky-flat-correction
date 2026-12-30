"""Checks a RECALCULATED planner against astropy: python3 verify_planner.py file.xlsx"""
import sys, openpyxl, json, numpy as np, datetime as dt
from astropy.time import Time; from astropy.coordinates import SkyCoord, EarthLocation, AltAz, get_body, get_sun; import astropy.units as u
from astropy.utils import iers; iers.conf.auto_download=False; iers.conf.auto_max_age=None
wb=openpyxl.load_workbook(sys.argv[1],data_only=True); t=wb['Tonight']; c=wb['Calc']
v={c.cell(r,1).value:c.cell(r,2).value for r in range(5,30)}
off=t['C7'].value; loc=EarthLocation(lat=t['C6'].value*u.deg,lon=15*off*u.deg); print('date',t['C5'].value,'offset',off)
U=lambda d: Time(d-dt.timedelta(hours=off))
for n in ('Dusk (local)','Dawn (local)'): x=U(v[n]); print(n,v[n],'sun alt %.2f'%get_sun(x).transform_to(AltAz(obstime=x,location=loc)).alt.deg)
m=U(v['Middle of the night (local)']); mo=get_body('moon',m,loc); print('Moon sheet',v['Moon RA (h)'],v['Moon declination (°)'],'astropy',mo.ra.hour,mo.dec.deg,'lit',v['Moon illuminated fraction'],(1+np.cos(np.pi-get_sun(m).separation(mo).rad))/2)
print('LST mid sheet',v['Sidereal time at mid-night (h)'],'astropy',m.sidereal_time('mean',loc.lon).hour)
w=[0]*5; bad=0
for r in range(20,48):
    i=[t.cell(r,k).value for k in range(1,17)]; co=SkyCoord(i[3]+' '+i[4],unit=(u.hourangle,u.deg)); A=lambda d: co.transform_to(AltAz(obstime=U(d),location=loc)).alt.deg
    ck=U(v['Check moment (local)']); w[0]=max(w[0],abs(A(v['Check moment (local)'])-i[13])); sep=co.separation(SkyCoord(mo.ra.deg*u.deg,mo.dec.deg*u.deg)).deg; w[1]=max(w[1],abs(sep-i[11]))
    if i[8]>0:
        a,b=A(i[6]),A(i[7]); w[2]=max(w[2],t['C8'].value-min(a,b)); 
    if r in (20,26,27,30,35,40): print(i, 'alt at start/end', None if not i[8] else (round(a,1),round(b,1)))
print('worst: altitude at check %.2f deg, Moon distance %.2f deg, window edge below limit by %.2f deg'%(w[0],w[1],w[2]))
import subprocess
k=wb['KLL positions']; print([[k.cell(r,q).value for q in (4,5)] for r in range(12,22)]); print([[c2.value for c2 in row] for row in wb['Rigs']['A5:M11']])
