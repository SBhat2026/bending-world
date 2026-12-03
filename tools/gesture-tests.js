// Sim-driven gesture → move tests. Run in the page console (or via the test
// harness): await GAME.gestureTests()  → [{name, want, got, ok}]
// Each case drives GESTURE.sim frames synchronously (+33 ms each) through the
// real engine + move system, and records which moves fired.
(function () {
  const PI = Math.PI;
  const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
  const open = (o) => Object.assign({ pose: 'open', x: 0.2, y: -0.15, f: 0.2, tilt: 0.3 }, o);
  const CASES = [
    { name: 'jab', want: 'jab', run: (s, i) => { s.R = open({ pose: 'fist', f: i < 10 ? 0.08 : lerp(0.08, 0.45, (i - 10) / 4) }); } },
    { name: 'twin', want: 'twin', run: (s, i) => { const f = i < 10 ? 0.08 : lerp(0.08, 0.45, (i - 10) / 4); s.R = open({ pose: 'fist', f }); s.L = open({ pose: 'fist', x: -0.2, f }); } },
    { name: 'charged', want: 'charged', n: 50, run: (s, i) => { s.R = open({ pose: 'fist', f: i < 40 ? 0.02 : lerp(0.02, 0.45, (i - 40) / 4) }); } },
    { name: 'whip', want: 'whip', run: (s, i) => { s.L = null; s.R = open({ tilt: 0.1, x: i < 10 ? 0.4 : lerp(0.4, -0.05, (i - 10) / 4) }); } },
    { name: 'shield', want: 'shield', run: (s, i) => { s.R = open({ tilt: 0, f: lerp(0.15, 0.34, i / 12) }); } },
    { name: 'burst', want: 'burst', run: (s, i) => { s.R = open({ tilt: 0, f: i < 10 ? 0.1 : i < 15 ? lerp(0.1, 0.45, (i - 10) / 4) : 0.12 }); } },
    { name: 'flamethrower', want: 'flamethrower', pre: (s) => { s.R = open({ tilt: 0, x: 0.2, f: 0.15 }); s.L = open({ tilt: 0, x: -0.2, f: 0.15 }); }, run: (s, i) => { const k = i / 8; s.R = open({ tilt: 0, x: lerp(0.2, 0.05, k), f: lerp(0.15, 0.3, k) }); s.L = open({ tilt: 0, x: lerp(-0.2, -0.05, k), f: lerp(0.15, 0.3, k) }); } },
    { name: 'wall', want: 'wall', run: (s, i) => { const x = i < 10 ? 0.06 : lerp(0.06, 0.42, (i - 10) / 5); s.R = open({ tilt: PI / 2, x, f: 0.3 }); s.L = open({ tilt: PI / 2, x: -x, f: 0.3 }); } },
    { name: 'eruption', want: 'eruption', run: (s, i) => { s.R = open({ pose: 'fist', y: i < 10 ? -0.3 : lerp(-0.3, 0.12, (i - 10) / 4) }); } },
    { name: 'nova', want: 'nova', n: 34, run: (s, i) => { const y = i < 12 ? lerp(-0.1, 0.36, i / 10) : i < 22 ? 0.36 : lerp(0.36, -0.15, (i - 22) / 4); s.R = open({ pose: 'fist', y }); s.L = open({ pose: 'fist', x: -0.2, y }); } },
    { name: 'meteor', want: 'meteor', n: 50, pre: (s) => { s.R = open(); s.L = open({ x: -0.2 }); }, run: (s, i) => { const f = i < 38 ? 0.15 : lerp(0.15, 0.5, (i - 38) / 4); const h = { tilt: PI / 2, roll: PI, y: lerp(-0.1, 0.28, i / 6), f }; s.R = open(h); s.L = open(Object.assign({ x: -0.2 }, h)); } },
    { name: 'vortex', want: 'vortex', n: 50, run: (s, i) => { const a = i * 0.42; s.R = open({ pose: 'point', x: 0.2 + 0.09 * Math.cos(a), y: -0.05 + 0.09 * Math.sin(a) }); } },
    { name: 'drill', want: 'drill', run: (s, i) => { s.R = open({ pose: 'fist', f: 0.35, tilt: 1.2, roll: i < 10 ? 0 : lerp(0, 1.7, (i - 10) / 5) }); } },
    { name: 'darts', want: 'darts', run: (s, i) => { s.R = open({ tilt: 0.1, pinch: i < 14 && i > 4 ? 0 : null }); } },
    { name: 'mine', want: 'mine', run: (s, i) => { s.R = open({ tilt: 0.1, pinch: i < 14 && i > 4 ? 1 : null }); } },
    { name: 'disc', want: 'disc', run: (s, i) => { s.R = open({ tilt: 0.1, pinch: i < 14 && i > 4 ? 2 : null }); } },
    { name: 'ignite', want: 'ignite', run: (s, i) => { s.R = open({ tilt: 0.1, pinch: i > 4 ? 3 : null }); } },
    { name: 'lightning', want: 'lightning', n: 40, run: (s, i) => {
      const x = i < 10 ? 0.05 : lerp(0.05, 0.4, (i - 10) / 4);
      s.L = open({ pose: 'two', x: -x }); s.R = open({ pose: 'two', x, f: i < 28 ? 0.1 : lerp(0.1, 0.45, (i - 28) / 4) }); } },
    { name: 'jet', want: 'jet', run: (s, i) => { const y = i < 10 ? -0.1 : lerp(-0.1, -0.4, (i - 10) / 4); s.R = open({ pose: 'fist', y }); s.L = open({ pose: 'fist', x: -0.2, y }); } },
    { name: 'smother', want: 'smother', n: 40, run: (s, i) => { const y = i < 8 ? 0 : lerp(0, -0.3, (i - 8) / 24); s.R = open({ tilt: PI / 2, y, x: 0.25 }); s.L = open({ tilt: PI / 2, y, x: -0.25 }); } },
    { name: 'idle hands (no move)', want: null, n: 40, run: (s, i) => { s.R = open({ x: 0.2 + 0.02 * Math.sin(i / 5) }); s.L = open({ x: -0.2 }); } },
    { name: 'idle fists (no move)', want: null, n: 40, run: (s, i) => { s.R = open({ pose: 'fist' }); s.L = open({ pose: 'fist', x: -0.2 }); } },
  ];

  window.GAME._gestureCases = CASES;
  window.GAME.gestureTests = function (only) {
    const g = GAME.game, G = GESTURE;
    const wasActive = g.active, wasPaused = g.paused;
    g.active = true; g.paused = true;
    const fired = [];
    const origFlash = g.ui.flash.bind(g.ui);
    g.ui.flash = (id) => { fired.push(id); origFlash(id); };
    const results = [];
    for (const c of CASES) {
      if (only && !only.includes(c.name)) continue;
      g.moves.cd = {}; g.moves.holds.forEach(h => h.ending = true);
      for (const s of ['L', 'R']) { g.moves.mem[s] = { hist: [], armed: true }; }
      g.moves.mem.two = { hist: [] };
      g._simState = G.simDefaults(); g._simState.noise = 0.0004;
      g.test.run(6, (s) => (c.pre || c.run)(s, 0));     // settle into the gesture's starting pose
      fired.length = 0;
      const n = c.n || 24;
      g.test.run(n, (s, i) => c.run(s, i));
      g.test.run(6);
      const got = [...new Set(fired)];
      const ok = c.want ? got.includes(c.want) && got.length === 1 : got.length === 0;
      results.push({ name: c.name, want: c.want, got: got.join(',') || '—', ok });
    }
    g.ui.flash = origFlash;
    g.active = wasActive; g.paused = wasPaused;
    g._simState = G.simDefaults();
    return results;
  };
  window.GAME.lookTest = function () {
    const g = GAME.game, G = GESTURE;
    g.active = true; g.paused = true;
    g._simState = G.simDefaults(); g.test.run(10);
    g.test.run(4, (s) => { s.R = { pose: 'shaka', x: 0.2, y: -0.15, f: 0.2, tilt: 0.3 }; });
    const y0 = g.player.yaw;
    g.test.run(10, (s) => { s.R = { pose: 'shaka', x: 0.2, y: -0.15, f: 0.2, tilt: 0.3 }; });
    const y1 = g.player.yaw;
    g.test.run(20, (s) => { s.R = { pose: 'shaka', x: 0.45, y: -0.15, f: 0.2, tilt: 0.3 }; });
    const y2 = g.player.yaw;
    const rate = g.moves.look.yawRate;
    g.test.run(10, (s) => { s.R = { pose: 'open', x: 0.45, y: -0.15, f: 0.2, tilt: 0.3 }; });
    const y3 = g.player.yaw;
    g.paused = false;
    return { heldStill: +(y1 - y0).toFixed(3), movedRight: +(y2 - y1).toFixed(3), rate: +rate.toFixed(2), afterRelease: +(g.player.yaw - y2).toFixed(3) };
  };
  window.GAME.ringTest = function () {
    const g = GAME.game, G = GESTURE;
    g.active = true; g.paused = true;
    g._simState = G.simDefaults(); g.test.run(10);
    const seen = { opened: false };
    g.test.run(25, (s) => { s.R = { pose: 'open', x: 0.03, y: -0.1, f: 0.25, tilt: 0, yaw: PI / 2 }; s.L = { pose: 'open', x: -0.03, y: -0.1, f: 0.25, tilt: 0, yaw: -PI / 2 }; if (g.moves.ring.open) seen.opened = true; });
    // slide joined hands to the player's right → next element (Water, locked)
    g.test.run(10, (s) => { s.R.x = 0.18; s.L.x = 0.12; });
    seen.sel = g.moves.ring.sel;
    g.test.run(8, (s) => { s.R.x = 0.45; s.L.x = -0.25; s.R.yaw = 0; s.L.yaw = 0; });
    seen.closed = !g.moves.ring.open;
    seen.element = g.moves.element.id;
    g.paused = false;
    return seen;
  };
})();
