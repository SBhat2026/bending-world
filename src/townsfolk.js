// Townspeople — the only people in the world. They live around the village
// houses: stroll, stop and chat, turn to watch you. Bending near them makes
// them scatter; a hit knocks them over (never lethal) and they get back up,
// dust themselves off and keep their distance for a while. Burning folk run
// in panic until it goes out (or they reach water).
// Same query API the moves use (list/near/inCone/sweep/damage/blast/center()).
(function () {
  const GAME = window.GAME;
  const V3 = THREE.Vector3;
  const C = (hex) => new THREE.Color(hex).convertSRGBToLinear();
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const _v = new V3(), _w = new V3();
  const T = { r: 0.42, h: 1.75, mass: 1, walk: 1.3, run: 5.2 };
  const PAL = {
    cloth: [0x4f7bb5, 0xb5574a, 0x6c9a55, 0xd9a441, 0x8c6bb1, 0x3f8f8a, 0xc9785a, 0x5a6fa0],
    apron: [0xf3ead8, 0xe8dcc0, 0xffffff],
    skin: [0xf1c7a3, 0xd9a47c, 0xb7825a, 0x8c5d3c, 0xf5d3b8],
    hair: [0x3a2a20, 0x6b4426, 0xc79a52, 0x2b2b2b, 0xa8552f, 0xd9d2c5],
    hat: [0xc9a86a, 0x6b4a32, 0x9c3b3b, 0x3a5f8a],
  };
  const pick = (r, a) => a[(r() * a.length) | 0];

  function toon(color) { return new THREE.MeshToonMaterial({ color: C(color), gradientMap: GAME.toonGrad }); }

  function buildMesh(r) {
    const g = new THREE.Group(), mats = [], parts = {};
    const m = (c) => { const mm = toon(c); mats.push(mm); return mm; };
    const add = (geo, mat, x, y, z, parent = g) => { const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); me.castShadow = true; parent.add(me); return me; };
    const cloth = m(pick(r, PAL.cloth)), skin = m(pick(r, PAL.skin)), hair = m(pick(r, PAL.hair)), dark = m(0x3b3029);
    const skirt = r() < 0.45, tall = 0.92 + r() * 0.16, kid = r() < 0.12;
    const S = kid ? 0.68 : tall;
    const body = new THREE.Group(); g.add(body); body.scale.setScalar(S); parts.body = body;
    // legs pivot at the hip
    parts.legL = new THREE.Group(); parts.legL.position.set(-0.12, 0.62, 0); body.add(parts.legL);
    parts.legR = new THREE.Group(); parts.legR.position.set(0.12, 0.62, 0); body.add(parts.legR);
    add(new THREE.CylinderGeometry(0.085, 0.075, 0.6, 7).translate(0, -0.3, 0), dark, 0, 0, 0, parts.legL);
    add(new THREE.CylinderGeometry(0.085, 0.075, 0.6, 7).translate(0, -0.3, 0), dark, 0, 0, 0, parts.legR);
    if (skirt) add(new THREE.CylinderGeometry(0.24, 0.4, 0.62, 10), cloth, 0, 0.62, 0, body);
    const torso = add(new THREE.CylinderGeometry(0.22, 0.27, 0.62, 10), cloth, 0, 1.1, 0, body);
    if (r() < 0.5) add(new THREE.CylinderGeometry(0.235, 0.29, 0.5, 10, 1, true, -0.9, 1.8), m(pick(r, PAL.apron)), 0, skirt ? 0.95 : 0.98, 0.01, body);
    add(new THREE.SphereGeometry(0.24, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), cloth, 0, 1.38, 0, body).scale.set(1, 0.5, 0.9);
    parts.head = new THREE.Group(); parts.head.position.set(0, 1.62, 0); body.add(parts.head);
    add(new THREE.SphereGeometry(0.2, 12, 10), skin, 0, 0, 0, parts.head);
    const hs = r();
    if (hs < 0.35) add(new THREE.SphereGeometry(0.215, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 0.02, -0.02, parts.head);
    else if (hs < 0.6) { add(new THREE.SphereGeometry(0.215, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6), hair, 0, 0.02, -0.03, parts.head); add(new THREE.SphereGeometry(0.1, 8, 6), hair, 0, 0.05, -0.2, parts.head); }
    else if (hs < 0.85) { const hat = m(pick(r, PAL.hat)); add(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 14), hat, 0, 0.12, 0, parts.head); add(new THREE.CylinderGeometry(0.15, 0.19, 0.18, 12), hat, 0, 0.21, 0, parts.head); }
    else add(new THREE.ConeGeometry(0.26, 0.3, 12, 1, true), m(pick(r, PAL.cloth)), 0, 0.08, -0.03, parts.head);
    const eye = new THREE.MeshBasicMaterial({ color: 0x1d1a18 });
    add(new THREE.SphereGeometry(0.025, 6, 4), eye, -0.07, 0.03, 0.18, parts.head);
    add(new THREE.SphereGeometry(0.025, 6, 4), eye, 0.07, 0.03, 0.18, parts.head);
    // arms pivot at the shoulder
    for (const [k, x] of [['armL', -0.3], ['armR', 0.3]]) {
      parts[k] = new THREE.Group(); parts[k].position.set(x, 1.36, 0); body.add(parts[k]);
      add(new THREE.CylinderGeometry(0.07, 0.06, 0.56, 7).translate(0, -0.28, 0), cloth, 0, 0, 0, parts[k]);
      add(new THREE.SphereGeometry(0.065, 6, 5), skin, 0, -0.6, 0, parts[k]);
    }
    void torso;
    return { g, mats, parts, scale: S };
  }

  class Person {
    constructor(pos, home, r) {
      this.T = T; this.type = 'villager';
      this.pos = pos.clone(); this.vel = new V3(); this.yaw = r() * 6.28;
      this.home = home; this.alive = true; this.gone = false;
      this.state = 'idle'; this.stT = 1 + r() * 3; this.target = null;
      this.flash = 0; this.burnT = 0; this.airborne = false; this.floatT = 0;
      this.fear = 0; this.from = new V3(); this.downT = 0; this.fall = 0; this.fallDir = 1;
      this.anim = r() * 10; this.avoid = 0; this.avoidT = 0; this.knocks = 0;
      Object.assign(this, buildMesh(r));
      this._c = new V3();
    }
    center() { return this._c.set(this.pos.x, this.pos.y + T.h * 0.55 * this.scale, this.pos.z); }
  }

  class Townsfolk {
    constructor(game) {
      this.g = game; this.list = [];
      this.maxAlive = 28;
      this.kills = 0;    // stays 0: nobody dies
    }
    get alive() { return this.list.length; }

    // ---------- spawning: 1–2 people per house, around the house ----------
    onChunk(ch, r) {
      const houses = ch.villages || [];
      const TR = this.g.terrain;
      for (const h of houses) {
        const n = 1 + (r() < 0.55 ? 1 : 0);
        for (let i = 0; i < n; i++) {
          const a = r() * 6.28, d = h.rad + 0.8 + r() * 3;
          const x = h.x + Math.cos(a) * d, z = h.z + Math.sin(a) * d;
          if (TR.surface(x, z) < TR.WATER + 0.3) continue;
          this.spawn(x, z, ch, h, r);
        }
      }
    }
    onUnload(ch) {
      for (const e of this.list) if (e.chunk === ch) this._despawn(e);
      this.list = this.list.filter(e => !e.gone);
    }
    spawn(x, z, ch, home, r = Math.random) {
      if (this.list.length >= this.maxAlive) return null;
      const e = new Person(new V3(x, this.g.terrain.surface(x, z), z), home || { x, z, rad: 3 }, r);
      e.chunk = ch || null;
      e.g.position.copy(e.pos);
      this.g.scene.add(e.g);
      this.list.push(e);
      return e;
    }
    _despawn(e) { e.gone = true; e.alive = false; if (e.g.parent) e.g.parent.remove(e.g); for (const m of e.mats) m.dispose(); }

    // ---------- queries ----------
    near(p, r) { return this.list.filter(e => e.alive && e.center().distanceTo(p) < r + T.r); }
    inCone(origin, dir, maxD, maxAng) {
      const out = [];
      for (const e of this.list) {
        if (!e.alive) continue;
        const to = _v.copy(e.center()).sub(origin);
        const d = to.length();
        if (d > maxD + T.r) continue;
        const a = Math.acos(clamp(to.dot(dir) / (d || 1), -1, 1));
        if (a < maxAng + Math.atan2(T.r, d)) out.push({ e, s: a / maxAng + d / maxD * 0.5 });
      }
      out.sort((a, b) => a.s - b.s);
      return out.map(o => o.e);
    }
    sweep(p, dir, step, r, skip) {
      let best = null, bt = Infinity;
      for (const e of this.list) {
        if (!e.alive || (skip && skip.has(e))) continue;
        const c = e.center();
        const t = clamp(_v.copy(c).sub(p).dot(dir), 0, step);
        const cl = _w.copy(p).addScaledVector(dir, t);
        const dy = Math.max(0, Math.abs(cl.y - c.y) - T.h * 0.35);
        if (Math.hypot(Math.hypot(cl.x - c.x, cl.z - c.z), dy) < T.r + r && t < bt) { bt = t; best = e; }
      }
      return best;
    }

    // ---------- being hit: knocked about, never killed ----------
    damage(e, dmg, vel, o = {}) {
      if (!e || !e.alive) return;
      e.flash = Math.max(e.flash, o.quiet ? 0.3 : 1);
      if (o.burn) e.burnT = Math.max(e.burnT, Math.min(o.burn, 5));
      if (vel) {
        if (o.float) { e.vel.copy(vel); e.airborne = true; e.floatT = 0.2; }
        else {
          e.vel.addScaledVector(vel, 1 / T.mass);
          if (vel.y > 2 || vel.length() > 6) e.airborne = true;
        }
        if (!o.quiet || vel.length() > 5) this._knock(e, vel);
      }
      this.scare(e, o.from || (vel ? new V3(e.pos.x - vel.x, 0, e.pos.z - vel.z) : this.g.player.pos), 1);
    }
    _knock(e, vel) {
      if (e.state === 'down') { e.downT = Math.max(e.downT, 1.5); return; }
      e.state = 'down'; e.downT = 2.2 + Math.random() * 1.5; e.knocks++;
      // fall away from the push
      const fwd = _w.set(Math.sin(e.yaw), 0, Math.cos(e.yaw));
      e.fallDir = vel && (vel.x * fwd.x + vel.z * fwd.z) < 0 ? -1 : 1;
    }
    scare(e, from, k = 0.6) {
      e.fear = Math.max(e.fear, 4 + 3 * k);
      e.from.copy(from);
      if (e.state !== 'down') e.state = 'flee';
    }
    // bending nearby: everyone within r reacts (closer = more scared)
    alarm(p, r) {
      for (const e of this.list) {
        const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z);
        if (d < r) this.scare(e, p, 1 - d / r);
        else if (d < r * 1.8 && e.state !== 'flee' && e.state !== 'down') { e.state = 'watch'; e.stT = 2 + Math.random() * 2; }
      }
    }
    blast(c, r, dmg, power, o) {
      for (const e of this.list) {
        if (!e.alive) continue;
        const d = e.center().distanceTo(c);
        if (d > r + T.r) {
          if (d < r * 3 + 6) this.scare(e, c, 0.5);
          continue;
        }
        const k = clamp(1 - d / (r + T.r), 0.2, 1);
        const dir = _v.copy(e.center()).sub(c); dir.y = Math.max(0.2, dir.y); dir.normalize();
        this.damage(e, dmg * k, dir.multiplyScalar(power * k).add(new V3(0, (o && o.up || 3) * k, 0)), { burn: o && o.heat ? 2.5 : 0, from: c });
      }
    }

    // ---------- per frame ----------
    update(dt) {
      const pp = this.g.player.pos;
      for (const e of this.list) if (e.alive) this._think(e, dt, pp);
      this.list = this.list.filter(e => !e.gone);
    }

    _think(e, dt, pp) {
      const g = this.g, TR = g.terrain;
      const dist = Math.hypot(pp.x - e.pos.x, pp.z - e.pos.z);
      if (dist > 100) return;
      e.anim += dt;
      e.flash = Math.max(0, e.flash - dt * 3);
      e.fear = Math.max(0, e.fear - dt);
      e.stT -= dt;
      // burning: panic-run, flames, goes out after a while or in water
      if (e.burnT > 0) {
        e.burnT -= dt;
        if (Math.random() < dt * 22) { const c = e.center(); g.fx.flame(_w.set(c.x, c.y, c.z), new V3(0, 2.5, 0), 0.4, 0.45, 0.7); }
        if (e.pos.y < TR.WATER - 0.2) { e.burnT = 0; g.fx.puff(e.center(), 6, 0.8, [0.9, 0.93, 0.96], 1, 2, 1); }
        if (e.state !== 'down') { e.state = 'flee'; e.fear = Math.max(e.fear, 2); if (Math.random() < dt * 1.5) e.from.set(e.pos.x + Math.random() - 0.5, 0, e.pos.z + Math.random() - 0.5); }
      }
      // ---- decide ----
      const want = new V3();
      let speed = T.walk;
      if (e.state === 'down') {
        if (!e.airborne) e.downT -= dt;
        if (e.downT <= 0) { e.state = 'getup'; e.stT = 0.9; }
      } else if (e.state === 'getup') {
        if (e.stT <= 0) { e.state = e.fear > 0 ? 'flee' : 'watch'; e.stT = 2.5; }
      } else if (e.state === 'flee') {
        want.set(e.pos.x - e.from.x, 0, e.pos.z - e.from.z);
        if (want.lengthSq() < 0.01) want.set(Math.sin(e.yaw), 0, Math.cos(e.yaw));
        want.normalize();
        // run home-ish if it is away from the danger
        const home = _w.set(e.home.x - e.pos.x, 0, e.home.z - e.pos.z);
        if (home.length() > 6 && home.normalize().dot(want) > -0.2) want.addScaledVector(home, 0.6).normalize();
        speed = T.run * (e.burnT > 0 ? 1.15 : 1);
        if (e.fear <= 0) { e.state = 'watch'; e.stT = 2 + Math.random() * 2; }
      } else if (e.state === 'walk') {
        if (!e.target || e.stT <= 0) { e.state = 'idle'; e.stT = 2 + Math.random() * 4; }
        else {
          want.set(e.target.x - e.pos.x, 0, e.target.z - e.pos.z);
          if (want.length() < 0.6) { e.state = 'idle'; e.stT = 2 + Math.random() * 5; want.set(0, 0, 0); }
          else want.normalize();
        }
      } else {   // idle / watch
        if (e.stT <= 0) {
          // stroll somewhere near home
          const a = Math.random() * 6.28, d = e.home.rad + 1 + Math.random() * 9;
          e.target = new V3(e.home.x + Math.cos(a) * d, 0, e.home.z + Math.sin(a) * d);
          if (TR.surface(e.target.x, e.target.z) > TR.WATER + 0.3) { e.state = 'walk'; e.stT = 12; }
          else e.stT = 1;
        }
      }
      // obstacle steering
      e.avoidT -= dt;
      if (want.lengthSq() > 0.01 && e.avoidT <= 0) {
        e.avoidT = 0.3;
        const hit = g.phys.ray(_w.set(e.pos.x, e.pos.y + 0.6, e.pos.z), want.clone().normalize(), 1.8);
        e.avoid = hit && hit.entity && !hit.entity.ground ? (e.avoid || (Math.random() < 0.5 ? 1 : -1)) : 0;
      }
      if (e.avoid) want.applyAxisAngle(new V3(0, 1, 0), e.avoid * 1.2);
      // ---- integrate ----
      const wet = e.pos.y < TR.WATER - 0.3 ? 0.5 : 1;
      if (e.airborne) {
        e.floatT -= dt;
        if (e.floatT <= 0) e.vel.y -= 16 * dt;
        e.pos.addScaledVector(e.vel, dt);
        const gy = TR.surface(e.pos.x, e.pos.z);
        if (e.pos.y <= gy) {
          e.pos.y = gy; e.airborne = false;
          if (e.vel.y < -6) { g.fx.dust(e.pos, 4, 0.7); if (e.state !== 'down') this._knock(e, e.vel); }
          e.vel.set(0, 0, 0);
        }
      } else {
        const k = Math.min(1, dt * (e.state === 'down' ? 3 : 6));
        const sp = e.state === 'down' || e.state === 'getup' ? 0 : speed * wet;
        e.vel.x += (want.x * sp - e.vel.x) * k;
        e.vel.z += (want.z * sp - e.vel.z) * k;
        e.vel.y = 0;
        e.pos.x += e.vel.x * dt; e.pos.z += e.vel.z * dt;
        e.pos.y = TR.surface(e.pos.x, e.pos.z);
      }
      // ---- facing ----
      const moving = Math.hypot(e.vel.x, e.vel.z) > 0.3;
      let face = e.yaw;
      if (e.state === 'down' || e.state === 'getup') face = e.yaw;
      else if (moving) face = Math.atan2(e.vel.x, e.vel.z);
      else if (e.state === 'watch' || dist < 9) face = Math.atan2(pp.x - e.pos.x, pp.z - e.pos.z);
      let dy = face - e.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI;
      e.yaw += dy * Math.min(1, dt * (e.state === 'flee' ? 10 : 4));
      // ---- animate ----
      const P = e.parts, sp = Math.hypot(e.vel.x, e.vel.z);
      const run = e.state === 'flee';
      const ph = e.anim * (run ? 13 : 7.5);
      const sw = Math.sin(ph) * Math.min(1, sp / 1.2) * (run ? 0.9 : 0.5);
      P.legL.rotation.x = sw; P.legR.rotation.x = -sw;
      if (run && e.fear > 2.5) {   // arms up in panic
        P.armL.rotation.set(Math.PI * 0.85 + Math.sin(ph * 1.3) * 0.25, 0, -0.3);
        P.armR.rotation.set(Math.PI * 0.85 + Math.cos(ph * 1.3) * 0.25, 0, 0.3);
      } else {
        const talk = e.state === 'idle' && Math.sin(e.anim * 0.7 + e.yaw) > 0.6 ? Math.sin(e.anim * 5) * 0.3 - 0.5 : 0;
        P.armL.rotation.set(-sw * 0.9, 0, -0.08); P.armR.rotation.set(sw * 0.9 + talk, 0, 0.08);
      }
      P.head.rotation.y = e.state === 'watch' ? Math.sin(e.anim * 0.8) * 0.15 : 0;
      P.body.position.y = run ? Math.abs(Math.sin(ph)) * 0.05 : 0;
      // falling over / getting up: pivot the whole figure at the feet
      const fallTgt = e.state === 'down' ? 1 : e.state === 'getup' ? clamp(e.stT / 0.9, 0, 1) : 0;
      e.fall += (fallTgt - e.fall) * Math.min(1, dt * (e.state === 'down' ? 9 : 6));
      e.g.position.copy(e.pos);
      e.g.rotation.set(0, e.yaw, 0);
      if (e.fall > 0.01) e.g.rotateX(e.fallDir * e.fall * Math.PI * 0.48);
      for (const m of e.mats) m.emissive.setRGB(e.flash * 0.6 + (e.burnT > 0 ? 0.35 : 0), e.flash * 0.5 + (e.burnT > 0 ? 0.1 : 0), e.flash * 0.4);
    }
  }
  GAME.Townsfolk = Townsfolk;
})();
