// Data-driven move system. An element (or later a wizard class) registers a
// table of moves; this file runs them against the gesture engine's features:
//   - global gestures first: prayer hands → element ring, 🤙 → look joystick
//   - holds (shield, flamethrower, hover, meteor charge) keep their hands
//   - then two-hand moves, then one-hand moves, by priority; a hand that
//     triggers something is "claimed" for the rest of the frame
// Move shape:
//   { id, name, how, tier, hands:1|2, prio, cd, color,
//     track?(c, h|null, mem, dt)       per-frame state (charge timers, pinch release…)
//     detect(c, h|null) → data|null    fire when truthy
//     keep?(c, ev) → bool              makes it a hold: stays active while true
//     cast?(g, ev), start?(g, ev), tick?(g, ev, dt), end?(g, ev) }
(function () {
  const GAME = window.GAME = window.GAME || {};

  const Elements = GAME.Elements = {
    list: [], byId: {},
    register(el) {
      el.moves.sort((a, b) => (b.prio || 0) - (a.prio || 0));
      this.list.push(el); this.byId[el.id] = el;
      return el;
    },
  };

  class MoveSystem {
    constructor(engine) {
      this.engine = engine;
      this.element = null;
      this.cd = {};
      this.mem = { L: { hist: [] }, R: { hist: [] }, two: { hist: [] } };
      this.events = [];
      this.holds = [];           // active hold events
      this.look = { L: null, R: null, yawRate: 0, pitchRate: 0, side: null };
      this.ring = { open: false, t: 0, sel: 0, x0: 0, hold: 0 };
      this.onSwitch = null;      // (elementId, unlocked) → void
      this.claim = new Set();
      this.t = 0;
      this.enabled = true;
      this.lastFired = null;
    }
    setElement(id) {
      const el = Elements.byId[id];
      if (!el) return false;
      for (const h of this.holds) h.ending = true;
      this.element = el;
      this.mem.L = { hist: [], armed: true }; this.mem.R = { hist: [], armed: true }; this.mem.two = { hist: [] };
      return true;
    }
    ready(id, t) { return (this.cd[id] || 0) <= this.t; }
    use(id, t) { this.cd[id] = this.t + t; }
    drain() { const e = this.events; this.events = []; return e; }
    // run hold ticks at render rate; finish ended ones
    tickHolds(g, dt) {
      for (let i = this.holds.length - 1; i >= 0; i--) {
        const ev = this.holds[i];
        if (ev.forced && !ev.ending && (ev.forcedT -= dt) <= 0) ev.ending = true;
        if (ev.ending) {
          this.holds.splice(i, 1);
          try { if (ev.move.end) ev.move.end(g, ev); } catch (e) { console.warn('[move end]', ev.id, e); }
          continue;
        }
        try { if (ev.move.tick) ev.move.tick(g, ev, dt); } catch (e) { console.warn('[move tick]', ev.id, e); }
      }
    }
    // trigger a move by id (keyboard / debug / practice); hands default to R
    force(id, side = 'R', data = {}) {
      const m = this.element && this.element.moves.find(x => x.id === id);
      if (!m) return null;
      const st = this.engine.state;
      const ev = Object.assign({ move: m, id, side: m.hands === 2 ? null : side, h: st && st.hands[side] || null, t: this.t, forced: true }, data);
      if (m.keep) { ev.hold = true; ev.forcedT = data.holdFor ?? 1.5; this.holds.push(ev); }
      this.events.push(ev);
      return ev;
    }

    // history helpers
    _push(mem, o) { mem.hist.push(o); while (mem.hist.length && this.t - mem.hist[0].t > 1.2) mem.hist.shift(); }
    hist(side, secs) { const m = this.mem[side]; return m.hist.filter(o => this.t - o.t <= secs); }

    update(state, dt) {
      this.t += dt;
      if (!this.enabled || !this.element || !state) return;
      const K = this.engine.motionK();
      const L = state.hands.L, R = state.hands.R, two = state.two;
      const c = { s: state, K, t: this.t, dt, L, R, two, mem: this.mem, sys: this,
        other: (side) => side === 'L' ? R : L, hist: (side, secs) => this.hist(side, secs) };
      // pushes fire on the way out only: re-arm once the hand has stopped pushing
      for (const side of ['L', 'R']) { const h = state.hands[side]; if (!h || h.vz < 0.7) this.mem[side].armed = true; }
      for (const side of ['L', 'R']) {
        const h = state.hands[side];
        if (h) this._push(this.mem[side], { t: this.t, x: h.rel.x, y: h.rel.y, reach: h.reach, pose: h.pose, vy: h.vel.y, vz: h.vz, palmY: h.palmN[1] });
        else this.mem[side].hist.length = 0;
      }
      if (two) this._push(this.mem.two, { t: this.t, dist: two.dist, distVel: two.distVel });
      else this.mem.two.hist.length = 0;
      this.claim.clear();

      // ---- element ring (prayer hands) ----
      if (this._ring(c, dt)) return;

      // ---- look joystick: 🤙 on either hand ----
      this.look.yawRate = 0; this.look.pitchRate = 0; this.look.side = null;
      for (const side of ['L', 'R']) {
        const h = state.hands[side];
        if (h && h.pose === 'shaka') {
          if (!this.look[side]) this.look[side] = { x0: h.rel.x, y0: h.rel.y, t0: this.t };
          const a = this.look[side];
          const shape = (d, dz, full) => {
            const m = Math.max(0, Math.abs(d) - dz) / (full - dz);
            return Math.sign(d) * Math.min(1.25, Math.pow(m, 1.25));
          };
          // image x grows toward the player's LEFT, so +dx = turn left (+yaw)
          this.look.yawRate = shape(h.rel.x - a.x0, 0.1, 0.62) * 2.1;
          this.look.pitchRate = -shape(h.rel.y - a.y0, 0.12, 0.6) * 1.3;
          this.look.side = side;
          this.claim.add(side);
        } else this.look[side] = null;
      }

      const moves = this.element.moves;
      // ---- per-frame tracking hooks ----
      for (const m of moves) {
        if (!m.track) continue;
        if (m.hands === 2) m.track(c, null, this.mem.two, dt);
        else for (const side of ['L', 'R']) m.track(c, state.hands[side], this.mem[side], dt, side);
      }

      // ---- holds ----
      for (const ev of this.holds) {
        if (ev.ending) continue;
        if (ev.side) ev.h = state.hands[ev.side] || ev.h;
        if (ev.forced) continue;           // timed by tickHolds
        const ok = ev.move.keep(c, ev);
        if (ok) { ev.lost = 0; ev.alive = true; }
        else { ev.lost = (ev.lost || 0) + dt; if (ev.lost > (ev.move.grace ?? 0.15)) ev.ending = true; }
        if (!ev.ending) { if (ev.side) this.claim.add(ev.side); else { this.claim.add('L'); this.claim.add('R'); } }
      }

      // ---- triggers ----
      for (const m of moves) {
        if (!m.cdPerHand && !this.ready(m.id)) continue;
        if (m.keep && this.holds.some(e => e.move === m && !e.ending)) continue;
        if (m.hands === 2) {
          if (!L || !R || this.claim.has('L') || this.claim.has('R')) continue;
          if (m.push && !(this.mem.L.armed && this.mem.R.armed)) continue;
          const d = m.detect(c, null);
          if (d) this._fire(m, null, d, ['L', 'R']);
        } else {
          for (const side of ['R', 'L']) {
            const h = state.hands[side];
            if (!h || this.claim.has(side)) continue;
            if (!this.ready('hand' + side)) continue;
            if (m.cdPerHand && !this.readyHand(m, side)) continue;
            if (m.push && !this.mem[side].armed) continue;
            const d = m.detect(c, h);
            if (d) { this._fire(m, side, d, [side]); this.use('hand' + side, 0.14); }
          }
        }
      }
    }

    _fire(m, side, data, hands) {
      const ev = Object.assign({ move: m, id: m.id, side, h: side ? this.engine.state.hands[side] : null, t: this.t }, typeof data === 'object' ? data : {});
      this.use(m.id + (m.cdPerHand && side ? side : ''), m.cd || 0.4);
      for (const s of hands) { this.claim.add(s); if (m.push) this.mem[s].armed = false; }
      if (m.keep) { ev.hold = true; this.holds.push(ev); }
      this.events.push(ev);
      this.lastFired = { id: m.id, t: this.t };
    }
    readyHand(m, side) { return (this.cd[m.id + side] || 0) <= this.t; }

    // prayer hands held → ring; slide the joined hands to pick; pull apart to confirm
    _ring(c, dt) {
      const R = this.ring, two = c.two;
      const els = Elements.list;
      if (!R.open) {
        if (two && two.prayer) R.hold += dt; else R.hold = Math.max(0, R.hold - dt * 2);
        if (R.hold > 0.4) {
          R.open = true; R.t = 0; R.x0 = two.mid.x;
          R.sel = Math.max(0, els.indexOf(this.element));
          R.base = R.sel;
          for (const h of this.holds) h.ending = true;
        }
        return false;
      }
      R.t += dt;
      if (two) {
        // the player's right = image left = −x
        const dx = -(two.mid.x - R.x0);
        R.sel = Math.max(0, Math.min(els.length - 1, R.base + Math.round(dx / 0.45)));
        if (two.dist > 0.95 && R.t > 0.25) {
          R.open = false; R.hold = 0;
          const el = els[R.sel];
          if (this.onSwitch) this.onSwitch(el.id, el.unlocked !== false);
          if (el.unlocked !== false) this.setElement(el.id);
          this.use('ringcd', 0.6);
        }
      } else if (R.t > 1.2 && !(c.L && c.R)) { R.open = false; R.hold = 0; }
      this.claim.add('L'); this.claim.add('R');
      return true;
    }
  }
  GAME.MoveSystem = MoveSystem;
})();
