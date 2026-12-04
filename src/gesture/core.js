// Gesture engine core — smoothing, landmark → feature extraction, calibration
// storage, per-hand pose classification with hysteresis.
//
// Framework-free on purpose (no THREE, no GAME): the Spider-Man fork and the
// bending / spell demos all share it. Input is one raw tracker frame:
//   { t, W, H, hands: [{ image:[21 {x,y,z}], world:[21 {x,y,z}] }], pose: [33] | null }
// with image landmarks normalized 0..1 on an UNMIRRORED webcam frame, world
// landmarks in metres on the camera axes (x right, y down, z away from camera).
//
// Conventions for everything this file outputs:
//   side 'L' / 'R'      = the player's own left / right hand
//   "FPV local" vectors = three.js camera space: x = player's right, y = up,
//                         z = back toward the player (so -z points into the screen)
(function () {
  const G = window.GESTURE = window.GESTURE || {};

  // ---------- small vector helpers (plain arrays / {x,y,z}) ----------
  const sub = (a, b) => [a.x - b.x, a.y - b.y, a.z - b.z];
  const len = (v) => Math.hypot(v[0], v[1], v[2]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (v) => { const l = len(v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const angle = (a, b) => Math.acos(clamp(dot(a, b) / ((len(a) * len(b)) || 1), -1, 1));
  // camera axes → FPV local (a 180° turn about the view axis, not a mirror, so
  // a right hand stays a right hand)
  const toFpv = (v) => [-v[0], -v[1], v[2]];
  G.vec = { sub, len, dot, cross, norm, clamp, angle, toFpv };

  // ---------- One Euro filter (Casiez et al. 2012) ----------
  // Low lag when moving fast, heavy smoothing when still — exactly the
  // trade-off a hand cursor needs.
  class OneEuro {
    constructor(minCutoff = 1.2, beta = 0.01, dCutoff = 1.0) {
      this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
      this.x = null; this.dx = 0; this.t = 0;
    }
    static alpha(cutoff, dt) { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); }
    reset() { this.x = null; this.dx = 0; }
    filter(x, t) {
      if (this.x === null) { this.x = x; this.t = t; return x; }
      const dt = Math.max(1e-3, (t - this.t) / 1000);
      this.t = t;
      const dxRaw = (x - this.x) / dt;
      this.dx += OneEuro.alpha(this.dCutoff, dt) * (dxRaw - this.dx);
      const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
      this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
      return this.x;
    }
  }
  G.OneEuro = OneEuro;

  // a bank of filters for N points × 3 coords
  class PointFilter {
    constructor(n, minCutoff, beta) {
      this.f = [];
      for (let i = 0; i < n * 3; i++) this.f.push(new OneEuro(minCutoff, beta));
    }
    reset() { for (const f of this.f) f.reset(); }
    apply(pts, t) {
      const out = new Array(pts.length);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        out[i] = { x: this.f[i * 3].filter(p.x, t), y: this.f[i * 3 + 1].filter(p.y, t),
                   z: this.f[i * 3 + 2].filter(p.z, t), v: p.visibility };
      }
      return out;
    }
  }

  // ---------- landmark indices ----------
  const H = G.HAND = {
    WRIST: 0, THUMB: [1, 2, 3, 4], INDEX: [5, 6, 7, 8], MIDDLE: [9, 10, 11, 12],
    RING: [13, 14, 15, 16], PINKY: [17, 18, 19, 20],
    BONES: [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10],
            [10, 11], [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17],
            [17, 18], [18, 19], [19, 20]],
  };
  const FINGERS = [H.INDEX, H.MIDDLE, H.RING, H.PINKY];
  const P = G.POSE = {
    NOSE: 0, L_EYE: 2, R_EYE: 5, L_EAR: 7, R_EAR: 8, L_SH: 11, R_SH: 12,
    L_EL: 13, R_EL: 14, L_WR: 15, R_WR: 16, L_HIP: 23, R_HIP: 24,
    // upper body only — the game never needs legs
    BONES: [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [7, 2], [2, 0], [0, 5], [5, 8]],
  };
  const SHOULDER_M = 0.38;     // assumed shoulder breadth, metres — only ever used as a ratio

  // ---------- calibration ----------
  const CALIB_KEY = 'gesture.calib.v1';
  G.defaultCalib = () => ({
    version: 1, done: false, deviceId: null,
    framing: { midX: 0.5, midY: 0.62, sw: 0.26 },   // shoulder mid + width, in frame-width units
    head: { yaw0: 0, pitch0: -0.15, yawRange: 0.45, pitchRange: 0.3 },
    lean: { range: 0.3, zRange: 0.14 },              // sideways: shoulder widths; toward screen: Δ breadth ratio
    hands: {
      L: { open: [0.35, 0.35, 0.35, 0.4], fist: [3.0, 3.0, 3.0, 2.8], r0: 0.18, r1: 0.7 },
      R: { open: [0.35, 0.35, 0.35, 0.4], fist: [3.0, 3.0, 3.0, 2.8], r0: 0.18, r1: 0.7 },
    },
    motionSize: 4,     // 1 subtle … 10 big sweeps — scales every motion threshold
    // head (face matrix): neutral + signed deltas measured in training
    face: { yaw0: 0, pitch0: 0, tx0: 0, ty0: 0, tz0: -50, yawR: 0.35, pitchU: 0.22, txR: 4, tzIn: 6, tzOut: -4, done: false },
    gaze: null,        // ridge model: eye features → screen point
    shapes: null,      // ShapeModel JSON (personal hand-shape classifier)
    gestures: null,    // { sens: {gestureId: threshold multiplier}, report }
    trainedAt: null,
  });
  G.loadCalib = () => {
    try {
      const c = JSON.parse(localStorage.getItem(CALIB_KEY));
      if (c && c.version === 1) {
        // fill any field a future version added
        const d = G.defaultCalib();
        return Object.assign(d, c, { hands: Object.assign(d.hands, c.hands || {}),
                                     lean: Object.assign(d.lean, c.lean || {}),
                                     face: Object.assign(d.face, c.face || {}) });
      }
    } catch (e) {}
    return G.defaultCalib();
  };
  G.saveCalib = (c) => { try { localStorage.setItem(CALIB_KEY, JSON.stringify(c)); } catch (e) {} };
  G.clearCalib = () => { try { localStorage.removeItem(CALIB_KEY); } catch (e) {} };

  // ---------- per-hand feature extraction ----------
  // Curl of one finger: total bend along the chain, measured on the metric
  // world landmarks so it doesn't care how far the hand is from the camera.
  // ~0.3 rad straight, ~3 rad in a fist.
  function fingerCurl(w, chain) {
    const a = sub(w[chain[0]], w[0]);
    const b = sub(w[chain[1]], w[chain[0]]);
    const c = sub(w[chain[2]], w[chain[1]]);
    const d = sub(w[chain[3]], w[chain[2]]);
    return angle(a, b) + angle(b, c) + angle(c, d);
  }

  // Depth of the hand along the camera axis, in "frame widths" (∝ metres).
  // Projected length = f·L/Z, so Z ∝ L/px. Using only the xy part of each
  // metric bone makes it robust to the hand turning toward the camera — a
  // foreshortened palm shrinks in BOTH, so the ratio holds.
  const DEPTH_PAIRS = [[0, 5], [0, 17], [5, 17], [0, 9]];
  // img is in pixels here.
  function handDepth(img, w, W) {
    let acc = 0, n = 0;
    for (const [i, j] of DEPTH_PAIRS) {
      const lw = Math.hypot(w[j].x - w[i].x, w[j].y - w[i].y);
      const lp = Math.hypot(img[j].x - img[i].x, img[j].y - img[i].y);
      if (lp > 2 && lw > 0.01) { acc += lw / lp; n++; }
    }
    return n ? (acc / n) * W : null;
  }

  class HandTrack {
    constructor(side) {
      this.side = side;
      this.imgF = new PointFilter(21, 1.6, 0.004);     // px units
      this.worldF = new PointFilter(21, 2.5, 8);       // metres
      this.curlF = [0, 1, 2, 3].map(() => new OneEuro(3, 0.3));
      this.depthF = new OneEuro(2.0, 2.0);
      this.bits = [1, 1, 1, 1];        // per-finger extended state, with hysteresis
      this.pose = 'none'; this.cand = 'none'; this.candN = 0; this.poseT = 0;
      this.present = false; this.lostT = 1e9; this.prev = null; this.vz = 0;
      this.vel = { x: 0, y: 0 };
      // bending extras
      this.pinchF = [0, 1, 2, 3].map(() => new OneEuro(4, 0.5));
      this.pinched = -1; this.pinchT = 0; this.thumbOut = 0;
      this.roll = null; this.rollRate = 0; this.trail = [];
      this.probs = null; this.shapeP = 0;
    }
    reset() {
      this.probs = null;
      for (const f of this.pinchF) f.reset();
      this.pinched = -1; this.pinchedC = -1; this.pinchTC = 0; this.pinchCandidate = null; this.pinchCandidateN = 0; this.pinchG = -1; this.pinchTG = 0; this.roll = null; this.rollRate = 0; this.trail.length = 0;
      this.imgF.reset(); this.worldF.reset(); this.depthF.reset();
      for (const f of this.curlF) f.reset();
      this.prev = null; this.vz = 0; this.vel = { x: 0, y: 0 };
    }
  }

  // ---------- face: head pose + eye features ----------
  // MediaPipe face mesh indices: iris centres 468 / 473, eye corners
  // 33·133 and 362·263, lids 159·145 and 386·374, nose tip 1.
  const EYES = [{ iris: 468, a: 33, b: 133, up: 159, lo: 145 }, { iris: 473, a: 362, b: 263, up: 386, lo: 374 }];
  const BS = ['eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookUpLeft', 'eyeLookDownLeft',
              'eyeLookInRight', 'eyeLookOutRight', 'eyeLookUpRight', 'eyeLookDownRight', 'eyeBlinkLeft', 'eyeBlinkRight'];
  class FaceTrack {
    constructor() {
      this.f = { yaw: new OneEuro(1.5, 0.4), pitch: new OneEuro(1.5, 0.4), roll: new OneEuro(1.5, 0.4),
                 tx: new OneEuro(1.2, 0.08), ty: new OneEuro(1.2, 0.08), tz: new OneEuro(1.0, 0.06) };
      this.eyeF = Array.from({ length: 4 }, () => new OneEuro(2.5, 0.8));
      this.gazeF = [new OneEuro(0.9, 1.2), new OneEuro(0.9, 1.2)];
      this.present = false; this.lostT = 0;
    }
    reset() { for (const k in this.f) this.f[k].reset(); for (const f of this.eyeF) f.reset(); for (const f of this.gazeF) f.reset(); }
  }

  // ---------- the engine ----------
  class Engine {
    constructor() {
      this.calib = G.loadCalib();
      this.hands = { L: new HandTrack('L'), R: new HandTrack('R') };
      this.poseF = new PointFilter(33, 1.2, 0.006);
      this.listeners = {};
      this.state = null;
      this.fps = 0; this._fpsT = 0; this._fpsN = 0;
      this.lastT = 0;
      this.brightness = null;
      this.face = new FaceTrack();
      this._buildModels();
      G.lastEngine = this;
    }
    _buildModels() {
      const c = this.calib;
      this.shapeModel = c.shapes && G.ShapeModel ? new G.ShapeModel(c.shapes) : null;
      if (this.shapeModel && !this.shapeModel.trained) this.shapeModel = null;
    }
    on(ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); return () => this.off(ev, fn); }
    off(ev, fn) { const l = this.listeners[ev]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } }
    emit(ev, ...a) { const l = this.listeners[ev]; if (l) for (const fn of l.slice()) fn(...a); }
    setCalib(c) { this.calib = c; this._buildModels(); }

    // motion thresholds scale with the player's chosen motion size (1..10):
    // size 4 → 0.85×, size 10 → 1.45× the reference motion
    motionK() { return 0.45 + 0.1 * (this.calib.motionSize || 4); }

    process(raw) {
      const t = raw.t, W = raw.W, Hh = raw.H;
      const dt = this.lastT ? Math.max(1e-3, (t - this.lastT) / 1000) : 1 / 30;
      this.lastT = t;
      this._fpsN++;
      if (t - this._fpsT > 1000) { this.fps = this._fpsN * 1000 / (t - this._fpsT); this._fpsN = 0; this._fpsT = t; }

      // ----- body (pose) -----
      let body = { present: false };
      if (raw.pose && raw.pose.length >= 25) {
        // to px so x and y share units
        const px = raw.pose.map(p => ({ x: p.x * W, y: p.y * Hh, z: p.z * W, visibility: p.visibility }));
        const lm = this.poseF.apply(px, t);
        body = this._bodyFeatures(lm, W, Hh);
      } else this.poseF.reset();

      // ----- hands: assign each detection to the player's L / R -----
      const dets = (raw.hands || []).filter(h => h.image && h.world && h.image.length === 21);
      const assigned = this._assignSides(dets, body, W, Hh);
      const out = {};
      for (const side of ['L', 'R']) {
        const tr = this.hands[side];
        const det = assigned[side];
        if (det) {
          if (!tr.present && tr.lostT > 250) tr.reset();
          tr.present = true; tr.lostT = 0;
          out[side] = this._handFeatures(tr, det, body, t, dt, W, Hh);
        } else {
          tr.lostT += dt * 1000;
          // brief dropouts (motion blur) keep the last pose so a held web
          // doesn't snap on one bad frame
          if (tr.lostT > 260 && tr.present) {
            tr.present = false;
            const prev = tr.pose; tr.pose = 'none'; tr.cand = 'none'; tr.candN = 0;
            if (prev !== 'none') this.emit('pose', side, 'none', prev);
          }
          out[side] = tr.present && tr.last ? { ...tr.last, stale: true } : null;
        }
      }

      const framing = this._framing(body, W, Hh);
      const two = this._twoHands(out, dt);
      const face = this._faceFeatures(raw.face, t, dt, W, Hh);
      this.state = { t, dt, W, H: Hh, body, hands: out, two, framing, face, fps: this.fps };
      this.emit('frame', this.state);
      return this.state;
    }

    _assignSides(dets, body, W, Hh) {
      const res = { L: null, R: null };
      if (!dets.length) return res;
      const wristPx = (d) => ({ x: d.image[0].x * W, y: d.image[0].y * Hh });
      if (body.present && body.wrists) {
        // match to the pose skeleton's own wrists — robust where the hand
        // model's handedness label is not (it flips on unmirrored input)
        const cost = (d, side) => {
          const pw = body.wrists[side];
          if (!pw) return 1e6;
          const w = wristPx(d);
          return Math.hypot(w.x - pw.x, w.y - pw.y);
        };
        if (dets.length === 1) {
          const d = dets[0];
          res[cost(d, 'L') <= cost(d, 'R') ? 'L' : 'R'] = d;
        } else {
          const [a, b] = dets;
          if (cost(a, 'L') + cost(b, 'R') <= cost(a, 'R') + cost(b, 'L')) { res.L = a; res.R = b; }
          else { res.L = b; res.R = a; }
        }
        return res;
      }
      // no skeleton: the player's left hand sits on the image's right
      const mid = W * (this.calib.framing.midX || 0.5);
      const sorted = dets.slice(0, 2).sort((a, b) => wristPx(a).x - wristPx(b).x);
      if (sorted.length === 2) { res.R = sorted[0]; res.L = sorted[1]; }
      else res[wristPx(sorted[0]).x > mid ? 'L' : 'R'] = sorted[0];
      return res;
    }

    _bodyFeatures(lm, W, Hh) {
      const c = this.calib;
      const vis = (i) => (lm[i].v === undefined ? 1 : lm[i].v);
      const lsh = lm[P.L_SH], rsh = lm[P.R_SH];
      if (vis(P.L_SH) < 0.4 || vis(P.R_SH) < 0.4) return { present: false, lm };
      const sw = Math.hypot(lsh.x - rsh.x, lsh.y - rsh.y);
      const mid = { x: (lsh.x + rsh.x) / 2, y: (lsh.y + rsh.y) / 2 };
      const nose = lm[P.NOSE], le = lm[P.L_EAR], re = lm[P.R_EAR];
      const earMid = { x: (le.x + re.x) / 2, y: (le.y + re.y) / 2 };
      const earD = Math.hypot(le.x - re.x, le.y - re.y) || sw * 0.4;
      const yawRaw = (nose.x - earMid.x) / earD;
      const pitchRaw = (nose.y - earMid.y) / earD;
      // positive = the player turns to THEIR right / looks down
      const headYaw = clamp(-(yawRaw - c.head.yaw0) / c.head.yawRange, -1.3, 1.3);
      const headPitch = clamp((pitchRaw - c.head.pitch0) / c.head.pitchRange, -1.3, 1.3);
      const fw = c.framing;
      const leanX = clamp(-((mid.x / W - fw.midX) / fw.sw) / c.lean.range, -1.3, 1.3);
      const leanZ = (sw / W) / fw.sw - 1;           // >0 = leaning toward the camera
      const wrists = {
        L: vis(P.L_WR) > 0.3 ? { x: lm[P.L_WR].x, y: lm[P.L_WR].y } : null,
        R: vis(P.R_WR) > 0.3 ? { x: lm[P.R_WR].x, y: lm[P.R_WR].y } : null,
      };
      const eyeY = Math.min(lm[P.L_EYE].y, lm[P.R_EYE].y);
      const armsUp = !!(wrists.L && wrists.R && wrists.L.y < eyeY - 0.15 * sw && wrists.R.y < eyeY - 0.15 * sw);
      const armsWide = !!(wrists.L && wrists.R &&
        Math.abs(wrists.L.x - wrists.R.x) > 2.5 * sw &&
        Math.abs(wrists.L.y - mid.y) < 0.75 * sw && Math.abs(wrists.R.y - mid.y) < 0.75 * sw);
      // torso depth in the same units as handDepth: Z ∝ breadth / px
      const torsoZ = SHOULDER_M / sw * W;
      return { present: true, lm, sw, mid, nose, earMid, yawRaw, pitchRaw, headYaw, headPitch,
               leanX, leanZ, wrists, armsUp, armsWide, torsoZ, vis };
    }

    _handFeatures(tr, det, body, t, dt, W, Hh) {
      const c = this.calib.hands[tr.side];
      const imgPx = det.image.map(p => ({ x: p.x * W, y: p.y * Hh, z: p.z * W }));
      const img = tr.imgF.apply(imgPx, t);
      const world = tr.worldF.apply(det.world, t);

      // finger curl → normalized extension 0 (fist) .. 1 (open)
      const curl = FINGERS.map((ch, i) => tr.curlF[i].filter(fingerCurl(world, ch), t));
      const ext = curl.map((cv, i) => clamp((c.fist[i] - cv) / ((c.fist[i] - c.open[i]) || 1), 0, 1));
      for (let i = 0; i < 4; i++) {
        if (tr.bits[i] && ext[i] < 0.36) tr.bits[i] = 0;
        else if (!tr.bits[i] && ext[i] > 0.62) tr.bits[i] = 1;
      }
      const code = tr.bits.join('');
      let cand, shape = null;
      const features = this.keyboardMode && G.shapeFeatures ? G.shapeFeatures(world) : null;
      const evidence = features && G.shapeEvidence(features, this.calib.shapeCuts);
      if (this.keyboardMode && evidence) {
        // Live casting uses geometry for open, fist and point; the personal
        // model helps resolve close fingertip contacts.
        const r = this.shapeModel && !evidence.fist && !evidence.open && !evidence.point &&
          !evidence.two && evidence.pinch < 0 && Math.min(...evidence.tips) < 0.72
          ? this.shapeModel.predict(features) : null;
        shape = G.resolveShape(evidence, r ? r.label : 'relaxed',
          r && r.d1 <= this.shapeModel.reject ? r.p : 0);
        tr.shape = shape; tr.shapeP = r ? r.p : 1;
        cand = shape === 'relaxed' ? 'other' : shape.startsWith('pinch') ? 'pinch' : shape;
      } else if (this.shapeModel) {
        // personal classifier: smoothed class probabilities with hysteresis
        const r = this.shapeModel.predict(G.shapeFeatures(world));
        const P = tr.probs || (tr.probs = {});
        for (const k of this.shapeModel.classes) P[k] = (P[k] || 0) * 0.45 + (r.probs[k] || 0) * 0.55;
        if (r.d1 > this.shapeModel.reject) for (const k in P) P[k] *= 0.6;
        let best = 'relaxed', bp = 0;
        for (const k in P) if (P[k] > bp) { bp = P[k]; best = k; }
        const curName = tr.pose === 'other' ? 'relaxed' : /^pinch/.test(tr.shape || '') ? tr.shape : tr.pose;
        const curP = P[curName] || 0;
        shape = (bp > 0.5 && bp > curP + 0.12) || curP < 0.3 ? best : curName;
        if (bp < 0.4) shape = 'relaxed';
        tr.shape = shape; tr.shapeP = P[shape] || 0;
        cand = shape === 'relaxed' ? 'other' : /^pinch/.test(shape) ? 'pinch' : shape;
      } else {
        cand = code === '1111' ? 'open' : code === '0000' ? 'fist'
          : code === '1000' ? 'point' : code === '1100' ? 'two'
          : code === '0001' && tr.thumbOut ? 'shaka' : 'other';
      }
      // debounce: a new pose must hold two frames before it counts
      if (cand === tr.cand) tr.candN++; else { tr.cand = cand; tr.candN = 1; }
      if (tr.candN >= 2 && cand !== tr.pose) {
        const prev = tr.pose; tr.pose = cand; tr.poseT = 0;
        this.emit('pose', tr.side, cand, prev);
      } else tr.poseT += dt;

      // position in shoulder widths from the shoulder midline (image axes)
      const ctrIdx = [0, 5, 9, 13, 17];
      let cx = 0, cy = 0;
      for (const i of ctrIdx) { cx += img[i].x; cy += img[i].y; }
      cx /= ctrIdx.length; cy /= ctrIdx.length;
      const fw = this.calib.framing;
      const sw = body.present ? body.sw : fw.sw * W;
      const mid = body.present ? body.mid : { x: fw.midX * W, y: fw.midY * Hh };
      const rel = { x: (cx - mid.x) / sw, y: (cy - mid.y) / sw };

      // depth → reach (0 relaxed at the chest … 1 arm fully pushed at the screen)
      const zRaw = handDepth(img, world, W);
      const z = zRaw === null ? (tr.last ? tr.last.z : 1) : tr.depthF.filter(zRaw, t);
      const torsoZ = body.present ? body.torsoZ : SHOULDER_M / sw * W;
      const reachRaw = torsoZ - z;
      const depth = (reachRaw - c.r0) / (this.keyboardMode ? Math.max(0.34, c.r1 - c.r0) : (c.r1 - c.r0) || 0.5);
      const reach = clamp(depth, -0.3, 1.3);

      // velocities: screen-plane in shoulder widths / s, reach per second
      if (tr.prev) {
        const k = Math.min(1, dt * 18);
        tr.vel.x += ((rel.x - tr.prev.rel.x) / dt - tr.vel.x) * k;
        tr.vel.y += ((rel.y - tr.prev.rel.y) / dt - tr.vel.y) * k;
        // A clipped display reach previously made forward motion vanish at full extension.
        const vz = this.keyboardMode ? clamp((depth - tr.prev.depth) / dt, -15, 15) : (reach - tr.prev.reach) / dt;
        tr.vz += (vz - tr.vz) * k;
      }

      // orientation, FPV local. Palm normal sign depends on handedness.
      const wf = world.map(p => toFpv([p.x, p.y, p.z]));
      const v1 = [wf[5][0] - wf[0][0], wf[5][1] - wf[0][1], wf[5][2] - wf[0][2]];
      const v2 = [wf[17][0] - wf[0][0], wf[17][1] - wf[0][1], wf[17][2] - wf[0][2]];
      const palmN = norm(tr.side === 'R' ? cross(v1, v2) : cross(v2, v1));
      const idx = norm([wf[8][0] - wf[5][0], wf[8][1] - wf[5][1], wf[8][2] - wf[5][2]]);
      const fingersDir = norm([wf[9][0] - wf[0][0], wf[9][1] - wf[0][1], wf[9][2] - wf[0][2]]);

      // ---- bending extras ----
      // thumb-tip → each fingertip, in palm lengths (wrist → middle knuckle)
      const palmSz = Math.hypot(world[9].x - world[0].x, world[9].y - world[0].y, world[9].z - world[0].z) || 0.09;
      const tp = world[4];
      const pinch = [8, 12, 16, 20].map((i, k) => tr.pinchF[k].filter(
        Math.hypot(world[i].x - tp.x, world[i].y - tp.y, world[i].z - tp.z) / palmSz, t));
      // which finger is pinched: the closest tip, clearly closer than the next,
      // with the other fingers mostly extended (so a fist never reads as a pinch)
      {
        const order = [0, 1, 2, 3].sort((a, b) => pinch[a] - pinch[b]);
        const f = order[0];
        const othersOut = [0, 1, 2, 3].filter(i => i !== f && ext[i] > 0.45).length;
        // geometric pinch state (kept separately so the classifier can't erase it)
        if (tr.pinchG === undefined) { tr.pinchG = -1; tr.pinchTG = 0; }
        if (tr.pinchG >= 0) {
          const g = tr.pinchG;
          const gOut = [0, 1, 2, 3].filter(i => i !== g && ext[i] > 0.4).length;
          if (pinch[g] > 0.42 || gOut < 2) { tr.pinchG = -1; tr.pinchTG = 0; }
          else tr.pinchTG += dt;
        }
        if (tr.pinchG < 0 && pinch[f] < 0.3 && pinch[f] < 0.72 * pinch[order[1]] && othersOut >= 2) { tr.pinchG = f; tr.pinchTG = 0; }
        tr.pinched = tr.pinchG; tr.pinchT = tr.pinchTG;
        if (shape !== null) {
          // trained: the classifier names the pinch; an unmistakable geometric
          // pinch (tips touching, other fingers out) still counts if it disagrees
          const pf = /^pinch(\d)$/.exec(shape);
          let want = pf ? +pf[1] : -1;
          if (this.keyboardMode) {
            if (tr.pinchCandidate === want) tr.pinchCandidateN++;
            else { tr.pinchCandidate = want; tr.pinchCandidateN = 1; }
            if (tr.pinchCandidateN < 2) want = tr.pinchedC ?? -1;
          }
          if (!this.keyboardMode && want < 0 && tr.pinchG >= 0 && pinch[tr.pinchG] < 0.24 && shape !== 'fist') want = tr.pinchG;
          if (want !== tr.pinchedC) { tr.pinchedC = want; tr.pinchTC = 0; } else tr.pinchTC = (tr.pinchTC || 0) + dt;
          tr.pinched = want; tr.pinchT = tr.pinchTC;
        }
      }
      // thumb out to the side (🤙 / 👍): tip far from the middle knuckle
      const thumbD = Math.hypot(world[4].x - world[9].x, world[4].y - world[9].y, world[4].z - world[9].z) / palmSz;
      if (!tr.thumbOut && thumbD > 0.78) tr.thumbOut = 1;
      else if (tr.thumbOut && thumbD < 0.64) tr.thumbOut = 0;
      const pose = tr.pose;     // includes 'shaka' 🤙 (pinky + thumb out) — the look joystick

      // wrist roll: the knuckle line (index→pinky) about the hand's own axis
      const ax = fingersDir;
      const ref = Math.abs(ax[0]) < 0.8 ? [1, 0, 0] : [0, 0, -1];
      const rd = dot(ref, ax);
      const e1 = norm([ref[0] - rd * ax[0], ref[1] - rd * ax[1], ref[2] - rd * ax[2]]);
      const e2 = cross(ax, e1);
      const kn = norm([wf[17][0] - wf[5][0], wf[17][1] - wf[5][1], wf[17][2] - wf[5][2]]);
      let roll = Math.atan2(dot(kn, e2), dot(kn, e1)) * (tr.side === 'L' ? -1 : 1);
      if (tr.roll !== null && tr.rollRef === (ref[0] === 1)) {
        let d = roll - tr.roll;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        tr.rollRate += (d / dt - tr.rollRate) * Math.min(1, dt * 16);
        tr.rollRaw = d / dt;
      } else { tr.rollRate *= 0.5; tr.rollRaw = 0; }
      tr.roll = roll; tr.rollRef = ref[0] === 1;

      // palm facing, coarse classes (FPV: -z = into the screen)
      const palmDir = palmN[2] < -0.55 ? 'fwd' : palmN[1] < -0.55 ? 'down' : palmN[1] > 0.55 ? 'up'
        : palmN[2] > 0.55 ? 'back' : 'side';

      // index-tip trail → circle detector (signed turns over the last 1.6 s)
      const tipRel = { x: (img[8].x - mid.x) / sw, y: (img[8].y - mid.y) / sw };
      tr.trail.push({ t, x: tipRel.x, y: tipRel.y });
      while (tr.trail.length && t - tr.trail[0].t > 1600) tr.trail.shift();
      let circle = { turns: 0, r: 0 };
      if (tr.trail.length > 8) {
        let mx = 0, my = 0;
        for (const p of tr.trail) { mx += p.x; my += p.y; }
        mx /= tr.trail.length; my /= tr.trail.length;
        let acc = 0, rr = 0, pa = null;
        for (const p of tr.trail) {
          const a = Math.atan2(p.y - my, p.x - mx);
          rr += Math.hypot(p.x - mx, p.y - my);
          if (pa !== null) { let d = a - pa; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; acc += d; }
          pa = a;
        }
        circle = { turns: acc / (2 * Math.PI), r: rr / tr.trail.length };
      }

      const st = {
        pinch, pinched: tr.pinched, pinchT: tr.pinchT, thumbOut: !!tr.thumbOut, thumbD,
        roll, rollRate: tr.rollRate, rollRaw: tr.rollRaw || 0, palmDir, tipRel, circle, sw, palmSz,
        side: tr.side, present: true, img, world, wf, curl, ext, bits: tr.bits.slice(),
        pose, poseT: tr.poseT, rel, cx, cy, z, reach, reachRaw, shape: tr.shape || null, shapeP: tr.shapeP, trained: !!this.shapeModel, geometryFirst: !!this.keyboardMode, evidence,
        vel: { x: tr.vel.x, y: tr.vel.y }, vz: tr.vz,
        speed: Math.hypot(tr.vel.x, tr.vel.y), palmN, dir: idx, fingersDir,
        depthRatio: z / torsoZ,
      };
      tr.prev = { rel, depth, reach };
      tr.last = st;
      return st;
    }

    // Face → raw head pose (radians, cm) + eye features; normalized head
    // controls (calibrated) and a gaze point (if a gaze model is trained).
    _faceFeatures(rf, t, dt, W, Hh) {
      const F = this.face;
      if (!rf) {
        F.lostT += dt;
        if (F.lostT > 0.3) { if (F.present) F.reset(); F.present = false; }
        return F.present && F.last ? F.last : { present: false };
      }
      F.lostT = 0; F.present = true;
      let yaw, pitch, roll, tx, ty, tz, eye;
      if (rf.sim) {
        ({ yaw, pitch, roll, tx, ty, tz } = rf.sim);
        eye = [rf.sim.gx * 0.3 + yaw * 0.05, rf.sim.gy * 0.2, rf.sim.gx * 0.3 + yaw * 0.05, rf.sim.gy * 0.2];
      } else {
        const lm = rf.lm, m = rf.mat;
        if (m) {
          // column-major 4×4: face model → camera (cm). Column 2 = the face's forward axis.
          const fz = [m[8], m[9], m[10]], fx = [m[0], m[1], m[2]];
          yaw = Math.atan2(fz[0], fz[2]); pitch = Math.asin(clamp(-fz[1], -1, 1)); roll = Math.atan2(fx[1], fx[0]);
          tx = m[12]; ty = m[13]; tz = m[14];
        } else {
          const n = lm[1], l = lm[33], r = lm[263];
          const ew = Math.hypot((r.x - l.x) * W, (r.y - l.y) * Hh) || 1;
          yaw = ((n.x - (l.x + r.x) / 2) * W) / ew; pitch = ((n.y - (l.y + r.y) / 2) * Hh) / ew - 0.5; roll = Math.atan2((r.y - l.y) * Hh, (r.x - l.x) * W);
          tx = ((l.x + r.x) / 2 - 0.5) * 30; ty = ((l.y + r.y) / 2 - 0.5) * 30; tz = -2400 / ew;
        }
        eye = [];
        for (const E of EYES) {
          if (!lm[E.iris]) { eye.push(0, 0); continue; }
          const a = lm[E.a], b = lm[E.b], c = lm[E.iris];
          const ax = a.x * W, ay = a.y * Hh, bx = b.x * W, by = b.y * Hh, cx = c.x * W, cy = c.y * Hh;
          const ex = bx - ax, ey = by - ay, L2 = ex * ex + ey * ey || 1, L = Math.sqrt(L2);
          const u = ((cx - ax) * ex + (cy - ay) * ey) / L2;                    // along the eye
          const midY = (lm[E.up].y + lm[E.lo].y) / 2 * Hh;
          const v = (cy - midY) / L;                                            // up / down
          eye.push(u, v);
        }
      }
      const f = F.f;
      yaw = f.yaw.filter(yaw, t); pitch = f.pitch.filter(pitch, t); roll = f.roll.filter(roll, t);
      tx = f.tx.filter(tx, t); ty = f.ty.filter(ty, t); tz = f.tz.filter(tz, t);
      eye = eye.map((v, i) => F.eyeF[i].filter(v, t));
      const bs = rf.sim ? BS.map((k, i) => i < 8 ? Math.max(0, [rf.sim.gx, -rf.sim.gx, rf.sim.gy, -rf.sim.gy][i % 4]) : 0) : BS.map(k => rf.bs[k] || 0);
      // features the gaze model reads
      const gazeX = [eye[0], eye[1], eye[2], eye[3], bs[0], bs[1], bs[2], bs[3], bs[4], bs[5], bs[6], bs[7], yaw, pitch, tx, ty, tz * 0.1];
      const c = this.calib.face;
      const sgn = (d, pos, neg) => d >= 0 ? d / (pos || 1) : -d / (neg || -1);
      const head = {
        yaw: clamp((yaw - c.yaw0) / (c.yawR || 0.35), -2, 2),          // +1 = turned fully to the player's right
        pitch: clamp((pitch - c.pitch0) / (c.pitchU || 0.22), -2, 2),  // +1 = looking up
        side: clamp((tx - c.tx0) / (c.txR || 4), -2, 2),               // +1 = leaning to the right
        lean: clamp(sgn(tz - c.tz0, c.tzIn, c.tzOut), -2, 2),          // +1 = leaning in, −1 = sitting back
      };
      let gaze = null;
      const blink = (bs[8] + bs[9]) / 2;
      if (this.calib.gaze && G.ridgePredict) {
        const g = G.ridgePredict(this.calib.gaze, gazeX);
        const raw = { x: clamp(g[0], -0.1, 1.1), y: clamp(g[1], -0.1, 1.1) };
        gaze = blink > 0.5 && F.last && F.last.gaze ? F.last.gaze
          : { x: F.gazeF[0].filter(raw.x, t), y: F.gazeF[1].filter(raw.y, t), rx: raw.x, ry: raw.y };
      }
      const out = { present: true, yaw, pitch, roll, tx, ty, tz, eye, bs, gazeX, head, gaze, blink };
      F.last = out;
      return out;
    }

    // Relations between the two hands: spacing (shoulder widths) and how fast
    // it changes, whether the palms face each other (prayer), heels together.
    _twoHands(out, dt) {
      const L = out.L, R = out.R;
      const T = this._two || (this._two = { dist: null, vel: 0 });
      if (!L || !R || !L.img || !R.img) { T.dist = null; T.vel = 0; return null; }
      const dist = Math.hypot(L.rel.x - R.rel.x, L.rel.y - R.rel.y);
      const sw = L.sw || 1;
      const wristDist = Math.hypot(L.img[0].x - R.img[0].x, L.img[0].y - R.img[0].y) / sw;
      if (T.dist !== null) T.vel += ((dist - T.dist) / dt - T.vel) * Math.min(1, dt * 14);
      T.dist = dist;
      const facing = dot(L.palmN, R.palmN);
      const openish = (h) => (h.ext[0] + h.ext[1] + h.ext[2] + h.ext[3]) / 4 > 0.5;
      return {
        dist, distVel: T.vel, wristDist, facing,
        mid: { x: (L.rel.x + R.rel.x) / 2, y: (L.rel.y + R.rel.y) / 2 },
        dy: L.rel.y - R.rel.y,
        prayer: dist < 0.55 && facing < -0.45 && openish(L) && openish(R),
      };
    }

    _framing(body, W, Hh) {
      const issues = [];
      if (!body.present) {
        issues.push('Sit so your head and both shoulders are in view');
        return { ok: false, issues, checks: {} };
      }
      const lm = body.lm, v = body.vis;
      const inFrame = (i) => v(i) > 0.5 && lm[i].x > W * 0.02 && lm[i].x < W * 0.98 &&
                             lm[i].y > Hh * 0.02 && lm[i].y < Hh * 0.98;
      const checks = {
        head: inFrame(P.NOSE) && inFrame(P.L_EAR) && inFrame(P.R_EAR),
        shoulders: inFrame(P.L_SH) && inFrame(P.R_SH),
        elbows: inFrame(P.L_EL) && inFrame(P.R_EL),
        distance: body.sw / W > 0.15 && body.sw / W < 0.48,
        centered: Math.abs(body.mid.x / W - 0.5) < 0.16,
        headroom: lm[P.NOSE].y / Hh > 0.2,
        light: this.brightness === null || this.brightness > 45,
      };
      if (!checks.head) issues.push('Keep your whole head in view');
      if (!checks.shoulders) issues.push('Both shoulders need to be in view');
      // elbows are nice-to-have: laptop cameras often crop them with arms
      // relaxed, and nothing downstream depends on them
      if (body.sw / W >= 0.48) issues.push('Too close — lean or sit back');
      else if (body.sw / W <= 0.15) issues.push('Too far — move closer');
      if (!checks.centered) issues.push(body.mid.x / W < 0.5 ? 'Shift to your right' : 'Shift to your left');
      if (!checks.headroom) issues.push('Tilt the camera up or sit lower — raised hands need room');
      if (!checks.light) issues.push('It\'s dark — face a light or turn one on');
      return { ok: issues.length === 0, issues, checks };
    }
  }
  G.Engine = Engine;

  // ---------- shared helpers for game bridges ----------
  // camera-local position for a hand, used by the 3D hand rig and by anything
  // that needs to know where the on-screen hand is (web origin, spell spawn).
  G.handLocalPos = (h, out) => {
    out = out || [0, 0, 0];
    const corr = G.vec.clamp(h.depthRatio || 1, 0.4, 1.2);
    const r = G.vec.clamp(h.reach, -0.2, 1.2);
    out[0] = h.rel.x * -SHOULDER_M * corr;              // image x → player's right is −x
    out[1] = -h.rel.y * SHOULDER_M * corr - 0.15;      // shoulders sit ~0.25 m below the eye; lift a bit
    out[2] = -(0.34 + 0.4 * r);                        // 0.34 m relaxed … 0.74 m pushed out
    return out;
  };
})();
