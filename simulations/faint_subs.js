// Do very faint (moonless narrowband) subs help? 18 subs at 1.2-2 DN and 18 at 10-15 DN on one patch, with and without
// a dark error of the given size (DN, centre minus corners). Prints the bowl (centre - corners) and the RMS map error in %.
const L = require('../tests/lib.js'), K = L.loadSolver(), P = K.PARAMS, quiet = () => {};
const G = L.typicalMap(), S = L.structure(3, .05), r2 = (x, y) => (x * x + y * y * (L.h / L.w) ** 2) / (1 + (L.h / L.w) ** 2);
const level = i => i < 18 ? 1.2 + .8 * (i % 9) / 9 : 15 - 5 * (i % 9) / 9;
for (const add of [0, .02, .07]) {
   const F = L.frames({ K, n: 36, value: (x, y, u, v, i) => {
      const k = Math.round((y + 1) / 2 * (L.h - 1)) * L.w + Math.round((x + 1) / 2 * (L.w - 1));
      return G[k] * (level(i) + S(u, v)) + add * (1 - r2(x, y));
   } });
   console.log(`dark error ${add} DN, true bowl ${K.bowl(G, L.w, L.h).toFixed(2)}%`);
   for (const [name, sel] of [['all 36', F], ['18 at 10-15 DN', F.slice(18)], ['18 at 1.2-2 DN', F.slice(0, 18)]]) {
      const g = K.solve(K.prepare(sel, P, quiet).P, P, quiet).G;
      console.log(`   ${name.padEnd(16)} bowl ${K.bowl(g, L.w, L.h).toFixed(2)}%   map error ${L.mapError(K, g, (x, y, k) => G[k]).rms.toFixed(3)}%`);
   }
}
