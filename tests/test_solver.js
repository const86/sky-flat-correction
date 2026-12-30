// Solver on synthetic frames with a known flat error. Run: node tests/test_solver.js
const assert = require('assert'), L = require('./lib.js'), K = L.loadSolver(), P = K.PARAMS, quiet = () => {}, truth = L.truth;
const S = L.structure(3, .05), solve = (F, prm = P) => { const p = K.prepare(F, prm, quiet); return { ...K.solve(p.P, prm, quiet), ...p }; };
let failed = 0;
function check(name, limit, o, prm) {
   const r = solve(L.frames({ K, n: 10, ...o }), prm), e = L.mapError(K, r.G, truth), ok = e.rms < limit;
   if (!ok) ++failed;
   console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(48)} map error ${e.rms.toFixed(3)}% RMS, ${e.max.toFixed(2)}% max (limit ${limit})`);
   return r;
}
check('steady sky, no noise', .02, { noise: 0, value: (x, y, u, v) => truth(x, y) * 40 * (1 + S(u, v)) });
check('steady sky, 40 DN', .06, { value: (x, y, u, v) => truth(x, y) * 40 * (1 + S(u, v)) });
check('gradient drifting by 4%', .08, { value: (x, y, u, v, i) => truth(x, y) * 40 * (1 + S(u, v) + (.02 - .004 * i) * x + .01 * y) });
check('foreground falls by half (additive sky)', .08, { n: 20, value: (x, y, u, v, i) => truth(x, y) * (60 - 1.5 * i + 40 * S(u, v)) });
check('transparency 1.0 to 0.8, even loss', .08, { value: (x, y, u, v, i) => truth(x, y) * (30 + (1 - .02 * i) * 40 * S(u, v)) });
check('meridian flip half-way', .06, { n: 20, rot: i => i < 10 ? 20 : 200, value: (x, y, u, v) => truth(x, y) * 40 * (1 + S(u, v)) });
check('2% lens distortion, in the solution', .06, { distortion: .02, value: (x, y, u, v) => truth(x, y) * 40 * (1 + S(u, v)) });
check('wide field, 250 mm', .06, { scale: L.SCALE * 6.6, value: (x, y, u, v) => truth(x, y) * 40 * (1 + S(u, v)) });
check('five offsets only', .10, { n: 5, value: (x, y, u, v) => truth(x, y) * 40 * (1 + S(u, v)) });

// structure of the problem
const base = { K, n: 10, value: (x, y, u, v) => truth(x, y) * 40 * (1 + S(u, v)) }, prep = F => K.prepare(F, P, m => said.push(m)); let said = [];
assert.equal(prep(L.frames({ ...base, rot: i => i < 5 ? 0 : 180 })).nRuns, 2, 'a meridian flip starts a run');
assert.equal(prep(L.frames({ ...base, time: i => i * 390 + (i > 5 ? 6000 : 0) })).nRuns, 2, 'a 100 min gap starts a run');
assert.equal(prep(L.frames({ ...base, ra: 0.01 })).centres.length, 1, 'one patch across RA 0h');
const two = [...L.frames(base), ...L.frames({ ...base, ra: 210, time: i => 1e5 + i * 390 })];
assert.equal(prep(two).centres.length, 2, 'two patches'); assert.equal(K.splitFrames(two, { ...P, split: K.SPLIT.patch }).length, 2);
assert.deepEqual(Array.from(K.splitFrames(L.frames({ ...base, n: 28, noise: 0 }), { ...P, split: K.SPLIT.time, parts: 3 }), g => g.frames.length), [9, 10, 9]);
assert.throws(() => prep(L.frames({ ...base, mirrored: i => i == 3 })), /mirrored/);
said = []; prep(L.frames({ ...base, n: 9, pattern: [-1, 0, 1].flatMap(b => [-1, 0, 1].map(a => [.1 * a, .33 * b])) })); assert(said.some(m => /pointing order follows time/.test(m)), 'raster order is reported');
assert.equal(K.parseDate('2026-12-23T10:30:05.5'), Date.UTC(2026, 11, 23, 10, 30, 5) / 1000 + .5);

// jackknife: predicted against actual error; uneven sky is flagged
{
   const F = L.frames({ ...base, n: 20, seed: 9 }), p = K.prepare(F, P, quiet), maps = K.jackknife(p.P, P, 5, quiet, quiet);
   const rms = 100 * Math.sqrt(maps[0].reduce((t, _, k) => t + K.jackknifeError(maps.map(m => m[k])) ** 2, 0) / maps[0].length), e = L.mapError(K, K.solve(p.P, P, quiet).G, truth).rms;
   console.log(`     jackknife predicts ${rms.toFixed(3)}%, actual ${e.toFixed(3)}%`); assert(rms > e / 3 && rms < e * 3);
   const bad = new Set([5, 14]), r = solve(L.frames({ ...base, n: 20, value: (x, y, u, v, i) => truth(x, y) * 40 * (1 + S(u, v) + (bad.has(i) ? .02 * x : 0)) }));
   const notes = r.frameRMS.map((s, i) => K.frameNote({ excess: s / r.cellNoise[i] }));
   assert.deepEqual(notes.map((n, i) => n ? i : -1).filter(i => i >= 0), [5, 14], 'exactly the uneven subs are flagged');
}
// comparison text: sign and size of an additive error
{
   const G = new Float64Array(L.w * L.h).fill(1), r = (id, level, bowl) => ({ id, level, bowl, bowlError: .02, rms: .05, w: L.w, h: L.h, G });
   const t = (a, b) => K.compareResults(a, b).text;
   assert.match(t(r(1, 6.9, .97), r(2, 12.6, .64)), /\+0\.05 ± 0\.00 DN/); assert.match(t(r(1, 6.9, .97), r(2, 12.6, 1.27)), /−0\.05/);
   assert.match(t(r(1, 6.9, .97), r(2, 12.6, .98)), /No significant change/); assert(!/additive error/.test(t(r(1, 12, .97), r(2, 12.6, .6))), 'levels too close for a DN figure');
}
console.log(failed ? `${failed} FAILED` : 'solver: all passed'); process.exit(failed ? 1 : 0);
