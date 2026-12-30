"""Builds night_flat_planner.xlsx from patches.json. Needs xlsxwriter.

    python3 build_planner.py            (env: OUT = file, DATE = evening date or formula, SIDE = "West only" / "Both sides")

The file has formulas without cached values: open and save it once in Excel, LibreOffice or
Google Sheets, or recalculate it headless, before anything reads its numbers (verify_planner.py does).
"""
import json, os, xlsxwriter
HERE=os.path.dirname(os.path.abspath(__file__))
DATA=json.load(open(os.path.join(HERE,'patches.json'))); rows=DATA['patches']; OUT=os.environ.get('OUT',os.path.join(HERE,'night_flat_planner.xlsx')); DATE=os.environ.get('DATE','=TODAY()'); SIDE=os.environ.get('SIDE','Both sides')
wb=xlsxwriter.Workbook(OUT); wb.formats[0].set_font_name('Arial'); wb.formats[0].set_font_size(10)
def F(**k): d=dict(font_name='Arial',font_size=10,valign='vcenter'); d.update(k); return wb.add_format(d)
title=F(bold=True,font_size=15); sub=F(font_color='#666666'); h2=F(bold=True,font_size=11,bottom=1,bottom_color='#BBBBBB'); lab=F(); note=F(font_color='#666666',italic=True)
hd=F(bold=True,bg_color='#1F3A5F',font_color='white',text_wrap=True,align='center',border=1,border_color='#FFFFFF')
hdl=F(bold=True,bg_color='#1F3A5F',font_color='white',text_wrap=True,border=1,border_color='#FFFFFF')
def inp(nf='General',al='right'): return F(font_color='#0000FF',bg_color='#FFFFCC',num_format=nf,align=al,border=1,border_color='#D9D9A0')
def blue(nf='General',al='center'): return F(font_color='#0000FF',num_format=nf,align=al)
def out(nf='General',al='center',**k): return F(num_format=nf,align=al,**k)
wrap=F(text_wrap=True,valign='top')
T=wb.add_worksheet('Tonight'); N=wb.add_worksheet('Narrow'); W=wb.add_worksheet('Wide'); C=wb.add_worksheet('Charts'); P=wb.add_worksheet('KLL positions'); R=wb.add_worksheet('Rigs'); O=wb.add_worksheet('Notes'); K=wb.add_worksheet('Calc')
for s,c in ((T,'#257DE0'),(N,'#00A888'),(W,'#00A888'),(C,'#6A4CE2'),(P,'#F47230'),(R,'#F47230'),(O,'#999999'),(K,'#999999')): s.set_tab_color(c); s.hide_gridlines(2)
def name(n,ref): wb.define_name(n,'='+ref)
# ---------------- Tonight inputs
T.write('A1','Night-flat planner',title); T.write('A2','Change the yellow cells. Everything else recalculates.',sub)
T.merge_range('A4:F4','Inputs',h2); T.merge_range('H4:P4','This night',h2)
I=[('Evening date','obs_date',DATE,'ddd d mmm yyyy','today by default; type a date to plan ahead'),('Latitude (°N)','site_lat',35,'0',''),('Time zone (hours from UTC)','utc_off',0,'0.0','standard (winter) time; west is negative'),
 ('Minimum altitude (°)','min_alt',60,'0',''),('Side of the meridian','meridian_side',SIDE,'General','West only / Both sides'),
 ('Sub length (s)','sub_s',300,'0',''),('Overhead per sub (s)','over_s',45,'0','slew, settle, download'),('Shortest useful run (min)','min_run',60,'0',''),('Smallest Moon distance (°)','moon_min',90,'0','when the Moon is up and over 25% lit; 60 is enough with a dew shield'),('Check time (local)','check_time',22/24,'h:mm','for the two "at check time" columns')]
for i,(l,n,v,nf,nt) in enumerate(I):
    r=4+i; T.merge_range(r,0,r,1,l,lab)
    (T.write_formula if isinstance(v,str) and v.startswith('=') else T.write)(r,2,v,inp(nf)); T.write(r,3,nt,F(font_color='#666666',italic=True,indent=1)); name(n,f'Tonight!$C${r+1}')
