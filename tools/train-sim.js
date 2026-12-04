// Drives the whole personal training with the synthetic tracker, synchronously:
// a scripted "player" follows every prompt (head turns, gaze dots, hand shapes,
// 4 reps of each gesture via the gesture-tests scripts, idle fidgeting), then
// the real tuner runs. Usage (page ?sim=1):
//   eval(await (await fetch('/tools/gesture-tests.js')).text());
//   eval(await (await fetch('/tools/train-sim.js')).text());
//   await GAME.simTrain()   → { shapes, gazeErr, report, sens, frames }
(function () {
  const PI = Math.PI;
  const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
  const CASE_OF = { punch: 'jab', charge: 'charged', twin: 'twin', swipe: 'whip', palm: 'shield', push: 'burst', stance: 'flamethrower',
    spread: 'wall', uppercut: 'eruption', slam: 'nova', raise: 'meteor', circle: 'vortex', twist: 'drill', pinch0: 'darts',
    pinch1: 'mine', pinch2: 'disc', pinch3: 'ignite', stab: 'lightning', thrust: 'jet', press: 'smother' };
  const open = (o) => Object.assign({ pose: 'open', x: 0.2, y: -0.15, f: 0.2, tilt: 0.3 }, o);
  // drift back to a relaxed rest pose at human speed (no teleports)
  function easeRest(s) {
    const tgt = { R: open({ pose: 'relaxed' }), L: open({ pose: 'relaxed', x: -0.2 }) };
    for (const sd of ['R', 'L']) {
      const a = s[sd] || tgt[sd], b = tgt[sd], o = Object.assign({}, a);
      for (const key of ['x', 'y', 'f', 'tilt', 'yaw', 'roll']) o[key] = lerp(a[key] ?? 0, b[key] ?? 0, 0.12);
      const d = Math.abs(o.x - b.x) + Math.abs(o.y - b.y) + Math.abs(o.f - b.f);
      o.pose = d < 0.08 ? 'relaxed' : a.pose; o.pinch = null;
      s[sd] = o;
    }
  }

  window.GAME.simTrain = async function (opts = {}) {
    const g = GAME.game, G = GESTURE;
    const cases = GAME._gestureCases;
    const fake = { status: 'running', video: null, deviceId: 'sim', procMs: 0, start: async () => true };
    let result = null;
    // attach: keep driving a trainer that is already open (e.g. after pressing "Redo")
    let mod = false;
    const T = opts.attach || GAME.runTraining({ engine: g.engine, tracker: fake, sections: opts.sections,
      rightOnly: !!opts.rightOnly, getModifier: () => mod,
      onDone: (c) => { result = c; }, onCancel: () => { result = false; } });
    await new Promise(r => setTimeout(r, 0));
    let s = G.simDefaults(); s.noise = opts.noise ?? 0.0012;
    let t = (g._simT || 1000) + 1000, n = 0, lastId = null, rnd = 1;
    const rand = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647;
    let gStart = null, idleTgt = null, react = 0, prevShape = 'relaxed', drop = { L: 0, R: 0 };
    const H = opts.human;     // realistic person: slow starts, sloppy transitions, tracking dropouts
    while (GAME.trainer === T && n < 60000) {
      const st = T.step; if (!st) break;
      if (st.id !== lastId) {
        if (lastId && /^shape-/.test(lastId)) prevShape = lastId.split('-')[1];
        lastId = st.id; s = G.simDefaults(); s.noise = opts.noise ?? 0.0012; gStart = null;
      }
      const k = n * 0.033;
      // ---- script the player for this step ----
      switch (st.kind) {
        case undefined: {
          const id = st.id;
          if (id === 'fist') { s.R = open({ pose: 'fist' }); s.L = open({ pose: 'fist', x: -0.2 }); }
          if (id === 'push') { const f = 0.1 + 0.4 * (0.5 + 0.5 * Math.sin(k * 3)); s.R = open({ pose: 'fist', f }); s.L = open({ pose: 'fist', x: -0.2, f }); }
          if (id === 'open') { s.R = open({ tilt: 0 }); s.L = open({ x: -0.2, tilt: 0 }); }
          if (id === 'fright') s.yaw = 0.3; if (id === 'fleft') s.yaw = -0.3;
          if (id === 'fup') s.pitch = -0.25; if (id === 'fin') s.leanF = 0.6; if (id === 'fback') s.leanF = -0.6; if (id === 'fside') s.leanX = 0.6;
          break;
        }
        case 'dots': case 'fitgaze': {
          const p = st.dots[Math.min(T.S.i, st.dots.length - 1)];
          s.gx = (p.x - 0.5) * 2; s.gy = (p.y - 0.5) * 2;
          s.yaw = st.id === 'dots2' ? s.gx * 0.08 : 0;
          break;
        }
        case 'shape': {
          let pose = st.cls;
          if (opts.swap && opts.swap[pose] && !(opts.swapOnce && st.passId > 1)) pose = opts.swap[pose];   // a person doing the wrong shape
          // a person needs ~0.8 s to change shape; pinches are sometimes loose
          if (H && T.S.t < 0.8) pose = prevShape;
          else if (H && /^pinch/.test(pose) && rand() < 0.12) pose = 'relaxed';
          else if (H && pose === 'fist' && rand() < 0.08) pose = 'point';
          const v = (a, f) => a * Math.sin(k * f + st.pass);
          s.R = { pose, x: 0.2 + v(0.08, 1.3), y: -0.15 + v(0.08, 0.9), f: 0.2 + v(0.08, 0.7), tilt: 0.5 + v(0.6, 1.1), yaw: v(0.6, 0.8), roll: v(0.5, 1.7) };
          s.L = { pose, x: -0.2 + v(0.08, 1.1), y: -0.15 + v(0.08, 1.3), f: 0.2 + v(0.08, 0.9), tilt: 0.5 + v(0.6, 0.9), yaw: v(0.6, 1.2), roll: v(0.5, 1.3) };
          break;
        }
        case 'gesture': {
          if (opts.rightOnly) {
            // one hand (right) + F on the keyboard: scripts from tools/solo-tests.js
            const sc = GAME._soloCases.find(x => x.g === st.gid);
            const ph = T.S.phase;
            s.L = null;
            if (ph === 'go') {
              if (gStart === null) { gStart = n; react = H ? Math.round(9 + rand() * 18) : 0; }
              const i = n - gStart - react;
              const rest = open({ pose: 'relaxed' }), start = sc.run(0);
              mod = !!sc.mod && i >= -4;
              if (i < 10) { const o = Object.assign({}, start); for (const key of ['x', 'y', 'f', 'tilt', 'roll']) o[key] = lerp(rest[key] ?? 0, start[key] ?? 0, Math.max(0, i) / 10); s.R = i < 0 ? (s.R || rest) : o; }
              else if (i < 14) s.R = start;
              else if (i - 14 < (sc.n || 24)) s.R = sc.run(i - 14);
              else { mod = false; easeRest(s); s.L = null; }
            } else { gStart = null; mod = false; easeRest(s); s.L = null; }
            break;
          }
          const c = cases.find(x => x.name === CASE_OF[st.gid]);
          const ph = T.S.phase;
          if (ph === 'go') {
            // like a person: from rest, get into the start pose, then do the move
            if (gStart === null) { gStart = n; react = H ? Math.round(9 + rand() * 18) : 0; }   // 0.3–0.9 s reaction
            const i = n - gStart - 6 - react;
            if (i < 0) {
              // ease from rest into the start pose over 6 frames (people don't teleport)
              const from = { R: s.R, L: s.L }, tgt = G.simDefaults(); (c.pre || c.run)(tgt, 0);
              const k = (i + 7) / 6;
              for (const sd of ['R', 'L']) {
                if (!tgt[sd]) { s[sd] = null; continue; }
                const a = from[sd] || tgt[sd], b = tgt[sd], o = Object.assign({}, b);
                for (const key of ['x', 'y', 'f', 'tilt', 'yaw', 'roll']) o[key] = lerp(a[key] ?? 0, b[key] ?? 0, k);
                s[sd] = o;
              }
            } else if (i < (c.n || 24)) c.run(s, i); else easeRest(s);
          } else { gStart = null; easeRest(s); }
          break;
        }
        case 'idle': {
          // fidget: hands drift around in loose shapes, slowly
          if (!idleTgt || n % 45 === 0) idleTgt = { rx: 0.1 + rand() * 0.25, ry: -0.3 + rand() * 0.4, lx: -0.1 - rand() * 0.25, ly: -0.3 + rand() * 0.4,
            pr: ['open', 'relaxed', 'relaxed', 'fist'][Math.floor(rand() * 4)], pl: ['open', 'relaxed', 'relaxed'][Math.floor(rand() * 3)] };
          const cur = s.R && s.R.pose ? s : null;
          s.R = { pose: idleTgt.pr, x: lerp(cur ? s.R.x : 0.2, idleTgt.rx, 0.06), y: lerp(cur ? s.R.y : -0.15, idleTgt.ry, 0.06), f: 0.18, tilt: 0.4 };
          s.L = { pose: idleTgt.pl, x: lerp(s.L && s.L.x !== undefined ? s.L.x : -0.2, idleTgt.lx, 0.06), y: lerp(s.L && s.L.y !== undefined ? s.L.y : -0.15, idleTgt.ly, 0.06), f: 0.18, tilt: 0.4 };
          break;
        }
        case 'tune': {
          // tuning runs async; wait for it
          await new Promise(r => setTimeout(r, 50));
          continue;
        }
        case 'report': {
          const out = { shapes: T.shapeResult && { acc: T.shapeResult.acc, n: T.shapeResult.n }, gazeErr: T.work.gazeErr,
            face: T.work.face, report: T.work.gestures && T.work.gestures.report, sens: T.work.gestures && T.work.gestures.sens,
            frames: T.rec.frames.length, weak: T.weak, steps: n };
          g._simT = t;
          if (opts.keepOpen) return Object.assign(out, { trainer: T });
          T.close(true);
          return out;
        }
      }
      t += 33; n++;
      if (H && st.kind === 'gesture' && T.S.phase === 'go') {
        // MediaPipe loses fast hands now and then: bursts of 2–5 missing frames
        const f = Object.assign({}, s);
        for (const sd of ['L', 'R']) {
          if (drop[sd] > 0) { drop[sd]--; f[sd] = null; }
          else if (rand() < 0.035) drop[sd] = 1 + Math.floor(rand() * 4);
        }
        g.engine.process(G.simFrame(f, t));
      } else g.engine.process(G.simFrame(s, t));
    }
    g._simT = t;
    return { result, n };
  };
})();
