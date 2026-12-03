// AIR — 20 spells on the same 20 gestures as Fire (src/moves/gestures.js).
// Air doesn't burn: it shoves, lifts, cuts and throws. Everything physical goes
// through Rapier (release = break loose, impulse = push).
(function () {
  const GAME = window.GAME;
  const V3 = THREE.Vector3;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const PALE = 0xcfefff, SKY = 0x9fdcff;
  const WIND = [0.88, 0.96, 1.0], WIND2 = [0.72, 0.88, 0.98];
  const UP = new V3(0, 1, 0);

  // ---------- helpers ----------
  function streak(g, p, v, size = 0.22, life = 0.35, col = WIND) {
    g.fx.add.spawn(p.x, p.y, p.z, v.x, v.y, v.z, size, life, { color: col, drag: 2.2, grow: 1.6 });
  }
  function swirl(g, c, r, n = 18, up = 1.5, col = WIND) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, rr = r * (0.6 + Math.random() * 0.5);
      const p = new V3(c.x + Math.cos(a) * rr, c.y + (Math.random() - 0.3) * r * 0.6, c.z + Math.sin(a) * rr);
      const v = new V3(-Math.sin(a) * r * 4, up + Math.random() * up, Math.cos(a) * r * 4);
      streak(g, p, v, 0.18 + r * 0.08, 0.4 + Math.random() * 0.25, Math.random() < 0.5 ? WIND : WIND2);
    }
  }
  // a push of air: breaks loose what it overpowers, shoves the rest, knocks people
  function gust(g, c, r, power, o = {}) {
    g.combat.blast(c, Object.assign({ r, power, dmg: o.dmg ?? 1, heat: 0, up: o.up ?? 2.5, dir: o.dir, dirK: o.dirK ?? 0.8 }, o));
    if (o.fx !== false) {
      swirl(g, c, r * 0.6, Math.round(10 + r * 5), 1.5);
      g.fx.dust(new V3(c.x, g.terrain.surface(c.x, c.z) + 0.2, c.z), Math.round(2 + r), r * 0.45);
    }
    if (o.calm) g.combat.smother(c, r * 0.6);
  }
  function airball(g, from, dir, o) {
    return g.combat.shoot({
      pos: from, vel: dir.clone().multiplyScalar(o.speed), r: o.r, color: o.color || PALE, coreR: o.r * 0.7, life: o.life || 2.2,
      lightK: 0.6, grav: o.grav || 0,
      trail: (p) => {
        const back = p.vel.clone().multiplyScalar(-0.12);
        for (let i = 0; i < (o.trailN || 2); i++) streak(g, p.pos.clone().add(new V3((Math.random() - 0.5) * o.r, (Math.random() - 0.5) * o.r, (Math.random() - 0.5) * o.r)), back, o.r * 1.1, 0.25);
      },
      onHit: o.onHit || ((hit, p) => { gust(g, p.pos.clone().lerp(hit.point, 0.6), o.blastR, o.power, { dir: p.vel.clone().normalize(), dmg: o.dmg, up: o.up }); return false; }),
      onExpire: (p) => gust(g, p.pos, o.blastR * 0.6, o.power * 0.5, { dmg: 0, fx: true }),
    });
  }
  function cone(g, from, dir, len, ang, power, o = {}) {
    for (const d of [1.5, 3.2, 5.2, 7.5, 10].filter(d => d < len)) {
      const c = from.clone().addScaledVector(dir, d);
      g.combat.blast(c, { r: 0.8 + d * Math.tan(ang), power: power * (1 - d / (len * 1.4)), dmg: o.dmg ?? 0.6, heat: 0, dir, dirK: 2, up: o.up ?? 2, noEnemies: true });
    }
    if (g.enemies) for (const en of g.enemies.inCone(from, dir, len, ang)) g.enemies.damage(en, o.dmg ?? 0.6, dir.clone().multiplyScalar(power * 0.9).add(new V3(0, 4, 0)), {});
  }
  // pull loose things toward c (and lift)
  function suck(g, c, r, k, lift = 1) {
    g.phys.sphere(c, r, (e) => {
      if (e.ground || !e.body) return;
      const b = e.body.translation();
      const d = new V3(c.x - b.x, c.y - b.y, c.z - b.z), dist = d.length() || 1;
      if (!e.dynamic) { if (dist < r * 0.6 && e.tough < 8 * k && Math.random() < 0.15) g.phys.release(e, new V3(0, 3, 0)); else return; }
      g.phys.impulse(e, d.normalize().multiplyScalar(k * 1.4).addScaledVector(UP, lift));
    });
    if (g.enemies) for (const en of g.enemies.near(c, r)) {
      const d = new V3(c.x - en.pos.x, 0, c.z - en.pos.z).normalize().multiplyScalar(k * 2.2); d.y = lift * 2.5;
      g.enemies.damage(en, 0.1, d, { quiet: true });
    }
  }

  const M = [];
  const add = (m) => (M.push(m), m);

  add({ id: 'airpunch', g: 'punch', name: 'Air Punch', tier: 1, hands: 1, prio: 40, cd: 0.24, cdPerHand: true,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      airball(g, from, dir, { speed: 42, r: 0.18, blastR: 2.2, power: 12, dmg: 1 });
      for (let i = 0; i < 10; i++) streak(g, from, dir.clone().multiplyScalar(10 + Math.random() * 8).add(new V3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2)), 0.16, 0.2);
    } });

  add({ id: 'cannon', g: 'charge', name: 'Air Cannon', tier: 1, hands: 1, prio: 70, cd: 1.0,
    cast(g, ev) {
      const m = g.moves.mem[ev.side]; m.charged = false; m.chargeT = 0;
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      airball(g, from, dir, { speed: 34, r: 0.6, blastR: 6, power: 24, dmg: 3, up: 5, trailN: 5 });
      swirl(g, from, 0.6, 30, 0.5); g.fx.kick(0.3);
    } });

  add({ id: 'gale', g: 'twin', name: 'Twin Gale', tier: 1, hands: 2, prio: 80, cd: 0.8,
    cast(g) {
      const from = g.handPos('L').lerp(g.handPos('R'), 0.5), dir = g.aimDir(null);
      cone(g, from, dir, 14, 0.45, 19, { dmg: 1 });
      for (let i = 0; i < 140; i++) {
        const v = dir.clone().add(new V3((Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.9)).normalize().multiplyScalar(18 + Math.random() * 12);
        streak(g, from, v, 0.3 + Math.random() * 0.3, 0.45, Math.random() < 0.5 ? WIND : WIND2);
      }
      g.fx.kick(0.2);
    } });

  add({ id: 'slice', g: 'swipe', name: 'Air Slice', tier: 1, hands: 1, prio: 30, cd: 0.55,
    cast(g, ev) {
      const dir = g.aimDir(null); dir.y *= 0.3; dir.normalize();
      const right = new V3(-dir.z, 0, dir.x).normalize();
      const from = g.handPos(ev.side);
      const blade = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.06, 4, 24, Math.PI * 0.9),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(PALE).convertSRGBToLinear().multiplyScalar(2), transparent: true, opacity: 0.8, toneMapped: false }));
      g.scene.add(blade);
      const pos = from.clone(); let t = 0; const hit = new Set();
      const tilt = ev.dirX > 0 ? 0.25 : -0.25;
      g.fx.effects.push((dt) => {
        t += dt;
        pos.addScaledVector(dir, 34 * dt);
        blade.position.copy(pos);
        blade.lookAt(pos.clone().add(UP)); blade.rotateZ(Math.atan2(dir.x, dir.z) + Math.PI * 0.05); blade.rotateY(tilt);
        blade.material.opacity = 0.8 * (1 - t / 1.0);
        for (let i = 0; i < 3; i++) streak(g, pos.clone().addScaledVector(right, (Math.random() - 0.5) * 3), dir.clone().multiplyScalar(-4), 0.2, 0.3);
        g.phys.sphere(pos, 1.4, (e) => {
          if (e.ground || hit.has(e)) return; hit.add(e);
          const lat = right.clone().multiplyScalar(ev.dirX > 0 ? 6 : -6).addScaledVector(dir, 8).setY(2);
          if (!e.dynamic && (e.kind === 'tree' || e.tough < 11)) g.phys.release(e, lat, pos);
          else if (e.dynamic) g.phys.impulse(e, lat);
        });
        if (g.enemies) for (const en of g.enemies.near(pos, 1.6)) if (!hit.has(en)) { hit.add(en); g.enemies.damage(en, 2, dir.clone().multiplyScalar(9).setY(3), {}); }
        if (t > 1.0) { g.scene.remove(blade); blade.geometry.dispose(); return false; }
        return true;
      });
    } });

  add({ id: 'barrier', g: 'palm', name: 'Wind Barrier', tier: 1, hands: 1, prio: 10, cd: 0.4,
    start(g, ev) { g.shield.on(ev.side, 'air'); ev.acc = 0; },
    tick(g, ev, dt) {
      g.shield.side = ev.side;
      ev.acc += dt;
      if (ev.acc > 0.15) {
        ev.acc = 0;
        const c = g.camera.position.clone().addScaledVector(g.aimDir(null), 2.2);
        g.phys.sphere(c, 2.2, (e) => { if (!e.ground && e.dynamic) g.phys.impulse(e, g.aimDir(null).multiplyScalar(2.5).setY(1)); });
      }
      if (Math.random() < 0.8) { const p = g.camera.position.clone().addScaledVector(g.aimDir(null), 1.2); swirl(g, p, 0.7, 2, 0.2); }
    },
    end(g) { g.shield.off(); } });

  add({ id: 'shove', g: 'push', name: 'Air Shove', tier: 1, hands: 1, prio: 45, cd: 0.55,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      cone(g, from, dir, 9, 0.5, 17, { dmg: 0.8 });
      for (let i = 0; i < 90; i++) {
        const v = dir.clone().add(new V3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.8)).normalize().multiplyScalar(14 + Math.random() * 10);
        streak(g, from, v, 0.25 + Math.random() * 0.25, 0.4);
      }
      g.fx.kick(0.12);
    } });

  add({ id: 'stream', g: 'stance', name: 'Hurricane Stream', tier: 1, hands: 2, prio: 60, cd: 0.4,
    start(g, ev) { ev.acc = 0; },
    tick(g, ev, dt) {
      const from = g.handPos('L').lerp(g.handPos('R'), 0.5), dir = g.aimDir(null);
      for (let i = 0; i < 10; i++) {
        const v = dir.clone().add(new V3((Math.random() - 0.5) * 0.16, (Math.random() - 0.5) * 0.12, (Math.random() - 0.5) * 0.16)).normalize().multiplyScalar(22 + Math.random() * 8);
        streak(g, from, v, 0.18 + Math.random() * 0.2, 0.6, Math.random() < 0.5 ? WIND : WIND2);
      }
      ev.acc += dt;
      if (ev.acc > 0.1) {
        ev.acc = 0;
        for (const d of [3, 6, 9, 12]) g.phys.sphere(from.clone().addScaledVector(dir, d), 1 + d * 0.08, (e) => {
          if (e.ground) return;
          if (!e.dynamic) { if (e.tough < 6.5 && Math.random() < 0.08) g.phys.release(e, dir.clone().multiplyScalar(6)); return; }
          g.phys.impulse(e, dir.clone().multiplyScalar(2.2).setY(0.6));
        });
        if (g.enemies) for (const en of g.enemies.inCone(from, dir, 13, 0.22)) g.enemies.damage(en, 0.15, dir.clone().multiplyScalar(5).setY(1.5), { quiet: true });
        g.combat.smother(from.clone().addScaledVector(dir, 6), 2.5);
      }
    },
    end() {} });

  add({ id: 'windwall', g: 'spread', name: 'Wind Wall', tier: 1, hands: 2, prio: 75, cd: 1.6,
    cast(g) {
      const fwd = g.aimDir(null); fwd.y = 0; fwd.normalize();
      const right = new V3(-fwd.z, 0, fwd.x);
      const centre = g.player.pos.clone().addScaledVector(fwd, 5);
      let t = 0, acc = 0; const life = 7;
      g.combat.zones.push({ pos: centre, r: 7, dead: false, smother() { this.dead = true; },
        blocks(p) { const d = p.clone().sub(centre); return Math.abs(d.dot(fwd)) < 1.2 && Math.abs(d.dot(right)) < 7 && p.y < centre.y + 6; },
        update(dt) {
          t += dt; acc += dt;
          for (let i = 0; i < 10; i++) {
            const l = (Math.random() - 0.5) * 13;
            const p = centre.clone().addScaledVector(right, l); p.y = g.terrain.surface(p.x, p.z) + Math.random() * 0.4;
            streak(g, p, new V3(0, 9 + Math.random() * 5, 0).addScaledVector(fwd, 1.5), 0.3, 0.55, Math.random() < 0.5 ? WIND : WIND2);
          }
          if (acc > 0.12) {
            acc = 0;
            for (let i = -6; i <= 6; i += 2) g.phys.sphere(centre.clone().addScaledVector(right, i).setY(centre.y + 1.5), 1.6, (e) => {
              if (e.ground || !e.dynamic) return;
              g.phys.impulse(e, fwd.clone().multiplyScalar(2.5).setY(2.5));
            });
            if (g.enemies) for (const en of g.enemies.list) {
              if (!en.alive) continue;
              const d = en.pos.clone().sub(centre); d.y = 0;
              if (Math.abs(d.dot(fwd)) < 1.5 && Math.abs(d.dot(right)) < 7) g.enemies.damage(en, 0.2, fwd.clone().multiplyScalar(d.dot(fwd) < 0 ? -8 : 8).setY(5), { quiet: true });
            }
          }
          return !this.dead && t < life;
        } });
      g.fx.kick(0.1);
    } });

  add({ id: 'updraft', g: 'uppercut', name: 'Updraft', tier: 1, hands: 1, prio: 35, cd: 0.8, cdPerHand: true,
    cast(g, ev) {
      const aim = g.aimPoint(ev.side, 40);
      const at = aim.point.clone(); at.y = g.terrain.surface(at.x, at.z);
      if (aim.enemy) at.copy(aim.enemy.pos);
      let t = 0;
      g.fx.effects.push((dt) => {
        t += dt;
        for (let i = 0; i < 14; i++) {
          const a = Math.random() * 6.283, r = Math.random() * 1.8;
          streak(g, new V3(at.x + Math.cos(a) * r, at.y + Math.random() * 2, at.z + Math.sin(a) * r), new V3(-Math.sin(a) * 3, 16 + Math.random() * 8, Math.cos(a) * 3), 0.3, 0.6);
        }
        if (t < 0.5) g.phys.sphere(at.clone().setY(at.y + 2), 3.2, (e) => {
          if (e.ground) return;
          if (!e.dynamic) { if (e.tough < 13) g.phys.release(e, new V3(0, 14, 0)); return; }
          g.phys.impulse(e, new V3((Math.random() - 0.5) * 2, 3, (Math.random() - 0.5) * 2));
        });
        if (t < 0.1 && g.enemies) for (const en of g.enemies.near(at, 3.5)) g.enemies.damage(en, 1.5, new V3(0, 15, 0), {});
        return t < 0.9;
      });
      g.fx.dust(at, 8, 1.4); g.fx.kick(0.12);
    } });

  add({ id: 'shockwave', g: 'slam', name: 'Shockwave', tier: 1, hands: 2, prio: 90, cd: 2.0,
    cast(g) {
      const c = g.player.pos.clone(); c.y += 0.4;
      let t = 0, r0 = 0; const T = 0.5, RMAX = 12;
      const hit = new Set();
      g.fx.kick(0.55);
      g.fx.effects.push((dt) => {
        t += dt;
        const r = RMAX * Math.pow(clamp(t / T, 0, 1), 0.7);
        for (let i = 0; i < 40; i++) {
          const a = (i / 40) * 6.283 + Math.random() * 0.1;
          const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r, y = g.terrain.surface(x, z) + 0.3;
          streak(g, new V3(x, y, z), new V3(Math.cos(a) * 6, 1.5 + Math.random() * 2, Math.sin(a) * 6), 0.4, 0.4, Math.random() < 0.3 ? [0.75, 0.68, 0.58] : WIND);
        }
        if (g.enemies) for (const en of g.enemies.list) {
          if (!en.alive || hit.has(en)) continue;
          const d = Math.hypot(en.pos.x - c.x, en.pos.z - c.z);
          if (d >= r0 - 0.5 && d <= r + 0.6) { hit.add(en); const out = new V3(en.pos.x - c.x, 0, en.pos.z - c.z).normalize().multiplyScalar(15); out.y = 6; g.enemies.damage(en, 2, out, {}); }
        }
        g.phys.sphere(c, Math.max(0.5, r), (e) => {
          if (e.ground || hit.has(e) || !e.body) return;
          const tr = e.body.translation(), d = Math.hypot(tr.x - c.x, tr.z - c.z);
          if (d < r0 - 1) return;
          hit.add(e);
          const k = 1 - d / (RMAX + 2);
          const out = new V3(tr.x - c.x, 0, tr.z - c.z).normalize().multiplyScalar(17 * k + 4); out.y = 4 * k + 1;
          if (!e.dynamic) { if (17 * k + 4 >= e.tough) g.phys.release(e, out); } else g.phys.impulse(e, out);
        });
        r0 = r;
        return t < T;
      });
    } });

  add({ id: 'pressure', g: 'raise', name: 'Pressure Orb', tier: 1, hands: 2, prio: 85, cd: 2.5,
    start(g, ev) { ev.charge = 0; ev.core = g.fx.core(PALE, 0.3); ev.core.material.opacity = 0.6; },
    tick(g, ev, dt) {
      ev.charge = Math.min(1, ev.charge + dt / 2.5);
      const r = 0.35 + ev.charge * 1.3;
      const p = g.camera.position.clone().addScaledVector(g.aimDir(null), 1.6 + r).add(new V3(0, 1.7 + r * 0.8, 0));
      ev.pos = p; ev.core.position.copy(p); ev.core.scale.setScalar(r);
      swirl(g, p, r * 1.4, 4, 0);
      suck(g, p, 3 + r * 2, 0.3, 0.2);
    },
    end(g, ev) {
      g.fx.freeCore(ev.core);
      const ch = ev.charge || 0.2, r = 0.35 + ch * 1.3;
      const from = ev.pos || g.camera.position.clone().add(new V3(0, 2, 0));
      const aim = g.aimPoint(null, ev.thrown ? 70 : 8);
      const T = ev.thrown ? 1.0 : 0.5;
      const vel = aim.point.clone().sub(from).multiplyScalar(1 / T); vel.y += 4.5 * T;
      g.combat.shoot({ pos: from, vel, r, color: PALE, coreR: r, grav: -9, life: 4, lightK: 0.5,
        trail: (p) => swirl(g, p.pos, r, 3, 0),
        onHit: (hit, p) => {
          const at = (hit.point || p.pos).clone();
          // implode, then blow everything out
          let t = 0;
          g.fx.effects.push((dt) => {
            t += dt;
            if (t < 0.45) { suck(g, at, 5 + ch * 6, 2.2, 0.5); swirl(g, at, 3 + ch * 3, 10, -0.5); return true; }
            gust(g, at, 4 + ch * 6, 16 + ch * 16, { up: 6 + ch * 5, dmg: 2 + ch * 3 });
            g.fx.kick(0.4 + ch * 0.5);
            return false;
          });
          return false;
        } });
      g.popup(ev.thrown ? 'PRESSURE ORB!' : 'PRESSURE ORB (dropped)', '#bfe9ff');
    } });

  add({ id: 'tornado', g: 'circle', name: 'Tornado', tier: 1, hands: 1, prio: 50, cd: 3.0,
    cast(g, ev) {
      const tr = g.engine.hands[ev.side]; if (tr) tr.trail.length = 0;
      const aim = g.aimPoint(ev.side, 30);
      const pos = aim.point.clone(); pos.y = g.terrain.surface(pos.x, pos.z);
      const drift = g.aimDir(null); drift.y = 0; drift.normalize().multiplyScalar(1.1);
      let t = 0, acc = 0; const life = 8, spin = ev.spin || 1;
      g.combat.zones.push({ pos, r: 5, dead: false, smother() { this.dead = true; },
        update(dt) {
          t += dt; acc += dt;
          pos.addScaledVector(drift, dt); pos.y = g.terrain.surface(pos.x, pos.z);
          const grow = clamp(t / 0.8, 0, 1) * (t > life - 0.8 ? (life - t) / 0.8 : 1);
          for (let i = 0; i < 16; i++) {
            const hgt = Math.random() * 14 * grow, a = t * 7 * spin + hgt * 0.8 + Math.random() * 6.28, r = (0.5 + hgt * 0.35) * (0.8 + Math.random() * 0.3);
            g.fx.add.spawn(pos.x + Math.cos(a) * r, pos.y + hgt, pos.z + Math.sin(a) * r, -Math.sin(a) * r * 4 * spin, 3, Math.cos(a) * r * 4 * spin,
              0.35 + hgt * 0.06, 0.4, { color: Math.random() < 0.6 ? WIND : [0.7, 0.66, 0.6], drag: 1, grow: 0.6 });
          }
          if (Math.random() < dt * 10) g.fx.dust(pos, 1, 1.5);
          if (acc > 0.1) {
            acc = 0;
            g.phys.sphere(pos.clone().setY(pos.y + 2), 7.5, (e) => {
              if (e.ground || !e.body) return;
              const b = e.body.translation();
              const d = new V3(pos.x - b.x, 0, pos.z - b.z), dist = d.length();
              if (!e.dynamic) { if (t > 0.8 && dist < 4.5 && e.tough < 10 && Math.random() < 0.3) g.phys.release(e, new V3(0, 7, 0)); else return; }
              const tan = new V3(-d.z, 0, d.x).normalize().multiplyScalar(2.8 * spin);
              const lift = b.y < pos.y + 14 ? 3 : -0.6;
              g.phys.impulse(e, d.normalize().multiplyScalar(1.7).add(tan).setY(lift));
            });
            if (g.enemies) for (const en of g.enemies.near(pos, 8)) {
              const d = new V3(pos.x - en.pos.x, 0, pos.z - en.pos.z);
              const tan = new V3(-d.z, 0, d.x).normalize().multiplyScalar(5 * spin);
              g.enemies.damage(en, 0.1, d.normalize().multiplyScalar(3.5).add(tan).setY(5.5), { quiet: true });
            }
            g.combat.smother(pos, 3);
          }
          return !this.dead && t < life;
        } });
    } });

  add({ id: 'spiral', g: 'twist', name: 'Spiral Lance', tier: 2, hands: 1, prio: 65, cd: 0.9,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      let pierced = 0;
      g.combat.shoot({ pos: from, vel: dir.clone().multiplyScalar(52), r: 0.2, color: PALE, coreR: 0.12, life: 1.4, lightK: 0.5,
        trail: (p) => {
          const right = new V3(-p.vel.z, 0, p.vel.x).normalize();
          for (let k = 0; k < 3; k++) {
            const a = p.t * 60 + k * 2.09;
            const o = right.clone().multiplyScalar(Math.cos(a) * 0.35).addScaledVector(UP, Math.sin(a) * 0.35);
            streak(g, p.pos.clone().add(o), o.clone().multiplyScalar(3), 0.16, 0.3);
          }
        },
        onHit: (hit, p) => {
          if (hit.enemy) { g.enemies.damage(hit.enemy, 2, dir.clone().multiplyScalar(12).setY(3), {}); return ++pierced < 8; }
          if (hit.entity && !hit.entity.ground) { g.phys.release(hit.entity, dir.clone().multiplyScalar(18), hit.point); swirl(g, hit.point, 0.6, 8, 0.5); return ++pierced < 8; }
          gust(g, hit.point, 2.2, 10);
          return false;
        } });
      g.fx.kick(0.08);
    } });

  add({ id: 'winddarts', g: 'pinch0', name: 'Wind Darts', tier: 1, hands: 1, prio: 55, cd: 0.5,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      for (let i = 0; i < 5; i++) {
        const a = (i - 2) * 0.13;
        const d = dir.clone().applyAxisAngle(UP, -a).normalize();
        airball(g, from.clone(), d, { speed: 36, r: 0.09, blastR: 1.4, power: 8, dmg: 0.5, life: 1.6, trailN: 1 });
      }
    } });

  add({ id: 'vacuum', g: 'pinch1', name: 'Vacuum Mine', tier: 2, hands: 1, prio: 54, cd: 0.9,
    cast(g, ev) {
      const from = g.handPos(ev.side), dir = g.aimDir(ev.side);
      const plant = (pos) => {
        let t = 0;
        g.combat.zones.push({ pos, r: 1, smother() { this.dud = true; },
          update(dt) {
            t += dt;
            if (t > 0.3 && t < 1.6) { suck(g, pos, 7, 1.6, 0.4); swirl(g, pos, 2.5 - t, 6, -0.5); }
            if (t > 1.6) { if (!this.dud) gust(g, pos, 5, 18, { up: 5, dmg: 2 }); g.fx.kick(0.25); return false; }
            return true;
          } });
      };
      g.combat.shoot({ pos: from, vel: dir.clone().multiplyScalar(30), r: 0.12, color: SKY, coreR: 0.12, life: 1.4, lightK: 0.5,
        trail: (p) => swirl(g, p.pos, 0.2, 1, 0),
        onHit: (hit) => { plant(hit.point.clone()); return false; },
        onExpire: (p) => plant(p.pos.clone()) });
    } });

  add({ id: 'boomerang', g: 'pinch2', name: 'Air Boomerang', tier: 3, hands: 1, prio: 53, cd: 1.1,
    cast(g, ev) {
      const dir = g.aimDir(ev.side); dir.y *= 0.5; dir.normalize();
      const right = new V3(-dir.z, 0, dir.x).normalize().multiplyScalar(ev.side === 'L' ? -1 : 1);
      const disc = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.07, 5, 22), new THREE.MeshBasicMaterial({ color: new THREE.Color(PALE).convertSRGBToLinear().multiplyScalar(2), toneMapped: false, transparent: true, opacity: 0.85 }));
      g.scene.add(disc);
      let t = 0; const T = 1.8, D = 24; const hit = new Set();
      g.fx.effects.push((dt) => {
        t += dt;
        const k = t / T, origin = g.handPos(ev.side);
        const p = origin.clone().addScaledVector(dir, Math.sin(Math.PI * Math.min(1, k)) * D).addScaledVector(right, Math.sin(Math.PI * 2 * Math.min(1, k)) * 4);
        disc.position.copy(p); disc.rotation.x = Math.PI / 2; disc.rotation.z += dt * 30;
        swirl(g, p, 0.6, 2, 0);
        if (g.enemies) for (const en of g.enemies.near(p, 1.4)) if (!hit.has(en)) { hit.add(en); g.enemies.damage(en, 1.5, right.clone().multiplyScalar(7).setY(3), {}); }
        g.phys.sphere(p, 1.0, (e) => {
          if (e.ground || hit.has(e)) return; hit.add(e);
          if (e.kind === 'tree' || e.tough < 7) g.phys.release(e, dir.clone().multiplyScalar(6).add(new V3(0, 2, 0)), p);
          else if (e.dynamic) g.phys.impulse(e, right.clone().multiplyScalar(5));
        });
        if (t >= T) { g.scene.remove(disc); disc.geometry.dispose(); return false; }
        return true;
      });
    } });

  add({ id: 'lift', g: 'pinch3', name: 'Lift & Throw', tier: 2, hands: 1, prio: 52, cd: 1.2,
    cast(g, ev) {
      const A = g.aim;
      let ent = A.entity, en = A.enemy;
      if (!ent && !en) {
        // nothing under the eyes: grab the nearest loose thing near the aim point
        let best = null, bd = 3.5;
        g.phys.sphere(A.point, 3.5, (e) => { if (e.ground || !e.body) return; const b = e.body.translation(); const d = Math.hypot(b.x - A.point.x, b.y - A.point.y, b.z - A.point.z); if (d < bd) { bd = d; best = e; } });
        ent = best;
      }
      if (!ent && !en) { g.toast('Look at something to lift'); return; }
      if (ent && !ent.dynamic) g.phys.release(ent, new V3(0, 2, 0));
      let t = 0; const T = 2.4;
      g.popup('LIFT', '#bfe9ff');
      g.fx.effects.push((dt) => {
        t += dt;
        const dir = g.aim.dir;
        const hold = g.camera.position.clone().addScaledVector(dir, 7).add(new V3(0, 2.2, 0));
        if (ent && ent.body && !ent.dead) {
          const b = ent.body.translation(), v = ent.body.linvel();
          const want = new V3(hold.x - b.x, hold.y - b.y, hold.z - b.z).multiplyScalar(4);
          g.phys.impulse(ent, new V3((want.x - v.x) * Math.min(1, dt * 6), (want.y - v.y) * Math.min(1, dt * 6) + 13 * dt, (want.z - v.z) * Math.min(1, dt * 6)));
          swirl(g, new V3(b.x, b.y, b.z), 1 + ent.size * 0.3, 2, 0.3);
        } else if (en && en.alive) {
          const d = new V3(hold.x - en.pos.x, hold.y - en.pos.y, hold.z - en.pos.z).multiplyScalar(2.5);
          g.enemies.damage(en, 0, d, { quiet: true, float: true });
        }
        if (t >= T) {
          const throwV = g.aim.dir.clone().multiplyScalar(22).add(new V3(0, 3, 0));
          if (ent && ent.body && !ent.dead) g.phys.impulse(ent, throwV);
          else if (en && en.alive) g.enemies.damage(en, 1, throwV, {});
          return false;
        }
        return true;
      });
    } });

  add({ id: 'skyhammer', g: 'stab', name: 'Sky Hammer', tier: 2, hands: 1, prio: 95, cd: 1.6,
    cast(g, ev) {
      const aim = g.aimPoint(ev.side, 60);
      const at = aim.point.clone();
      let t = 0;
      g.fx.effects.push((dt) => {
        t += dt;
        // a column of air slams down from the sky
        const y = at.y + 30 * (1 - clamp(t / 0.25, 0, 1));
        for (let i = 0; i < 18; i++) streak(g, new V3(at.x + (Math.random() - 0.5) * 2.5, y + Math.random() * 6, at.z + (Math.random() - 0.5) * 2.5), new V3(0, -40, 0), 0.4, 0.25);
        if (t >= 0.25) {
          gust(g, at, 5.5, 22, { up: -2, dmg: 4 });
          for (let i = 0; i < 48; i++) { const a = i / 48 * 6.283; streak(g, at.clone().setY(at.y + 0.3), new V3(Math.cos(a) * 14, 1, Math.sin(a) * 14), 0.5, 0.45, [0.78, 0.72, 0.62]); }
          g.fx.kick(0.4);
          return false;
        }
        return true;
      });
    } });

  add({ id: 'airjump', g: 'thrust', name: 'Air Jump', tier: 1, hands: 2, prio: 88, cd: 1.0,
    start(g) {
      const P = g.player;
      P.vel.y = Math.max(P.vel.y, 15);
      P.vel.addScaledVector(new V3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw)), 5);
      P.fuel = 3.5;
      swirl(g, P.pos.clone().setY(P.pos.y + 0.3), 1.2, 40, -1);
      g.fx.dust(P.pos, 6, 1.2); g.fx.kick(0.15);
    },
    tick(g, ev, dt) {
      if (ev.t0 === undefined) ev.t0 = g.time;
      const P = g.player;
      if (g.time - ev.t0 > 0.4 && !P.onGround && P.fuel > 0) {
        // glide: slow fall, keep forward speed
        P.fuel -= dt * 0.5;
        P.vel.y = Math.max(P.vel.y, -1.6);
        const f = new V3(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
        P.vel.addScaledVector(f, (7 - P.vel.dot(f)) * Math.min(1, dt * 1.5));
        P.airFlag = true;
        if (Math.random() < 0.6) swirl(g, P.pos.clone().setY(P.pos.y + 0.2), 0.8, 2, -0.5);
      }
    },
    end() {} });

  add({ id: 'calm', g: 'press', name: 'Calm Air', tier: 1, hands: 2, prio: 20, cd: 1.5,
    cast(g) {
      const c = g.player.pos.clone();
      const n = g.combat.smother(c, 18);
      // still the wind: floating things settle, people sit down
      g.phys.sphere(c, 14, (e) => { if (!e.ground && e.dynamic && e.body) { const v = e.body.linvel(); g.phys.impulse(e, new V3(-v.x * 0.7, -Math.max(0, v.y) - 3, -v.z * 0.7)); } });
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * 6.283, r = 2 + Math.random() * 10;
        const p = new V3(c.x + Math.cos(a) * r, 0, c.z + Math.sin(a) * r); p.y = g.terrain.surface(p.x, p.z) + 3;
        streak(g, p, new V3(0, -6, 0), 0.4, 0.5);
      }
      g.toast(n ? `Calmed ${n} fire${n > 1 ? 's' : ''} and the wind` : 'The air goes still');
    } });

  GAME.Elements.register({
    id: 'air', name: 'Air', color: '#9fdcff', glow: 0x9fdcff, unlocked: true, moves: M,
    ambient(g, sys, dt) {
      for (const side of ['L', 'R']) {
        const m = sys.mem[side];
        if ((m.charged || m.chargeT > 0.15) && g.rig && g.rig.isShown(side)) swirl(g, g.handPos(side), 0.15 + (m.charged ? 0.1 : 0), 2, 0);
      }
      if (sys.mem.two.bolt && g.rig) { const a = g.handPos('L'), b = g.handPos('R'); swirl(g, a.lerp(b, Math.random()), 0.2, 2, 0); }
    },
  });
  GAME.airGust = gust;
})();