T.data_validation('C9',{'validate':'list','source':['West only','Both sides']})
T.data_validation('C6',{'validate':'decimal','criteria':'between','minimum':-90,'maximum':90}); T.data_validation('C7',{'validate':'decimal','criteria':'between','minimum':-180,'maximum':180}); T.data_validation('C10',{'validate':'decimal','criteria':'between','minimum':10,'maximum':85})
# ---------------- Calc
K.write('A1','Astronomy behind the planner',title); K.write('A2','Low-precision Sun and Moon formulas (Astronomical Almanac), good to about 2 min and 1°. Clock times are for the middle of the time zone.',sub); K.set_column('A:A',44); K.set_column('B:B',18); K.set_column('C:C',60)
cal=[('Reference moment: local midnight','t_midnight','=obs_date+1','d mmm yyyy h:mm',''),
('Days since J2000','days_j2000','=t_midnight-utc_off/24+2415018.5-2451545','0.0000','Universal Time'),
('Sun mean anomaly (°)','sun_g','=MOD(357.529+0.98560028*days_j2000,360)','0.000',''),
('Sun ecliptic longitude (°)','sun_l','=MOD(280.459+0.98564736*days_j2000+1.915*SIN(RADIANS(sun_g))+0.02*SIN(RADIANS(2*sun_g)),360)','0.000',''),
('Obliquity (°)','obliquity',23.436,'0.000',''),
('Sun RA (h)','sun_ra','=MOD(DEGREES(ATAN2(COS(RADIANS(sun_l)),COS(RADIANS(obliquity))*SIN(RADIANS(sun_l))))/15,24)','0.000',''),
('Sun declination (°)','sun_dec','=DEGREES(ASIN(SIN(RADIANS(obliquity))*SIN(RADIANS(sun_l))))','0.000',''),
('Sun altitude at dusk and dawn (°)','twilight_alt',-18,'0','astronomical twilight; -12 for nautical'),
('Sun hour angle at dusk (h)','sun_ha','=DEGREES(ACOS(MAX(-1,MIN(1,(SIN(RADIANS(twilight_alt))-SIN(RADIANS(site_lat))*SIN(RADIANS(sun_dec)))/(COS(RADIANS(site_lat))*COS(RADIANS(sun_dec)))))))/15','0.000',''),
('Sidereal time at local midnight (h)','lst_midnight','=MOD(18.697374558+24.06570982441908*days_j2000+utc_off,24)','0.000','for the middle of the time zone'),
('Dusk (local)','dusk','=t_midnight-(12-MOD(sun_ra+sun_ha-lst_midnight+12,24))*0.99726957/24','d mmm h:mm',''),
('Dawn (local)','dawn','=dusk+MAX(0,24-2*sun_ha)/24','d mmm h:mm',''),
('Middle of the night (local)','t_mid','=(dusk+dawn)/2','d mmm h:mm',''),
('Sidereal time at mid-night (h)','lst_midnt','=MOD(lst_midnight+(t_mid-t_midnight)*24*1.00273791,24)','0.000',''),
('Julian centuries for the Moon','moon_cent','=(days_j2000+(t_mid-t_midnight))/36525','0.000000','Moon taken at mid-night'),
('Moon ecliptic longitude (°)','moon_l','=MOD(218.32+481267.881*moon_cent+6.29*SIN(RADIANS(135+477198.87*moon_cent))-1.27*SIN(RADIANS(259.3-413335.36*moon_cent))+0.66*SIN(RADIANS(235.7+890534.22*moon_cent))+0.21*SIN(RADIANS(269.9+954397.74*moon_cent))-0.19*SIN(RADIANS(357.5+35999.05*moon_cent))-0.11*SIN(RADIANS(186.5+966404.03*moon_cent)),360)','0.00',''),
('Moon ecliptic latitude (°)','moon_b','=5.13*SIN(RADIANS(93.3+483202.02*moon_cent))+0.28*SIN(RADIANS(228.2+960400.89*moon_cent))-0.28*SIN(RADIANS(318.3+6003.15*moon_cent))-0.17*SIN(RADIANS(217.6-407332.21*moon_cent))','0.00',''),
('Moon declination (°)','moon_dec','=DEGREES(ASIN(SIN(RADIANS(moon_b))*COS(RADIANS(obliquity))+COS(RADIANS(moon_b))*SIN(RADIANS(obliquity))*SIN(RADIANS(moon_l))))','0.0',''),
('Moon RA (h)','moon_ra','=MOD(DEGREES(ATAN2(COS(RADIANS(moon_b))*COS(RADIANS(moon_l)),COS(RADIANS(moon_b))*SIN(RADIANS(moon_l))*COS(RADIANS(obliquity))-SIN(RADIANS(moon_b))*SIN(RADIANS(obliquity))))/15,24)','0.00',''),
('Moon illuminated fraction','moon_k','=(1-COS(RADIANS(moon_b))*COS(RADIANS(moon_l-sun_l)))/2','0%',''),
('Check moment (local)','t_check','=IF(check_time<0.5,obs_date+1,obs_date)+check_time','d mmm h:mm','times before noon belong to the next morning'),
('Sidereal time at the check moment (h)','lst_check','=MOD(lst_midnight+(t_check-t_midnight)*24*1.00273791,24)','0.000','')]
K.write_row('A4',['Quantity','Value','Comment'],hdl)
for i,(l,n,v,nf,nt) in enumerate(cal):
    r=4+i; K.write(r,0,l,lab); K.write(r,2,nt,note); name(n,f'Calc!$B${r+1}')
    if isinstance(v,str): K.write_formula(r,1,v,out(nf,'right'))
    else: K.write(r,1,v,inp(nf))
