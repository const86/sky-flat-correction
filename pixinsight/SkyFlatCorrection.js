// ===========================================================================
// SkyFlatCorrection.js - PixInsight script (PJSR, V8 engine)
//
// Measures the large-scale error of a master flat from sub-exposures of the night sky.
//
// Self-calibration after Kuhn, Lin & Loranz 1991: separates a SENSOR map (flat-field
// residual, fixed to the camera) from a SKY map (fixed to the stars), using sub-exposures
// of the same area taken at several offsets. The model, per frame i (in run r) and binned cell k:
//
//    f_ik = G_k * [ L_i + (a_r + tau_i * b_r) . x_k + S(X_ik) + (q_i - 1) * C(X_ik) ]
//
//    G : sensor map      S : celestial sky map on a tangent-plane grid
//    X : position of the cell on that grid, from the frame's own astrometric solution
//        (evaluated for every cell, so spline solutions are used in full)
//    L : foreground level of each frame (airglow, light pollution, moonlight)
//    a : gradient of each run, held near 0 by a weak prior
//    b : gradient drift of each run, linear in normalized time tau
//    q : transparency of each frame, held near 1 by a weak prior; C = S minus its plane
//
// The foreground ADDS to the celestial sky, while transparency scales it, so both
// a rising Moon and thin haze are represented correctly.
//
// Each frame is binned with a 4-sigma clipped mean (a median would be biased for
// skewed low-count photon noise, differently in the vignetted corners). ln f is
// linearized about the current solution and solved as a sparse least-squares problem
// (LSQR) with weak smoothness constraints on G and S. Each pass relinearizes and
// reweights the data: per-frame noise, Huber weights, rejection. A plane (tilt) in G
// cannot be determined from shifted frames and is removed.
//
// Input : calibrated (darks/bias and the current master flat), plate-solved, NOT registered
//         subs of one filter: 10 or more, at several offsets up to 1/3 of the field, taken
//         in an irregular order.
// Output: flat_correction        full-size map: multiply it into the master flat (PixelMath)
//         flat_correction_bin    the same as solved, one pixel per cell
//         flat_correction_error  its 1-sigma uncertainty (jackknife)
//         sky_map                the sky, north up, with an astrometric solution
//         plain_superflat        simple average of the subs, plane removed, for comparison
//
// References
//   Kuhn, J. R., Lin, H., Loranz, D. 1991, "Gain calibrating nonuniform
//     image-array data using only the image data", PASP 103, 1097
//   Arendt, R. G., Fixsen, D. J., Moseley, S. H. 2000, "Dithering strategies for
//     efficient self-calibration of imaging arrays", ApJ 536, 500
//   Sukurdeep, Y., et al. 2025, "ImageMM: Joint multi-frame image restoration and
//     super-resolution", arXiv:2501.03002 (noise weighting and Huber reweighting)
//   Paige, C. C., Saunders, M. A. 1982, "LSQR: an algorithm for sparse linear
//     equations and sparse least squares", ACM TOMS 8, 43
//   Calabretta, M. R., Greisen, E. W. 2002, "Representations of celestial
//     coordinates in FITS", A&A 395, 1077 (gnomonic / TAN projection)
//
// Copyright (C) 2026 Konstantin Baranov
// SPDX-License-Identifier: GPL-3.0-or-later
// ===========================================================================
#engine v8
#feature-id    Utilities > SkyFlatCorrection
#feature-info  Measures the large-scale error of a master flat from offset sub-exposures of the night sky.

const VERSION = "1.0.0";

const SETTINGS_KEY = "SkyFlatCorrection/parameters";

const PARAMS = {        // defaults; explained in the tool tips of the dialog
   split: 0, parts: 3, driftOrder: 1, jackknife: 5,
   bin: 64, binClip: 4, smoothSensor: 10, smoothSky: 0.3,
   clip: 5, robustK: 1.5, robustPasses: 3, iterations: 3000,
   transpPrior: 0.5, gradPrior: 3, runGapMin: 90, fieldSepFov: 1.0,
   outFull: true, outBinned: true, outError: true, outSky: false, outSuperflat: false
};

const D2R = Math.PI / 180;

