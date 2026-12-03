// Synthetic tracker: builds plausible MediaPipe-shaped frames from a few knobs
// (hand pose, hand position, head turn, lean) so the whole pipeline — features,
// gestures, 3D hands, game bridge — can be exercised without a webcam.
// Use: page?sim=1, then drive GESTURE.sim.state from the console or a test.
(function () {
  const G = window.GESTURE = window.GESTURE || {};
  const W = 1280, H = 720;
  const HFOV = 70 * Math.PI / 180;
  const FPX = (W / 2) / Math.tan(HFOV / 2);
  const ZC = 0.85;          // camera → shoulder plane, metres
  const CAM_Y = 0.12;       // camera height above the shoulders

  const CURLS = {
    open: [0.15, 0.15, 0.15, 0.15], fist: [3.3, 3.4, 3.4, 3.2],
    thwip: [0.15, 3.4, 3.4, 0.2], point: [0.15, 3.4, 3.4, 3.2], two: [0.15, 0.15, 3.4, 3.2],
    shaka: [3.4, 3.4, 3.4, 0.15], relaxed: [1.1, 1.35, 1.5, 1.7],
  };
  // [x of MCP, MCP height, segment lengths]
  const FING = [
    [-0.032, 0.090, [0.045, 0.026, 0.022]],
    [-0.010, 0.094, [0.050, 0.030, 0.024]],
    [0.012, 0.088, [0.047, 0.028, 0.023]],
    [0.032, 0.078, [0.037, 0.021, 0.019]],
  ];

  // hand points in the player frame u = (x right, y up, f toward the camera)
  function buildHand(side, h) {
    let curls = (h.curls || CURLS[h.pose || 'open'] || CURLS.open).slice();
    const pm = /^pinch(\d)$/.exec(h.pose || '');
    const pinchF = pm ? +pm[1] : h.pinch === undefined || h.pinch === null ? -1 : h.pinch;
    if (pinchF >= 0) { curls = CURLS.open.slice(); curls[pinchF] = 1.5; }
    const mx = side === 'R' ? 1 : -1;           // left hand mirrors x
    const pts = new Array(21);
    pts[0] = [0, 0, 0];
    // thumb: out to the side, folding across the palm as it curls
    const tc = (h.pose === 'fist' || h.pose === 'point' || h.pose === 'two') && !h.thumbOut ? 1 : 0;
    pts[1] = [-0.022 * mx, 0.025, 0.012];
    if (h.pose === 'shaka' || h.thumbOut) {        // thumb splayed out to the side
      pts[2] = [-0.048 * mx, 0.040, 0.016];
      pts[3] = [-0.068 * mx, 0.052, 0.020];
      pts[4] = [-0.088 * mx, 0.062, 0.022];
    } else {
      pts[2] = [(-0.042 + tc * 0.012) * mx, 0.048, 0.022 + tc * 0.01];
      pts[3] = [(-0.052 + tc * 0.03) * mx, 0.066, 0.032 + tc * 0.02];
      pts[4] = [(-0.058 + tc * 0.045) * mx, 0.084, 0.036 + tc * 0.03];
    }
    FING.forEach(([fx, fy, segs], i) => {
      const base = 5 + i * 4;
      pts[base] = [fx * mx, fy, 0];
      let p = pts[base], th = 0;
      for (let s = 0; s < 3; s++) {
        th += curls[i] / 3;
        p = [p[0], p[1] + Math.cos(th) * segs[s], p[2] + Math.sin(th) * segs[s]];
        pts[base + 1 + s] = p;
      }
    });
    if (pinchF >= 0) {      // thumb tip meets the chosen fingertip
      const ft = pts[8 + pinchF * 4];
      pts[4] = [ft[0] - 0.004 * mx, ft[1] - 0.004, ft[2] + 0.006];
      pts[3] = [(pts[2][0] + pts[4][0]) / 2 - 0.006 * mx, (pts[2][1] + pts[4][1]) / 2, (pts[2][2] + pts[4][2]) / 2 + 0.01];
    }
    // roll: twist about the hand's own long axis (forearm rotation)
    const rl = (h.roll || 0) * mx, cr = Math.cos(rl), sr = Math.sin(rl);
    for (let i = 0; i < 21; i++) { const [x, y, f] = pts[i]; pts[i] = [x * cr + f * sr, y, -x * sr + f * cr]; }
    // tilt: fingers up (0) → pointing at the camera (π/2), palm turns down
    const t = h.tilt || 0, ct = Math.cos(t), stt = Math.sin(t);
    // yaw: turn the hand about the vertical axis
    const yw = h.yaw || 0, cy = Math.cos(yw), sy = Math.sin(yw);
    return pts.map(([x, y, f]) => {
      const y1 = y * ct - f * stt, f1 = y * stt + f * ct;
      const x2 = x * cy + f1 * sy, f2 = -x * sy + f1 * cy;
      return [x2 + h.x, y1 + h.y, f2 + h.f];
    });
  }

  function project([x, y, f]) {
    const xc = -x, yc = -(y - CAM_Y), zc = ZC - f;
    return { x: 0.5 + (FPX * xc / zc) / W, y: 0.5 + (FPX * yc / zc) / H, z: 0 };
  }

  const defaults = () => ({
    R: { pose: 'open', x: 0.2, y: -0.15, f: 0.2, tilt: 0.3 },
    L: { pose: 'open', x: -0.2, y: -0.15, f: 0.2, tilt: 0.3 },
    yaw: 0, pitch: 0, leanX: 0, leanF: 0, noise: 0.0005,
    // face: head pose + gaze (gx, gy: −1..1 across the screen)
    gx: 0, gy: 0, face: true,
  });

  function frame(s, t) {
    const lean = s.leanX * 0.12, lf = s.leanF * 0.15;
    const n = () => (Math.random() - 0.5) * 2 * s.noise;
    const body = (x, y, f) => project([x + lean, y, f + lf]);
    // head: rotate around a point between the ears
    const head = (x, y, f) => {
      const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
      // +yaw = player turns to their right: the nose swings toward +x
      let xr = x * cy + f * sy, fr = -x * sy + f * cy;
      const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
      // +pitch = looking down: the nose drops
      const yr = y * cp - fr * sp * 0.6;
      fr = y * sp * 0.6 + fr * cp;
      return body(xr, yr + 0.26, fr);
    };
    const pose = new Array(33).fill(null).map(() => ({ x: 0, y: 1.2, z: 0, visibility: 0.05 }));
    const put = (i, p, vis = 0.99) => { pose[i] = { x: p.x + n(), y: p.y + n(), z: 0, visibility: vis }; };
    put(0, head(0, -0.01, 0.1));
    put(2, head(-0.032, 0.02, 0.08)); put(5, head(0.032, 0.02, 0.08));
    put(1, head(-0.022, 0.02, 0.085)); put(3, head(-0.045, 0.02, 0.07));
    put(4, head(0.022, 0.02, 0.085)); put(6, head(0.045, 0.02, 0.07));
    put(7, head(-0.075, 0.0, -0.01)); put(8, head(0.075, 0.0, -0.01));
    put(9, head(-0.02, -0.045, 0.09)); put(10, head(0.02, -0.045, 0.09));
    put(11, body(-0.19, 0, 0)); put(12, body(0.19, 0, 0));
    put(23, body(-0.15, -0.5, 0), 0.6); put(24, body(0.15, -0.5, 0), 0.6);
    const hands = [];
    for (const side of ['L', 'R']) {
      const h = s[side];
      const shX = side === 'R' ? 0.19 : -0.19;
      if (!h) {
        put(side === 'R' ? 14 : 13, body(shX * 1.1, -0.28, 0.02));
        put(side === 'R' ? 16 : 15, body(shX, -0.5, 0.08), 0.2);
        continue;
      }
      const pts = buildHand(side, h).map(([x, y, f]) => [x + lean, y, f + lf]);
      const wr = pts[0];
      // elbow: hangs below/behind the shoulder–wrist midpoint
      const el = [(shX + lean + wr[0]) / 2, (0 + wr[1]) / 2 - 0.12, (lf + wr[2]) / 2 - 0.05];
      put(side === 'R' ? 14 : 13, project(el));
      put(side === 'R' ? 16 : 15, project(wr));
      // world landmarks: camera axes, metres, centred on the hand
      let c = [0, 0, 0];
      for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
      c = c.map(v => v / 21);
      hands.push({
        image: pts.map(p => { const q = project(p); return { x: q.x + n(), y: q.y + n(), z: 0 }; }),
        world: pts.map(p => ({ x: -(p[0] - c[0]), y: -(p[1] - c[1]), z: -(p[2] - c[2]) })),
      });
    }
    const face = s.face ? { sim: { yaw: s.yaw, pitch: -s.pitch, roll: 0, tx: s.leanX * 8, ty: 0, tz: -50 + s.leanF * 8,
      gx: s.gx + n() * 40, gy: s.gy + n() * 40 } } : null;
    return { t, W, H, hands, pose, face };
  }

  class SimSource {
    constructor(engine) {
      this.engine = engine; this.state = defaults(); this.timer = null;
      this.status = 'idle'; this.deviceLabel = 'Simulated camera'; this.delegate = 'sim';
      this.procMs = 0;
      this.raw = null;
      G.lastSource = this;
    }
    static async listCameras() { return [{ id: 'sim', label: 'Simulated camera' }]; }
    async preload() {}
    async start() {
      this.stop();
      this.status = 'running';
      this.engine.brightness = 120;
      this.timer = setInterval(() => this.engine.process(frame(this.state, performance.now())), 33);
      return true;
    }
    stop() { if (this.timer) clearInterval(this.timer); this.timer = null; this.status = 'idle'; }
    step(n = 1) { for (let i = 0; i < n; i++) this.engine.process(frame(this.state, performance.now() + i)); }
    reset() { this.state = defaults(); }
  }
  G.SimSource = SimSource;
  G.simFrame = frame;
  G.simDefaults = defaults;
  G.isSim = /[?&]sim=1\b/.test(location.search);
})();
