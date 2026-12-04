// Right-hand-only gesture tests (left hand is on the keyboard; F = modifier).
// Page console (?sim=1):
//   eval(await (await fetch('/tools/solo-tests.js')).text()); GAME.soloTests({ noise: 0.002 })
// Drives a fresh keyboard-mode Engine + right-only MoveSystem with synthetic
// right-hand frames and reports which gestures fired for each scripted case.
(function () {
  const PI = Math.PI;
  const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
  const H = (o) => Object.assign({ pose: 'open', x: 0.2, y: -0.15, f: 0.2, tilt: 0.3 }, o);
  // sim axes: y + = up, f + = toward the screen, tilt PI/2 = palm down, roll PI flips it up
  const CASES = [
    { g: 'punch', run: (i) => H({ pose: 'fist', f: i < 10 ? 0.08 : lerp(0.08, 0.45, (i - 10) / 4) }) },
    { g: 'charge', n: 66, run: (i) => H({ pose: 'fist', f: i < 56 ? 0.02 : lerp(0.02, 0.45, (i - 56) / 4) }) },
    { g: 'twin', mod: true, run: (i) => H({ pose: 'fist', f: i < 10 ? 0.08 : lerp(0.08, 0.45, (i - 10) / 4) }) },
    { g: 'swipe', run: (i) => H({ tilt: 0.1, x: i < 10 ? 0.4 : lerp(0.4, -0.05, (i - 10) / 4) }) },
    { g: 'palm', run: (i) => H({ tilt: 0, f: lerp(0.15, 0.34, i / 12) }) },
    { g: 'push', run: (i) => H({ tilt: 0, f: i < 10 ? 0.1 : i < 15 ? lerp(0.1, 0.45, (i - 10) / 4) : 0.12 }) },
    { g: 'stance', mod: true, run: (i) => H({ tilt: 0, f: lerp(0.15, 0.34, i / 12) }) },
    { g: 'spread', run: (i) => H({ tilt: PI / 2, f: 0.3, x: i < 10 ? 0.45 : lerp(0.45, -0.05, (i - 10) / 5) }) },
    { g: 'uppercut', run: (i) => H({ pose: 'fist', y: i < 10 ? -0.3 : lerp(-0.3, 0.12, (i - 10) / 4) }) },
    { g: 'slam', mod: true, n: 34, run: (i) => H({ pose: 'fist', y: i < 12 ? lerp(-0.1, 0.36, i / 10) : i < 22 ? 0.36 : lerp(0.36, -0.15, (i - 22) / 4) }) },
    { g: 'raise', n: 50, run: (i) => H({ tilt: PI / 2, roll: PI, y: lerp(-0.1, 0.22, i / 6), f: i < 38 ? 0.15 : lerp(0.15, 0.5, (i - 38) / 4) }) },
    { g: 'circle', n: 50, run: (i) => { const a = i * 0.42; return H({ pose: 'point', x: 0.2 + 0.09 * Math.cos(a), y: -0.05 + 0.09 * Math.sin(a) }); } },
    { g: 'twist', run: (i) => H({ pose: 'fist', f: 0.35, tilt: 1.2, roll: i < 10 ? 0 : lerp(0, 1.7, (i - 10) / 5) }) },
    { g: 'pinch0', run: (i) => H({ tilt: 0.1, pinch: i < 14 && i > 4 ? 0 : null }) },
    { g: 'pinch1', run: (i) => H({ tilt: 0.1, pinch: i < 14 && i > 4 ? 1 : null }) },
    { g: 'pinch2', run: (i) => H({ tilt: 0.1, pinch: i < 14 && i > 4 ? 2 : null }) },
    { g: 'pinch3', run: (i) => H({ tilt: 0.1, pinch: i > 4 ? 3 : null }) },
    { g: 'stab', run: (i) => H({ pose: 'two', f: i < 10 ? 0.08 : lerp(0.08, 0.45, (i - 10) / 4) }) },
    { g: 'thrust', run: (i) => H({ pose: 'fist', y: i < 10 ? -0.05 : lerp(-0.05, -0.4, (i - 10) / 4) }) },
    { g: 'press', n: 40, run: (i) => H({ tilt: PI / 2, x: 0.2, y: i < 8 ? 0 : lerp(0, -0.3, (i - 8) / 24) }) },
    { g: null, name: 'idle open', n: 60, run: (i) => H({ x: 0.2 + 0.02 * Math.sin(i / 5) }) },
    { g: null, name: 'idle relaxed', n: 60, run: (i) => H({ pose: 'relaxed', y: -0.15 + 0.03 * Math.sin(i / 7) }) },
    { g: null, name: 'idle fist', n: 30, run: () => H({ pose: 'fist' }) },
    { g: null, name: 'F + idle open', mod: true, n: 40, run: (i) => H({ x: 0.2 + 0.02 * Math.sin(i / 5) }) },
  ];
  GAME._soloCases = CASES;

  GAME.soloTests = function (opts = {}) {
    const G = GESTURE;
    const eng = new G.Engine();
    eng.keyboardMode = true;
    if (opts.calib) eng.setCalib(opts.calib);
    const sys = new GAME.MoveSystem(eng);
    sys.rightOnly = true; sys.noRing = true; sys.dry = true;
    sys.setElement(opts.element || 'fire');
    let t = 5000;
    const out = [];
    for (const c of CASES) {
      sys.cd = {}; sys.holds.length = 0; sys.drain();
      sys.mem.L = { hist: [], armed: true }; sys.mem.R = { hist: [], armed: true }; sys.mem.two = { hist: [] };
      const step = (hand, mod) => {
        const s = G.simDefaults(); s.noise = opts.noise ?? 0.0006; s.L = null; s.R = hand;
        t += 33;
        const st = eng.process(G.simFrame(s, t));
        sys.modifier = !!mod;
        sys.update(st, 0.033);
        return sys.drain().map(e => e.move.g);
      };
      // rest relaxed, then settle into the start pose
      for (let i = 0; i < 10; i++) step(H({ pose: 'relaxed' }), false);
      // ease into the start pose like a person would (no teleport → no fake swipe)
      const rest = H({ pose: 'relaxed' }), start = c.run(0);
      for (let i = 1; i <= 10; i++) {
        const o = Object.assign({}, start);
        for (const k of ['x', 'y', 'f', 'tilt', 'roll']) o[k] = lerp(rest[k] ?? 0, start[k] ?? 0, i / 10);
        step(o, c.mod);
      }
      for (let i = 0; i < 4; i++) step(start, c.mod);
      sys.cd = {}; sys.drain();
      const got = new Set();
      for (let i = 0; i < (c.n || 24); i++) step(c.run(i), c.mod).forEach(x => got.add(x));
      for (let i = 0; i < 6; i++) step(c.run((c.n || 24) - 1), c.mod).forEach(x => got.add(x));
      const g = [...got];
      const ok = c.g ? g.includes(c.g) && g.length === 1 : g.length === 0;
      out.push({ name: c.name || c.g, got: g.join(',') || '—', ok });
    }
    return { pass: out.filter(r => r.ok).length, of: out.length, fails: out.filter(r => !r.ok) };
  };
})();