// ---------------------------------------------------------------------------
// Small dense least squares
// ---------------------------------------------------------------------------
function solveLinear(A, b) {          // Gaussian elimination with partial pivoting
   const n = b.length, M = A.map((row, i) => [...row, b[i]]);
   for (let k = 0; k < n; ++k) {
      let p = k;
      for (let i = k + 1; i < n; ++i) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
      [M[k], M[p]] = [M[p], M[k]];
      for (let i = k + 1; i < n; ++i) {
         const f = M[i][k] / M[k][k];
         for (let j = k; j <= n; ++j) M[i][j] -= f * M[k][j];
      }
   }
   const x = new Array(n);
   for (let i = n - 1; i >= 0; --i) {
      let s = M[i][n];
      for (let j = i + 1; j < n; ++j) s -= M[i][j] * x[j];
      x[i] = s / M[i][i];
   }
   return x;
}
function normalEquations(n) {
   const S = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
   return {
      add(f, y) { for (let i = 0; i < n; ++i) { b[i] += f[i] * y; for (let j = 0; j < n; ++j) S[i][j] += f[i] * f[j]; } },
      solve() { return solveLinear(S, b); }
   };
}
function planeFit(v, xn, yn, mask) {  // -> [c, ax, ay]
   const ne = normalEquations(3);
   for (let k = 0; k < v.length; ++k) if (mask[k] > 0 && isFinite(v[k])) ne.add([1, xn[k], yn[k]], v[k]);
   return ne.solve();
}
// ---------------------------------------------------------------------------
// Solver
// P = { w, h, frames: [{ v: Float64Array(w*h) (linear, >0, else NaN), X, Y: position of
//       every sensor cell in sky grid units, field, run, t: seconds }] }
// ---------------------------------------------------------------------------
function solve(P, opt, log, checkAbort = () => {}) {
   const { w, h } = P, K = w * h, N = P.frames.length, order = opt.driftOrder;

   // normalized time within each run
   const nRuns = Math.max(...P.frames.map(f => f.run)) + 1, tau = new Float64Array(N);
   for (let r = 0; r < nRuns; ++r) {
      const ts = P.frames.filter(f => f.run == r).map(f => f.t), t0 = Math.min(...ts), t1 = Math.max(...ts);
      P.frames.forEach((f, i) => { if (f.run == r) tau[i] = (f.t - 0.5 * (t0 + t1)) / Math.max(0.5 * (t1 - t0), 1); });
   }

   // one sky grid per field, covering all its frames
   const nFields = Math.max(...P.frames.map(f => f.field)) + 1, grid = [];
   let skyTotal = 0;
   for (let f = 0; f < nFields; ++f) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const F of P.frames) if (F.field == f) {
         for (const X of F.X) { x0 = Math.min(x0, X); x1 = Math.max(x1, X); }
         for (const Y of F.Y) { y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); }
      }
      const gr = { x0: Math.floor(x0) - 1, y0: Math.floor(y0) - 1, off: skyTotal };
      gr.nx = Math.ceil(x1) - gr.x0 + 2; gr.ny = Math.ceil(y1) - gr.y0 + 2;
      skyTotal += gr.nx * gr.ny; grid.push(gr);
   }

   // unknowns: [ g = ln G (K) | S (skyTotal) | L (N) | b (nRuns*order*2) | a (nRuns*2) | q - 1 (N) ]
   const oS = K, oC = K + skyTotal, oD = oC + N, oA = oD + nRuns * order * 2, oQ = oA + nRuns * 2, M = oQ + N;
   const driftCol = (r, o, a) => oD + (r * order + o - 1) * 2 + a;

   // sparse rows (CSR)
   const rowPtr = [0], cols = [], vals = [], rhs = [], rowFrame = [], rowCell = [];
   const addRow = (c, v, b, frame, cell) => {
      cols.push(...c); vals.push(...v); rowPtr.push(cols.length); rhs.push(b); rowFrame.push(frame); rowCell.push(cell);
   };
   const xn = new Float64Array(K), yn = new Float64Array(K);
   for (let k = 0; k < K; ++k) { xn[k] = 2 * (k % w) / (w - 1) - 1; yn[k] = 2 * Math.floor(k / w) / (h - 1) - 1; }
   let lsum = 0, lcnt = 0;
   for (const F of P.frames) for (let k = 0; k < K; ++k) if (F.v[k] > 0) { lsum += Math.log(F.v[k]); ++lcnt; }
   const lmean = lsum / lcnt;
   P.frames.forEach((F, i) => {
      const G0 = grid[F.field];
      for (let k = 0; k < K; ++k) {
         if (!(F.v[k] > 0)) continue;
         const sx = F.X[k] - G0.x0, sy = F.Y[k] - G0.y0;
         const ix = Math.floor(sx), iy = Math.floor(sy), ax = sx - ix, ay = sy - iy, base = oS + G0.off + iy * G0.nx + ix;
         const c = [k, oC + i, base, base + 1, base + G0.nx, base + G0.nx + 1];
         const v = [1, 1, (1 - ax) * (1 - ay), ax * (1 - ay), (1 - ax) * ay, ax * ay];
         for (let o = 1, tp = 1; o <= order; ++o) {
            tp *= tau[i];
            c.push(driftCol(F.run, o, 0), driftCol(F.run, o, 1)); v.push(tp * xn[k], tp * yn[k]);
         }
         c.push(oA + 2 * F.run, oA + 2 * F.run + 1); v.push(xn[k], yn[k]);
         c.push(oQ + i); v.push(0);            // transparency column is always last; filled by linearize()
         addRow(c, v, Math.log(F.v[k]) - lmean, i, k);
      }
   });
   // sensor smoothness acts on curvature per field width (97 cells: 6248 px at bin 64), so it does not depend on bin or crop
   const nData = rhs.length, lg = opt.smoothSensor * (w / 97) ** 2, ls = opt.smoothSky;
   // mean and plane of g pinned to 0. The mean trades off exactly against the scale of T: left free, the sky
   // smoothness would shrink the contrast of S towards zero. The plane is undeterminable from shifted frames.
   for (const u of [new Float64Array(K).fill(1), xn, yn]) addRow(xn.map((x, k) => k), u.map(x => 10 * x / Math.sqrt(K)), 0, -1, -1);
   if (lg > 0) for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {   // curvature of g, edges included
      const k = y * w + x;
      if (x > 0 && x < w - 1) addRow([k - 1, k, k + 1], [-lg, 2 * lg, -lg], 0, -1, -1);
      if (y > 0 && y < h - 1) addRow([k - w, k, k + w], [-lg, 2 * lg, -lg], 0, -1, -1);
   }
   if (ls > 0) for (const gr of grid) for (let gy = 0; gy < gr.ny; ++gy) for (let gx = 0; gx < gr.nx; ++gx) {   // gradient of sky
      const j = oS + gr.off + gy * gr.nx + gx;
      if (gx + 1 < gr.nx) addRow([j, j + 1], [ls, -ls], 0, -1, -1);
      if (gy + 1 < gr.ny) addRow([j, j + gr.nx], [ls, -ls], 0, -1, -1);
   }
   // gradients held near 0 by a weak prior: negligible when a run has several offsets, but decisive when it has
   // only one or two frames, whose free gradients could otherwise mimic curvature (a bowl) of G and S
   for (let j = oD; j < oQ; ++j) addRow([j], [opt.gradPrior], 0, -1, -1);
   for (let i = 0; i < N; ++i) addRow([oQ + i], [opt.transpPrior], 0, -1, -1);   // transparency prior
   addRow(P.frames.map((F, i) => oQ + i), new Array(N).fill(1), 0, -1, -1);          // mean transparency is 1 by definition
   const nRows = rhs.length, RP = Int32Array.from(rowPtr), CI = Int32Array.from(cols), VA = Float64Array.from(vals);
   const B = Float64Array.from(rhs), W = new Float64Array(nRows).fill(1), s = new Float64Array(M);

   // coverage of the sky cells
   const cover = new Float64Array(skyTotal);
   for (let n = 0; n < nData; ++n) for (let p = RP[n] + 2; p < RP[n] + 6; ++p) if (VA[p] > 0.25) cover[CI[p] - oS] += 1;

   // linearize ln f = g + ln T, T = L + gradients + S + (q - 1) * C, about solution x (null: from frame medians).
   // C is the celestial structure of the previous solution with its plane removed: that plane is undeterminable,
   // and multiplied by q it would act as a free gradient in every frame, which can mimic curvature of G.
   const VA0 = VA.slice(0, RP[nData]), lnf = B.slice(0, nData), T = new Float64Array(nData);
   let logModel = true;       // first pass: purely multiplicative (ln T linear), needs no starting guess
   function linearize(x) {
      if (logModel) {
         for (let n = 0; n < nData; ++n) {
            let t = 0;
            for (let p = RP[n] + 1; p < RP[n + 1]; ++p) t += VA0[p] * x[CI[p]];
            T[n] = Math.exp(t);
         }
         x = x.map((v, j) => j >= oS && j < oC ? Math.exp(v) : v);
         logModel = false;
      } else {
         for (let n = 0; n < nData; ++n) {
            let t = 0;
            for (let p = RP[n] + 1; p < RP[n + 1]; ++p) t += VA0[p] * x[CI[p]];
            T[n] = Math.max(t, 0.2 * T[n]);
         }
      }
      const C = new Float64Array(skyTotal);
      for (const gr of grid) {
         const nn = gr.nx * gr.ny, S = x.subarray(oS + gr.off, oS + gr.off + nn), cv = cover.subarray(gr.off, gr.off + nn);
         const X = Float64Array.from(S, (s, j) => j % gr.nx / gr.nx - 0.5), Y = Float64Array.from(S, (s, j) => Math.floor(j / gr.nx) / gr.ny - 0.5);
         const pl = planeFit(S, X, Y, cv);
         for (let j = 0; j < nn; ++j) if (cv[j] > 0) C[gr.off + j] = S[j] - pl[0] - pl[1] * X[j] - pl[2] * Y[j];
      }
      for (let n = 0; n < nData; ++n) {
         let c = 0;
         for (let p = RP[n] + 2; p < RP[n] + 6; ++p) c += VA0[p] * C[CI[p] - oS];
         VA0[RP[n + 1] - 1] = c;
      }
      for (let n = 0; n < nData; ++n) {
         for (let p = RP[n] + 1; p < RP[n + 1]; ++p) VA[p] = VA0[p] / T[n];
         B[n] = lnf[n] - Math.log(T[n]) + 1;
      }
   }

   // operators: rows weighted by W, columns scaled by s
   function Av(z, out) {
      for (let n = 0; n < nRows; ++n) {
         let sum = 0;
         for (let p = RP[n]; p < RP[n + 1]; ++p) sum += VA[p] * s[CI[p]] * z[CI[p]];
         out[n] = W[n] * sum;
      }
   }
   function ATv(u, out) {
      out.fill(0);
      for (let n = 0; n < nRows; ++n) {
         const un = W[n] * u[n];
         if (un != 0) for (let p = RP[n]; p < RP[n + 1]; ++p) out[CI[p]] += VA[p] * un;
      }
      for (let j = 0; j < M; ++j) out[j] *= s[j];
   }
   function columnScaling() {
      const cn = new Float64Array(M);
      for (let n = 0; n < nRows; ++n) for (let p = RP[n]; p < RP[n + 1]; ++p) cn[CI[p]] += (VA[p] * W[n]) ** 2;
      for (let j = 0; j < M; ++j) s[j] = cn[j] > 1e-12 ? 1 / Math.sqrt(cn[j]) : 0;
   }
   const norm = a => { let t = 0; for (let j = 0; j < a.length; ++j) t += a[j] * a[j]; return Math.sqrt(t); };
   const scale = (a, f) => { for (let j = 0; j < a.length; ++j) a[j] *= f; };

   function lsqr() {                    // Paige & Saunders 1982
      const u = new Float64Array(nRows), v = new Float64Array(M), x = new Float64Array(M), wv = new Float64Array(M);
      const tR = new Float64Array(nRows), tM = new Float64Array(M);
      for (let n = 0; n < nRows; ++n) u[n] = W[n] * B[n];
      let beta = norm(u); scale(u, 1 / beta);
      ATv(u, v);
      let alpha = norm(v); scale(v, 1 / alpha); wv.set(v);
      let phibar = beta, rhobar = alpha, lastPhi = phibar, it;
      for (it = 0; it < opt.iterations; ++it) {
         checkAbort();
         Av(v, tR);
         for (let n = 0; n < nRows; ++n) u[n] = tR[n] - alpha * u[n];
         beta = norm(u); if (beta > 0) scale(u, 1 / beta);
         ATv(u, tM);
         for (let j = 0; j < M; ++j) v[j] = tM[j] - beta * v[j];
         alpha = norm(v); if (alpha > 0) scale(v, 1 / alpha);
         const rho = Math.hypot(rhobar, beta), c = rhobar / rho, sn = beta / rho, theta = sn * alpha, phi = c * phibar;
         rhobar = -c * alpha; phibar = sn * phibar;
         for (let j = 0; j < M; ++j) { x[j] += phi / rho * wv[j]; wv[j] = v[j] - theta / rho * wv[j]; }
         if (alpha == 0 || beta == 0) break;
         if (it % 25 == 24) { if (Math.abs(lastPhi - phibar) < 1e-5 * phibar) break; lastPhi = phibar; }
      }
      for (let j = 0; j < M; ++j) x[j] *= s[j];
      log(`LSQR: ${it + 1} iterations`);
      return x;
   }
   function dataResiduals(x) {
      const res = new Float64Array(nData);
      for (let n = 0; n < nData; ++n) {
         let sum = 0;
         for (let p = RP[n]; p < RP[n + 1]; ++p) sum += VA[p] * x[CI[p]];
         res[n] = B[n] - sum;
      }
      return res;
   }

   const robustSigma = a => 1.4826 * a.sort()[a.length >> 1];   // from absolute residuals

   // relative noise of a binned cell, per frame, from differences between neighbouring cells
   // (independent of the fit: residuals would favour frames that overlap little with the others)
   const cellNoise = P.frames.map(({ v }) => {
      const d = [];
      for (let y = 0; y + 1 < h; ++y) for (let x = 0; x + 1 < w; ++x) {
         const k = y * w + x, e = Math.log(v[k] * v[k + w + 1] / (v[k + 1] * v[k + w])) / 2;
         if (isFinite(e)) d.push(Math.abs(e));
      }
      return robustSigma(Float64Array.from(d));
   });
   const medianNoise = Float64Array.from(cellNoise).sort()[N >> 1];

   // solve, then relinearize and reweight: frame noise, Huber weights beyond robustK sigma, rejection beyond clip sigma
   log(`${N} frames, ${nRuns} run(s), ${nFields} field(s), ${nData} data equations, ${M} unknowns`);
   columnScaling();
   let sol = lsqr(), res = dataResiduals(sol);
   for (let pass = 0; pass < opt.robustPasses; ++pass) {
      const sigma = robustSigma(Float64Array.from(res, Math.abs));
      const model2 = Math.max(0, sigma ** 2 - medianNoise ** 2);   // residual scatter that is not cell noise
      const frameSigma = cellNoise.map(e => Math.sqrt(e ** 2 + model2));
      const sigma0 = Math.sqrt(medianNoise ** 2 + model2);
      linearize(sol);
      let rej = 0, down = 0;
      for (let n = 0; n < nData; ++n) {
         const wf = sigma0 / frameSigma[rowFrame[n]], a = Math.abs(res[n]) / sigma * wf;
         if (opt.clip > 0 && a > opt.clip) { W[n] = 0; ++rej; }
         else if (a > opt.robustK) { W[n] = wf * Math.sqrt(opt.robustK / a); ++down; }
         else W[n] = wf;
      }
      log(`robust pass ${pass + 1}: sigma ${(100 * sigma).toFixed(2)}%, ${down} cells down-weighted, ${rej} rejected`);
      columnScaling();
      sol = lsqr(); res = dataResiduals(sol);
   }

   // per-frame residual RMS, cell coverage
   const fr2 = new Float64Array(N), fcnt = new Float64Array(N), seen = new Float64Array(K);
   for (let n = 0; n < nData; ++n) if (W[n] > 0) {
      fr2[rowFrame[n]] += res[n] * res[n]; fcnt[rowFrame[n]] += 1; seen[rowCell[n]] += 1;
   }
   const frameRMS = Array.from(fr2, (e, i) => Math.sqrt(e / Math.max(fcnt[i], 1)));
   const levels = P.frames.map((F, i) => {      // mean modelled sky of each frame
      let t = 0, c = 0;
      for (let n = 0; n < nData; ++n) if (rowFrame[n] == i) { t += T[n]; ++c; }
      return t / c * Math.exp(lmean);
   });
   const transparency = P.frames.map((F, i) => 1 + sol[oQ + i]);

   // sensor map: remove the undeterminable plane, normalize to mean 1
   const g = sol.subarray(0, K), pl = planeFit(g, xn, yn, seen), G = new Float64Array(K);
   let gm = 0;
   for (let k = 0; k < K; ++k) { G[k] = g[k] - pl[0] - pl[1] * xn[k] - pl[2] * yn[k]; gm += G[k] / K; }
   for (let k = 0; k < K; ++k) G[k] = Math.exp(G[k] - gm);

   // celestial sky maps: 1 + deviation from the mean, in units of the mean sky level; NaN where no data
   const skies = grid.map(gr => {
      const nn = gr.nx * gr.ny, sv = new Float64Array(nn);
      let sm = 0, sc = 0;
      for (let j = 0; j < nn; ++j) if (cover[gr.off + j] > 0) { sm += sol[oS + gr.off + j]; ++sc; }
      sm /= Math.max(sc, 1);
      for (let j = 0; j < nn; ++j) sv[j] = cover[gr.off + j] > 0 ? Math.max(0, 1 + sol[oS + gr.off + j] - sm) : NaN;
      return { x0: gr.x0, y0: gr.y0, nx: gr.nx, ny: gr.ny, v: sv };
   });
   const drift = [];
   for (let r = 0; r < nRuns; ++r) for (let o = 1; o <= order; ++o)
      drift.push({ run: r, power: o, x: sol[driftCol(r, o, 0)], y: sol[driftCol(r, o, 1)] });
   const gradients = [];
   for (let r = 0; r < nRuns; ++r) gradients.push({ run: r, x: sol[oA + 2 * r], y: sol[oA + 2 * r + 1] });
   return { G, skies, frameRMS, cellNoise, levels, transparency, drift, gradients };
}

