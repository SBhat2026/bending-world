// FIRE — 20 moves. Each entry pairs a gesture detector (engine features → fire?)
// with its effect. Thresholds scale with the player's motion size (c.K).
// Image axes in the engine: rel.x grows toward the player's LEFT, rel.y DOWN;
// palmN is in camera space (−z = toward the screen).
(function () {
  const GAME = window.GAME;
  const V3 = THREE.Vector3;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ORANGE = 0xff7a1a, HOT = 0xffc04a;
  const extAvg = (h) => (h.ext[0] + h.ext[1] + h.ext[2] + h.ext[3]) / 4;
  const isOpen = (h) => h.pose === 'open' || (h.pose === 'other' && extAvg(h) > 0.62);
  const isFist = (h) => h.pose === 'fist' || (h.pose === 'other' && extAvg(h) < 0.22 && !h.thumbOut);
  const twoFinger = (h) => h.pose === 'two' || (h.ext[0] > 0.6 && h.ext[1] > 0.6 && h.ext[2] < 0.4 && h.ext[3] < 0.4);

  // ---------- shared effect helpers ----------
  function explode(g, p, r, power, dmg, heat = 0.8, o = {}) {
    const fx = g.fx;
    fx.fireball(p, r * 0.5, Math.round(18 + r * 14));
    fx.sparks(p, Math.round(10 + r * 6), 5 + r * 2.5);
    fx.puff(p, Math.round(3 + r * 2), r * 0.7, [0.25, 0.22, 0.22], r * 0.6, 1.5, 2.2);
    fx.light(p, ORANGE, 2 + r * 1.6, 6 + r * 4, 0.35 + r * 0.06);
    const gy = g.terrain.surface(p.x, p.z);
    if (p.y - gy < r * 0.6) fx.scorch(new V3(p.x, gy, p.z), r * 0.55);
    const d = g.camera.position.distanceTo(p);
    fx.kick(Math.max(0, (r * 0.18) * (1 - d / (r * 9 + 10))));
    g.combat.blast(p, Object.assign({ r, power, dmg, heat, up: 2 + r * 0.4 }, o));
  }
  function fireTrail(g, p, size, n = 2) {
    for (let i = 0; i < n; i++)
      g.fx.add.spawn(p.pos.x + (Math.random() - 0.5) * size, p.pos.y + (Math.random() - 0.5) * size, p.pos.z + (Math.random() - 0.5) * size,
        -p.vel.x * 0.05 + (Math.random() - 0.5), -p.vel.y * 0.05 + Math.random() * 0.8, -p.vel.z * 0.05 + (Math.random() - 0.5),
        size * (1.2 + Math.random()), 0.25 + Math.random() * 0.2, { mode: 1, drag: 2, grav: 2, grow: 0.3 });
  }
  function fireball(g, from, dir, o) {
    return g.combat.shoot({
      pos: from, vel: dir.clone().multiplyScalar(o.speed), r: o.r, color: o.color || ORANGE, coreR: o.r * 0.9,
      life: o.life || 2.4, lightK: o.lightK || 2.5,
      trail: (p) => fireTrail(g, p, o.r * 1.4, o.trailN || 3),
      onHit: (hit, p) => { explode(g, p.pos.clone().lerp(hit.point, 0.6), o.blastR, o.power, o.dmg, o.heat ?? 0.8, o.blastO || {}); return false; },
      onExpire: (p) => explode(g, p.pos, o.blastR * 0.7, o.power * 0.6, o.dmg * 0.5, 0.4),
    });
  }
  // enemy nearest the aim ray within a cone
  const target = (g, origin, dir, maxAng, maxD) => g.enemies ? g.enemies.inCone(origin, dir, maxD, maxAng)[0] || null : null;

  // ---------- the moves ----------
  const M = [];
  const add = (m) => (M.push(m), m);

  // 1 Jab
  add({
    id: 'jab', name: 'Fire Jab', tier: 1, hands: 1, prio: 40, cd: 0.26, cdPerHand: true,
    how: 'Fist, fast punch toward the screen',
    push: true,
    detect: (c, h) => {
      if (!isFist(h) || h.vz < 2.0 * c.K || h.reach < 0.18 || c.mem[h.side].charged) return null;
      // two frames of push, no wrist twist (a twist fakes depth change → that's a Drill Shot)
      const H = c.mem[h.side].hist, prev = H[H.length - 2];
      if (!prev || prev.vz < 1.0 || Math.abs(h.rollRate) > 3 || Math.abs(h.rollRaw) > 3.5) return null;
      return {};
    },
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      const p = fireball(g, from, dir, { speed: 34, r: 0.22, blastR: 2.3, power: 9, dmg: 2 });
      g.fx.flame(from, dir.clone().multiplyScalar(6), 0.5, 0.25);
      // the other fist punched a moment ago: the two shots fuse
      const last = g.lastJab && g.lastJab[ev.side === 'L' ? 'R' : 'L'];
      if (last && last.p.alive && g.time - last.t < 0.25) twinMerge(g, last.p, p);
      (g.lastJab || (g.lastJab = {}))[ev.side] = { p, t: g.time };
    },
  });

  // 3 Twin Strike (both fists together) — and the fusion used by two quick jabs
  function twinMerge(g, a, b) {
    const meet = g.camera.position.clone().addScaledVector(g.aimDir(null), 7);
    for (const p of [a, b]) {
      p.onTick = (q, dt) => {
        const to = meet.clone().sub(q.pos);
        const sp = q.vel.length();
        q.vel.lerp(to.normalize().multiplyScalar(sp), Math.min(1, dt * 7));
        const other = q === a ? b : a;
        if (other.alive && q.pos.distanceTo(other.pos) < 0.9) {
          const mid = q.pos.clone().lerp(other.pos, 0.5);
          g.combat._endProj(a); g.combat._endProj(b);
          g.fx.fireball(mid, 0.7, 40);
          g.fx.light(mid, HOT, 6, 14, 0.3);
          fireball(g, mid, g.aimDir(null), { speed: 30, r: 0.55, blastR: 4.2, power: 14, dmg: 7, heat: 1.1, lightK: 4, trailN: 5 });
          g.popup('TWIN STRIKE');
        }
      };
    }
  }
  add({
    id: 'twin', name: 'Twin Strike', tier: 1, hands: 2, prio: 80, cd: 0.7,
    how: 'Both fists punch together',
    push: true,
    detect: (c) => isFist(c.L) && isFist(c.R) && c.L.vz > 1.6 * c.K && c.R.vz > 1.6 * c.K && c.L.reach > 0.12 && c.R.reach > 0.12 ? {} : null,
    cast(g) {
      const a = fireball(g, g.handPos('L'), g.aimDir('L'), { speed: 30, r: 0.25, blastR: 2.3, power: 9, dmg: 2 });
      const b = fireball(g, g.handPos('R'), g.aimDir('R'), { speed: 30, r: 0.25, blastR: 2.3, power: 9, dmg: 2 });
      twinMerge(g, a, b);
    },
  });

  // 2 Charged Blast: fist pulled back to the chest, held → punch
  add({
    id: 'charged', name: 'Charged Blast', tier: 1, hands: 1, prio: 70, cd: 1.0,
    how: 'Fist pulled back to your chest, hold ~1 s (it glows), then punch',
    track(c, h, mem, dt) {
      if (!h) { mem.chargeT = 0; mem.charged = false; return; }
      if (isFist(h) && h.reach < 0.12 && h.speed < 0.7 && Math.abs(h.vz) < 0.8) mem.chargeT = (mem.chargeT || 0) + dt;
      else if (!isFist(h)) { mem.chargeT = 0; if (mem.charged) mem.lostT = (mem.lostT || 0) + dt; }
      if (mem.chargeT > 0.85) { mem.charged = true; mem.lostT = 0; }
      if (mem.lostT > 0.35) { mem.charged = false; mem.lostT = 0; }
    },
    push: true,
    detect: (c, h) => c.mem[h.side].charged && isFist(h) && h.vz > 1.5 * c.K ? {} : null,
    cast(g, ev) {
      const m = g.moves.mem[ev.side]; m.charged = false; m.chargeT = 0;
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      fireball(g, from, dir, { speed: 27, r: 0.6, blastR: 5.6, power: 19, dmg: 9, heat: 1.3, lightK: 5, trailN: 6, blastO: { up: 5 } });
      g.fx.fireball(from, 0.5, 30);
      g.fx.kick(0.25);
    },
  });

  // 4 Flame Whip: open palm, fast sideways sweep
  add({
    id: 'whip', name: 'Flame Whip', tier: 1, hands: 1, prio: 30, cd: 0.6,
    how: 'Open palm, fast sideways wave',
    detect: (c, h) => isOpen(h) && Math.abs(h.vel.x) > 3.0 * c.K && Math.abs(h.vel.x) > 1.6 * Math.abs(h.vel.y) &&
      h.palmDir !== 'down' && h.palmDir !== 'up' && h.vz < 1.5 ? { dirX: h.vel.x < 0 ? 1 : -1 } : null,
    cast(g, ev) {
      const fwd = g.aimDir(null); fwd.y = 0; fwd.normalize();
      const right = new V3(-fwd.z, 0, fwd.x);
      const eye = g.camera.position;
      const sweepRight = ev.dirX > 0;
      let t = 0; const T = 0.34, Rw = 8;
      const hit = new Set();
      g.fx.effects.push((dt) => {
        t += dt;
        const k = clamp(t / T, 0, 1);
        const a = (sweepRight ? -1 : 1) * (1.15 - 2.3 * k);
        const from = g.handPos(ev.side);
        for (let i = 0; i <= 14; i++) {
          const u = i / 14, r = 1 + u * (Rw - 1);
          const wig = Math.sin(u * 9 + t * 30) * 0.25 * u;
          const p = eye.clone().addScaledVector(fwd, Math.cos(a * u) * r).addScaledVector(right, Math.sin(a * u) * r);
          p.y = eye.y - 0.35 - u * 0.4 + wig;
          if (u < 0.1) p.lerp(from, 1 - u * 10);
          g.fx.add.spawn(p.x, p.y, p.z, 0, 0.6, 0, 0.45 - u * 0.15, 0.18, { mode: 1, drag: 2, grow: 0.2 });
          if (i % 3 === 0 && i > 2) {
            const lat = right.clone().multiplyScalar(sweepRight ? 10 : -10); lat.y = 3;
            if (g.enemies) for (const en of g.enemies.near(p, 1.3)) if (!hit.has(en)) { hit.add(en); g.enemies.damage(en, 2.5, lat, { burn: 2 }); }
            g.phys.sphere(p, 0.9, (e) => {
              if (e.ground || hit.has(e)) return; hit.add(e);
              if (!e.dynamic && 10 >= e.tough) g.phys.release(e, lat); else if (e.dynamic) g.phys.impulse(e, lat);
              g.combat.heat(e, 0.45);
            });
          }
        }
        return t < T;
      });
    },
  });

  // 5 Fire Shield: open palm toward the screen, held still
  add({
    id: 'shield', name: 'Fire Shield', tier: 1, hands: 1, prio: 10, cd: 0.4, grace: 0.2,
    how: 'Open palm facing the screen, held still',
    track(c, h, mem, dt, side) {
      // arm out, palm to the screen, still — and only one hand (two palms out is the flamethrower stance)
      const o = h && c.other(side);
      const otherToo = o && isOpen(o) && o.palmDir === 'fwd' && o.reach > 0.2;
      if (h && isOpen(h) && h.palmDir === 'fwd' && h.speed < 1.0 && Math.abs(h.vz) < 1.2 && h.reach > 0.28 && !otherToo) mem.shieldT = (mem.shieldT || 0) + dt;
      else mem.shieldT = 0;
    },
    detect: (c, h) => c.mem[h.side].shieldT > 0.22 ? {} : null,
    keep: (c, ev) => { const h = ev.h; return !!h && h.present !== false && c.s.hands[ev.side] && isOpen(h) && h.palmN[2] < -0.3 && h.speed < 2.2 && h.vz < 1.6; },
    start(g, ev) { g.shield.on(ev.side); },
    tick(g, ev, dt) { g.shield.side = ev.side; },
    end(g, ev) { g.shield.off(); },
  });

  // 6 Palm Burst: open palm pushed fast
  add({
    id: 'burst', name: 'Palm Burst', tier: 1, hands: 1, prio: 45, cd: 0.6,
    how: 'Open palm, pushed fast toward the screen',
    push: true,
    detect: (c, h) => {
      if (!isOpen(h) || h.palmN[2] > -0.35 || h.vz < 2.0 * c.K || h.reach < 0.15) return null;
      const o = c.other(h.side);
      return o && isOpen(o) && o.vz > 1.0 ? null : {};     // both palms pushing = getting into Flamethrower
    },
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      for (let i = 0; i < 110; i++) {
        const v = dir.clone().add(new V3((Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.7)).normalize().multiplyScalar(14 + Math.random() * 10);
        g.fx.add.spawn(from.x, from.y, from.z, v.x, v.y, v.z, 0.35 + Math.random() * 0.35, 0.35 + Math.random() * 0.25, { mode: 1, drag: 3.5, grow: 1.2 });
      }
      g.fx.light(from.clone().addScaledVector(dir, 2), ORANGE, 4, 12, 0.3);
      if (g.enemies) for (const en of g.enemies.inCone(from, dir, 8, 0.62))
        g.enemies.damage(en, 2.5, dir.clone().multiplyScalar(14).add(new V3(0, 4, 0)), { burn: 1.5 });
      for (const d of [1.6, 3.4, 5.4]) {
        const c = from.clone().addScaledVector(dir, d);
        g.combat.blast(c, { r: 0.8 + d * 0.32, power: 13 - d, dmg: 0, heat: 0.4, dir, dirK: 1.5, up: 2, noEnemies: true });
      }
      g.fx.kick(0.12);
    },
  });

  // 7 Flamethrower: both palms forward, heels of the hands together, held
  add({
    id: 'flamethrower', name: 'Flamethrower', tier: 1, hands: 2, prio: 60, cd: 0.4, grace: 0.25,
    how: 'Both palms forward, heels of your hands together, hold',
    track(c, h, mem, dt) {
      const L = c.L, R = c.R, T = c.two;
      const ok = L && R && T && isOpen(L) && isOpen(R) && L.palmN[2] < -0.3 && R.palmN[2] < -0.3 && T.wristDist < 0.6 && T.dist < 0.8 &&
        L.speed < 1.5 && R.speed < 1.5;
      mem.ftT = ok ? (mem.ftT || 0) + dt : 0;
    },
    detect: (c) => c.mem.two.ftT > 0.28 ? {} : null,
    keep: (c) => { const L = c.L, R = c.R, T = c.two; return !!(L && R && T && extAvg(L) > 0.45 && extAvg(R) > 0.45 && T.wristDist < 1.05 && L.palmN[2] < -0.1 && R.palmN[2] < -0.1); },
    start(g, ev) { ev.acc = 0; ev.light = g.fx.light(g.camera.position, ORANGE, 3, 14, 99); },
    tick(g, ev, dt) {
      const from = g.handPos('L').lerp(g.handPos('R'), 0.5), dir = g.aimDir(null);
      for (let i = 0; i < 9; i++) {
        const v = dir.clone().add(new V3((Math.random() - 0.5) * 0.18, (Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.18)).normalize().multiplyScalar(17 + Math.random() * 7);
        g.fx.add.spawn(from.x, from.y, from.z, v.x, v.y, v.z, 0.25 + Math.random() * 0.2, 0.55 + Math.random() * 0.2, { mode: 1, drag: 1.8, grav: 2.5, grow: 3.2 });
      }
      ev.light.position.copy(from).addScaledVector(dir, 3); ev.light.userData.t = 99;
      ev.acc += dt;
      if (ev.acc > 0.1) {
        ev.acc = 0;
        if (g.enemies) for (const en of g.enemies.inCone(from, dir, 11, 0.26)) g.enemies.damage(en, 0.9, dir.clone().multiplyScalar(2), { burn: 3, quiet: true });
        const hit = g.phys.ray(from, dir, 11, g.player.collider);
        if (hit && hit.entity) { g.combat.heat(hit.entity, 0.3); if (hit.entity.dynamic) g.phys.impulse(hit.entity, dir.clone().multiplyScalar(0.8)); }
        for (const d of [3, 6, 9]) g.phys.sphere(from.clone().addScaledVector(dir, d), 0.9 + d * 0.1, (e) => { if (!e.ground) g.combat.heat(e, 0.12); });
      }
    },
    end(g, ev) { if (ev.light) ev.light.userData.t = 0.15; },
  });

  // 8 Fire Wall: both palms DOWN, sweep the hands apart
  add({
    id: 'wall', name: 'Fire Wall', tier: 1, hands: 2, prio: 75, cd: 1.6,
    how: 'Both palms down, sweep your hands apart sideways',
    detect: (c) => {
      const L = c.L, R = c.R, T = c.two;
      if (!T || !isOpen(L) || !isOpen(R) || L.palmN[1] > -0.4 || R.palmN[1] > -0.4) return null;
      const start = c.mem.two.hist.filter(o => c.t - o.t < 0.5);
      const minD = Math.min(...start.map(o => o.dist));
      return T.distVel > 2.2 * c.K && T.dist > 1.0 && minD < 0.85 ? {} : null;
    },
    cast(g) {
      const fwd = g.aimDir(null); fwd.y = 0; fwd.normalize();
      const right = new V3(-fwd.z, 0, fwd.x);
      const centre = g.player.pos.clone().addScaledVector(fwd, 6);
      const cols = [];
      for (let i = -6; i <= 6; i++) {
        const p = centre.clone().addScaledVector(right, i * 1.05);
        p.y = g.terrain.surface(p.x, p.z);
        cols.push(p);
      }
      let t = 0, acc = 0; const life = 6.5;
      const zone = { pos: centre, r: 7, dead: false, smother() { this.dead = true; },
        // enemy rocks burn up crossing it
        blocks(p) { const d = p.clone().sub(centre); return Math.abs(d.dot(fwd)) < 0.8 && Math.abs(d.dot(right)) < 7 && p.y < centre.y + 4.5 + g.terrain.surface(p.x, p.z) - centre.y; },
        update(dt) {
          t += dt; acc += dt;
          const rise = clamp(t / 0.3, 0, 1) * (t > life - 0.6 ? (life - t) / 0.6 : 1);
          for (const p of cols) {
            if (Math.random() < 0.85) g.fx.add.spawn(p.x + (Math.random() - 0.5) * 0.8, p.y + Math.random() * 0.5, p.z + (Math.random() - 0.5) * 0.8,
              (Math.random() - 0.5) * 0.6, 4 + Math.random() * 3 * rise, (Math.random() - 0.5) * 0.6, 0.6 + Math.random() * 0.5, 0.5 + 0.35 * rise, { mode: 1, drag: 1, grav: 1, grow: 0.5 });
          }
          if (acc > 0.25) {
            acc = 0;
            if (g.enemies) for (const en of g.enemies.list) {
              if (!en.alive) continue;
              const d = en.pos.clone().sub(centre); d.y = 0;
              const along = d.dot(fwd), lat = d.dot(right);
              if (Math.abs(along) < 1.2 && Math.abs(lat) < 7) g.enemies.damage(en, 1, fwd.clone().multiplyScalar(along < 0 ? -7 : 7).setY(3), { burn: 3, quiet: true });
            }
            for (let i = 0; i < cols.length; i += 3) g.phys.sphere(cols[i].clone().setY(cols[i].y + 1), 1.4, (e) => { if (!e.ground) g.combat.heat(e, 0.25); });
          }
          if (this.dead) return false;
          return t < life;
        },
      };
      g.combat.zones.push(zone);
      g.fx.light(centre.clone().setY(centre.y + 2), ORANGE, 5, 16, life);
      g.fx.kick(0.1);
    },
  });

  // 9 Eruption: fist, fast uppercut → a pillar bursts from the ground at the aim point
  add({
    id: 'eruption', name: 'Eruption', tier: 1, hands: 1, prio: 35, cd: 0.8, cdPerHand: true,
    how: 'Fist, fast uppercut (upward)',
    detect: (c, h) => {
      if (!isFist(h) || h.vel.y > -3.0 * c.K || Math.abs(h.vel.x) > Math.abs(h.vel.y) || h.vz > 1.4) return null;
      const o = c.other(h.side);
      if (o && isFist(o) && o.vel.y < -1.4 * c.K) return null;    // both rising = winding up a Nova Slam
      return {};
    },
    cast(g, ev) {
      const aim = g.aimPoint(ev.side, 38);
      const at = aim.point.clone(); at.y = g.terrain.surface(at.x, at.z);
      if (aim.enemy) at.copy(aim.enemy.pos);
      g.fx.dust(at, 8, 1.2);
      let t = 0, done = false;
      g.fx.effects.push((dt) => {
        t += dt;
        if (t > 0.14 && !done) {
          done = true;
          g.combat.blast(at.clone().setY(at.y + 0.5), { r: 2.9, power: 6, up: 15, dmg: 4, heat: 0.9 });
          g.fx.light(at.clone().setY(at.y + 3), ORANGE, 6, 16, 0.9);
          g.fx.scorch(at, 1.8);
          g.fx.kick(0.15);
        }
        if (t > 0.14) for (let i = 0; i < 16; i++) {
          const a = Math.random() * 6.28, r = Math.random() * 1.1;
          g.fx.add.spawn(at.x + Math.cos(a) * r, at.y + Math.random() * 0.5, at.z + Math.sin(a) * r,
            Math.cos(a) * 0.5, 14 + Math.random() * 7, Math.sin(a) * 0.5, 0.7 + Math.random() * 0.6, 0.55, { mode: 1, drag: 1.5, grav: -2, grow: 0.6 });
        }
        return t < 1.0;
      });
    },
  });

  // 10 Nova Slam: both fists raised above the head, slammed down
  add({
    id: 'nova', name: 'Nova Slam', tier: 1, hands: 2, prio: 90, cd: 2.0,
    how: 'Both fists raised overhead, slam them down',
    detect: (c) => {
      const L = c.L, R = c.R;
      if (!isFist(L) || !isFist(R) || L.vel.y < 2.8 * c.K || R.vel.y < 2.8 * c.K || L.vz > 1.2 || R.vz > 1.2) return null;
      const hiL = Math.min(...c.hist('L', 0.7).map(o => o.y)), hiR = Math.min(...c.hist('R', 0.7).map(o => o.y));
      return hiL < -0.75 && hiR < -0.75 ? {} : null;
    },
    cast(g) {
      const c = g.player.pos.clone(); c.y += 0.4;
      let t = 0; let r0 = 0; const T = 0.55, RMAX = 10;
      const hit = new Set();
      g.fx.kick(0.5);
      g.fx.light(c.clone().setY(c.y + 1), ORANGE, 8, 22, 0.6);
      g.fx.scorch(c, 2.5);
      g.fx.effects.push((dt) => {
        t += dt;
        const r = RMAX * Math.pow(clamp(t / T, 0, 1), 0.7);
        for (let i = 0; i < 48; i++) {
          const a = (i / 48) * 6.283 + Math.random() * 0.1;
          const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r, y = g.terrain.surface(x, z) + 0.3;
          g.fx.add.spawn(x, y, z, Math.cos(a) * 3, 1.5 + Math.random() * 2, Math.sin(a) * 3, 0.65, 0.35, { mode: 1, drag: 2, grow: 0.5 });
        }
        if (g.enemies) for (const en of g.enemies.list) {
          if (!en.alive || hit.has(en)) continue;
          const d = Math.hypot(en.pos.x - c.x, en.pos.z - c.z);
          if (d >= r0 - 0.5 && d <= r + 0.6) {
            hit.add(en);
            const out = new V3(en.pos.x - c.x, 0, en.pos.z - c.z).normalize().multiplyScalar(13); out.y = 6;
            g.enemies.damage(en, 5, out, { burn: 2 });
          }
        }
        g.phys.sphere(c, Math.max(0.5, r), (e) => {
          if (e.ground || hit.has(e) || !e.body) return;
          const tr = e.body.translation();
          const d = Math.hypot(tr.x - c.x, tr.z - c.z);
          if (d < r0 - 1) return;
          hit.add(e);
          const k = 1 - d / (RMAX + 2);
          const out = new V3(tr.x - c.x, 0, tr.z - c.z).normalize().multiplyScalar(14 * k + 3); out.y = 4 * k + 1;
          if (!e.dynamic) { if (14 * k + 3 >= e.tough) g.phys.release(e, out); }
          else g.phys.impulse(e, out);
          g.combat.heat(e, 0.5 * k);
        });
        r0 = r;
        return t < T;
      });
    },
  });

  // 11 Meteor: both palms up, raised high, hold (it grows) → throw both hands forward
  add({
    id: 'meteor', name: 'Meteor', tier: 1, hands: 2, prio: 85, cd: 2.5, grace: 0.5,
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
      const thrown = (L.vz > 1.2 * c.K && R.vz > 1.2 * c.K) || (L.vel.y > 2.4 * c.K && R.vel.y > 2.4 * c.K) ||
        (L.palmN[2] < -0.4 && R.palmN[2] < -0.4 && (L.vz > 0.8 || R.vz > 0.8));
      if (thrown) { ev.thrown = true; return false; }
      return true;
    },
    start(g, ev) {
      ev.charge = 0;
      ev.core = g.fx.core(HOT, 0.3);
      ev.light = g.fx.light(g.camera.position, ORANGE, 4, 18, 99);
    },
    tick(g, ev, dt) {
      ev.charge = Math.min(1, ev.charge + dt / 2.5);
      const r = 0.35 + ev.charge * 1.4;
      const fwd = g.aimDir(null);
      const p = g.camera.position.clone().addScaledVector(fwd, 1.6 + r).add(new V3(0, 1.7 + r * 0.8, 0));
      ev.pos = p;
      ev.core.position.copy(p); ev.core.scale.setScalar(r);
      ev.light.position.copy(p); ev.light.userData.t = 99; ev.light.userData.peak = 3 + 5 * ev.charge;
      for (let i = 0; i < 6; i++) {
        const v = new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        g.fx.add.spawn(p.x + v.x * r, p.y + v.y * r, p.z + v.z * r, v.x * 1.5, 1 + v.y, v.z * 1.5, r * 0.5, 0.45, { mode: 1, drag: 2, grav: 2 });
      }
    },
    end(g, ev) {
      if (ev.light) ev.light.userData.t = 0.1;
      g.fx.freeCore(ev.core);
      const ch = ev.charge || 0.2;
      const from = ev.pos || g.camera.position.clone().add(new V3(0, 2, 0));
      const aim = g.aimPoint(null, ev.thrown ? 70 : 8);
      const T = ev.thrown ? 1.1 : 0.6, grav = -9;
      const vel = aim.point.clone().sub(from).multiplyScalar(1 / T); vel.y -= 0.5 * grav * T;
      const r = 0.35 + ch * 1.4;
      g.combat.shoot({ pos: from, vel, r, color: HOT, coreR: r, grav, life: 4, lightK: 6,
        trail: (p) => fireTrail(g, p, r * 1.2, 6),
        onHit: (hit, p) => {
          const at = hit.point || p.pos;
          explode(g, at, 3 + ch * 6, 12 + ch * 17, 6 + ch * 14, 1.6, { up: 6 + ch * 6 });
          g.fx.kick(0.5 + ch * 0.6);
          g.fx.scorch(at, 2.5 + ch * 3);
          return false;
        } });
      g.popup(ev.thrown ? 'METEOR!' : 'METEOR (dropped)');
    },
  });

  // 12 Fire Vortex: point, draw 1¼+ circles
  add({
    id: 'vortex', name: 'Fire Vortex', tier: 1, hands: 1, prio: 50, cd: 3.0,
    how: 'Point your index finger and draw circles (1–2 turns)',
    detect: (c, h) => {
      if (h.pose !== 'point' || Math.abs(h.circle.turns) < 1.2 || h.circle.r < 0.1) return null;
      const o = c.other(h.side);
      return o && twoFinger(o) ? null : { spin: Math.sign(h.circle.turns) };
    },
    cast(g, ev) {
      const tr = g.engine.hands[ev.side]; if (tr) tr.trail.length = 0;
      const aim = g.aimPoint(ev.side, 30);
      const pos = aim.point.clone(); pos.y = g.terrain.surface(pos.x, pos.z);
      const drift = g.aimDir(null); drift.y = 0; drift.normalize().multiplyScalar(0.9);
      let t = 0, acc = 0; const life = 7;
      const spin = ev.spin || 1;
      const zone = { pos, r: 4, dead: false, smother() { this.dead = true; },
        update(dt) {
          t += dt; acc += dt;
          pos.addScaledVector(drift, dt); pos.y = g.terrain.surface(pos.x, pos.z);
          const grow = clamp(t / 0.8, 0, 1) * (t > life - 0.8 ? (life - t) / 0.8 : 1);
          for (let i = 0; i < 14; i++) {
            const hgt = Math.random() * 11 * grow, a = t * 6 * spin + hgt * 0.9 + Math.random() * 6.28, r = (0.6 + hgt * 0.32) * (0.8 + Math.random() * 0.3);
            g.fx.add.spawn(pos.x + Math.cos(a) * r, pos.y + hgt, pos.z + Math.sin(a) * r,
              -Math.sin(a) * r * 3 * spin, 3, Math.cos(a) * r * 3 * spin, 0.5 + hgt * 0.06, 0.35, { mode: 1, drag: 1, grow: 0.4 });
          }
          if (Math.random() < dt * 8) g.fx.dust(pos, 1, 1.2);
          if (acc > 0.1) {
            acc = 0;
            if (g.enemies) for (const en of g.enemies.near(pos, 7)) {
              const d = new V3(pos.x - en.pos.x, 0, pos.z - en.pos.z);
              const tan = new V3(-d.z, 0, d.x).normalize().multiplyScalar(4 * spin);
              g.enemies.damage(en, 0.3, d.normalize().multiplyScalar(3).add(tan).setY(4.5), { burn: 2, quiet: true });
            }
            g.phys.sphere(pos.clone().setY(pos.y + 2), 6, (e) => {
              if (e.ground || !e.body) return;
              const b = e.body.translation();
              const d = new V3(pos.x - b.x, 0, pos.z - b.z), dist = d.length();
              if (!e.dynamic) { if (t > 1 && dist < 3.8 && e.tough < 7.5 && Math.random() < 0.25) g.phys.release(e, new V3(0, 6, 0)); else return; }
              const tan = new V3(-d.z, 0, d.x).normalize().multiplyScalar(2.2 * spin);
              const lift = b.y < pos.y + 12 ? 2.6 : -0.5;
              g.phys.impulse(e, d.normalize().multiplyScalar(1.4).add(tan).setY(lift));
              g.combat.heat(e, 0.1);
            });
          }
          if (this.dead) return false;
          return t < life;
        },
      };
      g.combat.zones.push(zone);
      zone.light = g.fx.light(pos, ORANGE, 5, 18, life, pos);
    },
  });

  // 13 Drill Shot: fist + quick wrist roll
  add({
    id: 'drill', name: 'Drill Shot', tier: 2, hands: 1, prio: 65, cd: 0.9,
    how: 'Fist held out, quick wrist twist (~90°)',
    track(c, h, mem, dt) {
      if (!h || !isFist(h)) { mem.rollAcc = 0; return; }
      if (Math.abs(h.rollRate) > 3.5) { mem.rollAcc = (mem.rollAcc || 0) + h.rollRate * dt; mem.rollT = c.t; }
      else if (c.t - (mem.rollT || 0) > 0.25) mem.rollAcc = 0;
    },
    detect: (c, h) => isFist(h) && Math.abs(c.mem[h.side].rollAcc || 0) > 1.15 && h.reach > 0.1 && h.vz < 1.5 ? (c.mem[h.side].rollAcc = 0, {}) : null,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      let pierced = 0;
      g.combat.shoot({ pos: from, vel: dir.clone().multiplyScalar(46), r: 0.2, color: HOT, coreR: 0.16, life: 1.6, lightK: 3,
        trail: (p) => {
          const right = new V3(-p.vel.z, 0, p.vel.x).normalize(), up = new V3(0, 1, 0);
          for (let k = 0; k < 2; k++) {
            const a = p.t * 50 + k * Math.PI;
            const o = right.clone().multiplyScalar(Math.cos(a) * 0.3).addScaledVector(up, Math.sin(a) * 0.3);
            g.fx.add.spawn(p.pos.x + o.x, p.pos.y + o.y, p.pos.z + o.z, 0, 0, 0, 0.25, 0.3, { mode: 1, drag: 3 });
          }
        },
        onHit: (hit, p) => {
          if (hit.enemy) { g.enemies.damage(hit.enemy, 4, dir.clone().multiplyScalar(8), { burn: 2 }); return ++pierced < 7; }
          if (hit.entity && !hit.entity.ground) {
            g.phys.release(hit.entity, dir.clone().multiplyScalar(15), hit.point);
            g.combat.heat(hit.entity, 0.6);
            g.fx.sparks(hit.point, 12, 6); g.fx.dust(hit.point, 2, 0.8);
            return ++pierced < 7;
          }
          explode(g, hit.point, 2, 8, 2);
          return false;
        } });
      g.fx.kick(0.08);
    },
  });

  // pinch → release moves (14–16) share a tracker
  function pinchTrack(finger) {
    return (c, h, mem, dt) => {
      const k = 'p' + finger;
      if (!h) { mem[k] = 0; return; }
      if (h.pinched === finger) { mem[k] = (mem[k] || 0) + dt; mem[k + 'rel'] = 0; }
      else if (mem[k] > 0.1) { mem[k + 'rel'] = c.t; mem[k] = 0; }
      else mem[k] = 0;
    };
  }
  const released = (c, h, finger) => {
    const t = c.mem[h.side]['p' + finger + 'rel'];
    if (t && c.t - t < 0.45 && h.pinched < 0 && h.ext[finger] > 0.5) { c.mem[h.side]['p' + finger + 'rel'] = 0; return {}; }
    return null;
  };

  // 14 Flame Darts: index–thumb pinch, then flick open
  add({
    id: 'darts', name: 'Flame Darts', tier: 1, hands: 1, prio: 55, cd: 0.5,
    how: 'Pinch index + thumb, then flick your fingers open',
    track: pinchTrack(0),
    detect: (c, h) => released(c, h, 0),
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      const right = new V3(-dir.z, 0, dir.x).normalize();
      const foes = g.enemies ? g.enemies.inCone(from, dir, 40, 0.7) : [];
      for (let i = 0; i < 5; i++) {
        const a = (i - 2) * 0.16;
        const d = dir.clone().applyAxisAngle(new V3(0, 1, 0), -a).add(new V3(0, 0.04 * Math.abs(i - 2), 0)).normalize();
        g.combat.shoot({ pos: from.clone().addScaledVector(right, (i - 2) * 0.06), vel: d.multiplyScalar(28), r: 0.1, color: HOT, coreR: 0.09, life: 2, light: i === 2,
          homing: foes.length ? foes[i % foes.length] : null, homingK: 5,
          trail: (p) => fireTrail(g, p, 0.12, 1),
          onHit: (hit, p) => { explode(g, p.pos, 1.3, 6, 1.6, 0.45); return false; } });
      }
    },
  });

  // 15 Spark Mine: middle–thumb pinch (finger-snap), release
  add({
    id: 'mine', name: 'Spark Mine', tier: 2, hands: 1, prio: 54, cd: 0.8,
    how: 'Pinch middle finger + thumb (like a snap), release',
    track: pinchTrack(1),
    detect: (c, h) => released(c, h, 1),
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      g.combat.shoot({ pos: from, vel: dir.clone().multiplyScalar(32), r: 0.12, color: 0xffe08a, coreR: 0.12, life: 1.5, lightK: 1.5,
        trail: (p) => g.fx.sparks(p.pos, 1, 1.5),
        onHit: (hit, p) => { plantMine(g, hit.point.clone(), hit.enemy || null); return false; },
        onExpire: (p) => plantMine(g, p.pos.clone(), null) });
    },
  });
  function plantMine(g, pos, enemy) {
    const core = g.fx.core(0xffe08a, 0.18);
    let t = 0;
    g.combat.zones.push({ pos, r: 1, smother() { this.dud = true; },
      update(dt) {
        t += dt;
        if (enemy && enemy.alive) pos.copy(enemy.center());
        core.position.copy(pos);
        core.visible = Math.sin(t * (8 + t * 30)) > 0;
        if (Math.random() < 0.5) g.fx.sparks(pos, 1, 2);
        if (t > 1.0) {
          g.fx.freeCore(core);
          if (!this.dud) explode(g, pos, 3.7, 13, 5.5, 0.9);
          return false;
        }
        return true;
      },
      kill() { g.fx.freeCore(core); } });
  }

  // 16 Fire Disc: ring–thumb pinch, flick → boomerang that cuts trees
  add({
    id: 'disc', name: 'Fire Disc', tier: 3, hands: 1, prio: 53, cd: 1.1,
    how: 'Pinch ring finger + thumb, then flick open',
    track: pinchTrack(2),
    detect: (c, h) => released(c, h, 2),
    cast(g, ev) {
      const dir = g.aimDir(ev.side); dir.y *= 0.5; dir.normalize();
      const right = new V3(-dir.z, 0, dir.x).normalize().multiplyScalar(ev.side === 'L' ? -1 : 1);
      const disc = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.09, 6, 22), new THREE.MeshBasicMaterial({ color: new THREE.Color(HOT).convertSRGBToLinear().multiplyScalar(3), toneMapped: false }));
      disc.rotation.x = Math.PI / 2;
      g.scene.add(disc);
      const light = g.fx.light(disc.position, ORANGE, 3, 9, 2, disc);
      let t = 0; const T = 1.7, D = 22;
      const hit = new Set();
      g.fx.effects.push((dt) => {
        t += dt;
        const k = t / T;
        const origin = g.handPos(ev.side);
        const out = Math.sin(Math.PI * Math.min(1, k)) * D;
        const side = Math.sin(Math.PI * 2 * Math.min(1, k)) * 3.5;
        const p = origin.clone().addScaledVector(dir, out).addScaledVector(right, side);
        disc.position.copy(p); disc.rotation.z += dt * 30;
        for (let i = 0; i < 3; i++) g.fx.add.spawn(p.x + (Math.random() - 0.5) * 0.8, p.y, p.z + (Math.random() - 0.5) * 0.8, 0, 0.5, 0, 0.3, 0.25, { mode: 1, drag: 3 });
        if (g.enemies) for (const en of g.enemies.near(p, 1.4)) if (!hit.has(en)) { hit.add(en); g.enemies.damage(en, 3.5, right.clone().multiplyScalar(5).setY(2), { burn: 1.5 }); }
        g.phys.sphere(p, 1.0, (e) => {
          if (e.ground || hit.has(e)) return; hit.add(e);
          if (e.kind === 'tree' || e.tough < 6) { g.phys.release(e, dir.clone().multiplyScalar(5).add(new V3(0, 1, 0)), p); g.fx.sparks(p, 10, 5); }
          g.combat.heat(e, 0.5);
        });
        if (t >= T) { g.scene.remove(disc); disc.geometry.dispose(); light.userData.t = 0; return false; }
        return true;
      });
    },
  });

  // 17 Ignite: pinky–thumb pinch, held briefly
  add({
    id: 'ignite', name: 'Ignite', tier: 3, hands: 1, prio: 52, cd: 1.0,
    how: 'Pinch pinky + thumb and hold a moment',
    detect: (c, h) => h.pinched === 3 && h.pinchT > 0.25 ? {} : null,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      const en = target(g, g.camera.position, dir, 0.12, 45);
      let to;
      if (en) { to = en.center().clone(); g.enemies.damage(en, 1, null, { burn: 6 }); }
      else {
        const hit = g.phys.ray(g.camera.position, dir, 50, g.player.collider);
        to = hit ? hit.point : g.camera.position.clone().addScaledVector(dir, 30);
        if (hit && hit.entity && hit.entity.flammable) { g.combat.ignite(hit.entity); hit.entity.heat = 2; }
        else if (hit) { g.fx.scorch(hit.point, 0.6); g.phys.sphere(hit.point, 2, (e) => { if (!e.ground) g.combat.heat(e, 1); }); }
      }
      // a thin streak of flame from hand to target
      const n = Math.ceil(from.distanceTo(to) * 2);
      for (let i = 0; i <= n; i++) {
        const p = from.clone().lerp(to, i / n);
        g.fx.add.spawn(p.x, p.y, p.z, 0, 0.4, 0, 0.18, 0.15 + i / n * 0.3, { mode: 1, drag: 2 });
      }
      g.fx.fireball(to, 0.35, 14);
      g.fx.light(to, ORANGE, 3, 8, 0.4);
    },
  });

  // 18 Lightning: two-finger both hands, pull apart (charge) → stab one hand forward
  add({
    id: 'lightning', name: 'Lightning', tier: 2, hands: 1, prio: 95, cd: 1.6,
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
    push: true,
    detect: (c, h) => c.mem.two.bolt && (twoFinger(h) || h.pose === 'point') && h.vz > 1.5 * c.K ? (c.mem.two.boltT = 0, {}) : null,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      const chain = [];
      let cur = target(g, g.camera.position, dir, 0.45, 32);
      while (cur && chain.length < 5) {
        chain.push(cur);
        let best = null, bd = 11;
        for (const e of g.enemies.list) if (e.alive && !chain.includes(e)) { const d = e.pos.distanceTo(cur.pos); if (d < bd) { bd = d; best = e; } }
        cur = best;
      }
      const pts = [];
      const zig = (a, b) => {
        const n = Math.max(4, Math.ceil(a.distanceTo(b) / 1.2));
        let prev = a.clone();
        for (let i = 1; i <= n; i++) {
          const q = a.clone().lerp(b, i / n);
          if (i < n) q.add(new V3((Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.9));
          pts.push(prev, q); prev = q;
          if (Math.random() < 0.3 && i < n) { const br = q.clone().add(new V3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2)); pts.push(q, br); }
        }
      };
      let prev = from;
      if (!chain.length) {
        const hit = g.phys.ray(g.camera.position, dir, 45, g.player.collider);
        const to = hit ? hit.point : g.camera.position.clone().addScaledVector(dir, 40);
        zig(prev, to);
        explode(g, to, 2.4, 10, 3, 1.2);
      }
      for (const en of chain) {
        const c = en.center().clone();
        zig(prev, c); prev = c;
        g.enemies.damage(en, 7, dir.clone().multiplyScalar(6).setY(4), { shock: true });
        g.fx.sparks(c, 16, 7, [0.75, 0.85, 1]);
      }
      const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color: new THREE.Color(0xbfd8ff).multiplyScalar(8), toneMapped: false, transparent: true }));
      g.scene.add(line);
      g.fx.light(from, 0xbfd8ff, 8, 30, 0.35);
      g.fx.kick(0.25);
      let t = 0;
      g.fx.effects.push((dt) => {
        t += dt;
        line.material.opacity = Math.random() > 0.3 ? 1 - t / 0.4 : 0.15;
        if (t > 0.4) { g.scene.remove(line); line.geometry.dispose(); return false; }
        return true;
      });
    },
  });

  // 19 Jet Jump: both fists thrust down (from chest height); keep them low = hover
  add({
    id: 'jet', name: 'Jet Jump', tier: 1, hands: 2, prio: 88, cd: 1.2, grace: 0.25,
    how: 'Both fists thrust down from your chest; keep them low to hover',
    detect: (c) => {
      const L = c.L, R = c.R;
      if (!isFist(L) || !isFist(R) || L.vel.y < 2.4 * c.K || R.vel.y < 2.4 * c.K) return null;
      if (L.vz > 1.0 || R.vz > 1.0) return null;        // punching forward also drops the hands in the image
      const hiL = Math.min(...c.hist('L', 0.7).map(o => o.y)), hiR = Math.min(...c.hist('R', 0.7).map(o => o.y));
      return hiL > -0.7 && hiR > -0.7 ? {} : null;     // started below the head: not a Nova Slam
    },
    keep: (c) => !!(c.L && c.R && isFist(c.L) && isFist(c.R) && c.L.rel.y > 0.25 && c.R.rel.y > 0.25),
    start(g) { g.player.jet(); },
    tick(g, ev, dt) { if (ev.t0 === undefined) ev.t0 = g.time; if (g.time - ev.t0 > 0.35) g.player.hover(dt); },
    end() {},
  });

  // 20 Smother: both palms down, press slowly down
  add({
    id: 'smother', name: 'Smother', tier: 1, hands: 2, prio: 20, cd: 1.5,
    how: 'Both palms down, press slowly downward',
    track(c, h, mem, dt) {
      const L = c.L, R = c.R, T = c.two;
      const ok = L && R && T && isOpen(L) && isOpen(R) && L.palmN[1] < -0.45 && R.palmN[1] < -0.45 &&
        L.vel.y > 0.2 && R.vel.y > 0.2 && L.vel.y < 2.4 * c.K && R.vel.y < 2.4 * c.K && Math.abs(T.distVel) < 1.0;
      mem.smT = ok ? (mem.smT || 0) + dt : Math.max(0, (mem.smT || 0) - dt * 2);
    },
    detect: (c) => c.mem.two.smT > 0.42 ? (c.mem.two.smT = 0, {}) : null,
    cast(g) {
      const c = g.player.pos.clone();
      const n = g.combat.smother(c, 17);
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * 6.283, r = 2 + Math.random() * 10;
        g.fx.puff(new V3(c.x + Math.cos(a) * r, g.terrain.surface(c.x + Math.cos(a) * r, c.z + Math.sin(a) * r) + 0.5, c.z + Math.sin(a) * r), 1, 1.3, [0.93, 0.95, 0.97], 0.5, 0.8, 1.5);
      }
      g.toast(n ? `Smothered ${n} fire${n > 1 ? 's' : ''}` : 'No fires nearby');
    },
  });

  GAME.Elements.register({
    id: 'fire', name: 'Fire', color: '#ff7a1a', glow: 0xff7a1a, unlocked: true, moves: M,
    // per-frame ambient visuals: charged fists, lightning crackle, meteor wind-up
    ambient(g, sys, dt) {
      for (const side of ['L', 'R']) {
        const m = sys.mem[side];
        if ((m.charged || m.chargeT > 0.15) && g.rig && g.rig.isShown(side)) {
          const p = g.handPos(side);
          const k = m.charged ? 1 : m.chargeT / 0.85;
          for (let i = 0; i < 3; i++) g.fx.add.spawn(p.x + (Math.random() - 0.5) * 0.1, p.y + (Math.random() - 0.5) * 0.1, p.z + (Math.random() - 0.5) * 0.1,
            (Math.random() - 0.5) * 0.3, 0.6, (Math.random() - 0.5) * 0.3, 0.06 + 0.08 * k, 0.3, { mode: 1, drag: 2 });
        }
      }
      if (sys.mem.two.bolt && g.rig) {
        const a = g.handPos('L'), b = g.handPos('R');
        for (let i = 0; i < 2; i++) { const p = a.clone().lerp(b, Math.random()); g.fx.sparks(p, 1, 1.2, [0.75, 0.85, 1]); }
      }
    },
  });
  GAME.fireExplode = explode;
})();
