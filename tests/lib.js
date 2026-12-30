// Shared by the tests and simulations. Loads the solver straight from pixinsight/SkyFlatCorrection.js
// (everything above the dialog), so there is no second copy of it to keep in step.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), SCRIPT = path.join(ROOT, 'pixinsight', 'SkyFlatCorrection.js'), D2R = Math.PI / 180;

const source = () => fs.readFileSync(SCRIPT, 'utf8').replace(/^#.*$/gm, '');   // PJSR preprocessor lines out
function loadSolver(names = 'solve prepare jackknife jackknifeError planeFit skySamples gnomonic angSep parseDate splitFrames compareResults frameNote bowl PARAMS SPLIT') {
   const s = source(), end = s.indexOf('class SkyFlatDialog');
   if (end < 0) throw new Error('class SkyFlatDialog not found: update tests/lib.js');
   const box = { exports: {} };
   vm.runInNewContext(s.slice(0, end) + `\n;exports.K = { ${names.split(' ').join(', ')} };`, box);
   return box.exports.K;
}

function rng(seed) { let a = seed | 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return (((t ^ t >>> 14) >>> 0) + 0.5) / 4294967296; }; }
function gaussian(rnd) { return () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd()); }

// offsets as fractions of the sensor width and height, in shooting order
const PATTERN = JSON.parse(fs.readFileSync(path.join(ROOT, 'planner', 'patches.json'), 'utf8')).offsets;

function invGnomonic(xi, eta, ra0, dec0) {   // radians -> degrees
   const d0 = dec0 * D2R, D = Math.sqrt(1 + xi * xi + eta * eta);
   const ra = ra0 + Math.atan2(xi, Math.cos(d0) - eta * Math.sin(d0)) / D2R, dec = Math.asin((Math.sin(d0) + eta * Math.cos(d0)) / D) / D2R;
   return { ra: (ra % 360 + 360) % 360, dec };
}

const W = 6208, H = 4160, BIN = 64, w = W / BIN, h = H / BIN, SCALE = 0.4715 / 3600 * D2R;   // 1645 mm, 3.76 um; radians per pixel

// a typical flat error, about 2.3% from darkest to brightest: bright off-centre middle, dark corners. x, y = -1..1
const truth = (x, y) => 1 + .012 * Math.exp(-((x - .05) ** 2 + (.67 * (y + .04)) ** 2) / .25) - .01 * (x * x + .45 * y * y) ** 2;
const typicalMap = () => Float64Array.from({ length: w * h }, (_, k) => truth(2 * (k % w) / (w - 1) - 1, 2 * Math.floor(k / w) / (h - 1) - 1));

// Frames as prepare() wants them. For frame i, o.value(x, y, u, v, i) is the noise-free signal in DN at sensor
// position x, y (-1..1) and sky position u, v (binned pixels from the patch centre). Noise: photons and read noise.
function frames(o) {
   const K = o.K, ga = gaussian(rng(o.seed || 1)), px = o.scale || SCALE, ra0 = o.ra === undefined ? 198 : o.ra, dec0 = o.dec === undefined ? 31 : o.dec;
   return Array.from({ length: o.n }, (_, i) => {
      const p = (o.pattern || PATTERN)[i % (o.pattern || PATTERN).length], rot = o.rot ? o.rot(i) * D2R : 0, m = o.mirrored && o.mirrored(i) ? -1 : 1;
      const c = invGnomonic(-p[0] * W * px, -p[1] * H * px, ra0, dec0), cr = Math.cos(rot), sr = Math.sin(rot);
      const pix2sky = (x, y) => {
         const dx = m * (x - W / 2), dy = y - H / 2, q = 1 + (o.distortion || 0) * (dx * dx + dy * dy) / ((W * W + H * H) / 4);
         return invGnomonic(-(cr * dx - sr * dy) * q * px, -(sr * dx + cr * dy) * q * px, c.ra, c.dec);
      };
      const v = new Float64Array(w * h);
      for (let k = 0; k < w * h; ++k) {
         const bx = k % w, by = Math.floor(k / w), s = pix2sky((bx + .5) * BIN, (by + .5) * BIN), g = K.gnomonic(s.ra, s.dec, ra0, dec0);
         const d = o.value(2 * bx / (w - 1) - 1, 2 * by / (h - 1) - 1, -g[0] / px / BIN, -g[1] / px / BIN, i);
         v[k] = d + (o.noise === 0 ? 0 : ga() * Math.sqrt((Math.max(d, 0) * .25 + 1.7) / BIN ** 2) / .25);   // 0.25 e-/DN, 1.3 e- read noise
         if (!(v[k] > 0)) v[k] = NaN;
      }
      return { name: `f${i}`, path: `f${i}`, v, w, h, W, H, t: 1e6 + (o.time ? o.time(i) : i * 390), sky: K.skySamples(pix2sky, W, H, BIN, w, h) };
   });
}

// smooth celestial structure, relative amplitude amp, in binned pixels
function structure(seed, amp) {
   const r = rng(seed), b = Array.from({ length: 40 }, () => [(r() - .5) * 200, (r() - .5) * 140, 4 + 16 * r(), (r() - .4) * 2 * amp]);
   return (u, v) => b.reduce((t, [x, y, s, a]) => { const q = ((u - x) ** 2 + (v - y) ** 2) / 2 / s / s; return q < 18 ? t + a * Math.exp(-q) : t; }, 0);
}

// solves bare frames { v, dx, dy, run, t } of one patch, offset by dx, dy binned pixels, without any astrometry
function solveShifted(K, w, h, list) {
   const at = f => Float64Array.from({ length: w * h }, (_, k) => k % w + f.dx), up = f => Float64Array.from({ length: w * h }, (_, k) => Math.floor(k / w) + f.dy);
   return K.solve({ w, h, frames: list.map(f => ({ v: f.v, X: at(f), Y: up(f), right: [w - 1, 0], field: 0, run: f.run || 0, t: f.t })) }, K.PARAMS, () => {}).G;
}

// difference of a solved map from the truth, plane and mean removed: percent
function mapError(K, G, truth) {
   const X = Float64Array.from(G, (_, k) => 2 * (k % w) / (w - 1) - 1), Y = Float64Array.from(G, (_, k) => 2 * Math.floor(k / w) / (h - 1) - 1);
   const e = Float64Array.from(G, (g, k) => 100 * Math.log(g / truth(X[k], Y[k], k))), p = K.planeFit(e, X, Y, new Float64Array(w * h).fill(1));
   const r = e.map((x, k) => x - p[0] - p[1] * X[k] - p[2] * Y[k]);
   return { rms: Math.sqrt(r.reduce((t, x) => t + x * x, 0) / r.length), max: r.reduce((t, x) => Math.max(t, Math.abs(x)), 0) };
}

module.exports = { ROOT, SCRIPT, D2R, source, loadSolver, rng, gaussian, PATTERN, invGnomonic, truth, typicalMap, frames, structure, solveShifted, mapError, W, H, BIN, w, h, SCALE };