# ---------------- this night summary
S=[('Middle of the night','=t_mid','h:mm'),('Dusk','=dusk','h:mm'),('Dawn','=dawn','h:mm'),('Dark hours','=(dawn-dusk)*24','0.0'),('Sidereal time at dusk','=lst_h(dusk)','h:mm'),('Sidereal time at dawn','=lst_h(dawn)','h:mm'),('Sidereal time at check time','=lst_check/24','h:mm'),('Moon lit','=moon_k','0%'),('Moon RA (h)','=moon_ra','0.0'),('Moon declination (°)','=moon_dec','0'),('Patches usable','=COUNTIF($P$20:$P$47,"OK")','0'),('Best grade A patch, by time','',None)]
for i,(l,v,nf) in enumerate(S[:-1]):
    r=4+i; T.merge_range(r,7,r,9,l,lab)
    if 'lst_h' in v: q=v[7:-1]; v=f'=MOD(lst_midnight+({q}-t_midnight)*24*1.00273791,24)/24'
    T.write_formula(r,10,v,out(nf,'right',bold=True))
# ---------------- lists
def listsheet(s,key,ttl,subt,starhdr):
    L=[r for r in rows if r['id'][0]==key]; s.write('A1',ttl,title); s.write('A2',subt,sub)
    H=['ID','Grade','Constel-lation','RA (h)','RA (min)','Dec (°)','RA (J2000)','Dec (J2000)','RA (°)','Galactic latitude (°)','Highest altitude (°)','Airmass at transit','Hours above limit, one side','Rises above limit (LST h)','Transit (LST h)','Drops below limit (LST h)','Transits at midnight around',starhdr,'Dust E(B-V) (mag)','Hα (rayleigh, approx.)','Closest the Moon can get (°)']
    s.write_row('A4',H,hd); s.set_row(3,58); s.freeze_panes(4,1)
    for i,r in enumerate(L):
        x=i+5; y=x-1; rh,rm=r['ra'].split()
        s.write(y,0,r['id'],out(bold=True)); s.write_formula(y,1,f'=IF(AND(T{x}<=gA_ha,S{x}<=gA_e),"A",IF(AND(T{x}<=gB_ha,S{x}<=gB_e),"B","C"))',out()); s.write(y,2,r['con'],out())
        s.write(y,3,int(rh),blue('00')); s.write(y,4,float(rm),blue('00.0')); s.write(y,5,r['dec'],blue('+0.00;-0.00'))
        s.write_formula(y,6,f'=TEXT(I{x}/360,"hh:mm:ss")',out()); s.write_formula(y,7,f'=IF(F{x}<0,"-","+")&TEXT(INT(ABS(F{x})),"00")&":"&TEXT(ROUND(MOD(ABS(F{x}),1)*60,0),"00")&":00"',out())
        s.write_formula(y,8,f'=(D{x}+E{x}/60)*15',out('0.000'))
        s.write_formula(y,9,f'=DEGREES(ASIN(SIN(RADIANS(F{x}))*SIN(RADIANS(27.12825))+COS(RADIANS(F{x}))*COS(RADIANS(27.12825))*COS(RADIANS(I{x}-192.85948))))',out('+0;-0'))
        s.write_formula(y,10,f'=90-ABS(site_lat-F{x})',out('0')); s.write_formula(y,11,f'=1/SIN(RADIANS(K{x}))',out('0.00'))
        s.write_formula(y,12,f'=DEGREES(ACOS(MAX(-1,MIN(1,(SIN(RADIANS(min_alt))-SIN(RADIANS(site_lat))*SIN(RADIANS(F{x})))/(COS(RADIANS(site_lat))*COS(RADIANS(F{x})))))))/15',out('0.0'))
        s.write_formula(y,13,f'=MOD(I{x}/15-M{x},24)',out('0.0')); s.write_formula(y,14,f'=I{x}/15',out('0.0')); s.write_formula(y,15,f'=MOD(I{x}/15+M{x},24)',out('0.0'))
        s.write_formula(y,16,f'=DATE(YEAR(obs_date),3,21)+MOD(I{x}/15-12,24)/24*365.25',out('d mmm'))
        s.write(y,17,r['star'],blue('0.0')); s.write(y,18,r['ebv'],blue('0.000')); s.write(y,19,r['ha'],blue('0.00'))
        s.write_formula(y,20,f'=MAX(0,ABS(DEGREES(ASIN(SIN(RADIANS(F{x}))*COS(RADIANS(obliquity))-COS(RADIANS(F{x}))*SIN(RADIANS(obliquity))*SIN(RADIANS(I{x})))))-5.3)',out('0'))
    n=len(L)+4; s.autofilter(3,0,n-1,20); s.set_column('A:B',7); s.set_column('C:F',8.5); s.set_column('G:H',11.5); s.set_column('I:U',10.5); grades(s,f'B5:B{n}'); 
    s.conditional_format(f'U5:U{n}',{'type':'cell','criteria':'<','value':20,'format':wb.add_format({'bg_color':'#FCE4D6'})})
    s.write(n+1,0,'Blue = source data, black = calculated. Shaded Moon distance = the Moon can pass within 20°.',note); return L
