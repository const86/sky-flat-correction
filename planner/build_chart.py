"""Writes night_flat_patches.csv and .png (visibility by sidereal time) from patches.json. Needs numpy, matplotlib, astropy."""
import json, csv, os, numpy as np, matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
from astropy.time import Time; from astropy.coordinates import get_sun
HERE=os.path.dirname(os.path.abspath(__file__)); D=np.pi/180; rows=json.load(open(os.path.join(HERE,'patches.json')))['patches']; LAT=35; ALT=60
for r in rows:
    m=r['ra'].split(); r['lst']=int(m[0])+float(m[1])/60; r['maxalt']=round(90-abs(LAT-r['dec']))
    r['H']=np.degrees(np.arccos((np.sin(ALT*D)-np.sin(LAT*D)*np.sin(r['dec']*D))/(np.cos(LAT*D)*np.cos(r['dec']*D))))/15   # hours above ALT, one side
    r['grade']='A' if r['ha']<=.6 and r['ebv']<=.022 else 'B' if r['ha']<=1.2 and r['ebv']<=.06 else 'C'
def sx(de): a=abs(de); return ('+' if de>=0 else '-')+f"{int(a):02d} {round((a%1)*60):02d}"
with open(os.path.join(HERE,'night_flat_patches.csv'),'w',newline='') as f:
    w=csv.writer(f); w.writerow(['id','use','grade','constellation','ra_j2000_hms','dec_j2000_dms','ra_deg','dec_deg','galactic_lat','brightest_star_near_centre_mag','dust_EBV_mag','Halpha_rayleigh_approx',f'max_alt_{LAT}N',f'lst_start_east{ALT}','lst_transit',f'lst_end_west{ALT}'])
    for r in rows:
        ra=r['ra'].split(); m=float(ra[1]); w.writerow([r['id'],'narrow' if r['id'][0]=='N' else 'wide',r['grade'],r['con'],f"{ra[0]} {int(m):02d} {round((m%1)*60):02d}",sx(r['dec'])+' 00',f"{r['lst']*15:.4f}",r['dec'],r['b'],r['star'],r['ebv'],r['ha'],r['maxalt'],*(f"{x%24:.1f}" for x in (r['lst']-r['H'],r['lst'],r['lst']+r['H']))])
S=12; ink='#191919'; sub='#666666'; west='#257de0'; east='#b9d3f5'; night='#8a8f98'
def bar(ax,y,a,b,c,h=.62):
    for k in (-24,0,24,48):
        lo,hi=max(a+k,S),min(b+k,S+24)
        if hi>lo: ax.barh(y,hi-lo,left=lo,height=h,color=c,lw=0)
nN=[r for r in rows if r['id'][0]=='N']; nW=[r for r in rows if r['id'][0]=='W']
fig,ax=plt.subplots(3,1,figsize=(11,13.4),sharex=True,gridspec_kw=dict(height_ratios=[12,len(nN)+.5,len(nW)+.5],hspace=.2)); fig.patch.set_facecolor('white')
mon='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split()
for i,m in enumerate(mon):
    s=get_sun(Time(f'2027-{i+1:02d}-15')); d=s.dec.rad; H=np.degrees(np.arccos((np.sin(-18*D)-np.sin(LAT*D)*np.sin(d))/(np.cos(LAT*D)*np.cos(d))))/15; a=(s.ra.hour+H)%24; bar(ax[0],i,a,a+24-2*H,night)
ax[0].set_yticks(range(12)); ax[0].set_yticklabels(mon); ax[0].set_title(f'Astronomical darkness at {LAT}°N, mid-month',loc='left',fontsize=11,color=ink,fontweight='bold')
for a,L,t in ((ax[1],nN,'Narrow patches'),(ax[2],nW,'Wide patches')):
    for i,r in enumerate(L): bar(a,i,r['lst']-r['H'],r['lst']-.03,east); bar(a,i,r['lst']+.03,r['lst']+r['H'],west)
    a.set_yticks(range(len(L))); a.set_yticklabels([f"{r['id']}  {r['ra'][:2]}h{r['ra'][3:5]} {r['dec']:+.0f}°  {r['grade']}" for r in L]); a.set_title(t+f': above {ALT}° altitude at {LAT}°N',loc='left',fontsize=11,color=ink,fontweight='bold')
h=[plt.Rectangle((0,0),1,1,color=east),plt.Rectangle((0,0),1,1,color=west)]; ax[1].legend(h,['east of the meridian','west of the meridian'],loc='lower right',bbox_to_anchor=(1,1.0),ncol=2,frameon=False,fontsize=9,borderaxespad=0.1)
for a in ax:
    a.invert_yaxis(); a.set_xlim(S,S+24); a.set_xticks(range(S,S+25,2)); a.set_xticklabels([f'{x%24}h' for x in range(S,S+25,2)]); a.grid(axis='x',color='#e6e6e6',lw=.8); a.set_axisbelow(True); a.tick_params(length=0,labelcolor=sub,labelsize=9,labelbottom=True)
    for q in a.spines.values(): q.set_visible(False)
ax[2].set_xlabel('Local sidereal time',color=sub)
fig.savefig(os.path.join(HERE,'night_flat_patches.png'),dpi=110,bbox_inches='tight')
for r in rows: print(r['id'],r['grade'],r['ra'],r['dec'],r['con'],r['star'],r['ha'],r['ebv'],'%.1f-%.1f'%(r['lst'],(r['lst']+r['H'])%24),'%.1f'%((r['lst']-r['H'])%24))
for k in 'NW':
    for nm,w in (('west only',0),('both sides',1)):
        t=np.arange(0,24,.05); c=np.zeros(len(t),bool)
        for r in rows:
            if r['id'][0]==k: c|=((t-(r['lst']-(r['H'] if w else 0)))%24)<(r['H']*(2 if w else 1))
        g=t[~c]; seg=[]; 
        for x in g:
            if seg and x-seg[-1][1]<.08: seg[-1][1]=x
            else: seg.append([x,x])
        print(k,nm,'uncovered LST',[(round(a,1),round(b,1)) for a,b in seg])
