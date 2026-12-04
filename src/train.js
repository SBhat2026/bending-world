// Personal training (~8 min). Teaches the game YOUR body:
//   Setup  framing, neutral, open/fist curls, push reach
//   Head   neutral, turn right/left, look up, lean in/back, lean sideways
//   Eyes   9 + 9 gaze dots → ridge model, 5-dot check, free look
//   Hands  9 hand shapes × 2 passes → personal shape classifier (kNN)
//   Moves  4 reps of each of the 20 gestures + 25 s of "no moves"
//   Tune   replays every recorded frame through the real recognizer and picks
//          a per-gesture sensitivity that catches your reps without firing on
//          the others → report, "redo weak gestures".
// Everything is driven by tracker frames (state.t), so the sim can run it
// synchronously in tests.
(function () {
  const G = window.GESTURE, GAME = window.GAME;
  const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const REPS = 4;
  const SHAPE_TXT = {
    relaxed: ['🤲', 'Relaxed', 'Let the fingers bend gently, with the thumb resting away from the fingertips.'],
    open: ['🖐', 'Open', 'Fingers straight and spread.'],
    fist: ['✊', 'Fist', 'Curl all four fingers fully into your palm and rest the thumb across them.'],
    point: ['☝️', 'Point', 'Index finger out, the rest curled.'],
    two: ['✌️', 'Two fingers', 'Index + middle out, the rest curled.'],
    pinch0: ['👌', 'Index pinch', 'Thumb tip on your INDEX fingertip, other fingers out.'],
    pinch1: ['🤌', 'Middle pinch', 'Thumb tip on your MIDDLE fingertip (like a snap) — keep the other fingers out.'],
    pinch2: ['🤏', 'Ring pinch', 'Thumb tip on your RING fingertip — keep the other fingers out.'],
    pinch3: ['🤙', 'Pinky pinch', 'Thumb tip on your PINKY tip — keep the other fingers out.'],
  };
  const SHAPE_NAMES = Object.fromEntries(Object.entries(SHAPE_TXT).map(([k, v]) => [k, v[1]]));
  const SECTIONS = [['setup', 'Setup'], ['head', 'Head'], ['eyes', 'Eyes'], ['shapes', 'Hand shapes'], ['gestures', 'Moves'], ['tune', 'Tune']];

  // ---------- step builders ----------
  function headSteps() {
    const F = (st) => st.face && st.face.present ? null : 'Can\'t see your face — face the camera';
    const raw = (st) => ({ yaw: st.face.yaw, pitch: st.face.pitch, tx: st.face.tx, ty: st.face.ty, tz: st.face.tz });
    const step = (id, title, text, key, minD, sign, finish) => ({
      id, sec: 'head', title, text, hold: 1.0,
      need: (st, w) => {
        const f = F(st); if (f) return f;
        const d = st.face[key] - w.face[key + '0'];
        const s = typeof sign === 'function' ? sign(w) : sign;
        if (Math.abs(d) < minD || (s && Math.sign(d) !== s)) return 'Keep going…';
        return null;
      },
      sample: (st) => st.face[key], finish,
    });
    return [
      { id: 'fneutral', sec: 'head', title: 'Head: neutral', text: 'Sit the way you\'ll play and look at the middle of the screen.', hold: 1.4,
        need: F, sample: raw,
        finish: (S, w) => { for (const k of ['yaw', 'pitch', 'tx', 'ty', 'tz']) w.face[k + '0'] = median(S.map(s => s[k])); } },
      step('fright', 'Turn right', 'Turn your head to YOUR RIGHT — as far as you can while still seeing the screen — and hold.', 'yaw', 0.09, 0,
        (S, w) => { w.face.yawR = median(S) - w.face.yaw0; }),
      step('fleft', 'Turn left', 'Now turn your head to YOUR LEFT and hold.', 'yaw', 0.09, (w) => -Math.sign(w.face.yawR || 1),
        (S, w) => { const l = median(S) - w.face.yaw0; w.face.yawR = Math.sign(w.face.yawR || 1) * clamp((Math.abs(w.face.yawR) + Math.abs(l)) / 2 * 0.9, 0.12, 0.8); }),
      step('fup', 'Look up', 'Tilt your head UP a little (keep seeing the screen) and hold.', 'pitch', 0.06, 0,
        (S, w) => { const d = median(S) - w.face.pitch0; w.face.pitchU = Math.sign(d) * clamp(Math.abs(d) * 0.9, 0.08, 0.6); }),
      step('fin', 'Lean in', 'Lean your head TOWARD the screen (like you\'re peering in) and hold. This is how you walk — further = run.', 'tz', 1.5, 0,
        (S, w) => { const d = median(S) - w.face.tz0; w.face.tzIn = Math.sign(d) * clamp(Math.abs(d) * 0.9, 2, 20); }),
      step('fback', 'Sit back', 'Now sit BACK from the screen and hold. This backs you up.', 'tz', 1.5, (w) => -Math.sign(w.face.tzIn || 1),
        (S, w) => { const d = median(S) - w.face.tz0; w.face.tzOut = Math.sign(d) * clamp(Math.abs(d) * 0.9, 2, 20); }),
      step('fside', 'Lean sideways', 'Lean your head to YOUR RIGHT (like tilting your whole upper body) and hold. Leaning sideways strafes.', 'tx', 1.5, 0,
        (S, w) => { const d = median(S) - w.face.tx0; w.face.txR = Math.sign(d) * clamp(Math.abs(d) * 0.9, 1.5, 20); w.face.done = true; }),
    ];
  }
  function dotSteps() {
    const grid = [];
    for (const y of [0.1, 0.5, 0.9]) for (const x of [0.07, 0.5, 0.93]) grid.push({ x, y });
    const shuffled = (a, seed) => a.map((p, i) => ({ p, k: Math.sin(i * 12.9898 + seed) * 43758.5453 % 1 })).sort((a, b) => a.k - b.k).map(o => o.p);
    const extra = [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.3 }, { x: 0.3, y: 0.7 }, { x: 0.7, y: 0.7 }];
    return [
      { id: 'dots1', sec: 'eyes', kind: 'dots', title: 'Eyes: follow the dot', text: 'Keep your head still and follow the dot with your EYES only.', dots: shuffled(grid, 1) },
      { id: 'dots2', sec: 'eyes', kind: 'dots', title: 'Eyes: look naturally', text: 'Follow the dot again — this time look naturally, moving your head a little if you want.', dots: shuffled(grid.concat(extra), 2) },
      { id: 'dotsfit', sec: 'eyes', kind: 'fitgaze', title: 'Eyes: check', text: 'Look at each dot — this checks the accuracy.', dots: [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.25 }, { x: 0.5, y: 0.5 }, { x: 0.25, y: 0.75 }, { x: 0.75, y: 0.75 }] },
      { id: 'gazefree', sec: 'eyes', kind: 'gazefree', title: 'Eyes: free look', text: 'Look around the screen. The ring follows your eyes; small head moves fine-tune it. (Continues by itself.)', dur: 5 },
    ];
  }
  function shapeSteps(only, pass0 = 0) {
    const out = [];
    for (let pass = pass0; pass < pass0 + 2; pass++) for (const c of (only || G.SHAPES)) out.push({ id: 'shape-' + c + '-' + pass, sec: 'shapes', kind: 'shape', cls: c, pass: pass % 2, passId: pass, dur: 3.2 });
    return out;
  }
  function gestureSteps(only) {
    const ids = only || GAME.GESTURE_ORDER;
    const out = ids.map(id => ({ id: 'g-' + id, sec: 'gestures', kind: 'gesture', gid: id }));
    if (!only) out.push({ id: 'idle', sec: 'gestures', kind: 'idle', dur: 25, title: 'No moves', text: 'Now move naturally WITHOUT casting — rest your hands, scratch your head, gesture like you\'re talking, shift in your seat. This teaches the game what NOT to fire on.' });
    return out;
  }

  // spells each gesture casts, for the intro cards
  function spellsFor(gid) {
    return GAME.Elements.list.filter(e => e.unlocked !== false).map(e => {
      const m = e.moves.find(x => x.g === gid);
      return m ? `<span style="color:${e.color}">${e.name}: <b>${m.name}</b></span>` : '';
    }).filter(Boolean).join(' · ');
  }

  // =====================================================================
  GAME.runTraining = function (opts) {
    const { engine, tracker } = opts;
    const original = JSON.parse(JSON.stringify(engine.calib));
    const work = JSON.parse(JSON.stringify(engine.calib));
    engine.setCalib(work);
    const secs = opts.sections || SECTIONS.map(s => s[0]);
    let steps = [];
    if (secs.includes('setup')) steps.push(...G.coreSteps().filter(s => ['framing', 'neutral', 'open', 'fist', 'push'].includes(s.id)).map(s => Object.assign(s, { sec: 'setup' })));
    if (secs.includes('head')) steps.push(...headSteps());
    if (secs.includes('eyes')) steps.push(...dotSteps());
    if (secs.includes('shapes')) steps.push(...shapeSteps());
    if (secs.includes('gestures')) steps.push(...gestureSteps(opts.onlyGestures));
    if (secs.includes('tune')) steps.push({ id: 'tune', sec: 'tune', kind: 'tune', title: 'Tuning to you…' });
    steps.push({ id: 'report', sec: 'tune', kind: 'report', title: 'Your setup' });

    // recordings
    const rec = opts.rec || { frames: [], windows: [], gaze: [], shapes: [], rightOnly: !!opts.rightOnly };
    let recording = false;
    const origProcess = engine.process;
    engine.process = function (raw) {
      if (recording) rec.frames.push(Object.assign({}, raw, { face: null, modifier: !!opts.getModifier?.() }));
      return origProcess.call(engine, raw);
    };
    // live recognizer, for feedback while recording
    const live = new GAME.MoveSystem(engine);
    live.setElement(GAME.Elements.list.find(e => e.unlocked !== false && e.moves.length).id);
    live.sens = (work.gestures && work.gestures.sens) || {};
    live.noRing = true; live.dry = true; live.rightOnly = rec.rightOnly;
    const head = new GAME.HeadControl();

    let si = -1, S = null;            // S = per-step state
    const root = document.createElement('div');
    root.className = 'trn';
    root.innerHTML = `
      <div class="trn-top"><div class="trn-secs"></div><div class="trn-btns"><button data-a="skip">Skip step</button><button data-a="skipsec">Skip section</button><button data-a="cancel">Cancel</button></div></div>
      <div class="trn-mid">
        <div class="trn-kicker"></div><h1 class="trn-title"></h1><div class="trn-text"></div>
        <div class="trn-big"></div>
        <div class="trn-bar"><b></b></div>
        <div class="trn-live"></div>
        <div class="trn-actions"></div>
      </div>
      <div class="trn-dot"></div><div class="trn-gaze"></div>
      <div class="trn-cam"><canvas width="480" height="270"></canvas><div class="trn-info"></div></div>`;
    document.body.appendChild(root);
    const $ = (s) => root.querySelector(s);
    const cv = $('.trn-cam canvas'), ctx = cv.getContext('2d');
    const dot = $('.trn-dot'), gdot = $('.trn-gaze');

    const api = { root, work, rec, get step() { return steps[si]; }, get S() { return S; }, close, steps };
    GAME.trainer = api;

    function setSecs() {
      const cur = steps[si] ? steps[si].sec : 'tune';
      $('.trn-secs').innerHTML = SECTIONS.filter(s => secs.includes(s[0]) || s[0] === 'tune').map(([id, name]) => {
        const idx = steps.findIndex(s => s.sec === id), last = steps.map(s => s.sec).lastIndexOf(id);
        const cls = id === cur ? 'cur' : last >= 0 && last < si ? 'done' : '';
        return `<span class="${cls}">${name}</span>`;
      }).join('');
    }
    function show(kicker, title, text) { $('.trn-kicker').textContent = kicker || ''; $('.trn-title').innerHTML = title || ''; $('.trn-text').innerHTML = text || ''; }
    function bar(k) { $('.trn-bar b').style.width = (clamp(k, 0, 1) * 100).toFixed(0) + '%'; }
    function next() {
      const prev = steps[si];
      if (prev && prev.kind === undefined && prev.finish && S && S.samples && S.samples.length) prev.finish(S.samples, work);
      if (prev?.kind === 'shape' && !steps.slice(si + 1).some(s => s.kind === 'shape')) trainShapes();
      if (prev) engine.setCalib(work);
      si++;
      dot.style.display = 'none'; gdot.style.display = 'none'; $('.trn-big').innerHTML = ''; $('.trn-live').innerHTML = ''; $('.trn-actions').innerHTML = '';
      recording = false;
      if (si >= steps.length) return close(true);
      const st = steps[si];
      S = { t: 0, samples: [], prog: 0 };
      setSecs(); bar(0);
      if (!st.kind) show(st.sec === 'setup' ? 'Setup' : 'Head', st.title, st.text);
      else if (st.kind === 'dots' || st.kind === 'fitgaze') { show('Eyes', st.title, st.text); S.i = 0; S.dt = 0; }
      else if (st.kind === 'gazefree') {
        show('Eyes', st.title, st.text);
        if (!work.gaze) { next(); return; }
      } else if (st.kind === 'shape') {
        const [e, n, txt] = SHAPE_TXT[st.cls];
        show(`Hand shapes · ${st.pass + 1}/2`, `${e} ${n}`, txt + '<br><span class="trn-dim">Hold the requested shape still until the sample bar fills.</span>');
      } else if (st.kind === 'gesture') {
        const gs = live.moves.find(m => m.g === st.gid);
        const n = GAME.GESTURE_ORDER.indexOf(st.gid) + 1;
        show(`Moves · ${n}/20`, gs.gesture, gs.how + '.<br><span class="trn-dim">Keep your hands relaxed until GO, then do the move at your normal speed · ' + spellsFor(st.gid) + '</span>');
        S.phase = 'intro'; S.rep = 0; S.hits = 0; S.pt = 0;
        for (const w of rec.windows) if (w.g === st.gid) w.g = 'ignore';      // re-recording replaces old reps
        recording = true;
      } else if (st.kind === 'idle') { show('Moves', st.title, st.text); recording = true; S.w = { g: 'idle', t0: null, t1: null }; }
      else if (st.kind === 'tune') { show('Tune', st.title, 'Replaying everything you recorded through the recognizer…'); runTune(); }
      else if (st.kind === 'report') report();
      if (st.kind !== 'report') root.classList.remove('reporting');
    }

    // ---------- per-frame driver ----------
    let lastT = 0;
    const offFrame = engine.on('frame', (state) => {
      const dt = lastT ? clamp((state.t - lastT) / 1000, 0.001, 0.1) : 0.033;
      lastT = state.t;
      if (si < 0 || si >= steps.length) return;
      const st = steps[si];
      head.update(state.face, dt);
      G.calState = { step: 'train:' + st.id, title: st.title || st.id, prog: +S.prog.toFixed(2), t: Date.now(), msg: null };
      if (!st.kind) return holdStep(st, state, dt);
      if (st.kind === 'dots' || st.kind === 'fitgaze') return dotsStep(st, state, dt);
      if (st.kind === 'gazefree') {
        S.t += dt; bar(S.t / st.dur);
        gdot.style.display = 'block';
        gdot.style.left = (head.aim.x * 100) + '%'; gdot.style.top = (head.aim.y * 100) + '%';
        if (S.t > st.dur) next();
        return;
      }
      if (st.kind === 'shape') return shapeStep(st, state, dt);
      if (st.kind === 'gesture') return gestureStep(st, state, dt);
      if (st.kind === 'idle') {
        if (S.w.t0 === null) { S.w.t0 = state.t; rec.windows.push(S.w); }
        S.t += dt; S.w.t1 = state.t; bar(S.t / st.dur);
        $('.trn-big').textContent = Math.ceil(st.dur - S.t) + ' s';
        if (S.t > st.dur) next();
      }
    });

    function holdStep(st, state, dt) {
      const msg = st.need(state, work);
      let gateMsg = null;
      if (!msg) {
        S.samples.push(st.sample ? st.sample(state) : 1);
        S.prog += dt / st.hold;
        if (st.gate) { gateMsg = st.gate(S.samples, work); if (gateMsg) S.prog = Math.min(S.prog, 0.95); }
      } else S.prog = Math.max(0, S.prog - dt * 0.8);
      bar(S.prog);
      const extra = st.live ? st.live(state) : '';
      $('.trn-live').innerHTML = (msg ? `<div class="bad">${msg}</div>` : gateMsg ? `<div class="bad">${gateMsg}</div>` : '<div class="good">Hold it…</div>') + extra;
      if (S.prog >= 1) next();
    }

    function dotsStep(st, state, dt) {
      const p = st.dots[S.i];
      dot.style.display = 'block';
      dot.style.left = (p.x * 100) + '%'; dot.style.top = (p.y * 100) + '%';
      S.dt += dt;
      const settle = 0.65, dur = 1.55;
      dot.classList.toggle('go', S.dt > settle);
      const f = state.face;
      if (S.dt > settle && f && f.present && f.blink < 0.45) {
        if (st.kind === 'dots') rec.gaze.push({ x: f.gazeX.slice(), y: [p.x, p.y] });
        else if (f.gaze) S.samples.push({ p, g: { x: f.gaze.rx, y: f.gaze.ry } });
      }
      if (!f || !f.present) $('.trn-live').innerHTML = '<div class="bad">Can\'t see your face</div>';
      else $('.trn-live').innerHTML = '';
      bar((S.i + S.dt / dur) / st.dots.length);
      if (S.dt > dur) {
        S.dt = 0; S.i++;
        if (S.i >= st.dots.length) {
          if (st.id === 'dots2' || (st.id === 'dots1' && !steps.some(s => s.id === 'dots2'))) fitGaze();
          if (st.kind === 'fitgaze') {
            const errs = S.samples.map(s => Math.hypot(s.g.x - s.p.x, (s.g.y - s.p.y) * 0.6));
            const e = errs.length ? median(errs) : null;
            work.gazeErr = e;
            $('.trn-live').innerHTML = e === null ? '' : `<div class="${e < 0.12 ? 'good' : 'bad'}">Gaze error ≈ ${(e * 100).toFixed(0)}% of the screen (~${(e * 30).toFixed(1)}°)</div>`;
          }
          next();
        }
      }
    }
    function fitGaze() {
      if (rec.gaze.length < 40) return;
      const X = rec.gaze.map(s => s.x), Y = rec.gaze.map(s => s.y);
      work.gaze = G.ridgeFit(X, Y, 3);
      engine.setCalib(work);
    }

    function shapeStep(st, state, dt) {
      S.t += dt;
      const hands = (rec.rightOnly ? ['R'] : ['L', 'R']).map(side => state.hands[side]);
      let correct = false;
      for (const hand of hands) {
        if (!hand || hand.stale || hand.speed > 1 || S.t <= 0.85) continue;
        const f = G.shapeFeatures(hand.world);
        const ev = G.shapeEvidence(f);
        // steady frames feed the personal fist/open cut-offs (minus frames that are
        // plainly the opposite shape: still opening the hand, wrong hand…)
        if (!(st.cls === 'fist' && ev.open) && !(st.cls === 'open' && ev.fist)) ((rec.shapeAvg ||= {})[st.cls] ||= []).push(G.avgReach(f));
        // a loosely curled "relaxed" hand can look like a weak fist by the default
        // cut-off: accept it here, the personal cut-off sorts it out afterwards
        const fits = G.shapeMatches(st.cls, ev) || (st.cls === 'relaxed' && !ev.open && !ev.point && !ev.two && ev.pinch < 0 && ev.avg > 0.85);
        if (!fits) continue;
        rec.shapes.push({ f, y: st.cls, pass: st.passId ?? st.pass, ext: hand.ext.slice() });
        correct = true;
      }
      S.validTime = (S.validTime || 0) + (correct ? dt : 0);
      const target = rec.rightOnly ? 1.35 : 2;
      bar(S.validTime / target);
      const hand = hands[0];
      $('.trn-live').textContent = !hands.some(h => h && !h.stale) ? 'Show your hand to the camera' :
        correct ? 'Capturing' : 'Hold the requested shape' + (hand?.shape ? ' · reading ' + (SHAPE_NAMES[hand.shape] || hand.shape) : '');
      if (S.validTime >= target || (!rec.rightOnly && S.t >= st.dur)) {
        next();
      }
    }
    function trainShapes() {
      if (!rec.shapes.length) return;
      work.shapeCuts = G.shapeCuts(rec.shapeAvg || {});
      const m = new G.ShapeModel();
      const r = m.fit(rec.shapes, 140, work.shapeCuts);
      if (m.trained) work.shapes = m.toJSON();
      r.cuts = work.shapeCuts;
      engine.setCalib(work);
      api.shapeResult = r;
    }

    function gestureStep(st, state, dt) {
      const gs = live.moves.find(m => m.g === st.gid);
      S.pt += dt;
      live.modifier = !!opts.getModifier?.();
      live.update(state, dt);
      const evs = live.drain();
      const fired = evs.some(e => e.move.g === st.gid);
      const big = $('.trn-big');
      if (S.phase === 'intro') {
        big.innerHTML = '<span class="trn-dim">Get ready…</span>';
        if (S.pt > 1.4) { S.phase = 'ready'; S.pt = 0; }
      } else if (S.phase === 'ready') {
        big.innerHTML = `<span class="trn-dim">Rep ${S.rep + 1}/${REPS} · ready…</span>`;
        if (S.pt > 0.7) { S.phase = 'go'; S.pt = 0; S.w = { g: st.gid, rep: S.rep, t0: state.t, t1: state.t }; rec.windows.push(S.w); S.hit = false; }
      } else if (S.phase === 'go') {
        S.w.t1 = state.t;
        if (fired) S.hit = true;
        big.innerHTML = `<span class="trn-go">GO!</span> <span class="trn-dim">rep ${S.rep + 1}/${REPS}</span>${S.hit ? ' <span class="good">✓</span>' : ''}`;
        bar((S.rep + S.pt / gs.rep) / REPS);
        if (S.pt > gs.rep) { S.phase = 'rest'; S.pt = 0; if (S.hit) S.hits++; }
      } else if (S.phase === 'rest') {
        big.innerHTML = `<span class="trn-dim">relax</span>`;
        if (S.pt > 0.6) {
          S.rep++; S.pt = 0;
          if (S.rep >= REPS) { st.liveHits = S.hits; next(); return; }
          S.phase = 'ready';
        }
      }
      const h = rec.rightOnly ? state.hands.R : state.hands.R || state.hands.L;
      if (rec.rightOnly) {
        const label = h && !h.stale ? SHAPE_NAMES[h.shape] || h.pose : 'Right hand out of view';
        $('.trn-live').textContent = label + ' · ' + (S.hits + (S.phase === 'go' && S.hit ? 1 : 0)) + '/' + REPS + ' caught';
        return;
      }
      $('.trn-live').innerHTML = h ? `<span class="trn-dim">R <b>${state.hands.R ? (state.hands.R.shape || state.hands.R.pose) : '–'}</b> · L <b>${state.hands.L ? (state.hands.L.shape || state.hands.L.pose) : '–'}</b> · live hits ${S.hits + (S.phase === 'go' && S.hit ? 1 : 0)}/${REPS}</span>` : '<span class="bad">Show your hands</span>';
    }

    // ---------- tuning ----------
    async function runTune() {
      recording = false;
      const big = $('.trn-big');
      const progress = (k, txt) => { bar(k); big.innerHTML = `<span class="trn-dim">${txt}</span>`; };
      try {
        const res = await GAME.tuneGestures(rec, work, progress);
        work.gestures = { sens: res.sens, report: res.report, rightOnly: rec.rightOnly, at: Date.now() };
        api.tuneResult = res;
      } catch (e) { console.error('[tune]', e); $('.trn-live').innerHTML = '<div class="bad">Tuning failed: ' + e.message + '</div>'; }
      engine.setCalib(work);
      next();
    }

    function report() {
      show('Done', 'Your setup', '');
      root.classList.add('reporting');
      // dev server only: keep a copy of the raw landmark recording (no video) for offline tuning
      if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !(tracker && tracker.deviceId === 'sim') && rec.frames.length > 300)
        fetch('/upload', { method: 'POST', body: JSON.stringify({ rec, work, at: Date.now() }) }).catch(() => {});
      const gr = secs.includes('tune') && work.gestures?.report;
      const sr = api.shapeResult || (work.shapes ? { acc: work.shapes.acc } : null);
      let html = '<div class="trn-rep">';
      if (secs.includes('shapes') && !api.shapeResult) html += '<p>No stable hand shapes were captured. Keep your right hand fully in frame and repeat calibration.</p>';
      html += `<div>Hand shapes: <b>${sr && sr.acc !== null ? (sr.acc * 100).toFixed(0) + '%' : '—'}</b> (tested on the pass it didn't learn from)</div>`;
      const pc = (sr && sr.perClass) || (work.shapes && work.shapes.perClass) || {};
      const conf = (sr && sr.confusion) || (work.shapes && work.shapes.confusion) || {};
      const weakShapes = secs.includes('shapes') ? G.SHAPES.filter(c =>
        !rec.shapes.some(s => s.y === c && s.pass % 2 === 0) ||
        !rec.shapes.some(s => s.y === c && s.pass % 2 === 1) || pc[c] < 0.75) : [];
      api.weakShapes = weakShapes;
      if (Object.keys(pc).length || weakShapes.length) {
        html += '<div class="trn-shapes">' + G.SHAPES.filter(c => pc[c] !== undefined || weakShapes.includes(c)).map(c => {
          const row = conf[c] || {}; const worst = Object.entries(row).filter(([k]) => k !== c).sort((a, b) => b[1] - a[1])[0];
          const bad = weakShapes.includes(c);
          return `<span class="${bad ? 'bad' : 'good'}" title="${worst ? 'mostly confused with ' + worst[0] : ''}">${SHAPE_NAMES[c] || c} ${pc[c] == null ? '—' : Math.round(pc[c] * 100) + '%'}${bad && worst ? ' → ' + (SHAPE_NAMES[worst[0]] || worst[0]) : ''}</span>`;
        }).join(' · ') + '</div>';
      }
      if (!rec.rightOnly) html += `<div>Gaze: <b>${work.gazeErr ? '~' + (work.gazeErr * 30).toFixed(1) + '°' : work.gaze ? 'trained' : '—'}</b></div>`;
      const weak = [];
      if (gr) {
        // two side-by-side tables (10 gestures each) so the whole report fits
        const ids = GAME.GESTURE_ORDER.filter(id => gr[id]);
        html += '<div class="trn-cols">';
        for (const half of [ids.slice(0, 10), ids.slice(10)]) {
          html += '<table><tr><th>Gesture</th><th>Caught</th><th>Sens.</th><th>Mix-ups</th></tr>';
          for (const id of half) {
            const r = gr[id];
            const ok = r.hits >= Math.max(1, r.reps - 1) && !r.conf.length;
            if (!ok) weak.push(id);
            html += `<tr class="${ok ? '' : 'weak'}"><td>${live.moves.find(m => m.g === id).gesture}</td><td>${r.hits}/${r.reps}</td><td>${r.sens.toFixed(2)}×</td><td>${r.conf.map(c => (GAME.GESTURE_BY_ID[c] || { name: c }).name).join(', ') || '—'}</td></tr>`;
          }
          html += '</table>';
        }
        html += '</div>';
        if (gr._idle !== undefined) html += `<div>False fires while not casting: <b>${gr._idle}</b></div>`;
      }
      html += '</div>';
      $('.trn-big').innerHTML = html;
      api.weak = weak;
      $('.trn-actions').innerHTML = `<button class="pri" data-a="finish">${opts.startLabel || 'Play'}</button>` +
        ((weak.length && rec.frames.length) || weakShapes.length ? `<button data-a="redo">Redo ${[weakShapes.length ? weakShapes.length + ' shape' + (weakShapes.length > 1 ? 's' : '') : '', weak.length ? weak.length + ' move' + (weak.length > 1 ? 's' : '') : ''].filter(Boolean).join(' + ')}</button>` : '');
      if (!rec.frames.length) api.weak = [];
      bar(1);
    }

    root.addEventListener('click', (e) => {
      const a = e.target && e.target.dataset && e.target.dataset.a;
      if (!a) return;
      if (a === 'skip') next();
      else if (a === 'skipsec') { const sec = steps[si] && steps[si].sec; while (si + 1 < steps.length && steps[si + 1].sec === sec && steps[si + 1].kind !== 'report') si++; next(); }
      else if (a === 'cancel') close(false);
      else if (a === 'finish') close(true);
      else if (a === 'redo') redo(api.weak, api.weakShapes);
    });
    function redo(ids, shapes) {
      // re-record just these shapes / gestures, then retrain + tune again over everything
      const more = [];
      if (shapes && shapes.length) {
        rec.shapes = rec.shapes.filter(x => !shapes.includes(x.y));
        if (rec.shapeAvg) for (const c of shapes) delete rec.shapeAvg[c];
        api.redoN = (api.redoN || 0) + 1;
        more.push(...shapeSteps(shapes, 2 * api.redoN));
      }
      if (ids && ids.length) more.push(...gestureSteps(ids));
      if (rec.frames.length) more.push({ id: 'tune', sec: 'tune', kind: 'tune', title: 'Tuning to you…' });
      more.push({ id: 'report', sec: 'tune', kind: 'report', title: 'Your setup' });
      steps = steps.slice(0, si + 1).concat(more);
      api.steps = steps;
      next();
    }
    api.redo = redo;
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    addEventListener('keydown', onKey);

    let raf = 0;
    function draw() {
      raf = requestAnimationFrame(draw);
      const w = cv.width, h = cv.height;
      ctx.fillStyle = '#10141c'; ctx.fillRect(0, 0, w, h);
      const v = tracker && tracker.video;
      if (v && v.videoWidth) {
        const s = Math.min(w / v.videoWidth, h / v.videoHeight), dw = v.videoWidth * s, dh = v.videoHeight * s;
        ctx.save(); ctx.translate((w + dw) / 2, (h - dh) / 2); ctx.scale(-1, 1); ctx.globalAlpha = 0.8; ctx.drawImage(v, 0, 0, dw, dh); ctx.restore(); ctx.globalAlpha = 1;
      }
      if (engine.state) G.drawSkeleton(ctx, engine.state, { x: 0, y: 0, w, h }, { lineWidth: 2.5, fontScale: 1.1 });
      $('.trn-info').textContent = tracker && tracker.status === 'running'
        ? `${engine.fps ? engine.fps.toFixed(0) : '–'} fps · ${tracker.procMs ? tracker.procMs.toFixed(0) : '–'} ms` : (tracker ? tracker.status : '');
    }
    draw();

    let closed = false;
    function close(ok) {
      if (closed) return; closed = true;
      cancelAnimationFrame(raf); offFrame(); removeEventListener('keydown', onKey);
      engine.process = origProcess;
      G.calState = null;
      root.remove();
      if (GAME.trainer === api) GAME.trainer = null;
      if (G.telemetryEvent) G.telemetryEvent('calibration', { result: ok ? 'trained' : 'cancelled' });
      if (ok) {
        work.done = true; work.trainedAt = Date.now();
        work.deviceId = (tracker && tracker.deviceId) || work.deviceId;
        engine.setCalib(work); G.saveCalib(work);
        GAME.lastRecording = rec;          // kept in memory for re-tuning this session
        if (opts.onDone) opts.onDone(work);
      } else {
        engine.setCalib(original);
        if (opts.onCancel) opts.onCancel();
      }
    }

    (async () => {
      if (tracker && tracker.status !== 'running') {
        show('Setup', 'Starting the camera…', 'Loading camera tracking. The first start takes a few seconds.');
        await tracker.start(work.deviceId || undefined);
        if (tracker.status !== 'running' && work.deviceId) await tracker.start();
        if (tracker.status !== 'running') { show('Camera', 'Camera unavailable', tracker.error || ''); $('.trn-actions').innerHTML = '<button data-a="cancel">Back</button>'; return; }
      }
      next();
    })();
    return api;
  };

  // =====================================================================
  // Tuning: replay recorded frames through a fresh engine (with the trained
  // shape model), then sweep each gesture's sensitivity against its own reps
  // and everything else.
  const MULTS = [0.45, 0.55, 0.68, 0.82, 1, 1.2, 1.45, 1.75, 2.1];
  const yieldUI = () => new Promise(r => setTimeout(r, 0));
  GAME.tuneGestures = async function (rec, work, progress = () => {}) {
    const prevLast = G.lastEngine;
    const eng = new G.Engine();
    G.lastEngine = prevLast;
    eng.keyboardMode = !!rec.rightOnly;
    eng.setCalib(work);
    const states = [];
    for (let i = 0; i < rec.frames.length; i++) {
      const raw = rec.frames[i];
      states.push({ ...eng.process(raw), modifier: raw.modifier });
      if (i % 600 === 0) { progress(0.15 * i / rec.frames.length, 'Re-reading your recording…'); await yieldUI(); }
    }
    const el = GAME.Elements.list.find(e => e.unlocked !== false && e.moves.length === 20);
    const wins = rec.windows.filter(w => w.g !== 'ignore');
    const stub = { state: null, motionK: () => eng.motionK() };
    const run = (sens, only) => {
      const sys = new GAME.MoveSystem(stub);
      sys.rightOnly = !!rec.rightOnly;
      sys.setElement(el.id); sys.dry = true; sys.noRing = true; sys.sens = sens; sys.only = only || null;
      const fires = [];
      for (const st of states) {
        stub.state = st;
        sys.modifier = st.modifier;
        sys.update(st, st.dt);
        for (const ev of sys.drain()) fires.push({ g: ev.move.g, t: st.t });
      }
      return fires;
    };
    const inWin = (f, w) => f.t >= w.t0 - 150 && f.t <= w.t1 + 700;
    const ignore = rec.windows.filter(w => w.g === 'ignore');
    const score = (fires, gid) => {
      const own = wins.filter(w => w.g === gid);
      let hits = 0;
      for (const w of own) if (fires.some(f => f.g === gid && inWin(f, w))) hits++;
      let fp = 0;
      for (const f of fires) {
        if (f.g !== gid) continue;
        if (own.some(w => inWin(f, w)) || ignore.some(w => inWin(f, w))) continue;
        fp++;
      }
      return { hits, reps: own.length, fp };
    };
    const ids = GAME.GESTURE_ORDER.filter(id => wins.some(w => w.g === id));
    const base = { ...(!!work.gestures?.rightOnly === !!rec.rightOnly ? work.gestures?.sens : {}) };
    const sens = Object.assign({}, base);
    const table = {};
    for (let i = 0; i < ids.length; i++) {
      const gid = ids[i];
      progress(0.15 + 0.7 * i / ids.length, `Tuning ${GAME.GESTURE_BY_ID[gid].name}…`);
      await yieldUI();
      const rows = MULTS.map(m => Object.assign({ m }, score(run({ [gid]: m }, gid), gid)));
      table[gid] = rows;
      const best = Math.max(...rows.map(r => r.hits));
      const hiOwn = Math.max(...rows.filter(r => r.hits === best).map(r => r.m));
      // a margin below your weakest rep, and never stricter than 1.25× by
      // default (training reps are bigger than in-game ones); the mix-up pass
      // below tightens further only where something actually misfired
      const target = Math.min(hiOwn * 0.75, 1.25);
      let pick = rows[0], ps = -1e9;
      for (const r of rows) {
        const s = r.hits * 10 - r.fp * 4 - Math.abs(Math.log(r.m / target)) * 2;
        if (s > ps) { ps = s; pick = r; }
      }
      sens[gid] = pick.m;
    }
    // whole system: who fires during whose reps; tighten offenders
    let fires = null;
    for (let round = 0; round < 3; round++) {
      progress(0.85 + round * 0.04, 'Checking for mix-ups…');
      await yieldUI();
      fires = run(sens, null);
      let changed = false;
      for (const gid of ids) {
        const s = score(fires, gid);
        if (!s.fp) continue;
        const rows = table[gid];
        const cur = rows.findIndex(r => r.m === sens[gid]);
        const stricter = rows.slice(cur + 1).find(r => r.hits >= rows[cur].hits && r.fp < rows[cur].fp);
        if (stricter) { sens[gid] = stricter.m; changed = true; }
      }
      if (!changed) break;
    }
    fires = run(sens, null);
    // report
    const report = {};
    for (const gid of ids) {
      const s = score(fires, gid);
      const own = wins.filter(w => w.g === gid);
      const conf = new Set();
      for (const f of fires) if (f.g !== gid && own.some(w => inWin(f, w))) conf.add((rec.rightOnly ? el.soloMoves : el.moves).find(m => m.g === f.g).gesture);
      report[gid] = { hits: s.hits, reps: s.reps, fp: s.fp, sens: sens[gid], conf: [...conf] };
    }
    const idleW = wins.filter(w => w.g === 'idle');
    report._idle = fires.filter(f => idleW.some(w => inWin(f, w))).length;
    progress(1, 'Done');
    return { sens, report, table, frames: states.length };
  };
})();