// Delete-a-group jackknife over the frames (in time order): sensor maps for the 1-sigma uncertainty.
// Covers noise and everything that differs between frames, not errors common to all of them.
function jackknife(P, opt, groups, progress, checkAbort) {
   const order = P.frames.map((f, i) => i).sort((a, b) => P.frames[a].t - P.frames[b].t), J = Math.min(groups, P.frames.length);
   const maps = [];
   for (let j = 0; j < J; ++j) {
      progress(j + 1, J);
      const frames = order.filter((i, k) => k % J != j).map(i => P.frames[i]);
      const dense = key => { const u = [...new Set(frames.map(f => f[key]))].sort((a, b) => a - b); return f => u.indexOf(f[key]); };
      const field = dense("field"), run = dense("run");
      maps.push(solve({ w: P.w, h: P.h, frames: frames.map(f => ({ ...f, field: field(f), run: run(f) })) }, opt, () => {}, checkAbort).G);
   }
   return maps;
}
function jackknifeError(x) {          // of a quantity computed from each of the maps
   const J = x.length, m = x.reduce((a, v) => a + v, 0) / J;
   return Math.sqrt((J - 1) / J * x.reduce((a, v) => a + (v - m) ** 2, 0));
}

// plain superflat for comparison: frames normalized by their medians, averaged, plane removed
function plainSuperflat(P) {
   const K = P.w * P.h, out = new Float64Array(K), cnt = new Float64Array(K);
   for (const F of P.frames) {
      const a = F.v.filter(x => x > 0).sort(), med = a[a.length >> 1];
      for (let k = 0; k < K; ++k) if (F.v[k] > 0) { out[k] += F.v[k] / med; cnt[k] += 1; }
   }
   for (let k = 0; k < K; ++k) out[k] = cnt[k] > 0 ? out[k] / cnt[k] : NaN;
   const xn = out.map((x, k) => 2 * (k % P.w) / (P.w - 1) - 1), yn = out.map((x, k) => 2 * Math.floor(k / P.w) / (P.h - 1) - 1);
   const pl = planeFit(out.map(Math.log), xn, yn, cnt);
   return out.map((x, k) => x / Math.exp(pl[0] + pl[1] * xn[k] + pl[2] * yn[k]));
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------
function parseDate(s) {               // FITS DATE-OBS -> seconds (UTC)
   const m = /(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2}(\.\d+)?)/.exec(String(s));
   if (!m) return NaN;
   const sec = parseFloat(m[6]), whole = Math.floor(sec);
   return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], whole) / 1000 + (sec - whole);
}
function unquote(v) { return String(v).replace(/^\s*'?\s*|\s*'?\s*$/g, ""); }
function unitVector(ra, dec) {
   const a = ra * D2R, d = dec * D2R;
   return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
}
function angSep(ra1, dec1, ra2, dec2) {   // degrees
   const u = unitVector(ra1, dec1), v = unitVector(ra2, dec2);
   return Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) / D2R;
}
function gnomonic(ra, dec, ra0, dec0) {   // degrees -> standard coordinates (xi east, eta north), radians
   const da = (ra - ra0) * D2R, d = dec * D2R, d0 = dec0 * D2R;
   const D = Math.sin(d) * Math.sin(d0) + Math.cos(d) * Math.cos(d0) * Math.cos(da);
   return [Math.cos(d) * Math.sin(da) / D, (Math.sin(d) * Math.cos(d0) - Math.cos(d) * Math.sin(d0) * Math.cos(da)) / D];
}

