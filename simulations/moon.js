// Moonlight gradient (Krisciunas & Schaefer 1991 sky model) at several Moon distances: worst peak-to-peak map error in %.
// Only light scattered by the SKY. Moonlight falling into the telescope is not in it; the last lines give the angle beyond
// which a dew shield shades the front glass completely: atan((shield inner diameter + aperture) / 2 / depth).
const L=require('../tests/lib.js'), K=L.loadSolver(), R=Math.PI/180, lat=35*R, w=49,h=33;
const PAT=L.PATTERN;
const X=z=>1/Math.sqrt(1-.96*Math.sin(z)**2), nl=V=>34.08*Math.exp(20.7233-.92104*V);
const moonB=(rho,zm,z)=>{const k=.172,al=8,d=rho/R,f=10**5.36*(1.06+Math.cos(rho)**2)+10**(6.15-d/40),I=10**(-.4*(3.84+.026*al));return zm<Math.PI/2?f*I*10**(-.4*k*X(zm))*(1-10**(-.4*k*X(z))):0;};
let seed=5;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648},gauss=()=>Math.sqrt(-2*Math.log(1-rnd()))*Math.cos(2*Math.PI*rnd());
function run(fw,fh,sep,dir,site){ // target setting in the west, dec 31, one round centred on 55 deg; Moon at given separation, position angle dir
  const dec=31*R,H0=Math.acos((Math.sin(55*R)-Math.sin(lat)*Math.sin(dec))/(Math.cos(lat)*Math.cos(dec))),F=[],s=sep*R;
  const dm=Math.asin(Math.sin(dec)*Math.cos(s)+Math.cos(dec)*Math.sin(s)*Math.cos(dir)), am=Math.atan2(Math.sin(dir)*Math.sin(s)*Math.cos(dec),Math.cos(s)-Math.sin(dec)*Math.sin(dm));
  let frac=0;
  for(let i=0;i<10;i++){const t=(i-4.5)*390,H=H0+t/3600*15.041*R,p=PAT[i],v=new Float64Array(w*h),za=(dra,d)=>Math.PI/2-Math.asin(Math.sin(lat)*Math.sin(d)+Math.cos(lat)*Math.cos(d)*Math.cos(H-dra)),zm=za(am,dm);
    if(zm>80*R)return null;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const xi=-((x-(w-1)/2)/w+p[0])*fw*R,eta=-((y-(h-1)/2)/h+p[1])*fh*R,D=Math.sqrt(1+xi*xi+eta*eta),dra=Math.atan2(xi,Math.cos(dec)-eta*Math.sin(dec)),d=Math.asin((Math.sin(dec)+eta*Math.cos(dec))/D),z=za(dra,d);
      const rho=Math.acos(Math.sin(d)*Math.sin(dm)+Math.cos(d)*Math.cos(dm)*Math.cos(dra-am)),b=site=='city'?nl(18)*Math.exp(.7*(X(z)-1)):nl(21.8)*Math.exp(.25*(X(z)-1)),m=moonB(rho,zm,z);
      frac+=m/(m+b)/w/h/10; v[y*w+x]=(m+b)*(1+2e-4*gauss());}
    F.push({v,dx:p[0]*w,dy:p[1]*h,t:t+1e5});}
  const G=L.solveShifted(K,w,h,F);return [100*(Math.max(...G)-Math.min(...G)),frac];
}
for(const [n,a,b] of [['1422 mm',.95,.63],['390 mm',3.45,2.31],['250 mm',5.38,3.6]])for(const site of ['city','dark'])console.log(n.padEnd(8),site,[40,50,60,75,90].map(s=>{const r=[60,90,120].map(d=>run(a,b,s,d*R,site)).filter(Boolean);return s+': '+(r.length?Math.max(...r.map(q=>q[0])).toFixed(2)+'% (moon '+(100*r[0][1]).toFixed(0)+'%)':'-')}).join(' | '));
const T=a=>Math.atan(a)/R;
for(const d of [180,150])console.log('203 mm aperture, 232 mm shield,',d,'mm deep: full shade beyond',T((232+203)/2/d).toFixed(0),'deg');
for(const id of [60,75])console.log('51 mm aperture, shield',id,'mm wide; depth:angle',[30,40,50,60,80].map(d=>d+'mm:'+T((id+51)/2/d).toFixed(0)).join(' '));
