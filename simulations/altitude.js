// How low can a patch be shot? Airmass gradient and its curvature across the field, for three skies and three rigs.
// Prints highest-lowest altitude of the round: peak-to-peak map error in %. The true map is flat. Latitude 35 N.
const L=require('../tests/lib.js'), K=L.loadSolver(), R=Math.PI/180, lat=35*R;
const PAT=L.PATTERN;
const w=49,h=33;
const skies={ 'dark site':X=>Math.exp(.25*(X-1)), 'city':X=>Math.exp(.7*(X-1)), 'city, toward the glow':X=>Math.exp(1.4*(X-1)) };
let seed=5; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648}; const gauss=()=>Math.sqrt(-2*Math.log(1-rnd()))*Math.cos(2*Math.PI*rnd());
function alt(ha,d){return Math.asin(Math.sin(lat)*Math.sin(d)+Math.cos(lat)*Math.cos(d)*Math.cos(ha));}
function haAt(a,d){return Math.acos((Math.sin(a)-Math.sin(lat)*Math.sin(d))/(Math.cos(lat)*Math.cos(d)));}
function run(fw,fh,sky,midAlt,n,cad,dec=31*R,noise=2e-4){
  const H0=haAt(midAlt*R,dec), F=[]; let lo=99,hi=0;
  for(let i=0;i<n;i++){ const t=(i-(n-1)/2)*cad, H=H0+t/3600*15.041*R, p=PAT[i%10], v=new Float64Array(w*h);
    const a0=alt(H,dec)/R; lo=Math.min(lo,a0); hi=Math.max(hi,a0);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){ // image up = north, right = west
      const xi=-((x-(w-1)/2)/w+p[0])*fw*R, eta=-((y-(h-1)/2)/h+p[1])*fh*R;
      const D=Math.sqrt(1+xi*xi+eta*eta), dra=Math.atan2(xi,Math.cos(dec)-eta*Math.sin(dec)), d=Math.asin((Math.sin(dec)+eta*Math.cos(dec))/D);
      const z=Math.PI/2-alt(H-dra,d), X=1/Math.sqrt(1-.96*Math.sin(z)**2); v[y*w+x]=1000*sky(X)*(1+noise*gauss()); }
    F.push({v,dx:p[0]*w,dy:p[1]*h,t:t+1e5}); }
  const G=L.solveShifted(K,w,h,F); let s=0,mn=9,mx=0; for(const g of G){s+=(g-1)**2;mn=Math.min(mn,g);mx=Math.max(mx,g)}
  return {rms:100*Math.sqrt(s/G.length),pp:100*(mx-mn),lo,hi};
}
module.exports={run,skies};
if(require.main===module){
 const fields=[['1645 mm',.82,.55],['390 mm',3.45,2.31],['250 mm',5.38,3.6]];
 console.log('noise only', run(.82,.55,X=>1,60,10,390).pp.toFixed(3));
 for(const [n,cad] of [[10,390],[20,390]]) for(const [fn,a,b] of fields) for(const s in skies)
  console.log(`${n} subs`,fn.padEnd(8),s.padEnd(22),[65,55,45,40,35,30,25].map(m=>{const r=run(a,b,skies[s],m,n,cad);return `${r.hi.toFixed(0)}-${r.lo.toFixed(0)}: ${r.pp.toFixed(2)}`}).join(' | '));
}