// centre, pixel scale and the RA/Dec of every binned cell of one frame
function skySamples(pix2sky, W, H, bin, w, h) {
   const c = pix2sky(W / 2, H / 2), c2 = pix2sky(W / 2 + 100, H / 2);
   const s = { ra: c.ra, dec: c.dec, scale: angSep(c.ra, c.dec, c2.ra, c2.dec) / 100, cells: [] };
   for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) s.cells.push(pix2sky((x + 0.5) * bin, (y + 0.5) * bin));
   return s;
}

// frames [{name, v, w, h, t, sky}] -> solver problem, fields and runs
function prepare(frames, prm, log) {
   const N = frames.length, { w, h } = frames[0];
   const scale = frames[0].sky.scale, fov = scale * w * prm.bin;
   // fields: frames linked when their centres are closer than fieldSepFov field widths;
   // a field is everything connected through such links (independent of file order)
   const parent = frames.map((f, k) => k), field = [], centres = [], id = new Map();
   const root = k => { while (parent[k] != k) k = parent[k] = parent[parent[k]]; return k; };
   for (let i = 0; i < N; ++i) for (let j = i + 1; j < N; ++j)
      if (angSep(frames[i].sky.ra, frames[i].sky.dec, frames[j].sky.ra, frames[j].sky.dec) < prm.fieldSepFov * fov)
         parent[root(i)] = root(j);
   for (let i = 0; i < N; ++i) {
      const rt = root(i);
      if (!id.has(rt)) { id.set(rt, centres.length); centres.push(null); }
      field[i] = id.get(rt);
   }
   for (let j = 0; j < centres.length; ++j) {    // field centre = mean direction of its frames
      const m = [0, 0, 0];
      frames.forEach((f, i) => { if (field[i] == j) unitVector(f.sky.ra, f.sky.dec).forEach((u, a) => m[a] += u); });
      centres[j] = { ra: (Math.atan2(m[1], m[0]) / D2R + 360) % 360, dec: Math.atan2(m[2], Math.hypot(m[0], m[1])) / D2R };
   }
   const unit = scale * D2R * prm.bin, P = { w, h, frames: [] };
   let parity0 = 0;
   frames.forEach((F, i) => {                     // binned cells -> field tangent plane (binned-pixel units)
      const c = centres[field[i]], X = new Float64Array(w * h), Y = new Float64Array(w * h);
      F.sky.cells.forEach((p, k) => {
         const g = gnomonic(p.ra, p.dec, c.ra, c.dec);
         X[k] = g[0] / unit; Y[k] = g[1] / unit;
      });
      const right = [X[w - 1] - X[0], Y[w - 1] - Y[0]], down = [X[(h - 1) * w] - X[0], Y[(h - 1) * w] - Y[0]];
      const parity = Math.sign(right[0] * down[1] - right[1] * down[0]);
      if (i == 0) parity0 = parity;
      else if (parity != parity0) throw new Error(`mirrored astrometric solution in ${F.name}`);
      P.frames.push({ v: F.v, X, Y, right, field: field[i], t: F.t });
   });
   const order = frames.map((f, k) => k).sort((a, b) => frames[a].t - frames[b].t);
   const run = [];                               // runs: split on long gaps, field change or meridian flip
   let nRuns = 0;
   order.forEach((k, j) => {
      const p = order[j - 1];
      const flipped = (a, b) => a[0] * b[0] + a[1] * b[1] < 0;        // sensor x axis reversed on the sky
      if (j > 0 && (frames[k].t - frames[p].t > prm.runGapMin * 60 || field[k] != field[p] || flipped(P.frames[k].right, P.frames[p].right))) ++nRuns;
      run[k] = nRuns;
   });
   P.frames.forEach((F, i) => { F.run = run[i]; });
   const short = [...Array(nRuns + 1).keys()].filter(r => run.filter(x => x == r).length < 3);
   if (short.length > 0) log(`Warning: run(s) ${short.join(", ")} have fewer than 3 frames and constrain the map weakly; raise "New run after" if they belong together.`);
   // pointing order vs time: if a run's offsets follow time (raster or serpentine order), the
   // gradient-drift term becomes ambiguous with real curvature of the sensor map
   if (prm.driftOrder > 0) for (let r = 0; r <= nRuns; ++r) {
      const fr = P.frames.filter(f => f.run == r);
      if (fr.length < 5) continue;
      const ne = normalEquations(3), mean = a => a.reduce((t, x) => t + x, 0) / a.length;
      const pos = fr.map(f => [mean(f.X), mean(f.Y)]);
      const tm = fr.reduce((a, f) => a + f.t, 0) / fr.length;
      fr.forEach((f, j) => ne.add([1, ...pos[j]], f.t));
      const c = ne.solve();
      let tss = 0, rss = 0;
      fr.forEach((f, j) => { tss += (f.t - tm) ** 2; rss += (f.t - c[0] - c[1] * pos[j][0] - c[2] * pos[j][1]) ** 2; });
      const r2 = tss > 0 ? 1 - rss / tss : 0;
      if (r2 > 0.8) log(`Warning: run ${r}: pointing order follows time (R^2 = ${r2.toFixed(2)}). The gradient ` +
                         `drift cannot be separated from map curvature; shoot the positions in an irregular order, or choose a constant sky gradient.`);
   }
   return { P, centres, scale, nRuns: nRuns + 1, field, run };
}