def grades(s,rg):
    for g,c,t in (('A','#C6E7D2','#0B5D2A'),('B','#DCE9FA','#1F4E9E'),('C','#EEEEEE','#555555')): s.conditional_format(rg,{'type':'cell','criteria':'==','value':f'"{g}"','format':wb.add_format({'bg_color':c,'font_color':t,'bold':True})})
LN=listsheet(N,'N','Narrow patches','For fields of up to about 1.25° in diagonal.','Brightest star within 1° (mag)')
LW=listsheet(W,'W','Wide patches','For fields of up to about 6.5° in diagonal.','Brightest star within 5.4° (mag)')
# ---------------- tonight table
H=['ID','List','Grade','RA','Dec','Transit','Usable from','Usable until','Usable (min)','Subs that fit','Best altitude (°)','Moon distance (°)','Moon altitude at mid-window (°)','Altitude at check time (°)','Side at check time','Verdict']
T.merge_range('A18:P18','Every patch on this night, within darkness and your altitude limit',h2); T.write_row('A19',H,hd); T.set_row(18,62); T.freeze_panes(19,1)
# helper columns on Calc: transit, H, start, end
K.write_row('E4',['ID','RA (h)','Dec (°)','Limit HA (h)','Transit (local)','Start (local)','End (local)','Best moment HA (h)','LST mid-window'],hdl); K.set_column('E:M',15)
allr=[('Narrow',i+5,r) for i,r in enumerate(LN)]+[('Wide',i+5,r) for i,r in enumerate(LW)]
for i,(sh,q,r) in enumerate(allr):
    x=i+20; y=x-1; k=i+5; kk=k-1
    K.write_formula(kk,4,f'={sh}!A{q}',out()); K.write_formula(kk,5,f'={sh}!O{q}',out('0.000')); K.write_formula(kk,6,f'={sh}!F{q}',out('0.00')); K.write_formula(kk,7,f'={sh}!M{q}',out('0.000'))
    K.write_formula(kk,8,f'=t_mid+(MOD(F{k}-lst_midnt+12,24)-12)*0.99726957/24',out('d mmm h:mm'))
    K.write_formula(kk,9,f'=MAX(dusk,I{k}-IF(meridian_side="West only",0,H{k}*0.99726957/24))',out('d mmm h:mm')); K.write_formula(kk,10,f'=MIN(dawn,I{k}+H{k}*0.99726957/24)',out('d mmm h:mm'))
    K.write_formula(kk,11,f'=(MAX(J{k},MIN(K{k},I{k}))-I{k})*24*1.00273791',out('0.00')); K.write_formula(kk,12,f'=MOD(lst_midnight+((J{k}+K{k})/2-t_midnight)*24*1.00273791,24)',out('0.00'))
    c=lambda col:f'Calc!${col}${k}'
    T.write_formula(y,0,'='+c('E'),out(bold=True)); T.write(y,1,sh,out()); T.write_formula(y,2,f'={sh}!B{q}',out()); T.write_formula(y,3,f'={sh}!G{q}',out()); T.write_formula(y,4,f'={sh}!H{q}',out()); T.write_formula(y,5,'='+c('I'),out('h:mm'))
    T.write_formula(y,8,f'=MAX(0,ROUND(({c("K")}-{c("J")})*1440,0))',out('0;-0;-'))
    T.write_formula(y,6,f'=IF(I{x}>0,{c("J")},"")',out('h:mm')); T.write_formula(y,7,f'=IF(I{x}>0,{c("K")},"")',out('h:mm'))
    T.write_formula(y,9,f'=INT(I{x}*60/(sub_s+over_s))',out('0;-0;-'))
    T.write_formula(y,10,f'=IF(I{x}>0,DEGREES(ASIN(MIN(1,SIN(RADIANS(site_lat))*SIN(RADIANS({c("G")}))+COS(RADIANS(site_lat))*COS(RADIANS({c("G")}))*COS(RADIANS(15*{c("L")}))))),"")',out('0'))
    T.write_formula(y,11,f'=DEGREES(ACOS(MAX(-1,MIN(1,SIN(RADIANS(moon_dec))*SIN(RADIANS({c("G")}))+COS(RADIANS(moon_dec))*COS(RADIANS({c("G")}))*COS(RADIANS(15*(moon_ra-{c("F")})))))))',out('0'))
    T.write_formula(y,12,f'=IF(I{x}>0,DEGREES(ASIN(SIN(RADIANS(site_lat))*SIN(RADIANS(moon_dec))+COS(RADIANS(site_lat))*COS(RADIANS(moon_dec))*COS(RADIANS(15*({c("M")}-moon_ra))))),"")',out('0'))
    T.write_formula(y,13,f'=DEGREES(ASIN(MIN(1,SIN(RADIANS(site_lat))*SIN(RADIANS({c("G")}))+COS(RADIANS(site_lat))*COS(RADIANS({c("G")}))*COS(RADIANS(15*(lst_check-{c("F")}))))))',out('0'))
    T.write_formula(y,14,f'=IF(MOD(lst_check-{c("F")},24)<12,"West","East")',out())
    T.write_formula(y,15,f'=IF(I{x}<min_run,"Not tonight",IF(AND(moon_k>0.25,M{x}>0,L{x}<moon_min),"Moon too close","OK"))',out())
