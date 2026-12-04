// Personal models trained in the browser from the player's own recordings:
//   - ShapeModel: hand shape (open, fist, point, two, pinch×4, relaxed) by
//     k-nearest-neighbours over 31 rotation- and mirror-invariant features of
//     the 21 metric hand landmarks (joint angles, spreads, tip distances).
//   - ridge regression (gaze: eye features + head pose → screen point).
// Framework-free; everything stays on this machine (localStorage).
(function () {
  const G = window.GESTURE = window.GESTURE || {};
  const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
  const len = (v) => Math.hypot(v[0], v[1], v[2]);
  const ang = (a, b) => { const l = (len(a) * len(b)) || 1; return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l))); };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  const CHAINS = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [0, 9, 10, 11, 12], [0, 13, 14, 15, 16], [0, 17, 18, 19, 20]];
  const NF = 31;
  // w: 21 world landmarks {x,y,z} (metres). Same output for a left or right hand.
  G.shapeFeatures = function (w) {
    const f = new Float32Array(NF);
    let k = 0;
    const ps = dist(w[9], w[0]) || 0.09;
    for (const c of CHAINS) {                                  // 15 flexion angles
      for (let j = 0; j < 3; j++) f[k++] = ang(sub(w[c[j + 1]], w[c[j]]), sub(w[c[j + 2]], w[c[j + 1]]));
    }
    f[k++] = ang(sub(w[2], w[1]), sub(w[6], w[5]));            // 4 spreads
    f[k++] = ang(sub(w[6], w[5]), sub(w[10], w[9]));
    f[k++] = ang(sub(w[10], w[9]), sub(w[14], w[13]));
    f[k++] = ang(sub(w[14], w[13]), sub(w[18], w[17]));
    for (const i of [8, 12, 16, 20]) f[k++] = dist(w[4], w[i]) / ps * 1.5;   // 4 thumb→tip (pinches)
    for (const i of [4, 8, 12, 16, 20]) f[k++] = dist(w[0], w[i]) / ps;      // 5 tip→wrist
    for (const i of [5, 9, 17]) f[k++] = dist(w[4], w[i]) / ps;              // 3 thumb→knuckles
    return f;
  };
  // Plausibility rules per class, on the calibrated finger extensions (0 fist … 1
  // open) and the thumb→fingertip distances (features 19–22). Returns the
  // samples worth learning from; also prunes far outliers within each class.
  G.cleanShapeSamples = function (samples) {
    const ok = {
      relaxed: () => true,
      open: (s, e) => e.avg > 0.55,
      fist: (s, e) => e.avg < 0.45 && e.x[0] < 0.6,
      point: (s, e) => e.x[0] > 0.45 && e.x[0] - (e.x[1] + e.x[2] + e.x[3]) / 3 > 0.25,
      two: (s, e) => e.x[0] > 0.45 && e.x[1] > 0.45 && (e.x[2] + e.x[3]) / 2 < Math.min(e.x[0], e.x[1]) - 0.2,
    };
    const pinchOk = (n) => (s) => { const d = [19, 20, 21, 22].map(i => s.f[i]); const m = Math.min(...d); return d[n] === m && d[n] < 0.9; };
    for (let n = 0; n < 4; n++) ok['pinch' + n] = pinchOk(n);
    const by = {}, dropped = {};
    for (const s of samples) (by[s.y] = by[s.y] || []).push(s);
    const out = [];
    for (const c in by) {
      const a = by[c];
      const rule = ok[c] || (() => true);
      let good = a.filter(s => { if (!s.ext) return true; const x = s.ext; return rule(s, { x, avg: (x[0] + x[1] + x[2] + x[3]) / 4 }); });
      if (good.length < a.length * 0.3 || good.length < 12) good = a;      // this player's version of the shape: trust the recording
      // outliers: far from the class median (robust, per feature scale)
      const med = [], mad = [];
      for (let i = 0; i < NF; i++) {
        const v = good.map(s => s.f[i]).sort((p, q) => p - q);
        med[i] = v[v.length >> 1];
        const dv = v.map(x => Math.abs(x - med[i])).sort((p, q) => p - q);
        mad[i] = dv[dv.length >> 1] + 0.05;
      }
      const dist = good.map(s => { let d = 0; for (let i = 0; i < NF; i++) d += ((s.f[i] - med[i]) / mad[i]) ** 2; return Math.sqrt(d); });
      const sd = dist.slice().sort((p, q) => p - q), cut = sd[Math.floor(sd.length * 0.5)] * 2.2;
      const kept = good.filter((s, i) => dist[i] <= cut);
      dropped[c] = a.length - kept.length;
      out.push(...kept);
    }
    return { samples: out, dropped };
  };
  G.SHAPES = ['relaxed', 'open', 'fist', 'point', 'two', 'pinch0', 'pinch1', 'pinch2', 'pinch3'];

  class ShapeModel {
    constructor(o) {
      o = o || {};
      this.classes = o.classes || G.SHAPES.slice();
      this.mean = o.mean || null; this.std = o.std || null;
      this.X = o.X ? o.X.map(r => Float32Array.from(r)) : [];
      this.y = o.y || [];
      this.reject = o.reject || 3;
      this.k = o.k || 7;
      this.acc = o.acc ?? null;            // held-out accuracy at training time
      this.confusion = o.confusion || null;
    }
    get trained() { return this.X.length > 20 && !!this.mean; }
    _norm(f) { const o = new Float32Array(NF); for (let i = 0; i < NF; i++) o[i] = (f[i] - this.mean[i]) / this.std[i]; return o; }
    // samples: [{f: Float32Array, y: label}]
    fit(samples, perClass = 140) {
      // 1) sanity: drop frames that plainly contradict the asked-for shape
      //    (a fist "open" sample, a pinch where another finger is closest to the
      //    thumb…) — unless that would throw away most of a class, in which case
      //    this player's shape just looks different and we keep it as recorded.
      const clean = G.cleanShapeSamples(samples);
      const by = {};
      for (const s of clean.samples) (by[s.y] = by[s.y] || []).push(s);
      const keep = [];
      for (const c of Object.keys(by)) {
        const a = by[c], step = Math.max(1, a.length / perClass);
        for (let i = 0; i < a.length && keep.length < 1e5; i += step) keep.push(a[Math.floor(i)]);
      }
      this.classes = G.SHAPES.filter(c => by[c]);
      const n = keep.length;
      const mean = new Float32Array(NF), std = new Float32Array(NF);
      for (const s of keep) for (let i = 0; i < NF; i++) mean[i] += s.f[i] / n;
      for (const s of keep) for (let i = 0; i < NF; i++) std[i] += (s.f[i] - mean[i]) ** 2 / n;
      for (let i = 0; i < NF; i++) std[i] = Math.sqrt(std[i]) + 0.05;
      this.mean = Array.from(mean); this.std = Array.from(std);
      // honest held-out check: train on one pass, test on the other (and swap).
      // Neighbouring frames are near-copies, so a random split would always say 100%.
      const passes = [...new Set(keep.map(s => s.pass ?? 0))];
      const folds = passes.length > 1 ? passes.map(p => [keep.filter(s => (s.pass ?? 0) !== p), keep.filter(s => (s.pass ?? 0) === p)])
        : [[keep.filter((s, i) => (i % 40) < 30), keep.filter((s, i) => (i % 40) >= 30)]];
      const conf = {}; let ok = 0, tot = 0;
      const nn = [];
      for (const [tr, te] of folds) {
        if (!tr.length || !te.length) continue;
        this.X = tr.map(s => this._norm(s.f)); this.y = tr.map(s => s.y);
        this.reject = 99;
        for (const s of te) {
          const r = this.predict(s.f, true);
          (conf[s.y] = conf[s.y] || {})[r.label] = ((conf[s.y] || {})[r.label] || 0) + 1;
          tot++;
          if (r.label === s.y) { ok++; nn.push(r.d1); }
        }
      }
      this.acc = tot ? ok / tot : null;
      this.confusion = conf;
      // per-class recall → which shapes this player should redo
      this.perClass = {};
      for (const c of this.classes) { const row = conf[c] || {}; const n = Object.values(row).reduce((a, b) => a + b, 0); this.perClass[c] = n ? (row[c] || 0) / n : null; }
      this.dropped = clean.dropped;
      // reject threshold: well past the usual nearest-neighbour distance
      nn.sort((a, b) => a - b);
      this.reject = nn.length ? Math.max(2.2, nn[Math.floor(nn.length * 0.98)] * 1.8) : 3;
      // final model uses everything
      this.X = keep.map(s => this._norm(s.f)); this.y = keep.map(s => s.y);
      return { acc: this.acc, confusion: conf, n: keep.length, perClass: this.perClass, dropped: clean.dropped };
    }
    // → { label, p (0..1), probs: {label: p}, d1 }
    predict(f, raw) {
      const q = raw === 'norm' ? f : this._norm(f);
      const K = this.k, best = [];      // [d, idx] ascending, length ≤ K
      for (let i = 0; i < this.X.length; i++) {
        const x = this.X[i];
        let d = 0;
        for (let j = 0; j < NF; j++) { const e = x[j] - q[j]; d += e * e; if (best.length === K && d > best[K - 1][0]) break; }
        if (best.length < K || d < best[K - 1][0]) {
          best.push([d, i]); best.sort((a, b) => a[0] - b[0]);
          if (best.length > K) best.pop();
        }
      }
      const probs = {}; let tot = 0;
      for (const [d, i] of best) { const w = 1 / (Math.sqrt(d) + 0.3); probs[this.y[i]] = (probs[this.y[i]] || 0) + w; tot += w; }
      let label = 'relaxed', p = 0;
      for (const c in probs) { probs[c] /= tot; if (probs[c] > p) { p = probs[c]; label = c; } }
      const d1 = best.length ? Math.sqrt(best[0][0]) : 99;
      if (d1 > this.reject) { label = 'relaxed'; p = 0.5; }
      return { label, p, probs, d1 };
    }
    toJSON() {
      const r3 = (v) => Math.round(v * 1000) / 1000;
      return { classes: this.classes, mean: this.mean.map(r3), std: this.std.map(r3), X: this.X.map(r => Array.from(r, r3)), y: this.y,
        reject: this.reject, k: this.k, acc: this.acc, confusion: this.confusion, perClass: this.perClass };
    }
  }
  G.ShapeModel = ShapeModel;

  // ---- ridge regression: X (n×d), Y (n×m) → weights (d+1)×m on standardized X ----
  function solve(A, B) {          // A d×d, B d×m (both arrays of arrays), in place
    const d = A.length, m = B[0].length;
    for (let i = 0; i < d; i++) {
      let p = i;
      for (let r = i + 1; r < d; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      [A[i], A[p]] = [A[p], A[i]]; [B[i], B[p]] = [B[p], B[i]];
      const piv = A[i][i] || 1e-9;
      for (let r = 0; r < d; r++) {
        if (r === i) continue;
        const k = A[r][i] / piv;
        if (!k) continue;
        for (let c = i; c < d; c++) A[r][c] -= k * A[i][c];
        for (let c = 0; c < m; c++) B[r][c] -= k * B[i][c];
      }
    }
    return B.map((row, i) => row.map(v => v / (A[i][i] || 1e-9)));
  }
  G.ridgeFit = function (X, Y, lambda = 1) {
    const n = X.length, d = X[0].length, m = Y[0].length;
    const mean = new Array(d).fill(0), std = new Array(d).fill(0);
    for (const x of X) for (let j = 0; j < d; j++) mean[j] += x[j] / n;
    for (const x of X) for (let j = 0; j < d; j++) std[j] += (x[j] - mean[j]) ** 2 / n;
    for (let j = 0; j < d; j++) std[j] = Math.sqrt(std[j]) || 1;
    const D = d + 1;
    const A = Array.from({ length: D }, () => new Array(D).fill(0));
    const B = Array.from({ length: D }, () => new Array(m).fill(0));
    for (let i = 0; i < n; i++) {
      const z = [1]; for (let j = 0; j < d; j++) z.push((X[i][j] - mean[j]) / std[j]);
      for (let a = 0; a < D; a++) {
        for (let b = a; b < D; b++) A[a][b] += z[a] * z[b];
        for (let c = 0; c < m; c++) B[a][c] += z[a] * Y[i][c];
      }
    }
    for (let a = 0; a < D; a++) { for (let b = 0; b < a; b++) A[a][b] = A[b][a]; if (a) A[a][a] += lambda; }
    return { mean, std, W: solve(A, B) };
  };
  G.ridgePredict = function (M, x) {
    const out = M.W[0].slice();
    for (let j = 0; j < x.length; j++) {
      const z = (x[j] - M.mean[j]) / M.std[j];
      const w = M.W[j + 1];
      for (let c = 0; c < out.length; c++) out[c] += z * w[c];
    }
    return out;
  };
})();