// bilinear upsampling of one full-size row; binned cell centres at (k + 0.5) * bin,
// linear extrapolation beyond the outermost centres
function upsampleRow(G, w, h, bin, W, y, out) {
   const v = (y + 0.5) / bin - 0.5, y0 = Math.max(0, Math.min(h - 2, Math.floor(v))), fy = v - y0;
   for (let x = 0; x < W; ++x) {
      const u = (x + 0.5) / bin - 0.5, x0 = Math.max(0, Math.min(w - 2, Math.floor(u))), fx = u - x0, k = y0 * w + x0;
      out[x] = (1 - fy) * ((1 - fx) * G[k] + fx * G[k + 1]) + fy * ((1 - fx) * G[k + w] + fx * G[k + w + 1]);
   }
}
function normalizeMax(G) {
   const m = G.reduce((a, x) => x > a ? x : a, 0);
   return G.map(x => x / m);
}
// TAN WCS for a sky map written rotated 180 deg (north up, east left)
function skyWCS(sky, centre, unitDeg) {
   return [["CTYPE1", "'RA---TAN'"], ["CTYPE2", "'DEC--TAN'"],
           ["CRVAL1", centre.ra.toFixed(8)], ["CRVAL2", centre.dec.toFixed(8)],
           ["CRPIX1", (sky.x0 + sky.nx).toFixed(4)], ["CRPIX2", (1 - sky.y0).toFixed(4)],
           ["CD1_1", (-unitDeg).toExponential(10)], ["CD1_2", "0"], ["CD2_1", "0"], ["CD2_2", unitDeg.toExponential(10)]];
}

// ---------------------------------------------------------------------------
// PixInsight layer: loading and output
// ---------------------------------------------------------------------------
function log(s) { console.writeln(s); CoreApplication.processEvents(); }

function checkAbort() {               // Pause/Abort button of the process console
   CoreApplication.processEvents();
   if (console.abortRequested) throw new Error("aborted");
}

// Bin w x h cells of size bin with an iterative k-sigma clipped mean, using the image's own
// statistics over a selected rectangle. Start: median and MAD; then mean and standard deviation
// of the samples within m +/- k*s. Unbiased for skewed (photon) noise, robust to stars.
function binClipped(img, bin, w, h, k) {
   const v = new Float64Array(w * h);
   for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
      img.rangeClippingEnabled = false;
      img.selectedRect = new Rect(x * bin, y * bin, (x + 1) * bin, (y + 1) * bin);
      let m = img.median(), s = 1.4826 * img.MAD(m);
      for (let it = 0; it < 5 && s > 0; ++it) {
         img.rangeClipLow = m - k * s;
         img.rangeClipHigh = m + k * s;
         img.rangeClippingEnabled = true;
         m = img.mean();
         s = img.stdDev();
      }
      v[y * w + x] = m;
   }
   img.resetSelections();
   return v;
}

function loadFrame(path, prm) {
   const win = ImageWindow.open(path)[0], img = win.mainView.image, W = img.width, H = img.height;
   try {
      const w = Math.floor(W / prm.bin), h = Math.floor(H / prm.bin), name = File.extractName(path), kw = {};
      for (const k of win.keywords) kw[k.name.trim()] = unquote(k.value);
      const t = parseDate(kw["DATE-OBS"]);
      if (!isFinite(t)) throw new Error("no usable DATE-OBS");
      if (!win.hasAstrometricSolution) throw new Error("no astrometric solution (plate-solve it first)");
      const sky = skySamples((x, y) => { const p = win.imageToCelestial(new Point(x, y)); return { ra: p.x, dec: p.y }; },
                             W, H, prm.bin, w, h);
      const ped = parseFloat(kw["PEDESTAL"] || "0") / 65535;
      const v = binClipped(img, prm.bin, w, h, prm.binClip).map(x => x - ped > 0 ? x - ped : NaN);
      log(`  ${name}: ${W}x${H} -> ${w}x${h}, centre RA ${sky.ra.toFixed(4)} Dec ${sky.dec.toFixed(4)}` +
          (ped > 0 ? `, pedestal ${(ped * 65535).toFixed(1)} DN removed` : ""));
      return { path, name, v, w, h, W, H, t, sky };
   } finally {
      win.forceClose();
   }
}

function newWindow(id, w, h, data, keywords) {
   const win = new ImageWindow(w, h, 1, 32, true, false, id);
   win.mainView.beginProcess(UndoFlag.NoSwapFile);
   win.mainView.image.setSamples(Float32Array.from(data, x => isFinite(x) ? x : 0), new Rect(0, 0, w, h), 0);
   win.mainView.endProcess();
   if (keywords) {
      win.keywords = keywords.map(([name, value]) => new FITSKeyword(name, value, ""));
      win.regenerateAstrometricSolution();
   }
   win.show();
}

function fullSizeWindow(id, G, w, h, bin, W, H) {
   const win = new ImageWindow(W, H, 1, 32, true, false, id), row = new Float32Array(W), tmp = new Float64Array(W);
   win.mainView.beginProcess(UndoFlag.NoSwapFile);
   const img = win.mainView.image;
   let max = 0;                               // extrapolated edges can exceed the binned maximum
   for (let y = 0; y < H; ++y) { upsampleRow(G, w, h, bin, W, y, tmp); max = tmp.reduce((a, x) => x > a ? x : a, max); }
   for (let y = 0; y < H; ++y) {
      upsampleRow(G, w, h, bin, W, y, tmp);
      for (let x = 0; x < W; ++x) row[x] = Math.min(1, tmp[x] / max);
      img.setSamples(row, new Rect(0, y, W, y + 1), 0);
   }
   win.mainView.endProcess();
   win.show();
}

// ---------------------------------------------------------------------------
// Solving groups of frames, comparing results
// ---------------------------------------------------------------------------
const SPLIT = { none: 0, time: 1, patch: 2 };

function splitFrames(frames, prm) {   // -> [{ label, frames }]
   const byTime = [...frames].sort((a, b) => a.t - b.t), n = byTime.length, p = prm.parts;
   if (prm.split == SPLIT.time)
      return Array.from({ length: p }, (_, j) =>
         ({ label: `part ${j + 1} of ${p}`, frames: byTime.slice(Math.round(j * n / p), Math.round((j + 1) * n / p)) }));
   if (prm.split == SPLIT.patch) {
      const { field, centres } = prepare(byTime, prm, () => {});
      return centres.map((c, j) => ({ label: `patch RA ${(c.ra / 15).toFixed(2)}h Dec ${c.dec.toFixed(1)}`, frames: byTime.filter((f, i) => field[i] == j) }));
   }
   return [{ label: "all", frames: byTime }];
}

// centre-to-corner difference of a map, percent
function bowl(G, w, h) {
   let c = 0, nc = 0, e = 0, ne = 0;
   for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
      const dx = x - (w - 1) / 2, dy = y - (h - 1) / 2, r2 = 4 * (dx * dx + dy * dy) / ((w - 1) ** 2 + (h - 1) ** 2), g = Math.log(G[y * w + x]);
      if (r2 < 0.09) { c += g; ++nc; } else if (r2 > 0.72) { e += g; ++ne; }
   }
   return 100 * (c / nc - e / ne);
}