T.autofilter('A19:P47'); grades(T,'C20:C47')
for t,c,f in (('OK','#C6E7D2','#0B5D2A'),('Moon too close','#FFE3B8','#7A4B00'),('Not tonight','#F2F2F2','#8A8A8A')): T.conditional_format('P20:P47',{'type':'cell','criteria':'==','value':f'"{t}"','format':wb.add_format({'bg_color':c,'font_color':f})})
T.set_column('A:B',14); T.set_column('C:C',15); T.set_column('D:E',11.5); T.set_column('F:O',10.5); T.set_column('P:P',15)
# ---------------- rigs
R.write('A1','Rigs',title); R.write('A2','Examples: overwrite them with your own. The KLL positions use this table.',sub)
RH=['Rig','Focal length (mm)','Pixels wide','Pixels high','Pixel size (µm)','Scale (″/px)','Field wide (°)','Field high (°)','Pattern wide (°)','Pattern high (°)','Pattern radius (°)','Use list','64 px bin on sky (′)']
R.write_row('A4',RH,hd); R.set_row(3,44); R.freeze_panes(4,1); R.set_column('A:A',44); R.set_column('B:M',11.5)
rigs=[('EdgeHD 9.25" + 0.7x, Poseidon-M',1645,6252,4176,3.76),('EdgeHD 8" + 0.7x, ASI2600MM',1422,6248,4176,3.76),('EdgeHD 8" native, ASI2600MM',2032,6248,4176,3.76),('EdgeHD 8" + 0.7x, Uranus-C',1422,3856,2180,2.9),('EdgeHD 8" native, Uranus-C',2032,3856,2180,2.9),('EdgeHD 8" + Hyperstar V4, ASI2600MM',390,6248,4176,3.76),('Cat 51, ASI2600MM',250,6248,4176,3.76)]
for i,g in enumerate(rigs):
    x=i+5; y=x-1; R.write(y,0,g[0],F(font_color='#0000FF'))
    for j,v in enumerate(g[1:]): R.write(y,j+1,v,blue('0.00' if j==3 else '0'))
    R.write_formula(y,5,f'=206.264806*E{x}/B{x}',out('0.000')); R.write_formula(y,6,f'=C{x}*F{x}/3600',out('0.00')); R.write_formula(y,7,f'=D{x}*F{x}/3600',out('0.00'))
    R.write_formula(y,8,f"=G{x}*(1+MAX('KLL positions'!$B$12:$B$21)-MIN('KLL positions'!$B$12:$B$21))",out('0.00')); R.write_formula(y,9,f"=H{x}*(1+MAX('KLL positions'!$C$12:$C$21)-MIN('KLL positions'!$C$12:$C$21))",out('0.00'))
    R.write_formula(y,10,f'=SQRT(I{x}^2+J{x}^2)/2',out('0.00')); R.write_formula(y,11,f'=IF(K{x}<=1.05,"Narrow","Wide")',out()); R.write_formula(y,12,f'=64*F{x}/60',out('0.0'))
