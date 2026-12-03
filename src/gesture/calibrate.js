// Calibration + interactive gesture tutorial.
// Framing check → neutral pose → open hands → fists → push → head turn → lean,
// then game-specific practice steps (e.g. "thwip and push to fire a web").
// Results go to localStorage and are shared by every page.
(function () {
  const G = window.GESTURE = window.GESTURE || {};
  const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const pct = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const anyHand = (st) => st.hands.L || st.hands.R;

  function coreSteps() {
    return [
      {
        id: 'framing', title: 'Frame yourself',
        text: 'Sit where you\'ll play. Your head, both shoulders and both elbows need to be in view, with room above your head for raised hands.',
        hold: 1.2,
        need: (st) => st.framing.ok ? null : st.framing.issues[0],
        live: (st) => {
          const c = st.framing.checks || {};
          const row = (k, label) => `<span class="${c[k] ? 'good' : 'bad'}">${c[k] ? '✓' : '✗'} ${label}</span>`;
          return `<div class="gc-checks">${row('head', 'Head')}${row('shoulders', 'Shoulders')}${row('elbows', 'Elbows (optional)')}${row('distance', 'Distance')}${row('centered', 'Centered')}${row('headroom', 'Headroom')}${row('light', 'Lighting')}</div>`;
        },
      },
      {
        id: 'neutral', title: 'Relax',
        text: 'Sit naturally and look at the middle of the screen. Hold your hands loosely in front of your chest.',
        hold: 1.6,
        need: (st) => !st.body.present ? 'Can\'t see your shoulders' : (!anyHand(st) ? 'Bring your hands up in front of your chest' : null),
        sample: (st) => ({
          midX: st.body.mid.x / st.W, midY: st.body.mid.y / st.H, sw: st.body.sw / st.W,
          yaw: st.body.yawRaw, pitch: st.body.pitchRaw,
          rL: st.hands.L ? st.hands.L.reachRaw : null, rR: st.hands.R ? st.hands.R.reachRaw : null,
        }),
        finish: (S, c) => {
          c.framing.midX = median(S.map(s => s.midX));
          c.framing.midY = median(S.map(s => s.midY));
          c.framing.sw = median(S.map(s => s.sw));
          c.head.yaw0 = median(S.map(s => s.yaw));
          c.head.pitch0 = median(S.map(s => s.pitch));
          for (const side of ['L', 'R']) {
            const r = S.map(s => s['r' + side]).filter(v => v !== null);
            if (r.length > 5) c.hands[side].r0 = median(r);
          }
          // the other hand inherits if only one was seen
          if (S.every(s => s.rL === null)) c.hands.L.r0 = c.hands.R.r0;
          if (S.every(s => s.rR === null)) c.hands.R.r0 = c.hands.L.r0;
        },
      },
      {
        id: 'open', title: 'Open hands',
        text: 'Raise both hands, fingers straight and spread, palms facing the screen.',
        hold: 1.2,
        need: (st) => (!st.hands.L || !st.hands.R) ? 'Show both hands' : null,
        sample: (st) => ({ L: st.hands.L.curl.slice(), R: st.hands.R.curl.slice() }),
        finish: (S, c) => {
          for (const side of ['L', 'R']) for (let i = 0; i < 4; i++) c.hands[side].open[i] = median(S.map(s => s[side][i]));
        },
      },
      {
        id: 'fist', title: 'Fists',
        text: 'Now make two fists and hold them up.',
        hold: 1.2,
        need: (st) => (!st.hands.L || !st.hands.R) ? 'Show both hands'
          : (st.hands.L.curl[1] < 1.6 || st.hands.R.curl[1] < 1.6) ? 'Close your hands into fists' : null,
        sample: (st) => ({ L: st.hands.L.curl.slice(), R: st.hands.R.curl.slice() }),
        finish: (S, c) => {
          for (const side of ['L', 'R']) for (let i = 0; i < 4; i++) {
            const f = median(S.map(s => s[side][i]));
            // a squashed range would make every pose flicker — keep the default
            if (f - c.hands[side].open[i] > 1.0) c.hands[side].fist[i] = f;
          }
        },
      },
      {
        id: 'push', title: 'Push forward',
        text: 'Push both fists slowly toward the screen as far as is comfortable, then bring them back. Do it twice.',
        hold: 2.6,
        need: (st) => !anyHand(st) ? 'Keep your hands in view' : null,
        sample: (st) => ({ rL: st.hands.L ? st.hands.L.reachRaw : null, rR: st.hands.R ? st.hands.R.reachRaw : null }),
        gate: (S, c) => {
          const r = S.map(s => Math.max(s.rL ?? -9, s.rR ?? -9)).filter(v => v > -9);
          const r0 = Math.min(c.hands.L.r0, c.hands.R.r0);
          return r.length && Math.max(...r) > r0 + 0.15 ? null : 'Push further toward the screen';
        },
        finish: (S, c) => {
          for (const side of ['L', 'R']) {
            const r = S.map(s => s['r' + side]).filter(v => v !== null);
            const hi = pct(r, 0.92);
            const r0 = c.hands[side].r0;
            c.hands[side].r1 = hi !== null && hi > r0 + 0.15 ? hi : r0 + 0.45;
          }
        },
      },
      {
        id: 'head', title: 'Look around',
        text: 'Turn your head to the left, then to the right — just as far as you can while still seeing the screen.',
        hold: 3,
        need: (st) => !st.body.present ? 'Can\'t see your head' : null,
        sample: (st) => st.body.yawRaw,
        gate: (S, c) => {
          const lo = Math.min(...S) - c.head.yaw0, hi = Math.max(...S) - c.head.yaw0;
          if (hi < 0.07) return 'Now turn to your left';
          if (lo > -0.07) return 'Now turn to your right';
          return null;
        },
        finish: (S, c) => {
          const span = Math.max(Math.abs(Math.min(...S) - c.head.yaw0), Math.abs(Math.max(...S) - c.head.yaw0));
          c.head.yawRange = clamp(span * 0.85, 0.12, 0.8);
        },
      },
      {
        id: 'lean', title: 'Lean',
        text: 'Lean your body to the left, then to the right. This steers you mid-swing.',
        hold: 3,
        need: (st) => !st.body.present ? 'Can\'t see your shoulders' : null,
        sample: (st) => st.body.mid.x / st.W,
        gate: (S, c) => {
          const lo = (Math.min(...S) - c.framing.midX) / c.framing.sw, hi = (Math.max(...S) - c.framing.midX) / c.framing.sw;
          if (hi < 0.1) return 'Now lean to your left';
          if (lo > -0.1) return 'Now lean to your right';
          return null;
        },
        finish: (S, c) => {
          const span = Math.max(Math.abs(Math.min(...S) - c.framing.midX), Math.abs(Math.max(...S) - c.framing.midX)) / c.framing.sw;
          c.lean.range = clamp(span * 0.8, 0.12, 0.6);
        },
      },
      {
        id: 'leanz', title: 'Lean in & out',
        text: 'Lean your body toward the screen, then sit back. Leaning in walks forward.',
        hold: 3,
        need: (st) => !st.body.present ? 'Can\'t see your shoulders' : null,
        sample: (st) => st.body.sw / st.W / (G.lastEngine ? G.lastEngine.calib.framing.sw : 0.26),
        gate: (S) => {
          if (Math.max(...S) - 1 < 0.05) return 'Lean toward the screen';
          if (Math.min(...S) - 1 > -0.02) return 'Now sit back';
          return null;
        },
        finish: (S, c) => {
          const span = Math.max(...S) - 1;
          c.lean.zRange = clamp(span * 0.85, 0.06, 0.3);
        },
      },
    ];
  }

  G.coreSteps = coreSteps;

  // opts: { engine, tracker, TrackerClass, title, practice:[{title,text,detect(state,dt)}],
  //         onDone(calib), onCancel(), skipCore }
  G.runCalibration = function (opts) {
    const { engine, tracker } = opts;
    const original = JSON.parse(JSON.stringify(engine.calib));
    const work = JSON.parse(JSON.stringify(engine.calib));
    engine.setCalib(work);
    const core = (opts.skipCore ? [] : coreSteps()).filter(st => !(opts.skip || []).includes(st.id));
    for (const st of core) if (opts.texts && opts.texts[st.id]) st.text = opts.texts[st.id];
    const steps = core.concat((opts.practice || []).map(p => Object.assign({ practice: true }, p)));
    steps.push({ id: 'done', title: 'All set', final: true });
    let si = 0, prog = 0, samples = [], doneT = -1, lastFrameT = 0;

    const root = document.createElement('div');
    root.className = 'gcal';
    root.innerHTML = `
      <div class="gc-view">
        <div class="gc-cam"><span>Camera</span><select class="gc-sel"></select><span class="gc-info"></span></div>
        <canvas class="gc-cv" width="1280" height="720"></canvas>
        <div class="gc-cam">Your video stays on this computer — tracking runs in the browser.</div>
      </div>
      <div class="gc-side">
        <div class="gc-steps"></div>
        <div style="font-size:12px;color:#7f8aa3;text-transform:uppercase;letter-spacing:.08em">${opts.title || 'Webcam setup'}</div>
        <h2 class="gc-title"></h2>
        <div class="gc-text"></div>
        <div class="gc-bar"><b></b></div>
        <div class="gc-live"></div>
        <div class="gc-btns"></div>
      </div>`;
    document.body.appendChild(root);
    const $ = (s) => root.querySelector(s);
    const cv = $('.gc-cv'), ctx = cv.getContext('2d');
    const sel = $('.gc-sel');

    async function fillCameras() {
      const TC = opts.TrackerClass || G.Tracker;
      const cams = TC ? await TC.listCameras() : [];
      sel.innerHTML = cams.map(c => `<option value="${c.id}">${c.label.replace(/</g, '&lt;')}</option>`).join('');
      if (tracker.deviceId) sel.value = tracker.deviceId;
    }
    sel.addEventListener('change', async () => {
      const ok = await tracker.start(sel.value);
      if (ok) { work.deviceId = tracker.deviceId; for (const s of ['L', 'R']) engine.hands[s].reset(); }
      renderStep();
    });

    function renderStep() {
      const st = steps[si];
      $('.gc-steps').innerHTML = steps.map((_, i) => `<i class="${i < si ? 'done' : i === si ? 'cur' : ''}"></i>`).join('');
      $('.gc-title').textContent = st.title;
      const btns = $('.gc-btns');
      if (tracker.status === 'error') {
        $('.gc-text').innerHTML = `<span class="gc-err">${tracker.error}</span>`;
        btns.innerHTML = '<button class="pri" data-a="retry">Try again</button><button data-a="cancel">Cancel</button>';
        return;
      }
      if (st.final) {
        $('.gc-text').innerHTML = 'Calibration saved. You can redo it any time from the menu.<br><br>' +
          '<label>Gesture motion size: <b class="gc-ms">' + work.motionSize + '</b></label>' +
          `<input class="gc-msr" type="range" min="1" max="10" step="1" value="${work.motionSize}">` +
          '<div style="display:flex;justify-content:space-between;font-size:12px;color:#7f8aa3"><span>Subtle</span><span>Big sweeps</span></div>';
        $('.gc-msr').addEventListener('input', (e) => { work.motionSize = +e.target.value; $('.gc-ms').textContent = work.motionSize; });
        btns.innerHTML = `<button class="pri" data-a="finish">${opts.startLabel || 'Start'}</button><button data-a="redo">Redo calibration</button>`;
        $('.gc-bar b').style.width = '100%';
        $('.gc-live').innerHTML = '';
        return;
      }
      $('.gc-text').textContent = st.text;
      btns.innerHTML = '<button data-a="skip">Skip step</button>' +
        (si === 0 && original.done ? '<button data-a="usesaved">Use saved calibration</button>' : '') +
        '<button data-a="cancel">Cancel</button>';
    }
    root.addEventListener('click', async (e) => {
      const a = e.target && e.target.dataset && e.target.dataset.a;
      if (!a) return;
      if (a === 'skip') next(false);
      else if (a === 'cancel') close(false);
      else if (a === 'redo') { si = 0; prog = 0; samples = []; renderStep(); }
      else if (a === 'finish') close(true);
      else if (a === 'usesaved') { Object.assign(work, original); si = steps.length - 1 - (opts.practice || []).length; prog = 0; samples = []; renderStep(); }
      else if (a === 'retry') { await tracker.start(sel.value || undefined); await fillCameras(); renderStep(); }
    });
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    window.addEventListener('keydown', onKey);

    function next(finished) {
      const st = steps[si];
      if (finished && st.finish && samples.length) st.finish(samples, work);
      engine.setCalib(work);
      si = Math.min(steps.length - 1, si + 1);
      prog = 0; samples = []; doneT = -1;
      if (steps[si].practice && steps[si].reset) steps[si].reset();
      renderStep();
    }

    const offFrame = engine.on('frame', (state) => {
      const st = steps[si];
      const dt = lastFrameT ? Math.min(0.1, (state.t - lastFrameT) / 1000) : 0.033;
      lastFrameT = state.t;
      G.calState = { step: st.id || ('practice: ' + st.title), title: st.title, prog: +Math.min(1, prog).toFixed(2), t: Date.now(), msg: null };
      if (st.final) return;
      const live = $('.gc-live');
      if (st.practice) {
        if (doneT >= 0) { doneT += dt; if (doneT > 0.9) next(false); return; }
        let ok = false;
        try { ok = st.detect(state, dt); } catch (err) { console.warn(err); }
        const h = st.hint ? st.hint(state) : '';
        live.innerHTML = ok ? '<span class="good">✓ Nice!</span>' : (h || '');
        if (ok) { doneT = 0; $('.gc-bar b').style.width = '100%'; }
        else $('.gc-bar b').style.width = '0%';
        return;
      }
      const msg = st.need(state);
      let gateMsg = null;
      if (!msg) {
        samples.push(st.sample ? st.sample(state) : 1);
        prog += dt / st.hold;
        if (st.gate) { gateMsg = st.gate(samples, work); if (gateMsg) prog = Math.min(prog, 0.95); }
      } else prog = Math.max(0, prog - dt * 0.8);
      $('.gc-bar b').style.width = (Math.min(1, prog) * 100).toFixed(0) + '%';
      const extra = st.live ? st.live(state) : '';
      G.calState.msg = msg || gateMsg || null;
      live.innerHTML = (msg ? `<div class="bad">${msg}</div>` : gateMsg ? `<div class="bad">${gateMsg}</div>` : '<div class="good">Hold it…</div>') + extra;
      if (prog >= 1) next(true);
    });

    let raf = 0;
    function draw() {
      raf = requestAnimationFrame(draw);
      const w = cv.width, h = cv.height;
      ctx.fillStyle = '#05070c'; ctx.fillRect(0, 0, w, h);
      const v = tracker.video;
      if (v && v.videoWidth) {
        // mirrored: moves like a mirror, which is what everyone expects
        const s = Math.min(w / v.videoWidth, h / v.videoHeight);
        const dw = v.videoWidth * s, dh = v.videoHeight * s;
        ctx.save(); ctx.translate((w + dw) / 2, (h - dh) / 2); ctx.scale(-1, 1);
        ctx.globalAlpha = 0.75; ctx.drawImage(v, 0, 0, dw, dh); ctx.restore();
        ctx.globalAlpha = 1;
      }
      const state = engine.state;
      if (state) {
        // target zone: where the shoulders should sit
        if (steps[si].id === 'framing') {
          ctx.setLineDash([10, 8]); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
          ctx.strokeRect(w * 0.3, h * 0.45, w * 0.4, h * 0.3); ctx.setLineDash([]);
        }
        G.drawSkeleton(ctx, state, { x: 0, y: 0, w, h }, { lineWidth: 4, fontScale: 1.8 });
      }
      $('.gc-info').textContent = tracker.status === 'running'
        ? `${engine.fps ? engine.fps.toFixed(0) : '–'} fps · ${tracker.procMs ? tracker.procMs.toFixed(0) : '–'} ms · ${tracker.delegate}`
        : tracker.status === 'loading' ? 'loading hand + pose models…' : tracker.status;
    }
    draw();

    let closed = false;
    function close(ok) {
      if (closed) return; closed = true;
      cancelAnimationFrame(raf); offFrame(); window.removeEventListener('keydown', onKey);
      G.calState = null;
      if (G.telemetryEvent) G.telemetryEvent('calibration', { result: ok ? 'done' : 'cancelled' });
      root.remove();
      if (ok) {
        work.done = true;
        work.deviceId = tracker.deviceId || work.deviceId;
        engine.setCalib(work); G.saveCalib(work);
        if (opts.onDone) opts.onDone(work);
      } else {
        engine.setCalib(original);
        if (opts.onCancel) opts.onCancel();
      }
    }

    renderStep();
    (async () => {
      if (tracker.status !== 'running') {
        $('.gc-text').textContent = 'Starting the camera and loading the tracking models…';
        await tracker.start(work.deviceId || undefined);
        if (tracker.status !== 'running' && work.deviceId) await tracker.start();   // saved camera gone
      }
      await fillCameras();
      renderStep();
    })();
    return { close, get step() { return steps[si].id; }, work };
  };
})();