function solveGroup(group, prm) {
   const { frames } = group, f0 = frames[0];
   if (frames.length < 4) throw new Error(`${group.label}: ${frames.length} subs, at least 4 are needed (10 at different offsets recommended)`);
   log(`<br><b>${group.label}</b>`);
   const prep = prepare(frames, prm, log), out = solve(prep.P, prm, log, checkAbort);
   const stats = frames.map((f, i) => ({ path: f.path, level: out.levels[i], transparency: out.transparency[i],
                                         residual: out.frameRMS[i], excess: out.frameRMS[i] / out.cellNoise[i] }));
   log("<br><b>Per-frame results</b> (excess: residual relative to the noise of the frame, usually below 1 for an even sky):");
   frames.forEach((f, i) => {
      const s = stats[i];
      log(`  ${f.name}  field ${prep.field[i]}  run ${prep.run[i]}  level ${(65535 * s.level).toFixed(1)} DN  transparency ${s.transparency.toFixed(2)}` +
          `  residual ${(100 * s.residual).toFixed(3)}%  excess ${s.excess.toFixed(2)}  ${frameNote(s)}`);
   });
   for (const d of out.drift) log(`  run ${d.run} gradient drift (order ${d.power}): x ${d.x.toFixed(4)}  y ${d.y.toFixed(4)}`);
   for (const g of out.gradients) log(`  run ${g.run} gradient relative to the field's average: x ${g.x.toFixed(4)}  y ${g.y.toFixed(4)}`);
   const G = normalizeMax(out.G), range = 100 * (1 - G.reduce((a, x) => Math.min(a, x), Infinity));
   log(`Correction range (plane removed): ${range.toFixed(2)}%`);
   let error = null, rms = NaN, bowlError = NaN;
   if (prm.jackknife > 1) {
      const maps = jackknife(prep.P, prm, prm.jackknife, (j, J) => log(`uncertainty estimate ${j}/${J} ...`), checkAbort);
      error = Float64Array.from(maps[0], (x, k) => jackknifeError(maps.map(m => m[k])));
      bowlError = jackknifeError(maps.map(m => bowl(m, f0.w, f0.h)));
      rms = 100 * Math.sqrt(error.reduce((a, e) => a + e * e, 0) / error.length);
      log(`Correction uncertainty (1 sigma, frame-to-frame): ${rms.toFixed(3)}% RMS`);
   }
   return { label: group.label, stats, G, error, rms, range, bowl: bowl(G, f0.w, f0.h), bowlError, level: 65535 * out.levels.reduce((a, x) => a + x, 0) / frames.length,
            w: f0.w, h: f0.h, W: f0.W, H: f0.H, bin: prm.bin, superflat: normalizeMax(plainSuperflat(prep.P)),
            skies: out.skies.map((sk, i) => ({ nx: sk.nx, ny: sk.ny, v: normalizeMax(sk.v).reverse(),    // rotated 180 deg: north up, east left
                                               wcs: skyWCS(sk, prep.centres[i], prep.scale * prm.bin) })) };
}

function frameNote(s) { return s.excess > 1.05 ? "uneven sky?" : ""; }   // an even loss of transparency is modelled, so harmless

function createImages(r, prm) {
   const id = `_r${r.id}`;
   if (prm.outFull) fullSizeWindow("flat_correction" + id, r.G, r.w, r.h, r.bin, r.W, r.H);
   if (prm.outBinned) newWindow("flat_correction_bin" + id, r.w, r.h, r.G);
   if (prm.outError && r.error) newWindow("flat_correction_error" + id, r.w, r.h, r.error);
   if (prm.outSky) r.skies.forEach((sk, i) => newWindow("sky_map" + id + (r.skies.length > 1 ? `_${i + 1}` : ""), sk.nx, sk.ny, sk.v, sk.wcs));
   if (prm.outSuperflat) newWindow("plain_superflat" + id, r.w, r.h, r.superflat);
}

function bowlText(r) { return r.bowl.toFixed(2) + (isFinite(r.bowlError) ? ` \u00b1 ${r.bowlError.toFixed(2)}%` : "%"); }

function compareResults(a, b) {       // -> { diff: a / b - 1, text }
   if (a.w != b.w || a.h != b.h) throw new Error("the two results have different sizes");
   const d = a.G.map((g, k) => Math.log(g / b.G[k])), mean = d.reduce((s, x) => s + x, 0) / d.length;
   const diff = d.map(x => x - mean), rms = 100 * Math.sqrt(diff.reduce((s, x) => s + x * x, 0) / diff.length);
   const max = 100 * diff.reduce((s, x) => Math.max(s, Math.abs(x)), 0), expected = Math.hypot(a.rms, b.rms);
   let text = `<b>r${a.id} against r${b.id}</b>: difference ${rms.toFixed(3)}% RMS, ${max.toFixed(2)}% at most` +
              (isFinite(expected) ? `; the uncertainties predict ${expected.toFixed(3)}% RMS` : "") +
              `.<br/>Centre to corners: ${bowlText(a)} at ${a.level.toFixed(0)} DN, ${bowlText(b)} at ${b.level.toFixed(0)} DN.`;
   const change = Math.abs(a.bowl - b.bowl), sigma = Math.hypot(a.bowlError, b.bowlError);
   if (change < 2 * sigma) text += " No significant change.";
   else if (isFinite(sigma) && Math.abs(a.level / b.level - 1) > 0.1) {   // additive error e: bowl = flat error + e / level
      const d = 100 * (1 / a.level - 1 / b.level), e = (a.bowl - b.bowl) / d;
      text += ` The change is significant. If an additive error (dark, bias) caused it, that error is ${(e < 0 ? "\u2212" : "+") + Math.abs(e).toFixed(2)} \u00b1 ${(sigma / Math.abs(d)).toFixed(2)} DN,` +
              " centre minus corners. Other pairs must then give the same value, sign included; otherwise the cause is something else, such as uneven sky or stray light.";
   } else if (isFinite(sigma)) text += " The change is significant.";
   return { diff, text };
}

// ---------------------------------------------------------------------------
// Dialog
// ---------------------------------------------------------------------------
class SkyFlatDialog extends Dialog {
   constructor(prm) {
      super();
      this.prm = prm;
      this.frames = new Map();        // loaded subs by path, kept until bin or binClip changes
      this.results = [];
      this.request = null;            // work for main(), done with the dialog hidden

      this.buildSubs();
      this.buildSettings();
      this.buildResults();

      const reset = this.toolButton(":/icons/reload.png", "Reset all settings to their defaults.", () => { Object.assign(this.prm, PARAMS); this.showSettings(); });
      const close = this.pushButton("Close", ":/icons/close.png", "Close the window. Subs and results that were not saved as images are discarded.", () => this.ok());

      this.sizer = new VerticalSizer;
      this.sizer.margin = 8;
      this.sizer.spacing = 6;
      this.sizer.add(this.subs_GroupBox, 100);
      this.sizer.add(this.settings_GroupBox);
      this.sizer.add(this.advanced_Bar);
      this.sizer.add(this.advanced_Section);
      this.sizer.add(this.results_GroupBox, 50);
      this.sizer.add(this.row(reset, null, close));
      this.advanced_Section.hide();

      this.windowTitle = `Sky Flat Correction ${VERSION}`;
      this.showSettings();
      this.updateSubs();
      this.updateResults();
      this.ensureLayoutUpdated();
      this.adjustToContents();
   }