R.write(12,0,'Pattern = sky covered by all 10 KLL positions together; radius is to its corner.',note)
# ---------------- KLL positions
P.write('A1','The 10 KLL positions for one patch',title); P.write('A2','The order is irregular on purpose. Shoot in this order; any first 5 or more make a usable set.',sub)
P.write('A4','Patch',lab); P.write('B4','N7',inp(al='center')); P.write('A5','Rig',lab); P.merge_range('B5:E5',rigs[0][0],inp(al='left')); P.write('A6','Position angle (°)',lab); P.write('B6',0,inp('0.0','center')); P.write('C6','of the image\'s top edge, from north through east',note)
P.write('A7','Centre RA, Dec (°)',lab)
P.data_validation('B4',{'validate':'list','source':'=Calc!$E$5:$E$32'}); P.data_validation('B5',{'validate':'list','source':'=Rigs!$A$5:$A$11'})
P.write_formula('B7','=15*INDEX(Calc!$F$5:$F$32,MATCH($B$4,Calc!$E$5:$E$32,0))',out('0.0000')); P.write_formula('C7','=INDEX(Calc!$G$5:$G$32,MATCH($B$4,Calc!$E$5:$E$32,0))',out('0.0000'))
P.write('A8','Field (°)',lab); P.write_formula('B8','=INDEX(Rigs!$G$5:$G$11,MATCH($B$5,Rigs!$A$5:$A$11,0))',out('0.000')); P.write_formula('C8','=INDEX(Rigs!$H$5:$H$11,MATCH($B$5,Rigs!$A$5:$A$11,0))',out('0.000'))
P.write_formula('D8','=IF(INDEX(Rigs!$L$5:$L$11,MATCH($B$5,Rigs!$A$5:$A$11,0))=IF(LEFT($B$4,1)="N","Narrow","Wide"),"List matches this rig","Check: this rig suits the other list")',note)
P.write_row('A11',['Position','Offset x (field)','Offset y (field)','RA (J2000)','Dec (J2000)','RA (°)','Dec (°)','East offset (tan)','North offset (tan)'],hd); P.set_row(10,32); P.set_column('A:A',20); P.set_column('B:I',13)
PAT=DATA['offsets']
for i,(a,b) in enumerate(PAT):
    x=12+i; y=x-1; P.write(y,0,i+1,out(bold=True)); P.write(y,1,a,blue('+0.00;-0.00;0.00')); P.write(y,2,b,blue('+0.00;-0.00;0.00'))
    P.write_formula(y,7,f'=-RADIANS(B{x}*$B$8)*COS(RADIANS($B$6))-RADIANS(C{x}*$C$8)*SIN(RADIANS($B$6))',out('0.00000')); P.write_formula(y,8,f'=RADIANS(B{x}*$B$8)*SIN(RADIANS($B$6))-RADIANS(C{x}*$C$8)*COS(RADIANS($B$6))',out('0.00000'))
    P.write_formula(y,5,f'=MOD($B$7+DEGREES(ATAN2(COS(RADIANS($C$7))-I{x}*SIN(RADIANS($C$7)),H{x})),360)',out('0.00000')); P.write_formula(y,6,f'=DEGREES(ASIN((SIN(RADIANS($C$7))+I{x}*COS(RADIANS($C$7)))/SQRT(1+H{x}^2+I{x}^2)))',out('0.00000'))
    P.write_formula(y,3,f'=TEXT(MOD(ROUND(F{x}*240,0),86400)/86400,"hh:mm:ss")',out()); P.write_formula(y,4,f'=IF(G{x}<0,"-","+")&TEXT(INT(ROUND(ABS(G{x})*3600,0)/3600),"00")&":"&TEXT(INT(MOD(ROUND(ABS(G{x})*3600,0),3600)/60),"00")&":"&TEXT(MOD(ROUND(ABS(G{x})*3600,0),60),"00")',out())
