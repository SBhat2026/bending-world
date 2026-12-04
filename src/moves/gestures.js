// The 20 hand gestures every element shares. An element maps each gesture id
// to its own spell (Fire: punch → Fire Jab; Air: punch → Air Punch), so the
// player learns — and trains — one set of motions.
//
// Detector contract (run by MoveSystem):
//   track?(c, h|null, mem, dt, side)   per-frame state (charge timers, pinch release…)
//   detect(c, h|null) → data|null      fire when truthy
//   keep?(c, ev) → bool                hold gestures stay active while true
// c.K is this gesture's motion-threshold multiplier: the player's motion size ×
// the per-gesture sensitivity tuned from their own recorded reps.
// Engine axes: rel.x grows toward the player's LEFT, rel.y DOWN; palmN is FPV
// (−z = toward the screen).
(function () {
  const GAME = window.GAME = window.GAME || {};
  const extAvg = (h) => (h.ext[0] + h.ext[1] + h.ext[2] + h.ext[3]) / 4;
  // The personal classifier decides, but plain finger geometry (calibrated curl)
  // is a safety net: a hand that is obviously a fist / open / two fingers counts
  // even when the classifier is unsure or mislabels it (fast motion, odd angle).
  const pinchy = (h) => /^pinch/.test(h.shape || '') || h.pose === 'pinch';
  const isOpen = (h) => h.geometryFirst ? h.pose === 'open' && h.shape === 'open' : h.pose === 'open' || (extAvg(h) > (h.trained ? 0.7 : 0.62) && !pinchy(h) && h.pose !== 'two');
  const isFist = (h) => h.geometryFirst ? h.pose === 'fist' && h.shape === 'fist' : h.pose === 'fist' || (extAvg(h) < (h.trained ? 0.28 : 0.22) && !h.thumbOut && h.pose !== 'point');
  // punches only: a fist whose index pokes out a little still counts
  const fistLoose = (h) => isFist(h) || (!h.geometryFirst && h.trained && h.pose === 'point' && h.ext[0] < 0.55 && extAvg(h) < 0.35);
  const twoFinger = (h) => h.geometryFirst ? h.pose === 'two' && h.shape === 'two' : h.pose === 'two' || (h.ext[0] > 0.6 && h.ext[1] > 0.6 && h.ext[2] < 0.4 && h.ext[3] < 0.4);
  const openish = (h) => isOpen(h) || (h.pose !== 'fist' && extAvg(h) > 0.5);
  // vertical distance the hand really covered lately (shoulder widths). Rotating a
  // hand moves its tracked centre a little (~0.2), a real up/down strike ~1.
  const travelY = (c, h, secs = 0.45) => { const ys = c.hist(h.side, secs).map(o => o.y); return ys.length ? Math.max(...ys) - Math.min(...ys) : 0; };
  GAME.handIs = { isOpen, isFist, twoFinger, extAvg };

  const GS = [];
  const add = (g) => (GS.push(g), g);

  add({
    id: 'punch', name: 'Punch', hands: 1, prio: 40, push: true, rep: 2.2,
    how: 'Fist, fast punch toward the screen',
    detect: (c, h) => {
      const charged = c.mem[h.side].charged && !c.sys.modifier;
      if (!fistLoose(h) || h.vz < (h.geometryFirst ? 1.45 : 2) * c.K || h.reach < 0.18 || charged) return null;
      // two frames of push, no wrist twist (a twist fakes depth change → that's a Twist)
      const H = c.mem[h.side].hist, prev = H[H.length - 2];
      if (!prev || prev.vz < 1.0 * Math.min(1, c.K) || Math.abs(h.rollRate) > 3 || Math.abs(h.rollRaw) > 3.5) return null;
      return {};
    },
  });

  add({
    id: 'twin', name: 'Double punch', hands: 2, prio: 80, push: true, rep: 2.2,
    how: 'Both fists punch together',
    detect: (c) => fistLoose(c.L) && fistLoose(c.R) && c.L.vz > 1.6 * c.K && c.R.vz > 1.6 * c.K && c.L.reach > 0.12 && c.R.reach > 0.12 ? {} : null,
  });

  add({
    id: 'charge', name: 'Charge & punch', hands: 1, prio: 70, push: true, rep: 3.4,
    how: 'Fist pulled back to your chest, hold ~1.5 s (it glows), then punch',
    track(c, h, mem, dt) {
      if (!h) { mem.chargeT = 0; mem.charged = false; return; }
      if (h.geometryFirst && h.vz < -0.9 && h.reachRaw < 0.55 && isFist(h)) mem.drawT = c.t;
      const drawn = h.geometryFirst && c.t - (mem.drawT ?? -10) < 2.8 &&
        h.reachRaw < 0.48 && h.rel.y > -0.25;
      const close = h.reach < 0.12 || drawn;
      if (isFist(h) && close && h.speed < 0.7 && Math.abs(h.vz) < 0.8) mem.chargeT = (mem.chargeT || 0) + dt;
      else if (!isFist(h)) { mem.chargeT = 0; if (mem.charged) mem.lostT = (mem.lostT || 0) + dt; }
      // a deliberate hold: people often make a fist and wait a beat before a plain punch
      if (mem.chargeT > (drawn ? 0.75 : 1.35)) { mem.charged = true; mem.lostT = 0; }
      if (mem.lostT > 0.35) { mem.charged = false; mem.lostT = 0; }
    },
    detect: (c, h) => c.mem[h.side].charged && isFist(h) && h.vz > 1.5 * c.K ? {} : null,
  });

  add({
    id: 'swipe', name: 'Swipe', hands: 1, prio: 30, rep: 2.2,
    how: 'Open palm, fast sideways wave',
    track(c, h, mem) { if (h) { mem.swVx = h.vel.x; mem.swSeen = c.t; mem.swOpen = isOpen(h); } },
    detect: (c, h) => {
      if (!(isOpen(h) && Math.abs(h.vel.x) > 3.0 * c.K && Math.abs(h.vel.x) > 1.6 * Math.abs(h.vel.y) &&
        h.palmDir !== 'down' && h.palmDir !== 'up' && h.vz < 1.5)) return null;
      // the other hand sweeping the opposite way just now = a Spread (even if it blinked out of tracking)
      const om = c.mem[h.side === 'L' ? 'R' : 'L'];
      if (om && om.swSeen && c.t - om.swSeen < 0.35 && om.swOpen && Math.sign(om.swVx) === -Math.sign(h.vel.x) && Math.abs(om.swVx) > 1.5 * c.K) return null;
      return { dirX: h.vel.x < 0 ? 1 : -1 };
    },
  });

  add({
    id: 'palm', name: 'Palm out (hold)', hands: 1, prio: 10, grace: 0.2, hold: true, rep: 3,
    how: 'Open palm facing the screen, held still',
    track(c, h, mem, dt, side) {
      // arm out, palm to the screen, still — only one hand (two palms out is the Stance)
      const o = h && c.other(side);
      const otherToo = o && isOpen(o) && o.palmDir === 'fwd' && o.reach > 0.2;
      if (h && isOpen(h) && h.palmDir === 'fwd' && h.speed < 1.0 && Math.abs(h.vz) < 1.2 && h.reach > 0.28 && !otherToo) mem.shieldT = (mem.shieldT || 0) + dt;
      else mem.shieldT = 0;
    },
    detect: (c, h) => c.mem[h.side].shieldT > 0.22 ? {} : null,
    keep: (c, ev) => { const h = ev.h; return !!h && h.present !== false && c.s.hands[ev.side] && isOpen(h) && h.palmN[2] < -0.3 && h.speed < 2.2 && h.vz < 1.6; },
  });

  add({
    id: 'push', name: 'Palm push', hands: 1, prio: 45, push: true, rep: 2.2,
    how: 'Open palm, pushed fast toward the screen',
    detect: (c, h) => {
      if (!isOpen(h) || h.palmN[2] > -0.35 || h.vz < 2.0 * c.K || h.reach < 0.15) return null;
      const o = c.other(h.side);
      return o && isOpen(o) && o.vz > 1.0 ? null : {};     // both palms pushing = getting into the Stance
    },
  });

  add({
    id: 'stance', name: 'Stance (hold)', hands: 2, prio: 60, grace: 0.25, hold: true, rep: 3,
    how: 'Both palms forward, heels of your hands together, hold',
    track(c, h, mem, dt) {
      const L = c.L, R = c.R, T = c.two;
      const ok = L && R && T && isOpen(L) && isOpen(R) && L.palmN[2] < -0.3 && R.palmN[2] < -0.3 && T.wristDist < 0.6 && T.dist < 0.8 &&
        L.speed < 1.5 && R.speed < 1.5;
      mem.ftT = ok ? (mem.ftT || 0) + dt : 0;
    },
    detect: (c) => c.mem.two.ftT > 0.28 ? {} : null,
    keep: (c) => { const L = c.L, R = c.R, T = c.two; return !!(L && R && T && extAvg(L) > 0.45 && extAvg(R) > 0.45 && T.wristDist < 1.05 && L.palmN[2] < -0.1 && R.palmN[2] < -0.1); },
  });

  add({
    id: 'spread', name: 'Spread', hands: 2, prio: 75, rep: 2.4,
    how: 'Both palms down, sweep your hands apart sideways',
    detect: (c) => {
      const L = c.L, R = c.R, T = c.two;
      if (!T || !isOpen(L) || !isOpen(R) || L.palmN[1] > -0.4 || R.palmN[1] > -0.4) return null;
      const start = c.mem.two.hist.filter(o => c.t - o.t < 0.5);
      const minD = Math.min(...start.map(o => o.dist));
      return T.distVel > 2.2 * c.K && T.dist > 1.0 && minD < 0.85 ? {} : null;
    },
  });

  add({
    id: 'uppercut', name: 'Uppercut', hands: 1, prio: 35, cdPerHand: true, rep: 2.2,
    how: 'Fist, fast uppercut (upward)',
    detect: (c, h) => {
      if (!isFist(h) || h.vel.y > -3.0 * c.K || Math.abs(h.vel.x) > Math.abs(h.vel.y) || h.vz > 1.4) return null;
      if (travelY(c, h) < 0.35) return null;
      const o = c.other(h.side);
      if (o && isFist(o) && o.vel.y < -1.4 * c.K) return null;    // both rising = winding up a Slam
      return {};
    },
  });

  add({
    id: 'slam', name: 'Overhead slam', hands: 2, prio: 90, rep: 3,
    how: 'Both fists raised overhead, slam them down',
    detect: (c) => {
      const L = c.L, R = c.R;
      if (!isFist(L) || !isFist(R) || L.vel.y < 2.8 * c.K || R.vel.y < 2.8 * c.K || L.vz > 1.2 || R.vz > 1.2) return null;
      const hiL = Math.min(...c.hist('L', 0.7).map(o => o.y)), hiR = Math.min(...c.hist('R', 0.7).map(o => o.y));
      return hiL < -0.75 && hiR < -0.75 ? {} : null;
    },
  });

  add({
    id: 'raise', name: 'Raise & throw', hands: 2, prio: 85, grace: 0.5, hold: true, rep: 4.2,
    how: 'Both palms UP raised high, hold (it grows), then throw both hands forward',
    track(c, h, mem, dt) {
      const L = c.L, R = c.R;
      const ok = L && R && extAvg(L) > 0.5 && extAvg(R) > 0.5 && L.palmN[1] > 0.4 && R.palmN[1] > 0.4 && L.rel.y < -0.45 && R.rel.y < -0.45;
      mem.metT = ok ? (mem.metT || 0) + dt : 0;
    },
    detect: (c) => c.mem.two.metT > 0.3 ? {} : null,
    keep: (c, ev) => {
      const L = c.L, R = c.R;
      if (!L || !R) return false;
      // hands came down without a throw (or held far too long) → it drops
      ev.heldT = (ev.heldT || 0) + c.dt;
      if (ev.heldT > 7) return false;
      if (L.rel.y > 0.1 && R.rel.y > 0.1 && !(L.vz > 0.6 || R.vz > 0.6)) { ev.lowT = (ev.lowT || 0) + c.dt; if (ev.lowT > 0.5) return false; } else ev.lowT = 0;
      const thrown = (L.vz > 1.2 * c.K && R.vz > 1.2 * c.K) || (L.vel.y > 2.4 * c.K && R.vel.y > 2.4 * c.K) ||
        (L.palmN[2] < -0.4 && R.palmN[2] < -0.4 && (L.vz > 0.8 || R.vz > 0.8));
      if (thrown) { ev.thrown = true; return false; }
      return true;
    },
  });

  add({
    id: 'circle', name: 'Draw circles', hands: 1, prio: 50, rep: 3.4,
    how: 'Point your index finger and draw circles (1–2 turns)',
    detect: (c, h) => {
      if (h.pose !== 'point' || Math.abs(h.circle.turns) < 1.2 * Math.min(1.3, Math.max(0.8, c.K)) || h.circle.r < 0.1) return null;
      const o = c.other(h.side);
      return o && twoFinger(o) ? null : { spin: Math.sign(h.circle.turns) };
    },
  });

  add({
    id: 'twist', name: 'Wrist twist', hands: 1, prio: 65, rep: 2.2,
    how: 'Fist held out, quick wrist twist (~90°)',
    track(c, h, mem, dt) {
      if (!h || !isFist(h)) { mem.rollAcc = 0; return; }
      if (Math.abs(h.rollRate) > 3.5 * Math.min(1, c.K)) { mem.rollAcc = (mem.rollAcc || 0) + h.rollRate * dt; mem.rollT = c.t; }
      else if (c.t - (mem.rollT || 0) > 0.25) mem.rollAcc = 0;
    },
    detect: (c, h) => isFist(h) && Math.abs(c.mem[h.side].rollAcc || 0) > 1.15 * c.K && h.reach > 0.1 && h.vz < 1.5 ? (c.mem[h.side].rollAcc = 0, {}) : null,
  });

  // pinch → release gestures share a tracker
  function pinchTrack(finger) {
    return (c, h, mem, dt) => {
      const k = 'p' + finger;
      if (!h) { mem[k] = 0; mem[k + 'rel'] = 0; return; }
      if (h.pinched === finger) { mem[k] = (mem[k] || 0) + dt; mem[k + 'rel'] = 0; }
      else if (mem[k] > (h.geometryFirst ? 0.15 : 0.1)) {
        mem[k + 'rel'] = h.pinched < 0 ? c.t : 0;
        mem[k] = 0;
      }
      else mem[k] = 0;
    };
  }
  const released = (c, h, finger) => {
    const t = c.mem[h.side]['p' + finger + 'rel'];
    if (t && c.t - t < 0.45 && h.pinched < 0 && (h.geometryFirst ? h.evidence.tips[finger] > 0.82 : h.ext[finger] > 0.5 || h.pose === 'open')) { c.mem[h.side]['p' + finger + 'rel'] = 0; return {}; }
    return null;
  };
  add({ id: 'pinch0', name: 'Index pinch → flick', hands: 1, prio: 55, rep: 2.2, how: 'Pinch index + thumb, then flick your fingers open',
    track: pinchTrack(0), detect: (c, h) => released(c, h, 0) });
  add({ id: 'pinch1', name: 'Middle pinch → release', hands: 1, prio: 54, rep: 2.2, how: 'Pinch middle finger + thumb (like a snap), release',
    track: pinchTrack(1), detect: (c, h) => released(c, h, 1) });
  add({ id: 'pinch2', name: 'Ring pinch → flick', hands: 1, prio: 53, rep: 2.2, how: 'Pinch ring finger + thumb, then flick open',
    track: pinchTrack(2), detect: (c, h) => released(c, h, 2) });
  add({ id: 'pinch3', name: 'Pinky pinch (hold)', hands: 1, prio: 52, rep: 2.2, how: 'Pinch pinky + thumb and hold a moment',
    track(c, h, mem) { if (!h || h.pinched !== 3) mem.pinkyCast = false; },
    detect(c, h) {
      const mem = c.mem[h.side];
      if (h.pinched !== 3 || h.pinchT <= 0.25 || mem.pinkyCast) return null;
      mem.pinkyCast = true;
      return {};
    },
  });

  add({
    id: 'stab', name: 'Two-finger pull & stab', hands: 1, prio: 95, push: true, rep: 4,
    how: 'Two fingers out on both hands, pull them apart (charge), then stab one forward',
    track(c, h, mem, dt, side) {
      if (side !== 'R') return;   // once per frame
      const T = c.two, m2 = c.mem.two;
      if (c.L && c.R && T && twoFinger(c.L) && twoFinger(c.R)) {
        const minD = Math.min(...m2.hist.filter(o => c.t - o.t < 0.6).map(o => o.dist));
        if (T.distVel > 1.6 * c.K && minD < 0.75 && T.dist > 1.0) m2.boltT = c.t;
      }
      m2.bolt = m2.boltT && c.t - m2.boltT < 3.5;
    },
    detect: (c, h) => c.mem.two.bolt && (twoFinger(h) || h.pose === 'point') && h.vz > 1.5 * c.K ? (c.mem.two.boltT = 0, {}) : null,
  });

  add({
    id: 'thrust', name: 'Fists thrust down', hands: 2, prio: 88, grace: 0.25, hold: true, rep: 2.6,
    how: 'Both fists thrust down from your chest; keep them low to hover',
    detect: (c) => {
      const L = c.L, R = c.R;
      if (!isFist(L) || !isFist(R) || L.vel.y < 2.4 * c.K || R.vel.y < 2.4 * c.K) return null;
      if (L.vz > 1.0 || R.vz > 1.0) return null;        // punching forward also drops the hands in the image
      const hiL = Math.min(...c.hist('L', 0.7).map(o => o.y)), hiR = Math.min(...c.hist('R', 0.7).map(o => o.y));
      return hiL > -0.7 && hiR > -0.7 ? {} : null;     // started below the head: not a Slam
    },
    keep: (c) => !!(c.L && c.R && isFist(c.L) && isFist(c.R) && c.L.rel.y > 0.25 && c.R.rel.y > 0.25),
  });

  add({
    id: 'press', name: 'Press down', hands: 2, prio: 20, rep: 3,
    how: 'Both palms down, press slowly downward',
    track(c, h, mem, dt) {
      const L = c.L, R = c.R, T = c.two;
      const ok = L && R && T && isOpen(L) && isOpen(R) && L.palmN[1] < -0.45 && R.palmN[1] < -0.45 &&
        L.vel.y > 0.2 && R.vel.y > 0.2 && L.vel.y < 2.4 * c.K && R.vel.y < 2.4 * c.K && Math.abs(T.distVel) < 1.0;
      mem.smT = ok ? (mem.smT || 0) + dt : Math.max(0, (mem.smT || 0) - dt * 2);
    },
    detect: (c) => c.mem.two.smT > 0.42 ? (c.mem.two.smT = 0, {}) : null,
  });

  GAME.GESTURES = GS;
  GAME.GESTURE_BY_ID = Object.fromEntries(GS.map(g => [g.id, g]));
  // Variants for a keyboard left hand. All three elements use this same map.
  const single = GAME.GESTURE_BY_ID;
  const high = (c, h) => c.hist(h.side, 0.7).some(sample => sample.y < -0.72);
  GAME.SOLO_GESTURES = {
    twin: {
      hands: 1, name: 'Power punch', modifier: true,
      how: 'Hold F with your left hand and punch forward',
      detect: (c, h) => single.punch.detect(c, h),
    },
    stance: {
      hands: 1, name: 'Power stance', modifier: true,
      how: 'Hold F and keep your right palm facing forward',
      track: single.palm.track, keep: single.palm.keep, detect: single.palm.detect,
    },
    spread: {
      hands: 1, name: 'Low sweep',
      how: 'Sweep your open hand sideways with the palm facing down',
      detect: (c, h) => isOpen(h) && h.palmN[1] < -0.48 &&
        Math.abs(h.vel.x) > 2.3 * c.K && Math.abs(h.vel.x) > 1.6 * Math.abs(h.vel.y) ? {} : null,
    },
    slam: {
      hands: 1, modifier: true,
      how: 'Hold F, raise your right fist to head height, then slam it down',
      detect: (c, h) => isFist(h) && h.vel.y > 2.7 * c.K && h.vz < 1.3 && high(c, h) ? {} : null,
    },
    raise: {
      hands: 1,
      how: 'Hold your palm up at shoulder height until it charges, then throw forward',
      track(c, h, mem, dt) {
        const ready = h && isOpen(h) && h.palmN[1] > 0.48 && h.rel.y < -0.37 && h.speed < 1.2;
        mem.raiseTime = ready ? (mem.raiseTime || 0) + dt : 0;
      },
      detect: (c, h) => c.mem[h.side].raiseTime > 0.32 ? {} : null,
      keep(c, ev) {
        const h = c.R;
        if (!h) return false;
        if (!h.stale && h.vz > 1.35 * c.K) { ev.thrown = true; return false; }
        ev.heldT = (ev.heldT || 0) + c.dt;
        return !ev.thrown && ev.heldT < 6 && h.rel.y < 0.12;
      },
    },
    stab: {
      name: 'Two-finger thrust', track: null,
      how: 'Extend index and middle fingers, then thrust forward',
      detect: (c, h) => twoFinger(h) && h.vz > 1.6 * c.K && h.reach > 0.12 &&
        c.hist('R', 0.15).slice(0, -1).some(frame => frame.vz > 0.7) ? {} : null,
    },
    thrust: {
      hands: 1, name: 'Downward thrust',
      how: 'Drive your right fist down from chest height and hold it low',
      // |vz| small: pulling the fist back toward you also drops it in the image
      detect: (c, h) => isFist(h) && h.vel.y > 2.3 * c.K && h.vz < 1 && h.vz > -2.5 &&
        h.rel.y > 0.1 && !high(c, h) && travelY(c, h) > 0.35 && Math.abs(h.rollRate) < 3 &&
        (c.hist(h.side, 0.12).slice(-2, -1)[0]?.vy ?? 0) > 1.2 * c.K ? {} : null,
      keep: c => !!c.R && isFist(c.R) && c.R.rel.y > 0.18,
    },
    press: {
      hands: 1,
      how: 'Open your right hand, palm down, and press down slowly',
      track(c, h, mem, dt) {
        const down = h && isOpen(h) && h.palmN[1] < -0.48 && h.vel.y > 0.18 &&
          h.vel.y < 2.3 * c.K && Math.abs(h.vel.x) < 0.8;
        mem.pressTime = down ? (mem.pressTime || 0) + dt : 0;
      },
      detect(c, h) {
        if (c.mem[h.side].pressTime < 0.38) return null;
        c.mem[h.side].pressTime = 0;
        return {};
      },
    },
  };
  // keyboard / list order (matches the move numbering in PROPOSAL.md)
  GAME.GESTURE_ORDER = ['punch', 'charge', 'twin', 'swipe', 'palm', 'push', 'stance', 'spread', 'uppercut', 'slam',
    'raise', 'circle', 'twist', 'pinch0', 'pinch1', 'pinch2', 'pinch3', 'stab', 'thrust', 'press'];
  GAME.openish = openish;
})();