   // --- small helpers ---
   toolButton(icon, tip, action) {
      const b = new ToolButton(this);
      b.icon = this.scaledResource(icon);
      b.setScaledFixedSize(24, 24);
      b.toolTip = `<p>${tip}</p>`;
      b.onClick = action;
      return b;
   }
   pushButton(text, icon, tip, action) {
      const b = new PushButton(this);
      b.text = text;
      b.icon = this.scaledResource(icon);
      b.toolTip = `<p>${tip}</p>`;
      b.onClick = action;
      return b;
   }
   row(...items) {                    // null = stretch
      const s = new HorizontalSizer;
      s.spacing = 6;
      for (const i of items) if (i === null) s.addStretch(); else s.add(i);
      return s;
   }
   group(title, ...items) {           // [item, stretch factor] or item
      const g = new GroupBox(this);
      g.title = title;
      g.sizer = new VerticalSizer;
      g.sizer.margin = 6;
      g.sizer.spacing = 4;
      for (const i of items) if (Array.isArray(i)) g.sizer.add(i[0], i[1]); else g.sizer.add(i);
      return g;
   }
   table(headers, lines, tip) {
      const t = new TreeBox(this);
      t.alternateRowColor = true;
      t.multipleSelection = true;
      t.rootDecoration = false;
      t.headerVisible = true;
      t.numberOfColumns = headers.length;
      headers.forEach((s, i) => t.setHeaderText(i, s));
      t.setMinSize(this.logicalPixelsToPhysical(760), this.font.pixelSize * lines);
      t.toolTip = `<p>${tip}</p>`;
      return t;
   }
   label(text) {
      const l = new Label(this);
      l.text = text;
      l.textAlignment = TextAlignment.Right | TextAlignment.VertCenter;
      return l;
   }
   combo(key, items, tip) {
      const c = new ComboBox(this);
      c.editEnabled = false;
      for (const i of items) c.addItem(i);
      c.toolTip = `<p>${tip}</p>`;
      c.onItemSelected = i => { this.prm[key] = i; this.showSettings(); };
      this.controls.push(() => { c.currentItem = this.prm[key]; });
      return c;
   }
   spin(key, min, max, tip) {
      const s = new SpinBox(this);
      s.setRange(min, max);
      s.toolTip = `<p>${tip}</p>`;
      s.onValueUpdated = v => { this.prm[key] = v; };
      this.controls.push(() => { s.value = this.prm[key]; });
      return s;
   }
   check(key, text, tip) {
      const c = new CheckBox(this);
      c.text = text;
      c.toolTip = `<p>${tip}</p>`;
      c.onCheck = v => { this.prm[key] = v; };
      this.controls.push(() => { c.checked = this.prm[key]; });
      return c;
   }
   edit(key, text, min, max, precision, tip) {
      const e = new NumericEdit(this);
      e.setReal(precision > 0);
      e.setRange(min, max);
      if (precision > 0) e.setPrecision(precision);
      e.label.text = text;
      e.label.textAlignment = TextAlignment.Right | TextAlignment.VertCenter;
      e.label.minWidth = this.font.width("Transparency prior:M");
      e.toolTip = `<p>${tip}</p>`;
      e.onValueUpdated = v => { this.prm[key] = v; };
      this.controls.push(() => { e.setValue(this.prm[key]); });
      return e;
   }
   message(text) { new MessageBox(`<p>${text}</p>`, "Sky Flat Correction", StdIcon.Error, StdButton.Ok).execute(); }
   nodes(tree) { return Array.from({ length: tree.numberOfChildren }, (_, i) => tree.child(i)); }

   // --- subs ---
   buildSubs() {
      this.subs_TreeBox = this.table(["Sub", "Time (UTC)", "Sky (DN)", "Transparency", "Residual", "Excess", "Note"], 16,
         "Calibrated, plate-solved, NOT registered subs of one filter. Only checked subs are used.</p>" +
         "<p><b>Excess</b>: residual relative to the noise of the sub. Usually below 1 for an even sky; clouds or patchy haze raise it. " +
         "<b>Transparency</b>: contrast of the sky structure, relative to the average of the subs solved together. For information only: an even loss does no harm, and the figure is rough in empty patches. The figures are from the latest solve of each sub.");
      this.subs_TreeBox.onNodeUpdated = () => this.updateSubsTitle();
      const setSelected = on => { for (const n of this.subs_TreeBox.selectedNodes) n.checked = on; this.updateSubsTitle(); };
      this.subs_GroupBox = this.group("Subs", [this.subs_TreeBox, 100], this.row(
         this.toolButton(":/icons/add.png", "Add subs.", () => this.addSubs()),
         this.toolButton(":/icons/delete.png", "Remove the selected subs from the list.", () => {
            for (const n of [...this.subs_TreeBox.selectedNodes]) this.subs_TreeBox.remove(this.subs_TreeBox.childIndex(n));
            this.updateSubsTitle();
         }),
         this.pushButton("Check", ":/browser/enabled.png", "Use the selected subs.", () => setSelected(true)),
         this.pushButton("Uncheck", ":/browser/disabled.png", "Leave out the selected subs, without removing them.", () => setSelected(false)),
         this.pushButton("Uncheck noted", ":/browser/disabled.png", "Leave out all subs that have a note.", () => {
            for (const n of this.nodes(this.subs_TreeBox)) if (n.text(6) != "") n.checked = false;
            this.updateSubsTitle();
         }), null));
   }
   addSubs() {
      const ofd = new OpenFileDialog;
      ofd.multipleSelections = true;
      ofd.caption = "Select calibrated, plate-solved subs of one filter";
      ofd.filters = [["Images", "*.xisf", "*.fit", "*.fits", "*.fts"]];
      if (!ofd.execute()) return;
      const known = new Set(this.nodes(this.subs_TreeBox).map(n => n.path));
      for (const path of ofd.filePaths) if (!known.has(path)) {
         const n = new TreeBoxNode(this.subs_TreeBox);
         n.path = path;
         n.checkable = true;
         n.checked = true;
         n.setText(0, File.extractName(path));
         n.setToolTip(0, path);
      }
      this.updateSubs();
   }
   updateSubsTitle() {
      const nodes = this.nodes(this.subs_TreeBox);
      this.subs_GroupBox.title = `Subs (${nodes.filter(n => n.checked).length} of ${nodes.length} checked)`;
   }
   updateSubs() {
      const last = new Map();
      for (const r of this.results) for (const s of r.stats) last.set(s.path, s);
      for (const n of this.nodes(this.subs_TreeBox)) {
         const f = this.frames.get(n.path), s = last.get(n.path);
         n.setText(1, f ? new Date(f.t * 1000).toISOString().slice(0, 19).replace("T", " ") : "");
         n.setText(2, s ? (65535 * s.level).toFixed(1) : "");
         n.setText(3, s ? s.transparency.toFixed(2) : "");
         n.setText(4, s ? `${(100 * s.residual).toFixed(3)}%` : "");
         n.setText(5, s ? s.excess.toFixed(2) : "");
         n.setText(6, n.error || (s ? frameNote(s) : ""));
      }
      for (let c = 0; c < 7; ++c) this.subs_TreeBox.adjustColumnWidthToContents(c);
      this.updateSubsTitle();
   }