# ---------------- chart data (Calc, below)
K.merge_range('E36:P36','Chart data: hours of sidereal time from 0h to 24h. A window that crosses 24h is split in two.',h2)
CH=['Label','Rises (LST h)','Hours, one side','East, after 24h','West, after 24h','Gap','East','West']; K.write_row('E37',CH,hdl); K.set_column('N:P',12)
for i,(sh,q,r) in enumerate(allr):
    x=38+i; y=x-1; k=i+5
    K.write_formula(y,4,f'=E{k}&"  "&LEFT({sh}!G{q},5)&" "&TEXT({sh}!F{q},"+0")&"°  "&{sh}!B{q}',out('General','left')); K.write_formula(y,5,f'={sh}!N{q}',out('0.00')); K.write_formula(y,6,f'=H{k}',out('0.00'))
    K.write_formula(y,7,f'=MAX(0,F{x}+G{x}-24)',out('0.00')); K.write_formula(y,8,f'=MAX(0,F{x}+2*G{x}-24)-H{x}',out('0.00')); K.write_formula(y,9,f'=F{x}-H{x}-I{x}',out('0.00')); K.write_formula(y,10,f'=MIN(G{x},24-F{x})',out('0.00')); K.write_formula(y,11,f'=MAX(0,MIN(F{x}+2*G{x},24)-F{x}-G{x})',out('0.00'))
K.write_row('E68',['Month (15th)','Days since J2000','Sun RA (h)','Sun dec (°)','Sun HA at dusk (h)','Dusk (LST h)','Dark hours','Dark, after 24h','Gap','Dark'],hdl)
for i in range(12):
    x=69+i; y=x-1
    K.write_formula(y,4,f'=TEXT(DATE(2001,{i+1},15),"mmm")',out('General','left')); K.write_formula(y,5,f'=DATE(YEAR(obs_date),{i+1},15)+1-2451545+2415018.5',out('0'))
    sl=f'RADIANS(280.459+0.98564736*F{x}+1.915*SIN(RADIANS(357.529+0.98560028*F{x})))'
    K.write_formula(y,6,f'=MOD(DEGREES(ATAN2(COS({sl}),COS(RADIANS(obliquity))*SIN({sl})))/15,24)',out('0.00')); K.write_formula(y,7,f'=DEGREES(ASIN(SIN(RADIANS(obliquity))*SIN({sl})))',out('0.00'))
    K.write_formula(y,8,f'=DEGREES(ACOS(MAX(-1,MIN(1,(SIN(RADIANS(twilight_alt))-SIN(RADIANS(site_lat))*SIN(RADIANS(H{x})))/(COS(RADIANS(site_lat))*COS(RADIANS(H{x})))))))/15',out('0.00')); K.write_formula(y,9,f'=MOD(G{x}+I{x},24)',out('0.00')); K.write_formula(y,10,f'=24-2*I{x}',out('0.00'))
    K.write_formula(y,11,f'=MAX(0,J{x}+K{x}-24)',out('0.00')); K.write_formula(y,12,f'=J{x}-L{x}',out('0.00')); K.write_formula(y,13,f'=K{x}-L{x}',out('0.00'))
# ---------------- charts
C.write('A1','When each patch is up',title); C.write('A2','Light blue = east of the meridian, dark blue = west. Compare with the dark hours of the month. The charts follow the latitude and altitude limit on the Tonight tab.',sub); C.set_column('A:P',9.5)
fnt={'name':'Arial','size':9,'color':'#444444'}
def gantt(ttl,cat,sers,pos,hgt):
    ch=wb.add_chart({'type':'bar','subtype':'stacked'})
    for nme,rg,col in sers: ch.add_series({'name':nme,'categories':cat,'values':rg,'fill':{'color':col},'border':{'none':True},'gap':45})
    ch.set_title({'name':ttl,'name_font':{'name':'Arial','size':12,'bold':True},'overlay':False}); ch.set_legend({'none':True})
    ch.set_x_axis({'min':0,'max':24,'major_unit':2,'num_format':'0"h"','num_font':fnt,'major_gridlines':{'visible':False},'name':'Local sidereal time','name_font':fnt,'line':{'color':'#BBBBBB'}}); ch.set_y_axis({'reverse':True,'num_font':fnt,'line':{'none':True},'major_tick_mark':'none'})
    ch.set_size({'width':980,'height':hgt}); ch.set_chartarea({'border':{'none':True}}); C.insert_chart(pos,ch)
