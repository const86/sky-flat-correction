// Thin clouds: a random gradient (tilt) and curvature (bend) in each sub. Prints the RMS map error in %, plane removed,
// for 10 and 20 subs of 42 DN. Truth: U.truth in tests/lib.js. About 6 minutes;
// node simulations/clouds.js 1 ... 6 runs a single case, so that they can run side by side.
const U=require('../tests/lib.js'),K=U.loadSolver(),R=Math.PI/180;
const G=U.typicalMap();
const PAT=U.PATTERN;
const W=6208,H=4160,bin=64,w=97,h=65,s=.4715/3600*R;let sd=7;const rnd=()=>{sd=sd+0x6D2B79F5|0;let t=Math.imul(sd^sd>>>15,1|sd);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296},gauss=()=>Math.sqrt(-2*Math.log(1-rnd()))*Math.cos(2*Math.PI*rnd());
function err(n,tilt,bend,dim,bad){let tot=0,cc=0;const N=5;for(let q=0;q<N;q++){
  const F=[];for(let i=0;i<n;i++){const p=PAT[i%10],c=U.invGnomonic(-p[0]*W*s,-p[1]*H*s,198,31),v=new Float64Array(w*h),hit=i<bad*n?1:0,l=42*(1-dim*rnd()*hit),a=gauss()*tilt*hit,b=gauss()*tilt*hit,e=gauss()*bend*hit,f=gauss()*bend*hit,g=gauss()*bend*hit;
    for(let k=0;k<w*h;k++){const x=2*(k%w)/(w-1)-1,y=2*Math.floor(k/w)/(h-1)-1,d=G[k]*l*(1+a*x+b*y+e*x*x+f*y*y+g*x*y);v[k]=d+gauss()*Math.sqrt((d*.25+1.7)/4096)/.25}
    F.push({name:'f'+i,v,w,h,t:1e6+i*390,sky:K.skySamples((x,y)=>U.invGnomonic(-(x-W/2)*s,-(y-H/2)*s,c.ra,c.dec),W,H,bin,w,h)})}
  // shuffle which frames are hit is not needed: offsets cycle anyway
  const r=K.solve(K.prepare(F,K.PARAMS,()=>{}).P,K.PARAMS,()=>{}).G;let m=0;const E=r.map((x,k)=>Math.log(x)-Math.log(G[k]));
  const X=E.map((_,k)=>2*(k%w)/(w-1)-1),Y=E.map((_,k)=>2*Math.floor(k/w)/(h-1)-1),pl=K.planeFit(E,X,Y,new Float64Array(w*h).fill(1));let t=0;E.forEach((e,k)=>{t+=(e-pl[0]-pl[1]*X[k]-pl[2]*Y[k])**2});tot+=t/w/h}
  return (100*Math.sqrt(tot/N)).toFixed(3)}
const S=[['clear',0,0,0,1],['steady gradient noise .5% tilt',.005,.001,0,1],['1% tilt .2% bend',.01,.002,.1,1],['2% tilt .5% bend',.02,.005,.2,1],['5% tilt 1.5% bend',.05,.015,.3,1],['5%/1.5% in 20% of frames',.05,.015,.3,.2]];
(process.argv[2]?[S[process.argv[2]-1]]:S).forEach(c=>{sd=7;console.log(c[0].padEnd(34),'10 subs',err(10,...c.slice(1)),' 20 subs',err(20,...c.slice(1)))});