   // --- settings ---
   buildSettings() {
      this.controls = [];             // functions that show the current parameters
      const split = this.combo("split", ["All subs together", "By time, in parts", "By patch"],
         "Solve all checked subs together, or in separate groups that can be compared.</p><p><b>By time</b>: equal parts in the order of the exposures, " +
         "to check that the result does not depend on sky level, altitude or gradients. With several rounds of offsets, use one part per round.</p>" +
         "<p><b>By patch</b>: one group per area of the sky, to check that it does not depend on the stars.");
      this.parts_SpinBox = this.spin("parts", 2, 10, "Number of parts.");
      const drift = this.combo("driftOrder", ["Constant", "Linear drift", "Quadratic drift"],
         "How the sky gradient may change during a run. Linear suits most sessions; quadratic needs at least two full rounds of offsets.");
      const jack = this.spin("jackknife", 0, 20, "Number of extra solves for the uncertainty estimate; 0 = none. Each one takes about as long as the solve itself.");
      this.settings_GroupBox = this.group("Solve", this.row(this.label("Groups:"), split, this.parts_SpinBox, this.label("  Sky gradient:"), drift,
         this.label("  Uncertainty solves:"), jack, null, this.pushButton("Run", ":/icons/execute.png",
            "Load the checked subs and solve. The window is hidden meanwhile; use Pause/Abort on the process console to stop.", () => this.startRun())));

      const e = (...a) => this.edit(...a), columns = [
         [e("bin", "Bin size:", 16, 256, 0, "Pixels per cell. 64 is plenty for a smooth map; finer bins gain nothing and take longer."),
          e("binClip", "Star clipping:", 2, 10, 1, "Sigma clipping of the pixels in each cell. 4 is unbiased for photon noise."),
          e("smoothSensor", "Smooth correction:", 0, 1000, 1, "Smoothness of the correction, independent of the bin size. 15-20 for very faint filters without steep corners."),
          e("smoothSky", "Smooth sky:", 0, 100, 2, "Smoothness of the sky map.")],
         [e("clip", "Reject beyond:", 0, 50, 1, "Reject cells beyond this many sigma; 0 = off."),
          e("robustK", "Weight down from:", 0.5, 10, 1, "Reduce the weight of cells beyond this many sigma (Huber)."),
          e("robustPasses", "Passes:", 1, 10, 0, "Passes that refine the model and the weights. At least 2 recommended."),
          e("iterations", "Max. iterations:", 100, 100000, 0, "Limit for each pass; it stops earlier once converged.")],
         [e("transpPrior", "Transparency prior:", 0, 1000, 2, "How strongly the transparency of each sub is held at 1."),
          e("gradPrior", "Gradient prior:", 0, 1000, 1, "How strongly sky gradients are held at 0. Matters only for very short runs."),
          e("runGapMin", "New run after:", 5, 1440, 0, "A gap longer than this many minutes starts a new run, with its own gradient. So does a meridian flip."),
          e("fieldSepFov", "Patch distance:", 0.1, 10, 1, "Subs closer than this many field widths belong to the same patch.")]];
      this.advanced_Section = new Control(this);
      this.advanced_Section.sizer = new HorizontalSizer;
      this.advanced_Section.sizer.spacing = 12;
      for (const c of columns) {
         const s = new VerticalSizer;
         s.spacing = 4;
         for (const x of c) s.add(x);
         this.advanced_Section.sizer.add(s);
      }
      this.advanced_Section.sizer.addStretch();
      this.advanced_Bar = new SectionBar(this, "Advanced");
      this.advanced_Bar.setSection(this.advanced_Section);
      this.advanced_Bar.onToggleSection = (bar, begin) => { if (!begin) this.adjustToContents(); };
   }
   showSettings() {
      for (const show of this.controls) show();
      this.parts_SpinBox.enabled = this.prm.split == SPLIT.time;
   }
   startRun() {
      const nodes = this.nodes(this.subs_TreeBox).filter(n => n.checked);
      if (nodes.length < 4) { this.message("Check at least 4 subs (10 at different offsets recommended)."); return; }
      this.request = () => this.run(nodes);
      this.hide();
   }
   run(nodes) {                       // called by main() with the dialog hidden
      const prm = this.prm, t0 = Date.now(), key = `${prm.bin} ${prm.binClip}`;
      if (this.frameKey != key) { this.frames.clear(); this.frameKey = key; }
      for (const n of nodes) n.error = "";
      for (const n of nodes) if (!this.frames.has(n.path)) {
         checkAbort();
         try { this.frames.set(n.path, loadFrame(n.path, prm)); } catch (e) { n.error = e.message; console.criticalln(`${n.path}: ${e.message}`); }
      }
      const f0 = nodes.map(n => this.frames.get(n.path)).find(f => f);
      for (const n of nodes) {
         const f = this.frames.get(n.path);
         if (f && (f.W != f0.W || f.H != f0.H)) n.error = `different image size (${f.W}x${f.H})`;
      }
      const bad = nodes.filter(n => n.error).length;
      if (bad > 0) throw new Error(`${bad} of the checked subs can't be used. See the Note column; fix or uncheck them.`);
      const t1 = Date.now(), solved = splitFrames(nodes.map(n => this.frames.get(n.path)), prm).map(g => solveGroup(g, prm));
      for (const r of solved) { r.id = 1 + this.results.length; this.results.push(r); }
      this.newResults = solved;
      log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)} s (loading ${((t1 - t0) / 1000).toFixed(1)} s).`);
   }

   // --- results ---
   buildResults() {
      this.results_TreeBox = this.table(["Result", "Subs used", "Count", "Sky (DN)", "Range", "Centre-corner", "Uncertainty"], 8,
         "One line per solve, kept until the window is closed.</p><p><b>Range</b>: full range of the correction. <b>Centre-corner</b>: mean difference between " +
         "the centre and the corners, with its uncertainty. <b>Uncertainty</b>: 1 sigma, from the scatter between subs; it does not include errors common to all of them.");
      this.compare_Label = new Label(this);
      this.compare_Label.useRichText = true;
      this.compare_Label.wordWrapping = true;
      this.results_GroupBox = this.group("Results", [this.results_TreeBox, 100], this.compare_Label, this.row(
         this.pushButton("Compare", ":/icons/picture-contrast.png", "Compare two selected results and create an image of the difference (0.5 = equal).", () => this.compare()),
         null, this.check("outFull", "Correction", "Full-size correction. Multiply it into the master flat with PixelMath."),
         this.check("outBinned", "Binned", "The correction as solved, one pixel per cell."),
         this.check("outError", "Uncertainty", "1-sigma uncertainty of the binned correction."),
         this.check("outSky", "Sky map", "The sky without the flat error, north up, with an astrometric solution."),
         this.check("outSuperflat", "Plain superflat", "Simple average of the subs, for comparison."),
         this.pushButton("Create images", ":/icons/ok.png", "Create the checked images for the selected results.", () => this.create())));
   }
   selectedResults() { return this.results_TreeBox.selectedNodes.map(n => n.result).sort((a, b) => a.id - b.id); }
   updateResults() {
      for (const r of this.newResults || []) {
         const n = new TreeBoxNode(this.results_TreeBox);
         n.result = r;
         [`r${r.id}`, r.label, `${r.stats.length}`, r.level.toFixed(1), `${r.range.toFixed(2)}%`, bowlText(r),
          isFinite(r.rms) ? `${r.rms.toFixed(3)}%` : ""].forEach((s, i) => n.setText(i, s));
      }
      if (this.newResults) for (const n of this.nodes(this.results_TreeBox)) n.selected = this.newResults.includes(n.result);
      this.newResults = null;
      for (let c = 0; c < 7; ++c) this.results_TreeBox.adjustColumnWidthToContents(c);
   }
   compare() {
      const sel = this.selectedResults();
      if (sel.length != 2) { this.message("Select two results to compare."); return; }
      this.request = () => {
         const [a, b] = sel, { diff, text } = compareResults(a, b);
         log(`<br>${text.replaceAll("<br/>", "<br>")}`);
         this.compare_Label.text = text;
         newWindow(`difference_r${a.id}_r${b.id}`, a.w, a.h, diff.map(x => 0.5 + x));
      };
      this.hide();
   }
   create() {
      const sel = this.selectedResults();
      if (sel.length == 0) { this.message("Select one or more results."); return; }
      this.request = () => sel.forEach(r => { checkAbort(); createImages(r, this.prm); });
      this.hide();
   }
}

function loadSettings() {
   const s = Settings.read(SETTINGS_KEY, DataType.UTF16String);
   return { ...PARAMS, ...(Settings.lastReadOK && s ? JSON.parse(s) : {}) };
}

function main() {
   CoreApplication.ensureMinimumVersion(1, 9, 6, 0, 1717);
   const prm = loadSettings(), dialog = new SkyFlatDialog(prm);
   for (;;) {                         // work is done here, with the dialog hidden; the same dialog then comes back
      dialog.execute();
      Settings.write(SETTINGS_KEY, DataType.UTF16String, JSON.stringify(prm));
      const work = dialog.request;
      dialog.request = null;
      if (!work) return;
      console.show();
      console.abortEnabled = true;
      try { work(); } catch (e) {
         console.criticalln(`SkyFlatCorrection: ${e.message}`);
         if (!console.abortRequested) dialog.message(e.message);
      }
      if (console.abortRequested) console.resetStatus();   // an abort request stays set until cleared
      console.abortEnabled = false;
      dialog.updateSubs();
      dialog.updateResults();
   }
}

main();
