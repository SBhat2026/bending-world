// Live tracking telemetry → the local dev server (tools/devserver.py), which
// writes .telemetry/ for tools/watchdog.py. Twice a second: camera/tracker
// health, raw detection counts, engine features, calibration step. Every 3 s:
// a small mirrored snapshot with the skeleton drawn on it.
// Only runs on localhost; nothing leaves the machine. Disable with ?telemetry=0.
(function () {
  const G = window.GESTURE = window.GESTURE || {};
  if (/[?&]telemetry=0\b/.test(location.search)) return;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return;

  const PAGE_ID = Math.random().toString(36).slice(2, 8);   // one per page load
  let down = 0;   // back off if the server has no /telemetry (plain http.server)
  const post = (o) => {
    if (down > 3) return;
    fetch('/telemetry', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(o), keepalive: o.kind !== 'snap' })
      .then(r => { down = r.ok || r.status === 204 ? 0 : down + 1; })
      .catch(() => { down++; });
  };
  const event = (type, extra) => post(Object.assign({ kind: 'event', type, t: Date.now(), page: location.pathname }, extra));
  G.telemetryEvent = event;

  addEventListener('error', (e) => event('jserror', { msg: e.message, src: `${e.filename}:${e.lineno}` }));
  addEventListener('unhandledrejection', (e) => event('jserror', { msg: String(e.reason && (e.reason.message || e.reason)) }));
  for (const lvl of ['error', 'warn']) {
    const orig = console[lvl].bind(console);
    console[lvl] = (...a) => {
      try {
        const s = a.map(x => (x && x.message) || String(x)).join(' ');
        if (/gesture|mediapipe|WebGL|Shader|getUserMedia|camera/i.test(s)) event('console', { level: lvl, msg: s.slice(0, 400) });
      } catch (e) {}
      orig(...a);
    };
  }

  const r2 = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
  const handSum = (h) => h ? {
    pose: h.pose, ext: h.ext.map(r2), curl: h.curl.map(r2), reach: r2(h.reach), vz: r2(h.vz),
    rel: [r2(h.rel.x), r2(h.rel.y)], palmZ: r2(h.palmN[2]),
  } : null;

  // once-per-pose-change events from whichever engine is live
  let hooked = null;
  function hookEngine(eng) {
    if (!eng || hooked === eng) return;
    hooked = eng;
    eng.on('pose', (side, pose, prev) => event('pose', { side, pose, prev }));
  }

  setInterval(() => {
    const src = G.lastSource, eng = G.lastEngine;
    hookEngine(eng);
    const st = eng && eng.state;
    const v = src && src.video;
    const track = src && src.stream && src.stream.getVideoTracks()[0];
    const settings = track && track.getSettings ? track.getSettings() : null;
    post({
      kind: 'status', id: PAGE_ID, t: Date.now(), page: location.pathname + location.search,
      visible: !document.hidden, focus: document.hasFocus(),
      src: src ? {
        status: src.status, error: src.error || null, label: src.deviceLabel || null,
        delegate: src.delegate, procMs: r2(src.procMs),
        trackState: track ? track.readyState : null, muted: track ? track.muted : null,
        settings: settings ? { w: settings.width, h: settings.height, fps: settings.frameRate } : null,
        video: v ? { w: v.videoWidth, h: v.videoHeight, rs: v.readyState, paused: v.paused, ct: r2(v.currentTime) } : null,
        raw: src.raw || null,
      } : null,
      eng: eng ? {
        fps: r2(eng.fps), brightness: r2(eng.brightness),
        ageMs: st ? Math.round(performance.now() - st.t) : null,
        body: st && st.body.present ? { sw: r2(st.body.sw / st.W), headYaw: r2(st.body.headYaw),
          headPitch: r2(st.body.headPitch), leanX: r2(st.body.leanX), armsUp: st.body.armsUp } : null,
        hands: st ? { L: handSum(st.hands.L), R: handSum(st.hands.R) } : null,
        framing: st ? st.framing.issues : null,
        calibrated: !!(eng.calib && eng.calib.done),
      } : null,
      cal: G.calState || null,
      game: window.GAME && GAME.webcamInput ? { active: GAME.webcamInput.active,
        web: GAME.webcamInput.gestures && GAME.webcamInput.gestures.active,
        mode: GAME.player && GAME.player.mode } : null,
    });
  }, 500);

  // snapshot: mirrored video + skeleton, 320×180
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 180;
  const ctx = cv.getContext('2d');
  setInterval(() => {
    const src = G.lastSource, eng = G.lastEngine;
    if (!src || src.status !== 'running' || document.hidden) return;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 320, 180);
    const v = src.video;
    if (v && v.videoWidth) {
      const s = Math.min(320 / v.videoWidth, 180 / v.videoHeight), dw = v.videoWidth * s, dh = v.videoHeight * s;
      ctx.save(); ctx.translate((320 + dw) / 2, (180 - dh) / 2); ctx.scale(-1, 1);
      ctx.drawImage(v, 0, 0, dw, dh); ctx.restore();
    }
    if (eng && eng.state && G.drawSkeleton) G.drawSkeleton(ctx, eng.state, { x: 0, y: 0, w: 320, h: 180 }, { lineWidth: 1.5, fontScale: 0.9 });
    post({ kind: 'snap', w: 320, h: 180, jpeg: cv.toDataURL('image/jpeg', 0.6) });
  }, 3000);
})();
