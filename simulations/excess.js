// How the per-sub "excess" (residual / own noise) reacts to leftover stars and to subs with an uneven sky.
// Basis of the "uneven sky?" note at 1.05. Prints the range over good subs and over the uneven ones.
const U=require('../tests/lib.js'),K=U.loadSolver(),R=Math.PI/180;
const G=U.typicalMap(),PAT=U.PATTERN,W=6208,H=4160,bin=64,w=97,h=65,s=.4715/3600*R;
let sd=5;const rnd=()=>{sd=sd+0x6D2B79F5|0;let t=Math.imul(sd^sd>>>15,1|sd);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296},gauss=()=>Math.sqrt(-2*Math.log(1-rnd()))*Math.cos(2*Math.PI*rnd());
const stars=[];for(let i=0;i<30000;i++)stars.push([(rnd()-.5)*2*W*s,(rnd()-.5)*2*H*s,-Math.log(1-rnd())]);
function go(name,n,amp,tilt,hit){const F=[];for(let i=0;i<n;i++){const p=PAT[i%10],c=U.invGnomonic(-p[0]*W*s,-p[1]*H*s,198,31),v=new Float64Array(w*h),st=new Float64Array(w*h),l=60*Math.exp(-i*.028),bad=hit(i)?1:0,a=(rnd()<.5?-1:1)*tilt*bad,b=gauss()*tilt*.5*bad;
  if(amp)for(const q of stars){const e=U.invGnomonic(q[0],q[1],198,31),g=K.gnomonic(e.ra,e.dec,c.ra,c.dec),ix=Math.floor((W/2-g[0]/s)/bin),iy=Math.floor((H/2-g[1]/s)/bin);if(ix>=0&&ix<w&&iy>=0&&iy<h)st[iy*w+ix]+=amp*42*q[2]}
  for(let k=0;k<w*h;k++){const x=2*(k%w)/(w-1)-1,y=2*Math.floor(k/w)/(h-1)-1,d=G[k]*(l*(1+a*x+b*y)+st[k]);v[k]=d+gauss()*Math.sqrt((d*.25+1.7)/4096)/.25}
  F.push({name:'f'+i,v,w,h,t:1e6+i*390,sky:K.skySamples((x,y)=>U.invGnomonic(-(x-W/2)*s,-(y-H/2)*s,c.ra,c.dec),W,H,bin,w,h)})}
 const o=K.solve(K.prepare(F,K.PARAMS,()=>{}).P,K.PARAMS,()=>{}),e=o.frameRMS.map((r,i)=>r/o.cellNoise[i]),A=e.filter((x,i)=>!hit(i)),B=e.filter((x,i)=>hit(i)),mm=a=>a.length?Math.min(...a).toFixed(2)+'-'+Math.max(...a).toFixed(2):'-';console.log(name.padEnd(36),'good',mm(A),' uneven',mm(B))}
go('clean',28,.003,0,i=>false);go('clean, many leftover stars',28,.01,0,i=>false);go('clean, 10 subs',10,.003,0,i=>false);
for(const t of[.005,.01,.02])go(`tilt ${t*100}% in subs 5,14,22`,28,.003,t,i=>[5,14,22].includes(i));go('tilt 1% in 2 of 10',10,.003,.01,i=>i==3||i==7);go('tilt 1% everywhere',28,.003,.01,i=>true);
