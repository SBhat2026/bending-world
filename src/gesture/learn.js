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
  // Finger reach relative to palm length and to the other fingers. Strong
  // evidence comes from the whole hand, since a single fingertip can jitter.
  // cuts: personal average-finger-reach thresholds from calibration
  // ({fist, open}); people's "relaxed" hands differ a lot (loose curl ↔ nearly open).
  G.shapeEvidence = function (f, cuts) {
    const fistCut = (cuts && cuts.fist) || 1.04, openCut = (cuts && cuts.open) || 1.46;
    const index = f[24], middle = f[25], ring = f[26], pinky = f[27];
    const avg = (index + middle + ring + pinky) / 4;
    const point = index > 1.38 && Math.max(middle, ring, pinky) < 1.15 &&
      index - middle > 0.36;
    const two = Math.min(index, middle) > 1.23 &&
      Math.min(index, middle) - (ring + pinky) / 2 > 0.28;
    const folds = f[4] + f[7] + f[10] + f[13];
    const fist = avg < fistCut && Math.max(index, middle, ring, pinky) < fistCut + 0.16 && folds > 4.05;
    const open = avg > openCut && Math.min(index, middle, ring, pinky) > Math.min(1.2, openCut - 0.2) &&
      (f[4] + f[7] + f[10] + f[13]) + 0.65 * (f[3] + f[6] + f[9] + f[12]) < 2.85 &&
      Math.min(f[19], f[20], f[21], f[22]) > 0.53;
    const tips = [f[19], f[20], f[21], f[22]];
    const order = [0, 1, 2, 3].sort((a, b) => tips[a] - tips[b]);
    const [near, next] = order;
    const support = [index, middle, ring, pinky].filter((reach, i) => i !== near && reach > 1.25).length;
    const pinch = !fist && !point && support >= 2 && tips[near] < (two ? 0.36 : 0.55) &&
      tips[next] - tips[near] > 0.12 ? near : -1;
    return { open, fist, point, two, pinch, tips, near, avg, support };
  };
  G.shapeMatches = function (label, e) {
    if (label === 'relaxed') return !(e.open || e.fist || e.point || e.two || e.pinch >= 0);
    if (label.startsWith('pinch')) {
      const finger = +label.slice(-1);
      return !e.open && !e.fist && !e.point && (!e.two || e.tips[finger] < 0.45) && e.tips[finger] < 0.72 &&
        e.tips[finger] <= e.tips[e.near] + 0.08;
    }
    return !!e[label];
  };
  G.resolveShape = function (e, label, confidence) {
    if (e.fist) return 'fist';
    if (e.point) return 'point';
    if (e.pinch >= 0) return 'pinch' + e.pinch;
    if (e.open) return 'open';
    if (e.two) return 'two';
    if (confidence >= 0.68 && e.support >= 1 && e.tips[+label.slice(-1)] < 0.64 && label.startsWith('pinch') && G.shapeMatches(label, e)) return label;
    return 'relaxed';
  };

  // Personal fist/open cut-offs: halfway between this player's medians of the
  // average finger reach for relaxed and fist (and relaxed and open). Falls back
  // to the defaults when the classes overlap (the player didn't change shape).
  G.shapeCuts = function (avgByClass) {
    const q = (a, p) => { if (!a || a.length < 8) return null; const v = a.slice().sort((x, y) => x - y); return v[Math.floor(p * (v.length - 1))]; };
    const r = q(avgByClass.relaxed, 0.5), f = q(avgByClass.fist, 0.5), o = q(avgByClass.open, 0.5);
    // the fist cut sits between the fist and the tightest relaxed frames (20th percentile)
    const rLo = q(avgByClass.relaxed, 0.2);
    const cuts = {};
    if (rLo !== null && f !== null && rLo - f > 0.12) cuts.fist = Math.min(1.25, Math.max(0.82, (rLo + f) / 2));
    // …and never above the player's own lower open frames (open must stay easy)
    if (r !== null && o !== null && o - r > 0.12) cuts.open = Math.min(1.7, Math.max(1.3, Math.min((r + o) / 2, q(avgByClass.open, 0.15) - 0.03)));
    return cuts;
  };
  G.avgReach = (f) => (f[24] + f[25] + f[26] + f[27]) / 4;

  // Reject mislabeled captures before fitting kNN.
  G.cleanShapeSamples = function (samples, cuts) {
    const by = {}, dropped = {};
    for (const sample of samples) (by[sample.y] ||= []).push(sample);
    const out = [];
    for (const label of Object.keys(by)) {
      const valid = by[label].filter(s => G.shapeMatches(label, G.shapeEvidence(s.f, cuts)));
      dropped[label] = by[label].length - valid.length;
      out.push(...valid);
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
    fit(samples, perClass = 140, cuts) {
      // Reject samples whose finger geometry contradicts the prompt.
      const clean = G.cleanShapeSamples(samples, cuts);
      const by = {};
      for (const s of clean.samples) (by[s.y] = by[s.y] || []).push(s);
      const keep = [];
      for (const c of Object.keys(by)) {
        const a = by[c], step = Math.max(1, a.length / perClass);
        for (let i = 0; i < a.length && keep.length < 1e5; i += step) keep.push(a[Math.floor(i)]);
      }
      this.classes = G.SHAPES.filter(c => by[c]);
      const n = keep.length;
      if (!n) return { acc: null, confusion: {}, n: 0, perClass: {}, dropped: clean.dropped };
      const mean = new Float32Array(NF), std = new Float32Array(NF);
      for (const s of keep) for (let i = 0; i < NF; i++) mean[i] += s.f[i] / n;
      for (const s of keep) for (let i = 0; i < NF; i++) std[i] += (s.f[i] - mean[i]) ** 2 / n;
      for (let i = 0; i < NF; i++) std[i] = Math.sqrt(std[i]) + 0.05;
      this.mean = Array.from(mean); this.std = Array.from(std);
      // honest held-out check: train on one pass, test on the other (and swap).
      // Neighbouring frames are near-copies, so a random split would always say 100%.
      const passes = [...new Set(samples.map(s => (s.pass ?? 0) % 2))];
      const folds = passes.length > 1 ? passes.map(p => [keep.filter(s => (s.pass ?? 0) % 2 !== p), samples.filter(s => (s.pass ?? 0) % 2 === p)])
        : [[keep.filter((s, i) => (i % 40) < 30), keep.filter((s, i) => (i % 40) >= 30)]];
      const conf = {}; let ok = 0, tot = 0;
      const nn = [];
      for (const [tr, te] of folds) {
        if (!tr.length || !te.length) continue;
        this.X = tr.map(s => this._norm(s.f)); this.y = tr.map(s => s.y);
        this.reject = 99;
        for (const s of te) {
          const r = this.predict(s.f, true);
          const label = G.resolveShape(G.shapeEvidence(s.f, cuts), r.label, r.p);
          (conf[s.y] ||= {})[label] = (conf[s.y][label] || 0) + 1;
          tot++;
          if (label === s.y) { ok++; if (r.label === s.y) nn.push(r.d1); }
        }
      }
      this.acc = tot ? ok / tot : null;
      this.confusion = conf;
      // per-class recall → which shapes this player should redo
      this.perClass = {};
      for (const c of G.SHAPES) { const row = conf[c] || {}; const n = Object.values(row).reduce((a, b) => a + b, 0); this.perClass[c] = n ? (row[c] || 0) / n : null; }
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