lt,dk,wt='#B9D3F5','#257DE0','#FFFFFF'
gantt('Astronomical darkness by month','=Calc!$E$69:$E$80',[('Dark, after 24h','=Calc!$L$69:$L$80','#8A8F98'),('Gap','=Calc!$M$69:$M$80',wt),('Dark','=Calc!$N$69:$N$80','#8A8F98')],'A4',360)
def ser(a,b): return [(n,f'=Calc!${c}${a}:${c}${b}',k) for n,c,k in (('East, after 24h','H',lt),('West, after 24h','I',dk),('Gap','J',wt),('East','K',lt),('West','L',dk))]
gantt('Narrow patches above the altitude limit','=Calc!$E$38:$E$52',ser(38,52),'A23',450); gantt('Wide patches above the altitude limit','=Calc!$E$53:$E$65',ser(53,65),'A47',410)
ch=wb.add_chart({'type':'column'}); ch.add_series({'name':'Usable minutes','categories':'=Tonight!$A$20:$A$47','values':'=Tonight!$I$20:$I$47','fill':{'color':dk},'border':{'none':True},'gap':40}); ch.set_title({'name':'Usable minutes on the chosen night','name_font':{'name':'Arial','size':12,'bold':True},'overlay':False}); ch.set_legend({'none':True})
ch.set_x_axis({'num_font':fnt,'line':{'color':'#BBBBBB'}}); ch.set_y_axis({'num_font':fnt,'min':0,'major_gridlines':{'visible':True,'line':{'color':'#E6E6E6'}},'name':'minutes','name_font':fnt,'line':{'none':True}}); ch.set_size({'width':980,'height':300}); ch.set_chartarea({'border':{'none':True}}); C.insert_chart('A69',ch)
# ---------------- notes
O.write('A1','Notes',title); O.set_column('A:A',34); O.set_column('B:C',16); O.set_column('D:D',60)
O.write_row('A3',['Grade limits','Hα at most (R)','Dust at most (mag)'],hdl)
O.write('A4','A',lab); O.write('B4',.6,inp('0.00')); O.write('C4',.022,inp('0.000')); O.write('A5','B',lab); O.write('B5',1.2,inp('0.00')); O.write('C5',.06,inp('0.000')); O.write('A6','C: everything else',lab)
name('gA_ha','Notes!$B$4'); name('gA_e','Notes!$C$4'); name('gB_ha','Notes!$B$5'); name('gB_e','Notes!$C$5')
nt=['Which grade for which filter: prefer A or B for H and S. O and broadband can use any grade.','S, H and O at a dark site need moonlight: shoot them with the Moon up and, without a dew shield, more than 90° away. Moonless subs hold almost nothing.','Two patches with one round each beat one patch with two rounds: every patch has its own error, which more subs do not reduce.','Hα values were read off an image of the Finkbeiner composite map, so treat them as approximate.','The fields were chosen from catalogues and maps; nobody has looked at photos of them.','Star magnitudes come from a catalogue that is complete to about mag 7.5.','"Subs that fit" ignores filter changes, refocusing and meridian flips.','The Moon position is for the middle of the night. It drifts by up to 3° either way during a long night.','Times are standard time for the middle of the time zone: up to about half an hour off elsewhere in it, and one more hour behind the clock in summer time.','Times assume a flat horizon and the altitude limit; houses and trees are not modelled.','','Sources','Stars and deep-sky objects: d3-celestial package, npmjs.com/package/d3-celestial','Dust: Schlegel, Finkbeiner & Davis (1998) map, github.com/kbarbary/sfddata','Hα: Finkbeiner (2003) composite map, viewed through the CDS hips2fits service']
for i,t in enumerate(nt): O.write(7+i,0,t,h2 if t=='Sources' else lab)
for s in (T,N,W,C,P,R,O,K): s.set_landscape(); s.fit_to_pages(1,1 if s in (T,C) else 0); s.set_paper(9)
wb.close()
